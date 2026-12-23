/**
 * 请求签名（设备端口上的防篡改 / 防重放）—— 2026-12-13
 *
 * 【为什么设备令牌之外还要这一层】
 * 设备端口是**明文 HTTP**（局域网直连），令牌放在 `Authorization: Bearer` 里。
 * 同一个 Wi-Fi 下能抓到包的人，拿到令牌后不但能读，还能：
 *   · 改一个正在飞行的 push 请求体（把「体温 36.5」改成别的、把 op 改成删除）；
 *   · 把昨天那条 `POST /sync/push` 原样重放（数据被重复写、删除被重复执行）。
 * 令牌只能证明「你是谁」，证明不了「这条请求就是你刚发的、没被动过」。
 * 所以每个请求再带一份用**配对时下发、只在设备手里**的 sign_key 算出的 HMAC：
 *   · 请求体摘要进签名 ⇒ 改一个字节校验就不过；
 *   · 时间戳 + 一次性 nonce ⇒ 抓到的包过了窗口就作废，窗口内重放被 nonce 表挡掉。
 *
 * 【为什么 sign_key 明文存在库里】
 * 校验 HMAC 必须有 key 本身（不像令牌可以只存 sha256）。代价是：拿到数据库文件的人
 * 可以伪造签名 —— 但他仍然没有令牌明文（库里只有 sha256），进不来。
 * 也就是说这条设计**没有把「数据库泄露」升级成「通道被攻破」**，是能接受的取舍。
 *
 * 【签名串（客户端必须一字不差地复刻）】
 *   `${ts}\n${nonce}\n${METHOD}\n${pathWithQuery}\n${bodyDigest}`
 *   · ts         Unix 秒，服务端容差 ±300s
 *   · nonce      客户端生成的随机串（16–128 个字符，只允许字母、数字与 `. _ ~ + / = -`），
 *                同一个 nonce 在 10 分钟内只能用一次
 *                （占用记录落在 .sign-nonce 文件里 —— 进程重启后仍然挡得住重放）
 *   · METHOD     大写
 *   · pathWithQuery  含 `/api/v1` 前缀与查询串，例如 `/api/v1/sync/pull?since=...`
 *   · bodyDigest 普通请求 = sha256(请求体原始字节) 的小写 hex（无请求体时是空串的 sha256）
 *                multipart 上传 = `multipart:<Content-Length>`
 *                —— 文件字节本身没法在这里摘要（几 MB 全读进内存再算一遍不划算），
 *                   所以上传只锁「大小 + 路径」，字节完整性交给 TLS / 组网隧道。
 * 签名值放在 `X-PJ-Sign`，小写 hex。
 *
 * 【唯一的免签入口】
 * `POST /api/v1/devices/pair` —— 那时候客户端还没有 sign_key，天经地义。
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const log = require('../logger');

const TS_SKEW_SEC = 300;
const NONCE_TTL_MS = 10 * 60 * 1000;
const NONCE_MAX = 5000; // 内存表水位：超过先清过期，仍超额才按插入顺序腾位（被腾的条目仍在盘上，靠回查磁盘继续挡重放）
const NONCE_FLOOR = Math.floor(NONCE_MAX * 3 / 4); // 超额腾位后停在这个水位，留出追加余量
const NONCE_MIN_LEN = 16;
const NONCE_MAX_LEN = 128;
// 允许的 nonce 字符：字母数字 + RFC 3986 unreserved / base64 / base64url 用到的符号。
// 为什么不能只验「长度 ≥16」（P3-34）：`.sign-nonce` 是 `deviceId \t nonce \t 到期毫秒` 的 TSV，
//   · 带 `\t` 的 nonce 会把一行写成四段 —— 重启重载时按前三个字段解析成「另一个 nonce」，
//     到期值还是客户端塞在 nonce 里的那个数；原请求的 nonce 没被记住，10 分钟内重启后同一请求可重放成功；
//   · 不设上限时（Node 默认 16KB 头上限内）一个上万字符的合法 nonce 能让每行占十几 KB，
//     文件涨到 COMPACT_AT(20000) 行触发整理前可达几百 MB，且磁盘回查 / 整理要把整份读进内存。
// 真实客户端（Android UUID hex 32 位、回归 randomBytes(16).toString('hex')）都在此字符集内。
const NONCE_RE = /^[A-Za-z0-9._~+/=-]+$/;

/** nonce 去重表：key = `${deviceId}:${nonce}` → 过期时间戳（内存第一层，热路径） */
const _nonces = new Map();
// 是否曾经把「未过期」的 nonce 从内存腾出去过。为 true 时，内存未命中必须回查 .sign-nonce：
// 被腾出的条目还在磁盘里，不查就会把它们当新 nonce 放行（重放窗口回归）。
// 整理成功后盘上不再有「只在盘上、不在内存」的未过期条目时，_compactStore 会把它复位回 false。
let _evictedLive = false;

function _pruneNonces(now) {
  if (_nonces.size < 512) return;
  // 先清真正过期的（常规清理；超额时也能腾出位置）
  for (const [k, exp] of _nonces) {
    if (exp <= now) _nonces.delete(k);
  }
  if (_nonces.size <= NONCE_MAX) return;
  // 清完过期仍超额（10 分钟内有 > NONCE_MAX 个未过期的合法签名请求）：按插入顺序腾掉最早的，
  // 直到 3/4 水位。⚠️ 腾掉 ≠ 作废：它们还在 .sign-nonce 里，内存未命中时由 _claimNonce 回查磁盘。
  // 原实现只删内存、且整理时从内存重建文件 ⇒ 被腾的未过期 nonce 在盘上也一起消失，
  // 抓包者可在 ±300 秒时间窗内把这条请求重放成功（P3-32）。
  let drop = _nonces.size - NONCE_FLOOR;
  for (const k of _nonces.keys()) {
    _nonces.delete(k);
    if (--drop <= 0) break;
  }
  _evictedLive = true;
}

/** 内存未命中时回查磁盘：.sign-nonce 里是否已有同一 (deviceId, nonce) 的未过期行 */
function _hasLiveOnDisk(deviceId, nonce, now) {
  let text = '';
  try {
    text = fs.readFileSync(NONCE_FILE, 'utf8');
  } catch (e) {
    return false;
  }
  const prefix = `${deviceId}\t${nonce}\t`;
  for (const line of text.split('\n')) {
    if (!line.startsWith(prefix)) continue;
    const e = Number(line.slice(prefix.length));
    if (Number.isFinite(e) && e > now) return true;
  }
  return false;
}

/**
 * 占用一个 nonce：返回 false 表示"这个 nonce 已经用过"。
 *
 * 两层：内存 Map（零 IO，同进程内最快）+ **追加写的小文件**（重启后仍然记得）。
 *
 * 【为什么不能只有内存】进程重启（升级 / 崩溃 / NAS 重启）会清空内存表，
 * 攻击者抓一个窗口内的包、等应用重启后重发，就能重放一次 —— 而重启是常态。
 *
 * 【为什么是文件，不是数据库表】
 * 试过落 SQLite：sql.js 的落盘是「整库导出 + 合并写」，每请求刷一次盘要几十毫秒；
 * 靠它隔几百毫秒合并保存，则进程被 kill 时这几百毫秒的 nonce 会一起丢
 * （真跑过：重启后同一个包仍然 200）。而这里每次只**追加一行 100 字节**，
 * O_APPEND 由内核保证不撕裂，进程崩溃也已在 page cache 里，代价可忽略。
 * 代价上限：断电/硬关机可能丢最后几行 —— 那种情况下攻击者也要恰好抓到包并同时断电。
 *
 * 文件：`<DATA_DIR>/.sign-nonce`，每行 `device_id \t nonce \t 到期毫秒`。
 * 启动时读回未过期的行；文件行数（含过期行与重复追加）超过 COMPACT_AT 就原子重写一遍（去过期 + 去重）。
 * 内存超额时被腾出的未过期条目只留在盘上：整理时以磁盘内容为底合并（不会顺手删掉它们），
 * 内存未命中时回查磁盘挡住重放。
 */
const NONCE_FILE = path.join(config.DATA_DIR, '.sign-nonce');
const COMPACT_AT = 20000;
// .sign-nonce 当前行数估计：load 时数非空行、每次成功追加 +1、重写成功后归为实际写入行数。
// ⚠️ 不能拿 `_nonces.size` 当整理阈值：内存表被 NONCE_MAX=5000 封顶（超了腾到 3/4 水位），
//    永远到不了 20000 ⇒ 整理分支不可达、文件只追加不收缩（P3-30）。
let _diskLines = 0;
let _storeLoaded = false;

function _loadStore() {
  if (_storeLoaded) return;
  _storeLoaded = true;
  const now = Date.now();
  let text = '';
  try {
    text = fs.readFileSync(NONCE_FILE, 'utf8');
  } catch (e) {
    return; // 首次运行没有这个文件
  }
  for (const line of text.split('\n')) {
    if (!line) continue;
    _diskLines += 1; // 过期 / 坏行也占着文件行数，整理阈值按真实行数算
    const [dev, nonce, exp] = line.split('\t');
    if (!dev || !nonce) continue;
    const e = Number(exp);
    if (Number.isFinite(e) && e > now) _nonces.set(`${dev}:${nonce}`, e);
  }
}

/** 原子重写：保留所有未过期记录（内存表 + 已被内存腾出但仍在盘上的），去过期 + 去重 */
function _compactStore(now) {
  for (const [k, exp] of _nonces) {
    if (exp <= now) _nonces.delete(k);
  }
  const merged = new Map();
  // 以磁盘内容为底：内存超额腾出的未过期条目只活在盘上，不能让整理顺手把它们删了
  try {
    const text = fs.readFileSync(NONCE_FILE, 'utf8');
    for (const line of text.split('\n')) {
      const [dev, nonce, exp] = line.split('\t');
      if (!dev || !nonce) continue;
      const e = Number(exp);
      if (Number.isFinite(e) && e > now) merged.set(`${dev}:${nonce}`, e);
    }
  } catch (e) { /* 文件读不到：只靠内存表 */ }
  for (const [k, exp] of _nonces) {
    if (exp > now) merged.set(k, exp);
  }
  let diskOnly = 0;
  for (const k of merged.keys()) if (!_nonces.has(k)) diskOnly += 1;
  const lines = [];
  for (const [k, exp] of merged) {
    const idx = k.indexOf(':');
    lines.push(`${k.slice(0, idx)}\t${k.slice(idx + 1)}\t${exp}`);
  }
  try {
    const tmp = `${NONCE_FILE}.tmp`;
    fs.writeFileSync(tmp, lines.join('\n') + (lines.length ? '\n' : ''), { mode: 0o600 });
    fs.renameSync(tmp, NONCE_FILE);
    _diskLines = lines.length;
    _evictedLive = diskOnly > 0;
  } catch (e) {
    log.warn('设备', `nonce 记录整理失败（继续用内存 + 追加）: ${e.message}`);
  }
}

function _claimNonce(deviceId, nonce, now) {
  _loadStore();
  const nk = `${deviceId}:${nonce}`;
  const exp = now + NONCE_TTL_MS;
  _pruneNonces(now);
  const hit = _nonces.get(nk);
  if (hit && hit > now) return false;
  // 内存未命中不代表没见过：内存超额腾出过的条目仍在磁盘上，回查挡住重放
  if (_evictedLive && _hasLiveOnDisk(deviceId, nonce, now)) return false;
  try {
    fs.appendFileSync(NONCE_FILE, `${deviceId}\t${nonce}\t${exp}\n`, { mode: 0o600 });
    _diskLines += 1;
  } catch (e) {
    // 写不进去（盘满 / 只读）不能把请求一起拒掉：签名已经验过了，
    // 内存层仍然挡得住同进程内的重放，只是丢了"重启后仍有效"这一层。
    log.warn('设备', `nonce 落盘失败（本次仅内存去重）: ${e.message}`);
  }
  _nonces.set(nk, exp);
  if (_diskLines > COMPACT_AT) _compactStore(now);
  return true;
}

function bodyDigest(req) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct.startsWith('multipart/form-data')) {
    // 只锁「大小 + 客户端声明的文件摘要」：整份请求体读进来算一遍不划算。
    // 声明的摘要进了签名 ⇒ 改内容对不上（落盘后由 services/upload-verify.js 复核），
    // 改声明值则签名对不上。两条路一起堵住。
    const sha = String(req.headers['x-pj-file-sha256'] || '').trim().toLowerCase();
    return `multipart:${req.headers['content-length'] || 0}:${sha}`;
  }
  const raw = req._rawBody;
  return crypto.createHash('sha256').update(raw && raw.length ? raw : Buffer.alloc(0)).digest('hex');
}

function canonicalString(req, ts, nonce) {
  // 用 originalUrl：path 里含 `/api/v1` 前缀与查询串，别用 req.path（会丢 query）
  const pathWithQuery = req.originalUrl || req.url || '';
  return `${ts}\n${nonce}\n${String(req.method || '').toUpperCase()}\n${pathWithQuery}\n${bodyDigest(req)}`;
}

function hmacHex(key, text) {
  return crypto.createHmac('sha256', String(key)).update(text).digest('hex');
}

/** 定长比较，避免用 === 比签名带来的时序差异（实际风险极低，但成本为零） */
function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * 校验一个设备请求的签名。
 * @param {import('http').IncomingMessage} req
 * @param {{id:string, sign_key?:string}} dev verifyToken 返回的设备行
 * @returns {{ ok:boolean, message?:string }}
 */
function verifyRequest(req, dev) {
  const key = dev && dev.sign_key;
  if (!key) {
    // 0.0.39 之前配对的设备没有 sign_key。没有就**不能放行**：那等于留了一条免签后门。
    return { ok: false, message: '这台设备的凭据过旧，请在网页端撤销后重新配对' };
  }
  if (!dev.id || typeof dev.id !== 'string') {
    return { ok: false, message: '设备身份无效，请重新配对' };
  }

  const ts = String(req.headers['x-pj-ts'] || '').trim();
  const nonce = String(req.headers['x-pj-nonce'] || '').trim();
  const sign = String(req.headers['x-pj-sign'] || '').trim().toLowerCase();
  if (!ts || !nonce || !sign) {
    return { ok: false, message: '缺少请求签名（X-PJ-Ts / X-PJ-Nonce / X-PJ-Sign）' };
  }
  if (nonce.length < NONCE_MIN_LEN) {
    return { ok: false, message: `X-PJ-Nonce 太短（至少 ${NONCE_MIN_LEN} 字符）` };
  }
  if (nonce.length > NONCE_MAX_LEN) {
    return { ok: false, message: `X-PJ-Nonce 太长（最多 ${NONCE_MAX_LEN} 字符）` };
  }
  if (!NONCE_RE.test(nonce)) {
    return { ok: false, message: 'X-PJ-Nonce 含不支持的字符（只允许字母、数字与 . _ ~ + / = -）' };
  }
  // 签名固定为 64 位小写 hex（上面已归一大小写与首尾空白）；其余长度/字符直接拒
  if (!/^[0-9a-f]{64}$/.test(sign)) {
    return { ok: false, message: '请求签名不正确' };
  }

  // multipart 上传必须声明文件字节的 sha256：它是签名串的一部分，
  // 也是服务端落盘后复核的依据（services/upload-verify.js）。
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct.startsWith('multipart/form-data')) {
    const sha = String(req.headers['x-pj-file-sha256'] || '').trim();
    if (!/^[0-9a-fA-F]{64}$/.test(sha)) {
      return { ok: false, message: '上传必须带 X-PJ-File-Sha256（文件字节的 sha256，64 位十六进制）' };
    }
  }

  // 只认规范十进制 Unix 秒：Number() 会放过 0x.. / 1e9 / 1.5 / +1800000000 这类非规范写法
  const tsNum = /^(0|[1-9]\d{0,11})$/.test(ts) ? Number(ts) : NaN;
  if (!Number.isSafeInteger(tsNum)) {
    return { ok: false, message: 'X-PJ-Ts 必须是 Unix 秒（纯十进制整数）' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > TS_SKEW_SEC) {
    // 手机时钟不准是最常见的误伤原因；文案里直接说清，省得用户以为通道坏了
    return { ok: false, message: '请求时间偏差过大（超过 5 分钟），请检查手机时间是否自动同步' };
  }

  const expected = hmacHex(key, canonicalString(req, ts, nonce));
  if (!safeEqual(expected, sign)) {
    return { ok: false, message: '请求签名不正确' };
  }

  // 签名对了才登记 nonce：签名错的请求不该占用去重表（否则谁都能把它刷满）
  if (!_claimNonce(dev.id, nonce, Date.now())) {
    log.warn('设备', '检测到重放请求，已拒绝', { device: dev.id });
    return { ok: false, message: '这个请求已经处理过（重放被拒绝）' };
  }
  return { ok: true };
}

module.exports = {
  verifyRequest,
  canonicalString,
  bodyDigest,
  hmacHex,
  TS_SKEW_SEC,
  NONCE_TTL_MS,
  NONCE_MAX,
  _nonces, // 仅测试用：清表
  _claimNonce, // 仅测试用：直接验"重启后仍拒绝同一个 nonce"
};