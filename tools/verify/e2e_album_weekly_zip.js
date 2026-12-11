/**
 * 端到端：相册「按孕周分册」导出（周册 + 每 4 孕周一组，流式 ZIP）
 *
 * 【守什么】
 *   1. 分组口径：一个 gestational_week 一本册，每 4 孕周一个文件夹（不是日历月）；
 *      空 / 0 / 非数 / 超范围的孕周统一归「未标注孕周」，不许进文件名。
 *   2. 文件名补零：第 08 周.pdf 而不是第 8 周.pdf（否则解压后排序错乱）。
 *   3. check=1 只 stat 不生成；真导出返回可解析的 ZIP，每册确实是独立 PDF。
 *   4. 服务端只归档不合并：ZIP 里没有「整本」或「月册」这种合成产物。
 *
 * 用法：node tools/verify/e2e_album_weekly_zip.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');

const ENV_ONLY = require('./_env');
const ROOT = ENV_ONLY.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(ENV_ONLY.VERIFY_DIR, 'tcp_shim.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38476);
const T = path.join(os.tmpdir(), 'pj-album-weekly-e2e');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ENV = {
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
  LOG_LEVEL: 'WARN',
  STATIC_DIR: path.join(ROOT, 'app/ui'),
};

/** 极简 ZIP central-directory 读取器（只读、零依赖），返回 { 条目名: 内容 Buffer }。 */
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('不是 ZIP：找不到 EOCD');
  let off = buf.readUInt32LE(eocd + 16);
  const total = buf.readUInt16LE(eocd + 10);
  const out = {};
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('central directory 损坏');
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const elen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nlen).toString('utf8');
    const ln = buf.readUInt16LE(lho + 26), le = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + ln + le;
    const raw = buf.slice(start, start + csize);
    out[name] = method === 0 ? raw : zlib.inflateRawSync(raw);
    off += 46 + nlen + elen + clen;
  }
  return out;
}

// ---------- 阶段 1：离线建库 ----------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  const albumDir = path.join(T, 'photos', 'album');
  fs.mkdirSync(albumDir, { recursive: true });

  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
  const W = 64, H = 48;
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 90; rgba[i + 1] = 160; rgba[i + 2] = 210; rgba[i + 3] = 255; }
  const jpg = jpegLib.encode({ data: rgba, width: W, height: H }, 70).data;

  Object.assign(process.env, ENV);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const pregId = db.generateId();
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date, is_active, created_at, updated_at) VALUES (?, '2026-01-01', '2026-10-08', 1, datetime('now'), datetime('now'))", [pregId]);

  // [孕周, 张数] —— 覆盖同组相邻周、跨组、无效孕周四种边界
  const spec = [[8, 2], [9, 1], [20, 1], [null, 1], [0, 1], [999, 1]];
  let n = 0;
  for (const [week, count] of spec) {
    for (let k = 0; k < count; k++) {
      const f = path.join(albumDir, `p-${++n}.jpg`);
      fs.writeFileSync(f, jpg);
      db.run(`INSERT INTO pregnancy_photo
        (id, pregnancy_id, photo_type, file_path, thumbnail_path, media_type, gestational_week, note, created_at, updated_at)
        VALUES (?, ?, 'belly', ?, ?, 'photo', ?, ?, datetime('now'), datetime('now'))`,
        [db.generateId(), pregId, f, f, week, `第 ${week} 周`]);
    }
  }
  db.saveDb();
  fs.writeFileSync(path.join(T, 'preg_id.txt'), pregId);
  console.log('建库完成：', n, '张照片');
}

function req(urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });
}

/** 静态契约：守住「峰值锚在单册」的实现形态，防止以后改回整本生成 / 攒 Buffer 数组。 */
function staticChecks() {
  const src = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf8');
  console.log('— 静态契约 —');
  check('周册渲染支持 outStream 流式输出', /const outStream = opts\.outStream \|\| null/.test(src));
  check('用标准流管线处理背压（不是手写 pause/resume）', /doc\.pipe\(outStream\)/.test(src));
  check('周册写临时文件而不是攒整本 Buffer', /const ws = fs\.createWriteStream\(tmpFile\)/.test(src) && /outStream: ws/.test(src));
  check('ZIP 条目 store（PDF 内已是 JPEG，不再白烧 CPU）', /archive\.file\(tmpFile, \{ name, store: true \}\)/.test(src));
  check('ZIP 流式 pipe 到响应', /archive\.pipe\(res\)/.test(src));
  check('独立临时目录 + 响应结束清理', /fs\.mkdtempSync\(path\.join\(os\.tmpdir\(\), 'pj-album-weekly-'\)\)/.test(src) && /res\.on\('close', cleanup\)/.test(src));
  check('每 4 孕周一组', /const WEEKS_PER_GROUP = 4;/.test(src));
  check('文件名补零', /const _p2 = \(n\) => String\(n\)\.padStart\(2, '0'\)/.test(src));
  check('孕周有限性与范围校验', /Number\.isFinite\(w\) && w >= 1 && w <= WEEK_MAX/.test(src));
  check('按册判 400MB 并自适应拆册', /_splitAlbumByBytes/.test(src) && /bytes \+ sz > SRC_BYTES_LIMIT/.test(src));
  check('check=1 预检不生成文件', /req\.query\.check === '1'/.test(src));
  // 新路由段里不许出现 pdf-lib 合并（服务端只归档，不合成月册）
  const from = src.indexOf("router.get('/export/album-weekly-zip'");
  const to = src.indexOf('\nrouter.', from + 10);
  const seg = src.slice(from, to > 0 ? to : src.length);   // 只取本路由，别把后面的检查单路由算进来
  check('服务端只归档不合并 PDF', !/PdfLibDocument/.test(seg));

  // ---- 前端入口：设置页没接上，用户根本点不到这个 ZIP ----
  const settingSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/views/SettingsView.vue'), 'utf8');
  const uiAudit = (s) => {
    const codes = [];
    if (!/handleExportAlbumWeekly\(\)/.test(s)) codes.push('no-handler');
    if (!/@click="handleExportAlbumWeekly"/.test(s)) codes.push('no-button');
    if (!/const exportingAlbumWeekly = ref\(false\)/.test(s)) codes.push('no-loading-state');
    if (!/endpoint: '\/export\/album-weekly-zip'/.test(s)) codes.push('no-endpoint');
    if (!/params: \{ pregnancy_id: pregnancyStore\.currentPregnancy\.id \}/.test(s)) codes.push('no-pregnancy-id');
    return codes;
  };
  const uiCodes = uiAudit(settingSrc);
  check('设置页入口静态契约无红（按钮 / 预检 / 孕期 id）', uiCodes.length === 0, uiCodes.join(','));
  const noButton = settingSrc.replace('@click="handleExportAlbumWeekly"', '');
  check('[反例] 摘掉按钮绑定 ⇒ no-button', noButton !== settingSrc && uiAudit(noButton).includes('no-button'));
  const noId = settingSrc.replace('/export/album-weekly-zip', '/export/album-pdf');
  check('[反例] 指回整本路由 ⇒ no-endpoint', noId !== settingSrc && uiAudit(noId).includes('no-endpoint'));
}

async function run() {
  staticChecks();
  const pregId = fs.readFileSync(path.join(T, 'preg_id.txt'), 'utf8').trim();
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env: ENV, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('/api/health')).status === 200; } catch (e) { /* wait */ }
      if (!ready) await sleep(300);
    }
    if (!ready) { console.error('服务未启动'); process.exitCode = 1; return; }
    console.log('服务已启动\n');

    const base = `/api/v1/export/album-weekly-zip?pregnancy_id=${pregId}`;
    console.log('— check=1 预检 —');
    const pre = await req(base + '&check=1');
    let d = null;
    try { d = JSON.parse(pre.buf.toString('utf8')); } catch (e) { /* below */ }
    check('预检返回 200 + code 0', pre.status === 200 && d && d.code === 0, String(pre.status));
    check('预检不生成 ZIP（返回 JSON）', /json/i.test(String(pre.headers['content-type'] || '')));
    check('照片总数 7', d && d.data.count === 7, d && String(d.data.count));
    check('4 个孕周分类（8/9/20/未标注）', d && d.data.weeks.length === 4, d && String(d.data.weeks.length));
    const w8 = d && d.data.weeks.find((w) => w.week === 8);
    const w20 = d && d.data.weeks.find((w) => w.week === 20);
    const wNull = d && d.data.weeks.find((w) => w.week === null);
    check('第 8 周归入「第 05–08 周」', !!w8 && w8.group === '第 05–08 周', w8 && w8.group);
    check('第 20 周归入「第 17–20 周」', !!w20 && w20.group === '第 17–20 周', w20 && w20.group);
    check('无效孕周（空/0/999）合并到未标注组', !!wNull && wNull.photos === 3 && wNull.group === '未标注孕周',
      wNull && JSON.stringify(wNull));
    check('预检回报册数与单册峰值估算', d && d.data.total_files === 4 && d.data.weeks.every((w) => typeof w.est_peak_mb === 'number'),
      d && String(d.data.total_files));
    check('分组数为 4（第 05–08 / 09–12 / 17–20 / 未标注）', d && d.data.groups.length === 4,
      d && JSON.stringify(d.data.groups.map((g) => g.name)));

    console.log('— 真导出 —');
    const zip = await req(base);
    check('导出返回 200', zip.status === 200, String(zip.status));
    check('Content-Type 是 zip', /zip/i.test(String(zip.headers['content-type'] || '')));
    let entries = {};
    try { entries = readZip(zip.buf); } catch (e) { check('ZIP 可解析', false, e.message); }
    const names = Object.keys(entries);
    check('ZIP 有 EOCD 且条目可解析', names.length > 0, names.join(' | '));
    const expect = [
      '第 05–08 周/第 08 周.pdf',
      '第 09–12 周/第 09 周.pdf',
      '第 17–20 周/第 20 周.pdf',
      '未标注孕周/未标注孕周.pdf',
      '清单.txt',
    ];
    for (const n of expect) check(`包含 ${n}`, names.includes(n), names.join(' | '));
    check('册数恰好 4（+清单共 5 项）', names.length === 5, String(names.length));
    const pdfs = names.filter((n) => n.endsWith('.pdf'));
    check('每册都是独立 PDF（%PDF- 开头）', pdfs.length === 4 && pdfs.every((n) => entries[n].slice(0, 5).toString('latin1') === '%PDF-'),
      pdfs.map((n) => entries[n].slice(0, 5).toString('latin1')).join(','));
    const sizes = pdfs.map((n) => entries[n].length);
    check('没有把整本合成一个巨大 PDF（各册体积同量级）',
      Math.max(...sizes) < Math.min(...sizes) * 6, sizes.join(','));
    check('清单说明「每 4 孕周一组、不是日历月、不合并」',
      /每 4 孕周一组/.test(entries['清单.txt'].toString('utf8')) &&
      /不是日历月/.test(entries['清单.txt'].toString('utf8')));
    check('进程仍存活', (await req('/api/health')).status === 200);
  } finally {
    child.kill();
    await sleep(400);
    try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
  }
}

(async () => {
  if (process.argv[2] === 'setup') { await setup(); process.exit(0); }
  fs.rmSync(T, { recursive: true, force: true });
  const st = spawn(process.execPath, [__filename, 'setup'], { env: ENV, stdio: 'inherit' });
  await new Promise((r) => st.on('exit', r));
  await run();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
