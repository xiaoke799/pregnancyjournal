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
const chart = read(CHART)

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

function buildFns(src, names) {
  const chunks = []
  for (const name of names) {
    const raw = extractFunction(src, name)
    if (!raw) return null
    chunks.push(stripTs(raw))
  }
  try {
    // eslint-disable-next-line no-new-func
    return new Function(`${chunks.join('\n')}; return { ${names.join(', ')} }`)()
  } catch (e) {
    return { __error: String(e && e.message ? e.message : e) }
  }
}

console.log('\n【A】StatsView.vue 页面级语义')
check('StatsView 读取成功', view.length > 0, VIEW)
has(view, '<h1 class="sr-only">数据统计</h1>', '独立统计页有页面级 h1（sr-only）')
has(view, '<RecordSectionTabs />', '独立统计页顶部挂载手机端「记录 / 统计」切换条')
has(view, 'class="stats-body"', '顶部切换条通栏贴边，统计内容收进 .stats-body 内边距')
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
const pfn = buildFns(panel, ['finiteNumber', 'contractionText', 'isRecordDateInPeriod'])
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

const cfn = buildFns(card, ['isFiniteNumber', 'statsOf', 'fmt', 'escapeHtml'])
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

console.log('\n============================================================')
console.log(`统计页组件族核查：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('\n失败明细：')
  failures.forEach((f) => console.log('  - ' + f))
}
console.log('============================================================')
process.exit(fail ? 1 : 0)