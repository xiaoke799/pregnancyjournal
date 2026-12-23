/**
 * 真机宽度扫描：14 页 × 多档 CSS 宽度，查「横向溢出」与「文字被裁」
 *
 * 【为什么要有它】
 * 2026-12-09 18:40 那轮修完产检页操作栏，报告里写着「真实手机 390~430px 下没验过」——
 * 可 headless 的 `--window-size=300` 出来 clientWidth 还是 504（有最小窗口尺寸），
 * 也就是说「换个宽度再看一眼」这件事，光改参数是做不到的。
 * 这轮实测确认：必须走 CDP `Emulation.setDeviceMetricsOverride` 才能真正改到 CSS 宽度。
 *
 * 【查什么】
 *   ① 横向溢出：body 的 scrollWidth 超出 clientWidth，或元素左右越界（被祖先裁掉的不算）。
 *      注意 `.orb*` 是首页卡片故意出血的装饰光斑（absolute + blur + 父级 overflow:hidden），
 *      属于设计，不是缺陷 —— 显式排除，别让它把真问题淹没。
 *   ② 文字被裁：overflow-x: hidden/clip 且 scrollWidth 超出 clientWidth，又没有 text-overflow: ellipsis
 *      的文本容器 —— 那是「半个字被切掉」，渲染套件查不出来（DOM 在、文字在）。
 *      2026-12-09 20:40 就是靠这条抓到设置页两处：加签密钥 placeholder 整句被切、恢复码输入框被挤到 71px。
 *
 * 【前提】7799 目验桥在跑（round_check.sh 的 BRIDGE 段会自愈拉起）。
 * 【用法】node tools/device/width_scan.js [--widths=360,390,430,504] [--base=http://192.168.1.x:7799/]
 *        退出码：0 无问题 / 1 有问题 / 2 前置不满足
 */
const path = require('path');
const http = require('http');
const fs = require('fs');

const { openSession } = require('../verify/_edge_dom');

const ARG = process.argv.slice(2);
const BASE = (ARG.find((a) => a.startsWith('--base=')) || '').slice('--base='.length) || process.env.PJ_BASE;
// 地址不写死（同 nine_pages）：源码里不出现内网地址，缺了就 fail-closed
if (!BASE) {
  console.error('缺少站点地址：传 --base=http://<NAS>:7799/ 或设 PJ_BASE');
  process.exit(2);
}
const WIDTHS = ((ARG.find((a) => a.startsWith('--widths=')) || '').slice('--widths='.length) || '360,390,430,504')
  .split(',').map(Number).filter((n) => n > 0);

// ⚠️ 2026-12-09 22:40 修：此前 14 条里有 8 条 hash 根本不是真路由
//   （records / statistics / diaries / checklists / exercise / weekly / medication /
//    contractions / fetal-movements）。前端有兜底路由 `/:pathMatch(.*)*` → redirect 首页，
//   所以那 8 页每次都是「静默渲染成首页」然后判绿 —— 覆盖度虚高，结论是假的。
//   现在三列：页面名 / 真路由 hash / 该页唯一的根类名（用来证明「真的到了这一页」）。
//   hash 一律对齐 frontend/src/router/index.ts；verify_device_harness 有静态护栏比对两者。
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url, method = 'GET', timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, timeout: timeoutMs }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode + ': ' + buf.slice(0, 80)));
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('非 JSON 响应: ' + buf.slice(0, 80))); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('HTTP 超时')));
    req.end();
  });
}

/** 极简 CDP 客户端：只要 evaluate / captureScreenshot，零依赖（Node 22 自带 WebSocket） */
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiters = new Map(); }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', () => res(), { once: true });
      ws.addEventListener('error', () => rej(new Error('WebSocket 连接失败')), { once: true });
    });
    const c = new Cdp(ws);
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && c.waiters.has(msg.id)) { const w = c.waiters.get(msg.id); c.waiters.delete(msg.id); w(msg); }
    });
    return c;
  }
  send(method, params = {}, timeoutMs = 20000) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiters.delete(id); reject(new Error('CDP 超时 ' + method)); }, timeoutMs);
      this.waiters.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) reject(new Error(method + ': ' + msg.error.message));
        else resolve(msg.result);
      });
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('求值异常: ' + (r.exceptionDetails.text || ''));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (e) { /* 忽略 */ } }
}

const PROBE = `
(() => {
  const cw = document.documentElement.clientWidth;
  const DECOR = ['orb'];           // 装饰性出血光斑，父级 overflow:hidden 是设计
  const isDecor = (el) => DECOR.some((c) => el.classList && el.classList.contains(c));
  // 无障碍隐藏文本（.sr-only / clip 1px）视觉上不展示，不算溢出/被裁/窄列
  const isSrOnly = (el) => {
    if (el.classList && el.classList.contains('sr-only')) return true;
    const cs = getComputedStyle(el);
    if (cs.clip !== 'rect(0px, 0px, 0px, 0px)' && cs.clipPath !== 'inset(50%)') return false;
    const r = el.getBoundingClientRect();
    return r.width <= 1 && r.height <= 1;
  };
  const clippedByAncestor = (el) => {
    let p = el.parentElement;
    while (p && p !== document.documentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') return true;
      p = p.parentElement;
    }
    return false;
  };
  const nameOf = (el) => {
    let tag = el.tagName.toLowerCase();
    if (typeof el.className === 'string' && el.className.trim()) {
      tag += '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.');
    }
    return tag;
  };

  const overflow = [];
  for (const el of document.querySelectorAll('body *')) {
    if (isDecor(el) || isSrOnly(el)) continue;
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= cw + 1 && r.left >= -1) continue;
    if (clippedByAncestor(el)) continue;
    overflow.push({ sel: nameOf(el), l: Math.round(r.left), r: Math.round(r.right), txt: (el.innerText || '').trim().slice(0, 16) });
  }

  const clipped = [];
  for (const el of document.querySelectorAll('body *')) {
    if (isDecor(el) || isSrOnly(el)) continue;
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const cs = getComputedStyle(el);
    const ox = cs.overflowX;
    if (ox !== 'hidden' && ox !== 'clip') continue;
    if (cs.textOverflow === 'ellipsis') continue;              // 有省略号是刻意截断
    // 只量「自己的直接文字节点」：用 Range 取每段文字的实际矩形，
    // 和元素 padding box 的右边比。这样首页卡片里那些绝对定位的装饰光斑（.orb）
    // 撑大的 scrollWidth 就不会被误判成「文字被裁」。
    const right = el.getBoundingClientRect().right - (parseFloat(cs.paddingRight) || 0);
    let worst = 0; let sample = '';
    for (const node of el.childNodes) {
      if (node.nodeType !== 3) continue;
      const t = node.textContent.trim();
      if (!t) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width === 0 || rect.height === 0) continue;
        const over = rect.right - right;
        if (over > 2 && over > worst) { worst = over; sample = t.slice(0, 24); }
      }
    }
    if (worst > 0) {
      clipped.push({ sel: nameOf(el), over: Math.round(worst), sw: el.scrollWidth, cw: el.clientWidth, txt: sample });
    }
  }

  // ③ 窄列：整段文字（≥30 字）被挤在 <180px 的列里，而它的父容器明明有 ≥300px ——
  //    不会被裁（字都换行了），但会变成「一字一行」，和图形上的「挤扁」一样是布局缺陷。
  const narrow = [];
  for (const el of document.querySelectorAll('body *')) {
    if (isDecor(el) || isSrOnly(el)) continue;
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    if (own.length < 30) continue;
    const w = el.clientWidth;
    if (w <= 0 || w >= 180) continue;
    // 和「页面本身有多宽」比，而不是只看父级：被挤的是整段正文，它的父级（卡片正文列）
    // 本身就只有 150px，用父级门槛筛会把真问题漏掉（第一版就是这么漏的）。
    if (document.documentElement.clientWidth < 340) continue;
    // 再要求「已经折成 ≥3 行」：短值（版本号、路径）窄一点不影响可读，
    // 整段说明被折成一字一行才是缺陷。
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 16;
    if (el.getBoundingClientRect().height < lh * 2.8) continue;
    narrow.push({ sel: nameOf(el), w, pw: el.parentElement ? el.parentElement.clientWidth : 0, txt: own.slice(0, 20) });
  }

  return {
    cw,
    bodyOverflow: document.documentElement.scrollWidth - cw,
    overflow: overflow.slice(0, 8), overflowTotal: overflow.length,
    clipped: clipped.slice(0, 8), clippedTotal: clipped.length,
    narrow: narrow.slice(0, 6), narrowTotal: narrow.length,
  };
})()
`;

/**
 * 自检：在真机页面上塞三种人造元素，验证判据「该红的红、该绿的绿」
 *   ① 被裁文字（width 60 + nowrap 长句）→ 必须报「被裁」
 *   ② 越界元素（绝对定位出屏、无祖先裁剪）→ 必须报「越界」
 *   ③ 装饰光斑（class=orb 出界 + 父级 overflow:hidden）→ 必须不报（否则真问题会被淹没）
 */
async function selftest(session) {
  const w = 360;
  let target;
  try {
    target = await getJson(`http://127.0.0.1:${session.port}/json/new?${encodeURIComponent('about:blank')}`, 'PUT', 10000);
  } catch (e) {
    console.log('自检：开标签失败 ' + e.message);
    return false;
  }
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: BASE + '#/settings' }, 30000);
    const t0 = Date.now();
    let state = '';
    while (Date.now() - t0 < 25000) {
      try { state = await cdp.evaluate('document.readyState'); } catch (e) { state = ''; }
      if (state === 'complete') break;
      await sleep(150);
    }
    await sleep(1200);
    await cdp.evaluate(`(() => {
      const clip = document.createElement('div');
      clip.className = '__pj_clip_probe';
      clip.style.cssText = 'position:absolute;left:8px;top:8px;width:60px;overflow:hidden;white-space:nowrap;font-size:14px;';
      clip.textContent = '这是一段一定会被裁掉的文字';
      document.body.appendChild(clip);

      const wide = document.createElement('div');
      wide.className = '__pj_overflow_probe';
      wide.style.cssText = 'position:absolute;left:0;top:80px;width:' + (document.documentElement.clientWidth + 40) + 'px;height:20px;';
      document.body.appendChild(wide);

      const box = document.createElement('div');
      box.style.cssText = 'position:absolute;left:0;top:140px;width:200px;height:100px;overflow:hidden;';
      const orb = document.createElement('span');
      orb.className = 'orb orb-1';
      orb.style.cssText = 'position:absolute;left:120px;top:0;width:140px;height:100px;';
      box.appendChild(orb);
      document.body.appendChild(box);
      const sr = document.createElement('span');
      sr.className = 'sr-only';
      sr.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;';
      sr.textContent = '无障碍隐藏标题';
      document.body.appendChild(sr);
      return true;
    })()`);
    await sleep(400);
    const m = await cdp.evaluate(PROBE);
    const sawClip = m.clippedTotal > 0 && m.clipped.some((c) => String(c.sel).includes('__pj_clip_probe'));
    const sawOverflow = m.overflowTotal > 0 && m.overflow.some((o) => String(o.sel).includes('__pj_overflow_probe'));
    const orbQuiet = ![...m.overflow, ...m.clipped].some((x) => String(x.sel).includes('orb'));
    const srQuiet = ![...m.overflow, ...m.clipped].some((x) => String(x.sel).includes('sr-only'));
    console.log(`自检 ${w}px：被裁判据=${sawClip ? '红✓' : '绿✗'} 越界判据=${sawOverflow ? '红✓' : '绿✗'} 装饰光斑=${orbQuiet ? '未报✓' : '误报✗'} 无障碍隐藏=${srQuiet ? '未报✓' : '误报✗'}`);
    return sawClip && sawOverflow && orbQuiet && srQuiet;
  } finally {
    cdp.close();
    try { await getJson(`http://127.0.0.1:${session.port}/json/close/${target.id}`, 'GET', 3000); } catch (e) { /* 忽略 */ }
  }
}

(async () => {
  const SELFTEST_ONLY = ARG.includes('--selftest');
  let session;
  try {
    session = await openSession({ width: 420, height: 900, settleMs: 1500 });
  } catch (e) {
    console.log('前置不满足：起不了无头 Edge（' + e.message + '）');
    process.exit(2);
  }
  console.log(`无头 Edge ${session.browserVersion}，端口 ${session.port}；宽度档位 ${WIDTHS.join('/')}`);

  let selfOk = true;
  try {
    selfOk = await selftest(session);
  } catch (e) {
    selfOk = false;
    console.log('自检异常：' + e.message);
  }
  console.log(`SELFTEST=${selfOk ? 'PASS' : 'FAIL'}`);

  if (SELFTEST_ONLY) {
    try { await session.close(); } catch (e) { /* 忽略 */ }
    process.exit(selfOk ? 0 : 1);
  }

  let bad = 0;
  const rows = [];
  try {
    for (const w of WIDTHS) {
      for (const [name, hash, rootCls] of PAGES) {
        let target;
        try {
          target = await getJson(`http://127.0.0.1:${session.port}/json/new?${encodeURIComponent('about:blank')}`, 'PUT', 10000);
        } catch (e) {
          console.log(`开标签失败 ${name}@${w}：${e.message}`);
          bad++;
          continue;
        }
        const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
        try {
          await cdp.send('Page.enable');
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
          await cdp.send('Page.navigate', { url: BASE + hash }, 30000);
          const t0 = Date.now();
          let state = '';
          while (Date.now() - t0 < 25000) {
            try { state = await cdp.evaluate('document.readyState'); } catch (e) { state = ''; }
            if (state === 'complete') break;
            await sleep(150);
          }
          await sleep(1500);   // 留给动态 import 与接口回包
          // ⚠️ 先证明「真的到了这一页」再量：落到兜底路由会被 redirect 回首页，
          //    量出来的是一张首页，判绿等于没量。hash 被改写或根类名不在 = 落错页，直接判红。
          const landed = await cdp.evaluate(`(() => ({
            hash: location.hash,
            root: !!document.querySelector('.${rootCls}'),
            dashboard: !!document.querySelector('.dashboard-view'),
          }))()`);
          if (!landed.root || landed.hash !== hash) {
            bad++;
            rows.push({ w, name, landed: true, hash: landed.hash, root: landed.root });
            console.log(`❌ ${String(w).padStart(3)}px ${name} 落错页面：期望 ${hash}，实际 ${landed.hash}` +
              `${landed.dashboard && name !== '首页' ? '（渲染成了首页）' : ''}`);
            continue;
          }
          const m = await cdp.evaluate(PROBE);
          const isBad = m.overflowTotal > 0 || m.clippedTotal > 0 || m.narrowTotal > 0 || m.bodyOverflow > 2;
          if (isBad) bad++;
          rows.push({ w, name, ...m, isBad });
          console.log(`${isBad ? '❌' : '✅'} ${String(w).padStart(3)}px ${name} cw=${m.cw} 溢出=${m.overflowTotal} 被裁=${m.clippedTotal} 窄列=${m.narrowTotal}`);
          for (const o of m.overflow) console.log(`        越界 ${o.sel} l=${o.l} r=${o.r} "${o.txt}"`);
          for (const c of m.clipped) console.log(`        被裁 ${c.sel} 超出=${c.over}px("${c.txt}")`);
          for (const n of m.narrow) console.log(`        窄列 ${n.sel} 宽=${n.w}px(父级 ${n.pw}px) "${n.txt}"`);
        } catch (e) {
          console.log(`❌ ${w}px ${name} 探测失败：${e.message}`);
          bad++;
        } finally {
          cdp.close();
          try { await getJson(`http://127.0.0.1:${session.port}/json/close/${target.id}`, 'GET', 3000); } catch (e) { /* 忽略 */ }
        }
      }
    }
  } finally {
    try { await session.close(); } catch (e) { /* 忽略 */ }
  }

  console.log(`\n结果：${rows.length} 组合 / ${bad} 个异常`);
  if (bad) {
    const report = path.join(__dirname, '.shots', 'width-scan-last.json');
    try {
      fs.mkdirSync(path.dirname(report), { recursive: true });
      fs.writeFileSync(report, JSON.stringify(rows.filter((r) => r.isBad), null, 1));
      console.log(`异常明细：${report}`);
    } catch (e) { /* 忽略 */ }
  }
  process.exit(bad ? 1 : 0);
})();
