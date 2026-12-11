/**
 * 无头 Edge 取 DOM 的唯一入口（CDP 版）
 *
 * 【为什么不能用 --dump-dom 了】
 * 2026-12-08 12:04:53 这台机器上的 Edge 自动更新到 159.0.4402.43 之后，
 * 启动器 `msedge.exe` 会把真正的浏览器进程**分离出去**：父进程立刻退出、
 * 不继承 stdout/stderr。于是 `--dump-dom` 的输出全丢 —— execFileSync/spawn
 * 拿回来的是空字符串，exit code 还是 0（不报错，只是静默失明）。
 * 实测同一台机器上 `--screenshot=` / `--print-to-pdf=` 仍能写出文件，
 * `--remote-debugging-port` 仍能起引擎，说明**浏览器没坏，只是取 stdout 这条路坏了**。
 * 后果：verify_render 与另外 20 多个套件全部变成「拿不到 DOM」的假红，
 * 而假红会把真缺陷淹没，所以必须换取 DOM 的通道。
 *
 * 【做法】起 `--remote-debugging-port` + `--user-data-dir=<临时>` 的无头 Edge，
 * 用 CDP（Node 22 自带全局 WebSocket，零依赖）新建 target、等页面 readyState=complete、
 * 再停 `settleMs` 让动态 import 与接口请求落地，最后 Runtime.evaluate 取 outerHTML。
 *
 * 【纪律】
 *   - 只自测、只取 DOM，不改被测页面。
 *   - 浏览器按 target 复用：一个浏览器进程服务一整个套件，不逐页重启（省 1.5s/页）。
 *   - 关闭走 Browser.close，再按 profile 目录兜底清场；临时目录留在 os.tmpdir()。
 *
 * 用法：
 *   const { openSession, renderDom } = require('./_edge_dom');
 *   const s = await openSession();
 *   const html = await s.render('http://127.0.0.1:38521/app/pregnancyjournal/#/album');
 *   await s.close();
 *   // 或者一次性：const html = await renderDom(url);
 *
 * 自测：node tools/verify/_edge_dom.js --selftest
 */
const { spawn } = require('child_process');
const net = require('net');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findEdge() {
  for (const p of EDGE_CANDIDATES) {
    try { if (fs.existsSync(p)) return p; } catch (e) { /* 忽略 */ }
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * waitFor 超时时抓一份「现场」：地址、就绪状态、body 前 400 字。
 * 为什么：只写「没等到 #DIAG」三种完全不同的原因（页面压根没加载 / 加载了但脚本抛错 /
 * 等错了页面）都长一个样，修法相反；2026-12-11 21:50 全量跑里
 * 记录页统计异步那套就这么红过一次，日志里除了超时没有任何线索。
 */
async function domSnapshot(cdp) {
  try {
    const s = await cdp.evaluate(`(function () {
      try {
        return JSON.stringify({
          href: location.href,
          state: document.readyState,
          body: (document.body ? document.body.innerHTML : '').replace(/\\s+/g, ' ').slice(0, 400)
        });
      } catch (e) { return 'diag fail: ' + e.message; }
    })()`);
    return String(s || '').slice(0, 600);
  } catch (e) {
    return 'diag fail: ' + e.message;
  }
}

/** 极简 HTTP JSON 客户端（CDP 的 /json/* 端点就够用） */
function httpJson(url, method = 'GET', timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, timeout: timeoutMs }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode}: ${buf.slice(0, 120)}`));
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error(`非 JSON 响应: ${buf.slice(0, 120)}`)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('HTTP 超时')));
    req.end();
  });
}

async function waitBrowser(port, timeoutMs = 30000) {
  const start = Date.now();
  let lastErr = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await httpJson(`http://127.0.0.1:${port}/json/version`, 'GET', 3000);
      if (v && v.webSocketDebuggerUrl) return v;
    } catch (e) {
      lastErr = e.message;
    }
    await sleep(200);
  }
  throw new Error(`浏览器没起来（端口 ${port}）：${lastErr}`);
}

/** 一页 CDP 会话（单 target） */
class PageCDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.closed = false;
    this.ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch (e) { return; }
      if (m.id && this.pending.has(m.id)) {
        const { res, rej, timer } = this.pending.get(m.id);
        this.pending.delete(m.id);
        clearTimeout(timer);
        if (m.error) rej(new Error(`${m.error.message} (${m.error.code})`));
        else res(m.result);
      }
      // 事件不需要逐个消费：本工具用轮询 readyState，避免漏事件
    });
    this.ws.addEventListener('close', () => { this.closed = true; });
  }

  ready(timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('WebSocket 连接超时')), timeoutMs);
      this.ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
      this.ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('WebSocket 连接失败')); }, { once: true });
    });
  }

  send(method, params = {}, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('WebSocket 已关闭'));
      const id = ++this.id;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`CDP 超时: ${method}`)); }
      }, timeoutMs);
      this.pending.set(id, { res: resolve, rej: reject, timer });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { this.pending.delete(id); clearTimeout(timer); reject(e); }
    });
  }

  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) throw new Error(`页面内报错: ${r.exceptionDetails.text || ''}`);
    return r && r.result ? r.result.value : undefined;
  }

  close() {
    try { this.ws.close(); } catch (e) { /* 忽略 */ }
  }
}

function killByProfile(profileDir) {
  // 启动器分离后拿不到 pid，只能按命令行里的 profile 路径兜底清场
  try {
    const { execFileSync } = require('child_process');
    const ps = [
      'Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | ' +
      `Where-Object { $_.CommandLine -like '*${profileDir.replace(/\\/g, '\\\\')}*' } | ` +
      'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
    ].join('');
    execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000, stdio: 'ignore' });
  } catch (e) { /* 尽力而为 */ }
}

/**
 * 打开一个可复用的渲染会话。
 * @param {{width?:number,height?:number,settleMs?:number}} opts
 */
async function openSession(opts = {}) {
  const edge = findEdge();
  if (!edge) throw new Error('找不到 Edge（' + EDGE_CANDIDATES.join(' / ') + '）');

  const width = opts.width || 420;
  const height = opts.height || 900;
  const settleMs = typeof opts.settleMs === 'number' ? opts.settleMs : 2500;
  const profileDir = path.join(os.tmpdir(), 'pj_edge_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  const port = await freePort();

  const args = [
    // ⚠️ 用新版 headless：这一点与旧文档相反 —— 旧版 --headless 在 Edge 159 里
    //    连进程都分离出去（见文件头说明），只有 CDP 通道是可靠的。
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--mute-audio',
    `--window-size=${width},${height}`,
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profileDir,
    'about:blank',
  ];

  const proc = spawn(edge, args, { stdio: 'ignore', windowsHide: true });
  let exited = false;
  proc.on('exit', () => { exited = true; });
  proc.on('error', () => { exited = true; });

  let version;
  try {
    version = await waitBrowser(port);
  } catch (e) {
    killByProfile(profileDir);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (err) { /* 忽略 */ }
    throw e;
  }

  const base = `http://127.0.0.1:${port}`;
  let closed = false;

  return {
    port,
    edge,
    browserVersion: version.Browser || '',
    settleMs,

    /** 渲染一个 URL，返回渲染后的完整 HTML；拿不到就抛错（不静默返回空串） */
    async render(url, perPage = {}) {
      const settle = typeof perPage.settleMs === 'number' ? perPage.settleMs : settleMs;
      const navTimeout = perPage.timeoutMs || 45000;

      let target;
      try {
        target = await httpJson(`${base}/json/new?${encodeURIComponent(url)}`, 'PUT', 10000);
      } catch (e) {
        throw new Error(`开新标签失败: ${e.message}`);
      }
      if (!target || !target.webSocketDebuggerUrl) throw new Error('开新标签没拿到 webSocketDebuggerUrl');

      const cdp = new PageCDP(target.webSocketDebuggerUrl);
      try {
        await cdp.ready();
        await cdp.send('Page.enable');
        // 等 readyState=complete（不靠事件，避免连接时机差异漏事件）
        const start = Date.now();
        let state = '';
        while (Date.now() - start < navTimeout) {
          try { state = await cdp.evaluate('document.readyState'); } catch (e) { state = ''; }
          if (state === 'complete') break;
          await sleep(150);
        }
        if (state !== 'complete') throw new Error(`页面一直没到 complete（最后状态 ${state || '未知'}）`);

        // waitFor：在页面里轮询一个表达式，直到为真 —— 比「盲等 N 秒」可靠。
        // 固定等待在机器忙时必然假红（记录页统计那套就栽过：echarts 已到、数据没回）。
        let waited = 0;
        if (perPage.waitFor) {
          const wf = perPage.waitFor;
          const wfTimeout = perPage.waitForTimeoutMs || 20000;
          while (waited < wfTimeout) {
            let hit = false;
            try { hit = !!(await cdp.evaluate(wf)); } catch (e) { hit = false; }
            if (hit) break;
            await sleep(150);
            waited += 150;
          }
          if (waited >= wfTimeout) throw new Error(`waitFor 超时（${wfTimeout}ms）：${wf}｜${await domSnapshot(cdp)}`);
        }

        if (settle > 0) await sleep(settle);   // 留给动态 import 与接口请求
        const html = await cdp.evaluate('document.documentElement.outerHTML');
        if (typeof html !== 'string' || !html.length) throw new Error('取回的 DOM 是空的');
        return html;
      } finally {
        cdp.close();
        try { await httpJson(`${base}/json/close/${target.id}`, 'GET', 3000); } catch (e) { /* 忽略 */ }
        if (exited) { /* 浏览器已退出，无需再管 */ }
      }
    },

    /**
     * 在页面里执行一段表达式并取回结果（用于读 computed style / localStorage 这类 render 拿不到的东西）。
     * 与 render 共用同一条「新标签 + 等 complete + settle」路径，避免两套时序。
     */
    async probe(url, expression, perPage = {}) {
      const settle = typeof perPage.settleMs === 'number' ? perPage.settleMs : settleMs;
      const navTimeout = perPage.timeoutMs || 45000;
      let target;
      try {
        target = await httpJson(`${base}/json/new?${encodeURIComponent(url)}`, 'PUT', 10000);
      } catch (e) {
        throw new Error(`开新标签失败: ${e.message}`);
      }
      if (!target || !target.webSocketDebuggerUrl) throw new Error('开新标签没拿到 webSocketDebuggerUrl');
      const cdp = new PageCDP(target.webSocketDebuggerUrl);
      try {
        await cdp.ready();
        await cdp.send('Page.enable');
        const start = Date.now();
        let state = '';
        while (Date.now() - start < navTimeout) {
          try { state = await cdp.evaluate('document.readyState'); } catch (e) { state = ''; }
          if (state === 'complete') break;
          await sleep(150);
        }
        if (state !== 'complete') throw new Error(`页面一直没到 complete（最后状态 ${state || '未知'}）`);
        if (settle > 0) await sleep(settle);
        return await cdp.evaluate(expression);
      } finally {
        cdp.close();
        try { await httpJson(`${base}/json/close/${target.id}`, 'GET', 3000); } catch (e) { /* 忽略 */ }
      }
    },

    /**
     * 截一张图存到 filePath（视觉取证用）。
     *
     * 为什么不用 `msedge --screenshot=<file>`：那条路和 `--dump-dom` 同一个坑 ——
     * Edge 159 把浏览器进程分离出去，父进程等到的是「已退出」而不是「已写盘」，
     * 只能靠 sleep 猜，截图时有时无。走 CDP 的 Page.captureScreenshot 是同步应答，
     * 写完再用 fs.statSync 复核文件大小，拿不到就抛错（不静默产出 0 字节）。
     */
    async capture(url, filePath, perPage = {}) {
      const settle = typeof perPage.settleMs === 'number' ? perPage.settleMs : settleMs;
      const navTimeout = perPage.timeoutMs || 45000;
      let target;
      try {
        target = await httpJson(`${base}/json/new?${encodeURIComponent(url)}`, 'PUT', 10000);
      } catch (e) {
        throw new Error(`开新标签失败: ${e.message}`);
      }
      if (!target || !target.webSocketDebuggerUrl) throw new Error('开新标签没拿到 webSocketDebuggerUrl');

      const cdp = new PageCDP(target.webSocketDebuggerUrl);
      try {
        await cdp.ready();
        await cdp.send('Page.enable');
        const start = Date.now();
        let state = '';
        while (Date.now() - start < navTimeout) {
          try { state = await cdp.evaluate('document.readyState'); } catch (e) { state = ''; }
          if (state === 'complete') break;
          await sleep(150);
        }
        if (state !== 'complete') throw new Error(`页面一直没到 complete（最后状态 ${state || '未知'}）`);

        if (perPage.waitFor) {
          const wf = perPage.waitFor;
          const wfTimeout = perPage.waitForTimeoutMs || 20000;
          const deadline = Date.now() + wfTimeout;
          let hit = false;
          while (Date.now() < deadline) {
            try { hit = !!(await cdp.evaluate(wf)); } catch (e) { hit = false; }
            if (hit) break;
            await sleep(150);
          }
          if (!hit) throw new Error(`waitFor 超时（${wfTimeout}ms）：${wf}｜${await domSnapshot(cdp)}`);
        }

        if (settle > 0) await sleep(settle);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (!shot || typeof shot.data !== 'string' || !shot.data.length) {
          throw new Error('captureScreenshot 没返回数据');
        }
        fs.writeFileSync(filePath, Buffer.from(shot.data, 'base64'));
        const size = fs.statSync(filePath).size;
        // 判「真出了图」靠魔数 + IHDR 尺寸，不靠字节数阈值：
        // 纯色 420×900 的 PNG 只有 ~5KB，按 10KB 判会把正常图判成空图（实测踩过）。
        const buf = fs.readFileSync(filePath);
        const isPng = buf.length > 33 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        const w = isPng ? buf.readUInt32BE(16) : 0;
        const h = isPng ? buf.readUInt32BE(20) : 0;
        if (!isPng) throw new Error(`截图不是 PNG（${size} 字节）`);
        if (w < 200 || h < 200) throw new Error(`截图尺寸异常 ${w}×${h}`);
        return { size, width: w, height: h };
      } finally {
        cdp.close();
        try { await httpJson(`${base}/json/close/${target.id}`, 'GET', 3000); } catch (e) { /* 忽略 */ }
      }
    },

    async close() {
      if (closed) return;
      closed = true;
      try {
        const bws = new WebSocket(version.webSocketDebuggerUrl);
        const b = new PageCDP(version.webSocketDebuggerUrl);
        await b.ready(5000).catch(() => {});
        await b.send('Browser.close', {}, 5000).catch(() => {});
        b.close();
        try { bws.close(); } catch (e) { /* 忽略 */ }
      } catch (e) { /* 忽略 */ }
      await sleep(300);
      killByProfile(profileDir);
      try { proc.kill('SIGKILL'); } catch (e) { /* 忽略 */ }
      for (let i = 0; i < 5; i++) {
        try { fs.rmSync(profileDir, { recursive: true, force: true }); break; } catch (e) { await sleep(200); }
      }
    },
  };
}

/** 一次性取一个 URL 的 DOM（内部自己开关会话） */
async function renderDom(url, opts = {}) {
  const s = await openSession(opts);
  try {
    return await s.render(url, opts);
  } finally {
    await s.close();
  }
}

module.exports = { findEdge, openSession, renderDom, EDGE_CANDIDATES };

// ---------------------------------------------------------------------------
// 自测：证明这条通道能拿到 **JS 执行之后** 的 DOM（而不只是原始 HTML）
// ---------------------------------------------------------------------------
if (require.main === module && process.argv.includes('--selftest')) {
  (async () => {
    const edge = findEdge();
    if (!edge) { console.log('⚠️ 找不到 Edge，自测跳过'); process.exit(0); }

    const body = [
      '<!doctype html><html><body><h1 id="k">before-js</h1>',
      '<script>document.getElementById("k").textContent = "after-js";</script>',
      '</body></html>',
    ].join('');
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const url = `http://127.0.0.1:${port}/`;

    let failures = 0;
    let session;
    try {
      session = await openSession({ settleMs: 500 });
      console.log(`浏览器：${session.browserVersion}（CDP 端口 ${session.port}）`);

      const html = await session.render(url);
      const hasJs = /after-js/.test(html);
      console.log(`${hasJs ? '✅' : '❌'} http 页面取回 ${html.length} 字符，且包含 JS 执行后的内容`);
      if (!hasJs) failures++;

      // 同一会话连取两次，确认 target 复用不会串页
      const html2 = await session.render('data:text/html,<h1 id=x>second</h1>');
      const ok2 = /second/.test(html2) && !/after-js/.test(html2);
      console.log(`${ok2 ? '✅' : '❌'} 同会话第二个页面独立（${html2.length} 字符）`);
      if (!ok2) failures++;

      // settleMs 必须真的等得到「延迟写入」的内容 ——
      // 记录页统计那种「echarts 已加载、数据还没回」的采样竞态，靠的就是这一条。
      const delayed = '<!doctype html><html><body><div id="d">pending</div>' +
        '<script>setTimeout(function(){document.getElementById("d").textContent="settled";}, 600);</script>' +
        '</body></html>';
      const delayedUrl = 'data:text/html,' + encodeURIComponent(delayed);
      const html3 = await session.render(delayedUrl, { settleMs: 1200 });
      const ok3 = /settled/.test(html3);
      console.log(`${ok3 ? '✅' : '❌'} settleMs 等得到延迟 600ms 才写入的内容（${html3.length} 字符）`);
      if (!ok3) failures++;

      // 截图取证：必须真出 PNG（有字节、有魔数），不能是「写了 0 字节的空文件」。
      const shotFile = path.join(os.tmpdir(), 'pj_edge_selftest_' + Date.now() + '.png');
      const shot = await session.capture('data:text/html,' +
        encodeURIComponent('<!doctype html><body style="margin:0;background:#4a90d9;height:900px">' +
          '<h1 style="color:#fff">shot</h1></body>'), shotFile, { settleMs: 500 });
      const size = fs.statSync(shotFile).size;
      const isPng = size > 33 && shot.width >= 300 && shot.height >= 600;
      console.log(`${isPng ? '✅' : '❌'} 截图落盘 ${size} 字节 / ${shot.width}×${shot.height}（${path.basename(shotFile)}）`);
      if (!isPng) failures++;
      try { fs.unlinkSync(shotFile); } catch (e) { /* 忽略 */ }
    } catch (e) {
      console.log('❌ 自测异常: ' + e.message);
      failures++;
    } finally {
      if (session) await session.close();
      srv.close();
    }
    console.log(failures ? `\n结果：${failures} 项失败` : '\n结果：4 项全部通过');
    process.exit(failures ? 1 : 0);
  })();
}
