/**
 * 导航栏高亮判定核查
 *
 * 背景（用户报的问题）：点哪个页面哪个高亮，但**首页一直高亮**。
 * 根因：`<router-link active-class>` 是**前缀匹配**，而首页路径是 `/` ——
 * 任何路径都以 `/` 开头，所以首页永远命中。
 *
 * 本脚本做两件事：
 *  ① 断言模板不再使用 `active-class`（回退即报错）；
 *  ② 把组件里**真实的 isNavActive 函数源码**抽出来执行（不是另写一份逻辑），
 *     逐个路由断言「谁该高亮、谁不该高亮」——重点是 `/record` 时**首页不能亮**。
 *
 * 用法：node verify_navbar_highlight.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = require('./_env').REPO;
const FILE = path.join(ROOT, 'frontend/src/layouts/MainLayout.vue');
const src = fs.readFileSync(FILE, 'utf-8');

let pass = 0, fail = 0;
const out = [];
function check(name, cond, extra) {
  if (cond) { pass++; out.push(`  ✔ ${name}`); }
  else { fail++; out.push(`  ✘ ${name}${extra ? '  ← ' + extra : ''}`); }
}

// ---------- ① 模板层面：不能再用 active-class ----------
out.push('【模板】');
const activeClassHits = [...src.matchAll(/active-class\s*=/g)].length;
check('不再使用 router-link 的 active-class（前缀匹配会让首页永远高亮）',
  activeClassHits === 0, `仍出现 ${activeClassHits} 处`);
check('侧边栏用 isNavActive 判定高亮', /:class="\{ active: isNavActive\(item\) \}"/.test(src));
check('手机端 tabbar 也用 isNavActive 判定高亮', /:class="\{ 'tabbar-active': isNavActive\(item\) \}"/.test(src));

// ---------- ② 抽出真实的 isNavActive 源码 ----------
out.push('');
out.push('【判定函数（用组件里的真实源码执行）】');
const fnMatch = src.match(/function isNavActive\([^)]*\)\s*:\s*boolean\s*\{([\s\S]*?)\n\}/);
check('能从组件里抽到 isNavActive 函数', !!fnMatch);
if (!fnMatch) {
  console.log(out.join('\n'));
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exit(1);
}
const fnBody = fnMatch[1];
check('函数体引用了 route.path（说明确实按当前路径判定）', /route\.path/.test(fnBody));
check('函数体引用了 extraPaths（子页面映射）', /extraPaths/.test(fnBody));

// route 是 useRoute() 拿到的，这里用桩对象喂进去执行真实逻辑
const isNavActive = new Function('route', `return function isNavActive(item) {${fnBody}\n}`)({});

// ---------- ③ 抽出 navItems 定义 ----------
const navBlock = src.match(/const navItems = \[([\s\S]*?)\n\]\n/);
check('能从组件里抽到 navItems', !!navBlock);
if (!navBlock) {
  console.log(out.join('\n'));
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exit(1);
}
// 每项形如 { path: '/xxx', label: '中文', extraPaths: [...], paths: [...] }
const items = [...navBlock[1].matchAll(/\{ path: '([^']+)', label: '([^']+)'(?:, extraPaths: \[([^\]]*)\])?, paths: \[/g)]
  .map((m) => ({
    path: m[1],
    label: m[2],
    extraPaths: m[3] ? [...m[3].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [],
  }));
out.push('');
out.push('【导航项解析】');
// ⚠️ 2026-10-15：新增「统计」（/stats 原来是孤儿路由，无任何导航入口）⇒ 8 → 9 项
// ⚠️ 2026-12-11：新增「月子」⇒ 9 → 10 项
// ⚠️ 2026-12-12：用户要求月子**别占 tab**（web/桌面侧边栏也算 tab）⇒ 撤掉，回到 9 项。
//    入口只剩首页「月子」卡片（见下面 ppCard 断言）；页面路由仍保留，可直接访问。
check(`解析出 ${items.length} 个导航项（期望 9）`, items.length === 9, `实际 ${items.length}`);
check('解析出的路径与预期一致',
  JSON.stringify(items.map((i) => i.path)) === JSON.stringify(['/', '/record', '/stats', '/diary', '/album', '/checkup-schedule', '/diet', '/checklist', '/settings']),
  items.map((i) => i.path).join(','));
check('月子不进侧边栏导航（/postpartum 不在 navItems 里）', !items.some((i) => i.path === '/postpartum'));
// 手机端 tabbar 只有 8 项（月子/统计刻意排除），这条断言防止有人把 tabbar 一起扩到 10 —— 手机宽度不够
const tabbarBlock = src.match(/const tabbarItems = computed\(\(\) => navItems\.filter\(i =>\s*\[([^\]]+)\]\.includes/);
check('手机端 tabbar 独立白名单（不含月子/统计，保持 8 项）',
  !!tabbarBlock && tabbarBlock[1].match(/'[^']+'/g).length === 8,
  tabbarBlock ? `${tabbarBlock[1].match(/'[^']+'/g).length} 项` : '抽不到 tabbarItems');
// 2026-12-25：手机端记录区拆成「记录 / 统计」两个独立二级页面，底栏仍 8 项；
// 进入 /stats 时底栏「记录」要保持高亮（统计是记录区下的二级页，不是第 9 个 tab）。
check('手机端 tabbar 的「记录」把 /stats 作为同分区子页面映射',
  /i\.path === '\/record'[\s\S]{0,160}?extraPaths: \[\.\.\.\(i\.extraPaths \|\| \[\]\), '\/stats'\]/.test(src));
{
  const statsStub = { path: '/stats' };
  const fnStats = new Function('route', `return function isNavActive(item) {${fnBody}\n}`)(statsStub);
  const recordItem = items.find((i) => i.path === '/record');
  check('实跑真实 isNavActive：/stats 时手机底栏记录项高亮',
    !!recordItem && fnStats({ ...recordItem, extraPaths: [...recordItem.extraPaths, '/stats'] }) === true);
}

// 月子撤出导航后，入口不能跟着丢：首页卡片 + 路由必须都还在（否则页面变成孤儿路由）
const dashSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/views/DashboardView.vue'), 'utf-8');
check('首页仍保留月子入口卡片（router-link 指 /postpartum）',
  /<router-link[^>]*to="\/postpartum"/.test(dashSrc));
const routerSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/router/index.ts'), 'utf-8');
check('月子页路由仍注册（页面可直接访问，不是被删）',
  /path: 'postpartum'/.test(routerSrc));

// ---------- ④ 逐路由断言 ----------
const activeFor = (routePath) => {
  const stub = { path: routePath };
  const fn = new Function('route', `return function isNavActive(item) {${fnBody}\n}`)(stub);
  return items.filter((i) => fn(i)).map((i) => i.path);
};

out.push('');
out.push('【逐个页面断言（期望高亮的导航项）】');
const cases = [
  ['/', ['/']],
  ['/record', ['/record']],
  ['/diary', ['/diary']],
  ['/album', ['/album']],
  ['/checkup-schedule', ['/checkup-schedule']],
  ['/diet', ['/diet']],
  ['/checklist', ['/checklist']],
  ['/settings', ['/settings']],
  ['/exercise-guide', ['/']],        // 从首页点进去的子页面：首页保持高亮
  ['/weekly-detail', ['/']],
  ['/dose-plan', ['/']],
  ['/stats', ['/stats']],            // 2026-10-15 起它自己就是导航项了（原先无入口、只能手输 URL）
  ['/postpartum', []],               // 2026-12-12 月子撤出导航：从首页卡片进来，侧边栏/tabbar 都不高亮
  ['/contraction-timer', []],        // 全屏页
];
for (const [p, expect] of cases) {
  const got = activeFor(p);
  const ok = JSON.stringify(got) === JSON.stringify(expect);
  const desc = expect.length === 0
    ? `${p} → 无高亮`
    : `${p} → 高亮 ${expect.map((x) => (x === '/' ? '首页' : items.find((i) => i.path === x).label)).join('、')}`;
  check(desc + (ok ? '' : `  (实际 ${JSON.stringify(got)})`), ok);
}

// ---------- ⑤ 核心回归：任何非首页路径都不能让首页高亮 ----------
out.push('');
out.push('【核心回归（用户报的问题）】');
const nonHome = ['/record', '/diary', '/album', '/checkup-schedule', '/diet', '/checklist', '/settings',
  '/stats', '/contraction-timer', '/fetal-movement-counter'];
const homeLeaks = nonHome.filter((p) => activeFor(p).includes('/'));
check('除「/」与首页子页面外，首页都不再高亮',
  homeLeaks.length === 0, `仍在这些页面高亮: ${homeLeaks.join(', ')}`);
const multi = cases.filter(([p]) => activeFor(p).length > 1);
check('每个页面最多只有一个导航项高亮', multi.length === 0,
  multi.map(([p]) => p).join(', '));

console.log(out.join('\n'));
console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
