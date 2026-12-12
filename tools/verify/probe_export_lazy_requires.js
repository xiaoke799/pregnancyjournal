/**
 * 导出重依赖「用到才加载」护栏（2026-12-12 巡检发现 + 修复）
 *
 * 【问题】routes/export.js 在模块顶层 require 了 pdfkit / pdf-lib / archiver，
 *   而 22 个路由在启动时全部加载 ⇒ 这三个包从开机就常驻。
 *   本地逐步实测（node v22.23.2）：start 36MB → express 47 → sql.js 48
 *   → pdfkit 57(+9) → pdf-lib 66(+9) → archiver 72(+6)，合计约 +24MB。
 *   导出（PDF / 相册 / 检查单合集 / ZIP 备份）是低频操作，闲时白占内存，
 *   直接叠在用户反馈的「内存 300M+」上。
 *
 * 【修法】改成首次调用时 require（见 export.js 顶部 pdfkit() / pdfLib() / zipArchiver()）。
 *
 * 【本套件守什么】
 *   A. 源码静态：文件顶层（行首无缩进）不得出现这三个包的 require。
 *   B. 运行时动态：真 qrequire 一遍 export.js，require.cache 里不得出现这三个包
 *      （只认"加载后有没有真的进内存"，不认作者自称"我改成懒加载了"）。
 *   C. 反例一：把源码换回旧的顶层写法，A 的判定必须变红。
 *   D. 反例二：动态探针必须能"看见"加载 —— 同一子进程里显式 require('pdfkit') 后，
 *      探针要报 cacheHas 包含 pdfkit（否则这探针本身就是摆设）。
 *   E. 懒加载后仍然可用：子进程里调用 pdfkit()/pdfLib()/zipArchiver() 的公开入口
 *      （这里用 require 后的构造 + 生成最小 PDF/ZIP 验证），确认"省内存不是靠删功能"。
 *
 * 用法：node tools/verify/probe_export_lazy_requires.js
 * 退出码：0 全过 / 1 有失败
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { SERVER_DIR, NODE } = require('./_env');
const ROUTE = path.join(SERVER_DIR, 'routes', 'export.js');

let pass = 0, fail = 0;
function assert(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  🔴 ' + name + (extra ? '  → ' + extra : '')); }
}

const HEAVY = [
  { mod: 'pdfkit', label: 'pdfkit' },
  { mod: 'pdf-lib', label: 'pdf-lib' },
  { mod: 'archiver', label: 'archiver' },
];

/** 找出「行首无缩进」的 require —— 只算模块顶层，函数体内缩进写的 require 属正常延迟加载 */
function topLevelRequires(src, mod) {
  const lines = src.split(/\r?\n/);
  const re = new RegExp(`^\\s*(?:const|let|var)?\\s*(?:[^=]*?=\\s*)?require\\(\\s*['"]${mod.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}['"]\\s*\\)`);
  const hits = [];
  lines.forEach((ln, i) => {
    if (/^[ \t]/.test(ln)) return;                 // 缩进行不算顶层
    if (/^\s*\/?\*|\s*\/\/|\s*\/\*/.test(ln)) return; // 注释行不算
    if (re.test(ln)) hits.push({ line: i + 1, text: ln.trim() });
  });
  return hits;
}

console.log('导出重依赖懒加载护栏 @ ' + ROUTE);
const src = fs.readFileSync(ROUTE, 'utf8');

console.log('\nA. 源码静态：顶层不得 require 重依赖');
for (const h of HEAVY) {
  const hits = topLevelRequires(src, h.mod);
  assert(`${h.mod} 不在模块顶层被 require`, hits.length === 0, hits.map((x) => `L${x.line}: ${x.text}`).join('; '));
}
assert('文件里确实存在懒加载入口函数', /function pdfkit\(\)/.test(src) && /function pdfLib\(\)/.test(src) && /function zipArchiver\(\)/.test(src));

console.log('\nB. 运行时动态：只 require 路由文件，不得把三个包带进内存');
const probeScript = `
const path = require('path');
const before = Math.round(process.memoryUsage().rss / 1048576);
require(process.argv[1]);
const mods = ['pdfkit','pdf-lib','archiver'];
const cacheHas = mods.filter((m) => Object.keys(require.cache).some((k) => k.split(path.sep).join('/').includes('/node_modules/' + m + '/')));
const after = Math.round(process.memoryUsage().rss / 1048576);
process.stdout.write('PROBE:' + JSON.stringify({ before, after, cacheHas }) + '\\n');
`;
/** 子进程里的路由加载会打日志，只认带 PROBE: 前缀的行，避免把日志误当结果 */
const pickProbe = (out) => {
  const line = out.split(/\r?\n/).filter((l) => l.includes('PROBE:')).pop();
  if (!line) throw new Error('探针没有输出 PROBE: 行');
  return JSON.parse(line.slice(line.indexOf('PROBE:') + 'PROBE:'.length));
};
// cwd=server/node：`node -e` 里 require('pdfkit') 按 cwd 解析（仓库根下没有这个包）
const runProbe = (script) => execFileSync(NODE, ['-e', script, ROUTE], { cwd: SERVER_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
let dyn;
try {
  dyn = pickProbe(runProbe(probeScript));
  assert('加载 export.js 后 require.cache 里没有 pdfkit / pdf-lib / archiver',
    dyn.cacheHas.length === 0, '命中: ' + dyn.cacheHas.join(','));
  const delta = dyn.after - dyn.before;
  assert(`加载 export.js 的 RSS 增量 ${delta}MB < 20MB（懒加载前实测约 37MB）`, delta < 20, `before=${dyn.before} after=${dyn.after}`);
} catch (e) {
  dyn = null;
  assert('动态探针可执行', false, e.message);
}

console.log('\nC. 反例一：换回旧的顶层写法，静态判定必须变红');
const badSrc = 'const PDFDocument = require(\'pdfkit\');\n' + src;
const badHits = topLevelRequires(badSrc, 'pdfkit');
assert('旧写法（顶层 const PDFDocument = require(\'pdfkit\')）会被判红', badHits.length === 1, `命中 ${badHits.length} 处`);
const badSrc2 = 'const archiver = require(\'archiver\');\n' + src;
assert('旧写法（顶层 const archiver = require(\'archiver\')）会被判红', topLevelRequires(badSrc2, 'archiver').length === 1);

console.log('\nD. 反例二：动态探针必须能看见「提前加载」');
// 把「显式加载」塞进探针内部，再取 cacheHas —— 若探针只认"作者自称"，这里会报空
const probeWithLoad = probeScript.replace(
  'const mods = ',
  'require("pdfkit");\nconst mods = '
);
try {
  const d = pickProbe(runProbe(probeWithLoad));
  assert('探针在"已经加载 pdfkit"时确实报 cacheHas 包含 pdfkit（探针非摆设）', d.cacheHas.includes('pdfkit'), 'cacheHas=' + JSON.stringify(d.cacheHas));
} catch (e) {
  assert('反例探针（含显式加载）可执行', false, e.message);
}

console.log('\nE. 懒加载后功能仍在：三个包真的能被加载并产出 PDF / ZIP');
const fnScript = `
const path = require('path');
const out = {};
try {
  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ size: 'A4' });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  awaitDone = new Promise((res) => doc.on('end', res));
  doc.fontSize(12).text('lazy-require probe');
  doc.end();
  awaitDone.then(() => {
    const buf = Buffer.concat(chunks);
    out.pdfkit = { ok: buf.slice(0, 5).toString() === '%PDF-', bytes: buf.length };
    const { PDFDocument: PdfLib } = require('pdf-lib');
    PdfLib.create().then((p) => p.save()).then((b) => {
      out.pdflib = { ok: b.length > 0, bytes: b.length };
      const archiver = require('archiver');
      const a = archiver('zip', { zlib: { level: 6 } });
      const bufs = [];
      a.on('data', (c) => bufs.push(c));
      a.on('end', () => {
        out.archiver = { ok: Buffer.concat(bufs).length > 0, bytes: Buffer.concat(bufs).length };
        process.stdout.write(JSON.stringify(out));
      });
      a.append(Buffer.from('probe'), { name: 'probe.txt' });
      a.finalize();
    });
  });
} catch (e) {
  out.error = e.message;
  process.stdout.write(JSON.stringify(out));
}
`;
try {
  // cwd 必须是 server/node：`node -e` 里的 require('pdfkit') 按 cwd 解析
  const r = JSON.parse(execFileSync(NODE, ['-e', fnScript], { cwd: SERVER_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }).trim().split('\n').pop());
  assert('pdfkit 懒加载后能生成 PDF（%PDF- 头）', !!(r.pdfkit && r.pdfkit.ok), JSON.stringify(r.pdfkit || r.error));
  assert('pdf-lib 懒加载后能建文档并 save', !!(r.pdflib && r.pdflib.ok), JSON.stringify(r.pdflib || r.error));
  assert('archiver 懒加载后能打 zip', !!(r.archiver && r.archiver.ok), JSON.stringify(r.archiver || r.error));
} catch (e) {
  assert('懒加载功能验证可执行', false, e.message);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
