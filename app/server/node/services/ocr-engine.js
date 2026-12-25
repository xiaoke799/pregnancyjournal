/**
 * 记录单 OCR 引擎（纯本地、纯 JS + WASM，不上云、不依赖 Python / 原生库）
 * ============================================================================
 * 模型：PP-OCRv4 mobile（det 4.5MB + rec 10.3MB，ONNX），来自 RapidOCR / PaddleOCR
 *       仓库内 models/ocr/{det.onnx,rec.onnx,keys.txt}；推理走 onnxruntime-web 的
 *       单线程 WASM 后端（Node 可直接 require，见文件末尾 _loadOrt）。
 *
 * 【为什么自己写前后处理、不引第三方 npm 封装】
 *   项目的依赖裁剪（tools/build/prune_node_modules.js）按 require 链判死活，
 *   一个包的浏览器构建 / 多余 wasm 全会被削；自己写 30 行预处理 + 连通域找框，
 *   比带进来一个含 opencv 绑定、多语言字典、多后端的包可控得多。
 *
 * 【边界（先写清楚，别让用户以为万能）】
 *   · 只认印刷体（医院打印的记录单 / 化验单）；医生手写基本认不出，照旧手填。
 *   · 支持 JPEG / PNG / WebP（HEIC 上传时已转 JPEG）；GIF/BMP 返回明确错误。
 *     WebP 用 @jsquash/webp 的 WASM 解码器在本地解码（手机截图/网页保存常见 WebP，2026-12-25 补）。
 *   · PDF 记录单（2026-12-25 补）走 recognizeDocument → services/ocr-pdf.js：数字版读文字层，
 *     扫描页用 PDFium 渲染成位图后复用本文件的 ONNX 会话识别；PDF 的页数/大小守卫见 ocr-pdf.js。
 *   · 不做 180°/90° 旋转矫正（clf 模型没带），拍反了的单子请用户转正再传；
 *     但手机竖拍写在 EXIF Orientation 里的 90° 旋转会按标记转正（2/3/4/5/6/7/8 都映射了）。
 *   · 分辨率上限 4000 万像素（防解压炸弹：30MB 的 PNG 能声称 20000×20000 撑爆内存），
 *     超过直接给中文提示，不去解码。
 *   · 内存：12MP 图解码约 48MB RGBA；模型 + wasm + 中间张量峰值 200–400MB。
 *     所以本模块**只能**在 media-exec.js 拉起的一次性子进程里跑（op:'ocr'），
 *     绝不能在主进程直接 require 后调用（见 media-exec.js 头注释的实测）。
 *
 * 【口径】
 *   det：长边缩到 ≤960、32 的倍数，ImageNet 归一化；概率图 0.3 阈值 → 8 连通域 →
 *        最小外接矩形用「连通域 bbox」近似 → 按 DB 的 unclip 公式外扩 → 映射回原图。
 *   rec：按框从**原图**裁剪、高 48 等比缩放（宽上限 960）、归一化到 [-1,1]；
 *        CTC 贪心解码；字典 = keys.txt（6623 行）+ 末尾一个空格，index 0 是 blank；
 *        单行置信度 = 选中字符概率均值，<0.5 丢弃（与 RapidOCR 默认 text_score 一致）。
 *   排序：按行聚类（y 中心差 < 半行高视作同一行），行内按 x 排；最终 join('\n')。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const MODEL_DIR = path.join(__dirname, '..', 'models', 'ocr');
const DET_MODEL = path.join(MODEL_DIR, 'det.onnx');
const REC_MODEL = path.join(MODEL_DIR, 'rec.onnx');
const DICT_FILE = path.join(MODEL_DIR, 'keys.txt');

const DET_MAX_SIDE = 960;      // det 输入长边上限（再大 2 核 NAS 上耗时线性涨）
const DET_THRESH = 0.3;        // 概率图二值化阈值
const DET_BOX_THRESH = 0.5;    // 框内平均概率下限
const DET_UNCLIP_RATIO = 1.6;  // DB unclip 外扩系数
const REC_HEIGHT = 48;
const REC_MAX_W = 960;
const REC_MIN_SCORE = 0.5;
const MAX_INPUT_BYTES = 30 * 1024 * 1024; // 与 image-thumb 的上限一致
const MAX_PIXELS = 40000000;              // 4000 万像素：12MP 手机照 / 48MP 原图以下，防解压炸弹
const DECODE_FAIL_MSG = '图片解码失败，请换一张图片或截图后重试';
const MAX_PATH_LEN = 4096;
const MAX_BOXES = 200;                    // 单张图最多送 rec 的文本框数，防噪声框拖垮推理耗时（P3-126）
const MAX_LINE_CHARS = 4096;              // 单行识别文本字符上限
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.jpe', '.jfif', '.png']);

let _ort = null;
let _ortError = null;
function _loadOrt() {
  if (_ort || _ortError) return _ort;
  try {
    const nm = path.join(__dirname, '..', 'node_modules');
    const ort = require(path.join(nm, 'onnxruntime-web'));
    const dist = path.join(nm, 'onnxruntime-web', 'dist');
    // ⚠️ Windows 下 wasm 必须给 file:// URL（Node 的动态 import 不认盘符路径）；
    //    而更旧的 1.17 里 wasmPaths 还是纯字符串目录 —— 这里锁 1.31.x（package.json）。
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = {
      mjs: pathToFileURL(path.join(dist, 'ort-wasm-simd-threaded.mjs')).href,
      wasm: pathToFileURL(path.join(dist, 'ort-wasm-simd-threaded.wasm')).href,
    };
    ort.env.logLevel = 'error';
    _ort = ort;
  } catch (e) {
    _ortError = e;
  }
  return _ort;
}

let _dict = null;
function _loadDict() {
  if (_dict) return _dict;
  const raw = fs.readFileSync(DICT_FILE, 'utf8').replace(/\r/g, '');
  const chars = raw.split('\n').filter((s) => s.length > 0);
  // index 0 = blank，1..N = 字典字符，最后多一个空格（PaddleOCR use_space_char=True 的口径）
  _dict = ['', ...chars, ' '];
  return _dict;
}

// ---------------------------------------------------------------------------
// 图片解码 → {width, height, rgb(Uint8Array w*h*3)}
// ---------------------------------------------------------------------------
function _readExifOrientation(jpeg) {
  try {
    if (!jpeg || typeof jpeg.length !== 'number' || jpeg.length < 4) return 1;
    let off = 2;
    while (off + 4 <= jpeg.length) {
      if (jpeg[off] !== 0xff) { off += 1; continue; }
      const marker = jpeg[off + 1];
      if (marker === 0xff) { off += 1; continue; } // 填充 FF
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      if (marker === 0xda || marker === 0xd9) break; // 进入图像数据
      const size = (jpeg[off + 2] << 8) + jpeg[off + 3];
      if (size < 2) break;
      if (off + 2 + size > jpeg.length) break; // 段长度越过文件尾：坏 EXIF，按无标记处理
      if (marker === 0xe1) {
        const seg = jpeg.subarray(off + 4, off + 2 + size);
        if (seg.length > 14 && seg[0] === 0x45 && seg[1] === 0x78 && seg[2] === 0x69 && seg[3] === 0x66) {
          const tiff = seg.subarray(6);
          if (tiff.length >= 8 && ((tiff[0] === 0x49 && tiff[1] === 0x49) || (tiff[0] === 0x4d && tiff[1] === 0x4d))) {
            const le = tiff[0] === 0x49;
            const u16 = (o) => (le ? tiff[o] | (tiff[o + 1] << 8) : (tiff[o] << 8) | tiff[o + 1]);
            const u32 = (o) => (le
              ? (tiff[o] | (tiff[o + 1] << 8) | (tiff[o + 2] << 16) | (tiff[o + 3] << 24)) >>> 0
              : ((tiff[o] << 24) | (tiff[o + 1] << 16) | (tiff[o + 2] << 8) | tiff[o + 3]) >>> 0);
            const ifd0 = u32(4);
            if (ifd0 >= 8 && ifd0 + 2 <= tiff.length) {
              const count = u16(ifd0);
              for (let i = 0; i < count && i < 64; i++) {
                const e = ifd0 + 2 + i * 12;
                if (e + 12 > tiff.length) break;
                if (u16(e) === 0x0112) {
                  const v = u16(e + 8);
                  if (v >= 1 && v <= 8) return v;
                }
              }
            }
          }
        }
        // 不是 Exif（例如 XMP）或没找到 Orientation → 继续扫下一段
        // （iPhone / 修图软件可能把 XMP 的 APP1 排在 Exif 前面，不能在第一段就放弃）
      }
      off += 2 + size;
    }
  } catch (e) { /* 坏 EXIF 当没有 */ }
  return 1;
}

/** 不解码、只从文件头读尺寸（PNG 的 IHDR / JPEG 的 SOF），识别不了返回 null */
function _peekImageSize(buf, ext) {
  try {
    if (!buf || typeof buf.length !== 'number') return null;
    const e = typeof ext === 'string' ? ext.toLowerCase() : '';
    if (e === '.png') {
      if (buf.length < 24) return null;
      if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
      if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (e === '.webp') {
      // RIFF....WEBP + 第一个 chunk：VP8（有损）/ VP8L（无损）/ VP8X（扩展画布）
      if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
      const fourcc = buf.toString('ascii', 12, 16);
      if (fourcc === 'VP8 ') {
        if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
        return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      }
      if (fourcc === 'VP8L') {
        if (buf[20] !== 0x2f) return null;
        const bits = buf.readUInt32LE(21);
        return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (fourcc === 'VP8X') {
        if (buf.length < 30) return null;
        return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
      }
      return null;
    }
    if (e === '.jpg' || e === '.jpeg' || e === '.jpe' || e === '.jfif') {
      let off = 2;
      while (off + 4 <= buf.length) {
        if (buf[off] !== 0xff) { off += 1; continue; }
        const m = buf[off + 1];
        if (m === 0xff) { off += 1; continue; }
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { off += 2; continue; }
        if (m === 0xda || m === 0xd9) break;
        const size = (buf[off + 2] << 8) + buf[off + 3];
        if (size < 2) break;
        // SOF0..SOF15（排除 DHT C4 / JPG C8 / DAC CC）：precision(1) + height(2) + width(2)
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          if (off + 9 <= buf.length) {
            return { h: (buf[off + 5] << 8) + buf[off + 6], w: (buf[off + 7] << 8) + buf[off + 8] };
          }
          break;
        }
        off += 2 + size;
      }
    }
  } catch (e) { /* 文件头坏了交给解码器报错 */ }
  return null;
}

function _rotateRgba(data, w, h, orientation) {
  if (orientation === 1) return { data, w, h };
  if (!data || typeof data.length !== 'number' || data.length < w * h * 4) return { data, w, h };
  const out = Buffer.alloc(w * h * 4);
  let nw = w, nh = h;
  if (orientation === 6 || orientation === 8) { nw = h; nh = w; }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx, ny;
      switch (orientation) {
        case 2: nx = w - 1 - x; ny = y; break;
        case 3: nx = w - 1 - x; ny = h - 1 - y; break;
        case 4: nx = x; ny = h - 1 - y; break;
        case 5: nx = y; ny = x; break;
        case 6: nx = h - 1 - y; ny = x; break;
        case 7: nx = h - 1 - y; ny = w - 1 - x; break;
        case 8: nx = y; ny = w - 1 - x; break;
        default: nx = x; ny = y;
      }
      const si = (y * w + x) * 4;
      const di = (ny * nw + nx) * 4;
      out[di] = data[si]; out[di + 1] = data[si + 1]; out[di + 2] = data[si + 2]; out[di + 3] = data[si + 3];
    }
  }
  return { data: out, w: nw, h: nh };
}

function _assertDecodedDims(w, h) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) throw new Error(DECODE_FAIL_MSG);
  if (!Number.isSafeInteger(w * h) || w * h > MAX_PIXELS) {
    throw new Error(`图片分辨率过大（${w}×${h}），请压缩或裁剪后再识别`);
  }
}

function decodeImage(srcPath) {
  if (typeof srcPath !== 'string' || !srcPath || srcPath.length > MAX_PATH_LEN || /[\x00-\x1f\x7f]/.test(srcPath)) {
    throw new Error(DECODE_FAIL_MSG);
  }
  let stat;
  try { stat = fs.lstatSync(srcPath); } catch (e) { throw new Error(DECODE_FAIL_MSG); }
  if (!stat.isFile() || stat.size <= 0) throw new Error(DECODE_FAIL_MSG);
  if (stat.size > MAX_INPUT_BYTES) throw new Error('图片超过 30MB，无法识别');
  let buf;
  try { buf = fs.readFileSync(srcPath); } catch (e) { throw new Error(DECODE_FAIL_MSG); }
  if (!buf || !buf.length) throw new Error(DECODE_FAIL_MSG);
  if (buf.length > MAX_INPUT_BYTES) throw new Error('图片超过 30MB，无法识别');
  const ext = path.extname(srcPath).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) {
    const shown = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '未知';
    throw new Error(`暂不支持该图片格式识别（${shown}），请上传 JPG / PNG / WebP 图片`);
  }
  const dims = _peekImageSize(buf, ext);
  if (dims && dims.w > 0 && dims.h > 0 && dims.w * dims.h > MAX_PIXELS) {
    throw new Error(`图片分辨率过大（${dims.w}×${dims.h}），请压缩或裁剪后再识别`);
  }
  let w, h, rgba;
  try {
    if (ext === '.jpg' || ext === '.jpeg' || ext === '.jpe' || ext === '.jfif') {
      const jpeg = require('jpeg-js');
      const img = jpeg.decode(buf, {
        useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 512,
        maxResolutionInMP: Math.floor(MAX_PIXELS / 1000000),
      });
      w = img.width; h = img.height; rgba = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
      _assertDecodedDims(w, h);
      const orient = _readExifOrientation(buf);
      if (orient && orient !== 1) {
        const r = _rotateRgba(rgba, w, h, orient);
        w = r.w; h = r.h; rgba = r.data;
      }
    } else if (ext === '.png') {
      const { PNG } = require('pngjs');
      const img = PNG.sync.read(buf);
      w = img.width; h = img.height; rgba = img.data;
      _assertDecodedDims(w, h);
    } else {
      throw new Error(`暂不支持该图片格式识别（${ext || '未知'}），请上传 JPG / PNG / WebP 图片`);
    }
  } catch (e) {
    const msg = String((e && e.message) || '');
    if (/^暂不支持|^图片超过|^图片解码失败|^图片分辨率过大/.test(msg)) throw e;
    // 损坏 / 截断 / 改了后缀的假图片：解码库的英文内部报错不回给用户，统一成中文口径
    throw new Error(DECODE_FAIL_MSG);
  }
  if (!w || !h) throw new Error(DECODE_FAIL_MSG);
  _assertDecodedDims(w, h);
  // RGBA → RGB
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
  }
  return { width: w, height: h, rgb };
}

// ---------------------------------------------------------------------------
// WebP 解码（异步 WASM）→ 与 decodeImage 同一份 { width, height, rgb }
// ---------------------------------------------------------------------------
let _webpDecoderPromise = null;
function _loadWebpDecoder() {
  if (_webpDecoderPromise) return _webpDecoderPromise;
  _webpDecoderPromise = (async () => {
    const mod = await import('@jsquash/webp/decode.js');
    const wasmPath = path.join(__dirname, '..', 'node_modules', '@jsquash', 'webp', 'codec', 'dec', 'webp_dec.wasm');
    const wasm = await WebAssembly.compile(fs.readFileSync(wasmPath));
    await mod.init(wasm);
    return mod.default;
  })().catch((e) => {
    _webpDecoderPromise = null;
    throw e;
  });
  return _webpDecoderPromise;
}

async function _decodeWebp(buf) {
  const decode = await _loadWebpDecoder();
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const img = await decode(ab);
  if (!img || !Number.isInteger(img.width) || !Number.isInteger(img.height) || !img.data || img.data.length < img.width * img.height * 4) {
    throw new Error(DECODE_FAIL_MSG);
  }
  const rgba = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  return { width: img.width, height: img.height, rgba };
}

function _rgbFromRgba(rgba, w, h) {
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length && j < rgb.length; i += 4, j += 3) {
    rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
  }
  return rgb;
}

/**
 * 异步解码入口：JPG/PNG 仍走同步 decodeImage；WebP 走本地 WASM。
 * 路径/体积/分辨率炸弹守卫与同步版一致，任何解码失败统一中文口径。
 */
async function decodeImageAsync(srcPath) {
  if (typeof srcPath !== 'string' || !srcPath || srcPath.length > MAX_PATH_LEN || /[\x00-\x1f\x7f]/.test(srcPath)) {
    throw new Error(DECODE_FAIL_MSG);
  }
  let stat;
  try { stat = fs.lstatSync(srcPath); } catch (e) { throw new Error(DECODE_FAIL_MSG); }
  if (!stat.isFile() || stat.size <= 0) throw new Error(DECODE_FAIL_MSG);
  if (stat.size > MAX_INPUT_BYTES) throw new Error('图片超过 30MB，无法识别');
  const ext = path.extname(srcPath).toLowerCase();
  if (ext !== '.webp') return decodeImage(srcPath);

  let buf;
  try { buf = fs.readFileSync(srcPath); } catch (e) { throw new Error(DECODE_FAIL_MSG); }
  if (!buf || !buf.length) throw new Error(DECODE_FAIL_MSG);
  if (buf.length > MAX_INPUT_BYTES) throw new Error('图片超过 30MB，无法识别');
  const dims = _peekImageSize(buf, ext);
  if (dims && dims.w > 0 && dims.h > 0 && dims.w * dims.h > MAX_PIXELS) {
    throw new Error(`图片分辨率过大（${dims.w}×${dims.h}），请压缩或裁剪后再识别`);
  }
  let w, h, rgba;
  try {
    const dec = await _decodeWebp(buf);
    w = dec.width; h = dec.height; rgba = dec.rgba;
  } catch (e) {
    const msg = String((e && e.message) || '');
    if (/^暂不支持|^图片超过|^图片解码失败|^图片分辨率过大/.test(msg)) throw e;
    throw new Error(DECODE_FAIL_MSG);
  }
  _assertDecodedDims(w, h);
  return { width: w, height: h, rgb: _rgbFromRgba(rgba, w, h) };
}

// ---------------------------------------------------------------------------
// det 预处理 / 后处理
// ---------------------------------------------------------------------------
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

function _detTensor(rgb, w, h, dw, dh) {
  // 把 w×h 的双线性缩放到 dw×dh，归一化成 CHW float32
  if (!rgb || !Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(dw) || !Number.isInteger(dh)
    || w <= 0 || h <= 0 || dw <= 0 || dh <= 0 || rgb.length < w * h * 3) return new Float32Array(0);
  if (dw * dh > MAX_PIXELS || !Number.isSafeInteger(dw * dh * 3)) return new Float32Array(0);
  const out = new Float32Array(3 * dw * dh);
  const sx = w / dw, sy = h / dh;
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), wx = fx - x0;
      const p00 = (y0 * w + x0) * 3, p01 = (y0 * w + x1) * 3, p10 = (y1 * w + x0) * 3, p11 = (y1 * w + x1) * 3;
      const di = y * dw + x;
      for (let c = 0; c < 3; c++) {
        const v = (rgb[p00 + c] * (1 - wx) + rgb[p01 + c] * wx) * (1 - wy)
          + (rgb[p10 + c] * (1 - wx) + rgb[p11 + c] * wx) * wy;
        out[di + c * dw * dh] = (v / 255 - MEAN[c]) / STD[c];
      }
    }
  }
  return out;
}

/** 连通域 + bbox → unclip 扩框（坐标在 det 输入尺度上） */
function _detectBoxes(prob, pw, ph, threshold) {
  if (!prob || typeof prob.length !== 'number') return [];
  if (!Number.isInteger(pw) || !Number.isInteger(ph) || pw <= 0 || ph <= 0) return [];
  const cells = pw * ph;
  if (!Number.isSafeInteger(cells) || cells > MAX_PIXELS || prob.length < cells) return [];
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)) threshold = DET_THRESH;
  const visited = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  const boxes = [];
  for (let start = 0; start < cells && boxes.length < MAX_BOXES; start++) {
    if (visited[start] || !(prob[start] > threshold)) continue;
    let sp = 0; stack[sp++] = start; visited[start] = 1;
    let minX = pw, maxX = 0, minY = ph, maxY = 0, count = 0, sum = 0;
    while (sp > 0) {
      const idx = stack[--sp];
      const x = idx % pw, y = (idx / pw) | 0;
      count++; sum += prob[idx];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy; if (ny < 0 || ny >= ph) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx; if (nx < 0 || nx >= pw) continue;
          const ni = ny * pw + nx;
          if (!visited[ni] && prob[ni] > threshold) { visited[ni] = 1; stack[sp++] = ni; }
        }
      }
    }
    if (count < 3) continue;
    const score = sum / count;
    if (score < DET_BOX_THRESH) continue;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < 3 || bh < 3) continue;
    if (Math.max(bw, bh) / Math.min(bw, bh) > 80) continue; // 细长噪声
    // DB unclip：d = area * ratio / perimeter，四边各外扩 d
    const d = (bw * bh * DET_UNCLIP_RATIO) / (2 * (bw + bh));
    boxes.push({
      x0: Math.max(0, minX - d), y0: Math.max(0, minY - d),
      x1: Math.min(pw, maxX + 1 + d), y1: Math.min(ph, maxY + 1 + d),
      score,
    });
  }
  return boxes;
}

// ---------------------------------------------------------------------------
// rec 预处理 / CTC 解码
// ---------------------------------------------------------------------------
function _recTensor(rgb, w, h, box) {
  if (!rgb || typeof rgb.length !== 'number' || rgb.length < w * h * 3) return null;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) return null;
  if (!box || typeof box !== 'object') return null;
  const bx0 = Number(box.x0), by0 = Number(box.y0), bx1 = Number(box.x1), by1 = Number(box.y1);
  if (![bx0, by0, bx1, by1].every(Number.isFinite)) return null;
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(bx0)));
  const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(bx1)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(by0)));
  const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(by1)));
  if (x1 <= x0 || y1 <= y0) return null;
  const cw = x1 - x0, ch = y1 - y0;
  let tw = Math.round((cw * REC_HEIGHT) / ch);
  if (tw < 16) tw = 16;
  if (tw > REC_MAX_W) tw = REC_MAX_W;
  const out = new Float32Array(3 * REC_HEIGHT * tw);
  const plane = REC_HEIGHT * tw;
  for (let y = 0; y < REC_HEIGHT; y++) {
    const sy = y0 + ((y + 0.5) * ch) / REC_HEIGHT - 0.5;
    const fy = Math.min(y1 - 1, Math.max(y0, sy));
    const yy0 = Math.floor(fy), yy1 = Math.min(h - 1, yy0 + 1), wy = fy - yy0;
    for (let x = 0; x < tw; x++) {
      const sx = x0 + ((x + 0.5) * cw) / tw - 0.5;
      const fx = Math.min(x1 - 1, Math.max(x0, sx));
      const xx0 = Math.floor(fx), xx1 = Math.min(w - 1, xx0 + 1), wx = fx - xx0;
      const p00 = (yy0 * w + xx0) * 3, p01 = (yy0 * w + xx1) * 3, p10 = (yy1 * w + xx0) * 3, p11 = (yy1 * w + xx1) * 3;
      const di = y * tw + x;
      for (let c = 0; c < 3; c++) {
        const v = (rgb[p00 + c] * (1 - wx) + rgb[p01 + c] * wx) * (1 - wy)
          + (rgb[p10 + c] * (1 - wx) + rgb[p11 + c] * wx) * wy;
        out[di + c * plane] = v / 127.5 - 1;
      }
    }
  }
  return { data: out, width: tw };
}

function _ctcDecode(probs, steps, classes, dict) {
  const empty = { text: '', score: 0, nChar: 0 };
  if (!probs || typeof probs.length !== 'number' || !Array.isArray(dict)) return empty;
  if (!Number.isInteger(steps) || !Number.isInteger(classes) || steps <= 0 || classes <= 0) return empty;
  const total = steps * classes;
  if (!Number.isSafeInteger(total) || total > probs.length) return empty;
  let text = '';
  let prev = -1;
  let scoreSum = 0;
  let nChar = 0;
  for (let t = 0; t < steps; t++) {
    const base = t * classes;
    const first = probs[base];
    let best = 0, bestV = Number.isFinite(first) ? first : 0;
    for (let c = 1; c < classes; c++) {
      const v = probs[base + c];
      if (Number.isFinite(v) && v > bestV) { bestV = v; best = c; }
    }
    if (best !== 0 && best !== prev) {
      if (best < dict.length && typeof dict[best] === 'string') {
        if (nChar >= MAX_LINE_CHARS) break;
        text += dict[best];
        scoreSum += bestV;
        nChar++;
      }
    }
    prev = best;
  }
  return { text: text.trim(), score: nChar > 0 ? scoreSum / nChar : 0, nChar };
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
function _assertRuntime() {
  const ort = _loadOrt();
  if (!ort) throw new Error('OCR 运行时不可用: ' + (_ortError ? _ortError.message : '未知原因'));
  if (!fs.existsSync(DET_MODEL) || !fs.existsSync(REC_MODEL) || !fs.existsSync(DICT_FILE)) {
    throw new Error('OCR 模型文件缺失（models/ocr）');
  }
  return ort;
}

function _parseDetLimit(options) {
  // detLimit 只接受有限正数并夹在 [32, DET_MAX_SIDE]：以前传 1e9/Infinity 会把 det 输入放大到原图尺寸
  let limit = DET_MAX_SIDE;
  const rawLimit = options.detLimit;
  let parsedLimit = NaN;
  if (typeof rawLimit === 'number') parsedLimit = rawLimit;
  else if (typeof rawLimit === 'string' && /^\d{1,6}$/.test(rawLimit.trim())) parsedLimit = Number(rawLimit.trim());
  if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
    limit = Math.max(32, Math.min(DET_MAX_SIDE, Math.floor(parsedLimit)));
  }
  return limit;
}

/** 阅读顺序：按行聚类（y 中心差 < 半行高 → 同一行），行内按 x 排（与原单图实现逐行一致） */
function _orderLines(lines) {
  lines.sort((a, b) => (a.box[1] + a.box[3]) / 2 - (b.box[1] + b.box[3]) / 2 || a.box[0] - b.box[0]);
  const rows = [];
  for (const ln of lines) {
    const cy = (ln.box[1] + ln.box[3]) / 2;
    const lh = ln.box[3] - ln.box[1];
    const row = rows.find((r) => Math.abs(r.cy - cy) < Math.min(r.lh, lh) * 0.6);
    if (row) {
      row.items.push(ln);
      row.cy = (row.cy * (row.items.length - 1) + cy) / row.items.length;
      row.lh = Math.max(row.lh, lh);
    } else {
      rows.push({ cy, lh, items: [ln] });
    }
  }
  rows.sort((a, b) => a.cy - b.cy);
  const ordered = [];
  const rowTexts = [];
  for (const r of rows) {
    r.items.sort((a, b) => a.box[0] - b.box[0]);
    for (const it of r.items) ordered.push(it);
    rowTexts.push(r.items.map((it) => it.text).join('  '));
  }
  return { ordered, text: rowTexts.join('\n') };
}

/**
 * 创建一个可复用的 RGB 识别会话（2026-12-25 为 PDF 多页扫描件抽取）。
 * 会话把 det/rec 两个 ONNX Session 建一次，后续 recognizeOne 复用；
 * 调用方必须 finally close()，否则 WASM 会话不会释放。
 * 仅允许在 media-exec 的一次性子进程（op:'ocr'）里使用。
 */
async function createRgbRecognizer(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const ort = _assertRuntime();
  const dict = _loadDict();
  const limit = _parseDetLimit(options);
  let detSession = null;
  let recSession = null;
  try {
    detSession = await ort.InferenceSession.create(DET_MODEL, { executionProviders: ['wasm'] });
    recSession = await ort.InferenceSession.create(REC_MODEL, { executionProviders: ['wasm'] });
  } catch (e) {
    try { if (detSession) await detSession.release(); } catch (_) { /* ignore */ }
    try { if (recSession) await recSession.release(); } catch (_) { /* ignore */ }
    throw e;
  }
  const detName = detSession.outputNames[0];
  const recOutName = recSession.outputNames[0];
  let closed = false;

  async function recognizeOne(rgb, W, H) {
    if (closed) throw new Error('OCR 会话已关闭');
    if (!rgb || typeof rgb.length !== 'number' || !Number.isInteger(W) || !Number.isInteger(H) || W <= 0 || H <= 0) {
      throw new Error(DECODE_FAIL_MSG);
    }
    if (rgb.length < W * H * 3) throw new Error(DECODE_FAIL_MSG);

    // ---- det 尺度 ----
    const tDet0 = Date.now();
    const scale = Math.min(1, limit / Math.max(W, H));
    const dw = Math.max(32, Math.round((W * scale) / 32) * 32);
    const dh = Math.max(32, Math.round((H * scale) / 32) * 32);
    const detInput = new ort.Tensor('float32', _detTensor(rgb, W, H, dw, dh), [1, 3, dh, dw]);
    const detOut = await detSession.run({ x: detInput });
    const detTensor = detOut && detOut[detName];
    const detMap = detTensor && detTensor.data;
    const detDims = detTensor && detTensor.dims; // [1,1,dh,dw]
    const pw = detDims && detDims[3], ph = detDims && detDims[2];
    if (!Number.isInteger(pw) || !Number.isInteger(ph) || pw <= 0 || ph <= 0 || !detMap || detMap.length < pw * ph) {
      throw new Error('OCR 检测输出异常');
    }
    const boxesOnDet = _detectBoxes(detMap, pw, ph, DET_THRESH);
    // 映射回原图坐标（两个方向各自的比例，别用同一个 scale 算 y）
    const sx = W / pw, sy = H / ph;
    const boxes = boxesOnDet.map((b) => ({
      x0: Math.max(0, Math.floor(b.x0 * sx)), y0: Math.max(0, Math.floor(b.y0 * sy)),
      x1: Math.min(W, Math.ceil(b.x1 * sx)), y1: Math.min(H, Math.ceil(b.y1 * sy)),
    })).filter((b) => (b.x1 - b.x0) >= 6 && (b.y1 - b.y0) >= 8).slice(0, MAX_BOXES);
    const detMs = Date.now() - tDet0;

    // ---- rec ----
    const tRec0 = Date.now();
    const lines = [];
    for (const b of boxes) {
      const recT = _recTensor(rgb, W, H, b);
      if (!recT) continue;
      const { data, width: tw } = recT;
      const recIn = new ort.Tensor('float32', data, [1, 3, REC_HEIGHT, tw]);
      const recOut = await recSession.run({ x: recIn });
      const o = recOut && recOut[recOutName];
      if (!o || !o.dims) continue;
      const dims = o.dims; // [1, T, C]
      const steps = dims[1], classes = dims[2];
      const dec = _ctcDecode(o.data, steps, classes, dict);
      if (!dec.text || !Number.isFinite(dec.score) || dec.score < REC_MIN_SCORE) continue;
      lines.push({ text: dec.text, box: [b.x0, b.y0, b.x1, b.y1], score: Number(dec.score.toFixed(3)) });
    }
    const recMs = Date.now() - tRec0;

    const { ordered, text } = _orderLines(lines);
    return { text, lines: ordered, width: W, height: H, timings: { det: detMs, rec: recMs } };
  }

  async function close() {
    if (closed) return;
    closed = true;
    try { await detSession.release(); } catch (e) { /* 释放失败不影响主流程 */ }
    try { await recSession.release(); } catch (e) { /* 释放失败不影响主流程 */ }
    detSession = null;
    recSession = null;
  }

  return { recognizeOne, close };
}

/**
 * 识别一张记录单图片。
 * @param {string} srcPath 本地绝对路径（jpg/png/webp）
 * @param {{detLimit?:number}} [opts]
 * @returns {Promise<{ok:true, text:string, lines:Array<{text:string,box:number[],score:number}>, width:number, height:number, ms:number, timings:object}>}
 *          失败抛 Error（调用方 media-exec 会折成 {ok:false, reason}）
 */
async function recognize(srcPath, opts = {}) {
  const t0 = Date.now();
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  _assertRuntime(); // 保持原口径：先查运行时/模型，再解码

  const tDec0 = Date.now();
  const img = await decodeImageAsync(srcPath);
  const decodeMs = Date.now() - tDec0;
  const rec = await createRgbRecognizer(options);
  try {
    const r = await rec.recognizeOne(img.rgb, img.width, img.height);
    return {
      ok: true,
      text: r.text,
      lines: r.lines,
      width: img.width,
      height: img.height,
      ms: Date.now() - t0,
      timings: { decode: decodeMs, ...r.timings },
    };
  } finally {
    await rec.close();
  }
}

/** 识别一批已解码的 RGB 图像（多页 PDF 扫描件/图片复用同一组 ONNX 会话；返回与 recognize 相同形状的数组） */
async function recognizeRgbBatch(images, opts = {}) {
  const t0 = Date.now();
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const list = Array.isArray(images) ? images : [];
  if (!list.length) throw new Error(DECODE_FAIL_MSG);
  const rec = await createRgbRecognizer(options);
  try {
    const out = [];
    for (const im of list) {
      if (!im || !im.rgb || !Number.isInteger(im.width) || !Number.isInteger(im.height)) throw new Error(DECODE_FAIL_MSG);
      const r = await rec.recognizeOne(im.rgb, im.width, im.height);
      out.push({
        ok: true, text: r.text, lines: r.lines, width: im.width, height: im.height,
        ms: Date.now() - t0, timings: r.timings,
      });
    }
    return out;
  } finally {
    await rec.close();
  }
}

async function recognizeRgb(rgb, width, height, opts = {}) {
  const [r] = await recognizeRgbBatch([{ rgb, width, height }], opts);
  return r;
}

/**
 * 文档识别统一入口（2026-12-25）：
 *   · .pdf 或 opts.kind==='pdf' → services/ocr-pdf.js（文字层优先，扫描件渲染成位图复用本引擎）；
 *   · 其它图片 → recognize（JPG / PNG / WebP，行为与之前逐字一致）。
 */
async function recognizeDocument(srcPath, opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  if (typeof srcPath === 'string' && (/\.pdf$/i.test(srcPath) || options.kind === 'pdf')) {
    return require('./ocr-pdf').recognizePdf(srcPath, options);
  }
  return recognize(srcPath, options);
}

module.exports = {
  recognize, recognizeDocument, recognizeRgb, recognizeRgbBatch, createRgbRecognizer,
  decodeImage, decodeImageAsync, _loadDict, _loadOrt,
  _readExifOrientation, _peekImageSize, _rotateRgba, _detTensor, _detectBoxes, _recTensor, _ctcDecode,
  MAX_INPUT_BYTES, MAX_PIXELS, MAX_BOXES, DET_MAX_SIDE, REC_MIN_SCORE,
};