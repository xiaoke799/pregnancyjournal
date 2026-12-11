/**
 * 端到端：检查单合集「按孕周分册」导出（一周一册 + 每 4 孕周一组，流式 ZIP）
 *
 * 【守什么】
 *   1. 与相册同一套归档口径：_weekKeyOf / _weekGroupName / WEEKS_PER_GROUP，
 *      推不出孕周的（未知排期 / 0 周 / 超范围）统一进「未标注孕周」。
 *   2. 每本册是**完整的小合集**：封面 + 目录 + 图片/提示页 + PDF 原件原页，
 *      目录页码按本册重新规划，不能是整本页码里截一段。
 *   3. 峰值锚在单册：_mergeCheckupParts 的 outStream 落临时文件、ZIP 条目 store，
 *      不许攒 N 本册的 Buffer，也不许在路由里直接 PdfLibDocument 合成整本。
 *   4. check=1 只 stat 不生成；真导出返回可解析的 ZIP，每册能被 pdf-lib 重新打开。
 *
 * 用法：node tools/verify/e2e_checkup_weekly_zip.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');

const ENV_ONLY = require('./_env');
const ROOT = ENV_ONLY.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(ENV_ONLY.VERIFY_DIR, 'tcp_shim.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38477);
const T = path.join(os.tmpdir(), 'pj-checkup-weekly-e2e');
const REPORTS_DIR = path.join(T, 'photos', 'checkup_reports');
const { PDFDocument: PdfLibDoc } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));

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

/** 极简 ZIP central-directory 读取器（只读、零依赖），返回 { 条目名: 内容 Buffer }。 */
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('不是 ZIP：找不到 EOCD');
  let off = buf.readUInt32LE(eocd + 16);
  const total = buf.readUInt16LE(eocd + 10);
  const out = {};
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('central directory 损坏');
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const elen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nlen).toString('utf8');
    const ln = buf.readUInt16LE(lho + 26), le = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + ln + le;
    const raw = buf.slice(start, start + csize);
    out[name] = method === 0 ? raw : zlib.inflateRawSync(raw);
    off += 46 + nlen + elen + clen;
  }
  return out;
}

/** 只截本路由，别把后面「孕期纪念册 / 原始文件包」的实现算进来。 */
function routeSegment(src) {
  const from = src.indexOf("router.get('/export/checkup-weekly-zip'");
  if (from < 0) return '';
  const to = src.indexOf('\nrouter.', from + 10);
  return src.slice(from, to > 0 ? to : src.length);
}

/** 静态契约抽成 audit()，才能拿「故意改坏的源码」做反例自检（铁律 #11）。 */
function audit(src) {
  const seg = routeSegment(src);
  if (!seg) return ['no-route'];
  // 分册口径的纯函数定义在路由之前，契约要连它们一起审（否则只守到壳子）。
  const from = src.indexOf('const CK_WEEK_BYTES_LIMIT');
  const segEnd = src.indexOf(seg) + seg.length;
  const block = from >= 0 && from < segEnd ? src.slice(from, segEnd) : seg;
  const codes = [];
  const must = [
    [/router\.get\('\/export\/checkup-weekly-zip', verifyAuth/, 'no-route'],
    [/_collectCheckupReports\(\)/, 'no-source'],
    [/_ckWeeklyPlan\(items\)/, 'no-weekly-plan'],
    [/_weekKeyOf\(it\._sortWeek\)/, 'no-week-normalize'],
    [/_weekGroupName\(w\)/, 'no-group-reuse'],
    [/_splitCheckupByBytes\(list\)/, 'no-split'],
    [/req\.query\.check === '1'/, 'no-check-mode'],
    [/fs\.mkdtempSync\(path\.join\(os\.tmpdir\(\), 'pj-checkup-weekly-'\)\)/, 'no-tmpdir'],
    [/res\.on\('close', cleanup\)/, 'no-cleanup'],
    [/archive\.pipe\(res\)/, 'no-stream-zip'],
    [/archive\.file\(tmpFile, \{ name, store: true \}\)/, 'no-store'],
    [/const ws = fs\.createWriteStream\(tmpFile\)/, 'no-tmpfile'],
    [/_ckPlanBook\(part\.items, \{ bookTitle:/, 'no-per-book-plan'],
    [/_mergeCheckupParts\(baseBuf, part\.items, onePlan, \{ outStream: ws \}\)/, 'no-stream-merge'],
  ];
  for (const [re, code] of must) if (!re.test(block)) codes.push(code);
  if (!/bytes \+ sz > CK_WEEK_BYTES_LIMIT/.test(src)) codes.push('no-byte-cap');
  if (!/opts\.outStream\.end\(buf\)/.test(src)) codes.push('no-stream-end');
  if (!/bookTitle: opts\.bookTitle/.test(src)) codes.push('no-book-title');
  // 路由里不许直接合成整本，也不许换数据源（老版产检照片属纪念册口径）
  if (/PdfLibDocument/.test(seg)) codes.push('whole-book-merge');
  if (/_collectKeepsakeItems/.test(seg)) codes.push('wrong-source');
  return codes;
}

/** 只在本分册代码块里注入反例：同类写法在相册 / 旧整本路由里也有，全局 replace 会打到别人身上。 */
function inject(src, from, to) {
  const start = src.indexOf('const CK_WEEK_BYTES_LIMIT');
  if (start < 0) return src;
  const tail = src.slice(start);
  return tail.includes(from) ? src.slice(0, start) + tail.replace(from, to) : src;
}

function staticChecks() {
  const src = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf8');
  console.log('— 静态契约 —');
  check('合规源码静态审计无红', audit(src).length === 0, audit(src).join(','));
  check('归档口径与相册共用（每 4 孕周一组 + 补零）',
    /const WEEKS_PER_GROUP = 4;/.test(src) &&
    /function _weekKeyOf\(v\)/.test(src) && /function _weekGroupName\(week\)/.test(src));
  check('路由走 verifyAuth（导出属日常功能，只锁恢复）',
    /router\.get\('\/export\/checkup-weekly-zip', verifyAuth/.test(src));
  check('旧整本导出路由仍在（老客户端可用）',
    /router\.get\('\/export\/checkup-reports-pdf', verifyAuth/.test(src));

  // 每条护栏都要能被打红，否则只是恒绿装饰；注入锚点没命中也必须报出来
  const cases = [
    ['摘掉 store', 'store: true', 'name', 'no-store'],
    ['孕周不归一', '_weekKeyOf(it._sortWeek)', 'it._sortWeek', 'no-week-normalize'],
    ['不复用分组命名', '_weekGroupName(w)', "'分组'", 'no-group-reuse'],
    ['删掉临时目录清理', "res.on('close', cleanup)", '', 'no-cleanup'],
    ['删掉单册字节拆册', 'bytes + sz > CK_WEEK_BYTES_LIMIT', 'false', 'no-byte-cap'],
    ['合并器不流式落盘', 'opts.outStream.end(buf)', '', 'no-stream-end', 'src'],
    ['整本共用一个书名', 'bookTitle: opts.bookTitle', "bookTitle: ''", 'no-book-title', 'src'],
    ['换成纪念册数据源', 'const items = _collectCheckupReports();',
      'const items = _collectKeepsakeItems();', 'no-source'],
  ];
  for (const [name, from, to, code, scope] of cases) {
    // 有些锚点（合并器 / 规划表）定义在本分册代码块之前，得在全文件注入
    const broken = scope === 'src' ? src.replace(from, to) : inject(src, from, to);
    check(`[自检] 反例「${name}」注入锚点命中`, broken !== src);
    check(`[反例] ${name} ⇒ ${code}`, broken !== src && audit(broken).includes(code), audit(broken).join(','));
  }
  const merged = inject(src, "_mergeCheckupParts(baseBuf, part.items, onePlan, { outStream: ws })", "_mergeCheckupParts(baseBuf, part.items, onePlan)");
  check('[反例] 合并器不接 outStream ⇒ no-stream-merge', merged !== src && audit(merged).includes('no-stream-merge'));

  // ---- 前端入口：后端接口没接上等于功能不存在（手机端点不到隐藏直链） ----
  const apiSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/api/export.ts'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/views/CheckupScheduleView.vue'), 'utf8');
  const uiAudit = (api, view) => {
    const codes = [];
    if (!/checkupWeeklyZipCheck:[\s\S]{0,160}\/export\/checkup-weekly-zip[\s\S]{0,80}check: 1/.test(api)) codes.push('no-api-check');
    if (!/handleExportWeekly\(\)/.test(view)) codes.push('no-handler');
    if (!/@click="handleExportWeekly"/.test(view)) codes.push('no-button');
    if (!/const exportingWeekly = ref\(false\)/.test(view)) codes.push('no-loading-state');
    if (!/exportApi\.checkupWeeklyZipCheck/.test(view)) codes.push('no-precheck-call');
    if (!/\$\{getApiBase\(\)\}\/export\/checkup-weekly-zip/.test(view)) codes.push('no-gateway-prefix');
    return codes;
  };
  const uiCodes = uiAudit(apiSrc, viewSrc);
  check('前端入口静态契约无红（预检 / 按钮 / 直链 / loading）', uiCodes.length === 0, uiCodes.join(','));
  const noButton = viewSrc.replace('@click="handleExportWeekly"', '');
  check('[反例] 摘掉按钮绑定 ⇒ no-button', noButton !== viewSrc && uiAudit(apiSrc, noButton).includes('no-button'));
  const noPrefix = viewSrc.replace('${getApiBase()}/export/checkup-weekly-zip', '/export/checkup-weekly-zip');
  check('[反例] 直链漏网关前缀 ⇒ no-gateway-prefix',
    noPrefix !== viewSrc && uiAudit(apiSrc, noPrefix).includes('no-gateway-prefix'));
}

// ---------- 阶段 1：离线建库 ----------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });

  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
  const W = 64, H = 48;
  const makeJpg = (name, rgb) => {
    const rgba = Buffer.alloc(W * H * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = rgb[0]; rgba[i + 1] = rgb[1]; rgba[i + 2] = rgb[2]; rgba[i + 3] = 255;
    }
    const f = path.join(REPORTS_DIR, name);
    fs.writeFileSync(f, jpegLib.encode({ data: rgba, width: W, height: H }, 70).data);
    return f;
  };
  const makePdf = async (name, pages) => {
    const d = await PdfLibDoc.create();
    for (let i = 0; i < pages; i++) d.addPage([595, 842]);
    const f = path.join(REPORTS_DIR, name);
    fs.writeFileSync(f, Buffer.from(await d.save()));
    return f;
  };

  const jpg = (n) => makeJpg(`r-${n}.jpg`, [90 + n * 7, 160, 210]);
  const pdf2 = await makePdf('r-pdf2.pdf', 2);
  const pdf1 = await makePdf('r-pdf1.pdf', 1);

  Object.assign(process.env, ENV);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const pregId = db.generateId();
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date, is_active, created_at, updated_at) VALUES (?, '2026-01-01', '2026-10-08', 1, datetime('now'), datetime('now'))", [pregId]);
  const customId = db.generateId();
  // 2026-01-01 → 2026-05-09 是 128 天 ⇒ 18 周（离 7 天边界足够远，DST 误差动不了它）
  db.run("INSERT INTO custom_checkup (id, pregnancy_id, name, checkup_date, is_completed, created_at, updated_at) VALUES (?, ?, '自费复查', '2026-05-09', 1, datetime('now'), datetime('now'))", [customId, pregId]);

  // [checkup_id, checkup_type, 文件名, 路径, 扩展名, mime, 分类, 期望孕周]
  // 内置排期 week_start：cs_001=6, cs_002=11, cs_004=20, cs_011=38
  const spec = [
    ['cs_001', 'standard', '血常规.jpg', jpg(1), 'jpg', 'image/jpeg', '血检', 6],
    ['cs_001', 'standard', 'B超.pdf', pdf2, 'pdf', 'application/pdf', 'B超', 6],
    ['cs_002', 'standard', 'NT.jpg', jpg(2), 'jpg', 'image/jpeg', 'B超', 11],
    ['cs_004', 'standard', '大排畸.pdf', pdf1, 'pdf', 'application/pdf', 'B超', 20],
    [customId, 'custom', '复查.jpg', jpg(3), 'jpg', 'image/jpeg', '其他', 18],
    ['cs_999', 'standard', '未归类.jpg', jpg(4), 'jpg', 'image/jpeg', '其他', null],
    ['cs_011', 'standard', '胎监.jpg', jpg(5), 'jpg', 'image/jpeg', '其他', 38],
  ];
  for (let i = 0; i < spec.length; i++) {
    const [cid, ctype, fname, fpath, ftype, mime, cat] = spec[i];
    // 前两份模拟老数据 file_size=0 ⇒ 体积必须靠磁盘 stat 兜底
    const dbSize = i < 2 ? 0 : fs.statSync(fpath).size;
    db.run(
      "INSERT INTO checkup_report (id, checkup_id, checkup_type, filename, file_path, file_type, mime_type, file_size, report_category, sub_item, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, datetime('now'))",
      [db.generateId(), cid, ctype, fname, fpath, ftype, mime, dbSize, cat]);
  }
  db.saveDb();
  console.log('建库完成：', spec.length, '份检查单（含 2 份 PDF 原件、2 份 file_size=0）');
}

function req(urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
    });
    r.setTimeout(40000, () => r.destroy(new Error(`请求超时 ${urlPath}`)));
    r.on('error', reject);
    r.end();
  });
}

async function run() {
  staticChecks();
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env: ENV, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('/api/health')).status === 200; } catch (e) { /* wait */ }
      if (!ready) await sleep(300);
    }
    if (!ready) { console.error('服务未启动'); process.exitCode = 1; return; }
    console.log('服务已启动\n');

    const base = '/api/v1/export/checkup-weekly-zip';
    console.log('— check=1 预检 —');
    const pre = await req(base + '?check=1');
    let d = null;
    try { d = JSON.parse(pre.buf.toString('utf8')); } catch (e) { /* below */ }
    check('预检返回 200 + code 0', pre.status === 200 && d && d.code === 0, String(pre.status));
    check('预检不生成 ZIP（返回 JSON）', /json/i.test(String(pre.headers['content-type'] || '')));
    check('检查单总数 7 / PDF 原件 2', d && d.data.count === 7 && d.data.pdf_count === 2,
      d && JSON.stringify({ count: d.data.count, pdf: d.data.pdf_count }));
    check('6 个孕周分类（6/11/18/20/38/未标注）', d && d.data.weeks.length === 6, d && String(d.data.weeks.length));
    check('分组数 5（第 05–08 / 09–12 / 17–20 / 37–40 / 未标注）',
      d && d.data.groups.length === 5, d && JSON.stringify(d.data.groups.map((g) => g.name)));
    const w6 = d && d.data.weeks.find((w) => w.week === 6);
    const w20 = d && d.data.weeks.find((w) => w.week === 20);
    const wNull = d && d.data.weeks.find((w) => w.week === null);
    check('标准排期 cs_001 ⇒ 第 6 周 / 第 05–08 周 / 2 份',
      !!w6 && w6.group === '第 05–08 周' && w6.reports === 2, w6 && JSON.stringify(w6));
    check('标准排期 cs_004 ⇒ 第 20 周 / 第 17–20 周',
      !!w20 && w20.group === '第 17–20 周', w20 && JSON.stringify(w20));
    check('自定义产检按末次月经推孕周 ⇒ 第 18 周',
      !!(d && d.data.weeks.find((w) => w.week === 18 && w.group === '第 17–20 周')));
    check('未知排期归一到未标注孕周', !!wNull && wNull.reports === 1 && wNull.group === '未标注孕周',
      wNull && JSON.stringify(wNull));
    check('预检回报册数与单册峰值估算', d && d.data.total_files === 6 && d.data.weeks.every((w) => typeof w.est_peak_mb === 'number'),
      d && String(d.data.total_files));
    check('预检回报磁盘体积（file_size=0 也 stat 兜底）', d && d.data.total_bytes > 0, d && String(d.data.total_bytes));

    console.log('— 真导出 —');
    const zip = await req(base);
    check('导出返回 200', zip.status === 200, String(zip.status));
    check('Content-Type 是 zip', /zip/i.test(String(zip.headers['content-type'] || '')));
    let entries = {};
    try { entries = readZip(zip.buf); } catch (e) { check('ZIP 可解析', false, e.message); }
    const names = Object.keys(entries);
    check('ZIP 有 EOCD 且条目可解析', names.length > 0, names.join(' | '));
    const expect = [
      '第 05–08 周/第 06 周.pdf',
      '第 09–12 周/第 11 周.pdf',
      '第 17–20 周/第 18 周.pdf',
      '第 17–20 周/第 20 周.pdf',
      '第 37–40 周/第 38 周.pdf',
      '未标注孕周/未标注孕周.pdf',
      '清单.txt',
    ];
    for (const n of expect) check(`包含 ${n}`, names.includes(n), names.join(' | '));
    check('册数恰好 6（+清单共 7 项）', names.length === 7, String(names.length));
    const pdfs = names.filter((n) => n.endsWith('.pdf'));
    check('每册都是独立 PDF（%PDF- 开头）',
      pdfs.length === 6 && pdfs.every((n) => entries[n].slice(0, 5).toString('latin1') === '%PDF-'));
    const sizes = pdfs.map((n) => entries[n].length);
    check('没有把整本合成一个巨大 PDF（各册体积同量级）',
      Math.max(...sizes) < Math.min(...sizes) * 6, sizes.join(','));

    // 每册都要能被 pdf-lib 重新打开，且页数 = 封面1 + 目录1 + 内容页
    const wanted = {
      '第 05–08 周/第 06 周.pdf': { pages: 5, title: '第 06 周', subject: '共 2 份' },
      '第 09–12 周/第 11 周.pdf': { pages: 3, title: '第 11 周', subject: '共 1 份' },
      '第 17–20 周/第 18 周.pdf': { pages: 3, title: '第 18 周', subject: '共 1 份' },
      '第 17–20 周/第 20 周.pdf': { pages: 3, title: '第 20 周', subject: '共 1 份' },
      '第 37–40 周/第 38 周.pdf': { pages: 3, title: '第 38 周', subject: '共 1 份' },
      '未标注孕周/未标注孕周.pdf': { pages: 3, title: '未标注孕周', subject: '共 1 份' },
    };
    for (const [name, w] of Object.entries(wanted)) {
      if (!entries[name]) { check(`${name} 可解析`, false, '缺条目'); continue; }
      try {
        const doc = await PdfLibDoc.load(entries[name]);
        check(`${name}：${w.pages} 页`, doc.getPageCount() === w.pages, String(doc.getPageCount()));
        check(`${name}：书名单册独立 / 元数据只统计本册`,
          String(doc.getTitle() || '').includes(w.title) && String(doc.getSubject() || '').includes(w.subject),
          `${doc.getTitle()} | ${doc.getSubject()}`);
      } catch (e) { check(`${name} 可解析`, false, e.message); }
    }
    const manifest = entries['清单.txt'] ? entries['清单.txt'].toString('utf8') : '';
    check('清单说明「每 4 孕周一组、不是日历月、不合成整本」',
      /每 4 孕周一组/.test(manifest) && /不是日历月/.test(manifest) && /不合成整本/.test(manifest));
    check('清单含并入 PDF 原页列', /并入PDF原页/.test(manifest));

    // 旧整本路由不受影响
    const old = await req('/api/v1/export/checkup-reports-pdf?check=1');
    const od = (() => { try { return JSON.parse(old.buf.toString('utf8')); } catch (e) { return null; } })();
    check('旧整本导出预检仍返回 7 份', old.status === 200 && od && od.code === 0 && od.data.count === 7,
      od && String(od.data.count));
    check('进程仍存活', (await req('/api/health')).status === 200);
  } finally {
    child.kill();
    await sleep(400);
    try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
  }
}

(async () => {
  if (process.argv[2] === 'setup') { await setup(); process.exit(0); }
  fs.rmSync(T, { recursive: true, force: true });
  const st = spawn(process.execPath, [__filename, 'setup'], { env: ENV, stdio: 'inherit' });
  await new Promise((r) => st.on('exit', r));
  await run();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

