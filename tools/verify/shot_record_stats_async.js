/**
 * 记录页「顶部切换到统计二级页」异步加载实测（2026-12-08；2026-12-25 页面拆分后更新）。
 *
 * 【为什么需要】
 * 2026-12-25 起记录与统计拆成顶部切换条下的两个独立二级页面（/record、/stats）。
 * 记录页不再引入统计面板 → 首屏绝不能下载 echarts + zrender（488KB / gzip 165KB）；
 * 点顶部「统计」进入 /stats 的懒加载路由后，统计面板与图表才加载并渲染。
 * 必须证明两件事：
 *   ① 首屏（记录页）**不**拉 echarts（否则优化没生效）；
 *   ② 点了顶部「统计」之后图表库**真的能加载并渲染**（否则用户看到的是一块空白）。
 *
 * 🔴 `verify_render.js` 证明不了这两件事：它只渲染路由默认态，既不看网络请求，
 *    也不会去点顶部切换入口。这类「按需加载」改动的验证手段是真浏览器 + 手机视口。
 *
 * 做法：往 index.html 注入探针 → 用 PerformanceObserver 记 resource 加载 →
 *       点击顶部「统计」→ 等图表出现 → 把结果写进 #DIAG 供 CDP 读取。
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
  // 2026-12-23：ChartContainer 改为直接 echarts.init（去掉 vue-echarts 以消除 CSP eval），
  // Vite 动态 import 产物按模块名为 charts-/components-/renderers-/Axis-/graphic-/core- 等；
  // 仍必须能在点「统计」后识别到这些图表 chunk，防止「首屏不拉、点了也不拉」假绿。
  const isEcharts = (u) => /installCanvasRenderer|echarts|zrender|[/](charts|components|renderers|Axis|graphic|createSeriesData|customGraphicKeyframeAnimation|core)-[A-Za-z0-9_-]+[.]js(?:$|[?])/i.test(u);

  (async () => {
    const out = { steps: [], errors: [] };
    window.addEventListener('error', (e)=>out.errors.push(String(e.message||e)));
    window.addEventListener('unhandledrejection', (e)=>out.errors.push('rej:'+String(e.reason)));

    // 等首屏稳定
    await wait(3500);
    const before = loaded.filter(isEcharts);
    out.steps.push({ step:'首屏', echartsLoaded: before.length, urls: before.map(u=>u.split('/').pop()) });

    // 找标题下方的「记录 / 统计」二级页切换入口（手机端）
    const tabs = [...document.querySelectorAll('a.record-section-tab')];
    const statBtn = tabs.find(b=>/统计/.test(b.textContent||''));
    const tabsNav = document.querySelector('.record-section-tabs');
    out.steps.push({ step:'找按钮', found: !!statBtn, all: tabs.map(b=>(b.textContent||'').trim()), tabsDisplay: tabsNav ? getComputedStyle(tabsNav).display : null });
    if(!statBtn){
      // 找不到入口也要落 #DIAG：原先是只写 data-diag 然后 return，CDP 端 waitFor 等到超时，
      // 诊断里只剩一串 undefined，看不出是「首页没按钮」还是「页面崩了」。
      const d = document.createElement('div');
      d.id = 'DIAG';
      d.textContent = JSON.stringify(out);
      document.body.appendChild(d);
      return;
    }

    statBtn.click();
    await wait(6000);

    const after = loaded.filter(isEcharts);
    // 统计面板是否真的渲染出来了（异步组件成功 vs 空白）
    const panel = document.querySelector('.stats-panel, [class*="stats"]');
    const canvas = document.querySelector('canvas');
    // 记录页 → 顶部「统计」独立二级页后：底栏「记录」仍高亮，顶部「统计」高亮；
    // 同时验证选中日期跟着带过来（recordDate=2026-12-25），底栏「记录」链接也保留该日期。
    const barActive = document.querySelector('.tabbar-item.tabbar-active .tabbar-label');
    const secActive = document.querySelector('.record-section-tab.active');
    const barRecordLink = [...document.querySelectorAll('.tabbar-item')]
      .find(a => /记录/.test((a.textContent || '').trim()));
    out.steps.push({
      step:'点统计后',
      hash: location.hash,
      echartsLoaded: after.length,
      urls: after.map(u=>u.split('/').pop()),
      hasCanvas: !!canvas,
      canvasSize: canvas ? (canvas.width+'x'+canvas.height) : null,
      panelFound: !!panel,
      panelText: panel ? (panel.textContent||'').trim().slice(0,80) : null,
      bodyHasStatsWord: /统计/.test(document.body.textContent||''),
      activeBar: barActive ? barActive.textContent.trim() : null,
      sectionActive: secActive ? secActive.textContent.trim() : null,
      barRecordHref: barRecordLink ? barRecordLink.getAttribute('href') : null,
    });

    // 把统计页滚到底，再点顶部「记录」切回：验证主滚动区复位、顶部切换条不被卷走、
    // 记录页高度停在底栏上沿（不钻到底栏后面，也不产生外层滚动溢出）。
    const mc = document.querySelector('.main-content');
    let scrolledBefore = 0;
    if (mc) {
      mc.scrollTop = mc.scrollHeight;
      await wait(250);
      scrolledBefore = mc.scrollTop;
    }
    const recordTab = [...document.querySelectorAll('a.record-section-tab')]
      .find(b => /^记录$/.test((b.textContent || '').trim()));
    if (recordTab) recordTab.click();
    await wait(2800);

    const mc2 = document.querySelector('.main-content');
    const tabs2 = document.querySelector('.record-section-tabs');
    const rv2 = document.querySelector('.record-view');
    const tb2 = document.querySelector('.tabbar');
    const barActive2 = document.querySelector('.tabbar-item.tabbar-active .tabbar-label');
    const secActive2 = document.querySelector('.record-section-tab.active');
    const dateTitle2 = document.querySelector('.date-title');
    const tabsRect = tabs2 ? tabs2.getBoundingClientRect() : null;
    out.steps.push({
      step:'返回记录页',
      hash: location.hash,
      dateTitle: dateTitle2 ? dateTitle2.textContent.trim() : null,
      scrolledBefore,
      clickedRecord: !!recordTab,
      mainScrollTop: mc2 ? mc2.scrollTop : null,
      mainScrollable: mc2 ? mc2.scrollHeight > mc2.clientHeight : null,
      tabsVisible: !!(tabsRect && tabsRect.height > 0 && tabsRect.top >= -1 && tabsRect.top < 80),
      tabsTop: tabsRect ? Math.round(tabsRect.top) : null,
      recordBottomGap: rv2 && tb2 ? Math.round(rv2.getBoundingClientRect().bottom - tb2.getBoundingClientRect().top) : null,
      activeBar: barActive2 ? barActive2.textContent.trim() : null,
      sectionActive: secActive2 ? secActive2.textContent.trim() : null,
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
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method,
      headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {},
    }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) {} finish({ status: res.statusCode, json: j, raw: d }); });
    });
    // 🔴 2026-12-12：对方只 listen 不回 HTTP（端口被别的测试/僵尸实例占着的典型形态），
    //    http.request 既不 error 也不 end —— 整个套件会一直挂着，闸门跟着挂死。
    //    这类"沉默的端口"必须超时收手，才能走到「端口被占」的判定上。
    r.setTimeout(4000, () => { r.destroy(); finish({ status: 0, json: null, raw: 'ERR timeout 4s' }); });
    r.on('error', (e) => finish({ status: 0, json: null, raw: 'ERR ' + e.message }));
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
  // 起真后端（tcp_shim 让 Unix Socket 走 TCP）
  const shim = path.join(ROOT, 'tools/verify/tcp_shim.js');
  const TMPD = path.join(env.TMP, 'tmp_recstats');
  fs.rmSync(TMPD, { recursive: true, force: true });
  fs.mkdirSync(TMPD, { recursive: true });
  // 变体页写进镜像目录，绝不碰 app/ui（2026-12-08 产物卫生，见 _ui_mirror.js）
  const UI_SERVE = require('./_ui_mirror').makeUiServe(TMPD, UI_DIR);

  // 🔴 2026-12-12 14:43 假红（FAIL 4/5）：闲端口是「listen(0) 拿到号立刻关」，等于把这个号
  //    还给了系统 —— 闸门并发跑批时另一套件的 freePort() 会**再拿到同一个号**（两边都"空闲"）。
  //    抢到的一方起得来，另一方 EADDRINUSE 当场死；死的那边的就绪探针却打到对方的 health
  //    （同为 200、同样 22 路由），一路放行到浏览器；对方跑完收子进程 → 浏览器只剩
  //    「无法访问此页面」→ 本套件 4 条断言全红，而产品代码一行没动。
  //    修法不是「等更久」：① 子进程一死立刻判失败；② 就绪后验证**回包的确实是本实例**
  //    （探针页只存在于本套件的镜像目录里，且带本次唯一 runId）；③ 端口被抢就换号重起。
  const RUN_ID = `pjrecstats-${process.pid}-${Date.now().toString(36)}`;
  const variantName = '_tmp_recstats.html';
  const variant = path.join(UI_SERVE, variantName);
  // R-3：响应头 CSP script-src 'self' 不执行内联脚本，探针必须作为同源外部脚本加载，
  // 否则测试页脚本被 CSP 拦下，诊断节点永远不出现（假红）。
  const probeName = '_tmp_recstats_probe.js';
  const probeless = PROBE.replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, '');
  fs.writeFileSync(path.join(UI_SERVE, probeName), probeless, 'utf-8');
  const html = fs.readFileSync(path.join(UI_SERVE, 'index.html'), 'utf-8');
  fs.writeFileSync(variant, html.replace('</body>', `<!--PJ_RECSTATS:${RUN_ID}-->` + `<script src="${GW}/${probeName}"></script>` + '</body>'), 'utf-8');

  let child = null;
  let log = '';
  let startWhy = '';
  const spawnServer = (port) => {
    log = '';
    const c = spawn(process.execPath, ['-r', shim, 'server.js'], {
      cwd: NODE_DIR,
      env: { ...process.env, STORAGE_DIR: TMPD, DATA_DIR: TMPD, PHOTOS_DIR: path.join(TMPD, 'photos'),
        MEDIA_DIR: path.join(TMPD, 'media'), DATABASE_PATH: path.join(TMPD, 'pj.db'), APP_MODE: 'dev',
        PJ_TCP_PORT: String(port), STATIC_DIR: UI_SERVE },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    c.stdout.on('data', (d) => (log += d));
    c.stderr.on('data', (d) => (log += d));
    return c;
  };

  /** 就绪 + 身份校验：必须同时满足「health 200」和「探针页带本次 runId」才算自己起来了 */
  async function waitOwnInstance(c, port, timeoutMs = 30000) {
    const t0 = Date.now();
    let healthOk = false;
    while (Date.now() - t0 < timeoutMs) {
      if (c.exitCode !== null) return { ok: false, why: `子进程已退出（多为端口被抢）：${log.slice(-300)}` };
      // server.js 的 listen 失败只打栈不退出，光等 exitCode 要白等到 30s —— 见到 EADDRINUSE 当场判
      if (/EADDRINUSE/.test(log)) return { ok: false, why: `端口 ${port} 已被占用（EADDRINUSE）` };
      const h = await req('GET', `http://127.0.0.1:${port}/api/health`);
      if (h.status === 200) { healthOk = true; break; }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!healthOk) return { ok: false, why: `30s 内 health 未就绪：${log.slice(-300)}` };
    const v = await req('GET', `http://127.0.0.1:${port}${GW}/${variantName}`);
    if (v.status !== 200 || !v.raw.includes(RUN_ID)) {
      return { ok: false, why: `health 回包来自别的实例（探针页 HTTP ${v.status}，无 runId）` };
    }
    return { ok: true };
  }

  const MAX_ATTEMPT = process.env.PJ_TCP_PORT ? 1 : 3;
  for (let attempt = 1; attempt <= MAX_ATTEMPT; attempt++) {
    if (!PORT) PORT = await freePort();
    child = spawnServer(PORT);
    const st = await waitOwnInstance(child, PORT);
    if (st.ok) break;
    startWhy = st.why;
    console.log(`⚠️ 第 ${attempt} 次起服务未成：${startWhy}`);
    try { child.kill(); } catch (e) {}
    child = null;
    PORT = 0;
  }
  if (!child) { console.log('❌ 后端未就绪（换号重起仍失败）\n' + startWhy); process.exit(2); }

  const cleanup = () => { try { child && child.kill(); } catch (e) {} };
  process.on('exit', cleanup);

  // 建一份孕期档案 + 几条记录，让统计面板有内容可画
  const API = `http://127.0.0.1:${PORT}/api/v1`;
  const p = await req('POST', `${API}/pregnancies`, { baby_name: '测试', due_date: '2027-06-08' });
  const pid = p.json && p.json.data && p.json.data.id;
  if (!pid) { console.log('❌ 建档失败: ' + p.raw.slice(0, 200)); cleanup(); process.exit(2); }
  for (const [d, w] of [['2026-11-01', 60.5], ['2026-11-15', 62.0], ['2026-12-01', 63.5]]) {
    // 顺手写入血压/饮水，让统计页多几张卡、内容高度超过手机视口，才能实测「滚到底再切回」的复位
    await req('POST', `${API}/daily-records`, {
      pregnancy_id: pid, record_date: d, weight: w,
      blood_pressure_systolic: 112, blood_pressure_diastolic: 72, water_intake: 1800,
    });
  }

  const browser = findBrowser();
  if (!browser) { console.log('找不到 Edge/Chrome'); try { fs.unlinkSync(variant); } catch (e) {} cleanup(); process.exit(2); }

  const url = `http://127.0.0.1:${PORT}${GW}/_tmp_recstats.html#/record?date=2026-12-25`;
  // ⚠️ 用 _edge_dom（CDP）取 DOM，不用 --dump-dom：Edge 159（2026-12-08 更新）之后
  //    启动器会分离浏览器进程、不继承 stdout，--dump-dom 静默返回空串（exit 0），
  //    本套件会量出一串 undefined 的假红。详见 _edge_dom.js 文件头。
  //    同时把「盲等 6 秒」换成「等 #DIAG 出现」：固定等待在机器忙时必然假红。
  let dom = '';
  let grabErr = '';
  try {
    dom = await renderDom(url, {
      width: 390, height: 844, settleMs: 500,
      waitFor: "!!document.getElementById('DIAG')",
      waitForTimeoutMs: 30000,
    });
  } catch (e) {
    grabErr = e.message;
  }
  try { fs.unlinkSync(variant); fs.unlinkSync(path.join(UI_SERVE, probeName)); } catch (e) {}
  if (grabErr) console.log('❌ 取 DOM 失败: ' + grabErr);

  const mm = dom.match(/<div id="DIAG"[^>]*>(.*?)<\/div>/s);
  let r = {};
  if (mm) { try { r = JSON.parse(mm[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')); } catch (e) {} }
  fs.writeFileSync(path.join(OUT, LABEL + '.json'), JSON.stringify(r, null, 2), 'utf-8');

  let pass = 0, fail = 0;
  const ok = (c, m, x) => { if (c) { pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  🔴 ' + m + (x ? '  → ' + JSON.stringify(x) : '')); } };

  console.log('\n【记录页 → 顶部「统计」二级页：懒加载实测】');
  // 先证「真的抓到浏览器诊断」：2026-12-12 的假红里 4 条红 + 「无 JS 报错」1 条绿，
  // 绿的那条是因为 r 是空对象 —— 空跑也能得一个绿，等于留了个假绿出口，这里先堵上。
  ok(!!mm, '取到浏览器诊断数据（不是空跑）', grabErr || dom.slice(0, 160));
  const s0 = (r.steps || [])[0] || {};
  const s1 = (r.steps || [])[1] || {};
  const s2 = (r.steps || [])[2] || {};
  const s3 = (r.steps || [])[3] || {};
  ok(s0.echartsLoaded === 0, `首屏（记录页）不加载 echarts（实际 ${s0.echartsLoaded} 个）`, s0.urls);
  ok(s1.found === true, '找到顶部「记录 / 统计」切换入口里的「统计」', s1.all);
  ok(s1.tabsDisplay && s1.tabsDisplay !== 'none', `手机端顶部切换条可见（display=${s1.tabsDisplay}）`, s1);
  ok(/\/stats/.test(s2.hash || ''), `点「统计」后进入独立统计页 /stats（hash=${s2.hash}）`, s2.hash);
  ok(s2.activeBar === '记录', '统计页底栏仍高亮「记录」（统计不是第 9 个 tab）', s2.activeBar);
  ok(s2.sectionActive === '统计', '顶部切换条「统计」高亮', s2.sectionActive);
  ok(/recordDate=2026-12-25/.test(s2.hash || ''), `切到统计时带上当前选中日期（hash=${s2.hash}）`, s2.hash);
  ok(/\/record\?date=2026-12-25/.test(s2.barRecordHref || ''), `统计页底栏「记录」链接也保留该日期（href=${s2.barRecordHref}）`, s2.barRecordHref);
  ok((s2.echartsLoaded || 0) > 0, `进入统计页后才加载 echarts（实际 ${s2.echartsLoaded} 个）`, s2.urls);
  ok(s2.hasCanvas === true, `图表真的画出来了（canvas ${s2.canvasSize}）`, s2);
  ok(s3.clickedRecord === true, '统计页顶部「记录」入口可点', s3);
  ok(/\/record/.test(s3.hash || ''), `点「记录」回到记录页（hash=${s3.hash}）`, s3.hash);
  ok(/date=2026-12-25/.test(s3.hash || '') && s3.dateTitle === '2026-12-25', `回到原选中日期 2026-12-25（hash=${s3.hash}，标题=${s3.dateTitle}）`, s3);
  ok((s3.scrolledBefore || 0) > 0, `切回前已把统计页滚到底（实际 scrollTop=${s3.scrolledBefore}）`, s3);
  ok(s3.mainScrollTop === 0, `切回记录页后主滚动区复位到顶部（实际 ${s3.mainScrollTop}）`, s3);
  ok(s3.tabsVisible === true, `顶部切换条回到可视区（top=${s3.tabsTop}）`, s3);
  ok(s3.recordBottomGap !== null && Math.abs(s3.recordBottomGap) <= 2, `记录页高度正好停在底栏上沿（差值 ${s3.recordBottomGap}px）`, s3);
  ok(s3.mainScrollable === false, '记录页外层不再产生可滚动溢出（顶栏不会被卷走）', s3);
  ok(s3.activeBar === '记录' && s3.sectionActive === '记录', '返回记录页后上下两处高亮都正确', s3);
  ok(!!mm && (r.errors || []).length === 0, '全程无 JS 报错', r.errors || grabErr);

  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  cleanup();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
