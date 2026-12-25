/**
 * 端到端验证：相册 PDF 导出对「pdfkit 嵌不进去的格式」回退用缩略图
 *
 * 跑法：node e2e_album_pdf.js
 *
 * 场景（真实痛点）：pdfkit 0.19 只认 JPEG / PNG 的魔数，WebP / GIF / BMP / AVIF 一律抛
 * `Unknown image format`，导出件里就留一个「无法加载」的占位框。
 * 现在改成：原图嵌不进 → 退回用我们的 JPEG 缩略图（缩略图一定是 JPEG）。
 *
 * 判据：PDF 字节里 `/Subtype /Image` 的次数
 *   - 有缩略图的那张 → 应该嵌进去（计数 +1）
 *   - 只有 WebP、没缩略图的那张 → 占位框是矢量矩形，不产生 /Subtype /Image
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38475);
const T = path.join(os.tmpdir(), 'pj-album-pdf-e2e');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}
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

// ---------- 阶段 1：离线建库（独立的 node 进程，避免与服务端抢 sql.js 实例） ----------
async function setup() {
  fs.rmSync(T, { recursive: true, force: true });
  const albumDir = path.join(T, 'photos', 'album', '2026', '09');
  fs.mkdirSync(albumDir, { recursive: true });

  const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
  const W = 640, H = 480;
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 120; rgba[i + 1] = 60; rgba[i + 2] = 180; rgba[i + 3] = 255; }
  const thumbJpg = path.join(albumDir, 'withthumb_thumb.jpg');
  fs.writeFileSync(thumbJpg, jpegLib.encode({ data: rgba, width: W, height: H }, 80).data);

  const fakeWebp1 = path.join(albumDir, 'withthumb.webp');
  const fakeWebp2 = path.join(albumDir, 'nothumb.webp');
  fs.writeFileSync(fakeWebp1, Buffer.from('RIFF____WEBPVP8 ______not-a-real-webp______'));
  fs.writeFileSync(fakeWebp2, Buffer.from('RIFF____WEBPVP8 ______not-a-real-webp______'));

  Object.assign(process.env, ENV);
  const db = require(path.join(NODE_DIR, 'db'));
  await db.initDb();
  const pregId = db.generateId();
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date, is_active, created_at, updated_at) VALUES (?, '2026-03-15', '2026-12-20', 1, datetime('now'), datetime('now'))", [pregId]);
  const p1 = db.generateId();
  db.run("INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, thumbnail_path, media_type, gestational_week, note, created_at, updated_at) VALUES (?, ?, 'belly', ?, ?, 'photo', 20, '有缩略图', datetime('now'), datetime('now'))", [p1, pregId, fakeWebp1, thumbJpg]);
  const p2 = db.generateId();
  db.run("INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, thumbnail_path, media_type, gestational_week, note, created_at, updated_at) VALUES (?, ?, 'belly', ?, ?, 'photo', 21, '无缩略图', datetime('now'), datetime('now'))", [p2, pregId, fakeWebp2, fakeWebp2]);
  // 一段视频：不能当封面（导出 SQL 本来就排掉视频，允许设封面等于让用户设个永不生效的封面）
  const p3 = db.generateId();
  db.run("INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, thumbnail_path, media_type, gestational_week, note, created_at, updated_at) VALUES (?, ?, 'belly', ?, ?, 'video', 21, '视频', datetime('now'), datetime('now'))", [p3, pregId, fakeWebp1, thumbJpg]);
  db.saveDb();

  // ---- 把库「降级」成没有 is_cover 的老库 ----
  // 真实场景：用户升级到这一版，库里还没有 is_cover 列，全靠 migrateDb 补。
  // 补不上 = PUT /photos 直接 SQL 报错，整个相册（含上传后编辑）全线崩，比导出没封面严重得多。
  // 用独立 sql.js 实例改文件，避免和上面 db 模块的内存实例纠缠。
  const initSqlJs = require(path.join(NODE_DIR, 'node_modules/sql.js'));
  const SQL = await initSqlJs({ locateFile: (f) => path.join(NODE_DIR, 'node_modules/sql.js/dist', f) });
  const raw = new SQL.Database(fs.readFileSync(path.join(T, 'pj.db')));
  let dropped = 'no';
  try {
    raw.run('ALTER TABLE pregnancy_photo DROP COLUMN is_cover');
    const cols = raw.exec('PRAGMA table_info(pregnancy_photo)')[0].values.map((v) => v[1]);
    dropped = cols.includes('is_cover') ? 'no' : 'yes';
  } catch (e) {
    console.error('（DROP COLUMN 不被支持，本轮退化为“列本来就在”）', e.message);
  }
  fs.writeFileSync(path.join(T, 'pj.db'), Buffer.from(raw.export()));
  raw.close();
  fs.writeFileSync(path.join(T, 'dropped.txt'), dropped);

  fs.writeFileSync(path.join(T, 'ids.txt'), [pregId, p1, p2, p3].join('\n'));
  console.log('建库完成，孕期 id =', pregId);
}

function req(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {};
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* 非 JSON（PDF 等） */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

// ---------- 阶段 2：起真服务，导 PDF ----------
async function run() {
  const [pregId, p1, p2, p3] = fs.readFileSync(path.join(T, 'ids.txt'), 'utf8').trim().split('\n');
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env: ENV, stdio: ['ignore', logFile, logFile] });
  let watchdog = null;
  try {
    // 看门狗：这套正常情况下 3~5 秒跑完。真回退成「没有写队列」时，两个并发 PUT
    // 会把 sql.js 的写路径互相卡住 —— 现象是**请求一直挂着**，不是干脆报错。
    // 挂住的套件会让整个闸门停在这一套上，所以宁可 90 秒主动判红。
    watchdog = setTimeout(() => {
      console.error('\n✗ 套件超时 90 秒：请求挂住了（写队列 / 文件锁失效？）');
      try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
      process.exit(1); // pj-harness-ok 挂死时 finally 走不到，必须硬退出并留非零码
    }, 90000);
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('GET', '/api/health')).status === 200; } catch (e) { /* wait */ }
      if (!ready) await sleep(300);
    }
    if (!ready) { console.error('服务未启动'); process.exitCode = 1; return; }
    console.log('服务已启动\n');

    // 老库升级：启动时 migrateDb 必须把 is_cover 补上并把存量行填 0
    const dropped = fs.readFileSync(path.join(T, 'dropped.txt'), 'utf8').trim();
    if (dropped === 'yes') {
      const all = await req('GET', `/api/v1/photos?pregnancy_id=${pregId}`);
      const rows = (all.json && all.json.data) || [];
      check('老库升级后 is_cover 列被补上（否则 PUT 会 SQL 报错）',
        rows.length === 3 && rows.every((r) => 'is_cover' in r), `${rows.length} 行`);
      check('补出来的存量行值为 0（不是 null）', rows.every((r) => Number(r.is_cover) === 0),
        rows.map((r) => String(r.is_cover)).join(','));
    } else {
      console.log('  （跳过老库升级检查：本轮没把列降级下来）');
    }

    const pdf = await req('GET', `/api/v1/export/album-pdf?pregnancy_id=${pregId}`);
    check('相册 PDF 导出返回 200', pdf.status === 200, String(pdf.status));
    check('返回的是 PDF', pdf.buf.slice(0, 5).toString('latin1') === '%PDF-', pdf.buf.slice(0, 8).toString('latin1'));
    const imgCount = (pdf.buf.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
    check('有缩略图的那张被嵌进了 PDF', imgCount >= 1, `/Subtype /Image 出现 ${imgCount} 次`);
    check('没有缩略图的那张不产生图片（仍为占位框）', imgCount === 1, `期望恰好 1 张，实际 ${imgCount} 张`);
    // 页数回归（2026-12-25 真机发现）：照片页右下角「1 / N」角标与底部页脚都画在页边距内，
    // 之前触发 pdfkit 自动 addPage，2 张照片（视频不计）的相册从 4 页胀成 10 页且夹杂空白页。
    const { PDFDocument } = require(path.join(NODE_DIR, 'node_modules/pdf-lib'));
    const pdfDoc = await PDFDocument.load(pdf.buf);
    check('相册 PDF 页数正确（封面 + 2 张照片 + 尾页 = 4 页）',
      pdfDoc.getPageCount() === 4, `实际 ${pdfDoc.getPageCount()} 页`);
    check('进程存活', (await req('GET', '/api/health')).status === 200);
    const logText = fs.readFileSync(path.join(T, 'server.log'), 'utf8');
    check('日志记录了回退（尝试下一个候选）', logText.includes('嵌入失败') || logText.includes('尝试下一个候选'), '（未命中也不影响结论）');

    // 未设封面时封面块必须整块跳过（输出与老版本同构：老设备上导出的 PDF 不该悄悄多一页图）
    check('没设封面时封面块没跑', !logText.includes('封面嵌入失败'));

    // ---------- 纪念相册封面（2026-12-11） ----------
    // 界面上的「设为封面」只发一个字段，真正保证「同一孕期只有一张」的是这条接口；
    // 封面照片还会被画到 PDF 的封面页上。这两件事一旦回归，界面看不出异常，只能在 PDF 里发现。
    const put = (id, value) => req('PUT', `/api/v1/photos/${id}`, { is_cover: value });
    const covers = async () => {
      const r0 = await req('GET', `/api/v1/photos?pregnancy_id=${pregId}`);
      const rows = (r0.json && r0.json.data) || [];
      return rows.filter((p) => Number(p.is_cover) === 1).map((p) => p.id);
    };

    let res = await put(p1, 1);
    check('PUT is_cover=1 返回成功', res.status === 200 && res.json && res.json.code === 0, JSON.stringify(res.json && res.json.message));
    check('第一张成了封面', (await covers()).join() === p1);

    await put(p2, 1);
    check('设第二张后第一张被自动取消（同一孕期只有一张封面）', (await covers()).join() === p2);

    res = await req('GET', `/api/v1/export/album-pdf?pregnancy_id=${pregId}`);
    check('有封面（且封面图嵌不进）时导出仍 200', res.status === 200 && res.buf.slice(0, 5).toString('latin1') === '%PDF-', String(res.status));
    // 这条是「封面真的被画进 PDF」的唯一可观察证据：仅封面块会打这行日志
    check('封面照片确实被送进了 PDF 渲染', fs.readFileSync(path.join(T, 'server.log'), 'utf8').includes('封面嵌入失败'));

    res = await put(p2, 'yes');
    check('is_cover 非法值被拒（不静默改成 0）', !!res.json && res.json.code === 1001, JSON.stringify(res.json));
    check('被拒后封面没被动', (await covers()).join() === p2);

    res = await put(p3, 1);
    check('视频不能设为封面', !!res.json && res.json.code === 1001 && /视频/.test(res.json.message || ''), JSON.stringify(res.json));

    // 同一次 PUT 里既改标签又改封面：两条 UPDATE 共用 sets/params 数组，
    // 顺序串了就会「标签写进了 is_cover」这类脏数据，读回来才发现
    res = await req('PUT', `/api/v1/photos/${p1}`, { is_cover: 1, tags: '孕肚,B超' });
    const row1 = (res.json && res.json.data) || {};
    check('同一次 PUT 里 tags 与 is_cover 都生效（参数没串位）',
      Number(row1.is_cover) === 1 && String(row1.tags || '').includes('B超'), JSON.stringify({ cover: row1.is_cover, tags: row1.tags }));

    await put(p1, 0);
    check('取消封面有效', (await covers()).length === 0);
    res = await req('GET', `/api/v1/export/album-pdf?pregnancy_id=${pregId}`);
    check('取消封面后仍能导出', res.status === 200 && res.buf.slice(0, 5).toString('latin1') === '%PDF-', String(res.status));

    // 并发：两个「设为封面」同时打进来。互斥是「清掉同孕期其它 → 写自己」的读-改-写，
    // 两句 SQL 之间会切走事件循环；没有写队列时可能两个都先清后写，留下 2 张，
    // 也可能互相把对方清掉，一张不剩。正确终态只有一个：恰好 1 张。
    // ⚠️ 带 8 秒超时：真退化成无队列时这里会**挂住**（不是干脆报错），
    //    挂住的套件比红的更糟 —— 会让整个闸门卡在一个套件上。
    const putWithTimeout = (id) => Promise.race([
      put(id, 1),
      new Promise((r) => setTimeout(() => r({ timeout: true }), 8000)),
    ]);
    for (let round = 1; round <= 3; round += 1) {
      const two = await Promise.all([putWithTimeout(p1), putWithTimeout(p2)]);
      const timedOut = two.some((x) => x && x.timeout);
      const left = await Promise.race([
        covers(),
        new Promise((r) => setTimeout(() => r(null), 8000)),
      ]);
      check(`并发设封面第 ${round} 轮：终态恰好 1 张`, !timedOut && !!left && left.length === 1,
        timedOut ? '请求超时（写队列没生效）' : (left ? (left.join() || '（0 张）') : '读回超时'));
    }
  } finally {
    clearTimeout(watchdog);
    child.kill();
    await sleep(400);
    try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
  }
}

(async () => {
  if (process.argv[2] === 'setup') {
    await setup();
    process.exit(0);
  }
  fs.rmSync(T, { recursive: true, force: true });
  const st = spawn(process.execPath, [__filename, 'setup'], { stdio: 'inherit' });
  await new Promise((r) => st.on('exit', r));
  await run();
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
  console.log(`（临时数据: ${T}）`);
  process.exit(fail === 0 ? 0 : 1);
})();
