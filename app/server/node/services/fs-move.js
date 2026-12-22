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
 *   · 权限由调用方在移动后 `chmod 600`（copyFile 会按 umask 创建 644，两边口径一致）。
 */
const fs = require('fs');
const logger = require('../logger');

/**
 * @param {string} src 源（通常是 .upload-tmp 里的 multer 临时文件）
 * @param {string} dst 目标（最终目录，父目录必须已存在）
 * @returns {{ mode: 'rename'|'copy', bytes?: number }}
 */
function moveFileSync(src, dst) {
  try {
    fs.renameSync(src, dst);
    return { mode: 'rename' };
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
  }
  // 跨挂载点：复制内容 + 删源。不用 stream —— 上传文件最大 100MB，copyFileSync 走内核快路径。
  try {
    fs.copyFileSync(src, dst);
  } catch (e) {
    // 🔴 复制中途失败（磁盘满 ENOSPC / 配额 EDQUOT / IO 错）就地回滚半个目标文件（P3-62）：
    //    copyFileSync 失败不会自己删 dst；而 dst 在最终目录（photos/... / checkups/... / diary/...），
    //    不是 .upload-tmp —— 启动清理扫不到，调用方的 staged 列表又是在 move 成功后才登记，
    //    catch 里的清理够不着它。半个孕期隐私文件就以 umask 默认 644 永久留在相册里，且没有任何
    //    数据库记录。源文件保留不动（调用方按失败处理，临时文件由各自 catch 清掉），原错误原样抛出。
    try {
      fs.unlinkSync(dst);
    } catch (e2) {
      // 目标可能压根没建出来（打开就失败）→ ENOENT 属正常；其它错误记一笔，尽力而为
      if (e2 && e2.code !== 'ENOENT') {
        logger.warn('上传', `跨挂载复制失败后清理半个目标文件失败: ${e2.message}`);
      }
    }
    throw e;
  }
  let bytes = 0;
  try { bytes = fs.statSync(dst).size; } catch (e2) { /* 统计失败不影响成功与否 */ }
  try { fs.unlinkSync(src); } catch (e3) {
    logger.warn('上传', `跨挂载移动后删除临时文件失败（不影响本次上传）: ${e3.message}`);
  }
  logger.info('上传', `跨挂载点移动：rename 不支持（EXDEV），已改为复制 + 删源（${bytes} 字节）`);
  return { mode: 'copy', bytes };
}

module.exports = { moveFileSync };