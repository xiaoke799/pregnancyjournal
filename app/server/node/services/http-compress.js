/**
 * 静态资源 gzip 压缩中间件 —— 零依赖（Node 内置 zlib）。
 *
 * 【为什么自己写而不用 compression 包】
 * 打包环境（fnOS）的 node_modules 是随包发布的，加一个新依赖意味着设备上要能联网
 * npm install，失败就直接起不来。zlib 是 Node 自带的，不需要任何安装步骤。
 *
 * 【为什么要自己缓存】
 * 首屏主包 1.40 MB，gzip 一次约 30~60 ms（本机）／数百 ms（NAS 弱 CPU）。
 * 如果每个请求都压一遍，省下的带宽又被 CPU 吃回去了。这里**每个文件只压一次**，
 * 结果按「路径 + 修改时间 + 大小」缓存，之后直接送缓存的 Buffer。
 *
 * 【刻意不做的事】
 * - 不压缩 < 1 KB 的响应：压缩收益为负，还白白占缓存。
 * - 不碰图片/视频/字体：这些格式本身已经压过，再压纯浪费 CPU。
 * - 不支持 gzip 的客户端直接 next()，交给 express.static 原样发送。
 * - 不处理 Range：本中间件只覆盖带 hash 的前端资源，不涉及断点续传场景。
 */

const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

// 值得压缩的扩展名（都是文本类，压缩率 60%~80%）
const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.html', '.htm', '.json', '.svg', '.xml', '.txt', '.map']);

// 小于这个体积不压（字节）
const MIN_SIZE = 1024;

// 缓存上限：前端资源数量有限（约几十个），设个上限防止无限增长
const MAX_CACHE_ENTRIES = 200;

const cache = new Map();

// 压完反而更大的文件（极少数，比如本身已是压缩数据）：记下「路径 → 当前 key」别每次都白压一遍。
// 用 Map 而不是 Set：文件重建后 key 变了结论自动失效，不会把旧 key 的记录永远留在表里。
// 上限与 cache 对齐，防止大量不同路径把内存撑大（2026-12-23 P3-121）。
const notWorthIt = new Map();
const MAX_NOT_WORTH = 200;

function cacheKey(stat) {
  // 文件被重新构建（内容变了）时 mtime/size 必然变化 ⇒ key 变化 ⇒ 自动重压
  return `${stat.size}:${stat.mtimeMs}`;
}

function remember(filePath, key, buffer) {
  // 极简 FIFO：超出上限就丢最早的（Map 保持插入顺序）。
  // 同一个 filePath 重新压缩只是替换旧条目，不会让 cache.size 增长，别误删别人的条目。
  if (!cache.has(filePath) && cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(filePath, { key, buffer });
}

function markNotWorth(filePath, key) {
  if (!notWorthIt.has(filePath) && notWorthIt.size >= MAX_NOT_WORTH) {
    const oldest = notWorthIt.keys().next().value;
    if (oldest !== undefined) notWorthIt.delete(oldest);
  }
  notWorthIt.set(filePath, key);
}

/**
 * 解析 Accept-Encoding 是否接受 gzip（2026-12-23 P3-121）。
 * 原实现只做 /\bgzip\b/：客户端明确拒绝 `gzip;q=0` 时仍返回压缩体；
 * 而 `*` 通配（未显式列 gzip）与 `x-gzip` 旧别名又认不出来。
 * 规则：显式 gzip / x-gzip 优先；没有显式项时才看 `*`；q=0 视为拒绝。
 */
function acceptsGzip(header) {
  if (typeof header !== 'string' || !header) return false;
  let gzipQ = null;
  let wildcardQ = null;
  for (const part of header.split(',')) {
    const segs = part.split(';');
    const name = (segs.shift() || '').trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (const p of segs) {
      const m = /^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/i.exec(p);
      if (m) q = Number(m[1]);
      else if (/^\s*q\s*=/i.test(p)) q = 0; // 畸形 q 不信赖：按不接受处理
    }
    if (name === 'gzip' || name === 'x-gzip') gzipQ = gzipQ === null ? q : Math.max(gzipQ, q);
    else if (name === '*') wildcardQ = q;
  }
  if (gzipQ !== null) return gzipQ > 0;
  return wildcardQ !== null && wildcardQ > 0;
}

function shouldCompress(filePath, acceptEncoding) {
  if (!acceptsGzip(acceptEncoding)) return false;
  const ext = path.extname(filePath).toLowerCase();
  return COMPRESSIBLE.has(ext);
}

/** If-None-Match 可能是列表 / 弱校验器 / `*`，不能只做整串 ===。 */
function etagMatches(ifNoneMatch, etag) {
  if (typeof ifNoneMatch !== 'string' || typeof etag !== 'string') return false;
  const norm = (t) => t.trim().replace(/^W\//, '');
  const target = norm(etag);
  if (!target) return false;
  for (const token of ifNoneMatch.split(',')) {
    const t = token.trim();
    if (!t) continue;
    if (t === '*') return true;
    if (norm(t) === target) return true;
  }
  return false;
}

/**
 * 返回 gzip 中间件。命中条件：GET/HEAD + 客户端支持 gzip + 扩展名在白名单 + 文件够大。
 * 不命中一律 next()，行为与原来完全一致。
 *
 * ⚠️ options.cacheControlFor 必传：本中间件是自己发响应的，**不会**经过
 * express.static 的 setHeaders，缓存头必须在这里照同一套规则再设一遍
 * （否则压缩过的响应就没有 Cache-Control 了，与未压缩响应行为不一致）。
 */
function gzipStatic(options = {}) {
  const cacheControlFor = typeof options.cacheControlFor === 'function' ? options.cacheControlFor : null;
  return function gzipMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();

    // 🔴 交给调用方解析出真实文件路径（见 server.js）；拿不到就放行
    const filePath = req._staticFilePath;
    if (!filePath) return next();

    // 🔴 Vary 必须在**两条路径上都有**（2026-12-08 修，巡检记下的 P3）：
    //    原来只在压缩响应里设，identity（原样）响应不设。于是同一个 URL 的响应
    //    「带 gzip 的那份说 Vary: Accept-Encoding，不带的那份什么都不说」——
    //    共享缓存（中间代理 / CDN）可能把 identity 版本当成与编码无关的通用响应，
    //    之后发给支持 gzip 的客户端 ⇒ 明明能省 72% 流量却拿到未压缩版。
    //    正确口径：只要**同一个 URL 的响应内容会随 Accept-Encoding 变化**，
    //    两种响应都必须声明 Vary。这与是否命中压缩无关，所以放在最前面统一挂。
    //    （放在 next() 之前，才能覆盖「决定不压缩」和「压缩后放弃」等所有放行分支。）
    try { res.set('Vary', 'Accept-Encoding'); } catch (e) { /* 头已发出就忽略 */ }

    if (!shouldCompress(filePath, req.headers['accept-encoding'])) return next();

    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (e) {
      return next();
    }
    if (!stat.isFile() || stat.size < MIN_SIZE) return next();

    const key = cacheKey(stat);
    // 这个文件上次压过、结论是"不值得压"——别每个请求都白压一遍（key 变了说明文件已重建，要重评）
    if (notWorthIt.get(filePath) === key) return next();

    let entry = cache.get(filePath);
    if (!entry || entry.key !== key) {
      let raw;
      try {
        raw = fs.readFileSync(filePath);
      } catch (e) {
        return next();
      }
      let gzipped;
      try {
        gzipped = zlib.gzipSync(raw, { level: 6 });
      } catch (e) {
        return next(); // 压缩失败就降级为不压缩，绝不让资源发不出去
      }
      // 压完反而更大（极少见，比如已经是压缩数据）——放弃压缩，并记住这个结论
      if (gzipped.length >= raw.length) {
        markNotWorth(filePath, key);
        return next();
      }
      entry = { key, buffer: gzipped };
      remember(filePath, key, gzipped);
    }

    // 与 express.static 一样给出校验器：否则同一份文件「压缩响应没有 ETag、原样响应有」，
    // 两边缓存行为不一致，重新部署后也没法被条件请求触发回源。
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    res.set('ETag', etag);
    // Vary 已在中间件入口统一设置（identity 与 gzip 两条路径都必须有，见上方注释）。
    // 这里不要重复设：留着会让读代码的人以为「只有压缩响应才需要声明」。
    // 与 express.static 用同一套缓存策略（唯一真源在 server.js）
    if (cacheControlFor) {
      const cc = cacheControlFor(filePath);
      if (cc) res.set('Cache-Control', cc);
    }

    // 条件请求命中：304，一个字节都不传（If-None-Match 支持列表 / 弱校验器 / *）
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.status(304).end();
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.set('Content-Encoding', 'gzip');
    res.set('Content-Type', MIME[ext] || 'application/octet-stream');
    res.set('Content-Length', String(entry.buffer.length));

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(entry.buffer);
  };
}

const MIME = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** 供外部（如核查脚本）查看压缩缓存状态 */
function stats() {
  return { entries: cache.size, max: MAX_CACHE_ENTRIES, not_worth: notWorthIt.size, not_worth_max: MAX_NOT_WORTH };
}

/** 仅供测试：清空缓存与「不值得压」记录（生产代码不调用） */
function _resetForTests() {
  cache.clear();
  notWorthIt.clear();
}

// ============ API 响应压缩（gzip JSON；2026-12-23）============
// 背景：gzipStatic 只管「静态文件」，API 的 JSON 一直明文下行。手机端（7801 设备端口）一次
// /api/v1/sync/pull?limit=500 真机实测 49,376 B → gzip 8,421 B（省 83%）；蜂窝弱网下这是
// 最大的一股文本流量。这里不改 express 中间件链（server.js 常被并行会话在途改动），而是在
// 设备端口入口（services/device-channel.js 的 _handler，进 express 之前）包一层 res.end：
//   · 客户端没声明 Accept-Encoding: gzip（含 gzip;q=0）⇒ 不装包装，行为与原来完全一致；
//   · 只压「一次性 res.end(整段 body)」的响应：一旦走过 res.write（长任务心跳/SSE/分块流）就整条放行；
//   · 只压 2xx + JSON/文本类 Content-Type + 体长 ≥ API_MIN_SIZE；已有 Content-Encoding 的不碰；
//   · 压完反而更大 ⇒ 原样发送；压缩抛错 ⇒ 原样发送（绝不让响应发不出去）；
//   · 与 gzipStatic 同口径：Vary: Accept-Encoding 两条路径都要有（identity 也挂）。
//   · 现状（2026-12-23）：安卓 ApiClient 用 HttpURLConnection 且显式发 Accept-Encoding: identity
//     （4 处），所以还吃不到这份压缩 —— 客户端侧放开（不再锁 identity，或收 gzip 后自己解压）
//     登记在 docs/open-findings.md P3-122；在它落地前，本改动对不声明的客户端就是零影响。
const API_MIN_SIZE = 1024;

function isCompressibleType(ct) {
  const t = String(ct || '').toLowerCase();
  return t.startsWith('text/') || t.includes('application/json') || t.includes('+json')
    || t.includes('application/javascript') || t.includes('application/xml') || t.includes('+xml');
}

function appendVary(res, field) {
  const cur = res.getHeader('Vary');
  if (!cur) { res.setHeader('Vary', field); return; }
  const parts = String(cur).split(',').map((s) => s.trim().toLowerCase());
  if (!parts.includes(field.toLowerCase())) res.setHeader('Vary', `${cur}, ${field}`);
}

/**
 * 给 req/res 装一层「JSON 响应 gzip」包装。只应挂在设备端口入口（device-channel._handler）。
 * 返回 true = 已装包装（客户端接受 gzip）；false = 什么都没动。
 */
function gzipApiResponse(req, res, opts = {}) {
  if (!acceptsGzip(req.headers && req.headers['accept-encoding'])) return false;
  const minBytes = Number(opts.minBytes) > 0 ? Number(opts.minBytes) : API_MIN_SIZE;
  const origWrite = res.write;
  const origEnd = res.end;
  let streamed = false;
  res.write = function (...args) {
    streamed = true; // 流式/分块响应（长任务心跳、SSE、大文件）一律不碰
    return origWrite.apply(this, args);
  };
  res.end = function (chunk, encoding, cb) {
    if (typeof encoding === 'function') { cb = encoding; encoding = undefined; }
    try {
      if (!streamed && !res.headersSent && chunk != null && typeof chunk !== 'function') {
        let buf = null;
        if (typeof chunk === 'string') buf = Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8');
        else if (Buffer.isBuffer(chunk)) buf = chunk;
        else if (chunk instanceof Uint8Array) buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        if (buf && buf.length >= minBytes && res.statusCode >= 200 && res.statusCode < 300
          && !res.getHeader('Content-Encoding') && isCompressibleType(res.getHeader('Content-Type'))) {
          const gz = zlib.gzipSync(buf, { level: 6 });
          if (gz.length < buf.length) {
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Content-Length', String(gz.length));
            appendVary(res, 'Accept-Encoding');
            chunk = gz;
            encoding = undefined;
          }
        }
      }
    } catch (e) { /* 压缩失败降级原样发送 */ }
    return origEnd.call(this, chunk, encoding, cb);
  };
  return true;
}

module.exports = {
  gzipStatic, stats, acceptsGzip, etagMatches, _resetForTests, MAX_NOT_WORTH,
  gzipApiResponse, isCompressibleType, API_MIN_SIZE,
};
