/**
 * 设备令牌（自建 Android / iOS 客户端的唯一凭据）—— 2026-12-13
 *
 * 【为什么需要这一层】
 * 统一网关只认「NAS 登录态」：未登录一律 `invalid token`，而 App 不可能替用户维持一个
 * NAS 网页会话（会过期、要重新登录、还得先进飞牛 App 找入口）。所以自建客户端必须走
 * **独立端口 + 自带凭据**（官方 FAQ 的原话：「确需使用独立端口提供服务时，也应自带鉴权」）。
 *
 * 【凭据长什么样】
 *   · token = `pj_` + 24 字节随机（48 hex）。192 bit，不可能被猜。
 *   · 库里只存 sha256(token)，不存明文 —— 库会随备份/导出一起离开这台机器。
 *   · 一条设备一条记录，可单独撤销；撤销后**下一次请求**就失效（每个请求都查库，不做本地缓存）。
 *
 * 【配对码】
 *   · 用户在网页端点「添加设备」，服务端生成 6 位数字码，5 分钟有效、一次性（校验通过即作废，
 *     同一码不能配第二台）；
 *   · App 拿码换 token，token 只回这一次（服务端不留明文，丢了只能重新配对）；
 *   · 配对码只存在内存里：重启即全部失效，不会因为忘了撤销而长期留一个可用入口。
 *
 * ⚠️ 6 位码只有 100 万种，真正的防线是「5 分钟 + 一次性 + 每 IP 限流 + 来源失败封禁」同时生效：
 *    · routes/devices.js 的 pairRateLimit：每 IP 10 次 / 10 分钟（含成功）；
 *    · services/device-guard.js：同一来源认证失败 8 次封 15 分钟（错码也计入，封禁期内 429）。
 *    错码不计到「某一个码」头上 —— 6 位码互相独立，猜 000000 猜错 5 次对 123456 毫无影响，
 *    所以这里**没有**「每码试错次数」这种东西（以前那个 PAIR_MAX_TRIES / rec.tries 永远走不到：
 *    错码在 `!rec` 就返回了，对码第一次就被 delete；2026-12-21 已删，别再当防线加回来）。
 *    不要为了"方便"把有效期拉长到 30 分钟、也不要放开每 IP 限额与封禁阈值 —— 那等于把 100 万种
 *    变成可以穷举的空间。
 */

const crypto = require('crypto');
const db = require('../db');
const log = require('../logger');

const TOKEN_PREFIX = 'pj_';
const PAIR_TTL_MS = 5 * 60 * 1000;
const PAIR_MAX_ACTIVE = 3; // 同时最多 3 个待用配对码，防止被刷爆内存
const NAME_MAX_CHARS = 40;
const BAD_NAME_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/**
 * 设备名净化：只认字符串 / 数字，剔除控制字符、零宽、双向与 BOM，按 Unicode 码点截 40。
 * 设备名会写进日志与审计（含换行会在日志里伪造一行），对象 / 数组也不再变成 `[object Object]`。
 */
function sanitizeDeviceName(raw) {
  const source = (typeof raw === 'string' || typeof raw === 'number') ? String(raw) : '';
  const cleaned = source.replace(BAD_NAME_RE, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(cleaned);
  if (chars.length > NAME_MAX_CHARS) return chars.slice(0, NAME_MAX_CHARS).join('').trim() || '未命名设备';
  return cleaned || '未命名设备';
}

/** token → 库里存的摘要。口径与 services/restore-code.js 一致（不加盐：token 本身 192 bit 随机）。 */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newToken() {
  return TOKEN_PREFIX + crypto.randomBytes(24).toString('hex');
}

/**
 * 请求签名密钥。43 字符 base64url（256 bit），只在配对响应里出现一次。
 * 与 token 分开的理由见 services/device-sign.js 文件头：token 走 Bearer 头（可能被日志、
 * 抓包看到），sign_key 只进 HMAC 计算、永不随请求发出，泄露面更小。
 */
function newSignKey() {
  return 'sk_' + crypto.randomBytes(32).toString('base64url');
}

// ============ 配对码（内存） ============
const _codes = new Map(); // code -> { expiresAt, createdAt, createdBy }

function _pruneCodes() {
  const now = Date.now();
  for (const [code, rec] of _codes) {
    if (rec.expiresAt <= now) _codes.delete(code);
  }
}

/**
 * 生成一个配对码。过期/已用的会被顺手清掉，同时最多保留 PAIR_MAX_ACTIVE 个。
 * @returns {{ code: string, expiresIn: number }}
 */
function issuePairCode(createdBy) {
  _pruneCodes();
  // 超过上限就淘汰最早生成的那个：不报错，避免用户点了没反应还以为坏了
  while (_codes.size >= PAIR_MAX_ACTIVE) {
    let oldest = null;
    for (const [code, rec] of _codes) {
      if (!oldest || rec.createdAt < oldest.rec.createdAt) oldest = { code, rec };
    }
    if (!oldest) break;
    _codes.delete(oldest.code);
  }
  // randomInt 的上界是开区间；取 0..999999 再补零，保证永远 6 位。
  // 极小概率撞上仍有效的旧码时重抽，绝不静默覆盖（否则另一台设备手里 5 分钟内的码会平白失效）。
  let code = '';
  for (let i = 0; i < 100; i++) {
    const candidate = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    if (!_codes.has(candidate)) { code = candidate; break; }
  }
  if (!code) throw Object.assign(new Error('配对码生成失败，请稍后重试'), { status: 500 });
  const now = Date.now();
  _codes.set(code, { expiresAt: now + PAIR_TTL_MS, createdAt: now, createdBy: createdBy || '' });
  log.info('设备', '已生成配对码（5 分钟内有效，一次性）', { by: createdBy || '' });
  return { code, expiresIn: Math.floor(PAIR_TTL_MS / 1000) };
}

/**
 * 校验并作废一个配对码。
 * 只有 ok / not_found 两态：错码、过期、已被用掉对外统一 not_found（不透露码是否存在）。
 * 反复猜码的防线不在这里（单个码没有独立的试错计数，理由见文件头），
 * 而在 routes/devices.js 的 pairRateLimit 与 services/device-guard.js。
 * @returns {{ ok: boolean, reason?: 'not_found' }}
 */
function consumePairCode(code) {
  _pruneCodes();
  // 只认字符串 / 数字：数组 ['123456'] 与对象不再被 String() 隐式转成看似合法的码
  if (typeof code !== 'string' && typeof code !== 'number') return { ok: false, reason: 'not_found' };
  const key = String(code).trim();
  if (!/^\d{6}$/.test(key)) return { ok: false, reason: 'not_found' };
  const rec = _codes.get(key);
  // 不存在 / 已过期 / 已被用掉，对外**统一一个原因**：不告诉攻击者"这个码存在但过期了"
  if (!rec) return { ok: false, reason: 'not_found' };
  _codes.delete(key); // 一次性：校验通过即作废，同一码不能配第二台
  return { ok: true };
}

// ============ 设备表 ============
function createDevice({ name, ip, createdBy }) {
  const token = newToken();
  const signKey = newSignKey();
  const id = db.generateId();
  const safeName = sanitizeDeviceName(name);
  const safeIp = typeof ip === 'string' ? ip.trim().slice(0, 64) : '';
  db.run(
    `INSERT INTO device (id, name, token_hash, sign_key, scope, created_at) VALUES (?, ?, ?, ?, 'write', datetime('now'))`,
    [id, safeName, hashToken(token), signKey]
  );
  log.info('设备', `新设备已配对: ${safeName}`, { id, ip: safeIp, by: typeof createdBy === 'string' ? createdBy.slice(0, 64) : '' });
  return { id, name: safeName, token, signKey };
}

/**
 * 校验 token。命中返回设备行，否则 null。
 * ⚠️ 每次请求都查库：撤销必须**立即**生效，不能在进程里缓存"这台设备已通过"。
 * 返回行里带 sign_key —— 中间件紧接着要拿它校验请求签名。
 */
function verifyToken(token) {
  // 生成的令牌固定 51 字符（pj_ + 48 hex）；上限 200 防止拿超长串反复做 sha256
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const row = db.queryOne(
    'SELECT id, name, scope, sign_key, revoked_at FROM device WHERE token_hash = ?',
    [hashToken(token)]
  );
  if (!row || row.revoked_at) return null;
  return row;
}

// 最后活跃时间的写入节流：每个请求都写库会让「30 秒一次整库落盘」变成无谓的持续写盘。
const _lastTouch = new Map();
const TOUCH_INTERVAL_MS = 60 * 1000;

function touchDevice(id, ip) {
  if (typeof id !== 'string' || !id) return;
  const now = Date.now();
  if (now - (_lastTouch.get(id) || 0) < TOUCH_INTERVAL_MS) return;
  _lastTouch.set(id, now);
  const safeIp = typeof ip === 'string' ? ip.trim().slice(0, 64) : '';
  try {
    db.run(`UPDATE device SET last_seen_at = datetime('now'), last_ip = ? WHERE id = ?`, [safeIp, id]);
  } catch (e) {
    log.warn('设备', `更新最后活跃时间失败: ${e.message}`);
  }
}

function listDevices() {
  return db.queryAll(
    `SELECT id, name, scope, created_at, last_seen_at, last_ip, revoked_at
       FROM device ORDER BY created_at DESC`
  );
}

/** @returns {boolean} 是否真的撤销了一条（false = 没有这个 id） */
function revokeDevice(id) {
  if (typeof id !== 'string' || !id.trim()) return false;
  const key = id.trim();
  const row = db.queryOne('SELECT id, name FROM device WHERE id = ?', [key]);
  if (!row) return false;
  db.run(`UPDATE device SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`, [key]);
  _lastTouch.delete(key);
  log.info('设备', `已撤销设备: ${row.name}`, { id: key });
  return true;
}

/**
 * 撤销所有仍然生效的设备（手机丢了又记不清是哪一台时用）。
 * @returns {number} 实际撤销的条数
 */
function revokeAll() {
  const row = db.queryOne('SELECT COUNT(*) AS n FROM device WHERE revoked_at IS NULL');
  const n = row ? Number(row.n) || 0 : 0;
  if (!n) return 0;
  db.run(`UPDATE device SET revoked_at = datetime('now') WHERE revoked_at IS NULL`);
  _lastTouch.clear();
  log.info('设备', `已撤销全部设备: ${n} 台`);
  return n;
}

module.exports = {
  hashToken,
  newToken,
  newSignKey,
  sanitizeDeviceName,
  issuePairCode,
  consumePairCode,
  createDevice,
  verifyToken,
  touchDevice,
  listDevices,
  revokeDevice,
  revokeAll,
  PAIR_TTL_MS,
};