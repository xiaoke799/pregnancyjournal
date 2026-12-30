# 统计页组件族（StatsView / StatsPanel / MetricCard / SummaryCard / ChartContainer）打磨记录（P3-113）

> 范围：`frontend/src/views/StatsView.vue`、`frontend/src/views/StatsView/StatsPanel.vue`、`MetricCard.vue`、`SummaryCard.vue`、`frontend/src/components/common/ChartContainer.vue` 的数据加载、状态机、统计口径、无障碍、触控与样式。
> 新套件：`tools/verify/verify_stats_view.js`（196 条：源码静态断言 + `isRecordDateInPeriod` / `finiteNumber` / `contractionText` / `statsOf` / `fmt` / `escapeHtml` 行为抽测，支持 `PJ_STATS_*` 指反例副本）。
> 非目标：不改后端（已有 `paging.js maxSize=200` 与 `daily-record` 的 `total` 响应）、不改 `pregnancyjournal-apk`、不碰并行会话在途文件（含 `tools/verify/rules.js` / `run_all_suites.js` / `CHANGELOG.md`）。

## 一、改了什么（43 点）

### A. StatsPanel 数据加载 / 状态机 / 统计口径（1~15）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 1 | `dailyRecordApi.list(pid, { page_size: 1000 })` 被后端 `paging.js` 静默夹到 200，且忽略 `data.total`：孕期记录超过 200 天时最早记录被截掉，「孕期全部」缺数据、`weightExtraStats` 首条基线也错 | 新增 `STATS_PAGE_SIZE = 200` / `MAX_RECORD_PAGES = 20` 与 `fetchAllRecords(pid)`：按 `page` 循环请求，读到 `list.length < 200` 或 `rows.length >= total`；读取 `total`，最终 `rows.length < total` 或无 `total` 且触达页数上限时显式抛错，绝不把不完整数据当全部；结果按 `record_date` 升序 | suite B（分页 7 条） |
| 2 | 切档案 / 列表与 session 并发返回无序，旧请求晚回会覆盖新档案数据 | `requestSeq` 自增，`loadData` 在每个 `await` 后核对 `seq !== requestSeq` 即丢弃过期结果；`finally` 仅当前 seq 复位 loading | suite B（请求序号 4 条 + `requestSeq++`） |
| 3 | 挂载时 `ensurePregnancyId` 写回 `currentPregnancy` 触发 watcher，`loadData` 对同一 pid 发两遍；当前档案被清空时 watcher 不清理旧图表 | `runningPid` 去重，watcher 在 `loading && (runningPid === id 或 runningPid 为空)` 时直接返回；watcher 处理空 id：increment seq、清数据、清 alert、按 store 状态给 `profileMissing` 或 `loadError` | suite B（watch 去重/空 id 3 条） |
| 4 | 切档案不清 `allRecords` / `sessionDaily`；失败时旧图表区仍按 `records.length > 0` 渲染；无档案时 `if (!pid) return` 让页面显示「暂无数据」 | 新增 `clearStatsData()`；切换 pid / 失败 / 无 pid 时清空记录与 session、重置 `loadedPid`；模板图表区加 `!loadError` 守卫；无 pid 时区分 `profileMissing`（真没档案）与 `pregnancyStore.loadError`（加载失败并给可重试错误） | suite B（清理/错误 8 条） |
| 5 | 空态只有「该时段暂无记录」/「暂无数据」，无档案用户不知道去哪设置，独立页真无记录用户不知道去哪记 | 新增 `emptyText` 三态文案；`profileMissing` 给 `router-link to="/settings"`「去设置孕周」，独立页 `size === 'page' && allRecords.length === 0` 给 `to="/record"`「去记录今天」；`periodLabel` 无档案时显示「还没有孕期档案」 | suite B（空态/入口 5 条） |
| 6 | 近 N 天只比较 `record_date >= start`，没有今天上界，未来日期误填/脏数据会混进近 7/30/90 天 | 抽出纯函数 `isRecordDateInPeriod(recordDate, days, today)`：含今天往前数 N 天且 `d <= today`；`records` 用 `dayjs().format('YYYY-MM-DD')` 作 today；非法日期串不算近 N 天、`days=null` 全保留 | suite C/I（源码 3 条 + 行为 6 条） |
| 7 | `chartRecords` 会话覆盖只在会话字段非空时赋值，会话缺时长/间隔时保留 daily_record 旧值，违背注释「三项同源」 | 会话存在时显式赋值：`fetal_movement_duration`、`contraction_duration`、`contraction_interval` 缺省写 `null`，避免次数来自本次会话、时长来自旧值 | suite C（3 条） |
| 8 | 时段摘要固定 `MM/DD`，跨年记录 `12/20 ~ 01/05` 看起来像倒序 | `periodLabel` 按首末年份集合决定格式：跨年用 `YYYY/MM/DD`，同年保持 `MM/DD` | suite C |
| 9 | `weightExtraStats` 只判 `weight != null && !== ''`，空串/NaN/Infinity 会被 `Number` 参与基线；卡片未说明「孕期增重」不是孕前体重 | 体重统一走 `finiteNumber(row.weight)` 过滤；体重卡新增 `hint`「孕期增重按孕期第一条体重记录起算，不受所选时段影响」 | suite C（2 条） |
| 10 | 自定义文本型统计用 `raw.length > 12 ? raw.slice(0,12)+'…' : raw` 当 key，前 12 字相同的不同长文本被错误合并 | key 改完整 `raw`；超长标签由 SummaryCard `.sm-label` 省略号 + `title` 展示全文 | suite C |
| 11 | 运动卡 `hasData('exercise')` 对只填类型/强度的记录为 true，但曲线全 null → 显示笼统的「数据不足，无法绘制图表」 | 运动卡新增 `hint` 与 `no-chart-text`，明确曲线按运动时长绘制、只填类型/强度的记录看下方数据列表（保留既有 `filter` 前缀与字段约定） | suite C |
| 12 | 宫缩卡 `hasData` 对只有 `contraction_count` 为 true，但表格按 `mainField='contraction_duration'` 过滤会把 count-only 行丢掉，形成空图 + 0 行 | 新增 `contractionText(r)` 与表格 `filter`（duration 或 count 任一有效）；数值列显示「40 秒（3 次）」/「2 次」；`no-chart-text` 说明只记次数时无趋势线 | suite C/I（源码 4 条 + 行为 4 条） |
| 13 | `chartValues` / `num` / 越界 / `customCharts` / 三围过滤使用 `isNaN(Number(v))`，空白串、Infinity 被误当有效值（`Number('')=0`） | 抽出 `finiteNumber(v)`（null/空白/NaN/Infinity → null，保留 0 与数值字符串），统一用于 `chartValues`、`num`、`countAlertDays`、`alertRows`、`customCharts`、`girthText`、`contractionText` | suite C/I（源码 4 条 + 行为 2 条） |
| 14 | `TableCol` 只有 `MM-DD`，跨年时卡片头起止无法分辨年份 | `TableCol` 增 `fullDate?: string`（来自 `r.record_date`）；表格仍显示紧凑 `MM-DD`，卡片头用 `fullDate` 展示完整日期 | suite C + F |
| 15 | 胎心提醒胶囊写「胎心异常 N 天」，偏诊断化，与血压/血糖的「越界」口径不一致 | 改「胎心越界 N 天」，不改变 `REF_RANGES.fetalHeartRate` 判读逻辑 | suite D + 行为 I |

### B. StatsPanel 提醒 / 无障碍 / 样式与触控（16~23）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 16 | 越界明细固定 `slice(0, 8)`，底部只写「另有 N 条未展开」没有入口；切时段不收起明细/展开态 | 新增 `showAllAlerts`，`visibleAlertRows` 在展开时返回全部；新增 `.alert-rest-toggle` 按钮；`switchPeriod` 与 `clearStatsData` 重置 `showAlertList` / `showAllAlerts` | suite D（5 条） |
| 17 | 提醒明细行按钮没有描述性名称；「看是哪几天」无 `aria-expanded`/`aria-controls`；明细区无 id | 新增 `alertRowLabel(o)`（日期/指标/数值/单位/偏高偏低/查看当天记录）绑定 `aria-label`；「看是哪几天」补 `aria-expanded` + `aria-controls="stats-alert-list"`；明细容器加 `id`；展开全部按钮补 `aria-expanded` | suite D（5 条） |
| 18 | 面板根无 region 语义；标题 id 与面板无关联；时段 tabs 缺 `type="button"` / `aria-pressed` / 组名 | 根加 `role="region" :aria-labelledby="panelTitleId"`，标题绑定 `:id`；tabs 包 `role="group" aria-label="统计时段"`，按钮补 `type="button"` 与 `:aria-pressed="period === p.value"` | suite D（5 条） |
| 19 | 加载态无 `role=status` / `aria-live`，spinner 未隐藏；失败态/全隐藏态用 `n-button size="tiny"` 触控与焦点不达标且依赖 naive-ui | 加载区 `role="status" aria-live="polite"`、spinner `aria-hidden`；错误区 `role="alert"`、重试改原生 `<button type="button" class="stats-retry-btn" :disabled="loading" @click="loadData">重试</button>`（保留既有断言子串）；全隐藏态改 `.stats-all-hidden-btn` 原生按钮；移除 `NButton` 与 `naive-ui` import | suite D（8 条） |
| 20 | 空态 emoji 未隐藏、无引导入口；空态只有文字 | emoji 加 `aria-hidden="true"`；新增 `.empty-link`（44px 主按钮样式）与 `/settings`、`/record` 两个按状态显示的入口 | suite D（3 条） |
| 21 | `focusMetric` 固定 smooth 滚动、不尊重 `prefers-reduced-motion`、不移动焦点 | 检测 `matchMedia('(prefers-reduced-motion: reduce)')` 选择 `auto`/`smooth`；滚动后 `el.focus?.({ preventScroll: true })`；MetricCard 根 `tabindex="-1"` 承接焦点；卡片加 `scroll-margin-top: 16px` | suite D（3 条） |
| 22 | 时段 active 硬写粉色渐变 + `color: white`，深色主题不可控；全部交互控件缺 focus-visible，tabs/胶囊/明细/重试触控高度偏小 | active 改 `var(--primary-color)` + `var(--text-inverse)`；时段/管理/重试/全隐藏/空态链接/提醒胶囊/看明细/明细行/展开全部均加 focus-visible 与 `min-height: 44px`（含 mobile 保持 44px）；头部阴影改 `var(--shadow-sm)` | suite E（12 条） |
| 23 | 提醒说明/明细/提示文字 11px 偏小；`cardFlash` 与 spinner 动画不尊重减少动效 | 说明/明细/按钮字号提升到 12px，正文辅助色改 `--text-secondary`；新增 `@media (prefers-reduced-motion: reduce)`：关过渡、card-flash 改静态 error 描边、spinner 停转 | suite E（4 条） |

### C. MetricCard 数据口径 / 安全 / 无障碍（24~35）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 24 | `validCount` 按序列点数求和，血压一天收缩+舒张算 2，导致单日记录不显示「只有 1 次记录」提示 | 改 `validDayCount` 按 `fullDates || dates` 去重；提示文案改「只有 1 天记录，画出的是单点，还看不出走势」 | suite F（3 条） |
| 25 | `showZoom = props.dates.length > 40` 按坐标轴天数，稀疏指标只有 2 点也可能出现缩放条 | 改 `seriesList.value.some((s) => s.v.filter((v) => isFiniteNumber(v)).length > 40)` | suite F（2 条） |
| 26 | 圆点显示按 `props.dates.length > 20`，长时段稀疏指标只有 2~3 点却隐藏 symbol，图上几乎看不到点 | 改为按该序列 `data.filter((v) => isFiniteNumber(v)).length > 20 ? 'none' : 'circle'` | suite F |
| 27 | ECharts tooltip 用 HTML 字符串直接拼 `full` / `seriesName` / `unit` / `highText` / `lowText`，自定义记录名称与单位来自用户输入 → HTML 注入/破版 | 新增 `escapeHtml`（转义 `& < > " '`），tooltip 的日期、序列名、单位、偏高/偏低文案全部转义；`p.marker` 保留 ECharts HTML | suite F/I（源码 5 条 + 行为 3 条） |
| 28 | 自定义数值型记录无单位时仍渲染空 `<span class="card-unit">`；tooltip 无单位仍拼多余空格 | 单位标签加 `v-if="unit"`；tooltip 用 `unitPart = props.unit ? \` ${escapeHtml(props.unit)}\` : ''` | suite F（2 条） |
| 29 | ChartContainer 声明 `ariaLabel` 但从未使用；MetricCard 给 ChartContainer 默认 260px 高度，覆盖 `.echart { height: 100% }`（移动端 180px 溢出/压住表格） | MetricCard 计算 `chartAriaLabel`（标题+起止条数+汇总数字）传入；`<ChartContainer height="100%" :aria-label="chartAriaLabel">`；ChartContainer 显示态根容器绑定 `role="img"` 与 `aria-label` | suite F + H |
| 30 | 卡片头元信息用表格 `MM-DD` 日期，跨年无法辨认起止年份 | `metaText` 用 `row.fullDate || row.date` 展示完整起止日期 | suite F（2 条） |
| 31 | 数据表折叠是 `<div class="table-toggle" @click>`：不可键盘操作、无 aria 状态/关联；表头无 scope；表格无名称；图标未隐藏 | 改 `<button type="button" class="table-toggle" :aria-expanded="showTable" :aria-controls="tableId">`；表体 `:id="tableId"`；表格 `:aria-label="`${title}数据列表`"`；th 加 `scope="col"`；图标 `aria-hidden`；`.table-toggle` 44px + focus-visible | suite F（10 条） |
| 32 | `summaryItems` 与 `tableData` 用 index 当 key；汇总条无列表语义 | 汇总 key 改 `s.label`、表格行 key 改 `row.fullDate || row.date`；汇总条 `role="list"` + label，item `role="listitem"` | suite F（4 条） |
| 33 | `statsOf` / `outlierDays` / `buildMarkPoint` 只判 `!= null`，空串会被 `Number('')=0` 误判 | 统一 `isFiniteNumber` 过滤空串/纯空白/NaN/Infinity；用于 `statsOf`、`outlierDays`、`seriesList` 判定、`buildMarkPoint`、`chartOption` 空序列/数值范围判断、`fmt` | suite F/I（源码 4 条 + 行为 7 条） |
| 34 | 运动/宫缩无曲线时只能显示默认「数据不足，无法绘制图表」，无法说明口径差异 | 新增 `noChartText` prop（默认空 → 模板兜底「数据不足，无法绘制图表」）；StatsPanel 传具体说明 | suite F + C |
| 35 | 卡片根无分组语义/不可接焦点；meta/hint/ref/note/sum-label/col-note 10~11px 偏小；阴影硬编码 | 根加 `role="group" :aria-labelledby="titleId" tabindex="-1"`；样式提升到 12px、阴影 `var(--shadow-sm)`、focus-visible、scroll-margin、mobile 不再 10px | suite F（5 条） |

### D. SummaryCard 语义与可读性（36~39）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 36 | 标题是 `<span class="sm-title">` 非 heading，卡片无分组名 | 改 `<h3 :id="titleId" class="sm-title">`，卡片根 `role="group" :aria-labelledby="titleId"`，CSS 重置 margin | suite G（2 条） |
| 37 | 分布行无列表语义、读屏只念散乱文字；装饰点/条/百分比/次数未隐藏；行标签不完整 | `.sm-rows` `role="list"`，`.sm-row` `role="listitem"` + `aria-label`（标签/次数/占比）；dot、bar、pct、count 设 `aria-hidden` | suite G（4 条） |
| 38 | 百分比 11px 且用低对比 `--text-hint`；标题行不换行/天数可换行 | 百分比与提示改 12px + `--text-secondary`；`.sm-head` 允许换行，`.sm-days` nowrap | suite G（3 条） |
| 39 | 条形宽度 0.6s 过渡不尊重减少动效；既有精确 hint 文案需保持 | 新增 reduced-motion 关闭 `.sm-bar-fill` transition；保留既有精确 hint mustache 字符串 | suite G（3 条） |

### E. ChartContainer / StatsView（40~43）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 40 | `ariaLabel` prop 未绑定；图表显示后读屏仍无法知道内容；加载/错误态可能被当图片 | 新增 `chartShown` computed（visible && chartReady && !loadError），根容器仅在显示态绑 `role="img"` + `aria-label`（默认「趋势图表」），加载态绑 `aria-busy` | suite H（4 条） |
| 41 | 加载失败只有文本、无重试且 `ensureChart` 遇 `loadError` 直接 return 永远无法恢复；动态 import 可能被重复触发 | 新增 `chartLoading` 防重入；`retryLoad()` 先清 `loadError` 再 `ensureChart`；错误态文案 `role="alert"` + 原生 `.chart-retry-btn`「重试」；加载态改 `role="status" aria-live="polite"`；`.chart-retry-btn` 44px + focus-visible | suite H（10 条） |
| 42 | 占位文案 `dark ? '向下滚动加载图表' : '向下滚动加载图表'` 两分支相同；idle 占位仍 `aria-hidden` | 文案统一中性的「滚动到此处加载图表」；idle 保持 `aria-hidden="true"`；保留既有动态 import 与 IntersectionObserver 降级（不支持直接加载） | suite H（5 条） |
| 43 | 独立统计页无 h1，只有 StatsPanel 的 h2，页面标题层级断档 | StatsView 增 `<h1 class="sr-only">数据统计</h1>` 与 `.sr-only` 样式；StatsPanel 保留根据 `size` 切换 h2/h3，供记录页内嵌复用 | suite A（5 条） |

## 二、改前 / 改后证据

- 文件（修前 → 修后；修后均为 LF / CR=0）：
  - `frontend/src/views/StatsView.vue`：1,138 B / 38 行 → 1,371 B / 50 行；sha256 `F7310E878C54551AEEDF62F70CE7649207D237A79E2BC02F69BFF8B21619EC32`
  - `frontend/src/views/StatsView/StatsPanel.vue`：62,799 B / 1,326 行 → 73,938 B / 1,622 行；sha256 `B04A7A78E6F467905062DFF91B76849DA347EB6AF00EAB4704B3EB694CDBD0ED`
  - `frontend/src/views/StatsView/MetricCard.vue`：30,387 B / 761 行（CRLF）→ 32,688 B / 832 行（LF）；sha256 `34471A36E60EF99EC31C7B4FE6FCDAEB7323A6EC9510F13588338C25BA64B6C9`
  - `frontend/src/views/StatsView/SummaryCard.vue`：3,840 B / 91 行 → 4,434 B / 105 行；sha256 `3A66FE5ACC80C71270B79EC9397247D3BD9C7FBAC14EE33CE91881C507460F66`
  - `frontend/src/components/common/ChartContainer.vue`：7,219 B / 204 行 → 8,783 B / 253 行；sha256 `20888B302DDD7189248E890F0CCA302A0A6279A5791C37EC477D553324F440FB`
  - `tools/verify/verify_stats_view.js`：新增 24,305 B / 340 行 / LF；sha256 `7D5C211507D31466280B072F5494AB32C5F95382D62F56A83DAB379B74BF7B6F`
- **Red Check**：将 5 个修前备份（`.tmp/p3-113-pre-*.vue`）通过 `PJ_STATS_VIEW/PANEL/CARD/SUMMARY/CHART` 指给新套件 → **15 通过 / 181 失败**（exit 1；旧文件缺少行为抽测函数、分页/状态/无障碍/转义等断言按预期红，日志 `tools/verify/.tmp/p3-113-red-run.txt`）；修复版 → **196 通过 / 0 失败**（exit 0，日志 `tools/verify/.tmp/p3-113-green-run.txt`）。
- **Break Check**：向修复版副本逐条注入 12 处回退（B01 分页回 `page_size:1000`、B02 去掉今天上界、B03 胎心异常措辞、B04 明细只显示前 8 条、B05 请求序号不自增、B06 自定义文本 12 字截断 key、B07 切档案不清旧数据、B08 tooltip 序列名不转义、B09 缩放条按日期数、B10 图表去 height=100%、B11 汇总卡标题改回 span、B12 ChartContainer 不绑 aria-label）→ **12/12 全部被捕获**（逐条 exit 1，日志 `tools/verify/.tmp/p3-113-break-run.txt`）。
- **verify_stats_view**：196 通过 / 0 失败。
- **既有套件**：`verify_record_entrypoints` 261 通过 / 0 失败；`verify_chart_lazy_loading` 13 通过 / 0 失败；`verify_dark_mode` 13 通过 / 0 失败；`verify_template_vars` PASS（35 组件 / 3329 模板表达式）；`verify_stable_list_keys` 3 通过 / 0 失败；`verify_naive_vmodel` 23 通过 / 0 失败。
- **@vue/compiler-sfc**：5 个改动 Vue 文件的 `parse` + `compileScript` + `compileTemplate` 全部通过（5/5 OK）。
- **verify_frontend_types**：vue-tsc 退出码 2，唯一错误仍为并行在途基线 `src/components/settings/AuditCard.vue(14,52) TS2322`；本轮 5 个组件无新增类型错误。
- **无头浏览器统计异步加载**：gate 选中 `shot_record_stats_async` → 6 通过 / 0 失败（18s，真实打开记录页点「统计」验证 echarts 按需加载后能画出来）。
- **gate**：私有 index 仅含本轮 8 个文件运行 `node tools/verify/gate.js --staged`，exit 0 —— **11/11 套件全绿 492 项**（shot_record_stats_async 6、verify_record_entrypoints 261、verify_chart_lazy_loading 13、verify_template_vars PASS、verify_render 15 页 44s PASS、verify_week_text 39、verify_stable_list_keys 3、verify_state_block 49、verify_harness_discipline 71/0/1 skip、verify_inflight_baseline 42、verify_rule_coverage 8/8）；`verify_frontend_types` 仅余已登记的并行在途基线 `AuditCard.vue(14,52) TS2322`（FAIL(1) 不拦截本次提交）。另跑 `node tools/verify/gate.js --self` → 2/2 全绿 18 项，脚本语法检查包含新套件 `verify_stats_view.js`。日志：`.tmp/p3-113-gate.txt` / `.tmp/p3-113-gate-self.txt`。

## 三、Not run 与遗留

- **Not run**：`npm run build` / 全量回归 / 打包部署（并行在途期禁构建；阶段 B 统一验收）；真机与手机 WebView 实测（阶段 B）；`verify_record_page_functions`（会起真实后端服务，当前工作区并行脏后端文件多，不在本轮扰动，已有静态断言由 `verify_stats_view` 覆盖；gate 已用 `shot_record_stats_async` 跑真实记录页统计异步加载）。补验条件：下次构建后打开 `#/stats` 与记录页「统计」标签，核对：① >200 条记录时「孕期全部」数据完整与孕期增重基线正确；② 无档案 / 加载失败 / 空时段三态与入口；③ 胎心越界措辞、明细展开全部、切时段收起；④ 运动/宫缩只填类型或次数时图表说明与表格行；⑤ 提醒胶囊滚动落点/焦点、44px 触控、reduced-motion；⑥ 自定义记录名含 `<>&"` 时 tooltip 不破版；⑦ 图表显示态读屏描述与失败后原地重试。
- **遗留**：① 新套件 `verify_stats_view.js` 尚未登记进 `tools/verify/rules.js` / `run_all_suites.js`（两文件并行在途，待收束后补登记）；② `verify_render` 使用既有 `app/ui` 构建产物，不含本轮源码改动；③ `tools/verify/verify_record_page_functions.js` 的 StatsPanel 相关断言未实跑（见 Not run）；④ `pregnancyjournal-apk` 的统计页副本属 :40 任务范围未改。

---

## 四、2026-12-29 增补：今日孕程表（上方表单 + 下方曲线）

> 用户反馈：统计页应「上面一部分是孕程表单，显示各种数据；下面才是曲线图」，例如今天记录的所有数据都集中在一张表单里。
> 新增：`frontend/src/utils/today-form.ts`（纯函数组装器）、`frontend/src/views/StatsView/TodayFormCard.vue`（只读表单卡）；`StatsPanel.vue` 接入、`tools/verify/verify_stats_view.js` 扩到 260 项。不改后端、不改导出/备份、不改既有 43 类记录字段。

### A. 设计取舍

| 决策点 | 方案 | 理由 |
|---|---|---|
| 表单锚定哪一天 | 固定「今天」（`todayKey`，打开统计/切时段刷新） | 用户举例「今天记录的所有数据」；不引入日期选择器，避免与上方统计时段 tabs 混淆；表单标题和副标题明确写「今日孕程表 · 12月29日 周二 · 已记录 N 项」 |
| 显示哪些行 | 只显示今天有内容（值或该项 `record_notes[type]` 备注）的行，按 `recordTypeGroups` 四组（基础体征 / 产检 · B超 / 化验指标 / 日常记录）+ 自定义记录分区 | 43 个内置记录项全摊开会是一张很长的空表；只展示实际记录的数据既符合「表单」直觉，也让用户一眼看到今天补了什么。分组直接复用管理记录项的唯一真源 `recordTypeGroups`，组内顺序与记录入口一致 |
| 空态怎么表达 | 今天没记录：说明「今天还没有记录」+「去记录今天」主按钮；有记录但记录项全被隐藏：说明去上方「＋ 添加记录项」恢复，并保留「去记录页」入口 | 空态不等于「一切正常」，也不把用户挡在死胡同；不显示任何「正常」占位标签 |
| 值的口径 | 复用本机小数位偏好、体重/饮水/体温单位偏好、睡眠质量/心情/宫缩疼痛唯一映射、自定义记录格式化口径；胎动/宫缩取 `chartRecords`（当天次数最高的那次会话） | 与下方曲线、记录列表、今日预览同源，避免同一项在表单与曲线显示两个值（尤其胎动次数/宫缩持续/间隔三项同源）；库内原值不变 |
| 备注怎么显示 | 每行只取 `noteForType(record, type)`（`record_notes[type]`），不回退共享 `note` 列；值下面单独一行折行展示 | 延续 2026-12-29 备注隔离修复，避免「分泌物」的备注串到「皮肤状况」等行；有独立备注入口的饮食/心情/爱爱等也按各自字段拼接 |
| 参考区间提示 | 只对血压、血糖（空腹/餐后1h/餐后2h）、胎心三项，复用 `REF_RANGES` + `judgeValue`；越界时值变红/蓝并给「偏高 / 偏低」「餐后1h偏高」「偏快 / 偏慢」小徽标；有徽标时表单底部出「参考区间提示仅作记录参考，不替代医生判断」 | 与统计页提醒卡同一套临床参考口径；其它指标没有公认孕期参考区间，不强行贴「正常」；胎心不用「异常」等诊断化词；未测 ≠ 正常 |
| 放在哪、和曲线的关系 | 在头部/空态之后、`.charts-section` 之前渲染；曲线区顶部加「趋势曲线」标题，文字/选项型汇总卡前加「分布汇总」标题（都只在真的有卡片时显示） | 明确「上面表单、下面曲线」的信息层级；分区标题按真实卡片显隐，避免只有汇总卡时出现空的「趋势曲线」标题 |
| 只读还是可编辑 | 只读表单；入口按钮发 `open-day(today)`，由父级 `StatsView` 跳 `/record?date=` | 遵守 `StatsPanel` 不直接写路由 path 的既有约束，独立统计页与将来记录页内嵌复用都能接；表单本身保持轻量、无输入控件 |
| 隐藏记录项 | 走 `isRecordTypeVisible`，隐藏的内置项/自定义项不进表单 | 与统计卡、记录列表、管理记录项保持同一套显示偏好；隐藏只影响展示，不删数据 |
| 响应式 | 宽度 > 900px 时每组两列网格，≤ 900px 单列；≤ 768px 收紧内边距与标签列宽 | 桌面减少纵向滚动；手机保持单列大字号与可读行高；行内长文本/备注 `overflow-wrap:anywhere`，不撑破卡片 |

### B. 实现结构

- **纯函数层** `frontend/src/utils/today-form.ts`：`buildTodayFormSections(record, opts)` 把一条 `daily_record` 变成 `TodayFormSection[]`；`countTodayFormRows(sections)` 算总行数。模块只依赖纯工具（`record-types` / `format` / `metric-ranges` / `record-precision-core` / `record-notes` / `units`），不依赖 Vue、localStorage 或 API，可在 node 里 esbuild 转译后直接单测。
- **展示层** `frontend/src/views/StatsView/TodayFormCard.vue`：接收 `record` 与 `today`，内部 computed 读取 `recordPrecision`、`weightUnit`、`loadUnitPrefs()`、`customRecordTypes`、`isRecordTypeVisible` 组装分区。语义用 `<section aria-labelledby>` + `<dl>/<div>/<dt>/<dd>`；标题 id 按组件实例 uid 唯一生成；无内联 HTML，值和备注走文本插值避免注入。
- **父级接入** `StatsPanel.vue`：`todayKey` 在挂载初始、`loadData` 开头与 `switchPeriod` 时刷新成当前本地日期；`todayRecord` 从 `chartRecords` 找 `record_date === todayKey` 的那条（走会话覆盖后的口径）；模板放在空态之后、图表区之前，`@open-day="openDay"` 复用既有跳转；分区标题由 `hasTrendCards` / `hasSummaryCards` 控制。
- **边界**：坏 JSON 不抛错（解析失败按原始文本兜底，空数组/空对象不占一行）；`0` 是有意义的值（宫缩 0 次、自定义数值 0 均保留）；只有备注没有值的记录项显示为「已记录」+ 备注；`plan` 只展示 `plan_text` 历史字段（与既有统计 `hasSummary('plan')` 口径一致，新计划表不在 daily_record 里）；不新增历史日期切换、不改后端与 `pregnancyjournal-apk` 统计副本。

### C. 本轮验证

- `node tools/verify/verify_stats_view.js`：**260 通过 / 0 失败**（原 196 项 + 今日孕程表 64 项：静态契约 + `today-form.ts` esbuild 后 17 组行为断言，覆盖分组顺序、四类特殊口径、备注隔离、隐藏项、自定义 0 值、坏 JSON 兜底、仅备注行等）。
- `@vue/compiler-sfc`：`TodayFormCard.vue`、`StatsPanel.vue` 的 `parse + compileScript + compileTemplate` 均 OK；43 个 `allCategories` 与 `recordTypeGroups` 对账无缺漏。
- `vue-tsc --noEmit`：exit 0（本轮新增/修改文件无类型错误）。
- 相关静态套件：`verify_record_entrypoints` 342 通过 / 0 失败、`verify_template_vars` 43 组件 / 4150 表达式全过、`verify_stable_list_keys` 3 通过 / 0 失败、`verify_dark_mode` 13 通过 / 0 失败。
- **Not run**：`npm run build` / 全量回归 / fpk 打包（并行会话在途期按仓库纪律不构建共享 `app/ui/`）；真机与手机 WebView 实测；`verify_render`（读旧 `app/ui` 不含本轮源码）。补验条件：下次统一构建后打开 `#/stats`，核对：① 今天有记录时表单在头部下方、趋势曲线在上方表单下面，且分组与字段值正确；② 今天没记录/记录项全隐藏时两种空态与入口可用；③ 血压/血糖/胎心越界徽标与底部声明；④ 手机单列布局、长备注换行、44px 触控与读屏 `dl` 语义；⑤ 隐藏记录项后表单对应行消失。

---

## 五、2026-12-29 增补二：孕程表单深入完善（日期切换 + 表单→图表联动）

> 用户反馈「深入完善一下」。上一版只固定看今天、表单与下方图表彼此孤立；本轮把顶部表单从「今日只读卡」升级为**可翻天查看任意一天、且能直接跳到对应图表**的统计入口。不改后端、不改字段口径、不加新依赖。

### A. 深入完善的四个决策点

| 决策点 | 方案 | 理由 / 边界 |
|---|---|---|
| 表单只能看今天吗 | 新增日期切换行：`‹ 前一天 / 当前日期（原生 date 选择器）/ 后一天 ›`，非今天时出现「回到今天」；`date` 默认今天 | 用户原话是「比如今天记录的所有数据」——今天是最常用入口，不是唯一入口。前后翻天适合连续补看昨天/前天；原生 date 控件在手机端直接弹系统日期选择，不用做长日期列表；「后一天」到今天就禁用，不允许看未来 |
| 日期范围怎么和上方时段 tabs 对齐 | 表单可选最早日期 `formMinDate` 与当前所选时段下界一致（近7天/近30天/近90天/孕期全部）；切时段时表单回到今天 | 避免出现「表单能看到 30 天前的记录，但下面曲线只有近 7 天」的割裂；用户要翻更早日期时先切到更长的时段即可；「孕期全部」不设下限 |
| 历史日期数据从哪取 | 抽出 `applySessionDaily(r)`：`chartRecords` 与 `formRecord` 共用同一套胎动/宫缩「当天次数最高会话」覆盖；`formRecord` 从 `allRecords` 里按查看日期找原始记录再套覆盖 | 与首版只查 `chartRecords` 相比，查历史日期时不会因为时段过滤临时变化而查空；胎动/宫缩三项仍保持同源（不会次数来自 A 会话、间隔来自 B 会话）；其它字段不动 |
| 上面表单和下面图表怎么联动 | 43 个内置记录项建立 `FORM_TYPE_METRIC` 全量映射（自定义项走 `custom-<id>`）；每张 `MetricCard` / `SummaryCard` 补 `data-metric` 锚点；`linkableTypes` 只把「下方当前真有卡片」的记录项发给表单，行内才显示「查看 ↓」；点击行或按钮调用既有 `focusMetric()` 平滑滚动 + 聚焦目标卡片，非旧三类卡用 WAAPI 轻脉冲（尊重 `prefers-reduced-motion`） | 表单不只是摘要，也是下面图表区的导航索引；没有对应卡片的行（记录项被隐藏、只有备注、或如孕囊只记了尺寸没有均值）不显示按钮，避免点了没反应；旧提醒胶囊的 `card-flash` 三类（bp/glucose/fhr）保持原样，不为 30 张卡重复绑 class；`SummaryCard` 根节点补 `tabindex="-1"` 以便聚焦 |

### B. 配套细节

- **历史空态**：查看历史日期且当天没记录时，空态标题写成「M月D日 还没有记录」，主按钮改成「去记录这一天」；有记录但记录项全隐藏时按钮为「编辑这天」；所有入口 `open-day` 都传**当前查看日期**而不是今天。
- **标题与副标题**：今天显示「今日孕程表」，历史日期显示「当日孕程表」；副标题显示「已记录 N 项」；有可跳转行时追加「点『查看』可跳到下方对应图表」。
- **血压越界文案更具体**：从笼统的「偏高 / 偏低」细化为「收缩压偏高」「舒张压偏低」等，收缩高 + 舒张低同时标出（高危项优先红）；正常仍不贴任何标签。
- **图表锚点全量补齐**：29 张内置数值/曲线卡 + 14 张内置汇总卡 + 自定义数值/文本汇总卡全部带 `data-metric`；`verify_stats_view` 对账 43/43 记录项映射、映射 key 唯一性、每个 key 在模板有锚点。
- **性能/依赖**：`linkableTypes` 只是对已有 `hasData/hasSummary` 结果做 43 次 O(1) 查表；`applySessionDaily` 只是把原有 `chartRecords` 里的映射抽成函数复用；无新增接口请求、无新依赖；WAAPI 仅点击时触发一次动画，动画对象不保留引用。

### C. 本轮验证

- `node tools/verify/verify_stats_view.js`：**303 通过 / 0 失败**（较上轮 260 项新增 43 项：日期切换契约、时段下界、表单/曲线共用会话口径、43/43 表单→图表映射与锚点对账、自定义项跳转、无障碍焦点与 reduced-motion、血压细分提示等）。
- `@vue/compiler-sfc`：`TodayFormCard.vue`、`StatsPanel.vue`、`SummaryCard.vue` 的 `parse + compileScript + compileTemplate` 均 OK。
- `vue-tsc --noEmit`：exit 0。
- **Not run**：`npm run build` / 全量回归 / fpk 打包（并行会话在途期）；真机与手机 WebView 实测；`verify_render`（旧 `app/ui` 产物不含本轮源码）。补验条件：下次统一构建后打开 `#/stats`，核对：① 默认今天表单；点前一天/后一天/日期选择器切换日期，空态文案与「去记录这一天」按钮随日期变化；② 切近7天/近30天/近90天时「前一天」在时段下界禁用、切时段回到今天；③ 点行内「查看 ↓」能滚到对应卡片并脉冲/聚焦（含汇总卡、自定义项）；④ 隐藏记录项或记录项无卡片时该行不出现「查看 ↓」；⑤ 血压混合越界文案与 43 类映射无错配。

## 六、2026-12-30 增补三：孕程表单视觉与手机端查看体验深化

> 用户反馈「继续深入完善，界面要美观，查看方便，特别是手机端」。本轮不改数据口径、不加接口、不改父级 StatsPanel（避免碰并行会话的精度改造），集中把 `TodayFormCard.vue` 做成移动端优先的「孕程记录表」：先能一眼扫完，再能快速定位，最后才去下面看曲线。

### A. 手机端体验决策

| 决策点 | 方案 | 理由 / 边界 |
|---|---|---|
| 手机窄屏头部信息挤在一起 | 标题行改成「矢量日历心形图标 + 标题 +『已记录 N 项』胶囊 +『N 项参考提示』胶囊」；右上「去记录页 / 编辑这天」改独立描边胶囊按钮；副标题压到 12px 并只保留一句状态 + 跳图提示 | 原来纯文字标题+纯文字入口缺少层级；胶囊把「记了多少」「有几项需留意」提前到第一眼；提示胶囊走 `--warning-ink / --bg-tint-cream`，不把偏低项误涂成危险红，也不给未越界项贴「正常」结论 |
| 日期切换行看起来不像可点控件 | 三段式：`‹` 44px 方按钮 + 中间带日历图标/日期/「今天」徽标/`▾` 的描边选择器 + `›` 44px 方按钮；历史日期右侧出现「回到今天」胶囊；桌面端日期选择器限宽 280px 不拉满；≤360px 隐藏「今天」徽标让四个控件仍能一行放下 | 日期选择器仍是覆盖整块的原生 `input[type=date]`，手机上点任意位置弹系统日期面板；桌面去掉 660px 超长选择框的割裂感；360px 下历史日期 4 个控件（44+日期+44+回到今天）实测仍单行；隐藏徽标后仍由标题「今日/当日」与日期文本区分 |
| 一天记录多时手机要滑很久 | 多分组时在日期行下方加横向可滑的「分组快捷定位条」：`基础体征 5 / 产检·B超 3 / 化验指标 3 / 日常记录 3`，点按滚到对应分组标题并 `focus({preventScroll:true})`；分组标题 `tabindex="-1"` + `scroll-margin-top:12px`；不隐藏任何行、不改变筛选 | 纯折叠会把「所有数据都在一张表里」变成要点开才看得到；快捷条只做定位，默认仍全部展开。滚动动画 `prefers-reduced-motion` 时退化为 `auto`；`overflow-x:auto` + 隐藏滚动条，窄屏不挤爆卡片（360px 实测第 4 个胶囊自然露出半截提示可滑） |
| 行内「值 / 提示 / 查看↓ / 备注」混在一个 flex 里 | 值区改成两列网格 `minmax(0,1fr) auto`：左列 `today-val-main` 放值 + 越界徽标，右列放「查看 ↓」描边胶囊；备注 `grid-column:1/-1` 跨列落到下一行并带左边线；可跳转整行 `min-height:44px` + `:active` 按压态；查看胶囊视觉 30-32px 高、`::after` 把热区补到约 44px | 值很长时（如宫缩）只在左列换行，不会把「查看」挤成第二行孤立按钮；提示徽标允许换行（收缩压+舒张压双提示时）不溢出；备注归属值列、跨列全宽，扫读时和值有清晰层级 |
| 分组之间没有边界感 | 每个分组改成浅底 `--bg-color-2` 圆角内卡片（边框 `--border-color-soft`）；分组头右侧放白底小计数胶囊；含提示项的分组左强调条改 `--warning-color` | 一张大表里 4 个组容易看串行；浅底内嵌卡片在亮/深色下都有层次（`--bg-color-2` 深色 #161324 比外卡 #1a1730 略深），且全部用主题令牌，不硬写亮色 |
| 空态和可访问性 | 空态图标由 emoji 换成矢量日历加号图标 + 52px 柔粉圆角底；主按钮改胶囊；加 `aria-live="polite"` 的 `today-sr-only` 播报「日期，已记录 N 项 / 没有记录」；快捷定位按钮有 `跳到{分组}，{N} 项` 读屏名 | emoji 在不同安卓/iOS 字体差异大、深浅色不可控；读屏切日期或回到今天时能听到当前日期与项数，不只靠视觉 |

### B. 实现与边界

- 仅改 `frontend/src/views/StatsView/TodayFormCard.vue`：新增 `flagCount` computed、`sectionHasFlag()`、`prefersReducedMotion()`、`scrollToSection()`；`hasFlag` 改为 `flagCount > 0`。模板保留既有测试锚点（标题、dl/dt/dd 语义、`v-if="isLinkable(r.type)"`、`@click.stop="focusRow(r)"`、`aria-label="查看...下方图表"`、日期控件属性等）不变。
- 原有行为不回退：日期上下限夹取、`onDatePick` 同步原生控件值、历史空态文案与按钮、参考区间提示不替代医生判断、所有按钮 44px 触控高度与 `:focus-visible` 焦点环、`@media (max-width: 900px)` 单列回落、`prefers-reduced-motion` 全部保留并扩展至新控件。
- 深色模式：头部渐变用 `var(--bg-tint-pink) → var(--bg-card)`，胶囊用 `--warning-ink / --bg-tint-cream`，内卡片用 `--bg-color-2`，均为 `variables.css` 已定义且在 `html.dark` 有覆盖的令牌；焦点环/按钮色继续走 `--primary-color`。
- 未改父级 `StatsPanel.vue` / `StatsView.vue`，不与并行会话正在改的精度/导出逻辑冲突；不改 `today-form.ts` 数据口径。

### C. 本轮验证

- `node tools/verify/verify_stats_view.js`：**342 通过 / 0 失败**（较上轮 303 项新增 39 项：头部概览/胶囊、日期徽标与 ≤360px 降级、分组快捷定位与 reduced-motion、分组强调、行值网格与查看胶囊热区、按压态、空态矢量图标、读屏播报、主题令牌等）。
- `vue-tsc --noEmit`：exit 0。
- 独立组件预览（临时 Vite + Edge CDP，窗口实测 504px 与 `#app` 限宽 360px 两种手机宽度；亮色/深色/历史日期/空态/桌面 1024px）：截图中无横向溢出；360px 下头部、日期行、分组快滑条、行内值/查看/备注不重叠，历史日期四控件单行，桌面日期选择器限宽 280px 不再拉满整行。临时预览目录已删除，不随提交入库。
- **Not run**：`npm run build`、全量回归、fpk/APK 打包；真机与 App 内 WebView 实测；`verify_render`（消费共享 `app/ui`，并行在途未构建）。补验条件：共享构建收敛后在手机 `#/stats` 确认：① 分组快捷条滑动与滚动定位手感；② 极窄屏 320–360px 日期行与长值（宫缩/血糖）换行；③ 深色模式下分组浅底与胶囊对比度；④ 触摸「查看 ↓」滚到下方卡片并聚焦/轻脉冲。

## 七、2026-12-30 增补四：全量预填排查长内容折叠与备注排版修复

> 用户反馈「把每一个内容预填一下，然后再看看，会不会有内容折叠，特别是有的条目可以填很多内容，还有就是备注显示」。本轮用 43 个内置记录项 + 4 个自定义项的**全量预填数据**（每行都有值且都有非空备注，含 500 字长备注、多行文本、10 项症状、6 餐饮食、4 种用药、无空格超长 URL、多行自定义名称）在 360px 卡片宽度 / 深色 / 桌面 1024px 下实测，发现并修复三处长内容/备注排版问题，不引入任何折叠或截断。

### A. 实测发现与修复

| 问题（全量预填实测） | 方案 | 结果 / 边界 |
|---|---|---|
| 行值区 `minmax(0,1fr) auto` 网格让「查看 ↓」长期占用右侧一列：手机 360px 卡片下值列只剩约 140px，6 餐饮食/多种用药被挤成 10 字/行的细长柱，右边大片留白 | 「查看 ↓」移入 `today-val-main` 流式行尾并 `margin-left:auto`：短值（体重/血压数值）按钮仍贴右同一行；长值先按自身宽度占满整行，按钮再随 flex 换到下一行靠右。`.today-val` 改为纵向 flex，不再固定分出按钮列 | 360px 卡片值区可用宽度从约 140px 提升到 206px（约 +47%）；页面总高从 9406px 降到 8702px（同时备注还加长到约 500 字）。代价只是长值行多占一行「查看 ↓」高度（约 32px），远小于正文少折十几行省下的高度 |
| 多行文本在值区被浏览器按 default 空白折叠成一行：习惯（`habit_text`）、计划（`plan_text`）、自定义多行文本的换行全部丢失；饮食/用药 JSON 用「；」连成一大段 | `.today-value` 增加 `white-space: pre-wrap`（配合既有 `overflow-wrap:anywhere`，保留用户换行且超长 URL/连续字符仍可断行）；`today-form.ts` 饮食多餐与用药多种由 `join('；')` 改为 `join('\n')` | 6 餐饮食 / 4 种用药 / 分条习惯计划 / 多行自定义文本按原行显示，手机可逐行扫读；纯文本 1 条时输出不变（J11 仍断言「早餐：牛奶」） |
| 长备注排在值列下方只有 206px 宽，500 字备注折 42 行；尝试用负外边距把备注拉到整行宽时，多行标签（如自定义项「耻骨联合疼痛评分（0-10）」占 3 行）会和备注文字重叠（实测发现并截图确认） | 备注从值 `<dd>` 内部移出，改为同一 `<dt>` 后的第二个 `<dd class="today-note">`，显式 `grid-row:2`：桌面 `grid-column:2` 对齐值列，≤768px `grid-column:1/-1` 跨满整行；`.today-row` 改 `column-gap` + `align-content:start`（避免双列行被邻行拉高时值与备注间出现空白） | 360px 卡片下备注宽度 206px → 292px（约 +42%），500 字备注折行从 42 行降到 21 行；备注仍独立成 dd、保留左边线与 `pre-wrap` 换行，多行标签不再重叠（DOM 检测重叠 0 处） |

### B. 实现与边界

- 修改 `frontend/src/views/StatsView/TodayFormCard.vue`：`today-val` 内按钮位置与 flex 流式换行；备注改为独立 `<dd class="today-note">`（HTML5 `<dl>` 下一个 `<dt>` 可跟多个 `<dd>`，语义完整）；`.today-value` 增加 `pre-wrap`；行网格改为 `column-gap` + `align-content:start` + 显式 `grid-column/grid-row`；≤768px 备注跨列满宽；删除上一轮的负外边距方案。
- 修改 `frontend/src/utils/today-form.ts`：仅调整饮食多餐与用药多条的展示分隔符 `；` → `\n`，不改字段、精度、单位、备注取值与参考区间逻辑。
- **不折叠内容**：值/备注均不用 `line-clamp` / `max-height` / `text-overflow`；长内容在手机端通过更宽的列和按行分隔变得可读，而不是藏起来。
- 保留全部既有测试锚点：`<dd class="today-val">`、`class="today-val-main"`、`v-if="isLinkable(r.type)"`、`@click.stop="focusRow(r)"`、`aria-label`、`class="today-jump"`、日期与空态逻辑未动。
- 未碰并行会话的 `StatsPanel.vue` / `StatsView.vue` / 导出逻辑，不改变 `app/ui` 共享产物。

### C. 本轮验证

- 全量预填独立组件预览（临时 Vite + Edge CDP；47 行 = 43 内置 + 4 自定义，47 条非空备注；360px 卡片宽亮/深色 + 桌面 1024px）：DOM 检测 `rows=47 / notes=47 / values=47`、`clipped=[]`、`hOverflow=[]`、`outsideCard=[]`、`overlaps=[]`（标签/值/备注两两不重叠）、页面 `scrollWidth == innerWidth`；备注宽度均为 292px；最长值 17 行、最长备注 21 行且无裁切；亮/深色截图逐段核对 6 餐饮食、10 项症状、多行习惯/计划、500 字长备注、长 URL、3 行自定义标签均完整显示；桌面端短值行按钮仍与值同行靠右、双列行被邻行拉高时值与备注不分离。临时预览与截图已删除，不入库。
- `node tools/verify/verify_stats_view.js`：**355 通过 / 0 失败**（较上轮 342 新增 13 项：流式值区/按钮靠右、备注独立 dd 与手机跨满整行、`white-space:pre-wrap` + `overflow-wrap:anywhere`、`align-content:start`、禁用行数折叠/负外边距、多餐多药换行、长文本/500 字备注与长 URL 完整保留）。
- `vue-tsc --noEmit`：exit 0；`@vue/compiler-sfc` 编译 `TodayFormCard.vue` OK；`verify_template_vars.js` 43 组件 / 4248 表达式通过；`verify_dark_mode.js` 13/0；`verify_state_block.js` 49/0。
- **Not run**：`npm run build`、全量回归、fpk/APK 打包；真机与 App 内 WebView 实测；`verify_render`（共享 `app/ui` 并行在途未构建）。补验条件：共享构建后在手机 `#/stats` 用一条包含长饮食/长用药/500 字备注的记录确认滚动到「查看 ↓」与备注完整展示；≤360px 真机视口确认标签列 78px 时多行标签与跨行备注仍无重叠。