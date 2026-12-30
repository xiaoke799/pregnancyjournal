/**
 * 真机核查工具自身的护栏（不联网，跑本机就能验）
 *
 * 【为什么需要这一套】
 * 「九页面真机目验」连续多轮在报告里以 Not run 收尾，根因不是 NAS 不通，而是这份能力只活在
 * 某一轮的临时脚本里 —— 换一轮就重建一次，判据跟着漂（本轮重建就漂出两个假红）。
 * 把工具搬进仓库只是第一步；没有护栏的第二工具一样会烂：页面清单被删掉一页、
 * 判据被改成 all-of、自测被关掉，都不会有人发现。
 *
 * 所以这套守四件事：
 *   ① 页面清单与路由表**对齐**（2026-12-08 起不再手抄九页：router/index.ts 里每个非重定向
 *      路径都必须在工具里有对应 hash；手抄清单漏掉「运动指南 / 本周变化 / 用药 / 宫缩计时 /
 *      胎动计数」这 5 页，害得十几轮报告里的「九页面 9/9」都不完整）；
 *   ② README 指得到这个工具；
 *   ③ 判据自测真跑得通（--selftest 全过，项数不许缩水）；
 *   ④ 反例：把 anyOfHit 从 some 改成 every（就是本轮踩的那个坑）⇒ 自测必须变红。
 *
 * 用法：node tools/verify/verify_device_audit.js
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ENV = require('./_env');

const REPO = ENV.REPO || path.resolve(__dirname, '..', '..');
const TOOL = path.join(REPO, 'tools', 'device', 'nine_pages.js');
const README = path.join(__dirname, 'README.md');
const ROUTER = path.join(REPO, 'frontend', 'src', 'router', 'index.ts');

const ROUTES = ['#/', '#/record', '#/stats', '#/diary', '#/album', '#/checkup-schedule', '#/diet', '#/checklist', '#/settings'];
const EXTRA_ROUTES = ['#/exercise-guide', '#/weekly-detail', '#/dose-plan', '#/contraction-timer', '#/fetal-movement-counter', '#/postpartum', '#/settings/network'];
const NAMES = ['首页', '记录', '统计', '日记', '相册', '产检', '饮食', '清单', '设置',
  '运动指南', '本周变化', '用药补充', '宫缩计时', '胎动计数', '月子', '组网与 Web 访问'];

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}

function runSelf(file) {
  return spawnSync(process.execPath, [file, '--selftest'], { encoding: 'utf8', timeout: 120000 });
}

/** 从 vue-router 配置里抠出「真页面」的 hash 清单（排除重定向、通配兜底） */
function routerHashes() {
  if (!fs.existsSync(ROUTER)) return null;
  const out = [];
  for (const line of fs.readFileSync(ROUTER, 'utf8').split('\n')) {
    const m = /\bpath:\s*'([^']*)'/.exec(line);
    if (!m) continue;
    const p = m[1];
    if (/redirect:/.test(line)) continue;          // calendar / reference 等别名
    if (p.includes(':pathMatch')) continue;        // 兜底 404
    out.push(p === '/' ? '#/' : (p.startsWith('/') ? '#' + p : '#/' + p));
  }
  // 顶层 '/'（MainLayout）与子路由 '' 都归一成 '#/'，去重后才是页面数
  return [...new Set(out)];
}

// ---- A. 静态：页面清单必须和路由表一致 ----
console.log('\nA. 页面清单与路由表对齐');
check('工具文件存在', fs.existsSync(TOOL), TOOL);
const src = fs.existsSync(TOOL) ? fs.readFileSync(TOOL, 'utf8') : '';
for (const r of ROUTES.concat(EXTRA_ROUTES)) check(`路由在清单里 ${r}`, src.includes(`'${r}'`));
for (const n of NAMES) check(`页面名在清单里 ${n}`, new RegExp(`name: '${n}'`).test(src));
check('README 指到 tools/device', fs.readFileSync(README, 'utf8').includes('tools/device/'));

const hashes = routerHashes();
check('读得到路由表（frontend/src/router/index.ts）', !!hashes, ROUTER);
if (hashes) {
  const missing = hashes.filter((h) => !src.includes(`'${h}'`));
  check(`路由表 ${hashes.length} 页全部在工具清单里`, missing.length === 0, missing.join(', '));
  // 反向：工具里列的 hash 也必须是真实路由（防止写了 #/somewhere 却根本不存在 —— 那样永远 404 白屏）
  const listed = (src.match(/hash: '(#[^']*)'/g) || []).map((s) => s.slice(7, -1));
  const bogus = listed.filter((h) => !hashes.includes(h));
  check('工具里没有不存在的 hash', bogus.length === 0, bogus.join(', '));
  check('路由表页数 = 16（加页必须同步加检查）', hashes.length === 16, `实际 ${hashes.length}`);
}

// ---- B. 判据自测真能跑（工具自己的 --selftest） ----
console.log('\nB. 判据自测（--selftest）');
const sel = runSelf(TOOL);
const selOk = sel.status === 0 && !/❌/.test(sel.stdout || '');
check('selftest 退出码 0 且无 ❌', selOk, (sel.stdout || '').trim().split('\n').slice(-1)[0]);
const cnt = (sel.stdout || '').match(/(\d+) 项全部通过/);
check('自测项数 ≥ 9', !!cnt && Number(cnt[1]) >= 9, cnt ? cnt[0] : '没打印通过项数');

// ---- C. 反例：把 anyOf 改成 all-of，自测必须变红 ----
console.log('\nC. 反例（判据被改成「必须全中」时必须变红）');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-devaudit-'));
const broken = path.join(T, 'nine_pages_broken.js');
let counter = null;
try {
  const mutated = src.replace('return list.some((d) =>', 'return list.every((d) =>');
  check('反例文件确实被改坏（some → every）', mutated !== src);
  fs.writeFileSync(broken, mutated);
  const r = runSelf(broken);
  counter = (r.status !== 0) || /❌/.test(r.stdout || '');
  check('改成 all-of 后自测变红（exit≠0 或有 ❌）', counter, `exit=${r.status}`);
} catch (e) {
  counter = null;
  check('反例执行异常', false, e.message);
} finally {
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
}

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
