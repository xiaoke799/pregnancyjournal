/**
 * 第 98 套：分册导出「客户端断开后服务端是否收手」。
 *
 * 【守什么】
 *   按孕周分册是**逐本生成**的长任务（45 张/15 册实测约 250s）。
 *   只写 `res.on('close', cleanup)` 是不够的：cleanup 把临时目录删了，
 *   循环却还在 `_buildAlbumPdf` / `_mergeCheckupParts` 里一本本渲染，
 *   白烧 CPU + 内存，反复「点导出再取消」就是放大器；正在写的流没关时
 *   Windows 上 rmSync 还会失败，留下临时目录残骸。
 *
 *   修法三件套：close 时判 writableFinished 置 aborted → destroy 流 → 删目录；
 *   生成循环每本开头查 aborted 并 archive.abort() + return；
 *   catch 里 aborted 直接返回（别把客户端 EPIPE 记成导出失败）。
 *
 * 【怎么验】
 *   A. 静态契约：两条分册路由段各自逐条反例注入，缺哪条就红哪条。
 *   B. 真链路：起真服务，12 个孕周 = 12 本册；客户端一收到响应头就断开，
 *      用 preload 计数 `fs.createWriteStream` 实际开了几本册。
 *      修复版应 ≤2 本且日志写明「客户端已断开，停止生成剩余分册」；
 *      旧版会闷头把 12 本全生成完。
 *
 * 用法：node tools/verify/probe_export_abort.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ENV_ONLY = require('./_env');
const ROOT = ENV_ONLY.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(ENV_ONLY.VERIFY_DIR, 'tcp_shim.js');
const EXPORT_JS = path.join(NODE_DIR, 'routes/export.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38479);
const T = path.join(os.tmpdir(), 'pj-export-abort-e2e');
const SPY = path.join(T, 'spy.js');
const SPY_OUT = path.join(T, 'spy.json');
const BOOKS = 12;

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ENV = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  PJ_SPY_COUNT: SPY_OUT,
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  LOG_LEVEL: 'WARN',
  STATIC_DIR: path.join(ROOT, 'app/ui'),
};

// ---------------------------------------------------------------------------
// A. 静态契约
// ---------------------------------------------------------------------------
const ROUTES = [
  ['/export/album-weekly-zip', '相册'],
  ['/export/checkup-weekly-zip', '检查单'],
];

function routeSegment(src, route) {
  const from = src.indexOf(`router.get('${route}'`);
  if (from < 0) return '';
  const to = src.indexOf('\nrouter.', from + 10);
  return src.slice(from, to > 0 ? to : src.length);
}

function auditSeg(seg) {
  const codes = [];
  if (!/if \(!res\.writableFinished\) aborted = true;/.test(seg)) codes.push('no-writableFinished');
  if (!/if \(pendingStream\) \{[\s\S]{0,160}?pendingStream\.destroy\(\)/.test(seg)) codes.push('no-stream-destroy');
  if (!/pendingStream = ws;/.test(seg)) codes.push('no-pending-assign');
  if (!/pendingStream = null;/.test(seg)) codes.push('no-pending-clear');
  if (!/if \(aborted\) \{[\s\S]{0,240}?archive\.abort\(\)[\s\S]{0,80}?return;/.test(seg)) codes.push('no-abort-loop');
  if (!/客户端断开不是导出失败/.test(seg)) codes.push('no-catch-guard');
  if (!/客户端已断开，停止生成剩余分册/.test(seg)) codes.push('no-log');
  return codes;
}

/** 只在指定路由段里替换，避免误伤另一条分册 / 旧整本导出的同类写法。 */
function inject(src, route, from, to) {
  const seg = routeSegment(src, route);
  if (!seg.includes(from)) return null;
  const changed = seg.split(from).join(to);   // 段内全部替换：cleanup 与循环/ catch 有同名形态
  const at = src.indexOf(seg);
  return src.slice(0, at) + changed + src.slice(at + seg.length);
}

const COUNTEREXAMPLES = [
  ['no-writableFinished', 'if (!res.writableFinished) aborted = true;', '/* 忘了判正常完成 */'],
  ['no-stream-destroy', 'try { pendingStream.destroy(); } catch (e) { /* ignore */ }', '/* 不关流 */'],
  ['no-pending-assign', 'pendingStream = ws;', '/* 不登记流 */'],
  ['no-pending-clear', 'pendingStream = null;', '/* 不清登记 */'],
  ['no-abort-loop', 'if (aborted) {', 'if (false) {'],
  ['no-catch-guard', '客户端断开不是导出失败', '断连也记失败'],
  ['no-log', '客户端已断开，停止生成剩余分册', '停了'],
];

function staticChecks() {
  const src = fs.readFileSync(EXPORT_JS, 'utf8');
  console.log('— A. 静态契约 —');
  for (const [route, label] of ROUTES) {
    const seg = routeSegment(src, route);
    check(`${label}分册路由存在且可截取`, seg.length > 500, String(seg.length));
    const codes = auditSeg(seg);
    check(`${label}分册：断连收手形态齐全`, codes.length === 0, codes.join(','));
  }

  console.log('— A2. 逐条反例（每条必须恰好命中预期缺口）—');
  for (const [route, label] of ROUTES) {
    for (const [code, from, to] of COUNTEREXAMPLES) {
      const broken = inject(src, route, from, to);
      const hits = broken ? auditSeg(routeSegment(broken, route)) : ['<inject-failed>'];
      check(`[反例] ${label}/${code}`, hits.includes(code), hits.join(','));
    }
  }
  // 反例不能隔山打牛：改相册段不应让检查单段变红，反之亦然。
  const onlyAlbum = inject(src, ROUTES[0][0], 'if (aborted) {', 'if (false) {');
  check('[反例] 只改相册段不牵连检查单段',
    !!onlyAlbum && auditSeg(routeSegment(onlyAlbum, ROUTES[1][0])).length === 0,
    onlyAlbum ? '' : '注入失败（锚点已不在源码里）');
}

// ---------------------------------------------------------------------------
// B. 真链路：客户端一收到响应头就断开
// ---------------------------------------------------------------------------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(path.join(T, 'photos', 'album'), { recursive: true });
  fs.mkdirSync(path.join(T, 'logs'), { recursive: true });

  // preload：只数「分册 PDF 临时文件」的 createWriteStream，顺带记下临时目录。
  fs.writeFileSync(SPY, `
const fs = require('fs');
const orig = fs.createWriteStream;
let n = 0;
fs.createWriteStream = function (p) {
  try {
    const s = String(p);
    if (s.includes('pj-album-weekly-') && s.endsWith('.pdf')) {
      n++;
      fs.writeFileSync(process.env.PJ_SPY_COUNT, JSON.stringify({ count: n, dir: require('path').dirname(s) }));
    }
  } catch (e) { /* ignore */ }
  return orig.apply(this, arguments);
};
`);

  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
  const W = 128, H = 96;
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = (i * 7) % 256; rgba[i + 1] = (i * 13) % 256;
    rgba[i + 2] = (i * 29) % 256; rgba[i + 3] = 255;
  }
  const jpg = jpegLib.encode({ data: rgba, width: W, height: H }, 80).data;

  Object.assign(process.env, ENV);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const pregId = db.generateId();
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date, is_active, created_at, updated_at) VALUES (?, '2026-01-01', '2026-10-08', 1, datetime('now'), datetime('now'))", [pregId]);
  for (let w = 1; w <= BOOKS; w++) {
    const f = path.join(T, 'photos', 'album', `abort-${w}.jpg`);
    fs.writeFileSync(f, jpg);
    db.run(`INSERT INTO pregnancy_photo
      (id, pregnancy_id, photo_type, file_path, thumbnail_path, media_type, gestational_week, note, created_at, updated_at)
      VALUES (?, ?, 'belly', ?, ?, 'photo', ?, ?, datetime('now'), datetime('now'))`,
      [db.generateId(), pregId, f, f, w, `第 ${w} 周`]);
  }
  db.saveDb();
  fs.writeFileSync(path.join(T, 'preg_id.txt'), pregId);
  console.log(`建库完成：${BOOKS} 个孕周 = ${BOOKS} 本册\n`);
}

function req(urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });
}

/** 收到响应头（说明第一本册已生成并排进 archiver）后立刻掐断连接。 */
function abortAfterHeaders(urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method: 'GET' }, (res) => {
      res.on('data', () => { /* 丢掉，不等完整响应 */ });
      r.destroy();
      resolve(res.statusCode);
    });
    r.on('error', () => { /* 主动断开的 ECONNRESET 不是失败 */ });
    r.setTimeout(20000, () => { r.destroy(); reject(new Error('等响应头超时')); });
    r.end();
  });
}

async function run() {
  const pregId = fs.readFileSync(path.join(T, 'preg_id.txt'), 'utf8').trim();
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, '-r', SPY, 'server.js'],
    { cwd: NODE_DIR, env: ENV, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('/api/health')).status === 200; } catch (e) { /* wait */ }
      if (!ready) await sleep(300);
    }
    if (!ready) { check('服务已启动', false); return; }
    check('服务已启动', true);

    // 先确认本次确实是 12 本册，别让「本来只有 1 本」把断连断言变成安慰剂。
    const pre = await req(`/api/v1/export/album-weekly-zip?pregnancy_id=${pregId}&check=1`);
    let d = null;
    try { d = JSON.parse(pre.buf.toString('utf8')); } catch (e) { /* below */ }
    const books = d && d.data ? d.data.weeks.reduce((s, w) => s + w.parts, 0) : 0;
    check(`预检确认共 ${BOOKS} 本册（不是空输入假绿）`, books === BOOKS, String(books));

    const status = await abortAfterHeaders(`/api/v1/export/album-weekly-zip?pregnancy_id=${pregId}`);
    check('断连前已收到 200 响应头', status === 200, String(status));

    // 给服务端处理 close 与后续循环的时间；12 本小册全跑完也不到 2s，
    // 所以「1.5s 后只开了 ≤2 本」只能是因为收手，不是因为还没跑到。
    await sleep(1500);
    let spy = { count: -1, dir: '' };
    try { spy = JSON.parse(fs.readFileSync(SPY_OUT, 'utf8')); } catch (e) { /* below */ }
    check('preload 计数生效（不是空输入假绿）', spy.count >= 1, JSON.stringify(spy));
    check(`断连后只生成了 ≤2 本（不是闷头跑完 ${BOOKS} 本）`, spy.count <= 2, `实际 ${spy.count} 本`);

    const serverLog = fs.readFileSync(path.join(T, 'server.log'), 'utf8');
    check('日志写明「客户端已断开，停止生成剩余分册」',
      /客户端已断开，停止生成剩余分册/.test(serverLog));
    check('断连没被记成导出失败', !/\[相册按孕周分册\][^\n]*失败/.test(serverLog));
    check('断连没留下「流已销毁 / ENOENT / EPIPE」噪音',
      !/Cannot call writev after a stream was destroyed|ENOENT|EPIPE/.test(serverLog));
    check('本次临时目录已清理', !!spy.dir && !fs.existsSync(spy.dir), spy.dir || '<无>');
    check('进程仍存活（不是崩了才停下）', (await req('/api/health')).status === 200);
  } finally {
    child.kill();
    await sleep(400);
    try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
  }
}

(async () => {
  // db.initDb() 会挂 30s 落盘定时器，setup 子进程必须硬退出，否则父进程等不到 exit。
  if (process.argv[2] === 'setup') { await setup(); process.exit(0); }
  staticChecks();
  fs.rmSync(T, { recursive: true, force: true });
  const st = spawn(process.execPath, [__filename, 'setup'], { env: ENV, stdio: 'inherit' });
  await new Promise((r) => st.on('exit', r));
  await run();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
