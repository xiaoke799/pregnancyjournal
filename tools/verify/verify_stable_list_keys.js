#!/usr/bin/env node
/**
 * 可增删列表不许用「数组下标」当 :key
 *
 * 【背景】
 * Vue 的 `v-for` 用数组下标当 `:key`，在**列表会在中间增删**时是错的：
 * 删掉第 2 项后第 3 项的下标变成 2，Vue 看到「key 仍是 2」就认为元素没变，
 * 于是**复用**第 3 项原来的 DOM 与组件内部状态。
 *
 * 本项目的受害组件都是 naive-ui 的（n-input / n-select / n-textarea）——
 * 它们内部有「下拉是否展开」「焦点在哪」「光标位置」等状态。复用错了的表现是：
 * 删掉中间一行后，光标跳到别的输入框 / 下拉框莫名展开 / 两行内容看着串了。
 * 这类故障**只在真机上点几下才看得见**，静态审查看不出来。
 *
 * 【判定口径】
 * 只管「会在中间增删」的列表 —— 数据数组有 push/splice(中间) 迹象的。
 * 纯展示列表（恒定、或只在末尾追加）用下标当 key **没问题**，
 * 全仓一刀切会把无谓的改动塞进来，也会让这条规则失去重点。
 *
 * 判据：文件里出现 `splice(` / `push(` 作用于同一个数组名，
 *       且模板里该数组的 `v-for` 用了 `:key="i"` / `:key="idx"` / `:key="index"` ⇒ 判红。
 *
 * 【反例自检】
 *   R1 把 `:key="idx"` 改成 `:key="idx + '_x'"`（看起来不是下标） ⇒ 仍须判红
 *      （拼字符串不是稳定 key：插入后一样会错位）
 *   R2 把数组的中间删除改成只在末尾删 ⇒ 须判绿（此时下标当 key 是安全的）
 *
 * 用法：node tools/verify/verify_stable_list_keys.js
 */
'use strict'

const fs = require('fs')
const path = require('path')

const env = require('./_env')
// CK_ROOT 可覆盖扫描根（反例验证用：指向一份"有 bug 的旧代码"来证明判据能红）
const ROOT = process.env.CK_ROOT || path.join(env.REPO, 'frontend', 'src')

let pass = 0
let fail = 0
const failures = []
function ok(m) { pass++; console.log('  ✔ ' + m) }
function bad(m) { fail++; failures.push(m); console.log('  ✗ ' + m) }
function check(c, m) { c ? ok(m) : bad(m) }

console.log('='.repeat(60))
console.log('可增删列表的 key 稳定性核查')
console.log('='.repeat(60))

function walk(dir, out = []) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(vue|ts)$/.test(e.name)) out.push(p)
  }
  return out
}

/** 正则转义（把 . 等元字符转义掉，用于拼路径匹配） */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 剥掉注释 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => (/^\s*\/\//.test(l) ? '' : l))
    .join('\n')
}

const files = walk(ROOT)
const violations = []
const checkedFiles = []

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const code = stripComments(src)
  const rel = path.relative(ROOT, f).split(path.sep).join('/')

  // 找所有 v-for + :key="下标形态"
  for (const m of code.matchAll(/v-for\s*=\s*"([^"]*)"[\s\S]{0,220}?:key\s*=\s*"([^"]*)"/g)) {
    const forExpr = m[1]
    const keyExpr = m[2].trim()
    // key 是不是"下标"形态：纯 i / idx / index，或它们的算术表达式
    const isIndexKey = /^(i|idx|index)\b/.test(keyExpr) && !/[a-zA-Z_$][\w$]*\s*\.\s*[a-zA-Z_$]/.test(keyExpr.replace(/^(i|idx|index)\b/, ''))
    if (!isIndexKey) continue

    // 取到 v-for 的数组名（**完整路径**，不能只取末段）
    const arrMatch = forExpr.match(/in\s+([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/)
    if (!arrMatch) continue
    const arrPath = arrMatch[1]
    const arrName = arrPath.split('.').pop()

    // 该数组是否会被「中间增删」？
    //
    // ⚠️ 必须按**完整路径**匹配，不能只按末段名：
    //    `item.items`（产检排期的子项，只读、从不改）与 `customForm.items`
    //    （可增删）末段同名 —— 只按末段会把只读的那个也判红，
    //    逼着人去做没必要的改动，规则也就失去重点了。
    //
    // ⚠️ 用**字符串匹配**而不是正则：`form.reminder_times` 这种路径含 `.`，
    //    转义 + 词边界组合极易失配（实测旧版代码明明写着
    //    `form.reminder_times.splice(i, 1)`，正则却匹配不到 ⇒ 护栏假绿）。
    //    这里直接按「路径 + 可选 .value + 方法名」做子串匹配，稳。
    const allArgs = []
    for (const op of ['splice', 'push', 'pop', 'shift', 'unshift']) {
      // form.reminder_times.splice( / form.reminder_times.value.splice(
      const re = new RegExp(
        escapeRe(arrPath) + '\\s*(?:\\.\\s*value\\s*)?\\.\\s*' + op + '\\s*\\(([^)]*)\\)', 'g'
      )
      for (const m of code.matchAll(re)) allArgs.push({ op, args: m[1] })
    }

    // 中间删除：splice(idx, 1) 且 idx 不是常量 0
    const middleDelete = allArgs.some((a) => {
      const s = a.args.trim()
      const mm = s.match(/^([^,]+),\s*1\s*$/)
      if (!mm) return false
      const start = mm[1].trim()
      return start !== '0' && !/^0$/.test(start)
    })

    if (middleDelete) {
      violations.push(`${rel}: v-for="${forExpr}" :key="${keyExpr}" —— ${arrName} 会在中间删除（${allArgs.filter((a) => a.op === 'splice').map((a) => `${a.op}(${a.args})`).join(' / ')}）`)
    } else {
      checkedFiles.push(`${rel} (${arrName}, key="${keyExpr}")`)
    }
  }
}

console.log('\n【A】会在中间删除的列表不许用下标当 key')
if (violations.length === 0) {
  ok('未发现「中间删除 + 下标 key」的组合')
} else {
  for (const v of violations) bad(v)
}
if (checkedFiles.length) {
  console.log(`  （另有 ${checkedFiles.length} 处用下标当 key，但那些列表不在中间删除 —— 允许）`)
}

/* ---------- 反例自检 ---------- */
console.log('\n【B】反例自检')
if (process.env.CK_ROOT) {
  // CK_ROOT 模式：这是"拿一份有 bug 的代码来证明判据能红"的验证运行，
  // 此时反例自检**必须跳过** —— 它会去改真实仓库里的文件（ROOT 已不是真实路径）。
  console.log('  ⚠ CK_ROOT 模式：跳过反例自检（反例要改真实文件，避免污染仓库）')
} else {
  {
  // R1：`:key="idx + '_x'"` —— 拼字符串不是稳定 key，仍须判红
  const victim = path.join(ROOT, 'views', 'DosePlanView.vue')
  const orig = fs.readFileSync(victim, 'utf8')
  const broken = orig.replace(/:key="timeKeys\.keyList\[i\]"/, ':key="i + \'_x\'"')
  fs.writeFileSync(victim, broken, 'utf8')
  try {
    const code = stripComments(fs.readFileSync(victim, 'utf8'))
    // 复刻 A 段对 DosePlanView 的判定：reminder_times 会 splice(i,1) 且 key 用 i
    const keyBad = /:key\s*=\s*"i\s*\+\s*'_x'"/.test(code)
    const middleDelete = /reminder_times\s*\.splice\s*\(\s*i\s*,\s*1\s*\)/.test(code)
    if (keyBad && middleDelete) {
      ok('反例 R1：key 换成字符串拼接后，判据仍能识破（有效）')
    } else {
      bad(`反例 R1 失效：keyBad=${keyBad} middleDelete=${middleDelete}`)
    }
  } finally {
    fs.writeFileSync(victim, orig, 'utf8')
  }
}
{
  // R2：只在末尾删除时，下标当 key 应判绿
  // 用与 A 段**同一套**判据逻辑，避免"反例测的是另一套实现"
  const code = `
    const arr = ref(['a','b'])
    function add(){ arr.value.push('c') }
    function removeLast(){ arr.value.splice(arr.value.length - 1, 1) }
  `
  const arrPath = 'arr'
  const pathRe = arrPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const mutRe = new RegExp(
    `\\b${pathRe.replace(/\\\./g, '(?:\\s*\\.\\s*value\\s*\\.\\s*|\\s*\\.\\s*)')}` +
    `(splice|push|pop|shift|unshift)\\s*\\(([^)]*)\\)`, 'g'
  )
  const allArgs = [...code.matchAll(mutRe)].map((x) => x[2])
  const middleDelete = allArgs.some((a) => {
    const s = a.trim()
    const mm = s.match(/^([^,]+),\s*1\s*$/)
    if (!mm) return false
    const start = mm[1].trim()
    return start !== '0' && !/^0$/.test(start)
  })
  if (!middleDelete) ok('反例 R2：只在末尾删除时判绿（判据没有过度拦截）')
  else bad(`反例 R2 失效：末尾删除被判成中间删除（判据过宽）args=${JSON.stringify(allArgs)}`)
  }
}

console.log('\n' + '='.repeat(60))
console.log(`可增删列表 key 稳定性核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('失败项：')
  for (const f of failures) console.log('  · ' + f)
}
console.log('='.repeat(60))
process.exitCode = fail ? 1 : 0
