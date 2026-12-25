# LESSONS.md —— 错题本（L2）

> **只记「返工过、验证流过形式、差点漏掉」的事。** 「最佳实践」不配占位置 ——
> 没出过事故的规则写进来，只会把真正的坑挤到看不见的地方。
>
> 这不是文档，是**待硬化的队列**：条目在这里观察，重复到第 3 次就转正进
> `docs/code-standards.md`，然后从这里标 `PROMOTED` 退场。检查机制：
> `node tools/verify/lessons.js`。

## 字段口径（改条目时别改格式，脚本要解析）

| 字段 | 必填 | 说明 |
|---|---|---|
| `## L-NNN 一句话结论` | 是 | NNN 三位递增，**永不复用**（引用会悬空） |
| `- **Seen**: N×` | 是 | 被捕获（夜审 / 回归 / 线上）的次数。**重复捕获才算**，自己写一遍不算 |
| `- **状态**: OPEN / PROMOTED / RETIRED` | 是 | PROMOTED 必须写 `→ docs/code-standards.md#CS-NN`，脚本会核对锚点存在 |
| `- **症状**` | 是 | 用户/开发者**看到什么**。要能一眼对上，不写内部分析 |
| `- **根因**` | 是 | 为什么会发生（一层即可，别写成检讨） |
| `- **判据**` | 是 | 下次怎么在一分钟内认出同类问题 |
| `- **证据**` | 是 | commit / tag / 套件名 / 日期。**没有证据的条目等于没发生** |

阈值：**Seen ≥ 3× ⇒ 必须 PROMOTED**（脚本会红）。升格时把规则搬进 code-standards，
并在那里挂上护栏脚本；搬完这里只留一行索引，不保留全文。

---

## L-001 汇总行全绿 ≠ 这一套检查通过了

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-02`
- **判据**: 任何"总控脚本"只看它打印的文字是不够的 —— **必须看它的退出码**
- **症状**: 回归打印「7 通过 / 1 失败」，最终却 `exit 0`；接进 CI 后一片红里报绿
- **根因**: `run_all_suites.js` 只在「文档声明的套数对不上」时才设退出码，红灯不参与退出码
- **证据**: 2026-11-10 加 `--ci` 时实测：同一红灯场景，默认模式 exit 0、`--ci` 模式 exit 1

## L-002 写检查脚本本身就会假绿（同一个坑踩了四次）

- **Seen**: 4×
- **状态**: PROMOTED → `docs/code-standards.md#CS-01`
- **判据**: 新断言**上线前必须真红一次**；解析正则一律用 `[A-Za-z0-9_]+` / `\w*[Cc]olor\w*` 这种容错写法
- **症状**: 脚本报「全部一致 ✅」/「48 列」/「无孤儿」，而实际有 50 列、有 29 个孤儿
- **根因**: ① 逻辑错（把后端本来就有的列名算作"有写入方"）② 路径分隔符不匹配
  ③ 正则太窄（`[a-z_]+` 吃不到 `blood_glucose_1h`；`(\w+Color)` 吃不到 `textColor1`）
  ④ 只扫扁平字面量，漏模板串拼的路由
- **证据**: 2026-09-25 一天内连踩 4 次，逐条记录在旧铁律 #11；护栏：所有套件自带反例自检

## L-003 「红了」不等于「反例有效」—— 必须看红在哪

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-02`
- **判据**: 反例必须红在**你预期的那条断言上**，日志要能指出是哪条
- **症状**: 反例"成功"变红，但其实红在 `MODULE_NOT_FOUND`，跟被测逻辑毫无关系
- **根因**: 给了相对路径，子进程 cwd 在 `frontend/` 解析不到；而 fail-closed 照样会红，
  于是"红过"被当成"有区分度"
- **证据**: `verify_frontend_types.js` 的 `PJ_VUE_TSC` 反例；修法是相对路径锚定仓库根

## L-004 同一功能两个平行实现，改一处必漏另一处

- **Seen**: 3×
- **状态**: PROMOTED → `docs/code-standards.md#CS-03`
- **判据**: 改任何「列表型 / 枚举型」功能前，**先 grep 一遍有没有第二个清单**
- **症状**: 用户报「功能没有」「统计里看不见」，代码里明明有
- **根因**: 两份食谱数据（页内 vs `recipes.json`）、两份统计面（`RecordView` vs `StatsView.vue`）、
  两份产检数据 —— 各自写死一份清单
- **证据**: 三围只加在前者、`StatsView` 连腰围都没有；护栏 `verify_record_entrypoints.js`

## L-005 内存 SQLite：读文件前 `saveDb()`，换文件后 `reloadFromFile()`

- **Seen**: 3×
- **状态**: PROMOTED → `docs/code-standards.md#CS-04`
- **判据**: 任何直接 copy / 读写 `config.DATABASE_PATH` 的代码，先问这两句
- **症状**: 备份导出的是 30 秒前的旧数据；恢复成功提示之后数据自己变回去了
- **根因**: 磁盘文件只是快照（每 30 秒整库落盘）。① 读文件前不落盘 ⇒ 拿旧状态
  ② 换文件后不重载 ⇒ ≤30 秒后 `saveDb()` 把旧数据写回去，恢复被静默撤销
- **证据**: `/export/backup-db`、`/export/restore-db`（还谎报"重启后生效"）；护栏 `verify_db_persist.js`、`t9_verify_db_fixes.js`

## L-006 新字段没进恢复白名单 = 恢复后永久变 null

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-05`
- **判据**: 加字段/加表时，**同时**改 `TABLE_COLUMNS`（或 `ALL_TABLES`）
- **症状**: 备份文件里明明有值，恢复完全没了；导出看着正常，所以极难发现
- **根因**: `/restore-latest` 是 `DELETE FROM 表` 再按 `export.js` 的 `TABLE_COLUMNS` 白名单插入 ——
  导出侧用 `SELECT *`，坑只在恢复侧；新表没进 `ALL_TABLES` 还会整张表不进备份
- **证据**: 已修 `daily_record` 的 bust/waist/hip、`diary_entry.title`、`reminder.priority`、`schedule_dates`；
  护栏 `verify_backup_schema_coverage.js`（不变量：白名单 ⊇ 建表字段）

## L-007 加锁写在所有校验之前 ⇒ 写入永不落盘，接口照样成功

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-06`
- **判据**: `lockDb()` 必须在**所有校验 / 提前 return 之后**；出问题别只补一行 unlock
- **症状**: 之后所有写入只进内存，重启全丢；没有任何报错
- **根因**: `saveDb()` 开头 `if (_savingDb || _dbLocked) return;` 是**唯一落盘点**；
  `POST /restore-latest` 把 `lockDb()` 放在两个提前 return 之前、且那两分支漏解锁
- **证据**: 修法是与 `/restore` 对齐、整体下移；护栏 `probe_async_save_race.js`

## L-008 naive-ui 没有 `modelValue` 约定，裸 `v-model` 一律失效

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-07`
- **判据**: 全项目 128 处 `v-model:value` 都对，唯独一处写错 ⇒ 靠"大家都这么写"判断不可靠，
  只能靠扫描；**原生元素**（`input`/`select`/`textarea`）的裸 `v-model` 是对的，别一起修
- **症状**: 点分类/单选完全没反应，连选中态都不动；构建、类型检查、渲染探针全绿
- **根因**: naive-ui 用**具名** prop（`n-radio-group`/`n-input`/`n-select` → `value`；
  `n-modal`/`n-drawer` → `show`；`n-checkbox` → `checked`）。裸 `v-model` 编译成
  `modelValue` + `onUpdate:modelValue`，组件不认 ⇒ 状态永远停在初值
- **证据**: 饮食页「催奶食谱大全」只有猪蹄系列能显示；护栏 `verify_naive_vmodel.js`（契约+扫描+编译期+真实渲染四层）

## L-009 `formatted-value` 给空字符串 ⇒ 整页错误边界崩溃

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-08`
- **判据**: 无值一律 `null`（初值和回填都是），**禁写 `|| ''`**
- **症状**: 只在「该字段为空 + 打开含该控件的弹窗」时白屏
- **根因**: `n-time-picker` / `n-date-picker` 的 `formatted-value` 传 `''` 会崩
- **证据**: 两次复发；新写这类表单优先用原生 `<input type="date|time">`

## L-010 composable 不解构 ⇒ 拿到 Ref 对象，判断恒真

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-09`
- **判据**: 一律 `const { a, b } = useXxx()`
- **症状**: `v-if` / `v-show` 行为全反（该藏的显示、该显示的藏）
- **根因**: `const c = useXxx()` 之后模板里写 `c.flag`，取到的是 Ref 本身
- **证据**: 两次复发；属类型系统查不出的运行时语义

## L-011 抽共享组件后，静态断言会「集体假红」

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-10`
- **判据**: 两个动作都要做 —— ① 新文件并入被检查源码集合 ② **补一条"组件确实被接上"的断言**
  （否则组件写得再全、没人引用也全绿）
- **症状**: 功能明明在，`verify_record_entrypoints.js` 一次红 4 条
- **根因**: 断言按 `RecordView.vue` 里的**字面量**找目标，目标搬到了 `QuickLogDialog.vue`
- **证据**: 胎动/宫缩抽 `QuickLogDialog` 实测；连带：`v-else` 兜底 = 静默空白，一律写 `v-else-if`

## L-012 调试产物写进被测目录，会把检查脚本废掉

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-11`
- **判据**: 把调试产物写进被测目录前，先问「检查脚本会不会把它当正常输入」
- **症状**: `app/ui` 堆着 29 个孤儿 chunk，检查却报 `50 通过 / 0 失败`
- **根因**: 孤儿判定从"所有 `*.html`"出发，而调试探针往里写了临时 html，且引用了旧 hash
- **证据**: 修法：① 只从 `index.html` 出发 ② `app/ui` 出现别的 html 一律判红；护栏 `verify_ui_orphans.js`

## L-013 容忍「常驻 N 个类型错误」= 这一栏事实上没人再看

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-12`
- **判据**: 类型错误必须保持 **0 处**；出现一片红先找根因，别按条数估工作量
  （修一处后 13 个连锁消失）
- **症状**: `vue-tsc` 长期挂 15 个红，新增的真错误淹没在噪音里
- **根因**: `api/client.ts` 声明成 `AxiosInstance`，但拦截器已把响应解包成 `ApiResponse`
- **证据**: 护栏 `verify_frontend_types.js`；**fail-closed**：缺 `node_modules` / 起不来 / 超时都判失败

## L-014 文档里写死的数字一定会漂

- **Seen**: 3×
- **状态**: PROMOTED → `docs/code-standards.md#CS-13`
- **判据**: 文档里**不写套数/序号**，或写成由脚本断言的单一数字（`run_all_suites.js` 末尾已有绊线）
- **症状**: README 说 56 套实际 57；说「推送 3 套」实际 5；某行写「第 58 套」早就不对
- **根因**: 数字靠人记必漏；套件会随改动插入，序号整体位移
- **证据**: 数字漂移链 42/778 → 56/1220 → 57/1266；绊线不一致会计入退出码

## L-015 深色模式曾是「死代码」：store 有值、CSS 有色，就是没接到 DOM

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-14`
- **判据**: 「配置项存在」≠「功能接通」。这类退化只能靠静态钉死接线
- **症状**: 页面恒亮色，开关看着能用其实没用；构建不报错、测试不红
- **根因**: `currentTheme` 只声明从未应用到 DOM，全仓无 `classList.add('dark')`
- **证据**: 护栏 `verify_dark_mode.js`（含反例自检）+ `probe_theme_tokens.js`（幽灵令牌/硬写亮色）

## L-016 bash 用 `bin/bash.exe` 会让测试假红

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-20`
- **判据**: Windows 下一律 `usr/bin/bash.exe`；需要覆盖时用 `PJ_BASH`
- **症状**: `t17` 直接掉成 7 通过 / 9 失败，子进程能起来且不报 spawn 错误
- **根因**: `bin/bash.exe` 是启动器，PATH 挂载与 MSYS 路径转换行为不同 ⇒ prepend 的假 curl 目录找不到
- **证据**: `tools/verify/README.md`「本机注意事项」第 3 条

## L-017 本机 `spawnSync(<任意 exe>)` 恒 `EBUSY`，只有异步 `spawn` 可用

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-20`
- **判据**: 2026-11-13 修正 —— 原判据「一律禁止同步子进程」**过宽**。实测
  `check_artifact_freshness.js`（`spawnSync(ENV.GIT, …)`）与 `probe_timezone_display.js`
  （`spawnSync(process.execPath, …)` 带 `TZ` 重入）均正常工作（3/0 与 41/0），
  另有 20+ 处 `execFileSync('taskkill')` 用于收尾。真正要守的是
  **失败不许被静默忽略**：用了同步子进程就必须消费 `status` / `error`；新脚本仍优先异步 spawn。
- **症状**: 子进程压根没起来，日志表现成「(无汇总行)」，看着像断言无牙
- **根因**: 沙箱下同步创建进程被拦
- **证据**: `run_all_suites.js` 顶部注释；`t17` 曾因此从未真正跑起来过；
  2026-11-13 复测两个 spawnSync 脚本全绿，护栏 `verify_harness_discipline.js` 的 R6

## L-018 判定阈值必须与列表口径一致（`>` vs `>=`）

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-21`
- **判据**: 改阈值先找"这个数在几处出现"，全部对齐；并加一条**压线必报**的断言
- **症状**: 记录列表把 140/90 标红，首页时间轴一声不响
- **根因**: `dashboard.js` 写 `>`，而列表与临床口径都是 `>=`（140/90、空腹 5.1、餐后 6.7）
- **证据**: 护栏 `probe_alert_threshold.js`（压线报 / 低一档不报 / 明显偏高仍报，三场景，已入 runner）；2026-11-13 升格 CS-21

## L-019 SQLite `CURRENT_TIMESTAMP` 是 UTC，与本地日期混用会差一天

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-15`
- **判据**: 任何「按日期推算周期/间隔」的锚点必须用本地日期（`config.localToday()`）；
  解析日期拆 `[y,m,d]` 走 `Date.UTC`
- **症状**: 隔天服药方案在 UTC+8 的 00:00–08:00 创建 ⇒ 第一天直接被跳过
- **根因**: 用 `created_at`（UTC）当周期锚点；`toISOString().slice(0,10)` 同类问题
- **证据**: 用药方案锚点修复；`verify_dose_rules.js` 自带 `TZ=Asia/Shanghai`；
  显示层护栏 `probe_timezone_display.js`（41 项，已入 runner）；与 L-024 同属 CS-15

## L-020 给"是否有内容"这类判断加开关，先想清楚它属不属于这个判断

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-21`
- **判据**: 新增推送类型前先回答「它进不进每日看板」，不进就别并进看板开关
- **症状**: 每日看板三项全不勾却仍发空推送；只开用药提醒的渠道被判成"有内容"
- **根因**: `hasAnyContent(cfg)` 用 `cfg.x !== false`（字段不存在即视为开启），
  把"到点单独推"的 `push_dose` 并进了"每日看板内容开关"
- **证据**: 当时打红 企业微信推送 / 企微调度器 两套；2026-11-13 补上真正的配对断言
  （只开 push_dose / 老配置无该字段 / 开了看板就为 true）到 `verify_dose_push.js`，升格 CS-21
---

## L-021 只看 diff 的审查器，结构上发现不了「别处还有一样的写法」

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-03`
- **判据**: 当 PR **删掉**某个已知坏模式（`-` 行命中）时，必须去扫全仓同模式，统计 PR 没碰过的文件里还剩多少
- **症状**: 一个修「UTC 当本地日期」的 PR，审查结论是 pass；可仓库里还有两处同样的写法没动
- **根因**: 审查器的输入只有 diff，没有「全仓」视角；而本项目的铁律恰恰是**同类 Bug 必须全量拔除**。
  两条都对，合起来就是盲区
- **证据**: 2026-11-10 用真实 PR#5 实测 —— 它修了 4 个文件，`useContractionTimer.ts` 里
  `toISOString().slice(0,10)` 还在；修法是 `pr-review.js` 的 `SIBLING_SCANS`，护栏 `selftest` E9/E10

## L-022 空输入被判「通过」—— 最危险的一种假绿

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-02`
- **判据**: 任何审查/校验/导入，第一步先断言输入非空且可解析；判不了就判**不可判定**，不要判通过
- **症状**: diff 为空（API 拉取失败 / 权限不足 / 只改了文件权限）时，审查输出 `pass`；
  如果接了自动合并，等于放行一个**从没被看过**的 PR
- **根因**: 硬检查是一条条问「这有没有问题」，空集合自然全部通过 ——
  缺的不是某条规则，而是「我到底有没有拿到要审的东西」这个前置断言
- **证据**: `selftest` E1/E2；修法是 `empty-diff` 直接阻断，且不再往下判

## L-023 分页 / 上限截断，会让「没查到」变成「没问题」

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-02`
- **判据**: 凡是带 `first:N` / `LIMIT` / `per_page` / `slice` 的取数，必须同时拿到总数并比较；
  数量对不上就按**判不了**处理（fail-closed），不许当成"没问题"
- **症状**: 自动合并前会检查 PR 是否触碰高危路径（`.github/` `cmd/` `manifest` …）。
  GraphQL 查询写的是 `files(first:100)`，一个 120 文件的 PR 里，若 `.github/workflows/x.yml`
  排在 101 位之后，`findHighRisk` 根本扫不到它 ⇒ **高危红线被"文件够多"这件事本身绕过**
- **根因**: 把"这次查询返回的"当成了"全集"。接口有上限、代码没意识；
  而下游的判定逻辑（`findHighRisk(files)`）只会说"没找到"，不会说"我没看全"
- **证据**: 2026-11-10 自查发现；修法是 GraphQL 加 `totalCount` + `files-truncated` 阻断，
  `selftest` C 段 3 条断言（截断判 block / 理由可读 / 未截断不受影响）
---

## L-024 后端存 UTC、前端当本地显示 —— 同一列/同一表混两种时区口径

- **Seen**: 3×
- **状态**: PROMOTED → `docs/code-standards.md#CS-15`
- **判据**: ① 前端出现 `dayjs(<x>_at)` / `new Date(<x>_at)` 就是嫌疑；② 后端出现
  `DEFAULT (datetime('now'))` 却直接把该列显示给用户，就是嫌疑；③ 纯日期字段
  （`entry_date` / `record_date`）被补 `Z` 同样是错的 —— 它们不该参与时区换算
- **症状**: 东八区下，9:11 写的日记显示成 1:11；相册在凌晨跨月；推送记录「待推送」条目少 8 小时；
  `info.log` 时间戳与系统时间对不上。功能都「正常」，唯独数字全错 8 小时
- **根因**: SQLite `datetime('now')` / `CURRENT_TIMESTAMP` 落库的是**无时区标记的 UTC** 字符串，
  前端 `dayjs(s)` 按浏览器本地时间解析。更麻烦的是**同一张表里两列口径不同**：
  `push_log.pushed_at` 由 `localStamp()` 写本地、`created_at` 是 UTC，被 `pushed_at || created_at`
  合并后统一处理 ⇒ 修了一列必然错另一列
- **证据**: issue #3；社区 PR #4（关闭未合）/ PR #5（提交后长期未合并）；
  2026-11-10 真机验证 v0.0.35 时确认只修了宫缩一处、显示层四处全未进包。
  硬化护栏 `tools/verify/probe_timezone_display.js`（41 项，含反例自检）

## L-025 构建产物比源码旧，包就是旧的 —— 而打包脚本不会告诉你

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-16`
- **判据**: 两条同时满足 —— ① 产物里注入的版本号 == `manifest.version`；
  ② 产物 mtime >= `frontend/src` 所有源码文件 mtime 的最大值。
  **不要用 `git log --format=%ct`**：那是提交动作的时间，源码内容可能在 build 之前就改好了
  （2026-11-12 实测：最后提交比产物 mtime 晚 17s，用它会稳定假红）。
  护栏 `tools/verify/check_artifact_freshness.js --require` 已接进 `build.ps1` Step1。
  「包内 md5 == 本地 md5」**不能**证明产物新鲜 —— 它只证明打包过程没出错
- **症状**: 21:41 构建前端 → 21:43 合入一个改前端的 commit → 21:45 打包。
  包里是 21:41 的产物，**新合入的前端修复完全没进去**；但 `build.ps1` 六步全绿、
  打印「打包并验证完成」、开包比对也能过 —— 因为比的是「包内 == 本地」，而两边都是旧的
- **根因**: `build.ps1` 只**组装** stage，不重新构建前端；Step1 校验的是"源码完整性"
  （文件在不在、路由全不全），**不比对"产物是不是由当前源码构建的"**
- **证据**: 2026-11-10 实测；开包 grep `pushed_at` 才发现包内 `SettingsView` 是旧的。
  重构建 + 重打包后，51 个产物 md5 仍未变（说明"md5 相等"这个判据本身也有盲区）

## L-026 本地绿、CI 红：路径分隔符，以及 `process.exit()` 吞掉了失败原因

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-20`
- **判据**: 
  - 任何**跨平台比较**的路径（白名单 key、断言字符串、快照）必须 `split(path.sep).join('/')` 归一
  - 断言类脚本用 `process.exitCode = n`，**不要**用 `process.exit(n)` —— 后者不给你看输出
- **症状**: `probe_theme_tokens` 本地 `exit 0`；推上去第一次 CI 就 `EXIT1`，
  而 **CI 日志停在半句话**（打印完「【② 硬写亮色残留】」就没了），看不到哪条断言失败
- **根因**: 两条叠加，缺一条都不至于这么难查 ——
  1. **白名单表用 Windows 反斜杠**（`'views\\DashboardView.vue': 8`），
     而 Linux 上 `path.relative()` 返回正斜杠 ⇒ 6 条白名单**全部匹配不到** ⇒ 14 处硬写色都算未解决
  2. 末尾 `process.exit(1)` 会**丢掉尚未 flush 的 stdout** ⇒ 失败明细消失在管道里
- **证据**: CI run `42830487903`（2026-11-10 首次真实 CI 运行）；
  本机 Windows 全绿，Linux 全红。修法：`relOf()` 统一正斜杠 + 白名单 key 改正斜杠 + 改 `exitCode`；
  2026-11-13 升格 CS-20，护栏 `verify_harness_discipline.js` R3/R3b/R4/R5
- **附带教训**: 批量替换 `path.relative(ROOT, f)` → `relOf(f)` 时把 `relOf` **自己的定义**也换了，
  变成 `relOf = f => relOf(f)...` 无限递归。批量替换必须排除定义处（或替换后立刻跑一次）

## L-027 API 客户端的第三参数被当成请求体 —— 8 处写调用从没真跑过

- **Seen**: 2×
- **状态**: open（护栏已齐：`gh.js` 防呆 + selftest I/M 段 + `R6` fail-closed；
- **判据**: 
  ① 客户端对未知 config 字段、**非对象 body** 一律抛 `TypeError`，不许静默发请求；
  ② 必须有**离线 mock fetch 的契约测试**，断言每种写调用真正发出的 body（不依赖网络/token）；
  ③ 静态护栏扫源码，禁止历史误用写法；
  ④ 新增写调用后，**至少真跑一次**（哪怕对 dry-run 端点），不能只靠 `node --check`
- **症状**: `makeClient.request(method, path, config)` 的第三参数是**配置对象** `{ body: {...} }`，
  但 8 处写调用把它当请求体直接传：`{ state: 'closed' }`、`{ labels: [...] }`、
  `{ content: '-1' }`、`{ body: comment }`（字符串）……
  后果：PATCH 关 issue **发出空 body**（GitHub 返回 200 但什么都不改）、
  POST 发评论发出一个 JSON 字符串而不是对象（422）、创建标签发空 body。
  这些脚本当时没有 token，**从未真跑过**，所以一直显示为"配置完成"
- **根因**: 客户端 API 的直觉与实现不一致，且没有任何一层会报错 ——
  未知 config 字段被解构时静默忽略，字符串 body 被 `JSON.stringify` 成合法 JSON。
  「写得像对的」+「从没执行过」= 长期潜伏
- **证据**: ① 2026-11-12 体检核对全部 11 处写调用，8 处错、3 处对；
  修法是统一 `{ body: { ... } }` + `gh.js` 防呆 + `selftest` I 段 7 条断言。
  ② 同日真跑 `auto-merge.js` 的 GraphQL 查询，又冒出三个"从没跑过"才看得见的坑：
  `state` 是枚举 `OPEN` 而判定比的是小写 `'open'`（⇒ 任何 PR 都判 skip）、
  `mergeableState` 字段在 PullRequest 上根本不存在（REST 才有）、
  `mergeable` 是枚举字符串而判定期望 `true/false/null`（⇒ 冲突检测永不触发）。
  修法：抽出纯函数 `toPr()` 做语义映射，`selftest` M 段 7 条断言盯着。
  ⇒ **判据 ④ 的权重最高**：离线 mock 只能证明"发出的东西对"，
  真跑一次才能发现"读回来的东西和自己以为的不一样"。

## L-028 「配置声明」和「代码行为」各说各的 —— 没被调用过的分支永远是绿的

- **Seen**: 1×
- **状态**: PROMOTED → docs/code-standards.md#CS-17
- **判据**: 
  - 权限一律 `permissions: {}` 顶层全无 + **逐 job 声明**，禁止靠顶层默认值传播
    （顶层只要有一条 write，以后任何人新加 job 都会白拿 —— 而他只是在"加个测试"）
  - 每个拿到 write 的 job，必须能回答「谁在写、为什么必须写」；答不上来就是多给的
  - 凡是文档/界面里**承诺过的能力**，都要能追溯到它所在 job 的权限来源（耦合断言，别靠人记）
  - 授权路径的危险面不许随权限一起扩大（本项靠 `author_association` 三重过滤兜住）
- **症状**: `assistant.yml` 的 `command` job 当时吃顶层默认值 `contents: read`，
  而它的 `/merge` 分支直接 spawn `auto-merge.js` 去 `PUT /pulls/{n}/merge` ⇒ 必然 403。
  命令写在 `/help` 里、脚本体写完了、workflow 也接了 —— 看上去全套齐活，
  实际上**这条命令从第一天起就不可能成功**，而它不会留下任何痕迹
- **根因**: 权限声明（YAML，另一个文件）和代码行为（JS）谁也不知道对方要什么，
  中间没有任何一层校验。更要命的是**只有被调用才会暴露** —— `/merge` 从没人发过，
  所以从来没有出现过一次 403。与 L-027 是同一个母题（"从没真跑过"），
  但载体不同：那次是参数形状，这次是权限
- **证据**: 2026-11-12 做权限下沉体检时发现。`grep 'contents:' .github/workflows/assistant.yml`
  只有 `read`，而 `tools/ci/handle-command.js:123` 是 `runNode('auto-merge.js')`。
  修法：command job 显式为 `contents: write`；`selftest` 增加「handle-command 会 spawn
  auto-merge.js ⇒ 该 job 必须有 contents: write」的耦合断言。
  **反例验证**：手动把 `write` 改回 `read`，selftest 变为 `213 通过 / 1 失败`，
  红的正是那一条（不是别处连带失败）

## L-029 只断言「请求发出去了」＝假绿 —— 403 也是发出去了

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-20`
- **判据**: 
  - 写操作类断言必须落在**结果**上（响应里的 `merged: true`、回帖里的"已自动合并"），
    不能只落在"发出了某个请求"
  - 反向也要测：**把下游改成失败**（403 / 500 / 超时），断言必须红。
    这叫「击穿依赖」，和 Break Check 击穿被测逻辑是同一件事的两个方向
- **症状**: 写 `tools/ci/e2e-command.js` 验证 `/merge` 时，第一版断言是
  「确实调用了 `PUT /pulls/7/merge`」。这个断言在**合并被服务端拒绝时依然全绿** ——
  因为 403 的那个请求也是"发出去了"。它证明的是"代码走到了那一行"，不是"这件事成功了"
- **根因**: 把"调用"当成了"结果"。而 mock / 桩最大的诱惑正在这里：
  只要桩答应了，人就以为链路通了 —— 但桩答应不代表服务端答应，
  服务端答应也不代表结果符合预期
- **证据**: 2026-11-12 写 e2e 时自查发现：第一版 34 项全绿里，没有一条能区分
  "合并成功"和"合并被服务端拒绝"。补了两处 ——
  ① 断言回帖含「已自动合并」（只有 `res.merged` 为真时才会出现）；
  ② 新增「服务端 403」场景（它本身就是反向用例：断言不谎报成功、且把失败回帖告诉人）。
  补完 39 项。注意**这不是"加了一条断言"，是把断言的对象从"调用"换成了"结果"**。
  2026-11-13 升格 CS-20：`verify_harness_discipline.js` 的 R7 把「结果断言 + 403 反向场景」钉成配对不变量，
  另有 B2 段用真 diff 文本验「解析 → 判据」整条链路（只验判据不验解析，等于没验）

## L-030 脚本里写死本机私有路径 —— 配置被绑死在一台机器上

- **Seen**: 1×
- **状态**: PROMOTED → docs/code-standards.md#CS-18
- **判据**: 
  - 配置一律走环境变量；代码里不要写"从某个固定目录读"
  - 文档给命令时，凭据位置写 `GITHUB_TOKEN=…`，不写某个具体文件路径
  - 门禁要有「本机路径」这一类规则（Windows 用户目录 / macOS·Linux 家目录 / `~/.xxx/`），
    并且**排除 URL 里的同名片段**，否则一条正常链接就会把门禁逼成噪音
  - 历史审计可以不查路径（改不掉，只会每周红一次然后被无视），但**新增必须拦**
- **症状**: 几个脚本的用法说明、错误提示里写着「从某个本机私有目录读 token」，
  其中两个脚本直接去读那个目录。仓库里**没有任何密钥**，所以凭据门禁一条都没报 ——
  但 clone 的人照着做只会得到"文件不存在"，而他没法判断是自己没配好还是文档写错了
- **根因**: 把「我这台机器上怎么跑通的」当成了「这个项目怎么跑」。
  门禁当时只认"长得像密钥的东西"，而一条路径既不含密钥、也没有异常形态，
  在所有规则下都是干净的。**它不是安全问题，是可用性问题** ——
  所以谁也没把它当成门禁该管的事
- **证据**: 2026-11-12 用户指出「门禁有问题，本机路径也进仓库了」。全仓 11 处引用，
  2 个脚本真的去读那个目录（其余是用法说明与错误提示）。
  修法：改成只读 `GITHUB_TOKEN`；`scan_secrets.js` 增 `PATH_RULES`（3 条，全 block）
  + selftest 13 条断言；用真实暂存内容验证过拦截（**exit 1**，不是只在单测里红）；
  反例夹具本身必须长得像真路径，用 `pj-secret-ok` 逐行豁免并写明理由。
  踩到的一个细节：Windows 路径的 `[\\/]{1,2}` 量化在**转义 3 层**时会漏，
  而漏掉的正是"最像真实配置"的那种写法 —— 改成 `+` 不设上限

## L-031 门禁只盯文件、不盯提交信息 —— 代价是三轮重写历史

- **Seen**: 1×
- **状态**: PROMOTED → docs/code-standards.md#CS-19
- **判据**: 
  - 任何「防止 X 进仓库」的检查，都要问一遍：X 还会从哪些**别的通道**进来？
    （文件内容 / 文件名 / 提交信息 / 提交身份 / 分支名 / tag 名 / PR 描述）
  - 提交信息与提交身份要独立成一层，挂在 `commit-msg` 钩子上（`pre-commit` 时 message 还没定稿）
  - 禁止清单要分清「功能必需」与「纯叙述」：文件里的盘符路径常常是功能必需，
    message 里的则一定只是"我本机怎么跑的"
- **症状**: 门禁把文件内容守得很严（16 条凭据规则 + 本机路径），但 **commit message 从来没被扫过**。
  于是外部项目名、本机盘符路径、私人邮箱一路写进历史并推上 GitHub；
  用户连着两天指出，最后靠三轮 `filter-branch` 才清干净
- **根因**: 直觉把「敏感信息 = 文件里的一段字符串」当成了全部。
  而 message 是**同等的公开面**：跟着 clone 走、`commit/<sha>.patch` 里能读到 `From: … <邮箱>`。
  更讽刺的是：项目里早就有「凭据扫三道（commit/push/CI）」的完整机制，
  唯独没给 message 做同样的三道 —— **机制是照抄自己就有的结构，缺的是"意识到还有这一层"**
- **证据**: 2026-11-12~13。全仓 214 个提交里 8 个命中；三轮重写（`--msg-filter`，tree 零变化）；
  GitHub 侧旧 SHA 需等平台 GC。补的护栏：`scan_secrets --message=` + `commit-msg` 钩子 +
  `--push` 扫 message 与身份 + selftest H 段 19 条断言。
  另有一条踩出来的细节：盘符正则若不排除左侧字母数字，`https://` 里的 `s://` 会被当成盘符 ——
  实测一次误报 772 条

## L-032 `git reset --hard` 会连工作区没提交的改动一起清掉

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-22`
- **判据**: 
  - 只想撤提交、保留改动 ⇒ `git reset --mixed HEAD~1`（或 `--soft`）
  - 造测试提交做验证时，**先提交、再验证**；或者干脆不造提交（直接跑钩子脚本、把 message 写进临时文件）
  - 任何 `--hard` 之前先看 `git status`：有未提交改动就别用
- **症状**: 为了删掉一条刚造的测试提交，用了 `git reset --hard HEAD~1`。
  提交没了，**同时把工作区里正在改、尚未提交的 8 处源码修改也一起回滚了** ——
  表现为"钩子在跑但扫描器不认识那个参数"，白排查了一轮
- **根因**: 只想撤销「一个 commit」，但 `--hard` 的语义是「让工作区与索引都回到那个提交」，
  它不管你上面有没有没保存的活。而当时恰好是先写代码、后造测试提交、再回滚 ——
  顺序一旦反过来就不会出事
- **证据**: 2026-11-13 补提交信息门禁时踩到。恢复办法：重做那 8 处编辑（无代码损失，只是返工）。
  更省事的做法已经写进判据：`sh .git/hooks/commit-msg <临时消息文件>` 可以不产生任何提交就验证钩子

## L-033 错题本里的「判据」也会过时、也会写得太宽 —— 硬化前必须实测

- **Seen**: 2×
- **状态**: OPEN
- **判据**: 升格前先做两件事 —— ① 按判据**反向**去仓库里找现存反例（有没有
  合规代码会被它误伤）；② 真跑一次受影响的代码，别只看注释和文档。
  判据太宽就先修判据再硬化，别靠豁免清单硬压
- **症状**: 准备把一条 OPEN 升格时，照抄它的判据做成护栏，结果护栏一上线就把
  两个正常工作的脚本判红
- **根因**: 判据是**事故当天**写下的，描述的是当时的环境与当时的理解；
  环境会变（沙箱策略、依赖版本），理解也会偏（把「某类外部 exe 起不来」
  写成了「所有同步子进程都不许用」）。错题本没有「判据是否已复核」这个字段
- **证据**: 2026-11-13 两次捕获：
  ① 硬化 L-017 时发现：`spawnSync` 判据若照抄成禁令，会误伤
  `check_artifact_freshness.js`（3/0）、`probe_timezone_display.js`（41/0）
  及 20+ 处 `execFileSync('taskkill')`。最终改成「同步子进程必须消费
  `status`/`error`」，见 CS-20 与 `verify_harness_discipline.js` R6。
  ② 同日 R4 增量第一版写成「拦所有新增 `process.exit(`」，拿真实历史
  `--range=HEAD~2..HEAD` 一跑就被 `tools/ci/pr-review.js` 的
  `.catch(e => process.exit(4))` 打红 —— 那是合理的错误退出，不是汇总收尾。
  ⇒ 全量规则与增量闸门收成**同一个判据** `exitAfterSummary()`（L-004 同族），
  并补「catch 退出放行」的配对反例；收窄后同一段历史由 1 处命中变 0 处。

## L-034 护栏已经补上了，错题本还写着「待补」—— 状态本身也会漂

- **Seen**: 1×
- **状态**: OPEN
- **判据**: 每次集中硬化前，先按「证据栏里的套件名」反查 runner 是否已注册、
  该套件是否全绿；已硬化就当场改状态。**别只信状态文字，去查护栏在不在跑**
- **症状**: 9 条 OPEN 里，有 4 条的护栏其实早已进 runner 并长期全绿，
  但状态文字还停在「脚本护栏待补 / 尚无护栏」，看起来像一堆没干的活
- **根因**: 修 bug 时改的是代码和证据，状态行不在「必改清单」里；
  而错题本校验只查 `Seen ≥ 3` 与 `PROMOTED` 锚点存在，
  **查不出「已硬化却仍标 OPEN」** —— 假的是状态，不是护栏
- **证据**: 2026-11-13 体检发现 L-018（`probe_alert_threshold`）、
  L-019（`probe_timezone_display`）、L-020（`verify_dose_push`）、
  L-029（`e2e-command` 结果断言 + 403 场景）四条均已有护栏，
  状态却未同步；同批已全部改 PROMOTED。
  ⇒ 护栏：`lessons.js` 的 `staleGuardClaim()` —— 状态写「待补 / 尚无护栏」
  但证据点名了已注册套件就判红；自带 4 条反例，并用 `--file=<副本>`
  真实验过 `exit 1`、红在预期那条。同类漂移由 `workflow-perms.js` 守
  「套件已注册却没接进 CI」那一边

## L-035 护栏「抠源码 / 注入反例」对行尾和作用域的假设，会让它自己先假绿

- **Seen**: 1×
- **状态**: OPEN
- **判据**: ① 从源码抠函数/抠路由一律 `\r?\n` 容错，抠不到要显式报 `missing`，不许 `FAIL += N` 蒙混；② 反例注入必须**自检锚点命中**（`poisoned !== 原串`）；③ 零写入这类"作用域型"契约要连**路由调用的 helper 一起扫**，只扫路由体等于留后门
- **症状**: 第 88 套首跑报 `26 通过 / 14 失败`，其中 8 项根本没执行（抠不到函数直接 `FAIL += 8`）；「往路由里写一句 DELETE」的反例显示通过，但其实一个字都没注入进去
- **根因**: `export.js` 全文件 CRLF，护栏的抠函数正则写死 `\n}\n`、反例注入锚点写死一整段 LF 字符串；`String.replace` 没匹配上时**静默返回原文**，反例于是"测了个空气"
- **证据**: 2026-11-27 `verify_checkup_keepsake.js` 首跑与修复；真实反例注入 `negative_keepsake.py` 两轮（helper 里 `db.run` / `writeFileSync`）验证静态契约与运行时逐表逐文件快照都会红，逐字节恢复后 45/0

## L-036 「最后一道保险」和显示路径各走一套候选，早退还让它只保住不需要兜底的那些

- **Seen**: 1×
- **状态**: OPEN
- **判据**: ① 候选链不许以「登记路径不存在」早退，三个候选都要独立试；② 显示、体积 stat、打包必须共用同一份「实际可读文件」，体积防护统计真正会读进内存的那一份；③ 清单写明打包的是原件还是转码副本，不许冒充；④ 隐藏直链前必须枚举**所有**会让后端返回 JSON 的预检分支（超限 / 可读数为 0 / 无数据），不能只拦一个
- **症状**: 第 88 套 53/0 全绿，但「登记的 `.heic` 已被清掉、磁盘只剩同名转码 `.jpg`」的旧记录，纪念册出空白页、原始文件包里也找不到；另外 ZIP 预检 `readable=0` 时前端仍放行隐藏直链，把 `code=1001` 的 JSON 存成 `.zip`
- **根因**: `_ckImageCandidates` 以 `_ckSafePath(r)` 开头 `if (!p) return []` 早退 —— 候选链（HEIC 兄弟 `.jpg`、`thumbnail_path`）只在原路径存在时才跑，而恰恰是原路径失效的那批旧数据需要它；ZIP 又只看 `_ckPrepareSizes` 的 `_path`（登记路径），没用候选链 ⇒ 「PDF 看得见」与「ZIP 取得回」是两套口径。前端预检只拦 `over_limit`，漏了 `readable=0` 这个同样返回 JSON 的分支
- **证据**: 2026-11-27 `verify_checkup_keepsake.js` 补断言后首跑 59 通过 / 6 失败（红在候选链真跑、两条静态契约、ZIP 收录与清单标注），修复后 65/0；真实文件级 Break Check 注入早退 + 去掉前端拦截 ⇒ 4 条红，逐字节恢复后全绿；E 段独立 DB 副本起真后端证实 `readable=0` 时直链返回 `1001` JSON 而非 `PK`；同步收紧 `verify_checkup_reports_pdf.js` 的 `no-real-size` 契约并补反例锚点自检，gate 13 套 / 289 项 / 0 红灯

## L-037 签名后改包内容 = 包内校验清单失效 = 上架被拒

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-23`
- **判据**: 签名包必须逐项比对 `checksums.json` 与实际文件哈希，**0 处不符**才算可上传；
  只看「签名文件存在」或「构建成功」都不够
- **症状**: 开发者中心报「应用包格式或签名校验失败，请检查后重新打包上传」，
  但 `fnpack build` 成功、签名条目齐全、Step 6 解包验证也全绿
- **根因**: `build.ps1` 在 fnpack 签名**之后**跑 `fix_fpk_modes.js` 改权限，
  它把 `app.tgz` 重新 gzip（内容变了）却不更新 `META-INF/checksums.json`、
  也不重新签名 ⇒ 清单里的 app.tgz 哈希与包内实际文件不符
- **证据**: 2026-12-05 v0.0.36；原始包 0 处不符，后处理包 1 处不符（app.tgz）；
  护栏 `tools/verify/verify_fpk_integrity.js`（静态守卫 + 包内逐项比对 + 双反例）

## L-038 数据迁移没有版本号 ⇒「没迁完」会被记成「已是最新」

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-24`
- **判据**: 任何「按现状推断该做什么」的迁移，都必须同时记录**迁移后的状态**；
  状态只在迁移全部成功时推进，失败保持旧值（下次重试，ADD COLUMN 幂等）
- **症状**: 老库升级时某个 `ALTER TABLE` 失败，日志里只有一行 error，随后照样启动、
  「数据库就绪」照打；下次启动也不再重试 —— 结构永久缺列，而用户不知道
- **根因**: `migrateDb` 只按「列在不在」判断，失败只 `log.error` 不计数；
  库里也没有 `PRAGMA user_version`，无法区分「迁移成功」与「迁移失败后凑合跑」
- **证据**: 2026-12-05 增加 `SCHEMA_VERSION` + `user_version` + 失败计数 + 降级检测；
  护栏 `probe_schema_version.js`（18 项：静态契约 + 老库/新库/全新库三场景真跑 initDb
  + 摘掉写版本/降级检测两个反例）

## L-039 内存库的「三层落盘」再完整，也挡不住 fsync / 双实例 / 无备份

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-25`
- **判据**: 本地优先应用要问三句：写完 fsync 了吗？第二个实例怎么被拦？
  没有手动备份时能回退到哪？
- **症状**: 断电后最后几次写入消失（接口都报成功）；两个实例同时启动互相覆盖；
  从没手动备份过的用户，库损坏后只能空库启动
- **根因**: ① `writeFile` 只进内核缓存，没 fsync；② Unix Socket 的独占发生在 `listen`，
  而 `initDb → saveDb()` 更早；③ 备份只由用户手动触发，自动兜底不存在
- **证据**: 2026-12-05 加 fsync（内容 + 目录项）、每日 `auto-*` 备份（幂等 / 保留 7 份 /
  不碰手动备份 / 损坏自检认它）、`.instance.lock`（initDb 之前获取、陈旧锁自动接管）；
  护栏 `probe_data_safety.js`（16 项，含真双进程验证）

## L-040 单连接内存库里，两个并发事务会互相回滚

- **Seen**: 1×
- **状态**: PROMOTED → `docs/code-standards.md#CS-26`
- **判据**: `begin` 与 `commit` 之间有没有 `await`；有就必须整段进 `serialize()`
- **症状**: 「记录胎动」快速连点 3 次，界面有时只显示 2 次；回归套件长期 flaky
- **根因**: sql.js 全进程共用一个连接，`beginTransaction()` 在已有事务时直接抛错，
  后一个请求 catch 里的 `rollbackTransaction()` 把前一个未提交的事务一起回滚；
  `await db.run()` 即使 run 是同步的也会让出 microtask，正是交错窗口
- **证据**: 2026-12-06 `services/write-queue.js` + 3 个路由 9 个 handler 串行化；
  护栏 `probe_write_serialization.js` 的负向对照实测「两次点击落库 0/2 条」

## L-041 红灯先分辨是产品坏了，还是护栏被本机环境绊倒

- **Seen**: 2×
- **状态**: PROMOTED → `docs/code-standards.md#CS-27`
- **判据**: 套件连跑三次结论不稳 / 报 `EXIT1` 且无汇总行 ⇒ 先看端口与采样时序，
  把逐次读数打进日志，再决定改产品还是改护栏
- **症状**: 飞书推送套件 `EXIT1` 且无汇总行；「胎动/宫缩计时点击」稳定半红
  「点 3 次计数=2」，一度被当成后端并发 bug 着手修
- **根因**: ① 固定端口 39140 被本机 本地助手 守护进程长期占用，Node 抛
  `Unhandled 'error' event` 直接退出；② 探针固定 3s 唤起、点击后 400ms 读 DOM，
  请求还在路上就采样（逐次诊断：0 → 2 → 3 → 1s 后仍 3，一次没丢）
- **证据**: 2026-12-06 五个推送套件改 `listen(0)`、探针改轮询采样；
  护栏 `verify_harness_discipline.js` 的 `R8-push-dynamic-port`（含反例）；
  连跑三次 `shot_fetal_movement_click` 均 6/0。
  第二次捕获（同日 23:10 全量 CI）：`verify_dose_push` 红「收到 1 条推送 → 实际 2 条」，
  是夹具写死 `23:00` 撞上 `CATCHUP_WINDOW_MIN=180`，改固定参考时钟 +
  `R9-fixed-clock` 后 16/0；把时钟挪回 23:10 可精确复现 15/1
---

## L-042 不经过 Express 的输入通道，一次同步抛错就能让整个应用退出

- **Seen**: 1×
- **状态**: OPEN（护栏已齐，等第二次捕获再升格）
- **判据**: 凡是「用户输入 → 同步回调」的入口，都要自问三句：解析失败有没有兜住？
  每条 return 路径有没有关掉 socket？解析结果是否可能是 `null`/标量却仍被当对象读字段？
  验收必须起真进程打一次畸形输入，再查进程存活 —— 只看源码断言证明不了没崩。
- **症状**: 三种打法都能让进程直接消失：① 带 Upgrade 头的 `GET http://[::1 HTTP/1.1`
  崩在 `new URL()`；② 非 WS 路径的 upgrade 请求永远挂住 socket；③ 已连上的客户端
  发 4 字节 `null`，崩在读 `payload.type`。三种都在真子进程里复现过，
  `server.js` 的 `uncaughtException` 会「补落盘后 `process.exit(1)`」，
  于是表现为整个 NAS 应用掉线，而不是一个 400/404。
- **根因**: `server.on('upgrade')` 与 `ws.on('message')` 都是 **EventEmitter 回调**，
  Express 的 error handler、路由 try/catch、`verifyAuth` 一个都拦不到；
  原实现只在心跳定时器里做了自保（注释还写着「定时器回调必须自保」），
  没意识到另两条回调同样是「抛出即进程退出」。另外 `JSON.parse('null')` 是**合法 JSON**，
  得到 `null` 而不是抛错，所以「try/catch 包住 parse」根本挡不住第三条。
- **证据**: 2026-12-06 `websocket.js` 加 `rejectUpgrade()`、upgrade 整体 try/catch、
  报文结果归一与整体兜底、`ALLOWED_TYPES` 白名单；护栏
  `probe_websocket_hardening.js` 39/0（10 条静态契约逐条反例 + 真子进程三类攻击
  + 20 个非 WS upgrade + 正常握手/ping-pong + fnos 401/101）。
  恢复旧行为后 32/7 红在「进程仍存活」，逐字节还原后 39/0。
---

## L-043 「上传先落临时目录」只写成规范不派护栏，第三条链路就会掉队

- **Seen**: 1×
- **状态**: OPEN（护栏已齐并覆盖三条上传链路）
- **判据**: 加任何「所有 X 都必须…」的规范时，护栏要么按 glob 扫全集，要么显式列全名单
  并说明“这条是全集”；只列当时在场的样板文件，新链路一定会漏。
  另外：**验证「落盘位置」不能只断客户端 socket** —— 实测 multer 在请求报错时会自己
  unlink，两种实现的最终目录都干净（第一版断言两边全绿 = 安慰剂）；
  能区分的只有「上传中途 `SIGKILL` 进程」，因为那时没有任何清理机会。
- **症状**: 日记插图用 `multer.diskStorage` 把文件**直接写进最终目录** `PHOTOS_DIR/diary`，
  而相册与产检照片早已改成「先落 `.upload-tmp` 再 rename」。表现不是报错，而是：
  进程被硬杀/容器回收后，最终目录里多出一张写了一半的图（正常路径、接口 200、
  图片能显示，全都看不出问题），且它不在启动清理的扫描范围内 —— 永久孤儿 + 644 权限。
- **根因**: CS-25 #8 早就写了「上传临时目录必须独立」，但护栏只盯了
  `photo.js` / `checkup.js` **两个**文件（`probe_data_safety` 的循环写死了名单）。
  规范是文字，护栏才是执行 —— 守卫少写一个文件名，就等于给“第二个平行实现”留了门。
- **证据**: 2026-12-06 `daily-record.js` 改为 `dest: UPLOAD_TMP_DIR` + 校验后 rename，
  失败路径就地 unlink 临时文件，并删掉无用的 `_getDiaryDateDir`；
  `probe_data_safety.js` 的上传目录循环加入第三个文件名（加名前先跑出 2 条红）；
  `e2e_diary_image_upload.js` 扩到 14 项，新增「硬杀 → 残骸只在 .upload-tmp → 重启后被清」。
  Break Check：改回直接写最终目录 ⇒ 11 通过 / 3 失败，`cut.png` 真的出现在最终目录；
  逐字节还原后 14/0。
---

## L-044 超时 ≠ 服务端失败：长任务要先对齐每一层的时间预算

- **Seen**: 1×
- **状态**: OPEN（护栏已齐，等第二次捕获再升格）
- **判据**: 加/改任何可能超过 30s 的接口，都要问：axios 的 timeout、
  CGI/网关的超时、前端按钮 loading 状态三者是不是同一口径？
  超时文案有没有告诉用户「服务端可能仍在处理，请勿重复操作」？
  放宽要**逐接口**放宽，不许把全局 timeout 一起调大（断网时普通请求会干等）。
- **症状**: 按孕周分册导出实测 45 张/368MB 约 250s，但前端 axios 默认 30s、
  CGI 的 curl `--max-time 60`。大库备份/恢复走 axios，超时后弹「备份失败」，
  按钮重新可点，而后端**还在复制文件**；用户再点一次 `/restore-latest`
  就是两个整库覆盖并发。三层各自「合理」，合起来是数据风险。
- **根因**: 超时预算散在三个文件里，谁都没把它当成一条跨层契约；
  性能优化把单次导出从几秒拉到几百秒时，没人回头看代理与客户端的上限。
  而且 axios 的 `timeout of 30000ms exceeded` 只说客户端放弃，不说服务端状态。
- **证据**: 2026-12-06 `api/export.ts` 三条长任务显式 `LONG_TASK_TIMEOUT=600000`、
  `api/client.ts` 拦 `ECONNABORTED` 改文案、`index.cgi` 改可配置的
  `PJ_CGI_MAX_TIME:-600`；护栏 `probe_long_task_timeouts.js` 32/0（8 条静态契约
  逐条反例 + 数值真解析 + 假 curl 真跑 CGI 片段验默认 600/覆盖 7/旧版 60）。
---

## L-045 长任务只 cleanup 不中止：客户端取消后，服务端仍在替他跑完

- **Seen**: 1×
- **状态**: OPEN（护栏已齐，等第二次捕获再升格）
- **判据**: 任何「循环里逐块生成 + 流式写响应」的路由，close 回调要能回答三问：
  ① 用 `!res.writableFinished` 区分断连与正常完成了吗（正常完成不能误判）？
  ② 先 `destroy()` 正在写的流、再删临时目录了吗（句柄没关 = 删不掉）？
  ③ 循环每块开头查中止标记并 `archive.abort()` + `return` 了吗？
  另外 catch 里断连要**静默返回但留可观测日志**，不能把客户端 EPIPE 记成产品失败 ——
  否则下次真出故障时，日志里全是噪音没人看得见。
- **症状**: 按孕周分册导出是逐本生成的长任务（45 张/15 册约 250s）。两条路由
  都写了 `res.on('close', cleanup)`，但 cleanup 只删临时目录：客户端取消下载后
  生成循环毫不知情，继续一本本渲染；正在写的流没关，Windows 上 `rmSync` 还会
  失败留下残骸，日志里 `Cannot call writev after a stream was destroyed` 被记成 ERROR。
  界面上什么都没有，只有 CPU 和内存白烧 —— 反复「点导出再取消」就是放大器。
- **根因**: 把「清理资源」和「停止工作」当成了一件事。`res` 的 close 在正常完成与
  客户端断开时都会触发，只挂一个删目录回调，等于**只处理了副作用、没处理主循环**。
  长任务一旦改成逐块产出（`archive.file()` 排队 + `await` 逐本生成），就必须有
  跨 await 边界可见的中止标记。
- **证据**: 2026-12-06 两条分册路由加 `aborted` / `pendingStream` / `archive.abort()`
  与 catch 分支日志；护栏 `probe_export_abort.js` 29/0（两条路由各 7 条静态契约逐条反例
  + 真子进程 12 本册「收到响应头即断开」+ preload 计数 + 临时目录/进程存活核验）。
  Break Check：把四处 `if (aborted) {` 改回 `if (false) {` ⇒ 21 通过 / 8 失败，
  动态三条断言（停止日志 / 不记失败 / 无流已销毁噪音）同时变红；逐字节还原后 29/0。
---

## L-046 「挂了 verifyAuth」不等于「这个字段谁都能看」

- **Seen**: 1×
- **状态**: OPEN（护栏已齐，等第二次捕获再升格）
- **判据**: 加任何**排查/诊断/环境**类字段时，单独问一句：这个字段里的值是
  「用户操作需要」还是「管理员排障需要」？后者要按 `is_admin` 单独分档，
  且 dev 放行口径必须与 `requireAdmin` 一致。前端要有对应的「字段为 null 时收起」
  兜底（本项目是 `v-if="diag"`），不能靠服务端删字段让界面白屏。
  护栏断言要落在**真实响应体**上（搜指纹串），不能只查源码里写了分档函数。
- **症状**: `/storage-info` 的日常字段（默认备份落点 / 授权目录 / 手动目录）确实是
  每个家庭成员都要用的，但同一个响应里的 `diag` 由 `_buildDiagnostics()` 生成，
  含 `pid/uid/gid`、Node 版本、全部 `TRIM_*` 环境变量原始值、应用安装目录与
  共享目录的文件名列表。路由连 `verifyAuth` 都没挂，也不在文件头的鉴权分档注释里 ——
  于是一个「只分 🔴 requireAdmin / 🟢 verifyAuth」的两档模型，把环境指纹
  顺手发给了所有已登录账号；而 `/api/health` 早就按「匿名只回最小集」分级过。
- **根因**: 鉴权是按**路由**建档的，信息敏感度却是按**响应字段**分的。
  一个「日常功能」接口里夹带一个排障字段时，两档模型必然把它算进低敏感那档。
  注释里写了「日常导出走 verifyAuth」，没有一条是「诊断字段只给管理员」。
- **证据**: 2026-12-07 `/storage-info` 挂 `verifyAuth` + `_canSeeDiagnostics(req)`
  （dev 放行 / fnos 仅 `is_admin === 'true'`）+ 鉴权分档注释补 🟡 特例；
  护栏 `probe_storage_info_diag.js` 27/0（6 条静态契约逐条反例 + fnos 真服务
  三种身份 + 9 类指纹串搜索 + 日常字段与进程存活核验）。
  Break Check：改回 `diag: _buildDiagnostics()` ⇒ 22/5，普通成员 9 类指纹全泄露；
  逐字节还原后 27/0。
---

## L-047 「路径越界」判据升级了，读接口还在用旧的那份手写版

- **Seen**: 1×
- **状态**: OPEN（护栏已齐，读/删两侧都有动态断言）
- **判据**: 任何安全判据（路径锚定、鉴权、大小上限）升级时，先
  `grep` 出这条判据的**所有**调用点 + 所有**手写同款判断**的地方，逐个改；
  护栏要按「接口 × 动作（读/写/删）」铺开，而不是按「这个功能测过了」收工。
  另外：验证软链逃逸不必依赖 `fs.symlinkSync` 的普通类型（本机 `EBADF`），
  目录 **junction**（`type:'junction'`）在 Windows 无需管理员、在 Linux 退化为目录软链，
  两边都能造出「字面在目录内、实际在目录外」的场景。
- **症状**: 在照片目录里放一个 `evil -> ${DATA_DIR}` 的联接（junction/软链），
  库里的 `file_path` 写成 `PHOTOS_DIR/evil/pregnancyjournal.db`：
  `DELETE /photos/:id` 被正确拒绝（只删记录不动文件），
  但 `GET /photos/:id/file` 返回 **200 且把整库字节吐出来**，`/thumbnail` 同理。
- **根因**: 2026-12-06 给 `path-guard` 加的「先字面、再 realpath、再判」只覆盖了
  **删除侧**与产检报告下载侧；`photo.js` 的两个**读**接口各自内联着
  `resolvedPath.startsWith(dir + path.sep)`，而且旁边还写着注释
  「必须拼 path.sep 再比前缀」—— 说明当时以为「拼了 path.sep 就算安全」，
  并不知道同一个文件里的删除侧早已换成 realpath 判据。
  护栏也只测了删除侧 + 报告下载，`GET /photos/:id/file` 一次都没被正面测过。
  这与 L-043 同源：**判据升级时按「功能」补护栏，而不是按「链路」补**，
  于是同一条规则在「读/写/删」三条路上只落地了一条。
- **证据**: 2026-12-07 `path-guard.js` 抽出 `isAllowedUnder(p, dirs)`（`isAllowed` 改为
  调它，判据一字未改），`photo.js` 两个读接口改为
  `pathGuard.isAllowedUnder(p, [PHOTOS_DIR, MEDIA_DIR])` —— 目录集合保持不变，
  避免顺手把「备份目录」也变成可下载范围；
  `verify_path_guard.js` 新增 H 段（junction 逃逸 + 对照组合法文件仍 200），42/0。
  Break Check：把两处改回字符串前缀判断 ⇒ 32 通过 / 4 失败，
  `status=200` 且响应体含 `LINK_SECRET_67890`（真泄露）；逐字节还原后 42/0。
---

## L-048 `setDate(NaN)` 不会让查询"查不到"，反而让**上界失效**——断言选错方向就是安慰剂

- **Seen**: 1×
- **状态**: OPEN（两处已夹取，护栏按「不能多」的方向断）
- **判据**: 
  - 参数解析类缺陷，断言必须写**方向**：坏实现会「多」还是「少」？两边都要断
    （本例：造一条 3 天后 + 一条 30 天后，`days=abc` 必须**只有**前者）。
  - 凡是「NaN / Invalid Date 走进比较」的路径，先问「它变成字符串后是什么，和谁比较」——
    `NaN-NaN-NaN` 在字典序里**大于**任何数字开头的日期，是"全量返回"而不是"空"。
  - 别用「还能查到某条」当断言：那是"修复前后都成立"的句式，天生没有区分度。
- **症状**: `?days=abc` ⇒ `parseInt('abc')` = NaN ⇒ `setDate(getDate()+NaN)` ⇒ Invalid Date ⇒
  上界变成字符串 `NaN-NaN-NaN`。但接口**不报错也不返空**，而是把**所有未来提醒一次性全返回**
  ——"未来 7 天"这个窗口静默消失。页面上看不出异常（就是列表变长了）。
- **根因**: 业务层 `parseInt(days)` 无 radix、无夹取（`dashboard.js`、`reminder.js` 同一处写法）；
  **判断层**：我第一反应是「区间恒假 ⇒ 空列表」，据此写的断言是「`days=abc` 还查得到那一条」。
  实测 SQLite 按字符串比较，`'2' < 'N'` ⇒ `trigger_date <= 'NaN-NaN-NaN'` 对任何正常日期成立
  ⇒ 上界失效、结果**变多**。于是那条断言在"坏实现"下也通过 —— 又一条安慰剂（同 L-043）。
  Break Check 一跑就露：0 失败。
- **证据**: 2026-12-07 `reminder.js` / `dashboard.js` 改为
  `Math.min(Math.max(parseInt(days,10) || 默认值, 1), 365)`；
  `probe_boundary_conditions` M 节新增 4 条（默认窗口只含 3 天后、`days=abc` 不含 30 天后、
  越界夹到 365、dashboard 同样），124/0。
  Break Check：改回 `parseInt(days)` ⇒ 2 条红（`len=2 含30天=true`、`events=2`）；还原后全绿。
---

## L-049 备份的路径映射表写的是「我以为的文件名」，不是「包里真实的文件名」

- **Seen**: 1×
- **状态**: OPEN（映射值改为实际 basename；护栏按「映射必须指向包内真实文件」铺开）
- **判据**: 
  - 「映射表 / 清单 / 索引」里的名字，必须**逐字等于**它指向的那个文件的实际文件名。
    中间隔着一层改名，就要在同一条断言里把两头连起来，否则两边都能各自"看起来对"。
  - 备份类代码的护栏写成通用不变量最划算：
    `_file_map` 的每个值都必须能在 `files/<section>/` 下 `existsSync`。
    一条断言覆盖将来新增的每一种文件类别，不必逐类补。
  - 造样例要挑**逃过过滤条件的那种**：本例必须用 `thumb_` 开头的视频缩略图，
    用图片缩略图测是安慰剂（它根本不进备份）。
- **症状**: 手机相册里的视频，备份 → 恢复后缩略图 404。数据库里存的是
  `photos/thumb_thumb_xxx.jpg` —— 这个名字从来没被创建过。重启后
  `media-backfill` 重新生成 `thumb_xxx.jpg` 才自愈，所以只在「恢复完还没重启」
  这段窗口里看得出来，极易被当成缓存没刷。
- **根因**: 备份时 `copyToBackup()` 按 `basename` 存文件，映射表却写
  `thumb_${basename}`；恢复时直接拿映射值当文件名 `path.join(目录, 映射值)`。
  两个名字从写下的那一刻就不相等。图片缩略图叫 `xxx_thumb.jpg`，被「派生文件不进备份」
  的过滤挡掉了，**恰好**绕开了这条；视频缩略图叫 `thumb_xxx.jpg`（不以 `_thumb.jpg`
  结尾），正好落进坑里 —— 自测时只看相册图片，永远发现不了。
- **证据**: 2026-12-07 `export.js` 第 1、2 步两处 `thumb_${fn}` → `fn`。
  `probe_boundary_conditions` M 节新增 ④（造 `vidprobe.mp4` + `thumb_vidprobe.jpg`，
  备份后遍历 `_file_map` 逐项 `existsSync`，再恢复并回查 `thumbnail_path`），141/0。
  Break Check：改回 `thumb_${fn}` ⇒ 3 条红，失败详情直接打出
  `...\photos\thumb_thumb_vidprobe.jpg`；还原后逐字节一致、全绿。
---

## L-050 「先清空再写入」的恢复流程里，被跳过的行必须报给用户

- **Seen**: 1×
- **状态**: OPEN（四个入口都回报 `dropped_rows`；护栏按「提示里必须出现」断）
- **判据**: 
  - 凡是「先 DELETE 再 INSERT」的恢复语义，任何一行没写进去都要出现在**接口提示**里，
    不能只 `log.warn` —— 服务端日志用户看不见。
  - 统计口径分三种：声明行数、写入行数、丢弃行数。接口回报必须是后两者，
    不能让"声明行数"冒充"恢复行数"。
  - 断言要断「提示里有」+「字段值对」两条：只断 `code === 0` 是安慰剂（修复前后都过）。
- **症状**: 从另一台机器恢复备份，接口回「恢复完成: N 条记录」，但手机相册里少了几张
  —— 那几条记录的文件路径在原机器上就丢了（备份时文件已不在），恢复时被路径锚定整行丢弃。
  用户在界面上找不到任何提示，只能靠"我记得有这张"发现。
- **根因**: `writeTable()` 早就会返回 `{count, failed, dropped}`，但 `/restore` 只判
  `failed > 0` 就回滚，`dropped` 没人接；`/restore-latest` 更严重，`results` 和
  `total_rows` 用的是**备份里声明的行数**，丢掉之后数字还更大。
  「丢弃」本身是对的（路径在本机读不到，写进去也是坏行），错的是**没说**。
- **证据**: 2026-12-07 `export.js` `/restore`、`/restore-latest`、`/import-json`、
  `/import-dir` 四个入口回报 `dropped_rows` 并写进 message；`/restore-latest` 改回真实写入数。
  `probe_boundary_conditions` M 节新增 ⑤（data.json 里塞一条越界路径行），141/0。
  Break Check：去掉 `dropped_rows` 与提示文案 ⇒ 2 条红（`{"total_rows":2,...}` 无 dropped、
  提示只剩「恢复完成: 2 条记录」）；还原后全绿。
---

## L-051 判据里的路径比较：分隔符和结尾斜杠，少归一化一个就整条失效

- **Seen**: 1×
- **状态**: OPEN（两侧都归一化；`C:\Windows` 无结尾斜杠也命中）
- **判据**: 
  - 路径前缀比较的两个坑必须一起处理：**分隔符**（`\` vs `/`、大小写）和**结尾斜杠**
    （`/vol1` 与 `/vol1/` 是同一件事）。安全写法：比较 `(目标 + '/').startsWith(模式)`。
  - 归一化只做一侧等于没做。凡出现 `replace(/\\/g,'/')`，同一个函数里所有参与比较的
    常量、模式、白名单都要跟着归一化。
  - 这类"闸门失效"很难从行为上观察（后面的兜底会拦住），但**文案不同**就是可观测的：
    断言断"哪条分支回的话"，比断 `code` 有区分度。
- **症状**: `/browse-dir` 的「敏感系统目录」闸在 Windows 上从未生效过。传 `C:/Windows`
  进去，返回的是笼统的「超出授权范围」，而不是「不允许访问系统敏感目录」。
- **根因**: 比较前把路径里的 `\` 统一换成了 `/`，模式表却仍写 `'C:\\Windows\\'`
  （= `C:\Windows\`）⇒ 永远不相等。**第一次修只换了分隔符，仍然不匹配** —— 因为
  请求里的 `C:\Windows` 没有结尾斜杠，而模式带一个；是护栏当场跑红才发现的。
- **证据**: 2026-12-07 `export.js` `/browse-dir` 归一化模式并改为
  `(lowerPath + '/').startsWith(模式)`。`probe_boundary_conditions` M 节新增 ⑦
  （Windows 下请求 `C:/Windows` 必须回「系统敏感目录」，非 Windows 显式跳过），141/0。
  Break Check：去掉结尾斜杠归一 ⇒ 1 条红（回「超出授权范围」）；还原后全绿。
---

## L-052 `catch {}` 吞掉的失败，会让偶发红灯永远查不清

- **Seen**: 1×
- **状态**: OPEN（失败留痕；不改变"不阻断"的语义）
- **判据**: 
  - 「失败可以忽略」≠「失败可以不记录」。catch 里至少留一行原因，
    否则下次红灯只剩一个 `null`，谁也分不清产品 bug 和环境抖动。
  - 值不值得关掉异常，看它是否影响**用户可见结果**；点踩是副作用，可不阻断；
    但它的**可观测性**必须和主流程一样完整。
  - 遇到不可复现的红灯，先看它失败的那条路径上有没有 `catch {}`：
    没有留痕的吞异常，是"再也查不清"的头号来源。
- **症状**: 闸门里「斜杠命令离线端到端」突然 FAIL(2)：陌生人场景的两条断言
  （给评论点踩、点踩用 `-1`）拿到 `null`；同一套件单独跑 8 次全绿、项数也从 37 回到 39
  —— 说明那次运行里有 2 条断言根本没跑成。查日志只有"点了踩 = null"，
  **服务端/子进程侧一句话都没有**，无法判断是连接抖动还是逻辑没走到。
- **根因**: 点踩请求包在 `try { … } catch (e) { /* 反应失败无所谓 */ }` 里。
  "不阻断"是对的（点踩失败不该让命令处理器崩），但一句注释把**诊断信息也一起扔了**。
  于是这个坑只能靠反复重跑猜，违反「红灯不是偶发」——偶发的前提是你至少能说明它偶发在哪。
- **证据**: 2026-12-07 `tools/ci/handle-command.js` 的点踩 `catch` 增加一行
  `点踩失败（不阻断）：<message>`；`selftest.js` 317/0、`e2e-command.js` 39/0 复跑全绿。
  未能复现原红灯（单跑 8 次全绿），因此只做了「让它下次可诊断」，
  **没有**据此改判定逻辑 —— 不能用一个没复现的结论去改产品行为。
---

## L-053 护栏只卡「含版本号」，更新说明就长成工程细节墙

- **Seen**: 1×
- **状态**: OPEN（口径三条已派护栏；「面向用户」仍需人工评审）
- **判据**: 
  - 对外可见的字段（`changelog`、`desc`、商店截图）要单独问一句：**用户读到这句会得到什么？**
    写不出"更安全/不会白屏/不用重复点"，就说明它是写给自己的。
  - 能机械判定的先卡死：含本版号、长度上限、禁累积段；判不了的（是否面向用户）
    写进发版文档当评审项，别指望脚本。
  - 累积段是**反模式**：应用中心按版本展示，历史版本有历史条目；
    一段"包含 x.y.z 及此前"只会把本版真正的变化埋掉。
- **症状**: `manifest` 的 `changelog`（= 应用中心「更新说明」，用户下载更新时看到的唯一说明）
  涨到 547 字，通篇是 `socket 权限 0666→0600`、`X-Trim-Isadmin`、`CORS 预检`、
  `退避 5s→10s→20s→30s`、`回归体系扩至 99 套`，末尾还挂着「包含 0.0.37 及此前的全部更新」。
  这句话来自另一会话的真机修复记录 —— 内容是准的，位置错了：**更新说明不是技术周报**。
- **根因**: 唯一的自动检查是 `build.ps1` 的「changelog 必须含 `V<version>`」。
  只卡"有没有写本版"，不卡"写成什么样"，于是每版都往里加细节、加累积段落，
  而每一项都在当时是正确的、也都能通过检查。官方 manifest 文档那句
  「更新说明应保持简洁，并面向用户表达」从来没被翻译成任何一条断言。
- **证据**: 2026-12-07 `manifest` changelog 重写为 210 字（安全/修复/优化三组，用户视角）；
  `tools/verify/verify_pkg_versions.js` 新增 3 条断言（14/0）。
  Break Check：改回 `V0.0.37 + 累积段` ⇒ 2 红；塞 488 字 ⇒ 长度 1 红；还原后 manifest 逐字节一致。
---

## L-054 热更新 UI 后不 chmod，静态资源 500 会伪装成「应用坏了」

- **Seen**: 1×
- **状态**: OPEN（已写进设备验证文档 §15；未派自动护栏 —— 属于部署手法，不是仓库内可断言的东西）
- **判据**: 
  - 手铺 `ui/` 之后**必须** `chmod -R a+rX ui`，这是部署动作的一部分，不是可选项。
  - 页面卡在加载、控制台全是 500 时，先 `ls -l` 看属主，再看代码 —— 顺序反了会白查半小时。
  - 「改好了还是不生效」先怀疑缓存，用变化的文件名/query 验证，别怀疑构建。
- **症状**: 用 sftp 把新构建的 `ui/` 铺到 `/vol1/@appcenter/pregnancyjournal/ui` 后重启，
  页面永远停在「正在加载…」，`/app/pregnancyjournal/assets/*.js` 返回 500。
  后端接口、数据库、日志全部正常，很容易误判成前端产物坏了或网关抽风。
- **根因**: sftp 落盘的文件属主是 `xiaoke799:600/700`，而应用进程以 `pregnancyjournal`(uid=991) 运行，
  读不到就 `EACCES` → 静态资源 500。**安装包装出来的文件属主是对的，手铺的才错。**
  第二层坑：网关会把某个 URL 的 500 响应缓存住，改好权限后同一 URL 仍然回 500，
  要换 hash（重建前端）或加 query 才破。
- **证据**: 2026-12-07 恢复码版前端热更新，`chmod -R a+rX` 后静态资源恢复 200、
  页面正常渲染（入口 `assets/index-BYb285xR.js`，52 个资源，`ui/index.html 76fc17c7…`）。
---

## L-055 路由是逐个 try/catch 挂的：一个语法错 = 整块功能静默消失

- **Seen**: 1×
- **状态**: OPEN（health 侧已派护栏 `probe_route_load_fail.js`；「启动时该不该硬失败」仍是判断）
- **判据**: 
  - 某个功能整片 404、又没有任何接口报 500 时，**先看启动日志里的「路由加载完成: N/M」**，
    别从业务代码查起。
  - 改完后端任何 `routes/` 文件，`node --check` 每个改过的文件；Break Check 之后必须确认文件已复原。
- **症状**: 备份/恢复/导出**整块**点下去只回 `{"code":404,"message":"接口不存在"}`，
  而进程活着、`/api/health` 照样 200、其他页面全都正常。日志里只有一行
  `路由加载失败: ./routes/export.js`，淹没在启动输出里。
- **根因**: `server.js` 用 `routes.forEach(p => { try { app.use(...) } catch (e) { failedRoutes++ ; log.error } })`
  逐个挂载。任何一个路由文件（或它 require 的 service）有语法错/加载异常，
  结果只是**那一整块不存在**，服务照常启动。`failedRoutes` 当时是函数内局部变量，
  health 看不到它，`status` 永远 `ok` —— 这正是 health 想消灭的「假正常」。
  这次的触发源很日常：给 `services/restore-code.js` 做 Break Check 时手误留下半截 `try`。
- **证据**: 2026-12-07 审查现场；护栏 `probe_route_load_fail.js`（故意弄坏 `routes/logs.js`：
  health 必须 `degraded` + `routes_failed=1`，坏那块 404 是 JSON，别的模块照常 200），
  10 通过 / 0 失败；摘掉 `failedRoutes > 0` 判据立刻红。
---

## L-056 `app stop` 之后 `app start` 会被依赖闸拦，只有 `app restart` 拉得起来

- **Seen**: 1×
- **状态**: OPEN（部署手法，已写进 `docs/device-validation-2026-12-07.md` §17）
- **判据**: 
  - 停过应用之后，**只用 `app restart` 拉起**；看到 `dependency app changes` 不要去找依赖、不要重装依赖。
  - 说「必须走 App Center UI 才能装」之前，先分清是「装」被拦，还是「启动」被拦 —— 这两件事的通道不一样。
  - 用 SSH 做等价重装是可行的：`fpk → app.tgz` 就是安装目录的完整 payload（顶层 `cmd/config/server/ui`），
    铺回去再 `chmod -R a+rX`，效果等于「磁盘代码 = 安装包字节」。
- **症状**: 为了做「按包重装」先 `trim-cli app stop pregnancyjournal --yes`（成功），
  再 `app start` 却报 `Error: app-center start has dependency app changes that require App Center UI`，
  应用停在 `status: stopped`，看起来像「重装把应用弄坏了 / 依赖被判定为脏」。
- **根因**: `trim-cli` 的 `app start` 走的是安装态校验通道，会重新核 `manifest` 里的
  `install_dep_apps`（本项目是 `nodejs_v22`）；停过之后这个通道判定「有依赖变更」就要求走 App Center UI。
  而 `app restart` 走的是运行态通道，不做这层校验 —— 所以**热更重启一直好用，一旦 stop 就拉不回来**。
  同源限制：`app uninstall` / `app install-fpk` 也过不了同一道闸；App Center 自己的 `appcenter-cli`
  又因为 `dial unix /run/trim_app_cgi/rpcbroker: permission denied`（RPC 权限只给应用进程）跑不起来。
- **证据**: 2026-12-07 22:42 按包重装：`app start` 失败 → `app restart` 成功；21/21 路由加载、
  安装目录与 payload 的 `ui/index.html`、`routes/export.js`、`services/restore-code.js` md5 全等；
  重装后九页 UI 与 36 个接口全绿。
---

## L-057 新写的用户可见 message 里带绝对路径，会被出口脱敏整句吃掉

- **Seen**: 2×
- **状态**: OPEN（护栏 `probe_user_msg_paths.js`：取 `SENSITIVE_MSG_RE` 原文当尺子扫全部 message 字面量 + 三接口真链路；`probe_storage_info_diag.js` C 段保留单点断言）
- **判据**: 
  - 写 `message` 时：**只写给用户能操作的结论**（「磁盘剩余空间不足，剩 209 MB」），路径、SQL、errno 一律进 `log`。
  - 想确认文案到底能不能到用户眼前，别只读代码 —— 起一个 `APP_MODE=fnos` 的服务真打一次接口，看返回体。
    静态断言只能证明「写了这句话」，证明不了「这句话活着出去」。
  - 测试钩子可以走环境变量（`PJ_MIN_FREE_FOR_BACKUP_MB`），这样「盘满」这种没法在 CI 里造的场景
    也能用真链路验，不必退化成只查源码字符串。
- **症状**: 给 `/backup` 加前置水位检查，明明返回 `code:1001` + `message: '磁盘剩余空间不足：/vol1/@appshare/... 只剩 209 MB…'`，
  前端却只显示「操作失败，请稍后重试；如持续失败请查看应用日志」—— 用户看不出是磁盘满了，
  而这条提示存在的唯一目的，就是告诉他「去清盘」。
- **根因**: `server.js` 出口那层脱敏（为了不把 SQL 报错、绝对路径回给浏览器）用的正则有
  `\/(vol\d*|home|usr|var|opt|tmp|etc|root|mnt)\/` 一支。**任何**业务 message 里出现这种路径都会被换成通用文案，
  连「我们主动写给用户看的话」也不例外。它保护的是内部细节，但分不出「泄露」和「诊断所需」。
- **证据**: 2026-12-08 巡检加护栏 C 段：把水位线用环境变量调到 1 PB → 真打 `POST /api/v1/backup`
  → 首跑红（文案被换），改成不带路径后 45 通过 / 0 失败；同时断言「不落半截备份目录」。
- **第二次（同源，2026-12-08 02:40 轮）**: 按这条判据把全部 message 字面量扫了一遍，又抓到 4 处同一病：
  `POST /backup` 拒绝未授权目录（带 `${backupBase}` + 「去授权目录添加」的引导）、
  `POST /trust-dir` 的三条（目录不存在 / 不是目录 / 没有写权限）。
  这四处恰好都是**用户最需要照做的那句话**：设置页填错路径时，本来要告诉他「去哪授权、改成文件夹路径」，
  结果全变成「操作失败，请稍后重试」。改法一致：结论留 message，路径进 log。
  护栏升格为 `probe_user_msg_paths.js`（静态扫 + 扫描器自检 + 真链路三接口，25 项）。
  → **凡是「插值了路径变量」的文案，都要按这条病处理**，别只盯着新写的那一处。
---

## L-058 网关鉴权失效回的是纯文本，拦截器当成功 ⇒ 九个页面一起「暂无数据」

- **Seen**: 1×
- **状态**: OPEN（护栏 `probe_gateway_auth_response.js`：静态契约 + 反例 + **构建产物里搜得到那句话**）
- **判据**: 
  - 「接口失败」和「确实没有数据」在前端必须是两条不同的路。只要响应体不是可识别的 JSON，
    就该 reject —— 静默返回 `undefined` 是最坏的一种假正常。
  - 真机验这种问题要**先看文档请求还是接口请求失效**：会话彻底死掉时网关连 `index.html`
    都换成这 13 字节（此时应用代码根本没跑，前端改不到）；只有「HTML 已在内存、接口开始 401」
    那段窗口才会出现空态。这两种情形别混为一谈。
- **症状**: 内置浏览器会话过期后刷新孕程记，首页照常显示孕周和预产期，但
  记录页空白、统计「近 30 天暂无记录」、日记「还没有日记」、相册「上传第一张照片」、
  产检「0/0」、清单「暂无清单数据」。**没有一处报红，全部是空** ——
  看起来就像「恢复/升级把数据清了」。（2026-12-08 03:00 真机现场就是这个样子，
  当时我自己的判断也一度滑向「数据是不是丢了」）
- **根因**: fnOS 网关在会话失效时返回 **HTTP 200 + 13 字节纯文本 `invalid token`**。
  `frontend/src/api/client.ts` 的响应拦截器只认两种 JSON 形态（`errno` / `code`），
  纯文本一路 `return data` 当成功；调用方拿到 `undefined`，`catch` 从不触发，
  模板的 `v-if="list.length"` 全落空 ⇒ 空态文案顶上来。
- **证据**: 修后 `probe_gateway_auth_response.js` 9 项全过，其中 B 段直接扫
  `app/ui/assets/*.js` 是否存在「登录状态已失效」——防止「源码改了但没重建」的假修复。
---

## L-059 备份列表「4 KB」+ 按 mtime 挑「最新」：说不对也挑不对

- **Seen**: 1×（2026-12-08 04:40 轮）
- **状态**: OPEN（护栏 `probe_backup_listing.js`：静态契约 + 真链路把两份备份的时间戳**故意拧反**）
- **判据**: 
  - 「列表里第一份」与「实际会被恢复的那份」必须由**同一个函数**决定（`_backupSortKey`）。
    两边各排各的，就会出现「列表写着 A，恢复的却是 B」。
  - 体积要递归求和；时间要用内容时间；`mtime` 只能当**兜底**（损坏备份没有 data.json 时才用），
    而且兜底的后果要写清楚：损坏备份仍会被选中，然后明确报「备份数据损坏」，不能被静默跳过。
  - 破坏性操作的确认框里必须出现**具体对象**（备份名 + 快照时间 + 行数 + 体积）。
    只问「确定吗」，等于没确认 —— 用户点下去时脑子里根本没有对象可比对。
- **症状**: 两件事，一个毛病。
  - 真机 `/export/backups` 三份备份全部报 `size: 4096`。实话是 576KB / 576KB / 380MB，
    接口里长得一模一样 —— 界面想说「备份吃了多少盘」说不出来，用户也没法据此决定删哪份。
  - 界面上「一键恢复」只写「从**最新备份**恢复」，说不出是哪一份、哪天的。
    `restore-latest` 也按**目录 mtime** 挑最新 ⇒ 把旧备份 `cp` 进备份目录（抢救/整理时最常见），
    它的 mtime 就是「现在」，于是被当成最新，**静默把三个月前的数据盖掉当前数据**。
- **根因**: `statSync(目录).size` 是目录项本身（几乎恒为 4096），不是内容体积；
  `mtime` 记录的是「谁最后动过这个目录」，和「快照是什么时候拍的」毫无关系。
  真话在 `data.json` 的 `exported_at` 里（那是备份进程写下的，抄不动）。
- **证据**: 真机 `size` 从 4096 → 397130181（≈379MB）/ 167799（≈164KB）三份终于不同；
  `probe_backup_listing.js` 47 项：把「旧内容 + 2035 年 mtime」与「新内容 + 2020 年 mtime」摆在一起，
  断言恢复的是新内容那份（旧实现必然选错）。
---

## L-060 后端算好了水位，界面从来没显示

- **Seen**: 1×（2026-12-08 04:40 轮）
- **状态**: OPEN（wire-in 一条断言：`/storage-info` 的 `disk` 必须出现在设置页）
- **判据**: 后端算出来给前端用的字段，要么显示，要么删掉。**算完不显示 = 白算**，
  而且比不写更糟：下一个人读代码会以为「这功能已经有了」。
  水位这类「提前预警」字段尤其要显示 —— 它唯一的价值就是在出事之前出现。
- **症状**: `/storage-info` 一直在算 `disk { total_bytes, free_bytes, used_pct }`，
  但设置页只读 `default_backup_dir`，水位字段**一次都没显示过**。
  真机上 20G 盘被 4 份 380MB 备份打到 90%（上一轮峰值 2.1G/90%），
  用户看到的界面跟「盘要满了」毫无关系，直到备份直接失败才知道。
- **根因**: 后端加了字段、前端那条 `loadStorageInfo()` 只挑了 `default_backup_dir`，
  没人回头看「还有哪些字段是算给用户的」。写的人和显示的人不是同一个人，也没人对着
  响应体逐字段问一句「这个界面上在哪」。
- **证据**: 设置页「保存位置」下面新增一行
  「💽 磁盘：可用 3.65 GB / 共 19.77 GB（已用 81.6%）」，≥90% 时同一行转黄并提示去删旧备份。
---

## L-061 闸门有第二条写路，就等于没有闸门（恢复码被 app-config 旁路）

- **Seen**: 1×（2026-12-08 06:40 轮）
- **状态**: PROMOTED → `docs/code-standards.md#CS-28`（护栏 `verify_restore_code.js` 新增 S3 静态 7 条 + R3 真链路 12 条）
- **判据**: 做任何「把某个值变成凭据」的改动，必须同时回答两问：
  ① 还有别的接口能读它吗？② 还有别的接口能写它吗？
  凭据类键名一律进保留名单（`RESERVED_KEY_PREFIXES = ['restore_code','secret']`），
  通用配置接口读（整表 + 点读）写三处全挡，且**拦在查库/写库之前**。
- **症状**: 恢复码那套（`/restore-code` 改码必须带 `old_code`、5 条覆盖类接口先验码）看着是完整的。
  真机巡检时发现 `GET /app-config` 把整张 `app_config` 表原样吐出来 —— 里面就有
  `restore_code_hash`；而 `POST /app-config {key:'restore_code_hash', value:'<任意>'}` 能直接改它。
  也就是说：**一条 curl 就能把闸门换成自己知道的码，然后正常走 /restore-latest 恢复。**
- **根因**: 两层。① `restore-code.js` 的头注释写清了「哈希是为了备份包里看不到明文」，
  但没人问「那 HTTP 出口呢」—— 加密目标是「不让人看见码」，却留了个按 key 点读的通用读接口。
  `app-config` 是早早搭好的脚手架（前端一次都没调过），于是「有没有人用」这个问题
  从来没人问，它就一直开着。② 安全机制只在新写的专用路由里落地，**没回头查旧路由是否顺手提供了等价能力**。
  「改码要旧码」这条规则在 `/restore-code` 里成立，在 `/app-config` 里根本不适用 ——
  规则的强度取决于**最弱的那条写路**，不是最强的那条。
- **证据**: 真机修后 `GET /app-config` 不再出现 `restore_code` 字样（只报 `__hidden_keys:1`）、
  `/app-config/restore_code_hash` → 1001、`POST /app-config` 改哈希 → 1001 且库里哈希逐字节不变；
  普通键（`stage`/`storage_dir`）照常读写，设置页不受影响。

## L-062 护栏断言太宽，会被「异常兜底文案」满足 ⇒ 测的是环境不是闸门

- **Seen**: 1×（2026-12-08 审查未提交改动时捕获）
- **状态**: OPEN
- **判据**: 断言文案必须**指向被测的那条具体分支**，不能只匹配一个领域关键词；
  凡是「异常兜底 / 降级 / 默认拒绝」与「正常判定」共用同一个关键词的地方，
  断言都要再加一条反向锚点（不是兜底文案）。另外：护栏里 `initDb` 这类前置状态
  必须放在**第一个依赖它的断言之前**，而不是"哪一段用到就放在哪一段前面"。
- **症状**: `verify_admin_gate.js` 的 F5 段断言「普通用户调 5 条恢复接口 ⇒ 403 且提示恢复码」，
  94 项全绿。但把它的实际输出打出来看，5 条全部是
  `恢复码校验失败，已取消恢复（没有改动任何数据）。如持续出现，请查看应用日志`
  —— 这是**数据库未初始化**时的异常兜底，不是「没设码 fail-closed」。
- **根因**: 两层。① `db.initDb()` 写在 F6 之前、F5 之后，于是 F5 整段跑在
  `Database not initialized` 上；② 断言用 `/恢复码/.test(msg)`，而异常兜底文案
  （`restore-code.js` 里刻意写的 fail-closed 分支）**同样含「恢复码」三个字**
  ⇒ 正则恒真，5 条断言退化成「数据库在不在」的探测。
  恢复码闸门本身没坏（异常时拒绝恢复是正确行为），坏的是护栏没区分这两条路径。
- **证据**: 修法 = `initDb` 提前到 F5 之前 + 断言改为 `/还没有设置恢复码/` 并加
  `!/校验失败|查看应用日志/` 反向锚点 ⇒ 94 → 99 项全绿。
  反例验证：把 `restore-code.js` 的 `if (!(await hasCode())) return '还没有设置恢复码…'`
  改成 `return null`（拆掉 fail-closed）⇒ 护栏立刻 **93 通过 / 6 失败**（F5 五条 + F6 一条）；
  逐字节还原后回到 99/0。
---

## L-063 无头浏览器取 DOM 只能走 CDP，`--dump-dom` 会静默失明

- **Seen**: 1×（2026-12-08 12:10 巡检时捕获）
- **状态**: OPEN
- **判据**: 无头浏览器取 DOM 一律走 `tools/verify/_edge_dom.js`（CDP + 轮询 readyState +
  可选 `waitFor` 表达式），**禁止**再用 `--dump-dom` 读 stdout；
  取不到 DOM 必须**抛错/判失败**，不许返回空串后让上层把空当成"页面没内容"。
  另外，凡是"等 N 秒再采样"的断言都要换成 `waitFor` 轮询 —— 固定等待在机器忙时必然假红。
- **症状**: 闸门里 `verify_render`（15 页渲染）与 `shot_record_stats_async` 同时变红，
  14 个页面齐刷刷「拿不到 DOM / 无输出」，统计套件量出一串 `undefined`。
  同一命令在终端手跑也一样：exit code 0、stdout 0 字节、stderr 0 字节。
- **根因**: 本机 Edge 于 2026-12-08 12:04:53 自动更新到 159.0.4402.43，启动器 `msedge.exe`
  把真正的浏览器进程**分离出去**，不继承父进程的 stdout ⇒ `--dump-dom` 的输出全丢。
  浏览器本身没坏：`--screenshot=` / `--print-to-pdf=` 仍能写文件，
  `--remote-debugging-port` 仍能起引擎。坏的是"父进程等 stdout"这条取 DOM 的路。
- **证据**: `_edge_dom.js --selftest` 3 项全过（含"settleMs 等得到延迟 600ms 写入"）；
  `verify_render` 14/14 页正常 + 2 条自带护栏；`shot_record_stats_async` 迁到 CDP 且
  改 `waitFor: !!document.getElementById('DIAG')` 后 5 通过 / 0 失败（迁移前是 1 通过 / 4 失败）。
  闸门 54/60（2 红）→ 55/60（0 红）。**剩余 20 个仍用 `--dump-dom` 的套件待迁移**（见下一轮待办）。
---

## L-064 被 `--require` 预加载的脚本，自己注册成套件时不会执行

- **Seen**: 1×（2026-12-08 13:45 巡检时捕获）
- **状态**: OPEN
- **判据**: 凡"既是预加载钩子、又注册成套件"的脚本，运行器必须对该文件**跳过预加载**
  （`run_all_suites.js` 已按 `path.basename(script) !== '_browser_shim.js'` 判定）；
  套件里"直接运行即自测"用 `require.main === module` 判断，不要依赖额外命令行参数
  （运行器不传参）。新增这类脚本时必须先经运行器跑一次确认有汇总行。
- **症状**: 把浏览器兼容层 `_browser_shim.js`（直接运行即自测）注册成第 107 套后，
  经运行器跑该套件只得到 `NO-SUMMARY 0s`、0 项，手动 `node _browser_shim.js` 却 3 项全过。
- **根因**: 运行器给每个子进程都加 `NODE_OPTIONS=--require=<shim>`。轮到跑 shim 自己时，
  它先被 `--require` 加载一次（`require.main` 还不是它），随后作为主脚本再加载时**命中模块缓存**、
  模块体不再执行 ⇒ 自测代码一次都没跑，进程直接 0 退出、没有汇总行。
- **证据**: 跳过预加载后经运行器为 `1/1 全绿 · 3 通过 · 5s`；
  同一轮因新增第 107 套导致「护栏脚本自身纪律」按套数漂移拦红 5 处（README ×2、workflow ×3），
  文档同步 106→107 后该套 39 通过、闸门回到 `55/60 · 2322 项 · 0 红 · 退出码 0`。
---

## L-065 相册视频瓦片用 `<video src=原文件>` 取首帧，等于一屏拉几百 MB

- **Seen**: 1×（2026-12-08 15:40 巡检时捕获）
- **状态**: OPEN
- **判据**: 列表/网格里的视频封面**必须**是独立的小图（服务端抽帧落 jpg），不要靠 `<video>` 取首帧；
  回填与上传两条路径都要覆盖视频；抽帧失败要 **fail-closed**（返回失败并保留原文件兜底，
  不许写坏 `thumbnail_path`）。判据看字节数与 magic：`thumbnail` 应为 `image/jpeg`/`ffd8` 且几十 KB 级。
- **症状**: 相册页视频格子显示灰色占位/空白，`/photos/:id/thumbnail` 对视频直接回原 mp4；
  真机上单段视频 `file` 响应 **77,964,162 B**（约 74MB），一屏 5 段就是几百 MB。
- **根因**: 前端为了"显示首帧"用了 `<video :src="fileUrl + '#t=0.5'">`——`#t` 只是 seek 提示，
  浏览器仍会把整个文件按 range 拉下来解码；而后端缩略图接口对 `media_type=video` 未做处理，
  直接把原文件当缩略图返回，回填任务也把视频排除在外（`media_type != 'video'` 过滤）。
- **证据**: 新增 `services/video-poster.js`（`PJ_FFMPEG` → `/usr/bin/ffmpeg` 解析，`-ss 1` 失败退 0 帧，
  `scale=480:-2`，20s 超时）＋ `routes/photo.js` 上传分支＋`media-backfill.js` 回填纳入视频＋
  前端三级回退（封面图 → `<video>` → 图标），护栏第 108 套 20 通过。装机后启动回填
  「完成 5 张，失败 0 张」，同一段视频 `thumbnail` **21,126 B / image/jpeg** vs `file`
  **77,964,162 B / video/mp4**，流量约 1/3691；九页面目验仍 9/9。
---

## L-066 SPA 兜底 `app.get('*')` 把缺失的静态资源吞成 200 HTML

- **Seen**: 1×（2026-12-08 16:00 巡检时捕获）
- **状态**: OPEN
- **判据**: catch-all 必须分两类：`/assets/` 下的路径、或带静态扩展名（js/css/map/png/mp4…）的未命中请求
  → **404 JSON**；无扩展名的路径才回 index.html。回归在 `verify_path_traversal` §8（5 条）。
- **症状**: `GET /assets/nope-123.js` → **200 + text/html 3376 B**（index.html），`/favicon.ico` 同样 200。
  前端引用被 prune 掉的 chunk 时，浏览器报的是 `Unexpected token '<'`；任何探针/监控看到的都是 200。
- **根因**: catch-all 为了 SPA（`/album` 这类无扩展名路径）无差别回 index.html，
  连"明确是静态文件"的路径也一起兜住了 —— 把「文件不存在」变成了「假正常」。
- **证据**: 修复前 `H8 缺失资源: 200`、`H7 目录穿越: 200`；修复后
  `缺失 /assets/*.js → 404`、`/favicon.ico → 404`、`/album → 200 text/html`（SPA 不变）、
  `未知 API → JSON 404`。该套 30 → **35 通过**。
- **副作用提醒**: 在这段注释里写 `` `/assets/*` `` 会触发 R10-comment-poison（注释里的 `/*` 被当作块注释开头），
  护栏当场拦红一次 —— 注释要写"`/assets/` 下的路径"，别写通配符字面量。
---

## L-067 源文件搬了目录，`thumbnail_path` 不跟着搬 ⇒ 一直发旧封面

- **Seen**: 1×（2026-12-08 16:05 巡检时捕获）
- **状态**: OPEN
- **判据**: 缩略图路径必须与源文件同目录；不同目录时——
  新目录有同名文件（`poster_<uuid>.jpg` / `<uuid>_thumb.jpg` 都是同 basename 迁移）就指过去，
  没有就把 `thumbnail_path` 指回原文件、交给缩略图回填重生成。回归在 `e2e_media_backfill`（4 条）。
- **症状**: 相册封面已按新逻辑重抽成 270×480 / 9KB，接口却仍返回 480×853 / 21KB；
  `thumbnail_path` 指向 `photos/` 里那张旧 poster，而视频本体早已搬到 `media/`。
- **根因**: `healPaths` 只在 **file_path 失效** 时动手（并且把 thumbnail 指回原图）。
  当 file_path 已经正常、只有 thumbnail 留在旧目录且那张文件还"在"时，一条补救都不触发。
  更隐蔽的是：它不会报错，只是悄悄发旧图 —— 直到旧目录被清理，缩略图 404 退回整段视频。
- **证据**: 设备重启后日志 `缩略图路径自愈: 修好 7 条`，5 段视频 `thumbnail_path` 全部落到 `media/`；
  `/photos/:id/thumbnail` 由 21,126 B 变 **9,648 B / 270×480**；该套 16 → **20 通过**。
---

## L-068 「备份→恢复」每次把视频封面搬回 `photos/`，重造路径漂移

- **Seen**: 1×（2026-12-08 16:30 数据层体检时捕获）
- **状态**: OPEN
- **判据**: 缩略图备份归属按 `media_type` 分流：视频 → `files/media`、其余 → `files/album`；
  恢复时视频封面用 media 映射落回 `MEDIA_DIR`（旧备份只认 album 映射时保持原行为，交自愈兜底）；
  视频抽帧失败必须把 `thumbnail_path` 落回原文件。回归在 `e2e_video_backup`（16 → 18 条）。
- **症状**: 恢复后 5 段视频的 `thumbnail_path` 又指回 `photos/poster_<uuid>.jpg`；
  `photos/` 下出现 5 个与 `media/` 同名同字节（9,648 B，mtime 正好在恢复时刻）的重复封面。
- **根因**: 备份侧无条件把缩略图塞进 `files/album`，恢复侧 `files/album → PHOTOS_DIR`
  且用同一个 album 映射重写 `thumbnail_path` ⇒ 视频本体在 `media/`、封面在 `photos/`。
  这不是偶发，是**幂等性缺陷**：每做一次「备份→恢复」就再污染一次，
  上一轮 `healThumbPaths` 修好的路径会被下一次恢复覆盖掉。
  同批还抓到 `photo.js` 抽帧失败时 `thumbnail_path` 留成 `thumb_<base>.jpg`（文件从不存在的占位名），
  与「失败时仍是原文件」的注释相反。
- **证据**: `thumbBucketFor()` 分流断言 2 条 + 未抽帧回退断言 1 条；修复前该套 18 通过/1 失败，
  修复后 18 通过/0 失败；真机待重装后复验（见本轮报告「复验项」）。
---

## L-069 验证套件把临时变体页写进 `app/ui/`，残留会打进包、并让产物体检假红

- **Seen**: 1×（2026-12-08 16:35 闸门里捕获）
- **状态**: OPEN
- **判据**: 静态服务指向一份临时镜像（`_ui_mirror.js`），`app/ui` 全程只读；
  产物目录根下除 `index.html` 外不许有 html（`build.ps1` 与「UI产物孤儿」各守一道）。
- **症状**: `app/ui` 根目录冒出 `_tmp_fuzz_weekly.html`、`_tmp_dashcover_运动.html`；
  「UI产物孤儿」判红（70 通过 / 1 失败），且这些文件会随 `build.ps1` 原样进包。
- **根因**: 十几个「往 index.html 注入探针再渲染」的套件直接 `writeFileSync` 到
  `app/ui/`，靠跑完 `unlink` 收尾。进程被看门狗/外壳强杀时收尾不执行 ⇒ 永久残留；
  与「UI产物孤儿」并发时还会被判成一次瞬时污染（红的原因看着像产物问题，其实是测试卫生）。
- **证据**: 闸门从 2 红回到 55/60·0 红后 `app/ui` 无 `_tmp*` 残留；12 个套件改走镜像；
  `shot_all_pages_fuzz` 自检行「app/ui 未被写入」；`build.ps1` 新增非入口 html 拦截。
---

## L-070 真机目验只活在某一轮的临时脚本里 ⇒ 下一轮必然 Not run，判据还会漂

- **Seen**: 3×（2026-12-08 15:39 / 18:00 报告都写 Not run；20:40 重建捕获）
- **状态**: PROMOTED → `docs/code-standards.md#CS-29`
- **判据**: 真机目验必须是**仓库内**一条命令（`node tools/device/nine_pages.js`），
  真值一律从真接口取（预产期/首条日记/照片数/产检首条日期），页面必须与之对得上；
  「任一写法命中即算有」（`anyOfHit`），列表形状统一走 `asList`；判据自身用
  `--selftest` 8 项守住。真跑不了就退 2 明说前置缺失，**不许**退化成 Not run。
- **症状**: 「九页面浏览器目验」连续多轮以「网点会话失效 / 桥是临时的」为由记 Not run；
  每轮重建一次判据，同一页的通过标准一轮一个样（这轮就重建出两个假红）。
- **根因**: 检查能力写在**工作区临时脚本**里（不进仓库、不进 README），人换了/机器重启了
  就等于没有这项能力。判据本身也没写清：① 日期有 `2027-06-08` / `2027年6月8日` /
  `2027年06月08日` 三种写法，却按「必须全中」判；② 接口形态不同（`/photos` 的 `data`
  是裸数组、`/diaries` 少了 `pregnancy_id` 就回 `code:1001` 且 `data:null`），解析一律
  `data.items` ⇒ 静默得 0 条，然后把「页面没数据」记成产品缺陷。
- **证据**: 本轮 9/9 通过（含 9 张截图）+ `--selftest` 8/8；重建过程中被自家工具抓出的
  两个假红已改为真判据（统计页「近30天暂无记录」是合法空态、产检首条页显示的是模板名+登记日期）。
---

## L-071 页面清单手抄 + 只看底部导航 ⇒ 十几轮「九页面 9/9」漏了 5 个真页面

- **Seen**: 1×（2026-12-08 20:40 盘点：路由表 14 页，工具只列 9 页）
- **状态**: 观察中（若再犯，随 L-070 一起并入 CS-29 的「清单对齐」条）
- **判据**: 页面清单必须**由路由表生成/对齐**（`verify_device_audit` 读 router 配置，
  少一页即红；反向也不许出现不存在的 hash）；报告里写「全部页面」必须给出页数。
- **症状**: 报告连续十四轮写「九页面 9/9 · 0 失败」，读数一直漂亮；
  实际上 `frontend/src/router/index.ts` 里有 14 个可路由页面 ——
  运动指南、本周变化、用药/补充、宫缩计时、胎动计数这 5 页**从没被真机渲染过一次**。
- **根因**: 清单是**手抄**的，来源是用户说的「九个页面」（底部导航栏恰好九格）。
  工具里写死 9 条 hash，护栏也只校验这 9 条 ⇒ 少的那 5 页既不报错也不显示，
  「9/9」成功地把「只测了 62% 的页面」说成了全覆盖。
- **证据**: 补齐后真机一次跑 **14/14** 通过（9 张旧截图 + 5 张新截图）：
  运动指南「孕中期（4~7月）」（与库内 14 周一致）、本周变化「第 14 周 · 一颗柠檬」、
  用药补充「优甲乐 08:00 · 0/1 待服」、宫缩计时与胎动计数的控件均正常；
  判据边界（13/14/27/28 周的阶段映射）另有自测项守着。
---

## L-072 页面挂载即写库 ⇒ 用户"只是点开看一眼"就多一条脏记录

- **Seen**: 1×（2026-12-08 21:00 真机发现：`#/contraction-timer` 每次打开都建会话）
- **状态**: PROMOTED → docs/code-standards.md#CS-30（已硬化：`tools/verify/verify_view_no_side_effect.js`，第 110 套，16 → 31 项；块边界另见 L-074）
- **判据**: 视图的 `onMounted` 只允许**读**（列表/恢复），写库必须由明确用户动作触发
  （懒建 `ensureSession()` 在点「开始」「保存」时才调）；反例：把 `await startSession(pid)`
  塞回 `onMounted`，静态护栏必须变红。
- **症状**: 宫缩会话表里 4 条 `end_time=NULL` 的空会话，其中一条 `total_count=0`，
  时间戳正好是巡检脚本点开页面的那一刻；首页长期显示「计时中…」，会话数一路虚增。
- **根因**: `ContractionTimerView.onMounted` 无条件 `startSession(pid)` ——
  上一轮修「计到一半退出，会话永远挂着」时，把「进页面就得先有会话才能点按钮」当成了前提，
  于是**挂载 = 写库**。用户视角完全不同：打开页面只是想看看。
- **证据**: 修复后跑完整 14 页目验（含该页），会话总数 9 → 9、NULL 3 → 3（全是用户的旧会话）；
  `probe_session_resume` C6 由「恢复排在新建之前」收紧为「不得新建」，22/22 通过。
---

## L-073 跑红的日志被下一次跑批整份覆盖 ⇒ 「红过一次、单跑绿」永远查不出是哪个断言

- **Seen**: 2×（2026-12-08 21:43 `首页↔记录页` 全量红 / 22:40 `写入即时落盘` 闸门红，两次都只剩「单跑绿」）
- **状态**: 已硬化（`tools/verify/verify_harness_discipline.js` 的【D】红灯日志留档，5 项；`run_all_suites.js` 的 `preserveRedLog()`）
- **判据**: 报告里出现「全量跑红一次、单跑绿」而拿不出失败断言的行号/文本 —— 先怀疑日志被覆盖，
  去 `tools/verify/regress-out/` 看有没有 `*.log.red-*`；没有就说明留档没生效。
- **症状**: 全量/闸门跑红一次，为了拿失败明细去单跑一遍 —— 单跑是绿的，于是
  `<套件>.log` 被绿的那次覆盖，唯一的失败现场没了。报告只能写「未定位，待观察」，
  等于把红灯降级成 Flake（正是 AGENTS.md 第 3 条禁止的事）。
- **根因**: `runOne()` 无条件 `fs.writeFileSync(outFile, out)`；日志只有「最新一份」这一个位置，
  而**取证动作本身会销毁证据**。
- **证据**: 上面那份 968 B 的 `…log.red-20261208-224731` 与同时存在的 938 B 绿色 `…log` 就是对照；
  纪律套件由 39 项增至 44 项，含反例。
---
- **修法**: 判定为红之后再写一份 `<套件>.log.red-<YYYYmmdd-HHmmss>`（只保留最近 5 份）；
  判定顺序保持「先算 verdict 再落盘」，避免留一份跑之前的空文件。
- **护栏**: 【D】4 项静态断言（调用位于判定之后、有实现、文件名带时间戳、只留 5 份）+ 1 项反例
  （删掉调用必须判红）。**功能实证**：故意把 `await startSession()` 塞回宫缩页 `onMounted`
  → 套件 FAIL(1)，生成 `verify_view_no_side_effect.log.red-20261208-224731`（968 B）；
  复原后再单跑一次 PASS 16/16，**红色日志仍在**（这正是旧实现会丢掉的东西）。

## L-074 静态护栏用「行首 })」切代码块 ⇒ 截短漏抓、吞后段误判，判据自己指错地方

- **Seen**: 1×（2026-12-09 00:45 巡检复查 `verify_view_no_side_effect.js` 的块边界）
- **状态**: 已硬化（`verify_view_no_side_effect.js` 改为大括号配对 + A2 结构断言 + C1/C2/C3 反例，16 → 31 项）
- **判据**: 静态检查类套件「全绿但项数很少」时，先问一句「它到底读了哪段源码」——
  拿块长度和括号配对结果对一遍；长度差一个量级就是切错了，不是在检查。
- **症状**: 套件 16 项全绿，看着没问题；但把「onMounted 块」实测长度和平衡括号长度一比，
  `RecordView` **237 → 25850** 字符、`DosePlanView` **162 → 5927**、`DietView` **49 → 384**
  —— 有些文件的 onMounted 不在末尾，找不到行首 `})` 就一路取到文件结尾；
  反过来 `AlbumView` 166 vs 168 是截短了 2 字符（结尾丢了）。
- **根因**: `onMountedBlock()` 用 `/\n\}\)/` 找块尾。两个结构性假设都不成立：
  (1) 回调体内嵌套的 `.then(() => { … })` 收尾正好是行首 `})`，块被提前截断 → 藏在后面的写调用看不见（假阴性）；
  (2) onMounted 不是文件最后一个块时永不匹配 → 把后面的 `saveXxx()/api.post()` 全纳入检查（假阳性，还指错位置）。
- **证据**: 上面三组长度对照；加固后单跑 31/31 通过，C1 在有截断实现时会是假绿。
---
- **修法**: 从 `onMounted(` 后第一个 `{` 起做大括号配对，配对失败判红（不再「取到文件结尾」兜底）；
  写动词补上 `api.post/put/patch/delete`、`axios.*`（页面挂载时 POST 同样是写）。
- **护栏**: A2 逐视图断言「块头是 onMounted、块尾是 `}`」+ `RecordView` 块 < 800 字符；
  C1（内层 `})` 之后的 startSession 必须被抓）、C2（onMounted 之外的保存函数不得误判）、C3（挂载时 POST 必须被抓）。

## L-075 断言 detail 只写 `exit=0` ⇒ 红了也看不见原因；同时「报文级判据」没兜住本地传输抖动

- **Seen**: 1×（2026-12-09 01:05 闸门 `审查机器人自身(判定/降级/回复)` FAIL(1)，316 通过 / 1 失败）
- **状态**: 已硬化（`tools/ci/selftest.js` B5 加传输层重试 + 证据 detail；`verify_harness_discipline` 新增【E】4 项，44 → 48）
- **判据**: 看到 `✘ … ← exit=0` / `← exit=1` 这种「detail 就是个数字」的失败，
  先当证据缺失处理；断言条件里带具体报文（状态码、文案）时，必须同时打印实际输出片段。
- **症状**: 报 `✘ 接口 500 ⇒ 声明未运行且不阻断 ← exit=0` —— 退出码明明是 0，条件是
  `r.code === 0 && /模型接口 500/.test(r.out)`，说明**只是报文没匹配**；但 detail 只印了 exit 码，
  到底是「fetch 传输失败」还是「文案改了」，当天查不出来（单跑三遍 317/317 全绿，等于复现不了）。
- **根因**: ① mock 监听 `127.0.0.1`，child 的 `fetch` 偶尔传输层失败（fetch failed / ECONNRESET），
  机器人照样降级成「未运行」+ exit 0 —— 产品行为是对的，红的是**测试脚手架不确定**；
  ② 断言失败时把最有价值的 `r.out` 尾部丢掉了，只留 exit 码。
- **证据**: `tools/verify/regress-out/selftest.log.red-20261209-004824`；修复后 `selftest.js` 单跑 317/0，
  纪律套件 48 项全绿。
---
- **修法**: 只对传输失败重试（最多 3 次，报文级判据一个字不放松）；detail 改为
  `exit=… attempts=… 证据=<含「未运行/模型接口」的输出行>`。
- **护栏**: 【E】3 项静态断言（detail 带 `证据=`、判据仍要求「模型接口 500」、重试有上限 `attempts < 3`）+ 1 项反例
  （把 `证据=` 删掉必须判红）。另：L-073 的 `*.log.red-*` 这次真的派上用场 ——
  `selftest.log.red-20261209-004824`（15,535 B）就是失败原文，没它连「哪一条红」都要靠猜。

## L-076 恢复把检查报告的 file_path 重写到 PHOTOS_DIR 根，文件却在 PHOTOS_DIR/checkup_reports ⇒ 恢复完检查单 404

- **Seen**: 1×（2026-12-09 02:40 轮，真机启动日志 `[媒体补齐] 路径自愈: xxx.pdf → …/checkup_reports/…pdf`，扫描 15 文件修好 1 条）
- **状态**: 已硬化（`tools/verify/e2e_video_backup.js` 第 5 段，18 → 25 项；两条实现各做一次断点验证）
- **判据**: 恢复类改动别只断言 `code=0` —— 那只证明事务提交了。必须断言「重写后的路径 `fs.existsSync`」+
  「落点目录正确」+「恢复完立刻可读」，并且**两条恢复实现都要有断言**（重复代码只会修一条）。
- **症状**: 备份→恢复之后，检查单页点原件 404；重启一次又「自己好了」。日志里只有一条不起眼的「路径自愈」。
- **根因**: `POST /restore`（`export.js` 重写段）与 `POST /restore-latest`（另一份重复实现）都用
  `rewriteTablePaths(..., config.PHOTOS_DIR)` 重写 `checkup_report.file_path`，而**同一函数的文件复制**
  把报告放进了子目录 `PHOTOS_DIR/checkup_reports/`。差一层目录 ⇒ 库里路径指向不存在的文件。
  更刺眼的是 `/import-dir` 那条早就是子目录（`rewriteImportPaths('checkup_report', …, path.join(PHOTOS_DIR,'checkup_reports'))`），
  只有恢复的两条是错的 —— 同一件事三处实现、两处口径不同。
- **证据**: `run_all_suites.js --suite=相册视频备份` 25/0；断点验证：回退 `/restore` 判 3 红（下载 404）、
  回退 `/restore-latest` 判 1 红，原文见 `docs/device-audit-2026-12-09-0300.md`。
---
- **修法**: 两处基准都改成 `path.join(config.PHOTOS_DIR, 'checkup_reports')`，与复制落点、与 import 对齐。
- **护栏**: e2e 造一份只含一行 `checkup_report` 的最小备份（该表故意无外键，见 `db.js`）→ `POST /restore` →
  断言 ①file_path 真实存在 ②落在 `checkup_reports` ③原件立刻能下载（200）；再用 `utimes` 把这份备份顶成最新 →
  `POST /restore-latest` → 同样两条断言。

## L-077 「红灯证据不足」修在红的那一处就收工 —— 同类写法在别的套件里还活着

- **Seen**: 1×（2026-12-09 04:40 轮。上一轮 03:07 闸门红过 `/merge 写链路`，detail 只有 `exit=1`，
  7 次复跑不复现；本轮顺着「同类缺陷」去扫，发现 `tools/ci/e2e-command.js` 10 处退出码断言全是裸 exit 码）
- **状态**: 观察中（护栏已挂：`e2e-command.js` 39 → 41 项，`verify_harness_discipline` 48 → 54 项，F 段 6 项含反例；Seen 未达升格阈值）
- **判据**: ①纪律类缺陷的修法是「扫同类写法」而不是「修红的那一处」，新护栏必须能对**同类写法**报警；
  ②红灯的可诊断性也要断点验证 —— 把 mock 的评论接口打成 500，必须能在日志里看见栈与请求轨迹，
  否则「补了证据」只是自己的错觉。（本轮正是这样复现出了 03:07 那次的指纹：`/help`+`/nonsense` 各两红、
  0 条评论、exit=1，栈指向 `POST …/issues/7/comments`。）
- **症状**: 套件红了，日志里只有 `✘ 正常退出 ← exit=1`。子进程 stderr 不进日志、mock 不监听请求错误，
  于是「为什么红」在产生的那一刻就丢了 —— 事后只能反复复跑，而偶发问题往往不复现。
- **根因**: L-075 当时的处理是「哪套红了修哪套」（只给 `selftest.js` 的 B5 补了证据字段）。
  这类缺陷是**同一套写法散落在多个套件里**，修一处不等于修完；而判据只有「这套绿了」，没有「全仓还有没有裸 exit」。
  `e2e-command` 更糟一层：它的 mock 连 `req.on('error')` 都没有，「请求没到」与「请求被拒」在日志里长得一样。
- **证据**: `node tools/ci/e2e-command.js` 41/0；连跑 12 轮（108 次子进程）+ 8 路并行（72 次子进程）共 180 次 0 失败；
  `docs/device-audit-2026-12-09-0505.md` §二、§三。
---
- **修法**: ①退出码断言统一走 `why(r)`（带 signal / timedOut / stderr 尾巴）；②场景一红就打印
  「请求轨迹 + socket 错误 + 子进程 stdout/stderr」；③mock 监听 req/res/clientError；
  ④`timedOut` 与「自己 exit 1」分开标注（一个查环境、一个查异常）；⑤把「改了这套要跑纪律套件」写进 `rules.js`。
- **护栏**: `verify_harness_discipline` F 段 6 项 —— `why` 覆盖 ≥8 处、不存在裸 `exit=${r.code}` 断言、
  socket 错误监听在位、场景证据输出在位、超时单独标注，外加反例（把 `why(r)` 换回裸 exit 码必须变红）。

## L-078 闸门「档位」的真源不止一处 —— 注释还停在上一版，下一个人就会照着它改回去

- **Seen**: 1×（2026-12-09 06:40 轮。`middleware/auth.js` 的 `requireAdmin` 文档块仍写着 2026-09-30 的口径
  「备份/整份导出/目录浏览与下载也锁管理员」，而 `routes/export.js` 2026-12-07 定版已收窄到只锁 3 处、
  「会覆盖数据的 5 条」改走恢复码）
- **状态**: 观察中（护栏已挂：`verify_admin_gate` 99 → **105** 项，新增 S1b 段 6 项含反例；Seen 未达升格阈值）
- **判据**: 注释是「离手最近的文档」。凡「策略只准有一处真源」的地方，注释必须**指过去**而不是复述；
  护栏要能对「复述且说错」报警。带日期的历史记录（DEVLOG、验收报告）**不改写** —— 那是当天的事实，
  改了就成了伪造，只能在当前文档里指出它已过期。
- **症状**: 同一个安全策略在仓库里有四份说法：`middleware/auth.js` 注释（旧）、`routes/export.js` 文件头（新）、
  `tools/verify/verify_admin_gate.js` S3（新，且是唯一被判据执行的）、以及 `docs/DEVLOG.md` +
  `docs/device-validation-2026-12-07.md`（按日期读的历史记录）。前三份里两份相反，
  而人改闸门时读的偏偏是**紧挨着函数的那份注释**。
- **根因**: 「把备份/导出也收进 requireAdmin」那一版真的上线过、当天回滚（export.js 文件头「早先两版收口都试过」）。
  回滚只改了代码和套件，注释没跟着改。判据只检查「代码里 `requireAdmin` 出现几次」，
  从不检查「注释说的和代码是不是一回事」—— 于是注释可以长期说谎而不触发任何红。
- **证据**: 真机实测（`X-Trim-Userid: 2000` + `X-Trim-Isadmin: false`）：`/export/csv`、`/export/album-pdf`、
  `/export/backups`、`/browse-dir`、`/storage-info`、`/push/channels` 全 200，只有 `/logs`、`/logs/stats` 403
  —— 与改写后的注释一致；断点验证把旧句注入注释 → 104/1 红，还原后 105/0；
  `docs/device-audit-2026-12-09-0705.md` §二。
- **修法**: ①把 auth.js 的文档块改写成现役口径（3 处挂载点 / 5 条走恢复码 / 其余只 verifyAuth），
  并指名真源 `tools/verify/verify_admin_gate.js`；②在 S1b 里把「注释必须指向真源、必须提恢复码、
  必须写 3 处、不得出现旧口径原句」变成断言，并配反例（把旧句塞回注释必须变红）。
- **护栏**: `verify_admin_gate.js` S1b 6 项 —— 文档块存在 / 指名真源 / 提恢复码 / 写明 3 处 /
  无旧口径 / 反例注入必红。

## L-079 一个页面「每天都有人点」不等于它有护栏 —— 覆盖率要用 grep 数，不能靠印象

- **Seen**: 1×（2026-12-09 08:40 轮。第 9 个页面「待产清单」的全部交互 `/checklists/ensure-defaults`
  与 `PUT /checklists/items/:id` 在 `tools/verify/*.js` 里**引用数为 0**）
- **状态**: 观察中（护栏已挂：新增 `verify_checklist_progress` 38 项并登记进 64 套；Seen 未达升格阈值）
- **判据**: 补覆盖前先做一次机械盘点 —— 把 `router.(get|post|put|delete)('<path>')` 全量抽出来，
  对每条 path 在 `tools/verify` 里 `Select-String` 数引用；**引用数为 0 的写接口优先补**，
  再挑读接口。数出来的清单比「印象里的清单」靠谱得多。
- **症状**: 清单页在十四页目验里「看着正常」、真机接口抽测 `code:0`，于是连续多轮都写「已覆盖」。
  实际勾选/初始化/自定义项/删整套四条写路径**没有一条自动断言**：分母被重复插成 178、
  同一项连点两次变 2、删整套留下孤儿条目还能被 PUT 改写 —— 三种故障都不会报错，只会让进度条「卡住」。
- **根因**: 覆盖面是靠「我跑过真机/我目验过」估的，而不是数出来的。目验只能证明**那一刻**点了有用，
  证明不了「改完之后还对」；而写接口的 1001/200 惯例又让错误长得像正常（HTTP 200 + code:1001）。
- **证据**: 干净房间实例（独立 `STORAGE_DIR` + 独立 socket，生产库零接触）先跑手工探针 56 步 54 通过
  （另 2 两条是我把 JPEG 当 JSON 解析的探针自身错误），随后固化为本套 38/38；
  `tools/verify/run_all_suites.js --suite="待产清单勾选/进度/级联删除"` 2s 38 通过。
---
- **护栏**: `verify_checklist_progress.js` 38 项 —— 三套默认 / 89 条目 / 64 必带 / sort_order 连续 /
  初始化幂等 / 勾选幂等 / 取消 / 必带分母不动 / 百分比四舍五入（1/64→2%）/ 自定义项 is_custom=1 且追加末尾 /
  删条目分母回落 / 四条错误路径 / 删整套级联（用 PUT 探针证明孤儿行不存在）/ 断言器反例自检。

## L-080 「恢复」写文件的落点必须与「上传」同一口径 —— 否则每恢复一次就多一份孤儿

- **Seen**: 1×（2026-12-09 09:15 轮。真机库盘双向对账查出 5 个孤儿文件 / 约 6.3 MB，
  md5 与在用文件逐一相同，且没有任何 DB 行引用它们）
- **状态**: 观察中（护栏已挂：`e2e_restore_dirs` 新增 D1–D7，`e2e_video_backup` §5 收紧为「逐字相等」）
- **判据**: 任何「写文件 + 写库内路径」的成对操作，都必须断言**两者指向同一个位置**，
  并且连续做两次之后**文件数不变**（幂等）。只断言「文件存在」会漏掉孤儿 —— 存在不等于唯一。
- **症状**: `GET /photos` 列表看着正常、点开能看，但 `photos/album/2026/09/` 里躺着两份
  与在用照片**逐字节相同**的副本；检查单 PDF 在 `photos/checkups/<id>/reports/` 之外还多一份。
  用户盘被慢慢吃掉，且没有任何报错 —— 只有把「库里的路径」和「盘上的文件」两个方向各列一遍才看得见。
- **根因**: 上传落 **日期分层目录**（`photos/album/YYYY/MM/`、`media/YYYY/MM/`），
  恢复却用 `copyDirFiles(src, PHOTOS_DIR)` 把文件**平铺回根目录**，同时把库内路径改写成扁平路径。
  两套口径分叉 ⇒ 原分层目录里的文件从此无人引用（孤儿）；`_file_map` 只存 basename，
  子目录信息在备份阶段就丢了，恢复方根本无从知道文件原来在哪儿。
- **证据**: 真机（新包 `db70370c…`）对同一份备份**连恢复两次**，`IDEMPOTENT=YES`：
  37 个数据文件逐字节一致、路径未变、文件数未增；随后按「同 md5 在用文件」取证删掉那 5 个孤儿，
  `ORPHAN_FILES=0 / DANGLING=0`，两张照片原件与缩略图、检查单 PDF 下载仍 200（md5 未变）。
---
- **修法**: 恢复时若原路径仍合法（落在应用允许目录内，即同机/同布局），**原路径就是最终落点**，
  恢复退化成「覆盖回原位」；只有跨机器迁移（旧路径不在本机允许目录）才回退「根目录 + 文件名」。
  库内路径与文件落点共用同一个判据函数（`restoreTargetFor`），不允许两处各算一套。
- **护栏**: `e2e_restore_dirs` D1–D7（上传落分层 / 删文件后恢复回原路径 / 根目录不许出现扁平副本 /
  连恢复两次文件数不变 / 库内路径逐字等于上传路径）；`e2e_video_backup` §5 把原来「落在
  PHOTOS_DIR/checkup_reports」的目录级断言收紧成「逐字回到原路径 + 不许留第二份」。
  反向验证：把新判据临时关掉，D3/D4/D5/D7 立刻 4 红（旧行为确实会在根目录摊出 `photos/<uuid>.jpg`）。

## L-081 结果对不上先怀疑测量工具 —— 巡检脚本自己造的「假红灯」两次

- **Seen**: 1×（2026-12-09 10:20 轮。同一轮里我自己的巡检脚本连造两个假故障）
- **状态**: 观察中（判据已写进本条的「判据」段；巡检模板 `round_check.sh` 已就地修正）
- **判据**: ① 出现「突然暴涨的计数／突然出现的 4xx」，先用**第二种独立方式**复核（`grep -F`、直接 `tail`、CI 里的同名套件），
  再判应用；② 计数类断言一律固定字符串 + 明确行数基数；③ 巡检脚本里每个 `curl` 封装都要自查
  「方法、Content-Type、字段名」三件套 —— 少一件的后果不是报错，是**语义静默降级**（空 body→缺参→403）。
- **症状**: 
  1. `grep -c '[ERROR]' info.log` 报 **17232** 条 ERROR、最近 120 行全是 ERROR —— 实际是 **12 条**、最近 120 行 **0 条**。
     原因：`[ERROR]` 在基本正则里是**字符类**，匹配含 E/R/O 任意字母的行（日志每行都有 `INFO`/`HTTP`），于是几乎全中。
     必须写 `grep -F '[ERROR]'`（固定字符串）或 `'\[ERROR\]'`（转义）。
  2. `POST /restore-latest` 带 `-d '{"restore_code":"…"}'` 却回 403「请输入恢复码」 ——
     原因是脚本的 `api()` 封装漏了 `-H 'Content-Type: application/json'`，`express.json()` 不解析裸体，
     `req.body` 为空。补上头就 200。
- **根因**: 巡检脚本是「手搓的一次性命令」而非被测对象，写错不会有任何护栏拦；而它的输出长得跟真故障一模一样
  （一个巨大的 ERROR 计数、一个 403），**第一反应就是把应用判成坏的**。上一轮已经因为「按 UUID 排序取最近 5 行」
  误判过「推送今天缺行」，同一类坑换了个壳又出现。
- **证据**: 本轮同一份日志，`grep -c '[ERROR]'`=17232 / `grep -a -c -F '[ERROR]'`=12；
  `restore-latest` 缺头 403「请输入恢复码」、补头 200「160 条记录，14 个文件，dropped 0」。
---

## L-082 巡检脚本不在仓库里 = 没人审、每轮还会被同一个坑咬第二次

- **Seen**: 1×（2026-12-09 11:00 轮）
- **状态**: 观察中（已落护栏：`tools/device/` 三个脚本入库 + 第 112 套 `verify_device_harness` 35 项）
- **判据**: ① 任何在真机上反复跑的脚本，先进 `tools/device/` 再跑（家目录只能当副本）；
  ② 脚本里出现「日期/时间戳字面量」用于决定删留 ⇒ 必须改成自动取最新（`sort | tail -1`），
  因为手改的东西必然漏；③ 删东西的脚本必须先打印「清理前/清理后」占用与保留对象名，
  让「删对了没有」在输出里看得见，而不是靠人回忆；④ 备份/回滚路径只许 `mv`，不许 `rm`。
- **症状**: 
  1. L-081 的假 ERROR 计数**又出现了一次**：同一个 `round_check.sh` 里仍写着 `grep -a -c '[ERROR]'`，
     本轮照旧输出 `ERROR_total=19043 / ERROR_last120=120`。规则记了，脚本没改，于是再红一次。
  2. 清理脚本把「保留哪一份安装备份」写成**目录名里那段时间戳字面量**（`*20261209-1023`），
     于是每轮必须手改一次；本轮忘了改，第一次跑就是错的保留对象，改完才敢跑。
  3. 这些脚本过去只存在于作者机器的家目录里，**仓库里没有** —— clone 的人看不到、审不到、也跑不了，
     等于「巡检的证据生产线」没有版本、没有评审。
- **根因**: 把巡检脚本当成「一次性的手搓命令」而不是**被测对象**。规则写进 `LESSONS.md` 只是记了笔记，
  笔记不执行；真正管用的是**把脚本搬进仓库 + 给它挂静态断言**。凡是「每轮都要手改一处」的脚本，
  那处改动迟早会被忘掉一次，而且忘了不会报错，只会悄悄删错东西（本轮差点删掉最新安装备份）。
- **证据**: 本轮同一份日志 `grep -a -c '[ERROR]'`=19043 / `grep -a -c -F '[ERROR]'`=12、最近 120 行 0；
  `clean29.sh` 从 `*20261209-1023` 手改成 `*20261209-1035` 才跑对；入库后 `verify_device_harness` 35 项全绿，
  且五条反例（去掉 `-F`、夹带密码、夹带恢复码、写死保留时间戳、备份改 `rm`）都能把对应断言判红。
---

## L-083 「只读」脚本里夹着删除，且真正的脚本仍留在设备上没人审

- **Seen**: 1×（2026-12-09 12:00 轮，审查历史报告落实时抓到）
- **状态**: 观察中（已落护栏：`verify_device_harness` 增补「删除权限白名单」与反例，共 71 项）
- **判据**: ① 任何脚本里出现 `rm -rf` 都必须能被一句话说清「删的是什么、为什么可以删」，
  否则不许存在；② 删除只允许两种形态 —— 删自己造的临时目录，或**显式点名删一份**并拒绝用户原始备份；
  禁止「白名单之外全删」的批量循环；③ 只读脚本（统计/对账/巡检输出）里出现 `rm` 一律判红；
  ④ 同一能力只留一个入库版本，设备上的旧副本要删掉，不留「跑起来差不多」的分叉。
- **症状**: 用来**统计表行数**的 `counts29.sh`，末尾无条件写着
  `rm -rf /vol1/@appshare/pregnancyjournal/backups/backup_2026-12-09T07-00-44` ——
  一个声称只读的脚本，每跑一次就删一份 380MB 备份；目标名字写死，被删的那份不存在时
  `rm -rf` 静默成功，谁都不会注意。同类还有 `clean12/13/16/17/18/25/29/41`、`prune.sh`、
  `prune26.sh`（**除三个写死名字外全删** —— 用户今天新建一份备份，跑一次就没了）。
- **根因**: ① 每一轮临时写的清理脚本都堆在设备共享盘的 `/vol1/1000/` 下，没有版本、没有评审，
  随时间累积成一个「随手可跑、后果不可逆」的脚本堆；② 上一轮只把 `round_check` / `install_pkg` /
  `clean_tmp` 三个入库，真正在用的 `counts` / `recon` / 清理备份 仍在设备上 ——
  于是 L-082 的教训只被修了一半；③ 把「统计」与「清理」写在一个脚本里，
  后来的人只会当它是统计工具。
- **证据**: 设备端 `grep -n 'rm -rf .*backups'` 命中 4 个脚本；`counts29.sh` 第 19 行即上述删除；
  清理后仅保留 `clean_tmp.sh`（入库）与 `prune_backups.sh`（点名 + 拒删 2026-09 + 打印前后）；
  新 `counts.sh` 真机跑通：`TOTAL=160`，`push_log` 按 `created_at` 取到 **12-09 08:00 两行**
  （旧脚本按 UUID id 排，只显示到 12-08 —— 排序口径也是错的）。
- **⚠️ 写这条判据的当场就违反了它（2026-12-09 12:00）**: 新写的 `prune_backups.sh` 保护分支写成了
  `2026-09-23T04-18-40|…`（**少了 `backup_` 前缀**），真机验证时传入带前缀的名字 ⇒ 不匹配 ⇒
  保护被整段跳过，**当场删掉用户 `backup_2026-09-23T04-18-40` 那份原始备份**（168KB / 4 文件 / 1 行，
  无快照、无副本，不可恢复）。教训加一条：**删除脚本的保护分支，必须先在假目录上验证「会被拒绝」**，
  再拿真数据跑；「我以为它会拒绝」不是证据。已改成 `backup_2026-09-*` 通配保护，并复验两次：
  `backup_2026-09-23T05-47-38` → `exit 3` 拒绝；假目录 `…-dummy` → 正常删掉。
---

## L-084 对账只数一个目录 ⇒「ORPHAN 0」是假绿，390MB 副本一直看不见

- **Seen**: 1×（2026-12-09 12:00 轮）
- **状态**: 观察中（已落护栏：对账脚本入库为 `tools/device/recon.js`，强制扫 `photos` + `media`；套件断言 `reconScansMedia()`）
- **判据**: ① 对账脚本的扫描根必须从**数据目录**（`DATA`）出发枚举全部子目录，而不是写死 `photos`；
  ② 每个 ORPHAN 必须给 `bytes` 与按目录分组，否则「0 个」和「390MB」在报告里长得一样；
  ③ 结论里写 `ORPHAN 0` 时必须同时写明**扫描根**，让读者知道这个 0 覆盖了什么。
- **症状**: 多轮报告都写着「库盘对账 `ORPHAN 0 / DANGLING 0`」，但那份 `recon33.js` 只 `walk` 了
  `photos/`；`media/` 一个文件都没进清单。真实情况是 `media/2026/09/` 下有 5 个视频副本
  （每个 77.96MB，共 **389,820,810 B**）与在用平铺文件**逐字节相同**、且没有任何库行引用 ——
  它们既不是「用户多传的 5 段相同视频」，也不是 12-09 已删的那 5 个照片副本，是**第三份**：
  分层布局留下的孤儿。磁盘 82% 里有 390MB 是这类看不见的重复。
- **根因**: 把「对账」写成了「对我关心的那个目录对账」。判据覆盖范围一旦窄于数据实际分布，
  输出 `0` 比输出错误更危险 —— 它看起来像证据，实际只是**没数**。
- **证据**: 旧脚本 `dirs = { photos, reports }`；新脚本同一份数据输出
  `DISK_FILES=21 / REFS=15 / DANGLING=0 / ORPHAN_FILES=5 / ORPHAN_BYTES=389820810`，
  分组 `ORPHAN media/2026/09 files=5`；5 份副本与在用文件 md5 对比 `SAME 5/5`。
---

## L-085 巡检脚本依赖 NAS 上不存在的 `bc` ⇒ 3G 磁盘红线从来没接上

- **Seen**: 1×（2026-12-09 12:35 轮）
- **状态**: 观察中（已落护栏：`round_check.sh` 改整数 KB 比较 + `--selftest` 三用例；
- **判据**: ① 巡检/判红脚本里每个外部命令（`bc`/`jq`/`node`/`ffmpeg`）都必须在真机 `command -v` 验过，
  缺了要打印 `SKIP` 并**不许当成通过**；② 数值比较优先用 `awk`/shell 整数运算，不引入可选依赖；
  ③ 判红逻辑必须能自测：`sh round_check.sh --selftest` 覆盖「2.4G/85%→红、3.6G/85%→正常、
  4.0G/91%→红」三种输入，否则改了阈值也没人知道。
- **症状**: `round_check.sh` 的判红条件是
  `[ "$USE_PCT" -ge 90 ] || [ "$(echo "$AVAIL_G < 3" | bc 2>/dev/null || echo 0)" = "1" ]`。
  真机 `command -v bc` → **NO_BC**（fnOS 是精简发行版）。bc 不存在时，
  管道失败 → `|| echo 0` 兜底 → 表达式恒为 `0` ⇒ **「可用 < 3G」这条红线永远不成立**。
  也就是说：哪怕盘掉到 2.4G，巡检输出依然 `OK: 磁盘水位`，直到撞上 90% 才红 ——
  而 90% 时 380MB 的备份已经可能写不进去。
- **根因**: 把「判据」写成了「依赖一个没验证过存在的工具」。`2>/dev/null || echo 0`
  看着像容错，实际是把**失败静默成「没超标」**：缺工具时得到的是「正常」，不是「不知道」。
  这与 L-084 同源：都是让输出长得像证据，其实没测量。
- **证据**: 真机 `command -v bc || echo NO_BC` → `NO_BC`；`df -P /vol1` → 可用 `3,854,592 KB` / `82%`
  （本轮未触发红，但同口径下 2.5G 必被漏）。改后真机 `--selftest` → `SELFTEST_OK`；
  新脚本同一份数据输出 `OK: 磁盘水位（可用 3.7G / 使用 82%）`，并对账打印
  `ORPHAN_FILES=5 / ORPHAN_BYTES=389820810`。
---

## L-086 删 Python 后端时把 `fetal_development.json` 一起删了 ⇒ 首页「宝宝成长曲线」静默消失（接口照样 code:0）

- **Seen**: 1×（2026-12-09 14:45 轮）
- **状态**: 硬化（新套件 `verify_fetal_dev_data` 56 项 + `build.ps1` 数据清单 + `rules.js` 规则 `fetal-dev-data`）
- **判据**: ① 「接口 code:0」不等于「页面有内容」——凡是前端 `v-if` 依赖数据的区块，
  必须有一条断言同时检查**接口字段非空**；② 数据文件属于「静态资产」，打包清单必须逐个列名，
  漏一个就是功能整块消失；③ 跨端载体变更（Python→Node）要按**调用方 grep**（`loadJsonFile('xxx.json')`）
  清点全部被读文件，不能只看目录里还剩什么。
- **症状**: 真机 `GET /api/v1/dashboard?pregnancy_id=…` 返回 `code:0`、`gestational_age` 正确（14 周 1 天），
  但 `development: null`、`fetal_development_curve: []`。前端这两块的模板都是
  `v-if="fetalCurveData.length > 0"` ⇒ **整个「宝宝成长曲线」段（本周大小/体重/身长 chip + 40 周曲线图）不渲染**。
  不报错、不 500、页面 200、`/logs` 无 ERROR —— 20 多轮巡检的「22 接口全 code:0」全部通过。
- **根因**: `routes/dashboard.js` 用 `loadJsonFile('fetal_development.json')` 从 `config.ASSETS_DIR`
  （= `app/server/node/data`）读；该文件原本在 Python 后端 `app/server/backend/data/`，
  v0.0.10「remove Python backend」那次提交把它一起删了，Node 后端从没迁移过。
  `loadJsonFile` 找不到文件时**按空处理**（设计上是对的：知识库坏了不该让整个看板 500），
  于是「数据文件缺失」被降级成「这一块没有数据」，而前端又用 `v-if` 把空数据当成「不显示」。
- **证据**: 修前真机 `development: null` / `curve_len 0`，首页整屏截图里没有「宝宝成长曲线」；
  从 `git show 3091aa1^:app/server/backend/data/fetal_development.json` 取回（40 周齐全，w1–w40，
  w14 柠檬大小/8.7cm/43g），放进 `app/server/node/data/` 后重打包重装：
  `development = {"size":"柠檬大小","weight":"43g","length_cm":8.7,…}`、`curve_len 40`，
  首页整屏截图（504×2505）出现「宝宝成长曲线 + 柠檬大小 + 43g + 8.7cm + 双曲线图」。
  副作用核查：新增第 113 套让 `verify_harness_discipline` 的「文档套数」5 处红（112 写死），
  已同步 README / tools/verify/README / docs/workflow —— 这是**文档数字**，不是改松断言。
---

## L-087 同一个「身长」在两个页面是两个数字（8.7cm vs 14.7cm）——两边各算对，用户看到的是矛盾

- **Seen**: 1×（2026-12-09 17:00 轮，用户点名「首页 8.7cm 与本周变化页 14.7cm 口径要不要统一」）
- **状态**: 硬化（`verify_fetal_dev_data` 扩到 67 项，新增 D 段口径/文案断言 11 项）
- **判据**: ① 同一物理量出现在两个页面/两套数据源时，必须有一条**跨源同值断言**（本套 D 段逐周比对 14–21 周），
  不能只各自「内部自洽」；② 数值必须带口径标签（头臀长/身长），标签切换周要与数据一致且被断言；
  ③ 文件头注释、页面脚注、数据三者要一起改，只改一处就是新的一处谎。
- **症状**: 首页 chip 写 `8.7cm`（取自 `fetal_development.json` 的 w14 `length_cm`，头臀长 CRL），
  「本周变化」页写「约 14.7 cm（头脚长（全身））」（取自 `frontend/src/data/weekly-development.ts`）。
  两个页面都「没错」，但用户同一周看到两个身长，判断成算错了。
- **根因**: 两套数据源各按自己的表与口径维护（json 走 CRL 到 21 周、22 周才跳头脚长；
  weekly-development.ts 从 14 周就跳头脚长，而它自己的文件头注释还写着「≤19 周 CRL」——
  注释、数据、页面脚注三者互相矛盾）。首页 chip 又没标口径，数字孤零零摆着。
- **证据**: 修前首页 `8.7cm`、本周页 `14.7cm`；修后 `weekly-development.ts` 14–21 周改为与 json 同源的
  8.7/10.1/11.6/13/14.2/15.3/16.4/17.8，标签统一「头臀长（坐高）」，22 周起切「头脚长」；
  首页 chip 渲染 `development.length_label`（服务端按周算）。真机：`/dashboard` →
  `length_cm 8.7 / length_label 头臀长`，首页整屏截图「8.7cm（头臀长）」，本周变化截图「约 8.7 cm · 头臀长（坐高）」。
---

## L-088 只在 onMounted 里无条件弹提示 ⇒ 每次进页面都弹，用户当成骚扰

- **Seen**: 1×（2026-12-09 17:00 轮，用户点名「宫缩页每次进入都弹」）
- **状态**: 硬化（`verify_fetal_dev_data` D2 段：localStorage 读写各一次 + 闸内调用断言）
- **判据**: 用户可见的「一次性说明」必须有持久化标记（localStorage 键），并断言读+写两处都在；
  验证要走真机**连进两次**（第一次有、第二次无），不能只看代码里有个 if。
- **症状**: `ContractionTimerView` 的 `onMounted` 里 `if (!resumed) message.info('点「开始」后才会计入记录')`，
  每进一次页面弹一次。文案本身是对的（提示「不进页面就开计时」），错在**频次**。
- **根因**: 提示语被写在挂载钩子里，没有任何「已提示过」的状态；而 `message.info` 是瞬时的，代码里读不出来，
  只能在真机上连进两次才看得见差别。
- **证据**: 真机 CDP 连进两次：第 1 次 `含提示 = true · flag = 1`，第 2 次 `含提示 = false · flag = 1` ⇒ 只弹一次。
---

## L-089 「多给一条入口」和「再多加一层身份闸门」都是自我感觉良好的退化

- **Seen**: 1×（2026-12-09 17:30，用户拍板：「不给入口，不用双层」）
- **状态**: 硬化（`verify_restore_code` D1 段，8 项：视图零调用 + 两条路由零 `requireAdmin` + 各自反例）；规则已升格 → `docs/code-standards.md#CS-31`
- **判据**: 只有一个「恢复哪一份」的判定源（列表第一份）；视图目录里不许出现 `.restore(` / `.restorePreview(`；
  两条恢复路由的签名里不许出现 `requireAdmin`；API 的 `restore(dir)` 必须保留（本地巡检脚本靠它按目录恢复）。
- **症状**: 恢复能力上有两处「看着更稳」的诱惑：①有人觉得「列表里挑一份恢复」比「恢复最新一份」更灵活，
  给 `POST /restore` 添 UI 入口；②有人觉得恢复再加一道管理员校验更安全，给 `/restore` 挂 `requireAdmin`。
  两条都不是安全提升，是**把可恢复性变差**。
- **根因**: 恢复码要解决的场景恰恰是「换账号、忘了密码、只有家人手机在手」——再加身份闸门，就把这道自救口
  关上了（早先两版收口都这么试过，家人恢复不了自己的数据）。而「按目录恢复」会多一个挑错一份覆盖整库的机会，
  收益为零：备份列表第一份就是 `/restore-latest` 会选中的那份（同一排序键）。
- **证据**: `verify_restore_code` 128 通过 / 0 失败，含三个反例（塞回视图调用、两处各挂一次 `requireAdmin`）全红。
---

## L-090 响应式只在「最窄那一档」开换行 ⇒ 中间宽度裸奔，标题被按钮挤成两行

- **Seen**: 1×（2026-12-09 18:45 巡检目验 `06-产检.png` 时发现）
- **状态**: PROMOTED → `docs/code-standards.md#CS-32`（`verify_render` 护栏③：基础样式必须 `flex-wrap: wrap`、标题必须 `white-space: nowrap`，各带反例；真机用 `check_action_bar.js` 量 `lines`）
- **判据**: 布局的「允许换行」要写在基础样式里，再用 `white-space: nowrap; flex: 0 0 auto` 锁住不许压缩的那一侧；
  媒体查询只负责间距/字号收紧。判断「标题有没有折行」不能靠肉眼估算，要量 `offsetHeight / lineHeight` 的整数倍。
- **症状**: 产检页操作栏「产检列表」被后面四个按钮（生成孕期纪念册 / 下载原始文件 / 按孕周分册导出 / +添加自定义）
  挤到只剩 ~50px，折成「产检列 → 表」两行；按钮自己也挤成两排。504px 下必现。
- **根因**: 换行规则只写在 `@media (max-width: 480px)` 里。真机手机（390~430px）刚好命中，
  所以从来没人在手机上看到过；而真机目验的视口是 504px（headless 420 + DPI 折算），
  正好落在「媒体查询不生效」的那 81px 缝里。等于**只修了最窄一档**。
- **证据**: 修前 DOM `titleW≈50 · lines≈2`（截图 `06-产检.png` 1723 版）；
  修后 CDP 实测 `{"viewport":504,"titleText":"产检列表","titleW":64,"titleH":26,"lines":1,"sameRow":false}` ⇒ `ACTION_BAR=OK`。
---

## L-091 「换个宽度看看」= 改 `--window-size` ⇒ 量到的还是 504px；窄屏缺陷只能靠改 Emulation

- **Seen**: 1×（2026-12-09 20:45 巡检要补「真实手机 390~430px」这档时卡住）
- **状态**: PROMOTED → `docs/code-standards.md#CS-33`（测量维度必须自证；`width_scan.js --selftest` 三条反例）
- **判据**: 要改 CSS 宽度必须走 CDP `Emulation.setDeviceMetricsOverride`；
  量之前先打印 `document.documentElement.clientWidth`，与预期不符就直接判定「没生效」，不许拿它出结论。
- **顺带挖出 3 个真缺陷**（同一轮 360px 扫出）：
  ① 设置页「加签密钥」把整句说明塞进 placeholder（Naive UI placeholder 是 nowrap）⇒ 切字；
  ② 「恢复码输入框 + 修改恢复码」同一行，输入框被压到 71px ⇒ placeholder 只剩「输入恢复」；
  ③ 设置页「一键恢复」卡片：图标 + 正文 + 右侧按钮一行，正文列被压到 96px ⇒「将恢复到 backup_…」
  被折成一字一行（不裁字、不越界，只有量宽度才看得见）。
- **症状**: 用 `openSession({width:300})` 想跑 360px，结果 14 页量出来 `cw=504`，
  与 `width:420` 一模一样 —— 所有页面「看起来都没问题」，其实一档都没变。
- **根因**: Edge 的 `--window-size` 有最小窗口尺寸（约 420 设备像素），更小的值被忽略；
  这一轮实测 `window=300/325/358` 三档出来的 `clientWidth` 全是 504。
  也就是说「宽度维度」此前从未被真正覆盖过，198 条宽度相关的结论都是同一条宽度上的。
- **证据**: 修前 `clipW 240 / wantW 308`（placeholder）、`inputW 71`、`backup-card-desc 96px`；
  修后 360/390/504 三档 `SETTINGS_NARROW=OK`、`width_scan` 56 组合 0 异常。
---

## L-092 逐页扫描的 hash 写错，兜底路由把它 redirect 回首页 ⇒「14 页全绿」其实量了 8 遍首页

- **Seen**: 1×（2026-12-09 22:40 扩宽度档位到 320/600/768 时发现）
- **状态**: PROMOTED → `docs/code-standards.md#CS-34`（逐页测量先证明落地；`verify_device_harness` E 段 9 项）
- **判据**: 逐页工具必须①清单 hash 能在 `router/index.ts` 找到且不重复；
  ②每页声明唯一根类名，量之前断言 `location.hash` 未变、根类名存在；③反例三条（坏 hash /
  删根类名 / 关掉落错校验）必须变红。
- **顺带挖出 1 个真缺陷**：首页「快捷添加提醒」在 ≥769px 时日期框被 flex shrink 到 75px，
  输入区只剩 35px，日期显示成「2026-」（截图可见）；≤768px 时 130px 日期 + 110px 时间
  挤在 550px 的竖列里，右边整片空白。修法：宽度写进 CSS 类（`flex: 0 0 130px`），
  ≤768 改两列网格。
- **症状**: `width_scan.js` 的 14 条清单里，`#/records`、`#/statistics`、`#/diaries`、
  `#/checklists`、`#/exercise`、`#/weekly`、`#/medication`、`#/contractions`、`#/fetal-movements`
  都不是真路由，而工具每次都打印 `✅`。补 600/768 截图才露馅：`768-统计.png` 打开是首页。
- **根因**: 前端有兜底路由 `path: '/:pathMatch(.*)*' → redirect 首页`（这条兜底是必须的，
  否则未匹配 hash 会白屏）。它把「路径写错」这个错误变成了「成功渲染某页」，
  而扫描工具只看「有没有溢出/被裁」，不校验「落没落到目标页」。
  于是 8 条错误 hash × 5 档宽度 = 40 个「通过」全是同一张首页。
- **证据**: 修前 `[900px] date w=75 dateInput w=35 value="2026-12-09"`（只显示「2026-」）；
  修后 `date w=130 / dateInput w=90` 显示完整，504/600/360 下日期与时间各占一半；
  新 build 跑 8 档 × 14 页 = **112 组合 0 异常**，无「落错页面」行。
---

## L-093 `[cs_00X]` 是序号不是身份：排期少一条，完成状态就挂到隔壁检查上

- **Seen**: 1×（2026-12-10 00:40 读数据时发现，06:40 读全三处代码）
- **状态**: PROMOTED → `docs/code-standards.md#CS-35`（`verify_checkup_identity` 25 项）
- **判据**: 记录自述优先（周数落区间 ±1 周，或类型互相包含），tag 只做去重；
  说不通就当陈旧标记，交回周区间命中；写库前也核，陈旧记录不置 1、另建新记录。
- **症状**: 真机 5 条产检记录里 4 条 tag 与自述对不上：`26ce2dcb` week 8 挂 `[cs_002]`（NT 11-13）、
  `47f6a966` week 11 挂 `[cs_003]`、`5f080d8e` week 15 挂 `[cs_004]`、`cfa439d0` week 20 挂 `[cs_005]`。
  目前全是 `is_completed=0` 才没爆；一旦置 1，产检页会把「8 周 B 超」认成「11 周 NT」，
  首页「最近产检」还会把记录名字与周数改写成邻居条目。
- **根因**: 写入侧把排期序号当去重键写进 `notes`（`checkup-schedule.js:166-204`），
  判定侧只按 tag 认（`:82-100`），展示侧按 tag 重贴标签（`dashboard.js:301-320`）。
  排期从 16 条校正为 15 条后序号前移一位，三处同时错，而且**错的方向一致**：都认邻居。
- **证据**: 新服务 `services/checkup-identity.js` + `verify_checkup_identity.js`
  A 段：「week 8 + [cs_002]」判定 `tagIsFresh=false`、不进 `ids`、不写 `completed_at`；
  同一份数据按旧口径（只数 tag）会算成 1 项 —— 反例证明断言不是恒绿。
---

## L-094 「0/15 已完成」却填着完成日期：一个输入框同时当计划日和实际日

- **Seen**: 1×（2026-12-10 08:40 从用户 9-26 自截图里读到，09:20 修）
- **状态**: PROMOTED → `docs/code-standards.md#CS-36`（`verify_render` ⑦）
- **判据**: 完成态不渲染倒计时（改「已完成 · 实际 MM/DD」，来源 `completed_at`）；
  日期框只做计划日（带「计划」小标、留空即无计划）；`markComplete` 不再写 `schedule_dates`。
- **症状**: 真机 06-产检.png：绿底「✓ 已完成」的卡片同排写「预计 10/13 · 已过58天」；
  用户 9-26 的截图里标题是 `0/15 已完成`，日期框却已填 `2026/09/25`（真完成日 09-23）。
  两处都源于 `schedule_dates` 与 `completionDateOf` 混用。
- **根因**: `CheckupScheduleView.vue:74-78` 倒计时只看 `expected_date` 正负、不看 `is_completed`；
  `:84` 的 `:value="scheduleDates[id] || completionDateOf(item)"` 让计划日顶替完成日；
  `markComplete` 还把今天垫进 `scheduleDates` 充"完成日期"。
- **证据**: 修后真机卡片为「✓ 已完成 / 已完成 · 实际 09/23 / 计划 2026/09/25」；
  `verify_render` ⑦ 两条反例（恢复旧 `v-if`、把 `completionDateOf` 塞回输入框）都变红。
---

## L-095 recon 只数文件不数外键：检查单静默失联时仍报 ORPHAN 0

- **Seen**: 1×（2026-12-10 04:40 发现，06:40 补证，09:30 修）
- **状态**: PROMOTED → `docs/code-standards.md#CS-37`（`verify_device_harness` G 段）
- **判据**: 单独数 `DANGLING_REPORTS`，合法归属 = 排期条目 id ∪ `prenatal_checkup.id` ∪ `custom_checkup.id`，
  悬空逐条打印文件名；反例（删输出行 / 去掉 custom / 不读排期表）必须变红。
- **症状**: `/checkups/cs_001/reports` 返回 `7dd08729…`，即报告的 `checkup_id` 挂在**排期条目 id** 上；
  `tools/device/recon.js` 全文无 `checkup_id`，排期删条目后报告仍在磁盘与库内，对账却报 0 悬挂。
- **根因**: 对账口径只有「库行 file_path → 磁盘文件」这一条边，缺「报告 → 产检归属」这条边；
  而这条边一旦断，页面只是**点不开**，不报错、不留日志。
- **证据**: 本轮真机 recon 输出 `DANGLING_REPORTS=0`（1 份报告挂 `cs_001`，排期里存在）。
---

## L-096 第二次栽在同一处：逐页脚本的清单谁都能写错，护栏却只盯了第一份

- **Seen**: 2×（2026-12-09 22:40 `width_scan.js`；2026-12-10 00:40 `text_clip_scan.js`）
- **状态**: PROMOTED → `docs/code-standards.md#CS-34` 扩到「所有逐页脚本」（`verify_device_harness` F 段）
- **判据**: 逐页脚本清单必须逐条对上 `router/index.ts` 并声明根类名，量之前证明落地；
  裁切判据要排除 absolute/fixed 装饰 + 只认「自己直接装文字」的容器。
  `verify_device_harness` F 段（10 项 + 3 反例）同时守两份脚本。
- **症状**: `text_clip_scan.js` 14 条清单里 9 条假 hash（`#/records`、`#/statistics`、`#/diaries`…），
  56 组合报 40 条 CLIP，全部指向首页同一个 `div.countdown-card`。
- **根因**: ① 清单错了没人拦 —— 护栏只覆盖了 `width_scan`；② 那条 CLIP 本身也是假的：
  三个 `.orb` 圆点 `position:absolute` 把 `scrollWidth` 撑到 526 vs `clientWidth` 484，
  可见文字一个字没少。裁切判据没排除「装饰性子节点探出的宽度」。
- **证据**: 改动前 `clip-0045.log` 40/40 指向 `div.countdown-card over=42 abs≈?`；
  改动后判据含 `absOver` 与 `hasOwnText`，反例（写回 `#/records`、删跳过行、关掉落错校验）全红。
---

## L-097 同一个 `week_range` 两种格式：修「重复拼周」时把首页修成了「15」

- **Seen**: 2×（2026-12-10 10:44 发现「重复拼周」，11:00 修完并重装；12:05 同一条又漏出「裸区间」形态 —— F8）
- **状态**: PROMOTED → `docs/code-standards.md#CS-38`（`verify_render` ⑧ 组 8/8 + `verify_week_text` 行为套件 39 项）
- **判据**: 共享字段收口成 `weekText()`，判据**按内容分档**（纯数字 / 裸区间 / 含单位整串 / 空值占位）；
  护栏三面都管：产检页不许再包「孕…周」，首页不许写死 `{{ week_range }}周` 且必须走 helper，
  `verify_week_text.js` 把 SFC 里的函数本体 eval 出来喂 15 组输入（含三条退化反例），
  `week_text_probe.js` 装后读回真机文字判 `BAD_DOUBLE_WEEK / OVER2_WEEK / UNIT_LOST`。
- **症状**: 产检页「下一次产检」渲染成「中期唐筛/无创DNA（孕15-20周(孕4-5月)周）」——一串「周」；
  第一版修复直接把模板里的「周」删掉，首页产检卡跟着从「15周」变成「15」，**单位丢了**。
- **根因**: 只看了一处数据（排期整串），没查另一处（`dashboard.recommended_todos.week_range` 是裸数字）；
  护栏初版也只管「二次拼周」，没有「丢单位」这一面，于是回归被放行到装完才由文本核对抓到。
  第二次（F8）同因：判据只写了 `/^\d+$/`，第三种形态「裸区间 `15-20`」被当成「人话」原样输出，又丢单位。
- **证据**: 装后真机探针 产检页 `next="中期唐筛/无创DNA（15-20周(孕4-5月)）"`、首页 `weeks=["15周"]`，
  `BAD_DOUBLE_WEEK=0 / OVER2_WEEK=0 / UNIT_LOST=0`；第一版（丢单位的包 `077d059b…`）已被覆盖重装；
  F8 最终包 `bfb576d8…`（16,098,407 B）装机 ts `20261210-1205`，整树 150/150 DIFF 0。
---
## 怎么加一条新条目
1. 先确认它**值得记**：有没有导致返工、假绿、或差点漏掉？只是"我觉得应该这样" ⇒ 不记。
2. 取下一个未使用的 `L-NNN`（**倒序看一眼，别复用**），按上面七个字段填。
3. `Seen` 从 `1×` 起。同一个坑再次被捕获时**手动 +1**（`node tools/verify/lessons.js --bump=L-003`）。
4. 到 `3×` 时脚本会提示升格：把规则搬进 `docs/code-standards.md` 并挂上护栏，
   这里改成 `PROMOTED → docs/code-standards.md#CS-NN`。
---

## L-098 5 条记录各存一份同字节视频：ORPHAN 0 让「重复」整件事隐形

- **Seen**: 1×（2026-12-10 14:0x 用户追问「还有没完善到的吗」时查出）
- **状态**: PROMOTED → `docs/code-standards.md#CS-39`（`e2e_media_dedup` 25 项 + `media_audit` / `merge_dup_media`）
- **判据**: 上传落盘后 `sha256 + size` 去重（命中复用并删副本，连带复用封面）；
  删除侧必须先问「还有没有别人指着它」；存量用 `merge_dup_media.js`（停应用 + 备份 db + 只认逐字节相同）。
  `media_audit.js` 报 `DUP_GROUPS / RECLAIMABLE`，`e2e_media_dedup` 钉住 6 种形态。
- **症状**: 5 条视频记录各持一份**逐字节相同**的 78 MB mp4（md5 全 `066d759cc04f…`），
  合计 390 MB、占 data 目录 99%；每份备份 380 MB 里 371 MB 是同一段视频的五个副本。
- **根因**: 上传按 UUID 落盘、从不判内容；而 `recon.js` 只对账「文件有没有被引用」——
  每份副本都被某条记录指着，于是 ORPHAN 恒为 0，「重复」不在它的判据里。
  12-09 删掉 `media/2026/09` 的 5 个同字节副本只是清了目录，机制没改。
- **证据**: 真机 `media_audit` → `DUP_GROUPS=1 RECLAIMABLE=311856648`（5 份 × 77,964,162 B，同 md5）；
  `e2e_media_dedup` 25/25 绿（含「删共享记录文件必须留着」与 3 条源码形态断言）。
---

## L-099 stdout 日志没有上限：改错了文件、也改错了方向，白装 4 次包

- **Seen**: 1×（2026-12-10 16:37 真机巡检）
- **状态**: ACTIVE → `tools/verify/probe_boundary_conditions.js` N 段（3 条含反例）
- **判据**: 轮转必须落在**真正写这个文件的那个进程**里（`server.js` 启动时 `copyFileSync` +
  `truncateSync`，路径取 `TRIM_PKGVAR`）；`probe_boundary_conditions` N 段 3 条（含「删掉快照只剩截断」反例）。
- **症状**: `info.log` 约 2 MB/天，永不轮转。先改 `app/cmd/main` → 被 build 第 3 步
  （`cmd/` 全量覆盖 `app/cmd/`）当场抹掉；改源头 `cmd/main` 后装机仍不轮转，`.1` 不出现、诊断行也不出现。
- **根因**: 三个坑叠在一起。① `app/cmd/` 是产物、`cmd/` 才是源；② App Center 拉起应用**不经过**
  `cmd/main start`（进程树顶层就是 `bash -c export … node server.js`，PPID=1），所以写在
  `start_app` 里的轮转是死代码；③ 该文件由 launcher 持**追加句柄**，`mv` 会让它继续写改名后的
  inode、`info.log` 从此消失，唯一安全动作是「整份快照到 `.1` + 原地截断」。
- **证据**: 真机 `app.jsonl` → `[日志] info.log 已封顶：5.8MB 快照到 info.log.1，info.log 归零`；
  截断后 `info.log 7,310 B`、`info.log.1 6,085,593 B`，且后续启动行照常写入（追加句柄没被踢掉）。

## L-100 `app restart` 对「正在运行」的实例是空转，只有 stop→restart 才换进程

- **Seen**: 1×（2026-12-10 16:37 真机巡检）
- **状态**: ACTIVE → 巡检口径（先 `ps -o lstart=` 验启动时刻再判改动生效）
- **判据**: 验证任何改动生效前，先 `ps -o lstart= -p $(cat app.pid)` 确认进程启动时刻晚于改动时间；
  不满足就先 `app stop --yes` 再 `app restart --yes`。
- **症状**: 连续 3 次 `trim-cli app restart` 都回 `Restarted app-center app`，但 `ps -o lstart`
  的启动时刻一直停在 15:49:55、pid 不变 —— 改完代码「重启验证」其实验的是旧进程，白排查一轮。
- **根因**: 
estart 的实现只在实例处于 stopped 时才真正拉起新进程；对运行中实例只做状态确认
- **证据**: 停+起后 pid <pid>→377811、lstart 更新，行为随即改变（L-099 那条封顶行由此出现）。

## L-101 本地假 API 的链路瞬断，会被渲染成「业务断言红」

- **Seen**: 1×（2026-12-10 14:29 闸门，红灯只有 `/merge + PJ_DRY_RUN=1` 两格，`mock 请求轨迹: []`，stderr 是 `fetch failed`，39 通过 / 2 失败）
- **状态**: ACTIVE → `tools/ci/e2e-command.js` 每格先 `probeTcp` 预检（新增 10 条「假 API 预检可达」）+ `ENV_TRANSIENT` 计数
- **判据**: ① 每格先 TCP 握手预检，不过就单独红「假 API 预检可达」并写明「环境问题，不是产品行为」；
  ② 预检过 + 零请求 + 连接错误 ⇒ 记 `ENV_TRANSIENT` 并**仅在零请求时**重试 1 次（零请求=无副作用，重试安全）；
  ③ 重试仍零请求 ⇒ 按真红处理。确定性产品 bug 重试后照样红，不会被重试放过。
- **症状**: 红的位置在业务断言上（「仍然做了判定（发了 GraphQL）」「正常退出」），看起来像 dry-run 逻辑坏了；
  7 次复跑都不复现，gate 一直绿 —— 于是它长期挂在「根因未定位」的 Not run 里。
- **根因**: `fetch failed` 只有一种含义——连不上。故障注入（子进程指向死端口）证明：真链路不通时**几乎所有场景一起红**；
  只有一格红 + 其他格用同一种 mock 都正常 ⇒ 是那一个子进程的链路瞬断（本机端口/负载），不是合并逻辑错。
  旧日志把环境失败和产品失败混在同一个断言名里，读的人只能猜。
- **证据**: 三条故障注入 —— 摘掉 dry-run 闸门 → 40/1，红在「dry-run 下没有调用合并接口」且轨迹含 `PUT …/merge`（证明断言有效）；
  指向死端口 → 每格打 `[ENV]` 标签、`ENV_TRANSIENT` 递增、重试后仍红（证明重试不掩 bug）；还原后 51/51 全绿。

## L-102 探针写死端口 = 可能测到上一个没退干净的进程，绿灯是假的

- **Seen**: 1×（2026-12-10 18:52 全量回归：`probe_dashboard_checkup` 报 5 通过 / 2 失败，而同一份源码当天 14:20、16:26、18:00 三次都是 7 通过 / 0 失败）
- **状态**: ACTIVE → `probe_dashboard_checkup.js` 改成每轮 `net.listen(0)` 现取空闲端口 + 「服务必须由本探针自己拉起」护栏
- **判据**: ① 端口不许写死，`listen(0)` 现取；② 健康检查必须用真实路径，且**超时/子进程已退出就直接判红**，
  不许"超时也继续测"；③ 看到"同一份源码时绿时红"先怀疑端口/进程残留，别先怀疑代码。
- **症状**: 源码没动、探针没动，一次绿一次红。红的时候「最近产检」显示的是记录自述的旧名字（中期唐筛/15 周），
  绿的时候显示的是按 `[cs_004]` 改写过的 大排畸/20 周 —— 两种行为不可能出自同一份代码。
- **根因**: 探针把端口写死成 `38506`，只 `spawn` 子进程、**从不检查子进程是否真的绑上了端口**。
  上一轮/上一个套件留下的进程还占着 38506 时，探针的所有请求都打到那个**旧进程**（旧代码、旧临时库），
  看起来一切正常 ⇒ 假绿；旧进程终于退出后，才第一次真正测到当前代码。
  同一个坑还藏了第二层：旧的等待循环用 `/api/v1/health`（错路径，真应用是 `/api/health`），
  健康检查永远不成功，18 秒后照样往下跑 —— 让"没连上自己的服务"这件事彻底无声。
- **证据**: 改后连跑两次 8 通过 / 0 失败；`Get-NetTCPConnection -LocalPort 38506` 当前 0 个连接（旧进程已不在），
  而把端口交回它时立刻复现 5/2。
- **遗留**: `tools/verify/` 里还有 54 个套件用 `PJ_TCP_PORT || 38xxx` 写死端口。它们多数每轮独立端口、
  目前没观察到假绿；但同一条判据适用 —— 下次哪个套件"时绿时红且源码没动"，先查端口。

## L-103 用 `opacity: 0` 藏起来的删除按钮，在触屏上等于「摸一下图就删」

- **Seen**: 1×（2026-12-11 用户反馈：产检记录加图后，手机端看图常把图看没了）
- **状态**: OPEN → `tools/verify/verify_user_feedback_038.js` C 段（瓦片段内禁止内联删除按钮 + 必须走预览弹窗二次确认）
- **判据**: 任何 `opacity: 0` / `visibility: hidden` 却仍可点击的破坏性入口，都要当成线上事故；破坏性操作只允许一个入口，且必须弹框。
- **症状**: 手机端在产检页点开报告图，图会自己消失；桌面端怎么点都没事，所以自测时永远发现不了。
- **根因**: 缩略图右上角挂着 18×18 删除按钮，小瓦片用 `opacity: 0` 只在 `:hover` 显形 ——
  **桌面是"看不见就不该点"，触屏是"看不见也占位、点到就触发"**，而且 `@click.stop="deleteReport"` 直接删除、零确认。
- **证据**: 改后瓦片段零删除按钮，删除只在预览弹窗（`dialog.warning` + 「删除后无法恢复」）；套件 C 段含反例（老写法 `report-del-sm` 必须判红）。

## L-104 给表加一列，必须同时改三处：SCHEMA、migrateDb、备份列白名单

- **Seen**: 1×（2026-12-11 相册加 `tags` 列，闸门当场红在「备份表结构覆盖核对」）
- **状态**: ACTIVE → `verify_backup_schema_coverage` + `verify_record_entrypoints` 已有通用断言（漏列即红），本轮补齐 `TABLE_COLUMNS`
- **判据**: 加列的三件套一次改完：`SCHEMA` 声明类型、`migrateDb()` 的 `tableCols`（老库 `ALTER TABLE`）、`TABLE_COLUMNS`（备份/恢复）。
- **症状**: 新字段用得好好的，恢复一次备份后它全变成空 —— 备份文件里有值也白搭。
- **根因**: `routes/export.js` 的 `TABLE_COLUMNS` 既是 SQL 列名白名单，也是**恢复时的写回清单**；
  只在 `db.js` 的 SCHEMA 加列，恢复会 `DELETE` + 按白名单 `INSERT`，新列被静默丢弃。
- **证据**: 本轮 `pregnancy_photo.tags` 三处同改；漏改时两套红灯各 1 项，补齐后 8/8、122/122 全绿。

## L-105 展示名和盘名是两件事，别互相借用

- **Seen**: 1×（2026-12-11 用户反馈复核：「上传后的图片名称没有对应改变」，HEIC 检查单在界面上显示成 `大排畸_20261211_IMG_1234_ab12cd34.jpg`）
- **状态**: ACTIVE → `verify_user_feedback_038` U 段（HEIC 转码后展示名必须回原名、禁止带 8 位随机后缀 + 反例）
- **判据**: 展示名只从 `originalname` 推导（`displayNameAfterConvert` 只换扩展名）；盘名只由 `buildStoredName` 生成；任何 `filename = path.basename(<磁盘路径>)` 的写法都算缺陷。
- **症状**: 同一个子项里，JPG 检查单显示用户原文件名，HEIC 检查单显示一串随机后缀的名字；用户以为自己传错了文件。
- **根因**: 落盘名改成可读（`项目_日期_原名_随机8位.ext`，为了在 NAS/备份里认得出）以后，HEIC 转码分支顺手把 `filename` 也写成 `path.basename(jpegPath)` —— 盘名当展示名用。展示名是「用户上传时叫什么」，盘名是「我们怎么存」，两者生命周期不同，混用就等于把内部实现漏给用户。
- **证据**: `report-meta.displayNameAfterConvert('IMG_1234.HEIC','.jpg') === 'IMG_1234.jpg'`；`e2e_heic` 35/35、`verify_user_feedback_038` 95/95 全绿；U 段含「盘名确实带随机后缀」反例，证明判定有区分度。

## L-106 文件选择器加了 `multiple`，读侧还只取 `files[0]` —— 多出来的文件静默消失

- **Seen**: 1×（2026-12-11 用户反馈复核：产检页一次选多张检查单照片，只进库 1 张，且没有任何提示）
- **状态**: ACTIVE → `verify_user_feedback_038` U 段（两个上传入口都必须 multiple + `Array.from(target.files)` + 串行 + 在途反馈 + 禁止 `files?.[0]`）
- **判据**: 凡是允许选多个文件的地方，读侧必须 `Array.from(target.files)` 全收；串行逐张、失败逐条列名，进度说清「第 2/3 个」；选完立刻 `target.value = ''`（否则同一批再选一次不触发 change）。反向断言直接禁 `files?.[0]`。
- **症状**: 手机相册本来就能一次勾多张，用户勾了 3 张、点上传，列表只多出 1 张；没有报错、没有提示，看起来像"只传成功了一张"，实际是另外两张没发出去。
- **根因**: `<input type="file">` 允许多选只是第一步；`handleUpload` 里写的是 `target.files?.[0]`，后面每一行都只处理这一个 File。多选能力在读取端被截断，而且截断是**无声**的（不报错、不计数）。
- **证据**: 改后两个入口（子项上传 / 本地上传）共用 `uploadReportsSerial`；`verify_user_feedback_038` U 段 95/95（含老写法反例）；`e2e_checkup_upload` 仍 OK。

## L-107 「今天算出来的孕周」不能拿去标注历史日期

- **Seen**: 1×（2026-12-11 检查日记页：2026-09-26 的日记卡片显示「孕10周」，按 LMP 9/1 实际是孕3周）
- **状态**: ACTIVE → `probe_boundary_conditions` C2（真函数抽取 + 固定日期行为断言）/ `verify_user_feedback_038` V 段（接线与旧写法反例）
- **判据**: 任何「历史日期上的状态」都必须按「日期 - 基准」算（`gestationalAgeOn(lmp, date)`）；只有「此刻状态」才能用「今天 - 基准」。同一个基准存在两种语义时，函数名与签名里必须写清参照系（`calculateGestationalAge(lmp)` vs `gestationalAgeOn(lmp, on)`），别让调用方靠猜。
- **症状**: 日记列表每张卡片右侧的孕周都不对：今天写的显示「孕0周」，上周写的「孕1周」，越老的日记数字越大；同一条日记在导出的 PDF 里周数栏又是空的。整页不报错，数字看着也像整数，所以肉眼很难判定是错的。
- **根因**: `getWeekInfo(dateStr)` 调的是 `calculateGestationalAge(dateStr)` —— 那个函数的入参是**末次月经**，算的是「今天 - LMP」。把日记日期塞进去，等于宣称「这一天就是末次月经」，参照系整体错位。另一条腿是 `gestational_week` 字段：前端从不传、后端不填，全库恒 0，于是导出侧（读裸表、不走路由）永远拿不到周数。
- **证据**: C2 段把 `gestationalAgeOn` 从 TS 源码里抽出来真跑：9/1 → 9/26 = 孕3周4天；反例（把日记日期当 LMP）= 10 周，证明判定有区分度。probe M 段真后端：POST 6/1 → 落库 21 周、改 7/13 → 27 周、只改标题不动、老数据 0 周在任意编辑时补成 17 周。

## L-108 「导出」静默丢掉元素类型，比报错更难发现

- **Seen**: 1×（2026-12-11 检查日记导出：正文有图，PDF 里一张都没有，也没有任何"已省略"提示）
- **状态**: ACTIVE → `probe_boundary_conditions` L2 段（周数文案 / 路径闸门行为断言）+ `e2e_export_mobile`（真上传一张图，导出后 PDF 里必须有 `/DCTDecode` 图像对象）
- **判据**: 任何"导出 / 转格式 / 迁移"都必须先列出源里有哪些元素类型（文字、图、附件、表情、链接），逐个写明保留还是丢弃；**丢弃必须在产物里可见**（"另有 N 张未嵌入：仅支持 JPEG/PNG"），不能靠用户自己发现。嵌入本机文件时路径一律过 `pathGuard`，并按单张/单篇/全篇三级体积封顶。
- **症状**: 日记里插了 B 超图，导出的 PDF 只有文字。页面不报错、接口 200、PDF 也能打开 —— 所以没人会怀疑"图丢了"，只会以为"PDF 不支持图"。
- **根因**: 导出走的是 `extractTextFromTiptap(content)`，它把 HTML 变纯文本，`<img>` 在这一步被无声丢弃。同形态的坑：CSV 导出丢换行、相册 PDF 丢动图、备份包丢附件目录 —— 都是"转换器只认一种节点"。另一条腿是 `gestational_week` 恒 0（见 L-107），PDF 的周数栏因此也一直是空的。
- **证据**: e2e_export_mobile 里上传真图 → PUT 进正文 → 导出日记 PDF → 断言字节流里存在 `/DCTDecode|/Subtype /Image`（只导文字的旧实现必然失败）。L2 段把 `_diaryImageFile` 抽出来跑：`../../secret.jpg`、绝对路径、`%2e%2e%2f`、`.txt`、16MB 单图全部返回 null，正常 URL 才落到 diary 目录。

## L-109 「删记录」不等于「删文件」：读接口只认文件名，删掉的图还能被打开

- **Seen**: 1×（2026-12-11 三查日记：`DELETE /diaries/:id` 只删 DB 行，插图与 HEIC 原图全留在盘上，`GET /daily-records/diary/:filename` 照样 200）
- **状态**: ACTIVE → `probe_boundary_conditions` ②段（删日记/编辑删图真删文件、共享引用不误删、`../` 不越界、孤儿 24h 清理）
- **判据**: 任何"删除"都必须回答两个问题：①盘上有没有它的附属文件？②这份文件是不是还被别的记录引用？只删行不删文件 = 隐私漏洞（删了还能看）+ 磁盘泄漏；直接删文件不问引用 = 把别人的图删成裂图。两者都要有护栏，且"孤儿文件"（上传成功但正文没保存）必须有一条扫盘回收路径，否则永远没人认领。
- **症状**: 用户在界面上删掉一篇带图的日记，确认框写着"删除后无法恢复"；实际上照片还在磁盘上，任何拿到 URL 的浏览器都能打开，翻备份也能翻出来。NAS 磁盘只涨不落，用户毫无感知。
- **根因**: 数据被拆成「库里的行」和「盘上的文件」两份，删除只处理了行。读接口按文件名直取文件（这是对的：导出/预览都要用），于是**行没了文件还在 = 无主但仍可访问**。同类坑在相册（去重后一份文件被多条记录共享）上踩过一次，所以那里有 `otherRefCount`，日记这条链路当时没跟上。
- **证据**: probe ②段：删日记后 `fs.existsSync` 为 false；同一张图被两篇引用时删一篇仍存在、删最后一篇才消失；`<img src=".../diary/../outside.jpg">` 删除不碰目录外文件；`pruneOrphans` 只收 48 小时前的未引用图，刚上传的与仍被引用的都不动。`export.js` 与删除侧共用 `services/diary-images.js` 一份解析口径（否则"导出能认、删除不认"会再次分叉）。

## L-110 包体积 90% 在 node_modules：只查「文件在不在」的验证抓不到体积回退

- **Seen**: 1×（2026-12-11 用户提「不缩减功能前提下压缩包体积」：fpk 16.13 MB，六步打包验证一路全绿，但从没人量过——app.tgz 49.88 MB 里 48.47 MB 是依赖，ui 只有 2.73 MB）
- **状态**: ACTIVE → `verify_prune_node_modules`（32 项：接线 + dry-run 体积下界 + 未裁状态冒烟 15/15 + 2 条反例）
- **判据**: ①任何「体积/性能」诉求，先量构成再动手（本例：ui 5%、依赖 95%）；②裁剪的判据必须是「Node 的 require 链走不到它」而不是「看着没用」——`pdfkit.standalone.js` 是浏览器打包版、`.yarn/releases/yarn-4.10.3.cjs` 是包作者开发用的 yarn 本体，都不在 main 字段的路径上；③**文件级自检不够**：入口还在 ≠ 跑得起来，必须真出一份 PDF、解一次 HEIC、起一次 sql.js、打一个 zip；④给"该删项"配反例断言，否则规则静默失效也是绿的。
- **症状**: 用户嫌安装包大，第一反应全是前端（「vite 分块不够细」「图片没压」）。实际前端产物只有 2.73 MB，压到头也就省几百 KB；真正的 48 MB 躺在 node_modules 里，且一半是**同一份代码的浏览器构建**。
- **根因**: 打包脚本的 Step6 只验证「必需文件在不在」+「assets 引用闭合」—— 这两件事**与体积正交**。删多了它会红，删少了它永远绿。所以"包变大"这件事在现有验证体系里是**不可观测**的，只能靠人偶然 `ls` 一眼。
- **证据**: 实测 app.tgz 15.38 MB → 7.97 MB（-48.2%）；裁剪后 `smoke_deps` 15/15（pdfkit 出 6.1 KB 中文 PDF、pdf-lib 往返、brotli 1800→27 B、libheif HEAP 16.3 MB、sql.js SELECT 42、archiver 240 B zip）；反例：入口缺失时裁剪脚本 exit 1、幽灵项不误报。
- **附注**: 刻意**不删** bare-* 的 prebuilds（跨平台二进制，收益 <1 MB，判错就是启动即崩，而且本机 Windows / 设备 linux-x64 本地冒烟验不出设备侧）、不删 LICENSE（法务）、不删 ESM 分支（可能被 import）。

## L-111 前端 `v-if` 挡入口不算闸门：API 直连照样写进「幻觉数据」

- **Seen**: 2×（2026-12-11 真机写侧探针发现「未填分娩日期也能写月子记录」，两次巡检都只记「待定口径」没修；同类：产后档案 `delivery_date` 为空时 `code:0` 写入成功）
- **状态**: ACTIVE → `verify_postpartum` A 段新增 2 项（未分娩拒写 + 被拒后列表仍为 0 行）；规则见 `docs/operations-policy.md#10`
- **判据**: ①凡是「只有某种状态下才该存在」的数据，闸门写在**写接口**上，前端隐藏只算体验优化；②闸门文案要说「缺什么」而不是「不许写」（`请先填写分娩日期，再记录月子`）；③拒绝后要断言「一行都没落」——只断言返回码会漏掉「先插入再报错」的半写。
- **症状**: 月子页在 `delivery_date` 为空时用 `v-if` 把表单藏起来，用户点不到；但 `PUT /api/v1/postpartum/records/2026-12-11` 直连返回 `code:0` 并落库。此后概览 `phase=unknown`、`day_index=null`，这行记录永远落不到任何一天倒计时里。
- **根因**: 「用户看不到入口」被当成「写不进去」。`v-if` 是**渲染层**，只对走 UI 的人生效；curl / 备份恢复 / 未来任何客户端都绕过它。而写侧没有任何「这条记录有意义吗」的前置校验。
- **证据**: 真机 `PUT /postpartum/records/2026-12-11` → `{"code":1001,"message":"请先填写分娩日期，再记录月子"}`，随后 `GET /postpartum/records` 仍是 `[]`；本地套件 `verify_postpartum` 96/96。

## L-112 「闲端口」是先要号再还号：并发跑批时两个套件会拿到同一个号

- **Seen**: 1×（2026-12-12 14:43 闸门红灯：记录页统计异步加载套件 1 通过 / 4 失败，产品代码一行没动；14:47 单跑立刻 5/5 全绿）
- **状态**: ACTIVE → `shot_record_stats_async`（启动重试 3 次 + 回包身份校验 + 请求 4s 超时 + 新增「取到浏览器诊断数据」断言）
- **判据**: ①运行时申请的端口必须**验证回包身份**（本套件镜像目录独有的探针页 + 本次 runId），不能只信 `/api/health` 200；②子进程一退出、或日志里出现 `EADDRINUSE`，立刻判失败并换号重起，别等超时；③所有本地 HTTP 请求都要有超时——"沉默的端口"是并发环境的常见形态；④空跑（DOM 没抓到）必须**显式判红**，否则 `r = {}` 会让「无 JS 报错」这类否定式断言假绿。
- **症状**: 闸门口径下该套件 38 秒后红：`❌ 取 DOM 失败`，页面是 Edge 的「无法访问此页面」，四条断言全是 `undefined`，唯一绿的是「全程无 JS 报错」——因为它读的是空对象。
- **根因**: `freePort()` 是 `listen(0)` 拿到号后**立刻 close**，等于把这个号还给了系统。闸门并发跑多个套件时，另一个套件的 `freePort()` 会**再拿到同一个号**（两边都"空闲"）。抢到的一方起得来，另一方 `EADDRINUSE` 当场死；死的那边的就绪探针打到对方的 `/api/health`（同为 200、同样 22 路由），一路放行到浏览器；对方跑完收子进程 → 浏览器只剩连不上。第二层：对方只是个裸 `net.Server`（只 listen 不回 HTTP）时，`http.request` 既不 error 也不 end，套件会**无限挂住**，闸门跟着挂死。
- **证据**: 反例（用裸 TCP listener 占住端口）现在 5.2 秒明确 `EXIT=2` 并打印 `EADDRINUSE`，改前是挂满 30 秒以上；正常路径 15.1 秒 6/6 全绿。

## L-113 巡检里两个「只读」脚本都会各写一份备份：跑完不删，5 分钟就把上限撞红

- **Seen**: 1×（2026-12-12 16:55 装后实测：`export_check.sh` 的 `POST /backup` 造 1 份、`restore41.sh` 第 1 步「新建备份」再造 1 份，两份备份从 2 份涨到 **4 份 / 256,243,480 B**，`round_check` 当场 `BACKUP_POLICY=RED`）
- **状态**: ACTIVE → 本轮按策略删掉自己造的两份（`prune_backups.sh` 显式点名），回到 2 份 / 85,537,282 B；报告里写明「备份份数峰值」而不是只写装后终值。**2026-12-12 17:55 已落护栏**：两脚本入库并改「恢复脚本默认复用 30 分钟内最新备份 / 导出脚本 `PJ_BACKUP=0` 可关」，`verify_device_harness` F3 段 10 项 + 3 条反例钉住
- **判据**: ①装后实测的顺序必须写成「备份类脚本 → 立刻按策略回收 → 再读 `BACKUP_POLICY`」，且终值要 ≤3 份且 ≤1,288,490,188 B；②报告「磁盘/备份」一节要同时给**峰值**和**终值**，只给终值等于把过程中的超限抹掉；③回收只用 `prune_backups.sh <目录名>`（显式点名、拒绝 `backup_2026-09-*`），不用整目录清扫。
- **症状**: 装后脚本全绿、接口全绿，只有备份策略红；`df` 也从 76% 掉到 79%。单看「实测通过」会漏掉这一条 —— 因为备份上限是独立判据，不在接口断言里。
- **根因**: 备份是两个验收脚本的**副作用**（`export_check` 测 archiver、`restore41` 必须有一份新备份才能恢复），不是数据变化。每轮闭环都会稳定 +2 份，留给下一轮的就是「已超限」的起点。
- **证据**: 删前 `BACKUPS=4 BYTES=256243480 BACKUP_POLICY=RED`；删两份后 `du -sb` = 85,537,282（与装前一致），`/vol1` 4.3G→4.9G 可用、79%→76%。

## L-114 PowerShell 双引号里拼远端脚本会散架：先落本地 `.sh` 再 `pj_put`

- **Seen**: 1×（2026-12-12 16:54 重装：`py -3 pj_run.py "… mkdir -p /vol1/1000/pj-install-backup-$bk …"`，`\$bk` 的转义在 PowerShell 双引号里没按预期传下去，远端把 `;`、`cd` 当成了目录名，`set -e` 当场中止）
- **状态**: ACTIVE → 后续远端多行脚本统一改成「本地写 `.sh` → `pj_put` → 远端 `sh` 执行」；单行命令才用 `pj_run.py` 直接跑
- **判据**: ①远端多行脚本一律先写本地文件再 `pj_put`，不在命令行里层层拼引号；②重装类命令必须「先 mkdir 字面路径、再 mv」，每步单独一条，失败能停在该停的地方；③中止后先复核安装目录 `cmd/config/server/ui` 与 mtime 是否还在，再决定继续还是回滚。
- **症状**: 命令看起来完全正确，远端却建出一串诡异目录名并立刻退出；因为中止发生在 `mv` 之前，安装目录没坏 —— 属于「运气好才没造成损失」的一类。
- **根因**: PowerShell 双引号串里 `$` 会被先展开，`\$` 不是 PowerShell 的转义字符（反引号才是），多层引号（PowerShell → SSH → sh）叠加后无法预测远端收到什么。
- **证据**: 2026-12-12 16:54 中止现场：远端 `mkdir -p` 建出名为 `;`、`cd` 的目录后 `set -e` 退出，`cmd/config/server/ui` 仍在、mtime 仍为 15:11（未触及安装目录）；改用「本地 `pj_put` 传 `.sh` + 两段式 mkdir/mv」后同一流程一次通过，装后 22/22 路由、`[16:54:36] 路由加载完成: 22/22 成功`。

## L-115 服务端是 sql.js 内存库：直接改 `pregnancyjournal.db` 造不出「网页端写入」

- **Seen**: 2×（2026-12-17 第 74 轮造双端冲突：python `sqlite3` 直接 `UPDATE checklist_item SET updated_at=…`，回读确认新时间戳，结果 App push 仍判 `applied`、`conflicts:0`，把手机版本盖回服务端）
- **状态**: ACTIVE → 以后模拟「家里人在网页端改了同一行」一律走网关业务 API（`http://127.0.0.1:38471/api/v1/...` + `X-Trim-Userid/Username/Isadmin: true`），不碰库文件
- **判据**: ①造网页端写入只走网关 API（`PUT /checklists/items/:id` 之类真实路由）；②确实要动文件时，先停服务端；③验证冲突必须同时看到三样：push 回执 `conflicts:1`、本地 `outbox.state='conflict'`、`GET /sync/conflicts` 有未解决条目。
- **症状**: 库文件里明明是新时间戳，服务端 push 时比对的却是旧值；`sync_receipt` 记 `applied`，`sync_conflict` 空，手机上也没出现冲突页 —— 看起来像「冲突检测坏了」，实际是造假方式无效。
- **根因**: `app/server/node/db.js` 用 `sql.js`，整库常驻进程内存，靠脏标记 + 30 秒兜底落盘写回文件。外部进程的写入它看不到（下次落盘还会把自己的快照盖回去）。
- **证据**: 2026-12-17 00:47 直接改库 → `[同步] applied:1, conflicts:0`；改走网关 `PUT`（`updated_at` 推到 16:48:19、手机 base 16:47:03）→ `[00:48:28] applied:0, conflicts:1`，冲突页显示「冲突字段：is_checked，手机 0 / NAS 1」，选「用手机版本」后 `GET /checklists/90b7438d…` 回读 `is_checked=0`、未解决冲突 0。

## L-116 判「同步丢数据」前先怀疑读取脚本：快照脚本写死路径会打印旧库

- **Seen**: 1×（2026-12-17 第 75 轮查产后分娩日期：`.verify/<round>-inspect.py` 每次都在打印 null，于是差点定性成「push 只写了服务端、本地 pregnancy 行没回写」的同步 bug）
- **状态**: ACTIVE → 查设备本地库一律「argv 传路径 + `row_id` 精确 `select`」，且下结论前用第二条独立查询（或 `md5sum` 比对设备库与本机拷贝）交叉验证
- **判据**: ①读库脚本必须 `connect(sys.argv[1])`，输出里带上文件名；②同一结论至少两个来源对齐（例：`run-as md5sum` 与 `Get-FileHash` 同哈希 `379d6a99…`，再用 `select … where row_id like '698ba9f4%'` 精确查）；③设备日期与宿主机不一致时，天数差（App 第 3 天 vs 服务端 `day_index 4`）先归因到「设备本地日期」，不是同步 bug。
- **症状**: 新拷的 `.db` 明明时间戳更新，脚本输出的 `delivery_date` 还是 null、`server_updated_at` 还是两小时前的值；但 App 冷启动后首页照常显示「产后第 3 天」，UI 与「库」互相打脸。
- **根因**: 脚本第 2 行 `sqlite3.connect(r"D:\…\.verify/<round>-5556.db")` 把库路径写死，`sys.argv[1]` 完全没被使用 —— 传 `r75-5556h.db` 进去，读的还是第一份老快照，于是每次都复现同一份「旧数据」。
- **证据**: 2026-12-17 17:5x：`r75-inspect.py r75-5556h.db` 打印 `delivery_date null`；改成 `where table_name='pregnancy'` 逐行 print 后同文件得 `698ba9f4… active=1 dd=2026-12-14 dt=顺产 server_updated_at=2026-12-16 17:49:02`，md5 与设备一致，`outbox 0 / conflict 0`。

## L-117 数「删干净没有」别按字段名猜结构：`/postpartum/records` 不带 date 只回单条

- **Seen**: 1×（2026-12-17 第 76 轮验证月子删除：`$r.data.records.Count` 打出 `record_count=0`，差点写成「12-14 那条也被删了」）
- **状态**: ACTIVE → 回读业务接口先整体 `ConvertTo-Json` 看结构（单对象 / 数组 / 包裹在哪个 key），再取值；统计「还剩几条」用 `GET /postpartum/summary` 的 `record_count` 这类服务端权威字段，别自己数数组
- **判据**: ①每个新接口第一次回读先打印完整 JSON（`ConvertTo-Json -Depth 4`），确认是对象还是数组；②「还剩几条 / 总量」优先读服务端算好的字段（`record_count`、`total`），不靠前端自己数；③删除类验证要三处对齐：业务接口单条查（按 `:date` 或 `:id`）+ summary 计数 + `GET /sync/pull` 的 `deletions` 段；④本地库再补一刀（行是否还在、`outbox/conflict` 是否归 0）。
- **症状**: 删掉 12-15 后本地与服务端都正常（只剩 12-14），但用一段「`$r.data.records | Select-Object …`」的 PowerShell 打出来是 `null`、`Count=0`，与 `summary.record_count 1` 自相矛盾，看上去像「删除把两条一起干掉了」。
- **根因**: `routes/postpartum.js` 的 `GET /postpartum/records` 在不带 `date` 时返回**单条最新记录**（对象），不是数组，更不叫 `records`；按想象中的 `data.records` 取值必然拿到 `$null`，`.Count` 于是为 0。同类坑：`/dose-plans` 是数组、`/postpartum/summary` 是对象里挂 `recent` 数组。
- **证据**: 2026-12-17 18:45：删除后 `GET /postpartum/records/2026-12-15` → 404/空、`GET /postpartum/summary` → `record_count 1`、`GET /sync/pull?since=2026-12-16 18:40:00` → `deletions [{table: postpartum_record, id: pp-c2a26638-788e-4613-bfa7-c6a504065a29, deleted_at: 2026-12-16 18:45:09}]`；设备库快照 `r76-5556b.db` 只剩 `pp-7e85d501…`（12-14），`outbox 0 / conflict 0`。

## L-118 断网上传要「先分类再决定入不入队」，队列里显示用户挑的原名

- **Seen**: 1×（2026-12-17 第 77 轮相册断网队列：第一版把 `photo.png` 展示给用户；失败分支若不分网络/4xx 会让一个必然失败的请求永远重试）
- **状态**: ACTIVE → 文件类上传失败先判 `IOException` / `httpCode == 0`（网络类，可入队等联网补传）还是 4xx（服务端明确拒绝，直接报原因、绝不入队）
- **判据**: ①入队条件必须含 `e is IOException || (e is ApiException && httpCode == 0)`，4xx 只记原因；②一次网络类失败就 `return` 收工，别让后面 10 个文件各撞 8 秒超时；③队列项存两份名字：`file_name`（上传用、带扩展名口径）与 `display_name`（用户挑的原名，只给 UI）；④轮询/重装后队列要还在（落 `filesDir`，不落数据库；四表结构不动）；⑤补传成功必须 `applyServerPhoto(服务端整行)` 再删队列目录，否则下一次 pull 会把自己的行判成冲突。
- **症状**: 断网时一次挑多张照片，App 逐张报「连接超时」，用户得知网后回系统相册重挑一遍——等于把「手机随时记录、联网后合并」的定位丢掉；改成入队后又发现页顶卡片显示的文件名是 `photo.png`（上 NAS 时归一化的名字），用户认不出自己挑的是哪张。
- **根因**: ①上传只有一个 `catch (Exception)`，把「没连上」和「服务端拒收」混成一类，重试策略没法区分；②队列复用了上传用的归一化文件名 `photo.<扩展名>`（与服务端扩展名口径一致），而这个名字在展示层没有意义。
- **证据**: 2026-12-17 19:46 断网挑 `r77-album-test.png`（201,074 B，标签 `r77off`、描述 `r77-offline-queue`）→ 19:48:25 恢复网络后**未点任何按钮**自动补传；服务端 `GET /photos` 回读 `note/tags/gestational_week 25 / day 4 / updated_at 19:48:25` 全一致，源文件与 NAS 落盘 `682f2b19-….png` 的 sha256 同为 `3104874d627eb743…a7d7f4`；断网点「立即上传」→ 卡片保留并显示「上次失败：连不上服务器…」；「丢弃」→ 队列目录空、时间线不变。

## L-119 正文里内嵌的文件占位，别把占位串写进服务端有白名单校验的字段

- **Seen**: 1×（2026-12-17 第 78 轮日记插图断网队列：第一版把 `pj-pending://<id>` 写进 `image_urls`，`POST /sync/push` 回 error、同步卡长期「失败 1 条」）
- **状态**: ACTIVE → 带占位的内容进同步前，先查服务端对每个字段有没有格式/白名单校验；只把占位留在「不校验」的字段（如富文本 `content`），其余字段保存时只放合法值，补传成功后再回填
- **判据**: ①占位/临时串只放「服务端不校验」的字段，有校验的字段（URL、时间、枚举、外键）保存时必须只放合法值，补传成功后再由 repo 回填；②`dropPendingOps` 要清 `state IN ('pending','error')`（`conflict` 必须留——那是要用户做决定）；③判「同步健康」不能只看界面，要读设备库 `outbox.state`；④补传改写正文后必须重新 `enqueueUpsert`（带 `base_updated_at`），否则网页端永远看不到回填。
- **症状**: 断网保存日记（正文 `<img src="pj-pending://490f3766-…">`、`image_urls=["pj-pending://490f3766-…"]`）后界面一切正常，但设置页同步卡一直挂「失败 1 条」；设备库快照 `.verify/<round>-5556.db` 里 `outbox: ('diary_entry','dy-f255993e-…','upsert','error')`，`error='第 1 条 image_urls 里有非本应用上传的地址（请先上传再用返回值）：pj-pending://…'`。点「立即同步」也不消。
- **根因**: 两个叠加。①`routes/sync.js` 的 push 对 `image_urls` 做白名单校验（必须是本应用上传返回的 `/api/v1/daily-records/diary/<uuid>.<ext>`），`content` 不做校验——占位串只该留在 content；②`SyncStore.dropPendingOps` 只删 `state='pending'`，那条 `state='error'` 的 op 于是一直计入「失败」。
- **证据**: 2026-12-17 20:47 修好后重跑 clean 路径：断网写「r78diary-clean」+ 插图 → 恢复网络 35 秒自动补传 → 服务端 `GET /diaries` 回读 `content` 带真 img、`image_urls` 一条真地址、`updated_at 20:53:27`，设备库该行 `server_updated_at` 同值且**无 error op**；`dropPendingOps` 修好后连旧 error op 也随删除被清掉（收尾 `outbox 0 / conflict 0`）。

## L-120 取用户挑的文件名别用 `uri.lastPathSegment`

- **Seen**: 2×（2026-12-17 第 77 轮相册队列、第 78 轮日记插图队列：卡片上显示 `image:28`）
- **状态**: ACTIVE → `ActivityResultContracts.GetContent()` 回来的 uri 用 `contentResolver.query(..., OpenableColumns.DISPLAY_NAME, ...)` 取展示名；`lastPathSegment` 只当兜底
- **判据**: ①展示名一律走 `DISPLAY_NAME`，查询失败再退 `lastPathSegment` 再退 `image`；②上传名与展示名分开存（上传名要符合服务端扩展名口径，展示名给用户看）；③同一套文件选择逻辑写第二遍时，先看第一遍的教训条目，别照抄旧代码。
- **症状**: 「待补传插图 1 张」卡上写着 `image:28`，用户完全不知道是哪张图；同一份代码在相册（第 77 轮）已经踩过，改成 `display_name` 后正常，日记这边第一版又照抄了 `lastPathSegment`。
- **根因**: `GetContent` / `OpenDocument` 返回的是 `content://media/.../image:28` 这类 provider 内部 id，`lastPathSegment` 是内部 id 而不是文件名；真名要通过 `OpenableColumns.DISPLAY_NAME` 查询（不保证有，需兜底）。
- **证据**: 2026-12-17 第 78 轮修复后队列卡显示 `r78-diary.png · 290 KB`（`.verify/<round>-11-card-origname.png`），第 77 轮相册为 `r77-album-test.png · 196 KB`（`r77-12-banner-origname.png`）。

## L-121 4xx 拒收的文件没落盘，失败文案不能说「已留在待传列表」

- **Seen**: 1×（2026-12-17 第 79 轮相册队列 4xx 分支：旧文案让用户反复点一个不存在的重试）
- **状态**: ACTIVE → 上传失败文案必须区分「字节已入队（网络类失败，可重试）」与「字节没落盘（服务端明确拒收，只能换文件/移除）」，判据是本次 `queued` 计数，不是「有没有失败项」
- **判据**: ①失败文案按 `queued > 0` 分叉：有入队才说「已留在待传列表，再点一次只重试它们」，纯 4xx 要说「这些文件没有被存到手机上（服务端明确拒收），换成 JPEG / PNG 或从列表里去掉」；②测试 4xx 分支时，必须同时看**服务端日志**（有没有拒绝记录）与**队列目录**（是不是空的），两边对不上就说明文案或逻辑在说谎；③文案改动也算缺陷修复，改完要重装复跑同一输入、把旧文案截图和新文案截图都留档。
- **症状**: 上传 `.tiff` 被服务端按 mime 拒收，toast 写「有 1 个没传上去：r79-test.tiff（暂不支持 TIFF 格式…）。这几个已留在待传列表，再点一次「上传」只重试它们」，而 `files/pending-photos` 是空目录（`.verify/<round>-07-reject-toast.png` 与空目录自相矛盾）。用户照做会一直点一个永远为空的队列。
- **根因**: 文案写在一个统一分支里，无论 `queued`（真正入队的条数）是 0 还是 >0 都用同一句「已留在待传列表」；4xx 分支的字节既不落盘也不入队，把它和「断网入队」混为一谈，等于承诺了一个不存在的功能。
- **证据**: 修复前 `.verify/<round>-07-reject-toast.png`（旧文案 + 空队列）、修复后 `.verify/<round>-13-toast-fixed.png`（新文案）；服务端 `r74-srv.err.log` 两次 `[photo] 拒绝上传: photo.jpg (image/tiff)`。

## L-122 Android 8 媒体库不索引 `.tiff`，要造「选图器能选到但服务端会拒」的文件得手工插媒体行

- **Seen**: 1×（2026-12-17 第 79 轮造 4xx 测试素材）
- **状态**: ACTIVE → 在 Android 8 上要让系统选图器看见一个特殊格式文件，先 `adb root`，用 `content insert` 手插 `content://media/external/images/media` 行（`_data/_display_name/mime_type/_size/date_added`），别指望 `MEDIA_SCANNER_SCAN_FILE` 广播
- **判据**: ①`content insert --uri content://media/external/images/media --bind _data:s:<path> --bind _display_name:s:<name> --bind mime_type:s:<mime> --bind _size:i:<bytes> --bind date_added:i:<epoch>` 插完立刻在选择器可见（显示体积）；②用完要 `content delete --uri .../<id>` 清行 + `rm` 清文件，否则媒体库留一堆指向不存在文件的死行；③服务端按 **mime** 判拒时，App 侧上传名会被 `uploadExt` 归一化成 `.jpg`，看服务端日志别误判成「扩展名判定」。
- **症状**: `adb push` 一个 556 B 的 `.tiff` 到 `/sdcard/Pictures/`，`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE` 之后 `content query content://media/external/images/media` 里查不到它，DocumentsUI 的 `image/*` 列表也看不到，没法在 App 里选中。
- **根因**: Android 8 的 MediaScanner 只索引它认识的图片扩展名，`.tiff` 被直接跳过；media provider 的查询只认库里已有的行，文件在磁盘上不等于出现在选择器里。
- **证据**: 2026-12-17 第 79 轮：插行后选图器显示 `r79-test.tiff 556 B`，上传后服务端记 `[photo] 拒绝上传: photo.jpg (image/tiff)`；清理由 `content delete` id 27/28/32/33 完成，媒体库现为空。

## L-123 文件先入本地队列、后台再补传时，队列字节的「所有权」必须跟正文/整条记录一起释放

- **Seen**: 1×（2026-12-17 第 80 轮日记插图孤儿队列）
- **状态**: ACTIVE → 凡「先把文件字节落到 `filesDir/xxx-queue/` 再异步补传」的设计，写完入队逻辑就要立刻把**所有会让这条数据消失的路径**列出来，逐条设释放点；`flush()` 里「正文没有这张图」不能当成删除依据
- **判据**: ①入队成功时把 id 记进 `sessionPending`；②块删除时按来源分叉——本次会话入的立即 `discard` 字节，正文带来的旧占位只记进 `savedPlaceholderDrops`、**等一次成功保存**再丢（没保存就丢会丢用户数据）；③`requestBack()` 无改动分支与「放弃」确认都调 `discardSessionPending()`；④删除整篇记录时用 `placeholderIdsIn(正文)` 扫占位 id 逐个 `discard`；⑤验证要覆盖四态：删新插的块、放弃草稿、删旧占位但不保存（字节必须留）、联网自动补传。
- **症状**: 断网给日记插图后不保存 / 删掉占位块 / 放弃整篇草稿 / 删整篇日记，`files/pending-diary-images/<id>` 都不清；日记页顶部一直挂「待补传插图 N 张」，`flush()` 每轮都在写「正文里还没保存这张图」，磁盘只增不减。
- **根因**: 队列只知道「这张图对应哪篇日记/哪个占位 id」，不知道「它是本次会话才入队的，还是从已保存正文里带过来的」；`flush()` 把「正文里找不到」当永久状态，没有区分「还没保存」和「用户已经不要了」，于是两种意图被同一个 if 处理。
- **证据**: 2026-12-17 第 80 轮：删块 → `83065249-…` 立即消失（`r80-06`）；放弃草稿 → `4f431ab1-…` 消失且无待补传卡（`r80-08`）；旧占位删块不保存 → 队列仍留 1 条；恢复网络 30–40s 内队列清空、服务端回读真图地址（`dy-77970829-…` / `dy-8d8a8e4a-…`）。

## L-124 底色是「编译期/首帧算出的固定色」时，卡内文字别用 `MaterialTheme.colorScheme.*`，要用同源的固定墨

- **Seen**: 1×（2026-12-17 第 81 轮深色待补传卡文件名）
- **状态**: ACTIVE → 判据：文字色必须和底色的**来源**一致。底色来自 `Pj.c(0xFF…)` 这类自换算的固定常量，文字就也用同一支固定常量（如 `CkAttnInk`）；只有底色本身来自 `colorScheme.surface*` 时才允许用 `onSurface*`
- **判据**: ①凡「固定语义底色卡」（提醒/警告/待办这类浅米黄、浅粉、浅蓝）里的所有文字、图标、描边，一律取同组固定常量，不混 `colorScheme`；②验证必须覆盖**两个方向**：以深色冷启动、以及浅色启动后再切深色（后者才是暴露路径）；③改完要重装而不是靠重组观察，因为静态常量在旧进程里已经算好了。
- **症状**: 深色主题下「待补传插图 / 待上传照片」卡的米黄卡里，`r81-diag.png · 290 KB` 几乎看不见；同一个 App 如果以深色冷启动反而是好的（卡底被折成深橄榄 + 浅字），因此很容易被「重启后看着正常」骗过去。
- **根因**: 卡底 `CkAttnBg = Pj.c(0xFFFFF9EC)` 是 `Pj.c()` 按**当时**的主题口径折算出来的静态值（首帧/首次访问定住），而文件名用的 `MaterialTheme.colorScheme.onSurface.copy(alpha = .86f)` 是**跟随重组**的；进程先浅色启动再切深色时，浅字压在没重算的米黄上。
- **证据**: 2026-12-17 第 81 轮：缺陷实拍 `r81-19-dark-card.png`（文件名淡到读不出）→ 两处改成 `CkAttnInk`（`DiaryScreen.kt` 待补传卡、`AlbumScreen.kt` `PendingPhotosCard`）→ 重装后 `r81-23-dark-card-fixed.png` 文件名清晰。

## L-125 抓 toast / 按下态这类「瞬时 UI」不要「点完再截图」，要在 tap 后立刻连拍（`adb exec-out` 约 0.27s/帧）

- **Seen**: 1×（2026-12-17 第 82 轮补深色「立即上传」按下态 + 失败 toast）
- **状态**: ACTIVE → 判据：凡是要证明「toast 文案」「按钮按下态」「进度条 0% 首帧」这类一闪而过的状态，一律用「tap 与第一帧之间不插 sleep、随后 5–6 帧连续采」的方式取证，单帧截图命中率接近 0
- **判据**: ①脚本形如 `input tap X Y; for i in 1..6 { exec-out screencap > frame-$i.png }`，**不要在 tap 后加 sleep**；②文件名带帧序号，便于说明「第几帧命中」并用耗时（`Stopwatch`）写进 README；③toast 属于系统层浮层，`uiautomator dump` 里查不到文案，只能靠像素；④按下态要看**同屏对照**（如相册「上传」在弹窗内变实心胶囊、背景「上传」仍是描边），否则单帧很难自证。
- **症状**: 前几轮反复出现「只截到行内失败文案，没截到 toast」「按下态没抓到」，于是把 Not run 一直往后挂；其实 UI 出现过，只是截图时机太晚。
- **根因**: `adb shell input tap` 返回时 UI 已开始变化，但人（或脚本）习惯 `Start-Sleep 2` 再 `screencap`，而 toast 只停 ~2s、按下态只存在不到 0.3s，两秒后必然错过。PowerShell 里一次 `adb exec-out screencap -p` 实测约 0.24–0.27s，足够在 1.5s 内采 6 帧。
- **证据**: 2026-12-17 第 82 轮：`r82-b2-frame.png`（0.55s）同时含实心胶囊按下态 + toast「还是连不上 NAS，已继续留在手机上」；`r82-13-frame.png`（1.02s）含深色待上传卡（`r82-album.png · 290 KB`）+ toast「1 个已先存在手机上，联网后自动补传」；第 81 轮同类诉求两次只拿到静态行内文案。

## L-126 「按下态」要冻住拍：`input swipe x y x y 2000`（同点长按）+ 另开进程，主线程截图；另外「进度条 100%」本来就没有稳态

- **Seen**: 1×（2026-12-17 第 83 轮：深色「丢弃」按下态、上传进度条逐帧）
- **状态**: ACTIVE → 判据：凡 ripple / 按下态这类只在「手指还按着」时存在的状态，用同点长按把状态冻住再截；凡「成功后弹窗立刻关」的进度条，证据只到「中间百分比 + 关闭」，别追 100%
- **判据**: ①ripple / 按下态这类只在「手指还按着」时存在的状态，用同点长按（`input swipe X Y X Y 2000`，另开进程）把状态冻住再截；②「成功后弹窗立刻关」的进度条，界面上不存在 100% 帧，证据只到「中间百分比 + 关闭」，别追 100%；③进度条帧数只在大文件上才够：本机 9.7MB 只到 21%、94MB 才到 56%，小文件别追百分比。
- **症状**: ①点完再截图（哪怕 0.75s 后）按下态已经散了；②一直想截「进度条 100%」，越截越怀疑自己手慢。
- **根因**: Compose 的 `TextButton` 按下态只在 press 期间存在（松手后 ripple 淡出）；而 `UploadDialog` 成功后
  `uploading = false` → Dialog 直接 dismiss，**界面上不存在 100% 的帧**。把「设计使然」当成「没截到」会
  无限挂账。
- **证据**: 2026-12-17 第 83 轮：`r83-e1/e2-pressed.png`（「丢弃」圆水波纹，松手后 `pending-photos` 立即空）、
  `r83-s5`（10%）/`r83-s12`（56%）/`r83-s-done`（相册 5 张 / 8 项）。
- **做法**: ①`Start-Process -FilePath adb -ArgumentList '-s','<serial>','shell','input','swipe','X','Y','X','Y','2000'`
  起一个「按住 2 秒」的进程，主线程 `Start-Sleep -Milliseconds 350` 后连续 `exec-out screencap`，松手（进程退出）
  后动作才真正触发 —— 这一招对 ripple、hover、pressed 都成立；②进度条只在「大文件」上才有足够帧数：
  本机 dev 落点约 4–6 MB/s，9.7MB 只够 0/9/21%，**94MB 才拿到 0→56%**；③结论写成「0 → 中间值 → 弹窗关闭 +
  列表计数变大」，并把「为什么没有 100%」写进 README。
- **另一条同轮经验**: 造「>100MB 被拒」不需要在设备上造 100MB 文件再传 —— 直接对网关 `POST /photos` 传一个
  105MB 文件即可（`fsutil file createnew` 造零填充文件，服务端 multer 一撞上限就 abort，0s 返回
  `code 1001 / 文件过大，最大支持 100MB`，日志同句）；设备侧要证的是**客户端预判**（App 在发之前就跳过），
  两条证据分开取，不要拿服务端那条当 App 的证据。

## L-127 「断网」不是唯一可重试条件：服务端说 retryable / 5xx 时必须留下字节；判据要收成一处，别在每个调用点各写一遍

- **Seen**: 1×（2026-12-17 第 84 轮：NAS 写盘失败 + 网关 502 都被当成「明确拒收」）
- **状态**: ACTIVE → 判据：客户端判断「这一趟能不能重试」只看**语义**，不看「是不是 IOException」。`IOException`、`httpCode == 0`、`httpCode >= 500`、服务端 `retryable: true` 四者同等对待；只要可重试，文件字节必须落队列
- **判据**: ①判据只允许存在一份（`Throwable.isRetryableTransport()`），所有调用点引用它，新增队列时直接复用；②`ApiException` 要把 `retryable` 从响应体解析出来（`callOnce` 的 `status >= 500 || optBoolean("retryable")`、`uploadFile` 的 `code != 0` 分支都要），否则服务端给了信号客户端也收不到；③文案按「谁的问题」分叉：服务端 `retryable` → 「NAS 恢复写入后自动补传」，纯通道问题 → 「联网后自动补传」，4xx 明确拒收 → 「没有被存到手机上」；④服务端侧凡「暂时性失败」必须给人话 + `retryable`，且**不能把绝对路径 / 内部临时目录名**写进 message（`EPERM: ... open '<repo>\nas\..upload-tmp\...'` 这种既吓人又泄漏）
- **症状**: 对 NAS 照片目录 `icacls /deny` 或把地址指向一个永远回 502 的 stub 后，App 上传照片 toast 说「已先存在手机上，联网后自动补传」，但 `files/pending-photos` 是空目录，相册里也没有那张图；用户回系统相册重挑才发现字节早没了
- **根因**: `AlbumScreen` / `PendingPhotos` / `PendingDiaryImages` / `PendingReports` / `DiaryEditor` / `CheckupPlan` / `SyncEngine` 各抄了一份 `e is IOException || (e as? ApiException)?.httpCode == 0`。服务端把写盘失败归一成 `code 1001 + retryable:true`、网关挂掉回 HTTP 502 时，两种都不满足这两个条件 → 走「明确拒收」分支 → 不落盘、不入队
- **证据**: 2026-12-17 第 84 轮：写盘失败 toast「1 个已先存在手机上，NAS 恢复写入后自动补传」（`r84-23-f2.png`）→ 恢复权限补传 `id=5e4c3085-…`；502 stub「联网后自动补传」+ 待上传卡（`r84-34-502-f2.png`）→ 还原地址后自动补传 `id=a40588d3-…`、网关回读 `gestational_week=25/day=5`、`DELETE` 回 6 张（`r84-38-album-6.png`）
- **取证**: 造 5xx 不必等真网关挂 —— 写一个「任何请求都回 502」的本地 stub、把 App 的 `base_url`/`lan_base`/`last_good_base` 全指过去即可；改 prefs 在已 root 的模拟器上走 `cat > /data/data/<pkg>/shared_prefs/pj_prefs.xml` + `chown` 对应 App uid（本例 `u0_a77`） + `chmod 660`（`run-as ... cp` 会 Permission denied），**务必先备份原 xml**，验完原样写回
- **另一条同轮经验**: 「磁盘满」在 Windows 上造不出来（没有小容量卷），但 `ENOSPC/EDQUOT` 与 `EPERM/EACCES` 走的是**同一个 multer 写盘错误分支**，用 `EPERM` 覆盖该分支即可，README 里如实写「磁盘满 Not run」而不是含糊过去

## L-128 「同一个异常重包一次」就会把状态码 / 语义吃掉：5xx 不是断网，别让界面把用户引去开关 Wi-Fi

- **Seen**: 1×（2026-12-17 第 85 轮：`ApiClient.callRaw` 把 `callOnce` 的 `ApiException(502, retryable)` 重包成 `httpCode=0`）
- **状态**: ACTIVE → 判据：异常在跨层传递时，**能原样抛就原样抛**；只在确实要换语义时才 `wrap`，且必须把 `cause` 或 status 带上。除此之外，任何「临时失败」的 UI 文案必须先分清**谁不行**（通道 / 服务端 / 本地磁盘），不能一律写「没网」
- **判据**: ①异常链里 `catch (Exception)` 前面必须有 `catch (ApiException) { throw e }`（或直接把 ApiException 当返回值语义传下去）；②界面上凡「正在自动重试」的句子，都要能回答「等什么恢复」：`IOException/httpCode==0` → 等联网；`httpCode>=500 || retryable` → 等 NAS；③对应地，重试提示也要分叉，否则「三次用完就停」对服务端故障是错的（服务端恢复后仍应自动补传）
- **症状**: 把 App 指向「任何请求都回 502」的 stub 后，同步卡写「网络还没通，正在自动重试」，提示「无网时三次用完就停」；手机 Wi-Fi 完全正常。用户会去开关 Wi-Fi、重启路由器
- **根因**: 两件事叠在一起 —— ①`callRaw` 的 `catch (Exception)` 把内层已经构造好的 `ApiException(message, status=502, retryable=true)` 重包成 `ApiException(message)`（`httpCode=0`），`serverSide` 判不出来；②`SyncEngine` 的 `lastError` 分类只看「可不可重试」，没有「谁的问题」这一维，`MeScreen` 只有两句文案可挑
- **证据**: 2026-12-17 第 85 轮：修复前 502 同步卡「网络还没通」（`r85-09-sync-502.png`）→ 修复后「NAS 暂时不可用，正在自动重试 /（NAS 恢复后会自动补传，队列里的改动不会丢）」（`r85-21-sync-502-nas-pending.png`）；断网仍是「网络还没通」（`r85-22-sync-offline.png`）；503/504 各一次均保留 op（`r85-17-sync-504.png`）；冲突「手机 68.6 vs NAS 68.7」→ 选手机版本 → 服务端 68.6（`r85-12` / `r85-13`）
- **顺带确认（正面结论，别误改）**: 同步 push 撞 5xx 时 outbox 不会变 `error`、`base_updated_at` 不会丢、`meta.since` 不会被推过；恢复后若网页端在挂起期间改过同一行，会**正确判冲突**而不是静默覆盖 —— 这条要在每轮回归里保留，它是「离线也能记、回来不打架」的底线
- **取证**: 5xx 不必等真网关挂 —— 本地 stub + 改 prefs 三个地址（`base_url`/`lan_base`/`last_good_base`）即可；`icacls /deny` 造写盘失败是另一条分支（第 84 轮）。造完**务必还原 prefs 并重启**再确认「不点按钮也会自动补传」

## L-129 服务端明确拒收的 op 必须有出口；「丢掉」还得分清楚是丢 op 还是让本地回滚

- **Seen**: 1×（2026-12-17 第 86 轮：同步卡永久挂「失败 1 条」、原因埋在库里；丢掉 op 后本地仍停在被拒的值上）
- **状态**: ACTIVE → 判据：凡是**用户改不回来、重发也不会成功**的队列项，界面必须给出「原因原话 + 明确丢弃」；而「丢弃」的语义必须包含**把本地状态回滚到服务端版本**，不能只删队列行
- **判据**: ①`error` 状态要有「列表 + 原话 + 两步确认丢弃」，且只能删 `error`（`pending` / `conflict` 各有自己的出口，误删就是丢数据）；②丢弃时必须让下一次 pull 变成**能覆盖该行**的拉取 —— 本仓库的做法是清 `meta.since` 走 1970 全量（低频动作，代价可接受）；③任何「下次同步会回到 NAS 版本」的文案，都要有一条实测把它走完（改动 → 拒收 → 丢弃 → 回滚 → 服务端回读一致），否则就是空承诺
- **症状**: ①同步卡只有「失败 1 条」+「重试 N 条失败的提交」，点重试必然再失败一次；`state='error'` 里的 `第 1 条 未知字段: bogus_field` 用户永远看不到，也删不掉。②修好出口、点了「丢掉这条改动」后，toast 说「下次同步会回到 NAS 上的版本」，但两次同步后本地仍是自己那份（68.4 vs NAS 68.3）
- **根因**: `state='error'` 只由服务端 `rejected` 分支写入，payload 本身就是服务端不认的东西（未知字段 / 类型不对 / 文件不在应用目录），**重发是幂等的失败**；而 pull 是**按全局游标 `since` 增量**拉的，被拒的那一行在服务端没有新的 `updated_at`，增量拉永远不会把它送回来 —— 删不删 op 都不影响它，本地就永久停在改动值上（两端静默不一致）
- **证据**: 2026-12-17 第 86 轮：混合批次同步卡 待上传 0 / 冲突 1 / 失败 1（`r86-09-sync-mixed.png`）；冲突页「冲突字段：weight、note」（`r86-11-conflict-item.png`）；拒收卡「每日记录 · dr-9f861 / 第 1 条 未知字段: bogus_field」（`r86-16-rejected-card.png`）、两步确认（`r86-17`）、丢弃 toast（`r86-18`）；修前丢弃后本地仍 68.4（`r86-23`）；修后回滚 68.3（`r86-27-record-16.png`）、同步卡全 0（`r86-31-sync-zero.png`）
- **顺带确认（正面结论，别误改）**: 同一批 push 里 applied / conflict / rejected 三种结局可以同时出现且各走各的通道：applied 出队、conflict 进冲突页、rejected 进 error，且 **pull 不会拿 NAS 版本盖掉本地未提交改动**（`sync_row` 的 `server_updated_at` 保持旧值）
- **踩坑（自动化，反复咬人）**: ①向 SQLite 注入含双引号的 JSON，PowerShell → adb shell 会把引号吃掉（`{"a":"b"}` 变成 `{a:b}`，JSON 非法导致 App 端解析失败、根本不是「服务端拒收」）。可靠写法是 `char(34)` / `char(123)` / `char(125)` 拼接，或 `replace()`；不要指望 `` `" `` 转义。②模拟器冷启动后焦点常回到首页「添加提醒…」输入框，键盘弹起会把底栏从 y≈1731 顶到 y≈990，此时按原坐标点 tab 会误触输入框并把 `ft`/`GT` 打进提醒框 —— 每次启动后先 `input keyevent 4` 收键盘并截图确认，滚动改在屏幕右边缘（x≈980）做

## L-130 「清单里的数字」必须来自真实落盘，不能来自「复制调用次数」；派生路径列不该牵连整行

- **Seen**: 1×（2026-12-17 第 87 轮：备份清单 `total=26` vs 落盘 23 差 3，从第 59 轮挂到第 87 轮；修的过程中又发现跨机器恢复会整条丢照片记录）
- **状态**: ACTIVE → 判据：①任何「导出了 N 个文件」的计数，必须是**目标目录里真实存在的文件数**（写入器自己维护集合），不是 `copy` 调用的次数；②备份内的文件名必须在**同一 bucket 内**唯一（恢复靠 basename 反查原路径），同名不同源要加后缀而不是覆盖；③「某一列必然需要重建」时，不能因为它越界就把整行丢掉
- **判据**: ①写入器按 `bucket + 小写绝对路径` 去重（同源二次引用复用同一文件名），`stats()` 返回真实落盘数，另给 `missing()` / `failed()`，三者相加能对账；②派生列走 `DERIVABLE_PATH_COLUMNS` + `stripDerivedPaths()`：在 `guardRowPaths` **之前**把越界派生列置 null，恢复后由 `media-backfill` 重建，**主路径越界仍整行丢弃**（防投毒底线不动）；③「有意跳过」的文件数也要回给用户（`kept` + `keptBuiltinCount`），否则用户只会看到「数字不对」
- **症状**: ①页面显示「共 698 条记录，26 个文件」，盘上只有 23 个；`by_type` 也偏（album 3 实为 2、media 5 实为 3）。②修好计数后仍有一处更隐蔽：跨机器恢复响应 `dropped_rows: 2`、`pregnancy_photo` 从 8 行变 6 行 —— 照片文件躺在盘上，记录消失。③恢复完「清单 25 个文件，只回来 22 个」
- **根因**: ①旧 `copyToBackup()` 每复制一次 `count++`，而库里有**两行引用同一个文件**（`pregnancy_photo` 6 行只有 4 个不同文件），于是同一文件被复制两次、计两次；dest 只用 basename，同名不同源还会**静默互相覆盖**（恢复后两条记录显示同一张图）。②备份有意不含 `_thumb.jpg` 派生缩略图，而 `guardRowPaths()` 要求一行里**每个**路径列都「在本机允许目录内 或 在 `_file_map` 里」—— 缩略图的旧绝对路径两条都不满足 → 整行按「越界行」丢弃。③`restoreConfigDir()` **有意**跳过 3 个已存在的内置知识库，但返回值只报复制数，于是差额看起来像丢文件
- **证据**: 2026-12-17 第 87 轮：修前备份 `backup_2026-12-17T13-40-52` 对账 3 FAIL（`26≠23`、`album 3≠2`、`media 5≠3`）；修后 `files=23 / missing=0 / failed=0` 全 ok；隔离实例同名不同源得到 `dup.png`(40B) 与 `dup_2.png`(50B) 并存；恢复 `dropped=0 / thumbs_rebuilt=2`、日志「2 个越界缩略图路径已清空」+「缩略图回填: 完成 2 张」；5556 设置页「共 698 条记录，23 个文件」（`r87-05-backup-result.png`）；仓库脚本 `probe_export_lazy_requires` 12/12、`e2e_backup_all_fields` 11/11、`e2e_restore_dirs` 23/23
- **方法论（本轮最有价值的一条）**: 「差额」必须能落到**具体的行和具体的文件**上才算查清。第 59 轮写「差额是库里指向已删文件的旧行」是**猜的**（SQL 一查就知道 6 行只指 4 个文件）；一个可复现的对账脚本（清单 vs 落盘 vs `_file_map` vs `by_type` 逐项相等）比十句解释有用 —— 用它跑**修前那份备份**，直接得到 3 个 FAIL 作 before/after 证据
- **踩坑（自动化）**: ①拷来的 `STORAGE_DIR` 带 `.instance.lock`，第二个实例启动即被「已有实例在运行」拒绝 → 删锁再启；②`restoreConfigDir` 返回值从数字改成对象，两个调用点都要改，否则 `fileCount += {obj}` 变 `NaN`；③`python -c` 带 SQL 引号在 PowerShell 里极易被吃掉 → 一律写成 `.verify/*.py` 再执行（本轮第二次踩）

## L-131 内容去重索引里的绝对路径必须**路径锚定**；「文件会不会被删」这类承诺必须按共享引用数分叉

- **Seen**: 1×（2026-12-17 第 88 轮：一份文件被两条记录共享，删一条会不会毁掉另一条）
- **状态**: ACTIVE → 判据：①凡是「按 sha256 命中已有 blob 就复用」的索引，命中后必须再校验**该路径在本实例允许目录内**，否则当作陈旧索引清掉；②任何对用户承诺「文件会/不会从 NAS 删除」的文案，都必须先数一遍**还有几条记录在用这个文件**
- **判据**: ①`_allowedBlobPath()`（相册/媒体目录）与 `_allowedThumbPath()`（再加缩略图目录）双锚定；命中越界 → 删索引行 + `warn` 记明「数据目录搬迁后的陈旧索引」→ 返回 null 按新文件入库；`findThumbOf` 也要 `existsSync && _allowedThumbPath`；②App 侧 `sharedRefCount(row, others)` 与服务端 `otherRefCount` 同判据（`file_path` / `thumbnail_path` **交叉相等**即算共用，视频封面也算），>0 时文案换成「与你另外 N 条记录共用，删除后文件会保留在 NAS 上」，批量删除只统计「与未选中记录」共用的项
- **症状**: ①隔离实例上传同一张图两次，记录落点是 `…\.verify\nas-stats\…`（另一个 STORAGE_DIR），页面裂图、删除时又因「越界路径」只删记录不删文件，日志「内容去重：复用 …nas-stats…」。②相册里删共享记录之一，确认框说「文件会一起从 NAS 上删除，无法恢复」、toast 说「已删除」，但服务端其实保留了文件（还有 1 条记录在用）
- **根因**: ①`media_blob` 是内容索引表，拷库 / 搬迁数据目录后行里仍是**旧绝对路径**；`findExistingBlob` 只判 `existsSync`，于是把别的实例目录里的文件当成本实例的 blob 复用 → 后续 `pathGuard` 拒 `/file`。②服务端 `DELETE /photos/:id` 早就先 `otherRefCount` 再决定删不删文件（且先删记录再删文件防 TOCTOU），App 侧文案是**写死的单一路径**，完全没读共享状态
- **证据**: 2026-12-17 第 88 轮：`.verify/<round>-srv.log` 修前「复用 …nas-stats…」；`.verify/<round>-dedup-guard-test.js` 5/5（越界索引返回 null 且索引行已清、允许目录内照常复用）；`.verify/<round>-test.ps1` 20 项全绿（删 A 后 B 的 `/file` 与 `/thumbnail` 仍 200、日志「文件仍被其它 1 条记录引用，只删记录不删文件」、删最后一条才真删）；仓库 `e2e_media_dedup.js` 26/26；App 实拍 `r88-04`（共用文案）/`r88-05`（toast）/`r88-06`（另一条仍有图）/`r88-07`（最后一条回旧文案）/`r88-11`（批量共用文案）/`r88-12`（批量删后另一条仍有图）
- **方法论**: 一个「会不会毁数据」的问题，先读服务端删除链确认语义，再回头审**客户端承诺** —— 用户感知的真相在文案里，服务端正确但文案撒谎，等于让用户以为删干净了。判「共享」的键必须是**文件路径**而不是内容 hash（同内容不同路径的两个副本互不影响）
- **踩坑**: ①`pwsh` 里 `adb=…; & $adb` 不是合法赋值（要 `$adb=…`）；②`curl -w '%{http_code}'` 在 PowerShell 下被拆成多行 → `Out-String` 再取末 3 位；③服务端 sql.js 落盘有延迟，`Stop-Process -Force` 会丢掉刚写的 `media_blob` 行（造「搬迁场景」的陈旧索引时预置数据没被读到）→ 改直接改 `.db` 文件（python sqlite3）再起实例；④测试脚本的 `require('./…')` 按**运行时 cwd** 解析，脚本要放在 `app\server\node` 下跑

## L-132 「用到才清」的索引修复只能治下次访问；搬迁过的库要在**启动时整表巡检**，而且现场往往就在自己手上

- **Seen**: 1×（2026-12-17 第 89 轮：第 88 轮把去重索引加了路径锚定，但只在「下次同内容上传」时才清陈旧行）
- **状态**: ACTIVE
- **判据**: ①凡是「基于绝对路径的索引表」，修路径越界时必须同时提供**启动时整表巡检**（判据与运行时校验逐字一致），不能只靠访问路径上的自愈；②巡检清掉的只能是索引行，绝不能碰真源表；③巡检失败只 warn，不阻断启动
- **症状**: 第 88 轮修完后，dev 主库 `media_blob` 仍有 5 行，文件路径全指向 `nas-stats` / `nas-r36` / `nas-data`（别的 STORAGE_DIR）。只要没人再上传同内容，这 5 行会永久留着；一旦有人上传同内容，旧逻辑（修前）就把新记录指过去 → 裂图
- **根因**: `findExistingBlob` 的路径锚定发生在**读路径**上（每次上传查一次），没有覆盖「存量垃圾」。而 `media_blob` 只是内容索引、没有「这条属于哪次搬迁」的标记，所以只能整表判，判据就是「文件在不在 + 在不在允许目录内」
- **证据**: 2026-12-17 第 89 轮：隔离实例 `扫描 3 行，清掉 2 行（文件已不在 1 / 指向允许目录之外 1）`，DB 复查只剩有效行；dev 主库 `扫描 5 行，清掉 5 行（指向允许目录之外 5）`；巡检后同图连传两次第二次「内容去重：复用 …nas-r46\…78b3e520….png」，索引落本实例目录；5556 相册 8 项两瓦片均显示（`r89-01`），删两条后回 6 条且共享文件在最后一条引用删除时被真删；`e2e_media_dedup.js` 26/26；5554 相册 7 项（`r89-02`）、5556 设置页孕期管理（`r89-05`）、真机首页（`r89-03`）
- **判据落地**: `sweepStaleIndex()` 复用 `_allowedBlobPath()`，与 `findExistingBlob` 同一判据；逐行 `DELETE ... WHERE sha256=? AND size=?`；返回 `{scanned, removed, gone, outside}` 打一行 startup 日志（必须能一眼看出「清了几行、为什么清」）；单行失败只 warn
- **方法论**: 「我这个库是不是也有这个问题？」先量一下再改 —— 直接查 `media_blob` 的 `file_path` 前缀，5 行全不在本实例目录下，现场就在自己手上，比造场景更有说服力。第 88 轮我造了 `r89-nas` 才看到问题，其实主库早就中招了
- **踩坑**: ①`Invoke-RestMethod` 里 `$pid` 是 PowerShell 只读内置变量（当前进程 ID），给怀孕 ID 赋值会直接抛 `Cannot overwrite variable PID` → 换 `$preg`；②`Invoke-RestMethod -Form` 传文件用 `Get-Item`，字段名直接写 `file` 即可（对应 `uploadSingle('file')`）；③重启 dev 服务端前先确认 `STORAGE_DIR` 等 env，`Start-Process` 不会继承上一次调用的 `$env:`，必须每次显式设置

## L-133 增量拉取的分页游标只到秒时，必须**对齐整秒**并在响应里给 `next_since`；让客户端自己按「最后一行时间戳」推会原地打转

- **Seen**: 1×（2026-12-17 第 90 轮：450 条同一秒写入的日记，客户端只拉到 200 条，剩 250 条永远拉不下来）
- **状态**: ACTIVE
- **判据**: ①凡是「按时间戳分页、时间戳精度比写入并发粗」的增量接口（这里 `updated_at` 只到秒），页边界必须**对齐到整秒**（同一秒的行要么全在这一页、要么全在下一页）；②下一页起点由**服务端**在响应里给出（`next_since` = 截断那一秒 +1 秒），不要让客户端用「本页最后一行的时间戳」推到；③客户端收到「下一页起点 ≤ 当前游标」必须停轮，不能把游标硬推到 `server_time`（那会静默漏行）
- **症状**: 断网很久攒了 450 条日记，恢复后 push 三批全部 applied，服务端 `total=476` 正确；但 App 本地只有 226 条（26 + 200），同步卡「上传 450 条」看着成功。日志里 107 次 `GET /sync/pull` —— 客户端白转满 60 轮守卫，游标一直停在 `08:51:38`，剩下 250 条永远不出现
- **根因**: 服务端 `pull` 是 `WHERE updated_at >= since ORDER BY updated_at LIMIT 200`，客户端把 `since` 设成「本页最后一条的 `updated_at`」。450 行在同一个事务里写入，`datetime('now')` 全是同一秒 → 下一页 `>= 这一秒` 原样重取同一批 200 行；守卫跑完 60 轮就退出，游标根本没前进。删除留痕（`deleted_at` 同样只到秒、上限 500）有完全一样的坑
- **证据**: 2026-12-17 第 90 轮：修前服务端 `total=476` / 本地 226 / 日志 107 次 pull；修后同机重装 → 本地 476、`r90 batch` 450、游标到 `09:02:41`；`.verify/<round>-pull-ties.js` 11/11（含「按最后一行时间戳推进会重取同一页」的对照用例、同秒删 600 条一次全给）；网关删 450 条 → 服务端 26、App 回 26；实拍 `r90-01`/`r90-02`/`r90-04`/`r90-05`/`r90-06`
- **判据落地**: 服务端取满 `limit` 后继续取「同一秒剩下的行」（`updated_at = 边界 AND id > 最后一条`，单秒预算 2000），有后续才 `truncated` + `next_since = 边界+1s`（多表/删除取最早）；客户端优先用 `next_since`，老服务端没有这个字段才退回旧算法，并加「`next_since <= since` 就停」的守卫
- **方法论**: 「多批提交」这种测试不要只数服务端 `applied` —— 那条链路只能证明**写得进去**。要同时数**本地表**（`sync_row`）和游标（`meta.since`），两边不等就是拉取侧的问题。我一开始以为是 push 分批丢了 op，实际 push 完美、坏在 pull
- **踩坑**: ①`adb shell run-as … sqlite3 "…"` 里嵌引号会被 PowerShell 与 shell 两层吃掉 → 把 SQL 写成文件 push 到 `/data/local/tmp`，用 `sh -c "sqlite3 db < file"`；②App 开着时直接 `sqlite3` 查库会 `database is locked`（rollback journal 被占）→ `cat db > files/copy.db` 拷一份再查；③`api26x86` AVD 是 **32 位 x86**，`app-x86_64-debug.apk` 会 `INSTALL_FAILED_NO_MATCHING_ABIS`，要装 `app-x86-debug.apk`；④本轮中途三台模拟器进程集体消失（不是被 kill），重启 AVD 后数据仍在，但别把「重启后还在」当成 outbox 完整性证据

## L-134 造「第 N 批失败」时，故障注入必须落在**请求**粒度 —— keep-alive 会把第 2、3 批塞进同一条连接

- **Seen**: 1×（2026-12-17 第 91 轮：造「第一批 200 条 applied、第二批 502」，第一版注入器把自己骗了）
- **状态**: ACTIVE
- **判据**: ①给「分批提交」链路造第 N 批失败，注入点按**HTTP 请求**计数（`http.createServer` 拿 request 事件），绝不按 TCP 连接计数；②验证半途状态时以**服务端行数**为准，客户端游标只能当辅助；③换批次重跑必须换全新 `op_id` 命名空间
- **症状**: 第一版裸 TCP 直通代理在第 2 个「连接」上回 502，日志显示只发了 1 次 push；实际服务端 `total=476`（450 条全到了），我差点得出「半途失败会自动补齐」的错误结论
- **根因**: Android `HttpURLConnection` 复用 keep-alive 连接，一轮同步的第 2、3 次 push 走同一条 socket。按连接计数的代理只看到第 1 个请求头，之后整条连接被原始字节流转发，既不计数也不注入
- **证据**: 2026-12-17 第 91 轮：半途态服务端 226 / 本地 outbox 250 pending、error 0 / 游标不动；同步卡「NAS 暂时不可用 HTTP 502 · 待上传 250 / 冲突 0 / 失败 0」（`r91-01-sync-half.png`）；恢复后 push 200+50 → 服务端 476、`keyword=r91c` 恰好 450 条零重复、`r91c-0001` 逐字段回读一致；本地 476、游标 `09:51:03`（`r91-02-sync-done.png`）；清理后两端回 26（`r91-03-after-clean.png`）；`verify_sync_merge.js` 126/126
- **第二口坑**: 复用上一轮的 `op_id` 重跑时，服务端把这些 op 判成 `duplicates` 直接跳过（客户端据此删 op），而对应行我刚从网页端删掉了 → 数据在两端都不存在。「op 已处理 + 行已被删」（服务端 applied 后本地没来得及删 op、期间网页端又删了同一条）会让本地改动**静默消失**，本轮只复现未修
- **判据落地**: 注入器改 `http.createServer` + 开关文件（`none`/`failNth`/`failFrom`/`failAll`，每请求重读），模拟器侧 `iptables -t nat OUTPUT DNAT --dport 7802 → 10.0.2.2:7803`，产品代码零改动；并发同步会立刻补发一次，所以只挂「第 n 个」挡不住，要用 `failFrom`
- **方法论**: 造故障前先量自己工具的计数口径 —— 打印「第几次请求/第几条连接」并对照服务端收到的行数，两边不一致就是工具在骗自己。别用「客户端 outbox 变少了」证明「服务端收到了」

## L-135 幂等重放不能只看「这条 op 处理过」—— 必须复核那一行还在不在，且无痕丢行与「被人删了」是两回事

- **Seen**: 1×（2026-12-17 第 92 轮：修第 91 轮「op 已处理 + 行已被删 → 本地改动静默消失」）
- **状态**: ACTIVE
- **判据**: ①`sync_receipt` 里 result=applied 只能证明**当初**写过，重放前必须复查行是否仍在；②行不在时看 `sync_tombstone` 有无留痕：有留痕=别人正常删的（转冲突让人选，绝不硬插复活），无留痕=服务器侧异常丢行（按原数据补回）；③补回时必须同时进 `applied` 与 `repaired`，只报 `repaired` 客户端不会删 op、会一直重试
- **症状**: 服务端已 applied、响应丢了（502/断网），期间网页端删了这条；手机重试同一条 op 拿到 `duplicates` → 客户端删 op → 两端都没有这条数据，用户界面上什么都没发生
- **根因**: 幂等判断只用 `op_id` 收据，不看落库结果。「重复提交」与「重复提交但目标已消失」被当成同一种情况，而后者恰恰是最需要人决策的那一种
- **证据**: 2026-12-17 第 92 轮：`.verify/<round>-dup-recheck.js` 16/16（A 行在→duplicates；B 有痕删除→冲突+`applied-then-deleted`+删除时间+落 sync_conflict+再重放仍冲突；C 无痕丢行→补回且 title/content/mood 一致；D delete op 重放→duplicates；E append 表被删→duplicates 不误判冲突）；端到端用代理新增 `dropResponse`（先转发让服务端落库、再丢响应回 502）造真半途：分支①恢复手机版本 → 服务端回读 `title=第92轮 手机上写的那版 / mood=3 / week=25`；分支②保留 NAS 版本 → 服务端无此行、`sync_conflict.resolution=server`、本机该行已删；清理后两端回 26；`verify_sync_merge.js` 126/126
- **反直觉点**: 见行不在就重插是错的（会把别人的删除复活）。所以判据必须是「有没有删除留痕」，而不是「行在不在」
- **客户端配套**: 这种冲突在 NAS 侧没有可拉的版本（`server_exists=false`），选「保留 NAS 版本」时**必须直接删本机这一行** —— 退游标没用，留痕早被游标越过，不退这一步手机上会永远留着一条已被对方删掉的记录
- **方法论**: 给「# 幂等」写代码时，把「收据存在」与「结果仍成立」分开验；对每条重放路径问一句「如果这一行已经不存在了，我的返回值会让客户端做什么」

## L-136 「批量语义的写」必须把受影响的每一行都抬手 updated_at —— 否则增量 pull 永远收不到变化

- **Seen**: 1×（2026-12-17 第 93 轮：网页端切孕期后，手机首页仍按旧档案渲染、设置页并排三个「当前」）
- **状态**: ACTIVE
- **判据**: 一个请求里**顺带改到别的行**（`is_active` 这一类批量标志、默认项、排序位）时，那些被改到的行也必须 `updated_at = datetime('now')`；只抬主键那一行 = 客户端永远不知道它变了
- **症状**: 网页端把孕期 A 切成 B 之后，手机首页仍显示 A 的口径（本例：A 是产后档案，于是「宫缩计时器 / 胎动计数器」两张工具卡整块消失，看起来像 App 少做了功能），设置页「孕期切换」三条都挂「当前」
- **根因**: `PUT /pregnancies/:id/activate` 写的是 `is_active = CASE WHEN id = ? THEN 1 ELSE 0 END, updated_at = CASE WHEN id = ? THEN now() ELSE updated_at END` —— 只抬目标行。客户端 pull 是 `updated_at >= since` 的增量拉取，那些 `is_active` 已经从 1 变 0 的行 updated_at 没动，手机永远收不到，本地一直留着 `is_active=1`，而 `Repository.pregnancy()` 取「第一条 is_active」
- **证据**: 2026-12-17 第 93 轮：改前 5556 首页「产后第 4 天 + 无工具卡 + 设置页三个当前」；改后服务端 `PUT /pregnancies/<产后档案>/activate` → 四行 `updated_at` 同一秒（`r93` 轮次记录），手机冷启动 pull → 首页回「203 天 · 11周0天 · 预产期 2027-07-08」、工具卡出现、设置页只剩一条「当前」（`r93-06-fetal.png` 由此路径进入）
- **反直觉点**: 服务端 GET 接口返回的数据是**对的**（只有一条 active），所以「服务端有 bug」这件事在任何一次 API 回读里都看不出来；只有把手机端本地状态一起看，才发现「手机上的副本」永远停在了旧版本。增量同步的 bug 往往长这样：**服务端正确、客户端正确、协议层把变化丢了**
- **修法**: 一次 activate 把全表 `updated_at` 抬到同一秒（档案是几条的量级，全量抬比逐行判「变没变」更稳 —— 早先已经存了错值、这次恰好没翻面的老行也能借这次 pull 纠正回来）。改完实测：四行同一秒、手机冷启动 pull 一次即恢复单条「当前」
- **方法论**: 看到「客户端某块区域按旧数据渲染 / 某个开关多次切换后出现多个选中」，先怀疑**批量语义的写有没有通知到被牵连的行**，而不是先怀疑渲染逻辑；写批量语义时把「受影响集合」显式列出来（这里是 `WHERE id = ?` 之外的所有行），并逐行确认它们的时间戳也动了

## L-137 在模拟器上「按截图估坐标」点控件，命中率靠运气 —— 用 `uiautomator dump` 拿 bounds，空隙只有几像素

- **Seen**: 1×（2026-12-17 第 94 轮：宫缩手动档点「结束时间」框，连点两次都没打开弹窗）
- **状态**: ACTIVE
- **判据**: 凡是要连续点若干控件（弹窗内的输入框、按钮）的自动化，先 `uiautomator dump` 取 `bounds` 再点；只有在控件明显大于 100px 且四周留白充足时才用估算坐标
- **症状**: 截图上看「结束时间」输入框在 y≈905，`input tap 540 905` 没反应；再点一次仍无反应，后续 `keyevent`/`input text` 全部打空，弹窗还莫名关掉了
- **根因**: 实测 bounds 是 `[79,913][1001,1044]`，而标签 `结束时间` 占 `[79,834][208,897]` —— **897→913 之间只有 16px 的间隙**，
  905 正好落在缝里，既不是标签也不是输入框。截图被缩放到 1080×1794 后肉眼看不出这 8px 的偏差
- **证据**: 2026-12-17 第 94 轮：`r94-ui.xml`（`结束时间 [79,834][208,897]` / 输入框 `[79,913][1001,1044]`）、
  `r94-ui4.xml`（键盘弹起后同一批控件整体上移到 y≈425–593，`确定 [785,693][858,746]`）；
  依此坐标一次点通「填 12:22:30 / 12:23:10 → 保存 → 服务端回读 duration=40」（`r94-10`、`r94-11`）
- **做法**: ①`adb shell uiautomator dump /sdcard/ui.xml` + 取 `text="..." [bounds]` 列表，把要点的控件中心坐标算出来再点；
  ②弹窗弹起键盘后**整块会上移**（本轮 HmsDialog 从 `[120,624]` 移到 `[120,236]`），所以每弹一次键盘要重新 dump 一次，
  不能沿用上一张图的坐标；③`uiautomator` 抓不到 toast，所以「点完有没有生效」仍靠截图 + 服务端回读，不靠控件树

## L-138 汇总字段别拿「已经取整过一次的数」再相加 —— 回到最细的单位重算

- **Seen**: 1×（2026-12-17 第 95 轮：`daily_record.fetal_movement_duration` 当天读到 2，两条会话是 1 分钟和 2 分钟，
  「1+2=3 ≠ 2」看着像服务端算错，实际是我拿**已取整到分钟的会话值**相加）
- **状态**: ACTIVE
- **判据**: 任何「合计 / 平均 / 占比」在核对时，先确认参与运算的数是不是**已经被取整或截断过**；
- **症状**: `summarizeFetalMovement` 注释写着「`duration_minutes` = 各次会话时长合计（分钟）」，我按
  `duration_minutes` 相加得 3，服务端给 2，一度怀疑 rollup 只取了最后一次会话
- **根因**: 服务端是**先按秒求和再四舍五入到分钟**：27s + 110s = 137s → `round(137/60)=2`；而 1 + 2 是两个
  各自取整后的分钟数，误差在这层已经发生。第二轮验证时又拿到 110s + 97s = 207s → 3，与
  `round(207/60)=3` 一致，才确认口径本来是对的
- **证据**: 2026-12-17 第 95 轮：`GET /fetal-movements/sessions?pregnancy_id=76ef6d8f&date=2026-12-17` 两条
  `21:53:09→21:54:59`、`21:55:50→21:57:27`；`GET /daily-records/2026-12-17?pregnancy_id=76ef6d8f` →
  `count=6 / duration=3`；源码 `services/daily-rollup.js` `summarizeFetalMovement()`（秒求和 + `Math.round(seconds/60)`）
- **附带一条**: 不到 1 分钟但确实计时过 → 记 1 分钟（`Math.max(1, …)`），否则「数了 40 秒」会显示用时 0 分钟；
  而 `count = 0` 的空会话**整条不写回**（会清零用户手填的「胎动 20 次」）
- **方法论**: 复核汇总值前先问「这个字段的上游单位是什么」；别用展示层的数字反推存储层的计算。
  同理，页面上的「用时(分钟)」是给人看的整数，不能当同步/校验的真源

## L-139 页面上「少了一整块」时先查数据门槛，再查渲染 —— 判读类卡片的显示条件常写在前端计算属性里

- **Seen**: 1×（2026-12-17 第 95 轮：胎动页「实时折算」卡在演示档案上怎么数都不出现，误以为渲染分支坏了）
- **状态**: ACTIVE
- **判据**: 某个由**临床判读**驱动的区块不出现时，第一步看判读函数的输入（周数 / 时长 / 次数）
- **症状**: 在 11 周的演示档案上开始计数、数了 3 次、等过 1 分钟，`.fm-live` 卡始终不出现；
  同一份代码换到约 50 周的档案后立刻出现
- **根因**: 网页 `v-if="isRunning && fmJudge.level !== 'unknown'"`，而 `judgeFetalMovement` 有三道门槛：
  `count == null`、`weeks < FM_STANDARD.startWeek(28)`（"一般从孕 28 周起才规律计数"）、以及
  `durationMin == null || <= 0`；另外网页把「不足 1 分钟」显式传 `null`（折算成 540 次/小时没有意义）
- **证据**: 2026-12-17 第 95 轮：11 周档案 `r95-15-fetal-live.png`（4 次、已计 1 分 17 秒、无 `fm-live`）；
  50 周档案 `r95-21-fmlive-scrolled.png`（`约 109.1 次/小时 · 正常` + 两行 detail + 参考文案）
- **做法**: 要实拍这类卡，先挑一份满足门槛的档案（本仓库 dev 数据里 `76ef6d8f` 约 50 周），
  并让会话**跑够 60 秒**再截图；验证完把 active 切回原档案
- **方法论**: 「功能不出现」与「功能坏了」是两个问题。判读类 UI 的门槛值（周数、时长、次数）应写进
  README 的验证前置，否则下一轮又会拿错档案白跑一遍

## L-140 本地表是「多档案共用」的：按日期取行必须带 pregnancy_id，否则读错行、写错行

- **Seen**: 1×（2026-12-17 第 96 轮：记录页保存体重后，服务端回读正确，App 页面却显示**另一个孕期档案**的当天数据）
- **状态**: ACTIVE
- **判据**: 只要本地 SQLite 表是「pull 全量下发」的（sync_row 里混着多个业务实体的行），
- **症状**: 体重 69.1 → 59.9 保存后，服务端 `GET /daily-records/2026-12-17?pregnancy_id=698ba9f4…` 回读
  `weight=59.9` 正确，但 App 记录页该行变回「＋」、预览卡整排消失、列表里冒出演示档案的「胎动 7次 · 2min /
  宫缩 28s」，重开弹窗是空占位
- **根因**: `Repository.daily()` 是 `store.rows("daily_record").firstOrNull { it.json.str("record_date") == date }`，
  **完全不看 pregnancy_id**；本地表里同一天有两份行（产后档案 698ba9f4 + 演示档案 bdfb7c0f），`rows()` 的顺序在
  upsert/pull 后会变 ⇒ 页面读到哪一份是随机的。更糟的是 `saveDaily()` 拿 `daily()` 的结果当 base，
  会把新值合并进**另一个档案**的行
- **证据**: 2026-12-17 第 96 轮：`r96-04-weight-saved.png`（缺陷现场）/ `r96-06-records-scoped.png`（修后同一天
  体重 59.9 与预览卡都在、胎动/宫缩回到 ＋）；服务端回读 `weight=69.1 / note="r85-web-base"`（改回后）
- **做法**: 加 `private fun scopedRows(table)`：按当前 `pregnancyId()` 过滤，`pregnancy_id` 为空的老行按当前档案
  处理（否则升级后历史凭空消失）；`daily / recentDaily / allDaily / latestWeight / plans()` 全部改走它
- **方法论**: 「服务端对了、页面不对」时，先怀疑本地**读口径**而不是同步；多实体共用一张本地表是这套同步设计的
  既定形态，任何按业务键取单行的查询都要问一句「这个键在别的档案里会不会重复」

## L-141 `Pj.c()` 不能写在顶层 val 里 —— 颜色令牌一律 `@Composable get()`

- **Seen**: 2×（2026-12-17 第 96 轮：记录页 6 个新令牌 + 产检页 22 个 `Ck*` 令牌都是同一种写法，深色全糊）
- **状态**: ACTIVE
- **判据**: 任何 `val X = Pj.c(0x…)` 出现在**文件顶层**（不在函数/组合体内）就是 bug；
- **症状**: 深色下记录页整页白卡片、`2026-12-17` 深字压深底、日历格还是浅蓝；同一天重启 App 后**又正常**，
  于是很容易误判成「偶发」
- **根因**: `Pj.c` 读 `Pj.dark`（`mutableStateOf`）。写在顶层 val 里只在**类初始化那一刻**求值一次：冷启动是浅色
  ⇒ 永远拿到浅色值；而如果冷启动时恰好是深色，它又会永远拿到深色值 —— 所以「重启后正常」不是修好了，
  只是冻结在另一个值上。做成 `@Composable get()` 后每次组合都订阅主题状态，切主题即时生效
- **证据**: 2026-12-17 第 96 轮：`r96-16-records-dark-after.png`（白卡片 + 深字）→ `r96-17-records-dark-fixed.png`；
  再从设置页切浅色，`r96-20`（产检）/ `r96-21`（记录）不重启即时跟随
- **附带**: 同类令牌 `RECORD_CATEGORIES` 的分类色**有意**保持顶层求值（类目色在网页端两套主题里是同一组值，
  冻结成浅色值反而对）；判断标准是「这个色在网页 dark 里会不会变」，不靠感觉
- **方法论**: 深色/主题类问题先看「读主题状态的位置在不在组合期」，再看色值本身；`@Composable get()` 的改动
  编译器会把非组合期的调用点全报出来，等于顺手做了一次审计

## L-142 「默认展开」在网页端不是一个状态，是 CSS 里 `{}` 的 falsy —— 折叠态才需要显式判断

- **Seen**: 1×（2026-12-17 第 97 轮：产检页「检查准备」「检查内容」在 App 里默认折叠，网页端默认全展开）
- **状态**: ACTIVE
- **判据**: 从 Vue 真源迁交互到 Compose 时，凡是 `xxxCollapsed = ref({})` / `useState({})` 这类
- **症状**: 逐屏比对时 App 卡片只有「4条提示 ▸ / 14项 ▾」两行标题，网页端整段提示与 14 个子项都摊开，
  一屏信息量差一倍；用户会觉得「App 省了内容」
- **根因**: `ref({})` 转写成了 `mutableStateOf(setOf(allNames))`（把「未点过」误读成「都折叠」）。真源里
  `isPrepCollapsed(item)` 是 `!!prepCollapsed.value[item.id]` —— 键不存在即 falsy 即展开
- **证据**: 2026-12-17 第 97 轮：`r97-00-checkup-before.png`（折叠）→ `r97-02`/`r97-06`（默认展开 4 条提示 +
  14 个子项，子项还能各自折叠）
- **做法**: 用「折叠集合」而不是「展开集合」建模（`collapsedSubs: Set<String>`，命中即折叠），
  初值 `emptySet()`；渲染处 `subCollapsed = name in collapsedSubs`
- **方法论**: 折叠/展开、显示/隐藏这类布尔状态，先看真源**初值的数据形状**（`{}` / `[]` / `false`），
  再决定 Compose 里存「展开集」还是「折叠集」；写反了不会报错，只会「看起来少了一块内容」

## L-143 Compose 的 `border()` 画不出虚线；`Surface` 里的 `weight(1f)` 文字压不住固定宽度的兄弟节点

- **Seen**: 1×（2026-12-17 第 97 轮：产检页「上传」胶囊要 1px 虚线，子项行右端 NAS 图标被挤出卡片）
- **状态**: ACTIVE
- **判据**: ①要虚线边框就自己 `drawWithContent { drawContent(); drawPath(..., Stroke(pathEffect = dash)) }`，
- **症状**: ①用 `border(1.dp, color)` 出来的「上传」按钮是实线，和网页端虚线一眼能分辨；②子项行最右侧的
  显示器图标只露出半截、压在卡片右边缘外（`r97-02`）
- **根因**: ①`BorderStroke` 没有 dash 参数；②Row 里文字虽然 `weight(1f)`，但小标签 + 「📎 上传」胶囊 +
  18~20dp 图标 + 6 处 4~8dp 间距的**固定宽度之和**已经超过卡片可用宽度（411dp 屏上约 339dp），
  weight 分到 0 后整行溢出，溢出部分被父级裁掉
- **证据**: 2026-12-17 第 97 轮：`r97-02-checkup-scroll1.png`（图标出界）→ `r97-05-checkup-v2-scroll.png`
  （图标回到卡内）；虚线胶囊见同两张图的「📎 上传」
- **做法**: ①新增 `Modifier.ckDashedBorder(color, radius, stroke)`（`PathEffect.dashPathEffect(floatArrayOf(3dp, 2dp))`），
  上传胶囊与子项上传按钮都改用它；②间距整体下调（6→4、4→4）、标签水平内边距按字号分档（10sp 用 6dp、
  12sp 用 8dp）、NAS 图标 20→18dp、`clickable` 内边距 2→1dp
- **方法论**: 「右边的东西露出半截」= 行内固定宽度超了预算，不是图标太大；先把不可压缩项逐项加总，
  再决定砍间距还是砍字号，别直接给最右图标加 `weight`

## L-144 抠「白色字形 + 彩色渐变底」的图标：按 RGB 判白会被底图高光和圆角半透明边缘同时骗

- **Seen**: 1×（2026-12-18 第 98 轮：从 1024 原图重生成启动器图标，取字形包围盒失败三次）
- **状态**: ACTIVE
- **判据**: 判据颜色时要同时看 **`min(RGB)` 阈值** 与 **alpha**，不能只看「亮不亮」；
- **症状**: ①包围盒比字形大一圈（758×870 vs 真值 512×625），居中后字形偏上偏左；②圆角外缘被当成字形，
  包围盒直接等于整张画布，切出来的前景是「整块方块」
- **根因**: ①橙色渐变底顶端的 `min(RGB)=119`（`#FD8D41` 的 G 通道 141、B 65 —— 但高光过渡带能压到 119），
  用 `min>120` 判白会把底图高光算进去；②圆角外缘是「橙 + 白（画布底）」的半透明像素，RGB 已被抬亮，
  RGB 判据完全失效
- **证据**: 第 98 轮：1024 原图重生成启动器图标；包围盒真值 512×625，软边阈值落在实测空档 140–200、叠加 alpha>200；本轮未附截图编号。
- **做法**: 软边阈值落在实测空档 `140–200`（`(min-140)*255/60` 夹到 0–255），再叠加 `alpha>200`
  过滤半透明边缘；两步都做了包围盒才回到 512×625
- **方法论**: 「从原图里抠出字形再复用」的第一步永远是**量一下背景色的分布**，把阈值放在背景与前景的
  空档里，而不是挑一个好看的整数；带 alpha 的素材要 alpha 与 RGB 一起判

## L-145 从「带字形」的底图反推自适应图标背景：按列插值会留竖条纹，必须逐行取中位数

- **Seen**: 1×（2026-12-18 第 98 轮：生成 `ic_launcher_background.png`，第一版整块画布带白色鬼影）
- **状态**: ACTIVE
- **判据**: 要「挖掉前景、补出被前景挡住的渐变底」时，**逐行（横向）**取非前景像素的中位数铺满整行，
- **症状**: 自适应图标背景层上能看到字形轮廓里透出一排排浅色竖条纹
- **根因**: 字形上下边界行本身就带抗锯齿软边（未完全被掩膜覆盖），按列插值会把这几行的浅色往整列里扩散；
  而这类图标底多是竖直渐变，同一行内颜色基本一致，逐行中位数既干净又保渐变
- **证据**: 第 98 轮：生成 ic_launcher_background.png；逐行取中位数铺满，第一版整块画布带白色鬼影；本轮未附截图编号。
- **做法**: `mask = 字形软边` → `MaxFilter(21)` 外扩掩膜 → 每行取 `alpha>200 且 not mask` 像素的中位数铺满该行
- **方法论**: 「补掉被遮挡的区域」优先找**同一行/列内可用的冗余像素**（中位数），不要靠跨行插值猜；
  掩膜先外扩（形态学膨胀）再挖，比事后修边便宜

## L-146 判断「屏幕上那圈东西是不是我的像素」：换两种异色底，别比对颜色

- **Seen**: 1×（2026-12-18 第 99 轮：启动器 dock 上图标外圈有一道浅青色环，来回猜了三轮算法都没定论）
- **状态**: ACTIVE
- **判据**: 只要怀疑「某装饰是不是我的资源画的」，就把它做成**两种截然不同的颜色 / 左右异色**，
- **症状**: 橙底图标外面一圈浅青；改成品红时环变淡粉、改成纯蓝时环变长春花紫 —— 三组都"跟着变"，
  于是误判成"环由我的底图色派生"、继续改资源，白改
- **根因**: 那层是 Pixel Launcher 在 dock 槽位自己垫的底板（内容缩到约 82%，底板色按图标主色派生），
  派生色跟主色相关但**不复制像素**
- **证据**: 第 99 轮：启动器 dock 外圈浅青；左右异色分裂测试（左红右绿）外环仍一整圈均匀浅粉，环内无我的像素；卸载重装/换矢量渐变底/加 monochrome 三组交叉排除记 README；本轮未附截图编号。
- **做法**: 把底图改成**左半纯红、右半纯绿**：盘内一眼左红右绿，而外环仍是**一整圈均匀浅粉**
  ⇒ 环里没有我的像素，收工。另外三组（卸载重装 / 换矢量渐变底 / 加 `<monochrome>`）作为交叉排除一起记在 README
- **方法论**: 「A 跟着 B 变」只能证明**相关**，要证明**归属**得用「分裂测试」；一次异色实验胜过四次颜色采样

## L-147 `adb uninstall` 会把 AndroidKeyStore 的密钥一起删：加密凭据当场变砖，但数据能救

- **Seen**: 1×（2026-12-18 第 99 轮：为了排除 launcher 缓存做了卸载重装，App 直接回到配对页）
- **状态**: ACTIVE
- **判据**: 凡是凭据用 `AndroidKeyStore`（不可导出密钥）加密存的，**卸载 = 凭据永久失效**，
- **症状**: 重装后 `shared_prefs/pj_prefs.xml`、`databases/*.db` 都还原了（`device_id`、`base_url`、110 行 `sync_row` 都在），
  但 App 仍停在「配对这台手机」——因为 `device_token` 是 `k1:<iv>:<cipher>`，Keystore 里的 AES key 已随卸载消失
- **根因**: `SecretStore.kt` 用 `AndroidKeyStore` 别名 `pj_secret_v1`，密钥材料在 TEE 里、**不随应用数据备份**；
  解密失败一律按"没有凭据"处理（这条设计是对的：凭据不该跟着备份走）
- **证据**: 第 99 轮：卸载重装后 prefs/库/device_id/110 行 sync_row 都在，App 仍停在配对页（device_token 为 Keystore 不可导出密钥加密）；run-as tar 备份/还原流程；本轮未附截图编号。
- **做法**: 动手前 `adb -s <dev> exec-out run-as <pkg> tar -cf - . > backup.tar`；要还原时
  `adb push backup.tar /data/local/tmp/` → `adb shell chmod 666` → `adb shell "run-as <pkg> tar -xf /data/local/tmp/pj.tar"`。
  注意 `adb shell ... < local.tar` 这种 stdin 重定向在 Windows 侧容易被 PowerShell 编码搞坏，走 `/data/local/tmp` 更稳；
  PowerShell 7 里 `Get-Content -Encoding Byte` 已失效（要 `-AsByteStream`）
- **方法论**: 「数据」和「凭据」要分开想 —— 数据能搬，凭据不能；测试计划里凡是 `uninstall` 都要先写一句
  "这会强制重新配对"，再决定值不值

## L-148 增量 pull 必须配一份「全量列表」：否则换 server / 恢复备份后，本地会留一条假冒的 active 档案

- **Seen**: 1×（2026-12-18 第 100 轮：5554 换到开发服务端后，清单页红条 `FOREIGN KEY constraint failed`，首页离谱地显示「15 周 2 天」）
- **状态**: ACTIVE
- **判据**: 同步只要用 `updated_at >= since` 增量拉，就**必须**另有一条「服务端现在到底有哪些行」的通道，
- **症状**: 本地 `pregnancy` 只有一行幽灵 `83dffc6d`（due 2027-06-08、`is_active=1`），服务端 4 行里没有它；
  它冒充"当前孕期" → 首页孕周全错 → 清单页拿它的 id 去 `ensure-defaults`，外键检查直接炸
- **根因**: 配对那一刻 `since` 取的是服务端当前时间 ⇒ 服务端**已存在**的行一条都不会下发；而本地幂等合并只做 upsert，
  从不删「服务端没有的」。于是旧档案永久留在本地
- **证据**: 第 100 轮：5554 切开发服务端后清单红条 FOREIGN KEY、首页显示「15 周 2 天」；本地幽灵档案 83dffc6d（due 2027-06-08、is_active=1）服务端 4 行无此 id；本轮未附截图编号。
- **做法**: 给这类"有全量接口的实体"加 `reconcileFullList(table, serverList)`：列出来的覆盖本地（有 pending op 的跳过）、
  列表里没有的删（有 pending 的留）、**列表为空时整个跳过**（否则一次失败的请求就把用户离线建的数据清空）；
  再给"容器 + 子项"的结构补一条「容器不在返回结果里 ⇒ 它的子项一律删」
- **方法论**: 增量同步的正确性 = 增量（省流量）+ 全量对账（保证收敛），缺一条都会留下**永远不会自愈**的脏数据

## L-149 路由的 catch 里 `res.json({message: e.message})` 等于把 SQLite 原话糊到用户脸上

- **Seen**: 1×（2026-12-18 第 100 轮：App 顶部红条逐字显示 `FOREIGN KEY constraint failed`，用户完全无从下手）
- **状态**: ACTIVE
- **判据**: 凡是把 `e.message` 直接当用户可见文案返回的接口，都算未完成的错误分支
- **症状**: 错误码 1001 + 英文 SQLite 报错；用户看到只知道"坏了"，不知道"回设置页重选档案就能好"
- **根因**: catch 图省事透传底层异常；且缺前置校验（档案不存在应在这里就判 1004，而不是让 SQLite 抛外键）
- **证据**: 第 100 轮：App 顶部红条逐字显示 FOREIGN KEY constraint failed（错误码 1001 + 英文 SQLite 报错）；本轮未附截图编号。
- **做法**: ①先做存在性校验并给**可执行**的中文文案（"…在 NAS 上不存在，请回设置页重新选择档案"）；
  ②catch 里只打日志，对外返回通用文案；③客户端再兜一层 `friendlyLoadError()`，把 `constraint` / `not found` 一类
  也翻成人话，并顺手触发一次同步对账
- **方法论**: 错误文案要写"用户下一步做什么"；底层异常是给日志看的，不是给用户看的

## L-150 同一屏里的字段要「同源」读一份快照：两个 remember 两次读，切数据源时会闪一帧不一致

- **Seen**: 1×（2026-12-18 第 101 轮：设置页孕期卡切档案时实拍到一帧「预产期已是新档案、当前孕周整块消失」，同时上一份档案的「孕期信息已更新」还挂着）
- **状态**: ACTIVE
- **判据**: 一屏里两个以上互相解释的字段（预产期 / 孕周、总量 / 明细、姓名 / 头像）如果分别
- **症状**: 切换后首帧显示新档案的预产期、孕周区整块空白（`repo.gestation()` 读的仍是旧 key 的缓存值），
  肉眼看像"数据丢了"，一两帧后才恢复
- **根因**: 预产期读 `active.data`（key 已变 ⇒ 立刻新值），孕周走 `remember(version) { repo.gestation() }`
  （version 还没变 ⇒ 旧值 / 空），两个来源的**失效时机不同**
- **证据**: 第 101 轮：设置页孕期卡切档案首帧「预产期已是新档案、孕周整块空白」，上一份档案的「孕期信息已更新」提示仍挂着；本轮未附截图编号。
- **做法**: 一次 `remember(active?.id, active?.serverUpdatedAt)` 里同时算出两个值；同时把「操作反馈」类状态
  跟随 key 变化清零（`if (!first) { error = null; savedText = null }`），别让上一份数据的提示跨档案存活
- **方法论**: UI 的原子性靠"一次读取"保证 —— 同一事实在同一个 composable 里只能有一个来源，多来源必然不同步

## L-151 判"两端不一致"之前，先确认两边读的是不是同一个量、算的是不是同一个时区

- **Seen**: 1×（2026-12-18 第 101 轮：设置页「25周5天」看着可疑，怀疑 App 算错孕周、也怀疑产后不该显示孕周）
- **状态**: ACTIVE
- **判据**: 出现"数字差一/口径不同"时，先读**服务端那句 SQL/那段计算**和**设备时钟**，再改代码
- **症状**: 手算 2026-06-20 → 2026-12-17 是 181 天 = 25周6天，App 显示 25周5天；另外「已分娩却显示孕周」看着像 bug
- **根因**: ①模拟器时区是 GMT，本地日期比北京少一天，App 用设备本地日期 ⇒ 数字对，是环境差一天；
  ②网页端 `GET /pregnancies/active/gestational-age` 本身只按 `last_period_date` 算、不判 `delivery_date`，
  所以网页端产后也照样显示孕周 ⇒ 两端一致，App 没偏
- **证据**: 第 101 轮：手算 2026-06-20→2026-12-17 为 181 天=25周6天，App 显示 25周5天；adb shell date 对比宿主时区；GET /pregnancies/active/gestational-age 只按 last_period_date 算；本轮未附截图编号。
- **做法**: `adb shell date` 对比宿主时间；服务端直接读路由实现而不是只看返回结果；确认"两端一致但不是理想行为"
  的情况，把它记成**待产品决策**，不要擅自单边改
- **方法论**: 差一/口径类问题的三连问 —— 同一时区吗？同一个量吗？同一份代码路径吗？三个都对不上就别改

## L-152 真源里「桌面档 CSS」和「@media 手机档 CSS」是两套数值：读样式必须先命中媒体查询段

- **Seen**: 1×（2026-12-18 第 102 轮：首页卡片比网页手机版"显胖"，标题偏大、卡内留白偏多）
- **状态**: ACTIVE
- **判据**: 任何"照着某页面 CSS 改手机端"的活儿，先 `Grep '@media'`，确认目标选择器在媒体查询里被重写过
- **症状**: App 首页 section 圆角 20 / 内边距 16 / 标题 17sp，网页手机版是 12 / 14 / 15.5sp；单看卡片觉得"挺精致"，
  整屏一比就明显不是同一张设计
- **根因**: `DashboardView.vue` 的 `.section` / `.section-header h3` / `.core-grid` / `.ci-week` 都写了两次 ——
  1173 行起是桌面档，1330 行 `@media (max-width: 768px)`、1634 行 `@media (max-width: 480px)` 再覆盖一遍。
  第一次对齐时只读了第一份出现，取到的是桌面值
- **证据**: 第 102 轮：首页 section 圆角 20/内边距 16/标题 17sp vs 网页手机档 12/14/15.5sp；DashboardView.vue 桌面档与两段 @media 覆盖值；本轮未附截图编号。
- **做法**: ①读真源时先列出该页所有 `@media` 断点与命中条件，按设备实际宽度（这里是 448dp，两档都命中）取最后生效那份；
  ②比对清单里把「桌面值 / 手机值」两列并排写出来，改完回看一遍；③同一位移量（radius / padding / 标题字号）如果
  来自组件的**默认参数**（`SectionCard` 20/16），改页面前先确认这个默认值是照哪一档定的
- **方法论**: "读真源"不等于"读第一处出现"。CSS 是层叠的，后面那层才是真值；把断点当成选择器的一部分来读

## L-153 媒体卡"图上字下"还是"左图右文"，是媒体查询里改 `flex-direction` 决定的；组件默认值只代表桌面档

- **Seen**: 1×（2026-12-18 第 103 轮：相册在手机上是「整宽大图 + 下方文字」，App 画成了「128dp 方图 + 右侧文字」）
- **状态**: ACTIVE
- **判据**: 凡是「列表项由缩略图 + 一堆文字组成」的卡片，先看真源手机档有没有改 `flex-direction`
- **症状**: 单看卡片觉得"信息都对、圆角和间距也还行"，但整屏一比就是两种感觉：网页手机版是一张张竖着的大图流，
  App 是一列扁扁的横向条目，一屏能塞下更多、字号也显得小
- **根因**: `.timeline-card` 桌面档是 `display:flex; gap:14px`（左 140px 图 + 右文字），
  `@media (max-width:768px)` 里被改成 `flex-direction: column`，同时 `.card-media { width: 100% }`、
  `.media-thumb { max-height: 150px; object-fit: cover }`。也就是说**同一个 DOM 靠媒体查询换了版式**，
  只对字号和内边距做微调永远追不上
- **证据**: 第 103 轮：相册网页手机版整宽大图+下方文字，App 画成 128dp 方图+右侧文字；.timeline-card 桌面 flex、@media 768px 改 column；照片比例极端时 Compose 与网页差异记 Not run；本轮未附截图编号。
- **做法**: ①比对清单加一行「版式（行 / 列）」，别只列字号间距；②`Column` 版式下高度语义也变了 —— 网页用
  `max-height:150px` 让超宽图自己裁，Compose 用固定 `height(150.dp) + ContentScale.Crop` 近似，
  照片比例极端时会与网页略有差异（本轮记为 Not run）；③时间轴线这类"跟着卡片高度走"的元素，
  Compose 要用 `Row(Modifier.height(IntrinsicSize.Min))` 才撑得满
- **同轮两个小坑**（都属"看起来能复用，其实换了个底色就失效"）：
  ①`Pj.c(0xFF333333)` 这种主题换算色，在**固定白底**上会翻车 —— 深色主题下它被换算成浅色，压在白色播放圆上
  几乎看不见；固定底色上的前景色要直接用固定 `Color`，不要过 `Pj.c()`；
  ②web 裸 `<input>` 高 33px，Compose 的 `OutlinedTextField` 天生 56dp（含 label 与最小触控高度），
  要 1:1 只能换 `BasicTextField` 自搭，并自己补聚焦描边与「清除」胶囊
- **另附一条真值细节**：`--radius-lg: 16px`，而 CSS 里 `.timeline-card` 的同一条声明在 fallback 位置写的是 12px（旧值）。
  从 `variables.css` 拿设计令牌比抄 `.xxx { border-radius: 12px }` 可靠

## L-154 增量同步的 `since` 落在配对那一刻：服务端**此前就有**的数据一条都进不来，界面看起来像「功能没做」

- **Seen**: 1×（2026-12-18 第 104 轮：网页端 26 篇日记，手机日记页只有 1 篇，且那篇还属于旧档案）
- **状态**: ACTIVE
- **判据**: 凡是「服务端已有数据、手机端却是空的 / 只有一两条」的页面，先怀疑游标而不是 UI
- **症状**: 页面版式、按钮、写操作全都对，一进列表就是空态或只有刚写的那条。用户看到的是「这功能没做」，
  实际上拉取的接口、鉴权、字段映射都是好的 —— 数据从来没被下发过
- **根因**: `GET /sync/pull?since=` 只给 `updated_at >= since` 的行，而客户端配对成功后第一次同步把 `since`
  写到**服务端当前时间**。于是「配对之前就存在」的所有行天然不满足条件；本地只会有配对之后新增/改动的行。
  这条与第 100 轮的幽灵档案（本地多出来的行清不掉）是同一枚硬币的两面：增量 pull 天生不做「全量对账」
- **证据**: 第 104 轮：网页端 26 篇日记、手机日记页仅 1 篇且属旧档案；列表接口正文截断版 PREVIEW_CHARS + content_truncated；本轮未附截图编号。
- **做法**:   ①先分清两件事 —— **多出来的**行用「全量列表 + `reconcileFullList`」清（第 100 轮 pregnancy 就是这么修的）；
  **缺掉的**行要自己补，pull 永远补不回来；
  ②补法优先用业务列表接口拿 id 列表（`GET /diaries?pregnancy_id=&page_size=`），再逐条拉详情；
  ③**列表接口的正文可能是截断版**（`PREVIEW_CHARS` + `content_truncated`），直接落库后用户一编辑保存，
  服务端全文就被片段覆盖 —— 这种情况必须走详情接口，且要在代码注释里写清"这个列表不能用来回写"；
  ④只补不删，跳过 `hasPending` 的行（本地有未提交改动的不能被服务器版本盖掉，口径与 pull 一致）；
  ⑤补完的 `server_updated_at` 用服务端那份时间，不要用本地 now，否则下一次增量 pull 会重复拉
- **代价与边界**: 一次补齐最多 5 页 / 500 行（`MAX_DIARY_BACKFILL_PAGES`），并发在同步流程里
  `runCatching` 包着，失败只记日志、下次同步再来 —— 不能因为补历史失败把整次同步判失败
- **顺带的同型缺陷**: 列表查询忘加档案过滤（`store.rows("diary_entry")` 用的是全表）。本地 `sync_row`
  是所有档案共用的，换档案后必然串数据。凡是「按档案展示」的列表，一律走 `scopedRows(table)`，
  不要直接 `rows(table)` —— 这个坑已经出现两次（第 96 轮 daily_record、第 104 轮 diary_entry）

## L-155 「按表打补丁」补不完：同一症状在多张表上同时存在时，先怀疑同步层的游标，别一张张加 backfill

- **Seen**: 1×（2026-12-18 第 105 轮：全表审计发现 daily_record 服务端 13 / 手机 4、checkup_report 13 / 2、
  prenatal_checkup 3 / 5、postpartum_record 1 / 0、reminder 2 / 0）—— 上一轮只补了日记
- **状态**: ACTIVE
- **判据**: 任何「某张表手机端就是没有历史数据」的现象，先跑一遍逐表行数对账，再动手
- **症状**: 逐表对比后才发现不是一张表的问题：多张 upsert 表整体缺行，且缺的都是「配对之前」的行；
  写入的新行一切正常，所以看起来像"某几个页面没做数据读取"
- **根因**: 本地 `meta.since = 2026-12-17 22:38:37`，服务端**所有**业务行 `updated_at` 最大只到
  `2026-12-17 21:52` —— 游标比整库都新，`updated_at >= since` 每轮都"成功地"返回空。游标怎么跑前面去的：
  换服务器重配对时若两台机器 `epoch` 相同（同一份数据目录克隆就是同一个），`pullAll` 里
  `epoch != storedEpoch` 的清库分支不触发，旧游标带着用；恢复备份没抬 epoch、旧时间戳导入也同效
- **证据**: 第 105 轮：逐表审计 daily_record 服务端 13/手机 4、checkup_report 13/2、prenatal_checkup 3/5、postpartum_record 1/0、reminder 2/0；本地 meta.since 2026-12-17 22:38:37 比服务端最大 updated_at 21:52 还新；本轮未附截图编号。
- **做法**:   ①`sync_row` 存的是"镜像"，服务端才是账本 —— 出现"少数据"时，**先用两条 SQL 对表**（服务端 count vs 本地
  count，按表），再决定改哪里。不看这张表，讨论 UI 都是猜；
  ②修根因而不是补表：加一次性全量重拉标记（`meta.full_pull_v1`），标记缺失时把 `since` 置 null 走一遍
  `1970-01-01`，**pull 正常返回后**才落标记（中途 5xx / 断网留空，下次重来）；
  ③配对成功时清本地镜像与游标（`sync_row` + `since`/`epoch`/`full_pull_v1`），**不清 outbox** ——
  用户没上传的改动要留着，服务端没有就新建、有就按 `base_updated_at` 判冲突；
  ④补完就删掉上一轮的按表补丁（`backfillDiaries` 等）与其专用 API：留着会让人以为"日记有一条特殊通路"，
  而下次同样的症状又出现在另一张表上
- **代价与边界**: 全量 pull 只在升级后第一轮跑一次，代价是一次较大响应（本轮全库一页就完了）；
  `pullAll` 有 60 轮 guard，真到打满且提前返回时标记会误落 —— 数据量再大要改成"翻到底才落标记"
- **顺带的边界**: `sync-tables.js` 里 mode=append 的 5 张表（contraction / fetal_movement / dose_checkin
  及其 session）**按设计不进 pull**，它们本地为 0 是正常的，别当成缺口一起"修"；
  孤儿行（服务端已删档案的本地残留）与缺口是两件事，前者要按档案对账清，`scopedRows` 只能挡住显示

## L-156 同一个 `.vue` 里可能藏着两套格式（`MM/DD` 与 `MM-DD`）：别按"页面"统一，要按"元素"取真值

- **Seen**: 1×（2026-12-18 第 106 轮：统计页图表横轴是 `12/07`，同一页的表格与卡头是 `12-07`）
- **状态**: ACTIVE
- **判据**: 任何"日期 / 时间 / 金额 / 百分比"的展示格式，逐个元素去真源确认真实调用，不要按页面归纳
- **症状**: 页面整体看着都对，但细看横轴与表格的日期分隔符不一样；按"这个页面用 `MM-dd`"统一改一遍，
  必然有一半是错的
- **根因**: 同一页面里多个格式化函数并存 —— `StatsPanel.vue` 的 `chartDates` 用 `format('MM/DD')`、
  `periodLabel` 用 `MM/DD`，而 `tableData` 的时间列用 `format('MM-DD')`。真源不会告诉你"页面用什么格式"，
  只会告诉你"这一行用什么格式"
- **证据**: 第 106 轮：统计页横轴 12/07、表格与卡头 12-07；StatsPanel.vue chartDates/periodLabel 用 MM/DD、tableData 用 MM-DD；本轮未附截图编号。
- **做法**: ①在 Kotlin 侧**照着真源拆成两个函数**（`chartDate()` / `shortDate()`），调用点逐个对齐，
  不要留一个"通用"格式化再靠参数硬凑；②比对时把"格式"当成和字号、颜色同级的差异项列进清单，
  不然它会被"整体看着像"吃掉
- **顺带的同型坑**: `views/XxxView.vue` 常常只是外壳（几十行，只有 `max-width` 和 padding），
  真实现在 `views/XxxView/XxxPanel.vue` / 子组件里，`@media` 断点也在子组件文件末尾。
  先 `ls views/XxxView/` 再读，别拿外壳当全部真值（第 106 轮统计页：外壳 38 行，实现 1067 + 768 + 89 行）

## L-157 Compose 的 `Text` 不写 `lineHeight` 会继承 24sp；`fillMaxHeight()` 在 `LazyColumn` 里等于没有高度

- **Seen**: 2×（2026-12-18 第 107 轮清单页：条目行 40dp vs 网页 32px、筛选按钮 48dp vs 36px、
  `必备` 徽章 26dp 把整行顶高、分类框 48dp vs 36px；卡片左 4dp 绿条编译通过但运行时根本没画出来）
- **状态**: ACTIVE
- **判据**: 任何「比网页松一档」的列表页，先量行距；任何挂在卡片边缘的装饰条，
- **症状**: 版式参数（padding / fontSize / gap）全按 CSS 逐条抄了，截图并排还是显得"松"；
  一个 13dp 的条目行实际占 40dp，四档按钮占 48dp，但 padding 加起来明明只有 14dp / 16dp
- **根因**: ①`Text` 未指定 `lineHeight` 时**继承 `LocalTextStyle`（`MaterialTheme.typography.bodyLarge`，
  lineHeight = 24sp）**，不是"跟着 fontSize 自动 1.2 倍"。所以 13sp 的字实际占 24sp 行高；
  徽章里的 10sp 字也一样，一个 10sp 徽章 26dp 高，反过来成为整行的最大高度；
  ②`Modifier.fillMaxHeight()` 需要有界约束。卡片在 `LazyColumn` 里高度由内容决定、maxHeight 无界，
  子 `Box.fillMaxHeight()` 拿到的是 0 或自身最小高度 —— 编译能过、运行画不出，也不报错
- **证据**: 第 107 轮清单页：条目行 40dp vs 网页 32px、筛选按钮 48dp vs 36px、必备徽章 26dp 顶高整行、分类框 48dp vs 36px；卡片左 4dp 绿条编译通过但运行未画出；本轮未附截图编号。
- **做法**:   ①凡是按 CSS 抄字号的 `Text`，**同时抄行高**（网页 `line-height: normal` ≈ 1.2–1.4 倍）：
  `13sp→17sp`、`12sp→16sp`、`14sp→19sp`、`10sp→13sp`、大数字按网页 `line-height: 1` 给等值；
  条目行落回 `7+7+19 ≈ 33dp`，与网页 32px 对上；
  ②量证用 `uiautomator dump` 取相邻两行的 bounds 差值，不要靠肉眼；
  ③`Text` 上直接加 `padding` 得不到目标高度（字体上下边距会算进去）：固定高度的输入 / 选择框用
  `Box(Modifier.height(36.dp), contentAlignment = CenterStart)` 包一层，视觉与网页一致；
  ④卡片边缘的条 / 边框线：`Modifier.drawBehind { drawRect(color, Offset.Zero, Size(4.dp.toPx(), size.height)) }`，
  颜色在组合期先算好（`val barColor = if (expanded) ... else ...`），不要放进 draw lambda 里读 state
- **代价与边界**: 补 `lineHeight` 是全工程通用手法（第 102 / 103 / 104 / 106 轮的页面同样受益），
  但**只改本页**，别顺手全工程扫一遍 —— 一次改一整页才好回归
- **顺带的教训（操作层）**: `input tap x y` 落在"整宽长按钮"（这里是「刷新默认清单」）上会**直接触发真写操作**，
  这不是 UI bug 而是误触。改 UI 前先用 `uiautomator dump` 打印 bounds，确认落点在目标控件内再点；
  本轮误触后果：服务端 `POST /checklists/:id/init-default` 把 89 条全部重播种（勾选归零、id 全换）。
  dev 库上的破坏性接口，点之前先想一遍"点错了会怎样"

## L-158 真源码里「写死的单元格个数」和「看起来像表格的表格」

- **Seen**: 1×（2026-12-18 第 108 轮饮食页：`.ft-row{display:grid;gap:8px}` 压根没写 `grid-template-columns`；
  催奶 5 分类是 `n-radio-group` 连体分段且 `n-radio-group` 默认 `inline-flex` 不撑满；
  `n-tabs type="line"` 只有传 `justifyContent` 才均分，默认是按文字宽 + 36px 间隔）
- **状态**: ACTIVE
- **判据**: 凡是照 `<div class="xxx-row">` 猜"表格 / 卡片 / 均分"之前，
- **症状**: 4 等分 tab + 72% 宽下划线、"表格"画成 2 列、催奶 chip 均分满行、折叠区画成圆角卡 ——
  单看每个元素都和网页"神似"，并排就全不对，且每一处都能找到自己臆造的理由
- **根因**: ①`display:grid` **不写 `grid-template-columns` 就是单列**，每个子元素独占一行（这是真值，
  哪怕它长得像表格）；②naive-ui 的 `n-tabs` 默认 `display:block`，tab 条是 inline 排布 + CSS 变量给间距，
  只有显式传 `justifyContent` 才变 flex 均分；③`n-radio-group` 默认 `inline-flex`，宽度跟内容走；
  ④`:deep(.n-collapse-item__header)` 这类覆写**会连带命中嵌套的 collapse**，所以"嵌套子项也是无卡片"
- **证据**: 第 108 轮饮食页：.ft-row grid 未写 grid-template-columns；n-radio-group 默认 inline-flex；n-tabs type=line 需传 justifyContent 才均分；本轮未附截图编号。
- **做法**:   ①先量网页端尺寸常量：`es/<comp>/styles/_common.mjs` 里 `tabFontSize/tabGapMediumLine/tabPaddingMediumLine`
  这类变量就是真值（14px / 36px / `10px 0`），比自己从截图估像素准；
  ②`Modifier.width(IntrinsicSize.Max)` 让"按文字宽"成立，指示条再 `fillMaxWidth()` 跟着文字；
  在 `Row` 里对无 `weight` 的子项用 `fillMaxWidth()` 会直接吃满整行（本轮第一版就是这样把后三个 tab 挤出屏幕）；
  ③"固定白底 + 深色字"的组合，字色写死 `Color(0x…)`，**不要**走 `Pj.c()` —— 深色折算会把它提亮成浅色，
  变成白底白字（本轮阶段横幅的 5 个药丸）
- **代价与边界**: 照真值改可能"更丑"（竖排表格、紧贴左边缘的 tab），但两端并排才一致；
  如果确实想改设计，改网页端，不要在 App 单边优化

## L-159 跨档案共用一张本地表时，「读全表」会把别的档案的数据画出来，而写操作带的是当前档案 —— 打卡静默失败的根因（第 109 轮）

- **Seen**: 1×（2026-12-18 第 109 轮：用药方案页 0/3 打卡不动，服务端三次 POST /dose-checkins 均 200 但表内无新行）
- **状态**: OPEN
- **判据**: ①本地表混多档案行时，读路径必须过 scopedRows()（判据：网页端该列表接口是否带 ?pregnancy_id=）；②打卡没反应先看服务端表行数，别只看 HTTP 200——这套 API 用 {code,message} 表达业务失败、HTTP 永远 200，「200 但没有新行」= 业务失败被吞；③input tap 坐标是物理像素，缩放截图要按比例换算。
- **症状**: 用药方案页 3 条方案、0/3 怎么点勾选框都不动。服务端日志里 `POST /dose-checkins` 三次都是 200，
  `dose_checkin` 表却一行没进；界面勾一下又弹回去，没有任何报错。
- **根因**: 本地 sync_row 是 (table_name,row_id,payload) 单一镜像表，一次 pull 把服务端所有档案的行都下下来；dose_plan 三条分属三个档案，页面 store.rows("dose_plan") 全画出，打卡却按当前档案发 pregnancy_id。服务端 SELECT id WHERE id=? AND pregnancy_id=? 查不到 → fail「方案不存在」（HTTP 200、code 1001），客户端当没成功吞掉、状态回滚。
- **证据**: 第 109 轮：用药方案页 3 条方案 0/3；服务端日志 POST /dose-checkins 三次均 200、dose_checkin 表一行未进；本轮未附截图编号。
- **代价与边界**: 加了档案过滤后，属于别的档案的数据在这个档案里就"看不见"了 —— 这是对的（网页端也一样），
  但会暴露"幽灵档案里的 11 行没人清"这个老问题（见 README `## Not run`）。

## L-160 自绘滑杆别「按下即改值」：长表单里用户从滑轨起手往下滚，分数会被顺手改掉（第 110 轮）

- **Seen**: 1×（2026-12-18 第 110 轮：自绘滑杆滚动误改分数，0/10 变 5/10）
- **状态**: OPEN
- **判据**: ①自绘控件要区分轻点与拖动，两种情况都判方向：横向位移 > touchSlop 且大于纵向才进拖动，任一向超过 touchSlop 就不再算轻点（moved 标记），抬手也不改值；②未进入拖动的阶段不要 consume()，否则列表滚不动；③验收看「滚动后数值是否不变」，不能只看点哪跳哪。
- **症状**: 月子页「伤口疼痛」换成自绘滑杆（`PpRange`，Canvas + pointerInput）后，实拍里出现「没碰滑杆、分数自己变了」：
  一次从 (670,1985) 向上滚 685px 的操作之后，`0 / 10` 变成 `5 / 10`，而这次滚动的目的是看下面的字段。
- **根因**: 第一版手势 awaitFirstDown 即按按下点 x 改值、后续 MOVE 都改值并 consume()；adb swipe/真手指滚动 DOWN 正好落在滑轨 21dp 高度里时先被判成点滑杆。第二版抬手才取值，仍把竖向滑动最后一个 MOVE 的 x 当点击位置重算一次。
- **证据**: 第 110 轮：r110-09 截图里滑杆外观完全正确、功能却是坏的；一次 (670,1985) 向上滚 685px 后 0/10 变 5/10。
- **代价与边界**: 拖动滑杆时会有一小段「先跟着列表走了一点」再接管，手指略斜的拖动可能需要多划 8dp 才生效；
  换来的是长表单里滚动绝不误改数据。若以后要更"跟手"，可以只在拇指附近（±24dp）才进入拖动，其余位置只认轻点。

## L-161 「写完再读回来填表单」会读到 null：保存成功后别用一次读的结果覆盖用户刚填的内容（第 110 轮）

- **Seen**: 1×（2026-12-18 第 110 轮：保存成功后整表单被清空）
- **状态**: OPEN
- **判据**: ①写完后的回读刷新必须空值安全：读不到就保留当前 UI（if (r != null || 首次加载) form = ...），绝不把 null 当用户删了数据；②判保存成功看服务端那一行，不看表单是否被回填；③这类 bug 只有真跑抓得到。
- **症状**: 月子页点「保存今天的记录」，提示「已保存」，服务端也有了这一行，**但整张表单被清空**（恶露、疼痛、
  体温、备注全回到空态），用户第一反应是"没存上"。
- **根因**: saveRecord() 保存后 reload++，LaunchedEffect(selectedDate, reload) 重新 postpartumRecord(date) 并喂给 PPForm.from(...)；这次回读正好与同步引擎（push 后立即 pull/覆盖同一行）撞上，读回 null，PPForm.from(null) 即空表单——瞬时读失败被当成「这天空了」。
- **证据**: 第 110 轮：第一张 r110-12 只看得出空表单、看不出存过；服务端已有这一行。
- **代价与边界**: 保留用户输入意味着 sync 之后更权威的版本不会自动刷进表单（要切日期或重进页面）；
  这比"清空"安全得多 —— 用户正在编辑的表单本来就不该被后台同步改掉。

## L-162 「网页端真渲染」比读 CSS 可靠：用 vite + 无头 Edge + CDP 量 computed 几何（第 111 轮）

- **Seen**: 1×（2026-12-18 第 111 轮：靠读 .vue CSS 抄数值，孕周详情页至少错三处）
- **状态**: OPEN
- **判据**: ①前端是 hash 路由，/weekly-detail 会回首页，必须 #/weekly-detail；navigate 到只有 hash 不同的 URL 不重渲染，要补一次 Page.reload；②CSS border 计入 auto 高度、Compose border 画在边界上不占位，padding 要补偿边框；③flex:1;min-width:X 折行按 (可用宽+gap)/(min+gap) 算每行张数，末行 weight(1f) 均分；④页面没写 letter-spacing 就是 normal，M3 bodyLarge/bodyMedium 自带 0.5/0.25sp，页面级 LocalTextStyle.copy(letterSpacing=0.sp)。
- **症状**: 前 110 轮一直靠读 `.vue` 里的 CSS 抄数值，偶尔会算错，而且错得没有声音 —— 第 111 轮孕周详情页
  光看 CSS 至少会错三处：① 手机档全局 `button,a,.n-button{min-height:40px}` 会把 34px 高的圆箭头按钮顶成
  **34×40 椭圆**（`border-radius:50%` 在非正方形上就是椭圆）；② `.wd-stats{flex-wrap}` + `.wd-stat{min-width:140px}`
  的折行**取决于实际宽度**（390 两张、448 三张）；③ 页面横向 padding 来自父级 `.main-content`，只看本页 CSS 会漏。
- **根因**: 静态读 CSS 拿不到媒体查询覆盖、实际折行与父级继承的真值：手机档全局 button/a/.n-button{min-height:40px} 把 34px 圆箭头顶成椭圆；.wd-stats flex-wrap + .wd-stat min-width:140px 的折行取决于实际宽度；页面横向 padding 来自父级 .main-content，只看本页 CSS 会漏。
- **证据**: 第 111 轮：vite + 无头 Edge + CDP 取 getBoundingClientRect/getComputedStyle；66 / 95.19 / 65.59 三个卡高对齐值；本轮未附截图编号。
- **做法**: `npm run dev`（vite）→ 无头 Edge（`--headless=new --remote-debugging-port=9222`）→ 自写 CDP 脚本
  （Node 22 自带 `WebSocket`）：`Emulation.setDeviceMetricsOverride({width,height,deviceScaleFactor:2,mobile:true})`
  → `Page.navigate` → **`Page.reload`** → `Runtime.evaluate` 取每个选择器的 `getBoundingClientRect()` +
  `getComputedStyle()` → `Page.captureScreenshot`。
- **代价与边界**: 需要能跑 `npm run dev` 的前端环境与一个 Chromium（Edge 即可）；后端不必起（静态内容照常渲染，
  只是接口 404）。量完最好把「真值」写进代码注释（本轮写进了 `WeeklyDetail.kt` 各组件的 KDoc），下次改不用再量。

## L-163 主题里 `background` 与 `surface` 同色 = 所有白卡隐形（第 111 轮）

- **Seen**: 1×（2026-12-18 第 111 轮：卡片内与卡片外同色，白卡隐形）
- **状态**: OPEN
- **判据**: 对齐一套 web 设计令牌时，先核 --bg-* 这一组是否被合并；背景/卡片/浮层三色一旦压成一个，所有页面安静失去层次（边框还在，看截图挺正常）；验收用像素探针取卡内/卡外两个点。
- **症状**: 孕周详情页逐像素探针量到「卡片内」与「卡片外」都是 `255,251,248` —— 卡片只有 1px 边框，没有白色底面。
- **根因**: Theme.kt 亮色 background=#FFFBF8、surface=#FFFBF8（同一值），网页端是 --bg-color:#fdfaf7（页面底）与 --bg-card:#ffffff（卡片、底栏）两个色；全工程卡片都在用 surface。
- **证据**: 第 111 轮：逐像素探针量到卡片内与卡片外都是 255,251,248，卡片只有 1px 边框、无白色底面。

## L-164 「折叠面板」别默认当成卡片（第 112 轮）

- **Seen**: 1×（2026-12-18 第 112 轮：运动指南 10 个折叠段被画成卡片列表）
- **状态**: OPEN
- **判据**: ①先确认组件库默认 variant（collapse/card/tag 的 bordered/round/size 等会被全局 !important 覆盖的开关），别按通用印象画；②n-tag round 会被 global.css .n-tag{border-radius:var(--radius-sm)!important} 压掉，量 computed style 才知道最终 8 而非胶囊；③折叠箭头位置最易被忽略：naive-ui 放在标题前面，Compose 要么自绘 Canvas 箭头+旋转，要么 Modifier 顺序写对（箭头→Spacer(4)→标题），否则整段标题 x 偏 22。
- **症状**: 运动指南页 10 个折叠段，App 画成「白底 + 12 圆角 + 相互间距 12」的卡片列表，看着挺"现代"；网页端真渲染量出来是
  `.n-collapse` **透明**、每条只有 `margin-top:16px` + `border-top:1px solid #f1ebf2`（首条没有线），
  header `padding:14px 4px`、15/24·700，**箭头在标题左侧**（18×18，展开转 90°），标题起点 x=26。
- **根因**: naive-ui n-collapse 默认没有卡片外观（要 display:card 才包一层 .n-card）；凭「折叠面板一般长什么样」写 Compose，多出圆角/边框/间距并把箭头挪到右边，三处结构性差异一次全错。
- **证据**: 第 112 轮：网页真渲染量得 .n-collapse 透明、每条 margin-top:16px + border-top:1px solid #f1ebf2（首条无线），header padding:14px 4px、15/24·700，箭头在标题左侧 18×18、标题起点 x=26；本轮未附截图编号。
- **配套事实**: 这一页在网页端也是 `MainLayout` 子路由（无页头、左右 padding 0、底栏常驻），且 `/exercise-guide`
  挂在首页 `navItems` 的 `extraPaths` 上 ⇒ 进去后**首页 tab 保持高亮**。App 的二级页一旦去掉顶栏，就必须同时
  把底栏放出来（`mainVisible`）并把 tab 选中态映射回首页（`activeTab`），否则用户在安卓上既无可见出口、也看不出自己在哪。

## L-165 `n-radio-group` 是连体分段，不是胶囊 chips（第 113 轮）

- **Seen**: 1×（2026-12-18 第 113 轮：设置主题被画成三个 FilterChip）
- **状态**: OPEN
- **判据**: 先看真渲染的盒子数量——chips 是 N 个独立盒子、分段是 1 个外框 + N 段，这一眼比读 CSS 快；别拿 Material FilterChip 顶替分段，两者圆角/描边/选中反馈全不一样。
- **症状**: 设置页「主题」在 App 里是三个圆角 `FilterChip`，网页端却是**一整条连着的分段控件**（首尾 10 圆角、
  段与段之间只有 1px 浅线）。
- **根因**: 一看到「几个选项里选一个」就条件反射用 chips；naive-ui 里 radio-group 与 radio-button 的视觉差得很远，同一份代码换个组件就是另一套外观。
- **证据**: 第 113 轮：n-radio-group + n-radio-button 渲染成 .n-radio-group（高 34、radius 10、1px 外框），每段 padding:0 14px、14/34、未选 #5C5275、选中项文字换主色且自身描边换主色（非填充）；本轮未附截图编号。
- **真值**: `n-radio-group` + `n-radio-button` 渲染成 `.n-radio-group`（高 34、radius 10、1px 外框）+ 每段
  `padding:0 14px`、14/34、未选 `#5C5275`、选中项**文字换主色且自身描边换主色**（不是填充）。

## L-166 「看着该有间距」的地方先量再说（第 113 轮）

- **Seen**: 1×（2026-12-18 第 113 轮：设置标题与首卡间距凭直觉留 12dp）
- **状态**: OPEN
- **判据**: 标题与首元素、卡片之间的间距、margin 塌陷都属必须量的一类；凭直觉只会得到「看起来还行」。
- **症状**: 设置页标题「设置」与第一张卡在网页端**紧贴着**（`h2` margin 0、第一张 `.section` 直接跟）。
  App 之前按"标题下面总得空一点"的直觉留了 12dp。
- **根因**: 这类排版常理最容易跳过取证：不报错、不崩，只是让整页 40dp 内高度全歪。
- **证据**: 第 113 轮：网页端 h2 margin 0、第一张 .section 直接跟（紧贴）；本轮未附截图编号。

## L-167 深色验证别用 `cmd uimode night`（第 113 轮）

- **Seen**: 1×（2026-12-18 第 113 轮：cmd uimode night 后截图仍浅色）
- **状态**: OPEN
- **判据**: 验深色走 App 内「深色」段；cmd uimode 只用于验「跟随系统」是否真跟着变。反过来验跟随系统时不能手动切 App 内选项。
- **症状**: 设了 `cmd uimode night yes` 后截图，App 还是浅色。
- **根因**: 本 App 主题是用户自存的 prefs.themeMode（浅色/深色/跟随系统），默认浅色；系统夜间只影响「跟随系统」那一档。
- **证据**: 第 113 轮：App 内深色段点击坐标 (360,567) 设备 px；本轮未附截图编号。

## L-168 「密度可疑」先排除结构性差异，再谈行高（第 113 轮）

- **Seen**: 1×（2026-12-18 第 113 轮：误判记录页为结构性差异挂了一轮）
- **状态**: OPEN
- **判据**: ①判定结构不同前必须把页面滚到底或直接读 getBoundingClientRect 全量节点，不能凭首屏；②行高差一点先看是否每行都差（乘行数就是屏数差）；③沿一列扫分隔线色、算相邻间距 ÷ dpr 的量法比肉眼靠谱。
- **症状**: 上一轮看到 App 记录页是"9 个指标行 + ＋"，网页端截图里也是若干行，就判定"网页是当日条目列表、
  App 是类型列表"，写成结构性差异挂了一轮。
- **根因**: 只看首屏截图 + 数可见行数，把滚出去的 18 行当成不存在；CSS 手机档覆盖值写在 @media 之外的组件样式（global.css 影子规则）里，读源码也容易漏。
- **证据**: 第 113 轮：r113_seps.py 沿一列扫分隔线色、算相邻间距 ÷ dpr，一次把 65→59 钉死；网页手机档 .list-section 即 27 类 category-row 滚动列表（RecordList.vue）；本轮未附截图编号。
- **真值**: 网页手机档的 `.list-section` 就是 **27 类 `category-row`** 的滚动列表（`RecordList.vue`），结构本来就是
  一样的；真正的差是**行密度**：`.category-row` 手机档 `padding:12px 16px`、盒高 58、行距 59，App 照桌面档
  写成 14px + 36 图标 + 20px 图标字号，每行高 6dp，27 行累计 170dp（滚到底差一整屏）。

## L-169 `border-radius` 类名不代表真圆角 —— `global.css` 会把 `n-button--round` 压回 8（第 114 轮）

- **Seen**: 1×（2026-12-18 第 114 轮：写日记按钮按胶囊 radius 50 画）
- **状态**: OPEN
- **判据**: ①凡网页端组件名暗示的形状/尺寸（round/small/large）都不能直接当值，必须 getComputedStyle 看最终值；②一条全局 button/input 规则会静默改掉全站控件高度，同页多个控件尺寸对不上先怀疑它。
- **症状**: 日记页「写日记」按钮，网页模板写的是 `<n-button round>`，App 就按胶囊（radius 50）画；真渲染量出来是
  **radius 8 / 高 40**。
- **根因**: global.css 全局 .n-button { border-radius:8px; min-height:40px }，选择器权重与组件自带 .n-button--round 相同但后加载，把 round 覆盖掉；同理 .mood-chip{height:28px} 被 button{min-height:40px} 抬成 40。
- **证据**: 第 114 轮：真渲染量得按钮 radius 8 / 高 40（非胶囊）；本轮未附截图编号。

## L-170 空态卡矮 44dp 不是 padding 写错，是 emoji 行盒高度（第 114 轮）

- **Seen**: 1×（2026-12-18 第 114 轮：空态卡 App 356dp、网页 400dp）
- **状态**: OPEN
- **判据**: 用 emoji/单字符当图标时，网页量的是行盒、Compose 量的是字体度量，两者能差 40dp 以上；比总高度对不上时先把每个子元素行盒拆出来算，别反复改 padding。
- **症状**: 日记空态卡 App 356dp、网页 400dp，padding（80/20）、间距（16/8/24）、按钮（40）都量过且一致。
- **根因**: 网页 .empty-icon{font-size:64px; line-height:102.4px}，emoji 在 102.4 行盒里只占中间一段；Compose Text("📖",fontSize=64.sp) 行盒按字体度量只有 ~59dp，整卡因此矮 44dp。
- **证据**: 第 114 轮：Box(Modifier.height(102.dp), Center){ Text(icon, fontSize=64.sp, lineHeight=102.sp) }，改后实测白卡 1202px/3=400.7dp，与网页 400 对齐；本轮未附截图编号。
- **做法**: `Box(Modifier.height(102.dp), contentAlignment = Center) { Text(icon, fontSize=64.sp, lineHeight=102.sp) }`，
  改后实测白卡 1202px / 3 = 400.7dp，与网页 400 对齐。

## L-171 主题 primary 从没对过 `variables.css`，同一屏会出现两种品牌粉（第 114 轮）

- **Seen**: 1×（2026-12-18 第 114 轮：同屏出现两种品牌粉）
- **状态**: OPEN
- **判据**: 主题令牌也是硬编码色的一种，必须和 CSS 变量逐值核一遍；一旦页面同时存在 MaterialTheme.primary 与 Pj.c(...) 两种取色方式，色值不一致就会在同一屏暴露。判据：同一语义（品牌主色）在截图里出现两种色相，就是令牌没对齐。
- **症状**: 日记页「写日记」按钮（`MaterialTheme.colorScheme.primary`）是珊瑚粉 `#E06A78`，紧邻的
  「写第一篇日记」（`Pj.c(0xFFC44680)`）是玫红；隔一屏的统计胶囊渐变也是玫红。用户看到的是"同一个品牌两个色"。
- **根因**: Theme.kt LightColors.primary 是早期手填的 #E06A78，从没和 frontend/src/styles/variables.css 的 --primary-color:#c44680 对过；页面里大量硬编码走 Pj.c(0xC44680)，两套色源并存。
- **证据**: 第 114 轮：日记页「写日记」按钮（MaterialTheme.colorScheme.primary）珊瑚粉 #E06A78，紧邻「写第一篇日记」（Pj.c(0xFFC44680)）玫红；亮色 primary 改 #C44680（白字 4.9:1），深色仍 #C9567E（白字 5.4:1）；本轮未附截图编号。
- **做法**: 亮色 primary 改 `#C44680`（白字 4.9:1）；深色仍 `#C9567E`（白字 5.4:1，网页深色 `#f0a6c8` 配白字只有 2.2:1，
  不能照抄）。改完全站强调色统一，复查首页 / 设置 / 记录无回归。

## L-172 `var(--x, #fallback)` 里的 fallback 不是真值（第 115 轮）

- **Seen**: 1×（2026-12-18 第 115 轮：DietColors 六色全冷灰）
- **状态**: OPEN
- **判据**: 读真源遇到 var(--x, #yyy) 时，#yyy 不能当值用，要去找 --x 的定义；同理注意 font-size 被 @media 覆盖但 line-height 保留桌面绝对值、父级 color:#fff 被全局 h3{color:var(--text-color)} 压掉。
- **症状**: `DietGuide.kt` 的 `DietColors` 六个颜色全是冷灰（`#1e293b` / `#64748b` / `#94a3b8` / `#e2e8f0`），
  App 饮食页整体偏冷，而网页是暖米色系；第 108 轮「按 CSS 逐条核过」却没发现。
- **根因**: 抄的是 Vue 里 color: var(--text-color, #1e293b) 的兜底值；兜底值只在令牌未定义时生效，真值在 styles/variables.css。Tailwind slate 只是「万一 CSS 变量没加载」的保险。
- **证据**: 第 115 轮：DietColors 六冷灰 #1e293b/#64748b/#94a3b8/#e2e8f0；真值 --text-color #1F1730、--text-secondary #5C5275、--text-hint #6B6480、--border-color #EFE7EF；CDP 跑 computed style 拿最终值再回 variables.css 对名；本轮未附截图编号。
- **做法**: 用 CDP 跑 computed style 拿最终值，再回 `variables.css` 对名字确认；六个色一次换完。

## L-173 折叠面板的箭头在左、标题字重是 400，不是 700（第 115 轮）

- **Seen**: 1×（2026-12-18 第 115 轮：折叠箭头在右、标题字重 400 被画成加粗）
- **状态**: OPEN
- **判据**: 组件库默认排版（箭头位置、字重、header 高度=padding+24 行盒）比「看起来应该怎样」可信；有 .n-collapse/.n-tabs/.n-button 这类组件先去量 __header、__header-main、n-tabs-bar 内部类，别按语义猜；<n-button round> 也会被全局 .n-button{border-radius:8px} 压回 8。
- **症状**: App 折叠头是「标题加粗 + 右侧 `›`」，网页是「左侧 `›` + 常规字重标题」。
- **根因**: naive-ui .n-collapse-item__header 里箭头节点排在文本之前（没有 .n-collapse-item__arrow 时视觉在 x4~16），__header-main 继承常规字重；照「标题＝加粗」的直觉画了。
- **证据**: 第 115 轮：箭头改左侧固定 Box(width 12)+rotate(0/90)，标题 15/24 且 FontWeight.Normal、行高 48；本轮未附截图编号。
- **做法**: 箭头改成左侧固定 `Box(width 12)` + `rotate(0/90)`，标题 15/24 且 `FontWeight.Normal`，行高 48。

## L-174 `flex + align-items:center` 会让块级提示卡只剩内容宽（第 115 轮）

- **Seen**: 1×（2026-12-18 第 115 轮：提示卡被画成通栏白条）
- **状态**: OPEN
- **判据**: 量到「这块比父容器窄」时先看父级是不是 flex 容器 + align-items:center，不要以为是自己少写 fillMaxWidth；Compose 默认值恰好相反（Box/Text 会 wrap，但 fillMaxWidth 一写就通栏），照搬前先确认父级布局语义。
- **症状**: 网页「今天还没记录三餐」的提示卡只有 188 宽、居中，App 里是一条撑满的白条。
- **根因**: 父级 .spin-section 是 display:flex; flex-direction:column; align-items:center，子元素 width:auto 时按内容收缩；App 用 fillMaxWidth() 就变通栏。
- **证据**: 第 115 轮：网页「今天还没记录三餐」提示卡只有 188 宽、居中；改 wrapContentWidth()+padding(24)；本轮未附截图编号。
- **做法**: `wrapContentWidth()` + `padding(24)`，宽度交给内容。

## L-175 两套「阶段词表」混用，筛选恒为空还会静默退化成全量（第 116 轮）

- **Seen**: 1×（2026-12-18 第 116 轮：产后档案下照常出餐，菜与月子/哺乳无关）
- **状态**: OPEN
- **判据**: 同一概念在两处各有一套枚举时，字符串相等不可能编译期发现，只能靠回读真实数据验证；凡「筛选+空结果有兜底」的路径，要专门造一个能命中 0 条的场景看兜底有没有悄悄接管；可迁移检查：拿到服务端全量数据后，count(按 App 传入的 key 过滤) 是否为 0。
- **症状**: 饮食页「推荐今日三餐」在产后档案下照常出餐，看不出异常；但出的菜跟「月子/哺乳期」没有关系。
- **根因**: pickNow() 用 stageKeyOfWeek(week) 取阶段键，返回 preconception/early/mid/late/postpartum；服务端 /diet/recipes 的 suitable_stage 用 preparing/early/mid/late/nursing。产后阶段两边词不一样 ⇒ pool 恒 0 条；pickMeals 对空池扩相邻阶段→再不行用全量，错误被兜底吞掉，界面永远有菜，只有回读数据才看得出。
- **证据**: 第 116 轮：真设备凭据拉 110 条食谱，含 nursing 95 条、含 postpartum 0 条；新增 dietStageOfWeek(weeks)（<=0 preparing/<=13 early/<=27 mid/<=42 late/else nursing），与网页 DietView.vue:591 同口径；本轮未附截图编号。
- **做法**: 新增 `dietStageOfWeek(weeks)`（`<=0 preparing / <=13 early / <=27 mid / <=42 late / else nursing`，
  与网页 `DietView.vue:591` 同口径）供 `pickNow()` 用；`stageKeyOfWeek` 留给自己那套文案分组，不混用。

## L-176 adb 点击坐标只能取 uiautomator bounds，不能按截图比例换算（第 116 轮）

- **Seen**: 1×（2026-12-18 第 116 轮：按截图比例估坐标连点两次无反应）
- **状态**: OPEN
- **判据**: 坐标一律来自 uiautomator dump，不来自图片；切深色走 App 自己的「设置→外观→主题」，系统 cmd uimode night yes 会重建 Activity 落回上次二级页；截完要看一眼截图内容是不是目标页，再决定它算不算证据。
- **症状**: 按 924 宽的截图估出按钮中心 `y≈841`，连点两次都没反应、也没 toast；实际按钮 bounds 是
  `[498,919][847,984]`，中心在 `(672,951)`。
- **根因**: 模拟器实际 1344×2992，Read 里的图被缩过；按显示宽度比例换算必然偏。
- **证据**: 第 116 轮：按钮 bounds [498,919][847,984]、中心 (672,951)，按 924 宽截图估的 y≈841 落空；adb shell uiautomator dump /sdcard/ui.xml + cat 取 bounds 再 input tap；本轮未附截图编号。
- **做法**: `adb shell uiautomator dump /sdcard/ui.xml` + `cat` 取目标节点的 `bounds`，取中心点再 `input tap`。

## L-177 `0xFFFAFD` 只有 6 位：Kotlin 当成 Int，alpha 变 0，整个块透明（第 117 轮）

- **Seen**: 1×（2026-12-18 第 117 轮：0xFFFAFD 六位致 alpha=0、块透明）
- **状态**: OPEN
- **判据**: ①从 CSS 抄颜色 #RRGGBB → Kotlin 要手工补成 0xFFRRGGBB（8 位），抄成 6 位不报错只是悄悄透明；②改色必须采样像素：判断这块有没有画出来最省事是拿 PNG 读像素，比截图放大看可靠。
- **症状**: 把状态块底色从 `Pj.c(0xFFF8F9FA)` 改成"真令牌" `Pj.c(0xFFFAFD)`，编译通过、运行不报错，
  但设置页「当前预产期」块直接消失（不报错、不崩溃，只是没有底色）。
- **根因**: 十六进制字面量位数决定类型。0xFFF8F9FA 是 8 位 ARGB、超过 Int.MAX 必须 Long；0xFFFAFD 是 6 位（只有 RGB），值 16,775,933 落在 Int 范围，走 Pj.c(raw:Int) → Color(0x00FFFAFD) → alpha=0，画出透明、父级卡片透上来。
- **证据**: 第 117 轮：采样浅色 (255,255,255)（应是 255,250,253）、深色卡片色 (26,23,48)（应是 34,29,59）；网页 #FFFAFD 六位，Kotlin 补 alpha 写 0xFFFFFAFD；本轮未附截图编号。
- **做法**: 网页写 `#FFFAFD`（6 位），Kotlin 必须补 alpha 写成 `0xFFFFFAFD`。

## L-178 深色回归要「采样对比令牌」，不要只截图看观感（第 117 轮）

- **Seen**: 1×（2026-12-18 第 117 轮：深色靠截图目测过、一直以为没大问题）
- **状态**: OPEN
- **判据**: 颜色类回归固定为「采样 4-6 个关键面 + 对令牌」，成本几十秒，比逐屏放大比对快且不漏。
- **症状**: 第 113 轮起深色是靠截图目测过的，一直以为「没大问题」。
- **根因**: 第 113 轮起深色靠截图目测；未把采样固定坐标与 variables.css 的 html.dark 令牌逐个核对，两处错色（把 var() 兜底值当真值）在人眼里只是「有点发土」。
- **证据**: 第 117 轮：8 个 tab 截图后 PIL 采样固定坐标（页面底/卡片/状态块/输入框），对 --bg-color #0F0D1A、--bg-card #1A1730、--bg-elev #221D3B、--bg-color-2 #161324；一采露出两处错（设置页状态块、能不能吃阶段格），呈 (27,29,30) 中性灰；本轮未附截图编号。
- **做法**: 这轮对 8 个 tab 截图后，用 PIL 采样固定坐标（页面底 / 卡片 / 状态块 / 输入框），
  把 RGB 与 `variables.css` 的 `html.dark` 令牌逐个核对：
  `--bg-color #0F0D1A`、`--bg-card #1A1730`、`--bg-elev #221D3B`、`--bg-color-2 #161324`。
- **结果**: 一采就露出两处错的（设置页状态块、能不能吃阶段格，都把 `var()` 兜底值当真值）；
  它们在人眼里只是「有点发土」，一采样立刻是 `(27,29,30)` 这种既不是卡片色也不是令牌值的中性灰。
- **教训**: 颜色类回归应固定为「采样 4-6 个关键面 + 对令牌」，成本几十秒，比逐屏放大比对快且不会漏。

## L-179 「亮度换算」不等于令牌：近白暖色在深色下会被折成偏亮偏褐（第 118 轮）

- **Seen**: 1×（2026-12-18 第 118 轮：近白暖色在深色下被折成偏亮偏褐）
- **状态**: OPEN
- **判据**: ①深色下正确值只能来自 variables.css 的 html.dark，不能来自换算函数输出；换算函数价值是兜冷门色，不是给高频令牌定价；②判据落到「颜色属于哪个令牌」，--bg-color/--bg-card/--bg-elev/--bg-color-2 四个高频底应进 DARK_OVERRIDE，别走 adapt()；③采样沿页面中线做色带扫描；④改完全局换算表必须回看浅色抽 1-2 屏确认。
- **症状**: 月子页的分段按钮 / 输入框、饮食页的分类 chip，在深色里比网页「亮一档、还发土」，
  采样是 `#221C17`；网页同元素是 `#0F0D1A`（`--bg-color`）。代码里写的是 `Pj.c(0xFFFDFAF7)`，
  浅色完全正确（`#FDFAF7` = `--bg-color`），所以从代码上看不出问题。
- **根因**: Palette.adapt() 是分段线性亮度映射，锚点表在 L=0.95→0.125、L=1.0→0.105 间插值；#FDFAF7 的 L≈0.98 → 输出 L≈0.113 且保留原色相 → #221C17，注释里「#fdfaf7→#0f0d1a」只是意图，实际算不到 0.076，凡拿 --bg-color 的地方都偏一档。
- **证据**: 第 118 轮：月子页分段按钮/输入框、饮食页分类 chip 深色采样 #221C17，网页同元素 #0F0D1A；DARK_OVERRIDE put(0xFDFAF7, 0x0F0D1A)；复测浅色 chip #FDFAF7、搜索框 #221D3B；本轮未附截图编号。
- **做法**: 在 `DARK_OVERRIDE` 里 `put(0xFDFAF7, 0x0F0D1A)`，把高频语义色显式钉在令牌值上。

## L-180 别用「半透明前景色」顶「有令牌值的底」（第 119 轮）

- **Seen**: 1×（2026-12-18 第 119 轮：半透明前景色顶替有令牌值的底）
- **状态**: OPEN
- **判据**: ①网页端写 var(--xxx) 实色，Compose 侧就用 Pj.c(该实色)，不要用 colorScheme.xxx.copy(alpha=…)；透明度只该用于本来就半透明的语义（scrim/hover/glow）；②--border-color-soft 这类柔边令牌易漏在 DARK_OVERRIDE 外，补令牌时把同族（--border-color/-strong/-soft）一起核；③深色实拍顺手做一次浅色回归采样。
- **症状**: 宫缩计时器「自动计时 / 手动输入」的模式条在深色下几乎糊进页底，采样 `#1F1A2F`，
  而网页 `.mode-tabs{background:var(--border-color)}` 的令牌值是 `#2C2640` —— 差一档，选中项「浮起」的层次就没了。
  同一页的判读卡也是拿 `surfaceVariant@0.6 + outline@0.2` 顶 `--bg-color-2 + --border-color-soft`。
- **根因**: 代码写 MaterialTheme.colorScheme.surfaceVariant.copy(alpha=0.7f)；算出的颜色取决于底下压什么、surfaceVariant 自己从哪个 token 派生，永远只是「像」而不是「等于」令牌；浅色也偏，只是人眼分辨不出，深色才暴露。
- **证据**: 第 119 轮：宫缩计时器模式条深色采样 #1F1A2F，网页 .mode-tabs{background:var(--border-color)} 令牌值 #2C2640；改后模式条 Pj.c(0xFFEFE7EF)、判读卡 Pj.c(0xFFF6F1EE)/Pj.c(0xFFF6F0F6)，DARK_OVERRIDE 补 put(0xF6F0F6,0x211C36)；浅色三处 #EFE7EF/#FFFFFF/#FDFAF7 与 variables.css 逐字相同；本轮未附截图编号。
- **做法**: 直接吃令牌 —— 模式条 `Pj.c(0xFFEFE7EF)`、判读卡 `Pj.c(0xFFF6F1EE)` / `Pj.c(0xFFF6F0F6)`
  （并在 `DARK_OVERRIDE` 补 `put(0xF6F0F6, 0x211C36)`，此前没有覆盖，走 adapt() 只是近似值）。

## L-181 网页写死的十六进制不是令牌，别让它进亮度换算（第 120 轮）

- **Seen**: 1×（2026-12-18 第 120 轮：写死十六进制被亮度换算提亮）
- **状态**: OPEN
- **判据**: ①判断颜色该不该被深色折算的唯一依据是网页端有没有在 html.dark 里重定义它：走令牌 var(--x)→折算；写死十六进制→原样保留，别按看起来太亮/太暗猜；②同一颜色在填充与文字两种角色下结论可能相反：填充忠实原值（白字压深绿才够对比），文字提亮，同一个常量拆两个用；③采样优先取对比度最差的那一处。
- **症状**: 清单页深色下，筛选「全部」是**浅绿实心 + 白字**（约 1.8:1，几乎读不出字），展开卡的左竖条也是浅绿；
  相册选择态的未选勾选圈是 `#E9E9EB` 一片惨白，批量条 `#1A1730` 与卡片同色、看不出这是浮起的一条操作栏。
- **根因**: ①清单页绿/红在网页是写死十六进制（.filter-btn.active #43A047、.mandatory-filter.active #ef4444、.card-expanded border-left-color #43A047），html.dark 从没覆盖，网页深色仍是深绿；App 却让它们走 Pj.c() 被提亮成浅绿。②相册勾选圈用 Color.White.copy(alpha=0.9f)、批量条用 MaterialTheme.colorScheme.surface，都没落到 --bg-card/--bg-elev 明确令牌上。
- **证据**: 第 120 轮：筛选 active 白字与浅绿底约 1.8:1；清单页加 GREEN_SOLID=Color(0xFF43A047)/RED_SOLID=Color(0xFFEF4444) 两个不折算常量替换 10 处填充类用法，文字类红字仍走 Pj.c(RED)；相册圈 26dp + Pj.c(0xFFFFFFFF) 底 + 2dp Pj.c(0xFFE1D5E3) 描边、批量条 Pj.c(0xFFFFFAFD) + 1dp Pj.c(0xFFEFE7EF) 顶边；本轮未附截图编号。
- **做法**: 清单页加 `GREEN_SOLID = Color(0xFF43A047)` / `RED_SOLID = Color(0xFFEF4444)` 两个**不折算**常量替换
  10 处填充类用法；但**文字类**的红字（「重试」、条目 ✕）仍走 `Pj.c(RED)` —— 字压深色底需要提亮才读得清，
  这不是填充块。相册：圈 26dp + `Pj.c(0xFFFFFFFF)` 底 + 2dp `Pj.c(0xFFE1D5E3)` 描边、批量条 `Pj.c(0xFFFFFAFD)`
  + 1dp `Pj.c(0xFFEFE7EF)` 顶边、删除键实心主色 + 禁用 45% 透明。

## L-182 两端「行数不同」先按 id 对账，再猜原因；tombstone 缺失就排除了 API 删除（第 120 轮）

- **Seen**: 1×（2026-12-18 第 120 轮：本地 170 行、服务端 diary_entry 0 篇）
- **状态**: OPEN
- **判据**: 两端不一致排查顺序：先按 id 求差集，再看 tombstone，再看 epoch；只看总数会误判成同步坏了。删除留痕（tombstone）是判断数据丢在哪一层的唯一硬证据：有 tombstone=走 API；无 tombstone=绕过 API（文件级替换/直接改库/换库）。发现本地是唯一副本时，第一反应不是重装重拉，先把对账结果落文字再决策。
- **症状**: 本地 `sync_row` 有 170 行，服务端 DB 里 diary_entry 却是 0 篇；手机端 27 篇日记、17 条日报、
  6 条产检、15 份检查报告、1 个用药方案、1 条月子记录、1 个自定义产检、2 条提醒**只存在于手机**。
- **根因**: 排除三种假设：①不是通过 API 删的——sync_tombstone 只有 4 条（diary 1/postpartum 1/dose_plan 2），与 27 篇对不上；②不是 restore——epoch 仍是 1，export.js 三处 db.bumpSyncEpoch() 从未触发；③不会因「服务端没有」被拉取删掉——SyncEngine.pullAll() 只照 deletions 单子删，reconcileFullList 只对 pregnancy 一张表做集合差。最可能是 DB 文件级替换/覆盖（.verify/nas-data 历史上被多个验证实例共用过）。
- **证据**: 第 120 轮：设备令牌把 11 张表逐 id 拉一遍与本地 sync_row 按 id 求差集（.verify/<round>_diff2.py）；手机 27 篇日记、17 条日报、6 条产检、15 份检查报告、1 个用药方案、1 条月子记录、1 个自定义产检、2 条提醒只存在于手机；对账结果落文字进 README Not run，不动数据；本轮未附截图编号。
- **根因（排除了三种假设）**: ①不是通过 API 删的 —— `sync_tombstone` 只有 4 条（diary 1 / postpartum 1 /
  dose_plan 2），与 27 篇对不上；②不是 restore —— `epoch` 仍是 1，`export.js` 三处 `db.bumpSyncEpoch()`
  从未触发；③不会因「服务端没有」而被拉取删掉 —— `SyncEngine.pullAll()` 只照 `deletions` 单子删，
  `reconcileFullList` 只对 `pregnancy` 一张表做集合差。最可能是 **DB 文件级替换/覆盖**（`.verify\nas-data`
  历史上被多个验证实例共用过）。
- **做法**: 用设备令牌把 11 张表逐 id 拉一遍，与本地 `sync_row` 按 id 求差集（脚本 `.verify/<round>_diff2.py`），
  把「只在手机」与「只在服务端」两张单子落成文字，写进 README 的 Not run，不动数据。

## L-183 对账要分口径，别把「排队中」「按档案裁剪」都算成丢数据（第 121 轮）

- **Seen**: 1×（2026-12-18 第 121 轮：巡检只报「手机 170/NAS 197/只在手机 64」）
- **状态**: OPEN
- **判据**: ①能给按钮的差异，一定先确认按下去能持久生效（想清楚谁会在什么时机把这批行再删一次）；②对账结果要当场刷新，补推/拉取完不重算用户看到的还是旧数字；③校验脚本比对键必须与业务主键一致，同日多档案撞键是自己造的假差异；④「补推成功」不等于都推上去了，同步整体成功里可能夹外键拒收，必须按表回查 outbox.state=error 再报数。
- **症状**: 头一版巡检只报「手机 170 / NAS 197 / 只在手机 64」，用户第一反应是「怎么丢了 64 条」。实际：27 篇日记里多数只是只存在手机、从未推过（可补推）；89 条清单条目是另一份档案的默认清单（applyServerChecklists 按当前档案裁剪，本地留不得）；带文件的照片/报告补推也只得到空壳。
- **根因**: 「差异」不是一类东西，混成一个数字就没法行动。至少四类：待上传（正常排队）、只在手机（真差异可补推）、只在 NAS（游标越过了要退游标）、按档案裁剪（设计使然不能动）；另藏第五类：两边 id 都在、本地改过却没进 outbox，这类用集合差永远抓不到，只能比 server_updated_at 与服务端 updated_at。
- **证据**: 第 121 轮：Auditor 分 pending/localOnly/serverOnly/stale 四口径；REPUSHABLE 白名单排除带文件表与 pregnancy；SCOPED 标出按档案裁剪的表只解释不给按钮；stale 用「重新排队（base=本地基准）」把决定权交回冲突页；本轮未附截图编号。

## L-184 冲突页要把两版摊成逐字段对比表，而不是列字段名 + 各自摘要（第 122 轮）

- **Seen**: 1×（2026-12-18 第 122 轮：冲突卡列字段名+各自摘要，用户没法选）
- **状态**: OPEN
- **判据**: ①对比类 UI 默认形态是表，不是键列表+摘要；②字段名必须本地化，fieldLabel 这类映射要跟着表结构一起长；③拒收类错误出口不能只有「丢掉」：FOREIGN KEY constraint failed 真实成因是这行挂在 NAS 上已不存在的孕期档案上，换个 pregnancy_id 就能过、数据一个字不用改（rehomeFailedOp，base=null 走 create），先想能不能救再想要不要丢；④深色化的坑在品牌色之外的语义色，新加任何文字色都要在深色下实拍一次。
- **症状**: 冲突卡原来先倒出 `changed_fields` 里 37 个英文列名（`weight、fetal_heart_rate、body_temperature…`），
  下面再用两端各挑 4 个字段做两行摘要。实拍出来卡片 700+px 高、字段全英文，用户看完仍然不知道
  「NAS 那份写的是 61 还是 61.5」，也就没法选。两行摘要的键还常常不一样（一边 `weight` 一边 `bust`），
  等于拿两组不重叠的信息让人比较。
- **根因**: 冲突的决策对象是同一行的同一批字段，不是「有哪些字段变了」；列字段名回答「变了什么」，而用户要回答「哪个值我更想要」。信息结构错了，再补摘要也只是补丁。
- **证据**: 第 122 轮：照 ConflictResolveDialog.vue 做三列表（项目/服务器/手机），行=changed_fields（老服务端不给就两端比），列名走中文 fieldLabel（13 项补到 ~80 项），空值 —、对象转 JSON、超 40 字截断；head 行右侧带「时间·来自设备xxxxxx」；手机列网页 --info-ink，深色单独映射 #17709B→#9AD4EF；修前冲突卡 700+px 高、37 个英文列名；本轮未附截图编号。
- **做法**: 照 `ConflictResolveDialog.vue` 做三列表（项目 / 服务器 / 手机）：行 = `changed_fields`（老服务端
  不给就两端比），列名走中文 `fieldLabel`（从 13 项补到 ~80 项），空值 `—`、对象转 JSON、超 40 字截断；
  head 行右侧带「时间 · 来自 设备xxxxxx」，让用户知道对面是谁改的。手机列用网页 `--info-ink`，
  深色要单独映射（`#17709B → #9AD4EF`），否则 `adapt()` 会把深蓝拽向品红。

## L-185 写回服务端前要把「本地缓存行」和「服务端可写字段」分开，未知字段拒收可以自愈（第 123 轮）

- **Seen**: 1×（2026-12-18 第 123 轮：纯搬运被本地缓存咬了一口，幽灵 11→2、NAS 只多 1 行）
- **状态**: OPEN
- **判据**: ①「本地能显示」不等于「能写回」：把服务端响应整体缓存的客户端，写路径必须假设 payload 混着只读派生物（嵌套关系/联表字段/本地辅助列），第一次做写回就要用一条真实行试；②错误报文带可操作信息时别急着弹给用户，先看能不能被程序消化（「未知字段: a,b,c」是可直接执行的修复指令，外键失败才需人决策）；③自愈要带「只试一次」闸门，自愈循环没上限比直接失败更糟；④整批操作回执要贴在手边，渲染在被点按钮下方且不受所在条件块影响；⑤「跳过」是正确行为，但要让用户看得见原因。
- **症状**: 把 11 条挂在幽灵档案上的本地行「改挂到当前档案」（只改 `pregnancy_id`，内容不动）后，
  幽灵从 11 降到 2，可 NAS 只多了 1 行。`outbox` 里 8 条 `state='error'`：
  `第 1 条 未知字段: contraction_record,fetal_movement_record,sleep_record,diet_record,exercise_record`（daily_record）、
  `第 3 条 未知字段: schedule_item_id`（prenatal_checkup）。一个「纯搬运」操作被自己的缓存咬了一口。
- **根因**: 本地 sync_row.payload 存的是网页端 GET 返回的原样 JSON——daily_record 带 5 个嵌套关系对象、prenatal_checkup 带本机加的 schedule_item_id；这些键回推给 services/sync-tables.js 时不在该表列白名单，服务端整条拒收。本地读没事（客户端只按 key 取值），一写就炸。
- **证据**: 第 123 轮：11 条幽灵档案本地行改挂当前档案后幽灵 11→2；outbox 8 条 state=error：第 1 条未知字段 contraction_record/fetal_movement_record/sleep_record/diet_record/exercise_record（daily_record）、第 3 条未知字段 schedule_item_id（prenatal_checkup）；SyncEngine.unknownFields(reason) 只认「未知字段:」拆键，SyncStore.stripAndRequeue 剥键退回 pending 清 error，每条 op 一次 pushAll 最多剥一次；本轮未附截图编号。
- **做法**: 不维护客户端字段白名单（必然与服务端漂移），让**服务端的报错当白名单**：
  `SyncEngine.unknownFields(reason)` 只认「未知字段:」这一种原因，把逗号分隔的键名拆出来；
  `SyncStore.stripAndRequeue(opId, drop)` 从 outbox payload 里剥掉这些键、`state` 退回 `pending`、清 `error`，
  同一次 push 立刻重传。每条 op 在一次 `pushAll` 里**最多剥一次**（`stripped` 集合），
  服务端要是还拒就落 error 箱，绝不无限重试。

## L-186 「重复行」要先定语义再写代码：合并只补空、丢弃只删本地（第 124 轮）

- **Seen**: 1×（2026-12-18 第 124 轮：整批改挂后剩 2 条幽灵行，成因不同）
- **状态**: OPEN
- **判据**: ①「重复」不是技术判断，是业务判断：写合并代码前先回答这两行是同一件事两次记录（该合）还是两件事撞了同一业务键（该留），答不出来就别写自动合并；②「只补空」是唯一安全的自动合并规则，凡需要谁覆盖谁的都不是自动合并、是冲突，要给人看；③破坏性操作的影响范围写在按钮旁边，不是代码注释里；④回执字段名要中文，这类映射是长期负债，每次新增可写字段都要补一条 ghostFieldLabel；⑤补推入口价值高于新功能。
- **症状**: 第 123 轮整批改挂后剩 2 条幽灵行（每日记录 2026-12-16、2026-12-17），因为「当天已有记录」被跳过。
  两条的成因不同：12-17 是两台设备**各记半份**（手机记宫缩/胎动、网页记体重和备注），12-16 是**两边都记了体重但值不一样**（60.7 vs 68.3）。
  同一种「重复」，前者该合、后者只能人选。
- **根因**: 两种「重复」被混为一谈：12-17 是两台设备各记半份（手机记宫缩/胎动、网页记体重和备注），该合；12-16 是两边都记了体重但值不一样（60.7 vs 68.3），只能人选。同一种重复，前者该合、后者只能人选。
- **证据**: 第 124 轮：两条幽灵（每日记录 2026-12-16、2026-12-17）；合并语义只补空绝不覆盖，逐字段比只搬 NAS 为空的字段、两边都有值保留现有那条，走 enqueueUpsert(base=服务端 updated_at) 正常版本比对、撞冲突照旧进冲突页，不绕过同步协议；丢弃语义只删本地（sync_row 行+dropOpsFor，不发删除 op）；loadDuplicates 懒算；本轮未附截图编号。
- **做法**:   1. 合并语义定为**只补空、绝不覆盖**：逐字段比，只把「NAS 那条为空」的字段搬过去；两边都有值就保留现有那条，
     并把没动的字段写进回执。合并走 `enqueueUpsert(base = 服务端 updated_at)`，仍是带版本比对的正常覆盖，
     撞冲突照旧进冲突页 —— **不绕过同步协议**。
  2. 丢弃语义定为**只删本地**：只删 `sync_row` 那一行 + `dropOpsFor`，**不发删除 op**。这条从没上过云，
     删它不可能影响 NAS；回执要明说「这条从没上过云，NAS 不受影响」，否则用户不敢点。
  3. 计算放在「点开」之后（`loadDuplicates` 懒算），不塞进巡检主流程 —— 巡检已经要逐表比 400 多行。


## L-188 造不出来的状态，多半是「没断网」；造出来才看得见漏掉的字段名

- **Seen**: 1×（2026-12-19 第 126 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① Not run 造不出来先问一句是不是没断网、没停服务、没抢在后台同步之前，这类状态几乎都能用飞行模式 + 直连 API 造出来，比改代码加开关便宜得多；② 凡是把字段名暴露给用户的地方（冲突摘要、diff 表、导出表头）都要真拍一张图看，不要相信「映射表看起来挺全」。
- **症状**: 冲突页两种删除态（手机端删了/服务器上改过、手机改了/服务器上删了）从第 92 轮写进代码起就一直挂在 Not run 里，原因是「没法让手机在删除之后、推送之前被别人改一行」。
- **根因**: Not run 里「造不出来」的状态，大多是没造断网、没停服务、没抢在后台同步之前；字段名漏键这类洞看代码不觉得缺（`else -> k` 看着合理），只有真把卡片渲染出来才会疼。
- **证据**: 第 126 轮 `r126-cf1.png` / `r126-cf2.png`（两种删除态）、`r126-fix1.png`（补 label 后 `孕周=25`）、`r126-final2.png`（250/250/0）。
- **做法**: `adb shell cmd connectivity airplane-mode enable` 对这台模拟器是真断网（`ping 10.0.2.2` 立刻
  `Network is unreachable`）。断网下在 App 里删/改，op 停在 `outbox.pending`；这期间用签名 API 在 NAS 侧改同一行
  或删同一行；联网重启 App，协议自然落成冲突。全程不动服务端代码，也不改 base_updated_at。
- **顺带抓到**: 「服务器已删」那张卡要靠 `summary()` 拼一行「中文名=值」，第一次实拍就露出
  `gestational_week=25` —— `fieldLabel()` 的映射表漏了这一个键，用户会直接看到列名。
  这种洞看代码不会觉得缺（`else -> k` 看着很合理），只有真把卡片渲染出来才会疼。

## L-189 「深色没问题」要一屏一屏点过去；「功能缺失」要先回真源确认它到底存不存在

- **Seen**: 1×（2026-12-19 第 127 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 主题、分段按钮、列表项这类控件一律先 `uiautomator dump` 取真实 bounds 再按中心点，按图估的比例坐标只用来缩小范围；② Not run 写着「App 没有 X」的条目，先去 `frontend/src/views` 搜一遍 X 存不存在，再决定补功能还是划掉；③ 点按失败先别改代码，相当比例是点错了地方。
- **症状**: 前几轮深色验证是抽查——挑几张卡看颜色；历轮 README 一直挂着「清单改名 / 删整张清单深色弹窗 Not run」。
- **根因**: 深色切换按渲染图比例估坐标会点到「跟随系统」，页面看起来一点没变，容易误判深色已生效；长期挂着的 Not run 可能本来就不该做，没回真源搜过 X 到底存不存在。
- **证据**: 第 127 轮 `r127-d-*.png`（深色 8 tab + 统计/孕周/用药/运动/月子）、`r127-c8.png`（深色两种删除态同屏）、`r127-a6.png`（深色对账 250/250/0 + 逐表相等）、`ChecklistView.vue` 全文仅 `deleteItem`。
- **做法**: ① 主题、分段按钮、列表项这类控件一律先 `uiautomator dump` 取真实 bounds，再按中心点；
  按图估的比例坐标只用来缩小范围，不用来落点。② 凡是 Not run 里写着「App 没有 X」的条目，先去
  `frontend/src/views` 搜一遍 X 到底存不存在，再决定是补功能还是划掉条目。

## L-190 「拿不到预期效果」先查数据，不一定是 UI；造数据本身要照协议造

- **Seen**: 1×（2026-12-19 第 128 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 「UI 显示不出来」有三层可能——数据没有、数据有但坏了、UI 画错了，先看磁盘/接口字节再看截图，跳过第一步会白改样式；② 造测试数据别绕协议，走签名 multipart 真路径，服务端文件校验、缩略图、去重都是真路径；③ 顺带核对文案别统一成同一个词，App 要对齐各自那一处。
- **症状**: 相册「有图」这条 Not run 挂了好几轮，理由一直是「深色下相册/查看器里的图显示不出来，只看到占位块」。
- **根因**: NAS 上那张图只有 70 字节，是占位/坏文件，查看器提示「文件在这台手机上预览不了 / 可能已丢失」是正确行为，不是深色缺陷；造测试数据时绕了协议。
- **证据**: 第 128 轮 `r128-album-light.png` / `r128-album-dark.png` / `r128-viewer-light.png` / `r128-viewer-dark.png`（真图渲染）、`r128-del2.png`（删后 1 张）、`r128-record-light.png`（孕期血糖）。
- **做法**: 不靠等用户补图，自己按协议造一张真图 —— 读 `services/device-sign.js` 得知 multipart 的
  `bodyDigest` 是 `multipart:<content-length>:<文件 sha256>`，而不是整包 sha256；按这个口径手写
  `r128a.py`（Pillow 画图 + 手工拼 multipart + 签名）上传，`code:0` 且服务端自动生成了 `_thumb.jpg`。
  重启 App 同步后，浅色 / 深色 / 查看器全部真出图；再在 App 里删掉，NAS 列表和磁盘文件同时消失。

## L-191 「服务端做了互斥」不等于「屏幕上只有一份」——写操作要同步兄弟行的本地状态

- **Seen**: 1×（2026-12-19 第 129 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 涉及唯一性约束的写操作（只能一个封面 / 一条今日打卡 / 一张主图），必须问「被顶掉的那一行，本地谁来改」；② 单条往返通过不算验证完，要造出第二份让约束真的触发；③ 修这类问题不要用拉一次全量糊过去，离线时照样错。
- **症状**: 给第二张也点「设为封面」后，App 屏幕上两张都挂着「封面」角标、两张按钮都是「取消封面」，重启 App（触发 pull）后才恢复成一张。
- **根因**: 服务端互斥只回写当前行，App 只把被点那一行的返回值落本地，兄弟行的 `is_cover` 要等下一次 pull 才降下来；网页端没这个中间态，因为 update 之后 `loadPhotos()` 整表重拉。
- **证据**: 第 129 轮 `r129-cover-excl.png`（修复前同屏两张封面）、`r129-cover-fixed.png`（修复后只有一张 + 按钮正确翻转）、NAS 回读 `is_cover 1 / 0`、本地库 `is_cover 1 / 0`。
- **修法**: `Repository.clearOtherCovers(pregnancyId, keepId)` —— 按服务端同一条规则把同孕期其它行的
  `is_cover` 就地归零，`server_updated_at` 保持原值（这是「跟服务端走的结果」，不是本地待提交改动，
  不进 outbox，否则下次 pull 会被判成冲突）。实测点完 1.5 秒内角标就只在一张上。

## L-192 「刷新默认清单」是重建式接口 —— 主键会全换，客户端 pull 必须按父作用域收敛

- **Seen**: 1×（2026-12-19 第 130 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 见到服务端「删除 + 重插」的接口（刷新模板 / 重建排期 / 重新生成默认项）就别指望 id 稳定，客户端必须按父作用域（checklist_id / pregnancy_id / plan_id）收敛，而不是按 id 增量合并；② 收敛时必须跳过 `hasPending` 的行，否则会把用户正改着的条目删掉；③ 这类接口天然重置子记录状态属服务端口径，两端一致即可，不要当 bug 单方面修成保留勾选。
- **症状**: 「刷新默认清单（含必备标签）」调 `POST /checklists/:id/init-default`，是先删后插：`DELETE FROM checklist_item WHERE checklist_id = ? AND is_custom = 0`，再按模板逐条 INSERT，每条新 `generateId()`、`is_checked` 固定 0，一次刷新全部默认条目换 id、勾选清零。
- **根因**: 本地 `sync_row` 按 id 索引，若 pull 只做按 id upsert，旧 id 的行谁也不会删——屏幕上出现两份同名条目（旧 id 带勾选、新 id 未勾选），一直挂在当地幽灵行上。
- **证据**: 第 130 轮 `r130-s9.png`（删除自定义条目后组头回 0/3）、`r130-audit-dark.png`（251/251/只在手机 0、服务端时间 15:48:06）、`r130-audit-dark-tables.png`（14 张表逐表相等、待产清单 178/178）、刷新前后 NAS 与本地 `checklist_item` 逐 id 集合比对脚本输出（0 差异）。

## L-193 断网写库要靠「飞行模式 + 重启」两端验证 —— 同时记两条操作坑

- **Seen**: 1×（2026-12-19 第 131 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 验证离线队列必须先看 NAS 没变再联网，否则区分不出「离线根本没发出去」和「离线也发出去了」；② 断网后 App 里的写入只有本地库能证明进了 outbox，每轮导一次 `.db` 看 `outbox / state / base_updated_at`，比看界面可靠；③ 联网后要重启 App 或点「立即同步」才立即补传，别把「等了几秒还没上传」当成 bug。
- **症状**: 一直没跑过「断网改清单 → 联网补传 → 网页端回读」；断网时勾选一行，`outbox` 出现 `upsert`，新增行 `base_updated_at` 为空，NAS 一个字段都没动。
- **根因**: 离线写入看似成功（toast + 列表已更新），只有本地库能证明它进了 outbox；`base_updated_at` 取的是本地 `sync_row.server_updated_at`（该行最后一次服务端版本），不是本机时间。
- **证据**: 第 131 轮 `r131-s1.png`（断网横幅）、`r131-s2.png`（断网勾选 1/64、1/89）、`r131-s4.png`（断网新增自定义行）、`r131-s17.png`（断网保存的日记卡）、`r131-audit3.png`（251/251/0）；本地库快照 `r131-l1.db`（`sync_row 252 / outbox 2`，两条 op base 分别 `2026-12-18 15:46:33` / 空）、`r131-l2.db`（补传后 `outbox 0`）。
- **协议行为（实测，与设计一致）**: 断网时勾选一行 → `outbox` 出现 `upsert`，`base_updated_at` 取的是本地
  `sync_row.server_updated_at`（该行最后一次服务端版本），**不是本机时间**；新增行 `base_updated_at` 为空；
  此时 NAS 一个字段都没动。恢复网络并重启 App 后自动补传，`outbox` 清零、`server_updated_at` 落到服务端时间，
  新行的 id 原样被服务端接收（`ci-…` 不换）。
- **操作坑（模拟器无软键盘时）**:   ① `input tap` 打在输入框的**标签**上不聚焦，要点标签下方真正的输入框（日记编辑器里「标题（可选）」
  标签 y=615-687，输入框在 690-810，点 651 一直无效，点 756 才进字）。
  ② `keyevent 4`（BACK）在日记编辑器会**直接关掉整页对话框**，草稿丢失 —— 别用它收键盘；
  需要收键盘就点空白处，或干脆别收（保存按钮在顶部，键盘挡不住）。
  ③ `input text` 里带空格会被截断（`R131 offline diary body` 只落了 `R131`），空格要写 `%s`。

## L-194 断网边界三件事：删除只排一条 op、文件队列靠 `sync.onSynced` 自动发、字节要拿 sha 比

- **Seen**: 1×（2026-12-19 第 132 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 断网测试别拿真实数据开刀，先在线建一条测试行同步成功、记下 `server_updated_at`，再断网改或删；② 验证「队列里的文件没被改坏」不能只看大小，要看 sha256，在线直传与离线补传落盘 sha 相同、缩略图逐字节相同才算证明 payload 没被重新编码；③ 文件队列传完后目录应整个被删，还留着说明 flush 没成功，先看目录再信界面。
- **症状**: 第 131 轮只验了「断网新建 / 改已有行」，编辑已有日记、删除条目、传照片三块一直挂 Not run；三条路径都不需要改代码，但各有容易误判的地方。
- **根因**: 三条路径各有易误判点——断网删已同步条目只排一条 `op=delete`（payload NULL、base=原 server_updated_at），不会先补一条 upsert；改已有日记一条 upsert；照片落 `pending-photos/<uuid>/{meta.json,payload.bin}` 不进 outbox，联网由 `sync.onSynced` 自动发。
- **证据**: 第 132 轮 `r132-s6.png`（断网改完的日记卡）、`r132-s10.png`（断网待删的 `R132del`）、`r132-s14.png`（待上传卡 +「69 KB」）、`r132-s15.png`（补传后共 3 张）、`r132-audit.png`（251/251/0）；本地库快照 `r132-l2.db`（改日记后 outbox 1 条 upsert，base `2026-12-18 17:40:49`）、`r132-l5.db`（删条目后 outbox 1 条 delete，base `2026-12-18 17:43:00`、payload NULL）、`r132-l7.db`（照片补传后 253/0/0）、`r132-l9.db`（清理后 251/0/0）。
- **协议行为（实测）**:   ① 断网删一条**已同步**的条目 → `outbox` **只有一条** `op=delete`、`payload` 为 `NULL`、
  `base_updated_at` = 该行原 `server_updated_at`；本地行当场删掉，不等 pull 回收。**不会**先补一条 `upsert`。
  ② 断网改已有日记 → 一条 `upsert`，`base_updated_at` 同样是服务端版本；联网补传后 NAS `updated_at` 推进，
  `content` 与本地一致。
  ③ 断网上传照片 → 字节落 `files/pending-photos/<uuid>/{meta.json,payload.bin}`，**不进 outbox**（文件流不走同步协议）；
  联网后由 `AppContainer.init` 的 `sync.onSynced` 调 `flushPendingPhotos()` 自动发，**不必回相册点「立即上传」**。

## L-195 本地表存的是「所有档案」的行：跨档案混入只能靠 Repository 收口

- **Seen**: 1×（2026-12-19 第 133 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 凡是网页端按 pregnancy 过滤的列表，App 从 `sync_row` 取时必须自己加 `pregnancy_id` 过滤；② 判断混进来的行是不是 bug 要先看 `pregnancy_id` 与网页端接口参数，不要因为「日期看着像历史数据」就放过；③ 带删除按钮的列表一旦混入别的档案的行，就是数据破坏风险，优先级高于纯 UI 差异。
- **症状**: 产检列表顶部混进两条 `06/01`「自费加做检查」，`pregnancy_id` 是另外两个档案，不是当前档案；卡片还挂着垃圾桶，能直接删掉别人的数据。
- **根因**: `sync_row` 是全量本地镜像——`custom_checkup` 表躺着所有档案的行。网页端靠接口带参数隔离（`GET /checkups/custom?pregnancy_id=…`），App 直接 `store.rows("custom_checkup")` 全表返回，少了这一层隔离。
- **证据**: 第 133 轮 `r133-s1.png`（修复前 2/18 + 两条幽灵卡）、`r133-s25.png` / `r133-s26.png`（修复后 2/16，`r29customo` 保留）、`r133-s27-record.png`（记录页回归）、`r133-audit.png`（251/251/0）。
- **修法**: 在 Repository 收口，不在 UI 逐个过滤 ——
  `val pid = pregnancy()?.id ?: return emptyList()` 再 `filter { it.json.str("pregnancy_id") == pid }`。
  产检页（`CheckupPlan.kt:274`）和记录页日历（`RecordCalendar.kt:158`）都调这一个函数，一处改两处生效。
- **顺带结掉的两条旧疑点**:   ① 产检「取消完成」是 `UPDATE is_completed=0`，**不删行**；返回 `changed / date_cleared / still_completed` 三字段，
  `changed=0` 表示这条完成记录不是本页标记的（网页同一句 warning）。
  ② 删除自定义产检后，`push applied` 与 `pull 收敛` 之间约 5 秒本地仍是旧行数（252 → 251），中间态不是漏删。

## L-196 「看起来是列表里的字段」可能根本不在列表接口里；测试脚手架别放进真数据根目录

- **Seen**: 1×（2026-12-19 第 134 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 改前先确认字段在哪张表、哪个接口，不要因为 UI 上它在同一张卡里就假设列表接口会返回；② 写路径验证优先用测试专用自定义项，别拿真实标准项当靶子（`schedule_dates` 设了不可逆残留）；③ 测试脚手架尽量放 `.verify` 下，确实要伪装 NAS 根目录时优先改 env 指一个可丢弃目录，别造 `D:ol1` 这种「看起来像系统卷」的路径；④ 两端一致的错只能靠回读内容（zip 条目清单、PDF 页数）发现，逐屏比对看不出来，要修得 join 或给表补列、会同时改网页端导出结果，属需拍板的项。
- **症状**: 第 134 轮补产检页最后三条写路径（计划日 / NAS 选择导入 / 三条导出），全程没改 Kotlin，但踩到四个「以为是这样、其实不是」的点。
- **根因**: 计划日不在列表接口（`GET /checkup-schedule` 15 项不带 `scheduled_date`，另存 `schedule_dates` 要另调 `GET /checkup-schedule/dates` 拿 map 再 merge）；`schedule_dates` 只有 upsert 没有清空接口；`/files/browse` 的 `/` 是虚拟根；导出 `SELECT *` 全表不分档案。
- **证据**: 第 134 轮 `r134-s2-planset.png`（计划日 2026-12-29）、`r134-s5-nasvol.png`（`/vol1` 里的 `r134-nas.jpg`）、`r134-s6-nasimport.png`（导入成报告 + 缩略图）、`r134-s8~s10`（三条导出）、`r134-audit.png`（251/251/0）；导出产物 `.verify134-keepsake.pdf`（11 页）、`r134-reports.zip`（7 条目，含跨档案 `005-c.png` / `006-c.png`）。

## L-197 「补一个进度条」先看父容器给没给宽度：Row 拼文本会被裁，AnnotatedString 才会折行

- **Seen**: 1×（2026-12-19 第 135 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 对齐网页的「同一行多段不同字号」优先用一个 AnnotatedString，不要用 `Row` 串 `Text`；② 靠「编译通过 + 功能正常」发现不了这类问题，进度类 UI 必须实拍；③ 本地 loopback 太快拍不到中间态时，办法不是改代码，而是把批量做大（2 条 ~200ms，10 条就能在 180ms 截到 `4/8`）。
- **症状**: 给相册批量删补网页端的 `· 正在删除 x/y`，编译通过、真机也能删，但截图里进度文案根本不出现——只有前两段。
- **根因**: 这一段外层是 `Column(Modifier.weight(1f))`，宽度是所有按钮分完剩下的那点；`Row` 子项不换行，宽度不够就把后面的 `Text` 直接裁掉；网页里三段是 inline `span`，浏览器自动折行，CSS 宽度再窄也看得见。
- **证据**: `r135-s15-prog-a.png`（裁掉进度）、`r135-s18-progress-fixed.png`（修好 `…（3 项不在当前筛选）· 正在删除 4/8`）、`r135-s8-offline-failed.png`（断网全失败 + 选中保留）、`r135-s19-after-fixed.png`（筛选保留）。
- **修法**: 用单个 `Text(buildAnnotatedString { withStyle(...) })` 把三段拼成一段富文本 ——
  既有各自的字号/颜色，又获得整段折行能力。修完 `r135-s18` 才拍到 `…（3 项不在当前筛选）· 正在删除 4/8`。
- **顺带核清的两条口径**:   ① 服务端相册删除是**按引用计数删文件**：本轮 10 条记录共用同一个去重文件，逐条 DELETE 到最后一条时
     文件才从磁盘消失（`nas-data\photos\album\2026\12\60828269-….jpg` 由 True 变 False）。
  ② 批量删完若相册还有照片，**搜索词/筛选不重置**（网页 `if (!allPhotos.value.length) resetFilters()`）；
     所以删完看到「没有匹配 batch 的内容 0 项」是正常表现，不是删漏了。

## L-198 造「部分成功」不是靠运气：让服务端先少几条，再让客户端照旧全选

- **Seen**: 1×（2026-12-19 第 136 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 这类「制造不一致」的测试造完必须一路停在同一屏、只做后续操作；② 进度只按成功计数（5 条里 3 条成功，进度 1/5→2/5→3/5 结束，不会走到 5/5）；③ 两条提示网页 `ElMessage` 并行堆叠同屏可见，App 原生 Toast 队列串行，文案与顺序都对只是不同时出现，属固有差异不修；④ 验深色走 App 内「设置 → 外观 → 深色」，`cmd uimode night yes` 对本机 prefs 主题无效；⑤ 进度帧靠批量做大截到（16 条稳定截到 `8/16`），`adb emu network delay gprs` 对 10.0.2.2 无效。
- **症状**: 第 135 轮留了「混合批次（10 条里成功 7 失败 3）造不出来」，只有全成功 / 全失败两头；相册批量删走服务端直删（不进 outbox），本地有的行、服务端没有就是天然 404 失败源。
- **根因**: 制造不一致的测试，任何一次 pull 都会把不一致吃掉——第一版在删完服务端几条后又 force-stop 重启，pull 按全量清单把幽灵行抹平，批次当场退化成全成功（10 条变 7 条）。
- **证据**: `r136-s8-toast-ok.png`（成功条）、`r136-s9-toast-queue.png`（2 秒后的失败条 + 已选 2 项）、`r136-k2.png`（深色 `已选 16 项（7 项不在当前筛选）· 正在删除 8/16`）、`r136-audit.png`（251/251/0）。
- **可行做法（三轮才对）**:   ① 用签名 multipart 传 N 张（同一张图即可，服务端按 sha256 去重成一个文件，不影响计数）；
  ② force-stop 重启 App，让 pull 把 N 行拉进本地；
  ③ **不要重启**，直接用 `DELETE /api/v1/photos/:id` 删掉其中 2-3 条；
  ④ 停在这一屏，关键词过滤 → 选择 → 全选当前 → 删除 → 确认。
- **顺带核清的两条口径**:   ① 进度只按成功计数（网页 `try { await delete; bulkDone += 1 }`）：5 条里 3 条成功，进度是 1/5→2/5→3/5 然后结束，
     不会走到 5/5。看起来「跳过去了」，其实是对的。
  ② 两条提示的**呈现方式两端不同**：网页 `ElMessage` 两条并行堆叠同屏可见；App 是原生 `Toast`，**队列串行** ——
     `已删除 N 项`(2s) 播完才轮到 `有 N 项没删掉…`(3.5s)。文案与顺序都对，只是不同时出现，属固有差异不修。
- **深色怎么切**: App 主题存本机 prefs（`pj-theme-mode`，三档 light/dark/system），`adb shell cmd uimode night yes`
  对它**无效** —— 第一版切完截图还是浅色。正确路径是「设置 → 外观 → 深色」，坐标从 `uiautomator dump` 取。
- **进度帧必须靠批量做大**: 8 条走本地环回 ~400ms，`screencap` 一帧 ~350ms 常常错过；16 条时稳定截到 `8/16`。
  `adb emu network delay gprs` 对 `10.0.2.2` 无效（同 L-197）。

## L-199 断网记录的验收点不是「有没有报错」，而是「outbox 里是一条还是三条」

- **Seen**: 1×（2026-12-19 第 137 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 字段名要照服务端真值（`blood_pressure_systolic / blood_pressure_diastolic / body_temperature`），别用自然语言猜键名；② 断网打卡有离线兜底（`TAKEN_OFFLINE` 分支 + 固定 toast），取消打卡是另一条分支（`UNDO_NEEDS_NETWORK`），断网撤销不可用，别把「断网能打卡」误当成「断网能撤销」；③ 验收闭环要绕回来：联网 push → `/dose-today` 回读 `taken:true` → 再取消 → 回读 `taken 0/3` → 本地行消失、`sync_row` 回落、`outbox 0`，只做前半段会留假打卡污染数据；④ 预览卡字段清单真源是 `RecordView.vue` 的 `previewItems`，体温不在里面。
- **症状**: 记录页同日连写体重 / 血压 / 体温，UI 三条都弹「已保存，正在同步」，看起来都对；真正验收点在库里——三次写会不会排成三条 op 到服务端互相覆盖。第 137 轮真跑（飞行模式）结果是一条：`daily_record` upsert、`base_updated_at=null`、payload 三字段齐全。
- **根因**: `saveDaily()` 先读本地行再逐键 merge 不丢字段；`enqueueUpsert()` 里 `dropPendingOps(table,row_id)` 在入队前把同行的 `pending/error` op 删掉（保留 `conflict`），同一天改 N 次只留最新一条。
- **证据**: `r137-s13-three-offline.png`、`r137-s20-record-1229.png`、`r137-d3.png`、`r137-e3.png`。
- **打卡的离线兜底**: `DoseToggle.kt` 的 `TAKEN_OFFLINE` 分支 + 一句固定 toast「连不上 NAS，已记在本机，
  联网后自动同步」；断网打卡会即时改 UI + 入 outbox。**取消打卡是另一条分支**（`UNDO_NEEDS_NETWORK`），
  断网下撤销不可用，别把「断网能打卡」误当成「断网能撤销」。
- **验证闭环要绕回来**: 打完卡要联网 push → `/dose-today` 回读 `taken:true` → 再取消 → 回读 `taken 0/3`
  → 本地行消失、`sync_row` 回落、`outbox 0`。只做前半段会留下一条假打卡污染数据。
- **别把「预览卡少一枚」当缺陷**: 记录页预览卡的字段清单真源是 `RecordView.vue` 的 `previewItems`
  （体重 / 血压 / 血糖 / 胎心 / 三围 / 水肿 / 分泌物 / 皮肤 / 排尿 / 心情），**体温不在里面**。

## L-200 宫缩 / 胎动这两个页面，离线能力是「缺服务端配合」而不是「客户端偷懒」

- **Seen**: 1×（2026-12-19 第 138 轮真机/接口验证）
- **状态**: OPEN
- **判据**: 解法二选一——要么在 `services/sync.js` 应用 append 行后按 `(pregnancy_id, session_date)` 补调 rollup，要么在客户端做「离线意图队列 + 联网重放 API」。这是跨端改动，先问再做，别自己拍。
- **症状**: `Repository.saveContractionSession()/saveFetalSession()` 是死代码（只有定义、无调用点），宫缩 / 胎动两个页面全部 `app.api.*` 直连，断网只能弹「开始计时失败，请重试」。
- **根因**: `sync-tables.js` 白名单确实含 `contraction / contraction_session / fetal_movement / fetal_movement_session` 四张 append 表，协议层收；但 `daily-rollup.js` 的 `syncContraction / syncFetalMovement` 只被两条业务路由调用，sync 应用 append 行后不触发汇总，改走 push 会让 `daily_record` 的三项计数不再更新。
- **证据**: 第 138 轮前后：Repository 两个 save 方法仅定义无调用点；sync-tables 白名单含 4 张 append 表；daily-rollup 的两个汇总函数未被 sync 应用链路调用。本轮未附截图编号。

## L-201 设备走 sync 推 append 表时，服务端必须在 commit 之后补调 rollup（L-200 的解法一已落地）

- **Seen**: 1×（2026-12-19 第 138 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① `ROLLUP_TABLES` 只放 4 张 append 表；② 明细表要 `JOIN <session> ON s.id = x.session_id` 才能拿到 `pregnancy_id` 与 `session_date`；③ 按 `kind|pid|date` 去重，一次 push 只汇总一次；④ 单条失败 `log.warn`，不能让汇总失败回滚已经入库的明细。
- **症状**: L-200 记下「宫缩 / 胎动改走 push 会让 `daily_record` 三项计数不再更新」，当时结论是「先问再做」；第 138 轮按定时任务节奏直接选了解法一（服务端 `sync.js` 在 append 落库后补调 `daily-rollup`）。
- **根因**: rollup 必须放在 `db.commitTransaction()` 之后。第一次写在事务里，`daily_record` 三列回读全是 null——因为汇总函数自己开查询，事务内看不见刚插的行。
- **证据**: 接口级 `r138a.py` push/after → `count 3 / duration 55 / interval 4`；UI 级飞行模式记 3 条 → push → `count 3 / duration 8 / interval 0.1`（与 `round(8.2*3/3)`、`round(3.1/6)/10` 逐值吻合）。副作用：append 表无删除接口，合成会话 `cs_r138_de99366f` 永久留库，会一直计入那天的宫缩三列。
- **实现要点**: `ROLLUP_TABLES` 只放 4 张 append 表（contraction / contraction_session /
  fetal_movement / fetal_movement_session）；明细表要 `JOIN <session> ON s.id = x.session_id` 才能拿到
  `pregnancy_id` 与 `session_date`；按 `kind|pid|date` 去重，一次 push 只汇总一次；单条失败 `log.warn`，
  不能让汇总失败回滚已经入库的明细。
- **副作用要认**: append 表没有删除接口，测试造的合成会话永久留在库里（`cs_r138_de99366f`），
  会一直计入那天的宫缩三列。造 append 测试数据前先想好落哪天。

## L-202 「只在手机」的假红字：append 表永远不在 pull 快照里

- **Seen**: 1×（2026-12-19 第 138 轮真机/接口验证）
- **状态**: OPEN
- **判据**: 凡是「只能 append、不能 pull」的表，都不能进 id 对账；以后再加 append 表要同步维护这份集合。
- **症状**: 第 138 轮离线宫缩补传成功（服务端 `daily_record` 已更新）后跑巡检，得到手机 257 / NAS 253 / 只在手机 4，而那 4 条正是刚 applied 的宫缩行。
- **根因**: `Auditor.snapshot()` 用 `GET /sync/pull?since=1970` 取全量 id，而服务端 `pull()` 只下发 `mode === 'upsert'` 的表（append 表没有 `updated_at` 增量语义，`routes/sync.js:574` 直接 `skipped`）；本地 append 行在快照里永远查不到 → 必被判成「只在手机」。
- **证据**: `sync/Audit.kt` 加 `appendOnly`（contraction / contraction_session / fetal_movement / fetal_movement_session / dose_checkin），`names` 先滤掉这些表；append 行的同步正确性只认 outbox op 的 applied 回执，不参与 id 对账。修后 253/253/0。

## L-203 会话型记录「在线记到一半断网」：别用界面计数当保存条数

- **Seen**: 1×（2026-12-19 第 139 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 切离线那一刻只把之后的点击收进 `localKicks`，结束时另落一条本地会话；服务端当天汇总 = 在线会话 `total_count` + 本地会话 `total_count`，合计仍然对、不重不漏；② 界面上仍显示总次数（用户看到的是一次连续计数），只有落库拆成两段；③ 离线态点「关闭」= 用户以为放弃了，其实数据只在内存里，退出前必须落库，否则「数了 10 次随手关掉」就白数了。
- **症状**: 胎动页在线数到第 5 次时断网，如果直接把 `kickCount`（5）当成要落库的条数，会重复计——前 4 次服务端那条会话里已经有了。
- **根因**: 服务端已经有前半段的离线兜底，都要先把前半段的归属想清楚，再决定本地这一段落几条；拿界面数字直接落库是最容易犯的错。
- **证据**: 第 139 轮：胎动页离线计数拆两段落库，服务端汇总在线 + 本地合计不重不漏。本轮未附截图编号。
- **做法**: 切离线那一刻只把**之后**的点击收进 `localKicks`，结束时另落一条本地会话；
  服务端当天的汇总 = 在线会话 `total_count` + 本地会话 `total_count`，合计仍然对，且不重不漏。
  界面上仍显示总次数（用户看到的是一次连续计数，这没错），只有落库拆成两段。
- **同一轮的另一条**: 离线态点「关闭」= 用户以为放弃了，其实数据只在内存里 ⇒ 退出前必须落库，
  否则「数了 10 次随手关掉」就白数了。

## L-204 会话已建好、却断在「结束」这一步：本地要落完整记录，远端那条要记 id 等等收尾

- **Seen**: 1×（2026-12-19 第 140 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① `onFailure` 命中可重试传输错时，按本地时钟把这条已经在线开始的宫缩补成一条完整记录，起点用 `baseAtMs - elapsedBase * 1000`（= 用户按下开始那一刻），不是断网那一刻；② 把服务端那条会话 id 写进 `meta`（`pj_contraction_stale_session`），下次进页面第一件事是收尾它，收尾成功才允许 resume——顺序反了就会把旧会话当进行中接回来；③ 不用 `action='end'` 收尾（那个接口用服务端 `now`，断网 3 分钟就等于记 180 秒污染当天加权平均），宁可留 `~ --`（已知残留）也不能造假数据；④ 本地和远端各有一半就必须两边都记账：本地落完整记录，远端留 id 待收尾，只做一半不是丢数据就是脏数据。
- **症状**: 宫缩页在线点「开始」成功（服务端已建会话 + 一条 `end_time IS NULL` 的明细），记到第 8 秒断网再点「停止」——`POST /end` 失败。原来的处理只弹一句「停止计时失败」，用户阵痛的这 20 秒既没进服务端、也没进本地；下次进页面，服务端那条没结束的会话会被「接回未结束会话」逻辑捡回来，从 `created_at` 一路走字。
- **根因**: 原处理没把已在线开始的宫缩补本地；服务端悬挂会话没有收尾凭据，被接回未结束逻辑捡回来。
- **证据**: 第 140 轮：在线开始、断网停在结束步的宫缩补本地完整记录；远端悬挂会话 id 入 meta 待收尾。本轮未附截图编号。
- **做法**: ①`onFailure` 命中可重试传输错时，按本地时钟把这条**已经在线开始的**宫缩补成一条完整记录，
  起点用 `baseAtMs - elapsedBase * 1000`（= 用户按下开始那一刻），不是断网那一刻；
  ②把服务端那条会话 id 写进 `meta`（`pj_contraction_stale_session`），下次进页面**第一件事**是收尾它，
  收尾成功才允许 resume —— 顺序反了就会把旧会话当进行中接回来。
- **为什么不用 `action='end'` 收尾**: 那个接口用服务端 `now`，断网 3 分钟就等于给这条宫缩记 180 秒，
  直接污染当天的加权平均。宁可留 `~ --`（已知残留）也不能造假数据。
- **工具坑**: `adb shell input tap` 的 y 坐标**不能**按截图比例换算（截图 840 宽但纵向被压缩）
  —— 必须 `uiautomator dump` 拿真实 `bounds` 再算 center。本轮照截图估 2424 直接点空，
  真实值是 2307。首页工具卡位置随滚动变化，每次都要现 dump。

## L-205 「接口不支持」往往只是客户端没传参数：先去读那一条分支，再决定改不改服务端

- **Seen**: 1×（2026-12-19 第 141 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 判定「服务端不支持」之前，必须把那条分支的入参解析和 fallback 表达式读全；② append 表按 id 去重 push（`already-exists` 直接 applied 不更新），远端那条只做收尾改字段，本地绝不再写，本地只留 `{id, 秒数}` 的收尾凭据；③ 收尾只改服务端字段不够——当日 `daily_record` 由 `refreshSessionAggregate` + `rollup.syncContraction` 重算，本地不拉就还是旧数字，凡是「补写历史」的修复路径收尾成功后都必须 `requestSync()`。
- **症状**: 为给「断网前那条悬挂明细」收尾，一度断定设备端口没有「按指定时间结束」的能力，据此接受了 `~ --` 残留，把方案写成「要不要加 `PUT /contractions/:id`」等拍板。第 141 轮真去读 `routes/contraction.js` 才发现：服务端一直支持显式 `end_time`，只是客户端 `recordContraction` 只在 `action='manual'` 时塞。
- **根因**: 没读全那条分支的入参解析和 fallback 表达式（`toHmsLocal(end_time) || now`、`parseInt(...) || null` 这类最容易被扫读漏掉），凭一句话下结论，前后两轮都围着这个假前提打转。代价：一条 0 秒明细永久挂在两天，`contraction_count` 多算、`contraction_duration` 被 0 秒拉低。
- **证据**: 第 140/141 轮：客户端 `action=='end' && endTime != null` 也带 `end_time`；`closeStale()` 拿服务端 `start_time` + 本地秒数算 HMS，基准必须用服务端起点（用手机墙钟会因设备 GMT / NAS UTC+8 差 8 小时把 `end_time` 写到隔壁）；收尾成功后 `requestSync()`。本轮未附截图编号。
- **做法**: ①客户端 `action=='end' && endTime != null` 也带 `end_time`；②`closeStale()` 拿
  「服务端那条明细的 `start_time` + 本地秒数」算出的 HMS 发回去。**基准必须用服务端起点**，
  用手机墙钟会因为设备 GMT / NAS UTC+8 差 8 小时把 `end_time` 写到隔壁去。

## L-206 审计类工具别只比版本号：只比 `updated_at` 既会假阳也会假阴，必须先比内容

- **Seen**: 1×（2026-12-19 第 142 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 判定顺序改成先比内容、再看版本号：内容不同 → `stale`（红色，重新排队上传）；内容相同但版本号不同 → `drift`（灰色，「对齐版本号」只改本机那一列、不产生 op、不推送）；② 比内容要归一：跳过 `updated_at` / `created_at`，`null` / 缺失 / `""` 等价，数字按数值比（`62.40 ≡ 62.4`），嵌套对象按键排序后比；③ 「修数据」和「修判定」分开做，先实测现行写路径（在线 + 断网各一次）确认 outbox 该有条就有、联网 applied、服务端逐字段一致，才敢下结论；④ 新动作「对齐版本号」写本地库跟「巡检只读」设计冲突，属必须写进 UI 说明与 README 的例外，文案只能写纯文本（Compose `Text` 不解析 Markdown）。
- **症状**: 数据对账（`sync/Audit.kt`）原本只拿本地 `server_updated_at` 跟服务端 `updated_at` 对等，不等就报「本地改过、却没进上传队列」；第 121 轮按这个口径报出 `dr-efaf99…`，点「重新排队」制造出一条左右两份内容完全一样的冲突。
- **根因**: 假阳：推送 applied 后本地没拿到新版本号、或对方写了一次又改回原值 → 版本号不同、内容相同，点重新排队服务端因 base 旧判冲突，两边一模一样没法选。假阴（更危险）：本地改了、没入队，而服务端此后也没动过 → 两边版本号相同，永远不会出现在巡检结果里，正是这个检查最该抓到的情形。
- **证据**: 第 121/142 轮：`pull` 本来就下发整行，NAS 整行留成 `bodies[table][id]`，零额外请求；先内容后版本判定，stale 重新排队、drift 对齐版本号；归一跳过时间戳、null/空等价、数值比、嵌套排序。本轮未附截图编号。
- **做法**: `pull` 本来就下发整行，顺手把 NAS 整行留成 `bodies[table][id]`，零额外请求。
  判定顺序改成「**先比内容，再看版本号**」：内容不同 → `stale`（红色，重新排队上传）；
  内容相同但版本号不同 → `drift`（灰色，「对齐版本号」只改本机那一列、不产生 op、不推送）。

## L-207 同一份响应里可能藏着两个钟：一个是游标用的 UTC，一个是给人看的墙钟

- **Seen**: 1×（2026-12-19 第 143 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 判断「服务端给的是哪个钟」不能只看字段名，去库里对 `created_at`（UTC）与 `start_time`（本地）就能验证；② 时间校准的兜底必须存在但不显眼——没校准过（新装机、从没联网）只能按设备钟写，不要报错也不要假装正确，校准一次后落库长期有效；③ 「网络恢复了」和「这次会话改用在线路径」是两件事，探活只换横幅、中途不换路，否则一次会话被拆成服务端一条 + 本地一条，时长次数都得重算；想回在线态只允许在「下一次开始」且本地无待落库数据时切换；④ 给人看的时间都用墙钟那个，给同步游标用的时间不能被显示逻辑改写。
- **症状**: 排查「同一天的宫缩在网页端一个显示上午、一个显示凌晨」：`/sync/state` 的 `server_time` 来自 SQLite `datetime('now')`（UTC），而各路由写 `start_time` / `end_time` 用 Node `new Date().toTimeString()`（NAS 本机时区）；手机离线建的明细差 8 小时，跨零点时 `session_date` 还会落到前一天。
- **根因**: 客户端拿 `server_time`（UTC）去当「NAS 现在几点」用；同一个响应里 `server_time` 与业务时间戳可能分别来自 SQLite 与 Node，两个时区。
- **证据**: 第 143 轮：`state()` 与 `pull()` additive 加 `local_time = nowLocalTs()`（本地墙钟）；客户端新增 `ServerClock`，偏移存 `meta.clock_offset_ms`，`hms()` / `dateStr()` 输出 NAS 口径；校准来源三处（`state.local_time`、建会话响应 `start_time`、巡检/pull），偏移超 ±24h 一律拒绝；巡检卡「服务端时间」改用 `local_time`。本轮未附截图编号。
- **做法**: 服务端在 `state()` 与 `pull()` 里 additive 加 `local_time = nowLocalTs()`（本地墙钟），
  并在注释里写清「`server_time` 是游标用的 UTC，`local_time` 才是 `start_time` 那种墙钟」。
  客户端新增 `ServerClock`：偏移存 `meta.clock_offset_ms`，`hms()` / `dateStr()` 输出 NAS 口径；
  校准来源有三处 —— `/sync/state` 的 `local_time`、建会话响应里的 `start_time`（零额外请求）、
  巡检/`pull`。偏移超 ±24h 一律拒绝，宁可不校准也不写歪。

## L-208 「深色下能不能看清」不能靠眼睛判断：固定淡底 + `primary` 文字会被暗两次

- **Seen**: 1×（2026-12-19 第 144 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 凡是要压在 `Pj.c(<固定淡色>)` 上的字，都该像 `CkAttnInk` / `bannerInk` 这样给一个专用色，不要复用 `primary`；② 深色验收要落到数字：截图裁到元素区域 → 取众数当底色 → 取「与底色差异最大」那一簇当字色 → 算比值；③ 想验证「服务端时钟导致的跨零点」这类场景，改设备时钟是无效的（偏移量由同一台设备钟校准出来，改完一起漂），加上 append 表无删除接口，只能做代码级双向核验并明确记 Not run；④ 为测「老服务端没有某字段」而临时改服务端，必须用环境变量开关（`PJ_LEGACY_NO_LOCAL_TIME`）+ 验完立刻还原并重启，还原后对一遍源码与返回体；⑤ `.ps1` 里不要写中文参数默认值（PowerShell 5.1 按 ANSI 读 UTF-8 会把中文读成乱码，`Select-String -Pattern $pattern` 永远匹配不到）。
- **症状**: 补拍深色主题下的「网络已恢复」横幅：肉眼看截图觉得「粉字压在暗粉底上还行」，按 WCAG 取样一算——底色 `#FFF5F7` 被 `Pj.c()` 折成 `#2A1E2D`（L≈0.017），文字用 `MaterialTheme.colorScheme.primary`（深色档 `#C9567E`），对比度只有 4.03:1；浅色那侧同样不达标（4.32:1），12sp 小字要求 4.5:1。这条横幅恰恰是「网断了、数据只在手机上」的提示，全页最该被看见。
- **根因**: 「固定浅底 + 主题色文字」最容易掉对比度：底被换算层压暗一次、文字色本身又是深色档的暗色，两头一起变暗。
- **证据**: 第 144 轮：`Palette.kt` 加 `Pj.bannerInk`——亮 `#B23C72`（实测 5.20:1）、深 `#F0A6C8`（实测 8.23:1），两处离线横幅（胎动 / 宫缩）改用它；脚本 `.verify/<round>contrast2.py`（先 `Counter` 找底色，再按距离筛前景）。本轮未附截图编号。
- **做法**: `Palette.kt` 加 `Pj.bannerInk` —— 亮 `#B23C72`（实测 5.20:1）、深 `#F0A6C8`（实测 8.23:1），
  两处离线横幅（胎动 / 宫缩）改用它。给「固定底色块里的文字」单独一档 ink，不要去复用 `primary`。

## L-209 跨零点的「时:分:秒」不能按字符串排序：一处字典序，三处结果全错

- **Seen**: 1×（2026-12-19 第 145 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 修排序只修「显示」不够，凡是用「排序后的第一位 / 最后一位」做业务判断的地方（第一条不算间隔、最后一条当间隔基准），改排序后要顺着这个模式把调用点全找一遍；② 假时钟 preload 能把服务端推到 23:5x 造现场，但设备签名会被挡住——`X-PJ-Ts` 取 `System.currentTimeMillis()`，服务端容差 ±300s，服务端钟一挪就全 401，脚本要自己用同一 shift 平移 ts；真机 `ro.build.type=user` 改不了 `date`，跨零点只能靠手动补记显式时间造；③ 手动补记的时间选择器里，输入框真实 bounds 是字段框而不是标签文字，`uiautomator dump` 后要取「数字值」那一行的 center；④ 跨天数据落在哪一天，要拿加权反算去验，不能只看单条明细对不对。
- **症状**: 跨零点宫缩会话明细里同时有 `23:57:00` 和 `00:00:30`，服务端 `routes/contraction.js` 一直用 `String(toHmsLocal(x)).localeCompare(...)` 排序——字典序 `'0' < '2'`，午夜后那段被排到最前面。连带三处结果全错：明细接口返回顺序乱；`start`/`manual` 取 `doneRows[last]` 当间隔基准取到 23:5x 那条，间隔算成 380 秒（真值 175）；`refreshSessionAggregate` 用 `i===0` 判断「第一条没有间隔」，排在第一的其实是午夜后那条，少累加一次间隔，`avg_interval` 从 173 变 380。
- **根因**: 「时间」在这套库里存成 `HH:MM:SS` 字符串，任何 `ORDER BY` / `localeCompare` / `sortedBy { it }` 都是错的；排序前必须知道这一天从哪儿开始（会话锚点），否则 00:0x 永远排在最前。
- **证据**: 第 145 轮：`hms-time.js` 加 `hmsToSeconds` / `hmsOrderKey(value, anchor)`，以会话自己的 `start_time` 为 0 点、早于锚点 +86400；`contraction.js` 抽 `sortBySessionClock(rows, anchor)`，四处替换（`refreshSessionAggregate` 先查会话 `start_time` 当锚点、`start` 的 `doneRows`、`manual` 的 `allRows`、`GET .../contractions`）；跨零点会话归起始日 `count 11 / duration 41 / interval 0.7`，与 7 个会话按次数加权反算 41.35 一致。本轮未附截图编号。
- **做法**: `services/hms-time.js` 增加 `hmsToSeconds` / `hmsOrderKey(value, anchor)`：以**会话自己的
  `start_time`** 为 0 点，早于锚点的时间 +86400 —— 这与既有 `analysis` 接口里
  `ts < sessionStartTs => +24h` 是同一个口径。`routes/contraction.js` 抽 `sortBySessionClock(rows, anchor)`，
  四处替换：`refreshSessionAggregate`（先查会话 `start_time` 当锚点）、`start` 的 `doneRows`、
  `manual` 的 `allRows`、`GET .../contractions`。

## L-210 同一个「跨零点」前提，换个表就换一种坏法：宫缩错在排序，胎动错在「算不出就不算」

- **Seen**: 1×（2026-12-19 第 146 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 「跨零点」不是一个 bug，是一类 bug：排序型（宫缩明细/间隔）、区间判定型（胎动时长）、归属型（`session_date` 落在起始日），修完一处要顺着时间段再扫一遍所有用 `start_time`/`end_time` 的地方，包括「算不出来就跳过」的分支；② 凡是有 `>= / <` 门槛的时间差计算，都要问一句「跨零点时会怎样」；③ 不能靠改副本库文件造现场——SQLite 在服务端开着 WAL 时外部 `sqlite3` 写入会被服务端页覆盖，要走真实存在的写入路径；④ 有上限的业务规则要用两条数据验：跨零点（应算 5 分钟）与超长（15 小时，应判 null），只验第一条把上限写成无穷大也照样通过；⑤ A/B 要「同 payload、同库、只换代码」，两个日期必须都是干净日期。
- **症状**: 胎动跨零点会话（23:58 开始、00:03 结束）整列没有：`daily_record.fetal_movement_duration` 缺失，记录页「胎动 N 次」后面没有「· Xmin」、统计页该段空白、CSV 该列为空、记录页明细写「未计时」；一天里只要有一次跨零点会话，求和就少这一次。三处都静默返回 null，日志、类型检查、构建全都发现不了。
- **根因**: `services/daily-rollup.js` 有三处写 `b >= a` 才认这段时长——`summarizeFetalMovement`、统计曲线 `getDailyRepresentative`、记录页明细 `getSessionDetail`；`b < a` 三处一律 `null`。`if (b < a) return null` 这种「防御式跳过」最危险，它让错误变成空白而不是错误值。
- **证据**: 第 146 轮：抽 `sessionSpanSeconds(startHms, endHms)`：`b >= a ? b - a : b + 86400 - a`，再按业务上限挡掉「忘了点结束」的会话（胎动取 12 小时）；三处调用点统一换成它，不再各写一遍 `b >= a`；跨零点 5 分钟与超长 15h 两条数据验。本轮未附截图编号。
- **做法**: 抽 `sessionSpanSeconds(startHms, endHms)`：`b >= a ? b - a : b + 86400 - a`，
  再按业务上限挡掉「忘了点结束」的会话（胎动取 12 小时：标准是一天三次各 1 小时，真人不会连续数半天）。
  三处调用点统一换成它，不再各写一遍 `b >= a`。

## L-211 「客户端传什么就信什么」的兜底顺序，会在客户端自己判错时把错误固定进数据

- **Seen**: 1×（2026-12-19 第 147 轮真机/接口验证）
- **状态**: OPEN
- **判据**: ① 服务端凡是「既能自己判、又接受客户端声明」的字段（媒体类型、时间、编码、单位），默认顺序必须是自己判 > 客户端声明 > 默认值，把客户端放第一位等于把校验删掉；② Android `ContentResolver.getType()` 对系统 picker / 下载目录的文件经常返回 octet-stream 或空，App 侧 `mime.startsWith("video/")` 天生不可靠，判断依据优先文件名后缀，MIME 只当补充；③ 类型判错的表现是「降级」而不是「报错」，图片分支对所有文件都能跑（缩略图退回原文件），没有任何异常日志，凡是「多分支按类型走」的地方分支走错往往全程静默，要么落库后回读比对一次，要么在分支入口打一行「按 X 类型处理」；④ A/B 同文件、同表单、只换代码，用 MIME 正确的文件永远测不出这个 bug；⑤ 修完别只看库里的字段，要看落盘目录，`media_type` 与 `photos/album` vs `media` 是同一份判断的两个投影。
- **症状**: App 端 `PendingFile.isVideo = mime.startsWith("video/")`，系统 photo picker 从「下载」目录取 `.mp4` 时常常只给 `application/octet-stream` ⇒ 视频被当图片上传 ⇒ `media_type=image` ⇒ 文件落进 `photos/album/` 而不是 `media/`、库里记成图片、走图片缩略图分支（mp4 解不出帧）⇒ 网页端 `<img>` 裂图、App 显示占位块。文件本身完好、能播，两边都看不出「哪里错了」，只看到「图坏了」。
- **根因**: `routes/photo.js` 收单写 `const finalMediaType = reqMedia || detectedType`，客户端表单里的 `media_type` 优先于服务端按扩展名 / MIME 自己判出来的类型；服务端明明有 `_detectMediaType()` 和 `_isAllowedMedia()`，却在最后一步把裁决权让给了客户端。
- **证据**: 第 147 轮：新增 `_resolveMediaType(filename, contentType, clientValue)`，顺序 `_detectMediaType(扩展名)` → `video/* | image/*` 的 MIME → 最后 `clientValue`，只有扩展名和 MIME 都判不出（分块收尾那种无扩展名 + octet-stream）才听客户端。2.8MB mp4 + 表单 `media_type=image`：旧代码得 `image` 落 `photos/album`（bug 复现），修复版得 `video` 落 `media`。本轮未附截图编号。
- **做法**: 新增 `_resolveMediaType(filename, contentType, clientValue)`：
  `_detectMediaType(扩展名)` → `video/* | image/* 的 MIME` → 最后才 `clientValue`。
  只有「扩展名和 MIME 都判不出来」（分块上传收尾那种无扩展名 + octet-stream）才听客户端的。

