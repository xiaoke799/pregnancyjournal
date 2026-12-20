#!/usr/bin/env node
/**
 * 生成 naive-ui 的按需主题文件（light / dark）。
 *
 * 【为什么需要它】
 * `import { lightTheme, darkTheme } from 'naive-ui'` 会把 naive-ui **全部 88 个组件**的
 * 主题定义拉进首屏 chunk —— 实测入口 chunk 里 naive-ui 源码占 417 KB，其中
 * 主题（theme）部分 239 KB。Calendar / Carousel / Tree / Mention / Transfer / Upload ……
 * 这些组件本项目一个都没用，却把它们的配色规则全下载了一遍。
 *
 * naive-ui 官方主题是「一个含 88 个组件的大对象」，tree-shaking 拆不开
 *（对象是整体被引用的）。所以要减体积，只能自己按需组装。
 *
 * 【为什么用脚本生成，而不是手写清单】
 * 手写 43 个组件名，迟早会漏 —— 而漏一个的代价是**静默**的：
 * naive-ui 的 `useTheme` 在 theme 里找不到某个组件时，会回退到 `defaultTheme`
 * （组件自带的**亮色**默认主题），不报错、控制台也没提示，
 * 表现为「深色模式下某个控件变亮」。这种坑排查起来极痛。
 * 所以这里让脚本从**真实使用情况**推导清单，并内置反例自检。
 *
 * 【清单怎么来的】
 * ① 扫描 `frontend/src/**\/*.{vue,ts}`，取出所有用到的 `<n-xxx>` 组件；
 * ② 沿各组件 theme 文件里的 `peers` 做**闭包**（select 的 peers 含
 *    InternalSelection / InternalSelectMenu，date-picker 的 peers 含
 *    Input / Button / TimePicker / Scrollbar ……）。
 *    ⚠️ peers 必须一起带上：漏一个 peer 就会回退到亮色。
 * ③ 主题文件本身自带 peers（见 `select/styles/light.mjs`：它内部 import 了
 *    internalSelectionLight 并放进 peers），所以只要 import 了组件主题，
 *    它的 peers 就自动跟着进来了 —— 不必单独引 internal。
 *
 * 用法：
 *   node tools/build/gen_naive_theme.js          # 生成到 frontend/src/styles/
 *   node tools/build/gen_naive_theme.js --check  # 只校验是否与当前产物一致（CI 用）
 *
 * ⚠️ 生成结果里带「本文件由脚本生成，请勿手改」的头注释。
 *    手改会在下一次生成时被覆盖 —— 要改清单请改脚本。
 */

'use strict'

const fs = require('fs')
const path = require('path')

const REPO_ROOT = path.resolve(__dirname, '..', '..')
const FRONTEND_SRC = path.join(REPO_ROOT, 'frontend', 'src')
const NAIVE_ES = path.join(REPO_ROOT, 'frontend', 'node_modules', 'naive-ui', 'es')
const OUT_DIR = path.join(FRONTEND_SRC, 'styles')

/** 视图/组件里用到的、**不产生 theme 条目**的 provider 类组件（它们自己没有配色规则） */
const PROVIDER_LIKE = new Set([
  'config-provider', 'message-provider', 'dialog-provider', 'notification-provider',
  'layout', 'layout-header', 'layout-content', 'layout-footer', 'layout-sider',
])

/** 递归收集目录下所有源码文件 */
function walk(dir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(vue|ts|tsx|js)$/.test(e.name)) out.push(p)
  }
  return out
}

/** 步骤 ①：扫描项目里实际用到的 n-* 组件（目录名形态：date-picker） */
function collectUsedComponents() {
  const used = new Set()
  for (const file of walk(FRONTEND_SRC)) {
    const src = fs.readFileSync(file, 'utf8')
    // 模板里的 <n-date-picker ...>，以及 JS 里 createDiscreteApi(['n-xxx'])
    for (const m of src.matchAll(/<n-([a-z0-9-]+)/g)) used.add(m[1])
    for (const m of src.matchAll(/['"]n-([a-z0-9-]+)['"]/g)) used.add(m[1])
  }
  return used
}

/**
 * naive-ui 组件目录 → 主题变量名，如 date-picker → datePickerLight。
 *
 * ⚠️ `_internal/scrollbar` 的官方变量名是 `scrollbarLight`（不带 internal 前缀），
 *    所以要先去掉 `_internal/` 前缀再转驼峰。
 */
function themeVarName(dir, suffix) {
  const short = dir.replace(/^_internal\//, '')
  const camel = short.replace(/[-_](\w)/g, (_, c) => c.toUpperCase())
  return camel + suffix
}

/**
 * 步骤 ②：从组件 theme 文件里读出 peers 依赖（闭包）。
 * 读的是 `naive-ui/es/<dir>/styles/light.mjs` 里的 `peers: { Xxx: ... }`。
 */
function readPeersOf(dir) {
  const file = path.join(NAIVE_ES, dir, 'styles', 'light.mjs')
  if (!fs.existsSync(file)) return []
  const src = fs.readFileSync(file, 'utf8')
  const m = src.match(/peers\s*:\s*\{([\s\S]*?)\}/)
  if (!m) return []
  return [...m[1].matchAll(/([A-Za-z][A-Za-z0-9]*)\s*:/g)].map((x) => x[1])
}

/**
 * 主题条目名（CamelCase，如 DatePicker）→ 组件目录名（date-picker）。
 *
 * ⚠️ 例外：`Scrollbar` 是 **internal** 组件，目录在 `_internal/scrollbar`，
 *    不在 `scrollbar`（后者不存在）。官方 themes/light.mjs 就是从
 *    `../_internal/scrollbar/styles/index.mjs` 引的。
 */
const ENTRY_DIR_OVERRIDES = {
  Scrollbar: '_internal/scrollbar',
}

function entryToDir(entryName) {
  if (ENTRY_DIR_OVERRIDES[entryName]) return ENTRY_DIR_OVERRIDES[entryName]
  return entryName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

/** 读 naive-ui 官方 themes/light.mjs，拿到 88 个条目名（这是「全量」的真相） */
function readOfficialEntries() {
  const file = path.join(NAIVE_ES, 'themes', 'light.mjs')
  const src = fs.readFileSync(file, 'utf8')
  const body = src.split(/export const lightTheme\s*=\s*\{/)[1] || ''
  const entries = [...body.matchAll(/^\s*([A-Z][A-Za-z0-9]*)\s*:/gm)].map((m) => m[1])
  return new Set(entries)
}

/**
 * 组件目录名 → 官方主题条目名（date-picker → DatePicker）。
 *
 * ⚠️ 官方 `themes/light.mjs` 的条目是 **PascalCase**（`DatePicker`），
 *    而目录名是 **kebab-case**（`date-picker`）。中间那步要首字母大写，
 *    只做连字符转驼峰会得到 `datePicker`，与官方对不上 —— 症状是
 *    「组件清单为空」，因为一个种子都没匹配上。
 */
function dirToEntry(dir) {
  const camel = dir.replace(/[-_](\w)/g, (_, ch) => ch.toUpperCase())
  return camel.charAt(0).toUpperCase() + camel.slice(1)
}

/**
 * 计算需要保留的组件目录集合。
 * 返回 { dirs:Set, entries:Set, missingPeers:Set, unmatched:Set }
 */
function resolveClosure(usedComponents) {
  const official = readOfficialEntries()

  // 项目用到的组件 → 官方主题条目名（date-picker → DatePicker）
  const seeds = new Set()
  const unmatched = new Set()
  for (const c of usedComponents) {
    if (PROVIDER_LIKE.has(c)) continue
    if (!fs.existsSync(path.join(NAIVE_ES, c, 'styles', 'index.mjs'))) {
      // 目录不存在 ⇒ 这个 n-* 标签不是 naive-ui 组件（本项目还有自己的 AppIcon 等）
      unmatched.add(c)
      continue
    }
    const entry = dirToEntry(c)
    if (!official.has(entry)) { unmatched.add(c); continue }
    seeds.add(entry)
  }

  // 闭包：沿 peers 展开
  const closure = new Set()
  const stack = [...seeds]
  const missingPeers = new Set()
  while (stack.length) {
    const entry = stack.pop()
    if (closure.has(entry)) continue
    closure.add(entry)
    const dir = entryToDir(entry)
    for (const peer of readPeersOf(dir)) {
      // peer 名可能是内部组件（InternalSelection / InternalSelectMenu）——
      // 它们由组件 theme 文件内部携带，不需要单独出现在主题对象里。
      if (!official.has(peer)) { missingPeers.add(peer); continue }
      if (!closure.has(peer)) stack.push(peer)
    }
  }
  return { dirs: closure, entries: closure, missingPeers, unmatched }
}

/** 生成单个主题文件的内容 */
function render(themeName, entries) {
  const suffix = themeName === 'light' ? 'Light' : 'Dark'
  const lines = []
  lines.push('/**')
  lines.push(` * naive-ui ${themeName} 主题（按需组装）—— 本文件由 tools/build/gen_naive_theme.js 生成，请勿手改。`)
  lines.push(' *')
  lines.push(' * 为什么要自己组装：naive-ui 官方的 `lightTheme` / `darkTheme` 是一个')
  lines.push(' * **含全部 88 个组件**的单一对象，tree-shaking 拆不开（整体被引用）。')
  lines.push(' * 实测入口 chunk 里 naive-ui 主题部分占 239 KB，其中绝大多数是')
  lines.push(' * 本项目根本没用的组件（Calendar / Carousel / Tree / Mention / Upload …）。')
  lines.push(' *')
  lines.push(' * ⚠️ **漏一个组件的代价是静默的**：naive-ui 的 useTheme 在 theme 里找不到')
  lines.push(' *   某个组件时，会回退到组件自带的**亮色**默认主题 —— 不报错、控制台无提示，')
  lines.push(' *   表现为「深色模式下某个控件变亮」。')
  lines.push(' *   所以清单由脚本从「项目真实用到的组件 + peers 闭包」推导，')
  lines.push(' *   并由 `verify_naive_theme.js` 守着（清单漂移 / 漏组件 / 漏 peer 都要红）。')
  lines.push(' */')
  lines.push('')
  // ⚠️ 导入路径**不带 .mjs 扩展名**：
  //    naive-ui 的类型声明是同名 .d.ts（`light.d.ts`），而 TS 对 `.mjs` 扩展名
  //    找的是 `.d.mts`，找不到就报 TS7016（隐式 any）。去掉扩展名后
  //    TS 按 `.d.ts` 解析，与 Vite 实际解析到的是同一个文件。
  lines.push(`import { common${suffix} } from 'naive-ui/es/_styles/common/index'`)
  for (const entry of [...entries].sort()) {
    const dir = entryToDir(entry)
    lines.push(`import ${themeVarName(dir, suffix)} from 'naive-ui/es/${dir}/styles/${themeName}'`)
  }
  lines.push('')
  lines.push('/** 仅包含项目实际使用组件的 naive-ui 主题（peers 已按闭包补齐） */')
  lines.push(`export const ${themeName}Theme = {`)
  // name 字段是 GlobalTheme 类型的一部分（官方主题也有：name: 'light'）——
  // 少了它 TS 报 TS2741，且 naive-ui 内部用它做主题标识。
  lines.push(`  name: '${themeName}',`)
  lines.push('  common: common' + suffix + ',')
  for (const entry of [...entries].sort()) {
    const dir = entryToDir(entry)
    lines.push(`  ${entry}: ${themeVarName(dir, suffix)},`)
  }
  lines.push('}')
  lines.push('')
  lines.push('export default ' + themeName + 'Theme')
  lines.push('')
  return lines.join('\n')
}

function main() {
  const checkOnly = process.argv.includes('--check')

  if (!fs.existsSync(NAIVE_ES)) {
    console.error('✗ 找不到 naive-ui/es —— 先装依赖（frontend/node_modules）')
    process.exit(2)
  }

  const used = collectUsedComponents()
  const { entries, missingPeers, unmatched } = resolveClosure(used)

  // self-check：不许把 providers / 内部 peer 当成主题条目
  const bad = [...entries].filter((e) => PROVIDER_LIKE.has(entryToDir(e)))
  if (bad.length) {
    console.error('✗ 清单里混进了 provider 类组件：' + bad.join(', '))
    process.exit(1)
  }
  if (entries.size === 0) {
    console.error('✗ 组件清单为空 —— 扫描逻辑坏了')
    console.error('  扫描到的 n-* 标签：' + [...used].sort().join(', '))
    console.error('  未匹配到官方主题的（不是 naive-ui 组件）：' + [...unmatched].sort().join(', '))
    process.exit(1)
  }

  const files = [
    { name: 'naive-theme-light.ts', content: render('light', entries) },
    { name: 'naive-theme-dark.ts', content: render('dark', entries) },
  ]

  if (checkOnly) {
    let drift = 0
    for (const f of files) {
      const p = path.join(OUT_DIR, f.name)
      if (!fs.existsSync(p)) {
        console.error(`✗ ${f.name} 不存在 —— 跑 node tools/build/gen_naive_theme.js 生成`)
        drift++
        continue
      }
      if (fs.readFileSync(p, 'utf8') !== f.content) {
        console.error(`✗ ${f.name} 与脚本生成结果不一致 —— 重新生成`)
        drift++
      }
    }
    if (drift) process.exit(1)
    console.log(`✓ naive-ui 主题清单一致（${entries.size} 个组件）`)
    return
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const f of files) {
    fs.writeFileSync(path.join(OUT_DIR, f.name), f.content, 'utf8')
    console.log('✓ 写入 ' + path.relative(REPO_ROOT, path.join(OUT_DIR, f.name)))
  }
  console.log(`  组件清单（${entries.size} 个，含 peers 闭包）：${[...entries].sort().join(', ')}`)
  if (missingPeers.size) {
    console.log(`  注：${missingPeers.size} 个 internal peer 由组件 theme 文件内部携带（无需单列）：${[...missingPeers].join(', ')}`)
  }
  console.log(`  官方全量是 ${readOfficialEntries().size} 个 —— 少引入 ${readOfficialEntries().size - entries.size} 个没用到的组件主题`)
}

main()
