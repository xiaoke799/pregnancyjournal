/**
 * 上传临时文件 → 最终目录的「移动」——跨文件系统时自动降级为复制+删除。
 *
 * 【为什么必须有这一层】
 * 三个上传入口（相册 `photo.js`、产检照片/报告 `checkup.js`、日记插图 `daily-record.js`）
 * 都是「multer 先写 `${DATA_DIR}/.upload-tmp` → rename 到 PHOTOS_DIR/MEDIA_DIR」。
 * `rename(2)` **只在同一个文件系统内**才是原子的改名；源与目标分属两个挂载点时会
 * 直接失败并返回 `EXDEV`（Invalid cross-device link），Node 表现为抛 `EXDEV`。
 *
 * 而这在 NAS 上不是罕见配置：fnOS 用户可以单独给「照片」授权一个目录 / 存储空间，
 * 于是 `DATA_DIR` 在系统盘、`PHOTOS_DIR` 在数据盘 —— 每个上传都会 500
 * （`code:1001` + "EXDEV: cross-device link not permitted"），用户看到的是
 * 「上传失败」，谁也想不到是挂载点不同。默认安装（全在 STORAGE_DIR 下）不会触发，
 * 所以本地回归永远是绿的 —— 这正是它一直没被发现的原因。
 *
 * 【降级口径】
 *   · 先 `renameSync`：同卷时保持原子改名，行为与以前完全一致（零成本）。
 *   · 只有 `EXDEV` 才走「copyFile + unlink 源」；其它错误（ENOENT / EACCES / ENOSPC）
 *     原样抛出 —— 那些是真错误，不能被悄悄降级掩盖。
 *   · copy 成功而 unlink 失败时不抛：临时目录启动时会被清理，残留不会变成孤儿。
 *   · copy **中途失败**（ENOSPC / EDQUOT / EIO）必须回滚写了一半的目标文件：copyFileSync
 *     出错不会自己清理 dst，而 dst 是直接落在**最终目录**（相册/产检/日记）里的 ——
 *     调用方的 staged 列表在 move 成功后才登记，catch 里清不到它（2026-12-22 P3-62）。
 *   · **目标原本已存在**（同名覆盖）时先在同目录备份旧文件：跨卷覆盖失败要恢复旧内容，
 *     不能像旧实现那样把用户已有文件一并 unlink 掉（P3-124）。备份复制失败则直接放弃，
 *     绝不触碰旧目标；成功后删备份，失败后 rename 备份回目标（同目录原子）。
 *   · 权限由调用方在移动后 `chmod 600`（copyFile 会按 umask 创建 644，两边口径一致）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../logger');

function _badPath(p) {
  return typeof p !== 'string' || !p.trim() || p.indexOf('\0') !== -1 || /[\u0000-\u001f\u007f]/.test(p);
}

function _errMsg(e) {
  const s = e && typeof e.message === 'string' ? e.message : String(e || '未知错误');
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ').trim().slice(0, 200);
}

function _backupPath(dst) {
  const dir = path.dirname(dst);
  const base = path.basename(dst).slice(0, 80);
  for (let i = 0; i < 5; i++) {
    const candidate = path.join(dir, `.${base}.pj-bak-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try { if (!fs.existsSync(candidate)) return candidate; } catch (e) { return candidate; }
  }
  return path.join(dir, `.${base}.pj-bak-${process.pid}-${Date.now()}`);
}

function _unlinkQuiet(p, why) {
  try { fs.unlinkSync(p); } catch (e2) {
    if (e2 && e2.code !== 'ENOENT') logger.warn('上传', `跨挂载复制失败后清理半个目标文件失败（${why}）: ${_errMsg(e2)}`);
  }
}

/**
 * @param {string} src 源（通常是 .upload-tmp 里的 multer 临时文件）
 * @param {string} dst 目标（最终目录，父目录必须已存在）
 * @returns {{ mode: 'rename'|'copy', bytes?: number }}
 */
function moveFileSync(src, dst) {
  if (_badPath(src)) throw Object.assign(new Error('moveFileSync: src 必须是非空路径字符串'), { code: 'EINVAL' });
  if (_badPath(dst)) throw Object.assign(new Error('moveFileSync: dst 必须是非空路径字符串'), { code: 'EINVAL' });
  try {
    fs.renameSync(src, dst);
    return { mode: 'rename' };
  } catch (e) {
    if (!e || e.code !== 'EXDEV') throw e;
  }
  // 跨挂载点：复制内容 + 删源。不用 stream —— 上传文件最大 100MB，copyFileSync 走内核快路径。
  // 目标已存在：先完整备份旧目标，避免中途失败时无旧文件可恢复（也不在回滚里误删旧文件）。
  let backupPath = null;
  let dstExisted = false;
  try { dstExisted = fs.existsSync(dst); } catch (e) { dstExisted = false; }
  if (dstExisted) {
    backupPath = _backupPath(dst);
    try {
      fs.copyFileSync(dst, backupPath);
    } catch (e) {
      throw e; // 备份失败时还没碰过 dst，原错误直接抛给调用方
    }
  }
  try {
    fs.copyFileSync(src, dst);
  } catch (e) {
    // 🔴 复制中途失败：目标若原本不存在就直接清掉半个文件；原本存在则用备份原子恢复。
    if (backupPath) {
      try {
        fs.renameSync(backupPath, dst);
        backupPath = null;
      } catch (e2) {
        logger.warn('上传', `跨挂载复制失败后恢复旧目标文件失败（备份 ${path.basename(backupPath)} 留在目标同目录）: ${_errMsg(e2)}`);
      }
    } else {
      _unlinkQuiet(dst, '新建目标');
    }
    throw e;
  }
  if (backupPath) {
    try { fs.unlinkSync(backupPath); } catch (e2) {
      logger.warn('上传', `跨挂载移动成功后删除旧目标备份失败: ${_errMsg(e2)}`);
    }
  }
  let bytes = 0;
  try {
    const st = fs.statSync(dst);
    if (st && Number.isSafeInteger(st.size) && st.size >= 0) bytes = st.size;
  } catch (e2) { /* 统计失败不影响成功与否 */ }
  try { fs.unlinkSync(src); } catch (e3) {
    logger.warn('上传', `跨挂载移动后删除临时文件失败（不影响本次上传）: ${_errMsg(e3)}`);
  }
  logger.info('上传', `跨挂载点移动：rename 不支持（EXDEV），已改为复制 + 删源（${bytes} 字节）`);
  return { mode: 'copy', bytes };
}

module.exports = { moveFileSync };