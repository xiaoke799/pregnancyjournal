const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../db');
const config = require('../config');
const logger = require('../logger');
const { paging } = require('../services/paging');
const heic = require('../services/heic');
// 日记插图的 HEIC 转码同样走子进程（见 services/media-exec.js）
const mediaExec = require('../services/media-exec');
const { moveFileSync } = require('../services/fs-move');
// 文件路径锚定：读接口统一走 path-guard（会 realpath 解析软链），不要在本文件再写一份前缀判断
const pathGuard = require('../services/path-guard');
// 分块上传收尾挂钩（2026-12-13）：请求头带 X-PJ-Staged-Upload 时把攒好的文件塞进 req.file
const staged = require('../services/chunked-upload');
// 会话（胎动计数 / 宫缩计时）→ 当天记录的汇总写回 + 明细查询
const rollup = require('../services/daily-rollup');
// P3-120：记录写读口径纯函数（严格数字 / 日期归一 / custom_records / 写体预检）
const dailyRules = require('../services/daily-record-rules');
// 孕囊大小（三径）与平均直径归一（2026-12-25，v0.0.40）
const gestationalSac = require('../services/gestational-sac');

// ===== 版本标记：部署后可通过日志确认是否加载了最新代码 =====
// ⚠️ 不要在这里写死版本号（曾因写死旧版本号导致「升级没生效」的误判）；
// 版本号唯一真源 = manifest，config.APP_VERSION 即取自它。
logger.info('daily-record', `模块加载 v${config.APP_VERSION} [${new Date().toISOString()}]`);

/**
 * 数值字段「读时归一」
 *
 * 背景：老库升级时，缺失的列是由 db.js 的 migrateDb 用 ALTER TABLE ADD COLUMN 补出来的。
 * 早期实现一律补成 TEXT，而 SQLite 按列亲和性存值 —— TEXT 列里写数字 92 会存成字符串 '92'，
 * 读出来就是 "92"。前端拿它绑 n-input-number、画折线图都会出问题
 * （实测：升级库 waist/bust/hip 读回是字符串，新装库是数字）。
 *
 * 现在两个层面都处理：
 *  ① db.js 已改成「按建表语句声明的类型补列」→ 以后升级不会再产生 TEXT 数值列；
 *  ② 这里在**读取出口**统一把数值列转回数字 —— 已经升级过的老库改不了列类型，
 *     但用户读到的数据必须是数字。归一发生在读侧，不修改任何用户数据。
 */
const NUMERIC_FIELDS = [
  'weight', 'fetal_heart_rate', 'body_temperature', 'bust', 'waist', 'hip',
  'blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h',
  'sleep_hours', 'exercise_duration', 'hcg_value', 'hcg_weeks',
  'progesterone', 'estradiol', 'lh', 'uric_acid',
  // 产检 / B 超测量 + 孕期常见化验（2026-12-22 补全；胎位 fetal_position 是 TEXT 不在此列）
  'gestational_sac', 'fundal_height', 'abdominal_girth', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est', 'hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid',
  'is_plan_done', 'water_intake',
  'contraction_count', 'contraction_interval', 'contraction_duration',
  'fetal_movement_count', 'fetal_movement_duration',
];

function normalizeNumericFields(row) {
  return dailyRules.normalizeNumericFields(row, NUMERIC_FIELDS);
}

/** 单条记录出口统一走这里 */
function shape(record) {
  if (!dailyRules.isPlainObject(record)) return null;
  const out = normalizeNumericFields(record);
  // record_notes 在库里是 JSON 字符串；统一转成对象返回给前端，非法值当没有
  const notes = dailyRules.parseRecordNotes(out.record_notes);
  out.record_notes = Object.keys(notes).length > 0 ? Object.assign({}, notes) : null;
  return out;
}

/** 列表出口统一走这里 */
function shapeList(records) {
  if (!Array.isArray(records)) return [];
  return records.filter(dailyRules.isPlainObject).map(r => normalizeNumericFields(r));
}

/**
 * 自定义记录条目取值（daily_record.custom_records，TEXT JSON）落库前的归一（2026-12-22）：
 *   · 只收「对象」：{ <记录项id>: 有限数值 | 非空字符串 }；数组 / 标量 / 坏 JSON 一律当没有（存 NULL）；
 *   · 键名只认 [A-Za-z0-9_]{1,40}（正常是 cr_xxxxxxxxxxxx），最多 CUSTOM_RECORDS_MAX_KEYS 个；
 *   · 字符串取值去首尾空白、最长 CUSTOM_RECORDS_TEXT_MAX 字；空串 / null / 布尔 / NaN 丢掉；
 *   · 归完是空对象 ⇒ 存 NULL（而不是 '{}' 占着列）。
 * 为什么在写入口做：这一列会跟着导出 CSV / 备份 / 统计 / 纪念册一起读 ——
 * 脏客户端塞进来的巨型 JSON 或非对象形状不能落库。
 */
const CUSTOM_RECORDS_MAX_KEYS = 60;
const CUSTOM_RECORDS_TEXT_MAX = 500;
const CUSTOM_RECORDS_KEY_RE = /^[A-Za-z0-9_]{1,40}$/;
function sanitizeCustomRecords(raw) {
  return dailyRules.sanitizeCustomRecords(raw);
}

/** 写请求预检：非普通对象 / 脏数值 / 对象型文本 / NUL 统一在这里挡下（POST 与 PUT 共用）。 */
function acceptWriteBody(req, res) {
  const prepared = dailyRules.prepareWriteBody(req.body, NUMERIC_FIELDS);
  if (!prepared.ok) {
    res.json({ code: 1001, data: null, message: prepared.error });
    return false;
  }
  // 孕囊大小（三径）归一：校验格式/量程，并把平均直径同步为三径均值（v0.0.40）
  const withSac = gestationalSac.applySacFieldsToBody(prepared.body);
  if (!withSac.ok) {
    res.json({ code: 1001, data: null, message: withSac.error });
    return false;
  }
  req.body = withSac.body;
  return true;
}

function requirePregnancyId(raw, res) {
  const pid = dailyRules.normalizePregnancyId(raw);
  if (!pid) {
    res.json({ code: 1001, data: null, message: 'pregnancy_id 为必填项' });
    return null;
  }
  return pid;
}

const DIARY_BASE = path.join(config.PHOTOS_DIR, 'diary');

// 上传临时目录（CS-25 #8）：**所有**上传先落 `.upload-tmp`，校验/转码后再 rename 到最终目录。
// 原先这里是 multer.diskStorage 直接写 DIARY_BASE，代价有三个：
//   ① 上传中断（用户切后台、手机锁屏）会留下半截隐私图片，而且它不在 `.upload-tmp` 里，
//      db.js 的启动清理永远扫不到 ⇒ 永久孤儿文件占盘；
//   ② 半截文件出现在**最终目录**里，任何按目录列相册的实现都可能把它当正常图；
//   ③ multer 默认 644，chmod 600 只在请求走完后才发生 —— 中断的那张一直是 644。
// 现在与 photo / checkup 两条上传链路同构，清理逻辑只有一处（db.js）。
const UPLOAD_TMP_DIR = path.join(config.DATA_DIR, '.upload-tmp');
try {
  if (!fs.existsSync(UPLOAD_TMP_DIR)) fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
  fs.chmodSync(UPLOAD_TMP_DIR, 0o700); // 临时文件同样是孕期照片
} catch (e) { /* 运行时再建 */ }

if (!fs.existsSync(DIARY_BASE)) {
  fs.mkdirSync(DIARY_BASE, { recursive: true });
}

const upload = multer({
  dest: UPLOAD_TMP_DIR,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // HEIC/HEIF 也放行：iPhone 默认就拍这个格式，传上来后转成 JPEG（见下面的 diary-image 路由），
    // 否则 iPhone 用户根本没法往日记里插图。TIFF 不放行（浏览器显示不了）。
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    // 🔴 扩展名也要卡：mimetype 由客户端决定，只看它等于允许 `evil.html` 冒充图片，
    // 落盘成 uuid.html 后按扩展名回传 text/html ⇒ 同源脚本执行（nosniff 拦不住 HTML）。
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowedExts = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
    if (!allowedExts.includes(ext)) {
      cb(new Error('不支持的图片扩展名，仅允许 .jpg/.jpeg/.png/.webp/.heic/.heif'));
    } else if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('不支持的图片类型，仅允许 JPEG / PNG / WebP / HEIC'));
    }
  }
});

// 日记插图的类型判据抽成一份：分块上传（X-PJ-Staged-Upload）走的是另一条路，
// 不经过 multer 的 fileFilter —— 判据复制两份迟早走偏，两边共用这个函数。
const DIARY_IMG_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
const DIARY_IMG_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
function _checkDiaryImage(file) {
  const ext = path.extname((file && file.originalname) || '').toLowerCase();
  if (!DIARY_IMG_EXTS.includes(ext)) {
    return { ok: false, message: '不支持的图片扩展名，仅允许 .jpg/.jpeg/.png/.webp/.heic/.heif' };
  }
  if (!DIARY_IMG_MIMES.includes(String((file && file.mimetype) || '').toLowerCase())) {
    return { ok: false, message: '不支持的图片类型，仅允许 JPEG / PNG / WebP / HEIC' };
  }
  return { ok: true };
}

// 把 multer 的错误（体积超限 / 类型不符）转成 JSON，避免前端只看到「服务器内部错误」
//
// ⚠️ 字段名必须是 'file'：本项目所有上传接口都用 'file'
// （`checkup.js` 的 /checkups/:id/photos、/checkups/:id/reports，`photo.js` 的 /photos，
// 前端 `api/checkup.ts` 与日记的调用点也都是 append('file')）。
// 这里曾写成 'image' ⇒ multer 抛 `Unexpected field` ⇒ **日记插图上传从来没成功过**
// （HTTP 仍是 200，只带业务码 1001，日志里只有一行 warn，极难发现）。
function uploadDiaryImage(req, res, next) {
  // 分块上传收尾（2026-12-13）：字节已攒齐并验过 sha256，这里只做类型判定 + 交给业务逻辑
  if (staged.attachStaged(req, res, next, {
    maxBytes: 5 * 1024 * 1024,
    check: _checkDiaryImage,
  })) return;
  const mw = upload.single('file');
  return mw(req, res, (err) => {
    if (err) {
      // 三类错误都要给人话：体积超限、字段名不匹配（曾把英文原文 "Unexpected field" 直接弹给用户）、
      // 以及其它来自 fileFilter 的中文提示（不支持的图片类型）。
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? '图片过大，最大支持 5MB（可先压缩或改用其它图片）'
        : err.code === 'LIMIT_UNEXPECTED_FILE'
          ? '图片上传失败：上传字段不匹配（这是程序问题，请反馈）'
          : (typeof err.message === 'string' && /^不支持/.test(err.message))
            ? err.message
            : '图片上传失败，请稍后重试';
      logger.warn('daily-record', `日记插图上传失败: ${err.message || msg}`);
      return res.json({ code: 1001, data: null, message: msg });
    }
    // 设备通道：落盘后复核 sha256（网页端直接放行，见 upload-verify.js）
    require('../services/upload-verify').verifyUploadedFile(req, res, next);
  });
}

router.post('/daily-records/diary-image', uploadDiaryImage, async (req, res) => {
  try {
    logger.info('daily-record', `POST /diary-image - file=${req.file?.originalname}, size=${req.file?.size}, pregnancy_id=${req.body?.pregnancy_id}`);
    if (!req.file) {
      logger.warn('daily-record', 'POST /diary-image - no file uploaded');
      return res.json({ code: 1001, data: null, message: '请上传图片文件' });
    }
    // 先 rename 出临时目录再处理：此后任何一步失败，残留下都只可能留在 .upload-tmp
    // （启动即清），不会在最终目录里留下半截隐私文件。
    const extRaw = path.extname(req.file.originalname || '').toLowerCase();
    const ext = DIARY_IMG_EXTS.includes(extRaw) ? extRaw : '.jpg';
    if (!fs.existsSync(DIARY_BASE)) fs.mkdirSync(DIARY_BASE, { recursive: true });
    // HEIC/HEIF → 转成同名 .jpg 再返回（浏览器解不开 HEIC；原图保留）
    let filename = `${db.generateId()}${ext}`;
    const savedPath = path.join(DIARY_BASE, filename);
    // 跨挂载点时 rename 会 EXDEV（PHOTOS_DIR 被指到另一块盘）→ 由 moveFileSync 降级为复制
    moveFileSync(req.file.path, savedPath);
    // 日记插图是孕期隐私：multer 落盘默认 644，收紧到 600（Linux 生效，Windows 静默）
    try { fs.chmodSync(savedPath, 0o600); } catch (e) { /* ignore */ }
    if (heic.isHeicFile(savedPath)) {
      const conv = await mediaExec.convertHeic(savedPath);
      if (conv.ok) {
        filename = path.basename(conv.jpegPath);
        logger.info('daily-record', `日记插图 HEIC 已转 JPEG: ${path.basename(savedPath)} → ${filename}`);
      } else {
        logger.warn('daily-record', `日记插图 HEIC 转码失败（保留原图，浏览器可能无法预览）: ${conv.error}`);
      }
    }
    logger.info('daily-record', `POST /diary-image - saved as ${filename}`);
    res.json({
      code: 0,
      data: { url: `/api/v1/daily-records/diary/${filename}` },
      message: 'success'
    });
  } catch (e) {
    // 临时文件还没 rename 走（或 rename 失败）：就地删掉，别指望启动清理兜底 ——
    // 进程可能几个月不重启，而临时目录里躺着的是隐私图片。
    try { if (req.file && req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (_) { /* ignore */ }
    logger.error('daily-record', `POST /diary-image error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '图片上传失败，请稍后重试' });
  }
});

router.get('/daily-records/diary/:filename', (req, res) => {
  try {
    const filename = req.params.filename;
    logger.info('daily-record', `GET /diary/${filename}`);
    if (typeof filename !== 'string' || !filename || filename.length > 255
        || filename.includes('..') || filename.includes('/') || filename.includes('\\')
        || /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/.test(filename)
        || path.basename(filename) !== filename
        || !DIARY_IMG_EXTS.includes(path.extname(filename).toLowerCase())) {
      logger.warn('daily-record', 'GET diary image - illegal filename');
      return res.status(403).json({ code: 1001, data: null, message: '非法的文件名' });
    }
    const filePath = path.join(DIARY_BASE, filename);
    // 🔴 与 photo.js / checkup.js 的读接口同一判据：path-guard 会 realpath 解析软链。
    //    原来这里只挡 `..` `/` `\`，挡不住「目录里放一个指向库文件 / 推送密钥的软链」——
    //    本轮 photo.js 的两个读接口刚从内联前缀判断改成 pathGuard（理由见那边注释：删除侧改了、
    //    读侧没改 = 护栏只盯一半，L-043），日记插图这条读接口当时漏了。
    //    ⚠️ 判据放在 existsSync **之前**：否则 404/403 的差异会泄漏「目录外某个路径存不存在」。
    if (!pathGuard.isAllowedUnder(filePath, [DIARY_BASE])) {
      logger.warn('daily-record', `GET /diary/${filename} - 越界路径，拒绝读取`);
      return res.status(403).json({ code: 1001, data: null, message: '不允许访问该文件' });
    }
    if (!fs.existsSync(filePath)) {
      logger.warn('daily-record', `GET /diary/${filename} - file not found at ${filePath}`);
      return res.status(404).json({ code: 1001, data: null, message: '文件不存在' });
    }
    logger.info('daily-record', `GET /diary/${filename} - serving file`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // 兜底：历史/手工放入的可执行文档不许以页面身份打开
    if (/\.(svgz?|html?|xhtml|xml|js|mjs)$/i.test(filePath)) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    res.sendFile(filePath);
  } catch (e) {
    logger.error('daily-record', `GET /diary/${filename} error: ${e.message}`);
    res.status(500).json({ code: 1001, data: null, message: '读取图片失败，请稍后重试' });
  }
});

router.post('/daily-records', (req, res) => {
  try {
    if (!acceptWriteBody(req, res)) return;
    let { pregnancy_id, record_date } = req.body;
    const rawRecordDate = record_date; // 保存原始值用于日志追踪

    // [诊断] 完整请求体（含体重/腰围等健康数据）——已降级为 DEBUG，
    // 默认 INFO 级别不落盘；确需排查时设 LOG_LEVEL=DEBUG
    logger.debug('daily-record', `RAW BODY: ${JSON.stringify(req.body)}`);

    // 日期归一：缺失 → 今天；可规范化的格式 → 补零；非法 / 2 月 30 日 → 拒绝，绝不静默滚动或改今天
    const dateRes = dailyRules.resolveRecordDate(record_date, config.localToday());
    if (!dateRes.ok) {
      logger.warn('daily-record', `record_date 非法，拒绝写入: raw=${JSON.stringify(rawRecordDate)}`);
      return res.json({ code: 1001, data: null, message: dateRes.error });
    }
    if (dateRes.repaired) {
      logger.info('daily-record', `record_date修复: raw=${JSON.stringify(rawRecordDate)} → ${dateRes.value}`);
    }
    record_date = dateRes.value;
    pregnancy_id = requirePregnancyId(pregnancy_id, res);
    if (!pregnancy_id) {
      logger.warn('daily-record', 'POST /daily-records - missing/invalid pregnancy_id');
      return;
    }

    // 记录非空字段摘要
    const nonNullFields = Object.keys(req.body).filter(k => req.body[k] != null && k !== 'pregnancy_id' && k !== 'record_date');
    logger.info('daily-record', `POST pregnancy_id=${pregnancy_id}, record_date=${record_date} (raw=${JSON.stringify(rawRecordDate)}), 非空字段=[${nonNullFields.join(',')}]`);

    const existing = db.queryOne(
      'SELECT * FROM daily_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy_id, record_date]
    );

    if (existing) {
      logger.info('daily-record', `POST /daily-records - existing record found (id=${existing.id}), checking updates`);
      const updates = [];
      const params = [];

      const fields = ['weight', 'fetal_heart_rate', 'body_temperature', 'bust', 'waist', 'hip',
                      'blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h',
                      'mood', 'mood_note', 'stool', 'stool_record', 'note',
                      'sleep_start', 'sleep_end', 'diary_html',
                      'blood_pressure_systolic', 'blood_pressure_diastolic',
                      'sleep_hours', 'sleep_quality', 'symptoms', 'exercise_type',
                      'exercise_duration', 'exercise_intensity', 'diet_note', 'medication',
                      'edema_level', 'vaginal_discharge', 'skin_condition', 'urination_frequency',
                      'hcg_value', 'hcg_weeks', 'progesterone', 'estradiol', 'lh', 'gestational_sac', 'gestational_sac_size', 'fundal_height', 'abdominal_girth', 'fetal_position', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est', 'hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid', 'uric_acid', 'uric_acid_period', 'supplement_record', 'intimacy_note', 'intimacy_record',
                      'plan_text', 'plan_date', 'is_plan_done', 'water_intake', 'habit_text',
                      'contraction_count', 'contraction_interval', 'contraction_duration', 'contraction_pain',
                      'fetal_movement_count', 'fetal_movement_duration', 'record_notes', 'custom_records'];
 
      for (const field of fields) {
        if (field === 'record_notes') {
          // 按记录项隔离的备注：只合并请求里明确给出的键（空串=删除该键），
          // 不会因为某项保存而抹掉同一天其它记录项的备注，也不会盲写共享 note 列。
          if (req.body.record_notes !== undefined) {
            updates.push('record_notes = ?');
            params.push(dailyRules.mergeRecordNotes(existing.record_notes, req.body.record_notes));
          }
          continue;
        }
        if (req.body[field] !== undefined) {
          updates.push(`${field} = ?`);
          params.push(field === 'custom_records' ? sanitizeCustomRecords(req.body[field]) : req.body[field]);
        }
      }

      if (updates.length === 0) {
        logger.info('daily-record', `POST /daily-records - no fields to update for existing record`);
        return res.json({ code: 0, data: shape(existing), message: 'success' });
      }
 
      updates.push("updated_at = datetime('now')");
      params.push(existing.id);
 
      logger.info('daily-record', `POST /daily-records - updating ${updates.length} fields: ${updates.map(u => u.split('=')[0].trim()).join(', ')}`);
      db.run(`UPDATE daily_record SET ${updates.join(', ')} WHERE id = ?`, params);
 
      const updated = db.queryOne('SELECT * FROM daily_record WHERE id = ?', [existing.id]);
      logger.info('daily-record', `POST /daily-records - record updated successfully (id=${existing.id})`);
      return res.json({ code: 0, data: shape(updated), message: 'success' });
    }

    const id = db.generateId();
    logger.info('daily-record', `POST /daily-records - inserting new record (id=${id})`);
    // ⚠️ 列顺序 === 参数顺序，且占位符由列名数组自动生成。
    // 历史坑：此处原为手写的 50 个 `?` 配上 51 个列名，SQLite 直接报
    // "50 values for 51 columns"，导致【所有】日常记录都写不进去（含新增的 waist 腰围），
    // 而接口仍返回 HTTP 200，前端只看到"保存失败"。改成自动生成 + 数量自检后不会再犯。
    const INSERT_COLUMNS = [
      'id', 'pregnancy_id', 'record_date',
      'weight', 'fetal_heart_rate', 'body_temperature', 'bust', 'waist', 'hip',
      'blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h',
      'mood', 'mood_note', 'stool', 'stool_record', 'note', 'record_notes',
      'sleep_start', 'sleep_end', 'diary_html',
      'blood_pressure_systolic', 'blood_pressure_diastolic',
      'sleep_hours', 'sleep_quality', 'symptoms',
      'exercise_type', 'exercise_duration', 'exercise_intensity',
      'diet_note', 'medication',
      'edema_level', 'vaginal_discharge', 'skin_condition',
      'urination_frequency',
      'hcg_value', 'hcg_weeks',
      'progesterone', 'estradiol', 'lh',
      'gestational_sac', 'gestational_sac_size', 'fundal_height', 'abdominal_girth', 'fetal_position', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est', 'hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid',
      'uric_acid', 'uric_acid_period',
      'supplement_record',
      'intimacy_note',
      'plan_text', 'plan_date',
      'is_plan_done',
      'water_intake',
      'habit_text',
      'contraction_count', 'contraction_interval', 'contraction_duration', 'contraction_pain',
      'fetal_movement_count', 'fetal_movement_duration',
      'intimacy_record',
      'custom_records',
    ];
    const insertParams = [
      id, pregnancy_id, record_date,
      req.body.weight ?? null, req.body.fetal_heart_rate ?? null, req.body.body_temperature ?? null, req.body.bust ?? null, req.body.waist ?? null, req.body.hip ?? null,
      req.body.blood_glucose_fasting ?? null, req.body.blood_glucose_1h ?? null, req.body.blood_glucose_2h ?? null,
      req.body.mood ?? null, req.body.mood_note || null, req.body.stool || null, req.body.stool_record || null, req.body.note || null, dailyRules.mergeRecordNotes(null, req.body.record_notes),
      req.body.sleep_start || null, req.body.sleep_end || null, req.body.diary_html || null,
      req.body.blood_pressure_systolic ?? null, req.body.blood_pressure_diastolic ?? null,
      req.body.sleep_hours ?? null, req.body.sleep_quality ?? null, req.body.symptoms || null,
      req.body.exercise_type || null, req.body.exercise_duration ?? null, req.body.exercise_intensity || null,
      req.body.diet_note || null, req.body.medication || null,
      req.body.edema_level || null, req.body.vaginal_discharge || null, req.body.skin_condition || null,
      req.body.urination_frequency ?? null,
      req.body.hcg_value ?? null, req.body.hcg_weeks ?? null,
      req.body.progesterone ?? null, req.body.estradiol ?? null, req.body.lh ?? null,
      req.body.gestational_sac ?? null, req.body.gestational_sac_size || null, req.body.fundal_height ?? null, req.body.abdominal_girth ?? null, req.body.fetal_position || null, req.body.cervical_length ?? null, req.body.amniotic_fluid_index ?? null, req.body.umbilical_sd ?? null, req.body.fetal_weight_est ?? null, req.body.hemoglobin ?? null, req.body.tsh ?? null, req.body.ferritin ?? null, req.body.vitamin_d ?? null, req.body.hba1c ?? null, req.body.bile_acid ?? null,
      req.body.uric_acid ?? null, req.body.uric_acid_period || null,
      req.body.supplement_record || null,
      req.body.intimacy_note || null,
      req.body.plan_text || null, req.body.plan_date || null,
      req.body.is_plan_done ?? null,
      req.body.water_intake ?? null,
      req.body.habit_text || null,
      req.body.contraction_count ?? null, req.body.contraction_interval ?? null, req.body.contraction_duration ?? null, req.body.contraction_pain || null,
      req.body.fetal_movement_count ?? null, req.body.fetal_movement_duration ?? null,
      req.body.intimacy_record || null,
      sanitizeCustomRecords(req.body.custom_records),
    ];
    // 自检：列数与参数个数不一致时立刻抛错（暴露问题），而不是发出非法 SQL 静默失败
    if (INSERT_COLUMNS.length !== insertParams.length) {
      throw new Error(`daily_record 插入字段数不匹配: columns=${INSERT_COLUMNS.length}, values=${insertParams.length}`);
    }
    db.run(
      `INSERT INTO daily_record (${INSERT_COLUMNS.join(', ')}) VALUES (${INSERT_COLUMNS.map(() => '?').join(', ')})`,
      insertParams
    );
    // 记录INSERT参数中非null字段数（用于验证数据是否正确传入）
    const nonNullCount = insertParams.filter(p => p != null).length;
    logger.info('daily-record', `POST /daily-records - INSERT执行完成 id=${id}, 非null参数=${nonNullCount}/${INSERT_COLUMNS.length}`);

    const record = db.queryOne('SELECT * FROM daily_record WHERE id = ?', [id]);
    logger.info('daily-record', `POST /daily-records - 新记录插入成功 (id=${id})`);
    res.json({ code: 0, data: shape(record), message: 'success' });
  } catch (e) {
    // 错误时记录完整上下文（请求体关键字段 + SQL错误信息），响应只回固定中文，避免泄漏内部 SQL/路径
    const errFields = dailyRules.isPlainObject(req.body) ? Object.keys(req.body).filter(k => req.body[k] != null) : [];
    logger.error('daily-record', `POST /daily-records 异常: ${e.message}, bodyKeys=[${errFields.join(',')}], stack=${(e.stack||'').substring(0,200)}`);
    res.json({ code: 1001, data: null, message: '保存记录失败，请稍后重试' });
  }
});

router.get('/daily-records', (req, res) => {
  try {
    const start_date = req.query.start_date;
    const end_date = req.query.end_date;
    const pregnancy_id = requirePregnancyId(req.query.pregnancy_id, res);
    if (!pregnancy_id) {
      logger.warn('daily-record', 'GET /daily-records - missing/invalid pregnancy_id');
      return;
    }
    logger.info('daily-record', `GET /daily-records - pregnancy_id=${pregnancy_id}, date_range=[${start_date||'any'}~${end_date||'any'}], page=${req.query.page ?? 1}, page_size=${req.query.page_size ?? 20}`);

    let where = 'WHERE pregnancy_id = ?';
    const params = [pregnancy_id];

    if (start_date && !config.isValidDate(start_date)) {
      return res.json({ code: 1001, data: null, message: 'start_date 格式无效，应为 YYYY-MM-DD' });
    }
    if (end_date && !config.isValidDate(end_date)) {
      return res.json({ code: 1001, data: null, message: 'end_date 格式无效，应为 YYYY-MM-DD' });
    }
    if (start_date && end_date && start_date > end_date) {
      return res.json({ code: 1001, data: null, message: 'start_date 不能晚于 end_date' });
    }
    if (start_date) {
      where += ' AND record_date >= ?';
      params.push(start_date);
    }
    if (end_date) {
      where += ' AND record_date <= ?';
      params.push(end_date);
    }

    const pg = paging(req.query);

    const total = db.queryOne(`SELECT COUNT(*) as count FROM daily_record ${where}`, params);
    const records = db.queryAll(
      `SELECT * FROM daily_record ${where} ORDER BY record_date DESC LIMIT ? OFFSET ?`,
      [...params, pg.limit, pg.offset]
    );

    logger.info('daily-record', `GET /daily-records - found ${records.length} records, total=${total.count}`);
    const items = shapeList(records);
    res.json({
      code: 0,
      data: { items, list: items, total: total.count, page: pg.page, page_size: pg.pageSize },
      message: 'success'
    });
  } catch (e) {
    logger.error('daily-record', `GET /daily-records error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取记录列表失败，请稍后重试' });
  }
});

router.get('/daily-records/by-date/:record_date', (req, res) => {
  try {
    const pregnancy_id = requirePregnancyId(req.query.pregnancy_id, res);
    if (!pregnancy_id) {
      logger.warn('daily-record', 'GET /daily-records/by-date - missing/invalid pregnancy_id');
      return;
    }
    const dateStr = req.params.record_date;
    if (!config.isValidDate(dateStr)) {
      return res.json({ code: 1001, data: null, message: 'record_date 格式无效，应为 YYYY-MM-DD' });
    }
    logger.info('daily-record', `GET /daily-records/by-date/${dateStr} - pregnancy_id=${pregnancy_id}`);
    const record = db.queryOne(
      'SELECT * FROM daily_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy_id, dateStr]
    );
    logger.info('daily-record', `GET /daily-records/by-date - record ${record ? 'found' : 'not found'}`);
    res.json({ code: 0, data: shape(record), message: 'success' });
  } catch (e) {
    logger.error('daily-record', `GET /daily-records/by-date error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取记录失败，请稍后重试' });
  }
});

/**
 * 当天「胎动 / 宫缩」每次会话的明细（只读）。
 *
 * 为什么要有它：计数器 / 计时器把明细存在 `*_session` 与 `*` 表，
 * 而记录页原来只读 `daily_record` 一行汇总 ⇒ 用户同一天数了三次胎动，
 * 页面上只能看到一个合并后的总数，看不到「几点到几点数了多少次」。
 * 用户明确要求「都要记录下来」，所以明细单独取出来给它展示。
 *
 * ⚠️ 路由必须注册在 `GET /daily-records/:record_date` **之前**：
 * 否则 `session-detail` 会被当成一个 record_date 匹配走，永远返回「记录不存在」。
 */
/**
 * 每天「次数最高的那一次会话」—— 统计页画胎动 / 宫缩曲线用。
 *
 * 为什么统计不直接用 /daily-records 里的汇总值：一天可能有好几次会话
 *（用户要求每条都保留、可以往回翻），把一天几次**相加**画曲线会把点抬高，
 * 也失去临床意义 —— 胎动 / 宫缩看的都是单次计数。所以统计每天取一个点：
 * 当天次数最高的那次会话，持续 / 间隔取同一次的值。
 * 当天没有会话（只手填）的日期不会出现在结果里，前端沿用 daily_record 的手填值。
 *
 * ⚠️ 同样必须注册在 `GET /daily-records/:record_date` 之前。
 */
router.get('/daily-records/session-daily', (req, res) => {
  try {
    const pregnancy_id = requirePregnancyId(req.query.pregnancy_id, res);
    if (!pregnancy_id) return;
    const start_date = req.query.start_date;
    const end_date = req.query.end_date;
    if (start_date && !config.isValidDate(start_date)) {
      return res.json({ code: 1001, data: null, message: 'start_date 格式无效，应为 YYYY-MM-DD' });
    }
    if (end_date && !config.isValidDate(end_date)) {
      return res.json({ code: 1001, data: null, message: 'end_date 格式无效，应为 YYYY-MM-DD' });
    }
    if (start_date && end_date && start_date > end_date) {
      return res.json({ code: 1001, data: null, message: 'start_date 不能晚于 end_date' });
    }
    const map = rollup.getDailyRepresentative(pregnancy_id, start_date || null, end_date || null);
    res.json({ code: 0, data: map, message: 'success' });
  } catch (e) {
    logger.error('daily-record', `GET /daily-records/session-daily error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取胎动宫缩统计失败，请稍后重试' });
  }
});

router.get('/daily-records/session-detail', (req, res) => {
  try {
    const pregnancy_id = requirePregnancyId(req.query.pregnancy_id, res);
    if (!pregnancy_id) return;
    const rawDate = req.query.date;
    let dateStr;
    if (rawDate === undefined || rawDate === null || rawDate === '') {
      dateStr = config.localToday();
    } else if (!config.isValidDate(rawDate)) {
      return res.json({ code: 1001, data: null, message: 'date 格式无效，应为 YYYY-MM-DD' });
    } else {
      dateStr = rawDate;
    }
    const detail = rollup.getSessionDetail(pregnancy_id, dateStr);
    res.json({ code: 0, data: detail, message: 'success' });
  } catch (e) {
    logger.error('daily-record', `GET /daily-records/session-detail error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取会话明细失败，请稍后重试' });
  }
});

router.get('/daily-records/:record_date', (req, res, next) => {
  // 🔴 参数路由必须先验形状再进业务：它是 `/daily-records/<任意单段>` 的兜底，
  //    而 diary 路由在 server.js 里挂在**本路由之后**，于是 `/daily-records/diaries`
  //    这类别名接口永远被这里先吃掉，返回 `code 1001 记录不存在`（真机实测）。
  //    只放行真正的日期（YYYY-MM-DD），其余交给后续路由处理。
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.record_date)) return next();
  try {
    const dateStr = req.params.record_date;
    if (!config.isValidDate(dateStr)) {
      return res.json({ code: 1001, data: null, message: 'record_date 格式无效，应为 YYYY-MM-DD' });
    }
    const pregnancy_id = requirePregnancyId(req.query.pregnancy_id, res);
    if (!pregnancy_id) {
      logger.warn('daily-record', 'GET /daily-records/:date - missing/invalid pregnancy_id');
      return;
    }
    logger.info('daily-record', `GET /daily-records/${dateStr} - pregnancy_id=${pregnancy_id}`);

    const record = db.queryOne(
      'SELECT * FROM daily_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy_id, dateStr]
    );

    if (!record) {
      logger.warn('daily-record', `GET /daily-records/${dateStr} - record not found`);
      return res.json({ code: 1001, data: null, message: '记录不存在' });
    }

    logger.info('daily-record', `GET /daily-records/${dateStr} - record found`);
    res.json({ code: 0, data: shape(record), message: 'success' });
  } catch (e) {
    logger.error('daily-record', `GET /daily-records/:date error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取记录失败，请稍后重试' });
  }
});

router.put('/daily-records/:record_id', (req, res) => {
  try {
    if (!acceptWriteBody(req, res)) return;
    const recordId = typeof req.params.record_id === 'string' ? req.params.record_id.trim() : '';
    if (!recordId) return res.json({ code: 1001, data: null, message: '记录不存在' });
    logger.info('daily-record', `PUT /daily-records/${recordId} - fields=${Object.keys(req.body).join(',')}`);
    const existing = db.queryOne('SELECT * FROM daily_record WHERE id = ?', [recordId]);
    if (!existing) {
      logger.warn('daily-record', `PUT /daily-records/${recordId} - record not found`);
      return res.json({ code: 1001, data: null, message: '记录不存在' });
    }

    const updates = [];
    const params = [];

    const fields = ['weight', 'fetal_heart_rate', 'body_temperature', 'bust', 'waist', 'hip',
                    'blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h',
                    'mood', 'mood_note', 'stool', 'stool_record', 'note',
                    'sleep_start', 'sleep_end', 'diary_html',
                    'blood_pressure_systolic', 'blood_pressure_diastolic',
                    'sleep_hours', 'sleep_quality', 'symptoms', 'exercise_type',
                    'exercise_duration', 'exercise_intensity', 'diet_note', 'medication',
                    'edema_level', 'vaginal_discharge', 'skin_condition', 'urination_frequency',
                    'hcg_value', 'hcg_weeks', 'progesterone', 'estradiol', 'lh', 'gestational_sac', 'gestational_sac_size', 'fundal_height', 'abdominal_girth', 'fetal_position', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est', 'hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid', 'uric_acid', 'uric_acid_period', 'supplement_record', 'intimacy_note', 'intimacy_record',
                    'plan_text', 'plan_date', 'is_plan_done', 'water_intake', 'habit_text',
                    'contraction_count', 'contraction_interval', 'contraction_duration', 'contraction_pain',
                    'fetal_movement_count', 'fetal_movement_duration', 'record_notes', 'custom_records'];

    for (const field of fields) {
      if (field === 'record_notes') {
        if (req.body.record_notes !== undefined) {
          updates.push('record_notes = ?');
          params.push(dailyRules.mergeRecordNotes(existing.record_notes, req.body.record_notes));
        }
        continue;
      }
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        params.push(field === 'custom_records' ? sanitizeCustomRecords(req.body[field]) : req.body[field]);
      }
    }

    if (updates.length === 0) {
      logger.info('daily-record', `PUT /daily-records/${recordId} - no fields to update`);
      return res.json({ code: 1001, data: null, message: '没有需要更新的字段' });
    }

    updates.push("updated_at = datetime('now')");
    params.push(recordId);

    db.run(`UPDATE daily_record SET ${updates.join(', ')} WHERE id = ?`, params);

    const updated = db.queryOne('SELECT * FROM daily_record WHERE id = ?', [recordId]);
    logger.info('daily-record', `PUT /daily-records/${recordId} - updated ${updates.length} fields successfully`);
    res.json({ code: 0, data: shape(updated), message: 'success' });
  } catch (e) {
    logger.error('daily-record', `PUT /daily-records/${req.params.record_id} error`, e);
    res.json({ code: 1001, data: null, message: '更新记录失败，请稍后重试' });
  }
});

router.delete('/daily-records/:record_id', (req, res) => {
  try {
    const recordId = req.params.record_id;
    logger.info('daily-record', `DELETE /daily-records/${recordId}`);
    const existing = db.queryOne('SELECT * FROM daily_record WHERE id = ?', [recordId]);
    if (!existing) {
      logger.warn('daily-record', `DELETE /daily-records/${recordId} - record not found`);
      return res.json({ code: 1001, data: null, message: '记录不存在' });
    }

    db.run('DELETE FROM daily_record WHERE id = ?', [recordId]);
    logger.info('daily-record', `DELETE /daily-records/${recordId} - deleted successfully`);
    res.json({ code: 0, data: null, message: '删除成功' });
  } catch (e) {
    logger.error('daily-record', `DELETE /daily-records/${req.params.record_id} error`, e);
    res.json({ code: 1001, data: null, message: '删除记录失败，请稍后重试' });
  }
});

module.exports = router;
