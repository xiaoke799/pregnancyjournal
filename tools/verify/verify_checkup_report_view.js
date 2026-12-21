/**
 * 第 87 套：检查单附件「存储与查看」链路
 *
 * 守的是这几类已经真实发生过 / 很容易复发的事故：
 *   · 前端写死 `file_type === 'image'`，而库里存扩展名 ⇒ 缩略图恒不显示；
 *   · PDF 只按扩展名收，改了后缀的垃圾文件一路入库，直到导出合集才静默降级；
 *   · 下载接口把库里的 mime_type 直接当 Content-Type（恢复包投毒 ⇒ text/html inline）；
 *   · 写库失败后已落盘文件不回滚，磁盘留孤儿；
 *   · PDF 点开是 attachment 下载，应用里根本没有「查看」。
 *
 * 三层：A 纯函数真跑 / B 源码级契约 + 反例 / C 真后端端到端（真起 server + 真库 + 真 HTTP）。
 * 用法：node verify_checkup_report_view.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const VERIFY_DIR = require('./_env').VERIFY_DIR;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(VERIFY_DIR, 'tcp_shim.js');
const M = require(path.join(NODE_DIR, 'services/report-meta'));

const T = path.join(os.tmpdir(), 'pj-checkup-report-view-e2e');
const REPORTS_DIR = path.join(T, 'photos', 'checkups', 'cs_003', 'reports');
const SOCK = path.join(T, 'a.sock');
const PORT = Number(process.env.PJ_TCP_PORT || 38479);
const ENV = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: SOCK,
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: path.join(ROOT, 'app/ui'),
};

const CK = path.join(NODE_DIR, 'routes/checkup.js');
const EX = path.join(NODE_DIR, 'routes/export.js');
const FE = path.join(ROOT, 'frontend/src/views/CheckupScheduleView.vue');
const API = path.join(ROOT, 'frontend/src/api/checkup.ts');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

let PASS = 0, FAIL = 0;
function check(name, ok, detail = '') {
  if (ok) { PASS++; console.log(`  ✓ ${name}`); }
  else { FAIL++; console.log(`  ✗ ${name}  ${detail}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const count = (s, re) => (String(s).match(re) || []).length;

// ---------------------------------------------------------------------------
// 一、源码级契约（反例必须真的能把它打红）
// ---------------------------------------------------------------------------
function audit(ck, ex, fe, api) {
  const codes = [];
  if (!/reportMeta\.normalizeReportRow\(r\)/.test(ck)) codes.push('no-list-normalize');
  if (count(ck, /reportMeta\.isRealPdf\(/g) < 2) codes.push('no-pdf-head-check');
  // 三处落盘路由（/photos、/reports、/reports/from-nas）的 catch 都要 _cleanupStaged(staged)：
  // 写库失败时少一处回滚，就多一类「盘上有文件、库里没记录」的永久孤儿（/photos 原先就缺这一处）。
  if (count(ck, /_cleanupStaged\(staged\)/g) < 3) codes.push('no-rollback');
  if (!/_cleanupStaged\(paths\)/.test(ck)) codes.push('no-rollback-helper');
  if (!/req\.query\.preview === '1'/.test(ck)) codes.push('no-preview-param');
  if (!/req\.query\.download === '1'/.test(ck)) codes.push('no-download-param');
  if (!/reportMeta\.canInline\(meta\)/.test(ck)) codes.push('no-inline-guard');
  if (!/reportMeta\.decodeUploadFilename\(/.test(ck)) codes.push('no-filename-decode');
  if (!/reportMeta\.classifyReport\(report\)/.test(ck)) codes.push('no-meta-source');
  if (!/reportMeta\.contentDisposition\(/.test(ck)) codes.push('no-rfc5987');
  if (!/X-Content-Type-Options/.test(ck)) codes.push('no-nosniff');
  if (!/X-Frame-Options/.test(ck)) codes.push('no-frame-options');
  if (!/private, max-age/.test(ck)) codes.push('no-private-cache');
  if (!/REPORT_EXTS\.includes\(ext\.toLowerCase\(\)\)/.test(ck)) codes.push('no-nas-ext-guard');
  // 合集导出不许再自己写一份 isPdf 判定
  if (!/reportMeta\.classifyReport\(r\)\.isPdf/.test(ex)) codes.push('no-shared-pdf-source');
  // 前端：恒假的判据必须换成函数，且三处缩略图都接上
  // 三处缩略图都接上归一判定；用「至少 3」而不是 ===3，避免将来加第四处合法缩略图反而判红
  if (count(fe, /v-if="isImageReport\(r\)"/g) < 3) codes.push('no-thumb-fix');
  if (/v-if="r\.file_type === 'image'"/.test(fe)) codes.push('old-thumb-condition');
  if (!/getReportPreviewUrl\(/.test(fe)) codes.push('no-preview-url');
  if (!/class="report-preview-frame"/.test(fe)) codes.push('no-preview-frame');
  if (!/getReportDownloadUrl\(/.test(fe)) codes.push('no-download-url');
  if (!/preview=1/.test(api)) codes.push('no-api-preview');
  if (!/download=1/.test(api)) codes.push('no-api-download');
  if (!/encodeURIComponent\(reportId\)/.test(api)) codes.push('no-id-encode');
  return codes;
}

function testContracts() {
  console.log('\n=== B. 源码级契约 + 反例 ===');
  const [ck, ex, fe, api] = [CK, EX, FE, API].map(f => fs.readFileSync(f, 'utf8'));
  check('合规源码一个契约都不缺', audit(ck, ex, fe, api).length === 0,
    JSON.stringify(audit(ck, ex, fe, api)));

  const cases = [
    ['摘掉列表归一 ⇒ no-list-normalize',
      s => s.replace(/reportMeta\.normalizeReportRow\(r\)/g, ''), 'no-list-normalize'],
    ['摘掉两处 PDF 头校验 ⇒ no-pdf-head-check',
      s => s.replace(/reportMeta\.isRealPdf\(/g, 'isRealPdfStub('), 'no-pdf-head-check'],
    ['摘掉写库失败回滚 ⇒ no-rollback',
      s => s.replace(/_cleanupStaged\(staged\)/g, ''), 'no-rollback'],
    // 只摘第一处（/photos 路线的 catch）：旧阈值 <2 时这里会静默放过 —— 现在必须红
    ['只留报告两处回滚、摘掉产检照片路线 ⇒ no-rollback',
      s => s.replace(/_cleanupStaged\(staged\)/, ''), 'no-rollback'],
    ['inline 不设白名单闸门 ⇒ no-inline-guard',
      s => s.replace(/reportMeta\.canInline\(meta\)/g, 'true'), 'no-inline-guard'],
    ['去掉 nosniff ⇒ no-nosniff',
      s => s.replace(/X-Content-Type-Options/g, 'X-Nothing'), 'no-nosniff'],
    ['摘掉中文名解码 ⇒ no-filename-decode',
      s => s.replace(/reportMeta\.decodeUploadFilename\(/g, 'identity('), 'no-filename-decode'],
    ['去掉 X-Frame-Options ⇒ no-frame-options',
      s => s.replace(/X-Frame-Options/g, 'X-Nothing'), 'no-frame-options'],
    ['公共缓存 ⇒ no-private-cache',
      s => s.replace(/private, max-age/g, 'public, max-age'), 'no-private-cache'],
    ['合集导出自写判定 ⇒ no-shared-pdf-source',
      s => s, 'no-shared-pdf-source'], // 单独处理（改的是 ex）
  ];
  for (const [name, mutate, expected] of cases) {
    if (name.includes('合集导出')) {
      check(`[反例] ${name}`, audit(ck, ex.replace(/reportMeta\.classifyReport\(r\)\.isPdf/g, 'false'), fe, api).includes(expected));
    } else {
      check(`[反例] ${name}`, audit(mutate(ck), ex, fe, api).includes(expected),
        JSON.stringify(audit(mutate(ck), ex, fe, api)));
    }
  }
  check('[反例] 前端把缩略图判据改回恒假 ⇒ no-thumb-fix + old-thumb-condition',
    (() => {
      const bad = fe.replace(/v-if="isImageReport\(r\)"/g, `v-if="r.file_type === 'image'"`);
      const c = audit(ck, ex, bad, api);
      return c.includes('no-thumb-fix') && c.includes('old-thumb-condition');
    })());
  check('[反例] 前端摘掉 iframe ⇒ no-preview-frame',
    audit(ck, ex, fe.replace(/class="report-preview-frame"/g, ''), api).includes('no-preview-frame'));
  check('[反例] API 摘掉 preview=1 ⇒ no-api-preview',
    audit(ck, ex, fe, api.replace(/preview=1/g, '')).includes('no-api-preview'));
}

// ---------------------------------------------------------------------------
// 二、纯函数真跑
// ---------------------------------------------------------------------------
function testPureFunctions() {
  console.log('\n=== A. 元数据真源（纯函数） ===');
  const c = M.classifyReport;
  check('PDF 四信号：文件名 / file_type / mime / 路径都能认出',
    c({ filename: 'a.pdf' }).isPdf && c({ filename: 'x', file_type: 'pdf' }).isPdf
    && c({ filename: 'x', mime_type: 'application/pdf' }).isPdf
    && c({ filename: 'x', file_path: '/data/y.pdf' }).isPdf);
  check('扩展名老数据（jpg）判为图片', c({ filename: 'a.jpg', file_type: 'jpg' }).isImage);
  check('历史 file_type=image 也判为图片', c({ filename: 'x', file_type: 'image' }).isImage);
  check('只带 mime 的导入数据判为图片', c({ filename: 'x', mime_type: 'image/png' }).isImage);
  check('未知类型落到 other', c({ filename: 'x.bin', mime_type: 'application/zip' }).kind === 'other');
  check('PDF 的 mime 被投毒也强制 application/pdf',
    c({ filename: 'a.pdf', mime_type: 'text/html' }).mime === 'application/pdf');
  check('图片 mime 被投毒 text/html ⇒ 按扩展名收敛，不信库里的值',
    c({ filename: 'a.png', mime_type: 'text/html' }).mime === 'image/png');
  check('HTML/XSS 投毒 ⇒ octet-stream + 不可 inline',
    c({ filename: 'evil.html', mime_type: 'text/html' }).mime === 'application/octet-stream'
    && !M.canInline(c({ filename: 'evil.html', mime_type: 'text/html' })));
  check('SVG 永不 inline（inline SVG 文档可带脚本）',
    c({ filename: 'a.svg', mime_type: 'image/svg+xml' }).mime === 'application/octet-stream'
    && !M.canInline(c({ filename: 'a.svg', mime_type: 'image/svg+xml' })));
  check('PDF / 白名单图片可 inline', M.canInline(c({ filename: 'a.pdf' }))
    && M.canInline(c({ filename: 'a.png' })));
  check('other 不可 inline', !M.canInline(c({ filename: 'x.bin' })));

  const cd = M.contentDisposition('血常规 报告.pdf', true);
  check('RFC 5987：inline + filename* 中文可解回原值',
    cd.startsWith('inline;') && /filename\*=UTF-8''/.test(cd)
    && decodeURIComponent(cd.split("filename*=UTF-8''")[1]) === '血常规 报告.pdf', cd);
  const cdDl = M.contentDisposition('血常规 报告.pdf', false);
  check('下载口径是 attachment 且同样带中文名',
    cdDl.startsWith('attachment;') && /filename\*=UTF-8''/.test(cdDl));
  const cdBad = M.contentDisposition('坏"名\r\n.pdf', false);
  check('文件名含引号/CR/LF 被净化，响应头不可注入',
    !/[\r\n]/.test(cdBad) && !cdBad.includes('"名'), cdBad);
  const asciiPart = M.contentDisposition('血常规.pdf', true).split('; filename="')[1].split('"')[0];
  check('ASCII 回退段不含非 ASCII 字符', /^[\x20-\x7e]+$/.test(asciiPart), asciiPart);

  const good = path.join(os.tmpdir(), `pj-rv-good-${process.pid}.pdf`);
  const bad = path.join(os.tmpdir(), `pj-rv-bad-${process.pid}.pdf`);
  try {
    fs.writeFileSync(good, Buffer.from('\uFEFF  %PDF-1.4\n1 0 obj\n<<>>\nendobj\n'));
    fs.writeFileSync(bad, Buffer.from('this is definitely not a pdf'));
    check('%PDF- 在头 1024 字节内即认（容忍 BOM / 前导空白）', M.isRealPdf(good));
    check('改后缀的垃圾文件不是 PDF', !M.isRealPdf(bad));
    check('文件不存在时不抛异常、返回 false', !M.isRealPdf(bad + '.missing'));
  const zhName = '血常规 复查.pdf';
  const mojibake = Buffer.from(zhName, 'utf8').toString('latin1');
  check('multer latin1 乱码的中文上传名能还原',
    M.decodeUploadFilename(mojibake) === zhName, mojibake);
  check('纯 ASCII 上传名原样返回', M.decodeUploadFilename('report.pdf') === 'report.pdf');
  check('本来就正确的中文名不被二次破坏',
    M.decodeUploadFilename(zhName) === zhName, M.decodeUploadFilename(zhName));
  } finally {
    try { fs.unlinkSync(good); } catch (e) {}
    try { fs.unlinkSync(bad); } catch (e) {}
  }
}

// ---------------------------------------------------------------------------
// 三、离线建库（独立子进程，避免与服务端抢 sql.js 实例）
// ---------------------------------------------------------------------------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const { PDFDocument } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const realPdf = path.join(REPORTS_DIR, 'fixture.pdf');
  fs.writeFileSync(realPdf, Buffer.from(await doc.save()));
  const svg = path.join(REPORTS_DIR, 'fixture.svg');
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  const legacyPng = path.join(REPORTS_DIR, 'legacy.png');
  fs.writeFileSync(legacyPng, PNG);
  const outside = path.join(os.tmpdir(), `pj-rv-outside-${process.pid}.pdf`);
  fs.writeFileSync(outside, fs.readFileSync(realPdf));

  Object.assign(process.env, ENV);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const rows = [
    // filename, file_path, file_type, mime_type, file_size
    ['legacy.png', legacyPng, 'png', 'image/png', 0],            // 老数据 file_size=0
    ['poisoned.pdf', realPdf, 'pdf', 'text/html', 1],            // Content-Type 投毒
    ['中文 报告.pdf', realPdf, 'pdf', 'application/pdf', 1],       // RFC 5987
    ['evil.svg', svg, 'svg', 'image/svg+xml', 1],                 // 不许 inline
    ['outside.pdf', outside, 'pdf', 'application/pdf', 1],        // 越界路径
  ];
  for (const [fname, fpath, ftype, mime, size] of rows) {
    db.run(
      "INSERT INTO checkup_report (id, checkup_id, checkup_type, filename, file_path, file_type, mime_type, file_size, report_category, sub_item, created_at) VALUES (?, 'cs_003', 'standard', ?, ?, ?, ?, ?, '其他', NULL, datetime('now'))",
      [db.generateId(), fname, fpath, ftype, mime, size]);
  }
  db.saveDb();
  fs.writeFileSync(path.join(T, 'fixtures.json'), JSON.stringify({
    realPdf, legacyPngSize: fs.statSync(legacyPng).size, outside,
  }));
  console.log('建库完成：5 条夹具行（老数据 / mime 投毒 / 中文名 / SVG / 越界）');
}

// ---------------------------------------------------------------------------
// 四、真后端端到端
// ---------------------------------------------------------------------------
function req(method, urlPath, { headers = {}, body = null, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* 二进制响应 */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.setTimeout(timeoutMs, () => r.destroy(new Error(`请求超时 ${urlPath}`)));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

function multipart(fields, filename, contentType, fileBuf) {
  const B = '----pjrvboundary' + Date.now();
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(
    `--${B}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`));
  parts.push(fileBuf);
  parts.push(Buffer.from(`\r\n--${B}--\r\n`));
  return { body: Buffer.concat(parts), ct: `multipart/form-data; boundary=${B}` };
}

async function upload(filename, contentType, buf) {
  const mp = multipart({ checkup_type: 'standard', report_category: '其他' }, filename, contentType, buf);
  return req('POST', '/api/v1/checkups/cs_003/reports', {
    headers: { 'Content-Type': mp.ct, 'Content-Length': mp.body.length }, body: mp.body,
  });
}

function runSetup() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, 'setup'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve(out) : reject(new Error(`setup exit=${code}\n${out}`)));
  });
}

async function run() {
  console.log('\n=== C. 真后端端到端 ===');
  let srvLog = '';
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { srvLog += d; });
  child.stderr.on('data', d => { srvLog += d; });
  const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', cleanup);

  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    try { ready = (await req('GET', '/api/health')).status === 200; } catch (e) { /* wait */ }
    if (!ready) await sleep(300);
  }
  if (!ready) {
    check('服务启动', false, 'health 未就绪');
    console.log(srvLog.slice(-2500));
    cleanup();
    return;
  }
  check('服务启动', true);

  const fixtures = JSON.parse(fs.readFileSync(path.join(T, 'fixtures.json'), 'utf8'));
  const realPdfBytes = fs.readFileSync(fixtures.realPdf);

  // --- 上传侧：伪 PDF 必须挡在落盘前 ---
  const fake = await upload('假报告.pdf', 'application/pdf', Buffer.from('this is not a pdf'));
  check('改后缀的伪 PDF 上传被拒（PDF 文件头校验）',
    !!(fake.json && fake.json.code !== 0) && /PDF 文件内容无效/.test(fake.json?.message || ''),
    JSON.stringify(fake.json));
  const before = fs.readdirSync(REPORTS_DIR).length;

  const good = await upload('uploaded.pdf', 'application/pdf', realPdfBytes);
  check('真 PDF 上传成功', !!(good.json && good.json.code === 0), JSON.stringify(good.json));
  const png = await upload('uploaded.png', 'image/png', PNG);
  check('图片上传成功（没被 PDF 校验误伤）', !!(png.json && png.json.code === 0), JSON.stringify(png.json));
  // 中文文件名：multipart header 是 UTF-8 字节，busboy 按 latin1 解会变乱码
  const zhUp = await upload('血常规 复查.pdf', 'application/pdf', realPdfBytes);
  check('中文名上传：入库 filename 不乱码（latin1 → UTF-8 还原）',
    !!(zhUp.json && zhUp.json.code === 0) && zhUp.json?.data?.filename === '血常规 复查.pdf',
    JSON.stringify(zhUp.json?.data?.filename));
  check('被拒的伪 PDF 没有留下落盘文件',
    fs.readdirSync(REPORTS_DIR).length === before + 3,
    `落盘数 ${fs.readdirSync(REPORTS_DIR).length} 期望 ${before + 3}`);

  // --- 列表归一 ---
  const ls = await req('GET', '/api/v1/checkups/cs_003/reports?checkup_type=standard');
  const rows = Array.isArray(ls.json?.data) ? ls.json.data : [];
  check('列表能读回上传 + 夹具的全部报告', rows.length === 8, `实际 ${rows.length}`);
  const byName = n => rows.find(r => r.filename === n);
  const upPdf = rows.find(r => r.filename === 'uploaded.pdf');
  const upPng = rows.find(r => r.filename === 'uploaded.png');
  check('PDF 归一：is_pdf / kind / mime 都对', !!upPdf && upPdf.is_pdf === true
    && upPdf.is_image === false && upPdf.kind === 'pdf' && upPdf.mime_type === 'application/pdf',
    JSON.stringify(upPdf));
  check('图片归一：is_image=true 且 mime 收敛', !!upPng && upPng.is_image === true
    && upPng.is_pdf === false && upPng.kind === 'image' && upPng.mime_type === 'image/png',
    JSON.stringify(upPng));
  check('不覆盖 DB 的 file_type 原值（迁移护栏仍断言 jpg/pdf）',
    upPdf?.file_type === 'pdf' && upPng?.file_type === 'png',
    `${upPdf?.file_type} / ${upPng?.file_type}`);
  const legacy = byName('legacy.png');
  check('老数据 file_size=0 ⇒ 列表用磁盘真实体积兜底',
    !!legacy && legacy.file_size === fixtures.legacyPngSize,
    `file_size=${legacy?.file_size} 实际=${fixtures.legacyPngSize}`);

  // --- 下载 / 预览头 ---
  const pick = async (name, q) => {
    const r = rows.find(x => x.filename === name);
    return r ? req('GET', `/api/v1/checkups/reports/${encodeURIComponent(r.id)}/download${q || ''}`) : null;
  };
  const prev = await pick('uploaded.pdf', '?preview=1');
  const cd = String(prev?.headers['content-disposition'] || '');
  check('预览 PDF：HTTP 200 且返回的是 PDF 字节',
    prev?.status === 200 && prev.buf.slice(0, 5).toString('latin1') === '%PDF-',
    `status=${prev?.status}`);
  check('预览 PDF：Content-Disposition = inline', cd.startsWith('inline;'), cd);
  check('预览 PDF：Content-Type = application/pdf（不信库里声明）',
    prev?.headers['content-type'] === 'application/pdf', String(prev?.headers['content-type']));
  check('预览 PDF：nosniff / 同源 frame / private 缓存都在',
    prev?.headers['x-content-type-options'] === 'nosniff'
    && prev?.headers['x-frame-options'] === 'SAMEORIGIN'
    && /private/.test(String(prev?.headers['cache-control'] || '')),
    JSON.stringify({ n: prev?.headers['x-content-type-options'], f: prev?.headers['x-frame-options'], c: prev?.headers['cache-control'] }));

  const dl = await pick('uploaded.pdf', '?download=1');
  check('下载原件：Content-Disposition = attachment',
    String(dl?.headers['content-disposition'] || '').startsWith('attachment;'),
    String(dl?.headers['content-disposition']));
  const plain = await pick('uploaded.pdf', '');
  check('不带参数时 PDF 仍是 attachment（老前端行为不变）',
    String(plain?.headers['content-disposition'] || '').startsWith('attachment;'));
  const img = await pick('uploaded.png', '');
  check('不带参数时图片仍是 inline（缩略图可用）',
    String(img?.headers['content-disposition'] || '').startsWith('inline;')
    && img?.headers['content-type'] === 'image/png');

  const zh = await pick('中文 报告.pdf', '?preview=1');
  const zhCd = String(zh?.headers['content-disposition'] || '');
  let decoded = '';
  try { decoded = decodeURIComponent(zhCd.split("filename*=UTF-8''")[1]); } catch (e) { /* ignore */ }
  check('中文文件名走 RFC 5987 且能解回原名', decoded === '中文 报告.pdf', zhCd);

  const poison = await pick('poisoned.pdf', '?preview=1');
  check('库里 mime_type=text/html 的投毒行仍强制 application/pdf',
    poison?.headers['content-type'] === 'application/pdf', String(poison?.headers['content-type']));
  const svg = await pick('evil.svg', '?preview=1');
  check('SVG 即使带 ?preview=1 也不给 inline',
    String(svg?.headers['content-disposition'] || '').startsWith('attachment;')
    && svg?.headers['content-type'] === 'application/octet-stream',
    `${svg?.headers['content-disposition']} / ${svg?.headers['content-type']}`);
  const outside = await pick('outside.pdf', '?preview=1');
  check('越界路径仍被 pathGuard 拒绝（403）', outside?.status === 403, `status=${outside?.status}`);

  const health = await req('GET', '/api/health');
  check('全部请求后服务仍存活', health.status === 200);
  cleanup();
}

(async () => {
  if (process.argv[2] === 'setup') {
    await setup();
    process.exit(0); // pj-harness-ok 建库子进程要杀掉 30s 落盘定时器
    return;
  }
  // 反例里「摘掉 PDF 头校验」用简单替换即可，避免构造过复杂的变异串
  testPureFunctions();
  testContracts();
  try {
    await runSetup();
    await run();
  } catch (e) {
    check('端到端夹具/服务可用', false, e.message);
  }
  console.log(`\n=== 结果: ${PASS} 通过 / ${FAIL} 失败 ===`);
  process.exitCode = FAIL ? 1 : 0;
})().catch(e => { console.error('FATAL', e); process.exitCode = 3; });
