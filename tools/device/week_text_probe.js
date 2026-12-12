// 装后真机文案探针（week_range 的「周」）
//
// 【为什么它必须入库、必须每轮跑】
// 2026-12-10 F7 那一轮：gate 63/68 套全绿、2741 项全过、重装也 INSTALL_OK，
// 但首页把裸数字 "15" 显示成 "15"（单位丢了）—— 静态护栏与渲染检查都抓不到这类「文案口径」回归。
// 只有**装完去真机把文字读回来**才看得见。所以这条探针的判定就是三条：
//   1. 不许出现重复单位（「…周)周」「周周」「孕…周)周」）        → BAD_DOUBLE_WEEK
//   2. 单个文案里的「周」不超过 2 个（区间本来就只有一个「周」） → OVER2_WEEK
//   3. 首页产检卡的 .ci-week **必须含「周」**（裸数字丢单位）     → UNIT_LOST
// 任一非零即 exit 1（红灯），不是只打印一行日志。
//
// 用法：node tools/device/week_text_probe.js --base=http://192.168.1.x:7799/
//   前置：页面目验桥（7799 反代）已起；未起先跑 round_check.sh 的 BRIDGE 段。
const path = require('path');
const { openSession } = require(path.join(__dirname, '..', 'verify', '_edge_dom'));

const baseArg = process.argv.find(a => a.startsWith('--base='));
const baseRaw = baseArg ? baseArg.slice('--base='.length) : (process.env.PJ_BASE || '');
// 地址不写死：只从 --base 或 PJ_BASE 取，缺了 fail-closed（源码里不出现内网地址）
if (!baseRaw) {
  console.error('缺少站点地址：传 --base=http://<NAS>:7799/ 或设 PJ_BASE');
  process.exit(2);
}
const BASE = baseRaw.replace(/\/+$/, '') + '/';

const CK = `(() => {
  const n = document.querySelector('.next-name');
  const r = document.querySelector('.current-recommend');
  const badge = document.querySelector('.checkup-card .week-badge');
  return { next: n ? n.textContent.trim() : null, rec: r ? r.textContent.trim() : null, badge: badge ? badge.textContent.trim() : null };
})()`;

const DV = `(() => {
  const els = [...document.querySelectorAll('.ci-week')];
  return { weeks: els.slice(0, 5).map(e => e.textContent.trim()) };
})()`;

(async () => {
  const s = await openSession({ width: 420, height: 900, settleMs: 2500 });
  try {
    const ck = await s.probe(BASE + '#/checkup-schedule', CK, { settleMs: 3000 });
    const dv = await s.probe(BASE + '#/', DV, { settleMs: 3000 });
    console.log('产检页 ' + JSON.stringify(ck));
    console.log('首页   ' + JSON.stringify(dv));

    const all = [ck.next, ck.rec, ck.badge, ...(dv.weeks || [])].filter(Boolean);
    const bad = all.filter(x => /周\)\s*周/.test(x) || /周周/.test(x) || /周\)周/.test(x));
    const over2 = all.filter(x => (x.match(/周/g) || []).length > 2);
    const lost = (dv.weeks || []).filter(x => !x.includes('周'));

    console.log('BAD_DOUBLE_WEEK=' + bad.length + (bad.length ? ' :: ' + bad.join(' | ') : ''));
    console.log('OVER2_WEEK=' + over2.length + (over2.length ? ' :: ' + over2.join(' | ') : ''));
    console.log('UNIT_LOST=' + lost.length + (lost.length ? ' :: ' + lost.join(' | ') : ''));

    const red = bad.length + over2.length + lost.length;
    console.log(red ? `\n🔴 文案口径红灯 ${red} 处` : '\n✅ 文案口径正常（无重复单位、首页未丢单位）');
    process.exit(red ? 1 : 0);
  } finally {
    try { await s.close(); } catch (e) { /* 清场失败不影响判定 */ }
  }
})().catch(e => { console.error('失败: ' + e.message); process.exit(3); });
