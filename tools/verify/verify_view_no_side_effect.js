/**
 * 「页面挂载不许写业务数据」护栏（纯静态，毫秒级）
 *
 * 【为什么要这一套】
 * 2026-12-08 真机巡检发现：只要点开 `#/contraction-timer`，页面 onMounted 就会
 * `startSession(pid)` —— **看一眼 ≠ 在记录**，但库里会多一条 `end_time=NULL` 的会话，
 * 首页随之长期显示「计时中…」，会话数一路虚增（真机库里已躺着 4 条这样的空会话，
 * 最近一条就是当天点开页面产生的，还是巡检脚本自己踩出来的）。
 *
 * 判据（静态，可反证）：
 *   A. 每个 `frontend/src/views/*.vue` 的 onMounted 块里，不许直接调用
 *      写库型 API（startSession / createSession / recordKick / createXxx / postXxx）；
 *      恢复类（resumeSession / resumeTodayIfAny / listXxx）是允许的。
 *   B. 反例：把 `await startSession(pid)` 塞回 onMounted ⇒ 本套件必须变红。
 *
 * C. 块边界按大括号配对取，不按「行首 `})`」截 —— 后者有两个坑：
 *    1) onMounted 里嵌套回调收尾的 `})` 会把块截短 → 后面藏着的写调用看不见（假阴性）；
 *    2) 项目里有些文件的 onMounted 不在文件末尾，找不到 `\n})` 时会一路取到文件结尾，
 *       把后面的保存/更新函数也纳入检查 → 假阳性，且判据指错地方
 *       （实测 DosePlanView 162 → 5927 字符、RecordView 237 → 25850）。
 * 反例：C1 写调用在 onMounted 之外必须不判红；C2 写调用藏在内层 `})` 之后必须判红。
 *
 * 只读源码，不联网、不构建。用法：node tools/verify/verify_view_no_side_effect.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ENV = require('./_env');
const REPO = ENV.REPO || path.resolve(__dirname, '..', '..');
const VIEWS = path.join(REPO, 'frontend', 'src', 'views');

/**
 * 取 onMounted 的完整回调块：从 `onMounted(` 后第一个 `{` 起做大括号配对。
 * 实现放在 `_vue_block.js`，与本套件之外的使用方共用（别再各写一份）。
 */
const { onMountedBlock } = require('./_vue_block');

// 写库型 API（业务侧）+ HTTP 写动词（漏网口子：页面挂载时 POST 也算写）
const WRITE_API = /\b(startSession|createSession|createContraction|recordKick|recordContraction)\s*\(|\baxios\s*\.\s*(post|put|patch|delete)\s*\(|\bapi\s*\.\s*(post|put|patch|delete)\s*\(/;

function checkFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  const { block, at, broken } = onMountedBlock(src);
  if (at < 0 || !block) return { ok: true, skip: true };
  if (broken) return { ok: false, why: `块解析失败（${broken}）` };
  const hit = WRITE_API.exec(block);
  return hit ? { ok: false, why: hit[0].replace(/\s+/g, '') } : { ok: true };
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}

console.log('\nA. 视图 onMounted 不得直接写业务数据');
const files = fs.readdirSync(VIEWS).filter((f) => f.endsWith('.vue'));
check('找到视图文件（≥ 10 个）', files.length >= 10, `实际 ${files.length}`);
for (const f of files) {
  const r = checkFile(path.join(VIEWS, f));
  if (r.skip) continue;
  check(`${f} 的 onMounted 无写库调用`, r.ok, r.why ? `调用了 ${r.why}` : '');
}

// 重点点名：这两个页面曾经踩过「打开即写」
for (const f of ['ContractionTimerView.vue', 'FetalMovementCounterView.vue']) {
  check(`${f} 存在`, fs.existsSync(path.join(VIEWS, f)));
}

// A2. 块边界必须按大括号配对取：块要收起于 `}`，且不得吞掉文件后段
console.log('\nA2. 块边界（按大括号配对，不按行首 `})` 截）');
for (const f of files) {
  const src = fs.readFileSync(path.join(VIEWS, f), 'utf8');
  const { block, at } = onMountedBlock(src);
  if (at < 0) continue;
  check(`${f} 块头正确 / 块尾是 }`, block.startsWith('onMounted(') && block.endsWith('}'),
    `len=${block.length} tail=${JSON.stringify(block.slice(-12))}`);
}
{
  const src = fs.readFileSync(path.join(VIEWS, 'RecordView.vue'), 'utf8');
  const { block } = onMountedBlock(src);
  check('RecordView 的块不再吞掉文件后段（< 800 字符）', block.length > 0 && block.length < 800, `len=${block.length}`);
}

// B. 反例：把写库调用塞回 onMounted，检测必须报红
console.log('\nB. 反例（onMounted 里偷偷建会话必须被抓到）');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-viewside-'));
try {
  const victim = path.join(T, 'ContractionTimerView.vue');
  const src = fs.readFileSync(path.join(VIEWS, 'ContractionTimerView.vue'), 'utf8');
  const mutated = src.replace('onMounted(async () => {', 'onMounted(async () => {\n  await startSession(pid);');
  check('反例文件确实被改坏', mutated !== src);
  fs.writeFileSync(victim, mutated);
  const r = checkFile(victim);
  check('反例被抓到（ok=false）', r.ok === false, JSON.stringify(r));
} catch (e) {
  check('反例执行异常', false, e.message);
} finally {
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
}

// C. 边界反例：既不许放过「藏在嵌套 }) 之后」的写调用，也不许冤枉 onMounted 之外的正常保存函数
console.log('\nC. 边界反例（截短 = 假阴性 / 吞后段 = 假阳性）');
const T2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-viewside2-'));
try {
  const nested = path.join(T2, 'nested.vue');
  fs.writeFileSync(nested, [
    '<script setup>',
    'import { onMounted, ref } from "vue";',
    'const pid = ref(0);',
    'onMounted(async () => {',
    '  listSessions(pid.value).then((r) => {',
    '    pid.value = r.id;',
    '  })',
    '  await startSession(pid.value);',
    '  })',
    '</script>',
  ].join('\n'));
  const r1 = checkFile(nested);
  check('C1 内层 }) 之后的 startSession 被抓到', r1.ok === false, JSON.stringify(r1));

  const outside = path.join(T2, 'outside.vue');
  fs.writeFileSync(outside, [
    '<script setup>',
    'import { onMounted } from "vue";',
    'onMounted(() => {',
    '  load();',
    '})',
    'function saveWeight() {',
    '  return api.post("/weights", { kg: 60 });',
    '}',
    '</script>',
  ].join('\n'));
  const r2 = checkFile(outside);
  check('C2 onMounted 之外的保存函数不误判（假阳性）', r2.ok === true, JSON.stringify(r2));

  const postOnMount = path.join(T2, 'post-on-mount.vue');
  fs.writeFileSync(postOnMount, [
    '<script setup>',
    'import { onMounted } from "vue";',
    'onMounted(async () => {',
    '  await api.post("/daily-records", { mood: 1 });',
    '})',
    '</script>',
  ].join('\n'));
  const r3 = checkFile(postOnMount);
  check('C3 onMounted 里 POST 也算写（漏网口子）', r3.ok === false, JSON.stringify(r3));
} catch (e) {
  check('边界反例执行异常', false, e.message);
} finally {
  try { fs.rmSync(T2, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
}

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
