/**
 * 设备端口的失败限流与临时封禁（2026-12-13）
 *
 * 【为什么要它】
 * 设备端口是唯一"自带凭据"的入口，暴露在局域网（以及组网）上。令牌是 192 bit 随机、
 * 猜不出来，但下面这些事在现实中会真实发生，而且每一条都能把服务拖慢或把日志灌满：
 *   · 手机重装 App 后拿着**已撤销**的旧令牌每 30 秒重试一次；
 *   · 同一个 Wi-Fi 里有人拿脚本扫 `pj_` 前缀；
 *   · 配对页被脚本反复试 6 位码（100 万种，5 分钟窗口并不算宽）；
 *   · 系统时间错乱的设备，签名时间戳永远超出 ±300s，请求永远 401。
 *
 * 【口径】
 *   · 同一个来源 IP，5 分钟内累计 8 次"认证类失败"（缺令牌 / 令牌无效 / 签名不对 /
 *     配对码不对）⇒ 封 15 分钟，期间连正确令牌也一律 429（IP 级闸门，不分对错）；
 *   · 成功一次就清掉该 IP 的失败计数（正常设备偶尔抖一下不会被越攒越多）；
 *   · 只记内存，不落盘：重启即清空。封禁是"降噪"，不是处罚，没必要跨重启维持；
 *   · 最多跟踪 500 个 IP，超了淘汰最久没动静的 —— 不能让这个 Map 变成内存泄漏。
 *
 * 【为什么放在进 express 之前】
 * 被封的请求不该走到路由、不该解析 body、不该写业务日志（写日志本身也是成本）。
 * 所以判定在 `services/device-channel.js` 的 HTTP 层；这里的失败计数由
 * `middleware/auth.js` 与配对路由埋点（它们才知道"为什么失败"）。
 *
 * 【不要用它替代真正的鉴权】
 * 它只是限流。令牌无效 ⇒ 401 仍然由 auth 中间件返回；封禁只是把"继续试"这件事变便宜为零。
 */

const log = require('../logger');

const WINDOW_MS = 5 * 60 * 1000;   // 统计窗口
const FAIL_LIMIT = 8;              // 窗口内失败次数上限
const BLOCK_MS = 15 * 60 * 1000;   // 封禁时长
const MAX_TRACKED = 500;           // 最多跟踪多少个来源 IP

/** ip -> { fails: number[], blockedUntil: number, lastSeen: number, blockedTotal: number } */
const _m = new Map();
let _now = () => Date.now();

function _ip(ip) {
  let s = String(ip == null ? '' : ip).trim();
  // 双栈 socket 的 IPv4 映射地址归到同一来源：::ffff:192.168.1.190 == 192.168.1.190
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(s)) s = s.slice(7);
  if (s.length > 64) s = s.slice(0, 64);
  return s || 'unknown';
}

function _safeKind(kind) {
  if (typeof kind !== 'string' && typeof kind !== 'number') return '';
  return String(kind).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 32);
}

function _pruneFails(rec, now) {
  // 只保留窗口内的失败；数组本身很短（≤ FAIL_LIMIT+1），线性过滤比环形队列好读
  rec.fails = rec.fails.filter((t) => now - t < WINDOW_MS);
}

function _entry(ip, now) {
  let rec = _m.get(ip);
  if (!rec) {
    rec = { fails: [], blockedUntil: 0, lastSeen: now, blockedTotal: 0 };
    _m.set(ip, rec);
    _shrink(now);
  }
  rec.lastSeen = now;
  return rec;
}

/** 超过容量就丢掉最久没动静的（不让 Map 无限长） */
function _shrink(now) {
  if (_m.size <= MAX_TRACKED) return;
  const entries = [..._m.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
  for (let i = 0; i < entries.length - MAX_TRACKED; i++) _m.delete(entries[i][0]);
}

/**
 * 记一次认证类失败。
 * @param {string} ip
 * @param {string} kind  missing-token | bad-token | bad-sign | pair-code | …
 * @returns {{ blocked: boolean, retryAfterMs: number }}
 */
function fail(ip, kind) {
  const now = _now();
  const key = _ip(ip);
  const rec = _entry(key, now);
  // 封禁期内不再累计 fails：否则封禁 15 分钟里被脚本刷的几万次失败会把数组越堆越长，
  // 且这些失败本来也不会触发第二次封禁（与 verify_device_guard 的「封禁期内不重复计」一致）
  if (rec.blockedUntil > now) {
    return { blocked: false, retryAfterMs: rec.blockedUntil - now };
  }
  _pruneFails(rec, now);
  rec.fails.push(now);
  const safeKind = _safeKind(kind);
  if (rec.fails.length >= FAIL_LIMIT && rec.blockedUntil <= now) {
    rec.blockedUntil = now + BLOCK_MS;
    rec.fails = [];
    rec.blockedTotal += 1;
    // 只记一条 warn：这类事件的后续请求已经被 429 挡住，不会刷屏
    log.warn('设备', `来源 ${key} 连续认证失败，已临时封禁 ${Math.round(BLOCK_MS / 60000)} 分钟`, {
      kind: safeKind, limit: FAIL_LIMIT, window_min: Math.round(WINDOW_MS / 60000),
    });
    // 审计要能回答"谁被封过" —— 但审计模块依赖本模块，这里只做一次惰性调用
    try { require('./device-audit').record('guard_block', { ip: key, kind: safeKind }); } catch (e) { /* 审计失败不影响限流 */ }
    return { blocked: true, retryAfterMs: BLOCK_MS };
  }
  return { blocked: false, retryAfterMs: 0 };
}

/** 认证成功：清掉失败计数（不动已有的封禁 —— 封禁期内本来也走不到这里） */
function succeed(ip) {
  const rec = _m.get(_ip(ip));
  if (rec) rec.fails = [];
}

/** 还要被封多久（0 = 没封） */
function blockedRemain(ip) {
  const rec = _m.get(_ip(ip));
  if (!rec) return 0;
  const left = rec.blockedUntil - _now();
  return left > 0 ? left : 0;
}

/** 给网页端看的摘要（不含完整 IP 列表，避免把别人的地址摊在页面上） */
function stats() {
  const now = _now();
  let blocked = 0;
  let failing = 0;
  let blockedTotal = 0;
  const recent = [];
  for (const [ip, rec] of _m) {
    if (rec.blockedUntil > now) {
      blocked++;
      recent.push({ ip, retry_after_s: Math.ceil((rec.blockedUntil - now) / 1000) });
    }
    if (rec.fails.some((t) => now - t < WINDOW_MS)) failing++;
    blockedTotal += rec.blockedTotal || 0;
  }
  recent.sort((a, b) => b.retry_after_s - a.retry_after_s);
  return {
    blocked_now: blocked,
    failing_now: failing,
    blocked_total: blockedTotal,
    // 只露前 3 条：网页上够判断"是不是有人在试"，不用把整个表铺开
    recent_blocks: recent.slice(0, 3),
  };
}

/** 测试用：清空状态 / 替换时钟 */
function reset() {
  _m.clear();
}
function _setNow(fn) {
  _now = typeof fn === 'function' ? fn : () => Date.now();
}

module.exports = {
  fail, succeed, blockedRemain, stats, reset, _setNow,
  FAIL_LIMIT, BLOCK_MS, WINDOW_MS, MAX_TRACKED,
};