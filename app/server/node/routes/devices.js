/**
 * 自建客户端配对与设备管理（2026-12-13）
 *
 * 端点（挂在 /api/v1/devices 下）：
 *   GET    /              列出已配对设备（网页端，网关身份）
 *   POST   /pair-code     生成 6 位配对码，5 分钟有效（网页端，网关身份）
 *   POST   /pair          用配对码换设备令牌（**只能在设备端口**调用）
 *   DELETE /:id           撤销某台设备（网页端；设备也可以撤销自己）
 *
 * 【为什么 /pair 必须在设备端口】它是唯一一个"没有身份也能调"的写接口。
 * 如果它在网关路径上也放行，那么任何拿到 NAS 登录态的人（= 全家）都能在没有配对码的
 * 情况下自助签发设备令牌 —— 那就等于把"设备凭据"退化成"NAS 账号"。
 *
 * 【为什么 /pair-code 必须是网关身份】能点"添加设备"的人必须先登录 NAS，
 * 否则任何人都能在公网上刷配对码。
 */

const express = require('express');
// ⚠️ 前缀必须自带 `/devices`：server.js 把所有路由文件统一挂在 `/api/v1` 下，
//    这里若只写 `/` 和 `/pair`，实际路径会变成 `/api/v1/pair`，还会和别的路由撞车
//    （`DELETE /api/v1/:id` 这类）。
const router = express.Router();
const config = require('../config');
const deviceAuth = require('../services/device-auth');
const log = require('../logger');

/**
 * 网页端身份闸门：必须是经统一网关登录的真实用户（dev 模式放行，便于本地调试）。
 * ⚠️ 不接受设备令牌 —— 设备不能再给自己签发新设备。
 */
function requireBrowserUser(req, res, next) {
  if (req._webChannel) {
    return res.status(403).json({
      code: 403,
      data: null,
      message: '需要先在飞牛桌面登录 NAS 账号才能管理设备',
    });
  }
  if (config.APP_MODE === 'dev') return next();
  const st = req.state || {};
  if (st.auth_source === 'gateway') return next();
  return res.status(403).json({
    code: 403,
    data: null,
    message: '需要先在网页端登录 NAS 账号才能管理设备',
  });
}

/**
 * 同站校验（CSRF）：网关侧的写接口靠 NAS 会话，而会话是浏览器自动带的 ——
 * 别的网站上一个表单/一段 fetch 就能替你"点开关""生成配对码"。
 * 这里只拦**跨站信号**，不拦命令行（curl 不带这些头，也就没有浏览器代发的风险）：
 *   · Sec-Fetch-Site: cross-site ⇒ 拒（现代浏览器一定带）
 *   · Sec-Fetch-Site: same-origin ⇒ 直接放行（浏览器说「页面自己的源」就是本站；中间反代改写 Host 也不影响它，见下）
 *   · 其余（same-site / 不带 Sec-Fetch-Site 的老浏览器）⇒ Origin 与 Host 主机名不一致就拒
 * 设备端口不走这条：那边是 Bearer 令牌，浏览器不会自动代发，不存在 CSRF。
 *
 * 【端口为什么不比】fnOS 网关第一段反代用 `Host $host` 转发（$host 不含端口），
 * 浏览器 Origin 却仍带访问端口（如控制台 :5666 内嵌应用 :80）。同主机不同端口
 * 属于同站嵌套，端口差异是网关规整造成的，不是跨站；所以两端都剥端口、只比主机名。
 * 真正跨主机（别的域名/IP）仍一律拒绝。
 *
 * 【为什么先认 Sec-Fetch-Site: same-origin】🔴 2026-12-22 真机（用户截图 + app.jsonl）：
 * 经飞牛远程访问（如 https://xxx.example.com:端口/app/pregnancyjournal/pair.html）打开配对页，
 * 点「生成配对码」「关闭通道」全被拒「拒绝异源请求」—— 页面 Origin 还是 example 域名，
 * 但请求经远程访问隧道进到应用时 Host 已被改写成内网地址，Origin 主机名和 Host 永远对不上。
 * Sec-Fetch-Site 是浏览器按页面自己的源判定、脚本改不了的禁改头：它说 same-origin 就是本站页面发的；
 * 跨站请求只会是 cross-site（上面已拦），同站不同主机是 same-site（仍走 Origin vs Host）。
 */
function guardSameSite(req, res, next) {
  if (req._deviceChannel) return next();
  const sfs = String(req.get('sec-fetch-site') || '').toLowerCase();
  if (sfs === 'cross-site') {
    log.warn('设备', '拒绝跨站请求', { path: req.path, sfs });
    return res.status(403).json({ code: 403, data: null, message: '拒绝跨站请求' });
  }
  // 远程访问/反代改写 Host 的链路里，只有这个浏览器自带的信号还保留真实「同源」语义
  if (sfs === 'same-origin') return next();
  const origin = req.get('origin');
  if (origin) {
    let originHostname = '';
    try {
      originHostname = new URL(origin).hostname;
    } catch (e) {
      return res.status(403).json({ code: 403, data: null, message: '来源不合法' });
    }
    const reqHost = req.get('host') || '';
    let reqHostname = '';
    if (reqHost) {
      try {
        reqHostname = new URL(`http://${reqHost}`).hostname;
      } catch (e) {
        reqHostname = reqHost;
      }
    }
    if (!reqHostname || originHostname !== reqHostname) {
      log.warn('设备', '拒绝异源请求', { path: req.path, origin });
      return res.status(403).json({ code: 403, data: null, message: '拒绝异源请求' });
    }
  }
  next();
}

// 配对接口的 IP 限流：6 位码的防线是「5 分钟 + 一次性 + 每 IP 限流 + 来源失败封禁」，
// 单码没有独立的试错次数（猜错的是别的码，记在某个码头上没有意义）；
// 这里管住单个 IP：10 分钟内最多 10 次配对请求（含成功），超过一律 429。
// 429 的形态与设备端口 device-guard 封禁对齐（P3-46）：HTTP 429 + `Retry-After` 头 + `data.retry_after_s`。
// 两处 429 客户端读的是同一份约定（安卓 `ApiClient.callOnce` 取头与 body 的较大者作 `retryAfterSec`），
// 这里只回 `data:null` 会让「还要等多久」只剩一句写死的「10 分钟」—— 窗口可能只剩 1 分钟，也可能马上到期。
const _pairHits = new Map(); // ip -> { count, resetAt }
const PAIR_WINDOW_MS = 10 * 60 * 1000;
const PAIR_WINDOW_MAX = 10;
const MAX_PAIR_TRACKED = 500;

function pairRateLimit(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  if (!_pairHits.has(ip) && _pairHits.size >= MAX_PAIR_TRACKED) {
    pruneRateLimit();
    // 过期清完仍满：淘汰重置时间最早的一条，保证 Map 有界（不能让伪造来源把内存撑爆）
    while (_pairHits.size >= MAX_PAIR_TRACKED) {
      let oldestKey = null;
      let oldestReset = Infinity;
      for (const [k, r] of _pairHits) {
        if (r.resetAt < oldestReset) { oldestReset = r.resetAt; oldestKey = k; }
      }
      if (oldestKey === null) break;
      _pairHits.delete(oldestKey);
    }
  }
  let rec = _pairHits.get(ip);
  if (!rec || rec.resetAt <= now) {
    rec = { count: 0, resetAt: now + PAIR_WINDOW_MS };
    _pairHits.set(ip, rec);
  }
  rec.count += 1;
  if (rec.count > PAIR_WINDOW_MAX) {
    log.warn('设备', `配对请求过于频繁，已拒绝: ${ip}`, { count: rec.count });
    const retryS = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
    res.set('Retry-After', String(retryS));
    return res.status(429).json({
      code: 429,
      data: { retry_after_s: retryS },
      message: `尝试过于频繁，请 ${Math.ceil(retryS / 60)} 分钟后再试`,
    });
  }
  next();
}

// 过期记录顺手清一下，避免 Map 无限长（每次调用最多清几百条，代价可忽略）
function pruneRateLimit() {
  const now = Date.now();
  for (const [ip, rec] of _pairHits) {
    if (rec.resetAt <= now) _pairHits.delete(ip);
  }
}

/** GET / —— 已配对设备列表（永不下发 token_hash） */
router.get('/devices', requireBrowserUser, (req, res) => {
  try {
    res.json({ code: 0, data: deviceAuth.listDevices(), message: 'success' });
  } catch (e) {
    log.error('设备', '读取设备列表失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '读取设备列表失败，请稍后重试' });
  }
});

/** GET /devices/delete-audit —— 设备侧业务删除追溯（P3-19 决定 B，仅网页端可查） */
router.get('/devices/delete-audit', requireBrowserUser, (req, res) => {
  try {
    const audit = require('../services/device-delete-audit');
    const rows = audit.listRecent({ limit: req.query.limit, deviceId: req.query.device_id });
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    log.error('设备', `读取删除追溯失败: ${e.message}`);
    res.json({ code: 1001, data: null, message: '读取删除追溯失败，请稍后重试' });
  }
});

/** POST /pair-code —— 生成配对码 */
router.post('/devices/pair-code', requireBrowserUser, guardSameSite, (req, res) => {
  try {
    const st = req.state || {};
    const { code, expiresIn } = deviceAuth.issuePairCode(st.username || st.user_id || '');
    res.json({ code: 0, data: { code, expires_in: expiresIn }, message: 'success' });
  } catch (e) {
    log.error('设备', '生成配对码失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '生成配对码失败，请稍后重试' });
  }
});

/**
 * POST /pair —— 配对码换令牌。
 * body: { code: "123456", name: "Redmi Note 12 Turbo" }
 * 返回的 token **只此一次**，服务端不再持有明文。
 */
router.post('/devices/pair', pairRateLimit, (req, res) => {
  pruneRateLimit();
  // 只认设备端口：网关路径上出现这个请求一律拒绝（理由见文件头）
  if (!req._deviceChannel && config.APP_MODE !== 'dev') {
    return res.status(403).json({
      code: 403,
      data: null,
      message: '配对请求必须走设备端口',
    });
  }
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { code, name } = body;
    if (!code) {
      return res.json({ code: 1001, data: null, message: '缺少配对码' });
    }
    const r = deviceAuth.consumePairCode(code);
    if (!r.ok) {
      // 配对码错了也计入失败限流：6 位只有 100 万种，单码没有试错次数（猜的是别的码），
      // 换着码试要靠这条按来源封的口子兜住（见 services/device-guard.js：8 次失败封 15 分钟）。
      try { require('../services/device-guard').fail(req.ip, 'pair-code'); } catch (e) { /* ignore */ }
      try { require('../services/device-audit').record('pair_fail', { ip: req.ip, name }); } catch (e) { /* ignore */ }
      // 不区分「不存在」和「已过期」：少给攻击者一个可用来判断码是否有效的信号
      return res.json({ code: 1002, data: null, message: '配对码无效或已过期，请在网页端重新生成' });
    }
    const dev = deviceAuth.createDevice({ name, ip: req.ip, createdBy: 'pair' });
    // 审计：谁在什么时候配了一台设备（只记名字与来源，不记 token / sign_key）
    try { require('../services/device-audit').record('pair', { ip: req.ip, device: dev.name, device_id: dev.id }); } catch (e) { /* ignore */ }
    // 顺带告诉客户端「本机现在还有哪些地址可连」（2026-12-13）。
    // 为什么在配对响应里给：手机配对时填的可能是一个局域网 IP，回到家/出门后这个地址
    // 会变（DHCP、换 Wi-Fi、走 Tailscale）。客户端拿到这一份清单，就能在家里走 lan、
    // 出门走 tailnet，不用让用户去路由器后台找地址。
    // 清单按"和这次请求同网段优先"排序 —— 手机此刻就在这个网里，第一条就是它能连通的。
    const lanInfo = require('../services/lan-info');
    let deviceScheme = 'http';
    try { deviceScheme = require('../services/device-channel').secureScheme(); } catch (e) { /* 回落 http */ }
    const baseUrls = lanInfo.urls(config.DEVICE_PORT, req.ip, deviceScheme);
    res.json({
      code: 0,
      // token 与 sign_key 都只在这里出现一次：服务端只存 token 的 sha256，
      // 丢了只能重新配对 —— 这是有意的，别为了"方便找回"存明文。
      data: {
        device_id: dev.id,
        name: dev.name,
        token: dev.token,
        sign_key: dev.signKey,
        server: {
          device_port: config.DEVICE_PORT,
          discover_port: config.DISCOVER_PORT,
          preferred: lanInfo.preferredForSource(req.ip),
          lan: baseUrls.lan,
          tailnet: baseUrls.tailnet,
        },
      },
      message: 'success',
    });
  } catch (e) {
    log.error('设备', '配对失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '配对失败，请稍后重试' });
  }
});

/**
 * DELETE /:id —— 撤销设备。
 * 允许两种调用者：① 网页端登录用户（管理处任何设备）；② 设备撤销自己（token 被泄露时自救）。
 */
/**
 * POST /devices/revoke-all —— 撤销全部设备（手机丢了、记不清是哪一台时的兜底）。
 * 只允许网关登录用户；设备自己无权一次性踢掉全家。
 */
router.post('/devices/revoke-all', requireBrowserUser, guardSameSite, (req, res) => {
  try {
    const n = deviceAuth.revokeAll();
    try { require('../services/device-audit').record('revoke_all', { by: (req.state || {}).username || '', revoked: n }); } catch (e) { /* ignore */ }
    res.json({ code: 0, data: { revoked: n }, message: 'success' });
  } catch (e) {
    log.error('设备', '撤销全部设备失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '撤销设备失败，请稍后重试' });
  }
});

router.delete('/devices/:id', guardSameSite, (req, res) => {
  const st = req.state || {};
  const isSelf = st.auth_source === 'device' && st.device_id === req.params.id;
  const isBrowser = config.APP_MODE === 'dev' || st.auth_source === 'gateway';
  if (!isSelf && !isBrowser) {
    return res.status(403).json({ code: 403, data: null, message: '无权撤销该设备' });
  }
  try {
    const ok = deviceAuth.revokeDevice(req.params.id);
    if (!ok) return res.json({ code: 1001, data: null, message: '设备不存在' });
    // 撤销是最该留痕的一步：手机丢了、令牌泄露，事后要能查到"什么时候撤的、谁撤的"
    try {
      require('../services/device-audit').record('revoke', {
        device_id: req.params.id,
        by: (req.state || {}).username || '',
        self: isSelf,
        ip: req.ip,
      });
    } catch (e) { /* ignore */ }
    res.json({ code: 0, data: { revoked: true }, message: 'success' });
  } catch (e) {
    log.error('设备', '撤销设备失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '撤销设备失败，请稍后重试' });
  }
});

/**
 * GET /devices/channel —— 通道开关状态（网页端）
 * 只读，供页面渲染开关与提示；不含任何凭据。
 */
router.get('/devices/channel', requireBrowserUser, (req, res) => {
  try {
    const deviceChannel = require('../services/device-channel');
    res.json({ code: 0, data: deviceChannel.status(), message: 'success' });
  } catch (e) {
    log.error('设备', '读取通道状态失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '读取通道状态失败，请稍后重试' });
  }
});

/**
 * POST /devices/channel —— 开 / 关通道，或只改来源策略。
 * body: { enabled: true, consent: true, allow_public?: false }  ← 开启必须显式同意
 *       { allow_public: true }                                  ← 只改来源策略（不动开关）
 *
 * 【为什么要服务端再判一次 consent】页面上的勾选框只是 UI，
 * 关掉之后一个 fetch 就能把通道打开 —— 那样「同意协议」就变成了摆设。
 */
router.post('/devices/channel', requireBrowserUser, guardSameSite, async (req, res) => {
  try {
    const deviceChannel = require('../services/device-channel');
    if (req.body !== undefined && (req.body === null || typeof req.body !== 'object' || Array.isArray(req.body))) {
      return res.status(400).json({ code: 1001, data: null, message: '请求体必须是 JSON 对象' });
    }
    const body = req.body || {};
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      return res.status(400).json({ code: 1001, data: null, message: 'enabled 必须是布尔值' });
    }
    if (body.allow_public !== undefined && typeof body.allow_public !== 'boolean') {
      return res.status(400).json({ code: 1001, data: null, message: 'allow_public 必须是布尔值' });
    }
    const st = req.state || {};
    const by = st.username || st.user_id || '';

    if (body.enabled === true) {
      if (body.consent !== true) {
        return res.json({ code: 1003, data: null, message: '开启前需要先阅读并勾选同意使用说明' });
      }
      // enable 是异步的（P3-44）：等端口真的绑上（或 EADDRINUSE）再回话 —— 被占用时如实回 1004，
      // 不再 code:0 + listening:true 谎报「已开启」；data 里带那一刻的真实状态（listening/last_error）
      const r = await deviceChannel.enable({ by, consent: true, allowPublic: body.allow_public });
      if (!r.ok) {
        const failMsg = r.reason === 'no-port'
          ? '未配置端口，无法开启'
          : r.reason === 'listen-failed'
            ? '开启失败：端口可能已被占用，请查看应用日志'
            : r.reason === 'stopped'
              ? '开启已取消：通道已关闭，需要时请重新开启'
              : '开启失败：请查看应用日志';
        return res.json({ code: 1004, data: r.status || null, message: failMsg });
      }
      try { require('../services/device-audit').record('channel_on', { by, allow_public: body.allow_public === true, ip: req.ip }); } catch (e) { /* ignore */ }
      return res.json({ code: 0, data: r.status, message: 'success' });
    }

    if (body.allow_public !== undefined) {
      const r = deviceChannel.setAllowPublic(body.allow_public === true, { by });
      // 「允许公网来源」是最该留痕的一步：它把来源白名单关掉了
      try { require('../services/device-audit').record('allow_public', { by, value: body.allow_public === true, ip: req.ip }); } catch (e) { /* ignore */ }
      return res.json({ code: 0, data: r.status, message: 'success' });
    }

    const r = deviceChannel.disable({ by });
    try { require('../services/device-audit').record('channel_off', { by, ip: req.ip }); } catch (e) { /* ignore */ }
    res.json({ code: 0, data: r.status, message: 'success' });
  } catch (e) {
    log.error('设备', '切换设备通道失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '操作失败，请稍后重试' });
  }
});

module.exports = router;
// 供回归套件直接验证限流窗口与 Map 容量（不改变路由行为）
module.exports.pairRateLimit = pairRateLimit;
module.exports._pairHits = _pairHits;