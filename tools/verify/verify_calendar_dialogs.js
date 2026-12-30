#!/usr/bin/env node
/**
 * 日历 / 记录项管理 / 同步冲突弹窗组件族核查（P3-114）
 *
 * 覆盖：
 *   · 产科分期口径：孕早期 ≤13+6（14 周整才进入孕中期）——前端 gestational.ts、后端 gestational-calculator.js 一致；
 *   · MonthCalendar：月历网格抽成纯函数 utils/calendar.ts；42 格填充、前后月标记一致、稳定 key、
 *     日期格由 div 改原生 button（键盘可达）、aria-label/aria-current/aria-pressed、图例、44px、深色/减少动效；
 *   · MiniCalendar：预产期缺失/非法回退 LMP；同一档案改 due/LMP 重着色；分页取全（page_size 200 +
 *     total 校验，替代被后端静默夹到 200 的 365）；请求序号、切档案清旧标记、失败可见可重试；
 *     月份切换以 1 日为基准（修 31 日→2 月→3 月 28 日漂移）；
 *   · 管理记录项弹窗 + custom-record：加载中/读取失败独立呈现（不再伪装成空列表）、删除失败在确认块
 *     独立报错、关闭清临时态、form 回车提交、保存防重入 try/finally、图标 aria-pressed、触控 44px；
 *   · ConflictResolveDialog：created_at 走 parseServerTime（不再把 UTC 时间原样显示成本地时间）、
 *     加载请求序号、同一时刻只处理一条、两边都删除文案不误报、每行按钮可区分 aria-label、表格语义与 44px。
 *
 * 纯源码静态断言 + 纯函数/模块行为抽测（不起服务），支持环境变量指反例副本做 Red / Break：
 *   PJ_CAL_MONTH / PJ_CAL_MINI / PJ_CAL_VIS / PJ_CAL_CONFLICT / PJ_CAL_GEST /
 *   PJ_CAL_RECORD_U / PJ_CAL_BACK_GEST / PJ_CAL_UTIL
 *
 * 用法：node tools/verify/verify_calendar_dialogs.js
 */
'use strict'

const fs = require('fs')
const path = require('path')
const env = require('./_env')

function pick(envName, ...parts) {
  const v = process.env[envName]
  return v ? path.resolve(process.cwd(), v) : path.join(env.REPO, ...parts)
}

const MONTH = pick('PJ_CAL_MONTH', 'frontend', 'src', 'components', 'calendar', 'MonthCalendar.vue')
const MINI = pick('PJ_CAL_MINI', 'frontend', 'src', 'components', 'record', 'MiniCalendar.vue')
const VIS = pick('PJ_CAL_VIS', 'frontend', 'src', 'components', 'record', 'RecordVisibilityDialog.vue')
const CONFLICT = pick('PJ_CAL_CONFLICT', 'frontend', 'src', 'components', 'sync', 'ConflictResolveDialog.vue')
const GEST = pick('PJ_CAL_GEST', 'frontend', 'src', 'utils', 'gestational.ts')
const RECORD_U = pick('PJ_CAL_RECORD_U', 'frontend', 'src', 'utils', 'custom-record.ts')
const BACK_GEST = pick('PJ_CAL_BACK_GEST', 'app', 'server', 'node', 'services', 'gestational-calculator.js')
const CAL_UTIL = pick('PJ_CAL_UTIL', 'frontend', 'src', 'utils', 'calendar.ts')

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    return ''
  }
}
const monthSrc = read(MONTH)
const miniSrc = read(MINI)
const visSrc = read(VIS)
const conflictSrc = read(CONFLICT)
const gestSrc = read(GEST)
const recordUSrc = read(RECORD_U)
const backGestSrc = read(BACK_GEST)
const calUtilSrc = read(CAL_UTIL)

let pass = 0
let fail = 0
const failures = []
function check(name, cond, extra) {
  if (cond) {
    pass++
    console.log('  ✔ ' + name)
  } else {
    fail++
    failures.push(name + (extra ? ' ← ' + extra : ''))
    console.log('  ✘ ' + name + (extra ? '  ← ' + extra : ''))
  }
}
function has(src, needle, label) {
  check(label || `包含 ${needle.slice(0, 40)}`, src.includes(needle))
}
function lacks(src, needle, label) {
  check(label || `不再出现 ${needle.slice(0, 40)}`, !src.includes(needle))
}
function block(src, selector) {
  const i = src.indexOf(selector)
  if (i < 0) return ''
  const j = src.indexOf('}', i)
  return j < 0 ? src.slice(i) : src.slice(i, j + 1)
}
function extractFunction(src, name) {
  const re = new RegExp(`(?:export\\s+)?function\\s+${name}\\s*\\([^)]*\\)[^{]*\\{`, 'm')
  const m = re.exec(src)
  if (!m) return null
  const end = src.indexOf('\n}', m.index + m[0].length)
  if (end < 0) return null
  return src.slice(m.index, end + 2).replace(/^export\s+/, '')
}
function extractTpl(src) {
  // 贪婪匹配到最后一个根 </template>，避免被模板里的 <template v-if> 提前截断
  const m = /<template>([\s\S]*)<\/template>/.exec(src)
  return m ? m[1] : ''
}
function extractStyle(src) {
  const m = /<style[^>]*>([\s\S]*?)<\/style>/.exec(src)
  return m ? m[1] : ''
}
function stripTsBasic(s) {
  return String(s || '')
    .replace(/\)\s*:\s*[A-Za-z0-9_<>\[\]|\s'",]+?\{/g, ') {')
    .replace(/:\s*CustomRecordType\b/g, '')
    .replace(/:\s*SyncConflict\b/g, '')
    .replace(/:\s*string\[\]/g, '')
    .replace(/:\s*(string\s*\|\s*null\s*\|\s*undefined|string|boolean|number)(?=\s*[,)=])/g, '')
    .replace(/:\s*\{[^}]*\}/g, '')
}

const esbuildCache = {}
function getEsbuild() {
  if (!esbuildCache.esbuild) {
    esbuildCache.esbuild = require(path.join(env.REPO, 'frontend', 'node_modules', 'esbuild'))
  }
  return esbuildCache.esbuild
}
function buildCjs(entry, externals, requireStub) {
  const src = read(entry)
  if (!src.trim()) throw new Error('empty or missing file: ' + entry)
  const built = getEsbuild().buildSync({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: externals || [],
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, requireStub || require)
  return mod.exports
}

async function main() {
  console.log('='.repeat(60))
  console.log('日历 / 记录项管理 / 同步冲突弹窗组件族核查（P3-114）')
  console.log('='.repeat(60))

  // ================= A. 产科分期口径（孕早期 ≤13+6 周） =================
  console.log('\n【A】孕周分期口径：14 周整才进入孕中期')
  check('A1 前端 gestational.ts 两处 calculate 都按 weeks >= 14 进入孕中期',
    (gestSrc.match(/weeks\s*>=\s*14/g) || []).length >= 2)
  check('A2 前端不再残留 weeks >= 13 的旧分期写法（注释除外）',
    !/weeks\s*>=\s*13\b/.test(gestSrc.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')))
  has(gestSrc, 'pregnancyStageLabelOn', 'A3 gestational.ts 导出日历阶段纯函数 pregnancyStageLabelOn')
  check('A4 后端 getTrimester 改为 w < 14 早孕 / w < 28 中孕',
    /if\s*\(w\s*<\s*14\)\s*return\s*'孕早期'/.test(backGestSrc)
    && /if\s*\(w\s*<\s*28\)\s*return\s*'孕中期'/.test(backGestSrc)
    && !/if\s*\(w\s*<\s*13\)/.test(backGestSrc))

  let gestMod = null
  let gestErr = ''
  try {
    gestMod = buildCjs(GEST)
  } catch (e) {
    gestErr = e && e.message
  }
  check('A5 gestational.ts 能用 esbuild 打包为 CJS 在 node 中执行', !!gestMod, gestErr)
  if (gestMod && typeof gestMod.pregnancyStageLabelOn === 'function') {
    const fn = gestMod.pregnancyStageLabelOn
    const lmp = '2026-01-01'
    const due = '2026-10-08'
    check('A6 孕 0 周（LMP 当天）→ 孕早期', fn(lmp, lmp, due) === '孕早期')
    check('A7 孕 13 周整（13+0）→ 孕早期（旧口径误判为孕中期）', fn('2026-04-02', lmp, due) === '孕早期')
    check('A8 孕 13 周+6 → 仍为孕早期', fn('2026-04-08', lmp, due) === '孕早期')
    check('A9 孕 14 周整（14+0）→ 孕中期', fn('2026-04-09', lmp, due) === '孕中期')
    check('A10 孕 27 周+6 → 仍为孕中期', fn('2026-07-15', lmp, due) === '孕中期')
    check('A11 孕 28 周整 → 孕晚期', fn('2026-07-16', lmp, due) === '孕晚期')
    check('A12 预产期当天优先标「预产期」', fn(due, lmp, due) === '预产期')
    check('A13 预产期后 1 周（41 周）仍为孕晚期', fn('2026-10-15', lmp, due) === '孕晚期')
    check('A14 超过 42 周+6 不再着色', fn('2026-10-29', lmp, due) === '')
    check('A15 早于 LMP 的日期不着色', fn('2025-12-31', lmp, due) === '')
    check('A16 due_date 非法时回退 LMP（不再整月不上色）',
      fn('2026-04-02', lmp, 'not-a-date') === '孕早期')
    check('A17 due_date 与 LMP 都非法时返回空串（不抛错）',
      fn('2026-04-02', 'bad-lmp', 'bad-due') === '')
    check('A18 仅 LMP 时：LMP+280 天当天标「预产期」', fn('2026-10-08', lmp, null) === '预产期')
  } else {
    check('A6-A18 pregnancyStageLabelOn 行为断言可执行', false, gestErr || '缺少导出')
  }

  let backGest = null
  let backErr = ''
  try {
    backGest = require(BACK_GEST)
  } catch (e) {
    backErr = e && e.message
  }
  check('A19 后端 gestational-calculator.js 可 require', !!backGest, backErr)
  if (backGest && typeof backGest.getTrimester === 'function') {
    check('A20 后端 getTrimester(13) → 孕早期', backGest.getTrimester(13) === '孕早期')
    check('A21 后端 getTrimester(13.9) → 孕早期', backGest.getTrimester(13.9) === '孕早期')
    check('A22 后端 getTrimester(14) → 孕中期', backGest.getTrimester(14) === '孕中期')
    check('A23 后端 getTrimester(27) → 孕中期', backGest.getTrimester(27) === '孕中期')
    check('A24 后端 getTrimester(28) → 孕晚期', backGest.getTrimester(28) === '孕晚期')
    check('A25 后端 getTrimester(NaN) 有安全兜底', backGest.getTrimester(NaN) === '孕早期')
  } else {
    check('A20-A25 后端 getTrimester 行为断言可执行', false, backErr || '缺少导出')
  }

  // ================= B. calendar.ts 纯函数行为 =================
  console.log('\n【B】月历纯函数 utils/calendar.ts：边界、填充、漂移')
  let cal = null
  let calErr = ''
  try {
    cal = buildCjs(CAL_UTIL)
  } catch (e) {
    calErr = e && e.message
  }
  check('B1 utils/calendar.ts 能用 esbuild 打包为 CJS 执行', !!cal, calErr)
  if (cal) {
    check('B2 2026-03-31 减一个月归一为 2026-02-01（修 31 日漂移）', cal.shiftMonth('2026-03-31', -1) === '2026-02-01')
    check('B3 2026-02-28 加一个月归一为 2026-03-01', cal.shiftMonth('2026-02-28', 1) === '2026-03-01')
    check('B4 2026-03-31 前后来回仍回到 2026-03-01 月初（不再 3 月 28 日）',
      cal.shiftMonth(cal.shiftMonth('2026-03-31', -1), 1) === '2026-03-01')
    const grid = cal.buildMonthGrid({ currentMonth: '2026-12-23', today: '2026-12-23' })
    check('B5 月历固定 42 格', grid.length === 42)
    check('B6 本月 2026-12 有 31 天', grid.filter((d) => d.isCurrentMonth).length === 31)
    check('B7 2026-12 首格是 2026-11-29（周日）', grid[0].date === '2026-11-29')
    check('B8 2026-12 末格是 2027-01-09', grid[41].date === '2027-01-09')
    check('B9 42 格日期全部唯一且为合法日期', new Set(grid.map((d) => d.date)).size === 42
      && grid.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date)))
    check('B10 只有今天一格 isToday', grid.filter((d) => d.isToday).length === 1 && grid.find((d) => d.isToday).date === '2026-12-23')
    check('B11 非法 currentMonth 回退到当前月，不出现 Invalid Date',
      cal.buildMonthGrid({ currentMonth: 'not-a-month', today: '2026-12-23' }).every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date)))
    check('B12 非法月份标题不含 Invalid/NaN', !/Invalid|NaN/.test(cal.formatMonthTitle('bad-month')))
    check('B13 标题格式 YYYY年MM月', cal.formatMonthTitle('2026-12-23') === '2026年12月')

    const marked = cal.buildMonthGrid({
      currentMonth: '2026-12-01',
      today: '2026-12-23',
      checkupDates: ['2026-11-30', 'bad-date'],
      recordDates: ['2027-01-05'],
      stageDates: [{ date: '2026-11-29', stage: '孕晚期' }, { date: 'bad', stage: '孕早期' }],
    })
    const leadCheckup = marked.find((d) => d.date === '2026-11-30')
    const trailRecord = marked.find((d) => d.date === '2027-01-05')
    const leadStage = marked.find((d) => d.date === '2026-11-29')
    check('B14 前月填充格也标记产检点（不再只有本月有）', !!leadCheckup && leadCheckup.hasCheckup === true && leadCheckup.isCurrentMonth === false)
    check('B15 后月填充格也标记记录点', !!trailRecord && trailRecord.hasRecord === true && trailRecord.isCurrentMonth === false)
    check('B16 前月填充格也带孕期阶段', !!leadStage && leadStage.stage === '孕晚期')
    check('B17 非法日期被忽略不污染格子', marked.every((d) => d.hasCheckup === false || d.date !== 'bad-date'))
    const desc = cal.describeCalendarDay({
      day: 30, date: '2026-11-30', weekday: 1, isCurrentMonth: false, isToday: false,
      hasCheckup: true, hasRecord: true, stage: '孕中期',
    }, '2026-11-30')
    check('B18 读屏文案含年月日/星期/阶段/产检/记录/选中/非本月',
      ['2026年11月30日', '星期一', '孕中期', '有产检安排', '有记录', '已选中', '非本月'].every((t) => desc.includes(t)))
    let allOk = true
    for (let y = 2024; y <= 2026; y++) {
      for (let m = 1; m <= 12; m++) {
        const mm = String(m).padStart(2, '0')
        const g = cal.buildMonthGrid({ currentMonth: `${y}-${mm}-01`, today: '2026-12-23' })
        if (g.length !== 42 || !g.some((d) => d.isCurrentMonth)) allOk = false
      }
    }
    check('B19 2024-2026 共 36 个月都生成 42 格且含本月日期', allOk)

    const vFmt = extractFunction(gestSrc, 'pregnancyStageLabelOn')
    check('B20 pregnancyStageLabelOn 在源码中可提取（供行为抽测）', !!vFmt)
  } else {
    check('B20 calendar.ts 行为断言不可执行（前置失败）', false)
  }

  // ================= C. MonthCalendar.vue =================
  console.log('\n【C】MonthCalendar：语义、键盘、稳定 key、图例与触控')
  const monthTpl = extractTpl(monthSrc)
  const monthStyle = extractStyle(monthSrc)
  const monthScript = (monthSrc.match(/<script[^>]*>([\s\S]*?)<\/script>/) || [, ''])[1]
  has(monthScript, "from '@/utils/calendar'", 'C1 MonthCalendar 复用 utils/calendar 纯函数')
  has(monthScript, 'buildMonthGrid', 'C2 使用 buildMonthGrid 生成月历')
  has(monthScript, 'describeCalendarDay', 'C3 使用 describeCalendarDay 生成读屏文案')
  has(monthScript, 'formatMonthTitle', 'C4 使用 formatMonthTitle 生成标题')
  check('C5 前一月/后一月与选中日期触发事件均用标准 defineEmits 声明',
    /defineEmits<\{[\s\S]*?prev:\s*\[\][\s\S]*?next:\s*\[\][\s\S]*?selectDate:\s*\[date:\s*string\][\s\S]*?\}>\(\)/.test(monthScript))
  check('C6 日期格 v-for 使用 day.date 稳定 key',
    /v-for="day in calendarDays"[\s\S]{0,40}?:key="day\.date"/.test(monthTpl)
    && !/:key="i"/.test(monthTpl))
  check('C7 日期格由 div 改为原生 button 且 type=button',
    /<button[\s\s]*?v-for="day in calendarDays"[\s\S]{0,160}?type="button"[\s\S]{0,120}?class="day-cell"/.test(monthTpl)
    && !/<div[^>]*class="day-cell"/.test(monthTpl))
  check('C8 日期格绑定 aria-label / aria-current / aria-pressed',
    /:aria-label="dayAriaLabel\(day\)"/.test(monthTpl)
    && /:aria-current="day\.isToday \? 'date' : undefined"/.test(monthTpl)
    && /:aria-pressed="day\.date === selectedDate"/.test(monthTpl))
  check('C9 上一月/下一月按钮有 aria-label/title 且 type=button',
    /aria-label="上个月"[\s\S]{0,40}?title="上个月"/.test(monthTpl)
    && /aria-label="下个月"[\s\S]{0,40}?title="下个月"/.test(monthTpl)
    && (monthTpl.match(/class="nav-btn"[\s\S]{0,40}?type="button"|type="button"[\s\S]{0,80}?class="nav-btn"/g) || []).length >= 2)
  check('C10 月份标题是 h3 且 aria-live=polite（切月读屏播报）',
    /<h3 class="month-title" aria-live="polite">\{\{ monthTitle \}\}<\/h3>/.test(monthTpl))
  check('C11 星期列 aria-hidden，读屏不重复念两遍',
    /class="weekday-row" aria-hidden="true"/.test(monthTpl))
  check('C12 日期数字 aria-hidden，读屏用完整 aria-label',
    /<span class="day-number" aria-hidden="true">\{\{ day\.day \}\}<\/span>/.test(monthTpl))
  check('C13 阶段类按 day.stage 切换（孕早期/孕中期/孕晚期/预产期）',
    /stageEarly:\s*day\.stage === '孕早期'/.test(monthTpl)
    && /stageMid:\s*day\.stage === '孕中期'/.test(monthTpl)
    && /stageLate:\s*day\.stage === '孕晚期'/.test(monthTpl)
    && /stageDueDate:\s*day\.stage === '预产期'/.test(monthTpl))
  check('C14 新增图例（产检/记录/孕早中晚/预产期）且装饰点 aria-hidden',
    /class="calendar-legend" role="group" aria-label="日历图例"/.test(monthTpl)
    && ['产检', '记录', '孕早期', '孕中期', '孕晚期', '预产期'].every((t) => monthTpl.includes(t))
    && (monthTpl.match(/class="legend-dot[^"]*" aria-hidden="true"/g) || []).length === 2
    && (monthTpl.match(/class="legend-swatch[^"]*" aria-hidden="true"/g) || []).length === 4)
  check('C15 触控：导航/日期格 min-height 44px，移动端仍 44px',
    /min-height:\s*44px/.test(block(monthStyle, '.nav-btn {'))
    && /min-width:\s*44px/.test(block(monthStyle, '.nav-btn {'))
    && /min-height:\s*44px/.test(block(monthStyle, '.day-cell {'))
    && /@media\s*\(max-width:\s*768px\)[\s\S]{0,400}?\.day-cell\s*\{[\s\S]{0,80}?min-height:\s*44px/.test(monthStyle))
  check('C16 焦点环：导航/日期格/日历格 focus-visible 2px outline',
    /\.nav-btn:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\)/.test(monthStyle)
    && /\.day-cell:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\)/.test(monthStyle))
  check('C17 阶段/今天/产检/记录色走令牌与深色覆盖，不再裸 #FF4D4F/#52C41A/#fff',
    !/#[0-9a-fA-F]{3,8}\b/.test(monthStyle)
    && /\.day-cell\.today[\s\S]{0,120}?background:\s*var\(--primary-color\)[\s\S]{0,80}?color:\s*var\(--text-inverse\)/.test(monthStyle)
    && /--error-color/.test(monthStyle) && /--success-color/.test(monthStyle)
    && /:global\(html\.dark \.month-calendar\)/.test(monthStyle)
    && ['early', 'mid', 'late'].every((stage, i) => block(monthStyle, ':global(html.dark .month-calendar) {').includes(`--stage-${stage}-bg: var(--bg-tint-${['cream', 'blue', 'pink'][i]})`))
    && /\.day-cell\.stageMid\.today[^{]*\{ background: var\(--primary-color\)/.test(monthStyle))
  const { compileStyle } = require(path.resolve(__dirname, '../../frontend/node_modules/@vue/compiler-sfc'))
  const darkCalendar = source => compileStyle({ source, filename: MONTH, scoped: true, id: 'data-v-calendar' }).code.includes('html.dark .month-calendar')
  check('C17b 编译后暗色令牌确实限定在日历内，错误写法必须失败', darkCalendar(monthStyle)
    && !darkCalendar(monthStyle.replace(':global(html.dark .month-calendar)', ':global(html.dark) .month-calendar')))
  check('C18 非本月格透明度从 0.3 提到 0.55（可读性）',
    /\.day-cell\.otherMonth\s*\{\s*opacity:\s*0\.55/.test(monthStyle))
  check('C19 字号无 10/11px：星期、图例、日期都 ≥12px',
    !/font-size:\s*(?:10|11)px/.test(monthStyle)
    && /\.weekday\s*\{[\s\S]{0,80}?font-size:\s*12px/.test(monthStyle)
    && /\.calendar-legend\s*\{[\s\S]{0,200}?font-size:\s*12px/.test(monthStyle))
  check('C20 selected 有明显 outline；prefers-reduced-motion 关过渡',
    /\.day-cell\.selected\s*\{\s*outline:\s*2px solid var\(--rose-ink\)/.test(monthStyle)
    && /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.day-cell\s*\{\s*transition:\s*none;/.test(monthStyle))

  // ================= D. MiniCalendar.vue =================
  console.log('\n【D】MiniCalendar：分页取全、竞态、档案切换、阶段重算')
  const miniTpl = extractTpl(miniSrc)
  const miniStyle = extractStyle(miniSrc)
  const miniScript = (miniSrc.match(/<script[^>]*>([\s\S]*?)<\/script>/) || [, ''])[1]
  has(miniScript, "pregnancyStageLabelOn", 'D1 阶段计算收口到 gestational.pregnancyStageLabelOn')
  has(miniScript, "shiftMonth", 'D2 月份切换收口到 calendar.shiftMonth')
  check('D3 不再本地重复实现 getStageForDate', !/getStageForDate/.test(miniScript))
  check('D4 RECORD_PAGE_SIZE = 200 / MAX_RECORD_PAGES = 20',
    /const RECORD_PAGE_SIZE = 200/.test(miniScript) && /const MAX_RECORD_PAGES = 20/.test(miniScript))
  check('D5 不再请求 page_size: 365（会被后端夹到 200 且只取第一页）',
    !/page_size:\s*365/.test(miniScript)
    && /dailyRecordApi\.list\(pid,\s*\{\s*page,\s*page_size:\s*RECORD_PAGE_SIZE\s*\}\)/.test(miniScript))
  check('D6 fetchRecordDates 有分页循环并读 total',
    /for\s*\(let page = 1; page <= MAX_RECORD_PAGES; page\+\+\)/.test(miniScript)
    && /total = Number\(data\.total\)/.test(miniScript)
    && /fetched >= total/.test(miniScript))
  check('D7 触达页数上限或 total 对不上时显式抛错，不静默截断',
    /if \(total === null \|\| fetched < total\)/.test(miniScript)
    && /只读取到 \$\{fetched\}\/\$\{total\} 条记录/.test(miniScript))
  check('D8 记录日期用 Set 去重，只收合法 YYYY-MM-DD',
    /const dates = new Set<string>\(\)/.test(miniScript)
    && /isValidDateStr\(d\)\) dates\.add\(d\)/.test(miniScript))
  check('D9 请求序号丢弃过期响应（切档案竞态）',
    /let requestSeq = 0/.test(miniScript)
    && /const seq = \+\+requestSeq/.test(miniScript)
    && /if \(seq !== requestSeq\) return/.test(miniScript))
  check('D10 无档案与取数前都清掉旧档案的标记',
    /if \(!pid\) \{\s*clearDates\(\)/.test(miniScript)
    && /loading\.value = true\s*\n\s*\/\/[^\n]*\n\s*clearDates\(\)/.test(miniScript))
  check('D11 三项请求失败如实显示并给重试按钮',
    /Promise\.allSettled\(\[/.test(miniScript)
    && /failed\.push\('产检排期'\)/.test(miniScript)
    && /failed\.push\('自定义产检'\)/.test(miniScript)
    && /failed\.push\('记录日期'\)/.test(miniScript)
    && /role="alert"/.test(miniTpl)
    && /@click="loadDates">重试<\/button>/.test(miniTpl))
  check('D12 加载状态 aria-busy + role=status',
    /:aria-busy="loading"/.test(miniTpl) && /role="status">正在加载日历标记…/.test(miniTpl))
  check('D13 currentMonth 初始为月初，prev/next 走 shiftMonth',
    /dayjs\(\)\.startOf\('month'\)\.format\('YYYY-MM-DD'\)/.test(miniScript)
    && /shiftMonth\(currentMonth\.value, -1\)/.test(miniScript)
    && /shiftMonth\(currentMonth\.value, 1\)/.test(miniScript))
  check('D14 watch 档案 due_date 与 last_period_date 变化重算阶段着色',
    /watch\(\s*\(\) => \[pregnancyStore\.currentPregnancy\?\.due_date, pregnancyStore\.currentPregnancy\?\.last_period_date\]/.test(miniScript)
    && /calculateStageDates\(\)/.test(miniScript))
  check('D15 无效 LMP 不产出 Invalid Date（保留原有 fallback 与验证锚点）',
    /if \(!lmpDay\.isValid\(\)\) return customDates\.value/.test(miniScript)
    && /if \(est\.isValid\(\)\) dates\.push/.test(miniScript))
  check('D16 week_start 非空且为有限数字才参与计算',
    /rawWeek === null \|\| rawWeek === undefined \|\| rawWeek === ''/.test(miniScript)
    && /if \(!Number\.isFinite\(weekStart\)\) continue/.test(miniScript))
  check('D17 自定义产检日期走 normalizeDateList 校验去重',
    /customDates\.value = normalizeDateList\(list\.map\(\(c: any\) => c\?\.checkup_date\)\)/.test(miniScript)
    && /if \(isValidDateStr\(d\) && !out\.includes\(d\)\)/.test(miniScript))
  check('D18 失败后可重试按钮 44px 且有 focus-visible',
    /\.mini-cal-retry\s*\{[\s\S]{0,160}?min-height:\s*44px/.test(miniStyle)
    && /\.mini-cal-retry:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\)/.test(miniStyle))
  check('D19 加载失败文案不吞错误原因且提示可能不完整',
    /加载失败，日历标记可能不完整/.test(miniScript))

  // ================= E. 管理记录项弹窗 + custom-record =================
  console.log('\n【E】RecordVisibilityDialog / custom-record：加载失败、删除失败、表单与触控')
  const visTpl = extractTpl(visSrc)
  const visStyle = extractStyle(visSrc)
  const visScript = (visSrc.match(/<script[^>]*>([\s\S]*?)<\/script>/) || [, ''])[1]
  check('E1 custom-record 导出 loading/error 响应式状态',
    /export const customRecordTypesLoading = ref\(false\)/.test(recordUSrc)
    && /export const customRecordTypesError = ref\(''\)/.test(recordUSrc))
  check('E2 loadCustomRecordTypes 开始清错、置 loading、finally 复位',
    /customRecordTypesError\.value = ''/.test(recordUSrc)
    && /customRecordTypesLoading\.value = true/.test(recordUSrc)
    && /finally\s*\{[\s\S]{0,120}?customRecordTypesLoading\.value = false/.test(recordUSrc))
  check('E3 非 0 code 不再静默：写入 error',
    /else\s*\{\s*customRecordTypesError\.value = \(res && res\.message\) \|\| '读取自定义记录项失败'/.test(recordUSrc))
  check('E4 网络异常也写入 error（不再空 catch）',
    /catch \(e: any\) \{[\s\S]{0,260}?customRecordTypesError\.value = e\?\.response\?\.data\?\.message \|\| e\?\.message \|\| '读取自定义记录项失败'/.test(recordUSrc))
  check('E5 normalizeType 只接受 6 位十六进制色，非法色回退 #0ea5e9',
    /\^#\[0-9a-fA-F\]\{6\}\$/.test(recordUSrc) && /: '#0ea5e9'/.test(recordUSrc))
  check('E6 管理弹窗读取 util 的 loading/loaded/error',
    /customRecordTypesLoaded/.test(visScript)
    && /customRecordTypesLoading/.test(visScript)
    && /customRecordTypesError/.test(visScript))
  check('E7 独立加载中态 role=status（不再把加载中显示成没有自定义项）',
    /v-if="customRecordTypesLoading && !customRecordTypesLoaded"[\s\S]{0,120}?role="status"/.test(visTpl))
  check('E8 独立读取失败态 role=alert + 重试按钮调用 loadCustomRecordTypes(true)',
    /v-if="customRecordTypesError"[\s\S]{0,260}?role="alert"/.test(visTpl)
    && /@click="loadCustomRecordTypes\(true\)"/.test(visTpl)
    && /刷新自定义记录项失败|读取自定义记录项失败/.test(visTpl))
  check('E9 空态条件排除 loading 与 error（失败不再伪装成空列表）',
    /v-else-if="!formOpen && !customRecordTypesLoading && !customRecordTypesError"/.test(visTpl)
    && !/v-else-if="!formOpen && customRecordTypes\.length === 0"/.test(visTpl))
  check('E10 custom-record 载入成功时登记自定义 id 并置 loaded=true',
    /customRecordTypesLoaded\.value = true/.test(recordUSrc)
    && /registerCustomRecordTypeIds\(customRecordTypes\.value\.map/.test(recordUSrc))

  check('E11 删除确认块有独立 removeError 报警区（修删除失败写进已卸载的 formError）',
    /v-if="removing"[\s\S]{0,600}?v-if="removeError"[\s\S]{0,100}?role="alert"/.test(visTpl)
    && /const removeError = ref\(''\)/.test(visScript)
    && /removeError\.value = r\.message \|\| '删除失败'/.test(visScript))
  check('E12 askRemove / cancelRemove 清 removeError，失败时保留 removing 让用户重试',
    /removeError\.value = ''/.test(visScript)
    && /function cancelRemove\(\)[\s\S]{0,180}?removing\.value = null[\s\S]{0,120}?removeError\.value = ''/.test(visScript)
    && /if \(!r\.ok\) \{\s*removeError\.value = r\.message \|\| '删除失败'\s*return\s*\}/.test(visScript))
  check('E13 关闭弹窗 resetTransient 清掉草稿/编辑态/删除确认/报错',
    /if \(v\) loadCustomRecordTypes\(true\)\s*\n\s*else resetTransient\(\)/.test(visScript)
    && /function resetTransient\(\)[\s\S]{0,420}?formOpen\.value = false[\s\S]{0,320}?removing\.value = null/.test(visScript))
  check('E14 保存/删除/开关/分组操作都有 savingCustom 防重入守卫',
    (visScript.match(/if \(savingCustom\.value\) return/g) || []).length >= 7)
  check('E15 保存与删除都用 try/finally 复位 savingCustom（异常不锁死界面）',
    /async function submitEdit[\s\S]{0,2600}?savingCustom\.value = true[\s\S]{0,1400}?finally\s*\{\s*savingCustom\.value = false\s*\}/.test(visScript)
    && /async function confirmRemove[\s\S]{0,600}?savingCustom\.value = true[\s\S]{0,500}?finally\s*\{\s*savingCustom\.value = false\s*\}/.test(visScript))
  check('E16 编辑表单支持回车提交；保存/取消在弹窗底部常驻 footer（不随内容滚动，手机首屏可见）',
    /<form[\s\S]{0,120}?class="rv-cf"[\s\S]{0,120}?@submit\.prevent="submitEdit"/.test(visTpl)
    && /<template v-if="formOpen">[\s\S]{0,220}?@click="cancelEdit"[\s\S]{0,220}?@click="submitEdit"/.test(visTpl)
    && /savingCustom \? '保存中…' : \(editingId !== '' \? '保存修改' : '保存'\)/.test(visTpl))
  check('E17 表单错误 role=alert + 输入 aria-invalid/aria-describedby，取消按钮 type=button，错误提示在图标区之前',
    /id="rv-form-error" class="rv-cf-error" role="alert"/.test(visTpl)
    && /:aria-invalid="formError \? 'true' : undefined"/.test(visTpl)
    && /:aria-describedby="formError \? 'rv-form-hint rv-form-error' : 'rv-form-hint'"/.test(visTpl)
    && /type="button" class="rv-cf-btn" :disabled="savingCustom" @click="cancelEdit"/.test(visTpl)
    && visTpl.indexOf('id="rv-form-error"') < visTpl.indexOf('class="rv-cf-icons"'))
  check('E18 保存中禁用输入/类型/图标/行操作/开关；编辑/删除确认期间不允许点遮罩、Esc、X 或「完成」静默关闭',
    /:mask-closable="!savingCustom && !formOpen && !removing"/.test(visTpl)
    && /:close-on-esc="!savingCustom && !formOpen && !removing"/.test(visTpl)
    && /:closable="!formOpen && !removing"/.test(visTpl)
    && /@update:show="onModalShow"/.test(visTpl)
    && /function onModalShow\(v: boolean\): void \{\s*if \(!v && \(savingCustom\.value \|\| formOpen\.value \|\| removing\.value\)\) return/.test(visScript)
    && /<button v-else type="button" class="rv-done" :disabled="savingCustom" @click="closeDialog">完成<\/button>/.test(visTpl)
    && !/@click="emit\('update:show', false\)"/.test(visTpl)
    && /:disabled="savingCustom \|\| \(editingId !== '' && draft\.kind !== k\.value\)"/.test(visTpl)
    && /:disabled="savingCustom" @click="beginEdit\(t\)"/.test(visTpl)
    && /:disabled="savingCustom"\s*\n\s*:aria-label="`显示\$\{t\.name\}`"/.test(visTpl))
  check('E19 图标/类型按钮带 aria-pressed，装饰性 emoji 容器 aria-hidden',
    /:aria-pressed="draft\.icon === ic"/.test(visTpl)
    && /:aria-pressed="draft\.kind === k\.value"/.test(visTpl)
    && (visTpl.match(/class="rv-icon"[^>]*aria-hidden="true"/g) || []).length >= 2)
  check('E20 分区标题改 h3 并 aria-labelledby；计数 aria-live=polite',
    /<h3 id="rv-custom-title" class="rv-group-title">自定义记录项<\/h3>/.test(visTpl)
    && /<section class="rv-custom" aria-labelledby="rv-custom-title">/.test(visTpl)
    && /<h3 :id="`rv-group-\$\{g\.key\}`" class="rv-group-title">/.test(visTpl)
    && /class="rv-count" aria-live="polite"/.test(visTpl))
  check('E21 新建/编辑后聚焦名称输入框（nameInput ref + nextTick）',
    /ref="nameInput"/.test(visTpl)
    && /const nameInput = ref<HTMLInputElement \| null>\(null\)/.test(visScript)
    && /nextTick\(\(\) => \{\s*nameInput\.value\?\.focus\(\)/.test(visScript))
  check('E22 自定义项元信息 title 完整展示（customMetaText 复用于文本与 title）',
    /:title="customMetaText\(t\)"/.test(visTpl)
    && /function customMetaText\(t: CustomRecordType\): string/.test(visScript))
  check('E23 触控 44px：重置/分组开关/行操作/输入/类型/图标/按钮/完成',
    ['.rv-reset', '.rv-group-toggle', '.rv-custom-act', '.rv-cf-input', '.rv-cf-kind', '.rv-cf-btn', '.rv-done', '.rv-retry'].every((sel) => {
      const b = block(visStyle, sel + ' {')
      return /min-height:\s*44px|height:\s*44px/.test(b)
    })
    && /\.rv-cf-icon\s*\{[\s\S]{0,80}?width:\s*44px[\s\S]{0,60}?height:\s*44px/.test(visStyle))
  check('E24 交互按钮/输入均有 focus-visible 焦点环',
    ['.rv-reset:focus-visible', '.rv-group-toggle:focus-visible', '.rv-custom-act:focus-visible', '.rv-cf-kind:focus-visible', '.rv-cf-icon:focus-visible', '.rv-cf-btn:focus-visible', '.rv-done:focus-visible'].every((sel) => visStyle.includes(sel)))
  check('E25 颜色走令牌（无裸 #ef4444/#fff），危险按钮用 --error-ink + --text-inverse',
    !/#[0-9a-fA-F]{3,8}\b/.test(visStyle)
    && /\.rv-cf-btn\.danger\s*\{[\s\S]{0,160}?background:\s*var\(--error-ink\)[\s\S]{0,80}?color:\s*var\(--text-inverse\)/.test(visStyle)
    && /\.rv-done\s*\{[\s\S]{0,160}?background:\s*var\(--primary-color\)[\s\S]{0,80}?color:\s*var\(--text-inverse\)/.test(visStyle))
  check('E26 字号无 10/11px；窄屏单列 + 自定义行可换行防溢出',
    !/font-size:\s*(?:10|11)px/.test(visStyle)
    && /@media\s*\(max-width:\s*480px\)[\s\S]{0,80}?\.rv-group-grid\s*\{[\s\S]{0,60}?grid-template-columns:\s*1fr/.test(visStyle)
    && /\.rv-custom-row\s*\{[\s\S]{0,120}?flex-wrap:\s*wrap/.test(visStyle))

  // 抽 parseOptions / customMetaText 做行为验证
  const parseFn = extractFunction(visScript, 'parseOptions')
  if (parseFn) {
    let parseOptions = null
    try {
      parseOptions = new Function(stripTsBasic(parseFn) + '; return parseOptions')()
    } catch (e) { parseOptions = null }
    check('E27 parseOptions 可编译执行', typeof parseOptions === 'function')
    if (parseOptions) {
      check('E28 选项支持中英文逗号/顿号/换行分割并去空白', JSON.stringify(parseOptions('好, 一般，差、还行\n好')) === JSON.stringify(['好', '一般', '差', '还行']))
      check('E29 空串/仅分隔符返回空数组', parseOptions(' , ， 、 \n ').length === 0)
      check('E30 重复选项去重且保持首次顺序', JSON.stringify(parseOptions('A,B,A,C,B')) === JSON.stringify(['A', 'B', 'C']))
    }
  } else {
    check('E27-E30 parseOptions 行为断言不可执行', false)
  }
  const metaFn = extractFunction(visScript, 'customMetaText')
  if (metaFn) {
    let meta = null
    try {
      meta = new Function('customKindLabel', stripTsBasic(metaFn) + '; return customMetaText')((k) => ({ number: '数值', text: '文本', option: '选项' }[k] || k))
    } catch (e) { meta = null }
    check('E31 customMetaText 可编译执行', typeof meta === 'function')
    if (meta) {
      check('E32 数值带单位拼接「数值 · kg」', meta({ kind: 'number', unit: 'kg' }) === '数值 · kg')
      check('E33 数值无单位不拖空格', meta({ kind: 'number', unit: '' }) === '数值')
      check('E34 文本/选项忽略单位字段', meta({ kind: 'text', unit: 'kg' }) === '文本' && meta({ kind: 'option', unit: '' }) === '选项')
    }
  } else {
    check('E31-E34 customMetaText 行为断言不可执行', false)
  }

  let crMod = null
  let crErr = ''
  let crMode = 'ok'
  let crPending = null
  const crApiStub = {
    list: async () => {
      if (crPending) return crPending
      if (crMode === 'ok') return { code: 0, data: [{ id: 'cr_1', name: ' 测试项 ', kind: 'number', unit: 'kg', color: 'javascript:alert(1)', icon: '' }] }
      if (crMode === 'code') return { code: 1, message: '服务端拒绝' }
      throw new Error('网络炸了')
    },
    create: async () => ({ code: 0, data: null }),
    update: async () => ({ code: 0, data: null }),
    remove: async () => ({ code: 0, data: null }),
  }
  try {
    const fakeVue = {
      ref: (v) => ({ value: v }),
      computed: (fn) => ({ get value() { return fn() } }),
    }
    crMod = buildCjs(RECORD_U, ['vue', '@/api/custom-record'], (id) => {
      if (id === 'vue') return fakeVue
      if (id === '@/api/custom-record') return { customRecordApi: crApiStub }
      return require(id)
    })
  } catch (e) {
    crErr = e && e.message
  }
  check('E35 custom-record.ts 可用假 API 打成 CJS 执行', !!crMod, crErr)
  if (crMod) {
    try {
      await crMod.loadCustomRecordTypes(true)
      check('E36 读取中 loading=true、完成后复位且无错误',
        crMod.customRecordTypesLoading.value === false && crMod.customRecordTypesError.value === '')
      const t = crMod.customRecordTypes.value[0] || {}
      check('E37 非法颜色被归一为默认 #0ea5e9', t.color === '#0ea5e9')
      check('E38 空图标回退默认图标、名称 trim', t.icon === '📝' && t.name === '测试项')
      crMode = 'error'
      await crMod.loadCustomRecordTypes(true)
      check('E39 网络失败写入 error、loading 复位且保留旧列表',
        /网络炸了/.test(crMod.customRecordTypesError.value)
        && crMod.customRecordTypesLoading.value === false
        && crMod.customRecordTypes.value.length === 1)
      crMode = 'code'
      await crMod.loadCustomRecordTypes(true)
      check('E40 非 0 code 写入服务端 message', crMod.customRecordTypesError.value === '服务端拒绝')
      let release
      crPending = new Promise((resolve) => { release = resolve })
      crMode = 'ok'
      const p = crMod.loadCustomRecordTypes(true)
      check('E41 请求在途时 loading=true', crMod.customRecordTypesLoading.value === true)
      release({ code: 0, data: [] })
      await p
      crPending = null
      check('E42 请求结束后 loading=false 且 error 清空、列表更新为空',
        crMod.customRecordTypesLoading.value === false
        && crMod.customRecordTypesError.value === ''
        && crMod.customRecordTypes.value.length === 0)
    } catch (e) {
      check('E36-E42 custom-record 运行时断言不抛错', false, String(e && e.message || e))
    }
  } else {
    check('E36-E42 custom-record 运行时断言不可执行', false)
  }

  // ================= F. ConflictResolveDialog.vue =================
  console.log('\n【F】ConflictResolveDialog：本地时间、并发守卫、删除态文案、表格语义')
  const cTpl = extractTpl(conflictSrc)
  const cStyle = extractStyle(conflictSrc)
  const cScript = (conflictSrc.match(/<script[^>]*>([\s\S]*?)<\/script>/) || [, ''])[1]
  has(cScript, "parseServerTime", 'F1 created_at 走共享 parseServerTime（CS-15）')
  check('F2 不再用 replace(\'T\',\' \').slice(0,16) 把 UTC 时间原样显示',
    !/\.replace\(['"]T['"],\s*['"] ['"]\)\.slice\(0,\s*16\)/.test(cScript)
    && !/created_at\.slice\(0,\s*16\)/.test(cTpl)
    && /formatConflictTime\(c\.created_at\)/.test(cTpl))
  check('F3 formatConflictTime 对空时间给「时间未知」且用本地格式化',
    /function formatConflictTime\(t: string \| null \| undefined\): string/.test(cScript)
    && /if \(!t\) return '时间未知'/.test(cScript)
    && /const d = parseServerTime\(t\)/.test(cScript)
    && /return d\.isValid\(\) \? d\.format\('YYYY-MM-DD HH:mm'\) : '时间未知'/.test(cScript))
  const timeFn = extractFunction(cScript, 'formatConflictTime')
  if (timeFn) {
    let fmtTime = null
    try {
      fmtTime = new Function('parseServerTime', stripTsBasic(timeFn) + '; return formatConflictTime')((t) => {
        if (t === 'bad') return { isValid: () => false, format: () => '' }
        return { isValid: () => true, format: (f) => 'LOCAL:' + f + ':' + t }
      })
    } catch (e) { fmtTime = null }
    check('F4 formatConflictTime 可编译执行', typeof fmtTime === 'function')
    if (fmtTime) {
      check('F5 空时间 → 时间未知', fmtTime(null) === '时间未知' && fmtTime('') === '时间未知')
      check('F6 合法时间 → parseServerTime 本地格式 YYYY-MM-DD HH:mm', fmtTime('2026-12-23 02:00:00') === 'LOCAL:YYYY-MM-DD HH:mm:2026-12-23 02:00:00')
      check('F7 非法时间 → 时间未知', fmtTime('bad') === '时间未知')
    }
  } else {
    check('F4-F7 formatConflictTime 行为断言不可执行', false)
  }
  check('F8 load 有请求序号，关闭弹窗后递增让在途响应失效',
    /let loadSeq = 0/.test(cScript)
    && /const seq = \+\+loadSeq/.test(cScript)
    && /if \(seq !== loadSeq\) return/.test(cScript)
    && /else \{\s*\n?\s*\/\/[^\n]*\n\s*loadSeq\+\+/.test(cScript))
  check('F9 同一时刻只允许处理一条冲突（防并发双 POST + busy 覆盖）',
    /if \(busy\.value\) return\s*\n\s*busy\.value = `\$\{c\.id\}:\$\{resolution\}`/.test(cScript))
  check('F10 处理按钮 disabled=!!busy 且带 aria-busy，弹窗 busy 时不可遮罩误关',
    /:mask-closable="!busy"/.test(cTpl)
    && (cTpl.match(/:disabled="!!busy"/g) || []).length >= 2
    && /:aria-busy="busy === c\.id \+ ':client'"/.test(cTpl)
    && /:aria-busy="busy === c\.id \+ ':server'"/.test(cTpl))
  check('F11 两边都删除的冲突单独文案，不再误报「服务器上它已经被改过」',
    /v-if="c\.client_is_delete && c\.server_exists"/.test(cTpl)
    && /v-else-if="c\.client_is_delete && !c\.server_exists"[\s\S]{0,160}?两边都已删除/.test(cTpl)
    && !/v-if="c\.client_is_delete"[\s\S]{0,80}?手机端<b>删除了<\/b>/.test(cTpl))
  check('F12 动作文案函数按删除/存在状态区分，两按钮都有逐行 aria-label',
    /function clientActionLabel\(c: SyncConflict\): string/.test(cScript)
    && /function serverActionLabel\(c: SyncConflict\): string/.test(cScript)
    && /if \(c\.client_is_delete && !c\.server_exists\) return '确认已删除'/.test(cScript)
    && (cTpl.match(/:aria-label="`\$\{[a-zA-Z]+ActionLabel\(c\)\}：\$\{tableLabelOf\(c\)\}，\$\{formatConflictTime\(c\.created_at\)\}`"/g) || []).length === 2)
  check('F13 表格有 aria-label 与 scope=col（读屏知道每列是什么）',
    /<table class="sc-diff" :aria-label="`\$\{tableLabelOf\(c\)\}：服务器与手机字段对比`">/.test(cTpl)
    && (cTpl.match(/<th scope="col">/g) || []).length >= 3)
  check('F14 表格窄屏可横向滚动，不撑破 320px 弹窗',
    /class="sc-diff-wrap"/.test(cTpl) && /\.sc-diff-wrap\s*\{\s*overflow-x:\s*auto;/.test(cStyle))
  check('F15 加载/错误/空态有 role 与 aria-live，重试按钮原生 44px 且 @click="load" 保留',
    /class="sc-loading" role="status" aria-live="polite"/.test(cTpl)
    && /class="sc-error" role="alert"/.test(cTpl)
    && /class="sc-empty" role="status"/.test(cTpl)
    && /<button type="button" class="sc-btn" :disabled="loading" @click="load">重试<\/button>/.test(cTpl)
    && !/<n-button/.test(conflictSrc))
  check('F16 处理中按钮显示「处理中…」，错误文案过滤 JS 内部异常',
    /'处理中…' : clientActionLabel\(c\)/.test(cTpl)
    && /'处理中…' : serverActionLabel\(c\)/.test(cTpl)
    && /Cannot read\|Cannot set\|Failed to fetch\|Network Error/.test(cScript)
    && /message\.error\(\(!technical && raw\) \|\| '处理失败，请重试'\)/.test(cScript))
  check('F17 结果响应判空与 code 校验，不直接访问 res.code',
    /if \(!res \|\| res\.code !== 0\) throw new Error\(\(res && res\.message\) \|\| '处理失败'\)/.test(cScript))
  check('F18 颜色走令牌（无 rgba(0,0,0,.08) 硬编码），操作区可换行',
    !/rgba\(0,\s*0,\s*0/.test(cStyle)
    && /\.sc-item\s*\{[\s\S]{0,120}?border:\s*1px solid var\(--border-color\)/.test(cStyle)
    && /\.sc-actions\s*\{[\s\S]{0,120}?flex-wrap:\s*wrap/.test(cStyle))
  check('F19 触控 44px + focus-visible + 字号无 10/11px',
    /\.sc-btn\s*\{[\s\S]{0,120}?min-height:\s*44px/.test(cStyle)
    && /\.sc-btn:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\)/.test(cStyle)
    && !/font-size:\s*(?:10|11)px/.test(cStyle))

  console.log('\n' + '='.repeat(60))
  if (fail > 0) {
    console.log('失败项：')
    failures.forEach((f) => console.log('  - ' + f))
  }
  console.log(`合计: ${pass} 通过 / ${fail} 失败`)
  process.exitCode = fail ? 1 : 0
}

main().catch((e) => {
  console.error('套件执行异常:', e && e.stack || e)
  process.exitCode = 1
})