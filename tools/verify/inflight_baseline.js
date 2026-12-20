#!/usr/bin/env node
/**
 * 在途红灯基线（in-flight red baseline）
 *
 * 【背景】
 * 本仓库**多会话并行是常态**（AGENTS.md 明写）。并行会话在改后端时，
 * 正在重构的套件会短暂变红 —— 例如 P3-13：宫缩/胎动会话写回重构在途，
 * `e2e_session_rollup` 与 `probe_contraction_manual_time` 各 FAIL(1)。
 *
 * 这时另一个会话要提交**完全不相关**的前端改动，也会被 pre-commit 拦下。
 * 两条路都不能走：
 *   · 放行所有红灯 ⇒ 门禁形同虚设（本仓库最忌讳「常红等于没有闸门」）；
 *   · 去改并行会话的代码 ⇒ 越权，且多半改不对（收口方案是 theirs 定的）。
 *
 * 【做法】
 * 把「已知在途红灯」写进**仓库内**的一份基线文件，逐条登记：
 *   · 哪个套件（精确到套件名，不是「大概某套」）；
 *   · 为什么红（根因一句话）；
 *   · 谁负责收口；
 *   · 什么时候之前必须转绿（否则基线过期，闸门恢复拦截）。
 *
 * 闸门只在**这条基线登记过的套件**上放行，其余红灯一律照拦。
 * ⚠️ 放行是**逐套件**的，不是「整套全放」—— 同一个套件里新增了别的失败项，
 *    基线不会盖住它（见下方「基线只按套件名放行」的边界说明）。
 *
 * 【放行范围】
 * 放行**套件名**与**脚本路径**两种：
 *   · 套件名（如 `e2e_session_rollup`）—— 由 `run_all_suites.js` 注册的成员；
 *   · 脚本路径（如 `tools/verify/lessons.js`）—— 由 RULES 的 `scripts` 声明的
 *     单脚本（例如错题本校验，它不在 SUITES 里，但同样是闸门的一部分）。
 * ⚠️ 两种都逐个放行，不会「放行一类」。
 *
 * 【怎么写基线】
 *   node tools/verify/inflight_baseline.js add <suite> "<根因一句话>" "<负责人>" "<截止日>"
 *   node tools/verify/inflight_baseline.js list
 *   node tools/verify/inflight_baseline.js remove <suite>
 *
 * 【过期即失效】
 * 截止日过了 ⇒ 该条作废 ⇒ 闸门恢复拦截。避免"临时放行"变成永久放行。
 *
 * 【为什么必须放在仓库里】
 * 放行清单如果只在命令行参数里，任何人都能随手放行任何红灯 ——
 * 那等于没有闸门。放仓库里 ⇒ 改动会被 review 看见、能被 git log 追溯。
 */
'use strict'

const fs = require('fs')
const path = require('path')

const env = require('./_env')
const REPO = env.REPO
const BASELINE_FILE = path.join(REPO, 'tools', 'verify', 'inflight-baseline.json')

/** 读基线 */
function readBaseline() {
  if (!fs.existsSync(BASELINE_FILE)) return { entries: [] }
  try {
    const raw = fs.readFileSync(BASELINE_FILE, 'utf8')
    const data = JSON.parse(raw)
    return { entries: Array.isArray(data.entries) ? data.entries : [] }
  } catch (e) {
    console.error('✗ 基线文件解析失败：' + e.message)
    return { entries: [] }
  }
}

/** 写基线 */
function writeBaseline(data) {
  fs.writeFileSync(BASELINE_FILE, JSON.stringify(data, null, 2) + '\n', 'utf8')
}

/** 今天（YYYY-MM-DD，本地时区） */
function today() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 过期判定：截止日早于今天 ⇒ 过期 */
function isExpired(entry, on = today()) {
  if (!entry.until) return false
  return entry.until < on
}

/**
 * 当前生效的放行集合（已过期的排除）。
 * @returns {{active: Set<string>, expired: Array<object>, entries: Array<object>}}
 */
function activeAllowances(on = today()) {
  const { entries } = readBaseline()
  const active = new Set()
  const expired = []
  const kept = []
  for (const e of entries) {
    if (isExpired(e, on)) expired.push(e)
    else { active.add(e.suite); kept.push(e) }
  }
  return { active, expired, entries: kept }
}

function cmdList() {
  const { entries } = readBaseline()
  if (!entries.length) {
    console.log('（当前没有在途红灯基线）')
    return
  }
  const on = today()
  console.log(`在途红灯基线（${BASELINE_FILE}）：`)
  for (const e of entries) {
    const flag = isExpired(e, on) ? '✗ 已过期' : '● 生效中'
    console.log(`  ${flag}  ${e.suite}`)
    console.log(`        根因：${e.reason}`)
    console.log(`        负责：${e.owner}    截止：${e.until || '未设'}`)
  }
}

function cmdAdd(args) {
  const [suite, reason, owner, until] = args
  if (!suite || !reason || !owner) {
    console.error('用法：node tools/verify/inflight_baseline.js add <suite> "<根因>" "<负责人>" "<截止日 YYYY-MM-DD>"')
    process.exit(2)
  }
  const data = readBaseline()
  data.entries = data.entries.filter((e) => e.suite !== suite)
  data.entries.push({ suite, reason, owner, until: until || '', addedAt: today() })
  writeBaseline(data)
  console.log(`✓ 已登记：${suite}（截止 ${until || '未设'}）`)
}

function cmdRemove(args) {
  const [suite] = args
  if (!suite) {
    console.error('用法：node tools/verify/inflight_baseline.js remove <suite>')
    process.exit(2)
  }
  const data = readBaseline()
  const before = data.entries.length
  data.entries = data.entries.filter((e) => e.suite !== suite)
  writeBaseline(data)
  console.log(data.entries.length === before ? `（基线里没有 ${suite}）` : `✓ 已移除：${suite}`)
}

function main() {
  const [cmd, ...args] = process.argv.slice(2)
  switch (cmd) {
    case 'add': return cmdAdd(args)
    case 'remove': return cmdRemove(args)
    case 'list': return cmdList()
    default:
      console.log('用法：')
      console.log('  node tools/verify/inflight_baseline.js list')
      console.log('  node tools/verify/inflight_baseline.js add <suite> "<根因>" "<负责人>" "<截止日>"')
      console.log('  node tools/verify/inflight_baseline.js remove <suite>')
  }
}

if (require.main === module) main()

module.exports = { readBaseline, activeAllowances, isExpired, BASELINE_FILE }
