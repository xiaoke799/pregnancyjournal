/**
 * 全页面视觉体检截图（2026-12-08）。
 *
 * 【为什么需要】
 * 现有护栏只能证明「不违规」——没有幽灵令牌、没有硬写亮色、深浅对称、14 页能渲染。
 * 但它们**看不出好不好看**：间距失衡、层级混乱、溢出截断、空状态简陋、对比度不足，
 * 护栏一条都不会红。`shot_theme_screens.js` 只截 3 页（首页/记录/设置），
 * 覆盖不到其余 11 页。
 *
 * 本工具把 14 页全部截下来（移动端宽度 430 —— 这是真实使用形态，NAS 上多为手机访问），
 * 供人/AI 读图做视觉体检。**不做断言**，只产出图片。
 *
 * 🔴 端口运行时申请（CS-27 / R8）：固定端口在门禁并发时会撞，撞上就 `Unhandled 'error'`
 *    连汇总行都打不出。tcp_shim 需要明确端口，故先 listen(0) 拿一个再释放。
 *
 * 用法：node tools/verify/shot_visual_audit.js [宽x高]
 * 产物：tools/verify/.tmp/visual-audit/<page>.png
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const net = require('net');

const env = require('./_env');
const ROOT = env.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const OUT = path.join(env.TMP, 'visual-audit');
const GW = '/app/pregnancyjournal';
const UI_DIR = process.env.PJ_UI_DIR || path.join(ROOT, 'app/ui');
const [WIN_W, WIN_H] = (process.argv[2] || '430,920').split('x').map(Number);

fs.mkdirSync(OUT, { recursive: true });

let PORT = Number(process.env.PJ_TCP_PORT || 0);
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

const PAGES = [
  ['01-dashboard', '#/'],
  ['02-record', '#/record'],
  ['03-album', '#/album'],
  ['04-diary', '#/diary'],
  ['05-checkup', '#/checkup-schedule'],
  ['06-diet', '#/diet'],
  ['07-checklist', '#/checklist'],
  ['08-stats', '#/stats'],
  ['09-exercise', '#/exercise-guide'],
  ['10-weekly', '#/weekly-detail'],
  ['11-dose', '#/dose-plan'],
  ['12-settings', '#/settings'],
  ['13-contraction', '#/contraction-timer'],
  ['14-fetal', '#/fetal-movement-counter'],
];

function req(method, url, body) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const payload = body ? JSON.stringify(body) : '';
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method,
      headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {},
    }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) {} resolve({ status: res.statusCode, json: j, raw: d }); });
    });
    r.on('error', (e) => resolve({ status: 0, json: null, raw: 'ERR ' + e.message }));
    if (payload) r.write(payload);
    r.end();
  });
}

function findBrowser() {
  return [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ].find((p) => fs.existsSync(p));
}

(async () => {
  if (!PORT) PORT = await freePort();

  const TMPD = path.join(env.TMP, 'tmp_visual');
  fs.rmSync(TMPD, { recursive: true, force: true });
  fs.mkdirSync(TMPD, { recursive: true });
  // 静态服务指向临时镜像，绝不碰 app/ui（2026-12-08 产物卫生）
  const UI_SERVE = require('./_ui_mirror').makeUiServe(TMPD, UI_DIR);

  const child = spawn(process.execPath, ['-r', path.join(ROOT, 'tools/verify/tcp_shim.js'), 'server.js'], {
    cwd: NODE_DIR,
    env: { ...process.env, STORAGE_DIR: TMPD, DATA_DIR: TMPD, PHOTOS_DIR: path.join(TMPD, 'photos'),
      MEDIA_DIR: path.join(TMPD, 'media'), DATABASE_PATH: path.join(TMPD, 'pj.db'), APP_MODE: 'dev',
      PJ_TCP_PORT: String(PORT), STATIC_DIR: UI_SERVE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const cleanup = () => { try { child.kill(); } catch (e) {} };
  process.on('exit', cleanup);

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if ((await req('GET', `http://127.0.0.1:${PORT}/api/health`)).status === 200) { ready = true; break; }
  }
  if (!ready) { console.log('❌ 后端未就绪\n' + log.slice(-800)); cleanup(); process.exit(2); }

  // 造数据：建档 + 体重三天 + 一条日记 + 一条记录，让页面不是全空态
  const API = `http://127.0.0.1:${PORT}/api/v1`;
  const p = await req('POST', `${API}/pregnancies`, { baby_name: '小测试', due_date: '2027-06-08', last_period_date: '2026-09-01' });
  const pid = p.json && p.json.data && p.json.data.id;
  if (!pid) { console.log('❌ 建档失败: ' + p.raw.slice(0, 200)); cleanup(); process.exit(2); }
  for (const [d, w] of [['2026-11-01', 60.5], ['2026-11-15', 62.0], ['2026-12-01', 63.5]]) {
    await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: d, weight: w });
  }
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: '2026-12-07', fetal_movement_count: 6, mood: 'happy', notes: '今天状态不错' });
  await req('POST', `${API}/diaries`, { pregnancy_id: pid, entry_date: '2026-12-07', title: '第一次胎动', content: '今天感觉到了第一次胎动，很惊喜。' });

  const browser = findBrowser();
  if (!browser) { console.log('找不到 Edge/Chrome'); cleanup(); process.exit(2); }

  const results = [];
  for (const [name, hash] of PAGES) {
    const png = path.join(OUT, name + '.png');
    const profile = path.join(env.TMP, 'edge-vis-' + name);
    const url = `http://127.0.0.1:${PORT}${GW}/index.html${hash}`;
    const args = [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--hide-scrollbars', '--mute-audio', '--disable-extensions',
      `--user-data-dir=${profile}`, `--window-size=${WIN_W},${WIN_H}`,
      '--virtual-time-budget=30000', `--screenshot=${png}`, url,
    ];
    await new Promise((resolve) => {
      const bp = spawn(browser, args, { stdio: ['ignore', 'ignore', 'ignore'] });
      const wd = setTimeout(() => { try { bp.kill(); } catch (e) {} }, 90000);
      bp.on('close', () => { clearTimeout(wd); resolve(); });
      bp.on('error', () => { clearTimeout(wd); resolve(); });
    });
    const ok = fs.existsSync(png) && fs.statSync(png).size > 2000;
    results.push({ name, ok, size: ok ? fs.statSync(png).size : 0 });
    console.log(`  ${ok ? '✅' : '🔴'} ${name}  ${ok ? (fs.statSync(png).size / 1024).toFixed(0) + ' KB' : '截图失败'}`);
  }

  const bad = results.filter((r) => !r.ok);
  console.log(`\n==== 截图完成：${results.length - bad.length}/${results.length} ====`);
  console.log('产物目录：' + OUT);
  cleanup();
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
