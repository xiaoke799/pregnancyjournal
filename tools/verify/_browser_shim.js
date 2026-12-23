/**
 * 浏览器 spawn 兼容层（临时，有明确退役条件）
 *
 * 【为什么存在】
 * 2026-12-08 12:04:53 本机 Edge 更新到 159.0.4402.43 后，启动器把浏览器进程分离出去、
 * 不继承 stdout ⇒ 所有 `spawn(msedge, [..., '--dump-dom', url])` 拿到的是空字符串
 * （exit 0、stderr 空）。11 个已注册套件 + 9 个诊断探针都是这个写法，
 * 一跑就齐刷「拿不到 DOM」的假红。
 *
 * 【做法】在本进程内接管 child_process.spawn：只当 **命令是 Edge/Chrome 且参数含 --dump-dom**
 * 时改走 CDP（tools/verify/_edge_dom.js）取渲染后的 DOM，把 DOM 当作子进程的 stdout 发出去，
 * 再补一个 close 事件。其余调用原样转给真实 spawn —— 不改变任何其它行为。
 *
 * 【边界】
 *   - 只拦 `--dump-dom`；`--screenshot=` / `--print-to-pdf=` 仍走真实浏览器（它们本来就能写文件）。
 *   - 拿不到 DOM ⇒ stderr 写入原因 + close(1)，套件按自己的断言判红，不会静默变成"页面为空"。
 *   - `PJ_NO_BROWSER_SHIM=1` 可关闭；`PJ_SHIM_SETTLE_MS` 可调等待（默认 8000）。
 *
 * 【退役条件】当所有套件都改成显式 `renderDom()`（显式优于隐式），删掉本文件与 _env 里的 require。
 * 详见 LESSONS L-063。
 */
const cp = require('child_process');
const { EventEmitter } = require('events');
const { renderDom } = require('./_edge_dom');

if (process.env.PJ_NO_BROWSER_SHIM === '1') {
  module.exports = { installed: false };
  return;
}

const BROWSER_RE = /msedge|chrome\.exe|chromium/i;
const origSpawn = cp.spawn;

/**
 * 探一下这个 URL 的页面里有没有 `DIAG` 探针。
 * 有 ⇒ 说明套件在等页面内脚本把结果写进 #DIAG，必须等它出现（各套件探针时长从 2.5s 到 60s 不等）；
 * 没有 ⇒ 只等 readyState + 很短 settle 就取 DOM，避免 14 页 × 长等待把套件拖成十几分钟。
 */
function peekHasDiag(url, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const req = require('http').get(url, { timeout: timeoutMs }, (res) => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d) => {
          buf += d;
          if (buf.includes('DIAG')) { finish(true); try { req.destroy(); } catch (e) { /* 忽略 */ } }
          if (buf.length > 300000) finish(false);
        });
        res.on('end', () => finish(buf.includes('DIAG')));
      });
      req.on('error', () => finish(false));
      req.on('timeout', () => { try { req.destroy(); } catch (e) { /* 忽略 */ } finish(false); });
    } catch (e) {
      finish(false);
    }
  });
}

/**
 * 等 DIAG 的上限：默认 75s；调用方用 `--virtual-time-budget=N` 声明了更长预算时，
 * 按预算放宽（+10s，封顶 6 分钟）。否则像「记录页全类型模拟」42 个类型真点一遍
 * （约 100~150s）会在 75s 被 shim 提前判超时，拿到不完整的 DOM 误当假红。
 */
function waitForDiagMs(argv) {
  const envMs = Number(process.env.PJ_SHIM_WAIT_MS);
  if (Number.isFinite(envMs) && envMs > 0) return envMs;
  const hit = argv.find((a) => typeof a === 'string' && a.startsWith('--virtual-time-budget='));
  const budget = hit ? parseInt(hit.split('=')[1], 10) : 0;
  if (Number.isFinite(budget) && budget > 0) return Math.max(75000, Math.min(360000, budget + 10000));
  return 75000;
}

function parseWindowSize(args) {
  const hit = args.find((a) => typeof a === 'string' && a.startsWith('--window-size='));
  if (!hit) return {};
  const [w, h] = hit.replace('--window-size=', '').split(',').map((n) => parseInt(n, 10));
  return { width: w || 430, height: h || 900 };
}

function pickUrl(args) {
  const pos = args.filter((a) => typeof a === 'string' && !a.startsWith('-'));
  return pos.length ? pos[pos.length - 1] : '';
}

/** 造一个足够像 ChildProcess 的假进程：套件只用 stdout/stderr 的 data 事件 + close + kill */
function makeFakeChild() {
  const child = new EventEmitter();
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  child.stdout = stdout;
  child.stderr = stderr;
  child.pid = -1;
  child.killed = false;
  child.exitCode = null;
  child.kill = () => { child.killed = true; child.exitCode = child.exitCode === null ? 0 : child.exitCode; };
  child.stdio = [null, stdout, stderr];
  child.spawnargs = [];
  return child;
}

cp.spawn = function patchedSpawn(command, args, options) {
  try {
    const cmd = String(command || '');
    const argv = Array.isArray(args) ? args : Array.isArray(options) ? args : [];
    const useDumpDom = argv.some((a) => a === '--dump-dom');
    if (!BROWSER_RE.test(cmd) || !useDumpDom) return origSpawn.apply(cp, arguments);

    const url = pickUrl(argv);
    if (!url) return origSpawn.apply(cp, arguments);

    const forceSettle = process.env.PJ_SHIM_SETTLE_MS;
    const size = parseWindowSize(argv);
    const child = makeFakeChild();
    child.spawnargs = [command, ...argv];

    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      child.exitCode = code;
      // 用 setImmediate：让调用方先把监听器挂上（spawn 是同步返回的）
      setImmediate(() => child.emit('close', code));
    };

    setImmediate(async () => {
      try {
        const hasDiag = await peekHasDiag(url);
        const settleMs = parseInt(forceSettle || (hasDiag ? '600' : '1200'), 10);
        const html = await renderDom(url, {
          width: size.width,
          height: size.height,
          settleMs,
          // 有 DIAG 探针就等它出现（探针内部最长 60s 兜底；长套件按 --virtual-time-budget 放宽）；没有就跳过
          waitFor: hasDiag ? "!!document.getElementById('DIAG')" : null,
          waitForTimeoutMs: hasDiag ? waitForDiagMs(argv) : 0,
        });
        if (child.killed) return finish(0);
        // 分块发出，模拟真实流（有些套件按 chunk 累积）
        const chunk = 64 * 1024;
        for (let i = 0; i < html.length; i += chunk) {
          child.stdout.emit('data', Buffer.from(html.slice(i, i + chunk), 'utf8'));
        }
        finish(0);
      } catch (e) {
        if (child.killed) return finish(0);
        child.stderr.emit('data', Buffer.from('[browser-shim] 取 DOM 失败: ' + e.message + '\n', 'utf8'));
        finish(1);
      }
    });

    return child;
  } catch (e) {
    return origSpawn.apply(cp, arguments);
  }
};

module.exports = { installed: true, patched: true };

// ---------------------------------------------------------------------------
// 自测：证明这套拦截「真的拦到、只拦该拦的、且等得到延迟内容」
// ---------------------------------------------------------------------------
if (require.main === module) {   // 直接运行即自测（运行器就是这样调它的）
  const http = require('http');
  const MINI = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

  const page = `<!doctype html><html><body><h1 id="k">before</h1>
<script>
setTimeout(function(){ document.getElementById('k').textContent = 'shim-ok'; }, 700);
</script></body></html>`;

  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page);
  });

  const runBrowser = (args) => new Promise((resolve) => {
    const bp = cp.spawn(MINI, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const wd = setTimeout(() => { try { bp.kill(); } catch (e) {} resolve(out + '[watchdog]'); }, 120000);
    bp.stdout.on('data', (d) => { out += d; });
    bp.stderr.on('data', (d) => { out += d; });
    bp.on('close', (code) => { clearTimeout(wd); resolve({ out, code }); });
    bp.on('error', () => { clearTimeout(wd); resolve({ out, code: -1 }); });
  });

  srv.listen(0, '127.0.0.1', async () => {
    const url = 'http://127.0.0.1:' + srv.address().port + '/p.html';
    let pass = 0;
    let fail = 0;
    const ok = (c, m) => { if (c) { pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  🔴 ' + m); } };

    try {
      // ① 拦截生效：dump-dom 调用必须拿到「延迟 700ms 之后」的 DOM
      const r1 = await runBrowser(['--headless=new', '--dump-dom', '--window-size=430,900', url]);
      ok(r1.code === 0 && r1.out.includes('shim-ok'), `dump-dom 调用被接管并取到延迟内容（len=${r1.out.length} code=${r1.code}）`);

      // ② 不误伤：不带 dump-dom 的普通调用仍交给真实 spawn
      const r2 = await new Promise((resolve) => {
        const c = cp.spawn(process.execPath, ['-e', 'console.log("plain-spawn-ok")'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let o = '';
        c.stdout.on('data', (d) => { o += d; });
        c.on('close', (code) => resolve({ o, code }));
      });
      ok(r2.code === 0 && /plain-spawn-ok/.test(r2.o), '非浏览器/非 dump-dom 调用原样转发，未被拦截');

      // ③ 截图路径不受影响（仍走真实浏览器写文件）
      const fs = require('fs');
      const os = require('os');
      const path2 = require('path');
      const png = path2.join(os.tmpdir(), 'shim_selftest_' + Date.now() + '.png');
      const r3 = await runBrowser(['--headless=new', '--screenshot=' + png, '--window-size=400,300', url]);
      // ⚠️ Edge 159 的启动器是分离的：close 事件早于文件落盘，必须轮询等它写出来
      let size = 0;
      for (let i = 0; i < 60; i++) {
        try { size = fs.statSync(png).size; } catch (e) { size = 0; }
        if (size > 1000) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      try { fs.unlinkSync(png); } catch (e) { /* 忽略 */ }
      ok(r3.code === 0 && size > 1000, `--screenshot 未被接管，仍由真实浏览器写出文件（${size}B）`);
    } finally {
      srv.close();
    }

    console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
    process.exitCode = fail ? 1 : 0;
  });
}
