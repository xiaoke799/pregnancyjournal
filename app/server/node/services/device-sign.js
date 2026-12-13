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
 *   · nonce      客户端生成的随机串（≥16 字符），同一个 nonce 在 10 分钟内只能用一次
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
const log = require('../logger');

const TS_SKEW_SEC = 300;
const NONCE_TTL_MS = 10 * 60 * 1000;
const NONCE_MAX = 5000; // 超出就按插入顺序清旧的，防止被刷爆内存

/** nonce 去重表：key = `${deviceId}:${nonce}` → 过期时间戳 */
const _nonces = new Map();

function _pruneNonces(now) {
  if (_nonces.size <= NONCE_MAX) {
    // 常规清理：只删真正过期的
    if (_nonces.size < 512) return;
    for (const [k, exp] of _nonces) {
      if (exp <= now) _nonces.delete(k);
    }
    return;
  }
  // 超额（有人在刷）：按插入顺序砍掉最早的 1/4
  let drop = Math.floor(_nonces.size / 4);
  for (const k of _nonces.keys()) {
    _nonces.delete(k);
    if (--drop <= 0) break;
  }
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

  const ts = String(req.headers['x-pj-ts'] || '').trim();
  const nonce = String(req.headers['x-pj-nonce'] || '').trim();
  const sign = String(req.headers['x-pj-sign'] || '').trim().toLowerCase();
  if (!ts || !nonce || !sign) {
    return { ok: false, message: '缺少请求签名（X-PJ-Ts / X-PJ-Nonce / X-PJ-Sign）' };
  }
  if (nonce.length < 16) {
    return { ok: false, message: 'X-PJ-Nonce 太短（至少 16 字符）' };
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

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) {
    return { ok: false, message: 'X-PJ-Ts 必须是 Unix 秒' };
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
  const now = Date.now();
  _pruneNonces(now);
  const nk = `${dev.id}:${nonce}`;
  if (_nonces.has(nk) && _nonces.get(nk) > now) {
    log.warn('设备', '检测到重放请求，已拒绝', { device: dev.id });
    return { ok: false, message: '这个请求已经处理过（重放被拒绝）' };
  }
  _nonces.set(nk, now + NONCE_TTL_MS);
  return { ok: true };
}

module.exports = {
  verifyRequest,
  canonicalString,
  bodyDigest,
  hmacHex,
  TS_SKEW_SEC,
  NONCE_TTL_MS,
  _nonces, // 仅测试用：清表
};