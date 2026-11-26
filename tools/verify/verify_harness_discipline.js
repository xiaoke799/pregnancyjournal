#!/usr/bin/env node
/**
 * 护栏脚本自身的纪律 —— 给「写检查脚本」这件事加一道检查
 *
 * 【为什么需要它】
 *   这个仓库最擅长的翻车方式不是业务代码写错，而是**检查脚本自己写错**：
 *     · 白名单 key 写 Windows 反斜杠 ⇒ 本机全绿、Linux 全红（L-026）
 *     · 汇总打印完立刻 `process.exit(1)` ⇒ 管道里失败明细被吞掉，只剩半句话（L-026）
 *     · 拿 `bin/bash.exe` 启动器跑测试 ⇒ 子进程能起来、断言却成片假红（L-016）
 *     · 断言只问「请求发出去了没有」⇒ 服务端 403 也照样全绿（L-029）
 *     · 同步子进程失败被静默忽略 ⇒ 日志显示「(无汇总行)」，看着像断言无牙（L-017）
 *   这些都有一个共同点：**构建不报错、类型查不出、本地跑着还挺绿**。
 *   本脚本把上面五类写法钉成静态不变量，并给每条配一个反例。
 *
 * 【口径：只拦「汇总之后」，不追存量】
 *   `process.exit(2)` 用在参数错误 / fail-fast 分支是合理的，全仓有上百处。
 *   一刀切禁止只会逼出一片豁免，最后连真问题一起豁免掉（CS-18 的教训）。
 *   ⇒ 只禁止「汇总/合计输出之后再 exit」：那正是失败明细会丢的位置。
 *
 * 【反例自检为什么是纯内存】
 *   检测逻辑全部写成 `analyze(rel, src)` 纯函数，反例直接喂一段改坏的源码字符串。
 *   不写临时文件到被测目录（L-012）、不起子进程（L-017）、不依赖 cwd（L-003），
 *   而且能断言「红的正好是预期那条规则」，不是 MODULE_NOT_FOUND 那种假红。
 *
 * 用法：
 *   node tools/verify/verify_harness_discipline.js                # 全量（runner 用）
 *   node tools/verify/verify_harness_discipline.js --staged       # 查暂存区新增行（pre-commit）
 *   node tools/verify/verify_harness_discipline.js --worktree     # 查工作树改动，本地自检
 *   node tools/verify/verify_harness_discipline.js --range=A..B   # 查一段提交
 */
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const VERIFY_DIR = path.join(REPO, 'tools', 'verify');
const CI_DIR = path.join(REPO, 'tools', 'ci');

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log('  ✅ ' + name);
  } else {
    fail++;
    console.log('  🔴 ' + name + (detail ? '  → ' + detail : ''));
  }
}

// 只保留代码行：去掉纯注释行与行尾注释，避免「注释里提到 process.exit()」被当成违规。
function codeLines(src) {
  return src.split('\n').map((line) => {
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return '';
    return line.split('//')[0];
  });
}

// 反例夹具必须「长得像真违规」才有区分度，但护栏不能因此把自己判红。
// 与 scan_secrets 的 pj-secret-ok 同口径：逐行豁免，且要求写明理由。
function stripExempt(src) {
  return src.split('\n').filter((l) => !/pj-harness-ok/.test(l)).join('\n');
}

// R4 的**唯一判据**：汇总/合计输出之后再 process.exit( 才算违规。
// 全量规则与增量闸门共用它 —— 早先增量那边图省事写成「拦所有新增 exit」，
// 结果被一个 `.catch()` 里的 process.exit(4) 打红（那是合理的错误退出）。
// 两份判据各写一遍，必然会漂移（L-004），所以抽成同一组函数。
const SUMMARY_RX = /合计[:：]|汇总\s*=+|✅\s*通过|CI 判定|有硬错误/;
function summaryScan(src) {
  const lines = codeLines(src);
  let last = -1;
  lines.forEach((l, i) => { if (SUMMARY_RX.test(l)) last = i; });
  return { lines, last };
}
function exitAfterSummary(src) {
  const { lines, last } = summaryScan(src);
  return last >= 0 && lines.slice(last).some((l) => /process\.exit\(/.test(l));
}

// ---------------------------------------------------------------------------
// 规则表：每条返回 true = 违规。applies 限定适用范围，避免误伤无关脚本。
// ---------------------------------------------------------------------------
const RULES = [
  {
    id: 'R1-bash-source',
    desc: 'bash 真源必须是 usr/bin/bash.exe，不能被改回启动器路径',
    applies: (rel) => rel === 'tools/verify/_env.js',
    bad: (_rel, src) =>
      !/Git\/usr\/bin\/bash\.exe/i.test(src) || /Git[\\/]bin[\\/]bash\.exe/i.test(src),
  },
  {
    id: 'R2-bash-literal',
    desc: '脚本里不许硬写裸 bin/bash.exe 字符串',
    applies: () => true,
    // 注意：只匹配「恰好是 bin/bash.exe」的引号字符串。`usr/bin/bash.exe` 前缀不匹配，
    //       注释里的反引号示例也不匹配 —— 规范文档要能举坏例子，不能被自己的规则拦。
    bad: (_rel, src) => /['"]bin[\\/]bash\.exe['"]/.test(stripExempt(src)),
  },
  {
    id: 'R3-path-key',
    desc: '跨平台路径白名单 key 不许带反斜杠',
    applies: () => true,
    bad: (_rel, src) => /['"][^'"]*\\[^'"]*\.(?:vue|ts|tsx|js|jsx|css|json)['"]\s*:/.test(stripExempt(src)),
  },
  {
    id: 'R3b-normalize',
    desc: '主题令牌体检必须保留正斜杠归一（不能只改白名单了事）',
    applies: (rel) => rel === 'tools/verify/probe_theme_tokens.js',
    bad: (_rel, src) => !/split\(\s*path\.sep\s*\)\s*\.join\(\s*['"]\/['"]\s*\)/.test(src),
  },
  {
    id: 'R4-exit-after-summary',
    desc: '汇总/合计输出之后不许再 process.exit( —— 失败明细会被管道吞掉',
    // 增量规则：全仓有 26 处存量，且多数是 e2e 脚本要用硬退出杀后台服务。
    // 一刀切会逼出一片豁免（CS-18 的教训）⇒ 存量不追，只拦新增，挂 pre-commit。
    incremental: true,
    applies: () => true,
    bad: (_rel, src) => exitAfterSummary(src),
  },
  {
    id: 'R5-total-exitcode',
    desc: '总控脚本必须保留 process.exitCode 收尾',
    applies: (rel) => [
      'tools/verify/run_all_suites.js',
      'tools/verify/lessons.js',
      'tools/ci/selftest.js',
    ].includes(rel),
    bad: (_rel, src) => !/process\.exitCode\s*=/.test(src),
  },
  {
    id: 'R6-sync-failclosed',
    desc: '用了 spawnSync 就必须消费 status / error，不许静默忽略失败',
    applies: () => true,
    bad: (_rel, src) => {
      if (!/spawnSync\s*\(/.test(src)) return false;
      return !/\.status\b|\.error\b|\btry\s*\{/.test(codeLines(src).join('\n'));
    },
  },
  {
    id: 'R7-result-assert',
    desc: '命令端到端必须同时有「结果断言」和「服务端拒绝」反向场景',
    applies: (rel) => rel === 'tools/ci/e2e-command.js',
    bad: (_rel, src) => !(
      /\/已自动合并\//.test(src) &&
      /mergeStatus:\s*403/.test(src) &&
      /没有谎报成功/.test(src)
    ),
  },
];

function analyze(rel, src, rules = RULES) {
  return rules.filter((r) => r.applies(rel) && r.bad(rel, src)).map((r) => r.id);
}

// 判断一行里的 process.exit( 是不是**真的调用**。
// 护栏脚本里满是对它的描述与反例夹具（"汇总后不许 process.exit("、'...process.exit(1);'），
// 只按字面匹配会把规则自己拦下 —— 与 scan_secrets 的「示例形态放行」同一个坑。
// 但不能简单看「这一行有没有引号」：`const f = 'x'; process.exit(1);` 前面也有引号，
// 却确确实实是一次调用。⇒ 用引号状态机，只认处在代码位置的那一次。
function isRealExitCall(line) {
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) return false;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '/' && line[i + 1] === '/') return false;
    if (line.startsWith('process.exit(', i)) return true;
  }
  return false;
}

// R4 的增量判据：本次改动里**新加**的 process.exit( 调用一律先看一眼。
// 有后台服务要杀的脚本确属例外，但必须在该行写 pj-harness-ok 并说明原因 ——
// 默认不许、例外留痕，比维护一张会漂的豁免清单可靠。
function defaultResolve(rel) {
  const abs = path.join(REPO, rel);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
}
function incrementalHits(added, resolve = defaultResolve) {
  return added.filter((a) => {
    if (!/^tools\/(verify|ci)\/.*\.js$/.test(a.rel)) return false;
    if (!isRealExitCall(a.text) || /pj-harness-ok/.test(a.text)) return false;
    // 与全量 R4 共用判据：只有「汇总输出之后的 exit」才拦。
    // 读不到文件时退回本次新增行拼成的视图（新文件 / 文件被删都还能判），不许静默放行。
    const src = resolve(a.rel) ||
      added.filter((x) => x.rel === a.rel).map((x) => x.text).join('\n');
    return exitAfterSummary(src);
  });
}

/** 把 git diff 文本解析成「新增行」列表。抽成纯函数是为了能被反例端到端验证。 */
function parseAddedLines(diffText) {
  const added = [];
  let cur = '';
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ b/')) { cur = line.slice(6).trim(); continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) added.push({ rel: cur, text: line.slice(1) });
  }
  return added;
}

/** 读本次改动的新增行。异步 spawn + 消费 status：本机同步创建进程曾被拦（L-017）。 */
function readAddedLines(argv) {
  const { spawn } = require('child_process');
  const GIT = require('./_env').GIT;
  const args = ['diff', '--unified=0', '--no-color', '--no-ext-diff'];
  const staged = argv.includes('--staged');
  const rangeArg = argv.find((a) => a.startsWith('--range='));
  if (staged) args.push('--cached');
  if (rangeArg) args.push(rangeArg.slice('--range='.length));
  args.push('--', 'tools/verify', 'tools/ci');
  return new Promise((resolve) => {
    const child = spawn(GIT, args, { cwd: REPO });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ ok: false, err: e.message, added: [] }));
    child.on('close', (code) => {
      if (code !== 0) return resolve({ ok: false, err: err || `git diff exit ${code}`, added: [] });
      resolve({ ok: true, added: parseAddedLines(out) });
    });
  });
}

// ---------------------------------------------------------------------------
// 主流程：扫 tools/verify 与 tools/ci 的正式脚本（排除运行期目录）
// ---------------------------------------------------------------------------
function collectScripts(dir, relBase, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (/^(\.tmp|regress-out|node_modules|\.git)$/.test(ent.name)) continue;
      collectScripts(path.join(dir, ent.name), `${relBase}/${ent.name}`, out);
    } else if (ent.isFile() && ent.name.endsWith('.js')) {
      out.push({ rel: `${relBase}/${ent.name}`, abs: path.join(dir, ent.name) });
    }
  }
}

(async () => {
const files = [];
collectScripts(VERIFY_DIR, 'tools/verify', files);
collectScripts(CI_DIR, 'tools/ci', files);

const FULL_RULES = RULES.filter((r) => !r.incremental);
console.log('\n【A】护栏脚本自身纪律：扫描 ' + files.length + ' 个脚本');
let dirty = 0;
for (const f of files) {
  const src = fs.readFileSync(f.abs, 'utf8');
  const hits = analyze(f.rel, src, FULL_RULES);
  if (hits.length) {
    dirty++;
    for (const id of hits) {
      const r = RULES.find((x) => x.id === id);
      console.log(`  🔴 ${f.rel}：${id} —— ${r.desc}`);
    }
  }
}
ok(`全部脚本符合纪律（违规文件 ${dirty} 个）`, dirty === 0, `违规 ${dirty} 个`);

// 正向：别让「一个文件都没扫到」也全绿（L-022 空输入判通过）。
ok('确实扫到了脚本（不是空输入假绿）', files.length >= 50, `实际 ${files.length} 个`);
ok('bash 真源文件在扫描范围内', files.some((f) => f.rel === 'tools/verify/_env.js'));
ok('命令端到端脚本在扫描范围内', files.some((f) => f.rel === 'tools/ci/e2e-command.js'));

// ---------------------------------------------------------------------------
// 【A2】R4 增量闸门：存量不追，只拦本次新增的 process.exit(
//   跳过必须**可见且计数** —— 静默跳过会给出「已经查过了」的错觉（L-022 / L-026）。
// ---------------------------------------------------------------------------
console.log('\n【A2】R4 增量闸门（本次新增的 process.exit( ）');
const argv = process.argv.slice(2);
const hasDiffContext = argv.includes('--staged') || argv.includes('--worktree') ||
  argv.some((a) => a.startsWith('--range='));
let skipped = 0;
if (!hasDiffContext) {
  skipped++;
  console.log('  ⏭ 未指定 --staged / --range= ⇒ 增量检查跳过（不计为通过；pre-commit 会带 --staged）');
  ok('跳过项已显式计数（不是静默略过）', skipped === 1);
} else {
  const d = await readAddedLines(argv);
  // fail-closed：git diff 失败时绝不判「没问题」（L-022）。
  ok('git diff 读取成功', d.ok, d.err);
  const hits = incrementalHits(d.added);
  for (const h of hits) console.log(`  🔴 ${h.rel} 新增：${h.text.trim().slice(0, 100)}`);
  ok(`新增行没有违规的 process.exit(（命中 ${hits.length} 处）`, hits.length === 0,
    hits.map((h) => h.rel + ': ' + h.text.trim()).join(' | '));
}

// ---------------------------------------------------------------------------
// 【B】反例自检：每条规则必须能被单独击穿，且只红在那一条上（L-003）
// ---------------------------------------------------------------------------
console.log('\n【B】反例自检（改坏的样本必须恰好命中预期规则）');
const COUNTEREXAMPLES = [
  {
    id: 'R1-bash-source',
    rel: 'tools/verify/_env.js',
    src: "const BASH = which(['C:/Program Files/Git/bin/bash.exe', 'bash']);",
    why: '真源被改回启动器路径',
  },
  {
    id: 'R2-bash-literal',
    rel: 'tools/verify/some_probe.js',
    src: "const B = 'bin/bash.exe';",  // pj-harness-ok 反例夹具：必须长得像真违规，否则测不出拦截
    why: '硬写裸启动器路径',
  },
  {
    id: 'R3-path-key',
    rel: 'tools/verify/some_probe.js',
    src: "const W = { 'views\\\\DashboardView.vue': 8 };",  // pj-harness-ok 反例夹具：坏样本必须长得跟真白名单一样
    why: '白名单 key 用了 Windows 反斜杠',
  },
  {
    id: 'R3b-normalize',
    rel: 'tools/verify/probe_theme_tokens.js',
    src: 'const relOf = f => path.relative(ROOT, f);',
    why: '归一函数被删掉',
  },
  {
    id: 'R4-exit-after-summary',
    rel: 'tools/verify/some_probe.js',
    src: 'console.log("合计: 3 通过 / 1 失败");\nprocess.exit(fail ? 1 : 0);',
    why: '汇总之后立刻 exit，明细会丢',
  },
  {
    id: 'R5-total-exitcode',
    rel: 'tools/verify/lessons.js',
    src: 'console.log("✅ 通过");\n  // 用 exitCode 而不是 process.exit() 的注释不算数\n',
    why: '总控丢了 exitCode 收尾',
  },
  {
    id: 'R6-sync-failclosed',
    rel: 'tools/verify/some_probe.js',
    src: "const r = spawnSync('git', ['status']);\nconsole.log(r.stdout);",
    why: '同步子进程失败被静默忽略',
  },
  {
    id: 'R7-result-assert',
    rel: 'tools/ci/e2e-command.js',
    src: "ok('调用了合并接口', puts.length === 1);\nscenario('403', { mergeStatus: 403 }, () => ok('没有谎报成功', true));",
    why: '只断言请求发出去了，没有结果断言',
  },
];

for (const cx of COUNTEREXAMPLES) {
  const hits = analyze(cx.rel, cx.src);
  ok(
    `[反例] ${cx.id}（${cx.why}）`,
    hits.length === 1 && hits[0] === cx.id,
    `命中 [${hits.join(', ')}]，期望恰好 [${cx.id}]`
  );
}

// A2 即使跳过，增量判据本身也必须自证 —— 否则「跳过」和「判据没牙」长得一模一样。
console.log('\n【B2】增量判据反例（与是否跳过无关）');
// 桩：x.js 是「汇总输出后立刻 exit」（该拦）；y.js 是 `.catch(e => process.exit(4))`
// 这种**没有汇总输出**的错误退出（不该拦）。后者不是凑数的正向样本：
// 2026-11-13 增量判据第一版按字面拦所有新增 exit，被一个真实提交里
// 重构移动的 catch 退出打红，才收成与全量 R4 同源的判据。
const MEM = {
  'tools/verify/x.js': "console.log('合计: 3 通过 / 1 失败');\nprocess.exit(fail ? 1 : 0);",
  'tools/ci/y.js': "main().catch(e => { console.error(e); process.exit(4); });",
};
const stub = (rel) => MEM[rel] || '';
const probe = (rel, text) => incrementalHits([{ rel, text }], stub).length;

ok('[反例] 汇总后新增 process.exit( 会被拦',
  probe('tools/verify/x.js', 'process.exit(fail ? 1 : 0);') === 1);
ok('[正向] catch 里的固定错误码退出被放行（无汇总输出）',
  probe('tools/ci/y.js', '    process.exit(4);') === 0);
ok('[正向] 行内写明理由的例外被放行',
  probe('tools/verify/x.js', 'process.exit(1); // pj-harness-ok 要杀后台服务') === 0);
ok('[正向] 非 tools 目录的改动不误伤',
  probe('app/server/node/server.js', 'process.exit(1);') === 0);

// 豁免必须成对验证：规则描述能举坏例子，但「豁免」不能变成真调用的逃生门。
for (const [name, text, expect] of [
  ['规则描述里的字样', "desc: '汇总之后不许再 process.exit( —— 明细会丢',", 0],
  ['反例夹具字符串', "'+process.exit(fail ? 1 : 0);',", 0],
  ['行注释里的字样', '// 注释里提到 process.exit() 不该被当成违规', 0],
  ['钩子提示文案', 'echo "  新增的 process.exit( 没处理" >&2', 0],
  ['真调用（无引号）', 'process.exit(fail ? 1 : 0);', 1],
  ['同排先有字符串、后面才是真调用', "const f = 'x'; process.exit(1);", 1],
  ['字符串闭合后紧跟调用', "console.log('合计'); process.exit(1);", 1],
]) {
  const n = probe('tools/verify/x.js', text);
  ok(`[${expect ? '反例' : '正向'}] ${name} → ${expect ? '拦' : '放行'}`, n === expect, `命中 ${n}`);
}

// 端到端：真 diff 文本 → 解析 → 判据。只验判据不验解析，等于没验（L-029 的母题）。
const SAMPLE_DIFF = [
  'diff --git a/tools/verify/x.js b/tools/verify/x.js',
  '--- a/tools/verify/x.js',
  '+++ b/tools/verify/x.js',
  '@@ -1,0 +2 @@',
  '+process.exit(fail ? 1 : 0);',
  '-process.exitCode = 0;',
].join('\n');
const parsed = parseAddedLines(SAMPLE_DIFF);
ok('[端到端] diff 头行与删除行不算新增', parsed.length === 1 && parsed[0].rel === 'tools/verify/x.js',
  JSON.stringify(parsed));
ok('[端到端] 真 diff 文本经解析后能命中新增 exit', incrementalHits(parsed, stub).length === 1);
ok('[端到端] 同一 diff 换成「无汇总输出」的文件就放行',
  incrementalHits(parsed.map((p) => ({ ...p, rel: 'tools/ci/y.js' })), stub).length === 0);

// 配对反向：好样本必须干净，防止「一律判违规」也能把反例全混过去。
console.log('\n【C】正向配对（合规样本必须判干净）');
const GOOD = [
  {
    rel: 'tools/verify/some_probe.js',
    src: [
      "const { spawn } = require('child_process');",
      "console.log('合计: 3 通过 / 0 失败');",
      'process.exitCode = fail ? 1 : 0;',
      '// 注释里提到 process.exit() 不该被当成违规',
    ].join('\n'),
  },
  {
    rel: 'tools/verify/_env.js',
    src: [
      "const BASH = which(['C:/Program Files/Git/usr/bin/bash.exe', '/usr/bin/bash', 'bash']);",
      'process.exitCode = 0;',
    ].join('\n'),
  },
  {
    rel: 'tools/verify/probe_theme_tokens.js',
    src: "const relOf = f => path.relative(ROOT, f).split(path.sep).join('/');",
  },
];
for (const g of GOOD) {
  const hits = analyze(g.rel, g.src);
  ok(`[正向] ${g.rel} 判干净`, hits.length === 0, `命中 [${hits.join(', ')}]`);
}

console.log(`\n合计: ${pass} 通过 / ${fail} 失败${skipped ? ` / ${skipped} 项跳过（增量规则，pre-commit 会跑）` : ''}`);
if (fail) console.log('🔴 有硬错误（见上）。');
else console.log('✅ 护栏脚本自身纪律：全绿');
// 用 exitCode 而不是 process.exit()：后者会丢掉尚未 flush 的 stdout（L-026）。
process.exitCode = fail ? 1 : 0;
})();
