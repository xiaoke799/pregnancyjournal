#!/usr/bin/env node
/**
 * 统计页组件族（StatsView / StatsPanel / MetricCard / SummaryCard / ChartContainer）核查（P3-113）
 *
 * 【为什么需要它】
 *   · StatsPanel 调 `page_size: 1000`，但后端 paging.js maxSize=200 静默夹到 200 且前端没读 total：
 *     孕期记录超过 200 天时最早记录被截掉，「孕期全部」少数据、孕期增重基线也会错；
 *   · 无档案 / 拉取失败 / 加载中全落成「暂无数据」；挂载 + watch 重复请求；切档案无请求序号，
 *     旧请求晚回会覆盖新档案；失败时旧图表仍渲染；「近 N 天」缺今天上界，未来日期混入；
 *   · 胎心提醒写「胎心异常」偏诊断化；越界明细超过 8 条只能看到「另有 N 条未展开」没有入口；
 *   · 时段 tab / 提醒胶囊 / 重试 / 表格折叠 / 明细行触控高度与焦点环不足，折叠表格是 div 不可键盘操作；
 *   · MetricCard tooltip 直接拼用户自定义名称/单位到 HTML；血压一天两点被当 2 条记录；
 *     稀疏指标按坐标轴天数隐藏圆点 / 误显示缩放条；ChartContainer 传了 ariaLabel 却从未使用；
 *     MetricCard 给 ChartContainer 的高度默认 260px 覆盖了 .echart 的 100%；
 *   · SummaryCard 标题是 span、分布行无列表语义、百分比 11px 低可读性；
 *   · 自定义长文本汇总按前 12 字截断当 key，前 12 字相同的不同文本被错误合并。
 *
 * 本套件是纯源码静态断言 + 纯函数行为抽测（不起服务），支持通过环境变量指向反例副本做 Red / Break：
 *   PJ_STATS_VIEW / PJ_STATS_PANEL / PJ_STATS_CARD / PJ_STATS_SUMMARY / PJ_STATS_CHART
 *
 * 用法：node tools/verify/verify_stats_view.js
 */
'use strict'

const fs = require('fs')
const path = require('path')
const env = require('./_env')

function pick(envName, ...parts) {
  const v = process.env[envName]
  return v ? path.resolve(process.cwd(), v) : path.join(env.REPO, ...parts)
}

const VIEW = pick('PJ_STATS_VIEW', 'frontend', 'src', 'views', 'StatsView.vue')
const PANEL = pick('PJ_STATS_PANEL', 'frontend', 'src', 'views', 'StatsView', 'StatsPanel.vue')
const CARD = pick('PJ_STATS_CARD', 'frontend', 'src', 'views', 'StatsView', 'MetricCard.vue')
const SUMMARY = pick('PJ_STATS_SUMMARY', 'frontend', 'src', 'views', 'StatsView', 'SummaryCard.vue')
const TODAY_FORM = pick('PJ_STATS_TODAY_FORM', 'frontend', 'src', 'views', 'StatsView', 'TodayFormCard.vue')
const TODAY_UTIL = pick('PJ_STATS_TODAY_FORM_UTIL', 'frontend', 'src', 'utils', 'today-form.ts')
const RECORD_TYPES = pick('PJ_STATS_RECORD_TYPES', 'frontend', 'src', 'utils', 'record-types.ts')
const CHART = pick('PJ_STATS_CHART', 'frontend', 'src', 'components', 'common', 'ChartContainer.vue')

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    return ''
  }
}
const view = read(VIEW)
const panel = read(PANEL)
const card = read(CARD)
const summary = read(SUMMARY)
const todayForm = read(TODAY_FORM)
const dayGrid = read(pick('PJ_STATS_DAY_GRID', 'frontend', 'src', 'views', 'StatsView', 'DayIconGrid.vue'))
const todayUtil = read(TODAY_UTIL)
const chart = read(CHART)

/** 用 esbuild 把纯函数 TS 模块打成 CJS 后在 node 里直接跑行为断言（同 verify_calendar_dialogs） */
function buildCjs(entry) {
  const esbuild = require(path.join(env.REPO, 'frontend', 'node_modules', 'esbuild'))
  const built = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  return mod.exports
}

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
  check(label || `包含 ${needle.slice(0, 36)}`, src.includes(needle))
}
function lacks(src, needle, label) {
  check(label || `不再出现 ${needle.slice(0, 36)}`, !src.includes(needle))
}

/** 抽顶层 function：以行首 } 收尾（内部块都有缩进），避免正则字面量里的花括号干扰配对 */
function extractFunction(src, name) {
  const re = new RegExp(`function\\s+${name}\\s*\\([^)]*\\)[^{]*\\{`, 'm')
  const m = re.exec(src)
  if (!m) return null
  const end = src.indexOf('\n}', m.index + m[0].length)
  if (end < 0) return null
  return src.slice(m.index, end + 2)
}

function stripTs(raw) {
  return String(raw || '')
    .replace(/:\s*Record<[^>]+>/g, '')
    .replace(/:\s*\(number\s*\|\s*null\)\[\]/g, '')
    .replace(/:\s*number\s*\|\s*null\b/g, '')
    .replace(/:\s*unknown\b/g, '')
    .replace(/:\s*boolean\b/g, '')
    .replace(/:\s*number\b/g, '')
    .replace(/:\s*string\b/g, '')
    .replace(/:\s*any\b/g, '')
    .replace(/\)\s*:\s*(?:string|boolean|number)\s*\{/g, ') {')
}

function buildFns(src, names, prelude = '') {
  const chunks = []
  for (const name of names) {
    const raw = extractFunction(src, name)
    if (!raw) return null
    chunks.push(stripTs(raw))
  }
  try {
    // eslint-disable-next-line no-new-func
    return new Function(`${prelude}${chunks.join('\n')}; return { ${names.join(', ')} }`)()
  } catch (e) {
    return { __error: String(e && e.message ? e.message : e) }
  }
}

console.log('\n【A】StatsView.vue 页面级语义')
check('StatsView 读取成功', view.length > 0, VIEW)
has(view, '<h1 class="sr-only">数据统计</h1>', '独立统计页有页面级 h1（sr-only）')
has(view, '<RecordSectionTabs />', '独立统计页顶部挂载手机端「记录 / 统计」切换条')
has(view, 'class="stats-body"', '顶部切换条通栏贴边，统计内容收进 .stats-body 内边距')
check('手机端统计页是固定高度 flex 壳（切换条不参与滚动），.stats-body 独立滚动且不吃滚动链',
  /\.stats-view\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/s.test(view)
  && /height:\s*calc\(100dvh - var\(--safe-top, 0px\) - var\(--tabbar-height, 60px\) - var\(--safe-bottom, 0px\)\)/.test(view)
  && /\.stats-body\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/s.test(view))
has(view, 'import StatsPanel from \'./StatsView/StatsPanel.vue\'', '仍复用 StatsPanel')
has(view, '<StatsPanel size="page" @open-day="openDay"', 'StatsPanel 仍以 page 版式挂载')
has(view, 'query: { date }', 'openDay 仍带 date 跳记录页')
has(view, '.sr-only {', 'sr-only 样式存在')

console.log('\n【B】StatsPanel 分页取全与状态机')
has(panel, 'const STATS_PAGE_SIZE = 200', '分页大小按后端 maxSize=200 设置')
has(panel, 'const MAX_RECORD_PAGES = 20', '有分页安全上限')
has(panel, 'dailyRecordApi.list(pid, { page, page_size: STATS_PAGE_SIZE })', '列表请求按 page 循环且每页 200')
check('不再把 page_size 设成会被后端静默截断的 1000', !/dailyRecordApi\.list\(pid,\s*\{\s*page_size:\s*1000/.test(panel))
has(panel, 'if (parsed.list.length < STATS_PAGE_SIZE)', '按返回条数判断是否到末页')
has(panel, 'if (total != null && rows.length < total)', '读取 total 并核对是否取全')
has(panel, '仅读取到 ${rows.length}/${total} 条', '取不全时显式报错而非当全部')
has(panel, '!reachedEnd && total == null', '无 total 且触达页数上限时显式报错')
has(panel, 'const seq = ++requestSeq', 'loadData 有请求序号')
has(panel, 'if (seq !== requestSeq) return', '过期请求结果被丢弃')
has(panel, 'function clearStatsData()', '存在统一清理旧数据函数')
has(panel, 'allRecords.value = []', '清理时清空记录数组')
has(panel, 'sessionDaily.value = {}', '清理时清空会话汇总')
has(panel, 'loadedPid = \'\'', '清理时重置已加载档案标记')
has(panel, 'if (pid !== loadedPid) clearStatsData()', '切换档案时清空旧数据')
has(panel, 'profileMissing.value = !pregnancyStore.loadError', '无档案与加载失败可区分')
has(panel, '孕期档案没能读取出来，请检查网络或服务后重试', '档案加载失败给出明确错误与重试')
has(panel, 'Promise.all([', '列表与会话汇总并行加载')
has(panel, 'dailyRecordApi.getSessionDaily(pid).catch', '会话汇总失败降级不拖垮整页')
has(panel, 'loadError.value = formatLoadError(e)', '失败时设置人类可读错误')
has(panel, 'function formatLoadError(e: any)', '统一错误文案格式化')
has(panel, 'if (!id) {', 'watch 处理当前档案被清空')
has(panel, 'if (loading.value && (runningPid === id || !runningPid)) return', 'watch 去重，避免挂载时重复请求')
has(panel, 'requestSeq++', '清空档案时使在途请求失效')
has(panel, 'profileMissing.value = !pregnancyStore.loading && !pregnancyStore.loadError', '清空档案时更新缺失态')
has(panel, 'v-if="!loadError && records.length > 0"', '加载失败时不渲染旧图表')
has(panel, 'const emptyText = computed(() => {', '空态文案按缺失/时段/真无记录区分')
has(panel, '还没有孕期档案，先填写末次月经或预产期，再查看统计', '无档案空态有引导说明')
has(panel, 'to="/settings"', '无档案空态有去设置孕周入口')
has(panel, 'to="/record"', '独立页真无记录空态有去记录入口')
lacks(panel, "path: '/record'", 'StatsPanel 不直接写路由 path')
has(panel, 'if (profileMissing.value) return \'还没有孕期档案\'', '无档案时顶部说明同步')

console.log('\n【C】StatsPanel 时段口径与数据一致性')
has(panel, 'function isRecordDateInPeriod(recordDate: unknown, days: number | null, today: string): boolean', '存在可单测的时段判断纯函数')
has(panel, '&& d <= today', '近 N 天有今天上界，未来日期不混入')
has(panel, 'isRecordDateInPeriod(r.record_date, p.days, today)', 'records 使用纯函数过滤')
has(panel, 'out.fetal_movement_duration = fm.duration_minutes != null ? fm.duration_minutes : null', '胎动会话时长缺省时清旧值，三项同源')
has(panel, 'out.contraction_duration = ct.duration_seconds != null ? ct.duration_seconds : null', '宫缩时长缺省时清旧值')
has(panel, 'out.contraction_interval = ct.interval_minutes != null ? ct.interval_minutes : null', '宫缩间隔缺省时清旧值')
has(panel, 'years.size > 1 ? \'YYYY/MM/DD\' : \'MM/DD\'', '跨年时段摘要显示完整年份')
has(panel, 'function finiteNumber(v: unknown): number | null', '存在有限数值判断')
has(panel, 'return Number.isFinite(n) ? n : null', '空串/NaN/Infinity 不算有效数值')
has(panel, 'function contractionText(r: any): string', '宫缩表格格式化抽成函数')
has(panel, 'format: contractionText', '宫缩卡片使用新格式化')
has(panel, 'filter: (r: any) => (r.contraction_duration != null && r.contraction_duration !== \'\') || (r.contraction_count != null && r.contraction_count !== \'\')', '只记宫缩次数也进表格')
has(panel, 'no-chart-text="只记录了宫缩次数，没有持续时间可画曲线；次数见下方数据列表"', '宫缩只记次数时说明无趋势线')
has(panel, 'no-chart-text="只填了运动类型或强度，没有时长可画曲线；记录见下方数据列表"', '运动只填类型/强度时说明无趋势线')
has(panel, 'hint="曲线按每次运动时长绘制；只填类型或强度的记录见下方数据列表"', '运动卡说明曲线口径')
has(panel, 'hint="孕期增重按孕期第一条体重记录起算，不受所选时段影响（单位可在记录页体重弹窗切换 kg / 斤）"', '体重卡说明增重基线口径 + 单位切换入口')
has(panel, 'finiteNumber(r.weight)', '体重基线过滤非法体重值')
has(panel, 'counts[raw] = (counts[raw] || 0) + 1', '自定义文本按完整值计数')
lacks(panel, 'raw.slice(0, 12)', '不再按前 12 字截断合并自定义长文本')
has(panel, 'fullDate: String(r.record_date || \'\')', '表格行带完整日期')

console.log('\n【D】StatsPanel 提醒 / 无障碍 / 交互')
has(panel, '胎心越界 ${fhr} 天', '胎心提醒改用保守的「越界」')
lacks(panel, '胎心异常', '不再使用诊断化「异常」措辞')
has(panel, 'const showAllAlerts = ref(false)', '存在展开全部提醒明细状态')
has(panel, 'showAllAlerts.value ? alertRows.value : alertRows.value.slice(0, ALERT_ROW_LIMIT)', 'visibleAlertRows 支持展开全部')
has(panel, 'class="alert-rest-toggle"', '存在展开/收起全部按钮')
has(panel, ':aria-expanded="showAllAlerts"', '展开全部按钮带 aria-expanded')
has(panel, 'function alertRowLabel(o: AlertRow): string', '明细行有无障碍描述')
has(panel, ':aria-label="alertRowLabel(o)"', '明细按钮绑定描述性 aria-label')
has(panel, ':aria-expanded="showAlertList"', '看明细按钮带 aria-expanded')
has(panel, 'aria-controls="stats-alert-list"', '明细控制区有关联 id')
has(panel, 'id="stats-alert-list"', '明细列表 id 存在')
has(panel, 'type="button" class="period-tab"', '时段 tab 显式 type=button')
has(panel, ':aria-pressed="period === p.value"', '时段 tab 有 aria-pressed')
has(panel, 'role="group" aria-label="统计时段"', '时段组有可读组名')
has(panel, 'role="region" :aria-labelledby="panelTitleId"', '面板根有 region 语义')
has(panel, ':id="panelTitleId"', '标题 id 与面板 aria-labelledby 对应')
has(panel, 'class="loading-state" role="status" aria-live="polite"', '加载态有 status 语义')
has(panel, 'class="loading-spinner" aria-hidden="true"', '加载 spinner 装饰隐藏')
has(panel, 'class="stats-error" role="alert"', '错误态有 alert 语义')
has(panel, '<button type="button" class="stats-retry-btn" :disabled="loading" @click="loadData">重试</button>', '重试改为原生按钮（44px/可禁用）')
has(panel, '<span class="empty-icon" aria-hidden="true">📈</span>', '空态 emoji 装饰隐藏')
has(panel, 'class="empty-link"', '空态有原生链接样式')
has(panel, '<button type="button" class="stats-all-hidden-btn" @click="showVisibilityDialog = true">＋ 添加记录项</button>', '全隐藏态改用原生按钮')
lacks(panel, '<n-button', 'StatsPanel 不再使用 n-button')
lacks(panel, "from 'naive-ui'", 'StatsPanel 不再依赖 naive-ui')
has(panel, 'showAlertList.value = false', 'switchPeriod 收起提醒明细')
has(panel, 'showAllAlerts.value = false', 'switchPeriod 重置展开全部状态')
has(panel, 'window.matchMedia(\'(prefers-reduced-motion: reduce)\').matches', 'focusMetric 尊重减少动态效果')
has(panel, 'behavior: reduceMotion ? \'auto\' : \'smooth\'', '减少动态时用 auto 滚动')
has(panel, 'el.focus?.({ preventScroll: true })', 'focusMetric 同步移动焦点')
has(panel, 'const panelTitleId = `stats-panel-title-', '面板标题 id 唯一生成')

console.log('\n【E】StatsPanel 样式与触控')
has(panel, 'box-shadow: var(--shadow-sm)', '头部阴影走令牌')
has(panel, 'background: var(--primary-color, #c44680)', 'active tab 走主题主色')
has(panel, 'color: var(--text-inverse, #ffffff)', 'active tab 文字走反色令牌')
lacks(panel, 'linear-gradient(135deg, #e879a0, #c44680)', '不再硬编码粉色渐变')
lacks(panel, 'color: white', '不再硬写 white')
has(panel, '.period-tab:focus-visible', '时段 tab 有 focus-visible')
has(panel, 'min-height: 44px;', '交互控件有 44px 最小触控高度')
has(panel, '.stats-retry-btn', '重试按钮样式存在')
has(panel, '.stats-all-hidden-btn', '全隐藏按钮样式存在')
has(panel, '.empty-link', '空态链接样式存在')
has(panel, '.alert-rest-toggle', '展开全部按钮样式存在')
has(panel, '@media (prefers-reduced-motion: reduce)', '存在 reduced-motion 媒体查询')
has(panel, '.loading-spinner { animation: none; }', '减少动态时停止 spinner 旋转')
has(panel, 'animation: none;\n    outline: 2px solid var(--error-ink, #b32d2d);', '减少动态时卡片高亮改静态描边')

console.log('\n【F】MetricCard 数据口径与安全')
has(card, 'role="group" :aria-labelledby="titleId" tabindex="-1"', '卡片根可聚焦且有关联标题')
has(card, 'const validDayCount = computed(() => {', '按天去重统计有效记录')
has(card, '只有 1 天记录，画出的是单点，还看不出走势', '单点提示按天口径')
lacks(card, 'validCount', '不再使用按点计数的 validCount')
has(card, 'seriesList.value.some((s) => s.v.filter((v) => isFiniteNumber(v)).length > 40)', '缩放条按实际有效点数判断')
lacks(card, 'props.dates.length > 40', '不再按坐标轴天数决定缩放条')
has(card, 'data.filter((v) => isFiniteNumber(v)).length > 20 ? \'none\' : \'circle\'', '圆点显示按该序列有效点数判断')
has(card, 'function escapeHtml(v: unknown): string', '存在 HTML 转义函数')
has(card, 'escapeHtml(full)', 'tooltip 日期转义')
has(card, 'escapeHtml(p.seriesName)', 'tooltip 序列名转义')
has(card, 'escapeHtml(props.unit)', 'tooltip 单位转义')
has(card, 'escapeHtml(range?.highText', 'tooltip 偏高文案转义')
has(card, 'escapeHtml(range?.lowText', 'tooltip 偏低文案转义')
has(card, 'height="100%"', 'ChartContainer 显式 height=100% 适配父容器')
has(card, ':aria-label="chartAriaLabel"', 'ChartContainer 传入图表无障碍描述')
has(card, 'const chartAriaLabel = computed(() => {', '存在图表无障碍描述计算')
has(card, 'td[0].fullDate || td[0].date', '卡片头起止用完整日期')
has(card, 'td[td.length - 1].fullDate || td[td.length - 1].date', '卡片头止期用完整日期')
has(card, 'function isFiniteNumber(v: unknown): boolean', '存在有限数值判断')
has(card, 'filter((v) => isFiniteNumber(v))', 'statsOf 过滤空串/非有限数')
has(card, 'if (!isFiniteNumber(v)) return', '越界判断过滤空串/非有限数')
has(card, 'unitPart = props.unit ? ` ${escapeHtml(props.unit)}` : \'\'', 'tooltip 单位为空时不拼多余空格')
has(card, 'v-if="unit"', '空单位不渲染空胶囊')
has(card, 'noChartText: { type: String, default: \'\' }', '支持 noChartText prop')
has(card, "{{ noChartText || '数据不足，无法绘制图表' }}", '无图表文案可定制且有默认')
has(card, 'role="list" aria-label="汇总数字"', '汇总数字有列表语义')
has(card, ':key="s.label"', '汇总项使用稳定 key')
has(card, 'role="listitem"', '汇总项有 listitem 语义')
has(card, '<button type="button" class="table-toggle" :aria-expanded="showTable" :aria-controls="tableId"', '表格折叠改原生按钮并带 aria 状态')
lacks(card, '<div class="table-toggle"', '不再是 div @click 折叠')
has(card, ':id="tableId"', '表格体有关联 id')
has(card, ':aria-label="`${title}数据列表`"', '数据表有可读名称')
has(card, 'scope="col"', '表头有 scope=col')
has(card, ':key="row.fullDate || row.date"', '表格行使用日期稳定 key')
has(card, '.table-toggle-icon', '折叠图标有独立类')
has(card, 'aria-hidden="true">{{ showTable ? \'▾\' : \'▸\' }}', '折叠图标装饰隐藏')
has(card, 'box-shadow: var(--shadow-sm)', '卡片阴影走令牌')
has(card, 'scroll-margin-top: 16px', '卡片滚动落点有留白')
has(card, '.table-toggle:focus-visible', '表格折叠按钮有焦点环')
has(card, 'min-height: 44px;', '表格折叠按钮 44px 触控高度')
lacks(card, 'font-size: 10px', '不再有 10px 过小文字')

console.log('\n【G】SummaryCard 语义与可读性')
has(summary, 'role="group" :aria-labelledby="titleId"', '汇总卡有 group/标题语义')
has(summary, '<h3 :id="titleId" class="sm-title">', '标题改用 h3 并带 id')
has(summary, 'aria-hidden="true"', '装饰点/条等有 aria-hidden')
has(summary, 'role="list" aria-label="取值分布"', '分布行有列表语义')
has(summary, 'role="listitem"', '分布行有 listitem 语义')
has(summary, ':aria-label="`${r.label}：${r.count} 次，占 ${r.percent}%`"', '分布行有完整可读标签')
has(summary, '{{ hint || `记了 ${days} 天（这类多为自由文字，不做取值分布）` }}', '保留既有精确提示文案')
has(summary, 'flex-wrap: wrap', '标题行允许换行')
has(summary, 'white-space: nowrap;', '天数不换行')
has(summary, 'font-size: 12px;', '百分比/提示字号提升到 12px')
has(summary, '@media (prefers-reduced-motion: reduce)', '汇总卡尊重减少动态')
has(summary, '.sm-bar-fill { transition: none; }', '减少动态时关闭条形过渡')

console.log('\n【H】ChartContainer 无障碍 / 错误恢复 / 按需加载')
has(chart, ':role="chartShown ? \'img\' : undefined"', '图表显示时根容器为 img 语义')
has(chart, ':aria-label="chartShown ? (ariaLabel || \'趋势图表\') : undefined"', 'ariaLabel 真正绑定到根容器')
has(chart, 'const chartShown = computed(() =>', '图表展示态有独立 computed 判定')
has(chart, 'const chartLoading = ref(false)', '动态 import 有防重入状态')
has(chart, 'if (chartRef.value || chartReady.value || chartLoading.value) return', '加载中/已就绪不重复加载')
has(chart, 'function retryLoad()', '错误态可原地重试')
has(chart, 'loadError.value = \'\'\n  ensureChart()', '重试先清错误再加载')
has(chart, 'class="chart-retry-btn"', '错误态有重试按钮')
has(chart, 'class="chart-error-text" role="alert"', '错误文案有 alert 语义')
has(chart, 'class="chart-fallback chart-fallback--loading" role="status" aria-live="polite"', '加载态有 status 语义')
lacks(chart, "dark ? '向下滚动加载图表' : '向下滚动加载图表'", '去掉重复三元占位文案')
has(chart, '滚动到此处加载图表', '占位文案中性清晰')
has(chart, ':aria-busy="visible && !chartReady && !loadError ? \'true\' : undefined"', '加载中根容器 aria-busy')
has(chart, '.chart-retry-btn:focus-visible', '重试按钮有焦点环')
has(chart, 'min-height: 44px;', '图表重试按钮 44px 触控高度')
has(chart, "import('echarts/core')", '保留 ECharts 动态 import')
has(chart, 'IntersectionObserver', '保留进入视口才加载')
check('不引入静态 echarts', !/^\s*import\s+.*from\s+['"]echarts[^'"]*['"]/m.test(chart))
check('不引入静态 vue-echarts', !/^\s*import\s+.*from\s+['"]vue-echarts['"]/m.test(chart))

console.log('\n【I】纯函数行为抽测（Red / Break 时旧文件缺函数会按预期红）')
// fmtOptional / fmt 依赖的 formatRecordNumber 从 @/utils/record-precision 导入（纯函数真源由精度套件守），
// 抽测这里给一个「最多 2 位、去尾零」的桩，验证拼接与回落行为不被空值/文本吞掉。
const PRECISION_STUB = `function formatRecordNumber(v){
  if (v == null || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return String(Math.round((n + Number.EPSILON) * 100) / 100);
}
function fmtOptional(v){
  const s = formatRecordNumber(v);
  return s == null ? '' : s;
}\n`;
const pfn = buildFns(
  panel,
  ['finiteNumber', 'contractionText', 'isRecordDateInPeriod'],
  PRECISION_STUB,
)
if (pfn && pfn.__error) console.log('  ⚠ panel helper 编译失败: ' + pfn.__error)
const inPeriod = (d, days, today) => !!(pfn && pfn.isRecordDateInPeriod && pfn.isRecordDateInPeriod(d, days, today))
check('行为：近 7 天含起始日 2026-12-17', inPeriod('2026-12-17', 7, '2026-12-23') === true)
check('行为：近 7 天不含起始日前一天 2026-12-16', inPeriod('2026-12-16', 7, '2026-12-23') === false)
check('行为：今天本身属于近 7 天', inPeriod('2026-12-23', 7, '2026-12-23') === true)
check('行为：未来日期 2026-12-24 不算近 7 天', inPeriod('2026-12-24', 7, '2026-12-23') === false)
check('行为：孕期全部（days=null）保留任意日期', inPeriod('2026-01-01', null, '2026-12-23') === true)
check('行为：非法日期空串不落入近 N 天', inPeriod('', 30, '2026-12-23') === false)
check('行为：contractionText 持续+次数', !!(pfn && pfn.contractionText && pfn.contractionText({ contraction_duration: 40, contraction_count: 3 }) === '40 秒（3 次）'))
check('行为：contractionText 只记次数', !!(pfn && pfn.contractionText && pfn.contractionText({ contraction_count: 2 }) === '2 次'))
check('行为：contractionText 0 值不被当空', !!(pfn && pfn.contractionText && pfn.contractionText({ contraction_duration: 0, contraction_count: 0 }) === '0 秒（0 次）'))
check('行为：contractionText 空对象返回 --', !!(pfn && pfn.contractionText && pfn.contractionText({}) === '--'))
check('行为：finiteNumber 接受 0 与数值字符串', !!(pfn && pfn.finiteNumber && pfn.finiteNumber(0) === 0 && pfn.finiteNumber(' 12.5 ') === 12.5))
check('行为：finiteNumber 拒绝空串/空白/Infinity/NaN', !!(pfn && pfn.finiteNumber && pfn.finiteNumber('') === null && pfn.finiteNumber('  ') === null && pfn.finiteNumber(Infinity) === null && pfn.finiteNumber('abc') === null))

const cfn = buildFns(card, ['isFiniteNumber', 'statsOf', 'fmt', 'escapeHtml'], PRECISION_STUB)
if (cfn && cfn.__error) console.log('  ⚠ card helper 编译失败: ' + cfn.__error)
const st1 = cfn && cfn.statsOf ? cfn.statsOf([1, null, '', NaN, '3']) : null
check('行为：statsOf 忽略 null/空串/NaN 并保留首末', !!st1 && st1.first === 1 && st1.last === 3 && st1.avg === 2 && st1.delta === 2)
check('行为：statsOf 全是空值返回 null', !!(cfn && cfn.statsOf && cfn.statsOf(['', '  ', null]) === null))
check('行为：statsOf 接受 0', !!(cfn && cfn.statsOf && cfn.statsOf([0, 2]) && cfn.statsOf([0, 2]).first === 0))
check('行为：fmt 消除浮点噪声', !!(cfn && cfn.fmt && cfn.fmt(62.300000000000004) === '62.3'))
check('行为：fmt 整数原样', !!(cfn && cfn.fmt && cfn.fmt(5) === '5'))
check('行为：fmt 非有限数返回 --', !!(cfn && cfn.fmt && cfn.fmt(NaN) === '--' && cfn.fmt(Infinity) === '--'))
const esc1 = cfn && cfn.escapeHtml ? cfn.escapeHtml('<img src=x onerror="1">') : ''
check('行为：escapeHtml 转义 HTML 标签与引号', esc1 === '&lt;img src=x onerror=&quot;1&quot;&gt;')
check('行为：escapeHtml 转义 & 与单引号', !!(cfn && cfn.escapeHtml && cfn.escapeHtml("A&B 'C'") === 'A&amp;B &#39;C&#39;'))
check('行为：escapeHtml 处理 null 为空串', !!(cfn && cfn.escapeHtml && cfn.escapeHtml(null) === ''))

console.log('\n【J】孕程表单（统计页顶部表单 + 日期切换 + 跳转下方图表）')
check('TodayFormCard 读取成功', todayForm.length > 0, TODAY_FORM)
check('today-form.ts 纯函数模块读取成功', todayUtil.length > 0, TODAY_UTIL)
has(panel, "import TodayFormCard from './TodayFormCard.vue'", 'StatsPanel 引入 TodayFormCard')
has(panel, 'class="today-form-wrap"', 'StatsPanel 有孕程表单容器')
has(panel, ':record="formRecord" :date="formDate" :today="todayKey" :min-date="formMinDate"', '表单传当前查看日期、今天与时段下界')
has(panel, ':linkable-types="linkableTypes"', '表单接收下方可跳转图表记录项')
has(panel, '@open-day="openDay" @change-date="changeFormDate" @focus-type="focusTodayType"', '表单复用 open-day 并新增日期切换/图表跳转事件')
check('孕程表单渲染在趋势曲线区域之前（上面表单、下面曲线）',
  panel.indexOf('class="today-form-wrap"') >= 0
  && panel.indexOf('class="today-form-wrap"') < panel.indexOf('class="charts-section"'))
has(panel, 'function applySessionDaily', '存在会话覆盖公共函数（表单/曲线同源）')
has(panel, 'const chartRecords = computed(() => records.value.map(applySessionDaily))', '曲线走 applySessionDaily')
has(panel, 'return raw ? applySessionDaily(raw) : null', '表单记录走同一个 applySessionDaily')
has(panel, 'const formRecord = computed', '存在 formRecord computed')
has(panel, 'const formMinDate = computed', '存在表单最早可选日期 computed（与时段下界对齐）')
has(panel, 'function changeFormDate(date: string)', '存在表单日期切换处理')
has(panel, "if (date > todayKey.value) return", '表单不允许切到未来日期')
has(panel, 'if (formMinDate.value && date < formMinDate.value) return', '表单不允许切到时段下界之前')
has(panel, 'const todayKey = ref', '保留今天日期键')
has(panel, 'const formDate = ref', '新增表单查看日期 ref')
has(panel, "formDate.value = todayKey.value", '未指定日期时默认显示今天')
has(panel, 'if (formMinDate.value && formDate.value < formMinDate.value) formDate.value = todayKey.value', '切时段时，仅查看日期超出新范围才回今天')
check('先展示全天概览，再选时段，最后绘图', panel.indexOf('class="today-form-wrap"') >= 0
  && panel.indexOf('class="today-form-wrap"') < panel.indexOf('class="stats-header"')
  && panel.indexOf('class="stats-header"') < panel.indexOf('class="charts-section"'))
check('从记录页进入时校验选中日，过早的日期扩大至孕期全部', view.includes('query.recordDate')
  && view.includes(':initial-date="initialDate"') && panel.includes('isValidDateStr(props.initialDate)')
  && panel.includes('props.initialDate <= todayKey.value') && panel.includes("props.initialDate < formMinDate.value) period.value = 'all'")
  && panel.includes('changeFormDate(props.initialDate)'))
check('导出在时段区按需展开，原有导出组件仍接通', view.includes('<template #export><StatsExportButton /></template>')
  && panel.includes('<slot name="export" />') && panel.includes('v-show="showExport"') && panel.includes('showExport = !showExport'))
check('图标概览默认展示，沿用当天明细分组，换日重置折叠状态', todayForm.includes('<DayIconGrid')
  && todayForm.includes('const detailsOpen = ref(false)') && todayForm.includes(':key="date" :sections="sections"')
  && todayForm.includes('detailsOpen = !detailsOpen') && !panel.includes('todayCollapsed'))
check('点击概览复用图表定位，无图表时可查看完整原文', todayForm.includes('@jump="focusRow" @detail="openDetail"')
  && dayGrid.includes('props.linkable.has(row.type)') && dayGrid.includes("emit('jump', row)") && dayGrid.includes("emit('detail', row.type)"))
check('概览提示优先，展开可达全部记录且提示文字保留', dayGrid.includes('Number(!!b.flag) - Number(!!a.flag)')
  && dayGrid.includes('showAll.value ? rows.value : rows.value.slice(0, limit)') && dayGrid.includes('row.flagText')
  && dayGrid.includes('@click="toggleRows"') && dayGrid.includes(':aria-expanded="showAll"'))
has(panel, 'const hasTrendCards = computed', '趋势曲线分区按是否有卡片显隐')
has(panel, 'const hasSummaryCards = computed', '分布汇总分区按是否有卡片显隐')
has(panel, '趋势曲线', '下方图表区有「趋势曲线」分区标题')
has(panel, '分布汇总', '文字/选项型卡有「分布汇总」分区标题')

// 43 类记录项 → 下方图表 data-metric 键：防漏配/错配，且每个键都能在模板里找到锚点
const recTypesBuilt = buildCjs(RECORD_TYPES)
const allRecordTypes = recTypesBuilt.allCategories.map((c) => c.type)
const iconKeys = new Set(Array.from(dayGrid.matchAll(/\b([a-z_0-9]+): [A-Z][a-zA-Z]+Outline\b/g), m => m[1]))
check('每种内置记录都有概览图标，自定义项有兜底', allRecordTypes.every(type => iconKeys.has(type))
  && dayGrid.includes('icons[row.type] || SparklesOutline'), allRecordTypes.filter(type => !iconKeys.has(type)).join(','))
const mapBlockMatch = panel.match(/const FORM_TYPE_METRIC: Record<string, string> = \{([\s\S]*?)\n\}/)
const mapEntries = mapBlockMatch
  ? [...mapBlockMatch[1].matchAll(/^\s*([a-z0-9_]+):\s*'([a-z0-9_]+)',?$/gm)].map((m) => [m[1], m[2]])
  : []
const mapObj = Object.fromEntries(mapEntries)
const anchorKeys = new Set([...panel.matchAll(/data-metric="([a-z0-9_]+)"/g)].map((m) => m[1]))
check('J-M1 表单→图表映射覆盖 43/43 记录项', allRecordTypes.length === 43
  && allRecordTypes.every((t) => !!mapObj[t]), allRecordTypes.filter((t) => !mapObj[t]).join(','))
check('J-M2 映射条目无重复 type / 无重复 key（每个指标只对应一张卡）',
  mapEntries.length === new Set(mapEntries.map((e) => e[0])).size
  && mapEntries.length === new Set(mapEntries.map((e) => e[1])).size,
  `entries=${mapEntries.length}`)
const missingAnchors = mapEntries.filter((e) => !anchorKeys.has(e[1])).map((e) => `${e[0]}->${e[1]}`)
check('J-M3 映射里的每个 data-metric 键都在模板有对应卡片锚点', mapEntries.length === 43 && missingAnchors.length === 0,
  missingAnchors.join(' | '))
check('J-M4 自定义数值型/文本型卡都有 custom-<id> 锚点',
  panel.includes(`:data-metric="'custom-' + cc.id"`) && panel.includes(`:data-metric="'custom-' + cs.id"`))
check('J-M5 所有内置 MetricCard/SummaryCard 都带 data-metric（除已带锚点的旧卡）',
  [...panel.matchAll(/<(MetricCard|SummaryCard)\b[^>]*>/gs)].every((m) => /data-metric=/.test(m[0])),
  [...panel.matchAll(/<(MetricCard|SummaryCard)\b[^>]*>/gs)].filter((m) => !/data-metric=/.test(m[0])).map((m) => m[0].slice(0, 50)).join(' | '))
has(panel, 'const linkableTypes = computed', 'linkableTypes 按下方实际存在的卡片计算')
has(panel, 'const ok = SUMMARY_KIND_SET.has(key) ? hasSummary(key) : hasData(key)', 'linkableTypes 正确区分曲线卡与汇总卡')
has(panel, 'function focusTodayType(type: string)', '表单行跳转函数存在')
has(panel, 'if (isCustom) key = `custom-${type}`', '自定义项跳转走 custom-<id>')
has(panel, 'focusMetric(key)', '表单行跳转复用 focusMetric')
has(panel, "const hasCssFlash = key === 'bp' || key === 'glucose' || key === 'fhr'", '新卡用 WAAPI 脉冲，不重复绑 30 份 card-flash')
has(panel, 'el.animate(', '跳转后非旧卡用 el.animate 轻脉冲')
check('SummaryCard 根节点可被 focusMetric 聚焦', summary.includes('tabindex="-1"'))

has(todayForm, '<h3 :id="titleId" class="today-title">{{ isToday ? \'今日孕程表\' : \'当日孕程表\' }}</h3>', '表单标题按今天/历史动态显示且是 h3')
has(todayForm, ':aria-labelledby="titleId"', '表单根有唯一可读标题关联')
has(todayForm, 'const titleId = `today-form-title-${uid}`', '表单标题 id 按实例唯一生成')
has(todayForm, '<dl class="today-list">', '表单行使用 dl 语义')
has(todayForm, '<dt class="today-label">', '记录项名称用 dt')
has(todayForm, '<dd class="today-val">', '记录项取值用 dd')
has(todayForm, "emit('open-day', props.date)", '表单入口复用 open-day 事件并打开当前查看日期')
has(todayForm, "emit('change-date', value)", '日期切换发 change-date 事件')
has(todayForm, "emit('focus-type', r.type)", '行内「查看」发 focus-type 事件')
has(todayForm, 'aria-label="前一天"', '前一天按钮有读屏名称')
has(todayForm, 'aria-label="后一天"', '后一天按钮有读屏名称')
has(todayForm, ':disabled="!canPrev"', '前一天按钮受时段下界约束')
has(todayForm, ':disabled="!canNext"', '后一天按钮到今天就禁用')
has(todayForm, 'type="date"', '日期选择用原生 date 控件（手机可弹系统日期选择）')
has(todayForm, ':max="today"', '日期控件上限今天')
has(todayForm, ':min="minDate || undefined"', '日期控件下限与时段下界对齐')
has(todayForm, '@change="onDatePick"', '日期控件选择后切换表单日期')
has(todayForm, '回到今天', '非今天时有一键回到今天')
has(todayForm, '点「查看」可跳到下方对应图表', '有可跳转行时提示可跳到下方图表')
has(todayForm, 'v-if="isLinkable(r.type)"', '只有下方真有卡片时才显示「查看 ↓」')
has(todayForm, '@click.stop="focusRow(r)"', '行内「查看」不重复冒泡触发')
has(todayForm, 'aria-label="`查看${r.label}下方图表`"', '行内「查看」有读屏名称')
has(todayForm, '今天还没有记录', '无当天记录时给明确空态')
const dynamicEmptyText = todayForm.includes('`${shortDate.value} 还没有记录`')
check('历史日期空态按具体日期提示', dynamicEmptyText)
has(todayForm, '去记录今天', '空态有去记录今天的入口')
has(todayForm, '去记录这一天', '历史日期空态有去记录这一天的入口')
has(todayForm, '编辑这天', '历史日期有编辑这天入口')
has(todayForm, '参考区间提示仅作记录参考，不替代医生判断。', '有越界提示时给非诊断声明')
has(todayForm, 'buildTodayFormSections', '组件复用纯函数 buildTodayFormSections')
has(todayForm, 'isRecordTypeVisible', '组件尊重记录项隐藏偏好')
has(todayForm, 'box-shadow: var(--shadow-sm)', '表单卡阴影走令牌')
has(todayForm, 'min-height: 44px;', '按钮有 44px 触控高度')
has(todayForm, ':focus-visible', '按钮有焦点环')
has(todayForm, '.today-date-field:focus-within', '日期选择器有焦点环')
has(todayForm, '@media (prefers-reduced-motion: reduce)', '尊重减少动态效果')
has(todayForm, '@media (max-width: 900px)', '窄屏表单收成单列')
lacks(todayForm, 'color: white', '不硬写 white')
lacks(todayForm, '胎心异常', '越界提示不使用诊断化「胎心异常」')

// 2026-12-30：手机端视觉与查看体验深化（头部概览、分组快捷定位、行内排版与触控）
has(todayForm, 'class="today-title-icon"', '头部有装饰性图标（aria-hidden）')
has(todayForm, 'class="today-count-pill"', '头部显示已记录项数胶囊')
has(todayForm, 'class="today-flag-pill"', '有参考提示时头部显示提示项数胶囊')
has(todayForm, '{{ flagCount }} 项参考提示', '头部提示胶囊按越界项数展示')
has(todayForm, 'const flagCount = computed', 'flagCount 统一统计高/低提示行数')
has(todayForm, 'class="today-sr-only" aria-live="polite"', '日期/项数变化有读屏播报')
has(todayForm, '.today-sr-only {', '有读屏专用样式，不占视觉布局')
has(todayForm, 'class="today-cal-icon"', '日期选择器有日历图标，强化可点击暗示')
has(todayForm, 'v-if="isToday" class="today-today-badge"', '查看今天时日期旁标「今天」')
has(todayForm, '.today-today-badge {', '今天徽标有独立样式')
has(todayForm, '@media (max-width: 360px)', '超窄屏有专门降级断点')
has(todayForm, 'class="today-quick-nav" aria-label="快速定位分组"', '多分组时有快捷定位条')
has(todayForm, 'v-if="sections.length > 1" class="today-quick-nav"', '仅一个分组时不显示快捷定位条')
has(todayForm, 'class="today-quick-chip"', '分组快捷定位是独立胶囊按钮')
has(todayForm, ':aria-label="`跳到${sec.label}，${sec.rows.length} 项`"', '快捷定位按钮有读屏名称与项数')
has(todayForm, '@click="scrollToSection(sec.key)"', '点快捷定位滚动到对应分组')
has(todayForm, 'function scrollToSection(key: string)', '存在分组滚动函数')
has(todayForm, 'const el = document.getElementById(`today-sec-${uid}-${key}`)', '滚动目标用实例唯一分组 id')
has(todayForm, "behavior: prefersReducedMotion() ? 'auto' : 'smooth'", '滚动动画尊重减少动态效果')
has(todayForm, "window.matchMedia('(prefers-reduced-motion: reduce)').matches", '通过 matchMedia 判断减少动态效果')
has(todayForm, 'overflow-x: auto;', '快捷定位条横向可滑，不挤爆窄屏')
has(todayForm, 'scrollbar-width: none;', '快捷定位条隐藏滚动条保持干净')
has(todayForm, 'class="today-section-title"\n            tabindex="-1"', '分组标题可程序化聚焦，点快捷条后读屏有落点')
has(todayForm, 'scroll-margin-top: 12px;', '分组标题滚动定位留出呼吸间距')
has(todayForm, 'sectionHasFlag(sec)', '分组头按是否含提示行给视觉强调')
has(todayForm, 'class="today-val-main"', '值/提示/查看同处流式行，按钮不再独占一列挤压长内容')
has(todayForm, '.today-val {\n  display: flex;\n  flex-direction: column;', '行值区改为纵向流式容器，值/查看随内容换行')
has(todayForm, 'margin-left: auto;', '「查看」短值时靠右、长值时随内容换到下一行靠右')
has(todayForm, '.today-jump {\n  position: relative;', '查看按钮保留独立定位以扩大热区')
has(todayForm, 'inset: -7px -5px;', '查看胶囊视觉紧凑但触控热区约 44px')
has(todayForm, '<dd v-if="r.note" class="today-note">{{ r.note }}</dd>', '备注独立成 dd 作为值下方的描述项')
has(todayForm, '.today-note {\n  display: block;\n  grid-column: 2;\n  grid-row: 2;', '备注排在值下方（桌面对齐值列，不挤占值区）')
has(todayForm, '.today-value {\n  min-width: 0;', '值本体允许在弹性行内收缩到容器宽度')
has(todayForm, 'overflow-wrap: anywhere;\n  white-space: pre-wrap;\n}', '长值保留换行并允许任意位置断行，不折叠截断')
has(todayForm, 'align-content: start;', '行内网格顶对齐，双列行被邻行拉高时值和备注不分离')
has(todayForm, 'grid-template-columns: 84px minmax(0, 1fr);\n    column-gap: 8px;', '手机端列间距独立设置，不给备注额外竖直空隙')
has(todayForm, '.today-note { grid-column: 1 / -1; padding-left: 9px; }', '手机端备注跨满整行且不压到多行标签')
has(todayForm, '.today-row { grid-template-columns: 78px minmax(0, 1fr); column-gap: 6px; }', '超窄屏标签列与列间距同步收窄')
lacks(todayForm, 'line-clamp', '表单值/备注不使用行数折叠')
lacks(todayForm, 'margin-left: calc(', '手机端备注不再用负外边距伸入标签列，避免多行标签重叠')
has(todayForm, '.today-row--link:active', '可跳转行有按压反馈（移动端触摸可见）')
has(todayForm, 'min-height: 44px;', '手机端行与控件满足 44px 触控基线')
has(todayForm, '.today-quick-nav::-webkit-scrollbar { display: none; }', 'WebKit 下隐藏快捷条滚动条')
has(todayForm, 'class="today-empty-icon" aria-hidden="true">\n        <svg', '空态改用矢量图标而非平台 emoji')
lacks(todayForm, '📝', '空态不依赖 emoji 渲染')
lacks(todayForm, '🗂️', '空态不依赖 emoji 渲染（有记录但被隐藏）')
has(todayForm, 'var(--bg-tint-pink, #fff5fa)', '头部渐变使用主题 tint 令牌，深色模式同步生效')
has(todayForm, 'var(--warning-ink, #7d4f0d)', '提示胶囊文字走语义令牌')
has(todayForm, '.today-section {\n  padding: 10px 12px 4px;', '每个分组有独立浅底卡片，便于手机扫读')

has(todayUtil, 'recordTypeGroups', '表单分组复用 recordTypeGroups 唯一真源')
has(todayUtil, 'noteForType', '备注只取 noteForType(record, type)')
has(todayUtil, 'judgeValue', '参考区间复用 judgeValue')
has(todayUtil, 'REF_RANGES', '参考区间复用 REF_RANGES')
has(todayUtil, 'formatRecordNumberWithPrecision', '数值跟随小数位偏好')
has(todayUtil, 'formatWeightDisplay', '体重跟随单位偏好')
has(todayUtil, 'custom_records', '自定义记录读取 custom_records（不截断，0 值保留）')
has(todayUtil, 't.unit', '自定义数值项按小数位偏好 + 单位展示')
has(todayUtil, '自定义记录', '自定义记录有独立分区')
lacks(todayUtil, 'r.note', '不回退共享 note 列，避免跨记录项串台')

let utilMod = null
let utilErr = ''
try {
  utilMod = buildCjs(TODAY_UTIL)
} catch (e) {
  utilErr = e && e.message ? e.message : String(e)
}
check('J 行为：today-form.ts 能用 esbuild 打包为 CJS 在 node 执行', !!utilMod && typeof utilMod.buildTodayFormSections === 'function', utilErr || '缺少 buildTodayFormSections')
if (utilMod && typeof utilMod.buildTodayFormSections === 'function') {
  const build = utilMod.buildTodayFormSections
  const sample = {
    weight: 60.5,
    blood_pressure_systolic: 145,
    blood_pressure_diastolic: 85,
    fetal_heart_rate: 105,
    blood_glucose_fasting: 5.2,
    blood_glucose_1h: 7.9,
    contraction_duration: 40,
    contraction_count: 0,
    contraction_pain: '中度',
    symptoms: JSON.stringify(['恶心', '头痛']),
    diet_note: JSON.stringify([{ type: '早餐', content: '牛奶' }]),
    stool_record: JSON.stringify({ count: 1, consistency: '软', color: '黄色' }),
    custom_records: JSON.stringify({ cr_1: 0, cr_2: '胎教故事' }),
    record_notes: { symptoms: '饭后明显', skin: '仅皮肤自己的备注' },
  }
  const customTypes = [
    { id: 'cr_1', name: '自测评分', kind: 'number', unit: '分', color: '#123456' },
    { id: 'cr_2', name: '胎教故事', kind: 'text', color: '#654321' },
  ]
  const secs = build(sample, { precision: 2, weightUnit: 'kg', waterUnit: 'ml', tempUnit: 'c', customTypes })
  const allRows = secs.reduce((arr, s) => arr.concat(s.rows), [])
  const row = (type) => allRows.find((r) => r.type === type)
  check('J1 空记录/非对象返回空数组', build(null).length === 0 && build({}).length === 0 && build({ unknownField: 1 }).length === 0)
  check('J2 分组与顺序沿用 recordTypeGroups + 自定义分区',
    secs.map((s) => s.label).join('|') === '基础体征|化验指标|日常记录|自定义记录', secs.map((s) => s.label).join('|'))
  check('J3 体重按小数位偏好展示', row('weight') && row('weight').value === '60.5 kg', row('weight') && row('weight').value)
  check('J4 体重按斤换算 + 0 位小数', (() => {
    const s = build({ weight: 60.5 }, { precision: 0, weightUnit: 'jin' })
    return s.length === 1 && s[0].rows[0].value === '121 斤'
  })())
  check('J5 血压拼接 + 指明偏高的是收缩压', row('blood_pressure') && row('blood_pressure').value === '145/85 mmHg'
    && row('blood_pressure').flag === 'high' && row('blood_pressure').flagText === '收缩压偏高',
    JSON.stringify(row('blood_pressure')))
  check('J5b 血压收缩高/舒张低同时标出（高危项优先红，正常不贴标）', (() => {
    const mixed = build({ blood_pressure_systolic: 145, blood_pressure_diastolic: 55 }, { precision: 2 })
    const m = mixed[0] && mixed[0].rows[0]
    const ok = build({ blood_pressure_systolic: 120, blood_pressure_diastolic: 80 }, { precision: 2 })
    const n = ok[0] && ok[0].rows[0]
    return m && m.flag === 'high' && m.flagText === '收缩压偏高、舒张压偏低'
      && n && !n.flag && !n.flagText
  })())
  check('J6 血糖多值拼接 + 指明哪一项偏高', row('blood_glucose')
    && row('blood_glucose').value === '空腹 5.2 · 餐后1h 7.9 mmol/L'
    && row('blood_glucose').flag === 'high' && row('blood_glucose').flagText === '餐后1h偏高',
    JSON.stringify(row('blood_glucose')))
  check('J7 胎心偏低用「偏慢」而非诊断词', row('fetal_heart_rate')
    && row('fetal_heart_rate').flag === 'low' && row('fetal_heart_rate').flagText === '偏慢')
  check('J8 症状 JSON 展开 + 只带自己的备注', row('symptoms')
    && row('symptoms').value === '恶心、头痛' && row('symptoms').note === '饭后明显')
  check('J9 其它记录项的备注不会串到症状上',
    row('skin') && row('skin').note === '仅皮肤自己的备注' && !row('symptoms').note.includes('皮肤'))
  check('J10 宫缩只记次数 0 也保留 + 历史「中度」归一为「明显」', row('contraction')
    && row('contraction').value.includes('共 0 次') && row('contraction').value.includes('疼痛 明显'),
    row('contraction') && row('contraction').value)
  check('J11 饮食 JSON 展开为餐次：内容', row('diet') && row('diet').value === '早餐：牛奶')
  check('J11b 多餐饮食每条单独换行，手机端按行扫读不挤成一段', (() => {
    const s = build({
      diet_note: JSON.stringify([
        { type: '早餐', content: '牛奶' },
        { type: '午餐', content: '杂粮饭' },
        { type: '晚餐', content: '清蒸鱼' },
      ]),
    }, { precision: 2 })
    const d = s[0] && s[0].rows.find((r) => r.type === 'diet')
    return d && d.value === '早餐：牛奶\n午餐：杂粮饭\n晚餐：清蒸鱼'
  })())
  check('J11c 多种用药每条单独换行（名称/剂量/频次保留）', (() => {
    const s = build({
      medication: JSON.stringify([
        { name: '钙片', dosage: '600mg', frequency: '每日一次' },
        { name: '铁剂', dosage: '10ml', frequency: '饭后服用' },
      ]),
    }, { precision: 2 })
    const m = s[0] && s[0].rows.find((r) => r.type === 'medication')
    return m && m.value === '钙片 600mg 每日一次\n铁剂 10ml 饭后服用'
  })())
  check('J12 便便 JSON 展开次数/性状/颜色', row('stool') && row('stool').value === '1 次 · 软 · 黄色')
  check('J13 自定义数值 0 保留并带单位、文本原样', row('cr_1') && row('cr_1').value === '0 分'
    && row('cr_2') && row('cr_2').value === '胎教故事')
  check('J14 隐藏记录项不进入表单', (() => {
    const s = build(sample, {
      precision: 2, customTypes,
      isVisible: (t) => t !== 'weight' && !t.startsWith('cr_'),
    })
    const rows = s.reduce((arr, x) => arr.concat(x.rows), [])
    return !rows.some((r) => r.type === 'weight' || r.type.startsWith('cr_'))
  })())
  check('J15 坏 JSON 容错：不抛错且脏值原样兜底不吞数据', (() => {
    const s = build({ symptoms: '{bad', stool_record: 'not-json', diet_note: '[oops' }, { precision: 2 })
    return Array.isArray(s)
      && s.every((x) => Array.isArray(x.rows) && x.rows.every((r) => typeof r.value === 'string' && typeof r.note === 'string'))
  })())
  check('J15b 空 JSON 数组/对象不凭空占一行', (() => {
    const s = build({ symptoms: '[]', medication: '[]', supplement_record: '[]', diet_note: '[]', stool_record: '{}' }, { precision: 2 })
    return s.length === 0
  })())
  check('J16 只记备注的记录项也显示为「已记录」',
    (() => {
      const s = build({ record_notes: { weight: '晨起空腹' } }, { precision: 2 })
      return s.length === 1 && s[0].rows[0].value === '已记录' && s[0].rows[0].note === '晨起空腹'
    })())
  check('J16b 长内容（多行文本 + 长 URL）与 500 字长备注完整保留、不截断', (() => {
    const longNote = ('很长备注'.repeat(30) + '\n第二段：' + 'a'.repeat(80)).slice(0, 500)
    const longValue = '第一行：' + '内容'.repeat(20) + '\n第二行：https://example.com/' + 'x'.repeat(60)
    const s = build({
      plan_text: longValue,
      record_notes: { plan: longNote, skin: '短备注' },
      custom_records: JSON.stringify({ cr_long: longValue }),
    }, {
      precision: 2,
      customTypes: [{ id: 'cr_long', name: '长文本项', kind: 'text' }],
    })
    const all = s.reduce((arr, sec) => arr.concat(sec.rows), [])
    const plan = all.find((r) => r.type === 'plan')
    const skin = all.find((r) => r.type === 'skin')
    const cr = all.find((r) => r.type === 'cr_long')
    return !!(plan && plan.value === longValue && plan.note === longNote
      && skin && skin.note === '短备注' && cr && cr.value === longValue)
  })())
  check('J17 countTodayFormRows 统计所有分组行数',
    utilMod.countTodayFormRows(secs) === allRows.length && utilMod.countTodayFormRows([]) === 0)
} else {
  check('J1-J17 today-form 行为断言可执行', false, utilErr || '缺少 buildTodayFormSections')
}

console.log('\n============================================================')
console.log(`统计页组件族核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('\n失败明细：')
  failures.forEach((f) => console.log('  - ' + f))
}
console.log('============================================================')
process.exit(fail ? 1 : 0)