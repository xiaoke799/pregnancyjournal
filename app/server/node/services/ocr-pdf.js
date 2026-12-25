'use strict';

/**
 * PDF 记录单识别（2026-12-25）—— 纯本地、纯 WASM（@hyzyla/pdfium），不上云。
 *
 * 真实 PDF 分两类，处理方式不同：
 *   ① 数字 PDF / 医院系统导出（检验科、超声图文报告）：每页有文字层，
 *      PDFium 的 page.getText() 毫秒级直接读文字（比 OCR 更准、更快）；
 *   ② 扫描件 / 图片型 PDF（手机扫描 App、拍照转 PDF）：文字层为空，
 *      把每页渲染成位图后复用 PP-OCRv4（ocr-engine.createRgbRecognizer 同一组 ONNX 会话逐页识别）。
 *
 * 混合/排版异常的处理：
 *   · 文字层页码里部分页没文字（如数字封面 + 扫描报告页）→ 只对没文字的页渲染 OCR（pdf-hybrid）；
 *   · 文字层有字但结构化字段 0 项（表格按列写入内容流导致行被拆散 / 字体编码乱码）：
 *     若该页提到了目标指标或含图片对象，则渲染成图片按视觉版面重新 OCR；纯数字页文字层有字段时不会多跑 OCR；
 *   · 扫描页渲染长边目标 2000px（A4 ≈ 1413×1999，det 输入 ≤960，rec 按原图裁剪足够清晰），
 *     单页像素上限 1600 万，缩放范围 0.05–6；不会把 1000pt 的异常大页渲染成几亿像素。
 *
 * 守卫：
 *   · 文件 ≤ 30MB（与图片 OCR 一致）；损坏/伪装成 PDF 的文件 → 中文错误；
 *   · 加密 PDF（Password required / Unsupported security scheme）→ 明确提示先解除密码或截图；
 *   · 最多处理前 20 页文字层，其中最多渲染 OCR 前 5 页扫描页；被截断时在识别文本末尾追加中文说明；
 *   · 整个识别在 media-exec 的一次性 OCR 子进程里跑（WASM 堆峰值随进程退出归还系统）。
 *
 * 错误口径：本模块抛出的 Error.message 都是可展示的中文；内部细节（缺少 wasm、渲染异常原因）不进 message。
 */

const fs = require('fs');
const path = require('path');
const ocrFields = require('./ocr-fields');

const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const DEFAULT_MAX_PAGES = 20;
const DEFAULT_MAX_RENDER_PAGES = 5;
const TARGET_LONG_SIDE = 2000;
const MAX_RENDER_PIXELS = 16 * 1024 * 1024;
const MIN_RENDER_SCALE = 0.05;
const MAX_RENDER_SCALE = 6;
const MAX_PATH_LEN = 4096;
const BAD_PATH_RE = /[\u0000-\u001f\u007f]/;

const ERR = {
  tooBig: 'PDF 超过 30MB，无法识别',
  empty: 'PDF 文件为空，无法识别',
  corrupt: 'PDF 文件无法打开，可能已损坏或不是有效的 PDF',
  encrypted: '该 PDF 已加密，请先解除密码后重试，或截图上传',
  security: '该 PDF 使用了暂不支持的加密方式，请解除密码或截图上传',
  noPages: 'PDF 没有可识别的页面',
  render: 'PDF 页面渲染失败，请截图后上传',
};

function _err(message) {
  return new Error(message);
}

function _clampInt(raw, def, min, max) {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(n)) return def;
  return Math.max(min, Math.min(max, n));
}

/** PDFium 的 getText 用 \r\n，统一成 \n 并去掉空行/行尾空白；保留行内多空格（表格列间距） */
function _cleanPageText(raw) {
  return String(raw == null ? '' : raw)
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+$/g, '').replace(/^[ \t\u00a0]+/g, ''))
    .filter((l) => l.trim() !== '')
    .join('\n');
}

/** 文字层是否可用：至少 6 个有效字符；替换符/私用区/控制字符不能超过 10% */
function _isUsableText(text) {
  let nonWs = 0;
  let meaningful = 0;
  let garble = 0;
  for (const ch of String(text || '')) {
    const cp = ch.codePointAt(0);
    if (!/\s/.test(ch)) nonWs++;
    if (/[\u4e00-\u9fffA-Za-z0-9]/.test(ch)) meaningful++;
    if (cp === 0xfffd || (cp >= 0xe000 && cp <= 0xf8ff) || (cp < 0x20 && ch !== '\n' && ch !== '\t')) garble++;
  }
  if (meaningful < 6) return false;
  return garble <= Math.max(2, Math.floor(nonWs * 0.1));
}

function _mapLoadError(e) {
  const m = String((e && e.message) || '');
  if (/password/i.test(m)) return _err(ERR.encrypted);
  if (/security/i.test(m)) return _err(ERR.security);
  if (/empty/i.test(m)) return _err(ERR.empty);
  return _err(ERR.corrupt);
}

function _rgbaToRgb(rgba, w, h) {
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i + 3 < rgba.length && j + 2 < rgb.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return rgb;
}

function _renderScale(origW, origH) {
  const maxSide = Math.max(origW, origH);
  if (!Number.isFinite(maxSide) || maxSide <= 0) return 0;
  let scale = TARGET_LONG_SIDE / maxSide;
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;
  scale = Math.min(MAX_RENDER_SCALE, Math.max(MIN_RENDER_SCALE, scale));
  const pixels = origW * origH * scale * scale;
  if (!Number.isFinite(pixels) || pixels <= 0) return 0;
  if (pixels > MAX_RENDER_PIXELS) scale = Math.sqrt(MAX_RENDER_PIXELS / (origW * origH));
  if (!Number.isFinite(scale) || scale < MIN_RENDER_SCALE) return 0;
  return scale;
}

/** 把一页渲染成 RGB（仅用于需要视觉 OCR 的页）；失败统一抛「PDF 页面渲染失败」 */
async function _renderPageRgb(page) {
  let size;
  try { size = page.getOriginalSize(); } catch (e) { throw _err(ERR.render); }
  const ow = size && Number(size.originalWidth);
  const oh = size && Number(size.originalHeight);
  if (!Number.isFinite(ow) || !Number.isFinite(oh) || ow <= 0 || oh <= 0) throw _err(ERR.render);
  const scale = _renderScale(ow, oh);
  if (!(scale > 0)) throw _err(ERR.render);
  let r;
  try {
    r = await page.render({ scale, colorSpace: 'RGBA', renderFormFields: false, transparent: false });
  } catch (e) {
    throw _err(ERR.render);
  }
  if (!r || !Number.isInteger(r.width) || !Number.isInteger(r.height) || r.width <= 0 || r.height <= 0
    || !r.data || typeof r.data.length !== 'number' || r.data.length < r.width * r.height * 4) {
    throw _err(ERR.render);
  }
  if (r.width * r.height > MAX_RENDER_PIXELS) throw _err(ERR.render);
  return { rgb: _rgbaToRgb(r.data, r.width, r.height), width: r.width, height: r.height };
}

/**
 * 识别一份 PDF 报告。
 * @param {string} srcPath 本地绝对路径
 * @param {{maxTextPages?:number, maxRenderPages?:number}} [opts] 仅测试用可调页码上限（生产走默认 20 / 5）
 * @returns {Promise<{ok:true, engine:'pdf-text'|'pdf-ocr'|'pdf-hybrid', text:string, lines:Array, width:number, height:number, ms:number, timings:object, pages:number, page_count:number}>}
 */
async function recognizePdf(srcPath, opts = {}) {
  const t0 = Date.now();
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  if (typeof srcPath !== 'string' || !srcPath || srcPath.length > MAX_PATH_LEN || BAD_PATH_RE.test(srcPath)) {
    throw _err(ERR.corrupt);
  }
  let stat;
  try { stat = fs.lstatSync(srcPath); } catch (e) { throw _err(ERR.corrupt); }
  if (!stat.isFile()) throw _err(ERR.corrupt);
  if (stat.size <= 0) throw _err(ERR.empty);
  if (stat.size > MAX_INPUT_BYTES) throw _err(ERR.tooBig);

  let buf;
  try { buf = fs.readFileSync(srcPath); } catch (e) { throw _err(ERR.corrupt); }
  if (!buf || !buf.length) throw _err(ERR.empty);
  if (buf.length > MAX_INPUT_BYTES) throw _err(ERR.tooBig);
  // 文件头：允许 PDF 规范外的前导垃圾，但前 1KB 内必须出现 %PDF-；否则直接按损坏/伪装处理，不初始化 WASM
  if (buf.subarray(0, Math.min(buf.length, 1024)).indexOf(Buffer.from('%PDF-', 'latin1')) < 0) {
    throw _err(ERR.corrupt);
  }

  let PDFiumLibrary;
  let wasmBinary;
  try {
    ({ PDFiumLibrary } = require('@hyzyla/pdfium'));
    wasmBinary = fs.readFileSync(path.join(__dirname, '..', 'node_modules', '@hyzyla', 'pdfium', 'dist', 'pdfium.wasm'));
  } catch (e) {
    throw new Error('PDF 识别组件加载失败'); // 内部错误：路由不直接展示给用户
  }
  let lib = null;
  try {
    try { lib = await PDFiumLibrary.init({ wasmBinary }); } catch (e) { throw new Error('PDF 识别组件加载失败'); }
    let doc = null;
    try {
      try {
        doc = await lib.loadDocument(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      } catch (e) {
        throw _mapLoadError(e);
      }
      return await _recognizeDoc(doc, {
        t0,
        maxPages: _clampInt(options.maxTextPages, DEFAULT_MAX_PAGES, 1, 50),
        maxRenderPages: _clampInt(options.maxRenderPages, DEFAULT_MAX_RENDER_PAGES, 1, 10),
      });
    } finally {
      if (doc) { try { doc.destroy(); } catch (e) { /* 释放失败不影响结果 */ } }
    }
  } finally {
    if (lib) { try { lib.destroy(); } catch (e) { /* 释放失败不影响结果 */ } }
  }
}

async function _recognizeDoc(doc, cfg) {
  const { t0, maxPages, maxRenderPages } = cfg;
  let pageCount;
  try { pageCount = doc.getPageCount(); } catch (e) { throw _err(ERR.corrupt); }
  if (!Number.isInteger(pageCount) || pageCount <= 0) throw _err(ERR.noPages);
  const pageLimit = Math.min(pageCount, maxPages);

  // ---- 第一遍：尽力读每页文字层（毫秒级），同时记录是否有图片对象 ----
  const tText0 = Date.now();
  const pageTexts = []; // 仅可用文字层文本；不可用为 ''
  const pageMeta = [];
  let usablePages = 0;
  for (let i = 0; i < pageLimit; i++) {
    let page = null;
    let clean = '';
    let hasImage = false;
    try {
      page = doc.getPage(i);
      try { clean = _cleanPageText(page.getText()); } catch (e) { clean = ''; }
      try {
        for (const obj of page.objects()) {
          if (obj && obj.type === 'image') { hasImage = true; break; }
        }
      } catch (e) { /* 对象枚举失败不影响文字层结果 */ }
    } catch (e) {
      clean = '';
    } finally {
      if (page) { try { page.close(); } catch (e) { /* ignore */ } }
    }
    const usable = _isUsableText(clean);
    if (usable) usablePages++;
    pageTexts.push(usable ? clean : '');
    pageMeta.push({ usable, hasImage });
  }
  const timings = { pdfText: Date.now() - tText0 };

  const textOnly = pageTexts.filter(Boolean).join('\n');
  const textItems = ocrFields.extractFields(textOnly).items;

  // ---- 决定哪些页需要渲染成图片走 PP-OCRv4 ----
  const rasterPlan = [];
  for (let i = 0; i < pageLimit && rasterPlan.length < maxRenderPages; i++) {
    if (!pageMeta[i].usable) {
      // 没有可用文字层：扫描件/图片页/乱码文字层，必须视觉 OCR
      rasterPlan.push(i);
      continue;
    }
    // 文字层可用但整份文档没抽出结构化字段：仅在「该页提到目标指标」或「该页含图片对象」时按视觉版面重识别
    // （纯数字页没有目标指标时直接返回文字层，不浪费 2 核 NAS 的 OCR 时间）
    if (textItems.length === 0 && (pageMeta[i].hasImage || ocrFields.hasTargetMention(pageTexts[i]))) {
      rasterPlan.push(i);
    }
  }

  const ocrTextByPage = new Map();
  const renderedPages = new Set(); // 已尝试过渲染 OCR 的页（即使识别出空文本也算处理过，用于截断说明）
  let lastW = 0;
  let lastH = 0;
  if (rasterPlan.length > 0) {
    const engine = require('./ocr-engine');
    const recognizer = await engine.createRgbRecognizer();
    timings.render = 0;
    timings.ocr = 0;
    try {
      for (const idx of rasterPlan) {
        let page = null;
        let rendered = null;
        try {
          try { page = doc.getPage(idx); } catch (e) { throw _err(ERR.render); }
          const tRender0 = Date.now();
          rendered = await _renderPageRgb(page);
          timings.render += Date.now() - tRender0;
        } finally {
          if (page) { try { page.close(); } catch (e) { /* ignore */ } }
        }
        const tOcr0 = Date.now();
        const r = await recognizer.recognizeOne(rendered.rgb, rendered.width, rendered.height);
        timings.ocr += Date.now() - tOcr0;
        lastW = rendered.width;
        lastH = rendered.height;
        renderedPages.add(idx);
        const t = _cleanPageText(r && r.text);
        if (t) ocrTextByPage.set(idx, t);
      }
    } finally {
      try { await recognizer.close(); } catch (e) { /* ignore */ }
    }
  }

  // ---- 合并各页最终文本：渲染 OCR 的页优先用 OCR 结果，否则用文字层 ----
  const finalPages = [];
  for (let i = 0; i < pageLimit; i++) {
    if (ocrTextByPage.has(i)) finalPages.push(ocrTextByPage.get(i));
    else if (pageTexts[i]) finalPages.push(pageTexts[i]);
  }
  let text = finalPages.filter(Boolean).join('\n');

  // ---- 截断说明（追加在文本末尾，结构化抽取会忽略）----
  const notes = [];
  if (pageCount > pageLimit) notes.push(`PDF 共 ${pageCount} 页，仅处理前 ${pageLimit} 页`);
  let skippedScan = 0;
  for (let i = 0; i < pageLimit; i++) {
    if (!pageMeta[i].usable && !renderedPages.has(i)) skippedScan++;
  }
  if (skippedScan > 0) notes.push(`扫描页仅识别前 ${maxRenderPages} 页，其余 ${skippedScan} 页未识别`);
  if (notes.length) {
    text = text ? `${text}\n（${notes.join('；')}）` : `（${notes.join('；')}）`;
  }

  // 有栅格尝试且确实产出了文本才算 pdf-ocr / pdf-hybrid；空白页 OCR 也认不出字时仍按 pdf-text 报空文本
  let engineName = 'pdf-text';
  if (rasterPlan.length > 0 && ocrTextByPage.size > 0) {
    engineName = usablePages === 0 ? 'pdf-ocr' : 'pdf-hybrid';
  }
  const lines = text.split('\n').filter((s) => s.trim()).map((s) => ({
    text: s, box: [0, 0, lastW, lastH], score: 1,
  }));
  return {
    ok: true,
    engine: engineName,
    text,
    lines,
    width: lastW,
    height: lastH,
    ms: Date.now() - t0,
    timings,
    pages: pageLimit,
    page_count: pageCount,
    raster_pages: rasterPlan.length,
  };
}

module.exports = {
  recognizePdf,
  _cleanPageText,
  _isUsableText,
  _renderScale,
  _rgbaToRgb,
  ERR,
  MAX_INPUT_BYTES,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_RENDER_PAGES,
  TARGET_LONG_SIDE,
};