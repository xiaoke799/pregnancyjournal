#!/usr/bin/env node
/**
 * 日记 PDF 插图：彩色照片变灰 / 竖拍照片被拉扁 回归（2026-12-30 用户反馈）
 *
 * 跑法：node tools/verify/verify_pdf_image_color.js
 *
 * 两条根因（已在本地用真产物核实）：
 *   A. pdfkit 0.19.0 解析 JPEG SOF 段时把「组件数」读成下一个字节
 *      （`this.data[pos + 1]` 读到的是分量 id=1），3 通道彩色照片被声明成
 *      ColorSpace=DeviceGray —— 导出的照片整张变灰条纹。pdfkit 0.19.1 已修
 *      （`this.data[pos]`），本套件读真 PDF 的 XObject 字典守住这一条。
 *   B. pdfkit 对 EXIF orientation 5–8 的 JPEG 会在排版时交换宽高再旋转；
 *      日记 PDF 旧代码用原始 img.width / img.height 算版面框，
 *      手机竖拍（orientation 6/7/8）照片会被压成宽扁一张。
 *      修法：按显示宽高（orientation>4 交换）算版面框。
 *
 * 判据全部来自「真服务 + 真导出」的 PDF 字节：
 *   1. 3 通道彩色 JPEG → 图像 XObject ColorSpace=DeviceRGB（不是 DeviceGray）
 *   2. 无 EXIF 的横图 → 绘制框保持横向（宽>高，2:1）
 *   3. EXIF orientation=6 的 400x200 竖拍图 → 绘制框是竖向（高>宽，1:2），
 *      且被 maxH=260 限高后为 130x260（旧实现会是 400x200 的横框 → 拉扁）
 *   4. _displayBoxOf 纯函数：orientation 1–4 不交换，5–8 交换，缺省按原图
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');

const ENV = require('./_env');
const ROOT = ENV.REPO;
const NODE_DIR = ENV.SERVER_DIR;
const SHIM = path.join(ENV.VERIFY_DIR, 'tcp_shim.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38493);
const T = path.join(os.tmpdir(), 'pj-pdf-image-color');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

// ---------------------------------------------------------------------------
// 造带 EXIF Orientation 的彩色 JPEG（APP1 / TIFF little-endian，只写 0x0112 一项）
// ---------------------------------------------------------------------------
const jpegLib = require(path.join(NODE_DIR, 'node_modules', 'jpeg-js'));

function makeJpeg(W, H, orientation) {
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 200; rgba[i + 1] = 80; rgba[i + 2] = 40; rgba[i + 3] = 255; // 明显的暖色（不是灰）
  }
  const buf = Buffer.from(jpegLib.encode({ data: rgba, width: W, height: H }, 85).data);
  if (!orientation) return buf;
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);                 // IFD0 偏移 8
  tiff.writeUInt16LE(1, 8);                 // 1 个条目
  tiff.writeUInt16LE(0x0112, 10);           // Orientation
  tiff.writeUInt16LE(3, 12);                // SHORT
  tiff.writeUInt32LE(1, 14);                // count=1
  tiff.writeUInt16LE(orientation, 18);      // value
  tiff.writeUInt16LE(0, 20);
  tiff.writeUInt32LE(0, 22);                // next IFD = 0
  const exifBody = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.alloc(4);
  app1[0] = 0xff; app1[1] = 0xe1;
  app1.writeUInt16BE(exifBody.length + 2, 2);
  return Buffer.concat([buf.subarray(0, 2), app1, exifBody, buf.subarray(2)]);
}

// 从 JPEG 的 SOF 段读出实际分量数（造夹具时自检：必须是 3 通道）
function jpegSofComponents(buf) {
  let p = 2;
  while (p < buf.length) {
    if (buf[p] !== 0xff) { p++; continue; }
    const m = buf[p + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return buf[p + 9];
    const len = buf.readUInt16BE(p + 2);
    p += 2 + len;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// 读 PDF 字节：图像 XObject 字典 + 内容流里的图片绘制矩阵
// ---------------------------------------------------------------------------
function imageXObjects(buf) {
  const raw = buf.toString('latin1');
  const out = [];
  const re = /(\d+) 0 obj\s*<<([\s\S]*?)>>\s*stream/g;
  let m;
  while ((m = re.exec(raw))) {
    const dict = m[2];
    if (!/\/Subtype\s*\/Image/.test(dict)) continue;
    const pick = (k) => {
      const r = new RegExp('/' + k + '\\s*/([A-Za-z0-9]+)').exec(dict);
      return r ? r[1] : null;
    };
    const num = (k) => {
      const r = new RegExp('/' + k + '\\s+(\\d+)').exec(dict);
      return r ? Number(r[1]) : null;
    };
    out.push({
      obj: Number(m[1]),
      width: num('Width'),
      height: num('Height'),
      colorSpace: pick('ColorSpace'),
      filter: pick('Filter'),
    });
  }
  return out;
}

function pdfStreams(buf) {
  const raw = buf.toString('latin1');
  const out = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const s = m.index + m[0].length;
    const e = raw.indexOf('endstream', s);
    if (e < 0) break;
    const chunk = buf.subarray(s, e);
    try { out.push(zlib.inflateSync(chunk).toString('latin1')); } catch (err) { /* 图像等非 Flate 流 */ }
    re.lastIndex = e + 9;
  }
  return out;
}

// PDF 矩阵 [a b c d e f]：x' = a*x + c*y + e，y' = b*x + d*y + f
function mulMat(A, B) {
  return [
    A[0] * B[0] + A[2] * B[1],
    A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3],
    A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4],
    A[1] * B[4] + A[3] * B[5] + A[5],
  ];
}

/** 返回内容流里每个 `/ImN Do` 在页面上的实际占位框（含旋转/缩放后的轴对齐包围盒） */
function imagePlacements(buf) {
  const places = [];
  for (const txt of pdfStreams(buf)) {
    if (!/ Do\b/.test(txt)) continue;
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    for (const lineRaw of txt.split(/\r?\n/)) {
      const line = lineRaw.trim();
      if (line === 'q') { stack.push(ctm.slice()); continue; }
      if (line === 'Q') { ctm = stack.pop() || [1, 0, 0, 1, 0, 0]; continue; }
      const cm = /^([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) cm$/.exec(line);
      if (cm) { ctm = mulMat(ctm, cm.slice(1).map(Number)); continue; }
      const doM = /^\/(\S+) Do$/.exec(line);
      if (doM) {
        places.push({
          label: doM[1],
          boxW: +(Math.abs(ctm[0]) + Math.abs(ctm[2])).toFixed(2),
          boxH: +(Math.abs(ctm[1]) + Math.abs(ctm[3])).toFixed(2),
        });
      }
    }
  }
  return places;
}

// ---------------------------------------------------------------------------
function req(method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

function multipart(fields, fileField, fileBuf, filename, contentType) {
  const boundary = '----pjpdfcolor' + Date.now();
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`));
  parts.push(fileBuf);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  const body = Buffer.concat(parts);
  return { body, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(body.length) } };
}

(async () => {
  console.log('=== 0. _displayBoxOf 纯函数 ===');
  {
    const TU = path.join(T, 'unit');
    fs.mkdirSync(path.join(TU, 'photos'), { recursive: true });
    const script = `
      const r = require(process.argv[1]);
      const f = r._displayBoxOf;
      if (typeof f !== 'function') { console.log('NO_FN'); process.exit(0); }
      const cases = [
        [{ width: 400, height: 200, orientation: 1 }, 400, 200],
        [{ width: 400, height: 200, orientation: 2 }, 400, 200],
        [{ width: 400, height: 200, orientation: 3 }, 400, 200],
        [{ width: 400, height: 200, orientation: 4 }, 400, 200],
        [{ width: 400, height: 200, orientation: 5 }, 200, 400],
        [{ width: 400, height: 200, orientation: 6 }, 200, 400],
        [{ width: 400, height: 200, orientation: 7 }, 200, 400],
        [{ width: 400, height: 200, orientation: 8 }, 200, 400],
        [{ width: 400, height: 200 }, 400, 200],
      ];
      console.log(JSON.stringify(cases.map(([img, w, h]) => {
        const b = f(img);
        return { ori: img.orientation == null ? 'none' : img.orientation, want: [w, h], got: b ? [b.w, b.h] : null };
      })));
    `;
    const rr = spawnSync(process.execPath, ['-e', script, path.join(NODE_DIR, 'routes', 'export.js')], {
      cwd: NODE_DIR,
      encoding: 'utf8',
      env: {
        ...process.env,
        APP_MODE: 'dev',
        STORAGE_DIR: TU,
        DATA_DIR: TU,
        DATABASE_PATH: path.join(TU, 'pj.db'),
        PHOTOS_DIR: path.join(TU, 'photos'),
        MEDIA_DIR: path.join(TU, 'media'),
        BACKUPS_DIR: path.join(TU, 'backups'),
        LOG_DIR: path.join(TU, 'logs'),
        LOG_LEVEL: 'ERROR',
      },
    });
    let rows = null;
    try { rows = JSON.parse((rr.stdout || '').trim().split(/\r?\n/).pop()); } catch (e) { /* 下面按失败报 */ }
    check('_displayBoxOf 已导出且可调用', Array.isArray(rows), (rr.stdout || '').trim().slice(0, 120) + ' ' + (rr.stderr || '').trim().slice(0, 200));
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const wantSwap = typeof row.ori === 'number' && row.ori > 4;
        const ok = Array.isArray(row.got) && row.got[0] === row.want[0] && row.got[1] === row.want[1];
        check(`orientation=${row.ori} → ${row.want[0]}x${row.want[1]}${wantSwap ? '（交换）' : '（不交换）'}`, ok, JSON.stringify(row.got));
      }
    }
  }

  const ENV_CHILD = {
    ...process.env,
    APP_MODE: 'dev',
    FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
    PJ_TCP_PORT: String(PORT),
    STORAGE_DIR: T,
    DATABASE_PATH: path.join(T, 'pj.db'),
    PHOTOS_DIR: path.join(T, 'photos'),
    MEDIA_DIR: path.join(T, 'media'),
    BACKUPS_DIR: path.join(T, 'backups'),
    DATA_DIR: T,
    LOG_DIR: path.join(T, 'logs'),
    STATIC_DIR: path.join(ROOT, 'app/ui'),
  };

  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env: ENV_CHILD, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('GET', '/api/health')).status === 200; } catch (e) { /* wait */ }
      if (!ready) await sleep(300);
    }
    if (!ready) {
      console.error('服务未启动');
      console.error(fs.readFileSync(path.join(T, 'server.log'), 'utf8').slice(-800));
      process.exit(1);
    }

    console.log('\n=== 1. 造数：3 通道彩色 JPEG（横）+ EXIF orientation=6 的竖拍 JPEG ===');
    const preg = await req('POST', '/api/v1/pregnancies', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ due_date: '2026-12-20', baby_name: 'pdf-color' }),
    });
    const pid = preg.json && preg.json.data && preg.json.data.id;
    check('创建孕期', !!pid, JSON.stringify(preg.json).slice(0, 120));

    const landscape = makeJpeg(400, 200, 0);
    const rotated = makeJpeg(400, 200, 6);
    check('夹具 A 是 3 通道彩色 JPEG（无 EXIF）', jpegSofComponents(landscape) === 3, `components=${jpegSofComponents(landscape)}`);
    check('夹具 B 是 3 通道彩色 JPEG（EXIF orientation=6）', jpegSofComponents(rotated) === 3, `components=${jpegSofComponents(rotated)}`);

    const upA = await req('POST', '/api/v1/daily-records/diary-image', multipart({ pregnancy_id: pid }, 'file', landscape, 'landscape.jpg', 'image/jpeg'));
    const urlA = upA.json && upA.json.data && upA.json.data.url;
    check('上传横图成功', upA.json && upA.json.code === 0 && /\/daily-records\/diary\//.test(urlA || ''), JSON.stringify(upA.json).slice(0, 120));
    const upB = await req('POST', '/api/v1/daily-records/diary-image', multipart({ pregnancy_id: pid }, 'file', rotated, 'rotated.jpg', 'image/jpeg'));
    const urlB = upB.json && upB.json.data && upB.json.data.url;
    check('上传竖拍（orientation=6）图成功', upB.json && upB.json.code === 0 && /\/daily-records\/diary\//.test(urlB || ''), JSON.stringify(upB.json).slice(0, 120));

    const d1 = await req('POST', '/api/v1/diaries', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pregnancy_id: pid, entry_date: '2026-09-25', title: '横图', content: `<p>第一张是横向彩图</p><p><img src="${urlA}"></p>`, mood: '5' }),
    });
    const d2 = await req('POST', '/api/v1/diaries', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pregnancy_id: pid, entry_date: '2026-09-26', title: '竖拍', content: `<p>第二张是手机竖拍（EXIF 6）</p><p><img src="${urlB}"></p>`, mood: '4' }),
    });
    check('准备两篇带图日记', d1.json && d1.json.code === 0 && d2.json && d2.json.code === 0,
      `${JSON.stringify(d1.json).slice(0, 80)} / ${JSON.stringify(d2.json).slice(0, 80)}`);

    console.log('\n=== 2. 真导出日记 PDF：图像 XObject 必须是 DeviceRGB ===');
    const pdfRes = await req('GET', `/api/v1/export/diary-pdf?pregnancy_id=${pid}`);
    check('日记 PDF 返回 200 且是 PDF', pdfRes.status === 200 && pdfRes.buf.slice(0, 5).toString('latin1') === '%PDF-',
      `${pdfRes.status} ${pdfRes.buf.slice(0, 5).toString('latin1')}`);
    const pdfBuf = pdfRes.buf;
    const imgs = imageXObjects(pdfBuf);
    check('PDF 里恰好 2 个图像 XObject（两张都嵌进去了）', imgs.length === 2, `实际 ${imgs.length}: ${JSON.stringify(imgs)}`);
    check('两张图都是 DCTDecode（JPEG 直嵌）', imgs.length > 0 && imgs.every(im => im.filter === 'DCTDecode'), imgs.map(im => im.filter).join(','));
    check('彩色 JPEG 的 ColorSpace 是 DeviceRGB（pdfkit 0.19.0 会错成 DeviceGray → 灰条纹）',
      imgs.length > 0 && imgs.every(im => im.colorSpace === 'DeviceRGB'),
      imgs.map(im => `#${im.obj}:${im.colorSpace}`).join(' '));
    check('没有任何图像 XObject 被声明成 DeviceGray', !imgs.some(im => im.colorSpace === 'DeviceGray'),
      imgs.filter(im => im.colorSpace === 'DeviceGray').map(im => `#${im.obj}`).join(','));
    check('XObject 里仍是原始像素尺寸 400x200（没有偷偷重采样）',
      imgs.length === 2 && imgs.every(im => im.width === 400 && im.height === 200),
      imgs.map(im => `${im.width}x${im.height}`).join(','));

    console.log('\n=== 3. 绘制框：横图仍横向，EXIF 竖拍图必须竖向（不再拉扁） ===');
    const places = imagePlacements(pdfBuf);
    check('内容流里找到 2 次图片绘制（/I1 Do /I2 Do）', places.length === 2, JSON.stringify(places));
    if (places.length === 2) {
      const pA = places[0], pB = places[1];
      console.log(`    · 横图 ${pA.label}: ${pA.boxW} x ${pA.boxH}`);
      console.log(`    · 竖拍 ${pB.label}: ${pB.boxW} x ${pB.boxH}`);
      check('横图（400x200 无 EXIF）绘制框保持横向 2:1（400x200）',
        pA.boxW > pA.boxH && Math.abs(pA.boxW - 400) < 1 && Math.abs(pA.boxH - 200) < 1,
        `${pA.boxW}x${pA.boxH}`);
      check('竖拍图（400x200 + EXIF orientation=6）绘制框是竖向（高>宽，1:2）',
        pB.boxH > pB.boxW && Math.abs(pB.boxH / pB.boxW - 2) < 0.05,
        `${pB.boxW}x${pB.boxH} 比例=${(pB.boxH / pB.boxW).toFixed(3)}`);
      check('竖拍图受 maxH=260 限制后是 130x260（旧实现是 400x200 的横框）',
        Math.abs(pB.boxW - 130) < 1 && Math.abs(pB.boxH - 260) < 1,
        `${pB.boxW}x${pB.boxH}`);
      check('竖拍图不会被画成横框（宽>高 = 照片被压扁）', !(pB.boxW > pB.boxH), `${pB.boxW}x${pB.boxH}`);
    }

    console.log('\n=== 4. 进程存活');
    check('服务仍然健康', (await req('GET', '/api/health')).status === 200);
  } catch (e) {
    fail++;
    console.error('测试异常:', e.stack || e.message);
  } finally {
    try { child.kill(); } catch (e) { /* ignore */ }
    await sleep(400);
    try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
    try { fs.closeSync(logFile); } catch (e) { /* ignore */ }
  }
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
  console.log(`（临时数据: ${T}）`);
  process.exit(fail === 0 ? 0 : 1);
})();