const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
// 用 Node 内置的 randomUUID 生成文件名，去掉第三方 uuid 包
// （npm audit 里 uuid 的修复是 breaking 变更；内置实现同样产出 RFC 4122 v4 UUID）
const uuidv4 = () => crypto.randomUUID();
const logger = require('../logger');
const { MIME_BY_EXT } = require('../services/media-types');
const heic = require('../services/heic');
// HEIC 转码走子进程（services/media-exec.js）：libheif 是 WASM，解码内存留在主进程里
// 就再也收不回去（见该文件头注释）。
const mediaExec = require('../services/media-exec');
const pathGuard = require('../services/path-guard');
// 分块上传收尾挂钩（2026-12-13）：请求头带 X-PJ-Staged-Upload 时把攒好的文件塞进 req.file
const staged = require('../services/chunked-upload');
const reportMeta = require('../services/report-meta');
// 记录单 OCR 文本 → 可写入日常记录的结构化字段（纯函数，2026-12-25）
const ocrFields = require('../services/ocr-fields');
const { paging } = require('../services/paging');
const { moveFileSync } = require('../services/fs-move');
// 🔴 多语句「读-改-写」共用进程内写队列，见 services/write-queue.js / CS-26
const { serialize } = require('../services/write-queue');
const checkupIdentity = require('../services/checkup-identity');
// NAS 浏览共用「显式授权根的上层回虚拟根」口径（2026-12-25 全面审查；与相册 picker 同一判据）
const nasMedia = require('../services/nas-media');

const ALLOWED_PHOTO_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf'];
const PHOTO_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.heic', '.heif', '.pdf'];

// 上传临时目录：放到持久化数据目录，避免写入应用安装目录（升级会丢 / 可能只读）
// ⚠️ 临时目录必须与历史用户数据目录 `uploads/` 分开：后者可能混有老版本的照片，绝不能盲清；
// 而这里的内容每次成功上传后都会被 rename 走，剩下的一定是中断/异常残留，可在启动时清空。
const UPLOAD_TMP_DIR = path.join(config.DATA_DIR, '.upload-tmp');
try {
  if (!fs.existsSync(UPLOAD_TMP_DIR)) fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
  fs.chmodSync(UPLOAD_TMP_DIR, 0o700); // 临时文件同样是孕期照片
} catch (e) { /* 运行时再建 */ }

// 手机端常见：mimetype 为空或 application/octet-stream，此时按扩展名兜底判断，避免误拒
function _isAllowedUpload(file, allowedMimes, allowedExts) {
  const mime = ((file && file.mimetype) || '').toLowerCase();
  const ext = path.extname((file && file.originalname) || '').toLowerCase();
  // 🔴 扩展名先卡（mimetype 由客户端 multipart header 决定，谁都能写成 image/png）：
  // 只看 mime 的话，`evil.html` / `x.svg` 能冒充照片或报告传进来，
  // 落盘后按扩展名回传 text/html —— nosniff 不阻止 HTML 渲染，等于同源脚本执行点。
  if (!allowedExts.includes(ext)) return false;
  if (allowedMimes.includes(mime)) return true;
  if (!mime || mime === 'application/octet-stream' || mime === 'image/jpg' || mime === 'image/heif') return true;
  return false;
}

// ========== 产检子项「旧名 -> 现名」别名（读时归一，不改写数据库） ==========
// 背景：产检排期按国标校正时，个别子项改过名（如 cs_009 的 GBS 由「24-28周补做」改为「35-37周」）。
// 报告是按 sub_item 的【中文字符串】挂在子项行上的，老报告若仍用旧名，就会匹配不上任何子项行。
// 处理原则（保证用户数据迁移稳定）：
//   1) 只做【读取时归一】，绝不 UPDATE/DELETE 用户数据 —— 幂等、可逆、无半迁移状态；
//   2) 只处理【同一条目内改名】；已下架的子项不在此表登记，前端会归入「其他报告」；
//   3) 任何异常都退化为"原样返回"，绝不因为这张表让接口报错。
const SUBITEM_ALIAS_FILE = path.join(config.ASSETS_DIR, 'checkup_subitem_aliases.json');
let _subItemAliasCache = null;
let _subItemAliasMtime = -1;
function getSubItemAliases() {
  try {
    const mtime = fs.existsSync(SUBITEM_ALIAS_FILE) ? fs.statSync(SUBITEM_ALIAS_FILE).mtimeMs : 0;
    if (_subItemAliasCache && _subItemAliasMtime === mtime) return _subItemAliasCache;
    let aliases = {};
    if (mtime) {
      const parsed = JSON.parse(fs.readFileSync(SUBITEM_ALIAS_FILE, 'utf-8'));
      if (parsed && parsed.aliases && typeof parsed.aliases === 'object') aliases = parsed.aliases;
    }
    _subItemAliasCache = aliases;
    _subItemAliasMtime = mtime;
    return _subItemAliasCache;
  } catch (e) {
    logger.warn('checkup', 'load checkup_subitem_aliases.json failed, fallback to raw sub_item', e && e.message);
    return _subItemAliasCache || {};
  }
}
// 归一单条报告的 sub_item 字段（就地修改传入行对象；无映射时原样返回）
function normalizeReportSubItem(row) {
  try {
    if (!row || !row.sub_item) return row;
    const map = getSubItemAliases()[row.checkup_id];
    if (!map) return row;
    const next = map[row.sub_item];
    if (typeof next === 'string' && next && next !== row.sub_item) {
      row.sub_item_original = row.sub_item;
      row.sub_item = next;
    }
    return row;
  } catch (e) {
    return row;
  }
}

const upload = multer({
  dest: UPLOAD_TMP_DIR,
  limits: { fileSize: 50 * 1024 * 1024 },
});

// 包一层：把 multer 的错误（文件过大/上传异常）转成 JSON，避免前端只看到「服务器内部错误」
function uploadSingle(field) {
  const mw = upload.single(field);
  const after = require('../services/upload-verify').verifyUploadedFile;
  return (req, res, next) => {
    // 分块上传收尾（2026-12-13）：报告/附件动辄几十 MB，弱网下更需要断点续传。
    // 这里没有额外的类型白名单 —— 与 multer 那条路一致（这个口子本来就收任意附件）。
    if (staged.attachStaged(req, res, next, { maxBytes: 50 * 1024 * 1024 })) return;
    mw(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE' ? '文件过大，最大支持 50MB' : (err.message || '文件上传失败');
        logger.warn('checkup', `上传失败: ${msg}`);
        return res.json({ code: 1001, data: null, message: msg });
      }
      // 设备通道：落盘后复核 sha256（网页端直接放行，见 upload-verify.js）
      after(req, res, next);
    });
  };
}

// from-nas 的字段解析（P3-56）：
// 网页端「从 NAS 添加报告」（frontend/src/api/checkup.ts 及已构建的 app/ui 产物）一直用
// multipart/form-data + FormData 发 checkup_type / report_category / nas_path，
// 但本路由没有 multer，express.json / urlencoded 都不解析 multipart ⇒ req.body 恒为 {} ⇒
// 永远回「缺少必填字段」，这个入口从上线起就没成功过。
// 按 Content-Type 分流：JSON / urlencoded 已被全局解析器填好，直接放行；
// multipart 用 multer.none() 只收文本字段——任何文件字段一律拒收（LIMIT_UNEXPECTED_FILE），不落盘。
const fromNasTextOnly = multer({
  storage: multer.memoryStorage(),
  limits: { fieldNameSize: 200, fieldSize: 64 * 1024, fields: 20 },
});
function parseFromNasFields(req, res, next) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!ct.startsWith('multipart/form-data')) return next();
  fromNasTextOnly.none()(req, res, (err) => {
    if (!err) return next();
    const msg = err.code === 'LIMIT_UNEXPECTED_FILE'
      ? '该接口只接收文本字段（nas_path 等），不接受文件上传'
      : '表单字段解析失败';
    logger.warn('checkup', `from-nas 字段解析失败: ${err.code || err.message}`);
    return res.json({ code: 1001, data: null, message: msg });
  });
}

const CHECKUP_BASE = path.join(config.PHOTOS_DIR, 'checkups');
const UUID_REGEX = /^[a-f0-9-]{8,}$/;

// 附件归属 id 的合法形式。
// 【为什么不能只校验 UUID】产检时间表的条目 id 是 `cs_001` 这种普通字符串，不是 UUID。
// 前端「产检时间表」页上传报告/附件时传的就是它（`item.id`），读取接口
// `GET /checkups/:id/reports` 也一直按这个 id 查库；但上传接口只校验 UUID，
// 于是标准产检条目上传附件恒报「无效的ID格式」。
// 允许字符集不含 `.` `/` `\` 与空白，因此不会造成路径穿越
// （id 会被拼进 CHECKUP_BASE 下的目录路径）。
const SAFE_OWNER_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
function _isSafeOwnerId(id) {
  return typeof id === 'string' && SAFE_OWNER_ID_REGEX.test(id);
}

// P3-128 入参边界：只收单值字符串/有限数字，去控制与零宽字符并按码点限长；对象/数组不进 SQL 绑定。
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const BAD_SINGLE_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g;
const BAD_MULTILINE_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g;

function _isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function _cleanText(raw, maxLen, allowNewline = false) {
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/\r\n?/g, '\n');
  s = s.replace(allowNewline ? BAD_MULTILINE_RE : BAD_SINGLE_RE, ' ').trim();
  if (!s) return null;
  if (Array.from(s).length > maxLen) return null;
  return s;
}
function _cleanOptionalText(raw, maxLen, allowNewline = false) {
  if (raw === undefined) return { ok: true, absent: true, value: undefined };
  if (raw === null || raw === '') return { ok: true, value: null };
  const v = _cleanText(raw, maxLen, allowNewline);
  if (v === null) return { ok: false };
  return { ok: true, value: v };
}
function _cleanId(raw, maxLen = 128) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > maxLen || !SAFE_ID_REGEX.test(s)) return null;
  return s;
}
function _cleanDateValue(raw, required = false) {
  if (raw === undefined) return required ? { ok: false } : { ok: true, absent: true, value: undefined };
  if (raw === null || raw === '') return required ? { ok: false } : { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false };
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false };
  const s = raw.trim();
  if (!config.isValidDate(s)) return { ok: false };
  return { ok: true, value: s };
}
function _parseNumberField(raw, { min = -Infinity, max = Infinity, integer = false, allowNull = true } = {}) {
  if (raw === undefined) return { ok: true, absent: true, value: undefined };
  if (raw === null || raw === '') return allowNull ? { ok: true, value: null } : { ok: false };
  if (typeof raw === 'object') return { ok: false };
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(t)) return { ok: false };
    raw = Number(t);
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return { ok: false };
  if (integer && !Number.isInteger(raw)) return { ok: false };
  if (raw < min || raw > max) return { ok: false };
  return { ok: true, value: raw };
}
function _parseScalarText(raw, maxLen) {
  if (raw === undefined) return { ok: true, absent: true, value: undefined };
  if (raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { ok: false };
    return { ok: true, value: String(raw) };
  }
  const v = _cleanText(raw, maxLen, false);
  if (v === null) return { ok: false };
  return { ok: true, value: v };
}
function _parseBool01(raw) {
  if (raw === undefined) return { ok: true, absent: true, value: undefined };
  if (raw === null || raw === false || raw === 0 || raw === '0' || raw === 'false') return { ok: true, value: 0 };
  if (raw === true || raw === 1 || raw === '1' || raw === 'true') return { ok: true, value: 1 };
  return { ok: false };
}
function _logText(raw, maxLen = 120) {
  return String(raw == null ? '' : raw).replace(BAD_SINGLE_RE, ' ').trim().slice(0, maxLen);
}

// POST/PUT /checkups 共用入参解析（partial=true 用于 PUT：只校验出现的字段）
function _parseCheckupPayload(body, { partial = false } = {}) {
  if (!_isPlainObject(body)) return { error: '请求体格式不正确' };
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const nonEmpty = (v) => v !== undefined && v !== null && v !== '';
  if (!partial && (!nonEmpty(body.pregnancy_id) || !nonEmpty(body.checkup_date) || !nonEmpty(body.gestational_week))) {
    return { error: '缺少必填字段' };
  }
  const out = {};
  if (!partial || has('pregnancy_id')) {
    const pid = _cleanId(body.pregnancy_id, 128);
    if (!pid) return { error: 'pregnancy_id 格式不正确' };
    out.pregnancy_id = pid;
  }
  if (!partial || has('checkup_date')) {
    const d = _cleanDateValue(body.checkup_date, true);
    if (!d.ok) return { error: 'checkup_date 格式无效，应为 YYYY-MM-DD' };
    out.checkup_date = d.value;
  }
  if (!partial || has('gestational_week')) {
    const w = _parseNumberField(body.gestational_week, { min: 0, max: 50, integer: true, allowNull: false });
    if (!w.ok || w.absent) return { error: 'gestational_week 格式无效（应为 0-50 的整数）' };
    out.gestational_week = w.value;
  }
  if (has('gestational_day')) {
    const d = _parseNumberField(body.gestational_day, { min: 0, max: 6, integer: true, allowNull: true });
    if (!d.ok) return { error: 'gestational_day 格式无效（应为 0-6 的整数）' };
    out.gestational_day = d.value;
  }
  const textSpecs = [
    ['hospital', 100, false],
    ['notes', 4000, true],
  ];
  for (const [k, max, multi] of textSpecs) {
    if (has(k)) {
      const r = _cleanOptionalText(body[k], max, multi);
      if (!r.ok) return { error: `${k} 格式不正确（最多 ${max} 字，不含控制字符）` };
      out[k] = r.value;
    }
  }
  if (has('checkup_type')) {
    const r = _cleanOptionalText(body.checkup_type, 64, false);
    if (!r.ok) return { error: 'checkup_type 格式不正确（最多 64 字）' };
    out.checkup_type = r.value;
  }
  if (has('blood_pressure')) {
    const r = _parseScalarText(body.blood_pressure, 32);
    if (!r.ok) return { error: 'blood_pressure 格式不正确（最多 32 字）' };
    out.blood_pressure = r.value;
  }
  const numSpecs = [
    ['weight', { min: 0, max: 500 }],
    ['fetal_heart_rate', { min: 0, max: 300 }],
    ['fundal_height', { min: 0, max: 200 }],
    ['abdominal_circumference', { min: 0, max: 300 }],
  ];
  for (const [k, opt] of numSpecs) {
    if (has(k)) {
      const r = _parseNumberField(body[k], opt);
      if (!r.ok) return { error: `${k} 格式不正确` };
      out[k] = r.value;
    }
  }
  for (const k of ['is_completed', 'is_recommended']) {
    if (has(k)) {
      const r = _parseBool01(body[k]);
      if (!r.ok) return { error: `${k} 格式不正确（应为 0 或 1）` };
      out[k] = r.value;
    }
  }
  return { data: out };
}

function _parseCustomPayload(body, { partial = false } = {}) {
  if (!_isPlainObject(body)) return { error: '请求体格式不正确' };
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const nonEmpty = (v) => v !== undefined && v !== null && v !== '';
  if (!partial && (!nonEmpty(body.pregnancy_id) || !nonEmpty(body.name))) {
    return { error: '缺少必填字段' };
  }
  const out = {};
  if (!partial || has('pregnancy_id')) {
    const pid = _cleanId(body.pregnancy_id, 128);
    if (!pid) return { error: 'pregnancy_id 格式不正确' };
    out.pregnancy_id = pid;
  }
  if (!partial || has('name')) {
    const name = _cleanText(body.name, 100, false);
    if (!name) return { error: 'name 格式不正确（1-100 字，不含控制字符）' };
    out.name = name;
  }
  if (has('checkup_date')) {
    const d = _cleanDateValue(body.checkup_date, false);
    if (!d.ok) return { error: 'checkup_date 格式无效，应为 YYYY-MM-DD' };
    out.checkup_date = d.value;
  }
  if (has('notes')) {
    const r = _cleanOptionalText(body.notes, 2000, true);
    if (!r.ok) return { error: 'notes 格式不正确（最多 2000 字）' };
    out.notes = r.value;
  }
  if (has('items')) {
    if (!Array.isArray(body.items)) return { error: '检查项目格式不正确（应为数组）' };
    if (body.items.length > 60) return { error: '检查项目最多 60 条' };
    let json = '';
    try { json = JSON.stringify(body.items); } catch (e) { return { error: '检查项目格式不正确' }; }
    if (typeof json !== 'string' || json.length > 20000) return { error: '检查项目内容过大（最多 20000 字符）' };
    out.items = body.items;
  }
  if (has('is_completed')) {
    const r = _parseBool01(body.is_completed);
    if (!r.ok) return { error: 'is_completed 格式不正确（应为 0 或 1）' };
    out.is_completed = r.value;
  }
  return { data: out };
}

// NAS 可浏览根目录：应用共享目录 + 用户授权目录 + 常见存储卷
// 分隔符用 path.delimiter（Linux 是 ':'，Windows 是 ';'）：写死 ':' 会把 Windows 盘符
// （C:\...）从冒号处切成两段，本机回归里 /files/browse 连授权目录自己都进不去。
// 统一转成 / 并去掉末尾斜杠：后面与 path.normalize(...).replace(/\\/g,'/') 做前缀比较，两边同一形态。
function _nasRoots() {
  const set = new Set();
  const addAll = (val) => {
    for (const raw of String(val || '').split(path.delimiter)) {
      const p = raw.trim();
      if (!p) continue;
      set.add(p.replace(/\\/g, '/').replace(/\/+$/, '') || '/');
    }
  };
  addAll(process.env.TRIM_DATA_SHARE_PATHS);
  addAll(process.env.TRIM_DATA_ACCESSIBLE_PATHS);
  for (let i = 1; i <= 10; i++) set.add('/vol' + i);
  set.add('/home');
  set.add('/share');
  return [...set];
}
const NAS_WHITELIST = _nasRoots();
// 虚拟根展示用（2026-12-25）：只摆真的能列出来的目录——真机 app 用户是 pregnancyjournal，
// /vol1、/home、/share 这些通用卷根 stat 得到但 readdir 是 EACCES，摆出来只会让用户点进去报错。
// 配了授权目录/共享目录时只展示这些（授权目录在前），没配时才退回通用卷根并过滤不可读项。
function _explicitNasRoots() {
  const out = [];
  const addAll = (val) => {
    for (const raw of String(val || '').split(path.delimiter)) {
      const p = raw.trim();
      if (p) out.push(p.replace(/\\/g, '/').replace(/\/+$/, '') || '/');
    }
  };
  addAll(process.env.TRIM_DATA_ACCESSIBLE_PATHS);
  addAll(process.env.TRIM_DATA_SHARE_PATHS);
  return [...new Set(out)];
}
function _canListNasDir(p) {
  try {
    if (!fs.statSync(p).isDirectory()) return false;
    fs.readdirSync(p);
    return true;
  } catch (e) { return false; }
}
const NAS_PERM_DENIED_MSG = '没有权限读取该目录，请在 飞牛应用中心 → 孕程记 → 授权目录 中添加该文件夹后重试';
// ⚠️ 原 JSON 文件版产检日期（schedule_dates.json）的路由与常量已于 2026-10-15 删除：
//    前端只用 checkup-schedule.js 里操作 schedule_dates **表**的那套，两套实现并存必长歪。

function _deleteReportFile(filePath) {
  // 路径锚定：只删应用自己目录里的文件（库里的路径可能被 import/restore 投毒）
  if (!pathGuard.isAllowed(filePath)) {
    if (filePath) logger.warn('checkup', `跳过删除越界文件: ${filePath}`);
    return;
  }
  if (fs.existsSync(filePath)) {
    try { fs.unlinkSync(filePath); } catch (e) {}
  }
  // 显示用的是转出来的 .jpg，HEIC 原图与它同目录同名，一并清理
  for (const p of heic.siblingOriginals(filePath)) {
    try { fs.unlinkSync(p); } catch (e) {}
  }
}

// 上传过程中已落盘、但还没成功写进数据库的文件。
// 写库失败时必须清掉，否则磁盘上会留下永远没有 DB 记录的孤儿文件（升级/备份都带不走）。
// 只在 catch 里用；成功路径不清。
function _cleanupStaged(paths) {
  for (const p of new Set(paths.filter(Boolean))) _deleteReportFile(p);
}

// 还没 moveFileSync 走就提前 return 的分支：删掉 multer 刚写进 .upload-tmp 的临时文件。
// 不删的话那个目录只在进程启动时清一次（db.js initDb），NAS 一跑几个月不重启 ——
// 一个被拒的上传（如非法 :id，multer 先落盘、路由才判）就会把孕期照片长期留在临时目录里。
// 分块上传收尾时 req.file.path 指向 .upload-staging（有 6h TTL 定时清理），同样尽早删。
function _dropUploaded(req) {
  const p = req && req.file && req.file.path;
  if (!p) return;
  try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) { /* 删不掉就留给 TTL / 启动清理 */ }
}

function _ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// NAS 路径白名单（P3-54）：先字面前缀、再 realpath 复判。
// 为什么必须解析软链：软链只要放在白名单目录里，字面路径就完全「合法」——
//   `<用户目录> -> /etc` 或 `.../link/secret.jpg -> 应用私有目录里的文件`，
//   /files/browse 会跟着它把目录外的东西列出来，from-nas 会顺着它把目录外的 jpg/pdf
//   拷进产检报告（随后可经下载接口取走）。口径与 services/path-guard.js 一致：按真实路径判。
// 两侧都取 realpath：fnOS 的 /home、/share 本身就可能是指向 /vol1/... 的软链，只解析请求侧会误伤。
// 大小写只在 Windows 上折（Linux 路径大小写敏感，折了会把 /vol1/Data 误判成 /vol1/data 之内）。
function _inRoots(x, roots) {
  for (const a of roots) {
    if (a === '/') return true;
    if (x === a || x.startsWith(a + '/')) return true;
  }
  return false;
}
function _isNasLexicallySafe(p) {
  const normalized = path.normalize(p).replace(/\\/g, '/');
  if (normalized === '/') return true;
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  return _inRoots(fold(normalized), _nasRoots().map(fold));
}
function _isNasPathSafe(p) {
  if (!_isNasLexicallySafe(p)) return false;
  const normalized = path.normalize(p).replace(/\\/g, '/');
  if (normalized === '/') return true; // 虚拟根：允许从根开始浏览
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const roots = _nasRoots();
  // ① 字面判断已在 _isNasLexicallySafe 做过
  // ② 软链复判：解析后的真实路径必须仍落在某个根的真实路径之内
  try {
    const real = fold(fs.realpathSync(normalized).replace(/\\/g, '/'));
    const realRoots = roots.map((a) => {
      try { return fold(fs.realpathSync(a).replace(/\\/g, '/')); } catch (e) { return fold(a); }
    });
    return _inRoots(real, realRoots);
  } catch (e) {
    return false; // 不存在 / 解析失败
  }
}

router.post('/checkups', async (req, res) => {
  try {
    const parsed = _parseCheckupPayload(req.body);
    if (parsed.error) {
      logger.warn('checkup', `POST /checkups - invalid payload: ${parsed.error}`);
      return res.json({ code: 1001, data: null, message: parsed.error });
    }
    const d = parsed.data;
    logger.info('checkup', `POST /checkups - pregnancy_id=${d.pregnancy_id}, date=${d.checkup_date}, week=${d.gestational_week}, type=${_logText(d.checkup_type || 'standard', 64)}`);
    const id = db.generateId();
    await db.run(
      `INSERT INTO prenatal_checkup (id, pregnancy_id, checkup_date, gestational_week, gestational_day, hospital, checkup_type, weight, blood_pressure, fetal_heart_rate, fundal_height, abdominal_circumference, notes, is_completed, is_recommended, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [id, d.pregnancy_id, d.checkup_date, d.gestational_week, d.gestational_day == null ? 0 : d.gestational_day, d.hospital == null ? null : d.hospital, d.checkup_type || 'standard', d.weight == null ? null : d.weight, d.blood_pressure == null ? null : d.blood_pressure, d.fetal_heart_rate == null ? null : d.fetal_heart_rate, d.fundal_height == null ? null : d.fundal_height, d.abdominal_circumference == null ? null : d.abdominal_circumference, d.notes == null ? null : d.notes, d.is_completed == null ? 0 : d.is_completed, d.is_recommended == null ? 0 : d.is_recommended]
    );
    const row = await db.queryOne('SELECT * FROM prenatal_checkup WHERE id = ?', [id]);
    logger.info('checkup', `POST /checkups - checkup created (id=${id})`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `POST /checkups 异常: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '创建产检记录失败，请稍后重试' });
  }
});

router.get('/checkups', async (req, res) => {
  try {
    const rawPid = req.query.pregnancy_id;
    const pregnancyId = rawPid ? _cleanId(rawPid, 128) : null;
    if (rawPid && !pregnancyId) {
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });
    }
    const pg = paging(req.query);
    logger.info('checkup', `GET /checkups - pregnancy_id=${pregnancyId || 'all'}, page=${pg.page}, size=${pg.pageSize}`);
    let where = 'WHERE 1=1';
    const params = [];
    if (pregnancyId) { where += ' AND pregnancy_id = ?'; params.push(pregnancyId); }
    const total = await db.queryOne(`SELECT COUNT(*) as count FROM prenatal_checkup ${where}`, params);
    const rows = await db.queryAll(`SELECT * FROM prenatal_checkup ${where} ORDER BY checkup_date DESC LIMIT ? OFFSET ?`, [...params, pg.limit, pg.offset]);
    logger.info('checkup', `GET /checkups - found ${rows.length} records, total=${total.count}`);
    res.json({ code: 0, data: { list: rows, items: rows, total: total.count, page: pg.page, page_size: pg.pageSize }, message: 'success' });
  } catch (e) {
    logger.error('checkup', `GET /checkups error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取产检记录失败，请稍后重试' });
  }
});

router.get('/checkups/:id', async (req, res, next) => {
  try {
    // 非UUID的id（如 /checkups/custom）放行给后面注册的具名路由，避免被 :id 遮蔽
    if (!UUID_REGEX.test(req.params.id) || req.params.id.length > 64) return next();
    logger.info('checkup', `GET /checkups/${req.params.id}`);
    const row = await db.queryOne('SELECT * FROM prenatal_checkup WHERE id = ?', [req.params.id]);
    if (!row) return res.json({ code: 1001, data: null, message: '记录不存在' });
    logger.info('checkup', `GET /checkups/${req.params.id} - found`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `GET /checkups/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取产检记录失败，请稍后重试' });
  }
});

router.put('/checkups/:id', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    const parsed = _parseCheckupPayload(req.body, { partial: true });
    if (parsed.error) {
      logger.warn('checkup', `PUT /checkups/${req.params.id} - invalid payload: ${parsed.error}`);
      return res.json({ code: 1001, data: null, message: parsed.error });
    }
    const d = parsed.data;
    logger.info('checkup', `PUT /checkups/${req.params.id} - fields=${Object.keys(d).join(',')}`);
    const existing = await db.queryOne('SELECT id FROM prenatal_checkup WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '记录不存在' });
    const sets = [];
    const params = [];
    for (const f of Object.keys(d)) {
      sets.push(`${f} = ?`);
      params.push(d[f]);
    }
    sets.push("updated_at = datetime('now')");
    params.push(req.params.id);
    await db.run(`UPDATE prenatal_checkup SET ${sets.join(', ')} WHERE id = ?`, params);
    const row = await db.queryOne('SELECT * FROM prenatal_checkup WHERE id = ?', [req.params.id]);
    logger.info('checkup', `PUT /checkups/${req.params.id} - updated successfully`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `PUT /checkups/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '更新产检记录失败，请稍后重试' });
  }
});

router.delete('/checkups/:id', (req, res) => serialize(async () => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    logger.info('checkup', `DELETE /checkups/${req.params.id}`);
    const existing = await db.queryOne('SELECT id, pregnancy_id, notes FROM prenatal_checkup WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '记录不存在' });
    const photos = await db.queryAll('SELECT file_path FROM checkup_photo WHERE checkup_id = ?', [req.params.id]);
    for (const p of photos) { _deleteReportFile(p.file_path); }
    const reports = await db.queryAll('SELECT file_path FROM checkup_report WHERE checkup_id = ?', [req.params.id]);
    for (const r of reports) { _deleteReportFile(r.file_path); }
    await db.run('DELETE FROM checkup_photo WHERE checkup_id = ?', [req.params.id]);
    await db.run('DELETE FROM checkup_report WHERE checkup_id = ?', [req.params.id]);
    await db.run('DELETE FROM lab_result WHERE checkup_id = ?', [req.params.id]);
    // 排期项结果数值项按 `${pregnancy_id}::${checkup_id}` 存，删这条记录时顺手清掉对应排期项的数值项
    for (const tagId of checkupIdentity.tagIdsOf(existing.notes)) {
      await db.run('DELETE FROM lab_result WHERE checkup_id = ?', [_labScopeKey(existing.pregnancy_id, tagId)]);
    }
    await db.run('DELETE FROM prenatal_checkup WHERE id = ?', [req.params.id]);
    logger.info('checkup', `DELETE /checkups/${req.params.id} - deleted with ${photos.length} photos, ${reports.length} reports`);
    res.json({ code: 0, data: null, message: 'success' });
  } catch (e) {
    logger.error('checkup', `DELETE /checkups/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '删除产检记录失败，请稍后重试' });
  }
}));

router.post('/checkups/:id/photos', uploadSingle('file'), async (req, res) => {
  // 已落盘、还没写进数据库的文件：写库失败要回滚（与 /reports、from-nas 同一口径）。
  // 原先这条路线没有它 —— INSERT 失败时照片留在 photos/checkups/<id>/photos/ 成永久孤儿。
  const staged = [];
  try {
    if (!_isSafeOwnerId(req.params.id)) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    }
    const noteCheck = _cleanOptionalText(req.body && req.body.note, 500, false);
    if (!noteCheck.ok) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: 'note 格式不正确（最多 500 字）' });
    }
    logger.info('checkup', `POST /checkups/${req.params.id}/photos - file=${_logText(req.file.originalname, 120)}, mime=${_logText(req.file.mimetype, 60)}, size=${req.file.size}`);
    if (!req.file) return res.json({ code: 1001, data: null, message: '请上传文件' });
    if (!_isAllowedUpload(req.file, ALLOWED_PHOTO_MIMES, PHOTO_EXTS)) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: '不支持的文件类型，仅允许 JPG/PNG/WebP/GIF/HEIC/PDF' });
    }
    const ext = path.extname(req.file.originalname);
    const filename = uuidv4() + ext;
    const checkupDir = path.join(CHECKUP_BASE, req.params.id, 'photos');
    if (!fs.existsSync(checkupDir)) fs.mkdirSync(checkupDir, { recursive: true });
    const destPath = path.join(checkupDir, filename);
    _ensureDir(config.PHOTOS_DIR);
    // 跨挂载点时 rename 会 EXDEV（PHOTOS_DIR 被指到另一块盘）→ 由 moveFileSync 降级为复制
    moveFileSync(req.file.path, destPath);
    // 产检报告/照片是孕期隐私：落盘后收紧权限（Linux 生效，Windows 静默）
    try { fs.chmodSync(destPath, 0o600); } catch (e) { /* ignore */ }
    staged.push(destPath);
    // HEIC/HEIF：浏览器解不开，转成同名 .jpg 供显示（原图保留不删；失败不阻断上传）
    let photoPath = destPath;
    if (heic.isHeicFile(destPath)) {
      const conv = await mediaExec.convertHeic(destPath);
      if (conv.ok) {
        photoPath = conv.jpegPath;
        logger.info('checkup', `HEIC 已转 JPEG: ${path.basename(destPath)} → ${path.basename(photoPath)}`);
      } else {
        logger.warn('checkup', `HEIC 转码失败（保留原图，浏览器可能无法预览）: ${conv.error}`);
      }
    }
    staged.push(photoPath);
    const id = db.generateId();
    // 产检照片暂不生成独立缩略图，thumbnail_path 指向原图（前端可直接使用）
    await db.run(
      `INSERT INTO checkup_photo (id, checkup_id, file_path, thumbnail_path, note, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      [id, req.params.id, photoPath, photoPath, noteCheck.value == null ? null : noteCheck.value]
    );
    const row = await db.queryOne('SELECT * FROM checkup_photo WHERE id = ?', [id]);
    logger.info('checkup', `POST /checkups/${req.params.id}/photos - photo saved (id=${id})`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    _cleanupStaged(staged);
    _dropUploaded(req);
    logger.error('checkup', `POST /checkups/:id/photos error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '照片保存失败，请稍后重试' });
  }
});

router.get('/checkups/:id/photos', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    logger.info('checkup', `GET /checkups/${req.params.id}/photos`);
    const rows = await db.queryAll('SELECT * FROM checkup_photo WHERE checkup_id = ? ORDER BY created_at DESC', [req.params.id]);
    logger.info('checkup', `GET /checkups/${req.params.id}/photos - ${rows.length} photos`);
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    logger.error('checkup', `GET /checkups/:id/photos error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取产检照片失败，请稍后重试' });
  }
});

router.delete('/checkups/photos/:photo_id', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.photo_id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    logger.info('checkup', `DELETE /checkups/photos/${req.params.photo_id}`);
    const photo = await db.queryOne('SELECT * FROM checkup_photo WHERE id = ?', [req.params.photo_id]);
    if (!photo) return res.json({ code: 1001, data: null, message: '照片不存在' });
    _deleteReportFile(photo.file_path);
    await db.run('DELETE FROM checkup_photo WHERE id = ?', [req.params.photo_id]);
    logger.info('checkup', `DELETE /checkups/photos/${req.params.photo_id} - deleted`);
    res.json({ code: 0, data: null, message: 'success' });
  } catch (e) {
    logger.error('checkup', `DELETE /checkups/photos/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '删除产检照片失败，请稍后重试' });
  }
});

router.post('/checkups/custom', async (req, res) => {
  try {
    const parsed = _parseCustomPayload(req.body);
    if (parsed.error) {
      logger.warn('checkup', `POST /checkups/custom - invalid payload: ${parsed.error}`);
      return res.json({ code: 1001, data: null, message: parsed.error });
    }
    const d = parsed.data;
    logger.info('checkup', `POST /checkups/custom - pregnancy_id=${d.pregnancy_id}, name=${_logText(d.name, 100)}`);
    const id = db.generateId();
    const itemsJson = d.items !== undefined ? JSON.stringify(d.items) : null;
    await db.run(
      `INSERT INTO custom_checkup (id, pregnancy_id, name, items, checkup_date, notes, is_completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'))`,
      [id, d.pregnancy_id, d.name, itemsJson, d.checkup_date == null ? null : d.checkup_date, d.notes == null ? null : d.notes]
    );
    const row = await db.queryOne('SELECT * FROM custom_checkup WHERE id = ?', [id]);
    logger.info('checkup', `POST /checkups/custom - custom checkup created (id=${id})`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `POST /checkups/custom error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '创建自定义产检失败，请稍后重试' });
  }
});

router.get('/checkups/custom', async (req, res) => {
  try {
    const rawPid = req.query.pregnancy_id;
    const pregnancyId = rawPid ? _cleanId(rawPid, 128) : null;
    if (rawPid && !pregnancyId) return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });

    let where = 'WHERE 1=1';
    const params = [];
    if (pregnancyId) { where += ' AND pregnancy_id = ?'; params.push(pregnancyId); }
    const rows = await db.queryAll(`SELECT * FROM custom_checkup ${where} ORDER BY created_at DESC`, params);
    // 只记录条数，不再把全表所有条目 id/名称打进日志（多胎家庭隐私 + 日志体积）
    logger.info('checkup', `GET /checkups/custom pid=${pregnancyId || 'all'} → 返回 ${rows.length} 条数据`);
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    logger.error('checkup', `GET /checkups/custom error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取自定义产检失败，请稍后重试' });
  }
});

router.put('/checkups/custom/:id', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    const parsed = _parseCustomPayload(req.body, { partial: true });
    if (parsed.error) {
      logger.warn('checkup', `PUT /checkups/custom/${req.params.id} - invalid payload: ${parsed.error}`);
      return res.json({ code: 1001, data: null, message: parsed.error });
    }
    const d = parsed.data;
    logger.info('checkup', `PUT /checkups/custom/${req.params.id} - fields=${Object.keys(d).join(',')}`);
    const existing = await db.queryOne('SELECT id FROM custom_checkup WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '记录不存在' });
    const sets = [];
    const params = [];
    if (d.items !== undefined) {
      sets.push('items = ?');
      params.push(JSON.stringify(d.items));
    }
    for (const f of Object.keys(d)) {
      if (f === 'items') continue;
      sets.push(`${f} = ?`);
      params.push(d[f]);
    }
    sets.push("updated_at = datetime('now')");
    params.push(req.params.id);
    await db.run(`UPDATE custom_checkup SET ${sets.join(', ')} WHERE id = ?`, params);
    const row = await db.queryOne('SELECT * FROM custom_checkup WHERE id = ?', [req.params.id]);
    logger.info('checkup', `PUT /checkups/custom/${req.params.id} - updated successfully`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `PUT /checkups/custom/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '更新自定义产检失败，请稍后重试' });
  }
});

router.delete('/checkups/custom/:id', (req, res) => serialize(async () => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    logger.info('checkup', `DELETE /checkups/custom/${req.params.id}`);
    const existing = await db.queryOne('SELECT id, pregnancy_id FROM custom_checkup WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '记录不存在' });
    // 自定义产检的检查结果数值项按 `${pregnancy_id}::${id}` 存，删条目时一起清理（含历史无前缀 id）
    await db.run('DELETE FROM lab_result WHERE checkup_id = ?', [_labScopeKey(existing.pregnancy_id, req.params.id)]);
    await db.run('DELETE FROM lab_result WHERE checkup_id = ?', [req.params.id]);
    await db.run('DELETE FROM custom_checkup WHERE id = ?', [req.params.id]);
    logger.info('checkup', `DELETE /checkups/custom/${req.params.id} - deleted`);
    res.json({ code: 0, data: null, message: 'success' });
  } catch (e) {
    logger.error('checkup', `DELETE /checkups/custom/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '删除自定义产检失败，请稍后重试' });
  }
}));

router.put('/checkups/custom/:id/complete', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    logger.info('checkup', `PUT /checkups/custom/${req.params.id}/complete`);
    const existing = await db.queryOne('SELECT id FROM custom_checkup WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '记录不存在' });
    await db.run('UPDATE custom_checkup SET is_completed = 1, updated_at = datetime(\'now\') WHERE id = ?', [req.params.id]);
    const row = await db.queryOne('SELECT * FROM custom_checkup WHERE id = ?', [req.params.id]);
    logger.info('checkup', `PUT /checkups/custom/${req.params.id}/complete - marked as completed`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `PUT /checkups/custom/:id/complete error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '更新自定义产检失败，请稍后重试' });
  }
});

// 取消完成（给「标记完成」误按兜底）。只把 is_completed 改回 0，记录本身保留，随时可以再标记回来。
router.put('/checkups/custom/:id/uncomplete', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    logger.info('checkup', `PUT /checkups/custom/${req.params.id}/uncomplete`);
    const existing = await db.queryOne('SELECT id FROM custom_checkup WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '记录不存在' });
    await db.run('UPDATE custom_checkup SET is_completed = 0, updated_at = datetime(\'now\') WHERE id = ?', [req.params.id]);
    const row = await db.queryOne('SELECT * FROM custom_checkup WHERE id = ?', [req.params.id]);
    logger.info('checkup', `PUT /checkups/custom/${req.params.id}/uncomplete - marked as not completed`);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    logger.error('checkup', `PUT /checkups/custom/:id/uncomplete error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '更新自定义产检失败，请稍后重试' });
  }
});

const ALLOWED_REPORT_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf'];
const REPORT_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.heic', '.heif', '.pdf'];

const REPORTS_DIR = path.join(CHECKUP_BASE, 'reports');

router.post('/checkups/:id/reports', uploadSingle('file'), async (req, res) => {
  const staged = [];
  try {
    if (!_isSafeOwnerId(req.params.id)) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    }
    if (!req.file) return res.json({ code: 1001, data: null, message: '请上传文件' });
    logger.info('checkup', `POST /checkups/${req.params.id}/reports - file=${_logText(req.file.originalname, 120)}, mime=${_logText(req.file.mimetype, 60)}, size=${req.file.size}`);
    if (!_isAllowedUpload(req.file, ALLOWED_REPORT_MIMES, REPORT_EXTS)) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: `不支持的文件类型(${_logText(req.file.mimetype || '未知', 40)})，仅支持图片(JPEG/PNG/WebP/HEIC)和PDF` });
    }
    const body = req.body || {};
    if (!body.checkup_type || !body.report_category) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: '缺少checkup_type或report_category字段' });
    }
    const checkup_type = _cleanText(body.checkup_type, 64, false);
    const report_category = _cleanText(body.report_category, 64, false);
    const subRaw = body.sub_item;
    const sub_item = subRaw == null || subRaw === '' ? null : _cleanText(subRaw, 100, false);
    if (!checkup_type || !report_category || (subRaw != null && subRaw !== '' && !sub_item)) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: 'checkup_type / report_category / sub_item 格式不正确' });
    }
    const ext = path.extname(req.file.originalname);
    // 只按扩展名/mime 收 PDF 不够：改了后缀的任意二进制会一路入库，直到「检查单合集」
    // 导出时才静默降级成占位页，用户还以为是导出坏了。这里在落盘前挡住。
    const looksPdf = ext.toLowerCase() === '.pdf'
      || String(req.file.mimetype || '').toLowerCase() === 'application/pdf';
    if (looksPdf && !reportMeta.isRealPdf(req.file.path)) {
      _dropUploaded(req);
      return res.json({ code: 1001, data: null, message: 'PDF 文件内容无效，请确认是完整的 PDF 文档' });
    }
    // 🔴 2026-12-11：落盘名改为可读（项目/分类 + 日期 + 原文件名 + 随机后缀）。
    //    原来是裸 uuid —— 库里的 filename 是原名，但用户在 NAS/备份里只看到 uuid，
    //    完全认不出哪张图属于哪个产检项目（用户反馈原话）。
    const filename = reportMeta.buildStoredName(req.file.originalname, sub_item || report_category, ext);
    const reportDir = path.join(CHECKUP_BASE, req.params.id, 'reports');
    if (!fs.existsSync(reportDir)) fs.mkdirSync(reportDir, { recursive: true });
    const destPath = path.join(reportDir, filename);
    // 跨挂载点时 rename 会 EXDEV（同上）
    moveFileSync(req.file.path, destPath);
    // 产检报告/照片是孕期隐私：落盘后收紧权限（Linux 生效，Windows 静默）
    try { fs.chmodSync(destPath, 0o600); } catch (e) { /* ignore */ }
    staged.push(destPath);
    // HEIC/HEIF 报告：转成 JPEG 再入库（否则浏览器显示不出来；转码失败保留原图，不阻断上传）
    let reportPath = destPath;
    let reportName = reportMeta.decodeUploadFilename(req.file.originalname);
    let reportType = ext.slice(1);
    let reportMime = req.file.mimetype;
    let reportSize = req.file.size;
    if (heic.isHeicFile(destPath)) {
      const conv = await mediaExec.convertHeic(destPath);
      if (conv.ok) {
        reportPath = conv.jpegPath;
        // 🔴 2026-12-11：展示名不能再用盘名（`项目_日期_原名_随机8位.jpg`）。
        //    那是给人认盘用的，带随机后缀；界面/下载名要回到用户的原名，只换扩展名。
        reportName = reportMeta.displayNameAfterConvert(req.file.originalname, '.jpg');
        reportType = 'jpg';
        reportMime = 'image/jpeg';
        try { reportSize = fs.statSync(reportPath).size; } catch (e) {}
        logger.info('checkup', `报告 HEIC 已转 JPEG: ${path.basename(destPath)} → ${reportName}`);
      } else {
        logger.warn('checkup', `报告 HEIC 转码失败（保留原图）: ${conv.error}`);
      }
    }
    staged.push(reportPath);
    const id = db.generateId();
    // updated_at 必须显式写：SCHEMA 里的 DEFAULT 只对**新建库**生效，老库是 ALTER 补的列、没有默认值。
    // 少了它这条报告 updated_at 是 NULL，增量拉取（updated_at >= since）永远挑不到，手机端看不见。
    await db.run(
      `INSERT INTO checkup_report (id, checkup_id, file_path, filename, file_type, mime_type, file_size, checkup_type, report_category, sub_item, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [id, req.params.id, reportPath, reportName, reportType, reportMime, reportSize, checkup_type, report_category, sub_item || null]
    );
    const row = await db.queryOne('SELECT * FROM checkup_report WHERE id = ?', [id]);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    _cleanupStaged(staged);
    _dropUploaded(req);
    logger.error('checkup', `POST /checkups/:id/reports error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '报告保存失败，请稍后重试' });
  }
});

router.get('/checkups/:id/reports', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    const rawType = req.query.checkup_type;
    const checkupType = rawType ? _cleanText(rawType, 64, false) : null;
    if (rawType && !checkupType) return res.json({ code: 1001, data: null, message: 'checkup_type 格式不正确' });
    let where = 'WHERE checkup_id = ?';
    const params = [req.params.id];
    if (checkupType) { where += ' AND checkup_type = ?'; params.push(checkupType); }
    const rows = await db.queryAll(`SELECT * FROM checkup_report ${where} ORDER BY created_at DESC`, params);
    // 读时归一（不写库）：① 历史子项旧名 → 现名；② 附件种类 / MIME / 体积。
    // 前端缩略图判定以前写死 file_type === 'image'，而库里存的是扩展名 ⇒ 恒假。
    // 这里补 is_image / is_pdf / kind，且不覆盖 file_type 原值（迁移护栏直接查表断言 jpg）。
    rows.forEach(r => {
      normalizeReportSubItem(r); reportMeta.normalizeReportRow(r);
      // 已识别过的报告直接带上结构化字段：打开预览弹窗不用再等一次请求（无 OCR 文本的旧记录不附加）
      if (r.ocr_status === 'done' && typeof r.ocr_text === 'string') {
        try {
          const ex = ocrFields.extractFields(r.ocr_text);
          r.ocr_fields = ex.items;
          r.ocr_record_date = ex.record_date;
        } catch (e) { r.ocr_fields = []; r.ocr_record_date = null; }
      }
    });
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    logger.error('checkup', `GET /checkups/:id/reports error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取报告列表失败，请稍后重试' });
  }
});

// ---------------------------------------------------------------------------
// 记录单 OCR（2026-12-23）—— 在 NAS 本地把检查单图片识别成文字，不上云。
//
//   POST /api/v1/checkups/reports/:id/ocr[?force=1]
//
// 路径与 DELETE /checkups/reports/:id、GET /checkups/reports/:id/download 同形（只凭报告 id）。
// 【为什么是同步返回、不挂长任务心跳】
//   2 核 NAS 上单张图片 10–60s、多页扫描 PDF 每页约 4–6s（子进程默认超时 240s），离 300s 的网关读超时还有富余；
//   同步请求最简单，也省得在前端做任务轮询。识别完写回 checkup_report.ocr_text，
//   下次点开直接命中缓存（不重新跑），?force=1 才重跑。
// 2026-12-25：支持 PDF 记录单（kind='pdf'）——数字版读文字层，扫描页渲染后走同一套 OCR；响应带 engine
//   （pdf-text / pdf-ocr / pdf-hybrid / image-ocr）与页数，日志记录引擎/字数/耗时便于排查。
// 【为什么放路由里而不是 service】
//   只有这一个调用方；子进程纪律（一次性子进程 + 串行队列 + 超时）全在
//   services/media-exec.js 的 runOcr 里，路由只做归属校验与结果落库。
// 【失败口径】内容问题（格式不支持/太大/超时）给具体中文提示；
//   其余（模型缺失/子进程起不来）只给笼统提示，细节进日志，不把服务端路径回给客户端。
// ---------------------------------------------------------------------------
const _ocrInflight = new Map(); // reportId -> Promise：同一份报告并发点两次只跑一次

function _ocrUserMessage(reason) {
  const msg = String(reason || '');
  if (/^暂不支持|^图片超过|^图片解码失败|^图片分辨率过大/.test(msg)) return msg;
  // PDF 明确的中文原因（超限/损坏/加密/无页面/空文件/渲染失败）原样告诉用户；内部错误如「PDF 识别组件加载失败」不外泄
  if (/^PDF (?:超过|文件无法打开|文件为空|没有可识别的页面|页面渲染失败)/.test(msg) || /^该 PDF/.test(msg)) return msg;
  if (/超时/.test(msg)) return '识别超时，请稍后重试或换一张更小的图片';
  return '识别失败，请稍后重试';
}

router.post('/checkups/reports/:id/ocr', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    const report = await db.queryOne('SELECT * FROM checkup_report WHERE id = ?', [req.params.id]);
    if (!report) return res.json({ code: 1001, data: null, message: '报告不存在' });

    const meta = reportMeta.classifyReport(report);
    if (meta.kind !== 'image' && meta.kind !== 'pdf') {
      return res.json({ code: 1001, data: null, message: '目前只支持图片或 PDF 记录单识别' });
    }
    const force = req.query.force === '1';
    // 缓存命中看「done + 文本是字符串」而不是「文本非空」：空图识别结果就是 ''，
    // 若按真值判断，每次点开都会把空图重跑一遍 OCR（done 却永远命中不了缓存）。
    if (!force && report.ocr_status === 'done' && typeof report.ocr_text === 'string') {
      const ex = ocrFields.extractFields(report.ocr_text);
      return res.json({ code: 0, data: { text: report.ocr_text, at: report.ocr_at || null, cached: true, fields: ex.items, record_date: ex.record_date }, message: 'success' });
    }

    const resolvedPath = path.resolve(report.file_path);
    // 路径锚定：与下载接口同一道闸（file_path 可能被 import/restore 投毒成任意路径）
    if (!pathGuard.isAllowed(resolvedPath) || !fs.existsSync(resolvedPath)) {
      return res.json({ code: 1001, data: null, message: '报告原件不存在' });
    }

    let job = _ocrInflight.get(report.id);
    // owner = 真正把这次 OCR 跑起来的那一个请求：只有它负责落库 + 记日志；
    // 并发跟跑的请求拿同一份结果原样返回即可（否则同一次识别会写两遍库、打两条「完成」日志）。
    let owner = false;
    if (!job) {
      owner = true;
      job = mediaExec.runOcr(resolvedPath, { kind: meta.kind }).finally(() => { _ocrInflight.delete(report.id); });
      _ocrInflight.set(report.id, job);
    }
    const r = await job;
    if (!r || !r.ok) {
      const reason = (r && r.reason) || 'unknown';
      if (owner) {
        logger.warn('checkup', `报告 OCR 失败 ${report.id}: ${reason}`);
        try {
          // 只在还没有成功文本时记 failed：force 重跑失败不覆盖上一次的好结果
          await db.run(
            "UPDATE checkup_report SET ocr_status = 'failed', ocr_at = datetime('now') WHERE id = ? AND (ocr_text IS NULL OR ocr_text = '')",
            [report.id]
          );
        } catch (e) { /* 状态写失败不影响返回 */ }
      }
      return res.json({ code: 1001, data: null, message: _ocrUserMessage(reason) });
    }
    const text = String(r.text || '');
    if (owner) {
      await db.run(
        "UPDATE checkup_report SET ocr_text = ?, ocr_status = 'done', ocr_at = datetime('now') WHERE id = ?",
        [text, report.id]
      );
      const engineName = r.engine || (meta.kind === 'pdf' ? 'pdf-text' : 'image-ocr');
      logger.info('checkup', `报告 OCR 完成 ${report.id}: engine=${engineName} pages=${r.pages || 1} ${text.length} 字, ${r.ms || 0}ms`);
    }
    const ex = ocrFields.extractFields(text);
    const engineName = r.engine || (meta.kind === 'pdf' ? 'pdf-text' : 'image-ocr');
    res.json({
      code: 0,
      data: {
        text, lines: r.lines || [], ms: r.ms || 0, cached: false,
        engine: engineName, pages: r.pages || null, page_count: r.page_count || null, raster_pages: r.raster_pages || null,
        fields: ex.items, record_date: ex.record_date,
      },
      message: 'success',
    });
  } catch (e) {
    logger.warn('checkup', `POST /checkups/reports/:id/ocr error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '识别失败，请稍后重试' });
  }
});

router.get('/checkups/reports/:id/download', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.status(400).json({ code: 1001, data: null, message: '无效的ID格式' });
    const report = await db.queryOne('SELECT * FROM checkup_report WHERE id = ?', [req.params.id]);
    if (!report || !report.file_path) return res.status(404).json({ code: 1001, data: null, message: '报告不存在' });
    const resolvedPath = path.resolve(report.file_path);
    // 路径锚定：库里的 file_path 可能被 import/restore 投毒成任意绝对路径，拒绝越界读取
    if (!pathGuard.isAllowed(resolvedPath)) {
      return res.status(403).json({ code: 1001, data: null, message: '不允许访问该路径' });
    }
    if (!fs.existsSync(resolvedPath)) return res.status(404).json({ code: 1001, data: null, message: '文件不存在' });

    const meta = reportMeta.classifyReport(report);
    // 三种口径：
    //   ?download=1 → 一定下载（预览弹窗里的「下载原件」）
    //   ?preview=1  → 请求 inline，交给浏览器内置 PDF 阅读器 / <img>
    //   都不带      → 保持既有语义（图片 inline、其它 attachment），老前端不会突然改行为
    // ⚠️ 只有白名单种类 + 白名单 MIME 才允许 inline；SVG / octet-stream 永远 attachment。
    const forceDownload = req.query.download === '1';
    const inline = !forceDownload && reportMeta.canInline(meta)
      && (req.query.preview === '1' || meta.kind === 'image');

    res.setHeader('Content-Disposition', reportMeta.contentDisposition(report.filename, inline));
    res.setHeader('Content-Type', meta.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    // 兜底：历史数据/手工放进 NAS 的可执行文档，也不许以页面身份打开
    if (/\.(svgz?|html?|xhtml|xml|js|mjs)$/i.test(resolvedPath)) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    // 私人医疗报告不该被共享缓存存一年；删除后仍命中旧缓存也不合适。
    // 家庭 Web 会话强制不缓存：踢出/改密/退出后不能凭浏览器缓存继续查看报告；网关/桌面端保持 1 小时缓存。
    res.setHeader('Cache-Control', req._webChannel ? 'private, no-store' : 'private, max-age=3600');
    res.sendFile(resolvedPath);
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.delete('/checkups/reports/:id', async (req, res) => {
  try {
    if (!_isSafeOwnerId(req.params.id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    const report = await db.queryOne('SELECT * FROM checkup_report WHERE id = ?', [req.params.id]);
    if (!report) return res.json({ code: 1001, data: null, message: '报告不存在' });
    _deleteReportFile(report.file_path);
    await db.run('DELETE FROM checkup_report WHERE id = ?', [req.params.id]);
    res.json({ code: 0, data: null, message: 'success' });
  } catch (e) {
    logger.error('checkup', `DELETE /checkups/reports/:id error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '删除报告失败，请稍后重试' });
  }
});

// /files/browse 列表里展示的扩展名（图片 + PDF；from-nas 另用 REPORT_EXTS 校验上传口径）
const NAS_BROWSE_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.gif', '.bmp', '.pdf'];

router.get('/files/browse', async (req, res) => {
  try {
    // 查询串已由 Express 解码过一次（前端 axios 的 params 也只编码一次），这里不能再 decodeURIComponent：
    // 二次解码（P3-58）会把目录名里合法的 '%'（如「100%done」）当转义序列抛 URIError: URI malformed，
    // 也会把字面 '%20' 的目录名解错。重复的 ?path=a&path=b 会被解成数组，直接按虚拟根处理。
    let reqPath = req.query.path;
    if (typeof reqPath !== 'string' || reqPath === '') reqPath = '/';
    const normalized = path.normalize(reqPath).replace(/\\/g, '/');

    // 根目录：作为虚拟入口，只列当前进程能真正列出的授权目录/共享目录（见 _explicitNasRoots 注释）；
    // 避免把 /vol1 这类无权限卷根摆出来误导用户。
    if (normalized === '/' || normalized === '.') {
      const explicit = _explicitNasRoots();
      const candidates = explicit.length ? explicit : _nasRoots();
      const entries = candidates
        .filter(_canListNasDir)
        .map(p => ({
          name: p.split('/').filter(Boolean).pop() || p,
          path: p,
          type: 'dir',
          size: null,
          mtime: null,
        }));
      return res.json({ code: 0, data: { path: '/', parent: null, entries }, message: 'success' });
    }

    // 顺序（2026-12-25 审查同步）：先字面白名单 → stat 区分「无权限 / 不存在」→ realpath 复判软链，
// 不再把授权目录内不存在的子目录误报成「路径不在允许范围内」。
    if (!_isNasLexicallySafe(normalized)) {
      return res.json({ code: 1001, data: null, message: '路径不在允许范围内' });
    }
    // stat 失败：无权限回授权引导；不存在 / 悬挂链接回「目录不存在」；不把 Node 原始错误（带绝对路径）回给客户端
    let dirStat = null;
    try { dirStat = fs.statSync(normalized); } catch (e) {
      if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
        return res.json({ code: 1001, data: null, message: NAS_PERM_DENIED_MSG });
      }
      return res.json({ code: 1001, data: null, message: '目录不存在' });
    }
    if (!dirStat || !dirStat.isDirectory()) {
      return res.json({ code: 1001, data: null, message: '目录不存在' });
    }
    if (!_isNasPathSafe(normalized)) {
      return res.json({ code: 1001, data: null, message: '路径不在允许范围内' });
    }
    // 父目录：显式授权根/共享根的上一层回虚拟根 '/'，卷根（如 /vol1）的上一层也回虚拟根
    // （不能拼出 /vol1/@appshare 这类未授权目录，否则点「上层」报无权限且回不去/越出授权目录）
    const parentPath = nasMedia.parentOf(normalized);
    const entries = [];
    for (const dirent of fs.readdirSync(normalized, { withFileTypes: true })) {
      if (dirent.name.startsWith('.')) continue;
      const isDir = dirent.isDirectory();
      if (!isDir) {
        const ext = path.extname(dirent.name).toLowerCase();
        if (!NAS_BROWSE_EXTS.includes(ext)) continue;
      }
      const entryPath = path.join(normalized, dirent.name);
      // 逐条 stat 兜底（P3-58）：坏软链 / 悬挂 junction（如共享目录里残留的 gone.jpg → 目标已删）
      // / 无权限目标都会在这里抛 ENOENT/EACCES。以前整页 .map 直接 statSync，一条坏条目就让
      // 整个目录回 1001 + Node 原始错误（带服务端绝对路径），「从 NAS 添加报告」整个目录打不开。
      // 这类条目本来就打不开也导不进（from-nas 会回「NAS源文件不存在」），跳过即可。
      let st = null;
      try { st = fs.statSync(entryPath); } catch (e) { continue; }
      entries.push({
        name: dirent.name,
        path: entryPath.replace(/\\/g, '/'),
        type: isDir ? 'dir' : 'file',
        size: isDir ? null : st.size,
        mtime: st.mtime.getTime(),
      });
    }
    res.json({ code: 0, data: { path: normalized, parent: normalized === '/' ? null : parentPath, entries }, message: 'success' });
  } catch (e) {
    // 读目录失败（EACCES/EPERM/IO 等）只进日志：Node 原始错误带服务端绝对路径，不回给客户端（P3-58）
    logger.warn('checkup', `/files/browse 读取失败 [${e.code || 'ERR'}]: ${e.message}`);
    res.json({ code: 1001, data: null, message: (e && (e.code === 'EACCES' || e.code === 'EPERM')) ? NAS_PERM_DENIED_MSG : '目录读取失败' });
  }
});

router.post('/checkups/:id/reports/from-nas', parseFromNasFields, async (req, res) => {
  const staged = [];
  try {
    if (!_isSafeOwnerId(req.params.id)) {
      return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    }
    const body = req.body || {};
    const { nas_path: rawNasPath, checkup_type: rawCheckupType, report_category: rawReportCategory, sub_item: rawSubItem } = body;
    if (!rawNasPath || !rawCheckupType || !rawReportCategory) {
      return res.json({ code: 1001, data: null, message: '缺少必填字段' });
    }
    // 类型校验（P3-56）：nas_path=123 之类非字符串会让 path.normalize 抛 Node 内部 TypeError，
    // 原文（The "path" argument must be of type string…）会经 catch 直接回给客户端。
    if (typeof rawNasPath !== 'string' || typeof rawCheckupType !== 'string' || typeof rawReportCategory !== 'string'
      || (rawSubItem != null && typeof rawSubItem !== 'string')) {
      return res.json({ code: 1001, data: null, message: '字段类型不正确' });
    }
    const nas_path = _cleanText(rawNasPath, 4096, false);
    const checkup_type = _cleanText(rawCheckupType, 64, false);
    const report_category = _cleanText(rawReportCategory, 64, false);
    const sub_item = rawSubItem == null || rawSubItem === '' ? null : _cleanText(rawSubItem, 100, false);
    if (!nas_path || !checkup_type || !report_category || (rawSubItem != null && rawSubItem !== '' && !sub_item)) {
      return res.json({ code: 1001, data: null, message: '字段格式不正确或内容过长' });
    }
    const normalized = path.normalize(nas_path).replace(/\\/g, '/');
    if (!_isNasPathSafe(normalized)) {
      return res.json({ code: 1001, data: null, message: 'NAS路径不在允许范围内' });
    }
    if (!fs.existsSync(normalized)) {
      return res.json({ code: 1001, data: null, message: 'NAS源文件不存在' });
    }
    const stat = fs.statSync(normalized);
    // 只收普通文件（P3-56）：目录/管道/设备伪装成 xxx.jpg 时，目录会被 copyFileSync 抛
    // EISDIR/EPERM——原始错误带源与目标的服务端绝对路径，经 catch 直接回给客户端；
    // Linux 上若是指名 FIFO，同步 copyFileSync 还会一直阻塞事件循环。
    if (!stat.isFile()) {
      return res.json({ code: 1001, data: null, message: 'NAS源路径不是普通文件' });
    }
    const ext = path.extname(nas_path);
    // from-nas 没有经过 multer，不能只靠 /files/browse 的过滤：客户端可以直接 POST 任意路径。
    // 与本地上传保持同一份扩展名白名单 + 同一份 PDF 文件头校验。
    if (!REPORT_EXTS.includes(ext.toLowerCase())) {
      return res.json({ code: 1001, data: null, message: '不支持的文件类型，仅支持图片和 PDF' });
    }
    if (ext.toLowerCase() === '.pdf' && !reportMeta.isRealPdf(normalized)) {
      return res.json({ code: 1001, data: null, message: 'PDF 文件内容无效，请确认是完整的 PDF 文档' });
    }
    // 与 /reports 同一份可读落盘名口径（2026-12-11），别让「NAS 导入」这批继续是裸 uuid
    const filename = reportMeta.buildStoredName(path.basename(nas_path), sub_item || report_category, ext);
    const destPath = path.join(REPORTS_DIR, filename);
    _ensureDir(REPORTS_DIR);
    try {
      fs.copyFileSync(normalized, destPath);
    } catch (e) {
      // fs 原始错误带源/目标绝对路径，只进日志；前端只给可读文案（P3-56）
      logger.warn('checkup', `from-nas 复制失败 [${e.code || 'ERR'}]: ${e.message}`);
      _cleanupStaged([destPath]); // 半截目标文件不留成孤儿
      return res.json({ code: 1001, data: null, message: 'NAS文件复制失败，请检查权限或磁盘空间后重试' });
    }
    // 产检报告/照片是孕期隐私：落盘后收紧权限（Linux 生效，Windows 静默）
    try { fs.chmodSync(destPath, 0o600); } catch (e) { /* ignore */ }
    staged.push(destPath);
    const mimeMap = MIME_BY_EXT; // MIME 映射统一来自 services/media-types
    // HEIC/HEIF 报告：转成 JPEG 再入库（否则浏览器显示不出来；转码失败保留原图，不阻断导入）
    let reportPath = destPath;
    let reportName = path.basename(nas_path);
    let reportType = ext.slice(1);
    let reportMime = mimeMap[ext.toLowerCase()] || 'application/octet-stream';
    let reportSize = stat.size;
    if (heic.isHeicFile(destPath)) {
      const conv = await mediaExec.convertHeic(destPath);
      if (conv.ok) {
        reportPath = conv.jpegPath;
        // 同一口径：展示名回原名（只换扩展名），盘名仍是上面 buildStoredName 的产物
        reportName = reportMeta.displayNameAfterConvert(path.basename(nas_path), '.jpg');
        reportType = 'jpg';
        reportMime = 'image/jpeg';
        try { reportSize = fs.statSync(reportPath).size; } catch (e) {}
        logger.info('checkup', `从 NAS 导入的 HEIC 报告已转 JPEG: ${path.basename(destPath)} → ${reportName}`);
      } else {
        logger.warn('checkup', `从 NAS 导入的 HEIC 报告转码失败（保留原图）: ${conv.error}`);
      }
    }
    staged.push(reportPath);
    const id = db.generateId();
    // updated_at 必须显式写：SCHEMA 里的 DEFAULT 只对**新建库**生效，老库是 ALTER 补的列、没有默认值。
    // 少了它这条报告 updated_at 是 NULL，增量拉取（updated_at >= since）永远挑不到，手机端看不见。
    await db.run(
      `INSERT INTO checkup_report (id, checkup_id, file_path, filename, file_type, mime_type, file_size, checkup_type, report_category, sub_item, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [id, req.params.id, reportPath, reportName, reportType, reportMime, reportSize, checkup_type, report_category, sub_item || null]
    );
    const row = await db.queryOne('SELECT * FROM checkup_report WHERE id = ?', [id]);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    _cleanupStaged(staged);
    logger.error('checkup', `POST /checkups/:id/reports/from-nas error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '从 NAS 导入报告失败，请稍后重试' });
  }
});

// ========== 产检检查结果（文字结论 + 数值项，2026-12-23 用户反馈 4） ==========
// 背景：产检页（时间表）此前只能标完成 / 传报告图片，抽血这些检查没地方填数值与结论。
// 存储复用既有两张表（都已在备份 / 导出白名单里，不改 schema、不做迁移）：
//   · 文字结论：标准产检条目存 prenatal_checkup.notes —— 必须保留「从产检时间表标记完成… [cs_00X]」
//     身份标记（checkup-identity 用它认领完成状态），所以结果文字用换行 + 【检查结果】后缀拼在后面；
//     自定义产检条目也走同一个后缀：custom_checkup.notes 原先存的是用户建条目时写的「检查备注」，
//     直接覆盖会丢备注 —— 统一把结果接在备注后面，备注原样保留。
//   · 数值项：lab_result（checkup_id / category / item_name / value / unit / status）。
//     ⚠️ 排期 id（cs_001）在不同孕期档案里会复用，lab_result 统一存 `${pregnancy_id}::${checkup_id}`
//     做隔离，避免二胎时抽血数值串到一胎上；接口对外仍只认 item id + pregnancy_id。
const RESULT_SCHEDULE_FILE = path.join(config.ASSETS_DIR, 'checkup_schedule.json');
let _resultScheduleCache = null;
let _resultScheduleMtime = -1;
function _getResultScheduleItems() {
  try {
    const mtime = fs.existsSync(RESULT_SCHEDULE_FILE) ? fs.statSync(RESULT_SCHEDULE_FILE).mtimeMs : 0;
    if (_resultScheduleCache && _resultScheduleMtime === mtime) return _resultScheduleCache;
    let items = [];
    if (mtime) {
      const parsed = JSON.parse(fs.readFileSync(RESULT_SCHEDULE_FILE, 'utf-8'));
      if (Array.isArray(parsed)) items = parsed;
    }
    _resultScheduleCache = items;
    _resultScheduleMtime = mtime;
    return items;
  } catch (e) {
    logger.warn('checkup', 'load checkup_schedule.json for result failed, fallback to cache', e && e.message);
    return _resultScheduleCache || [];
  }
}
function _findResultScheduleItem(id) {
  return _getResultScheduleItems().find(it => it && it.id === id) || null;
}
const RESULT_SUFFIX = '\n【检查结果】';
function _extractScheduleResultText(notes) {
  const s2 = String(notes || '');
  const i = s2.indexOf(RESULT_SUFFIX);
  return i >= 0 ? s2.slice(i + RESULT_SUFFIX.length) : '';
}
function _stripScheduleResultSuffix(notes) {
  const s2 = String(notes || '');
  const i = s2.indexOf(RESULT_SUFFIX);
  return i >= 0 ? s2.slice(0, i) : s2;
}
/** 保留原有备注 / 身份标记，只替换【检查结果】后面的结果文字；先剥掉旧结果避免重复叠加 */
function _composeResultNotes(baseNotes, resultText) {
  const base = _stripScheduleResultSuffix(baseNotes);
  if (!resultText) return base || null;
  return base + RESULT_SUFFIX + resultText;
}
function _isCustomCheckupId(id) {
  return UUID_REGEX.test(String(id || ''));
}
function _labScopeKey(pregnancyId, checkupId) {
  return `${pregnancyId}::${checkupId}`;
}
function _labResultToDto(r) {
  return {
    id: r.id,
    category: r.category,
    name: r.item_name,
    value: r.value,
    unit: r.unit || '',
    reference_min: r.reference_min,
    reference_max: r.reference_max,
    status: r.status || 'normal',
  };
}
/** 校验并归一数值项列表：整行空白忽略；有名称没数值 / 没名称有数值都算错误（明确报给用户，不静默丢） */
function _sanitizeResultLabs(raw) {
  if (raw == null) return { list: [] };
  if (!Array.isArray(raw)) return { error: '数值项格式不正确' };
  if (raw.length > 60) return { error: '数值项最多 60 条' };
  const list = [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) return { error: `第 ${i + 1} 行格式不正确` };
    const rawName = it.name != null ? it.name : it.item_name;
    if (rawName != null && typeof rawName !== 'string' && typeof rawName !== 'number') {
      return { error: `第 ${i + 1} 行项目名称格式不正确` };
    }
    const name = rawName == null ? '' : (_cleanText(String(rawName), 40, false) || '');
    // 只认数字或非空数字字符串（不接受 true / [] 这类 Number() 会强转成 0/1 的值）
    const rawVal = it.value;
    const valueNum = typeof rawVal === 'number'
      ? rawVal
      : (typeof rawVal === 'string' && rawVal.trim() !== '' && /^[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(rawVal.trim()) ? Number(rawVal.trim()) : NaN);
    const hasValue = Number.isFinite(valueNum);
    if (!name && !hasValue) continue;
    if (!name) {
      if (rawName != null && String(rawName).trim()) return { error: `第 ${i + 1} 行项目名称过长或含非法字符（最多 40 字）` };
      return { error: `第 ${i + 1} 行缺少项目名称` };
    }
    if (!hasValue) return { error: `「${name}」还没填有效数值` };
    if (Math.abs(valueNum) > 1e12) return { error: `「${name}」数值超出范围` };
    const unitRaw = it.unit;
    let unit = '';
    if (unitRaw != null && unitRaw !== '') {
      if (typeof unitRaw !== 'string' && typeof unitRaw !== 'number') return { error: `「${name}」单位格式不正确` };
      unit = _cleanText(String(unitRaw), 20, false) || '';
      if (!unit) return { error: `「${name}」单位过长或含非法字符（最多 20 字）` };
    }
    const categoryRaw = it.category;
    let category = '检查结果';
    if (categoryRaw != null && categoryRaw !== '') {
      if (typeof categoryRaw !== 'string' && typeof categoryRaw !== 'number') return { error: `「${name}」分类格式不正确` };
      const cleanedCat = _cleanText(String(categoryRaw), 40, false);
      if (!cleanedCat) return { error: `「${name}」分类过长或含非法字符（最多 40 字）` };
      category = cleanedCat;
    }
    const statusRaw = typeof it.status === 'string' || typeof it.status === 'number' ? String(it.status).trim() : '';
    const status = ['normal', 'high', 'low', 'abnormal'].includes(statusRaw) ? statusRaw : 'normal';
    list.push({ name, value: valueNum, unit: unit || null, category, status });
  }
  if (list.length > 60) return { error: '数值项最多 60 条' };
  return { list };
}
function _findScheduleResultRow(rows, itemId, item) {
  return (rows || []).find((row) => {
    if (!checkupIdentity.tagIdsOf(row.notes).includes(itemId)) return false;
    return !item || checkupIdentity.tagIsFresh(row, item);
  }) || null;
}
async function _loadCheckupResultData(pregnancyId, id) {
  const scopeKey = _labScopeKey(pregnancyId, id);
  const labRows = await db.queryAll(
    'SELECT id, category, item_name, value, unit, reference_min, reference_max, status FROM lab_result WHERE checkup_id = ? ORDER BY created_at ASC, id ASC',
    [scopeKey]
  );
  let row = null;
  let resultText = '';
  let checkupDate = null;
  if (_isCustomCheckupId(id)) {
    row = await db.queryOne('SELECT id, notes, checkup_date, is_completed FROM custom_checkup WHERE id = ? AND pregnancy_id = ?', [id, pregnancyId]);
    if (row) {
      resultText = _extractScheduleResultText(row.notes);
      checkupDate = row.checkup_date || null;
    }
  } else {
    const item = _findResultScheduleItem(id);
    const rows = await db.queryAll(
      'SELECT * FROM prenatal_checkup WHERE pregnancy_id = ? AND notes LIKE ? ORDER BY updated_at DESC',
      [pregnancyId, '%' + checkupIdentity.MARK + '%']
    );
    row = _findScheduleResultRow(rows, id, item);
    if (row) {
      resultText = _extractScheduleResultText(row.notes);
      checkupDate = row.checkup_date || null;
    }
  }
  return {
    row,
    result_text: resultText,
    checkup_date: checkupDate,
    completed: !!(row && Number(row.is_completed) === 1),
    // 没有归属记录时数值项按孤儿处理不返回（避免删掉记录后残留数值还挂在排期卡上）
    labs: row ? labRows.map(_labResultToDto) : [],
  };
}

// 列表摘要：一次取回当前孕期所有产检项的「有没有填结果 / 摘要 / 数值项数量」，
// 让产检页刷新后卡片也能直接显示「查看/修改 + 摘要」，不用逐项发请求。
router.get('/checkups/results', async (req, res) => {
  try {
    const rawPid = req.query.pregnancy_id;
    const pregnancyId = _cleanId(rawPid, 128);
    if (!rawPid) return res.json({ code: 1001, data: null, message: '缺少 pregnancy_id' });
    if (!pregnancyId) return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });
    const items = Object.create(null);
    const labCounts = Object.create(null);
    const prefix = `${pregnancyId}::`;
    const labRows = await db.queryAll(
      'SELECT checkup_id, COUNT(*) AS n FROM lab_result WHERE checkup_id LIKE ? GROUP BY checkup_id',
      [prefix + '%']
    );
    for (const r of (Array.isArray(labRows) ? labRows : [])) {
      if (!r || typeof r !== 'object') continue;
      const key = String(r.checkup_id || '');
      if (key.startsWith(prefix)) {
        const itemId = key.slice(prefix.length);
        if (itemId && !DANGEROUS_KEYS.has(itemId)) labCounts[itemId] = Number(r.n) || 0;
      }
    }
    const putSummary = (itemId, notes, checkupDate) => {
      if (!itemId || DANGEROUS_KEYS.has(itemId) || items[itemId]) return;
      const text = _extractScheduleResultText(notes);
      const labsCount = labCounts[itemId] || 0;
      if (text.trim() || labsCount > 0) {
        items[itemId] = { result_text: text, checkup_date: checkupDate || null, labs_count: labsCount };
      }
    };
    const customRows = await db.queryAll(
      'SELECT id, notes, checkup_date FROM custom_checkup WHERE pregnancy_id = ?',
      [pregnancyId]
    );
    for (const r of (Array.isArray(customRows) ? customRows : [])) if (r && typeof r === 'object') putSummary(r.id, r.notes, r.checkup_date);
    const schedRows = await db.queryAll(
      'SELECT notes, checkup_date, checkup_type, gestational_week FROM prenatal_checkup WHERE pregnancy_id = ? AND notes LIKE ? ORDER BY updated_at DESC',
      [pregnancyId, '%' + checkupIdentity.MARK + '%']
    );
    const scheduleById = Object.create(null);
    for (const s of _getResultScheduleItems()) if (s && s.id && !DANGEROUS_KEYS.has(s.id)) scheduleById[s.id] = s;
    for (const r of (Array.isArray(schedRows) ? schedRows : [])) {
      if (!r || typeof r !== 'object') continue;
      for (const tagId of checkupIdentity.tagIdsOf(r.notes)) {
        if (items[tagId]) continue;       // 同一条目多行时，最新更新的那行优先
        const item = scheduleById[tagId] || null;
        if (item && !checkupIdentity.tagIsFresh(r, item)) continue;   // 陈旧标记不认
        putSummary(tagId, r.notes, r.checkup_date);
      }
    }
    res.json({ code: 0, data: { items }, message: 'success' });
  } catch (e) {
    logger.error('checkup', `GET /checkups/results error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取检查结果摘要失败，请稍后重试' });
  }
});

router.get('/checkups/:id/result', async (req, res) => {
  try {
    const id = req.params.id;
    const rawPid = req.query.pregnancy_id;
    const pregnancyId = _cleanId(rawPid, 128);
    if (!_isSafeOwnerId(id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    if (!rawPid) return res.json({ code: 1001, data: null, message: '缺少 pregnancy_id' });
    if (!pregnancyId) return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });
    const data = await _loadCheckupResultData(pregnancyId, id);
    res.json({
      code: 0,
      data: { result_text: data.result_text, checkup_date: data.checkup_date, completed: data.completed, labs: data.labs },
      message: 'success',
    });
  } catch (e) {
    logger.error('checkup', `GET /checkups/${_logText(req.params.id, 64)}/result error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '获取检查结果失败，请稍后重试' });
  }
});

router.put('/checkups/:id/result', (req, res) => serialize(async () => {
  try {
    const id = req.params.id;
    if (!_isSafeOwnerId(id)) return res.json({ code: 1001, data: null, message: '无效的ID格式' });
    if (!_isPlainObject(req.body)) return res.json({ code: 1001, data: null, message: '请求体格式不正确' });
    const body = req.body;
    const pregnancyId = _cleanId(body.pregnancy_id, 128);
    if (!body.pregnancy_id) return res.json({ code: 1001, data: null, message: '缺少 pregnancy_id' });
    if (!pregnancyId) return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });
    let rawText = '';
    if (body.result_text != null) {
      if (typeof body.result_text !== 'string') return res.json({ code: 1001, data: null, message: 'result_text 格式不正确' });
      const cleanedText = body.result_text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ').trim();
      if (Array.from(cleanedText).length > 1000) return res.json({ code: 1001, data: null, message: '检查结果最多 1000 字' });
      rawText = cleanedText;
    }
    const dateParsed = _cleanDateValue(body.checkup_date, false);
    if (!dateParsed.ok) return res.json({ code: 1001, data: null, message: '检查日期格式不正确' });
    const dateRaw = dateParsed.value || '';
    const checked = _sanitizeResultLabs(body.labs);
    if (checked.error) return res.json({ code: 1001, data: null, message: checked.error });
    const labs = checked.list;
    const scopeKey = _labScopeKey(pregnancyId, id);

    if (_isCustomCheckupId(id)) {
      const existing = await db.queryOne('SELECT id, notes FROM custom_checkup WHERE id = ? AND pregnancy_id = ?', [id, pregnancyId]);
      if (!existing) return res.json({ code: 1001, data: null, message: '产检记录不存在' });
      // 备注是建自定义产检时用户写的，不能动：结果拼在后缀里，清空结果时自动还原成原备注
      await db.run(
        "UPDATE custom_checkup SET notes = ?, checkup_date = COALESCE(?, checkup_date), updated_at = datetime('now') WHERE id = ?",
        [_composeResultNotes(existing.notes, rawText), dateRaw || null, id]
      );
    } else {
      const item = _findResultScheduleItem(id);
      const rows = await db.queryAll(
        'SELECT * FROM prenatal_checkup WHERE pregnancy_id = ? AND notes LIKE ? ORDER BY updated_at DESC',
        [pregnancyId, '%' + checkupIdentity.MARK + '%']
      );
      const existing = _findScheduleResultRow(rows, id, item);
      if (existing) {
        const nextNotes = _composeResultNotes(existing.notes, rawText);
        if (!rawText && labs.length === 0 && Number(existing.is_completed) !== 1) {
          // 没填任何结果、也没标记完成 → 之前为填结果建的草稿行一并清掉，不留空记录
          await db.run('DELETE FROM prenatal_checkup WHERE id = ?', [existing.id]);
        } else {
          // 调用方没传日期时保留这条记录原日期（完成日期 / 上次结果日期），不能被覆盖成今天
          const keepDate = dateRaw || existing.checkup_date || config.localToday();
          await db.run(
            "UPDATE prenatal_checkup SET notes = ?, checkup_date = ?, updated_at = datetime('now') WHERE id = ?",
            [nextNotes, keepDate, existing.id]
          );
        }
      } else if (rawText || labs.length > 0) {
        // 尚未「标记完成」也要能先写结果：建一条 is_completed=0 的记录，notes 带同款身份标记，
        // 之后用户再点「标记完成」时 markComplete 会复用这行（不会多出一条重复产检）。
        const marker = `${checkupIdentity.MARK}: ${(item && item.name) || id} [${id}]`;
        const nextNotes = _composeResultNotes(marker, rawText);
        const weekStart = item && Number.isFinite(Number(item.week_start)) ? Number(item.week_start) : 0;
        await db.run(
          `INSERT INTO prenatal_checkup (id, pregnancy_id, checkup_date, gestational_week, gestational_day, checkup_type, notes, is_completed, is_recommended, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, 0, 0, datetime('now'), datetime('now'))`,
          [db.generateId(), pregnancyId, dateRaw || config.localToday(), weekStart, (item && item.name) || id, nextNotes]
        );
      }
      // 既没旧行、又什么都没填：不建空记录，下面只清空数值项即可
    }

    // 数值项整组覆盖：先删该（孕期+产检项）旧值再写新值，走写队列串行
    await db.run('DELETE FROM lab_result WHERE checkup_id = ?', [scopeKey]);
    for (const l of labs) {
      await db.run(
        `INSERT INTO lab_result (id, checkup_id, category, item_name, value, unit, reference_min, reference_max, status, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
        [db.generateId(), scopeKey, l.category, l.name, l.value, l.unit, null, null, l.status]
      );
    }
    const data = await _loadCheckupResultData(pregnancyId, id);
    logger.info('checkup', `PUT /checkups/${id}/result - saved text=${rawText.length}字 labs=${labs.length}项`);
    res.json({
      code: 0,
      data: { result_text: data.result_text, checkup_date: data.checkup_date, completed: data.completed, labs: data.labs },
      message: 'success',
    });
  } catch (e) {
    logger.error('checkup', `PUT /checkups/${_logText(req.params.id, 64)}/result error: ${_logText(e && e.message, 300)}`);
    res.json({ code: 1001, data: null, message: '保存检查结果失败，请稍后重试' });
  }
}));

router._helpers = {
  _isPlainObject,
  _cleanText,
  _cleanOptionalText,
  _cleanId,
  _cleanDateValue,
  _parseNumberField,
  _parseScalarText,
  _parseBool01,
  _logText,
  _parseCheckupPayload,
  _parseCustomPayload,
  _sanitizeResultLabs,
  _extractScheduleResultText,
  _composeResultNotes,
};

module.exports = router;
