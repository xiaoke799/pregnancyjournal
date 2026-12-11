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
 * 退役条件：相册改为服务端统一生成媒体索引（或引入真正的媒体库）时删除本文件。
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const logger = require('../logger');

const TIMEOUT_MS = 20000;
const MAX_SIDE = 480;
const QUALITY = 4;

let _probed = false;
let _bin = null;

/** 找 ffmpeg：环境变量 > 常见绝对路径 > PATH 兜底。找不到返回 null（不抛错）。 */
function resolveFfmpeg() {
  if (_probed) return _bin;
  _probed = true;
  const candidates = [process.env.PJ_FFMPEG, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) { _bin = c; return _bin; }
    } catch (e) { /* 忽略 */ }
  }
  try {
    const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], {
      encoding: 'utf8', timeout: 5000,
    });
    if (probe.status === 0 && probe.stdout) {
      const p = probe.stdout.split(/\r?\n/)[0].trim();
      if (p && fs.existsSync(p)) { _bin = p; return _bin; }
    }
  } catch (e) { /* 没有就没有 */ }
  return null;
}

/** 封面落盘路径：与原视频同目录，`poster_<basename>.jpg`（与照片的 thumb_ 前缀区分开） */
function posterPathFor(videoPath) {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  return path.join(dir, `poster_${base}.jpg`);
}

/**
 * 抽首帧。同步（上传后立刻要写库），但带超时。
 * @returns {{ok:boolean, path?:string, bytes?:number, reason?:string}}
 */
function makePoster(videoPath, opts = {}) {
  const seekSeconds = typeof opts.seekSeconds === 'number' ? opts.seekSeconds : 1;
  const maxSide = opts.maxSide || MAX_SIDE;
  const quality = opts.quality || QUALITY;
  try {
    if (!videoPath || !fs.existsSync(videoPath)) return { ok: false, reason: '视频文件不存在' };
    const stat = fs.statSync(videoPath);
    if (!stat.isFile() || stat.size === 0) return { ok: false, reason: '视频文件为空' };

    const ff = opts.bin || resolveFfmpeg();
    if (!ff) return { ok: false, reason: '环境无 ffmpeg（保持原文件兜底）' };

    const dest = posterPathFor(videoPath);
    // 🔴 用「480×480 盒子」约束，而不是 `scale=480:-2`（2026-12-08 真机抓到）：
    //    `scale=480:-2` 是**固定宽度**，竖屏 720×1280 会出 480×853 —— 最长边反而涨到 853，
    //    与「缩到最长边 480」的意图相反，体积也从 9KB 涨到 19KB。手机拍的视频绝大多数是竖屏，
    //    所以这条必须按盒子算：横屏出 480×270，竖屏出 270×480，两边都不超 480。
    //    force_original_aspect_ratio=decrease 保证只缩不放、且保持原始比例，不会被拉伸。
    const run = (ss) => spawnSync(ff, [
      '-y', '-nostdin', '-loglevel', 'error',
      '-ss', String(ss), '-i', videoPath,
      '-frames:v', '1',
      '-vf', `scale=${maxSide}:${maxSide}:force_original_aspect_ratio=decrease`,
      '-q:v', String(quality),
      dest,
    ], { timeout: TIMEOUT_MS, encoding: 'utf8' });

    let r = run(seekSeconds);
    if ((r.status !== 0 || !fs.existsSync(dest)) && seekSeconds > 0) {
      r = run(0);   // 短视频不足 1 秒时退回首帧
    }
    if (r.status !== 0 || !fs.existsSync(dest)) {
      const tail = String(r.stderr || '').trim().split(/\r?\n/).slice(-2).join(' ');
      return { ok: false, reason: tail || `ffmpeg 退出码 ${r.status}` };
    }
    const size = fs.statSync(dest).size;
    if (!size) return { ok: false, reason: '抽帧产出为空' };
    try { fs.chmodSync(dest, 0o600); } catch (e) { /* 隐私：尽力而为 */ }
    logger.info('视频封面', `生成 ${path.basename(dest)} (${(size / 1024) | 0}KB)`);
    return { ok: true, path: dest, bytes: size };
  } catch (e) {
    logger.warn('视频封面', `生成失败: ${e.message}`);
    return { ok: false, reason: e.message };
  }
}

/** 仅供测试重置探测缓存 */
function _resetProbe() {
  _probed = false;
  _bin = null;
}

module.exports = { makePoster, posterPathFor, resolveFfmpeg, MAX_SIDE, _resetProbe };
