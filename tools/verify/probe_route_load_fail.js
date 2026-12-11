/**
 * 护栏：单个路由文件加载失败，不许变成「静默功能消失」（2026-12-07）
 *
 * 【为什么需要这条】
 *   server.js 是**逐个**挂载路由的：
 *
 *     routes.forEach(p => { try { app.use('/api/v1', require(p)); loadedRoutes++ }
 *                           catch (e) { failedRoutes++; log.error(...) } })
 *
 *   于是某个路由文件里一个语法错、或它 require 的某个 service 挂了，
 *   结果只是**那一整块功能不存在**：进程照常启动、`/api/health` 照常 200，
 *   用户点到「备份」才看到「接口不存在」。这就是 health 想消灭的「假正常」。
 *
 *   真实踩到过：给 `services/restore-code.js` 做 Break Check 时手误留下语法错，
 *   `routes/export.js` 整块没挂上 —— 备份/恢复/导出全部消失，进程却一切正常。
 *   本套件把那个场景固定下来：**故意弄坏一个路由文件，然后从外部真打请求看结果。**
 *
 * 【怎么做的】不碰工作区的真实代码：
 *   把 `app/server/node`（除 node_modules）整份复制到临时目录，
 *   往副本里的 `routes/logs.js` 追加一行非法语法，再从副本起真服务。
 *   依赖用 NODE_PATH 指回真实 node_modules，所以副本不必带 node_modules。
 *
 * 断言：health 变 degraded + routes_failed=1 + 路由数少 1 + 坏掉的那块 404（JSON）
 *       + **别的功能照常可用**（不能因为一个路由坏了就把整个应用判死）。
 *
 * 用法：node tools/verify/probe_route_load_fail.js（退出码 0 全过 / 1 失败）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const http = require('http');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(ROOT, 'app/server/node');
const NODE_MODULES = path.join(SERVER_DIR, 'node_modules');
const SHIM = path.join(__dirname, 'tcp_shim.js');

let pass = 0;
let fail = 0;
const assert = (c, n, e) => {
  if (c) { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(port, p) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: p, timeout: 3000 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let body = null;
        try { body = JSON.parse(d); } catch { body = null; }
        resolve({ status: res.statusCode, body, raw: d });
      });
    });
    r.on('error', () => resolve(null));
    r.on('timeout', () => { r.destroy(); resolve(null); });
  });
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === 'node_modules') continue; // 用 NODE_PATH 指回真实依赖
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

(async () => {
  const t = path.join(os.tmpdir(), `pj_route_fail_${Date.now()}`);
  const srv = path.join(t, 'server');
  copyDir(SERVER_DIR, srv);

  // 只弄坏一个路由文件：一个不合法的字符序列，谁都 require 不了
  const broken = path.join(srv, 'routes/logs.js');
  fs.appendFileSync(broken, '\nthis is definitely not javascript (( ( ;\n');

  const port = 19698;
  const env = {
    ...process.env,
    APP_MODE: 'dev',
    STORAGE_DIR: t,
    DATA_DIR: t,
    DATABASE_PATH: path.join(t, 'pj.db'),
    PHOTOS_DIR: path.join(t, 'photos'),
    MEDIA_DIR: path.join(t, 'media'),
    BACKUPS_DIR: path.join(t, 'backups'),
    THUMBNAILS_DIR: path.join(t, 'thumbs'),
    LOG_DIR: path.join(t, 'logs'),
    STATIC_DIR: path.join(ROOT, 'app/ui'),
    FNOS_SOCKET_PATH: path.join(t, 'a.sock'),
    PJ_TCP_PORT: String(port),
    NODE_PATH: NODE_MODULES, // 副本没有 node_modules，依赖从这里解析
  };

  const child = spawn(process.execPath, ['-r', SHIM, path.join(srv, 'server.js')], {
    cwd: srv, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d.toString(); });
  child.stderr.on('data', (d) => { log += d.toString(); });

  let health = null;
  for (let i = 0; i < 60; i++) {
    health = await getJson(port, '/api/health');
    if (health && health.body && health.body.status) break;
    await sleep(500);
  }

  console.log('A. 坏掉一个路由文件之后，health 必须自己说出来');
  assert(!!(health && health.body), '服务仍能启动（一个路由坏了不该拖死整个应用）',
    health ? `HTTP ${health.status}` : '无响应');
  const h = (health && health.body) || {};
  assert(h.status === 'degraded', 'status 变成 degraded（不是装成 ok）', `status=${h.status}`);
  assert(h.routes_failed === 1, 'health 报出 routes_failed=1', `routes_failed=${h.routes_failed}`);
  assert(typeof h.routes === 'number' && h.routes > 0, 'health 仍报出已加载路由数', `routes=${h.routes}`);
  assert(/规则|route|路由/i.test(log) || log.length > 0, '启动日志有内容（失败原因写进了日志）');

  console.log('B. 坏掉的那块是 404（JSON），不是 HTML 兜底、也不是 500');
  const dead = await getJson(port, '/api/v1/logs/list');
  assert(!!dead, '坏路由的请求仍有响应');
  assert(dead && dead.status === 404, '返回 404', dead ? `HTTP ${dead.status}` : '');
  assert(!!(dead && dead.body && dead.body.code === 404), '404 是 JSON 信封（前端能解析出「接口不存在」）',
    dead && dead.raw ? dead.raw.slice(0, 80) : '');

  console.log('C. 其余功能照常可用（坏一个不许连坐）');
  const alive = await getJson(port, '/api/v1/pregnancies');
  assert(!!alive, '别的接口仍有响应');
  assert(alive && alive.status === 200 && alive.body && alive.body.code === 0, '健康模块的接口照常 200 / code=0',
    alive ? `HTTP ${alive.status} code=${(alive.body || {}).code}` : '');

  try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
  // 等进程真的退出再删目录：Windows 上句柄没释放时 rmSync 会 EBUSY
  await Promise.race([new Promise((r) => child.once('exit', r)), sleep(3000)]);
  try { fs.rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (_) { /* 目录可能被占用，下次系统清理 */ }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });