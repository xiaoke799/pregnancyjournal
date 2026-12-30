const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { mimeOf } = require('../services/media-types');
const crypto = require('crypto');
// 用 Node 内置的 randomUUID 生成文件名，去掉第三方 uuid 包
const uuidv4 = () => crypto.randomUUID();
const logger = require('../logger');
const heic = require('../services/heic');
// 解码走**子进程**（见 services/media-exec.js）：12MP 原图在进程内解码要 200MB 临时内存，
// 且在 Node 里还不回去 —— 实测传一张就把主进程钉在 300MB（用户反馈的那个数）。
const mediaExec = require('../services/media-exec');
const videoPoster = require('../services/video-poster');
const pathGuard = require('../services/path-guard');
// 串行写队列（2026-12-11）：PUT 里是「先清同孕期其它封面，再写自己」的读-改-写，
// 两条语句之间会让出事件循环。两个请求同时设封面时，A 清完 B 清、B 再清 A…
// 最后可能一张封面都不剩。写队列把整段变成原子（probe_write_serialization 会拦）。
const { serialize } = require('../services/write-queue');
const mediaDedup = require('../services/media-dedup');
const photoTags = require('../services/photo-tags');
const { moveFileSync } = require('../services/fs-move');
// 分块上传收尾挂钩：请求头带 X-PJ-Staged-Upload 时，把攒好的文件塞进 req.file
const staged = require('../services/chunked-upload');
// 相册「从 NAS 导入」：目录浏览 + 路径白名单（与服务侧相册上传同一份扩展名口径）
const nasMedia = require('../services/nas-media');

const VIDEO_EXTS = new Set([
  'mp4', 'webm', 'mov', 'avi', 'ogg', 'mkv', 'flv', 'wmv', 'm4v',
  '3gp', '3g2', 'mts', 'm2ts', 'ts', 'vob', 'rm', 'rmvb', 'asf'
]);
const VIDEO_MIMES = (mime) => typeof mime === 'string' && mime.startsWith('video/');
// svg 保留在允许列表里（用户可能上传矢量图）：它作为「图片」是安全的 ——
// 读回时 `_applyServeHeaders` 会带 `default-src 'none'; sandbox`，脚本与外部资源全部失效。
// jfif 是 JPEG 的另一种常见扩展（老相机/浏览器导出）。
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif', 'svg']);

// TIFF 明确拒收：浏览器显示不了（Chrome/Edge/Firefox 都不支持），PDF 也嵌不进去，
// 收下来只能变成一个打不开的文件 —— 不如当场说清楚，让用户转成 JPEG/PNG。
const UNSUPPORTED_EXTS = new Set(['tiff', 'tif']);

// 手机端常见：mimetype 为空或 application/octet-stream，此时按扩展名兜底，避免误拒 HEIC 等
function _isAllowedMedia(file) {
  const name = (file && file.originalname) || '';
  const ext = path.extname(name).toLowerCase().slice(1);
  const mime = ((file && file.mimetype) || '').toLowerCase();
  if (UNSUPPORTED_EXTS.has(ext) || mime === 'image/tiff') return false;
  // 🔴 **扩展名是第一道闸**，必须先卡，不能只看 mimetype。
  // mimetype 完全由客户端 multipart header 决定，谁都能写成 `image/png`；
  // 原实现 `if (mime.startsWith('image/')) return true;` 意味着可以把
  // `evil.html` / `x.svg` / `a.js` 当图片传进来，落盘成 `uuid.html`，
  // 之后按扩展名回传 `text/html` —— nosniff 不阻止 HTML 渲染，
  // 于是得到一个**同源**脚本执行点（可读页面数据、调用已鉴权接口）。
  if (!IMAGE_EXTS.has(ext) && !VIDEO_EXTS.has(ext)) return false;
  if (mime.startsWith('image/') || mime.startsWith('video/')) return true;
  if (!mime || mime === 'application/octet-stream') return true; // 扩展名已校验过
  return false;
}

// 上传临时目录：放到持久化数据目录（默认 process.cwd()/data 会落到应用安装目录，升级会丢/可能只读）
// ⚠️ 临时目录必须与历史用户数据目录 `uploads/` 分开：后者可能混有老版本的照片，绝不能盲清；
// 而这里的内容每次成功上传后都会被 rename 走，剩下的一定是中断/异常残留，可在启动时清空。
const UPLOAD_TMP_DIR = path.join(config.DATA_DIR, '.upload-tmp');
try {
  if (!fs.existsSync(UPLOAD_TMP_DIR)) fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
  fs.chmodSync(UPLOAD_TMP_DIR, 0o700); // 临时文件同样是孕期照片
} catch (e) { /* 运行时再建 */ }

const upload = multer({
  dest: UPLOAD_TMP_DIR,
  // 单文件上限统一取自 chunked-upload.MAX_BYTES（相册照片/视频 500MB），避免两处漂移
  limits: { fileSize: staged.MAX_BYTES },
});

// 🔴 2026-12-17（第 84 轮）：NAS 这边「写不进去」的错误原来被原样回给客户端 ——
//   `EPERM: operation not permitted, open '<repo>\nas-r46\.upload-tmp\c90d421c…'`
//   ① 用户看不懂；② 把服务端绝对路径与内部目录名漏给了浏览器；③ 客户端无法区分
//   「这张图不合规，别重试」和「NAS 暂时写不进，等会儿还能成」。三者后果不同：
//   前一种该让用户换格式，后一种该把字节先留在手机上等 NAS 恢复。
//   所以：errno 归一成人话，并显式标 `retryable: true`（浏览器端忽略多出来的字段，行为不变）。
const STORAGE_ERRNOS = new Set(['EPERM', 'EACCES', 'EROFS', 'ENOSPC', 'EDQUOT', 'EIO', 'EMFILE', 'ENFILE']);
function storageFailureOf(err) {
  const errno = String((err && err.code) || '');
  if (!STORAGE_ERRNOS.has(errno)) return null;
  const message = (errno === 'ENOSPC' || errno === 'EDQUOT')
    ? 'NAS 磁盘空间不足，这张没有存进去'
    : (errno === 'EROFS' || errno === 'EACCES' || errno === 'EPERM')
      ? 'NAS 上的照片目录暂时不能写入（权限或只读），这张没有存进去'
      : 'NAS 写入失败，这张没有存进去';
  return { code: 1001, data: null, message, retryable: true };
}

// 把 multer 的错误（体积/异常）转成 JSON，避免前端只看到「服务器内部错误」
function uploadSingle(field) {
  const mw = upload.single(field);
  const after = require('../services/upload-verify').verifyUploadedFile;
  return (req, res, next) => {
    // 分块上传的收尾（2026-12-13）：字节已经攒齐并验过 sha256，这里只把文件交给下面的
    // 业务逻辑（去重 / HEIC 转码 / 缩略图 / 入库），不再走 multipart。
    // 见 services/chunked-upload.js 的 attachStaged。
    if (staged.attachStaged(req, res, next, {
      maxBytes: staged.MAX_BYTES,
      check: (f) => (_isAllowedMedia(f)
        ? { ok: true }
        : { ok: false, message: `不支持的文件类型(${f.mimetype || '未知'})` }),
    })) return;
    mw(req, res, (err) => {
      if (err) {
        const storage = storageFailureOf(err);
        if (storage) {
          logger.warn('photo', `上传失败（可重试）: ${storage.message} [${err.code}]`);
          return res.json(storage);
        }
        const msg = err.code === 'LIMIT_FILE_SIZE'
          ? `文件过大，最大支持 ${Math.floor(staged.MAX_BYTES / 1048576)}MB`
          : (err.message || '文件上传失败');
        logger.warn('photo', `上传失败: ${msg}`);
        return res.json({ code: 1001, data: null, message: msg });
      }
      // 设备通道：落盘后复核 sha256（网页端直接放行，见 upload-verify.js）
      after(req, res, next);
    });
  };
}

function _isVideo(filename, contentType) {
  if (contentType && VIDEO_MIMES(contentType)) return true;
  const ext = path.extname(filename || '').toLowerCase().slice(1);
  return VIDEO_EXTS.has(ext);
}

// 媒体文件响应头：
// - nosniff：避免浏览器按内容嗅探出意料之外的类型
// - SVG 内联返回时加 CSP sandbox：直接打开该 URL 会在应用同源下执行脚本（存储型 XSS 面），
//   加 sandbox 后脚本不执行；对 <img> 正常显示没有影响
/**
 * @param cacheControl 默认 'no-cache'（留着校验器，命中 ETag 就是 304 空响应）。
 *
 * 【为什么要显式设缓存头】全局中间件给所有 /api/ 响应都设了 no-store
 * （那是给数据接口用的，防数据不刷新）。但图片不属于那类：
 * 不覆盖的话，每次进相册每张图都要整张重新下载一遍，几十张就是几十 MB。
 * 这里改成 no-cache —— 浏览器仍会校验，但命中 ETag 时返回 304，一个字节都不传。
 */
function _applyServeHeaders(res, filePath, cacheControl = 'no-cache') {
  // 只在类型明确时才加 nosniff：类型未知（octet-stream）时浏览器靠内容嗅探还能把图显示出来，
  // 加了 nosniff 反而会让没登记扩展名的图片（.jfif/.jpe 之类）显示不出来。
  const ct = String(res.getHeader('Content-Type') || '');
  if (ct && ct !== 'application/octet-stream') {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  // 第二道闸：即便有文件绕过上传校验（历史数据 / 手工放进 NAS / 软链），
  // 也不许它以可执行文档的身份被打开。`default-src 'none'; sandbox` 会同时禁掉
  // 脚本、外部资源与顶层导航（沙箱内的文档无法读写同源数据）。
  if (/\.(svgz?|html?|xhtml|xml|js|mjs)$/i.test(String(filePath))) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  }
  res.setHeader('Cache-Control', cacheControl);
}

function _ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function _getDateDir() {
  const now = new Date();
  return `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const ALBUM_BASE = path.join(config.PHOTOS_DIR, 'album');
const MEDIA_BASE = path.join(config.MEDIA_DIR);

function _detectMediaType(filename, contentType) {
  return _isVideo(filename, contentType) ? 'video' : 'image';
}

// 🔴 2026-12-19（第 147 轮）：媒体类型以**文件自己**为准，客户端只说「我也觉得」。
//
// 原来这里只写 `const finalMediaType = reqMedia || detectedType` —— 客户端传什么就是什么。
// App 的 `PendingFile.isVideo` 只认 `mime.startsWith("video/")`（AlbumScreen.kt:1210），
// 系统 picker 从「下载」目录取 mp4 时经常报 `application/octet-stream`，
// 于是视频被当成图片上传：`media_type=image` ⇒ 落进 `photos/album/`、库里 `media_type='image'`、
// 走图片缩略图分支（对 mp4 解不出图，缩略图退回原文件）⇒ 网页端按 `<img>` 渲染是裂图、
// App 点开按图片解码失败 —— 而文件本身是能播的视频，用户只会觉得「传上去坏了」。
//
// 现在：扩展名或 mime 任一能判 ⇒ 服务端说了算（视频不会被降级成图片，图片也不会被升成视频）；
// 两者都判不出来（无扩展名 + `application/octet-stream`，分块上传收尾那种）才用客户端的值兜底。
function _resolveMediaType(filename, contentType, clientValue) {
  const ext = path.extname(filename || '').toLowerCase().slice(1);
  const mime = (contentType || '').toLowerCase();
  const known = VIDEO_EXTS.has(ext) || IMAGE_EXTS.has(ext) ||
    mime.startsWith('video/') || mime.startsWith('image/');
  if (known) return _detectMediaType(filename, contentType);
  return clientValue === 'video' ? 'video' : 'image';
}

function _getThumbnailPath(originalPath, mediaType) {
  if (mediaType === 'video' && originalPath) {
    const dir = path.dirname(originalPath);
    const base = path.basename(originalPath, path.extname(originalPath));
    return path.join(dir, `thumb_${base}.jpg`);
  }
  return originalPath;
}

router.post('/photos', uploadSingle('file'), async (req, res) => {
  try {
    if (!req.file) return res.json({ code: 1001, data: null, message: '请上传文件' });
    if (!_isAllowedMedia(req.file)) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
      const ext = path.extname(req.file.originalname || '').toLowerCase().slice(1);
      const tips = (UNSUPPORTED_EXTS.has(ext) || (req.file.mimetype || '') === 'image/tiff')
        ? '暂不支持 TIFF 格式（浏览器无法预览），请先转成 JPEG 或 PNG 再上传'
        : `不支持的文件类型(${req.file.mimetype || '未知'})`;
      logger.warn('photo', `拒绝上传: ${req.file.originalname} (${req.file.mimetype})`);
      return res.json({ code: 1001, data: null, message: tips });
    }
    const { pregnancy_id, photo_type, gestational_week, gestational_day, milestone_type, checkup_id, note, media_type: reqMedia, photo_date, tags } = req.body;
    logger.info('photo', `POST /photos - file=${req.file.originalname}, size=${req.file.size}, type=${photo_type}, pregnancy_id=${pregnancy_id}, photo_date=${photo_date||'(auto)'}`);
    if (!pregnancy_id || !photo_type) {
      logger.warn('photo', 'POST /photos - missing required fields');
      try { fs.unlinkSync(req.file.path); } catch (e) {}
      return res.json({ code: 1001, data: null, message: '缺少必填字段: pregnancy_id, photo_type' });
    }
    const finalMediaType = _resolveMediaType(req.file.originalname, req.file.mimetype, reqMedia);
    const ext = path.extname(req.file.originalname);
    const filename = uuidv4() + ext;
    // 使用前端传入的 photo_date（格式 YYYY-MM-DD）作为存储目录和记录日期，缺失则用今天
    const effectiveDate = (photo_date && /^\d{4}-\d{2}-\d{2}$/.test(photo_date)) ? photo_date : config.localToday();
    const dateDir = `${effectiveDate.slice(0, 4)}/${effectiveDate.slice(5, 7)}`;
    let destPath;
    if (finalMediaType === 'video') {
      destPath = path.join(MEDIA_BASE, dateDir, filename);
      _ensureDir(path.join(MEDIA_BASE, dateDir));
    } else {
      destPath = path.join(ALBUM_BASE, dateDir, filename);
      _ensureDir(path.join(ALBUM_BASE, dateDir));
    }
    // 跨挂载点时 rename 会 EXDEV（PHOTOS_DIR/MEDIA_DIR 被指到另一块盘）→ 由 moveFileSync 降级为复制
    moveFileSync(req.file.path, destPath);
    // 相册是孕期隐私：落盘后收紧权限（Linux 生效，Windows 静默无害）
    try { fs.chmodSync(destPath, 0o600); } catch (e) { /* ignore */ }

    const result = await _persistPhotoFromDest({
      destPath,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      clientMedia: reqMedia,
      fields: { pregnancy_id, photo_type, gestational_week, gestational_day, milestone_type, checkup_id, note },
      tags,
      effectiveDate,
    });
    if (result.error) return res.json({ code: 1001, data: null, message: result.error });
    logger.info('photo', `POST /photos - uploaded id=${result.row.id}, media_type=${result.row.media_type}, path=${result.row.file_path}`);
    res.json({ code: 0, data: result.row, message: 'success' });
  } catch (e) {
    // 清理上传临时文件
    if (req?.file?.path && fs.existsSync(req.file.path)) { try { fs.unlinkSync(req.file.path); } catch {} }
    logger.error('photo', 'POST /photos error', e);
    // 挪盘 / 转码 / 入库阶段的写盘错误同样是「等会儿还能成」，别当成用户传错
    const storage = storageFailureOf(e);
    if (storage) return res.json(storage);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

/**
 * 落盘后的统一入库管线（本地上传与「从 NAS 导入」共用）：
 * 内容去重 → HEIC 转 JPEG（保留原图）→ 图片缩略图 / 视频首帧封面 → pregnancy_photo 入库。
 * 调用前 destPath 必须已经在相册/媒体最终目录内（上传是 move 进来，NAS 导入是 copy 进来）。
 */
async function _persistPhotoFromDest({ destPath, originalName, mimeType, clientMedia, fields, tags, effectiveDate }) {
  const finalMediaType = _resolveMediaType(originalName, mimeType, clientMedia);
  let dedup;
  try {
    dedup = await mediaDedup.adoptUploadedFile(destPath);
  } catch (e) {
    logger.warn('photo', `内容去重失败（按未去重继续上传）：${e.message}`);
    dedup = { path: destPath, reused: false, thumb: null, sha256: null, size: 0 };
  }
  let newThumb = null;
  let thumbnail_path;
  const createdPaths = [];
  let registered = false;
  try {
    if (dedup.reused) {
      // 🔴 P2-6：去重「复用」的是一条**索引里的路径**，而文件可能刚被并发删除删掉
      //    （删除与上传之间没有锁）。这时候如果照旧插一条记录，库里就会出现一条
      //    指向空洞的记录 —— 相册裂图，而且用户再删一次也修不回来。
      //    文件不在了就不能复用：宁可让用户重传，也不留悬空记录。
      if (!fs.existsSync(dedup.path)) {
        logger.warn('photo', `去重命中的文件已不存在，放弃复用并拒绝入库: ${dedup.path}`);
        try { await mediaDedup.forgetBlobByPath(dedup.path); } catch (e) { /* 索引自愈 */ }
        return { error: '这张照片的文件在保存过程中被删除了，请重新上传' };
      }
      destPath = dedup.path;
      newThumb = dedup.thumb || destPath;
    } else {
      createdPaths.push(destPath);
      // HEIC/HEIF：浏览器（Chrome/Edge/Firefox）解不开，转成同名 .jpg 供显示；原图保留不删。
      // 转码失败不阻断上传 —— 原样入库，前端会给出「该格式无法预览」提示。
      // 转码和缩略图交给**同一个子进程**（withThumb），少一次 spawn 与模块加载。
      let heicThumb = null;
      if (finalMediaType !== 'video' && heic.isHeicFile(destPath)) {
        const conv = await mediaExec.convertHeic(destPath, { withThumb: true });
        if (conv.ok) {
          logger.info('photo', `HEIC 已转 JPEG: ${path.basename(destPath)} → ${path.basename(conv.jpegPath)}`);
          destPath = conv.jpegPath;
          heicThumb = conv.thumbPath || null;
          createdPaths.push(conv.jpegPath);
        } else {
          logger.warn('photo', `HEIC 转码失败（保留原图，浏览器可能无法预览）: ${conv.error}`);
        }
      }
      // 🔴 2026-12-08：视频的 thumbnail_path 必须先回退到**原文件**，抽帧成功才换成封面。
      //    抽帧失败时这行就留在库里 ⇒ 记录指向一个从不存在的文件，与下面「失败时仍是原文件」
      //    的注释相反，前端只能靠 <video> 兜底（真机无 ffmpeg 时必然踩）。
      newThumb = finalMediaType === 'video' ? destPath : _getThumbnailPath(destPath, finalMediaType);
      // 相册网格用的缩略图：仅 JPEG/PNG 能纯 JS 解码；其它格式或失败时保持 thumbnail_path = 原文件
      if (finalMediaType === 'video') {
        // 视频：抽首帧当封面。失败时 thumbnail_path 仍是原文件（前端会退回 <video> 取首帧），
        // 绝不假装成功 —— 否则相册会出现一块只有播放图标、没有画面的空瓦片。
        const poster = videoPoster.makePoster(destPath);
        if (poster.ok) newThumb = poster.path;
        else logger.warn('photo', `视频封面未生成（保留原文件兜底）: ${poster.reason}`);
      } else {
        // HEIC 转码时已经在同一个子进程里做掉了；只有非 HEIC（或那边缩略图没成）才再起一次
        const thumb = heicThumb || await mediaExec.makeThumbnail(destPath);
        if (thumb) newThumb = thumb;
      }
      if (newThumb && newThumb !== destPath) createdPaths.push(newThumb);
      // 内容索引登记在最后：HEIC 转码会改 destPath，登记太早会把原图路径写进索引
      if (dedup.sha256) {
        await mediaDedup.registerBlob(dedup.sha256, dedup.size, destPath);
        registered = true;
      }
    }
    thumbnail_path = newThumb;
    const id = db.generateId();
    // 自定义标签（2026-12-11）：只按 services/photo-tags.js 归一后入库，空则 NULL
    const tagText = photoTags.serializeTags(tags);
    await db.run(
      `INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, thumbnail_path, gestational_week, gestational_day, milestone_type, checkup_id, note, tags, media_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [id, fields.pregnancy_id, fields.photo_type, destPath, thumbnail_path, fields.gestational_week || null, fields.gestational_day || null, fields.milestone_type || null, fields.checkup_id || null, fields.note || null, tagText, finalMediaType, effectiveDate]
    );
    const row = await db.queryOne('SELECT * FROM pregnancy_photo WHERE id = ?', [id]);
    return { row };
  } catch (e) {
    // 入库失败：只清理「本次新落盘且尚未被任何记录引用」的文件，绝不动去重复用来的共享文件
    if (!dedup.reused) {
      if (registered) { try { await mediaDedup.forgetBlobByPath(destPath); } catch (_) { /* 索引自愈 */ } }
      const allowedDirs = [config.PHOTOS_DIR, config.MEDIA_DIR, config.THUMBNAILS_DIR];
      for (const p of new Set(createdPaths)) {
        try {
          if (p && fs.existsSync(p) && pathGuard.isAllowedUnder(p, allowedDirs)) fs.unlinkSync(p);
        } catch (_) { /* 清理失败不掩盖原错误 */ }
      }
    }
    throw e;
  }
}

// ========== 相册「从 NAS 导入」（2026-12-25 用户反馈：相册不能从 NAS 导入） ==========
// 目录浏览：只列目录 + 图片/视频（相册支持的类型），路径白名单与 realpath 复判见 services/nas-media.js
router.get('/photos/nas/browse', async (req, res) => {
  try {
    const out = nasMedia.browse(req.query.path);
    if (out.code !== 0) return res.json({ code: 1001, data: null, message: out.message || '目录读取失败' });
    res.json({ code: 0, data: out.data, message: 'success' });
  } catch (e) {
    logger.warn('photo', `GET /photos/nas/browse 读取失败: ${e && e.message}`);
    res.json({ code: 1001, data: null, message: '目录读取失败' });
  }
});

function _nasText(v, max, required) {
  if (v === undefined || v === null) return required ? '' : null;
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (required && !s) return '';
  if (s.length > max) return undefined;
  return s || null;
}

router.post('/photos/from-nas', async (req, res) => {
  let copiedPath = null;
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const rawNasPath = body.nas_path;
    if (typeof rawNasPath !== 'string' || !rawNasPath.trim()) {
      return res.json({ code: 1001, data: null, message: '请提供 NAS 文件路径' });
    }
    if (rawNasPath.length > 4096 || rawNasPath.includes('\0')) {
      return res.json({ code: 1001, data: null, message: 'NAS 路径格式不正确' });
    }
    const pregnancy_id = _nasText(body.pregnancy_id, 128, true);
    const photo_type = _nasText(body.photo_type, 64, true);
    if (pregnancy_id === undefined || photo_type === undefined) {
      return res.json({ code: 1001, data: null, message: '字段类型不正确' });
    }
    if (!pregnancy_id || !photo_type) {
      return res.json({ code: 1001, data: null, message: '缺少必填字段: pregnancy_id, photo_type' });
    }
    const note = _nasText(body.note, 2000, false);
    const milestone_type = _nasText(body.milestone_type, 128, false);
    const checkup_id = _nasText(body.checkup_id, 128, false);
    if (note === undefined || milestone_type === undefined || checkup_id === undefined) {
      return res.json({ code: 1001, data: null, message: '字段格式不正确或内容过长' });
    }
    const rawDate = body.photo_date;
    if (rawDate !== undefined && rawDate !== null && typeof rawDate !== 'string') {
      return res.json({ code: 1001, data: null, message: '日期格式无效（应为 YYYY-MM-DD）' });
    }
    const photoDateTrim = typeof rawDate === 'string' ? rawDate.trim() : '';
    if (photoDateTrim && !/^\d{4}-\d{2}-\d{2}$/.test(photoDateTrim)) {
      return res.json({ code: 1001, data: null, message: '日期格式无效（应为 YYYY-MM-DD）' });
    }
    const effectiveDate = photoDateTrim || config.localToday();
    const gwOut = _optIntField(body.gestational_week, 0, 10000);
    const gdOut = _optIntField(body.gestational_day, 0, 6);
    if (!gwOut.ok || !gdOut.ok) {
      return res.json({ code: 1001, data: null, message: '孕周或孕天格式不正确' });
    }

    const normalized = path.normalize(rawNasPath).replace(/\\/g, '/');
    // 顺序（2026-12-25 审查修订）：先字面白名单，再 stat 区分「无权限 / 不存在」，最后 realpath 复判软链。
    // 旧写法先 existsSync 再 isSafePath：白名单外的路径能靠「不存在/不在范围」两种回包探测存在性；
    // 授权目录内的文件若临时丢权限，existsSync=false 会被误报成「已被移动」。
    if (!nasMedia.isLexicallySafe(normalized)) {
      return res.json({ code: 1001, data: null, message: 'NAS路径不在允许范围内' });
    }
    let st = null;
    try { st = fs.statSync(normalized); } catch (e) {
      if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
        return res.json({ code: 1001, data: null, message: nasMedia.PERM_DENIED_MSG });
      }
      return res.json({ code: 1001, data: null, message: 'NAS源文件不存在或已被移动' });
    }
    if (!nasMedia.isSafePath(normalized)) {
      return res.json({ code: 1001, data: null, message: 'NAS路径不在允许范围内' });
    }
    // 只收普通文件：目录 / FIFO / 设备伪装成 xxx.jpg 时 copyFile 会抛原始路径错误甚至阻塞事件循环
    if (!st || !st.isFile()) return res.json({ code: 1001, data: null, message: 'NAS源路径不是普通文件' });
    // stat 成功不代表进程读得到内容（真机实测：父目录 700 时 stat 仍可成功，copyFile 才 EACCES，
    // 会被 storageFailureOf 误报成「照片目录暂时不能写入」；这里主动验源文件可读并按授权提示回）
    try { fs.accessSync(normalized, fs.constants.R_OK); } catch (e) {
      if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
        return res.json({ code: 1001, data: null, message: nasMedia.PERM_DENIED_MSG });
      }
      return res.json({ code: 1001, data: null, message: 'NAS源文件不存在或已被移动' });
    }
    if (st.size <= 0) return res.json({ code: 1001, data: null, message: 'NAS 文件为空，无法导入' });
    if (st.size > staged.MAX_BYTES) {
      return res.json({ code: 1001, data: null, message: `文件过大，最大支持 ${Math.floor(staged.MAX_BYTES / 1048576)}MB` });
    }
    const originalName = path.basename(normalized);
    const ext = path.extname(originalName).toLowerCase();
    if (UNSUPPORTED_EXTS.has(ext.slice(1))) {
      return res.json({ code: 1001, data: null, message: '暂不支持 TIFF 格式（浏览器无法预览），请先转成 JPEG 或 PNG 再导入' });
    }
    // from-nas 没经过 multer，不能只靠浏览列表过滤：客户端可直接 POST 任意路径，这里再判一次扩展名白名单
    if (!_isAllowedMedia({ originalname: originalName, mimetype: '' })) {
      return res.json({ code: 1001, data: null, message: '不支持的文件类型，仅支持图片和视频' });
    }

    const finalMediaType = _resolveMediaType(originalName, '', body.media_type);
    const filename = uuidv4() + (ext || '');
    const dateDir = `${effectiveDate.slice(0, 4)}/${effectiveDate.slice(5, 7)}`;
    let destDir;
    if (finalMediaType === 'video') {
      destDir = path.join(MEDIA_BASE, dateDir);
      fs.mkdirSync(destDir, { recursive: true });
    } else {
      destDir = path.join(ALBUM_BASE, dateDir);
      fs.mkdirSync(destDir, { recursive: true });
    }
    const destPath = path.join(destDir, filename);
    copiedPath = destPath;
    try {
      await fs.promises.copyFile(normalized, destPath);
    } catch (e) {
      // 源文件在 stat/access 之后被改权限（或 ACL 竞态）时，copyFile 的 path 指向源文件；
      // 这种情况不是目标相册目录写不进，应回源文件授权引导，避免误导用户去查 NAS 空间。
      if ((e && (e.code === 'EACCES' || e.code === 'EPERM')) && e.path === normalized) {
        return res.json({ code: 1001, data: null, message: nasMedia.PERM_DENIED_MSG });
      }
      const storage = storageFailureOf(e);
      if (storage) return res.json(storage);
      logger.warn('photo', `from-nas 复制失败 [${e.code || 'ERR'}]: ${e.message}`);
      return res.json({ code: 1001, data: null, message: 'NAS文件复制失败，请检查权限或磁盘空间后重试' });
    }
    try { fs.chmodSync(destPath, 0o600); } catch (e) { /* Linux 收紧权限，Windows 静默无害 */ }

    const result = await _persistPhotoFromDest({
      destPath,
      originalName,
      mimeType: '',
      clientMedia: body.media_type,
      fields: {
        pregnancy_id, photo_type, note,
        gestational_week: gwOut.value,
        gestational_day: gdOut.value,
        milestone_type,
        checkup_id,
      },
      tags: body.tags,
      effectiveDate,
    });
    if (result.error) {
      // adoptUploadedFile 命中复用但删副本失败（极少数权限异常）时，copiedPath 可能还在，别留孤儿文件
      if (copiedPath && fs.existsSync(copiedPath)) { try { fs.unlinkSync(copiedPath); } catch (_) {} }
      return res.json({ code: 1001, data: null, message: result.error });
    }
    copiedPath = null; // 入库成功：文件归新记录所有，不再按失败副本清理
    logger.info('photo', `POST /photos/from-nas - imported id=${result.row.id}, name=${originalName}, media_type=${result.row.media_type}`);
    res.json({ code: 0, data: result.row, message: 'success' });
  } catch (e) {
    if (copiedPath && fs.existsSync(copiedPath)) { try { fs.unlinkSync(copiedPath); } catch (_) {} }
    logger.error('photo', `POST /photos/from-nas error: ${e && e.message}`);
    const storage = storageFailureOf(e);
    if (storage) return res.json(storage);
    res.json({ code: 1001, data: null, message: '从 NAS 导入失败，请稍后重试' });
  }
});

function _optIntField(v, min, max) {
  if (v === undefined || v === null || v === '') return { ok: true, value: null };
  if (typeof v !== 'number' && typeof v !== 'string') return { ok: false };
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return { ok: false };
  return { ok: true, value: n };
}

router.get('/photos', async (req, res) => {
  try {
    const { pregnancy_id, photo_type, gestational_week } = req.query;
    logger.info('photo', `GET /photos - pregnancy_id=${pregnancy_id}, photo_type=${photo_type}, week=${gestational_week}`);
    let where = 'WHERE 1=1';
    const params = [];
    if (pregnancy_id) { where += ' AND pregnancy_id = ?'; params.push(pregnancy_id); }
    if (photo_type) { where += ' AND photo_type = ?'; params.push(photo_type); }
    if (gestational_week) { where += ' AND gestational_week = ?'; params.push(gestational_week); }
    const rows = await db.queryAll(`SELECT * FROM pregnancy_photo ${where} ORDER BY created_at DESC`, params);
    logger.info('photo', `GET /photos - returned ${rows.length} photos`);
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    logger.error('photo', 'GET /photos error', e);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/photos/:id', async (req, res) => {
  try {
    const row = await db.queryOne('SELECT * FROM pregnancy_photo WHERE id = ?', [req.params.id]);
    if (!row) return res.json({ code: 1001, data: null, message: '照片不存在' });
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.put('/photos/:id', (req, res) => serialize(async () => {
  try {
    const existing = await db.queryOne('SELECT id, pregnancy_id, media_type FROM pregnancy_photo WHERE id = ?', [req.params.id]);
    if (!existing) return res.json({ code: 1001, data: null, message: '照片不存在' });
    const fields = ['pregnancy_id', 'photo_type', 'gestational_week', 'gestational_day', 'milestone_type', 'checkup_id', 'note'];
    const sets = [];
    const params = [];
    for (const f of fields) {
      if (req.body[f] !== undefined) { sets.push(`${f} = ?`); params.push(req.body[f]); }
    }
    // 自定义标签（2026-12-11）：走同一份归一，空串 = 显式清空（存 NULL），
    // 与「没传这个字段 = 不改」区分开 —— 前端编辑器清空标签后就该真的变没。
    if (req.body.tags !== undefined) {
      sets.push('tags = ?');
      params.push(photoTags.serializeTags(req.body.tags));
    }
    // 支持修改照片日期（映射到 created_at 列）
    // ⚠️ 这里必须写「纯日期」YYYY-MM-DD，与上传路径（effectiveDate）保持一致。
    //    此前用 `new Date(x).toISOString()` 落库，得到的是 **UTC 时间戳**
    //    （'2026-11-05 00:00:00'），于是同一列混进了两种写法：
    //      · 上传   ⇒ '2026-11-05'
    //      · 改日期 ⇒ '2026-11-05 00:00:00'
    //    `ORDER BY created_at` 是字符串比较，前端 parseServerTime 也要按两种格式分别判断。
    //    日期字段本就该「只表达哪一天」，不参与时区换算 —— 直接取客户端声明的日期部分。
    if (req.body.photo_date) {
      const pd = String(req.body.photo_date).trim().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(pd)) {
        sets.push("created_at = ?");
        params.push(pd);
      }
    }
    // 纪念相册封面（2026-12-11）：同一孕期只能有一张。
    // 互斥写在这里而不是靠前端「先把别人关掉」—— 前端串行请求一旦中途失败，
    // 库里就会留下两张封面，导出的 PDF 到底用哪张就成了看查询顺序的运气。
    if (req.body.is_cover !== undefined) {
      // 只认明确的真假：别的值（'yes'、2、对象…）当参数错误，
      // 不要静默折成 0 —— 那会「看起来设上了，导出 PDF 却没封面」，最难查的那种。
      const raw = req.body.is_cover;
      if (![true, false, 1, 0, '1', '0', 'true', 'false'].includes(raw)) {
        return res.json({ code: 1001, data: null, message: 'is_cover 只接受 true/false' });
      }
      const want = (raw === true || raw === 1 || raw === '1' || raw === 'true') ? 1 : 0;
      // 封面只能是照片：视频没有静帧，纪念册里也画不出来（导出 SQL 本身不含视频），
      // 允许它「设为封面」等于让用户设了个永远不会生效的封面
      if (want === 1 && existing.media_type === 'video') {
        return res.json({ code: 1001, data: null, message: '视频不能作为相册封面' });
      }
      if (want === 1) {
        await db.run(
          'UPDATE pregnancy_photo SET is_cover = 0 WHERE pregnancy_id = ? AND is_cover = 1 AND id != ?',
          [existing.pregnancy_id, req.params.id],
        );
      }
      sets.push('is_cover = ?');
      params.push(want);
    }
    sets.push("updated_at = datetime('now')");
    params.push(req.params.id);
    await db.run(`UPDATE pregnancy_photo SET ${sets.join(', ')} WHERE id = ?`, params);
    const row = await db.queryOne('SELECT * FROM pregnancy_photo WHERE id = ?', [req.params.id]);
    res.json({ code: 0, data: row, message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
}));

router.delete('/photos/:id', async (req, res) => {
  try {
    const id = req.params.id;
    logger.info('photo', `DELETE /photos/${id}`);
    const photo = await db.queryOne('SELECT * FROM pregnancy_photo WHERE id = ?', [id]);
    if (!photo) {
      logger.warn('photo', `DELETE /photos/${id} - photo not found`);
      return res.json({ code: 1001, data: null, message: '照片不存在' });
    }
    // 路径锚定：库里的 file_path 可能被 import/restore 投毒成任意绝对路径，越界的只删记录不动文件
    if (photo.file_path && !pathGuard.isAllowed(photo.file_path)) {
      logger.warn('photo', `DELETE /photos/${id} - 越界路径，仅删记录: ${photo.file_path}`);
      photo.file_path = null;
    }
    if (photo.thumbnail_path && !pathGuard.isAllowed(photo.thumbnail_path)) {
      photo.thumbnail_path = null;
    }
    // 🔴 2026-12-10：去重之后，一份文件可能被**多条记录**共享（同一条视频传 5 次只留 1 份字节）。
    //    所以这里不能"删记录就删文件"—— 先问一句"还有没有别人指着它"（原文件和封面都算）。
    //    旧行为在去重上线后会变成"删掉第 5 条，前 4 条的相册瓦片全变成裂图"。
    const sharedRefs = await mediaDedup.otherRefCount(id, [photo.file_path, photo.thumbnail_path]);
    // 🔴 2026-12-11 审计 P2-6（TOCTOU）：原来先 unlink 文件、最后才 DELETE 记录。
    //    中间这段时间里：① `GET /photos/:id/file` 还能读到记录，却去开一个已经不存在文件；
    //    ② 并发上传的去重索引里这个路径还在，可能「复用」出一个马上被删的文件，
    //    于是新记录指向一个空洞。改成**先删记录再删文件**：记录一消失，
    //    这两个入口就再也找不到它，文件晚 10ms 删没有任何副作用。
    await db.run('DELETE FROM pregnancy_photo WHERE id = ?', [id]);
    if (sharedRefs > 0) {
      logger.info('photo', `DELETE /photos/${id} - 文件仍被其它 ${sharedRefs} 条记录引用，只删记录不删文件`);
    } else {
      if (photo.file_path && fs.existsSync(photo.file_path)) { try { fs.unlinkSync(photo.file_path); } catch (e) {} }
      if (photo.thumbnail_path && photo.thumbnail_path !== photo.file_path && fs.existsSync(photo.thumbnail_path)) { try { fs.unlinkSync(photo.thumbnail_path); } catch (e) {} }
      // 连带给 HEIC 原图（显示用的是转出来的 .jpg，原图与它同目录同名）
      if (photo.file_path) {
        for (const p of heic.siblingOriginals(photo.file_path)) {
          try { fs.unlinkSync(p); } catch (e) { /* 单个失败不影响删除记录 */ }
        }
        try { await mediaDedup.forgetBlobByPath(photo.file_path); } catch (e) { /* 索引自愈，失败不影响 */ }
      }
    }
    logger.info('photo', `DELETE /photos/${id} - deleted successfully, file=${photo.file_path}`);
    res.json({ code: 0, data: null, message: 'success' });
  } catch (e) {
    logger.error('photo', `DELETE /photos/${req.params.id} error`, e);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/photos/:id/file', async (req, res) => {
  try {
    const photo = await db.queryOne('SELECT * FROM pregnancy_photo WHERE id = ?', [req.params.id]);
    if (!photo || !photo.file_path) return res.status(404).json({ code: 1001, data: null, message: '照片不存在' });
    if (!fs.existsSync(photo.file_path)) return res.status(404).json({ code: 1001, data: null, message: '文件不存在' });

    // 安全校验：确保文件路径在允许的目录内（防止路径遍历）
    // ⚠️ 走 path-guard，不要在这里再写一份前缀判断。此前这两个读接口是**自己内联**的
    //    `resolvedPath.startsWith(dir + path.sep)`（只比字符串），而同文件的删除侧早已改用
    //    pathGuard.isAllowed —— 于是 2026-12-06 给 path-guard 加的「解析软链再判」只覆盖了
    //    删除侧：在照片目录里放一个 `evil -> ${DATA_DIR}` 的联接，删除会拒绝，下载却照读，
    //    提权到「读数据库/推送密钥」的那条路仍然开着。护栏只盯一半 = 没盯（L-043）。
    if (!pathGuard.isAllowedUnder(photo.file_path, [config.PHOTOS_DIR, config.MEDIA_DIR])) {
      logger.warn('photo', `拒绝读取越界路径：${photo.file_path}`);
      return res.status(403).json({ code: 1001, data: null, message: '不允许访问该路径' });
    }

    // MIME 映射统一来自 services/media-types（此处原本内联了 33 条）
    res.setHeader('Content-Type', mimeOf(photo.file_path) || 'application/octet-stream');
    // 原图内容不会变（换照片 = 新 id），可以放心缓存一整天
    // 🔴 必须是 private，不能是 public：与 checkup.js 报告下载的口径统一。
    //    孕期照片是私人健康数据，public 会让网关 / 中间代理把它留在**共享缓存**里，
    //    删掉照片后仍可能被命中旧缓存（报告接口的注释就是这个理由，照片同理）。
    // 家庭 Web 会话：隐私照片不落浏览器缓存，踢出/改密/退出后不能从本地缓存继续看；网关/桌面端保持原有缓存策略。
    _applyServeHeaders(res, photo.file_path, req._webChannel ? 'private, no-store' : 'private, max-age=86400');
    res.sendFile(path.resolve(photo.file_path));
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/photos/:id/thumbnail', async (req, res) => {
  try {
    const photo = await db.queryOne('SELECT * FROM pregnancy_photo WHERE id = ?', [req.params.id]);
    if (!photo) return res.status(404).json({ code: 1001, data: null, message: '照片不存在' });
    let thumbPath = photo.thumbnail_path;
    if (!thumbPath || !fs.existsSync(thumbPath)) {
      thumbPath = photo.file_path;
    }
    if (!thumbPath || !fs.existsSync(thumbPath)) return res.status(404).json({ code: 1001, data: null, message: '文件不存在' });
    // MIME 映射统一来自 services/media-types（此处原本内联了 17 条，比原图接口少一半）
    res.setHeader('Content-Type', mimeOf(thumbPath) || 'image/jpeg');
    // 与 /file 同一套判据（见上方注释）：缩略图这条同样能读到链接目标，不能只比字符串
    if (!pathGuard.isAllowedUnder(thumbPath, [config.PHOTOS_DIR, config.MEDIA_DIR])) {
      logger.warn('photo', `拒绝读取越界缩略图：${thumbPath}`);
      return res.status(403).json({ code: 1001, data: null, message: '不允许访问该文件' });
    }
    // 缩略图走默认 no-cache（带 ETag）：它有个回退逻辑——缩略图还没生成时
    // 这个地址会返回原图，稍后补生成了才返回真缩略图。缓存太久会一直用大图。
    _applyServeHeaders(res, thumbPath, req._webChannel ? 'private, no-store' : 'no-cache');
    res.sendFile(path.resolve(thumbPath));
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

module.exports = router;
