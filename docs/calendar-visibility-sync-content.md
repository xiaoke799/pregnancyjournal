# 日历 / 记录项管理 / 同步冲突弹窗组件族打磨记录（P3-114，2026-12-23）

范围：`frontend/src/utils/calendar.ts`（新增）、`frontend/src/utils/gestational.ts`、`frontend/src/utils/custom-record.ts`、`frontend/src/components/calendar/MonthCalendar.vue`、`frontend/src/components/record/MiniCalendar.vue`、`frontend/src/components/record/RecordVisibilityDialog.vue`、`frontend/src/components/sync/ConflictResolveDialog.vue`、`app/server/node/services/gestational-calculator.js`、`tools/verify/verify_calendar_dialogs.js`（新增）。共 48 个打磨点。

## 取证

- **孕周分期边界前后端不一致**：`gestational.ts` 两处 calculate 与 `gestational-calculator.js` 的 `getTrimester` 都用 `weeks >= 13` / `w < 13` 切孕中期，导致孕 13 周整周（13+0~13+6）被标成孕中期；而 `FoodSafetyCard.vue` 标签（0~13+6 周）、`DietView.vue` 的 `currentStage (w <= 13)` 与导出 CSV 分期（1–13 / 14–27 / 28 起）都按 14 周整进入孕中期。依《孕前和孕期保健指南（2018）》早期妊娠 ≤13 周+6、中期 14~27 周+6、晚期 ≥28 周，统一到 14 周口径。
- **MonthCalendar**：日期格是 `<div @click>`，无键盘/读屏语义、无 aria-label/当前日期/选中态；`v-for` 用 index 当 key；前后月填充格固定 `hasCheckup/hasRecord = false`，但阶段色却照常上色，视觉割裂；非法 `currentMonth` 会产出 `Invalid Date`；导航/日期格无 type=button、无 44px 触控与 focus-visible；无图例、非本月 opacity 0.3、颜色硬编码（`#FF4D4F`/`#52C41A`/`white`）未走令牌/深色。
- **MiniCalendar**：`getStageForDate` 自己重写一套阶段判断，且 `due_date` 非空但非法时不会回退 LMP；同一档案改预产期/末次月经不重算 `stageDates`（只 watch id）；`dailyRecordApi.list(pid, { page: 1, page_size: 365 })` 会被后端 `paging.js maxSize=200` 静默截到 200，孕期早段记录点丢失；`Promise.allSettled` 失败被完全吞掉、无请求序号、切档案不清旧标记；`currentMonth` 存今天日期，3 月 31 日前后切月会漂移成 3 月 28 日；`week_start` 脏值/非法日期会产出 Invalid Date。
- **管理记录项 / custom-record**：`loadCustomRecordTypes` 对非 0 code 与网络异常都是静默（空 catch），弹窗无法区分「读取中 / 读取失败 / 真的没有」；`confirmRemove` 失败把错误写进 `formError`，但 `formOpen` 此时为 false，错误区被卸载，用户看不到删除失败原因；关闭弹窗不清 `removing`/草稿/报错；表单不是 form、不能回车提交；保存/删除无 try/finally 与防重入；图标/类型按钮无 aria-pressed；`normalizeType` 对颜色字符串不校验就拼进 style；触控尺寸与对比度不足。
- **ConflictResolveDialog**：`created_at` 直接用 `.replace('T',' ').slice(0,16)` 展示，SQLite 无时区 UTC 时间被当本地时间显示（CS-15）；`load()` 无请求序号；`busy` 仅按 `${id}:${resolution}` 比较，两个按钮/两条冲突可并发提交且先返回者清空 busy；`client_is_delete` 在 `!server_exists` 之前命中，两边都已删除也显示「服务器上它已经被改过」；操作按钮无逐行 aria-label、表格无 scope/aria-label、窄屏无横向滚动；触控、角色状态与硬编码边框未达标。

## 逐点表

| # | 范围 | 打磨点 | 证据 / 收尾 |
|---|---|---|---|
| 1 | gestational.ts | 两处 calculate 的孕中期边界 `weeks >= 13` → `weeks >= 14`（孕 13+0~13+6 归孕早期） | A1/A2；行为 A6–A11；Break B01 |
| 2 | gestational-calculator.js | `getTrimester` 同步 `w < 14` 早孕 / `< 28` 中孕，与前端/导出统一并注明依据 | A4/A19–A25；Break B02 |
| 3 | gestational.ts | 新增 `pregnancyStageLabelOn(target, lmp, due)`：due 优先、非法 due 回退 LMP、两边非法返回空、LMP+280 标预产期、42 周+6 截断 | A3/A6–A18 |
| 4 | calendar.ts | 新增纯函数 `buildMonthGrid / normalizeMonthStart / shiftMonth / formatMonthTitle / describeCalendarDay` | B1、B5–B20 |
| 5 | calendar.ts | 月份以 1 日为基准加减，修 31 日→2 月→3 月 28 日漂移；非法月份回退当前月 | B2–B4、B11–B12；Break B03 |
| 6 | calendar.ts | 月历固定 42 格、36 个月（2024–2026）逐月验证，日期唯一且合法 | B5–B9、B19 |
| 7 | calendar.ts | 前后月填充格同样按日期集合标产检/记录/阶段；非法日期过滤 | B14–B17；Break B04 |
| 8 | calendar.ts | 读屏文案包含年月日/星期/今天/阶段/产检/记录/已选中/非本月 | B18 |
| 9 | MonthCalendar.vue | 复用 calendar.ts 纯函数与类型，组件不再自己算 42 格 | C1–C4 |
| 10 | MonthCalendar.vue | 日期格 `:key` 从 index 改为 `day.date` 稳定 key | C6；Break B05 |
| 11 | MonthCalendar.vue | 日期格由 `div` 改原生 `<button type="button">`，可 Tab/回车/空格操作 | C7；SFC compile OK |
| 12 | MonthCalendar.vue | 日期格绑定 aria-label / aria-current="date" / aria-pressed | C8 |
| 13 | MonthCalendar.vue | 前后月按钮补 type=button/aria-label/title；月份标题改 `h3` + aria-live=polite | C9–C10 |
| 14 | MonthCalendar.vue | weekday-row 与日期数字 aria-hidden，读屏不再重复念 | C11–C12 |
| 15 | MonthCalendar.vue | 阶段类按 `day.stage` 切换；新增 6 项图例（产检/记录/孕早中晚/预产期），装饰点 aria-hidden | C13–C14 |
| 16 | MonthCalendar.vue | 今天/产检/记录/阶段/预产期色改令牌；补深色主题阶段底与 today 优先级；无裸 hex | C17 |
| 17 | MonthCalendar.vue | 非本月 opacity 0.3→0.55；字号 ≥12px；selected 2px outline；focus-visible | C16、C18–C20 |
| 18 | MonthCalendar.vue | 导航与日期格 44px（含移动端）；prefers-reduced-motion 关闭过渡 | C15、C20 |
| 19 | MiniCalendar.vue | 阶段判断收口 `pregnancyStageLabelOn`，删除本地重复 `getStageForDate`；切月走 `shiftMonth` | D1–D3、D13 |
| 20 | MiniCalendar.vue | due_date 非法回退 LMP、LMP+280 预产期、超过 42 周+6 / 早于 LMP 不着色 | A16–A18、D1 |
| 21 | MiniCalendar.vue | 新增 watch `[due_date, last_period_date]`，同档案改日期也重算阶段着色 | D14；Break B08 |
| 22 | MiniCalendar.vue | 记录分页 `RECORD_PAGE_SIZE=200` + `MAX_RECORD_PAGES=20`，按 total 循环取全；替代会被夹到 200 的 365 单页请求 | D4–D6；Break B06 |
| 23 | MiniCalendar.vue | 触达页数上限或 total 对不上显式抛错，不静默截断 | D7 |
| 24 | MiniCalendar.vue | 记录日期 Set 去重并只收合法日期；自定义产检日期 normalizeDateList 校验去重 | D8、D17 |
| 25 | MiniCalendar.vue | `requestSeq` 请求序号丢弃过期响应 | D9；Break B07 |
| 26 | MiniCalendar.vue | 无档案与取数前 `clearDates()`，切档案不残留旧标记 | D10 |
| 27 | MiniCalendar.vue | 三项请求失败分类记录（产检排期/自定义产检/记录日期），失败原因与「可能不完整」提示可见 | D11、D19 |
| 28 | MiniCalendar.vue | 加载态 `aria-busy` + role=status；失败态 role=alert + 可重试 | D12、D18 |
| 29 | MiniCalendar.vue | `currentMonth` 初始化为月初，prev/next 只走 shiftMonth | D13 |
| 30 | MiniCalendar.vue | 保留无效 LMP fallback；`week_start` 仅有限数字参与计算；估算日期 isValid 才入集合 | D15–D16 |
| 31 | custom-record.ts | 新增并导出 `customRecordTypesLoading` / `customRecordTypesError`；load 开始清错置 loading，finally 复位 | E1–E2、E41–E42 |
| 32 | custom-record.ts | 非 0 code 与网络异常写入 error（不再静默/空 catch），失败保留已有列表 | E3–E4、E39–E40；Break B10 |
| 33 | custom-record.ts | `normalizeType` 颜色只接受 6 位十六进制色，非法回退 `#0ea5e9`；空图标回退默认 | E5、E37–E38 |
| 34 | RecordVisibilityDialog.vue | 弹窗读取 loading/loaded/error；加载中独立 role=status；失败独立 role=alert + 重试 `loadCustomRecordTypes(true)` | E6–E8 |
| 35 | RecordVisibilityDialog.vue | 空态条件排除 loading 与 error，失败不再伪装成「还没有自定义记录项」 | E9 |
| 36 | RecordVisibilityDialog.vue | 删除确认新增独立 `removeError` role=alert；失败保留 `removing` 可重试，取消清错 | E11–E12；Break B09 |
| 37 | RecordVisibilityDialog.vue | 关闭弹窗 `resetTransient()` 清草稿/编辑/删除确认/报错；savingCustom 期间 mask 不可关 | E13、E18 |
| 38 | RecordVisibilityDialog.vue | 编辑表单改 `<form @submit.prevent>`，保存 `type=submit` 支持回车，取消 `type=button` | E16；SFC compile OK |
| 39 | RecordVisibilityDialog.vue | 表单错误 role=alert + id，输入 aria-invalid/aria-describedby；新建/编辑后聚焦名称输入 | E17、E21 |
| 40 | RecordVisibilityDialog.vue | 保存/删除/开关/分组/新建/编辑/图标操作均有 savingCustom 防重入；submitEdit/confirmRemove try/finally 复位 | E14–E15、E18 |
| 41 | RecordVisibilityDialog.vue | 图标/类型按钮 aria-pressed；装饰 emoji 容器 aria-hidden；分区改 h3 + aria-labelledby；计数 aria-live；meta title 完整 | E19–E20、E22；Break B14 |
| 42 | RecordVisibilityDialog.vue | 自定义行 flex-wrap、窄屏单列；触控 44px、focus-visible、字号 ≥12px、颜色令牌（危险按钮 error-ink + text-inverse） | E23–E26 |
| 43 | RecordVisibilityDialog.vue | `parseOptions` 与 `customMetaText` 行为抽测（中英文逗号/顿号/换行、去重、空串、单位拼接） | E27–E34 |
| 44 | ConflictResolveDialog.vue | `created_at` 走 `parseServerTime` 本地格式化，空/非法显示「时间未知」；删掉 UTC 原样 slice | F1–F7；Break B11 |
| 45 | ConflictResolveDialog.vue | `load()` 加请求序号；关闭弹窗递增让在途响应作废 | F8 |
| 46 | ConflictResolveDialog.vue | `busy` 单飞守卫 `if (busy.value) return`；按钮 disabled=!!busy + aria-busy；busy 时 mask 不可关 | F9–F10；Break B13 |
| 47 | ConflictResolveDialog.vue | 两边都删除单独文案（不再误报服务器改过）；`clientActionLabel/serverActionLabel` 区分动作；按钮逐行 aria-label | F11–F12；Break B12 |
| 48 | ConflictResolveDialog.vue | 表格 aria-label + scope=col + 横向滚动；加载/错误/空态 role 与重试原生 44px；错误文案过滤 JS 内部异常、res 判空；移除 NButton、颜色令牌、44px/focus-visible | F13–F19；SFC compile OK |

## 验证记录

- **新套件** `node tools/verify/verify_calendar_dialogs.js`：**145 通过 / 0 失败**（exit 0）。含前端 `gestational.ts` / `calendar.ts` / `custom-record.ts` esbuild CJS 行为抽测、后端 `getTrimester` 行为、`parseOptions`/`customMetaText`/`formatConflictTime` 抽测。
- **Red Check**：8 个环境变量指向修前备份（`calendar.ts` 修前不存在，按缺失处理）→ **7 通过 / 91 失败**（exit 1），日志 `tools/verify/.tmp/p3-114-red-run.txt`。
- **Break Check**：逐条注入 14 处回退（分期 13 周、后端 w<13、月份漂移、前后月不标点、key 下标、page_size 365、去请求序号、去 due/LMP watch、删除报错区、网络失败静默、时间不走 parseServerTime、删除提示合并、去 busy 守卫、去 icon aria-pressed）→ **14/14 全部被捕获**（逐条 exit 1），日志 `tools/verify/.tmp/p3-114-break-run.txt`。反例副本放在目标文件同目录的临时隐藏文件并立即删除，避免相对 import/require 失效造成假捕获。
- **SFC 编译**：`@vue/compiler-sfc` parse + compileScript + compileTemplate 4/4 OK（`tools/verify/.tmp/p3-114-compile-check.js`）。
- **既有套件**：`verify_state_block` 49/0、`verify_record_entrypoints` 261/0、`verify_naive_vmodel` 23/0、`verify_dark_mode` 13/0、`verify_stable_list_keys` 3/0。`probe_boundary_conditions` 229/1，唯一失败为并行在途脏文件 `app/server/node/routes/contraction.js` 的 `end_time` COALESCE 断言（非本任务文件、未触碰）；本轮日历/孕周相关断言（含无效 LMP 不产 Invalid Date）均通过。
- **gate 私有 index**：见本次提交 body（范围为本轮 11 个文件）。

## Not run

- `npm run build` / 全量回归 / 打包 / 真机与手机 WebView 实测：并行在途期按约定禁构建，留待阶段 B 统一补验。补验条件：构建后打开首页/记录页查看 MiniCalendar 与 MonthCalendar（前后月标记、今天/选中、图例、键盘 Tab/Enter、切月不漂移、失败重试），打开记录页/统计页管理记录项（加载中、失败重试、删除失败提示、回车保存、44px 触控），打开设置页同步冲突弹窗（本地时间展示、单条处理中禁用、两边都删除文案、窄屏横向滚动）。
- `verify_frontend_types` 全量类型检查在 gate 中如实记录；本轮 4 个 SFC 已通过 compiler-sfc 编译。

## 遗留

- 全项目并行在途脏文件较多，本轮仅改自己 11 个 clean/新增文件；未触碰 `pregnancyjournal-apk`、`tools/verify/rules.js`、`run_all_suites.js`、`CHANGELOG.md`。
- 新套件暂未挂进 `tools/verify/rules.js` / `run_all_suites.js`（并行脏，待收束时补挂并跑全量）。
- 阶段 B 启动条件仍未满足：`docs/open-findings.md` 仍有 APK/真机/产品决策等 open 项。