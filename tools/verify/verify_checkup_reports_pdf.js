#!/usr/bin/env node
/**
 * 检查单 PDF 合集 —— 静态契约 + 纯函数 + 真后端端到端
 *
 * 跑法：node tools/verify/verify_checkup_reports_pdf.js
 *
 * 为什么必须有「真导出」这一层：这个功能一半是图片（pdfkit 生成），一半是用户上传的
 * PDF 原文件（pdf-lib copyPages 拼接）。只看源码断言证明不了「拼出来的还是合法 PDF」、
 * 「PDF 原页真的在合集里」、「某份坏了不会让整本失败」。
 *
 * 夹具：2 张正常图片 + 1 张嵌不进的坏图 + 1 份 2 页 PDF（前两份 file_size 故意写 0，
 * 模拟老数据）。期望页数 = 封面 1 + 目录 1 + 图片/占位页 3 + PDF 原页 2 = 7。
 * 换页场景：把原件换成 3 页 ⇒ 8 页；改成垃圾字节 ⇒ 退回 1 页提示页，共 6 页。
 *
 * 孤立页检测：copyPages 复制进 context 却没 addPage 的页，pdf-lib save() 仍会序列化。
 * 页面树里看不到，但遍历 context 的 /Type /Page 字典能数出来 —— 这是「成功并入的
 * PDF 不该再生成占位页」最硬的产物级判据。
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
const PDFLIB = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));
const { PDFDocument: PdfLibDoc, PDFName, PDFDict } = PDFLIB;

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
  // 先规划页序：目录页码、封面统计、体积防护都由同一份规划表得出
  if (!/_ckPlanPageNumbers\(/.test(src)) codes.push('no-page-plan');
  if (!/e\.label/.test(src)) codes.push('no-toc-page');
  if (!/gestationalCalculator\.calculateGestationalAge/.test(src)) codes.push('no-pregnancy');
  // 体积必须 stat **真正会被读进内存 / 打包的那一份**（含候选链退回的转码副本），
  // 不能只看 DB 的 file_size —— 老数据那一列常常是 0。
  if (!/statSync\(it\._originPath\)\.size/.test(src) || !/_ckBookTotalSize\(/.test(src)) codes.push('no-real-size');
  if (!/n !== plan\.totalPages/.test(src)) codes.push('no-page-assert');
  if (!/basePageCount/.test(src)) codes.push('no-base-count');
  if (!/if \(e\.basePage == null\) continue;/.test(src)) codes.push('no-skip-placeholder');
  // 体积防护必须在预探测之前：_ckPlanBook 会把所有 PDF 原件读进内存并解析。
  const limitPos = src.indexOf('const totalSize = _ckBookTotalSize(_ckPrepareSizes(items));');
  const planPos = src.indexOf('const plan = await _ckPlanBook(items);');
  if (limitPos < 0 || planPos < 0 || limitPos > planPos) codes.push('late-size-guard');
  return codes;
}

function staticChecks() {
  console.log('=== A. 静态契约 ===');
  const src = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(NODE_DIR, 'package.json'), 'utf8'));
  const codes = audit(src, pkg);
  check('合规源码静态审计无红', codes.length === 0, codes.join(','));
  check('路由走 verifyAuth（导出属日常功能，只锁恢复）',
    /router\.get\('\/export\/checkup-reports-pdf',\s*verifyAuth/.test(src));
  check('未误挂 requireAdmin（导出不锁管理员）',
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
  check('[反例] 摘掉页序规划 ⇒ no-page-plan',
    audit(src.replace(/_ckPlanPageNumbers\(/g, 'noSuchPlan('), pkg).includes('no-page-plan'));
  check('[反例] 目录不画页码 ⇒ no-toc-page',
    audit(src.replace(/e\.label/g, "''"), pkg).includes('no-toc-page'));
  check('[反例] 封面不算孕周 ⇒ no-pregnancy',
    audit(src.replace(/gestationalCalculator\.calculateGestationalAge/g, 'noSuchCalc'), pkg)
      .includes('no-pregnancy'));
  // 🔴 replace 没命中会静默返回原文，反例就成了「测了个空气」⇒ 先自检锚点命中。
  const sizeBroken = src.replace(/statSync\(it\._originPath\)\.size/g, '0');
  check('[自检] 体积反例注入锚点确实命中', sizeBroken !== src);
  check('[反例] 体积只看 DB 字段 ⇒ no-real-size',
    sizeBroken !== src && audit(sizeBroken, pkg).includes('no-real-size'));
  check('[反例] 去掉页数一致性校验 ⇒ no-page-assert',
    audit(src.replace(/n !== plan\.totalPages/g, 'false'), pkg).includes('no-page-assert'));
  check('[反例] 去掉 base 页序校验 ⇒ no-base-count',
    audit(src.replace(/basePageCount/g, 'noSuchField'), pkg).includes('no-base-count'));
  check('[反例] 成功 PDF 也生成占位页 ⇒ no-skip-placeholder',
    audit(src.replace(/if \(e\.basePage == null\) continue;/g, ''), pkg).includes('no-skip-placeholder'));
  // 把防护行整体挪到 _ckPlanBook 之后：看起来仍在拦，其实 300MB+ 已经读进内存了
  const lateGuard = src
    .replace('const totalSize = _ckBookTotalSize(_ckPrepareSizes(items));', '')
    .replace('const plan = await _ckPlanBook(items);',
      'const plan = await _ckPlanBook(items);\n    const totalSize = _ckBookTotalSize(_ckPrepareSizes(items));');
  check('[反例] 体积防护挪到预探测之后 ⇒ late-size-guard',
    !audit(src, pkg).includes('late-size-guard')
    && audit(lateGuard, pkg).includes('late-size-guard'));
  check('[正向] 合规源码不因这批反例变红', audit(src, pkg).length === 0);
}

// ---------------------------------------------------------------------------
// 二、纯函数真跑：目录页码错了，用户按目录就翻不到报告；体积兜底失效，总量防护形同虚设。
//     \n} 只匹配列 0 的右花括号，函数体里的缩进 } 和模板串 ${...} 都不会误截断。
// ---------------------------------------------------------------------------
function extractTopLevelFn(src, name) {
  const m = src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
}

async function pureFunctionChecks() {
  console.log('\n=== A2. 页序规划 / 体积兜底（纯函数真跑） ===');
  const src = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf8');
  const planSrc = extractTopLevelFn(src, '_ckPlanPageNumbers');
  const sizeSrc = extractTopLevelFn(src, '_ckBookTotalSize');
  check('能从源码抠出两个纯函数', !!planSrc && !!sizeSrc);
  if (!planSrc || !sizeSrc) return;

  const planFn = new Function(`${planSrc}\nreturn _ckPlanPageNumbers;`)();
  const sizeFn = new Function(`${sizeSrc}\nreturn _ckBookTotalSize;`)();

  const labels = planFn([1, 1, 1, 2], 2).map(e => e.label);
  check('目录页码：封面目录 2 页后，2 页 PDF 标 P.6–7',
    JSON.stringify(labels) === JSON.stringify(['P.3', 'P.4', 'P.5', 'P.6–7']), JSON.stringify(labels));
  check('多页原件占满区间后下一份页码顺延',
    JSON.stringify(planFn([2, 1, 1], 2).map(e => e.label)) === JSON.stringify(['P.3–4', 'P.5', 'P.6']));
  check('span=0 / NaN 兜底为 1 页',
    planFn([0, NaN], 1).every(e => e.span === 1));
  check('规划总页数 = 封面目录 + 各份页数之和',
    planFn([2, 1, 3], 2).reduce((n, e) => n + e.span, 2) === 8);
  const badPlan = planSrc.replace('page += n;', 'page += 1;');
  check('[反例] 页序累加写成 +1 ⇒ 后续页码全错',
    badPlan !== planSrc &&
    JSON.stringify(new Function(`${badPlan}\nreturn _ckPlanPageNumbers;`)()([2, 1, 1], 2)
      .map(e => e.label)) !== JSON.stringify(planFn([2, 1, 1], 2).map(e => e.label)));

  check('体积：file_size 正常时按 DB 值', sizeFn([{ file_size: 10, _size: 0 }]) === 10);
  check('体积：老数据 file_size=0 ⇒ 用磁盘 stat 兜底',
    sizeFn([{ file_size: 0, _size: 2048 }]) === 2048);
  check('体积：DB 值与 stat 取大者', sizeFn([{ file_size: 999, _size: 2048 }]) === 2048);
  check('体积：脏值不产生 NaN', sizeFn([{}, { file_size: 'abc' }]) === 0);
  const badSize = sizeSrc.replace('Number(it._size) || 0,', '0,');
  check('[反例] 摘掉 stat 兜底 ⇒ 老数据算成 0',
    badSize !== sizeSrc &&
    new Function(`${badSize}\nreturn _ckBookTotalSize;`)()([{ file_size: 0, _size: 2048 }]) === 0);

  // 孤立页检测器自己也要被反例验证，否则「dictPages === pages」可能只是恒绿
  const srcDoc = await PdfLibDoc.create();
  srcDoc.addPage([595, 842]); srcDoc.addPage([595, 842]);
  const srcBuf = Buffer.from(await srcDoc.save());
  const out = await PdfLibDoc.create();
  const copied = await out.copyPages(await PdfLibDoc.load(srcBuf), [0, 1]);
  out.addPage(copied[0]);                 // 第 2 页故意不挂到页面树
  const meta = await bookMeta(Buffer.from(await out.save()));
  check('[反例] 检测器能识出「复制了却没挂载」的孤立页',
    meta.dictPages > meta.pages, `dictPages=${meta.dictPages} pages=${meta.pages}`);
}

// ---------------------------------------------------------------------------
// 三、离线建库（独立子进程，避免与服务端抢 sql.js 实例）
// ---------------------------------------------------------------------------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });

  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));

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
  for (let i = 0; i < rows.length; i++) {
    const [cid, ctype, fname, fpath, ftype, mime, cat] = rows[i];
    // 前两份模拟老数据：file_size 是 0。总量防护与预检必须靠磁盘 stat 兜底。
    const dbSize = i < 2 ? 0 : fs.statSync(fpath).size;
    db.run(
      "INSERT INTO checkup_report (id, checkup_id, checkup_type, filename, file_path, file_type, mime_type, file_size, report_category, sub_item, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, datetime('now'))",
      [db.generateId(), cid, ctype, fname, fpath, ftype, mime, dbSize, cat]);
  }
  db.saveDb();
  fs.writeFileSync(path.join(T, 'pdf_path.txt'), pdfPath);
  fs.writeFileSync(path.join(T, 'expected_bytes.txt'),
    String(rows.reduce((n, r) => n + fs.statSync(r[3]).size, 0)));
  console.log('建库完成：4 份报告（2 图 + 1 坏图 + 1 份 2 页 PDF），其中 2 份 file_size=0');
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

async function bookMeta(buf) {
  const doc = await PdfLibDoc.load(buf);
  let dictPages = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) {
      const t = obj.get(PDFName.of('Type'));
      if (t && String(t) === '/Page') dictPages++;
    }
  }
  return {
    pages: doc.getPageCount(),
    dictPages,
    title: doc.getTitle() || '',
    subject: doc.getSubject() || '',
  };
}
const imageObjects = buf => (buf.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;

// ---------------------------------------------------------------------------
// 四、起真服务导出
// ---------------------------------------------------------------------------
async function run() {
  const pdfPath = fs.readFileSync(path.join(T, 'pdf_path.txt'), 'utf8').trim();
  const expectedBytes = Number(fs.readFileSync(path.join(T, 'expected_bytes.txt'), 'utf8'));
  let srvLog = '';
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env: ENV_VARS, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { srvLog += d; });
  child.stderr.on('data', d => { srvLog += d; });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('GET', '/api/health')).status === 200; } catch { /* wait */ }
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

    // 手机端预检：只数条数与体积、不解析 PDF、不生成文件
    const chk = await req('GET', '/api/v1/export/checkup-reports-pdf?check=1');
    let chkJson = null;
    try { chkJson = JSON.parse(chk.buf.toString('utf8')); } catch { /* ignore */ }
    check('?check=1 返回 code=0 且不产出 PDF', chk.status === 200 && chkJson?.code === 0
      && chk.buf.slice(0, 5).toString('latin1') !== '%PDF-');
    check('预检条数：4 份 / PDF 1 / 图片 3',
      chkJson?.data?.count === 4 && chkJson?.data?.pdf_count === 1 && chkJson?.data?.image_count === 3,
      JSON.stringify(chkJson?.data));
    check('预检总量用磁盘 stat 兜底：file_size=0 的老数据也算进去了',
      chkJson?.data?.total_bytes === expectedBytes,
      `${chkJson?.data?.total_bytes} vs ${expectedBytes}`);
    check('预检回报 over_limit=false', chkJson?.data?.over_limit === false);

    console.log('  · 请求正式导出（规划 + 生成 + 拼接）');
    const out = await req('GET', '/api/v1/export/checkup-reports-pdf');
    check('导出返回 200', out.status === 200, String(out.status));
    check('返回的是合法 PDF', out.buf.slice(0, 5).toString('latin1') === '%PDF-',
      out.buf.slice(0, 12).toString('latin1'));
    check('响应带中文文件名（RFC 5987）',
      /filename\*=UTF-8/.test(String(out.headers['content-disposition'] || '')));
    check('响应带 Content-Length 且与实际一致',
      Number(out.headers['content-length']) === out.buf.length);

    let meta = null;
    try { meta = await bookMeta(out.buf); } catch (e) { check('pdf-lib 能重新加载导出结果', false, e.message); }
    if (meta) check('pdf-lib 能重新加载导出结果', true);
    // 封面 1 + 目录 1 + 图片/占位页 3 + PDF 原页 2 = 7
    check('页数 = 2 封面目录 + 3 图片页 + 2 页 PDF 原件 = 7', meta?.pages === 7, `实际 ${meta?.pages}`);
    check('两张好图被嵌入，坏图只留占位框', imageObjects(out.buf) === 2,
      `/Subtype /Image 出现 ${imageObjects(out.buf)} 次`);
    check('PDF 元数据带中文标题', meta?.title === '孕程记 · 产检检查单合集', meta?.title);
    check('元数据统计 = 合计 7 页 / PDF 原件 1 份(2 页) / 降级 0 份',
      /合计 7 页/.test(meta?.subject || '') && /PDF 原件 1 份\(2 页\)/.test(meta?.subject || '')
      && /降级 0 份/.test(meta?.subject || ''), meta?.subject);
    // ⚠️ 不能写 meta?.a === meta?.b：导出失败时 meta 为 null，两边都是 undefined 会假绿。
    check('context 里没有「复制了却没挂载」的孤立页对象',
      !!meta && meta.dictPages === meta.pages, `dictPages=${meta?.dictPages} pages=${meta?.pages}`);
    check('导出后进程存活', (await req('GET', '/api/health')).status === 200);

    // ---- 换页场景：原件变 3 页，规划表与目录页码必须跟着变 ----
    console.log('\n=== C. 换页场景：PDF 原件 2 页 → 3 页 ===');
    const three = await PdfLibDoc.create();
    three.addPage([595, 842]); three.addPage([595, 842]); three.addPage([595, 842]);
    fs.writeFileSync(pdfPath, Buffer.from(await three.save()));
    const grown = await req('GET', '/api/v1/export/checkup-reports-pdf');
    let gMeta = null;
    try { gMeta = await bookMeta(grown.buf); } catch { /* ignore */ }
    check('原件 3 页 ⇒ 整本 8 页（目录页码随规划表顺延）', gMeta?.pages === 8, `实际 ${gMeta?.pages}`);
    check('元数据同步改成 合计 8 页 / 3 页',
      /合计 8 页/.test(gMeta?.subject || '') && /PDF 原件 1 份\(3 页\)/.test(gMeta?.subject || ''),
      gMeta?.subject);
    check('换页后仍无孤立页对象', !!gMeta && gMeta.dictPages === gMeta.pages,
      `dictPages=${gMeta?.dictPages} pages=${gMeta?.pages}`);

    // ---- 反例：把 PDF 原件改成垃圾字节，必须退回 1 页提示页而不是整本失败 ----
    console.log('\n=== D. 反例：PDF 原件损坏时的降级 ===');
    fs.writeFileSync(pdfPath, Buffer.from('this-is-not-a-pdf'));
    const degraded = await req('GET', '/api/v1/export/checkup-reports-pdf');
    check('原件损坏时导出仍然 200', degraded.status === 200, String(degraded.status));
    check('返回的仍然是 PDF', degraded.buf.slice(0, 5).toString('latin1') === '%PDF-');
    let dMeta = null;
    try { dMeta = await bookMeta(degraded.buf); } catch { /* ignore */ }
    check('损坏那份退回 1 页提示页 ⇒ 总页数 6', dMeta?.pages === 6, `实际 ${dMeta?.pages}`);
    check('元数据标注降级 1 份 / 合计 6 页',
      /降级 1 份/.test(dMeta?.subject || '') && /合计 6 页/.test(dMeta?.subject || ''),
      dMeta?.subject);
    check('降级后仍无孤立页对象', !!dMeta && dMeta.dictPages === dMeta.pages,
      `dictPages=${dMeta?.dictPages} pages=${dMeta?.pages}`);
    check('降级后进程仍存活', (await req('GET', '/api/health')).status === 200);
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
  await pureFunctionChecks();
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
