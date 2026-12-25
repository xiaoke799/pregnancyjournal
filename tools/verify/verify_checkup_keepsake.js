/**
 * 第 88 套：孕期纪念册 + 原始文件包（旧数据零丢失）
 *
 * 用户硬约束：「改动时一定要考虑旧版本数据的存储，不能把旧版本的数据搞丢」。
 * 所以这套最重要的一段不是 PDF 页数，而是 C 段的**零写入证明**：
 *   真后端导出前后，逐表逐行 + 磁盘逐文件 sha256 全量比对，必须完全一致。
 *
 * 其余覆盖：
 *   A 纯函数真跑（章节归属 / 编章 / ZIP 路径净化，从源码抠出来跑，不是复制一份口径）
 *   B 源码契约 + 反例（零写入、老照片表、只读打包、超限、前端拦截）
 *   C 真后端：老数据夹具 → 纪念册 / ZIP / 零写入快照 / 旧合集仍可用
 *
 * 用法：node verify_checkup_keepsake.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = require('./_env').REPO;
const VERIFY_DIR = require('./_env').VERIFY_DIR;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(VERIFY_DIR, 'tcp_shim.js');
const { pdfFontInfo } = require('./_pdf_probe');
const EX = path.join(NODE_DIR, 'routes/export.js');
const FE = path.join(ROOT, 'frontend/src/views/CheckupScheduleView.vue');
const API = path.join(ROOT, 'frontend/src/api/export.ts');

const T = path.join(os.tmpdir(), 'pj-checkup-keepsake-e2e');
const PHOTOS = path.join(T, 'photos');
const REPORTS_A = path.join(PHOTOS, 'checkups', 'cs_001', 'reports');   // 本地上传目录
const REPORTS_B = path.join(PHOTOS, 'checkups', 'reports');              // NAS 导入目录
const DB_PATH = path.join(T, 'pj.db');
const SOCK = path.join(T, 'a.sock');
const PORT = Number(process.env.PJ_TCP_PORT || 38481);
const ENV = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: SOCK,
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: DB_PATH,
  PHOTOS_DIR: PHOTOS,
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: path.join(ROOT, 'app/ui'),
};

let PASS = 0, FAIL = 0;
function check(name, ok, detail = '') {
  if (ok) { PASS++; console.log(`  ✓ ${name}`); }
  else { FAIL++; console.log(`  ✗ ${name}  ${detail}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const count = (s, re) => (String(s).match(re) || []).length;

/** 从源码抠一个顶格函数（不改变口径，避免护栏里再抄一份实现）。 */
function grabFn(src, name) {
  // 🔴 export.js 全文件是 CRLF（`\r\n}\r\n`）。只认 `\n}\n` 会一个函数都抠不出来，
  //    首跑就是这样：A 段直接跳过 8 项断言，却在汇总里记了 8 个失败（假红掩盖真问题）。
  //    ⇒ 两种行尾都吃，且抠不到就明说，别再静默跳过。
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n}\\r?\\n`).exec(src);
  return m ? m[0] : '';
}
function grabRoute(src, name) {
  const start = src.indexOf(`router.get('/export/${name}'`);
  if (start < 0) return '';
  const end = src.indexOf('\n});', start);
  return end > start ? src.slice(start, end) : '';
}

// ---------------------------------------------------------------------------
// 一、源码契约 + 反例
// ---------------------------------------------------------------------------
const WRITE_PATTERNS = [
  /\bdb\.run\s*\(/, /\bdb\.query\s*\(/, /INSERT\s+INTO/i, /UPDATE\s+\w+\s+SET/i,
  /DELETE\s+FROM/i, /unlinkSync/, /renameSync/, /writeFileSync/, /mkdirSync/,
  /rmSync/, /copyFileSync/, /appendFileSync/, /createWriteStream/,
];

// 🔴 只扫两个路由的函数体是不够的：把 db.run 挪进 _ckEnrichRow 这类 helper
//    就能从静态契约底下溜过去（真实反例注入时发现的缺口）。⇒ 路由 + 它调用的
//    helper 全扫；helper 抠不出来要显式报 helper-missing，不许静默跳过。
const ZERO_WRITE_HELPERS = [
  '_ckContext', '_ckEnrichRow', '_ckSortItems', '_collectCheckupReports',
  '_collectKeepsakeItems', '_ckChapterOf', '_ckGroupByChapter', '_ckSafePath',
  '_ckImageCandidates', '_ckBookTotalSize', '_ckPrepareSizes',
  '_ckPlanPageNumbers', '_ckPregnancyInfo', '_ckPlanBook', '_ckDrawSectionPage',
  '_ckDrawReportPage', '_ckDrawKeepsakeCover', '_buildCheckupBasePdf',
  '_mergeCheckupParts', '_ckZipName', '_ckPreflight', '_ckReadJsonArray',
  '_ckQueryAll', '_ckIsPdf', '_ckWeekFromDate',
];

function audit(src, fe, api) {
  const codes = [];
  const keepsake = grabRoute(src, 'checkup-keepsake-pdf');
  const zip = grabRoute(src, 'checkup-reports-zip');
  if (!keepsake) codes.push('no-keepsake-route');
  if (!zip) codes.push('no-zip-route');
  const bodies = [['keepsake', keepsake], ['zip', zip]];
  for (const h of ZERO_WRITE_HELPERS) {
    const body = grabFn(src, h);
    if (!body) { codes.push(`helper-missing:${h}`); continue; }
    bodies.push([`helper:${h}`, body]);
  }
  // 🔴 零写入：两个新路由 + 调用的 helper，函数体里都不许出现写库 / 动文件
  for (const [tag, body] of bodies) {
    for (const re of WRITE_PATTERNS) {
      if (re.test(body)) { codes.push(`write-in-${tag}:${re.source}`); break; }
    }
  }
  if (!/checkup-keepsake-pdf',\s*verifyAuth/.test(src)) codes.push('no-keepsake-auth');
  if (!/checkup-reports-zip',\s*verifyAuth/.test(src)) codes.push('no-zip-auth');
  if (!/SELECT \* FROM checkup_photo/.test(src)) codes.push('no-legacy-photos');
  if (!/_source === 'photo'/.test(src)) codes.push('no-photo-source');
  if (!/thumbnail_path/.test(src)) codes.push('no-thumb-candidate');
  if (!/file_size=0|file_size\) \|\| 0|reportFileSize/.test(src)) codes.push('no-size-fallback');
  if (!/pathGuard\.isAllowed/.test(src)) codes.push('no-pathguard');
  if (!/archive\.file\(it\._originPath, \{ name \}\)/.test(src)) codes.push('no-readonly-zip');
  if (!/清单\.txt/.test(src)) codes.push('no-manifest');
  if (count(src, /req\.query\.check === '1'/g) < 3) codes.push('no-preflight');
  if (!/over_limit/.test(src)) codes.push('no-limit-guard');
  // 🔴 两个接口的体积闸门必须是**两个不同的上限**：ZIP 是流式的，沿用 PDF 的
  //    300MB 会让「超限 → 建议下载原始文件 → 原始文件也超限」变成死胡同。
  if (!/const CK_MAX_ZIP_TOTAL =/.test(src)
    || count(src, /totalBytes > CK_MAX_ZIP_TOTAL/g) < 2) codes.push('no-zip-own-limit');
  if (!/overLimitHint/.test(fe)) codes.push('no-fe-over-limit-hint');
  if (!/filename\*=UTF-8/.test(src)) codes.push('no-rfc5987');
  // 旧资料汇编路由必须保留（老客户端兼容，也保证既有导出没被"完善"掉）
  if (!/router\.get\('\/export\/checkup-reports-pdf',\s*verifyAuth/.test(src)) codes.push('legacy-route-removed');
  if (!/checkupKeepsakePdfCheck/.test(api)) codes.push('no-fe-keepsake-api');
  if (!/checkupReportsZipCheck/.test(api)) codes.push('no-fe-zip-api');
  if (!/d\.over_limit/.test(fe)) codes.push('no-fe-limit-guard');
  // 🔴 ZIP 预检已经给出 readable：全部原文件都不在允许目录 / 已丢失时，后端返回的是
  //    code=1001 的 JSON，隐藏 <a> 直链会把它存成 .zip。前端必须在点直链前拦住。
  if (!/d\.readable === 0/.test(fe)) codes.push('no-fe-empty-guard');
  // 🔴 原始文件包必须与 PDF 共用「登记路径 → HEIC 兄弟 .jpg → thumbnail」候选链，
  //    否则老数据在纪念册里看得见，在「最后一道保险」里反而取不回。
  if (!/it\._originPath = /.test(src)) codes.push('no-origin-candidates');
  if (!/handleExportKeepsake/.test(fe) || !/handleExportOriginals/.test(fe)) codes.push('no-fe-buttons');
  return codes;
}

function testContracts() {
  console.log('\n=== B. 源码契约 + 反例 ===');
  const src = fs.readFileSync(EX, 'utf8');
  const fe = fs.readFileSync(FE, 'utf8');
  const api = fs.readFileSync(API, 'utf8');
  check('合规源码一个契约都不缺', audit(src, fe, api).length === 0, JSON.stringify(audit(src, fe, api)));

  const capOf = (n) => {
    const m = new RegExp(`const ${n} = ([^;]+);`).exec(src);
    if (!m) return 0;
    try { return Number(new Function(`return (${m[1]})`)()); } catch { return 0; }
  };
  const pdfCap = capOf('CK_MAX_TOTAL'), zipCap = capOf('CK_MAX_ZIP_TOTAL');
  check('原始文件包上限独立于纪念册且明显更宽（流式打包不驻留内存）',
    pdfCap > 0 && zipCap > pdfCap, `${pdfCap} vs ${zipCap}`);

  const cases = [
    ['摘掉老版产检照片表 ⇒ no-legacy-photos',
      s => s.replace(/SELECT \* FROM checkup_photo/g, 'SELECT * FROM checkup_report'), 'no-legacy-photos'],
    ['摘掉 archive.file 只读打包 ⇒ no-readonly-zip',
      s => s.replace(/archive\.file\(it\._originPath, \{ name \}\)/g, ''), 'no-readonly-zip'],
    ['删掉旧合集路由 ⇒ legacy-route-removed',
      s => s.replace(/router\.get\('\/export\/checkup-reports-pdf',\s*(?:verifyAuth|requireAdmin)/g,
        "router.get('/export/checkup-reports-pdf-REMOVED', verifyAuth"), 'legacy-route-removed'],
    ['删掉预检 ⇒ no-preflight',
      s => s.replace(/req\.query\.check === '1'/g, 'false'), 'no-preflight'],
    ['删掉体积闸门 ⇒ no-limit-guard',
      s => s.replace(/over_limit/g, 'never_over'), 'no-limit-guard'],
    ['往 helper _ckEnrichRow 里写库 ⇒ write-in-helper（不能绕过静态契约）',
      s => s.replace('function _ckEnrichRow(r, ctx, source) {',
        'function _ckEnrichRow(r, ctx, source) {\n  db.run("DELETE FROM checkup_photo");'),
      'write-in-helper:_ckEnrichRow'],
    ['重命名 helper _ckZipName ⇒ helper-missing（抠不到要 fail-closed）',
      s => s.replace('function _ckZipName(it, seq) {', 'function _ckZipNameRENAMED(it, seq) {'),
      'helper-missing:_ckZipName'],
    ['ZIP 上限改回纪念册 300MB ⇒ no-zip-own-limit（超限成死胡同）',
      s => s.replace(/totalBytes > CK_MAX_ZIP_TOTAL/g, 'totalBytes > CK_MAX_TOTAL'),
      'no-zip-own-limit'],
  ];
  for (const [name, mutate, expected] of cases) {
    const modified = mutate(src);
    const got = audit(modified, fe, api);
    // write-in-* 会带「:具体正则」后缀，判据用前缀匹配；其余是精确 code。
    check(`[反例] ${name}`,
      got.some(c => c === expected || c.startsWith(`${expected}:`)),
      JSON.stringify(got));
  }
  // 🔴 最关键的反例：往纪念册路由里塞一句写库，零写入契约必须立刻红。
  //    首跑用一段**写死 LF** 的整串做 replace，而 export.js 是 CRLF ⇒ 一个字都没匹配上，
  //    反例恒「没注入却当自己测过」。改为先抠出路由、再用正则锚点注入，行尾无关。
  const keepsake = grabRoute(src, 'checkup-keepsake-pdf');
  const anchor = /(const items = _collectKeepsakeItems\(\);)(\r?\n)(\s*)(const \{ totalBytes \} = _ckPreflight\(items\);)/;
  const poisoned = keepsake.replace(anchor, (_m, head, nl, indent, tail) =>
    `${head}${nl}${indent}db.run("DELETE FROM checkup_photo");${nl}${indent}${tail}`);
  const injected = poisoned !== keepsake ? src.replace(keepsake, poisoned) : src;
  check('[反例] 纪念册路由里写一句 DELETE ⇒ write-in-keepsake',
    injected !== src && audit(injected, fe, api).some(c => c.startsWith('write-in-keepsake')),
    JSON.stringify(audit(injected, fe, api)));
  // 反向自检：注入用的锚点必须真的存在，否则上面那条反例会退化成「永远测不到」
  check('[自检] 反例注入锚点在纪念册路由里确实命中', anchor.test(keepsake) && poisoned !== keepsake);
  check('[反例] 前端去掉 over_limit 拦截 ⇒ no-fe-limit-guard',
    audit(src, fe.replace(/d\.over_limit/g, 'false'), api).includes('no-fe-limit-guard'));
  check('[反例] 前端去掉分接口超限提示 ⇒ no-fe-over-limit-hint',
    audit(src, fe.replace(/overLimitHint/g, 'x'), api).includes('no-fe-over-limit-hint'));
  check('[反例] 前端去掉 readable=0 拦截 ⇒ no-fe-empty-guard',
    audit(src, fe.replace(/d\.readable === 0/g, 'false'), api).includes('no-fe-empty-guard'));
  // 🔴 自检锚点：replace 没命中会静默返回原文，反例就「测了个空气」（LESSONS L-035）。
  //    修复前源码里还没有 _originPath，这条自检会先红 —— 正是预期的 Red Check。
  const degradedZip = src.replace(/it\._originPath = /g, 'it._path = ');
  check('[自检] 候选链反例注入锚点确实命中', degradedZip !== src);
  check('[反例] ZIP 退回只认登记路径 ⇒ no-origin-candidates',
    degradedZip !== src && audit(degradedZip, fe, api).includes('no-origin-candidates'));
}

// ---------------------------------------------------------------------------
// 二、纯函数真跑
// ---------------------------------------------------------------------------
function testPureFunctions(src) {
  console.log('\n=== A. 章节 / ZIP 路径（从源码抠出来真跑） ===');
  const cm = /const CK_CHAPTERS = \[[\s\S]*?\r?\n\];/.exec(src);
  const names = ['_ckChapterOf', '_ckGroupByChapter', '_ckZipName'];
  const bodies = names.map(n => grabFn(src, n));
  const missing = names.filter((_, i) => !bodies[i]);
  // 🔴 抠不到就明说缺谁，绝不 `FAIL += 8` 蒙混 —— 首跑正是这样把 8 项没执行的
  //    断言伪装成「失败」，让人以为测过（见 LESSONS L-035）。
  check('三个纯函数与章节表都能从源码抠出', !!cm && !missing.length,
    JSON.stringify({ chapterTable: !!cm, missing }));
  if (!cm || missing.length) return;
  const f = new Function(cm[0] + '\n' + bodies.join('\n')
    + '\nreturn { CK_CHAPTERS, _ckChapterOf, _ckGroupByChapter, _ckZipName };')();

  check('孕周 → 章节：1/13/14/27/28/40 周各自归位',
    [1, 6, 13].every(w => f._ckChapterOf(w) === 'early')
    && [14, 20, 27].every(w => f._ckChapterOf(w) === 'mid')
    && [28, 40].every(w => f._ckChapterOf(w) === 'late'));
  check('缺失 / 越界 / 9999 孕周统一进「其他记录」，不会被丢',
    [null, undefined, 0, -1, 9999, NaN, 'abc'].every(w => f._ckChapterOf(w) === 'other'));

  const mk = (id, week, extra = {}) => ({
    id, _sortWeek: week, _sortDate: '', _sortCreated: '', _weekLabel: week <= 13 ? `第 ${week} 周` : '',
    filename: `${id}.jpg`, _isPdf: false, file_path: `/data/${id}.jpg`, _source: 'report', ...extra,
  });
  const items = [mk('a', 8), mk('b', 20), mk('c', 33), mk('d', 9999), mk('e', 8, { _source: 'photo', filename: '../../etc/passwd.jpg' })];
  const g = f._ckGroupByChapter(items);
  check('四个章节都有归属，条目一条不少',
    g.chapters.length === 4 && g.displayItems.filter(i => !i._isSection).length === items.length,
    JSON.stringify(g.chapters.map(c => [c.key, c.count])));
  check('章节顺序固定：早 → 中 → 晚 → 其他',
    g.chapters.map(c => c.key).join(',') === 'early,mid,late,other');
  check('展示序列 = 4 张扉页 + 5 条记录 + 1 张结语页',
    g.displayItems.length === items.length + 5
    && g.displayItems[0]._sectionKind === 'chapter'
    && g.displayItems[g.displayItems.length - 1]._sectionKind === 'epilogue');
  check('每章扉页带的条目数与实际一致',
    g.chapters.every(c => g.displayItems[c.startIndex]._sectionCount === c.count));
  check('空数据也只出结语页，不崩', f._ckGroupByChapter([]).displayItems.length === 1);

  const z = f._ckZipName(mk('x', 8, { filename: '../../etc/passwd.jpg' }), 7);
  check('ZIP 路径按「章节/孕周/序号」归档且不含 .. 或盘符',
    /^\d\d-[^/]+\/[^/]+\/007-/.test(z) && !z.includes('..') && !z.includes(':') && !z.includes('\\'), z);
  check('同名文件靠序号前缀不冲突',
    f._ckZipName(items[0], 1) !== f._ckZipName(items[0], 2));

  // 🔴 候选链必须在「登记的原路径已经不存在」时仍能给出 HEIC 兄弟 .jpg 与 thumbnail。
  //    这是旧数据最需要兜底的场景：一早退，纪念册出空白页、「最后一道保险」也取不回。
  const candBody = grabFn(src, '_ckImageCandidates');
  check('候选链函数能从源码抠出', !!candBody);
  if (candBody) {
    const existing = new Set(['/safe/legacy.jpg', '/safe/thumb.jpg']);
    const fakePath = { resolve: p => String(p), extname: () => '' };
    const fakeFs = { existsSync: p => existing.has(String(p)) };
    const fakeGuard = { isAllowed: p => String(p).startsWith('/safe/') };
    const fakeSafe = (r) => {
      const p = String((r && r.file_path) || '');
      return fakeGuard.isAllowed(p) && fakeFs.existsSync(p) ? p : '';
    };
    const runCand = (body, row) => {
      try {
        return new Function('path', 'fs', 'pathGuard', '_ckSafePath',
          body + '\nreturn _ckImageCandidates;')(fakePath, fakeFs, fakeGuard, fakeSafe)(row);
      } catch (e) { return `THREW:${e.message}`; }
    };
    const row = { file_path: '/safe/legacy.heic', thumbnail_path: '/safe/thumb.jpg' };
    const got = runCand(candBody, row);
    check('🔴 原路径已丢失时，候选链仍给出兄弟 .jpg 与 thumbnail',
      Array.isArray(got) && got.includes('/safe/legacy.jpg') && got.includes('/safe/thumb.jpg'),
      JSON.stringify(got));
    // 反例：显式退化成「原路径不在就早退」的实现，上面那条断言必须能被打红。
    const broken = 'function _ckImageCandidates(r) { return []; }';
    const gotBroken = runCand(broken, row);
    check('[自检] 反例实现与源码实现不同', broken !== candBody);
    check('[反例] 候选链早退 ⇒ 上一条断言确实会红',
      Array.isArray(gotBroken) && gotBroken.length === 0, JSON.stringify(gotBroken));
  }
}

// ---------------------------------------------------------------------------
// 三、离线建库：造一批「旧版本形态」的数据
// ---------------------------------------------------------------------------
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');

async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  for (const d of [REPORTS_A, REPORTS_B]) fs.mkdirSync(d, { recursive: true });
  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
  const { PDFDocument } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));
  const jpg = (name, dir, r, g, b) => {
    const W = 80, H = 60, rgba = Buffer.alloc(W * H * 4);
    for (let i = 0; i < rgba.length; i += 4) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; }
    const p = path.join(dir, name);
    fs.writeFileSync(p, jpegLib.encode({ data: rgba, width: W, height: H }, 80).data);
    return p;
  };
  const j1 = jpg('old-a.jpg', REPORTS_A, 120, 60, 180);
  const j2 = jpg('old-b.jpg', REPORTS_B, 30, 140, 90);       // 另一种落盘目录
  const broken = path.join(REPORTS_A, 'broken.jpg');
  fs.writeFileSync(broken, Buffer.from('not-a-real-jpeg'));
  // HEIC 老数据：库里指向 .heic，实际可显示的是同目录同名 .jpg
  const heic = path.join(REPORTS_A, 'legacy.heic');
  fs.writeFileSync(heic, Buffer.from('fake-heic-bytes'));
  const heicJpg = jpg('legacy.jpg', REPORTS_A, 200, 120, 60);
  // 🔴 旧数据最坏形态：登记的 .heic 已被清掉，磁盘上只剩同名转码 .jpg。
  //    PDF 与 ZIP 都得靠候选链把它找回来，否则「最后一道保险」反而漏掉这一类。
  const ghostHeic = path.join(REPORTS_A, 'only-transcoded.heic');
  const ghostJpg = jpg('only-transcoded.jpg', REPORTS_A, 210, 90, 40);
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]); pdf.addPage([595, 842]);
  const pdfPath = path.join(REPORTS_B, 'original.pdf');
  fs.writeFileSync(pdfPath, Buffer.from(await pdf.save()));
  const outside = path.join(os.tmpdir(), `pj-keepsake-outside-${process.pid}.jpg`);
  fs.writeFileSync(outside, PNG);

  Object.assign(process.env, ENV);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const pregId = db.generateId();
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date, baby_name, is_active, created_at, updated_at) VALUES (?, '2026-01-05', '2026-10-12', '小满', 1, datetime('now'), datetime('now'))", [pregId]);
  const customId = db.generateId();
  db.run("INSERT INTO custom_checkup (id, pregnancy_id, name, checkup_date, is_completed, created_at, updated_at) VALUES (?, ?, '自费 NT 复查', '2026-04-10', 1, datetime('now'), datetime('now'))", [customId, pregId]);
  db.run("INSERT INTO schedule_dates (pregnancy_id, schedule_id, checkup_date, updated_at) VALUES (?, 'cs_001', '2026-02-20', datetime('now'))", [pregId]);

  // checkup_report：老数据 file_size=0 / 两种目录 / 损坏图 / HEIC / PDF 原件 / 越界路径
  const reports = [
    ['cs_001', 'standard', '血常规.jpg', j1, 'jpg', 'image/jpeg', 0],
    ['cs_011', 'standard', 'B超.jpg', j2, 'jpg', 'image/jpeg', 0],
    [customId, 'custom', '复查报告.pdf', pdfPath, 'pdf', 'application/pdf', fs.statSync(pdfPath).size],
    ['cs_001', 'standard', '损坏图.jpg', broken, 'jpg', 'image/jpeg', 17],
    ['cs_002', 'standard', '老HEIC.heic', heic, 'heic', 'image/heic', 15],
    ['cs_003', 'standard', '仅剩转码.heic', ghostHeic, 'heic', 'image/heic', 0],
    ['cs_001', 'standard', '越界.jpg', outside, 'jpg', 'image/jpeg', PNG.length],
  ];
  for (const [cid, ctype, fname, fpath, ftype, mime, size] of reports) {
    db.run("INSERT INTO checkup_report (id, checkup_id, checkup_type, filename, file_path, file_type, mime_type, file_size, report_category, sub_item, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '其他', NULL, datetime('now'))",
      [db.generateId(), cid, ctype, fname, fpath, ftype, mime, size]);
  }
  // checkup_photo：老版产检照片表，列少一半、没有 filename / file_type / mime / size / checkup_type
  const photos = [
    ['cs_002', j1, j1],
    [customId, j2, j2],
    ['cs_020', heic, heicJpg],   // thumbnail_path 指向转码后的 jpg
  ];
  for (const [cid, fp, thumb] of photos) {
    db.run("INSERT INTO checkup_photo (id, checkup_id, file_path, thumbnail_path, note, created_at) VALUES (?, ?, ?, ?, '旧版产检照片', datetime('now'))",
      [db.generateId(), cid, fp, thumb]);
  }
  db.saveDb();
  // 快照有效性用「夹具里到底造了几个文件」来判，不写死 >=8（首跑造 6 个却被判红）。
  const walkCount = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .reduce((n, e) => n + (e.isDirectory() ? walkCount(path.join(dir, e.name)) : 1), 0);
  fs.writeFileSync(path.join(T, 'fixtures.json'), JSON.stringify({
    reportRows: reports.length, photoRows: photos.length, outside, j1, j2, pdfPath, heicJpg, ghostJpg,
    diskFileCount: walkCount(PHOTOS), pdfPages: 2,
  }));
  console.log(`建库完成：${reports.length} 条 report（含 file_size=0 / 两种目录 / HEIC / 损坏 / 越界）`
    + ` + ${photos.length} 条老版 checkup_photo`);
}

// ---------------------------------------------------------------------------
// 四、真后端 + 零写入快照
// ---------------------------------------------------------------------------
const SNAPSHOT_TABLES = [
  'pregnancy', 'custom_checkup', 'schedule_dates', 'checkup_report', 'checkup_photo',
];

async function dbSnapshot(SQL) {
  const d = new SQL.Database(fs.readFileSync(DB_PATH));
  const out = {};
  for (const t of SNAPSHOT_TABLES) {
    try {
      const r = d.exec(`SELECT * FROM ${t} ORDER BY 1`);
      out[t] = r.length ? r[0].values.map(v => JSON.stringify(v)) : [];
    } catch (e) { out[t] = ['ERROR:' + e.message]; }
  }
  d.close();
  return out;
}

function diskSnapshot(root) {
  const out = {};
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else { const b = fs.readFileSync(p); out[r] = `${sha256(b)}:${b.length}`; }
    }
  };
  if (fs.existsSync(root)) walk(root, '');
  return out;
}

function req(method, urlPath, timeoutMs = 25000, port = PORT) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: urlPath, method }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* 二进制 */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.setTimeout(timeoutMs, () => r.destroy(new Error(`请求超时 ${urlPath}`)));
    r.on('error', reject);
    r.end();
  });
}

/** 极简 ZIP central-directory 读取器（只读，零依赖）；校验内容字节必须等于磁盘原文件。 */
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

function runSetup() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, 'setup'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(out) : reject(new Error(`setup exit=${code}\n${out}`)));
  });
}

/**
 * 真后端证明「超限不再是死胡同」：给**数据库副本**里一行写入虚高的 file_size（400MB，
 * 磁盘文件仍是原来的小图），起第二个服务：
 *   纪念册预检 over_limit=true / 直链返回 1001 JSON；
 *   原始文件包预检 over_limit=false / 直链仍是真 ZIP。
 * 只读副本，绝不碰主夹具，也不影响上面那段零写入快照。
 */
async function runOverLimit() {
  console.log('\n=== D. 超限不是死胡同（真后端，独立 DB 副本） ===');
  const dbOver = path.join(T, 'overlimit.db');
  fs.copyFileSync(DB_PATH, dbOver);
  const SQL = await require(path.join(NODE_DIR, 'node_modules/sql.js'))();
  const d = new SQL.Database(fs.readFileSync(dbOver));
  d.run('UPDATE checkup_report SET file_size = 419430400 WHERE rowid = (SELECT rowid FROM checkup_report LIMIT 1)');
  fs.writeFileSync(dbOver, Buffer.from(d.export()));
  d.close();

  const port = PORT + 1;
  const env2 = {
    ...ENV, DATABASE_PATH: dbOver,
    FNOS_SOCKET_PATH: `${SOCK}.over`, PJ_TCP_PORT: String(port),
  };
  let bootLog = '';
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env: env2, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', x => { bootLog += x; });
  child.stderr.on('data', x => { bootLog += x; });
  try {
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) {
      try { ok = (await req('GET', '/api/health', 3000, port)).status === 200; } catch { /* wait */ }
      if (!ok) await sleep(300);
    }
    check('超限夹具服务启动', ok, bootLog.slice(-600));
    if (!ok) return;

    const pdfCheck = await req('GET', '/api/v1/export/checkup-keepsake-pdf?check=1', 25000, port);
    const zipCheck = await req('GET', '/api/v1/export/checkup-reports-zip?check=1', 25000, port);
    check('体积 > 300MB：纪念册预检 over_limit=true',
      !!(pdfCheck.json && pdfCheck.json.data && pdfCheck.json.data.over_limit === true),
      JSON.stringify(pdfCheck.json && pdfCheck.json.data));
    check('体积 > 300MB：原始文件包预检 over_limit=false（上限独立）',
      !!(zipCheck.json && zipCheck.json.data && zipCheck.json.data.over_limit === false),
      JSON.stringify(zipCheck.json && zipCheck.json.data));

    const pdfReal = await req('GET', '/api/v1/export/checkup-keepsake-pdf', 25000, port);
    const zipReal = await req('GET', '/api/v1/export/checkup-reports-zip', 25000, port);
    check('超限直链不会存成假 PDF：纪念册返回 1001 JSON',
      !!(pdfReal.json && pdfReal.json.code === 1001)
      && pdfReal.buf.slice(0, 5).toString('latin1') !== '%PDF-',
      `status=${pdfReal.status}`);
    check('🔴 同一份超限数据，原始文件包仍能真正下载（不是死胡同）',
      zipReal.status === 200 && zipReal.buf.slice(0, 2).toString('latin1') === 'PK',
      `status=${zipReal.status} len=${zipReal.buf.length}`);
  } finally {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    try { fs.rmSync(dbOver, { force: true }); } catch { /* best effort */ }
  }
}

/**
 * 真后端证明「一份文件都读不到时，直链返回的是 JSON 而不是 ZIP」：
 * 把 DB 副本里所有登记路径改成越界路径，起第三个服务。前端若不在 ?check=1
 * 拦住 readable=0，隐藏 <a> 就会把这个 JSON 存成 .zip —— 与超限是同一类事故。
 */
async function runEmptyReadable() {
  console.log('\n=== E. 一份文件都读不到时，直链不是 ZIP（真后端，独立 DB 副本） ===');
  const dbEmpty = path.join(T, 'empty-readable.db');
  fs.copyFileSync(DB_PATH, dbEmpty);
  const SQL = await require(path.join(NODE_DIR, 'node_modules/sql.js'))();
  const outside = path.join(os.tmpdir(), `pj-keepsake-empty-${process.pid}.jpg`);
  const d = new SQL.Database(fs.readFileSync(dbEmpty));
  d.run('UPDATE checkup_report SET file_path = ?', [outside]);
  d.run('UPDATE checkup_photo SET file_path = ?, thumbnail_path = ?', [outside, outside]);
  fs.writeFileSync(dbEmpty, Buffer.from(d.export()));
  d.close();

  const port = PORT + 2;
  const env2 = {
    ...ENV, DATABASE_PATH: dbEmpty,
    FNOS_SOCKET_PATH: `${SOCK}.empty`, PJ_TCP_PORT: String(port),
  };
  let bootLog = '';
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env: env2, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', x => { bootLog += x; });
  child.stderr.on('data', x => { bootLog += x; });
  try {
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) {
      try { ok = (await req('GET', '/api/health', 3000, port)).status === 200; } catch { /* wait */ }
      if (!ok) await sleep(300);
    }
    check('空可读夹具服务启动', ok, bootLog.slice(-600));
    if (!ok) return;

    const ck = await req('GET', '/api/v1/export/checkup-reports-zip?check=1', 25000, port);
    const data = ck.json && ck.json.data;
    check('预检如实回报 count>0 / readable=0 / over_limit=false',
      !!(data && data.count > 0 && data.readable === 0 && data.over_limit === false),
      JSON.stringify(data));
    const real = await req('GET', '/api/v1/export/checkup-reports-zip', 25000, port);
    check('🔴 直链返回的是 1001 JSON 而不是 ZIP（前端不拦就会存成假 .zip）',
      !!(real.json && real.json.code === 1001)
      && real.buf.slice(0, 2).toString('latin1') !== 'PK',
      `status=${real.status} head=${real.buf.slice(0, 40).toString('utf8')}`);
  } finally {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    try { fs.rmSync(dbEmpty, { force: true }); } catch { /* best effort */ }
  }
}

async function run(src) {
  console.log('\n=== C. 真后端 + 零数据改动 ===');
  const initSqlJs = require(path.join(NODE_DIR, 'node_modules/sql.js'));
  const SQL = await initSqlJs();
  const fx = JSON.parse(fs.readFileSync(path.join(T, 'fixtures.json'), 'utf8'));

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

  // ---- 零写入：导出前快照 ----
  const dbBefore = await dbSnapshot(SQL);
  const diskBefore = diskSnapshot(PHOTOS);
  check('快照本身有效：五张表都有行、磁盘文件数 == 夹具造出的文件数',
    SNAPSHOT_TABLES.every(t => dbBefore[t].length > 0)
    && Object.keys(diskBefore).length === fx.diskFileCount && fx.diskFileCount >= 6,
    JSON.stringify({ tables: SNAPSHOT_TABLES.map(t => [t, dbBefore[t].length]),
      files: Object.keys(diskBefore).length, expected: fx.diskFileCount }));

  // ---- 预检 ----
  const ck = await req('GET', '/api/v1/export/checkup-keepsake-pdf?check=1');
  const ckz = await req('GET', '/api/v1/export/checkup-reports-zip?check=1');
  const d = ck.json && ck.json.data, dz = ckz.json && ckz.json.data;
  check('纪念册预检：report 6 + photo 3 = 9 份',
    !!(d && d.count === fx.reportRows + fx.photoRows
      && d.report_count === fx.reportRows && d.photo_count === fx.photoRows),
    JSON.stringify(d));
  check('预检给出按孕周分好的章节', !!(d && Array.isArray(d.chapters) && d.chapters.length >= 2),
    JSON.stringify(d && d.chapters));
  check('ZIP 预检识别出越界文件（missing ≥ 1）',
    !!(dz && dz.missing >= 1 && dz.readable === dz.count - dz.missing), JSON.stringify(dz));
  check('预检不生成文件：体积字段来自 stat 兜底', !!(d && d.total_bytes > 0), JSON.stringify(d && d.total_bytes));

  // ---- 正式纪念册 ----
  const book = await req('GET', '/api/v1/export/checkup-keepsake-pdf');
  check('纪念册导出 200 且是 PDF',
    book.status === 200 && book.buf.slice(0, 5).toString('latin1') === '%PDF-',
    `status=${book.status} len=${book.buf.length}`);
  check('中文文件名走 RFC 5987',
    /filename\*=UTF-8''/.test(String(book.headers['content-disposition'] || '')),
    String(book.headers['content-disposition']));
  // 2026-12-25 真机乱码回归：纪念册与检查单合集共用 _buildCheckupBasePdf + findChineseFont，
  // 必须嵌随包 NotoSansSC；若退回 NAS 的 DroidSansFallbackFull，封面年份/页码全是方框。
  const bookFont = pdfFontInfo(book.buf);
  check('纪念册嵌入随包 NotoSansSC（不是缺 ASCII 的 DroidSansFallback）',
    bookFont.fonts.some(f => /NotoSansSC/.test(f)) && !bookFont.fonts.some(f => /DroidSansFallback/.test(f)),
    bookFont.fonts.join(','));
  check('纪念册文字映射含中文与 ASCII 数字',
    bookFont.unicodes.has(0x5b55) && bookFont.unicodes.has(0x671f)
    && bookFont.unicodes.has(0x7eaa) && bookFont.unicodes.has(0x5ff5)
    && [...bookFont.unicodes].some(cp => cp >= 0x30 && cp <= 0x39),
    `映射数=${bookFont.unicodes.size}`);
  const { PDFDocument, PDFName, PDFDict } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));
  const doc = await PDFDocument.load(book.buf);
  const nPages = doc.getPageCount();
  let dictPages = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && String(obj.get(PDFName.of('Type')) || '') === '/Page') dictPages++;
  }
  // 页序不是「四个章节永远各来一张扉页」：_ckGroupByChapter 会跳过空章节，
  // 免得纪念册里出现一页写着「本章收录 0 份记录」的空纸。⇒ 期望页数从预检动态算，
  // 而不是写死 17（首跑就是这个假设把正确的 16 页判红了）。
  const tocPer = Number((/const CK_TOC_PER_PAGE = (\d+)/.exec(src) || [])[1]) || 22;
  const chapters = Array.isArray(d.chapters) ? d.chapters.length : 0;
  const contentCount = fx.reportRows + fx.photoRows;
  const tocPages = Math.max(1, Math.ceil(contentCount / tocPer));
  // 封面 1 + 目录 tocPages + 非空章节扉页 + 条目（PDF 原件按真实页数展开）+ 结语 1
  const expectedPages = 1 + tocPages + chapters
    + (contentCount + fx.pdfPages - 1) + 1;
  check('章节扉页只给有内容的章节，条目一份不少',
    chapters > 0 && d.chapters.every(c => c.count > 0)
    && d.chapters.reduce((n, c) => n + c.count, 0) === contentCount,
    JSON.stringify(d.chapters));
  check(`页数 = 封面1+目录${tocPages}+扉页${chapters}+${contentCount}份(PDF ${fx.pdfPages}页)+结语1 = ${expectedPages}`,
    nPages === expectedPages, `实际 ${nPages}，期望 ${expectedPages}`);
  check('无「复制了却没挂载」的孤立页对象', dictPages === nPages, `${dictPages} vs ${nPages}`);
  check('PDF 元数据中文标题与章节统计可读回',
    (doc.getTitle() || '').includes('孕期纪念册')
    && new RegExp(`章节 ${chapters} 个`).test(doc.getSubject() || '')
    && new RegExp(`共 ${contentCount} 份`).test(doc.getSubject() || '')
    && new RegExp(`合计 ${expectedPages} 页`).test(doc.getSubject() || ''),
    `${doc.getTitle()} / ${doc.getSubject()}`);
  check('老版产检照片真的进了纪念册（元数据含照片 3 张）',
    /照片 3 张/.test(doc.getSubject() || ''), doc.getSubject());

  // ---- 正式 ZIP ----
  const zip = await req('GET', '/api/v1/export/checkup-reports-zip');
  check('原始文件包 200 且是 ZIP',
    zip.status === 200 && zip.buf.slice(0, 2).toString('latin1') === 'PK', `status=${zip.status}`);
  let entries = {};
  try { entries = readZip(zip.buf); } catch (e) {
    check('ZIP 可解析', false, e.message);
  }
  const names = Object.keys(entries);
  check('ZIP 条目数 = 可读文件 + 清单', names.length === (dz.readable + 1),
    `${names.length} vs ${dz.readable + 1}`);
  check('每个归档路径都没有 .. / 绝对路径 / 反斜杠',
    names.every(n => !n.startsWith('/') && !n.includes('..') && !n.includes('\\')), names.join(' | '));
  check('越界原文件没有被打包', !names.some(n => n.includes('outside')));
  const manifest = entries['清单.txt'] ? entries['清单.txt'].toString('utf8') : '';
  check('清单.txt 存在且列出章节与来源',
    !!entries['清单.txt'] && /孕早期|孕中期|孕晚期|其他记录/.test(manifest)
    && /checkup_photo/.test(manifest) && /checkup_report/.test(manifest),
    JSON.stringify({ names, head: manifest.slice(0, 220) }));
  const byHash = new Map(Object.entries(diskBefore).map(([k, v]) => [v.split(':')[0], k]));
  const zippedHashes = names.filter(n => n !== '清单.txt')
    .map(n => sha256(entries[n]));
  check('打包进 ZIP 的每个文件字节 == 磁盘原文件（sha256 一一对应）',
    zippedHashes.length > 0 && zippedHashes.every(h => byHash.has(h)),
    `打包 ${zippedHashes.length} 个，磁盘 ${byHash.size} 个`);
  const ghostHash = sha256(fs.readFileSync(fx.ghostJpg));
  check('🔴 登记 .heic 已丢失、只剩转码 .jpg 的老数据仍被原始文件包取回',
    zippedHashes.includes(ghostHash),
    `ZIP 里 ${zippedHashes.length} 个文件，转码副本 hash=${ghostHash.slice(0, 12)}`);
  check('清单如实标注打包的是转码副本，不冒充原文件',
    /转码副本/.test(manifest), JSON.stringify(manifest.slice(0, 400)));

  // ---- 旧合集仍可用（没被"完善"掉） ----
  const legacy = await req('GET', '/api/v1/export/checkup-reports-pdf');
  check('旧资料汇编路由仍可用（老客户端兼容）',
    legacy.status === 200 && legacy.buf.slice(0, 5).toString('latin1') === '%PDF-',
    `status=${legacy.status}`);

  // ---- 零写入：导出后快照 ----
  const dbAfter = await dbSnapshot(SQL);
  const diskAfter = diskSnapshot(PHOTOS);
  check('🔴 导出前后五张表逐行完全一致（没有写库）',
    JSON.stringify(dbBefore) === JSON.stringify(dbAfter),
    JSON.stringify(SNAPSHOT_TABLES.filter(t => JSON.stringify(dbBefore[t]) !== JSON.stringify(dbAfter[t]))));
  check('🔴 导出前后磁盘文件清单与 sha256 完全一致（没有改动/移动/删除原文件）',
    JSON.stringify(diskBefore) === JSON.stringify(diskAfter),
    JSON.stringify(Object.keys({ ...diskBefore, ...diskAfter })
      .filter(k => diskBefore[k] !== diskAfter[k])));
  check('越界原文件仍在原处、内容未变',
    fs.existsSync(fx.outside) && sha256(fs.readFileSync(fx.outside)) === sha256(PNG));

  const health = await req('GET', '/api/health');
  check('全部请求后服务仍存活', health.status === 200);
  cleanup();
  await runOverLimit();
  await runEmptyReadable();
}

(async () => {
  if (process.argv[2] === 'setup') {
    await setup();
    process.exit(0); // pj-harness-ok 建库子进程要杀掉 30s 落盘定时器
    return;
  }
  const src = fs.readFileSync(EX, 'utf8');
  testPureFunctions(src);
  testContracts();
  try {
    await runSetup();
    await run(src);
  } catch (e) {
    check('端到端夹具/服务可用', false, e.stack || e.message);
  }
  console.log(`\n=== 结果: ${PASS} 通过 / ${FAIL} 失败 ===`);
  process.exitCode = FAIL ? 1 : 0;
})().catch(e => { console.error('FATAL', e); process.exitCode = 3; });

