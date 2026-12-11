// 用户反馈三件事（2026-12-11）—— 0.0.38 送审前修复的护栏
//
// 反馈原文（用户，2026-12-11）：
//   1) 产检记录里添加图片后，手机端查看时容易误删；上传后的图片名称没有对应改变。
//   2) 相册能否一次添加多张图片，并且打标签时可以自定义标签。
//   3) 日记里上传图片后占屏太大，能否缩小点。
//
// 这套守的不是"改过了"，而是**改完之后不许退回去**：
//   C 段：产检瓦片不得再挂删除按钮；删除只能走预览弹窗 + 二次确认；图片要显示文件名
//   N 段：落盘名必须可读（项目_日期_原名_随机），不再裸 uuid —— 库里的 filename 仍是原名
//   T 段：标签归一是纯函数，拆分/去重/截断/清洗逐条验；空串必须归一成 NULL
//   D 段：日记图片限宽限高且不裁切（contain）
//   X 段：反例 —— 每条判定都要当场证明它抓得住 bug（否则绿灯守不住任何东西）
const path = require('path');
const fs = require('fs');

const ENV = require('./_env');
const REPO = ENV.REPO;
const APP = path.join(REPO, 'app', 'server', 'node');
const FE = path.join(REPO, 'frontend', 'src');
const VIEWS = path.join(FE, 'views');

let PASS = 0;
let FAIL = 0;

function ok(cond, label, detail) {
  if (cond) { PASS += 1; console.log(`  ✅ ${label}`); }
  else { FAIL += 1; console.log(`  🔴 ${label}${detail ? '  → ' + detail : ''}`); }
}

const checkupSrc = fs.readFileSync(path.join(VIEWS, 'CheckupScheduleView.vue'), 'utf-8');
const albumSrc = fs.readFileSync(path.join(VIEWS, 'AlbumView.vue'), 'utf-8');
const diarySrc = fs.readFileSync(path.join(VIEWS, 'DiaryView.vue'), 'utf-8');
const photoSrc = fs.readFileSync(path.join(APP, 'routes', 'photo.js'), 'utf-8');
const checkupRouteSrc = fs.readFileSync(path.join(APP, 'routes', 'checkup.js'), 'utf-8');
const dbSrc = fs.readFileSync(path.join(APP, 'db.js'), 'utf-8');
const reportMeta = require(path.join(APP, 'services', 'report-meta.js'));
const photoTags = require(path.join(APP, 'services', 'photo-tags.js'));

/**
 * 缩略图块里是否还挂着内联删除。只看 `<div ... class="report-thumb…">…</div>` 这一段，
 * 因为预览弹窗里的删除按钮是**允许**的（那是唯一合法入口）。
 */
function thumbBlocksWithInlineDelete(src) {
  const bad = [];
  const re = /<div[^>]*class="report-thumb(?:-sm)?"[^>]*>/g;
  let m;
  while ((m = re.exec(src))) {
    // 取到这个瓦片起点后的一段（到下一个瓦片或 2000 字符为止，足够覆盖整块）
    const seg = src.slice(m.index, m.index + 2000);
    if (/report-del-sm|report-delete-btn|@click\.stop="deleteReport/.test(seg)) {
      bad.push(seg.slice(0, 90).replace(/\s+/g, ' ').trim());
    }
  }
  return bad;
}

console.log('【C】产检记录：误删 + 文件名');
const inlineDelete = thumbBlocksWithInlineDelete(checkupSrc);
ok(inlineDelete.length === 0, '瓦片内不再有内联删除按钮（手机误触就删的那颗）', inlineDelete.join(' | '));
ok(/function confirmDeletePreviewReport\(/.test(checkupSrc), '存在预览弹窗的删除确认函数');
ok(/@click="confirmDeletePreviewReport"/.test(checkupSrc), '预览弹窗 action 里真的绑了这个按钮');
ok(/dialog\.warning\(\{/.test(checkupSrc) && /positiveText: '删除'/.test(checkupSrc),
  '删除前弹确认框（dialog.warning + 明确「删除」正按钮）');
ok(/无法恢复/.test(checkupSrc), '确认文案说明「删除后无法恢复」，不让人以为还能撤回');
ok(/const dialog = useDialog\(\)/.test(checkupSrc), 'dialog 来自 useDialog（App.vue 已挂 n-dialog-provider）');
// 反例：把内联删除塞回去，上面那条判定必须变红
ok(thumbBlocksWithInlineDelete('<div class="report-thumb-sm" @click="openReport(r)"><button class="report-del-sm" @click.stop="deleteReport(r, item)"></button></div>').length === 1,
  '反例：瓦片里塞回删除按钮 → 判定抓得住');
ok(/class="report-name-xs"[\s\S]{0,40}\{\{ r\.filename \}\}/.test(checkupSrc) || /report-name-xs[\s\S]{0,10}>?\{\{ r\.filename/.test(checkupSrc),
  '子项缩略图下方显示文件名');
ok(/class="report-name"[^>]*>?[\s\S]{0,20}\{\{ r\.filename \}\}/.test(checkupSrc), '大瓦片下方也显示文件名');
ok(/:title="r\.filename"/.test(checkupSrc), '瓦片 title 带全名（窄屏截断后仍可长按看到完整名）');
ok(!/aria-label="删除"/.test(checkupSrc), '没有遗留的隐形删除入口');

console.log('');
console.log('【N】落盘名可读（NAS / 备份里认得出是哪张）');
const storedCalls = (checkupRouteSrc.match(/reportMeta\.buildStoredName\(/g) || []).length;
ok(storedCalls === 2, '本地上传 + NAS 导入两条路都用同一份 buildStoredName', `实际 ${storedCalls} 处`);
ok(!/const filename = uuidv4\(\) \+ ext;\s*\n\s*const reportDir = path\.join\(CHECKUP_BASE/.test(checkupRouteSrc),
  '检查单报告不再是裸 uuid 落盘');
ok(typeof reportMeta.buildStoredName === 'function', 'report-meta 导出了 buildStoredName');

const n1 = reportMeta.buildStoredName('IMG_2048.jpg', '大排畸（系统超声）', '.JPG');
ok(/\.jpg$/.test(n1), '扩展名保留并转小写', n1);
ok(/^大排畸（系统超声）_/.test(n1), '项目名在前（用户一眼知道属于哪项）', n1);
ok(/_\d{8}_IMG_2048_/.test(n1), '带日期与原文件名主体', n1);
ok(/_[0-9a-f]{8}\.jpg$/.test(n1), '8 位随机后缀保证同名不互相覆盖', n1);
ok(!/[\\/:*?"<>|]/.test(reportMeta.buildStoredName('a/b:c*?.png', '血常规/尿检', '.png')),
  '路径分隔符与 Windows 非法字符被清掉');
const n2 = reportMeta.buildStoredName('../../etc/passwd', '', '.pdf');
ok(!n2.includes('/') && n2.startsWith('报告_'), '空项目名回落到「报告」，路径片段不得进盘名', n2);
ok(reportMeta.buildStoredName('x'.repeat(200) + '.png', 'y'.repeat(40), '.png').length <= 90,
  '超长原名/项目名被截断，盘名长度有界');

console.log('');
console.log('【T】相册标签：拆分 / 去重 / 截断 / 清洗 / 存库口径');
ok(photoTags.normalizeTags('孕肚,胎心').join('|') === '孕肚|胎心', '英文逗号拆开');
ok(photoTags.normalizeTags('孕肚，胎心、四维；第一次').join('|') === '孕肚|胎心|四维|第一次', '中文逗号/顿号/分号都算分隔');
ok(photoTags.normalizeTags(['孕肚', ' B超 ']).join('|') === '孕肚|B超', '数组入参也走同一套清洗');
ok(photoTags.normalizeTags('B超,b超').length === 1, '大小写不敏感去重（保留第一次写法）', photoTags.normalizeTags('B超,b超').join('|'));
ok(photoTags.normalizeTags(Array.from({ length: 12 }, (_, i) => 't' + i)).length === 8, '最多 8 个');
ok(photoTags.normalizeTags('a'.repeat(30))[0].length === 16, '单个标签截到 16 字');
ok(photoTags.normalizeTags('孕肚\n胎心\t\r').join('|') === '孕肚|胎心', '换行/制表符当分隔且不留残渣');
ok(photoTags.normalizeTags('<script>x</script>').join('|') === 'scriptx|script',
  '尖括号被清掉、斜杠当分隔（标签会渲染进模板，不给注入机会）',
  photoTags.normalizeTags('<script>x</script>').join('|'));
ok(photoTags.normalizeTags('   ').length === 0, '全空白 → 空数组');
ok(photoTags.serializeTags('  ') === null, '空标签存 NULL（不是空串冒充有标签）');
ok(photoTags.serializeTags('孕肚, 胎心 ' ) === '孕肚,胎心', '存库口径 = 逗号连接文本');
// 反例：不做去重的朴素实现，必须被判红
const naive = (s) => String(s).split(',').map(x => x.trim()).filter(Boolean);
ok(naive('b超,B超').length === 2 && photoTags.normalizeTags('b超,B超').length === 1,
  '反例：朴素 split 会留下重复，归一实现不会');

ok(/require\('\.\.\/services\/photo-tags'\)/.test(photoSrc), 'photo 路由引入 photo-tags（口径唯一真源）');
ok(/const tagText = photoTags\.serializeTags\(tags\)/.test(photoSrc), 'POST /photos 归一后入库');
ok(/INSERT INTO pregnancy_photo \([\s\S]{0,220}tags[\s\S]{0,220}\)/i.test(photoSrc), 'INSERT 语句带上 tags 列');
ok(/req\.body\.tags !== undefined/.test(photoSrc) && /photoTags\.serializeTags\(req\.body\.tags\)/.test(photoSrc),
  'PUT /photos 支持改标签（空串=清空，与「没传=不改」区分）');
ok(/tags TEXT/.test(dbSrc), 'SCHEMA 里 pregnancy_photo 有 tags 列');
ok(/pregnancy_photo: \{\s*\n\s*\/\/[\s\S]{0,260}tags: null/.test(dbSrc) || /pregnancy_photo: \{[\s\S]{0,300}tags: null/.test(dbSrc),
  '老库升级走 migrateDb 的 ADD COLUMN（不靠"新库才建得到"）');

console.log('');
console.log('【A】相册：多选 + 自定义标签 UI');
ok(/<input[\s\S]{0,320}multiple/.test(albumSrc), '文件选择支持多选（multiple）');
ok(/uploadFiles\.value = files/.test(albumSrc) && /const files = Array\.from\(target\.files/.test(albumSrc),
  '多选的文件全部收下（不是只留第一个）');
ok(/for \(let i = 0; i < okFiles\.length; i \+= 1\)/.test(albumSrc), '逐张串行上传（一张失败不影响其余）');
ok(/failedReasons\.push\(/.test(albumSrc) && /有 \$\{failedFiles\.length\} 个没传上去/.test(albumSrc),
  '失败逐条记账并汇总提示（不静默吞掉）');
// 部分失败必须能原地重试（2026-12-11 二修）：失败的那几张留在 uploadFiles 里，
// 描述/标签/日期不清空 —— 否则用户要关框、重选、重填一遍
ok(/uploadFiles\.value = failedFiles/.test(albumSrc), '失败的文件留在待传列表（按钮可原地重试）');
ok(/if \(failedFiles\.length\) \{\s*\n\s*uploadFiles\.value = failedFiles/.test(albumSrc)
  && /uploadNote\.value = ''/.test(albumSrc), '只有全成功才清空描述/标签/日期');
const albumUploadBody = (() => {
  const at = albumSrc.indexOf('async function handleUploadSubmit');
  const end = albumSrc.indexOf('function humanizeUploadError', at);
  return at < 0 || end < 0 ? '' : albumSrc.slice(at, end);
})();
ok((albumUploadBody.match(/uploadFiles\.value = \[\]/g) || []).length === 1,
  '上传流程里「清空选择」只出现一次（全成功分支），不再无条件清空',
  `实际 ${(albumUploadBody.match(/uploadFiles\.value = \[\]/g) || []).length} 处`);
ok(/formData\.append\('tags', uploadTags\.value\)/.test(albumSrc), '上传时把标签发出去');
ok(/tags: editTags\.value/.test(albumSrc), '编辑时保存标签');
ok(/v-model:value="uploadTags"/.test(albumSrc) && /v-model:value="editTags"/.test(albumSrc),
  '两个对话框都有自定义标签输入框');
ok(/const quickTags = \[/.test(albumSrc) && /function toggleTagText\(/.test(albumSrc),
  '常用标签点选（仍可自己写，只是少打字）');
ok(/.allTags/.test(albumSrc) && /class="album-tags"/.test(albumSrc), '相册顶部按标签筛选');
ok(/tagList\(item\)/ .test(albumSrc) && /class="card-tags"/.test(albumSrc), '卡片上显示已打标签');
ok(/function tagList\(item: PhotoItem\)[\s\S]{0,200}split\(/ .test(albumSrc), '前端拆标签只拆不改写（不做同义词归并）');

console.log('');
console.log('【D】日记图片限尺寸（不裁切）');
const diaryEditorCss = (() => {
  const i = diarySrc.indexOf('.diary-editor :deep(.tiptap img.diary-image)');
  return i < 0 ? '' : diarySrc.slice(i, i + 600);
})();
const diaryPreviewCss = (() => {
  const i = diarySrc.indexOf('.diary-content-preview :deep(.diary-image)');
  return i < 0 ? '' : diarySrc.slice(i, i + 500);
})();
ok(/max-height: 200px/.test(diaryEditorCss), '编辑器内图片限高 200px（写日记时光标不被顶出屏幕）');
ok(/max-width: min\(100%, 300px\)/.test(diaryEditorCss), '编辑器内图片限宽 300px');
ok(/object-fit: contain/.test(diaryEditorCss), '用 contain（整张图都在，不裁边）');
ok(/max-height: 240px/.test(diaryPreviewCss), '列表预览里再收一档（240px）');
// 单图不得 cover；cover 只允许出现在宫格缩略里（那是缩略，点开看全图）
const coverOutsideGallery = /object-fit: cover/.test(
  (diaryEditorCss + diaryPreviewCss).replace(/\.diary-gallery img\)[\s\S]*?\}/g, '')
);
ok(!coverOutsideGallery, '非宫格的日记图片不得用 cover（会裁掉照片内容）');
// 反例：原来的「只限宽不限高」写法必须被判定抓出来
const legacy = '.diary-editor :deep(.tiptap img) { max-width: 100%; height: auto; border-radius: 6px; }';
ok(!/max-height/.test(legacy), '反例：只限宽的老样式确实缺 max-height（判定有意义）');

console.log('');
console.log('【D2】相邻图片成组 = 宫格缩略（2026-12-11 第二版）');
// 把 SFC 里的 groupConsecutiveImages 真函数抽出来跑（不是看写得像不像）
const groupFn = (() => {
  const at = diarySrc.indexOf('function groupConsecutiveImages');
  if (at < 0) return { error: 'DiaryView.vue 里找不到 groupConsecutiveImages' };
  const open = diarySrc.indexOf('{', at);
  let depth = 0;
  let end = -1;
  for (let i = open; i < diarySrc.length; i++) {
    if (diarySrc[i] === '{') depth++;
    else if (diarySrc[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) return { error: '括号没配对，抽不出来' };
  let body = diarySrc.slice(at, end).replace(/: string/g, '');
  // 函数体里引用了模块级常量 GALLERY_MIN_IMAGES（不是硬编码 2），所以连同它的定义一起抽，
  // 这样「最低张数」真被改成 1 或 3 时，下面的用例会当场红。
  const constMatch = /const GALLERY_MIN_IMAGES = (\d+)/.exec(diarySrc);
  if (!constMatch) return { error: '找不到 const GALLERY_MIN_IMAGES' };
  try { return { fn: new Function(constMatch[0] + ';return (' + body + ')')() }; }
  catch (e) { return { error: '编译失败：' + e.message }; }
})();
ok(!groupFn.error, '能从源码抽出真函数并编译', groupFn.error);
const G = groupFn.fn;
const IMG = (n) => `<img src="/api/v1/diary/image/${n}.jpg" alt="图${n}">`;

let g1 = '';
let g2 = '';
let g3 = '';
let g4 = '';
let g5 = '';
let g6 = '';
if (typeof G === 'function') {
  g1 = G('<p>' + IMG(1) + '</p><p>' + IMG(2) + '</p>');
  g2 = G('<p>' + IMG(1) + '</p>');
  g3 = G('<p>' + IMG(1) + '</p><p>这是两张图的说明文字</p><p>' + IMG(2) + '</p>');
  g4 = G('<p>' + IMG(1) + '</p><p>' + IMG(2) + '</p><p>' + IMG(3) + '</p>');
  g5 = G('<p>正文</p>');
  g6 = G('<p>' + IMG(1) + '</p>' + '<p>' + IMG(2) + '</p>');
}
ok(/class="diary-gallery"/.test(g1), '2 张相邻 → 成组进 .diary-gallery');
ok((g1.match(/diary-gallery-item/g) || []).length === 2, '组内两张都带 diary-gallery-item');
ok(!/class="diary-gallery"/.test(g2), '只有 1 张 → 不成组（单图要保持原尺寸）');
ok(!/class="diary-gallery"/.test(g3), '中间隔了文字 → 不成组（分段说明不能被合并）');
ok((g4.match(/<img\b/g) || []).length === 3 && /class="diary-gallery"/.test(g4), '3 张连续 → 一组 3 张（不丢图）');
ok(g5 === '<p>正文</p>', '没有图片的内容原样返回');
ok((g6.match(/class="diary-gallery"/g) || []).length === 1, '两组数据只生成一个容器（不重复包）');
ok(/loading="lazy"/.test(g1), '缩略图加 loading="lazy"（一条日记多图不拖慢列表）');
ok(/src="\/api\/v1\/diary\/image\/1\.jpg"/.test(g1), '组内保留原 src（点开看的就是原图）');
ok(/<div class="diary-gallery">[\s\S]*<\/div>$/.test(g1.trim()), '容器结构闭合正确');
ok(!/<p\b[^>]*>\s*<div class="diary-gallery"/i.test(g1), '网格容器不留在 <p> 里（否则浏览器拆段、列表多空行）');
// 反例：只做第一遍分组、不清 <p> 包裹 ⇒ 会产生 `<p><div …>`，上面那条必须能抓出来
const leaky = '<p>' + '<div class="diary-gallery"><img src="a.jpg"></div>' + '</p>';
ok(/<p\b[^>]*>\s*<div class="diary-gallery"/i.test(leaky), '反例：不清 <p> 包裹的写法确实会漏（判定有意义）');
// 反例：宽松成组（只要出现 2 张就合并）必须被 g3 抓出 —— 证明上面那条断言有区分度
const loose = (s) => (s.match(/<img\b/gi) || []).length >= 2 ? '<div class="diary-gallery"></div>' : s;
ok(/class="diary-gallery"/.test(loose(g3)), '反例：宽松成组会把「隔文字的 2 张」也并起来（判定有意义）');
ok(/onContentImageClick/.test(diarySrc) && /\.diary-content-preview/.test(diarySrc), '点图看大图：模板挂了点击处理');
ok(/max-width: 92vw/.test(diarySrc) && /max-height: 80vh/.test(diarySrc), '大图预览按 contain 装进视口（92vw/80vh）');
ok(/aspect-ratio: 1 \/ 1/.test(diarySrc) && /grid-template-columns: repeat\(auto-fill, minmax\(96px, 1fr\)\)/.test(diarySrc),
  '宫格是等比方格（auto-fill / 96px 最小格）');

console.log('');
console.log('【U】二修（2026-12-11 06:xx）：HEIC 展示名 + 产检多选 + 失败重试');

// —— U1. HEIC 转 JPEG 后的展示名必须回到用户原名（只换扩展名）
// 反馈①「上传后的图片名称没有对应改变」的第二种形态：HEIC 检查单在界面/下载里
// 显示的是盘名（项目_日期_原名_随机8位.jpg），跟用户上传的 IMG_1234.HEIC 对不上。
ok(typeof reportMeta.displayNameAfterConvert === 'function', 'report-meta 导出 displayNameAfterConvert');
ok(reportMeta.displayNameAfterConvert('IMG_1234.HEIC', '.jpg') === 'IMG_1234.jpg',
  'HEIC → jpg：原名主体保留，只换扩展名', reportMeta.displayNameAfterConvert('IMG_1234.HEIC', '.jpg'));
ok(reportMeta.displayNameAfterConvert('四维彩超.png', '.jpg') === '四维彩超.jpg', '中文原名不被破坏');
ok(!/_[0-9a-f]{8}\./.test(reportMeta.displayNameAfterConvert('IMG_1234.HEIC', '.jpg')),
  '展示名里不得带 8 位随机后缀（那是盘名，不是给人看的名字）',
  reportMeta.displayNameAfterConvert('IMG_1234.HEIC', '.jpg'));
// 反例：把盘名当展示名 —— 上面那条正则必须抓得住
const diskNameSample = reportMeta.buildStoredName('IMG_1234.HEIC', '大排畸', '.jpg');
ok(/_[0-9a-f]{8}\./.test(diskNameSample), '反例：盘名确实带随机后缀（判定有区分度）', diskNameSample);
const convCalls = (checkupRouteSrc.match(/reportMeta\.displayNameAfterConvert\(/g) || []).length;
ok(convCalls === 2, '本地上传 + NAS 导入两条 HEIC 路径都用同一口径', `实际 ${convCalls} 处`);
ok(!/reportName = path\.basename\(reportPath\)/.test(checkupRouteSrc),
  '不再拿盘名当展示名（HEIC 分支原先就是这样）');

// —— U2. 产检报告上传：支持一次多选、逐张串行、有在途反馈
ok((checkupSrc.match(/accept="image\/\*,\s*\.pdf" multiple/g) || []).length === 2,
  '两个上传入口（子项上传 / 本地上传）都支持多选',
  `实际 ${(checkupSrc.match(/accept="image\/\*,\s*\.pdf" multiple/g) || []).length} 处`);
ok(!/files\?\.\[0\]/.test(checkupSrc), '不再只取第一个文件（手机选 3 张只进 1 张的根因）');
ok((checkupSrc.match(/Array\.from\(target\.files/g) || []).length === 2, '两个入口都收全 selected files');
ok(/async function uploadReportsSerial\(/.test(checkupSrc), '唯一串行上传实现（两条入口共用，口径不漂）');
ok(/for \(let i = 0; i < files\.length; i \+= 1\)/.test(checkupSrc), '逐张串行，一张失败不拦其余');
ok(/uploadProgressLabel\.value\[key\] = `\$\{i \+ 1\}\/\$\{files\.length\}`/.test(checkupSrc),
  '进度写成「第 2/3 个」（用户知道在传、还剩几张）');
ok(/uploadBtnText\(item/.test(checkupSrc) && /上传中/.test(checkupSrc), '按钮原地显示上传中状态');
ok(/有 \$\{failed\.length\} 份没传上去/.test(checkupSrc) && /files\[i\]\.name/.test(checkupSrc),
  '失败逐条列文件名与原因（不用一句"上传失败"糊过去）');
ok(/target\.value = ''.*?\n\s*await uploadReportsSerial/.test(checkupSrc.replace(/\r/g, '')),
  '选完立刻清空 input（同一批再选一次也能触发 change）');
// 反例：只取 files[0] 的老写法必须被判出
const legacyUploadHandler = 'const target = e.target as HTMLInputElement; const file = target.files?.[0]; if (!file) return';
ok(/files\?\.\[0\]/.test(legacyUploadHandler), '反例：老写法确实会被「只取 files[0]」判定抓到');

// —— U3. 相册多选上传的部分失败可原地重试（A 段已逐条断言，这里只锁提示文案）
ok(/再点一次「上传」只重试它们/.test(albumSrc), '失败提示明确告诉用户「再点一次上传只重试这几个」');
ok(/@after-leave="resetUploadForm"/.test(albumSrc) && /function resetUploadForm\(/.test(albumSrc),
  '关掉上传框（取消/点遮罩）时清空选择，避免下次「已选 3 个」的残留被重传');

console.log('');
console.log('【V】日记页体检（2026-12-11）：孕周口径 / 标题排版 / 仅图片日记 / 分页 / 删除确认');

// —— V1. 孕周必须按「日记那天」算，不能按今天
// 真机截图：9 月 26 日的日记显示「孕10周」，而 LMP 9/1 时那天是孕3周 ——
// getWeekInfo 把日记日期当成了 LMP。行为级验证在 probe_boundary_conditions C2，这里锁接线。
const weekBlock = diarySrc.slice(diarySrc.indexOf('function getWeekInfo'), diarySrc.indexOf('function getWeekTooltip'));
ok(/gestationalAgeOn\(lmp/.test(weekBlock), '日记卡片孕周 = gestationalAgeOn(LMP, 日记日期)');
ok(!/calculateGestationalAge\(dateStr\)/.test(diarySrc), '全文件不再有「把日记日期当 LMP」的调用');
ok(/孕前/.test(weekBlock), '早于 LMP 的日期显示「孕前」（不是孕0周）');

// —— V2. 标题独立成行（旧写法四块挤一行 space-between，手机上被切成「4热t」）
ok(/class="diary-date-row"/.test(diarySrc) && /class="diary-title"/.test(diarySrc), '日期行与标题分成两行');
ok(!/diary-title-inline/.test(diarySrc), '旧的「标题塞进日期行 + 200px 截断」写法已删除');
const headerCss = diarySrc.slice(diarySrc.indexOf('.diary-date-header'), diarySrc.indexOf('.diary-date-row'));
ok(/flex-direction: column/.test(headerCss), '.diary-date-header 改成纵向布局');
ok(/-webkit-line-clamp: 2/.test(diarySrc), '长标题最多两行，不撑破卡片');
ok(/white-space: nowrap/.test(diarySrc.slice(diarySrc.indexOf('.week-text'), diarySrc.indexOf('.diary-title'))),
  '「孕X周」不换行（被挤成两行会看着像两个标签）');

// —— V3. 只有图片、没有文字也能保存（旧逻辑只认 getText()）
const bodyFn = (() => {
  const at = diarySrc.indexOf('function diaryHasBody');
  if (at < 0) return { error: '找不到 diaryHasBody' };
  const open = diarySrc.indexOf('{', at);
  let depth = 0;
  let end = -1;
  for (let i = open; i < diarySrc.length; i++) {
    if (diarySrc[i] === '{') depth++;
    else if (diarySrc[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const head = diarySrc.slice(at, open);
  const params = head.slice(head.indexOf('(') + 1, head.lastIndexOf(')')).replace(/:\s*[^,)]+/g, '');
  try { return { fn: new Function(`return function(${params}) ${diarySrc.slice(open, end)}`)() }; }
  catch (e) { return { error: '编译失败：' + e.message }; }
})();
ok(!bodyFn.error, '能从源码抽出 diaryHasBody 并编译', bodyFn.error);
if (typeof bodyFn.fn === 'function') {
  ok(bodyFn.fn('<p><img src="/api/v1/daily-records/diary/a.jpg"></p>', '') === true,
    '只插图片、不写字 → 允许保存（贴 B 超图不写字是常见用法）');
  ok(bodyFn.fn('', '') === false, '空白内容 → 拒绝保存');
  ok(bodyFn.fn('<p>今天很困</p>', '今天很困') === true, '有文字 → 允许保存');
  // 反例：旧判据（只看 getText）会把纯图片日记判成空 —— 上面第一条必须能区分
  const legacyGuard = (html, text) => !!String(text || '').trim();
  ok(legacyGuard('<p><img src="a.jpg"></p>', '') === false, '反例：只认文字的旧判据确实拦掉纯图片日记');
}
ok(!/message\.warning\('请输入日记内容'\)/.test(diarySrc), '旧的「请输入日记内容」拦法已消失');

// —— V4. 分页：不再固定 page_size=100（第 101 篇起此前静默不存在）
ok(!/page_size: 100/.test(diarySrc), '不再固定 page_size=100');
ok(/const PAGE_SIZE = 20/.test(diarySrc), '每页 20 条');
ok(/async function loadMore\(/.test(diarySrc) && /加载更多/.test(diarySrc), '有「加载更多」入口');
ok(/已显示 \{\{ diaries\.length \}\} \/ \{\{ total \}\} 篇/.test(diarySrc), '按钮上写清「已显示 N / 共 M 篇」');
ok(/if \(!items\.length\) total\.value = diaries\.value\.length/.test(diarySrc),
  '这一页空了就以实际条数为准（按钮不会永远点得下去）');
ok(/const seen = new Set\(diaries\.value\.map/.test(diarySrc), '追加时按 id 去重（重试/并发不会出现两条一样的）');

// —— V5. 删除确认走应用内对话框（手机 WebView 里原生 confirm 会被吞）
ok(/useDialog\(\)/.test(diarySrc) && /dialog\.warning\(/.test(diarySrc), '删除确认用 useDialog（应用内）');
ok(!/(^|[^.\w])confirm\(/.test(diarySrc), '不再用原生 confirm');
ok(/positiveButtonProps: \{ type: 'error' \}/.test(diarySrc), '破坏性操作给红色主按钮');
ok(/onPositiveClick: \(\) => \{ void doDeleteDiary/.test(diarySrc), '只有确认框的「删除」才发 DELETE');
ok(/if \(deleting\.value\) return/.test(diarySrc), '重复点确认只删一次');

// —— V6. 点卡片是「看」，不是「改」；搜索与心情筛选在服务端过滤（2026-12-11 二修）
const viewBlock = diarySrc.slice(diarySrc.indexOf('function viewDiary'), diarySrc.indexOf('function editFromPreview'));
ok(/showPreview\.value = true/.test(viewBlock), '点卡片打开只读预览');
ok(!/editDiary\(/.test(viewBlock), '点卡片不再直接进编辑器（手机上滑列表误触会改坏正文）');
ok(/content_truncated/.test(viewBlock) && /diaryApi\.get\(diary\.id\)/.test(viewBlock),
  '预览遇到 20000 字截断会按 id 取全文（否则预览也是半篇）');
ok(/function editFromPreview/.test(diarySrc) && /editDiary\(d\)/.test(diarySrc), '「编辑」是单独入口，先关预览再进编辑器');
ok(/v-model:show="showPreview"/.test(diarySrc) && /preview-diary-content/.test(diarySrc), '预览弹窗与正文容器都在');
const delBlock = diarySrc.slice(diarySrc.indexOf('async function doDeleteDiary'), diarySrc.indexOf('async function doDeleteDiary') + 900);
ok(/showPreview\.value = false/.test(delBlock), '从预览里删除后关掉预览（不留一篇已不存在的日记）');

ok(/const keyword = ref\(''\)/.test(diarySrc) && /const moodFilter = ref<string \| null>\(null\)/.test(diarySrc),
  '有关键词 / 心情筛选状态');
ok(/params\.keyword = kw/.test(diarySrc) && /params\.mood = moodFilter\.value/.test(diarySrc),
  '筛选参数真的传给后端（只筛已加载的 20 条会漏）');
ok(/setTimeout\(\(\) => \{ void loadDiaries\(\) \}, 300\)/.test(diarySrc), '输入防抖 300ms（不每敲一个字打一次 NAS）');
ok(/hasActiveFilter/.test(diarySrc) && /清除筛选/.test(diarySrc), '无结果时给「清除筛选」，不是只显示空页');
ok(/refreshing/.test(diarySrc) && /is-refreshing/.test(diarySrc), '筛选刷新是原地变淡，不整页闪「加载日记中」');
ok(/keyword\.value = ''[\s\S]{0,160}moodFilter\.value = null[\s\S]{0,80}await loadDiaries\(\)/.test(diarySrc),
  '保存后清掉筛选（否则新日记被当前关键词筛掉，看起来像没保存）');
ok(/class="mood-filter"/.test(diarySrc) && /v-for="m in moodOptions"/.test(diarySrc),
  '心情芯片来自共享 MOOD_OPTIONS（不在本页另抄一份映射）');
ok(!/moodFilter === m\.value/.test(diarySrc), '芯片比较用 String(m.value)（number 与 string 直接比恒 false 的坑）');
// 反例：只在前端 sort/filter 已加载数据 —— 必须能被「参数传给后端」这条判出
const legacyClientFilter = 'const filtered = diaries.value.filter(d => d.content.includes(keyword.value))';
ok(!/params\.keyword/.test(legacyClientFilter), '反例：纯前端过滤不会带 keyword 参数，判定有区分度');

// —— V7. 写日记的「别把东西弄丢」：上传中不许保存、误触关闭先确认、请求乱序不覆盖（2026-12-11 三修）
const saveBlock = diarySrc.slice(diarySrc.indexOf('async function saveDiary'), diarySrc.indexOf('function deleteDiary'));
ok(/imageUploading/.test(diarySrc) && /if \(imageUploading\.value\)[\s\S]{0,120}return/.test(saveBlock),
  '图片上传中禁止保存（此时图还没进正文，保存等于把这张图丢掉）');
ok(/imageUploading\.value = true/.test(diarySrc) && /imageUploading\.value = false/.test(diarySrc),
  '上传标志有置位也有复位（只置不清会让保存按钮永久禁用）');
ok(/:disabled="imageUploading"/.test(diarySrc), '保存按钮在上传中禁用，不靠用户自己等');
ok(/content: html/.test(saveBlock) && !/content: diaryForm\.value\.note/.test(saveBlock),
  '保存取编辑器当前 HTML（setContent 不触发 onUpdate 时 note 可能是旧的）');
ok(/loadingMsg\.destroy\(\)/.test(diarySrc) && !/finally \{[\s\S]{0,80}message\.destroyAll\(\)/.test(diarySrc),
  '上传的 loading 走自己的句柄关闭（destroyAll 会把「图片已插入」一起灭掉）');

ok(/:mask-closable="false"/.test(diarySrc) && /@update:show="onDiaryModalShow"/.test(diarySrc),
  '写日记弹窗点遮罩不关（手机上滑一下就丢草稿）');
ok(/function closeDiaryModal/.test(diarySrc) && /positiveText: '放弃'/.test(diarySrc),
  '关闭前若有未保存内容先弹确认（不是直接丢）');
ok(/function hasUnsavedDraft/.test(diarySrc) && /initialHtml/.test(diarySrc) && /initialTitle/.test(diarySrc),
  '未保存判定基于打开时的快照（不漏标题、不把 <p></p> 当内容）');
ok(/closeDiaryModal\(true\)/.test(saveBlock), '保存成功后走强制关闭（自己的成功不能触发「放弃」确认）');
ok(!/v-model:show="showDiaryModal"/.test(diarySrc), '反例：仍用 v-model 时 X/遮罩绕过确认（这版必须改成受控 show）');

ok(/let listSeq = 0/.test(diarySrc) && /if \(seq !== listSeq\) return/.test(diarySrc),
  '列表请求带序号：先发后到的旧结果不会盖掉新筛选结果');
ok(/let previewSeq = 0/.test(diarySrc) && /seq !== previewSeq \|\| !showPreview\.value/.test(diarySrc),
  '预览请求带序号：连点两篇不会把上一篇全文盖到当前这篇');
ok(/previewSeq\+\+[\s\S]{0,120}showPreview\.value = false/.test(diarySrc),
  '从预览进编辑/删除时作废在途的全文请求');
ok(/:maxlength="MAX_TITLE_LEN"/.test(diarySrc) && /MAX_TITLE_LEN = 80/.test(diarySrc),
  '标题输入限 80 字（与服务端上限对齐，不静默截断）');

console.log('');
// ---- 2026-12-11 P3-4：心情文案只有一处真源 ----
// 首页曾自己抄了一份 `['', '很差', '不好', '一般', '不错', '很好']`，与 utils/format 的
// MOOD_OPTIONS 同义重复。只改一处就会出现「同一格数据两种说法」，所以钉死它必须走共享函数。
{
  const dashSrc = fs.readFileSync(path.join(VIEWS, 'DashboardView.vue'), 'utf-8');
  ok(/getMoodLabel as moodLabelOf/.test(dashSrc) && /moodLabelOf\(mood\)/.test(dashSrc),
    '首页心情文案取自 utils/format（getMoodLabel 唯一真源）');
  ok(!/\['', '很差', '不好', '一般', '不错', '很好'\]/.test(dashSrc),
    '反例：首页不再私藏一份心情文案数组');
}
console.log(`==== 结果：${PASS} 通过 / ${FAIL} 失败 ====`);
process.exit(FAIL === 0 ? 0 : 1);
