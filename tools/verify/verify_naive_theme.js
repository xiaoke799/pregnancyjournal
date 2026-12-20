#!/usr/bin/env node
/**
 * naive-ui 按需主题：清单正确性 + 深色模式不静默回退
 *
 * 【背景】
 * naive-ui 官方的 `lightTheme` / `darkTheme` 是一个**含全部 89 个组件**的单一对象，
 * tree-shaking 拆不开（整体被引用）⇒ Calendar / Carousel / Tree / Mention / Upload ……
 * 这些本项目一个都没用的组件主题也全被下载（实测入口 chunk 里 naive-ui 主题部分
 * 239 KB 源码）。本项目改用 `frontend/src/styles/naive-theme-{light,dark}.ts`，
 * 清单由 `tools/build/gen_naive_theme.js` 从「项目真实用到的组件 + peers 闭包」推导。
 *
 * 【为什么这件事必须有护栏】
 * naive-ui 的 `useTheme` 在 theme 对象里**找不到某个组件**时，会回退到该组件
 * 自带的 `defaultTheme` —— 那是**亮色**默认主题。**不报错、控制台无提示**，
 * 表现为「深色模式下某个控件突然变亮」。这种故障靠肉眼看代码几乎发现不了，
 * 而且往往在用户升级到新版本后才暴露。
 *
 * ⇒ 护栏必须钉住三件事：
 *   ① 清单与脚本生成结果一致（不漂移）；
 *   ② 项目用到的每个 n-* 组件，其 theme 条目都在清单里（不漏组件）；
 *   ③ 每个组件的 peers 闭包都在清单里（不漏 peer）；
 *   ④ 深色主题确实与亮色不同（不能两边一样，等于深色没生效）。
 *
 * 【反例自检】（CS-01：说不出"我怎么让它红"的检查，不算检查）
 *   R1 清单少一个组件（删掉 Button） ⇒ 必须红
 *   R2 清单少一个 peer（删掉 Select 的 peers 依赖） ⇒ 必须红
 *   R3 深色主题与亮色主题相同 ⇒ 必须红
 *   R4 生成的清单与文件不一致 ⇒ 必须红
 *
 * 用法：node tools/verify/verify_naive_theme.js
 */
'use strict'

const fs = require('fs')
const path = require('path')

const env = require('./_env')
const REPO = env.REPO
const FRONTEND_SRC = path.join(REPO, 'frontend', 'src')
const NAIVE_ES = path.join(REPO, 'frontend', 'node_modules', 'naive-ui', 'es')
const GEN_SCRIPT = path.join(REPO, 'tools', 'build', 'gen_naive_theme.js')
const LIGHT_FILE = path.join(FRONTEND_SRC, 'styles', 'naive-theme-light.ts')
const DARK_FILE = path.join(FRONTEND_SRC, 'styles', 'naive-theme-dark.ts')

let pass = 0
let fail = 0
const failures = []

function ok(msg) { pass++; console.log('  ✔ ' + msg) }
function bad(msg) { fail++; failures.push(msg); console.log('  ✗ ' + msg) }
function check(cond, msg) { cond ? ok(msg) : bad(msg) }

console.log('='.repeat(60))
console.log('naive-ui 按需主题核查')
console.log('='.repeat(60))

if (!fs.existsSync(NAIVE_ES)) {
  console.log('✗ 找不到 naive-ui/es —— 缺 frontend/node_modules，判失败（工具链不可用 ≠ 没问题）')
  process.exit(1)
}
if (!fs.existsSync(LIGHT_FILE) || !fs.existsSync(DARK_FILE)) {
  console.log('✗ 找不到 frontend/src/styles/naive-theme-{light,dark}.ts —— 判失败')
  process.exit(1)
}

const lightSrc = fs.readFileSync(LIGHT_FILE, 'utf8')
const darkSrc = fs.readFileSync(DARK_FILE, 'utf8')

/* ---------- 解析生成文件里的主题条目 ---------- */
function parseEntries(src) {
  const m = src.match(/export const \w+Theme = \{([\s\S]*?)\n\}/)
  if (!m) return []
  const body = m[1]
  const entries = []
  for (const line of body.split('\n')) {
    const mm = line.match(/^\s*([A-Z][A-Za-z0-9]*)\s*:/)
    if (mm) entries.push(mm[1])
  }
  return entries
}
function parseCommon(src) {
  const m = src.match(/common:\s*common(Light|Dark)/)
  return m ? m[1] : null
}

const lightEntries = parseEntries(lightSrc)
const darkEntries = parseEntries(darkSrc)

console.log('\n【A】清单结构')
check(lightEntries.length > 0, `light 主题有条目（${lightEntries.length} 个）`)
check(darkEntries.length > 0, `dark 主题有条目（${darkEntries.length} 个）`)
check(parseCommon(lightSrc) === 'Light', 'light 主题带 common: commonLight')
check(parseCommon(darkSrc) === 'Dark', 'dark 主题带 common: commonDark')
check(
  lightSrc.includes("name: 'light'") && darkSrc.includes("name: 'dark'"),
  '两个主题都带 name 字段（GlobalTheme 类型要求）'
)

/* ---------- 收集项目实际用到的 n-* 组件 ---------- */
function walk(dir, out = []) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(vue|ts|tsx|js)$/.test(e.name)) out.push(p)
  }
  return out
}
const used = new Set()
for (const f of walk(FRONTEND_SRC)) {
  if (f === LIGHT_FILE || f === DARK_FILE) continue
  const s = fs.readFileSync(f, 'utf8')
  for (const m of s.matchAll(/<n-([a-z0-9-]+)/g)) used.add(m[1])
  for (const m of s.matchAll(/['"]n-([a-z0-9-]+)['"]/g)) used.add(m[1])
}

const PROVIDER_LIKE = new Set([
  'config-provider', 'message-provider', 'dialog-provider', 'notification-provider',
  'layout', 'layout-header', 'layout-content', 'layout-footer', 'layout-sider',
])

/** 目录 → 官方条目名 */
function dirToEntry(dir) {
  if (dir === '_internal/scrollbar') return 'Scrollbar'
  const camel = dir.replace(/[-_](\w)/g, (_, c) => c.toUpperCase())
  return camel.charAt(0).toUpperCase() + camel.slice(1)
}
function entryToDir(entry) {
  if (entry === 'Scrollbar') return '_internal/scrollbar'
  return entry.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

/** 组件 theme 文件里的 peers */
function readPeersOf(dir) {
  const f = path.join(NAIVE_ES, dir, 'styles', 'light.mjs')
  if (!fs.existsSync(f)) return []
  const s = fs.readFileSync(f, 'utf8')
  const m = s.match(/peers\s*:\s*\{([\s\S]*?)\}/)
  if (!m) return []
  return [...m[1].matchAll(/([A-Za-z][A-Za-z0-9]*)\s*:/g)].map((x) => x[1])
}

/** 官方全量条目（真相） */
function readOfficialEntries() {
  const f = path.join(NAIVE_ES, 'themes', 'light.mjs')
  const s = fs.readFileSync(f, 'utf8')
  const body = s.split(/export const lightTheme\s*=\s*\{/)[1] || ''
  return new Set([...body.matchAll(/^\s*([A-Z][A-Za-z0-9]*)\s*:/gm)].map((m) => m[1]))
}
const official = readOfficialEntries()

console.log('\n【B】不漏组件（每个用到的 n-* 都要有主题条目）')
const lightSet = new Set(lightEntries)
const missingComponent = []
for (const c of [...used].sort()) {
  if (PROVIDER_LIKE.has(c)) continue
  if (!fs.existsSync(path.join(NAIVE_ES, c, 'styles', 'index.mjs'))) continue
  const entry = dirToEntry(c)
  if (!official.has(entry)) continue
  if (!lightSet.has(entry)) missingComponent.push(`${c} → ${entry}`)
}
check(
  missingComponent.length === 0,
  missingComponent.length === 0
    ? `项目用到的 ${used.size} 个 n-* 标签，主题条目全部齐备`
    : `缺少主题条目：${missingComponent.join(', ')}`
)

console.log('\n【C】不漏 peer（peers 闭包必须在清单里）')
const missingPeer = []
for (const entry of lightEntries) {
  for (const peer of readPeersOf(entryToDir(entry))) {
    if (!official.has(peer)) continue // internal peer 由组件 theme 文件内部携带
    if (!lightSet.has(peer)) missingPeer.push(`${entry} → ${peer}`)
  }
}
check(
  missingPeer.length === 0,
  missingPeer.length === 0
    ? 'peers 闭包完整（漏 peer 会让该控件在深色模式下静默变亮）'
    : `缺少 peer：${missingPeer.join(', ')}`
)

console.log('\n【D】深色模式不能与亮色相同')
// ⚠️ 判据要比**主题名**（light/dark），不能只比导入路径 ——
//    路径只有目录部分相同（`naive-ui/es/button/styles/xxx`），
//    只比路径的话「深色文件整个换成亮色文件」这种最典型的退化反而测不出来。
const lightThemePaths = [...lightSrc.matchAll(/from 'naive-ui\/es\/([^']+)'/g)].map((m) => m[1])
const darkThemePaths = [...darkSrc.matchAll(/from 'naive-ui\/es\/([^']+)'/g)].map((m) => m[1])
// `common` 主题是共用的（commonLight / commonDark 同目录），按名字判定 light/dark 不适用 ——
// 它靠**变量名**区分（commonLight vs commonDark），单独查。
const lightNamed = lightThemePaths.filter((p) => /\/light$/.test(p))
const darkNamed = darkThemePaths.filter((p) => /\/dark$/.test(p))
const lightCommon = lightThemePaths.filter((p) => /_styles\/common/.test(p))
const darkCommon = darkThemePaths.filter((p) => /_styles\/common/.test(p))
check(
  lightNamed.length > 0 && lightNamed.length + lightCommon.length === lightThemePaths.length,
  `light 主题全部指向 light 版组件主题（${lightNamed.length} 个组件 + ${lightCommon.length} 个 common）`
)
check(
  darkNamed.length > 0 && darkNamed.length + darkCommon.length === darkThemePaths.length,
  `dark 主题全部指向 dark 版组件主题（${darkNamed.length} 个组件 + ${darkCommon.length} 个 common）`
)
check(
  lightSrc.includes('commonLight') && darkSrc.includes('commonDark'),
  'common 主题靠变量名区分（commonLight / commonDark），不是靠路径'
)
check(
  lightNamed.length !== darkNamed.length || lightNamed.some((p, i) => p !== darkNamed[i]),
  '深/浅两套主题的导入路径确实不同（两边一样等于深色没生效）'
)

console.log('\n【E】清单确实比官方全量小（优化有意义）')
check(
  lightEntries.length < official.size,
  `按需清单 ${lightEntries.length} 个 < 官方全量 ${official.size} 个（省 ${official.size - lightEntries.length} 个没用到的组件主题）`
)

console.log('\n【F】App.vue 用的就是按需主题')
const appSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'App.vue'), 'utf8')
check(
  appSrc.includes("from '@/styles/naive-theme-light'") && appSrc.includes("from '@/styles/naive-theme-dark'"),
  'App.vue 从按需主题文件引入 light/dark'
)
check(
  !/import\s*\{[^}]*\b(darkTheme|lightTheme)\b[^}]*\}\s*from\s*'naive-ui'/.test(appSrc),
  "App.vue 不再从 'naive-ui' 整体引入 lightTheme/darkTheme（那会把 89 个组件全带进来）"
)

console.log('\n【G】生成脚本一致性（清单不许手改漂移）')
try {
  const { execFileSync } = require('child_process')
  const out = execFileSync(process.execPath, [GEN_SCRIPT, '--check'], {
    cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
  ok('生成脚本 --check 通过（清单与脚本推导结果一致）')
} catch (e) {
  const msg = (e.stdout || '') + (e.stderr || '')
  bad('生成脚本 --check 失败 —— 清单被手改过或组件用法变了，跑 node tools/build/gen_naive_theme.js 重新生成\n' + msg.trim())
}

/* ---------- 反例自检：把这些判据弄坏，必须变红 ---------- */
console.log('\n【H】反例自检（检查必须能真的红）')
{
  // R1：清单少一个组件
  const orig = fs.readFileSync(LIGHT_FILE, 'utf8')
  const broken = orig.replace(/^\s*Button:.*$/m, '')
  fs.writeFileSync(LIGHT_FILE, broken, 'utf8')
  try {
    const { execFileSync } = require('child_process')
    execFileSync(process.execPath, [GEN_SCRIPT, '--check'], { cwd: REPO, encoding: 'utf8', stdio: 'ignore' })
    bad('反例 R1 失效：删掉 Button 后 --check 竟然通过（检查没长眼睛）')
  } catch {
    ok('反例 R1：删掉一个组件 ⇒ 判红（有效）')
  } finally {
    fs.writeFileSync(LIGHT_FILE, orig, 'utf8')
  }
}
{
  // R2：清单少一个 peer（把 Select 的 peers 依赖项从清单里去掉）
  const orig = fs.readFileSync(LIGHT_FILE, 'utf8')
  const broken = orig.replace(/^\s*Scrollbar:.*$/m, '')
  fs.writeFileSync(LIGHT_FILE, broken, 'utf8')
  try {
    const { execFileSync } = require('child_process')
    execFileSync(process.execPath, [GEN_SCRIPT, '--check'], { cwd: REPO, encoding: 'utf8', stdio: 'ignore' })
    bad('反例 R2 失效：删掉 Scrollbar（Select 的 peer）后 --check 竟然通过')
  } catch {
    ok('反例 R2：删掉一个 peer ⇒ 判红（有效）')
  } finally {
    fs.writeFileSync(LIGHT_FILE, orig, 'utf8')
  }
}
{
  // R3：深色主题与亮色相同 —— 检验 D 段判据本身能不能识破
  const origDark = fs.readFileSync(DARK_FILE, 'utf8')
  fs.writeFileSync(DARK_FILE, lightSrc, 'utf8')
  const nowDark = fs.readFileSync(DARK_FILE, 'utf8')
  // 复刻 D 段的判据逻辑
  const lp = [...nowDark.matchAll(/from 'naive-ui\/es\/([^']+)'/g)].map((m) => m[1])
  const lNamed = lp.filter((p) => /\/light$/.test(p))
  const dNamed = lp.filter((p) => /\/dark$/.test(p))
  const judgeWouldBeRed = dNamed.length !== lp.length // 有路径不是 dark 版 ⇒ 判红
  if (judgeWouldBeRed) {
    ok('反例 R3：深色文件整个换成亮色后，判据能识破（有效）')
  } else {
    bad('反例 R3 失效：深色文件换成亮色后判据仍判绿（判据太松）')
  }
  fs.writeFileSync(DARK_FILE, origDark, 'utf8')
}

console.log('\n' + '='.repeat(60))
console.log(`naive-ui 按需主题核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('失败项：')
  for (const f of failures) console.log('  · ' + f)
}
console.log('='.repeat(60))
process.exitCode = fail ? 1 : 0
