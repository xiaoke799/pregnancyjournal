// 桌面宽度目验：侧边栏不占「月子」，且月子页仍可从首页卡片直达、无导航高亮。
//
// 为什么单独有这个脚本：手机宽度（nine_pages.js 的 504×805）看不到侧边栏 ——
// 2026-12-11 把月子从 tabbar 摘掉后，桌面 `navItems` 仍留着它，手机目验全绿照样漏。
// 所以宽屏这一格必须单独验。
//
// 用法：node tools/device/desk_nav_check.js [--base=http://192.168.1.x:7799/] [--shots=<目录>]
// 退出码：0 全过 / 1 有红 / 2 前置不满足（页面目验桥不通）
//
// ⚠️ 2026-12-12 踩坑：`_edge_dom.js` 的 probe() 返回的是页面里 JSON.stringify 出来的**字符串本体**，
//    不是 `{text}` 包装对象。上一版按 `p.text` 取值，永远 undefined → 一律 DESK_FAIL。
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../..');
const { openSession } = require(path.join(ROOT, 'tools/verify/_edge_dom.js'));

const argBase = (process.argv.find((a) => a.startsWith('--base=')) || '').slice(7);
const argShots = (process.argv.find((a) => a.startsWith('--shots=')) || '').slice(8);
const BASE = argBase || 'http://192.168.1.x:7799/';
const SHOTS = argShots ? path.resolve(argShots) : path.join(ROOT, 'tools/device/.shots-desk');

/// 期望的侧边栏项（顺序即显示顺序）。改导航必须同步这里和 verify_navbar_highlight.js。
const EXPECT = ['首页', '记录', '统计', '日记', '相册', '产检', '饮食', '清单', '设置'];

function parse(raw) {
  const s = typeof raw === 'string' ? raw : (raw && raw.value) || '';
  try { return JSON.parse(s); } catch (e) { return null; }
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  let fail = 0;
  const ok = (name, cond, extra) => {
    console.log(`${cond ? '✅' : '🔴'} ${name}${extra ? ' — ' + extra : ''}`);
    if (!cond) fail++;
  };

  let s;
  try {
    s = await openSession({ width: 1280, height: 860, settleMs: 2000 });
  } catch (e) {
    console.log('⛔ 前置不满足：' + e.message);
    console.log('   先确认页面目验桥（7799）在跑：sh /vol1/1000/round_check.sh 的 BRIDGE 段');
    process.exit(2);
  }

  try {
    // ① 设置页（侧边栏常驻，不涉及页面自身的长列表）
    const nav = parse(await s.probe(BASE + '#/settings', `(() => {
      const labels = [...document.querySelectorAll('.sidebar .nav-label')].map(e => e.textContent.trim());
      const items = [...document.querySelectorAll('.sidebar .nav-item')].length;
      return JSON.stringify({ labels, items });
    })()`, { timeoutMs: 20000 }));
    if (!nav) throw new Error('侧边栏探针拿不到结构化结果');
    ok('侧边栏项数', nav.items === EXPECT.length, `${nav.items} 项（期望 ${EXPECT.length}）`);
    ok('侧边栏项顺序与预期一致', JSON.stringify(nav.labels) === JSON.stringify(EXPECT), nav.labels.join('/'));
    ok('侧边栏不含「月子」', !nav.labels.includes('月子'));
    const shot1 = await s.capture(BASE + '#/settings', path.join(SHOTS, 'desk-设置.png'), { timeoutMs: 20000 });
    console.log(`📷 desk-设置 ${shot1.width}×${shot1.height}`);

    // ② 首页：月子入口卡片必须还在（撤出导航后不能把入口一起撤掉）
    const dash = parse(await s.probe(BASE + '#/', `(() => {
      const card = document.querySelector('.pp-entry-card');
      const to = card && card.tagName === 'A' ? card.getAttribute('href') : null;
      const txt = (card ? card.textContent : '').replace(/\\s+/g, ' ').trim().slice(0, 40);
      return JSON.stringify({ to, txt });
    })()`, { timeoutMs: 20000 }));
    if (!dash) throw new Error('首页月子卡片探针拿不到结构化结果');
    ok('首页月子卡片仍在且指向 /postpartum', !!dash.to && dash.to.indexOf('/postpartum') >= 0, `href=${dash.to}`);

    // ③ 月子页直达：侧边栏不得有任何 active（月子不是导航项）
    const pp = parse(await s.probe(BASE + '#/postpartum', `(() => {
      const txt = (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200);
      const active = [...document.querySelectorAll('.sidebar .nav-item.active')].length;
      return JSON.stringify({ txt, active });
    })()`, { timeoutMs: 20000 }));
    if (!pp) throw new Error('月子页探针拿不到结构化结果');
    ok('月子页可直接访问（有正文）', pp.txt.length > 60, pp.txt.slice(0, 60));
    ok('月子页侧边栏无高亮', pp.active === 0, `active=${pp.active}`);
    const shot2 = await s.capture(BASE + '#/postpartum', path.join(SHOTS, 'desk-月子.png'), { timeoutMs: 20000 });
    console.log(`📷 desk-月子 ${shot2.width}×${shot2.height}`);
  } catch (e) {
    console.log('🔴 探针执行失败：' + e.message);
    fail++;
  } finally {
    try { await s.close(); } catch (e) { /* 忽略 */ }
  }

  console.log(fail ? `\nDESK_FAIL（${fail} 项红）` : '\nDESK_PASS');
  process.exit(fail ? 1 : 0);
})();
