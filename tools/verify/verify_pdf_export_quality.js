#!/usr/bin/env node
/**
 * PDF 导出质量回归（2026-12-25 深入完善）
 *
 * 跑法：node tools/verify/verify_pdf_export_quality.js
 *
 * 这组不是重复 e2e：它锁住几个「页面看起来能出、但内容悄悄坏了」的边角：
 *   A. 富文本拍平：TipTap 局部加粗/斜体不能被拆成多行；段落/硬换行/列表号要保留；
 *      历史 HTML 去标签、去脚本样式、解码实体；按码点截断不劈开代理对。
 *   B. 字体安全：有字形检测时保留字体里真有的 ✓ ★ ♥，剥掉 emoji、ℳ、零宽/双向控制符；
 *      没有检测结果时退回静态 emoji 区间兜底。
 *   C. 固定版式 PDF 不被长文字顶出自动分页：
 *      · 相册照片备注 2000 字（photo.js 允许的长度）→ 仍恰好 封面 + 每图一页 + 尾页；
 *      · 相册封面书名/副标题超长 → 仍恰好 3 页；
 *      · 标题里 ✓ 保留、😊 / ℳ 不进 PDF；
 *      · 日记只写了 emoji 不再留下空白正文（见 e2e_export_mobile 的正文实际断言）。
 *   D. 检查单合集固定坐标页：超长自定义产检名 / 元信息 / 文件名 → 不自动加页，
 *      页数与规划一致（否则 _mergeCheckupParts 的页序校验会直接让整本导出失败）。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const ENV = require('./_env');
const { pdfFontInfo } = require('./_pdf_probe');

const ROOT = ENV.REPO;
const NODE_DIR = ENV.SERVER_DIR;
const T = path.join(os.tmpdir(), 'pj-pdf-quality-e2e');
const PHOTOS = path.join(T, 'photos');
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(path.join(PHOTOS, 'album'), { recursive: true });
fs.mkdirSync(path.join(PHOTOS, 'checkup', 'reports'), { recursive: true });

Object.assign(process.env, {
  APP_MODE: 'dev',
  STORAGE_DIR: T,
  DATA_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: PHOTOS,
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  LOG_DIR: path.join(T, 'logs'),
  LOG_LEVEL: 'ERROR',
});

const router = require(path.join(NODE_DIR, 'routes', 'export.js'));
const font = router._findChineseFont();
const { PDFDocument: PdfDoc } = ENV.serverRequire('pdf-lib');
const jpeg = ENV.serverRequire('jpeg-js');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}

function makeJpeg(file) {
  const W = 80, H = 60;
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 120; rgba[i + 1] = 70; rgba[i + 2] = 180; rgba[i + 3] = 255;
  }
  fs.writeFileSync(file, jpeg.encode({ data: rgba, width: W, height: H }, 80).data);
  return file;
}

(async () => {
  console.log('=== A. 富文本 / HTML 拍平 ===');
  const tiptap = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '今天' },
          { type: 'text', marks: [{ type: 'bold' }], text: '很开心' },
          { type: 'text', text: '。' },
        ],
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '小标题' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '第一行' }, { type: 'hardBreak' }, { type: 'text', text: '第二行' }] },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '苹果' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '香蕉' }] }] },
        ],
      },
      { type: 'image', attrs: { src: '/api/v1/daily-records/diary/x.jpg' } },
    ],
  });
  const flat = router._extractTextFromTiptap(tiptap);
  check('TipTap 局部加粗不拆行："今天"+"很开心"+"。" 连成一句',
    flat.startsWith('今天很开心。'), JSON.stringify(flat.slice(0, 30)));
  check('TipTap 段落/标题之间保留块级换行',
    flat.includes('今天很开心。\n小标题\n第一行\n第二行'), JSON.stringify(flat));
  check('TipTap 硬换行保留、项目符号不丢、图片节点不输出文字',
    flat.includes('• 苹果\n• 香蕉') && !flat.includes('x.jpg') && !flat.includes('• ' + '\n'), JSON.stringify(flat));

  const ordered = JSON.stringify({
    type: 'doc',
    content: [{ type: 'orderedList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '乙' }] }] },
    ] }],
  });
  check('TipTap 有序列表编号保留（1. / 2.）',
    router._extractTextFromTiptap(ordered) === '1. 甲\n2. 乙',
    JSON.stringify(router._extractTextFromTiptap(ordered)));

  const html = '<h3>标题</h3><p>正文第一行<br/>第二行 &amp; &nbsp; &lt;标签&gt;</p><script>alert(1)</script><style>.x{color:red}</style><p>结尾&hellip;</p>';
  const plain = router._htmlToPlainText(html);
  check('HTML：块级换行 + <br> + 实体解码 + 去脚本样式',
    plain === '标题\n正文第一行\n第二行 &   <标签>\n结尾…', JSON.stringify(plain));
  check('JSON.parse 失败的 HTML 字符串走纯文本，不原样印标签',
    router._extractTextFromTiptap('<h3>旧日记</h3><p></p>') === '旧日记',
    JSON.stringify(router._extractTextFromTiptap('<h3>旧日记</h3><p></p>')));
  check('字符串 JSON 里的 HTML 也能拍平',
    router._extractTextFromTiptap(JSON.stringify('<p>字符串日记</p>')) === '字符串日记');

  const astral = '𠀀𠀁𠀂';
  const clipped = router._pdfClipChars(astral, 2);
  check('按码点截断不劈开代理对', clipped === '𠀀𠀁' && Array.from(clipped).length === 2 && clipped.length === 4,
    JSON.stringify({ clipped, units: clipped.length }));

  console.log('\n=== B. 字体安全文本 ===');
  const mockDoc = {
    __pjFontHasGlyph: (cp) => [0x41, 0x2713, 0x2605, 0x2665, 0x4e2d, 0x6587].includes(cp),
  };
  const safe = router._pdfSafeText('A✓★♥😊ℳ\u200B\u202E\n中文', mockDoc);
  check('有字形检测：保留 ✓ ★ ♥ 与中文/换行，剥掉 emoji、ℳ、零宽、双向控制符',
    safe === 'A✓★♥\n中文', JSON.stringify(safe));
  check('无字形检测（兜底）：emoji 与符号区被剥掉，中文数字保留',
    router._pdfSafeText('A😊✓\u200B中文1', null) === 'A中文1',
    JSON.stringify(router._pdfSafeText('A😊✓\u200B中文1', null)));

  console.log('\n=== C. 相册固定版式不被长文字顶出自动分页 ===');
  check('找到随包中文字体', !!(font && /NotoSansSC-Regular\.otf$/.test(font.path)), JSON.stringify(font));
  const albumImg = makeJpeg(path.join(PHOTOS, 'album', 'a.jpg'));
  const photoRow = {
    gestational_week: 20, gestational_day: 2, photo_type: 'belly',
    created_at: '2026-09-01 10:00:00', file_path: albumImg, thumbnail_path: albumImg,
    note: '很长的照片说明文字😊 '.repeat(170) + '结尾',
  };
  const baseOpts = { title: '孕程纪念相册', subtitle: '共 1 张珍贵瞬间' };
  const albumNormal = await router._buildAlbumPdf([Object.assign({}, photoRow, { note: '今天状态不错' })], font, baseOpts);
  const nNormal = (await PdfDoc.load(albumNormal)).getPageCount();
  check('普通相册：封面 + 1 图 + 尾页 = 3 页', nNormal === 3, `实际 ${nNormal}`);

  const albumLongNote = await router._buildAlbumPdf([photoRow], font, baseOpts);
  const nLongNote = (await PdfDoc.load(albumLongNote)).getPageCount();
  check('2000+ 字照片备注不再自动加页（仍为 3 页）', nLongNote === 3, `实际 ${nLongNote}`);
  const longNoteInfo = pdfFontInfo(albumLongNote);
  check('长备注嵌入 NotoSansSC，emoji 不落入 PDF 字形映射',
    longNoteInfo.fonts.some((f) => /NotoSansSC/.test(f)) && !longNoteInfo.unicodes.has(0x1F60A),
    longNoteInfo.fonts.join(','));
  check('长备注前文正常保留（不是整段被吞）',
    [0x5f88, 0x957f, 0x7167, 0x7247].every((cp) => longNoteInfo.unicodes.has(cp)));

  const albumLongTitle = await router._buildAlbumPdf(
    [Object.assign({}, photoRow, { note: '备注', milestone_type: '超长标签'.repeat(120) })],
    font,
    { title: '超长书名标题'.repeat(200), subtitle: '副标题也超长'.repeat(200) }
  );
  const nLongTitle = (await PdfDoc.load(albumLongTitle)).getPageCount();
  check('超长封面书名/副标题/照片标题都被限高截断（仍为 3 页）', nLongTitle === 3, `实际 ${nLongTitle}`);

  const albumGlyph = await router._buildAlbumPdf(
    [Object.assign({}, photoRow, { note: '✓ 支持符号 ✓ ℳ 缺字 😊' })], font, baseOpts);
  const glyphInfo = pdfFontInfo(albumGlyph);
  check('PDF 实际产物：字体支持的 ✓ 保留，缺字的 ℳ / 😊 被剥掉',
    glyphInfo.unicodes.has(0x2713) && !glyphInfo.unicodes.has(0x2133) && !glyphInfo.unicodes.has(0x1F60A),
    `✓=${glyphInfo.unicodes.has(0x2713)} ℳ=${glyphInfo.unicodes.has(0x2133)} 😊=${glyphInfo.unicodes.has(0x1F60A)}`);

  console.log('\n=== D. 检查单合集固定坐标页不被长文字顶出自动分页 ===');
  const ckImg = makeJpeg(path.join(PHOTOS, 'checkup', 'reports', 'long.jpg'));
  const longName = '超长自定义产检项目名称'.repeat(350);
  const ckItem = {
    _isSection: false, _isPdf: false,
    filename: '很长的检查单文件名'.repeat(120) + '.jpg',
    _title: longName,
    _weekLabel: '第 16 周',
    _date: '2026-10-01',
    report_category: '超声检查',
    sub_item: '补充说明'.repeat(120),
    file_path: ckImg,
    thumbnail_path: ckImg,
  };
  const ckPlan = {
    style: 'collection',
    bookTitle: '超长合集书名'.repeat(200),
    coverPages: 1, tocPages: 1, totalPages: 3, basePageCount: 3,
    entries: [{ index: 0, kind: 'image', span: 1, placeholder: '', basePage: 2, label: 'P.3' }],
    chapters: [],
    stats: { total: 1, image: 1, reports: 1, photos: 0, pdfOriginals: 0, pdfPages: 0, degraded: 0, totalBytes: 0 },
    pregnancy: { text: '末次月经 2026-09-01 · 预产期 2027-06-08 · 当前孕 16 周 3 天 · 小名 宝宝' },
  };
  const ckBase = await router._buildCheckupBasePdf([ckItem], font, ckPlan);
  const ckDoc = await PdfDoc.load(ckBase.buf);
  check('超长检查单标题/元信息/文件名不会让 base.pdf 多出页（规划 3 页 = 实际 3 页）',
    ckDoc.getPageCount() === 3, `实际 ${ckDoc.getPageCount()}`);
  const ckInfo = pdfFontInfo(ckBase.buf);
  check('检查单 base.pdf 嵌入 NotoSansSC', ckInfo.fonts.some((f) => /NotoSansSC/.test(f)) && !ckInfo.fonts.some((f) => /Droid/.test(f)),
    ckInfo.fonts.join(','));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('测试异常:', e && e.stack || e);
  process.exitCode = 1;
});