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
 */

const fs = require('fs');
const http = require('http');
const log = require('../logger');

const SOCKET_PATH = '/var/run/trim_open_gateway_apiscope.socket';
const API_PATH = '/api/v1/trimapp';
const DEFAULT_TIMEOUT_MS = 2500;

const state = {
  last_error: null,
  last_ok_at: null,
  last_req: null,
  calls: 0,
  failures: 0,
};

function appName() {
  return process.env.TRIM_APPNAME || 'pregnancyjournal';
}

function token() {
  // 官方：token 可能随重新注册/安装变化，每次现读，禁止持久化
  return (process.env.TRIM_API_TOKEN || '').trim();
}

function unavailableReason() {
  if (process.platform !== 'linux') return `非 Linux 平台（${process.platform}），无开放 API`;
  if (!token()) return '缺少 TRIM_API_TOKEN（系统未注入）';
  try {
    if (!fs.existsSync(SOCKET_PATH)) return `开放 API socket 不存在：${SOCKET_PATH}`;
  } catch (e) {
    return `无法访问开放 API socket：${e.message}`;
  }
  return null;
}

function available() {
  return unavailableReason() === null;
}

/**
 * 把开放 API 的错误码翻成「用户/管理员能照着做的一句话」。
 * 依据官方《错误码》：200001 参数不合法、200003 缺 Scope、200004 token 无效、200005 req 不存在或系统版本不支持。
 * 原始 msg 一律拼在后面，便于排查时对号入座。
 */
function explain(code, msg, httpStatus) {
  const raw = msg ? `（原始信息：${msg}）` : '';
  const table = {
    200001: '请求参数不合法，检查字段类型（uid 需为数字、path 需为字符串或数组）',
    200003: '应用包未声明对应的 api-scope，或 token 不含该 Scope —— 需要重新安装声明了 api-scope 的新版本',
    200004: 'token 无效或已过期，通常是应用被重装/重新注册，重启应用以获取新 token',
    200005: '当前系统版本不提供该接口（需 fnOS 1.2.0401 及以上）',
    200006: '系统内部错误，稍后重试',
  };
  if (table[code]) return `${table[code]}${raw}`;
  if (httpStatus === 403) return `被拒绝（HTTP 403）：多为 api-scope 未声明${raw}`;
  if (httpStatus === 401) return `未通过认证（HTTP 401）：token 缺失或无效${raw}`;
  if (httpStatus === 404) return `接口不存在（HTTP 404）：检查 req 名称或系统版本${raw}`;
  return msg || `code=${code}`;
}

/**
 * 调一次开放 API。
 * @returns {Promise<{ok: boolean, code: number, msg: string, data: any}>}
 */
function call(req, data = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const why = unavailableReason();
  if (why) {
    state.last_error = why;
    return Promise.resolve({ ok: false, code: -1, msg: why, data: null });
  }

  const payload = JSON.stringify({
    reqId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    req,
    appName: appName(),
    data,
  });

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
        state.last_error = result.msg || `code=${result.code}`;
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
          timeout: timeoutMs,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode !== 200) {
              let j = null;
              try { j = JSON.parse(body); } catch { /* 非 JSON 就只报原文 */ }
              const c = j && Number.isFinite(Number(j.code)) ? Number(j.code) : res.statusCode;
              return done({
                ok: false,
                code: c,
                msg: explain(c, (j && j.msg) || `HTTP ${res.statusCode}: ${body.slice(0, 200)}`, res.statusCode),
                data: null,
              });
            }
            let json = null;
            try {
              json = JSON.parse(body);
            } catch (e) {
              return done({ ok: false, code: -2, msg: `响应不是 JSON：${body.slice(0, 120)}`, data: null });
            }
            const code = Number(json.code);
            const okCode = code === 0;
            done({
              ok: okCode,
              code: Number.isFinite(code) ? code : -3,
              msg: okCode ? (json.msg || '') : explain(code, json.msg, res.statusCode),
              data: json.data === undefined ? null : json.data,
            });
          });
        }
      );
      r.on('timeout', () => { try { r.destroy(new Error('timeout')); } catch {} });
      r.on('error', (e) => {
        const msg = e && e.code === 'ENOENT'
          ? `连不上开放 API socket（${SOCKET_PATH}）`
          : e && e.code === 'EACCES'
            ? '开放 API socket 拒绝连接（应用用户没有权限，检查 config/resource 的 api-scope 声明）'
            : `开放 API 请求失败：${e.message}`;
        // 只记一条 warn，避免用户点一下刷新刷出十几条日志
        log.warn('开放API', msg, { req });
        done({ ok: false, code: -1, msg, data: null });
      });
      r.write(payload);
      r.end();
    } catch (e) {
      try { if (r) r.destroy(); } catch {}
      done({ ok: false, code: -1, msg: `开放 API 调用异常：${e.message}`, data: null });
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
async function getSharedAccessibleFolders({ maxAgeMs = 8000, force = false, timeoutMs } = {}) {
  const now = Date.now();
  if (!force && foldersCache.paths && now - foldersCache.at < maxAgeMs) {
    return foldersCache.paths;
  }
  const r = await call('trim.file.getSharedAccessibleFolders', {}, timeoutMs);
  if (!r.ok) {
    foldersCache = { at: now, paths: null, error: r.msg };
    return [];
  }
  const paths = (r.data && Array.isArray(r.data.paths) ? r.data.paths : []).filter((p) => typeof p === 'string' && p.startsWith('/'));
  foldersCache = { at: now, paths, error: null };
  return paths;
}

/**
 * 按「当前登录用户」检查路径权限。
 * @param {number|string} uid
 * @param {string|string[]} paths
 * @returns {Promise<Array<{path: string, readable: boolean, writable: boolean, deletable: boolean}>|null>}
 *          开放 API 不可用时返回 null（调用方不要据此判定「不可写」）
 */
async function checkUserACL(uid, paths, timeoutMs) {
  const uidNum = Number(uid);
  if (!Number.isFinite(uidNum) || uidNum <= 0) return null;
  const list = (Array.isArray(paths) ? paths : [paths]).filter(Boolean);
  if (!list.length) return [];
  const r = await call('trim.file.checkUserACL', { uid: uidNum, path: list }, timeoutMs);
  if (!r.ok || !Array.isArray(r.data)) return null;
  // 顺序与入参一一对应（官方按数组顺序返回）。用**请求时的路径**作为 path，
  // 免得系统侧归一化（去尾斜杠等）后，调用方按原路径做 Map 查不到而误显示「未知」。
  return r.data.map((item, i) => ({
    path: list[i] || (item && item.path) || '',
    readable: !!(item && item.readable),
    writable: !!(item && item.writable),
    deletable: !!(item && item.deletable),
  }));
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
  const list = (Array.isArray(paths) ? paths : [paths]).filter(Boolean);
  if (!list.length) return {};
  const lang = language || 'zh-CN';

  // 🔴 回包形状有两种，必须都认（2026-12-07 真机实测发现）：
  //    ① 官方文档写的是 { status: 0, result: [{ path, semanticPath }] }
  //    ② 这台机器的网关实际返回 **数组直接挂在 data 上**：[{ path, semanticPath }]
  //    只认 ① 的写法，`semantic` 就永远是空字符串 —— 真机上「中文路径能转却没有值」的病根就在这。
  const rowsOf = (r) => {
    if (!r || !r.ok || !r.data) return null;
    if (Array.isArray(r.data)) return r.data;
    if (Array.isArray(r.data.result)) return r.data.result;
    return null;
  };

  const merge = (map, r) => {
    const rows = rowsOf(r);
    if (!rows) return map;
    for (const item of rows) {
      if (!item || !item.path || !item.semanticPath) continue;
      const key = String(item.path).replace(/\/+$/, '');
      map[key] = item.semanticPath;
      map[item.path] = item.semanticPath; // 原样也留一份，调用方传哪种都能命中
    }
    return map;
  };

  const map = {};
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
  return {
    available: available(),
    reason: unavailableReason(),
    socket: SOCKET_PATH,
    // 只报「有没有」，绝不回传 token 本身
    has_token: !!token(),
    app_name: appName(),
    last_ok_at: state.last_ok_at,
    last_error: state.last_error,
    last_req: state.last_req,
    calls: state.calls,
    failures: state.failures,
  };
}

module.exports = {
  SOCKET_PATH,
  available,
  call,
  explain,
  getSharedAccessibleFolders,
  checkUserACL,
  convertPaths,
  status,
};
