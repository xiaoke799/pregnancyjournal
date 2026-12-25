/**
 * 相册「从 NAS 导入」的目录浏览与路径白名单（2026-12-25）。
 *
 * 安全口径与产检 `/files/browse` / `from-nas`（routes/checkup.js 的 _nasRoots / _isNasPathSafe）
 * 保持一致：字面白名单 + realpath 复判，防软链跳出授权目录。
 * 单独成 service 是为了让相册的浏览/导入两条路由共用同一份判据，且不改动产检既有代码。
 */
const fs = require('fs');
const path = require('path');

// 与 routes/photo.js 的上传白名单一致：图片 + 视频；TIFF / PDF 不在其中。
const MEDIA_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif', 'svg']);
const MEDIA_VIDEO_EXTS = new Set([
  'mp4', 'webm', 'mov', 'avi', 'ogg', 'mkv', 'flv', 'wmv', 'm4v',
  '3gp', '3g2', 'mts', 'm2ts', 'ts', 'vob', 'rm', 'rmvb', 'asf',
]);
const MEDIA_EXTS = new Set([...MEDIA_IMAGE_EXTS, ...MEDIA_VIDEO_EXTS]);

// 无权限读取时的可操作提示（2026-12-25 真机发现：app 进程是 pregnancyjournal 用户，
// 读不了用户家目录 /vol1/1000；旧文案只回「目录读取失败」，用户不知道要先去应用中心授权目录）
const PERM_DENIED_MSG = '没有权限读取该目录，请在 飞牛应用中心 → 孕程记 → 授权目录 中添加该文件夹后重试';

function _splitRoots(val) {
  const out = [];
  for (const raw of String(val || '').split(path.delimiter)) {
    const p = raw.trim();
    if (!p) continue;
    out.push(p.replace(/\\/g, '/').replace(/\/+$/, '') || '/');
  }
  return out;
}

/** 用户明确配置的根：授权目录优先，其次应用共享目录（真机虚拟根只展示这些，避免把 /vol1 这类读不了的卷根摆出来） */
function explicitRoots() {
  return [...new Set([
    ..._splitRoots(process.env.TRIM_DATA_ACCESSIBLE_PATHS),
    ..._splitRoots(process.env.TRIM_DATA_SHARE_PATHS),
  ])];
}

/** 可浏览根目录：共享目录 + 授权目录 + 常见存储卷（每次调用读取，测试/运行期改 env 立即生效） */
function roots() {
  const set = new Set(explicitRoots());
  for (let i = 1; i <= 10; i += 1) set.add('/vol' + i);
  set.add('/home');
  set.add('/share');
  return [...set];
}

/** 当前进程能否真正列出这个目录（只 exists/stat 不够：父目录可 stat，readdir 仍可能 EACCES） */
function canListDir(p) {
  try {
    if (!fs.statSync(p).isDirectory()) return false;
    fs.readdirSync(p);
    return true;
  } catch (e) {
    return false;
  }
}

function isPermError(e) {
  return !!(e && (e.code === 'EACCES' || e.code === 'EPERM'));
}

function inRoots(x, list) {
  for (const a of list) {
    if (a === '/') return true;
    if (x === a || x.startsWith(a + '/')) return true;
  }
  return false;
}

function _normPath(p) {
  return path.normalize(p).replace(/\\/g, '/');
}

/** 只做字面白名单判断（不访问磁盘）：路径是否落在授权根内。用于先区分「越界」与「文件不在了」。 */
function isLexicallySafe(p) {
  if (typeof p !== 'string' || !p) return false;
  const normalized = _normPath(p);
  if (normalized === '/') return true;
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const list = roots();
  return inRoots(fold(normalized), list.map(fold));
}

/** 路径是否在 NAS 授权根内：先字面判断，再 realpath 复判（防软链跳到授权目录外；Windows 大小写不敏感） */
function isSafePath(p) {
  if (!isLexicallySafe(p)) return false;
  const normalized = _normPath(p);
  if (normalized === '/') return true;
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const list = roots();
  try {
    const real = fold(fs.realpathSync(normalized).replace(/\\/g, '/'));
    const realRoots = list.map((a) => {
      try { return fold(fs.realpathSync(a).replace(/\\/g, '/')); } catch (e) { return fold(a); }
    });
    return inRoots(real, realRoots);
  } catch (e) {
    return false;
  }
}

function _samePath(a, b) {
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  return fold(_normPath(a)) === fold(_normPath(b));
}

/**
 * 浏览时「上层」按钮应回到的路径。
 * 显式授权根/共享根是浏览器的顶层入口：它的父目录必须回虚拟根 `/`，
 * 不能按文件系统拼出 `/vol1/@appshare` 这类未授权目录（真机 app 用户读不了 → 点上层报无权限且回不去；
 * 若恰好有权限，则会跑出授权目录之外浏览）。
 */
function parentOf(normalized) {
  const norm = _normPath(normalized);
  if (norm === '/' || norm === '.') return null;
  if (explicitRoots().some((r) => _samePath(r, norm))) return '/';
  const absParent = path.dirname(norm).replace(/\\/g, '/');
  return isSafePath(absParent) ? absParent : '/';
}

function isMediaName(name) {
  const ext = path.extname(String(name || '')).toLowerCase().slice(1);
  return MEDIA_EXTS.has(ext);
}

function _sortEntries(a, b) {
  if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
  try { return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }); } catch (e) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }
}

/**
 * 浏览 NAS 目录（仅目录 + 图片/视频文件）。
 * @returns {{code:0,data:object}|{code:1001,message:string}}
 */
function browse(rawPath) {
  let reqPath = rawPath;
  if (typeof reqPath !== 'string' || reqPath === '') reqPath = '/';
  const normalized = path.normalize(reqPath).replace(/\\/g, '/');

  if (normalized === '/' || normalized === '.') {
    // 配了授权目录/共享目录就只摆这些可读根（真机上 /vol1 对 app 用户是 EACCES，摆出来只会点进去报错）；
    // 都没配时才退回通用卷根，并同样过滤掉当前用户列不出来的目录。
    const explicit = explicitRoots();
    const candidates = explicit.length ? explicit : roots();
    const entries = candidates
      .filter(canListDir)
      .map((p) => ({
        name: p.split('/').filter(Boolean).pop() || p,
        path: p,
        type: 'dir',
        size: null,
        mtime: null,
      }))
      .sort(_sortEntries);
    return { code: 0, data: { path: '/', parent: null, entries } };
  }

  // 顺序很重要（2026-12-25 审查修订）：先字面白名单 → 再 stat 区分「无权限 / 不存在」→
  // 最后 realpath 复判防软链跳出。旧顺序先 isSafePath（内部 realpath），目录不存在会被误报成
  // 「路径不在允许范围内」，而白名单外路径的 stat 时机又会变成存在性探针。
  if (!isLexicallySafe(normalized)) return { code: 1001, message: '路径不在允许范围内' };
  let dirStat = null;
  try { dirStat = fs.statSync(normalized); } catch (e) {
    if (isPermError(e)) return { code: 1001, message: PERM_DENIED_MSG };
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return { code: 1001, message: '目录不存在' };
    return { code: 1001, message: '目录读取失败' };
  }
  if (!dirStat || !dirStat.isDirectory()) return { code: 1001, message: '目录不存在' };
  if (!isSafePath(normalized)) return { code: 1001, message: '路径不在允许范围内' };

  const parentPath = parentOf(normalized);
  const entries = [];
  let dirents = [];
  try { dirents = fs.readdirSync(normalized, { withFileTypes: true }); } catch (e) {
    if (isPermError(e)) return { code: 1001, message: PERM_DENIED_MSG };
    return { code: 1001, message: '目录读取失败' };
  }
  for (const dirent of dirents) {
    if (!dirent || typeof dirent.name !== 'string' || dirent.name.startsWith('.')) continue;
    const entryPath = path.join(normalized, dirent.name);
    let st = null;
    try { st = fs.statSync(entryPath); } catch (e) { continue; } // 坏软链 / 悬挂 junction / 无权限条目直接跳过
    const entrySafe = isSafePath(entryPath);
    if (!entrySafe) continue; // 软链指向授权目录之外：浏览都不展示，导入侧还会再判一次
    const isDir = st.isDirectory();
    if (!isDir && (!st.isFile() || !isMediaName(dirent.name))) continue;
    entries.push({
      name: dirent.name,
      path: entryPath.replace(/\\/g, '/'),
      type: isDir ? 'dir' : 'file',
      size: isDir ? null : st.size,
      mtime: st.mtime.getTime(),
    });
  }
  entries.sort(_sortEntries);
  return { code: 0, data: { path: normalized, parent: normalized === '/' ? null : parentPath, entries } };
}

module.exports = {
  roots, explicitRoots, canListDir, isLexicallySafe, isSafePath, parentOf, isMediaName, browse,
  PERM_DENIED_MSG,
  MEDIA_IMAGE_EXTS, MEDIA_VIDEO_EXTS, MEDIA_EXTS,
};