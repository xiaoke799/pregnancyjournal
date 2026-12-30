// 文字被裁 / 内容被截断扫描：`overflow-x:hidden|clip` 且 `scrollWidth` 超出 `clientWidth`、
// 又没有省略号 —— 那就是「字被切掉半截」。
//
// ⚠️ 2026-12-10 两处修正（F1/F2，否则这份扫描自己就是骗局）：
//   ① **清单里必须是真路由**。旧版 14 条里有 9 条是假 hash（#/records、#/statistics、
//      #/diaries…），前端兜底路由把它们静默重定向回首页 ⇒ 56 组合里 40 条「CLIP」
//      全是首页同一个 div.countdown-card 的假阳性。现在改成三列：[页面名, 真 hash, 该页唯一根类名]，
//      并把清单静态校验进 verify_device_harness（逐页脚本的清单必须对上 router/index.ts）。
//   ② **绝对定位的装饰不算裁切**。首页三个 .orb 圆点 `position:absolute` 把
//      scrollWidth 撑到 526 vs clientWidth 484（恒定超 42px），可见文字一个字都没少。
//      判据改成：只有当「超出量大于装饰子节点自身探出的量」才算真裁切。
//
// 用法：node tools/device/text_clip_scan.js [宽...]   （默认 360 390 430 504）
// 前提：7799 目验桥在跑（round_check.sh BRIDGE 段会自愈），页面清单已对上真实路由。
const path = require('path');
const http = require('http');
const REPO = path.resolve(__dirname, '../..');
const { openSession } = require(path.join(REPO, 'tools/verify/_edge_dom'));
const BASE = process.env.PJ_BASE;
// 同 nine_pages：地址只从 PJ_BASE 读，源码里不写死内网地址（缺了就 fail-closed）
if (!BASE) {
  console.error('缺少站点地址：设 PJ_BASE=http://<NAS>:7799/（页面目验桥）');
  process.exit(2);
}

// 三列清单：页面名 / 真 hash（对齐 frontend/src/router/index.ts） / 该页唯一根类名
const PAGES = [
  ['首页', '#/', 'dashboard-view'], ['记录', '#/record', 'record-view'],
  ['统计', '#/stats', 'stats-view'], ['日记', '#/diary', 'diary-view'],
  ['相册', '#/album', 'album-view'], ['产检', '#/checkup-schedule', 'checkup-schedule-view'],
  ['饮食', '#/diet', 'diet-view'], ['清单', '#/checklist', 'checklist-view'],
  ['设置', '#/settings', 'settings-view'], ['运动指南', '#/exercise-guide', 'exercise-guide'],
  ['本周变化', '#/weekly-detail', 'weekly-detail-view'], ['用药补充', '#/dose-plan', 'dose-plan-view'],
  ['宫缩计时', '#/contraction-timer', 'contraction-timer'],
  ['胎动计数', '#/fetal-movement-counter', 'fetal-counter'],
];

const WIDTHS = process.argv.slice(2).map(Number).filter((n) => n > 0);
if (!WIDTHS.length) WIDTHS.push(360, 390, 430, 504);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url, method = 'GET', timeoutMs = 8000) => new Promise((res, rej) => {
  const req = http.request(url, { method, timeout: timeoutMs }, (r) => {
    let b = '';
    r.setEncoding('utf8');
    r.on('data', (d) => { b += d; });
    r.on('end', () => { if (r.statusCode >= 400) return rej(new Error('HTTP ' + r.statusCode)); try { res(JSON.parse(b)); } catch (e) { rej(new Error('非 JSON')); } });
  });
  req.on('error', rej);
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.end();
});

const PROBE = `
(() => {
  const cw = document.documentElement.clientWidth;
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const txt = (el.innerText || '').trim();
    if (!txt) continue;
    // 只看「直接装文字」的容器，避免父容器带着子元素重复报
    if (el.querySelector('input,textarea,svg,img')) continue;
    // 必须有自己的文字节点，纯布局容器不算
    let hasOwnText = false;
    for (const n of el.childNodes) { if (n.nodeType === 3 && String(n.nodeValue || '').trim()) { hasOwnText = true; break; } }
    if (!hasOwnText) continue;
    const cs = getComputedStyle(el);
    const ox = cs.overflowX;
    // 无障碍隐藏文本（.sr-only / 组件私有的 *-sr-only，如今日孕程表的 .today-sr-only：
    // 1px + clip）是给读屏器的，视觉上本就不展示，不算被裁（2026-12-30 真机误报）
    if (el.classList && Array.from(el.classList).some((c) => c === 'sr-only' || c.endsWith('-sr-only'))) continue;
    const isClip = ox === 'hidden' || ox === 'clip';
    if (!isClip) continue;
    const over = el.scrollWidth - el.clientWidth;
    if (over <= 2) continue;
    if (cs.textOverflow === 'ellipsis') continue;   // 有省略号是刻意截断
    // 装饰性绝对/固定定位子节点探出的宽度不算「文字被切」
    const r0 = el.getBoundingClientRect();
    let absOver = 0;
    for (const d of el.querySelectorAll('*')) {
      const dp = getComputedStyle(d).position;
      if (dp !== 'absolute' && dp !== 'fixed') continue;
      absOver = Math.max(absOver, Math.round(d.getBoundingClientRect().right - r0.right));
    }
    if (absOver > 2 && over <= absOver + 4) continue;
    const r = el.getBoundingClientRect();
    let tag = el.tagName.toLowerCase();
    if (typeof el.className === 'string' && el.className.trim()) tag += '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.');
    out.push({ sel: tag, over, absOver, w: Math.round(r.width), sw: el.scrollWidth, txt: txt.slice(0, 24), lh: cs.lineHeight, ws: cs.whiteSpace });
  }
  return { cw, n: out.length, list: out.slice(0, 10) };
})()
`;

const LANDED = (hash, rootCls) => `(() => ({
  hash: location.hash,
  root: !!document.querySelector('.${rootCls}'),
  dashboard: !!document.querySelector('.dashboard-view'),
}))()`;

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiters = new Map(); }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', () => res(), { once: true });
      ws.addEventListener('error', () => rej(new Error('ws fail')), { once: true });
    });
    const c = new Cdp(ws);
    ws.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && c.waiters.has(msg.id)) { const w = c.waiters.get(msg.id); c.waiters.delete(msg.id); w(msg); }
    });
    return c;
  }
  send(method, params = {}, timeoutMs = 20000) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.waiters.delete(id); rej(new Error('cdp timeout ' + method)); }, timeoutMs);
      this.waiters.set(id, (msg) => { clearTimeout(t); if (msg.error) rej(new Error(method + ': ' + msg.error.message)); else res(msg.result); });
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.text || 'exception'));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

(async () => {
  const s = await openSession({ width: 420, height: 900, settleMs: 1500 });
  console.log(`edge port=${s.port}`);
  let bad = 0, total = 0;
  try {
    for (const w of WIDTHS) {
      console.log(`\n===== CSS ${w} =====`);
      for (const [name, hash, rootCls] of PAGES) {
        let t;
        try { t = await getJson(`http://127.0.0.1:${s.port}/json/new?${encodeURIComponent('about:blank')}`, 'PUT', 10000); } catch (e) { console.log(`NEWTAB_ERR ${name}`); bad++; continue; }
        const cdp = await Cdp.connect(t.webSocketDebuggerUrl);
        try {
          await cdp.send('Page.enable');
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
          await cdp.send('Page.navigate', { url: BASE + hash }, 30000);
          const t0 = Date.now();
          let st = '';
          while (Date.now() - t0 < 25000) {
            try { st = await cdp.evaluate('document.readyState'); } catch (e) { st = ''; }
            if (st === 'complete') break;
            await sleep(150);
          }
          await sleep(1500);
          // 🔴 先证明真的到了这一页：兜底路由会把假 hash 静默重定到首页
          const landed = await cdp.evaluate(LANDED(hash, rootCls));
          if (!landed.root || landed.hash !== hash) {
            console.log(`❌ 落错页面 ${name} ${hash} → hash=${landed.hash} root=${landed.root}${landed.dashboard ? '（被兜底路由送回首页）' : ''}`);
            bad++; continue;
          }
          total++;
          const m = await cdp.evaluate(PROBE);
          if (m.n) bad++;
          console.log(`${m.n ? 'CLIP' : 'ok  '}  ${name} cw=${m.cw} clipped=${m.n}`);
          for (const o of m.list) console.log(`        ${o.sel} over=${o.over} abs=${o.absOver} w=${o.w} sw=${o.sw} ws=${o.ws} "${o.txt}"`);
        } catch (e) {
          console.log(`ERR ${name} ${String(e.message).slice(0, 60)}`);
          bad++;
        } finally {
          cdp.close();
          try { await getJson(`http://127.0.0.1:${s.port}/json/close/${t.id}`, 'GET', 3000); } catch (e) { /* ignore */ }
        }
      }
    }
  } finally {
    try { await s.close(); } catch (e) { /* ignore */ }
  }
  console.log(`\n合计 ${PAGES.length} 页 × ${WIDTHS.length} 宽 = ${total} 组合（其中落错页/异常 ${bad}）`);
  process.exit(bad ? 1 : 0);
})();
