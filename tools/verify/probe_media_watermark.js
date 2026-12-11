#!/usr/bin/env node
/**
 * 媒体解码「内存水位」探针 —— 用户反馈「运行久了内存 300M+」的长期判据。
 *
 * 【这条探针在守什么】
 *   12MP 手机原图（4032×3024）用 jpeg-js 全尺寸解码，一次要吃 ~200MB 临时内存；
 *   HEIC（libheif WASM）只会更多。**在主进程里解**的话，这笔内存在 Node 里既不全量回收、
 *   也不归还系统：实测起服务 64MB → 传一张 12MP 原图 → RSS 435MB → 收尾仍有 299MB。
 *   于是「用着用着就 300M+」。修法是把解码关进一次性子进程（services/media-exec.js），
 *   子进程退出时内存整块还给系统。
 *
 * 【判据（四段，全绿才算过）】
 *   A 稳态：传完 N 张 12MP 原图并静置后，主进程 RSS ≤ --limit（默认 220MB）
 *   B 回落：静置后的主进程 RSS ≤ 基线 + 60MB（证明不是「涨上去就下不来」）
 *   C 隔离：子进程峰值 ≥ 80MB（Linux 可采）而主进程没跟着涨 —— 内存确实花在子进程里。
 *             非 Linux 采不到子进程 RSS，这条记 SKIP，不假绿也不假红。
 *   D 长跑：--minutes=N 时按 --interval 采样，判「后 1/3 均值 − 前 1/3 均值 ≤ 30MB」，
 *             拒绝「缓慢爬升」这种单次看不出来、跑一夜才发现的形态。
 *
 * 【跑法】
 *   本机 / 设备同一套命令（设备上把 node 指到应用自带的那个）：
 *     node tools/verify/probe_media_watermark.js                 # 快速版（3 张 12MP + 400 次请求）
 *     node tools/verify/probe_media_watermark.js --photos=8       # 多传几张
 *     node tools/verify/probe_media_watermark.js --minutes=120 --interval=60 --csv=/tmp/pj-mem.csv
 *
 * 【真机长跑（这才是「长期验证」的形态）】
 *   1) SSH 到 NAS，进应用目录：cd /vol1/@appdata/pregnancyjournal/...（见 DEPLOY_NOTES）
 *   2) 先用快速版确认当天这版是绿的；
 *   3) 再跑 --minutes=1440 --interval=300 --upload-every=3 挂一夜（每 15 分钟补一张 12MP 原图，
 *      模拟真实使用），CSV 留在设备上；
 *   4) 第二天看 CSV 的 rss 列：**基线不抬、峰值只在单点、结尾不高于开头** 才算通过。
 *   探针自己会起一个隔离实例（临时 STORAGE_DIR + 自己的端口），不碰正在跑的那个应用。
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');

// 端口探测：默认端口被占时自动往后找一个空闲的（理由见 main 里那段注释）。
function portBusy(p) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: p });
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('error', () => { s.destroy(); resolve(false); });
    setTimeout(() => { s.destroy(); resolve(false); }, 800);
  });
}
async function findFreePort(from, to) {
  for (let p = from; p <= to; p++) if (!(await portBusy(p))) return p;
  return 0;
}

const ENV = require('./_env');
const NODE_DIR = ENV.SERVER_DIR;
const SHIM = path.join(ENV.VERIFY_DIR, 'tcp_shim.js');

// ---------- 参数 ----------
function arg(name, def) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
}
const PHOTOS = Math.max(1, Number(arg('photos', 3)));
const MINUTES = Number(arg('minutes', 0));           // >0 进长跑模式
const INTERVAL_S = Math.max(5, Number(arg('interval', 60)));
const UPLOAD_EVERY = Math.max(1, Number(arg('upload-every', 3))); // 长跑里每几个采样点补一张图
const LIMIT_MB = Number(arg('limit', 220));
const RSS_GROWTH_LIMIT = Number(arg('growth', 60));
const CSV = arg('csv', '');
let PORT = Number(process.env.PJ_TCP_PORT || 38477);
// 每次一个**独立的**工作目录：以前固定同名目录，上一轮残留的 pj.db / 去重索引 / 半删的文件
// 会让这一轮莫名其妙地「第 2 张没有缩略图」（2026-12-11 实际踩到一次，DB 里四条记录都好好的）。
// 残留实例另有端口占用检查兜着，目录名加时间戳是最省事的那道隔离。
const T = path.join(os.tmpdir(), `pj-media-watermark-${Date.now()}`);

let pass = 0, fail = 0, skip = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}
function note(name, detail) { skip++; console.log(`  ○ SKIP ${name}${detail ? ' —— ' + detail : ''}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- HTTP ----------
function req(method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* 图片字节流 */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

function multipart(fields, fileField, fileBuf, filename, contentType) {
  const boundary = '----pjmem' + Date.now();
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

/** /api/health 的 memory_detail（dev 模式下免鉴权可见） */
async function health() {
  const r = await req('GET', '/api/health');
  return (r.json && r.json.memory_detail) || null;
}

async function waitReady(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await req('GET', '/api/health');
      if (r.status === 200) return true;
    } catch (e) { /* 还没起来 */ }
    await sleep(250);
  }
  return false;
}

// ---------- 造图 ----------
/** 生成一张 4032×3024（iPhone 主摄）的 JPEG；phase 让每张内容不同（绕开内容去重） */
function make12MP(jpegLib, filePath, phase) {
  const W = 4032, H = 3024;
  const rgba = Buffer.allocUnsafe(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    const px = i >> 2;
    rgba[i] = (px + phase * 37) % 251;
    rgba[i + 1] = ((px >> 5) + phase * 11) % 253;
    rgba[i + 2] = (px % 97) + phase * 3;
    rgba[i + 3] = 255;
  }
  const out = jpegLib.encode({ data: rgba, width: W, height: H }, 86).data;
  fs.writeFileSync(filePath, out);
  return out.length;
}

function csvLine(row) {
  if (!CSV) return;
  if (!fs.existsSync(CSV)) fs.writeFileSync(CSV, 'ts,phase,rss_mb,heap_used_mb,external_mb,peak_child_mb,queue\n');
  fs.appendFileSync(CSV, row + '\n');
}

(async () => {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(T, { recursive: true });

  // 端口占用先判：残留实例会让后续请求全打到旧进程上（旧日志、旧代码）
  {
    const busy = await new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port: PORT });
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => { s.destroy(); resolve(false); });
      setTimeout(() => { s.destroy(); resolve(false); }, 800);
    });
    if (busy) {
      // 显式 PJ_TCP_PORT ⇒ 尊重调用方（要特定端口就别自作主张），占用即 fail-closed。
      if (process.env.PJ_TCP_PORT) {
        console.error(`端口 ${PORT} 已被占用（PJ_TCP_PORT 显式指定，不自动换）。换一个空闲端口重跑。`);
        process.exitCode = 2;   // 起服务前退出：此处没有子进程要收尾
        return;
      }
      // 默认端口被占（同机并行的另一会话 / 上轮残留实例）：自动往后找空闲端口。
      // 为什么不再直接 exit 2：共享工作区里两个人跑同一个探针是常态，固定端口
      // ⇒ 这套件必红 ⇒ 闸门常红，常红等于没有闸门（2026-12-11 巡检抓到）。
      const alt = await findFreePort(PORT + 1, PORT + 20);
      if (!alt) {
        console.error(`端口 ${PORT}～${PORT + 20} 全被占用，放弃。可用 PJ_TCP_PORT=<空闲端口> 指定。`);
        process.exitCode = 2;
        return;
      }
      console.log(`端口 ${PORT} 被占用，自动改用 ${alt}（PJ_TCP_PORT 可强制指定）`);
      PORT = alt;
    }
  }

  const env = {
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
    STATIC_DIR: path.join(ENV.REPO, 'app/ui'),
    PJ_BACKFILL_DELAY_MS: '999999999', // 回填单独测（会把基线搅乱）
  };

  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env, stdio: ['ignore', logFile, logFile] });

  const cleanup = () => {
    try { child.kill('SIGKILL'); } catch (e) { /* 已退出 */ }
    try { fs.closeSync(logFile); } catch (e) { /* ignore */ }
  };

  try {
    if (!(await waitReady())) {
      console.error('服务未能启动，日志尾部：');
      console.error(fs.readFileSync(path.join(T, 'server.log'), 'utf8').slice(-2000));
      process.exitCode = 1;
      return;
    }
    console.log(`服务已启动（端口 ${PORT}），工作目录 ${T}\n`);

    const preg = await req('POST', '/api/v1/pregnancies', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ due_date: '2026-12-20', baby_name: 'mem-probe' }),
    });
    const pregnancyId = preg.json && preg.json.data && preg.json.data.id;
    if (!pregnancyId) {
      console.error('创建孕期失败：', JSON.stringify(preg.json).slice(0, 300));
      process.exitCode = 1;
      return;
    }

    await sleep(1500); // 让启动期的一次性动作（落盘、自动备份）先跑完，基线才干净
    const base = await health();
    if (!base) {
      console.error('/api/health 没有 memory_detail —— 这个版本还没把内存明细暴露出来，探针无法判定');
      process.exitCode = 1;
      return;
    }
    const baseRss = base.rss_mb;
    console.log(`基线：rss=${baseRss}MB heap=${base.heap_used_mb}MB external=${base.external_mb}MB\n`);
    csvLine(`${new Date().toISOString()},baseline,${baseRss},${base.heap_used_mb},${base.external_mb},0,0`);

    // ---------- A/B: 传 12MP 原图 ----------
    const jpegLib = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
    console.log(`[A] 上传 ${PHOTOS} 张 12MP 原图（4032×3024，内容互不相同）`);
    let slowest = 0;
    for (let i = 1; i <= PHOTOS; i++) {
      const file = path.join(T, `big-${i}.jpg`);
      const bytes = make12MP(jpegLib, file, i);
      const mp = multipart({ pregnancy_id: pregnancyId, photo_type: 'belly' }, 'file',
        fs.readFileSync(file), `IMG_${1000 + i}.jpg`, 'image/jpeg');
      const t0 = Date.now();
      const up = await req('POST', '/api/v1/photos', mp);
      const ms = Date.now() - t0;
      slowest = Math.max(slowest, ms);
      const p = up.json && up.json.data;
      const thumbOk = !!(p && p.thumbnail_path && /_thumb\.jpg$/i.test(p.thumbnail_path) && fs.existsSync(p.thumbnail_path));
      const h = await health();
      console.log(`  第 ${i} 张 ${(bytes / 1048576).toFixed(1)}MB → ${ms}ms，主进程 rss=${h ? h.rss_mb : '?'}MB，缩略图=${thumbOk ? '有' : '无'}`);
      csvLine(`${new Date().toISOString()},upload-${i},${h ? h.rss_mb : ''},${h ? h.heap_used_mb : ''},${h ? h.external_mb : ''},${h && h.media_worker ? h.media_worker.peak_child_mb : ''},0`);
      if (!thumbOk) check(`第 ${i} 张生成了缩略图`, false, `thumbnail_path=${p && p.thumbnail_path}`);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }

    // ---------- 静置：等子进程退干净 ----------
    let idle = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      idle = await health();
      if (idle && idle.media_worker && idle.media_worker.queue === 0) break;
    }
    await sleep(1500);
    idle = await health();
    console.log(`\n[B] 静置后：rss=${idle.rss_mb}MB heap=${idle.heap_used_mb}MB external=${idle.external_mb}MB 子进程峰值=${idle.media_worker ? idle.media_worker.peak_child_mb : '?'}MB`);
    csvLine(`${new Date().toISOString()},idle,${idle.rss_mb},${idle.heap_used_mb},${idle.external_mb},${idle.media_worker ? idle.media_worker.peak_child_mb : ''},0`);

    check(`A 稳态：静置后主进程 RSS ${idle.rss_mb}MB ≤ ${LIMIT_MB}MB`, idle.rss_mb <= LIMIT_MB, `基线 ${baseRss}MB`);
    check(`B 回落：相比基线只涨 ${idle.rss_mb - baseRss}MB ≤ ${RSS_GROWTH_LIMIT}MB`, idle.rss_mb - baseRss <= RSS_GROWTH_LIMIT, `基线 ${baseRss}MB`);
    check(`解码耗时没有退化（最慢一张 ${slowest}ms < 20000ms）`, slowest < 20000, String(slowest));

    const peakChild = idle.media_worker ? idle.media_worker.peak_child_mb : 0;
    // C0 平台无关：runs 是子进程成功跑完的次数。它 ≥ 上传张数 ⇒ 解码确实交给了子进程。
    // 这条比「主进程 RSS 低」更硬 —— RSS 低也可能是「根本没解码成功」，runs 不会。
    const runs = idle.media_worker ? idle.media_worker.runs : 0;
    const inProc = idle.media_worker ? idle.media_worker.in_process : 0;
    check(`C0 解码走子进程：子进程跑了 ${runs} 次（≥ ${PHOTOS} 张）、退回主进程 ${inProc} 次`, runs >= PHOTOS && inProc === 0,
      JSON.stringify(idle.media_worker));
    if (process.platform === 'linux') {
      check(`C 隔离：子进程峰值 ${peakChild}MB ≥ 80MB（那 200MB 花在子进程里）`, peakChild >= 80,
        '若为 0，说明子进程 RSS 采不到或解码退回主进程了');
    } else {
      note('C 子进程峰值（/proc 只在 Linux 上可采）', `platform=${process.platform}`);
    }

    // ---------- C1: HEIC 只起一个子进程（转码 + 缩略图同进程） ----------
    const sampleHeic = path.join(ENV.HEIC_DIR, 'sample.heic');
    if (fs.existsSync(sampleHeic)) {
      console.log('\n[C1] HEIC 上传：转码 + 缩略图应在**同一个**子进程里完成');
      const beforeW = (await health()).media_worker || {};
      const mp = multipart({ pregnancy_id: pregnancyId, photo_type: 'belly' }, 'file',
        fs.readFileSync(sampleHeic), 'IMG_9001.HEIC', 'image/heic');
      const up = await req('POST', '/api/v1/photos', mp);
      const p = up.json && up.json.data;
      let h2 = null;
      for (let i = 0; i < 25; i++) {
        await sleep(200);
        h2 = await health();
        if (h2.media_worker && h2.media_worker.queue === 0) break;
      }
      const delta = (h2.media_worker ? h2.media_worker.runs : 0) - (beforeW.runs || 0);
      const thumbOk = !!(p && p.thumbnail_path && /_thumb\.jpg$/i.test(p.thumbnail_path) && fs.existsSync(p.thumbnail_path));
      console.log(`  runs ${beforeW.runs || 0} → ${h2.media_worker ? h2.media_worker.runs : '?'}（+${delta}），缩略图=${thumbOk ? '有' : '无'}`);
      check('C1 HEIC 只用 1 个子进程（优化前是 2 个）', delta === 1, `实际 +${delta}`);
      check('C1 HEIC 仍然生成了缩略图（省进程不等于少功能）', thumbOk, JSON.stringify(up.json).slice(0, 160));
    } else {
      note('C1 HEIC 单进程（缺夹具 sample.heic）', sampleHeic);
    }

    // ---------- C2: 短任务也要有峰值读数（2026-12-12 真机踩到） ----------
    // 父进程按 150ms 采样 /proc，**图片小的时候子进程 100ms 内就退出了**，一个采样点都没踩到
    // ⇒ health 里 peak_child_mb 读成 0MB。那是个假数：看起来像「子进程完全没吃内存」。
    // 真机上就是这么读出来的（2.7KB 的 jpg 做缩略图 105ms，peak_child=0MB）。
    // 现在子进程自己按 30ms 采样并回传 peak_mb，父进程取两路最大值；这条守的正是它。
    console.log('\n[C2] 短任务峰值：小图 ~100ms 就结束，/proc 的 150ms 采样点踩不到');
    {
      const childJs = path.join(NODE_DIR, 'services/media-worker-child.js');
      const execSrcPath = path.join(NODE_DIR, 'services/media-exec.js');
      const tiny = path.join(T, 'tiny-64.jpg');
      const W = 64, H = 64;
      const rgba = Buffer.allocUnsafe(W * H * 4);
      for (let i = 0; i < rgba.length; i += 4) { rgba[i] = (i >> 2) % 251; rgba[i + 1] = 128; rgba[i + 2] = 200; rgba[i + 3] = 255; }
      fs.writeFileSync(tiny, jpegLib.encode({ data: rgba, width: W, height: H }, 80).data);
      const r = await new Promise((resolve) => {
        let c;
        try { c = spawn(process.execPath, [childJs], { cwd: path.dirname(childJs), stdio: ['pipe', 'pipe', 'pipe'] }); }
        catch (e) { return resolve({ spawnError: e.message }); }
        let out = '', t0 = Date.now();
        c.stdout.setEncoding('utf8');
        c.stdout.on('data', (d) => { out += d; });
        c.on('error', (e) => resolve({ spawnError: e.message }));
        c.on('close', () => {
          const line = out.split('\n').reverse().find((l) => l.includes('__PJ_MEDIA_RESULT__'));
          if (!line) return resolve({ noResult: out.slice(-200) });
          try { resolve(JSON.parse(line.slice(line.indexOf('__PJ_MEDIA_RESULT__') + '__PJ_MEDIA_RESULT__'.length))); }
          catch (e) { resolve({ badJson: line.slice(-200) }); }
          finally { void (Date.now() - t0); }
        });
        try { c.stdin.end(JSON.stringify({ op: 'thumb', src: tiny })); } catch (e) { resolve({ stdinError: e.message }); }
      });
      console.log(`  子进程返回：${JSON.stringify(r).slice(0, 200)}`);
      check('C2 子进程自报峰值（不是 0MB 的假读数）',
        !!r && Number.isFinite(r.peak_mb) && r.peak_mb >= 20, JSON.stringify(r).slice(0, 200));
      check('C2 父进程确实采纳子进程自报峰值（result.peak_mb）',
        /result\.peak_mb/.test(fs.readFileSync(execSrcPath, 'utf8')), 'media-exec 里找不到 result.peak_mb');
      if (r && r.path) { check('C2 小图也生成了缩略图（读数修好不等于功能）', fs.existsSync(r.path), r.path); }
    }

    // ---------- D: 普通请求不爬升 ----------
    console.log('\n[D] 400 次普通接口请求（看有没有「缓慢漏」）');
    const paths = ['/api/v1/dashboard', '/api/v1/daily-records', '/api/v1/photos', '/api/v1/checkups', '/api/v1/pregnancies/active'];
    for (let i = 0; i < 400; i++) {
      try { await req('GET', `${paths[i % paths.length]}?pregnancy_id=${pregnancyId}`); } catch (e) { /* 单次失败不打断 */ }
    }
    const after = await health();
    console.log(`  请求后：rss=${after.rss_mb}MB heap=${after.heap_used_mb}MB`);
    csvLine(`${new Date().toISOString()},after-requests,${after.rss_mb},${after.heap_used_mb},${after.external_mb},${peakChild},0`);
    check(`D1 请求压测后主进程 RSS 涨幅 ${after.rss_mb - idle.rss_mb}MB ≤ 40MB`, after.rss_mb - idle.rss_mb <= 40, `静置时 ${idle.rss_mb}MB`);

    // ---------- E: 长跑（可选） ----------
    if (MINUTES > 0) {
      const rounds = Math.floor((MINUTES * 60) / INTERVAL_S);
      console.log(`\n[E] 长跑 ${MINUTES} 分钟：每 ${INTERVAL_S}s 采一次样，每 ${UPLOAD_EVERY} 个采样点补一张 12MP 原图${CSV ? `，CSV → ${CSV}` : ''}`);
      const samples = [];
      let n = 0;
      for (let i = 1; i <= rounds; i++) {
        await sleep(INTERVAL_S * 1000);
        let upMs = '';
        if (i % UPLOAD_EVERY === 0) {
          const file = path.join(T, `long-${i}.jpg`);
          make12MP(jpegLib, file, 100 + i);
          const mp = multipart({ pregnancy_id: pregnancyId, photo_type: 'belly' }, 'file',
            fs.readFileSync(file), `LONG_${i}.jpg`, 'image/jpeg');
          const t0 = Date.now();
          try { await req('POST', '/api/v1/photos', mp); } catch (e) { /* 记一笔 */ }
          upMs = String(Date.now() - t0);
          if (fs.existsSync(file)) fs.unlinkSync(file);
        }
        const h = await health();
        if (!h) continue;
        samples.push(h.rss_mb);
        n += 1;
        csvLine(`${new Date().toISOString()},long-${i},${h.rss_mb},${h.heap_used_mb},${h.external_mb},${h.media_worker ? h.media_worker.peak_child_mb : ''},${h.media_worker ? h.media_worker.queue : ''}`);
        console.log(`  [${i}/${rounds}] rss=${h.rss_mb}MB external=${h.external_mb}MB 子进程峰值=${h.media_worker ? h.media_worker.peak_child_mb : '?'}MB${upMs ? ` 上传=${upMs}ms` : ''}`);
      }
      if (samples.length >= 6) {
        const third = Math.max(1, Math.floor(samples.length / 3));
        const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
        const head = avg(samples.slice(0, third));
        const tail = avg(samples.slice(-third));
        check(`E 长跑不爬升：后段均值 ${tail.toFixed(0)}MB − 前段均值 ${head.toFixed(0)}MB = ${(tail - head).toFixed(0)}MB ≤ 30MB`,
          tail - head <= 30, `采样 ${samples.length} 次`);
      } else {
        note('E 长跑趋势（采样点不足 6 个，判不出趋势）', `实际 ${samples.length}`);
      }
    }
  } catch (e) {
    console.error('探针自身异常：', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : e);
    fail += 1;
  } finally {
    cleanup();
  }

  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 / ${skip} 跳过 ===`);
  if (fail > 0) {
    console.log('判定：FAIL —— 解码很可能又回到主进程了（查 services/media-exec.js 的 spawn 是否被绕过）');
  } else {
    console.log('判定：PASS —— 主进程水位没被 12MP 原图顶起来');
  }
  process.exitCode = fail === 0 ? 0 : 1;
})();