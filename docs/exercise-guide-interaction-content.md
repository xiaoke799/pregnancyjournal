# 运动指南页（ExerciseGuideView.vue）交互 / 状态 / 无障碍打磨记录（P3-109）

> 范围：`frontend/src/views/ExerciseGuideView.vue` 的阶段判定、档案状态、折叠面板受控、无障碍语义与 P3-92 遗留的页面内口径一致性。
> 医学主体内容（增重标准、运动禁忌、停止信号主体、孕早/中/晚期与临产前建议）沿用 P3-92 已审查口径，本轮不重写；只补齐 P3-92 未覆盖的 6 处一致性/缺失。
> 新套件：`tools/verify/verify_exercise_guide.js`（48 条纯源码静态断言，支持 `PJ_EX_VUE` 指反例副本）。
> 非目标：不改 `pregnancyjournal-apk`、不改后端、不碰并行在途文件（含 `tools/verify/rules.js` / `run_all_suites.js`）。

## 一、改了什么（31 点）

### A. 阶段判定与档案状态（12 点）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 1 | 备孕期 `rawStageKey === 'preparing'` 落入 `early`，卡片显示「当前阶段 · 孕早期（1~3月）」 | `cardStageKey` 单独返回 `preparing`，`STAGE_INFO.preparing` 给出备孕建议（每周 150 分钟中等强度或 3~5 次×20~30 分钟） | suite A5/A8 |
| 2 | 未设置孕周 `unknown` 也显示孕早期 | `cardStageKey` 返回 `unknown`，卡片显示「尚未设置孕周」；提示去「设置」补档案，仍可参考保守孕早期内容 | suite A6/A9/A17/B1 |
| 3 | 已过预产期 `nursing` 映射到 `prepartum` 卡片「临产前（足月 · 孕10月）」 | `cardStageKey` 返回 `overdue`，卡片「已过预产期」，写明 41 周仍未分娩按医生安排住院评估引产、不要自行催产、出现信号立即就医 | suite A7/A10 |
| 4 | 档案加载中（`store.loading && !currentPregnancy`）先闪「孕早期」或「没设置」 | 卡片「正在读取孕期档案」，`stageContextText` 输出「正在读取档案」 | suite A3/A11/A15 |
| 5 | 档案拉取失败（`store.loadError && !currentPregnancy`）与「真没档案」不分 | 卡片「孕期档案没拉到」，横幅 `role="alert"` + 「重新读取」按钮；不把失败伪装成未设置 | suite A4/A12/B3 |
| 6 | 无重试入口 | `reloadProfile()` 防重入（`if (store.loading) return`），调用 `store.fetchActivePregnancy()` 并自动带出孕周；按钮进行中显示「读取中…」并禁用 | suite B3 |
| 7 | 「当前阶段」不显示当前孕周，用户不知道按哪天算 | `.stage-label` 改为「当前阶段 · {{ stageContextText }}」，分别输出 孕 N 周 N 天 / 备孕期 / 已过预产期 N 天 / 未设置孕周 / 读取状态 | suite A15/A16 |
| 8 | 备孕 / 未设 / 失败无说明横幅 | 新增 `.eg-hint` 三条：unknown 带 `router-link to="/settings"`「去设置孕周」；preparing 说明「设置孕周后自动切换」；profile-error 带重试 | suite B1/B2/B3 |
| 9 | 37 周起卡片叫「临产前（足月 · 孕10月）」 | 改「足月与临产前（37 周起）」；37~40+6 周均属足月，不再把 37 周说成孕 10 月临产 | suite A18 |
| 10 | `n-collapse :default-expanded-names` 只认首帧，孕周异步加载/跨天换阶段不展开对应面板 | 改受控 `v-model:expanded-names="expandedNames"`，`watch(panelStageKey)` 自动展开新阶段面板；备孕/未知/失败仍展开 `early`，过期展开 `prepartum` | suite A2/C1/C2/C3 |
| 11 | 阶段卡与面板映射混用一个 `stageKey`，卡片状态无法独立于面板 | 拆 `panelStageKey`（面板：early/mid/late/prepartum）与 `cardStageKey`（卡片：9 态）；旧 `return map[stageKey] || map.early` 与 `Record<string, any>` 删除 | suite A2/A13/A14 |
| 12 | 卡片没有直达当前阶段详情的入口 | 新增「查看/收起本阶段详细建议」按钮：`aria-expanded` + `aria-controls="eg-collapse"`，展开后 `nextTick` 滚到折叠区；`prefers-reduced-motion: reduce` 时 `behavior='auto'`；折叠区 `scroll-margin-top:72px` 防吸顶遮挡；loading/失败态不显示按钮 | suite C4/C5/C6/C7 |

### B. 医学口径与页面一致性（7 点）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 13 | 停止信号只有 10 项，缺「胎动明显减少」（同页临产前警告却写了） | `stopSignals` 补「胎动明显减少」（ACOG 2020 意见 804 停止运动指征） | suite D1 |
| 14 | 临产前警告写「见红……立即就医」，把正常见红（宫颈黏液栓脱落）当急诊 | 改「阴道出血（尤其量多）或胎动明显减少，立即就医」 | suite D2 |
| 15 | 孕早期散步写「饭后稍作休息再进行」，与同页「饭后至少 1 小时再运动」不一致 | 统一「饭后至少 1 小时再进行」 | suite D3 |
| 16 | 踝泵写「一小时做 20 次」，易读成「60 分钟连续做 20 次」 | 改「每小时做 20 次，办公时可以在整点提醒自己一轮」 | suite D4 |
| 17 | 孕晚期阶段标签同时列「凯格尔」与「提肛练习」，像两项不同运动 | 统一为「凯格尔」，第 4 个标签改「坐姿盆底肌」（对应本页坐姿/侧卧盆底肌收缩卡） | suite A19 |
| 18 | 禁忌清单缺「未控制的慢性病 / 严重贫血」（ACOG 相对禁忌） | `forbidItems` 补「未控制的慢性病 / 严重贫血」，说明未控制的糖尿病、甲状腺疾病或严重贫血需先由产科医生评估 | suite D5 |
| 19 | 底部声明只写「仅供参考」 | 改「内容仅供参考，不构成诊断或治疗建议；具体运动方案请遵医嘱 · 运动中出现不适请立即停止并就医」 | suite D6 |

### C. 无障碍 / 语义 / 样式（12 点）

| # | 问题（修前） | 改法（修后） | 证据 |
|---|---|---|---|
| 20 | 页头 🤸 与目标 🎯 是装饰 emoji，读屏会念出来；h2 无 id | 两处 emoji `aria-hidden="true"`；`<h2 id="eg-title">`，阶段卡 `<section aria-labelledby="eg-stage-title">` + `<h3 id="eg-stage-title">` | suite A17/A20/E1 |
| 21 | 阶段推荐标签组无语义 | `.stage-tags` 加 `role="list"` + `aria-label="本阶段推荐运动"`，`n-tag` 加 `role="listitem"`；无推荐标签时 `v-if` 不渲染空 list | suite B4/E2 |
| 22 | 停止信号是一串无语义 `span` | `.signal-list` 加 `role="list"` + `aria-label`，每个 `n-tag` `role="listitem"`；`:key="s"` 保留 | suite E3 |
| 23 | 禁忌网格无语义 | `.forbid-grid` 加 `role="list"` + `aria-label`，每个 `.forbid-item` 加 `role="listitem"` | suite E4 |
| 24 | 禁忌项用 emoji `:key="f.icon"` 当 key，图标一改就全量重渲染/可能碰撞 | 改 `:key="f.title"`（标题在清单内唯一） | suite E5 |
| 25 | 禁忌项 emoji 读屏会念 | `.fi-icon` 加 `aria-hidden="true"` | suite E6 |
| 26 | 两个小标题用内联 `style` 硬写字体/颜色 | 改 `.forbid-heading` / `.forbid-heading-sub` 类，颜色走 `--error-ink` / `--text-color` | suite E7 |
| 27 | 新增按钮/链接无统一焦点环 | `.eg-jump-btn` / `.eg-inline-link` / `.eg-retry-btn` 均加 `:focus-visible` 2px 主色 outline | suite E8 |
| 28 | 新按钮触控目标偏小 | `.eg-jump-btn` `min-height:44px`；`.eg-retry-btn` `min-height:40px` | suite E9 |
| 29 | 新样式需走全局令牌，避免深色主题漂移 | 新规则全部 `var(--token)`，无裸 hex/rgb；`review_exercise_tokens.py` 通过（64 选择器全可寻、0 失败 0 告警） | suite E10 + tokens |
| 30 | `currentStage` 用 `Record<string, any>`，缺字段编译期不报错 | 定义 `StageInfo` 接口（`tagType` 联合类型）与 `Record<CardKey, StageInfo>`，`currentStage` 泛型返回 `StageInfo` | suite A13/A14 |
| 31 | 卡片空 `exercises` 时仍会渲染空容器/多余间距 | 模板 `v-if="currentStage.exercises.length"` 控制标签组 | suite B4 |

## 二、改前证据（Red / Break / 套件）

- 文件：`ExerciseGuideView.vue` 修前 36,934 B / 705 行 / LF；修后 45,151 B / 905 行 / LF，sha256 47711C1D1EA40B4C77DC7F52F33960E2B9FF84E33F06AF37C6FD305852C7348E。
- **Red Check**：`PJ_EX_VUE=tools/verify/.tmp/p3-109-pre-ExerciseGuideView.vue node tools/verify/verify_exercise_guide.js` → **1 通过 / 47 失败**（exit 1；旧页唯一满足的是折叠面板 name 仍为 early/mid/late/prepartum）。修复版 → **48 通过 / 0 失败**（exit 0）。
- **Break Check**：向修复版副本注入 10 处回退（备孕→early、去 loading 分支、折叠面板改回静态默认展开、删「胎动明显减少」、见红还原、饭后稍作休息还原、一小时做 20 次还原、禁忌 key 改回 f.icon、去 jump 按钮 focus-visible、去 prefers-reduced-motion）→ **38 通过 / 10 失败**（exit 1，10 条对应断言逐条红）；工作树修复版保持 48/0。
- **verify_template_vars**：35 组件 / 3283 表达式，PASS。
- **verify_frontend_types**：vue-tsc 退出码 2，但唯一错误仍是并行在途基线 `src/components/settings/AuditCard.vue(14,52) TS2322`；本页未新增类型错误。
- **review_exercise_tokens.py**：全部通过（0 失败 / 0 告警；新增 `.eg-jump-btn` / `.eg-hint` / `.eg-hint-error` / `.eg-inline-link` / `.eg-retry-btn` / `.eg-collapse` / `.forbid-heading` / `.forbid-heading-sub` 均在模板可寻；无裸色；对比度表未漂移）。
- **SFC 编译自检**：`@vue/compiler-sfc` parse + compileTemplate 通过（template 50,608 chars，0 error）。
- **gate**：私有 index 4 文件 `node tools/verify/gate.js --staged` exit 0 —— 8/8 套件全绿 212 项（verify_template_vars、verify_render 15 页、verify_week_text 39、verify_stable_list_keys 3、verify_state_block 49、verify_harness_discipline 71/0/1 skip、verify_inflight_baseline 42、verify_rule_coverage 8/8）；`verify_frontend_types` 为在途基线唯一红灯不拦截。`verify_exercise_guide.js` 因 `tools/verify/rules.js` 并行脏未碰、新套件暂未登记进规则表，已手动跑 48/0。

## 三、Not run 与遗留

- **Not run**：`npm run build` / 全量回归 / 打包部署（并行在途期禁构建）；真机与手机 WebView 实测（阶段 B 统一验收）；`verify_render` 跑的是既有 `app/ui` 构建产物，不含本轮源码改动 —— 补验条件：下次构建后打开 `#/exercise-guide`，核对 ① 未设置档案/备孕/过期/加载失败四态卡片；② 37 周+ 标题「足月与临产前（37 周起）」；③ 停止信号含「胎动明显减少」；④ 折叠面板按孕周自动展开、查看详情按钮滚动与焦点环正常。
- **遗留**：① `verify_exercise_guide.js` 尚未登记进 `tools/verify/rules.js` / `run_all_suites.js`（两文件并行在途，待收束后补登记）；② 档案 `store.loading` 仅在首次拉取或重试时为真，重试完成后若只有孕期档案无 due_date/lmp，`age` 仍为空会落回 unknown 提示（属档案本身缺字段）；③ `pregnancyjournal-apk` 若内置运动指南文案副本属 :40 任务范围，未改。