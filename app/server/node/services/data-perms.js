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
 * 根目录本身若是指向别处的软链也跳过（否则会递归 chmod 到别人的目录）；
 * 根目录是文件系统根 `/` 时拒绝（防参数写错把整盘改成 0700）。
 * marker 只认普通文件：软链/目录一律不读不写；写 marker 用 O_NOFOLLOW（可用时）。
 * Windows 上 chmod 语义不同（也没有 0700 这一说），直接跳过。
 *
 * 【只跑一次】迁移结论写进 marker 文件（内容是版本号），同版本不重复扫：
 * 相册几百 MB 时扫一遍目录还好，但每次重启都扫没有意义。
 */

const fs = require('fs');
const path = require('path');

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const MAX_VERSION_CHARS = 64;

const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

function _normalizeVersion(v) {
  if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) return '0';
  const s = Array.from(String(v).replace(BAD_TEXT, ' ').trim()).slice(0, MAX_VERSION_CHARS).join('').trim();
  return s || '0';
}

function _refusedRoot(root) {
  if (typeof root !== 'string' || !root.trim() || root.indexOf('\0') !== -1) return 'bad-root';
  let resolved;
  try { resolved = path.resolve(root.trim()); } catch (e) { return 'bad-root'; }
  // 文件系统根 / 盘符根：递归 chmod 会波及整盘，必是调用方参数错了
  if (resolved === path.parse(resolved).root) return 'refuse-root';
  return null;
}

function _errText(e) {
  const s = e && typeof e.message === 'string' ? e.message : String(e || '');
  return s.replace(BAD_TEXT, ' ').trim().slice(0, 200);
}

function _markerIsSymlink(markerPath) {
  try {
    return fs.lstatSync(markerPath).isSymbolicLink();
  } catch (e) {
    return false; // 不存在/读不到 ⇒ 交给后续读取逻辑判断
  }
}

function normalizeDataPerms(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return { skipped: true, reason: 'bad-options' };
  }
  const root = options.root;
  const rootBad = _refusedRoot(root);
  if (typeof root !== 'string' || !root.trim() || root.indexOf('\0') !== -1) {
    return { skipped: true, reason: 'no-root' };
  }
  if (rootBad === 'refuse-root') return { skipped: true, reason: 'refuse-root' };
  const markerRaw = options.markerPath;
  if (markerRaw !== undefined && (typeof markerRaw !== 'string' || !markerRaw.trim() || markerRaw.indexOf('\0') !== -1)) {
    return { skipped: true, reason: 'bad-marker' };
  }
  if (process.platform !== 'linux') {
    return { skipped: true, reason: 'not-linux' };
  }
  let rootStat = null;
  try { rootStat = fs.lstatSync(root); } catch (e) { rootStat = null; }
  if (rootStat && rootStat.isSymbolicLink()) {
    return { skipped: true, reason: 'root-symlink' };
  }
  if (!fs.existsSync(root)) return { skipped: true, reason: 'no-dir' };

  const markerPath = markerRaw ? markerRaw : path.join(root, '.perms-normalized');
  const version = _normalizeVersion(options.version);
  const srcLog = (options.log && typeof options.log === 'object') ? options.log : {};
  const log = {
    info: typeof srcLog.info === 'function' ? srcLog.info.bind(srcLog) : function () {},
    warn: typeof srcLog.warn === 'function' ? srcLog.warn.bind(srcLog) : function () {},
  };

  const markerSymlink = _markerIsSymlink(markerPath);
  if (!markerSymlink) {
    try {
      const total = path.resolve(root);
      if (path.resolve(markerPath) === total) {
        return { skipped: true, reason: 'bad-marker' };
      }
      if (fs.readFileSync(markerPath, 'utf8').trim() === version) {
        return { skipped: true, reason: 'already-done' };
      }
    } catch (e) { /* 没跑过 / 读不到 ⇒ 继续扫 */ }
  }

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
      if (!ent || typeof ent.name !== 'string' || !ent.name) { stat.failed++; continue; }
      const full = path.join(dir, ent.name);
      // 符号链接一律不碰：chmod 会跟到目标上，把别人目录里的东西改掉
      if (ent.isSymbolicLink()) continue;
      let lst = null;
      try { lst = fs.lstatSync(full); } catch (e) { stat.failed++; continue; }
      if (!lst || lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        stat.dirs++;
        try {
          if ((lst.mode & 0o777) !== DIR_MODE) {
            fs.chmodSync(full, DIR_MODE);
            stat.changed++;
          }
        } catch (e) { stat.failed++; }
        stack.push(full);
        continue;
      }
      if (!lst.isFile()) continue;
      stat.files++;
      try {
        if ((lst.mode & 0o777) !== FILE_MODE) {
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
  if (!markerSymlink) {
    const text = (partial ? version + ':partial' : version) + '\n';
    let fd = null;
    try {
      // O_NOFOLLOW：即使 marker 在检查后被换成软链，open 也会失败而不是写穿到目标文件
      const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC
        | (fs.constants.O_NOFOLLOW || 0);
      fd = fs.openSync(markerPath, flags, FILE_MODE);
      fs.writeFileSync(fd, text);
      fd = null;
      try { fs.chmodSync(markerPath, FILE_MODE); } catch (e) { /* ignore */ }
    } catch (e) {
      log.warn('权限', `权限归一 marker 写入失败（下次启动会再扫一遍）: ${_errText(e)}`);
    } finally {
      if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignore */ } }
    }
  } else {
    log.warn('权限', '权限归一 marker 是符号链接，已跳过读写（下次启动会再扫一遍）');
  }
  if (partial) log.warn('权限', `权限归一部分失败：${stat.failed} 项改不动，下次启动会重试`);

  return { skipped: false, ...stat };
}

module.exports = { normalizeDataPerms, _normalizeVersion, _refusedRoot, _markerIsSymlink };