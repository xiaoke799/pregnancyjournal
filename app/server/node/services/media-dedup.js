/**
 * media-dedup —— 上传内容的**字节级去重**（2026-12-10 新增）
 *
 * 【为什么要有它】
 * 上传链路一直是「每个请求生成一个 UUID 文件名、原样落盘」。同一条 78 MB 的视频
 * 被上传 5 次，磁盘上就是 5 份**逐字节相同**的文件（真机实测 md5 全为
 * `066d759cc04f…`，合计 390 MB，占整个 data 目录 99%）。后果不是"多占一点"：
 * 每份完整备份 380 MB 里 371 MB 是同一段视频的 5 个副本 —— 20G 的盘写 4 份备份就打到 99%，
 * 恢复时也要多搬 5 倍。
 *
 * 【设计取舍】
 * · 只按 `sha256 + size` 建索引，不信任扩展名/文件名：内容相同才复用，宁可不合并也不误合并。
 * · 复用是**只读复用**：新上传的那份副本直接删掉，记录指向已有文件（`media_blob` 只是索引，
 *   不当作"所有权"）。所以删除侧必须配 `hasOtherRefs()`，否则删一条记录会把别的记录的图一起删掉。
 * · 索引表 `media_blob` 可随时重建（清空后重新上传即可回填），它不是数据真源 ——
 *   真源永远是 `pregnancy_photo.file_path` 指向的实际文件。
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const db = require('../db');
const logger = require('../logger');
const config = require('../config');
const pathGuard = require('./path-guard');

const TABLE = 'media_blob';
let _tableReady = false;

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(filePath);
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

async function _ensureTable() {
  if (_tableReady) return;
  await db.run(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sha256, size)
  )`);
  _tableReady = true;
}

/**
 * 复用前的路径锚定（2026-12-17 第 88 轮）。
 *
 * `media_blob` 是**索引**，里面的绝对路径会随着「数据目录整体搬迁 / 拷库 / 换盘」变成
 * 指向**别的目录**的陈旧路径。旧逻辑只判 `existsSync`：只要那个文件还在（哪怕在旧的
 * STORAGE_DIR 里），就把新记录指过去 —— 结果相册里出现一条「记录在、文件在、但
 * `GET /photos/:id/file` 因为越界被拒」的裂图，删它还会被当成越界路径「只删记录不动文件」。
 *
 * 真跑取证：把 nas-r46 整目录拷成 r88-nas 起新实例，上传同内容图片/视频，
 * 日志明写「复用 …\nas-stats\…png」「复用 …\nas-r36\…mp4」—— 两条新记录都指到别的目录。
 */
function _allowedBlobPath(p) {
  return pathGuard.isAllowedUnder(p, [config.PHOTOS_DIR, config.MEDIA_DIR]);
}

function _allowedThumbPath(p) {
  return pathGuard.isAllowedUnder(p, [config.THUMBNAILS_DIR, config.PHOTOS_DIR, config.MEDIA_DIR]);
}

/**
 * 若已有同内容文件，返回其路径（并顺手清掉索引里已失效的行）；否则 null。
 * 索引行存在但文件没了 ⇒ 删行 + 返回 null（让调用方按新文件入库），不能拿一条死路径去复用。
 * 索引行指向允许目录之外（搬迁/拷库留下的陈旧索引）⇒ 同样删行 + null。
 * 清掉是安全的：`media_blob` 不是数据真源，下一次上传会重新登记一行。
 */
async function findExistingBlob(sha256, size) {
  await _ensureTable();
  const row = await db.queryOne(`SELECT file_path FROM ${TABLE} WHERE sha256 = ? AND size = ?`, [sha256, size]);
  if (!row || !row.file_path) return null;
  if (!fs.existsSync(row.file_path)) {
    await db.run(`DELETE FROM ${TABLE} WHERE sha256 = ? AND size = ?`, [sha256, size]);
    logger.warn('photo', `去重索引失效（文件已不在）：${row.file_path} —— 索引行已清，按新文件入库`);
    return null;
  }
  if (!_allowedBlobPath(row.file_path)) {
    await db.run(`DELETE FROM ${TABLE} WHERE sha256 = ? AND size = ?`, [sha256, size]);
    logger.warn('photo', `去重索引指向相册/媒体目录之外（数据目录搬迁后的陈旧索引）：${row.file_path} —— 索引行已清，按新文件入库`);
    return null;
  }
  return row.file_path;
}

/** 同内容文件所属记录里已有的缩略图/封面路径（视频封面、图片缩略图都在这一步复用） */
async function findThumbOf(filePath) {
  const row = await db.queryOne(
    `SELECT thumbnail_path FROM pregnancy_photo WHERE file_path = ? AND thumbnail_path IS NOT NULL AND thumbnail_path <> '' LIMIT 1`,
    [filePath]
  );
  if (row && row.thumbnail_path && fs.existsSync(row.thumbnail_path) && _allowedThumbPath(row.thumbnail_path)) {
    return row.thumbnail_path;
  }
  return null;
}

async function registerBlob(sha256, size, filePath) {
  await _ensureTable();
  await db.run(
    `INSERT INTO ${TABLE} (sha256, size, file_path) VALUES (?, ?, ?)
     ON CONFLICT(sha256, size) DO UPDATE SET file_path = excluded.file_path`,
    [sha256, size, filePath]
  );
}

/** 文件被真正删掉时同步清索引（不清也不致命，下次 findExistingBlob 会自愈） */
async function forgetBlobByPath(filePath) {
  await _ensureTable();
  await db.run(`DELETE FROM ${TABLE} WHERE file_path = ?`, [filePath]);
}

/**
 * 除 `exceptId` 之外，还有没有别的记录引用这个路径。
 * 删除侧必须先问这一句 —— 去重之后一份文件可能被 N 条记录共享。
 */
async function hasOtherRefs(filePath, exceptId) {
  return otherRefCount(exceptId, [filePath]) > 0;
}

/**
 * 一组路径（原文件 / 缩略图）里有没有仍被**别的记录**引用。
 * 删除侧要用这个而不是 hasOtherRefs：复用来的缩略图（视频封面）也会被别的记录指到，
 * 只判 file_path 会把封面删掉，于是留下一条"有视频没封面"的残记录。
 */
async function otherRefCount(exceptId, paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return 0;
  const placeholders = list.map(() => '?').join(' OR file_path = ');
  const sql = `SELECT COUNT(*) AS n FROM pregnancy_photo WHERE (file_path = ${placeholders} OR thumbnail_path IN (${list.map(() => '?').join(', ')})) AND id <> ?`;
  const row = await db.queryOne(sql, [...list, ...list, exceptId]);
  return row ? Number(row.n) : 0;
}

/**
 * 上传落盘后的去重入口：命中则删掉新副本、返回可复用的路径；未命中登记索引后返回新路径。
 * @returns {{ path: string, reused: boolean, thumb: string|null, sha256: string, size: number }}
 */
async function adoptUploadedFile(newPath) {
  let size = 0;
  try { size = fs.statSync(newPath).size; } catch (e) { size = 0; }
  let sha256 = null;
  try { sha256 = await hashFile(newPath); } catch (e) {
    logger.warn('photo', `去重哈希失败（按未去重处理）：${e.message}`);
    return { path: newPath, reused: false, thumb: null, sha256: null, size };
  }
  const existing = await findExistingBlob(sha256, size);
  if (!existing || path.resolve(existing) === path.resolve(newPath)) {
    return { path: newPath, reused: false, thumb: null, sha256, size };
  }
  // 复用：删掉刚落盘的那份副本（删不掉就留着，recon 会报孤儿，不影响正确性）
  let removed = false;
  try { fs.unlinkSync(newPath); removed = true; } catch (e) {
    logger.warn('photo', `去重命中但删副本失败（保留为孤儿）：${newPath} ${e.message}`);
  }
  logger.info('photo', `内容去重：复用 ${existing}，省 ${(size / 1048576).toFixed(1)} MB${removed ? '' : '（副本未删掉）'}`);
  const thumb = await findThumbOf(existing);
  return { path: existing, reused: true, thumb, sha256, size };
}

/**
 * 启动时整表巡检（2026-12-17 第 89 轮）。
 *
 * `findExistingBlob` 的路径锚定是**用到才清**：只有在「又有人上传了同一份内容」时，
 * 那条陈旧索引才会被顺手删掉。如果一个内容再也不上传，它的行就会一直指向旧目录 ——
 * 数据目录搬迁过的库里，整张表可能全是这种行（`media_blob` 只有 sha256/size/file_path，
 * 没有「这条索引属于哪次搬迁」的标记）。所以启动时巡一遍，判据与 findExistingBlob 完全一致：
 * 文件不在 → 删行；文件在但指向允许目录之外 → 删行。
 *
 * 清掉是安全的：`media_blob` 只是内容索引，不是数据真源；真源是 `pregnancy_photo.file_path`。
 * 下次同内容上传会重新登记一行，最坏代价是「本该复用的那次没有复用」。
 */
async function sweepStaleIndex() {
  await _ensureTable();
  let rows = [];
  try {
    rows = await db.queryAll(`SELECT sha256, size, file_path FROM ${TABLE}`);
  } catch (e) {
    return { scanned: 0, removed: 0, gone: 0, outside: 0, error: e.message };
  }
  let gone = 0;
  let outside = 0;
  for (const row of rows) {
    const p = row && row.file_path;
    let reason = null;
    if (!p) reason = 'gone';
    else if (!fs.existsSync(p)) reason = 'gone';
    else if (!_allowedBlobPath(p)) reason = 'outside';
    if (!reason) continue;
    try {
      await db.run(`DELETE FROM ${TABLE} WHERE sha256 = ? AND size = ?`, [row.sha256, row.size]);
    } catch (e) {
      logger.warn('photo', `去重索引巡检删行失败（保留）：${row.sha256} ${e.message}`);
      continue;
    }
    if (reason === 'gone') gone++;
    else outside++;
  }
  const removed = gone + outside;
  if (removed) {
    logger.warn('photo', `去重索引巡检：扫描 ${rows.length} 行，清掉 ${removed} 行（文件已不在 ${gone} / 指向允许目录之外 ${outside}），下次同内容上传会重新登记`);
  }
  return { scanned: rows.length, removed, gone, outside };
}

module.exports = { hashFile, adoptUploadedFile, findExistingBlob, findThumbOf, registerBlob, forgetBlobByPath, hasOtherRefs, otherRefCount, sweepStaleIndex, _ensureTable };
