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
 *
 * 2026-12-23（P3-121）补齐的边界：
 *   · 含 NUL / 控制字符的路径一率拒绝 —— 原来 realpathSync 抛 ERR_INVALID_ARG_VALUE
 *     后被 catch 当成「文件不存在」放行（前缀已命中），调用方再传 fs 就可能出问题；
 *   · catch 只放行 ENOENT / ENOTDIR（真的不存在）；EACCES / ELOOP 等解析失败必须拒绝；
 *   · 大小写折叠只在 Windows / macOS 做；fnOS 是大小写敏感的 Linux，原来无条件
 *     toLowerCase 会把 /photos 与 /PHOTOS 当成同一目录，跨目录绕过前缀判断；
 *   · dirs 非数组 / 含非字符串不再抛 TypeError（按无允许目录处理，fail-closed）。
 */
const path = require('path');
const fs = require('fs');
const config = require('../config');

let _allowedDirs = null;
const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';
const BAD_PATH_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MISSING_CODES = new Set(['ENOENT', 'ENOTDIR']);

function _fold(p) {
  return CASE_INSENSITIVE ? p.toLowerCase() : p;
}

function _validPathString(p) {
  return typeof p === 'string' && p.trim() !== '' && !BAD_PATH_CHAR_RE.test(p);
}

/** 目录的「真实」形态：走一遍 realpath，再按当前文件系统语义决定是否折叠大小写。
 *  允许目录本身可能就是软链（NAS 上把相册挂到别的盘），
 *  比较的两边必须都在真实路径坐标系里，否则会把自己人误判成越界。 */
function realLower(p) {
  let r = path.resolve(p);
  try { r = fs.realpathSync(r); } catch (e) { /* 不存在时退回字面路径 */ }
  return _fold(r);
}

/** 用户文件允许存在的根目录（已 resolve + realpath + 去重） */
function allowedDirs() {
  if (!_allowedDirs) {
    const raw = [config.PHOTOS_DIR, config.THUMBNAILS_DIR, config.MEDIA_DIR, config.BACKUPS_DIR]
      .filter(_validPathString);
    _allowedDirs = [...new Set(raw.map(realLower))];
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
  if (!_validPathString(p)) return false;
  if (!Array.isArray(dirs)) return false;
  const roots = [...new Set(dirs.filter(_validPathString).map(realLower))];
  if (!roots.length) return false;
  const resolved = _fold(path.resolve(p));
  // 先做字面判断：明显越界的路径不必付 realpath 的代价
  if (!roots.some((dir) => resolved.startsWith(dir + path.sep))) return false;
  try {
    const real = _fold(fs.realpathSync(p));
    return roots.some((dir) => real.startsWith(dir + path.sep));
  } catch (e) {
    // 只有「确实不存在」才保留字面判断的结论（删除记录时文件早已不在属正常）。
    // 权限失败 / 软链环 / 参数非法都不能当成合法：宁可拒绝，也不放一个解析不了的目标进去。
    return !!e && MISSING_CODES.has(e.code);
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