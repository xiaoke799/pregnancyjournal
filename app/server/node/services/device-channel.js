/**
 * 手机客户端通道开关（2026-12-13）
 *
 * 【为什么要有这个开关】
 * 统一网关（飞牛桌面里打开）本来就是最安全的入口：身份来自 NAS 登录态，不需要应用自己
 * 维护凭据。独立端口是**为自建 App 额外开的一个口**，它天然比网关多一份暴露面 ——
 * 所以默认必须是**关**的，只有用户明确同意后才监听，而且同意这件事要留痕。
 *
 * 【状态存在哪】
 * app_config 的 `device_channel` 一行（JSON）：
 * enabled / consent_at / consent_version / enabled_at / allow_public / by。
 * 为什么不用环境变量：开关要能在网页上随时改、改完立刻生效，而环境变量在启动时就固定了。
 *
 * 【fail-closed 的四条】
 *   ① 没有 consent_version 或版本不匹配 ⇒ 即使 enabled=true 也不监听（协议改过要重新同意）；
 *   ② 端口被别人占用 ⇒ 只记 lastError，不影响主服务；开启请求**如实回 1004**（listening:false），
 *      不谎报「已开启」（listen 是异步的，得等 listening/error 事件回来再答，P3-44）；
 *      UDP 发现端口被占 ⇒ 不影响设备端口（开启照常成功、手输地址可配对），但 discover.listening /
 *      discover.last_error 如实反映，再点「开启」会顺带重试一次发现（P3-52）；
 *   ③ 关闭开关 ⇒ 立刻 close()，不等重启；已签发的令牌保留（重新开启后继续有效），
 *      要作废请到配对页逐台撤销或「撤销全部」；
 *   ④ **来源不在内网/组网网段 ⇒ 直接 403，不进 express**（见 isAllowedSource）。
 *      这一条是防"哪天路由器把 7801 映射出去了"——那时端口虽开，公网来源仍然进不来。
 */

const config = require('../config');
const db = require('../db');
const log = require('../logger');
const net = require('net');
const fs = require('fs');
// 局域网自动发现（UDP）与「本机现在有哪些地址」：两者都比端口更"顺手好用"，
// 失败不影响主通道（见各自文件头）。require 放在这里不会形成循环 ——
// lan-discovery 内部是惰性 require 回本模块的。
const lanDiscovery = require('./lan-discovery');
const lanInfo = require('./lan-info');
// 失败限流：认证类失败（缺令牌/令牌无效/签名不对/配对码不对）累计到阈值就临时封这个 IP。
// 判定放在进 express 之前 —— 被封的请求不该走到路由、不该解析 body、不该写业务日志。
const deviceGuard = require('./device-guard');
// 响应压缩：设备端口是手机（局域网 / 内置组网）直连的 7801，sync/pull 的 JSON 是 NAS↔手机
// 最大的一股文本流量；只在这里包 res.end，网关/网页端行为不变（2026-12-23）。
const httpCompress = require('./http-compress');

const KEY = 'device_channel';
// 协议版本：改协议文案必须同时改这里，老用户会被要求重新同意（否则等于默认同意新条款）
const CONSENT_VERSION = '2026-12-13-v1';

let _srv = null;
let _app = null;
// 设备通道 TLS 选项（预留）：启动时 _loadDeviceTls() 读一次；null = 纯 HTTP。
let _tlsOptions = null;
// 正在 bind 的 Promise（startListener 返回的那个）：同一时刻连点两次「开启」时第二次等同一个结果，
// 不能因为 _srv 已建就回 already:true —— 那会在第一次其实 EADDRINUSE 时也报成功（P3-44）。
let _starting = null;
// 取消当前在途的 startListener（P3-65）：开启请求还在等 listen / UDP 发现 bind 时用户点了关闭，
// stopListener() 必须把 await 它的请求原地收尾成 { ok:false, reason:'stopped' }，并把 _starting 清掉；
// 否则 listen 回调永远不来（close 先于 listening），_starting 卡死 ⇒ 之后每次「开启」都挂死。
let _startCancel = null;
const _state = { lastError: null, blocked: 0, lastBlockedIp: '', lastBlockedAt: null };

// ============ 来源判定 ============
// 只接受「本机 / 局域网 / 组网（Tailscale 等 CGNAT 与 ULA）」来源。
// 这些网段覆盖了正常用法：手机在家连 Wi-Fi、在外面连 Tailscale，
// 都不需要把端口开到公网；反过来，任何公网扫描都会在进 express 之前被挡掉。
const MAX_IP_LEN = 64;

/** 清洗进日志 / 状态的不可信文本：去控制字符（含换行）、去首尾空白、截断（P3-126）。 */
function _cleanText(v, max = 200) {
  let s = '';
  try {
    if (typeof v === 'string') s = v;
    else if (v === null || v === undefined) s = '';
    else if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') s = String(v);
    else return '';
  } catch (e) { return ''; }
  s = s.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function _cleanStr(v, max = 200) {
  return typeof v === 'string' ? _cleanText(v, max) : '';
}

function _isPlainObject(o) {
  return o !== null && typeof o === 'object' && !Array.isArray(o);
}

function _normIp(ip) {
  if (typeof ip !== 'string') return '';
  let s = _cleanText(ip, MAX_IP_LEN);
  if (!s || s.length > MAX_IP_LEN) return '';
  const zone = s.indexOf('%');
  if (zone > 0) s = s.slice(0, zone);          // fe80::1%eth0
  // IPv4-mapped IPv6：前缀大小写不敏感（::FFFF:10.0.0.1 也要归并），且余下必须是合法 IPv4
  if (/^::ffff:/i.test(s)) {
    const v4 = s.slice(7);
    if (net.isIP(v4) === 4) s = v4;
  }
  return s;
}

function _isPrivateV4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((x) => Number(x) > 255)) return false;
  if (a === 10) return true;                       // 10.0.0.0/8
  if (a === 127) return true;                      // 本机
  if (a === 192 && b === 168) return true;         // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 169 && b === 254) return true;         // link-local
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10（Tailscale / CGNAT）
  return false;
}

/**
 * @returns {{ allowed: boolean, reason: string }}
 * 只做"来源是否属于内网/组网"的判断，不做身份判断（身份在 middleware/auth.js）。
 */
function checkSource(ip) {
  const s = _normIp(ip);
  if (!s) return { allowed: false, reason: 'unknown' };
  const low = s.toLowerCase();
  if (low === '::1' || low === 'localhost') return { allowed: true, reason: 'loopback' };
  const ver = net.isIP(s);
  if (ver === 4) {
    // 127/8 也是本机（UDP 发现的自测、本机 App 调试都会从这里来）。
    // 以前只认 ::1，导致 127.0.0.1 被判成 public-v4 —— 本机访问自己反而被拒。
    if (s.startsWith('127.')) return { allowed: true, reason: 'loopback' };
    if (_isPrivateV4(s)) return { allowed: true, reason: 'private' };
    return { allowed: false, reason: 'public-v4' };
  }
  if (ver === 6) {
    // fe80::/10 链路本地；fc00::/7 唯一本地地址（Tailscale 的 fd7a:115c:a1e0::/48 落在这里）。
    // 必须先用 net.isIP 确认是合法 IPv6 再判前缀：以前 "fcnot-an-ip" 这类畸形串也能被放行。
    const first = low.split(':')[0];
    const head = first ? parseInt(first, 16) : NaN;
    if (Number.isFinite(head) && (head & 0xffc0) === 0xfe80) {
      return { allowed: true, reason: 'link-local' };
    }
    if (Number.isFinite(head) && (head & 0xfe00) === 0xfc00) {
      return { allowed: true, reason: 'ula' };
    }
    return { allowed: false, reason: 'public-v6' };
  }
  return { allowed: false, reason: s.includes(':') ? 'public-v6' : 'public-v4' };
}

function _noteBlocked(ip) {
  _state.blocked += 1;
  _state.lastBlockedIp = _cleanText(ip, MAX_IP_LEN);
  _state.lastBlockedAt = new Date().toISOString();
  // 刷屏保护：只在第 1 次和每 50 次时落一条日志，别让扫描把 info.log 灌满
  if (_state.blocked === 1 || _state.blocked % 50 === 0) {
    log.warn('设备通道', `已拦截非内网来源访问（累计 ${_state.blocked} 次）`, { ip: _state.lastBlockedIp });
  }
}

// ============ 开关读写 ============
function readSetting() {
  try {
    const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [KEY]);
    if (!row || !row.value) {
      return { enabled: false, consent_at: null, consent_version: null, enabled_at: null, allow_public: false };
    }
    const o = JSON.parse(row.value);
    if (!_isPlainObject(o)) throw new Error('设置格式无效');
    // 严格布尔：脏 JSON 里的 "false" / 1 / 对象一律按 false（fail-closed），
    // 否则 allow_public:"false" 会被 !! 当成 true 意外放开公网来源（P3-126）。
    return {
      enabled: o.enabled === true,
      consent_at: _cleanStr(o.consent_at, 64) || null,
      consent_version: _cleanStr(o.consent_version, 32) || null,
      enabled_at: _cleanStr(o.enabled_at, 64) || null,
      allow_public: o.allow_public === true,
      by: _cleanStr(o.by, 80),
    };
  } catch (e) {
    // 读坏了一律按「关」处理：读不出来不等于可以开
    log.warn('设备通道', `读取开关失败，按关闭处理: ${_cleanText(e && e.message, 200)}`);
    return { enabled: false, consent_at: null, consent_version: null, enabled_at: null, allow_public: false };
  }
}

function writeSetting(obj) {
  const src = _isPlainObject(obj) ? obj : {};
  // 只落白名单字段并清洗，避免对象/控制字符/超长值进 app_config（P3-126）
  const val = JSON.stringify({
    enabled: src.enabled === true,
    consent_at: _cleanStr(src.consent_at, 64) || null,
    consent_version: _cleanStr(src.consent_version, 32) || null,
    enabled_at: _cleanStr(src.enabled_at, 64) || null,
    allow_public: src.allow_public === true,
    by: _cleanStr(src.by, 80),
  });
  const row = db.queryOne('SELECT id FROM app_config WHERE key = ?', [KEY]);
  if (row) {
    db.run(`UPDATE app_config SET value = ?, updated_at = datetime('now') WHERE id = ?`, [val, row.id]);
  } else {
    db.run(
      `INSERT INTO app_config (id, key, value, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [db.generateId(), KEY, val, '手机客户端通道开关与同意记录']
    );
  }
}

/**
 * 读取设备通道 TLS 凭据（预留）。证书/私钥 PEM 路径来自环境变量
 * （config.DEVICE_TLS_CERT / DEVICE_TLS_KEY），不写进仓库。
 * 两者都配且读成功 ⇒ 返回 https.createServer 选项；任一为空/读取失败 ⇒ 返回 null（纯 HTTP）。
 * 读取失败只记一条 warn（错误信息不含证书/私钥内容），回落 HTTP，不拖垮主通道。
 * 证书在进程启动时读一次，更换证书需重启进程。
 */
function _loadDeviceTls() {
  const certPath = (config.DEVICE_TLS_CERT || '').trim();
  const keyPath = (config.DEVICE_TLS_KEY || '').trim();
  if (!certPath || !keyPath) return null;
  try {
    const cert = fs.readFileSync(certPath);
    const key = fs.readFileSync(keyPath);
    if (!cert.length || !key.length) {
      log.warn('设备通道', 'TLS 证书/私钥为空，回落 HTTP');
      return null;
    }
    return { cert, key };
  } catch (e) {
    log.warn('设备通道', `TLS 凭据读取失败，回落 HTTP：${_cleanText(e && e.message, 200)}`);
    return null;
  }
}

// ============ 监听 ============
/** 只服务 /api：静态页与 SPA 兜底在这个端口上不存在，缩小暴露面。 */
function _handler(req, res) {
  req._deviceChannel = true;
  // 🔴 必须在进入 express 之前删：这个端口前面没有任何可信代理，
  //    客户端自带 `X-Trim-Userid` / `X-Trim-Isadmin` 就等于自封管理员
  //    （7799 那条临时桥就是这么把管理员视图开给全网的）。
  delete req.headers['x-trim-userid'];
  delete req.headers['x-trim-isadmin'];
  delete req.headers['x-trim-username'];
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  // 来源闸门：在进 express 之前判，省掉整条中间件链的开销，也让"被挡"这件事只有一处
  const st = readSetting();
  const srcIp = (req.socket && req.socket.remoteAddress) || '';
  if (!st.allow_public) {
    const src = checkSource(srcIp);
    if (!src.allowed) {
      _noteBlocked(srcIp);
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({
        code: 403,
        data: null,
        message: '该通道只接受内网或组网（Tailscale 等）来源；如确需公网访问，请在网页端开启「允许公网来源」',
      }));
    }
  }

  // 失败限流：同一个来源反复认证失败（旧令牌、扫 `pj_`、刷配对码、时钟不对导致签名永远超时）
  // ⇒ 封 15 分钟。放在来源闸门之后：被封的一般是内网来源，公网来源上面已经 403 了。
  // 注意它**不区分对错**：封禁期内即便带上正确令牌也返回 429 —— IP 级闸门才挡得住放大器。
  const remainMs = deviceGuard.blockedRemain(srcIp);
  if (remainMs > 0) {
    const retryS = Math.ceil(remainMs / 1000);
    res.statusCode = 429;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Retry-After', String(retryS));
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({
      code: 429,
      data: { retry_after_s: retryS },
      message: `来源认证失败次数过多，已临时限制；${Math.ceil(retryS / 60)} 分钟后再试`,
    }));
  }

  const url = req.url || '/';
  if (url !== '/api' && !url.startsWith('/api/') && !url.startsWith('/api?')) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ code: 404, data: null, message: '该端口只提供 API' }));
  }
  // API 响应 gzip（2026-12-23）：客户端声明 Accept-Encoding: gzip 才装包装（安卓端放开 identity 后才能吃到，
  // 见台账 P3-122）；不声明 / gzip;q=0 一个字节都不动；流式响应 / 小响应 / 非 2xx 自动放行。见 http-compress.js。
  try { httpCompress.gzipApiResponse(req, res); } catch (e) { /* 压缩不可用就原样发送 */ }
  return _app(req, res);
}

/**
 * 开始监听设备端口。
 * @returns {Promise<{ok:boolean, reason?:string, port?:number, already?:boolean}>}
 *
 * ⚠️ 必须等 listen 的 listening / error 事件回来再给结果（P3-44）：listen 是异步的，以前同步
 * 返回 {ok:true} ⇒ 端口被别的进程占着时，POST /devices/channel 照样回 code:0 + listening:true，
 * pair.html 显示「已开启 · 端口正在监听」，实际一个字节都没在听；routes/devices.js 里
 * 「开启失败：端口可能已被占用」的 1004 分支对真实占端口场景不可达。
 * 现在绑定失败如实回 ok:false + reason:'listen-failed'（_srv 摘掉、last_error 记下真实原因）。
 * 这个 Promise 只会 resolve、不会 reject：启动时 attach() 不 await 也不会有未处理的拒绝。
 */
function startListener() {
  if (_starting) return _starting;
  if (_srv) {
    // 已在监听：再点「开启」顺带重试一次发现（P3-52）—— UDP 端口先被占、后来腾出来时
    // 用户不用先关通道再开；发现已经在听 / 端口没配就直接回 already。
    if (lanDiscovery.status().listening || !lanDiscovery.status().port) {
      return Promise.resolve({ ok: true, already: true, port: config.DEVICE_PORT });
    }
    let retry = null;
    try { retry = lanDiscovery.start(); } catch (e) { retry = Promise.resolve({ ok: false, reason: 'exception' }); }
    return Promise.resolve(retry)
      .catch(() => ({ ok: false, reason: 'exception' }))
      .then(() => ({ ok: true, already: true, port: config.DEVICE_PORT }));
  }
  const port = config.DEVICE_PORT;
  if (!port) {
    _state.lastError = '未配置端口（PJ_DEVICE_PORT）';
    log.warn('设备通道', '开启失败：未配置端口');
    return Promise.resolve({ ok: false, reason: 'no-port' });
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    _state.lastError = '端口配置无效（PJ_DEVICE_PORT 需为 1-65535）';
    log.warn('设备通道', '开启失败：端口配置无效');
    return Promise.resolve({ ok: false, reason: 'no-port' });
  }
  if (!_app) {
    _state.lastError = '应用尚未就绪';
    return Promise.resolve({ ok: false, reason: 'no-app' });
  }
  let resolveFn = null;
  let settled = false;
  const p = new Promise((resolve) => { resolveFn = resolve; });
  const finish = (r) => {
    if (settled) return;
    settled = true;
    if (_starting === p) { _starting = null; _startCancel = null; }
    resolveFn(r);
  };
  _starting = p;
  _startCancel = () => finish({ ok: false, reason: 'stopped' });
  let srv = null;
  const tlsOptions = _loadDeviceTls();
  _tlsOptions = tlsOptions;
  try {
    if (tlsOptions) {
      const https = require('https');
      // 固化最低 TLS1.2：拒绝已弃用的 TLS1.0/1.1；不锁 cipher 白名单，避免老设备握手失败。
      srv = https.createServer({ ...tlsOptions, minVersion: 'TLSv1.2' }, _handler);
    } else {
      const http = require('http');
      srv = http.createServer(_handler);
    }
    _srv = srv;
    // 上传/导出这类长请求不被默认 2 分钟超时切断
    srv.setTimeout(120000);
    // 启动途中被 stopListener() 关掉（bind 尚未完成 / 发现还在起）：等这次 start 的请求必须收到
    // 「已取消」，不能因为 listening 事件不再到来而永远挂着（P3-65）
    srv.on('close', () => finish({ ok: false, reason: 'stopped' }));
    srv.on('error', (e) => {
      // 端口被占时**不能拖垮主服务**：网关那条照常可用，只是 App 连不上。
      const msg = _cleanText(e && e.message, 200) || '监听失败';
      _state.lastError = msg;
      if (_srv === srv) _srv = null; // 只摘自己：别把后来新建的监听引用抹掉
      log.error('设备通道', `监听 ${port} 失败（网关访问不受影响）: ${msg}`);
      finish({ ok: false, reason: 'listen-failed' });
    });
    srv.listen(port, '0.0.0.0', () => {
      // 期间已被 stopListener() 关掉：不要再报「已开启」，也不要去拉发现（P3-65）
      if (_srv !== srv) return finish({ ok: false, reason: 'stopped' });
      _state.lastError = null;
      const st = readSetting();
      log.startup('手机客户端通道已开启', { port, allow_public: st.allow_public, scheme: tlsOptions ? 'https' : 'http' });
      // 端口起来之后再开发现：反过来的话，手机上可能先发现一个还没在听的端口。
      // 等发现的 bind 结果回来再 finish（P3-52）：发现起不来（UDP 端口被占等）不影响设备端口 ——
      // 手输地址仍可配对，这里照常 ok:true —— 但开启响应 / status() 里的 discover.listening 与
      // discover.last_error 要是这一刻的真实值：看得出自动发现有没有起来、为什么没起来。
      let dp = null;
      try { dp = lanDiscovery.start(); } catch (e) { dp = Promise.resolve({ ok: false, reason: 'exception' }); }
      Promise.resolve(dp)
        .catch(() => ({ ok: false, reason: 'exception' }))
        .then(() => {
          // 等发现 bind 的这段时间里通道被关了：如实回「已取消」，不能回 ok:true（P3-65）
          if (_srv !== srv) return finish({ ok: false, reason: 'stopped' });
          finish({ ok: true, port });
        });
    });
  } catch (e) {
    const msg = _cleanText(e && e.message, 200) || '启动异常';
    _state.lastError = msg;
    if (_srv === srv) _srv = null;
    // TLS server 构造失败（非法证书/私钥等）：清掉 TLS 标记，别让 secureScheme/secure 误报 https
    if (!srv) _tlsOptions = null;
    log.error('设备通道', `启动失败: ${msg}`);
    finish({ ok: false, reason: 'exception' });
  }
  return p;
}

function stopListener() {
  // 发现先关：端口关了还回包，客户端会拿到一个连不上的地址
  lanDiscovery.stop();
  // 开启请求还在等 listen / 发现 bind：先把在途的那次 start 以「已取消」收尾并清掉 _starting（P3-65）
  if (_startCancel) _startCancel();
  if (!_srv) return;
  try {
    // 只在这期间没有新监听接手时才记「已关闭」：否则迟到的 close 回调会把日志写成
    // 「已开启」之后又冒一行「已关闭」（P3-65 复测里真实出现过）
    _srv.close(() => { if (!_srv) log.startup('手机客户端通道已关闭'); });
  } catch (e) {
    log.warn('设备通道', `关闭失败: ${_cleanText(e && e.message, 200)}`);
  }
  _srv = null;
}

/** 拿到 express app（由 server.js 在路由挂完后调用），并按已保存的开关决定是否监听。 */
function attach(app) {
  _app = app;
  const st = readSetting();
  if (!st.enabled) {
    log.startup('手机客户端通道未开启（默认关闭，可在「手机客户端」页开启）');
    return;
  }
  if (st.consent_version !== CONSENT_VERSION) {
    // 协议更新过：不替用户默认同意，等他重新确认
    log.warn('设备通道', `已保存的同意版本(${st.consent_version || '无'})与当前(${CONSENT_VERSION})不一致，暂不监听`);
    return;
  }
  startListener();
}

/** 当前设备通道走 TLS 还是明文：供地址清单 / 发现 / 配对 / 同步状态拼同一协议。 */
function secureScheme() { return _tlsOptions ? 'https' : 'http'; }

function status() {
  const st = readSetting();
  let deviceCount = 0;
  try {
    const row = db.queryOne('SELECT COUNT(*) AS n FROM device WHERE revoked_at IS NULL');
    deviceCount = row ? Number(row.n) || 0 : 0;
  } catch (e) { /* 表还没建好时按 0 显示 */ }
  const urls = lanInfo.urls(config.DEVICE_PORT, undefined, secureScheme());
  return {
    enabled: st.enabled,
    listening: !!_srv,
    port: config.DEVICE_PORT,
    secure: !!_tlsOptions,
    // 本机现在可直连的地址：手机在同一 Wi-Fi 时用 lan 那一组，在外面用 tailnet。
    // 网页端「手机客户端」页把这几行显示出来，用户就知道配对页该填哪个。
    addresses: urls,
    // 局域网自动发现（UDP）：手机在同一 Wi-Fi 下可以不用输地址，直接扫到本机
    discover: Object.assign({ port: config.DISCOVER_PORT }, lanDiscovery.status()),
    consent_at: st.consent_at,
    consent_version: st.consent_version,
    consent_required_version: CONSENT_VERSION,
    consent_ok: st.consent_version === CONSENT_VERSION,
    enabled_at: st.enabled_at,
    allow_public: st.allow_public,
    device_count: deviceCount,
    blocked_count: _state.blocked,
    last_blocked_ip: _cleanText(_state.lastBlockedIp, MAX_IP_LEN),
    last_blocked_at: _state.lastBlockedAt,
    last_error: _cleanText(_state.lastError, 200) || null,
    // 失败限流的现场：网页端据此显示"最近有人在试"
    guard: deviceGuard.stats(),
  };
}

/**
 * 开启。必须带 consent=true —— 这一条不是形式：页面上是个勾选框，
 * 服务端再判一次，避免有人用脚本把通道打开却没走同意流程。
 * 异步（P3-44）：等端口真的监听成功 / 失败再回结果 —— 被占用时 ok:false（reason:'listen-failed'），
 * 由路由如实回 1004；返回的 status 是那一刻的真实状态（listening / last_error）。
 */
async function enable(opts = {}) {
  const o = _isPlainObject(opts) ? opts : {};
  const by = _cleanText(o.by, 80);
  if (o.consent !== true) return { ok: false, reason: 'no-consent' };
  const prev = readSetting();
  const allowPublic = o.allowPublic === undefined ? prev.allow_public : o.allowPublic === true;
  writeSetting({
    enabled: true,
    consent_at: new Date().toISOString(),
    consent_version: CONSENT_VERSION,
    // 开启时间用于页面显示"这次开了多久"；重复开启就等于续一次，便于看出没关过的通道
    enabled_at: prev.enabled && prev.enabled_at ? prev.enabled_at : new Date().toISOString(),
    allow_public: allowPublic,
    by,
  });
  const r = await startListener();
  log.info('设备通道', '用户同意协议并开启通道', { by, ok: r.ok, allow_public: allowPublic });
  return { ok: r.ok, reason: r.reason, status: status() };
}

function disable(opts = {}) {
  const o = _isPlainObject(opts) ? opts : {};
  const by = _cleanText(o.by, 80);
  const st = readSetting();
  writeSetting({
    enabled: false,
    consent_at: st.consent_at,          // 保留历史同意记录，便于回溯
    consent_version: st.consent_version,
    enabled_at: st.enabled_at,
    allow_public: st.allow_public,
    by,
  });
  stopListener();
  log.info('设备通道', '用户关闭通道', { by });
  return { ok: true, status: status() };
}

/**
 * 只改「是否允许公网来源」，不动开关本身。
 * 端口监听是 0.0.0.0，这一项只影响请求进不进得来 —— 改完立即生效，不用重开端口。
 */
function setAllowPublic(allow, opts = {}) {
  const o = _isPlainObject(opts) ? opts : {};
  const by = _cleanText(o.by, 80);
  const on = allow === true;
  const st = readSetting();
  writeSetting({
    enabled: st.enabled,
    consent_at: st.consent_at,
    consent_version: st.consent_version,
    enabled_at: st.enabled_at,
    allow_public: on,
    by,
  });
  log.info('设备通道', `来源策略改为：${on ? '允许公网来源' : '仅内网/组网来源'}`, { by });
  return { ok: true, status: status() };
}

module.exports = {
  attach, status, enable, disable, setAllowPublic,
  checkSource, secureScheme, CONSENT_VERSION, KEY,
  _normIp, _cleanText, _writeSetting: writeSetting,
};