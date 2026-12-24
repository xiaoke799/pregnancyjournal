/**
 * 长任务超时口径：前端 axios 与后端实测耗时必须对得上
 *
 * 【守什么】2026-12-06：按孕周分册导出实测 45 张/368MB 约 **250s**，
 *   而 `client.ts` 默认 30s。超时 ≠ 服务端失败：
 *   后端还在跑，用户却看到「备份失败 / 下载失败」并把按钮再点一次 ——
 *   `/restore-latest` 是整库覆盖，重复触发就是并发恢复。
 *   修法不是把全局 timeout 调大（断网时普通请求会干等 10 分钟），
 *   而是**只给长任务接口放宽**（现有四条：/backup、/restore、/restore-latest、
 *   /backup/schedule/run-now —— 2026-12-23 定时备份立即执行接进来），并让拦截器明说「请勿重复操作」。
 *
 * 【2026-12-11 变更】CGI 链路（`app/ui/index.cgi` 的 `PJ_CGI_MAX_TIME`）随官方
 *   2026-12-02「移除 index.cgi 方案」一起下线：本应用只有统一网关一条入口，
 *   网关直连 `app.sock`，没有 CGI 可测。原来的「前端 600s === CGI 600s」硬断言
 *   改成两条新的硬约束：
 *     ① 长任务 ≥ 300s 的实测基准（唯一的时长闸）；
 *     ② 包里/入口配置里**不得再出现 CGI 入口**（反向断言，防止有人把它加回来）。
 *
 * 用法：node tools/verify/probe_long_task_timeouts.js
 */
const fs = require('fs');
const path = require('path');

const E = require('./_env');
const REPO = E.REPO;
const CLIENT = path.join(REPO, 'frontend/src/api/client.ts');
const EXPORT = path.join(REPO, 'frontend/src/api/export.ts');
const UI_CONFIG = path.join(REPO, 'app/ui/config');
const CGI = path.join(REPO, 'app/ui/index.cgi');

/** 实测基准：45 张 8.17MB 噪声 JPEG 的按孕周分册导出约 250s，留 50s 余量。 */
const MIN_LONG_TASK_MS = 300000;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail !== undefined ? ' —— ' + JSON.stringify(detail) : ''}`); }
};

// ---------------- 前端静态契约 + 反例注入 ----------------
// 前几条用整段字面量匹配（改一个字符就红，最灵敏）；带请求体的两条用正则，
// 只钉「这个接口 + 必须带 LONG_TASK_TIMEOUT」，不钉 payload 里有哪些字段 ——
// 2026-12-07 恢复码改造给 /restore 加了 restore_code 字段，字面量匹配就假红了一次。
// 只放宽字段、不放宽超时：timeout 仍必须是 LONG_TASK_TIMEOUT。
const NEEDLES = [
  ['no-default-timeout', CLIENT, 'timeout: 30000,', '普通请求保持 30s 默认超时'],
  // 钉的是「这个 code 必须被识别成超时」，不钉 `if (` 的具体形状：
  // 2026-12-11 审计 P1-1 把这里改成三码并列（加 ERR_NETWORK / ECONNRESET）就假红过一次。
  ['no-timeout-hint', CLIENT, "error.code === 'ECONNABORTED'", '超时要提示「服务端可能仍在处理」'],
  ['no-timeout-hint-text', CLIENT, '请勿重复操作', '超时文案必须劝阻重复点击'],
  ['no-long-task-const', EXPORT, 'const LONG_TASK_TIMEOUT = 10 * 60 * 1000;', '长任务独立超时常量'],
  ['no-backup-timeout', EXPORT, "client.post('/backup', { dir }, { timeout: LONG_TASK_TIMEOUT })", '/backup 放宽'],
  ['no-restore-timeout', EXPORT, /client\.post\('\/restore',[^)]*\{\s*timeout:\s*LONG_TASK_TIMEOUT\s*\}\s*\)/, '/restore 放宽'],
  ['no-restore-latest-timeout', EXPORT, /client\.post\('\/restore-latest',[^)]*\{\s*timeout:\s*LONG_TASK_TIMEOUT\s*\}\s*\)/, '/restore-latest 放宽'],
  // 2026-12-23：定时备份的「立即执行一次」跑的是同一套全量备份（库 + 相册/视频 + 检查单原件），
  // 同样可能几分钟 ⇒ 必须走同一条长任务超时 + 网关心跳，不能退回 30s。
  ['no-schedule-now-timeout', EXPORT, /client\.post\('\/backup\/schedule\/run-now',[^)]*\{\s*timeout:\s*LONG_TASK_TIMEOUT\s*\}\s*\)/, '/backup/schedule/run-now 放宽'],
];

function audit(sources) {
  return NEEDLES.filter(([, file, needle]) => (needle instanceof RegExp
    ? !needle.test(sources[file])
    : !sources[file].includes(needle))).map(([code]) => code);
}

/** 只求值「数字 + 四则运算符」的常量表达式，不 eval 任意源码。 */
function numericExpr(src, re, label) {
  const m = re.exec(src);
  if (!m) return { value: null, label };
  if (!/^[\d\s*+()/-]+$/.test(m[1])) return { value: null, label };
  try { return { value: new Function(`return (${m[1]})`)(), label }; }
  catch (_) { return { value: null, label }; }
}

function numbers(clientSrc, exportSrc) {
  return {
    defaultMs: Number((/timeout:\s*(\d+),/.exec(clientSrc) || [])[1]) || null,
    longMs: numericExpr(exportSrc, /const LONG_TASK_TIMEOUT\s*=\s*([^;]+);/, 'LONG_TASK_TIMEOUT').value,
  };
}

// ---------------- CGI 入口已下线（反向断言） ----------------
/**
 * 【守什么】官方 2026-12-02 起不再提供 index.cgi 方案。移除它之后最容易发生的回归
 *   不是"删错了"，而是"又从某个历史分支/模板里把它捡回来" —— 包里多一份没人调用的
 *   CGI 桥，长任务口径就会重新出现第二套（600s 的 curl 上限），维护的人两边都要改。
 *   所以这里不测行为，直接测"它不存在"，并同时确认入口仍然走统一网关。
 */
function cgiGoneSection() {
  console.log('\n— CGI 入口已下线，入口只剩统一网关 —');
  ok('app/ui/index.cgi 已从仓库移除', !fs.existsSync(CGI), CGI);

  const cfgText = fs.readFileSync(UI_CONFIG, 'utf8');
  ok('app/ui/config 里没有 /cgi 路径', !/\/cgi\//i.test(cfgText), cfgText.slice(0, 120));

  let cfg = null;
  try { cfg = JSON.parse(cfgText); } catch (e) { /* 下面统一报 */ }
  ok('app/ui/config 是合法 JSON', !!cfg);
  const entry = cfg && cfg['.url'] && cfg['.url']['pregnancyjournal.APPLICATION'];
  ok('入口仍是 pregnancyjournal.APPLICATION', !!entry);
  ok('入口走统一网关（gatewayPrefix + gatewaySocket）',
    !!entry && entry.gatewayPrefix === '/app/pregnancyjournal' && entry.gatewaySocket === 'app.sock',
    entry && { gatewayPrefix: entry.gatewayPrefix, gatewaySocket: entry.gatewaySocket });
  ok('入口 url 与网关前缀一致（不指向 CGI）',
    !!entry && entry.url === entry.gatewayPrefix, entry && entry.url);

  // 反例自检：把 url 改回历史写法，上面两条判断必须能分辨出来
  const broken = JSON.parse(cfgText);
  broken['.url']['pregnancyjournal.APPLICATION'].url = '/cgi/ThirdParty/pregnancyjournal/index.cgi';
  ok('[反例] url 指向 CGI ⇒ 能被识别为不一致',
    broken['.url']['pregnancyjournal.APPLICATION'].url !== broken['.url']['pregnancyjournal.APPLICATION'].gatewayPrefix);
  ok('[反例] 改回 CGI 写法后 /cgi 检测会命中', /\/cgi\//i.test(JSON.stringify(broken)));

  // 启动脚本里也不该再出现 CGI 相关兜底
  const mainSrc = fs.readFileSync(path.join(REPO, 'app/cmd/main'), 'utf8');
  ok('cmd/main 不引用 index.cgi', !/index\.cgi/i.test(mainSrc));
}

// ---------------- 心跳本身：真起 express，看客户端到底收到什么 ----------------
/**
 * 【守什么】2026-12-07 发现：心跳 `res.write('\n')` 已经把响应头发出去了，
 *   而 handler 结尾照常 `res.json(...)` ⇒ Express 去 setHeader 时抛
 *   `ERR_HTTP_HEADERS_SENT`。客户端收到的是 "\n\n"（content-type 都没有），
 *   前端 JSON.parse 失败 ⇒ 用户看到「备份失败」，但后端其实备份成功了；
 *   异常上抛还会走到 server.js 的 uncaughtException（补落盘后 process.exit(1)）。
 *
 * 这一节不读源码、不猜——真起一个 express、真发一次 POST：
 *   · 打补丁的实现 ⇒ 必须拿到可解析的 JSON；
 *   · 还原成旧写法（只 rawWrite('\n')）⇒ 必须拿不到 JSON（证明这断言有分辨力）。
 */
const EXPRESS_DIR = path.join(REPO, 'app/server/node/node_modules/express');
const KEEPALIVE_MOD = path.join(REPO, 'app/server/node/middleware/long-task-keepalive.js');
const HOLD_MS = 250;   // handler 故意慢于心跳

function postOnce(port, p) {
  const http = require('http');
  return new Promise((resolve) => {
    const body = '{}';
    const req = http.request({
      port, path: p, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (r) => {
      let buf = '';
      r.on('data', (c) => { buf += c.toString('utf8'); });
      r.on('end', () => resolve({ status: r.statusCode, ctype: r.headers['content-type'] || '', body: buf }));
    });
    req.on('error', (e) => resolve({ status: null, ctype: '', body: '', error: e.message }));
    req.end(body);
  });
}

function serveWith(middleware) {
  const express = require(EXPRESS_DIR);
  const app = express();
  app.use(middleware);
  // 与真实长任务同形：干完活才回一个 JSON
  app.post('/api/v1/backup', (req, res) => {
    setTimeout(() => {
      try { res.json({ code: 0, data: { ok: true }, message: 'success' }); }
      catch (e) { try { res.end(); } catch (_) {} }
    }, HOLD_MS);
  });
  return new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

/** 旧写法（本次修之前的实现），用来做反例：只写换行，不管 res.json */
function oldKeepalive(req, res, next) {
  if (req.method !== 'POST' || !/^\/api\/v1\/backup$/.test(req.path)) return next();
  const rawWrite = res.write.bind(res);
  let wrote = false;
  res.write = function (chunk, ...rest) {
    if (chunk && chunk.length) wrote = true;
    return rawWrite(chunk, ...rest);
  };
  const t = setInterval(() => {
    if (wrote || res.writableEnded) return;
    try { rawWrite('\n'); } catch (e) { /* ignore */ }
  }, 50);
  if (t.unref) t.unref();
  const stop = () => clearInterval(t);
  res.on('finish', stop);
  res.on('close', stop);
  next();
}

/**
 * 旧守卫的反例：`wrote || beat || res.headersSent` 三者在第一次心跳后必然成立，
 * 之后每个 tick 都直接 return ⇒ 心跳全程只发 1 次。除守卫外与真实实现一致，
 * 用来证明「心跳要重复」那条断言不是恒真。
 */
function oneShotKeepalive(req, res, next) {
  if (req.method !== 'POST' || !/^\/api\/v1\/backup$/.test(req.path)) return next();
  const rawWrite = res.write.bind(res);
  const rawJson = res.json.bind(res);
  let wrote = false;
  let beat = false;
  res.write = function (chunk, ...rest) {
    if (chunk && chunk.length) wrote = true;
    return rawWrite(chunk, ...rest);
  };
  res.json = function (body) {
    if (!res.headersSent) return rawJson(body);
    try { res.end(Buffer.from(JSON.stringify(body), 'utf8')); } catch (e) { try { res.end(); } catch (_) {} }
    return res;
  };
  const t = setInterval(() => {
    if (wrote || beat || res.writableEnded || res.headersSent) return;
    beat = true;
    try { res.setHeader('Content-Type', 'application/json; charset=utf-8'); } catch (e) { /* ignore */ }
    try { rawWrite('\n'); } catch (e) { /* ignore */ }
  }, 50);
  if (t.unref) t.unref();
  const stop = () => clearInterval(t);
  res.on('finish', stop);
  res.on('close', stop);
  next();
}

async function keepaliveSection() {
  console.log('\n— 心跳不能把响应弄坏（真起 express、真发请求） —');
  let mod;
  try { mod = require(KEEPALIVE_MOD); }
  catch (e) { ok('心跳模块可加载', false, e.message); return; }

  ok('心跳间隔 20s（远小于网关 300s）', mod.DEFAULT_KEEPALIVE_MS === 20000, mod.DEFAULT_KEEPALIVE_MS);

  // 光有模块不算：必须真的挂在 server.js 上，且不能再留一份内联心跳（改回旧写法会双跑）
  const serverSrc = fs.readFileSync(path.join(REPO, 'app/server/node/server.js'), 'utf8');
  ok('server.js 真的挂上了心跳', /app\.use\(createLongTaskKeepalive\(\)\)/.test(serverSrc));
  ok('[反例] server.js 里没有第二份内联心跳', !/rawWrite\('\\n'\)/.test(serverSrc));
  const inList = ['/api/v1/backup', '/api/v1/backup/schedule/run-now', '/api/v1/restore', '/api/v1/restore-latest',
    '/api/v1/export/with-photos', '/api/v1/export/import-json', '/api/v1/export/import-dir',
    '/api/v1/export/restore-db', '/api/v1/export/backup-db'];
  const miss = inList.filter((p) => !mod.DEFAULT_PATTERN.test(p));
  ok('「干完活才回 JSON」的接口都在心跳名单里', miss.length === 0, miss);
  const mustNot = ['/api/v1/export/full', '/api/v1/export/category'];
  const wrong = mustNot.filter((p) => mod.DEFAULT_PATTERN.test(p));
  ok('带下载头（Content-Disposition）的接口不在名单里（头被心跳发出去就设不上）', wrong.length === 0, wrong);

  // ① 打过补丁的实现：必须拿到 JSON
  const good = await serveWith(mod.createLongTaskKeepalive({ keepaliveMs: 50 }));
  const rGood = await postOnce(good.port, '/api/v1/backup');
  good.srv.close();
  let parsed = null;
  try { parsed = JSON.parse(rGood.body); } catch (_) { parsed = null; }
  ok('心跳之后仍能拿到完整 JSON（这是本次修的核心）', !!parsed && parsed.code === 0, rGood);
  ok('心跳期间确实有字节写出（不是靠缩短 handler 蒙过去）', rGood.ctype.includes('application/json'), rGood.ctype);

  // ①-b 心跳必须**重复**。守卫若在第一次之后自己就 return，等于只保活 20s，
  //     再静默到 300s 网关照样断 —— 这正是 2026-12-11 审计 P1-1 的核心缺陷
  //     （旧守卫 `wrote || beat || res.headersSent`：beat 之后恒真，只发一次）。
  const beatCount = (rGood.body.match(/\n/g) || []).length;
  ok('心跳是重复的（250ms 的 handler 里至少 3 次，不是只发一次）', beatCount >= 3, beatCount);

  // ①-c 反例：把守卫写回带 `beat` 的版本 ⇒ 必须只发一次（证明上一条有分辨力）
  const oneShot = await serveWith(oneShotKeepalive);
  const rOne = await postOnce(oneShot.port, '/api/v1/backup');
  oneShot.srv.close();
  const oneCount = (rOne.body.match(/\n/g) || []).length;
  ok('[反例] 守卫带 beat ⇒ 心跳只发一次（旧实现的真实行为）', oneCount === 1, oneCount);

  // ② 反例：还原成旧写法 ⇒ 客户端拿不到 JSON（证明上一条断言不是恒真）
  const bad = await serveWith(oldKeepalive);
  const rBad = await postOnce(bad.port, '/api/v1/backup');
  bad.srv.close();
  let parsedBad = null;
  try { parsedBad = JSON.parse(rBad.body); } catch (_) { parsedBad = null; }
  ok('[反例] 旧写法（心跳不接管 res.json）⇒ 客户端拿不到 JSON', parsedBad === null, rBad.body);
}

async function run() {
  const clientSrc = fs.readFileSync(CLIENT, 'utf8');
  const exportSrc = fs.readFileSync(EXPORT, 'utf8');
  const sources = { [CLIENT]: clientSrc, [EXPORT]: exportSrc };

  console.log('— 前端静态契约 —');
  const codes = audit(sources);
  ok('合规源码静态审计无红', codes.length === 0, codes);
  const n = numbers(clientSrc, exportSrc);
  ok('能解出两处超时数值', n.defaultMs !== null && n.longMs !== null, n);
  ok('普通请求仍是 30s（没有把全局一起放宽）', n.defaultMs === 30000, n.defaultMs);
  ok(`长任务 ≥ 实测基准 ${MIN_LONG_TASK_MS / 1000}s（网关 300s 由心跳保活）`, n.longMs >= MIN_LONG_TASK_MS, n.longMs);
  ok('长任务显著长于默认超时（≥10×）', n.longMs >= n.defaultMs * 10, n);
  ok('四条长任务接口都显式带 timeout（不是靠全局；第 4 条是 2026-12-23 定时备份立即执行）',
    (exportSrc.match(/timeout: LONG_TASK_TIMEOUT/g) || []).length === 4,
    (exportSrc.match(/timeout: LONG_TASK_TIMEOUT/g) || []).length);

  // ③ 网关 300s 读超时会**先掐连接**：此时 axios 拿到的是 ERR_NETWORK/ECONNRESET，
  //    不是前端自己的 ECONNABORTED。旧拦截器只认后者 ⇒「服务端可能仍在处理」这句提示
  //    根本不出现，用户看到「网络错误」就再点一次 = 并发恢复（审计 P1-1 ③）。
  ok('超时提示覆盖网关先断的 code（ERR_NETWORK / ECONNRESET）',
    /error\.code === 'ECONNABORTED'/.test(clientSrc) && /error\.code === 'ERR_NETWORK'/.test(clientSrc)
    && /error\.code === 'ECONNRESET'/.test(clientSrc), 'client.ts 响应拦截器');

  // ④ 心跳改对了还不够：复制循环全程同步会**独占事件循环**，定时器一个 tick 都插不进来。
  //    所以长任务里的复制必须每 N 个文件 `await tick()`（审计 P1-1 第二半）。
  const routeSrc = fs.readFileSync(path.join(REPO, 'app/server/node/routes/export.js'), 'utf8');
  ok('导出/恢复里有 tick() 让出事件循环', /const tick = \(\) =>/.test(routeSrc) && /await tick\(\)/.test(routeSrc));
  const rbTotal = (routeSrc.match(/restoreBucketFiles\(/g) || []).length;
  const rbAwait = (routeSrc.match(/await restoreBucketFiles\(/g) || []).length;
  ok('恢复拷贝每个调用点都 await（漏一个，那段就整段占着事件循环）',
    rbTotal >= 11 && rbAwait === rbTotal - 1, { rbTotal, rbAwait });
  // 2026-12-23（护栏跟随重构）：内联的 copyToBackup() 已抽成 services/backup-files.js 的
  // createBackupFileWriter（第 87 轮去重），路由里改叫 backupFiles.add(...)。
  // 语义不变：每个调用点都必须 await（漏一个，那段就独占事件循环）；让出事件循环由
  // backup-files.js 内部「每 20 个文件 await yieldTick()」负责，这里一并盯住。
  const cbTotal = (routeSrc.match(/backupFiles\.add\(/g) || []).length;
  const cbAwait = (routeSrc.match(/await backupFiles\.add\(/g) || []).length;
  ok('备份拷贝每个调用点都 await（backupFiles.add，≡ 旧 copyToBackup）',
    cbTotal >= 7 && cbAwait === cbTotal, { cbTotal, cbAwait });
  const bfSrc = fs.readFileSync(path.join(REPO, 'app/server/node/services/backup-files.js'), 'utf8');
  ok('备份文件写入器每 N 个文件 await tick() 让出事件循环',
    /await yieldTick\(\)/.test(bfSrc) && /% 20 === 0\) await yieldTick\(\)/.test(bfSrc));
  const cdTotal = (routeSrc.match(/copyDirContentsRecursive\(/g) || []).length;
  const cdAwait = (routeSrc.match(/await copyDirContentsRecursive\(/g) || []).length;
  ok('目录递归复制每个调用点都 await', cdTotal >= 3 && cdAwait === cdTotal - 1, { cdTotal, cdAwait });

  for (const [code, file, needle, why] of NEEDLES) {
    const broken = { ...sources, [file]: sources[file].replace(needle, '') };
    ok(`[自检] 反例「${why}」注入锚点命中`, broken[file] !== sources[file]);
    ok(`[反例] ${why} ⇒ ${code}`, broken[file] !== sources[file] && audit(broken).includes(code), audit(broken));
  }
  const laxDefault = { ...sources, [CLIENT]: clientSrc.replace('timeout: 30000,', 'timeout: 600000,') };
  ok('[反例] 把普通请求超时也放宽 ⇒ 数值断言打红', numbers(laxDefault[CLIENT], laxDefault[EXPORT]).defaultMs !== 30000);
  const shortLong = { ...sources, [EXPORT]: exportSrc.replace('const LONG_TASK_TIMEOUT = 10 * 60 * 1000;', 'const LONG_TASK_TIMEOUT = 60 * 1000;') };
  ok('[反例] 长任务退回 60s ⇒ 基准断言打红',
    numbers(shortLong[CLIENT], shortLong[EXPORT]).longMs * 1 < MIN_LONG_TASK_MS);

  cgiGoneSection();
  await keepaliveSection();
}

(async () => {
  await run();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });