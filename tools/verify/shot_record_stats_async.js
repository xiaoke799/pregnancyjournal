/**
 * 记录页「统计」子标签异步加载实测（2026-12-08）。
 *
 * 【为什么需要】
 * `RecordView.vue` 的 `<StatsPanel v-if="activeSubTab === 'stats'" />` 原本是静态 import，
 * 于是「记录」页首屏要下载整个 echarts + zrender（488KB / gzip 165KB），
 * 而用户不切到「统计」子标签根本不会渲染它。改成 `defineAsyncComponent` 之后必须证明两件事：
 *   ① 首屏**不**拉 echarts（否则优化没生效）；
 *   ② 点了「统计」之后异步组件**真的能加载并渲染**（否则用户看到的是一块空白）。
 *
 * 🔴 `verify_render.js` 两样都证明不了：它只渲染路由默认态（activeSubTab='record'），
 *    既不统计网络请求，也不会去点子标签。这类「按需加载」改动的唯一验证手段就是真浏览器。
 *
 * 做法：往 index.html 注入探针 → 用 PerformanceObserver 记 resource 加载 →
 *       点击「统计」按钮 → 等图表出现 → 把结果写进 #DIAG 供 --dump-dom 读取。
 *
 * 用法：node tools/verify/shot_record_stats_async.js [标签]
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const env = require('./_env');
const { renderDom } = require('./_edge_dom');
const LABEL = process.argv[2] || 'recstats';
const ROOT = env.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const OUT = path.join(env.TMP, 'recstats');
// 🔴 端口必须运行时申请（CS-27 / R8）：写死固定端口会被本机任意进程占用，
//    门禁并发跑多个套件时尤其容易撞 —— 撞上就 `Unhandled 'error' event` 直接退出，
//    连汇总行都打不出。tcp_shim 需要一个明确端口，所以这里先向系统要一个空闲的再传下去。
let PORT = Number(process.env.PJ_TCP_PORT || 0);
const GW = '/app/pregnancyjournal';
const UI_DIR = process.env.PJ_UI_DIR || path.join(ROOT, 'app/ui');

/** 向系统申请一个空闲端口（listen(0) 后立刻释放），避免与其它套件撞固定端口 */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = require('net').createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

fs.mkdirSync(OUT, { recursive: true });

const PROBE = `
<script>
(function(){
  const loaded = [];
  try {
    new PerformanceObserver((l)=>{
      for(const e of l.getEntries()) loaded.push(e.name);
    }).observe({type:'resource', buffered:true});
  } catch(e) {}

  const wait = (ms) => new Promise(r=>setTimeout(r,ms));
  const isEcharts = (u) => /installCanvasRenderer|echarts|zrender/i.test(u);

  (async () => {
    const out = { steps: [], errors: [] };
    window.addEventListener('error', (e)=>out.errors.push(String(e.message||e)));
    window.addEventListener('unhandledrejection', (e)=>out.errors.push('rej:'+String(e.reason)));

    // 等首屏稳定
    await wait(3500);
    const before = loaded.filter(isEcharts);
    out.steps.push({ step:'首屏', echartsLoaded: before.length, urls: before.map(u=>u.split('/').pop()) });

    // 找「统计」子标签按钮
    const btns = [...document.querySelectorAll('button.sub-tab-btn')];
    const statBtn = btns.find(b=>/统计/.test(b.textContent||''));
    out.steps.push({ step:'找按钮', found: !!statBtn, all: btns.map(b=>(b.textContent||'').trim()) });
    if(!statBtn){ document.body.setAttribute('data-diag','NO_BTN'); return; }

    statBtn.click();
    await wait(6000);

    const after = loaded.filter(isEcharts);
    // 统计面板是否真的渲染出来了（异步组件成功 vs 空白）
    const panel = document.querySelector('.stats-panel, [class*="stats"]');
    const canvas = document.querySelector('canvas');
    out.steps.push({
      step:'点统计后',
      echartsLoaded: after.length,
      urls: after.map(u=>u.split('/').pop()),
      hasCanvas: !!canvas,
      canvasSize: canvas ? (canvas.width+'x'+canvas.height) : null,
      panelFound: !!panel,
      panelText: panel ? (panel.textContent||'').trim().slice(0,80) : null,
      bodyHasStatsWord: /统计/.test(document.body.textContent||''),
    });

    const d = document.createElement('div');
    d.id = 'DIAG';
    d.textContent = JSON.stringify(out);
    document.body.appendChild(d);
  })();
})();
</script>
`;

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
  const c = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ];
  return c.find((p) => fs.existsSync(p));
}

(async () => {
  if (!PORT) PORT = await freePort();
  // 起真后端（tcp_shim 让 Unix Socket 走 TCP）
  const shim = path.join(ROOT, 'tools/verify/tcp_shim.js');
  const TMPD = path.join(env.TMP, 'tmp_recstats');
  fs.rmSync(TMPD, { recursive: true, force: true });
  fs.mkdirSync(TMPD, { recursive: true });
  // 变体页写进镜像目录，绝不碰 app/ui（2026-12-08 产物卫生，见 _ui_mirror.js）
  const UI_SERVE = require('./_ui_mirror').makeUiServe(TMPD, UI_DIR);

  const child = spawn(process.execPath, ['-r', shim, 'server.js'], {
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

  // 等就绪
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const h = await req('GET', `http://127.0.0.1:${PORT}/api/health`);
    if (h.status === 200) { ready = true; break; }
  }
  if (!ready) { console.log('❌ 后端未就绪\n' + log.slice(-800)); cleanup(); process.exit(2); }

  // 建一份孕期档案 + 几条记录，让统计面板有内容可画
  const API = `http://127.0.0.1:${PORT}/api/v1`;
  const p = await req('POST', `${API}/pregnancies`, { baby_name: '测试', due_date: '2027-06-08' });
  const pid = p.json && p.json.data && p.json.data.id;
  if (!pid) { console.log('❌ 建档失败: ' + p.raw.slice(0, 200)); cleanup(); process.exit(2); }
  for (const [d, w] of [['2026-11-01', 60.5], ['2026-11-15', 62.0], ['2026-12-01', 63.5]]) {
    await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: d, weight: w });
  }

  const variant = path.join(UI_SERVE, '_tmp_recstats.html');
  const html = fs.readFileSync(path.join(UI_SERVE, 'index.html'), 'utf-8');
  fs.writeFileSync(variant, html.replace('</body>', PROBE + '</body>'), 'utf-8');

  const browser = findBrowser();
  if (!browser) { console.log('找不到 Edge/Chrome'); try { fs.unlinkSync(variant); } catch (e) {} cleanup(); process.exit(2); }

  const url = `http://127.0.0.1:${PORT}${GW}/_tmp_recstats.html#/record`;
  // ⚠️ 用 _edge_dom（CDP）取 DOM，不用 --dump-dom：Edge 159（2026-12-08 更新）之后
  //    启动器会分离浏览器进程、不继承 stdout，--dump-dom 静默返回空串（exit 0），
  //    本套件会量出一串 undefined 的假红。详见 _edge_dom.js 文件头。
  //    同时把「盲等 6 秒」换成「等 #DIAG 出现」：固定等待在机器忙时必然假红。
  let dom = '';
  let grabErr = '';
  try {
    dom = await renderDom(url, {
      width: 1280, height: 900, settleMs: 500,
      waitFor: "!!document.getElementById('DIAG')",
      waitForTimeoutMs: 30000,
    });
  } catch (e) {
    grabErr = e.message;
  }
  try { fs.unlinkSync(variant); } catch (e) {}
  if (grabErr) console.log('❌ 取 DOM 失败: ' + grabErr);

  const mm = dom.match(/<div id="DIAG"[^>]*>(.*?)<\/div>/s);
  let r = {};
  if (mm) { try { r = JSON.parse(mm[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')); } catch (e) {} }
  fs.writeFileSync(path.join(OUT, LABEL + '.json'), JSON.stringify(r, null, 2), 'utf-8');

  let pass = 0, fail = 0;
  const ok = (c, m, x) => { if (c) { pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  🔴 ' + m + (x ? '  → ' + JSON.stringify(x) : '')); } };

  console.log('\n【记录页 → 统计子标签：异步加载实测】');
  const s0 = (r.steps || [])[0] || {};
  const s1 = (r.steps || [])[1] || {};
  const s2 = (r.steps || [])[2] || {};
  ok(s0.echartsLoaded === 0, `首屏不加载 echarts（实际 ${s0.echartsLoaded} 个）`, s0.urls);
  ok(s1.found === true, '找到「统计」子标签按钮', s1.all);
  ok((s2.echartsLoaded || 0) > 0, `点「统计」后才加载 echarts（实际 ${s2.echartsLoaded} 个）`, s2.urls);
  ok(s2.hasCanvas === true, `图表真的画出来了（canvas ${s2.canvasSize}）`, s2);
  ok((r.errors || []).length === 0, '全程无 JS 报错', r.errors);

  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  cleanup();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
