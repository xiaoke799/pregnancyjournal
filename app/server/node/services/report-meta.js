/**
 * 检查单附件元数据的**唯一真源**。
 *
 * 为什么抽这一层（2026-11-27）：
 *   · 前端模板用 `file_type === 'image'` 判缩略图，但库里写的是扩展名（jpg/png/pdf）
 *     ⇒ 条件恒为假，所有图片检查单都不出缩略图；
 *   · 下载接口把库里的 `mime_type` 直接当 Content-Type 发，而该列可被
 *     import/restore 投毒 ⇒ inline 文档可能变成 text/html；
 *   · 检查单合集导出里另有一份 `_ckIsPdf` 三选一判定，两份口径迟早会漂。
 *   现在只认这一处：从「文件名 / 磁盘路径 / file_type / mime_type」四个信号
 *   定出 kind，并给出**收敛到白名单**的 MIME。
 *
 * ⚠️ 有意**不改数据库写入口径**：file_type 仍然是扩展名（jpg/pdf…）。
 *   多个迁移护栏直接查表断言 `file_type === 'jpg'`，写时归一会把它们全打红；
 *   归一放在读接口，老数据、备份/恢复（整表读写）也都不受影响。
 *   因此接口同时**新增** is_pdf / is_image / kind 三个字段，不覆盖 file_type。
 */
const fs = require('fs');
const path = require('path');
const { MIME_BY_EXT } = require('./media-types');
const pathGuard = require('./path-guard');

const IMAGE_EXTS = new Set([
  '.jpg', '.jpeg', '.jpe', '.jfif', '.png', '.webp', '.gif', '.bmp',
  '.heic', '.heif', '.avif', '.tif', '.tiff',
]);

/** 允许 inline 展示的 MIME —— 其它一律 attachment + octet-stream。 */
const INLINE_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp',
  'image/heic', 'image/heif', 'image/avif', 'application/pdf',
]);

/**
 * 判定一份检查单到底是什么。纯函数、无 I/O，便于护栏直接注入真跑。
 * @returns {{kind:'pdf'|'image'|'other', isPdf:boolean, isImage:boolean, mime:string, ext:string, filename:string}}
 */
function classifyReport(row) {
  const r = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
  const filename = String(r.filename || '');
  const filePath = String(r.file_path || '');
  const ext = (path.extname(filename) || path.extname(filePath) || '').toLowerCase();
  // 老数据 / 导入数据里的 file_type 可能带前导点（".jpg"），统一成不带点的扩展名再判定
  const fileType = String(r.file_type || '').toLowerCase().trim().replace(/^\.+/, '');
  const declared = String(r.mime_type || '').toLowerCase().trim();

  // 四个信号任一命中即可：老数据可能只填了其中一个（历史上 file_type 是扩展名，
  // 也有导入数据只带 mime_type），所以不能改成「只看 filename」。
  const isPdf = ext === '.pdf' || fileType === 'pdf'
    || declared === 'application/pdf' || /\.pdf$/i.test(filePath);
  const isImage = !isPdf && (IMAGE_EXTS.has(ext) || IMAGE_EXTS.has('.' + fileType)
    || fileType === 'image' || declared.startsWith('image/'));
  const kind = isPdf ? 'pdf' : isImage ? 'image' : 'other';

  // Content-Type 绝不直接信任 declared：它来自上传时的客户端声明，也可能来自恢复包。
  let mime = 'application/octet-stream';
  if (kind === 'pdf') mime = 'application/pdf';
  else if (kind === 'image') {
    const byExt = MIME_BY_EXT[ext];
    if (byExt && INLINE_MIMES.has(byExt)) mime = byExt;
    else if (INLINE_MIMES.has(declared)) mime = declared;
    else mime = 'image/jpeg';
  }
  // inline SVG 文档可以携带脚本；即便历史数据 / 恢复包塞进来也不给它 inline 的机会
  if (ext === '.svg' || declared === 'image/svg+xml') mime = 'application/octet-stream';

  return { kind, isPdf, isImage, mime, ext, filename };
}

/** 只有白名单里的种类 + MIME 才能 inline，防止被投毒的 Content-Type 直接变成可渲染文档。 */
function canInline(meta) {
  const m = meta || {};
  return (m.kind === 'pdf' || m.kind === 'image') && INLINE_MIMES.has(m.mime);
}

/**
 * 体积兜底：老数据 / 早期导入可能写 file_size=0，此时用磁盘真实大小。
 * 越界路径不 stat（pathGuard 同一份白名单），避免借归一去探测任意文件。
 */
function reportFileSize(row) {
  const raw = row && row.file_size;
  let db = 0;
  // 只认有限的正数（或纯十进制数字串）；Number(true)=1、Number('0x10')=16、'1e20' 这类
  // 隐式转换会把投毒/脏数据变成一个大得离谱的体积，前端显示与下载头都会跟着错。
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= Number.MAX_SAFE_INTEGER) {
    db = Math.trunc(raw);
  } else if (typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isFinite(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER) db = Math.trunc(n);
  }
  if (db > 0) return db;
  const p = row && row.file_path ? String(row.file_path) : '';
  if (!p || !pathGuard.isAllowed(p)) return 0;
  try { return fs.statSync(p).size; } catch (e) { return 0; }
}

/**
 * 修正 multipart 上传的中文文件名。
 *
 * multer/busboy 按 latin1 解析 Content-Disposition 的 filename，浏览器发的 UTF-8
 * 字节会被拆成 `åæ¥å告.pdf` 这种乱码并直接入库 ⇒ 列表、下载名、检查单合集
 * 目录全是乱码。只有「按 latin1 重新收字节再解 UTF-8 能得到中文」时才替换，
 * 纯 ASCII 名和本来就已经正确的名字原样返回，避免二次破坏。
 */
const INVISIBLE_NAME_RE = /[\u200b-\u200f\u202a-\u202e\ufeff]/g;
const BAD_NAME_CHAR_RE = /[\u0000-\u001f\u007f-\u009f"\\]/g;

/** 把孤立代理项替换成 U+FFFD：encodeURIComponent 遇到孤立代理项会直接抛 URIError。 */
function toWellFormed(s) {
  const str = String(s == null ? '' : s);
  if (typeof str.toWellFormed === 'function') return str.toWellFormed();
  return str.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    (m, p1) => (p1 === undefined ? '\uFFFD' : p1 + '\uFFFD'));
}

function capFileName(s, max) {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  const ext = path.extname(s);
  const extChars = Array.from(ext);
  if (extChars.length > 0 && extChars.length <= 12 && extChars.length < max) {
    return chars.slice(0, max - extChars.length).join('') + ext;
  }
  return chars.slice(0, max).join('');
}

function decodeUploadFilename(name) {
  const s = String(name || '');
  if (!/[^\x00-\x7f]/.test(s)) return s;
  // 已经含 >0xFF 的 Unicode（正常中文名）不是 latin1 乱码；强行按 latin1 重编码
  // 会把码点截断成低 8 位，可能碰巧凑出别的中文，属于二次破坏。
  if (/[^\x00-\xff]/.test(s)) return s;
  try {
    const restored = Buffer.from(s, 'latin1').toString('utf8');
    if (!restored.includes('\uFFFD') && /[\u3400-\u9fff]/.test(restored)) return restored;
  } catch (e) { /* 原样返回 */ }
  return s;
}

/** 读接口归一：保留 file_type 原值，只补展示/判定字段并收敛 mime 与 size。 */
function normalizeReportRow(row) {
  if (!row || typeof row !== 'object') return row;
  const meta = classifyReport(row);
  row.kind = meta.kind;
  row.is_pdf = meta.isPdf;
  row.is_image = meta.isImage;
  row.mime_type = meta.mime;
  row.file_size = reportFileSize(row);
  return row;
}

/**
 * 校验文件真的是 PDF（不是「扩展名叫 .pdf」）。
 * 规范允许 %PDF- 出现在文件头 1024 字节内（前面可有 BOM / 空白），所以不能只比前 5 字节。
 */
function isRealPdf(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      return buf.slice(0, n).indexOf('%PDF-') >= 0;
    } finally { fs.closeSync(fd); }
  } catch (e) { return false; }
}

/** 去掉 CR/LF / 引号 / 控制字符 / 不可见格式符，防止响应头注入；同时不让路径混进文件名。 */
function safeFilename(name) {
  const raw = toWellFormed(String(name || '')).replace(/\\/g, '/');
  let base = path.posix.basename(raw)
    .replace(INVISIBLE_NAME_RE, '')
    .replace(BAD_NAME_CHAR_RE, '_')
    .trim();
  if (!base || base === '.' || base === '..') base = 'report';
  return capFileName(base, 120);
}

function rfc5987(s) {
  // 再兜一层：即使调用方绕过 safeFilename 传进孤立代理项，也不能让响应头生成抛异常
  const clean = toWellFormed(String(s == null ? '' : s));
  return encodeURIComponent(clean).replace(/['()*]/g,
    c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/** RFC 5987 中文名：ASCII 兜底给老浏览器，filename* 给现代浏览器。 */
function contentDisposition(name, inline) {
  const clean = safeFilename(name);
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${rfc5987(clean)}`;
}

/**
 * 检查单在盘上的文件名（2026-12-11 用户反馈后新增）。
 *
 * 反馈原话：「产检记录中，添加图片后……上传后的图片名称没有对应改变。」
 * 库里的 `filename` 一直是原文件名，但**落盘名是裸 uuid** —— 在 NAS 或备份目录里
 * 只看得到 `3f2a9c….jpg`，认不出哪张是哪个产检项目的。这里把可读信息带进盘名：
 *   `<项目/分类>_<YYYYMMDD>_<原文件名主体>_<8位随机><扩展名>`
 * 8 位随机后缀负责唯一性（同名、同项目、同一天重复上传不会互相覆盖）；
 * 可读前缀只给人看，**不参与任何判定**，所以清洗够狠也不影响功能。
 * 中文一律保留：NAS 是 Linux + UTF-8，之前 decodeUploadFilename 已经在治乱码。
 */
function buildStoredName(originalName, label, ext) {
  const rawExt = String(ext || path.extname(String(originalName || '')) || '').toLowerCase();
  const safeExt = /^\.[a-z0-9]{1,6}$/.test(rawExt) ? rawExt : '';
  const decoded = decodeUploadFilename(String(originalName || ''));
  const baseRaw = path.basename(decoded, path.extname(decoded));
  const clean = (s, max) => {
    // 按 Unicode 码点截断，别把 emoji 从中间劈成孤立代理项；全点号（.. / ...）当空
    const cleaned = Array.from(String(s || '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff/\\:*?"<>|]/g, ''))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (/^\.+$/.test(cleaned)) return '';
    return Array.from(cleaned).slice(0, max).join('').trim();
  };
  const tag = clean(label, 16) || '报告';
  const name = clean(baseRaw, 28) || 'image';
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const ymd = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
  const rand = require('crypto').randomBytes(4).toString('hex');
  return `${tag}_${ymd}_${name}_${rand}${safeExt}`;
}

/**
 * HEIC 转 JPEG 后，**展示/下载用的文件名**（2026-12-11 用户反馈二修）。
 *
 * 反馈原话：「上传后的图片名称没有对应改变」。第一版只解决了落盘名可读，
 * 但 HEIC 这条路径当时把 `filename` 直接改成了 `path.basename(jpegPath)`
 * —— 那是 `buildStoredName` 生成的 `项目_日期_原名_8位随机.jpg`，
 * 于是**只有 HEIC 上传的检查单，界面上显示的名字带一串随机后缀、后缀也不是用户的原名**；
 * 同一个子项里 JPG 显示原名、HEIC 显示乱名，看起来就是"名称对不上"。
 * 现在统一：展示名 = 原文件名主体 + 新扩展名（用户上传叫 IMG_1234.HEIC，界面就是 IMG_1234.jpg）。
 * 盘名是否可读由 buildStoredName 单独负责，两者不再互相污染。
 */
function displayNameAfterConvert(originalName, newExt) {
  const decoded = toWellFormed(decodeUploadFilename(String(originalName || ''))).replace(/\\/g, '/');
  const rawExt = String(newExt || '');
  const safeExt = /^\.[a-z0-9]{1,6}$/.test(rawExt.toLowerCase()) ? rawExt.toLowerCase() : '';
  let base = path.posix.basename(decoded, path.extname(decoded)).trim()
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff]/g, '')
    .trim();
  if (!base || /^\.+$/.test(base)) base = 'image';
  base = Array.from(base).slice(0, 120).join('');
  return base + safeExt;
}

module.exports = {
  IMAGE_EXTS, INLINE_MIMES,
  classifyReport, canInline, reportFileSize, normalizeReportRow,
  isRealPdf, safeFilename, contentDisposition, decodeUploadFilename,
  buildStoredName, displayNameAfterConvert,
};
