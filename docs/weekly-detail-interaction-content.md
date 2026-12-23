# 本周变化页（WeeklyDetailView.vue）状态 / 路由 / 无障碍与口径打磨记录（P3-111）

> 范围：`frontend/src/views/WeeklyDetailView.vue` 的档案状态、路由 `?week` 解析与同步、周导航、无障碍语义、医学脚注口径与样式。
> 医学主体内容（`weekly-development.ts` 逐周数据）沿用 P3-59 / P3-92 已审口径，本轮不重写；只修正页面脚注与数据互相矛盾的一处说法并补免责声明。
> 新套件：`tools/verify/verify_weekly_detail.js`（53 条：源码静态断言 + parseWeekQuery 行为抽测，支持 `PJ_WEEKLY_VUE` 指反例副本）。
> 非目标：不改 `pregnancyjournal-apk`（`WeeklyDetail.kt` 属 :40 任务）、不改后端、不碰并行在途文件（含 `tools/verify/rules.js` / `run_all_suites.js`）。

## 一、改了什么（36 点）

### A. 档案状态与医学口径（15 点）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 1 | 档案加载中先渲染第 4 周与「设置孕周后…」，看起来像没建档 | `profileState` 先判 `store.loading && !a` → `loading`，接 `StateBlock state="loading"`「正在读取孕期档案…」 | suite A3/A4 |
| 2 | 拉取失败（`loadError`）与真的没档案 / 未设置混在一起 | `loadError && !a` → `error`，接 `StateBlock state="error"`「孕期档案没能加载出来」+「这不代表你没建档」 | suite A5 |
| 3 | 失败态无重试入口 | 新增 `retryProfile()`：`retrying` 防重入，调用 `store.fetchActivePregnancy()`，按钮 `:disabled="retrying"`，文案「读取中… / 重新读取」 | suite A6 |
| 4 | 真的没有孕期档案时只有一句静态提示、无操作入口 | `empty` 态提示「还没有孕期档案，当前显示第 N 周科普内容」+ `router-link to="/settings"`「去设置孕周」 | suite A7 |
| 5 | 有档案但缺预产期/末次月经（或 `stageKey === 'unknown'`）显示成正常孕周 | `incomplete` 态：「档案里还没有可用的预产期或末次月经，无法定位当前孕周」+「去补充孕周」 | suite A8 |
| 6 | 备孕期（`isPrePregnancy`）被当成「设置孕周后自动定位」 | `preparing` 态：提示「处于备孕期（距末次月经约 N 天），当前显示第 N 周科普内容」 | suite A9 |
| 7 | 已过预产期（`isOverdue`）同样被叫去设置孕周，且无过期安全提示 | `overdue` 态走 `warn` 提示：「已过预产期 N 天，页面最高展示到第 40 周……超过 41 周请按产科医生安排评估，不要自行催产」 | suite A10 |
| 8 | 提示条绑 `!hasGestationalAge && isCurrentWeek`：点下一周就消失，且文案固定「第 4 周」 | 提示条改 `v-if="profileNotice"`，所有无档案/缺孕周/备孕/过期状态在任意浏览周都显示，文案带 `displayWeek` | suite A12 |
| 9 | 页面没有可见页头，无 h1，只有导航数字 | 新增 `<header><h1 id="wd-title">本周变化</h1><p class="wd-subtitle">{{ statusSummary }}</p></header>`；副标题分状态显示孕周/浏览周/备孕/过期/读取状态 | suite A11/C1/C2 |
| 10 | `watch(currentRealWeek)` 在档案异步加载或跨天时把浏览周清成 `null`，显式 `?week=18` 被冲回当前周 | 删除清浏览态的 watch；`browsingWeek` 为 `null` 时 `displayWeek` 自然跟随 `currentRealWeek`，显式浏览态保留 | suite A13 |
| 11 | `isCurrentWeek` 定义为 `browsingWeek === null`，Dashboard 传 `?week=当前周` 时仍为 false，本周也显示「回到本周」 | 改为 `displayWeek === currentRealWeek`；当前周可由显式 query 与跟随态同时命中 | suite A14 |
| 12 | 当前周没有标识 | 新增「本周」角标 `isActualCurrentWeek`：仅 `ready` 且实际孕周 ≥ 4 且 `displayWeek === currentRealWeek` 时显示；过期与 0~3 周不标本周 | suite A16 |
| 13 | 回到按钮在无档案/备孕时也可能出现，且过期/不足 4 周文案不准确 | `canReturnCurrent = hasKnownWeek && !isCurrentWeek`；`backLabel`：过期「回到第 40 周」、不足 4 周「回到第 4 周（最早一周）」、其余「回到本周」 | suite A15/A17 |
| 14 | 脚注「21 周及以前为头臀长」与 4~6 周数据（`胚泡大小`/`胚芽大小`）矛盾 | 脚注改「孕 4~6 周仅标注胚泡/胚芽大小，孕 7~21 周为头臀长（坐高），孕 22 周起为头脚长（全身），与 B 超单口径一致」 | suite A18 |
| 15 | 页面最后只有测量口径，缺科普免责与就医提醒 | 脚注补「本页为科普参考，不构成诊断或治疗建议；如出现腹痛、阴道出血、胎动异常等情况，请及时就医」，容器加 `role="note"` | suite A19 |

### B. 路由 query 与周导航（10 点）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 16 | `queryWeek` 是只在 setup 执行一次的 IIFE；`Number('4.6')` 后 `Math.round` 把小数四舍五入成合法周，`4.4→4`、`40.4→40` 越界也能混进来；数组/科学计数法未约束 | 抽出 `parseWeekQuery(raw: unknown)`：只收 `typeof raw === 'string'`、`trim()`、`/^\d{1,2}$/`、`4 <= n <= 40`，小数/1e1/数组/越界一律 null | suite B1/B2（21 组输入） |
| 17 | `?week` 只在初始化读一次，浏览器前进后退或外部链接改 query 不生效 | `watch(() => route.query.week, ..., { immediate: true })` 把外部 query 同步到 `browsingWeek` | suite B3/B4 |
| 18 | 切换周若监听 route，`router.replace` 的异步回显可能覆盖快速连点的后一次选择 | `ownQueryWrites: Set<number \| null>`：同步写入时登记、回显时忽略，当前值匹配时清空，外部 query 才覆盖 | suite B5 |
| 19 | 浏览周不写回 URL，刷新/分享丢周次；若用 push 会污染返回栈 | 新增 `syncWeekQuery(week)`：复制 `route.query` 保留其他参数，写入 `week: String(week)`，统一用 `router.replace`（不 push） | suite B6 |
| 20 | 「回到本周」只改本地状态，URL 仍留旧 `?week` | `goCurrentWeek()` 置 `browsingWeek = null` 并 `syncWeekQuery(null)`，删除 `week` 参数恢复跟随真实孕周 | suite B8 |
| 21 | 左右按钮只有固定「上一周/下一周」aria-label，不知道目标周，边界也没说明 | `prevWeekLabel` / `nextWeekLabel` 输出 `上一周：第 N-1 周` / `下一周：第 N+1 周`，边界分别提示「已是第 4 周（最早一周），没有上一周」「已是第 40 周（最后一周），没有下一周」；`aria-label` 与 `title` 共用 | suite B10 |
| 22 | 导航按钮无 `type="button"`、无 `aria-controls`、无键盘快捷键声明 | 两个按钮补 `type="button"`、`aria-controls="wd-week-panel"`、`aria-keyshortcuts="ArrowLeft/ArrowRight"`；保留 4/40 边界禁用 | suite B11/B14 |
| 23 | 内容区与导航无显式关联 | 统计/科普/脚注统一包进 `<div id="wd-week-panel" class="wd-panel">`，与 `aria-controls` 对应 | suite B12/C19 |
| 24 | 只能点击或 Tab 到箭头按钮切换周 | `<nav class="wd-nav">` 增 `@keydown.left.prevent="shiftWeek(-1)"` / `@keydown.right.prevent="shiftWeek(1)"`，aria-label 注明「左右方向键可切换」 | suite B9 |
| 25 | 周数变化时读屏不播报 | `.wd-week-num` 加 `aria-live="polite"` + `aria-atomic="true"` | suite B13 |

### C. 语义 / 无障碍 / 样式（11 点）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 26 | 三块内容标题是 `<strong>`，无标题层级；section 与标题无关联 | 改 `<h2 id="wd-baby-title" class="wd-block-heading">宝宝变化</h2>` / `wd-mom-title` / `wd-tip-title`；三个 `<section>` 加 `aria-labelledby`；样式 `.wd-block-heading` 重置 margin | suite C3/C4 |
| 27 | 三个装饰 emoji（👶🤰💡）会被读屏念出来 | `.wd-block-icon` 全部加 `aria-hidden="true"` | suite C5 |
| 28 | 宝宝/妈妈要点列表无上下文名称 | 两个 `<ul class="wd-points">` 分别加 `aria-label="宝宝本周发育要点"` / `"妈妈本周变化要点"` | suite C6 |
| 29 | 统计卡没有列表语义 | `.wd-stats` 加 `role="list"` + `aria-label="本周发育参考数据"`，三个 `.wd-stat` 加 `role="listitem"`（`v-if="entry.weightText"` 保留） | suite C7 |
| 30 | 左右导航按钮 34×34，回到按钮 padding 2px×6px 且 12px 字，触控目标过小 | `.wd-nav-btn` 改 44×44；`.wd-back-btn` `min-height:44px`、13px、padding 6px 10px；内联链接/重试按钮同样保证 44px | suite C10/C15/C16 |
| 31 | 回到按钮文字色用 `var(--info-color)`（#4fb6e8 压白底对比度仅 2.29，不达标） | 改 `var(--info-ink)`（#17709b 压白底 5.49；深色主题 #9ad4ef / #1a1730 10.78），并加 `font-weight:600`、下划线、hover `--primary-color-hover` | suite C12 |
| 32 | 导航/回到/内联链接/重试按钮无可见焦点环 | 四个控件均加 `:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }` | suite C11 |
| 33 | 提示条/新控件配色未定义；需确保深色主题不漂移 | `.wd-notice--info` 用 `--bg-tint-blue` + `--text-secondary`，`--warn` 用 `--bg-tint-cream` + `--warning-ink`，整份样式无裸 hex/rgb | suite C14 |
| 34 | 导航按钮缩放过渡不尊重减少动效偏好 | 新增 `@media (prefers-reduced-motion: reduce)`：`.wd-nav-btn` 与 `.wd-retry-btn` 关过渡，active 不再 `scale(0.92)` | suite C13 |
| 35 | 统计区用 flex + `flex:1` + `min-width:140px`，换行时最后一行卡片被拉宽、列宽不齐 | 改 `display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr))`，移除 `.wd-stat` 的 `flex:1` | suite C8 |
| 36 | 统计标签与脚注 11px 偏小；脚注多段无间距 | `.wd-stat-label` 11→12px；`.wd-footnote` 11→12px、line-height 1.65、`p { margin:0 }`、纵向 gap 6px | suite C9/C19 |

## 二、改前 / 改后证据

- 文件：`frontend/src/views/WeeklyDetailView.vue` 修前 **7,395 B / 266 行 / LF**；修后 **18,428 B / 590 行 / LF / CR=0**，sha256 `B48B4835EAF587D05193D4B45BD28925DB44B9FFB151DCD2C38641B963B98E87`。
- 新套件：`tools/verify/verify_weekly_detail.js` **22,446 B / 348 行 / LF / CR=0**，sha256 `2708048DA16198DE9B3016765115B0AEBCF7FA2C7C7BBDC5C8B4A81065BE3898`；53 条断言（A 状态口径 19、B query/导航 15、C 语义/样式 19）。
- **Red Check**：`PJ_WEEKLY_VUE=tools/verify/.tmp/p3-111-pre-WeeklyDetailView.vue node tools/verify/verify_weekly_detail.js` → **1 通过 / 52 失败**（exit 1；旧页只有「样式无裸 hex/rgb」之类 1 条通过）；修复版 → **53 通过 / 0 失败**（exit 0）。
- **Break Check**：向修复版副本注入 10 处回退（关 loading 分支、关 error 分支、`parseWeekQuery` 改 `/^\d+$/`、watch 依赖改 `() => null`、补回 `watch(currentRealWeek)`、`isCurrentWeek` 改回 `browsingWeek === null`、脚注改回「21 周及以前为头臀长」、回到按钮改回 `--info-color`、导航按钮改回 34px、h1 文案改「孕周详情」）→ **42 通过 / 11 失败**（exit 1；第 3 处回退同时击中 B1/B2 两条，其余 9 处各击中 1 条；逐条点名见 `tools/verify/.tmp/p3-111-break-run.txt`）；工作树修复版保持 53/0。
- **verify_template_vars**：PASS（35 个 `<script setup>` 组件 / 3301 条模板表达式）。
- **verify_fetal_dev_data**：120 通过 / 0 失败（含旧脚注反例护栏）。
- **verify_state_block**：49 通过 / 0 失败。
- **verify_week_text**：39 通过 / 0 失败。
- **@vue/compiler-sfc**：`parse` + `compileTemplate` 通过（template 12,091 chars，0 error）。
- **verify_frontend_types**：vue-tsc 退出码 2，唯一错误仍是并行在途基线 `src/components/settings/AuditCard.vue(14,52) TS2322`；本页无新增类型错误。
- **gate**：私有 index 4 文件 `node tools/verify/gate.js --staged` exit 0 —— **8/8 套件全绿 212 项**（verify_template_vars、verify_render 15 页 42s、verify_week_text 39、verify_stable_list_keys 3、verify_state_block 49、verify_harness_discipline 71/0/1 skip、verify_inflight_baseline 42、verify_rule_coverage 8/8）；`verify_frontend_types` FAIL(1) 为在途基线 `AuditCard.vue(14,52) TS2322`，已登记基线不拦截；新套件因 `tools/verify/rules.js` / `run_all_suites.js` 并行脏未碰而未进规则表，已手跑 53/0。

## 三、Not run 与遗留

- **Not run**：`npm run build` / 全量回归 / 打包部署（并行在途期禁构建）；真机与手机 WebView 实测（阶段 B 统一验收）；`verify_render` 跑的是既有 `app/ui` 构建产物，不含本轮源码改动 —— 补验条件：下次构建后打开 `#/weekly-detail`，核对 ① 6 种档案态（加载/失败/空/缺孕周/备孕/过期）；② `?week=18` 刷新/分享、浏览器前进后退、回到本周删 query；③ Dashboard `?week=当前周` 不显示「回到本周」且显示「本周」角标；④ 键盘左右键、焦点环、44px 触控目标与「本周」角标；⑤ 脚注 4~6/7~21/22 周口径与免责声明。
- **遗留**：① `verify_weekly_detail.js` 尚未登记进 `tools/verify/rules.js` / `run_all_suites.js`（两文件并行在途，待收束后补登记）；② `usePregnancyStore.fetchActivePregnancy` 没有「首次已成功拉取」标记，直接刷新进入本页若预取尚未结束会短暂走 loading 态（StateBlock 已给明确加载文案，不误报未设置）；③ `pregnancyjournal-apk` 的 `WeeklyDetail.kt` 文案/交互副本属 :40 任务范围，未改。