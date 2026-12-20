#!/usr/bin/env node
/**
 * 图表库（ECharts）不在首屏静态依赖链 —— 静态依赖链体检
 *
 * 【背景】
 * ECharts + zrender 实测 505 KB raw / 170 KB gzip，是本项目最大的单个依赖。
 * 只要哪个视图 `import VChart from 'vue-echarts'`（或 `import ... from 'echarts/*'`），
 * Vite 就会把图表库放进那个视图 chunk 的**静态依赖**，
 * 于是「用户还没看到图 / 图根本没数据」时也照下不误。
 *
 * 已修过的两处：
 *   · 记录页（2026-12-08）：`StatsPanel` 改成 `defineAsyncComponent`；
 *   · 首页 + 统计页每张卡（2026-12-20）：统一走 `ChartContainer`
 *     （动态 import + IntersectionObserver 进入视口才渲染）。
 *
 * 【为什么静态扫就够】
 * Vite 的产物里，**静态** import 表现为 chunk 顶部的 `import{...}from"./xxx.js"`；
 * **动态** import 表现为 `import("./xxx.js")`（且通常挂在 `__vite__mapDeps` 的依赖表里）。
 * 两者在产物里形态不同 ⇒ 扫产物即可判定「图表库是不是被静态拉进这条链」，
 * 不需要起浏览器。
 *
 * ⚠️ 但这只证明「没被静态拉进去」，**不证明「点开能画出来」** ——
 *    那是 `shot_record_stats_async.js`（真浏览器）的职责。两者互补，不互相替代。
 *
 * 【判据】
 *   ① 源码里除 `ChartContainer.vue` 外，不许再出现 `from 'vue-echarts'` / `from 'echarts/...'`；
 *   ② 构建产物里，首页/记录页/统计页 chunk 的**静态**依赖闭包不得包含图表库 chunk；
 *   ③ 图表库 chunk 必须仍然存在（不许为了让它"消失"把功能删了）。
 *
 * 【反例自检】
 *   R1 在 DashboardView 里加回静态 import ⇒ 必须红
 *   R2 把 ChartContainer 的动态 import 改成静态 ⇒ 必须红
 *
 * 用法：node tools/verify/verify_chart_lazy_loading.js
 *   --skip-build   跳过构建（只跑源码断言，用于产物不存在时）
 */
'use strict'

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const env = require('./_env')
const REPO = env.REPO
const FRONTEND = path.join(REPO, 'frontend')
const SRC = path.join(FRONTEND, 'src')
const UI_DIR = path.join(REPO, 'app', 'ui')
// 产物目录可用 PJ_ASSETS_DIR 覆盖（与 tools/device 下的脚本做法一致）：
// 并行会话共用 app/ui 时，可指向独立构建目录，避免互踩。
const ASSETS_DIR = process.env.PJ_ASSETS_DIR
  ? path.join(process.env.PJ_ASSETS_DIR, 'assets')
  : path.join(UI_DIR, 'assets')


/**
 * 剥掉注释（只看注释，不动代码）。
 *
 * ⚠️ 用整行匹配而不是 `s.replace(/^\s*\/\/.*$/gm, '')`：
 *    后者会把「行首有 // 的行」整行删掉，但当一行代码前面紧跟着注释行时，
 *    连代码一起被吞（实测：注入的 `import VChart from 'vue-echarts'` 连带消失，
 *    反例自检因此"失效"—— 检查自己有 bug 却以为被测代码有 bug）。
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
console.log('图表库按需加载核查（静态依赖链）')
console.log('='.repeat(60))

/* ---------- ① 源码断言：静态 import 只能出现在 ChartContainer ---------- */
console.log('\n【A】源码里不许有图表库的静态 import')
function walk(dir, out = []) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(vue|ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}
const srcFiles = walk(SRC)
const offenders = []
for (const f of srcFiles) {
  if (path.basename(f) === 'ChartContainer.vue') continue
  const s = fs.readFileSync(f, 'utf8')
  // 只看真正的 import 语句（排除注释里的说明文字）
  const code = stripComments(s)
  for (const m of code.matchAll(/^\s*import\s+[\s\S]*?from\s+['"](vue-echarts|echarts[^'"]*)['"]/gm)) {
    offenders.push(`${path.relative(SRC, f).split(path.sep).join('/')} → ${m[1]}`)
  }
}
check(
  offenders.length === 0,
  offenders.length === 0
    ? '除 ChartContainer.vue 外，源码里没有 vue-echarts / echarts 的静态 import'
    : `发现静态 import：${offenders.join(', ')}`
)

/* ---------- ② ChartContainer 必须是动态 import ---------- */
console.log('\n【B】ChartContainer 必须用动态 import')
const ccPath = path.join(SRC, 'components', 'common', 'ChartContainer.vue')
if (!fs.existsSync(ccPath)) {
  bad('找不到 frontend/src/components/common/ChartContainer.vue')
} else {
  const cc = fs.readFileSync(ccPath, 'utf8')
  const code = stripComments(cc)
  // 动态 import 有两种写法：`await import('x')` 与 `Promise.all([import('x'), …])`。
  // 只认前者会漏判 —— 判据本身成了摆设。
  const dynamic = [...code.matchAll(/\bimport\(\s*['"](echarts[^'"]*|vue-echarts)['"]\s*\)/g)].map((m) => m[1])
  check(dynamic.length >= 2, `ChartContainer 用动态 import 加载图表库（命中 ${dynamic.length} 处：${[...new Set(dynamic)].join(', ')}）`)
  const staticImp = [...code.matchAll(/^\s*import\s+[\s\S]*?from\s+['"](vue-echarts|echarts[^'"]*)['"]/gm)]
  check(staticImp.length === 0, 'ChartContainer 内部也没有静态 import（静态会把图表库拉回首屏）')
  check(/IntersectionObserver/.test(cc), 'ChartContainer 用了 IntersectionObserver（可见才渲染）')
  check(
    /typeof\s+IntersectionObserver\s*===\s*['"]undefined['"]/.test(cc),
    'ChartContainer 有「不支持 IntersectionObserver 就直接加载」的降级（不能因优化让图出不来）'
  )
}

/* ---------- ③ 产物断言：静态依赖链里不含图表库 ---------- */
console.log('\n【C】构建产物的静态依赖链不含图表库')
const skipBuild = process.argv.includes('--skip-build')
const hasAssets = fs.existsSync(ASSETS_DIR) && fs.readdirSync(ASSETS_DIR).some((f) => f.endsWith(".js"))

if (skipBuild || !hasAssets) {
  console.log('  ⚠ 跳过产物检查（' + (skipBuild ? '--skip-build' : 'app/ui/assets 无 JS 产物') + '）—— 记为 Not run')
} else {
  const files = {}
  for (const f of fs.readdirSync(ASSETS_DIR)) {
    if (!f.endsWith('.js')) continue
    files[f] = fs.readFileSync(path.join(ASSETS_DIR, f), "utf8")
  }

  // 图表库 chunk 的判定：文件名或内容里出现 echarts/zrender 特征
  const chartChunks = new Set()
  for (const [name, src] of Object.entries(files)) {
    if (/echarts|zrender|installCanvasRenderer/i.test(name)) { chartChunks.add(name); continue }
    // Vite 给动态 import 的 echarts 生成的 chunk 名可能不含 echarts（如 Axis-xxx / charts-xxx）
    // ⇒ 用内容特征兜底
    if (/(zrender|Painter|PathProxy|ECharts|echarts\/core)/.test(src) && src.length > 20000) {
      chartChunks.add(name)
    }
  }
  check(chartChunks.size > 0, `识别到 ${chartChunks.size} 个图表库 chunk（须仍然存在，不许把功能删掉）`)

  /** 递归收集某 chunk 的**静态** import 闭包 */
  function staticDeps(entry) {
    const seen = new Set()
    const stack = [entry]
    while (stack.length) {
      const n = stack.pop()
      if (seen.has(n) || !files[n]) continue
      seen.add(n)
      const src = files[n]
      // 静态 import 形态：`from"./x.js"` / `import"./x.js"`
      const re = /(?:^|[;\s}])(?:import[^'"]*?from\s*|import\s*)\s*"\.\/([^"]+\.js)"/g
      let m
      while ((m = re.exec(src))) stack.push(m[1])
    }
    seen.delete(entry)
    return seen
  }

  const targets = []
  for (const name of Object.keys(files)) {
    if (/^(DashboardView|RecordView|StatsPanel|StatsView|MetricCard)-/.test(name)) targets.push(name)
  }
  check(targets.length > 0, `找到 ${targets.length} 个相关视图 chunk`)

  for (const t of targets.sort()) {
    const deps = staticDeps(t)
    const hit = [...deps].filter((d) => chartChunks.has(d))
    check(
      hit.length === 0,
      hit.length === 0
        ? `${t} 的静态依赖闭包（${deps.size} 个 chunk）不含图表库`
        : `${t} 的静态依赖里含图表库 chunk：${hit.join(', ')}`
    )
  }
}

/* ---------- ④ 反例自检 ---------- */
console.log('\n【D】反例自检')
{
  // R1：源码里加回静态 import ⇒ A 段必须判红
  //
  // ⚠️ 注入位置要**确定**：不能靠正则找某处 import 再插一行 ——
  //    DashboardView 里 `import ChartContainer` 前面紧挨着一段「这里不许 import echarts」
  //    的注释，插进去的行会落到注释上方；而 A 段的判据要剥掉整行注释，
  //    于是「注入的静态 import」和它上面的注释一起被剥掉 ⇒ 反例自检假绿。
  //    追加到文件末尾最稳：不与任何注释相邻。
  const victim = path.join(SRC, 'views', 'DashboardView.vue')
  const orig = fs.readFileSync(victim, 'utf8')
  const injected = orig + "\nimport VChart from 'vue-echarts'\n"
  fs.writeFileSync(victim, injected, 'utf8')
  try {
    const code = stripComments(fs.readFileSync(victim, 'utf8'))
    const found = [...code.matchAll(/^\s*import\s+[\s\S]*?from\s+['"](vue-echarts|echarts[^'"]*)['"]/gm)]
    if (found.length === 0) bad('反例 R1 失效：注入静态 import 后仍测不出')
    else ok('反例 R1：源码加回静态 import ⇒ 能测出来（有效）')
  } finally {
    fs.writeFileSync(victim, orig, 'utf8')
  }
}
{
  // R2：ChartContainer 的动态 import 改成静态 ⇒ B 段必须判红
  const cc = fs.readFileSync(ccPath, 'utf8')
  const code = stripComments(cc)
  const dyn = [...code.matchAll(/\bimport\(\s*['"](echarts[^'"]*|vue-echarts)['"]\s*\)/g)]
  if (dyn.length < 2) bad('反例 R2 失效：本来就没有动态 import，判据无意义')
  else {
    // 模拟"改成静态"：把动态 import 替换成静态 import 语句，
    // 复刻 B 段的静态扫描判据，看它会不会判红。
    const turnedStatic = code.replace(
      /\bimport\(\s*['"](echarts[^'"]*|vue-echarts)['"]\s*\)/g,
      (_m, mod) => `__VUE_ECHARTS_STATIC__ from '${mod}'`
    )
    const nowStatic = [...turnedStatic.matchAll(/^\s*import\s+[\s\S]*?from\s+['"](vue-echarts|echarts[^'"]*)['"]/gm)]
    if (nowStatic.length === 0) {
      bad('反例 R2 失效：把动态 import 改成静态后，B 段判据仍测不出')
    } else {
      ok('反例 R2：动态 import 改成静态 ⇒ 能测出来（有效）')
    }
  }
}

console.log('\n' + '='.repeat(60))
console.log(`图表库按需加载核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('失败项：')
  for (const f of failures) console.log('  · ' + f)
}
console.log('='.repeat(60))
process.exitCode = fail ? 1 : 0
