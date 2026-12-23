/**
 * HEIC / HEIF → JPEG 转码（纯 JS + WASM，x86 / ARM 通用，无需本地编译）
 *
 * 【为什么需要】
 * 浏览器（Chrome / Edge / Firefox）都**不能**解码 HEIC，而 iPhone（以及部分安卓开启
 * 「高效图片格式」后）拍出来的就是 HEIC。此前应用只按扩展名放行上传，文件能存也能取
 * （接口 200），但前端 <img> 渲染不出来 —— 用户看到的是相册里一张占位图、点开空白，
 * 而且**服务端日志里没有任何报错**，极难发现。
 *
 * 【策略】
 * 上传时把 HEIC 转成**同目录同名的 .jpg** 作为「显示用文件」，**原图保留不删**。
 * 数据库 file_path / thumbnail_path 指向 .jpg；删除记录时连带清理同名原图。
 * 转码失败绝不阻断上传：保留 HEIC 原样入库，由前端提示「该格式无法预览」。
 *
 * P3-125（2026-12-23）硬化：
 *   · 路径入参只接受非空字符串且不含 NUL/控制字符，非字符串不再被 String() 成
 *     `[object Object].jpg` / `null.jpg`；
 *   · opts 为 null / 数组 / 非对象不再解构抛 TypeError；quality 只收 (0,1] 有限数字；
 *   · 源文件必须是普通文件且 ≤ 100MB（与 OCR 的 30MB 同思路，防超大文件把 WASM 堆打爆）；
 *   · 目标已存在时只认普通文件（软链/目录 fail-closed，既不读软链缓存也不覆盖）；
 *   · 转码结果先写同目录临时文件（0600）再原子 rename，失败清理临时文件，不再留下半截 .jpg，
 *     也不会穿过预先放置的软链写到允许目录之外；
 *   · siblingOriginals 只返回存在的普通文件、去重，非法入参返回空数组不抛。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../logger');

const HEIC_EXTS = ['.heic', '.heif'];
// 同名原图可能出现的大小写变体（Linux 区分大小写）
const ORIGINAL_VARIANTS = ['.heic', '.HEIC', '.Heic', '.heif', '.HEIF', '.Heif'];
const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const DEFAULT_QUALITY = 0.9;
const BAD_PATH_RE = /[\u0000-\u001f\u007f]/;

let _convert = null;
let _loadError = null;

function _validPath(p) {
  return typeof p === 'string' && p.trim() !== '' && p.length <= 4096 && !BAD_PATH_RE.test(p);
}

function _safeErr(e) {
  const msg = e && e.message ? String(e.message) : String(e || '');
  return msg.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) || '转码失败';
}

function _load() {
  if (_convert || _loadError) return _convert;
  try {
    _convert = require('heic-convert');
  } catch (e) {
    _loadError = _safeErr(e);
    logger.warn('HEIC', `转码组件加载失败，将跳过 HEIC 转码: ${_loadError}`);
  }
  return _convert;
}

/** 是否支持直接交给浏览器显示的格式（HEIC/HEIF 需要先转码） */
function isHeicFile(filePath) {
  if (!_validPath(filePath)) return false;
  return HEIC_EXTS.includes(path.extname(filePath).toLowerCase());
}

/** `xxx.heic` → `xxx.jpg`（保留同目录同名）；非法路径返回空串 */
function displayPathFor(filePath) {
  if (!_validPath(filePath)) return '';
  return String(filePath).replace(/\.[^.\\/]+$/, '') + '.jpg';
}

/** 找出 `<base>.heic/.heif` 等同名原图（删除记录时一并清理） */
function siblingOriginals(filePath) {
  if (!_validPath(filePath)) return [];
  const base = String(filePath).replace(/\.[^.\\/]+$/, '');
  const found = [];
  const seen = new Set();
  for (const ext of ORIGINAL_VARIANTS) {
    const p = base + ext;
    if (p === filePath) continue;
    try {
      if (!fs.lstatSync(p).isFile()) continue;
      // Windows / macOS 大小写不敏感：sib.heic / sib.HEIC / sib.Heic 指向同一文件，
      // 用 realpath（再按平台折叠）去重，避免删除时对同一文件重复返回/重复 unlink。
      let key = p;
      try { key = fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch (e) { /* 保留字面路径 */ }
      if (process.platform === 'win32' || process.platform === 'darwin') key = key.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(p);
    } catch (e) { /* 不存在或不可读：跳过 */ }
  }
  return found;
}

/**
 * 把 HEIC 转成同名 .jpg（原图保留）。
 * 已存在同名 jpg 时直接复用（幂等，重复调用不会重复转码）。
 * @returns {Promise<{ok: boolean, jpegPath?: string, cached?: boolean, error?: string}>}
 */
async function convertToJpeg(srcPath, opts) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const quality = typeof options.quality === 'number' && Number.isFinite(options.quality) &&
    options.quality > 0 && options.quality <= 1
    ? options.quality
    : DEFAULT_QUALITY;
  if (!isHeicFile(srcPath)) return { ok: false, error: '不是 HEIC 文件' };
  const destPath = displayPathFor(srcPath);
  if (!destPath) return { ok: false, error: '无效的文件路径' };

  let srcStat;
  try {
    srcStat = fs.statSync(srcPath);
  } catch (e) {
    return { ok: false, error: '源文件不存在' };
  }
  if (!srcStat.isFile()) return { ok: false, error: '源文件不是普通文件' };
  if (srcStat.size <= 0) return { ok: false, error: '源文件为空' };
  if (srcStat.size > MAX_INPUT_BYTES) return { ok: false, error: '源文件过大，已跳过转码' };

  // 目标已存在：必须是非软链普通文件才复用；目录/软链一律 fail-closed，避免跟链写出允许目录
  try {
    const dst = fs.lstatSync(destPath);
    if (dst.isSymbolicLink() || !dst.isFile()) return { ok: false, error: '目标路径不是普通文件' };
    return { ok: true, jpegPath: destPath, cached: true };
  } catch (e) { /* 目标不存在：继续转码 */ }

  const convert = _load();
  if (!convert) return { ok: false, error: _loadError || '转码组件不可用' };

  let tmp = '';
  try {
    const buffer = await convert({ buffer: fs.readFileSync(srcPath), format: 'JPEG', quality });
    if (!buffer || !buffer.length) throw new Error('转码结果为空');
    tmp = `${destPath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    fs.writeFileSync(tmp, buffer, { mode: 0o600, flag: 'wx' });
    // 转码产物同样是孕期照片：收紧权限（Linux 生效，Windows 静默）
    try { fs.chmodSync(tmp, 0o600); } catch (e) { /* ignore */ }
    fs.renameSync(tmp, destPath);
    tmp = '';
    return { ok: true, jpegPath: destPath };
  } catch (e) {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
    return { ok: false, error: _safeErr(e) };
  }
}

module.exports = { isHeicFile, convertToJpeg, displayPathFor, siblingOriginals, MAX_INPUT_BYTES };