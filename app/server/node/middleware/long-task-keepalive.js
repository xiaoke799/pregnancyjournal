/**
 * 长任务心跳 —— 对抗网关 300s 读超时（`location /app/` 的 proxy_read_timeout）。
 *
 * 【为什么需要】网关那个 300s 写在 fnOS 系统配置里（/usr/trim/nginx/conf/conf.d/trim_http_cgi.conf），
 * 不在本包内，改不到。它计的是「两次读到数据之间的间隔」，不是总时长：
 *   · 流式 ZIP/PDF（archiver 直接 pipe）一路都在写 ⇒ 本来就不会被掐；
 *   · 「先干完活再回一个 JSON」的接口（备份到目录 / 恢复 / 导入 / 备份库）
 *     中途一个字节都没有 ⇒ 干过 300s 网关先断，用户看到失败，
 *     而后端还在继续写盘（最坏情况：用户以为没成功又点一次 → 两次并发写）。
 *
 * 【做法】这些路径 POST 进来后，`keepaliveMs` 还没写出任何 body 就先补一个换行
 * （JSON 的前导空白，`JSON.parse` 合法），连接始终有流量。handler 自己的第一个字节一到就停手。
 *
 * 🔴 【2026-12-07 修】心跳**必须**同时接管 `res.json`，否则长任务必然坏在这一步：
 *    `res.write('\n')` 在 Node 里意味着响应头已经发出（隐式 200 + chunked），
 *    此后 Express 的 `res.json()` 会去 `setHeader('Content-Type')` ⇒ 抛
 *    `ERR_HTTP_HEADERS_SENT`。实测：客户端只收到 "\n\n"、content-type 为 undefined，
 *    前端 `JSON.parse` 失败 —— 用户看到「备份失败」，而数据其实备份成了；
 *    异常继续上抛还会走到 server.js 的 uncaughtException（补落盘后 process.exit(1)）。
 *    所以这里在心跳前把内容类型定成 JSON，并把 `res.json` 改成「头已发就直接写 body」。
 *
 * ⚠️ 副作用（可接受，与既有约定一致）：真被心跳过的请求，状态行在心跳时已定成 200，
 *    之后 handler 若走 5xx 分支状态码改不动 —— 这些接口本来就用 `200 + {code:1001}` 报错，
 *    前端读的是 body.code。
 *
 * ⚠️ 不要往**带下载头**的接口上挂（`/export/full`、`/export/category` 会自己
 *    `setHeader('Content-Disposition')`）：头一旦被心跳发出去，这些头就设不上了，
 *    下载会变成「没有文件名的 JSON」。它们不在这份名单里，是有意的。
 *
 * 抽成模块的原因：心跳坏掉时接口**依然回 200 且后端照常干活**，只有客户端那一侧是空的，
 * 靠人工点一次几乎发现不了 —— 必须有一个能真起 express、真发请求的护栏
 * （tools/verify/probe_long_task_timeouts.js 的「心跳」小节）。
 */
const DEFAULT_KEEPALIVE_MS = 20000;

/** 「先干完活再回一个 JSON」的接口（POST）。改这个名单要同步护栏里的断言。 */
const DEFAULT_PATTERN = new RegExp(
  '^/api/v1/(backup|restore|restore-latest|backup/schedule/run-now'
  + '|export/(with-photos|import-json|import-dir|restore-db|backup-db))$'
);

/**
 * @param {{keepaliveMs?: number, pattern?: RegExp}} [opts]
 * @returns {import('express').RequestHandler}
 */
function createLongTaskKeepalive(opts = {}) {
  const keepaliveMs = Number(opts.keepaliveMs) > 0 ? Number(opts.keepaliveMs) : DEFAULT_KEEPALIVE_MS;
  const pattern = opts.pattern instanceof RegExp ? opts.pattern : DEFAULT_PATTERN;

  return function longTaskKeepalive(req, res, next) {
    if (req.method !== 'POST' || !pattern.test(req.path)) return next();

    const rawWrite = res.write.bind(res);
    const rawJson = res.json.bind(res);
    /** handler 自己写过 body（= 它已经开始回包），心跳立即停手 */
    let wrote = false;
    /** 心跳已经发出过字节 ⇒ 响应头已定 */
    let beat = false;

    res.write = function (chunk, ...rest) {
      if (chunk && chunk.length) wrote = true;
      return rawWrite(chunk, ...rest);
    };

    // 头已发时 Express 的 json()/send() 会抛 ERR_HTTP_HEADERS_SENT。
    // 这里的语义与原来等价：body 内容不变、客户端仍拿到同一份 JSON，只是不再设头/改状态码。
    res.json = function (body) {
      if (!res.headersSent) return rawJson(body);
      try {
        res.end(Buffer.from(JSON.stringify(body), 'utf8'));
      } catch (e) {
        try { res.end(); } catch (_) { /* 连接已断 */ }
      }
      return res;
    };

    const timer = setInterval(() => {
      // 🔴 2026-12-11 审计 P1-1：原守卫是 `wrote || beat || res.writableEnded || res.headersSent`。
      //    第一次 beat 之后 `beat && res.headersSent` 恒为真 ⇒ 之后每个 tick 直接 return，
      //    心跳**只会发一次**（20s 那一下），再静默 300s 网关照样掐断 —— 文件头与 README
      //    写的「20s 一次」从来没生效过。现在只看「handler 写过 body 没有 / 连接结束没有」，
      //    头只在前几次设一遍。
      if (wrote || res.writableEnded) return;
      if (!beat) {
        // 先把「最终一定会是 JSON」这件事定下来，写出去的换行才是合法的 JSON 前导空白。
        // 只在第一次设：头一旦发出去再 setHeader 会抛 ERR_HTTP_HEADERS_SENT。
        try {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Long-Task-Keepalive', '1');
        } catch (e) { /* 极少数前置中间件已经发过头，忽略 */ }
        beat = true;
      }
      try { rawWrite('\n'); } catch (e) { /* 连接已断，由 close 事件收尾 */ }
    }, keepaliveMs);
    if (typeof timer.unref === 'function') timer.unref();

    const stop = () => clearInterval(timer);
    res.on('finish', stop);
    res.on('close', stop);
    next();
  };
}

module.exports = { createLongTaskKeepalive, DEFAULT_KEEPALIVE_MS, DEFAULT_PATTERN };