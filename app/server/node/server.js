const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const config = require('./config');
const { initDb } = require('./db');
const authMiddleware = require('./middleware/auth');
const { createLongTaskKeepalive } = require('./middleware/long-task-keepalive');
const log = require('./logger');

if (config.DATABASE_PATH) {
  const logDir = path.dirname(config.DATABASE_PATH);
  log.init(path.join(logDir, 'logs'));
}

// stdout 日志（info.log）封顶 —— 这块 logger 管不到：
// 启动器把本进程的 stdout 重定向到 "${TRIM_PKGVAR}/info.log"，文件由 launcher 持有追加句柄。
// 所以这里必须用「整份快照到 .1 + 原地截断」，**不能 mv**：
// mv 会让 launcher 继续往改名后的 inode 写，info.log 从此再也不出现（2026-12-10 真机教训）。
// 截断的是同一个 inode，追加写会落到新 EOF，安全。
(function rotateStdoutLog() {
  const CAP = 5 * 1024 * 1024;
  const infoLog = process.env.TRIM_PKGVAR ? path.join(process.env.TRIM_PKGVAR, 'info.log') : null;
  if (!infoLog) return;
  try {
    const size = fs.statSync(infoLog).size;
    if (size < CAP) return;
    fs.copyFileSync(infoLog, infoLog + '.1');
    fs.truncateSync(infoLog, 0);
    log.info(`[日志] info.log 已封顶：${(size / 1048576).toFixed(1)}MB 快照到 info.log.1，info.log 归零`);
  } catch (e) {
    try { log.warn(`[日志] info.log 封顶失败：${e.message}（多半是写权限），继续追加`); } catch (_) { /* 日志自身失败不再递归 */ }
  }
})();

const app = express();
// 不暴露框架指纹（X-Powered-By: Express），减少 Web 公网入口的信息泄漏。
app.disable('x-powered-by');

// ============ Web 通道请求体前置闸门（0.0.41） ============
// body parser 在鉴权之前运行：若不在最前面限制 Web 通道的体积，匿名访问 7803 的人可以
// 往任何 /api 路径塞 50MB JSON 让 express.json 先吃满内存（还没走到 401）。
// 这里按「匿名接口 ≤16KB、登录 ≤4KB、已登录日常 JSON ≤10MB」先看 Content-Length；
// JSON/urlencoded/octet-stream 的 chunked 请求在 Web 通道直接拒绝（浏览器 axios 会带长度）。
// multipart（相册/检查单上传）不经过这些 parser，由路由在鉴权之后自己限量读取，不在此列。
app.use((req, res, next) => {
  if (!req._webChannel) return next();
  const rawPath = String(req.url || '').split('?')[0].toLowerCase();
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  const parsedByExpress = ct.includes('application/json') || ct.includes('application/x-www-form-urlencoded') || ct.includes('application/octet-stream');
  if (!parsedByExpress) return next();
  const hasLen = req.headers['content-length'] !== undefined;
  const hasChunked = req.headers['transfer-encoding'] !== undefined;
  if (!hasLen && !hasChunked) return next();
  const isLogin = /(?:^|\/)api\/v1\/web-auth\/login\/?$/.test(rawPath);
  const isAnon = /(?:^|\/)api\/v1\/web-auth\/(?:status|disclaimer)\/?$/.test(rawPath) || /(?:^|\/)api\/health\/?$/.test(rawPath);
  // 已登录会话才允许日常 JSON 到 10MB；未带有效会话 Cookie 的匿名请求一律按 16KB 上限，
  // 否则匿名攻击者能往任意业务接口塞近 10MB JSON 让 express.json 先吃满内存（还没走到 401）。
  let hasUsableSession = false;
  if (!isLogin && !isAnon) {
    try {
      const webAccess = require('./services/web-access');
      const meta = webAccess.getRequestMeta(req);
      const token = webAccess.getSessionTokenFromRequest(req, meta.secure);
      const sess = token ? webAccess.findSessionByToken(token) : null;
      const now = Date.now();
      hasUsableSession = !!(sess && sess.expires_at > now && now - sess.last_seen_at <= webAccess.IDLE_MS);
    } catch (e) { hasUsableSession = false; }
  }
  const max = isLogin ? 4096 : ((isAnon || !hasUsableSession) ? 16384 : 10 * 1024 * 1024);
  const len = Number(req.headers['content-length']);
  if (hasChunked || !Number.isFinite(len) || len < 0 || len > max) {
    res.status(413).json({ code: 413, data: null, message: '请求体过大或格式不受支持' });
    return;
  }
  return next();
});

// `verify` 里把原始字节留一份给请求签名校验用（services/device-sign.js 要算 sha256）。
// 直接引用 buf、不复制：那是 body-parser 已经收集好的 Buffer，多存一个指针不额外占内存。
// 只对 JSON / urlencoded 生效；multipart 上传不解析，摘要规则是 `multipart:<Content-Length>`。
const _keepRawBody = (req, res, buf) => {
  if (buf && buf.length) req._rawBody = buf;
};
app.use(express.json({ limit: '50mb', verify: _keepRawBody }));
app.use(express.urlencoded({ extended: true, limit: '50mb', verify: _keepRawBody }));
// 分块上传的每一块是「原始字节」（见 services/chunked-upload.js）：解析成 Buffer 才能
// ① 追加到临时文件，② 让 verify 钩子算 sha256 —— 签名覆盖的正是这一块的字节。
// 上限 16MB（服务端单块硬上限 8MB，留一倍余量）；其它接口没有 octet-stream 请求体，不受影响。
app.use(express.raw({ type: 'application/octet-stream', limit: '16mb', verify: _keepRawBody }));

// 记录单 OCR 的无参 POST 兼容旧前端 / 第三方客户端：axios.post(url, null) 会把 body 序列化成
// JSON 字面量 `null`（或经网关补成 Content-Length: 0 的空体），而 express.json 默认 strict 模式
// 只认对象/数组，直接抛 400「请求体不是合法的 JSON」—— 路由根本进不去（2026-12-25 真机踩到）。
// 这条路径本来就不读 body，只对 OCR 路径把顶层 `null` / 空体当空对象 `{}` 放行；
// 其它路径、其它语法错误仍交给 errorHandler 按 400 回中文提示。
const _OCR_REPORT_POST_RE = /(?:^|\/)api\/v1\/checkups\/reports\/[^/]+\/ocr\/?$/;
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed' && req.method === 'POST'
    && _OCR_REPORT_POST_RE.test(req.path || '')) {
    const raw = String(err.body == null ? '' : err.body).trim();
    if (raw === 'null' || raw === '') {
      req.body = {};
      return next();
    }
  }
  return next(err);
});

if (config.APP_MODE === 'dev') {
  // 独立 Web 通道不启用 CORS：Web 会话靠同源 Cookie 工作，dev 的 origin:true 绝不能
  // 把任意来源带凭据的跨源读取放开到 7803 端口。
  const _devCors = cors({ origin: true, credentials: true });
  app.use((req, res, next) => {
    if (req._webChannel) return next();
    return _devCors(req, res, next);
  });
}

// 网关前缀处理：
// 1. 裸前缀 /app/pregnancyjournal → 301 到带尾斜杠形式，
//    否则浏览器相对路径解析会丢掉前缀（./api → /app/api）
// 2. 带前缀的请求剥离前缀后再匹配路由
app.use((req, res, next) => {
  const GW_PREFIX = '/app/pregnancyjournal';
  if (req.url === GW_PREFIX) {
    return res.redirect(301, GW_PREFIX + '/');
  }
  if (req.url.startsWith(GW_PREFIX + '/')) {
    req.url = req.url.slice(GW_PREFIX.length) || '/';
  }
  next();
});

// 禁止 API 响应被浏览器/代理缓存（解决 304 导致数据不刷新，也防止公网反代缓存孕期隐私）。
// ⚠️ 必须挂在网关前缀剥离之后：Web 独立端口和飞牛网关访问都带 /app/pregnancyjournal 前缀，
// 挂在剥离前会匹配不到 /api/，导致 Web 通道的 JSON、导出与图片响应缺少 no-store；
// 路由级更细的缓存策略（如照片/报告的私有缓存）在各自响应内显式覆盖这里的默认值。
app.use('/api/', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

// 预检请求必须在鉴权之前应答。
// 🔴 真机实测：`OPTIONS /api/v1/pregnancies` 返回 401 —— authMiddleware 在链上更早，
//    而预检请求按规范**不携带**任何身份头（cors 中间件又只在 dev 模式启用），
//    于是任何跨源预检都被判成未登录，浏览器看到的报错是「无 CORS 头」，极难定位。
//    这里只回能力声明、不回任何数据：仍然不允许跨源访问（不发 Access-Control-Allow-Origin）。
app.use((req, res, next) => {
  // Web 独立通道不做跨源预检：交给 web-gate 走统一鉴权/HTTPS 强制（否则 OPTIONS 会绕过公网 HTTPS 与权限闸门）
  if (req.method !== 'OPTIONS' || req._webChannel) return next();
  res.set('Allow', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS');
  res.set('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS');
  const reqHeaders = req.headers['access-control-request-headers'];
  if (reqHeaders) res.set('Access-Control-Allow-Headers', String(reqHeaders));
  res.set('Access-Control-Max-Age', '600');
  return res.status(204).end();
});

// 长任务心跳（对抗网关 300s 读超时）：实现在 middleware/long-task-keepalive.js。
// 🔴 抽出去是为了**能被护栏测到**：心跳写坏时接口仍然回 200、后端也照常干活，
//    只有客户端那侧收到的是空 body —— 靠手点一次几乎发现不了（见该文件头注释）。
app.use(createLongTaskKeepalive());

app.use(authMiddleware);

let requestCount = 0;

// ============ 内存水位观测 ============
// 为什么单独记峰值：RSS 在 Node 里是**不回落的**（释放的内存留在 allocator 里不还给系统）。
// 用户报「运行久了 300M+」时，只看当前值分不清两种完全不同的情况：
//   ① 刚刚传完一张 12MP 原图，正处在峰值；② 峰值早过去了，水位就是降不下来。
// 峰值 + 峰值时间点能把这两件事分开，长期观察（真机 cron 采样 /api/health）才有判据。
// 采样 30 秒一次并 unref：既不拖住进程退出，代价也可以忽略；被访问时还会即时更新一次。
let _peakRssMb = 0;
let _peakRssAt = null;
function _sampleMemory() {
  const mu = process.memoryUsage();
  const rss = Math.round(mu.rss / 1048576);
  if (rss > _peakRssMb) {
    _peakRssMb = rss;
    _peakRssAt = new Date().toISOString();
  }
  return mu;
}
setInterval(_sampleMemory, 30000).unref?.();

app.use((req, res, next) => {
  const start = Date.now();
  const reqId = ++requestCount;
  req._reqId = reqId;
  const userId = req.headers['x-trim-username'] || req.headers['x-trim-userid'] || '';

  // POST/PUT 请求：在进入路由前记录请求体摘要（便于排查字段问题）
  // 🔴 2026-12-11 审计 P3-3：这段摘要把**所有**短字符串原样写进 app.jsonl，
  //    于是 `code` / `old_code` / `secret`（恢复码、推送密钥）在 LOG_LEVEL=DEBUG 时明文落盘。
  //    日志比数据库更容易被打包带走（巡检包、反馈附件），凭据不能出现在里面。
  const SECRET_BODY_KEYS = /^(code|old_code|new_code|restore_code|secret|secret_key|password|new_password|web_password|token|access_token|app_token|refresh_token|session_token|csrf|csrf_token|api_key|key|hash|password_hash)$/i;
  if ((req.method === 'POST' || req.method === 'PUT') && req.body && Object.keys(req.body).length > 0) {
    const bodyKeys = Object.keys(req.body);
    const bodyPreview = {};
    for (const k of bodyKeys) {
      const v = req.body[k];
      if (SECRET_BODY_KEYS.test(k)) bodyPreview[k] = '[redacted]';
      else if (v === null || v === undefined) bodyPreview[k] = null;
      else if (typeof v === 'string' && v.length > 60) bodyPreview[k] = `[${v.length} chars]`;
      else bodyPreview[k] = v;
    }
    log.debug('HTTP', `${req.method} ${req.path}`, { reqId, body: bodyPreview });
  }

  res.on('finish', () => {
    const ms = Date.now() - start;
    if (!req.path.includes('/api/health') && !req.path.startsWith('/assets')) {
      log.request({ id: reqId, method: req.method, path: req.path, status: res.statusCode, ms, userId });
    }
  });
  next();
});

// ============ 错误信息脱敏（出口统一拦一道）============
// 路由层有 160+ 处 `res.json({ code: 1001, message: e.message })`，会把 SQL 报错、
// 文件绝对路径（/vol1/... 、<repo>）原样回给浏览器；而本文件下面的全局错误处理
// 已经做了脱敏（非 dev 模式统一返回「服务器内部错误」）—— 路由层把它绕过了。
// 这里在 res.json 出口统一判断：命中「像内部实现细节」的模式就换成通用文案，
// 原始信息带 reqId 写进错误日志，排查时不受影响。开发模式保留原文以便调试。
// ⚠️ 模式必须覆盖 fnOS 的真实数据路径形态 `/vol1/@appdata/...`（不是 `/vol/`），
//    以及 JS 运行时错误的原文（TypeError 的 "Cannot read properties of ..."）。
//    反过来也要收得住：正常业务文案里不会出现这些词，实测 14 条业务提示零误伤。
// ⚠️ 盘符那一支必须写成 `\b[A-Za-z]:[\\/]`（**前面带词边界**）：
//    没有 `\b` 时 `[A-Za-z]:[\\/]` 会连 `http://`（"p:/"）、`https://`（"s:/"）一起命中
//    —— 那样任何带网址的业务提示（如"请检查推送地址 https://qyapi.…"）都会被整句
//    换成通用文案。加了词边界后，盘符前面必然是空白/引号/中文/行首，而 http(s) 的
//    `p`/`s` 前面是字母，不构成边界，于是不再误伤。t13 的 N2b 两条分支都有断言。
const SENSITIVE_MSG_RE = /(sqlite|no such (table|column)|SQL logic error|constraint failed|malformed|unable to open database|database is locked|transaction within a transaction|no transaction is active|Cannot read propert|is not a function|is not defined|ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|EBUSY|EMFILE|\b[A-Za-z]:[\\/]|\/(vol\d*|home|usr|var|opt|tmp|etc|root|mnt)\/)/i;
app.use((req, res, next) => {
  if (config.APP_MODE === 'dev') return next();
  const rawJson = res.json.bind(res);
  res.json = (body) => {
    try {
      if (body && typeof body === 'object' && typeof body.message === 'string'
        && body.message && SENSITIVE_MSG_RE.test(body.message)) {
        log.error('脱敏', `已隐藏内部错误细节: ${req.method} ${req.path}`, { reqId: req._reqId, raw: body.message });
        return rawJson({ ...body, message: '操作失败，请稍后重试；如持续失败请查看应用日志' });
      }
    } catch (e) { /* 脱敏绝不能反噬业务 */ }
    return rawJson(body);
  };
  next();
});

app.get('/api/health', (req, res) => {
  // 数据库健康：库损坏又没有可用备份时 status 变 degraded。
  // 目的就是消灭「网关显示健康、日志说就绪，但每个请求都失败」这种假正常。
  // 路由加载失败同样算 degraded：那是「某块功能整片消失」的另一种假正常。
  let dbHealth = null;
  try { dbHealth = require('./db').getDbHealth(); } catch (e) { /* 数据库尚未就绪 */ }
  const degraded = !!((dbHealth && dbHealth.ok === false) || (dbHealth && dbHealth.last_save_error) || failedRoutes > 0);
  // 🔴 这个路由在鉴权白名单里（网关与探针要免登录查存活），
  // 但完整信息（pid / 路由数 / 库错误里的本机绝对路径）不该给未认证方。
  // 未认证只回探针需要的最小集；已认证（网关注入 X-Trim-Userid）才给详情。
  // 复用网关身份判定（要求 FNOS_SOCKET_PATH 存在且注入 header），别自己再判断一遍
  // 独立 Web 通道（0.0.41）：只回最小探针字段；已登录 Web 会话加一份脱敏数据库健康摘要
  //（不含 pid / 路由数 / 文件路径 / 进程内存等运维指纹）；绝不复用 dev 放行逻辑。
  if (req._webChannel) {
    const webAuthed = !!(req.state && req.state.auth_source === 'web');
    const body = { status: degraded ? 'degraded' : 'ok', version: config.APP_VERSION, uptime: Math.floor(process.uptime()) };
    if (webAuthed) {
      body.routes_failed = failedRoutes;
      body.db = dbHealth ? {
        ok: dbHealth.ok,
        last_save_error: dbHealth.last_save_error ? 'save_failed' : null,
        last_save_at: dbHealth.last_save_at || null,
        disk_low: !!dbHealth.disk_low,
        disk_free_mb: Number.isFinite(dbHealth.disk_free_mb) ? dbHealth.disk_free_mb : null,
      } : null;
    }
    return res.json(body);
  }
  const authed = config.APP_MODE !== 'fnos' || getGatewayUser(req).authenticated;
  const body = {
    status: degraded ? 'degraded' : 'ok',
    version: config.APP_VERSION,
    uptime: Math.floor(process.uptime()),
  };
  if (authed) {
    body.pid = process.pid;
    body.requests = requestCount;
    body.routes = loadedRoutes;
    body.routes_failed = failedRoutes;
    body.db = dbHealth;
    const mu = _sampleMemory();
    const mb = (n) => Math.round(n / 1048576);
    body.memory = mb(mu.rss) + 'MB'; // 旧字段保持原样：巡检脚本/前端可能已经在读它
    // 内存明细（2026-12-11 加）：RSS 一个数说明不了「钱花在哪」。
    //   · external / array_buffers 大 ⇒ 是 Buffer/ArrayBuffer（图片解码、导出缓冲），
    //     不是 V8 对象泄漏 —— 这两项的典型来源就是 12MP 原图解码（每张 ~48MB RGBA）;
    //   · heap_used 才是 JS 对象；它稳定而 rss 不降 ⇒ 是 allocator 水位，不是泄漏；
    //   · media_worker 是解码子进程的运行统计（peak_child_mb 是它自己的峰值）。
    body.memory_detail = {
      rss_mb: mb(mu.rss),
      heap_used_mb: mb(mu.heapUsed),
      heap_total_mb: mb(mu.heapTotal),
      external_mb: mb(mu.external),
      array_buffers_mb: mb(mu.arrayBuffers),
      peak_rss_mb: _peakRssMb,
      peak_at: _peakRssAt,
      media_worker: (() => {
        try { return require('./services/media-exec').stats(); } catch (e) { return null; }
      })(),
    };
  }
  res.json(body);
});

const staticDir = config.STATIC_DIR;
const indexHtmlPath = path.join(staticDir, 'index.html');

function sendIndex(req, res) {
  if (fs.existsSync(indexHtmlPath)) {
    // index.html 必须永不缓存，否则部署后浏览器仍加载旧 JS 文件名
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    return res.sendFile(indexHtmlPath);
  }
  res.status(404).json({ error: 'not_found', message: '前端未构建', static_dir: staticDir });
}

const assetsDir = path.join(staticDir, 'assets');

// catch-all 判断用：带这些扩展名的路径一定是静态文件请求，不该被 SPA 兜底吞成 200。
// 只在「未命中」时才用（命中的文件由 express.static 正常处理）。
const STATIC_FILE_RE = /\.(js|mjs|css|map|json|txt|xml|png|jpe?g|gif|svg|webp|ico|bmp|heic|woff2?|ttf|otf|eot|mp4|webm|mov|m4v|mp3|wav|pdf)$/i;

// 缓存策略的唯一真源：express.static 与 gzip 中间件都用它，
// 避免「压缩过的响应」和「原样响应」拿到两套 Cache-Control。
const assetsDirPrefix = path.join(assetsDir, path.sep);
function cacheControlFor(filePath) {
  // HTML 永不缓存：部署后必须立刻生效（它引用着新文件名的 JS）
  if (filePath.endsWith('.html') || filePath.endsWith('.htm')) {
    return 'no-store, no-cache, must-revalidate';
  }
  // assets/ 下的文件名自带内容 hash，内容一变文件名就变 ⇒ 可以放心永久缓存。
  // 用 immutable 后浏览器连「304 校验」那一轮往返都省了（旧的 no-cache 每次都要问一遍）。
  if (filePath.startsWith(assetsDirPrefix)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=86400'; // 其他静态资源（UI 图片等，无 hash）缓存 1 天
}

// 把 URL 解析成静态目录下的真实文件路径，供 gzip 中间件判断是否值得压缩。
// ⚠️ 只解析、不发送；解析不出文件就留空，让请求照原样落到 express.static。
function resolveStaticFile(req, res, next) {
  let rel;
  try {
    rel = decodeURIComponent(req.path || '');
  } catch (e) {
    return next(); // URL 编码非法，交给下游处理
  }
  if (!rel || rel.includes('\0')) return next();

  let base;
  let sub;
  if (rel === '/assets' || rel.startsWith('/assets/')) {
    base = assetsDir;
    sub = rel.slice('/assets'.length);
  } else {
    base = staticDir;
    sub = rel;
  }
  const full = path.normalize(path.join(base, sub));
  // 防目录穿越：解析后必须仍在目标目录内
  if (!full.startsWith(path.join(base, path.sep))) return next();
  req._staticFilePath = full;
  next();
}

// 基础安全响应头（页面与静态资源）。
// 媒体/下载接口各自还会设更严的 CSP（no-sniff + sandbox），这里给页面兜底：
//   · nosniff        —— 禁止浏览器猜 MIME（防止把用户上传内容当脚本执行）
//   · SAMEORIGIN     —— 不允许被第三方站点用 iframe 嵌套（点击劫持）
//   · Referrer-Policy —— 跨站时不带完整路径（路径里可能含文件名等线索）
// 不加 CSP：Vite 产物结构随版本变化，写死一条容易把自己人拦死。
app.use((req, res, next) => {
  // 只做兜底：Web 通道（web-gate）或后续中间件已设更严的头时不得被覆盖回较松口径
  if (!res.getHeader('X-Content-Type-Options')) res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!res.getHeader('X-Frame-Options')) res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (!res.getHeader('Referrer-Policy')) res.setHeader('Referrer-Policy', 'same-origin');
  // R-3：页面的 CSP 兜底（内联启动提示已迁入 src/main.ts，不再需要 'unsafe-inline' script）。
  // style-src 保留 'unsafe-inline'：Vue/Naive UI 运行期会注入行内样式；img/media 允许 blob: 预览本地选择。
  if (!res.getHeader('Content-Security-Policy')) {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'");
  }
  next();
});

// 先解析路径，再尝试 gzip；不命中就直接放行给下面的 express.static
app.use(resolveStaticFile);
try {
  // ⚠️ cacheControlFor 必须传进去：压缩中间件自己发响应，不走 express.static 的
  // setHeaders，缓存头要按同一套规则再设一遍，否则压缩响应会丢掉 Cache-Control。
  app.use(require('./services/http-compress').gzipStatic({ cacheControlFor }));
} catch (e) {
  log.warn('压缩', `gzip 中间件未启用（不影响功能）: ${e.message}`);
}

if (fs.existsSync(assetsDir)) {
  app.use('/assets', express.static(assetsDir, {
    etag: true, lastModified: true,
    setHeaders: (res, filePath) => {
      res.set('Cache-Control', cacheControlFor(filePath));
    }
  }));
}

if (fs.existsSync(staticDir)) {
  app.use(express.static(staticDir, {
    etag: true, lastModified: true,
    setHeaders: (res, filePath) => {
      res.set('Cache-Control', cacheControlFor(filePath));
    }
  }));
}

// 模块级变量记录路由加载结果
// 🔴 为什么失败数要活到 health 里：路由是逐个 try/catch 挂载的，某个文件里
//    一个语法错、或它 require 的某个 service 挂了，结果只是**那一整块功能消失**，
//    进程照常启动、health 照常 200 —— 用户看到的是「备份」按钮点下去报
//    「接口不存在」。这正是 health 存在的目的要消灭的「假正常」，
//    所以失败数必须能把 status 压成 degraded，而不是只留一行日志。
let loadedRoutes = 0;
let failedRoutes = 0;

// 🔴 这个处理器**不能在模块级直接 app.use**：Express 的错误中间件只能接住「注册顺序在它之前」
//    的中间件抛的错，而所有 /api/v1 路由是 start() 里才挂载的（栈位置更靠后）。
//    原来在模块级就注册了它 ⇒ 路由层抛的错根本到不了这里，落到 Express 默认 finalhandler：
//    非 production 下会把**完整堆栈 + 本机绝对路径**以 text/html 回给浏览器（实测），
//    前端 r.json() 直接 SyntaxError；本文件下面新加的 413 / 4xx 文案对路由层也一并失效。
//    所以这里只定义函数，由 start() 在**所有路由与兜底都挂完之后**再 app.use(errorHandler)。
function errorHandler(err, req, res, next) {
  // 🔴 请求体过大（express.json 的 limit）**不是**「服务器内部错误」。
  // 原来一律吞成 500 + 「服务器内部错误」：用户传一份 60MB 的备份，只看到"内部错误"，
  // 完全不知道是体积问题、更不知道可以改用「导出到目录」。这里单独说清楚。
  if (err && (err.status === 413 || err.type === 'entity.too.large')) {
    log.warn('中间件', `${req.method} ${req.path} 请求体过大`, { reqId: req._reqId });
    return res.status(413).json({
      code: 413,
      data: null,
      message: '备份文件过大：请改用「导出到目录」（生成目录后走目录导入），或分批导入',
    });
  }
  // 🔴 其余 4xx 同样不是「服务器内部错误」。
  //   真机实测：POST 一个语法坏掉的 JSON → express.json 抛 `entity.parse.failed`
  //   （status=400 / statusCode=400），走到这里被统一压成 500「服务器内部错误」；
  //   前端把它当服务端故障提示，运维也只会去翻服务端异常 —— 实际是请求体写错了。
  //   凡是 express/上游已经给出 4xx 语义的，按原状态码回，并给可操作的中文文案。
  const httpStatus = Number(err && (err.status || err.statusCode));
  if (httpStatus >= 400 && httpStatus < 500) {
    const isJsonSyntax = err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err);
    const msg = isJsonSyntax
      ? '请求体不是合法的 JSON，请检查内容后重试'
      : (config.APP_MODE === 'dev' ? err.message : '请求参数不合法，请检查后重试');
    log.warn('中间件', `${req.method} ${req.path} 请求不合法(${httpStatus}${isJsonSyntax ? ' JSON语法' : ''})`, {
      reqId: req._reqId,
      error: err.message,
    });
    return res.status(httpStatus).json({ code: httpStatus, data: null, message: msg });
  }
  log.error('中间件', `${req.method} ${req.path} 未捕获异常`, {
    reqId: req._reqId,
    error: err.message,
    stack: err.stack?.substring(0, 300),
  });
  const message = config.APP_MODE === 'dev' ? err.message : '服务器内部错误';
  res.status(500).json({ code: 1001, data: null, message });
}

// ============ 单实例锁 ============
// 为什么必须在 initDb **之前**：initDb 末尾会 saveDb()。两个实例同时启动时，
// 后启动的那个用「自己启动时读到的旧快照」写盘，会覆盖正在运行实例尚未落盘的新数据。
// 而 Unix Socket 的独占要到 listen() 才生效 —— 那时覆盖已经发生了。
// 锁文件只放 pid，不含任何用户数据；陈旧锁（上次崩溃残留）会自动接管。
// 🔴 锁必须跟着**库文件**走，不能用 config.DATA_DIR：
//    DATA_DIR 在没导出 STORAGE_DIR 的环境里会退回 `<安装目录>/server/node/data`
//    （与 start() 里 dataRoot 的注释同一个坑）。而这道锁保护的是 DATABASE_PATH ——
//    放在别处会有两种坏结果：① 两个实例各自拿到锁、同时写同一个库（锁形同虚设）；
//    ② 安装目录只读时 openSync 直接 EACCES，服务起不来（本次改动新增的启动失败面）。
//    DATA_ROOT 同时是 start() 里「数据权限归一」的根目录，两处共用一份口径（CS-03）。
const DATA_ROOT = config.DATABASE_PATH ? path.dirname(config.DATABASE_PATH) : config.DATA_DIR;
const INSTANCE_LOCK = path.join(DATA_ROOT, '.instance.lock');
let _lockHeld = false;

function acquireInstanceLock() {
  try { fs.mkdirSync(DATA_ROOT, { recursive: true }); } catch (e) { /* 已存在 */ }
  const writePid = () => {
    const fd = fs.openSync(INSTANCE_LOCK, 'w');
    try { fs.writeFileSync(fd, String(process.pid)); } finally { fs.closeSync(fd); }
  };
  try {
    const fd = fs.openSync(INSTANCE_LOCK, 'wx'); // O_EXCL：已存在则 EEXIST，原子
    try { fs.writeFileSync(fd, String(process.pid)); } finally { fs.closeSync(fd); }
    _lockHeld = true;
    return { ok: true };
  } catch (e) {
    if (e.code !== 'EEXIST') {
      // 锁建不出来 ⇒ 无法保证「只有一个实例在写库」，仍然拒绝启动（fail-closed），
      // 但必须把 errno 与路径说清楚：原来直接 throw，运维只看得到一句笼统的「启动失败」。
      log.error('启动', `无法创建实例锁 ${INSTANCE_LOCK}（${e.code || e.message}）：` +
        '数据目录不可写时无法保证只有一个实例在写库，拒绝启动以免覆盖对方未落盘的数据。' +
        '请检查该目录的写权限后重试');
      return { ok: false, pid: 0, reason: 'lock-error', code: e.code };
    }
    let pid = 0;
    try { pid = parseInt(fs.readFileSync(INSTANCE_LOCK, 'utf8').trim(), 10) || 0; } catch (_) { /* 读不到按陈旧处理 */ }
    let alive = false;
    let staleWhy = `原 pid=${pid} 已不存在`;
    if (pid > 0) {
      try { process.kill(pid, 0); alive = true; }
      catch (err) { alive = (err.code === 'EPERM'); }
    }
    // 🔴 断电/SIGKILL 后重启，pid 空间会从头分配：锁里那个 pid 很可能被**别的进程**占着，
    //    `kill(pid, 0)` 说「活着」，于是应用拒绝启动、界面只显示服务异常 ——
    //    用户什么也没做错，却得 SSH 上来删锁。判据：锁文件写在**本次开机之前**，
    //    那它不可能属于一个活着的进程（btime 只在 Linux 有；读不到就退回纯 pid 判断）。
    if (alive && lockPredatesBoot()) {
      log.warn('启动', `实例锁写于本次开机之前，pid=${pid} 已被其它进程占用 ⇒ 按陈旧锁接管`);
      alive = false;
      staleWhy = `锁写于本次开机之前（pid=${pid} 已被其它进程占用）`;
    }
    if (alive) return { ok: false, pid };
    writePid(); // 陈旧锁：接管
    _lockHeld = true;
    log.warn('启动', `接管陈旧实例锁（${staleWhy}）`);
    return { ok: true, stale: pid };
  }
}

function releaseInstanceLock() {
  if (!_lockHeld) return;
  try {
    const cur = parseInt(fs.readFileSync(INSTANCE_LOCK, 'utf8').trim(), 10);
    if (cur === process.pid) fs.unlinkSync(INSTANCE_LOCK);
  } catch (e) { /* 删不掉就留着，下次按陈旧锁接管 */ }
  _lockHeld = false;
}

/** 本次开机时间（毫秒）：优先 Linux /proc/stat btime，非 Linux（Windows/macOS）用 os.uptime() 反推。 */
function getBootMs() {
  try {
    const m = /^btime\s+(\d+)/m.exec(fs.readFileSync('/proc/stat', 'utf8'));
    if (m) {
      const b = Number(m[1]) * 1000;
      if (Number.isFinite(b) && b > 0) return b;
    }
  } catch (e) { /* 非 Linux / 无 /proc */ }
  try {
    const up = os.uptime();
    if (Number.isFinite(up) && up > 0) return Date.now() - up * 1000;
  } catch (e) { /* ignore */ }
  return 0;
}

/** 锁文件的 mtime 早于本次开机时间 ⇒ 一定是上次开机残留（跨平台；拿不到开机时间时返回 false）。 */
function lockPredatesBoot() {
  try {
    const bootMs = getBootMs();
    if (!bootMs) return false;
    // 留 60 秒余量：锁可能正好写在开机过程里，别把自己判成陈旧
    return fs.statSync(INSTANCE_LOCK).mtimeMs < bootMs - 60000;
  } catch (e) {
    return false;
  }
}

async function start() {
  const lock = acquireInstanceLock();
  if (!lock.ok) {
    if (lock.reason === 'lock-error') {
      // 具体原因（errno + 路径）上面已经写进日志了，这里别再套一层笼统文案。
      process.exit(1);
    }
    // 拒绝启动而不是"先跑起来看看"：此刻对方的数据可能还没落盘，
    // 再跑一次 initDb 就会把旧快照写回去。
    log.error('启动', `已有实例在运行（pid=${lock.pid}），拒绝启动以免覆盖对方未落盘的数据。` +
      `若确认没有实例在运行，删除 ${INSTANCE_LOCK} 后重试`);
    process.exit(1);
  }
  log.startup('数据库初始化开始...');
  await initDb();
  log.startup('数据库初始化完成');

  // 日记插图的孤儿文件：上传成功但正文没保存（写到一半关掉），库里没有任何引用，
  // 删除日记的清理动作永远够不到它。只收 24 小时前的图片，正在写的草稿图不会被扫走。
  try {
    const r = require('./services/diary-images').pruneOrphans(require('./db'));
    if (r.removed) log.startup(`日记插图清理：${r.removed} 个未引用文件已删除（扫描 ${r.scanned}）`);
  } catch (e) {
    log.warn('启动', `日记插图清理失败（不影响启动）: ${e.message}`);
  }

  // 分块上传的残留：手机传一半断了 / 收完但用户没走完入库就退出。
  // 会话 24 小时、暂存文件 6 小时，过期的清掉（数据目录里的孕期照片，不能无限留）。
  try {
    const n = require('./services/chunked-upload').prune();
    if (n) log.startup(`分块上传残留清理：${n} 项`);
  } catch (e) {
    log.warn('启动', `分块上传残留清理失败（不影响启动）: ${e.message}`);
  }

  // 老数据权限归一（0700/0600）：早期包留在设备上的照片、PDF、data/\*.json
  // 仍是 700（带执行位），而备份会把源文件 mode 原样搬走（copyFileSync 的行为），
  // 于是「备份里的配置文件是 775」也是同一个根因。这里按版本跑一次，见 services/data-perms.js。
  // ⚠️ 放在 initDb 之后：库文件本身已经由落盘路径 chmod 过，这里只是补齐历史遗留。
  try {
    // ⚠️ 根目录取**库文件所在目录**，不要取 config.DATA_DIR：
    //    DATA_DIR 在没导出 STORAGE_DIR 的环境里会退回 `<安装目录>/server/node/data`
    //    （沙箱启动时就踩到了：迁移扫了个空目录，真正的数据一个没动，还写了个 marker
    //    说自己「跑过了」）。库文件在哪儿，数据就在哪儿。
    //    🔴 口径与实例锁共用同一个 DATA_ROOT（模块级），别在这里再写一遍判据。
    const dataRoot = DATA_ROOT;
    const r = require('./services/data-perms').normalizeDataPerms({
      root: dataRoot,
      version: config.APP_VERSION,
      log,
    });
    if (r.skipped) log.startup(`数据权限归一：跳过（${r.reason}）`);
    else log.startup(`数据权限归一：${r.files} 个文件 / ${r.dirs} 个目录，修正 ${r.changed} 项`, r);
  } catch (e) {
    log.warn('权限', `数据权限归一失败（不影响启动）: ${e.message}`);
  }

  // 去重索引（media_blob）的陈旧行：findExistingBlob 是「用到才清」，若那份内容再也没人上传，
  // 陈旧行会一直指着搬迁前的旧目录。启动时整表巡一遍（判据与复用前校验完全一致），
  // 文件不在 / 指向允许目录之外的行直接清掉 —— 索引不是数据真源，下次上传会重新登记。
  try {
    const r = await require('./services/media-dedup').sweepStaleIndex();
    if (r.error) log.warn('启动', `去重索引巡检跳过: ${r.error}`);
    else if (r.removed) log.startup(`去重索引巡检：扫描 ${r.scanned} 行，清掉 ${r.removed} 行（文件已不在 ${r.gone} / 指向允许目录之外 ${r.outside}）`);
  } catch (e) {
    log.warn('启动', `去重索引巡检失败（不影响启动）: ${e.message}`);
  }

  // 过期会话清扫（第 180 轮）：昨天及更早、空转超过 2 小时还挂着 `end_time IS NULL` 的
  // 胎动/宫缩会话，收在**最后一次记录的时刻**，并把那天的汇总补回 `daily_record`。
  // 为什么需要：这套收尾原来只在客户端做（用户得再进一次胎动/宫缩页面），
  // 于是「开了计数就关掉 App、再也不进那个页面」的数据会静默缺时长（详见 services/session-sweep.js）。
  // 判据与客户端共用 services/session-carry.js；**只管过去的日期**，今天的留给页面与首页卡片。
  try {
    // `PJ_SWEEP_ON_START=0` 可关掉启动那次（排障/对照用：想先看到「清扫前」的库长什么样）。
    // 定时器仍可单独设 `PJ_SWEEP_INTERVAL_MS=0` 关掉，两者互不影响。
    if (process.env.PJ_SWEEP_ON_START === '0') {
      log.startup('过期会话清扫：跳过启动那次（PJ_SWEEP_ON_START=0）');
    } else {
      const r = await require('./services/session-sweep').runSweep('启动');
      if (r && r.error) {
        log.warn('启动', `过期会话清扫跳过: ${r.error}`);
      } else if (r && r.closed && r.closed.length) {
        log.startup(`过期会话清扫：收尾 ${r.closed.length} 条（${r.closed.map((c) => `${c.kind} ${c.date} ${c.start}~${c.end}`).join('、')}）`);
      } else {
        log.startup('过期会话清扫：没有需要收尾的会话');
      }
    }
  } catch (e) {
    log.warn('启动', `过期会话清扫失败（不影响启动）: ${e.message}`);
  }

  // 路由加载必须在数据库初始化之后，否则调度器会在 DB 就绪前执行
  const routes = [
    './routes/pregnancy',
    './routes/checkup',
    './routes/daily-record',
    // 自定义记录条目（2026-12-22 用户需求）：定义存 app_config，每天的取值存 daily_record.custom_records
    './routes/custom-record',
    './routes/postpartum',
    './routes/contraction',
    './routes/photo',
    './routes/diary',
    './routes/checklist',
    './routes/reminder',
    './routes/fetal_movement',
    './routes/dashboard',
    './routes/export',
    './routes/dose-plan',
    './routes/app-config',
    './routes/diet',
    './routes/checkup-schedule',
    './routes/wecom',
    './routes/feishu',
    './routes/dingtalk',
    './routes/bark',
    './routes/push',
    // 自定义推送出口（多条用户自填 API，2026-12-22）：与内置渠道同权，走同一套调度/日志
    './routes/push-custom',
    './routes/logs',
    './routes/devices',
    './routes/sync',
    // NAS 侧数据对账（第 171 轮）：网页端「数据对账」卡的后端
    './routes/audit',
    // 分块上传 / 断点续传（2026-12-13）：弱网下大图、报告、视频的重传成本
    './routes/uploads',
    // 独立 Web 访问（0.0.41）：家庭访问密码登录会话 + 网关管理员配置/会话管理
    './routes/web-auth',
    './routes/web-access',
  ];

  loadedRoutes = 0;
  failedRoutes = 0;

  routes.forEach(routePath => {
    try {
      const router = require(routePath);
      app.use('/api/v1', router);
      loadedRoutes++;
      log.info('路由', `加载成功: ${routePath}`);
    } catch (e) {
      failedRoutes++;
      log.error('路由', `加载失败: ${routePath}`, { error: e.message });
    }
  });

  // 未知的 /api 路径必须是 JSON 404，**不能**落到下面的 SPA 兜底。
  // 🔴 真机实测：`GET /api/v1/no-such-endpoint` 命中 `app.get('*')` ⇒ 返回 index.html
  //    （200 + text/html）。前端 `fetch().then(r => r.json())` 直接抛 SyntaxError，
  //    排查时看到的是「JSON 解析失败」，完全联想不到「接口根本不存在」；
  //    带内容协商的客户端（curl/脚本）也会把 HTML 当成正常响应。
  app.use('/api', (req, res) => {
    res.status(404).json({
      code: 404,
      data: null,
      message: `接口不存在: ${req.method} ${req.originalUrl.split('?')[0]}`,
    });
  });

  // 所有/api/v1路由加载完成后，再注册catch-all路由，避免拦截API请求
  //
  // 🔴 只有「看起来是页面路由」才回 index.html（2026-12-08 巡检修）：
  //    原来 `app.get('*', sendIndex)` 把**任何**未命中的 GET 都回 200 + index.html，
  //    包括 `/assets/nope-123.js` 这种明确是静态文件的路径。真机实测：
  //    `GET /assets/nope-123.js` → 200 text/html 3376 B。后果有两层：
  //      ① 部署漏了文件 / 前端引用了已被 prune 的 chunk 时，浏览器拿到 HTML 当脚本，
  //         报的是「Unexpected token '<'」，完全指不到「这个文件不存在」；
  //      ② 任何探针/监控看到的都是 200，属于典型的「假正常」——这正是本仓库最想消灭的东西。
  //    判据：`/assets/` 下的路径或带静态扩展名的未命中请求，回 404 JSON；无扩展名的路径
  //    （/#/album 的 history 形式 `/album`）仍回 index.html，SPA 行为不变。
  app.get('*', (req, res) => {
    const p = req.path || '';
    if (p.startsWith('/assets/') || STATIC_FILE_RE.test(p)) {
      return res.status(404).json({
        code: 404, data: null, message: `静态资源不存在: ${p}`,
      });
    }
    return sendIndex(req, res);
  });

  // 🔴 全局错误处理必须是**最后**挂的一个：见 errorHandler 上方的注释。
  //    放在这里（路由 / /api 404 / SPA 兜底都挂完之后）才能同时接住
  //    body-parser 的 413/400 与路由层抛出的错。
  app.use(errorHandler);

  log.startup(`路由加载完成: ${loadedRoutes}/${routes.length} 成功, ${failedRoutes} 失败`);

  // 确定 Socket 路径：优先 FNOS_SOCKET_PATH（cmd/main 导出），对标模板 ${TRIM_APPDEST}/app.sock
  const socketPath = config.FNOS_SOCKET_PATH || path.join(
    config.TRIM_APPDEST || '/var/apps/pregnancyjournal',
    'app.sock'
  );

  // 清理已存在的 socket 文件（不抛异常 — 无权限的旧 socket 由 cmd/main 处理）
  try {
    if (fs.existsSync(socketPath)) fs.rmSync(socketPath, { force: true });
  } catch (e) {
    log.startup(`清理旧 socket 失败: ${e.message}`);
  }

  const server = app.listen(socketPath, () => {
    // 🔴 收成 0600：这个 socket 没有第二层校验（应用只信网关注入的 X-Trim-* 头），
    //    谁能连上谁就能自封管理员。原来给 0666，于是 NAS 上**任何本地账号**
    //    都能 `curl --unix-socket app.sock -H 'X-Trim-Isadmin: true'` 拿到管理员视图
    //    （真机已实测成功，见 docs/device-validation-2026-12-07.md §8.4）。
    // 【为什么 0600 不会把网关挡掉】网关侧不是以 www-data 直连的：
    //    真机上同机的 babycare `srwxr-xr-x`、xfb 与 fn-appstores-client `srw-rw----`
    //    （组也不是 www-data）都能正常工作 ⇒ 连过来的对端是 root 或应用自身 uid，
    //    二者都在 0600 的允许范围内。若哪天网关改成以别的用户连，页面会整体 502，
    //    届时改这里的 mode 即可（设 PJ_SOCKET_MODE 环境变量可临时放宽，便于排障）。
    const mode = parseInt(process.env.PJ_SOCKET_MODE || '', 8) || 0o600;
    try { fs.chmodSync(socketPath, mode); } catch (e) { log.startup('chmod socket 失败: ' + e.message); }
    log.startup('服务启动成功 (Unix Socket / 统一网关)', {
      socket: socketPath,
      mode: config.APP_MODE,
      database: config.DATABASE_PATH,
      static: staticDir,
      staticExists: fs.existsSync(staticDir),
      indexExists: fs.existsSync(indexHtmlPath),
      nodeVersion: process.version,
      pid: process.pid,
    });
  });

  // 过期会话清扫的定时器（第 180 轮）：服务端跨午夜不重启也能把昨天残留收掉。
  // 间隔 `PJ_SWEEP_INTERVAL_MS`（默认 10 分钟；0 = 只跑启动那一次）。unref 过，
  // 不拖住进程退出；与业务写共用串行队列（见 services/session-sweep.js）。
  // 放在 listen 之后：启动那次清扫已在 initDb 之后跑完，这里只负责后续。
  try {
    require('./services/session-sweep').startSweepTimer();
  } catch (e) {
    log.warn('启动', `过期会话清扫定时器启动失败（不影响服务）: ${e.message}`);
  }

  // 定时全量备份调度器（2026-12-23）：设置页开关打开后，按用户设定的频率/时间把完整备份
  // （库 + 相册/视频 + 检查单原件 + 配置）写到指定目录 —— 默认关闭，盘坏时能留一份在别的盘上。
  // 每分钟 tick 一次；`.unref()` 过，不拖住进程退出；失败只告警，不影响正常使用。
  try {
    require('./services/backup-schedule').startTimer();
  } catch (e) {
    log.warn('启动', `定时备份调度器启动失败（不影响服务）: ${e.message}`);
  }

  // ============ 自建客户端通道（2026-12-13） ============
  // 端口监听、开关状态、同意记录全部收进 services/device-channel.js。
  // 这里只负责把 express 交过去 —— 由它按用户保存的开关决定要不要监听。
  //
  // ⚠️ **默认关闭**：飞牛桌面（统一网关）本身最安全，不需要这条通道；
  //    它只在「用户主动同意」后才开，且协议版本变了要重新同意（见该文件头）。
  try {
    require('./services/device-channel').attach(app);
  } catch (e) {
    // 这一层出错不能拖垮主服务：网页端必须照常可用
    log.error('设备通道', `初始化失败（网关访问不受影响）: ${e.message}`);
  }

  // ============ 独立 Web 访问端口（0.0.41） ============
  // 默认关闭；仅网关管理员在设置页开启且配置就绪后才监听。初始化异常只记日志，
  // 绝不影响统一网关与设备通道。
  try {
    require('./services/web-channel').attach(app);
  } catch (e) {
    log.error('Web访问', `初始化失败（网关访问不受影响）: ${e.message}`);
  }

  // WebSocket 服务（FnOS 统一网关模式）
  // 复用同一 HTTP Server + 同一 Unix Socket
  // 前端通过 wss://<host>/app/pregnancyjournal/ws 连接
  try {
    const { attachWebSocketServer } = require('./websocket');
    attachWebSocketServer(server, '/ws');
  } catch (e) {
    log.warn('WebSocket', `初始化失败（桌面通信不可用）: ${e.message}`);
  }

  return server;
}

process.on('uncaughtException', (err) => {
  log.error('进程', 'uncaughtException', { error: err.message, stack: err.stack?.substring(0, 300) });
  // 退出前必须补一次落盘：数据是「内存数据库 + 每 30 秒整库落盘」，
  // 不补的话崩溃即丢掉最多 30 秒的写入（可能正是用户刚记的体重、刚上传的照片）。
  // SIGTERM/SIGINT 早就走 flushAndExit() 落盘了，这里原来漏了。
  try { require('./db').saveDb(); } catch (e) { /* 落盘失败也不能挡住退出 */ }
  try { require('./services/web-access').flushSessions(); } catch (e) { /* Web 会话落盘失败也不挡退出 */ }
  // 退出进程避免处于未知状态（定时器将在下次启动时恢复）
  setTimeout(() => process.exit(1), 1000);
});

process.on('unhandledRejection', (reason) => {
  log.error('进程', 'unhandledRejection', { reason: String(reason) });
  // 同样补一次落盘：未处理的 Promise 拒绝往往发生在「刚写完数据、还没到落盘周期」的时刻
  try { require('./db').saveDb(); } catch (e) { /* ignore */ }
});

// 优雅退出：被系统停止（SIGTERM）或中断（SIGINT）时**先落盘再退出**。
// 数据是「内存数据库 + 每 30 秒整库落盘」，不在退出前补一次的话，
// 每次停止/升级应用都会丢掉最多 30 秒的写入（用户刚记的体重、刚上传的照片就没了）。
// saveDb() 是同步的，可以安全地放在 process.exit() 之前；
// 数据库尚未初始化或正处于恢复锁定中时它会自行跳过，不会抛错。
function flushAndExit(signal) {
  log.startup(`收到 ${signal}，进程退出`, { pid: process.pid, uptime: Math.floor(process.uptime()) });
  try {
    require('./db').saveDb();
    log.startup('退出前落盘完成');
  } catch (e) {
    log.warn('退出', `退出前落盘失败: ${e.message}`);
  }
  try { require('./services/web-access').flushSessions(); } catch (e) { /* ignore */ }
  process.exit(0);
}
process.on('SIGTERM', () => flushAndExit('SIGTERM'));
process.on('SIGINT', () => flushAndExit('SIGINT'));
// 正常退出、process.exit()、崩溃终止都会走到这里（同步回调，可做文件操作）
process.on('exit', () => { try { releaseInstanceLock(); } catch (e) { /* 退出路径不再抛 */ } });

// ============ 网关用户身份读取（仅在 FNOS_SOCKET_PATH 存在时信任 X-Trim-* Header） ============
function getGatewayUser(req) {
  const hasGateway = !!config.FNOS_SOCKET_PATH;
  return {
    authenticated: hasGateway && !!req.headers['x-trim-userid'],
    uid: hasGateway ? (req.headers['x-trim-userid'] || '') : '',
    isAdmin: hasGateway && req.headers['x-trim-isadmin'] === 'true',
    username: hasGateway ? (req.headers['x-trim-username'] || '') : '',
  };
}
// 暴露给路由模块使用
app.getGatewayUser = getGatewayUser;

// ============ 每日推送调度器 ============
// 说明：推送调度器已统一放在 routes/wecom.js（读取设置页的「每日推送时间」push_time，
// 支持失败自动重试）。本文件此前还有一个硬编码 21:00 的重复调度器，它有两个问题：
//   1) 查询了不存在的 pregnancy.status 列（真实列名是 is_active）→ 每次都抛
//      「no such column: status」，从未真正推送成功过；
//   2) 与 wecom.js 的调度器并存 → 修好后会变成一天推两次。
// 因此这里整体移除，只保留 wecom.js 里那一个。
start().then(() => {
  log.startup('服务已就绪');
}).catch(err => {
  log.error('进程', '启动失败', { error: err.message });
  process.exit(1);
});
