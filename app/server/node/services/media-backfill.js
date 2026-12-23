/**
 * 历史媒体补齐（启动后后台执行，不阻塞启动）
 *
 * 两件事，都是幂等的：
 *   1. **HEIC → JPEG 转码**：应用早期版本把 HEIC 原样入库，浏览器解不开 ⇒ 照片一直显示不出来。
 *   2. **补缩略图**：早期版本没有缩略图，相册网格直接加载全尺寸原图（12MP 约 3~4MB），
 *      手机上又慢又费流量。这里给还没有缩略图的老照片补上。
 *
 * 每张之间留出间隔（缩略图要同步解码，会短暂占用主线程），单次启动有数量上限，
 * 剩下的下次启动继续 —— 宁可多跑几次，也不要让应用启动后卡几分钟。
 * 全程 try/catch，失败只记日志，绝不影响启动。
 */

const fs = require('fs');
const path = require('path');
const logger = require('../logger');
const config = require('../config');
const imageThumb = require('./image-thumb');
// 回填是本应用最集中撞内存的一处：每次启动最多 80 张缩略图 + 500 张 HEIC，
// 全在主进程里解码的话，光是启动就能把 RSS 顶到 300MB 以上且不回落。
// 转码/生成一律走子进程（见 media-exec.js）。
const mediaExec = require('./media-exec');
const videoPoster = require('./video-poster');

// 识别视频用的扩展名集合（与 routes/photo.js 的 VIDEO_EXTS 同源语义；
// 这里独立一份是为了让回填不依赖路由模块，避免循环 require）
const VIDEO_EXTS = new Set([
  'mp4', 'webm', 'mov', 'avi', 'ogg', 'mkv', 'flv', 'wmv', 'm4v',
  '3gp', '3g2', 'mts', 'm2ts', 'ts', 'vob', 'rm', 'rmvb', 'asf',
]);

const MAX_HEIC_PER_RUN = 500;
const MAX_THUMBS_PER_RUN = 80;
const HEIC_DELAY_MS = 200;
const THUMB_DELAY_MS = 1000;   // 解码 JPEG 是同步的，间隔大一点，别让应用发木
const MAX_SCAN_FILES = 20000;  // 路径自愈时最多扫多少个文件
const MAX_SCAN_NODES = 50000;  // 目录/文件节点总预算，防止大量空目录把启动扫描拖住
const MAX_DIR_DEPTH = 32;      // 递归深度上限，防止异常目录树耗尽调用栈
const MAX_PATH_LEN = 4096;
const DEFAULT_DELAY_MS = 3000;
const MAX_DELAY_MS = 3600000;  // 启动延迟上限 1 小时，防 Infinity/超大值立即触发

// 需要回填的表：pathCols 是要改写的路径列；isReport 为 true 时额外更新文件类型字段
const TARGETS = [
  { table: 'pregnancy_photo', select: 'id, file_path, thumbnail_path', pathCols: ['file_path', 'thumbnail_path'] },
  { table: 'checkup_photo', select: 'id, file_path, thumbnail_path', pathCols: ['file_path', 'thumbnail_path'] },
  { table: 'checkup_report', select: 'id, file_path', pathCols: ['file_path'], isReport: true },
];

let _running = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function _cleanText(v, max = 240) {
  let s = '';
  try {
    if (typeof v === 'string') s = v;
    else if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') s = String(v);
    else return '';
  } catch (e) { return ''; }
  s = s.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function _safeErr(e, max = 200) {
  try {
    const msg = e && typeof e.message === 'string'
      ? e.message : (e === null || e === undefined ? '' : String(e));
    return _cleanText(msg, max);
  } catch (_) { return ''; }
}

function _isPlainRow(r) {
  return r !== null && typeof r === 'object' && !Array.isArray(r);
}

function _isSafePath(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= MAX_PATH_LEN && !/[\x00-\x1f\x7f]/.test(p);
}

/** 只把普通文件当作可用媒体：目录 / 软链 / 设备文件一律不当有效（P3-126）。 */
function _isExistingFile(p) {
  if (!_isSafePath(p)) return false;
  try { return fs.lstatSync(p).isFile(); } catch (e) { return false; }
}

function _isSafeBasename(base) {
  return typeof base === 'string' && base.length > 0 && base.length <= 255
    && base !== '.' && base !== '..'
    && base.indexOf('/') === -1 && base.indexOf('\\') === -1
    && !/[\x00-\x1f\x7f]/.test(base);
}

/** 解析启动延迟：只认纯十进制非负整数；非法/负数/Infinity 回落 3000ms，并封顶 1 小时。 */
function _parseDelayMs(raw) {
  if (raw === undefined || raw === null) return DEFAULT_DELAY_MS;
  let s = '';
  if (typeof raw === 'number') s = Number.isFinite(raw) ? String(raw) : '';
  else if (typeof raw === 'string') s = raw.trim();
  else return DEFAULT_DELAY_MS;
  if (!/^\d{1,10}$/.test(s)) return DEFAULT_DELAY_MS;
  const n = Number(s);
  if (!Number.isSafeInteger(n)) return DEFAULT_DELAY_MS;
  return Math.min(MAX_DELAY_MS, n);
}

function _isVideoRow(r) {
  if (!_isPlainRow(r) || !_isSafePath(r.file_path)) return false;
  if (r.media_type === 'video') return true;
  return VIDEO_EXTS.has(path.extname(r.file_path).toLowerCase().slice(1));
}

/**
 * 递归收集「文件名 → 真实路径」；文件名是 uuid，几乎不会重名。
 *
 * ⚠️ 必须用**异步** readdir：照片目录可能有上千个文件，同步递归会把事件循环
 * 整个堵住（NAS 上可达数秒）。而这一步在启动后立刻执行，正好撞上用户首次打开
 * 页面的那几秒 —— 首屏的 HTML / JS / 接口全被堵在后面排队，表现为「首次打开很慢、
 * 甚至白屏」。改成异步后，扫描期间事件循环照常处理请求。
 */
async function _indexDir(dir, index, budget, depth = 0) {
  if (!budget || budget.left <= 0 || depth > MAX_DIR_DEPTH) return;
  if (budget.nodes === undefined) budget.nodes = 0;
  if (budget.nodes >= MAX_SCAN_NODES) { budget.left = 0; return; }
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of entries) {
    if (budget.left <= 0 || budget.nodes >= MAX_SCAN_NODES) return;
    budget.nodes += 1;
    if (!ent || typeof ent.name !== 'string' || !ent.name || ent.name === '.' || ent.name === '..') continue;
    const p = path.join(dir, ent.name);
    try {
      if (ent.isDirectory()) await _indexDir(p, index, budget, depth + 1);
      else if (ent.isFile()) {
        budget.left -= 1;
        if (!index.has(ent.name)) index.set(ent.name, p);
      }
    } catch (e) { /* 单个条目失败不影响整体 */ }
  }
}

/**
 * 路径自愈：记录指向的文件**不存在**时，按文件名在当前照片/媒体目录里找回来并改写记录。
 *
 * 专治 v0.0.27 → v0.0.29 迁移里最可能出现的一类 404：
 * 文件已经被 `cmd/upgrade_init` 搬进持久目录，但数据库里的路径还是**旧安装目录**——
 * 例如迁移标记 `.storage_migrated_v1` 已存在（`storage-migrate.js` 直接 return，不再重写路径），
 * 或用户换过存储卷导致旧路径前缀对不上。
 * 只在「basename 命中 + 目标文件真实存在」时才改；文件名叫 uuid，不会误配。
 */
async function healPaths(db) {
  if (!db || typeof db.queryAll !== 'function') return { fixed: 0, scanned: 0 };
  const index = new Map();
  const budget = { left: MAX_SCAN_FILES, nodes: 0 };
  for (const root of [config.PHOTOS_DIR, config.MEDIA_DIR]) await _indexDir(root, index, budget);
  if (!index.size) return { fixed: 0, scanned: 0 };

  let fixed = 0;
  for (const t of TARGETS) {
    let rows = [];
    try {
      const raw = db.queryAll(`SELECT ${t.select} FROM ${t.table}`);
      rows = Array.isArray(raw) ? raw : [];
    } catch (e) { continue; }
    for (const row of rows) {
      if (!_isPlainRow(row)) continue;
      const cur = row.file_path;
      if (!_isSafePath(cur)) continue;                   // 脏行/非字符串不处理，避免 path.basename 抛错中断整轮
      if (_isExistingFile(cur)) continue;                // 路径本来就有效（且是普通文件），别动
      const base = path.basename(cur);
      if (!_isSafeBasename(base)) continue;
      const hit = index.get(base);
      if (!hit) continue;
      try {
        db.run(`UPDATE ${t.table} SET file_path = ? WHERE id = ?`, [hit, row.id]);
        if (t.pathCols.includes('thumbnail_path')) {
          // 缩略图先指回原图（等于"没有缩略图"），稍后由缩略图回填生成
          db.run(`UPDATE ${t.table} SET thumbnail_path = ? WHERE id = ?`, [hit, row.id]);
        }
        fixed += 1;
        logger.info('媒体补齐', `路径自愈: ${_cleanText(base, 120)} → ${_cleanText(hit, 240)}`);
      } catch (e) { /* 单条失败不影响其它 */ }
    }
  }
  return { fixed, scanned: index.size };
}

async function _collectHeicJobs(db) {
  if (!db || typeof db.queryAll !== 'function') return [];
  const jobs = [];
  for (const t of TARGETS) {
    let rows = [];
    try {
      const raw = db.queryAll(
        `SELECT ${t.select} FROM ${t.table} WHERE file_path LIKE '%.heic' OR file_path LIKE '%.heif'`
      );
      rows = Array.isArray(raw) ? raw : [];
    } catch (e) {
      logger.warn('媒体补齐', `查询 ${t.table} 失败: ${_safeErr(e)}`);
      continue;
    }
    for (const row of rows) {
      if (!_isPlainRow(row)) continue;
      if (_isSafePath(row.file_path) && _isExistingFile(row.file_path)) jobs.push({ target: t, row });
    }
  }
  return jobs;
}

async function _convertOne(db, job) {
  if (!_isPlainRow(job) || !_isPlainRow(job.row) || !job.target || typeof job.target.table !== 'string'
    || !Array.isArray(job.target.pathCols)) return false;
  const target = job.target;
  const row = job.row;
  if (!_isSafePath(row.file_path)) return false;
  let result;
  try {
    result = await mediaExec.convertHeic(row.file_path);
  } catch (e) {
    logger.warn('媒体补齐', `跳过 ${_cleanText(row.file_path, 180)}: ${_safeErr(e)}`);
    return false;
  }
  if (!result || typeof result !== 'object' || !result.ok || typeof result.jpegPath !== 'string' || !result.jpegPath) {
    const reason = result && typeof result.error === 'string' ? result.error : '转码失败';
    logger.warn('媒体补齐', `跳过 ${_cleanText(row.file_path, 180)}: ${_cleanText(reason, 160)}`);
    return false;
  }
  try {
    const sets = ['file_path = ?'];
    const params = [result.jpegPath];
    // 图片缩略图就是原图（见 photo.js 的 _getThumbnailPath），一并指过去；缩略图稍后单独补
    if (target.pathCols.includes('thumbnail_path') && row.thumbnail_path !== undefined) {
      sets.push('thumbnail_path = ?');
      params.push(result.jpegPath);
    }
    if (target.isReport) {
      sets.push("file_type = 'jpg'", "mime_type = 'image/jpeg'", 'file_size = ?');
      try { params.push(fs.statSync(result.jpegPath).size); } catch (e) { params.push(0); }
    }
    params.push(row.id);
    db.run(`UPDATE ${target.table} SET ${sets.join(', ')} WHERE id = ?`, params);
    return true;
  } catch (e) {
    logger.warn('媒体补齐', `写库失败 ${_cleanText(row.id, 80)}: ${_safeErr(e)}`);
    return false;
  }
}

/** 给还没有缩略图的相册照片补一张（产检照片/报告在前端是全尺寸展示，不需要） */
async function _backfillThumbnails(db, opts = {}) {
  if (!db || typeof db.queryAll !== 'function') return { done: 0, failed: 0, left: 0 };
  let rows = [];
  try {
    // 一并覆盖视频：视频此前没有封面（前端直接拉原文件取首帧，一屏几百 MB），
    // 现在由 videoPoster 抽一帧 jpg；仍沿用「非 'photo' 硬过滤」的老教训 ——
    // 上传接口在客户端没传 media_type 时会存成 'image'，老记录还可能是 NULL。
    const raw = db.queryAll(
      'SELECT id, file_path, thumbnail_path, media_type FROM pregnancy_photo'
    );
    rows = Array.isArray(raw) ? raw : [];
  } catch (e) {
    logger.warn('媒体补齐', `查询相册照片失败: ${_safeErr(e)}`);
    return { done: 0, failed: 0, left: 0 };
  }
  const jobs = rows.filter((r) => {
    if (!_isPlainRow(r) || !_isSafePath(r.file_path)) return false;
    if (!_isExistingFile(r.file_path)) return false;
    // 没有缩略图、缩略图就是原图、或缩略图文件丢了（例如从「不含缩略图」的备份恢复后）→ 都补一张
    const tp = typeof r.thumbnail_path === 'string' ? r.thumbnail_path : '';
    const need = !tp || tp === r.file_path || !_isExistingFile(tp);
    if (!need) return false;
    return _isVideoRow(r) ? !!videoPoster.resolveFfmpeg() : imageThumb.canGenerate(r.file_path);
  });
  if (!jobs.length) return { done: 0, failed: 0, left: 0 };

  const opt = _isPlainRow(opts) ? opts : {};
  const waitMs = typeof opt.delayMs === 'number' && Number.isFinite(opt.delayMs) && opt.delayMs >= 0
    ? Math.min(THUMB_DELAY_MS, opt.delayMs) : THUMB_DELAY_MS;
  let done = 0;
  let failed = 0;
  for (const row of jobs.slice(0, MAX_THUMBS_PER_RUN)) {
    let t = null;
    try {
      if (_isVideoRow(row)) {
        const poster = videoPoster.makePoster(row.file_path);
        t = poster && typeof poster.path === 'string' && poster.path ? poster.path : null;
      } else {
        const thumb = await mediaExec.makeThumbnail(row.file_path);
        t = typeof thumb === 'string' && thumb ? thumb : null;
      }
    } catch (e) {
      failed += 1;
      logger.warn('媒体补齐', `缩略图生成异常 ${_cleanText(row.id, 80)}: ${_safeErr(e)}`);
      if (waitMs) await sleep(waitMs);
      continue;
    }
    if (t) {
      try { db.run('UPDATE pregnancy_photo SET thumbnail_path = ? WHERE id = ?', [t, row.id]); done += 1; }
      catch (e) { failed += 1; logger.warn('媒体补齐', `缩略图写库失败 ${_cleanText(row.id, 80)}: ${_safeErr(e)}`); }
    } else {
      failed += 1;
    }
    if (waitMs) await sleep(waitMs);
  }
  return { done, failed, left: Math.max(0, jobs.length - MAX_THUMBS_PER_RUN) };
}

/**
 * 缩略图路径自愈：源文件目录搬了、缩略图还留在旧目录时，把缩略图路径对齐到新目录。
 *
 * 🔴 为什么单独一遍（2026-12-08 真机抓到）：`healPaths` 只在 **file_path 失效** 时才动手，
 * 而这次的真实形态是 file_path 已经被修好（photos → media），缩略图却仍指着旧目录里
 * 那张"还在"的 poster：文件能读到 ⇒ 不触发任何补救 ⇒ 一直发旧封面（480×853、21KB），
 * 等哪天旧目录被清，缩略图直接 404 退回整段视频。用户视角是"封面怎么变糊了/又变灰了"。
 *
 * 判据：
 *   · 同目录且文件存在 → 正常，不动；
 *   · 新目录里有同名文件（poster_<uuid>.jpg / <uuid>_thumb.jpg 都是同 basename 迁移）→ 指过去；
 *   · 新目录没有 → 把 thumbnail_path 指回原文件（等价"没有缩略图"），交给缩略图回填补一张。
 */
async function healThumbPaths(db) {
  if (!db || typeof db.queryAll !== 'function') return { fixed: 0 };
  let rows = [];
  try {
    const raw = db.queryAll('SELECT id, file_path, thumbnail_path FROM pregnancy_photo');
    rows = Array.isArray(raw) ? raw : [];
  } catch (e) {
    logger.warn('媒体补齐', `缩略图路径自愈查询失败: ${_safeErr(e)}`);
    return { fixed: 0 };
  }
  let fixed = 0;
  for (const r of rows) {
    if (!_isPlainRow(r)) continue;
    const tp = r.thumbnail_path;
    const fp = r.file_path;
    if (!_isSafePath(tp) || !_isSafePath(fp) || tp === fp) continue;
    if (!_isExistingFile(fp)) continue;          // 源文件本身失效的，交给 healPaths
    const dirOfFile = path.dirname(fp);
    if (path.dirname(tp) === dirOfFile && _isExistingFile(tp)) continue;

    // 只用合法 basename 在源文件同目录里找同名缩略图：.. / 分隔符 / 控制字符一律不拼，
    // 防止脏 thumbnail_path 把缩略图指到源文件目录外（P3-126）。
    let target = fp;
    const base = path.basename(tp);
    if (_isSafeBasename(base)) {
      const candidate = path.join(dirOfFile, base);
      if (path.dirname(candidate) === dirOfFile && _isExistingFile(candidate)) target = candidate;
    }
    try {
      db.run('UPDATE pregnancy_photo SET thumbnail_path = ? WHERE id = ?', [target, r.id]);
      fixed += 1;
      logger.info('媒体补齐', `缩略图路径自愈: ${_cleanText(path.basename(tp), 120)} → ${_cleanText(path.basename(target), 120)}（${target === fp ? '待重新生成' : '同目录已有'}）`);
    } catch (e) { /* 单条失败不影响其它 */ }
  }
  return { fixed };
}

async function runMediaBackfill(db) {
  if (_running) return;
  _running = true;
  try {
    // 0) 路径自愈（最先做：后面两步都依赖 file_path 能找到文件）
    const h = await healPaths(db);
    if (h.fixed > 0) {
      try { db.saveDb(); } catch (e) { /* 交给定时落盘 */ }
      logger.startup(`路径自愈: 修好 ${h.fixed} 条（扫描 ${h.scanned} 个文件）`);
    }
    // 0.5) 缩略图跟着源文件搬（file_path 正常但 thumbnail 留在旧目录时才会命中）
    const ht = await healThumbPaths(db);
    if (ht.fixed > 0) {
      try { db.saveDb(); } catch (e) { /* 交给定时落盘 */ }
      logger.startup(`缩略图路径自愈: 修好 ${ht.fixed} 条`);
    }

    // 1) HEIC → JPEG
    const collected = await _collectHeicJobs(db);
    const heicJobs = Array.isArray(collected) ? collected : [];
    if (heicJobs.length) {
      logger.startup(`HEIC 回填: 发现 ${heicJobs.length} 张 HEIC 照片需要转码`);
      let done = 0;
      let failed = 0;
      for (const job of heicJobs.slice(0, MAX_HEIC_PER_RUN)) {
        let ok = false;
        try { ok = await _convertOne(db, job); } catch (e) {
          logger.warn('媒体补齐', `HEIC 转换异常: ${_safeErr(e)}`);
          ok = false;
        }
        if (ok) done += 1; else failed += 1;
        if (HEIC_DELAY_MS) await sleep(HEIC_DELAY_MS);
      }
      if (done > 0) { try { db.saveDb(); } catch (e) { /* 交给定时落盘 */ } }
      logger.startup(`HEIC 回填: 完成 ${done} 张，失败 ${failed} 张，剩余 ${Math.max(0, heicJobs.length - MAX_HEIC_PER_RUN)} 张`);
    }

    // 2) 补缩略图
    const r = await _backfillThumbnails(db);
    if (r.done || r.failed) {
      try { db.saveDb(); } catch (e) { /* 交给定时落盘 */ }
      logger.startup(`缩略图回填: 完成 ${r.done} 张，失败 ${r.failed} 张，剩余 ${r.left} 张`);
    }
  } catch (e) {
    logger.warn('媒体补齐', `整体跳过（${_safeErr(e)}）`);
  } finally {
    _running = false;
  }
}

/**
 * 后台启动（不阻塞调用方，不抛异常）
 *
 * ⚠️ 刻意**延迟**几秒再跑，而不是 setImmediate：后端刚起来那几秒正是用户首次打开
 * 页面的时刻，此时哪怕只是扫一遍照片目录，也会跟首屏请求抢资源。晚几秒跑对用户
 * 完全无感（路径自愈/缩略图补齐本来就是后台维护任务），却能把首屏让出来。
 * 排障或测试时可设 PJ_BACKFILL_DELAY_MS=0 立即执行。
 */
function startMediaBackfill(db) {
  const delayMs = _parseDelayMs(process.env.PJ_BACKFILL_DELAY_MS);
  setTimeout(() => {
    runMediaBackfill(db).catch((e) => logger.warn('媒体补齐', _safeErr(e)));
  }, delayMs).unref?.();
}

module.exports = {
  startMediaBackfill, runMediaBackfill, healPaths, healThumbPaths,
  _parseDelayMs, _isSafeBasename, _isExistingFile, _isVideoRow,
  _indexDir, _collectHeicJobs, _convertOne, _backfillThumbnails,
};
