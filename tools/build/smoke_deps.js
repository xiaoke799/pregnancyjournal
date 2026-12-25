#!/usr/bin/env node
/**
 * 依赖裁剪后冒烟：证明"删掉的都是没人加载的"
 * ============================================================
 * 裁剪脚本（prune_node_modules.js）只做**文件级**自检（入口还在不在）。
 * 但"入口还在"不等于"跑得起来" —— 真正要证明的是运行时链路仍然完整。
 * 所以这里对裁剪后的 node_modules 逐条跑真实调用，而不是 require 一下就算过：
 *
 *   ① pdfkit 出一份中文 PDF（走内置 .afm 字体度量 + 外部 ttf 嵌入）
 *   ② pdf-lib 建文档 → 存盘 → 重新读回（走 cjs/index.js）
 *   ③ brotli 压缩/解压往返（fontkit 的 WOFF2 解压依赖它）
 *   ④ libheif-js wasm-bundle 实例化（证明 bundle 内的 base64 wasm 自足，独立 wasm 可删）
 *   ⑤ heic-convert 加载链（有 .heic 样本才做端到端转码）
 *   ⑥ sql.js 初始化 wasm 并执行 SQL（走 sql-wasm.js / sql-wasm.wasm）
 *   ⑦ archiver 打 zip（走流式压缩链）
 *   ⑧ pngjs 编码、ws/multer/express 装配
 *
 * 用法：node tools/build/smoke_deps.js --dir=<server/node 目录>
 * 退出码 0 = 全过；1 = 有失败（此时**不许**打包）。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function arg(name, dflt) {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
}

const NODE_DIR = path.resolve(arg('dir', '.'));
const NM = path.join(NODE_DIR, 'node_modules');
if (!fs.existsSync(NM)) {
  console.error(`[X] 找不到 node_modules: ${NM}`);
  process.exit(2);
}

const results = [];
function rec(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-smoke-'));
function tmpFile(n) { return path.join(tmp, n); }

(async () => {
  // ---------- ① pdfkit 中文 PDF ----------
  try {
    const PDFDocument = require(path.join(NM, 'pdfkit'));
    const out = tmpFile('pdfkit.pdf');
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const stream = fs.createWriteStream(out);
    doc.pipe(stream);
    // 中文字体：设备是 fnOS，取系统里的 fallback 字体；Windows 用 simhei。
    const fontCandidates = [
      'C:/Windows/Fonts/simhei.ttf',
      'C:/Windows/Fonts/msyh.ttc',
      '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
      '/usr/share/fonts/truetype/wqy/wqy-microhei.ttf',
    ];
    const font = fontCandidates.find((f) => fs.existsSync(f));
    let usedCjk = false;
    if (font) {
      try { doc.font(font); usedCjk = true; } catch { /* 退回内置字体 */ }
    }
    if (!usedCjk) doc.font('Helvetica');
    doc.fontSize(16).text(usedCjk ? '孕程记 冒烟测试 · 中文渲染' : 'Pregnancy Journal smoke test');
    doc.moveDown().fontSize(10).text('PDFKit path: ' + NODE_DIR);
    doc.end();
    await new Promise((res, rej) => { stream.on('finish', res); stream.on('error', rej); });
    const buf = fs.readFileSync(out);
    const head = buf.subarray(0, 5).toString('latin1');
    const ok = head === '%PDF-' && buf.length > 1000;
    rec('pdfkit 生成 PDF', ok, `${head.trim()} ${buf.length}B, 中文字体=${usedCjk ? path.basename(font) : '内置 Helvetica'}`);
  } catch (e) { rec('pdfkit 生成 PDF', false, e.message); }

  // ---------- ② pdf-lib 建/存/读 ----------
  try {
    const { PDFDocument } = require(path.join(NM, 'pdf-lib'));
    const d = await PDFDocument.create();
    d.addPage([595, 842]);
    const bytes = await d.save();
    const re = await PDFDocument.load(bytes);
    const ok = re.getPageCount() === 1 && bytes.length > 200;
    rec('pdf-lib 建文档并回读', ok, `${bytes.length}B, 页数=${re.getPageCount()}`);
  } catch (e) { rec('pdf-lib 建文档并回读', false, e.message); }

  // ---------- ③ brotli 往返 ----------
  try {
    const brotli = require(path.join(NM, 'brotli'));
    const src = Buffer.from('孕程记'.repeat(200));
    const enc = brotli.compress(src);
    const dec = brotli.decompress(enc);
    const ok = Buffer.compare(dec, src) === 0 && enc.length < src.length;
    rec('brotli 压缩/解压往返', ok, `${src.length}B → ${enc.length}B → ${dec.length}B`);
  } catch (e) { rec('brotli 压缩/解压往返', false, e.message); }

  // ---------- ④ libheif-js wasm 实例化 ----------
  try {
    // ⚠️ wasm-bundle.js 导出的是**已调用**的实例（module.exports = require('./libheif-wasm/libheif-bundle.js')()），
    //    不是工厂函数。按工厂调用会得到 "factory is not a function" 的假红。
    const libheif = require(path.join(NM, 'libheif-js', 'wasm-bundle.js'));
    const hasDecoder = typeof libheif.HeifDecoder === 'function';
    // 真解码要在有样本时才能做；这里先证明 wasm 已实例化（HEAP 存在即证明 base64 wasm 载入成功）
    const heapOk = !!libheif.HEAPU8 && libheif.HEAPU8.length > 0;
    rec('libheif-js wasm 实例化', hasDecoder && heapOk, `HeifDecoder=${typeof libheif.HeifDecoder}, HEAP=${heapOk ? (libheif.HEAPU8.length / 1024 / 1024).toFixed(1) + 'MB' : '无'}`);
  } catch (e) { rec('libheif-js wasm 实例化', false, e.message); }

  // ---------- ⑤ heic-convert 加载链（有样本则端到端） ----------
  try {
    const convert = require(path.join(NM, 'heic-convert'));
    const sample = arg('heic', null);
    if (sample && fs.existsSync(sample)) {
      const out = await convert({ buffer: fs.readFileSync(sample), format: 'JPEG', quality: 0.92 });
      const jpgOk = out[0] === 0xff && out[1] === 0xd8 && out.length > 1000;
      rec('heic-convert 真实转码', jpgOk, `${fs.statSync(sample).size}B HEIC → ${out.length}B JPEG`);
    } else {
      rec('heic-convert 模块加载', typeof convert === 'function',
        '无 .heic 样本：端到端转码记 Not run');
    }
  } catch (e) { rec('heic-convert 加载', false, e.message); }

  // ---------- ⑥ sql.js ----------
  try {
    const initSqlJs = require(path.join(NM, 'sql.js'));
    const SQL = await initSqlJs({ locateFile: (f) => path.join(NM, 'sql.js', 'dist', f) });
    const db = new SQL.Database();
    db.run('CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (42);');
    const v = db.exec('SELECT a FROM t')[0].values[0][0];
    db.close();
    rec('sql.js 初始化并执行 SQL', v === 42, `SELECT → ${v}`);
  } catch (e) { rec('sql.js 初始化并执行 SQL', false, e.message); }

  // ---------- ⑦ archiver 打 zip ----------
  try {
    const archiver = require(path.join(NM, 'archiver'));
    const srcDir = tmpFile('zipin');
    fs.mkdirSync(srcDir);
    fs.writeFileSync(path.join(srcDir, 'a.txt'), 'hello');
    fs.writeFileSync(path.join(srcDir, 'b.txt'), 'world');
    const out = tmpFile('test.zip');
    const ws = fs.createWriteStream(out);
    const ar = archiver('zip', { zlib: { level: 9 } });
    const done = new Promise((res, rej) => {
      ws.on('close', res); ar.on('error', rej);
    });
    ar.pipe(ws);
    ar.directory(srcDir, false);
    await ar.finalize();
    await done;
    const st = fs.statSync(out);
    const isZip = fs.readFileSync(out).subarray(0, 2).toString('latin1') === 'PK';
    rec('archiver 打 zip', isZip && st.size > 100, `${st.size}B`);
  } catch (e) { rec('archiver 打 zip', false, e.message); }

  // ---------- ⑧ 其余运行时依赖 ----------
  const simple = [
    ['pngjs', () => {
      const { PNG } = require(path.join(NM, 'pngjs'));
      const png = new PNG({ width: 2, height: 2 });
      png.data.fill(255);
      const buf = PNG.sync.write(png);
      return buf.subarray(1, 4).toString('latin1') === 'PNG';
    }],
    ['jpeg-js', () => {
      const jpeg = require(path.join(NM, 'jpeg-js'));
      const raw = { width: 2, height: 2, data: Buffer.alloc(16, 200) };
      const enc = jpeg.encode(raw, 90);
      return enc.data[0] === 0xff && enc.data[1] === 0xd8;
    }],
    ['express 装配', () => {
      const express = require(path.join(NM, 'express'));
      const app = express();
      app.get('/x', (q, s) => s.json({ ok: 1 }));
      return typeof app.use === 'function' && app._router || typeof app === 'function';
    }],
    ['ws', () => typeof require(path.join(NM, 'ws')).WebSocketServer === 'function'],
    ['multer', () => typeof require(path.join(NM, 'multer')) === 'function'],
    ['dayjs', () => require(path.join(NM, 'dayjs'))('2026-12-11').format('YYYYMMDD') === '20261211'],
    ['mime-types', () => require(path.join(NM, 'mime-types')).lookup('a.heic') === 'image/heic'],
    ['cors', () => typeof require(path.join(NM, 'cors')) === 'function'],
  ];
  for (const [name, fn] of simple) {
    try { const ok = fn(); rec(name, !!ok); }
    catch (e) { rec(name, false, e.message); }
  }

  // ---------- ⑨ 记录单 OCR（onnxruntime-web WASM + PP-OCRv4 模型，2026-12-23） ----------
  // 只看"ort.node.min.js 在不在"不够：wasm / mjs / onnxruntime-common 任一被裁剪删错，
  // 症状都是 OCR 子进程起不来；这里直接拿仓库样张真跑一遍（约 2 秒）。
  try {
    const ocr = require(path.join(NODE_DIR, 'services', 'ocr-engine'));
    const sample = path.join(__dirname, '..', 'verify', 'fixtures', 'ocr', 'sample-checkup.png');
    if (!fs.existsSync(sample)) throw new Error('缺少 OCR 冒烟样张: ' + sample);
    const r = await ocr.recognize(sample);
    const ok = /产检|血压|胎心/.test(r.text) && r.lines.length >= 5;
    rec('记录单 OCR 真跑（onnxruntime-web + PP-OCRv4）', ok, `${r.lines.length} 行, ${r.ms}ms`);
  } catch (e) { rec('记录单 OCR 真跑（onnxruntime-web + PP-OCRv4）', false, e.message); }

  // ---------- ⑩ WebP 记录单 OCR 真跑（@jsquash/webp WASM 解码，2026-12-25） ----------
  // 用户手机截图上传后实际是 WebP：decode.js / codec/dec/webp_dec.{js,wasm} 任一被裁剪删错，
  // 症状是「图片解码失败」；这里直接拿 WebP 样张真跑并断言识别出关键文字。
  try {
    const ocr = require(path.join(NODE_DIR, 'services', 'ocr-engine'));
    const sampleWebp = path.join(__dirname, '..', 'verify', 'fixtures', 'ocr', 'sample-checkup.webp');
    if (!fs.existsSync(sampleWebp)) throw new Error('缺少 WebP OCR 冒烟样张: ' + sampleWebp);
    const r = await ocr.recognize(sampleWebp);
    const ok = /产检|血压|胎心|血红蛋白/.test(r.text) && r.lines.length >= 5;
    rec('WebP 记录单 OCR 真跑（@jsquash/webp WASM 解码）', ok, `${r.lines.length} 行, ${r.ms}ms`);
  } catch (e) { rec('WebP 记录单 OCR 真跑（@jsquash/webp WASM 解码）', false, e.message); }

  // ---------- ⑪ PDF 记录单识别真跑（@hyzyla/pdfium WASM，2026-12-25） ----------
  // index.cjs / pdfium.wasm 任一被裁剪删错，症状是「PDF 识别组件加载失败」或 PDF 全部打不开；
  // 数字 PDF 验文字层，扫描 PDF 验渲染 + PP-OCRv4 复用（约 5 秒）。
  try {
    const ocr = require(path.join(NODE_DIR, 'services', 'ocr-engine'));
    const fields = require(path.join(NODE_DIR, 'services', 'ocr-fields'));
    const sampleDigitalPdf = path.join(__dirname, '..', 'verify', 'fixtures', 'ocr', 'sample-digital-report.pdf');
    if (!fs.existsSync(sampleDigitalPdf)) throw new Error('缺少数字 PDF OCR 冒烟样张: ' + sampleDigitalPdf);
    const rd = await ocr.recognizeDocument(sampleDigitalPdf);
    const fd = fields.extractFields(rd.text);
    const okD = rd.engine === 'pdf-text' && /血红蛋白/.test(rd.text) && fd.items.length === 13;
    rec('PDF 数字文字层识别真跑（@hyzyla/pdfium WASM）', okD, `engine=${rd.engine}, ${fd.items.length} 项, ${rd.ms}ms`);
  } catch (e) { rec('PDF 数字文字层识别真跑（@hyzyla/pdfium WASM）', false, e.message); }
  try {
    const ocr = require(path.join(NODE_DIR, 'services', 'ocr-engine'));
    const fields = require(path.join(NODE_DIR, 'services', 'ocr-fields'));
    const sampleScanPdf = path.join(__dirname, '..', 'verify', 'fixtures', 'ocr', 'sample-scan-report.pdf');
    if (!fs.existsSync(sampleScanPdf)) throw new Error('缺少扫描 PDF OCR 冒烟样张: ' + sampleScanPdf);
    const rs = await ocr.recognizeDocument(sampleScanPdf);
    const fs2 = fields.extractFields(rs.text);
    const okS = rs.engine === 'pdf-ocr' && /检验报告单/.test(rs.text) && fs2.items.length === 8
      && fs2.items.some((x) => x.key === 'hemoglobin' && x.value === 112);
    rec('PDF 扫描件渲染 + OCR 真跑（pdfium + onnxruntime）', okS, `engine=${rs.engine}, ${fs2.items.length} 项, ${rs.ms}ms`);
  } catch (e) { rec('PDF 扫描件渲染 + OCR 真跑（pdfium + onnxruntime）', false, e.message); }

  // ---------- 汇总 ----------
  fs.rmSync(tmp, { recursive: true, force: true });
  const fail = results.filter((r) => !r.ok);
  console.log(`\n${results.length - fail.length}/${results.length} 通过，${fail.length} 失败`);
  if (fail.length) {
    console.log('[X] 裁剪破坏了运行时依赖，禁止打包');
    process.exit(1);
  }
  process.exit(0);
})();
