/**
 * Web 访问核心安全能力（0.0.41）
 *
 * 负责：
 *   · 开关/模式/公网入口/免责声明同意记录（app_config 保留键 web_access_*，通用配置接口不可读写）
 *   · 访问密码使用 scrypt(N=16384,r=8,p=1) + 16 字节随机盐，只存哈希；公网模式要求 ≥10 位且拒绝常见弱口令
 *   · Web 会话：256-bit 随机令牌，服务端只存 sha256；Cookie HttpOnly + SameSite=Lax（HTTPS/公网 Secure）
 *   · 会话级 CSRF 令牌、30 天闲置 + 90 天绝对过期、最多 50 个会话
 *   · 真实 IP 解析（只信任 PJ_WEB_TRUSTED_PROXIES，默认仅回环）、X-Forwarded-Proto 同口径
 *   · 登录失败双重限流：同一真实 IP 15 分钟内 5 次失败锁 15 分钟；全局 10 分钟内 30 次失败锁 5 分钟
 *   · 会话文件持久化：`<DATA_DIR>/web-sessions.json`，仅存哈希与元数据，0600，原子替换
 *
 * 【设计约束】
 *   · 凭据键名以 `web_access_` 开头，必须在 routes/app-config.js 的 RESERVED_KEY_PREFIXES 里（CS-28）
 *   · 会话原文只在登录响应与 Cookie 中出现一次，任何接口/日志/审计都不回显 token 或 csrf 以外的凭据；
 *     csrf 单独返回给已登录页面用于请求头，列表接口不返回。
 */
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const config = require('../config');
const db = require('../db');
const log = require('../logger');
const webAudit = require('./web-audit');
const { DISCLAIMER_VERSION } = require('./web-disclaimer');

const WEB_SETTING_KEY = 'web_access_setting';
const WEB_PASSWORD_KEY = 'web_access_password_hash';

const IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const ABSOLUTE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 50;
const COOKIE_LAN = 'pj_web_sid';
const COOKIE_SECURE = '__Host-pj_web_sid';
const CSRF_HEADER = 'x-pj-csrf';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };
const PASSWORD_MAX_LEN = 128;

const LIMITS = {
  perIpWindowMs: 15 * 60 * 1000,
  perIpMaxFails: 5,
  perIpLockMs: 15 * 60 * 1000,
  globalWindowMs: 10 * 60 * 1000,
  globalMaxFails: 30,
  globalLockMs: 5 * 60 * 1000,
  maxTrackedIps: 500,
  // 登录 scrypt 并发闸门：失败计数要等 scrypt 完成才落账，必须限制同时在途的密码校验数，
  // 防止并发请求在计数前一起进入 scrypt 拖垮 NAS（2 核）或放大内存占用。
  loginGlobalConcurrency: 4,
  loginPerIpConcurrency: 2,
};

const BAD_TEXT_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;
const COMMON_WEAK = new Set([
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', '88888888',
  'password', 'password1', 'password123', 'qwerty123', 'qwertyuiop', 'admin123', 'admin123456',
  'abc12345', 'abc123456', 'iloveyou', 'letmein', 'welcome1', 'woaini1314', '5201314', '5201314520',
  'pregnancy', 'pregnancy123', 'pregnancyjournal', 'yunchengji', 'yunchnegji', 'monkey123',
]);

function _cleanText(v, max = 200) {
  try {
    if (typeof v !== 'string') return '';
    const s = v.replace(BAD_TEXT_RE, ' ').trim();
    return Array.from(s).slice(0, max).join('');
  } catch (e) { return ''; }
}

function _isPlainObject(o) {
  return o !== null && typeof o === 'object' && !Array.isArray(o);
}

function _iso(ms) {
  try { return new Date(ms).toISOString(); } catch (e) { return null; }
}

// ===================== 设置读写 =====================
function _defaultSetting() {
  return {
    enabled: false,
    public_mode: false,
    public_origin: '',
    disclaimer_ack: null,
    enabled_at: null,
    password_updated_at: null,
    password_public_grade: false,
    updated_at: null,
    updated_by: '',
  };
}

function _normalizeAck(raw) {
  if (!_isPlainObject(raw)) return null;
  const version = _cleanText(raw.version, 64);
  if (!version) return null;
  return {
    version,
    at: _cleanText(raw.at, 64) || null,
    by: _cleanText(raw.by, 80) || '',
    uid: _cleanText(raw.uid, 128) || '',
  };
}

function _normalizeSetting(o) {
  const src = _isPlainObject(o) ? o : {};
  const origin = _cleanText(src.public_origin, 512);
  return {
    enabled: src.enabled === true,
    public_mode: src.public_mode === true,
    public_origin: src.public_mode ? origin : '',
    disclaimer_ack: _normalizeAck(src.disclaimer_ack),
    enabled_at: _cleanText(src.enabled_at, 64) || null,
    password_updated_at: _cleanText(src.password_updated_at, 64) || null,
    password_public_grade: src.password_public_grade === true,
    updated_at: _cleanText(src.updated_at, 64) || null,
    updated_by: _cleanText(src.updated_by, 80) || '',
  };
}

function readSetting() {
  try {
    const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [WEB_SETTING_KEY]);
    if (!row || !row.value) return _defaultSetting();
    const o = JSON.parse(row.value);
    if (!_isPlainObject(o)) throw new Error('设置格式无效');
    return _normalizeSetting(o);
  } catch (e) {
    // 读坏了一律按关闭处理（fail-closed），不要把坏 JSON 当成开着
    log.warn('Web访问', `读取设置失败，按关闭处理: ${_cleanText(e && e.message, 200)}`);
    return _defaultSetting();
  }
}

/** 只允许设置模块内部与专用路由调用；写前把字段白名单化并清洗。 */
function writeSetting(obj) {
  const val = JSON.stringify(_normalizeSetting(obj));
  const row = db.queryOne('SELECT id FROM app_config WHERE key = ?', [WEB_SETTING_KEY]);
  if (row) {
    db.run(`UPDATE app_config SET value = ?, updated_at = datetime('now') WHERE id = ?`, [val, row.id]);
  } else {
    db.run(
      `INSERT INTO app_config (id, key, value, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [db.generateId(), WEB_SETTING_KEY, val, 'Web 访问配置（保留键，不通过通用配置接口读写）']
    );
  }
  return JSON.parse(val);
}

function hasPassword() {
  try {
    const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [WEB_PASSWORD_KEY]);
    // 必须是完整可解析的 scrypt 记录才算「已设密码」：损坏/半截哈希按未设处理，避免
    // 状态页显示已设置、isRunnableSetting 放行监听，但任何密码都验证不过的假就绪。
    return !!(row && typeof row.value === 'string' && _parsePasswordHash(row.value));
  } catch (e) {
    return false;
  }
}

function _writePasswordHash(hash) {
  const row = db.queryOne('SELECT id FROM app_config WHERE key = ?', [WEB_PASSWORD_KEY]);
  if (row) {
    db.run(`UPDATE app_config SET value = ?, updated_at = datetime('now') WHERE id = ?`, [hash, row.id]);
  } else {
    db.run(
      `INSERT INTO app_config (id, key, value, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [db.generateId(), WEB_PASSWORD_KEY, hash, 'Web 访问密码 scrypt 哈希（保留键）']
    );
  }
}

// ===================== 公网入口与密码策略 =====================
/**
 * 归一公网访问地址。
 * 接受 `https://example.com/app/pregnancyjournal/`；只有纯域名/根路径时自动补应用前缀。
 * 必须 https、不得带账号密码/查询串/哈希；返回 `{ ok, value, origin }`。
 */
function normalizePublicOrigin(raw) {
  if (typeof raw !== 'string') return { ok: false, message: '公网访问地址格式不正确' };
  const s = raw.trim();
  if (!s) return { ok: false, message: '公网反代模式需要填写 https:// 公网访问地址' };
  if (s.length > 512 || BAD_TEXT_RE.test(s)) return { ok: false, message: '公网访问地址格式不正确' };
  let u;
  try { u = new URL(s); } catch (e) { return { ok: false, message: '公网访问地址不是合法的 URL' }; }
  if (u.protocol !== 'https:') return { ok: false, message: '公网反代模式只接受 https:// 地址（HTTP 仅用于本机/局域网直连）' };
  if (u.username || u.password) return { ok: false, message: '公网访问地址不能包含账号或密码' };
  if (u.search || u.hash) return { ok: false, message: '公网访问地址不能包含 ? 查询串或 # 片段' };
  if (!u.hostname) return { ok: false, message: '公网访问地址缺少域名' };
  let p = u.pathname || '/';
  if (p === '/' || p === '') {
    p = '/app/pregnancyjournal/';
  } else {
    // 前端构建产物使用绝对前缀 /app/pregnancyjournal/：公网路径必须落在这个前缀下
    if (p !== '/app/pregnancyjournal' && !p.startsWith('/app/pregnancyjournal/')) {
      return { ok: false, message: '公网访问路径必须使用 /app/pregnancyjournal/ 前缀（前端静态资源固定在此路径下）' };
    }
    if (!p.endsWith('/')) p += '/';
  }
  // 拒绝路径里的 .. / 重复斜杠等非规范形态，避免反代与前端解析不一致
  if (/\/\.\.?(\/|$)|%2e/i.test(p) || /\/{2,}/.test(p)) {
    return { ok: false, message: '公网访问地址路径不合法' };
  }
  const origin = u.origin;
  const value = `${origin}${p}`;
  return { ok: true, value, origin };
}

function getPublicOrigin(setting) {
  if (!_isPlainObject(setting) || !setting.public_mode || !setting.public_origin) return '';
  try {
    const u = new URL(setting.public_origin);
    if (u.protocol !== 'https:') return '';
    return u.origin;
  } catch (e) { return ''; }
}

/**
 * 配置是否处于「可安全对外服务」的状态；任一条件不满足 fail-closed（不监听 / 拒绝服务）。
 * 公网反代模式还要求：密码达到公网强度、免责声明同意版本为当前版本、公网地址是合法 https URL。
 */
function isRunnableSetting(setting) {
  const st = _isPlainObject(setting) ? setting : readSetting();
  if (st.enabled !== true) return false;
  if (!hasPassword()) return false;
  if (st.public_mode) {
    if (!getPublicOrigin(st)) return false;
    // 存储值也按公网地址完整口径再校一次（含 /app/pregnancyjournal/ 路径），
    // 防止被手工改写/恢复成任意路径后仍放行公网模式监听。
    if (!normalizePublicOrigin(st.public_origin).ok) return false;
    if (st.password_public_grade !== true) return false;
    if (!st.disclaimer_ack || st.disclaimer_ack.version !== DISCLAIMER_VERSION) return false;
  }
  return true;
}

function _isSequential(s) {
  if (s.length < 6) return false;
  const digits = '0123456789012345678901234567890123456789';
  const letters = 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz';
  const revDigits = '9876543210987654321098765432109876543210';
  const revLetters = 'zyxwvutsrqponmlkjihgfedcbazyxwvutsrqponmlkjihgfedcba';
  return digits.includes(s) || letters.includes(s) || revDigits.includes(s) || revLetters.includes(s);
}

/** 密码策略：公网模式 ≥10 位，局域网模式 ≥8 位；统一拒绝常见弱口令/纯重复/连续序列。 */
function validatePassword(password, { publicMode = false } = {}) {
  if (typeof password !== 'string' || !password) return { ok: false, message: '请输入访问密码' };
  if (password.length > PASSWORD_MAX_LEN) return { ok: false, message: `访问密码不能超过 ${PASSWORD_MAX_LEN} 位` };
  if (BAD_TEXT_RE.test(password)) return { ok: false, message: '访问密码不能包含控制字符或零宽字符' };
  if (password.trim().length === 0) return { ok: false, message: '访问密码不能全为空白' };
  const minLen = publicMode ? 10 : 8;
  if (password.length < minLen) {
    return { ok: false, message: publicMode ? '公网反代模式的访问密码至少需要 10 位' : '访问密码至少需要 8 位' };
  }
  const lower = password.toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  const weakHit = COMMON_WEAK.has(lower)
    || COMMON_WEAK.has(compact)
    || /(password|qwerty|admin|iloveyou|woaini|pregnancy|yunchengji)/i.test(lower);
  if (weakHit) return { ok: false, message: '访问密码过于常见，请换一个更难猜的密码' };
  if (/^(.)\1+$/.test(password)) return { ok: false, message: '访问密码不能是重复的同一个字符' };
  if (_isSequential(lower)) return { ok: false, message: '访问密码不能是连续的数字或字母序列' };
  return { ok: true, minLen };
}

// ===================== 密码哈希 =====================
function _scryptAsync(password, salt, keylen) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, SCRYPT_PARAMS, (err, key) => {
      if (err) reject(err); else resolve(key);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await _scryptAsync(password, salt, SCRYPT_PARAMS.keylen);
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

function _parsePasswordHash(stored) {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const N = Number(parts[1]); const r = Number(parts[2]); const p = Number(parts[3]);
  if (N !== SCRYPT_PARAMS.N || r !== SCRYPT_PARAMS.r || p !== SCRYPT_PARAMS.p) return null;
  let salt; let key;
  try { salt = Buffer.from(parts[4], 'base64'); key = Buffer.from(parts[5], 'base64'); } catch (e) { return null; }
  if (!salt.length || key.length !== SCRYPT_PARAMS.keylen) return null;
  return { salt, key };
}

async function verifyPassword(password) {
  if (typeof password !== 'string' || !password || password.length > PASSWORD_MAX_LEN) return false;
  let stored = '';
  try {
    const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [WEB_PASSWORD_KEY]);
    stored = row && typeof row.value === 'string' ? row.value : '';
  } catch (e) { return false; }
  const parsed = _parsePasswordHash(stored);
  if (!parsed) return false;
  try {
    const got = await _scryptAsync(password, parsed.salt, parsed.key.length);
    return got.length === parsed.key.length && crypto.timingSafeEqual(got, parsed.key);
  } catch (e) {
    log.warn('Web访问', `密码校验异常: ${_cleanText(e && e.message, 120)}`);
    return false;
  }
}

/**
 * 当前已保存密码哈希的修订指纹（sha256，不暴露哈希原文）。
 * 登录在 scrypt 校验前后各取一次：若期间管理员改密/清空密码，旧密码的校验结果作废，
 * 不能在改密吊销会话之后又给旧密码补发一个新会话。
 */
function getPasswordRevision() {
  try {
    const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [WEB_PASSWORD_KEY]);
    const stored = row && typeof row.value === 'string' ? row.value : '';
    if (!stored) return '';
    return crypto.createHash('sha256').update(stored).digest('hex');
  } catch (e) { return ''; }
}

/**
 * 设置/重置访问密码（调用方必须包在 write-queue.serialize 内，因为会写多行）。
 * 设置成功会吊销全部 Web 会话：旧密码登录的浏览器必须重新登录。
 * `publicMode` 允许调用方按「本次界面选中的公网模式」提前要求公网强度（只升不降）；
 * 不传时沿用当前保存模式，兼容旧客户端。
 */
async function setPassword(password, { by = '', publicMode } = {}) {
  const setting = readSetting();
  // 当前处于公网模式或调用方声明要开公网，都必须满足 10 位；否则允许先设 8 位局域网密码，
  // 但要记录 public_grade 供开启公网时校验。
  const requirePublic = setting.public_mode === true || publicMode === true;
  const v = validatePassword(password, { publicMode: requirePublic });
  if (!v.ok) return { ok: false, message: v.message };
  const publicGrade = validatePassword(password, { publicMode: true }).ok;
  const hash = await hashPassword(password);
  const next = _normalizeSetting({
    ...setting,
    password_updated_at: new Date().toISOString(),
    password_public_grade: publicGrade,
    updated_at: new Date().toISOString(),
    updated_by: by,
  });
  // 密码哈希与强度标记/更新时间必须同成同败：只写一半会出现「挂了新哈希但 public_grade 还是旧值」
  // 或反过来，导致公网模式绕过强度校验/改密后会话未绑定失效。两步写入放进同一事务，失败整体回滚。
  const ownTx = !db.inTransaction();
  if (ownTx) db.beginTransaction();
  try {
    _writePasswordHash(hash);
    writeSetting(next);
    if (ownTx) db.commitTransaction();
  } catch (e) {
    if (ownTx) db.rollbackTransaction();
    throw e;
  }
  // 改密是低频安全操作：返回成功前同步落盘（含 fsync）。否则进程在异步合并落盘完成前被强杀/断电，
  // 磁盘仍是旧密码——管理员以为改密成功，重启后旧密码又生效。
  try { db.saveDb(); } catch (e) {
    try { log.warn('Web访问', `改密后数据库落盘失败: ${_cleanText(e && e.message, 160)}`); } catch (_) { /* ignore */ }
  }
  const revoked = revokeAllSessions('password_changed', { by, audit: false });
  webAudit.record('password_set', { by, public_grade: publicGrade, revoked_sessions: revoked });
  return { ok: true, public_grade: publicGrade };
}

// ===================== 可信代理 / 真实 IP / 协议 =====================
function _normIp(ip) {
  if (typeof ip !== 'string') return '';
  let s = ip.trim();
  if (!s) return '';
  const zone = s.indexOf('%');
  if (zone > 0) s = s.slice(0, zone);
  if (/^::ffff:/i.test(s)) {
    const v4 = s.slice(7);
    if (net.isIP(v4) === 4) s = v4;
  }
  return s;
}

function _ipv4ToInt(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((nums[0] * 256 + nums[1]) * 256 + nums[2]) * 256 + nums[3]) >>> 0;
}

function _parseTrustedEntries(raw) {
  const out = [];
  const s = typeof raw === 'string' ? raw : '';
  for (const part of s.split(',')) {
    const item = part.trim();
    if (!item) continue;
    if (item.includes('/')) {
      const [ip, bitsRaw] = item.split('/');
      const v4 = _ipv4ToInt(_normIp(ip));
      const bits = Number(bitsRaw);
      if (v4 !== null && Number.isInteger(bits) && bits >= 0 && bits <= 32) {
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        out.push({ type: 'v4cidr', net: (v4 & mask) >>> 0, mask });
      }
      continue;
    }
    const ip = _normIp(item);
    if (net.isIP(ip)) out.push({ type: 'ip', ip });
  }
  return out;
}

let _trustedCache = { raw: null, entries: [] };
function getTrustedProxies() {
  const raw = String(process.env.PJ_WEB_TRUSTED_PROXIES ?? '127.0.0.1,::1');
  if (_trustedCache.raw !== raw) {
    _trustedCache = { raw, entries: _parseTrustedEntries(raw) };
  }
  return _trustedCache.entries;
}

function isTrustedProxyIp(ip) {
  const n = _normIp(ip);
  if (!n) return false;
  for (const e of getTrustedProxies()) {
    if (e.type === 'ip') {
      if (e.ip === n) return true;
      if (e.ip === '::1' && n === '::1') return true;
    } else if (e.type === 'v4cidr') {
      const v = _ipv4ToInt(n);
      if (v !== null && ((v & e.mask) >>> 0) === e.net) return true;
    }
  }
  return false;
}

function _remoteAddress(req) {
  return _normIp((req && req.socket && req.socket.remoteAddress) || '');
}

/** 真实客户端 IP：仅当 socket 来源是可信代理时才读取 X-Forwarded-For，并从右往左跳过可信代理。 */
function getClientIp(req) {
  const remote = _remoteAddress(req);
  if (!remote) return 'unknown';
  if (!isTrustedProxyIp(remote)) return remote;
  const h = req && req.headers ? req.headers['x-forwarded-for'] : '';
  const raw = Array.isArray(h) ? h.join(',') : (typeof h === 'string' ? h : '');
  if (!raw.trim()) return remote;
  const parts = raw.split(',').map((x) => _normIp(x));
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (!p || !net.isIP(p)) continue; // 非法段跳过，不从坏输入里造出假 IP
    if (isTrustedProxyIp(p)) continue;
    return p;
  }
  return remote;
}

function getClientProto(req) {
  if (req && req.socket && req.socket.encrypted) return 'https';
  const remote = _remoteAddress(req);
  if (!isTrustedProxyIp(remote)) return 'http';
  const h = req && req.headers ? req.headers['x-forwarded-proto'] : '';
  const raw = Array.isArray(h) ? h[0] : h;
  if (typeof raw !== 'string') return 'http';
  const first = raw.split(',')[0].trim().toLowerCase();
  return first === 'https' ? 'https' : 'http';
}

function isSecureRequest(req) {
  return getClientProto(req) === 'https';
}

function getRequestMeta(req) {
  const remote = _remoteAddress(req);
  const trusted = isTrustedProxyIp(remote);
  const ip = getClientIp(req);
  const proto = getClientProto(req);
  return { ip, remote, trusted_proxy: trusted, proto, secure: proto === 'https' };
}

// ===================== Cookie / CSRF =====================
function sessionCookieName(secure) {
  return secure ? COOKIE_SECURE : COOKIE_LAN;
}

function parseCookies(req) {
  const out = {};
  const raw = req && req.headers ? req.headers.cookie : '';
  if (typeof raw !== 'string' || !raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (!k || Object.prototype.hasOwnProperty.call(out, k)) continue;
    const v = part.slice(idx + 1).trim();
    if (v.length > 512) continue;
    out[k] = v;
  }
  return out;
}

function getSessionTokenFromRequest(req, secure) {
  const cookies = parseCookies(req);
  const name = sessionCookieName(secure);
  const v = cookies[name];
  return typeof v === 'string' ? v : '';
}

/** 同时读取 LAN / Secure 两个 Cookie 名里的令牌：登录轮换、退出与失效清理时避免留下旧会话。 */
function getSessionTokensFromRequest(req) {
  const cookies = parseCookies(req);
  const out = [];
  for (const name of [COOKIE_SECURE, COOKIE_LAN]) {
    const v = cookies[name];
    if (typeof v === 'string' && v && out.indexOf(v) === -1) out.push(v);
  }
  return out;
}

function buildSessionCookie(token, { secure }) {
  const maxAge = Math.floor(ABSOLUTE_MS / 1000);
  return `${sessionCookieName(secure)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function buildClearCookie({ secure }) {
  return `${sessionCookieName(secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

/** 退出/会话失效时两种 Cookie 名都清，避免切换协议后残留旧 Cookie。 */
function buildClearCookies() {
  return [buildClearCookie({ secure: true }), buildClearCookie({ secure: false })];
}

function verifyCsrf(session, provided) {
  if (!session || typeof session.csrf !== 'string' || !session.csrf) return false;
  if (typeof provided !== 'string' || !provided) return false;
  const a = crypto.createHash('sha256').update(session.csrf).digest();
  const b = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * 浏览器同源校验（CSRF 第二道）：
 *   · Sec-Fetch-Site: cross-site 一律拒；
 *   · 有 Origin：公网模式必须严格等于配置的公网 origin；局域网模式要求 Origin 的 host 与请求 Host 一致；
 *   · 无 Origin（curl 等非浏览器客户端）：只在没有跨站信号（无 / none / same-origin）时放行。
 * 不依赖反代改写后的 Host 做公网判定（公网只认配置的 public_origin）。
 */
function isSameOriginRequest(req, setting) {
  const sfs = String((req && req.headers && req.headers['sec-fetch-site']) || '').toLowerCase();
  if (sfs === 'cross-site') return false;
  const originRaw = req && req.headers ? req.headers.origin : '';
  const origin = typeof originRaw === 'string' ? originRaw.trim() : '';
  if (!origin) {
    return !sfs || sfs === 'none' || sfs === 'same-origin';
  }
  let u;
  try { u = new URL(origin); } catch (e) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const st = _isPlainObject(setting) ? setting : {};
  if (st.public_mode) {
    const expected = getPublicOrigin(st);
    if (!expected) return false;
    // 公网模式禁止 http Origin；也不要被 Host 改写影响
    return u.protocol === 'https:' && u.origin === expected;
  }
  const host = String((req && req.headers && req.headers.host) || '').trim().toLowerCase();
  return !!host && u.host.toLowerCase() === host;
}

// ===================== 登录限流 =====================
const _ipLimits = new Map();
const _globalLimit = { count: 0, windowStart: 0, blockedUntil: 0 };

function _pruneIpLimits(now) {
  if (_ipLimits.size < LIMITS.maxTrackedIps) return;
  for (const [k, v] of _ipLimits) {
    if ((v.blockedUntil || 0) <= now && (v.windowStart + LIMITS.perIpWindowMs) <= now) _ipLimits.delete(k);
  }
  while (_ipLimits.size >= LIMITS.maxTrackedIps) {
    let oldestKey = null; let oldestTs = Infinity;
    for (const [k, v] of _ipLimits) {
      if (v.windowStart < oldestTs) { oldestTs = v.windowStart; oldestKey = k; }
    }
    if (oldestKey === null) break;
    _ipLimits.delete(oldestKey);
  }
}

function _checkOne(rec, now, lockKey) {
  if (!rec) return 0;
  const blockedUntil = Number(rec.blockedUntil) || 0;
  if (blockedUntil > now) return blockedUntil - now;
  return 0;
}

/** 登录前检查；返回 { blocked, scope?, retryAfterSec? }。 */
function checkLoginLimit(ip, now = Date.now()) {
  _pruneIpLimits(now);
  const gRemain = _checkOne(_globalLimit, now);
  if (gRemain > 0) return { blocked: true, scope: 'global', retryAfterSec: Math.max(1, Math.ceil(gRemain / 1000)) };
  const rec = _ipLimits.get(ip);
  const ipRemain = _checkOne(rec, now);
  if (ipRemain > 0) return { blocked: true, scope: 'ip', retryAfterSec: Math.max(1, Math.ceil(ipRemain / 1000)) };
  return { blocked: false };
}

/** 记一次失败；返回 { blocked, scope?, retryAfterSec? } 表示是否刚好/已经触发封禁。 */
function recordLoginFailure(ip, now = Date.now()) {
  _pruneIpLimits(now);
  // global
  if (now - _globalLimit.windowStart >= LIMITS.globalWindowMs) {
    _globalLimit.windowStart = now;
    _globalLimit.count = 0;
  }
  _globalLimit.count += 1;
  if (_globalLimit.count >= LIMITS.globalMaxFails && _globalLimit.blockedUntil <= now) {
    _globalLimit.blockedUntil = now + LIMITS.globalLockMs;
  }
  // per-IP
  let rec = _ipLimits.get(ip);
  if (!rec || now - rec.windowStart >= LIMITS.perIpWindowMs) {
    rec = { count: 0, windowStart: now, blockedUntil: 0 };
    _ipLimits.set(ip, rec);
  }
  rec.count += 1;
  if (rec.count >= LIMITS.perIpMaxFails && rec.blockedUntil <= now) {
    rec.blockedUntil = now + LIMITS.perIpLockMs;
  }
  return checkLoginLimit(ip, now);
}

function recordLoginSuccess(ip) {
  _ipLimits.delete(ip);
}

// 在途密码校验槽位：全局与单 IP 双重上限；release 幂等，路由在 finally 中释放
const _loginSlots = new Map(); // ip -> 在途数量
let _loginSlotsTotal = 0;

/** 尝试获取一个登录校验槽位；失败返回 { ok:false, scope, retryAfterSec } 供路由返回 429。 */
function acquireLoginSlot(ip) {
  const key = String(ip || '');
  if (_loginSlotsTotal >= LIMITS.loginGlobalConcurrency) {
    return { ok: false, scope: 'global', retryAfterSec: 1 };
  }
  const used = _loginSlots.get(key) || 0;
  if (used >= LIMITS.loginPerIpConcurrency) {
    return { ok: false, scope: 'ip', retryAfterSec: 1 };
  }
  _loginSlots.set(key, used + 1);
  _loginSlotsTotal += 1;
  let released = false;
  return {
    ok: true,
    release() {
      if (released) return;
      released = true;
      const cur = _loginSlots.get(key) || 0;
      if (cur <= 1) _loginSlots.delete(key);
      else _loginSlots.set(key, cur - 1);
      _loginSlotsTotal = Math.max(0, _loginSlotsTotal - 1);
    },
  };
}

function loginSlotsInFlight() {
  return { total: _loginSlotsTotal, ips: _loginSlots.size };
}

function resetLimiters() {
  _ipLimits.clear();
  _globalLimit.count = 0;
  _globalLimit.windowStart = 0;
  _globalLimit.blockedUntil = 0;
  _loginSlots.clear();
  _loginSlotsTotal = 0;
}

// ===================== 会话存储 =====================
let _sessions = null; // Map token_hash -> session
let _persistTimer = null;
let _lastPersistAt = 0;

function _sessionsFile() {
  const dir = config.DATA_DIR || config.STORAGE_DIR || '.';
  return path.join(dir, 'web-sessions.json');
}

function _sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

function _isValidSessionShape(s, now) {
  if (!_isPlainObject(s)) return false;
  if (typeof s.token_hash !== 'string' || !/^[0-9a-f]{64}$/.test(s.token_hash)) return false;
  if (typeof s.id !== 'string' || !/^[0-9a-f]{8,32}$/.test(s.id)) return false;
  if (typeof s.csrf !== 'string' || s.csrf.length < 32 || s.csrf.length > 128) return false;
  if (!Number.isFinite(s.created_at) || !Number.isFinite(s.last_seen_at) || !Number.isFinite(s.expires_at)) return false;
  if (s.expires_at <= now) return false;
  if (now - s.last_seen_at > IDLE_MS) return false;
  return true;
}

function loadSessions() {
  if (_sessions) return _sessions;
  _sessions = new Map();
  let raw = '';
  try { raw = fs.readFileSync(_sessionsFile(), 'utf8'); } catch (e) { return _sessions; }
  try {
    const data = JSON.parse(raw);
    // 会话文件绑定设置密码时的修订指纹：若有人绕过应用接口离线替换/恢复了旧库（密码已变），
    // 旧会话文件不得继续有效（重启后也必须全部作废）。缺少修订指纹的旧格式/伪造文件一律按不匹配处理。
    const fileRev = data && typeof data.password_revision === 'string' ? data.password_revision : '';
    const curRev = getPasswordRevision();
    if (!fileRev || !curRev || fileRev !== curRev) {
      log.warn('Web访问', 'Web 会话文件与当前访问密码不匹配，已全部作废（疑似离线替换数据库、改密或旧格式文件）');
      return _sessions;
    }
    const arr = Array.isArray(data) ? data : (data && Array.isArray(data.sessions) ? data.sessions : []);
    const now = Date.now();
    for (const s of arr) {
      if (!_isValidSessionShape(s, now)) continue;
      if (_sessions.size >= MAX_SESSIONS) break;
      _sessions.set(s.token_hash, {
        token_hash: s.token_hash,
        id: s.id,
        csrf: s.csrf,
        created_at: s.created_at,
        last_seen_at: s.last_seen_at,
        expires_at: s.expires_at,
        ip: _cleanText(s.ip, 64),
        user_agent: _cleanText(s.user_agent, 200),
      });
    }
    log.info('Web访问', `已加载 ${_sessions.size} 个未过期 Web 会话`);
  } catch (e) {
    log.warn('Web访问', `会话文件损坏，已忽略并重置: ${_cleanText(e && e.message, 160)}`);
    _sessions = new Map();
  }
  return _sessions;
}

function _persistSessions() {
  try {
    const dir = config.DATA_DIR || config.STORAGE_DIR || '.';
    fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const rows = [];
    for (const s of loadSessions().values()) {
      if (s.expires_at <= now) continue;
      rows.push({
        token_hash: s.token_hash,
        id: s.id,
        csrf: s.csrf,
        created_at: s.created_at,
        last_seen_at: s.last_seen_at,
        expires_at: s.expires_at,
        ip: s.ip,
        user_agent: s.user_agent,
      });
    }
    const file = _sessionsFile();
    const tmp = `${file}.tmp-${process.pid}`;
    const payload = JSON.stringify({ version: 1, password_revision: getPasswordRevision(), sessions: rows });
    fs.writeFileSync(tmp, payload, { mode: 0o600 });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch (e) { /* Windows 忽略 */ }
    _lastPersistAt = now;
  } catch (e) {
    log.warn('Web访问', `保存 Web 会话文件失败（内存会话仍有效）: ${_cleanText(e && e.message, 160)}`);
  }
}

function _schedulePersist() {
  if (_persistTimer) return;
  _persistTimer = setTimeout(() => {
    _persistTimer = null;
    _persistSessions();
  }, 30000);
  if (_persistTimer.unref) _persistTimer.unref();
}

function _pruneExpiredSessions(now = Date.now()) {
  const map = loadSessions();
  let changed = false;
  for (const [k, s] of map) {
    if (s.expires_at <= now || now - s.last_seen_at > IDLE_MS) {
      map.delete(k);
      changed = true;
    }
  }
  return changed;
}

function createSession({ ip = '', userAgent = '' } = {}) {
  const map = loadSessions();
  const now = Date.now();
  _pruneExpiredSessions(now);
  while (map.size >= MAX_SESSIONS) {
    let oldestKey = null; let oldest = Infinity;
    for (const [k, s] of map) {
      if (s.last_seen_at < oldest) { oldest = s.last_seen_at; oldestKey = k; }
    }
    if (!oldestKey) break;
    map.delete(oldestKey);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const id = crypto.randomBytes(8).toString('hex');
  const session = {
    token_hash: _sha256(token),
    id,
    csrf,
    created_at: now,
    last_seen_at: now,
    expires_at: now + ABSOLUTE_MS,
    ip: _cleanText(ip, 64),
    user_agent: _cleanText(userAgent, 200),
  };
  map.set(session.token_hash, session);
  _persistSessions();
  return { token, csrf, session };
}

/** 按 Cookie 令牌查找会话；过期/闲置自动删除并返回 null。 */
function findSession(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const map = loadSessions();
  const now = Date.now();
  const key = _sha256(token);
  const s = map.get(key);
  if (!s) return null;
  if (s.expires_at <= now || now - s.last_seen_at > IDLE_MS) {
    map.delete(key);
    _persistSessions();
    return null;
  }
  s.last_seen_at = now;
  if (now - _lastPersistAt > 60000) _schedulePersist();
  return s;
}

function findSessionByToken(token) {
  // 与 findSession 相同，但**不**更新活跃时间：用于踢出自己/退出登录时定位当前会话
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const map = loadSessions();
  return map.get(_sha256(token)) || null;
}

function listSessions(currentId = '') {
  const map = loadSessions();
  const now = Date.now();
  if (_pruneExpiredSessions(now)) _persistSessions();
  return Array.from(map.values()).map((s) => ({
    id: s.id,
    created_at: _iso(s.created_at),
    last_seen_at: _iso(s.last_seen_at),
    expires_at: _iso(s.expires_at),
    ip: s.ip,
    user_agent: s.user_agent,
    current: !!currentId && s.id === currentId,
  })).sort((a, b) => String(b.last_seen_at).localeCompare(String(a.last_seen_at)));
}

function revokeSessionById(id) {
  if (typeof id !== 'string' || !id) return false;
  const map = loadSessions();
  let removed = false;
  for (const [k, s] of map) {
    if (s.id === id) { map.delete(k); removed = true; break; }
  }
  if (removed) _persistSessions();
  return removed;
}

function revokeSessionByToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return false;
  const map = loadSessions();
  const removed = map.delete(_sha256(token));
  if (removed) _persistSessions();
  return removed;
}

/** 清空全部 Web 会话（改密/关闭开关/恢复数据库/手动全部踢出）。返回被清数量。 */
function revokeAllSessions(reason = '', { by = '', audit = true } = {}) {
  const map = loadSessions();
  // 先清掉已过期会话再计数，避免 revoked_count 把早已失效的会话也算成「本次踢出」
  _pruneExpiredSessions(Date.now());
  const count = map.size;
  map.clear();
  if (_persistTimer) { try { clearTimeout(_persistTimer); } catch (e) { /* ignore */ } _persistTimer = null; }
  _persistSessions();
  if (audit) webAudit.record('revoke_all', { reason: _cleanText(reason, 80), by, count });
  return count;
}

/** 进程退出前把内存里的 last_seen_at 等会话状态补落盘；失败只记日志，不阻断退出。 */
function flushSessions() {
  if (_persistTimer) { try { clearTimeout(_persistTimer); } catch (e) { /* ignore */ } _persistTimer = null; }
  if (_sessions) _persistSessions();
}

/** 仅测试/诊断重置内存状态（不用于产品路由）。 */
function _resetForTests() {
  resetLimiters();
  if (_persistTimer) { try { clearTimeout(_persistTimer); } catch (e) { /* ignore */ } _persistTimer = null; }
  _sessions = null;
  _lastPersistAt = 0;
}

module.exports = {
  WEB_SETTING_KEY,
  WEB_PASSWORD_KEY,
  IDLE_MS,
  ABSOLUTE_MS,
  MAX_SESSIONS,
  COOKIE_LAN,
  COOKIE_SECURE,
  CSRF_HEADER,
  LIMITS,
  readSetting,
  writeSetting,
  hasPassword,
  normalizePublicOrigin,
  getPublicOrigin,
  isRunnableSetting,
  validatePassword,
  hashPassword,
  verifyPassword,
  getPasswordRevision,
  setPassword,
  // 代理/来源
  _normIp,
  getTrustedProxies,
  isTrustedProxyIp,
  getClientIp,
  getClientProto,
  isSecureRequest,
  getRequestMeta,
  // cookie/csrf
  sessionCookieName,
  parseCookies,
  getSessionTokenFromRequest,
  getSessionTokensFromRequest,
  buildSessionCookie,
  buildClearCookie,
  buildClearCookies,
  verifyCsrf,
  isSameOriginRequest,
  // 限流
  checkLoginLimit,
  recordLoginFailure,
  recordLoginSuccess,
  acquireLoginSlot,
  loginSlotsInFlight,
  resetLimiters,
  // 会话
  createSession,
  findSession,
  findSessionByToken,
  listSessions,
  revokeSessionById,
  revokeSessionByToken,
  revokeAllSessions,
  flushSessions,
  _resetForTests,
};