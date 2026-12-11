/**
 * 文件路径锚定守卫
 *
 * 根因（2026-09-30 上线前检查 阻塞1/阻塞2）：凡是从数据库 / 备份里回读的
 * 文件路径（checkup_report.file_path、pregnancy_photo.file_path 等），都曾被
 * 无条件信任 —— 攻击者可用 import-json 投毒一条指向任意路径的记录，再调
 * 「下载报告 / 删除照片」读出或删除该文件（含应用自身的数据库、推送密钥）。
 *
 * 收口原则：读取侧拒绝（403）、删除侧跳过并告警、导入/恢复写入侧直接置空，
 * 且三处共用同一份「允许目录」清单，只允许应用自己的数据目录。
 */
const path = require('path');
const fs = require('fs');
const config = require('../config');

let _allowedDirs = null;

/** 目录的「真实」形态：走一遍 realpath 再小写。
 *  允许目录本身可能就是软链（NAS 上把相册挂到别的盘），
 *  比较的两边必须都在真实路径坐标系里，否则会把自己人误判成越界。 */
function realLower(p) {
  let r = path.resolve(p);
  try { r = fs.realpathSync(r); } catch (e) { /* 不存在时退回字面路径 */ }
  return r.toLowerCase();
}

/** 用户文件允许存在的根目录（小写、已 resolve + realpath） */
function allowedDirs() {
  if (!_allowedDirs) {
    _allowedDirs = [config.PHOTOS_DIR, config.THUMBNAILS_DIR, config.MEDIA_DIR, config.BACKUPS_DIR]
      .map(realLower);
  }
  return _allowedDirs;
}

/**
 * 路径是否落在**指定的**若干目录内（目录本身不算，必须是其下的文件）。
 *
 * 为什么不直接用 isAllowed()：不同接口能读的目录本来就不同 ——
 * 相册接口不该因为「备份目录也在允许清单里」就能把整份备份包下载走。
 * 这里只做「同一套判据 + 调用方自定目录」，判据（字面 → realpath → 再判）一字不改。
 */
function isAllowedUnder(p, dirs) {
  if (!p || typeof p !== 'string') return false;
  const roots = (dirs || []).filter(Boolean).map(realLower);
  if (!roots.length) return false;
  const resolved = path.resolve(p).toLowerCase();
  // 先做字面判断：明显越界的路径不必付 realpath 的代价
  if (!roots.some((dir) => resolved.startsWith(dir + path.sep))) return false;
  try {
    const real = fs.realpathSync(p).toLowerCase();
    return roots.some((dir) => real.startsWith(dir + path.sep));
  } catch (e) {
    // 文件不存在（如删除记录时文件早已不在）：保留字面判断的结论，
    // 不能因为「解析不了」就把合法路径判成越界。
    return true;
  }
}

/**
 * 路径是否落在允许目录内（目录本身不算，必须是其下的文件）。
 *
 * 🔴 必须解析符号链接（2026-12-06）。原来只做字符串前缀判断：只要在允许目录里
 *    放一个 `link -> ${DATA_DIR}/pregnancyjournal.db`（或指向推送密钥文件）的软链，
 *    字符串判断完全看不出问题，而读取接口 `fs.readFileSync(PHOTOS_DIR/link)`
 *    会老老实实跟过去 —— 从「能看相册」提权到「能读数据库/凭据」。
 *    家庭共用不隔离，不代表允许目录里的软链可以指向任意位置。
 */
function isAllowed(p) {
  return isAllowedUnder(p, allowedDirs());
}

/** 各业务表里存放文件路径的列（导入/恢复写入侧按此识别越界路径行并整行丢弃） */
const PATH_COLUMNS = {
  checkup_photo: ['file_path', 'thumbnail_path'],
  checkup_report: ['file_path'],
  pregnancy_photo: ['file_path', 'thumbnail_path'],
};

module.exports = { allowedDirs, isAllowed, isAllowedUnder, PATH_COLUMNS };
