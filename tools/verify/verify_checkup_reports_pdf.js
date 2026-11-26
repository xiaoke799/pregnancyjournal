#!/usr/bin/env node
/**
 * 检查单 PDF 合集 —— 静态契约 + 真后端端到端
 *
 * 跑法：node tools/verify/verify_checkup_reports_pdf.js
 *
 * 为什么必须有「真导出」这一层：这个功能一半是图片（pdfkit 生成），一半是用户上传的
 * PDF 原文件（pdf-lib copyPages 拼接）。只看源码断言证明不了「拼出来的还是合法 PDF」、
 * 「PDF 原页真的在合集里」、「某份坏了不会让整本失败」。
 *
 * 夹具：2 张正常图片 + 1 张嵌不进的坏图 + 1 份 2 页 PDF。
 * 期望页数 = 封面 1 + 目录 1 + 图片/占位页 3 + PDF 原页 2 = 7。
 * 反例：把 PDF 原文件改成垃圾字节 ⇒ 退回 1 页占位页，总页数 6，导出仍然 200。
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ENV = require('./_env');
const ROOT = ENV.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(ENV.VERIFY_DIR, 'tcp_shim.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38476);
const T = path.join(os.tmpdir(), 'pj-checkup-reports-pdf-e2e');
const REPORTS_DIR = path.join(T, 'photos', 'checkup_reports');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ENV_VARS = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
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
// 一、静态契约。抽成 audit() 是为了能拿「故意改坏的源码」做反例自检（铁律 #11）。
// ---------------------------------------------------------------------------
function audit(src, pkg) {
  const codes = [];
  if (!/router\.get\('\/export\/checkup-reports-pdf',\s*verifyAuth/.test(src)) codes.push('no-route');
  if (!/req\.query\.check === '1'/.test(src)) codes.push('no-check-mode');
  if (!/pathGuard\.isAllowed\(p\)/.test(src)) codes.push('no-pathguard');
  if (!/copyPages/.test(src)) codes.push('no-merge');
  if (!/doc\.on\('error',\s*reject\)/.test(src)) codes.push('no-stream-guard');
  if (!/filename\*=UTF-8/.test(src)) codes.push('no-rfc5987');
  if (!/failed\+\+/.test(src)) codes.push('no-fallback');
  if (!pkg.dependencies || !pkg.dependencies['pdf-lib']) codes.push('no-dep');
  return codes;
}

function staticChecks() {
  console.log('=== A. 静态契约 ===');
  const src = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(NODE_DIR, 'package.json'), 'utf8'));
  const codes = audit(src, pkg);
  check('合规源码静态审计无红', codes.length === 0, codes.join(','));
  check('路由走 verifyAuth（日常功能不锁管理员）',
    /router\.get\('\/export\/checkup-reports-pdf',\s*verifyAuth/.test(src));
  check('未误挂 requireAdmin',
    !/router\.get\('\/export\/checkup-reports-pdf',\s*requireAdmin/.test(src));
  check('按孕周 → 日期 → 创建时间排序',
    /_sortWeek - b._sortWeek/.test(src) && /_sortDate\.localeCompare/.test(src));
  check('中文由 pdfkit 画、pdf-lib 只画数字页码',
    /StandardFonts\.Helvetica/.test(src) && /registerChineseFont/.test(src));

  // 每条护栏都要能被打红，否则只是恒绿装饰
  check('[反例] 去掉路径锚定 ⇒ no-pathguard',
    audit(src.replace(/pathGuard\.isAllowed\(p\)/g, 'true'), pkg).includes('no-pathguard'));
  check('[反例] 摘掉 copyPages ⇒ no-merge',
    audit(src.replace(/copyPages/g, 'noSuchMerge'), pkg).includes('no-merge'));
  check('[反例] 删掉 check=1 预检 ⇒ no-check-mode',
    audit(src.replace(/req\.query\.check === '1'/g, 'false'), pkg).includes('no-check-mode'));
  check('[反例] 依赖没登记 ⇒ no-dep',
    audit(src, { dependencies: {} }).includes('no-dep'));
  check('[正向] 合规源码不因这几条反例变红', audit(src, pkg).length === 0);
}

// ---------------------------------------------------------------------------
// 二、离线建库（独立子进程，避免与服务端抢 sql.js 实例）
// ---------------------------------------------------------------------------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });

  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
  const { PDFDocument: PdfLibDoc } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));

  // 一张真 JPEG
  const W = 120, H = 80;
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 120; rgba[i + 1] = 60; rgba[i + 2] = 180; rgba[i + 3] = 255;
  }
  const jpg = path.join(REPORTS_DIR, 'report-a.jpg');
  fs.writeFileSync(jpg, jpegLib.encode({ data: rgba, width: W, height: H }, 80).data);

  // 第二张也用 JPEG 而不是 PNG：带 alpha 的 PNG 会被 pdfkit 额外生成一个 /SMask，
  // 而 /SMask 同样是 /Subtype /Image —— 按「Image 出现次数」判「几张图被嵌入」会多算 1。
  // 这里要验的是「坏图不产生图片」，夹具本身不能引入歧义。
  const rgba2 = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba2.length; i += 4) {
    rgba2[i] = 30; rgba2[i + 1] = 140; rgba2[i + 2] = 90; rgba2[i + 3] = 255;
  }
  const jpg2 = path.join(REPORTS_DIR, 'report-b.jpg');
  fs.writeFileSync(jpg2, jpegLib.encode({ data: rgba2, width: W, height: H }, 80).data);

  // 一份嵌不进 PDF 的坏图（占位框分支）
  const broken = path.join(REPORTS_DIR, 'report-c.jpg');
  fs.writeFileSync(broken, Buffer.from('not-a-real-jpeg'));

  // 一份 2 页的 PDF 原报告
  const srcPdf = await PdfLibDoc.create();
  srcPdf.addPage([595, 842]);
  srcPdf.addPage([595, 842]);
  const pdfPath = path.join(REPORTS_DIR, 'report-d.pdf');
  fs.writeFileSync(pdfPath, Buffer.from(await srcPdf.save()));

  Object.assign(process.env, ENV_VARS);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const pregId = db.generateId();
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date, is_active, created_at, updated_at) VALUES (?, '2026-03-15', '2026-12-20', 1, datetime('now'), datetime('now'))", [pregId]);
  const customId = db.generateId();
  db.run("INSERT INTO custom_checkup (id, pregnancy_id, name, checkup_date, is_completed, created_at, updated_at) VALUES (?, ?, '自费 NT 复查', '2026-06-01', 1, datetime('now'), datetime('now'))", [customId, pregId]);
  db.run("INSERT INTO schedule_dates (pregnancy_id, schedule_id, checkup_date, updated_at) VALUES (?, 'cs_001', '2026-05-02', datetime('now'))", [pregId]);

  const rows = [
    ['cs_001', 'standard', '血常规.jpg', jpg, 'jpg', 'image/jpeg', '血检'],
    ['cs_011', 'standard', 'B超.jpg', jpg2, 'jpg', 'image/jpeg', 'B超'],
    [customId, 'custom', '复查报告.pdf', pdfPath, 'pdf', 'application/pdf', '其他'],
    ['cs_001', 'standard', '损坏图.jpg', broken, 'jpg', 'image/jpeg', '其他'],
  ];
  for (const [cid, ctype, fname, fpath, ftype, mime, cat] of rows) {
    db.run(
      "INSERT INTO checkup_report (id, checkup_id, checkup_type, filename, file_path, file_type, mime_type, file_size, report_category, sub_item, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, datetime('now'))",
      [db.generateId(), cid, ctype, fname, fpath, ftype, mime, fs.statSync(fpath).size, cat]);
  }
  db.saveDb();
  fs.writeFileSync(path.join(T, 'pdf_path.txt'), pdfPath);
  console.log('建库完成：4 份报告（2 图 + 1 坏图 + 1 份 2 页 PDF）');
}

function req(method, urlPath, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
    });
    // 🔴 没有超时的 await 会把整个套件挂死（只会看到被外部 SIGTERM）。
    //    导出是重活，给足 25s；到点必须红，不能静默等下去。
    r.setTimeout(timeoutMs, () => r.destroy(new Error(`请求超时 ${urlPath}`)));
    r.on('error', reject);
    r.end();
  });
}

async function pageCount(buf) {
  const { PDFDocument: PdfLibDoc } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));
  return (await PdfLibDoc.load(buf)).getPageCount();
}
const imageObjects = buf => (buf.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;

// ---------------------------------------------------------------------------
// 三、起真服务导出
// ---------------------------------------------------------------------------
async function run() {
  const pdfPath = fs.readFileSync(path.join(T, 'pdf_path.txt'), 'utf8').trim();
  let srvLog = '';
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env: ENV_VARS, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { srvLog += d; });
  child.stderr.on('data', d => { srvLog += d; });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('GET', '/api/v1/health')).status === 200; } catch { /* wait */ }
      if (!ready) await sleep(300);
    }
    console.log('\n=== B. 真后端导出 ===');
    if (!ready) {
      check('服务启动', false, 'health 未就绪');
      console.log('--- 服务日志 ---\n' + srvLog.slice(-2500));
      return;
    }
    check('服务启动', true);
    console.log('  · 请求 ?check=1');

    // 手机端预检：只数条数、不生成文件
    const chk = await req('GET', '/api/v1/export/checkup-reports-pdf?check=1');
    let chkJson = null;
    try { chkJson = JSON.parse(chk.buf.toString('utf8')); } catch { /* ignore */ }
    check('?check=1 返回 code=0 且不产出 PDF', chk.status === 200 && chkJson?.code === 0
      && chk.buf.slice(0, 5).toString('latin1') !== '%PDF-');
    check('预检条数：4 份 / PDF 1 / 图片 3',
      chkJson?.data?.count === 4 && chkJson?.data?.pdf_count === 1 && chkJson?.data?.image_count === 3,
      JSON.stringify(chkJson?.data));

    console.log('  · 请求正式导出（生成 + 拼接）');
    const out = await req('GET', '/api/v1/export/checkup-reports-pdf');
    check('导出返回 200', out.status === 200, String(out.status));
    check('返回的是合法 PDF', out.buf.slice(0, 5).toString('latin1') === '%PDF-',
      out.buf.slice(0, 12).toString('latin1'));
    check('响应带中文文件名（RFC 5987）',
      /filename\*=UTF-8/.test(String(out.headers['content-disposition'] || '')));
    check('响应带 Content-Length 且与实际一致',
      Number(out.headers['content-length']) === out.buf.length);

    let pages = -1;
    try { pages = await pageCount(out.buf); } catch (e) { check('pdf-lib 能重新加载导出结果', false, e.message); }
    if (pages >= 0) check('pdf-lib 能重新加载导出结果', true);
    // 封面 1 + 目录 1 + 图片/占位页 3 + PDF 原页 2 = 7
    check('页数 = 2 封面目录 + 3 图片页 + 2 页 PDF 原件 = 7', pages === 7, `实际 ${pages}`);
    check('两张好图被嵌入，坏图只留占位框', imageObjects(out.buf) === 2,
      `/Subtype /Image 出现 ${imageObjects(out.buf)} 次`);
    check('导出后进程存活', (await req('GET', '/api/v1/health')).status === 200);

    // ---- 反例：把 PDF 原件改成垃圾字节，必须退回占位页而不是整本失败 ----
    console.log('\n=== C. 反例：PDF 原件损坏时的降级 ===');
    fs.writeFileSync(pdfPath, Buffer.from('this-is-not-a-pdf'));
    const degraded = await req('GET', '/api/v1/export/checkup-reports-pdf');
    check('原件损坏时导出仍然 200', degraded.status === 200, String(degraded.status));
    check('返回的仍然是 PDF', degraded.buf.slice(0, 5).toString('latin1') === '%PDF-');
    let dPages = -1;
    try { dPages = await pageCount(degraded.buf); } catch { /* ignore */ }
    check('损坏那份退回 1 页占位页 ⇒ 总页数 6', dPages === 6, `实际 ${dPages}`);
    check('降级后进程仍存活', (await req('GET', '/api/v1/health')).status === 200);
  } finally {
    child.kill();
    await sleep(400);
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }
}

(async () => {
  // db.initDb() 会起 30s 自动落盘定时器，子进程不会自然退出；
  // 必须显式结束，否则主流程会一直等一个「干完活却活着」的子进程。
  if (process.argv[2] === 'setup') { await setup(); process.exit(0); } // pj-harness-ok 建库子进程要杀掉 30s 落盘定时器
  staticChecks();
  if (process.argv[2] !== 'run') {
    fs.rmSync(T, { recursive: true, force: true });
    const st = spawn(process.execPath, [__filename, 'setup'], { stdio: 'inherit' });
    const code = await new Promise(r => st.on('exit', r));
    if (code !== 0) { check('离线建库', false, `子进程 exit ${code}`); return; }
  }
  await run();
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
  console.log(`（临时数据: ${T}）`);
  process.exitCode = fail === 0 ? 0 : 1;
})().catch(e => {
  console.error('套件异常：', e.stack);
  process.exitCode = 1;
});
