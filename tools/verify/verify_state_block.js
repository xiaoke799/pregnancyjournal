#!/usr/bin/env node
/**
 * 状态块（StateBlock）接线核查 + 三态互斥体检
 *
 * 【背景】
 * 「加载中 / 真的没有 / 加载失败」这三态在本项目到处都需要，但此前：
 *   · AlbumView / ChecklistView / CheckupScheduleView **各写一套** `.empty-state`
 *     （样式、文案、图标大小全不一致），其中两处用 **emoji 📋** 做图标 ——
 *     安卓 WebView 强制反色时彩色 emoji 会变形（项目注释里反复强调过这点）；
 *   · 记录页**根本没有加载态**：取数期间页面一片空白；
 *     取数失败时二十多个分类照常渲染、每个显示「+」，
 *     看上去像"这天什么都没记" —— 数据明明好好地在那儿。
 *
 * 后者是 P2-12 那类"静默失败伪装成空数据"的组件级版本，
 * 已被本仓库列为反复踩的坑（数据一条没丢，用户却以为丢了）。
 *
 * 【本套件钉住】
 *   ① StateBlock 组件存在，且 loading / empty / error 三态都在；
 *   ② 三个页面**真的改用了** StateBlock（旧的内联 .empty-state 已消失）；
 *   ③ 记录页加载期间**不渲染** RecordList（否则显示"二十多项全没记"）；
 *   ④ 记录页的加载态与失败态**互斥**（不能同时为真）；
 *   ⑤ 页面里不再残留自写的 `.empty-state` 样式（避免又出现第二套实现）；
 *   ⑥ 冲突弹窗（components/sync/ConflictResolveDialog.vue）同样是三态互斥：
 *     取数失败走错误态 + 重试，不许落到「没有待处理的冲突」空态，也不许留上一次的旧列表
 *     （2026-12-21 P3-24：原先 catch 只弹 toast，失败被伪装成「两边一致」）。
 *
 * 【反例自检】（CS-01）
 *   R1 把记录页的「加载中不渲染列表」去掉 ⇒ 必须判红
 *   R2 让加载态与失败态同时可渲染 ⇒ 必须判红
 *   R3 把 StateBlock 的 error 态改回 empty ⇒ 必须判红
 *   R4 去掉 .stage-unknown 的 background ⇒ 必须判红
 *   R5~R8 冲突弹窗的错误态分支失效 / catch 不写 loadError / 失败不清旧列表 / 删掉错误态整块 ⇒ 必须判红
 *
 * 用法：node tools/verify/verify_state_block.js
 */
'use strict'

const fs = require('fs')
const path = require('path')

const env = require('./_env')
const REPO = env.REPO
const SRC = path.join(REPO, 'frontend', 'src')
const SB = path.join(SRC, 'components', 'common', 'StateBlock.vue')

/**
 * 剥掉注释（只剥整行行注释与块注释，不动代码）。
 *
 * ⚠️ 必须剥：注释里常提到类名（例如「没有 .stage-unknown 规则」），
 *    正则会先命中注释里的那段，把真正带 background 的规则漏掉（实测踩过）。
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => (/^\s*\/\//.test(l) ? '' : l))
    .join('\n')
}

let pass = 0
let fail = 0
const failures = []
function ok(m) { pass++; console.log('  ✔ ' + m) }
function bad(m) { fail++; failures.push(m); console.log('  ✗ ' + m) }
function check(c, m) { c ? ok(m) : bad(m) }

console.log('='.repeat(60))
console.log('状态块接线 + 三态互斥核查')
console.log('='.repeat(60))

/* ---------- ① 组件本身 ---------- */
console.log('\n【A】StateBlock 组件本身')
check(fs.existsSync(SB), 'components/common/StateBlock.vue 存在')
if (!fs.existsSync(SB)) {
  console.log('\n组件缺失，后续断言无法进行 —— 判失败。')
  process.exit(1)
}
const sb = fs.readFileSync(SB, 'utf8')
for (const state of ['loading', 'empty', 'error']) {
  check(
    new RegExp(`'${state}'`).test(sb),
    `三态齐全：${state}`
  )
}
check(
  /state-skeleton|state-spinner|spinner/.test(sb),
  '加载态有可见的进度指示（不是只有一行文字）'
)
check(
  /prefers-reduced-motion/.test(sb),
  '加载转圈尊重 prefers-reduced-motion（动效偏好关掉时不转）'
)
check(
  /\$slots\.action|slot name="action"/.test(sb),
  '支持操作插槽（错误态要能放「重试」，空态要能放「去添加」）'
)

/* ---------- ② 各页面真的改用了 ---------- */
console.log('\n【B】各页面真的改用了 StateBlock')
const PAGES = [
  { file: 'views/AlbumView.vue', label: '相册' },
  { file: 'views/ChecklistView.vue', label: '待产清单' },
  { file: 'views/CheckupScheduleView.vue', label: '产检排期' },
  { file: 'views/RecordView.vue', label: '记录页' },
]
for (const p of PAGES) {
  const abs = path.join(SRC, p.file)
  if (!fs.existsSync(abs)) { bad(`${p.label}：文件不存在 ${p.file}`); continue }
  const src = fs.readFileSync(abs, 'utf8')
  check(
    src.includes('StateBlock'),
    `${p.label}：用了 StateBlock`
  )
  check(
    /import\s+StateBlock\s+from\s+'@\/components\/common\/StateBlock\.vue'/.test(src),
    `${p.label}：StateBlock 确实被 import（不是只写了标签名）`
  )
  // 旧的内联空态样式应已消失（避免又出现第二套实现）
  const hasOldStyle = /\.empty-state\s*\{/.test(src)
  check(
    !hasOldStyle,
    `${p.label}：不再残留自写的 .empty-state 样式（统一走共享组件）`
  )
}

/* ---------- ③ emoji 图标 ---------- */
console.log('\n【C】状态块图标不用 emoji（安卓 WebView 强制反色会变形）')
for (const p of PAGES) {
  const abs = path.join(SRC, p.file)
  if (!fs.existsSync(abs)) continue
  const src = fs.readFileSync(abs, 'utf8')
  // 只看模板区里空态附近的 emoji
  const usesEmojiInEmpty = /class="empty-icon"\s*>\s*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src)
  check(!usesEmojiInEmpty, `${p.label}：空态图标不是 emoji`)
}

/* ---------- ④ 记录页加载期间不渲染列表 ---------- */
console.log('\n【D】记录页：加载中/失败时不渲染分类列表')
{
  const src = fs.readFileSync(path.join(SRC, 'views/RecordView.vue'), 'utf8')
  const m = src.match(/<RecordList[\s\S]{0,400}?\/>/)
  check(!!m, '找到 RecordList 的用法')
  if (m) {
    const tag = m[0]
    check(
      /v-if\s*=\s*"[^"]*recordsLoading[^"]*"/.test(tag) ||
      /v-if\s*=\s*"[^"]*recordsError[^"]*"/.test(tag),
      'RecordList 带 v-if：加载中/失败时不渲染'
    )
  }
  check(
    /const\s+recordsLoading\s*=\s*ref/.test(src),
    '有 recordsLoading 状态（此前完全没有加载态）'
  )
  check(
    /recordsLoading\.value\s*=\s*true/.test(src) && /recordsLoading\.value\s*=\s*false/.test(src),
    'recordsLoading 在取数前后被置位（不是只声明不用）'
  )
  check(
    /finally\s*\{[\s\S]{0,80}?recordsLoading\.value\s*=\s*false/.test(src),
    'recordsLoading 在 finally 里复位（异常路径也不会永远转圈）'
  )
}

/* ---------- ⑤ 三态互斥 ---------- */
console.log('\n【E】加载态与失败态互斥')
{
  const src = fs.readFileSync(path.join(SRC, 'views/RecordView.vue'), 'utf8')
  // 取数失败时必须清掉 loading（否则两个状态同时为真）
  check(
    /recordsError\.value\s*=[^;]*[\s\S]{0,400}?recordsLoading\.value\s*=\s*false/.test(src) ||
    /recordsLoading\.value\s*=\s*false[\s\S]{0,400}?recordsError\.value\s*=/.test(src),
    '取数失败的路径上 loading 会被复位'
  )
  // 模板层：加载态条件里排除 error
  check(
    /v-if\s*=\s*"recordsLoading\s*&&\s*!recordsError"/.test(src),
    '模板层：加载态条件显式排除失败态（两者不同时渲染）'
  )
  // 错误态用 v-else-if ⇒ 与加载态天然互斥
  check(
    /v-else-if\s*=\s*"recordsError"/.test(src),
    '错误态用 v-else-if ⇒ 与加载态结构上互斥'
  )
}

/* ---------- ⑥ 动态拼接的类名必须有对应 CSS 规则 ---------- */
console.log('\n【F】动态拼接的类名：取值有、CSS 规则也必须有')
{
  // 背景：`.countdown-card` 的类名是 `'stage-' + stageKey` 拼出来的，
  // 而 stageKey 有 'unknown' 取值（没有孕期档案 / 预产期无效）。
  // 此前**没有 .stage-unknown 规则** ⇒ 卡片拿不到背景渐变，
  // 只剩 `color: white` 的白字落在页面浅色底上 ⇒ 整块文字几乎看不见。
  // 这类"取值有、CSS 规则无"的漏洞，静态看模板与看样式表都发现不了 ——
  // 必须把「取值集合」与「规则集合」对着比。
  const gest = fs.readFileSync(path.join(SRC, 'utils', 'gestational.ts'), 'utf8')
  const dash = fs.readFileSync(path.join(SRC, 'views', 'DashboardView.vue'), 'utf8')

  // stageKey 的联合类型里的全部取值。
  // ⚠️ 正则不能写成 `stageKey:\s*([^;]+)` 那样一路吃到分号 ——
  //    那会把整个文件后面所有的 'xxx' 都算进来（实测抓出一堆不存在的 .stage-day）。
  //    只取**第一行**（联合类型就写在那一行）。
  const typeMatch = gest.match(/stageKey:\s*([^;\n]+)/)
  const values = typeMatch
    ? [...typeMatch[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
    : []
  check(values.length > 0, `能从 gestational.ts 解析出 stageKey 的取值（${values.join(', ')}）`)

  // 模板里拼接出来的类名前缀
  const classMatch = dash.match(/'stage-'\s*\+/)
  check(!!classMatch, "DashboardView 的类名是 'stage-' + … 拼出来的（动态类名 ⇒ 静态扫不到）")

  // CSS 里必须每个取值都有规则，且规则里**真的写了 background**。
  // ⚠️ 只查「有没有这条选择器」不够 —— 写了个空规则 `.stage-unknown { }` 照样是
  //    「白字落在浅底上」，但判据会判绿。必须连 background 一起看。
  for (const v of values) {
    // ⚠️ 必须在**剥掉注释之后**的源码里找规则 ——
    //    注释里提到了 `.stage-unknown 规则` 这种字样，
    //    正则会先命中注释里的那段，把真正带 background 的规则漏掉（实测踩过）。
    const dashCode = stripComments(dash)
    const rule = dashCode.match(new RegExp(`\\.stage-${v}\\b[^{]*\\{([^}]*)\\}`))
    const hasSelector = !!rule
    const hasBg = hasSelector && /background\s*:/.test(rule[1])
    check(
      hasSelector && hasBg,
      hasSelector && hasBg
        ? `.stage-${v} 有带 background 的 CSS 规则（否则白字落在浅底上，看不见）`
        : `.stage-${v} ${hasSelector ? '有选择器但没写 background' : '没有对应 CSS 规则'}`
    )
  }

  // 反向：CSS 里不应有模板从没拼出来的 stage-* 规则（多半是改名后留下的孤儿）
  const cssStages = [...stripComments(dash).matchAll(/\.stage-([a-z]+)\s*\{/g)].map((m) => m[1])
  const orphan = cssStages.filter((v) => !values.includes(v))
  check(
    orphan.length === 0,
    orphan.length === 0
      ? 'CSS 里没有孤儿 .stage-* 规则'
      : `CSS 里有模板不会拼出来的 .stage-* 规则（改名残留）：${orphan.join(', ')}`
  )
}

/* ---------- 反例自检 ---------- */
console.log('\n【G】反例自检')
{
  const p = path.join(SRC, 'views/RecordView.vue')
  const orig = fs.readFileSync(p, 'utf8')
  try {
    // R1：去掉「加载中不渲染列表」
    const broken = orig.replace(
      /v-if="!recordsLoading && !recordsError"\s*(\n\s*)?:date="selectedDate"/,
      ':date="selectedDate"'
    )
    fs.writeFileSync(p, broken, 'utf8')
    const now = fs.readFileSync(p, 'utf8')
    const m = now.match(/<RecordList[\s\S]{0,400}?\/>/)
    const stillGuarded = m && /v-if\s*=\s*"[^"]*recordsLoading[^"]*"/.test(m[0])
    if (!stillGuarded) ok('反例 R1：去掉加载态的 v-if 后能被识破（有效）')
    else bad('反例 R1 失效：去掉 v-if 后仍测不出')
  } finally {
    fs.writeFileSync(p, orig, 'utf8')
  }
}
{
  const p = path.join(SRC, 'views/RecordView.vue')
  const orig = fs.readFileSync(p, 'utf8')
  try {
    // R2：让加载态与失败态同时可渲染
    const broken = orig.replace(
      'v-if="recordsLoading && !recordsError"',
      'v-if="recordsLoading"'
    )
    fs.writeFileSync(p, broken, 'utf8')
    const now = fs.readFileSync(p, 'utf8')
    const exclusive = /v-if\s*=\s*"recordsLoading\s*&&\s*!recordsError"/.test(now)
    if (!exclusive) ok('反例 R2：加载态不再排除失败态后能被识破（有效）')
    else bad('反例 R2 失效：改成 v-if="recordsLoading" 后仍测不出')
  } finally {
    fs.writeFileSync(p, orig, 'utf8')
  }
}
{
  // R3：StateBlock 的 error 态被改回 empty
  const orig = fs.readFileSync(SB, 'utf8')
  try {
    const broken = orig.replace("'error'", "'empty'")
    fs.writeFileSync(SB, broken, 'utf8')
    const now = fs.readFileSync(SB, 'utf8')
    const hasError = /'error'/.test(now)
    if (!hasError) ok('反例 R3：error 态被抹掉后能被识破（有效）')
    else bad('反例 R3 失效：抹掉 error 态后仍测不出')
  } finally {
    fs.writeFileSync(SB, orig, 'utf8')
  }
}

{
  // R4：删掉 .stage-unknown 规则 ⇒ F 段必须判红
  // （这条判据是本轮真抓到一个 bug 的：没有 .stage-unknown 时首页 hero 区白字看不清）
  const p = path.join(SRC, 'views', 'DashboardView.vue')
  const orig = fs.readFileSync(p, 'utf8')
  try {
    // 把 background 去掉（而不是删整块规则）——
    // 「写了选择器却没给背景」正是这个 bug 的真实形态（白字落在浅底上），
    // 也是判据最容易放过的那一种。
    const stripped = orig.replace(
      /(\.countdown-card\.stage-unknown\s*\{[^}]*?)background\s*:[^;]+;/,
      '$1/* background 被去掉 */'
    )
    fs.writeFileSync(p, stripped, 'utf8')
    const now = fs.readFileSync(p, 'utf8')
    const rule = stripComments(now).match(/\.stage-unknown\b[^{]*\{([^}]*)\}/)
    const stillHasBg = rule && /background\s*:/.test(rule[1])
    if (!stillHasBg) ok('反例 R4：去掉 .stage-unknown 的 background 后能被识破（有效）')
    else bad('反例 R4 失效：去掉 background 后仍测不出')
  } finally {
    fs.writeFileSync(p, orig, 'utf8')
  }
}

/* ---------- ⑦ 冲突弹窗：取数失败不能伪装成「没有待处理的冲突」 ---------- */
console.log('\n【H】冲突弹窗三态互斥（取数失败 ≠ 没有冲突）')
/**
 * 冲突弹窗的判据（纯函数：同一份判据既查真文件，也查内存里改坏的副本）。
 * 背景：load() 的 catch 原来只弹一个 toast，弹窗主体照常落到「没有待处理的冲突」——
 * 用户以为手机和 NAS 一致就把冲突放着不管（P2-12 同类：失败伪装成空数据）。
 * 失败必须是独立一态：模板顺序 loading → loadError → empty；清掉旧列表；带重试。
 */
function conflictDialogFails(src) {
  const fails = []
  const t = src.indexOf('<template>')
  const s = src.indexOf('<script')
  const tpl = t >= 0 && s > t ? src.slice(t, s) : ''
  const script = s >= 0 ? src.slice(s) : ''
  const iLoading = tpl.indexOf('v-if="loading"')
  const iError = tpl.indexOf('v-else-if="loadError"')
  const iEmpty = tpl.indexOf('v-else-if="!items.length"')
  if (!/const\s+loadError\s*=\s*ref/.test(script)) fails.push('没有 loadError 状态')
  if (!/loadError\.value\s*=\s*''/.test(script)) fails.push('load() 开头没有清空上一次的 loadError（重试成功后会卡在错误态）')
  const catchM = script.match(/catch\s*\([^)]*\)\s*\{([\s\S]{0,400}?)\n\s*\}/)
  if (!catchM) fails.push('load() 里找不到 catch 分支')
  else {
    if (!/loadError\.value\s*=/.test(catchM[1])) fails.push('catch 里没有写入 loadError（失败会被当成空态）')
    if (!/items\.value\s*=\s*\[\]/.test(catchM[1])) fails.push('失败后没有清掉旧列表（会显示上一次的过期数据）')
  }
  if (!(iLoading >= 0 && iError > iLoading && iEmpty > iError)) {
    fails.push('模板三态顺序必须是 loading → loadError → empty（失败时不能落到「没有待处理的冲突」）')
  }
  const errBlock = iError >= 0 ? tpl.slice(iError, iEmpty > iError ? iEmpty : iError + 800) : ''
  if (!/@click="load"/.test(errBlock)) fails.push('错误态里没有重试按钮（@click="load"）')
  return fails
}
{
  const p = path.join(SRC, 'components', 'sync', 'ConflictResolveDialog.vue')
  const src = fs.readFileSync(p, 'utf8')
  const fails = conflictDialogFails(src)
  check(
    fails.length === 0,
    fails.length === 0
      ? 'ConflictResolveDialog：取数失败走错误态 + 重试，不落空态、不留旧列表'
      : `ConflictResolveDialog 三态不互斥：${fails.join('；')}`
  )

  // 反例自检（只改内存里的副本，不写源码文件）
  const mut1 = src.replace('v-else-if="loadError"', 'v-else-if="loadErrorHidden"')
  check(conflictDialogFails(mut1).length > 0, '反例 R5：错误态分支失效后能被识破（有效）')

  const mut2 = src.replace("loadError.value = e?.message || '读取冲突列表失败'", '')
  check(conflictDialogFails(mut2).length > 0, '反例 R6：catch 不再写 loadError（退回只弹 toast）后能被识破（有效）')

  const mut3 = src.replace(/(catch\s*\([^)]*\)\s*\{[\s\S]{0,120}?)items\.value\s*=\s*\[\]/, '$1')
  check(conflictDialogFails(mut3).length > 0, '反例 R7：失败后不清旧列表（留过期数据）能被识破（有效）')

  const a = src.indexOf('    <div v-else-if="loadError"')
  const b = src.indexOf('    <div v-else-if="!items.length"', a)
  const mut4 = a >= 0 && b > a ? src.slice(0, a) + src.slice(b) : src
  check(!/v-else-if="loadError"/.test(mut4) && conflictDialogFails(mut4).length > 0,
    '反例 R8：整块错误态删掉（落回空态）后能被识破（有效）')
}

console.log('\n' + '='.repeat(60))
console.log(`状态块接线 + 三态互斥核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('失败项：')
  for (const f of failures) console.log('  · ' + f)
}
console.log('='.repeat(60))
process.exitCode = fail ? 1 : 0
