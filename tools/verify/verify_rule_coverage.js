/**
 * 闸门规则覆盖率自检：有没有生产文件「一条规则都没命中」
 *
 * 跑法：node verify_rule_coverage.js
 *
 * 背景（2026-12-11 审计 P1-3）：
 *   `middleware/` 与 `services/` 下 19 个生产文件不被任何规则命中，`gate.js` 对着它们
 *   显示「未匹配到规则」，而 `docs/review-protocol.md` §七 正是把这个信号当成
 *   「纯文案改动，可以不跑套件」的凭据 —— 于是改鉴权、改去重、改路径守卫，闸门说「不用跑」。
 *   同一轮还发现 `boundary` 规则的正则把 `$` 锚在了整个分组末尾，导致
 *   `services/(paging|gestational-calculator)` 这个分支**从来没生效过**（写着≠生效）。
 *
 * 这套件守的是「规则表本身」：
 *   A1  app/server/node 下每个 .js 至少被一条规则命中（新增文件必须显式挂钩，否则红）
 *   A2  规则里写的套件名/脚本路径真实存在（拼错的名字不会报错，只会静默跑空）
 *   A3  反向自检：假路径必须「无规则命中」—— 证明判据不是靠某条 `.*` 兜底恒真
 *   A4  钉死几条关键映射（鉴权 / 路径守卫 / 心跳），防止规则被删后靠别的宽规则蒙混过关
 *   A5  钉死 boundary 正则能真的命中 services/paging.js 与 gestational-calculator.js
 *
 * 不做 catch-all 规则的理由：`^app/server/node/` 一条兜底就能让 A1 永远绿，
 * 而「覆盖到了但跑的是不相干的套件」比「没覆盖」更危险 —— 它给出的是假的安心。
 */
const fs = require('fs');
const path = require('path');

const { REPO, VERIFY_DIR } = require('./_env');
const { RULES, pick } = require('./rules');

/**
 * 允许「暂时没有规则」的文件：路径 → 理由。
 * 空着是刻意的 —— 加进来的每一条都要能在评审时被问到「为什么它可以没人管」。
 */
const UNCOVERED_OK = {
  // 'app/server/node/services/xxx.js': '纯常量表，无逻辑分支',
};

const results = [];
const check = (name, pass, detail) => results.push({ name, pass, detail: detail || '' });

const SERVER_DIR = path.join(REPO, 'app/server/node');
const SKIP_DIRS = new Set(['node_modules', 'data', '.git']);
const srcFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name));
    } else if (e.name.endsWith('.js')) {
      srcFiles.push(path.relative(REPO, path.join(dir, e.name)).split(path.sep).join('/'));
    }
  }
})(SERVER_DIR);

// ===== A0 前置：真的扫到文件了（空输入会让 A1 无条件变绿）=====
check('A0 扫到的后端源文件数合理（不是空输入）', srcFiles.length >= 40, `${srcFiles.length} 个`);

// ===== A1 全覆盖 =====
const uncovered = [];
for (const f of srcFiles) {
  if (Object.prototype.hasOwnProperty.call(UNCOVERED_OK, f)) continue;
  const r = pick([f]);
  const n = r.suites.length + r.scripts.length + r.manual.length;
  if (n === 0) uncovered.push(f);
}
check('A1 app/server/node 下每个 .js 都被规则命中', uncovered.length === 0,
  uncovered.length ? uncovered.join(' | ') : `${srcFiles.length} 个文件全覆盖`);

// ===== A2 规则里的套件名真实存在 =====
// 规则里写的是短名（不带目录、不带 .js），所以先建一张「短名 → 真实路径」的索引再核对。
// 真实分布比想象中散：推送五套在 tools/verify/wecom/ 下，selftest / e2e-command 在 tools/ci/ 下 ——
// 只查 VERIFY_DIR 顶层会把它们全判成「不存在」，这种误报会让整套自检被当成噪音关掉。
const index = new Map();
function indexJs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    // 跳过 .tmp / regress-out 这类临时目录：里面上千个产物同名会掩盖「套件根本没写」
    if (e.isDirectory()) {
      if (!e.name.startsWith('.') && e.name !== 'regress-out') indexJs(p);
    } else if (e.name.endsWith('.js')) index.set(e.name.replace(/\.js$/, ''), p);
  }
}
indexJs(VERIFY_DIR);
indexJs(path.join(REPO, 'tools/ci'));

const missing = [];
for (const rule of RULES) {
  for (const s of rule.suites || []) {
    const key = s.replace(/\.js$/, '');
    if (!index.has(key)) missing.push(`${rule.id}: ${s}`);
  }
  for (const s of rule.scripts || []) {
    const p = s.startsWith('tools/') ? path.join(REPO, s) : path.join(VERIFY_DIR, s);
    if (!fs.existsSync(p)) missing.push(`${rule.id}(script): ${s}`);
  }
}
check('A2 规则引用的套件/脚本都真实存在', missing.length === 0 && index.size > 50,
  missing.length ? missing.join(' | ') : `${RULES.length} 条规则 / 索引 ${index.size} 个脚本`);

// ===== A3 反向自检：假路径必须无命中 =====
const fake = pick(['app/server/node/services/__definitely_not_a_real_module__.js']);
check('A3 反向自检：不存在的模块不会被任何规则命中（不是恒真）',
  fake.suites.length + fake.scripts.length + fake.manual.length === 0,
  `suites=${fake.suites.join(',')}`);

// ===== A4 钉死关键映射 =====
const pinned = [
  ['app/server/node/middleware/auth.js', 'verify_admin_gate'],
  ['app/server/node/services/path-guard.js', 'verify_path_guard'],
  ['app/server/node/middleware/long-task-keepalive.js', 'probe_long_task_timeouts'],
  ['app/server/node/services/open-api.js', 'verify_export_write_gate'],
];
const badPins = pinned
  .filter(([f, s]) => !pick([f]).suites.includes(s))
  .map(([f, s]) => `${f} 未挂 ${s}`);
check('A4 关键映射仍在（鉴权/路径守卫/心跳/开放 API）', badPins.length === 0, badPins.join(' | '));

// ===== A5 boundary 正则真的命中 =====
const boundary = RULES.find((r) => r.id === 'boundary');
const mustHit = ['app/server/node/services/paging.js', 'app/server/node/services/gestational-calculator.js'];
const notHit = boundary ? mustHit.filter((f) => !boundary.match.test(f)) : mustHit;
check('A5 boundary 规则能命中 paging / gestational-calculator（`$` 锚点不再吞分支）',
  !!boundary && notHit.length === 0, notHit.join(' | '));

// ===== A6 规则引用的套件必须真的被运行器注册 =====
// A2 只验「文件存在」，这就是 probe_media_watermark 栽的那道缝：文件在（untracked）、
// rules.js 也写了它，但 run_all_suites 的 SUITES 里没有 —— A2 全绿，运行器却按
// 「--suite 未匹配到任何套件」fail-closed 退出 2，闸门连挂 4 轮零信号（P2-15）。
// 所以这里要的不是「文件在不在」，而是「运行器认不认」。
const RUNNER = path.join(VERIFY_DIR, 'run_all_suites.js');
const runnerSrc = fs.readFileSync(RUNNER, 'utf8');
const suitesStart = runnerSrc.indexOf('const SUITES = [');
const suitesEnd = suitesStart < 0 ? -1 : runnerSrc.indexOf('\n];', suitesStart);
const block = suitesStart < 0 || suitesEnd < 0 ? '' : runnerSrc.slice(suitesStart, suitesEnd);
const registered = new Set();
for (const m of block.matchAll(/'([A-Za-z0-9_.-]+\.js)'/g)) registered.add(m[1].replace(/\.js$/, ''));

const unregistered = [];
for (const rule of RULES) {
  for (const s of rule.suites || []) {
    const key = s.replace(/\.js$/, '');
    if (!registered.has(key)) unregistered.push(`${rule.id}: ${s}`);
  }
}
// 钉两个点：一个就是这次补注册的探针，一个是最早注册的老套件 ——
// 防止有人把 SUITES 解析改成「扫目录里所有 .js」（那样 A6 就永远绿了）。
const pinsOk = registered.has('probe_media_watermark') && registered.has('verify_silent_failures');
check('A6 规则引用的套件都在 SUITES 里注册（不是只在磁盘上存在）',
  block.length > 0 && unregistered.length === 0 && pinsOk,
  (block.length === 0 ? 'SUITES 解析失败（块没切出来）' : '') +
  (unregistered.length ? `未注册: ${unregistered.join(' | ')}` : `已注册 ${registered.size} 套，规则引用全部命中`));

// ===== A7 反例：注册集合必须比磁盘上的 .js 少 =====
// 若 A6 的解析退化成「目录里所有 .js 都算注册」，两个集合会相等，这里就红。
check('A7 反例：注册集合严格小于磁盘脚本集合（解析没退化成扫目录）',
  registered.size > 50 && registered.size < index.size,
  `registered=${registered.size} / 磁盘=${index.size}`);

// ===== 汇总 =====
console.log('\n================ 结果 ================');
let allPass = true;
for (const r of results) {
  if (!r.pass) allPass = false;
  console.log(`  ${r.pass ? '[OK]  ' : '[FAIL]'} ${r.name}  ${r.detail}`);
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n总计 ${passed}/${results.length} 通过`);
process.exit(allPass ? 0 : 1);