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
 */

const dgram = require('dgram');
const config = require('../config');
const log = require('../logger');
const lanInfo = require('./lan-info');

const PER_IP_MS = 1000;
const GLOBAL_PER_SEC = 20;

let _sock = null;
const _lastReplyByIp = new Map();
let _globalWindow = { at: 0, count: 0 };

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

function start() {
  const port = config.DISCOVER_PORT;
  if (_sock) return { ok: true, already: true, port };
  if (!port) return { ok: false, reason: 'disabled' };
  if (!config.DEVICE_PORT) return { ok: false, reason: 'no-device-port' };
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (msg, rinfo) => {
      try {
        if (!msg || msg.length > 256) return;              // 只认极短的探询包
        if (!/pj/i.test(msg.toString('utf8'))) return;
        const ip = String((rinfo && rinfo.address) || '').replace(/^::ffff:/, '');
        if (!_allowedSource(ip)) return;
        const now = Date.now();
        if (!_rateOk(ip, now)) return;
        sock.send(_payload(ip), rinfo.port, rinfo.address);
      } catch (e) {
        // 发现失败绝不能影响主服务：这条通道是"顺手好用"，不是必需品
        log.warn('发现', `回包失败: ${e.message}`);
      }
    });
    sock.on('error', (e) => {
      log.warn('发现', `UDP ${port} 出错（局域网自动发现不可用，手输地址仍可配对）: ${e.message}`);
      try { sock.close(); } catch (_) { /* ignore */ }
      _sock = null;
    });
    // 只绑 UDP，不占 TCP 端口；绑定失败不影响设备端口（两者独立）
    sock.bind(port, '0.0.0.0', () => {
      log.startup(`局域网自动发现已开启（UDP ${port}，只在客户端通道开启时监听）`);
    });
    _sock = sock;
    return { ok: true, port };
  } catch (e) {
    log.warn('发现', `启动失败: ${e.message}`);
    return { ok: false, reason: 'exception' };
  }
}

function stop() {
  if (!_sock) return;
  try { _sock.close(); } catch (e) { /* ignore */ }
  _sock = null;
  log.startup('局域网自动发现已关闭');
}

function status() {
  return { listening: !!_sock, port: config.DISCOVER_PORT };
}

module.exports = { start, stop, status, _payload };