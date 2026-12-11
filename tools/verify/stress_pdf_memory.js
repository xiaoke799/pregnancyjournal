/**
 * 相册 PDF 内存峰值压测（2026-12-06）
 *
 * 为什么要压：相册 PDF 用 pdfkit + `bufferPages: true`（所有页驻留内存直到 end），
 * 且**优先嵌入原图**。pdfkit 对 JPEG 是「原始字节直接塞进 PDF」，内存≈文件大小；
 * 但对 **PNG 会解码成像素**，一张 3000×2000 的 PNG ≈ 18MB 常驻。若用户相册里有 N 张 PNG
 * 截图，峰值就是 N×18MB —— NAS 通常是 4~8GB 内存，用户点一下导出就可能把 NAS 拖死。
 *
 * 做法：造 N 张 3000×2000 的纯色 PNG（压缩后极小、解码后 18MB，正好压「解码路径」），
 * 起真后端 → 调 /export/album-pdf → 每 150ms 采样进程 RSS（tasklist / /proc）→ 输出峰值。
 *
 * 用法：node tools/verify/stress_pdf_memory.js [张数...] [--weekly|--checkup|--ckweekly|--keepsake]（默认 10 30 60）
 *       --ckweekly 把检查单按 15 个内置排期孕周散开，量「逐册生成 + 流式 ZIP」的峰值。
 * 说明：这是**测量脚本**，不设通过/失败阈值 —— 结论看输出表。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(ROOT, 'tools/verify/tcp_shim.js');

const IMG_W = 3000;
const IMG_H = 2000;
const SIZES = process.argv.slice(2).map(Number).filter((n) => n > 0);
const RUN_SIZES = SIZES.length ? SIZES
  : (process.argv.includes('--checkup') || process.argv.includes('--ckweekly') ? [5, 10, 20] : [10, 30, 60]);
const MODE = process.argv.includes('--checkup') ? 'checkup'
  : (process.argv.includes('--ckweekly') ? 'ckweekly'
    : (process.argv.includes('--keepsake') ? 'keepsake'
      : (process.argv.includes('--weekly') ? 'weekly' : 'album')));
const { PDFDocument: PdfLib, StandardFonts } = require(path.join(SERVER_DIR, 'node_modules/pdf-lib'));

/** 生成一张纯色 RGB PNG（压缩比高、解码成本真实） */
function makePng(filePath, w, h, rgb) {
  const rowBytes = w * 3 + 1;
  const raw = Buffer.alloc(rowBytes * h);
  for (let y = 0; y < h; y++) {
    const base = y * rowBytes;
    raw[base] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const o = base + 1 + x * 3;
      raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2];
    }
  }
  const idat = zlib.deflateSync(raw, { level: 1 });
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8bit RGB
  fs.writeFileSync(filePath, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]));
}

let _crcTable = null;
function crc32(buf) {
  if (!_crcTable) {
    _crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      _crcTable[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = _crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return c ^ -1;
}

function rssKB(pid) {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      const m = out.match(/"([\d,]+) K"/);
      return m ? Number(m[1].replace(/,/g, '')) : null;
    }
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = status.match(/VmRSS:\s+(\d+) kB/);
    return m ? Number(m[1]) : null;
  } catch { return null; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (kb) => (kb == null ? '?' : (kb / 1024).toFixed(0) + ' MB');

function get(port, p, timeout = 600000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout }, (res) => {
      let bytes = 0; let head = '';
      res.on('data', (c) => { bytes += c.length; if (head.length < 400) head += c.toString('utf8', 0, Math.min(c.length, 400)); });
      res.on('end', () => {
        const m = head.match(/"code"\s*:\s*(\d+)/);
        resolve({ status: res.statusCode, bytes, ms: Date.now() - t0, code: m ? Number(m[1]) : null, err: null });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, bytes: 0, ms: Date.now() - t0, err: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 0, bytes: 0, ms: Date.now() - t0, err: e.code }));
  });
}

async function runOne(n) {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), `pj-pdfstress-${n}-`));
  const photosDir = path.join(T, 'photos');
  fs.mkdirSync(photosDir, { recursive: true });

  const env = {
    ...process.env,
    APP_MODE: 'dev',
    STORAGE_DIR: T,
    DATA_DIR: T,
    DATABASE_PATH: path.join(T, 'pj.db'),
    PHOTOS_DIR: photosDir,
    MEDIA_DIR: path.join(T, 'media'),
    BACKUPS_DIR: path.join(T, 'backups'),
    LOG_DIR: path.join(T, 'logs'),
    FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
    PJ_TCP_PORT: '0',
  };

  // 1) 造图并准备数据库（同进程用 db 模块写入，再交给子进程只读）
  const files = [];
  // 两种夹具：默认生成 PNG（测解码路径）；设 PJ_STRESS_TEMPLATE_JPG 时复制真实大 JPEG
  // （每份不同文件名，避免 pdfkit 按内容去重，测「N 份原图字节都驻留」的最坏情况）。
  const tmpl = process.env.PJ_STRESS_TEMPLATE_JPG;
  if (tmpl && fs.existsSync(tmpl)) {
    for (let i = 0; i < n; i++) {
      const f = path.join(photosDir, `p${i}.jpg`);
      fs.copyFileSync(tmpl, f);
      files.push(f);
    }
  } else {
    for (let i = 0; i < n; i++) {
      const f = path.join(photosDir, `p${i}.png`);
      makePng(f, IMG_W, IMG_H, [200, (i * 7) % 200, 180]);
      files.push(f);
    }
  }

  const pid = 'p-stress';
  // checkup 模式：把每张图包成一份 PDF（模拟用户上传的检查报告原件）
  const pdfCount = (MODE === 'checkup' || MODE === 'ckweekly') ? n : (MODE === 'keepsake' ? Math.ceil(n / 2) : 0);
  if (pdfCount > 0) {
    for (let i = 0; i < pdfCount; i++) {
      const pdfDoc = await PdfLib.create();
      const imgBytes = fs.readFileSync(files[i]);
      const jpg = await pdfDoc.embedJpg(imgBytes);
      const page = pdfDoc.addPage([595, 842]);
      const dims = jpg.scaleToFit(515, 742);
      page.drawImage(jpg, { x: 40, y: 50, width: dims.width, height: dims.height });
      const pdfPath = files[i].replace(/\.(jpg|png)$/, '.pdf');
      fs.writeFileSync(pdfPath, await pdfDoc.save());
      files[i] = pdfPath;
    }
  }

  for (const k of ['db', 'config']) delete require.cache[require.resolve(path.join(SERVER_DIR, `${k}.js`))];
  Object.assign(process.env, env);
  const db = require(path.join(SERVER_DIR, 'db.js'));
  await db.initDb();
  await db.run("INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?, '2026-01-01', '2026-10-08')", [pid]);
  if (MODE === 'checkup' || MODE === 'ckweekly') {
    for (let i = 0; i < n; i++) {
      const cid = `ck${i}`;   // prenatal_checkup.id 必须唯一，不能拿循环的排期 id 当主键
      // 普通检查单压测：checkup_id 用自定义 id ⇒ 推不出孕周（全进一册）；
      // --ckweekly 用内置排期 id，把 N 份散到 6/11/15/…/42 共 15 个孕周里，才会真的产生多册。
      const reportCid = MODE === 'ckweekly' ? `cs_${String(1 + (i % 15)).padStart(3, '0')}` : cid;
      await db.run(
        "INSERT INTO prenatal_checkup (id, pregnancy_id, checkup_date, checkup_type, is_completed) VALUES (?,?,?,?,1)",
        [cid, pid, `2026-0${1 + (i % 9)}-1${i % 10}`, 'standard']
      );
      await db.run(
        "INSERT INTO checkup_report (id, checkup_id, filename, file_path, file_type, file_size, report_category) VALUES (?,?,?,?,?,?,?)",
        [`r${i}`, reportCid, `report${i}.pdf`, files[i], 'pdf', fs.statSync(files[i]).size, '超声']
      );
    }
  } else if (MODE === 'keepsake') {
    for (let i = 0; i < n; i++) {
      const cid = `ck${i}`;
      await db.run(
        "INSERT INTO prenatal_checkup (id, pregnancy_id, checkup_date, checkup_type, is_completed) VALUES (?,?,?,?,1)",
        [cid, pid, `2026-0${1 + (i % 9)}-1${i % 10}`, 'standard']
      );
      if (i < pdfCount) {
        await db.run(
          "INSERT INTO checkup_report (id, checkup_id, filename, file_path, file_type, file_size, report_category) VALUES (?,?,?,?,?,?,?)",
          [`r${i}`, cid, `report${i}.pdf`, files[i], 'pdf', fs.statSync(files[i]).size, '超声']
        );
      } else {
        await db.run(
          "INSERT INTO checkup_photo (id, checkup_id, file_path, created_at) VALUES (?,?,?,?)",
          [`cph${i}`, cid, files[i], '2026-01-01 00:00:00']
        );
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      await db.run(
        'INSERT INTO pregnancy_photo (id, pregnancy_id, file_path, thumbnail_path, photo_type, gestational_week, media_type, created_at) VALUES (?,?,?,?,?,?,?,?)',
        [`ph${i}`, pid, files[i], null, 'milestone', Math.min(1 + Math.floor(i / 3), 40), 'image', '2026-01-01 00:00:00']
      );
    }
  }
  db.saveDb();

  // 2) 起服务
  const port = 19700 + (n % 50);
  const child = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: { ...env, PJ_TCP_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let health = false;
  for (let i = 0; i < 60; i++) {
    const r = await get(port, '/api/health', 1500);
    if (r.status === 200) { health = true; break; }
    await sleep(400);
  }
  if (!health) { try { child.kill('SIGKILL'); } catch (_) {} throw new Error('服务启动失败'); }

  const baseline = rssKB(child.pid);
  let peak = baseline;
  const timer = setInterval(() => { const v = rssKB(child.pid); if (v && v > peak) peak = v; }, 150);

  // 3) 调相册 PDF
  const url = MODE === 'checkup' ? `/api/v1/export/checkup-reports-pdf`
    : (MODE === 'ckweekly' ? `/api/v1/export/checkup-weekly-zip`
      : (MODE === 'keepsake' ? `/api/v1/export/checkup-keepsake-pdf`
        : (MODE === 'weekly' ? `/api/v1/export/album-weekly-zip?pregnancy_id=${pid}`
          : `/api/v1/export/album-pdf?pregnancy_id=${pid}`)));
  const res = await get(port, url);
  await sleep(300);
  clearInterval(timer);
  try { child.kill('SIGKILL'); } catch (_) {}

  const photoBytes = files.reduce((a, f) => a + fs.statSync(f).size, 0);
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (_) {}
  return { n, baseline, peak, ...res, photoBytes };
}

(async () => {
  const modeName = {
    checkup: '检查单合集（pdf-lib copyPages，整本）',
    ckweekly: '检查单按孕周分册（逐本生成 + 流式 ZIP）',
    keepsake: '孕期纪念册（照片 + PDF 混合）',
    weekly: '相册按孕周分册（逐本生成 + 流式 ZIP）',
    album: '相册（pdfkit）',
  }[MODE];
  const tmpl = process.env.PJ_STRESS_TEMPLATE_JPG;
  const fixture = tmpl ? `真实 JPEG 模板 ${path.basename(tmpl)}` : `${IMG_W}×${IMG_H} PNG（解码后≈${((IMG_W * IMG_H * 3) / 1024 / 1024).toFixed(1)} MB/张）`;
  console.log(`模式：${modeName}\n压测参数：${fixture}，规模 ${RUN_SIZES.join(' / ')}`);
  console.log('张数  磁盘原图   基线 RSS   峰值 RSS   增量      耗时      响应     结果');
  const rows = [];
  for (const n of RUN_SIZES) {
    const r = await runOne(n);
    const inc = r.peak != null && r.baseline != null ? r.peak - r.baseline : null;
    rows.push(r);
    console.log(
      String(r.n).padStart(4),
      mb(r.photoBytes / 1024).padStart(9),
      mb(r.baseline).padStart(9),
      mb(r.peak).padStart(9),
      mb(inc).padStart(9),
      (r.ms + 'ms').padStart(9),
      ((r.bytes / 1024 / 1024).toFixed(1) + 'MB').padStart(8),
      r.err ? ('ERR ' + r.err) : (r.code == null ? String(r.status) : ('code ' + r.code))
    );
  }
  console.log('\n结论要点：峰值增量应≈ 张数 × 解码像素；若远大于此，说明页缓冲/图片副本叠加。');
  process.exit(0);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
