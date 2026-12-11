/**
 * 数据目录权限归一 —— 老数据的「700/775/644」遗留问题一次修平。
 *
 * 【为什么需要】
 * 1) 早期包里打进设备的老照片、老 PDF、`data/*.json` 权限是 **700**（带执行位）。
 *    权限收紧本身不危险，但它是「文件来自哪、属于谁」的脏状态：备份/恢复、
 *    目录浏览、导出都按同一套假设读文件，一旦有人按可执行位理解就会误判；
 *    而且 700 带 x 位意味着这些「数据文件」在任何人眼里都长得像程序。
 * 2) 备份产物里 `files/config/*.json` 是 **775**。根因不在备份代码里写着 775 ——
 *    `fs.copyFileSync` 会**沿用源文件的 mode**（libuv 的行为），而包里
 *    `assets/*.json` 就是 775 ⇒ 备份把源权限原样搬了过去。备份含孕期健康数据，
 *    权限必须由我们自己定，不能跟着源文件漂。
 * 3) 新写入的文件（上传的图片、落盘的库、日志）代码里都已经显式 chmod，
 *    但**老文件不会被重新写**，所以必须有一次主动迁移。
 *
 * 【口径】目录 0700、普通文件 0600、符号链接一律跳过（链过去的东西不归我们管）。
 * Windows 上 chmod 语义不同（也没有 0700 这一说），直接跳过。
 *
 * 【只跑一次】迁移结论写进 marker 文件（内容是版本号），同版本不重复扫：
 * 相册几百 MB 时扫一遍目录还好，但每次重启都扫没有意义。
 */

const fs = require('fs');
const path = require('path');

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

function normalizeDataPerms(options = {}) {
  const root = options.root;
  const markerPath = options.markerPath || path.join(root || '.', '.perms-normalized');
  const version = String(options.version || '0');
  const log = options.log || { info() {}, warn() {} };

  if (!root || process.platform !== 'linux') {
    return { skipped: true, reason: process.platform !== 'linux' ? 'not-linux' : 'no-root' };
  }
  if (!fs.existsSync(root)) return { skipped: true, reason: 'no-dir' };

  try {
    if (fs.readFileSync(markerPath, 'utf8').trim() === version) {
      return { skipped: true, reason: 'already-done' };
    }
  } catch (e) { /* 没跑过 / 读不到 ⇒ 继续扫 */ }

  const stat = { dirs: 0, files: 0, changed: 0, failed: 0 };
  // 根目录自己也要归一到 0700：只改「里面」的话，`<TRIM_PKGVAR>/data` 会停在 0775，
  // 同机其他用户仍能列出目录内容（文件名本身就是线索：backup_2026-12-07.db、
  // photos/2026-11-3x.jpg…）。文件是 0600、子目录是 0700，数据本体读不到，
  // 但「列得出来」和「读不到」是两件事，口径写的是「目录 0700」就应当包括根。
  try {
    if ((fs.statSync(root).mode & 0o777) !== DIR_MODE) {
      fs.chmodSync(root, DIR_MODE);
      stat.changed++;
    }
  } catch (e) { stat.failed++; }
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      stat.failed++;
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      // 符号链接一律不碰：chmod 会跟到目标上，把别人目录里的东西改掉
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        stat.dirs++;
        try {
          if ((fs.statSync(full).mode & 0o777) !== DIR_MODE) {
            fs.chmodSync(full, DIR_MODE);
            stat.changed++;
          }
        } catch (e) { stat.failed++; }
        stack.push(full);
        continue;
      }
      if (!ent.isFile()) continue;
      stat.files++;
      try {
        if ((fs.statSync(full).mode & 0o777) !== FILE_MODE) {
          fs.chmodSync(full, FILE_MODE);
          stat.changed++;
        }
      } catch (e) { stat.failed++; }
    }
  }

  // marker 自己也是数据文件，按同一口径落盘。
  // 🔴 有失败项时**不能**写干净的版本号：否则「这次有 3 个文件没改成」会变成
  //    「永久已完成」，以后每次启动都跳过 —— 而那 3 个文件是什么，谁也没再看见过。
  //    写成 `版本:partial`，下次启动比对不上就会重扫（重扫只是多走一遍目录）。
  const partial = stat.failed > 0;
  try {
    fs.writeFileSync(markerPath, (partial ? version + ':partial' : version) + '\n', { mode: FILE_MODE });
    try { fs.chmodSync(markerPath, FILE_MODE); } catch (e) { /* ignore */ }
  } catch (e) {
    log.warn('权限', `权限归一 marker 写入失败（下次启动会再扫一遍）: ${e.message}`);
  }
  if (partial) log.warn('权限', `权限归一部分失败：${stat.failed} 项改不动，下次启动会重试`);

  return { skipped: false, ...stat };
}

module.exports = { normalizeDataPerms };
