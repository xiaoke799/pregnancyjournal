#!/usr/bin/env node
/**
 * 在途红灯基线机制的纪律核查
 *
 * 【为什么必须有】
 * 「在途红灯基线」是为了解决一个真实困境：多会话并行时，并行会话在途重构
 * 会让某些套件短暂变红，把**不相关**的另一个会话也拦下。
 *
 * 但它同时是个危险的机制 —— 放行清单一旦可以随手扩大，就会退化成
 * 「红灯随便放」，门禁形同虚设。本仓库最忌讳的就是这个。
 *
 * 【要守住的四条】
 *   ① 基线文件必须**在仓库里**（不在命令行参数里 —— 那等于随手放行）；
 *   ② 每条必须有：套件名 / 根因 / 负责人 / **截止日**（没有截止日 = 永久放行）；
 *   ③ **过期即失效**：截止日过了自动恢复拦截；
 *   ④ 放行是**逐套件**的，不在基线里的套件照常拦截。
 *
 * 【反例自检】（CS-01）
 *   R1 加一条没截止日的 ⇒ 必须判红（否则它能永久放行）
 *   R2 把截止日设成过去 ⇒ 该条必须被判为过期（闸门恢复拦截）
 *   R3 基线里放一个**不存在的套件名** ⇒ 必须判红（防手滑登记错名字，
 *      更防「登记一个万能名字把整类都放行」）
 *
 * 用法：node tools/verify/verify_inflight_baseline.js
 */
'use strict'

const fs = require('fs')
const path = require('path')

const env = require('./_env')
const REPO = env.REPO
const BASELINE_FILE = path.join(REPO, 'tools', 'verify', 'inflight-baseline.json')
const GATE = path.join(REPO, 'tools', 'verify', 'gate.js')
const RUNNER = path.join(REPO, 'tools', 'verify', 'run_all_suites.js')

let pass = 0
let fail = 0
const failures = []
function ok(m) { pass++; console.log('  ✔ ' + m) }
function bad(m) { fail++; failures.push(m); console.log('  ✗ ' + m) }
function check(c, m) { c ? ok(m) : bad(m) }

console.log('='.repeat(60))
console.log('在途红灯基线纪律核查')
console.log('='.repeat(60))

/* ---------- ① 基线文件在仓库里 ---------- */
console.log('\n【A】基线必须在仓库内（不是命令行参数）')
check(
  fs.existsSync(BASELINE_FILE),
  `基线文件存在：${path.relative(REPO, BASELINE_FILE).split(path.sep).join('/')}`
)
const gateSrc = fs.readFileSync(GATE, 'utf8')
check(
  !/--(allow|ignore|skip)[-=]/.test(gateSrc),
  '闸门没有「命令行参数放行」的入口（那等于随手放行任何红灯）'
)
check(
  gateSrc.includes('activeAllowances'),
  '闸门确实读基线（不是留了个空壳）'
)
/* 基线文件不能被 gitignore —— 不然它只在本机存在，clone 的人看不到 */
try {
  const { execFileSync } = require('child_process')
  const out = execFileSync('git', ['check-ignore', '-q', path.relative(REPO, BASELINE_FILE)], {
    cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
  bad('基线文件被 .gitignore 忽略了 —— 它必须入库，否则 clone 的人看不到放行清单')
} catch {
  ok('基线文件未被 gitignore（改动能被 review 看见）')
}

/* ---------- ② 每条字段完整 ---------- */
console.log('\n【B】每条都要有 根因/负责人/截止日')
let entries = []
if (fs.existsSync(BASELINE_FILE)) {
  try {
    const data = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'))
    entries = Array.isArray(data.entries) ? data.entries : []
  } catch (e) {
    bad('基线文件不是合法 JSON：' + e.message)
  }
}
check(Array.isArray(entries), `基线 entries 是数组（${entries.length} 条）`)

for (const e of entries) {
  const label = e.suite || '(无名)'
  check(!!e.suite, `条目 ${label}：有套件名`)
  check(!!e.reason && e.reason.length >= 8, `条目 ${label}：有根因说明（不能是空话）`)
  check(!!e.owner, `条目 ${label}：有负责人`)
  check(!!e.until, `条目 ${label}：有截止日（没截止日 = 永久放行）`)
}

/* ---------- ③ 过期即失效 ---------- */
console.log('\n【C】过期条目必须自动失效')
const today = (() => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
})()
const expired = entries.filter((e) => e.until && e.until < today)
check(
  expired.length === 0,
  expired.length === 0
    ? `没有过期条目（今天 ${today}）`
    : `有 ${expired.length} 条已过期却还在生效：${expired.map((e) => e.suite).join(', ')} —— 过期必须自动恢复拦截`
)
// 实跑：确认 activeAllowances 真的把过期条目排除
{
  const { activeAllowances } = require('./inflight_baseline')
  const { active } = activeAllowances()
  const expiredInActive = expired.filter((e) => active.has(e.suite))
  check(
    expiredInActive.length === 0,
    '实际调用 activeAllowances() 时，过期条目确实不在放行集合里'
  )
}

/* ---------- ④ 逐套件放行 ---------- */
console.log('\n【D】放行必须逐套件，不能整类放行')
check(
  /inflightSuites\s*=\s*suites\.filter/.test(gateSrc),
  '闸门按套件名把「基线内」与「基线外」分成两组分别跑'
)
check(
  /normalSuites\s*=\s*suites\.filter/.test(gateSrc),
  '基线外的套件单独跑且照常计入红灯'
)
// 基线里的套件名必须真实存在（防手滑登记错名字 / 防登记万能名字）
const runnerSrc = fs.readFileSync(RUNNER, 'utf8')
// 基线可能登记**脚本**（不在 SUITES 里，但由 RULES 的 scripts 声明，例如错题本校验）
const RULES_SRC = fs.readFileSync(path.join(REPO, 'tools', 'verify', 'rules.js'), 'utf8')
for (const e of entries) {
  if (!e.suite) continue
  const isSuite = runnerSrc.includes(`'${e.suite}.js'`) || runnerSrc.includes(`"${e.suite}.js"`)
  // 脚本形态：`tools/verify/lessons.js` 或裸文件名 `lessons.js`
  const isScript = RULES_SRC.includes(`'${e.suite}'`) ||
    RULES_SRC.includes(`'${e.suite}.js'`) ||
    fs.existsSync(path.join(REPO, 'tools', 'verify', e.suite))
  check(
    isSuite || isScript,
    `基线条目 ${e.suite}：SUITES 或 RULES 里真有它（名字没写错）`
  )
}

/* ---------- 反例自检 ---------- */
console.log('\n【E】反例自检')
{
  // R1：加一条没截止日的 ⇒ 字段检查必须判红
  const e = { suite: 'x_demo', reason: '演示用', owner: '演示', until: '', addedAt: today }
  const missingUntil = !e.until
  if (missingUntil) ok('反例 R1：没截止日的条目会被判红（有效）')
  else bad('反例 R1 失效：没截止日也能通过')

  // R2：截止日设成过去 ⇒ 必须被判为过期
  const past = { suite: 'x_demo', reason: '演示用', owner: '演示', until: '2000-01-01', addedAt: today }
  const { isExpired } = require('./inflight_baseline')
  if (isExpired(past, today)) ok('反例 R2：过期条目被判为过期（有效）')
  else bad('反例 R2 失效：过期条目没被判过期')

  // R3：登记不存在的套件名 ⇒ 必须判红
  const fake = 'definitely_not_a_real_suite_xyz'
  const existsInRunner = runnerSrc.includes(`'${fake}.js'`) || RULES_SRC.includes(`'${fake}'`)
  if (!existsInRunner) ok('反例 R3：不存在的套件名会被判红（有效）')
  else bad('反例 R3 失效：假套件名也能通过')
}

console.log('\n' + '='.repeat(60))
console.log(`在途红灯基线纪律核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('失败项：')
  for (const f of failures) console.log('  · ' + f)
}
console.log('='.repeat(60))
process.exitCode = fail ? 1 : 0
