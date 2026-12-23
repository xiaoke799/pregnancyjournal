/**
 * 相册缩略图生成（纯 JS，不依赖 ffmpeg / sharp）
 *
 * 【为什么需要】
 * 相册网格此前**没有缩略图** —— `_getThumbnailPath()` 对图片直接返回原路径，
 * 于是网格里每张都加载全尺寸原图（12MP 约 3~4MB）。一屏 20 张就是几十 MB，
 * 手机流量和打开速度都不划算。这里在上传时顺带生成一张 640px 的长边缩略图。
 *
 * 【能力边界】
 * 纯 JS 只能解 JPEG / PNG：
 *   - JPEG：jpeg-js（**含 EXIF 方向处理**，否则手机竖拍照片的缩略图会躺倒）
 *   - PNG ：pngjs
 *   - 其它：HEIC 已在上传时转成 JPEG ✓；WebP / GIF / BMP / AVIF 解不了 → 返回 null，
 *          调用方保持 thumbnail_path = 原文件（与以前行为一致，不会更差）
 *
 * 【内存】12MP JPEG 解码约 48MB RGBA，转完立刻释放引用；超过 30MB 的输入直接跳过。
 *
 * P3-125（2026-12-23）硬化：
 *   · opts 为 null/数组/非对象不再解构抛错；maxSide 只收有限数字并夹到 [16,2048]，
 *     quality 只收整数并夹到 [1,100]（原来 maxSide=1e9 会按原图尺寸分配巨量内存）；
 *   · 路径入参只认字符串且拒 NUL/控制字符；源文件必须是普通文件（软链 / 目录返回 null）；
 *   · 解码前先读 PNG IHDR / JPEG SOF 尺寸，宽高或总像素 > 4000 万直接跳过，
 *     防压缩炸弹在 jpeg-js / pngjs 里分配超大 RGBA；
 *   · 输出先写同目录临时文件（0600）再原子 rename，失败清理临时文件，
 *     不再留下半截 `_thumb.jpg`，也不会穿过预置软链写到允许目录之外。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../logger');

const MAX_SIDE = 640;
const MIN_SIDE = 16;
const HARD_MAX_SIDE = 2048;
const QUALITY = 72;                        // jpeg-js 用 0-100
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const MAX_PIXELS = 40000000;
const THUMB_SUFFIX = '_thumb';
const BAD_PATH_RE = /[\u0000-\u001f\u007f]/;

let _jpeg = null;
let _png = null;
let _loadError = null;

function _load() {
  if (_jpeg || _loadError) return _jpeg;
  try {
    _jpeg = require('jpeg-js');
    _png = require('pngjs').PNG;
  } catch (e) {
    _loadError = e.message;
    logger.warn('缩略图', `解码库加载失败，将跳过缩略图生成: ${_loadError}`);
  }
  return _jpeg;
}

const JPEG_EXTS = ['.jpg', '.jpeg', '.jpe', '.jfif'];

function _validPath(p) {
  return typeof p === 'string' && p.trim() !== '' && p.length <= 4096 && !BAD_PATH_RE.test(p);
}

/** 该文件能否生成缩略图（仅 JPEG / PNG） */
function canGenerate(filePath) {
  if (!_validPath(filePath)) return false;
  const ext = path.extname(filePath).toLowerCase();
  return JPEG_EXTS.includes(ext) || ext === '.png';
}

/** `xxx.jpg` → `xxx_thumb.jpg`；非法路径返回空串 */
function thumbPathFor(filePath) {
  if (!_validPath(filePath)) return '';
  return String(filePath).replace(/\.[^.\\/]+$/, '') + THUMB_SUFFIX + '.jpg';
}

/** PNG IHDR 尺寸（不解码像素）；不是合法 PNG 头返回 null */
function _pngDimensions(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (!w || !h) return null;
  return { w, h };
}

/** JPEG SOF 尺寸（不解码像素）；扫不到返回 null */
function _jpegDimensions(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let off = 2;
  while (off + 3 < buf.length) {
    if (buf[off] !== 0xff) { off += 1; continue; }
    const marker = buf[off + 1];
    if (marker === 0xff) { off += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    if (off + 4 > buf.length) break;
    const len = buf.readUInt16BE(off + 2);
    if (len < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (off + 9 > buf.length) return null;
      const h = buf.readUInt16BE(off + 5);
      const w = buf.readUInt16BE(off + 7);
      return w && h ? { w, h } : null;
    }
    if (off + 2 + len > buf.length) break;
    off += 2 + len;
  }
  return null;
}

/**
 * 从 JPEG 的 EXIF 里读方向（1-8），读不到返回 1。
 * ⚠️ 两个坑：
 *   1) jpeg-js 给的 exifBuffer 是 **Uint8Array**（不是 Buffer），没有 readUInt16LE，必须用 DataView；
 *   2) 它前面多一个 0x00（从 'Exif\0' 的第 5 字节起切），所以 TIFF 头通常在偏移 1 —— 两种偏移都兼容。
 */
function _readOrientation(exifBuffer) {
  try {
    if (!exifBuffer || exifBuffer.length < 14) return 1;
    const off = exifBuffer[0] === 0x00 ? 1 : 0;
    const le = exifBuffer[off] === 0x49 && exifBuffer[off + 1] === 0x49;
    const be = exifBuffer[off] === 0x4d && exifBuffer[off + 1] === 0x4d;
    if (!le && !be) return 1;
    const dv = new DataView(exifBuffer.buffer, exifBuffer.byteOffset, exifBuffer.byteLength);
    const u16 = (o) => dv.getUint16(o, le);
    const u32 = (o) => dv.getUint32(o, le);
    if (u16(off + 2) !== 0x002a) return 1;
    const ifd0 = off + u32(off + 4);
    if (ifd0 + 2 > exifBuffer.length) return 1;
    const count = u16(ifd0);
    for (let i = 0; i < count && i < 64; i++) {
      const entry = ifd0 + 2 + i * 12;
      if (entry + 12 > exifBuffer.length) break;
      if (u16(entry) === 0x0112) {
        const v = u16(entry + 8);
        return v >= 1 && v <= 8 ? v : 1;
      }
    }
  } catch (e) { /* 读不到就按 1 处理 */ }
  return 1;
}

/** 面积平均缩放（每个目标像素取源块均值），复杂度 O(源像素数) */
function _downscale(src, srcW, srcH, dstW, dstH) {
  const out = Buffer.allocUnsafe(dstW * dstH * 4);
  const xr = srcW / dstW;
  const yr = srcH / dstH;
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor(dy * yr);
    let sy1 = Math.floor((dy + 1) * yr);
    if (sy1 <= sy0) sy1 = sy0 + 1;
    if (sy1 > srcH) sy1 = srcH;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor(dx * xr);
      let sx1 = Math.floor((dx + 1) * xr);
      if (sx1 <= sx0) sx1 = sx0 + 1;
      if (sx1 > srcW) sx1 = srcW;
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = sy0; y < sy1; y++) {
        let idx = (y * srcW + sx0) * 4;
        for (let x = sx0; x < sx1; x++, idx += 4) {
          r += src[idx]; g += src[idx + 1]; b += src[idx + 2]; n++;
        }
      }
      const o = (dy * dstW + dx) * 4;
      out[o] = (r / n) | 0;
      out[o + 1] = (g / n) | 0;
      out[o + 2] = (b / n) | 0;
      out[o + 3] = 255;
    }
  }
  return out;
}

/** 按 EXIF 方向把（已缩小的）位图摆正；方向 5-8 会交换宽高 */
function _applyOrientation(src, w, h, o) {
  if (o <= 1 || o > 8) return { data: src, width: w, height: h };
  const swap = o >= 5;
  const dw = swap ? h : w;
  const dh = swap ? w : h;
  const out = Buffer.allocUnsafe(dw * dh * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx, dy;
      switch (o) {
        case 2: dx = w - 1 - x; dy = y; break;                 // 水平镜像
        case 3: dx = w - 1 - x; dy = h - 1 - y; break;         // 180°
        case 4: dx = x;         dy = h - 1 - y; break;         // 垂直镜像
        case 5: dx = y;         dy = x; break;                 // 转置
        case 6: dx = h - 1 - y; dy = x; break;                 // 顺时针 90°
        case 7: dx = h - 1 - y; dy = w - 1 - x; break;         // 逆转置
        case 8: dx = y;         dy = w - 1 - x; break;         // 逆时针 90°
        default: dx = x; dy = y;
      }
      const si = (y * w + x) * 4;
      const di = (dy * dw + dx) * 4;
      out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = 255;
    }
  }
  return { data: out, width: dw, height: dh };
}

function _normSide(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return MAX_SIDE;
  const n = Math.floor(v);
  if (n < MIN_SIDE) return MIN_SIDE;
  if (n > HARD_MAX_SIDE) return HARD_MAX_SIDE;
  return n;
}

function _normQuality(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return QUALITY;
  const n = Math.round(v);
  if (n < 1) return 1;
  if (n > 100) return 100;
  return n;
}

/**
 * 生成缩略图，返回缩略图路径；不支持 / 失败返回 null（调用方按"没有缩略图"处理）。
 */
function makeThumbnail(srcPath, opts) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const maxSide = _normSide(options.maxSide);
  const quality = _normQuality(options.quality);
  if (!_validPath(srcPath) || !canGenerate(srcPath)) return null;
  const jpegLib = _load();
  if (!jpegLib) return null;
  let tmp = '';
  try {
    const stat = fs.lstatSync(srcPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0 || stat.size > MAX_INPUT_BYTES) return null;

    const buf = fs.readFileSync(srcPath);
    const ext = path.extname(srcPath).toLowerCase();
    let rgba, w, h, orientation = 1;
    if (ext === '.png') {
      const dim = _pngDimensions(buf);
      if (!dim || dim.w * dim.h > MAX_PIXELS) return null;
      const png = _png.sync.read(buf);
      rgba = png.data; w = png.width; h = png.height;
    } else {
      const dim = _jpegDimensions(buf);
      if (dim && dim.w * dim.h > MAX_PIXELS) return null;
      const decoded = jpegLib.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512 });
      rgba = decoded.data; w = decoded.width; h = decoded.height;
      orientation = _readOrientation(decoded.exifBuffer);
    }
    if (!rgba || !w || !h || w * h > MAX_PIXELS) return null;

    const scale = Math.min(1, maxSide / Math.max(w, h));
    let small = rgba;
    let sw = w;
    let sh = h;
    if (scale < 1) {
      sw = Math.max(1, Math.round(w * scale));
      sh = Math.max(1, Math.round(h * scale));
      small = _downscale(rgba, w, h, sw, sh);
      rgba = null;                                   // 让大图尽早可回收
    }
    if (orientation > 1) {
      const r = _applyOrientation(small, sw, sh, orientation);
      small = r.data; sw = r.width; sh = r.height;
    }

    const out = jpegLib.encode({ data: small, width: sw, height: sh }, quality).data;
    const dest = thumbPathFor(srcPath);
    if (!dest) return null;
    tmp = `${dest}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    fs.writeFileSync(tmp, out, { mode: 0o600, flag: 'wx' });
    try { fs.chmodSync(tmp, 0o600); } catch (e) { /* 缩略图也是隐私 */ }
    fs.renameSync(tmp, dest);
    tmp = '';
    logger.debug('缩略图', `生成 ${path.basename(dest)} (${sw}x${sh}, ${(out.length / 1024) | 0}KB)`);
    return dest;
  } catch (e) {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
    const safeName = typeof srcPath === 'string' ? path.basename(srcPath).replace(/[\u0000-\u001f\u007f]/g, '?') : '?';
    logger.warn('缩略图', `生成失败(${safeName}): ${e.message}`);
    return null;
  }
}

module.exports = { makeThumbnail, canGenerate, thumbPathFor, MAX_SIDE, MAX_INPUT_BYTES, MAX_PIXELS, _pngDimensions, _jpegDimensions };