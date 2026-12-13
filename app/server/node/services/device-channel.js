/**
 * 手机客户端通道开关（2026-12-13）
 *
 * 【为什么要有这个开关】
 * 统一网关（飞牛桌面里打开）本来就是最安全的入口：身份来自 NAS 登录态，不需要应用自己
 * 维护凭据。独立端口是**为自建 App 额外开的一个口**，它天然比网关多一份暴露面 ——
 * 所以默认必须是**关**的，只有用户明确同意后才监听，而且同意这件事要留痕。
 *
 * 【状态存在哪】
 * app_config 的 `device_channel` 一行（JSON）：enabled / consent_at / consent_version / by。
 * 为什么不用环境变量：开关要能在网页上随时改、改完立刻生效，而环境变量在启动时就固定了。
 *
 * 【fail-closed 的三条】
 *   ① 没有 consent_version 或版本不匹配 ⇒ 即使 enabled=true 也不监听（协议改过要重新同意）；
 *   ② 端口被别人占用 ⇒ 只记 lastError，不影响主服务；
 *   ③ 关闭开关 ⇒ 立刻 close()，不等重启；已签发的令牌保留（重新开启后继续有效），
 *      要作废请到配对页逐台撤销。
 */

const config = require('../config');
const db = require('../db');
const log = require('../logger');

const KEY = 'device_channel';
// 协议版本：改协议文案必须同时改这里，老用户会被要求重新同意（否则等于默认同意新条款）
const CONSENT_VERSION = '2026-12-13-v1';

let _srv = null;
let _app = null;
const _state = { lastError: null };

function readSetting() {
  try {
    const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [KEY]);
    if (!row || !row.value) return { enabled: false, consent_at: null, consent_version: null };
    const o = JSON.parse(row.value);
    return {
      enabled: !!o.enabled,
      consent_at: o.consent_at || null,
      consent_version: o.consent_version || null,
      by: o.by || '',
    };
  } catch (e) {
    // 读坏了一律按「关」处理：读不出来不等于可以开
    log.warn('设备通道', `读取开关失败，按关闭处理: ${e.message}`);
    return { enabled: false, consent_at: null, consent_version: null };
  }
}

function writeSetting(obj) {
  const val = JSON.stringify(obj);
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

/** 只服务 /api：静态页与 SPA 兜底在这个端口上不存在，缩小暴露面。 */
function _handler(req, res) {
  req._deviceChannel = true;
  // 🔴 必须在进入 express 之前删：这个端口前面没有任何可信代理，
  //    客户端自带 `X-Trim-Userid` / `X-Trim-Isadmin` 就等于自封管理员
  //    （7799 那条临时桥就是这么把管理员视图开给全网的）。
  delete req.headers['x-trim-userid'];
  delete req.headers['x-trim-isadmin'];
  delete req.headers['x-trim-username'];
  const url = req.url || '/';
  if (url !== '/api' && !url.startsWith('/api/') && !url.startsWith('/api?')) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ code: 404, data: null, message: '该端口只提供 API' }));
  }
  return _app(req, res);
}

function startListener() {
  if (_srv) return { ok: true, already: true, port: config.DEVICE_PORT };
  const port = config.DEVICE_PORT;
  if (!port) {
    _state.lastError = '未配置端口（PJ_DEVICE_PORT）';
    log.warn('设备通道', '开启失败：未配置端口');
    return { ok: false, reason: 'no-port' };
  }
  if (!_app) {
    _state.lastError = '应用尚未就绪';
    return { ok: false, reason: 'no-app' };
  }
  try {
    const http = require('http');
    _srv = http.createServer(_handler);
    // 上传/导出这类长请求不被默认 2 分钟超时切断
    _srv.setTimeout(120000);
    _srv.on('error', (e) => {
      // 端口被占时**不能拖垮主服务**：网关那条照常可用，只是 App 连不上。
      _state.lastError = e.message;
      _srv = null;
      log.error('设备通道', `监听 ${port} 失败（网关访问不受影响）: ${e.message}`);
    });
    _srv.listen(port, '0.0.0.0', () => {
      _state.lastError = null;
      log.startup('手机客户端通道已开启', { port });
    });
    return { ok: true, port };
  } catch (e) {
    _state.lastError = e.message;
    log.error('设备通道', `启动失败: ${e.message}`);
    return { ok: false, reason: 'exception' };
  }
}

function stopListener() {
  if (!_srv) return;
  try {
    _srv.close(() => log.startup('手机客户端通道已关闭'));
  } catch (e) {
    log.warn('设备通道', `关闭失败: ${e.message}`);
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

function status() {
  const st = readSetting();
  let deviceCount = 0;
  try {
    const row = db.queryOne('SELECT COUNT(*) AS n FROM device WHERE revoked_at IS NULL');
    deviceCount = row ? Number(row.n) || 0 : 0;
  } catch (e) { /* 表还没建好时按 0 显示 */ }
  return {
    enabled: st.enabled,
    listening: !!_srv,
    port: config.DEVICE_PORT,
    consent_at: st.consent_at,
    consent_version: st.consent_version,
    consent_required_version: CONSENT_VERSION,
    consent_ok: st.consent_version === CONSENT_VERSION,
    device_count: deviceCount,
    last_error: _state.lastError,
  };
}

/**
 * 开启。必须带 consent=true —— 这一条不是形式：页面上是个勾选框，
 * 服务端再判一次，避免有人用脚本把通道打开却没走同意流程。
 */
function enable({ by, consent }) {
  if (!consent) return { ok: false, reason: 'no-consent' };
  writeSetting({
    enabled: true,
    consent_at: new Date().toISOString(),
    consent_version: CONSENT_VERSION,
    by: by || '',
  });
  const r = startListener();
  log.info('设备通道', '用户同意协议并开启通道', { by: by || '', ok: r.ok });
  return { ok: r.ok, reason: r.reason, status: status() };
}

function disable({ by }) {
  const st = readSetting();
  writeSetting({
    enabled: false,
    consent_at: st.consent_at,          // 保留历史同意记录，便于回溯
    consent_version: st.consent_version,
    by: by || '',
  });
  stopListener();
  log.info('设备通道', '用户关闭通道', { by: by || '' });
  return { ok: true, status: status() };
}

module.exports = { attach, status, enable, disable, CONSENT_VERSION, KEY };