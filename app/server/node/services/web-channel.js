/**
 * 独立 Web 访问端口（0.0.41）
 *
 * 【定位】给家庭成员的浏览器提供一条独立入口：可由用户自己的 HTTPS 反向代理暴露到公网，
 * 也可在同一局域网直接访问。公网证书/域名/反代/防火墙由用户自行配置；应用只负责：
 *   ① 开关：默认关闭，只有网关管理员在设置页开启后才监听（复用同一个 Express 应用，
 *      沿用 /app/pregnancyjournal/ 前缀与现有前端，不维护第二套 UI）；
 *   ② 端口：默认 7803，`PJ_WEB_PORT`（0 = 系统分配，供回归套件用）；
 *      `PJ_WEB_HOST` 默认 0.0.0.0（局域网直连）；同机反代建议设 127.0.0.1 只让反代进来；
 *   ③ 软件内安全：进入 Express 前删除 X-Trim-*、标记 req._webChannel；该端口**不挂载**
 *      WebSocket（upgrade 直接断开），文档/配对页在 Web 闸门里 404；
 *   ④ 稳定性：端口被占/启动异常只记录 last_error 并如实返回失败，不拖垮主网关/设备通道；
 *      关闭时立刻停止监听并断开连接；重复开启/关闭竞态按 device-channel 同款收尾。
 *
 * 开关与账号状态在 app_config 保留键（web_access_*）；本模块只负责监听与状态汇总。
 */

const http = require('http');
const net = require('net');
const os = require('os');
const config = require('../config');
const log = require('../logger');
const webAccess = require('./web-access');
const webAudit = require('./web-audit');
const { DISCLAIMER_VERSION } = require('./web-disclaimer');
let _httpCompress = null;
try { _httpCompress = require('./http-compress'); } catch (e) { _httpCompress = null; }

let _srv = null;
let _app = null;
let _starting = null;
let _startCancel = null;
const _state = { lastError: null };

function _cleanStr(v, max = 200) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);
}

function _isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === '127.0.0.1' || h === '::1' || h === 'localhost' || h.startsWith('127.');
}

function _actualPort() {
  try {
    const a = _srv && _srv.address && _srv.address();
    if (a && typeof a === 'object' && Number.isInteger(a.port)) return a.port;
  } catch (e) { /* ignore */ }
  return null;
}

function _ipv4(a) {
  return a && (a.family === 'IPv4' || a.family === 4);
}

function _isVirtualIface(name) {
  // 过滤 Docker/虚拟网桥/虚拟机/WSL 等虚拟网卡；保留 br0 这种真实 LAN 网桥与 Tailscale 等可用地址（排序靠后）。
  const n = String(name || '');
  return /^(docker|br-[0-9a-f]{6,}|veth|virbr|vnet|vmnet|vethernet|wsl)/i.test(n)
    || /(vmware|virtualbox|vbox|hyper-v|wsl)/i.test(n);
}

function _lanIpScore(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4) return 99;
  if (p[0] === 192 && p[1] === 168) return 1;
  if (p[0] === 10) return 2;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return 3;
  if (p[0] === 169 && p[1] === 254) return 99; // 链路本地地址通常不可供局域网其他设备稳定访问
  return 5;
}

/**
 * 生成管理员可直接复制给家人的局域网访问地址（仅服务端管理接口返回，不暴露给匿名 Web 登录页）。
 * 只包含非回环 IPv4，优先 192.168/10/172.16-31 常见家庭内网段，过滤 Docker/虚拟网桥。
 */
function _buildLanUrls(host, port, ifaces) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) return [];
  const bindHost = String(host || '0.0.0.0').trim().toLowerCase();
  if (_isLoopbackHost(bindHost)) return [];
  const all = [];
  const seen = new Set();
  const map = ifaces || os.networkInterfaces() || {};
  for (const [name, list] of Object.entries(map)) {
    if (_isVirtualIface(name)) continue;
    for (const a of (list || [])) {
      if (!_ipv4(a) || a.internal) continue;
      const ip = String(a.address || '');
      if (!net.isIPv4(ip) || seen.has(ip)) continue;
      if (_lanIpScore(ip) >= 99) continue;
      seen.add(ip);
      all.push({ name, ip, score: _lanIpScore(ip) });
    }
  }
  if (bindHost !== '0.0.0.0' && bindHost !== '::') {
    if (net.isIPv4(bindHost)) return [`http://${bindHost}:${p}/app/pregnancyjournal/`];
    return [];
  }
  all.sort((a, b) => a.score - b.score || a.ip.localeCompare(b.ip));
  return all.slice(0, 5).map((x) => `http://${x.ip}:${p}/app/pregnancyjournal/`);
}

/** 进入 Express 前的入口处理器：打标记、删网关头、挂 API 压缩，然后交给同一个 app。 */
function _handler(req, res) {
  req._webChannel = true;
  delete req.headers['x-trim-userid'];
  delete req.headers['x-trim-isadmin'];
  delete req.headers['x-trim-username'];
  delete req.headers['x-trim-email'];
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try { if (_httpCompress) _httpCompress.gzipApiResponse(req, res); } catch (e) { /* 压缩不可用原样发送 */ }
  return _app(req, res);
}

function _closeServerQuietly(srv) {
  if (!srv) return;
  try { srv.close(); } catch (e) { /* 不在监听/已关闭 */ }
  if (typeof srv.closeAllConnections === 'function') {
    try { srv.closeAllConnections(); } catch (e) { /* ignore */ }
  }
}

function startListener() {
  if (_starting) return _starting;
  if (_srv) {
    const p = _actualPort();
    return Promise.resolve({ ok: true, already: true, port: p || config.WEB_PORT });
  }
  const st = webAccess.readSetting();
  if (!webAccess.isRunnableSetting(st)) {
    _state.lastError = 'Web 访问尚未就绪（需要开启开关、设置访问密码；公网模式还需满足密码强度并确认免责声明）';
    log.warn('Web访问', '开启失败：配置未就绪');
    return Promise.resolve({ ok: false, reason: 'not-ready' });
  }
  const port = config.WEB_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    _state.lastError = '端口配置无效（PJ_WEB_PORT 需为 0-65535，0 表示随机分配）';
    return Promise.resolve({ ok: false, reason: 'no-port' });
  }
  if (!_app) {
    _state.lastError = '应用尚未就绪';
    return Promise.resolve({ ok: false, reason: 'no-app' });
  }
  const host = _cleanStr(config.WEB_HOST || '0.0.0.0', 128) || '0.0.0.0';
  if (host !== 'localhost' && host !== '::' && !net.isIP(host)) {
    _state.lastError = `监听地址无效（PJ_WEB_HOST=${host}）`;
    log.error('Web访问', `开启失败：${_state.lastError}`);
    return Promise.resolve({ ok: false, reason: 'bad-host' });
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
  try {
    srv = http.createServer(_handler);
    _srv = srv;
    // 抗慢速连接/超大请求头的基础上限；整体请求时长保持 5 分钟，兼容大文件上传与导出。
    try {
      srv.headersTimeout = 20000;
      srv.requestTimeout = 300000;
      srv.maxHeadersCount = 100;
    } catch (e) { /* ignore */ }
    // WebSocket 只存在于统一网关入口；Web 端口上的 upgrade 一律直接断开
    srv.on('upgrade', (_req, socket) => {
      try { socket.destroy(); } catch (e) { /* ignore */ }
    });
    srv.on('close', () => finish({ ok: false, reason: 'stopped' }));
    srv.on('error', (e) => {
      // 旧 server 在已 stop / 已被新实例替换后迟到的错误：只收尾，不能污染当前
      // last_error、日志与 listen_fail 审计（否则会误导管理员以为新配置又失败了）。
      if (_srv !== srv) {
        finish({ ok: false, reason: 'stopped' });
        _closeServerQuietly(srv);
        return;
      }
      const msg = _cleanStr(e && e.message, 200) || '监听失败';
      _state.lastError = msg;
      _srv = null;
      log.error('Web访问', `监听 ${port} 失败（飞牛网关访问不受影响）: ${msg}`);
      try { webAudit.record('listen_fail', { port, host, error: msg }); } catch (err) { /* ignore */ }
      finish({ ok: false, reason: 'listen-failed' });
      // 运行期 error 可能仍握着监听句柄；先 finish（保住 listen-failed 原因）再释放。
      _closeServerQuietly(srv);
    });
    srv.listen(port, host, () => {
      if (_srv !== srv) {
        // 启动尚未完成就被 stop/替换：new Server 可能已经拿到监听句柄，必须关掉，
        // 否则会出现「已停用/已关闭但端口仍在监听」的幽灵端口。
        finish({ ok: false, reason: 'stopped' });
        _closeServerQuietly(srv);
        return;
      }
      _state.lastError = null;
      const actual = _actualPort();
      const effectivePort = actual == null ? port : actual;
      log.startup('Web 访问已开启', {
        host,
        port: effectivePort,
        configured_port: port,
        public_mode: st.public_mode === true,
        public_url: st.public_origin || '',
        lan_urls: st.public_mode === true ? [] : _buildLanUrls(host, effectivePort),
      });
      try { webAudit.record('listen_ok', { host, port: actual, public_mode: st.public_mode === true }); } catch (e) { /* ignore */ }
      finish({ ok: true, port: actual == null ? port : actual });
    });
  } catch (e) {
    const msg = _cleanStr(e && e.message, 200) || '启动异常';
    _state.lastError = msg;
    if (_srv === srv) _srv = null;
    log.error('Web访问', `启动失败: ${msg}`);
    finish({ ok: false, reason: 'exception' });
  }
  return p;
}

function stopListener() {
  if (_startCancel) _startCancel();
  if (!_srv) return;
  const srv = _srv;
  _srv = null;
  try {
    srv.close(() => { log.startup('Web 访问已关闭'); });
    if (typeof srv.closeAllConnections === 'function') {
      try { srv.closeAllConnections(); } catch (e) { /* ignore */ }
    }
  } catch (e) {
    log.warn('Web访问', `关闭失败: ${_cleanStr(e && e.message, 200)}`);
  }
}

/** 由 server.js 在全部路由与兜底挂完后调用：按已保存开关决定是否监听。 */
function attach(app) {
  _app = app;
  const st = webAccess.readSetting();
  if (!st.enabled) {
    log.startup('Web 访问未开启（默认关闭，可在「设置 → 组网与 Web 访问」开启）');
    return;
  }
  if (!webAccess.isRunnableSetting(st)) {
    log.warn('Web访问', '已保存的开关为开启，但配置未就绪或免责声明版本已变化，暂不监听（fail-closed）');
    return;
  }
  startListener();
}

/** 恢复数据库/关闭开关后重新对齐运行态：该停的停、该起的起。 */
function reconcile(reason = '') {
  const st = webAccess.readSetting();
  const runnable = webAccess.isRunnableSetting(st);
  if (!runnable) {
    const wasActive = !!_srv || !!_starting
    if (wasActive) stopListener();
    return { ok: true, listening: false, reason: 'not-runnable', changed: wasActive };
  }
  if (!_srv && !_starting && _app) {
    startListener();
    return { ok: true, listening: true, reason: reason || 'started' };
  }
  return { ok: true, listening: !!_srv, reason: 'unchanged' };
}

function status() {
  const st = webAccess.readSetting();
  const sessions = webAccess.listSessions();
  const host = config.WEB_HOST || '0.0.0.0';
  const configuredPort = config.WEB_PORT;
  const actual = _actualPort();
  const listening = !!_srv;
  const origin = webAccess.getPublicOrigin(st);
  const effectivePort = listening && actual != null ? actual : configuredPort;
  const lanUrls = st.public_mode ? [] : _buildLanUrls(host, effectivePort);
  let hostWarning = null;
  if (st.public_mode && !_isLoopbackHost(host)) {
    hostWarning = '当前 Web 端口监听在所有网卡；公网反代建议设置 PJ_WEB_HOST=127.0.0.1，仅允许本机反向代理访问 7803 端口';
  } else if (!st.public_mode && st.enabled && _isLoopbackHost(host)) {
    hostWarning = `当前仅监听本机回环地址（PJ_WEB_HOST=${host}），局域网内其他设备无法访问；如需局域网直连，请将 PJ_WEB_HOST 设为 0.0.0.0 或 NAS 的局域网 IP`;
  }
  return {
    enabled: st.enabled,
    listening,
    host,
    port: effectivePort,
    configured_port: configuredPort,
    public_mode: st.public_mode,
    public_origin: st.public_origin || '',
    public_url: st.public_origin || '',
    public_origin_effective: origin,
    url_hint: st.public_mode ? (st.public_origin || '') : `http://<NAS地址>:${effectivePort}/app/pregnancyjournal/`,
    lan_urls: lanUrls,
    disclaimer_ack: st.disclaimer_ack,
    disclaimer_version: DISCLAIMER_VERSION,
    disclaimer_ack_ok: !!(st.disclaimer_ack && st.disclaimer_ack.version === DISCLAIMER_VERSION),
    has_password: webAccess.hasPassword(),
    password_public_grade: st.password_public_grade === true,
    password_updated_at: st.password_updated_at,
    enabled_at: st.enabled_at,
    updated_at: st.updated_at,
    updated_by: st.updated_by,
    runnable: webAccess.isRunnableSetting(st),
    host_warning: hostWarning,
    trusted_proxies: String(process.env.PJ_WEB_TRUSTED_PROXIES ?? '127.0.0.1,::1'),
    sessions_count: sessions.length,
    sessions,
    last_error: _cleanStr(_state.lastError || '', 200) || null,
  };
}

module.exports = {
  attach,
  startListener,
  stopListener,
  reconcile,
  status,
  _handler,
  _actualPort,
  _buildLanUrls,
};