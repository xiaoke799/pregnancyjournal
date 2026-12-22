# 月子页 PostpartumView.vue 交互 / 状态 / 无障碍 47 点打磨（P3-107）

- 日期：2026-12-23（打磨轮 07:17）
- 对象：`frontend/src/views/PostpartumView.vue`（修前 27,483 B / 837 行 / LF）＋ `tools/verify/verify_postpartum.js`（修前 441 行）
- 修后：`PostpartumView.vue` 39,110 B / 1,115 行 / LF（无 BOM，sha256 `FFB117AD06AA4157EEE281BD9BE37AE79588BA03F5752E490FACC0630D3E3286`）；`verify_postpartum.js` 40,507 B / 567 行 / LF（sha256 `ED3A5EF2F95745F70A35321ED9086A30EF0946DE8B85BCAC7425B06FD98D6E0F`）
- 依据：`app/server/node/routes/postpartum.js`（`PUT /postpartum/records/:date` 逐字段 `checkField` 校验：体温 30–45℃、体重 20–300kg、睡眠 0–24h、疼痛 0–10 整数、备注 ≤500 字；未传字段 = 不改、传 null = 清空；PUT profile 拒绝未来分娩日期）、`frontend/src/stores/pregnancy.ts`（P3-106 新增 `loadError` 区分「真没档案」与「档案没拉到」）、`frontend/src/utils/postpartum.ts`（`postpartumDayIndex(delivery, date, serverToday)` 第三参传后端 today）、`StateBlock.vue`（加载/空/错三态组件，本项目禁用结构位置 emoji）、`docs/LESSONS.md` L-058（没档案 ≠ 没拉到）。
- 与 P3-94（月子文案医学口径）互补：本轮不动医学文案与分周提示（`verify_postpartum` J2 段的 14 条文案断言全部保持通过），只修交互、状态、竞态、无障碍与数据写入语义。

## 一、逐项打磨点（47 点）

| # | 修前问题（证据） | 修后 |
|---|---|---|
| 1 | 无档案空态是裸 `<div class="pp-empty">` + 结构 emoji `🌙`（安卓 WebView 强制反色会把彩色 emoji 变形，且与全站 StateBlock 体系不一致） | 改 `<StateBlock state="empty" icon="baby" text="还没有孕期档案" hint="…">` + 插槽里的「去设置里建一份档案 ›」；删除 `.pp-empty/.pp-empty-icon` 与 `🌙` |
| 2 | 档案拉取失败（网络/5xx）与「真没档案」都走同一空态，叫用户去建档（L-058 同类陷阱） | 无档案空态分支读 `pregnancyStore.loadError` 分开判断：失败显示 `state="error"`「孕期档案没能加载出来」+「重新加载」 |
| 3 | 首屏加载期间（`loading=true` 且无 summary）页面只渲染底部提示，主体空白 | 新增 `<StateBlock v-else-if="loading && !summary" state="loading" text="正在读取月子数据…" />` |
| 4 | 概览拉取失败时 `error` 只在「分娩信息卡 / 今日恢复卡」里渲染，而这两张卡都要求 `summary` 存在 → 失败时整页只剩提示，错误文案看不见也没有重试 | 新增页面级 `<StateBlock v-else-if="pageError && !summary" state="error" icon="inbox" text="月子数据没能加载出来" :hint="pageError">` + 重新加载按钮 |
| 5 | 已有数据时刷新失败没有可恢复提示 | 新增 `.pp-page-error`（`role="alert"`）顶部提示条 +「重试」，保留上次数据不整页变错误态 |
| 6 | 单个 `error` ref 被概览失败 / 分娩信息保存 / 单日读取 / 保存 / 删除共用，互相顶掉且渲染位置固定错位 | 拆成 `pageError`（概览级，顶部/错误态）、`profileError`（分娩信息卡内）、`formError`（恢复卡内）三个 ref |
| 7 | 挂载只调一次 `load`，概览失败/档案没拉到时没有统一重试入口 | 新增 `retryLoad()`：先补拉档案再 `load()`；初始挂载后「无档案 → 有档案」交给 `watch(currentPregnancy.id)` 负责，避免重试时重复打请求 |
| 8 | 没有监听当前档案变化：切换孕期档案后仍显示上一份档案的倒计时/记录 | 新增 `watch(() => pregnancyStore.currentPregnancy?.id)`：变化时 `resetPageState()` 再按新 id `load()` |
| 9 | 无清态函数，切档案时 `summary/selectedDate/currentRecord/表单/提示` 全残留 | 新增 `resetPageState()`：清 summary、三类错误、savedTip、showProfileEdit、confirmingDelete、recordLoading、currentRecord、selectedDate，`recordSeq++` 并 `applyRecord(null)` |
| 10 | `load()` 回包不校验档案是否已切走；失败时旧 summary 还留在页面（旧档案倒计时继续显示） | `load()` 捕获 `const id = pid.value`，`await` 后 `pid.value !== id` 直接丢弃；失败分支 `summary.value = null` 再写 `pageError` |
| 11 | 日期输入可被清空或手输越界日期，没有前端校验（后端会拒，但页面停在旧表单） | 新增 `isValidRecordDate(d)`：`YYYY-MM-DD` 且不晚于 `summary.today`、不早于 `summary.delivery_date` |
| 12 | `watch(selectedDate)` 对空日期直接 `return`：清空日期后旧表单还显示着，点保存会走 `selectedDate \|\| summary.today` 把上一天的数据写进今天 | 日期无效/越界时 `message.warning('记录日期需要在分娩日到今天之间')` 并把 `selectedDate` 打回 `summary.today` |
| 13 | 切日期时不先清旧 `currentRecord` 与表单，新日期记录还没读回来时就能点删除/保存（删错/写错到新日期） | `watch(selectedDate)` 在 `loadRecord(d)` 前先 `currentRecord.value = null` + `applyRecord(null)` |
| 14 | `loadRecord` 无请求序号：快速切换日期时旧回包会覆盖新日期的表单与 `currentRecord`，旧请求的 `finally` 还会提前关掉新请求的 loading | 新增 `recordSeq`：`const seq = ++recordSeq`，回包后 `seq !== recordSeq \|\| pid.value !== id` 直接 return，`finally` 仅 `seq === recordSeq` 时关 `recordLoading` |
| 15 | 读取/保存/删除途中表单仍可操作，只靠按钮 `disabled="saving"` 漏了读取中 | 记录区卡片 `:aria-busy="recordLoading"`、读取中提示加 `role="status"`，全部字段包进 `<fieldset class="pp-form-fields" :disabled="recordLoading \|\| saving \|\| deleting">`，并补 fieldset 重置样式与禁用控件样式 |
| 16 | `saveToday` 未拦在途：同一 tick 连点/回车可重入 | 入口 `if (saving.value \|\| deleting.value \|\| recordLoading.value) return`，并要求 `summary.delivery_date` 存在 |
| 17 | `const date = selectedDate.value \|\| summary.value.today`：日期为空时静默改写成今天，与表单里显示的上一天数据错配 | 删除该回退；日期不在合法区间直接 `formError = '记录日期需要在分娩日到今天之间'` 并 return，不再发请求 |
| 18 | 保存成功后 `await load(); await loadRecord(date)`：`load()` 在日期未变时本来就会 `loadRecord`，重复读同一天 | 去掉多余的 `await loadRecord(date)`（`load()` 内已有条件回读），减少一次 GET |
| 19 | 删除复用 `saving`：删除途中保存按钮显示「保存中…」、删除按钮仍是「再点一次确认删除」，状态含义混乱 | 新增独立 `deleting` ref；删除按钮文案 `deleting ? '删除中…' : (confirmingDelete ? '再点一次确认删除' : '删除这天的记录')`，保存/删除按钮均按 `saving \|\| deleting \|\| recordLoading` 禁用 |
| 20 | `removeCurrent` 未拦读取记录中/保存中/删除中重入，可能连发两次 DELETE | 入口 `if (recordLoading.value \|\| saving.value \|\| deleting.value) return` |
| 21 | 删除后切回今天时 `selectedDate` 变化触发 watch 读一次，随后 `load()` 又读一次；删除成功用 `savedTip` 会被 watch 清掉 | 删除后切回今天走 `await load({ skipRecord: true })` 交给 watch 读单日；删除成功改用 `message.success('已删除 … 的记录')` 反馈；`load(opts)` 支持 `skipRecord` |
| 22 | 两段式删除确认只在新日期时复位：点一次「再点一次确认删除」后去点保存不会解除武装 | `saveToday` 开始时 `confirmingDelete.value = false`；日期切换/保存/删除成功均复位 |
| 23 | 提示缺少无障碍播报语义 | `savedTip` 加 `role="status"`；`pageError` 条、`profileError`、`formError` 均 `role="alert"` |
| 24 | 疼痛滑块默认值 0 每次保存都发送 `wound_pain: 0`：只写备注的记录也会凭空多出「疼痛 0/10」chips | 新增 `painTouched = ref(false)`：未勾选时保存发 `wound_pain: null`，后端按 null 存（不伪造 0 分） |
| 25 | 回填记录时不区分「记录过 0 分」与「没记录疼痛」 | `applyRecord(r)` 按 `r?.wound_pain !== null && r?.wound_pain !== undefined` 设置 `painTouched`；删除/空记录回填为 false |
| 26 | 疼痛未记录时 label 仍显示 `0 / 10`；滑块始终可拖，且无 aria-valuetext | 标签显示 `painTouched ? form.wound_pain + ' / 10' : '未记录'`；新增勾选框「记录今天的疼痛评分（0 不痛 · 10 很痛）」`@change="onPainToggle"`；勾选后才渲染滑块并带 `aria-valuetext="… 分（0 不痛，10 很痛）"` |
| 27 | 表单不做前置校验，越界值要等一次 PUT 失败往返才知道（后端 checkField：体温 30–45 / 体重 20–300 / 睡眠 0–24 / 疼痛 0–10 整数 / 备注 ≤500） | 新增 `validateRecordInput()` 与后端同口径，`saveToday` 先校验再发请求；错误文案与后端一致（体温应在 30–45 ℃ 之间 / 体重应在 20–300 kg 之间 / 睡眠时长应在 0–24 小时之间 / 伤口疼痛应为 0–10 的整数 / 备注最多 500 字） |
| 28 | 体温/体重/睡眠输入框无 `min/max`，占位符是「—」没有示例 | 补 `min="30" max="45"`、`min="20" max="300"`、`min="0" max="24"`；占位改「如 60.5」「如 7」 |
| 29 | 恶露量/颜色/乳房情况按钮只有 `.active` class，读屏不知道选中态；`<label>` 未关联任何表单控件 | 三类按钮补 `:aria-pressed`，按钮容器加 `role="group" aria-label="…"`；对应标签改 `<span class="pp-label">`（仅真实输入控件保留 `<label for>`） |
| 30 | 心情是纯 emoji 按钮，只有 `title`，读屏只念 emoji；选了什么心情没有文字回显 | 按钮补 `:aria-label="m.label"` + `:aria-pressed`，容器 `role="group" aria-label="今天的心情"`；标签右侧显示 `selectedMoodLabel \|\| '未选'`（`getMoodLabel(form.mood)`） |
| 31 | 备注有 500 字上限但没计数 | 备注 label 右侧显示 `{{ form.note.length }}/500` |
| 32 | `saveProfile` 可连点重入；手输未来分娩日期要等后端拒 | 入口 `if (!pid.value \|\| savingProfile.value) return`；前端先判 `profileForm.delivery_date > (summary?.today \|\| today)` → `profileError = '分娩日期不能晚于今天'` |
| 33 | 保存分娩信息成功后 `await pregnancyStore.fetchActivePregnancy()` 再 `load()`：这次额外请求若网络失败会把 store 的 `currentPregnancy` 清空，页面从「保存成功」直接翻成「还没有孕期档案」 | 成功后直接同步 store 字段：`currentPregnancy.delivery_date = res.data.delivery_date \|\| null`、`delivery_type` 同理，再 `await load()` 由后端重算倒计时/回读当天记录；`saveProfile` 不再调用 `fetchActivePregnancy` |
| 34 | 分娩信息错误与表单错误混用；「修改」按钮无展开语义 | 分娩信息用 `profileError`，`toggleProfileEdit` 清 `profileError`；「修改」按钮加 `:aria-expanded="showProfileEdit"` + `aria-controls="pp-profile-form"`，表单 section 加 `id="pp-profile-form"` |
| 35 | 最近记录 chips 漏了已保存的「乳房情况」（胀痛/皲裂/红肿写了却看不到） | `chipsOf(r)` 增 `if (r.breast_condition) arr.push(\`乳房 ${r.breast_condition}\`)` |
| 36 | （核对项）疼痛 0 分需仍能显示，不能把 0 当空 | 保持 `r.wound_pain !== null && r.wound_pain !== undefined` 判空（显式记录 0 分仍显示「疼痛 0/10」） |
| 37 | 模板每行调用 `chipsOf(r)` 两次（`v-for` + `v-if`）、`dayIndexOf` 一次，重复计算 | 新增 `recentRows` computed 预计算 `dayIndex` 与 `chips`；模板改 `v-for="r in recentRows"` / `r.chips` / `r.dayIndex` |
| 38 | 没有任何月子记录时「最近记录」整段消失，用户不知道记录后会出现在这里 | 新增 `v-else-if="summary && summary.delivery_date"` 的空态卡「最近记录」+「还没有月子记录，记下第一条后会出现在这里。」 |
| 39 | 历史记录行是裸 `<li @click>`，无 role/tabindex/键盘/读屏文案 | `<li role="button" tabindex="0" :aria-current="… ? 'date' : undefined" :aria-label="'查看 … 第 … 天的记录'" @keydown.enter.prevent / @keydown.space.prevent>` 调同一个选中逻辑 |
| 40 | 倒计时进度条是裸 div，读屏无进度语义 | `.pp-bar` 加 `role="progressbar" :aria-valuenow="summary.progress_percent" aria-valuemin="0" aria-valuemax="100" aria-label="月子进度"` |
| 41 | 第 42 天 `phase='confinement'` 且 `days_left=0` → 文案显示「还有 0 天出月子」；`phase='before'` 会落到「已满 42 天」 | 分支改：`confinement && (days_left ?? 0) > 0` → 还有 N 天出月子；`confinement` 其余 → 「今天满 42 天」；`before` → 「还没到分娩日」；否则「已满 42 天」 |
| 42 | `weekTip` 调 `postpartumDayIndex(delivery, selectedDate)` 未传第三参 serverToday，日期为空时会退回浏览器本地日期猜天数；`dayIndexOf` 同样未传 | 两处都传 `summary.value?.today` 作第三参（与后端 `config.localToday()` 对齐） |
| 43 | `.pp-bar` 底色硬写 `rgba(196,70,128,0.12)`；主按钮文字硬写 `#fff`（深色模式/令牌纪律） | 改 `background: var(--primary-100)`；主按钮改 `color: var(--text-inverse, #fff)`（`probe_theme_tokens --list-hard` 不再列 PostpartumView） |
| 44 | 禁用态无视觉：fieldset 禁用后按钮/输入只是不能点，看不出原因 | 新增 `.pp-seg-btn:disabled / .pp-mood-btn:disabled / .pp-input:disabled / .pp-textarea:disabled / .pp-range:disabled / .pp-pain-toggle input:disabled` 与 `.pp-delete-btn:disabled` |
| 45 | 原生按钮/日期/历史行无 `:focus-visible` 焦点环（键盘用户看不到位置） | 新增 `:focus-visible` 焦点环覆盖 `.pp-link/.pp-empty-link/.pp-primary-btn/.pp-delete-btn/.pp-seg-btn/.pp-mood-btn/.pp-row` |
| 46 | 旧空态样式残留 `.pp-empty`/`.pp-empty-icon`；无空提示样式 | 删除旧样式，新增 `.pp-empty-hint`、`.pp-page-error`、`.pp-form-fields` |
| 47 | 新增疼痛勾选框无样式 | 新增 `.pp-pain-toggle`（checkbox 用 `accent-color: var(--primary-color)`，16px 触达尺寸） |

## 二、验证

- 套件扩展：`tools/verify/verify_postpartum.js` 新增 L 段 49 条 `ok()`（页面三态 9、重试/切档案/竞态 5、日期/单日竞态/防误写 12、分娩信息 4、恢复表单字段 7、最近记录 chips/键盘/空态 5、倒计时/进度条/时区兜底/令牌 5+2），套件 **114 → 163 项，163 通过 / 0 失败**。
- Red Check：还原修前 `PostpartumView.vue` → **115 通过 / 48 失败（exit 1）**（旧页仍满足其中 1 条既有判空断言，其余 48 条新断言全红）；还原修后 163/0，sha256 `FFB117AD…3286` 一致。
- Break Check：在修后文件上注入 7 处回退（`isValidRecordDate` 守卫改 `false`、`recordSeq` 守卫失效、`wound_pain` 改回恒发 0、去掉乳房 chip、第 42 天分支改回 `days_left > 0`、删 StateBlock import、`saveProfile` 里加回 `fetchActivePregnancy()`）→ **156 通过 / 7 失败（exit 1）**（7 条对应断言红）；还原修后 163/0。
- 单独套件：`verify_template_vars` PASS（35 组件 / 3270 表达式）、`verify_state_block` 49/0、`verify_frontend_types` 仅剩在途基线 `AuditCard.vue(14,52) TS2322`（vue-tsc 日志 1 条；本轮 `PostpartumView.vue` 曾暴露 1 条 `days_left` 可能为 null 已修，现 0 条）、`probe_theme_tokens --list-hard` 不再列 PostpartumView（硬写白 0）。
- gate：`node tools/verify/gate.js --staged`（私有 index，最终 4 个文件）→ 退出码 0；9/9 套全绿 375 项：verify_postpartum 163、verify_template_vars PASS、verify_render 15 页 PASS(43s)、verify_week_text 39、verify_stable_list_keys 3、verify_state_block 49、verify_harness_discipline 71/0/1 skip、verify_inflight_baseline 42、verify_rule_coverage 8/8；`verify_frontend_types` 为在途基线唯一红灯（`AuditCard.vue(14,52)` TS2322，非本轮文件，闸门不拦截）。

## 三、Not run / 遗留

- `npm run build`：并行在途期不构建（`verify_render` 渲染的是 `app/ui` 旧构建，本轮为源码级 + 静态验证，真实打包留阶段 B）。
- 真机验证：打磨阶段 A，留待阶段 B。
- 真实手机 WebView 点击 / 键盘 / 深色模式走查：留阶段 B。
- 遗留：单日记录读取失败（`formError` 显示后）没有单独「重新读取这天」按钮，可切到别的日期再切回或刷新页面；属低频网络异常路径，留待后续或阶段 B 观察。
- 边界说明：`wound_pain` 历史记录若之前被旧版前端写成 0，会按「已记录 0 分」显示（不能区分当时是否真的填过）；本轮只保证新保存记录在未勾选时写 null。