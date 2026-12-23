# 用药 / 营养补充计划组件族打磨记录（P3-115，2026-12-23）

范围：`app/server/node/services/dose-plan-service.js`、`app/server/node/routes/dose-plan.js`、`frontend/src/utils/dose.ts`、`frontend/src/components/dose/DoseTodayCard.vue`、`tools/verify/verify_dose_family.js`（新增）。共 54 个打磨点。

产品口径沿用「记录 / 提醒」定位，不做诊断与用药建议；用药计划只按用户录入的医嘱方案展示与提醒。真源文件 `DosePlanView.vue`、`RecordView.vue`、`StateBlock.vue` 本轮 mtime 异常新（疑似并行会话在途），仅只读确认兼容性，未触碰。

## 取证

- **服务层日期口径不严格**：`parseLocalDate` 直接 `new Date(y, m-1, d)`，`2026-02-30` 会被 JS 滚成 3 月 2 日；`daysBetween` 对非法日期返回 0，正好被隔天方案当成「今天」；`localDateOf` 直接 `slice(0,10)` 处理带 `Z`/`+08:00` 的 ISO 时间，也没有区分纯日期是否真实存在。
- **服务层 due 判定会放行脏数据**：`isPlanDueOn` 用 `frequency === 'weekdays' / 'interval2' / else 每天` 分支，未知频率直接冒充每天；`start_week: 'abc'` 经 `Number()` 得 NaN，`week < NaN` 为 false 直接放行；隔天无有效锚点时旧实现 `anchor = start_date || localDateOf(created_at) || date`，差值恒 0 ⇒ 每天都 due；`weekdays` 只过滤 `1..7` 但不去重排序，1.5 等小数/重复项原样进入展示。
- **服务层孕周判定会静默失效**：`gestationalWeekOn` 只查 `last_period_date`，档案只有预产期或 LMP 非法时 `calculateGestationalAge` 返回 `valid:false, weeks:0`，旧实现直接返回 0 周，导致起止孕周约束错误生效；非法日期同样返回 0 周。
- **路由入参校验宽松**：`normDate` 只做正则再 `slice(0,10)`，`2026-02-30`/`2026-13-01`/带时间串都能落库；`reminder_times` 对混合非法项（如 `['08:00','25:99']`）只静默丢掉非法项；`weekdays` 对 1.5、8 静默过滤；`is_enabled: '0'` 被 truthy 当启用、`'abc'` 也被当启用；`/dose-today` 与 `/dose-checkins` 传非法 `date` 静默回落今天。
- **路由区间/更新/打卡缺口**：POST 隔天自动补锚后没有再校验 `start_date <= end_date`；PUT 在判断空 body 前先给隔天补 `start_date`，空 PUT 会偷偷改锚点；PUT 只改区间一半时不与旧另一半合并校验；`/dose-checkins` 不判断方案当天是否该服（停用/未到孕周/非指定星期都能打卡）；重复打卡文案不分今天与历史日期；DELETE 不存在的方案也返回成功。
- **前端展示兜底漂移**：`kindLabel` 未知种类显示「营养补充」，与后端 `KIND_LABEL[p.kind] || '其它'` 不一致；`frequencyLabel` 未知频率显示「每天」，会把脏数据说成每天服药；今日卡片副标题不展示具体星期，空提醒时间会留下孤立分隔点；打卡按钮读屏文案只有药名，没有种类、剂量、频次与动作。
- **DoseTodayCard 状态机与无障碍缺口**：整卡 `v-if="loaded"`，无档案/加载中/失败都像「空卡片」；接口返回非数组或畸形 items 被当空态；切档案/并发刷新无请求序号，旧响应会覆盖新档案；`toggle` 无请求中禁用与 `aria-busy`，快速连点可重复提交；无进度条语义、无失败重试按钮、emoji 未对读屏隐藏、触控目标不足 44px。

## 逐点表

| # | 范围 | 打磨点 | 证据 / 收尾 |
|---|---|---|---|
| 1 | dose-plan-service.js | 新增导出 `toPlainArray`：数组/JSON 数组→数组，空值→`[]`，非数组→`null` | 套件 1、路由 4（非数组提醒时间/周几被拒） |
| 2 | dose-plan-service.js | 新增导出 `isValidDateStr`：与 `config.isValidDate` 同判据，严格 `YYYY-MM-DD` 真实日历校验 | 套件 1（含 2028 闰日 / 2026-02-30） |
| 3 | dose-plan-service.js | 新增导出 `isValidTimeStr`：严格 `HH:mm`（00:00~23:59） | 套件 1；路由混合时间拒绝 |
| 4 | dose-plan-service.js | 新增导出 `parseWeekday`：只接受 1~7 整数，拒绝 1.5 / 0 / 8 / true / 空串 | 套件 1；路由 weekdays 拒绝 |
| 5 | dose-plan-service.js | 新增导出 `normalizeWeekdayList`：过滤非法、去重、周一→周日排序 | 套件 1/3；GET /dose-plans 读回归一 |
| 6 | dose-plan-service.js | `parseLocalDate` 严格校验日期，非法返回 Invalid Date，不再自动滚月 | 套件 1 `isValidDateStr` + weekdays 边界；Break svc-days-invalid-zero |
| 7 | dose-plan-service.js | `daysBetween` 改 UTC 零点相减，非法日期返回 `null`（不再返回 0） | 套件 1；Break svc-days-invalid-zero |
| 8 | dose-plan-service.js | `localDateOf` 支持纯日期校验、带 `Z` / `+08:00` ISO 时间；非法纯日期返回空串 | 套件 1 五条 localDateOf |
| 9 | dose-plan-service.js | `gestationalWeekOn` 同时查询 `last_period_date, due_date`，LMP 缺失/非法时用 `calculateLmpFromDueDate` 回退 | 套件 3（只填预产期仍算 20 周）；路由只填预产期打卡校验 |
| 10 | dose-plan-service.js | `gestationalWeekOn` 检查 `calculateGestationalAge(...).valid`，非法 LMP/日期返回 `null` 而非 0 周 | 套件 3；Break svc-gest-invalid-zero |
| 11 | dose-plan-service.js | `isPlanDueOn` 对非法日期直接 `false`（不再让脏 date 进入比较） | 套件 2；Red Check |
| 12 | dose-plan-service.js | `isPlanDueOn` 对非法 `start_date / end_date` 返回 `false` | 套件 2 |
| 13 | dose-plan-service.js | `isPlanDueOn` 对非有限 `start_week / end_week` 返回 `false` | 套件 2；Break svc-week-nan-skip |
| 14 | dose-plan-service.js | `isPlanDueOn` 未知 frequency 返回 `false`，不再冒充每天 | 套件 2；Break svc-unknown-freq-daily |
| 15 | dose-plan-service.js | 隔天锚点仅认合法 `start_date` 或 `localDateOf(created_at)`，两者皆无有效值返回 `false`（删掉 `|| date` 每天兜底） | 套件 2 两条无锚断言；Break svc-interval2-no-anchor-true |
| 16 | dose-plan-service.js | 隔天有效锚点保持 UTC 跨日按本地锚点 + 奇偶间隔判定（1010101） | 套件 2；既有 verify_dose_rules 17/0 |
| 17 | dose-plan-service.js | 每周指定空/归一为空返回 `false`；周几列表用 `normalizeWeekdayList` 去重排序过滤 | 套件 2/3 |
| 18 | dose-plan-service.js | `buildTodayList` 输出归一化 `weekdays`（整数、去重、排序） | 套件 3；Break 前端 normalizeWeekdays 排序 |
| 19 | routes/dose-plan.js | 新增 `resolveDateParam`：`GET /dose-today`、`POST/DELETE /dose-checkins` 传非法日期/非字符串不再静默回落今天，返回 1001 | 套件 4 四条日期入参；Break route-date-fallback-today |
| 20 | routes/dose-plan.js | `normDate` 改用严格 `config.isValidDate`，拒绝 2 月 30 日、13 月、带时间串与任意字符串 `slice` | 套件 4 四条非法日期 + 闰日通过 |
| 21 | routes/dose-plan.js | 新增 `normReminderTimes`：混合非法项整体拒绝（不静默丢项）、去重排序、最多 6 个、空值回退默认 `08:00` | 套件 4；Break route-mixed-times-skip |
| 22 | routes/dose-plan.js | 新增 `normWeekdays`：拒绝非数组/非整数/越界（1.5、8、'x'、非法 JSON），合法项去重排序 | 套件 4；Break route-weekdays-filter |
| 23 | routes/dose-plan.js | 新增 `normEnabled`：`'0'` 正确存 0，`'abc'` 拒绝（旧实现 truthy 一律启用） | 套件 4；Break route-enabled-string-0 |
| 24 | routes/dose-plan.js | POST 隔天自动补锚后再次校验 `start_date <= end_date`（结束日期早于今天被拒） | 套件 4；Break route-post-interval-end |
| 25 | routes/dose-plan.js | PUT 先校验 `Object.keys(values).length` 再补隔天锚点，空 PUT 不再偷写 `start_date` | 套件 4 两条 `PUT {}`（含无区间冲突旧方案）；Break route-put-empty-allowed |
| 26 | routes/dose-plan.js | PUT 本次日期与旧另一半合并校验日期区间，禁止只改一半造成区间翻转 | 套件 4；Break route-put-range-bypass |
| 27 | routes/dose-plan.js | PUT 本次孕周与旧另一半合并校验 `start_week <= end_week` | 套件 4 两条孕周部分更新 |
| 28 | routes/dose-plan.js | PUT 每周指定按改后频率合并旧 `weekdays` 判空，保留既有拒绝语义 | 套件 4；既有 verify_path_guard 回归 |
| 29 | routes/dose-plan.js | `GET /dose-plans` 返回 `normalizeWeekdayList` 归一后的 `weekdays` | 套件 4 脏星期读回归一 |
| 30 | routes/dose-plan.js | POST 打卡查整行方案并校验 `isPlanDueOn(plan, d, gestationalWeekOn(...))`，非当 due/停用方案拒绝 | 套件 4 两条非当 due；Break route-checkin-due-guard |
| 31 | routes/dose-plan.js | 打卡按预产期反推孕周后判定未到孕周拒绝 | 套件 4 pg-due-only 用例 |
| 32 | routes/dose-plan.js | 重复打卡文案区分今天/历史日期：「今天已经打过卡了」/「该日期已经打过卡了」 | 套件 4 两条重复；Break route-dup-msg-today |
| 33 | routes/dose-plan.js | DELETE 撤销前校验方案存在，不存在返回 1001（不再假成功） | 套件 4；Break route-delete-no-plan-check |
| 34 | routes/dose-plan.js | POST catch 保留原始错误给 server.js 脱敏中间件，并注释 t13_error_sanitize 探针依赖 | 既有 t13 语义保留（见验证记录） |
| 35 | utils/dose.ts | `kindLabel` 未知种类改回「其它」，与后端 `KIND_LABEL[p.kind] || '其它'` 同口径 | 套件 5；Break util-kind-fallback |
| 36 | utils/dose.ts | 新增 `normalizeWeekdays` 纯函数（1~7 整数过滤、去重、排序） | 套件 5；Break util-weekdays-unsorted |
| 37 | utils/dose.ts | 新增 `weekdaysLabel`：输出「周一、周三、周五」，空/非法返回空串 | 套件 5 |
| 38 | utils/dose.ts | `frequencyLabel` 未知频率返回「按医嘱」（不再误显示每天），空频率仍默认每天 | 套件 5；Break util-freq-unknown-daily |
| 39 | utils/dose.ts | `frequencyLabel('weekdays', weekdays)` 展示具体星期，缺星期回退「每周指定」 | 套件 5 |
| 40 | utils/dose.ts | 新增 `doseScheduleText`：提醒时间（空显示「未设置提醒时间」不留孤立点）· 非 daily 频率 · 备注 | 套件 5；Break util-empty-times-dot |
| 41 | utils/dose.ts | 新增 `doseItemAriaLabel`：含种类/名称/剂量/日程/当前状态与点击动作，未知种类兜底 | 套件 5 两条读屏断言 |
| 42 | utils/dose.ts | 导出 `DoseDisplayItem` 接口，统一展示字段类型 | esbuild CJS 打包 + vue-tsc（无本轮文件错误） |
| 43 | DoseTodayCard.vue | 根改 `<section v-if="hasProfile" aria-labelledby="dose-card-title">` + `<h3 id="dose-card-title">`，无档案隐藏整卡 | 套件 6 静态；SFC compile |
| 44 | DoseTodayCard.vue | 新增加载态 `role="status"`「正在读取今日用药…」与 `aria-busy` | 套件 6 |
| 45 | DoseTodayCard.vue | 新增失败态 `role="alert"` + 原生 44px「重试」按钮绑定 `load`，错误优先于空态 | 套件 6 |
| 46 | DoseTodayCard.vue | 失败文案展示服务端可读原因，空原因保留通用兜底 | 套件 6 两条 |
| 47 | DoseTodayCard.vue | 接口响应校验 `Array.isArray(raw)` 且每项有字符串 id，畸形响应判失败不伪装空态 | 套件 6 |
| 48 | DoseTodayCard.vue | 新增 `loadSeq` 请求序号：过期响应丢弃，`toggle` 捕获/清理按同一 seq 生效，卸载递增作废在途请求 | 套件 6；Break card-seq-removed |
| 49 | DoseTodayCard.vue | 无档案/切档案重置 `items/busy/loadError` 与 `hasProfile`，避免旧档案数据残留 | 套件 6 |
| 50 | DoseTodayCard.vue | 打卡按钮绑定 `:disabled="!!busy[it.id]"`、`:aria-busy`、`:aria-pressed`、`:aria-label="doseItemAriaLabel(it)"` | 套件 6；Break card-aria-label-simple |
| 51 | DoseTodayCard.vue | 进度条补 `role="progressbar"`、aria-valuemin/max/now 与 label；计数补 aria-live + aria-label；emoji aria-hidden | 套件 6 |
| 52 | DoseTodayCard.vue | 副标题走 `doseScheduleText(it)`；种类标签 `it.kind_label || kindLabel(it.kind)` 兜底 | 套件 6 |
| 53 | DoseTodayCard.vue | 打卡项/管理链接/空态链接/重试按钮全部 ≥44px 且补 focus-visible | 套件 6；Break card-touch-32 |
| 54 | DoseTodayCard.vue | 徽章字号 12px、`overflow-wrap:anywhere`、`font-variant-numeric: tabular-nums`、`prefers-reduced-motion` 关闭过渡 | 套件 6 样式断言 |

## 验证记录

- **新套件** `node tools/verify/verify_dose_family.js`：**163 通过 / 0 失败**（exit 0）。包含：服务层纯函数/sql.js 内存假库 + express 真实 HTTP 路由行为、前端 `utils/dose.ts` esbuild CJS 行为、`DoseTodayCard.vue` 静态断言与 `@vue/compiler-sfc` parse/compileScript/compileTemplate。
- **Red Check**：4 个环境变量指向修前备份（放在目标目录同层临时隐藏文件以保持相对 require）→ **53 通过 / 110 失败**（exit 1），日志 `tools/verify/.tmp/p3-115-red-run.txt`。
- **Break Check**：22 处单点退化注入（服务层 5：非法天差返回 0 / 未知频率放行 / 孕周非法归 0 / 非数值孕周跳过 / 隔天无锚放行；路由 10：非法日期回落今天 / 混合提醒时间丢项 / 浮点周几过滤 / `'0'` 启用错 / POST 补锚二次校验去掉 / 空 PUT 放行 / PUT 跨字段区间绕过 / 打卡 due 守卫去掉 / DELETE 存在性检查去掉 / 重复打卡文案合并；前端工具 4：未知种类兜底 / 未知频率每天 / 空时间孤立点 / 星期不排序；组件 3：读屏文案简化 / 触控 32px / load 过期 guard 去掉）→ **22/22 全部被捕获**（逐条 exit 1），日志 `tools/verify/.tmp/p3-115-break-log.txt`。
- **既有套件**：`verify_dose_rules` **17/0**、`verify_dose_plan`（真后端 E2E）**33/0**、`verify_dose_push` **16/0**、`probe_timezone_display` **48/0**，均 exit 0。
- **前端类型检查** `verify_frontend_types`：0 通过 / 1 失败，唯一错误为并行在途基线 `src/components/settings/AuditCard.vue(14,52): error TS2322`（与本轮 4 文件无关；本轮 SFC 编译通过）。
- **gate 私有 index**：见本次提交 body。

## Not run

- `npm run build` / 全量回归 / 打包 / 真机与手机 WebView 实测：并行在途期按约定禁构建（工作区有 140+ 并行脏文件，阶段 A 未进入真机阶段），留待阶段 B 统一补验。补验条件：构建后打开用药计划页/记录页今日用药卡，核对加载中/加载失败重试/空态三态、提醒时间与星期展示、打卡/撤销禁用态、键盘与读屏操作、44px 触控、深色主题。
- 既有 `t13_error_sanitize.js` 本轮未直接运行；保留 `POST /dose-plans` catch `error.message` 语义与注释，避免破坏其孤儿 pregnancy_id 外键错误探针（阶段 B / 收束全量时随 gate 全量补跑）。

## 遗留

- 新套件未登记进并行脏的 `tools/verify/rules.js` / `run_all_suites.js`（本轮未碰这两个文件，待收束补挂并跑全量）。
- `frontend/src/views/DosePlanView.vue`、`RecordView.vue`、`StateBlock.vue` mtime 异常新，按并行信号未改；DosePlanView 仍独立实现 `frequencyText`，未纳入 `utils/dose.ts` 的 `frequencyLabel`（后续在干净窗口再统一）。
- 阶段 B 启动条件仍未满足：`docs/open-findings.md` 仍剩 APK/真机/产品决策 open 项（P3-13/15/19/72/74/80/83/89/91/93/96/97/98/100/101/108/112 等）。