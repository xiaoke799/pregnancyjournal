/**
 * 认证中间件（飞牛 OS 统一网关模式）
 *
 * 通过统一网关访问时，fnOS 会先校验用户会话，再转发请求并在 Header 中携带用户信息：
 *   - X-Trim-Userid:   当前用户 UID
 *   - X-Trim-Isadmin:  是否为管理员 ("true"/"false")
 *   - X-Trim-Username: 当前用户名
 *
 * 审核要求：接入统一网关后，必须校验网关 Header，禁止无鉴权访问。
 * - fnOS 生产模式（APP_MODE=fnos）：缺少网关 Header 的请求返回 401
 * - 开发模式（APP_MODE=dev）：允许 fallback 到 local_user 便于本地调试
 *
 * 应用需负责自身的业务鉴权规则（用户只能访问自己的数据、管理接口需管理员身份等）。
 */

const config = require('../config');

/**
 * 从请求里取设备令牌。
 * 只认 `Authorization: Bearer <token>` 与 `X-Device-Token`，
 * **不认 URL 查询参数** —— query 会进访问日志、Referer、浏览器历史，
 * 令牌一旦落到日志里就等于长期泄露（info.log 是明文追加写的）。
 */
function _headerString(req, name) {
  const v = req.headers[name];
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0].trim() : '';
  return typeof v === 'string' ? v.trim() : '';
}

function _cleanHeaderText(v, max) {
  const cleaned = String(v || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').trim();
  return Array.from(cleaned).slice(0, max).join('');
}

function extractDeviceToken(req) {
  const h = _headerString(req, 'authorization');
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
  if (m) return m[1];
  const t = req.headers['x-device-token'];
  if (Array.isArray(t)) return typeof t[0] === 'string' ? t[0].trim() : '';
  return typeof t === 'string' ? t.trim() : '';
}

/**
 * 设备令牌（手机 App）不开放的网页端管理/导出面（P3-19 决定 B）。
 *
 * 手机端日常只做记录同步与上传；整份数据导出、备份下载、目录浏览属于
 * 网页端能力，不能让一枚设备令牌拿到整份孕期数据打包口子。
 * 路径匹配不区分大小写、允许尾斜杠，并按前缀边界判断避免误伤同名前缀路由。
 */
function isDeviceExportForbidden(reqPath) {
  let p = String(reqPath || '').split('?')[0].split('#')[0].toLowerCase();
  p = p.replace(/\/+$/, '');
  return p === '/api/v1/export' || p.startsWith('/api/v1/export/')
    || p === '/api/v1/backup' || p.startsWith('/api/v1/backup/')
    || p === '/api/v1/browse-dir' || p === '/api/v1/trust-dir'
    || p === '/api/v1/restore/preview';
}

function authMiddleware(req, res, next) {
  // ============ 独立 Web 访问通道（0.0.41） ============
  // 独立 7803 端口的请求在 services/web-channel.js 里已标记 req._webChannel 并删除全部 X-Trim-*。
  // 这条分支必须最先走：Web 通道不认网关身份、不认设备令牌，只认家庭访问会话 Cookie；
  // 网关/设备端口不会设置 _webChannel，因此也不会接受 Web Cookie。
  if (req._webChannel) {
    return require('./web-gate').webGate(req, res, next);
  }

  // 网关 Header 可能被重复发送变成数组（Node 对部分头会合并）；直接 .trim() 会 500
  const uid = _cleanHeaderText(_headerString(req, 'x-trim-userid'), 128);
  const isAdmin = _headerString(req, 'x-trim-isadmin') === 'true';
  const username = _cleanHeaderText(_headerString(req, 'x-trim-username'), 64);

  req.state = {
    user_id: uid,
    is_admin: isAdmin ? 'true' : 'false',
    username: username || (uid ? `user_${uid}` : ''),
    auth_source: uid ? 'gateway' : 'none',
  };

  // ⚠️ 路径判定**必须不区分大小写**：Express 默认路由大小写不敏感
  //    （`app.use('/api/v1', router)` 同样命中 `/API/V1/pregnancies`，而 req.path 保留原始大小写）。
  //    原先直接用 `req.path.startsWith('/api/')` 判"是不是 API 路径"，`/API/V1/...`
  //    就被当成静态资源 next() 放行 —— fnos 模式下不带任何网关 Header 也拿到 200
  //    （2026-12-21 实测，P3-36）。apiPath 只用于这里的路径闸门，req.state / req.path 不改写。
  const apiPath = String(req.path || '').toLowerCase();

  // 公开白名单路由（无需鉴权）。API 侧只放精确的 /api/health（允许尾斜杠），
  // 不再用前缀匹配把未来的 /api/health-xxx 也一并放成匿名可访问。
  const whitelistExact = new Set(['/api/health', '/api/health/', '/docs', '/docs/', '/openapi.json', '/redoc']);
  if (whitelistExact.has(apiPath)) return next();

  // 非 API 路由（静态文件等）放行
  if (!apiPath.startsWith('/api/')) return next();

  // ============ 自建客户端通道（独立端口 + 设备令牌，2026-12-13） ============
  // 为什么单独一支、而不是"有 token 就放行"：
  //   1) 设备令牌**只在设备端口上有效**（req._deviceChannel）。网关路径上出现
  //      `Authorization: Bearer pj_...` 一律忽略，继续走 NAS 登录态判定 ——
  //      否则一条 App 令牌哪天被塞进网页请求里，就等于绕过了 NAS 登录。
  //   2) 这端口上**绝不认** X-Trim-* 头。那些头只有在"统一网关已经把用户验过"的
  //      前提下才有意义；独立端口没有任何可信上游，认了就等于谁都能自封管理员
  //      （7799 那条临时桥正是这么被利用的）。server.js 的端口监听里已经先删了一遍，
  //      这里再判一次是第二道锁。
  //   3) 设备令牌**永不带管理员身份**（is_admin 固定 'false'）：
  //      logs / 推送密钥 / 恢复码重置 这三个口子，手机端没有理由碰。
  if (req._deviceChannel) {
    // 唯一免令牌入口：配对本身（这时候客户端还没有令牌，天经地义）。
    // 路径写死、方法限 POST —— 不要改成 `startsWith`，否则 `/pair-anything` 也会漏过去。
    // 它自己的防线在 routes/devices.js：一次性 6 位码 + 5 分钟有效期 + 每 IP 限流。
    if (req.method === 'POST' && req.path === '/api/v1/devices/pair') {
      req.state = {
        user_id: 'pairing',
        is_admin: 'false',
        username: '待配对设备',
        auth_source: 'pair',
      };
      return next();
    }
    const token = extractDeviceToken(req);
    if (!token) {
      try { require('../services/device-guard').fail(req.ip, 'missing-token'); } catch (e) { /* 限流不可用不影响返回 401 */ }
      return res.status(401).json({
        code: 401,
        data: null,
        message: '缺少设备令牌：请在 App 里完成配对，或在设置中重新填入配对码',
      });
    }
    let dev = null;
    try {
      dev = require('../services/device-auth').verifyToken(token);
    } catch (e) {
      // 库还没就绪等情况：按未认证处理，不要把内部错误细节回给客户端
      return res.status(503).json({ code: 503, data: null, message: '服务尚未就绪，请稍后重试' });
    }
    if (!dev) {
      // 计数但不区分"没这个令牌"和"已撤销"：对外一个口径，对内只用来限流
      try { require('../services/device-guard').fail(req.ip, 'bad-token'); } catch (e) { /* ignore */ }
      return res.status(401).json({
        code: 401,
        data: null,
        message: '设备令牌无效或已被撤销：请在 App 里重新配对',
      });
    }
    // 令牌只证明"你是谁"；签名才证明"这条请求是你刚发的、中途没被改过"。
    // 明文端口上这两件事必须分开做 —— 只验令牌，同网段抓到包的人可以改请求体、可以重放。
    let sig = null;
    try {
      sig = require('../services/device-sign').verifyRequest(req, dev);
    } catch (e) {
      // 签名模块意外异常（盘写失败 / 坏头）：按服务不可用处理，不把内部细节回给客户端
      return res.status(503).json({ code: 503, data: null, message: '请求校验暂时不可用，请稍后重试' });
    }
    if (!sig || !sig.ok) {
      // 签名失败是最常见的"设备那头出问题"：时钟漂移、sign_key 丢了、重放。
      // 也要计数 —— 每一条都过一次 HMAC + nonce 落盘，狂刷能把盘写满。
      try { require('../services/device-guard').fail(req.ip, 'bad-sign'); } catch (e) { /* ignore */ }
      return res.status(401).json({ code: 401, data: null, message: sig.message || '请求校验失败' });
    }
    // 认证通了就把这个 IP 的失败计数清零：正常设备偶尔超时一次，不该越攒越多。
    try { require('../services/device-guard').succeed(req.ip); } catch (e) { /* ignore */ }
    if (isDeviceExportForbidden(req.path)) {
      return res.status(403).json({
        code: 403,
        data: null,
        message: '该功能仅支持网页端使用：设备令牌不能访问导出、备份或目录浏览接口',
      });
    }
    req.state = {
      user_id: `device:${dev.id}`,
      // 固定 false：设备端不参与任何管理员操作，见上面第 3 条
      is_admin: 'false',
      username: dev.name || '客户端',
      auth_source: 'device',
      device_id: dev.id,
      device_scope: dev.scope || 'write',
    };
    try { require('../services/device-auth').touchDevice(dev.id, req.ip); } catch (e) { /* 活跃时间是观测数据，写失败不影响请求 */ }
    // P3-19 决定 B：设备侧业务删除留 device_id + 时间追溯（仅删除类请求挂钩子，失败不影响业务）
    try { require('../services/device-delete-audit').watch(req, res); } catch (e) { /* 审计是观测能力，不能挡住业务 */ }
    return next();
  }

  // 生产模式（fnOS 网关）：必须有网关鉴权 Header，否则拒绝
  if (config.APP_MODE === 'fnos') {
    if (!uid) {
      return res.status(401).json({
        code: 401,
        data: null,
        message: 'Unauthorized: missing gateway authentication headers',
      });
    }
    // 网关已通过鉴权，放行
    return next();
  }

  // 开发模式：允许 fallback 便于本地调试
  if (!uid) {
    req.state.user_id = 'local_user';
    req.state.username = '本地用户';
    req.state.auth_source = 'fallback';
  }
  next();
}

/**
 * 直连本机 / 内网 —— **仅用于诊断/日志展示，已不参与鉴权决策**（2026-12-06）。
 * 历史：它曾在 requireAdmin 里当 IP 兜底，但那条分支在生产不可达，
 * 且属于「拿 IP 当凭据」的弱设计，已移除（见 requireAdmin 的注释）。
 *
 * ⚠️ 只用 express 的 `req.ip`（它本身从 socket 派生、且遵循 trust proxy 决策）。
 *    不要再回退去读 `req.socket.remoteAddress`：那是第二处出处，还会绕开 trust proxy 的判断。
 * ⚠️ **拿不到 IP 一律不视为本地**。历史坑：本判定原写在 logs.js，写成
 *    `if (!req.ip || req.ip === 'unknown') return true;` —— 而真实部署所有请求都从统一网关
 *    经 Unix Socket 进来、**根本没有 IP** ⇒ 那条「仅允许本地访问」在线上恒真、形同虚设。
 */
function isDirectLocal(req) {
  let ip = req && typeof req.ip === 'string' ? req.ip.trim() : '';
  if (!ip || ip === 'unknown') return false;
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return true;
  // 严格四段十进制校验：旧 startsWith('192.168.') 会把 '192.168.evil' 也当本地
  const m = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/**
 * 「整体性 / 破坏性操作」的管理员闸门（2026-09-30 上架前加固 B2；2026-12-07 分档定版）。
 *
 * 【为什么需要】应用内**有意不做用户隔离**（家庭共用是设计目标），网关鉴权只保证
 * 「登录过 NAS」。上架前，NAS 上**任何账号**都能：恢复/导入备份（整库覆盖）、
 * 导出整份数据、浏览并下载任意目录、改推送配置、读日志 —— 孕期照片与产检报告
 * 等于对全家人（以及任何拿到 NAS 账号的人）敞开。
 *
 * 【现在只有 3 处挂 requireAdmin】—— 别照 2026-09-30 的旧口径往上加：
 *   ① routes/logs.js 三条（GET /logs、GET /logs/stats、DELETE /logs）
 *   ② routes/push-channel-router.js 的 `POST ${base}/config`（写共用密钥）
 *   ③ routes/export.js 的 `POST /restore-code/reset`（忘记恢复码的唯一出口，只清空不写入）
 *
 * 【其余全归各自的口子】分档真源写在 `routes/export.js` 文件头（2026-12-07 定版）：
 *   · 会覆盖/抹掉数据的 5 条（/restore、/restore-latest、/export/import-json、
 *     /export/import-dir、/export/restore-db）⇒ 校验**恢复码**（没设过码就拒绝），不是管理员；
 *   · 备份、单份与整份导出、目录浏览与下载、信任授权目录 ⇒ 只 verifyAuth，家人可用。
 *   ⚠️ 「备份/整份导出/目录浏览也锁管理员」那一版确实上线过，结果是家人连自己的相册都
 *      导不出来，当天回滚（见 export.js 文件头「早先两版收口都试过」）。要改这一档，
 *      先读 `tools/verify/verify_admin_gate.js` —— 它是分档的唯一断言真源（S3 段把
 *      export.js 的 requireAdmin 出现次数钉死为 2）。
 *   ⚠️ **明确不锁**：逐条增删改（记一笔、删错的那一条、传照片）、单份 CSV / 日记 PDF /
 *      相册 PDF 导出、以及一切只读查询。⇒ 家人的**可见性与日常操作零变化**。
 *
 * 【语义】与 logs.js 原有的 checkAdmin **逐字一致**（本次只是抽出来共用，不引入新判定）：
 *   ① `APP_MODE=dev` → 放行（本地调试，也是回归套件跑的模式）
 *   ② 网关身份（auth_source === 'gateway'）→ 必须是 `is_admin === 'true'`
 *   ③ 直连本机/内网（isDirectLocal）→ 视为可信
 *   ④ 其余 → 403
 *
 * ⚠️ 本闸门**不改变可见性**，不要拿它当"用户隔离"用 —— 零隔离是有意决策。
 */
function requireAdmin(req, res, next) {
  // 独立 Web 会话永远不是网关管理员：必须在 dev 放行之前拒绝（否则 dev 回归/本地调试时
  // Web 会话可以借 APP_MODE=dev 碰到管理员接口）。
  if (req._webChannel) {
    return res.status(403).json({
      code: 403,
      data: null,
      message: '需要飞牛桌面管理员权限：Web 访问会话不能执行该操作',
    });
  }
  if (config.APP_MODE === 'dev') return next();
  const st = req.state || {};
  if (st.auth_source === 'gateway') {
    if (st.is_admin === 'true') return next();
    return res.status(403).json({
      code: 403,
      data: null,
      message: '需要管理员权限：该操作会影响全部数据，仅管理员可执行',
    });
  }
  // 🔴 原先这里还有一条 `if (isDirectLocal(req)) return next();` 的 IP 兜底，已删除。
  // 它在两种模式里都**不可达**：dev 在上面第一行就 return 了；fnos 下没有网关 Header 的
  // 请求在 authMiddleware 就已经 401，能走到这里的 `auth_source` 必定是 'gateway'。
  // 留着它只会给未来埋雷 —— 一旦有人开了 `trust proxy` 或前面加了反代，
  // 伪造 `X-Forwarded-For: 127.0.0.1` 就能拿到管理员权限。
  // 管理员身份只由网关注入的 `X-Trim-Isadmin` 决定，不拿 IP 当凭据。
  return res.status(403).json({
    code: 403,
    data: null,
    message: '需要管理员权限：该操作会影响全部数据，仅管理员可执行',
  });
}

/**
 * 「浏览器（网关登录）身份」闸门：只接受经统一网关登录的真实用户，拒绝设备令牌。
 *
 * 【为什么需要】恢复码的查询/设置属于网页端管理面，手机端（设备令牌）没有理由碰：
 *   · 设备令牌被拿到（手机丢了、备份被还原到别的机器）也不能改/探恢复码；
 *   · 设备通道与网关是两套信任边界，恢复码闸门不能被设备身份绕开。
 *
 * 语义与 `requireAdmin` 对齐：dev 模式放行便于本地调试；fnos 下非 gateway 来源一律 403。
 */
function requireBrowserUser(req, res, next) {
  if (req._webChannel) {
    return res.status(403).json({
      code: 403,
      data: null,
      message: '需要先在飞牛桌面登录 NAS 账号才能操作该功能',
    });
  }
  if (config.APP_MODE === 'dev') return next();
  const st = req.state || {};
  if (st.auth_source === 'gateway') return next();
  return res.status(403).json({
    code: 403,
    data: null,
    message: '需要先在网页端登录 NAS 账号才能操作恢复码',
  });
}

/** Web 访问管理专用：只接受统一网关管理员（dev 且非 Web 通道的本地调试也放行）。 */
function requireGatewayAdmin(req, res, next) {
  if (req._webChannel) {
    return res.status(403).json({
      code: 403,
      data: null,
      message: '需要飞牛桌面管理员权限：Web 访问配置只能在飞牛桌面中修改',
    });
  }
  return requireAdmin(req, res, next);
}

module.exports = authMiddleware;
// 具名导出：供路由挂闸门用（`router.post('/restore-code', requireBrowserUser, handler)`）
module.exports.requireAdmin = requireAdmin;
module.exports.requireGatewayAdmin = requireGatewayAdmin;
module.exports.requireBrowserUser = requireBrowserUser;
module.exports.isDirectLocal = isDirectLocal;
module.exports.isDeviceExportForbidden = isDeviceExportForbidden;
