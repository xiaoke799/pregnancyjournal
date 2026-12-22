/**
 * 局域网自动发现（UDP，2026-12-13）
 *
 * 【解决什么】手机第一次配对、或者 NAS 的 IP 变了之后，用户不该去路由器后台找地址。
 * 让 App 在同一个 Wi-Fi 里广播一句「孕程记在吗」，本机单播回一句「在，端口 7801」。
 * 不经过任何第三方服务器 —— 这一点是这套通道的硬要求（用户的明确选择）。
 *
 * 【协议】故意做得极简，不引入 mDNS/Bonjour 依赖（fpk 里装不上新 npm 包）：
 *   请求：任意 UDP 数据报，内容含 `PJ`（不区分大小写），例如 `PJ?1`
 *   响应：单播回一个 JSON：
 *     { app:'pregnancyjournal', v:1, hostname, device_port, discover_port,
 *       lan:[...], tailnet:[...], pairing_required:true }
 *
 * 【安全边界】（这段比功能更值得看）
 *   · **只在「手机客户端」通道开启时监听**：通道默认关，关着的时候网络上什么都发现不了；
 *   · **只回内网/组网来源**：公网地址打过来一律不理（不解释、不回错误，省得变成一个探测器）；
 *   · **响应里没有任何秘密**：没有令牌、没有 sign_key、没有设备列表、没有路径、没有版本以外的信息；
 *   · **单播回给提问者，不广播**：避免把"这台 NAS 上装着孕期记录应用"喊给整网段；
 *   · **限速**：同一个来源 IP 每秒最多回 1 次，全局每秒最多 20 次 ——
 *     请求 20 字节、响应 ~200 字节，放大倍数不控制的话，一个伪造源地址就能拿它做反射放大。
 *   · 端口默认 7802，可用 `PJ_DISCOVER_PORT` 改，0 = 不响应。
 *   · 发现起不来（UDP 端口被占 / 无权限绑定）不影响设备端口，手输地址仍可配对；
 *     但这件事要说得出来（P3-52）：start() 等 bind 结果回来再回话，status() 带 last_error ——
 *     以前只有日志里一行 WARN、接口里只有无声的 listening:false，看不出为什么没起来。
 */

const dgram = require('dgram');
const config = require('../config');
const log = require('../logger');
const lanInfo = require('./lan-info');

const PER_IP_MS = 1000;
const GLOBAL_PER_SEC = 20;

let _sock = null;
let _bound = false;      // 收到 listening 事件（bind 真成功）才算在听；_sock 非空只代表对象建好了
let _lastError = null;   // 最近一次 bind / 运行错误的原因（status() 如实带出）
let _pending = null;     // 正在 bind 的那次 start()：{ sock, promise, finish }（P3-52）
const _lastReplyByIp = new Map();
let _globalWindow = { at: 0, count: 0 };
let _sendFail = 0;       // 回包 send 失败计数（只用于日志限频）

function _allowedSource(ip) {
  // 复用通道的来源判定（内网/组网才放行），保证"能发现"与"能连"是同一口径。
  // ⚠️ 必须**惰性 require**：device-channel 在文件头 require 了本模块，
  //    这里再在文件头 require 回去就会拿到它"还没赋值"的 exports（空对象），
  //    于是 checkSource 永远是 undefined、发现功能静默失效。
  try {
    return require('./device-channel').checkSource(ip).allowed;
  } catch (e) {
    return false;
  }
}

function _rateOk(ip, now) {
  const last = _lastReplyByIp.get(ip) || 0;
  if (now - last < PER_IP_MS) return false;
  if (now - _globalWindow.at > 1000) _globalWindow = { at: now, count: 0 };
  if (_globalWindow.count >= GLOBAL_PER_SEC) return false;
  _lastReplyByIp.set(ip, now);
  _globalWindow.count += 1;
  // 来源表别无限长（一台机器一个 key，正常只有几个）
  if (_lastReplyByIp.size > 256) {
    for (const [k, t] of _lastReplyByIp) {
      if (now - t > 60000) _lastReplyByIp.delete(k);
    }
  }
  return true;
}

function _payload(sourceIp) {
  // 地址按"和提问者同网段优先"排好：手机就在这个 Wi-Fi 里，同 /24 那条一定排第一，
  // 客户端不用挨个试、也不用白等一次超时。
  const urls = lanInfo.urls(config.DEVICE_PORT, sourceIp);
  return Buffer.from(JSON.stringify({
    app: 'pregnancyjournal',
    v: 1,
    hostname: lanInfo.snapshot().hostname,
    device_port: config.DEVICE_PORT,
    discover_port: config.DISCOVER_PORT,
    lan: urls.lan,
    tailnet: urls.tailnet,
    // 明确告诉客户端"你现在这个位置该走哪条"：同一 Wi-Fi → lan；从组网过来 → tailnet
    preferred: lanInfo.preferredForSource(sourceIp),
    pairing_required: true,
  }), 'utf8');
}

/**
 * 开始监听 UDP 发现端口。
 * @returns {Promise<{ok:boolean, port?:number, already?:boolean, reason?:string}>}
 *
 * ⚠️ bind 是异步的（P3-52，与 device-channel 的 P3-44 同一类）：以前这里同步 return { ok: true, port }，
 * 端口被别的进程占着时也回 ok:true —— 调用方以为发现起来了，实际下一拍 error 事件把 _sock 摘掉，
 * 接口里只剩一个没有原因的 listening:false。现在等 listening / error 回来才 resolve：
 * 成功 { ok:true, port }，失败 { ok:false, reason:'bind-failed' }（_lastError 记下真实 errno 文案）。
 * 这个 Promise 只会 resolve、不会 reject；发现失败不影响设备端口（手输地址仍可配对）。
 */
function start() {
  const port = config.DISCOVER_PORT;
  if (_pending) return _pending.promise;
  if (_sock) return Promise.resolve({ ok: true, already: true, port });
  if (!port) return Promise.resolve({ ok: false, reason: 'disabled' });
  if (!config.DEVICE_PORT) return Promise.resolve({ ok: false, reason: 'no-device-port' });
  let sock = null;
  try {
    sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  } catch (e) {
    _lastError = e.message || String(e);
    log.warn('发现', `启动失败: ${e.message}`);
    return Promise.resolve({ ok: false, reason: 'exception' });
  }
  let settled = false;
  let resolveFn = null;
  const promise = new Promise((resolve) => { resolveFn = resolve; });
  const pending = { sock, promise, finish: null };
  const finish = (r) => {
    if (settled) return;
    settled = true;
    if (_pending === pending) _pending = null;
    resolveFn(r);
  };
  pending.finish = finish;
  _pending = pending;
  _lastError = null;

  sock.on('message', (msg, rinfo) => {
    try {
      if (!msg || msg.length > 256) return;              // 只认极短的探询包
      if (!/pj/i.test(msg.toString('utf8'))) return;
      const ip = String((rinfo && rinfo.address) || '').replace(/^::ffff:/, '');
      if (!_allowedSource(ip)) return;
      const now = Date.now();
      if (!_rateOk(ip, now)) return;
      // ⚠️ 回调不能省：Node 的 dgram send 在「没给回调」时，同步失败会被 doSend 里
      //    `if (err && callback)` 静默吞掉（也不 emit 'error'）—— 多网卡 / 容器网桥的 NAS 上
      //    对某个来源回包失败（ENETUNREACH 等）时日志里一个字都没有。
      //    给了回调：错误只进这里（限频 WARN），不会变成 socket 'error' 事件把发现监听关掉。
      sock.send(_payload(ip), rinfo.port, rinfo.address, (err) => {
        if (!err) return;
        _sendFail += 1;
        if (_sendFail === 1 || _sendFail % 50 === 0) {
          log.warn('发现', `回包失败（累计 ${_sendFail} 次）: ${(err && err.message) || err}`);
        }
      });
    } catch (e) {
      // 发现失败绝不能影响主服务：这条通道是"顺手好用"，不是必需品
      log.warn('发现', `回包失败: ${e.message}`);
    }
  });
  sock.on('error', (e) => {
    // bind 失败（端口被占 / 无权限）或运行期出错：摘掉引用、记下原因，status() 如实反映。
    // 只记「当前这套接字」的错：已被 stop() 摘掉的旧套接字，迟到的 error 不留脏状态。
    const isCurrent = _sock === sock || (_pending && _pending.sock === sock);
    if (isCurrent) _lastError = e.message || String(e);
    log.warn('发现', `UDP ${port} 出错（局域网自动发现不可用，手输地址仍可配对）: ${e.message}`);
    if (_sock === sock) { _sock = null; _bound = false; }
    try { sock.close(); } catch (_) { /* ignore */ }
    finish({ ok: false, reason: 'bind-failed' });
  });
  sock.on('listening', () => {
    if (_sock !== sock) return; // 期间已被 stop() 关掉：不要再报「已开启」
    _bound = true;
    _lastError = null;
    log.startup(`局域网自动发现已开启（UDP ${port}，只在客户端通道开启时监听）`);
    finish({ ok: true, port });
  });
  try {
    // 只绑 UDP，不占 TCP 端口；绑定失败不影响设备端口（两者独立）
    sock.bind(port, '0.0.0.0');
  } catch (e) {
    _lastError = e.message || String(e);
    log.warn('发现', `启动失败: ${e.message}`);
    try { sock.close(); } catch (_) { /* ignore */ }
    finish({ ok: false, reason: 'exception' });
    return promise;
  }
  _sock = sock;
  return promise;
}

function stop() {
  const sock = _sock || (_pending && _pending.sock) || null;
  const had = !!sock;
  _sock = null;
  _bound = false;
  _lastError = null;
  _sendFail = 0;
  if (sock) { try { sock.close(); } catch (e) { /* ignore */ } }
  // 正在 bind 的那次 start()：以「已停止」收尾，别让等它的人一直挂着（finish 自己会清 _pending）
  if (_pending) _pending.finish({ ok: false, reason: 'stopped' });
  if (had) log.startup('局域网自动发现已关闭');
}

function status() {
  return {
    // 「在听」= 已 bind 成功（listening 事件回来过），不只是「套接字对象建好了」（P3-52）
    listening: !!_sock && _bound,
    port: config.DISCOVER_PORT,
    last_error: _lastError || null,
  };
}

module.exports = { start, stop, status, _payload };