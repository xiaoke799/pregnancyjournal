/**
 * 视频封面（首帧）生成 —— 相册网格用
 *
 * 【为什么需要】相册网格此前对视频直接 `<video :src=原文件 + '#t=0.5'>`，
 * 等于**每段视频都要把整个文件拉下来**才显示一格封面。真机实测一段 9 月视频
 * 77,964,162 B —— 一屏 5 段就是几百 MB，手机流量和 NAS IO 都受不了。
 * 而且浏览器能不能解出首帧还取决于编码（iPhone 的 HEVC 在很多浏览器官网不放），
 * 放不出来就是一块灰瓦片。
 *
 * 【做法】服务端用 ffmpeg 抽一帧存成 jpg（`poster_<原文件名>.jpg`，与原文件同目录），
 * 数据库的 thumbnail_path 指向它，`/photos/:id/thumbnail` 原样复用既有逻辑。
 *
 * 【纪律】
 *   · **fail-closed**：没有 ffmpeg、抽帧失败、产出为空 —— 一律返回 ok:false，
 *     调用方保持「thumbnail_path = 原文件」的旧行为，绝不假装成功。
 *   · 不阻塞主流程超过 20 秒（ffmpeg 超时即放弃）。
 *   · 封面是孕期隐私数据，落盘即 chmod 600。
 *   · 先试第 1 秒，失败退回第 0 帧（短视频 seek 越界会抽不出帧）。
 *
 * P3-125（2026-12-23）硬化：
 *   · 路径入参只认非空字符串且拒 NUL/控制字符；opts 为 null/数组/非对象不再抛错；
 *   · seekSeconds / maxSide / quality 严格校验（NaN/负数/超大/非数字回落默认；
 *     maxSide 夹 [16,2048]，quality 夹 [2,31]），绝不让脏参数拼进 ffmpeg 滤镜；
 *   · 源路径必须是普通文件（软链 / 目录拒绝），PJ_FFMPEG 与 which 结果必须是普通文件；
 *   · ffmpeg 先写同目录随机临时文件，成功校验非空并 chmod 600 后原子 rename 到正式名，
 *     失败/超时清理临时文件；不再留下半截封面，也不会穿过预置软链写出目录；
 *   · 失败 reason 洗掉控制字符并截 300 码点。
 *
 * 退役条件：相册改为服务端统一生成媒体索引（或引入真正的媒体库）时删除本文件。
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const logger = require('../logger');

const TIMEOUT_MS = 20000;
const MAX_SIDE = 480;
const MIN_SIDE = 16;
const HARD_MAX_SIDE = 2048;
const MAX_SEEK_SECONDS = 3600;
const QUALITY = 4;
const MIN_QUALITY = 2;
const MAX_QUALITY = 31;
const BAD_PATH_RE = /[\u0000-\u001f\u007f]/;

let _probed = false;
let _bin = null;

function _validPath(p) {
  return typeof p === 'string' && p.trim() !== '' && p.length <= 4096 && !BAD_PATH_RE.test(p);
}

function _safeReason(s) {
  const text = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > 300 ? chars.slice(0, 300).join('') : text;
}

function _isRegularFile(p) {
  try { return fs.statSync(p).isFile(); } catch (e) { return false; }
}

/** 找 ffmpeg：环境变量 > 常见绝对路径 > PATH 兜底。找不到返回 null（不抛错）。 */
function resolveFfmpeg() {
  if (_probed) return _bin;
  _probed = true;
  const candidates = [process.env.PJ_FFMPEG, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']
    .filter((c) => _validPath(c));
  for (const c of candidates) {
    try {
      if (_isRegularFile(c)) { _bin = c; return _bin; }
    } catch (e) { /* 忽略 */ }
  }
  try {
    const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], {
      encoding: 'utf8', timeout: 5000,
    });
    if (probe.status === 0 && typeof probe.stdout === 'string' && probe.stdout) {
      const p = probe.stdout.split(/\r?\n/)[0].trim();
      if (_validPath(p) && _isRegularFile(p)) { _bin = p; return _bin; }
    }
  } catch (e) { /* 没有就没有 */ }
  return null;
}

/** 封面落盘路径：与原视频同目录，`poster_<basename>.jpg`（与照片的 thumb_ 前缀区分开） */
function posterPathFor(videoPath) {
  if (!_validPath(videoPath)) return '';
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  if (!base) return '';
  return path.join(dir, `poster_${base}.jpg`);
}

/**
 * 抽首帧。同步（上传后立刻要写库），但带超时。
 * @returns {{ok:boolean, path?:string, bytes?:number, reason?:string}}
 */
function makePoster(videoPath, opts) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const seekSeconds = typeof options.seekSeconds === 'number' && Number.isFinite(options.seekSeconds) &&
    options.seekSeconds >= 0 && options.seekSeconds <= MAX_SEEK_SECONDS
    ? options.seekSeconds
    : 1;
  const rawSide = typeof options.maxSide === 'number' && Number.isFinite(options.maxSide)
    ? Math.floor(options.maxSide) : MAX_SIDE;
  const maxSide = Math.max(MIN_SIDE, Math.min(HARD_MAX_SIDE, rawSide));
  const rawQ = typeof options.quality === 'number' && Number.isFinite(options.quality)
    ? Math.round(options.quality) : QUALITY;
  const quality = Math.max(MIN_QUALITY, Math.min(MAX_QUALITY, rawQ));
  let tmp = '';
  try {
    if (!_validPath(videoPath)) return { ok: false, reason: '视频文件不存在' };
    let stat;
    try { stat = fs.lstatSync(videoPath); } catch (e) { return { ok: false, reason: '视频文件不存在' }; }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0) {
      return { ok: false, reason: stat.isSymbolicLink() ? '视频文件不是普通文件' : '视频文件为空' };
    }

    const ff = _validPath(options.bin) ? options.bin : resolveFfmpeg();
    if (!ff) return { ok: false, reason: '环境无 ffmpeg（保持原文件兜底）' };

    const dest = posterPathFor(videoPath);
    if (!dest) return { ok: false, reason: '无效的视频路径' };
    const dir = path.dirname(dest);
    // 🔴 用「480×480 盒子」约束，而不是 `scale=480:-2`（2026-12-08 真机抓到）：
    //    `scale=480:-2` 是**固定宽度**，竖屏 720×1280 会出 480×853 —— 最长边反而涨到 853，
    //    与「缩到最长边 480」的意图相反，体积也从 9KB 涨到 19KB。手机拍的视频绝大多数是竖屏，
    //    所以这条必须按盒子算：横屏出 480×270，竖屏出 270×480，两边都不超 480。
    //    force_original_aspect_ratio=decrease 保证只缩不放、且保持原始比例，不会被拉伸。
    const run = (ss, outPath) => spawnSync(ff, [
      '-y', '-nostdin', '-loglevel', 'error',
      '-ss', String(ss), '-i', videoPath,
      '-frames:v', '1',
      '-vf', `scale=${maxSide}:${maxSide}:force_original_aspect_ratio=decrease`,
      '-q:v', String(quality),
      outPath,
    ], { timeout: TIMEOUT_MS, encoding: 'utf8' });

    const newTmp = () => path.join(dir, `.poster_tmp_${process.pid}_${crypto.randomBytes(6).toString('hex')}.jpg`);
    tmp = newTmp();
    let r = run(seekSeconds, tmp);
    if ((r.error || r.status !== 0 || !fs.existsSync(tmp)) && seekSeconds > 0) {
      try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
      tmp = newTmp();
      r = run(0, tmp);   // 短视频不足 1 秒时退回首帧
    }
    if (r.error || r.status !== 0 || !fs.existsSync(tmp)) {
      try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
      tmp = '';
      const tail = String(r.stderr || '').trim().split(/\r?\n/).slice(-2).join(' ');
      const why = r.error ? r.error.message : tail;
      return { ok: false, reason: _safeReason(why) || `ffmpeg 退出码 ${r.status}` };
    }
    const size = fs.statSync(tmp).size;
    if (!size) {
      try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
      tmp = '';
      return { ok: false, reason: '抽帧产出为空' };
    }
    try { fs.chmodSync(tmp, 0o600); } catch (e) { /* 隐私：尽力而为 */ }
    fs.renameSync(tmp, dest);
    tmp = '';
    logger.info('视频封面', `生成 ${path.basename(dest)} (${(size / 1024) | 0}KB)`);
    return { ok: true, path: dest, bytes: size };
  } catch (e) {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
    logger.warn('视频封面', `生成失败: ${_safeReason(e && e.message)}`);
    return { ok: false, reason: _safeReason(e && e.message) || '生成失败' };
  }
}

/** 仅供测试重置探测缓存 */
function _resetProbe() {
  _probed = false;
  _bin = null;
}

module.exports = { makePoster, posterPathFor, resolveFfmpeg, MAX_SIDE, TIMEOUT_MS, _safeReason, _resetProbe };