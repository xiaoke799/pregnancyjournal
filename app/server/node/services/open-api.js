'use strict';
/**
 * fnOS 开放 API 客户端（后端能力）。
 *
 * 为什么需要它（2026-12-07，对照官方文档改）：
 *   1. 「用户在应用中心 → 孕程记 → 应用设置 → 授权目录」加的目录，系统是通过
 *      `TRIM_DATA_ACCESSIBLE_PATHS` 注入的，而**环境变量只在进程启动时注入一次**。
 *      于是出现最难受的一种体验：用户授权了目录，应用里却看不到，必须重启应用才行。
 *      官方开放 API 提供 `trim.file.getSharedAccessibleFolders`，可以**运行时**查，
 *      这才是不需要重启的正解。
 *   2. 应用用户（package user）拿到 ACL，不等于**当前登录用户**能读写。
 *      官方明确要求「返回内容 / 写入前按当前用户 uid 检查」，对应 `trim.file.checkUserACL`。
 *      否则会出现「导出成功、用户在文件管理里打不开」这种假成功。
 *   3. 页面不该直接展示 `/vol1/1000/...`，用 `trim.file.convertPath` 转成
 *      「存储空间1/xxx」这种用户能看懂的名字。
 *
 * 调用约定（官方「调用方式」）：
 *   POST /api/v1/trimapp
 *   Unix Socket: /var/run/trim_open_gateway_apiscope.socket
 *   Authorization: Bearer ${TRIM_API_TOKEN}
 *   body: { reqId, req, appName, data }
 *
 * 🔴 边界与失败策略：
 *   - token 每次调用都从 `process.env` 现读，**不缓存、不落盘、不下发前端**（官方要求）。
 *   - 非 fnOS / socket 不存在 / token 缺失 ⇒ 直接判定「不可用」，抛给调用方降级，
 *     绝不让导出功能因为开放 API 不可用而整体不可用。
 *   - 所有调用都有超时（默认 2.5s）。这是页面上同步等待的路径，不能挂着不放。
 *
 * P3-124 边界加固：
 *   - 请求名/uid/路径/语言/超时/请求体全部严格校验：对象/数组/布尔/十六进制/非规范数字不再被
 *     Number()/String() 隐式转换（旧实现 `Number(null) === 0` 会把缺失 code 当成功）；
 *   - 响应体有 256KB 上限，超限立即销毁请求并返回固定失败；响应流 error/aborted 不再悬空 Promise；
 *   - 解析出的错误/日志文本剔除控制字符/零宽/双向/BOM 并按码点截断，防止恶意网关回包污染日志或 UI；
 *   - 授权目录/ACL 路径只收绝对路径（`/` 开头）、去重、限 64 条；语义路径映射只收字符串值；
 *   - 模块导出纯函数辅助（`_parseApiResponse` / `_appendBody` / `_normalizeTimeout` / `_normalizeUid` /
 *     `_normalizePaths` / `_sanitizeAppName`），供测试覆盖而无需真实 fnOS socket。
 */

const fs = require('fs');
const http = require('http');
const log = require('../logger');

const SOCKET_PATH = '/var/run/trim_open_gateway_apiscope.socket';
const API_PATH = '/api/v1/trimapp';
const DEFAULT_TIMEOUT_MS = 2500;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 30000;
const MAX_RESP_BYTES = 256 * 1024;
const MAX_MSG_CHARS = 300;
const MAX_REQ_CHARS = 120;
const MAX_PATHS = 64;
const MAX_PATH_CHARS = 1024;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_SEMANTIC_CHARS = 512;

const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;
const BAD_TEXT_G = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

const state = {
  last_error: null,
  last_ok_at: null,
  last_req: null,
  calls: 0,
  failures: 0,
};

function _safeText(v, max = MAX_MSG_CHARS) {
  let s = '';
  if (typeof v === 'string') s = v;
  else if (typeof v === 'number' && Number.isFinite(v)) s = String(v);
  else return '';
  const cleaned = s.replace(BAD_TEXT_G, ' ').trim();
  const cap = Number.isSafeInteger(max) && max > 0 ? max : MAX_MSG_CHARS;
  return Array.from(cleaned).slice(0, cap).join('').trim();
}

function _sanitizeAppName(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (/^[A-Za-z0-9._-]{1,64}$/.test(s)) return s;
  return 'pregnancyjournal';
}

function appName() {
  return _sanitizeAppName(process.env.TRIM_APPNAME);
}

function token() {
  // 官方：token 可能随重新注册/安装变化，每次现读，禁止持久化
  const raw = process.env.TRIM_API_TOKEN;
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s || s.length > 4096 || BAD_TEXT.test(s)) return '';
  return s;
}

function unavailableReason() {
  if (process.platform !== 'linux') return `非 Linux 平台（${String(process.platform)}），无开放 API`;
  if (!token()) return '缺少 TRIM_API_TOKEN（系统未注入）';
  try {
    if (!fs.existsSync(SOCKET_PATH)) return `开放 API socket 不存在：${SOCKET_PATH}`;
  } catch (e) {
    return '无法访问开放 API socket';
  }
  return null;
}

function available() {
  return unavailableReason() === null;
}

/**
 * 把开放 API 的错误码翻成「用户/管理员能照着做的一句话」。
 * 依据官方《错误码》：200001 参数不合法、200003 缺 Scope、200004 token 无效、200005 req 不存在或系统版本不支持。
 * 原始 msg 一律拼在后面，便于排查时对号入座（会先剔除控制字符并按码点截断）。
 */
function explain(code, msg, httpStatus) {
  const cleanMsg = _safeText(msg, 200);
  const raw = cleanMsg ? `（原始信息：${cleanMsg}）` : '';
  const table = {
    200001: '请求参数不合法，检查字段类型（uid 需为数字、path 需为字符串或数组）',
    200003: '应用包未声明对应的 api-scope，或 token 不含该 Scope —— 需要重新安装声明了 api-scope 的新版本',
    200004: 'token 无效或已过期，通常是应用被重装/重新注册，重启应用以获取新 token',
    200005: '当前系统版本不提供该接口（需 fnOS 1.2.0401 及以上）',
    200006: '系统内部错误，稍后重试',
  };
  let out;
  if (typeof code === 'number' && Object.prototype.hasOwnProperty.call(table, code)) out = `${table[code]}${raw}`;
  else if (httpStatus === 403) out = `被拒绝（HTTP 403）：多为 api-scope 未声明${raw}`;
  else if (httpStatus === 401) out = `未通过认证（HTTP 401）：token 缺失或无效${raw}`;
  else if (httpStatus === 404) out = `接口不存在（HTTP 404）：检查 req 名称或系统版本${raw}`;
  else out = cleanMsg || `code=${typeof code === 'number' && Number.isFinite(code) ? code : 'unknown'}`;
  return _safeText(out, MAX_MSG_CHARS);
}

function _normalizeTimeout(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_TIMEOUT_MS;
  const n = Math.floor(v);
  if (n < MIN_TIMEOUT_MS) return MIN_TIMEOUT_MS;
  if (n > MAX_TIMEOUT_MS) return MAX_TIMEOUT_MS;
  return n;
}

function _validReqName(req) {
  return typeof req === 'string' && /^[A-Za-z0-9_.-]{1,120}$/.test(req);
}

/** uid 只认正安全整数或规范十进制数字串；bool/数组/空白/0x/小数一律 null */
function _normalizeUid(uid) {
  if (typeof uid === 'number') {
    return Number.isSafeInteger(uid) && uid > 0 ? uid : null;
  }
  if (typeof uid === 'string') {
    if (!/^[1-9]\d{0,9}$/.test(uid)) return null;
    const n = Number(uid);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/** 路径参数归一：只收绝对 POSIX 路径字符串，去重、限长、限条数 */
function _normalizePaths(paths) {
  const arr = Array.isArray(paths) ? paths : [paths];
  const out = [];
  const seen = new Set();
  for (const p of arr) {
    if (typeof p !== 'string') continue;
    const s = p.trim();
    if (!s || s.length > MAX_PATH_CHARS || s.indexOf('\0') !== -1 || BAD_TEXT.test(s)) continue;
    if (!s.startsWith('/')) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= MAX_PATHS) break;
  }
  return out;
}

/** 响应 code 只认安全整数或规范十进制整数串（拒绝 null/true/数组/0x/科学计数） */
function _strictCode(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null;
  if (typeof v === 'string' && /^-?(0|[1-9]\d{0,11})$/.test(v)) {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

/** 响应体累加器：超过 MAX_RESP_BYTES 返回 false（调用方负责销毁请求） */
function _appendBody(acc, chunk) {
  if (!acc || !Array.isArray(acc.chunks) || !Number.isSafeInteger(acc.bytes) || acc.bytes < 0) return false;
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
  if (acc.bytes + buf.length > MAX_RESP_BYTES) return false;
  acc.bytes += buf.length;
  acc.chunks.push(buf);
  return true;
}

/** 解析开放 API 回包（纯函数；statusCode + body → { ok, code, msg, data }） */
function _parseApiResponse(statusCode, body) {
  const text = typeof body === 'string' ? body : '';
  if (statusCode !== 200) {
    let j = null;
    try { j = JSON.parse(text); } catch { /* 非 JSON 就只报原文 */ }
    if (j && (typeof j !== 'object' || Array.isArray(j))) j = null;
    const rawCode = j ? _strictCode(j.code) : null;
    const c = rawCode !== null ? rawCode : (Number.isSafeInteger(statusCode) && statusCode >= 100 && statusCode <= 599 ? statusCode : -2);
    const rawMsg = j && j.msg !== undefined && j.msg !== null ? j.msg : `HTTP ${statusCode}: ${_safeText(text, 200)}`;
    return {
      ok: false,
      code: c,
      msg: _safeText(explain(c, rawMsg, statusCode), MAX_MSG_CHARS),
      data: null,
    };
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { ok: false, code: -2, msg: _safeText(`响应不是 JSON：${text.slice(0, 120)}`, MAX_MSG_CHARS), data: null };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { ok: false, code: -3, msg: '开放 API 响应格式无效', data: null };
  }
  const code = _strictCode(json.code);
  if (code === null) {
    return { ok: false, code: -3, msg: '开放 API 响应缺少有效 code', data: null };
  }
  const okCode = code === 0;
  const msg = okCode
    ? _safeText(json.msg, MAX_MSG_CHARS)
    : _safeText(explain(code, json.msg, statusCode), MAX_MSG_CHARS);
  return { ok: okCode, code, msg, data: json.data === undefined ? null : json.data };
}

/**
 * 调一次开放 API。
 * @returns {Promise<{ok: boolean, code: number, msg: string, data: any}>}
 */
function call(req, data = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!_validReqName(req)) {
    return Promise.resolve({ ok: false, code: -1, msg: '开放 API 请求名无效', data: null });
  }
  const timeout = _normalizeTimeout(timeoutMs);
  let payload;
  try {
    payload = JSON.stringify({
      reqId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      req,
      appName: appName(),
      data: data === undefined ? {} : data,
    });
  } catch (e) {
    return Promise.resolve({ ok: false, code: -1, msg: '开放 API 请求数据无法序列化', data: null });
  }
  if (typeof payload !== 'string' || Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) {
    return Promise.resolve({ ok: false, code: -1, msg: '开放 API 请求数据过大', data: null });
  }

  const why = unavailableReason();
  if (why) {
    state.last_error = _safeText(why, MAX_MSG_CHARS);
    return Promise.resolve({ ok: false, code: -1, msg: why, data: null });
  }

  state.calls += 1;
  state.last_req = req;

  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      if (result.ok) {
        state.last_ok_at = new Date().toISOString();
        state.last_error = null;
      } else {
        state.failures += 1;
        state.last_error = _safeText(result.msg || `code=${result.code}`, MAX_MSG_CHARS);
      }
      resolve(result);
    };

    let r = null;
    try {
      r = http.request(
        {
          socketPath: SOCKET_PATH,
          path: API_PATH,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            Authorization: `Bearer ${token()}`,
          },
          timeout,
        },
        (res) => {
          const acc = { bytes: 0, chunks: [] };
          let tooLarge = false;
          res.on('data', (c) => {
            if (tooLarge || settled) return;
            if (!_appendBody(acc, c)) {
              tooLarge = true;
              try { res.destroy(); } catch { /* ignore */ }
              try { if (r) r.destroy(); } catch { /* ignore */ }
              done({ ok: false, code: -2, msg: '开放 API 响应过大', data: null });
            }
          });
          res.on('error', (e) => {
            if (tooLarge) return;
            const m = e && typeof e.message === 'string' ? e.message : String(e || '');
            done({ ok: false, code: -1, msg: _safeText(`开放 API 响应读取失败：${m}`, MAX_MSG_CHARS), data: null });
          });
          res.on('aborted', () => {
            if (tooLarge) return;
            done({ ok: false, code: -1, msg: '开放 API 响应被中断', data: null });
          });
          res.on('end', () => {
            if (tooLarge || settled) return;
            const body = Buffer.concat(acc.chunks).toString('utf8');
            done(_parseApiResponse(res.statusCode, body));
          });
        }
      );
      r.on('timeout', () => { try { r.destroy(new Error('timeout')); } catch { /* ignore */ } });
      r.on('error', (e) => {
        const safe = _safeText(e && e.message ? e.message : String(e || ''), 200);
        const msg = e && e.code === 'ENOENT'
          ? `连不上开放 API socket（${SOCKET_PATH}）`
          : e && e.code === 'EACCES'
            ? '开放 API socket 拒绝连接（应用用户没有权限，检查 config/resource 的 api-scope 声明）'
            : `开放 API 请求失败：${safe}`;
        // 只记一条 warn，避免用户点一下刷新刷出十几条日志
        log.warn('开放API', _safeText(msg, MAX_MSG_CHARS), { req });
        done({ ok: false, code: -1, msg: _safeText(msg, MAX_MSG_CHARS), data: null });
      });
      r.write(payload);
      r.end();
    } catch (e) {
      try { if (r) r.destroy(); } catch { /* ignore */ }
      const safe = _safeText(e && e.message ? e.message : String(e || ''), 200);
      done({ ok: false, code: -1, msg: _safeText(`开放 API 调用异常：${safe}`, MAX_MSG_CHARS), data: null });
    }
  });
}

// ---------------------------------------------------------------------------
// 授权目录：运行时查询（解决「授权后必须重启」）
// ---------------------------------------------------------------------------
let foldersCache = { at: 0, paths: null, error: null };

/**
 * 管理员通过「应用中心 → 应用设置 → 授权目录」授给本应用的固定目录。
 * 失败时返回 []（不抛），调用方按「拿不到就退回环境变量」处理。
 */
async function getSharedAccessibleFolders(opts = {}) {
  const o = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const rawMax = o.maxAgeMs === undefined ? 8000 : o.maxAgeMs;
  const maxAgeMs = (typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax >= 0)
    ? Math.min(Math.floor(rawMax), 3600000)
    : 8000;
  const force = o.force === true;
  const now = Date.now();
  if (!force && Array.isArray(foldersCache.paths) && now - foldersCache.at < maxAgeMs) {
    return foldersCache.paths.slice();
  }
  const r = await call('trim.file.getSharedAccessibleFolders', {}, o.timeoutMs);
  if (!r.ok) {
    foldersCache = { at: now, paths: null, error: _safeText(r.msg, MAX_MSG_CHARS) };
    return [];
  }
  const paths = _normalizePaths(r.data && Array.isArray(r.data.paths) ? r.data.paths : []);
  foldersCache = { at: now, paths, error: null };
  return paths.slice();
}

/**
 * 按「当前登录用户」检查路径权限。
 * @param {number|string} uid
 * @param {string|string[]} paths
 * @returns {Promise<Array<{path: string, readable: boolean, writable: boolean, deletable: boolean}>|null>}
 *          开放 API 不可用时返回 null（调用方不要据此判定「不可写」）
 */
async function checkUserACL(uid, paths, timeoutMs) {
  const uidNum = _normalizeUid(uid);
  if (uidNum === null) return null;
  const list = _normalizePaths(paths);
  if (!list.length) return [];
  const r = await call('trim.file.checkUserACL', { uid: uidNum, path: list }, timeoutMs);
  if (!r.ok || !Array.isArray(r.data)) return null;
  // 顺序与入参一一对应（官方按数组顺序返回）。用**请求时的路径**作为 path，
  // 免得系统侧归一化（去尾斜杠等）后，调用方按原路径做 Map 查不到而误显示「未知」。
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const item = r.data[i];
    const row = (item && typeof item === 'object' && !Array.isArray(item)) ? item : {};
    out.push({
      path: list[i],
      readable: row.readable === true,
      writable: row.writable === true,
      deletable: row.deletable === true,
    });
  }
  return out;
}

/**
 * 内部路径 → 用户看得懂的语义路径。
 *
 * ⚠️ 必须逐条容错：官方接口对**整批**返回一个 `status`，只要有一条路径系统认不出
 *    （例如 `/vol1/@appshare/...` 这类应用私有共享目录），整批就可能返回非 0，
 *    于是「本来能转的授权目录」也一起变空 —— 真机实测踩到过（0.0.38，
 *    `semantic` 为空但同一路径在应用中心界面能正常显示中文路径）。
 *    所以整批失败就退化成逐条转，能转几条算几条。
 *
 * @returns {Promise<Record<string,string>|null>} 原路径到展示路径的映射；完全不可用时 null
 */
async function convertPaths(paths, language = 'zh-CN', timeoutMs) {
  const list = _normalizePaths(paths);
  if (!list.length) return {};
  const lang = (typeof language === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language.trim()))
    ? language.trim()
    : 'zh-CN';

  // 🔴 回包形状有两种，必须都认（2026-12-07 真机实测发现）：
  //    ① 官方文档写的是 { status: 0, result: [{ path, semanticPath }] }
  //    ② 这台机器的网关实际返回 **数组直接挂在 data 上**：[{ path, semanticPath }]
  //    只认 ① 的写法，`semantic` 就永远是空字符串 —— 真机上「中文路径能转却没有值」的病根就在这。
  const rowsOf = (r) => {
    if (!r || !r.ok || !r.data || typeof r.data !== 'object') return null;
    if (Array.isArray(r.data)) return r.data;
    if (Array.isArray(r.data.result)) return r.data.result;
    return null;
  };

  const map = Object.create(null);
  const merge = (m, r) => {
    const rows = rowsOf(r);
    if (!rows) return m;
    for (const item of rows) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      if (typeof item.path !== 'string' || typeof item.semanticPath !== 'string') continue;
      const rawPath = item.path.trim();
      const sem = _safeText(item.semanticPath, MAX_SEMANTIC_CHARS);
      if (!rawPath || rawPath.length > MAX_PATH_CHARS || rawPath.indexOf('\0') !== -1 || BAD_TEXT.test(rawPath)) continue;
      if (!sem) continue;
      const key = rawPath.replace(/\/+$/, '');
      if (key) m[key] = sem;
      m[rawPath] = sem; // 原样也留一份，调用方传哪种都能命中
    }
    return m;
  };

  const batch = await call('trim.file.convertPath', { path: list, language: lang }, timeoutMs);
  merge(map, batch);
  const missing = list.filter(p => !map[p]);
  if (missing.length === list.length) {
    // 整批失败：逐条重试，避免一条坏路径拖垮全部。
    // 🔴 2026-12-11 审计 P2-7：逐条重试原来是**不限条数**的串行调用 —— 20 个授权目录
    //    全部转不出来时就是 20 × 2.5s = 50s，`/permission-status` 远超前端 30s 超时，
    //    用户看到的是「请求超时：服务端可能仍在处理」这种完全不相干的提示。
    //    现在最多补 6 条：够覆盖正常的几条坏路径，也不会把整个接口拖死。
    for (const one of list.slice(0, 6)) {
      const r = await call('trim.file.convertPath', { path: one, language: lang }, timeoutMs);
      merge(map, r);
    }
  }
  return Object.keys(map).length ? map : (batch.ok ? {} : null);
}

function status() {
  const why = unavailableReason();
  return {
    available: why === null,
    reason: why,
    socket: SOCKET_PATH,
    // 只报「有没有」，绝不回传 token 本身
    has_token: !!token(),
    app_name: appName(),
    last_ok_at: state.last_ok_at,
    last_error: state.last_error ? _safeText(state.last_error, MAX_MSG_CHARS) : null,
    last_req: state.last_req ? _safeText(state.last_req, MAX_REQ_CHARS) : null,
    calls: state.calls,
    failures: state.failures,
  };
}

module.exports = {
  SOCKET_PATH,
  MAX_RESP_BYTES,
  MAX_PATHS,
  available,
  call,
  explain,
  getSharedAccessibleFolders,
  checkUserACL,
  convertPaths,
  status,
  _safeText,
  _sanitizeAppName,
  _normalizeTimeout,
  _validReqName,
  _normalizeUid,
  _normalizePaths,
  _strictCode,
  _appendBody,
  _parseApiResponse,
};