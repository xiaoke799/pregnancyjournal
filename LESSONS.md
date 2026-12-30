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

- **Seen**: 4×（2026-12-10 14:29 闸门，红灯只有 `/merge + PJ_DRY_RUN=1` 两格，`mock 请求轨迹: []`，stderr 是 `fetch failed`，39 通过 / 2 失败；2026-12-11 16:00 / 14:28 两次；2026-12-27 17:35 全量回归「斜杠命令离线端到端」陌生人点踩 reaction 两次 `fetch failed`、`mock 请求轨迹: []`，49 通过 / 2 失败）
- **状态**: PROMOTED → `docs/code-standards.md#CS-46`（护栏仍在 `tools/ci/e2e-command.js`：`probeTcp` 预检 + `ENV_TRANSIENT` 计数 + 零请求换端口重试 ≤2 次）（新增 10 条「假 API 预检可达」）+ `ENV_TRANSIENT` 计数；2026-12-27 改为零请求 + 传输错误时**换新端口**重试最多 2 次（间隔 300ms/600ms），`gh.js` 的 fetch 异常补带 `cause.code/message`；持续失败反例仍 49/2 判红
- **判据**: ① 每格先 TCP 握手预检，不过就单独红「假 API 预检可达」并写明「环境问题，不是产品行为」；
  ② 预检过 + 零请求 + 连接错误 ⇒ 记 `ENV_TRANSIENT` 并**仅在零请求时**重试（零请求=无副作用，重试安全）；原端口单次重试不够 —— 2026-12-27 两次都失败，故需 `mock.relisten()` 换新端口 + 递增间隔，且最多 2 次；
  ③ 重试仍零请求 ⇒ 按真红处理。确定性产品 bug 重试后照样红，不会被重试放过。
- **症状**: 红的位置在业务断言上（「仍然做了判定（发了 GraphQL）」「正常退出」），看起来像 dry-run 逻辑坏了；
  7 次复跑都不复现，gate 一直绿 —— 于是它长期挂在「根因未定位」的 Not run 里。
- **根因**: `fetch failed` 只有一种含义——连不上。故障注入（子进程指向死端口）证明：真链路不通时**几乎所有场景一起红**；
  只有一格红 + 其他格用同一种 mock 都正常 ⇒ 是那一个子进程的链路瞬断（本机端口/负载），不是合并逻辑错。
  旧日志把环境失败和产品失败混在同一个断言名里，读的人只能猜。
- **证据**: 三条故障注入 —— 摘掉 dry-run 闸门 → 40/1，红在「dry-run 下没有调用合并接口」且轨迹含 `PUT …/merge`（证明断言有效）；
  指向死端口 → 每格打 `[ENV]` 标签、`ENV_TRANSIENT` 递增、重试后仍红（证明重试不掩 bug）；还原后 51/51 全绿。
  2026-12-27 故障注入（预加载脚本只让「陌生人」子进程的 fetch 失败）：首次失败 → `ENV_TRANSIENT=1` + 换新端口重试 → 51/0；改成持续失败 → 两次 `[ENV]` 重试后仍 49/2 / exit 1（证明新重试不掩盖产品 bug）。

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
- **证据**: 第 134 轮 `r134-s2-planset.png`（计划日 2026-12-29）、`r134-s5-nasvol.png`（`/vol1` 里的 `r134-nas.jpg`）、`r134-s6-nasimport.png`（导入成报告 + 缩略图）、`r134-s8~s10`（三条导出）、`r134-audit.png`（251/251/0）；导出产物 `.verify
134-keepsake.pdf`（11 页）、`r134-reports.zip`（7 条目，含跨档案 `005-c.png` / `006-c.png`）。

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


## L-212 同一个 DELETE，两条代码路径：业务路由有副作用，同步 push 只删主行

- **Seen**: 1×（2026-12-19 第 148 轮副本库 A/B + 真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① 一个实体有「业务接口」和「同步接口」两个删除入口时，副作用（子表行、磁盘文件、去重引用）必须收敛到**一个**函数，两个入口都调它，否则早晚一边有、一边没有；② `ON DELETE CASCADE` 在「内存库 + `db.export()` 落盘」这种架构里不可信（导出重建连接会重置 `PRAGMA foreign_keys`），所以级联只剩应用层一条路，更要集中；③ 光删文件不行，还要判「有没有别人在引用」——照片去重要先 `otherRefCount`，日记插图要先扫其它日记正文；④ 有副作用的删除，日志必须打出副作用的条数（「连带删掉 N 条」「连带清掉 N 张」），否则事后无从核对；⑤ 缺陷会在真实数据上留下「孤儿行」，一旦发现孤儿，先查它是本轮造的、还是历史咬过的——历史孤儿说明这个问题已经悄悄丢过数据，比新复现更值得记。
- **症状**: 手机端删一个用药方案 / 一篇带图日记，网页端和 App 都显示删掉了，但 NAS 上 `dose_checkin` 里留着永远没人认领的打卡行，`photos/diary` 里留着图片文件而且 URL 照样能打开。没有报错、没有日志，只有对账或导出时才看出来。
- **根因**: `services/sync.js` 的 push delete 分支只做 `DELETE FROM <table> WHERE id`，而业务路由各写了一套副作用（`routes/dose-plan.js` 删打卡、`routes/diary.js` 按 `<img src>` 清盘、`routes/checkup.js` 清三张子表 + 文件、`routes/photo.js` 判共享再删文件）。App 的 `Repository.deleteDosePlan` / `deleteDiary` 走的是 outbox push，正好绕开了带副作用的那条路。
- **证据**: 第 148 轮：副本库（旧代码）push delete `dose_plan` 后 `dose_checkin` 残留 4 条、其中 2 条孤儿；push delete `diary_entry` 后 24,902 B 的插图仍在盘上且可 URL 打开。修复版副本库：`连带删掉 1 条打卡记录` / `连带清掉 1 张插图`，照片级联删的两个文件都消失、指向原库的两条旧照片文件未被误删。真实 7801：日记 push delete 后 `photos/diary` 归零。真机：App 内建 `R148plan` + 打卡 → 点删除 → 服务端方案消失、`dose_checkin` 5→4、日志 `连带删掉 1 条打卡记录`（截图 `r148-s6` 打卡态 / `r148-s8` 删除后）。真实库里 12-18 那条孤儿打卡是本缺陷历史上的真实痕迹。本轮未附单独截图编号（沿用 `r148-s*`）。
- **做法**: `services/sync.js` 新增 `_cascadeDelete(table, row)`，删除分支 `SELECT updated_at` 改 `SELECT *`、`DELETE` 后调它：`dose_plan` 删 `dose_checkin` 并记条数、`diary_entry` 调 `diaryImages.cleanupUnused`、`prenatal_checkup` 清 photo/report 文件 + 三子表、`pregnancy_photo` 先同步版 `otherRefCount` 判共享再删原图/缩略图。`services/diary-images.js` 把 `routes/diary.js` 的私有 `_cleanupDiaryImages` 搬成 `cleanupUnused(db, names, exceptId)` 并导出，业务路由改成一行委托 —— 一处实现两个入口。

## L-213 服务端早就声明好的能力位，客户端不读就等于没有——而且「读一次」还得是懒加载

- **Seen**: 1×（2026-12-19 第 149 轮真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① 协议里 `capabilities` 这类「服务端声明、客户端照做」的字段，接之前先在客户端 `grep -i capabilit` 一次，命中 0 就说明整块没接（本轮连 `supports_delete` / `epoch` 都没读过，只是没人查）；② 能力位不能只在一个角落（设置页体检 / 端点学习）里写——新装机、没同步过的手机那个字段是空的，功能会静默走老路，本轮就这么白传了一次 5.4MB；要做成「用之前先 `ensure*Caps()`，只查一次、失败按不支持处理」；③ 有 409 + `data:{offset}` 这类「服务端告诉你从哪继续」的接口，客户端必须读 body 而不是只看状态码（`ApiException` 要把 `data` 带出来）；④ 「能不能续传」这种状态要按内容指纹（sha256）落盘，别按文件名/时间，且成功/失败都要在 `finally` 里清；⑤ 断点续传在真机上几乎无法手掐（5.7MB 传 0.2–2 秒），要用协议侧造现场（服务端先收一半 → `force-stop` → 注入 prefs → 重传同一文件），否则永远只有「代码写了」没有证据。
- **症状**: 三个上传口子（相册 / 日记插图 / 产检报告）一直整包 `multipart`，一个 5.7MB 的图断一次就从 0 重来；NAS 上 `GET /sync/state` 早就返回 `upload.chunked { init, chunk, status, complete, abort, finalize_header, chunk_size: 4194304, resume }`，客户端一次都没读。补完代码第一次装机仍然走 multipart，因为能力位只由「设置页体检」写入，新装的手机是空的。
- **根因**: (1) `ApiClient.uploadFile` 只有 multipart 一条路，签名摘要也只为它设计（`multipart:<len>:<sha>`）；(2) `Prefs.applyUploadLimits()` 的调用点只有 `SyncEngine.checkServer()` 与 `learnEndpoints()`，两者都不在「上传」这条路径上；(3) `ApiException` 不带响应体，409 的 `offset` 拿不到，续传只能重头。
- **证据**: 第 149 轮：`ensureUploadCaps()` 懒加载 + `chunkedUpload()` 后，相册 5,702,368 B 落盘 sha256 `44a91c48…089c` 与源文件一致；日记插图 2,219,203 B、产检报告 5,702,368 B 同样走 `分块会话已创建 / 校验通过 / 已交付给业务接口`；跨进程续传：服务端先收 4,194,304 B → `force-stop` → 注入 `upload_resume_<sha>` → 重传同一图，logcat `续传：已收 4194304/5702368 字节（51c661b3-…）`，服务端补齐后 `校验通过 size=5702368`，prefs 里续传键被清、只剩 `upload_chunk_size=4194304`。上限 fail-fast：6MB→`413 该口子最大 5MB`、110MB→`413 最大 100MB`。截图 `r149-s7`、`r149-s11`、`r149-s12`。
- **做法**: `ApiException` 加 `dataJson`（非 2xx 时填 `obj.data`）；`uploadFile` 先算 sha → `ensureUploadCaps()` → `>= 1MB && 支持` 走 `chunkedUpload`（`GET /uploads/:id` 取 offset → 循环 `PUT` → `complete` → 带 `X-PJ-Staged-Upload` 打业务接口 → `finally` 清续传），`403/404` 静默退回 multipart 兼容老服务端；`Prefs` 加 `chunkSizeBytes` / `chunkedUploadSupported` / `uploadResumeId(sha)`，在 `applyUploadLimits` 里从 `upload.chunked.chunk_size` 收，配对/解绑时清空。

## L-214 「没有合适的测试素材」往往只是没找对造素材的地方——先问被测平台自己会不会产

- **Seen**: 1×（2026-12-19 第 150 轮真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① 一条链路连续几轮记成 Not run，先分清是「代码没写」还是「拿不到输入」；后者要专门开一步去造输入，否则会一直挂着；② 造输入优先用**被测平台自带的能力**（Android `screenrecord`、服务端自己的导出 / 备份、App 自己的写路径），比自己拼字节可靠得多；③ 拼出来的「假素材」要不得——随机字节的 40MB `.mp4` 让系统 picker 卡在「正在核对信息…」，白等两轮；④ 造素材时要盯**码率与画面复杂度**：静态画面 30 秒只有 386KB（编码器压得太狠），必须制造运动（快速刷屏 / 切页）才上得去；⑤ 「小文件能过」不等于「大文件能过」：分块、续传、类型判定、落盘目录这几件事只有跨过阈值（4MB）才会暴露。
- **症状**: 第 149 轮接了分块上传，图片三条口子都验了，但视频一支连续挂 Not run —— 手头视频 2.8MB / 102KB 都单块就传完，唯一的 40MB 文件是随机字节拼的假 mp4，选中后 picker 永久卡在「正在核对信息…」（`r149-s8/s9` 两张帧就是它）。
- **根因**: 把「没有大视频」当成了环境限制（本机无 ffmpeg、无法转码），而没有去想「设备自己能不能录」。
- **证据**: 第 150 轮：`screenrecord --bit-rate 20000000 --time-limit 120` 起在后台，期间每 0.8s 上下甩两次列表 + 跳 tab，45 秒 `pkill -INT` 收尾 → 18,292,647 B、`ftypmp42` 合法 mp4 → App 内 5 块分块上传 → 服务端 `校验通过 size=18292647`、`media_type=video`、落 `media\2026\12\eb55dfe8….mp4`、sha256 一致 → 播放 `00:09 / 01:01` → 删除确认「删除这段视频？」→ 文件消失（截图 `r150-s2/s3/s4`）。
- **做法**: 需要大文件素材时先翻被测平台的「自产」能力：Android 用 `screenrecord`（必须制造画面运动），服务端用导出的 zip / CSV 放大多倍，App 用批量写路径堆数据。造完先验文件头（`ftypmp42`）与能否被系统索引（`MEDIA_SCANNER_SCAN_FILE` 广播），再丢给业务链路。

## L-215 拦下一条「用户以为已经生效」的删除，光在 push 侧不发是不够的——pull 会把它原样插回来

- **Seen**: 1×（2026-12-19 第 151 轮真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① `op:'delete'` 这类「负向意图」，客户端必须读服务端能力位（`supports_delete`）再决定发不发；默认值要 **fail-closed**（不知道就当不支持），因为老服务端把 delete 当 upsert 收下的后果是**删了又长回来且零报错**；② 「拦下不发」只做了一半 —— 本地那行已经被 UI 删掉、outbox 又标成 `error`，如果 `hasPending()` 只认 `pending/conflict`，下一次 pull 就把服务端那行插回来，用户看到的现象跟没修一样；所以 `error` 的 delete 必须继续算「本地有未交付意图」；③ 判断「本地未提交」的谓词（`hasPending`）是全工程共用的（pull、全量对账、改挂档案都走它），改它之前要先想清楚反向影响：`error` 的 **upsert** 不能一起算进来，那种 payload 服务端已经明确拒收，挡住 pull 只会让手机永远停在错数据上；④ 失败项必须给出路（重发 / 丢弃），并写清「为什么没发出去」，否则用户只会看到一条永远删不掉的行；⑤ 验这种「能力位缺失」的场景不能靠等服务端降级——直接改本地 prefs（`caps_known` / `supports_delete`）注入老版本形态，比找一台老 NAS 现成得多。
- **症状**: `GET /sync/state` 顶层长期有 `supports_delete: true`，客户端从没读过；老 NAS 上手机删行 → push 的 delete 被当 upsert 收下 → 下次 pull 又拉回来，界面「删了又自己长回来」，同步卡一片绿、无任何报错。补了闸门（不支持就一条 delete 都不发）之后第一次真机反向验证**仍然看到行回来了**，因为 pull 判「有没有本地未提交改动」时没把 `error` 的 delete 算进去。
- **根因**: 「不发出去」和「本地不要再被覆盖」是两件事，闸门只做了前一件；`SyncStore.hasPending()` 的语义是「等 push 或等选版本」，`error` 天然被排除在外，而 `error` 的 delete 恰恰仍然是一个未完成的用户意图。
- **证据**: 第 151 轮：prefs 注入 `caps_known=true / supports_delete=false` → App 删方案 `R151plan`（NAS `dp-9dfbb07a…`，库 4 条）→ outbox 那条 `dose_plan delete` 标成 `error`、原文「当前 NAS 版本不支持删除同步，这条删除没有发出去（NAS 上还有这条数据）」；`GET /dose-plans` 仍 4 条（确实没发）。修 `hasPending` 之前：本地 `dose_plan` 又变回 4 条；修之后重新删一遍：本地 3 条、页面只剩叶酸 / r109dose / 优甲乐（`r151-s6-blocked.png`）、失败卡「没传上 NAS 的改动（1）」+ 原因 + 丢弃（`r151-s7-failcard.png`）。还原 `supports_delete=true` → 「重发 1 条没传上去的提交」→ `outbox 0`、NAS 3 条、本地 3 条。
- **做法**: `Prefs.applyServerCaps()` 收 `capsKnown` / `supportsDelete`（默认 false）；`SyncEngine.pushAll()` 首行 `blockDeletesIfUnsupported()` 把 delete 逐条 `markOpFailed(...,"error",MSG_DELETE_UNSUPPORTED)` 且不发送；`SyncStore.hasPending()` 改成 `state IN ('pending','conflict') OR (state='error' AND op='delete')`，`pendingKeys()` 同口径；`syncBlocking()` 在 `learnEndpoints()` 后补 `api.ensureServerCaps()`，保证闸门在 push 前拿到答案；设置页把「分块上传 / 删除同步」两个能力位与失败原因都摆出来。

## L-216 断网队列的「字节对得上」不等于「链路对」——大文件那条要把 mime / media_type / 分块 一起验

- **Seen**: 1×（2026-12-19 第 152 轮真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① 「照片能断网补传」不能推出「视频也能」：视频这条多三件事——**必走分块**（>4MB）、**mime 由系统 picker 给**、**`media_type` 由客户端自己带**，任一处错就变成「传上去是张图」或「补传被判 4xx 丢掉」，而用户以为视频已在 NAS 上；② 队列里的 `payload.bin` 要逐字节核（`wc -c` 对源文件大小 + 落盘后 `sha256` 对源 sha256），只核「队列里有文件」等于没核；③ 系统 Photo Picker（`ACTION_GET_CONTENT` 在 Android 13+ 落到它）对部分文件只回 `media id` 当文件名（`OpenableColumns.DISPLAY_NAME` 也可能给 `866.mp4`），要当成已知退化处理，别把它原样展示给用户；④ 断网用例里「恢复网络后是否自动补传」要掐表：本轮 12 秒内自己发起，不需要点任何按钮，这才叫验证了自动重试；⑤ 大文件样本优先从磁盘 `push` 进媒体库再 `MEDIA_SCANNER_SCAN_FILE` 索引，比现录稳；用完记得删文件**和**媒体库行（否则下次 picker 里还躺着一个幽灵）。
- **症状**: 前几轮视频只验了「在线分块上传」，断网队列那条一直 Not run。本轮真跑：飞行模式从相框选一段 18MB mp4 → 队列卡写「866.mp4 · 17.4 MB」（`866` 是媒体库 id，不是文件名，网页端 `<input type=file>` 拿到的是真名）。
- **根因**: (1) 队列/补传共用照片代码，`mediaType` 靠 `PendingFile.isVideo` 推导、`mime` 靠 `contentResolver.getType`，这两条组合没在视频上跑过；(2) 文件名直接取 `OpenableColumns.DISPLAY_NAME`，没有对「纯数字 id」做兜底，而这一支只在 Photo Picker 上出现，网页端永远看不到。
- **证据**: 第 152 轮：`payload.bin` 18,292,647 B、meta `media_type=video / mime=video/mp4 / 孕 26 周`（`r152-s1-queued.png`）；关飞行模式 12 秒内自动 `POST /uploads` → 5 块 `PUT` → `校验通过 size=18292647` → `POST /photos` `media_type=video`、落 `media\2026\12\db29db9b….mp4`，源与落盘 sha256 同为 `d7e6f4bd…818a6a`；页头「共 2 张照片 · 1 段视频」（`r152-s2`）、播放 `00:23 / 01:01`（`r152-s3`）、删除后磁盘归零（`r152-s4`）。修名后重选同一段，弹窗变「视频_12-19_1249.mp4 · 17.4 MB」（`r152-s5`）。
- **做法**: `ui/AlbumScreen.kt` 加 `friendlyPickName(raw, isVideo)`：主名全数字时合成 `视频_MM-dd_HHmm.<原扩展名>`（扩展名必须保留，`uploadExt()` 与 `photo.<ext>` 靠它），`addPicked()` 统一过一遍；断网视频验证按「入队字节 → meta 字段 → 恢复网络自动补传 → 落盘 sha → 页面页头 → 播放 → 删除」七步走完才算过。

## L-217 「下载原文件」是否对齐只有一条判据：拉回来跟 NAS 那份逐字节相同

- **Seen**: 1×（2026-12-19 第 153 轮真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① 导出原文件的验收标准只有一个 —— `adb pull` 回来算 sha256，跟 NAS 上那份逐字节相同；「能打开」「大小差不多」都不算。② 网页端的下载入口只出现在**预览失败**兜底里（`preview-fallback` 里那个 `<a download>`），App 别为了「方便」给健康图片也加按钮，那会变成两端功能不一致。③ 落盘必须进 `MediaStore.Downloads`（用户在「文件」App 里能找到），不是应用私有目录；同时写一半失败要回删刚 insert 的那行，否则「下载」里留下 0 字节文件，界面却已经报过「保存失败」。④ 大文件下载一律流式（`.part` + rename）：`getBinary()` 整段读进 `ByteArray` 在「单文件 100MB」上限前就是 OOM，而 OOM 是 `Error` 不是 `Exception`，`runCatching` 接不住、整页会崩。⑤ 视频那条 `photoDownloadTo()` 已经带线路回退 + `.part` + 进度，图片没有理由另写一份。
- **症状**: 「下载原文件 / 下载视频」功能一直在，但 README 连续三轮挂在 Not run：没人真的点过它、也没人比过落盘字节。第 153 轮点下去才发现：健康的图片在 App 里根本没有下载入口（与网页一致，属正确行为），可下载分支只在 70 B 破图那张上能触发；而图片分支当时用的是 `photoFile()`（整段进内存），只是这张只有 70 B 才没暴露。
- **根因**: 下载这条链路横跨三个外部契约（入口出现条件 / MediaStore 落盘 / 字节一致），任何一环都能「看起来成功」：toast 报了路径，文件也在，但字节可能是缩略图，或者只写了一半而没人回删。
- **证据**: 第 153 轮：12/13 的 70 B 破图（`7ba83780…`）→ 兜底屏「这个文件在这台手机上预览不了」+「下载原文件」（`r153-s1-preview.png`）→ toast「已保存到「下载/孕程记/孕程记_20261213_7ba83780.png」」、MediaStore `_size=70`（`r153-s2`）→ `adb pull` sha256 `A4BCD7B8…F3443` 与 NAS `5cb4eaa3….png` 相同；改成流式后装新包复跑，同样 70 B、sha 不变、`cacheDir` 无 `dl_*` / `.part` 残留（`r153-s6`）；顺带验到 `friendlyPickName()` 图片分支（`866.png` → 「照片_12-19_1344.png」，`r153-s3`）与一次真上传+删除回归（`/photos` 3→2、290,922 B sha 一致、`sync_row 276 / outbox 0`）。
- **做法**: `ui/AlbumScreen.kt` 的 `downloadOriginal()` 图片分支直接用 `app.api.photoDownloadTo()`；`ui/CheckupReports.kt` 的 `saveToDownloads()` 在 `try` 里写流、`catch` 里 `contentResolver.delete(uri, null, null)` 再 rethrow；验这种「导出类」功能一律按「入口是否在对的场景出现 → 落盘位置 → sha256 对原件」三步走。

## L-218 「老服务端」这条回退分支，用真老服务端反而验不到 —— 要造的是「能力位说支持、路由却不在」

- **Seen**: 1×（2026-12-19 第 154 轮真机 + 真服务端 + 7802 代理）
- **状态**: OPEN
- **判据**: ① 验一条「兼容降级」分支前先看**谁会触发它**：`applyServerCaps()` 在没有 `upload.chunked` 键时把 `chunk_size` 写 0，客户端根本不会去试分块 —— 所以真老 NAS 走不到 `403/404 → 整包 multipart` 这条回退，拿一台老 NAS 去验等于验了个空；② 能触发它的只有「prefs 还记着支持 / 反代吃掉 `/uploads` / 半截部署 / 换机没重配对」，造形态要用**只拦指定路由的代理**（其余字节原样转发真服务端），这样签名、鉴权、落盘全是真的，唯一被改的只有「这条路由不存在」这一件事；③ 改 App 的线路不要重新配对（会换 device_id/token，污染同步账），debug 包直接 `run-as` 改 prefs XML，`device_token / device_sign_key` 保持不动，HMAC 依然有效；④ 回退之后必须再核一次**字节完整性**（落盘 sha256 对源图），或者利用服务端的 `内容去重：复用…省 X MB` 反证「整包确实完整到达」；⑤ 403 要分清两种：代理只拦 `/uploads` 的 403 会回退成功，而真实 403（NAS 判来源不在内网）连整包也会 403，`isRetryableTransport()` 为 false → 按拒收处理、不留队列，这两种别混为一谈。
- **症状**: 「老服务端 403/404 → 整包 multipart」从第 149 轮起就挂在 Not run，README 连挂着「现有能力位只认 `upload.chunked`，真旧 NAS 下是否退回没人真验」。看上去是「缺一台老 NAS」，实际上缺的是一个**自相矛盾的服务端**（声明了分块能力、路由却 404）。
- **根因**: 能力位（`/sync/state` 的 `upload.chunked`）和路由（`/uploads`）是两套东西，客户端只信能力位。两套一旦不同步（NAS 降级 / 反代 / 半截部署），客户端就会撞在一条不存在的路由上；这条回退就是为这种「不一致」准备的，而不是为「版本旧」准备的。
- **证据**: 第 154 轮：代理日志 `拦下 POST /api/v1/uploads → HTTP 404` + logcat `分块上传不可用（HTTP 404），退回整文件上传` → 服务端 `POST /photos size=2219203` 200、落盘 `4edfa54c….jpg` 与源图 sha256 同为 `E943C7D2…D2C916`、`_thumb.jpg` 自动生成（`r154-s3-uploaded.png`）；改 403 再跑一次同样回退、命中 `内容去重：复用…省 2.1 MB`；删两张测试图后 `/photos` 回 2 条、`sync_row 276 / outbox 0`；还原 prefs + 停代理 + 重启 App，服务端日志 `GET /dashboard|/dose-today|/sync/conflicts 200`（`r154-s7-settings.png`）。
- **做法**: 起 `.verify/<round>-proxy.js`（模式从 `r154-mode.txt` 每请求读一次，404/403/off 随时切），App 三个地址 prefs 指过去；验完**先还原 prefs 再停代理**（顺序反了会让 App 对着死地址重试、白刷一轮 `markUnreachable`）；结论写进 README 时把「这条分支正常环境碰不到」讲清楚，否则下一轮又会有人拿真老 NAS 去验。


## L-219 原生 Toast 不是「提示」的通用容器 —— 决定成败的那句结论必须落在可滚动正文里

- **Seen**: 1×（2026-12-19 第 155 轮真机 + 真服务端）
- **状态**: OPEN
- **判据**: ① 原生 `Toast` 只排 2 行（`LENGTH_LONG` 也就 3 行），任何「文件名（原因）」拼接都会在第二行就被截掉并吞掉尾部的结论；② 判断一条错误文案是否可用，看的是**结论那半句**在不在屏幕上（例：`这些文件没有被存到手机上（服务端明确拒收）`），不是看「有没有报错」；③ 需要用户据此做选择的失败，正文进可滚动容器（弹窗 / 卡片），Toast 只留一句「原因在 X」指路；④ 对照网页端：`naive-ui` 的 `message.error` 会换行且能挂更久，所以「网页文案写得长」在手机上天然不等价。
- **症状**: 第 155 轮 403 真跑，弹窗还开着、失败那张也留在选择里，但截图里 Toast 停在「有 1 个没传上去：照片_12-19_1543.png（NAS 拒绝了这次访问（来源不在内网…」——「没有被存到手机」和「换成 JPEG/PNG」这两段处置建议一个字都没出现。这条文案从第 79 轮就写好了，一直以为「已经说清楚了」。
- **根因**: 提示渠道选错。第 79 轮修的是**文案内容**（把「已留在待传列表」整改成两类分开说），渠道仍是 `Toast`；内容变长之后渠道就装不下了，而截图验收当时只截了「有报错」的帧。
- **证据**: 修前 `r155-s2-403toast.png`（尾部 `…`）；修后 `r155-s4-403both.png` 弹窗底部红色内联块把整句显示完整（`有 1 个没传上去：…。这些文件没有被存到手机上（服务端明确拒收），换成 JPEG / PNG 或从下方列表里去掉后再传`）。
- **做法**: `ui/AlbumScreen.kt` 的 `UploadDialog` 加 `errorText` 状态，失败时把完整 `detail` 画进弹窗（`CkDanger` 8% 底 + 圆角 10），`onDone` 只传「有 N 个没传上去，原因在弹窗里」；`addPicked()` 与每次点「上传」时清空，成功路径不变。以后写失败汇总类文案，先问一句「这句话有多长、靠什么渠道显示」。

## L-220 「服务端明确拒收」的 403 在当前服务端上根本不存在 —— 认证失败是 401，双拒只能造

- **Seen**: 1×（2026-12-19 第 155 轮真机 + 真服务端 + 7803 代理）
- **状态**: OPEN
- **判据**: ① 想知道某个 4xx 分支怎么验，先翻服务端**谁会返回它**：`middleware/auth.js` 三处（缺令牌 / 令牌无效或已撤销 / 签名不过）全是 **401**，`routes/uploads.js` 的 `deviceOnly()` 那两处 403 只在「不是设备端口」或「没有 device_id」时成立 —— 而这两种情况下 `POST /photos` 会一起挂；② 所以「分块 403、整包也 403」在真服务端上不存在，`ApiClient.kt:1391` 那句「NAS 拒绝了这次访问（来源不在内网/组网范围内）」是「服务端回了非 JSON 403」的兜底文案，不是日常路径；③ 造这种形态仍用「只拦指定路由的代理」（其余逐字节转发真服务端），模式 `off/403/503` 每请求热读，一个进程验三态；④ 401 那条**不要为了取证去撤设备**：重新配对会换 `device_id` + token，而仓库里所有取证脚本都靠那份明文 token 签名，等于一次性废掉整套取证工具。
- **症状**: README 从第 154 轮起挂着「退到整包照样被拒（真实 403）时客户端是不是真的不排队」。看着像「缺一次真跑」，实际是「这个形态在真服务端上不存在」，照原话去验永远验不出来。
- **根因**: 把「鉴权失败」和「业务拒收」当成了同一种 4xx。它们分属两条中间件：认证层统一 401（客户端据此清令牌回配对页），业务层才可能 403/400。
- **证据**: 第 155 轮：7803 代理 403 模式下 `POST /api/v1/photos → 403`（170KB 图）与 `POST /api/v1/uploads → 403` 后紧跟 `POST /api/v1/photos → 403`（2.7MB 视频，logcat `分块上传不可用（HTTP 403），退回整文件上传`），两次都**不入队**（`pending-photos` 0 / `outbox 0` / `sync_row 276`）；503 模式则落 `files/pending-photos/<uuid>/`、页头「待上传照片/视频 1 个」，切回正常后「立即上传」→ 真服务端 `POST /photos` 200（`size=174476 / type=belly / photo_date=2026-12-19`），NAS 行 `gestational_week 26`，删除后回基线。
- **做法**: 验 4xx 分类前先列出「这条线谁会返回它」，能写出触发条件才去造；造不出来就如实写 Not run 并写清「为什么在当前服务端上不存在」，别用一条别的 403 冒充。

## L-221 整包 multipart 会吃掉 3 倍文件内存 —— >64MB 在这台模拟器上必崩，上传一律走流式

- **Seen**: 1×（2026-12-19 第 156 轮，真机 60MB 视频 + 7803 代理）
- **状态**: OPEN
- **判据**: ① 只要代码里出现「`file.readBytes()` + `ByteArrayOutputStream(size + 512)` + `toByteArray()`」这套组合，峰值就是 `bytes + out 的副本 + toByteArray 的副本 ≈ 3×文件`，与「能不能上传成功」无关，是纯内存问题；② 阈值先量设备：`adb shell getprop dalvik.vm.heapgrowthlimit`（本模拟器 192m）+ `AndroidManifest.xml` 有没有 `android:largeHeap`（没有）→ 实际可分配上限约 192MB，**>64MB 的整包必 OOM**；③ 「本地算 sha256」也要流式（`DigestInputStream` / 分块读），否则为了算摘要又整份进内存；④ 有分块就走了分块，但**不能只靠分块**——403/404 会被静默退回整包，退回那条才是最容易崩的路径。
- **症状**: 60,244,480 B 视频走整包（403up 代理把 `/uploads` 拦成 403 逼它回退）：`I PjMem: 整包入口 n=60MB used=127MB max=192MB` → `E AndroidRuntime: java.lang.OutOfMemoryError: Failed to allocate a 125830160 byte allocation with 25165824 free bytes and 65MB until OOM, target footprint 158269152` → 进程被系统杀掉，上传弹窗直接消失（截图 `r156-s4-after60.png`）。
- **根因**: multipart 要「Content-Length 精确 + 摘要覆盖整段 body」，最省事的写法就是把文件读成数组拼字符串；`HttpURLConnection` 默认还会把 body 缓存在内存里（必须 `setFixedLengthStreamingMode` 才不缓）。
- **证据**: 修前 OOM 堆栈如上；修后同一条视频整包 `流式整包 n=60MB body=60MB used=12MB max=192MB`、磁盘 `216423f0….mp4` 精确 62,914,560 B、源 sha256 `0c420616…4b9a90` 一致；分块 `Dalvik Heap 22,742KB / TOTAL PSS 175,144KB`；534KB 图片回归无损。
- **做法**: `ApiClient` 加 `UploadSource(length, open)`（按 offset/len 读，`ofFile` 走 `RandomAccessFile` 或顺序流 + 游标）与 `StreamingBody(length, write)`，`callOnce` 流式分支写 prefix → `copyTo`（64KB 缓冲、逐块 flush、报进度）→ suffix，`bodyLen = prefix + total + suffix`、摘要 `multipart:<bodyLen>:<fileSha>`、`setFixedLengthStreamingMode(bodyLen)`；入队（`PendingPhotos.enqueueSource`）与补传（`flush`）一起换掉。判「大文件上传」时别再问「多大算大」，直接问「峰值是不是 3 倍」。

## L-222 MediaProvider 的 `skip()` 是逐字节的；push 覆盖媒体文件会让 picker 那一格消失

- **Seen**: 2×（2026-12-19 第 156 轮：分块续传卡顿 + Photo Picker 少一格）
- **状态**: OPEN
- **判据**: ① `ContentResolver.openInputStream(uri).skip(n)` 在 MediaProvider 上是**逐字节**实现，跳 40MB 就是 4000 万次读，表现是「第一块 2 秒、第二块 5 秒、第三块像卡死」——分块必须**顺序读**（闭包里留一条流 + `curPos` 游标，只在 `off != curPos` 时才重开 + `skipFully`）；② `adb push` 覆盖**已存在**的媒体文件，MediaStore 行的 `_size` / `date_modified` 会变 NULL，Photo Picker 里那一项直接不显示（或显示成无文字空格）；③ 修字段不能只改文件：`content update --bind _size/date_modified` 之后 picker 仍可能缓存旧值，**可靠路径是 push 到 `/sdcard/Pictures/<新名>` 再 `content call --uri content://media/external/video/media --method scan_file --arg <绝对路径>`**，让 MediaProvider 自己填全字段；④ 想确认「picker 该看见 N 项」，先 `content query --uri content://media/external/video/media --projection _id:_size:_display_name` 看 `_size` 是不是空。
- **症状**: ① 60MB 视频分块第 3 块时报 `单块过大：最大 8MB`（另一个 bug：把 `reader(offset, end)` 的 `end` 当块长度传了），修完后仍慢，PUT 耗时 2159→5168ms 递增；② push 覆盖 `pj-video.mp4` 后 picker 只剩 1 格（`r156-s1-picker.png`），重开还是 1 格（`r156-s3-picker2.png`）。
- **根因**: `skip()` 的实现差异（文件流 O(1)、MediaProvider O(n)）被当成等价；MediaStore 是「文件系统 + 数据库」两套状态，覆盖文件只动前者。
- **证据**: logcat `续传：已收 12582912/62914560 字节` 之后不再推进（首版）；顺序读版一次跑完 `POST /uploads/af9c63d3…/complete → 200`、`内容去重：复用 …mp4，省 60.0 MB`；`content call … scan_file` 之后 `content query` 得 `_id=250 _size=2848208 pj-video.mp4`，picker 恢复正常（`r156-s7-chunk-ok.png`）。
- **做法**: 分块上传的 reader 一律「顺序读 + 游标」，不要每块重开流；造媒体样本时先想清楚「picker 认的是数据库行」，覆盖旧文件是最坑的路径，新文件名 + `scan_file` 才是正解；相关脚本 `r156-proxy.js`、`r156txt.py`、`r156del.py` 都在 `.verify/`。

## L-223 断点续传的 `upload_id` 要留在 prefs 里 —— 重装/重跑不该从 0 字节重来

- **Seen**: 1×（2026-12-19 第 156 轮，60MB 分块）
- **状态**: OPEN
- **判据**: ① 「上传失败」不等于「白传」：服务端分块会话按 `upload_id` 记进度，客户端只要把 `upload_id` 持久化（`meta` / prefs），下次同 sha 的文件就能 `GET /uploads/:id` 问出已收字节并从那里续；② 续传的价值在大文件上才明显（本轮 60MB 从 `12582912/62914560` 接着传，省 12MB 与 3 个块的往返）；③ 续传前必须确认是**同一个文件**（sha256 相同），否则会把两个不同文件拼成一个；④ 服务端有内容去重时，续传完成后 `complete` 会直接复用已有文件（`省 60.0 MB`），磁盘上不会出现两份。
- **症状**: 第 156 轮第一次分块失败（`单块过大`）后重装新包再传同一条视频，本来预期「从头 5 块」，实际 logcat 打出 `续传：已收 12582912/62914560 字节（af9c63d3-5959-4ed9-9bf3-23353f389f17）`，只补了剩下 48MB。
- **根因**: 不是巧合 —— 第 149 轮做分块时就把会话 id 写进了本地，只是平时小文件一次成功、看不出这条路径。
- **证据**: `r156-s7-chunk-ok.png`（「共 2 张照片 · 2 段视频」）；服务端 `.verify/<round>srv7801.out` 里 `POST /uploads/af9c63d3…/complete → 200 (184ms)` + `分块会话已交付给业务接口 … (62914560 B)` + `内容去重：复用 …216423f0…mp4，省 60.0 MB`。
- **做法**: 以后改上传链路时，别把「续传」当死代码删掉；也别忘了它只在「同 sha + 同 upload_id」时成立，换文件要先清会话。

## L-224 「已上传但正文没保存」的待传项必须记住远端地址，否则每次启动都整份重传

- **Seen**: 1×（2026-12-19 第 157 轮，日记插图 4MB，真跑对比修复前后）
- **状态**: OPEN
- **判据**: ① 判「补传成功」不能只看「HTTP 200」——真正的成功是**占位块被换掉**（`replaceDiaryImagePlaceholder` 返回 >0）；② 返回 0 说明正文里还没有那个 `pj-pending://` 占位（用户还没点保存），此时队列**不能丢**（丢了正文就永远缺图），但也**不能什么都不记**；③ 只要不把「已上传的地址」写回 meta，下一次 `flush()` 就会从头再传一遍，重启 N 次就有 N 份磁盘资产、N-1 份孤儿；④ 同理适用于任何「先传文件、后落引用」的流程（相册封面、报告附件）。
- **症状**: 断网插图 → 联网补传成功（`saved as b369d6e9…jpg`）→ 编辑里还没保存 → 保存后重启 App，`flush` 又传了一张 `4a2fe07e…jpg` 并回填；同一张 4MB 图在 `photos\diary` 留了 3 份（`371b0578` / `b369d6e9` / `4a2fe07e`），前两份无任何日记引用。
- **根因**: `flush()` 的分支只区分「传成功 / 传失败」，把「传成功但没地方放」当成「接着再传一次」，且 meta 里没有字段能表达「这文件已经在 NAS 上了」。
- **证据**: 修复前 `Get-ChildItem nas-data\photos\diary` 4,216,630 B 三连；修复后同场景 meta 变 `attempts 1 / last_error 正文里还没保存这张图 / remote_url /api/v1/daily-records/diary/fc95a117….jpg`，重启后服务端文件数**不变**、回读 `image_urls` 就是 `fc95a117…jpg`（`r157-s9/s10`）。
- **做法**: 队列项加 `remote_url`（data class + meta 双向读写）；`flush` 里 `val url = p.remoteUrl ?: run { 上传; 写回 meta; u }`，`changed == 0` 时 `writeMeta(..., remoteUrl = url)` 把地址留住；「清队列」只发生在占位真的被替换之后。

## L-225 想用「代理地址」逼客户端走某条上传分支，先确认 App 会不会把地址自愈回去

- **Seen**: 1×（2026-12-19 第 157 轮，想让 40MB 报告走整包，两种构造都失败）
- **状态**: OPEN
- **判据**: ① 第 156 轮同样的 7803 代理是能用的（当时「三地址全改 + 立刻上传」抢在自愈之前）；第 157 轮 App 启动后 `lan_base` / `last_good_base` 被写回 `http://192.168.1.190:7801`，此后所有请求绕过代理；② `upload_chunk_size` 也一样：`Preference` 写 0 会被 `applyServerCaps()` 按 `/sync/state` 的 `upload.chunked` 写回 `4194304`；③ 判断有没有真的走代理：看代理自己的日志（`r157-proxy.err` 只有启动行就说明一个请求都没进来），而不是看服务端日志「有没有 403」。
- **症状**: 起 7803（模式 `403up`，只拦 `POST /api/v1/uploads`）→ prefs 三地址改 7803 → 启动 App → 上传仍走分块且全 200，服务端日志里是 10 个 `PUT /uploads/25a28227…`，代理日志空。
- **根因**: 客户端有「地址自愈 + 能力位回写」两层保护，都是为了真实环境好用；但它们会让「临时改 prefs 造形态」这种套路失效。
- **证据**: `.verify/<round>-proxy.err`（仅启动行）；`.verify/<round>-prefs-proxy.xml` 改完 3 秒后 `run-as cat` 出来的 prefs 三地址已是 `192.168.1.190:7801`。
- **做法**: 要造「强制某条上传分支」的形态，别改 App 地址，改成**让代理同时改写 `/sync/state` 的 `upload.chunked`**（或直接在服务端 make 一个「声明支持但没有 /uploads」的副本库），否则一定被自愈打回；造不出来的形态就如实写 Not run，用同函数的上一条实测顶替。

## L-226 「查看/预览」也要走流式：缓存文件 + `decodeFile` + `PdfRenderer(file)`，别在堆里压两遍

- **Seen**: 1×（2026-12-20 第 158 轮，40MB 产检报告预览）
- **状态**: OPEN
- **判据**: ① 「上传改流式」不等于「这条链路就没内存问题了」——同一类文件在**查看侧**往往还留着 `bytes()`：`CheckupReportImages.bytes()` 把整份报告读成 `ByteArray`（缓存 `cache/checkup-reports/<id>.bin`，无上限），`bitmap()` 再 `decodeByteArray` 两遍，PDF 分支又 `writeBytes` 落一份副本让 `PdfRenderer` 去读，40MB 扫描件在堆里压两遍；② 图片报告还有个「`bytes.size > 20MB` 就返回 null」的放弃阈值，表现是**大图报告直接显示破图**（不是加载中）；③ 正解是让「磁盘文件」成为唯一载体：`file()` 返回 `File`、`bitmap()` 用两遍 `FileInputStream` + `decodeStream`（`inSampleSize` + `RGB_565`）、PDF 直接 `ParcelFileDescriptor.open(file)` 喂 `PdfRenderer`；④ 缓存命中判据要带长度校验（`report.fileSize` 与服务端一致），否则半截文件会被当成有效缓存一直破图。
- **症状**: 改前 `dumpsys meminfo` 点开 40MB 报告时堆会跟着文件体积涨；改后同一份文件：基线 Dalvik 11,615 KB → 点开后 3 秒 17,831 KB → 12 秒后回落 9,491 KB。
- **根因**: 第 156/157 轮只按「上传路径」排查，把「下载/预览」当成另一条已修好的线（它确实有 `downloadOnce` 流式），但预览走的是 `checkupReportBytes` 这条老路，两套接口并存。
- **证据**: `cache/checkup-reports/e40eccee-….bin` 精确 41,943,040 B；服务端 `GET /checkups/reports/e40eccee-…/download → 200 (3102ms)`；`r158-s7-pdf-preview.png`（假 PDF 走兜底文案，但文件已完整落盘）；`r158-s8-pdf-real.png`（144,630 B 真 PDF 渲染封面、`1 / 18`）、`r158-s9-pdf-page3.png`（翻到 `3 / 18`）、`r158-s11-img-preview.png`（10,800 B PNG 图片报告）。
- **做法**: 排查「文件类数据」时按用户路径（上传 / 列表缩略 / 预览 / 导出）逐条看数据形态，只要某条路把整份字节放进 `ByteArray` 就是隐患；预览类一律「磁盘缓存 + 流式解码」，并把「按体积放弃」的阈值删掉（该由 `inSampleSize` 处理）。

## L-227 在 App 里「等不到瓦片」先别判空 —— 顺序拉列表要 10-12 秒，先查本地缓存表再下结论

- **Seen**: 1×（2026-12-20 第 158 轮，产检页「暂无报告」误判）
- **状态**: OPEN
- **判据**: ① 产检页报告是**13 个条目逐条顺序请求** `GET /checkups/:id/reports`（不并发），页面打开后约 10-12 秒瓦片才齐；② 3 秒时截图看到「暂无报告」是**加载时序**，不是数据缺失；③ 判「数据到底有没有」要看三层：服务端 `GET /checkups/:id/reports` 返回、本地 `sync_row` 里 `table_name='checkup_report'` 有没有该行、页面 dump 里有没有文件名文本 —— 三者只要有一层为真就不能写「暂无报告」；④ 截图取证时给「等 12 秒再 dump」留出时间窗，否则会把加载态当终态写进 README。
- **症状**: 第 158 轮第一次展开 NT 项，3 秒后 dump 得「暂无报告」，据此一度怀疑报告上传后没进列表；等 12 秒再 dump 得 `r158-report.pdf / 1 份`。
- **根因**: 页面是「先渲染空态、再逐条填瓦片」，空态文案与真实空数据在视觉上完全一样。
- **证据**: `r158-w10.xml`（3 秒，`暂无报告`）vs `r158-w11.xml`（12 秒，`r158-report.pdf`）；`python r158db.py <db>` 里 `checkup_report` 已有 `e40eccee`。
- **做法**: 任何「列表异步填充」的页面，取证前先等一个明确的加载窗口（或轮询 dump 直到出现预期文本），并且用「服务端 / 本地库 / UI」三层交叉确认，别只凭一张截图下结论。

## L-228 「N 条同构请求」别串行：限流并发 + 把「加载中」和「空态」分开写

- **Seen**: 1×（2026-12-20 第 159 轮，产检页 17 条报告列表）
- **状态**: FIXED（第 159 轮改完并真跑）
- **判据**: ① 一个页面要打 N 个同构接口（产检页 17 个条目的 `/reports`）时，`list.map { api.call(it) }` 串行会把「每条约 0.6-0.7 秒」累成 10-12 秒；② 正解是 `coroutineScope { Semaphore(3); map { async { gate.withPermit { … } } }.awaitAll() }`，但**只把网络段放进并发**——落库（`cacheReports` → `sync_row`）必须回到同一个 IO 协程串行跑，否则 17 条一起写 SQLite 会互相抢库锁；③ 拆函数时保留「单条刷新」入口（`refreshItem` 上传后要用），把 `readReports` 拆成 `fetchReportArray`（只网络，失败 `null`）+ 组装段；④ 顺手把空态改准：`reports.isEmpty() && loading` 显示「正在读取报告…」，只有 `!loading` 才写「暂无报告」——否则用户（和自己取证时）都会把加载当空。
- **症状**: 改前进入产检页要等 10-12 秒瓦片才齐、3 秒时显示「暂无报告」；改后直连环境 0.6 秒齐，延迟代理下日志呈「每 0.63 秒 3 条」。
- **根因**: 一开始只按「服务端慢」怀疑（服务端每条 0-2ms），真实瓶颈是客户端逐条往返累加。
- **证据**: `.verify/<round>proxy.out`（`10.55/10.56`→`11.19/11.22`→`11.84/11.87` 每批 3 条）；`r159-s1`（0.6 秒已完整）；`r159-s28-loading-final.png`（「◐ 正在读取报告…」）；17 条 ≈ 3.8 秒 vs 串行 17 × 0.63 ≈ 10.7 秒。
- **做法**: 列表页面的批量拉取默认按「限流 3-4 路并发 + 串行落库」写；凡是 `reports.isEmpty()` 这类空态分支，先接一个 `loading` 参数再决定文案。

## L-229 想量「串行 vs 并发」的差别，用系统 `http_proxy` + 只延迟目标路径的本机代理，别改 App 或服务端

- **Seen**: 1×（2026-12-20 第 159 轮）
- **状态**: OPEN（代理细节有坑）
- **判据**: ① 本机回环每条请求只要 ~1ms，串行/并发都「一秒内完成」，差值量不出来 —— 要人为加固定延迟；② 最干净的办法是**不改 App、不改服务端**：起一个本机代理（7803 → 7801），给每个请求 `sleep(N)`，再 `adb shell settings put global http_proxy 10.0.2.2:7803`，HttpURLConnection 会自动走系统代理；测完 `settings delete global http_proxy`；③ 系统代理下请求行是 **absolute-form**（`GET http://host:port/path`），转发前必须 `urlsplit` 拆回 origin-form，否则服务端 404；④ 只延迟目标路径（`"/reports" in path`），否则把 `/checkup-schedule` 也拖慢/弄断，页面会走「排期失败 → 报告全用本地缓存」分支，实验直接作废；⑤ 日志里「每 N 秒恰好 K 条」就是限流路数的直接读数（K=3）。
- **症状**: 第一版代理全量延迟 + absolute-form 原样转发 → 全 404；第二版拆了 origin-form，但 `/checkup-schedule` 偶发 `unexpected end of stream`，页面只剩 1 个自定义条目并挂出「离线：报告列表来自本地缓存」。
- **根因**: 应用层代理改写了响应头（`Transfer-Encoding` 剥掉、自加 `Content-Length`、强制 `Connection: close`），大 JSON 响应在客户端读 body 时中断；具体成因未查明。
- **证据**: `.verify/<round>proxy.py`、`.verify/<round>proxy.out`（每批 3 条）、`.verify/<round>-s11-9s.png`（被污染的「排期读取失败 / 离线缓存」）、`r159-s26`（1.5s 延迟下的加载态）。
- **做法**: 造延迟优先用「只延迟目标接口」的代理，并把响应头**原样透传**（不要自己重算 `Content-Length`）；一旦看到「排期失败」，先把这次实验判废，别拿污染过的截图当证据。

## L-230 「key 变了就全量重拉」是列表页最大的浪费源：改成「已拉签名 + 只补没有结果的条目」

- **Seen**: 1×（2026-12-20 第 160 轮，产检报告列表 46 条 → 18 条）
- **状态**: FIXED（第 160 轮改完并真跑）
- **判据**: ① `LaunchedEffect(a, b, c, d)` 里任何一个 key 变化都会**重开一整轮**，而 `merged` / `version` / `loadError` / 同步状态这类 key 在真实使用中天天变 —— 于是「13 条请求」会变成 26 条、46 条；② 正解是记一个「这份数据是按哪个签名拉下来的」：`sig = "$epoch|$pid|${loadError ?: ""}"`，`sig` 相同且每个条目都已有结果就**直接 return**；`sig` 不同才全量，`sig` 相同但条目集合变了就**只补还没有结果的条目**；③ 判「跳过」用 `merged.all { have.containsKey(it.key) }`（`have` 是启动时的 `reportMap` 快照），别用列表长度；④ 显式刷新（上传成功、补传完成、离线恢复）走 `epoch++`，让 `sig` 真正变化，不要靠「列表变了」这种隐式信号；⑤ **把「正在加载中就不要发请求」的闸门加上时，`loading` 必须同时进 `LaunchedEffect` 的 key** —— 否则 `loading` 由 true 变 false 不会重启 effect，闸门永远关着（本轮真踩：页面一条报告请求都不发）。
- **症状**: 第 159 轮延迟代理日志里同一批 17 条被拉了两遍（共 46 条）；改后同一操作序列（进页面 → 新增自定义 → 上传 → 删除自定义 → 停留 25 秒）共 18 条。
- **根因**: 每次 effect 重启都从「全量」开始，且首轮常因缓存里只解析出 1 条、随后网络返回 16 条而连续重启两次（第一轮被取消，请求已发出）。
- **证据**: 临时日志 `r160ck`：`enter sig=0|698ba9f4…| loaded=null keys=16 have=0` → 首轮 16 条；新增自定义 `keys=17 have=16 refetchAll=false targets=1` → 只 1 条 `cst-3a652e74…`；删除自定义 `keys=16 have=17` → `skip sig-match` → 0 条；上传后 `POST /checkups/cs_002/reports` + 1 条 `GET …/reports`（`refreshItem`）。服务端日志 `.verify/v159srv7801.out` 04:52:51 / 04:53:15 / 04:53:59 三段。
- **做法**: 任何「按 key 反复重启的批量拉取」都写成「签名 + 差集 + 显式 epoch」，并且记住闸门条件本身也要进 key。

## L-231 先量「请求条数」再谈「快不快」：回环环境下速度看不出来，条数骗不了人

- **Seen**: 1×（2026-12-20 第 160 轮）
- **状态**: OPEN
- **判据**: ① 本机回环每条 0-2ms，17 条并发/串行都是「一秒内」，**改前改后速度一样**，只有服务端日志里的**条数**能证明有没有白拉；② 统计方法：`Get-Content log | Select-Object -Skip <基准行号> | Select-String 'GET /checkups/[^ ]+/reports'`，把「基准行号」卡在操作前一刻；③ 首屏要区分「一轮 16 条（正常）」和「两轮 32 条（白拉）」—— 看 reqId 是否连续、是否同一秒成批。
- **症状**: 第 159 轮 46 条、第 160 轮改后 18 条，两者页面打开速度都「很快」，但请求量差 2.5 倍。
- **根因**: 回环带宽/延迟都极低，浪费被延迟掩盖。
- **证据**: `.verify/<round>srv7801.out` 04:43:00（18 条）、04:45:30 + 04:45:36（两批 17+17）、04:52-04:53（16+1+1+0）。
- **做法**: 性能类改动先在服务端日志里数条数，再考虑用延迟代理量时间；两者都要留下「基准行号 → 新增条数」的记录。

## L-232 「离线能回在线」不能只挂一个信号：重试要把上游也重开，恢复事件要当「次数」而不是「状态」

- **Seen**: 1×（2026-12-20 第 161 轮，产检页断网 → 恢复网络）
- **状态**: FIXED（第 161 轮改完并真跑两次）
- **判据**: ① 页面停在那儿时**没人在跑同步**，所以「`syncState.lastSyncAt` 变了才重试」等于没有自愈 —— 要接平台事件（`ConnectivityManager.registerDefaultNetworkCallback` 的 `onAvailable`）；② 重试**不能只 `reportsEpoch += 1`**：上游排期失败留下的 `loadError` 还是那条旧信息，报告段会命中「排期都没读下来就用缓存」的捷径、一条网络请求都不发 —— 必须 `reload += 1`（重读排期）**且** `reportsEpoch += 1`，两段一起重开；③ 恢复事件用**累积计数** `netEpoch` 当 `LaunchedEffect` 的 key，`reportsOffline` 只读不 key，否则「刚标上离线」这个状态变化会把 effect 重启、白跑一轮；④ 注册回调时框架会立刻送一次「当前有网」的 `onAvailable`，所以 `netEpoch` 从 0 起、`if (netEpoch == 0) return`，否则冷启动就误触发。
- **症状**: 断网进产检页后横幅「离线：报告列表来自本地缓存」与排期红字一直在；把网络接回来也不消失，看着像 App 没恢复。
- **根因**: 唯一的复活信号是「同步成功」，而同步只在 App 起动 / 设置页手动点时才跑。
- **证据**: 飞行模式进页面（`r161-s1-offline3s.png`）→ 关飞行模式不手动同步，服务端日志 `05:44:30` 与 `05:46:40` 两次都是 1 次 `/checkup-schedule` + 1 次 `/dates` + **16 条** `GET /checkups/*/reports`，横幅与红字自动消失、计划日回 `2026-12-29`（`r161-s6-top-online.png`、`r161-s10-auto2.png`）；手动「重试」toast 实拍 `r161-s9-retry-tap.png`。
- **做法**: 任何「离线兜底」都写成一个统一的重试入口（`retryCheckups()`），并且明确它复位哪些上游状态；平台恢复事件只当「次数」用。

## L-233 系统代理对「走 Tailscale / 直连」的 App 不生效：想造「有网但 NAS 不可达」得停机或换端口

- **Seen**: 1×（2026-12-20 第 161 轮）
- **状态**: OPEN
- **判据**: ① `settings put global http_proxy 127.0.0.1:9`（死端口）之后 force-stop 重开 App，请求照样拿到 200，服务端日志有完整一轮 —— 说明 App 的 HTTP 不走系统代理（内置 Tailscale 的 Go 侧 / 直连 socket 都不吃 `http.proxyHost`）；② 因此「手机有网、只有 NAS 不可达」这种形态**不能**用系统代理造，只能用「停掉 NAS 侧服务」或「把 App 的 base_url 指到一个不可达端口」；③ 前者会动共享的 7801（别人也在用），后者要改 prefs + 重启 App（重启会让离线态重置，测不到手动重试）。
- **症状**: 设了死代理、重启 App，产检页仍然正常显示 `2026-12-29` 与在线瓦片。
- **根因**: Android 的 `http_proxy` 只对走 `ProxySelector` 的 Java 连接生效，App 的关键请求走 Tailscale/自建传输。
- **证据**: `.verify/<round>srv7801.out` 05:45:26 一整轮 16 条 200（当时 `settings get global http_proxy` 为 `127.0.0.1:9`）；清代理后 `null`。
- **做法**: 造「网络另一头坏了」优先用**飞行模式**（断网）或**服务端侧**（停服务 / 换端口）；表里「离线」的两种形态（没网 / 有网没 NAS）要分开标清楚，不要拿一种的证据冒充另一种。

## L-234 断网时「读不到」不能退化成「没有」：缺数据的兜底要先问本地表，再退到「上次在线值」

- **Seen**: 1×（2026-12-20 第 162 轮，记录页胎动/宫缩行的「查看 vs 铅笔」）
- **状态**: FIXED（`RecordsScreen.kt`：`lastSessionCounts` + `localSessionCounts()` 兜底，真跑离线冷启动仍显「查看」、服务端 0 条 GET）
- **判据**: ① 这个字段是「有没有历史可看」的**入口开关**，不是展示文案 —— 判错会让用户点进**写**表单却以为在看历史；② 同一天有会话的事实**本来就在本地**（`contraction_session` / `fetal_movement_session` 是 append 表、不进增量拉取，App 自己写过就一定在）；③ 服务端日志能证明这两个字不是缓存假象（断网期间 0 条 `GET`）。
- **症状**: 飞行模式冷启动进记录页，2026-12-19 的胎动 / 宫缩行右侧从「查看」变回铅笔；点「查看」位置弹出的是写表单。
- **根因**: `LaunchedEffect(...) { 拉 session-detail }.getOrDefault(emptyMap())` —— 网络异常与「这一天真的没有会话」走了同一个空值。
- **证据**: 在线基线 `r162-s3-rec-online.png`（「18次 · 3min 查看」）vs 离线 `r162-s11-rec-offline-final.png`（仍「查看」），离线期间服务端 `GET` 计数 0；点开弹窗 `r162-s12-ct-offline-final.png` 红字「明细读取失败…」，弹窗不关、关飞行模式 12 秒后变「共 7 次会话」（`r162-s13-ct-back-final.png`，日志 `06:55:45` 两条 `session-detail`）。
- **做法**: 三档兜底写清楚 —— 本页上次在线值 → 本地表能算出来的值 → 真没有（才显示铅笔）。并且失败要能被用户看见（弹窗红字），别让兜底值冒充服务端真值。

## L-235 网络恢复回调要提到公共层；「网络回来就重刷一次列表」是必要开销，不是冗余

- **Seen**: 1×（2026-12-20 第 162 轮）
- **状态**: FIXED（新增 `ui/NetWatch.kt` 的 `rememberNetworkRestart()`；产检 / 记录 / 相册 / 会话明细四处接入）
- **判据**: ① 页面自愈的触发源只有一个（平台网络回调），页面内联一份就是四份样板，抄漏一个 key 就白做；② 列表页的陈旧是**删除/封面变更**造成的，这类变化本地不一定有 tombstone，靠 pull 也要等下一轮，一条 `GET /photos` 换「页面不说谎」很值；③ 恢复事件只当**次数**，不当「是否离线」的状态用（`epoch` 从 0 起、只做 `LaunchedEffect` 的 key）。
- **症状**: 相册页进页面刷一次之后，服务端删掉的照片会一直挂在页面上（离线进来更是永不重刷）。
- **根因**: 刷新只挂在 `LaunchedEffect(Unit)`。
- **证据**: `r162-s7b-album-offline.png`（离线进相册，共 2 张）→ 关飞行模式 1 秒后服务端出现 `GET /photos`（`06:52:38`）；探针写路径现场：`POST /photos` → App「共 3 张照片」（`r162-s9b-album3.png`）→ 飞行模式期间 `DELETE` → 恢复后自己回「共 2 张照片」（`r162-s10-album-del.png`）。
- **做法**: 公共层给一个「网络恢复计数器」，页面自己决定拿它当 key 去重开哪一段；「注册回调时框架会立刻送一次 `onAvailable`」这类假恢复，用「距上次刷新 <3 秒就跳过」这类小闸门吃掉，别让它变成白请求。

## L-236 注释里写着的口径，实现没写就是没做：`onAvailable` 的「那次不算恢复」欠了整整一轮

- **Seen**: 1×（2026-12-20 第 163 轮，`ui/NetWatch.kt`）
- **状态**: FIXED（`hadNetwork = cm.activeNetwork != null` 时 `AtomicBoolean` 吞掉紧接着的那一次回调；清单 / 饮食 / App 根接入）
- **判据**: ① 「注册时那次回调」是不是恢复，取决于**注册那一刻有没有网** —— 有网时它是「回报现状」，没网时它就是「刚刚恢复」，一律吞第一次会把「飞行模式冷启动 → 关飞行模式」这条最关键的现场吞掉；② 判据要能被平台直接回答（`activeNetwork != null`），不要用「几秒内」这种时间闸门猜；③ 代价可量化：清单页的 `load()` 带 `POST /checklists/ensure-defaults`，白跑一轮就是多一次写接口。
- **症状**: 页面进一次就多跑一轮；清单页多一次 `ensure-defaults`，App 起动多一轮 `sync/pull`（日志里出现「同一动作成对出现、只差几百毫秒」）。
- **根因**: 注释写着「注册回调时框架立刻给的那次 `onAvailable` 不算恢复」，代码却是 `onAvailable { epoch += 1 }` —— 文档与实现分叉，靠读注释写调用方的人全被误导（第 161 轮产检页、第 162 轮相册页都各自加了「3 秒闸门」去打补丁）。
- **证据**: 第 162 轮产检页日志里那条多出来的 `checkup-schedule/dates`；本轮修前 `08:14:49` 起动后多出一轮 `sync/pull`；修后在线进门只 1 次 `ensure-defaults`（`r163-s12-cl-online-fixed.png` 窗口 `ensure-defaults=1`），饮食页恢复只补 1 条 `GET /diet/recipes`（`08:18:51`）。
- **做法**: 公共计数器里把「注册时是否有网」作为唯一判据；写完顺手把注释改成实测结论（含代价），别留一句实现没做到的承诺。

## L-237 「离线改完 → 网络回来」的补传触发点要在 App 根，不该散在各页

- **Seen**: 1×（2026-12-20 第 163 轮）
- **状态**: FIXED（`AppRoot` 里 `LaunchedEffect(netEpoch) { if (netEpoch > 0) app.sync.requestSync() }`）
- **判据**: ① 用户判断「同步好了没」看的是「待上传」计数，网络恢复后 3 分钟内仍是旧的会被当成失败；② `runSync` 有 `Mutex`，多一个触发点只是排队，不会打两遍；③ 触发点是**同步**而非某个页面 —— 放在页面里就变成「哪个页面在前台才补传」。
- **症状**: 飞行模式勾完清单再关飞行模式，本地 UI 已勾上、服务端还是未勾，要等下一拍或回设置页手点。
- **根因**: 同步的唯一自动触发源是 App 起动 + 前台 3 分钟节拍。
- **证据**: 离线勾「身份证」→ 只关飞行模式 → `08:18:03` `POST /sync/push → 200`（`applied:1`）、服务端 `is_checked 1 / updated_at 2026-12-20 00:18:03`，全程未点任何按钮（`r163-s15-cl-back-fixed.png`）。
- **做法**: 网络恢复 → 根上 `requestSync()` 一次；页面该做的事（重读列表 / 重开弹窗）仍由页面自己按同一个 `netEpoch` 做，两件事分开。

## L-238 「只加载一次」的图片在「离线可用」的 App 里等于永久裂开

- **Seen**: 1×（2026-12-20 第 164 轮，`ui/DiaryRich.kt` / `ui/PhotoImages.kt`）
- **状态**: FIXED（`DiaryRichImage` / `PhotoImage` / `VideoThumb` 的 `LaunchedEffect` key 里加 `NetEpoch.epoch`）
- **判据**: ① 网页端刷新即重试，App 里没有「刷新」这个动作 —— 只要 key 不变，`LaunchedEffect` 就不会重跑，破图标会一直破着；② 更隐蔽的是「列表已经重读了」也不够：瓦片的 key 是 `(id, full)`，列表重读后 item 还是同一个 id，key 没变 ⇒ 加载器不重跑（第 162 轮的自愈只修了列表、没修瓦片）；③ 这些图只在 NAS 上，`cacheDir` 只是副本，没有「本地兜底」这条退路，所以裂了就是裂了。
- **症状**: 飞行模式（或 NAS 不在）进日记页/相册，插图与瓦片裂成占位；关掉飞行模式、网络已恢复，画面不变，杀掉 App 重进才恢复。
- **根因**: 加载器把「拉取失败」写成了终态（`bmp` 留 `null`），而重试条件只挂在内容 key 上。
- **证据**: 清 `cache/photos` `cache/diary` + 飞行模式冷启动：日记插图破（`r164-s3-diary-offline.png`，窗口内服务端 delta 0）、相册两张瓦片全裂（`r164-s5-album-offline.png`）→ **只关飞行模式、不点任何按钮** → 12 秒内日记插图自己补上（`GET /diary/d2d2cdb8…png` 恰好 1 条，`r164-s4-diary-back.png`）、14 秒内相册封面补回（`GET /photos` 1 条 + 两条 `/thumbnail`，`r164-s6-album-back.png`）。
- **做法**: 凡是「显示外部资源」的 composable，重试 key 必须同时包含**内容标识**和**可达性信号**（这里是网络的恢复次数），不要只把内容标识当 key。

## L-239 全局信号要收成一个源，别让每个 composable 各注册一个系统回调

- **Seen**: 1×（2026-12-20 第 164 轮，`ui/NetWatch.kt` → `data/AppContainer.kt`）
- **状态**: FIXED（`object NetEpoch` 只留一个 `mutableStateOf(Int)`；`ConnectivityManager` 回调只剩 `AppContainer.watchNetwork()` 里那一个）
- **判据**: ① 「网络恢复」是全 App 一份的事实，不是每页一份；② 页面数 × 每页图片数就是回调数（日记正文一屏十几张插图，若按图注册就是十几个 `NetworkCallback`，回调线程里还要各自 `epoch += 1`）；③ 收成一个源之后，「注册时已有网吞掉首发」只有一个判定点，不会每个页面各判一次、判据写歪一次；④ 跨线程写 Compose 状态必须 `post` 到主线程。
- **症状**: 早期没有明显症状，但代码里同一个语义有三份复制（产检页内联 → 抽到 `NetWatch` → 每页各调一次），第 163 轮那次「注释与实现分叉」正是复制带来的；想给图片加重试时发现「按图注册回调」根本不可接受。
- **根因**: 把「谁需要」当成「谁持有」——页面需要的是**计数**，不是**回调**。
- **证据**: 收成一份后同一 APK 里三处图片加载器都能零成本读同一个 `Int`（`NetEpoch.epoch`），在线进清单仍是 `ensure-defaults` 1 次、进产检仍是 1 次排期 + 1 次 dates + 16 条报告（`r164-s8/s7`），说明「少注册回调」没有换来白跑。
- **做法**: 一个语义一个源，暴露给 UI 的最多是一个可观察值；需要注册系统回调的地方放在容器里（生命周期最长、且能同时做「顺带推网卡 / 补同步」）。

## L-240 一次批量写只该推一次「界面版本」：逐行 bump 会把一次 pull 变成 N 次重取

- **Seen**: 1×（2026-12-20 第 165 轮，`data/SyncStore.kt` + `sync/SyncEngine.kt`）
- **状态**: FIXED（`beginBatch/endBatch` 折叠 bump；整轮同步包成一次刷新）
- **判据**: ① `bump()` 是「某张表变了」的信号，不是「某一行变了」的信号 —— pull 落 N 行对界面就是一次变化；② 任何 `LaunchedEffect(…, version)` 都是网络取数的入口，version 推高几次就等于请求几次，代价不是 CPU 而是服务端往返；③ 逐行 bump 在真机上会被 Compose 的帧节流「看起来还好」，所以在开发机上不易发现，只能靠**数服务端日志**才发现（一次冷启动 5 次 `/dashboard`）。
- **症状**: 在线冷启动一次，首页同一个 `GET /dashboard`（服务端 6–8ms）被拉 5 次、`/dose-today` 5 次；三处图片时间线里看到的「恢复后 2–3 轮 pull」只是表象。
- **根因**: `upsertRow` 内部 `bump()`，`pullAll` 又是「一行一次 `upsertRow`」——复制次数 = 行数。
- **证据**: 改前 28 秒窗口 `/dashboard` 5 / `/dose-today` 5 / `/sync/pull` 3；折叠后同口径 `/dashboard` 2 / `/dose-today` 2 / `/sync/pull` 1（剩的 2 次是「首屏 + 同步落库后」各一次，属必要）。
- **做法**: 批量写包一层 begin/end（期间只记脏、收尾 bump 一次）；「批量」的边界按**事务语义**划（一次 pull、一轮同步），不按函数调用划。留在收尾的那一次 bump 保证界面一定看到最终状态。

## L-241 同一个动作有多个触发点时，Mutex 只会把重复排成「轮次」，不会帮你消掉它

- **Seen**: 1×（2026-12-20 第 165 轮，`sync/SyncEngine.kt#requestSync` + `data/AppContainer.kt`）
- **状态**: FIXED（`runningCount` + `rerunPending` + `lastSuccessAt` 三道状态；两处「现状回报」不再踢同步）
- **判据**: ① 冷启动里能踢同步的有四处（`AppRoot` 起动同步、`Tailnet.onConnected`、`onActivityStarted`、网络回调），每一处都「看起来该踢」；② `Mutex` 只能保证不并发，排队的第二个 `runSync` 会**完整再跑一轮** push+pull —— 重复没被消除，只是被串行化了；③ 判断「要不要踢」必须能回答「现在踢有没有意义」（刚成功过且 outbox 空 ⇒ 没意义），而不是「有没有人踢过」；④ 计数比布尔可靠：`runSync` 也会被直接调用（起动同步、设置页巡检），布尔会被前一轮提前还原。
- **症状**: 冷启动一次三轮完整 `push+pull`（`/sync/pull` 3、`/pregnancies` 3、`/sync/conflicts` 3）；组网开着时还会有一次「8 秒后再补一轮」。
- **根因**: `requestSync()` 无条件 `scope.launch { runSync() }`；而生命周期回调把「App 刚起来」当成了「从后台回来」（进程起来 80ms 就踢了一下，比 `AppRoot` 那轮还早）。
- **证据**: 日志 `kick: running=0 quiet=1797730770080ms`（进程刚起，`lastSuccessAt` 还是 0）紧接着 `round done`，两秒后又一条 `round done` —— 三轮并列；改后同口径只剩一条 `round done: pushed=0 pulled=0`，写路径三条（在线一笔 / 同步途中连点两笔 / 离线一笔恢复自动补传）都照旧 applied。
- **做法**: 触发点可以有多个，但入口收成一个带闸的函数：跑着就记「补一轮」（`rerunPending`），刚成功且无事可做就直接跳过；再加一条「首启不算回前台」的判定。别用「谁先踢谁负责」来分工。

## L-242 「写就踢同步」要看这一轮同步有没有观察者：全屏页面挂在前台时，首页/记录页的镜像没人读

- **Seen**: 1×（2026-12-20 第 166 轮，`ui/FetalScreen.kt` + `ui/ContractionScreen.kt`）
- **状态**: FIXED（计数中不踢；收口到「结束」与「关闭」各一次）
- **判据**: ① 踢同步前先问「谁在读镜像」—— 首页看板的今日数字来自 `app.repo.daily(today)`（本地 `sync_row`），记录页同理；两者都是**挂载后才读**；② 全屏计数页在前台时，首页与记录页都没组合，`LaunchedEffect(today, version)` 不会跑，这一轮 pull 落库后没有任何观察者；③ 服务端在每次 `POST kicks` 里已经写了 `daily_record` 汇总，所以「镜像落后」只在**离开这一屏**时才可见。
- **症状**: 数 12 次胎动（间隔 1.5 秒）带出 32 条请求：12 次 `POST kicks` 之外还有 `GET /sync/pull` 6、`/pregnancies` 6、`/sync/conflicts` 6。
- **根因**: `onSuccess { kickCount += 1; requestSync() }` 的注释写的是「每记一次刷一次首页/记录」，但那时那两页根本不在组合树里 —— 代码里成立、运行时落空。
- **证据**: 改前同口径 32 条 HTTP、`logcat PjSync` 6 组 `kick: running=0 quiet=3xxx ms` + `round done`；改后窗口内只剩 12 条 `POST kicks`、`PjSync` 全程零 `kick:`，结束那一刻一轮 `PUT + pull/pregnancies/conflicts`，首页胎动卡从 0 变「2 次会话 · 共 24 次」。
- **做法**: 高频写（逐下点击）不踢整轮，只累加本地计数；把「同步」挂在离开路径上（结束、关闭、退出）各一次。同时保住离线分支：离线落库那条 `requestSync` 是**上送**语义（outbox 有货），不能一起删。判断标准不是「刚写了一次」，而是「这次写完之后，有没有人马上要看镜像」。

## L-243 push 成功也要回写基准：只 `removeOp` 不写 `server_updated_at`，下一笔会被自己刚推的版本判成冲突

- **Seen**: 1×（2026-12-20 第 167 轮，`sync/SyncEngine.kt#pushAll` + `data/SyncStore.kt` + 服务端 `services/sync.js`）
- **状态**: FIXED（服务端回带 `applied_rows`；客户端 `setServerUpdatedAt` + `rebasePendingOps`）
- **判据**: ① 一条 push 成功之后，服务端那行的 `updated_at` 才算「这一行的当前版本」，本地 `sync_row.server_updated_at` 必须立刻跟着走，否则本地基准就是错的；② 不能指望「下一轮 pull 会把它补上」—— `pullAllInner` 对 `hasPending` 的行走 skip，pull 一旦失败（网络抖 / 503 / 响应被截断）就没有补的机会；③ 判冲突用的是 `baseTs !== serverTs`：base 旧、server 新（而新版本其实是自己刚推的）⇒ 必然假冲突，用户看到「两边都像自己写的」冲突页；④ 修冲突不能只靠「忽略一次」，要让服务端把「我这次写成了什么版本」明确回带（`applied_rows`），客户端按 `op_id` 把同一条 pending op 的 base 抬上去 —— 只抬「base 仍是旧值」的那些，家人中途真改过的照旧冲突。
- **症状**: 掐掉 pull 后连改两次同一行 `daily_record`（61.2 → 61.5 → 再记血压），第二次 `push applied:0 conflicts:1`，冲突页 `base 02:46:33 / server 02:48:13`，两边都是用户自己写的。
- **根因**: `pushAll` 收到 `applied` 只 `store.removeOp(opId)`；`pull` 是唯一把新 `updated_at` 写回本地的路径，而它恰好在这一轮失败了。
- **证据**: 旧代码现场 `applied:0 conflicts:1` + 冲突行 base/server 如上；新代码同场景（App `base_url` 指向只掐 pull 的垫片）`pushed=1 pulled=0 err=HTTP 503`、服务端 `weight 63 @ 02:59:10`、本地 `base 02:59:10`（pull 明确失败，基准只可能来自 `applied_rows`），紧接着血压改 120/80 → `applied:1 conflicts:0`。
- **做法**: push 的响应要能回答「这行现在的版本号是多少」；客户端拿到就落库并抬 pending op 的 base。顺带把逐行 `bump()` 包进 `beginBatch/endBatch`，别让基准回写把看板重开一遍。

## L-244 验证垫片要确认「被测进程到底走不走系统代理」

- **Seen**: 1×（2026-12-20 第 167 轮，`.verify/<round>proxy.py`）
- **状态**: 已规避（垫片改成「把 `base_url` 指到垫片端口」）
- **症状**: 垫片日志只有 `GET /generate_204`、`CONNECT www.google.com:443`，业务请求一条都没进来；
  同一轮 `logcat` 显示 `pulled=1 err=null`，现场被判成「修完没生效」，白跑两轮。
- **根因**: 只看「系统代理设上了」就假定被测进程会走它，忽略了 `AppContainer` 给 `ApiClient` 传的是
  `Tailnet.proxyFor(host, allTraffic)`，LAN 地址直接 `Proxy.NO_PROXY`。
- **做法**: 造网络异常前先做一次「死端口探测」；能反向代理（改 `base_url`）就优先用反向代理，
  改完记得把偏好还原并 force-stop 重启验证。
- **判据**: ① 系统代理生效 ≠ 目标 App 走它；② 把代理指到没人监听的端口，看业务请求是失败还是照旧成功 ——
  系统 `generate_204` 会进日志、业务请求不进，这就是「走了」与「绕过去了」的区别；③ 想让中间人对业务请求生效，
  就把「服务端地址」本身换成垫片端口（等价于反向代理），别去动系统代理设置。
- **证据**: 2026-12-20 第 167 轮 `r167proxy.py`：系统代理只收到 `generate_204` / `CONNECT`，业务请求 0 条；
  改成把 `base_url` 指到垫片端口后，同一脚本立刻打印 `掐断 GET /api/v1/sync/pull`。

## L-245 `run-as` 往外重定向写文件：必须绝对路径 + 内层 `sh -c`

- **Seen**: 2×（2026-12-20 第 168 轮，改模拟器 `shared_prefs/pj_prefs.xml`）
- **状态**: 已规避
- **症状**: `adb shell "run-as com.xiaoke799.pregnancyjournal cat /data/local/tmp/x > shared_prefs/pj_prefs.xml"` 直接报
  `can't create shared_prefs/pj_prefs.xml: No such file or directory` —— 明明应用目录下就有这个文件。
- **根因**: 外层 `adb shell` 的 cwd 是 `/`（或 `/data/local/tmp`），`run-as` 只切了「以谁的身份执行」，
  没切 cwd；相对路径 `shared_prefs/...` 于是被拼到 `/` 上。
- **做法**: 写成
  `adb shell "run-as <pkg> sh -c 'cat /data/local/tmp/x > /data/data/<pkg>/shared_prefs/pj_prefs.xml'"`
  —— 绝对路径 + 内层 `sh` 负责重定向；写完立刻 `cat` 回来核对一遍。
- **判据**: 改完在同一路径 `cat` 回读能读到新内容；若报 `can't create … No such file or directory`，
  先怀疑相对路径被拼到了 `/`。
- **证据**: 2026-12-20 第 168 轮改 `shared_prefs/pj_prefs.xml`：相对路径写法连续两次失败，
  绝对路径 + 内层 `sh -c` 一次成功。

## L-246 反向代理垫片：只改 `base_url` 不够，还得堵住 `/sync/state` 的局域网地址与 keep-alive 复用

- **Seen**: 3×（2026-12-20 第 168 轮，`--delay` 版只掐 `/sync/pull` 的垫片）
- **状态**: RETIRED（理由：手法已固化在 `.verify` 的反向代理垫片脚本里，不需要进通用规范）
- **症状**: ① 垫片在跑、`base_url` 也指向它，但同步照样 `pulled=3 err=null`，服务端日志里 push 之后紧跟一条
  `GET /sync/pull → 200`，垫片日志里却一条 pull 都没有；② logcat 里时不时出现
  `已拿到局域网地址 http://192.168.1.190:7801，下次请求优先走局域网`。
- **根因**: 两个独立的旁路。① `/sync/state` 的 `endpoints.lan` 会把宿主局域网地址交给 App
  （`Endpoints.absorb` 直接写进 `lan_base`），模拟器能直连该地址 —— 于是 pull 绕过只改了 `base_url` 的垫片；
  `Endpoints.markSuccess` 还会把「真连上的那条」再记回 `lan_base`，清空一次不够。② 代理用 `pipe` 双向转发时，
  **同一条 keep-alive 连接上的后续请求会被原样透传**，垫片只能看见连接上的第一条；本轮就是 push 与 pull 复用了
  同一条连接，被拦的反而是下一次新建连接里的 pull。
- **做法**: · 地址：把 prefs 的 `base_url / lan_base / last_good_base` 三个槽**全部**指向垫片端口，并让垫片把
  `/sync/state` 响应里的 `endpoints.lan / tailnet` 改成空数组（App 就不会再学回真地址）；· 连接：解析每条请求的
  header，**强制 `Connection: close`**，header 与 body 分开拼（body 字节混进 header 会让服务端回 400）。
- **判据**: 先做一次「停掉垫片 → 同步应报连不上」的对照；垫片日志应同时出现 push 与 pull 两条，
  只有一条说明 keep-alive 透传或 LAN 地址旁路还在。
- **证据**: 2026-12-20 第 168 轮：先复现「push 进垫片、pull 绕过」，`/sync/state` 改空数组 +
  `Connection: close` 后两条都出现在垫片日志里。

## L-247 临时故障垫片的日志必须带时间戳

- **Seen**: 1×（2026-12-20 第 167 轮 `r167proxy.py`；第 168 轮补成 `r168proxy.py` 后才发现前一轮对不上时）
- **状态**: 已规避
- **症状**: 垫片日志只有 `掐断 GET /api/v1/sync/pull`，没有时刻；要跟 `logcat`（设备钟）与服务端日志（NAS 钟）对时，
  只能靠猜顺序，于是「这次 503 到底对应哪一轮」说不清。
- **根因**: 日志函数图省事只打动作不打时刻，而三个时钟（设备 / 垫片 / 服务端）本来就不同步。
- **做法**: 每行前缀 `[proxy] HH:MM:SS`（`time.strftime`），并在关键分支（转发 / 掐断 / 改写）各打一行；
  对比时以服务端 `reqId` 递增为准，时间只用来定位。
- **判据**: 任取一行垫片日志，能否与同一时刻的 `logcat` / 服务端 `reqId` 对上；对不上就是缺时间戳。
- **证据**: 2026-12-20 第 167 轮 `r167proxy.py` 无时间戳导致对不上，168 轮 `r168proxy.py` 加
  `[proxy] HH:MM:SS` 后一次对上。

## L-248 冷启动后 pull 落库晚于首屏渲染：页面先画的是上一版条数

- **Seen**: 2×（2026-12-20 第 169 轮，清单页冷启动后看不到刚在服务端新建的条目）
- **状态**: 已规避（判据改成「切一次 tab 再看」，不当缺陷报）
- **症状**: `am force-stop` + `am start` 后进清单页，顶部仍写 `全部 0/89`，而网页端明明有 90 项；
  过一两秒日志出现 `round done: pushed=0 pulled=1 err=null`，此时点一次「首页」再回「清单」就变成 `0/90`。
- **根因**: 首屏渲染读的是进页面那一刻的本地库；冷启动的同步轮（`runSync` 里 pull → 落库 → bump epoch）比首屏晚，
  Compose 拿到的是旧快照。数据层没错，是**时序**问题。
- **做法**: 验证写路径时，凡「冷启动后应该看到某条」，都要等一轮 `PjSync` 的 `round done` 再判断；
  页面没刷新就切一次 tab（或下拉，按页面而定）触发重读。截图取证要拍「刷新后」的那一帧，
  否则会被误判成 pull 丢数据。
- **判据**: 等一轮 `round done`（或切 tab 重读）后条数是否变对；只有「冷启动首帧」错、刷新后对 ⇒ 时序问题，
  不是丢数据。
- **证据**: 2026-12-20 第 169 轮清单页：冷启动 `0/89` → `pulled=1` 后切 tab 变 `0/90`，库快照两处都是 90 行。

## L-249 纯图标按钮（行尾 ✕）的点击坐标：文本 y + 像素扫 x 两路交叉定位

- **Seen**: 3×（2026-12-20 第 169 轮，清单行尾 ✕；此前多处纯图标）
- **状态**: RETIRED（理由：坐标定位手法已写进验证脚本注释，属验证脚手架技巧，不需要进通用规范）
- **症状**: `uiautomator dump` 只给出这一行的**文本**节点（`R169B-web` 的 `180,2037-1144,2088`），
  ✕ 是一个没有 text/content-desc 的图标，dump 里不存在；直接按「行中偏右」猜 x 会点到「自定义」徽章或空白。
- **根因**: Compose 图标按钮没有 text/content-desc，`uiautomator dump` 里只有同行文本，坐标只能从文本行 +
  颜色扫描推。
- **做法**: ① 先用 dump 里同一行文本的 y 中心（`(2037+2088)/2 ≈ 2062`）锁定行；② 再在这一行的高带上做像素扫描
  找目标色（本轮 ✕ 是红色系：`r>140, g<120, 且为细描边`），得到 `x 1213–1238` → 取中点 `1225`；③ 浅色主题下
  ✕ 与粉底「自定义」徽章同色系，阈值容易整段扫空 —— 这时退回「文本 y + 目测 x」直接点，点完立刻用
  `uiautomator dump` / 库快照确认动作是否真的生效。
- **判据**: 点完必须看到对应副作用（`outbox` 出现该 op / 页面条数变化 / 库快照变化），只看到「按钮高亮」不算点到。
- **证据**: 2026-12-20 第 169 轮清单行尾 ✕：dump 行 y `2037–2088`、像素扫描 x `1213–1238` 取中点 1225 命中，
  `outbox` 出现 delete op。

## L-250 「退游标拉取」会静默覆盖「本地改过、没排队」的行

- **Seen**: 1×（2026-12-20 第 170 轮，设置「数据对账」的第四个按钮）
- **状态**: 已修（`ui/SettingsAudit.kt` `pullDown`：先 `requeueStale` 再退游标）
- **症状**: 库里同时存在「内容与 NAS 不同、没排队」(stale) 和「只在 NAS」两种差异时，点「把游标退到 … 拉下来」，
  那条本地改动**凭空变回 NAS 版本**（payload 与 `server_updated_at` 一起被覆盖），没有任何提示；随后还可能因为
  base 变了而让「重新排队」再也推不上去。
- **根因**: `pullAllInner` 只跳过 `hasPending`（有 op）的行。stale 行恰恰是「改过但没进 outbox」，
  所以退游标后它重新出现在 pull 结果里，客户端照常整行覆盖。对账卡把「另有 N 条内容与 NAS 不同、没排队」的红字
  和这个按钮摆在一起，用户很容易先点错的那一个。
- **做法**: 退游标之前，把 `report.tables` 里所有 `stale` 行 `requeueStale` 进 outbox → 跑一轮 `runSync()`
  （该冲突就冲突，本地改动从此有 op 护着）→ 再 `rewindAndSyncAwait(since)`；最终提示里把「刚才顺手排了 N 条」
  一起说出来，否则冲突页凭空多一条没人知道哪来的。
- **判据**: 同形态造两次，比较「点完之后本地 payload 的 name」；改前是 NAS 原名、改后应仍为本地那个名字，
  且 `conflict` 里出现 `base=旧 server=新` 的待决定行。
- **证据**: 2026-12-20 第 170 轮：修前 `r170-s7-pulldown.png` 里本地改的 R170stale2 变回 NAS 内容；
  修后 `r170-s11-pulldown-fixed.png` 逐表相等 179/179。

## L-251 换 App 的 SQLite 文件：必须先 `force-stop`，否则替换的是「没人再读的旧 inode」

- **Seen**: 1×（2026-12-20 第 170 轮造对账现场）
- **状态**: 已规避
- **症状**: `adb exec-out cat databases/pregnancyjournal.db` 抓库 → Python 改好 → `push` + `run-as cp` 放回，
  之后进页面看到的仍是**旧数据**（改的内容一条不见），甚至新写入的部分会被旧进程回写覆盖。
- **根因**: 应用进程还开着，SQLite 持有的是旧文件的 fd / inode；`cp` 只是把新文件换到目录项上，
  旧进程继续用旧 inode 读写，两者互不相干。
- **做法**: 抓库 → 改 → **`am force-stop <pkg>`** → `push` 到 `/data/local/tmp/` →
  `run-as <pkg> sh -c 'cp /data/local/tmp/x <pkg>/databases/'` → `am start`。放回后顺手 `ls -l databases/`
  看时间戳（`-journal` 为 0 字节是正常状态，SQLite 会自己回滚）。
- **判据**: 替换后 `ls -l databases/` 时间戳变新，且进页面看到的是新内容；看到旧内容 ⇒ 进程还抱着旧 inode。
- **证据**: 2026-12-20 第 170 轮：不 force-stop 直接 `cp` 后进页面仍旧数据；加 `am force-stop` 后一次生效。

## L-252 网页端没有本地库：App 那套「对账」口径搬到网页上恒等于零

- **Seen**: 1×（2026-12-20 第 171 轮，用户要求「对账卡给网页端也做一份」）
- **状态**: 已规避（改成 NAS 自查口径）
- **症状**: 直接照 App 卡做「手机 / NAS / 只在手机」三格搬到网页，网页上永远是「全部对齐」——
  因为网页根本不存本地副本，那三格恒等；用户点开只会得到一张永远绿的假卡。
- **根因**: 网页端每次都是实时调 `GET /api/v1/...` 打服务端（`frontend/src/api/sync.ts` 自己注释写着
  「提交/拉取是给 App 用的，网页不调 —— 网页自己就是服务端」），没有 `sync_row` / `outbox` / 游标。
- **做法**: 换问题而不是换皮肤。网页这张问「**NAS 自己干不干净**」（孤儿行、没有 `updated_at`、
  同一天多行、过期删除留痕、文件索引指向不存在文件），并在卡片里明写「手机本地有没有没上来的，去 App 那张卡查」。
  两个口径都要在文档里说清，别让用户以为是同一个数。
- **判据**: 网页上「只在手机 / 只在 NAS」两格恒为 0 ⇒ 口径搬错了；网页该问「NAS 自己干不干净」。
- **证据**: 2026-12-20 第 171 轮：`frontend/src/api/sync.ts` 头注释自证网页不调 push/pull；
  网页巡检实拍 `363/6/0`（问题数为真）。

## L-253 服务端也是内存库：进程在跑时改盘上的 `.db` 无效（与 L-251 同源）

- **Seen**: 1×（2026-12-20 第 171 轮造对账现场）
- **状态**: 已规避
- **症状**: 用 Python 往 `.verify/<round>-data` 的 `pregnancyjournal.db` 插一条「没有版本号」的行，
  再刷新网页，巡检还是旧结果（新行不出现）；更糟的是服务端下一次落盘会把 Python 的改动**覆盖掉**。
- **根因**: 服务端用 `sql.js`，整库读进内存，运行期只认内存副本；盘上文件只是上次 `persist()` 的快照。
- **做法**: **停实例 → 改库 → 再起**（`Get-NetTCPConnection -LocalPort 38472 | Stop-Process`）。
  凡是「造现场」都要先想一句：这份数据是谁的内存？
- **判据**: 改完先 `curl /sync/audit`（或对应只读接口）确认新数据看得出来，再去点 UI。
- **证据**: 2026-12-20 第 171 轮：Python 改 `.verify/<round>-data` 库后刷新网页不出现新行；
  停实例改库再起后巡检立刻认到。

## L-254 无头 Edge 截图：「远端 clip + `captureBeyondViewport`」会得到纯白图

- **Seen**: 1×（2026-12-20 第 171 轮拍网页对账卡）
- **状态**: 已规避
- **症状**: `Page.captureScreenshot` 带 `captureBeyondViewport: true` 且 `clip` 落在视口之外（页面下方那张卡）时，
  返回的图整张白底，什么都不画；同一段代码只截视口内区域则正常。
- **根因**: 无头模式下视口外区域没有栅格化，`clip` 只是裁一块未绘制的表面。
- **做法**: 先用 `Emulation.setDeviceMetricsOverride` 把视口高度调成目标元素的高度（宽 430 × 目标高），
  再 `element.scrollIntoView()`，然后 `Page.captureScreenshot` **不带 `clip`**；拍长卡就一张一张按段设高度。
  想看元素里到底渲染了什么，先 `Runtime.evaluate` 打印 `innerText`。
- **判据**: 整张图纯白/无内容 ⇒ 先看是不是 `clip` 落在视口外；改「setDeviceMetricsOverride 到目标高度 +
  scrollIntoView + 不带 clip」后应能拍到。
- **证据**: 2026-12-20 第 171 轮 `r171-web-audit.png` 首版纯白，改设视口高度后同一元素正常出图。

## L-255 点通 Naive UI 的 `n-popconfirm`：确认按钮不在 `.n-popover` 里

- **Seen**: 1×（2026-12-20 第 172 轮，网页端「删掉这 N 条空索引」）
- **状态**: 已规避
- **症状**: 脚本点开 `n-popconfirm` 之后，`document.querySelector('.n-popconfirm-body').closest('.n-popover')` 返回 `null`，
  按「弹窗里找按钮」的思路点不到「确认」，页面看起来毫无反应（其实只是没点中）。
- **根因**: Naive UI 把 `n-popconfirm` 渲染成 `.n-popconfirm-body` + 一层 `.n-popover` 之外的容器，
  层级不保证能被 `closest` 串起来；往 `.n-popover` 上找按钮是不可靠假设。
- **做法**: 不看容器，直接扫**全局可见的 button**：`[...document.querySelectorAll('button')].filter(x => x.offsetParent !== null)`，
  再按文本 `/确定|确认|是的/` 取最后一个（弹窗里那个）。点完立刻回读回执文字或库，别只看「点了一下」。
- **判据**: 点前「待处理 8」→ 点后「5」且 `.ad-note` 出现，库回读行 0 条 + 留痕时间戳，三处都对上才算通。
- **证据**: 2026-12-20 第 172 轮：`8→5→3` 三处对上（页面计数、`.ad-note` 回执、库回读与留痕时间戳）。

## L-256 造「缩略图缺失」必须在服务端运行期删文件：`media-backfill` 启动时会补出来

- **Seen**: 1×（2026-12-20 第 172 轮造对账现场）
- **状态**: 已规避
- **症状**: 往库里插入照片行、把 `thumbnail_path` 指向不存在的文件，重启服务端后巡检却报「没有缺文件」；
  查库发现 `thumbnail_path` 已经被改成原图路径，巡检自然查不到。
- **根因**: `services/media-backfill.js` 在启动时会给缺缩略图的行补一张（补不出来就回落成原图路径），
  所以「启动前改库」这种造法会被服务自己修掉。
- **做法**: 要验「只报不修」的缩略图档位，就在**服务端跑起来之后**把真实的 `_thumb.jpg` 删掉（先备份），
  巡检立刻能看到 `missing=thumb`；验完再放回去。反过来，「主文件缺失」不受影响，直接改库即可。
  这条也说明了为什么「缩略图缺失不能当可删项」—— 服务端会把原图顶上去，行本身是好的，真删了才是破坏数据。
- **判据**: 启动后巡检仍报「没缺文件」而 `thumbnail_path` 已变成原图路径 ⇒ 被 `media-backfill` 补掉了，
  得在运行期删文件造现场。
- **证据**: 2026-12-20 第 172 轮 `r172seed.py`：启动前改库三次都被补回；运行期删 `_thumb.jpg` 后立刻看到
  `missing=thumb`。

## L-257 重启真服务端必须带 `STATIC_DIR`：否则网页直接 404「请求路径不存在」

- **Seen**: 1×（2026-12-20 第 172 轮，重启 7801/38471 让新路由生效）
- **状态**: 已修（补 `STATIC_DIR` 再重启，`web=200`）
- **症状**: 只带上 `PJ_DEVICE_PORT / PJ_TCP_PORT / STORAGE_DIR / FNOS_SOCKET_PATH` 重启后，
  API 一切正常，但浏览器打开 `/app/pregnancyjournal/` 得到 `{"error":"404","message":"请求路径不存在","static_dir":"…\\app\\server\\node"}`。
- **根因**: 网关的静态目录默认取进程 cwd（`app/server/node`），没设 `STATIC_DIR` 就找不到 `app/ui` 里的前端产物；
  旧进程是带着这个变量起的，重启时漏掉就「悄悄降级」。
- **做法**: 起服务前一次把五个变量都写全（`STATIC_DIR=<仓库根>/app/ui`）。重启后立刻验两件事：
  `curl -o nul -w '%{http_code}' /app/pregnancyjournal/` 应为 200，`/api/v1/sync/audit` 应有 `code:0`。
  「端口起来了」不等于「服务还原了」—— 换进程时把 env 清单当成部署脚本抄一遍。
- **判据**: 网页 404 且响应体里的 `static_dir` 指向 `app/server/node` ⇒ 漏了 `STATIC_DIR`；补上后应 200。
- **证据**: 2026-12-20 第 172 轮：重启进程 50936 漏 `STATIC_DIR` 出 404，改 61500 带上后 200。

## L-258 无头 Edge：`--window-size` ≠ 视口宽，`Emulation` 必须在 `navigate` 之前设

- **Seen**: 1×（2026-12-20 第 172 轮拍二次确认弹窗）
- **状态**: 已规避
- **症状**: 弹窗右半截被裁在屏外，看着像「UI 撑出屏幕」；实测 `innerWidth=504`、弹窗 `width=504`，
  而截图只有 430 宽 —— 其实布局是在 504 上排的。
- **根因**: `--window-size=430,1600` 只改窗口外框（无头模式下还带边框/缩放），视口另算；
  而 `Emulation.setDeviceMetricsOverride` 如果在 `Page.navigate` 之后才调，页面早就按旧视口排版完成，
  重排不会重算弹窗的定位与换行。
- **做法**: 顺序改成 `Page.enable → setDeviceMetricsOverride(430×高, mobile:true) → Page.navigate`；
  判断「是不是真溢出」先打印 `innerWidth` 和目标元素 `getBoundingClientRect()`，别凭截图的裁边下结论。
  同时修的真问题：手机版网页里 Naive `n-popconfirm` 仍会按最长一行排到 504 宽，已在 `AuditCard.vue` 加
  `@media (max-width: 640px)` 限定 `.n-popconfirm` 320 / 正文 300 且允许换行。
- **判据**: 截图宽 ≠ `window.innerWidth` ⇒ 视口没按预期设置；先打印 `innerWidth` 与元素
  `getBoundingClientRect()` 再判「是否溢出」。
- **证据**: 2026-12-20 第 172 轮：`--window-size=430` 实测 `innerWidth=504`，改「先 `Emulation` 后 `navigate`」
  后弹窗 320 宽全在屏内。


## L-259 「未决事项」清单会烂成死条目：动手前先按代码核实，划掉也要留证据

- **Seen**: 1×
- **状态**: OPEN
- **症状**: README 的「未决事项」挂着十几轮前的疑问，看着像欠账，实际早就做完了（本轮一次核出 4 条）
- **根因**: 清单只加不减 —— 做完了没人回头改那一行，下一轮的人（也是我）照着清单继续「找缺口」，
  等于把已经解决的问题当新问题重新分析一遍
- **判据**: 判定「已实现」必须同时看到 **导出/定义** 和 **调用点/UI 显示**，只看到函数存在不算：
  `pruneOrphans()` 要看到 `server.js` 启动时调用；`DISPLAY_NAME` 要看到 `uploadName` 与 `PendingDiaryImage.displayName`
  都用了它、且 `DiaryScreen` 的待补传卡片真的显示
- **做法**: 划掉时用 ~~删除线~~ 保留原以为的问题 + 一句「谁在哪实现的 + 文件/函数名 + 轮次」，
  别直接删行（后人看不到「曾经以为是缺口」的判断过程）
- **证据**: 2026-12-20 第 173 轮：`services/diary-images.js` `pruneOrphans` / `ui/DiaryEditor.kt` `OpenableColumns.DISPLAY_NAME` /
  `ui/PhotoImages.kt` `imagePreviewFailed` / `r172-orphan-backup.json`

## L-260 破坏性确认框必须写「会连带删掉什么」，数量口径要先去重

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 删日记的确认框只说「删除后无法恢复」，删完才发现相册里那几张插图也没了，且没有回收站
- **根因**: 服务端的级联（`cleanupUnused()` 删 `photos/diary` 文件）发生在 API 里，确认框文案是文案作者手写的，
  两者之间没有任何「把后果写进确认框」的约定
- **判据**: 任何 `DELETE` 服务端会连带删文件的入口，确认框必须出现「文件/记录数量 + 会一起删」的句子；
  数量按**文件名去重、忽略 `?`/`#`、`image_urls` 与正文 `<img>` 两处来源一起认** —— 同一张图常在两处都存
- **做法**: 有图才加句子（N=0 不出现噪音句）；App 端再把「还没传上去的占位图会从手机丢弃」单独说一句，
  因为那批字节根本不在 NAS 上，混在一句里会骗人
- **证据**: 2026-12-20 第 173 轮：`DiaryView.vue` `diaryImageCount()` / `DiaryScreen.kt` `diaryImageCounts()`；
  真删后盘上文件消失 + `sync_tombstone` 留痕 `07:00:53`


## L-261 同一类写操作有第二条入口（同步 push）时，业务接口里的副作用必须搬进共用函数

- **Seen**: 2×
- **状态**: OPEN
- **症状**: 手机在日记编辑器里点 ✕ 删掉一张插图再保存 → 库里已经没有这张图的引用了，NAS 上文件还在，
  `/api/v1/daily-records/diary/<file>` 照样能直接打开；只有重启时 `pruneOrphans()`（还要求 mtime 超 24h）才收
- **根因**: 删日记插图这件事写在 `routes/diary.js` 的 PUT/DELETE 里，同步 `POST /sync/push` 的 upsert
  分支是另一条路（`_applyUpsert` 只有一句 `UPDATE … SET`）。同一份副作用在两个入口各写一份，
  后加的那条必然漏（第 148 轮的 push 删除级联是同一个坑的上一版）
- **判据**: 新加任何「改 / 删」入口时，先问「这条业务接口在改完之后还做了什么不可逆的事（清盘 / 级联 / 留痕）」；
  有，就把那段抽成 `services/*` 里的函数，两个入口都调它。审的时候反过来查：`_applyUpsert` 里出现过表名特判，
  就要核对业务路由里同名表是不是也做了同样的事
- **做法**: 抽 `diary-images.pruneRemoved(db, beforeNames, afterRow, exceptId)`，网页 PUT 与 sync upsert 都调；
  共用 `cleanupUnused()` 的「别人还指着它吗」一查，共享引用的图不会被误删
- **证据**: 2026-12-20 第 174 轮：改稿双入口各建一篇带图日记，改完盘上文件都消失，日志
  `日记 18570183… 改稿：清掉 1 张不再引用的插图`；共享同一张图时 PUT/push 删一篇文件都保留，删第二篇才消失

## L-262 自检工具只覆盖「有独立路径列」的表，换个存储形态就报假绿

- **Seen**: 1×
- **状态**: OPEN
- **症状**: NAS 对账卡报 `issues=0 / NAS 这边没有发现问题`，可日记里明明有一处裂图 ——
  真库 `dy-2863971d…`（12-13「r15 para」）引用的 `f0c0c40c….png` 在 live 存储里不存在
- **根因**: `findMissingFiles()` 按 `MAIN_PATH_COL` 只扫 `pregnancy_photo.file_path` / `checkup_report.file_path`
  两张表；日记的图地址在正文 HTML 与 `image_urls` 里，没有独立列，这类「藏在文本里的文件引用」天然被漏掉，
  而且漏掉的表现不是报错、是**报干净**，比不查更危险
- **判据**: 写「NAS 自检」时按**文件的来源**枚举而不是按表枚举：每条 `file_path` / `thumbnail_path` /
  正文 `<img src>` / `image_urls` / 报告附件都要有对应检查；新加一种存储形态（新表、新正文占位）必须同步加检查，
  否则宁可那一项显示「未检查」，也不要计入「无问题」
- **做法**: 同一函数补 `missing:'diary'` 一档（`namesOfRow` + `filePathOf`），前端 `fileGroups` 三档展示；
  **只报不修** —— 自动删正文会连用户的字一起丢，补救只能在网页端那篇日记里重新上传
- **证据**: 2026-12-20 第 174 轮：改前 `GET /sync/audit` `357 行 / issues 0`；改后 `issues 1`，
  明细指名 `2026-12-13 r15 para`；网页卡（`r174-web-audit-diary.png`）标签「日记插图缺失 1 张」


## L-263 「只报不修」的诊断必须配一个能落地的动作，否则明细等于让用户自己去翻

- **Seen**: 2×
- **状态**: OPEN
- **症状**: 对账卡报「日记插图缺失 1 张」却没有任何入口（明细只有「2026-12-13 r15 para」一行）；
  App 里同一条日记只剩一个破图标，既看不出是断网还是 NAS 上真没了，也没有「再试一次」的地方
- **根因**: 两处都把「结论」当成了「功能」。只报不修这一档是刻意的（删正文会连用户的字一起丢 / 自动删图可能删掉能打开的图），
  但没有接着问「那用户现在怎么办」；App 破图分支同样假定 162/164 的「网络恢复自动重拉」能兜住，
  可它只覆盖「断网→恢复」，覆盖不了「网一直通、文件真没了」
- **判据**: 任何「只报不修 / 降级占位」的 UI，落地前先问三句：① 用户凭这一屏能不能**自己去处理**？
  ② 处理路径要不要跨页面（要 → 给可点入口并带定位参数）？③ 失败态能不能**重试**，重试有没有真实发出请求？
  （证据要看服务端日志条数，不能只看「点了没崩」）
- **做法**: 对账卡日记档加「去「<日期 + 标题>」这篇日记」→ `#/diary?focus=<id>`，DiaryView 认参数：
  命中列表滚到 + 开预览 + 粉框高亮，不在第一页按 id 单取，打不开时区分「已删」/「网络不通」，打开即清 query；
  App `DiaryRichImage` 破图改「图标 + 这张图没取到 / 断网或 NAS 上已不在 · 点一下重试」，点击清位图 + `retry++`
  进同一个 `LaunchedEffect`
- **证据**: 2026-12-20 第 175 轮：无头 Edge 点按钮 → `hash #/diary`、预览 `2026年12月13日 / r15 para`、卡带粉框；
  App 点一下 → 服务端该图请求 3 → 4 条（确实重发）；补回文件后再点 → `serving file` + `→ 200`，图当场显示

## L-264 判定「文件缺失」之前先查历史快照：同名字节一致的副本往往就在旁边，补回比删索引更对

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 对账卡把 `f0c0c40c….png` 判为「日记插图缺失」，按只报不修的口径只能等人重新上传；
  但同一仓库的 `.verify\nas-r30 … nas-r46` 里躺着 17 份同字节副本（338,347 B、文件名字符串完全相同）
- **根因**: 「缺失」只查了 live 目录一处，没有把「备份 / 快照 / reports 归档」纳入判断。
  172 轮 `fixFile` 的口径也是「文件不在 ⇒ 删索引」，真遇到有快照的情况就直接毁掉了唯一正确解
- **判据**: 任何「找不到文件 ⇒ 建议删除引用」的动作，执行前必须先扫一遍同名文件的其他来源
  （备份目录、历史快照、`backups/*/files/…`）；找得到且字节数一致就**补回**而不是删引用；
  只有确认哪里都没有，才允许删索引（并且要保留留痕）
- **做法**: 第 175 轮手工从 `nas-r46` 复制同名字节一致的文件回 live（保留原 mtime），随后 App / 网页同一次点击都 200，
  巡检 `issues 1 → 0`；同时核过 `pruneOrphans()` 读的是 `content + image_urls` 两处引用，这份补回的图有引用、不会被下次启动清掉
- **证据**: 2026-12-20 第 175 轮：`nas-r30…r46` 17 份 `338,347 B` 同字节副本；补回后 `r174audit.py` `357 行 / issues 0 / conflicts 0`，
  App `r175-app-retry-ok.png`、网页 `r175-web-diary-fixed.png` 均正常显示

## L-265 「同名文件」不等于「同一张图」：按名字自动补回之前，必须确认备份里只有一种字节内容

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 把 L-264 的「从快照补回」做成自动动作时，备份目录里同一个文件名可能同时躺着两份内容完全不同的文件
  （搬走前那份 / 搬走后被替换的那份）。自动挑一份就写进 live，等于用一个**错的字节**顶替掉用户那张图，
  而且 live 里已经没有原图可回退 —— 比「文件缺失」这个原问题更糟
- **根因**: 「按名字找」是弱身份。文件名（uuid 或原名）在多份备份、多次搬迁、多次重新上传之间会被复用；
  只在字符串层做匹配，就把「同名」当成了「同图」。171–172 轮的空索引清理之所以敢直接删，是因为它的前提是
  「哪儿都没有」，而补回的前提是「别处有」，两者对身份的要求完全不同
- **判据**: 任何「从别处把文件弄回来」的动作，先把候选按**内容哈希**分组：① 只有一组 ⇒ 可以自动执行；
  ② 多组 ⇒ 必须停手，把每组（sha / 大小 / mtime / 来源路径）列给人选；③ 不许做「按大小 / 文件名相似度模糊匹配」
  的自动挑。补回后还要复核大小，并把 mtime 沿用备份那份（相册 / 日记按时间排序，补回来的文件显示成「刚拍的」会错位时间线）
- **做法**: `services/nas-audit.js` 的 `restoreFile()`：现查 live 仍缺 → 扫 `BACKUPS_DIR` 收集同名文件并逐个算 sha256 →
  按 sha 分组 → 一组直接 `copyFileSync` + `utimesSync`，多组返回 `ambiguous + candidates`；`routes/audit.js` 的
  `POST /sync/audit/restore` 把这个分支交回网页，`AuditCard.vue` 列出 `mtime · 大小` 两个按钮让人点
- **证据**: 2026-12-20 第 176 轮：故意在 `backups/backup_r176b` 放一份 2 KB 的别的图（同名）→ 网页点「从备份补回」
  列出 `2026-12-14 05:58 · 330 KB` / `2026-12-20 14:58 · 2 KB` 两个候选、**没有**自动写入；点 330 KB 那份才补回，
  盘上 `338,347 B` 与真机备份 sha 一致（`806ecc90…`）、mtime `2026-12-14 05:58:46`，巡检 `1 → 0`

## L-266 需要把结构化候选交回前端时别用 4xx：本项目的 axios 拦截器会把非 2xx 的响应体 reject 掉

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 「备份里有多个版本，请人选一个」这种**不是错误、但需要前端继续处理**的分歧，如果用 409 返回，
  前端只拿到一句 `message`（`request failed with status code 409` 或后端那句人话），
  `data.candidates` 到不了组件 ⇒ 候选按钮根本渲染不出来，用户看到「失败了」却无从选择
- **根因**: `frontend/src/api/client.ts` 的响应拦截器：`code !== 0` 或非 2xx 一律 `Promise.reject`，
  只把 `data.message` 写进 `error.message`。这套口径是为「错误要显性」设计的（很好），
  但把「需要交互的分歧」也归进了错误 —— 二者都应显性，区别是**分歧要带上可选项**
- **判据**: 服务端要返回「前端还要接着用」的结构化数据（候选列表、可选版本、需要二次确认的分支）时，
  用 HTTP 200 + `code 0` + `data.xxx` 标记，别用 4xx/5xx；真失败（参数错、越权、找不到）照旧 400/403
- **做法**: `POST /sync/audit/restore` 多版本时回 `200 {code:0, data:{ok:false, ambiguous:true, candidates:[…]}}`，
  前端 `restoreFile()` 先判 `data.restored`、再判 `data.ambiguous`，都不满足才当错误抛；
  路由注释里写明为什么不回 409，免得后来人「顺手改规范」
- **证据**: 2026-12-20 第 176 轮：同一份缺文件，多版本时网页拿到两个候选按钮并成功选 330 KB 那份（巡检归零）；
  参数错（越界路径 / 备份无同名 / 文件已在）仍是 400 且提示直接显示在 message

## L-267 「缓存优先」的图片加载会把「NAS 上文件已被删」永久遮住 —— 副本要能显示，也要能被校验

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 手机上日记插图 / 相册瓦片一直显示得好好的，可 NAS 上那张文件其实已经不在了。用户看着图，会以为
  它已经安全备份在家里的 NAS 上；等到换手机 / 清缓存 / 网页端裂图那天才发现，早就没有「早点知道」的机会
- **根因**: `DiaryImages.load` / `PhotoImages.load` 是缓存优先：先看内存 LRU，再 `cacheDir` 里的副本，命中就
  **直接 return，一次网络都不发**。这条捷径本来是为了省流量（很好），但它把「本地有副本」当成了
  「远端还有原件」的证据 —— 而这两件事没有因果关系。网页端不这样：浏览器对图片发的是条件请求
  （服务端 `sendFile` 带 ETag + `no-cache`），还在 304、没了 404 裂图，所以网页从不会撒这个谎
- **判据**: 只要一个东西**远端才是真身、本地只是副本**（图片、报告、视频首帧之外的一切缓存），
  命中副本时就必须补一次「还在吗」的校验，且这次校验要便宜：用 ETag / `If-None-Match`，
  「还在」只花一个 304（实测 0 字节 / 3ms），别为了校验把整张图重下一遍。校验结论要能进 UI：
  没了就把这句话写在图上（`NAS 上已没有这张 · 手机上留着副本，点一下重取`），别让副本继续假装
- **做法**: `net/ApiClient.kt` 加 `BinaryCheck`（`Fresh(bytes, etag)` / `NotModified` / `Gone`）与
  `diaryImageCheck / photoThumbnailCheck / photoFileCheck`；`DiaryImages` / `PhotoImages` 把副本旁写 `.etag`
  侧车，`fromDisk` 先出画面、`recheck` 再问一句；`force = true`（用户点重取）时**不带**校验器，真去要一份 ——
  这样第 176 轮「从备份补回」之后，手机上点一下就能把红字换回图
- **证据**: 2026-12-20 第 177 轮：`GET` 带 `If-None-Match` → `304 / 0 字节`（服务端日志 `→ 304 (3ms)`）；
  删 live 图 → App 重启进日记页显示副本 + 红字标注（`uiautomator` 命中）→ restore 补回 → 点红字 → 标注消失、
  图复原、`.etag` 侧车 20 B；相册 `7e475457` 原图 + 缩略图都挪走 → 瓦片标注 → 补回 → 点击复原

## L-268 「问不到」不等于「没有」：校验外部状态时，失败与否定必须是两个结论

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 只要把「校验一下远端还在不在」做成功能，就会有一半时间校验是**失败**的（断网、超时、网关 502）。
  如果失败也落进「不在」这一档，用户在地铁里打开日记就会看到满屏「NAS 上已没有这张」，比原来的沉默更糟：
  它是在**指控一个没发生的事实**
- **根因**: 二进制/状态校验有三态，代码里却常被写成 `exists?` 的布尔。`try { check() } catch { return false }`
  这种写法把「异常」和「否定」合并了 —— 调用方拿到 false 就必然去渲染坏消息
- **判据**: 任何「去问一个外部系统某件事实」的动作，结果枚举里必须有第三档「这次不知道」；
  UI 在第三档上**保持现状**（照旧显示副本、不加任何警示），只有拿到明确的否定（404 / 410）才说「没了」。
  同理，明确的「在」（200 / 304）也不该被缓存成永久结论 —— 下一次问到的答案可能不同
- **做法**: `ui/ImageNas.kt` 的 `NasState { OK, GONE, UNKNOWN }`；`recheck()` 把所有异常（断网 / 5xx / 解码失败）
  一律返回 `UNKNOWN`，只有 `BinaryCheck.Gone`（403/404/410）才返回 `GONE`；界面 `if (v.state != UNKNOWN)`
  才动标注——`UNKNOWN` 时连标注清掉都不做，避免「断网一次就留下一条错误印象」
- **证据**: 2026-12-20 第 177 轮：飞行模式冷启动进日记页，副本照常显示、**没有任何**「NAS 上已没有」字样
  （实拍 `r177-app-offline.png`，`uiautomator dump` 断言该文案不存在）；同一台机恢复网络后校验才生效


## L-269 按「自然日」归属的活动，跨零点后必须能被第二天接回，否则它会永远挂着

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 23:50 开始数胎动 / 记宫缩，00:10 接着数 —— 第二天进页面，一条会话都查不到（查询条件是
  `session_date = 今天`），人会以为「昨天那次还没结束」而点「开始」，于是新建了第二条会话；昨天那条的
  `end_time` 永远是 NULL。首页一直显示「计时中…」，事后没有任何入口能结束它，日报里那一次的时长也算不出来
- **根因**: 会话的 `session_date` 是**开始那天的自然日**（这是对的：它要归到那天日报），但「接回」的查询
  被写成了「`session_date` 等于今天」—— 把「属于哪一天」和「还在不在进行」两个问题混成一个。前者的答案
  一夜之间就过期了，后者与日期无关
- **判据**: 任何「进页面就能接回未完成动作」的功能（计时器、计数、连续记录），查询条件里**不能只有日期**：
  必须能按「没结束」查出跨日的那条（这里用 `?include_open=1&open_only=1`，`end_time IS NULL`），日期只用来
  算「归哪一天」，不用来当过滤条件。反过来，任何带 `end_time` 的表都要问一句「有没有永远为 NULL 的行」
- **做法**: `GET /api/v1/{contractions,fetal-movements}/sessions?include_open=1&open_only=1`（不带 `date`），
  SQL 加 `AND end_time IS NULL`；参考「今天」由服务端按 NAS 本机日期取（客户端时区/时钟不准也不会差一天）
- **证据**: 2026-12-20 第 178 轮：造 `session_date 2026-12-19 23:50`、`end_time NULL` 的宫缩与胎动各一条，
  改前 App / 网页都查不到（新建第二条、旧行 `end_time` 仍 NULL）；改后两端都能把这条带出来并各自收尾
  （服务端回读 `end_time 00:12:00` / `23:50:00–00:20:00`，`daily_record` 归 12-19）

## L-270 「接回」的阈值只能有一个出处；「收尾」要收在最后一次记录，不能收在「现在」

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 会话挂了一夜再打开，两种做法都伤人：一律接回 ⇒ 页面显示「已计 9 小时 20 分」，实时对照据此
  算出「每小时 0.3 次」⇒ 给一个并不在数的孕妇报假警报；一律用「现在」收尾 ⇒ 把整夜空转算进会话时长，
  当天日报被写成 9 小时的「计数」，同样是假数据。前后端各自算阈值时还会出现「手机说能接回、网页说该收尾」
- **根因**: 「这次还算不算在数」是个需要**时间差**的判断，却被当成布尔状态散落在客户端；而「收尾时刻」
  被默认成「当前时刻」，忽略了会话的真实结束点其实是**最后一次记录的那一刻**
- **判据**: ① 阈值（这里是 2 小时）只在一处定义，客户端只执行服务端算好的 `resumable` / `close_at_hms`；
  ② 收尾时刻取该会话**最后一次子记录**的时间（宫缩 `MAX(contraction.created_at)`、胎动 `MAX(fetal_movement.timestamp)`，
  没有子记录才退到 `created_at`），绝不取 `now`；③ 「接回」与「收尾」两条分支都要有可见的说明（接回 = 琥珀说明条，
  收尾 = 一句「已按最后一次（时刻）收尾，记在前一天」），不能静默改数据
- **做法**: `app/server/node/services/session-carry.js` 是唯一出处（`CARRY_MAX_IDLE_MS = 2h`、`carryMeta()`
  → `{carry_over, resumable, close_at_hms, idle_minutes}`）；`pickResumableSession` / `app/…/ui/SessionResume.kt`
  只做 `keep / stale / expired` 三分，`expired` 用 `close_at_hms` 发显式 `end_time` 的 `PUT`
- **证据**: 2026-12-20 第 178 轮：空转 19.8 小时那条 → `resumable:false / close_at_hms:"00:12:00"` → App 进页即收尾、
  服务端 `end_time 00:12:00`、`session_detail` 归 12-19；最后一次记录在 7 / 10 分钟前那两条 → `resumable:true`，
  App 与网页都接回并显示同文案说明条（`r178-app-fm2.png` / `r178-web-fm-carry.png`）；显式 `end_time` 直连
  `{"end_time":"00:20:00"}` → `23:50:00–00:20:00 / duration_minutes 30`

## L-271 解构出来的变量名不要和模板 ref 同名：`.value` 赋值会静默失效，或者直接抛错

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 网页端接回会话后，「跨过零点」的说明条永远不出现、toast 也不弹，但会话**确实接回来了**（计数、
  明细都对）—— 看起来像模板条件写错，改了条件也没用
- **根因**: `const { keep, stale, expired, carriedFrom } = pickResumableSession(...)` 用一个与模板 ref
  **同名**的局部变量遮住了 ref；随后 `carriedFrom.value = carriedFrom` 其实是给一个**字符串**设 `.value`
  （严格模式抛 TypeError，被 try 吃掉或让后续渲染中断），ref 从头到尾没被赋值
- **判据**: 解构 / 局部变量名与同名的模板 ref 重叠时，一律换名（`carriedFrom: carried`）；凡是给 ref 赋值的
  语句出现在解构之后，先确认左边那个标识符是不是真的是 ref。更省事的做法：接回这类逻辑只在 `onMounted`
  里用 `xxx.value = …`，不要让解构名进入同一作用域
- **做法**: `FetalMovementCounterView.vue` / `ContractionTimerView.vue` 改成 `carriedFrom: carried`；
  同样的坑还有一处**取错变量**：说明条里「几点开始」原来取 `currentStartTime`（那是正在进行的那条宫缩的起点），
  改成单独记 `sessionStartHm = keep.start_time`
- **证据**: 2026-12-20 第 178 轮：改前 `r178-web-fm-carry.png` 无说明条（只有计数），改后琥珀条 + toast 都出现；
  宫缩页改前显示「19:50」（正在进行的宫缩），改后「23:50」（会话起点），与 App 逐字一致

## L-272 阈值按「时间差」判，就别把「是否跨天」混进判据 —— 同一天的空转与跨天的一样会造出假警报

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 第 178 轮给会话接回定了 2 小时阈值，跨零点的场景都对了；可同一天里 16:30 记完最后一次、
  20:00 再进页面，会话照样被接回：宫缩页右下多出「结束本次会话」、还能接着记，胎动页写「已计 3 小时 30 分」
- **根因**: `carryMeta()` 开头写了 `if (sessionDate === requestDate) return null` —— 把「跨不跨天」当成了
  「要不要判」的开关；而客户端把「没有 meta」当成「一定是 keep」。跨天只是「归属哪一天」的信息，
  不是「还在不在数」的判据
- **判据**: 凡是阈值型判断（空转多久、多久算过期、多少天算陈旧），判据里只允许出现**时间差的量**；
  「是否跨天 / 是否跨月 / 是否新的一天」只能用来决定**归属、文案、落哪张日报**，不能参与「是否过期」的判定。
  另一条：缺省值方向要写对 —— 「meta 缺失 ⇒ 认为还在进行」是最危险的那个默认
- **做法**: `session-carry.js` 去掉同日早退，对任何 `end_time` 为空的会话都返回
  `{carry_over, resumable, close_at_hms, idle_minutes}`；两端 `expired` 判据统一成 `resumable === false`；
  过期提示尾句按 `carry_over` 分「记在前一天 / 记在今天」（原来一律写「前一天」，当天过期时昨天根本没这一笔）
- **证据**: 2026-12-20 第 179 轮：同一天 17:20 起、最后一次宫缩 17:25:33、空转 200 分钟 →
  `GET /contractions/sessions?include_open=1&open_only=1` 回 `carry_over:false / resumable:false / close_at_hms:17:25:33`
  （**同一天也带 meta**）；改前旧 APK 把它当当前会话（`r179-app-ct-before.png`），改后进页即 `PUT` 收 `end_time 17:25:33`；
  网页端提示「…已按最后一次宫缩的时刻（17:32）收尾，**记在今天**」

## L-273 首页/卡片上的状态必须与操作页用同一份结论 —— 否则卡片写「计时中」，点进去是空的

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 首页宫缩卡整天写「计时中…」，点进计时页却是一条几小时前就已不动的会话、页面立刻把它收尾回干净态；
  同一时刻两个页面说两套话，用户不知道该信哪个
- **根因**: `GET /dashboard` 的 `contraction_active` 自己定了一套判据（「今天有 `end_time IS NULL` 的会话」），
  与计时页用的 `carryMeta().resumable` 不是同一份结论。卡片是「读模型」，操作页是「写模型」，
  两边各算一遍就必然漂移
- **判据**: 任何「状态摘要」（首页卡片、列表徽标、角标数字）都必须由**操作页同一份判定**产生：
  服务端把结论算一次、放进响应字段（这里是 `contraction_active` + `contraction_stale`），前端只做展示与措辞；
  摘要里出现「进行中/计时中」时，还要给出「停在几点、停了多久」这种可自查的细节
- **做法**: `routes/dashboard.js` 引 `session-carry`，用 `carryMeta` 判 `resumable`；不 resumable 时返回
  `contraction_stale {close_at_hms, idle_minutes, session_start_time}`；两端首页把「计时中」换成
  「上次计时停在 HH:MM（已停 X 小时 Y 分） · 点卡片收尾」，并把同一前缀拼到有当日数据的统计前（`ctEmpty` 也排除 stale）
- **证据**: 2026-12-20 第 179 轮：`GET /dashboard` 回 `active=false` + `stale{close_at_hms:"17:32:04", idle_minutes:200}`；
  网页首页实拍「上次计时停在 17:36（已停 3 小时 20 分） · 今日 2 次会话 …」（`r179-web-home-stale.png`）；
  App 首页同款「上次计时停在 17:25（已停 3 小时 22 分） · 今日 2 次会话 · 共 1 次 · 持续 10 秒」（`r179-app-home-stale.png`）

## L-274 「收尾」不能只靠客户端页面：用户不回来，那笔数据就永远停在进行中

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 12-18 晚上开了胎动计数、记到 21:40 就关掉 App，之后两天没再进那一页 —— 会话永远 `end_time IS NULL`，
  那天的日报只有次数没有时长（统计曲线跟着少一段），首页只查「今天的未结束会话」所以连提示都没有。
  两端页面都「正确」，因为它们的判据都只在**被打开时**运行
- **根因**: 178/179 把「接不接得回来」的判据收到了服务端，却把**执行收尾的动作**留在客户端 ——
  判据集中了，执行没集中，于是「没人打开页面」这种最常见的状态成了漏网
- **判据**: ① 凡是「有时间边界、会被自动结算」的数据（会话、打卡、计划），收尾必须有一个**不依赖用户操作**的触发点
  （启动时 + 周期 timer）；② 它必须复用页面那份判据（`carryMeta`），不能另写一套阈值；③ 反过来必须**放过**
  「还在进行」的（`resumable === true` 一条都不能关，否则打断跨零点的接回）；④ 今天的未结束会话留给页面/首页卡片，
  后台清扫只收**过去的日期**（否则第 179 轮的「上次计时停在 HH:MM」永远没得显示）；⑤ 收尾时刻仍取最后一次记录，
  绝不用 `now`
- **做法**: 新增 `app/server/node/services/session-sweep.js`（`sweepSessions(nowMs)` / `runSweep(reason)` /
  `startSweepTimer()`，间隔 `PJ_SWEEP_INTERVAL_MS` 默认 600s、`0` = 只跑启动、`PJ_SWEEP_ON_START=0` 拍「清扫前」），
  `server.js` 在 `initDb` 后跑一次、`listen` 后起 timer；收完立刻 `rollup.syncFetalMovement / syncContraction` 补当日汇总
- **证据**: 2026-12-20 第 180 轮：12-18 21:10 起、最后一次胎动 21:40 的会话 → 启动日志「收尾 胎动会话 …（空转 2890 分钟，3 条记录）」、
  `end_time 21:40:00`；同日宫缩 20:00 起 → `20:30:00`；`daily_record` 从全 `null` 变 `fetal 3 次 / 30 分钟`、
  `contraction 3 条 / 40s / 10min`；App 与网页记录页 12-18 都由「+」变「3次 · 30min」/「40s · 10min间隔」
  （`r180-app-record-1218-before.png` → `r180-app-record-1218-after.png`、`r180-web-record-1218-before.png` → `…-after.png`）；
  对照组：跨零点 30 分钟前还在记的那条每轮 `kept 1`、今天空转 14 小时的那条不被 SELECT 到

## L-275 后台清扫要与业务写共用一把锁，且「收尾」语句必须幂等；顺带：聚合算法只留一份

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 定时器与「记一条宫缩」交错时会算错会话的条数/均值（先读明细 → 业务插入 → 再写汇总，汇总漏掉最新那条）；
  两台机器 / 两个进程同时在跑时可能出现同一条会话被收两次，`end_time` 被后一次覆盖
- **根因**: 后台任务看起来「不跟用户抢」，实际上它读写的正是用户正在改的那几张表
- **判据**: ① 任何后台写都必须进 `write-queue.serialize()`，与路由写同队，不能旁路；② 收尾用
  `UPDATE … SET end_time = COALESCE(end_time, ?) WHERE end_time IS NULL`（带判空条件 + `COALESCE`），
  重复执行结果不变；③ 「重算汇总」这类算法出现第二个调用方时，抽 `services/*` 导出，**不要复制** ——
  宫缩的跨零点排序与 `avg_*` 分母口径很容易漂
- **做法**: `runSweep()` 包 `serialize()`；两条收尾语句都带 `AND end_time IS NULL`；把 `routes/contraction.js` 的
  `sortBySessionClock` + `refreshSessionAggregate` 抽到 `services/contraction-session.js`，清扫与「结束计时」共用
- **证据**: 2026-12-20 第 180 轮：5 秒档定时器连跑 5 轮，跨零点那条每轮都只出「无需收尾（kept 1）」、无重复收尾；
  抽取后真跑 `POST /contractions/sessions` → 记一条 → `PUT` 结束，回 `total=1 avg_dur=3`（与抽取前一致）

## L-276 两张并排的状态卡必须共用同一个「判据来源」—— 一张会说状态，另一张只报数字，用户就会以为已经记完

- **Seen**: 1×（2026-12-20 第 181 轮，首页胎动卡 / 宫缩卡）
- **状态**: FIXED（`routes/dashboard.js` 补 `fetal_active` / `fetal_stale`；网页 `fetalMovementStatText` + App `statFetalMovement` 四分支同款）
- **症状**: 宫缩卡 179 轮起会说「计时中…」或「上次计时停在 17:25（已停 3 小时 22 分）」，
  紧挨着的胎动卡只写「今日 4 次会话 · 共 29 次」—— 08:00 开过一次计数、之后再没进页面时，
  首页看不出这条会话还挂着，用户以为今天已经记完；空转 8 小时也不计入用时
- **根因**: 「还在不在数」这层结论只在宫缩链路里被算出来（`contraction_active` / `contraction_stale`），
  胎动链路从来没人算 —— 两张卡长得一样、位置并排，读者默认它们描述同一件事
- **判据**: ① 并排 / 同组的卡片如果一张有「进行中 / 已停下」状态，另一张也必须有，且**必须来自同一个函数**
  （这里是 `services/session-carry.js` 的 `carryMeta()`），不允许各自定阈值；② 状态与统计**不互斥** ——
  「计数中… 今日 5 次会话 · 共 31 次」要能同时出现，别用 `return` 把数字盖掉；③ 有过期会话时不算「今天还没记」，
  空态判据必须把状态算进去
- **做法**: `routes/dashboard.js` 按「今天 + `end_time IS NULL`」取一条胎动会话，
  `carryMeta(session_date, todayStr, MAX(fetal_movement.timestamp) || created_at, now)` →
  `resumable` 给 `fetal_active`、否则给 `fetal_stale{close_at_hms, idle_minutes, session_start_time}`；
  两端胎动卡照宫缩卡的四分支写文案，并把 `live` 传给同一个卡片组件
- **证据**: 2026-12-20 第 181 轮：活会话 → `fetal_active:true`，网页与 App 同写「计数中… 今日 5 次会话 · 共 31 次 · 用时 5 分钟」；
  「08:00 起、最后一次 08:05」→ `fetal_stale{close_at_hms:"08:05:00", idle_minutes:881}`，
  两端同写「上次计数停在 08:05（已停 14 小时 41 分） · …」；点卡片进页面后服务端 `end_time 08:05:00`（不是「现在」）

## L-277 同一份「次数」并存两个出处时，必须同屏把差额说出来 —— 而且差额只能有**一个**算法

- **Seen**: 1×（2026-12-20 第 182 轮，首页卡 / 记录页 / 会话明细 / 统计曲线）
- **状态**: FIXED（`daily-rollup.manualDiff()` 单一算法；`/dashboard` 与 `/daily-records/session-detail` 各带字段；网页 + App 卡片与明细弹窗同句）
- **症状**: 首页写「今日 4 次」、点进「查看」只有 1 条 —— 用户第一反应是「我那 3 次被吞了」。
  实际两份数据都对：`daily_record` 的汇总列是**当天记录**（记录页「记一笔 · 追加」手填的几次只进这里），
  `*_session` 是**计数/计时器的会话**（有起止时间、能点开看明细），两条链路写的是两个地方
- **根因**: 汇总列与会话表是两套写入路径（手填 → 直接改汇总；计时 → 结尾回写汇总），
  但 UI 把它们当成一个数字用：卡片从汇总读、弹窗从会话读，中间没有任何一处说明它们可以不同。
  这类「都算对、但并排看着像互相矛盾」的数字，光靠「实现没 bug」说服不了人
- **判据**: ① 两个数字并列出现的地方，**差额必须显式写出**（「含手填 3 次」/「另 3 条是手填/追加补记的」），
  而不是让用户自己减；② 差额算法只留一处导出函数（`manualDiff`），前后端都调它 ——
  各写一遍就会再次出现「网页说 3、App 说 2」；③ 只在真有差时出现，相等时一个字都不加（每日正常记录不该多一行噪音）；
  ④ 差额只解释「记录 > 会话」这一个方向，反向（用户把数值改小）如实并列两个数字、不臆造原因
- **做法**: `services/daily-rollup.js` 增 `manualDiff(recordCount, sessionTotal)` + `summarizeAgainstRecord()`
  并挂到 `getSessionDetail()` 的 `summary`；`routes/dashboard.js` 补 `*_session_total` / `*_manual_count`；
  网页 `fetalMovementStatText`/`contractionStatText` 加「（含手填 N 次）」，`SessionDetailDialog` 加琥珀 `recap` 行；
  App `statFetalMovement`/`statContraction` 加 `manual` 参数、`SessionDetailDialog` 同款 `recap`
- **证据**: 2026-12-20 第 182 轮（真库、未造 fixture）：今天宫缩汇总 4 条 / 33 秒 / 2.5 分，
  会话明细 1 条 1 次 10 秒 → 两端首页「今日 4 次（含手填 3 次） · 持续 33 秒 · 间隔 2.5 分」，
  两端弹窗「当天记录共 4 条 · 会话明细 1 条 · 另 3 条是手填/追加补记的（没有计时明细）」逐字一致；
  胎动 29 = 29 的日子两侧都不显示该行；12-13 旧漂移日同样被 `manual_count 2 / 1` 解释


## L-278 append 表不进增量拉取，就别在客户端拿它重算「当天代表值」—— 抄一半判据等于第二套算法

- **Seen**: 1×（2026-12-21 第 183 轮，统计页胎动 / 宫缩「每日代表会话」）
- **状态**: FIXED（App 统计页改读 `GET /daily-records/session-daily`；本地重算 `representativeSessions()` 整段删除）
- **症状**: 同一天、同一个 App，记录页「查看」弹窗写「6 条会话」，统计页写「最新 2 · 范围 2~9」；
  网页统计页也是 6 次、用时 5 分钟。用户看到的是「我的 4 次哪去了」，而两个地方都没报错
- **根因**: `contraction` / `contraction_session` / `fetal_movement` / `fetal_movement_session` 是 append 表
  （没有 `updated_at`），`services/sync.js` 的 pull 把它们列进 `skipped`，`docs/mobile-sync-protocol.md` 明写
  「请走业务接口按日期查」。手机本地于是只有**自己建的**会话（实测 6 条 / NAS 15 条）。
  更细的一层：本地重算也没抄全服务端的 `sessionSpanSeconds()` —— 跨零点 `b < a ⇒ b + 24h`、
  跨度 > 12h 记 `null` 两条判据都不在，于是跨零点会话直接算不出用时
- **判据**: ① 只有 `tables` 里下发的表才能在客户端当「数据源」用；`skipped` 里的表必须现取业务接口；
  ② 一个数字如果服务端已经算好了（`session-daily` / `session-detail` / `dashboard`），客户端**不要重算第二份** ——
  判据一旦分家，出生证的差异只会在某个边界值上冒出来（本次是跨零点）；
  ③ 服务端明确给 `null`（= 算不出 / 不算）的字段，客户端要 `remove()` 掉本地旧值，不能让 `daily_record`
  的残留数顶上来冒充
- **做法**: `ApiClient.sessionDaily(pid)` → 整孕期一次取回；`StatsScreen` 用 `LaunchedEffect(version, pid)`
  + `Dispatchers.IO` 拉取（15 秒内不重复请求），`chartRows` 按日期覆盖，
  `optDouble(..., NaN)` 为 NaN 时 `remove("fetal_movement_duration")`；本地分支与 `FmRep/CtRep/hmsToSeconds` 删除
- **证据**: 2026-12-21 第 183 轮：造 fixture 12-19 `23:58→00:03` n=6、12-18 `08:00→22:30` n=9 →
  网页 `9 / -`、`6 / 5`；App 修前「最新 2 / 4.9 / 2~9」，修后展开表 12-10 `5/1`、12-13 `4/4`、12-15 `5/2`、
  12-17 `7/2`、12-18 `9 / -`、12-19 `6 / 5`、12-20 `12 / 1` 与网页逐行一致；清理 fixture 后两端同回
  最新 12 / 平均 6 / 范围 3~12

## L-279 「今天是哪天」只能有一个出处：设备时区与 NAS 不一致时，日期也要跟着校准偏移走

- **Seen**: 1×（2026-12-21 第 183 轮，首页孕周 / 记录页默认日期 / 日历「今天」圈）
- **状态**: FIXED（`Dates.today()` = 设备时刻 + `clock_offset_ms`；六处 `LocalDate.now()` 收口）
- **症状**: 同一时刻，网页端写「26周2天 · 距预产期 96 天 · 12-21」，App 写「26周1天 · 97 天 · 12-20」，
  日历的「今天」圈在 20 号。更麻烦的是这时候在 App 点「记一笔」，写进去的是**昨天**那一行
- **根因**: 会话时间早就按 NAS 墙钟算（`ServerClock` 校准出 `clock_offset_ms ≈ 8 小时`，第 143 轮），
  但「今天是哪天」六处仍在用 `LocalDate.now()`（设备墙钟）。同一份数据里，
  一半字段按 NAS 日期、一半字段按设备日期 —— 零点前后必然错位半天
- **判据**: ① 「现在几点 / 今天几号」这类派生量，必须与「写入的数据归属哪一天」用**同一个函数**；
  ② 校准值只留一份（meta `clock_offset_ms`），校准时顺手写给所有消费者（`Dates.nasOffsetMs`），
  不要每个调用点各自读 meta 或各自 `now()`；③ 冷启动第一件事就把上次校准值装回去，
  否则没网的那次启动又会退回设备时间
- **做法**: `Dates` 加 `nasOffsetMs`（`@Volatile`）+ `nasNowMs()`，`today()` / `todayStr()` 由它派生；
  `ServerClock.offset()` / `calibrate()` / `calibrateFromHms()` 三处同步写入；
  `AppContainer.init { ServerClock.offset(store) }`；`Repository.gestation()`、日期弹窗默认值、检查计划倒计时、
  宫缩页 / 日记页的 `LocalDate.now()` 全部改 `Dates.today()`
- **证据**: 2026-12-21 第 183 轮（模拟器 GMT 16:56 / NAS UTC+8 00:56）：修前首页 97 天 · 26周1天、记录页 12-20、
  日历圈 20；修后 96 天 · 26周2天、记录页 2026-12-21、日历圈 21，弹窗「记到 12月21日」；
  在 App 记体重 71.4 → 服务端 `daily_record` **12-21** `weight=71.4`（修前落点会是 12-20）

## L-280 界面里的「此刻」也是数据的一部分：默认时刻用设备墙钟，用户一点确定就把错的时刻写进 NAS

- **Seen**: 1×（2026-12-21 第 184 轮；同一轮在四处踩到：宫缩手动补记默认时/分/秒、时间选择器「现在」、产后保存提示、设置「上次同步」）
- **状态**: FIXED（`Dates.nowHms()` / `Dates.nowHm()` = 设备时刻 + `clock_offset_ms`，四处收口）
- **症状**: 设备 GMT 17:45、NAS UTC+8 01:45 时，宫缩页点「开始时间」弹窗默认 `17:45:04`；用户不改直接确定，
  这串墙钟就原样 POST 上去，网页端把这次宫缩显示在下午，App 明细也显示 17:45 —— 日期按 NAS、时刻按设备。
  设置卡「上次同步」同类：同一刻设备屏 17:51、网页 01:51
- **根因**: 第 143 轮只修了**写入路径**（离线会话用 `ServerClock.hms`），第 183 轮只修了**日期**（`Dates.today()`），
  但 UI 上「默认值 / 提示语 / 上次同步」这些**派生展示**仍在 `Calendar.getInstance()` / `LocalDateTime.now()` /
  `SimpleDateFormat(Date())` 里各拿一次设备时间。默认值不是「显示」，它会变成数据
- **判据**: ① 任何最终会落进 NAS 的值（含弹窗默认值、预填时刻、「现在」快捷键），必须与写入路径同一个函数；
  ② 「几点」和「几号」要同源（同一份 `clock_offset_ms`），否则同一条记录日期对、时刻错；
  ③ 校准值为 0 时退化成设备墙钟，不能引入新的失败模式
- **做法**: `Dates.nowHms()` / `nowHm()`；`ContractionScreen.HmsDialog` 默认三段落改由 `nowHms()` 拆；
  `Components.PjTimePopup`「现在」→ `nowHm()`；`PostpartumScreen` 保存提示 → `nowHm()`；
  `MeScreen`「上次同步」→ `timeText(lastSyncAt + Dates.nasOffsetMs)`
- **证据**: 2026-12-21 第 184 轮：修前弹窗 `17:45:04`（`r184b-manual-default-before.png`），修后 `01:46:43`
  （`r184b-manual-default-after.png`）；不改默认值直接保存 → 服务端 12-21 会话 `6e89321e…` 明细
  `01:46:43 → 01:47:44`、`session-detail` 回读 `01:48:01 / count 1 / avg 61`、App 明细「01:48 · 1 条 · 61 秒/次」；
  设置卡实拍「上次同步 12-21 01:51」

## L-281 清 fixture 的 DELETE 不能写「补集」，而且带同步触发器的表删了就留墓碑

- **Seen**: 1×（2026-12-21 第 184 轮，清宫缩 fixture）
- **状态**: FIXED（改用 id 白名单 + 从 `backups/auto-*.db` 补回 + 删墓碑 + 重启服务端复核）
- **症状**: 清理脚本写 `DELETE FROM contraction WHERE (session_id, id) NOT IN 快照白名单`，本意只删本轮那条，
  实际把库里 **18 条历史宫缩明细**（12-13 / 12-14 / 12-19 等多天）一起删了；补回这些行之后巡检却报 `issues 18`，
  `sync_tombstone` 里留着这 18 条的墓碑
- **根因**: ① 白名单是「两张表 + 两天」的范围，`NOT IN` 的补集是全库 —— 范围没跟着缩；
  ② `contraction` / `daily_record` 等表有 `trg_sync_del_*` 触发器，任何 DELETE 都会写墓碑；
  ③ 服务端进程在跑时读写的是自己那份连接，盘外改动（我直接改 SQLite）它读不到，必须重启才看得到
- **判据**: ① 清 fixture 只按「本轮造出来的 id 列表」删，永不用「不属于快照」这种补集条件；
  ② 删完先查 `sync_tombstone`，补回行就把对应墓碑删掉，否则巡检把「墓碑 + 行还在」判成问题；
  ③ 改盘前停服、改完重启再跑 `/sync/audit`，否则结论是旧快照的
- **做法**: `r184fx.py clean` 改成 id 白名单；补回 `INSERT … SELECT … WHERE id NOT IN (SELECT id FROM main.…)`
  从 `backups/auto-2026-12-21.db`；再 `DELETE FROM sync_tombstone WHERE table_name='contraction' AND row_id IN (SELECT id FROM contraction)`；
  重启服务端后巡检回 `357 / 0 / 0`
- **证据**: 2026-12-21 第 184 轮：明细 19 / 会话 11 与备份逐条一致、孤儿 0；`session-daily` 12-19
  `ct {3, 8.2, 0.1, 00:12:49}`、12-20 `ct {1, 10, null, 10:03:40}`、12-21 `null` 与清理前同值



## L-282 校准不能挂在「冷路径」上：换时区以后偏移一直是旧值，界面的「现在」跟着错到用户去点设置

- **Seen**: 1×（2026-12-21 第 185 轮，模拟器时区 GMT → JST）
- **状态**: FIXED（`SyncEngine.pullAllInner` 每轮 pull 调 `ServerClock.calibrateFromState(store, data)`）
- **症状**: 设备改到 JST（比 NAS 的 UTC+8 早 1 小时）后连跑几轮同步都成功、`server_time` 每小时在更新，
  但 `meta.clock_offset_ms` 一直停在旧值 `28801000`（8 小时）；宫缩手动补记「开始时间」默认 **11:48:17**
  （设备 03:48、NAS 02:48），一点确定就写进 `start_time`
- **根因**: 校准函数只有两个调用点 —— 设置页「测试线路」（`checkServer`）和「还没学到局域网地址」时的
  `learnEndpoints`。**普通同步完全不校准**，于是「设备墙钟 → NAS 墙钟」这个换算基准只在用户碰巧点设置时更新。
  这类「派生量的基准」一旦挂在冷路径上，就会静默过期，而且过期后所有消费者（日期、时刻、离线会话写入）一起错
- **判据**: ① 换算基准（时区偏移、单位、版本号）必须在**主循环**里刷新，至少跟着每次同步；② 主循环里已有现成载体
  就别另开请求（`/sync/pull` 本来就带 `local_time`）；③ 刷新要带护栏（`calibrate` 里 ±24 小时），
  否则一次离谱响应会把所有时间写歪
- **做法**: `pullAllInner` 拿到 `data` 后立刻 `ServerClock.calibrateFromState(store, data)`（`local_time` 是 NAS 墙钟，
  `server_time` 是 UTC，只认前者）
- **证据**: 2026-12-21 第 185 轮：修前偏移 `28801000`（同步多轮不变）、默认弹窗 `11:48:17`；修后偏移 `-3600789`、
  同一入口 `02:51:37`（设备 03:51 / NAS 02:51）；改回 GMT 后偏移自动回 `28799647`

## L-283 时间戳与墙钟是两种字段：`taken_at` 按 UTC，`start_time` 按 NAS 墙钟，不能混用一个格式化函数

- **Seen**: 1×（2026-12-21 第 185 轮，`dose_checkin.taken_at` 断网打卡）
- **状态**: FIXED（新增 `Dates.nowUtcTs()`；`nowHms()` 继续给墙钟字段用）
- **症状**: 同一条打卡行 `taken_at 2026-12-21 03:49:14` 而 `created_at 2026-12-20 18:49:38` —— 同一次打卡差 9 小时还跨一天；
  网页端在线打的那行两列一致（`2026-12-20 18:49:57`）。`export.js` 把两串并列导出，看着像两次服药
- **根因**: 服务端 `POST /dose-checkins` 用 `CURRENT_TIMESTAMP`（SQLite 永远 UTC），App 断网打卡却写
  `Dates.nowServerTs()`（设备本地墙钟）。而业务里**另有一类字段**（`contraction.start_time` / 会话 `start_time`）
  是不带时区的**墙钟**，服务端用 `toTimeString()` 写 NAS 本机时间 —— 两者语义相反，客户端却只有一个「现在」函数
- **判据**: ① 落库前先问这个字段是「时间戳（谁先写的谁定基准，跟 `CURRENT_TIMESTAMP` 对齐）」还是
  「墙钟（给人看的，跟 NAS 本机时区对齐）」；② 两类各留一个显式函数（`nowUtcTs()` / `nowHms()`），
  名字里带口径，禁止一个函数两头用；③ 离线补传（sync push）原样落库的字段，格式必须与在线插入一致，
  否则同一列出现两种字符串
- **做法**: `Dates.nowUtcTs()`（`Instant.now()` 在 UTC 格式化）；`Repository.localDoseCheckin` 与
  `SyncEngine` 里 `server_time` 的兜底改它；`nowServerTs()` 保留给「按设备时区解释」的本地 meta，并在注释里写清边界
- **证据**: 2026-12-21 第 185 轮：修前断网打卡 payload `taken_at 2026-12-21 03:49:14` → push applied → 服务端
  `taken_at 2026-12-21 03:49:14` / `created_at 2026-12-20 18:49:38`；修后 `2026-12-20 18:52:24` / `18:52:41`，
  与网页端在线行同格式，`GET /dose-today` 三项 `taken=True`


## L-284 派生量里混着「基准」时，基准变了要自己换算：偏移 = NAS 墙钟 − 设备墙钟，设备换时区后必须按 Δ 自修正

- **Seen**: 1×（2026-12-21 第 186 轮，模拟器 GMT → JST，全程飞行模式）
- **状态**: FIXED（`ServerClock` 存 `clock_dev_zone_ms`，每次读偏移比对当前设备时区，变了就 `offset −= Δ`）
- **症状**: 设备 GMT 时在线校准出 `clock_offset_ms 28800045`（+8h）。飞行模式 + 改 JST（+9）后重开 App，
  连跑几轮（同步全失败，符合预期），偏移**一个字没变**：宫缩手动补记默认填 `12:44:38`，NAS 此刻才 03:44，差 9 小时；
  点确定就写进 `start_time`，同步后网页端看到中午的宫缩
- **根因**: 偏移是「NAS 墙钟 − 设备墙钟」，把**两边时区差 + 两边钟走字差**混成一个数。它只能靠
  `/sync/pull`、`/sync/state` 的 `local_time` 校准 —— 离线时没有任何校准机会，而「在路上没网 + 时区变了」
 恰恰是最常见组合。第 185 轮修的是「多久校一次」，这次是「没网时怎么自己跟上」
- **判据**: ① 派生量（偏移、缩放、版本兼容位）如果由两个可变基准算出，就必须**同时**记住那个基准的值，
  否则基准一变，派生量静默过期；② 修正只能靠「基准差」做增量（`offset − Δ`），不能重算（离线拿不到对方基准）；
  ③ 增量要有护栏（±24 小时之外只记账不修），防止用户乱改系统时间把数据写歪；
  ④ 触发点放在**本来就会读这个派生量的地方**（这里就是 `offset()` 本身），不额外埋点、不加请求
- **做法**: 新增 meta `clock_dev_zone_ms`（校准那一刻设备时区偏移，只存毫秒数值，`Asia/Tokyo` 与 `GMT+9` 等价）；
  `calibrate` / `calibrateFromHms` 写偏移时一起写；`offset()` 每次比对，变了就修正并回写；没校准过时不修正
- **证据**: 2026-12-21 第 186 轮：修前偏移 `28800045` 不变、默认 `12:44:38`；修后偏移 `−3599955`、
  默认 `03:46:42`（设备 04:46 JST / NAS 03:46）；离线保存的会话 `start_time 03:49:54` 与主机 `date` 秒级一致，
  push 后服务端 `03:49:54 / created_at 2026-12-20 19:50:52`（NAS 03:50:52）；改回 GMT 后偏移自动回 `28799631`


## L-285 会「自修正」的值，别让界面把它缓存进 state 就不管了：给一个便宜的复读口，再加一个节拍

- **Seen**: 1×（2026-12-21 第 187 轮，模拟器页面开着时 GMT ↔ JST 互切）
- **状态**: FIXED（`ServerClock.peek()` 热路径 + `Dates` 改实时 + 计时页/胎动页每秒复读）
- **症状**: 计时页停在屏幕上时把设备时区从 GMT 换成 JST，屏上那一行宫缩写 `13:44:25 ~ 13:44:29`，
  同一次操作落进 outbox 的 payload 却是 `04:44:25 / 04:44:29`（NAS 真值也是 04:44）；手动补记弹窗默认值
  同样停留在 `13:43:49`。**同一个屏幕、同一条数据，两套钟差 9 小时**，而数据本身是对的
- **根因**: 偏移这个值有两套读法：写路径（`Repository` → `ServerClock.hms`）每次现读，会触发第 186 轮加的
  「设备时区变了就按 Δ 自修正」；显示路径读的是**两个快照** —— 页面 state `offsetMs`（进页面时读一次），
  全局 `Dates.nasOffsetMs`（只有 `ServerClock.offset()` 被调用时才写）。自修正只发生在「有人重新读」的那一刻，
  而界面手里的副本没有重新读的时机，于是永远落后一次
- **判据**: ① 一个值如果能自修正（跟着时区、跟着网络、跟着服务端版本变），那么它至少有两条读路径时，
  **自修正必须发生在读的瞬间**，不能只发生在某个「刷新点」；② 界面把这种值缓存进 state 时，必须配一个
  **便宜的复读节拍**（值没变不该引起重组），否则「缓存」就等于「冻结」；
  ③ 热路径（每秒/每帧可能算几十次）不能沿用「查库 + 可能写库」的实现，得单独给一个只读内存缓存的读法，
  **但两条读法必须共享同一份缓存与同一次自修正**
- **做法**: `ServerClock.peek()` = 比一下 `TimeZone.getDefault()` 偏移与 `seenDevZone`（纯内存），
  变了才走 `offset()` 的慢路径；`cachedOffsetMs` 由 `offset` / `calibrate` / `calibrateFromHms` 统一更新；
  `Dates.nasNowMs()` 改读 `peek()`；计时页/胎动页用 1 秒的 `LaunchedEffect` 把 `offsetMs` 对齐 `peek()`
- **证据**: 2026-12-21 第 187 轮：修前屏 `13:44:25` / payload `04:44:25`（NAS 04:44）；修后同一现场
  屏 `04:47:43 ~ 04:47:48`、payload 同值、服务端回读 `04:47:43 / created_at 2026-12-20 20:48:12`、
  手动补记默认 `04:47:15`（设备 GMT 20:47 / NAS 04:47）。终态 `sync_row 281 / outbox 0 / conflict 0`、
  巡检 `357/0/0`、`clock_offset_ms 28799828 / clock_dev_zone_ms 0`


## L-286 一张表两个「日期」：会话行的归属日必须取「第一下的起点」，不能取「点保存那一刻」

- **Seen**: 1×（2026-12-21 第 188 轮，模拟器飞行模式 + NAS 墙钟推到 23:59，自动计时跨零点）
- **状态**: FIXED（`ContractionScreen` 离线落库改 `ServerClock.dateStr(store, entries.first().startMs)`）
- **症状**: 离线自动计时 `23:59:19` 开始、`00:00:25` 结束，屏上「第1次 23:59:19 ~ 00:00:25」自洽；
  outbox 的 `contraction_session.session_date` 却是 **2026-11-06**（`start_time` 仍是 23:59:19）。
  push 后网页端在 11-05 **一条会话都没有**，11-06 的 `daily_record` 反而多出 `contraction_count 1 / duration 67`；
  记录页在 11-06 看到一条「23:5x ~ 00:0x」的会话（钟面还在未来）
- **根因**: `session_date` 有三条路径各写各的：网页端建会话不传日期 → 服务端 `config.localToday(now)`
  =「点开始」那天；App 在线同款；App **离线**宫缩却用 `ServerClock.dateStr(store)` =「点结束那一刻的今天」。
  同一屏里的胎动离线路径一直是 `dateStr(store, start)` —— 同一个 App、两条会话表、两种归日口径。
  服务端所有归日逻辑（`daily-rollup.summarizeContraction / syncContraction`、`sync._rollupAppended`、
  `getDailyRepresentative`、`GET /contractions/sessions?date=`）**只认 `session_date`**，客户端写错一天，
  下游全部跟着错一天，而且没有任何一处会报错
- **判据**: ① 一条数据若带「日期 + 起止时刻」两套字段，日期必须能由**起止时刻**推出，且与对端同一条规则；
  ② 「现在」类型的值（today/now）出现在**写库**路径上时，必须问一句「这个『现在』是数据发生的那一刻，
  还是我处理它的这一刻」—— 跨零点的数据天然会分叉；③ 同一个语义（会话归哪一天）在一个 App 里只能有一套
  取法，另一个模块抄对了就得对齐过来，别各写各的
- **做法**: `saveContractionSession` 的 `date` 改由调用方按 `entries.first().startMs` 算
  （`ServerClock.dateStr(app.store, entries.first().startMs)`），与胎动、与网页端/服务端同一条规则；
  在 `Repository.saveContractionSession` 的参数注释里把「为什么不是结束那天」写死，
  免得下一个人看到 `dateStr(store)` 更「自然」又改回去
- **证据**: 2026-12-21 第 188 轮：修前 outbox `session_date 2026-11-06 / start_time 23:59:19`，
  服务端 11-05 空、11-06 `count 1 / duration 67`；修后同一现场 outbox `session_date 2026-11-05 /
  start_time 23:59:08 / end_time 00:00:21`，push applied 后服务端 11-05 `count 1 / duration 73`，
  网页端 API `GET /daily-records/by-date/2026-11-05` 回读 `contraction_count 1 / duration 73`、
  `session-detail` 的 `{record_count 1, session_count 1, session_total 1}`；清理后
  `sync_row 281 / outbox 0 / conflict 0`、巡检 `357/0/0`、`clock_offset_ms 28799350 / clock_dev_zone_ms 0`


## L-287 只在内存里的「离线兜底」等于没有兜底：断了网记下的数据，离开页面就归零

- **Seen**: 1×（2026-12-21 第 189 轮，模拟器飞行模式连记 2 条宫缩 → 点「关闭」→ 重进页面）
- **状态**: FIXED（`ContractionScreen` 新增 `meta.pj_contraction_draft` 草稿 + 进页面三档恢复）
- **症状**: 飞行模式在宫缩计时页连记 2 条，屏上「第1次 06:43:36 ~ 06:43:40」「第2次 06:43:44 ~ 06:43:49」
  「总次数 2」都在；点「关闭」再进这一页 —— **只剩「开始」大圆**，两条明细、总次数、判读卡全没了，
  没有任何提示；同一时刻库里 `meta` 无任何 `pj_contraction*` / `draft` 键、`outbox 0`。
  进程被系统回收（`am force-stop` 后重启）同理，整批归零
- **根因**: 第 138 轮加离线兜底时，只做了「点『结束本次会话』才落库」这一段；在那之前，离线攒下的
  `localEntries`（已完成的几条）与 `runningStartMs`（正在走字那条的起点）都是 `remember { mutableStateOf }`，
  **从头到尾没有一次写库**。同一个 App 里的对照：胎动页「关闭」在离线时会先 `saveFetalSession` 落成会话进 outbox
  并 toast「已把 N 次胎动记在本机」；宫缩页「关闭」只有 `onBack()`。同类操作两种命运
  —— 说明「离线兜底」被当成一个开关，而不是一条**每一步都要有落点**的链路
- **判据**: ① 凡是「离线先存着、联网再提交」的数据，落点必须是持久层（`meta` / `outbox` / 文件），
  不能是页面 state；页面 state 的生命周期 = 这一屏，甚至更短；② 判断兜底是否完整，看**每一步可中断点**：
  开始 / 暂停 / 停止 / 中途退出 / 进程被杀，每个点都要能回答「数据现在在哪」；
  ③ 落草稿时存**原始量纲**（毫秒），不要存格式化后的字符串（`HH:mm:ss`）—— 格式化会把「时区口径」冻进草稿，
  日后换时区/换偏移就会重演 L-284/L-285 那两轮；④ 恢复时要区分「还能接着算」与「已经算不清」：
  有明确终点（`items`）就接回，只有起点且间隔过长（> 2 小时，与服务端 `session-carry` 同一条阈值）就
  **不编造时长**、明说丢弃原因 —— 编一个「到现在」等于把挂一夜的空转算成一次宫缩
- **做法**: `meta.pj_contraction_draft` = `{"v":1,"seen":<心跳 ms>,"run":<起点 ms|null>,"items":[[起,止],…]}`；
  `localTick()` 每次开始/停止、离线手动补记保存后各 `persistDraft()` 一次，走字期间每 10 秒更新 `seen`；
  进页面先读草稿，有 `items` 就整段走离线路径并**跳过「接回服务端未结束会话」**（否则同一次记两遍），
  有 `run` 且 `now - seen ≤ 2h` 就接着走字、更久则丢弃该条并给琥珀说明条；落库成功 / 结束会话后
  `setMeta(KEY_CX_DRAFT, null)`；「关闭」时有草稿再写一次 + 按三种组合给不同 toast
- **证据**: 2026-12-21 第 189 轮，修前 `r189c-two-rows.png`（2 条在）→ 关闭 → `r189f-reenter-empty.png`（全空）。
  修后：`r189i-close-toast.png`（toast「已暂存 2 条，下次进这一页继续」）→ `r189k-restored.png`（琥珀条
  「已接回上次断网时记的 2 条（还没上 NAS）…」+ 两条明细）→ `am force-stop` 杀进程重启仍接回
  （`r189l-kill-restored.png`，库内 `items` 两条毫秒值）→ 结束本次会话 → `outbox` 3 条
  （`cs-45f728c3…` `session_date 2026-12-21 / 06:47:24→06:47:37 / total 2` + 2 明细）→ 恢复网络 push applied →
  服务端同值、网页端 API 回读 `contraction_count 2 / duration 5 / interval 0.1`、
  `session-detail {record 2, session 1, manual 0}`；B 档 `r189o-resume-running.png`（`06:51:45` 接着走字 24 秒）、
  C 档 `r189r-stale-drop.png`（前挪 3 小时 → 「没有停…没算进记录」+ 回「开始」态）。
  清理后 `sync_row 281 / outbox 0 / conflict 0`、巡检 `357/0/0`


## L-288 同一个出口两条入口，就有一条没走防护：「关闭」会落库，返回键把整个 App 退出 —— 记录零痕迹

- **Seen**: 1×（2026-12-21 第 190 轮，模拟器飞行模式在胎动页记 2 次 → 按系统返回键 → 桌面）
- **状态**: FIXED（`FetalScreen` 新增 `meta.pj_fetal_draft` 草稿 + 三档恢复 + `BackHandler { closeScreen() }`）
- **症状**: 飞行模式进胎动页 → 开始计数 → 记 2 次，屏上「2 / 开始时间 08:07:47 / 已计 5 秒」都在；
  按系统返回键 —— **不是回首页，是整个 App 退出到桌面**。重启进同一页：`0 / 开始计数` 全空；
  拉库 `meta` 里只有两个 clock 键、无任何 draft 键，`outbox` 还是旧的 4 条 —— 那 2 次胎动**零痕迹**。
  对照：同样记 3 次再点「关闭」，`outbox` 立刻多出 1 会话 + 3 明细（这条路本来是好的）
- **根因**: 「离开这一页」有**两条入口** —— 页面里的「关闭」按钮（有兜底逻辑）与系统返回键。
  后者没有任何 `BackHandler` 接住（全工程只有运动指南、孕周详情两页有），于是落到 Activity 默认行为：
  `finish()` 整个 App。防护只装在一条入口上，另一条入口就是后门：用户越习惯用返回键，越容易丢数据。
  配套的第二个根因同上一条 L-287：`localKicks` / `localStartMs` 只在 `remember`，进程一没就归零
- **判据**: ① 一个「会写数据的页面」要先把**所有离开路径**列全（页面按钮 / 系统返回 / 手势返回 /
  切换 tab / 进程被杀 / 息屏），每条路径逐一回答「数据现在在哪」；② 系统返回键在 Compose 里必须显式
  `BackHandler`，别依赖 Activity 默认行为 —— 默认行为的语义是「退出 App」，不是「退出这一屏」；
  ③ 多条离开路径应当**收敛到同一个函数**（`closeScreen()`），否则日后加逻辑必然只改一条、漏一条
- **做法**: `meta.pj_fetal_draft` = `{"v":1,"start":<ms>,"kicks":[<ms>,…],"sid":<str|null>}`（设备绝对毫秒，
  不存心跳 —— 胎动的「最后一次活动」天然是 `kicks.last()`，零记时才是 `start`，与服务端判「停了多久」同口径）；
  写点：开始 / 离线每记一笔 / 记到一半转离线；清点：落库成功 / 空计数结束 / 回在线 / 关闭落库。
  进页面三档：`idleMs ≤ 2h` 接回并续走字；`> 2h` 且记过 → **按最后一次胎动时刻封存**进 outbox
  （`saveFetalSession` 的 `end_time = kicks.last()` 本就是「按最后一下收尾」，不编造「到现在」）；
  `> 2h` 且零记 → 丢弃并说明「这次没有算成一次计数」。`closeScreen()` 由「关闭」按钮与
  `BackHandler { closeScreen() }` 共用：离线有胎动 → 落 outbox + toast；离线在数但零记 → 存草稿 + toast；
  其余 → 必要时 `requestSync()` 后 `onBack()`
- **证据**: 2026-12-21 第 190 轮。修前 `r190i-two-kicks.png`（2 次 / 08:07:47 / 已计 5 秒）→
  `r190j-after-back.png`（**桌面**）→ `r190l-reenter-after-back-empty.png`（全空）、`r190b.db` 无 draft 键。
  修后：`r190n-A-restored.png`（`force-stop` 后重进「已接回上次断网时记的 3 次胎动…」+ 已计 43 秒）→
  记到 4 次结束 → 服务端 `fs-ccb48d17… / 08:12:13–08:13:10 / total 4`、`kicks` 4 条、
  网页 API 回读 `fetal_movement_count 4 / duration 1`；`r190t-B-back.png`（零记按返回键 →
  toast「这次还在计数（还没记胎动），下次进这一页接着数」+ **回到首页**）→ `r190u-B-resume.png`
  （重启后「上次 08:15:41 开始的那次还在计数，接着数」+ 已计 43 秒）；`r190w-C-sealed.png`
  （前挪 3 小时 → 自动封存「按最后一次胎动的时刻 06:17:03 收尾」）；`r190x-D-discard.png`
  （零记前挪 3 小时 → 「一次都没记，这次没有算成一次计数」）；`r190r-E-back.png`（记 1 次按返回键 →
  toast「已把 1 次胎动记在本机」并回首页，App 未退出）。清理后 `sync_row 281 / outbox 0 / conflict 0`、
  巡检 `357/0/0`

## L-289 「不知道」被当成「没有」，就会替用户写下一句假话：断网时首页卡把服务端会话说成「手填，无计时明细」

- **Seen**: 1×（2026-12-21 第 191 轮，模拟器飞行模式冷启动首页，当天有 1 条 4 次的胎动会话）
- **状态**: FIXED（`TodayScreen` 新增 `localFetalSessions / localContractionSessions` 本地补算 +
  `mergeToolStats / cardDaily` 叠加 + `known = serverLoaded || local.sessions > 0`，未知态只说次数）
- **症状**: `/dashboard` 能拿到时卡片是「今日 4 次 · 用时 1 分钟」；开飞行模式冷启动，同一张卡变成
  「今日 4 次**（手填，无计时明细）** · 用时 1 分钟」。服务端明明有 4 条 `fm-*` 明细、`manual 0` ——
  这句话是编的。而且它不止说错一次：断网时本机刚记的 3 次也不在卡上（`else` 分支不看本地）
- **根因**: 三处叠起来 ①`HomeDash()` 在 `/dashboard` 失败时把 `fmSessions / fmManual` 留在 0 ——
  「没拉到」与「真的是 0」在数据层长得一模一样；②渲染层四分支与网页端逐字一致，`n == 0` 那支的文案
  是「（手填，无计时明细）」，于是 `0` 被翻译成一句关于**成因**的断言；③`services/sync-tables.js` 把
  `fetal_movement_session / contraction_session` 归成 **append** 表，`/sync/pull?since=` 只带 upsert 表，
  所以本地会话表**永远只有本机自己记的** —— 断网时「会话数」在原理上就不可能知道
- **判据**: ① 一个数值进入文案前先问「0 和未知能不能分开」；不能，就必须先补一个 `known` 位，
  否则 UI 会替用户断言没发生过的事；② **口径一致 ≠ 文案一致**：两端分支逐字相同也会给出不同的话，
  因为喂进去的数据源不同 —— 对齐要顺着数据流一路查到源头，不能停在视图层 diff；
  ③ append 表不进增量 pull ⇒ 任何「跨设备才知道的量」在离线时都是未知，别用一个常数值假装它
- **做法**: 按 `daily-rollup.js` 同一口径在本地补算**只算 outbox 里还 pending 的会话**
  （`total_count > 0` 才算会话、跨零点 `b < a ⇒ b + 86400`、超 12 小时判 null、胎动 `max(1, round(秒/60))`、
  宫缩按条数加权平均 + `round(avgSec/6)/10`）；`mergeToolStats()` 把服务端已拉的与本地排队的并起来，
  有排队会话时 `manual` 置 0（`*_manual_count` 解释不了叠加后的数）；`cardDaily()` 次数 / 用时**相加**、
  宫缩持续与间隔按条数**加权平均**（不相加）；`else` 分支拆成 `known ->「（手填，无计时明细）」`、
  `else ->「今日 N 次」`。**只叠 pending**：已 push 的会随 pull 进汇总列，再叠一次就数两遍
- **证据**: 2026-12-21 第 191 轮。修前 `r191b-offline-before.png`（「今日 4 次（手填，无计时明细） · 用时 1 分钟」，
  同机在线 `r191a-online-once.png` 是「今日 4 次 · 用时 1 分钟」）；修后 `r191c-offline-after.png`（去掉假话）、
  `r191f-offline-7.png`（断网新记 3 次 → 本地叠加「今日 7 次 · 用时 2 分钟」）、
  `r191g-online-synced.png`（push `pushed=4 pulled=1` 后服务端 `sessions 2 / session_total 7 / manual 0`，
  在线「今日 2 次会话 · 共 7 次 · 用时 1 分钟」）、`r191j-ct-end-home.png`（宫缩离线 2 条 18s/3s →
  「今日 2 次 · 持续 11 秒」，服务端 `avg_duration 10.6 → duration 11 / interval 0`）；
  清理后 `sync_row 281 / outbox 0 / conflict 0`、巡检 `357/0/0`、首页两卡回「今天还没记」（`r191m-restored-empty.png`）
- **残留**: 断网叠加的「用时」是两个各自取整的分钟数相加，可能比服务端「合计秒再取整」多 1 分钟
  （实测离线「2 分钟」、服务端 `duration 1`），push + pull 后收敛；要彻底对齐得在本地也存秒

## L-290 「合计之后再取整」只许发生一次：两端各自四舍五入再相加，就会凭空长出一分钟

- **Seen**: 1×（2026-12-21 第 192 轮，模拟器断网从胎动页记 3 次、服务端已有 4 次 / 70 秒的会话）
- **状态**: FIXED（`TodayScreen` 的 `LocalSessions` 改存原始秒 / 加权和，`cardDaily()` 合并后只取整一次）
- **症状**: 第 191 轮修完「手填」假话后，断网叠加的用时仍比服务端多 1 分钟 —— 离线卡「今日 7 次 · 用时 2 分钟」，
  push 后服务端 `daily_record count 7 / duration 1`，App 在线也跟着变回 1 分钟。中间那 1 分钟没有任何数据支持
- **根因**: 服务端 `summarizeFetalMovement` 是「当天全部会话的原始秒先相加，末尾 `Math.round(秒/60)`」；
  客户端拿到的 `fetal_movement_duration` 是**已经取过整的分钟**，却把它当精确量，本地那一侧又对每段会话
  `max(1, round(秒/60))` —— 两个半个分钟的误差同向进位（60 秒 + 9 秒 → 1 + 1 = 2）。宫缩侧同病：
  本地先把 `avg_duration` 加权平均取整成秒（16.5→17）再与服务端那份加权平均，误差被带进卡片
- **判据**: ① 一个「合计后再取整」的量，只能在一处取整 —— 要么传原始量（秒 / 加权和）让末端取，
  要么干脆别在中间层再算一遍；② 客户端「先自己算好再叠加」时，**必须先问清楚拿到的那个数是原始值还是已取整的结果**，
  列名是 `duration` 不代表它是精确值（INTEGER 分钟列就是证据）；③ 「同步后会收敛」不是可以留的偏差 ——
  用户看到的是「联网后我的数变小了」，那说明离线那一版是错的
- **做法**: `LocalSessions` 存 `seconds` + `durWeighted / durWeight / intWeighted / intWeight`（不除不取整）；
  `cardDaily()` 胎动 `max(1, round((baseMin×60 + 本地秒)/60))`、宫缩
  `round((base×baseCount + 本地加权和)/(baseCount + 本地权重))`、间隔 `round(秒/6)/10` —— 与 `daily-rollup.js` 逐行同构
- **证据**: 2026-12-21 第 192 轮。服务端 7801/38471 + `emulator-5554`：先造 4 次 / 70 秒会话（服务端 `duration 1`），
  在线 `r192a-online.png`「今日 4 次 · 用时 1 分钟」；断网记 3 次（09:13:26 起 6 秒）→ `r192c-offline-7.png`
  「今日 7 次 · 用时 **1** 分钟」（第 191 轮同场景是 2 分钟）；push `pushed=4 pulled=1` 后服务端
  `sessions 2 / session_total 7 / duration 1`，在线 `r192d-online-synced.png`「今日 2 次会话 · 共 7 次 · 用时 1 分钟」；
  宫缩断网 2 条（`avg_duration 16.7 / avg_interval 4.2`）→ `r192f-ct-home.png`「今日 2 次 · 持续 17 秒 · 间隔 0.1 分」，
  push 后服务端 `duration 17.0 / interval 0.1` 逐字相同（`r192g-online-both.png`）；清理后 `sync_row 281 / outbox 0 / conflict 0`、
  巡检 `357 rows / issues 0 / conflicts 0`、两卡回空态（`r192h-restored-empty.png`）
- **残留**: append 表（会话 / 明细 / `dose_checkin`）不进增量 pull，网页端记的会话断网时手机端仍看不到——
  是否按 14 天窗口整批补齐仍待拍板；跨零点叠加后的取整未再造现场

## L-291 界面上能选的日期就必须真的生效：`datetime` 选择器只取 `HH:mm:ss`，选了昨天照样记在今天

- **Seen**: 1×（2026-12-21 第 193 轮，App 手动补记选 `2026-12-20 22:10:00 → 22:10:18`）
- **状态**: FIXED（两端都改成按所选日期 `session_date` 新建会话；App 手动档补日期行 + 日期盘）
- **症状**: 网页端宫缩手动补记区摆着两个 `n-date-picker type="datetime"`，选「昨天 23:59」再保存，
  数据落在**今天**、当天汇总照样被改写，界面没有任何提示；App 端干脆只有时/分/秒三段输入，
  注释还写着「补记传日期没有意义」。用户以为把昨晚那次补上了，其实昨晚是空的、今天多了一条
- **根因**: 契约只给了「今天」一个入口 —— `handleSaveManual` 把 `dayjs(...).format('HH:mm:ss')` 发出去，
  会话由 `startSession()` → `POST /contractions/sessions {pregnancy_id}` 建，服务端
  `routes/contraction.js` 的 `session_date` 取 `config.localToday()`。**控件给了选择自由，数据通路没有**；
  `rollup.syncContraction(pregnancy_id, session_date)` 只认会话那一行的日期，所以「往今天那条会话里塞昨天的明细」
  无论如何都写不回昨天
- **判据**: ① 只要 UI 上存在「日期 / 时间」这种字段，就必须一路传到落库那一列，中间任何一次
  `format('HH:mm:ss')` 都要能回答「日期去哪了」；② 跨天写入必须**新建一条属于那天的会话 / 行**，
  不能靠改已有那条的明细（汇总函数按行日期回写）；③ 选了过去的日子要有一句明写「写到哪一天、今天不动」，
  否则即使数据对了，用户也无从判断；④ 离线只按「设备今天」算毫秒的草稿路径（`todayHmsMs`）天然落不到过去，
  这种时候宁可提示「要联网才能写进 NAS」，不要静默改到今天
- **做法**: 服务端本来就吃 `session_date` / `start_time`（`routes/contraction.js:20-25`），只改客户端：
  `api/contraction.ts` 的 `createSession(pid, opts?)` 与 `ApiClient.createContractionSession(pid, sessionDate, startTime)`
  非空才写进 body（不传时行为不变）；`ContractionTimerView.handleSaveManual` 与
  `ContractionScreen` 的保存分支都判 `startDay !== today` → 用那天的会话再写 `manual` 明细，
  成功提示「已补记到 YYYY-MM-DD」，不回写当前 `sessionId`；App 手动档加「日期」行（`TimeBox` 外观 +
  M3 `DatePickerDialog`，默认 `Dates.todayStr()`，未来日期拦下）与提示行
- **证据**: 2026-12-21 第 193 轮。服务端 7801/38471 + `emulator-5554`：`r193e-datepicker.png`（日期盘）、
  `r193f-pastdate.png`（`2026-12-20` + 「补记到 2026-12-20：汇总写在那一整天，今天的记录不动」）、
  `r193h-filled.png`（22:10:00 → 22:10:18 · 持续 18秒）、`r193i-toast.png`（「已补记到 2026-12-20」）；
  服务端回读新会话 `82c2d371… / session_date 2026-12-20 / start 22:10:00 / total 1 / avg 18.0`，
  `GET /daily-records/by-date/2026-12-20` → `count 3 / duration 14.0 / interval 2.5`，`2026-12-21` 回 `None`；
  清理后 `daily_record(12-20)` 还原 `1 / 10.0 / 2.5`、墓碑 358、`contraction_session 11 / contraction 19`，
  App `sync_row 280 / outbox 0 / conflict 0`，巡检 `357 rows / issues 0 / conflicts 0`，
  重进页面无幽灵会话（`r193l-ct-empty.png`）、首页回空态（`r193k-restored.png`）
- **残留**: 记录页「记录宫缩」快捷弹窗仍写死「记到今天 12月21日」（与计时页补记两条路径，未动）；
  App 断网选历史日期只提示「要联网」，不做本地排队；网页端本轮只做构建 + 网关回读，浏览器点击未跑

## L-292 控件给了日期，值就必须跟着换：改了日期还用原来那天的 `existing` / 备注，等于把 A 天写进 B 天

- **Seen**: 1×（2026-12-21 第 194 轮，记录页「快捷记一笔」把 12-19 的宫缩次数写成 1）
- **状态**: FIXED（两端一起：网页 `QuickLogDialog.vue` 取 `getByDate`，App `QuickLog.kt` 读本地影子行）
- **症状**: 记录页「记录宫缩」小弹窗里把日期从 12-21 改到 12-19，保存后 12-19 原本「11 次宫缩」变成
  「1 次」，持续 / 间隔 / 疼痛被本次值顶掉，界面没有任何提示；App 端连日期都改不了，
  却写死一行「记到今天」并显示 12-19（同一行自相矛盾）
- **根因**: 弹窗的语义是「在**某一天**的汇总上加一笔」，可「已记值」是从调用方那天算好传进来的
  （网页 `activeExisting` 在日期变了就返回 `null`，`buildQuickLogFields` 于是按 `ex = {}` 起算，
  追加模式 `count = 0 + 1`）；备注同理 —— `daily_record.note` 是按天共享的一列，表单里的
  `note` 只在打开时填一次，日期改了它不会换，保存就把 A 天的备注写进 B 天
- **判据**: ① 弹窗里任何可改的「日期」都要能回指它影响的那几列（汇总列、共享的备注列）；
  ② 「改了日期」不是「不显示已记」而是「去取那一天」—— 不显示只是把覆盖变成静默，不是修复；
  ③ 自动预填的值要和用户输入分开记账（`noteSeed`），只有「还是我填的那句」才跟着换；
  ④ 如果只能给出「今天」这一个入口（首页锁日期），那就把日期文案也锁死，别显示别的日子
- **做法**: 网页端 `watch(form.date)` → `dailyRecordApi.getByDate(pid, d)` → `dayRecord` →
  `activeExisting = existingOf(dayRecord)`，`fillNote()` 只在 `form.note === noteSeed` 时替换；
  App 端 `QuickLogDialog` 加 `lockDate: Boolean`（首页 true、记录页 false）、`date` 状态 +
  `PjDatePopup`，`activeExisting = if (date == dateStr) existing else quickLogExisting(type, repo.daily(date))`，
  切日期时同样按 `noteSeed` 换备注，保存走 `repo.saveDaily(date, fields)`，toast 区分「已保存」/「已补记到 MM-DD」
- **证据**: 第 194 轮真跑（服务端 7801 + `emulator-5554`）：`r194d-picked.png` 显示「这一天已记
  11 次 · 持续 41 秒 · 间隔 0.7 分钟」+ 提示「补记到 2026-12-19：汇总写在那一天，今天不动」；
  预览「保存后：11 + 1 = 12 次宫缩」；保存 toast「已补记到 2026-12-19，正在同步」（`r194z-toast.png`）；
  服务端 `daily_record(12-19)` = `count 12 / duration 12.0 / interval 3.5 / pain 轻微`，
  `2026-12-21` 仍 `None`；还原后同一入口回 `11 / 41 / 0.7`（`r194ac-restored.png`）
- **残留**: 网页端浏览器点击未跑（只 build + 网关回读）；「同一天来回改两次日期」时备注是否仍不丢未造现场

## L-293 `decorFitsSystemWindows=false` 的自绘 Dialog，高度要夹在 `imePadding()` 之后的可用高度里

- **Seen**: 1×（2026-12-21 第 194 轮，快捷记一笔加了日期行之后「点保存没反应」）
- **状态**: FIXED（`BoxWithConstraints` + `heightIn(max = maxHeight)`）
- **症状**: 弹窗底部「取消 / 保存」在数字键盘弹出后被整排盖住（只露按钮上沿）；按 uiautomator 报的
  坐标点下去毫无反应，连按两次反而把 **Gboard 的设置页（「主题」）** 弹了出来，
  `mCurrentFocus` 一度是 `com.google.android.inputmethod.latin/...preference.SettingsActivity`，
  看着像「App 跳去别的页面」
- **根因**: `Dialog` 用 `DialogProperties(decorFitsSystemWindows = false)` + 自己 `imePadding()`，
  但 Surface 的 `Column` 高度写死 `heightIn(max = 620.dp)`。620dp 在 2.6x 密度下 ≈ 1600px，
  比键盘上方剩下的可用高度（约 1560px）还大 ⇒ Surface 超出可用区，按钮行落到键盘底下；
  uiautomator 仍然按「屏幕坐标」报那个位置，于是「坐标是对的、点的是键盘」
- **判据**: ① 自绘全屏 Dialog 里凡是"固定 max 高度"的，都要问一句「键盘顶起来还剩多少」；
  ② 点按钮没反应时先 `dumpsys window | grep mCurrentFocus`，焦点跑去看别的 Activity 就是
  「点透了」的铁证，不要继续猜手势；③ 截图里按钮只露一条边 / 剖面，就是被 IME 盖住
- **做法**: 用 `BoxWithConstraints` 包住原来的 `imePadding()` 容器，取 `this.maxHeight` 作为
  Surface 内 `Column` 的 `heightIn(max = …)`；内容区本来就有 `verticalScroll` + `weight(1f, fill=false)`，
  高度一被夹住，按钮行自然留在可见区
- **证据**: 修前 `r194t-dialog.png`（取消/保存被键盘盖住，弹窗只露按钮上沿）；修后同一入口 dump
  `保存 [1090,2437][1176,2498]` 位于键盘上方，点一次即保存成功并出 toast；
  两次误点留下的 Gboard 设置页由 `mCurrentFocus` 记录在案
- **残留**: 同一文件里的 `SessionDetailDialog` 仍是写死 `heightIn(max = 620.dp)`（内容更短，暂未触发；若再加行需同改）

## L-294 「建会话 + 追加明细」是两个请求时，先给「失败之后怎么收场」一个答案，否则别拆两步

- **Seen**: 1×（2026-12-21 第 195 轮，宫缩补记历史日期：会话建好了、明细没写进去）
- **状态**: FIXED（补记历史日期一律进 outbox：`session_date` 一起排队，服务端 push 后自 `rollup`）
- **症状**: 联网时补记「昨天那次宫缩」偶发只留一句「保存失败，请重试」；再点一次又成功。
  事后去网页端看，那天的会话列表里多出一条 `total_count 0 / end_time 空` 的空会话，永远挂着
- **根因**: 客户端把一次业务动作拆成 `POST /contractions/sessions` + `POST /contractions/:sid/items`，
  第二步撞上传输错就只保留了「重试」这条路；第一步已经落库，而路由里没有 DELETE 会话，
  客户端也没有「失败回滚」代码 —— 半成品状态没有任何出口
- **判据**: ① 拆成多个写请求前先问「第 2 步失败时，第 1 步留下的东西有没有接口能撤」，没有就别拆；
  ② append 表（`contraction*` / `fetal_movement*` / `dose_checkin`）本来就按 id 去重、不判版本，
  一个动作的多行完全可以一起进 outbox —— 事务边界比「少一次往返」重要；
  ③ 排查「偶发失败」时去目标日期的行上找 `total_count 0` 这种半成品，比看 toast 有用
- **做法**: 新增 `Repository.saveContractionManual(date, startHms, endHms)`：1 条
  `contraction_session`（`session_date` = 所选那天 + `avg_duration` 秒）+ 1 条 `contraction`，
  `enqueueUpsert` 两条、base 全 null；UI 侧补记历史日期不再调 `createSessionForDate`，
  直接落库 + `requestSync()`；删掉已无用的 `createSessionForDate`
- **证据**: 第 195 轮真跑：飞行模式补记 `2026-12-19 22:00:00 → 22:03:00` → `outbox` 2 条 pending
  （`session_date 2026-12-19 / avg_duration 180`）→ 关飞行模式 `pushed=2 pulled=1` → 服务端新会话
  `cs-58d3f088… total_count 1 / avg_duration 180.0`、明细 `duration 180`，
  `daily_record(12-19)` `11 → 12` 条 / `41.0 → 53.0`（按条数加权平均）/ 间隔 `0.7` 不变，
  `2026-12-21` 仍空；测试行删净后巡检 357/0/0
- **残留**: 跨零点补记（`end < start`）在第 195 轮没造现场 —— **第 196 轮已真跑补齐**：
  `23:58:00 → 00:03:00` 选 `2026-12-20`，客户端 `avg_duration 300` / 服务端 `300.0` /
  网页端会话列表·明细·判读三处同为 `300`，`daily_record(12-20)` 加权平均 `(10+300)/2 = 155.0`

## L-295 页面的 `offline` 只在「请求失败过」之后才为真 —— 拿它判断网络状态，断网时就会说谎

- **Seen**: 1×（2026-12-21 第 195 轮，飞行模式下保存成功，toast 却写「正在同步」）
- **状态**: FIXED（保存后探一次 `state()` 再决定文案，顺带校准 `clock_offset_ms`）
- **症状**: 飞行模式冷启动进宫缩页、断网补记一条，数据确实进了本机 outbox，
  但 toast 是「已补记到 2026-12-19，**正在同步**」；状态栏飞机图标还在，文案像是在线成功
- **根因**: 页面上的 `offline` 是**事件驱动的**（某个请求失败才置真；草稿恢复时直接置真），
  进页面时那次 `contractionOpenSessions` 的失败被 `runCatching` 吞了，没有置 `offline` ⇒
  `offline == false` 被当成「在线」，文案分支走错
- **判据**: ① 任何要按「在线 / 离线」分文案的地方，都不能读「上次失败过没有」这个变量；
  ② 断网冷启动是**最常见的离线入口**，恰好是 `offline` 最不容易为真的时刻；
  ③ 要么探活（一次 `state()`），要么文案本身不承诺「已同步」
- **做法**: 保存成功后 `runCatching { app.api.state() }`：成功 → 顺手
  `ServerClock.calibrateFromState()` 并说「正在同步」；失败 → 说「（本机），联网后自动同步」。
  只在「补记历史日期」这一条路径上加这次探活（其余路径本来就有失败分支兜着）
- **证据**: 修前 `r195c-toast-offline.png`（飞机图标 + 「正在同步」）；
  修后 `r195e-toast-offline.png`（飞机图标 + 「连不上 NAS，已补记到 2026-12-19（本机），联网后自动同步」），
  两次 outbox 都是同样的 2 条 pending
- **残留**: 本页「离线提示带」仍只由失败事件触发（冷启动断网时不会先亮出来），本轮未改

## L-296 直接 DELETE NAS 表里的行会触发 `sync_tombstone` 触发器 —— 复原时要连墓碑一起清

- **Seen**: 1×（2026-12-21 第 195 轮，删掉两条测试的宫缩行，墓碑从 358 变 360）
- **状态**: FIXED（复原脚本删行的同一个事务里按 `row_id` 清墓碑，终态回 358）
- **症状**: 用脚本 `delete from contraction where session_id=?` + `delete from contraction_session where id=?`
  之后，`contraction 19 / contraction_session 11` 都回到了基线，但 `sync_tombstone` 多了 2 行
  （`contraction / cx-…` 与 `contraction_session / cs-…`，`deleted_at` 就是删除那一刻）
- **根因**: 这两张表（以及其它同步表）上有 DELETE 触发器，直接把「删了一行」写成同步墓碑；
  手工删数据等于绕过了业务层，但没绕过触发器 ⇒ 客户端下次 pull 会认为这两条被删了，
  巡检基线也对不上（此前几轮的「删净」只对齐了行数，墓碑数是碰巧没被注意到）
- **判据**: ① 手工改 NAS 库之后，除了目标表，必须把 `sync_tombstone` 的计数也核对一遍；
  ② 墓碑比预期多时，先看多出来的 `row_id` 是不是自己刚删的那些，再决定清不清；
  ③ 复原脚本要「删行 + 清墓碑 + 写回汇总」放在同一个事务里，避免中途留下半套状态
- **做法**: `r195purge.py <sid> <cxid>`：`delete` 两张表 → `delete from sync_tombstone where row_id in (?,?)`
  → `update daily_record set 11 / 41.0 / 0.7 / updated_at 2026-12-20 17:00:54` → 一次 `commit`；
  `dry` 模式只打印命中行数与墓碑前后值
- **证据**: 第 195 轮两轮测试复原：墓碑 `358 → 360 → 358`，`contraction 19 / session 11`，
  巡检 `status 200 rows 357 issues 0 conflicts 0`，App `sync_row 280 / outbox 0 / conflict 0`
- **残留**: 其它同步表（`daily_record` / `diary_entry` / `photo` 等）的 DELETE 触发器行为未逐表验证，
  默认同一套；将来手工删这些表的行要照此清墓碑

## L-297 关掉飞行模式后第一轮同步常常仍失败（无线网还没连上）—— 判定 push 成功要看服务端行，不看那一行日志

- **Seen**: 1×（2026-12-21 第 196 轮，飞行模式关掉后 10 秒内 `round done: pushed=0 pulled=0 err=连不上服务器…`）
- **状态**: 已记判据（未改代码，App 本来就会自己再踢一轮）
- **症状**: 补记两条进 outbox 后关飞行模式、冷启动 App，`logcat PjSync` 里的第一条是
  `err=连不上服务器：局域网地址和组网地址都不通，确认端口（7801）…`；隔 30 多秒再看，另一轮
  `round done` 已经是 `err=null`，服务端两条行的 `created_at` 就是成功那一轮的时刻
- **根因**: `cmd connectivity airplane-mode disable` 返回时 Wi-Fi/数据还没真正连上，
  第一轮同步（冷启动时触发）撞在「网络图标还没起来」的空窗里；之后是 App 自己的重试/网络变化事件把它补上，
  不是用户又做了什么
- **判据**: ① 关飞行模式之后至少给 10 秒再判断，别拿紧接着的第一条 `round done` 当结论；
  ② 真正判 push 成功用**服务端侧证据**：会话行的 `created_at`、`daily_record.updated_at`、行数增减；
  ③ 日志里出现 `err=连不上服务器…` 之后如果又出现 `err=null`，说明这一轮已经推完，不必再 toggle 一次飞行模式
- **做法**: 测试脚本里「关飞行模式 → 立刻冷启动 → 10 秒后 grep」改成「先看服务端有没有新行（`created_at` 落在本次窗口），
  再看日志里最后一轮是不是 `err=null`」；需要主动再踢一轮时用「开/关飞行模式」这一对，而不是反复点同步
- **证据**: 第 196 轮真跑一：04:45:16 那轮 `err=连不上服务器…`，04:45:54 另一轮成功，
  服务端 `cs-adfcd080…` / `cx-8f473433…` 的 `created_at` 都是 `2026-12-21 04:45:54`
- **残留**: 这里量的是「关飞行模式后多久恢复」，没有把冷启动那一轮延后（属于体验细节，未排期）

## L-298 复原用的「基线快照」只能取一次 —— 跑完测试再 snap 一次，基线就被测试值覆盖了

- **Seen**: 1×（2026-12-21 第 196 轮，真跑后误跑 `r196snap.py 2026-12-20`，基线从 `1 / 10.0 / 2.5` 变成 `2 / 155.0 / 2.5`）
- **状态**: 已修数据（`r196fixbase.py` 按原值写回），流程改成「snap 只在跑测试前取一次」
- **症状**: 测试跑完、准备复原时又执行了一次「取基线」，脚本照常把 JSON 覆盖成**测试后**的状态；
  接着 `r196purge.py` 会把 `daily_record`「复原」成 `2 / 155.0` —— 看起来复原成功、实际把测试数据留在了库里
- **根因**: 快照脚本与复原脚本共用同一个文件，快照脚本没有「已存在就不覆盖」的保护；
  purge 只读不写，所以错的是「取基线」这一步的时机，而不是 purge
- **判据**: ① 基线文件带日期命名（`r196base-<date>.json`）之后，仍然只有一个入口会写它 —— 谁都可能手滑再跑一次；
  ② 复原前先 `print` 基线里的关键字段，跟「跑测试前那次打印」对一眼；
  ③ 发现基线可疑时，rollup 只改 `contraction_count / contraction_duration / contraction_interval / updated_at`，
  其余字段可以从当前行原样沿用，按这 4 个字段重建基线即可（`r196fixbase.py`）
- **做法**: 约定顺序「snap（一次）→ 真跑 → purge（可反复）」，并把关键字段打在屏上；
  将来给 snap 加 `if os.path.exists(out): sys.exit('基线已存在，确认要覆盖请先删')`
- **证据**: 第 196 轮：覆盖后的基线 `contraction_count 2 / duration 155.0`，修回 `1 / 10.0 / 2.5 / updated_at 2026-12-21 01:56:10`
  后 purge 终态与跑测试前一致（`contraction 19 / session 11 / 墓碑 358`，巡检 357/0/0）
- **残留**: snap 的覆盖保护还没加进脚本（本轮靠人工核对）

## L-299 「本工程没有那套图标」这类注释会自我固化 —— 同一个 `pathData` 抄第二遍的代价，远低于逐屏对字形

- **Seen**: 1×（2026-12-21 第 197 轮，记录页 5 类图标一直是 emoji，网页端是 2px 线稿）
- **状态**: 已修（`LineIcons.kt` 补 4 个矢量 + `RecordGlyph` 三处共用）
- **症状**: 记录页第一行体重显「⚖️ 秤」、宫缩「⏱️ 秒表」、胎心「❤️」、症状「📋」、体温「🌡️」；
  网页端同一位置是 `weight` / `timer` / `heart` / `clipboard` / `thermometer` 五个 2px 描边线稿，
  颜色还是类目色。逐屏一比第一眼就不一样，但功能没问题，所以一直没被当成差异
- **根因**: 第 96 轮对齐时在 `RecordCategories.kt` 顶部写下「本工程没有那套图标，统一用 emoji 顶替」，
  之后每轮读到这句就当既定事实；实际上 `LineIcons.kt` 那时**已经**有 `LineIconTimer` / `LineIconEdit`
  （同一条 `lineIcon()` 构建器、同一份 pathData 来源），只是没人去数「还差几个」
- **判据**: ① 网页端 `AppIcon name="X"` 而 App 写 `Text(glyph)` 的地方，先查 `LineIcons.kt` / `TabIcons.kt`
  有没有同名矢量，再下「没有」这个结论；② `AppIcon.vue` 的 `ICONS` 字典就是抄写源，缺哪个抄哪个（24 viewport、
  stroke 2、round）—— 不存在「引第三方图标库」的成本；③ 抄完三处渲染点要一起换（列表行 20 / ＋菜单 18 / 预览卡 18），
  否则同一类在三个位置还是三种字形
- **做法**: 收敛成一个 `RecordGlyph(emoji, iconSize, fontSize, tint)`：`webIconOf()` 命中就画矢量，否则退回
  `glyph()`（老系统 emoji 兜底保留）。新增类型时只改 `webIconOf` 一处
- **证据**: 第 197 轮 `r197-01` / `r197-04` / `r197-10` 与网页 `r197-w1` / `r197-w2` / `r197-w4` 四组截图逐屏比；
  同一轮发现「＋ 添加」下拉直接用了列表标签（`quickTypes` 与 `allCategories` 本来就四个词不同），
  `menuLabel` 分开后才与网页逐项同词
- **残留**: 低版本（API 26）下「矢量 + emoji」混排未实拍。
  `QuickLogDialog` / 明细弹窗头部那枚字形仍走 `glyph()`，但网页端这两个弹窗（`QuickLogDialog.vue` /
  `SessionDetailDialog.vue`）本身不引用 `AppIcon`，所以那里**不是**差异，别再照着「应该有图标」去改

## L-300 Compose 的「两只 weight」会把剩余空间对半分，等价不了 CSS 的 flex:1 + 定宽

- **Seen**: 1×（2026-12-21 第 198 轮，清单卡片头的必备 tag 一直没贴右缘）
- **状态**: 观察中
- **症状**: 清单卡片头那枚必备 tag 要「贴卡片右缘」。先给标题 `Modifier.weight(1f, fill = false)`、再补一只 `Spacer(Modifier.weight(1f))` 想把 tag 顶过去，结果 tag 停在半截处：截图量右边缘 940，卡片内容右缘 1255，差了一整个「一半」。给外层 `Row` 加 `fillMaxWidth` 也没用。
- **根因**: `Row` 量带 weight 的子项时，先把未带 weight 的子项测完，再把**剩余宽度按 weight 比例分给带 weight 的子项**。这里两只都是 `weight(1f)`，于是剩余宽度 1:1 分掉；`fill = false` 只表示「不要求子项吃满自己那份额度」，**不吃满的那部分不会归还给后面的兄弟**，所以 `Spacer` 只拿到一半，tag 就落在中间。网页端 `.card-title { flex: 1 }` + tag 定宽是「一个吃满 + 一个定宽」，两者语义不同。
- **判据**: 想让某个定宽元素贴右缘时，检查它左边是不是**恰好只有一个**带 weight（且 `fill` 默认为 true）的兄弟；出现两只 weight 就必然对半分。
- **做法**: 删掉 `Spacer(Modifier.weight(1f))`，把标题改成 `Modifier.weight(1f)`（fill 默认 true），tag 后面什么都不放；标题文字仍是左对齐、可换行，视觉与网页一致。
- **证据**: 修前 `r198-02-checklist-after.png`（tag 悬在标题右侧半截处）；改后 `r198-15-tag-right2.png`，`uiautomator` 节点 `0/13 [1180,899][1260,946]` 对内容右缘 1278（差 6dp 即 tag 自身内边距）；网页 430 宽 `r198-w4-web-final.png` 同屏对照。
- **残留**: 无。同类「多个 weight 平分」的写法在别的 header 行里没再扫过一遍（只核了清单页这一处）。

## L-301 网页端的移动端媒体查询会改写设计令牌与控件高度，桌面 CSS 常量不是手机真值

- **Seen**: 4×（2026-12-21 第 199 轮，产后页整页比网页手机版小一档、圆角大两档；2026-12-21 第 200 轮，清单页输入框 36→42、分类 36→44「＋」36→40、筛选/快捷添加/重试按钮 24~33→40、条目行 31→34.8、tag 圆角 3→8；2026-12-21 第 201 轮，记录页 27 类共用弹窗：输入 56→40 高、圆角 12→8、按钮 40 高 + 圆角 8 而非 20、弹窗 92vw br18；2026-12-21 第 202 轮，日记页卡片 `padding:20px` 被 `@media(max-width:768px)` 改成 **16px**、`.date-text` 15→**14px**、时间色 `#6B6480`，三处此前都按桌面档写）
- **状态**: PROMOTED → docs/code-standards.md#CS-40
- **症状**: 按 `frontend/src/styles/variables.css` 的令牌与桌面 CSS 常量算出 App 的控件尺寸（圆角 16、输入框 `padding 9/11 + 13px` ≈ 37、分段按钮按 8px padding ≈ 33.6、备注 68、按钮式链接约 20 高），在 430 宽网页手机版上逐个量，全都偏小：输入框 44、分段按钮 40、主按钮 42、备注 92、圆角 14、range 16。
- **根因**: `frontend/src/styles/global.css` 里两段移动端媒体查询在手机档二次改写了令牌与基础控件：
  `@media (max-width: 768px)` 的 `:root` 把 `--radius-lg:14px`（桌面 `variables.css` 是 16px）、`--radius-xl:18px`、`--layout-content-padding:12px`；
  同段 `input, select, textarea { font-size: 16px !important }` 把输入框文字顶成 16px（于是 `.pp-input` 实测 44 高、`.pp-textarea` 92、`.pp-date-input` 38）；
  同段 `button, a, .n-button { min-height: 40px }` 给所有按钮式控件压了 40 的最小高度（于是分段按钮 40 而不是按 padding 算出的 33.6，`a`/`button` 形的「回到今天」「删除这天的记录」「去看看 ›」也都是 40）；
  `@media (max-width: 480px)` 另有 `html, body { font-size: 14.5px }`。
  App 侧一律按「桌面令牌 + CSS padding 推算」写死，属系统性偏差而不是某几处手误。
- **判据**: 只要某个元素的尺寸是从 `variables.css` 的 `var(--radius-*)` / `padding + 字号` 推出来的，就必须再去 `global.css` 的媒体查询里查一遍它有没有被改写；`var(--x, fallback)` 的 fallback 在手机档**不是真值**（`.pp-input` 的 `var(--radius-lg, 18px)` 在手机上是 14）。
- **做法**: ①先量后改：用 CDP 脚本（Edge headless、430 宽、`deviceScaleFactor 1` + `mobile:true`）直读目标元素的盒模型，把 `width/height/radius/padding/fontSize` 打成 JSON 当依据，不要靠 CSS 反推；②App 侧把「视觉常量」与「推导值」分开写，推导来的值旁边注明它来自哪条媒体查询；③`min-height:40px` 这类「全局最小高度」在 Compose 里等价成 `Box(Modifier.heightIn(min = 40.dp))` 或显式 `height(40.dp)`，不要按文字高度放行。
- **证据**: `frontend/src/styles/global.css` L390-443（媒体查询全文）；`r199meas.mjs` 输出（hero 398×163.6 br14 pad18·18·14、`.pp-input` 114.7×44 br10 pad9·11 fs16、`.pp-textarea` 364×92、`.pp-seg-btn` 116×40 fs13、`.pp-btn` 134×42、`.pp-delete-btn` 84×40、`.pp-range` 16、`.pp-hero-foot` 40）；修后截图像素扫描 `r199px.py` 体温框 130px ≈ 43.3dp、选中分段 118px ≈ 39.3dp（density 3.0），与 44/40 相符。
  第 200 轮（清单页 `ChecklistView.vue` 430 宽，`r200meas.mjs` 输出）：`.add-input/.search-input` 382×**42** fs16（App 原 36/13sp）、`.add-cat-select` 382×**44** fs16（原 36/13）、`.add-btn` 36×**40**（原 36×36）、`.filter-btn` 89.5×**40**（原按 17 行高+16 padding = 33）、`.quick-add-btn` 87.8×**40**（原 24）、`.checklist-error` 里的「重试」也是 40（原 22）、`.item-row` 34.8（7+20.8+7；App 原 17 行高只有 31）、`.mandatory-badge` 32×**18**（10px 字 + 16px 行高）、`.card-title-row .n-tag` 39.2×**16** br**8** pad `0 7`（App 原 br3 再加 1px 上下边距）、`.checklist-card` pad12 br12（App 已对）、`.progress-overview` pad14 gap8 已是竖排（App 已对）。
  同轮设置页 `SettingsView.vue`：`.settings-view` pad16、`.section` pad20 br12 mb16、`.section h3` 16px、`.date-input` 40 高但字号被媒体查询顶成 **16px**（`.date-input{font-size:15px}` 作废）、主按钮 126×40 pad `0 18` br8 fs15、主题/设置方式的分段控件 358×**34**（不是 40，因为 naive 的按钮组自己有 34 的行高）——App 除日期框字号外都已对上。
  第 201 轮（记录页 27 类共用弹窗，`r201meas.mjs` 带 preJS 先点开「体重」行再量）：`.n-modal` 395.6×430.4 **br18** bg `#FFFAFD`（92vw / max 400）、`.n-card-header` **h88 / pad 24** 标题 18·600·28.8、关闭钮 18×**40** br10、内容左右 pad **24**、`.qf-group` **h66.8**（label 20.8 + gap6 + 输入 40）、`.n-input` **40 高 br8** 文字被顶成 **16px**、占位 14px `#C2C2C2`、`.n-card__action` **h88 / pad24 / 底 `#FFF5FA`**、两按钮 **64×40 br8 fs14·600 左对齐**。App 原状（`OutlinedTextField` 56 高 / 圆角 12 / 按钮 40 高但圆角 20 / 全屏 Dialog）几乎每一项都偏，改完 `MetricEdit.kt` 一处即 27 类全对。
- **残留**: 产后页、清单页、设置页、记录页弹窗、日记页（列表卡 / 写日记 / 预览弹窗）已按这条规律重量过；**相册页 / 统计页 / 产检页 / 饮食页的弹窗与表单尚未逐页对着媒体查询复核**，同类偏差可能还藏在别处（尤其各页的自定义 `.xx-input`、`.xx-btn` 与 tag）。
- **附注**: 第 202 轮日记页的新证据 —— `.diary-card` 桌面 `padding:20px`，`@media (max-width:768px){.diary-card{padding:16px}}`；`.date-text` 桌面 15、手机 14；`.diary-time` 桌面 `#94a3b8`、手机实际取到 `#6B6480`；`.diary-date-input` 桌面按 CSS 算 40 左右，因 `input{font-size:16px!important}` 实测 **48**。同轮写日记弹窗：`.n-modal` **408.5×809 br18 底 `#FFFAFD`（95vw）**、header **h88 / pad24**、标题 18·28.8·600 靠左 + ✕ 18×**40** br10、form gap **16**、label 13/20.8/600 `#5C5275`、工具栏按钮 32×**40** pad 0 8 12px、心情按钮 40 br20 pad 6/12、页脚 **h88 / pad24 / 底 `#FFF5FA`**、取消 64×40 + 保存 92×40 br8 14·600 **左对齐**。

## L-302 手机档把容器改成竖排后，`flex: 1` 的子元素会沿新主轴塌成 0，网页上「看得见的进度条」在手机上其实不存在

- **Seen**: 1×（2026-12-21 第 200 轮，430 宽清单页顶部的必备进度条实测 `.overview-bar` 0×0）
- **状态**: 观察中
- **症状**: 清单页顶部那张「0/64 必备已准备」卡，桌面端（横排）数字、进度条、百分比一行三列；在 430 宽手机截图上只剩「0/64 / 必备已准备 / 0%」，**中间那条进度条完全看不见**。`getBoundingClientRect()` 报 `w:0 h:0`。
- **根因**: `ChecklistView.vue` 的 `@media (max-width: 480px)` 把 `.progress-overview` 改成 `flex-direction: column; text-align: center`，而同一条规则没有动 `.overview-bar { flex: 1; height: 10px }` —— 在 column 主轴变成纵向后，`flex: 1` 的 `flex-basis:0%` 作用在**高度**上，容器高度又是 auto，于是算出 0；`height:8px` 的媒体查询值同样被 flex-basis 压掉。这不是设计意图，是结构改写带来的连带塌陷。
- **判据**: 只要网页端某块在 `@media` 里改过 `flex-direction`（row↔column），就必须重新量一遍它内部**所有带 `flex` 或 `flex:1` 的子元素**；只看 `height`/`width` 声明会得出错误结论（声明还在，实际是 0）。
- **做法**: ①量的时候把 `flexDirection` 一起读出来（`r200meas.mjs` 已输出 `fd`），`fd` 是 column 又遇到 0 高 0 宽，先怀疑 flex-basis 而不是「没画出来」；②App 侧**不要照抄塌陷**：进度条是语义（进度）不是装饰，Compose 里继续按 8dp/6dp 画出来，并在 README 的「剩余差异」里写明这条偏差与理由；③同类塌陷还要顺手看一眼有没有别的地方「手机上其实不显示」却一直以为显示着（本轮只查了清单页顶部这一处）。
- **证据**: `r200sel-check.txt` + `r200meas.mjs` 输出 `obar {w:0,h:0,br:5px,bg:rgba(255,255,255,.35)}`、`overview {fd:"column",h:117.6}`；网页 430 宽实拍 `r200-w-checklist.png`（卡里确实只有两行数字 + 0%）；App 同态 `r200-14-check-final2.png`（进度条 8dp 可见）。
- **残留**: 其它页面是否也有「手机档改 flex-direction 导致子元素塌陷」，没逐页确认。

## L-303 网页表单是「label 在上、输入在下」，`OutlinedTextField` 的浮标签外形差一整代，别拿它当等价控件

- **Seen**: 1×（2026-12-21 第 201 轮，记录页 27 类弹窗的字段：App 用 `LabeledInput`（M3 `OutlinedTextField` 浮标签、56 高、圆角 12），网页是 `.qf-group`（label 13px 在上 + gap 6 + 40 高输入））
- **状态**: 观察中
- **症状**: 同一个「体重」字段，网页弹窗里是一行小灰字「体重」压在一个 40 高的方框上方；App 里是框内左上角浮着标签、框高 56、圆角明显更大。看起来「都是带标签的输入框」，截图并排一放立刻是两个产品。
- **根因**: naive-ui 的 `n-form-item`（以及本项目改成手写的 `.qf-group`）天生是**外部 label + 独立输入框**两段式；Material3 的 `OutlinedTextField` 是把 label 画在边框缺口上的浮标签形态，两者字号、行高、内边距、圆角、占位色全是两套规格。把 `OutlinedTextField` 当「带标签输入框」的通用替身，等于用另一套设计语言去凑。
- **判据**: 网页端表单字段若来自 `n-form-item` / `.qf-group` / `.form-group`（即 label 在容器内、输入框是同级兄弟节点），App 侧就必须自绘「label Column + 输入 Row」，不能用任何 `*TextField` 的 `label` 参数实现；只有网页本身就用浮标签时才可以用浮标签。
- **做法**: ①在目标页面文件内写一个私有 `XxxField`（label 13sp/20.8sp `#5C5275` + 6dp 间隙 + 40dp 定高 `Row`（`BasicTextField` 16sp、占位 14sp `#C2C2C2`、右侧 suffix 13sp、下方 supporting 12sp）），**只替换该页的调用点**，不动全局 `LabeledInput`（其它页已对齐或有不同规格，连带改会引入回归）；②`BasicTextField` 要自己加 `cursorBrush`、单行/多行高度区分（多行 `heightIn(min = 40.dp)`）；③改完必须真跑一次写路径，确认 `BasicTextField` 的取值/清空/校验与原来 `OutlinedTextField` 一致（第 201 轮体重 61.3、血压 118/76、两次清空都回读到 NAS）。
- **证据**: `r201-w-weight2.png`（网页 430 宽弹窗：label 在上、输入 40 高、粉底页脚左对齐按钮）vs 修前 App（浮标签 56 高）；修后 `r201-02-weight-dialog.png`、`r201-05-bp-dialog.png`（`.qf-row` 两列 118/76 同款）；`MetricEdit.kt` 里 `fun MetricField` 与 29 处调用点。
- **残留**: 日记页写日记表单已于第 202 轮按此改造（label 13/20.8/600 在上 + 独立框，引用 `fun DiaryLabel`）；饮食页备注框、产检计划表单是否也有同类「浮标签 vs 外部 label」偏差，未逐页核。


## L-304 用 adb 在真机上「输中文写数据」验证写路径：空格要写 `%s`，清空要先 MOVE_END 再连发 DEL

- **Seen**: 1×（2026-12-21 第 202 轮，日记页新建/改写/删除三条写路径；首次 `input text "r202 body from android"` 落地成 `r202%20body%20...`，第二次清空标题只删掉新增几个字符、残留拼进新串）
- **状态**: 观察中
- **症状**: `adb shell input text` 传入带空格的英文串，`input text "a b"` 若把空格写成 URL 编码 `%20`，输入框里出现的是字面量 `%20`（后端回读 `content` 里同样是 `%20`）；反过来写 `%s` 才会变成空格。清空输入框时直接连打一串 `keyevent 67`（DEL）数量按「当前视觉长度」估，会删不干净——光标停在中间时前半段永远留着，新文本接在残留后面。
- **根因**: `input text` 是对 IME 的一次性文本注入，空格字符要用 `%s` 转义（`%20` 不是转义而是一串普通字符）；`keyevent 67` 只作用于**光标当前位置之前**，所以要保证光标在行尾再删。
- **判据**: 任何「用 adb 打一段话进 App 再回读到服务端」的验证，只要回读结果是 `%` 开头或夹杂 `%20`，就是这条；只要新值前面还挂着旧前缀，就是清空没做完。
- **做法**: ①空格写 `%s`（例：`input text 'r202%sandroid%sdiary'`）；②清空前先 `input keyevent 123`（MOVE_END）再按目标长度的 1.5 倍连发 `keyevent 67`；③写完后必读回服务端确认字符串逐字一致（不能用「保存成功」替代）；④坐标不能按截图目测：截图是 880 宽而设备 `screencap` 是 1344×2992，`uiautomator dump` 出来的 `bounds` 才是真实点击坐标，键盘弹起后整体上移。
- **证据**: 第 202 轮首次落地 `r202-04-typed.png`（标题里带着 `%20`），改后 `r202-05-filled.png`；NAS 回读 `GET /api/v1/diaries/dy-11c6998f-…` → `content '<p>r202 body from android 1018</p>'`、编辑后 `title 'r202 android diary v2'`、删除后总数 28→27。
- **残留**: 中文输入仍只能靠 App 已有回填值（旧日记）改写，`input text` 打不出中文；后续需要造中文现场时改用 `uiautomator` 之外的方案（如剪贴板 `am broadcast` 或直接改库），未验证。
## L-305 手机档的卡片高度是「多间隙叠加」算出来的：`row-gap` 与子元素 `margin-top` 同时生效，照着单个 margin 抄会矮 10dp

- **Seen**: 1×（2026-12-21 第 203 轮，饮食页「能不能吃」的食物卡与「孕期食谱」的折叠头/食谱卡/营养格）
- **状态**: 观察中
- **症状**: 网页 430 宽的食物安全卡实测 **78.4 高**（名字 22.4 在上面一行、四个阶段小徽标 20 在下面一行），App 尺寸几乎每项都对（padding 10/12、名字 22.4、徽标 20），但卡只有 **68** 左右，第二行贴得太紧；折叠段标题网页是**加粗 700**，App 是常规 400；食谱卡网页把 `补铁补蛋白` 这种小标签放在**名字下方另起一行**（x 与名字左对齐），App 照模板结构放在了名字**右侧**。
- **根因**: 三个不同机制叠在一起。①`.card-main{display:flex;flex-wrap:wrap;row-gap:10px}` 与 `.stage-mini-list{margin-top:6px}` **同时生效**，真实行距是 16，不是 6；卡片总高 = padding 20 + 名字 22.4 + 行距 16 + 徽标 20 = 78.4，只抄 6 就少 10。②`n-collapse` 的标题被页面样式用 **`!important`** 覆盖成 `font-size:15px!important;font-weight:700!important`，naive-ui 默认是 400，照组件默认写就错。③模板里 tag 与名字是同级兄弟，看起来该横排；真正决定位置的是 CSS（`.rcp-tag{display:block}` + 父级 `flex-direction`/`order`），**模板结构不能当布局真值**。
- **判据**: 卡片实测总高与「声明的 padding + 行高」之和差 6–20dp 时，先找 `row-gap`/`gap` 与子元素 `margin-*` 是否叠加；标题字重/字号与「组件默认看起来」不一致时，先在真源里 `grep '!important'`；徽标、标签这类小元素的位置只在 430 宽实拍坐标里成立，模板层级不算证据。
- **做法**: ①量总高再反推未知间隙（本轮 16 = 10 + 6），把推导写进 Kotlin 注释；②改完用像素扫描复核总高（`.verify/<round>card.py` 按列扫卡片底色，输出 `78.7dp` 对网页 78.4，差在 1dp 内）；③`!important` 覆盖的字重要在**所有同名组件**一起改（本轮 `AccordionSection` 与 `NestedSection` 两处折叠头）；④标签位置改布局（`Row` → `Column` + `padding(top)`），并在 README 记明「网页是名字下方」。
- **证据**: 网页 `r203-w-safety.png`（卡 78.4、徽标行距 16）、`r203-w-guide2.png`（折叠头 700、`.rcp-tag` 在名字下方）；App 修后 `r203-07-app-safety-final.png`（浅色同态，卡高像素扫描 `78.7dp`、卡间距 `10.0dp`）、`r203-11-light-guide.png`（折叠头加粗、标签在名字下方、营养格 `65.3dp` 对网页 `66.8`）；量测脚本 `r203card.py`、`r203nutrows.py`。
- **残留**: 饮食页「婴儿喂养」tab 复用同一批共享块（tips / 表格 / 食谱卡 / 两列 / 姿势卡），本轮只按共享组件改了一次、**没逐块实拍**；统计页、产检页的自定义卡片是否也有 `row-gap + margin` 双间隙，未核。

## L-306 `var(--x, #fallback)` 里的兜底值不是令牌真值：Vue 模板里写死的那份 hex 会让人把「抄兜底」当成「已对齐」

- **Seen**: 1×（2026-12-21 第 204 轮，饮食页「婴儿喂养」的 tip / 姿势卡 / 两列盒底色，以及「能不能吃」展开态的徽章与食用建议条）
- **状态**: 观察中
- **症状**: 网页 tip 卡实际是淡蓝 `#f4f8ff`、字 `#17709b`，而模板 `:style` 里写的是 `#EFF6FF` / `#1E40AF`；五阶段徽章看着是 Ant 绿 `#F6FFED`，实操取色是 `rgb(241,250,244)`（`--bg-tint-mint`）；食用建议条同理。App 侧照着模板 hex 与「Ant 色系」抄，截图并排一看就是两套蓝、两套绿。
- **根因**: 这类颜色有两层来源：`.vue` 模板/内联 style 里写的是**设计稿意图值**（常带 `var(--x, #fallback)` 的兜底），真正上屏的是 `styles/variables.css` 里的**令牌**，两者常差 4–8 个色阶；`Pj.c()` 换算层还会再折算一次，于是「按 hex 抄」和「按截图取色」永远对不上。
- **判据**: 任何一次取色与「以为的颜色」有肉眼可见差别时，先在 `variables.css` 里查同名令牌（`--bg-tint-*` / `--*-ink` / `--bg-color-2` / `--bg-elev`），再决定写哪个值；模板里的 hex 只能当「这一支叫什么」的线索。
- **做法**: ①量测阶段同时导出 `getComputedStyle` 的 `backgroundColor` / `color`（本轮 `r201meas.mjs` 的盒模型 JSON 已带，注意渐变元素会是 `rgba(0,0,0,0)`，要回去读 CSS 拿停点）；②App 侧一律写令牌值并在注释里标出令牌名；③改完按 3×3 均值取色复核，逐个元素写进 README（本轮 `#f4f8ff`×2 / `#fff9ec` / `#f1faf4` 全命中）。
- **证据**: `r204-w-baby.png` / `r204-w-baby2.png` / `r204-w-cardexp2.png`（网页真值，含 `tips` 底 `rgb(244,248,255)`、`cell-status` 底 `rgb(255,249,236)`）；App 修后 `r204-12-light-baby1.png`、`r204-14-light-baby2-final.png`、`r204-15-light-baby4.png`、`r204-16-light-boost.png`、`r204-26-light-yimi4.png`；令牌表 `frontend/src/styles/variables.css`。
- **残留**: 深色主题下这批 tint 令牌会被 `variables.css` 的 `.dark` 段重写，本轮只拍了浅色，深色未复核。

## L-307 量测 naive-ui 折叠项不要用 `element.click()`：合成事件点不开，只能用 CDP 真实鼠标事件

- **Seen**: 1×（2026-12-21 第 204 轮，婴儿喂养的 6 个 `n-collapse-item`，连续三组量测全部返回 `null`）
- **状态**: 观察中
- **症状**: 用 `preJS` 里的 `document.querySelector('.n-collapse-item__header').click()` 展开折叠项，随后量 `.dg-tip` / `.col-box` / `.rcp-card` 全部 `null`（节点没渲染）；同样的写法点 `n-tabs-tab` 却有效，容易误判成「选择器写错」。
- **根因**: naive-ui 的折叠头接管的是 `click` 之后的内部状态机，`HTMLElement.click()` 派发的是 `isTrusted=false` 的合成事件，部分组件会忽略；真实鼠标事件走的是 `Input.dispatchMouseEvent`，带命中测试与坐标。
- **判据**: 量测脚本里 `null` 大面积出现、且 tab 切换正常时，先怀疑「点开动作没生效」，不要先改选择器。
- **做法**: ①写一个「真实鼠标版」量测脚本（本轮 `r204meas2.mjs`：先 `scrollIntoView`，再 `Input.dispatchMouseEvent` 在元素中心 `mousePressed`/`mouseReleased`，每次点击后等 600–900ms）；②点开后再 dump 一次 `document.querySelectorAll` 数量，确认展开态节点真的出现；③同一条量测链路里 tab 与折叠项都用真实鼠标，避免两种点击方式混用造成假阴性。
- **证据**: `r204meas2.mjs` 输出的 `tabRect` / `hdr` / 盒模型 JSON（`col-box` 高 91.6、`rcp-card` 123.3、boost 组 28）；失败留痕见同轮 `r201meas.mjs` 的三次 `null` 返回。
- **残留**: 相册、产检页若有 naive-ui 弹层（`n-modal` / `n-drawer`）同样可能需要真实鼠标，未核。


## L-308 M3 `Switch` 自带 48dp 最小触摸区，会把卡片行高从 23dp 撑到 48dp；网页的 naïve 开关有两档尺寸，只能自绘

- **Seen**: 1×（2026-12-21 第 205 轮，用药方案页「我的方案」卡头开关与「添加方案」弹窗「启用提醒」）
- **状态**: 观察中
- **症状**: 用药方案页按 430 宽真值把卡头行高改成 23.2dp 后，实测每张方案卡仍是 **144dp**（网页 123.2），多出 21dp；页面内所有字号/间距都「已经对了」，只有开关那一行莫名更高。弹窗里同一颗开关网页是 40×22，App 是 M3 默认 52×32。
- **根因**: `androidx.compose.material3.Switch` 在内部强制 `minimumInteractiveComponentSize()`（48dp 触摸区，可以隐藏但默认生效），轨道 52×32 也比网页大；把它放进 `Row(verticalAlignment = CenterVertically)` 就会把整行从 23.2 顶到 48。网页用 naive-ui（`n-switch`），尺寸由 `--n-height` 决定：方案卡 `.n-switch` / `.n-switch__rail` 是 **32×18 / br9 / 滑块 14×14**，弹窗 `.n-switch` 是 **40×22**，两档不同。
- **判据**: 某一行「逐项尺寸都对、总高却多出约 25dp」且行内有 M3 `Switch` / `Checkbox` / `IconButton` 这类自带触摸区扩展的控件，就是这条；量网页时同一颗开关出现两种尺寸也要先查是不是 small/medium 两档。
- **做法**: ①先实拍量轨道与滑块（本轮 `.n-switch` 32×18、开轨 `rgb(196,70,128)`、滑块白 14 靠右偏移 16；弹窗 40×22）；②App 侧不套 M3 组件，自写一个 `PjSwitch(checked, width, height, onChange)`：`Box` 轨道 + `RoundedCornerShape(height/2)`，开＝主色、关＝`BorderStrong`，内层 `Box(padding horizontal 2, contentAlignment 开/关切 End/Start)`，滑块 `size(height-4)` 白圆；③方案卡传 32×18、弹窗传 40×22，删掉原来的 `Modifier.scale`；④装完必须像素扫描卡高复核（改后 119.3 / 143.3 对网页 123.2 / 147.2，差值 ≈2dp 来自 Compose 把 1dp 边框画在尺寸内、网页 border 在尺寸外，内容区与基线已一致，不要再往下追）。
- **证据**: 网页 `r205-w-dose.png`、`r205-w-doseform.png`、`r205-w-switch.png`；App 修前 `r205-07-light-dose.png`（卡 144dp）、修后 `r205-08-light-switch.png` / `r205-27-restored.png`；开关往返真跑：关 → `GET /api/v1/dose-plans` 回读 `enabled=0 updated=14:00:25`，再开 → `enabled=1 updated=14:00:55`。
- **残留**: 关态轨道色没量准（关闭的卡整卡 `opacity .6` 会把取色混掉，两次 CDP 取样分别拿到仍开态与空数组），App 暂用 `BorderStrong #E1D5E3` 近似；另注意「开/关会让今日卡条目增减」，整页位移约 60dp，往返点击中间必须重新 `uiautomator dump`（本轮第二次点击因此误中「删除」按钮）。

## L-309 网页 `note` 是一条「共享列 + 无条件写入」：App 补了备注写口，就必须同时改「清空这一项」

- **Seen**: 1×（2026-12-21 第 206 轮，记录页水肿弹窗：先写「轻度 + 备注」，再点「清空这一项」）
- **状态**: 观察中
- **症状**: 给 11 类日记录弹窗补上「当天备注」后，「清空这一项」只清本项字段（`fields.put("edema_level", NULL)`），服务端回读 `edema_level null` 但 `note` 仍是刚写的那句 `R206edema-note` —— 界面上「已清空，正在同步」的 toast 与数据不一致，记录页那一行虽然变空，但备注仍在库里、网页端「当天备注」还显示着。
- **根因**: 网页端 `RecordView.vue` 的 `save*()` 里 `note: form.note` 是**无条件**写入，而 `note` 是 `daily_record` 的**单列共享备注**（体重 / 血压 / 血糖 / 胎心 / 体温 / 睡眠 / 饮水 / 三围 / 水肿 / 分泌物 / 皮肤 / 排尿 / 便便 / 运动 / 用药 / hCG / 尿酸 / 爱爱 全写这一列）。「清空」是 App 独有的入口（网页只能整体覆盖），所以不存在可照抄的等价行为；照「只清本项字段」的老写法，就留下一条无主备注。
- **判据**: 只要某类数据「保存时顺带写了一个共享列」，它就必须和「清空」成对处理；写完立刻点清空、再回读服务端，是最快的自查。
- **做法**: ①先把「哪些类写 note」在代码里列成常量（本轮 `DAILY_NOTE_KINDS`；**第 207 轮已把睡眠并入** —— 时间只算 `sleep_hours`、`note` 才回归成真备注，老数据 note 恰为时间范围时仍解析回时间）；②`save()` 末尾统一 `fields.put("note", dailyNote)`；③`clear()` 末尾同样 `if (kind in DAILY_NOTE_KINDS) fields.put("note", JSONObject.NULL)`；④验证必须「写 → 回读 → 清空 → 再回读」，只看 UI 变空会被骗。
- **证据**: 改前 `GET /api/v1/daily-records/by-date/2026-12-21` 回 `{"edema_level": null, "note": "R206edema-note"}`；改后同一条链回 `{"edema_level": null, "note": null}`；截图 `r206-24-edema-saved.png`（保存后行显示「轻度水肿」）、`r206-33-edema-clean.png`（清空后回空行）。
- **残留**: 血糖 / 运动 / 用药 / hCG / 尿酸 / 爱爱这 6 类「本来就有备注」的弹窗，`clear()` 仍沿用「只清本项字段、不动 note」的旧写法，是否一并清空待用户拍板（网页端没有清空入口，无真值可对）。


## L-310 全屏 Compose `Dialog`（`decorFitsSystemWindows=false`）的窗口比显示区高约 52dp：贴底摆放必须把底距算进去

- **Seen**: 1×（2026-12-21 第 206 轮，记录页 27 类小弹窗从居中改贴底）
- **状态**: 观察中
- **症状**: 按网页「卡片贴底、底距 10px」把 `contentAlignment` 改成 `BottomCenter` 后，`padding(bottom = 40.dp)` 的卡片页脚被屏幕切掉一截；改成 120dp 又浮在半空；扫截图像素才对上 `bottom = 76.dp`（卡片底 2921px = 973.7dp，屏高 997dp，距底 23.3dp，正好在手势条上方）。
- **根因**: 全屏 `Dialog` + `decorFitsSystemWindows = false` 时，Dialog 窗口高度比 Activity 显示区多出约 52dp（导航栏 / 手势条那一段），`navigationBarsPadding()` 在这种窗口里拿不到手势条高度（返回 0），于是「`BottomCenter` + 小底距」会把卡片推到窗口底，而窗口底已经在屏幕之外。
- **判据**: 贴底后「页脚被切 / 卡片飘」两种症状交替出现、且调 `navigationBarsPadding()` 完全没反应，就是这条；先扫一张全屏截图的卡片底边像素，再倒推 dp，不要靠目视调参。
- **做法**: ①容器 `padding(start 12, end 12, top 12, bottom 76)`（12 是网页左右 17.2 的等效，76 是本机 3px/dp、997dp 高屏的实测值）；②每次改完 `adb exec-out screencap` + `r204scan.py <png> <x> <y0> <y1>` 扫出卡片底边与屏底距离，再决定加/减；③换机型或换导航方式（三键导航）必须重扫，这个 52dp 不是常量。
- **证据**: `r206-12-weight-v2.png`（40dp 页脚被切）、`r206-14-weight-v4.png`（120dp 浮太高）、`r206-15-weight-v5.png`（76dp 正确）、`r206-17-symptom.png`（同样的 76dp，症状弹窗卡片底同 2921px）。
- **残留**: 三键导航 / 刘海屏机型未验证；`imePadding()` 打开键盘后卡片会上移（本轮实测键盘态「保存」从 2778 移到 1854，可用）；第 207 轮在内容更高的三围弹窗上复测同为「76 − 52」= 底距 24.3dp（卡片底 2918px / 屏 2992px），说明这个差值不随卡片高度变化。


## L-311 `BoxWithConstraints` 放在 `padding()` 之后时 `maxWidth` 已被吃掉内边距：按 vw 换算宽度必须先把基准补回来

- **Seen**: 1×（2026-12-21 第 207 轮，记录页小弹窗卡片宽度按网页 `width: 92vw; max-width: 400px` 换算）
- **状态**: 观察中
- **症状**: 容器写成 `BoxWithConstraints(Modifier.fillMaxSize().padding(start 12, end 12, …))`，卡片用 `cardW = minOf(maxWidth * 0.92f, 400.dp)` + `Modifier.width(cardW)`。448dp 宽屏上应该得到 400（网页 `max-width` 夹完的值），实测只有 **388dp**，比网页窄一圈；左右实测各 30dp 而不是 12+（400−388)/2。
- **根因**: `BoxWithConstraints` 量到的是**自身可用空间**，此时左右 padding 已经扣掉 ⇒ `maxWidth = 448 − 24 = 424`，`424 × 0.92 = 390`。网页的 `92vw` 分母是屏幕宽 430/448，不是「扣掉内边距后的可用宽」。上一轮只注意到「`fillMaxWidth(f).widthIn(max)` 顺序反了」，没注意到基准本身也错了。
- **判据**: 卡片宽度「按 vw 算出来总比网页小一截（差值 ≈ padding 之和 × vw）」，且改 cap（max-width）完全没影响（因为算出来本来就小于 cap），就是这条。
- **做法**: ①基准写成 `val screenW = maxWidth + 24.dp`（加回左右 padding），再 `minOf(screenW * vw, capW)`；②装完横扫一行像素复核卡片左右边界（`r207box.py <png> row <y>` 打印 `x s-e w=… dp`），本轮 448dp 屏上 `x 75–1268 ⇒ 398dp` 对网页 400；③别再用 `BoxWithConstraints` 里的 `maxWidth` 当「屏宽」，需要真屏宽时用 `LocalConfiguration.current.screenWidthDp` 或把 padding 放到内层。
- **证据**: 改前 `r207-03-waist.png` 横扫 `x 90–1253 ⇒ 388dp`（左右各 30dp）；改后 `r207-05-waist2.png` `x 75–1268 ⇒ 398dp`（左右各 24dp）；网页真值 `r207-w-waist.png` / `r207-w-sleep.png`（卡 395.6 / 430 宽，`max-width 400`）。
- **残留**: 只在 448dp / density 480 的 emulator-5554 上验过；窄屏（<430）时 `0.92 × screenW` 会先撞 cap 还是先撞可用宽未核。

## L-312 写死 `Color.White` 的容器碰上 `Pj.c()` 折算文字色：深色下变成「白底浅灰字」，比不换色更难读

- **Seen**: 1×（2026-12-22 第 208 轮，记录页 10 处单选组 `SegmentSelector`）
- **状态**: 观察中
- **症状**: 深色主题打开运动 / 血糖 / 睡眠质量等弹窗，连体分段（单选组）整块仍是白底，而组内文字因为 `Pj.c(0xFF5C5275)` 在深色下被折成 `#B6AFC7`（浅灰紫）—— 白底浅灰字几乎读不出来；浅色下一切正常，所以浅色实拍一轮轮都发现不了。
- **根因**: 容器底色写的是 `Color.White`（绕开了 `Pj.c()`），文字色走的是 `Pj.c()`。两者在浅色下恰好都接近白 / 深字，看起来对；深色下文字色按令牌翻转、底色不翻转，于是撞成低对比。网页端 `n-radio-button` 的底是 `var(--bg-card)`（深色 `#1A1730`）与文字一起翻转，所以没有这个问题。
- **判据**: 深色实拍（不要浅色实拍 + 推测）发现「同一块里底色没变、字变浅」就是这条；凡容器底色出现 `Color.White` / `Color.Black` 字面量，而子元素用 `Pj.c(...)` 的，全部可疑。
- **做法**: ①容器底色一律改成 `Pj.c(0xFFFFFF)`（深色自动映射 `#1A1730`，亮色仍是白，零回归）；②改完必须在深色下重拍同一弹窗，浅色只能证明「没坏」；③一处修覆盖 10 处调用点（血糖时段 / 便质 / 睡眠质量 / 强度 / 措施有无 / 措施类型 / 水肿 / 分泌物 / 皮肤 / 排尿），别逐处改。
- **证据**: `r208-27-ex-dark.png`（修前，强度分段白底 + `#B6AFC7` 字）、`r208-29-ex-dark2.png`（修后同位置可读）、`r208-43-sleep-dark.png`（睡眠质量分段深底）、`r208-33-ua-dark.png` / `r208-45-waist-dark.png`（同轮深色回归）。
- **残留**: 深色下症状 chip 与补充剂 chip 未重拍；`outlineColor` / `borderColor` 是否也有写死字面量的地方未全库扫。

## L-313 `uiautomator dump` 会把上一份文件原样再写一次：用「字节数没变」当「画面没变」会照着旧坐标点空

- **Seen**: 1×（2026-12-22 第 208 轮，记录页连读三次都是 67953 B）
- **状态**: 观察中
- **症状**: 每步操作后 `uiautomator dump` + `pull`，结果连续三次文件字节数完全相同（67953 B），里面的 bounds 与上次一模一样；照这份「新 dump」去 `input tap`，点在弹窗外的空白处，界面没反应，于是误判成「控件没响应 / 坐标要重量」。
- **根因**: `uiautomator dump` 在窗口没有无障碍事件时可能重新序列化同一份 hierarchy，内容与上一次逐字节相同（不是失败，也不报错）；因此「文件写成功了」不等于「取到了当前画面」。叠加本页顶部固定区（日历 + 日期/记录/统计/加号那条，屏上约 0–1230px）不吃滑动，滑动手势若落在固定区，画面根本没动，dump 自然也不变。
- **判据**: ①连续两次 dump 的字节数相同，且关键节点的 `bounds` 一字不差 ⇒ 先怀疑是旧内容；②滑动手势起点落在顶部固定区时，列表不滚。
- **做法**: ①**换文件名重 dump**（`r208-46.xml` → `r208-47.xml`）并对比关键节点 bounds，比只看字节数可靠；②必要时先 `exec-out screencap` 看一眼画面，再决定是否重 dump；③滑动起点必须落在可滚列表区内（本机记录页 y ≥ 1300），别从日历上拖；④点空的兜底是 `keyevent 4` 关弹窗、`am force-stop` 重启，别在原坐标上连点。
- **证据**: 第 208 轮：`r208-46.xml` / `r208-47.xml` / `r208-5x.xml` 中三次同 67953 B；换名重 dump 后才拿到 `尿酸 (238,2014)` 的真值并点开成功（`r208-48.xml` 9,388 B 是弹窗内层级）。
- **残留**: 未核这是 `uiautomator` 版本行为还是「窗口无变化时的正常复用」；`--compressed` 与不同 API level 的表现未对比。

## L-314 Compose Material icons 要用「扩展属性」的 import，写 `Icons.Outlined.Xxx` 全限定名会 Unresolved reference

- **Seen**: 1×（2026-12-22 第 209 轮，宫缩页手动档输入框补日历图标）
- **状态**: 观察中
- **症状**: 写 `Icon(imageVector = Icons.Outlined.DateRange, …)` 直接编译失败：`Unresolved reference: Outlined` / `Unresolved reference: DateRange`；换成 `androidx.compose.material.icons.outlined.DateRange` 也不对（那是包路径，不是符号）。
- **根因**: `Icons.Filled/Outlined/Rounded/...` 在 Compose 里是**扩展属性**（定义在 `androidx.compose.material.icons.outlined` 包下的 `val Icons.Outlined.DateRange: ImageVector`），必须 `import androidx.compose.material.icons.Icons` + `import androidx.compose.material.icons.outlined.DateRange` 才能用点号访问；只 import `Icons` 不带具体图标的 import，Kotlin 找不到那个扩展属性。另外图标是否存在于**核心包**也影响结果：`DateRange` / `Check` / `Close` / `ArrowDropDown` 在 `material-icons-core` 里（本工程已有），`CalendarMonth` 之类要 `material-icons-extended`（本工程没引），报错会一样是 `Unresolved`。
- **判据**: 报错里有 `Unresolved reference: <图标名>` ⇒ 先查「这个图标是不是 core 包里的」，再查「扩展属性的 import 有没有写」。
- **做法**: ①用 core 包里确定存在的图标（`DateRange` 当日期图标就够）；②import 两行：`androidx.compose.material.icons.Icons` + `androidx.compose.material.icons.outlined.<Icon>`；③别为了一两个图标去引 `material-icons-extended`（会把 debug 包撑大几 MB，且与本工程「不新增依赖」的约束冲突）。
- **证据**: 第 209 轮 `ui/ContractionScreen.kt` 的 `TimeBox` 空态右侧 16dp 日历图标；补上两行 import 后 `BUILD SUCCESSFUL in 5s`。
- **残留**: 只验了 `outlined.DateRange`；`filled` / `rounded` 变体与 `AutoMirrored`（`ArrowBack` 类）未在本工程试过。

## L-315 网页 `max-width: 400px` 的块，手机档「没被媒体查询覆盖」就仍是 400 —— 不能跟着满宽一起改

- **Seen**: 1×（2026-12-22 第 209 轮，宫缩页 `ct-judge` / `ct-std` / `alert-banner`）
- **状态**: 观察中
- **症状**: 按「手机档全宽」的思路把 `tabs` / 手动卡 / 宫缩列表的 `widthIn(max = 400.dp)` 去掉后，顺手想把判读卡、参考脚注、告警条也一起去掉；但真源里 `@media (max-width: 768px)` **只改**了 `.contraction-timer` / `.mode-tabs` / `.manual-input-section` / `.contraction-list` 等，`.ct-judge{width:100%;max-width:400}`、`.ct-std{max-width:400}`、`.alert-banner{max-width:400}` 一条都没进媒体查询 ⇒ 430 宽网页上它们**仍是 400 宽、左右各留 15**。
- **根因**: 网页「手机档」不是「全部满宽」，而是「媒体查询里列到的那几条才变」。只看桌面 `max-width` 列表就推断手机档行为，会把「网页手机档本来就窄一截」的块改胖 30dp。
- **判据**: `r201meas.mjs` 量出来的块宽若是 **400**（而不是 430 / 410），且元素不在媒体查询选择器里 ⇒ 它就该保持 400。
- **做法**: ①改 `widthIn(max=...)` 前，把该选择器在 `<style>` 与两段 `@media` 里各搜一遍，确认手机档是否被改写；②按量测值逐块决定，不要按「整页满宽」一刀切；③App 里保留 400 上限时注意 `Box` 居中，让左右各 15dp 与网页一致。
- **证据**: 网页 430 实量 `r209-w-ct.png`：`ct-std` **400×34.5** 在 x15、`ct-judge` 400 宽；App 改后 `r209-45-ct-auto2.png` 参考块仍 400、`r209-42-ct-manual.png` 手动卡满宽 428（网页手动卡 410/430 满宽）。
- **残留**: 只核了宫缩页三块；其它页（含记录页弹窗）里「桌面 400、手机档未覆盖」的块未全库普查。

## L-316 网页卡片的间距不是「一个 gap / spacedBy」能复刻的：那是几套 margin 叠加，得逐处摆 Spacer

- **Seen**: 1×（2026-12-22 第 210 轮，首页 `DashboardView.vue`）
- **状态**: 观察中
- **症状**: 首页 LazyColumn 用 `verticalArrangement = spacedBy(14.dp)` 统一所有卡片间距，看起来「整齐」；和网页 430 实拍一叠比对，hero 与「本周变化」之间多出 14、`工具行` 前后又多出 4——每张卡的间距其实都不一样（实测依次 **0 / 16 / 16 / 16 / 16 / 10 / 14**）。
- **根因**: 网页的间距分散在各自的 margin 里（`.weekly-entry` 靠 `margin-bottom:16`、`.section` 靠 `margin-top:14`、`.tool-row` 靠 `margin-top:10`、`.countdown-card` 没有 margin 而其后的 `.weekly-entry` 是 `margin-top:0`），**没有一个全局 gap**；Compose 侧用统一 `spacedBy` 就等于自己发明了一个中间值。
- **判据**: 相邻两块量出来的间距不相等（差 ≥4dp）⇒ 不能用 `spacedBy`，改 `spacedBy(0)` + 逐处 `Spacer`。
- **做法**: ①`r201meas.mjs` 把每块 `top / bottom` 都量出来，算相邻差当间距表；②`spacedBy(0)` + 在每块前插 `item { Spacer(Modifier.height(该处值)) }`，注释里写对应 CSS 选择器；③页级 `contentPadding` 同理先量（首页是 10，不是 16）。
- **证据**: 网页 `r210sel-dash*.txt` 量出 weekly 在 y156.4（= hero 底，间隙 0）、doseCard 在 y329.4（+16）、board 在 y582.9（+16）、toolRow 在 y1270.4（+10）；App 改后实拍 `r210-03-home.png` / `r210-11-home-scroll-final.png` 同序同值。

## L-317 M3 `OutlinedButton` / `OutlinedTextField` 顶不住网页 `n-input size=small` 的 28 高：必须换 Surface + clickable + BasicTextField

- **Seen**: 1×（2026-12-22 第 210 轮，首页提醒板快捷添加行）
- **状态**: 观察中
- **症状**: 网页 `n-input` / `n-date-picker` / `n-select`（`size=small`）是 **28 高 / br8 / 底 `#FFFAFD` / 边 `#EFE7EF`**；App 用 `OutlinedButton` 画日期/时间框、`OutlinedTextField` 画标题框，实拍三框都比网页高一倍（40–48dp），描边还偏褐（M3 `outline` = `#B9A6A1`），整行「添加提醒… / 日期 / 时间 / 添加」比网页高 20dp。
- **根因**: Material3 组件自带「最小触摸 48dp」（`minimumInteractiveComponentSize`）与主题描边/内边距，`modifier.height(28.dp)` 改不动实际占位；`OutlinedTextField` 的 56dp 起跳同理。
- **判据**: 需要复刻网页 ≤32px 的输入框 / 小按钮时，只要用的是 M3 带文字的 Button / TextField，量出来一定 ≥40dp。
- **做法**: ①框体用 `Surface(shape = RoundedCornerShape(8), color = #FFFAFD, border = 1.dp #EFE7EF) + Modifier.clickable{} + Row(height 28)`；②可输入的那格用 `BasicTextField + decorationBox`（placeholder 自己画，cursorBrush 给主色），外层同样包 Surface；③按钮保留 `Button` 但显式 `height(40)` + `RoundedCornerShape(8)`（网页 `n-button` br8，不是胶囊）。
- **证据**: 改前 `r210-04-home-scroll.png` 三框高 40–48dp、按钮胶囊；改后 `r210-06-quick2.png` 像素扫描 **26 / 26 / 40dp**（网页 28 / 28 / 40），`r210-07.xml` 里标题框语义节点 48dp 但绘制盒仍是 28。



## L-318 网页「几段 margin 叠加」的间距在 Compose 里会翻倍：首块与后续块要分开算

- **Seen**: 1×（2026-12-22 第 211 轮，统计页 `StatsView/MetricCard.vue`）
- **状态**: 观察中
- **症状**: 按真值给卡片头加了 `margin-bottom:12`（Compose `Spacer(12)`），又给汇总条按 `margin-bottom:10` 的口径补了块前 `Spacer`，结果「头 → 汇总条」量出来 **24dp**（网页 12）。网页里头的 `margin-bottom:12` 与 `.summary-strip{margin-bottom:10}` 是**两段不同方向**的 margin，中间的净间距仍是 12；两个 Spacer 一起加就只有第一段该生效。
- **根因**: 网页的块间距 =「上一块的 margin-bottom」+「本块 margin-top」在 CSS 里会**合并（collapse）**成较大者，Compose 的 `Spacer` 却是相加。
- **判据**: 卡片内相邻两块间距量出来 ≈ 两个 CSS margin 之和（而不是较大者）⇒ 一定多算了一次。
- **做法**: 把「头→第一块」和「块→块」两套逻辑分开：第一块只吃头的 margin（hint 6 / 参考 8 / 直接是汇总 12），后续块才吃上一块的 margin-bottom（10）；注释里写清楚「若汇总是第一块，这段间距已经由卡片头给过」。
- **证据**: 网页 430 量测 `r211sel-stats3.txt`：`.metric-card` pad12、head mb12、`.summary-strip` 距头 12；App 修前 `r211-02.xml` 头文字底 y1713、`最新` 文本顶 y1804（差 **24.3dp**），修后 `r211-09-stats-top.png` 与网页同序同距。

## L-319 ECharts `scale:true` 的 y 轴刻度要复刻「整刻度 + 轴底落格」，不是等分数据范围

- **Seen**: 1×（2026-12-22 第 211 轮，统计页 13 张指标卡）
- **状态**: 观察中
- **症状**: 网页 `yAxis` 只给 `scale:true`（不传 `min/max/interval`），ECharts 自动挑整刻度，体重卡显示 **54 / 57 / 60 / 63 / 66 / 69 / 72**；App 自绘 Canvas 用 `min + (max-min)*k/4` 等分，显示 **54.5 / 58.9 / 63.4 / 67.8 / 72.2**，一眼就不是同一个图；同时均值线标签在网页贴在线的右端，App 贴左端；x 轴标签网页能塞多少塞多少，App 写死 6 根。
- **根因**: 「等分数据范围」和「挑一个好看的步长再对齐到格点」是两种算法；后者要 `1/2/3/5/10×10ⁿ` 的步长候选 + 下界 `floor` 到步长整数倍。
- **判据**: 轴标签出现 1 位小数且首尾不等于数据 min/max ⇒ 是等分而不是整刻度。
- **做法**: ①`niceStep((max-min)/6)` 取候选步长，`base = floor(min/step)*step`，刻度数 = `floor((max-base)/step)`，落在 4~8 之间就采用（不满足再按 8/7/5/4/3 档试）；②轴下界设成 `base`，上界仍取数据 max（网页也是数据 max 略高于最后一根刻度线）；③均值 `markLine` 的 label 放右端；④x 轴按画布宽度算标签根数（斜排 45° 时约每 20dp 一根），对应网页 `hideOverlap`。
- **证据**: 网页 `r211-w-stats3.png` 轴标签 54/57/60/63/66/69/72、`均 62.6` 在右端；App 修后 `r211-09-stats-top.png` 轴 54/57/60/63/66/69、`均 62.3` 在右端、x 轴标签 12/08…12/29 密排。


## L-320 CSS `var(--token, #hex)` 里的十六进制只是兜底：430 实量必须取令牌真值

- **Seen**: 4×（第 212 轮设置页 `.status-label`、第 216 轮首页 `.plan-item.is-today` / `.is-completed`、第 217 轮全工程 20 处兜底色批量替换、第 218 轮饮食渐变 `#FCE7F3→#FFF5FA`）
- **状态**: PROMOTED → `docs/code-standards.md#CS-41`
- **症状**: 真源写 `.status-label { color: var(--text-hint, #94a3b8); }`，App 照着括号里那个 `#94a3b8` 画「当前预产期 / 当前孕周」两行小字，实拍比网页淡一档；430 宽下真实颜色是 **`#6B6480`**（`variables.css` 在 `:root` 上定义了 `--text-hint`）。
- **根因**: `var()` 的第二个参数只在变量**未定义**时生效；本项目 `variables.css` 把 `--text-hint` / `--text-secondary` / `--bg-color-2` 这些都定义了，兜底值永远用不到。真源里还有大量 `#94a3b8` / `#64748b` / `#F8FAFC` 是早期 Tailwind 遗留，和令牌不是一回事。
- **判据**: 真源出现 `var(--x, #hex)` ⇒ 就地查 `--x:` 的定义（多半在 `styles/variables.css` 的 `:root` + `html.dark` 两处），量测脚本输出的实际 `color` / `bg` 能直接对上；若量出来的值等于那个 `#hex`，才说明这条真的没定义。
- **做法**: ①`r201meas.mjs` 的选择器表里加上该元素，读它输出的 `color` / `bg` 字段（不是靠猜）；②代码里写令牌值，并在注释里留一句「`#94a3b8` 只是 CSS 兜底」防止下轮又被改回去。
- **证据**: `r212sel-set.txt` 的 `statusLabel` 输出 `rgb(107,100,128)` = `#6B6480`；`r212-w-set.png`（网页 430）与 `r212-08-set-after.png`（App）同值同观感。
- **第 216 轮补证**: `.plan-item.is-today{background:var(--bg-tint-cream,#fef3c7)}` 430 实测 **rgb(255,249,236)=`#FFF9EC`**，App 改前截图取色 `(254,243,199)` 正是兜底 `#FEF3C7`；`.is-completed` 的兜底 `#f1f5f9` 同样不生效，令牌 `--border-color-soft` = `#F6F0F6`（`r216-01-board-before.png` / `r216-04-board-fixed.png`）。

## L-321 网页 `input[type=date]` 的展示格式与右端日历图标由浏览器给，不能拿文字按钮顶替

- **Seen**: 1×（2026-12-22 第 212 轮，设置页「末次月经日期」框）
- **状态**: 观察中
- **症状**: 网页那格在 430 下显示 **`2026/06/20`**（zh-CN 斜杠分隔）+ 右端一个深色小日历图标，点了弹日历；App 显示 `2026-06-20`，右端是一截粉字「修改」（空值时「选择」），两者一眼不是同一个控件。
- **根因**: `input[type=date]` 的 `value` 里确实是 `YYYY-MM-DD`，但**展示**是浏览器按 locale 本地化的（zh-CN → 斜杠）；右端图标是 UA 内置的 `::-webkit-calendar-picker-indicator`，`AppIcon.vue` 里根本没有 calendar 这一项，所以在真源里搜图标名会搜不到。
- **判据**: 真源是 `<input type="date">` 且 `style` 里没有自定义 `::-webkit-calendar-picker-indicator` 的 `background-image` ⇒ 展示格式与图标都得自己复刻；反之若自定义了背景图，图标该从 `AppIcon` 取。
- **做法**: ①数据层不动（库里仍存 `YYYY-MM-DD`，同步协议与校验都不受影响），只在渲染时 `value.replace('-', '/')`；②图标自绘 feather calendar（外框 + 两个挂环 + 表头横线），尺寸取该框右侧留白 16dp、色取 `.date-input` 的 ink `#5C5275`；③别把「修改 / 选择」文字留在右边 —— 网页没有这层文字，整格都可点。
- **证据**: `r212-w-set.png`（网页 430 真值：`2026/06/20` + 小日历、无文字）；`r212-08-set-after.png` + `r212-a.xml`（App 改后：文本节点 `2026/06/20 x144-415 y1722-1794`，右侧日历图标为独立绘制元素）。

## L-322 提示文字的「84px 左缩进」是 `min-width:72 + gap:12` 的派生值，不能按视觉估也不能当魔法数

- **Seen**: 1×（2026-12-22 第 213 轮，设置页 `.setting-hint`）
- **状态**: 观察中
- **症状**: 网页设置页每条提示都比卡片内容边明显右移一截（`padding:4px 0 0 84px`），App 一直左对齐；`84` 在样式表里是硬编码字面量，从代码看不出它跟 `label{min-width:72px}` + `.setting-item{gap:12px}` 的关系。
- **根因**: 设计意图是「提示文字与**值那一列**左对齐」，所以缩进 = 标签列宽 + 列间距；改标签宽度时 `84` 不会跟着变 —— 它是派生值被写死了。
- **判据**: 同卡里取 label 起点 x、值起点 x、提示起点 x：提示起点 == 值起点 ⇒ 缩进按标签列算；提示起点 == 卡片内容边 ⇒ 该提示被内联 `padding-left:0` 覆盖过（本项目「数据对账 · NAS 侧」就是）。
- **做法**: ①量测时把 `label` 与 `.setting-hint` 都放进选择器表，差值应正好 72+12；②Compose 写 `padding(start = 84.dp)` 并在注释里写明 `84 = 72 + 12`；③例外逐处核，不能一刀切。
- **证据**: `r213sel-set2.txt`：`aboutLabel1.x = 36`、`aboutSpan1.x = 120`、`expHint` 文字起点 120 ⇒ 84；App `r213-exp3.xml` 提示起点 `x360`（120dp）。

## L-323 `flex-wrap` 容器里的按钮是内容宽，不能按「每行等分」画

- **Seen**: 1×（2026-12-22 第 213 轮，设置页「数据导出」四个按钮）
- **状态**: 观察中
- **症状**: 网页四个导出按钮宽度各不相同（164.3 / 122.2 / …）、一行放不下就折行；App 用两行 `Row` + `weight(1f)` 等分成四块，看着整齐但与网页不是一回事，按钮字号也小一档（12sp vs 14px）。
- **根因**: `display:flex;flex-wrap:wrap` 的 item 宽度只由内容 + `padding` 决定，没有 `flex:1`；「等分」是 App 自己加的版式。
- **判据**: 真源容器里没有 `flex:1` / `width:100%`，且同容器各 item 量出来的宽度不相等 ⇒ 内容宽 + 自动折行。
- **做法**: ①Compose 去掉 `weight(1f)`，只给固定高度（网页 `min-height:40px`）；②字号 / 字重 / 内边距按 `.n-button` 默认取（14 / 600 / `0 18px`），别沿用正文的 12sp；③行数与折行位置让内容自然决定，别预先切成固定 2×2。
- **证据**: `r213sel-set2.txt`：`expBtn1.w = 164.3`、`h = 40`、`fs = 14`、`pad = 0px 18px`、`expItems.h = 111`（两行 + `gap:10`）；App `r213-06-after.png`（四个按钮按文案宽度、第二行两个）。

## L-324 渐变两端的 `var()` 是同一个令牌时，这层渐变实际是纯色；不同的只是兜底值

- **Seen**: 1×（2026-12-22 第 214 轮，首页 `.tool-card`）
- **状态**: 观察中
- **症状**: CSS 写 `linear-gradient(135deg, var(--bg-tint-pink,#fdf1f5), var(--bg-tint-pink,#f2f0fd))`，两个兜底值一浅粉一浅紫，读代码会以为网页是「淡粉→淡紫」的渐变；App 照兜底值画渐变，网页实际整卡 **纯色 `#FFF5FA`**。
- **根因**: 两端解析到同一个令牌值时 `linear-gradient(a, a)` 退化成纯色，`#fdf1f5` / `#f2f0fd` 一次都没生效（同 L-320 的兜底陷阱，但这里两端**都**是兜底值，更容易判错）。
- **判据**: 先看两端的 `var()` **令牌名**是否相同（不看兜底）：同名 ⇒ 纯色；只有令牌不存在时才会用兜底。
- **做法**: ①读样式时先取令牌名，兜底值只在确认令牌缺失后才用；②改完用像素竖扫（卡片中列、避开文字与圆角）验证整卡同色；③深色同理 —— 两端都解析到同一个深色令牌（`.tool-card` 深色下是 `#2A1E2D`）。
- **证据**: `DashboardView.vue` L1613（`.tool-card` 两端都是 `--bg-tint-pink`）；`r214-w-home-full.png` 在 `x=100 / y1300–1560` 竖扫全为 `rgb(255,245,250)`；App 改后 `r214-06-tools.png` 的 `x=200` 段同为 `rgb(255,245,250)`。

## L-325 圆角卡片的顶/底边在像素扫描里会「提前」几像素，量卡高要避开圆角弧或改量「同类卡 pitch − gap」

- **Seen**: 1×（2026-12-22 第 214 轮，首页核心功能卡与产检 item）
- **状态**: 观察中
- **症状**: 核心卡量出 55.3dp、产检 item 量出 63.7dp，与网页 67.6 / 60.4 对不上；同一张卡换个 `x` 列，数值又变（56 / 66 / 60.7），一时以为行高没生效。
- **根因**: 扫描列若落在圆角弧内（距卡左右边 < 圆角半径），上下边界被弧削掉；半径 14dp = 42px 时最多差约 10px（≈3.3dp），半径 10dp 时差约 7px。
- **判据**: 同一卡用两个 `x` 列扫出的高度不一致，且较小的那个出现在更靠近卡边的列 ⇒ 圆角干扰，不是版式问题。
- **做法**: ①`x` 取「距卡左右边 > 圆角半径」且无文字的一列；②更稳的是量「同类卡顶到顶的 pitch」，`高 = pitch − gap`（gap 从真值取，量测脚本的 `gap` 字段），完全不受圆角影响；③把「扫描列 x / 圆角半径 / 修正量」写进注释，别在下一轮当成真差异再改一遍。
- **证据**: `r214-05-after-mid2.png`：条 1 顶 493、条 2 顶 699 ⇒ pitch 206px，gap 24px（8dp）⇒ 高 182px = **60.7dp**，与网页 60.4 一致；核心卡 `x=1240` 得 8.7+9.3+28.3 段、`x=90` 得 8.0+17+25 段，都不等于真实卡高（≈66dp）。

## L-326 行内自绘 tag 的盒高会顶起整行，先对齐 tag 再谈行高

- **Seen**: 1×（2026-12-22 第 214 轮，首页产检建议的「必检」）
- **状态**: 观察中
- **症状**: `.ci-name` 已经按 13sp / 20.8 行高设好，整条 `.checkup-item` 仍比网页高 3dp 多；单看文字行高怎么调都下不去。
- **根因**: 网页那枚 tag 是 Naive `n-tag size="tiny"`（盒高约 18px），App 自绘的是 `10sp + 4dp 竖直 padding`（**24dp**），行盒由最高的子元素决定 ⇒ 那一行被 tag 撑到 24dp。
- **判据**: 行内任一子元素实测盒高（`uiautomator` 的 `21.0×24.0dp` 这类）× > 文本行高 ⇒ 该行实际高 = 子元素盒高。
- **做法**: ①先量行内所有子元素盒高，取最大者与网页同比；②自绘 tag 显式给 `lineHeight` + 小竖直 padding，把盒高压到 ≤ 文本行高（本轮 10sp / 14sp 行高 / 上下 2dp ⇒ 14.7dp）；③改完复量整条 item，而不是只量 tag。
- **证据**: `r214-b2.xml`（改前）「必检」`21.0×24.0dp`、item 高 63.7dp；`r214-l.xml`（改后）「必检」`21.0×14.7dp`、item `y493–674` = 60.7dp（网页 60.4）。

## L-327 手机档 `button, a, .n-button{min-height:40px}` 会把「看着像文字」的 `<a>` 也顶成 40 高

- **Seen**: 1×（2026-12-22 第 215 轮，首页 `.tool-card-title`）
- **状态**: 观察中
- **症状**: `.tool-card-title` 在样式表里只是 `font-size:14px;font-weight:700`，看着就是一行字；整张工具卡却比网页矮 16dp，把卡内每一段行高都调过仍差 16。
- **根因**: 那个标题是 `<router-link>`（渲染成 `<a>`）；`styles/global.css` L412–413 的移动端媒体查询里有 `button, a, .n-button { min-height: 40px }` —— 行盒被抬到 40，而 Compose 的 `Text` 只有真实行高 22.4。
- **判据**: 真源里该文本节点是 `<a>` / `<button>` / `.n-button`（或子元素是它们）⇒ 手机档行盒至少 40；量 `uiautomator` 的文本 `bounds` 只给字形框，不要拿它当行盒，量整块卡高或 head 行高。
- **做法**: ①给那一行 `Modifier.fillMaxWidth().heightIn(min = 40.dp)` + `Arrangement.Center`（不是加 padding，`min-height` 是下限、内容高时仍会长）；②同一行里的图标盒改用网页真值（`AppIcon size=18` ⇒ 18dp，别留 20）；③卡 padding 补上网页那 1px border（12 → 13dp，Compose border 不占布局）。
- **证据**: `r215-03-tools-full.png` 卡高 171→687 = **172dp**（网页 170.9，改前 ≈144.7）；按钮 148×120px = **49.3×40dp**；`r215sel-tool.txt` 的 `toolHead.h = 40`。

## L-328 Compose `Text` 只给 `fontSize` 时 `lineHeight` 仍继承 `LocalTextStyle`（绝对值，不跟着字号缩）

- **Seen**: 1×（2026-12-22 第 215 轮，首页 `.hg-card`）
- **状态**: 观察中
- **症状**: `Text(value, fontSize = 16.sp)` + `Text(label, fontSize = 11.sp)` 同一列里，11sp 的标签也占着 24dp 行高，整卡 78dp 而网页 71.2，gap / padding 都对不上。
- **根因**: `fontSize` 覆盖了字号，但 `lineHeight` 是 `TextStyle` 里的**绝对值**（Material3 `bodyLarge` = 24sp），样式继承时随元素走、不随字号缩放 ⇒ 小字占大字行高。
- **判据**: 网页端该元素没写 `line-height` 时按全局 1.6 × fontSize（本项目 `variables.css` 的 `body`）；App 端若元素只写了 `fontSize`，实际行高 = 主题默认（通常 24 / 20），两者对不上就是这里。
- **做法**: ①凡是网页靠全局 1.6 撑行高的 Text，一律显式 `lineHeight = fontSize × 1.6`（11 → 17.6、16 → 25.6、20 → 32）；②量卡高时先按「pad + Σ行盒 + Σgap」推一遍，差几 dp 就是某个 Text 漏了 `lineHeight`；③别在 Column 上加 `spacedBy` 来找补，会把 gap 也改歪。
- **证据**: 改前卡高 234px = 78dp（`r215-09-grid.png`，x=200 列粉区 `y888–1121`）；补三处 `lineHeight` 后 214px = **71.3dp**（`r215-10-grid-fixed.png`，x=150/450 列 `y874–1087`），网页 `r215-w-grid.json` 的 `healthCard.h = 71.2`。

## L-329 `/api/v1/reminders` 的 `data` 是裸数组，不是 `{items: [...]}`

- **Seen**: 1×（2026-12-22 第 216 轮，提醒看板写路径回读）
- **状态**: 观察中
- **症状**: 写验证脚本按惯性写 `(js["data"] or {})["items"]`，直接 `AttributeError: 'list' object has no attribute 'get'`；同一套脚本里 `/dose-today`、`/photos` 又都是对象，看起来像接口不一致。
- **根因**: `routes/reminder.js` 的 `GET /reminders` 直接 `res.json({ code: 0, data: rows })`（数组），只有 `/reminders/upcoming` 才包一层 `{ items }`；两端口径沿用不同历史写法。
- **判据**: 取列表类接口前先 `isinstance(js.get("data"), list)` 判一次；拿不到就打印 `type(data)` 与 `list(data)[:5]`，别静默当空。
- **做法**: ①脚本统一写成 `data = js.get("data"); items = data if isinstance(data, list) else (data.get("items") if isinstance(data, dict) else None)`；②回读断言按 `id` 逐个比对，不依赖外层形状。
- **证据**: `r216q2.py` 改前抛 `AttributeError`；改后同一脚本输出「status 200 count 5」，与 `GET /reminders/5`（completed 标记）单条回读同源。

## L-330 Compose `SpanStyle` 没有 `lineHeight`，批量改 Text 行高时必须排除 AnnotatedString 分支

- **Seen**: 1×（2026-12-22 第 217 轮，`AlbumScreen.kt` 批量粘行高）
- **状态**: 观察中
- **症状**: 给全工程「有 fontSize 无 lineHeight」的 `Text` 批量注入 `lineHeight` 后，编译直接报 `None of the following candidates is applicable: constructor(color, fontSize, …): SpanStyle`，指向 `AlbumScreen.kt:1008`。
- **根因**: 那处写的是 `Text(buildAnnotatedString { withStyle(SpanStyle(fontSize = 13.sp)) { … } })` —— `Text` 自己的参数里**没有** `fontSize`，字号是在参数块**内部**的 `SpanStyle` 上；`SpanStyle` 是字符级样式，API 里不存在 `lineHeight`（行高只能在 `ParagraphStyle` 或 `Text` 的 `style` 上给）。
- **判据**: 参数块里出现 `buildAnnotatedString` / `AnnotatedString(` / `SpanStyle(` ⇒ 这个 `fontSize` 不属于 `Text` 本身，跳过。
- **做法**: ①批量脚本在块内查 `SpanStyle(` / `buildAnnotatedString` 就跳过；②确实要控行高时，给外层 `Text` 传 `style = TextStyle(lineHeight = …)`，而不是塞进 `SpanStyle`；③编译报「SpanStyle constructor」这类错，先找 `withStyle(` 附近。
- **证据**: 首遍编译 `compileDebugKotlin FAILED`（唯一一处，其他 227 处通过）；删掉该 `lineHeight` 后 `BUILD SUCCESSFUL in 35s`。

## L-331 批量改行的安全边界：图标位（emoji / 箭头 / ✕）不能跟着文本一起补行高

- **Seen**: 1×（2026-12-22 第 217 轮，全工程 307 处扫描）
- **状态**: 观察中
- **症状**: 机械地给所有「有 fontSize 无 lineHeight」的 `Text` 补 1.6 倍后，部分卡片里的图标块变高、把整卡顶高（emoji 64sp 的 `📋`、28sp 的 `💾`、单字符 `‹ › ✕ ▶` 都在扫描结果里）。
- **根因**: 这些 `Text` 的「字号」其实是画图标的尺寸，行盒由容器（固定高 or `Icon` 位）决定；它们和正文一样吃 `lineHeight` 就会多出一圈空白。
- **判据**: 首参是 1–3 个字符且含 emoji / 箭头 / 勾叉（`‹ › ✕ ✓ ▶ ▸ ▾ ✕`），或是 `emoji` / `iconOf()` / `moodEmojiOf()` 这类变量 ⇒ 图标位，跳过。
- **做法**: ①扫描脚本内置跳过规则（第 217 轮跳过 79 / 307）；②剩下的真实文本按 `fontSize × 1.6` 注入（本项目全局 `line-height: 1.6`，L-328）；③改完**必须实抽至少 8–12 屏**，因为批量改行高的风险集中在「原本靠默认 24 撑住的卡片」。
- **证据**: `r217scan.py` 307 处 → `r217lh.py` 注入 228 / 跳过 79；430 宽 12 屏实拍（`r217-01-home.png` … `r217-14`）无溢出无裁字。

## L-332 圆角也只能量：`var(--radius-lg)` 桌面 16、手机档 14，注释里的"没有覆盖"是错推断

- **Seen**: 1×（2026-12-22 第 218 轮，`AlbumScreen.kt` 相册时间线卡）
- **状态**: 观察中
- **症状**: 相册 `.timeline-card` 画成 `RoundedCornerShape(16.dp)`，430 宽实拍/量测都是 14px；代码上方注释还专门论证过「手机档没有覆盖圆角，所以真值是 16 而不是 fallback 的 12」。
- **根因**: `--radius-lg` 定义在 `frontend/src/styles/variables.css:126` = 16px，但 `global.css` 的 `@media (max-width:768px)` 里又写了 `--radius-lg: 14px`（同一段还把 `--radius-xl` 改成 18px）。只读 `variables.css` 就会得出 16 的结论；注释把这个错误推断固化下来了，后来越改越信。
- **判据**: 任何 `var(--radius-*)` 都要在两个文件里 grep：`variables.css`（桌面/深色）+ `global.css`（≤768 手机档）。写完注释要标"量过"，别写"推的"。
- **做法**: 手机档真值 = `global.css` 覆盖值。卡片类 `--radius-lg` → 14dp，弹窗 `--radius-xl` → 18dp；真源**写死** 16px 的（`.cat-tab` / `.card-action-btn` / `.random-area` / `.diary-empty`）保持 16dp，别一起改。
- **证据**: `r214meas.mjs` 量 `.timeline-card` → `"br":"14px"`（430×956，`r218-w-album.png`）；改后 430 实拍 `r218-04-album-430.png` 与网页 `r218-w-album.png` 圆角一致。

L-333 `.verify` 的 `var(--tok,#hex)` 台账必须按「选择器是否写令牌」判，不能按「hex 是否等于某个兜底」判。
  同一 hex 在不同选择器可以是合法字面量（`#EF4444` 在 `record-types.ts`、`#F59E0B` 在 `.ci-status.soon`、`#C44680` 是 `--primary-color` 本身），
  也可能是抄错的兜底。按 hex 批量替换会误伤 66 处以上。判据：`r219web.py <token>` 看网页使用点所属选择器。
L-334 网页 `var(--tok,#hex)` 的兜底**只要令牌在 `:root` 有定义就永不生效**，渲染值恒为令牌真值。
  反例：`QuickLogDialog.vue` 的 `var(--bg-tint-amber,#fff7e6)` —— `--bg-tint-amber` 在 `variables.css` 里没定义，兜底才真生效，App 抄 `FFF7E6` 是对的。
  所以判「该用兜底还是令牌」前必须先 grep `variables.css` 确认该令牌是否存在。
L-335 tint 家族在网页里常写成 `linear-gradient(..., var(--bg-tint-a), var(--bg-tint-a))` 两端同令牌 ⇒ **实际是纯色**。
  饮食 `.bg-safe/.bg-caution/.bg-limit` 三档就是这样，App 原来做成两色渐变属于臆造；只有 `.bg-unsafe` 的次色是字面量 `#FFCCC7`。

L-336 网页 `var(--stage-*-color)` 有真值（`--stage-mid-color:#4fb6e8`、`--stage-late-color:#ec5d8a`、`--stage-early-color:#f29e51`），
  所以 App 里 `#4FC3F7`/`#F06292`/`#E65100` 只能出现在「网页写死字面量」的位置（`MonthCalendar.vue` 阶段底色与渐变字色、
  `FoodSafetyCard .detail-tips` 3px 色条）；凡对应选择器写 `var(--stage-*-color)` 的（相册 `.axis-dot.dot-video`、日号 color）必须用真值。
L-337 设置页备份卡 / 推送日志卡的底是 `--bg-color-2`（`#f6f1ee`，暖米色），不是冷灰 `#f8fafc`；卡题 / 日志类型走 `--text-color`，
  日志内容走 `--text-secondary`。渠道标签 `n-tag :bordered=false` 内联 `background:var(--bg-elev);color:var(--text-secondary)` ⇒ 底 `#fffafd` 且无描边。
L-338 430 宽下设置页「数据备份与恢复」卡位于「孕期切换」**下方**（不是页面最底）。从「数据对账→内置组网→连接」往上滚 1–2 屏才拍到，向下滚会直接跳过；
  第 219 轮「该卡未渲染」的结论因此是错的。找卡先看 `uiautomator` 里有没有「备份/恢复/导出」文本，有就说明只是滚动位置不对。

L-339 手机档 `button, a, .n-button { min-height: 40px }`（`global.css:412`）对**裸 `<a>` 不生效** —— inline 元素的 min-height 无效；
  只有当父容器是 flex / grid（`<a>` 被块级化）时才真生效。设置页「关于」的反馈区正是 `display:flex; flex-direction:column`，
  所以网页三条链接实际各 40px 高，而 App 只按 22.4 行盒做出来是 30.7。判这类行高先看父容器 display。
L-340 「关于」区在网页端只有四项（应用 / 理念 / 反馈 / 赞赏）。App 早期加的「客户端版本 / 同步协议」与底部自述句属结构差异，
  要做到 1:1 就该删；版本号这类信息本来也不该只在设置页露出。
  赞赏码两张 PNG 虽然被 `.gitignore` 排除，但构建产物 `app/ui/images/` 里是有的，直接复制进 `res/drawable-nodpi/` 即可；
  PNG 自带白底，深色主题下二维码仍可扫（容器底走 `--bg-card` 折成深色，但图本身盖住了）。

L-341 `ExerciseGuide` 的折叠面板是**单开手风琴**（`openIdx` 单值，默认展开当前孕周段），对应的网页 `n-collapse` 也是手风琴。
  所以「把 10 段全展开拍一张」这个验证目标本身不成立：点第二段会把第一段关掉，硬拍只会得到「只有一段展开 + 其余被顶出屏幕」。
  验这类面板拍三态就够：默认态 / 目标段展开态 / 滚到底的其余标题折叠态。
L-342 首页入口卡会随滚动「跳屏」丢失：`uiautomator dump` 只拍当前 viewport，大跨度 swipe（如 1500px）×3 之后
  目标卡可能整段被跳过（本轮「孕期运动指南」卡就是被跳过的）。找不到时不要继续同向滚，反向做一次**小幅** swipe（≈700px）再 dump，
  命中率远高于反复大跨步。
L-343 重启 App 后立刻 `run-as cat` 拿库，会读到**旧的** `meta.since`（第 222 轮首读仍是 02:54:26）—— 启动 pull 是异步的，几秒后才落库。
  判 pull 是否真跑过，看 `meta.server_time` 与 `meta.since` 是否相等 + `last_sync` 是否前进，别只看 `since` 有没有变。

L-344 判「这一排控件比网页挤」先量**间距**，不要先怀疑控件宽度。网页 `.sub-item-header{gap:8px}` 是统一 8px，
  App 却按「越靠右越紧」写成 6/4/4/2/4/2 —— 每个间距都只差 2–6dp，单看不出来，六个叠起来整排就贴在文字后面。
  抄 flex 布局时 `gap` 要当**一个值**抄，不能按视觉重要性自己递减。
L-345 跨轮截图里反复出现、名字像脚本产物的数据（如「r109dose」）要当**测试残留**清掉，别当成真实数据留着。
  流程：业务 GET 列出 → 认出 id → 业务 DELETE → 重启 App 走 pull → 看本地 `sync_row` 对应表行数是否跟着减少。
  这一步同时是一条免费的「服务端删除 → 客户端合并」回归证据（第 223 轮就是这么顺手验的，`sync_row 283→282`、`outbox/conflict` 均为 0）。

L-346 判「两端某个视觉口径已对齐」要三层证据：①网页选择器/令牌行号 ②网页 **computed** 值（r219meas 之类）
  ③App 截图里**像素取样**。只有前两层时事实只到「按真值改了」，不能写「已验证」——第 220 轮改视频轴点色
  时库里没视频，只能按 CSS 写；第 224 轮补了真视频才拿到 #4FB6E8 的像素证据。
L-347 网页 `<video src=原文件#t=0.5>` 能立刻显首帧，是浏览器在流式解码，**不能据此认定 App 也该有封面**。
  判「App 少封面」先看两件事：`thumbnail_path == file_path`（服务端抽帧 fail-closed）与本机有没有 ffmpeg；
  再确认 App 是否已实现「播放一次后本地抽帧」（第 42 轮 `VideoPosters`）。
L-348 见到「网页一块纯色、App 破图」，先量图片本身的像素尺寸（读 PNG IHDR / JPEG SOF），再怀疑鉴权与缓存。
  1×1 或极小的 fixture 图在网页靠 object-fit 拉伸看不出异样，App 的解码/最小尺寸判断却可能直接走失败分支。

L-349 弹窗里除「值」以外还有语义的字段（日期、类型、时段）要连**表单状态**一起重建，只换标题上的日期等于假对齐。
  判据：切到历史日期后，输入框里必须是**那天已有的值**（第 225 轮体重弹窗切到 12-18 后预填 66 + 那天备注 + 页脚「清空这一项」），
  不是沿用原来那天的空值。做法：外壳持日期 + `key(date, row)` 重建（`repo.daily` 同步读库，当帧可用）。
L-350 「网页一块纯色、App 破图」在量完像素尺寸（L-348）后，还要**校验 PNG 分块 CRC 与 zlib 头尾**：
  70 字节的 1×1 fixture 很可能是手搓的伪 PNG（IDAT CRC 错、末尾 Adler32 错），Chrome 宽容照画、Android 严格返 null。
  判据：`zlib.decompress` 报 incorrect data check 而裸 deflate 能解出像素 ⇒ 文件坏，别再怀疑解码器与鉴权。
L-351 读到 `sync_row` 计数比基线多 1 时先复读：拉取/应用中的**瞬时快照**会多算一行（第 225 轮先读到 283，复读 282）。
  判据：同一轮里对同一份 `run-as cat` 出来的库文件连读两次、并看分组表有没有多出的行；只多总数不多行 = 快照噪声。

L-352 在全屏 `Dialog` 里再开第二个窗口（`DatePickerDialog` / `AlertDialog`）时，别指望窗口层级稳定：第 226 轮同一路径 3 次里有 1 次日期盘被压到底下。
  判据：截图上只见日期盘标题被弹窗挡住、确定按钮点不到；且一次返回键把两层一起关掉。
  做法：把子弹层改成**同窗口渲染**（`Box` 遮罩 + `Surface` + 内容，放在卡片之后当兄弟），返回键在 `Dialog.onDismissRequest` 里分流 —— 同窗口里 `BackHandler` 抢不过 Dialog 自己的返回回调。
L-353 「清空/删除某一项」这类写操作必须**先记原值再复原**，且复原时注意服务端绑定口径：`POST /api/v1/daily-records` 传**对象型** JSON 列（如 `stool_record`）会静默返回 `{code:1001,data:null}`（无 message），必须传 JSON **字符串**。
  判据：日志已经打「updating N fields / updated successfully」但回读仍是 null ⇒ 不是并发问题，是参数类型。
L-354 完成度审计用「网页弹窗标题表 ↔ App 枚举」对表最快，但**正则匹配常量名会漏项**：`FETAL_HEART_RATE` 只因名字里没有「胎心」二字被判缺（第 226 轮）。对完表要点开枚举逐条看。

## L-359 想收软键盘又不想关弹窗，按返回键，不要按 ESC

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 在应用里输完文字想收键盘，按了 ESC 后应用直接切到系统「语言和输入法」设置页，看起来像崩了
- **根因**: AOSP 把 `KEYCODE_ESCAPE`（`keyevent 111`）交给系统处理，`input keyevent 4`（返回）才会先被 IME 消费掉一层
- **判据**: 截图落到系统设置列表、`dumpsys activity` 前台变成 `com.android.settings` ⇒ 不是 App 问题
- **证据**: 2026-12-22 第 227 轮，编辑相册视频描述时误按 111（截图 `r227-04-edited.png`）；改按 4 后弹窗保留、键盘收起（`r227d.xml`）

## L-360 App 少一个网页有的按钮，先查网页是不是也有 `v-if`

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 相册视频卡上没有「设为封面」，看着像 App 少了一个写入口
- **根因**: 网页 `AlbumView.vue:213-216` 就是 `v-if="item.media_type !== 'video'"`，注释写明「封面只有照片能当（视频没有静帧可用）」
- **判据**: 对比时先看源码里的条件渲染（`v-if` / `v-show` / `:disabled`），再判缺口
- **证据**: 2026-12-22 第 227 轮，实拍视频卡只有「编辑/删除」（`r227-01-album-video.png`）

## L-361 按猜的列名回读服务端数字会得到一片 `None`，别据此判「写坏了」

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 异步保存后回读 `blood_sugar_fasting` 等字段全空，差点把「App 保存」定成数据丢失
- **根因**: 真实列名是 `blood_glucose_fasting / blood_glucose_1h / blood_glucose_2h`，按猜的键去取值只会得到 `None`
- **判据**: 打印整行所有非空字段（含 `updated_at`）；值都在 ⇒ 是键名错，不是数据错
- **证据**: 2026-12-22 第 227 轮胰现保存，`r227q4.py` 全字段列出 4.8/6.7/6.1（无损）

## L-362 窄档几何按「像素跨宽 ÷ dsf」算 dp，不要按屏幕宽比例推

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 375 档下日期盘卡片看着占满，不知道是否超出 `widthIn(max=360dp)`
- **根因**: 屏幕宽尺仅代表像素，不同 AVD / `wm size` 下 dp 与像素的对应需要 dsf 参与
- **判据**: 量白底跨宽（像素）后除 dsf 得 dp，与布局上限对比；两个档位（如 430 / 375）各量一次
- **证据**: 2026-12-22 第 227 轮，375 档 1125px/@3x 量到 1052px = 350.7dp（`r227-18-375-overlay.png`）

## L-363 气泡的锚点用 boundsInWindow 相减，不要拿 boundsInRoot 直接摆

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 气泡整体偏调用方容器的 padding（记录弹窗 12dp、快捷弹窗 16dp + 状态栏），越贴底越明显
- **根因**: `boundsInRoot` 的原点是「当前 composition 的根」；字段与气泡各自所在的 Box 带 padding 时两边基准不一致
- **判据**: 字段 `onGloballyPositioned { boundsInWindow() }` + 气泡自身 `boundsInWindow()` 相减；气泡覆盖全窗（`fillMaxSize`）时结果与嵌套层数无关
- **证据**: 2026-12-22 第 228 轮 `r228-03-bubble.png`（1290 档左缘对齐）、`r228-16-375-bubble.png`（1125 档 288dp 不溢出）

## L-364 日期面板「放不下就翻到上方」是网页行为，不是缺陷

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 加页脚后面板 324dp，430 档日期框下方只剩约 301dp，面板翻上去盖住弹窗标题，看着像摆错
- **根因**: 网页 naive `n-popover` 同样向上翻（实拍面板越过弹窗顶边）
- **判据**: 面板完整可见 + 日号/「此刻」可点 ⇒ 正确；压扁或改居中反而偏离真源
- **证据**: 2026-12-22 第 228 轮 `r228-web.png`（网页向上翻）vs `r228-13-bubble2.png`（App 同场景）

## L-365 naive 日号是 24×24 / br 8 的圆角方块，不是圆

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 首版按「选中日是主色圆点」做（`CircleShape`），与网页并排明显更圆
- **根因**: `.n-date-panel-date` 的 `border-radius: 8px`、尺寸 24×24，视觉是圆角方块
- **判据**: 元素 24×24 且 `br 8px` ⇒ `RoundedCornerShape(8.dp)`；今天的描边同形
- **证据**: 2026-12-22 第 228 轮 CDP 量测 `daytd = {w:24,h:24,br:"8px"}`；`r228-13-bubble2.png`

## L-366 往长函数里追加卡片，位置由「代码物理位置」决定，注释不会搬动它

- **Seen**: 2×
- **状态**: OPEN
- **症状**: 三张新统计卡写在 `buildMetrics` 末尾，注释却写着「插在 HCG 与尿酸之间」；实拍逐屏滚动找不到卡，误判为「数据没进来 / 渲染失败」
- **根因**: Kotlin 顺序即 `out +=` 的追加顺序；块注释只是注释，函数尾部追加就是最后一张
- **判据**: 改完先打 `metrics.map { it.key }`（或看「数据列表」顺序）核对与网页 `buildMetrics` 同序，再截图；只看「卡片存在」会漏掉顺序错
- **证据**: 2026-12-22 第 229 轮 `Log.d PJ229` 输出 `[weight, bp, glucose, hcg, uric_acid, …, contraction, progesterone]` → 挪到 HCG 之后变成 `[…, hcg, progesterone, uric_acid, …]`；`r229-19-stats-progesterone.png`

## L-367 「库里有值但界面没这张卡」先用日志打实际输入，不要靠滚动找

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 本地 `sync_row` 里 12-18 明明有 `progesterone 41.2`，统计页却看不到「孕酮变化」，怀疑字段映射或可见性门写错
- **根因**: 都不是 —— 数据在 `chart` 里（`prog=2`）、映射在、可见性为真，只是卡片被追加到了最后，滚动范围没覆盖到
- **判据**: `Log.d` 同时打印 `chart.size`、命中行数、`metrics` 的 key 列表；三者都对 ⇒ 问题在顺序 / 布局，不在数据层；截图前先确认日志
- **证据**: 2026-12-22 第 229 轮 `PJ229 chart=17 prog=2 … metrics=[…, progesterone]` 与改序后的实拍

## L-368 `remember(数据JSON)` 不跟「定义类状态」的变化，删定义后界面会残留旧卡

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 删掉自定义记录项 WaterCup 后，管理弹窗已只剩 3 项，但记录页预览卡还显示「300 ml WaterCup」、列表里也还留着这一行
- **根因**: `RecordPreviewRow` 用 `remember(data?.toString()) { previewItems(data) }` 做缓存 key；删定义时「当天那条 `daily_record` 的 JSON」没变，key 不变 ⇒ 直接复用上次算出的列表，尽管该类型已不存在
- **判据**: 凡是「列表由 A（数据行）+ B（定义/可见性/开关）共同决定」的地方，`remember` 必须把 B 也进 key（或用 `CustomRecords.rev` 这类自增计数），只用 A 会残留
- **证据**: 2026-12-22 第 232 轮 `r234-07-afterdelete.png`（修前残留）vs `r234-08-previewfixed.png`（加 `rev` 后只剩宫高/腹围/胎位/胎教故事）

## L-369 `rememberCoroutineScope()` 是主线程调度器，往里直接发 HTTP 必炸 NetworkOnMainThread

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 自定义记录项点「保存」弹 toast「网络请求失败」，`ApiClient.callRaw` 的 catch 把它吞成了这句通用文案，看不出真因
- **根因**: Compose 的 `rememberCoroutineScope()` 用 `AndroidUiDispatcher`（主线程）；`scope.launch { CustomRecords.create(...) }` 里的 `HttpURLConnection` 就直接在主线程跑 ⇒ `NetworkOnMainThreadException`
- **判据**: 任何 UI 事件 → `scope.launch` → `ApiClient` 的路径都必须 `withContext(Dispatchers.IO)` 包住网络调用；catch 里不要只留 `e.message ?: "网络请求失败"`，至少 `Log.i(tag, "请求异常：“ + e.javaClass.name + message)`
- **证据**: 2026-12-22 第 231 轮 logcat `请求异常 POST android.os.NetworkOnMainThreadException: null`；改成 `withContext(Dispatchers.IO)` 后同一路径 200

## L-370 把「定义集」并进可见性计数时，隐藏清单里已删定义的残留 id 会虚增分母

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 删掉自定义记录项后，管理弹窗显示「44 / 45」但实际只有 44 项（多出来的那个是被删类型的 `cr_*` 残留在 `pj-hidden-record-types` 里），footer 与列表对不上
- **根因**: 隐藏清单是「id 字符串数组」且从不去重、不校验存在性；`hiddenRecordTypeCount` 直接数数组长度，`total` 又靠「内置 + 定义数」手工加，两边口径各自漂移
- **判据**: 分母必须是 computed（内置常量 + 本次登记到的 id），分子只数「当下真实存在且被关掉」的项；登记入口（`registerCustomRecordTypeIds`）要顺手把已删定义的 id 从隐藏清单里剪掉，并在读时对 `cr_*` 形状做正则校验
- **证据**: 2026-12-22 第 233 轮 `r233-05-hidecustom.png`（`44 / 45 项` + `pj-hidden-record-types = cr_89228915b46f`）与 `r233-03-manage.png` 的自定义三行

## L-371 写「整列 JSON」的字段前，读不到旧值就必须中止，不能凭空造一个只有本项的 JSON

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 离线（或服务端 500）时给自定义记录项写值，本地没有当天行 ⇒ 旧的 `custom_records` 读不到，直接把「只含本项」的对象写上去，联网同步后会把当天别的自定义项整列覆盖掉
- **根因**: 服务端三处写入口都是「整列替换」语义（`custom_records` 是一个 TEXT，不是子表），所以写单 key 的正确姿势是「读旧列 → 合并 → 写回」；而"读不到"与"当天没有记录"在类型上必须分开（网页用 `| null` vs `{}` 区分）
- **判据**: reader 三态：`code=0` → 正常对象；`1001 + 不存在` → 空对象（可写）；其它/网络失败 → `null`（禁止写）。`save` / `clear` 遇 `null` 只提示不动库，文案照网页 warning 逐字来
- **证据**: 2026-12-22 第 233 轮飞行模式 + 选无数据日 `2026-12-05` 保存 → 红字「读取当天已有记录失败，请稍后重试（避免覆盖当天其它自定义记录）」，取消后 `outbox 0 / conflict 0`、该日无行（`r233-23-readfail.png`）

## L-372 服务端归一化 JSON 时，`typeof === 'number'` 不代表"有限数"：`JSON.parse` 能把 `Infinity` 塞进字符串以外的位置

- **Seen**: 1×
- **状态**: OPEN
- **症状**: `sanitizeCustomRecords` 首版只判 `typeof v === 'number'`，脏数据里的 `1e999` 解析成 `Infinity` 后直接落库，回读 JSON 变成 `null`，前端显示异常值
- **根因**: JS 的 `Infinity` 在 `JSON.stringify` 时被序列化成 `null`；判断"能安全落库的数字"必须 `Number.isFinite(v)`，不能只看 typeof
- **判据**: 归一层对每个 value 走白名单：`Number.isFinite` 的 number / trim 后 1..500 字的 string，其余（含空串、null、布尔、对象、数组）一律丢；键先过 `/^[A-Za-z0-9_]{1,40}$/`；归完为空就写 `NULL` 而不是 `{}`
- **证据**: 2026-12-22 第 233 轮 `.verify/<round>b.py` 六档（A 脏对象 → `{"cr_a1":300,"cr_b2":"hello"}`；A2 合法原样；B 数组 / C 空对象 / D 坏 JSON / E Infinity 字符串 → 全 `NULL`），同行 `weight/note` 不受影响

## L-373 断点续传把「已 ready」的会话当成不可用，会退化成整份重传

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 4.9MB 图在「传完并校验过、进程被杀」之后再传，服务端日志里又出现第一次的 PUT 序列（offset 0 起），等于白传一遍；相册单口上限 100MB 时更离谱
- **根因**: 续传判据只写了 `state === 'open'`。服务端 `/complete` 之后把会话置 `ready`（`services/chunked-upload.js:310`），客户端把 `ready` 落进 else 分支 → `uploadId = null` → 新 init + 从 0 重传；而 `/complete` 对 ready 会话是幂等的、业务口只认 ready，本来可以直接收尾
- **判据**: 「还能不能用」要按**服务端状态机的全部分支**写，不能只写一个 happy 值；`ready` 的正确处理是 `offset = total`（跳过 PUT 循环）+ 幂等 complete + 业务收尾。可观测验证点：服务端日志里**没有 PUT** 就是没重传
- **证据**: 2026-12-22 第 234 轮：预置 `13850a50-…` ready 会话 → App 上传同一文件 → logcat「续传：会话已 ready，跳过重传直接收尾」；app.jsonl 仅 `GET /uploads/:id` / `POST complete` / `POST /photos`，落盘 sha256 与源文件一致

## L-374 用 `finally` 无条件清「续传凭据」，会把最需要续传的那次失败也一起清掉

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 上传收尾那一步超时/断网时，界面报错，但会话其实还停在 ready；再点重试却又是从 0 整份传
- **根因**: 清理写在 `finally`，判据是「代码走到这就算服务端消费了」。实际上「服务端已应答」和「请求根本没到」是两件事：前者会话必被消费或不可用，后者会话还在
- **判据**: 只在**收到 HTTP 应答**时清凭据 —— `code == 0`（成功）或 `ApiException.httpCode > 0`（服务端答了）；`httpCode == 0`（IO 错误被归一成 0，没应答）必须保留，并打一行日志说明保留
- **证据**: 2026-12-22 第 234 轮 `ApiClient.chunkedUpload` 收尾段改造（`finally` → `catch` 分支判 `httpCode`），成功路径实测 prefs `upload_resume_*` 已被清掉；「没应答保留」分支需瞬时断网，未实跑（README 记 Not run）

## L-375 真机复原别用 `pm clear`：它会把 Keystore 别名连同密封凭据一起删掉

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 真机测完用 `pm clear` 清数据、再把备份的 `shared_prefs/pj_prefs.xml`（含 `device_token / device_sign_key` 的 `k1:` 原文）写回去，App 启动直接停在配对页，prefs 里 token 也没了
- **根因**: 凭据是 `k1:<iv>:<cipher>` 形态，密文用 Android Keystore 里的别名封装；`pm clear` 一并删除该 app 的 keystore 条目，写回原文也解不开密封，App 走 `/auth/verify` 判「未配对」并把 token 清掉
- **判据**: 真机上「复原现场」只能改**非密封**项（`base_url / lan_base / last_good_base` 等）；要换回去就 `force-stop → 写 prefs → 启动`，**不要 pm clear**。确需清库时须提前告知用户「会掉配对，需要 NAS 网页重新生成配对码」
- **证据**: 2026-12-22 第 235 轮真机（Mi 11 / Android 14）：`pm clear` + 回写 1284B prefs 后启动停在「配对这台手机」页，`run-as cat shared_prefs/pj_prefs.xml` 里 `device_token` 已消失，DB `meta` 只剩 `clock_dev_zone_ms / mig_drop_dose_delete_v1`

## L-376 `adb shell input text "a b"` 的空格会被当参数分隔符，只输入第一个词

- **Seen**: 1×
- **状态**: OPEN
- **症状**: `input text "r236 album upload"` 之后，Compose 的描述输入框里只有 `r236`，后面两个词凭空消失
- **根因**: `adb shell` 把整串再拆一次 argv，`input text` 只取第一个参数
- **判据**: 需要空格时用 `%s` 占位（`input text "a%sb"` → `a b`）；要输入中文则别指望 adb，改用英文/数字占位或直接改库
- **证据**: 2026-12-22 第 236 轮真机相册编辑：dump 到 `EditText … 'r236'`，服务端回读 `note='r236'`

## L-377 清空 Compose 输入框：`CTRL+A + DEL` 才靠得住，连发 `keyevent 67` 会被吞

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 配对页地址栏（预填 `http://100.64.9.91:7801`）先 `keyevent 123`（MOVE_END）再连发 30 次 `keyevent 67`，文本一个字没少；随后 `input text` 把新地址插到**开头**，变成两个地址拼在一起
- **根因**: 连发的 DEL 在输入法/焦点就绪前发出，全部被丢弃；光标停在开头时 DEL 本来就删不动
- **判据**: 清空一律 `input keycombination 113 29`（CTRL_LEFT + A）再 `keyevent 67`；做完必须 dump 确认字段为空再输新值
- **证据**: 2026-12-22 第 236 轮真机配对：`keycombination` 后 dump `EditText … ''`，再输 `http://192.168.1.190:7801` 一次成功

## L-378 手机「WiFi 已连但无外网校验」时，App 的局域网请求会从蜂窝出口发出去

- **Seen**: 1×
- **状态**: OPEN
- **症状**: `ping 192.168.1.190`（12ms 通）却连不上 `192.168.1.190:7801`；logcat `SocketTimeoutException: failed to connect to /192.168.1.190 (port 7801) from /10.111.22.33`
- **根因**: 该 WiFi 没过 Android 的联网校验，系统把**蜂窝**当默认网络，socket 绑在 `rmnet_data2`
- **判据**: 判「手机能不能到 NAS」不能只 ping；先看 App 日志里的 `from /x.x.x.x` 源地址是不是 LAN 网段。`svc data disable` 逼系统回 WiFi 后即恢复；测完记得开回来
- **证据**: 2026-12-22 第 236 轮：`ip -4 addr` 同时有 `wlan0 192.168.1.107` 与 `rmnet_data2 10.111.22.33`；关蜂窝后 `round done: pushed=0 pulled=0 err=null`，随后补推/冲突都正常

## L-379 设置页冲突卡在推送三卡之后：大滑动会把它整段跳过

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 一路 `input swipe 720 2600 720 900` 到底，dump 里从「同步」卡直接跳到「理念/反馈」卡，`待处理冲突（1）` 怎么都看不见，误判成「冲突卡没渲染」
- **根因**: `LazyColumn` 的大 item（推送三卡合成一块）一次 1600px 会连冲突卡一起滚出视口，dump 只在停下的那一帧取文本
- **判据**: 找长页里的某一卡，改成 500–700px 小步滑 + 每步 dump；判「卡是否存在」以数据库（`conflict` 表计数）为准，别只看截图
- **证据**: 2026-12-22 第 236 轮：`conflict 1` 在库，小步滑到第 4 步才 dump 出「待处理冲突（1）· 每日记录 · 体重 57 / 56.2」

## L-380 同一份文件并发上传 → 服务端落了两行相册记录（内容 sha 去重只省盘不省行）

- **Seen**: 1×
- **状态**: RESOLVED（App 端已修，第 237 轮重编重装真机复验）
- **症状**: 相册里同一张 22 MB 图出现两份条目；服务端 `pregnancy_photo` 两行（`c1a21ba2…` 与 `3cd6a6e0…`）指向同一个磁盘文件 `1fa447b5….png`
- **根因**: 「后台队列补推」与用户手点「立即上传」两条线程同传同一文件。A 线 `POST /uploads/:id/complete 200` → `POST /photos`（带 `X-PJ-Staged-Upload`，服务端 consume 掉会话）；B 线仍在 PUT 循环 → `409` → 按 `data.offset` 对齐到 total → 循环结束再 `complete` ⇒ `404`（会话已被消费）→ 命中「分块不可用（403/404）退回整文件 multipart」→ 又 `POST /photos` 一次。服务端按字节 sha 去重只复用磁盘文件，不合并落库行
- **判据**: 上传成功后 `GET /api/v1/photos` 的条数；服务端日志里同一 sha 出现两条 `POST /photos - file=… size=…`（本例 22:00:00.790 与 22:00:02.845）；`.upload-sessions` 里 `state=open` 的 part 长度即断点
- **证据**: 2026-12-22 第 237 轮：`.verify\nas-data\logs\app.jsonl` reqId 1065（complete 200）/1066（PUT 409）/1068（complete 404）/1067+1069（两次 POST /photos）。修法：`net/ApiClient.kt` 新增 `dedupeUpload(fileSha)`（按 sha 串行 + 90 s 结果缓存，bytes/流式两入口共用），修后复传同一张只多 1 行（`aa731d6e…`，验完已删）

## L-381 真机点击「被吞」大半是屏幕方向变了（先截图再算坐标）

- **Seen**: 1×
- **状态**: OPEN（已写进流程：每步前先 `screencap` 看方向）
- **症状**: 按竖屏坐标（1440×3200，tabbar 在 y≈3000）连点多次全无反应，`uiautomator dump` 内容一直停在首页，容易被误判成「第一下 tap 被 system_server 吞掉」
- **根因**: 重装 / 断网重连后系统方向回到横屏，`screencap` 出 3200×1440，竖屏坐标全部落在 tabbar 之外
- **判据**: 截图宽 > 高即横屏；`settings get system user_rotation` / `accelerometer_rotation`
- **证据**: 2026-12-22 第 237 轮：`r237q4.png` 为 3200×1440（横屏），锁回竖屏后同一批坐标立刻生效；收尾已把 `accelerometer_rotation` 还原 1

## L-382 按日期取每日记录没有 `by-date` 路由；`adb pull` 要绝对路径

- **Seen**: 1×
- **状态**: OPEN
- **症状**: `GET /api/v1/daily-records/by-date?…` 回 404；`adb pull /sdcard/x.xml .verify\x.xml`（相对路径）失败
- **根因**: 服务端只有 `GET /daily-records?pregnancy_id=…&date=…`（列表）与 `GET /daily-records/:id`；`adb pull` 的本地目标是相对 cwd 解析，Windows 下常落到非预期目录
- **判据**: 路由表与 `routes/daily-record.js`；库表名是 `daily_record`（不是 `pregnancy_daily_record`）
- **证据**: 2026-12-22 第 237 轮 `r237get.py`（404）、`r237tables.py`（表名）、`r237db.py`（直读 `daily_record` 12-22 行）

## L-383 真机方向会被系统反复重置：坐标必须按当次 `screencap` 实际宽高换算
- **Seen**: 1×
- **状态**: OPEN（已写进流程：每次动作前先 `screencap`）
- **症状**: 先用 `settings put system accelerometer_rotation 0` + `user_rotation 0` 锁了竖屏、`dumpsys` 也回 `ROTATION_0`，隔几步再点同一批坐标就全不生效；`uiautomator dump` 里的 x 最大到 3102 说明窗口已是 3200×1440
- **根因**: 应用/系统会自行改回 `accelerometer_rotation=1`（传感器跟随），同一个 session 里方向在竖/横之间来回切；固定坐标脚本必然失准。另一路干扰是误触弹出 MIUI「互联网连接」快速面板（`MiuiSettingsPanelActivity`），面板会吃掉后续点击
- **判据**: `screencap` 出图宽 > 高 = 横屏；`dumpsys window | grep -m1 mCurrentRotation`；`dumpsys window | grep -m1 mCurrentFocus` 若为 `com.android.settings/…MiuiSettingsPanelActivity` 说明被面板顶掉
- **证据**: 2026-12-22 第 238 轮：`r238-cur.png` 为 3200×1440（横屏），改用横屏 tabbar 坐标（清单 ≈ 2617,1266）一次点中；同一轮内 `mCurrentRotation` 记录到 ROTATION_0 与 ROTATION_90 两种值

## L-384 `uiautomator dump` 的 bounds 会与 `screencap` 实际位置错位约 100px（键盘在屏尤甚）

- **Seen**: 1×
- **状态**: OPEN（已写进流程：点按前先收键盘并 `screencap` 换算坐标）
- **症状**: dump 报删除按钮 `.clickable` 在 `[1152,2366][1296,2510]`，按其中心 (1224,2438) 连点 3 次都没反应，页面计数一点不动；同一屏截图里那个 × 实际在约 (1195,2338)
- **根因**: 新增条目后输入法（Gboard）仍挂在屏上时，dump 给的 bounds 是窗口坐标系（含被 IME 遮挡的下半部），而 `input tap` 用的是物理屏幕坐标；两者相差约 100px，落点正好压在 IME 第一行键位上，tap 被输入法吃掉
- **判据**: 先 `input keyevent 4` 收键盘 → 重新 `screencap` → 按截图量出的坐标点；若 dump 与截图坐标差稳定在 ~100px 且键盘可见，即是此因
- **证据**: 2026-12-22 第 239 轮：收键盘后同一坐标 (1224,2438) 一次点中，`r239cat` 行消失、`/checklists` 该条被删、`total 91→90`

## L-385 验证「删除」要看总数与条目消失，不能只看「行还在不在」——点偏会变成勾选

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 按错位坐标点 × 后，行仍在、`全部` 从 1/91 变 2/91，看着像「删除失败但计数变了」，实际是把行点成了「已勾选」；服务端该条 `is_checked` 0→1，条目压根没删
- **根因**: 行整体 `.clickable` 做勾选切换、右端 × 是另一个更小的 `.clickable`，两者命中区相差十几像素；一旦落在行体内，语义完全变成勾选，且这个副作用会写进 outbox 推给服务端（等于替用户勾了一项）
- **判据**: 删除成功的唯一判据是「列表总数 -1」且 `GET /checklists` 里该 id 不存在；若总数不变而勾选数 +1，就是点偏了，需要立刻把误勾取消复原
- **证据**: 2026-12-22 第 239 轮：误勾后 `全部 2/91 · 2%`、服务端 `r239cat is_checked=1`；取消勾选 + 重新点中 × 后 `total 89`、条目消失；收尾已把误勾的两条复原到基线 `total 89 / checked 0`

## L-386 sync 回执的「删 op」与「写基准」必须同一个事务，否则会制造无辜冲突

- **Seen**: 1×
- **状态**: 已硬化（`SyncStore.applyPushReceipt` 内 `beginTransaction` + `setTransactionSuccessful`）
- **症状**: 一次 push 成功后，本地 outbox 干净、但某行 `server_updated_at` 还是旧版；用户紧接着改同一行 → 服务端判冲突并弹冲突页，而服务端那个「更新的版本」正是用户自己刚推上去的
- **根因**: `removeOp(opId)` 与 `setServerUpdatedAt(table,rowId,ts)` 是两次独立写库，中间进程被杀 / OOM / 强退就只完成前一半；旧 base 再推就与服务端新版本对不上
- **判据**: dump 本地库比对「`outbox` 是否为空」与「该行 `server_updated_at` 是否等于服务端 `updated_at`」；两者不一致即中招。反向先写基准再删 op 也不安全（会留一条已 applied 的 op 重发）
- **证据**: 2026-12-23 第 240 轮：改前两处调用分离（`SyncEngine.pushAll` 里先 `removeOp` 后 `setServerUpdatedAt`）；改后同屏 900ms 内连点同一清单行两次，`GET /sync/conflicts` 回 0、本地 `outbox=0`、该行 `server_updated_at` 与服务端一致（`2026-12-22 16:26:33`）

## L-387 库被框架判损坏时 `deleteDatabase()` 会静默丢掉整个 outbox —— 抢救只能在删除发生前做

- **Seen**: 2×
- **状态**: 已硬化（`SyncStore.snapshotOutbox` 每次 outbox 变动原子写 `filesDir/outbox-rescue.json` + 启动 `restoreRescuedOps` 幂等回队）
- **症状**: 用外部写入覆盖 `databases/pregnancyjournal.db` 后重启，App 不报任何错：`meta` 被清空、`enc_outbox_v1` 迁移标记重新出现、`pulled=257` 全量重拉、库体积 258048 → 229376 字节；而断网时写进 outbox 的那条改动**一条不剩**，也没有任何「丢了 N 条」的提示。用户视角就是「断网记的东西凭空消失」
- **根因**: SQLite 判损坏后 `SQLiteOpenHelper` 的默认行为是 `db.close()` + `deleteDatabase()` 整库重建；`sync_row` 能靠全量 pull 无损恢复，`outbox` 没有第二份副本就直接蒸发。想在那一个瞬间拦截也不行：`SQLiteOpenHelper.onCorruption` 是 `@hide`，Kotlin 里写 `override fun onCorruption(db: SQLiteDatabase)` 编译直接报 `e: 'onCorruption' overrides nothing`
- **判据**: logcat 出现「迁移标记首次写入 + `pulled=<远大于日常>` 全量拉」且 `outbox` 归零、`meta.since` 丢失，即库被删重建；此时核对 outbox 里原有条目是否已在服务端存在，不在就是已丢
- **证据**: 2026-12-23 第 241 轮两次实测：①直接覆盖库 → 重启后 `outbox` 归零、`pulled=257`；②先断网改一条（op 落快照）再覆盖库 → 重启 logcat `库损坏后救回 outbox 1 条` → `pushed=1 pulled=257 err=null`，服务端 `note` 读回 `r241offline-enc-test-c`、`updated_at 16:52:23`，改动没丢

## L-388 字段级加密的 AAD 绑行 id 后，别在库外改 `row_id` 造「解不开」——那会先触发库损坏，测不到想测的分支

- **Seen**: 1×
- **状态**: OPEN（测试手法修正：改 `payload` 字节或换 key，不改行 id）
- **症状**: 想验证「密文解不开 → op 标 `error` 不发送」这条分支，用脚本把 outbox 行的 `row_id` 改成 `pp-bogus-r241` 再写回库；重启后走的却是**快照救回**（救回的 `row_id` 仍正确、op 正常 applied），"解不开"分支依旧未命中
- **根因**: ①AAD = `表|row_id|字段` 是刻意设计（防密文跨行搬运），行 id 一改密文必然解不开 —— 但 ②这条路径被覆盖库的动作抢了先：外部 `cat >` 重写整个 db 文件会让 SQLite 判损坏并 `deleteDatabase()`，于是根本走不到解密环节
- **判据**: 想命中「解不开」必须只动密文字节（改 nonce/tag 或把 `enc1:` 后的 base64 改坏），或换掉 Keystore 别名后重启；若重启日志出现 `库损坏后救回 outbox` 或 `pulled` 全量，说明测的是损坏路径，不是解密失败路径
- **证据**: 2026-12-23 第 241 轮：`r241corrupt.py` 改 `row_id` + `cat >` 覆盖库 → 重启走 `救回 1 条` → `pushed=1`，`MSG_OUTBOX_UNREADABLE` 分支仍未真跑（README「Not run」已如实记）

## L-389 `sync_row` 字段级加密：数字字段要还原成数字再交给上层，否则服务端 400

- **Seen**: 1×
- **症状**: 给 `daily_record` 的 6 个指标（体重 / 收缩压 / 舒张压 / 空腹·餐后1h·餐后2h 血糖）上字段级加密后，读出来的 payload 里它们变成字符串 `"120"`，而库里存的是 REAL/INTEGER；服务端按 JSON 数字校验，直接 `400 invalid_number`。
- **根因**: 加密是「值 → 密文串 → 值」往返，往返完只剩 `String`。只在 `SyncStore` 里解而不还原类型，加密就把「数字字段」悄悄退化成「文本字段」——这不是加密问题，是类型契约被改掉。
- **判据**: 白名单里给数字字段标 `numeric=true`，解密后按 `Double`/`Long` 还原再交给界面与 push；断言方式是比对明文行的 JSON **类型**（`type(v)`），不是 `str(v)`。
- **证据**: 2026-12-23 第 242 轮：`SEC_FIELDS` 白名单 21 字段含 `numeric` 标记；`openRowPayload` 还原数字；记录页指标显示正常；`GET /diaries` 回读 200；`.verify/<round>enc2.py` 打覆盖率。
- **状态**: 已修复（数字字段还原为数字）。

## L-390 解密失败绝不能把字段当空串写回 NAS：那是用「本地缓存坏了」去覆盖「NAS 真源」

- **Seen**: 1×
- **症状**: 设计期识别：若某行正文解不开就直接当 `""` 交给界面，用户一编辑保存，push 上去就是「把 NAS 那篇日记的正文清空」——而真源在 NAS，手机只是可重建缓存。
- **根因**: 解不开 = 这份本地副本不可信，不是「内容为空」。把它降级成空值，等于让一次本地故障变成一次服务端数据损坏，且不可逆（备份不在手机端）。
- **判据**: 解不开的字段 → 整行隔离（删本地副本 + `meta.enc_unread:<表>|<行>` 记账），界面不展示半截内容；设置页报「N 条 + 哪几张表」；清理由用户显式点「从 NAS 重拉」；**有 pending outbox 的行不许隔离删除**（那份改动可能还没推上去）。
- **证据**: 2026-12-23 第 242 轮 `SyncStore.quarantineUnreadable / unreadableByTable / dropUnreadableRows` 三处；设置页红字 + 按钮；现场未命中（README Not run 已记）。
- **状态**: OPEN（代码与文案已实现，现场未命中）。

## L-391 冲突解决要「删冲突 + 清 op + 落服务端 updated_at」一个事务；服务端不回 updated_at 就落不了

- **Seen**: 1x
- **症状**: 旧实现解决冲突是三条独立语句（删 op → 退游标 / 删本地行 → 刷新）。若在中间被杀，会留下「冲突没了、op 还在」（下次 push 把已解决改动再打一遍，生成一条新冲突），或「op 清了、updated_at 没写」——后者更隐蔽：这一行在清理/重建逻辑里像「从没同步过」，永远被当成未同步新数据保护起来。
- **根因**: 「已同步」的唯一定义是 **push 回 applied + 服务端新的 updated_at**。冲突解决绕过了 push，服务端也不回新时间戳，客户端就没有把这一行标成已同步的依据；再叠加多语句，两个漏洞互相放大。
- **判据**: ①服务端 `resolveConflict` 回 `updated_at`（行被删则回 `deleted`，客户端据此决定删本地行）；②客户端把「删 conflict 行 + 清该行 outbox + 写 sync_row.server_updated_at」收进一个 SQLite 事务；③断言：解决后该行 `server_updated_at` 应等于服务端回的那个时间戳、且 `conflict=0`、`outbox=0`。
- **证据**: 2026-12-23 第 243 轮：断网改日记 → 服务端抢改同一行 → push 判冲突（`conflict 1`、`outbox state=conflict`）→ 点「用手机那份」→ 服务端 `GET /diaries` 回 `<p>base243body－local243</p>`、`updated_at 18:47:47`；本地该行 `server_updated_at` 同为 `2026-12-22 18:47:47`，`conflict=0 / outbox=0`。服务端 `routes/sync.js` 与 `services/sync.js` 只加返回字段。
- **状态**: 已修复（客户端单事务 + 服务端回 updated_at/deleted）。

## L-392 模拟器上 `uiautomator dump` 会返回「上一屏」，别拿它当坐标真源

- **Seen**: 1x
- **症状**: 设置页滚到底后 `uiautomator dump` 给出的 `text`/`bounds` 与实际屏幕不一致：dump 里「上次清理」时间戳停在 19:50:11（实际已到 19:56），并且 `安全重建本地缓存` 的 bounds 一直报「收起态」。照 dump 坐标点击，本该点「确认重建」，实际触发的是下方「清掉 30 天前的已同步缓存」（`meta.evict:last` 时间戳更新、没有 `rebuild` 审计）；同一屏另一些点击（如「开始巡检」上方按钮）却是准的。
- **根因**: `uiautomator dump` 取的是无障碍窗口树快照，遇到 Compose + 滚动容器 + 屏幕在点击后重排时可能取到旧快照；`wm size`（1344×2992）与截图一致，说明不是缩放问题，而是「树」与「帧」不同步。
- **判据**: ①`dump` 里任何「会随时间变化的文本」（时间戳、计数）与 `screencap` 不一致 ⇒ 本次 dump 不可信；②要确认点击落点，让动作自己写证据：本轮「重建」与「淘汰」都会写 `meta.evict:<ts>`（`rebuild|…` vs `evict|…`），点完 dump 库看 `evict:last` 即可判定真实命中。
- **证据**: 2026-12-23 第 244 轮：`r244-16`～`r244-32` 多张 screencap 与同期 `r244-ui3..ui11.xml` 对照；点 (955,1783) 后 `meta.evict:last` 从 `19:56:15` 变 `20:00:12`，`evict` 计数仍 0，无 `rebuild` 键。README 第 244 轮「Not run」已记「重建成功路径未跑」。
- **状态**: OPEN（规避方式已知：以 screencap 定位、以审计键验落点；换真机或换输入通道后再复现）。

## L-393 判词类文案必须跟着状态撤：条数归零还挂着「还有 N 条未同步」比没有更糟

- **Seen**: 1x
- **症状**: 安全重建被拒后卡内红字「还有 1 条未同步（待传 1 / 冲突 0 / 失败 0），已停止重建」常驻；联网补推成功后同一张卡上面已经写「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）· 从没拿到回执 0 条」，两条互相打脸（`r244-16-allsynced(s).png` 现场）。
- **根因**: 判词是「当场的结论」，存在 `remember` 里不会自我失效；状态变了只刷新计数、没刷新判词。
- **判据**: 判词文案与它所依赖的计数必须**同源同寿命**：计数归零 ⇒ 撤掉「还有 N 条…」；反过来计数非零时也不能留「已清掉…成功」。
- **证据**: 2026-12-23 第 244 轮 `SettingsAudit.kt` 的 `LaunchedEffect(storeVersion)` 补「`total==0 && never==0` 且判词含「已停止重建」⇒ `cacheNote=null`」；重装后 `r244-32-final(s).png` 全空态无残留红字。
- **状态**: 已修复。
## L-394 「显示用的时钟偏移」不能拿去签请求：里面混着时区差，会凭空多出 8 小时

- **Seen**: 1x
- **症状**: 打算用响应 `Date` 头校准签名时间戳，顺手写进已有的 `meta.clock_offset_ms`（值 `28 799 402`）；改完冷启**每条请求**都 401「请求时间偏差过大（超过 5 分钟）」，连健康检查都过不去。
- **根因**: `clock_offset_ms` 的语义是「NAS 墙钟 − 设备纪元」，用来把界面上的「现在几点」显示成 NAS 本地时间，里面**必然含着时区差**（设备 GMT vs NAS 东八区 ≈ +8h）。把它加到 `X-PJ-Ts` 上等于把请求时间往后拨 8 小时，必然超窗（服务端 `TS_SKEW_SEC = 300`）。
- **判据**: 一个「偏移」量只能服务一个用途。要修签名就单独一个键（`clock_skew_ms`，与显示无关），两键互不覆盖；改完先 `select * from meta where k like 'clock%'` 看数值量级——**7~9 小时量级的一定是时区差，不是走时误差**。
- **证据**: 2026-12-23 第 245 轮：改 `clock_offset_ms` 后冷启 401 连炸；改成独立 `meta.clock_skew_ms` 后 logcat `PjClock 按响应 Date 头校准时钟偏差 -424ms`、1.6s 后 `err=null`（`r245-03-sync(s).png`）。
- **状态**: 已修复（`ServerClock.META_SKEW` 与 `META_OFFSET` 分离，注释写明为何必须分开）。

## L-395 时钟族 401 的自动重试必须挂「偏移真的变了」这道门，否则 1.5 秒一次空转

- **Seen**: 1x
- **症状**: 初版实现里凡 `sigFail` 的 401 都排一次 1.5s 重试。若失败原因是「凭据不对」而不是「时间偏差」，`Date` 头照旧、`skew` 一点没变，重试必然再 401 → 再排重试 → 每 1.5 秒打一轮，日志刷满、后台不睡。
- **根因**: 把「签名族 401」整体当成「时钟问题」处理。签名族里只有「时间偏差过大」这一类能靠校准自愈，其余（签名不正确 / 重放 / Nonce）校准一万次也没用。
- **判据**: 重试前比较本次失败的 `skewBeforeMs` 与本轮结束时的 `skewMs()`，**变化 ≥0.5s 才排重试**（`clockMoved`）；没变就走「凭据多半过期了，请在网页端撤销后重新配对」并把失败计数加上去，别进重试链。
- **证据**: 2026-12-23 第 245 轮 `SyncEngine.kt` 的 `if (sigFail && clockMoved && prefs.isPaired)` 分支；真跑（`clock_skew_ms=600000` → 校准到 `-424`）只重试一次即成功，`fail:sign=1`、`last_sync` +1.6s（`r245-04-sync(s).png`「签名被拒 1 次」）。
- **状态**: 已修复。

## L-396 「成功分支取消重试协程」会把正在跑的这一轮一起取消，连结束日志都不打

- **Seen**: 1x
- **症状**: 校准后重试成功，但 logcat 里**该轮没有 `round done`**，只见 `last_sync` 莫名其妙前进了；看起来像「重试没跑，是别的东西推进的」。
- **根因**: 失败分支把重试包在自己的 `launch` 里并赋给 `retryJob`；成功分支第一句 `retryJob?.cancel()` —— 此时正在执行的协程**正是** `retryJob` 本身，取消自己在 `withContext` 返回处抛出 `CancellationException`，函数尾部那行日志自然不执行。
- **判据**: 「取消重试」的动作必须发生在**不是重试协程**里；在 `launch { ... runSync() }` 内部先把 `retryJob = null` 再调用同步，这样成功分支的 `cancel` 找不到对象，也就不会自杀。验证方法：成功后仍应看到那条 `round done … err=null`。
- **证据**: 2026-12-23 第 245 轮：修前「重试后无日志 but last_sync 已前进」；`retryJob = null` 前置后 `round done` 正常出现。
- **状态**: 已修复。

## L-397 毫秒量除以 1000 取整，会把「-424ms」显示成刺眼的「−0 秒」

- **Seen**: 1x
- **症状**: 设置页诊断行写「手机时钟偏差 **−0** 秒」，用户会以为显示坏了或者偏差是 0。
- **根因**: `-424 / 1000` 整除得 `0`（Kotlin 整除向零截断），再配 `-` 前缀就成了「−0」。
- **判据**: 绝对值 <10 秒的量必须给一位小数（`-0.4 秒`）；同时用 `abs()` 判量级、单独取符号，避免出现「−0」。
- **证据**: 2026-12-23 第 245 轮：修前 `r245-04-sync(s).png` 显示「−0 秒」，修后 `r245-28-final(s).png` 显示「−0.4 秒」。
- **状态**: 已修复。

## L-398 模拟器点不准不等于「不能点」：dump 可信度要先自证，细输入用 TAB 兜

- **Seen**: 1x
- **症状**: 第 244 轮 `uiautomator dump` 长期返回上一屏，导致「点确认重建却命中淘汰按钮」；本轮同类页面 `dump` 却完全可用，`input tap` 按 bounds 中心点能准确命中「添加自定义产检」「预设项」。
- **根因**: `dump` 拿的是无障碍窗口树快照，与当前帧不一定同步；但它**是不是旧的**可以自证——树里带时间戳/计数的字段与 `screencap` 一比就知道。
- **判据**: ①每次用 `dump` 前先拿一个「会变」的文本对帧（时间、计数）；一致才信它的 bounds，不一致就退回固定坐标 + screencap 复核。②Compose 弹窗内的文本框：`keyevent 61`（TAB）可移动焦点、`input text` 只对已聚焦框生效；③底部 tab 用固定 `y≈2848` 最稳；④`input tap` 与真实控件存在约 100px 系统性偏移（横屏/密度变化更明显），点不中先怀疑坐标而不是功能。
- **证据**: 2026-12-23 第 245 轮：`r245ui.xml`～`r245ui5.xml` 与同期 screencap 时间一致（可用）；写日记走 `TAB` 逐格聚焦（`r245-13/14/15-tab(s).png`）；「立即同步」按钮按 dump 坐标多次不中，改由**冷启动 / 关飞行模式**触发同步才拿到证据。
- **状态**: 观察（范式写入本轮 README 与本节；模拟器像素级点击仍不可全信）。

## L-399 给同一个函数的多个 lambda 用 `return@函数名` 会歧义：要么编译过不了，要么返回错层

- **Seen**: 1x
- **症状**: 在 `AlertDialog` 的 `confirmButton = { TextButton(onClick = { if (busy) return@TextButton ... }) }` 里想「在途就早退」，Kotlin 报 `The label 'TextButton' does not denote a lambda` / 或者把整个 `confirmButton` lambda 提前 return，按钮内容变空。
- **根因**: 隐式标签取的是**被调用函数名**，而 `TextButton` 在同一个表达式里出现多次（外层 composable 与内层同名），编译器无法判定要返回哪一层；把它删掉后又不报错，于是更容易踩成「静默返回错层」。
- **判据**: 只要一个函数调用里出现两个以上 lambda（尤其是同名 composable 嵌套），就显式给标签：`onClick = act@{ if (busy) return@act ... }`；纯早退更稳的写法是 `if (!busy) { ... }` 包一层，能省掉标签就不加。
- **证据**: 2026-12-23 第 246 轮 `ui\ChecklistScreen.kt` 刷新确认弹窗：先写 `return@TextButton`（结构被改坏，`scope.launch` 那行丢失，见 `Read` 到的 437–456 行错位），改成 `if (refreshing) {} else { refreshing = true; scope.launch { ... } }` 后 `assembleDebug` 一次通过。
- **状态**: 已修复。

## L-400 `Edit` 只替换「图标那一行」会漏掉旧调用点：emoji 与 Icon 同时渲染

- **Seen**: 1x
- **症状**: 把卡片头的 emoji `Text(...)` 换成 `Icon(iconOf(...))` 后，界面上 emoji 与线性图标**并排出现**，两套视觉同时在场，看着像「图标没生效」。
- **根因**: 同一个图标在文件里有 2~3 处调用（卡片头、分组头、条目行），`Edit` 的 `old_string` 只命中第一处；Compose 里多余的 composable 不会报错，只会默默多画一个。
- **判据**: 换图标的动作收尾必须 `grep` 一次旧符号（这里 `Text(` + `iconOf(` 组合、或旧的 emoji 字面量），确认**旧调用点清零**再编译；「编译通过」不等于「旧代码没残留」。
- **证据**: 2026-12-23 第 246 轮 `ui\ChecklistScreen.kt`：`grep -n "iconOf("` 三处调用（卡片头/分组头/条目行）逐个改完后，`r246-02-checklist.png` 里卡片头只剩一枚线性医院图标。
- **状态**: 已修复。

## L-401 同名局部变量 shadow：外层「有无筛选」与内层筛选按钮循环都叫 `active`

- **Seen**: 1x
- **症状**: 加了「筛选生效就隐藏空分组」的逻辑后，分组一个都没隐藏；变量打印出来在循环里恒为 `false`。
- **根因**: 外层 `val active = hasActiveFilter(filter)` 与筛选按钮 `chips.forEach { active -> ... }` 里的 lambda 参数同名，lambda 参数在作用域内 shadow 掉外层值，`if (active)` 判的是「这个 chip 是否选中」。
- **判据**: Compose/Kotlin 里给「布尔状态」起名别用 `active`/`selected` 这类高频 lambda 形参名；用 `hasFilter`/`isFiltering`。IDE 不提示 shadow（属 warning 级），只能靠命名纪律。
- **证据**: 2026-12-23 第 246 轮：改名 `hasFilter` 后 `r246-10-nomatch.png` 中「zzz」搜索只剩一行「没有符合条件的条目」，十个分组头全部隐藏。
- **状态**: 已修复。

## L-402 加列不能只写 `onUpgrade`：库 `VERSION` 一直是 1，升级分支永远不触发

- **Seen**: 1x
- **症状**: `sync_row` 加了 `local_seq` / `dirty` 两列后，装了新包的既有设备上 `select dirty` 报 `no such column`，而全新安装的模拟器一切正常。
- **根因**: `SyncStore` 的 `SQLiteOpenHelper` 版本号从建库起就是 `1`，`onUpgrade` 只在版本号变大时调用。既有设备的库已存在且 `VERSION` 仍为 1 ⇒ `onCreate` 不跑、`onUpgrade` 也不跑，新列谁都不建。
- **判据**: 「可扩列不可换框架」这套设计下，任何 DDL 变更都要在 `onOpen` 里做**幂等 ALTER**（`ALTER TABLE ... ADD COLUMN ... DEFAULT ...`，`catch` 掉「duplicate column」），`onUpgrade` 只是双保险；验证方法：拿旧库（老包生成）装新包，`pragma table_info` 里必须看到新列。
- **证据**: 2026-12-23 第 246 轮 `data\SyncStore.kt` 的 `onOpen → addRowStateColumns`；装新包后 `pragma table_info(sync_row)` = `['table_name','row_id','payload','server_updated_at','local_seq','dirty']`（`r246state.py info` 输出）。
- **状态**: 已修复。
## L-403 把本地行「改挂」到服务端 id 时，密文 AAD 与 outbox 必须一起搬

- **Seen**: 1x
- **症状**: 离线新建的 `daily_record`（本地 id `dr-90166462…`）同步后，服务端按业务键把它归并进已存在的 `ac86ebdf…`；若客户端只把 `sync_row.row_id` 改成服务端 id 而 payload 不动，下一次读这一行会 `enc1:` 解不开（列表直接少一条，且看不出原因）。
- **根因**: 字段级加密的 AAD 是 `表|行id|字段`（242 轮为防密文在表/行/字段间搬运而绑死 row_id）。行 id 一变，同一个 `enc1:` blob 的 AAD 就对不上了 —— 密钥没错、密文没错，只是「上下文」变了。同理 `outbox` 的 payload 用 `outboxAad(table, rowId)`，队列里那条还没推的 op 也必须改 `row_id` 并重封，否则补推时会用一个已不存在的行 id 去推。
- **判据**: 任何「本地 id → 服务端 id」的映射（今天的业务键归并、以后的改名/合并/迁移）都必须走一个**单事务**的改挂函数：用**旧 AAD** 解、用**新 AAD** 重封，`sync_row` 与 `outbox` 两处一起改，`local_seq` 保留、`dirty` 归零只在拿到回执后。验证方法：改挂后立刻 `select payload` 看到 `enc1:` 且列表能正常显示数值，重启后再读一次仍然正常（谨防只在内存里解成功）。
- **证据**: 2026-12-23 第 247 轮 `data\SyncStore.kt` 的 `adoptServerId(table, fromId, toId)`：飞行模式在 12-05 记体重 61.7（本地 `dr-90166462…`、payload `enc1:…`）→ 联网冷启 → 本地行 id 变 `ac86ebdf…`、`dirty=0`、`outbox 0`，App 记录页仍正常显示 `61.7 kg`，服务端 `weight=61.7` 且 web 端记的 `water_intake=5` 未被清空。
- **状态**: 已修复。

## L-404 `/sync/push` 的 op 字段是 `id` / `data`，写成 `row_id` / `payload` 会被判「id 非法」

- **Seen**: 1x
- **症状**: 手工发删除 op 时用了 `{"op_id":…, "table":"daily_record", "row_id": "<真实 uuid>", "op":"delete", "base_updated_at":…}`，服务端 200 但 `applied=[]`、`rejected=[{reason:"第 1 条 id 非法"}]`，测试行没被删掉，很容易误判成「业务键归并把删除也拦了」。
- **根因**: push 契约里行的标识字段叫 `id`（与 `data.id` 同源），行内容叫 `data`；`row_id` 是**客户端本地表**的列名。两者名字不同、语义相近，手写脚本时极易串。
- **判据**: 手写 push 脚本一律照抄 `tools` 里已验证过的 op 形状（`{op_id, table, id, op, base_updated_at, data}`）；`rejected` 里出现「id 非法」先查字段名，不要先怀疑业务键逻辑。另：PowerShell 里内联多行 `python -c` 会被解析器撕碎（报 `Missing argument in parameter list` 之类），正则与花括号尤其容易，改写成 `.verify\*.py` 脚本文件再跑。
- **证据**: 2026-12-23 第 247 轮：`r247-del05-b` 被判「第 1 条 id 非法」；把 `row_id` 改成 `id` 后同一条 op 立刻 `applied=['r247-del05-c']`，该日行数 1→0。同轮 3 次内联 `python -c` 因引号/花括号失败，改写 `r247chk2.py` / `r247doc.py` 后一次通过。
- **状态**: 已记录（脚本写法口径）。

## L-405 Compose 顶层少一个 `}`：后续所有声明被吞进上一个函数，报的全是无关行的「Unresolved reference」

- **Seen**: 1x
- **症状**: 改 `ConflictItem` 的三段式分诊文案后，`assembleDebug` 报 `InfoRow` / `timeText` / `ConflictDeleteHint` / `fieldLabel` 全 `Unresolved reference`，行号指向 178、1016 这类与改动无关的位置；按报错行逐个去看，那几行内容完全正常。
- **根因**: 把 `Text(when { … })` 的 `when` 块用一个 `)` 收尾（本该 `}` 收 `when`、再 `)` 收 `Text`），于是 `ConflictItem` 少了一个闭合花括号 —— **后面所有顶层声明都被当成 `ConflictItem` 的局部函数**，它们彼此不可见，编译器只能报「找不到这个名字」。
- **判据**: Kotlin 报「一大批相邻声明同时 Unresolved、且行号散落」时，先数括号，别读报错行。做法：写一个逐行累计花括号深度的脚本（`{`/`}` 相抵，打印每行结束时 depth），depth **在文件末尾不为 0** 或某处提前回到 0 就是断点；再打印目标区间每行的 depth 即能定位到错位的那一行。`Edit` 大段替换时尤其容易漏。
- **证据**: 2026-12-23 第 248 轮 `ui\MeScreen.kt`：`r248line.py` 打到 1390 行 depth 比邻行少 1 —— 那一行是 `)`，改成 `}` 后 `BUILD SUCCESSFUL`（另用 `r248brace.py` 确认全文累计 depth 归零）。
- **状态**: 已修复。

## L-406 `idx ?: 0` 拼进无障碍文案：没数据时读到「第 0 天的记录」

- **Seen**: 1x
- **症状**: 月子页最近记录行在「还没填分娩日期」时，TalkBack/dump 读成「第 0 天的记录 2026-12-14，点开可补改」。视觉上这一行写的是「第 — 天」，两处文案不一致，且「第 0 天」是用户不存在的概念。
- **根因**: `contentDescription = "第 ${idx ?: 0} 天的记录 $d"` 用 `?: 0` 给「算不出天数」兜了个默认值。数值型兜底（`?: 0`）在展示层是**造事实**，不是兜底。
- **判据**: 任何「算不出来」的可选值拼进文案时，分支必须是「整段不出现」，而不是「填一个 0 / 空串 / 未知」。写法：`if (idx != null && idx >= 1) "第 $idx 天的记录 $d" else "$d 的记录"`。自查手段：`uiautomator dump` 后 grep 一遍 `第 0`、`0 天`、`null`、`NaN` 这类字面量。
- **证据**: 2026-12-23 第 248 轮 `ui\PostpartumScreen.kt`：修前 dump 出「第 0 天的记录 2026-12-14」，修后同一态读「2026-12-14 的记录，点开可补改」（`r248-12`）。
- **状态**: 已修复。

## L-407 加密字段清单扩容后不换迁移标记：老行永远停在明文，且没有任何地方会报出来

- **Seen**: 1x
- **症状**: 月子记录页显示 `36.9℃ / 58.5kg / 疼痛 3/10` 正常，但 `dump sqlite` 直接读到 `"wound_pain":3,"body_temperature":36.9,"weight":58.5` —— 同一批数据里 `note` 是 `enc1:`、三个指标是明文。而「加密字段清单」文档上写着产后记录已加密，看代码（`SEC_FIELDS` 里只有 `SecField("note")`）才发现范围比文档窄。
- **根因**: `sealLegacyRows()` 只在 `meta.enc_row_v1 == null` 时跑。往 `SEC_FIELDS` 加字段**不会**重跑迁移（标记还是 done），老行继续明文；新写入的行才加密。于是库里长期是「新旧混排」，且没有任何提示。
- **判据**: 改 `SEC_FIELDS` 必须同时把迁移标记换版本（`enc_row_v1 → enc_row_v2`），并在 `AppContainer` 的门上同步改字面量；验证方法是 dump 库后逐字段统计 `enc1:` 命中率（不是看界面显示对不对 —— 界面走的是解密路径，明文也能显示）。
- **证据**: 2026-12-23 第 248 轮：补 `postpartum_record` 的 weight/body_temperature/wound_pain 与 `daily_record.body_temperature`，标记升 v2 → 冷启 logcat「sync_row 敏感字段改写为密文 7 行」→ dump 后 `wound_pain:"enc1:…"`、`enc1:` 行 63、`meta.enc_row_v2=done`，界面照常显示 36.9℃/58.5kg。
- **状态**: 已修复。

## L-408 Kotlin 字符串模板里 `$名字` 后面紧跟中文会被当成标识符；`if/else` 两个分支分别是 `Color` 与 `Brush` 也不能直接三目

- **Seen**: 1x
- **症状**: ①`"$label只能填数字"` 编译报 `Unresolved reference: label只能填数字`；②`background(if (busy) 0xFFE9DDE3 else PP_GRADIENT)` 报「无适用候选」（`background` 有两套重载：`Color` 与 `Brush`）。
- **根因**: ① Kotlin 标识符允许 Unicode 字母，`$label只能填数字` 被解析成一个完整标识符；② `if` 表达式两侧类型不同（`Color` vs `Brush`），无法统一到一个重载。
- **判据**: 模板里变量后紧跟中文一律写 `${label}`；需要「有时纯色、有时渐变」时按分支分别 `Modifier.background(...)` 再用 `.then(...)` 拼，不写三元。
- **证据**: 2026-12-23 第 248 轮 `ui\PostpartumScreen.kt`：`"${label}只能填数字"`、`Modifier.then(if (…) Modifier.background(color) else Modifier.background(PP_GRADIENT))` 两处改完编译通过（38s）。
- **状态**: 已修复。


## L-409 别拿 `adb shell` 的 stdin 搬文件：非交互模式下大约 12 KB 就断

- **Seen**: 1x
- **症状**: 想把 2.7 MB 的 sqlite 库写回 App 私有目录。`adb shell tee databases/x.db`（python 喂 stdin）落盘只剩 12461 B；`adb shell sh -c 'cat > …'` 同样 12461 B；`adb exec-in` 48 KB 就断；分块 `tee -a` 两块共 8000+8000 也只进 12608 B。每次都 returncode 0，**看起来成功**。
- **根因**: 非交互 `adb shell` 对 stdin 的转发是尽力而为（分块、按到达时机，进程不读就丢），不是稳定的字节管道。`rc=0` 只代表远端命令正常退出，不代表你喂的字节都到了。
- **判据**: 往设备搬二进制一律走 `adb push`（但 App 私有目录 push 不到、`run-as` 又读不了 `/sdcard`，所以**别走这条路**）；能在设备侧自行生成的（`run-as pkg touch` / `dd if=/dev/zero of=…` / `mkdir`）直接用设备侧命令造。传完必须验大小甚至 md5（`run-as pkg md5sum`），不要只看返回码。
- **证据**: 2026-12-23 第 249 轮：`r249stdin.py` 四写法全断（12461 / 12461 / 12461 / 49148 B），源文件 2789376 B；`r249push.py` 用绝对路径又被 SELinux 顶回 `Permission denied`。
- **状态**: 已规避（改用「不碰设备文件的验证路线」，见 L-410）。

## L-410 想验证「行数水位」别用「服务端造 15100 行 + 客户端全量拉」：全量 pull 自己就会退化

- **Seen**: 1x
- **症状**: `local_seq/dirty` 都已经有，直接改设备库的路走不通（L-409），于是改成在隔离 NAS 上插 15100 条 2024 年的 `checklist_item`、删掉 App 本地库触发全量拉取。结果 `sync_row` 从 0 涨到 12080 后就开始「挤牙膏」：90 秒只多 20 行，`meta.since` 始终没落库，`/sync/pull` 每 2 秒返回一次 200（约 60 次）—— 永远等不到 15001 条，`ROW_LIMIT` 也就永远不触发。
- **根因**: 未定（下轮查）。现象上 `since` 为空时每一轮都从 `EPOCH_ZERO` 重放，而 `next_since` 只按整秒推进，万级行时一轮走不完就被下一次 `requestSync` 顶掉。
- **判据**: 要验证 `CacheJanitor` 的「超水位 → 固定顺序 → 审计」这段代码，优先用**图片 250 MB 水位**（设备侧 `dd` 造一个大文件，一个命令、不碰库）；行数水位留给全量拉取修好之后再补。
- **证据**: 2026-12-23 第 249 轮：造 260 MB `cache/photos/probe-01.jpg` 后冷启动即触发，审计原文「原因=图片缓存 307.4 MB 超过 250 MB；图片缓存 15 个 307.4 MB；已同步行 12000 条（checklist_item 12000，90 天前）；已 VACUUM；水位 库 5.3 MB · 行 12077 · 图片缓存 307.4 MB（15 个文件） → 库 140 KB · 行 77 · 图片缓存 0 KB（0 个文件）」，真实 255 行未被误删。
- **状态**: 待修（`pull` 全量退化已记进 README「待补」）。

## L-411 抓亚秒的「读取中」态：用 `adb emu network speed/delay` 把请求真的拖慢

- **Seen**: 1x
- **症状**: 运动指南页点「重新读取」后 0.4 秒内就跳到结果态，截图和 dump 全是结果态，`Loading` 分支取证不到；等真机弱网又要碰运气。
- **根因**: 本地服务端 + 模拟器，一次 `/sync/pull` 只要 6–10 ms，页面根本没有可截的中间帧。
- **判据**: 抓中间态前先限速：`adb -s emulator-5554 emu network delay gprs` + `emu network speed gsm`，让请求慢到能看见；拍完记得 `network delay none` / `network speed full` 复原（忘了复原会让后面所有同步都变慢，还会误判成「同步卡住」）。
- **证据**: 2026-12-23 第 249 轮：限速 + 空库冷启后打开页面，dump 出「当前阶段 · 正在读取档案」（`r249-11-loading.png`）；复原网络后同页自动变回「孕 26 周 4 天」。
- **状态**: 已纳入本轮验证手法。

## L-412 模拟器断网要关两扇门，只开 `svc wifi` 不够：`svc data` 也得开

- **Seen**: 1x
- **症状**: 用 `adb shell svc wifi disable; svc data disable` 造断网（error 态）后，想恢复网络只执行了 `svc wifi enable`，结果 App 仍报 `ConnectException`、`ping 10.0.2.2` 报 Network unreachable，`dumpsys connectivity` 里 `Active default network: none` —— 很容易误判成「服务端挂了」。
- **根因**: 两条都是独立的网络开关。模拟器的默认数据网（cellular）被 `svc data disable` 关掉后，Wi-Fi 重新启用并不会自动接管默认网络；`svc data` 一直关着，默认网络就一直是 none。
- **判据**: 造断网两扇门都关；恢复时**两扇门都开**（`svc wifi enable; svc data enable`），再等 5–6 秒，然后 `ping 10.0.2.2` 或 `dumpsys connectivity` 确认 `Active default network` 有值，再判断业务现象。
- **证据**: 2026-12-23 第 250 轮：只开 Wi-Fi 后 `ping` 仍 unreachable、App 报 `ConnectException`；补 `svc data enable` 等 5 秒后网络通，页面正常拉回档案。
- **状态**: 已规避（验证脚本里成对开关）。

## L-413 「读取中」态抓不到，不是代码没有，是首拉第一页太小；把首拉变「大且慢」才抢得到

- **Seen**: 1x
- **症状**: 孕周详情页的 `Loading` 态（「正在读取孕期档案…」）连抓十几轮都是结果态或直接跳 Error：`gsm` 限速会撞读超时直接落 Error；`gprs`/`edge` 窗口短到 <1s；盲点 `(500,800)` 点首页卡有时根本不进页面（首帧还没铺好，点击被吞）。
- **根因**: 服务端 `pull` 是分表分页，`pregnancy` 只有 3 行，**第一页响应里就带着档案**；本地库只要 255 行，一次 pull 十几毫秒就回来了，`Loading` 天然 <1s。窗口大小不由网速决定，而由「第一页有多大」决定。
- **判据**: 想稳定抓 `Loading`：① 服务端先注一批 `updated_at` 为**当前时间**的探针行（本轮 5000 条 `checklist_item`），让首拉第一页真的有 200 行要传；② `adb emu network delay none` + `network speed umts`（`gsm` 太慢会超时落 Error，`gprs/edge` 太快）；③ 删本地库冷启后**先 dump 轮询等首页卡出现，再点「查看详情」的节点坐标**（别盲点），点开后每 0.2s dump 一次找关键词；④ 拍完立刻 `network speed full` 复原。
- **证据**: 2026-12-23 第 250 轮 `r250s9.py`：4.8s 点进卡片、7.1s dump 到「本周变化 / 正在读取孕期档案…」，出图 `r250-08-loading.png`（92114 B）。此前 gsm/gprs/盲点三种打法全败。
- **状态**: 已固化为手法（`r250s9.py` 可复用）。

## L-414 服务端是 sql.js 内存库：动 NAS 上那个 .db 之前必须先停服务端

- **Seen**: 2x（第 74 轮记过一次，本轮再做档案造场时又踩到边缘）
- **症状**: 想直接从 `nas-data/pregnancyjournal.db` 里删 `pregnancy` 行（造「空档案」态）或插一行空日期档案（造「不完整」态），如果服务端还在跑，改完过一会儿就被覆盖回去了 —— 因为库在内存里，任何一次落盘都会把内存快照写回文件。
- **根因**: `sql.js` 把整库读进内存，业务写入后定期/触发式 `export()` 写文件；外部改文件不会进内存，下一次落盘即被抹掉。
- **判据**: 任何直接改 NAS 库文件的造场，一律「先 `Stop-Process` 停服 → 备份整库（`r250-nas-backup.db`）→ 改 → 起服 → 造完再停服还原备份」；不要试图在服务运行中改文件。
- **证据**: 2026-12-23 第 250 轮：`r250nas_surgery.py` 的 `backup/empty/incomplete/restore` 四步都夹在停服/起服之间；还原后 `pregnancy` 回 3 行、`checklist_item` 178、14 条索引仍在。
- **状态**: 已规避（造场脚本内置停服步骤）。

## L-415 `pregnancy` 的两个日期列都是 NOT NULL：造「空档案 / 不完整档案」只有两条路

- **Seen**: 1x
- **症状**: 想造「有档案但没 LMP/预产期」的不完整态，`insert into pregnancy (…, last_period_date, due_date) values (NULL, NULL)` 直接 `IntegrityError: NOT NULL constraint failed: pregnancy.last_period_date`；走接口也不行 —— `POST /pregnancies` 必须给 LMP/conception/due 之一，`PUT /pregnancies/:id` 不接受清空日期。
- **根因**: `db.js` 里 `pregnancy` 的 DDL 是 `last_period_date TEXT NOT NULL` / `due_date TEXT NOT NULL`（网页端建档表单也强制至少一个日期）。
- **判据**: 空档 = **整行删掉**（`delete from pregnancy`，级联清子表）；不完整档 = **写空串**（`last_period_date=''`、`due_date=''`）—— App 侧 `Dates.parseDate("")` 返回 null，`Gestation.known` 落 false，页面就进 `Incomplete`。造完记得从备份还原。
- **证据**: 2026-12-23 第 250 轮：删行后页面「还没有孕期档案 · 可先浏览逐周科普」（`r250-10-empty.png`）；写空串后「孕周信息不完整 · 可先浏览逐周科普」+「去补充孕周」（`r250-12-incomplete.png`）。
- **状态**: 已解决（造场脚本 `r250nas_surgery.py`）。

## L-416 抛异常型的 repo 接口（`pregnancyId()`）一旦漏进页面协程，就是整页 FATAL，不是「空态」

- **Seen**: 1x
- **症状**: 把 NAS 上的 `pregnancy` 删空（造无档案现场）后冷启 App，一进「记录」页整页崩、屏幕回 launcher：
  logcat `FATAL EXCEPTION: main Process: com.xiaoke799.pregnancyjournal, java.lang.IllegalStateException: NAS 上还没有孕期数据，请先在网页端创建孕期`，
  栈顶是 `RecordsScreenKt$RecordBody$1.invokeSuspend` → `localSessionCounts()` → `Repository.pregnancyId()`（`RecordsScreen.kt:361`），
  连统计页的「还没有孕期档案」空态都没机会渲染。
- **根因**: `Repository.pregnancyId()` 的契约是「没有档案就抛 `IllegalStateException`」，而 `localSessionCounts()` 直接裸调；
  同文件另两处（`RecordsScreen:169` 的 `sessionDetail`、`TodayScreen:180`）本来都包在 `runCatching` 里，只有这一处漏了。
  崩在协程里不会变成「空态」，`Compose` 的异常直接冒到 `main`。
- **判据**: ① 所有抛异常型 repo API（`pregnancyId()`、`require*`）只允许出现在 `runCatching{}.getOrNull()` 里；
  ② 页面级「取数拼装」函数一律 `runCatching`，默认值给**语义正确的空**（`mapOf(FETAL to 0, CONTRACTION to 0)`），而不是 `emptyList()` 把错误伪装成没数据；
  ③ 造「无档案 / 无某表」现场时先看 logcat 有没有 `FATAL`，别只看界面。
- **证据**: 2026-12-23 第 251 轮：修复前 `r251-12` 抓到 launcher + `Force finishing`；改成
  `runCatching { app.repo.pregnancyId() }.getOrNull() ?: return mapOf(FETAL to 0, CONTRACTION to 0)` 后重装，
  `r251-13-record-no-profile.png` 记录页正常、`r251-14-profile-missing.png` 统计页出「还没有孕期档案 / 去设置孕周」。
- **状态**: 已修复（`RecordsScreen.kt` `localSessionCounts`）。

## L-417 push 幂等只回 `duplicates` 不回 `applied_rows`，会把「已同步」永远卡在待同步

- **Seen**: 1x
- **症状**: 同一个 `op_id` 重放 push，服务端回 `applied: []`、`duplicates: [op_id]`、`applied_rows: []`。
  客户端 `SyncEngine` 把 `duplicates` 和 `applied` 一起塞进 `removeOpIds` → `outbox` 里的 op 被删掉，
  但 `server_updated_at` / `dirty` 只在 `store.applyPushReceipt(..., appliedRows)` 里写 —— 于是这一行 `dirty=1`、`server_updated_at` 空，
  按 R246 行状态不变量 pull 永久跳过它，界面上「待同步 N 条」永远挂着这一行，而且还查不到 op 了（重试也无从重试）。
- **根因**: 服务端重放分支只在「业务键归并到另一 id」（`rcRow !== id`）时才补 `applied_rows`，同 id 重放的路径只 `duplicates.push(opId)`。
  语义上「这条 op 已经生效过」必须同时给出「哪一行、服务端当前 `updated_at`」，否则客户端无法收口。
- **判据**: 幂等重放的回执必须等价于首次回执：`{op_id, table, id, updated_at, merged}`；`updated_at` 取**服务端当前值**（replay 不得改写），
  `merged` 标明是否落到别的 id；`append` 表的 `already-exists` 分支同理（缺 `updated_at` 列则跳过）。
  自测口径：同一 `op_id` 连打两遍，第二遍必须 `duplicates` + 非空 `applied_rows`，且两次 `updated_at` 完全一致、行数不变。
- **证据**: 2026-12-23 第 251 轮：修复前 `r251push2.py` 重放拿到 `applied_rows: []`；改 `services/sync.js` 后用同一 `op_id`
  得到 `applied_rows [{op_id, table: daily_record, id: dr-d98c9dc0-…, updated_at: "2026-12-23 02:50:56", merged: false}]`，
  与首次 push 的 `updated_at` 一致。
- **状态**: 已修复（`services/sync.js` 重放 / already-exists 两处）。

## L-418 给老库加 `CREATE UNIQUE INDEX` 前必须先按业务键去重，且删除要走 `db.run` 让触发器补 tombstone

- **Seen**: 1x
- **症状**: `daily_record (pregnancy_id, record_date)` 历史上允许同一天两条（R247 记的已知缺陷）。直接 `CREATE UNIQUE INDEX` 会因存量重复行
  报 `UNIQUE constraint failed`，而这段逻辑在 `initDb()` 里 —— 一失败就是服务端起不来（比「同一天两条」严重得多）。
  另外若用 `db.exec("DELETE …")` 裸删，`trg_sync_del_daily_record` 不触发，客户端 pull 时被删行会被 tombstone 之外的路径复活。
- **根因**: 唯一索引是**约束**，不负责**清洗**；清洗必须自己按业务键选留（`updated_at` 最新者留，空值排后、同值按 id 升序），再删其余。
  `db.js` 的删除触发器挂在 `DELETE` 上，只有走 `db.run(sql, params)` 的参数化语句才会触发（`exec` 批量脚本不一定）。
- **判据**: 顺序 = ① 查索引，已有就 return（幂等）→ ② `GROUP BY 业务键 HAVING COUNT(*)>1` 找重 → ③ 每组留 `updated_at` 最大（`NULLS LAST`、同值按 id）
  → ④ 其余 `db.run('DELETE FROM … WHERE id = ?')` → ⑤ 再 `CREATE UNIQUE INDEX IF NOT EXISTS`；整体 try/catch，失败只 `log.warn` 不阻断启动。
  验收：`PRAGMA index_list` 看 `unique=1`；`sync_tombstone` 有被删行的记录；在该库副本上再插一条同业务键必须被拦。
- **证据**: 2026-12-23 第 251 轮：注入同日重复（`dup-65462093a4c3`，`updated_at=2000-01-01`）→ 新 `db.js` 起服日志
  `daily_record 业务键去重：1 组同一天多条，删除 1 行（已写 tombstone…）: 2026-12-29/dup-…`；22 → 21 行、重复组 0、
  `uq_daily_record_preg_date (unique=1)`、`sync_tombstone` 有该行；副本试插 → `UNIQUE_ENFORCED: UNIQUE constraint failed`。
- **状态**: 已修复（`db.js` `_ensureDailyUnique()`）。

## L-419 改字号 / 深色后硬坐标会点错位；「回到列表顶部」最稳的是 force-stop 重启，不是反复 swipe

- **Seen**: 2x（本轮两次都踩）
- **症状**: ① 常规字号下「记录 / 统计」子标签在 `y=864`，切到 `font_scale 1.3` 后同一坐标落到了日历格子上，把页面跳到 `2027-01-07`，
  然后按旧坐标点「统计」实际点了「记录」；② 统计页是 `LazyColumn`，往后滚几屏后想回顶部，`input swipe` 方向极易反（往下滑 = 往回滚），
  连滑多次仍回不去，dump 里始终是中段卡片。
- **根因**: ① `sp` 跟系统字号缩放走，`1.3x` 之后整页布局位移，硬坐标全部失效；② `LazyColumn` 的惯性滚动 + 手势方向反直觉，
  脚本只能靠固定像素断言，没有可靠锚点。
- **判据**: ① 任何改了 `font_scale` / `uimode` 之后的点击，一律先 `dump` 再按**文本节点**（`tap_text`）或本次 dump 里的真实坐标点，
  不要复用上一次的硬坐标；② 想回列表顶部：`am force-stop` + `am start` 再进页面（或直接换 `adb shell input keyevent 4` 退出页面重进），
  比若干次 swipe 都快且确定；③ 抓完深色 / 1.3x 截图立刻 `cmd uimode night no` + `settings put system font_scale 1.0` 复原。
- **证据**: 2026-12-23 第 251 轮：`font_scale 1.3` 后 `tap(769,864)` 落到日历 → 页面日期变 `2027-01-07`、子标签变「记录」；
  改用 dump 出来的 `(781,975)` 才切到统计，出图 `r251-20-dark-font130.png`。统计页回顶部改用 force-stop 重启后一次到位。
- **状态**: 已固化为手法。

## L-420 产科分期边界是「14 周整」，写 `>= 13` 会把 13+0~13+6 错标成孕中期；改口径必须三端一起核对

- **Seen**: 1x
- **症状**: 上游 `59dbcbe` 把 `frontend/src/utils/gestational.ts` 与 `services/gestational-calculator.js` 的分期从「≥13 周 = 孕中期」
  改成「≥14 周」；App `data\Domain.kt` 的 `gestation()` 里还留两处 `weeksRaw >= 13` —— 孕 13 周 0~6 天在手机上显示「孕中期」，
  与网页端、与《孕前和孕期保健指南（2018）》（早期 ≤13+6、中期 14~27+6、晚期 ≥28）都不一致。
- **根因**: 「13 周做 NT」这类记忆锚点让人误把 13 当成分界线；实际分界在 14 周整。同一口径分散在三个仓（前端 util / 服务端 calculator /
  App Domain.kt），改上游时最容易漏掉 App。
- **判据**: ① 分期判据统一写 `w < 14` / `w < 28`，不要写 `w >= 13`；② 跟进上游分期类提交时，先在三个位置 grep `>= 13` / `< 13` / `13`,
  逐个确认；③ 验收挑**边界两天**（13+6 与 14+0）在月历上对比，而不是挑两个远离边界的日期。
- **证据**: 2026-12-23 第 252 轮：档案 LMP `2026-06-20`，月历 `r252-03-calendar-sep.png` 里 `2026-09-25`（13+6）读「孕早期」、
  `2026-09-26`（14+0）读「孕中期」；服务端 `getTrimester()` 核对为 `w < 14` / `w < 28`，三方一致。
- **状态**: 已修复（`Domain.kt` 两处 → `>= 14`）。

## L-421 月历补位格若走另一套渲染，那 7 个格子永远「没有信息」——必须和本月同一条 `cell()`

- **Seen**: 1x
- **症状**: 月历 42 格里，`2026-11-29 / 30` 与 `2027-01-01…` 这些补位格原先只有淡淡一个数字：没有阶段底色、没有记录圆点、没有产检点、
  `today` 也不圈。用户翻到月末时看不到「下个月 1 号就有产检」，也看不出补位格属于同一段孕期。
- **根因**: `buildCalDays()` 里本月格和补位格是两段代码：本月那段算 `stage / dots / today`，补位格只 `DayCell(date, inMonth=false)`。
  补位格在数据层就是「这个月的第 36~42 天」，完全拿得到阶段与点位，只是渲染路径分叉了。
- **判据**: ① 42 格一律走同一个 `cell(d, inMonth)`，`inMonth` 只影响透明度 / 是否本月，不影响阶段、点位、today；
  ② 非本月透明度别低于 0.5（0.3 在深色下几乎看不见底色）；
  ③ 验收要挑**跨月的两天**看 dump：补位格的 `contentDescription` 里必须同时出现阶段与点位。
- **证据**: 2026-12-23 第 252 轮：`r252-01-calendar.png` 与 `r252c1.xml` —— `2026-11-29`「孕中期，非本月」、
  `2027-01-02`「孕晚期，有产检，非本月」、本月 `12-14`「有产检，有记录」。
- **状态**: 已修复（`RecordCalendar.kt` 抽局部 `cell()`）。

## L-422 失败提示不能写进「已经被卸载」的表单状态：`formOpen=false` 时 `formError` 是死信

- **Seen**: 1x
- **症状**: 管理记录项里删一个自定义项，服务端连不上时用户只看到一下 Toast，然后什么都没了：确认条消失、行还在、也没有「重试」按钮。
  错误其实写进了 `formError`，但报错区渲染条件带 `formOpen`，删除时表单是关的 → 那段 UI 根本没挂载。
- **根因**: 一个 `formError` 同时服务于「表单校验」与「删除失败」两种场景，而两块 UI 的生命周期不同（表单可关、确认条是原地展开的）。
  错误状态与展示载体生命周期不一致，就会出现「状态写了、用户看不见」。
- **判据**: ① 每个可失败动作配自己的错误状态（`formError` / `removeError` / `loadError`），展示块和该动作的载体同生共死；
  ② 失败必须**保留现场**（确认条不消失、行不消失），按钮文案就地变「重试删除」；
  ③ 用户可见的错误串要过滤 `Exception` / `java.` / 换行 / 超长，兜一句人话（`conflictErrText()` 同一条规矩）。
- **证据**: 2026-12-23 第 252 轮：停服后删「删除测试252」→ `r252-10-custom-delete-failed.png`
  「删除没成功：连接超时：局域网和组网都没连上…」+「取消 / 重试删除」，该行仍在；起服点「重试删除」→ `3 / 30`，
  服务端 `GET /custom-record-types` 回读只剩 3 项。
- **状态**: 已修复（`CustomRecords.kt` `removeError` + 确认条内红字）。

## L-423 模拟器默认时区是 GMT，正好把「UTC 串按本地时区显示」的 bug 掩掉；改时区要用 `cmd alarm set-timezone`

- **Seen**: 1x
- **症状**: 冲突卡时间原写法是 `.replace('T',' ').take(16)`，直接把服务端 UTC 串当墙钟显示。在默认 GMT 的模拟器上看是「03:25」（正确），
  换成 CST 就应该是「11:25」—— 不换时区根本测不出这个 bug。
- **根因**: emulator 默认 `persist.sys.timezone = GMT`，UTC 与本地时间恰好相等；`adb shell setprop persist.sys.timezone` 在无 root 的
  模拟器上直接失败（`Failed to set property …`），只有 `cmd alarm set-timezone Asia/Shanghai` 能改。
- **判据**: ① 任何「时间显示 / 时区换算」类改动，取证必须**切到 UTC+8 或 UTC-5 再拍**，别在 GMT 上验；
  ② 改时区用 `adb shell cmd alarm set-timezone Asia/Shanghai`（`date` 会立刻变 CST），`setprop` 只在有 root 时可用；
  ③ 拍完 `cmd alarm set-timezone GMT` 复原，并在同一次验收里记录「库里的 UTC 原值」与「界面上的本地值」两个数。
- **证据**: 2026-12-23 第 252 轮：同一冲突 `sync_conflict.created_at = 2026-12-23 03:25:27`，
  GMT 下显示 `r252-12-settings-bottom.png`「03:25」，切 CST 后 `r252-13-conflict-cards-tz8.png`「11:25」。
- **状态**: 已固化为手法（`Dates.utcTsToLocalText()` 同时修复）。

## L-424 「两边都已删除」这类组合可能根本造不出来——别为了凑证据去改服务端语义

- **Seen**: 1x
- **症状**: 冲突卡新增 `bothDeleted`（手机删了 + 服务器上也没了）分支，想真跑一条，结果怎么造都造不出：
  用过期 base 发 delete op，服务端先查行在不在，不在就直接 `already-deleted` 记 `applied`（幂等），**不落冲突**；
  用 upsert op 撞已删行落的是 `applied-then-deleted`，此时客户端不是删、`server_updated_at` 为 null —— 也不是这个组合。
- **根因**: 服务端把「删一条已经不存在的行」定义为幂等成功，这条语义是对的（弱网重发 / 家人先删过都该安静成功）；
  于是 `client_is_delete && !server_exists` 在协议层就没有产出路径，该分支只是给历史数据 / 未来协议变化兜底。
- **判据**: ① 分支造不出真实组合时，README 的 Not run 要写清「为什么造不出」，而不是写「已验证」；
  ② 不要为了凑证据去改服务端幂等语义（那会让重发删除变成报错）；
  ③ 代码里保留分支 + 明确文案，靠单测 / 代码审读保证，并在文档里标「代码层保证」。
- **证据**: 2026-12-23 第 252 轮：`r252conf.py` 对不存在的 `dy-r252-conflict-…` 发 delete op → `applied: [...] / conflicts: []`；
  `.verify\nas-data` 库 `sync_tombstone` 有该行、`GET /sync/conflicts` 活跃 0 条。README 第 252 轮 E 表第一条即此项。
- **状态**: 已固化（口径记入 README / LESSONS）。

## L-425 `rawQuery` 的占位符与实参个数必须逐条对齐——对不上是运行时崩，不是编译错

- **Seen**: 1x
- **症状**: 设置页一打开就 FATAL，`logcat -b crash` 指向
  `SyncStore.encAudit$one(SyncStore.kt:511)` → `SQLiteDatabase.rawQuery` → `IllegalArgumentException: Cannot bind argument #1`.
  同一份代码编译、装包、首页/用药页全都正常，只有进设置页才炸。
- **根因**: 审计里有 6 条 SQL，其中 5 条自己带占位符、1 条不带。我写了个局部 `one(sql, extra)`，把**所有**调用
  统一追加了一张表名数组，于是不带占位符的那条被塞进 8 个参数 → 绑定越界。Kotlin 的 `Array<String>` 拼接不会
  在编译期暴露这种「SQL 与参数不对应」的错误。
- **判据**: ① 多条 SQL 共用一个 helper 时，helper 只传递调用方给的参数，**不要**在 helper 里擅自追加公共参数；
  ② 每条 SQL 的占位符个数与实参数目要能一眼对上（宁可多写几个局部函数）；
  ③ 新增「设置页 / 冷路径」的查询后，必须**真的进那一页**跑一次 —— 编译通过 + 首页正常不能代替它。
- **证据**: 2026-12-23 第 253 轮：第一版 `encAudit` 装机后点「设置」直接回桌面，crash buffer 完整栈如上；
  改成 `count(sql, vararg a)` 后 `r253-10-settings-enc-audit.png` 正常显示诊断两行。
- **状态**: 已固化（helper 只传调用方参数 + 冷路径必跑）。

## L-426 `adb shell cat` + PowerShell `>` 会把二进制库写坏；取 sqlite 必须 `exec-out` + `cmd` 重定向

- **Seen**: 1x
- **症状**: `adb shell run-as <pkg> cat databases/pregnancyjournal.db > r253db.db` 得到的文件比原库多 116 字节，
  `sqlite3` 打开报 `database disk image is malformed`，`PRAGMA table_info` 都跑不过。
- **根因**: PowerShell 把原生命令的 stdout 当作**文本行**接住再写盘，换行/编码都会被改写；adb 的 `shell` 通道本身
  还有 pty 会做 CRLF 转换。两者叠加，二进制就不是原样了。R251 那次能用纯属文件小 + 恰好没踩到差异。
- **判据**: ① 取库固定用 `adb exec-out run-as ... cat ...`（raw 通道）并让 `cmd /c "… > file"` 做重定向；
  ② 落盘后先比字节数（`Get-Item` 与 `ls -l` 对齐）再交给 sqlite；③ 库里有 WAL 时先 `am force-stop` 再取。
- **证据**: 2026-12-23 第 253 轮：同一库 `233588` vs `233472` 字节、sqlite3 报 malformed；换 `exec-out` 后 233472 字节，
  `select count(*) from sync_row` = 255。
- **状态**: 已固化为手法（脚本 `r253final.py` 即按此取库）。

## L-427 服务端会把「空提醒时间」补成默认 08:00——所以「未设置提醒时间」在真机永远走不到

- **Seen**: 1x
- **症状**: App 按网页端 `doseScheduleText` 实现了「提醒时间为空 → 显示『未设置提醒时间』」，想真跑一条验证，
  用 API 建方案时传 `reminder_times: []`，`GET /dose-today` 回来却是 `["08:00"]`，界面自然显示 `08:00`。
- **根因**: `routes/dose-plan.js` 的 `normReminderTimes()` 末尾是 `times.length ? times : dosePlan.DEFAULT_TIMES`，
  即空数组会被写成默认时段；网页端那条空分支同样走不到，属于纯防御代码。
- **判据**: ① 对齐前端工具函数时，先看**服务端归一化**会不会让某个分支失去产出路径；② 失去路径的分支要写进
  README 的 Not run 并说明原因，不能标「已验证」；③ 不要为了凑证据去改服务端的默认值（那会让「不设提醒」变成不问自答）。
- **证据**: 2026-12-23 第 253 轮：`r253plan.py` 建 `钙片（一三五）` 传 `[]` → 响应 `reminder_times: ["08:00"]`，
  App 副标题 `08:00 · 每周一、周三、周五 · 饭后吃`（`r253-03-dose-plan-top.png`）。
- **状态**: 已固化（README 第 253 轮 E 表第一条）。

## L-428 `weekdays` 在同步 payload 里可能是 JSON 字符串而非数组——解析要两种都认

- **Seen**: 1x
- **症状**: 今日卡副标题显示「08:00 · **每周指定** · 饭后吃」，可同一行在方案卡 meta 上明明写着「🔁 每周一、周三、周五」。
- **根因**: 同一个 `sync_row.payload` 里，`weekdays` 落的是 `"[1,3,5]"`（字符串）；方案卡用的是
  `jsonArrayOrNull(d.str("weekdays"))`（认字符串），而我给今日卡新写的 `weekdaysOf()` 只用了 `optJSONArray()`（只认数组），
  于是拿到空列表 → 回退成「每周指定」。
- **判据**: ① 同一字段的解析必须**只有一处**，或至少共用同一个兼容函数；② 新写解析函数时先 `dump` 一条真实 payload
  看它是数组还是字符串（服务端 serialize 与本地重建两条路径的形态可能不同）；
  ③ 界面出现「同一数据两处文案不一致」时，第一嫌疑是解析函数不同源，不是数据本身。
- **证据**: 2026-12-23 第 253 轮：修前 dump「…08:00 · 每周指定 · 饭后吃」；`weekdaysOf()` 加上
  `jsonArrayOrNull(d.str("weekdays"))` 回退后 dump 变「08:00 · 每周一、周三、周五 · 饭后吃」。
- **状态**: 已固化（`weekdaysOf()` 两种形态都认）。

## L-429 判断「没连上」要看 httpCode，不能看异常 message——英文代理串会直接露给用户

- **Seen**: 1x
- **症状**: 断网时今日用药失败条写成「没读到 NAS 上的今日用药：**SOCKS server general failure**，下面按最近一次结果显示」。
- **根因**: `ApiClient` 把 IO 错误统一包成 `ApiException(msg, httpCode = 0)`，`msg` 是底层英文原始串；
  我先按 `IOException` / 类名过滤，结果这条不是裸 IOException、message 里也没有 `Exception` 字样，一路放行到界面。
- **判据**: ① 传输层失败的唯一可靠判据是 `ApiException.httpCode == 0`（或裸 `IOException`）；
  ② 业务原因只放行「含中文且 ≤60 字」的 message，其余一律替换成人话；
  ③ 新写的错误文案必须**断网真跑一次**看它长什么样，不要只看代码分支。
- **证据**: 2026-12-23 第 253 轮：修前 dump `SOCKS server general failure`；按 `httpCode == 0` 分流后 dump
  「连接超时：局域网和组网都没连上」（`r253-06-dose-retry-offline.png`）。
- **状态**: 已固化（`DoseToday.errText()`）。

## L-430 加密审计不能用 `key_version = 0` 判「明文遗留」——空字段行会全成误报

- **Seen**: 1x
- **症状**: 设置页红字报「9 条敏感行仍是明文（迁移没跑完，下次启动会重封）」，可每次启动重封都是 0 条，
  库里的 9 行也查不出任何明文内容。
- **根因**: 「没有密文」≠「有明文」。这 9 行（daily_record 5 / custom_checkup 3 / prenatal_checkup 1）的敏感字段
  本来就是 `""` 或 `null`，`sealRowPayload()` 没有东西可封、自然不落密文，于是 `key_version` 保持 0。
  第一版 SQL 只按 `key_version = 0 AND table_name IN (敏感表)` 数，把这些空行全算成漏封。
- **判据**: ① 审计口径要按「字段存在 **且值非空** 且不是 `enc1:`」逐字段拼条件（字符串看引号内非空，
  数字排除 `null` 与带引号的密文串）；② 报警数字必须能被「再跑一次迁移 → 仍是这个数」解释，否则就是口径错；
  ③ 空值/缺字段的行不算漏封，也不能因为「看起来是 0」就去重封（`seal("")` 会造出一堆无意义密文）。
- **证据**: 2026-12-23 第 253 轮：`r253db2.py` 逐字段打出 9 行的值是 `<空>`；改口径后设置页红字消失，
  只剩「密钥第 1 版 · 密文行 63 条 · 待发 op 密文 0 / 明文 0 条」。
- **状态**: 已固化（`encAudit()` 按字段类型拼条件）。

## L-431 「丢掉这条改动」只删 op 不清 `dirty`，等于把这一行做成孤儿

- **Seen**: 1x
- **症状**: 用户对一条被 NAS 拒收的改动点了「丢掉这条改动」（两步确认），设置页失败条确实消失、
  `outbox` 也空了；但该行的值永远停在手机那份脏值，之后不管「立即同步」多少次、甚至重建后全量拉，
  都回不到 NAS 上的版本 —— 而且界面上没有任何报错。
- **根因**: `discardOp()` 只做 `DELETE FROM outbox WHERE op_id = ?`。第 246 轮起「`dirty = 1` 的行**永不允**被 pull 覆盖」
  （这是为了保住本地未提交的改动），于是这行既不在 outbox 里（不会重推）又被 `dirty` 挡着（不会被拉回）——
  两侧都不认它，永久孤儿。
- **判据**: ① 「放弃一条本地改动」是一个**两处状态**的动作（op + 行标记），必须在同一事务里成对处理；
  ② 判「还要不要保留 dirty」看的是**这一行**：同表还有别的 pending/error op 或存在 conflict 才保留，
  否则清 0；③ 收尾必须能回答「丢掉之后这行会怎样」——正确答案是「下次同步回到 NAS 版本」，
  做不到就是有洞。
- **证据**: 2026-12-23 第 254 轮：断网在首页记一笔（8 → 13 次）→ 拉库把 op 标 `state='error'` → 重装库 →
  设置页「没传上 NAS 的改动（1）」→ 两步丢掉 → 拉库 `outbox 0` 且 `dirty 0` → 联网同步首页回「今日 10 次」
  （`r254-09…` / `r254-10…` / `r254-12-fetal-back-to-nas.png`）。修复前同样场景 `dirty` 仍是 1。
- **状态**: 已固化（`discardOp()` 同事务清 dirty）。

## L-432 判读改成「无效值按没填」之后，展示层必须同口径——服务端不校验的列会写出负数

- **Seen**: 1x
- **症状**: 首页宫缩卡的判读已经正确显示「持续已达 30 秒」（说明它把 `interval = -5` 当没填），
  可同一张卡的详情行写着「今日 2 次 · 持续 40 秒 · 间隔 -5 分」——用户看到的是一条「负间隔」的记录。
- **根因**: 判读（`Clinical.judgeContraction`）和详情摘要（`ToolRow` 的 `durationText`）是两条独立代码路径，
  前者本轮改成「> 0 才算填了」，后者还是 `itv != null && itv != 0.0`。而 `/api/v1/daily-records`
  **不校验** `contraction_interval`/`contraction_duration`：`POST` 带 `-5` 直接 `200` 存库。
- **判据**: ① 一个字段有「有效 / 无效」两套语义时，判读、摘要、预览、保存校验四处必须同一判据，
  改一处就要把其余三处一起搜（`grep 间隔` / `grep trimNumber`）；② 别假设服务端会挡脏值 ——
  真发一次 `interval: -5` 看它回什么，比读代码快；③ 无效值走「不显示」而不是「显示 0」，
  否则用户会把 0 当真值。
- **证据**: 2026-12-23 第 254 轮：API 写 `contraction_duration=40 / interval=-5` 回 `200` 并原样落库；
  旧包 `r254-05-contraction-neg-interval.png` 详情「间隔 -5 分」，改 `> 0` 后
  `r254-06-contraction-neg-fixed.png` 详情只留「持续 40 秒」、判读不变。
- **状态**: 已固化（TodayScreen 详情 + QuickLog 的 `describeExisting`/`entryPreview` 全改 `> 0`）；
  服务端补校验记在 README「服务端配合待办」。

## L-433 「数字转 Int 再用」会把 8.5 次胎动截成 8 次，掉进更严重的那一档

- **Seen**: 1x
- **症状**: 上游按严格十进制解析（`8.5` 是合法值、`Boolean`/科学计数不是），
  App 在把 `daily_record.fetal_movement_count` 交给判读前做了 `.toInt()`；
  8.5 次被截成 8，从「正常」掉到「偏少」，而页面上仍显示「今日 8.5 次」—— 判读与展示自相矛盾。
- **根因**: 判读函数的入参被写成 `Int?`/`Double?` 的窄类型，调用点为了匹配签名做了有损转换；
  上游 `clinical-standards.ts` 的 `judgeFetalMovement(count: Any, …)` 本来就是 `Any`，
  宽类型 + 内部 `n()` 才是它的原意。
- **判据**: ① 判读/校验类纯函数的入参用 `Any?`（或显式 `Double?`），**调用点不得做 `.toInt()`/`.roundToInt()`**；
  ② 展示用的格式化与判读用的解析要分开（展示保留小数，判读用原始值）；
  ③ 数值解析必须拒绝布尔、数组、空白、十六进制、科学计数、`Infinity` —— 手写 `toDoubleOrNull()`
  会放过 `"1e3"`、`"0x10"`、`true`。
- **证据**: 2026-12-23 第 254 轮：`Clinical.strictNumber()` 正则 `^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$` +
  `is Boolean -> null`；`TodayScreen` 的 `fmJudge`/`ctJudge` 去掉 `.toInt()`；
  真跑 12 小时档 35 / 18 / 8 与 2 小时档 8+120 分钟四档文案与上游逐字一致
  （`r254-01…` ~ `r254-04…`）。
- **状态**: 已固化（`Clinical.kt` 整文件重写 + `SOURCE` 常量记出处）。

## L-434 淘汰缓存只判「不在 outbox」不判 `dirty`，会把 `discard` 之后的孤儿行当垃圾清掉

- **Seen**: 1x
- **症状**: 第 254 轮修好「点丢掉这条改动后 `dirty` 仍是 1」，第 255 轮把同一条路径的另一端补上时才发现：
  缓存淘汰（`evictSyncedRows()`）的 WHERE 只写了 `server_updated_at 非空且不在 outbox/conflict`。
  一次「丢掉这条改动」之后，该行 `dirty=1`、无 op，正好落进「可清」条件 —— 清完从 NAS 也拉不回来
  （pull 见 `dirty=1` 就冻结），用户那天的记录凭空消失。
- **根因**: 「已同步」在同一份代码里有两套判据：淘汰看 outbox，pull 看 `dirty`。两套判据不一致时，
  中间态（`dirty=1` 无 op）在一处算垃圾、在另一处算宝贝。
- **判据**: ① 只要代码里出现「这行能不能被覆盖/清掉」的判断，就列一张真值表：`dirty` / 在不在 outbox /
  有没有 conflict / 有没有 `server_updated_at`，四个维度只能有一个函数说了算；
  ② 淘汰的 WHERE 必须**先排除 `dirty`**，再加 `不 dirty` 的 `COALESCE(dirty,0)=0`（老库这列可能为 NULL）；
  ③ 清完之后立刻拉一次库核对「本该活的还在」，别只看 UI 的「已清理：1 条」。
- **证据**: 2026-12-23 第 255 轮：注入 `r255-dirty-noid`（`dirty=1`、无 op、`server_updated_at=2025-01-05`）与
  `r255-clean`（`dirty=0`，同日期）→ 点「立即检查并清理缓存」→ UI「已清理：已同步行 1 条（diary 1，30 天前）」
  （`r255-15-evict-audit.png`），拉库复核 `r255-clean` 消失、`r255-dirty-noid` 仍在，
  `dirty 但无 op 的行` 只剩它。
- **状态**: 已固化（`evictSyncedRows()` WHERE 补 `COALESCE(dirty,0) = 0`）。

## L-435 坏日期宁可显示「产后第 —」并给出路，也不要替用户编一个天数

- **Seen**: 1x
- **症状**: 分娩日期存储值坏掉（`2026-02-30`、`0099` 年回卷、带时间后缀）时，App 的 `parseDate()` 用
  `take(10)` 宽容解析，算不出就退化成「产后第 0 天 / 还有 42 天」，首页 hero、月子页 hero、入口卡
  三处还各写各的；而服务端 `countdown()` 这种情况返回 `null` —— 两端对同一条记录给出不同结论。
- **根因**: 日期解析只有「成功 / 失败」两种结果，但失败被静默转成了「默认值」；且同一条坏值在四个
  展示出口（首页 hero、入口卡副行、月子页 hero、今日卡）各自兜底，文案互不相同。
- **判据**: ① 解析函数失败必须返回 `null`，**永远不要**给日期类字段兜默认值（默认值会进倒计时、进历史行）；
  ② 一个坏值在 UI 的每个出口都要有**同一句话 + 同一条出路**（「分娩日期读不出来 → 重新填写分娩日期」），
  并把编辑区自动展开，别让用户自己去找入口；③ 坏值下明细行也标「第 — 天」，不能只修 hero 不修列表；
  ④ 拿服务端同名字段当参照：它是 `null` 你也必须是 `null`。
- **证据**: 2026-12-23 第 255 轮：本地改成 `2026-02-30`（飞行模式启动，避免 pull 立刻覆盖）→
  首页「产后第 — · 分娩日期读不出来，去月子页重新填写 · 2026-02-30」（`r255-11-home-bad-delivery.png`）、
  入口卡「分娩日期读不出来，去月子页重新填写才能算天数」（`r255-12-home-entry-bad.png`）、
  月子页警示卡「存到的值是「2026-02-30」…月子天数和倒计时先不算」+ 自动展开编辑、
  历史行「第 — 天」（`r255-13-postpartum-bad-card.png`）；联网同步后 pull 覆盖回 `2026-12-08` → 回「产后第 16」
  （`r255-14-healed-after-sync.png`）。
- **状态**: 已固化（`Dates.strictDay()` + `Postpartum.dayIndex()` 返 null + 四处分支文案）。

## L-436 审计写进 meta 却不收口，等于给自己埋一个只会长不会瘦的表

- **Seen**: 1x
- **症状**: 缓存清理每次写一条 `meta` 审计（`evict:<时间>`），行数随清理次数线性涨；
  更要紧的是设置页根本没有出口显示它 —— 用户在设备上看不到「刚才清了什么」，审计只有开发者能读。
- **根因**: 写审计和读审计是两拨人写的：写入侧只保证「留痕」，没人负责「有界」和「可见」。
- **判据**: ① 任何 append-only 的本地审计都要**同时**给出上限和读取口（本轮 `EVICT_AUDIT_KEEP = 40`，
  `pruneEvictAudit()` 用 GLOB `evict:[0-9]{4}-*` 按时间序只留最近 40 条）；② 设置页必须有「最近清理记录」
  这类区域（显示最近 5 条），否则等于没审计；③ 验证要**先灌超量再写一条**，看键数是否被裁到上限 ——
  只灌不写，裁剪分支根本没执行。
- **证据**: 2026-12-23 第 255 轮：灌 45 条假 `evict:2025-01-*`（+真实 1 条 = 46）→ 触发一次清理 →
  `select count(*) … glob 'evict:…'` = **40**；设置页「最近清理记录（只留最近 40 条）」列出 rebuild 与手动清理两条
  （`r255-08-settings-audit.png`、`r255-15-evict-audit.png`）。
- **状态**: 已固化（`writeEvictAudit` + `pruneEvictAudit` + `SettingsAudit` 列表）。

## L-437 模拟器边上：多设备在线必须 `-s`，滑杆从左缘起手会被系统返回手势吃掉

- **Seen**: 1x
- **症状**: ① `adb exec-out run-as …` 报 `error: more than one device/emulator` —— 真机 `c21ca956` 与
  `emulator-5554` 同时在 `adb devices` 里，不带 `-s` 的命令要么报错，要么（更糟）打到真机上。
  ② 想用滑动设定月子页疼痛滑杆，`input swipe 70 1060 400 1060` 直接把 App 退到桌面。
- **根因**: ① adb 在多设备时没有默认设备；② `70px` 落在屏幕左缘的**返回手势热区**，系统优先把手势吃掉。
- **判据**: ① 只要 `tools\verify` 里可能连真机（真机连的是真实 NAS），所有 `adb` 命令一律显式
  `-s emulator-5554`，包括 `exec-out`/`push`/`shell`；② 滑杆类控件从 ≥120px 处按下并拖到目标位置，
  或干脆改用「点击轨道定位」；③ 触及边缘的自动化动作做完先 `dump` 一次确认还在原页面。
- **证据**: 2026-12-23 第 255 轮：`adb devices` 列出两台；不带 `-s` 的 `exec-out` 报 `more than one device/emulator`
  且 `r255.db` 被写成一段错误文本；`input swipe 70 …` 后 `dump` 出来的是桌面（`搜索 / 孕程记 / Chrome`）。
- **状态**: 已固化（本轮所有 adb 命令带 `-s emulator-5554`；脚本 `r255edit.py` 改为按标签定位而不是拖滑杆）。

## L-438 模拟器默认是蜂窝网时，`Endpoints` 会把 `10.0.2.2` 整条剔除，看起来像「服务端没收到请求」

- **Seen**: 1x
- **症状**: 隔离服务端起在 host 的 `7801`，模拟器里 `nc`/`ping 10.0.2.2` 都通，但 App 每次同步都报
  「局域网和组网都没连上」，`PjApi` 只有一行「线路失败 组网 http://100.64.7.5:7801 · SocketTimeoutException」，
  服务端日志里除手工签名请求外**没有任何来自 App 的请求**；设置页累计「网络失败 70 次」。
- **根因**: `emulator-5554` 的默认网络是 `CELLULAR`（`eth0 10.0.2.15`，路由 `0.0.0.0/0 -> 10.0.2.2`），
  `Endpoints.candidates()` 里 `lanLikely = !cellular` 的推断为 false，于是
  `isPrivateLanBase()`（`10.x`/`127.x`/`192.168.x`…）把局域网候选**从列表里删掉**（不是排后），
  只剩组网那条真不通的地址 —— 通的那条根本没被尝试。
- **判据**: ① 在模拟器上验同步，先 `dumpsys connectivity | grep 'Active default'` 看 `ni{MOBILE…}` 还是 `WIFI`；
  ② 要打通就用 `adb -s emulator-5554 reverse tcp:7801 tcp:7801` + 把 `tailnet_base` 指到 `http://127.0.0.1:7801`
  （`withoutPrivateLan.isEmpty()` 时会保留全部候选，loopback 才活下来）—— 这是**验证手法**，不是改产品逻辑；
  ③ 别用 `svc wifi enable` / `cmd wifi connect-network AndroidWifi` 硬连：AVD 里 `wlan0` 常年 `NO-CARRIER`。
- **证据**: 2026-12-23 第 256 轮：改前后对比 —— 改前 `round done: pushed=0 pulled=0 err=连接超时：局域网和组网都没连上`；
  改后 `round done: pushed=0 pulled=1 err=null`，服务端立刻出现 `GET /dashboard 200`、`POST /custom-record-types 200`、
  `PUT /checkups/cs_001/result 200`。
- **状态**: 已固化（README 第 256 轮 D/G 记录；真实设备 Wi-Fi 下 `lanLikely=true` 不受影响）。

## L-439 按码点校验不等于按字数校验：`String.length` 会把 emoji 名字砍半

- **Seen**: 1x
- **症状**: 自定义记录项名称上限 16，网页按「字」（码点）算，Kotlin 侧用 `length` 会把 `👶🏻`（4 个 UTF-16 单元）
  算成 4 个字 —— 同一个名字在网页能存、在 App 被拒；反过来服务器收到的名称也可能被 App 截断。
- **根因**: `String.length` 数的是 UTF-16 code unit，不是用户眼里的「字」；且输入框 `maxLength` 也按同一单位截。
- **判据**: ① 任何「最多 N 个字」的校验一律走 `codePointCount(0, length)`；② `maxLength` 与校验口径必须同一函数，
  否则会出现「填得进但存不了」；③ 控制字符 / 零宽 / 方向符（`\u0000-\u001f`、`\u200b-\u200f`、`\u202a-\u202e`、`\ufeff`）
  一律拒收 —— 它们会让「看起来同名」变成「实际不同名」。
- **证据**: 2026-12-23 第 256 轮：`Water` 与 `water` 撞名被拦（「已经有同名的自定义记录项「water」了」，`r256-16-custom-dup.png`）；
  16 字上限生效（第 17 个字符进不去，`r256-17-custom-long.png`）。
- **状态**: 已固化（`CustomRecords.cpLen()` / `nameKey()` / `BAD_CHAR_RE`）。

## L-440 「保存被拦」的校验要按行报错并指名，否则用户只看到按钮没反应

- **Seen**: 1x
- **症状**: 产检「检查结果」里加了数值行只填名称、点保存 —— 如果只弹一句「请检查输入」，用户不知道是哪一行错了；
  而网页是逐条报「「血红蛋白」还没填有效数值」。
- **根因**: 多行表单的校验结果是「一组错误」，用单条 toast 表达会丢掉行号/名称信息；且「全空行跳过」和
  「缺字段」必须分开判：前者静默，后者必须指名。
- **判据**: ① 逐行校验，错误就地显示在该行下方，文案带上这一行的名称（`「${name}」还没填有效数值`）；
  ② 全空行直接跳过，不报错；③ 保存失败时不要关弹窗、不要清输入 —— 用户要能就地改。
- **证据**: 2026-12-23 第 256 轮：`r256-12-checkup-validate.png`（行内红字「「Hemoglobin」还没填有效数值」，
  弹窗保持打开、输入保留）；补齐数值后才 `PUT /checkups/cs_001/result 200`。
- **状态**: 已固化（`CheckupResultDialog` 的逐行校验 + `CkField` 行内提示）。

## L-441 签名被拒（时钟偏差）不该让用户去设置页点一次同步 —— 在网络层原地校准重试

- **Seen**: 1x
- **症状**: 手机时钟漂了几百毫秒以上时，REST 签名被 NAS 判 `sigFail`，`callRaw` 直接把整条线路判死，
  界面表现是「同步失败」，用户点「立即同步」再点一次又能过 —— 因为他刚好触发了重新校时。
- **根因**: 校准与请求是两件事：重校准只在启动/手动同步时做，而单条业务请求拿到 `sigFail` 时没有触发校准的路径。
- **判据**: ① `sigFail` 是可重试类错误（不是业务错），应在同一线路**原地重校准后重试一次**并加单次闸门（`sigRetried`）；
  ② 流式上传（body 已被消费）不能重试 —— 宁可失败，也不要写半截；③ 其它 `IOException` 仍按「换下一条线路」处理。
- **证据**: 代码层（第 256 轮 `ApiClient.callRaw` 改 `retry@ while`）；**现场未造出**：模拟器无 root 改不了系统时间，
  造不出偏差超阈的签名，已记 README「Not run」。
- **状态**: 已固化（代码 + 单测入口留待能改时钟的环境补跑）。

## L-442 `adb shell input text` 遇空格只打第一个词；关弹窗别用 BACK

- **Seen**: 1x
- **症状**: ① `input text 'All normal recheck'` 只进了 `All`；② 在「管理记录项」里按 `keyevent 4`（BACK），
  不是关掉内嵌表单，而是把整个弹窗退出、再落到桌面并误开了别的 App。
- **根因**: ① `input text` 的参数在 shell 侧按空格切分，空格必须用 `keyevent 62`（KEYCODE_SPACE）单独发；
  ② `BACK` 是系统级返回，非全屏 Composable 弹窗没有拦截它，会被一路传给 Activity/Launcher。
- **判据**: ① 需要空格的文本：逐词 `input keyevent 62` + `input text`；② 自动化关弹窗点弹窗自己的
  「取消 / 关闭 / ✕」，别用 `keyevent 4`；③ 关完先 `dump` 一次确认还在原页面，再继续下一步。
- **证据**: 2026-12-23 第 256 轮：正文只剩 `All` → 逐词补齐为 `All normal recheck in 2 weeks`；
  `keyevent 4` 之后 `dump` 出的是 YouTube Music 首页（`youtube.music` 被 monkey 意外拉起）。
- **状态**: 已固化（本轮所有输入与导航按此执行）。

## L-443 PhotoPicker 的 content:// 只能稳定开一次流 —— 「先问长度再开流」的老写法必然失败

- **Seen**: 1x
- **症状**: 日记插图 >5MB 那条路径，`catch` 里只有一句「读不到这张图片」，服务端一条请求都没收到；
  同一份 13.9MB 文件在相册上传里却完全正常。
- **根因**: `ActivityResultContracts.GetContent()` 走系统照片选择器时，`openAssetFileDescriptor().length`
  常常给 `UNKNOWN_LENGTH`，旧代码据此判「读不到」；而一旦第一次 `openInputStream` 被消费/关闭，
  再开第二次会直接返回 `null`（`ImageShrink` 在「压缩阶段取 bounds」时正好是第二次开）。
  两级空流都汇成同一句中文，日志里分不出来。
- **判据**: 处理 picker `content://` 时**只开一次流**，把字节读进内存（配 200MB 保护线），
  之后 bounds / 像素 / EXIF 全部从 `ByteArrayInputStream` 来；需要区分「哪一级失败」就给两级不同文案。
- **证据**: 2026-12-23 第 257–258 轮：`Log.w` 打出 `插入图片失败：IllegalStateException: 读不到这张图片（压缩阶段取不到流）`，
  改成字节路径后 13.9MB → 3,214,086 B 上传成功（`r257-49`），456KB 小图直传成功（`r257-50`）。
- **状态**: 已固化（`ImageShrink.shrinkBytes` + `DiaryEditor` 一次性读字节）。

## L-444 真跑截图前必须 `KEYCODE_WAKEUP`，否则 tap 落在「已熄灭的屏」上

- **Seen**: 1x
- **症状**: 自动化流程连续「miss」（`写日记` / `图片` / `完成` 都找不到），`dump` 出来的却是首页，
  看起来像 App 崩溃或页面跳飞；实际上一条异常栈都没有。
- **根因**: 模拟器息屏后第一次 tap 只负责亮屏，不产生点击事件；脚本没有唤醒就直接点底栏，页面自然不动。
- **判据**: 每段自动化开始前 `adb shell input keyevent KEYCODE_WAKEUP`；`dump` 结果与预期不符时，
  先看 `logcat` 有没有 FATAL —— 没有 FATAL 就优先怀疑「没点中」而不是「崩了」。
- **证据**: 2026-12-23 第 257 轮：同一套步骤先 4 次 miss、唤醒后一次全过。
- **状态**: 已固化。

## L-445 Compose 里「点一下重算」，别只翻转状态标志 —— LaunchedEffect 的 key 没变就不会重跑

- **Seen**: 1x
- **症状**: HCG 手改后出现「按日期重算」链接，点了完全没反应；`hcgWeeksTouched` 确实被置回 `false` 了。
- **根因**: 自动值由 `LaunchedEffect(dateStr, autoAge)` 写入；`autoAge` 是 `remember` 出来的稳定值，
  翻转 `touched` 不会改变 key，effect 不重跑，输入框还是手改值。
- **判据**: 「恢复默认值 / 重算」这类动作直接在 `onClick` 里写回目标值（`hcgWeeks = hcgWeekText(aw, ad)`），
  不要指望 `LaunchedEffect` 代劳；effect 只负责「日期变了」这种外部变化。
- **证据**: 2026-12-23 第 257 轮：改成直写后复验「已自动填入 26.6 周」、输入框 26.6（`r257-43`）。
- **状态**: 已固化。

## L-446 HttpURLConnection 收 gzip：不能信 `contentLength`，要靠响应头自己解压

- **Seen**: 1x
- **症状**: 服务端设备端口已经支持 JSON 响应 gzip，但 App 一直吃不到（随手写死 `Accept-Encoding: identity`）。
- **根因**: 早先为了「原始字节长度与 ETag 语义」在四个口统一锁 `identity`；JSON 口（`callRaw`）也被连带锁住，
  sync/pull 这类几十 KB 的文本一直明文下行。
- **判据**: 只有 JSON 口改发 `gzip`，并按 `Content-Encoding` 用 `GZIPInputStream` 解压；
  **压缩后 `Content-Length` 是压缩体长度**，正文长度只能读出来才知道，别用它算字符数。
  文件 / 二进制三口保持 `identity`（条件请求与长度校验依赖原始字节）。
- **证据**: 2026-12-23 第 258 轮：App 日志 `gzip 响应解压完成：10113 字符`；上游实测同一条 `/sync/pull?limit=500`
  49,376 B → 8,421 B（-83%，P3-122）。
- **状态**: 已固化（`ApiClient.readMaybeGzip`）。

## L-447 `ApiException(httpCode == 0)` 属于「网络没通」，不是「NAS 挂了」

- **Seen**: 1x
- **症状**: 飞行模式下打开孕周详情，页面写「NAS 那边暂时不可用（服务重启或磁盘忙）」——用户该做的是
  打开网络，却被引导去等 NAS 重启；等了十分钟也不动。
- **根因**: 分档器把 `httpCode == 0`（两条线路都连不上、一个响应都没有）判进了 `ServerDown`。
  `isRetryableTransport()` 认它「可重试」是对的，但「谁的问题」必须算网络这一侧。
- **判据**: `httpCode == 0` → `Offline`；只有真拿到 5xx / 429 / 服务端 `retryable` 才是 `ServerDown`。
  档位决定文案与按钮去处：`Auth` 档给「去设置页」，其它档给「重试」。
- **证据**: 2026-12-23 第 259 轮，飞行模式前后两次截图（`r259-03-weekly-offline.png` 错档 →
  `r259-13-weekly-offline.png` 正确「连不上 NAS…联网后会自动补上」）。
- **状态**: 已固化（`net/Errors.kt`）。

## L-448 按档位拼错误文案，拼接点必须自带句号

- **Seen**: 1x
- **症状**: 运动指南卡片出现「…联网后会自动补上下面先展示最保守的孕早期内容」，两句黏成一句。
- **根因**: `failHintOf()` 返回的是**不带结尾标点**的一句话，调用处直接 `+ "下面…"`。
- **判据**: 公共文案函数统一不带标点，由**拼接处**补「。」；调用处多写一个标点，比在每个分支里各写一遍稳。
- **证据**: 2026-12-23 第 259 轮 `r259-07-ex-offline.png`（修前）与修后重拍。
- **状态**: 已固化（`ExerciseGuide.exCardOf` 的 `desc` 拼接）。

## L-449 造 5xx/4xx 现场别动服务端：起故障桩，且四个地址键要一起改

- **Seen**: 1x
- **症状**: 想验「4xx 与 5xx 文案分档」，改了 `base_url` 指向 7802 的故障桩，App 却仍然从真服务端拉到了
  355 行数据（`pulled=355 err=null`），一档都造不出来。
- **根因**: 客户端线路选择先试 `tailnet_base`（`http://127.0.0.1:7801`），而 `adb reverse tcp:7801` 让
  `127.0.0.1:7801` 直通宿主真服务端 —— 只改 `base_url` 等于没改。
- **判据**: 改 prefs 造现场时，`base_url` / `lan_base` / `tailnet_base` / `last_good_base` **四个键一起改**；
  验「无档案 + 失败」这类页面前，先把本地库删掉（`run-as rm databases/pregnancyjournal.db`），
  否则 `hasProfile == true` 只会显示缓存态，永远进不了错误态。
- **证据**: 2026-12-23 第 259 轮，`.verify/<round>stub.py` + `.verify/<round>-stub.tsv`（500/400/403 三档切换）。
- **状态**: 已固化（取证件脚本 `r259go.py` + 桩脚本留在 `.verify`）。

## L-450 飞行模式关不掉 `adb reverse`，断网现场必须 `--remove-all`

- **Seen**: 1x
- **症状**: 想验统计页的「断网」档：开飞行模式、冷启 App、进统计页 —— 顶部**一条失败提示都没有**，
  像是没失败；同刻服务端日志里却有 `GET /daily-records/session-daily → 200`。
- **根因**: `adb reverse tcp:7801 tcp:7801` 是把宿主端口映射进模拟器的 **USB 调试通道**，不经过
  模拟器的网络栈，飞行模式关不掉它；而 App 的 `tailnet_base = http://127.0.0.1:7801` 正好命中这条通道。
  （另一条 `lan_base = http://10.0.2.2:7801` 才是被飞行模式掐断的那条。）
- **判据**: 造真断网：`adb reverse --remove-all`（或至少 `--remove tcp:7801` + `tcp:7802`）**并且**开飞行模式；
  只做其中一件，App 都还能拿到 200。验完记得 `adb reverse tcp:7801 tcp:7801` 加回去。
- **证据**: 2026-12-23 第 260 轮，断网前 `r260-09-stats-offline.png`（无失败条）vs 撤 reverse 后
  `r260-10-stats-offline.png`（「没连上 NAS…联网后会自动补」）。
- **状态**: 已固化（造现场清单里与「四个地址键一起改」并列）。

## L-451 页面顶部有条横幅时，旧坐标点会落到别的控件上

- **Seen**: 1x
- **症状**: 点 `(729,1420)` 想进记录页的「统计」子标签，结果 dump 出来是记录页列表（统计页根本没进），
  白等 5 秒又白 dump 一轮。
- **根因**: 记录页顶部多了一条「产检排期没取到，日历上的产检点可能不完整」横幅（服务端 4xx/5xx 时才有），
  整列内容整体下移 162px：统计标签从 `[729,1391]` 变成 `[729,1553]`。写死的坐标点到了别的行。
- **判据**: 每轮交互前先 `dump` 取**当次** bounds 再点；同一页面在「有横幅 / 无横幅」两种状态下坐标不通用，
  尤其造故障现场的轮次里，横幅是变量而不是常量。
- **证据**: 2026-12-23 第 260 轮，`r260-03-records.xml`（无横幅 `[729,1391]`）vs `r260-05-stats-500.xml`（有横幅 `[729,1553]`）。
- **状态**: 已固化（`r259go.py` 的 `tap_text` 按文本找坐标，别用裸 `input tap`）。

## L-452 失败只留一个 boolean，就会把「该做什么」说错

- **Seen**: 2x（孕周详情/运动指南第 259 轮，统计页会话 + 冲突解决第 260 轮）
- **症状**: 统计页顶部永远写「胎动 / 宫缩会话未能读取，这两天按手填值画」；冲突卡永远写
  「服务端没有返回原因，稍后再试一次」—— 没网的人以为 NAS 挂了，4xx 的人反复点重试，配对失效的人没有出口。
- **根因**: `runCatching{}.getOrNull()` 把 `Throwable` 丢了，只剩 `repsFailed: Boolean`；`conflictErrText`
  只判了「是不是网络异常」，其余全落到兜底句。**信息在异常里，被自己吞掉了**。
- **判据**: 任何「失败态」都要把 `Throwable` 存下来（`repsErr`），统一用 `net/Errors.kt` 的
  `failKind()` / `failHintOf(kind, subject, detail)`；按钮也要跟着档位走（`Auth` → 「去设置页」，
  其余 → 「重试」），否则文案对了、动作还是错的。
- **证据**: 2026-12-23 第 260 轮，`r260-06-stats-500.png` / `r260-07-stats-4xx.png` / `r260-08-stats-auth.png`
  / `r260-10-stats-offline.png`；冲突侧 `r260-18-conf-400-err.png` / `r260-19-conf-500-err.png` / `r260-20-conf-auth-err.png`。
- **状态**: 已固化（统计页 `repsErr` + `StatsHeader(repsKind, repsDetail, onSettings)`；冲突 `conflictErrText` 按档位）。

## L-453 「没丢，联网后自动补上」只对 outbox 成立，不能套到直连写的路径上

- **Seen**: 1x
- **症状**: 产检页「标记完成 / 改计划日」失败时，如果照抄 `Throwable.failHint()`，会写
  「这条改动没丢，联网后会自动补上」—— 但这两条是**直连 API**（`PUT /checkup-schedule/:id/complete`），
  没网就是没写上去，也没有 outbox 队列替你补。用户信了这句话，就不会点重试，回头发现还是没勾上。
- **根因**: `failHint()` 是按「本地排队推送」设计的（outbox 里的 op 真的会补推）。同一个错误对象
  在两条语义完全不同的路径上用同一句文案。
- **判据**: 凡是「直连写」的失败，文案必须带「**这次「X」还没写上去**」+「点重试」；凡是「排队推送」的
  失败，才可以写「没丢，会补上」。同一份 `FailKind` 分档，动词要按路径换（`ckWriteHint` 就是这么来的）。
- **证据**: 2026-12-23 第 261 轮，`r261-14-write-500.png` / `r261-17-write-auth.png` / `r261-31-write-off.png`。
- **状态**: 已固化（`ui/CheckupPlan.kt` 的 `ckWriteHint(kind, subject, detail)`）。

## L-454 失败条放进 `LazyColumn` 第一项＝在滚动的页面里等于没显示

- **Seen**: 1x
- **症状**: 500 档点第 2 张卡的「标记完成」，请求确实发出（桩日志 `PUT …/cs_002/complete → 500`），
  但截图上根本没有失败条 —— 列表早已滚到卡片中部，失败条作为第一项在屏幕外。
- **根因**: 把「要一直看得见的东西」当成列表内容；`LazyColumn` 只保证可见项被组合，滚出去的不渲染。
- **判据**: 全局性提示（失败条/离线横幅）放在 `Column` 里、`LazyColumn` 用 `weight(1f)` 占剩余空间，
  不进滚动区；同时检查依赖「列表第几项」的偏移量（`head` 里的 `if (writeErr != null) 1 else 0` 要一起删）。
- **证据**: 2026-12-23 第 261 轮，反面 `r261-11-write-500.png`，修后 `r261-14-write-500.png`。
- **状态**: 已固化（`CheckupScreen` 的 `Column { CkWriteErrBar; LazyColumn(weight(1f)) }`）。

## L-455 隔离的行当场就被删了，再想「从 NAS 重拉」就没有时间点可退游标

- **Seen**: 1x
- **症状**: 点「从 NAS 重拉这几行」后，告警清零、Toast 说「正在从 NAS 重拉」，但那行日记**没有回来**
  （`sync_row` 29 → 28），再等几轮同步也不会回来。
- **根因**: `quarantineUnreadable()` 在隔离那一刻就把行删了；`dropUnreadableRows()` 事后去读
  `server_updated_at` 已经读不到 → 拿不到时间点 → `since` 不后退 → 增量 pull 用
  `updated_at >= since` 永远送不下这条旧行。而 `enc_unread` 标记照样被清掉，看起来"处理好了"。
- **判据**: 任何「先删本地、再指望 pull 补回来」的路径，**必须在删之前把该行的时间点/业务键写进 meta**；
  补回来的动作要显式退游标（`META_SINCE` 退到该行 `server_updated_at`），不能只依赖下一轮增量。
  另注意新 meta 键别用 `enc_unread:` 前缀，否则会被 `unreadableCount()`/清理逻辑的 `LIKE 'enc_unread%'` 误计。
- **证据**: 2026-12-23 第 261 轮，修复前 `r261-db3.db`（28 行、`since=10:25:53`），修复后 `r261-db7.db`
  （29 行、`unread_ts:diary_entry|193a9db8…=2026-12-18 09:55:32`、点重拉后两键清空）。
- **状态**: 已固化（`SyncStore.quarantineUnreadable` 写 `META_UNREAD_TS_PREFIX` + `dropUnreadableRows` 退游标）。

## L-456 故障桩读的是固定文件名，副本改了不生效

- **Seen**: 1x
- **症状**: 把新档位写进 `.verify/<round>-stub.tsv`，桩还在回上一档（500）—— 以为桩没热加载。
- **根因**: `.verify/<round>stub.py` 每请求现读的是**硬编码**的 `.verify/<round>-stub.tsv`；`r261-stub.tsv` 只是
  自己另存的副本，桩从来不读它。
- **判据**: 造故障只改桩真正读的那个文件，改完 `Get-Content` 回读确认；文件名以桩源码为准，不按轮次起新名。
- **证据**: 2026-12-23 第 261 轮，改 `r259-stub.tsv` 后 403/400 档立即生效（`r261-17-write-auth.png` / `r261-20-write-400.png`）。
- **状态**: 已固化（造现场清单第 ① 步写明「桩实读 `r259-stub.tsv`」）。


## L-457 用 `am force-stop` 拉库，App 进了 stopped state，重启后系统根本不投递 BOOT_COMPLETED

- **Seen**: 1x
- **症状**: 造好 outbox=1 后 `adb reboot`，开机完成、App 未打开，但 `outbox` 仍是 1、`logcat` 里
  **一行 `PjBoot` 都没有**——第一反应是「接收器没注册」或「补推代码没跑」。
- **根因**: 拉库前用 `am force-stop` 停 App（避免边写边拷），而 `force-stop` 会给包打上 **stopped state**；
  Android 对处于 stopped state 的包**不投递隐式广播**（含 `BOOT_COMPLETED`），直到用户手动启动一次。
  所以那一轮测到的是「系统没投递」，不是「我们没处理」。
- **判据**: 验开机补推一律用 `am kill`（只杀进程、不改 stopped flag）+ HOME 退到后台；只有确实要重置 App
  状态时才用 `force-stop`，且**验完必须启动一次 App 清掉 stopped state**。判别方法：`logcat -b all` 里搜
  `broadcast {…/BootSyncReceiver}`，没有 `am_proc_start … broadcast` 这一行就说明系统压根没投递。
- **证据**: 2026-12-23 第 262 轮，force-stop 那次 `r262-db4.db` outbox=1 且无 `PjBoot`；改 `am kill` 后
  `am_proc_start: [… broadcast {com.xiaoke799.pregnancyjournal/com.xiaoke799.pregnancyjournal.BootSyncReceiver}]`
  → `I PjBoot : 开机补推开始 action=android.intent.action.BOOT_COMPLETED` → 引擎在 8687ms 到点时仍在跑（接收器按时 `finish`），11s 左右 `pushed=1`。
- **状态**: 已固化（验开机补推的步骤写进本轮 README 第 C.6 条，含反证记录）。

## L-458 `adb reverse` 走的是 adb 传输，飞行模式也照样通——「断网」现场会被它骗过去

- **Seen**: 1x
- **症状**: `cmd connectivity airplane-mode enable` 之后 `Active default network: none`，点「推送消息」
  却拿到了**服务端的业务回话**（「还没有可用的推送渠道…」），看起来断网档根本没断。
- **根因**: prefs 里 `tailnet_base = http://127.0.0.1:7801`，而 `adb reverse tcp:7801 tcp:7801` 的隧道
  **走 USB 上的 adbd 通道**，与设备 WiFi / 数据网络无关；`ApiClient` 试到这条线就通了。
  （局域网 `10.0.2.2:7801` 才是真的走设备网络。）
- **判据**: 造真断网现场必须**同时**做两件：`adb reverse --remove-all` + 飞行模式（或 `svc wifi/data disable`），
  然后用 `dumpsys connectivity | findstr 'Active default network'` 看到 `none` 再动手；恢复时两条一起恢复。
- **证据**: 2026-12-23 第 262 轮，只关网络反而回了业务错误（`r262-19-push-off.png`）；撤 reverse 后立刻变成
  「连不上 NAS —— 这条推送没发出去」（`r262-20-push-off.png`）。
- **状态**: 已固化（造现场清单里「真断网 = 撤 reverse + 飞行模式」）。

## L-459 同一台机器上 6 条 hourly 任务共用仓库和同一个模拟器，开工前不判「另一条在跑」就会撞车

- **Seen**: 1x
- **症状**: 孪生轮 19:14 开工，第一反应是「立刻编译装机跑验证」，但 `.verify` 里 19:12–19:13 刚有别人的 `BUILD SUCCESSFUL`，说明另一条会话正在编译/装机；同时上就会抢 Gradle 锁和同一台 `emulator-5554`。
- **根因**: 定时任务的分钟错开只保证「同一时刻不同点启动」，不保证「上一轮已经跑完」。单轮实际耗时 30–60 分钟 > 小时/半小时间隔，必然重叠。
- **判据**: 开工第一步做三件事判定是否让位：① `Get-ChildItem .verify -File | ? {$_.LastWriteTime -gt (Get-Date).AddMinutes(-20)}` 看是否有人刚写证据；② `Get-Process java,node | Select Id,ProcessName,StartTime` 看是否刚起进程；③ `adb devices` 看 `emulator-5554` 是否被别人占用。任一命中就只做只读核查 + 文档，并写明「本轮让位，未编译未装机」。
- **证据**: 2026-12-23 孪生轮 T1，`e54-build.log` 19:12:34 `BUILD SUCCESSFUL in 4s`、`e54-kotlin.log` 19:13:12 `BUILD SUCCESSFUL in 33s`（15 tasks executed）→ 本轮只改 `README.md` 与 `docs/android-ui-spec.md`，零编译。
- **状态**: 已固化（`README.md` 顶部「轮次分工」小节的「并发让位规则」）。

## L-460 规范里列的档位，管不住代码里实际在用的档位——12sp 从没入规范却是最高频档

- **Seen**: 1x
- **症状**: `docs/android-ui-spec.md` 字号章一直写「11/13/14/16/20/28」，看着很整齐；实际统计 `ui/*.kt` 发现 12 档出现 **272 处**（最高频），另有 10/15/17/18/19/22/24/25 共 199 处完全在规范之外。
- **根因**: 规范是「往回写的」，每次只把当时讨论过的那几档写进去；写代码时缺档就就近取一个「看得过去的值」，没人回头补规范。结果是新增页面既不违规（规范没写 12）也不统一（有的 11 有的 13）。
- **判据**: 任何「档位表 / 令牌表」类规范，每轮必须能一条命令数出实际分布并对账：`Select-String -Path ui\*.kt -Pattern '(\d\d)\.sp' | % {$_.Matches[0].Groups[1].Value} | Group-Object | Sort Count -Desc`。出现的档不在表里 = 规范缺档，先补表再谈归并；表里有但代码不用 = 该删。
- **证据**: 2026-12-23 孪生轮 T1，统计结果 12→272 / 13→163 / 14→96 / 18→71 / 16→71 / 11→70 / 24→40 / 15→35 / 20→35 / 17→24 / 10→17 / 19→17 / 28→9；本轮把 12 正式入规范并加「层级用法」与「漂移现状」表。
- **状态**: 已固化（`docs/android-ui-spec.md` 第 2 节新增「字号漂移现状」与按页收编原则）。

## L-461 卸载重装会把 Keystore 里的 `pj_secret_v1` 一起删掉，令牌密文从此解不开——只能重新配对

- **Seen**: 1x
- **症状**: 为了验「release 正式签名包全新安装」，`adb uninstall` 后重装，再回推旧 `pj_prefs.xml`（含 `device_token` / `device_sign_key` 密文）→ App 仍然停在「配对这台手机」页。以为 prefs 没推对，实际推对了。
- **根因**: 凭据是 AES-256-GCM 密文，密钥在 Android Keystore 别名 `pj_secret_v1`。**卸载会删掉该别名**（这是 Keystore 的语义，不是 bug）。`Prefs.readSecret` 解不出时按设计清掉该条并回配对页，不退化成「拿密文当令牌」。
- **判据**: 任何「卸载重装 / 换机」场景，一定视为「需要重新配对 + 从 NAS 全量拉回」，不要指望 prefs 备份能恢复登录态。要在本机脚本里恢复，只能走 `POST /api/v1/devices/pair`（配合服务端注入的配对码）拿新令牌，再把**明文**令牌写进 prefs（`readSecret` 见明文会当老数据自动加密迁移）。
- **证据**: 2026-12-23 上线轮 L1：重装后回推旧 prefs 仍停在配对页（`rel-21-state.png`）；改用 pair 接口换新令牌写 prefs 后 `round done: pushed=0 pulled=368 err=null`，首页数据完整回来（`rel-28-repaired.png`）。
- **状态**: 已固化（写进 `docs/release-checklist.md`「B2 卸载重装 = 必须重新配对」）。

## L-462 别用 `adb input text` 填 Compose 表单：全角转换 + 吞字 + uiautomator 坐标对不上

- **Seen**: 2x（第 262 轮提醒标题、上线轮 L1 配对页）
- **症状**: 往「NAS 地址」框输入 `http://10.0.2.2:7801`，落进去的是 `http：／／10。0。2。2：7801`；往「配对码」框输入 6 位数字，落进了地址框（变成 `829340http://10.0.2.2:7801`）。
- **根因**: ① IME 默认把 ASCII 标点转全角（`-`→`－`、`:`→`：`、`.`→`。`）；② uiautomator 报出的 `EditText` bounds 是 Compose 语义树里的坐标，与真实可点区域不一致，键盘弹起后偏移更大。
- **判据**: Compose 输入框不要「按坐标点 + input text」自动填。纯数字（配对码、数量）可试，但仍要先 dump 确认落进哪个框；带标点的字符串（URL、日期、金额）一律改走接口 / prefs / 直接写库，别赌 UI。
- **证据**: 2026-12-23 上线轮 L1：`rel-22.xml` / `rel-24.xml` 两次 dump 都显示文字进了地址框，最终放弃 UI 填报、改走 pair 接口。
- **状态**: 观察中（转成「Compose 自动化填表清单」的硬规矩，等再有 2 轮确认后进固化清单）。

## L-463 release 包首次安装会被系统弹「16 KB 对齐」兼容性告警——是 ELF 的 LOAD 段没对齐，不是打包没对齐

- **Seen**: 1x
- **症状**: `install -r app-x86_64-release.apk` 后启动，系统弹「Android 应用兼容性：此应用不符合 16 KB 对齐要求」，点名 `lib/x86_64/libgobjni.so`、`lib/x86_64/libandroidx.graphics.path.so`。
- **根因**: AGP 8.6.1 已经满足「打包时对齐未压缩 .so」；这里缺的是 **ELF LOAD 段 `p_align` 仍是 4 KB**（gomobile/NDK 产物自带的对齐），系统加载时按 ELF 头校验，打包侧改不动。
- **判据**: 看到这个弹窗先看它点名的库：来自自家 AAR（`libgobjni.so`）→ 重编该 AAR（`gomobile bind` 加 `-ldflags=-extldflags=-Wl,-z,max-page-size=16384`）；来自 AndroidX（`graphics.path`）→ 升依赖版本。4 KB 页设备不受影响，只是提示；16 KB 页新机会走兼容模式。
- **证据**: 2026-12-23 上线轮 L1，`rel-11-fresh-install.png` / `rel-28-repaired.png` 两次弹窗都点名同一对库；`aapt2 dump badging` 与 `apksigner verify` 均正常，排除签名与打包问题。
- **状态**: 观察中（已进 `docs/release-checklist.md` 待拍板项，等决定是否重编 pjts.aar）。

## L-464 加密封面每扩一次都得配一个新的一次性标记，光改 `SEC_FIELDS` 老行永远是明文

- **Seen**: 2x（第 261 轮 v3、第 264 轮 v4）
- **症状**: 第 264 轮把 `reminder.title` / `notes` 加进 `SEC_FIELDS`，编译装机后 dump sqlite 里老提醒标题**仍是明文**——只有新写的行会是密文。
- **根因**: `sealLegacyRows()` 是一次性的、被 `enc_row_v2` / `enc_row_v3` 这种标记挡住的；标记已 done，函数根本不再跑。因此每扩一次范围，必须同时加新标记并在 `AppContainer` 里加一个 `if (store.meta("enc_row_vX") == null)` 分支，再在 `sealLegacyRows()` 里落下该标记。
- **判据**: 改完 `SEC_FIELDS` 立刻做三件事：① 加 `META_ENC_ROW_VX` 常量；② `sealLegacyRows()` 末尾 `setMeta(vX, "done")`；③ `AppContainer` 加对应触发块。然后看启动日志有没有「重封 N 行」——没有 N 就是没触发。
- **证据**: 2026-12-23 上线轮 L2：加 v4 后启动日志 `sync_row 扩面后重封 3 行（v4 提醒）`，拉库 grep `晚孕初期检查` / `小排畸` 命中 0、`enc1:` 129 次。
- **状态**: 已固化（README「加密字段清单」+ 本条）。

## L-465 Compose 表单填不进去不是「不可自动化」，是默认 IME 转全角 + 光标落在已有文本中间

- **Seen**: 2x（第 262 轮提醒标题、第 264 轮配对页）
- **症状**: 往「NAS 地址」框注入 `http://10.0.2.2:7801`，落盘的是 `http：／／10。0。2。2：7801`；直接注入又变成 `http://192.168.1.100:http://10.0.2.2:78017801`（插进已有文本中间）。
- **根因**: 默认输入法的 ASCII 标点自动转全角；`input text` 是「按键」语义，落在当前光标位置而不是替换全文。
- **判据**: 自动化填 Compose 表单固定四步：① `ime set com.android.adbkeyboard/.AdbIME`；② 点中目标框；③ `am broadcast -a ADB_CLEAR_TEXT` 清空 → `am broadcast -a ADB_INPUT_TEXT --es msg '<文本>'` 注入；④ `input keyevent 111` 收键盘，再按**当次** dump 出的按钮 bounds 点击（键盘收起后 bounds 会变）。用完记得 `ime set` 回 `com.google.android.inputmethod.latin/...LatinIME`。
- **证据**: 2026-12-23 上线轮 L2：地址框先被污染成 `...100:http://10.0.2.2:78017801`，改用 AdbIME + CLEAR 后为 `http://10.0.2.2:7801`；配对码 `767825` 落进正确框；点「配对并连接」后服务端 `新设备已配对 sdk_gphone16k_x86_64 (by: pair)`。
- **状态**: 观察中（再复用一轮进固化）。

## L-466 release 包既没有 `run-as` 也不能 `adb root`，库内取证要改走服务端库

- **Seen**: 1x
- **症状**: 正式签名包（非 debuggable）上想 `run-as ... cat databases/pregnancyjournal.db` → `run-as: package not debuggable`；想 `adb root` → `adbd cannot run as root in production builds`。于是「落盘是不是密文」「推送后服务端收到明文」这类取证全断。
- **根因**: `debuggable=false` 关掉 run-as；模拟器镜像是 production build，adbd 拒绝 root。两条都不改代码就绕不过去。
- **判据**: release 档取证只有三条路：① UI/截图；② 服务端库直读——用服务端自带 `sql.js`：`node -e` 里 `new SQL.Database(fs.readFileSync('nas-data/pregnancyjournal.db'))`；③ 短暂装回 debug 包取证后再装 release。注意 `daily_record` 业务日期列叫 `record_date`，不是 `date`。
- **证据**: 2026-12-23 上线轮 L2：`run-as` 与 `adb root` 先后报错；改用 `q264b.js` 读隔离 NAS 库，拿到 `daily_record 2026-12-23 weight=63.2 updated_at=12:18:40` 与 `reminder` 明文标题。
- **状态**: 观察中。

## L-467 撤掉 `adb reverse` 不等于断网：模拟器里 `10.0.2.2` 本来就能直连宿主

- **Seen**: 1x（孪生轮 T2）
- **症状**: 沿用第 264 轮的做法「`adb reverse --remove-all` 造离线」，结果在飞行模式关闭、只撤 reverse 的状态下改体重，App 照样 `round done: pushed=1 pulled=1 err=null`，服务端也真收到了。差点把「离线写」这条闸门验成假证据。
- **根因**: `10.0.2.2` 是模拟器 QEMU 的宿主别名，即使没有 `adb reverse` 也能通到宿主的 `127.0.0.1:7801`（服务端本来就监听 `127.0.0.1`）。reverse 只是「把设备端口映射到宿主」的额外通道，撤掉它不会让宿主不可达。
- **判据**: 造离线只有两条可靠路：① `cmd connectivity airplane-mode enable`（并 `dumpsys connectivity` 确认 `Active default network: none`）；② 把隔离服务端停掉（`POST /devices/pair` 探活失败）。只撤 reverse 后必须先用一次写入看 `pushed=?` 验证真的不通，否则别往下测。
- **证据**: 孪生轮 T2：撤 reverse 后体重 63.2→63.3 保存 → logcat `round done: pushed=1 pulled=1 err=null`；服务端 `POST /sync/push → 200`、库 `daily_record 2026-12-23 weight=63.3 updated_at=12:46:36`。
- **状态**: 观察中。

## L-468 真重启测「开机补推」：服务端必须在 `BOOT_COMPLETED` 之前就绪，否则只拿到超时+退避

- **Seen**: 1x（孪生轮 T2）
- **症状**: 为了造一条「重启前未推」的 op，先停服务端再 `adb reboot`，等服务端起来时已经错过接收器窗口：日志只有 `开机补推到点（8661ms）` + `连接超时` + `5s/15s` 退避重试，`pushed=0`，拿不到「开机把它送上去」的证据。
- **根因**: 接收器只用 `goAsync` 撑 8.5 秒，之后把剩下的交给引擎退避重试；重试间隔（5s / 15s / 30s）都远小于「等设备回来再起服务端」的那 2 分钟，等来的只能是第 N 次失败而不是一次成功的 push。
- **时序事实**: 接收器窗口只有 8.5s（`goAsync` 10s 内）；`adb reboot` → `sys.boot_completed=1` 约 2 分钟；`BOOT_COMPLETED` 在完成解冻后才到（本机 12:48:12 / 12:51:50）。所以服务端只要在 `adb reboot` 后 30–40s 内起来就够，**不要等到设备回来再起**。
- **判据**: 三步：① 停服务端 → 在 App 里做一次确定会入 outbox 的写（清单勾选最稳：按「行文本左边界往左 ~120px、行垂直中点」点，Compose 没有 `checkable` 节点）；② `adb reboot` 后**立刻**（别等 wait-for-device 完成）起服务端；③ 开机 3 分钟后看 `logcat -s PjBoot PjSync` 应出现 `pushed=1`，并用服务端库核对业务值。
- **证据**: 孪生轮 T2 两次真重启：机制/退避 ✅（`开机补推开始 action=BOOT_COMPLETED`、`网络还没通，5000 ms 后自动重试（第 1/3 次）`）；带 op 送达 ❌ 未取到（两次 outbox 都空）。
- **状态**: 已固化（孪生轮 T5 按此判据一次跑通：`adb reboot` 后 10s 起服务端 → `PjBoot 开机补推开始 action=BOOT_COMPLETED` → `round done: pushed=2 pulled=2 err=null` → `开机补推结束（8455ms）` → `POST /sync/push → 200`，库内 `身份证 is_checked=1 updated_at=14:19:28`，App 全程未打开）。**注意**：勾选坐标改用「行文本左边界 − 50～−60」（1344 宽约 127），T2 记的 `x=60` 会点空并把列表滚回顶部。

## L-469 判断「另一会话是不是在跑」：别只看 `.verify` 里的截图，要看 `*.db` / `app.jsonl` 的 mtime

- **Seen**: 1x（孪生轮 T3）
- **症状**: 按老办法查 `.verify` 最近文件、`adb devices`、`app\build` 写入，三条都显示「没人」，正准备开跑真机验证；顺手看 node 进程才发现 21:17 有 `gate.js --staged` + `run_all_suite` 在跑，`.verify\pregnancyjournal.db` 的 mtime 就是 10 秒前——对方正在写库。
- **根因**: 三个老判据都不指向「写库」这件事：截图只有人抓屏才有；`adb devices` 只有一台模拟器、看不出占用方；`app\build` 只在编译时写。而对方跑的是工程质量巡检（`run_all_suite` / `verify_report` / 自起 `tcp_shim … server.js`），产物落在 `.verify` 根下的 db 与 jsonl，不在我的 `nas-data` 子目录里，所以「按 mtime 排序取最新」很容易被自己的旧文件挡住。
- **判据**: 让位前跑一次「三信号」：① `Get-ChildItem .verify -Recurse -File | ? LastWriteTime -gt (Get-Date).AddMinutes(-5)`（含 `*.db` / `*.jsonl`，不只看 png）；② `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` 看是否有人起 `gate.js` / `run_all_suite` / `tcp_shim`；③ 才有资格看 `app\build` 与 `adb devices`。任一命中近 5 分钟写入 → 本轮只读 + 文档，不编译不装机不写库。
- **证据**: 孪生轮 T3：21:20:39 观测 PID <pid>（gate.js，21:17:39 起）、44688（run_all_suite，21:17:40 起）仍存活，`.verify\pregnancyjournal.db` mtime 21:21:36、`app.jsonl` 21:19:14；据此判让位，本轮只做只读签名复核与文档。
- **状态**: 观察中。

## L-470 `aapt2 dump badging` 会多报一条 androidx 注入的签名级权限，别当成「权限没收敛」

- **Seen**: 1x（孪生轮 T4）
- **症状**: 检查清单写「权限只有 3 项（INTERNET / ACCESS_NETWORK_STATE / RECEIVE_BOOT_COMPLETED）」，但 `aapt2 dump badging app-arm64-v8a-release.apk` 输出 4 条，多出 `com.xiaoke799.pregnancyjournal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`；看上去像清单被谁加了权限，或权限最小化这条结论要作废。
- **根因**: androidx.core 1.9+ 会为「动态注册的内部广播接收器」自动生成一条 `<permission>` + `<uses-permission>`，级别是 signature，只在应用内部保护自己的 receiver，不向系统申请任何能力，用户在系统设置里也看不到。它由 AAR 的 manifest 合并注入，`app/src/main/AndroidManifest.xml` 里搜不到。
- **判据**: 看权限是否「系统级/用户可见」：`aapt2 dump badging` 里出现 `com.<自己包名>.XXX_PERMISSION` 形式的自定义权限 = 注入的保护权限，不算越权；只看 `<uses-permission android:name="android.permission.*">` 才是真系统权限。核对方式：`aapt2 dump xmltree --file AndroidManifest.xml <apk>` 里搜 `android.permission.`。
- **证据**: 孪生轮 T4：`aapt2 dump badging` 4 条权限，其中第 4 条为包名自定义权限；`xmltree` 中 `android:allowBackup=false`、`extractNativeLibs=false`、`usesCleartextTraffic=true`、`versionName="1.0.0"` 与 build.gradle.kts 一致；四包 `apksigner verify` 全 `Verifies`（v2），证书 SHA-256 均 `b2982011…`。
- **状态**: 观察中。

## L-471 清单勾选「点了变绿、开机补推也上去了」，但打开 App 又变回没勾 —— 本地与服务端不一致

- **Seen**: 1x（孪生轮 T5）
- **症状**: 离线勾选「身份证」（本地 `清单 0/13 → 1/13`、`组 0/4 → 1/4`），真重启后开机补推 `pushed=2` 且服务端库 `身份证 is_checked=1 updated_at=14:19:28`；但打开 App 回清单页显示 `全部 0/89`、`产房清单 0/11`、`0/4`，身份证又是未勾选。改前本地是 `全部 1/178`。
- **根因**: 未定位（本轮只取证未改代码）。两个待验方向：① pull 覆盖判定没护住「push 已 applied 但 `local_seq` 在这之后又变过」的行；② 同名条目分属不同 `checklist_id`（服务端两套清单各一条 15+40+34=89），push 两条 op 时互相盖掉。
- **判据**: 造不一致的最小步骤是「离线勾选 → 真重启 → 开机补推成功 → 打开 App」。判「是不是同一个数据」看三处：App 清单页计数（组内 `x/4`）、服务端库 `checklist_item` 的 `is_checked`、以及 `全部 x/y` 的 y 是否等于服务端某套清单总条数（89 或 178）。
- **证据**: 孪生轮 T5：`PjBoot 开机补推开始 / round done: pushed=2 pulled=2 err=null / 开机补推结束（8455ms）`，`POST /sync/push → 200 (8ms)`，库内 `9942be3c…` 产房清单 `身份证 is_checked=1 updated_at=14:19:28`；重开 App 截图 `t5-06-reopened.png` 显示 `0/89`、`0/11`、`0/4`。
- **状态**: 已定位并修复（孪生轮 T6）。根因不在 pull 覆盖，也不在同名条目互盖，而是 `Repository.pregnancy()` 在本地存在**两条 `is_active=1`** 时取到了插入更早的**旧档案** → `pregnancyId()` 把旧档案 id 喂给 `POST /checklists/ensure-defaults` 与所有写路径，勾选落在上一胎的清单上。修法：`is_active=1` 的行里按 `server_updated_at` 取最新那条。真跑见 L-472。

## L-472 本地两条 `is_active=1` 时 `firstOrNull` 取到旧档案 —— 「勾了变绿、重启又变没勾」的真根因

- **Seen**: 1x（孪生轮 T5 暴露、T6 定位并真跑验证修复）
- **症状**: 清单页勾选身份证后本地 `全部 1/89`、`组 1/4`，push 也 `err=null`、服务端某条 `is_checked=1`；但重开 App 当前档案仍 `0`，看起来像「同步把勾选吃掉了」。
- **根因**: `Repository.pregnancy()` 用 `rows.firstOrNull { is_active }`；`SyncStore.rows()` 返回 SQLite 扫描序（≈插入序）。本地同时存在两条 `is_active=1`（新建/切换档案后，旧行那格要等服务端改动被 pull 下来才变 0，中间窗口一直双 1）时，取到的是更早插入的**上一胎档案**。`pregnancyId()` 又把它喂给 `POST /checklists/ensure-defaults`、每日记录、产检、用药等全部写路径，于是勾选写进旧档案，当前档案的点永远写不到。
- **判据**: 出现「本地改成功了、服务端也有回执，但重开就没了」时，先查**写入落到哪个档案**：服务端库里被改那行的 `checklist_id` / `pregnancy_id` 属哪条 `pregnancy`，与 `is_active=1` 那条是否一致。不一致 = 取用侧挑错档案，不是 pull 覆盖问题。查法：`SELECT checklist_id,name,is_checked,updated_at FROM checklist_item WHERE is_checked=1`，再对 `checklist.pregnancy_id`。
- **证据**: 孪生轮 T5：push 落在 `9942be3c` / `d4de6ce9`（旧档案 `76ef6d8f`，`is_active=0`、`delivery_date=2026-12-11`），当前档案 `3e7a8949` 一直 0。孪生轮 T6 修后：同一次勾选 → `round done: pushed=1 pulled=1 err=null`（14:40:31），服务端 `3e7a8949 身份证 is_checked=1 updated_at=2026-12-23 14:40:31`；force-stop 冷启 → `全部 1/89`、`产房清单 1/11`、`1/4` 保持。
- **遗留**: 只修了取用侧，落盘那格仍是双 1（设置页「孕期管理」可能两条都显示在用）；归一刻清属下一轮数据卫生项。
- **状态**: 已固化（真跑验证通过，release 覆盖安装）。

## L-473 弹层输入框点开后键盘上移，「保存」的旧 dump 坐标会落偏到「清空这一项」

- **Seen**: 1x（主线轮 M1，记录页体重弹层）
- **症状**: 先 dump 拿到「保存」在 `[399,2747][486,2809]`，点 `(442,2778)` 没保存成功；截图显示按钮已随键盘上移到 `y≈2618–2680`，那个位置正好挨着同高的「清空这一项」。
- **根因**: Compose 弹层在 IME 弹出后会重排（`adjustResize`），先前 dump 的绝对坐标整体上移约 130px；同一行的「保存 / 取消 / 清空这一项」y 相同，x 也接近，点偏就删数据。
- **判据**: 任何「点了输入框之后再点按钮」的流程，**输入后必须重新 `uiautomator dump`** 取坐标，别复用输入前的 dump。并且按钮文案要先确认（`保存` / `清空这一项` 视觉上都在底排）。
- **证据**: 主线轮 M1：输入后 dump 得「保存 [399,2618][486,2680]」，点 `(442,2649)` 成功，`pushed=1 pulled=1`、服务端 `daily_record weight=64.2`。
- **附带**: 改数值前要清空输入框（`keyevent 123` + 反复 `67`），否则 `input text` 会拼成 `63.364.2`。
- **状态**: 观察中。

## L-474 自签证书的 TrustManager 抛 IOException，JSSE 会把它吞成「没有信息」的通用握手失败

- **Seen**: 1x（NAS 端 HTTPS 跟进，2026-12-24）
- **症状**: 换掉 NAS 的自签证书后，logcat 明确打出 `W PjTls 证书指纹不一致 … 上次=E0:12:4F:0D… 现在=4F:55:EB:AB…`，但设置页那行只显示「网络错误」，用户拿不到「证书变了」这条关键信息。
- **根因**: `TrustManager.checkServerTrusted` 的实现契约是抛 `CertificateException`；代码里抛了自定义的 `IOException` 子类，JSSE 不认这条语义，外层拿到的是被包过的通用 `SSLException`，原异常埋在 cause 里、message 为空；`testBase` 又把任意非超时/非连不上的 `IOException` 归成短标签「网络错误」，于是证书那句彻底丢了。
- **判据**: 「日志里有明确的失败原因，UI 只有一个笼统错误」时，先怀疑**异常类型不符合接口契约**，而不是文案映射写错。证书类一律 `CertificateException` 子类；取原因走 cause 链（`generateSequence(e) { it.cause }.take(8).firstOrNull { it is PinChangedException }`），不要在 catch 里按静态类型匹配。
- **证据**: 改前 `th-02-pin-mismatch.png`（「局域网 … 网络错误」）；改成 `CertificateException` + `NasTls.tlsCause()` + `testBase` 分支后，`th-09-pin-ui.png` 显示 `局域网 https://10.0.2.2:7843 · 证书不匹配`，`th-13-pinned.png` 显示 `证书指纹 10.0.2.2:7843 4F:55:EB:AB:…`。
- **附带**: 「是否 HTTPS」不能只看当前线路 —— 家里走局域网 HTTPS、出门走组网明文时，按当前线路判断会让「证书指纹 / 清除证书信任」在出门后消失，正好是最需要它的时候。判据要看两条已配置地址。
- **状态**: 已固化（release 真跑：首次信任 → 换证书拒绝 → 清信任重钉 3034ms）。

## L-475 PowerShell 探不了自签 TLS 的活，`New-SelfSignedCertificate` 在本机也造不出可用证书

- **Seen**: 1x（NAS 端 HTTPS 跟进，2026-12-24）
- **症状**: ① `[Net.HttpWebRequest]` 请求 `https://127.0.0.1:7843` 一律报 `SSL connection could not be established`，看不出是证书问题还是代理没起；② `New-SelfSignedCertificate` 报 `NTE_PROV_TYPE_NOT_DEF`，造不出测试证书。
- **根因**: ① PowerShell/.NET 默认校验链，自签必然失败，这个错本身没有区分度（真·握手失败和「证书不被信任」长得一样）；② 该 cmdlet 依赖本机 provider 定义，这台机器上缺。
- **判据**: 探自签 TLS 用 node：`https.request({rejectUnauthorized:false})`，能拿到业务响应（本项目是 401）才算「服务在、TLS 在」；造测试证书用 JDK 自带 `keytool -genkeypair -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 365 -dname CN=… -storepass … -keypass …`，node 侧 `https.createServer({pfx, passphrase})` 直接吃。
- **证据**: `.verify/twprobe.js` 返回 401；`.verify/tls-A.p12` / `tls-B.p12` 两张独立自签证书驱动了「换证书 → 指纹不一致」这一段。
- **状态**: 已固化（脚本留在 `.verify/`，下次做证书类回归直接用）。

## L-476 整包 push 被 4xx 退回时，op 留在 pending 就是「假装排队」——必须逐条落 failed 箱

- **Seen**: 1x（第 265 轮，整包 4xx → op 级失败箱）
- **症状**: 服务端把 POST /sync/push 整包 400 后，设置页仍显示「待同步 1 条（待传 1 / 冲突 0 / **失败 0**）」，用户看到的是「排队中、等会儿就好」；实际上每次同步都在同一处炸，永远不会成功，也永远不会进失败卡（没有「重发 / 丢掉」出口）。
- **根因**: API 层把整包结果当**一次调用**处理（`val data = api.push(arr)` 裸调用），异常直接抛到 `runSync` 的 catch，只留下顶部红条；而 §5 的口径是「4xx = 服务端明确拒绝，进 failedOps，只能用户显式重试/放弃」。整包被拒**不等于**这些改动还有希望：再推一百次还是同一个 400。
- **判据**: 任何「整包级失败」的推送/上传路径，catch 里都要判断「这是不是一次**确定性拒绝**」（4xx，排除 401 令牌失效 / 429 限流 / 409 冲突 / 签名失败 —— 那三种有各自的恢复路径），是则逐条 `markOpFailed`，同时仍然把异常抛出去（顶部红条要照常说明这一次失败，且不排自动重试）。
- **证据**: mock 只 400 掉 push（其余 200 空结构）→ 勾一项 → `W PjSync 整包被拒 HTTP 400：1 条 op 转失败箱` + `round done: pushed=0 pulled=0 err=HTTP 400` → 设置页「失败 1」（`r265-01-sync-card.png`）；停 mock 起真服务端后同一条改动 `pushed=1`、NAS `updated_at=2026-12-23 17:28:27`（`r265-10-all-synced.png`）。
- **附带**: 造「只坏 push、其他正常」的现场不能复用「全量 400」的 mock —— 全量 400 会让同步轮在 `GET /sync/pull` / `POST /checklists/ensure-defaults` 阶段就炸，根本走不到 push（`.verify/tw-mock-push400.js` 就是为此单写的）。
- **状态**: 已固化（release 真跑：400 → 失败箱 → 重发仍失败 → 丢掉不写 NAS → 恢复后 applied）。

## L-477 「多久以前」只能用设备 epoch 算，NAS 墙钟偏移会把刚改的条目算成 8 小时前

- **Seen**: 1x（第 265 轮，失败卡「改于 …」）
- **症状**: 刚勾完不到一分钟的条目，失败卡上写「改于 8 小时前」。设备时区是 UTC（模拟器），NAS 侧是 UTC+8。
- **根因**: `outbox.created_at` 存的是设备 `System.currentTimeMillis()`（真实 epoch），而算差值时用了 `Dates.nasNowMs()`（epoch + 时区偏移，本来就是给「几点几分」显示用的）。两者基准不同，差值凭空多出 8 小时。
- **判据**: **绝对时刻**（几点几分、哪天）可以用 NAS 墙钟；**时间差**（几分钟前 / 几小时前 / 几天）一律用 `System.currentTimeMillis()` 减本地存的 epoch，永远不要跨基准做减法。UI 上「改于 8 小时前」这种和「刚刚动过」矛盾的文案，第一嫌疑就是基准混用。
- **证据**: 修前 `r265-02-failed-card.png`（「改于 8 小时前」）；改成 `System.currentTimeMillis()` 后 `r265-05-failed-final.png`（「改于 6 分钟前」，与 17:21 勾选、17:27 截图对得上）。
- **附带**: 服务端对 400 给的 `message` 就是 `HTTP 400` 本身，直接拼进原因会变成「（HTTP 400）：HTTP 400」自我重复 —— 只有 `message` 不等于 `HTTP <code>` 时才追加「原话：…」（`r265-05-failed-final.png`）。
- **状态**: 已固化（`ui/MeScreen.kt` 的 `opAge` KDoc 里写明理由）。

## L-478 淘汰「已同步行」必须整表跳过基础数据 —— 否则清理会把 App 清成空壳，而且和「没配对」长得一模一样

- **Seen**: 1x（第 266 轮，混合场景只清已同步真跑）
- **症状**: 手动清理后审计写「已同步行 262 条（… pregnancy 3 …）」，水位 `行 263 → 行 1`；设置页「当前预产期」当场变「未设置」、首页没有档案、统计/孕周/产检全空。数据其实没丢（重建能从 NAS 拉回），但用户看到的是一个空壳 App —— 官方唯一的出路是再去点一次「安全重建」，而界面上没有任何一句话提示这一点。
- **根因**: §5 的淘汰边界只写了「超期 + 已同步 + 不在 outbox/conflict/failed」，它回答的是**行**该不该删，没回答**表**该不该删。`pregnancy` 这类是「主数据/地基」，不是「缓存副本」：删掉它，其余数据全都失去挂靠点，界面只会表现为「什么都没设置」。
- **判据**: 加一条**表级**黑名单 `EVICT_PROTECTED_TABLES = {pregnancy, app_config}`，判据是「一行被删会让产品看起来是空的 / 配置回默认」。审计文案里要显式写「基础数据整表跳过（pregnancy）」，否则下次看审计的人会以为过滤条件写错了。
- **证据**: 修前 17:40:03 审计「已同步行 262 条（… pregnancy 3 …）/ 行 263 → 行 1」+ 设置页「未设置」；修后 17:43:59 审计「基础数据整表跳过（pregnancy）；已同步行 259 条 / 行 263 → 行 4」+ 首页 93 天 / 26 周 5 天 / 预产期 2027-03-27（`.verify/<round>-n.png`、`r266-s.png`、`r266-u-home.png`）。
- **附带**: 造「30 天前的已同步行」现场不需要改设备时钟（production 镜像 `adb root` 被拒、`date -s` 也不行）：把隔离库**复制**一份、用 sql.js 把所有 `updated_at` 改到 60 天前（`.verify/tw-doc-old.js`），再把服务端 `STORAGE_DIR` 指到副本、在 App 里点一次「安全重建」做全量拉取 —— 本地的 `sync_row.server_updated_at` 就自然变成旧值。收尾记得把服务端切回原目录并再重建一次（本轮收尾后水位回到 `库 240 KB · 行 263`）。
- **状态**: 已固化（`SyncStore.EVICT_PROTECTED_TABLES` + `CacheJanitor` 审计文案；release 真跑取证）。

## L-479 上游给 `daily_record` 加一个记录项 = App 侧五处落点，少一处就是「能录不能看」的半拉子

- **Seen**: 1x（第 267 轮，跟 `7b09b31` 的 `gestational_sac`）
- **症状**: 只在 `MetricEdit` 加枚举 + `RecordCategories` 加一行，编译能过、弹窗能开、也能存到服务端，但记录页不显示预览、统计页没有趋势卡、首页「今日记录」不出现这个 chip —— 用户视角就是「记了但没记上」。
- **根因**: 一个记录项在 App 里不是一条数据，是**五个平行清单**：① `MetricEdit.MetricKind` 枚举 + `NumberFieldSpec`（弹窗字段/校验/提示）；② `MetricEdit` 的 `WIDE_DIALOG_KINDS` / 保存分支 / 清空备注分支 / 「只有 form-hint」分支；③ `RecordCategories` 的扁平分类型 + `RecordTypeGroup`（分组）+ `hasDataForType` + 列表预览 `getPreview`；④ `RecordsScreen.previewItems`（记录页头部预览卡）；⑤ `StatsScreen.buildMetrics`（统计趋势卡）；⑥ `TodayScreen`（首页 chip）。任何一处漏掉都不会编译报错。
- **判据**: 加记录项时按上面六个清单逐条打勾，**位置**照网页 `record-types.ts` 的三处相对顺序（扁平分类型 → 快捷菜单 → 分组首位），因为「顺序」在网页端是有断言守着的口径，不是随手排的。落库前列一律先判加密档位（B 超测量项按第 267 轮判据保持明文，不进 `SEC_FIELDS`）。
- **证据**: 同一笔 18.5mm 数据在四处可见 —— 记录页「18.5 mm · 孕囊」（`r267-g.png`）、统计「孕囊变化 18.5」(`r267-i.png`)、首页 chip「孕囊」(`r267-m.png`)、服务端 `daily_record` 69 列 `gestational_sac=18.5`（`.verify/<round>-q.js`）；项数从「42 / 42」变「43 / 43」（`r267-a.png`），快捷菜单顺序「三围 → 孕囊 → 宫高」（`r267-c.png`）。
- **附带**: 统计页本来就缺网页 `StatsPanel.vue` 的另 7 张产检/B超卡（宫高/腹围/宫颈长度/羊水指数/脐动脉S/D/胎儿估重），本轮只补了新增的孕囊一张 —— 属于**历史缺口**，不是本轮漏做，已记进 README「待补」。
- **状态**: 已固化（六处落点均带「第 267 轮」注释；release 真跑 + 服务端回读取证）。

## L-480 开机补推是 best-effort：无网开机把三次退避烧完后，进程还在也不会自己补上；顺手记一条「重启后别复用旧坐标」

- **Seen**: 2x（第 268 轮孪生轮 T43，同一场景里一次命中「补推只在开机那一下有效」、一次命中「重启后坐标漂移」）
- **症状**: ① 手机重启时没网：`BootSyncReceiver` 正常拉起（`18:38:09 Start proc 3569 for broadcast {BootSyncReceiver}` → `PjBoot 开机补推开始` → `round done: pushed=0 err=连不上服务器`），op 保留；但三次退避（5s/15s/45s）烧完后，`18:39:22` 那次「第 3/3 次」**没有执行**，`18:38:41` 网络恢复也没有 kick —— 进程仍在（`ps` 可见 3569），却再也不会自己推。② 重启后清单页滚动位置与重启前不同，按旧坐标 `(127,2223)` 点「身份证」实际点到隔一行的「产检病历」（服务端 `acff6793… 产检病历 is_checked=1 @18:41:49`），而界面/同步卡一切正常（`上传 1 · 冲突 0`）—— 差点被误判成「业务键落错行」的真缺陷。
- **根因**: ① 开机广播拉起的进程没有 UI，`SyncEngine` 的退避重试排在 Handler/协程上；这份进程进入 cached（部分 ROM 会直接冻结）后，定时任务与网络回调都不再跑。`§7` 列的「网络由断到通」触发点只在**有前台进程**时成立。② Compose 列表的重启后恢复位置不等于上一屏的位置，任何「按上一次坐标点第 N 行」的做法都不成立。
- **判据**: ① 对外表述只能是「重启后**开机那一刻有网**才自动补推」；无网开机后必须写清走「回前台 / 手动立即同步」，别在文档/文案里承诺「重启就一定补上」。要更稳只能动设计（前台服务 / 开机后补一次前台拉起），本轮按 §7「不引第三方调度库」不改。② **勾选类真跑一律先 `uiautomator dump`，按文本命中行的 bounds 再点**（`x=127, y=行文本 top+33`），禁止复用上一屏坐标；点完再 dump 复核计数（`全部 N/89`、分组 `k/4`）。
- **证据**: 无网开机链 `tw43-push*.log`（三次退避全 `pushed=0`，第 3/3 次未执行）；联网开机链 `tw43-boot2.log`（`PjBoot 开机补推开始` → `18:41:04.842 round done: pushed=1 pulled=1 err=null` → `开机补推结束（8256ms，引擎已空闲）`，全程无 UI）；服务端回读 `.verify/tw43-q2.js`：`1d4133c7… 身份证 is_checked=0 @2026-12-23 18:41:05`；坐标误点取证 `.verify/tw43-q6.js`：`acff6793… 产检病历 is_checked=1 @18:41:49`；复原后 `.verify/tw43-q7.js`：`身份证=1 @18:43:35`、`产检病历=0 @18:43:36`、该清单 `15 条 / 勾选 2`。
- **状态**: 已固化（README「第 268 轮」小节 + `docs/release-checklist.md` B2 表 1c/1d 两行；代码不改，属设计边界）。

## L-481 用 adb 驱动「批量写记录 + 逐卡截图」的三个坑：脚本编码、滑动方向、卡片有数据才出现

- **Seen**: 3x（第 269 轮主线，同一轮里连撞三处）
- **症状**: ① 把 adb 步骤写成 `.verify/<round>-add.ps1` 用 `powershell -File` 跑：`-Label '宫高'` 传进去变乱码，内置的 `'＋ 添加'` 字面量也匹配不到（`MISS-ADD-PILL` / `MISS-MENU`），打印出来的 dump 文本全是 `锛?娣诲姞` 这种。② 统计页想回滚看上一张卡，`input swipe 660 900 660 2400`（从上方往下拖）连续 8 次 dump 一模一样、画面没动；换 `input swipe 660 1500 660 2700 300` 才滚得动。③ 统计页那七张产检卡一开始一张都没出现 —— 因为 `has(field)` 判的是**所选时段内该字段有值**，NAS 上只有孕囊一条，宫高/腹围等全空。
- **根因**: ① Windows PowerShell 5.1 读无 BOM 的 UTF-8 脚本按 ANSI 解，中文参数与字面量全废；加 BOM 后字面量能活，但命令行 `-Label` 的 argv 仍按 ANSI 传，照样乱。② 起点 y=900 落在卡片文字区，`swipe` 被内容里可点的元素先吃掉；Compose 列表要起点落在空白/卡片间隙、且时长 ≥300ms 才稳定成滚动。③ 卡片是数据驱动的，不是页面驱动的 —— 想验证卡片必须先把六类测量真写进当天记录。
- **判据**: ① **adb 驱动脚本一律在 pwsh 7 里内联跑**（本会话的 `PowerShell` 工具本身就是 7，中文参数字面量都正常），不要用 `powershell -File` 传中文；确需落盘脚本就用 `-Encoding utf8BOM` 且不传中文参数（改成传坐标数字）。② 统计 / 清单这类长列表，**向下滚用 `swipe 660 2400 660 900`，向上回滚用 `swipe 660 1500 660 2700 300`**；每滚一格就 dump + 按文本命中判位置，别按「滚 N 次应该到了」推算。③ 验证「某张统计卡」之前，先在记录页把该字段写成当天值（走 `＋ 添加` → 快捷菜单 → 弹窗填数 → 保存），再看卡片；写入会按业务键 `(pregnancy_id, date)` 并进同一行，不会造出同日第二条。
- **证据**: 第一次 `powershell -File` 跑出的乱码 dump（`gh-1-menu.xml` 解析结果 `ITEM 锛?娣诲姞 @1391`）；往回滚 8 次全 `up N : 胎儿估重变化`（`r269-u-1..8.xml` 大小恒为 105264B）；换起点后 `up 1 : 脐动脉S/D变化`（`r269-v1.xml`）；记录页六条写入后预览行 `26 cm 宫高 / 88 cm 腹围 / 36 mm 宫颈长度 / 14.5 cm 羊水指数 / 2.4 脐动脉S/D`（`r269-i-record.png`）；服务端回读 `dr-725f34b5… 2026-12-24` 六个字段全非空且同日只一行（`.verify/<round>-q.js`）。
- **状态**: RETIRED（判据已写死并留在本条：adb 驱动一律内联 pwsh 7、长列表固定两个 swipe 方向、验证统计卡前先写当天值）。**不用硬化的理由**：这三条是「怎么在模拟器上取证」的手法约定，不是产品代码里的护栏——没有可以挂单测/脚本闸门的代码点，硬塞进 `code-standards` 只会多一条没人跑的规范；真出问题的现场（`r269-add.ps1` 乱码、回滚无效、空卡）已在本条证据里留档，下次照判据做即可。

## L-482 造「服务端 200 但无回执」现场：mock 必须回信封，隔离实例别继承真 NAS 的 sock

- **Seen**: 1x（第 270 轮孪生轮）
- **症状**: ① 自写 mock 回 `{"ok":true}` 顶替真服务端后，App 每个请求都报 `请求失败（-1）`，同步一轮都跑不起来；改成 `{"code":0,"data":…}` 立刻正常。② 想用「7801 代理 → 7802 隔离实例」的办法造「已落库但回执被吞」现场，`node server.js` 直接崩：先报「已有实例在运行（pid=65396）」——因为库副本目录里连 `.instance.lock` 一起拷过去了；删掉 lock 后改报 `listen EACCES … \var\apps\pregnancyjournal\app.sock`——因为 shell 里还留着给真服务端的 `FNOS_SOCKET_PATH`。
- **根因**: ① `ApiClient` 解的是统一信封 `{code, data}`，`code` 缺省按 -1 处理（「请求失败（-1）」就是缺 `code`），裸 `{ok:true}` 在它眼里是业务错误。② 隔离实例的两条隐式依赖：实例锁文件跟库同目录、FNOS socket 路径来自进程环境；复制库和起进程时都得显式改掉，否则要么互相拒启、要么往真 NAS 的 sock 路径上抢监听。
- **判据**: 造任何 mock/代理来测同步：**响应一律包 `{"code":0,"data":…}`**；起隔离实例：库副本先 `del .instance.lock`，并在启动前把 `FNOS_SOCKET_PATH` 指到隔离目录下（或干脆不设，让服务端走降级），端口另开（如 7802）。
- **证据**: `.verify/<round>-mock-200.js` 第一版 + logcat `round done: pushed=0 pulled=0 err=请求失败（-1）`；改信封后 `err=null`；`.verify/<round>-srv-copy.err` 两条崩溃（`[03:40:47] 已有实例在运行（pid=65396）` / `[03:58:18] listen EACCES … app.sock`）。
- **状态**: OPEN（判据已写清；护栏暂缺，等「隔离实例启动脚本」统一收口时再硬化）。

## L-483 草稿这类「用户已写出来但没提交」的东西：时间戳必须走 NAS 口径，落盘密文只能间接取证

- **Seen**: 1x（第 271 轮主线）
- **症状**: ① 写日记草稿的第一版把时间戳写成 `Dates.hms(System.currentTimeMillis())`，真跑恢复提示条显示「已恢复 20:19:34 自动存的草稿」，而手机本地明明是 04:19 —— 差整 8 小时。改 `ServerClock.hms(store, …)` 后复验为「04:21:09」。② 想 dump 本地库证明草稿是密文：release 包 `adb root` / `run-as` 都不可用，进不去 `files/` 下的 sqlite，只能退成「能恢复出正文」的间接证据。
- **根因**: ① 模拟器设备时钟是 UTC（`ro` 层拿不到 root 改不了），`System.currentTimeMillis()` 是设备纪元；本项目所有「给人看的时间」一律走「设备时刻 + 已校准偏移」（`ServerClock`），唯独新写的这一处漏了。② release APK 是正式签名 + 非 debuggable，`run-as` 被系统拒绝，`adb root` 在 production 镜像上不可用 —— 这条限制对任何「本地落盘取证」都成立。
- **判据**: ① 任何**显示给用户**的时间/日期（提示条、审计串、Toast）必须 `ServerClock.hms/dateStr`，禁止裸 `System.currentTimeMillis()` 直接格式化；只有「纯技术用途的时间戳」（比如退避计时）才可以用设备时钟。② 「本地落盘是密文」这类结论在 release 包上只能写**代码层保证 + 间接可观测**（能否解出正文），README 里必须标 Not run，不要拿「反正代码里 seal 了」当取证。
- **证据**: 改前 `r271-c-old-draft.png`（「已恢复 20:19:34 自动存的草稿」）；改后 `r271-b-restored.png`（「已恢复 04:21:09 自动存的草稿」+ 正文）；`r271-e-no-draft.png`（保存后再开无草稿）；服务端回读 `diary_entry dy-4c57bedd…`（`.verify/<round>-q.js`）。
- **状态**: OPEN（判据写清；`ServerClock.hms` 这条以后可考虑在 `docs/code-standards.md` 立一条 CS，等第二次踩到再硬化）。

## L-484 模拟器切飞行模式：`settings put` + 广播会被拒，必须走 `cmd connectivity airplane-mode`

- **Seen**: 1x（第 272 轮孪生轮）
- **症状**: 按老习惯 `adb shell settings put global airplane_mode_on 1` 再 `am broadcast -a android.intent.action.AIRPLANE_MODE --ez state true`：广播直接 `SecurityException: Permission Denial: not allowed to send broadcast android.intent.action.AIRPLANE_MODE from uid=2000`；而 `settings get global airplane_mode_on` 已经回 `1` —— 看着像切好了，实际上网络一点没断（随后 `ping 10.0.2.2` 照样通）。
- **根因**: ① 飞行模式的**生效**由 ConnectivityService 订阅设置变化后自己去做，广播只是通知外围；shell uid 2000 没有发这个受保护广播的权限。② `settings put` 只改了那行系统设置，ConnectivityService 不一定因为「值从 0 变 1」就响应（尤其值本来就是 1 或没有 `settings` 观察者重读），于是出现「设置是 1、网络还通」的假离线态。
- **判据**: 切飞行模式**一律** `adb shell cmd connectivity airplane-mode enable|disable`，切完必须用 `adb shell ping -c 2 -W 2 10.0.2.2` 复核（断网时应是 `connect: Network is unreachable`），别拿 `settings get` 当断网证据。
- **证据**: `.verify` 里这一轮的两次尝试：广播报 `Permission Denial … uid=2000`（同一次命令输出里 `settings get` 回 `1`），改 `cmd connectivity airplane-mode enable` 后 `ping` 才变 `Network is unreachable`；恢复同理（`disable` 后 `0% packet loss`）。离线态与恢复态截图 `r272-b-offline-checked.png` / `r272-g-synced.png`。
- **状态**: OPEN（判据已写；可考虑后续写进 `docs/verify-playbook.md` 的「网络五档」操作步骤里）。

## L-485 `assembleRelease` 是四 ABI 一起出：包哈希必须现场 `Get-FileHash`，别把「只重编了一个」的印象写进文档

- **Seen**: 1x（第 272 轮孪生轮订正第 271 轮）
- **症状**: 第 271 轮 README 写「本轮只重编 x86_64 一个 ABI，另三个仍是 R270 那批」，`docs/release-checklist.md` A 表的四包 sha256 还停在 R269（`91CBF678/9CB986B3/BD70DE9B/986691D6`）。第 272 轮实测：四个 apk 的 mtime 全是 `12-24 04:20:24`、`Get-FileHash` 得 `4CBC04EF/658ABF04/EC98C22C/1A8F8304` —— 四包是同一次编译一起产出的，四个哈希全都变了。
- **根因**: ① `:app:assembleRelease` 会按 `splits.abi` 出全部 ABI 包，没有「只编一个」的默认行为；只装了一个包 ≠ 只编了一个包。② 哈希是编译产物，不是源码的常量：只要重新编译过，哈希就变；A 表若不同时刷新，就会与现存包对不上，发版对账直接失效。
- **判据**: 写「包哈希 / 只编了哪个 ABI」这类事实前，先 `Get-ChildItem app\build\outputs\apk\release\*.apk` 看 mtime、再 `Get-FileHash -Algorithm SHA256` 取前 16 位，按实测值落表；README 里若要强调「只装了某一个」，就说「只装了」，不要外推成「只编了」。
- **证据**: 第 272 轮 `Get-ChildItem` + `Get-FileHash` 输出（四包同 mtime、四新哈希），已写入 `docs/release-checklist.md` A 表「包哈希」那行（含订正说明）。
- **状态**: OPEN（判据写清；等下一次发版对账再决定是否硬化成发版脚本里的一步）。

## L-486 草稿判「新建」要按**字段**判，别按整行判：`daily_record` 一天只有一行

- **Seen**: 1x（第 273 轮主线）
- **症状**: 记录页数值弹窗草稿第一版把「是不是新建」写成 `row == null`（照日记页 `id != null` 的直觉搬过来），
  编译通过、单元逻辑也自洽，但真跑时「血红蛋白」草稿怎么也不恢复 —— 因为当天的 `daily_record` 早就有一行
  （前一天记过宫高 / 腹围 / 孕囊），`row` 一直非空，于是「今天补一条新指标」永远落不了草稿。
- **根因**: 两类模块的「新增」语义不同。日记是**一条一篇**（`diary_entry` 行 = 一篇日记，`id == null` 就是新建）；
  `daily_record` 是**一天一行**（按 `(pregnancy_id, date)` 归并，行里 69 列各是一个字段），「新建这一项」的真实判据是
  **这一列在这天有没有值**，与整行在不在无关。
- **判据**: 记录页任何「按项」的草稿 / 状态 / 默认值逻辑，判据一律写成 `data?.num(spec.key) == null`
  （或 `str(key)` 为空），不要用 `row == null`；反过来「编辑已有值」也用同一判据的否命题，保证「不读也不落草稿」。
- **证据**: 改前真跑：血红蛋白填 `112` → `am force-stop` → 冷启 → 重开弹窗**无提示条、值空**
  （`r273-8.xml` 里只有「血红蛋白记录 / 日期 / 血红蛋白 (g/L) / 取消 / 保存」）；把判据换成 `metricIsNew` 后同一条链
  得到「已恢复 05:23:46 自动存的草稿」+ `112`（`r273-b-restored.png`、`r273-10.xml`），铁蛋白那条链再复验一次
  （`r273-f-restored.png`）。
- **状态**: 已固化（`ui/MetricEdit.kt` 的 `metricIsNew` 带「第 273 轮」注释；release 真跑取证）。

## L-487 adb server 掉一次，`force-stop` 会静默不执行：真跑前必须 `pidof` 复核，截图要用 `adb exec-out`

- **Seen**: 1x（第 273 轮主线，同一轮里连撞三处）
- **症状**: ① 第一次「杀进程 → 冷启 → 看草稿」整条链跑完，dump 里既没提示条也没换画面；回头翻日志才发现
  `am force-stop` 那一刻 adb server 刚掉线（`cannot connect to daemon at tcp:5037`），**杀进程根本没执行**，
  看到的是杀之前那个还开着、值还在输入框里的老弹窗 —— 差一点就写成「恢复失败」去改本来没问题的代码。
  ② 截图那条命令写成了 `adb shell exec-out screencap -p`，返回 `/system/bin/sh: exec-out: inaccessible or not found`，
  文件只有几百字节（是个错误串），差点当「空白截图」用。
- **根因**: ① adb client 与 server 断连时，`adb shell am force-stop` 直接失败退出，但 PowerShell 里
  `& $adb ...` 的失败不会中断后续语句（`$LASTEXITCODE` 才是判据），于是后续 `monkey` / 点击 / dump 全在「旧进程」上跑，
  看起来一切正常。② `exec-out` 是 **adb 的子命令**（`adb exec-out screencap -p`），不是设备的 shell 命令，
  加 `shell` 就变成了在设备上找一个叫 `exec-out` 的可执行文件。
- **判据**: ① 任何「杀进程 / 重启进程」的真跑链，前后各跑一次 `adb shell pidof <包名>`
  （杀完应为空、拉起后应是**新** pid），并把两次结果写进证据；`pidof` 为空才算「冷启」。断连时先 `adb start-server`
  再重来，别在半截链上继续点。② 截图恒用 `adb exec-out screencap -p > 文件`，取完立刻看文件大小
  （真实截屏 1300×2992 约 200–290KB，几百字节就是错误串）。
- **证据**: 老弹窗假象 `r273-8.xml`（无提示条、有 `112`、文案还是老位置）；`pidof` 复核后重跑：`pid: `（空）→
  `pid after launch: 6694` → `r273-10.xml` 出「已恢复 05:23:46 自动存的草稿」；错误截图命令后 `r273-b-restored.png`
  只有 1KB 级，改用 `adb exec-out` 后为 227,002B（真图）。
- **状态**: OPEN（判据写清；`pidof` 复核以后可以并进统一的「真跑取证脚本」里，届时再硬化）。

## L-488 改 `uimode` / `font_scale` 会让 Activity 重建并回到「首页」tab：自查截图与点击坐标必须重新定位

- **Seen**: 1x（第 274 轮孪生轮，同一轮里撞两处）
- **症状**: ① 先点进设置页截图（`r274-01-settings-light.png` 确认是设置页），紧接着 `cmd uimode night yes`，
  再截图得到的是**首页**——两张图按文件名以为是同一页，差点拿「首页深色」当「设置页深色」写进自查表；
  之后 `tap 1270 2848`（设置 tab）再截图才对上。② 同一轮 `settings put system font_scale 1.3` 之后，
  预设的 `tap 244 2848`（记录 tab）落在首页上，1.3x 的记录页截图是第二次点才拿到的。
- **根因**: 主题 / 字体缩放都是 **configuration change**，Compose 的 Activity 会被重建；AppRoot 重建后从
  「首页」tab 起，**不保留之前的 tab 选中态**（这是产品行为，不是 bug）。于是「改配置 → 截图」之间页面已经不是原来那页，
  而 `adb shell input tap` 用的是**固定像素坐标**，对「哪一页在前台」没有任何校验。
- **判据**: 任何 `cmd uimode` / `settings put system font_scale` 之后，先 `uiautomator dump` 读一页的标题文本
  （设置页看「外观 / 孕期管理」、记录页看「显示 NN / NN 个记录项」）**确认在看哪一页**，再点 tab、再截图；
  截图文件名里的页面名以 dump 为准，不以点击计划为准。
- **证据**: `r274-02-home-dark.png`（原文件名写成 settings-dark，实为首页，`读图` 看到「距离预产期 93 天」）；
  改正后 `r274-04-settings-dark.png` 才是设置页（「外观 / 主题 / 跟随系统」）；
  1.3x 一轮 `r274-05-home-font13.png`（首页）与 `r274-06-record-font13.png`（记录）分别 dump 复核后命名。
- **状态**: OPEN（判据写清；以后可以把「dump 校验页名」并进截图脚本）。

## L-489 设置页诊断行的「网络失败 48 次」会被 `失败 [0-9]+` 正则当成失败箱 48 条

- **Seen**: 1x（第 274 轮孪生轮）
- **症状**: 从 `uiautomator dump` 里正则抽同步卡数字，先匹配到诊断行的「网络失败 48 次」，
  输出「失败 48」，看起来像**失败箱里堆了 48 条 4xx**（真要这样就是严重回归）。
- **根因**: 同步卡里有两个「失败」：失败箱计数是独立的 `失败` / `0` / `条` 三个节点（数值在兄弟节点），
  诊断行是一整句「… · 网络失败 48 次」。用宽松正则在整份 XML 上抓，先撞上的是长句里的那个词。
- **判据**: 抽失败箱 / 待上传 / 冲突这三个计数，按**节点顺序**取（`失败` 后面紧跟的纯数字节点），
  或先按 `bounds` 定位同步卡区域再解析；出现「失败 N」时立刻回看原句里有没有「网络失败 / 签名失败」前缀。
- **证据**: `r274-14.xml` 里 `失败` 节点 bounds `[880,2184][1236,2404]` 的兄弟节点是 `0`；
  同一份 dump 的诊断行文本为「手机时钟偏差 +0.2 秒（签名已按 NAS 时刻算） · 网络失败 48 次」。
- **状态**: OPEN（判据写清；`r274-14.xml` 留档）。

## L-490 「值 + 单位」类字段在 `weight(1f, fill=false) + Ellipsis` 里，字号一放大就丢单位

- **Seen**: 1x（第 274 轮孪生轮量出，第 275 轮主线修）
- **症状**: `settings put system font_scale 1.3` 后，记录页顶部三列预览卡显示 `18.5 m…` / `36 …` / `14.…` ——
  省略号吃掉的正好是**单位后缀**（mm / cm）；数字还在，量纲没了，`18.5 mm` 与 `18.5 cm` 变成同一个看不明的东西。
- **根因**: 卡内是「图标(18dp) + 值(`weight(1f, fill=false)` + `TextOverflow.Ellipsis`) + 标签(10sp 固定宽)」一行。
  字号放大 1.3 倍后图标与标签先拿到完整宽度，值只剩几十 dp；值又被限定 `maxLines = 1` + Ellipsis，只能吞尾部（单位）。
  `fill = false` 的用意是「值短的时候不占满、标签跟上」，恰好让「值长的时候」先挨饿。
- **判据**: ① 任何显示「数值 + 单位」的紧凑行/卡，1.3x 自查不能只看「有没有溢出」，要看 **dump 里值文本是不是
  以 `…` 结尾、单位后缀还在不在**；② 值必须完整优先于标签（单位是口径），做法是按 `fontScale >= 1.15`
  换上下两行（值独占整卡宽、标签在下），而不是放宽 ellipsis。
- **证据**: 修前 `r274-06-record-font13.png`（`18.5 m…` / `36 …` / `14.…`）；修后 `r275-01-record-font13.png`
  六格完整（`18.5 mm 孕囊` / `26 cm 宫高` / `88 cm 腹围` / `36 mm 宫颈长度` / `14.5 cm 羊水指数` / `2.4 脐动脉S/D`）；
  1.0x 复核 `r275-04.xml` 值仍在同一行（y=1526）。
- **状态**: OPEN（已按判据修好；同款紧凑行还有 `RecordCategories` 的 `preview`（`widthIn(max = 160.dp)`）待按此判据复查）。

## L-491 `items.isEmpty()` 当空态会给出「假空态」：加载窗口可以长到 10 秒

- **Seen**: 1x（第 274 轮孪生轮回前台实拍，第 275 轮主线修）
- **症状**: 回前台后首页「提醒看板」先显示「暂无提醒，快添加一条吧」，3 秒后 4 条提醒才出现 —— 用户会以为
  提醒被清空了（这正是第 270 轮「空响应像丢档」的观感同款）。
- **根因**: 看板的数据是「本地 reminder 行 + 服务端 `today_todos`」拼出来的，服务端那一份来自 `GET /dashboard`；
  `items.isEmpty()` 在请求还没回来时天然为真，于是空态文案先出。更坑的是这个窗口并不短：启动时的同步轮次会
  把 dashboard 请求排在后面，第 275 轮实测**约 10 秒**都在「读取中」。
- **判据**: 任何「空态 + 远端数据」的卡片，必须三态分开：还没读（`正在读取…`，带 `liveRegion`）/ 读完为空（原空态）/
  读完但失败（说清「本机为空 ≠ NAS 为空」）。实现上要有一个「这趟请求跑完了没」的独立标记（本项目用 `dashTried`），
  不能拿 `data == 空` 当判据。
- **证据**: 修前 `r274-11-resume-settings.png`（假空态）vs `r274-12-home-settled.png`（3 秒后 4 条）；
  修后 `r275-05-home-loading.png` + `r275-08.xml`（`◌ 正在读取提醒…`）、`r275-07-home-settled.png`（4 条）、
  `r275-09-home-offline.png` + `r275-09.xml`（飞行模式下的读失败文案）。
- **状态**: OPEN（判据写清；读失败目前只有一句话，5xx/4xx 未分档，留给下一轮收口）。

## L-492 退避次数用尽后新 op 不会重置 `retryAttempt`；`logcat -s PjSync:*` 还会漏掉先前的行

- **Seen**: 1x（第 275 轮主线，取「抖动」证据时连撞两处）
- **症状**: ① 第一次抓重试日志只看到 `第 3/3 次` 一条，看不到 1/3、2/3 —— 以为「抖动只对第三档生效」。
  ② `adb logcat -d -s PjSync:*` 只吐出 2 行（`kick` / `round done`），明明刚发生过三次重试。
- **根因**: ① `retryAttempt` 是**引擎级计数器**，只有「一次成功」才归零（`retryAttempt = 0` 在成功分支）；
  次数用尽后新 op 进来也直接走「不排重试」，于是新 op 的第一次失败只有 `kick` + `round done`，没有「第 1/3 次」。
  ② `-s <tag>:*` 会按 tag 过滤重建缓冲，配合短窗口读取容易只剩最后几行；先前的行被后续高频日志挤掉。
- **判据**: 要取「1/3 → 2/3 → 3/3 的等待值」，必须先让引擎**成功同步一次**（网络恢复或手动「立即同步」）
  把 `retryAttempt` 归零，再断网造 op；抓日志用 `adb logcat -c` 清空 + `adb logcat -d | Select-String PjSync`
  （不要 `-s` 过滤），并在 ≥75 秒窗口内取（45s 档 + 抖动上限要留足）。
- **证据**: 第一轮只得到 `22:23:38 网络还没通，41414ms 后自动重试（第 3/3 次，基准 45000ms 抖动 ±9000ms）`；
  归零后重跑得到完整三档：`22:26:05 4479ms（第 1/3，基准 5000 ±1000）` / `22:26:09 15561ms（第 2/3，基准 15000 ±3000）` /
  `22:26:25 45248ms（第 3/3，基准 45000 ±9000）`。
- **状态**: OPEN（判据写清；`logcat -c` + 全量 grep 的抓法以后并进取证脚本）。

## L-493 `monkey` 启动后 650ms 截到的是启动图，不是界面：断言 UI 状态靠 dump，截图要等到首帧之后

- **Seen**: 1x（第 275 轮主线，抓「提醒看板加载态」时）
- **症状**: `am force-stop` → `monkey … LAUNCHER` → 等 650ms → `screencap`，得到的是一张**纯启动图**
  （橙色心电图标占满屏），看起来像「界面白屏 / 加载态没有渲染」；但同一时刻的 `uiautomator dump` 里已经有
  「正在读取提醒…」。
- **根因**: `monkey` 的 `Events injected` 返回只代表**启动 Intent 已投递**；Compose 首帧要等进程冷启 + 主题装配，
  实测 650ms 时还在 splash（该轮的加载态一直持续到约 10 秒）。截图是「像素」，dump 是「语义」，两者不同步。
- **判据**: 断言某段文案在不在，用 `uiautomator dump` 命中文本；要出截图证据，等 ≥2 秒再截（本轮 2.2 秒正好落在
  加载态里），并且截完看文件大小（splash 图会因大面积纯色而偏小）。冷启链一律 `pidof` 复核（见 L-487）。
- **证据**: `r275-05-home-loading.png` 第一次只有 splash（同刻 `r275-05.xml` 却有「正在读取提醒…」）；
  重跑等 2.2 秒后 `r275-05-home-loading.png`（589,333B）里是看板 + `◌ 正在读取提醒…`。
- **状态**: OPEN（判据写清）。


## L-494 窄屏自查不必用低分辨率 AVD：`wm size` 叠加 `wm density` 就能造 360dp，但控件坐标必须按新宽度换算

- **Seen**: 1x（第 276 轮孪生轮，验「窄屏 2 列」时）
- **症状**: 验证矩阵里「360–430dp 宽度自适应」一条长期 Not run，想跑就得先有一块 360dp 宽的屏；第一反应是新建窄屏 AVD
  或改 `hw.lcd.width` —— 两条都要重启模拟器（冷启约 40s，会打断主线现场）。另一个坑在后面：换完分辨率按老坐标点
  底部 tab，直接落到隔壁 tab（原 1344 宽下的 x=244 在 1080 宽下是「日记」而不是「记录」）。
- **根因**: ① dp 与 px 的换算是 `dp = px / (dpi/160)`，屏幕宽度由**尺寸 + 密度两个参数**共同决定，所以不需要新 AVD，
  用 `wm size` 改尺寸就够了（`wm` 是 shell 用户自带的权限，生产镜像上 `wm size` / `wm size reset` **都不需要 root**）；
  ② 所有 tap 坐标都是按 1344×2992 量出来的绝对值，分辨率一改就全部失效 —— 坐标必须跟着宽度重新换算或重新 dump。
- **判据**: 要 360dp 就用 `adb shell wm size 1080x2400`（1080 / (480/160) = 360dp，高 2400/3 = 800dp；**`wm size` 只改尺寸
  不改密度**，目标 dp 宽度得自己按 px = dp × dpi/160 算）；换完分辨率**先 dump 再点**，或按 1080/1344 ≈ 0.8 粗算
  （本次 tab：`记录 196,2278` / `清单 869,2278` / `设置 1004,2278`，全命中）。复原用 `wm size reset` + `wm density reset`，
  复核不能只看 `wm size` 输出（它同时打印 Physical 与 Override 两行），要确认 Override 行消失并截一张核对像素宽。
- **证据**: `r276-01-home-360dp.png`（首页）/ `r276-02-record-360dp.png`（预览卡 2 列六格全完整）/
  `r276-03-list-360dp.png`、`r276-04-list-rows-360dp.png`（条目行 pitch 144px）/ `r276-05-settings-360dp.png` /
  `r276-06-home-360dp-dark.png`（深色 + 窄屏）/ `r276-07-restored-448dp.png`（reset 后回 1344×2992，589,626B）。
- **状态**: OPEN（做法与坑记下；以后窄屏 / 平板宽度自查都走 `wm size`，不新建 AVD、不重启模拟器）。


## L-495 同一个 meta 键被两段副作用同时写 ⇒ 后跑的覆盖先跑的：草稿要留「单一写入口」

- **Seen**: 1x（第 277 轮主线，给记录页多字段弹窗接草稿时）
- **症状**: 血压弹窗输入「118 / 76」→ `am force-stop` → 重开：「已恢复 07:40:10 自动存的草稿」提示条出现了，
  收缩压回到 118，**舒张压却是空的**。加日志后看到同一秒内两条写入：`v=118，额外格 {dia=76}` 紧跟着
  `v=118，额外格 {}` —— 后者把前者盖掉了，所以再打开只剩主值。
- **根因**: 第 273 轮的单值草稿副作用（`LaunchedEffect(kind, dateStr, row, newNumValue)`）与第 277 轮新增的
  多字段快照副作用写的是**同一个 meta 键** `metric_draft_v1`。前者在 `metricIsNew` 为真时也跑（多字段弹窗
  改造后 `metricIsNew` 同样为真），而 `newNumValue` 被初始化成 `draft.value`（即收缩压 118），于是它 700ms 后
  又写了一份「只有主值」的草稿，把带 `x` 的那份覆盖掉。**两个副作用互不知情，后跑的赢**。
- **判据**: ① 一个 meta 键只能有**一个写入口**：单值那段加 `numSpec == null` 提前 return，多字段那段用
  `multiKind && metricIsNew` 把关；② 多字段弹窗的主值不能塞进单值输入框的状态（`newNumValue` 在 `numSpec == null`
  时初始化为空），否则那份草稿会变成新的覆盖源；③ 验证「草稿是否真带额外格」不能只看界面 —— 界面上
  118/76 都显示得出来（那是恢复后的 state），要看**重启后再打开**那次，或临时在 `writeMetricDraft` 打
  只含键名与格数的日志（**别打值**，血压/体重是加密字段，日志要脱敏）。
- **证据**: 日志（值已脱敏）`草稿写入 blood_pressure：v=118，额外格 {dia=76}` → 同秒 `额外格 {}`；
  修后 `r277-07-bp-draft-holds.png`（`已恢复 07:42:34` + 收缩压 118 + 舒张压 76，第二次打开仍两格都在）；
  点「丢弃草稿」后两格清空、提示条消失。
- **状态**: OPEN（修法已合入；以后任何「同一个 meta / 同一个文件被两处频率副作用写」都按这条判：先定单一写入口）。


## L-496 清单里「身份证」这种同名行有 4 条，按 name 回读服务端会得到 4 行：判据必须用 checklist_id + name + updated_at

- **Seen**: 1x（第 278 轮孪生轮，验「网络由断到通补推」时回读服务端库）
- **症状**: 清单页勾掉「身份证」→ 补推 `pushed=1` → 服务端 `SELECT … WHERE name = "身份证"` 返回 **4 行**
  （`ff59c160…`/`e639e29d…`/`1d4133c7…`/`1ca3237a…`，分属 4 张不同清单），三行 `is_checked=0` 里有两行是
  历史时间戳（`2026-12-23 14:19:28`、`2026-12-22 21:52:13`）。只看「有一行是 0」根本判不出这次推上了没有。
- **根因**: 三张清单（产检病历 / 产房清单 / 待产包…）各自都有「身份证」条目，**行 id 不同、名字相同**；
  网页端与 App 都是按清单分组展示，所以界面上不会暴露重名。按名字查是「能查到但会看错」的陷阱。
- **判据**: ① 回读必须带业务键：`checklist_id` + `name`（必要时再叠 `id`），且**以 `updated_at` 是否等于本次推送秒**
  作为「这次真写进去了」的唯一证据（本次 `00:33:31` 对 logcat `00:33:32 pushed=1`）；② 顺带核全表行数
  （本次 `178 行 / checked 5`，无多出来的行）才算「业务键对齐、没有重复行」；③ 判断勾/取消方向时别信 UI 文案，
  先看 tap 前后的计数（本次 `5/55 → 4/55` 说明**取消**勾选，不是勾上）。
- **证据**: `r278-q.js`（只读副本 `.verify/<round>-ro.db`）输出 4 行身份证 + 全表 178 行；`r278-02-settings-sync.png`
  （`上次同步 12-24 08:33 / 待上传 0 / 冲突 0 / 失败 0`）；logcat `00:33:32 round done: pushed=1 pulled=1 err=null`。
- **状态**: OPEN（以后凡「同名多行」的表（checklist_item、reminder、lab_result）回读一律带业务键 + updated_at）。

## L-497 `runCatching{}.getOrDefault(默认值)` 会连「失败」一起吞掉：要分档文案就得把异常留到主线程转成档位

- **Seen**: 1x（第 279 轮主线，把首页看板读失败从一句改成按档位 + 可重试）
- **症状**: 首页提醒看板读不到 NAS 时只有一句「本机没有提醒；NAS 上的提醒这次没读到（断网或 NAS 不可用），下方仍可添加」——
  用户分不清该「等联网」还是「去设置页重新配对」，也没有地方点第二次（只能杀进程重开）。
- **根因**: `dash = withContext(IO) { runCatching { api.dashboard(pid) … }.getOrDefault(HomeDash()) }` 把异常吞在协程里，
  外面只剩 `dash.loaded=false` 这个布尔 —— `net/Errors.kt` 的 `failKind()` / `failHintOf()` 分档能力**拿不到原材料**。
  同类写法在项目里不止一处（`.getOrDefault(emptyList())` / `.getOrNull()`），凡是这样写的地方都只能给一句中性文案。
- **判据**: ① 要分档就先留异常：`var err: Throwable? = null` + `.getOrElse { e -> err = e; 兜底值 }`，
  出 `withContext` 后再在主线程写 `dashFail = err?.failKind()` / `dashDetail = err?.message`（异常对象不跨线程传）；
  ② 重试要能被触发：`LaunchedEffect(today, version, dashKick)` 的 **key 里加一个计数**，按钮只 `dashKick++`；
  进入 effect 先把 `dashTried=false`（否则失败行原地挂着，看不出这次真在读）；
  ③ 只有 `FailKind.worthRetry()` 为真的档位才给「重试」按钮（令牌失效 / 证书两档给重试是骗人，要做的事在文案里）。
- **证据**: `r279-01-home-offline-fail.png`（飞行模式冷启：看板写出「连不上 NAS（手机没网，或设备不在线）—— 提醒没丢，联网后会自动补上」
  + 右侧「重试」按钮 `[1098,1680][1272,1824]`）；关飞行 → 点该按钮 → `r279-02-home-retry-ok.png` + `r279b.xml`
  （看板恢复「孕期计划 4 项」并列出 糖耐量筛查/小排畸/晚孕常规/晚孕复查 四条）。
- **状态**: OPEN（模板已抽成 `ui/FailLine.kt`；其余还在用 `getOrDefault` 兜默认值的页面按这条逐个收编）。

## L-498 两类失败来源同页并存时只留一个布尔；造「空态」现场别删数据 —— 切到无数据的档案，靠 pull 恢复

- **Seen**: 1x（第 280 轮主线，相册页读失败收编 + 顺带踩到一个 Kotlin 局部属性 + 一个 CacheJanitor 盲区）
- **症状**: ① 相册空态还写着第 247 轮那两句「网络或服务暂时不可用 —— 这不代表你没有档案 / 相册是空的」，
  断网、NAS 5xx、4xx、令牌失效、时钟偏差在这两句里长得一模一样；病根仍是 `var listFailed by remember { mutableStateOf(false) }`。
  ② 相册是**同页两种失败来源**：照片列表是业务接口（异常对象在页面手里），档案（`pregnancy` 行）是同步拉下来的
  （页面拿不到异常，只能读 `SyncStatus.failKind / lastError`）—— 只按一种取，另一档永远落到 Unknown。
  ③ 想造「相册空态」时第一反应是「删照片」，那会毁数据且难恢复：`repo.photos()` 是**全表**（没有按孕期过滤）。
- **根因**: 页面把「读失败」压成一个布尔（`listFailed`），而 `net/Errors.kt` 的分档能力需要**异常对象或 `SyncStatus.failKind`**
  两样原材料之一；相册这页的两种失败来源各只有其中一个，所以布尔一压下去两组档位就同时丢了。
  加上空态是「本地 `photos()` 为空」时才渲染，而 `photos()` 不按孕期过滤 ⇒ 造现场只能动服务端数据，思路本身走偏。
  水位统计同理：`imgDirs()` 白名单只列了三个子目录，`cacheDir` 根下由两个页面（`AlbumScreen.downloadOriginal` / `ImageShrink`）
  各写一类临时件，谁都不在名单里，于是既不计数也无人淘汰。
- **判据**:
  ① 同页两种来源就取两处：业务接口失败留 `e: Throwable?` → `e.failKind()` + `e.message`；
  同步下发的行失败读 `SyncStatus.failKind`（可能为 null，兜 `FailKind.Unknown`）+ `SyncStatus.lastError` 当 detail；
  布尔只作派生值（`val listFailed = listFail != null`），别再往布尔上叠状态。
  ② 造空态的非破坏手段：`photoList(pid)` 只回**该孕期**的照片，刷新成功后 `stale = 本地 id - 服务端 id` 会被 `forgetPhoto`。
  所以「设置页切到一条没有照片的孕期 → 进相册」就能得到真空态，**服务端一行不动**；切回原孕期后 pull 会把本地索引补回来
  （本轮实测：切走时相册空，切回后「共 4 张照片」，服务端 `pregnancy_photo` 仍 4 行且 `updated_at` 一字未变）。
  凡是「本地只是 NAS 的一份索引」的表都能这么造现场，比删服务端数据安全得多。
  ③ Kotlin：`val x get() = …` 只能在类/对象里写，Compose 函数体里是**非法局部属性**（`This variable must either have an
  explicit type or be initialized`）—— 要派生值就写普通 `val x = … != null`（每次重组重算，本来就该这样）。
  ④ 水位统计别只数子目录：`cacheDir` 根下的 `dl_*`（下载中转）、`pj_shrink_*`（压缩中间件）既不入水位也没人清，
  「图片缓存 0 KB 但 cacheDir 白涨几 MB」就是这么来的；纳入淘汰时必须带年龄保护（1 小时内不动，在途下载/压缩还在写）
  + outbox 行保护，否则会把正在写的文件删成半截。
- **证据**: `r280-01-album-online.png`（共 4 张）/ `r280-02-album-empty-online.png`（切孕期后空态）/
  `r280-03-album-offline-fail.png`（断网：FailLine「连不上 NAS…照片没丢」+「重试」`[1086,954][1260,1098]`，高 144px=48dp）/
  `r280-04-album-retry-ok.png`（点重试 8s 后恢复空态正常文案）/ `r280-05-album-restored.png`（切回小豆子「共 4 张照片」）；
  `r280-ro.db` 回读：`pregnancy` 3 行、`is_active=1` 仅 1 行、`pregnancy_photo` 4 行全属 `698ba9f4` 未变。
- **状态**: OPEN（相册已收口；工具行/产检建议/成长曲线仍静默退化，按这条继续收编）。

## L-499 开机补推要等系统投递 BOOT_COMPLETED（实测 2 分 40 秒）；「网络由断到通」在后台进程里没生效
- **Seen**: 1x（第 281 轮孪生轮，开机补推真跑 + 断网写→重启→补推 applied）
- **症状**: ① `adb reboot` 后立刻抓 logcat，`PjBoot` 一条都没有、`pidof` 也是空，很容易判成「开机补推根本没触发」；
  ② 关飞行模式后进程活着（pid <pid>）却没有任何 `PjSync` / `PjNet` 行，补推是 45s 档退避重试赶上的，不是「网络恢复即时触发」。
- **根因**: `BOOT_COMPLETED` 是系统广播，投递时间由系统决定（本机 `sys.boot_completed=1` 在 UTC 02:11:26，
  `PjBoot` 落在 02:14:05，推迟约 2 分 40 秒）；`netEpoch` / 网络回调是在 Compose 层（`NetWatch`）注册的，
  进程被开机广播拉起但界面不在前台时，那套监听**根本没建起来**，于是「网络由断到通」这个触发点在后台是空的。
- **判据**: ① 验开机补推别在 `boot_completed=1` 就抓日志 —— 等 ≥3 分钟，或直接看 `ps -A -o PID,ELAPSED,NAME` 里进程是否被拉起
  + 服务端回读业务行是否被改；② `am broadcast -a android.intent.action.BOOT_COMPLETED -p <pkg>` **测不了**：
  这条是 protected broadcast，shell（uid 2000）发出去直接 `SecurityException`；③ 判「补推是靠什么触发的」要看 logcat 里
  `kick:` 后面跟的是退避秒数还是网络回调 —— 有 `网络还没通，NNms 后自动重试（第 3/3 次…）` 说明还是退避在跑。
- **证据**: `r281-logcat-boot.txt`（02:12 抓，2,659,045B，完整开机段但**无** `PjBoot` —— 抓早了）/
  `r281-logcat-boot3.txt`（4,562,594B，含 `PjBoot 开始 02:14:05` + 退避 5999ms / 14834ms / 41107ms 三档 + `pushed=0)` /
  `r281-02-settings-pending1.png`（断网勾选后「待同步 1 条」）/ `r281-03-settings-synced.png`（补推后「全部已同步 0 待传」）；
  `r281-ro2.db` + `r281-q.js`：`1d4133c7-…`（清单 `3e7a8949-…`）`is_checked 0 → 1`、`updated_at 2026-12-24 02:17:21`，全表 checked 5 → 6。
- **状态**: OPEN（开机补推链路已验通；「后台网络由断到通」需下一轮孪生轮修 —— 要么把网络监听提到 Application/Service 层，
  要么在 `BootSyncReceiver` 里补一次「等网络可用再 kick」的一次性兜底）。
## L-500 共享同一请求的多个板块：缺失说明要按「一块」写，不要每块各写一句
- **Seen**: 1x（第 282 轮主线，首页「今日汇总」读失败收口）
- **症状**: `GET /dashboard` 一次给六块数据，失败时整份退化成默认空值 —— 工具卡数字、宝宝成长曲线、产检建议
  全靠同一个请求。第 279 轮只给「提醒看板」补了分档文案，另外两块于是整块消失：**「读过但没读到」和「本来就没有」长得一模一样**。
  本轮第一次实现时给曲线、产检建议各补了一行，断网首页上连着出现两条几乎一样的句子（「连不上 NAS……宝宝成长曲线没丢」+「……产检建议没丢」），
  实测截图 `r282-02-home-offline-tools.png` 里就能看到这版。
- **根因**: 失败行是按「数据块」写的，但失败源是按「请求」来的。一个请求失败 N 块数据，按块写就会把同一件事说 N 遍；
  Compose 里也没有天然的「冲突合并」，只能自己判。
- **判据**: ① 同类块缺失时先判「是不是同一请求/同一档位」—— 是就合并成一行（本轮：`if (dash.recommended.isEmpty()) subject = "宝宝成长曲线与产检建议"`）；
  ② 一行说明**不要带按钮**，重试入口留在已有那一处（第 280 轮立的「一个页面只留一个该怎么办的入口」），否则一个页面会冒出三个「重试」；
  ③ Kotlin/Compose：`var dashFail by remember { mutableStateOf<FailKind?>(null) }` 是 delegated property，
  `if (dashFail != null) { FailLine(dashFail, …) }` **编译不过**（`Smart cast … is impossible`），要写 `dashFail?.let { … }`。
- **证据**: `r282c.xml` 合并后一行 `[36,1370][1308,1486]`「连不上 NAS……宝宝成长曲线与产检建议没丢」；
  对照 `r282b.xml` 两行 `[36,1218][1308,1334]` + `[36,1370][1308,1486]`（合并前）；`r282d.xml` 联网后两行都消失、曲线卡回来 `[72,1576]`。
- **状态**: OPEN（首页四处已收口；同类「一个请求喂多块」的页面还剩统计页、设置页对账巡检，按这条继续）。

## L-501 后台「网络恢复没补推」先别急着改行为：先让日志说清「回调没来」还是「来了被闸门吃掉」

- **Seen**: 1x（第 282 轮孪生，后台「网络由断到通」补推）
- **症状**: 第 281 轮孪生轮实测「关飞行模式后进程活着、日志里却一行 `PjSync` 都没有」，当轮结论写成「网络由断到通在后台没触发」（L-499 `OPEN`）。
  本轮给 `PjNet` 补日志后同一条现场复现：`PjNet onAvailable hadNetwork=false` → `onNetworkChanged：0ms 后补推` → `PjSync kick` 全都在 —— **触发是好的，之前只是没有任何日志能证明它在**。
  真正的失败是另一个：后台踢了 5 轮，每轮都 `SocketTimeoutException … after 8000ms`，回前台那一次才 `pushed=1`。
- **根因**: ① `AppContainer.watchNetwork` 只在注册失败时 `Log.w`（tag 还是 `AppContainer`），成功的路径**静默**；`NetWatch`/`NetEpoch` 也只是个计数，不落日志。
  ② 把「日志里没有」当成「代码里没有」，于是把一条本来正常的基础设施路径判成了缺陷，还顺手写进了 LESSONS。
- **判据**: ① 先补可观测再改行为 —— 每条触发路径至少留一条「来了 / 没来 / 被谁拦住」的日志，tag 单独起（`PjNet`），别混在容器噪声里；
  ② 「超时门槛」类怀疑要**改一档再测**才算验证：本轮把末条线路 8s→20s 重编实测仍是 `after 20000ms` ⇒ 那段时间线真的不通（tsnet 重新握手），8.02s 撞线只是表象，改动随即回退；
  ③ 真正要改的是**退避预算**：上一段离线把 5/15/45 数到 3/3 后，即使网络真的换了也不再试 —— 网络事件里重置计数（`rearmBackoffForNetwork()`），别动重试算法本身。
- **证据**: `r282t-logcat-neton.txt` 395,517B（02:44:51 五轮 kick 全 8s 超时、02:46:43 前台 `pushed=1 pulled=1`）；`r282t-logcat-neton2.txt`（改后 `第 1/3 次` 反复出现 ⇒ 退避重置生效，但仍需前台）；`r282t-01-offline-toggled.png`；`r282t-03-settings-synced.png` 733,062B。
- **状态**: OPEN（触发点已证明可用 + 退避已重置；「后台跨 2 分钟自己推上去」仍无成功案例，留给下一轮：等局域网线可用 / tsnet 就绪再 kick）。

## L-502 飞行模式切换后立刻 ping 会骗人：开关状态 ≠ 数据面已断/已通

- **Seen**: 1x（第 283 轮主线，设置页「数据对账」巡检失败分档的真跑）
- **症状**: `adb shell cmd connectivity airplane-mode enable` 已返回、`cmd connectivity airplane-mode` 也已报 `enabled`，
  紧接着 `ping -c 2 10.0.2.2` 仍然 **0% packet loss**（`time=871ms`）；约 4 秒后再 ping 才 `Network is unreachable`。
  反向同理：`disable` 之后 6 秒 ping 仍不通，14 秒后才恢复。
  如果按「命令返回即生效」取证，就会在「以为断网」的窗口里点到离线路径，抓到一条假在线（或把「分档没生效」记成缺陷）。
- **根因**: `airplane-mode` 只切系统那个开关，Radio / 网络栈重配与数据面生效有一段延迟；
  `settings get global airplane_mode_on` 与 `cmd connectivity airplane-mode` 读到的都是**开关值**，不是连通性。
- **判据**: ① 断网/联网的判据只能是 `ping 10.0.2.2` 的**结果本身**（`Network is unreachable` = 真断、0% loss = 真通），
  开关命令的输出只当「我发过这条命令」；② 切换后至少等 6 秒再判，判不通就再等 8 秒（本轮两个方向实测都在 4–14 秒之间生效）。
- **证据**: 本轮同一会话：`enable` 后即时 ping `2 received, 0% packet loss, rtt avg 436ms` → 4 秒后 `connect: Network is unreachable`；
  `disable` 后 6 秒 `Network is unreachable` → 再等 8 秒 `2 received, 0% packet loss`（`r283-01-audit-fail-old.png` / `r283-02-audit-fail-new.png` /
  `r283-03-audit-ok.png` 三张截图各对应一态）。
- **状态**: OPEN（经验，无代码改动；写进 `docs/release-checklist.md` 的网络档操作说明下游）。

## L-503 停服重启后「日志 0 字节」不等于没重启：锁文件 / 端口归属 / 库内取值三处交叉才算数

- **Seen**: 2x（第 283 轮孪生轮：还原命令授权超时后误判为"结果未确认"；第 284 轮孪生轮复核纠正）
- **症状**: 发过一条「停 53516 → 用 `r283t-db-before.db` 还原服务端库 → 删锁 → 重启」后等待授权超时，紧接着
  客户端离线；恢复后先看日志 —— `r283t-srv2.out.log` / `r283t-srv2.err.log` **都是 0 字节**，
  于是很容易记成"重启没跑成、库还是冲突版"。实际上进程已经起来了，只是 `Start-Process` 的日志重定向在新进程里没接上，
  0 字节是"没写"，不是"没跑"。
- **根因**: 判断"服务端是否是用目标库在跑"时，唯一可靠的三件事都不在日志里：进程/锁/端口/库内容。
  日志只是旁证，而且重定向写错就变成空文件，反而给出反向信号。
- **判据**: ① `nas-data\.instance.lock` 里的 PID 是否活着且等于 `Get-NetTCPConnection -LocalPort 7801 -State Listen` 的 OwnerPID；
  ② 该 PID 的 `StartTime` 是否晚于"我发重启命令"的时刻；③ 从 `nas-data\pregnancyjournal.db` **拷一份副本**做只读回读，
  看目标行的值/`updated_at` 与 `sync_conflict` 未解决条数是否就是目标态。三条全对才算"重启成功且用的是新库"。
- **证据**: 第 284 轮 `12:43` 复核：`.instance.lock = 48760`、7801 listener OwnerPID `48760`、`48760 StartTime = 11:53:06`（正是那次重启命令的时间点）；
  库副本 `r284t-now.db`（4,874,240B）回读 `checklist_item 1d4133c7… = ('身份证', 1, '2026-12-24 02:59:35')`、
  `sync_conflict 未解决 = 0` —— 与 `r283t-db-before.db` 快照一致，证明还原真的生效了。
- **状态**: OPEN（经验，无代码改动）。

## L-504 文档收口前先核对文件结构：README 正文停在「第 82 轮」，R83–R283 的小节根本没落盘

- **Seen**: 1x（第 284 轮孪生轮，本轮按"README 顶部 ## 六 / ## 七"去找位置时发现）
- **症状**: 接手时被交接说明要求"在 README 写「## 七」"、"README 四张台账三份重复块在 L7344/L7443/L7534"，
  但 `pregnancyjournal-apk\README.md` 实际只有 **1623 行**，最后三节是「## Not run」「## 构建与验证环境」「## 目录」，
  轮次小节止于「## 第 82 轮（2026-12-17）」；`Select-String '283'` 只命中旧的照片 id `282be96b…`。
  即：R83–R283 两百轮的「本轮改动」都只在 LESSONS.md 有痕迹，README 从未回填；所谓「## 六 / ## 七 / L7344 台账」在文件里不存在。
- **根因**: 交接摘要按"应该写成什么样"累计描述，而不是去核文件实际行号；孪生轮几轮都把"下一个空闲小节号"当既成事实，
  于是反复出现"文档没写"——不是忘了写，是没地方可写、也没人先量一遍文件。
- **判据**: 落笔前先跑 `Select-String -Path README.md -Pattern '^## ' | Select-Object -Last 5 LineNumber,Line` 和 `(Get-Content README.md).Count`，
  确认最新轮次小节与总行数；行号级引用（"L7344 的台账"）只在同一轮当场核对过才可复述。
- **证据**: 第 284 轮：`总行数 1623`；`^##` 最后一组 = `1519 ## Not run（没跑过的检查，不算证据）` / `1549 ## 构建与验证环境` / `1599 ## 目录`；
  最后一条轮次小节 `1468 ## 第 82 轮…`。
- **状态**: OPEN（文档债，已在本轮结尾写明补法：轮次小节改为索引表 + 迁 `docs/round-log.md`，不再在 README 顶部堆叠）。

## L-505 「冲突 N 条」和「冲突卡一条不给」可以同时为真：计数与列表有两个来源

- **Seen**: 2x（第 283 轮孪生轮现场；第 285 轮复现并定位）
- **症状**: 设置页底部写「待同步 2 条（待传 0 / 冲突 2 / 失败 0）」、上次回执写「冲突 1」，但整页翻到底也看不到「待处理冲突」卡片 ——
  「有冲突要你处理」和「一条都不给你看」同时出现在同一屏，用户无从下手。
- **根因**: 两处数字来源不同。底部「冲突 N 条」是 `SyncStatus.conflicts`，最常被 `checkServer()` 用服务端 `/sync/status` 的
  `my_open_conflicts` 覆盖（第 285 轮定位在 `SyncEngine.kt` 约 L1174）；卡片渲染读的是本机 `conflict` 表（`store.conflicts()`）。
  `MeScreen` 原来用 `refreshConflictsAsync()` 拉清单，**失败只写一行 logcat**，界面没有任何反馈；
  于是只要这一步没成功（刚断网、NAS 刚重启、或拉回来是空），表就是空的 → 卡片整块不渲染，而计数照旧挂着。
- **判据**: ① 只要计数非零而列表为空，界面必须说话（空态 + 重试），不能靠"用户自己再点一次"；
  ② 拉清单的失败要当成一次可显示的失败，而不是 fire-and-forget；③ 服务端回 0 条、本地还挂着时留一条 warn 日志，
  否则这种静默分叉只在界面上表现为"自相矛盾"。
- **证据**: 第 285 轮：断网冷启时有冲突（`r285k*.xml` 命中卡、`r285t-02-conflict-card.png` 462,170B，字段级 diff「名称：身份证（NAS 改）/ 身份证」「必做项：0 / 1」）；
  联网后刷新成功 → 计数与卡片同源同值；解决后 `POST /sync/conflicts/29a963a2…/resolve → 200`、服务端 `resolved_at 05:05:07`、`conflict_count 0`，
  本地「全部已同步（0/0/0）」（`r285t.xml`），清单行取到 NAS 版「身份证（NAS 改）」、`全部 5/89`（`r285s.xml` / `r285t-04-checklist-after.png`）。
- **状态**: OPEN（本轮已改成「失败可见 + 空态可重试」；再出现一次即硬化成 UI 模板规则）。

## L-506 长页面取证别"一口气滚到底"：滚过头会把中间的卡整段跳过，再据此判「不渲染」

- **Seen**: 3x（第 283 轮孪生轮判「冲突卡不渲染」；第 284 轮；第 285 轮自查时又踩一次）
- **症状**: 用 `input swipe 672 2400 672 1200` 连打 6 次再 `uiautomator dump`，dump 里只有「关于 / 赞赏码」，于是判「卡片没渲染」——
  实际上卡片就在两屏之上（推送渠道卡与关于卡之间），被整段跳过去了。同一份证据被连着两轮当成缺陷。
- **根因**: 设置页比一屏高数倍（外观/孕期/同步/数据对账/缓存与重建/连接/推送渠道/冲突/关于/赞赏码），
  一次 swipe 视口位移约 1200px，6 次即越过中间所有卡片；`dump` 只截当前视口，看不见的节点**不等于不存在**。
- **判据**: ① 找某张卡先"到底"再**小步回扫**（每次 400–600px，每步 dump + 命中文本判断），不要从顶部大步直冲；
  ② 判「不渲染」前必须至少有一次 dump 覆盖到该卡应在的相邻两张卡（例如同时出现「推送渠道」和「关于」，
  才说明这一屏就是它们中间那块）；③ 结论里要带命中文本，不要只写"没看到"。
- **证据**: 第 285 轮同一台机器：6 连滚到底 → `关于` 在顶部（`r285e.xml`）；改从底部小步回扫 → 第 2 步即命中
  `待处理冲突（1）` 与两个按钮（`r285r2.xml`，`[561,588][816,649] 保留服务器的`）。
- **状态**: PROMOTED → docs/code-standards.md#CS-42（三次复发，已升格为长页面取证的硬规则）。

## L-507 LazyColumn 里「页头状态」与「内容」写在同一条 else-if 链 ⇒ 缓存命中时整块内容消失

- **Seen**: 1x（第 286 轮，自己写出来又被 dump 抓到的）
- **症状**: 给列表页加「有缓存但刷新失败」的提示分支时，顺手写成 `if (loading) {…} else if (fail != null && list.isEmpty()) {…} else if (fail != null) { 提示 } else if (meals.isEmpty()) {…}`。
  于是有缓存 + 刷新失败这一天，链在「提示」那一环就结束了 —— 提示下面本该出现的分类/三餐/条目**一条都不渲染**，界面只剩一行灰字。
- **根因**: else-if 链语义是「互斥分支」，把「页头状态」和「内容渲染」放进同一条链，等于宣布两者互斥。
  状态是**叠加**的（可以有缓存 + 加载失败 + 搜索中），内容是**必渲染**的，两者不是同一个维度。
- **判据**: 列表页的状态与内容分两条语句 —— 先 `if (loading) item{} else if (fail…) item{}` 收尾，再另起
  `if (fail != null && list.isNotEmpty()) item { 缓存提示 }`，最后 `if (list.isEmpty()) … else items(list) …`。
- **证据**: 第 286 轮断网 dump `r286a.xml`：`连不上 NAS…今日食谱没丢` + `重试` 之后仍有「🎲 推荐今日三餐」「点击按钮推荐今日三餐」；
  食物安全侧 `r286b.xml` 同样在失败句下面保留「请选择分类或搜索食物」。改前若按错误写法，这两行都不会出现。
- **状态**: OPEN（写法判据已写进本轮 README；再犯一次升格 code-standards）。

## L-508 `/sync/push` 的「4xx 档」真身是 `200 + rejected[index]`，拿 HTTP 状态码判分档会判错

- **Seen**: 1x（第 287 轮孪生轮，写「4xx 档」验证条目时自己发现的）
- **症状**: 验证矩阵里一直有「4xx 档」这一条，历轮也按「服务端返回 4xx」去理解。可 `/sync/push` 遇到单行坏数据
  （未知字段 / data.id 与 id 不一致 / 记录过大）时，**HTTP 仍是 200**，失败写在响应体里：`rejected:[{index:0,reason:"第 1 条 未知字段: no_such_col"}]`，同一次响应还能同时带 `applied:[…]`。
  按 HTTP 状态码判，这批会被当成「整包成功」，坏行既不进失败箱也不重试 —— 正好把「2xx 但没有逐行回执」那个坑换个皮再踩一遍。
- **根因**: 这一层有两个失败维度：① 传输/鉴权层（连接、5xx、令牌、签名、体过大）用 HTTP 状态码表达；
  ② 数据层（某一行不合法、冲突、业务键归并）用 200 + 逐行数组表达。混成一个「4xx 档」，两层的判据就都对不上。
- **判据**: 客户端分档只看两处——`mapIoError` 判 HTTP/网络（Offline/ServerDown/Rejected/Auth/Signature/Tls），
  `rejected[index]` 判单行进失败箱（按 index 认领 op，绝不因为 200 就清 outbox）。写验证档位时必须写明是哪一层。
- **证据**: 第 287 轮直连隔离实例 `POST /api/v1/sync/push`（HMAC 签名，见 `.verify/<round>-idem2.js`）：
  单条未知字段 → `200 rejected:[{index:0,reason:"第 1 条 未知字段: no_such_col"}]`；
  好坏混合批 → 同一次 `200` 里 `applied:["r287-mix-ok"]` + `applied_rows[1]` + `rejected:[{index:1,…}]`；
  回读 `r287-now.db` 的 `sync_receipt` 4 行全 `result=applied`，没有 `r287-*` 残留行。
- **状态**: OPEN（判据已写进 README 第 287 轮 D 节与「服务端配合待办」；再遇到一次混称升格 code-standards）。

## L-509 同一页上两套时间口径：审计行用设备时区、草稿 `at` 用 ServerClock，差 8 小时不是漂移

- **Seen**: 1x（第 288 轮主线轮，取「上次清理」读数时顺手发现的）
- **症状**: 设置页「缓存与重建」卡里，`上次清理：2026-12-24 06:26:19 自动检查 未超水位…`，而同一台机器此刻本地时间是 `14:26`；
  同页「手机时钟偏差 +0.2 秒（签名已按 NAS 时刻算）」又证明设备钟本身是准的。另一处，用药方案草稿提示条写的是
  `已恢复 14:24:21 自动存的草稿` —— 同一个会话里两个时间差了整整 8 小时，第一反应会当成「时区错了 / 时钟又漂了」。
- **根因**: 两个时间戳走的是两套来源，而且都没写进注释：
  ① `SyncStore.writeEvictAudit()` 用 `SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)` 取 `Date()` —— 这是**设备本地时区**，
  而模拟器设备时钟标的是 UTC（`TZ=UTC`），于是显示 `06:26`；
  ② 草稿 `at` 走 `ServerClock.hms(store, System.currentTimeMillis())` —— 设备时刻 + 服务端 `Date` 头算出的偏移，落的是**校准后的本地时刻**。
  两者在 UTC+8 机器上自然差 8 小时，但它们**都是「正确」的各自口径**。
- **判据**: 看时间戳先分清它在哪个口径：审计/`meta` 里的 `evict:*`、`sync_row.server_updated_at` 走 UTC 或设备时区；
  界面文案里的「上次对时 / 草稿恢复时刻」走 `ServerClock`。要跨端对时间，只信 `ServerClock` 与 `updated_at`，不要拿审计行直接比。
  改这一层时（例如把审计也换成 ServerClock）必须同时改 `evictSyncRows(cutoff)` 的 UTC 字符串比较（CS-15），否则淘汰窗口会偏一个时区。
- **证据**: 第 288 轮 dump `r288q7.xml`：`上次清理：2026-12-24 06:26:19 自动检查 未超水位：库 112 KB · 行 98 · 图片缓存 402 KB（6 个文件）`，
  同一屏「手机时钟偏差 +0.2 秒」，而本机 `Get-Date` 为 `14:26`；草稿提示条 dump `r288f.xml`：`已恢复 14:24:21 自动存的草稿`。
- **状态**: OPEN（README 第 288 轮 C 节已写明两个口径；下次动审计时间格式时一起处理 UTC 比较）。
## L-510 开机补推的重试链挂在 Handler 上，进程被系统冻结后不会续跑
- **Seen**: 1×
- **状态**: OPEN（现象已复现、取舍未定；`BootSyncReceiver.kt` 暂不动）
- **症状**: 飞行模式下 `adb reboot`，开机广播触发补推；三次退避 5318ms / 15075ms / 46879ms 全失败后，第 3 次（应 06:50:31 触发）到 06:50:57 都没出现，期间进程 3582 仍活着、前台是 launcher；关飞行模式 25 秒内也无任何 PjSync 行，直到 `am start` 冷启才 `pushed=1 pulled=1`。
- **判据**: 开机后进程从未进前台（cached 冻结）时，`logcat` 里 `网络还没通，Nms 后自动重试` 的 N 到点没有任何后续行，即为本条命中；进程若在前台则照常续跑。
- **根因**: `Handler.postDelayed` 在 cached 进程冻结期不走钟，解冻不补偿 → 「网络由断到通」触发点在最需要它的场景（开机后一直没开 App）里失效；实际补推只靠 冷启 / 回前台 / 手动「立即同步」 / 活着时的网络回调。
- **对策**: 事实与取舍已写进 README 第 289 轮 C 段；要真修只有两条路 —— 引 `AlarmManager`/`JobScheduler`（用户明确禁止引调度库），或把「开机补推失败」记进 `meta`、下次冷启/回前台无条件 mkick（现有冷启 `kick` 已能救回）。选路前不要改 `BootSyncReceiver.kt`。
- **证据**: `.verify/<round>-logcat-boot.txt`（三行退避 + `PjBoot` 起止）、`.verify/<round>-logcat-neton.txt`（联网后无新行）、`.verify/<round>-logcat-kick.txt`（冷启 `06:51:15 pushed=1 pulled=1`）、回读 `r289-now.db` 的 `sync_receipt 929016d1… applied`。

## L-511 用 pwsh 的 Start-Process + RedirectStandardOutput 起的 node 服务端，父 pwsh 退出后 2 分钟内静默死亡
- **Seen**: 1×
- **状态**: OPEN（已换起法；未查根因）
- **症状**: 15:22:34 起的隔离实例（PID <pid>）在 7801 正常服务到 15:24:35，之后手机侧全是「连接超时」，`Get-NetTCPConnection` 查 7801/38471 都没有监听，PID <pid> 已不在进程表，`r290-srv.err.log` 空白，stdout 只停在最后一条正常请求。
- **判据**: 实例起来后几分钟内突然「无监听、无错误日志」即命中；用 `cmd /c "… >> out 2>> err"` 方式起的实例（PID <pid>）同环境下持续存活。
- **根因**: `Start-Process -RedirectStandardOutput/-RedirectStandardError` 把子进程的 stdout/stderr 接到起它的那次 pwsh 的管道；那次 pwsh 一退出管道就断，子进程写日志失败（或收到断管）后退出，且来不及写错误。
- **对策**: 起隔离实例一律走 cmd 重定向，日志由 cmd 重定向到文件，进程脱离 pwsh 生命周期；起完仍要核对 `7801` owner 与 `.instance.lock` 一致。**第 291 轮追加**：不要在 PowerShell 里手拼 `cmd.exe /c "set …&& \"<node 带空格路径>\" …"` —— 反斜杠转义到 cmd 那头会变成字面 `\"`，实例直接起不来（报「不是内部或外部命令」）；改成**先写一个 `.cmd` 文件**（`@echo off` + 多行 `set` + 带引号的 node 绝对路径 + `>> out 2>> err`），再 `Start-Process cmd.exe -ArgumentList '/c','<该 .cmd 路径>'`，一次成功（`r291-run.cmd`）。
- **证据**: `.verify/<round>-srv.out.log`（停到 15:24:35）、`.verify/<round>-srv.err.log`（空）、`r290-srv2.out.log`（PID <pid> 起、后续持续有请求）。

## L-512 冲突期间「冲突 N 条」两处计数不一致（同步卡 1 / 缓存卡 2）
- **Seen**: 1×
- **状态**: CLOSED（第 291 轮孪生轮定位并修复，真跑两处都是「1」）
- **症状**: 同一次真跑里，设置页同步卡三格显示「冲突 1 条」，往下滚到缓存与重建卡显示「待同步 2 条（待传 0 / 冲突 2 / 失败 0）」；服务端 `sync_conflict` 只有 1 条未解决。
- **判据**: 冲突未解决期间两个卡片的冲突数不相等，就以服务端 `/sync/conflicts` 的条数为准（本轮即按此判定 1 条）。
- **根因**: 已定位 —— 两处各算一套：同步卡三格取 `SyncEngine.refreshCounters()` 的 `pendingCount()/conflictCount()/failedCount()`（`conflictCount()` 只数本地 `conflict` 表行数）；缓存与重建卡取 `SyncStore.unsynced()`，其 `conflictOps` 把 outbox 里 `state='conflict'` 的 op **整笔**加进 `total` 与「冲突」显示，不问有没有对应 conflict 行。一次冲突本来就同时留「1 条 conflict 行 + 1 条卡住的 op」，于是同一个问题被算两次。
- **对策**: ① `SyncStore.unsynced()` 的 `conflictOps` 改为只数**没有对应 conflict 行的孤儿 op**（`NOT EXISTS (SELECT 1 FROM conflict c WHERE c.table_name=outbox.table_name AND c.row_id=outbox.row_id)`），孤儿 op 仍进 `total` 挡住重建；② `SyncEngine.refreshCounters()` 改从 `unsynced()` 取三个数，两处只剩一个来源。`SyncReport.conflicts`（push 回执文案）仍用 `conflictCount()`，因为那是「这一轮新产生的冲突」。
- **证据**: `.verify/<round>h2.xml`（同步卡「冲突 1」）、`.verify/<round>h4.xml`（缓存卡「冲突 2」）、`r290-now.db` 回读 `conflict_count [[1]]`；第 291 轮复现并复验：四包 `16:24:16`（`760AE5CE/96ED4151/F8786BB0/02C8CC58`）装机后，同步卡「待上传 0 / 冲突 1 / 失败 0」、冲突卡「待处理冲突（1）」、缓存卡「待同步 1 条（待传 0 / 冲突 1 / 失败 0）· 从没拿到回执 0 条」三处同数；点「确认重建」仍被拒「还有 1 条未同步（待传 0 / 冲突 1 / 失败 0），已停止重建」，说明保护没被削弱。截图 `r291-03-sync-card-conflict.png` / `r291-04-cache-card.png` / `r291-05-rebuild-refused.png`。


## L-513 `.cmd` 批处理只用了 `%2`，「档位」参数没落到命令行 → mock 静默跑成另一档
- **Seen**: 1×
- **状态**: OPEN（第 292 轮踩到，已改法，未到 3× 硬化阈值）
- **症状**: 想跑「挂住不回」的 hang 档 mock，起出来的进程却是 empty 档：mock 日志仍打印 `mode=empty`、每次 `/sync/push` 都立刻回 `200 {"code":0,"data":{}}`，而客户端 logcat 里一次 `SocketTimeoutException` 都没有。
- **判据**: 起完 mock 先读它自己的第一行日志（`r292 mock listening 7801 mode=?`），档位与预期不符就不要继续往下取数 —— 否则会把 A 档的现象记成 B 档的结论。
- **根因**: `r292-mock.cmd` 里写的是 `node r292-mock.js >> <%2> 2>> <%2>.err`，`%1`（档位）根本没出现在命令行里；`Start-Process cmd.exe /c r292-mock.cmd hang r292c.out.log` 传进来的两个参数只有一个被用上，node 的 `process.argv[2]` 为空 → 落到默认值 `empty`。
- **对策**: 批处理里每个参数都要显式落位（`node <脚本> %1 >> <%2> 2>> <%2>.err`），并且启动后**必读一次首行日志核对档位**；发现档位不符就 `Stop-Process` 掉占端口的 node、删 `.instance.lock` 再起。
- **证据**: 第一版 `.verify/<round>-mock.cmd` + `r292b.out.log`（首行 `mode=empty` 却在 hang 场景下持续回 200）；修好后的 `r292c.out.log` 首行 `r292 mock listening 7801 mode=hang`，才拿到 `hit#1 hang POST /api/v1/sync/push len=391 → 挂住不回`、31 秒后 `客户端断开`。

## L-514 清单行坐标跨状态复用 → 点错条目（想勾「身份证」实际勾了「医保卡」）
- **Seen**: 1×
- **状态**: OPEN（第 292 轮踩到）
- **症状**: 5/89 态按第 291 轮记下的 `(700,2241)` 点「身份证」，页面确实从 5/89 变成 4/89，但后续同步的真正对象是「医保卡」（服务端回执 `2e194e6c… 医保卡 is_checked=0`，而「身份证（NAS 改）」的 `updated_at` 一直是 09:20:00 没动）。
- **判据**: 勾完一条立刻 dump，用被点条目的**文本**核对（同一 `bounds` 上出现的是不是预期那一行）；只看页头计数变化不足以证明点对了行。
- **根因**: 清单行位置随勾选状态与分组折叠变化（5/89 态的「身份证」在 `[180,2210][1254,2273]`，4/89 态整体上移），硬编码的坐标会悄悄落到相邻条目上；而且 `text` 节点 `clickable=false`，点偏了也不会报错。
- **对策**: 一律先 `uiautomator dump`，按 `//node[@text="<条目名>"]` 取 `bounds` 再算中心点，不要跨轮复用坐标；勾完再 dump 一次核对条目标签与页头计数。
- **证据**: `.verify/<round>a.xml`（4/89，行 `身份证（NAS 改）@[180,2006]`）、`.verify/<round>-now2.db` 回读 `by_id_2e19 → 医保卡 is_checked=0 / 09:23:20`；按文本取 bounds 点回后 `.verify/<round>i.xml`（5/89）与 `r292-now3.db`（`医保卡 is_checked=1 / 09:25:41`）。

## L-515 编辑已记过的睡眠、两格时间空着直接保存 → 把库里 sleep_hours 清成 null
- **Seen**: 1×
- **状态**: CLOSED（第 293 轮主线定位并修复，新包真跑「保存后时长保持 2」）
- **症状**: 今天这条 `daily_record` 先记了睡眠（入睡 02:00 / 起床 04:00 ⇒ `sleep_hours=2`）；再次打开同一个弹窗，两格时间显示「选择」空白、也没有「睡眠时长」提示，此时直接点「保存」，服务端 `sleep_hours` 会从 2 变成 null（本轮修前的代码路径必然如此）。
- **判据**: 「编辑态不输入任何东西直接保存」应当**只更新确实改动过的列**；服务端 `sleep_hours` 由 2 变 null、而 `note`/`sleep_quality` 未变，即命中。
- **根因**: 睡眠的时间**不落 `bedtime`/`waketime` 列**，只折算成 `sleep_hours`；App `save()` 里写的是 `fields.put("sleep_hours", hours ?: JSONObject.NULL)` —— 两格空 ⇒ 每次都显式写 NULL 覆盖。网页 `saveSleep()` 的 `hours` 是 `number | undefined`，没填时间时**这个键根本不提交**（`doUpsert` 只带有的键），库里原值不动。两边「空」的语义不同，App 把「这次不改」说成了「改成空」。
- **对策**: 按网页口径改：`hours != null` 才写；`hours == null` 且 `row.data.num("sleep_hours") != null` ⇒ 不碰这一列；只有新建态（库里本来就空）才写 NULL。同时补编辑态提示条「已记录睡眠时长 X 小时（不重选时间就保持原值）」，让用户知道已有值不会被清。
- **证据**: 修前 `.verify/<round>-now.db`（`sleep_hours=2 / poor / r293sleep / 09:55:25`，回执 `baca05d5… applied`）；修后新包（批次 `17:57:44`）同弹窗直接保存 ⇒ `.verify/<round>-now2.db` 仍 `sleep_hours=2 / poor / r293sleep`、`updated_at 09:58:54`、回执 `f63bd310… applied`、logcat `round done: pushed=1 pulled=1`；截图 `r293-03-sleep-edit-hint.png`（提示条 + 两格空）。注：「清零」那一半只有代码路径判据，旧包已被本轮新包覆盖，未在旧包上单独取证。

## L-516 记录页「添加」菜单是网格：一次 swipe 跨过的行数不稳定，盲点会开到相邻项
- **Seen**: 1×
- **状态**: OPEN（第 293 轮踩到，记下流程）
- **症状**: 想开「睡眠」弹窗，按上一轮记住的「swipe 一次 + tap (1030,1290)」盲点，结果开出来的是「血红蛋白记录」弹窗（弹窗里带着历史值 112、还有「清空这一项」按钮），差一步就把别人的记录改了。
- **判据**: 点击后先 dump 看弹窗标题是不是预期那个（`记录睡眠` / `血红蛋白记录`…）；标题不符立刻点「取消」退出，**不要**在这个弹窗里点保存/清空。
- **根因**: `添加记录项` 面板是 4 列网格，`input swipe 672 1800 → 672 900` 在同一个面板上跨过的行数随内容高度/惯性变化（实测同一手势有时停在「便便/睡眠」一行、有时直接到「血红蛋白」），y 坐标不可跨轮复用；菜单项文本才是稳定的锚点。
- **对策**: 面板打开后 `uiautomator dump`，按 `//node[@text="睡眠"]` 取 `bounds` 再算中心点；没命中就小步回滚（`swipe 672 900 → 672 1300`，300ms）再 dump，直到文本对得上；点开后再 dump 一次核对弹窗标题。
- **证据**: 误开时 `.verify/<round>l.xml`（标题 `血红蛋白记录` / 值 `112`）、`r293o.xml`（一次 swipe 后屏上已是 `血红蛋白`）；按文本取 bounds 后 `.verify/<round>s.xml`（`睡眠 @[990,960][1071,1023]`）、`r293q.xml`（标题 `记录睡眠`）。

## L-517 失败箱的按钮文案是「重发 N 条没传上去的提交」，按「重发」精确匹配找不到；mock 只脚本化 push 时失败卡还会多一条噪声
- **Seen**: 1×
- **状态**: OPEN（第 294 轮踩到，做法记下）
- **症状**: 整包 4xx 转失败箱后，想点「重发」把 op 推上去，`//node[@text="重发"]` 连查 5 次都是 0；实际节点文本是整串 `重发 1 条没传上去的提交`（`[210,2652][679,2680]`）。同一张卡上另有一条 `读取推送配置失败：r294 mock: only /sync/push is scripted`，那是 mock 把非 push 接口也回 503 造成的噪声，不是真失败原因。
- **判据**: 失败卡要区分「这条 op 为什么失败」与「卡片附带的其他请求失败」；按文本找按钮一律用 `contains(@text,'重发')`，别用等号。
- **根因**: 按钮文案是「动词 + 条数 + 说明」的动态句子（条数会变），不是固定标签；mock 只脚本化 `/sync/push`、其余 503，于是设置页里「推送配置」这类读接口也会失败并显示在同一张卡的说明区。
- **对策**: 定位按钮用 `contains(@text,"重发")` 或直接取首个 `clickable=true` 且高度 ≥48dp 的兄弟节点；判定「是否真转失败箱」只认 `PjSync` 日志的 `整包被拒 HTTP 400：N 条 op 转失败箱` 与缓存卡「失败 N」，不认卡片里的附带报错。
- **证据**: `.verify/<round>v3.xml`（`这 1 条是同一个原因：NAS 退回了整包（HTTP 400）…` + `丢掉这条改动`）、`r294y.xml`（`重发 1 条没传上去的提交` 全串 + `读取推送配置失败：…only /sync/push is scripted`）、logcat `整包被拒 HTTP 400：1 条 op 转失败箱（设置页可重发或丢掉）`。

## L-518 PowerShell 里从 uiautomator 的 `bounds` 抠数字要先 `[string]` 强转，否则 `[regex]::Matches` 返回空
- **Seen**: 1×
- **状态**: OPEN（第 294 轮踩到）
- **症状**: `$nums=[regex]::Matches($btn[0].bounds,'\d+')` 之后 `$nums[0]` 报 `Cannot index into a null array`，而 `$btn[0].bounds` 打印出来明明是 `[334,1209][504,1270]`。
- **判据**: 同一份 XML 换成 `[regex]::Matches([string]$btn[0].bounds,'\d+')` 立刻正常；判「解析失败还是节点没找到」要先看 `$btn.Count`，再看 `$nums.Count`。
- **根因**: PowerShell 把 XmlElement 的属性当 `System.Xml.XmlElement` 的成员对象传进 .NET 方法，重载解析到 `Matches(string,string)` 时没有做隐式转换，返回空集合。
- **对策**: 一律 `[string]$node.bounds` 再匹配；或者直接用 `-split '[^\d]+'` 拿数字。写完先打印 `$nums.Count` 断言为 4。
- **证据**: 本轮同一段脚本两次运行对比（第一次 `$nums[0]` 抛 null array，第二次加 `[string]` 后 `tap 419,1240` 成功命中「立即同步」）；另见 L-513/L-516 同族的「坐标要靠 dump 取、不能背」。

## L-519 软键盘顶起弹窗后 `EditText` 的 y 坐标全变：连点「第二格/第三格」会把值写进同一格
- **Seen**: 1×
- **状态**: OPEN（第 295 轮踩到）
- **症状**: 三围弹窗（未弹键盘时）三格 EditText 在 `[180,1656]/[180,1899]/[180,2142]`；按这三个中心点依次 tap + `input text` 后 dump，得到 `88 / 7296 / 空` —— 第二次 `72` 与第三次 `96` 都写进了第二格（`72` + `96` = `7296`），第一格是对的、第三格全程没被聚焦。
- **判据**: 「输入三个数，dump 出 `88 / 7296 / 空`」即命中；正确结果应逐格匹配（`88` / `72` / `96`）。凡是「一次 tap 后弹窗整体上移」的表单，坐标就不能跨输入步骤复用。
- **根因**: 第一格 tap 聚焦后软键盘升起，`Dialog` 被顶起/压缩，整个弹窗元素整体上移（本轮实测三格各上移约 127px，且第一格不再在 `1656`）；脚本仍按「弹键盘前」的坐标点第二、第三格，落点变成了第二格与本格下方的说明文字。
- **对策**: 每写一格就重新 `uiautomator dump`，按 `//node[@class="android.widget.EditText"]` 的第 i 个节点取 `bounds`；写完必须再 dump 校验每格文本（本轮就是靠 dump 才发现 `7296`）。数值表单建议先 `input keyevent 4` 收键盘再 dump。
- **证据**: `.verify/<round>c.xml`（键盘未弹时的三格 bounds）、`r295d.xml`（输入后 `88 / 7296 / 空`，截图 `r295-01-trio-typed.png` 213,253B）、`r295f.xml`（丢弃草稿前草稿已按 `88 / 7296 / 空` 恢复，截图 `r295-02-trio-draft-restored.png`）。

## L-520 「推前对时」的现场不能靠连跑同步造：每轮成功 pull 都会刷新 `checkAtMs`，gap 永远是 0
- **Seen**: 1×
- **状态**: OPEN（第 296 轮踩到）
- **症状**: 新加的 `calibrateBeforePushIfStale()`（距上次对时 ≥5 分钟才先对时再推送）装机后，联网状态下连点两次「立即同步」，logcat 里只有 `round done: pushed=0 pulled=0`，**一条 `PjClock` 都没有**，看着像探针根本没被调用。
- **判据**: 先看 `PjSync round done` 的 `pushed` —— 若是 0，闸门一（`pendingCount()>0`）就把探针挡掉了；再看「上次对时」那一行的时间是否刚被刷新（成功 pull 里 `calibrateFromState` 会写 `clock_check_at`）。两者都成立 ⇒ 不是探针坏了，是**现场没造出来**。
- **根因**: 墙钟校准挂在 `pullAllInner()` 里，每轮**成功** pull 都写 `checkAtMs`；只要网络通，gap 就恒定在秒级，5 分钟阈值永远不满足。同时后台 `kick` 会在写入后 1–2 秒把 op 推掉，手工点同步时 pending 已经是 0。
- **对策**: 造现场必须让「成功 pull」缺席：① 飞行模式（`ping` 到 `Network is unreachable` 才算真断）→ ② 勾一条清单项攒 1 条 op（`5/89`）→ ③ **等 ≥5 分钟**（离线期间无 pull，`checkAtMs` 停在旧值）→ ④ 联网（`ping` 到 `1 received`）→ ⑤ 点「立即同步」→ ⑥ 立刻 `adb logcat -d -s PjClock:* PjSync:*`。此时应看到 `推前对时（距上次对时 N 分钟）… 继续补推` 紧接 `round done: pushed=1`。
- **证据**: 本轮 `11:38:21.051 PjClock: 推前对时（距上次对时 7 分钟）：已按 NAS 墙钟校准，偏移 28798654→28799007ms，继续补推` + `11:38:21.643 round done: pushed=1 pulled=1 err=null`；反例是 `11:30:10 / 11:30:18` 两轮 `pushed=0` 无 PjClock（`.verify/<round>y3.xml` 显示「上次回执 11:23 新写 1」= op 早已被后台推掉）。

## L-521 PowerShell 双引号里写 `.verify/<round>x.xml` 会被当成转义：`\r` 变回车，adb 报 "failed to stat remote object"
- **Seen**: 1×
- **状态**: OPEN（第 296 轮踩到）
- **症状**: `& $adb pull /sdcard\r296aa.xml .verify/<round>aa.xml` 报 `adb: error: failed to stat remote object '/sdcard\r296aa.xml': No such file or directory`（远程路径里 `\r` 被解释成回车符，显示成 `/sdcard` + 换行 + `296aa.xml`），随后 `Get-Content .verify/<round>aa.xml` 也报文件不存在，整段脚本后一半（飞行模式、ping）没执行。
- **判据**: 报错里远程路径被拆成两段、或本地 `\r` 开头的文件名变成 `296aa.xml`（少了 `.verify` 前缀），就是 `\r` 被转义；同一条命令里前几个用单引号的路径却正常。
- **根因**: PowerShell 双引号字符串里反斜杠虽不是转义符，但 `adb pull` 的参数是给 adb 的，Windows 侧路径分隔符 `\r` 在某些插值/拼接（尤其 `"$dir\r296x.xml"`）里被当成 `\r` 控制字符；一旦先把字符串拼好再传，`adb` 看到的就是带 CR 的路径。
- **对策**: `.verify` 下的路径一律用**正斜杠**（`.verify/<round>aa.xml`）或 `Join-Path`；`adb pull` 的远程路径也写正斜杠（`/sdcard/r296aa.xml`）。脚本里 `Out-Null` 吞掉 stderr 会让这类失败静默，建议 pull 之后先 `Test-Path` 再解析 XML。
- **证据**: 本轮 `adb: error: failed to stat remote object '/sdcard\r296aa.xml'` + `Cannot find path '<repo>\pregnancyjournal-apk\.verify/<round>aa.xml'`；改成 `.verify/<round>aa.xml` 后同一段脚本一次通过（`r296ab.xml` 读到 `全部 5/89 · 6%`）。

## L-522 草稿存了值、恢复却空：血糖弹窗初始化从不读 `draftVal()`，「已恢复草稿」提示条与空输入框同时出现
- **Seen**: 1×
- **状态**: OPEN（第 297 轮踩到，已修并复验）
- **症状**: 记录页血糖弹窗离线填「餐后1h 7.6」→ `am force-stop` → 重启重开弹窗，**顶部提示「已恢复 21:29:18 自动存的草稿」但血糖值输入框是空的**（`EDIT | ''`），备注列还是库里的旧值。用户看到提示以为有草稿，其实是空表单 —— 一旦点保存就是拿空值覆盖。
- **判据**: `uiautomator dump` 里出现「已恢复 … 草稿」的同时 `EditText[0].text == ''`，而同一个弹窗的血压/饮水/睡眠恢复都正常 ⇒ 不是草稿没落盘（提示条证明 `readMetricDraft` 拿到了），是**初始化时没把草稿喂给这个字段**。
- **根因**: `ui/MetricEdit.kt` 里草稿写入侧 `primary = when(kind){ BLOOD_GLUCOSE -> glucose }` 是对的，但初始化侧 `var glucose` 只取 `data?.num("blood_glucose_fasting/1h/2h")`，**从不看 `draftVal()`**；`glucoseNote` 也只读 `data?.str("note")`，且草稿 `x` 的血糖分支只存了 `period`、根本没存 `note`。同类还有一处：草稿 `x` 空值时 `filterValues` 会把它滤掉，所以「只存了时段」的草稿照样能弹提示（提示条存在 ⇒ 但内容只有时段）。
- **对策**: ① `glucose` 改成 `if (kind == BLOOD_GLUCOSE) draftVal() ?: fmt(库内该时段值) else 旧逻辑`；② `glucoseNote` 改成 `(if (kind == BLOOD_GLUCOSE) draftExtra("note") else null) ?: (data?.str("note") ?: "")`；③ 草稿 `x` 血糖分支补 `"note" to glucoseNote.trim()`（空串会被 `filterValues` 过滤，不会造出假草稿）。**验收必须重编后复跑同一路径**，因为这类缺陷在旧包上「提示条正常」会把问题掩盖掉。
- **证据**: 修前 `r297-04.png`（250,483B，提示「已恢复 21:32:29」+ 空输入框，dump `r297k.xml` 里 `EDIT | ''`）；修后 `r297-05.png`（249,151B，同一路径恢复出 `EDIT '7.6'`，dump `r297n.xml`）；端到端回执 `d2affb6e-ce57-4219-a40c-15a50cdf5ac5` `applied`、服务端 `blood_glucose_1h=7.6`。

## L-523 用 mock 跑「整包 400」时，顶部错误条显示的是 503（非 push 路径），别把它当成 push 的 400 结果
- **Seen**: 1×
- **状态**: OPEN（第 297 轮踩到）
- **症状**: 起 `r294-mock.js 400html` 后，设置页顶部红条写「NAS 服务暂时不可用（HTTP 503），稍后自动重试」，同时「失败 1 条」出现。第一眼像是「push 回了 503 却进了失败箱」，与「5xx 不进箱」的口径冲突。
- **判据**: 失败卡里给的是「重发 1 条没传上去的提交」且待上传为 0 ⇒ op 确实从 outbox 转进了失败箱（4xx 路径）；再去 mock 日志确认 `POST /api/v1/sync/push` 那次是 `http=400`、而 503 那几条全是 `GET /sync/pull|checklists|sync/conflicts`。两件事分属不同请求，红条只反映最后一次**读**请求的失败。
- **根因**: `r294-mock.js` 只脚本化 `/sync/push`，其它路径一律 503；App 的 `FailLine`/同步卡错误条取的是「最近一次失败的读请求」，push 失败则单独进失败箱。两者同时出现时，红条文案会盖住 push 的真相。
- **对策**: 判读顺序固定为「设置页三格数字 → 失败卡文案与按钮 → mock 日志的 push 那一条 → 服务端 `sync_receipt`」。只看红条会把 4xx 与 5xx 判反。复原后必须点「重发」并看到回执 `applied` 与失败格归 0，才算这一档跑完。
- **证据**: mock 日志 `hit#4..#11 400html GET /api/v1/sync/pull|checklists|sync/conflicts`；`curl -X POST .../sync/push` 回 `http=400`；失败卡截图 `r297-08.png`（359,404B）；重发后 `r297-09.png`（368,209B，失败卡消失、回执「12-24 13:38 新写 1 · 重放 0 · 冲突 0 · 拒收 0」），服务端回执 `4e5f0a2b-… applied`。

## L-524 清单页出现「读失败」那一行之后，所有条目整体下移：按基线坐标去点会勾到隔壁那一行
- **Seen**: 1×
- **状态**: OPEN（第 298 轮踩到）
- **症状**: 飞行模式冷启进清单页做「本地改动 + 服务端也改」的冲突现场，按基线记录的身份证行中心 `(717,2241)` 点了一下，界面确实变成 `4/89`，但事后查服务端回执发现 `applied` 的是 **医保卡**（`2e194e6c-…`），身份证那行（`1d4133c7-…`）既没有新 op 也没有回执 —— 现场造错了，后面的冲突断言全落空。
- **判据**: 点数后先别急着往下做，拿回执里的 `row_id` 与想改的那一行 id 对一遍；或者在 dump 里 `contains(@text,"身份证")` 的 `bounds` 与点击坐标比对（本轮 `4/89` 态身份证在 `[180,2006][1254,2069]`，比无错误条时上移了 204px）。
- **根因**: 清单页的「读失败」行是 LazyColumn 的第 0 个 item（红条 116px + 12dp 间距），它一出现，后面**每一条**都整体下移约 204px；而基线坐标（`[180,2210][1254,2273]`）是在**没有**错误条时量的。离线造现场时错误条必然存在，两者叠加就点到邻行（医保卡正好在身份证下方 144px 内）。
- **对策**: 造 dirty 一律「先 dump 再点」：`uiautomator dump` → 用 `contains(@text,"<条目名>")` 取 `bounds` → 算中心点 → `input tap`；点完再 dump 一次核对 `全部 X/89` 的变化方向（勾上/取消）与行文案。别把「页面加载/错误条/键盘」出现前的坐标缓存下来复用。
- **证据**: 本轮 `r298d.xml`（离线 `全部 4/89 · 4%`）+ 服务端回执 `3e782b6e-ebcf-40f0-951c-6728ec2278d1 checklist_item 2e194e6c-… applied 2026-12-24 14:17:36`（是医保卡不是身份证）；`r298e.xml` 显示身份证行此时在 `[180,2006][1254,2069]`、文案仍是「身份证（NAS 改）」，说明它本地没被动过。

## L-525 用「把服务端 updated_at 改回旧值」做的复原，客户端永远拉不回来：本地会长期停在旧内容
- **Seen**: 1×
- **状态**: OPEN（第 299 轮孪生发现，现场由第 298 轮的复原手法留下）
- **症状**: 第 298 轮收工时把 `checklist_item` 那条 `1d4133c7-…` 的 `name` 从「身份证（NAS 第298改）」改回「身份证（NAS 改）」、`updated_at` 也改回 `2026-12-24 13:38:39`。下一轮（第 299 轮）打开清单页，第一眼看到的却是「身份证（NAS 第298改）」，同时只读回读库里明明是「身份证（NAS 改）」 —— 两端不一致，而且再怎么等两小时也不会自愈。
- **判据**: 改服务端行之后，既要回读库里的 `name`/`updated_at`，也要看 App 上同一条文案有没有跟上。pull 是**按 updated_at 游标增量下发**的：把时间戳改回更早的值，这行就落到游标之前，再也不会被下发；客户端又没动过它（不 dirty），所以也不会靠 push 纠正。
- **根因**: 「复原」被理解成「把数据库那一格改回原值」，但同步协议里 `updated_at` 是**单调递增的版本号**，不是可回滚的字段。往回改版本号 = 让这次改动对客户端不可见。
- **对策**: 复原测试数据一律写**新**时间戳（本轮写 `2026-24 14:52:00`），内容可以改回原值但时间戳用当前时刻；确需「回到某一版内容」就当作一次新改动下发。已经踩坑时的纠正手段：对那一行做一次本地改动再推（会走冲突/覆盖）、或走「从 NAS 重拉这几行」/ 安全重建。
- **证据**: 本轮 `r299ta.xml` 首屏「身份证（NAS 第298改）」`全部 5/89 · 6%` vs `r299t-now.db` 的 `IDCARD`（`1d4133c7… name=身份证（NAS 改） updated_at=2026-12-24 13:38:39`）；改用 `14:52:00` 复原后 `r299tn.xml` 变成「身份证（NAS 改）」、logcat `round done: pushed=0 pulled=1`。

## L-526 设置页的冲突卡排在「推送」段之后：按同步卡的坐标去找会以为卡片没渲染
- **Seen**: 1×
- **状态**: OPEN（第 299 轮踩到）
- **症状**: 服务端已 `CONFLICT_OPEN=1`、同步卡也写着「上次回执 冲突 1」，但在同步卡上下滚了三屏都找不到「待处理冲突（1）」；一度怀疑卡没渲染（第 285 轮确实修过「冲突卡悄悄消失」），差点误判成新缺陷。
- **判据**: 设置页是 LazyColumn，冲突卡是 `PushSection` **之后**的 item：同步区 → 只读巡检 → 待同步统计 → 缓存与清理 → 安全重建 → 设备 → 推送四渠道（企业微信 / 飞书 / 钉钉 / Bark，各占一屏）→ 没传上的改动 → 待处理冲突。从同步卡往下要 ~8 次小步下滑（每次 500–700px）才到。
- **根因**: 找卡片时把「同步卡」当锚点，而推送四渠道中间夹了约 3 屏只读说明，视觉上像「已经滚到底了」。
- **对策**: 找设置页底部卡片不要按固定次数估：每滑一步就 `uiautomator dump` + `SelectNodes('//node[@text!=""]')` 打印全部文本，命中目标标题（如「待处理冲突」）就停；也可以用「推送」「Bark 推送」这类段标题当路标。
- **证据**: `r299tk6.xml`（底部刚露出「待处理冲突（1）」`[108,2663][484,2680]`）、`r299tk7.xml` / `r299tk8.xml`（卡片完整：副文案「两个字段不一样」、diff 行「名称 `身份证（NAS 第299改）` ｜ `身份证（NAS 第298改）`」、冻结说明 `[108,1148]`、两按钮 `[180,1256][393,1317]` 与 `[561,1256][816,1317]`）。

## L-527 冷启后立刻截图，清单页还没有错误行：`ensure-defaults` + `GET /checklists` 两个请求都失败落定要 6–8 秒
- **Seen**: 1×
- **状态**: OPEN（第 300 轮孪生踩到）
- **症状**: 用 mock（除 push 外一律 503）顶掉真实例后冷启进清单页，4 秒后截图 + dump：画面干净、`全部 5/89 · 6%`、一条错误行都没有，看起来像「分档没生效」；mock 日志明明已经记下 `POST /checklists/ensure-defaults`（hit#7）与 `GET /checklists`（hit#8）都被拒。再等 6 秒重新 dump，错误行才出现。
- **判据**: 清单页 `load()` 是两步网络（先 ensure-defaults，再 `GET /checklists`），`ApiClient.callRaw` 还有多线路回退与 3s 建连超时，两步都失败才把 `loadFailKind` 落定；1400ms 级别的等待不够。判据是**在 dump 里真的命中错误行文案**（如「NAS 那边暂时不可用」/ 服务端原话），而不是「截图看着像失败」。
- **根因**: 页面先渲染本地数据、失败行后补（这是 §1 三态里「有数据不画空」的正确行为），取证时把「先渲染」当成了「已经失败」。
- **对策**: 冷启 → 切到目标 tab → 至少轮询 dump 3 次（间隔 3–4s）直到命中错误行，再截图；拍完顺手看一眼 mock/服务端日志里对应路径的 hit 行，两边的时刻能对上才算证据。别用固定 `Start-Sleep 4` 一锤子。
- **证据**: `r300ta.xml`（14:46:2x，无错误行、`4/54` `全部 5/89 · 6%`）vs `r300tb.xml`（同一次冷启，6 秒后）错误行「NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试」`[60,227][1098,343]`；`r300t-mock500.log` 的 hit#7/hit#8 时间戳 14:46:23。4xx 档同样：`r300tc.xml` 是在 10 秒后才拿到「r300 mock: 整体 4xx（非 push 路径也拒）」。

## L-528 页面错误条只有 `String` 时拿不到档位：状态类要同时留 Throwable，否则只能「接一半」FailLine
- **Seen**: 1×
- **状态**: OPEN（第 301 轮主线踩到）
- **症状**: 想把用药方案「今日用药」卡收编到统一 `FailLine(kind, …)`，发现 `DoseTakenState` 只有 `error: String`（由 `DoseToday.errText(e)` 拼出来），`failKind()` 无从下手 —— 要么丢档位退回自绘条，要么把整个取数层改写。
- **判据**: 凡是失败态要分档（断网 / 5xx / 4xx / 令牌 / 证书）的地方，状态里必须能拿到**原始 Throwable**；只存「人话文案」就只能一刀切说「读取失败」。
- **根因**: 早期为了省事把 `catch (e)` 直接折成字符串存进 state，后来加 `FailKind` 时没有回头补齐 —— 界面层再想分档已经没有源头。
- **对策**: 状态类加一个 `fail: Throwable?`（`error` 保留给人看），失败分支同时落两者；渲染时 `kind = fail?.failKind()`、`detail = error`。页面之间共享的状态类（如首页与用药页共用 `DoseTakenState`）改一处即两处生效，但**要顺带确认另一个使用方编译通过**。
- **证据**: `DoseToggle.kt` 加 `val fail: Throwable? = null` 后，首页与用药页两块都出「连不上 NAS（手机没网，或设备不在线）—— 今日用药没丢…」`r301t-d-home-offline.png` / `r301t-e-dosepage-offline.png`；产后页改签名后出「…—— 月子数据没丢…」`r301t-f-pp-offline.png`。

## L-529 造「部分回执」的 mock 要按批次大小设条件，否则重试一轮就把状态补齐、测不出卡住
- **Seen**: 1×
- **状态**: OPEN（第 301 轮主线踩到）
- **症状**: 第一次写 mock 时「永远只回第一条 op 的 applied」，batch=2 时确实留下 1 条未回执，可客户端立刻重发那一批（此时只剩 1 条），mock 又把它当「第一条」回了 applied —— 队列被补齐，设置页回到「待上传 0」，看起来像「部分回执没生效」。
- **判据**: 观测窗口只有**一个批次**。要证明「没回执的 op 会留在队列」，mock 必须让状态**跨重试稳定**（本轮做法：只有 `ops.length >= 2` 才回第一条，单条批次全漏回执）。
- **根因**: 把「部分回执」当成一次性事件来造，忘了客户端有 5/15/45s 三级重试、且每次只发剩下的 op。
- **对策**: 造坏服务端先想清楚「客户端下一轮会发什么」，再决定回执规则；测完看两处日志对账 —— mock 侧「收到 N 条 / 回了 M 条」与 App 侧 `PjSync` 的「部分回执：N 条里 M 条」。
- **证据**: `r301t-mock2.out.log`：`push#1 收到 2 条，只回 checklist_item/1d4133c7… 这 1 条` → `push#2/#3/#4 收到 1 条，全部漏回执（0 条 applied）`；App 侧 待上传恒为 1、回执行「发出 2 条，其中 1 条没回执，仍在队列」（`r301tza.xml`）。

## L-530 用药页 / 产后页是无底部 tab 的全屏路由：`keyevent 4` 会直接退出 App，不是回首页
- **Seen**: 2×
- **状态**: OPEN（第 301 轮主线踩到）
- **症状**: 在用药页 / 产后页想回首页时按 `input keyevent 4`，直接落到桌面（下次 `monkey` 冷启才回去）；而在这类页面上点底部 tab 坐标也不切页（页面根本没有 tab 栏）。一度以为「首页 tab 点歪了」。
- **判据**: `uiautomator dump` 里有没有「首页 / 记录 / 日记 / 相册 / 产检 / 饮食 / 清单 / 设置」这八个 tab 节点 —— 没有就是全屏路由。
- **根因**: 这类二级页用独立 Activity/路由承载，`onBackPressed` 没有接管成「返回首页」，而是走系统默认 finish。
- **对策**: 定位目标页前先看 dump 是否有 tab 节点；在全屏路由里要换页，要么 `keyevent 4` 接受退出后重新 `monkey` 冷启，要么先想清楚入口再点。取坐标一律现 dump 现取（错误条/滚动会让整列位移，L-524）。
- **证据**: 用药页 dump `r301tg.xml`、产后页 dump `r301tp.xml` 均无 tab 节点；同一轮里在运动指南页（有 tab 节点）点 `(73,2848)` 能正常回首页。

## L-531 产检 tab 首次进入的 5 秒内会从「0/0 空态」切到真实列表：按钮纵坐标差 413px，按记忆坐标点会误入详情页
- **Seen**: 1×
- **状态**: OPEN（第 302 轮主线踩到）
- **症状**: 冷启后进产检 tab，立刻 dump 拿到 `已完成 0/0` 的空态，`+ 添加自定义` 在 `[1025,815][1278,883]`；照上一轮记下的 `(1150,850)` 去点，等列表（`3/15 20%`）加载完后按钮已经下移到 `[1025,1228][1278,1296]`，`(1150,850)` 落到「糖耐量筛查(OGTT)」这一行的可点区域，直接进了 OGTT 详情页。
- **判据**: dump 里既有 `0/0` 又有真实条目数，说明还在加载中途；**真实列表要等 `3/15 已完成产检 20%` + 「产检列表」标题行出现**（本轮约 5 秒）。
- **根因**: 产检列表首次加载会先渲染空态骨架，再整体换成一屏很高的卡片列表（首段 6-8 周检查还带 4 条提示 + 16 项检查内容），位置差一个屏高。
- **对策**: 进 tab 后先 `Start-Sleep -Seconds 5` 再 dump，**只认当次 dump 里的 bounds**；跨轮复用坐标一律作废（L-514 / L-524 同类）。误入详情页后：该页无 tab 栏，`keyevent 4` 会退 App（L-530 复发），正确姿势是重新 `monkey` 冷启再进 tab。
- **证据**: `r302e.xml`（空态，按钮 `[1025,815][1278,883]`）vs `r302h.xml`（真实列表，按钮 `[1025,1228][1278,1296]`）；误入 OGTT 详情 `r302f.xml`（「计划 / 检查准备 7 条提示 / 检查内容 4 项 / 检查结果 / 标记完成」），按 `keyevent 4` 后 `r302g.xml` 为桌面图标列表。

## L-532 月子页的九项表单要 `delivery_date` 有值才渲染：测草稿前必须临时写库，测完写新时间戳撤回
- **Seen**: 1×
- **状态**: OPEN（第 302 轮主线踩到）
- **症状**: 想测「月子每日恢复表单草稿」，进月子页却只有「先记下宝宝哪天出生」的分娩信息卡 + 空列表，找不到九个 chip 和备注框 —— 因为当前档案 `delivery_date` 为空，`PPDailyCard` 不渲染。
- **判据**: dump 里有 `选择日期 [129,925][324,1002]` 与 `保存 [629,1359][715,1420]`（分娩信息卡），但没有「恶露量 / 恶露颜色 / 乳房情况」字样 = 无分娩日期态。
- **根因**: 页面按「有分娩日期才有月子第 N 天与每日恢复」设计，草稿入口跟着表单一起被隐藏。
- **对策**: 停实例（`Get-NetTCPConnection -LocalPort 7801 -State Listen | Select-Object -ExpandProperty OwningProcess`）→ 用 sql.js 脚本只改 `delivery_date / delivery_type / updated_at` 三列 → 删 `.instance.lock` → `r291-run.cmd` 重启 → App 冷启拉到产后态再测。**测完必须把 `delivery_date` 撤回 NULL 并写新的 `updated_at`**（回填旧时间戳会让客户端永远拉不回来，L-525），再冷启确认首页回到「距离预产期 93 天」。
- **附带结论**: 草稿只在 `meta` 里，不点「保存今天的记录」就不产生 `postpartum_record` 行 —— 本轮两次杀进程恢复、一次丢弃之后，服务端该表仍是原先 2 行（`2026-12-18` / `2026-12-14`）。
- **证据**: `.verify/<round>-preg.js`（set / revert 两模式）、`r302-h-pp-form.png`（有表单）、`r302-j-pp-restored.png`（恢复提示 + 三 chip 选中）、`r302-l-pp-discarded.png`（丢弃后全空）、`r302-m-restored.png`（复原孕期态）。
## L-533 一次开机可能投递多次开机广播：后一次「队列已空」的补推会把前一次 `pending` 结局覆盖成 `ok`
- **Seen**: 1×
- **状态**: OPEN（第 303 轮孪生踩到）
- **症状**: 开机补推留痕已经按事实写成 `state=pending pending=1`（`15:41:02`，服务端停着推不上去），冷启 App 补齐后 `runSync()` 也写成 `later_ok`（`15:42:01.468`）；可设置页读到的却是「开机补推 23:42:02 **已完成**」—— 差 133ms 的第二条留痕把结局盖掉了。
- **判据**: `adb logcat -d -s PjBoot:*` 里同一次开机出现两组 begin/end：`begin 23:40:53` → `end pending=1 8664ms`，紧接着 `begin 23:41:53` → `end ok pending=0 8329ms`。第二组 begin 是进程被 `am force-stop` 后重新起来时又收到一次开机广播（模拟器镜像上 `BOOT_COMPLETED` 会重投给新进程）。
- **根因**: `meta.boot_push_last_v1` 只存一条（设计如此，为省 meta 体积），`noteBootPushEnd()` 无条件覆盖；而「补齐」那一刻 `pendingCount()==0`，于是第二条的 `ok` 合法地盖住了 `later_ok`。
- **对策**: 文案本身没说谎（它描述的是最近一次补推），所以这轮**不改行为**，只在 README ② 与本节记下：想保留「几点开机 / 几点补上」的完整链路，得把 `boot_push_last_v1` 改成环形审计（最近 3 条），或在 `noteBootPushEnd` 里「`later_ok` 不被 60 秒内的 `ok` 覆盖」。
- **取证姿势**: 判「欠账标记真生效」看 `PjSync: kick: … bootRedo=true` 这一行（本轮加在 kick 日志里）；判「补齐」看 `PjBoot: 开机补推欠的那一轮已补齐（pending 清零）` —— 两行都在 `adb logcat -d -s PjBoot:* PjSync:*` 里能一次抓全。
- **证据**: `.verify/<round>f.xml`（设置页那条「开机补推 23:42:02 已完成」）、`r303-c-settings-boot.png`（445,442B）、`r303-now.db`（服务端 `dd4dc757…` applied @ 15:42:01）。
## L-534 宫缩/胎动「计时中」的数据还没进 outbox，按 `pending` 数不出「这条没传」
- **Seen**: 1×
- **状态**: OPEN（第 304 轮主线踩到）
- **症状**: 飞行模式下宫缩页「开始 → 停止」后，新加的「还有 N 条没传到 NAS」条**不出现**；点「结束本次会话」退回首页、再进页面才显示「还有 2 条」。初看像提示条不更新。
- **根因**: 这两页的写路径分两段：计时/计次期间只在内存 + `meta` 草稿（`KEY_CX_DRAFT` / 胎动同名键）里攒，**只有「结束本次会话」/「结束并计数完毕」时才 `enqueueUpsert` 出 2 条 op**（会话 1 + 明细 1）。`SyncStatus.pending` 读的是 outbox 行数，所以计时中是 0 —— 条不显示是**正确**的，错的是我一开始用它当「有没有没保住的记录」。
- **对策**: 不改行为（本地草稿本来就是「退出也不丢」，§5 已满足）。要提醒「这次还没落库」得另加一条判据（比如页面自己知道 `localEntries.isNotEmpty()`），与「已经进队列」分开说；本轮各页原有的 `offline` 说明条正好负责这件事（「本次记录先存在手机上，联网后自动同步」）。
- **判据**: 进 outbox 的瞬间看 `PjSync` 的 `pushed=` 数与本轮 `sync_receipt`；页面条的条数变化跟它同步，就对。
- **证据**: `.verify/<round>-b-cx-pending-offline.png`、`r304-c-fm-pending-offline.png`、`r304-now.db`（`contraction` / `contraction_session` 两条 applied @ 16:21:37）。

## L-535 缓存清理的「预演」必须和真删共用同一段 SQL 谓词
- **Seen**: 1×
- **状态**: OPEN（第 304 轮主线，按此实现）
- **症状**: 预演说「已同步行 12 条可清」，点清理只删了 3 条 —— 用户会认为清理坏了，比不显示更糟（本轮按「共用谓词」实现，尚未造出该现场）。
- **根因**: 淘汰行有六个保护项（已同步 / 早于 cutoff / 非 dirty / 不在 outbox / 不在 conflict / 不是 `enc_unread:` 行），任何一处写成「字符差不多」的第二份 SQL 都会漂移；而 `evictSyncedRows()` 原来把这段 WHERE 写成函数内局部变量，外面想数一遍只能抄。
- **对策**: 把谓词抽成 `SyncStore.EVICT_WHERE`（`const val`，三引号里的换行与缩进对 SQL 无影响），真删与 `countEvictable()` 都引用它；图片/临时副本的保护（outbox id 命中、1 小时内不动）同样在 `preview()` 里按真删那套重算，**不要**用 `marks()` 的总数冒充「可清数」。
- **坑**: `countEvictable(cutoff, protected = true)` 传 true 时会连 `EVICT_PROTECTED_TABLES`（`pregnancy` / `app_config`）一起数；要「预演能清多少」必须用默认 false，否则会把基础数据算进去。
- **判据**: 预演截图 → 点清理 → 审计截图，两边的数字必须对上（本轮 6 个 → 6 个 → 0 个）；对不上就是谓词或保护集合漂了。
- **取证姿势**: 设置页「现在可清」那行 + 点完后「已清理：…」那行 + 「当前水位」那行，三行一起拍。
- **证据**: `.verify/<round>-e-settings-preview.png`、`r304-f-settings-after.png`、`r304m.xml`（审计那行）。
## L-536 设置页冲突卡排在「推送」段之后、「关于」之前：粗滑两下就整段跳过，会被误判成「冲突卡没渲染」
- **Seen**: 1×
- **状态**: OPEN（第 305 轮孪生踩到）
- **症状**: 同步卡明明写着「冲突 1 条」、缓存卡写着「待同步 1 条（冲突 1）」，可把设置页从头滑到尾都找不到冲突卡片；从「钉钉 推送」往下滑两下直接到「关于」，中间那段像不存在。差点当成第 285 轮那个「卡片不渲染」缺陷复发。
- **判据**: `uiautomator dump` 只截**当前视口**，LazyColumn 里滚出屏幕的 item 不会出现在 XML 里 —— 所以「dump 里没有」不等于「界面没渲染」。真实位置在 `MeScreen` 的 LazyColumn 顺序里：同步卡 → `AuditSection`(数据对账) → `TailnetCard` → `ConnectionCard` → `PushSection`(企业微信/飞书/钉钉) → 失败条目 → **冲突卡** → `AboutCard`。
- **对策**: 找冲突卡一律「先滑到最底（看到『关于』），再**向上**小步回滑（一次约 700px）」，不要从中间往下粗滑。回滑一次就能看到「待处理冲突（N）」标题。
- **根因**: 冲突卡是有条件渲染的 `item`（`conflicts.isNotEmpty()` 才插入），它必须先由 `refreshConflicts()` 把服务端清单拉下来才在列表里占位；而那一步是随进设置页异步跑的，位置又排在整页最靠下的四段之后，所以「中间那次粗滑」既可能发生在卡片入列之前、也可能直接把这一屏滑过去。
- **附带结论**: 判断「卡片是否真的渲染」用两条腿 —— 视口 dump 有标题文字，加上服务端 `sync_conflict` 有未解决行（`CONFLICT_OPEN`）；两者都有才算渲染成功，只有后者是「没拉到清单」（第 285 轮那支会显示 FailLine 与「重试」）。
- **证据**: `.verify/<round>l.xml`（冲突卡原文）、`r305-a-conflict-deleted.png`（380,042B）。

## L-537 「我改过 → 对方删了」的冲突选「用手机那份」时必须同时清掉该行 tombstone
- **Seen**: 1×
- **状态**: OPEN（第 305 轮孪生实测确认）
- **症状**: 若只重建行、不清 `sync_tombstone`，下一趟 pull 的 `deletions` 会把刚重建的这一行再删一次 —— 用户看到的是「我选了手机那份，记录还是消失了」。
- **判据**: 解决后回读服务端三件事一起看：行在（`is_checked` / `updated_at` 是新的）、`sync_tombstone` 里该 `row_id` 为 **null**、`sync_conflict.resolved_at` 有值且 `resolution='client'`。本轮实测：`16:41:37` 行回来、tombstone 变 null、`CONFLICT_OPEN=0`、`ITEM_COUNT` 仍是 178（没多出一行）。
- **根因**: 删除由触发器记账（`db.js` 写 `sync_tombstone`），而「用客户端版本覆盖」是 `_applyUpsert` 重建行；两条路径各管一半，服务端在 resolve 里补了清 tombstone 这一步，客户端无从判断 —— 所以这条要靠回读服务端验，别只看界面。
- **对策**: 别在前端「先删 tombstone 再重建」自己拼（顺序错就有窗口期）；沿用服务端 resolve 的事务。客户端侧 `resolveConflict` 只在 `resolution=="server" && resp.deleted` 时才 `deleteLocalRow`，选 client 一律保留本地行（本轮界面 4/89 行仍在，符合预期）。
- **取证姿势**: `r305t-chk.js <db>` 一次打出 ROW / TOMBSTONE / CONFLICT_OPEN / CONFLICT_LAST / RECEIPT_LAST / ITEM_COUNT，六个值对齐才算过。
- **证据**: `.verify/<round>t-chk.js`、`r305-now.db`（解决后）、`r305-now2.db`（复原后）、`r305-b-list-restored.png`（5/89）。
## L-538 断网本身不会让页面重跑：新加的「读失败」行在断网当场是看不到的
- **Seen**: 1×
- **状态**: OPEN（第 306 轮主线踩到）
- **症状**: 记录页新加的「会话数是本机的」那行在飞行模式下不出现，界面跟在线时一模一样（连「宫缩 14s 查看」都还在）。第一反应是「新代码没生效 / 装错包」。
- **根因**: `NetEpoch` 只在 `onAvailable`（**网络恢复**）时 `+1`，断网不掉计数；页面 `LaunchedEffect(dateStr, version, netEpoch, retryTick)` 的 key 没变就不会重跑，而进页面那一刻是**在线的**、已经成功取到过数字，所以 `sessionStale` 一直是 null。这是设计如此（断网不重跑，避免无谓请求），不是缺陷。
- **对策**: 要测「离线进页面」的失败态，必须**切走 tab 再切回来**（组合被销毁 → 重进页面重跑）或冷启；只在原地开飞行模式等它自己变，等不到。
- **判据**: 恢复侧反过来成立 —— 关飞行模式会给一次 `onAvailable`（`PjNet: onAvailable hadNetwork=false` 之后紧接一次 kick），页面自己重跑、行自己消失（本轮 `17:21:00 round done: pushed=0 pulled=0 err=null`）。
- **证据**: `.verify/<round>-b-record-offline.png`（离线那行）、`r306-c-record-recovered.png`（恢复后消失）。

## L-539 `failHintOf` 的 Offline 档原来把 detail 丢掉：页面想补一句「这数字从哪来的」只能另起一行
- **Seen**: 1×
- **状态**: OPEN（第 306 轮改掉）
- **症状**: 记录页那行传了 `detail`（「…是这台手机自己记下来的」）却不显示，界面只剩默认句「连不上 NAS …… 这一天胎动 / 宫缩的会话数没丢，联网后会自动补上」——「补上」用在「本机计数」上读着别扭。
- **根因**: `failHintOf` 里只有 `Rejected` / `Tls` / `else` 三支用 `detail`，`Offline` / `ServerDown` / `Auth` / `Signature` 四支写死了句子，传进去的 detail 被静默丢弃（调用方看不出，只能看到「文案没按我写的来」）。
- **对策**: 改为 `detail?.takeIf { it.isNotBlank() } ?: 默认句`（与 Rejected/Tls 同一口径）。默认句仍是各页的兜底，只有显式给 detail 的页面才变——已接 FailLine 的 12 处页面行为不变。
- **判据**: 给了 detail 的页面，整行文字应**逐字等于** detail；没给 detail 的仍是原句（本轮恢复后记录页那句消失，其余页面无变化）。
- **证据**: `.verify/<round>-b-record-offline.png`（新句）、`r306b.xml`（同一行的 text 节点）。

## L-540 幂等「重放不新增行」不能只看 push 的 200 与 applied 列表，数行要按 checklist 直数 items
- **Seen**: 1×
- **状态**: OPEN（第 306 轮踩到）
- **症状**: 第一版幂等脚本拿到了漂亮的 `applied_rows` / `duplicates`，可 `/checklists/progress` 的 `total` 从头到尾都是 89，delta 恒 0 —— 眼看要写成「重放确实没新增行」，其实只是**没数到那些行**。
- **根因**: `progress` 的 `total` 是按 `pregnancy_id` 的清单汇总，而脚本里用的 `checklist_id`（`9942be3c…`）不属于当前档案，测试行挂在那个清单里，汇总自然不动。push 的 200 只证明「服务端接收了」，证明不了「表里几行」。
- **对策**: 数行一律 `GET /api/v1/checklists?pregnancy_id=…`（返回里每个清单带 `items` 明细），按 `checklist_id` 自己的 `items.length` 与前后的 id 序列比对；顺带还能看出「同一 id 的 `updated_at` 动没动」。
- **判据**: 本轮干净数字（`3e7a8949…产房清单`）：`15 → 16`（create）→ **仍 16**（replay，`updated_at` 还是 `17:17:05`、`duplicates:["r306-op-1b"]`、`applied:[]`）→ 17（create B）→ 16（API 删）→ **仍 16**（replay 得 `reason:"applied-then-deleted"`、`server_deleted_at`、`server_updated_at:null`）→ 收尾 15。
- **取证姿势**: `.verify/<round>t-idem2.js` 一次跑完并打印 SUMMARY；测试行用完立刻用 `DELETE /checklists/items/:id` 删掉（走正常 tombstone 路径），别把「R306 幂等 A/B」留在客户端能看见的清单里。
- **证据**: `.verify/<round>t-idem2.js`、`r306t-idem.js`、`r306t-resolve.js`（收尾把两条测试冲突 `resolution=server` 关掉，`OPEN_AFTER 0`）。
## L-541 mock 绑 `::` 会在真服务端占着 `0.0.0.0` 时「监听成功但收不到包」：模拟器只走 IPv4
- **Seen**: 1×
- **状态**: OPEN（第 307 轮踩到）
- **症状**: `r307t-mock` 日志打印了 `listening 7801`、`Get-NetTCPConnection` 也把 7801 的 owner 报成 mock 的 PID，可点「立即同步」后 mock **一条 hit 都没有**，App 那边反而 `round done: pushed=0 pulled=0 err=null`（同步成功）。连续两次白点，第一次差点判成「按钮没点中」。
- **根因**: 真服务端（隔离实例，R305 起那个 PID）绑的是 `0.0.0.0:7801`，mock 用 `srv.listen(7801, '::')` 绑 IPv6 并**成功**了（Windows 允许 `::` 与 `0.0.0.0` 各占一份），但模拟器 `10.0.2.2:7801` 走的是宿主 **IPv4** → 请求全落到真服务端。`Get-NetTCPConnection` 会同时列出 `::`(mock) 与 `0.0.0.0`(真)，只看第一条就误判 owner。
- **对策**: mock 明确写 `srv.listen(7801, '0.0.0.0')`；起 mock 前先看 `Get-NetTCPConnection -LocalPort 7801 -State Listen | Select LocalAddress,OwingingProcess*` 的**完整两行**，有 `0.0.0.0` 先停掉真服务端再起 mock；起完用宿主 `Invoke-WebRequest http://127.0.0.1:7801/...` 探一次（期望 mock 自己的状态码/Date），比看日志更可信。
- **判据**: 探针能拿到 mock 的特征（本轮 401 + `Date` 比真实时间快 7 分钟），且 App 侧 `PjApi` 日志里出现 mock 的 message 文本（`请求时间偏差过大（r307 mock…）`）。
- **证据**: `.verify/<round>t-mock.js`（第一版 `::` 于 01:36–01:40 空转）、`r307t-mock-sig2.log`（改 0.0.0.0 后 hit#2–#5 带 `since=` 参数）。

## L-542 诊断类读数用 `remember(某个计数器)` 当 key，同步结束不会刷新：最该看的那一刻给的是旧值
- **Seen**: 1×
- **状态**: OPEN（第 307 轮改掉）
- **症状**: 设置页「手机时钟偏差 +0.3 秒（签名已按 NAS 时刻算），上次对时 01:35 · 网络失败 263 次」在签名被拒、`PjClock` 已把偏差改成 `+419.7 秒` 之后**一字不变**；同一屏上方那句错误提示已经变成「手机时间与 NAS 差得太多…」，两行自相矛盾。
- **根因**: `ui\MeScreen.kt` 那四个读数用 `remember(diagTick)`，而 `diagTick` 只由「清零诊断计数」按钮递增；同步失败/成功都不改它，Compose 自然不会重算 —— 页面开着不动，读数就冻在打开那一刻。
- **对策**: key 里加「本轮结局」`status.lastError`（一趟开始清空、结束写入）与「成功时刻」`status.lastSyncAt`（每趟成功都变），仍走 `remember`，不会每次重组都查 meta。**只加 `lastError` 不够**：成功那一趟 `lastError` 是 `null → null`，key 不变，读数照样不刷新。
- **判据**: 页面不离开、不点清零，只点「立即同步」，`偏差` / `上次对时` / `签名被拒 N 次` 三个数里有任意一个变化（本轮 `+419 秒 / 01:40 / 8 次` → `+90 秒 / 01:42 / 10 次`）。
- **证据**: `.verify/<round>d.xml`（改前旧值 `+0.3 秒`）、`r307g.xml`（改后页内新值 `+90 秒 / 01:42 / 10 次`）、`r307-e-settings-inplace-refresh.png`。
## L-543 `PendingBar` 是全局 `pending` 计数、不带 per-table 过滤：挂到新页面时标签会「串味儿」
- **Seen**: 1×
- **状态**: OPEN（第 308 轮接入日记页时确认）
- **症状**: 第 304 轮给宫缩 / 胎动两页挂的 `PendingBar(app, "这批宫缩")` 用的是 `app.sync.status.pending` —— 这个数是**整条 outbox 的行数**，与页面无关。第 308 轮把它挂到日记页（`PendingBar(app, "日记")`）时立刻能看出问题：如果队列里那一条是清单勾选而不是日记，页面会写着「**日记** 还有 1 条只在这台手机上」。
- **根因**: `ui\Components.kt` 的 `PendingBar` 只读 `SyncStatus.pending`（`sync\SyncEngine` 里对 outbox 全表的计数），没有 table 维度；当初为宫缩 / 胎动设计时那两页几乎只会产生自己那类 op，所以「串」不起来，是**场景庇护**而不是设计正确。
- **对策（本轮只做提示，不做改造）**: 接入时先保证被取证的那条 op 确实属于本页（本轮是把日记正文改了才有「日记 还有 1 条」，不是拿清单 op 冒充）；真要 per-table，得给 `SyncStatus` 加 `pendingByTable`（按 `outbox.table` 分组），`PendingBar` 再加个可选 `table` 参数 —— 那是 §3/§5 的活，别在页面轮里顺手改。
- **判据**: 页面上的「N 条」必须能在设置页待上传格 / `outbox` 行里对上**同一条 op 的表名**；对不上就是串味儿。
- **证据**: `.verify/<round>d.xml`（挂上后第一条 op 是 `diary_entry`）、`r308f.xml`（设置页「待发 op 密文 1 / 明文 0」同一时刻）。

## L-544 验「密文不上行」别去 dump sqlite：造一个只回 500、把请求体落盘的 mock，一条 op 两处取证
- **Seen**: 1×
- **状态**: OPEN（第 308 轮首次跑通）
- **症状**: 「落盘是密文、上行是明文」这条硬要求长期只有代码判据（`pushAll` 里 `LocalCrypto.open` 后才组 body），因为 release 包无 root / `run-as` 不可用，dump 不出私有库里的 `outbox` 密文，于是四项加密验证一直挂着 Not run。
- **根因**: 取证思路卡在「必须看到磁盘上的字节」。其实**上行那一半**根本不需要 root —— 只要有个能收包的服务端。
- **对策**: 写一个 `mock`：所有请求一律 `500`，但把 `method / url / 完整 body` 追加到日志文件（`.verify/<round>t-mock.js`）。500 的好处是**队列不会被清**：op 留在 outbox，可以反复取证，还能顺带看退避与 op_id 稳定性。同时打开设置页看「待发 op 密文 N / 明文 M」—— 这一格是客户端自己数的，正好是「落盘形态」的读数。两处同一时刻取，就是「密文不上行」的完整证据。
- **判据**: 设置页「待发 op 密文 1 / 明文 0」+ mock 请求体里 `"content":"<p>…<\/p>"` 明文可读 + 同一 `op_id` 重放时请求体字节数恒定（本轮 5 次都是 414B）。
- **注意**: mock 必须 `listen(7801,'0.0.0.0')`（L-541），起前先停真服务端；验完记得换回 `.verify/<round>-run.cmd` 并做一次无签名 `pull` 回 401 的真伪校验。
- **证据**: `.verify/<round>t-mock.js`、`r308t-mock.log`（hit#2–#6）、`r308f.xml`（加密行读数）、`r308-e-diary-bar-gone.png`（真服务端 applied 后条消失）。
## L-545 生产镜像上想 dump 私有库：把 debug 包用**正式密钥重签**再 `install -r`，比卸载重装安全得多
- **Seen**: 1×
- **状态**: OPEN（第 309 轮首次跑通）
- **症状**: 「落盘密文 dump sqlite」这项长期挂着 Not run：正式包不可调试（`run-as: package not debuggable`），模拟器是 production 镜像（无 root / 无 `adb root`），导出 `adb backup` 也不行（`allowBackup=false`）。要装 debug 包则签名不同、必须先卸载 —— 一卸载本地库连配对状态一起没了，得重新走 `pair-code`，等于把主线正在用的设备现场清零。
- **根因**: `run-as` 只看「应用是否 debuggable」，与设备是否 root 无关；而「覆盖安装」只看「证书是否同一把」。两件事可以解耦：**用 debug 变体（debuggable=true）+ 正式密钥签名**。
- **对策**: `:app:assembleDebug` → `apksigner sign --ks .verify/release-keystore/pj-release.jks --ks-key-alias pj-release --out .verify/<round>-debug-resigned.apk <debug apk>` → `apksigner verify --print-certs` 确认 SHA-256 与正式包一致（`b2982011…`）→ `adb install -r`（同证书覆盖，`Success`，私有库原样）→ `run-as` 立刻可用；取证完 `install -r` 装回正式包，数据仍不丢，`run-as` 立刻回 `package not debuggable`。
- **判据**: 换包前后 `run-as ls -l databases/` 里的 `pregnancyjournal.db` 字节数不变（本轮 147,456B）；`verify --print-certs` 的 SHA-256 与 `docs/release-checklist.md` 里正式签名一致。
- **注意**: 只对**同 versionCode** 覆盖；别把重签包当正式包发出去（它带 `debuggable=true`）；打完记得装回 `app\build\outputs\apk\release` 里的正式包，否则下轮主线跑的是调试包。
- **证据**: `.verify/<round>-debug-resigned.apk`、`r309-client.db`（dump 结果）、`r309-f-release-restored.png`（装回正式包后的日记页）。

## L-546 解密失败的行要等页面**真正解那个字段**才会被隔离：不去那一页，设置页的「N 条无法解密」永远是 0
- **Seen**: 1×
- **状态**: OPEN（第 309 轮实测）
- **症状**: 把 `diary_entry.content` 的密文翻掉一个字节写回库、冷启后进设置页 —— 同步卡上**没有任何**「无法解密」提示，`unreadableCount()` 读到 0；直到进了一次日记页，`PjCrypto: 行无法解密，已隔离：diary_entry / dy-…（content）` 才打出来，列表变「还没有日记」，再回设置页才有「1 条本地数据无法解密（日记 1 条）」。
- **根因**: 按 §4「列表只解当前可见字段」，解密是**懒的**（`SyncStore` 在把行映射成 UI 模型时才 `LocalCrypto.open`），隔离动作挂在解密失败那一刻；没人打开那个列表，坏行就一直「没被发现」。
- **对策（口径，不是 bug）**: 设置页那行是「**已知**坏行数」，不是「全库坏行数」；想一次性体检得给设置页一个「扫一遍本地库」的动作（或启动后台扫一遍可见表）。当前拍板口径是前者：只在解到时报、并给「从 NAS 重拉」入口 —— 本轮按这个口径验证通过。
- **判据**: 造坏行后**必须**先打开对应页面（本轮日记页），再回设置页看计数；不打开就报 0 不算缺陷，算口径。
- **证据**: `.verify/<round>-b-unreadable.png`（进日记页前设置页无提示）、`r309-c-diary-unreadable.png`（日记页空态）、`r309-d-settings-unreadable.png`（「1 条本地数据无法解密（日记 1 条）」）。

## L-547 往应用私有库写文件：`run-as … cp /sdcard/Android/data/...` 会被拒；用 `adb exec-in … dd of=`
- **Seen**: 1×
- **状态**: OPEN（第 309 轮踩到）
- **症状**: 先 `adb push` 一份坏库到 `/sdcard/Android/data/com.xiaoke799.pregnancyjournal/files/`，再 `run-as … cp` 进 `databases/` → `cp: bad '…': Permission denied`（应用 uid 读不了被 shell 推进去的那个目录项）。改用 `adb shell "run-as … sh -c 'cat > databases/…'"`：因为 PowerShell 把 `-c` 后面的 `cat > …` 当独立参数传给 adb、重定向在传输途中被丢掉，命令返回 0 但文件**根本没变**（mtime 还是旧的）。
- **根因**: `run-as` 的权限是「以应用 uid 跑一个命令」，不改变 `/sdcard` 的 scoped storage 归属；而 adb shell 的远端命令行重建是按空格拼的，带重定向/引号的片段极易被拆坏，且失败不报错。
- **对策**: 用 `Start-Process -FilePath $adb -ArgumentList 'exec-in','run-as','com.xiaoke799.pregnancyjournal','dd','of=databases/pregnancyjournal.db' -RedirectStandardInput <本地文件> -Wait` —— 单个无空格参数、stdin 直连、二进制不被编码层碰。写完**必须**回拉一份比 SHA-256（本轮 `194703B5…` 本地/设备两侧一致才算落地）。
- **判据**: 写后 `run-as ls -l` 的 mtime 变了 **且** 回拉文件 SHA-256 与本地源一致；只有 exit code 0 不算。
- **证据**: `.verify/<round>-dd.err.txt`（dd 的 stderr）、`r309-verify-after-write.db`（回拉校验件）。
## L-548 会话页「进页接回」整块 `runCatching` 吞异常：页面看起来像「没有会话」
- **Seen**: 1×
- **状态**: OPEN（第 310 轮踩到并已修）
- **症状**: `ContractionScreen` / `FetalScreen` 进页那一段（`closeStale` + `contractionOpenSessions` / `fetalOpenSessions` + 明细）是 `runCatching { … }` 且没有 catch 分支 —— 连不上 NAS 时既不打日志也不落状态，页面与「今天还没开始记」**完全同形**，用户以为昨晚那次记录没了。飞行模式冷启实测：宫缩页只有「自动计时 / 开始 / 参考」那段，没有任何「没读到」的痕迹。
- **根因**: 早期为了「接回失败不要弹窗打扰」把整块吞了；但「没有数据」和「没读到数据」在 UI 上必须分开，否则兜底数字就成了谎言（同 L-479 记录页会话数那条的教训）。
- **对策**: 外层改成 `val res = runCatching { … }`，末尾 `resumeStale = res.exceptionOrNull()?.let { it.failKind() }` / `resumeDetail = …?.message`；`PendingBar` 下面加一行 `FailLine(kind = resumeStale, subject = …, detail = resumeDetail, onRetry = { resumeTick += 1 })`。**重试要真的重跑，就得把 `LaunchedEffect(Unit)` 换成 `LaunchedEffect(resumeTick)`** —— 只加按钮不换 key，点了什么都不会发生。
- **判据**: 飞行模式下进页出现分档句 + 「重试」；关飞行 15 秒后点「重试」，该行消失且页面回到正常计数态。
- **证据**: `.verify/<round>-a-cx-resume-fail.png`（167,684B）、`r310-b-fm-resume-fail.png`（166,303B）、`r310-c-fm-resume-recovered.png`（129,628B）。

## L-549 造「真冲突」别改服务端库文件：用设备令牌以旧 base 改同一行
- **Seen**: 1×
- **状态**: OPEN（第 310 轮用通）
- **症状**: 想验冲突页，过去要么去改 `.verify\nas-data\pregnancyjournal.db`（要停 7801 owner、改文件、删 `.instance.lock`、重启，一步错就把真服务端弄挂），要么卸载重装造脏库。
- **根因**: 冲突的唯一触发条件是「客户端手里的 `base_updated_at` 与服务端当前 `updated_at` 不等」，而这**不需要**改库文件 —— 让「另一台设备」正常写一次就行，服务端自己会顶新 `updated_at`。
- **对策**: `.verify/<round>t-bump.js`：内置 `pj_r287verify` 设备令牌与 HMAC（签名串 `${ts}\n${nonce}\nMETHOD\npath\nsha256(body)`），`get` 读基线 → 手机先**离线**改同一行（手里的 base 还是旧的）→ `bump <id> <值> <旧 base> <checklist_id> <name>` 走 `POST /api/v1/sync/push`（`checklist_item` 是明文表，不需要解密密文）→ 手机联网 push 即得 `conflicts:1`。
- **判据**: 设置页「上次回执」那行出现「冲突 1」；解决后 `GET /api/v1/sync/conflicts` 回 `{"data":[]}` 且该行 `updated_at` 等于解决时刻（本轮 `2026-12-24 19:26:05`），**不用** dump 私有库。
- **坑**: 冲突卡在设置页**最底部**（在「无推送渠道」之后），同步卡里的「冲突 1 条」只是计数块；要 4–5 次 `swipe 672 2400 672 900` 才滚得到，别在同步卡下面找。
- **证据**: `.verify/<round>-d-conflict-card.png`（401,873B）、`r310-e-conflict-resolve-fail.png`（423,686B）、`r310-f-conflict-resolved.png`（365,849B）。
## L-550 adb 的二进制进出（screencap / exec-out cat / exec-in dd）必须走 Start-Process 重定向
- **Seen**: 1×
- **状态**: OPEN（第 311 轮踩到并已修）
- **症状**: ① `& $adb exec-out screencap -p | Set-Content -AsByteStream $png` 逐行报 `Cannot proceed with byte encoding. When using byte encoding the content must be of type byte.`，最后落出一个 0 字节文件；② 改用 `cmd /c "`"$adb`" exec-out ... > `"$path`""` 时整条脚本直接解析失败（`The string is missing the terminator`），因为反引号转义的嵌套引号被外层脚本解析器先吃掉。
- **根因**: PowerShell 的管道对原生命令 stdout 做文本解码（按 `$OutputEncoding`），二进制必然被改写；`Set-Content -AsByteStream` 收的是字符串不是 byte[]。而 `cmd /c` 里再套一层 PowerShell 引号转义，等于让两个解析器抢同一串引号。
- **对策**: 统一用 `Start-Process` + 文件重定向，字节完全不经 PS 管道：
  `Start-Process -FilePath $adb -ArgumentList @('exec-out','run-as',$pkg,'cat','databases/pregnancyjournal.db') -RedirectStandardOutput $dest -NoNewWindow -Wait`
  写库同法：`-ArgumentList @('exec-in','run-as',$pkg,'dd','of=databases/pregnancyjournal.db') -RedirectStandardInput $src -RedirectStandardError $err -NoNewWindow -Wait`；截图 `-ArgumentList @('exec-out','screencap','-p')`。
  写完/读完都 `Get-FileHash -Algorithm SHA256` 比一次（本轮造好的库 `A5AB172D…`、备份 `5E6BAAA7…` 三次都对上）。
- **判据**: 回拉文件大小与源一致（本轮 151,552B）+ SHA-256 前 16 位一致；截图不再是 0 字节。
- **证据**: `.verify/<round>-dd.err.txt`（本轮 `dd` 的 stderr 是 0 字节，说明这次没报错；别把它当「字节数已核对」的证据）、`r311-a-diary-migrated.png`（139,242B，不再是 0 字节）、`r311-verify-pushed.db` 回拉 SHA-256 `A5AB172D…` 与 `r311-crafted.db` 一致。
- **坑**: `adb shell cat /sdcard/x.xml` 偶发读不到（L-536 同族），`adb pull` 才稳；但 private 目录不能 `adb pull`，只能 `exec-out run-as cat` + 重定向。

## L-551 造「加密迁移」现场不用造整库明文：删标记 + 写回 1–2 行就够
- **Seen**: 1×
- **状态**: OPEN（第 311 轮用通）
- **症状**: 「迁移不丢行」这一项挂了 5 轮没跑，原因是以为得先有「一个整库都是明文的老库」，而旧库早就被封成 `enc1:`、钥匙在 Keystore 里取不出来，看起来无解。
- **根因**: 触发迁移的不是「库里有明文」而是「标记不在」：`AppContainer` 只在 `meta("enc_row_v2"/"enc_row_v3"/"enc_row_v4") == null` 时才调 `sealLegacyRows()`；而这个函数**幂等**（`LocalCrypto.isSealed` 的字段直接跳过），所以库里大部分行是密文也照样能跑。
- **对策**: `r311t-craft.js`：① 删 `enc_row_v2` / `enc_row_v3` / `enc_row_v4` / `enc_kv_backfill_v1`；② 把想验的 1–2 行敏感字段（本文挑 `diary_entry.content` 文本 + `daily_record.weight` 数字，正好覆盖两条还原路径）写回明文并把 `key_version` 归 0；③ `dd` 写回私有库；④ 冷启后看 `PjCrypto: sync_row 敏感字段改写为密文 N 行`（N 应正好等于你造的行数）。
- **判据**: 行数不变、`outbox` / `conflict` 不变、`server_updated_at` 不动、两行 `key_version` 0→1、整库明文探针未命中、界面读得出原值、设置页无「迁移标记还没落」红字。
- **证据**: `.verify/<round>-before.bak.db`（`107/0/0/70`，探针未命中）、`r311-crafted.db`（`107/0/0/66`，两行 kv=0）、`r311-after.db`（`107/0/0/70`，两行 kv=1、探针未命中）、`r311-a-diary-migrated.png`（139,242B）、`r311-b-settings-enc.png`（382,171B）。
- **坑**: 改库前必须 `am force-stop` + 开飞行模式（否则启动先 pull，`local_seq` 未变的行会被服务端版本覆盖掉，明文现场自动消失）；改完记得 `rm -f …db-journal` / `…-db-wal`。

## L-552 迁移不 dirty 行：迁移后「待上传 0 条」是正确结果，不是漏推
- **Seen**: 1×
- **状态**: OPEN（第 311 轮观察）
- **症状**: 直观上「库里的行被改了」就该进 outbox 等推送，迁移后看到「待上传 0 条」容易怀疑漏了 op。
- **根因**: `sealLegacyRows()` 只 `db.update` `payload` 与 `key_version`，**不碰 `local_seq` / `dirty`**；这是设计意图 —— 加密只是落盘形态变了，内容与版本没变，没有东西要交给 NAS（`server_updated_at` 也一格没动）。
- **对策**: 把它当判据用：迁移后 `local_seq` 必须仍为原值、`dirty` 必须仍 0、`outbox` 必须仍 0。反过来，**如果哪天迁移后出现 `pending > 0` 或 `dirty=1`，那是真 bug**（说明迁移路径错误地 `bump()` 了）。
- **判据**: `r311t-check.js` 的 `local_seq=0 dirty=0` 三行读数；设置页计数块「待上传 0 条」。
- **证据**: `.verify/<round>-after.db`、`r311-b-settings-enc.png`（382,171B）。
## L-553 `failHintOf` 的断网句「联网后会自动补上」对「直写动作」是谎话
- **Seen**: 1×
- **状态**: OPEN（第 312 轮用通）
- **症状**: 相册单条 / 批量删除在飞行模式下失败，原来那句是 `删除失败：<原始异常>`（用户看不懂），第 280 轮收编 `failHintOf` 之后又变成 **「连不上 NAS（手机没网，或设备不在线）—— 相册没丢，联网后会自动补上」** —— 对一条**根本不进队列**的动作，这是谎话：用户等了一晚上，照片一条都没少。
- **根因**: `failHintOf` 是按「读」和「走 outbox 的写」写的（队列兜底），没区分「直写动作」。当前直写动作至少四处：相册上传 / 相册删除（`DELETE /photos/:id`）、冲突解决（`resolveConflict`）、配对（`/devices/pair`）。它们失败就是**没做成**，没有任何补推机制。
- **对策**: 直写动作另写一份文案函数（本轮 `ui\AlbumScreen.kt` 的 `deleteFailText(kind, count, detail)`）：沿用同一套 `FailKind`，但 `Offline` / `ServerDown` 两档改成「XX 没删掉，文件还在，联网后再点一次」；`Auth` / `Tls` 仍用 `failHintOf`（这两句跟读/写无关）；`Rejected` 摆服务端原话。批量失败按 `failKind().distinct().singleOrNull()` 做同因合并。
- **判据**: 断网失败后，**数据没有被当成成功**（`forgetPhoto` 只在 `.onSuccess` 里调 → 计数不变 4→4），且文案里不出现「会自动补上」、出现「没删掉」「再点一次」。
- **证据**: `.verify/<round>-c-delete-fail-offline.png`（238,842B，toast「没连上 NAS（没网或设备不在线）—— 这张照片没删掉，文件还在，联网后再点…」）、`r312-a-album-offline.png`（209,358B，`共 4 张照片`）。
- **坑**: 文案别照抄 `deleteFailText` 的旧版 —— 第一版写成「这张照片 **空格** 没删掉，文件还在 NAS 上，联网后再点一次删除」，toast 两行放不下被截成「…文件还在 N…」（`r312-c` 的旧帧）。LONG toast 的实用宽度约两行 30 字，超过就砍尾。

## L-554 「先对时再补推」的判据是日志先后，不是「有没有对时」
- **Seen**: 1×
- **状态**: OPEN（第 312 轮用通）
- **症状**: `calibrateBeforePushIfStale()`（第 296 轮）一直只有代码判据：看不出它到底是「push 之前」还是「push 之后兜底」，因为一次成功同步里 pull 也会 `calibrateFromState` —— 日志里出现任何一条对时行都不足以证明顺序。
- **根因**: 三个对时入口共用同一行日志模板（`PjClock`），只有 `calibrateBeforePushIfStale()` 那条自己写明「推前对时（距上次对时 N 分钟）…继续补推」。
- **对策**: 造「距上次对时 > 5 分钟 + outbox 非空」的现场：飞行模式 ≥ 5 分钟（本轮 5 分 58 秒，`04:18:10`–`04:24:01`），期间**离线勾一条清单**（`outbox 1`），再关飞行；`adb logcat -c` 在关飞行**之前**清一次，之后 `logcat -d -s PjClock:* PjSync:* PjNet:*` 取时间戳。
- **判据**: `PjClock : 推前对时（距上次对时 5 分钟）…`（`20:24:09.118`）在 `PjSync : round done: pushed=1 …`（`20:24:09.383`）**之前**，间隔 265 ms；且 `err=null`、`pushed=1` —— 对时没白打，也没把 push 挤掉。
- **证据**: `.verify/<round>-logcat-clock.txt`、`r312-d-checklist-synced.png`（399,536B，`全部 4/89 · 4%`）、服务端回读 `1d4133c7… checked=0 upd=2026-12-24 20:24:09`。
- **坑**: 本轮顺带发现**模拟器墙钟比 NAS 快约 8 小时**（`偏移 28800180→28799912ms`，≈ 28,800 s）。这不影响签名，因为 `X-PJ-Ts` 用的是 `系统时间 ± ServerClock.skewMs`；但看「距上次对时」这类日志时别按「手机时间」算，要把这 8 小时算进去 —— 否则会以为「刚对过时怎么还说 5 分钟」。也别把这当成新 bug 去改 `ServerClock`。

## L-555 Toast 取证：`uiautomator dump` 抓不到，截图要卡在 tap 之后 ~1 s
- **Seen**: 1×
- **状态**: OPEN（第 312 轮观察）
- **症状**: 想用 dump 断言 toast 文案 → dump 里一个字都没有（accessibility 树里没有 toast 窗口）；改成截图后又有两次截到「确认框还没消失」的空帧。
- **根因**: toast 是独立窗口，`uiautomator dump` 只截当前活动窗口（同 L-536 的「只截视口」是同一类盲区）；而 `adb shell input tap` 到 UI 反应有 100–300 ms 延迟，`Start-Process screencap` 本身还要 ~0.6 s，抢在它前面截就是旧帧。
- **对策**: `input tap` 之后 `Start-Sleep -Milliseconds 900–1200` 再 `Start-Process -FilePath $adb -ArgumentList @('exec-out','screencap','-p') -RedirectStandardOutput …`；LONG toast 有 3.5 s 窗口，1 s 后截最稳。截图后**Read 图**人工核字，不要拿 dump 当证据。
- **判据**: 截图底部出现气泡，文案与代码里的字面串逐字对得上（本轮 `没连上 NAS（没网或设备不在线）—— 这张照片没删掉，文件还在，联网后再点…`）。
- **证据**: `.verify/<round>-c-delete-fail-offline.png`（238,842B；同一路径上更早两帧 264,888B / 237,679B 分别是「确认框还在」与「误开预览」的废帧，别引错）。
## L-556 「某接口失败分档」取证必须回答「哪一发请求失败了」，否则分档归属不成立
- **Seen**: 1×
- **状态**: OPEN（第 313 轮孪生观察）
- **症状**: 第 310 轮把冲突「解决失败」的 `Offline` 档真跑了，但只有「点按钮 → 出这句话」；如果 `resolveConflict` 内部先 `push` 再 `resolve`，那么败因可能来自 push 那一步，文案就挂错了档。
- **根因**: 一次 UI 动作可能打多个请求，只截 UI 结果无法证明是哪一发失败；`adb logcat` 也不打印完整 URL（`PjSync` 只打聚合结论）。
- **对策**: mock **只脚本化目标接口**（`/\/sync\/conflicts\/[^/]+\/resolve/`），其它路径一律 503，并**逐请求** `console.log(method, url, len, SCRIPTED|other)`。
- **判据**: 日志里唯一一条 `SCRIPTED` 就是目标接口（本轮 `POST /api/v1/sync/conflicts/57e27c6a…/resolve len=23 SCRIPTED`），且里面**没有** `POST /api/v1/sync/push` —— 文案归属才成立。
- **证据**: `.verify/<round>t-mock.js`、`r313t-mock-500.log`、`r313t-mock-400.log`、`r313-c-resolve-fail-serverdown.png`（427,112B）。
- **坑**: 真服务端要先 `Stop-Process <owner>` 腾出 7801（`Get-NetTCPConnection -LocalPort 7801 -State Listen` 确认 free），mock 只 `listen('::')`；收工必须用 `r291-run.cmd` 重新拉起，并用**无签名 `GET /api/v1/sync/pull` 回 401** 验真（401 = 真服务端回来了，而不是 mock 还在）。

## L-557 4xx 档文案 = 服务端信封 `message` 原话，所以服务端 4xx 的 message 必须写人话
- **Seen**: 1×
- **状态**: OPEN（第 313 轮孪生观察）
- **症状**: mock 返 400 + `{"code":1,"message":"r313 mock: 这条冲突已经处理过或不存在"}` → 卡片显示「没处理成功：**r313 mock: 这条冲突已经处理过或不存在**」；如果服务端 4xx 只回 `{"code":1}` 或 `"Internal Server Error"`，用户就拿不到原因。
- **根因**: `MeScreen.conflictErrText` 的 `Rejected` 档走 `usableErrMessage(e)`，规则是「≤80 字、单行、不含 `Exception` / `java.` / `kotlin.`」才采用，否则退回兜底句「服务端拒绝了这次处理（再点也不会变，可到网页端看一眼）」。
- **对策**: 服务端所有 4xx 信封都写一句给人看的 `message`（本轮形状：`这条冲突已经处理过或不存在`）；客户端侧不要再加分支，改 `message` 就够。
- **判据**: 界面出现「没处理成功：<服务端 message 原话>」且**不是**兜底句；同一轮 500 档仍说「NAS 那边暂时不可用…」（两档互不串）。
- **证据**: `.verify/<round>-d-resolve-fail-rejected.png`（413,661B）、`r313t-mock-400.log`。
- **附带**: mock 顶替真服务端期间，后台 pull 会被 503 顶回，日志记 `err=NAS 服务暂时不可用（HTTP 503）` 并按 5 s / 15 s 退避；真服务端回来后自动 `err=null`，**不需要清库、不需要手动补推**（`outbox` 一直是 0）。
## L-558 队列类动作（本地删行 + 排 outbox）的成功语要说「稍后同步」，且必须先有失败分支
- **Seen**: 1×
- **状态**: OPEN（第 314 轮主线改代码 + 真跑）
- **症状**: 断网时删日记，toast 写「日记已删除」、列表里也真没了，但 NAS 上那篇还在、outbox 里躺着一条 delete op；本机写失败时 `deleteDiary` 抛异常直接把界面崩掉，而 Toast 已经把「已删除」说出去。
- **根因**: `Repository.deleteDiary` 只删 `sync_row` 行 + `enqueueDelete(...)`，**不直写 NAS**（队列类动作）；`DiaryScreen` 的确认按钮原来裸调它，既没有 `runCatching` 也没有「这条还在队列里」的交代。
- **对策**: 确认按钮改成 `runCatching { app.repo.deleteDiary(row.id) }` —— 失败**保留行** + toast「没删掉：手机本地存储写入失败，这篇日记还在」；成功 toast「已在手机上删除，稍后自动同步到 NAS」。`PendingDiaryImages.discard` 挪到成功之后，避免写失败却先丢掉待传插图的字节。
- **判据**: 飞行模式 `airplane_mode_on=1` 下点「删除」→ toast 出现「已在手机上删除，稍后自动同步到 NAS」、行当场消失、`PendingBar`「日记 还有 1 条只在这台手机上」；回网后 `round done: pushed=1 err=null`、服务端 `diary_entry` 行数回基线。
- **证据**: `.verify/<round>-d-del-confirm.png`、`r314-e-del-offline-toast.png`、`r314-f-diary-after-sync.png`；`r314t-count.js` 服务端 `[[31]] → [[30]]`。
- **附带**: 与 L-553（直写动作不能说「联网后会自动补上」）是同一条口径的两半：**先判动作是不是队列类**，再决定文案能不能说「稍后同步」。

## L-559 服务端幂等重放的回执形态是「applied 空 + duplicates 有 + applied_rows 重放首次」，客户端不能拿 applied 空当失败
- **Seen**: 1×
- **状态**: OPEN（第 314 轮主线实测；客户端判据已正确）
- **症状**: 同一 `op_id` 第二次 push，服务端回 `200` 但 `applied:[]`；只看 `applied` 的实现会把这条 op 当成「没成功」，永远留在 outbox，于是每轮重发、队列永不清零。
- **根因**: 幂等命中时服务端把**首次结果**重放回来：`applied` 空、`duplicates:[op_id]`、`applied_rows` 里仍是首次的 `updated_at`（`services/sync.js` 按 `op_id` 查 `sync_receipt`）。
- **对策**: 客户端判据取 `applied ∪ duplicates`（`SyncEngine.applyPushReceipt` L831-837 已经是这样，并把 `duplicates` 记成设置页「重放 M 条」）；mock 写回执时也必须带 `duplicates`。
- **判据**: 两发逐字节同一 op → 第二发 `applied:[]` / `duplicates:[op]` / `applied_rows[0].updated_at` 与第一发**完全相同**；服务端表行数不变、无新行、`updated_at` 未被改写。
- **证据**: `.verify/<round>t-replay.js` 输出（`PUSH-1 applied 2026-12-24 21:19:57` / `PUSH-2 duplicates + 同 updated_at`）；`r314t-check.js` → `checklist_item [[178]]`、`id like 'r314%' [[0]]`、未解决冲突 `[[0]]`。
## L-560 `FailLine` 的 `detail` 一给就覆盖默认 hint：给断网写的「联网后会自动…」在 4xx 档就是谎话
- **Seen**: 1×
- **状态**: OPEN（第 315 轮孪生：detail 改成按档给 + 5xx / 4xx 两档真跑）
- **症状**: 记录页「这一天胎动 / 宫缩的会话数」读失败那条 `FailLine`，4xx（`Rejected`）时页面显示「下面列表里的会话数是这台手机自己记下来的（数字没丢）；联网后会自动取 NAS 上的最新数字。」—— 服务端已经 400 拒了这一发，联网不会自己好；反过来 5xx 时这句 detail 又被 `ServerDown` 分支忽略，等于两种档位共用一句只为断网写的话。
- **根因**: `net\Errors.kt` 的 `failHintOf(kind, subject, detail)` 在 `Offline` / `Rejected` / `Tls` 三档是「**detail 非空就用 detail**」；调用方（第 306 轮 `RecordsScreen`）把 detail 当成「补充说明」传了一句断网专用文案，实际它的语义是**覆盖默认句**。
- **对策**: 调用方按档给 detail —— `Offline` 保留原文（「联网后会自动取 NAS 上的最新数字」）；`ServerDown` 传 `null` 用默认句；其余档（含 4xx）只给「数字是本机记下来的、这次没从 NAS 取到」这类**不含自动恢复承诺**的句子（`ui\RecordsScreen.kt` 的 `staleDetail`）。
- **判据**: mock 只脚本化 `GET /api/v1/daily-records/session-detail` → 400 档该行变「下面列表里的会话数是这台手机自己记下来的（数字没丢）；这次没能从 NAS 取到最新数字。」；500 档该行是「NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试」；两档都保留「重试」，恢复真服务端冷启后该行消失。
- **证据**: `.verify/<round>-d-records-rejected-fixed.png`(268,982B)、`r315-e-records-serverdown-fixed.png`(254,690B)、`r315c.xml`（改前旧文案）、`r315-mock400.log` / `r315-mock500b.log`（唯一 `.../session-detail SCRIPTED`）、`r315-f-records-online.png`（在线复原）。
- **附带**: 遗留 —— 4xx 档页面上拿不到服务端信封 `message` 原话（页面只留了 `FailKind`），与 L-557「4xx 档摆服务端原话」之间还差一段 message 通道；要做就把异常 message 带到页面或给 `FailLine` 加 message 参数。
## L-561 相册上传的真实路径是 `POST /api/v1/uploads`（multipart），按页面名猜成 `/photos` 会让 mock 只记 `other`（503），把「可重试」误当成「4xx 拒收」
- **Seen**: 1×
- **状态**: OPEN（第 316 轮主线：相册上传 4xx 分档真跑）
- **症状**: 按「相册 = /photos」的直觉写 mock，只脚本化 `POST /api/v1/photos` 返 400；真跑时日志只有 `POST /api/v1/uploads other`（落到兜底 503），页面走的是「5xx 可重试」那条分支——弹窗直接关掉、文件进了待传队列、提示「已先存在手机上，联网后自动补传」，想验的 4xx 原话一条都没出现，还多出一条待传文件要清。
- **根因**: 上传走的是独立的 `routes/uploads.js`（`ApiClient.uploadPhotoStreaming` 打 `POST /api/v1/uploads`）；`/photos` 只是相册列表与删除。mock 的路径匹配写错，请求就全落到兜底分支，而 503 在 `isRetryableTransport()` 眼里是「等会儿还能成」。
- **对策**: 单接口失败分档前先读 `net\ApiClient.kt` 里那个方法的真实 URL，再写 mock 的匹配（本轮把 `/^\/api\/v1\/photos/` 改成 `/^\/api\/v1\/uploads(\?|$)/`）；每次跑完把进队的那条用相册卡「丢弃」清掉，别让它联网后真的传上 NAS。
- **判据**: mock 日志出现 `POST /api/v1/uploads SCRIPTED`，且相册弹窗出现 4xx 的服务端原话；相册里没有新增「待上传」卡。
- **证据**: `.verify/<round>-photo400.log`（第一发 `POST /api/v1/uploads other`）、`r316-photo400b.log`（`22:23:59 POST /api/v1/uploads SCRIPTED`）、`r316-e-upload-rejected.png`。
- **附带**: 与 L-556 同源：**先回答「哪一发失败」，再谈文案**；路径猜错时日志里那个 `other` 就是最早的自证。

## L-562 相册上传失败分「入队」与「没入队」两种结局，只有入队那条才能说「联网后自动补传」
- **Seen**: 1×
- **状态**: OPEN（第 316 轮主线：`uploadFailText` + mock 400 真跑）
- **症状**: 逐张失败原来直接拼 `e.message`（`java.io.IOException: …` 这种异常原文）。用户既分不清是网络问题还是服务端不收，也看不出「这份文件到底排进待传队列没有」；4xx 拒收时字节根本没落盘、队列里也没有，关掉弹窗就再也找不到这个文件。
- **根因**: `UploadDialog` 的 catch 分两条结局 —— `isRetryableTransport()` 且拿到 `UploadSource` 时 `PendingPhotos.enqueueSource`（入队）；否则 `stored == null` 直接进失败列表，只用 `e.message` 拼一句。原始 message 是异常 toString 级别，且完全不区分这两种结局。
- **对策**: 新增 `uploadFailText(e, name)`（`ui\AlbumScreen.kt`）：`Offline` / `ServerDown` 两支明说「这份文件没排进待传队列，联网 / 等 NAS 恢复后再点一次上传」；`Auth` / `Tls` 沿用 `failHintOf`；其余（4xx / 未知）摆服务端 `message`，总句仍是「这些文件没有被存到手机上（服务端明确拒收）」。
- **判据**: mock 400 → 弹窗逐张行原话带文件名 + 服务端 message；相册没有新增「待上传」卡、`PendingPhotos` 为空。
- **证据**: `.verify/<round>-e-upload-rejected.png`(906,521B)、`r316v2.xml`（该行文本 bounds `[311,2319][1033,2499]`）、`r316-photo400b.log`。
- **附带**: 与 L-558 / L-560 是同一条口径的第三段：**先说清这条动作是队列类还是直写类**，再决定文案能不能承诺「稍后自动」。照片上传的特殊之处是同一动作两种结局都可能出现，所以文案必须按结局分，而不是按 `FailKind` 一刀切。
## L-563 造「服务端已应用、回执没到」的现场：吞回执的代理必须只吞那一发、其余原样转发，第二实例要换两个端口但共用 STORAGE_DIR
- **Seen**: 1×
- **状态**: OPEN（第 317 轮孪生：`r317t-proxy.js` + `r317-run2.cmd`，清单勾选真跑）
- **症状**: 「push 结果未知（超时/断连）」这一格长期只有服务端侧证据（`r314t-replay.js` 直连重放）与代码判据，客户端从没在同一现场里被验证过「op 保留 → 退避 → 同 op_id 重放 → 命中 duplicates → 清队列」。想造这个窗口，要么让手机断网（那是 Offline，不是「结果未知」），要么让服务端收下却不回包 —— 但手机配对地址固定在 `10.0.2.2:7801`，改地址就得重配对。
- **根因**: 7801 是**同一个 node 进程**里的设备通道（`device-channel`），38471 是 `tcp_shim` 把 Unix socket 映射出的 TCP；两者同生共死，没法「在同一进程里只让 push 不回包」。只能把真服务端搬到另一个端口，在 7801 架一层透明代理。
- **对策**: ① `r317-run2.cmd` 复制 `r291-run.cmd`，只改 `PJ_DEVICE_PORT=7802` / `PJ_TCP_PORT=38472`，**`STORAGE_DIR` 保持不变**（同一份 NAS 库，且任一时刻只有一个实例在用）；② 起新实例前**必须停掉旧实例并删 `.instance.lock`**（否则新实例会拒起或被判为陈旧锁）；③ 代理用 `http.request` 逐请求转发，headers 只删 `host`/`connection`（**path 与 body 原样**，`X-PJ-Sign` 的签名串才仍然有效），只对第 1 发 `POST /api/v1/sync/push` 拿住上游 200 不回写 socket；④ 先做一次无签名 `GET /api/v1/sync/pull` 经代理应回 **401**，证明「转发是通的、鉴权没被绕过」再开始造现场。
- **判据**: 「结果未知」成立的证据必须**两条同时出现** —— 代理日志 `SWALLOW push#1` 且 `upstream 200 applied:[…]`（服务端已落库），以及客户端 `SocketTimeoutException` + `pushed=0 err=连接超时`（回执没到）。只看其中一条都不算。收工看 `duplicates:[同一 op_id]` + `applied_rows.updated_at` 未改写 + 库内该行 1 行 / 总数不变。
- **证据**: `.verify/<round>-proxy.log`（`SWALLOW push#1 … upstream 200 applied:[f9eedebb…]` → `RELAY push#2 … duplicates`）、`r317-after.db` / `r317-final.db`（该行 1 行、178 行、`sync_receipt` 1 条、冲突 0）、`r317-a-settings.png`、`r317-b-checklist.png`；设备 logcat `22:39:13.970` / `22:39:20` 两行。
- **附带**: 同一个现场顺手把「弱网读超时」那格落证了（push 读超时 30s，实测 29.4s 后才抛 `SocketTimeoutException`），而设置页「网络失败 297 → 298、签名被拒 10 次不变」就是「签名失败与网络失败分开计数」的界面级证据 —— **一类现场能同时喂两格，孪生轮选题时应优先挑这种**。
## L-564 上传失败的 `FailKind` 分档里，`Offline` / `ServerDown` 两支在「源可用」时根本到不了 —— 实测结局是入队，不是弹窗
- **Seen**: 1×
- **状态**: OPEN（第 318 轮主线：飞行模式下相册「上传」真跑）
- **症状**: R316 给 `uploadFailText` 写了 `Offline`「这份文件没排进待传队列，联网后再点一次上传」与 `ServerDown`「…没排进待传队列，稍后再点一次上传」两句，验证矩阵里一直记着「相册上传 Offline / ServerDown 两档界面 Not run」。真跑一次才发现：断网点「上传」**不会弹失败框**，相册页顶直接出现「📤 待上传照片/视频 1 个」卡。
- **根因**: `UploadDialog` 的 catch 先判 `isRetryableTransport() && source != null` → `PendingPhotos.enqueueSource(...)` 后**直接 return**，`uploadFailText` 根本没被调用。`Offline` / `ServerDown` 都属于可重试传输，只要 Photo Picker 给到了源就一定入队；这两句只在「源建不起来 / 存储读失败」那种非传输路径上才会落地。
- **对策**: 不改代码（两条分支各自都成立），改的是**认知与验证方式**：验证「上传失败」时先问「这一发有没有可能入队」。要验 `uploadFailText` 的传输两档，必须先把源弄失效（例如选完文件后把临时副本删掉 / 走 `stored == null` 的路径），否则永远只能看到「待上传」卡。文案口径按**结局**分（入队 → 「已先存在手机上，联网后自动补传」；没入队 → 「没存到手机上，再点一次」），不要按 `FailKind` 一刀切。
- **判据**: 离线点上传后，界面上出现的是「待上传 N 个」卡 + 条目 + 「丢弃」，而不是「有 N 个没传上去」弹窗；`PendingPhotos` 非空。
- **证据**: `.verify/<round>-a-upload-offline.png`（相册页顶「📤 待上传照片/视频 1 个 / 立即上传」+「断网时先存在手机上，同步一连通就自动补传」+ `照片_12-24_2333.png · 338 KB` + 丢弃）、设备 logcat `23:33:26` 三条 `线路失败 … ConnectException`。
- **附带**: 与 L-562 配对读：L-562 讲的是「两条结局各自的文案」，本条讲的是「哪条结局在真实网络故障下才会发生」。写分档文案时若两支都写、却只有一支可达，验证清单上就该写「哪支可达」而不是笼统的 Not run。

## L-565 冲突解决「同一事务」的断言要一次读四格：conflict 清空 / outbox 清空 / server_updated_at 换成 resolve 时刻 / dirty=0，且 local_seq 不能涨
- **Seen**: 1×
- **状态**: OPEN（第 318 轮主线：造真冲突 → 点「用手机那份」→ 回读客户端库）
- **症状**: 冲突解决早就真跑过好几轮（R305 / R310 / R313），但取证都停在界面层（卡片消失、`GET /sync/conflicts` 回空）。「同一事务里写 `server_updated_at`、清 `dirty`、删 conflict 行」这条**不变量**从没被库层同时验证过 —— 界面消失不代表三处都写对了，也不代表没有顺手把 `local_seq` 也 +1（那会让下一次 pull 误判成「本地又改过」）。
- **根因**: 界面态与库态是两个证据源；release 包 `run-as` 取不到库，而每轮真跑又常常用正式包，于是库层断言被跳过。
- **对策**: ① 临时装回 debug 重签包（同签名、数据不丢，L-545），`am force-stop` 后 `adb exec-out run-as <pkg> cat databases/pregnancyjournal.db` 落到 `.verify\rNNN-client.db`；② 写一个 sql.js 小脚本一次输出 `outbox` / `conflict` / 目标行 / 四表计数 / `meta` 同步键（本轮 `.verify/<round>t-db.js`），别分五次读；③ 断言四项：`conflict` 0 行、`outbox` 0 条、`server_updated_at` == resolve 响应里的服务端时刻（**不是**本地旧 base）、`dirty=0` 且 `local_seq` 与解决前相等；④ 顺带记 `sync_row` 总数不变（解决不新增行）。
- **判据**: 解决前 `server_updated_at` 是旧 base（本轮 `22:39:51`）、`dirty=1`；解决后同一格变成 resolve 那发的 `23:37:42`，`local_seq` 两次都是 `7`。
- **证据**: `.verify/<round>-client1.db`（解决前：`outbox` 1 条 `state=conflict` / `error=服务器上已有更新的版本`、`conflict` 1 行、目标行 `22:39:51 / seq 7 / dirty 1`）→ `r318-client2.db`（解决后：两张表空、`23:37:42 / seq 7 / dirty 0`、`sync_row` 107 行）；服务端同轮 `checked=1 / upd=23:37:42 / name=准生证`、`CONFLICTS 200 data:[]`；`r318-c-conflict-diff.png`。
- **附带**: 造冲突的手法沿用 L-549（另一台设备身份 `r310t-bump.js bump` 以旧 base 写同一行），但**要同时改一个与本机改动不同的字段**（本轮服务端改 `name`、手机改 `is_checked`），字段级 diff 才有三行可看；只顶 `updated_at` 而不改值的现场，diff 会只剩「排序」这类噪声行。

## L-566 记录页的「已记录项」会折叠成顶部 chip，而 chip 不是入口 —— 想从已记录态重开同一条弹窗取证，要换到空日期走行内「＋」
- **Seen**: 1×
- **状态**: OPEN（第 319 轮主线：跑孕囊「1 径 / 单径 >120」两档拒绝时找不到重开入口）
- **症状**: 孕囊三径正常路径跑通并落了库，接着要跑两档拒绝，得再打开同一个弹窗。按上一轮的坐标点该行（`672,1510` 那次成功过）连点三次都没弹窗（dump 里 `EditText` 数为 0），换成点行尾「＋」、点文本、点左侧也不行。界面看不出差别，只有 dump 才暴露：该条记录已经在「今日已记录」的 chip 条里（`14×13×10 … 孕囊`），列表里那一行已经不在可点区域。
- **根因**: 记录页把「这一天已填过的项」折叠成顶部 chip（只作概览），chip 本身**没有** `clickable=true`（Compose 没挂 onClick）；而列出的行只给**未填**项，所以「已记录态」根本没有重开弹窗的入口。上一轮能点到，是因为那时该日孕囊还是空的、行内「＋」在。
- **对策**: 要验「改 / 清空 / 保存被拒」，别在已记录的那天硬找入口 —— **切到一个空日期**（本轮用 12-26），行内「＋」就回来，弹窗照样带完整三径表单；拒绝分支与日期无关（校验在保存前，服务端 PUT 与 POST 同口径）。跑完 `取消` 再切回原日期，原值不受影响。
- **判据**: 空日期上点行尾「＋」→ dump 里出现 5 个 `EditText`（长 / 宽 / 高 / 均值 / 备注）→ 说明弹窗确实开了；已记录日期上点 chip 与点文本都恒为 0 个。
- **证据**: `.verify/<round>o.xml`（已记录态：`14×13×10 mm` 与「孕囊」在同一 chip 行、C 节点里没有它）、`r319p.xml`（三次点击后 `EditText=0`）、`r319w.xml`（切到 12-26 后弹窗 5 个 `EditText` 与三格坐标）。
- **附带**: 这条同时解释了「为什么 R319 的『清空这一项』分支只能记 Not run」—— 不是没验，是**当前界面没有从已记录态回到弹窗的路径**。若以后要给用户「改今天已填的项」，得先给 chip 挂 onClick，否则用户自己也会撞上同一堵墙。

## L-567 弹窗里的红字 `error` 行渲染在滚动容器末尾，内容高于视口时首屏 dump 抓不到 —— 先上滑再 dump，别判成「保存没触发」
- **Seen**: 1×
- **状态**: OPEN（第 319 轮主线：孕囊两档拒绝文案取证）
- **症状**: 只填 1 径点「保存」，弹窗不关、界面看起来毫无反应，`uiautomator dump` 里也没有任何新文本；第一反应是「点空了 / 没触发校验」。同一次点击隔 1.2 秒再 dump 仍然什么都没有，只有把弹窗内容往上滑一下，红字才出现。
- **根因**: `MetricEdit` 的 `error?.let { … }` 渲染在「当天备注」之后、弹窗滚动列（`verticalScroll`）的**末尾**、按钮行之前。孕囊弹窗内容（三径 + 提示 + 均值 + 网页原句 hint + 备注）本来就高于视口，`error` 行正好落在折叠区外；`uiautomator` 只 dump 视口内节点，所以「看不见 = 不存在」。
- **对策**: ① 判「保存有没有触发」不要只看 dump 文本 —— 先看**弹窗还在不在**（在 = 被校验拦下了，正常保存会关窗）；② 要取文案就把弹窗内容上滑 300–400px 再 dump（本轮 `r319z.xml` 才拿到 `[114,2534][1230,2634]` 那行）；③ 同样的口径适用于所有长表单弹窗（产后、用药方案、检查结果），取 `error` 一律先滚到底。
- **判据**: 上滑前后两次 dump 的唯一差别就是多出那行红字（`r319y.xml` 无 / `r319z.xml` 有，文本与 `save()` 里 `error = …` 的字符串逐字相同）；同时 `outbox 0 / conflict 0`、目标日期无新行，证明确实被拦在写入前。
- **证据**: `.verify/<round>-e-sac-oneaxis-error.png`（「孕囊大小请填写 2～3 个数值（长、宽、高）；只有 1 个数值时直接填平均直径」）、`r319-f-sac-over120.png`（「孕囊大小每个数值需在 0–120 mm 之间，请检查单位」）、`r319z.xml` / `r319ab.xml`、`r319-client2.db`（`outbox 0 / conflict 0`、12-26 无行）。
- **附带**: 回读 `daily_record` 还有个小坑：客户端 `sync_row` **没有** `record_date` 列，日期只存在 `payload` 里，脚本一律用 `json_extract(payload, '$.' || 'record_date')` 取，否则报 `no such column: record_date`（`r319t-sac.js` 首版就踩了）。服务端那张表才有真列。
## L-568 `Dates.today()` 返回 `LocalDate` 而不是 `String` —— 拼接日期 / 传 `PjDatePopup(max=…)` 一律要用 `todayStr()`

- **Seen**: 1×
- **状态**: OPEN（第 320 轮主线：OCR「确认添加到日常记录」弹窗首版编译报错）
- **症状**: 弹窗里「记录日期」默认值写 `Dates.today()`，编译报类型不符（`Comparable<ChronoLocalDate>` / 需要 `String?`），改 `todayStr()` 后一次过；同一处 toast 文案拼接日期也要 `String`，容易照着报错一路改错地方。
- **根因**: `data\Domain.kt` 的 `object Dates` 同时给了 `today(): LocalDate` 与 `todayStr(): String`，两者名字只差三个字母，而 `PjDatePopup(value=…, max=…)` 的签名是 `String?`。
- **判据**: 报错点在「日期被当字符串用」的位置（拼接 / `max=` / `value=`）→ 先把 `today()` 换成 `todayStr()`；要算天数差、比先后，才用 `today()` 返回的 `LocalDate`。
- **证据**: 2026-12-25 `ui\CheckupReports.kt` 的 `CkOcrAddDialog` 首版编译失败 → 改 `Dates.todayStr()` 后 `:app:compileDebugKotlin` 22s 通过；装机后弹窗默认日期 `2026-12-25`（`r320-b-ocr-dialog.png`）。

## L-569 验「库体积水位」不要靠行数硬灌：40 KB payload × 1,100 行 + `run-as cp /data/local/tmp` 换库

- **Seen**: 1×
- **状态**: OPEN（第 320 轮主线：`CacheJanitor` 的 `DB_LIMIT_BYTES=40MB` 分支第一次真跑）
- **症状**: 「库体积 40 MB」这一格长期只有代码判据：要跑到 40 MB 得灌十几万条真实行，而灌行数又会先撞 `ROW_LIMIT=15000`，于是永远只验到行数那一支。
- **根因**: `CacheJanitor.run` 里体积与行数是两个独立水位（`DB_LIMIT_BYTES` / `ROW_LIMIT`），谁先超谁触发；用「多条小行」灌体积必然先超行数。
- **对策**: ① 灌 `lab_result` 这类字段长的表，每行 40 KB payload，1,100 行就 43.8 MB，总行数 1,209 远低于 15,000；② 换库走 `adb push` 到 `/data/local/tmp/x.db` + `adb shell run-as <pkg> cp /data/local/tmp/x.db databases/pregnancyjournal.db` —— app uid 读得到 shell 放下的文件，不必走 `exec-in` 管道；③ 灌库时留 2 条受保护行（`dirty=1` / `server_updated_at` 为 NULL）当哨兵。
- **判据**: `evict:last` 里写的是 `原因=库 43.8 MB 超过 40 MB`（不是「行数 … 超过 15,000」）、且有「基础数据整表跳过（pregnancy）」，两条哨兵行在 `sync_row` 里原样还在。
- **证据**: `.verify/<round>t-big.js`（`big` / `check` / `clean` 三模式）、`r320-big.db`(45,969,408B) → `r320-after-janitor.db`(229,376B)；审计原话「已同步行 1100 条（lab_result 1100，30 天前）；已 VACUUM；水位 库 43.8 MB · 行 1209 · 图片缓存 402 KB → 库 224 KB · 行 109 · 图片缓存 0 KB」，截图 `r320-i-janitor-40mb.png`。
- **附带**: 复原同一套手法：`clean` 删试验行 → 写回 147,456B → 冷启，审计回「未超水位：库 144 KB · 行 107」。

## L-570 自绘确认弹窗的红字只在「点确认」时重算 —— 改值 / 重新勾选后旧红字还挂着，别据此判「校验没生效」

- **Seen**: 1×
- **状态**: OPEN（第 320 轮主线：OCR 确认弹窗的量程 / 空勾选两支）
- **症状**: 血红蛋白填 999 点确认出红字，改成 125 后红字仍在，看着像「改对了也过不去」；实际再点一次确认就关窗写库了。
- **根因**: `CkOcrAddDialog` 的 `error` 只在 `confirm()` 里算完塞进状态字符串，输入框 `onValueChange` / 勾选框切换只改 item 状态、不清 `error`。
- **对策**: 取证按「点确认 → 看红字 / 看弹窗关没关」的节奏；要证明「改对了能过」就再点一次确认。更好的做法是把 `error = null` 挂到每次 `onValueChange`（本轮未改，记作观察）。
- **判据**: 红字文案与自己这次输入的值不匹配（红字说 999 越界、框里已是 125）→ 是旧 `error` 残留，不是新校验结果。
- **证据**: `.verify/<round>-c-range-error.png`（999 → 红字「「血红蛋白」需在 30～250g/L 之间，请对照报告核对」）；改回 125 再点确认即写库，客户端 `dirty 0 / server_updated_at 2026-12-25 00:59:38`、`outbox 0`（`r320-client.db`）。

## L-571 服务端报告行上的 `ocr_fields` / `ocr_record_date` 是列表接口现算的派生字段 —— 别给客户端加列、别往 payload 里塞

- **Seen**: 1×
- **状态**: OPEN（第 320 轮主线：跟 NAS 2026-12-25 的 `services/ocr-fields.js`）
- **症状**: 看到报告行多出 `ocr_fields`（27 项）与 `ocr_record_date`，第一反应是想在 `checkup_report` 的 payload 里记下来，或给客户端表加列「缓存识别结果」。
- **根因**: 这两个字段由 `routes/checkup.js` 在序列化行时按 `ocr_text` 现算（`services/ocr-fields.js` 的 `extractFields` + `makeRecordDate`），服务端并不存；真正落库的是写进 `daily_record` 的那些既有列。
- **对策**: 客户端只把 `ocr_fields` 当**内存候选**（`CkReport.ocrFields`），在确认弹窗里逐项转成 `daily_record` 键值再 `repo.saveDaily`；`ocr_record_date` 只作日期默认值，用户可改。
- **判据**: 一旦为了「记住识别结果」加列或改 payload，下一次 pull 就会把它覆盖成空，两端还会出现「同一份报告两种字段集」。
- **证据**: 服务端 `services/ocr-fields.js`（`META` 27 项 / `makeRecordDate`）与 `routes/checkup.js` 的行序列化处；客户端 `ui\CheckupReports.kt` 只把结果解析成内存 `CkReport.ocrFields`，写库走 `saveDaily(date, payload)`（12-25 行落库后 `dirty 0 / server_updated_at 2026-12-25 00:59:38`）。


## L-572 追加表（`contraction` / `contraction_session`）的 push 回执只带 `applied`，不带 `applied_rows` —— 「靠 applied_rows 才清 dirty」的写法会在这些表上永久留脏

- **Seen**: 1×
- **状态**: OPEN（第 321 轮孪生：修 `applyPushReceipt` + 补 `requeueDirtyOrphans`）
- **症状**: 真机客户端库 `sync_row` 有 2 行 `dirty = 1`（`cs-3fbaee8e…` 宫缩会话 + `cx-5b7c0ac9…` 明细），`outbox` 却是 0，`server_updated_at` 为 NULL；同一批 id 在服务端库里**已经存在**。三格数字显示「待上传 0」、积压提醒不出现、补推带不走、pull 按 dirty 跳过、淘汰又要求 dirty=0 —— 四条路全堵死。
- **根因**: `contraction` 这两张表服务端没有 `updated_at` 列，`services/sync.js` 的逐行回执只回 `applied`（或重放命中 `duplicates`），不产生 `applied_rows`；`SyncStore.applyPushReceipt` 只在遍历 `rows`（`applied_rows`）时才写 `server_updated_at` 并清 `dirty` ⇒ op 被删、dirty 永远是 1。
- **对策**: ① `applyPushReceipt` 删 op 前记下每个 op 的 `(表, 行)`，凡不在 `applied_rows` 覆盖内（`covered` 含 `rowId` 与 `localRowId`）且该行已无别的 op、`server_updated_at IS NULL`，事务内清 `dirty`；② `SyncEngine.requeueDirtyOrphans()` 每趟 push 前对 `dirtyOrphans()` 重新入队（跳过 `pregnancy` / `pregnancy_photo` / `checkup_report`），写 `meta.orphan_repush_last_v1`。
- **判据**: 「已同步」对追加表只能按 `applied ∪ duplicates` 认；只要库里出现「dirty=1 且 outbox 无该行 op 且 sat 为 NULL」，就是这条洞（或仓库层写库成功但入队失败的残渣）。
- **证据**: 修前 `r321-in.db`（dirty 2 / outbox 0）；修后冷启 `PjSync 幽灵行补建 op：2 条` → `pushed=2` → 第二趟 `pushed=0`；`r321-b1.db` 两行 `dirty 0`、`outbox 0 / conflict 0`、`last_push_receipt_v1 {applied:0,replayed:2,sent:2}`；服务端 `contraction_session 13 / contraction 21` 行数不变。

## L-573 模拟器上真要断网只有 `adb shell cmd connectivity airplane-mode enable` 管用 —— `svc wifi disable` / `svc data disable` 会「看起来关了但 ping 通」

- **Seen**: 1×
- **状态**: OPEN（第 321 轮孪生：积压提醒 ≥10 条 / ≥1 天两支要离线现场）
- **症状**: 先 `adb shell svc wifi disable`，`dumpsys connectivity` 里 active default 还在、`ping 10.0.2.2` 照样通；结果「离线造积压」的 10 条 op 被真的推给服务端（回 `NOT NULL constraint failed` 落进失败箱），`last_sync` 也被刷新，导致「≥1 天」那一支刚造就被抹平。
- **根因**: emulator 的网络走 virtio + 虚拟 WiFi / 虚拟运营商，`svc wifi` 只动 WiFi 开关，模拟器上链路仍在（另有 `settings global airplane_mode_on` 只写设置不广播）。
- **对策**: 断网用 `adb shell cmd connectivity airplane-mode enable`，并用 `adb shell ping -c 1 -W 2 10.0.2.2` 回 `Network is unreachable` 作为判据；恢复用 `disable` + 再 ping 通。
- **判据**: 只要 `ping` 还通就不算离线；离线现场造完要先冷启再看 `meta.last_sync` 有没有被这一趟刷新。
- **证据**: 第 321 轮 B 段两个分支都在这条命令下跑成（`r321-b-backlog10.png` / `r321-c-backlog-day.png`）。

## L-574 手工往 outbox 塞 `payload = NULL` 的假 op，服务端会收下空 `data` 并回 `NOT NULL constraint failed` —— 造积压现场可以，但要知道这些 op 会落进失败箱

- **Seen**: 1×
- **状态**: OPEN（第 321 轮孪生：`r321-forge.js` 造 10 条 pending op）
- **症状**: 伪造的 `pending` op（`payload` 留 NULL）在联网时真的被发出，服务端按空 `data` 建行，回 `NOT NULL constraint failed: contraction.session_id`，10 条齐刷刷进失败箱（`state='error'`）。
- **根因**: `store.pendingOps` 只对「密文解不开」的 op 标 `unreadable`；`payload` 本来就是 NULL 的伪造行没有这层保护，会以 `{}` 形式发出。正常路径不会产生这种 op（`enqueueUpsert` 必然带 payload）。
- **对策**: 造积压现场一律配离线（L-573）；想看「待上传 N 条」就保持 pending，想看「失败 N 条」就让它在联网时发一次；两种都用副本库，跑完写回干净库。
- **判据**: 设置页三格里「失败」涨到 N、`outbox.state='error'` 且 `error` 是 `NOT NULL constraint failed` ⇒ 是伪造 op 的副作用，不是同步链路出问题。
- **证据**: `r321-c1.db`（10 条 `r321-0x` 全 `state='error'`）；复原后 `r321-final.db` `outbox 0 / conflict 0 / dirty 0 / sync_row 107`。
## L-575 后台进程被 cached-app freezer 冻住后，`pj-auto-sync` 的「后台 10 分钟节拍」一次都不会跑 —— 判据是 `cgroup.freeze = 1`，不是 `ps` 的 S 状态

- **Seen**: 1×（第 322 轮孪生：后台 30 分钟窗口实测）
- **状态**: OPEN（口径已写进 README，代码未改：不引 WorkManager/AlarmManager 的前提下无法绕过系统冻结）
- **症状**: 模拟器上按 HOME 把 App 送进后台，30 分钟窗口里 logcat 一条 `PjSync kick` / `round done` 都没有（设备缓冲按 pid 过滤，最后一条是 `02:25:04 visibilityChanged false`）；进程看起来「还活着」（`ps` 状态 `S`、`pj-auto-sync` 线程仍在线程表里），容易误判成「App 的节拍逻辑坏了」。
- **根因**: Android 的 cached-app freezer 把已进 cached 状态的进程整只冻在 cgroup freezer 里（`/sys/fs/cgroup/apps/uid_<uid>/pid_<pid>/cgroup.freeze = 1`），所有 Java 线程停止被调度，`Thread.sleep(10_000)` 不会「到点就醒」。所以 §7 的「后台每 10 分钟跑一轮」只是 **best-effort**：进程没被冻结时成立，被冻结后完全停摆，直到回前台/开机/网络变化把进程解冻。
- **对策**: ① 判「后台节拍还活不活」别看 `ps`（冻结进程照样是 `S`），看两样东西：`cat /proc/<pid>/task/<tid>/schedstat` 隔 60 秒采样两次（`runtime / wait / timeslices` 一格不动 = 已被冻），再 `cat /sys/fs/cgroup/apps/uid_<uid>/pid_<pid>/cgroup.freeze`（`1` = 冻结）；② 不引调度库的前提下，后台补推的真实兜底是「回前台立刻补一轮」（`onActivityStarted` → `requestSync`，`quiet > 20s` 才踢）+ 开机补推 + 网络由断到通；③ 文案与文档不要承诺「后台一定会 10 分钟内推上去」。
- **判据**: `cgroup.freeze = 1`，或 `schedstat` 两次采样（间隔 ≥ 60s）完全不变 ⇒ 进程已被系统冻结；这段时间「后台节拍没跑」是系统行为，不是 App 的缺陷，不要据此去改 `startAutoSync`。
- **证据**: 第 322 轮孪生 A 段 —— `02:38:10` / `02:39:10` / `02:39:39` 三次采样 `schedstat` 恒为 `6174207 1333239 72`，`cgroup.freeze` 回 `1`；`r322-c-freeze-proof.txt`、`r322-logcat.txt`、`r322-d-after-30min.png`。
## L-576 服务端任何「非签名族」401 都会让客户端当场删掉令牌并退回配对页 —— 造这一档不用整机重配对，换端点 + 一个只回 401 的 mock 就够；顺带记下 `last_good_base` 会被只回 401 的地址覆盖

- **Seen**: 1×（第 323 轮孪生：`FailKind.Auth` 档真跑）
- **状态**: OPEN（口径与验证矩阵已写进 README；「401 该不该当场清令牌」待拍板，代码未改）
- **症状**: 把端点临时指到一个「任何 `/api/v1/*` 都回 401」的 mock，冷启 15 秒内 App 整只退回配对页（NAS 地址栏仍留着配对时的 `base_url`），`Errors.kt` / `CheckupPlan` / `AlbumScreen` / `ReminderBoard` / 冲突页那几处「这台设备的配对已失效」红字一句都看不到。
- **根因**: `sync\SyncEngine.kt:649-651` —— `if (e is ApiException && e.httpCode == 401 && !sigFail) prefs.invalidateToken()`。`invalidateToken()` 删 `device_token` 并置 `_paired=false`，`AppRoot` 见 `_paired=false` 直接渲染 `PairScreen`。`net\ApiClient.kt:41-48` 只把「请求时间偏差过大 / 签名不正确 / 重放被拒绝 / 缺少请求签名」四类文案认成 `sigFail`（第 256 轮为「时钟偏了不踢人」加的），其余 401 一律当令牌失效。
- **对策**: ① 造这一档不必「拆配对整机重配」：可调试包 `run-as` 直接改 `shared_prefs/pj_prefs.xml` 的 `lan_base` / `tailnet_base` 指向 mock 端口（7802），跑完把原文件 push 回去即可 —— 服务端没撤销过令牌，一轮就恢复 `err=null`；② mock 的 401 信封**不要**出现「签名」字样，否则会被判成 `sigFail` 走校准重试，就不是这一档了；③ 真实世界里 401 也可能是服务端临时故障或网关行为，用户得拿 NAS 网页端的 6 位配对码才能回来，这个取舍值得拍板（建议：先不清令牌、给一次「配对可能失效」提示 + 手动重配入口，连续 N 次令牌族 401 才清，清之前保住 outbox / conflict）。
- **判据**: logcat 先 `round done: pushed=0 pulled=0 err=HTTP 401`，紧接着 `err=还没有配对这台设备`（令牌已删，第二轮连请求都发不出去）；prefs 里 `device_token` 整行消失、`last_good_base` 变成那个只回 401 的地址（说明它只表示「连得上」，不代表「有权」）。
- **证据**: 第 323 轮孪生 A 段 —— `.verify/<round>t-mock401.js`（7802，任意路径 401）、`r323t-mock401.log`（4 发：`sync/pull` / `custom-record-types` / `dashboard` / `dose-today`）、`r323-prefs-orig.xml` vs `r323-prefs-after401.xml`（diff 只剩 `device_token` 与 `last_good_base` 两条）、`r323-a-settings-auth.png`（退回配对页）；复原见 `r323-b-settings-recovered.png` / `r323-d-home-release.png`。


## L-577 `adb input text` 之前先把光标挪到行尾，别指望「点一下输入框 = 选中全部」

- **Seen**: 1×（第 324 轮主线：OCR 确认弹窗里把 `999` 改回 `125`）
- **状态**: OPEN（属验证手法，不影响 App 行为；已写进本轮 README 的 C 段）
- **症状**: 想把 `999` 改回 `125`，做法是「tap 输入框 → `keyevent 67` ×3 → `input text 999`」，得到 `99925`；再「tap → DEL ×5 → text 125」得到 `125925`，看起来像「输入框根本不听使唤」。
- **根因**: Compose 的 `BasicTextField` 被点中时光标落在点击位置，不一定在末尾；「删 3 次」删的是那一段而不是整串，后面的 `input text` 又插在光标处，于是 `999` → `99925`、`125` → `125925`。
- **判据**: 输入框 dump 的 `text` 值是否恰好等于想输入的那个数；不等于就说明光标位置错，重新用 `keyevent 123` 挪到行尾再删。
- **证据**: 第 324 轮 C 段 —— `r324z.xml` 里该行 `99925`、`r324aa.xml` 里 `125925`，改用「`keyevent 123` → DEL ×6 → `text 125`」后 `r324ab.xml` 正好 `125`。

## L-578 弹窗红字只在「点确认」时重算，等于让用户拿确认按钮当校验器

- **Seen**: 2×（第 320 轮主线观察 → 第 324 轮主线修掉并真跑）
- **状态**: OPEN（`CkOcrAddDialog` 已改成「输入一变就清红字」；其余弹窗逐轮收编，尚未全量审计）
- **症状**: 越界值改回合法值后红字仍挂在屏幕上（第 320 轮 `r320-c-range-error.png` 那一档），用户会以为「改了没生效」，反复点确认试探。
- **根因**: 校验只写在 `confirm()` 里，`toggle` / `edit` / 日期 `onPick` 这些改变输入的动作不清 `error`，于是「输入状态已合法、提示还是旧失败」两处状态不同步。
- **判据**: 造「越界 → 红字 → 不点确认改回合法」现场，看 dump 里那条红字文本是否当场消失；消失才算口径落地。
- **证据**: 第 324 轮 C 段 —— `999` 被量程拦下（`r324-b-range-error.png` / `r324z.xml` 有「需在 30～250g/L」）→ 不点确认把值改回 `125` → 红字当场消失（`r324-c-range-cleared.png` / `r324ab.xml` 已无该行）→ 再点确认双端 `hemoglobin 125 / 2026-12-25 03:17:26`、`daily_record` 仍 24 行。

## L-579 产检卡底部「标记完成 / 取消完成」的热区覆盖整行，相邻卡的按钮只隔 240px —— 误点会撤销另一张卡的完成态

- **Seen**: 1×（第 325 轮孪生：在线核实产检标记完成写路径）
- **状态**: OPEN（属验证手法与 UI 热区问题；热区是否收窄到按钮本身待主线评估）
- **症状**: 第 325 轮点「中期唐筛」卡底「取消完成」，界面立刻变回「标记完成」，但服务端 `prenatal_checkup` 里被写成 `is_completed=0` 的是上一张卡「早孕检查」的 `bef35fac`，不是中期唐筛的 `5f080d8e`。
- **根因**: 完成按钮的可点区域是整行（`[858,1436][1008,1508]` 只是文字范围，真正的 clickable 是它所在的 Row），而「标记完成」文字与「取消完成」文字只隔约 240px（≈80dp）；滚屏后相邻两张卡的同名按钮在视口里只差一两百像素，按坐标点击极易落到上一张卡。
- **判据**: 点完后不要只看 UI 文案，必须 `SELECT id, is_completed, updated_at FROM prenatal_checkup WHERE updated_at > '<动手前时间>'` 看**到底哪一行被改**；改错行时 UI 与预期会「看起来对、其实换了对象」。
- **证据**: 第 325 轮 —— `r325-e-unmarked.png`（点前：中期唐筛卡 `✓ 已完成`）、`r325-f-unmark-after.png`（点后：该卡回「标记完成」）、但服务端 `bef35fac 早孕检查 1→0 / updated_at 03:41:39`、`5f080d8e 中期唐筛` 仍 `1 / 03:40:06`；复原脚本 `r325t-restore.js` / `r325t-restore2.js`，复原后 GET 回 `3/15`、`r325-g-restored.png`。

## L-580 密文串不能用来判断「这一行有没有改」——同一段明文重封一次就换 nonce

- **Seen**: 1×（第 326 轮主线：相册描述写两次后比对 payload）
- **状态**: OPEN（方法层面的坑，已写进 README 第 326 轮 D 段；任何一轮都不应再拿密文串当判据）
- **症状**: 想复核「清空描述到底生效没有」，第一反应是比 `sync_row.payload` 里那段 `"note":"enc1:…"` 有没有变；一看变了（`AVybQ9xk…Zng==` → `AXL+0KlF…Og==`）就以为改了，其实两段长度一模一样、明文都还是 8 个字的 `r326note`。
- **根因**: `enc1` 每次封都生成随机 12 字节 nonce（`ver|nonce|ct|tag`），同一段明文两次封必然得到不同 base64；而 AAD 绑定 `table+row_id+field` 也参与计算。所以「密文变了」只能说明**这一行被重新写过一次**，不能说明值变了。
- **判据**: 判「改没改」只看三处：服务端该行 `updated_at` 是否推进、客户端 `sync_row.local_seq` / `dirty` 是否动、界面/接口回读的值是否变化；比密文串一律不可信。
- **证据**: 第 326 轮 D 段 —— `r326-client.db` 里 `note` 段 `enc1:AVybQ9xkkg…Zng==`（55 字符）与 `r326-client2.db` 里 `enc1:AXL+0KlFLy3aRmH06tN5e9M7oxwemVGQNqmceRYnLPBlp96jOg==` 长度一致；同期服务端 `3a409e3e… note="r326note" / updated_at 2026-12-25 04:22:34` 未刷新（`r326-srv2.db`）。

## L-581 截图不是坐标源：screencap 的 1344 宽 PNG 读图时按 860 显示，按图里像素点 tap 会偏

- **Seen**: 1x（第 326 轮主线：相册「编辑」点成了「预览」）
- **状态**: OPEN（属验证手法，不影响 App 行为；已写进 README 第 326 轮 D 段与本节）
- **症状**: 看着 `r326-a-album.png` 里「编辑」按钮的位置 tap 下去，结果打开了预览层（dump 里出现「这个文件在这台手机上预览不了 / 下载原文件」），完全没进编辑弹窗；按图里算出来的 `(120,907)` 与实际 `[144,2203][213,2251]` 差了近 1300px。
- **根因**: `adb exec-out screencap -p` 产出的是设备原始 1344×2992，但读图工具会把它缩到 860 宽显示（≈0.64 倍），按显示图里的像素估坐标就等于把坐标缩了 1.56 倍；另外列表加了「描述」一行后卡片整体下移，同一张卡片的按钮 y 会变。
- **判据**: 任何 tap 之前先 `uiautomator dump`，按 `text="…"` 找 bounds 再算中心点；点完核对**目标界面特征**（例如弹窗标题「编辑照片信息」是否出现），没出现就是点偏了。
- **证据**: 第 326 轮 —— `r326a.xml` 里第一个「编辑」为 `[144,1408][213,1456]`、第二个 `[144,2203][213,2251]`；误点后 `r326b.xml` 是预览层（`1 / 4`、`这个文件在这台手机上预览不了`），改点 `(178,2227)` 后 `r326f.xml` 才出现「编辑照片信息 / 描述 / 保存」。

## L-582 `/sync/push` 响应包在 `{code,data}` 里，按顶层解析会把「明明写了」读成「什么都没发生」
- **Seen**: 1×（第 327 轮孪生：`r327-idem.js` 第一遍）
- **状态**: OPEN（脚本类坑，不影响 App；`ApiClient` 本来就按信封解 `data`）
- **症状**: 脚本 `JSON.stringify(brief(resp))` 只打出 `{"status":200,"conflicts":[]}`，`applied / duplicates / applied_rows` 全缺，看起来像服务端什么都没做；实际 `daily_record` 已 24→25、`sync_receipt` 多 3 行。
- **根因**: `/api/v1/sync/push` 回 `{code:0, data:{applied, applied_rows, duplicates, conflicts, rejected, server_time}, message}`；脚本直接取 `o.applied` 得 `undefined`，`JSON.stringify` 把 undefined 键整个丢掉，看起来像「空结果」而不是「取错层」。
- **判据**: 只要打印里出现「status 200 但字段全无」，先怀疑信封层；判「写没写进去」看库（`daily_record` 行数 / `updated_at`）或 `sync_receipt`，不看自己脚本的摘要。
- **证据**: `r327-idem.log` 第一遍 vs 修正后（`o = o.data || o`）第三遍；`r327-srv1.db` 里 12-31 那一行、`sync_receipt 561` 三行 `r327op*`。

## L-583 清场 delete op 不带 `base_updated_at` ⇒ 服务端判冲突，行删不掉还留 `sync_conflict`
- **Seen**: 1×（第 327 轮孪生：A/B 回执解析失败后 `T2=null` 直接拿去当 base）
- **状态**: OPEN（脚本类坑；服务端行为是设计如此，不改）
- **症状**: `POST /sync/push` 回 `conflicts:[{op:"delete", server_updated_at:"2026-12-25 04:39:51"}]`，行还在、`sync_conflict` 多一条未解决记录；再删一次仍冲突。
- **根因**: `services/sync.js` 删除分支：`hasUpdated && baseTs !== serverTs` 即判冲突（`baseTs = normTs(null) = null`，永远不等于服务端时间戳）——「删除别人的行」这条路上 base 缺失一律冲突，服务端不替人决定。
- **判据**: 清场 delete 的 base 必须取自「当前服务端该行 `updated_at`」（`GET /sync/pull` 或库快照），不能用响应里可能为 null 的字段；删完必须回读 `COUNT(*)` 与 `record_date` 那一行。
- **证据**: `r327-srv1.db`（冲突 `3fa5d378…` 未解决、12-31 行还在）→ `r327-clean2.js` 用 `2026-12-25 04:39:51` 重发 → `applied`、`resolve(server)` 后 `deleted:true` → `r327-srv4.db` `daily_record 24 / 12-31 零行 / 未解决冲突 0`。
## L-584 360dp + 系统字阶 1.3 下，`NavigationBarItem` 的默认 label 会把 8 个 tab 名压成竖排两行
- **Seen**: 1×（第 328 轮主线：`wm size 1080x1920` + `font_scale 1.3`，首页 / 清单 / 记录 / 产检四页全中）
- **状态**: FIXED（`ui\AppRoot.kt` 底栏 label）
- **症状**: 底栏每个 tab 的文字变成上下两个字（「首 / 页」「设 / 置」），底栏整体变高约 40px；`uiautomator dump` 里「设置」文字节点 `[978,1706][1068,1836]` = 90×130px（两行）。
- **根因**: 8 个 tab 在 360dp 宽下每个只有 45dp；Material3 `labelMedium` 12sp 乘 1.3 = 15.6sp，两个汉字 ≈ 94px，item 内可用 label 宽度只有 ~90px ⇒ 换行。默认 `Text` 没设 `maxLines` / `softWrap`，换行是「合法」结果，所以不报错、也不易发现。
- **判据**: 底部 tab / 顶部胶囊 / 横向等分格子里的文字，一律显式 `maxLines = 1` + `softWrap = false`；宽度吃紧先降字号（10sp），再不行（字阶 ≥1.6）只留图标并把名字塞进 `contentDescription`。验收看 dump 里文字节点高度是不是一行（~57px）。
- **证据**: 修前 `r328-a-home-360dp-f13.png` / `r328-b-checklist-360dp-f13.png`；修后 `r328-c-home-360dp-f13-fixed.png`、`r328c.xml` 里「首页 / 记录 / 设置」节点均为单行；正式包同参数 `r328-i-release-360dp-f13.png`。

## L-585 两个 `weight(1f)` 的「左日期 / 右按钮」布局会把中间那列挤死；固定区超过视口时被裁的卡片滚不动
- **Seen**: 1×（第 328 轮主线：记录页操作栏 + 今日预览）
- **状态**: FIXED（`ui\RecordCalendar.kt` 操作栏、`ui\RecordsScreen.kt` 预览位置）
- **症状**: 360dp + 1.3x 下记录页日期显示成 `2026-12-2`（少最后一位，无省略号，纯硬裁）；同页「今日预览」两张卡只露出上半截，列表怎么滑都带不动它们。
- **根因**: ①操作栏是 `[Box(weight1f)] [胶囊(固定)] [Box(weight1f)]`，剩余宽度按 2 等分给左右，日期只拿到 61dp，`maxLines = 1` 无 `overflow` ⇒ 直接裁；②预览放在 `Column` 的固定部分，月历（387dp）+ 操作栏（50dp）已把视口占满，`Box(weight(1f))` 剩 0 高，预览落到视口外被 Scaffold 边界裁掉 —— `Column` 不报错，只会「画出去」。
- **判据**: 左右两块布局里「内容宽度随字数变化」的一侧（日期 / 标题）只能给它 `weight(1f)` 或 `weight(1f, fill=false)`，绝不能让两个 `weight` 对半分剩余空间；任何「固定不滚动」区块都要在 ≤360dp 且 `fontScale ≥ 1.15` 下复拍一次，确认 dump 里每个文字节点都在视口内、且能被某个 `scrollable=true` 的祖先带走。
- **证据**: 修前 `r328-b-records-360dp-f13.png`（`2026-12-2` + 残卡），修后 `r328-d-records-360dp-f13-fixed.png`（`[12,1408][331,1502]` 完整日期）、`r328-e` / `r328-f`（预览在列表里、滑动后 `14×13×10 mm` / `125 g/L` 可读）。
## L-586 签名族的「时间偏差」401 自带 `Date` 头 —— 校准来源就在失败响应的头上；这条文案同时是客户端的判据依赖
- **Seen**: 1×（第 329 轮孪生：服务端容差边界 + 自愈闭环真跑）
- **状态**: OPEN（机制已实现并有护栏：`ApiClient.notifyServerDate` + `ServerClock.skewMs` + `tsAdjustMs`；本轮补的是「谁不能改」这条判据）
- **症状**: 设备时间偏出 ±5 分钟时同步全挂，且第一发必然 401；若把这次 401 当成「令牌失效」处理，用户会被踢回配对页，而真正的原因只是钟差。
- **根因**: `X-PJ-Ts` 用的是设备时间，服务端只容 `|Δ| ≤ 300s`（`TS_SKEW_SEC`）；签名正确性排在时间戳校验之后，所以钟差大的请求根本签不出有效结果。唯一可靠的校准来源是响应头 `Date`（HTTP 层由 Node 自动带，**连 401 响应也有**），不是响应体。
- **判据**: ①任何 401 都要先看 `Date` 头：有就先算偏移、按 NAS 时刻重签一次再判定；②「签名 / 时间偏差 / Unix 秒 / 重放 / Nonce / X-PJ-File-Sha256」归 `sigFail`，「令牌 / 凭据 / 撤销 / 配对」归令牌族 —— **服务端 `verifyRequest` 的这几句文案是客户端分类依据，改字就会把时间偏差打回「清令牌」那条路**；③容差是 `> 300` 才拒，`= 300` 是过的（±300 含边界），写「≥300 拒」会与实测不符。
- **证据**: `.verify/<round>-clock.log`（12 发：`0 / ±299 / ±300 → 200`，`±301 / −360 / −1800 → 401 请求时间偏差过大（超过 5 分钟）`，十发 `Date=Fri, 25 Dec 2026 05:37:53 GMT`）；`.verify/<round>-heal.log`（设备快 20 分钟 → 401 → 按 Date 校准 −49 ms → 重试 200）；`services\device-sign.js:43 / L291`、`net\ApiClient.kt:2277 / 2294`。
## L-587 相册「编辑照片信息」是直写 PUT —— 断网时点「保存」只弹一句 toast、弹窗不关，dump 里什么都看不到
- **Seen**: 1×（第 330 轮主线：飞行模式里改相册描述）
- **状态**: OPEN（口径缺口，非崩溃；§5「断网写入可靠」没覆盖直写动作）
- **症状**: 点「保存」之后界面纹丝不动，按钮仍是「保存」、弹窗还开着，看起来像「点了没反应」或「坐标点错了」。
- **根因**: `AlbumScreen.kt:1956` 的保存分支直接 `app.api.photoUpdate(row.id, body)`，没有本地落盘 / outbox 分支；失败走 `onFailure { saving = false; onDone("保存失败：…") }`，`onDone` 是 toast，`uiautomator dump` 抓不到 toast，弹窗又不关。第 312 / 316 / 318 轮的口径只要求「失败要说真话」，没要求「直写动作必须能离线落盘」。
- **判据**: ①「点了没反应」先查网络与服务端日志（`PjSync round done err=连不上服务器…`），再怀疑坐标；②相册描述 / 删除这类直写动作在飞行模式下**不可能成功**，别把它当同步 op 来验（不进 outbox、重启也不会补推）；③要离线验相册写，只能验「失败提示」，不能验「数据落地」。
- **证据**: `.verify/<round>-f-settings-conflict1.png` 之前的现场 `r330-e-save-probe.png`（弹窗保持打开、正文 `r326noteR330PHONEC` 仍可编辑）；同轮 logcat `12-25 06:24:26 round done: pushed=0 pulled=0 err=连不上服务器…`；代码 `AlbumScreen.kt:1936-1972`。

## L-588 设置页「冲突 N 条」与冲突卡不同源 —— 数字有、卡片空时，先查本地 sync_conflict 有没有行
- **Seen**: 1×（第 330 轮主线：真造一条日记冲突）
- **状态**: CLOSED-误判（第 332 轮纠正：卡片**本来就渲染**，是位置在设置页很靠下、第 330 轮没滚到 + 当轮镜像还没写下来；见 L-590）
- **症状**: 设置页三格「冲突 **1** 条」、加密卡下方「上次回执…冲突 1」都在，但整页一张冲突卡都没有，点「冲突 1 条」格子也无反应；用户根本处理不了这条冲突。
- **根因**: 已定部分 —— 计数取 `status.conflicts`（`MeScreen.kt:241`，源头是回执 / `store.conflictCount()`），卡片列表取 `val conflicts = remember(version) { app.repo.conflicts() }`（`MeScreen.kt:100`）+ `if (conflicts.isNotEmpty())`（`:515`）—— 两处**不同源**。push 冲突那条分支只把 op 标成 `failed(reason=conflict)`（`SyncEngine.kt:915-919`），本地表靠 `refreshConflicts()`（`SyncEngine.kt:1230`）单独拉一次；这一步这轮没把行落到表里。**未定**：是 `refreshConflicts` 的触发点没走到，还是 `GET /sync/conflicts` 的 device 过滤把它筛掉了。
- **判据**: ①「冲突计数 > 0 但卡片空」= 本地表问题，不是服务端没有；②服务端是唯一的真源：`sync_conflict` 里 `resolved_at IS NULL` 的才是待处理，`GET /api/v1/sync/conflicts` 会按 `auth_source=device` 过滤 `device_id`，**换设备令牌查不到别人的冲突**（异设备 resolve 直接 `403 无权处理该冲突`）；③验收冲突卡必须「服务端有未解决行 + 设置页有卡片 + 点解决后三处（conflict 行 / dirty / server_updated_at）一起变」，只看计数会假绿。
- **证据**: 服务端 `sync_conflict f6150119-5b33-4aac-8fd1-3e5b27b3365c / diary_entry / dy-4c57bedd… / created_at 2026-12-25 06:26:58 / resolved_at NULL / device 991cb66f…`；界面 `r330-f-settings-conflict1.png`（冲突 1 条、无卡片）；代码 `MeScreen.kt:100 / 241 / 515`、`SyncEngine.kt:915-919 / 1230`。

## L-589 「开机补推 … 已完成」≠ 全部已同步 —— 判据只数 `state=pending`，冲突 / 失败 / 孤儿不在里面
- **Seen**: 1×（第 331 轮孪生：`am force-stop` 后冷启，队列里有 1 条冲突 op）
- **状态**: 已修（第 332 轮：判据换成 `unsynced().total == 0`，新增 `partial` 分支与文案；`adb reboot` 真跑取证）
- **症状**: 设置页同屏两句话打架 ——「开机补推 14:47:56 已完成（开机后没打开 App 就把队列传完了）」与「待同步 **1** 条（待传 0 / 冲突 **1** / 失败 0）· 从没拿到回执 **2** 条」。用户看到「已完成」会以为都上云了。
- **根因**: `sync\SyncEngine.kt:177-186` 的 `noteBootPushEnd()` 用 `val pending = store.pendingCount()` 判 `val st = if (pending == 0) "ok" else "pending"`；而 `pendingCount()` 只数 `state='pending'` 的 op —— 冲突态的 op（push 冲突后被标成 `failed(reason=conflict)`，`SyncEngine.kt:915-919`）、失败箱、以及「从没拿到回执」的孤儿行**都不计入** ⇒ 队列还欠着事也会写 `ok`，再由 `bootPushLine()`（`:189-200`）念成「已完成」。
- **判据**: 判「开机补推成没成」不能只看这一行；口径要跟上设置页三格 —— `store.unsynced().total == 0`（第 291 轮定的同源口径）。修法两条路：①把 `st` 的判据换成 `unsynced().total == 0`（队列真空才算 ok）；②不动判据、把文案收窄成「待传队列已清空（冲突 / 失败另计）」。两条都要顺手把 `pending` 字段的含义写清，否则下一次还是看错。
- **证据**: `.verify/<round>-b-restart-sync.png`（638,843B，同屏两句原话）、`r331g.xml`（dump 文本节点：「开机补推 14:47:56 已完成…」+「待同步 1 条（待传 0 / 冲突 1 / 失败 0）· 从没拿到回执 2 条」）、`r331f.xml`；代码 `SyncEngine.kt:177-186 / 189-200 / 915-919`。

## L-590 dump 只给「可见节点」——「设置页整页没有冲突卡」其实是卡在很靠下、没滚到
- **Seen**: 1×（第 332 轮主线：复核第 330 轮的 L-588）
- **状态**: 已澄清（第 330 轮那条结论作废，相关代码不改）
- **症状**: 第 330 轮判定「三格写着冲突 1 条、整页一张冲突卡都没有」；第 332 轮同一台机、同一个包族逐屏下滚，在第 3–4 屏看到「待处理冲突（1）」+ 日记 + 「来自 设备d3aa4e」+「项目 / 服务器 / 手机」三列表头 —— 卡片就是字段级 diff，一直在。
- **根因**: ①`uiautomator dump` 只输出**当前视口**里的节点，LazyColumn 没滚到的 item 不进 dump —— 「dump 里没有」不等于「页面上没有」；②设置页顺序是 同步卡 → 对账巡检 → 缓存与重建 → 加密 → 回执 → 推送四件套（企业微信 / 飞书 / 钉钉 / Bark）→ 待处理冲突 → 关于，冲突卡在倒数第二块，从缓存卡再往下还要滚 2–3 屏；③冲突行是 push 冲突后由 `refreshConflicts()` 在**下一轮同步末尾**才写进本地 `conflict` 表，冲突刚产生的那一分钟内截图确实还看不到卡。
- **判据**: 判「某张卡不渲染」必须三件齐：①逐屏滚到页面底部（每屏 dump 一次、记屏号）；②本地表读数（`store.conflictCount()`）非 0；③logcat 里 `冲突镜像：服务端 N 条 / 本地 M 条` 与 ① 对得上。只拿一张首屏截图就下结论，会把「没滚到」写成缺陷。
- **证据**: `.verify/<round>-a-conflict-card.png`（394,445B，`待处理冲突（1）` + 字段级 diff 表头）、`r332u.xml`（第 3 屏 dump 命中 `待处理冲突`）、`r332s3.xml`；logcat `12-25 07:29:15 I/PjSync 冲突镜像：服务端 1 条 / 本地 1 条`；代码 `MeScreen.kt:515`。

## L-591 统计页空态「点不到」不等于「没做」—— 两个入口的触发条件是数据分布，不是 UI 路径
- **Seen**: 1×（第 333 轮孪生：想把「去记录今天 / 看孕期全部」两支 Not run 清零）
- **状态**: 观察（两支维持 Not run，已写明造现场办法）
- **症状**: 统计页四档时段胶囊（近7天 / 近30天 / 近90天 / 孕期全部）挨个点了一遍，任何一档都不出「该时段暂无记录」空态，更看不到「去记录今天 / 看孕期全部」两个入口；按「页面缺态」直觉会判缺陷或死代码。
- **根因**: `StatsScreen.kt:583` 的空态前提是 `state != StatsState.Ready || (metrics.isEmpty() && summaries.isEmpty())`，`:643/:651` 的二选一还要求 `period != StatsPeriod.ALL && allDaily.isNotEmpty()` ⇒ ①「看孕期全部」需要「当前时段空 且 全孕期有记录」（库里必须有 90 天以前的记录）；②「去记录今天」要求 `allDaily` 为空（全库零 `daily_record`）。当前库只有 12/24、12/25 两天记录，近 7 / 30 / 90 三档都非空、ALL 永远不空，所以两支在本数据态不可达；而正式包 `run-as` 不可用，也造不出「只有 90 天前记录」的库。
- **判据**: ①判空态「做没做」看代码分支 + 造稀数据库（debug 包 `run-as` 塞一行 90 天前的 `daily_record`），不看当前数据集点不到；②结论只能写成「本数据态不可达（附造现场办法）」，不能写「未实现 / 不渲染」；③空态三档要分开造：ProfileMissing（干净 AVD 首启）、LoadFailed（库损坏或行解密失败）、真空态（时段空但全孕期有）。
- **证据**: .verify/<round>c.xml（四档胶囊全在 + 「最近 30 天 · 有记录 2 天（12/24 ~ 12/25）」，无空态节点）；代码 ui\StatsScreen.kt:583 / 601 / 643 / 651 / 664；README 第 333 轮 §C（造现场办法）。

## L-592 系统夜间模式 ≠ App 深色 —— App「主题」是本地三档偏好，选「浅色」时 `cmd uimode night yes` 界面不变
- **Seen**: 1×（第 333 轮孪生：验「深色跟随系统」）
- **状态**: 观察（无代码改动；验收步骤已写清）
- **症状**: 先跑 `adb shell cmd uimode night yes`（`ui_night_mode=1`），截首页看是浅色底（蓝渐变卡 + 白卡 + 白底），差点判「深色没做好」或「已切深色」；把设置页「外观·主题」切到「跟随系统」后，同一 night 状态下界面立刻转深色。
- **根因**: App 的主题是本地三档偏好（浅色 / 深色 / 跟随系统，存 prefs，见设置页「外观·主题」），而 `cmd uimode night` 只改系统 uiMode 配置位；只有偏好为「跟随系统」时 App 才读 isSystemInDarkTheme() 走 Theme.kt 深色令牌，选「浅色 / 深色」时系统开关不生效 —— 这是设计，不是缺陷。
- **判据**: ①验深色先确认主题档位（dump 三档 chip 的 selected 态，或干脆切到「跟随系统」）；②只切系统开关就下结论 = 验的是系统，不是 App；③复原要两侧都回（`cmd uimode night no` + 主题回「浅色」），否则下次截图基线不一致。
- **证据**: .verify/<round>-a-home-dark.png（500,404B，night=yes 下的浅色首页 = 误判现场）、r333-i-dark-follow2.png（258,080B，主题=跟随系统 后的深色设置页）、r333-k-settings-dark2-sync.png（305,128B，深色同步卡）、r333-n-restored-light3.png（276,019B，复原）；dump r333j.xml / r333p.xml（三档 chip 坐标 x 150-237 / 324-411 / 498-672）。
## L-593 点「用手机那份」按中的是哪张卡，只能以服务端 `resolved_at` 复盘 —— dump 顺序不等于点击命中
- **Seen**: 1×（第 334 轮主线：冲突解答闭环真跑）
- **状态**: 观察（无代码改动；取证口径已改）
- **症状**: 设置页同时挂着两张同一行（`dy-4c57bedd…`）的冲突卡，按 dump 顺序第一张「用手机那份」在 `[180,285][393,346]`、第二张在 `[180,1063][393,1124]`；按坐标点第二张（`286,1093`）。服务端结果却是**较早**那条 `f6150119…` 被解决：`diary_entry` 内容变成 `<p>r271_second_draftR330D</p>`（较早那卡的手机版），而本轮新造的 `R334CARD` 版那条 `eefa15af…` 仍开。
- **根因**: 未定位到确切原因（待查）。已排除的两点：①`ConflictItem` 按钮把 `c.id` 原样传给 `resolveConflict`，不存在「点 A 解 B」的串线；②坐标确实落在第二张按钮的 bounds 内。可疑方向：两张同行卡渲染顺序受 `replaceConflicts` 重排影响（解答开始后列表会先刷新一次镜像），dump 与点击之间页面已重排，于是「dump 里位置」与「点击那一刻位置」不是同一帧。
- **判据**: ①冲突解答取证**一律以服务端为准**：`sync_conflict.resolved_at` + 该行 `updated_at` / 内容，加 `sync_receipt` 有没有变；②不要写「我点的是第 N 张卡」这种无法自证的句子；③同一行挂两张冲突卡时，先解决较早那条再谈新的（否则永远差一条）。
- **证据**: `.verify/<round>-a-conflict-cards.png`（419,735B，两张同行卡 + 字段级 diff）、`r334g.xml`（两卡按钮 bounds）、`r334-srv1.db`（冲突 2：`f6150119…` + `eefa15af…`）、`r334-srv2.db`（未解决仅剩 `eefa15af…`、`dy-4c57bedd` 内容 `R330D`、`updated_at 09:22:52`、`sync_receipt 575`）。

## L-594 撞冲突那一秒会打两行「冲突镜像」—— `本地 1 条` 是中间态，不是不一致
- **Seen**: 1×（第 334 轮主线：push 内刷镜像上线后的首跑）
- **状态**: 观察（行为正确，只影响读日志）
- **症状**: 09:21:18 保存日记撞冲突，日志连续两行：`09:21:18.920 冲突镜像：服务端 2 条 / 本地 1 条`、`09:21:19.090 冲突镜像：服务端 2 条 / 本地 2 条`，间隔 0.17s，然后才是 `round done`。第 285 轮那条「服务端 0 条但本地还挂着」的 mismatch 警告没有出现，但「本地 1」看着像漏了一条。
- **根因**: 现在有两条独立协程都会刷镜像 —— ①`pushAllInner` 撞冲突后 `refreshConflictsAsync()`（新增）；②`runSync` 末尾那次 `refreshConflicts()`。①那一拍读到的是 `store.replaceConflicts` 之前的旧本地表（1 条），②那拍写入后才变 2 条。两拍之间天然存在窗口。
- **判据**: 看到连续两行「冲突镜像」属正常；判「镜像漏条」要看**最后一拍**（离 `round done` 最近的那行）与 `store.conflictCount()`、服务端未解决条数三者是否一致；只有三者对不上才是缺陷。
- **证据**: `logcat --pid=10363`（09:21:18.920 / 09:21:19.090 / 09:21:19.141 三行原话）、`.verify/<round>-srv1.db`（未解决冲突 2）、`.verify/<round>-a-conflict-cards.png`（两张卡）。
## L-595 「连接超时：局域网和组网都没连上」在服务端进程已死时同样出现 —— 判客户端网络缺陷前先验「服务端活着」
- **Seen**: 1×（第 335 轮孪生：模拟器冷启后补推连报 6 轮）
- **状态**: 观察（无代码改动；排查口径已改，写进 README 第 335 轮 §B）
- **症状**: 模拟器冷启后 App 连着 6 轮 `round done … err=连接超时：局域网和组网都没连上`（10:24:51 / 10:25:07 / 10:25:23 / 10:25:39 / 10:25:55 / 10:26:11，退避 5s → 15s → 45s）。第一反应是「网络由断到通触发点坏了」或「冷启时网络没起来」，但 `adb shell ping 10.0.2.2` 是通的。真实原因：隔离服务端进程 PID <pid> 已经消失、`7801` 无监听；同一批阵亡的还有 adb server 与模拟器进程（`emulator/qemu-system-x86_64` 全部不在进程表里）。
- **根因**: 客户端这条文案是「TCP 连不上」的统一兜底（`局域网和组网都没连上`），它分不清「设备没网」「宿主侧没人监听」「服务端进程死了」三种完全不同的故障；本轮三者里只有第三项成立，所以文案把排查方向直接带偏。
- **判据**: 出现这条文案先在**宿主**上验三层，三层都过才把矛头指向客户端网络层：①`Get-Process -Id <srvpid>` 还在不在；②`Get-NetTCPConnection -LocalPort 7801 -State Listen` 有无监听；③未签名 `GET http://127.0.0.1:7801/api/v1/sync/pull` 是否回 **401**（回 401 才等于「服务端活着且鉴权在岗」）。
- **证据**: 进程表无 59788 + `Invoke-WebRequest` 报「目标计算机积极拒绝」+ logcat 六行原话；按模板重起服务端（新 PID <pid>、未签名 pull 401）后，**同一客户端无任何人工点按**，下一轮 `10:26:20.861 冲突镜像：服务端 1 条 / 本地 1 条` / `10:26:20.870 round done: pushed=0 pulled=0 err=null`。
## L-596 API 35 上 `MEDIA_SCANNER_SCAN_FILE` 静默失效 —— 给模拟器造「能选的图」必须用 `content call … scan_file`
- **Seen**: 1×（第 335 轮孪生：相册上传造测试图）
- **状态**: 观察（无代码改动；造现场手法已固化到 README 第 335 轮 §C）
- **症状**: `adb push` 到 `/sdcard/Pictures/r335-photo.jpg` 后再跑 `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/r335-photo.jpg`，返回 `Broadcast completed: result=0` 看着成功；但 `content query content://media/external/images/media` 里查不到这张图，系统 Photo Picker（`GET_CONTENT image/*` 在 API 34+ 会转到 `com.google.android.photopicker`）里也完全看不到它 ⇒ 相册上传第一步就卡死。
- **根因**: Android 11+ 起 MediaProvider 不再接受第三方（含 shell 广播）的扫描请求，`MEDIA_SCANNER_SCAN_FILE` 这层兼容壳只剩「广播投递成功」的假象；文件在磁盘上存在 ≠ MediaStore 里有这一行，而 Photo Picker 读的是 MediaStore。
- **判据**: 造图后必须**回查**入库：`content query --uri content://media/external/images/media --projection _id:_display_name:relative_path` 里要出现该文件名。有效手法是 `adb shell content call --uri content://media --method scan_file --arg /sdcard/Pictures/x.jpg`（返回 `Bundle[{android.intent.extra.STREAM=…}]`，本轮拿到 `_id=3088`）。另：`content query --where` 里带空格会被 shell 切词（`java.lang.ArgumentException: Invalid token r335`），查就全表 + 本地筛。
- **证据**: `.verify/<round>-c-syspicker.png`（1,251,144B，Picker 首图即测试图）、`.verify/<round>-photo.jpg`（27,276B）、MediaStore 行 `_id=3088 r335-photo.jpg relative_path=Pictures/`。

## L-597 APK 里的 dex 是压缩的 —— 按 UTF-8 直接扫 apk 字节找不到新代码串，会误判「release 没编进去」
- **Seen**: 1×（第 336 轮：密钥轮换改完 `assembleRelease` 后核对包内新代码）
- **状态**: 已收口（判据改为「解 dex 再搜」，已写进本轮 README）
- **症状**: 四个 ABI 包的字节数与 R334 那批**完全相同**（arm64 35,215,473 / armeabi 34,395,245 / x86_64 36,880,683 / x86 34,528,693），`[IO.File]::ReadAllBytes($apk)` 直接做 UTF-8 搜 `enc_kek_rotate_v1` / `pj_local_kek_v2` **一条都找不到** ⇒ 看起来像「这次改的代码没进包」，可文件时间戳确实更新到 `19:51:59`，两件事互相矛盾。
- **根因**: APK 是 zip，`classes*.dex` 在里面**压缩存储**，拿原始字节做 UTF-8 扫描只在压缩流上乱撞，必然找不到明文常量；DEX 的 `string_data` 本身也是 MUTF-8 编码。这跟「包里到底有没有这段代码」无关。
- **判据**: 把 APK 当 zip 打开、取出 `classes*.dex` **解出来再**搜明文串；命中 `enc_kek_rotate_v1`、`pj_local_kek_v2`、`密钥轮换 1` 三条才算进包。（本机只有 SDK build-tools，用 zip 解出来直接搜最快；`apkanalyzer dex packages` 亦可）
- **证据**: `.verify/<round>-dex\classes2.dex`（解 zip 后的 dex）UTF-8 命中上述三串；同批 APK 扫原始字节命中 0 条。随后 `apksigner` 重签、`install -r` Success、冷启只有 `MY_PACKAGE_REPLACED` 补推且无轮换日志（标记已 done，幂等）。

## L-598 对话框有输入框时软键盘一弹底部「保存」被顶出视口 —— dump 里连节点都没有，照旧坐标点等于点空
- **Seen**: 1×（第 336 轮：用药方案「添加方案 / 编辑方案」弹窗）
- **状态**: 已收口（先收键盘再取 bounds）
- **症状**: 名称填 `R336DOSE`、剂量填 `2tabs` 后点「保存」（坐标 `1200 2877` 上轮还有效）无反应：弹窗仍在、无 toast、服务端 `dose_plan` 仍 2；`uiautomator dump` 的 XML 尾部直接截在「起止孕周」，`text="保存"` 一个节点都没有。
- **根因**: `Dialog` 内容按视口排布，软键盘占掉下半屏后 Compose 把按钮移出可见区；`uiautomator dump` **只吐当前视口节点**，所以「找不到按钮」不是没渲染而是滚出去了，此时 `input tap` 打在旧坐标落到键盘/空白上。
- **判据**: `dumpsys input_method` 里 `mInputShown=true` 且 dump 无底部按钮节点 ⇒ 键盘在。用 `input keyevent 4` 收键盘（**不是** `111`：ESC 对 Compose 对话窗实测收不掉）→ 重新 dump 拿到新 bounds（键盘态 `保存 [1160,2845][1242,2910]`，收键盘后编辑弹窗整体上移到 `[1160,2605][1242,2670]`）→ 再点即生效。
- **证据**: `.verify/<round>k.xml`（键盘在、无保存节点）→ `r336l.xml`（收键盘后有节点）→ 点 `1200 2877` 后 `r336m.xml` 页面出现 `R336DOSE` 卡、服务端新行 `dp-54ce873c-840c-4381-bb7e-36ae28318748`；`r336p.xml` 证明编辑弹窗同一坑。

## L-599 `adb shell run-as … cp` 混在多条命令里会卡「等待用户授权超时」 —— 拆成单条、并把整句包进引号
- **Seen**: 1×（第 337 轮孪生：把构造好的库覆盖回 App 私有目录）
- **状态**: 已收口（拆单条 + 引号包整句后一次通过）
- **症状**: `adb push` 到 `/data/local/tmp` 成功，但把 `adb shell run-as <pkg> cp … databases/pregnancyjournal.db` 与 `am force-stop`、`logcat -c`、`run-as rm` 串在同一个 PowerShell 调用里时，整条命令返回 **「等待用户授权超时」**（没有任何输出、exit 非 0），重跑同样失败；而单独跑 `run-as ls`、`am force-stop` 都正常。
- **根因**: 工具侧对「一次调用里同时出现设备写操作（cp/rm 到 App 私有目录）」的批处理会走权限确认，确认框没人点就超时；命令本身没有语法问题 —— 把写操作单独成一条调用、并把 `run-as … cp …` 整句用双引号包起来交给 `adb shell`（`& $adb shell "run-as pkg cp A B"`）即可绕过确认，实测直接成功。
- **判据**: 看见「等待用户授权超时」且上一次同款命令成功过，先怀疑**批处理里夹了设备写操作**，不要怀疑 adb 或设备；拆条后 `run-as ls -l databases` 能列出新文件的 mtime 即证覆盖生效。
- **证据**: 失败调用（push+cp+rm+force-stop+logcat 串一条）→ 超时；拆条后 `push` 单独成功（147,456B）、`shell "run-as pkg cp …"` 成功、`ls -l databases` 回 `147456 2026-12-25 13:34 pregnancyjournal.db`。

## L-600 想用「改 prefs 指向桩端」造服务端现场，只改 `base_url` 不够：三条候选 + absorb 会把它改回去

- **Seen**: 1×（R338，2026-12-25 22:06–22:20，模拟器 + debug-resigned 包）
- **状态**: 观察中（机制已核实、修法已验证；未硬化成流程，因为它是「造现场的手法」而不是产品缺陷）
- **症状**: `run-as` 把 `shared_prefs/pj_prefs.xml` 的 `base_url` 改成 `http://10.0.2.2:7802`（桩）、`am force-stop` 后冷启，桩日志一行都没有，请求照旧打到 7801；跑完 prefs 里 `last_good_base` 甚至被写回 `http://100.64.7.5:7801`，看着像「改了没生效」。
- **根因**: 两处叠加。①`Endpoints.candidates()`（`net\Endpoints.kt:147`）的候选顺序是 `lan_base` → `tailnet_base` → 手填 `base_url`，只改 `base_url` 等于把新地址排到最后，前面两条（本机 0.0.0.0 绑定的真服务端）先连上了。②`needsRefresh()`（`:81`）在 `endpointsAt` 超 6 小时时触发 `absorb()`（`:98`），把服务端 `/sync/state` 的 endpoints 写回 `lan_base`/`tailnet_base`；`markSuccess()`（`:230`）再把实际连通地址写进 `last_good_base`。所以「改一条、跑一趟」会被覆盖回原样。
- **判据**: ①桩日志（`r338-mock.log`）有没有 `hit`/`fwd` 行 —— 有才证明请求真到了桩；②`run-as cat shared_prefs/pj_prefs.xml` 冷启前后各取一次，看四条地址与 `endpoints_at`。只改 `base_url` 时桩日志为空、`prefs` 里 `last_good_base` 变成 7801 那条真地址，就是本症状。
- **修法**: `base_url`／`lan_base`／`tailnet_base`／`last_good_base` **四条全指桩端**，并把 `endpoints_at` 写成「当前**设备**毫秒」（`adb shell date +%s` × 1000）。注意写成未来值也不行 —— `needsRefresh()` 里 `age < 0` 同样判「要刷新」。改完 `am force-stop` → `run-as cp` → 冷启。
- **证据**: `.verify/<round>t-mock1001.js`、`.verify/<round>-prefs-before.xml` / `r338-prefs-all7802.xml` / `r338-prefs-live2.xml`、`.verify/<round>-mock.log`（`[14:09:13.179] hit1001 GET /api/v1/sync/conflicts`）、logcat `12-25 14:09:12.992 W PjSync: 刷新冲突列表失败：ApiException`。


## L-601 「清空某字段」验不到时，先怀疑两件事：键盘没删干净，或服务端收到的是空串而不是 NULL

- **Seen**: 1×（R339，2026-12-25 22:27–23:20，debug-resigned 包 + 隔离服务端）
- **状态**: 观察中（口径已钉死：空串即清空、界面按 `isNullOrBlank` 判；未硬化，原因是还没在正式包与网页端交叉复核）
- **症状**: 第 326 轮想验相册「留空 = 清空描述」：dump 里描述框看着空了、保存后服务端仍是旧值 `r326note`（`updated_at` 也没动），看着像「清空不生效」。
- **根因**: 两件事叠在一起。①`adb input keyevent 123 + DEL×N` 清不掉 Compose 的 `TextFieldValue`（L-577 同族），界面空了、提交上去的还是老值；②服务端 `PUT /photos/:id` 收到 `note:""` 时落的是**空字符串**、不是 SQL `NULL`，所以「按 `IS NULL` 查」永远查不到「已清空」那一行。
- **判据**: 清空后回读三点：①dump 里该字段的文本节点消失；②服务端 `SELECT` 回空串且 `updated_at` 顶新；③客户端 `sync_row` 同行 `server_updated_at` 等于服务端那个时刻、`dirty 0`、payload 里该字段变成 `enc1:` 短密文。三者齐了才算「清空生效」。
- **修法**: 别跟键盘较劲 —— 给字段加一个能按的「清空」（`OutlinedTextField.trailingIcon` 里的 `TextButton`，有内容才出现），并写明「留空保存 = 清掉这条描述」。自动验证改点这个按钮，不赌「删干净没有」。
- **证据**: `.verify/<round>g.xml`（描述文本节点与「清空」按钮双双消失）、`.verify/<round>-f-note-cleared.png`、`.verify/<round>h.xml`（相册卡 `r326note` 命中 0）、`.verify/<round>-srv1.db`（`3a409e3e…` note 空串 / `updated_at 2026-12-25 14:32:00`）、`.verify/<round>-client-db.db`（同行 `server_updated_at 14:32:00 / dirty 0 / key_version 2`）。
## L-602 取 App 私有库别用 PowerShell 的 > 重定向：会多出字节、文件非页对齐，sql.js 直接报 malformed database schema
- **Seen**: 1×（R340 孪生，2026-12-25 22:40，模拟器 + debug-resigned 包）
- **状态**: 已收口（改 cmd /c 重定向后一次通过；仍未硬化成脚本，因为只是取证手法）
- **症状**: 与截图同款写法取库：`& $adb -s emulator-5554 shell run-as com.xiaoke799.pregnancyjournal cat databases/pregnancyjournal.db > .verify\x.db`，得到 151,653B；`node .verify/<round>q.js` 读它报 Error: malformed database schema (?)，而同一个脚本读 R339 留下的 151,552B 旧件正常 —— 看着像「库真坏了」。
- **根因**: 设备上 `run-as ls -l` 明确是 151,552B，抓下来的却是 151,653B（+101）。SQLite 页 4096B，合法库文件长度必是 4096 的整数倍；151,653 不是 → 抓取过程追加或替换了字节（PowerShell 把原生命令 stdout 当文本流再写文件，二进制里非法 UTF-8 序列被替换成多字节字符，长度就漂）。同样的写法在 R339 侥幸没漂，所以「以前这样取过没问题」不成立。
- **判据**: 抓完立刻看两个数：①文件长度能否被 4096 整除；②设备上 `run-as ls -l databases` 的大小。两者不等就是抓取坏了，别怀疑库。
- **修法**: 交给 cmd 做字节级重定向：`cmd /c "adb -s emulator-5554 exec-out run-as com.xiaoke799.pregnancyjournal cat databases/pregnancyjournal.db > 目标路径"`，抓下来与设备大小逐字节一致（151,552B）。
- **证据**: `.verify/<round>-client-2.db`（cmd 重定向，151,552B，SELECT COUNT(*) FROM sync_row 回 109）、同轮早期坏件（151,653B，同一条 SQL 报 malformed database schema）、设备侧 ls -l 输出 151552。

## L-603 往 App 私有目录写库别用 stdin 流式 cat 重定向：只写进去 16 KB，把库写成残件、App 直接走「库损坏」抢救并重建
- **Seen**: 1×（R340 孪生，2026-12-25 22:41）
- **状态**: 已收口（改用 push /data/local/tmp + run-as cp 后逐字节正确）
- **症状**: 用 Start-Process 把本地 151,552B 的库经 stdin 喂给 `adb shell run-as com.xiaoke799.pregnancyjournal sh -c "cat > databases/pregnancyjournal.db"`（-RedirectStandardInput 指本地件），命令 exit=0，但 `run-as ls -l databases` 显示库只有 **16,296B**；随后冷启 App，logcat 出现 `W PjCrypto: 库损坏后救回 outbox 1 条`，库被重建为 53,248B、sync_row 109 行全空（镜像没了，只保住了 1 条 outbox op）。
- **根因**: 这条路径 stdin 没被完整喂进去 —— adb 进程在设备侧 cat 还没读完时就退出了（exit=0 只代表 adb 自己退出），cat 拿到提前关闭的管道，只写出前 16 KB 左右；SQLite 主文件被截断成非法长度，下次打开判损坏，走抢救分支（救 outbox、删库重建）。
- **判据**: 写完必须复核**设备上**的大小（`run-as ls -l databases` 应等于本地件字节数，且是 4096 整数倍）；出现「库损坏后救回 N 条」日志即证写坏。别拿 exit=0 当成功。
- **修法**: ①先 am force-stop；②`adb push 本地库 /data/local/tmp/x.db` + `chmod 644`；③`adb shell "run-as com.xiaoke799.pregnancyjournal cp /data/local/tmp/x.db databases/pregnancyjournal.db"`；④`run-as ls -l` 复核大小。这条是文件到文件复制，没有 stdio 管道。写坏时手边必须留原件（本轮 `r340-client-2.db` 就是靠它一次 cp 复原的）。
- **证据**: `.verify/<round>-client-inject.db`（151,552B，本地）、写回后 ls -l 16,296B、logcat `12-25 14:41:39.699 W PjCrypto: 库损坏后救回 outbox 1 条`、重建后库 53,248B；cp 复原后 ls -l 151,552B 且 sync_row 109 行回来。


## L-604 别在命令里直接写带中文和 `<node .../>` 的正则去解析 uiautomator dump：二次解析必炸，改用 .ps1 脚本传参
- **Seen**: 2×（R340、R341，2026-12-25 22:43 / 23:14，Windows + pwsh）
- **状态**: 已收口（统一改成「Write 出 `.verify\rXXX-parse.ps1`，再 `pwsh -NoProfile -File` 传 -fp/-pat」）
- **症状**: 想从 dump 里挑按钮 bounds，直接在 PowerShell 命令里写 `[regex]::Matches($t,'text="(标记完成|✓ 已完成)"[^>]*bounds="([^"]*)"')`：第一次报 Invalid pattern（`+ 添加自定义` 里的 `+` 变成量词），第二次报 Array index expression is missing / Missing closing ) —— 全是语法错，不是数据错。
- **根因**: 这条命令要经过「外层脚本拼装 → ScriptBlock::Create → 再执行」几层，中文、双引号、尖括号、`+`、`|` 在每一层都会被重新解释一次；层与层之间不保证原样传递（本轮改法前，连 `+ 添加自定义` 这种正常文案都能把正则拆坏）。
- **判据**: 命令里同时出现「中文 + 引号 + 正则元字符」时，先在本地 .ps1 里跑同一条语句；能跑通再考虑内联，否则一律走脚本文件。
- **修法**: 用 Write 落一个解析脚本（逐个 `<node .../>` 拆开，再逐节点取 text/bounds/clickable，比一条大正则稳）；调用时只传 `-fp` 与 `-pat`，中文 pattern 由参数带入，不参与命令解析。
- **证据**: `.verify/<round>-parse.ps1`（逐节点解析，本轮所有 bounds 都出自它：产检「标记完成」`[1026,1948][1284,2092]`、三颗导出 pill 各 144px 高）；改法前的两次报错原文留在 R341 会话日志里。

## L-605 用 Edit 整块替换 Compose 代码时，new_string 只写到开括号会把函数体吃掉；替换完必须读回那一段再编译
- **Seen**: 1×（R341，2026-12-25 23:26，`ReminderBoard.kt` 的 `SmallField`）
- **状态**: 已收口（读回发现断口后一次补回，编译 33s 通过）
- **症状**: 把 `Surface(...) { Row { Text... } }` 换成「外层 48dp Box + 内层 Surface + Row」时，old_string 覆盖了整段（含 Text/✕/三层收尾括号），new_string 只写到 `Row(...) {`。结果函数体被截掉：`SmallField` 没有闭合括号，紧跟着就是 `@Composable private fun TodoRow`。
- **根因**: 整块替换时把「新结构的开头」当成了「新结构的全部」——只想着外层多套一层，忘了内层原来的内容还得原样搬进去；Edit 只做机械字符串替换，不会替你补回被 old_string 吃掉的部分。
- **判据**: 替换后立刻 Read 那段 20 行：①闭合括号数与开括号是否配平；②下一个 `@Composable` 前是否有空行与 `}`；③紧接着编译（本轮 33s 就能验，别拖到装机才发现）。
- **修法**: 整块替换的 new_string 必须写到「与原块同层级的收尾」为止；只改外层结构时，把内层原文原样复制进 new_string，宁可长一点。写完 Read 回读，括号配平再往下走。
- **证据**: `ui\ReminderBoard.kt` `SmallField`（现在外层 `Box(modifier.heightIn(min = 48.dp).clickable(onClick = onOpen))`、内层 28dp `Surface`，`:app:assembleDebug` BUILD SUCCESSFUL in 33s）。
## L-606 造「真读超时」用挂起桩；判据是命中间隔恰好等于客户端 readTimeout
- **Seen**: 1×（孪生 R342，2026-12-25 15:37，`checklist_item` 勾选 + `POST /sync/push`）
- **状态**: 硬化（手法可复用，本轮已闭环）
- **症状**: 想测「弱网超时」档，关服务端只能测到 connection refused（`FailKind.Offline`），测不到「连上了但一直不回包」这一档；Windows 宿主上也没有 `tc`/`netem`。
- **根因**: 超时档的触发条件是「TCP 已建立 + 服务端不吐字节」，只有让服务端主动挂住才能造出来；拒绝连接、回 500、回 4xx 都是另一档。
- **判据**: 桩日志里同一路径的命中时刻间隔 == 客户端 readTimeout（本轮 push 是 `30_000`，实测 `15:37:36.32 → 15:38:06.35 → 15:38:36.38`，恒 30.0s）；同时 UI「网络失败」计数在涨、「签名被拒」不动 —— 前者证网络、后者证签名没坏。
- **修法**: 起 `.verify/<round>-hang7802.js`：`http.createServer` 读完 body 后**永不 `res.end()`**，每命中写一行时间戳到 `r342-hang.log`；App prefs 的 `base_url`/`lan_base`/`tailnet_base`/`last_good_base` 四条全指该端口，`endpoints_at` 写设备毫秒。
- **证据**: `.verify/<round>-hang7802.js`、`r342-hang.log`（6 次 push 命中、间隔恒 30.0s）、`r342-client-1.db`（`outbox 1 / state=pending`、`dirty=1`）、`r342-c-settings-hang.png`。

## L-607 四条候选地址全指向挂起端点时，一轮同步要逐个吃超时（约 2 分钟），且不给终态结论
- **Seen**: 1×（孪生 R342，2026-12-25 15:37–15:40，设置页同步卡）
- **状态**: 观察（口径未拍板，本轮只取证不改码）
- **症状**: 候选池四条地址全挂时，UI 长期停在「正在同步…」；自动重试计数 2/3 → 3/3 → 消失后仍写「正在同步…」，始终不见「网络无响应」这类终态红字。
- **根因**: 每个候选各自吃一次 30s readTimeout 才轮到下一个（4 候选 ≈ 120s/attempt），而终态文案挂在「三次重试用完」这个条件上 —— 条件与「每个候选都超时」不是同一件事。
- **判据**: 桩日志里 `POST /sync/push` 连续 6 次命中、间隔恒 30.0s，而同屏 UI 只有「正在同步…」+ 重试计数，没有结论行，即判「无终态」。
- **修法（候选，待拍板）**: 所有候选都超时后提前收口，给「NAS 无响应（已试 4 个地址）」；或给一个 attempt 定总时长预算。
- **证据**: `r342-hang.log`（6 次 push）、`r342-e-settings-final400.png`（第 3/3 用完仍「正在同步…」）。

## L-608 往弹窗里「加一行」前先想清楚顶掉的是哪一行：红字放主按钮上方，会把主按钮顶出 heightIn(max=620.dp) 的可视区

- **Seen**: 1×（R343 主线，2026-12-26 00:16，`AlbumScreen.EditDialog` 相册编辑弹窗）
- **状态**: 已收口（红字改到按钮下方 + `LaunchedEffect` 滚到底，实测同屏可见）
- **症状**: 相册编辑弹窗加「保存失败红字」时先放在按钮行**上方**，离线点保存后红字出现、弹窗底边正好收在红字下面 —— 「取消 / 保存」整行被挤到滚动区外，用户看到红字却按不到「保存」，再点一次都无从下手。
- **根因**: 弹窗内容用 `Column(...heightIn(max = 620.dp).verticalScroll(...))`，可视高度是硬上限；内容本来已接近满高，任何新增行都会把**最后一行**（这里是按钮行）推出视口，而不是像无上限布局那样让弹窗长高。
- **判据**: 改完在同一屏截图里同时能看到「主按钮」与「新增的那行」；只有一行可见即为破。dump 只能当辅助（它不报视口外节点，看 dump 会误以为按钮还在原地）。
- **修法**: 新增的行放在主按钮**下方**，让按钮保持原位置；再给 `Column` 的 `scrollState` 加 `LaunchedEffect(状态) { delay(60); animateScrollTo(maxValue) }`，状态一出现就滚到底，按钮与红字同屏。
- **证据**: 第一版 `.verify/<round>-e-dialog-fail.png`（红字 `[281,2319][1063,2467]`、按钮被顶出）；第二版 `.verify/<round>-j-fail-visible.png`（按钮 `[281,2087][657,2231]` / `[687,2087][1063,2231]`、红字 `[281,2261][1063,2409]` 同屏）。

## L-609 `uiautomator dump` 只报视口内节点：红字在滚动区外时 dump 与改动前逐字节相同，会被误判成「点了没反应」

- **Seen**: 1×（R343 主线，2026-12-26 00:19，相册编辑弹窗断网保存）
- **状态**: 已收口（判据改成「截图 + 先滚到底再 dump」）
- **症状**: 断网点「保存」后连续 dump 三次，`r343i/r343k/r343m.xml` 全是 18,236B、与点击前一字不差，按钮文本也还是「保存」而不是「保存中…」—— 一度怀疑 `input tap` 没点到按钮；截一张图才看到底部 toast「没连上 NAS…」，说明请求真发了、也真失败了。
- **根因**: 那时红字被摆在按钮下方、落在 `heightIn(max=620.dp)` 的滚动区外，`uiautomator` 不把视口外节点写进 dump；而 toast 本身不进 dump。于是「状态确实变了」但 dump 一份都没变，误判链路完整成立。
- **判据**: ①同一操作前后 dump **字节数完全相同**时，先截一张图再下结论；②要看某行文字是否渲染，先把它滚进视口（或改布局）再 dump；③toast 只能靠连拍截图（0.2–0.3s 间隔）。
- **修法**: 排查「点了没反应」三步：截图（人眼）→ 看 logcat / 桩日志（请求发没发）→ 滚到底后 dump（文字在不在）。别只用 dump 一个信号。
- **证据**: `.verify/<round>i.xml` / `r343k.xml` / `r343m.xml`（三份 18,236B 全等）、`.verify/<round>-i-tapcheck.png`（截图里 toast 原话「没连上 NAS（没网或设备不在线）—— 这次改动没保存…」）、加 `animateScrollTo(maxValue)` 后 `.verify/<round>o.xml` 命中红字节点 `[281,2261][1063,2409]`。

## L-610 穿过两层 shell 的 `for i in …` 会把 `$i` 展开成空：13 次 dd 全写进同一个 `pjbig_.jpg`，du 只涨 20 MB

- **Seen**: 1×（R344 孪生轮，2026-12-26 00:36，造「图片缓存超 250 MB」现场往 `cache/photos` 灌文件）
- **状态**: 已收口（改成在 PowerShell 侧拼显式文件名串，14 个文件一次灌满 281 MB）
- **症状**: `adb shell 'run-as pkg sh -c "for i in 1 2 …; do dd if=/dev/zero of=cache/photos/pjbig_$i.jpg bs=1048576 count=20; done"'` 回显 13 行「20971520 bytes copied」，可 `du -sm cache/photos` 只涨 20 MB、`ls | grep pjbig` 只有 `pjbig_.jpg` 与 `pjbig_1.jpg` —— 每次 dd 都写同一个文件，后一次覆盖前一次。
- **根因**: 这条命令要过两层 shell。`adb shell <str>` 先由**设备侧**那一层解析，`sh -c "…"` 的双引号在设备 shell 里就被当成引号处理，`$i` 在那时**已经被展开**（外层没有 `i`，于是变成空串）；等到 `sh -c` 里跑循环时，文件名早已固定成 `pjbig_.jpg`。
- **判据**: 命令回显的「copied」行数与 `du -sm` 的增量对不上（13 行 × 20 MB 应涨 260 MB，实际只涨 20 MB）就说明变量没生效；用 `ls | wc -l` 数一下真实文件数比看回显可靠。
- **修法**: 别让循环穿过双引号 —— 在 PowerShell 里把文件名显式拼成一串语句：`$cmds=($names | % { "dd if=/dev/zero of=$_ bs=1048576 count=20 2>/dev/null" }) -join '; '`，整串仍走 `run-as pkg sh -c "<cmds>"` 但不含任何变量。
- **证据**: 失败态 `ls -l cache/photos | grep pjbig` → 只有 `pjbig_.jpg`（20,971,520B）、`du` 41 MB；改法后 `ls | grep -c pjbig` → **14**、`du -sm` → **281**，设置页随即出现「已超水位：图片缓存 280.0 MB 超过 250 MB」（`.verify/<round>c2.xml`）。

## L-611 列表刷新无条件回写服务端快照，把本地未提交改动连 op 一起盖掉：表若在 ORPHAN_SKIP_TABLES 里，改动永久丢失

- **Seen**: 1×（R345 主线轮，2026-12-26 01:22，相册「编辑照片信息」改走 outbox 后联网补推）
- **状态**: 已收口（`applyServerPhoto` 加 `isLocallyDirty` 守卫 + force 参数，五个调用点分两类）
- **症状**: 断网保存成立（弹窗关闭、卡片回显 `r345off`、页顶「相册 还有 1 条只在这台手机上」）；联网后 logcat `round done: pushed=0 pulled=0`，服务端 `note` 仍是空串，客户端 `outbox 0 / dirty 1`，该行 payload 变回服务端那份（825B），`meta.last_push_receipt_v1` 里 `rejected 1`。界面「待同步 1 条」永远挂着，但已经没有任何 op 可推。
- **根因**: 三条叠加。①op 因 `photo_date` 不是服务端列被 `validateOp` reject；②`SyncEngine` 对 rejected 只会 `stripAndRequeue` 剥键重排，缺日期映射就永远推不动；③**决定性的一条**：相册页每次进页 `GET /photos` 后逐行 `repo.applyServerPhoto(o)`，而它**无条件** `upsertRow(服务端快照)` + `dropPendingOps` —— 本地改动被盖、op 被删。`upsertRow(localChange=false)` 保留 `prevDirty` → 留下 `dirty=1` 且无 op 的幽灵行；`pregnancy_photo` 又在 `ORPHAN_SKIP_TABLES` 里（第 321 轮防「空壳照片」故意跳过补建），于是没有任何补建路径，改动永久丢失。
- **判据**: 「用户说改了、服务端没有、客户端 outbox 却是 0」→ 先查 `dirty=1 且无 op` 的行数（`SELECT count(*) FROM sync_row WHERE dirty=1` 与 `outbox` 行数）；两个数不等就一定有一条路径把 op 吃掉了。再看那条路径是不是「读接口回写本地」——pull 早有 `isLocallyDirty` 守卫，**自建列表刷新**常常漏抄。
- **修法**: 任何「读服务端 → 回写本地行」的入口，都先判 `isLocallyDirty(table, id)`（dirty / outbox / conflict 任一命中即跳过）；只有「我们自己这笔写操作的返回值」才允许强制覆盖，用显式 `force = true` 参数分开，别靠调用顺序或时间戳猜。
- **证据**: 失败态 `.verify/<round>-client-2.db`（`outbox 0 / dirty 1`、`3a409e3e… payload 825B`）、`.verify/<round>-f-online-synced.png`（仍显示待同步 1 条）；修后 `.verify/<round>-client-3.db`（`outbox 0 / dirty 0`、`server_updated_at 17:29:10`、回执 `applied 1 / rows 1`）、`.verify/<round>-e-online-synced.png`（冷启后卡片仍是 `r345off2`、待同步条消失）、服务端 `.verify/<round>-srv2.db`（`note = r345off2`）。

## L-612 业务字段名不是服务端列（`photo_date`）：push 会被判「未知字段」整条退回，sync 层需要受控 alias 映射 + 本地同时落真列

- **Seen**: 1×（R345 主线轮，2026-12-26 01:20，相册元信息改走 outbox 的第一次联网补推）
- **状态**: 已收口（服务端加 `CLIENT_ALIAS_COLUMNS`，`_applyUpsert` 翻译 photo_date → created_at；客户端本地 payload 也写 created_at）
- **症状**: `/sync/push` 回 `rejected: [{index:0, reason:"未知字段: photo_date"}]`，`applied 0`；同一条 op 重试永远同结果（`stripAndRequeue` 剥掉该键后再推，日期就悄悄丢了，只推上去 note）。
- **根因**: 网页 `PUT /photos/:id` 是**路由层**把 `photo_date` 映射到 `created_at` 的（`routes\photo.js` 里校验后写纯日期 `YYYY-MM-DD`，与上传路径 `effectiveDate` 同口径），而 `sync` 层只认表里的真实列，`validateOp` 拿 `keys ⊆ tableColumns` 硬校验 —— 业务字段名在同步通道里根本不存在。
- **判据**: 看见 `未知字段: X` 别急着在客户端删字段：先用 `GET /api/v1/photos` / 或直接查库确认「X 是不是根本不是列」（`pregnancy_photo` 真实列没有 `photo_date`，日期存 `created_at`）；若 X 是网页写接口的业务名，就是同步层缺映射。
- **修法**: ①服务端加一张显式 alias 表（`CLIENT_ALIAS_COLUMNS`），`validateOp` 放行、`_applyUpsert` 在 `SERVER_COLUMNS` 过滤前翻译；②只放行伪列，**不**顺手放行 `created_at` 本身（否则等于让客户端推任意创建时间）；③非法值在服务端直接抛（落 rejected 并带人话 reason）；④客户端本地 payload 同步写进真列，界面（读 `created_at`）才会当场按新日期走。
- **证据**: `.verify/<round>-date.js` —— A `applied 1` + `applied_rows[{id, updated_at:17:29:47}]`；A′ 同 op_id 重放 `duplicates 1` 且 `updated_at` 未改写；B 非法 `12/20` → `rejected / photo_date 必须是 YYYY-MM-DD`；C 清场 `applied 1`。`.verify/<round>-date2.js` 直接回读 `created_at`：`2026-12-23 → 2026-12-20 → 2026-12-23`，`note` 全程 `r345off2`。

## L-613 确认弹窗按钮坐标必须 dump 取，截图目测会点出「静默 no-op」
- **Seen**: 1× (R346，2026-12-25 设备 17:37 相册「删除」回归)
- **状态**: OPEN（护栏已齐：弹窗一律先 dump 取 bounds 再点，本轮已写进 README 第 346 轮 F 段）
- **症状**: 按 screencap 目测点 `862,1044` 想按「删除」，结果弹窗关闭、列表仍是 4 张、服务端 `pregnancy_photo` 仍 4 行、`sync_tombstone` 不动、界面无任何红字——看起来像删除功能坏了。
- **根因**: screencap 是全分辨率图（1344×2992），人眼在缩放预览上估读 y 会偏几百 px；Compose `AlertDialog` 的 scrim 点击即关闭，所以错误点击表现为「什么都没发生」，不留痕不报错，极易误判为业务失败。
- **判据**: 动作后状态不变且无提示 → 先 `uiautomator dump` 拿真实 `bounds`，用 bounds 中心点再点；禁止连续换坐标猜（每次猜都是盲写）。同轮真实 bounds：取消 `[436,1661][522,1722]`、删除 `[823,1661][909,1722]`，点 `866,1691` 才真删。
- **证据**: `.verify/<round>-d-delete-confirm.png`（弹窗现场）、`.verify/<round>-d.xml`（误点后空弹窗）、`.verify/<round>-e2.xml`（真实 bounds）、`.verify/<round>-f-deleted.png` + `.verify/<round>-srv4.db`（删除成立：photos 3、tombstone 699）。


## L-614 记录页「症状」在日历下方的长列表里：起滑点落在日历区就滑不动，必须从列表项区（y≈1700–2600）起滑
- **Seen**: 1× (R347，2026-12-25 设备 18:24 记录页回滚找「症状」行)
- **状态**: OPEN（护栏已写进 README 第 347 轮 A/D 段与本节判据）
- **症状**: 想在记录页把列表滚回「症状」行，`input swipe 660 1200 660 2400 250`（起滑点在日历/日期条一带）连打几次，`uiautomator dump` 出来的可见项一模一样（`水肿 → 三围 → 孕囊 → 宫高 …` 一格没动），像是列表卡死或 dump 缓存；换起滑点后立即生效。
- **根因**: 记录页是「日历/日期头 + 可滚列表」两段结构，日历与日期条不在可滚动容器里；手势起点落在不可滚区的命中目标上，整条 swipe 被那一段吃掉，列表容器根本没收到 scroll 事件。Compose 的 `LazyColumn` 只吃自己边界内起点的拖动，`uiautomator dump` 又只回当前 viewport，于是表现为「滑了但什么都没变」。
- **判据**: ①滑了没位移，先别怀疑 dump/列表坏了 —— 用一次 `dump` 读出**目标行/相邻行的 bounds**，确认起滑点 y 落在列表项区间内（记录页约 1700–2600）再滑；②回滚方向固定「从下往上拖」（`swipe 660 1900 660 2600 250`），下滚「从上往下推并落在列表区内」（`swipe 660 2300 660 1500 200`），每滑一格就 dump 按文本命中判位置，不按次数推算；③跨屏大跳容易越过目标行（见 L-342 / L-516），到位前先用一次约 500–700px 的小幅。
- **证据**: `.verify/<round>-i.xml`～`r347-m.xml`（起滑点 1200 的无效滑与 1800→2600 生效的对照）、`.verify/<round>-n.xml`（越过后落在三围/孕囊/宫高）、`.verify/<round>-o.xml`（小幅修正后 `症状 [192,1758][285,1830]`）、`.verify/<round>-p.xml`（按该 bounds 点开后弹窗「选择症状（可多选）」成立）。

## L-615 记录页补推之后记录项从 46 掉到 43，有值的「症状」行不再渲染（有值无入口）

- **Seen**: 1× （第 348 轮孪生，2026-12-25 18:43 设备时；隔离服务端 `.verify\nas-data`）
- **状态**: CLOSED（第 349 轮结案：**误判** —— 「症状」行一直在，只是滚出了视口；46→43 的真因是自定义记录项定义，见 L-616）
- **症状**: 同一台机、同一胎次：18:36 记录页 `显示 46 / 46 个记录项`，列表里有「症状」行（当天值 `1 项`）。18:43 一次 `pushed=1 pulled=1` 之后（并冷启动复看两次），变成 `显示 43 / 43 个记录项`，列表首行直接是「体重」，`症状 / 分泌物 / 宫颈粘液` 三行不再出现；服务端 `daily_record 2026-12-26.symptoms` 仍是 `["头痛"]`，客户端 `dirty 0 / outbox 0`。结果就是「有值但无入口」——既看不到症状，也没法从 UI 清空。
- **根因**: 未定论。两条候选：(a) 记录项清单若来自服务端（pull 把 NAS 的 43 项覆盖本地 46 项，缺的 3 项恰含症状）；(b) 清单按孕周/孕期过滤，pull 改动了孕期相关字段（台账里「本地 `is_active` 双 1 归一」那条未结）导致过滤范围变化。取证时只看了 UI 与两端库，没在代码里定位清单来源。
- **判据**: 判「是不是 pull 覆盖清单」——连续两次冷启数量不变（已复现 43），且同一天再写一个原本在 46 项里、43 项里没有的字段（如 `分泌物`）若推送成功却仍不渲染，则更偏向 (a)；反之若清掉今天这行后清单回到 46，则偏向 (b)。
- **证据**: `.verify/<round>-c-records2.png`（18:36，46/46，症状行在）、`.verify/<round>-o-listpos.png`（18:43，43/43，首行体重）、`.verify/<round>p.xml`（冷启后 dump 里 `症状` 关键字零命中）、`.verify/<round>-srv1.db`（`symptoms=["头痛"] / updated_at 18:42:14 / 同日 count=1`）、`.verify/<round>-client-3.db`（`outbox 0 / dirty 0 / server_updated_at 18:42:14`）。

## L-616 自定义记录项定义只活在内存：离线冷启归零、回网后不会自己重拉（46 → 43 的真因）

- **Seen**: 1× （第 349 轮主线，2026-12-25 设备 19:20；隔离服务端 `.verify\nas-data`）
- **状态**: CLOSED（护栏已落：定义落本机快照 + 进页面/回网重拉，`Prefs.customRecordTypesCache` / `CustomRecords.install` / `RecordsScreen` 的 `LaunchedEffect(netEpoch)`）
- **症状**: 记录页顶部计数从 `显示 46 / 46` 掉到 `显示 43 / 43`，列表首行直接是「体重」，NAS 上那三个自定义项（喝水打卡 / 胎教故事 / 宫颈粘液）一个都不显示；而服务端 `app_config.custom_record_types` 一直是 3 条、`GET /custom-record-types` 一直回 200。同一进程内切走 tab 再切回来又能回到 46/46。
- **根因**: ①计数 = 内置 43 + `RecordVisibility.extraTypes`，后者由 `CustomRecords.types` 登记；②`CustomRecords.types` 是**纯内存镜像**（定义只从 `GET /custom-record-types` 拉，失败时「保留旧列表」，冷启动时旧列表就是空的），没有任何本机落盘；③`RecordsScreen` 只在 `LaunchedEffect(Unit)` 里 force 拉一次 —— 离线冷启那一次必然失败（列表空），之后网络回来了页面不重组、不重进，就一辈子停在 43。R348 看到的「症状行消失」是叠加的误判：内置「症状」行按 `RECORD_CATEGORIES` 顺序排在第 17 位，滚到顶部时本来就不在视口里（dump 只回视口，L-609），滚回去就能看到「症状 · 1 项」。
- **判据**: ①先算账：`total = 43 + 自定义项数`，46 掉到 43 一定意味着**自定义项归零**，不是内置项被过滤（内置 43 是编译期常量，pull 改不动）；②验「行还在不在」必须**滚到该行**再 dump（`症状` 在列表中部，约第 17 行），不能用顶部一屏 dump 判「有值无入口」；③修后同一路径（飞行模式 + force-stop + 冷启 + 进记录页）应仍是 46/46 且三项可见，回网后 `logcat` 之外直接看服务端日志应出现新的 `GET /custom-record-types → 200`。
- **证据**: `.verify/<round>-e-symptom-row.png`（滚到「症状」行，右侧 `1 项` —— 有值有入口，L-615 误判的实拍）、`.verify/<round>a.xml`（修前基线 46/46）、`.verify/<round>-a-online-46.png`、`.verify/<round>-prefs.xml`（`custom_record_types_cache` 756 字节、三条定义）、`.verify/<round>-b-offline-46.png` + `.verify/<round>j.xml`（飞行模式离线冷启仍 `显示 46 / 46`，`喝水打卡 / 胎教故事 / 宫颈粘液` 三项都在）、`.verify/<round>-k.xml`（回网后仍 46/46，服务端日志新增 `GET /custom-record-types → 200` reqId 295）。


## L-617 重签后的 release APK 字节数可以和上一轮一模一样，"大小没变" 不能当 "包没换" 的判据

- **Seen**: 1× （第 350 轮孪生，2026-12-26 宿主 03:39；`app-x86_64-release.apk` 重签后 36,909,010B）
- **状态**: CLOSED（判据已写进本节，本轮已用 dex 查串核实）
- **症状**: 本轮改动落进源码后 `:app:assembleRelease` 通过（44s、8 tasks executed），`apksigner` 重签出来的 `.verify/<round>-release-signed.apk` 也是 **36,909,010 字节 —— 与上一轮 `r349-release-signed.apk` 分毫不差**。第一反应是 "装回去的是旧包、release 没吃到新代码"，很容易白跑一遍装机取证。
- **根因**: APK 是 zip 容器，`classes*.dex` / `resources.arsc` 在 4 字节对齐 + 固定压缩级别下，新增几十个字节的字符串常量经常被对齐填充吃掉；`apksigner` 只是重写 `META-INF` 签名块，不改变其它条目的解压尺寸。所以「APK 总字节数不变」在 dex 只多出几个方法/常量时是正常结果，跟包新旧无关。
- **判据**: ①判 "包里是不是新代码" 别看文件大小，**解 zip 读 `classes*.dex` 的字符串常量**（本轮 `custom_symptoms_cache` / `customSymptomsCache`：R350 包 `True`、R349 包 `False`）；②要判 "装上去的是不是新包"，看 `install -r` 返回 Success 之后的行为差异（如新增的提示文案、`run-as` 是否 `package not debuggable`），或直接比 dex 串；③只有 "大小 + dex 串 + 装机行为" 三者之一出现矛盾时，才回去查 `assembleRelease` 到底跑了没有（看 `actionable tasks: N executed` 与 `outputs\apk\release` 的 mtime）。
- **证据**: `.verify/<round>-release-signed.apk`（36,909,010B，本轮重签）与 `.verify/<round>-release-signed.apk`（36,909,010B，上一轮）字节数相同；两包 `classes*.dex` 的字符串常量扫描：`custom_symptoms_cache` 在 R350 包命中、在 R349 包不命中；装机后 `run-as com.xiaoke799.pregnancyjournal ls` 回 `package not debuggable`，正式包冷启记录页 `显示 46 / 46`（`.verify/<round>-c-release.xml`）。

## L-618 清单页勾选要按 dump 里「物品名」text 的 bounds 点行中心，点 x≈150 会命中「输入物品名称」输入框

- **Seen**: 1× （第 351 轮孪生，2026-12-26 宿主 04:18；清单页 `4/54` → 注意力想点左侧勾选框）
- **状态**: CLOSED（判据已写进本节，本轮改为按 text bounds 点 x=660 一次命中）
- **症状**: 想取消「医保卡」的勾选，按"勾选框在行首"的习惯点了 `(150,1690)`；结果屏幕没变化，却弹出软键盘、`输入物品名称` 输入框拿到焦点并把整块「产房清单」卡顶上来的绿框高亮 —— 一次误操作既没做成写动作，还挡住了半个列表。
- **根因**: 清单页每个分组下常驻一个「输入物品名称，回车或点击+添加…」输入行，它在物品列表**上方**；垂直接近时按习惯坐标（左侧、勾选框位置）会先落在输入行上。而物品行本身是**整行可点**（点行的任意位置都切勾选），并不存在一个独立的小勾选框可点。再加上记录页/清单页滚动后同一 y 坐标指向不同元素，凭上一张截图目测坐标必然过期（L-613 同族）。
- **判据**: ①做清单勾选前先 `uiautomator dump`，用 `text="<物品名>"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"` 取该行真实的 y 区间，点 **x 取屏宽中点（660）、y 取行中心**——整行可点，不要赌左侧勾选框；②点完先看顶部进度数字（`4/54`→`3/54`）是否变，变了才算写成立；③误点导致键盘弹起时，`input keyevent 4` 收键盘，再重新 dump（键盘态下 dump 的 bounds 不可信）。
- **证据**: `.verify/<round>-b-checklist-offline.png`（误点前 `4/54`、无键盘）；误点现场是聚焦输入框 + 键盘弹起（本轮未留图，日志可复现）；`.verify/<round>-b.xml` 的 `医保卡 -> 180,2507 - 1143,2570`；`.verify/<round>-c.xml` 里 `3/54`（按行中心点后写成立）；`.verify/<round>-c-offline-write.png`。

## L-619 500 桩期间页面顶部多一行错误横幅会把列表整体下移，用桩期 dump 的坐标去复原会静默 miss；且 HTTP 500 不涨 `fail:net`

- **Seen**: 1× （第 352 轮孪生，2026-12-26 宿主 04:47；500 桩下点「医保卡」取消勾选做数据复原）
- **状态**: CLOSED（判据已写进本节，本轮改为「复原前重新 dump 取坐标」一次命中）
- **症状**: 500 桩下先在清单页点了「医保卡」（`x=660,y=2673`，桩期 dump 的坐标，勾上成立、`3/54→4/54`）；恢复 7801 与桩后想点第二次把勾去掉，照旧用同一坐标点，结果**屏幕却完全没有变化**：进度还是 `4/54`、勾还在、`outbox` 仍是 0、`local_seq` 停在 13 —— 既没报错也没有任何提示，看起来像「App 吞了点按」。
- **根因**: 桩期页面顶部多一条错误横幅（`NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试` + `重试` 按钮，约 120dp 高）；恢复后横幅消失，整个列表**上移**约 120dp，原来 `y≈2673` 落到的已经不是「医保卡」那一行，而是下一分组/空白区。Compose 的 `input tap` 落在非可点区域时不会报错、也不会有日志，所以症状是「静默 no-op」（与 L-613 / L-618 同族：**任何一次界面结构变化后，旧 dump 坐标一律作废**）。
- **判据**: ①只要页面顶部的横幅/错误条/待同步条出现或消失（横幅高 ≈120dp），之前 dump 的列表坐标**全部作废**，做写动作前必须重新 `uiautomator dump` 再按 `text="<物品名>"` 的 bounds 取行中心；②点完先看顶部进度数字（`4/54`/`3/54`）有没有变，再读库确认 `local_seq` 有没有 +1、`outbox` 有没有新 op —— 三者都没变就是没点上，别猜「已在后台重试」；③判「HTTP 500 发生过没有」不能看 `meta.fail:net`：本轮 500 期间 `fail:net` 406→406 不涨（`fail:net` 只记连接异常），500 走的是 `FailKind` 的 5xx 文案分支，证据要看页面文案 + 桩日志里的 `POST /api/v1/sync/push -> 500`。
- **证据**: `.verify/<round>-d.xml`（桩期 `医保卡 -> 180,2666 - 1143,2680`，点 `660,2673` 成立）vs `.verify/<round>-g.xml`（复原期同一行已上移到 `医保卡 -> …2326…`，点 `662,2326` 才成立）；`.verify/<round>-f-restored.png`（第一次复原点击后的现场：仍 `4/54`、勾仍在）；`.verify/<round>-client-e.db`（`local_seq` 仍 13、`outbox` 0）→ `.verify/<round>-client-f.db`（真点掉后 `local_seq 14`、`server_updated_at 2026-12-25 20:41:35`）；`.verify/<round>-client-c.db` 的 `fail:net=406` 与桩日志 `POST /api/v1/sync/push -> 500` 并存，证明 500 不计入 net 计数。

## L-620 选项 chip 的 `options` 只取「清单」时，删掉定义会让已选值从弹窗里消失（有值无入口）；删除入口要做成独立弹窗，别往 chip 上挂长按

- **Seen**: 1× （第 353 轮主线，2026-12-26 宿主 05:20；记录页症状弹窗 + 自定义症状删除）
- **状态**: CLOSED（`MetricEdit.kt` 的 `options` 已并入 `symptoms` 里不在清单的值，并给「孤儿已选值」一行灰字说明；删除入口做成「管理自定义症状（N）」独立弹窗）
- **症状**: 把自定义症状 `r347xs` 从 NAS 删掉之后，症状弹窗里那个 chip 直接消失；如果当天记录里还保存着这个值（`daily_record.symptoms=["r347xs"]`），界面上就**完全看不到它**，也没法取消 —— 与 L-615「有值无入口」同型，只是这次是真事、不是误判。
- **根因**: `MultiSegmentSelector(options = SYMPTOM_OPTIONS + customSymptoms)` 只列「内置 + 清单里现存的名称」；`selected = symptoms` 里的值只要不在 `options` 里，Compose 就没有任何 chip 可以渲染。删定义、另一台手机删定义、网页端删定义三种场景都会造出这种孤儿值。
- **判据**: ①看到「某个已选值在弹窗里找不到」先查 `options` 的来源，而不是怀疑同步丢数据（先取两端库确认 `symptoms` 里确实还有它）；②`options` 必须满足「清单 ∪ 已选值」，差集要显式画出来（本轮给一行 12sp 灰字「已经不在 NAS 的症状清单里了，但今天这条记录里还留着」）；③删除这类**定义类**动作要独立弹窗逐项删，不要在 `MultiSegmentSelector` 的 chip 上加长按 —— 那是共用组件，长按语义在别处没有先例，改它等于把风险扩散到所有多选选择器。
- **修法**: ①`options` 并入孤儿值；②新增「管理自定义症状（N）」48dp 行 + 管理弹窗（逐项「删除」、失败红字 `没删掉：<原话>`、成功即摘清单并写回 `Prefs.customSymptomsCache`）；③删除只摘「可选清单」，**不动历史取值**（弹窗第一行就写明）。
- **证据**: 删除成立 `.verify/<round>-h-after-delete.png` + `r353i.xml`（chip 与「管理自定义症状（1）」同时消失）、服务端 `.verify/<round>-srv.db` 的 `custom_symptoms=[]`、prefs `.verify/<round>-prefs.xml` 的 `custom_symptoms_cache=[]`，而 `daily_record.symptoms` 仍是 `["头痛"]`；离线删除 `.verify/<round>-o-offline-delete.png` + `r353p.xml`（「没删掉：连不上服务器…」、弹窗不关）；复原 `.verify/<round>-srv2.db`（`["r347xs"]`）/ `r353-prefs2.xml`；正式包 `.verify/<round>-release-signed.apk`（36,909,010B，与 r350 同字节数，`管理自定义症状` 在 `classes2.dex` 命中而 r350 零命中 —— 又一次 L-617）。
## L-621 设置页同屏两套读数会自相矛盾：同步卡三格是实时计数，而「开机补推 …失败 N」是那一刻的快照，不随后续重发改写

- **Seen**: 1× （第 354 轮孪生，2026-12-26 宿主 05:39；4xx 桩 → 失败箱 → 点「重发」之后）
- **状态**: CLOSED（第 355 轮主线已收：`SyncEngine.bootPushLine()` 五句统一加「当时」，`MeScreen` 在其下补一行小字说明「这一行是当时那一次的留痕，不随之后的重发改变；现在还剩几条没结，看上面对应的格」；正式包真跑可见）
- **症状**: 点「重发 1 条没传上去的提交」成功后，同步卡三格已经是 `待上传 0 / 冲突 1 / 失败 0`，但同一屏上方那行留痕还写着「开机补推 05:38:26 已把待传队列传完，但还有 2 条没结（冲突 1 / **失败 1** / 孤儿 0）—— 见下面「待同步」那一行」。同一屏两套数字，读起来像「还有 1 条挂着，可下面又说 0」。
- **根因**: 三格来自 `outbox` 的**实时**计数（`pendingCount()` / `conflict` / `failedCount()`）；「开机补推 …」来自 `meta.boot_push_last_v1`，只在开机那趟冷启补推时写一次 JSON（本轮 `{"at":"05:38:26","state":"partial","pending":2,"ops":0,"conflict":1,"failed":1,"orphan":0}`），后续重发/收冲突都不会改写它。`MeScreen` 把这份 JSON 的字段直接拼进一句现在时的话，没有「当时」。
- **判据**: ①判「现在还有几条没结」**只认同步卡三格 + `outbox` 查询**（`SELECT state, COUNT(*) FROM outbox GROUP BY state`），不要用 `boot_push_last_v1` 的数字；②`boot_push_last_v1` 只用来回答「开机那趟有没有把队列补齐」（`ops` = 那趟真推出去的条数、`state` = 那趟结没结完）；③改这句文案时只改 `MeScreen` 的拼接（加「（05:38 那次）」或「当时」），别把留痕改成实时读 —— 留痕的价值就在于「上一次开机那趟」。
- **证据**: `.verify/<round>e.xml`（重发前：三格 `待上传 0 / 冲突 1 / 失败 1` + 「开机补推 05:38:26 … 失败 1」）vs `.verify/<round>f.xml`（重发后：三格 `待上传 0 / 冲突 1 / 失败 0`，留痕那行原文照旧）；`r354-client-b.db` 的 `meta.boot_push_last_v1` 与 `outbox 0` 并存；截图 `.verify/<round>-e-settings-failedcard.png` / `r354-f-resend-applied.png`。

## L-622 4xx 档顶部横幅显示的是服务端 `message` 原话：桩回英文，屏幕上就只有那几个英文字，别把它当成文案缺陷

- **Seen**: 1× （第 354 轮孪生，2026-12-26 宿主 05:37；`STUB_CODE=400` 桩下的清单页）
- **状态**: CLOSED（判据入本节：造 4xx 现场的桩要回中文 message）
- **症状**: 4xx 桩期间清单页顶部错误横幅只有一行 `stub 400`（右侧一个 `重试` 按钮），看起来像 UI 漏了中文文案。
- **根因**: `FailKind` 的 4xx 档用 `ApiException.message`，而 `message` 就是服务端响应体里的 `message` 字段；本轮桩 `r352-stub500.js` 固定回 `{code:4000, message:'stub ' + code}`，于是整句人话全是桩给的英文。真实服务端 4xx（`code=1001` 重名症状那一类，见第 348 轮）回的是中文原话，界面上就是中文。
- **判据**: ①看到 4xx 横幅是英文/技术串，先看响应体 `message`，再看桩或服务端；②桩里要测「用户看到什么」，就把 `message` 写成中文（与真实服务端同一句式），否则只能证明「请求被拒」不能证明「文案对不对」；③失败箱里的原因（`outbox.error`）不受影响 —— 它是客户端自拼的「NAS 退回了整包（HTTP 400），这条改动一点都没写进去。原话：…」，人话打头、原文附后。
- **证据**: `.verify/<round>-b-checklist400-fail.png` + `r354b.xml`（顶部 `stub 400 @60,256`、`重试 @1160,255`）；`.verify/<round>-client-a.db` 的 `outbox.error = NAS 退回了整包（HTTP 400），这条改动一点都没写进去。原话：stub 400`；桩日志 `.verify/<round>-stub.out.log` 末尾 `POST /api/v1/sync/push -> 400 body=392`。

## L-623 按「名字」找同步行会打偏：同名条目在两端各有多条，`DELETE` 按名字命中的 id 未必是界面上那一行

- **Seen**: 1× （第 355 轮主线，2026-12-26 宿主 06:23；造「我改过 → 服务器这行被删」冲突现场）
- **状态**: OPEN（判据入本节；后续造冲突现场一律按 `sync_row.row_id` 定位）
- **症状**: 想造「手机改过、服务器上这行被删」的冲突，按名字「医保卡」在服务端查出 `d429f8af-…` 并删掉，回网后 push 却回 `applied:1`、`conflicts:0`，页面照旧没有任何冲突卡。掏客户端库才发现：真机点中的是 `2e194e6c-…`，服务端同时存在 3 条同名「医保卡」（`fc0f100f…` / `2e194e6c…` / `fb0e80a8…`）、客户端 2 条（`fb0e80a8…` / `2e194e6c…`），删掉的那条**客户端根本没有 sync_row**。
- **根因**: 清单条目是「每个清单一份拷贝」，同类物品在不同清单（产房/待产包/妈妈证件）里各有一行、名字相同 id 不同；过去几轮反复勾选默认清单、重建条目，同名的重复行越积越多（本轮服务端 3 条、客户端 2 条）。按名字检索天然是一对多，第一条 ≠ 界面那一行。
- **判据**: ①造「行被删」现场时，**先看客户端** `SELECT row_id, server_updated_at, dirty FROM sync_row WHERE table_name='<t>' AND payload LIKE '%<名字>%'`，拿到真机上那一行的 `row_id`（必要时按 `local_seq`/`updated_at` 分辨是哪一条）；②服务端只删**同一个 row_id**（`DELETE /api/v1/checklists/items/<row_id>`，触发器会留 tombstone）；③删完立刻查 `sync_tombstone` 有没有这个 row_id 的 `deleted_at`，没有就是删错了对象；④如果一次 push 回 `applied` 而不是 `conflict`，先怀疑「删的不是这一行」，别怀疑冲突分支坏了。
- **证据**: `.verify/<round>-srv2.db`（同名 3 条 + tombstone `d429f8af… 2026-12-25 22:22:38`）与 `r355-client-a.db`（`checklist_item` 只有 `fb0e80a8…` / `2e194e6c…`，无 `d429f8af…`）；服务端日志 `客户端提交完成 {"applied":1,"conflicts":0}`（打偏那次）；按 `row_id` 重来后 `.verify/<round>-atd.log` 之外的 logcat `冲突回执：b0302f99-… server_deleted_at=2026-12-25 22:25:21`、截图 `.verify/<round>-k-conflict-serverdeleted.png`。

## L-624 读刚被服务端写过的库要等一下再拷：sql.js 落盘有间隔，立刻拷会读到写前镜像

- **Seen**: 1× （第 355 轮主线，2026-12-26 宿主 06:27；收工复原后核对 `is_checked`）
- **状态**: OPEN（判据入本节：核对服务端写结果，写入后至少等 5–10 秒再拷库，或以接口回包为准）
- **症状**: `.verify/<round>-restore.js` 的 `PUT /checklists/items/a65907c4… {is_checked:false}` 回包明确 `"is_checked":0`，紧接着 `Copy-Item nas-data\pregnancyjournal.db` 出的 `r355-srv5.db` 查出来却是 `is_checked=1 / updated_at 2026-12-25 22:26:47`（写前的旧值），差点据此判定「PUT 没生效、复原失败」。
- **根因**: 服务端是 sql.js 内存库 + 定时/触发式落盘，写入后立刻从磁盘拷 `.db` 拿到的是上一次落盘的镜像；本轮 PUT 与 diff 之间只隔不到 1 秒。
- **判据**: ①核对服务端写结果优先看**接口回包**（`code=0` + 目标字段的值）；②要拿库做二次确认，写完后等 5–10 秒再拷，或连拷两次比对 `updated_at` 是否已变；③看到「回包对、库里旧」不要立刻重发写请求 —— 重发会把 `updated_at` 再顶一次，反而污染基线。
- **证据**: `r355-srv5.db`（`a65907c4… is_checked=1 / 2026-12-25 22:26:47`、`2e194e6c…` 查不到）vs 8 秒后的 `r355-srv6.db`（`a65907c4… is_checked=0 / 2026-12-25 22:27:17`、`2e194e6c… is_checked=0 / 22:27:17`），同一份复原脚本、同一次执行，只有拷库时机不同。

## L-625 弱网「挂起」下清单勾选的新值没落库：界面 5/89 是乐观显示，恢复后回滚成 4/89

- **Seen**: 2× （第 356 轮孪生轮，2026-12-26 宿主 06:38；7802 挂起桩 + 清单点「准生证」｜第 408 轮孪生轮，2026-12-27 宿主 11:38，同款 7802 挂起桩 + 清单点「产检病历」⇒ **未复现**）
- **状态**: FIXED（第 408 轮同口径复跑未再现；推定由第 407 轮修掉——`Repository.enqueueUpsert` 改走 `SyncStore.applyLocalUpsert`，把「换 payload / 丢旧 op / 排新 op」并成一个事务。边界：第 408 轮只在 `force-stop` 后约 40 s 窗口取证，未做当年 3 分钟长窗口）
- **症状**: 7802 换成「读到 body 但永不回包」的挂起桩后点清单行，界面 `全部 4/89 · 4% → 5/89 · 6%`；3 分钟后掏库，`outbox` 里确有该行 op（`74231e69-…` `state=pending`）、`sync_row` 该行 `dirty=1 / local_seq=10`，但 `sync_row.payload` 里 `is_checked` 仍是 `0`、`updated_at` 还是旧的 `2026-25 22:27:17`。prefs 回 7801 冷启自动补推后，服务端按旧值 applied，界面回到 `4/89`，等于这次勾选白点。—— 第 408 轮同一动作复跑**未再现**：`force-stop` 取库后 `payload` 已是 `"is_checked":1`、`local_seq=20`、outbox 1 条 `pending`，恢复网络后服务端按新值 applied（`03:39:14`）。
- **根因**: 已定为「本地改动的三步不在一个事务里」。第 407 轮前 `enqueueUpsert` 是三步各开一个写事务（① 覆盖 `sync_row.payload` ② `dropPendingOps` 吃掉旧 op ③ `enqueue` 建新 op）；挂起窗里进程被杀/写入顺序被打断时，最坏只落下 `dirty`/`local_seq` 与 outbox，`sync_row.payload` 仍是服务端那份旧值 ⇒ 补推按旧值 applied、界面回滚（R356 见到的就是这一支）。第 407 轮把三步包进同一个事务后，第 408 轮同口径动作复跑，`payload` 已是新值。
- **判据**: ①**飞行模式 ≠ 弱网挂起**：飞行模式是连接快失败，走的是「本地落库 + outbox 带新值」（第 355 轮已证 push 带 `is_checked:1`）；挂起是连接建立不回包，早年可能只改界面。两档必须分开跑，不能拿飞行模式的结论覆盖挂起。②验证「本地写成立」不能只看界面数字，必须掏库看 `sync_row.payload` 里目标字段的值。③**复跑判据（第 408 轮定稿）**：挂起态点一下 → `force-stop` → 取库，若 `sync_row.payload` 目标字段 == 界面值、`local_seq` 已 +1、`dirty=1` 且 outbox 仍 `pending`，则本地写成立；再恢复网络冷启，看服务端是否按**新值** applied（按旧值 applied 就是白点）。④恢复网络后再拍一次界面，若回到旧值就是「白点」，别把它记成「补推成功」。
- **证据**: `.verify/<round>a.xml`/`r356c.xml`（`全部 4/89` → `5/89`）；`.verify/<round>-client-a.db` `outbox` 1 条 pending + `sync_row a65907c4… local_seq=10 dirty=1 server_updated_at=2026-25 22:27:17` + `payload` 里 `"is_checked":0`；`.verify/<round>-hang.log`（12 次 push 全挂）；`.verify/<round>-client-c.db` `outbox` 0 行、`dirty=0`、`server_updated_at=2026-25 22:40:34`；`.verify/<round>g.xml`（恢复后 `全部 4/89`）；截图 `.verify/<round>-b-hang-localwrite.png`、`r356-e-recovered.png`。**第 408 轮（未复现）**：`.verify/<round>-d0.db`（303,104 B）`sync_row acff6793-… local_seq=20 dirty=1 payload.is_checked=1` + `outbox 74849c31-… upsert/pending enc1: 365 B`；服务端 `r403-srvq.js` 回读 `acff6793 is_checked=1 @2026-12-27 03:39:14`、`sync_receipt 74849c31 = applied`（657→658）；撤销后 `0 @03:39:58`（659）。

## L-626 结果未知时的重试没有退避：12 次尝试严格 30s 一次，且单次 push 读超时实测 30s

- **Seen**: 3× （第 356 轮孪生轮，2026-12-26 宿主 06:37–06:40；7802 挂起桩 3 分钟窗口｜第 408 轮孪生轮，2026-12-27 宿主 11:37–11:39；同款 7802 挂起桩 + 清单勾选，仍 30 s 定间隔｜第 409 轮主线轮，2026-12-27 宿主 12:27–12:33；同款桩，先量到 30 s 定间隔，改完再量到递增+抖动）
- **状态**: PROMOTED → `docs/code-standards.md#CS-45`
- **症状**: 挂起桩日志里 `hit POST /api/v1/sync/push` 出现在 `22:37:32 / 22:38:02 / 22:38:32 / 22:39:02 / 22:39:32 / 22:40:02`，**间隔精确 30.0s，没有递增间隔、没有抖动**；同时说明客户端单次 push 的读超时就是 **30s**（每次挂满 30s 才放弃，下一次立刻开始），而不是文档里记的 120s。
- **根因**: 第 409 轮读码 + 真跑才定位到底：**不是** `retryDelaysMs 5/15/45 + 抖动` 那条链失效（它一直是好的），而是**多入口各 `launch` 一轮、`Mutex` 串行跑**——冷启动时 `AppRoot.kt:97` 的 `LaunchedEffect { runSync() }`、前台自动节拍（`startAutoSync` 首拍在 +10 s，`lastAutoSync=0` 时必然成立）、`onNetworkChanged` 的 delayed `requestSync`、`runSync` 尾部 `rerunPending` 补跑，四路里有两路同时在途（logcat `kick: running=2` 三次出现）；push 读超时 30 s 一结束，排在 `Mutex` 后面的那一轮**立刻**发下一发，于是「30 秒恒定」。120s 那个值只作用于大包 pull（文档口径已更正）。
- **判据**: ①弱网测试不用等 120s，30s 就能看到第一轮失败；②判断「有没有退避」看桩日志 `POST /sync/push` 的时间戳间隔是否递增/抖动，不能只看「还在重试」；③只看「push 间隔」不够，必须同时看 logcat 的 `网络还没通，XXXXms 后自动重试（第 N/3 次…）`（退避真武力值）与 `kick: running=N`（有几路在途）；④修没修成看两件事：间隔是否变成「被排好的那一下」+ 窗口内是否出现 `跳过这一轮：退避还没到` / `补跑被退避吸收`。
- **证据**: `.verify/<round>-hang.log`（`hit POST /api/v1/sync/push` 12 条，前 6 条是第 342 轮的旧记录 `15:37–15:40`，后 6 条是第 356 轮 `22:37:32–22:40:02`，均 30s 间隔）；`.verify/<round>-client-b.db`（3 分钟后 `outbox` 仍 `pending`、无 `error`）。**第 408 轮**：`.verify/<round>-hang.log` 新增 `hit POST /api/v1/sync/push` @`03:37:42.901` 与 @`03:38:12.946`，间隔 **30.045 s**。**第 409 轮（修后取证）**：同一份桩日志 `04:28:11.187 → 04:28:56.247 → 04:29:41.307 → 04:30:26.377 → 04:31:19.219`，间隔 45 s ⇒ 53 s，logcat 同窗口 `04:28:41.041 网络还没通，4174ms 后自动重试（第 1/3 次…）`、`04:29:26.102 … 15636ms（第 2/3 次）`、`04:30:11.172 … 52843ms（第 3/3 次）`（三档递增+抖动，对照修前恒定 30 s），另有 `04:30:56.230 补跑被退避吸收（上一趟结果未知 / 网络失败，kind=Offline，retryArmed=true）`；修前同一场景 `04:24:57 / 04:25:26 / 04:25:56` 恒 30 s。

## L-627 「断网快失败」与「连上不回包」两支落库不同：判「改动存住没」必须同时看 op 与行 payload

- **Seen**: 2× （第 356 轮挂起桩场景 + 第 357 轮飞行模式对照，2026-12-26 宿主 06:38 / 07:40；同一处清单「准生证」勾选）
- **状态**: OPEN（第 356 轮 L-625 的现场收窄；已给出要落的不变量，代码待下一轮改）
- **症状**: 同一次勾选，两支表现相反。①挂起支（7802 读到 body 永不回包）：`outbox` 里有该行 op `pending`，但 `sync_row` 该行 `payload.is_checked` 还是旧值 `0`、`server_updated_at` 也没动 —— op 说「改了」、行说「没改」。②快失败支（飞行模式，`airplane_mode_on=1`）：设置页「待同步 2 条（待传 1 / 冲突 1 / 失败 0）」当场成立，恢复网络 25 秒内 applied、服务端 `is_checked=1 / 23:32:06`、界面 `5/89` 保留；点回原状态同样 applied 一次、`4/89` 回来。
- **根因**: 未定到单点，但范围已收窄到「**挂起期间 `sync_row.payload` 被写回服务端副本**」这一形状（`server_updated_at` 一直是旧值、`dirty` 仍是 1、`local_seq` 仍是 10，正好是 `upsertRow(localChange=false)` 的语义：payload 换、脏标记留）。可排除：op 没建（已建）、服务端幂等坏（挂起 12 次尝试只落 1 条 `applied`）、杀掉进程丢改动（`r351`/`r355` 已证不丢）。
- **判据**: ①判「本地有没有存住」**不能只看界面数字，也不能只看 `outbox` 有没有 op** —— 要两处一起看：`outbox.payload`（密文，`enc1:`）与 `sync_row.payload`（该表若是明文列，直接看目标字段）。两处不一致就是分叉，不管哪一边「看起来对」。②`dirty=1 + local_seq 递增 + server_updated_at 未变` 是「本地改过没拿到回执」的合法形状；同样形状下 payload 若是服务端那份，就说明有人只写了脏标记没换内容（或把服务端副本写回来了）。③弱网两档必须分开造现场：飞行模式=快失败，挂起桩=真超时，别拿一支的结论覆盖另一支。
- **证据**: `.verify/<round>-client-a.db`（唯一 dirty 行 `a65907c4… local_seq=10 / dirty=1 / payload.is_checked=0`；同 row 的 `outbox` op `74231e69… pending`）；`.verify/<round>b.xml`（飞行模式下 `全部 4/89 → 5/89 · 6%`）；`.verify/<round>i.xml`（`待同步 2 条（待传 1 / 冲突 1 / 失败 0）`）；`.verify/<round>-srv.db`（`a65907c4… is_checked=1 / 23:32:06`、`sync_receipt` 606）与 `r357-srv2.db`（`is_checked=0 / 23:33:05`、`sync_receipt` 607）；截图 `.verify/<round>-a-offline-toggled.png`、`r357-g-restored-checklist.png`。
- **顺带**（同一轮取证结论，不单独立条）：`ApiClient` 里 `POST /sync/push` 与 `GET /sync/pull` 的 `readTimeoutMs` 都是 **30_000**，而 `ApiClient.kt:1388` 的注释还写着「同步请求读超时给到 120s」—— 文档口径要改成 30s，弱网测试按 30s 估时长（与 L-626 互为佐证）。

## L-628 注入式取证必须先退 pull 游标，并用「行数明显增加」证明不是空转

- **Seen**: 2× （第 358 轮孪生轮，2026-12-26 宿主 08:35 空转一次 / 09:39 退游标后成立）
- **状态**: 观察（取证方法教训，已按此重跑成功）
- **症状**: 往客户端库注入「本地未提交脏行」后冷启动，看到该行 `is_checked=1 / dirty=1` 没被服务端 `0` 覆盖，界面也按本地值显示 —— 差点当成「pull 守卫成立」的结论。实际那次 `GET /sync/pull → 200 (1ms)`、同步卡「上传 0 条 · 拉取 0 条」，**服务端一条都没返回**：行没被覆盖只是因为没机会被覆盖。
- **根因**: `meta.since` 是上次成功 pull 的水位，被注入的库沿用了旧水位（`2026-12-26 00:35:14`），比目标行 `updated_at`（`2026-12-25 22:27:17`）新 ⇒ 服务端按 `updated_at > since` 过滤，自然一条不返。
- **判据**: ①做「pull 会不会覆盖本地行」类取证，**先把 `meta.since` 退到目标行 `updated_at` 之前**（本轮退到 `2026-12-01 00:00:00`）；②判断「这次 pull 到底有没有返回数据」不看界面文案，看三处里任一处：客户端 `sync_row` 行数变化（本轮 110→268）、`meta.since` 是否被推进、服务端日志里 `/sync/pull` 的耗时（1ms = 空跑，≥4ms 且行数增加才算真拉）；③只看到「1ms 的 200」就当证据，等于自欺。
- **证据**: 空转现场 `.verify/<round>-after.db`（`since=2026-12-26 00:35:14`、行数 110）、`r358-c-settings.png`（「上传 0 条 · 拉取 0 条」）；成立现场 `.verify/<round>-after2.db`（行数 **268**、脏行 `is_checked=1 / local_seq=1 / dirty=1`、假 op `r358-err-1` 仍 `error`、`meta.since=2026-12-26 01:39:01`）、`r358-d-fullpull.png`；服务端日志 `09:38:58 (8ms) / 09:39:00 (4ms) / 09:39:01 (1ms)` 三条 `GET /sync/pull → 200`。

## L-629 单条 PowerShell 里串太多 adb 动作会整条「等待用户授权超时」，而且一条都没执行

- **Seen**: 4× （第 358 轮，2026-12-26 宿主 08:35–08:53，两次导致决定性复跑没跑成）
- **状态**: PROMOTED → `docs/code-standards.md#CS-43`（四次复发，已升格为取证命令的硬规则）
- **症状**: 把 `force-stop + push + run-as cp + rm journal + monkey + sleep + screencap + 回读` 十来条 adb 串在一条 PowerShell 里，返回「等待用户授权超时」；事后核对文件时间与库内容，**整条命令一条都没执行**（不是执行到一半），所以不能当「部分完成」处理，也不能盲目重放后半段。
- **根因**: 宿主对含多条设备写入的长命令做合并授权，超时后整批丢弃。
- **判据**: ①一条 PowerShell 里最多串 2–4 条 adb，写库（`push` + `run-as cp` + `rm -f journal`）单独一条、启动+等待+截图单独一条、回读单独一条；②撞超时后**先核对现场**（文件 mtime / 库里的目标值）再决定是否重跑，别直接重放；③纯读取类（`exec-out cat`、`uiautomator dump`）短命令不易撞。
- **证据**: 本轮前两次超时后 `r358-dirty2.db` 未被生成/未被 cp（`Test-Path` 为 False、设备库 `since` 仍旧值）；拆短后同一组动作全部成功（`r358-after2.db` 294,912B、行数 268）。

## L-630 「从 NAS 重拉」在多表场景只回一半：游标只退到最小 unread_ts，红字清了但行没回来

- **Seen**: 1× （第 359 轮孪生轮，2026-12-26 宿主 10:09–10:11，2 表各坏 1 行）
- **状态**: FIXED（第 360 轮主线：真根因是「冲突行被隔离时删了本地副本、pull 又因冲突冻结」，已改成「有冲突/有 op 的行保留不删」；`SyncStore.quarantineUnreadable()` / `dropUnreadableRows()` / `MeScreen` 三处改动，真跑闭环见 README 第 360 轮 C 段）
- **症状**: 设置页红字「2 条本地数据无法解密（日记 1 条、每日记录 1 条）」→ 点「从 NAS 重拉这几行」→ 日志说「重拉解密失败行：游标退回到 2026-12-25 01:01:12（**下一次同步会把 2 行重新拉下来**）」、同步 `pulled=12 err=null`、红字整块消失、`密文行 12 → 13` —— 看着闭环成功；但库里 `diary_entry` 从 1 行变 **0 行**，只有 `daily_record` 那行回来了。
- **根因**: （第 360 轮更正）上轮那条「游标只退一次」的猜测**是错的**。真根因是**客户端 `conflict` 表里躺着这条日记的未解决冲突**：`SyncStore.isLocallyDirty()`（`:933`）把「冲突未解决」也算脏，`pullAllInner()` 因此每页都跳过它（这本身是对的 —— 冲突期间不许 pull 覆盖）；但 `quarantineUnreadable()`（`:441`）在隔离那一刻已经把本地副本删了 ⇒ 行没了、pull 又冻结、meta 被清后红字还消失，于是成了「NAS 有、手机没有、界面不报」的静默缺口。排除法：`sync_tombstone` 里没有这条日记（不是删除留痕删的）、`updated_at 09:22:52` 比游标 `01:01:12` 新（不是没拉）、`pulled=12` 非空跑（不是 L-628 那种空转）。
- **判据**: ①重拉之后必须**逐表核对行数回到隔离前基线**（本轮基线 `daily_record 3 / diary_entry 1`，回读 `daily_record 3 / diary_entry 0` 即为失败）。②「密文行 N 条」要回到坏之前的数字才算恢复（本轮 14 → 12 → 13，差 1 就是缺口）。③「N 条本地数据无法解密」消失 **不等于** 数据回来了：红字是本地 meta 的计数，删掉就被清零。④服务端仍在（`updated_at` 可见）而本地 0 行 = 静默丢行，与「解密失败不得静默丢行」直接冲突。
- **证据**: 基线 `.verify/<round>-before.db`（`sync_row 110`、密文行 14、`diary_entry 1`）；坏库 `.verify/<round>-corrupt.db`；隔离日志 `02:09:18 daily_record / dr-725f34b5-…`、`02:10:21 diary_entry / dy-4c57bedd-…`；界面 `r359-c-unreadable2tables.png`（2 条聚合）、`r359-d-recovered.png`（红字消失、拉取 12 条）；回读 `.verify/<round>-after.db`（109 行、密文行 13、`diary_entry 0`）；服务端 `.verify/<round>-srv.db`（`diary_entry 30` 条、该行 `updated_at 2026-12-25 09:22:52` 仍在）。

## L-631 「恢复类动作」必须按『为什么没回来』分因，不能一律当成「游标没退够」

- **Seen**: 1× （第 360 轮主线，2026-12-26 宿主 11:05–11:58；两表两行同时坏、其中一行在冲突里）
- **状态**: 观察（已按此改掉 L-630，`dropUnreadableRows()` 现在按 outbox/conflict 分因处理）
- **症状**: 上一轮把「点重拉只回来一半」记成「游标只退一次」；按这个猜测去改代码（给每条 unread 行分别退游标）**根本治不好** —— 那条日记在 `conflict` 里，`isLocallyDirty` 永远让它 `continue`，退多少次游标都拉不下来。
- **根因**: 恢复动作只做了「退游标」这一种补偿，没有区分**它为什么没被 pull 写上**。真实的三种原因需要三种处置：①纯坏密文（畅通）→ 删副本 + 退游标；②还在 `outbox`（本地有没推出去的改动）→ 保留副本，先补推；③在未解决 `conflict` 里 → **保留副本**（pull 冻结是设计），先让用户解决冲突。把 ②③ 当成 ① 处理，就是「删掉一个 pull 永远不会再写的行」。
- **判据**: ①写恢复逻辑前先枚举「这一行为什么缺」—— 用 `SELECT COUNT(*) FROM outbox / conflict WHERE table_name=? AND row_id=?` 两条现成事实分因，别靠猜；②删除本地副本之前必须确认「pull 一定有资格重写它」：`isLocallyDirty()` 为真就**不许删**；③UI 文案要说分因结局（「还有 M 条在冲突里，先处理冲突它才会回来」），不能只报「已丢弃 N 条」；④验证闭环必须包含「解决冲突后再点一次 → 数据真的回显」，否则只是把红字清了。
- **证据**: 隔离日志 `02:36:51 行无法解密，但它在冲突/待推里，保留本地副本不删：diary_entry / dy-4c57bedd-…（content）`；重拉日志 `02:37:44 … 下一次同步会把 1 行重新拉下来`（坏前是 2 行）+ `pulled=12`；解决冲突 `02:38:10 冲突镜像：服务端 0 条 / 本地 0 条`；再重拉 `02:38:37 游标退回到 2026-12-25 09:22:52` + `pulled=7`；库回读 `.verify/<round>-a.db`（`diary_entry` 仍 1 行）/ `r360-after.db`（两行都在、110 行）/ `r360-g.db`（unread meta 0 条）；界面 `r360-b-settings-unread2.png`、`r360-h-diary.png`（正文可见）。

## L-632 「重拉解密失败行」在触发同步前就清了标记：pull 一失败，红字没了、行也没了

- **Seen**: 2× （第 361 轮孪生轮，2026-12-26 宿主 11:07–11:14；3 表各坏 1 行 + 隔离服务端恰好已退出｜第 362 轮主线，宿主 11:4x，2 表坏 1 行复现并验证修法）
- **状态**: **FIXED（第 362 轮主线，2026-12-26）**。修法 = **标记延后清理**：`SyncStore.dropUnreadableRows()` 只删本地副本，`enc_unread:` / `unread_ts:` 一律不动，待回行写进 `meta.enc_unread_repull_v1`（继承 `tries`）；`sync/SyncEngine.runSync()` 每轮末调 `SyncStore.settleUnreadRepull(ok, err)`——失败只写 `meta.enc_unread_repull_last_v1`（ok:false/left/err）并保留全部标记，成功且行已回 `sync_row` 才清标记，连续两轮成功仍不在才判「NAS 上也没有」，方法末尾无条件 `bump()`；`ui/MeScreen.kt` 增「上次重拉没成功：<err> —— 这几条还在等 NAS…」分因行。
- **症状**: 设置页「3 条本地数据无法解密（日记 1 条、每日记录 1 条、孕期照片 1 条）」→ 点「从 NAS 重拉这几行」→ 日志「游标退回到 2026-12-22 13:46:31（下一次同步会把 3 行重新拉下来）」→ 同一发 `round done: pushed=0 pulled=0 err=连接超时：局域网和组网都没连上`。结果：红字整块消失（unread 标记已清）、3 行副本已被删、pull 一条没回来 ⇒ 本地 `diary_entry 0 / pregnancy_photo 2 / daily_record 2`，界面完全不报。重启服务端后再冷启补一轮 `pulled=116 err=null` 才把行数补回。
- **根因**: `SyncStore.dropUnreadableRows()` 先删副本、再清 `unread:` 与 `unread_ts:` 标记，**清理动作发生在调用方 `sync.syncNow()` 之前**；`pulled=0 + err!=null` 这条分支没有任何补偿（不重置标记、不提示「这次没拉成」）。
- **判据**: ①点重拉后必须看 `round done` 的 `err`：`err != null` 就代表「标记已清、行没回来」，按 L-632 处理，不能算成功；②核对行数回基线（三表分别 3/3/3）；③「红字消失」永远不能当恢复判据（第 359 轮 L-630 已立，本轮再次复现）。
- **证据**: `.verify/<round>-c-unread3.png`（3 表聚合红字 + 密文行 12）；logcat `02:51:50 游标退回到 2026-12-22 13:46:31` 与 `02:52:06 round done: pushed=0 pulled=0 err=连接超时…`；回读 `.verify/<round>-after.db`（`diary_entry 0`、unread meta 0 条）；重启服务端后 `pulled=116 err=null`、`.verify/<round>-after2.db`（`diary_entry 3 / pregnancy_photo 3`）。**第 362 轮修复后对照证据**：坏 2 表 → `r362-a-settings-unread2.png`（红字 2 条）→ 停服务端点重拉 → logcat `04:25:59 重拉没成功（连接超时…）：2 行标记保留，等下一次同步成功再清` + 界面红字**仍在**（`r362-b/c-repull-failed*.png`）+ `r362-after-fail.db`（`enc_unread:*` 2 条、`unread_ts:*` 2 条、`enc_unread_repull_v1` pending 2、`last={ok:false,left:2}`）→ 重启服务端冷启 `04:28:00 重拉收尾：回来 2 行（标记已清）` + `pulled=13` → `r362-after-ok.db`（`daily_record 3 / diary_entry 1`、pending 清空、`last={ok:true,settled:2}`）、红字消失（`r362-d-settings-cleared.png`）。

## L-633 隔离服务端不是常驻进程：取证前必须先查 7801 是否在监听

- **Seen**: 1× （第 361 轮孪生轮，2026-12-26 宿主 11:07；原 PID <pid> 在 10:51:14 之后消失）
- **状态**: 观察（已写进本轮作业顺序：先 `Get-NetTCPConnection -LocalPort 7801` 再动手）
- **症状**: 前一轮还在正常读写（10:51:14 `GET /photos → 200`），几分钟后「重拉」直接 `err=连接超时：局域网和组网都没连上`，客户端与库都没有异常，很容易误判成「客户端连不上」的新缺陷。
- **根因**: 隔离实例是 `Start-Process` 起的普通 node 进程（`STORAGE_DIR=.verify\nas-data`），会随宿主窗口/会话结束被回收；日志停在某一刻就是判据。
- **判据**: ①动客户端同步/重拉之前，先 `Get-NetTCPConnection -LocalPort 7801 -State Listen`；`none` 就先重启（`node -r ..\tools\verify\tcp_shim.js app\server\node\server.js`，cwd `app\server\node`，env `PJ_DEVICE_PORT=7801 / PJ_TCP_PORT=38471 / STORAGE_DIR=…\.verify\nas-data / FNOS_SOCKET_PATH=\var\apps\pregnancyjournal\app.sock`）；②重启后 `pulled>0` 才算通了；③`err` 里出现「局域网和组网都没连上」时，先怀疑服务端不在，再怀疑签名/时钟。
- **证据**: `Get-NetTCPConnection -LocalPort 7801` → `none`；旧日志 `.verify/<round>-server.out.log` 末行 `[10:51:14] GET /photos/7e475457…/thumbnail → 304`；重启后 `.verify/<round>-server.out.log` + 新 PID **56280**、`pulled=116 err=null`。
## L-634 设置页「失败 1 条」在注入清除后仍在：计数与落盘对不上，来源未定位

- **Seen**: 1× （第 363 轮孪生，2026-12-26 宿主 12:56；`r362-restore.db` 已把 `r358-err-1` 删掉、`outbox` 0 行 / `dirty` 0 行）
- **状态**: 观察（已排除「恢复库没落地」这一支；剩「计数链路」未定位）
- **症状**: 沿用上一轮写好的 `r362-restore.db`（`SELECT COUNT(*) FROM outbox` → 0）`run-as cp` 回设备、装正式包冷启后，设置页同步卡仍显示「失败 **1** 条」，并同屏出现「重发 1 条没传上去的提交」；同一现场把 `r358-err-1`（`checklist_item / 2e194e6c-…`，`state=error`）删掉之前也是这个读数，删掉之后读数没变。
- **根因**: 分两步定位。①第一次 `run-as cp` **确实没落地**：装回 debug-resigned 包回读设备库（`.verify/<round>-dev.db`）仍能看到 `outbox: r358-err-1 / state=error` —— 命令 exit 0 但文件没换（与 CS-43「一条命令一个最小可核对单元」同源，`cp` 之后没有回读就等于没验证）。②把干净库真正落地后（`.verify/<round>-dev2.db` 回读 `outbox 0 / sync_row 110`）、装正式包冷启，卡片**依然**显示「失败 1」+「重发 1 条」，而同屏「待发 op 密文 0 / 明文 0」说明渲染时刻 outbox 是空的 ⇒ 这一格不是「实时 outbox 计数」，取值链路另有一处（`SyncStatus.failed` / `failedOps`）未定位到具体来源。
- **判据**: ①`run-as cp` 之后必须**立刻回读设备库**（装 debug-resigned 包 + `exec-out run-as … cat`，或 `run-as … ls -l` 比字节数），只看 exit code 会把「没执行」当成「成功」；②UI 读数与落盘不一致时，先回读落盘，再查计数链路，不要拿 UI 当证据；③「待发 op 密文 0」与「失败 1」同屏 = 自相矛盾，按缺陷记。
- **证据**: 截图 `.verify/<round>-a-offline-settings.png`、`.verify/<round>-b-offline-syncfail.png`（飞行模式：`待上传 0 / 冲突 0 / 失败 1` + 「重发 1 条」）、`.verify/<round>-c-online-sync.png`（联网同步成功后仍是 1）、`.verify/<round>-d-settings-failed0.png`（干净库落地 + 正式包冷启后**依然** 1，且「待发 op 密文 0 / 明文 0」）；落盘侧 `.verify/<round>-dev.db`（旧库仍有 `r358-err-1`）对比 `.verify/<round>-dev2.db`（`outbox 0 / sync_row 110`）；代码 `data/SyncStore.kt:1828`（`failedCount` 只算 outbox）、`ui/MeScreen.kt:246 / 355 / 562`。

## L-635 `outbox-rescue.json` 是「持续快照」，抢救导入却每次启动都跑 —— 绕过 App 的库编辑会在下次冷启被回灌

- **Seen**: 2×（R363 现场、R364 定位与修复）
- **症状**: 干净库（`outbox` 0 行、`meta` 无该 op、`sync_row` 该行 `dirty=0`）落地后，设置页仍显示「失败 1 条」「重发 1 条」，而同屏又写「待发 op 密文 0 / 明文 0」——自相矛盾。冷启一次复活一次。（R363 起连续两轮现场）
- **根因**: 两处，叠在一起。
  1. `files/outbox-rescue.json`（`AppDb.RESCUE_FILE`，`SyncStore.kt:116`）不是「一次性抢救包」，而是 `snapshotOutbox()` 在 outbox 每次变动后原子重写的**持续快照**。`SyncStore.restoreRescuedOps()` 每次 `AppContainer` 启动都无条件跑，把快照里的 op 用 `CONFLICT_IGNORE` 补回 `outbox`。因此任何**绕过 App 代码**的库改动（脚本写库、复原 DB、脚本删 op）都会让旧 op 在下次冷启回灌 —— 本轮实测：手写 1 条 `state=pending` 的快照，冷启后它被导入并真的发出了（服务端回 conflict）。
  2. 修前 `restoreRescuedOps()` 在 `n > 0` 时调 `bumpOutbox()`（= `bump()` + `snapshotOutbox()`），而调用方 `AppContainer` 紧接着 `f.delete()` —— **重写快照与删除文件竞态**：delete 先落、重写后落，文件「复活」；同时 `delete()` 的返回值被丢弃，删失败无声。
- **判据**: 只认文件与库两头对上：`exec-out run-as cat files/outbox-rescue.json` 的内容 vs `node r320q.js <db> "SELECT op_id,state FROM outbox"`；`run-as ls -l` 的 mtime 若等于本次冷启时刻，就是「刚被回灌/刚被重写」。不要用「设置页失败数」单点判断。
- **修法**: ① `restoreRescuedOps` 末尾改 `bump()`（只推进 `outbox_version`，不重写快照）；② `AppContainer` 检查 `delete()` 返回值并在删不掉时记一条 `抢救文件没删掉（下次启动会再入队一遍）`。两条已进 `r364-debug-resigned.apk`。
- **证据**: `r364-base.db`（含 `r358-err-1`，mtime 05:13）→ 手写快照冷启 → `r364-b.db` 读到 `r364-rescue-1 / conflict`（`sync_row` 110→111，证明导入通路真活着）→ 清理后 `r364-final.db`（`outbox 0 / conflict 0`）→ 装 release 冷启 `r364-b-settings-clean.png` 显示 **失败 0**。
- **附带命中（L-363 复发）**: 第一次 `adb push` + `run-as cp` 回 exit 0，但回读设备库仍是旧的（`conflict` 行还在）；重推一次并回读才落地。**`run-as cp` 必须紧接一条回读，不能只看 exit code。**
- **状态**: 观察（① ② 已落地；待补「用户显式放弃 op 后立即刷新快照」的断言，以及导入前与 outbox 现状比对，避免脚本注入/复原 DB 被回灌）
- **标签**: #sync #outbox #rescue #startup #idempotency

## L-636 冲突两边内容一样时，卡片仍叫人「逐个确认」、还摆两个结论相同却吓人的按钮

- **Seen**: 1×（第 365 轮主线，真跑碰上 R364 遗留的那条真冲突）
- **症状**: 设置页冲突卡：文案「这条冲突没带版本号，判断不出谁改过；下面 **0 个字段不一样，请逐个确认**。」+ 一张只有表头（项目 / 服务器 / 手机）的空表 + 「用手机那份」与「保留服务器的（会丢手机改动）」两个按钮。用户面对一张没有任何差异的空表，被要求「逐个确认」，又被暗示两个选择里总有一个会丢改动。
- **根因**: 两处都只考虑了「两边内容不同」这一种冲突。
  1. `ui\MeScreen.kt` 的 `ConflictTriage` 只按 `sameBase` / `bothMoved` 分诊，`diffCount == 0` 时仍复用「请逐个确认」那句；它没意识到「0 个字段不一样」本身就说明**没有任何要选的东西**。
  2. 按钮区无条件渲染两个按钮：`用手机那份` 与 `保留服务器的（会丢手机改动）`。0 差异时这两条路径的结果完全相同（服务端都只把冲突标成已处理，不改该行数据），于是「会丢手机改动」是纯吓唬。
- **判据**: `uiautomator dump` 里出现「下面 0 个字段不一样，请逐个确认」，同时该卡下面没有任何 `项目 / 服务器 / 手机` 数据行（只有表头）→ 就是这一族；再对一眼 `conflict.detail.changed_fields` 是 `[]`、`base_updated_at` 空、`server_updated_at` 空。
- **修法**: ① `ConflictTriage` 增两支「两边内容一模一样 —— 选哪边都不会改动数据，点一下把它结掉即可」（`bothMoved && 0` 与「连版本号都没有 && 0」各一句）；② 按钮区加 `noDiff = rows.isEmpty() && !isDelete && !serverDeleted`，成立时只留一个「结掉这条（两边内容相同）」走 `resolve('server')`，把会误导的那对按钮收掉。
- **证据**: 改前 `r365-a-settings-conflict.png`（旧文案 + 空表 + 双按钮）→ 改后 `r365-d-card-new.png`（新文案 + 单按钮）→ 点一下 `r365-e-resolved.png`（卡消失、「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」）→ 客户端库 `conflict 0 / outbox 0`（`r365-dev.db`）→ 服务端 `sync_conflict` 未解决 0 条、该条 `resolved_at=2026-12-26 05:34:35`（`r365-srv.db`）。
- **附带结论（R364 的「冲突 1 来源未定」到此定死）**: 三格数字与「缓存与重建」卡红字同源（都走 `SyncStore.unsynced()`），不存在「计数来自 NAS / 卡片来自本机」的分叉；R364 那条 1 是**真冲突** —— 手写进 `outbox-rescue.json` 的 `r364-rescue-1`（payload 为空）被冷启导入后真的推了出去，服务端判冲突落 `sync_conflict`，App 再落本地表。以后判断这类计数，先看 `outbox` 里有没有 `state='conflict'` 的 op，再看 `conflict` 表，最后才怀疑计数口径。
- **状态**: FIXED
- **标签**: #conflict #ui #copy #settings
## L-637 多端口 `-LocalPort 7801,7802` 返回空不代表没人在听，桩会 EADDRINUSE

- **Seen**: 1×（孪生 R366，起 500 桩时撞上）
- **症状**: 开工先查端口，`Get-NetTCPConnection -LocalPort 7801,7802 -State Listen` 一行不返回，据此判定隔离服务端已退出；直接在该端口起 500 桩，桩日志报 `Error: listen EADDRINUSE: address already in use 0.0.0.0:7801`；单查 `-LocalPort 7801` 才看到 PID <pid> 在听。
- **根因**: 本机 PowerShell 对「一次传多个端口」的 `-LocalPort` 过滤不可靠（返回空集合而不是报错），空结果被当成「无监听」。同轮还踩到第二次：先起的桩仍在听，改档位时若不复查会以为桩没生效。
- **处置**: 查监听一律单端口一次（`Get-NetTCPConnection -LocalPort 7801 -State Listen`）；`Start-Process` 起桩后回读 `.err.log` 有无 `EADDRINUSE` 再往下走。
- **状态**: 观察（取证口径，不改代码）。
- **判据**: 起桩后 7801 能 listen 且 `.err.log` 无 `EADDRINUSE`，才算档位就绪；端口检查单端口一次，多端口合并查询结果不作判据。
- **证据**: 孪生 R366 桩日志 `Error: listen EADDRINUSE: address already in use 0.0.0.0:7801`（PID <pid> 仍在听）；单查 `-LocalPort 7801` 后起 500 桩成功（PID <pid>），改 400 档（PID <pid>）后同步卡回「同步失败 stub 400」。

## L-638 开机补推 meta 写 `state=ok` 时，同一轮 pull 可能还在挂起（ok 只代表 push 那半）

- **Seen**: 1×（孪生 R367，弱网超时档）
- **症状**: 挂起桩下冷启，`/sync/pull` 与 `/dashboard`、`/dose-today` 全被挂住不回包（28s 后客户端重试同一条 pull）；但设置页/库里 `meta.boot_push_last_v1 = {"at":"13:57:13","state":"ok","pending":0,"ops":0,...,"ms":8694}` —— 看起来「开机补推成功」，实际这一轮的 **pull 没成功**。
- **根因**: `boot_push_last_v1` 记的是「推送队列跑完了」（ops=0/pending=0 即视为 ok），pull 是另一条链路、超时不计入这个状态字段。运维/取证时只读这个字段会误判「这轮同步没问题」。
- **判据**: 判一轮同步是否真的成功，看 `last_sync` 与设置页「上次同步」时间是否前进 + `fail:net` 是否增长；`boot_push_last_v1.state=ok` 只能证明 push 那半，不能代表 pull。
- **证据**: 孪生 R367：`r367-hang.log` 05:57:12 / 05:57:42 两次 `/sync/pull … -> hang`；同刻 `boot_push_last_v1 … "state":"ok","ms":8694`；`fail:net` 434→439。主线 R368 已修并真跑两档：挂起桩下 `{"state":"ok","pull":"begin","ms":8664}` → 设置页「当时把队列传完了，拉取还没回来（网络慢或卡住）—— 打开 App 会重拉」（`r368-a-pull-begin.png`/`r368a.xml`/`r368-dev-b.db`）；真服务端下 `{"state":"ok","pull":"ok","ms":8641}` → 「当时已完成…」（`r368-b-pull-ok.png`/`r368b.xml`/`r368-dev-c.db`）。两档 `state`/`pending`/`ops` 完全相同，只差新字段 `pull`。
- **状态**: FIXED（主线 R368：`SyncEngine` 增 `lastRoundPull`（begin/ok/failed），写进 `boot_push_last_v1.pull`，`bootPushLine` 的 ok 分支按 pull 结局分三句；release 包 `classes2.dex` 已校验含三条新文案）
## L-639 系统切深色后 App 仍浅色 —— 先查 `theme_mode`，别当 bug

- **Seen**: 1×（孪生 R368，UI 深色复跑）
- **症状**: `adb shell cmd uimode night yes` 回 `Night mode: yes`，`settings put system font_scale 1.3` 也设上了，冷启后首页仍是浅色（只有状态栏转深）；看上去像「跟随系统深色没做」。R333 早期把同一现象误判成过一次。
- **根因**: App 有自己的「外观」三档（`Pj.mode` = 浅色 / 深色 / 跟随系统，与网页端 `pj-theme-mode` 同口径），值持久化在 `shared_prefs/pj_prefs.xml` 的 `theme_mode`。本模拟器存的是 `light`（历史上手动选过浅色），于是 `Pj.dark=false`，系统偏好被显式选择压住 —— 这是设计行为（用户显式选择优先），不是漏做。
- **判据**: 系统深色不生效时，先 `run-as … cat shared_prefs/pj_prefs.xml | grep theme_mode`：是 `light` 就到设置页「外观」切「跟随系统」再取证；只有 `theme_mode=system` 时仍不深色，才算缺陷。
- **证据**: 孪生 R368：`theme_mode=light` 时首页浅色（`r368-g` 首版截图、状态栏深）；tap 设置页「跟随系统」`[554,581][785,683]` 后 `theme_mode=system`，首页转深（`r368-g-dark13-home.png`）、记录页 `显示 46 / 46` 可读（`r368-h-dark13-records.png`）。
- **状态**: 观察（取证口径，不改代码）

## L-640 开机补推留痕是约 8.5s 的固定窗口，`pull` 的结局取决于「窗口内有没有抛错」

- **Seen**: 1×（孪生 R368，补 `pull=failed` 档）
- **症状**: 停掉服务端造「网络全断」，冷启后 `boot_push_last_v1` 仍写 `"pull":"begin"`（界面「拉取还没回来」），怎么等都不变 `failed`；换 500 桩立刻变 `"pull":"failed"`。
- **根因**: `noteBootPushEnd` 在开跑后约 8.5s 落盘（固定窗口，来自开机广播 `goAsync()` 的 10s 约束）。pull 走多候选地址轮询，全断网时连接超时比窗口长 → 落盘时还在 `begin`；只有「立刻回错」（500/4xx）才在窗口内抛进 catch → `failed`。
- **判据**: 想复现 `pull:"failed"` 必须用**快失败**服务端（`STUB_CODE=500 node r352-stub500.js 7801`）；「服务端全停」只能复现 `begin`，不能当验证 failed 的手段。
- **证据**: 孪生 R368：全停服务端冷启 → `{"state":"ok","pull":"begin","ms":8562}`（`r368-dev-d.db`）；500 桩冷启 → `{"state":"ok","pull":"failed","ms":8447}` +「但拉取没成功（网络没通或超时）」（`r368-dev-e.db`、`r368-f-pull-failed-500.png`）；恢复真服务端 → `{"pull":"ok","ms":8503}`（`r368-dev-f.db`）。
- **状态**: 观察（取证口径；若以后把留痕改成「等这一轮真结束再写」，此窗口消失）
## L-641 往 debug 包私有库回写：`run-as cp /sdcard/…` 会被拒，走 `/data/local/tmp` + `cat >`

- **Seen**: 1×（主线 R369，造坏草稿）
- **症状**: `adb push x.db /sdcard/r369e.db` 成功，`adb shell run-as com.xiaoke799.pregnancyjournal cp /sdcard/r369e.db databases/pregnancyjournal.db` 回 `cp: bad '/sdcard/r369e.db': Permission denied`；随后再取库回读，内容仍是旧版（改动没生效，也不报错）。
- **根因**: `run-as` 切到 app uid 后**读不到** `/sdcard`（scoped storage 只给 app 自己的 `/sdcard/Android/data/<pkg>`），而 `/sdcard` 顶层文件属 `u0_aX` 之外。同一件事还会撞上 `run-as … sh -c 'cp…; rm…'` 的「等待用户授权超时」。
- **判据**: 回写私有库用三步 —— ①`adb push x.db /data/local/tmp/x.db`（该目录 world-readable）；②`adb shell chmod 644 /data/local/tmp/x.db`；③`adb shell "run-as <pkg> sh -c 'cat /data/local/tmp/x.db > databases/pregnancyjournal.db'"`。写回前先 `run-as … ls -l databases/`，有 0 字节的 `-journal` 就 `run-as … rm -f databases/pregnancyjournal.db-journal`（单条单文件删，别一次删多个）。写回后必须再 `exec-out run-as … cat` 回读一次断言字段真的变了。
- **证据**: 主线 R369：`cp` 被拒 → 换三步法 → 回读 `meta.photo_edit_draft_v1 = enc1:AsSfvplcoqazeG3wgI8H4`（坏密文，`r369-dev-g.db`），冷启后 `PjAlbum: 相册编辑草稿解不开…已丢弃并置空` 成立（`r369-i-corrupt-dropped.png`）。
- **状态**: 观察（取证手法）

## L-642 装包那一瞬间模拟器可能整个消失，别当成「包坏了 / 装不上」

- **Seen**: 1×（主线 R369）
- **症状**: `adb install -r r369-release-signed.apk` 输出 `* daemon not running; starting now at tcp:5037` + `adb.exe: failed to get feature set: device 'emulator-5554' not found`；`adb devices` 只剩真机，`Get-Process qemu*` 为空 —— 看上去像「装 release 失败」。
- **根因**: `adb daemon` 重启的同时 AVD 进程退出（本机一次偶发；与包本身无关，同一包重启 AVD 后一次装上）。之前的 debug→release 覆盖也是这个时刻，容易被误判成「签名不一致把设备搞崩」。
- **判据**: `install` 报 `device not found` 时先 `adb devices` + `Get-Process qemu*`：没有 `emulator-5554` 就重开 AVD（`emulator.exe -avd Pixel_10_Pro_XL -no-snapshot-load`，约 25 秒回 `device`），再 `install -r` 一次；装完必须核对「数据还在」（记录页 46/46、相册 3 张），别只看 `Success`。
- **证据**: 主线 R369：报错后重启 AVD → `Success`、记录页 `显示 46 / 46 个记录项`、相册 `共 3 张照片`、`run-as` 回 `package not debuggable`（`r369-k-release-records.png`）。
- **状态**: 观察（环境偶发）

## L-643 相册卡「编辑」按钮的 y 随描述长短漂移，点击坐标每条都要重新 dump

- **Seen**: 1×（主线 R369，浪费了一轮）
- **症状**: 同一次会话里，改完描述再回相册，按上一轮记下的坐标点「编辑」没命中（点进了预览），随后 `input text` 落到空处、`keyevent 4` 把 App 退到桌面，取证白跑一趟。
- **根因**: 相册卡高度跟着描述文本行数变（描述从空变成一行 → 卡片变高），下面所有按钮整体下移；本机 dump 实测同一张卡的「编辑」从 `[144,1408][213,1456]` 漂到 `[144,1491][213,1539]`。
- **判据**: 相册 / 记录 / 日记这类「内容会变高」的列表，进入页面后**每次点击前都重新 `uiautomator dump` 取 bounds**，不要复用上一次的坐标（沿用 L-581 的口径，本轮是同类第二次踩）。
- **证据**: 主线 R369：`r369a.xml` 的 `[144,1408]…` vs `r369i.xml` 的 `[144,1491]…`；第一次按旧坐标点到预览（`r369-g-state.png` 显示已在桌面）。
- **状态**: 观察
## L-644 「N 条本地数据无法解密」是按表懒计数的，别把它当全库扫描结果

- **Seen**: 1×（孪生轮 R369）
- **症状**: 往两表各埋一行坏密文（`daily_record.blood_glucose_1h` + `diary_entry.content`）后，设置页只报「**1 条**（每日记录 1 条）」，进了一趟日记页再回来才变「2 条（日记 1 条、每日记录 1 条）」。第一眼像「日记那行的坏密文没被发现」。
- **根因**: 隔离与计数都在**读取路径**上，不在启动扫描上：`SyncStore.rows(table)`（`SyncStore.kt:1390`）一边读一边 `openRowPayload`，解不开就 `quarantineUnreadable` 写 `enc_unread:`/`unread_ts:` 两枚 meta 并删本地副本；设置页的 `unreadableByTable()`（`SyncStore.kt:523`）只数 meta 里的标记。没被任何页面读过的表，坏行自然还没标记。
- **判据**: ①「N 条」= 已读过的表里的坏行数，不是全库体检结果；怀疑还有坏行就**逐页读一遍**（记录 / 日记 / 产检 / 相册 / 产后）再看设置页；②被隔离的表在页面上呈现为**空态**（日记页会显示「还没有日记」），这是设计而非静默丢行 —— 标记与计数都在，且重拉能回；③重拉成功的唯一判据是 `meta.enc_unread_repull_last_v1.ok=true` + `enc_unread:*` 残留清零，banner 才消失。
- **证据**: 孪生轮 R369：`r369t-d2.db` 只有 daily 的标记（日记 0）→ 设置页「1 条」（`r369t-a-unreadable.png`）→ 进日记页后 `r369t-c-unreadable2.png` 变「2 条」→ 重拉后 `r369t-d3.db` 两枚标记全清、`daily_record` 4 行（日期 12-14/24/25/26 各 1 行，无重复）。
- **状态**: 观察
## L-645 冲突页「谁改的字段」只能靠 outbox 那一瞬的 base 快照，而且必须单独 AAD

- **Seen**: 1×（R370 主线）
- **症状**: 冲突卡一直是三列 diff（项目 / 服务器 / 手机），但分诊那句只能写「哪几个是对方改的、哪几个是你改的，冲突记录里看不出来」—— 用户要在一堆数字里自己猜哪边改了什么，最容易选错版本、丢掉另一边的改动。
- **根因**: 服务端 `sync_conflict` 只存了手机提交的整份 payload 与服务端当下的整行，**没有 base 内容**；客户端的 outbox 也只有 `base_updated_at`。要判归属，必须在**本地排队那一刻**自己留一份「改之前这一行长什么样」。
- **判据**: ①base 必须写在 `enqueueUpsert` 里、`upsertRow` **之前**读旧行（反过来拿到的是自己刚写的内容）；②落盘要封成 `enc1:`（它同样可能带日记正文/体重血糖），且 AAD 要用 `表|行id|outbox_base` 与 payload 分开 —— 共用 AAD 时把 base 密文挪进 payload 那格还能解开，冲突页就会把「改前的值」当成「要写上去的值」摆给用户；③拿不到 base（本地新建行 `{}`、老库 NULL、解不开）时**一律不渲染标签**，不猜；④三向比只认相等关系：`base==手机` ⇒ NAS 改的、`base==服务器` ⇒ 你改的、两边都不同 ⇒ 两边都改；数值要容 `1` 与 `1.0`。
- **证据**: R370：离线勾清单条目 → outbox `base_values` 457B、首 22 字符 `enc1:Auic5MgmmF7bSa2FL`、`key_version=2`；NAS 侧签名 PUT 改名后 push 判冲突 → 卡上「名称 = NAS 改的」「是否勾选 = 你改的」「必做项 = NAS 改的」（`r370-e-conflict-card.png`）；点「用手机那份」后 conflict/outbox 各 0、三格 0/0/0。
- **状态**: 观察

## L-646 三向 diff 会把「早就存在的两端漂移」显影，别当成这一轮改出来的

- **Seen**: 1×（R370 主线）
- **症状**: 只改了 `is_checked` 一个字段、NAS 侧只改 `name`，卡片上却冒出第三个字段「必做项 服务器 0 / 手机 1」，标签写着「NAS 改的」。第一反应是「我是不是多改了一列」或「服务端乱写了」。
- **根因**: 本地 `sync_row` 里这一行的 `is_mandatory` 早就是 1，而 NAS 上是 0 —— 这是**更早某轮留下的漂移**，base 快照如实记着「手机上次看到的是 1」，于是服务器那个 0 相对 base 就成了「NAS 改的」。标签的语义是「相对你上次看到的版本，这一边动了这一列」，不是「这次冲突里谁动的」。
- **判据**: ①看到标签里出现**自己没碰过**的字段，先查 `sync_row.payload` 与 `NAS 同 id` 这两份的真实值，再决定是否当成回归缺陷；②这类漂移能解释「为什么这一行会冲突」—— 两端本来就不一致，只要手机一提交就必然撞版本；③修漂移只有两条路：把 NAS 改成手机那份、或让 pull 覆盖本地（行不能 dirty），**不能靠「再点一次保存」**，那会写第三次 base。
- **证据**: R370：`acff6793…`（清单「产检病历」）本地 `is_mandatory=1` / NAS `0`，卡片第三个字段即此；收尾把 NAS 写回 0（`08:16:23`）、本地仍是 1（pull 未覆盖，行非 dirty 但游标已越过）。
- **状态**: 观察

## L-647 截图必须走 `adb exec-out`，写成 `adb shell "exec-out …"` 会静默产出一张「报错文本」而不是图

- **Seen**: 1×（R371 孪生轮）
- **症状**: 命令回 `exit 0`、目标文件确实生成了（还能被 `Read` 当图片打开失败或显示乱码），但内容是 `/system/bin/sh: exec-out: inaccessible or not found`。当时以为「截图成功了」，直到核对文件大小/内容才发现整段取证过程缺一张 before 图。
- **根因**: `exec-out` 是 **adb 客户端自己的子命令**（二进制直通、不经过设备 shell），不是设备上的可执行文件。套进 `adb shell "exec-out screencap -p"` 就变成了让 `/system/bin/sh` 去执行一个叫 `exec-out` 的命令 —— 报错写进 stdout，被 `>` 原样重定向成「图片」。
- **判据**: ①截图一律 `& $adb -s <serial> exec-out screencap -p > <file>`（`exec-out` 放在 adb 后面）；②取完立刻校验字节数（正常截图数百 KB），小于 ~10 KB 或开头是 ASCII 就一定是报错串；③`run-as … cat databases/x.db > f` 同理走 `cmd /c "… exec-out …"`，不要套 `shell`。
- **证据**: R371：`adb shell "exec-out screencap -p" > r371-a-….png` 落盘内容为 `/system/bin/sh: exec-out: inaccessible or not found`，同轮改用 `adb exec-out screencap -p > r371-b-evict-after.png` → 485,588 B 正常。
- **状态**: 观察

## L-648 从设备取下来的「原件备份」不要就地改，改了就没有原件可复原

- **Seen**: 1×（R372 主线轮）
- **症状**: 为了让客户端走本机慢拉桩，把 `run-as` 取出的 `shared_prefs/pj_prefs.xml` 直接在自己这份「备份」上改成 `10.0.2.2:7802` 再 push 回设备。收工要复原时，同一路径下已经是改后的那份，原值（`base_url 10.0.2.2:7801 / lan_base 192.168.1.190:7801 / tailnet_base 100.64.7.5:7801`）只剩前一轮终端输出里的一行行打印。
- **根因**: 「从设备取出来」和「我准备推回去」被当成同一个文件用了。备份的意义是**逐字节记录设备原状**，一旦被就地覆盖，它就不再是备份，而是「我自己造的另一份配置」。
- **判据**: ①取原件 → 立刻 `Copy-Item` 出一份 `*-orig.xml` 只读留着；所有改造都在副本（`*-mock.xml`）上做；②复原时 push 的是原件那份，不是「我记得原值」重建的那份；③同理适用于设备库快照（`r372-c0.db` 是原件，改 since 只能产出 `r372-c1.db`）。
- **证据**: R372：改了 `r372-prefs-orig.xml` 的内容并推回设备，复原时 `Select-String base_url` 回 `<string name="base_url">http://10.0.2.2:7802</string>`（原件已丢），只能按开工时打印的四行原值用正则逐键重建，再从库回读确认。
- **状态**: 观察

## L-649 改了 `pj_prefs.xml` 必须 force-stop 冷启，进程里缓存的线路不会跟着文件变

- **Seen**: 1×（R372 主线轮）
- **症状**: 运行中把 prefs 里的 `base_url / lan_base / tailnet_base / last_good_base` 都写回 7801，界面还在跑；接下来几轮同步全部 `round done … err=连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络或组网已连上`（此时哪怕有一发 push 刚成功过，之后也一律超时）。
- **根因**: 端点是进程启动时读进内存的（`Prefs` + `ApiClient` 的线路候选），`SharedPreferences` 文件被外部改写不会通知正在运行的进程，也不会触发重新读取 —— 它仍按老地址（已被我停掉的 7802）连，连不上就报「都不通」。
- **判据**: ①改 prefs 之后一律 `am force-stop` + `monkey` 冷启，让新值生效，再判断「通不通」；②看到「局域网和组网都没连上」同时确认服务端在听、桩已停，先怀疑 prefs 未生效，而不是先怀疑网络；③收工复原 prefs 后也要冷启一次并跑出 `round done err=null` 才算复原完成。
- **证据**: R372：09:19:33 一发 `pushed=1` 成功后，09:19:53 / 09:20:23 连续两轮 `err=连接超时…`；`am force-stop` + 冷启后恢复，随即服务端回读到日记 `r372diary / 09:20:59`（该轮 push 成功）。
- **状态**: 观察

## L-650 设置页「缓存与重建」卡在网络/推送卡**之前**，从底部往上找会滑过头

- **Seen**: 1×（R373 孪生轮，2026-12-26）
- **症状**: 进设置页后连滑 3 次落到「内置组网（Tailscale）→ 企业微信/飞书/钉钉 推送」，再滑就到底部「关于 + 赞赏码」；用 `xml -match '缓存与重建'` 逐次上滑 6 次都没命中，以为卡片被条件隐藏或本轮版本缺失。
- **根因**: `MeScreen.kt` 的 `LazyColumn` 顺序是 `… 孕期管理（915）→ 孕期切换（1081）→ AuditSection(549) → PushSection(558) → AboutCard(590)` —— 缓存与重建卡（`SettingsAudit.kt:681` 的 `SectionCard(title = "缓存与重建")`，挂在 `AuditSection` 里）排在推送卡**上面**，离页尾还有一整张「推送 + 关于」的距离；从底部往上滑过头就会直接越过它。另外 `SectionCard` 的标题与正文可能被合并成一个可读节点，纯文本 grep 也可能命不中标题。
- **判据**: 设置页从上往下顺序 = 外观 → 孕期管理 → 孕期切换 → 数据对账 + 缓存与重建 → 内置组网 → 推送（企业微信/飞书/钉钉）→ 关于/赞赏。找不到缓存卡时**先 dump 当前屏文本**，看到 `现在可清：…（阈值 40 MB / 15000 行 / 250 MB）` 就说明已经在卡内，不必再滑。
- **证据**: R373 `r373d.xml`（网络卡 + 推送卡首屏）、`r373e.xml`（已到底部「关于/赞赏」）、`r373f.xml`（含 `现在可清：图片 0 个 · 临时副本 0 个 · 已同步行 1 条（30 天口径）` 与「立即检查并清理缓存」`[495,743][850,806]`）。
- **状态**: 观察

## L-651 内层「签名 401 → 校准 → 原地重试」会把失败吞掉，外层计数器永远不涨

- **Seen**: 1×（第 374 轮，注入 +1 小时时钟偏差真跑）
- **症状**: 注入 `clock_skew_ms=3600000` + 新鲜 `clock_check_at_ms` 后飞行模式冷启、离线勾选、再联网：logcat 有 `PjClock: 按响应 Date 头校准时钟偏差 -346ms` 与 `round done: pushed=1 pulled=1 err=null`，**没有** `签名被拒` 行；设置页「签名被拒」停在 10 次不涨，用户完全看不出「刚飘过一次」。
- **根因**: `ApiClient.callRaw` 里 `if (e.sigFail && !sigRetried)` 自己把 401 拿去做「校准 Date 头 + 原地重试一次」，重试成功就直接返回业务结果；`SyncEngine.runRound` 的 `catch` 只在重试仍失败时才拿到异常。计数器写在 catch 里，于是「被内层治好」的失败一次都不记。
- **判据**: 想看「最近有没有飘」不能只看外层次数——凡是内层会自愈的失败（签名 401、`Date` 校准），都必须在自愈处回调一次「事件已发生」，否则计数只记「治不好的那次」。
- **证据**: 改代码前三处对照：`PjApi: 签名被拒（请求时间偏差过大（超过 5 分钟），请检查手机时间是否自动同步），已按响应 Date 校准，原地重试一次` → 无 `PjSync` 对应行；改后（`api.onSigRetry = { sync.noteSigRetry() }`）同档位复跑出现 `W PjSync: 签名 401 已按 Date 头校准并原地重试（累计 11 次）`，服务端 `包被 is_checked=1 updated_at 2026-26 10:35:04`，release 包设置页同步显示「（上次 18:35）」。
- **状态**: FIXED（`SyncEngine.noteSigRetry()` + `ApiClient.onSigRetry` 钩子 + `MeScreen` 诊断行时刻；`fail:sign` 语义改为「签名 401 事件数（含内层原地重试）」，同一趟最多 +2）

## L-652 `bumpFail` 是读-改-写，两路并发同时 +1 会丢一次更新

- **Seen**: 1×（第 374 轮，同一次 401 被 pull / push 两路同时处理）
- **症状**: 两路 logcat 都打印「累计 11 次」，`meta.fail:sign` 终值 11；按事件数应为 12（10 → 12）。界面读数是「签名被拒 11 次」，比真实事件少 1。
- **根因**: `bumpFail(key)` = `val n = store.meta(key)?.toIntOrNull() ?: 0; store.setMeta(key, (n + 1).toString())`，两个线程各自读到 10、各自写 11，后写覆盖先写；`meta` 表没有「就地自增」的口径。
- **判据**: 任何「计数/水位」类 meta 键只要可能有并发写者（pull 与 push、前台与后台节拍），都不能用「读出来 +1 再写回」，要么用 `UPDATE meta SET v = CAST(v AS INTEGER) + 1` 原子自增，要么把整个自增段串行化。
- **证据**: `12-26 10:35:04.306 W PjSync: 签名 401 已按 Date 头校准并原地重试（累计 11 次）` 出现两次（`4392` 与 `4406` 两个线程），随后 `r374-f-settings-diag-new.png` 与 `r374-j-release-settings.png` 均显示「签名被拒 11 次」；基线库 `r374-d3.db` 该键为 10。
- **状态**: FIXED（第 376 轮：`SyncStore.bumpMetaCount(key)` 用「`INSERT OR IGNORE` 建行 → `UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)` → 回读」一个事务内完成，`bumpFail` 与 `noteSigRetry` 都改走它。真跑复核：基线 `fail:sign=10` 注入 +1h 偏差后两路 401，logcat 打出「累计 11 次」与「累计 12 次」两个不同数字，库终值 12 = 10 + 2；R374 同档位是「11 / 11、终值 11」）

## L-653 坏密文行被移出 `sync_row` 后，列表页只剩「正常空态」，用户看不出是「数据丢了」还是「本来就没写」

- **Seen**: 1×（第 375 轮，`r359-corrupt.js` 打坏日记行密文后冷启）
- **症状**: 日记页显示「还没有日记 / 记录孕期的每一天，留住珍贵的回忆」并给「写第一篇日记」按钮，与真·空库完全一样；能说明问题的只有设置页「缓存与重建」卡里的红字「1 条本地数据无法解密（日记 1 条）」。若用户不进设置页，会以为日记被删了。
- **根因**: 解密失败的处理是「行从 `sync_row` 摘除 + 写 `meta.enc_unread:<table>|<row_id> = <field>@<ts>` + 设置页按表懒计数」（R369 口径，防静默丢行）。列表查询只看 `sync_row`，摘除后自然查不到；列表页没有读这个计数，所以三态里只剩「空」。
- **判据**: 任何「把行从主表摘走、改成侧表标记」的错误处理，都必须让**用户当前所在的那个页面**知道「有 N 条被摘走了」，不能只在一个远离现场的设置页报数；否则「不静默丢行」只在库里成立，在界面上仍是静默。
- **证据**: `r375-b2-diary-unreadable.png`（日记页空态）对照 `r375-c-settings-unread.png`（设置页红字 + 「从 NAS 重拉这几行」按钮）；库侧 `r375-d2.db` 显示 `sync_row` 已无 `diary_entry` 行、`meta.enc_unread:diary_entry|dy-4c57bedd-… = content@1798281901198`；回写 `r375-d0.db` 后列表恢复（`r375-d-diary-recovered.png`）。
- **状态**: 观察中（符合现行规范「置行 unreadable + 设置页报 N 条」，不算违背；建议列表页顶部加一行「N 条数据无法解密，去设置页处理」，待排期）

## L-654 同名重复清单行 + 直接改服务端：客户端 `pulled=0` 不收敛，还会把「push 已生效」看成「没生效」

- **Seen**: 1×（第 376 轮，离线勾「产褥垫」→ 联网 applied，随后用 `PUT /checklists/items/:id` 复原）
- **症状**: 三个互相矛盾的读数同时出现：① logcat `round done: pushed=1 pulled=1 err=null`；② 按 id 查服务端 `e38b223e`（记住的那条）`is_checked=0 updated_at 10:48:12` 一动不动；③ 界面清单从 3/89 变成 4/89。之后把 `602bf670` 置回 0（`updated_at 11:21:18`、再 `11:24:10`），客户端冷启两次仍是 4/89，且日志 `pulled=0`。
- **根因**: 服务端 6 条 checklist 里同名「产褥垫」有 6 条（`fe5882e9`/`45bd59fc`/`54a646ab`/`e38b223e`/`602bf670`/`aa100cf2`），本地看到的行不一定是记住 id 的那条 —— 本轮 push 实际落在 `602bf670`（`updated_at 11:18:29`），按老 id 回读当然「没生效」。复原时第二次 `PUT` 的 `updated_at 11:24:10` 落在客户端已推进的游标之后，而 `pull` 是增量拉，`since` 之前的新时间戳它看不见，于是 `pulled=0`、界面停在 4/89。
- **判据**: ① 回读清单类改动，必须**按 `updated_at` 变化去找行**，不能按「我记住的 id」断言成败——同名重复行下 id 会挑错；② 任何「直接改服务端」的复原动作，`updated_at` 必须落在客户端当前游标**之后**，否则要么靠 App 里点一次（走 push），要么等一次全量 pull；③ `pulled=0` 不等于「服务端没改」，先比对 `meta.since` 与该行 `updated_at`。
- **证据**: `.verify/<round>-srv.db` 分组查询「产褥垫」六行中 `602bf670 c=1 upd=2026-12-26 11:18:29`，其余五行 `c=0`；客户端 `r376-d2.db` 中 `e38b223e` 为 `checked=0 local_seq=6 dirty=0 su=2026-12-26 10:48:12`、`outbox=0`、`conflict=0`；复原前后两次 `PUT`：`code=0 {"name":"产褥垫","is_checked":0,"updated_at":"2026-12-26 11:21:18"}` 与 `11:24:10`；多次冷启 logcat `round done: pushed=0 pulled=0 err=null`，界面 `r376-d-release-checklist.png` 与 `r376p.xml` 均为「全部 4/89 · 4%」。
- **补充（第 377 轮库对账，改写为「误判」）**: 用 debug-resigned 包取库对账后确认**同步并不缺**：本地 `is_checked=1` 共 4 条（`1d4133c7` 身份证（NAS 改）、`f9dbbed7` 新生儿衣服、`1ca3237a` 身份证 `su=2026-12-26 11:20:44 local_seq=1 dirty=0`、`fb1af355` 新生儿衣服），服务端这 4 个 id 全部 `is_checked=1` 且 `updated_at` 与本地 `server_updated_at` 逐一相等；服务端另有 `ff59c160` 身份证=1，但**本地没有这一行**（不计入 89 分母）。所以 `4/89` 是两端一致的真值，R376 记的「基准 3/89」只是少勾一条时的旧快照。真正成立的只有「按记忆 id 回读同名重复行会误判 push 成败」这半条。
- **判据（补）**: ④ 判「同步没收敛」必须**比 id 集合**（本地已勾 id ⊆ 服务端已勾 id 且 `updated_at` 相等），不能比计数；计数差一条时，先问「是不是真的多勾了一条」。
- **状态**: 观察中（症状真实但结论纠正：`4/89` 为真值，不是未收敛；教材价值在「按 id 回读同名重复行 + 直改服务端时间落在游标之后」两条判据）

## L-655 基准计数不带 id 清单：事后分不清「多勾一条」和「同步没对上」

- **Seen**: 1×（第 376→377 轮，清单基准 `3/89` vs 收工 `4/89`）
- **症状**: 交接只留下「基准 3/89、本轮 4/89、未收敛」三句话，没有已勾 id 清单；下一轮要判断「是同步缺陷还是真的多勾了一条」，只能重新装机取库、逐 id 和 NAS 比对，白花半轮时间（R376 甚至已按「未收敛」写进 README 与简报）。
- **根因**: 清单页只显示聚合计数（`全部 x/89 · y%`），不带哪几条被勾；库里 `sync_row` 又是按行存 JSON，同一个 `<name>` 在服务端有 6 份重复（L-654），肉眼对账必然挑错行。计数是**派生量**，任何一格变动都可能是「数据真的变了」也可能是「同步没跑」——单看计数无法区分。
- **判据**: ① 收工/交接写「基准计数」时，必须同时留**已勾 id 集合**或直接留库快照（`r377-d0.db` 这样 150 KB 的文件比一句话便宜）；② 复核差异先比 id 集合与 `server_updated_at`，一致就判「真值变了」，不一致才查同步；③ 界面层若想省事，可在清单页调试行显示「已勾 id 前 6 位 × N」。
- **证据**: `r377-d0.db` 已勾 4 条 id（`1d4133c7` / `f9dbbed7` / `1ca3237a` / `fb1af355`）与 `r377-srv.db` 同名 id 的 `is_checked`、`updated_at` 完全一致；`r377-b-checklist-4of89.png` 显示 `全部 4/89 · 4%`；服务端另有一条本地不存在的 `ff59c160`，说明「服务端已勾数」≠「界面分母内已勾数」。
- **状态**: 观察中（判据可用，尚未在交接模板里固化成必填项）

## L-656 收工复原只信「回写命令 exit 0」：简报写 outbox 0，设备库其实是 1

- **Seen**: 1×（第 377 轮收工 → 第 378 轮开工取库时发现）
- **症状**: R377 简报与 README 都写「设备库回 `r377-d0.db`（outbox/conflict 均 0）」，收工核对清单也打了勾。下一轮（R378）开工第一件事取库，得到的是 `sync_row 111 / conflict 0 / **outbox 1**`，内容是上一轮实验注入的 `r358-err-1`（`state='error'`、`error='r358 注入：4xx 失败箱（取证用）'`、`key_version=0`）；`boot_push_last_v1` 还记着 `{"state":"partial","pending":1,"failed":1}`，设置页会把它算进「失败 1」。
- **根因**: 收工复原的判据只用了「命令返回成功」——`push`/`chmod`/`run-as cat >` 三跳的 exit code 都是 0，但**回写的那份 db 文件本身就带着注入 op**（R377 先取 `r377-d0.db`、又在同一条链上做过 `d1/d2`，最终回写的不是干净的 d0）。写入成功 ≠ 内容正确；设备库没有版本号也没法事后察觉。
- **判据**: ① 收工复原必须**回读断言三格**：`outbox`、`conflict`、`enc_unread:` 计数，并把结果写进简报（不是写「已复原」四个字）；② 复原所用 db 必须是本轮**开工时取的那份基线**，不要用中途产物；③ 造过的测试残留（例如注入 op）要在同一轮显式删掉，并在 README 写「删了什么 op_id」，免得下一轮把它当用户数据供起来。
- **证据**: `r378-d0.db` 的 `outbox` 行 = `r358-err-1 / checklist_item / 1d4133c7-469c-4b99-aa69-ac11ec9811e0`；清理后 `r378-clean.db` 回读 `["ob","cf","sr"] → [0,0,111]`；回写设备后再回读 `r378-d2-verify.db` 得 `[0,0,111,0]`。
- **状态**: 观察中（判据已落进本轮收工流程，尚未固化成脚本）

## L-657 抢救快照会被按库内容重写：只「导入后删文件」挡不住已放弃的 op 复活

- **Seen**: 1×（第 379 轮，`r358-err-1` 在 R378 删过之后又出现）
- **症状**: 一条用户/测试已从 `outbox` 删掉的 `state='error'` op，每次冷启都回到队列；设置页「待同步 1 条（失败 1）」「失败 1 条」永远归不了零，`安全重建本地缓存` 永远被拒（提示「还有 1 条未同步，已停止重建」），而用户什么也没做。
- **根因**: `files/outbox-rescue.json` 不是一次性快照，而是**每次 outbox 变动按库内容重写**的镜像（`SyncStore.snapshotOutbox()`）。链条是：导入 → 库里有 op → 后续任何变动重写快照（此时快照里含该 op）→ 用户显式删掉 op（没有变动，快照没跟着变）→ 下次冷启把文件里的 op 导回。R364 只修了「导入时别立刻重写」的竞态，没修「文件里始终留着已放弃 op」。
- **判据**: ① 任何「从文件回灌队列」的机制都必须有**幂等键记账**（本轮 `meta.outbox_rescue_seen_v1`，按 op_id 只导一次，环形留 50 个），不能只靠「处理完就删文件」；② 判「这条 op 是不是复活了」看 `created_at`（复活的时间戳与上次完全相同，不会更新）；③ 收工复原要连 `files/` 一起核对（`ls -l files/`），别只对库。
- **证据**: `r379-d0.db` 的 `outbox` 行 `r358-err-1 / created_at 1798285114459`（与 R377 注入时一模一样）；`run-as cat files/outbox-rescue.json` 得 `[{"op_id":"r358-err-1",…"state":"error","error":"r358 注入：4xx 失败箱（取证用）"}]`；修后同条件（文件仍有 op、库 `outbox 0`）冷启一次 `r379-d3.db` 仍为 `outbox 0`，`meta.outbox_rescue_seen_v1 = ["r358-err-1"]`。
- **状态**: FIXED（第 379 轮 `data/SyncStore.kt`：`META_RESCUE_SEEN` + 跳过已导入 op；真跑 A/B 通过）

## L-658 回写私有库必须在「调试包」阶段做：装回正式包之后再 `run-as` 会失败，旧态留在界面上

- **Seen**: 1×（第 380 轮收工复原时）
- **症状**: 收工想复原，先 `install -r r380-release-signed.apk`、再想 `run-as … cat x.db > databases/pregnancyjournal.db` —— `run-as` 回 `package not debuggable: com.xiaoke799.pregnancyjournal`，库没写进去。界面继续挂着上一轮的「有 1 天的身体记录读不出来」红条（截图 `r380-c-release-home.png` 里红条仍在），看上去像「新代码没生效」，其实是**数据没复原**。
- **根因**: 正式包 `android:debuggable=false`，`run-as` 整体不可用（这条本身是设计目的，不是缺陷）；而「装哪个包」和「库是什么内容」是两件独立的事 —— 装包不会覆盖 `databases/`。顺序错了就把两件事搅在一起：包换了、库还是坏的那份。
- **判据**: ①收工复原固定四步顺序：**装调试包（重签）→ 三步回写库 → 回读三格（`sync_row / outbox+conflict / enc_unread`）→ 再装正式包 → 冷启看界面**；②「界面还是旧态」先怀疑库，别先怀疑包 —— 用「红条是否消失」和「三格计数」两个独立面互相印证；③装正式包那一步不要顺手删库，删了就真没数据了。
- **证据**: 第 380 轮 C8：错序 → `run-as: package not debuggable`、dump `banner_present=True`；按四步重做 → `r380-d3-verify.db` 回读 `sync_row 111 / outbox 0 / conflict 0 / enc_unread 0`、dump `banner_present=False`、「本周变化」回到 `[84,670]`。
- **状态**: OPEN（流程规范，无代码可改；已写进本节收工口径）

## L-659 `gradlew ... | Select-Object -First N` 会掐断管道：构建可能半途被掐，产物时间戳停在上一批

- **Seen**: 1×（第 380 轮 `assembleRelease`）
- **症状**: 为了「只看几行日志」写了 `.\gradlew.bat :app:assembleRelease --console=plain 2>&1 | Select-String 'BUILD|error:' | Select-Object -First 5`。输出只到 `> Task :app:dexBuilderRelease` 就没了，命令还返回退出码 0；`app\build\outputs\apk\release\*.apk` 四个文件时间戳仍是 `19:21:47`（上一批）—— 看上去「构建没跑 / 包没重打」。
- **根因**: PowerShell 的 `Select-Object -First N` 在拿够 N 条后**关闭上游管道**，`gradlew`（外部进程）的标准输出被掐断，进程被提前终止或不再被等待；`BUILD SUCCESSFUL` 那一行因此永远到不了终点。产物是否落盘完全看被掐时跑到哪一步 —— 本次恰好 `package` 已经写完（`21:22:35`，但日志里看不到），另一次可能就真停在 `dexBuilder`。
- **判据**: ①跑 Gradle **一律重定向到文件**（`.\gradlew.bat … *> .verify\xxx-build.log`）再 `Get-Content -Tail`，不要接 `Select-Object -First` / `| more` / `| head`；②怀疑「包没重打」时看三个独立面：`outputs\apk` 时间戳、`build\tmp\kotlin-classes\<variant>\*Kt.class` 时间戳、`BUILD SUCCESSFUL in Ns` 日志行；③「退出码 0」不代表构建成功 —— 被掐的管道也回 0。
- **证据**: 第 380 轮：掐断那次产物 `19:21:47`（与 `21:22:35` 的实际落盘不符，日志里没有 BUILD 行）；改 `*>` 落盘后重跑 `BUILD SUCCESSFUL in 1m 13s / 51 actionable tasks: 2 executed, 49 up-to-date`，`kotlin-classes\release\TodayScreenKt.class` 与 `StatsScreenKt.class` 均为 `21:22:17`、四 ABI APK `21:22:35`，与新代码一致。
- **状态**: OPEN（PowerShell 用法规范）

## L-660 客户端冷启会按服务端清单修剪本地 conflict 行：人造冲突测不了「冲突行不被清理」，修剪后还留孤儿标记

- **Seen**: 1×（第 381 轮，兑底「混合场景只清已同步」造场景时）
- **症状**: 为了让「冲突未解决的行不得被清理」上真机取证，直接往客户端库 `conflict` 表 `INSERT` 一条本地冲突（`r381-mix-cf` / `checklist_item` / `1ca3237a…`）。冷启后设置页「现在可清…已同步行 4 条」——比设计的 3 条多 1，而那多出来的正是「有冲突」的那一行；回读库 `conflict` 表 **0 行**。与此同时 `meta` 里多出一条 `enc_unread:conflict|r381-mix-cf`（`detail@…`），而它对应的 conflict 行已经不存在了。
- **根因**: 客户端的冲突清单以**服务端为真源**：每轮同步把 `GET /sync/conflicts` 的结果与本地 `conflict` 表对齐，服务端没有的本地冲突会被删掉（本地表只是缓存，不是权威）。于是「本地写一条冲突」这种造法在冷启那一刻就失效：行被删 → `EVICT_WHERE` 里 `NOT EXISTS (SELECT 1 FROM conflict …)` 不再成立 → 该行变成「干净可清」。孤儿标记则是因为冲突 `detail` 解不开时先记了 `enc_unread:conflict|<id>`，随后行被剪掉、标记没人回收。
- **判据**: ①想验「冲突行不被清理」，**必须让服务端也有冲突**（真冲突链路：离线勾一条拿 `outbox.row_id` → `r370-srvname.js` 改服务端字段 → 关飞行 push 得冲突），本地 `INSERT` 出来的冲突不算数；②看到「可清数比预期多 1 条」，先查 `conflict` 表还剩几行，而不是怀疑 `EVICT_WHERE` 写错；③`enc_unread:` 前缀不止 `表|row_id` 一种形态，冲突用的是 `conflict|<id>`，配额统计时要一并看。
- **证据**: 场景库 `r381-d1.db`：`conflict 1`，`1ca3237a` 的 `server_updated_at=2026-11-01`；冷启后 `r381-d2.db`：`conflict 0`，可清名单里 `1ca3237a` 出现（4 条），`meta` 多出 `enc_unread:conflict|r381-mix-cf = detail@1798294516965`；清理后 `r381-d3.db`：该行被清（`gone4=0` 命中它），孤儿标记仍在（`enc_unread` 计数 1 → 2）。
- **状态**: OPEN（机制符合设计，教训是「造场景的方法错了」；孤儿标记的回收未做，留待评估是否在剪冲突时一并清 `enc_unread:conflict|<id>`）

## L-661 复原库要连 `files/outbox-rescue.json` 一起清：否则上一轮的人造 op 会在冷启被导回

- **Seen**: 1×（第 381 轮收工复原）
- **症状**: 验证完把基线库 `r381-d0.db`（`outbox 0`）三步回写、冷启，回读却是 `sync_row 111 / outbox **1** / conflict 0 / enc_unread 0`；那条 op 是上一轮造场景用的 `r381-mix-op`（`state='error'`，`created_at 1798291266486`，与我写入时一模一样）。看上去像「库没写进去」，其实库写进去了 —— 是抢救快照把人造 op 又送回来了。
- **根因**: `files/outbox-rescue.json` 是「每次 outbox 变动按库内容重写」的镜像（L-657 已记）。造场景时 `outbox` 里有了 `r381-mix-op` → 快照被重写成含它的版本 → 复原回写「没有这条 op」的基线库 → 冷启 `restoreRescuedOps()` 把快照里的 op 导回。L-657 的 `outbox_rescue_seen_v1` 记账只防「已经导出过一次的 op 被反复导入」，**新 op 第一次导入它是允许的**，正好绕过它。
- **判据**: ①收工复原顺序补一步：**先 `run-as rm -f files/outbox-rescue.json`，再回写库，再冷启回读三格**（顺序反了就等于没删）；②「回写后计数不对」先看 `files/` 有什么，再看库；③人造 op 用完就清，别留在库里跨轮 —— 它会被快照记住。
- **证据**: 首次复原后 `r381-d4-verify.db`：`outbox 1`，op 字段即 `r381-mix-op / update / error / r381 混合清理场景（人为造）`；`run-as … ls files` 显示 `outbox-rescue.json` 存在；删文件 + 再回写 + 冷启 → `r381-d5-verify.db`：`sync_row 111 / outbox 0 / conflict 0 / enc_unread 0`；正式包冷启 `r381d.xml`「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」。
- **状态**: OPEN（流程规范；与 L-657 互补：L-657 修的是「重复导入」，本条是「首次导入也会带回来」）

## L-662 真冲突链路下「冲突未解决的行永不被清理」首次取证成立：预演计数天然排除它，清理后行 + op + 冲突三件完整保留

- **Seen**: 1×（第 382 轮，兑底「冲突行不被清理」首次用真冲突跑通）
- **症状**: 本轮不再用「本地 INSERT 假冲突」（L-660 已证这条路测不出东西），改为真链路：飞行模式在清单页勾一条 → 关飞行 → NAS 侧 `PUT` 改同一行 `name`（`updated_at` 变新）→ 冷启 push 触发冲突。随后把 5 条 `checklist_item`（4 条干净已同步 + 1 条正是冲突行）的 `server_updated_at` 一起改到 `2026-11-01`，点「立即检查并清理缓存」。
- **根因**: `EVICT_WHERE`（`SyncStore.kt:2496`）里除 `dirty=0` 外还并联三条 `NOT EXISTS`：`outbox` 同 `table+row`、`conflict` 同 `table+row`、`meta k='enc_unread:'||…`。冲突行的 `dirty` 本来就是 1（push 被拒后不清 dirty），且它的 op 留在 `outbox`、冲突行留在 `conflict`，三重条件全部命中 ⇒ 不进候选。所以**预演和审计报的是 4 条而不是 5 条**，这是正确行为，不是少算。
- **判据**: ①造「冲突行不被清理」现场必须走真冲突链路（离线写 → 服务端改同字段 → 联网 push），本地假冲突会在冷启被服务端清单修剪（L-660）；②「N 条改期了但审计只报 N−1」先数 `conflict` 表行数，别怀疑 `EVICT_WHERE`；③验收要看三件同时成立：`sync_row` 里该行还在、`outbox` 里它的 op 还在、`conflict` 里它的冲突还在。
- **证据**: 场景 `r382-d3.db`（5 条 ageing 后 `sync_row 111`）；设置页预演 `[108,638][1214,692]`「现在可清：图片 0 个 · 临时副本 0 个 · **已同步行 4 条**（30 天口径）」；清理审计原文「手动清理|原因=手动清理；基础数据整表跳过（pregnancy）；已同步行 4 条（checklist_item 4，30 天前）；已 VACUUM；水位 库 152 KB · 行 111 → 库 148 KB · 行 **107**」；回读 `r382-d4.db`：`rows 107 / kept_conflict_row 1 / kept_clean 0 / outbox 1 / conflict 1 / dirty 1`。
- **状态**: VERIFIED（兑底「冲突行不被清理」由 Not run 转 ✅；L-660 的造场景方法随之废弃）

## L-663 冲突「用手机那份」是整行覆盖，不是只写冲突字段：没冲突的字段也会被手机值带回服务端

- **Seen**: 1×（第 382 轮解决真冲突时）
- **症状**: 冲突卡字段级 diff 只列 2 个字段（`名称`=NAS 改的、`是否勾选`=你改的），点「用手机那份」后回读服务端行：`{"id":"acff6793…","name":"产检病历","is_checked":1,"updated_at":"2026-12-26 15:00:17"}` —— `is_checked` 从服务端的 0 变成 1（这是手机的改动，符合预期），但 `updated_at` 与客户端 `sync_row.server_updated_at` 完全一致（15:00:17），说明这一次 PUT 是把**整份客户端 payload** 作为新版本提交。
- **根因**: 解决冲突走的是「以某一版为胜者整行 upsert」：把选中的 payload 解回明文、按业务键提交、拿回新的 `updated_at`，再在同一事务里写 `sync_row.server_updated_at`、清 `dirty`、删 `conflict` 行。字段级 diff 只负责**展示归属**，不负责**逐字段合并** —— 选边就是选整行。
- **判据**: ①文案口径要守住「选一边会把另一边的改动丢掉」（设置页冲突卡已有这句），不要让人以为会做字段级合并；②验证「解决是否落库」看三格：`conflict 0 / outbox 0 / dirty 0` 且 `sync_row.server_updated_at` = 服务端新 `updated_at`；③收工复原服务端行要用签名 `PUT` 把被改的字段写回基线（本轮 `r382-srvfix.js`）。
- **证据**: 解决前 `r382-d5.db` 前态 `conflict 1 / outbox 1 / dirty 1`；点 `[180,2093][393,2154]`「用手机那份」后 `r382-d5.db`：`rows 107 / outbox 0 / conflict 0 / dirty 0 / sua "2026-12-26 15:00:17"`；服务端快照 `r382-nas.db` 同 id 行 `name 产检病历 / is_checked 1 / updated_at 2026-12-26 15:00:17`；设置页同步卡随即回「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」。
- **状态**: OPEN（设计如此；待用户在「是否要做逐字段合并」上表态，README 交接已写）

## L-664 `r337-write.js` 的 WHERE 里写短 row_id 前缀不命中：UPDATE 静默 0 行，审计计数对不上还以为是清理逻辑错

- **Seen**: 1×（第 382 轮造 5 条 ageing 场景时）
- **症状**: 一版 `UPDATE sync_row SET server_updated_at='2026-11-01 00:00:00' WHERE row_id IN ('e38b223e','80e72992','1d4133c7','602bf670','acff6793-f6db-…')` 只改了最后那条（因为只有它写了全 id），前四条短 id 一行没命中；探测返回 `COUNT(*)=1`。此时若直接装机跑清理，会得到「已同步行 0 条」，很容易误判成 `EVICT_WHERE` 或预演算错。
- **根因**: `row_id` 是完整 uuid（`e38b223e-…`），`IN ('e38b223e')` 是等值比较，短前缀永远不等。上一轮 R381 能命中是因为它用的是 `LIKE`/全 id 的另一套写法。
- **判据**: ①改期/筛选一律写 `row_id LIKE '前缀%'`，或先 `SELECT row_id` 取全 id 再回填；②写完**必须**用 `COUNT(*)` 复核命中行数（本轮正确值是 5）；③`r320q.js` 多条 SQL 只回第一条结果，别把第一条的返回值当第二条的答案。
- **证据**: 第一版 `r382-d2.db` 只有 1 条 11-01（`acff6793…`）；改写成 `LIKE '…%'` 后 `r382-d3.db` `COUNT(*)=5`；随后设置页预演才正确报「已同步行 4 条」（5 减冲突行 1，见 L-662）。
- **状态**: OPEN（工具用法；探针不改，纪律补一条）

## L-665 并发的验证套件会重启服务端：7801 拒连时 App 报「连接超时」，重拉必然 ok:false —— 别改代码、别 kill

- **Seen**: 1×（第 383 轮，主线真跑重拉时撞上）
- **症状**: 红条「立即重拉这几行」点了两次，等 9 s / 22 s 后回读都是 `enc_unread 1`、`back 0`、`enc_unread_repull_last_v1 = {"ok":false,"err":"连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络或组网已连上"}`。同期 `Test-NetConnection 127.0.0.1:7801` = False、`GET /health` 被拒绝，`Get-NetTCPConnection -LocalPort 7801` 返回空。R382（20 分钟前）同一台机器同一端口还是通的。
- **根因**: 不是 App 也不是服务端代码 —— 是**别的会话在跑验证套件**：`Get-CimInstance Win32_Process -Filter "Name='node.exe'"` 的 CommandLine 里能看到 `tools\verify\run_all_suites.js`（23:14 起）、`tools\verify\e2e_restore_partial_fail.js`（23:16:50 起）、以及**重新起过**的 `-r tcp_shim.js app\server\node\server.js`（23:16:50）。旧实例（R382 时的 PID <pid>）已消失，新实例没绑 7801（或端口被那套件的桩占着），于是设备侧连接被拒。
- **判据**: ①「端口不通」先看 `node.exe` 的 CommandLine，再看 `Get-NetTCPConnection`（后者在 Windows 上常回空，L-637）；②**不要 kill** `tools\verify` 下的进程，那是别人的套件；③这种环境下「重拉成功」跑不出来，只跑失败路（L-632 口径：没拉成不清标记、红字保留），把成功路写 Not run 并在 README 交接里说明等 7801 恢复后补；④不要把「连接超时」当真断网 —— 真断网要先关飞行模式再复跑，本轮 `airplane_mode_on` 一直是 0。
- **证据**: `r383-d2/d3/d4.db`：`enc_unread 1`、`back 0`、`last.ok=false / left=1`；`Test-NetConnection 127.0.0.1 -Port 7801` = False；`Invoke-WebRequest http://127.0.0.1:7801/health` = 「由于目标计算机积极拒绝」；进程表三条 CommandLine 如上。
- **状态**: OPEN（环境判据；等 7801 恢复后补一次 `ok:true` 截图即可闭环，孪生轮可接手）

## L-666 红条有了「立即重拉」按钮，但缺「上次重拉没成功」这句：失败时用户看不懂为什么点完没变化

- **Seen**: 1×（第 383 轮红条入口上线后）
- **症状**: 点红条里的「立即重拉这几行」后，Toast 说「正在从 NAS 重拉」，红条和数字却都没变（因为 `ok:false`）。这句结局只出现在**设置页**的无法解密卡上（`repullLast` 读取 `enc_unread_repull_last_v1`），红条本身完全不知道上一次失败过。
- **根因**: 第 383 轮只给 `UnreadRowsBanner` 加了 `onRepull`（动作），没有把 `enc_unread_repull_last_v1` 传进去（展示）。文案口径在设置页与红条之间出现分叉：设置页说「上次重拉没成功：<err>」，红条什么都没有。
- **判据**: ①红条入口一旦上线，「失败要说话」必须同源 —— 与设置页共用同一份 `last`（`ok / at / left / err` 四个字段）；②验收时要在 7801 不可达的环境下点一次，确认红条上出现「上次没拉成：<原因>」而不是只有 Toast；③不要给红条另写一套失败文案。
- **证据**: `r383-d4.db` `enc_unread_repull_last_v1={"ok":false,"at":1798298182992,"settled":0,"left":1,"err":"连接超时…"}`；`r383b.xml` 红条仍只有原文案 + 按钮，无失败行；设置页同轮未截图（R362 已证该行存在）。
- **状态**: FIXED（第 384 轮）：`Components.kt` 新增共享 `unreadRepullLine()`，`UnreadRowsBanner` 加 `lastRepull` 参数，五页调用点全部传 `store.meta(META_UNREAD_REPULL_LAST)`，`MeScreen` 内联三分支同源收口 —— 六处一份文案；真跑失败路 dump `r384d.xml` 红条第三行逐字出现「上次重拉没成功：连接超时…」，成功路 `r384d2/d4.db` `ok:true left:0` 时不占版面

## L-667 单条 `run-as … rm -f` 也会「等待用户授权超时」：整条不执行、结果未知，收工时别盲重试

- **Seen**: 1×（第 383 轮收工复原）
- **症状**: 一条只含 `& $adb -s emulator-5554 shell "run-as <pkg> rm -f files/outbox-rescue.json"; "rm done"` 的命令，直接返回「等待用户授权超时」，没有任何输出 —— 与 R381 记的「≥3 条 adb 命令 / 含 `rm` 的复合命令会超时」不同，这次只有**一条** `rm`。
- **根因**: 授权闸门是按命令内容判的：出现 `rm -f` 这类删除动作就要求放行，与会话是否在前台、命令条数无关。超时即「未执行」，库与文件都没被动过，不能当成已删。
- **判据**: ①收工复原前先 `run-as … ls files` 确认 `outbox-rescue.json` 到底在不在 —— 本轮它**本来就不存在**（没产生 outbox 变更），跳过删除是安全的；②`rm` 超时后不要连跑同一条命令重试（会继续卡授权），改用「先确认存在 + 单独的 `cp`/覆盖写」路径；③`cp`/`push`/`chmod`/`monkey`/`screencap` 不受这条限制，本轮照常可用。
- **证据**: 命令返回只一行「等待用户授权超时」；随后 `run-as … ls files` 输出 `diet_recipes.json / diet_safety.json / pending-photos / profileInstalled`（无 rescue 文件）；回写基线后冷启回读 `r383-d5-verify.db` = `111/0/0/0/0`，证明「跳过 rm」不影响复原结论。
- **状态**: OPEN（工具纪律；与 R381 那条「≥3 条 adb 命令」合并记：**任何含删除动作的 adb 命令都可能卡授权**）

## L-668 `adb pull` 用了相对名 + 前一步 `Set-Location` 到了仓库根：文件落到别处，`ReadAllText` 报找不到

- **Seen**: 1×（第 384 轮真跑取证）
- **症状**: 一条命令里先 `Set-Location '<repo>'`（为起隔离服务端设环境变量），后面 `adb pull /sdcard/r384e.xml '<repo>\.verify/<round>e.xml'` 成功打印「1 file pulled」，但后续 `[IO.File]::ReadAllText('<repo>\.verify/<round>e.xml')` 报 `Could not find file '<repo>\r384e.xml'`，整条命令 exit 1、后半段（库回读）完全没跑。
- **根因**: 该命令实际把 pull 目标写成了相对名（`r384e.xml`），相对路径以当时 cwd（`<repo>`）解析，于是 dump 落在仓库根；随后 `Set-Location .verify` 再读，路径对不上。前几步能跑通是因为那些命令里 pull 目标写的是绝对路径。
- **判据**: ①一条 PowerShell 里 `Set-Location` 换过目录后，任何 `adb pull` / `screencap > file` / `node script.js` 的文件参数都必须写**绝对路径**；②命令报「找不到文件」时先看它是不是落在上一个 cwd，而不是重跑取证；③读文件前用 `Resolve-Path` 或 `Test-Path` 兜一层，能立刻暴露路径错。
- **证据**: 命令输出 `/sdcard/r384e.xml: 1 file pulled` 紧接 `Could not find file '<repo>\r384e.xml'`；`Copy-Item '<repo>\r384e.xml' '.verify/<round>e.xml'` 后读取正常，判定 `BANNER GONE`。
- **状态**: OPEN（工具使用约定，写进本轮 README 的操作注意）

## L-669 停自己起的隔离服务端之前，先拿 `nas-data\.instance.lock` 的 pid 对一遍：别停到别人套件起的那个

- **Seen**: 1×（第 384 轮，为造「重拉失败」主动停服务端）
- **症状**: `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` 一次列出 7 个 node 进程（本地助手与其他桌面程序 都在里面），只有最后一个带 `-r <repo>\tools\verify\tcp_shim.js app\server\node\server.js`。仅凭 CommandLine 无法区分「本会话 23:53 起的」与「别的会话起的同款」。
- **根因**: 同款启动命令会被多个会话重复使用，CommandLine 长得一样；真正的归属证据是 `STORAGE_DIR` 下 `.instance.lock` 里写的 pid（服务端自己写的单实例锁）。
- **判据**: ①要停服务端时先 `Get-Content nas-data\.instance.lock` 拿 pid，与刚查到的 node pid 对上再 `Stop-Process`；②lock 里的 pid 与任何存活 node 都对不上 ⇒ 是陈旧锁，别顺手删，先确认 7801 到底是不是通的；③停完立即用 `Test-NetConnection 127.0.0.1:7801` 确认 False，再点按钮造失败 —— 否则失败可能只是「连上不回包」，口径完全不同。
- **证据**: `nas-data\.instance.lock` = `38668`，与 node 列表里唯一带 tcp_shim 的进程一致 → `Stop-Process -Id 38668` → 3s 后 `TcpTestSucceeded=False` → 点按钮得 `ok:false, err=连接超时…`（dump `r384d.xml`）；重启服务端 6s 后 True，再点即恢复 `111/0/0`。
- **状态**: OPEN（操作约定，已在 README 第 384 轮记录）

## L-670 「重拉没成功」的后半句固定是「联网后再点一次」：5xx / 4xx / 401 也被当成网络问题，把人往死路上引

- **Seen**: 1×（第 384 轮红条失败行上线后核查，第 385 轮修）
- **症状**: 红条失败行 = 「上次重拉没成功：<err> —— 这几条还在等 NAS（NAS 上原件还在）；联网后再点一次「立即重拉这几行」。」但真跑 500 桩时 `<err>` 是「NAS 服务暂时不可用（HTTP 500），稍后自动重试」，4xx 桩时是「stub 400」；这两种都不是「没联网」，照这句话点一百次也不会好，用户还会以为手机网络有问题。
- **根因**: `settleUnreadRepull(ok, err)` 只把失败原因落成**一句中文文本**（`err`），界面没有机器可判的档位字段，只能一律贴「联网」这条建议。`net/Errors.kt` 里其实早就把失败分好档（`FailKind`：Offline / ServerDown / Auth / Signature / Rejected / Tls / Unknown），只是没往结算里带。
- **判据**: ①任何「失败后给下一步建议」的界面，判据必须是**结构化的档位**（`kind`），不得从中文 err 里做字符串匹配；②`kind` 直接取 `FailKind.name`，一处定义、多处引用；③旧 meta 没有 kind 时要能兜底（按 Offline 文案），不能因此崩或静默；④真跑必须至少覆盖「不是网络的失败」一档（500 或 4xx），否则这条永远测不出来。
- **证据**: `r385b.xml` 第二行含「（5xx / 限流）—— 原件还在 NAS 上，过一会儿再点」；`r385-d2.db` meta `{"ok":false,"left":1,"err":"NAS 服务暂时不可用（HTTP 500），稍后自动重试","kind":"ServerDown"}`；`r385c.xml` 第二行含「NAS 拒绝了这次重拉（4xx）—— 到设置页看失败箱里的原因再处理」；`r385-d3.db` meta `kind:"Rejected"`；恢复真服务端后 `r385-d4.db` `111/0/0` + `kind:""`。
- **状态**: FIXED（第 385 轮）：`settleUnreadRepull` 增 `kind` 参数并写进 meta，`SyncEngine` 传 `_status.value.failKind?.name`，`unreadRepullLine()` 按档选建议，六处同源。

## L-671 「从没拿到回执」把 append 表也算进去：设置页永远挂红，安全重建被永久拦住

- **Seen**: 1×（第 386 轮主线，从 R385 收工态顺手核查暴露）
- **症状**: 设置页「缓存与重建」卡长期同时写「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」与「从没拿到回执 2 条」，红字永不消失；拆开看那 2 条是「宫缩记录 1 条 + 宫缩计时 1 条」，本地一条都没改过、也没排过 op。更严重的是点「安全重建本地缓存」时自检报「还有 2 条本地数据从没拿到同步回执（NAS 上没有备份），已停止重建」—— 三项全空也建不了。
- **根因**: `neverSyncedCount()` 数 `sync_row.server_updated_at IS NULL OR = ''`，但 `contraction` / `contraction_session` / `fetal_movement` / `fetal_movement_session` / `dose_checkin` 在服务端是 **append 表**（没有 `updated_at` 列，`services/sync.js` 的 `wanted` 过滤从不回 `updated_at`，也不进增量拉取），这些行**结构上永远拿不到** `server_updated_at`。同一列被当成「没交付」的证据，口径就从「未同步」漂成「未交付过 / 交付了没回执 / 压根没有 updated_at 这回事」三义。
- **判据**: ①凡是用 `server_updated_at IS NULL` 判「未同步 / 从没拿到回执」的计数，都必须显式排除 append 表（客户端 `APPEND_TABLES` 一份，服务端 `sync-tables.js` 一份，两处对得上）；②append 行的同步正确性只由 outbox op 的 `applied` 回执保证（`Audit.kt` 顶部早写过这条，但计数没跟着走）；③「安全重建」这类一键动作的前置门槛，每一格都要能归零 —— 某格若永远 ≥1，等于把这功能关掉；④给用户看的计数必须能拆到「哪张表几条」，只给总数分不清「多勾一条」与「同步没对上」（承 L-655）。
- **证据**: 改动前 `r386a.xml` 首行逐字「全部已同步（0 条待传 / 0 条冲突 / 0 条失败） · 从没拿到回执 2 条」；第一版只拆表（未排除 append）`r386b.xml`「从没拿到回执 2 条（宫缩记录 1 条、宫缩计时 1 条）」；第二版排除 append 后 `r386c.xml` 无回执行，`r386-d5-verify.db` 仍 `never_raw=2`（行没删，只是不计入）；点安全重建 `r386d.xml`「会先自检：还有 0 条未同步、0 条从没拿到回执」（半径 `[341,1637][427,1698]` 取消、`[875,1637][1045,1698]` 确认重建），截图 `r386-c-settings-noarray.png` / `r386-d-rebuild-guard0.png`。
- **状态**: FIXED（第 386 轮）：`SyncStore` 新增 `APPEND_TABLES` + `APPEND_NOT_IN`，`neverSyncedCount()` 与新增的 `neverSyncedByTable()` 都排除 append 表；`SettingsAudit` 把回执行拆成单行并带中文表名 + 一句「这两行不矛盾」的解释。

## L-672 超时文案把「连上了没回包」说成「两个网都没连上」

- **Seen**: 1×（第 387 轮孪生，弱网挂起桩 `r367-hang7801.js`，一次真跑里连撞 5 次读超时）
- **症状**: 7801 上的桩接受连接、读完请求体、永不回包；App 每 30s 读超时一次，`PjSync round done` 的 `err` 全是「连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络或组网已连上」。用户按这句去改网络只会把好网络改坏。
- **根因**: `HttpURLConnection` 默认「写第一段请求体时顺手建连」，建连超时与读超时抛的是同一种 `SocketTimeoutException`；`callOnce` 里请求体写在 `conn.apply{}` 内，没有任何「已经握上手」的中间信号，`mapIoError(e)` 只有一份超时文案。
- **判据**: 一次超时失败，能不能在客户端判出「TCP 已建立」。能 → 两档文案；不能 → 只能靠猜。
- **证据**: 改后同场景 `err=NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）—— 数据没丢，过一会儿再试，别改网络设置`（`r387-pjsync.log` 16:39:25/16:39:55/16:40:25/16:40:56/16:41:42 五次）；桩被 kill 后同一支 else 分支命中 `NAS 连上了但连接中途断了（Connection reset）`；真服务端回来后 `err=null`。库里 `111/0/0/0` 不变（`r387-d5-verify.db`）。
- **状态**: FIXED（`net/ApiClient.kt`：`callOnce` 显式 `connect()` + `onConnected` 回调；`callRaw` 逐尝试记 `lastConnected`；`mapIoError(e, connected)` 两档文案。二进制下载路径 `downloadOnce` 仍未接，下轮补）

## L-673 「待处理冲突」卡的失败句丢原因，且恢复后不刷新

- **Seen**: 1×（第 387 轮孪生，挂起期间与恢复后各 dump 数次：`r387b/c/d/e.xml` 与 `r387t1..4.xml`）
- **症状**: 设置页同一屏上，同步卡说「NAS 连上了但一直没回包…」，紧邻的「待处理冲突」卡却一直说「连不上 NAS（手机没网，或设备不在线）—— 待处理冲突没丢，联网后会自动补上」；真服务端恢复、点过「立即同步」成功后，这句仍旧挂着不消失。用户看到两种说法，不知道信哪句。
- **根因**: 该卡用 `failHintOf(kind, "待处理冲突", detail = null)` 渲染，自己的读失败原因（`ApiException.message`）没传进去，只能落回 `Offline` 的默认句；且失败后没有「恢复即重拉」的触发点，句与计数一起冻住。
- **判据**: 失败句里能不能看到本次失败的**具体原因**；连通后**下一次渲染**里那句是否消失。
- **证据**: `r387b.xml` / `r387t1..4.xml` / `r387e.xml` 同一句原样出现 5 次以上；同期 `r387-pjsync.log` 已是新口径文案与 `err=null`。
- **状态**: FIXED（第 389 轮孪生：`ui/MeScreen.kt` 两处 —— ① `detail` 只传**带中文的原始 message**，拿不到退回中性句（不再把 `failHint()` 的整句当 detail 二次渲染）；② `LaunchedEffect(status.failKind)` 在同步档位变化时补拉一次冲突清单，成功即清 `conflictFail`。真跑：挂起桩下卡内显示「NAS 连上了但一直没回包…」，真服务端回来后点「立即同步」20s 内该卡整卡消失（`r389-e.xml` → `r389f.xml` 里 `待处理冲突` 命中 0 次））

## L-674 数 `enc1:` 的行数判加密覆盖率会骗人 —— 必须按字段查

- **Seen**: 2×（R388 主线，`daily_record` 4 行里只有 1 行带 `enc1:`，第一眼判成「3 条漏加密」；R397 孪生，自查脚本里写了一句 `payload LIKE '%"weight":"%'` 当「明文残留扫描」，`daily_record` 命中 17 行——全是 `"weight":"enc1:…"` 的密文，17/17 全是假阳性）
- **症状**: SQL 统计「每张表有多少行的 `sync_row.payload` 里带 `enc1:`」时，`daily_record` 得 4 行 / 1 行密文、`contraction*` 得 1 行 / 0 行密文，看起来像加密没覆盖到。直接把 payload 摊开，才发现那几行白名单字段（`weight` / `blood_glucose_*` / `blood_pressure_*`）全为 `null`，**一个可加密的值都没有**，0 个 `enc1:` 本来就是正确结果。
- **根因**: `sync_row` 的加密是**按字段白名单**生效的（`payload` 是明文 JSON，只有白名单字段的值写成 `"enc1:…"`），不是「整行加密」。于是「行里有没有 enc1:」同时混合了两个变量：这一行有没有白名单字段的值、白名单有没有生效。空值不加密（避免给 null 造密文），行的密文数天然可以是 0。
- **判据**: 判覆盖率只认字段级 SQL：`payload LIKE '%"<字段>":"enc1:%'`（字段名带引号，避免命中 `note_enc1` 这类前缀）；判「某行该加密却没加密」必须是「该字段在 payload 里有非空值」且「值不是以 `enc1:` 开头」。行级 `LIKE '%enc1:%'` 只能用来粗筛「这张表有没有在用加密」，不能用来报缺口。
- **证据**: `.verify/<round>-d0-verify.db`（155,648 B，force-stop 后取）+ 分组 SQL 结果表（checklist_item 89/0、checkup_report 6/6、contraction 1/0、contraction_session 1/0、daily_record 4/1、diary_entry 1/1、pregnancy 3/0、pregnancy_photo 3/3、prenatal_checkup 3/3），以及 `daily_record` 四行 payload 全文（12-24 那条 `blood_glucose_1h="enc1:Aln7vuAQ…"`，其余三条白名单字段全 null）。同一批数据还查出明文边界：宫高 / 腹围 / 宫颈长度 / 羊水指数 / 脐动脉 SD / 估重 / 血红蛋白 / 孕囊与孕囊三径 / `daily_record.note` 均明文（不在白名单）。
- **状态**: OPEN（判据已写进 README「加密字段清单」与「数据契约」，代码未改 —— 因为本来就没错；下次审计照字段级 SQL 走即可）

## L-675 协程被取消也算「读失败」—— 失败卡上印出英文异常串

- **Seen**: 1×（第 389 轮孪生，第一版修 L-673 后真跑，设置页「待处理冲突」卡的失败句变成 `The coroutine scope left the composition`）
- **症状**: 第一版把 `conflictFail.message` 直接当 detail 下发后，卡里出现的不是中文原因，而是 `The coroutine scope left the composition`（Compose 在页面离开组合后启动协程抛的 `IllegalStateException`）。更糟的是这张卡本身就是「上一次读失败」的残影：用户什么都没做，只因为离开过设置页，再进来就多一张报错卡。
- **根因**: `reloadConflicts()` 用 `runCatching{}` 一把兜，把 `CancellationException`（页面离开组合 → `LaunchedEffect` 被取消）也归进「读冲突清单失败」，写进 `conflictFail`；而 detail 透传链路只认「有没有 message」，不认「message 是不是给用户看的」—— 英文异常串于是原样上屏。
- **判据**: ① 取消（离开页面/重组）不得产生失败卡：同一次进出设置页，`conflictFail` 只应在真实读失败时被置位；② 卡片上的句子必须是中文、且说的是「连不上 / 服务忙 / 被拒」这类用户能行动的事，出现英文异常类名即判缺陷。
- **证据**: 第一版 `r389d.xml` 卡内正文 `The coroutine scope left the composition`（y=1701 那行，与 `点上面的「重试」重新读取。` 同卡）；第二版 `r389e.xml` 同位置为「NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）—— 数据没丢，过一会儿再试，别改网络设置」。
- **状态**: FIXED（`ui/MeScreen.kt`：`reloadConflicts()` 改 `try/catch(CancellationException){throw}/catch(Throwable)` + `finally` 复位 `conflictBusy`；detail 取值加「必须含中文字符」过滤，不符合退回「网络或服务暂时不可用 —— 待处理冲突没丢，检查网络后重试」）

## L-676 一次性全量重拉只兜住「装包那一趟」，游标越过历史行后手机永远看不到

- **Seen**: 1×（R390，用药方案 2 条 vs 0 条，且提醒 0 条）
- **症状**: 服务端 `dose_plan` 有 2 条同一孕期档案的方案（叶酸 `updated_at 2026-12-13`、优甲乐 `2026-12-18`），客户端 `sync_row` 里 `dose_plan` 0 行、「我的方案」是空态、「今日用药」只有手机上自己刚建的那一条；`reminder` 同样 0 行。用户视角是「家人在网页端配好的用药方案，手机上永远看不到」。
- **根因**: `sync/SyncEngine.kt` 的「历史补齐」只认 `meta.full_pull_v1` 是否为空。库从基线快照恢复 / meta 被整份回写之后，标记还在（`full_pull_v1=1`），但 `since` 已被推到 `2026-12-26 18:13:57` —— pull 是 `updated_at >= since` 的增量，12-13 / 12-18 那两条永远落在游标之前，再怎么点「立即同步」都不会回来。
- **判据**: 判断「两端是不是同一份数据」不能只看同步是不是 200、outbox 是不是 0；要拿**服务端库逐表的行数与业务键**和客户端 `sync_row` 对一遍。`full_pull_v1=1` 只证明「曾经拉过一次全量」，不证明「现在的库里有什么」。
- **证据**: 服务端 `SELECT id,name,pregnancy_id FROM dose_plan` → 2 行、`pregnancy_id` 与当前档案一致；客户端 `SELECT table_name,COUNT(*) FROM sync_row WHERE table_name IN ('dose_plan','reminder')` → 无行；修复后冷启 `logcat -s PjSync:I` 得 `round done: pushed=0 pulled=380 err=null`，同一查询变成 `dose_plan 2 / reminder 3`，界面「我的方案」出现叶酸与优甲乐（`r390-a-doseplans-audited.png` / `r390m.xml`）。
- **状态**: FIXED（R390 改为「按龄全量对账」：`meta.full_pull_at_v1` + `FULL_AUDIT_MS=7 天`，超龄或首趟就把 `since` 退回 null；时间戳只在 pull 真回来才落，抛错留空下次重走）

## L-677 拿「111 行基线库」当两端一致的证据会假绿：它缺 157 行历史

- **Seen**: 1×（R390 全量对账后的差分）
- **症状**: 多轮收工口径都是「库四格 `111/0/0/0`」，看起来干净又整齐。R390 触发一次真正的全量拉取后，客户端镜像变成 268 行：`diary_entry 1→30`、`daily_record 4→25`、`checklist_item 89→177`、`reminder 0→3`、`dose_plan 0→2`、`prenatal_checkup 3→8`、`checkup_report 6→8`、`postpartum_record 0→2`、`lab_result 0→2`、`custom_checkup 0→3`。
- **根因**: 那份 111 行库是历次「三步回写基线」留下的快照，`since` 被写死在一个晚于大量历史行的时间点；「四格 0/0/0」只说明没积压未同步数据，不说明镜像与服务端齐全。于是「界面能打开、清单 4/89、设置页全部已同步」全都成立，但底下少 157 行照样看不出来。
- **判据**: 「同步正常」与「数据齐全」是两件事。前者看 outbox/conflict/failed 三格与 applied 回执；后者必须**按表比行数或业务键**（现在最省事的做法是每 7 天的全量对账，拉完对比 `sync_row` 分表计数）。
- **证据**: `r390-d1-audited.db` 分表计数（`checklist_item 177 / diary_entry 30 / daily_record 25 / checkup_report 8 / prenatal_checkup 8 / custom_checkup 3 / reminder 3 / pregnancy 3 / pregnancy_photo 3 / dose_plan 2 / lab_result 2 / postpartum_record 2 / contraction 1 / contraction_session 1`，合计 268）与旧基线 `r390-d0-base.db`（111 行、上述九张表里没有 diary 多篇、没有 reminder/dose_plan/postpartum/lab_result/custom_checkup）。
- **状态**: OPEN（口径已改：不再回写 111 基线；后续每轮若要比「两端一致」，一律用分表行数而不是四格。清单侧 `checklist_item 177` 含 5 组同名重复清单，界面仍按业务键去重显示 89 项，未退化）

## L-678 二进制下载/读取没接建连分档：NAS 只是不回包，界面却说「两个网都没连上」

- **Seen**: 1×（R391 代码补齐；字段真跑 Not run）
- **症状**: JSON 请求超时已经在 R387 分好档（「没握上手」= `连接超时：局域网和组网都没连上…`，「握上手没回包」= `NAS 连上了但一直没回包…`），但**照片原图、相册缩略图、产检报告、日记插图的下载**仍只有前一句。用户看到这句会去切 WiFi、重新配对，其实 NAS 的 TCP 已经握上了，只是服务卡住。
- **根因**: `callOnce` 那次修只动了 JSON 这一条路。二进制还分散在三个 `Once` 里（`downloadOnce` 流式落盘、`getBinaryOnce` 内存读、`getBinaryCheckOnce` 条件 GET），三处都是「写/读第一段字节时顺手建连」，于是 `SocketTimeoutException` 分不清是建连超时还是读超时；外面三层的 `throw mapIoError(lastIo)` 也都漏了 `connected` 参数。
- **判据**: 凡是有 `mapIoError(lastIo, …)` 的地方，都要能回答「这条线路到底握上手没有」。办法统一为**显式 `conn!!.connect()` + `onConnected` 回调**：connect 之后抛的超时就是读超时。304/403/404 这类「结果」必须在 `Once` 里直接 return，不能被外层当成「连不上」再换线路（否则会把「文件不在了」说成「网络不通」）。
- **证据**: 改后编译 `.verify/<round>-build.log` 15s 通过、无 `e:`；`r391-debug-resigned.apk` 46,485,014 B 装机 Success。**没跑字段**：相册 3 张缩略图命中本地 ETag 只走 304，造不出下载场景；要造得停真服务端（pid <pid>）+ `r367-hang7801.js` 挂起桩 + 装 debug 包，本轮 25 分钟预算内没排上。
- **状态**: OPEN（代码已改并编译；下轮按 README 第 391 轮 H 段的四步补真跑）

## L-679 `files/outbox-rescue.json` 在 outbox 为空时也会被写成 2 字节 `{}`

- **Seen**: 1×（R391 收工核对）
- **症状**: 本轮 outbox 一直是 0/1 之间变化，收工 `run-as ls -l files/outbox-rescue.json` 却看到一个 `2 字节、时间 18:41` 的文件。按 R379/L-661 的收工规则「看到 rescue 文件就删」，会把它当成「上次测试人造 op 没清干净」的残留，白排查一轮。
- **根因**: rescue 快照的写入路径在「导出当前未推送 op 清单」这一步不看条数，空清单也落一个 `{}`。文件存在与否不代表有 op。
- **判据**: 判断 rescue 是否是残留，看**内容里有没有 op**（`{}` / 2 字节 = 空），不是看文件在不在。2 字节空快照不会让任何 op 复活，可以记账放过；要清它得在 debug 包阶段（正式包 `run-as` 不可用，单条 `run-as rm` 还卡授权，L-667）。
- **证据**: `run-as … ls -l files/outbox-rescue.json` → `-rw------- 1 u0_a235 u0_a235 2 2026-12-26 18:41 files/outbox-rescue.json`，与「本轮从未有 2 条以上未推送 op」的记录一致。
- **状态**: OPEN（建议后续把「空清单不落文件」或「收工核对先 cat 再看内容」写进脚本）

## L-680 `adb shell input tap` 吃全像素坐标，dump 的 bounds 不能再除以 2

- **Seen**: 1×（R391 进用药方案页空点）
- **症状**: 按历史笔记把 dump 里的 `bounds="[1138,1146][1282,1290]"` 取中心再除以 2，得到 (569,573) 去点「管理 ›」，屏幕毫无反应；改用全像素 (1210,1218) 立刻跳转。之前也踩过同类「按截图估坐标会空点」，但那次把结论记成了「bounds 先 `[int]` 再 `/2`」，方向反了。
- **根因**: 模拟器分辨率 1344×2992，`uiautomator dump` 的 bounds 就是**物理像素**；`adb shell input tap` 也按物理像素派发。除以 2 得到的是「我脑内 dp」而不是任何工具会用的坐标。
- **判据**: 一律 `x=(x1+x2)/2`、`y=(y1+y2)/2`（全像素），**不做缩放**；只有在自己按截图像素估算、而截图被缩小过时才需要换算。点不到时第一件事是重新 dump 取 bounds，而不是猜偏移。
- **证据**: 同一次会话两连击：(569,573) → 页面不变（dump `r391b` 仍是首页）；(1210,1218) → `r391b` 变成「用药 / 补充 … 我的方案 + 添加」。
- **状态**: OPEN（本条用于校正历史笔记里的错误口径）

## L-681 相册页顶部横幅显隐会让下方卡片整体位移（本轮实测 325px），旧坐标会点错卡

- **Seen**: 1×（R392 复原段回点「编辑」）
- **症状**: 离线保存后页首多出「还有 1 条只在这台手机上」横幅（含「上次没传成…」与「立即同步」），第二张卡的「编辑」被顶到 y=2548；补推、横幅消失后再进页面，同一张卡的「编辑」回到 y=2227。若沿用前一张截图里的坐标，会点到相邻卡片或空白。
- **根因**: 相册把「未同步提示」放在列表上方当作常规行，而不是浮层；它的出现/消失改变的是整段列表的起点。同类还有：首页「今日用药」疗程结束会整卡变高变矮、记录页顶部筛选条折行。
- **判据**: 只要页面上有**条件渲染的横幅/提示条**，任何点击前都必须重新 `uiautomator dump` 取当次 bounds；不要把「上一状态」的截图坐标当成常量。批量动作（连点三下）尤其危险。
- **证据**: `r392d.xml`（横幅在场）编辑 y=2548 / 编辑弹窗描述 y=2103；`r392e.xml`（横幅消失）编辑 y=2227。两次之间只发生了补推。
- **状态**: OPEN（口径，无代码改动）

## L-682 改「已有描述文本」只能靠框内「清空」再重输；`keyevent 123 + input text` 只能追加不能删

- **Seen**: 1×（R392 改回原值）
- **症状**: 想把 `r147-cover-photo_r392` 改回 `r147-cover-photo`，`input text` 只会追加、`keyevent DEL` 在 Compose 的 OutlinedTextField 上删不掉既有内容（历史坑 L-…「adbd input text+DEL 不清空」），于是越改越长。
- **根因**: `adb shell input` 是按键注入，不是「设置文本」；Compose 文本框的光标/选区状态由 IME 管，DEL 的 span 往往落在末尾的空选区而不是行尾字符。
- **判据**: 现场有 **trailingIcon「清空」** 时就走它（一次把整值置空），再 `input text` 整体重输；没有清空按钮的框只能接受「整值本来就要换掉」的场景，改回原值这条路行不通。判据比「移到行尾再删」可靠得多。
- **证据**: `r392f.xml` 描述框右侧有「清空」(976,2103)；点击后再输入并保存，服务端回读 `note="r147-cover-photo"` 与编辑前逐字一致。
- **状态**: OPEN（口径）

## L-683 相册编辑没有「网络保存失败」分支：离线保存是成功的，异常态在页首横幅

- **Seen**: 1×（R392 按 R390 建议去验「保存失败 → 重试」时）
- **症状**: 按 R390 的交接口径「列表 → 编辑 → 保存失败 → 重试」去相册页找证据，离线保存却直接成功并提示「已保存到手机，联网后自动同步到 NAS」，弹窗里那句红字（`saveFail`）根本没出现；误以为「离线没测到」。
- **根因**: `Repository.savePhotoMeta` 第 345 轮起改成**只写本地库 + outbox**（`upsertRow(..., localChange=true)` + `enqueue(OutboxOp)`），网络完全不在这一层；`saveFail` 只接 `onFailure`，而 `onFailure` 的成因只有「本地落盘失败」（磁盘满 / SQLite 损坏）。网络失败的可见性全部上移到同步层（页首横幅、设置页同步卡、通知栏）。
- **判据**: 相册 / 日记 / 指标这些**走 outbox** 的写路径，「保存失败」不是网络态；要验离线行为就看三处：① 保存后的成功文案是否说「已保存到手机」；② 页首横幅是否出现「还有 N 条只在这台手机上」；③ 杀进程后 `outbox` 是否仍有该 op。要验「网络保存失败」只能靠**直写**路径（相册删除、产检标记完成）或换桩。
- **证据**: `r392d.xml`（横幅原文 + 卡片新值）、`r392-d1-offline.db`（`outbox 1`）、`r392-sync1.log`（两轮退避 `pushed=0`）。
- **状态**: OPEN（口径，用于校验 R390 的交接建议）

## L-684 相册原图预览把「连上了没回包」说成「文件丢失/格式不支持」

- **Seen**: 3×（R391 修 `mapIoError(connected)` 时只改了文案生成、没查界面有没有接异常；R392 相册编辑取证时预览未跑；R393 孪生轮用 `r367-hang7801.js` 真跑暴露）
- **症状**: 挂起桩下点开相册原图预览，图区先是灰底破图标、**4 分钟内没有任何一句说明**；等三条线路各 60s 读超时走完，才弹出失败分支，文案写死为「这个文件在这台手机上预览不了 / 可能是文件已丢失，或该格式不支持（如 TIFF）/ 下载原文件」。同一台设备同一时刻，`PjSync` 打的是「NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）…」。也就是说 R391 刚加的分档，在这条最常见的二进制入口上一个字都没露，还把超时甩锅给照片/格式。
- **根因**: `ui/PhotoImages.kt` 的 `PhotoImage.fetch()` 失败时只有 `catch (e: Exception) { return@withContext null }`，把 `ApiException`（含已分好档的 message）直接丢掉了；`ui/AlbumScreen.kt` 的 `imageFailed` 分支是写死文案 + 硬编码猜测「文件已丢失，或该格式不支持（如 TIFF）」。`downloadOnce` / `getBinaryOnce` 两条路的异常同样只落在 Toast（`保存失败：…` / `下载失败：…`），页面级没有出口。
- **判据**: 二进制请求失败时，界面文案必须来自异常本身（`failKind()` + `message`），且「握上手没回包」「连不上」「NAS 拒绝了」「配对失效」四档可区分；不允许把超时写成「文件丢失/格式不支持」。另：单次超时前必须有中间态（「正在重试第 N 档 / 已等 X 秒」），不能只有一张灰图。
- **证据**: `.verify/<round>-logcat1.log`（挂起桩三轮 `round done … err=NAS 连上了但一直没回包` + `线路失败 组网 … SocketTimeoutException: timeout`）、`.verify/<round>-a-preview-loading.png`（419,207 B，4 分钟内灰图无文案）、`.verify/<round>-c-preview-recovered.png`（454,993 B，失败分支三段写死文案）、`.verify/<round>-logcat2.log` 19:41:16 行（恢复瞬间另一档 `连接超时：局域网和组网都没连上` 作同臂对照）。
- **状态**: PROMOTED → #CS-44（已写入 `docs/code-standards.md`：媒体/二进制失败文案必须来自异常本身 + 必须有中间态；修法：`PhotoImage` 回传 `Throwable?` → 失败分支按 `failKind()` 出三档，保留「下载原文件」）；**R394 已落地代码**：`PhotoImages.fetchOutcome` + `PhotoImage(onResult: Throwable?)` + `AlbumScreen` 失败分支读异常（相册原图预览这一处已真跑通过）

## L-685 二进制「握上手没回包」一次要等 4 分钟才报（三条线路 × 60s 串行）

- **Seen**: 1×（R393 孪生轮真跑）
- **症状**: 挂起桩下相册预览 19:35 打开、19:41 才出失败文案；期间 `线路失败 组网 http://100.64.7.5:7801 · SocketTimeoutException: timeout` 反复出现（19:38:16 同时 3 行，来自 3 个瓦片/原图的并发请求）。
- **根因**: 原图/报告下载默认 `readTimeoutMs = 60_000`（`checkupReportBytes`、`photoDownloadTo` 系列），失败后按线路清单（组网 → 局域网 → last_good）**串行**重试，最坏 3×60s 才汇总抛错；界面在这段完全没有计时/进度。
- **判据**: 二进制失败反馈必须在 60s 内出现第一次可见提示；串行重排总时长上限要写死（建议总和 ≤90s），且期间显示正在试第几档。
- **证据**: 同 L-684：`r393-logcat1.log`（19:38:16 三行 808 字节内并发超时、19:41 落失败分支）、`r393-a-preview-loading.png` 与 `r393-c-preview-recovered.png` 的截图间隔 = 3 分 58 秒。**R394 复测**：`r394-e-preview-fail2.png`（点重试后 28s 出文案，此时首档已标不可达）、`r394-g-preview-fail3.png`（两条线路都试，33s 仍在重试）、`r394-h-preview-fail4.png`（约 60s 落失败）。
- **状态**: FIXED（R394：预览 `readTimeoutMs` 收 30s + 去掉「fetch 失败再 recheck」的二次串行；实测 28s / 约 60s，≤90s）

## L-686 原图套用缩略图那条 12MB 上限，14.5MB 的 4K PNG 从来没预览成功过

- **Seen**: 1×（R394 主线真跑，真服务端 + 挂起桩两臂）
- **症状**: 相册卡 1「照片 · 孕肚照」在**真服务端连通**的情况下点开预览也失败，界面上给的是「这个文件在这台手机上预览不了 / 可能是文件已丢失，或该格式不支持（如 TIFF）」。而 NAS 上这个文件确实在：`nas-data\photos\album\2026\12\01f44429-1e59-479d-ba8e-5642a5f5a1eb.png`，**14,542,526 B**（用户当年用 4K 噪点 PNG 当测试图）。
- **根因**: `ui/PhotoImages.kt` 里只有一个 `MAX_BYTES = 12 * 1024 * 1024`，注释写着「视频被当成缩略图返回时」，却**同时拦缩略图和原图**。14.5MB 的原图直接被 `return null`，界面于是永远走失败分支；旧分支又是写死文案，于是「超限」被说成「文件丢失 / 格式不支持」。
- **判据**: 大小上限必须**按用途分口**：缩略图口子挡「视频当封面」（12MB）是对的；原图口子要按相册上传允许的 100MB 来设（本轮取 48MB，先保证能解）。超限文案必须带**真实 MB 数**，不能猜「是原视频」「文件丢了」。
- **证据**: `.verify/<round>-i-preview-ok.png`（460,975 B，二版代码 + 真服务端 → 仍失败，文案「NAS 返回的是几十 MB 的原视频文件，不是图片」，这句本身也是错的）；`.verify/<round>-j-preview-ok2.png`（5,857,477 B，放宽到 48MB 后同一张图正常显示）；服务端文件 14,542,526 B（`Get-ChildItem nas-data\photos` 输出）。
- **状态**: FIXED（R394：`MAX_FULL_BYTES = 48MB`，超限文案带 MB 数；缩略图口子不变）

## L-687 `exec-out screencap` 出的 5.8MB 截图读不了（base64 超 5MiB）

- **Seen**: 1×（R394 主线）
- **症状**: `r394-j-preview-ok2.png`（5,857,477 B）用 Read 打开时报 `The image's Base64-encoded size exceeds the model limit (maximum 5 MiB). Compress or crop the image and retry.` —— 截图本身是好的（字节数与预期一致），只是看图这一步失败。
- **根因**: 这张图显示的是 4K 噪点 PNG，画面几乎无冗余，PNG 压不动；工具的读图通道对 base64 有 5MiB 上限（约等于 3.7MB 的原始文件）。
- **判据**: 截图像素内容「噪点多 / 大面积渐变」时，字节数会远超平时（普通页面 0.4–0.6MB，这张 5.8MB）。超过 ~3MB 就先压成 900px 宽 JPEG（`Add-Type System.Drawing` + `InterpolationMode.HighQualityBicubic` + `Jpeg`），再读图 / 交给用户；`screencap` 的字节数校验只能证明「不是报错文本」，不能证明「能看图」。
- **证据**: `.verify/<round>-j-preview-ok2.png`（5,857,477 B → Read 报错）、`.verify/<round>-j-small.jpg`（496,059 B，900px JPEG，可正常读）。
- **状态**: OPEN

## L-688 页面横幅显隐会让整页列表位移，沿用旧 dump 坐标必点空

- **Seen**: 1×（R395 孪生轮，清单页取消勾选）
- **症状**: 断网时清单页顶部有「连不上服务器：局域网地址和组网地址都不通…」横幅，`产检病历` 行在 `180,2150-1143,2213`；恢复联网后横幅消失，同一行跑到 `180,2006-1254,2069`，按旧坐标 `700,2409` 点下去完全没命中，UI 计数仍停在 `5/89`，看起来像「点了没反应」。
- **根因**: Compose 页面顶部是条件渲染的横幅（离线提示 / 未同步提示 / 红条），横幅高度直接进入 `LazyColumn` 起始偏移，横幅出现或消失会让整页内容平移一个固定高度（清单页实测 **约 228px**；相册页 R392 实测约 325px，见 L-681）。这类位移不改变 `text`，只改 `bounds`，因此拿上一张截图或旧 `xml` 的坐标去点，必然落在别的行上。
- **判据**: 任何「先 dump → 改网络/同步状态 → 再按 dump 坐标点击」的步骤，点击前必须**重新 dump 一次**并核对目标行的 `bounds` 是否仍与缓存一致；两次 bounds 的 y 差 > 40px 就视为位移，禁止沿用。
- **证据**: `r395h.xml`（无横幅：`产检病历 180,2150-1143,2213`，`全部 5/89`）→ 按旧坐标 `700,2409` 点击后 `r395i.xml` 仍 `全部 5/89`；改点 `700,2181` 后立刻变 `全部 4/89 · 4%`（`r395-i-checklist-unticked.png`）。
- **状态**: OPEN（已写入验证步骤约束；无需改产品代码，属取证流程问题）

## L-689 PowerShell 里 `foreach(...){...} | Select-Object` 是语法错误，整条命令会被拒绝解析

- **Seen**: 1×（R395 孪生轮，想只打前 14 条 dump 文案）
- **症状**: 命令报 `Exception calling "Create" with "1" argument(s): … "An empty pipe element is not allowed."`，且**整条命令一条都没执行**（连前面的 `adb shell input tap` 都没跑），事后误以为「点了没反应」。`foreach` 语句块结束后不能直接接管道。
- **根因**: PowerShell 的 `foreach (...) {...}` 是**语句**不是表达式，语句不能作为管道左端；只有 `ForEach-Object`（`%`）、`$x | %` 或把结果收集到变量里才能接管道。本项目历史里同类坑是 `Write-Output -f` 报 "Index (zero based)"（见 KEY_FACTS），根因都属于「把 cmdlet/语句当表达式用」。
- **判据**: 需要在 `foreach` 结果上做筛选/截断时，先 `$M=[regex]::Matches($x, …)`，再 `$i=0; foreach($m in $M){ if($i -lt N){…}; $i++ }`；或 `$M | Select-Object -First N`。禁止在 `foreach` 花括号后直接写 `|`。
- **证据**: R395 第一次「取消勾选」命令因该语法整条未执行，清单仍 `5/89`；改成 `$M=` + 计数后一次成功（`r395i.xml` → `全部 4/89`）。
- **状态**: OPEN（工具用法约束，已记入本文件与后续脚本写法）

## L-690 `connected` 标记算出来却没传出去：下载五条路一直把「握上手没回包」说成「没网」

- **Seen**: 1×（第 396 轮，`ApiClient.downloadPath`）
- **症状**: 产检「下载原件」/ 相册「下载原文件」/ 视频 / 预览 / 导出这些走流式落盘的请求，卡住或对端断开时，界面说的是「连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络」——而挂起桩真跑时 NAS 明明接上了。R387（`callOnce`）与 R391（`getBinary*`）修过同一个症状，但这五条路没跟着好。
- **根因**: 第 391 轮给 `downloadOnce` 加了 `onConnected` 回调、`downloadPath` 也维护了 `lastConnected`，可循环结束时抛的是 `mapIoError(lastIo)`——第二个参数默认 `false`。**标记只写不读**，`mapIoError` 的「握上手」分支永远走不到。另外 `lastConnected` 在每次尝试开头被重置成 false，就算传出去也只会反映最后一条线路。
- **判据**: 一处「分档/分流」标记加完，必须同时检查它被谁读；`mapIoError` / `failKind` 这类文案分档函数的调用点要全仓点名。grep `mapIoError(` 只剩带两个参数的调用才算收口；跨线路失败要用「累计」语义（`everConnected`），不要用「最后一次」。
- **证据**: `.verify/<round>-g2-drop.png` + `r396p.xml`（握手后断开的桩下文案为 `NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）—— 数据没丢，过一会儿再试，别改网络设置`）；修前同一场景只能落到「两个网都没连上」那句（对照 R387/R391 的 `r387` / `r391` 证据）。
- **状态**: FIXED（第 396 轮 `downloadPath` 改 `everConnected` + `mapIoError(lastIo, everConnected)`；全仓四处调用点已全部带标志）

## L-691 弹窗里「新增一整块」会把底部按钮顶出屏幕，dump 里成 [0,0-0,0]

- **Seen**: 1×（第 396 轮，产检报告预览弹窗的失败条）
- **症状**: 在预览弹窗的按钮行**上面**插入一块 200px 的失败条后，`删除 / 下载原件 / 关闭` 三个按钮全部不可见——`uiautomator dump` 里它们的 bounds 是 `[0,0-0,0]`，点不到，用户只能返回。
- **根因**: 这个弹窗是「内容列 + 底部按钮行」的固定高度布局，内容已经接近满屏（图 + OCR 面板 + 识别文字）。再往里塞一整块（标题 + 指引 + 内嵌重试按钮），总高超出可视区，底部行被挤到窗外而不是出现滚动。和 R392/L-681（页首横幅让列表位移 325px）、R395/L-688（清单页 228px）是同一族：**新增元素的位移代价没算**。
- **判据**: 任何弹窗/页内插入新块后，必须重新 dump 并检查**每个**交互控件的 bounds 不是 `[0,0-0,0]`，且原有关键按钮 y 坐标仍在屏内。能放进现有行（把一行文本换成一列文字、把按钮标签换成「重试」）就不要另起一块。
- **证据**: `.verify/<round>-d-500.png` + `r396j.xml`（首版：`删除 / 下载原件 / 关闭` 均为 `[0,0-0,0]`）→ 改版后 `.verify/<round>-f-500-new.png` + `r396n.xml`（同一场景三按钮仍在 `y=2725–2788`，失败原句与指引挤进左侧一列）。
- **状态**: FIXED（第 396 轮改成「按钮行左侧一列文字 + 按钮标签变重试」）
## L-692 加密白名单按表维护 —— 同名字段在不同表里一半密一半明

- **Seen**: 1×（R397 孪生，逐字段审计 `r397-enc2-out.txt`）
- **症状**: `daily_record` 的 `weight` / `blood_pressure_systolic` / `blood_pressure_diastolic` 17/17、10/10、10/10 全是 `enc1:`；同一台手机、同一个库，`prenatal_checkup` 里的 `weight` / `blood_pressure` / `fetal_heart_rate` / `fundal_height` / `abdominal_circumference` / `hospital` 全是**明文**（各 1 行有值）。产检页一次就诊就写体重、血压、胎心、宫高、腹围，dump sqlite 能直接读出「哪次产检、体重多少、血压多少」。
- **根因**: `SEC_FIELDS`（`data/SyncStore.kt:374`）是**按表**列白名单，`prenatal_checkup` 只写了 `SecField("notes")` 一个字段（第 195/261 轮收编时只盯着「备注」，没盯这张表自己的指标列）。加密判据是「字段名精确匹配」，所以 `prenatal_checkup.weight` 与 `daily_record.weight` 是两条互不相干的规则——同一语义、两种隐私待遇。
- **判据**: 任何「按字段加密」的设计，验收不能只查「白名单字段是否密文」，还要做**反向核对**：把所有敏感表里「有非空值、但不是 `enc1:`」的字段逐个列出来，再按语义命名判它属于边界还是漏（R397 用 `r397-enc2.js` 一行行打印「密文 / 明文 / 空值」三桶）。同名字段跨表不一致，默认按漏处理，除非能写出「为什么这张表可以明文」。
- **证据**: `.verify/<round>-enc2-out.txt`（`[prenatal_checkup] 密文: notes=7 ／ 明文: weight=1 blood_pressure=1 fetal_heart_rate=1 fundal_height=1 abdominal_circumference=1 hospital=1`）；`.verify/<round>-enc1`…`r397-enc.js` 同一批库（`r397-d1.db` 294,912 B）。
- **状态**: FIXED（R398 主线）—— `SEC_FIELDS["prenatal_checkup"]` 由只有 `notes` 扩到 6 项（`notes` / `weight`(numeric) / `blood_pressure` / `fetal_heart_rate`(numeric) / `fundal_height`(numeric) / `abdominal_circumference`(numeric)），并新增一次性重封标记 `enc_row_v5`（`data/SyncStore.kt` 常量 + `sealLegacyRows()` 落标记 + `data/AppContainer.kt` 闸门），照 R261/R264 模式；`hospital` / `checkup_type` 明确留明文（低敏抬头，卡片标题与排序要用，写在 README「加密字段清单」）。真跑：装重签 debug 包 → `run-as` 取库 `r398-d1.db`（294,912 B）→ 四格 `268/0/0/75` 不变 → `r398-enc2-out.txt` 里该表密文桶新增 5 项各 1 行、明文桶不再出现这五个字段 → 设置页「密钥第 2 版 · 密文行 75 条 · 待发 op 密文 0 / 明文 0 条」（`r398-g-settings.png`）→ 装回正式包复原。注意：`enc_row_v5` 是一次性标记，回退旧包期间若 pull 重写该行会落回明文（正常升级路径不受影响，已写进 README「兑底与清理规则」表）。

## L-693 同一屏两句互斥：缺文件档却说「原件还在 NAS 上」

- **Seen**: 1×（R398 主线，相册预览缺文件 + 保存失败条同屏取证）
- **症状**: 相册预览一张「NAS 上文件已被删掉」的照片时，弹窗里同时出现两句互相拆台的话：上一行「这份文件在 NAS 上已经不在了（可能被删掉，或路径换过）」，下一行「原图还在 NAS 上，需要的话可以下载到手机再看」。点「下载原文件」后新加的那条失败说明又补了第三句「再点一次会重试，NAS 上的原件与这条记录都还在」——而这次失败的正是「文件不存在」。
- **根因**: 兜底块的「该怎么做」是按 `explainable` 一个布尔写的（缺失 / 太大 / 解不了三类共用一句「原图还在 NAS 上」）；失败条第三行按「一次失败总有原件」写死，没有按 `failKind()` 分档。文案是**跨来源拼装**的：一句来自异常类型、一句来自兜底常量，谁也不知道另一句在说什么。
- **判据**: 弹窗/横幅里凡是「数据还在 / 原件还在 / 没丢」这类**事实性安抚句**，必须由同一次失败的类型推出，不能写死在模板里；验收时把该屏所有文案连起来读一遍，出现「不在」与「还在」共存即判失败。做法：按异常子类分句（`PhotoMissingException` vs 太大/解不了），按 `failKind()` 分档（Offline/ServerDown/Signature 才承诺原件仍在，Rejected 只说记录还在）。
- **证据**: 修前 `.verify/<round>-b-preview-missing.png` + `r398b.xml`（同屏「已经不在了」与「原图还在 NAS 上」）；修后 `.verify/<round>-d-preview-missing2.png` + `r398d.xml`（第二句改为「NAS 上确实没有这份文件了（照片记录还在，可能被清理过）」）、`r398-e-save-fail2.png` + `r398e.xml`（404 档写「这条记录还在；NAS 上的文件要看网页端那边的情况」）、`r398-f-save-ok.png`（复原后红字自清）。
- **状态**: FIXED（R398 主线，`ui/AlbumScreen.kt` 两处按异常/档位分句）

## L-694 全屏弹窗底部信息块贴屏底：被系统手势条压住、最后一行被裁

- **Seen**: 2×（R399 孪生现形；R403 主线修复并两档取证）
- **症状**: 相册预览弹窗底部的照片信息块「2026年12月13日 · 孕24周」贴着屏底，第二行「24周孕肚」被导航手势条压住、下半截被裁。1.3x 字号下第一眼看像「字号放大把布局挤破了」，但按 1.0 复跑同样被裁。
- **根因**: 弹窗走全屏 edge-to-edge（内容自己铺满 `window`），底部信息块没有让出系统导航/手势 inset —— 既没 `navigationBarsPadding()` 也没 `windowInsetsPadding(WindowInsets.safeDrawing)`。文字块高度是按内容排的，最后一行自然落到 `screenHeight` 附近，正好在 inset 区域里。
- **判据**: 全屏 `Dialog`/`DialogWindowProvider` 里任何文字或按钮，dump 出的 `bounds.bottom` 必须 ≤ `屏高 − 导航 inset`（Pixel_10_Pro_XL 480dpi 手势条约 72px，即 ≤ 2920）；`bottom == 屏高` 即判失败。**不能靠肉眼扫截图角落**——深色下黑字压黑条、浅色下白字压白条都不明显；要 dump bounds 比对数字。
- **证据**: `.verify/<round>-e-savefail-dark13.png`（1.3x 深色，`24周孕肚` `[60,2948][258,2992]`）与 `r399-f-preview-100.png`（1.0，`[60,2978][214,2992]`），两档 `bottom` 均为 2992 = 屏高；dump `r399e.xml` / `r399h.xml`。
- **状态**: FIXED（R403 主线：`ui/AlbumScreen.kt` `PreviewDialog` 内容 Column 改为 `padding(top = 28.dp, bottom = 96.dp)`；先加的 `navigationBarsPadding()` 实测 = 0、位置一格没动，因为该全屏弹窗窗口 `mAttrs=(0,0)(1344x2991)` 按整屏报高、`Frames=[0,159][1344,2920]` 被裁 230px，inset 传不进这个窗口树。1.0 `r403c.xml` 底边 2862、1.3x `r403d.xml` 底边 2862，均 ≤ 2920；深色档未复看）

## L-695 PowerShell 里 `cmd /c` 少一个收尾引号，报错行号会指到**后面**几行

- **Seen**: 1×（R399）
- **症状**: 一段多行脚本里只有一行 ``cmd /c "`"$adb`" … > `"$v\x.png`"``，漏了最后那个 `"`。执行时报 `Exception calling "Create" with "1" argument(s): "At line:11 char:88 … The string is missing the terminator: '."`，行号指向**后面**的 `[regex]::Matches($xml,'text="([^"]{3,})"…')` 那几行，看起来像正则写坏了；实际是前面 `cmd /c` 字符串没闭合，把后文整段吞进去当字符串。
- **根因**: 反引号转义的嵌套引号 + `cmd /c` 字符串拼接极难肉眼校验；少一个 → 后面所有单引号都变成「字符串内部的单引号」，报错点后移。
- **判据**: PowerShell 报「缺少终止符 / Missing closing ')'」但指到的行单独看完全正常时，**先往上找最近的 `cmd /c \"…` 段落数引号**，而不是改被指到的那行。
- **证据**: R399 同一条截图命令重写一次即通过（`r399-d/e` 两张都是重写后才出图）。
- **状态**: 观察中（改法：`cmd /c` 那行单独成一条 PowerShell 调用，或改用 `& $adb … exec-out screencap -p` 配 `[IO.File]::WriteAllBytes`，不再套 `cmd /c`）

## L-696 模拟器进程不在了：`.verify` 产物齐全、`adb devices` 只剩真机

- **Seen**: 1×（R400 孪生开工核查）
- **症状**: 开工 `adb devices` 只列出真机 `c21ca956`，`emulator-5554` 报 `device 'emulator-5554' not found`；但 `.verify` 下上一轮产物齐全、服务端 7801 仍在跑，看起来「环境正常」。`Get-Process` 里只有一堆 `crashpad_handler`（宿主机重启后残留），没有 `emulator`/`qemu` 主进程。
- **根因**: AVD 是独立进程，宿主重启或模拟器窗口被关掉就没了；宿主重启后 adb server 也重启（`* daemon not running; starting now`），只剩 USB 真机。文档产物和 NAS 侧服务端不受影响，所以「产物在」不能推出「模拟器在」。
- **判据**: 开工三查必须分开看 —— ①`Get-Process | Where ProcessName -match 'emulator|qemu'` 有没有主进程；②`adb devices` 里有没有 `emulator-5554`（只有真机 = 模拟器没起）；③`sys.boot_completed` 是否为 1。三者缺一条就先起 AVD，别急着装包。
- **证据**: R400 07:24 现场 `adb devices` 仅 `c21ca956`；`Start-Process emulator.exe -avd Pixel_10_Pro_XL -no-snapshot-save -gpu swiftshader_indirect` 后约 25 s `emulator-5554 device`、`boot_completed=1`，包与数据（r380 正式包、4/89 清单）都在。
- **状态**: 观察中（起法记在此条，避免每轮重试 `-no-snapshot-load` 组合）

## L-697 PowerShell：`break` 写在 `ForEach-Object` 脚本块里会终止**整个脚本**，后面的语句全不执行

- **Seen**: 1×（R400）
- **症状**: 一段「轮询 `sys.boot_completed` 等到 1 就 `break`」再加 5 条状态查询的脚本，只有 `boot ok at attempt 1` 这一行输出，后面 `dumpsys package` / `pidof` / `airplane-mode` / `font_scale` / `uimode night` 全部静默不执行，退出码仍是 0 —— 看上去像「adb 没返回」，实际是脚本被提前掐断。
- **根因**: `ForEach-Object` 的 `{ }` 是脚本块不是循环体，里面的 `break` 语义是「跳出整个当前执行流」；在管道里它就结束了这一整条脚本，后面的语句根本不跑。`return` 也一样会提前收尾。
- **判据**: 一条命令「前半段有输出、后半段一条没有、退出码 0」时，先怀疑 `break`/`return` 出现在 `ForEach-Object`/`Where-Object` 脚本块里，而不是怀疑 adb 或目标命令。
- **证据**: R400 同一条查询拆成两条 PowerShell 调用后，`versionName=1.0.0 / pid=3540 / airplane=disabled / font=1.0 / night=No` 全部正常返回。
- **状态**: 观察中（改法：轮询用 `while ($true) { ...; if (...) { break } ; Start-Sleep }` 真循环，或把「等待」和「查询」拆成两次工具调用）

## L-698 PowerShell `*>` 重定向把二进制 SQLite 库写坏

- **Seen**: 1×（第 401 轮孪生 08:50，`run-as cat databases/pregnancyjournal.db *> r401-d1.db`）
- **症状**: `r401-d1.db` 拿到 283,295 B（长度看着正常），`node r320q.js` 却报 `Error: unsupported file format`；同一库隔一次用 `cmd /c "adb … > file"` 重取（278,528 B）就能正常查询。
- **根因**: PowerShell 的 `*>` / `>` 把**原生进程输出当文本流**做解码再编码，二进制里成串的 `0D` 会被当成换行处理、非法字节被替换，写出来已经不是 SQLite。
- **判据**: 取二进制库只认这两种写法 —— `cmd /c "\"<adb>\" -s <dev> exec-out run-as <pkg> cat databases/x.db > \"<path>\""`，或 `adb exec-out … >` 前先把输出接成 `[Console]::OpenStandardOutput()`；**截屏（PNG）走 `*>` 反而没事**（PNG 里不含会被当成换行的字节序列，且有 L-695 实测），所以「截屏能用的写法」不能类推到取库。
- **证据**: `.verify/<round>-d1.db`（283,295 B，坏）vs 同名重取后 278,528 B（sql.js 正常）；错误原文见本轮会话。
- **状态**: 观察中（与 L-695「screencap 直写重定向更稳」并存，两条不冲突：图片走 `*>`，库走 `cmd /c`）。

## L-699 30 天口径 + 全新库 ⇒「已同步行」可清数恒为 0，淘汰分支不可达

- **Seen**: 1×（第 401 轮孪生 08:37，设置页缓存与重建卡）
- **症状**: 界面「现在可清：图片 6 个 · 临时副本 0 个 · **已同步行 0 条**（30 天口径）」，点「立即检查并清理缓存」的审计写「没有 30 天前的已同步行」；而本地 268 行全是 12-23 之后写入的，永远不会超 30 天。
- **根因**: 淘汰判据是「`server_updated_at` 早于 KEEP_DAYS 且不在 outbox/conflict/failed」，新装机/新库天然没有超期行 ⇒ 「只清已同步行」这条分支在真实使用前几个月内不会命中，验证矩阵里也就一直只能验到「图片副本 + VACUUM + 审计」。
- **判据**: 要证这条分支，必须**造景**：`run-as` 取库 → 把若干条已同步行的 `server_updated_at` 回填到 30 天前 → 回写冷启 → 点清理 → 期望只掉这几条、dirty 行与 outbox 不动、审计写「清理 N 条已同步行」。**只看「已同步行 0 条」和审计里那句「没有 30 天前的已同步行」，不能判这条分支 Pass。**
- **证据**: `.verify/<round>i.xml`（审计整行）、`r401-05-clean-mixed.png`、`r401-d1.db`（268 行、dirty=1、outbox=1）。
- **状态**: 观察中（已写进 README 第 401 轮 C 段与 release-checklist #4 的 Not run 说明）。

## L-700 推前对时的日志把「墙钟偏移」当「时钟偏差」打印，+1h 注入时读不出真问题

- **Seen**: 1×（第 402 轮孪生 09:02，注入 `clock_skew_ms=3600000` 后 `PjClock` 那行）
- **症状**: 手机时钟被注入 +1 小时偏差，logcat 却写 `推前对时（距上次对时 180 分钟）：已按 NAS 墙钟校准，偏移 28800102→28799603ms，继续补推` —— 28800102ms ≈ 8 小时，看着像「时区问题」或「差 8 小时」，而真出问题的是被注入的那 1 小时；`skew` 从 3600000 被校准回 -311 这件事，日志里一个字都没有。
- **根因**: 那行打的是 `ServerClock.offset()`（NAS 墙钟 − 设备墙钟，含时区差，正常就有 +8h），签名用的是 `ServerClock.skewMs()`（与设备时区无关）。两个数语义不同，日志只写了前者，排障时会被 8 小时带偏。
- **判据**: 时钟相关的日志行必须能看到 `skew`（签名用），墙钟偏移只能作为附注；「偏移 28800xxxms」这种量级出现在日志里就说明打错了数。
- **证据**: `.verify/<round>-sync.log`（旧格式那一帧）vs 修后 `签名偏差 3600000→-640ms（墙钟偏移 28800102→28799603ms）`；代码在 `SyncEngine.calibrateBeforePushIfStale`。
- **状态**: FIXED（第 402 轮孪生，`SyncEngine.kt` 两个分支都改成先打 skew、再括注 offset）

## L-701 预检的「距上次对时 N 分钟」用旧 `check_at` 算文本，与同趟 401 自愈并发时会自相矛盾

- **Seen**: 1×（第 402 轮孪生 09:02，场景 1）
- **症状**: 同一趟同步里先出现两条 `签名 401 … 已按 Date 头校准并原地重试（累计 13/14 次）`（`META_CHECK_AT` 已被刷新成「此刻」），紧接着 `推前对时（距上次对时 180 分钟）` —— 上一秒刚对完时，下一行的对时日志却说自己「180 分钟没对时」。
- **根因**: `calibrateBeforePushIfStale` 在**发请求之前**就把 `gapMs`/`gapText` 用旧的 `checkAt` 算好并捕获，`calibrateFromState` 之后只是打印这句预先算好的文本；同一趟里别的线程（`ensureServerCaps`/`learnEndpoints`）的 401 自愈已经把 `META_CHECK_AT` 改成新值，两处各说各的。
- **判据**: 这类日志只用于排障，**不能**当「到底有没有对过时」的判据；判对时是否发生要看 `clock_check_at_ms` 的库值与 `PjClock 按响应 Date 头校准` 行。两条 401 + 一条推前对时同时出现是「冗余但对」：多发的那一发 `/sync/state` 白白握手一次，不会写错数据。
- **证据**: `.verify/<round>-sync.log` 12-27 01:02:30 的 5 行；库 `r402-d1.db` 的 `clock_check_at_ms` 在同步后变成 `1798333492018`。
- **状态**: 观察中（真要修就把 gapText 挪到 `calibrateFromState` 之后再算；优先级低于页面模块）

## L-702 造「时钟过期」场景时，`clock_check_at_ms` 必须写**设备**纪元毫秒，写宿主时间会让判据整体反转

- **Seen**: 1×（第 402 轮孪生 09:00，用 `r402-sql.js` 回填 `clock_check_at_ms`）
- **症状**: 同一句 `UPDATE meta SET v='<epoch ms>'`，写宿主的 `Get-Date` 值是 8 小时之后（设备是 UTC、宿主是 UTC+8），`now - checkAt` 直接变成负数 ⇒ 页面永远不显示「已过期」，`calibrateBeforePushIfStale` 也永远 `gapMs < CLOCK_STALE_MS`，两场造景全部假绿。
- **根因**: App 里所有「时刻」都是**设备纪元毫秒**（`System.currentTimeMillis()`），而这个模拟器跑 UTC、宿主在 UTC+8；两个钟差着 8 小时，直接拿宿主 `[DateTimeOffset]::UtcNow` 会写成未来时间。
- **判据**: 造时钟造景一律先 `adb shell date +%s` 取设备秒再乘 1000；要「多久以前」就在这个值上减。回填后立刻用 `r320q.js` 把 `clock_check_at_ms` 读回来，与设备 `date +%s` 对一下差值。
- **证据**: `.verify/<round>-d1.db`（`clock_check_at_ms=1798322484000` = 设备此刻 −3h，页面如期显示过期）、`r402-d2.db`（同值=设备此刻，页面不显示过期）。
- **状态**: 观察中（造景脚本已固化为 `.verify/<round>-sql.js`）

## L-703 直写类动作（不进 outbox 的删除/完成）不能复用 `failHintOrNull`：它对断网档承诺「会自动补上」

- **Seen**: 1×（R403 主线，产检报告「删除失败」就地红字）
- **症状**: 想在产检报告删除失败处复用现成的 `net/Errors.kt::failHintOrNull` 生成第二行建议，一读文案就发现它对 `Offline` 给的是「数据没丢，联网后会自动补上」—— 但删除是直写动作，根本没进 outbox，联网后**不会**自动补发，用户按这句等着就是白等（违反 R312「直写失败不说会自动补上」）。
- **根因**: `failHintOrNull` 是按「读取 / 走 outbox 的写入」两类场景写的通用提示，它假定失败的那条改动还在队列里。产检报告删除、相册删除、产检排期「标记完成」这类**直写接口**不产生 op，失败即失败，语义完全不同。
- **判据**: 只要那个动作成功时发的是 `DELETE` / `PUT .../complete` 之类一次性请求（没有 `outbox.enqueue`），失败文案就必须：第一行接异常原文、第二行给「现在没发生什么 + 下一步怎么做」，且**不准出现「自动补上 / 自动重试」**；只有 Outbox 通道的失败才允许说「联网后自动补上」。
- **证据**: `.verify/<round>i.xml`（红字两行 `[88,2316][587,2460]` / `[88,2460][587,2556]`：异常原文 + 「这份检查单还在，联网后再点一次（删除不会自动补发）」）、`r403-03-checkup-delete-fail.png`；源码 `ui/CheckupReports.kt::deleteHint`（按 FailKind 逐档给下一步，刻意不走 `failHintOrNull`）。
- **状态**: FIXED（R403 已落地；同类还有 `getBinaryOnce` 的日记插图 / 封面 / 产检缩略三处只有 Toast，待收编）

## L-704 服务端 `sync_receipt` 对 `rejected` 是永久回放：同 op_id「重发」永远打转，必须换新 op_id

- **Seen**: 1×（R403 主线，失败箱「重发」改为换号）
- **症状**: 失败箱里那条 4xx/被拒的提交，点多少次「重发」都回同一句拒绝；哪怕这时 NAS 已经升级能收这个字段、或父行已经补上，也永远收不了 —— 队列里这条等于被判了死刑。
- **根因**: `app\server\node\services\sync.js` 的 `_receipt(opId)`（`:219`、写入 `:461`、重放 `:575-637`）把 `result ∈ {applied, conflict, rejected}` 一起当缓存；命中 `rejected` 时**直接回放当初的 detail、不重新判**。`sync_receipt` 是长期表，所以同 op_id 的第二次、第一百次都是同一口拒绝。这是服务端**有意**的幂等设计（保证同 op 不重复生效），客户端只能换号绕开。
- **判据**: 手动「重发」必须逐条生成新 `op_id`（payload 与密文原样保留、不解密），并写审计「换新提交号（原 <旧号前8位>）」；重发成功后的回执应满足 `applied ≥ 1 && replayed == 0` —— **`replayed > 0` 就说明号没换成功**，这条判据能一眼抓出回归。
- **证据**: `.verify/<round>-d1.db`（op `ca43d9d3…` pending → 造 `state='error'`）→ 点重发 → `r403-d2.db`：`outbox 0 行`、`meta.outbox_rekey_last_v1="2026-12-27 01:40:12 手动重发 1 条，换新提交号（原 ca43d9d3）"`、`last_push_receipt_v1={applied:1, replayed:0}`；服务端 `checklist_item acff6793… =1 @01:40:12`、`sync_receipt` 654→655 行；截图 `r403-05-failed-before.png` / `r403-07-rekey-after.png`。
- **状态**: FIXED（R403：`data/SyncStore.kt::retryFailed` 重写；安全边界 = `state='error'` 只由服务端明确拒绝产生，那次请求没写业务表，换号重放不会重复生效）

## L-705 新起的本地桩端口（7802）在模拟器里连不上，而 7801 可达 —— 造 4xx/500 桩前必须先验连通

- **Seen**: 1×（R403 主线，想用 `STUB_CODE=400 node r352-stub500.js 7802` 造「整包 4xx」）
- **症状**: 宿主上 `0.0.0.0:7802` 确实在听（`Get-NetTCPConnection` 有 Listen、`Test-NetConnection 127.0.0.1:7802` = True），App 也被改了 prefs 指到 `http://10.0.2.2:7802`（冷启过），但每次请求都是 `ConnectException: Failed to connect to /10.0.2.2:7802`，桩日志一行都没有；同一台宿主上 7801（`tcp_shim.js` 转发的隔离服务端）从模拟器完全可达。
- **根因**: 未查明。怀疑 Windows 防火墙按「进程/端口」放行，只放过了既有 7801 的入站规则，新端口 7802 的入站被拦（模拟器走 slirp，从宿主看来源不是纯 loopback）；也可能是 tcp_shim 那条链路自带转发规则。没有做抓包 / 防火墙规则比对，**不下结论**。
- **判据**: 造桩前先做一次「模拟器能不能到」的最小验证（桩起来后让 App 打一发 `/sync/state` 或点「检查连接」，看桩日志有没有行）；**桩日志为空就不要再往 UI 上找原因**，那是网络层没通。已在 7801 上跑通的方式优先复用（临时停掉自己的隔离实例再起桩，跑完照原样重启）。
- **证据**: `.verify/<round>-stub.log`（只有 `stub listening on 7802 code=400`，无请求）、`r403-stub.err`（空）、`r403-logcat.log`（`线路失败 局域网 http://10.0.2.2:7802 · ConnectException` 连发十几条）、`r403-prefs-7802b.xml`（prefs 确实指到 7802）。
- **状态**: 观察中（下一轮若还要 4xx 桩，先按判据验连通；查到根因再升级为 FIXED 并写清防火墙/端口规则）

## L-706 PowerShell `*>` 重定向抓 adb 截图：文件大小正常但 PNG 首字节被打坏，整份图打不开

- **Seen**: 1×（R403 主线，连抓 11 张截图，全部废掉）
- **症状**: `& $adb -s emulator-5554 exec-out screencap -p *> shot.png` 产出的文件大小、时间都正常（300 KB–10 MB），但任何解码器都打不开；`[IO.File]::ReadAllBytes()` 头 4 字节是 `EF-BF-BD-50`，正确的 PNG 应是 `89-50-4E-47`。R399 那批用同样写法抓的图是好的（`89-50…`），所以「以前能用」不能当判据。
- **根因**: PowerShell 7 的 `*>` 是把所有输出流（stdout + stderr 等）当**文本**重定向：adb 吐的是原始二进制字节，PS 先按 UTF-8 解码（非法序列 → U+FFFD）、再按 UTF-8 编码写盘 ⇒ 首字节 `0x89` 变成三字节 `EF BF BD`，正文里所有非法序列同样被替换，文件结构彻底坏掉。**写坏的文件无法修补**（只改回首字节不够，正文已被替换过）。
- **判据**: 任何二进制落盘（截图、sqlite 库、APK）都必须走 `cmd /c "`"$adb`" … > `"out`""` 或 `[IO.File]::WriteAllBytes`；抓完立刻验头 4 字节（截图 = `89-50-4E-47`，SQLite = `53-51-4C-69`），验不过就当没抓过，不要拿去当证据或压 JPEG。
- **证据**: `.verify/<round>-11-release-settings.png` 头 `EF-BF-BD-50` 与同屏重抓的 `r403b-06-release-settings.png` 头 `89-50-4E-47`（522,818 B，可正常打开）；`r403b-01s.jpg` / `r403b-02s.jpg` 由后者压出，能正常显示。
- **状态**: FIXED（写法已固化：`cmd /c` + 头字节校验；本轮 11 张坏图作废，重抓 6 张 `r403b-*`）

## L-707 诊断类 meta 键只写不读 —— 写了三个月的「推前对时时刻」全仓库没有一个读取方，只能翻 logcat 才能知道那趟对时发生过

- **Seen**: 1×（R405 主线：`meta.clock:probe_at` 写入点 `SyncEngine.calibrateBeforePushIfStale()`，常量 `META_CLOCK_PROBE`，自第 296 轮起写；本轮接界面时用 grep 复核读取方 = 0 处）
- **症状**: 设置页时钟诊断能把「偏差多少、上次对时几点、签名被拒几次、网络失败几次」都摆出来，唯独「**上一趟推前对时到底有没有去问 NAS 墙钟**」看不出来；这个值恰恰是判断「偏差是旧值还是刚校的」的旁证。要确认只能 `logcat -s PjClock`，而用户拿不到 logcat。同期同类死键：`meta` 里还有若干「写了不读」的键（如 `boot_push_redo_v1` 只在冷启逻辑内部用，但设置页一处都不引用），排查时容易把「没显示」误当成「没发生」。
- **根因**: 埋点（写 meta）与呈现（读 meta）是两次独立改动，写的时候只想着「以后排障能用」，没人回头补读取方；`meta` 又没有「未被引用」的静态检查，Kotlin 侧写的是字符串 key（`store.meta("clock:probe_at")`），编译期发现不了。
- **判据**: 新增或发现一个诊断类 meta 键时，问一句「**谁能看见它**」：要么有界面读取方，要么在 README 的 meta 键表里标 `internal-only` 并写清楚替代观察途径（logcat tag / 探针脚本）。只有写入、没有读取方、也没标 `internal-only` 的键，一律当缺陷处理，不要当成「已埋点」。
- **证据**: `MeScreen.kt` 时钟诊断块（`diagKey` 四行）R405 前不含 `probe_at`；R405 新增 `probeAtMs` + 半句 `· 上次推前问钟 14:37`，真跑 `r405a.xml` `[108,1414][1236,1562]` 与 `r405b.xml` `[108,1414][1236,1514]` 均渲染出该时刻；`r405c.xml`（收工 r380 包，不含本轮改动）无该半句，反向印证「有没有读取方」直接决定看不看得见。
- **状态**: FIXED（读取方已接上设置页；措辞只说「问钟」不说「对上钟」，因为该键记的是发起时刻而非结果）

## L-708 同一次 4xx 响应，同一屏两句互斥：卡片 A 说「服务端没有返回原因」，卡片 B 原样打印 `stub 400`

- **Seen**: 2×（R406 孪生轮发现：`STUB_CODE=400` 桩 + 冷启首页，`r406-02-400.png` / `r406d.xml`；R407 主线轮复现并修复：`r407a.xml` 两卡同为 `stub 400`）
- **状态**: FIXED（R407 主线轮；`data/DoseToday.kt::errText` 重写成按 `FailKind` 分档，4xx 与 `usableErrMessage` 同口径、不按语言过滤，兜底句改成「这次没带上原因（HTTP xxx）」）
- **症状**: 桩对 `/api/v1/dose-today` 与提醒接口都回同一份 `400 {code:4000,message:'stub 400'}`。首页「提醒看板」把服务端给的原因原样打出来（`stub 400` + 重试），同屏「今日用药 / 补充」却写「服务端没有返回原因」—— 用户会以为服务端两次行为不同，实际是同一次失败的两条渲染路径。
- **根因**: 4xx 的「原因」在两条路径上**各自过滤**：提醒那条走 `MeScreen.usableErrMessage`（够短、单行、非类名就用原话，**不看语言**）；dose-today 那条 `DoseToday.errText` 额外要求「必须含汉字、长度 ≤60」，于是服务端原话 `stub 400` 被判「不可用」，回落成兜底句。R406 时怀疑是「只读 `data.reason`」，R407 读码确认是**语言过滤**这一条（`hasChinese` 判据）。兜底句本身是**结论性措辞**（「服务端没有返回原因」），不是「我没解析到」，所以读起来是谎话。
- **判据**: 兜底文案不得断言服务端行为。凡「服务端没有返回原因」这类措辞，只有在**确认响应体为空/无该字段**时才允许出现；更稳的写法是「这次没带上原因（HTTP 400）」—— 把「没拿到」与「服务端没说」区分开。检查方式：造一个 `message` 齐全的 400 桩，看所有页面是不是都把同一句话打出来。
- **证据**: `r406-stub400.log` 两条 `-> 400 body=0`；`r406-02-400.png` 上半「服务端没有返回原因」+ 下半 `stub 400`；`r406d.xml` 同屏两个 text 节点。修复后（R407）：`r407-stub400.log` 四条 `-> 400`（pull×2 / custom-record-types / dose-today / dashboard）；`r407a.xml` 今日用药 `[114,1344][1044,1402] stub 400` 与提醒看板 `[72,1957][1086,2015] stub 400` 同句；`r407-01-400-same-msg.png`（469,806 B）。
- **状态**: OPEN（本条属页面文案面，已列入主线下轮候选；本轮孪生只取证不修）

## L-709 「服务端给的原因能不能显示」这套过滤被各页面各写一份，于是同一次失败在不同卡片上说法不同

- **Seen**: 2×（R407 主线轮发现；R411 主线轮复现并收口 —— 与 L-708 同现场：两处过滤口径不一致的直接后果）
- **状态**: FIXED（R411 主线轮；判据统一到 `net/Errors.kt::usableAsServerReason`，四处实现全部收编：`DoseToday.usableReason` 与 `MeScreen.usableErrMessage` 已删、`CustomRecords` 删除失败改接共享判据、`failHintOf`/`failHint` 的 `detail` 分支补上长度/换行上限。边界：`ReminderBoard.kt` 的 10 处 `it.message ?:` 仍直接上屏，另记 L-712）
- **症状**: 同一次 400，`DoseToday.errText` 判「原话不可用」（要求含汉字）→ 兜底「服务端没有返回原因」；`MeScreen.usableErrMessage` 判「原话可用」→ 打 `stub 400`。两条路径各自维护「够短 / 单行 / 别露异常类名」这套过滤，条件稍有出入就同屏互斥。
- **根因**: 「原因可用性」是**一个业务判定**，却被当成各页面的私有格式化：`DoseToday.errText`（含语言判据 `hasChinese`）、`MeScreen.usableErrMessage`（不含语言判据）、`CheckupReports.failHintOrNull` 系列、`ApiClient` 的 `mapIoError` 各写一份，判据维度（长度上限 60 vs 80）都不一样。
- **判据**: ①同一响应在**同一屏**出现两种说法 = 一定存在两份过滤口径，先找第二份，别只改看见的那一处；②任何新页面要显示「服务端原因」，必须走 `net/Errors.kt` 的 `failKind()` + 一个共用 `usableErrMessage`，不许再写 `raw.any { it.code in 0x4E00..0x9FFF }` 这类语言判据；③兜底句只允许说「这次没带上原因」，不允许说「服务端没有…」。
- **证据**: `r406-02-400.png` / `r406d.xml`（修复前互斥）；`r407a.xml`（修复后两卡同句 `stub 400`）；源码 `app/src/main/java/com/xiaoke799/pregnancyjournal/data/DoseToday.kt` 的 `usableReason` 与 `ui/MeScreen.kt:usableErrMessage` 现已同口径，其余调用点未收编。

## L-710 弱网挂起下清单页首屏要串行等两跳超时（各 20 s），这期间点行不会立刻生效

- **Seen**: 2× （第 408 轮孪生轮，2026-12-27 宿主 11:37；7802 挂起桩 + 冷启进清单页后点「产检病历」｜第 409 轮主线轮，2026-12-27 宿主 12:21–12:26；同款桩同款动作，用于验「改完是否点一下就变」）
- **状态**: FIXED（第 409 轮，两处都改并真跑取证；边界：真跑只覆盖清单页，其它页面「批次内不刷新」的同类延迟未逐一复跑）
- **症状**: 挂起桩下进清单页，桩日志先 `POST /api/v1/checklists/ensure-defaults`（03:37:18.390），吃满 20 s 读超时后**同一页**才发 `GET /api/v1/checklists`（03:37:38.402），再吃 20 s；这约 40 s 里界面停在旧数字 `全部 4/89 · 4%`，点「产检病历」（700,2181）后 4 s 抓 dump 仍是 `4/89`、行上没有勾（`r408c.xml`）。勾选真正生效是 03:37:42.901 才见到 `POST /api/v1/sync/push`，也就是**点击延后到页面转出 loading 才被处理**；等红条出现后（03:37:58 之后）同一次页面状态里已是 `5/89` + ✓（`r408d.xml`）。
- **根因**: 两处叠加。①首屏是**串行两跳**（先 `ensure-defaults` 再 `checklists`），两跳各按 20 s 读超时，且 `loading=true` 期间列表整块不渲染，点击事件到不了行上。②第 409 轮改完并发后才发现**真凶在数据层**：`SyncStore.bump()` 在 `beginBatch()` 期间只置 `batchDirty`（为折叠 pull 的逐行落盘刷新），而**整轮同步（含 30 s push 读超时）都包在 `beginBatch/endBatch` 里** ⇒ 用户勾选时本地事务早已提交，界面却要等整轮跑完（挂起下 30 s+）才翻数字。所以「点了没反应」的主体不是首屏那 40 s，而是**批次内不刷新**。
- **判据**: ①弱网/挂起下点任意行不动，先看桩日志有没有对应请求：没有 `sync/push` 就是被首屏挡了，不是 outbox 坏了；②判断「页面可交互」不能只看红条文案出现，要拿「点击前 dump」和「点击后 3 s dump」比同一行的勾选/总数；③**修后判据（第 409 轮定稿）**：有缓存时首屏不得出现「正在加载…」，两跳时间戳差值应 < 100 ms，点击后 3 s 内 dump 必须翻数字（不必等红条）；④时间窗口按「两跳 × 20 s」估，别按 120 s 估。
- **证据**: 修前：`.verify/<round>-hang.log`（`03:37:18 ensure-defaults -> hang`、`03:37:38 checklists -> hang`、`03:37:42 sync/push`、`03:38:12 sync/push`）；`.verify/<round>b.xml`（进页 `4/89`）、`r408c.xml`（点击后 4 s 仍 `4/89`、无 ✓）、`r408d.xml`（红条 + `5/89` + ✓）；截图 `.verify/<round>-02-hang-checklist.png`。修后：`.verify/<round>-hang.log` `04:21:50.925 ensure-defaults` 与 `04:21:50.929 checklists`（差值 **4 ms**，对照 20 s）；`.verify/<round>f0.xml`（基线 `全部 4/89 · 4%`）→ 点击 `700 2181` 后 `.verify/<round>f1.xml` = `全部 5/89 · 6%`（约 1.5–3 s 内翻）；截图 `.verify/<round>-01-checklist-hang.png`（挂起 +3 s 已渲全量本地行、无「正在加载…」，390 KB）、`r409-02-checklist-tap-now.png`（点击后新数字）。

## L-711 「从 NAS 重拉这几行」进行中读缓存卡行数会少 1（先删后插），不是丢行

- **Seen**: 1× （第 410 轮孪生轮，2026-12-27 宿主 12:52；7801 真服务端 + `r359-corrupt.js` 造一行不可解密后点重拉）
- **状态**: OPEN（观察项：属实现时序而非缺陷；若后续加「重拉中」进度态可一并说明）
- **症状**: 设置页「缓存与重建」卡在重拉点下去后约 10 秒内读到 `行 267`（原 268），同一屏下面一行审计仍是 `行 267`；等重拉结束再取库是 `268`，被重拉的 `dr-c5ee5338…` 行也在。
- **根因**: 重拉是「把不可解密的本地行删掉 → 按业务键从 NAS 拉回并插入」两步，卡片读的是当刻 `sync_row` 行数快照，因此中间态会短暂少 1 行；不是 pull 覆盖丢行，也不是 unpoke 的 `local_seq` 守卫失效。
- **判据**: ①判「丢没丢行」必须在重拉**结束后**再取库比总数，不能在提示消失前看卡片读数；②对照三件：重拉前密文行 N、重拉后密文行 N+1（被破的那行回来了）、行总数回到原值；③若重拉结束后仍少行，才按 L-704 / 业务键归并方向查。
- **证据**: `.verify/<round>-05-after-sync.png`（同一屏读到「行 267」与审计行「2026-12-27 04:39:05 自动检查|未超水位：库 296 KB · 行 267 · 图片缓存 14.1 MB」）；`.verify/<round>b.xml`（重拉后「密文行 75 条」、无「无法解密」提示）；`.verify/<round>-d1.db`（`SELECT count(*) FROM sync_row` = **268**）。

## L-712 `ReminderBoard.kt` 里 10 处 `it.message ?: "操作失败"` 直接上屏：短句无害，长原因同样会撑屏

- **Seen**: 1× （第 411 轮主线轮，2026-12-27 宿主 13:07；收编 `failHintOf` 时按 grep 统计出来，未逐条真跑）
- **状态**: OPEN（观察项；本轮范围只到「卡片/确认条里的原因句」，toast 类留待下一轮）
- **症状**: `ui/ReminderBoard.kt` 的 177 / 180 / 182（推送失败三档）、207 / 212 / 393 / 397（操作失败 toast）、236（`addErr`）、878（`error` 保存失败）、1047（删除失败 toast）都是 `it.message ?: "…失败"`：没有长度上限、不滤 `Exception|java.|kotlin.`，服务端回一句 150 字的原因就整段糊进 toast/行内红字。
- **根因**: L-709 收口只覆盖了「走 `failHintOf` / `usableAsServerReason` 的卡片」，这 10 处是**直接把 `Throwable.message` 交给 Composable**的旁路，从未进过任何过滤函数；它们多为 toast，故障时看一眼就过，所以长期没被当成问题。
- **判据**: ①新增任何「显示失败原因」的地方，先 `Grep 'it.message ?:'`，命中就必须改写成 `it.serverReasonOrNull() ?: it.reasonMissingText()`；②`ReminderBoard.kt` 收编后复跑一次「150 字原因」桩（`.verify/<round>-stub400long.js` + `r407-prefs-all7802.xml`），检查推送失败/toast 是否只剩单行。
- **证据**: `app/src/main/java/com/xiaoke799/pregnancyjournal/ui/ReminderBoard.kt` 上述 10 行；对照 `net/Errors.kt::usableAsServerReason`（R411 新增的唯一判据）；长原因真跑现场见 `.verify/<round>a.xml`（提醒看板 348px）与 `r411b.xml`（58px）。

## L-713 设置页三格与「缓存与重建」卡同屏报两个数

- **Seen**: 2×（R412 离线写一笔后：`r412d.xml` 三格 0/0/0，`r412g.xml` 卡片「待同步 1 条（待传 1 / 冲突 0 / 失败 0）」；R413 修后复跑：`r413f1.xml` 三格 `1/0/0` 与 `r413f2.xml` 卡片「待同步 1 条」同数）
- **状态**: FIXED（R413：`AppContainer.onLocalWrite` 先 `refreshCounters()` 再 `requestSync()`，写路径现场刷三格）
- **症状**: 同一个设置页，上面三格「待上传 0」、下面卡片「待同步 1 条」。用户按三格判断没问题，实际有一条改动没交付。
- **根因**: 三格取 `SyncStatus.pending`（`MeScreen.kt:263`），那是**上一轮 push 报告的数值快照**，离线写入不会触发 push，所以它停在 0；卡片取的是当场 `SettingsAudit` 的实时统计。
- **判据**: 同屏出现「离线写一笔」这一动作时，两处读数必须一致；聚合快照与实时统计同屏，要么同源，要么在快照旁标注「截至上次同步」。
- **证据**: `.verify/<round>d.xml`（三格 `[150,432] 0 / [536,432] 0 / [922,432] 0`，加密卡已显示「待发 op 密文 1」）对比 `.verify/<round>g.xml`（`[108,1224]` 「待同步 1 条（待传 1 / 冲突 0 / 失败 0）」）；`r412-d1.db` outbox=1 / dirty=1 印证卡片是对的。

## L-714 造「按钮背后的失败档」不能用全量失败桩，按钮会先被藏起来

- **Seen**: 1×（R413 想验「提醒看板·推送消息」的 400 长原因档，先起 `r411-stub400long.js`（对所有请求回 400），结果 `r413a.xml` 里看板只剩「提醒被服务端拒绝了」，`推送消息` 按钮根本没渲染）
- **状态**: OPEN（判据已定稿，工具已按此造：`.verify/<round>-push400.js`）
- **症状**: 桩起来了、请求也打到了，但被测的那个按钮不在屏上，点不到，只能换成「整页读失败」的隔壁场景去取证 —— 结论对不上要验的那一行代码。
- **根因**: 按钮的渲染条件依赖**同一台服务端的另一条请求先成功**（`ReminderBoard.kt:260`：`if (pending.isNotEmpty())` 才画「推送消息」）。全量 400 桩把列表也打挂了，`pending` 为空，按钮随空态一起消失。
- **判据**: 造某个**动作**的失败档之前，先确认这个动作的入口是否依赖别的请求成功；依赖就得用「按路径分流」的桩（其余请求转发真服务端），不能图省事让整台都回错码。
- **证据**: `r413a.xml` 只有「提醒看板」标题 + 失败句，无 `推送消息`；换成分流桩 `r413-push400.js 7802` 后 `r413b.xml` 出现 `孕期计划 3 项` + `[1104,1695][1254,1747] 推送消息`，点下去才有 `r413c.xml`（修前 307px）/ `r413d.xml`（修后 52px）的对照。

## L-715 开机后数百毫秒内 LMK 会把普通广播接收器进程掐掉，开机补推必须用前台短服务承载

- **Seen**: 1×（R414 真 reboot）
- **状态**: FIXED
- **症状**: 真 `adb reboot` 后 outbox 里那条待传 op 一直不动；logcat 里看不到任何 `PjBoot` 日志，`meta.boot_push_last_v1` 也没写新值——用户侧表现就是「开机补推从未发生」，且无从判断是没触发还是失败了。
- **根因**: `BOOT_COMPLETED` 确实投了并起了进程（`06:39:44.736 Start proc 3618 … for broadcast {BootSyncReceiver}`），但开机那一刻内存最紧，`06:39:45.138 lowmemorykiller: Kill … oom_score_adj 200 … min watermark is breached even after kill`，进程**只活 367ms** 就被回收，接收器一行代码都没跑完。普通广播接收器在开机时是「可被随手掐掉的进程」，`goAsync()` 也不抬 oom 权重。
- **判据**: 开机补推必须跑在系统抬过 oom 权重的组件里。改用 `foregroundServiceType="shortService"` 的前台短服务（Android 15 起 `dataSync` 类型不允许从 `BOOT_COMPLETED` 起，`shortService` 专为开机短活设计），接收器只负责 `startForegroundService`、失败退回 `goAsync`。成功特征：`Background started FGS: Allowed … cmp=…/.BootSyncService` + `PjBoot … end … elapsed=…`。
- **证据**: R414：旧路径 `06:39:44.736`→`06:39:45.138`→`06:39:45.180 has died`；新路径 `06:44:57.611 Background started FGS: Allowed … code:PACKAGE_REPLACED` + `06:45:03.788 PjBoot … end state=pending ops=1 elapsed=5235ms`（`r414-d1.db` 的 `boot_push_last_v1={(at:14:45:02,state:pending,pending:1,ms:5235)}`）；再跑一次 `state=ok pull=ok ms=9802`。

## L-716 包处于 stopped=true 时，系统连 BOOT_COMPLETED 都不投，且不留 `Start proc`

- **Seen**: 1×（R414）
- **状态**: OPEN
- **症状**: 真重启后什么都没发生：无 `PjBoot`、无 `Start proc … for broadcast {…BootSyncReceiver}`，容易误判成「接收器坏了 / 代码没生效」。同一次开机里 partner setup、photopicker、chrome 等第三方接收器都正常被拉起。
- **根因**: 先前用 `am force-stop` 取库把包置成 `stopped=true`，这个停止态**跨重启保持**；系统对停止态的包不投隐式广播（含 BOOT_COMPLETED）。`monkey -p <pkg> -c LAUNCHER 1` 有时清不掉（本轮 monkey 之后 `dumpsys package` 仍是 `stopped=true`），`am start -n <pkg>/.MainActivity` 能清成 `stopped=false`。
- **判据**: 造「真 reboot」场景前必须 `dumpsys package <pkg> | Select-String 'stopped='` 确认 `stopped=false`；`stopped=true` 时先 `am start -n <pkg>/.MainActivity`（不是 monkey）。判「有没有投递」看 `Start proc … for broadcast` 而不是只看应用日志。
- **证据**: R414 `dumpsys package com.xiaoke799.pregnancyjournal` → `stopped=true`（第 2、3 次重启后），logcat 本包 0 条 `Start proc`；`am start` 后变 `stopped=false`，重启即补投（`meta.boot_push_last_v1` 落 `state=ok … ms=9802`）。

## L-717 Gradle daemon 崩溃后 pwsh 会接着报 0x800705AF（页面文件太小），`--stop` 即可恢复

- **Seen**: 1×（R414）
- **状态**: OPEN
- **症状**: `:app:assembleDebug` 报 `Gradle build daemon disappeared unexpectedly`（并留下 `hs_err_pid41012.log`）；紧接着下一条 PowerShell 命令整个起不来：`Failed to load System.Private.CoreLib.dll … Failed to create CoreCLR, HRESULT: 0x800705AF`（「页面文件太小，无法完成操作」）。
- **根因**: 模拟器真重启期间宿主内存/提交量瞬时吃紧，JVM daemon 与随后新起的 pwwsh 进程都抢不到提交内存；不是仓库代码问题。
- **判据**: 遇到 daemon 消失 + pwsh 起不来，先 `.\gradlew.bat --stop`，等 2 秒再构建（本轮之后 41 s 一次成功）；同时可用 `Get-CimInstance Win32_OperatingSystem` 看 `FreeVirtualMemory` 判断是不是真缺水。别当天去改 gradle 堆参数。
- **证据**: R414 `r414-build.log`（`JVM crash log found: file:///<repo>/pregnancyjournal-apk/hs_err_pid41012.log` + `FAILURE: Build failed with an exception … daemon disappeared`）；`--stop` 后 `BUILD SUCCESSFUL in 41s`。

## L-718 造「真冲突」桩不要用 /sync/push 整行替换，用 PUT 单字段

- **Seen**: 1×（R415 主线，清单 `acff6793…` 造冲突）
- **状态**: OPEN（方法已记下，下次造冲突前先看这条）
- **症状**: 想造一条「手机改了 A、NAS 改了 B」的字段级冲突，如果拿第二份 op 走 `/sync/push` 把整行推上去，服务端会把整行字段一起覆盖 —— 实测会把 `is_mandatory` 从 1 写成 0（L-646 的历史漂移会被自己再制造一遍），冲突卡里也会多出一行「必备」归属不明的噪音，看不出到底想验哪个字段。
- **根因**: `/sync/push` 的 upsert 语义是**整行替换**（payload 里带什么就写什么，缺的列按默认），不是「只改我动过的列」；而 `PUT /api/v1/checklists/items/:id` 是**逐字段直写**（只更新 body 里出现的列）。
- **判据**: 造冲突时看服务端行 —— 除目标列外其它列（`is_mandatory` / `category` / `sort_order`）必须原值不动；`updated_at` 必须被顶新（否则手机手里的 base 不算旧，push 直接 applied 而不进冲突）。
- **证据**: R415 `.verify/<round>-srvput.js set acff6793… description "按医院要求带原件（NAS 改）"` → `PUT 200`，服务端 `updated_at 06:55:46 → 07:19:12`、`is_mandatory` 仍 1；随后手机 push 收到 `result=conflict`（`sync_receipt` 667→668），冲突卡只出现「说明（NAS 改的）/ 是否勾选（你改的）」两行；收工用同一脚本 `set … description NULL` 还原。

## L-719 校准成功后 2.4 秒内又连报 3 次 401 —— 是「同一批并发请求的旧 ts 回声」

- **Seen**: 2×（R416 孪生轮钉现象；R417 主线定位根因并修）
- **状态**: FIXED（`net\ApiClient.kt` 加 5 秒同批窗口，窗口内不重复计数；R417 真跑 `fail:sign` 12→13）
- **症状**: 注入 `clock_skew_ms=7200000` 冷启，`07:45:07.039` 已校准成功、`07:45:07.483` 那一轮已 `round done err=null`；紧接着 `09.413 / 09.537 / 09.567` 又打三条「签名 401 已按 Date 头校准并原地重试（累计 14/15/16 次）」，`fail:sign` 12→16。
- **根因**: 冷启那一刻有多路请求同时在飞（`sync/pull` / `dashboard` / `dose-today` / `custom-record-types`），**它们都用校准前那个 `ts` 算签名**。第一发的 401 回包时 `callOnce` 里的 `notifyServerDate` 已经把 `ServerClock` 校正了，但另外几发早已发出，回包照样是 401「请求时间偏差过大」；`callRaw` 对每一发都调 `onSigRetry()` → `SyncEngine.noteSigRetry()` → `fail:sign +1`。所以一次 2 小时的偏差被记成 4 次。既不是「重试复用旧 skew」，也不是「被拒的不是时间」——四发文案都是时间偏差族。
- **判据**: 一次「注入偏差 → 校准」`fail:sign` 只该 +1（`fail:net` 一格不涨）。若同一秒簇里出现 ≥2 条 401 且 `clock_skew_ms` 已是个位数毫秒，先看是不是同批回声：修复后日志会写「同一批（距上一发 Nms，用旧 ts 发的并发请求），不重复计数」。5 秒外再来才是新事件。
- **证据**: R416 `r416-d3.db`（`fail:sign=16` / `fail:net=588`）；R417 `r417-d1.db`（**`fail:sign=13`** / `fail:net=588` / `clock_skew_ms=-627`）+ logcat `08:09:20.674 PjClock 校准 -627ms`、`08:09:20.725 累计 13 次`、`08:09:22.868/22.879/22.889 同一批（距上一发 2193/2204/2213ms）`、同轮 `round done err=null`。服务端 `.verify\nas-data\logs\app.jsonl` 仍不记签名拒绝原因（配合待办第 5 条保留，补 WARN 后下次排障能直接看到是哪一路）。

## L-720 统计页空态首帧只有图标，文案与入口要滑一下才出来（dump 也抓不到）

- **Seen**: 2×（R417 主线删空 `daily_record` + 飞行模式；R419 主线同造景复现并定位）
- **状态**: FIXED（R419，`ui\StatsScreen.kt` 空态留白 60dp→24dp、图标位 76.8dp→56dp）
- **症状**: 点「统计」后 0.9s 与 3.9s 两张截图都只有 📈 图标（`Box(76.8.dp).clearAndSetSemantics`），「暂无数据，先去记录一些吧」与「去记录今天」**一个文本节点都没有**；下滑 300–400px 后同一页三件齐。
- **根因**: 不是首帧、也不是 emoji 测量 —— 统计面板**内嵌**在记录页日历下方（面板标题静置 y=1689、可用高度只剩 ~410dp），空态照网页 `.empty-state{padding:60px 20px}` + 76.8px 图标位写，三段总高约 878px，文案落在 y≈2906、CTA 落在 y≈3020，**都在内容底 2920 之外**，所以既不画也不进 dump（uiautomator 只报可见节点）；3.9s 的第二张图直接否掉了「首帧」候选。
- **判据**: 验空态是否完整**不能只看截图/首帧**：在**未滚动**的页面上 dump 到两句文案 + CTA 且 `bounds.bottom ≤ 2920`；滑一下才出现 = 布局超出屏幕，不是渲染延迟（R419 改后 `r419e.xml` 未滚动即给 `[393,2498][951,2570]` 文案与 `[535,2600][809,2680]` CTA）。
- **证据**: `r417-02-stats-empty.png`（只有图标）/ `r417b.xml`（无文本节点）↔ `r417-03-stats-empty-scroll.png`（三件齐）/ 后续 dump 含「暂无数据，先去记录一些吧」「去记录今天」；点入口能跳回记录面板（`r417d.xml` 出现「显示 46 / 46 个记录项」）。

## L-721 App 在前台时覆盖私有库，`am start` 只投 intent、进程不重开

- **Seen**: 1×（R417 主线，换「空日记录库」造统计页空态）
- **状态**: OPEN
- **症状**: 没先 `am force-stop` 就直接 `run-as cp` 覆盖 `databases/pregnancyjournal.db`，随后 `am start -n …/.MainActivity` 只回 `Warning: Activity not started, intent has been delivered to currently running top-most instance` —— 进程没重开，手里还是旧句柄，看到的可能是旧库；靠 `input tap` 切页也验不出新库。
- **根因**: `am start` 对已经在前台（或最近任务里活着）的 Activity 只做 intent 投递，不重建进程；而 SQLite 连接不随文件替换重开。
- **判据**: 换库三步固定顺序 —— `am force-stop` → `push` + `run-as cp` → `am start`；`am start` 的输出里出现 `Activity not started … top-most instance` 就说明这步顺序错了，重来一遍。
- **证据**: R417 第一次换库后 `am start` 回的就是这句，随后 dump 仍是换库前的 25 行日记录数据；`force-stop` + `cp` 再 `am start` 才拿到「暂无记录」的空态。

## L-722 API 35+ 从 BOOT_COMPLETED 起 `shortService` 被系统拒绝，异常在 `onCreate` 抛出直接 FATAL

- **Seen**: 1×（R418 孪生轮，飞行模式写一条后真重启）
- **状态**: FIXED（`BootSyncService.onCreate` 用 `runCatching` 接住 FGS 拒绝，退回普通服务；R418 真重启 `fgs=false` 且 457ms 跑完一轮）
- **症状**: 断网写一条 → `adb reboot`（飞行模式保持、`stopped=false`）→ 开机约 25 秒后系统弹「『孕程记』屡次停止运行」；logcat `08:39:57.450 E/AndroidRuntime FATAL EXCEPTION: main / Process: com.xiaoke799.pregnancyjournal, PID: 3603 / java.lang.RuntimeException: Unable to create service …BootSyncService / Caused by: android.app.ForegroundServiceStartNotAllowedException: FGS type shortService not allowed to start from BOOT_COMPLETED!`；`PjBoot` 一行没留，`outbox` 一条没动。
- **根因**: R414 的假设「`shortService` 正是为开机这类短活设计」在 API 35+ 被系统否掉。`startForeground` 的类型检查在**服务进程的 `onCreate`** 抛异常，接收器那层 `runCatching { ContextCompat.startForegroundService(...) }` 抓不到（异常发生在另一个进程），R414 设计的「起不来就退回 `goAsync`」兜底永远走不到 —— 等于每次开机都崩一次且无痕。
- **判据**: 同造景下 logcat 要有三段：`开机补推交给前台短服务` → `W/PjBoot 前台短服务被拒（ForegroundServiceStartNotAllowedException: …）—— 退回普通服务…` → `开机补推开始 action=… fgs=false`，紧接 `留痕 begin` / `留痕 end state=pending`；全程无 `FATAL EXCEPTION`、系统不弹崩溃框。依据：BOOT_COMPLETED 广播 `options` 带 `android:broadcast.temporaryAppAllowlistDuration=20000`，普通服务在该窗口内跑得完（实测 457ms）。
- **证据**: 旧包 r417 `08:39:57.450 FATAL EXCEPTION` + `Caused by: …FGS type shortService not allowed to start from BOOT_COMPLETED!` + `dumpsys activity broadcasts` 里 `BootSyncReceiver` 那条 `DELIVERED … terminal +42ms`；新包 r418 `08:45:54.690/54.703/54.715`（三段齐）、`08:45:55.172 结束 457ms`、`08:45:55.204 留痕 end state=pending ops=1`，`r418-d1.db` 里 `boot_push_last_v1={"at":"16:45:55","state":"later_ok","pending":0}`。

## L-723 关飞行模式不会把 Wi-Fi 带回来 —— 造「网络恢复」景必须先 `svc wifi enable`

- **Seen**: 1×（R418 孪生轮，开机离线后在 08:46:10 / 08:46:21 连试两次全失败）
- **状态**: OPEN（造景口径已记下，代码不需要改）
- **症状**: 飞行模式开着写一条待传，重启后 `cmd connectivity airplane-mode disable`，App 立刻 `onNetworkChanged` 补推，但四条线路全失败：`局域网 http://192.168.1.190:7801 ConnectException`、`10.0.2.2:7801 ConnectException`、`组网 http://100.64.7.5:7801 SocketTimeoutException（8s）`，`round done err=连接超时`。
- **根因**: `cmd connectivity airplane-mode enable` 会把 Wi-Fi 一起关掉，`disable` 只把射频状态复位，`settings get global wifi_on` 仍是 `0`（`cmd wifi status` = `Wifi is disabled`）—— 此时只有一条假的蜂窝网络，`10.0.2.2` 也不通。
- **判据**: 造「网络由断到通」必须两步：`cmd connectivity airplane-mode disable` **再加 `svc wifi enable`**，然后等 20–25 秒再看 `round done`；只看飞行模式开关就判「网络已恢复」会把客户端正常的退避重试误记成线路故障。
- **证据**: R418 `08:46:00` 三条 `线路失败`（局域网/10.0.2.2/组网全 ConnectException）、`08:46:22.701 组网 SocketTimeoutException`；`svc wifi enable` 25 秒后仍无 `onAvailable`（此时进程已被回收），直到 `am start` 才 `08:48:09.576 round done: pushed=1 pulled=1 err=null`。

## L-724 uiautomator 里 Text 自带的 clickable 节点高度只是文字高，不能当触控区证据

- **Seen**: 1×（R419 主线，统计空态 CTA 从 `Text.clickable` 改成 `Box(48.dp).clickable`）
- **状态**: OPEN（工具口径，不是产品缺陷）
- **症状**: CTA 写成 `Text(Modifier.clickable().padding().height(48.dp))` 时，dump 给的节点是 `[535,2612][809,2680]`（68px ≈ 22.6dp，只有文字高）；改成 `Box(Modifier.height(48.dp).clickable(role=Button))` 再居中放 Text 后，dump 仍报 `[535,2600][809,2680]`（80px）—— 高度只涨了 padding，跟 48dp 盒子无关。
- **根因**: Compose semantics 合并后上报的是**文字内容节点**的边界，48dp 的布局盒子在语义树里不体现。所以「dump 高度 < 48dp」既可能是真缺陷，也可能只是盒子没被报出来。
- **判据**: 验触控 ≥48dp 不能只看 dump 高度，必须在**文字上方/下方 30–50px 的空白点**真 `input tap` 一次，看是否触发预期动作；触发即 48dp 生效。
- **证据**: `r419e.xml` CTA 节点 `[535,2600][809,2680]`（80px）；`input tap 672 2606`（文字上缘 2641 之上 35px）后 dump `r419f.xml` 出现「显示 46 / 46 个记录项」⇒ 点击区高于文字，48dp 盒生效。

## L-725 清单勾选不能靠直写接口改：PUT /checklists/items/:id 对 is_checked 静默忽略

- **Seen**: 1×（R420 孪生轮，隔离服务端 7801）
- **状态**: OPEN
- **症状**: 造景要把「准生证」从 `is_checked=1` 改回 0，`node r415-srvput.js set a65907c4-… is_checked 0` 与 `… is_checked false` 两次都回 `PUT 200 {"code":0,…,"message":"success"}`，`updated_at` 也从 09:38:36 变成 09:39:22 / 09:39:27，但响应里的 `is_checked` 仍是 **1**，库里回读也是 1。看起来「改成功了」，实际值没变。
- **根因**: 清单条目接口的字段白名单不含布尔勾选（勾选在网页端走本地状态 + 其它路径），未知字段被忽略但仍照常刷新 `updated_at`。所以 200 + 新 `updated_at` 是「写了别的字段」，不是「这个字段改了」。
- **判据**: 用直写接口改某个字段后，必须把**响应体里该字段的值**与回读值一起看；只要值没变，就不许在文档/截图里记「已改回」。`updated_at` 变新不能当字段生效的证据。
- **证据**: `.verify/<round>-readme.md` D 段两次 PUT 原话；服务端回读 `is_checked=1 / updated_at=2026-12-27 09:39:27`；同轮正路（客户端 op → `round done: pushed=1`）能让服务端 `is_checked=1 / updated_at=09:38:36`，证明「勾选只能走 op」。

## L-726 Web 改密/开关配置「接口成功」不等于落盘：异步落盘前被硬杀会复活旧密码/旧会话

- **Seen**: 1×（2026-12-27 对抗实测 r1：改密后立刻硬杀，重启后旧 Cookie 仍 200；离线回滚旧 `web-sessions.json` 后重启旧会话仍被接受）
- **状态**: FIXED（`app/server/node/services/web-access.js`：`setPassword` 事务提交后、`revokeAllSessions` 前同步 `db.saveDb()`；`loadSessions` 严格要求 `fileRev && curRev && fileRev === curRev`，缺 `password_revision` 的旧文件直接丢弃并告警；`routes/web-access.js`：`writeSetting` 后与监听失败回滚后同步 `db.saveDb()`；开启分支 `!prev.enabled || modeChanged || originChanged` 都清会话）
- **症状**: 改密/关闭 Web 接口返回成功，进程随即被硬杀/断电，重启后旧密码能登录、旧 Cookie 仍有效；手动把旧 `web-sessions.json` 放回去也能继续用。
- **根因**: 设置与密码只走异步合并落盘，接口在 fsync 前返回；会话文件的 `password_revision` 被当成可缺省字段，旧格式文件 `fileRev` 为空时绕过比较。
- **判据**: 改密/关闭入口/授权撤销等安全状态变更必须在响应前同步 fsync；读会话文件时修订指纹缺失或不匹配 ⇒ 全部失效（fail-closed），不能只依赖内存 revoke。
- **证据**: 临时对抗脚本 `web_adversarial_e2e.js` r1 改密+硬杀后旧会话仍 200；修复后 r3 47/0（含离线回滚旧 `web-sessions.json`、删 `password_revision`、断网/拦截 logout、重启持久化、旧密码失败/新密码成功、关闭 Web 后硬杀重启仍关闭）；`verify_web_access.js` 597 通过 / 0 失败。

## L-727 Web 网关只按 POSIX 折叠路径会被 Windows 等价路径和 `/config` 绕过

- **Seen**: 1×（2026-12-27 对抗实测：`pair.html::$DATA` / `pair.html.` / `pair.html%20` 可命中静态放行；`/config` 暴露 FnOS 清单元数据（含 gatewayPrefix/iframe 元数据））
- **状态**: FIXED（`middleware/web-gate.js` `_blockedStatic` 加 `p === '/config'`；`services/web-guard.js` `normalizePathForGate` 拒绝 decoded path 中的 `:` 及长度 >1 且以 `.`/空格结尾的段；`server.js` 基础安全头改为 `if (!res.getHeader(...))` 条件兜底，不覆盖 Web 通道更严的 CSP）
- **症状**: 匿名 Web 请求用 Win32 会归一的畸形路径可绕过静态屏蔽；基础安全头无条件 `res.setHeader` 会让 Web 通道更严的 CSP 丢失。
- **根因**: 网关只按 POSIX 语义折叠 `.`/`..`，未拒绝 Windows 等价写法与 ADS（`::$DATA`）；静态屏蔽表遗漏 `/config`；`server.js` 基础头无条件下发覆盖了通道策略。
- **判据**: 网关必须在 decoded 路径上先拒绝平台等价畸形（`:`、长度 >1 尾部 `.`/空格、超长 URI/非法编码），再做规范化；静态敏感路径清单覆盖 `/config`；基础安全头设置前先 `getHeader` 判断，通道更严策略优先。
- **证据**: `verify_web_access.js` 新增 Windows 畸形路径、`/config` 屏蔽、落盘顺序、缺修订指纹拒绝、配置落盘与重新开启清会话等静态断言，597 通过 / 0 失败；真实 HTTP 400 断言与真实 Edge 静态路由用例通过。

## L-728 「dirty=1 但没 op」的行冷启会被自动补建 op —— 「dirty 保护」与「outbox 保护」的现场分不开

- **Seen**: 1×（R421 主线，清理与审计混合保护造景）
- **状态**: OPEN（造景 / 取证口径，不是产品缺陷）
- **症状**: 造一条 `dirty=1`、`server_updated_at` 已超 90 天的行，本想单独验「`dirty` 这一条保护」；冷启日志打出 `幽灵行补建 op：1 条`，该行同时多了一条 outbox `pending` op。淘汰后该行确实还在，但已经说不清是哪一条谓词挡住的。
- **根因**: `SyncEngine.requeueDirtyOrphans()`（第 321 轮为修「dirty 但没 op」的幽灵行而加）在每趟 push 前把这类行按本地基准重新入队 —— 这是正解；代价是运行态里「本地改过未交付」的两条保护（`dirty` 与 `outbox`）必然重合。
- **判据**: 想断言「只靠 dirty 保护」，只能在**冷启前的快照**里证明该行没有 op（造景态）；冷启之后一律按「行仍在、保护来源已合并」如实记，不要写「是 dirty 挡住的」。同理，造景时若开飞行模式跑淘汰，pending op 不会被 push 走，这一条也要写清楚，否则读日志的人会以为 op 丢了。
- **证据**: `r421-mix.db`（造景态）`outbox 2`（pending + error）→ 冷启 + 淘汰后 `r421-e1.db` `outbox 3`（多出 `r421-prot-dirty` 的 op）；`r421-prot-dirty` 行在淘汰后仍在；同轮审计原话 `已同步行 1101 条（lab_result 1101，30 天前）`、库 `1374 → 273` 行。

## L-729 `stopped=true` 时 BOOT_COMPLETED 被暂存，首次启动才补投

- **Seen**: 1×（R422 孪生轮 · 断网写 + 真 reboot 造「开机即有网」）
- **状态**: OPEN
- **症状**: 断网写产生 1 条 pending op → 恢复网络 → `adb reboot`（开机即有网）→ 开机 35s 后 `logcat -d -v time | Select-String 'PjBoot|PjSync'` **一行都没有**，`meta.boot_push_last_v1` 仍是上一次 `MY_PACKAGE_REPLACED` 的记录，`outbox` 里那条 op 仍在 `pending`。之后一执行 `am start -n …/.MainActivity`，日志立刻出现 `开机补推开始 action=android.intent.action.BOOT_COMPLETED` → `round done: pushed=1` → `开机补推结束（9352ms）`，op 当场清空、服务端 `updated_at` 同步刷新。
- **根因**: 取基线库前的 `am force-stop` 把应用置为 **stopped** 状态；Android 对 stopped 应用的显式广播（含 BOOT_COMPLETED）不投递而是排队，直到用户第一次显式启动该应用才补投。所以「开机补推没跑」是造景动作自己造成的假红，不是 BootSyncReceiver/BootSyncService 的缺陷（R418 的 `shortService` 崩溃已修，本轮 fgs=true 分支正常起）。
- **判据**: 任何 reboot 类造景，起造景前 `dumpsys package com.xiaoke799.pregnancyjournal | grep -o 'stopped=[a-z]*'` 必须是 `stopped=false`；若刚取过库（force-stop 过），先 `am start -n com.xiaoke799.pregnancyjournal/.MainActivity` 再 reboot。判「开机补推是否真跑」看三处：`PjBoot` 日志有 `开机补推开始/结束`、`meta.boot_push_last_v1` 的 `at` 是本次开机时间、outbox 由 N 变 0。三者缺一即判未跑，不得只凭「日志没动静」下结论。
- **证据**: R422 `.verify/<round>-d2.db`（reboot 后 `outbox 1`、`boot_push_last_v1 at=18:37:08`、`stopped=true`）与 `r422-d3.db`（`am start` 后 `outbox 0`、`last_push_receipt_v1={"applied":1,"replayed":0,"noReceipt":0}`）；服务端 `acff6793-… is_checked=0 / updated_at 2026-12-27 10:40:32`；README「第 422 轮（孪生）」B 段。

## L-730 清单页同名分组条目数会换（3 项 ↔ 4 项），"全部 N/89" 不变

- **Seen**: 1×（2026-12-27 第 423 轮孪生，清单页 1.2x 自查）
- **状态**: OPEN
- **症状**: `font_scale 1.2` 冷启进清单页，`妈妈·证件资料` 显示 `1/3`、成员是「身份证（NAS 改）/ 产检病历 / 准生证」；轻点「产房清单」分组头后（同一页面、未换清单、`全部 4/89 · 4%` 前后不变）该组变成 `1/4`、成员换成「身份证 / 医保卡 / 准生证 / 结婚证」，产检病历消失、医保卡与结婚证出现。
- **根因**: 未定论。最可能是清单页按 `name` 归并分组时命中了服务端另一份**同名清单副本**——隔离 NAS 上 `checklist_item` 177 行、5 组重复清单（历史遗留），每组各有一份「妈妈·证件资料」但成员不同（3 项 vs 4 项）。也可能是同一份清单里 `sort_order` 相同的两批行在折叠/展开时排序不稳定。
- **判据**: 出现「同一分组、同一时刻、条目数与成员不同」而 `全部 N/89` 不变 ⇒ 先查服务端这个 `checklist_id` 下的行数与其 `name` 分布，再判是归并键问题还是排序问题；不要只凭 UI 下"数据错了"的结论。
- **证据**: `r423a.xml`（1/3：身份证（NAS 改）/ 产检病历 / 准生证）、`r423b.xml` + `r423c.xml`（1/4：身份证 / 医保卡 / 准生证 / 结婚证），两份 dump 的 `全部 4/89 · 4%` 一致；截图 `r423-01-checklist-12x.png` / `r423-03-checklist-12x-expanded.png`。

## L-731 清单行折行时可用宽度被右侧「必备 / 自定义 + 删除」标签先吃掉

- **Seen**: 1×（2026-12-27 第 424 轮孪生：清单页长条目折行首次真跑）
- **状态**: OPEN
- **症状**: 一条 24 字的自定义清单条目在 1.0x 下折成两行，第二行只剩「印件」两个字；在 1.2x 下折点在「…与母子健 / 康手册复印件」。看起来像折行阈值飘了，实际是右侧标签先占了位置。
- **根因**: 清单行的排版是「复选框 + 名称 + 右侧标签（`必备` 红标 或 `自定义` + 删除图标）」，名称的实际可用宽度 = 卡片宽 − 左缩进（180）− 右侧标签占位（1.0x 约 200px、1.2x 约 240px）。所以名称从来不是按整行 1278 宽折行，而是 1.0x 约 875px、1.2x 约 856px 就断。数字上：1.2x 文本右缘 1036 而卡片右缘 1278，中间 242px 全是标签区。
- **判据**: 想验「长名称不截断」要按**标签之后剩下的宽度**算，不能按卡片宽度算；一次造景至少覆盖 1.0x 与 1.2x 两个字阶，且必须挑一条足够长（≥20 字）的名称，否则永远造不出折行。验完看三件事：①文本 bounds 高度是普通行的 2 倍以上（1.0x 126px vs 63px、1.2x 154px）；②文本右缘 < 标签左缘（1.2x 1036 < 1054）；③紧随其后的分组头没被挤压。
- **证据**: `r424-01-checklist-longname.png`（1.0x，`[180,1755][1055,1881]`）、`r424-02-checklist-longname-12x.png`（1.2x，`[180,1591][1036,1745]`、`自定义` `[1054,1639][1151,1697]`）、`r424f.xml`；造景与清理路径见 `README.md` 第 424 轮 B/C 节。

## L-732 造景：图片缓存水位要「该删的 + 待传保护的 + 在途临时件」三样同时在，才验得动两条文件级保护

- **Seen**: 1×（R425 主线，2026-12-27）
- **状态**: OPEN
- **症状**: 只往 `cache/photos` 灌大文件跑一次淘汰，看不出「待传行保护」和「1 小时在途保护」到底有没有生效 —— 目录清空与「保护逻辑正确」在观感上是同一件事。
- **根因**: `CacheJanitor` 的两条文件级保护都靠**文件名 + 位置 + mtime** 判：`evictImages` 只看 `f.name.contains(outbox row_id)`；`evictTemps` 只看 `cacheDir` **根下**的 `dl_*` / `pj_shrink_*` 且要求 `now - lastModified ≥ 1h`。`photos/videos/videothumb` 三个子目录里的文件永远不算临时件；`dl_*` 混进子目录就既不计数也不淘汰。
- **判据**: 造景必须同时具备 ① 超水位的大副本（≥250 MB，三个 100/90/70 MB 就够）；② 一个文件名里带 **pending outbox op 的 row_id** 的副本（op 得先注入库里，`state='pending'`）；③ `cacheDir` 根上一老一新两个临时件（老件用 `touch -t` 拨到 1 小时前）。跑完对账三条：审计里出现「图片缓存保留 N 个」「临时副本保留 N 个」，目录里保护件还在、该删的不在、`sync_row` 行数一格未变。
- **证据**: R425 `.verify/<round>-mix.db`（注入 op `r425-op-cache-0001` / `row_id=r425prot`）→ 262.0 MB / 4 文件 + 临时 6.0 MB / 2 个 → 审计原话「图片缓存 3 个 260.0 MB；图片缓存保留 1 个（待传行还要用）；临时副本 1 个 5.0 MB…；临时副本保留 1 个（1 小时内，或在待传行里）」；`r425-d1.db` `rows 268 / ob 1` 未变；截图 `r425-01-settings-cache.png`。

## L-733 饮食页搜索框用 ADB Keyboard 广播注入回 `result=0`、字没落进去：占位文字的 bounds 只是那一行字

- **Seen**: 1×（R425 主线，2026-12-27）
- **状态**: FIXED（R426 孪生轮）——真实输入框节点是 class=android.widget.EditText [138,305][1278,449]（高 144px = 48dp），点中线 (600,377) 即聚焦，广播随即落字；input tap 600 460 落在输入框下缘之外（449 以下）所以从来没聚焦过
- **症状**: `input tap 600 460` 点搜索框后再 `ime set com.android.adbkeyboard/.AdbIME` + `am broadcast -a ADB_INPUT_TEXT --es msg '螃蟹'`，回来 `Broadcast completed: result=0`，dump 里仍是占位文案「搜索 1000+ 种食物（如：螃蟹、咖啡、山楂）」，后续「搜到 → 安全卡」根本进不去。
- **根因**: dump 里这个节点的 bounds 是 `[138,449][1149,468]`（**高 19 px，等于一行文字**），它是占位文字的文本节点，不是输入框容器；点它的中心点不保证把焦点给到 Compose 的 `TextField`（R424 那次能成是因为清单页输入框 hint 节点本身就在容器内、且点的是 hint 行中心）。
- **判据**: `result=0` 就当「没写进去」，不要接着点搜索按钮（会白跑一趟）；要么点输入框左侧 padding（`x` 贴近文本框左缘、`y` 取容器中线而不是 hint 行中线），要么直接 `input text` 逐字模式，要么先用一次 `dump` 找 `class=android.widget.EditText` 或 `clickable=true` 的父容器再点。
- **证据**: R425 `.verify/<round>d.xml`（搜索框仍是占位文案、无「螃蟹」）；同轮 `r425c.xml` 是点击前的同一屏。

## L-734 饮食页「搜不到」这一支只有一句「没有找到匹配的食物」：无回显标题、无引导、无分类跳转提示

- **Seen**: 2×（R426 孪生轮复跑搜索两支、R427 主线修空态，2026-12-27）
- **状态**: FIXED（R427 主线）—— ①②③ 已改（空态补「搜索结果」标题、回显命中词、加 48dp「清空搜索」出口；searchDone=false 时仍回网页那句「请选择分类或搜索食物」）；第 ④ 项 ✕/◐ 口径差另记 L-736
- **症状**: 搜「外星料理」点「搜索」后，页面上只剩居中一行「没有找到匹配的食物」（`[36,981][1308,1042]`），既没有「搜索结果」小标题（搜到时有 `[36,861][234,938] 搜索结果`），也没有「换个关键词 / 点上面的分类浏览」这类出口提示；用户看不出下一步该做什么。搜到分支那侧的卡片还多出一行分类（螃蟹 → `水产海鲜`）和四枚晨昏标记（`备◐ 早✕ 晚◐ 哺◐`），而分类浏览列表里同类食物是 `备● 早◐ 晚● 哺●`，两处 ✕ 与 ◐ 的口径需要和网页版核对是否一致。
- **根因**: 搜索结果的空态只写了结论句，没接「引导动作」；结果卡与分类卡的展示模板也不是同一套（前者带分类副行、后者不带），空态与结果态各自手写，容易一路漂。
- **判据**: 验「搜索两支」必须同时看四件事：①搜到时有「搜索结果」标题 + 结果卡（名称、孕周结论、分类、四枚晨昏标记）；②搜不到时有空态句且**带出口**（引导语或分类入口可点）；③清空输入框（`ADB_CLEAR_TEXT`）后回到分类浏览态而不是停在空结果；④同一食物的 ✕/◐ 标记在结果卡与分类卡里一致。当前 ①②③ 已验，④ 未拍板。
- **证据**: R426 `.verify/<round>-01-search-hit.png`（搜索结果 + 螃蟹 孕中期(13-27周): 适量吃 + 水产海鲜 + 备◐/早✕/晚◐/哺◐）、`r426-02-search-empty.png`（只有「没有找到匹配的食物」）、`r426c.xml` / `r426d.xml`；分类卡对照 `r426a.xml`（菠菜 备●/早◐/晚●/哺●）。

## L-735 outbox 明文封箱只由 `enc_outbox_v1` 一次性标记驱动：标记 `done` 之后冒出来的明文 op 永远不会再被封

- **Seen**: 1×（R427 主线，2026-12-27）
- **状态**: FIXED（R427 主线）—— 改成每次启动都跑 `sealLegacyOutbox()`（幂等，`sealedOps>0` 才打日志），历史标记照旧补写
- **症状**: 取库回读时发现 `outbox` 里躺着一条 `r425-op-cache-0001`（R425 图片缓存造景注入的那条），`state=error`、`key_version=0`、`length=29`、payload 明文 `{"note":"r425 cache protect"}`；同一份库 `meta.enc_outbox_v1=done`，`enc_kek_version=2`，其余敏感字段全是 `enc1:`。也就是说这条明文 op 从被注入那天起就没再被碰过，重启多少次都一样，还会在设置页挂着「失败 1 条」。
- **根因**: 第 241 轮的封箱写在 `if (store.meta("enc_outbox_v1") == null) { store.sealLegacyOutbox() … }` 里 —— 一次性迁移语义。正常写路径（`enqueue`）当场封没问题，但**任何绕过写路径进库的 op**（造景注入、抢救文件回灌、以后新代码漏封、老库带过来的行）都不在兜底范围内，明文就长期落盘（dump sqlite 直接可读）。
- **判据**: 判「`outbox.payload` 落盘是否合规」不能只看 `enc_outbox_v1=done`，要**逐条扫** `substr(payload,1,5) <> 'enc1:'` 的 op（任何 state 都算：pending / error / conflict）。兜底动作必须幂等、只封 `key_version`、不动 `sync_row` 的 `dirty/local_seq/server_updated_at`。
- **证据**: 修前 `r427-d0.db`：`outbox` 一条 `r425-op-cache-0001 / error / key_version=0 / len=29 / 「{"note":"r425 cache protect"}`；装新包冷启后日志 `13:29:04.974 W/PjCrypto(14061): 启动兜底：outbox 明文 op 补封 1 条`；修后 `r427-d1.db`：同一条 `key_version=2 / len=85 / enc1:ApFcie7B6`，`sync_row rows_total=268 / dirty=0` 一格未动。随后 `DELETE FROM outbox WHERE op_id='r425-op-cache-0001'` 清残留，回读 `268/ob 0/cf 0/dirty 0`。

## L-736 同一食物在「搜索结果卡」与「分类浏览卡」里的晨昏标记不一致（`早✕` vs `早◐`）

- **Seen**: 2×（R426 孪生轮复跑搜索两支、R427 主线回归命中支，2026-12-27）
- **状态**: OPEN（待与网页版口径核，未改代码）
- **症状**: 搜「螃蟹」时结果卡的四枚标记是 `备◐ 早✕ 晚◐ 哺◐`；而从「水产海鲜」分类进同一条食物时，同类卡片是 `备◐ 早◐ 晚◐ 哺◐`（同一 stage 键 `early` 在一处被判成「避免/✕」、另一处被判成「限量/◐」）。
- **根因**: 未定。两种可能：①服务端两个接口（分类列表 / 搜索）对同一食物的 `safety_by_stage` 取值不同（`avoid` vs `limit`）；②客户端两条路径的解析口径不同（`parseItems(arr)` 的 `mode` 参数在搜索支传了 `"search"`）。前端 `components/FoodSafetyCard.vue` 的 `miniIcon` 是同一套，所以更可能是数据源不一致。
- **判据**: 修之前先把**服务端两份原始响应**摆一起比（`GET /diet/food/categories` 与 `GET /diet/food/search?q=螃蟹` 里同一条 `safety_by_stage` 的五个值），确认是数据差还是解析差；数据差要报给 NAS 端，解析差别在客户端对齐。
- **证据**: R426 `r426-01-search-hit.png`（结果卡 早✕）对照 `r426a.xml`（分类卡 早◐）；R427 回归帧 `r427e.xml` 同一个 `早✕` 复现（`[201,1187][260,1235] 早✕`）。

## L-737 `ADB_CLEAR_TEXT` 在输入框没聚焦时会打崩 ADB Keyboard（NPE on ExtractedText），不是「广播成功但没清掉」

- **Seen**: 1×（R427 主线，2026-12-27）
- **状态**: OPEN（测试工具坑，不改产品代码）
- **症状**: 冷启后按顺序「tap 饮食 tab → tap 搜索框 → ime set AdbIME → `am broadcast -a ADB_CLEAR_TEXT`」，约 7 秒后整页回到桌面；logcat 里是 `com.android.adbkeyboard` 的 `FATAL EXCEPTION: main`：`RuntimeException: Error receiving broadcast Intent { act=ADB_CLEAR_TEXT }`，`Caused by: NullPointerException: Attempt to read from field 'CharSequence android.view.inputmethod.ExtractedText.text' on a null object reference`（`AdbIME$AdbReceiver.onReceive(AdbIME.java:157)`）。
- **根因**: 那一次 tap 其实没落到输入框（App 还在冷启中，底栏 tab 的 tap 落在上一个界面），输入法手里没有 `ExtractedText`；`ADB_CLEAR_TEXT` 的接收器直接读 `currentInputConnection.getExtractedText(...).text`，空指针就整只 IME 崩掉，**连带把 App 顶到后台**（表现像「App 自己退出」）。
- **判据**: ①冷启后先 `dump` 确认目标页面真的在前台（底栏 8 个 tab 的文字节点在位），再点输入框；②点完先 dump 一次确认 `EditText ... focus=true`，再发 `ADB_INPUT_TEXT` / `ADB_CLEAR_TEXT`；③看到「回到桌面」先查 `ADB_CLEAR_TEXT` 的 NPE，不要当成 App 崩溃去查产品代码；④`ime set` 要在输入框聚焦之后再做。
- **证据**: R427 `13:25:08.994 E/AndroidRuntime(1644): FATAL EXCEPTION: main / Process: com.android.adbkeyboard` 全栈；同轮 `r427a.xml` 已是桌面（`Play 商店 / Gmail / 相册 / YouTube`），而按「先 dump 确认前台再点」重做后 `r427d.xml` 一次成功。

## L-738 「替客户端预推」是验幂等收尾最省事的造景法（不必解 outbox 密文）

- **Seen**: 1×（2026-12-27，R428 孪生轮）
- **状态**: OPEN（候选做法，先记下待复用；无缺陷）
- **症状**: 想验「服务端已收、客户端回执丢了，再推一次会不会多出记录」，难点是 outbox 里的 `payload` 已封成 `enc1:` 密文，从库外拿不到明文构造同一个 op。
- **根因**: outbox 一律密文（合规），但同一行的 `sync_row.payload` 在清单/饮食这类明文表里是明文，且 `op_id / base_updated_at / table / row_id` 在 outbox 里都是明文列。
- **判据**: 能从库里拼出 `{op_id, table, id, base_updated_at, data}` 且 `data` 取自 `sync_row.payload`，则可用 HMAC 脚本替客户端先推一次；之后客户端再推同一 `op_id`，服务端必回 `duplicates`，客户端应收 `replayed=1` 并把 `server_updated_at` 写成预推那一次的 `updated_at`。
- **证据**: R428 —— `PREPUSH-1 200 applied:["deb7139d-…"] updated_at 13:45:48`；客户端重推后 `last_push_receipt_v1={"applied":0,"replayed":1,"rows":1,"sent":1}`，`sync_row dirty 0 / server_updated_at 13:45:48 / local_seq 18 未变`，`outbox 0`；服务端该 id 1 行、`updated_at` 未改写、表 177 行不变。对照正常 applied 路径 `is_checked=0 / 13:47:18 / applied:1 replayed:0`。
- **坑**: 预推必须在客户端离线（飞行模式 + `am force-stop`）时做，否则客户端一联网就先把自己那条推上去，`duplicates` 现场造不出来。

## L-739 造「从没拿到回执」的景不能拿「正在冲突里的那一行」来当

- **Seen**: 1×（R429 造景 v1：把清单行同时设成 `server_updated_at=''` 又注一条假 `conflict`）
- **状态**: 观察
- **症状**: 设置页明明显示「从没拿到回执 1 条（待产清单条目 1 条）」+ 按钮在位，点「现在补推这 1 条」后 `requeueOrphansNow()` 返回 0，库内 `outbox` 仍 0 行、日志没有「补建 op」一行，看起来像按钮没接线。
- **根因**: `SyncStore.neverDeliveredRows()` 的 SQL 带 `NOT EXISTS (SELECT 1 FROM conflict …)` —— 冲突未解决的行按要求「pull 冻结、不许补推」，所以那一行被排除；同一行不能既是「从没拿到回执」又在冲突里。造景时把两个条件压在同一个 row_id 上，等于自己把唯一的候选行关掉。
- **判据**: 造这类景先用 `SELECT row_id FROM sync_row WHERE server_updated_at='' AND NOT EXISTS(...)` 在库上试跑一遍，确认能捞出目标行，再回写设备；捞出 0 行就是造景错了，不是 UI 错了。
- **证据**: `r429-mix.db`（`268/0/1/0`，假冲突 id `r429fake-conflict` 与目标行同 row_id）⇒ 点按钮返回 0；改 `r429-mix2.sql` 删假冲突、把目标换成 `acff6793…`（`268/0/0/0`）后，冷启即补建 op、三格变「待传 1」。

## L-740 退避窗口内点同步，`error` 为空但一条都没发 —— 不许写「同步完成」

- **Seen**: 1×（R429 飞行模式点「现在补推这 1 条」）
- **状态**: 观察
- **症状**: 离线点按钮，卡片提示「…同步完成：上传 0 条」，而三格明明是「待传 1」；用户会以为已经推上去了。
- **根因**: `syncBlocking` 在退避窗口里直接返回，`SyncReport.error` 为 null、`pushed` 为 0 —— 「没报错」不等于「发了并拿到回执」。UI 用 `err == null` 直接映射成「完成」就是把「没尝试」说成「成功」。
- **判据**: 提示语只允许说「已触发一次同步：这次上传 M 条」，并且必须同时展示三格实时数字（待传/冲突/失败）；「已同步」的唯一判定仍是 `applied` + 服务端 `updated_at` 落库。
- **证据**: `r429m.xml` 原文案「已在队列里（这次没有新增 op），同步完成：上传 0 条」；改文案后重装（`r429-build3.log` BUILD SUCCESSFUL）。

## L-741 「从没拿到回执」的行补推=新建提交，NAS 有同 id 时必进冲突（是设计不是缺陷）

- **Seen**: 1×（R429 联网补推 `acff6793…`）
- **状态**: 观察
- **症状**: 联网后那条 op 推上去，立刻多出一条冲突（`冲突镜像：服务端 1 条 / 本地 1 条`），行没变成已同步，看着像补推失败。
- **根因**: 这类行的 `base_updated_at` 是空（从没拿到回执就不知道服务端版本），push 只能按「新建」提交；而服务端同 id 已存在 ⇒ 版本比对不过 ⇒ 按契约回 `conflicts`，冲突未解决前行保持冻结。这正是「不静默覆盖」的实现方式。
- **判据**: 要看补推成功路径（`applied` + 新 `updated_at`），必须挑 NAS 上**不存在**的 id 造景；对已存在 id 的行，正确结局是进冲突页，点「结掉这条（两边内容相同）」或选版本后行才拿到回执。
- **证据**: `r429-02-settings-repush-conflict.png`（冲突卡 1 条 + 单按钮）；点掉后 `r429-03-settings-conflict-resolved.png`「全部已同步（0/0/0）」；`r429-d3.db` 该行 `server_updated_at=2026-12-27 10:40:32`、`outbox 0 / conflict 0 / dirty 0`；NAS 库 `checklist_item` 仍 177 行、该行 `updated_at` 未变。

## L-742 真 reboot 的 BOOT_COMPLETED 晚到约 50 秒，空 logcat 不等于广播没来

- **Seen**: 1×（R430 孪生轮真 `adb reboot` 造开机补推）
- **状态**: 观察
- **症状**: `sys.boot_completed` 已是 1、`pidof` 为空、`logcat -d` 里 grep `PjBoot` 一条都没有 —— 看起来「电池优化把开机广播吞了」或「stopped=true」。再等 40 秒，`Start proc … for broadcast {…BootSyncReceiver}` 与 `I/PjBoot 开机补推开始 action=BOOT_COMPLETED` 才出现。
- **根因**: `BOOT_COMPLETED` 在 boot completed 之后还要等系统把各 pre-boot 队列排空才逐包投递，模拟器冷启下实测约 **50 s** 才到本包；这期间 App 进程根本还没 fork，自然没有任何 `Pj` 日志。
- **判据**: 验开机补推必须「等广播落地」：轮询 `pidof com.xiaoke799.pregnancyjournal` 或 `logcat -d | grep BootSyncReceiver`，看到 `Start proc … BootSyncReceiver` 再下结论；不要在 `boot_completed=1` 的那一刻抓日志就断言「没触发」。
- **证据**: R430 时间线：14:36:47 keystore2 开始 monitor boot_completed → 14:37:16 `wait_for_boot_completed done` → 14:37:53 `Start proc 3649 … for broadcast {…BootSyncReceiver}` → 14:37:54 `I/PjBoot 开机补推开始`、`留痕 end state=pending ops=1 total=1` → 14:38:26 `round done: pushed=1 pulled=1 err=null`、`开机补推欠的那一轮已补齐（pending 清零）`。

## L-743 `r421-mix.js` 会静默丢掉「以 `--` 注释开头」的整条语句

- **Seen**: 1×（R432 孪生轮用 SQL 文件造「业务键归并」景）
- **状态**: 观察
- **症状**: SQL 文件第一段写了两行 `--` 说明再跟 `INSERT INTO sync_row …`，跑完 `r421-mix.js` 只打印后两条 `OK:`，自检 `rows` 仍是 268、`dirty` 仍是 0 —— 看着像「INSERT … SELECT 条件没命中」，其实那条语句根本没执行；紧随其后的 `INSERT INTO outbox` 靠 `(SELECT payload …)` 拿到 NULL 也照样插进去了，留下一条 payload 为空的僵尸 op。
- **根因**: `r421-mix.js` 用 `text.split(/;\s*\n/).map(trim).filter(x => !x.startsWith('--'))` 切语句，**以注释开头的整段都会被当注释过滤掉**（注释后面的真实 SQL 一起丢）。它不会报错，只会少打一行 `OK:`。
- **判据**: 用 `.verify` 下任何「SQL 走文件」的探针时，①每条语句必须**以真实 SQL 开头**，注释放在语句末尾或整段放文件尾部；②看输出 `OK:` 行数是否等于语句数；③写库后必须用 `r320q.js` 单独回读确认（自检里的计数可能因为少执行一条而与预期「看起来接近」）。
- **证据**: R432：第一版 SQL（注释开头）输出只有 1 条 `OK:`、自检 `[268,1,0,0]`、回读 `select … where row_id like 'dr-r432merge%'` 为 `(no rows)`；去掉开头注释后 3 条 `OK:`、自检 `[269,1,0,1]`、`outbox` 里那条僵尸 op 用 `DELETE` 清掉重插后 payload 非空。

## L-744 Composable `Text(...)` 的字符串拼接里，第二个 `run {}` 会被当成位置参数（Color）

- **Seen**: 1×（R432 孪生轮给「上次回执」行加第二段尾巴）
- **状态**: 观察
- **症状**: 给已有 `"… 条" + run { … },` 的 `Text(...)` 再插一段 `, run { … }`，编译报 `None of the following candidates is applicable: fun Text(text: AnnotatedString, …) / fun Text(text: String, …)`，看着完全不像类型问题。
- **根因**: `Text` 的前两个位置参数是 `(text, modifier)`（`modifier` 默认但仍是位置参数），第三/四才是 `color`/`fontSize`。第一段 `"…" + run {}` 拼成一个 String 没问题；**第二个 `run {}` 作为独立实参**就成了第二个位置参数 —— 类型对不上任何候选，于是报「没有匹配的候选」。同类坑：在 `Text(...)` 里连续写两个 `if (...) "…" else ""`。
- **判据**: 字符串尾巴有 2 段以上时，先在 `Text` 之前用 `val tail = run { StringBuilder() … }` 拼成**一个** String，再 `Text("…" + tail, style = …, color = …)`；或者全部用命名实参（`text = …`）把位置参数锁死。
- **证据**: R432 第一次 `assembleDebug` 7s `BUILD FAILED`，`MeScreen.kt:565` 报候选不适用；改成 `receiptTail` 单字符串后同一条命令 15s `BUILD SUCCESSFUL`，界面上「上次回执 … 条（其中 1 条按业务键归并进已有那行，NAS 上没多出记录）」正常显示（`r432a.xml`）。

## L-745 造「pull 守卫挡下 N 行」的景时，服务端那行 `updated_at` 必须顶到客户端 `since` 游标之后，否则它压根不在返回包里

- **Seen**: 1×（R433 主线轮造相册/清单 pull 挡下景，第一次顶到 16:20:49 时摘要没尾巴）
- **状态**: 观察
- **症状**: 本地已经把某行置成 `dirty=1` 并插了一条 `state='error'` 的 outbox op，服务端也把同一行的 `updated_at` 用单字段 PUT 顶新了；冷启后设置页三格确实是「待同步 1 条（待传 0 / 冲突 0 / 失败 1）」，但同步卡摘要仍是「上传 0 条 · 拉取 0 条」，新加的那句「另有 N 条本地还没提交完，先没覆盖」根本不出现 —— 看上去像新代码没生效。
- **根因**: `/sync/pull` 是按客户端游标 `since` 增量拉取的；`since` 在上一次成功同步时就推进到了当时的服务端时刻（本轮是 16:21 之后）。造景把行顶到 `16:20:49`，虽然比它自己原来的 `15:17:24` 新，但**仍早于游标** ⇒ 这行不在 pull 返回包里 ⇒ `pullAllInner()` 里那趟循环一条都没遍历到它，`skippedDirty` 自然是 0，摘要尾巴按 `K>0` 才出的条件不成立。旧日志里也没有「pull 跳过 N 行」这一条。
- **判据**: ①造这类景时，顶新后的服务端时间必须**晚于** `meta.since`（客户端设置页「上次同步 HH:MM」就是它附近的值，或直接读 `select value from meta where key='since'`）；②顶完先点一次「立即同步」，再 dump 看摘要；③同时 `logcat -s PjSync:*` 必须看到 `pull 跳过 N 行本地未确认的改动`，没有这行日志就说明这不是守卫挡的、而是压根没拉到。
- **证据**: R433 第一次顶到 `2026-12-27 16:20:49`（`r415-srvput.js set acff6793… is_mandatory 1`），冷启 20s 后 dump `r433f.xml`/`r433m.xml`：三格 1 条（0/0/1）但摘要为「上传 0 条 · 拉取 0 条」、无尾巴、logcat 无「跳过」行；把同一行再顶到 `16:25:38` 后点「立即同步」，dump `r433u.xml` 立刻出现「上传 0 条 · 拉取 0 条（另有 1 条本地还没提交完，先没覆盖，等交上去再跟 NAS 对齐）」，logcat `12-27 16:25:37.641 PjSync: pull 跳过 1 行本地未确认的改动（dirty/outbox/conflict）` + `round done: pushed=0 pulled=0 err=null`。

## L-746 `r415-srvput set <id> is_checked 0` 永远回 1：探针传的是字符串 "0"，服务端按真值判断

- **Seen**: 1×（R434 孪生轮，2026-12-27 16:41 设备时刻）
- **状态**: 观察（修正 L-725 的归因，不改服务端）
- **症状**: 想用 `node r415-srvput.js set acff6793-… is_checked 0` 把清单项复原成未勾选，`PUT /checklists/items/:id` 返回 `200 code:0`，但 `data.is_checked` 仍是 1，`updated_at` 被顶新 ⇒ 误以为「服务端根本不接受 0」（L-725 就是这么写的）。
- **根因**: `r415-srvput` 把第三个参数当字符串塞进 JSON，body 里是 `"is_checked":"0"`；服务端这一列走真值判断（`"0"` 在 JS 里是 truthy），于是落库为 1。改用 App 自己的写入口（传 JSON 布尔 `false`）再点一次取消，服务端立刻回 `is_checked=0`、`updated_at=16:41:46`。
- **判据**: 造景/复原要看的是**返回体里的列值与 `updated_at`**，不是 HTTP 200；凡「传 0 却回 1」先查探针是不是把数字写成了字符串，再看 App 真写路径的表现，两者不一致时以 App 布尔路径为准。
- **证据**: `.verify/<round>-readme.md` C 节第 11 步；服务端回读 `SELECT id,is_checked,updated_at FROM checklist_item WHERE id LIKE 'acff6793%'` → `1 / 2026-12-27 16:40:12`（探针 0 之后）、`0 / 2026-12-27 16:41:46`（App 取消后）。

## L-747 「旧包验证新代码」会把早已修好的问题当成新缺陷

- **Seen**: 2×（R434 的「从没拿到回执 2 条」与「内容与 NAS 不同、没排队 1 条：2026-11-28」两条结论）
- **状态**: OPEN
- **症状**: 在设备上跑验证时，设置页常挂「从没拿到回执 2 条（宫缩记录 1、宫缩计时 1）」，数据对账巡检又报「内容与 NAS 不同、没排队 1 条：2026-11-28」，看起来是两处新的一致性缺陷；换成当轮源码编出来的包后，这两处都不复现。
- **根因**: 设备长期装的是 `.verify/<round>-release-signed.apk`（**代码停在 R380**），而 append 表排除（R386 的 `SyncStore.APPEND_TABLES` / `neverSyncedCount()` / `neverSyncedByTable()`）与 stale / drift 判定改动都在 R380 之后；旧包的行为与当前源码根本不是一回事。
- **判据**: 设备上看到的任何「缺陷」，先核两件事再当结论：① 设备上现在装的是哪个包（`adb shell dumpsys package com.xiaoke799.pregnancyjournal | findstr versionName lastUpdateTime`，或对照 `.verify` 里最近一次 install 记录）；② 这个现象涉及的源码是不是晚于该包的轮次。两者对不上时，先 `assembleRelease`/`assembleDebug` 装机再复现，否则会把已修好的东西当新发现。
- **证据**: R434 两条结论在 `r435-release`（当轮源码）上均不复现 —— 设置页无「从没拿到回执」行（`r435-01-settings-current.png`、`r435a_raw.txt`）；巡检 11 张表手机/NAS 全等（`r435b_raw.txt`、`r435c_raw.txt`）；R433 库快照按源码口径查 never-delivered = 0 行（`r320q.js` 输出）。

## L-748 设置页「解密失败」文案把「密文坏了」一律说成「密钥不在这台手机上了」

- **Seen**: 1×（R436 故意把一条已同步日记的密文改成 `enc1:corrupted-by-r436`）
- **状态**: OPEN（需用户拍板是否改文案）
- **症状**: 密文被改坏（密钥完好）时，设置页写「加密密钥不在这台手机上了（换机或系统清过），这些行已停止显示」；日记页横幅写「有 1 篇日记读不出来（本地密文解不开）」—— 两处对**同一个原因**的表述不同，前者把原因锁死成「密钥没了」，用户照这句话去换机/清系统的方向排查会跑偏。
- **根因**: 解密失败只有一种 UI 分支，文案按最常见的成因（换机丢 Keystore 密钥）写死；实际至少三种成因（密钥缺失 / key_version 轮换未覆盖 / 密文本体损坏或被外部改写），代码没有区分就统一出口。
- **判据**: 造「密钥完好、密文损坏」景即可复现：只改 `payload` 里某敏感字段为 `enc1:xxx`，`dirty=0`、`local_seq` 不动，其余不碰；冷启后看设置页那一段的归因句。若归因句仍只有「密钥不在这台手机上了」，即为本坑。
- **证据**: `r436-02-settings-unreadable.png`（设置页原话）、`r436-01-diary-unreadable.png`（日记页横幅）、`r436d_raw.txt`（同一份 dump 里两段文案并存）、`r436-corrupt.js`（造景只改 content）、`r436-d0.db` → `r436-d1.db` 对照。

## L-749 同步卡状态文本变长变短会把下方按钮整体推移，按上一张 dump 的坐标点击会空点

- **Seen**: 2×（R433 造 pull 守卫景、R436 点「从 NAS 重拉这几行」首次空点）
- **状态**: OPEN
- **症状**: 刚 dump 到「从 NAS 重拉这几行」在 `[210,1573][570,1634]`，点 `y=1603` 没反应；再 dump 发现同步成功后失败说明行消失，卡片整体上移，按钮已在 `[210,1425][570,1486]`，改点 `y=1455` 才命中。
- **根因**: 设置页同步卡是纵向流式布局，状态说明（网络错误三行 / 单行「上传 N 条 · 拉取 M 条」）行数会随同步结果变化，其下所有内容的 y 坐标随之平移；点击前若沿用旧 dump 的坐标，就会落在卡片空白或别的控件上。
- **判据**: 目标按钮上下 200px 内存在会增减行数的状态文本（同步摘要、错误说明、补推留痕）时，**点击前必须重新 dump 取当前 bounds**，不能用前一步的坐标；空点后先 dump 复核再补点，不要连续盲点。
- **证据**: `r436f_raw.txt`（按钮 1425–1486，第一次点击已错过）→ `r436g_raw.txt`（重 dump、按 1455 点击后进入「正在同步…」）→ `r436h_raw.txt`（`拉取 281 条`、提示消失）。

## L-750 `input tap` 触发不了 Compose 的 `onLongClick`，验长按必须用同点 `input swipe` 按够时长

- **Seen**: 1×（R437 验相册缩略图长按）
- **状态**: OPEN（手法已定，尚未在别的页面复用验证）
- **症状**: 给 `PhotoCard` 的缩略图换成 `combinedClickable(onClick, onLongClick)` 后，用 `input tap <x> <y>` 打同一点，只进了预览弹窗、批量栏不出现；换成 `input swipe <x> <y> <x> <y> 900` 才命中三件事：头部「选择」→「退出选择」、底部「已选 1 项」、卡片描边转主色。
- **根因**: `adb shell input tap` 的下压-抬起间隔只有几十毫秒，达不到 Android 的长按阈值（`ViewConfiguration.getLongPressTimeout()` 默认 500ms）；`input swipe` 同起终点时可以显式指定持续时间，等效于「按住不放」。另一半原因是 Compose 的 `combinedClickable` 需要 `ExperimentalFoundationApi`（本文件 `@OptIn` 原来只有 `ExperimentalLayoutApi`），缺 import 时是**编译期**报错，不会静默 —— 但代码写完之后若只用手势试，容易把「没反应」误判成状态没接对。
- **判据**: 验 Compose 长按一律 `input swipe x y x y 900`（≥800ms）；一次 dump 里同时断言「入口文案翻转（选择→退出选择）」+「长按产生的容器（批量栏）」+「可点的动作按钮」三样，缺一样就不算过。
- **证据**: `r437a_raw.txt`（长按前：`选择`、无批量栏）→ `r437b_raw.txt`（长按后：`退出选择`、`已选 1 项`、`全选当前`、`清空`）；`r437-01-album-longpress.png`。

## L-751 待上传条数按「行」算，连点同一行凑不出「≥10 条积压」

- **Seen**: 1×（R438 验 `431-8` 的 ≥10 条分支）
- **状态**: OPEN（复用点未在源码里确认，下轮核对）
- **症状**: 飞行模式下对清单里**同一行**（产检病历）连续点 10 次（`input tap` 之间 sleep 1.5s，串在一条 `adb shell` 里跑），每次点击界面都翻转了勾选，但设置页三格「待上传」**从头到尾是 1**；同步后回执也是「新写 1」，NAS 该行值没变（10 次偶数翻转回到原值）。
- **根因**: （推断，待核）三格的「待上传」数的是 `outbox` 里 pending 的 **op 条数**，而同一行的连续改动共用一条 pending op（后一次改写在原 op 上覆盖 payload、只把 `sync_row.local_seq` 继续 +1）。`SyncStore.enqueue()` 本身是逐条插入，复用点应在写入路径更早的一段（`bumpUserWrite`/`upsertRowGuarded` 一带，本轮未逐行核对到具体分支，故标「推断」）。
- **判据**: 要造「待上传 = N」，必须点 **N 个不同行**（每个行一次即可，不要重复点）；判断积压条数是否真的长上去了，只看三格与 `outbox` 行数，不要看界面翻转次数。想造大积压又不想动太多数据，可选「同一行点 1 次 + 改动 10 个不同字段的页面（如日记新建 10 篇）」，而不是重复点同一控件。
- **证据**: `r438e_raw.txt`（10 次连点后「待上传 1」）；`r438g_raw.txt`（推完回执「新写 1 · 重放 0」、三格 0/0/0）；`r438-d0.db`（`r421-mix.js` 自检 `ob=1`）。

## L-752 `install -r` 热装后直接点底部 tab 会落到系统浏览器，先确认 `mCurrentFocus` 再点

- **Seen**: 1×（R439 装 release 包后第一次点相册 tab）
- **状态**: OPEN
- **症状**: `adb install -r r439-release-signed.apk` 成功后立刻 `input tap 588 2848`（相册 tab 中心），随后 dump 拿到的却是 Chrome 的「搜索网络」离线页（`搜索…` 在 `[216,171][984,315]`、底部「你处于离线状态，请检查网络连接」）；差点把这几个 chrome 控件当成相册页的搜索框与 chip 去量高度。
- **根因**: `install -r` 结束时系统会自动拉起 App（旧结论），但拉起与获得窗口焦点之间有延迟；本轮当时的焦点还在上一轮残留在任务栈里的 Chrome，点击就落进了浏览器。dump 反映的是「当前前台」而不是「我以为的前台」，所以坐标、控件都能对上却全是别的 App 的。
- **判据**: 装机后第一次点击前，先跑 `adb shell dumpsys window | Select-String 'mCurrentFocus'`，确认是 `com.xiaoke799.pregnancyjournal/...MainActivity`；或 dump 后先断言页面标题（相册要见「孕期相册」、设置要见「设置」卡片标题）存在，再按 dump 里的 bounds 点击。dump 结果里出现 `chrome`/`搜索网络` 字样即为落错 App，`am force-stop com.android.chrome` + 重新 `am start` 再继续。
- **证据**: `r439d_raw.txt`（Chrome「搜索网络」离线页，被误当相册）→ `r439e_raw.txt`（回 App 后同一坐标点进相册，5 个 chip 144px）。

## L-753 「安全重建」是两段式：第一下只展开自检说明，第二下「确认重建」才真跑

- **Seen**: 1×（R440 孪生轮取「已停止重建」证据）
- **状态**: OPEN
- **症状**: 在设计页点「安全重建本地缓存」后 dump 里既没有「已停止重建」也没有任何动作留痕，只有一段新出现的说明块；第一反应是「按钮没反应/点击没落在按钮上」，差一点重复点或改判为缺陷。
- **根因**: 这个按钮是两段式：第一下把确认块展开（「会先自检：还有 N 条未同步、M 条从没拿到回执。四项任一非空就停下不清；全空才清掉已同步行、从 NAS 全量重拉一遍」），同时出现「确认重建」按钮；只有点第二下才真正跑自检并把结果写成一行结论。设计上是给「不可逆动作」加二次确认，不是 bug。
- **判据**: 取这条证据要点两下：①点「安全重建本地缓存」→ dump 应出现「会先自检」「确认重建」；②点「确认重建」（坐标从 ①的 dump 里取，本轮为 `[875,1641][1045,1702]`）→ dump 才出现「还有 N 条未同步（待传 x / 冲突 y / 失败 z），已停止重建」。只点一下就当「没反应」是误判。
- **证据**: `r440g_raw.txt`（第一下：确认块 + 确认重建按钮）→ `r440h_raw.txt`（第二下：还有 1 条未同步…已停止重建）、`r440-03-rebuild-blocked.png`。

## L-754 「推前对时」只在有网 + 有 op + 对时过期三条件齐时才会触发：离线点「立即同步」是不会去问钟的

- **Seen**: 1×（R441 主线想验「离线没取到墙钟」分支时）
- **状态**: OPEN
- **症状**: 飞行模式 + 待上传 1 条，点「立即同步」后，设置页仍写「上次推前问钟 02:43」、`logcat -s PjClock` 没有新行 —— 看起来像「推前对时坏了 / 按钮没生效」，其实那趟根本没走到对时那一步。
- **根因**: `calibrateBeforePushIfStale()` 挂在 push 路径里（`runSync()` → `calibrateBeforePushIfStale()` → `pushAll()`），而离线时同步器在发起 push **之前**就按网络判定结束这一趟（状态直接进「网络还没通，正在自动重试」）。没有 push 就没有对时；`clock:probe_at` 自然不长。
- **判据**: 想验「推前对时」必须同时成立三条：① 有 op 要推（`outbox` 非空；光有 `dirty` 不算）；② 对时过期（`meta.clock_check_at_ms` 距 `now` 超过 `SIGN_WINDOW_MS` = 5 分钟）或从没对过；③ **网络是通的**。造②最省事的办法：`am force-stop` 后把库取出来，用 `r421-mix.js` 把 `clock_check_at_ms` 改到两天前，再回写、联网、冷启。造「离线没取到墙钟」这一档则更麻烦：需要「网络判定为通、但请求本身失败」（桩占端口或断 DNS），离线模式造不出来。
- **证据**: `r441-clock.log`（离线点按钮后最后一行仍是 02:43 的历史记录；把 `clock_check_at_ms` 改到 2 天后冷启，立刻出现「推前对时（距上次对时 2884 分钟）：已按 NAS 墙钟校准…」）；`r441-d0.db` / `r441-clockstale.sql`。

## L-755 开机补推的留痕在「本来就没有队列」时也写「把队列传完了」，前半句会把「其实没同步」读成「同步完成了」

- **Seen**: 1×（R442 孪生轮飞行中真重启后）
- **状态**: OPEN
- **症状**: 飞行模式重启，开机补推确实跑了，但设置页那行写「开机补推 04:40:15 当时把队列传完了，但拉取没成功（网络没通或超时）—— 打开 App 会自动重拉」。不细读后半句的人会以为「开机就把数据传完了」＝已同步；实际这一趟既没推成也没拉成（队列本来就是 0 条，「传完了」只是空话）。
- **根因**: 这句留痕是复用的同一条模板，`上传` 与 `拉取` 两个结果各自取真值，但「传完了」这个措辞对 `0 条` 与 `N 条 applied` 不作区分，前半句永远是好消息、后半句才是坏消息。
- **判据**: 判「开机补推有没有真同步」不能只看这行，要看三格是否 `0/0/0` + 「上次同步」时刻是否被推进。若「上次同步」还停在开机那一刻之前，说明这趟没拉成。本轮就是 `04:40`（boot，pull 失败）→ 04:41（回前台重拉成功）才对上。
- **证据**: `r442-04-settings-after-reboot.png` + `r442h_raw.txt`（同一屏既有「开机补推 04:40:15 … 拉取没成功」，又有「上次同步 12-28 04:41」）；`r442-03-reboot-checklist.png`（重启后清单 5/89 仍在，说明离线数据没丢）。

## L-756 改 `font_scale` / 深色模式会让 Activity 整建重建并跳回「首页」tab，按上一屏坐标点/swipe 会全部落在首页

- **Seen**: 1×（R442 孪生轮切字号与深浅色时）
- **状态**: OPEN
- **症状**: 为了拍「深色 1.3x 设置页同步卡」，先 `settings put system font_scale 1.3` + `cmd uimode night yes`，然后按上一轮记住的位置 swipe 两下 —— dump 出来却是**首页**（宫缩计时器/胎动计数器/今日记录），两下 swipe 全刷在首页上，白跑一轮。
- **根因**: `font_scale` 与 `uiMode` 都是配置变更，Compose 宿主重建后回到初始 tab（首页），不保留「当前在第 8 个 tab」这一状态。截图/坐标脚本若跨配置变更连续执行，前面记下的坐标全部失效。
- **判据**: 任何一次改 `font_scale` / `cmd uimode` 之后，**必须先 dump 或先 `input tap` 第 8 tab（x=1260, y≈2848）再 swipe**，不能接着上一屏的坐标继续点。判断是否已回首页看 dump 里是否出现「宫缩计时器 / 今日记录」这类首页文案。
- **证据**: `r442a_raw.txt`（改完配置后 dump 出首页节点，`宫缩计时器 b=141,191,430,282`）；同轮补一次 `input tap 1260 2848` 后才拿到设置页（`r442b_raw.txt` 含 `立即同步`）。

## L-757 「上次清理」拿最近一次检查冒充，且启动检查刷满审计环

- **Seen**: 1×（第 443 轮；现象自第 288 轮就有，本轮首次被当成缺陷抓出）
- **状态**: FIXED
- **症状**: 设置页「缓存与重建」卡第一行写「上次清理：2026-12-27 21:18:56 自动检查 未超水位：…」—— 明明没清任何东西，却挂在「上次清理」名下；同时「最近清理记录」5 条里 4–5 条是同款「自动检查 未超水位」，真清理（手动清理/重建）被挤到看不见。
- **根因**: `writeEvictAudit()` 对「未超水位也写一条」没有区分「检查」与「清理」，两件事共用 `evict:<ts>` 环和 `evict:last`；`lastEvictAudit()` 取 `evict:last`（= 最近一条，多数是启动检查），界面标签却叫「上次清理」。40 条环按时间淘汰，每次冷启一条检查 ⇒ 真清理记录随启动次数被顶掉。
- **判据**: 界面「上次清理」那一行必须含 `手动清理` / `自动清理` / `rebuild` 之一，且 `meta` 里 `evict:[0-9]*` 中 `v LIKE '自动检查|%'` 的条数 ≤ `EVICT_CHECK_KEEP`(3)；两条任一不满足即判失败（看 dump 文本 + `r320q.js` 计数，不看截图观感）。
- **证据**: 改前 —— 第 442 轮 dump 里能读到「上次清理：… 自动检查 未超水位」；改后 —— `r443a_raw.txt`「上次清理：2026-12-27 18:20:31 手动清理 …」「上次检查：2026-12-27 21:20:23 自动检查 未超水位 …」，`r443-d1.db` 分组计数 `自动检查 3 / 手动清理 1`。

## L-758 Gradle daemon JVM 崩溃被当成编译失败

- **Seen**: 1×（第 443 轮 05:19）
- **状态**: OPEN（环境侧，非代码；先记手法）
- **症状**: `.\gradlew.bat :app:assembleDebug --console=plain` 返回 exit=1，日志尾部只有 `Task :app:packageDebug` 与 `Gradle build daemon disappeared unexpectedly`，没有一行 `e:` 编译错误；同一次改动 `--no-daemon` 重跑 21s SUCCESS。
- **根因**: Gradle daemon（pid <pid>，已跑 4 小时、第 12 次构建）JVM 自身崩溃（同目录留下 `hs_err_pid12608.log`），不是 Kotlin 编译错。
- **判据**: 构建失败但日志里搜不到 `e: file://…` 与 `error:`，且出现 `daemon disappeared unexpectedly` / `hs_err_pid*.log` ⇒ 判为 daemon 崩溃，先 `--no-daemon` 重跑一次再判断代码；不要把这种失败写进「本轮编译未通过」。
- **证据**: `.verify/<round>-build2.log`（尾 30 行含 `JVM crash log found: file:///…/hs_err_pid12608.log`）、`.verify/<round>-build3.log`（`BUILD SUCCESSFUL in 21s`）。

## L-759 dump 解析在 `-f` 参数里嵌 `-replace`，坐标列全空

- **Seen**: 1×（第 444 轮孪生轮 05:37）
- **状态**: OPEN（探针脚本手法坑，非产品缺陷）
- **症状**: 一条 dump 解析命令输出形如 `· 上次清理… y= h=169`、`数据对账 y= h=` —— 文本正常、y 与 h 两列全空，看上去像节点没有 bounds，实际 dump 里 bounds 齐全。
- **根因**: 把 `($_.bounds -replace '…','$2')` 直接写在 `-f` 的参数位上（且第二个参数又套了一层 `-replace ($_.bounds -replace …)` 当 pattern），PowerShell 会先把整条 `-f` 的结果当左操作数再做 `-replace`，捕获组编号对不上，替换成空串；不是 dump 的问题。
- **判据**: 解析 uiautomator dump 一律两段式 —— 先 `if($_.bounds -match '\[(\d+),(\d+)\]\[(\d+),(\d+)\]'){ … $matches[2]/$matches[4] … }`，再用 `"{0,5}-{1,5} | {2}" -f $matches[2],$matches[4],$t`；**禁止**在 `-f` 参数里嵌 `-replace`，也禁止拿整段 bounds 当 pattern。输出里出现 `y=` 或 `h=` 后紧跟分隔符即判失败。
- **证据**: `.verify/<round>a_raw.txt` 首轮解析输出（`y= h=169` 等全空）→ 改两段式后同一份 dump 得到 `176- 263 | 缓存与重建`、`572- 648 | 全部已同步…`、`1877-1958 | 重新巡检`。

## L-760 空队列时的开机补推会写「把队列传完了」，用户以为传丢了东西

- **Seen**: 3×（R331 冷启后与「冲突 1」同屏撞见、R442 真重启后原话「当时把队列传完了，但拉取没成功」、R444/R445 稳态 0/0/0 真重启）
- **状态**: PROMOTED → `docs/code-standards.md#CS-47`（第 445 轮落地：`SyncEngine.noteBootPushBegin` 记 `ops0`、`noteBootPushEnd` 带进收尾、`bootPushLine()` 按存量分句）
- **症状**: 设置页同步卡「开机补推 06:22 当时已完成（开机后没打开 App 就把队列传完了）」——但这一趟 `pushed=0`、开机前队列本来就是空的，用户根本没记过任何东西。同一句话在「真有 3 条待传、传完了」和「一条都没有」两种现场都出现，读起来像「有东西被传走了，但我不知道是什么」。
- **根因**: `noteBootPushBegin()` 只写 `state=begin`，`noteBootPushEnd()` 只看**收尾时**的 `pendingCount()==0 && unsynced().total==0` ⇒ `state=ok`；「开机那一刻队列里到底有几条」从来没被记下来，文案只能一律说「传完了」。`ops` 字段记的是收尾时的待传数（恒 0），不是开工时的存量。
- **判据**: `boot_push_last_v1` 的 JSON 里 `state=ok` 且 `ops0==0` ⇒ 这一趟开机补推**没有任何待传改动**，文案必须说「队列本来就是空的」；`ops0>0` 才允许说「把 N 条传完了」；老 meta 没有 `ops0` 键（`-1`）才落回旧句。
- **证据**: 第 445 轮真重启（`adb reboot` → `sys.boot_completed=1` 39s）→ logcat `PjBoot : 开机补推留痕 begin at=06:22:26 ops0=0` / `end state=ok ops=0 total=0 elapsed=13688ms` → 冷启后设置页 dump（`.verify/<round>a_raw.txt`，y 1993–2093）原话「**开机补推 06:22:39 当时队列本来就是空的（开机前没有待传改动），拉取也已完成**」，截图 `.verify/<round>-01-bootpush-empty.png`。
- **备注**: 同一处还留一个口径：`ops0>0` 时写的是「把 N 条待传的传完了」——N 是**开工存量**，不是「本趟真发出去的 op 数」（中途可能被静默闸门/退避拆成多轮）。要精确到「真发了几条」得再记 `pushed`，本轮没做，写在这里待拍板。

## L-761 密文解不开的行会被从 sync_row 删掉，只剩一条 meta marker，但文案说「已暂时隐藏、数据没丢」

- **Seen**: 1×
- **状态**: FIXED（R447 落地：本地副本不再删、pull 写回同一事务清标记、设置页按三种成因报数）
- **症状**: 把一条已同步日记的 `payload.content` 改成坏密文（`enc1:corrupted-by-r436`）后冷启，日记页出现「有 1 篇日记读不出来（本地密文解不开），已暂时隐藏 —— 数据本身没丢」，列表不渲染该条；但取库对比发现 `sync_row` 268 → 267、`diary_entry` 30 → 29，坏的那一行已从表里消失，只留下 `meta.enc_unread:diary_entry|<row_id> = content@<ts>` 一条 marker。
- **根因**: 未定位到具体写入路径。两种可能：(a) 解密失败的读取路径把行判定为「不可用」后顺手删除（当作可从 NAS 重拉的空槽）；(b) 某处 `upsertRowGuarded` 在解不开时写了空 payload 导致行被判无效后清理。要定案需在 `data\SyncStore.kt` 里搜 `enc_unread` 的写入点与相邻的 `DELETE FROM sync_row`。
- **判据**: 造坏密文冷启后取库，`sync_row` 总行数与坏行所属表行数**不得减少**；`SELECT count(*) FROM sync_row WHERE row_id='<坏行>'` 必须 =1，且该行应带不可读标记；若确要清已同步副本，文案必须写「本地副本已清掉、可从 NAS 重拉」，不能写「已暂时隐藏、数据本身没丢」。
- **证据**: 第 446 轮孪生 —— `r446-d0.db`（改前 268 行 / diary 30）、`r446-d1.db`（坏密文，`out rows=268 dirty=0 enc_rows=75`）、`r446-d2.db`（冷启后 `rows=267` / `diary=29`，`meta` 里 `enc_unread:diary_entry|dy-4c57bedd-f32e-4d3c-91ab-57d119df33b4=content@1798411189392`）；界面原话见 `.verify/<round>e_raw.txt` y 723/865；回写 `r446-d0.db` 后该条（`2026年12月24日 / r271_second_draftR330D`）回到列表（`.verify/<round>k_raw.txt`）。R447 修完复跑同一剧本：坏密文冷启后取库 `r447-d2.db` 得 `rows=268 diary=30 bad_row=1 marks=1`（行数不减），设置页 y 1606「1 条本地数据无法解密（日记 1 条）」；点「从 NAS 重拉这几行」后 `r447-d3.db` 为 `rows=268 diary=30 marks=0`。

## L-762 `:app:assembleRelease` 在宿主可用内存 3.5–4.8 GB 时连续四次 daemon 崩溃，同一时刻 `assembleDebug` 却是 35s SUCCESS

- **Seen**: 1×
- **状态**: OPEN（环境/宿主侧，代码无需改；判据是「换一个内存充裕的时段就能过」）
- **症状**: 四种日志、同一根因族：`Unable to start the daemon process`（`r447-build-release.log`，可用内存 3.5 GB）→ `--no-daemon` + `GRADLE_OPTS=-Xmx1536m` 仍 `Unable to start`（`release3.log`）→ `gradlew --stop` 释放到 4.8 GB 后变成 `Gradle build daemon disappeared unexpectedly`（`release4.log`）→ 再跑 `The message received from the daemon indicates that the daemon has disappeared`（`release5.log`）。
- **根因**: 宿主侧内存不够让 Gradle 起 JVM（模拟器 `Pixel_10_Pro_XL` 常驻就吃掉一大块）。release 要跑 R8/minify，峰值比 debug 高一截，所以「debug 能过」不代表「release 能过」。`--no-daemon` 在 Gradle 8.9 里仍会 fork 一个 single-use daemon，并不等于「不起 JVM」—— 所以它救不了 OOM。
- **判据**: 先看失败日志里有没有 `e: file://…`（真编译错）。没有、只有 `Unable to start` / `disappeared` ⇒ 先 `gradlew --stop` 再跑一次；仍失败就记环境问题，别按「代码坏了」去改代码。同理，**别拿 debug 包冒充 release 包交付**，要在 README 写明设备上装的是哪一份。
- **证据**: 第 447 轮 —— 四次 release 日志如上；`r447-build.log` / `r447-build2.log` 各 `BUILD SUCCESSFUL in 35s`；`Win32_OperatingSystem.FreePhysicalMemory` 实测 3.5 / 4.8 GB；失败后 `app\build\outputs\apk\release\app-x86_64-release.apk` 的 `LastWriteTime` 仍是上一轮的 6:24:59（说明这一轮的产物根本没生成，不能拿旧包当新包）。R448 追加：daemon 日志末尾终于露出了具体报错 —— `ERROR: D8: java.lang.OutOfMemoryError: Unable to allocate 32442448 bytes`，即 1024m 堆下 release 的 dex 合并（D8）直接 OOM；把堆抬到 2560m 后 D8 不再报 OOM，但整个 daemon 在 `:app:mergeDexRelease` 消失。两侧边界（1024m 太小 / 2560m 挤死进程）已在同一台可用 4.0–4.3 GB 的机器上量到，见 `r448-build-release2.log` / `r448-build-release3.log`。

## L-763 Compose 的 `Text` 不认 Markdown，文案里写 `**加粗**` 会在屏幕上原样显示星号

- **Seen**: 1×
- **状态**: OPEN（写 UI 文案时的通用注意点）
- **症状**: 设置页同步卡无法解密块第一版把关键半句写成 `**本地副本仍留在手机里、没有被删**`，dump 出来的原文与截图里都是带 `**` 的字符串，看着像排版事故。
- **根因**: Compose Material3 的 `Text` 只走 `AnnotatedString`（`SpanStyle` / `buildAnnotatedString`），不做 Markdown 解析。README/LESSONS 里写 `**` 是有效的（那是 Markdown 渲染），搬到 `Text(...)` 的字符串字面量里就只是普通字符。
- **判据**: `uiautomator dump` 的 `text` 属性里出现 `*` / `**` / `#` / `` ` `` ⇒ 说明把 Markdown 语法写进了界面文案。要强调就用 `fontWeight`/`color` 分段，或干脆用普通中文断句。
- **证据**: 第 447 轮 —— dump `r447b_raw.txt` y 934 原话含 `**本地副本仍留在手机里、没有被删**`，截图 `r447-02-settings-unread.png` 初版可见星号；去掉星号后重编译，dump `r447d_raw.txt` y 1658 已是干净文本。

## L-764 PowerShell 传 `-Dorg.gradle.jvmargs="…"` 会被拆成任务名，必须 `--%` 或分开传参

- **Seen**: 1×（R448 08:30，`r448-build-release.log`）
- **状态**: OPEN
- **症状**: `.\gradlew.bat :app:assembleRelease -Dorg.gradle.jvmargs="-Xmx1024m -XX:MaxMetaspaceSize=512m"` 立即报
  `Cannot locate tasks that match '.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=512m' as project '.gradle.jvmargs=-Xmx1024m -XX' not found`，
  18s 就 FAILED，看起来像「构建配置坏」，其实是命令行被 PowerShell 拆开：`-Dorg` 被当作参数名吃掉，后面的值按空格切成多个 token，bat 把它们当成任务名。
  这不是构建错，所以日志里既没有 `e: file://…` 也没有 daemon 报错——很容易被误判成代码问题（R447 也踩过同一形态：`r447-build-release2.log`）。
- **根因**: Windows 上 `gradlew.bat` 经 cmd 传参，PowerShell 又会先做一次自己的 token 化与引号剥离；`-Dprop=value with spaces` 这种形态没有一层能完整保住。
- **判据**: 失败信息里出现 `.gradle.jvmargs=…` / `Cannot locate tasks that match '.<prop>…'`，且总耗时 <20s ⇒ 是传参问题，不是编译问题。
- **证据**: `r448-build-release.log`（19s FAIL，`Cannot locate tasks`）vs 同一命令加 `--%` 后 `r448-build-release2.log`（真正进到 `:app:mergeDexRelease` 才失败）；`r447-build-release2.log` 同形态。

## L-765 淘汰审计只报四类「绕开」，无法解密行被静默跳过

- **Seen**: 2×（R449 09:15 `r449d_raw.txt` 复现 + R450 10:00 `r450d_raw.txt` 修复后同剧本复核）
- **状态**: FIXED（R450：`skippedBrief()` 补 `store.unreadableCount()`，文案加「 / 无法解密 N 条」；设置页同步补一句「清理也不会淘汰它」）
- **症状**: 淘汰确实没删坏密文行（`rows` 268→262，坏行仍在），但设置页「上次清理」只写
  「绕开 本地改动 0 / 待发 0 / 冲突 0 / 失败 0 条（未同步一律不参与淘汰）」，
  「无法解密」这一类不在其中。用户看到「行数少了 6」却找不到「为什么还有 1 条没清」的解释，
  只能靠行数差反推，容易误判成「坏行被静默丢了」。
- **根因**: `data\CacheJanitor.kt` 的 `skippedBrief()`（约 348–353 行）只取 `dirtyRowCount()` / `unsynced()` 的
  pending·conflict·failed 四个数；而淘汰谓词里的 `NOT EXISTS(… k = 'enc_unread:' || …)`（`SyncStore` 约 2765 的 SQL 片段）
  是第五类排除，没人把它翻译成审计文案。
- **判据**: 造景（坏密文行 + 6 条已同步行的 `server_updated_at` 同时回拨 30 天以上）→ 点「立即检查并清理缓存」
  → 若「已同步行 N 条」比回拨行数少 1，而「绕开 … 失败 0 条」仍为 0 ⇒ 命中本坑。
- **证据**: `r449-d2.db`（7 行回拨）→ 点清理后 `r449d_raw.txt` y 1816 原话「已同步行 6 条（diary_entry 6，30 天前）」；
  取库 `r449-d3.db` = `rows_all=262 diary=24 marks=1 bad_row_still=1 backdated_left=1`；截图 `r449-02-settings-after.png`。
  - **R450 复核（修复后同剧本）**: 审计原话变成「… / 失败 0 条 / **无法解密 1 条**（未同步一律不参与淘汰）」；
    同一屏对照 `01:56:56 自动检查` 仍写「无法解密 0 条」（冷启没进日记页、标记还没写），取库 `r450-d1.db` = 262/24/1/1。

## L-766 `apksigner` 在宿主内存紧张时报 `Unable to allocate 1048576 bytes` 并挂住不退，须先 `gradlew --stop`

- **Seen**: 1×（R450 09:57，`r450` 重签第一次）
- **状态**: OPEN
- **症状**: `assembleDebug` 刚成功（33s）就紧接着跑 `apksigner sign`，立刻抛
  `Exception in thread "pool-2-thread-27" java.lang.OutOfMemoryError: Unable to allocate 1048576 bytes`
  （栈在 `com.android.apksig.internal.util.FileChannelDataSource.feed` → `ChainedDataSource.copyTo`
  → `ApkSigningBlockUtils$ChunkDigester.run`）；进程不退出、命令一直挂着，前台等到 120s 被转后台，
  看起来像「签名很慢」而不是「签名已经崩了」。
- **根因**: `apksigner.bat` 的 JVM 默认堆 + 直接内存按宿主物理内存比例给，而 Gradle daemon（R450 时还挂着 8:30 起的那个）
  仍占着 1 GB 量级；D8/打包刚结束、页缓存还没回收时，直接缓冲区申请 1 MB 就失败。签名阶段的失败与「APK 有损」无关，
  重签同一份输入即可。
- **判据**: 签名命令输出里出现 `OutOfMemoryError: Unable to allocate` 且栈里有 `apksig` / `ChainedDataSource`，
  同时 `gradlew --stop` 后重跑立刻成功 ⇒ 内存持续性不足，不是 keystore/参数问题。
- **证据**: R450 —— 第一次重签挂住（120s 转后台，stdout 即上述 OOM）；`.\gradlew.bat --stop` 后宿主可用内存
  6.11 GB，重跑同一命令 `exit=0`、产物 `r450-debug-resigned.apk` 46,784,022 B。

## L-767 「立即重拉」不是立即：横幅消失要 15–22s，10 秒就下结论会误判成没反应

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 点日记页横幅里的「立即重拉这几行」后等 10 秒截屏，横幅仍原样在屏上（状态栏时间已从 02:33 变 02:34，排除截图复用），差点判成「按钮点了没反应 / 白点一次」。
- **根因**: 重拉是一次真实 pull（6 条被淘汰行 + 1 条坏行都要从 NAS 取回、落盘、解密、再 recompose），完成后才写 `enc_unread_repull_last_v1` 并触发界面刷新；10 秒正落在「传输 + 落盘 + 解密」窗口内，属正常耗时而非缺陷。
- **判据**: 判「重拉到底有没有生效」的唯一可靠方式看库——`enc_unread:*` 标记数、`unread_ts:*` 数、`enc_unread_repull_last_v1` 里的 `settled / left / gaveUp`；单张 10 秒截图不足以定性，UI 至少要等到 ~22 秒后再看。
- **证据**: R451 —— 点前 `r451-01-diary-unread.png`（横幅 + 12-24 那条被隐藏）；10 秒后截图横幅仍在；再等 12 秒 `r451-03-diary-restored2.png` 横幅消失、列表顶部出现「2026年12月24日 · r271_second_draftR330D」；取库 `r451-d1.db` = `268 / 0 / 0 / 0 / marks 0`，`repull_last_v1 = {"ok":true,"settled":1,"gaveUp":0,"left":0}`。

## L-768 断网冷启时清单页那行是「客户端自造句」，分档句被顶掉了

- **Seen**: 2×
- **状态**: FIXED（第 454 轮：Offline 档只放行「NAS 连上了但…」那一族，网络侧一律回落分档句；网络侧与 NAS 侧两个分支都真跑过）
- **症状**: 飞行模式冷启后进清单页，红条里写的是「连不上服务器：局域网地址和组网地址都不通，确认端口（7801）和网页端手机客户端通道」，而不是第 259/279 轮定下的分档句「连不上 NAS（手机没网，或设备不在线）—— 清单没丢，联网后会自动补上」。两句都在时用户会去查端口，而手机其实只是没网。
- **根因**: 这句是 `ApiException` 的**客户端自造 message**（`net\ApiClient.kt:2407`，`httpCode==0` = 局域网与组网两条线路都没连上）；`net\Errors.kt` 的 `failHintOf(kind=Offline)` 第 109–110 行优先用 `detail.usableAsServerReason()`，而 41 字未超 80 字上限、也不含 `Exception|java.|kotlin.`，于是被当成「服务端给的原因」原样上屏。`usableAsServerReason` 只挡长度与异常串，挡不住「客户端自造」这一类。
- **判据**: 判「分档文案有没有生效」不能只看有没有红条 —— 要看句子是不是 `failHintOf` 三句之一；`Offline` 档上屏若含「端口（7801）」「网页端手机客户端通道」这类**本地排查话术**，就是 detail 顶掉了分档句。修法：`Offline` / `Signature` 两档不吃客户端自造 detail；或给自造 message 打标记，`failHintOf` 见标记回落默认句。
- **证据**: R452 —— 飞行后 `ping 10.0.2.2` 回 `Network is unreachable`，冷启 24s 后清单页 `r452b_raw.txt` y 227 = 上述自造句、y 255「重试」，同屏 `3/54 必备已准备 6%`、`全部 5/89 · 6%` 仍在（数据没丢）；截图 `r452-03-checklist-offline.png` 403,656 B；恢复网络后三格回 0/0/0（`r452-04-settings-recovered.png` 369,692 B）。

## L-769 断网档和弱网（挂住）档在清单页长得不一样：一个有红条，一个一条都没有

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 同一台设备、同一页（清单）、同样是「去不到 NAS」：飞行模式（R452）时清单页顶部有红条 + 「重试」；本轮挂住桩（连接建立成功但永不回包、客户端读超时，R453）时清单页**干干净净一条错都没有**，只有设置页状态块显示「第 3/3 次自动重试 · 35 秒后开始」。
- **根因**: 两条路径的失败位置不同。飞行/不可达是在建连阶段立刻失败，页面拿聚合数的那次请求当场抛错 → 页面渲染 `FailLine`；挂住是连接成功、请求已发出，页面在等回包期间仍然用**本地缓存的聚合数**（`3/54`、`全部 5/89 · 6%`）先渲染，等超时那一下到来时用户已经不在这一帧了，页面没有把「正在重试」透出到列表页。
- **判据**: 判「弱网档有没有被正确处理」不能只看列表页有没有红条 —— 必须到**设置页同步卡**看状态块（第 N/3 次重试 + 下次开始时间）与诊断行的「网络失败 / 签名被拒」两个计数是否分开。列表页静默**不等于**数据丢了（本轮同屏 `3/54`、`5/89` 全在）。
- **证据**: R453 —— `r453a_raw.txt`（挂住档清单页，y 270 起直接 `3/54`，无错条）vs `r452b_raw.txt`（飞行档清单页 y 227 红条）；`r453-01-checklist-timeout.png` 388,444 B / `r452-03-checklist-offline.png` 403,656 B；设置页 `r453-02-settings-timeout.png` 显示「第 3/3 次自动重试 · 35 秒后开始」「签名被拒 14 · 网络失败 716」。
- **待办（未做，需主线拍板）**: 若要「列表页也能看出在重试」，得把同步状态（重试第几次 / 下次何时）透出到 `FailLine` 之外的一处轻量常驻提示；不做则至少在 README 里把这条差异写清，避免后来人拿清单页截图当「弱网已处理」的证据。

## L-770 起故障桩别用 Start-Process，用 PowerShell 的 run_in_background 直接跑 node；停进程要 require_escalated

- **Seen**: 1×
- **状态**: OPEN（本轮已按此跑通，建议转 CS）
- **症状**: 为了让 7801 回 500/400 或干脆不回包，`Start-Process node …` 连试两次都返回「**等待用户授权超时**」，进程没起、端口没占，档位又只能记 Not run。同一轮里 `Stop-Process -Id 65476 -Force` 用默认权限也被同样拦过（历轮 R436/R447 都撞过这一条）。
- **根因**: 沙箱对「新建外部进程」与「杀进程」都走用户授权弹窗，弹窗超时即静默失败；而 PowerShell 工具自带的 `run_in_background` 是工具内受管的后台任务，不走那条授权路径。
- **判据**: 桩起没起成，只看 Get-NetTCPConnection -LocalPort 7801 -State Listen 有没有监听（2 秒内应出现）；返回「等待用户授权超时」且端口无监听 = 没起成，这时**不要往下截图取证**，否则会把桩没起当成分档没生效。收工判据三条同时成立：7801 listening、模拟器 ping 10.0.2.2 有回包、设置页三格回 `0/0/0`。
- **做法（本轮实测可用）**:
  1. 停占端口的进程 → `Stop-Process -Id <pid> -Force` + `sandbox_permissions=require_escalated`（弹窗被点过一次即放行；停完 `Get-NetTCPConnection -LocalPort 7801 -State Listen` 应回空）。
  2. 起桩 → `Set-Location <桩目录>; $env:STUB_CODE='500'; node <桩.js>`，带 `run_in_background: true`；2 秒后 `7801 listening` 即就绪。
  3. 换桩 → 先 `TaskStop <backgroundTaskId>`，再起下一个；**别用 Stop-Process 杀桩**（又回到授权路径）。
  4. 收工 → 按原命令 + 原 env 起真服务端，同样走 `run_in_background`；起来后先 `ping 10.0.2.2` 再冷启 App 复核三格。
- **证据**: R453 —— 停 65476 后 `7801 free`；`r367-hang7801.js` / `r352-stub500.js`（500、400 两轮）三个桩均由 `run_in_background` 起停成功；真服务端 12:35 起回，`7801 listening`、`ping 10.0.2.2` 2/2（1.32/2.31 ms）、设置页三格回 `0/0/0`。此前「弱网超时 / 500 / 4xx 三档」自 R436 起长期 Not run，本轮一次清零。
## L-771 模拟器的 qemu 单进程吃掉 50 GB 提交内存，Gradle daemon 连 2 MB 的 mmap 都拿不到

- **Seen**: 1×（R454 连续四次编译失败）
- **状态**: OPEN
- **症状**: `.\gradlew.bat :app:assembleDebug` 每次都在十几秒内回 `Gradle build daemon disappeared unexpectedly`；daemon 日志（`%USERPROFILE%\.gradle\daemon\8.9\daemon-*.out.log`）**断在 `Executing build with daemon context` 那一行**，没有任何 Java 异常；换 3 GiB / 1024 m / 512 m 三档堆都一样。512 m 那档唯一区别是能编过 Kotlin/D8、只在 `:app:packageDebug`（`IncrementalSplitterRunnable`）失败，极易被误读成「D8 OOM」。
- **根因**: 不是 D8、不是 Gradle 参数、不是沙箱。真凭据是仓库根的 `hs_err_pid70532.log` 首段：「There is insufficient memory for the JRE to continue / Native memory allocation (mmap) failed to map 2097152 bytes」。查提交账：`Win32_OperatingSystem` 的 `TotalVirtualMemorySize - FreeVirtualMemory` = **88.85 GB / 89.08 GB**，而 `Get-Process qemu-system-x86_64` 的 `PrivateMemorySize64` 单进程 **50.52 GB**（`WorkingSet64` 只有 2.4 GB）。模拟器把整机提交额度吃满，JVM 连 2 MB 都 mmap 不到。
- **判据**: 编译「秒死且 daemon 日志断在 Executing build」时，先做两件事再谈参数：① 看 `hs_err_pid*.log` 有没有「insufficient memory / Native memory allocation」；② 算提交账 `(TotalVirtualMemorySize-FreeVirtualMemory)/1MB` 与最大 `PrivateMemorySize64` 进程。若 qemu 一家 > 40 GB 而提交率 > 95%，就是它。
- **处置（本轮实测有效）**: `adb -s emulator-5554 emu kill` → 提交立刻 88.85 → **38.18 GB** → 同一条编译命令 **17 s** 通过；随后 `emulator -avd Pixel_10_Pro_XL -no-snapshot-load` 冷启（`sys.boot_completed` 15 s），`install -r` 数据保留（`firstInstallTime` 未变）。模拟器被 kill 不会丢 AVD 数据，只是要重走一次冷启 + 重新 `am start`。
- **证据**: `r454-build.log` / `r454-build2.log` / `r454-build3.log` / `r454-build4.log`（四次 disappeared）、`hs_err_pid70532.log`、`r454-build7.log`（`BUILD SUCCESSFUL in 17s`）；`app-x86_64-debug.apk` 43,814,987 B → 重签 `r454-debug-resigned.apk` 43,830,806 B。

## L-772 后台任务里 `node -r <相对路径桩>` 找不到模块，要写绝对路径

- **Seen**: 2×（R454 起真服务端两次失败）
- **状态**: OPEN
- **症状**: `Set-Location '<repo>'; node -r tools\verify\tcp_shim.js app\server\node\server.js` 起服务端时回 `Error: Cannot find module 'tools\verify\tcp_shim.js'`（`requireStack: ['internal/preload']`）；另一形态是把 cwd 也设成 `app\server\node` 再跑同一句，报 `Cannot find module '<repo>\app\server\node\app\server\node\server.js'`（相对路径被拼了两次）。端口始终没监听，看起来像「服务端起不来」。
- **根因**: `node -r` 的 preload 模块按 **node 进程的 cwd/解析根** 解析，不按脚本参数里的相对目录；而后台任务包装层的 cwd 与 `Set-Location` 的生效时序并不可靠。历史上 README 写的「cwd `app\server\node` + `node -r … app\server\node\server.js`」这对组合本来就是矛盾写法。
- **判据**: 起桩/起服务端的唯一判据是 `Get-NetTCPConnection -LocalPort 7801 -State Listen` 有监听；报 `Cannot find module` 且端口不监听 = 路径问题，不是脚本问题（不要去看桩本身的逻辑）。
- **做法**: `-r` 与脚本**都用绝对路径**：`node -r '<repo>\tools\verify\tcp_shim.js' 'app\server\node\server.js'`，cwd 用仓库根 `<repo>`。起完先查监听再冷启 App。
- **证据**: R454 —— 第一次 `MODULE_NOT_FOUND 'tools\verify\tcp_shim.js'`、第二次 `MODULE_NOT_FOUND '…\app\server\node\app\server\node\server.js'`、第三次（绝对路径）`7801` 68092 起来；同轮桩（`r367-hang7801.js`）用相对脚本名 + `.verify` cwd 反而正常，因为脚本参数是相对 cwd 的普通路径、不是 preload。
## L-773 release 编译在 R447/R448 连败七次后，只多一步 `gradlew --stop` 就 84 秒过了

- **Seen**: 1×（R455 首次成功）
- **状态**: OPEN
- **症状**: 同一仓库、同一 `gradle.properties`（`-Xmx3072m` 未改），R447 四次 + R448 三次 `assembleRelease` 全败（形态是 `mergeDexRelease` 处 daemon 消失或 D8 `OutOfMemoryError`）；R455 开工先 `.\gradlew.bat --stop`（回「2 Daemons stopped」），随后 `assembleRelease` 一次过、`BUILD SUCCESSFUL in 1m 23s`（51 tasks），全程无任何参数调整。
- **根因**: （推断）那两个残留 daemon 私有内存合计 ≈3.4 GB，且带着上一轮 `mergeDexRelease` 失败残留的堆与缓存；停掉后新 daemon 用干净堆跑 R8/D8，3072m 足够。与 L-771（模拟器吃满提交额度）是同一族问题的两个入口：**先看谁在占内存，再谈堆大小**。
- **判据**: 日志断在 `mergeDexRelease` 且提交内存并不紧张（`(TotalVirtualMemorySize-FreeVirtualMemory)/1MB` 明显低于上限）时，不要先加 `-Xmx`（加大会在 `:app:mergeDexRelease` 处消失，见 R448 的 2560 m 档），先 `gradlew --stop` 再原参数重编一次。
- **证据**: `.verify/<round>-release.log`（`BUILD SUCCESSFUL in 1m 23s`，`> Task :app:mergeDexRelease` 一次过）；产物 `app-x86_64-release.apk` 36,929,943 B → 重签 `r455-release-signed.apk` 36,941,778 B。

## L-774 release 包与 debug-resigned 同证书，`install -r` 可互相覆盖且数据/密钥都不丢；但装 release 会失去 `run-as`

- **Seen**: 1×
- **状态**: OPEN
- **症状**: 需要 release 包冒烟时，担心「装 release 会把模拟器里的 268 行数据和 Keystore 密钥洗掉」，或反过来担心装回 debug 会丢数据。
- **事实（本轮实测）**: 两个包都用 `.verify\release-keystore\pj-release.jks` 签（证书 SHA-256 `b2982011…a480229`），所以 `install -r` 互为升级：release 装上后首页照旧显示 27周2天 / 预产期 2027-03-27 / 今日用药 0/1，设置页「密钥第 2 版 · 密文行 75 条」照常解出明文；装回 `r454-debug-resigned.apk` 后 `run-as … ls databases/pregnancyjournal.db` 回 290,816 B。
- **根因**: Android 以「包名 + 签名证书」判定是否同一应用。release 与 debug-resigned 都是 `pj-release.jks` 签的、包名同为 `com.xiaoke799.pregnancyjournal`，所以 `install -r` 是普通升级，`/data/data/<pkg>` 与 Keystore 里按「uid + 包名 + 别名」绑定的 `pj_local_kek` 都不动；`run-as` 只对 `android:debuggable=true` 的应用开放，release 包自然失效。
- **判据**: release 包 `android:debuggable=false`，`run-as` 失效 —— 试图 `run-as cat databases/…` 会回 Permission denied 或 63 字节垃圾。所以「装 release 冒烟」与「取库取证」不能同时进行：要么先取库再装 release，要么冒烟完装回 debug。
- **证据**: R455 —— release 包 `install -r` 回 `Success` 后首页 dump（`r455a_raw.txt`）44 条文本，含 `27周2天 · 孕中期`、`预产期 2027-03-27`、`今日用药 / 补充 0/1`；设置页 dump（`r455b_raw.txt`）「密钥第 2 版 · 密文行 75 条 · 待发 op 密文 0 / 明文 0 条」；装回 `r454-debug-resigned.apk` 后 `run-as … ls -l databases/pregnancyjournal.db` 回 `290816 字节`。
- **做法**: 冒烟顺序固定为「`assembleRelease` → 重签 → `install -r` → 冷启截图/dump → `install -r` 装回 debug-resigned → `run-as ls` 验回」。两条 `install` 都带 `-r`，不要 `-d`（不需要降级）。

## L-775 设置页「孕期切换」列出两条预产期 `2026-10-08` 的档案，疑似服务端重复行

- **Seen**: 1×（R455 顺手观察）
- **状态**: OPEN（未核 NAS 侧行数）
- **症状**: release 包设置页「孕期切换」区共三项：`预产期：2026-10-08`、`预产期：2026-10-08`、`预产期：2027-03-27 当前 / 小豆子`。前两条**同名同日期无昵称**，像是同一条档案被写了两遍。
- **影响**: 客户端只是照实渲染，属于数据侧问题（与 L-730「服务端 5 组重复 checklist，177 行」同族）；但它会误导用户以为「有两个宝宝档案」，切换页也无法区分这两条。
- **根因**: 客户端孕期切换是直接遍历 `pregnancy` 表的行渲染，不做去重；若 NAS 侧存在同 `due_date` 两条（同族于 L-730 的重复数据），界面就照实列出两条，客户端自身无缺陷。
- **证据**: `r455d_raw.txt`（release 包装机后设置页 dump）连续两行 `预产期：2026-10-08`，第三行 `预产期：2027-03-27 当前 / 小豆子`；截图 `.verify/<round>-04-settings-sync-release.png` 281,843 B 同屏可见。

- **判据**: 真伪看 NAS 侧
 `pregnancy` 表按 `due_date` 的行数（`r403-srvq.js` / `r320q.js <db> "SELECT id,baby_nickname,due_date,is_active FROM pregnancy" --all`），不要凭界面判断。
- **待办（未做）**: 下一轮用上面的 SQL 核一遍；若确为两行，需用户拍板是归并还是让客户端按 `id` 去重显示（客户端自行合并会违反「NAS 是真源」的口径）。

## L-776 本轮范围决策：25 分钟的孪生轮装不下「后台 30 分钟」观测，要把它排在开工第一件事

- **Seen**: 2×（R322 曾专门跑过、R455 又推到下轮）
- **状态**: OPEN
- **症状**: 「后台 30 分钟存活 + 回前台补推」长期挂 Not run，因为它要求 App 退后台后**真的等 30 分钟**；孪生轮总预算 ≤25 分钟，若把它放在末尾就必然超时，于是每轮都被顺延。
- **根因**: 30 分钟是**墙钟等待**，孪生轮总预算 ≤25 分钟；只要把它排在轮次末尾（前面先编译、截图、写文档），就一定被预算挤掉，于是每轮都顺延，形成「永远 Not run」。
- **证据**: R322 曾专门跑过（README 第 322 轮小节记为 Pass），此后 R431–R454 共 24 轮全部顺延；R455 亦在 README「J Not run」段明确记录本次未跑。

- **做法**: 想跑它就把顺序反过来 —— 开工第一个动作是「造一条未同步改动 → `input keyevent KEYCODE_HOME` 退后台」并记下时刻，然后去干别的活（编译/文档/其它矩阵），干完再 `am start` 回前台收「待上传 0」与「上次成功同步」时刻。这样 30 分钟是**并行**消耗，不占串行预算。
- **判据**: 回前台后设置页三格必须回 `0/0/0` 且「上次成功同步」时间晚于退后台时刻；只有三格回 0 而时间没动，说明是别处触发的推送，不算回前台补推成立。
## L-777 输入法条把底部 8 tab 顶起约 90 px，`input tap … 2848` 会打到键盘条上，页面静默不切换

- **Seen**: 1×（R456）
- **状态**: OPEN
- **症状**: 在清单页输入物品名后，底部弹出 `ADB Keyboard {ON}` 条，此后 `input tap 420 2848`（日记）、`input tap 1092 2848`（清单）都不生效；`uiautomator dump` 里 8 个 tab 仍报 `[y 2822–2874]`，读起来像「坐标没错」，于是很容易误判成「页面切换有 bug」。
- **根因**: tab 栏随输入法上移（本轮实测约 90 px），而 `input tap` 是绝对屏幕坐标 —— 2848 落在键盘条上。`dump` 的 `bounds` 给的是上一层布局节点的坐标，与当前被 IME 挤压后的可视位置不一致，所以 dump 不能当坐标真源，截屏才能。
- **判据**: 「tap 后 `uiautomator dump` 内容一字未变」+「截屏底部出现键盘条、tab 图标明显上移」两条同时成立 ⇒ 是输入法挡了，不是导航坏了。
- **做法**: 点 tab 前先 `input keyevent 4` 收起输入法（必要时再 `keyevent 4` 一次），再按 2848 点；或改用 `input tap <x> 2750` 这一档。凡是要在列表页输入文字的用例（新建物品、搜索、备注），收尾都要先收键盘再切页。
- **证据**: R456 —— `r456-01-screen.png`（189,698 B）截屏可见 `ADB Keyboard {ON}` 条与上移的 tab 栏；`r456f_raw.txt` 与 `r456e_raw.txt` 是同屏清单内容（tap 日记后未变）；`r456g_raw.txt` / `r456h_raw.txt` 亦未变。

## L-778 `r415-srvput.js set <id> is_checked "0"` 回 200 但值仍是 1，别把「PUT 成功」当复原成功

- **Seen**: 1×（R456，连试 `"0"` 与 `"false"` 两次）
- **状态**: OPEN
- **症状**: 要把 `acff6793…`（产检病历）的 `is_checked` 从 1 改回 0，`node r415-srvput.js set acff6793-… is_checked "0"` 回 `PUT 200 {"code":0,…,"is_checked":1,"updated_at":"2026-12-28 05:26:34"}`；再试 `"false"` 回 `PUT 200`，`is_checked` 仍是 1，而 `updated_at` 每次都被顶新。看起来像「改成功了」，实际只是把版本号顶新了。
- **根因**: 探针脚本（以及服务端 PUT 的字段处理）把 `0`/`false` 当「没传」走了默认值 1；`updated_at` 无条件顶新，所以「时间变了」不能当「值变了」的证据（与 L-620 那族口径一致）。
- **判据**: 任何 `srvput` 之后必须用 `r320q.js` **回读该列**；`PUT 200` 只证明请求到了，不证明字段落了。
- **做法**: 数字/布尔字段想落 0，回 UI 点一次最稳；确实要走服务端，先用 `show` 看脚本当前怎么写值（别照抄 `set … "0"`）。复原完再 `r320q` 回读一次并把值抄进台账。
- **证据**: R456 —— 05:26:34 与 05:26:41 两次 `PUT 200`，回读 `is_checked` 均为 1；`updated_at` 从 05:23:28 顶到 05:26:41。
## L-779 `input keyevent 4` 当「收键盘」用，键盘没开时会直接把表单关掉

- **Seen**: 1×（R457）
- **状态**: OPEN
- **症状**: 键盘没开时按 `input keyevent 4`（当「收键盘」用）会把整个表单页关掉，已填内容一句不留；键盘开着与没开着用同一条命令，事后从 dump 看不出是哪一种。
- **根因**: Compose 的表单页（日记写/编辑、清单加物品等）没有「返回前先落草稿」这一层兜底 —— Activity 的 back 直接 `finish`，不落 session 草稿 meta。键盘开着时第一次 back 只收键盘，键盘没开时第一次 back 就是退出，两种状态用同一条命令看起来一样。

- **判据**: `input keyevent 4` 之后 `dumpsys window | Select-String mCurrentFocus` 变成 `NexusLauncherActivity`/桌面，或 `uiautomator dump` 里再也找不到「保存日记」按钮 ⇒ 表单已被弹掉，本轮编辑内容丢失。要按 back 之前，先 dump 确认底部有 `ADB Keyboard {ON}` 条或底部 tab 被顶起约 90px（L-777）。

- **证据**: R457 新建日记，标题页 tap 后 `input text 'R457delcheck'`、再 `keyevent 4`，随后 tap 正文区（该 tap 没聚焦，键盘没弹），又一记 `keyevent 4` ⇒ 直接回到桌面（dump 只剩 `Play 商店 / Gmail / 相册…`），标题与正文全丢；同一轮改成「先 dump 确认 `R457new` 已进标题框、且 dump 里没有键盘条」再点「保存日记」，一次就存进 NAS（`dy-542ef828…`）。

## L-780 `r415-srvput.js` 只对清单表生效，对别的表回「条目不存在」

- **Seen**: 1×（R457）
- **状态**: OPEN
- **症状**: `r415-srvput.js set <id> <field> <value>` 对 `diary_entry` 这类非清单表回 `PUT 200 {"code":1001,…,"message":"条目不存在"}`，看起来「成功」，实际一个字段都没改。
- **根因**: 这个探针用的是清单条目的 PUT 路由（`/api/v1/checklists/items/:id` 一类），`set <id> <field> <value>` 里的 `<id>` 只在 `checklist_item` 里查；传 `diary_entry` 的行 id 时，路由先按 id 去清单表找，找不到就回 `code 1001 条目不存在`。

- **判据**: `PUT 200` 但 body 是 `{"code":1001,"data":null,"message":"条目不存在"}` ⇒ 这次「成功」什么都没改；回读目标行（`r320q.js <db> "SELECT …"`）字段与 `updated_at` 都没变。别把 200 当改成功。

- **证据**: R457 想把 `dy-r252-conflict-a` 的正文改回原值，跑 `node r415-srvput.js set dy-r252-conflict-a content "<p>为冲突页取证建的行</p>"` → `PUT 200 {"code":1001,"data":null,"message":"条目不存在"}`；回读仍是 `<p>为冲突页取证建的行R457edit</p>`、`updated_at 05:41:58` 未变。对照：同一脚本对 `checklist_item` 的 `acff6793…`（R440/R456）都能改（虽然改 0 会落 1，见 L-778）。

## L-781 连续做「新建 → 删除」后，`last_push_receipt_v1.at` 停在新建那趟（待核）

- **Seen**: 1×（R457；R458 复现归因）
- **状态**: OPEN（R458 归因：取库时点 artifact，非代码缺陷；待「单发删除 + 立刻取库」定论）
- **症状**: 连续做「新建 → 删除」后，客户端 `last_push_receipt_v1.at` 停在新建那趟的时刻，像是删除没记回执。
- **根因**: （未定）`recordPushReceipt(data, sendable.size, noReceipt)` 在 `SyncEngine.kt` 1204 是每批 push 无条件调用的，删除 op 也在同一批里发，按理每批都会把 `at` 顶新。实测 `at` 没前进，怀疑是取库时点（`am force-stop` 之前那一趟 push 还没回包）或删除被算进 `duplicates` 而该批没有新 `at`，但都未核实。

- **判据**: 客户端库里 `outbox=0`、`conflict=0`、目标行已不存在（本地 `sync_row` 与服务端都查不到），但 `meta.last_push_receipt_v1.at` 停在更早的时刻 ⇒ 回执留痕与实际交付不一致，只能说明是「留痕口径」问题，不能据此怀疑数据没同步。

- **证据**: R457 `r457-d1.db`（268 行 / dirty 0 / ob 0 / cf 0，`diary_entry` 29 = 服务端 29）里 `last_push_receipt_v1 = {"applied":1,…,"at":1798436632118}`，换算 **13:43:52**（新建 `R457new` 那趟）；之后的两次删除（探针B、R457new）在服务端都已落地（30→29、行数 0），`at` 却没动。下轮「单发一次删除 + 立刻取库」定论。

## L-782 按预览缩略图目测坐标点列表行，会错一行

- **Seen**: 1×（R458）
- **状态**: OPEN
- **症状**: 按预览缩略图目测 y 点列表行，会点到相邻的上一行；点完只有看服务端 `updated_at` 才发现改错了行。
- **根因**: 截图预览被缩到 863px 宽，真机是 1344px（1.569 倍）。列表行高约 47px（真机），换算到预览只剩 30px；连着两行「身份证（NAS 改）」「产检病历」在预览里相距 30px，肉眼取「产检病历」的中心 y 再乘 1.569，误差正好落进上一行 —— 点下去改的是隔壁那条。

- **判据**: 点完先看**服务端**哪一行的 `updated_at` 变了，而不是假定「我以为那行」。目标行 `sync_row.local_seq` 没动、隔壁行的 `updated_at` 顶新 = 点错行。代价是一次「推送了但服务端没变」的假缺陷结论（差点写成 P0）。

- **证据**: R458 飞行档第一发想勾「产检病历」，服务端 `1d4133c7…`（身份证（NAS 改））`updated_at 2026-12-28 06:25:50`、`is_checked 1→0`；`acff6793…`（产检病历）停在 `05:38:20`。改成 `uiautomator dump` 取 bounds 后再点，两行都按预期翻转（06:28:23 / 06:28:33）。

## L-783 `pending 1` 只说条数，不说哪一条

- **Seen**: 1×（R458）
- **状态**: OPEN
- **症状**: 三格与首页条只说「还有 N 条只在这台手机上」，不说哪几条；把「我以为那行」当证据会得出「推了但服务端没变」的错误结论。
- **根因**: `SyncStatus.pending` 是 outbox 的 `count(*)`，界面（首页条 / 各页 PendingBar / 设置页三格）都只读这个数；没有「待传明细」入口。于是「我以为刚勾的那行在排队」只是猜测，无法用它当证据。

- **判据**: 只要结论依赖「这条 op 就是我以为那笔」，就必须先按服务端 `updated_at` / `outbox` 行反查，否则会把「点错行」误判成「推送丢失」。要做成产品能力，需在同步卡旁给「看明细（table + 行标题 + 排队时间）」。

- **证据**: R458 首页条显示「还有 1 条只在这台手机上」，实际那 1 条是隔壁行（见 L-782）；本轮只能靠服务端 `updated_at` 反查才定案。

## L-784 `last_push_receipt_v1.at` 是取库那一刻的快照，不是「最后一次推送」

- **Seen**: 1×（R458）
- **状态**: OPEN
- **症状**: 取库那一刻的 `last_push_receipt_v1.at` 被当成「最后一次推送的绝对时刻」，与操作时间对不上时先怀疑代码而不是怀疑取库时点。
- **根因**: `at` 由 `recordPushReceipt()` 在每批 push 后写入库里的 meta；之后取库用 `run-as cat` 拿到的就是**取库时点**的库。若操作发生在取库之后，库里当然看不到新回执 —— 看起来像「删除/这批推送没记回执」。

- **判据**: 拿 `at` 对时间线前，先核对库文件 mtime（`Get-Item`），`at` 早于操作 = 取库太早，不算缺陷。R457 记的「删除后回执不前进」就是这条（`r457-d1.db` 13:44:11 取的，删除在 13:44–13:45）。

- **证据**: R457 `last_push_receipt_v1.at=1798436632118`（13:43:52）而删除在后；R458 同一套代码，离线勾选 → 联网补推后回执 `{"applied":1,"rows":1,"sent":1,"noReceipt":0,"at":1798439150495}`（14:25:50）与服务端 `updated_at 06:25:50` 同刻 —— 回执本身正常前进。
## L-785 清单页每张卡片各带一套「筛选 + 搜索框」，按词筛行会筛错卡

- **Seen**: 1×（R459）
- **状态**: OPEN
- **症状**: 清单页按关键词筛行，筛出来是空、目标行还在；同一屏里其实有两套搜索框（三张清单卡各带一套）。
- **根因**: `ui\ChecklistScreen.kt` 的筛选 4 按钮（1052–1086）与 `CompactInput` 搜索框（1090–1110）都写在**每个 section 内部**、位于该卡条目列表**之后**。页面有三张卡（产房 / 住院 / 月子）就有三套搜索框；滚到两卡交界处时同屏能看见两套，点哪一套完全靠坐标。

- **判据**: 输词后看**哪张卡的条目区变了** —— 目标是「一行都没被筛出来、另一张卡回『没有符合条件的条目』」，就说明词进了别的卡的框。判据锚点不是「屏幕上有没有搜索框」，而是「目标卡的行数有没有减少」。代价：R456 / R458 两次写成「定位不到行」，被误判成渲染缺陷或坐标不准，白花两轮。

- **证据**: R459 把 `R456verify` 输进月子清单卡的框（y≈2510）后，月子卡回「没有符合条件的条目」，产房清单卡里那行仍在 `[180,2220][1055,2283]`。改从产房清单卡滚动后的框/或直接 dump 行内删除图标 `[1151,2180][1295,2324]` 点下去，一次删成功（服务端 `checklist_item 178→177`）。

## L-786 `keyevent 4` 在清单页会把 App 直接退回桌面

- **Seen**: 1×（R459）
- **状态**: OPEN
- **症状**: 在清单页（或任何 Compose 输入框有焦点时）发 `input keyevent 4` 想收键盘，结果 App 直接退回桌面，现场全丢。
- **根因**: 焦点在 Compose `BasicTextField` 时，BACK 键「先被 IME 消费」这个假设不成立 —— 这一发既没收掉键盘，又把 Activity 退到后台（dump 出来是 launcher）。`keyevent 111`（ESC）与点空白区也都收不掉键盘，`dumpsys input_method` 的 `mInputShown` 会一直为 `true`。

- **判据**: 发 BACK 之后必须两步核实：`dumpsys window | Select-String mCurrentFocus` 要仍是 `MainActivity`、`dumpsys input_method` 的 `mInputShown` 要变 `false`。只用「截图里键盘没了」当判据会把「App 退到桌面」误读成「键盘收掉了」。代价是一次整轮现场丢失（重开 App 后页面状态全变）。

- **证据**: R459 tap 清单 tab 后 `keyevent 4`，随后 dump 出来是 launcher 界面（`r459-04-screen.png` 那屏前后）。此后改为「不点输入框 / 直接 dump 取 bounds 点行内图标」绕开键盘，不再依赖 BACK。

## L-787 键盘展开时底部 tab 点击完全失效，收键盘后才恢复

- **Seen**: 1×（R459）
- **状态**: OPEN
- **症状**: 键盘展开时点底部 tab 完全没反应：同一坐标连点两次、dump 一字不变，页面不切换；键盘收起后同一坐标一次即生效。
- **根因**: IME inset 把底栏顶起（L-777 记的是「tab 被顶起」），本轮实测更彻底：键盘展开状态下连点两次 tab（y=2800 与 y=2848 两个落点），两次 dump 字节数完全一致、页面根本不切换；同一坐标在键盘收起后一次即生效。也就是说「键盘在=tab 不可点」不是落点问题，而是这一层点击被 IME/inset 吃掉了。

- **判据**: 判「tab 点不动」之前先看 `mInputShown` 与 tab 当时的实际 bounds；键盘展开时 tab 的 y 已经变了，按旧坐标点等于点空白。代价是容易误判成 Compose 点击丢失。

- **证据**: R459 两次 `tap 1092 2800` / `1092 2848` 后 dump 字节数一致（页面仍是清单页）；`keyevent 4` 收掉键盘（App 随之退回桌面，见 L-786）后重新进入再点，一次切换成功。

## L-788 PowerShell 双引号串会吞掉 SQL 里的 `$.`，`r320q.js --all` 又只回第一组

- **Seen**: 1×（R459）
- **状态**: OPEN
- **症状**: 拿 `r320q.js` 查 `json_extract(payload,'$.checklist_id')` 报 `Error: bad JSON path`；`--all` 又多结果集只回第一组，容易误判成「库里没这个字段」。
- **根因**: `json_extract(payload,'$.checklist_id')` 写在 PowerShell 双引号串里时，`$.` 被当成变量展开，传给 sqlite 的 SQL 里那个 path 变成空串，回 `Error: bad JSON path`。另外 `r320q.js` 的 `--all` 只打印第一个结果集，多段查询会静默丢段。

- **判据**: SQL 里只要出现 `$.` 就一律走文件：`r459-q.js <db> <sqlfile>`（SQL 写在 `.sql` 文件里、多结果集循环打印）。否则会把「SQL 被改写」误当成「库里没有这个字段」。

- **证据**: R459 用 `r320q.js` 查 `json_extract(payload,'$.checklist_id')` 直接报 `bad JSON path`；换成 `r459-q.js` + `r459-q1..q4.sql` 后同一查询正常，q1 得出 6 个 `checklist_id` 的行数分布（40/40/34/34/16/14）、q4 得出 `total 177`。

## L-789 「缺容器的条目补一张卡」这类兜底，必须先拿真库量一遍重名率再定形态

- **Seen**: 1×（R460）
- **状态**: FIXED
- **症状**: 按 R459 的设想给缺容器的 3 组 88 行补「另有清单 · N 条」卡，改完编译装机、冷启动进清单页，滚到底**一张卡都没有**，页头仍是「全部 8/89 · 9%」—— 看上去像「改动没生效」。
- **根因**: 那 3 组（`4e9392bb` 40 / `d4de6ce9` 34 / `9942be3c` 14）的**每一个物品名**都在已声明的三张卡里出现过（`r460-q3.sql` 量到 9942be3c 组 14 条的 `inDeclared` 最小 1、最大 3），按名去重后 `own` 全是空集 ⇒ 按「own 为空不出卡」的规则，一张卡都不该出。缺陷的实质不是「条目不渲染」，而是「服务端重复建了同名清单，客户端只显示一份且不说明」。
- **判据**: 写完兜底先跑一条 `declaredNames` × 每组 `own` 的 SQL：`own == 0` 的组占比高（>50%）就说明「补卡」形态不成立，应改成页头计数一句话（`另有 N 组清单里的 M 条与上面重名，已折叠`），保证「页头合计 = 屏上可勾条目」且差额可对账（本例 89 + 88 = 177）。
- **证据**: R460 改前 dump 只有「全部 8/89」（`r461e/f_raw.txt`）；改成页头提示行后 dump 得 `[30,874][1314,969] 另有 3 组清单里的 88 条与上面重名，已折叠（NAS 上重复建了同名清单，勾选以本页为准）`（`r461g_raw.txt`），release 包冒烟同句在位（`r461i_raw.txt`）。

## L-790 配对页在服务端慢响应时没有任何「正在等」的文案，用户看到的是「点了没反应」

- **Seen**: 1×（R460）
- **状态**: OPEN
- **症状**: 输 6 位码点「配对并连接」后界面停在 PairScreen 静止不动；force-stop 重启仍回 PairScreen（prefs 未写）。dump 两次用「失败|错误|超时|连不上|拒绝|无效|过期」过滤都是 `no-error-text`。
- **根因**: 服务端 `POST /api/v1/devices/pair` 真的跑了 **44.6 秒**才回（日志 `ms=44665`，`新设备已配对` 在 20:16:51 打印、`res.json` 到 20:17:36），客户端 `PairScreen` 只有 `busy` 态、没有「正在连 NAS，最长约 45 秒」的等待文案，也没有把慢响应当成可解释状态。
- **判据**: 配对按钮点下去超过 5 秒界面仍无变化，就该看到一行等待说明（而不是「点了没反应」）；服务端要在 `createDevice` 前后与 `lan-info.urls()` 前后各打一条计时日志，把 44 秒落到具体函数。
- **证据**: R460 第一次配对客户端侧无成功迹象（服务端 `ms=44665`）；第二次同样动作 42 秒后 dump 已是首页「全部已同步 / 20:20」⇒ 配对本可成功，缺的只是过程中的反馈。

## L-791 宿主盘满时先报的是工具 `no space on device`，不是 Gradle/ADB 报错

- **Seen**: 1×（R460）
- **状态**: OPEN
- **症状**: `adb exec-out screencap` 落盘时 PowerShell 工具直接抛 `no space on device`，编译与 adb 命令本身都没有明显提示。
- **根因**: 宿主 C 盘被写满（实测 **0.00 GB** 可用，占 538.95 GB：`.android` 62.16 GB、`AppData\Local\Temp` 50.93 GB / 79 万文件、`.gradle` 10.89 GB），截图临时文件写不进去。
- **判据**: 任何「文件写失败 / 工具莫名报错」先跑 `Get-PSDrive C` 看 `Free`；低于 10 GB 就清 `Temp` 里早于前三天、名字不含 `trae|node|emu|adb|Doubao|gradle|android|jvm|java` 的条目（本轮清 376 项，0.00 GB → 6.11 GB）。
- **证据**: R460 截图阶段报错 → `Get-PSDrive C` 显示 `Free 0.00 GB` → 清 Temp 后工具恢复，编译与截图继续跑通（`r461-build.log`、`r461-rel.log`）。

## L-792 配对走同步的默认 15 秒读超时，而服务端首次配对要 44 秒，首装必挂
- **Seen**: 1×
- **状态**: FIXED
- **症状**: 全新安装后第一次点「配对并连接」，按钮只转圈不结束，十几秒后界面弹出一行英文 `Read timed out`，prefs 里没有 `device_token`，仍停在配对页；用户完全没有「再等一会儿」的提示，容易以为配对码填错。
- **根因**: `net/ApiClient.kt` 的 `call()` 默认 `readTimeoutMs = 15_000`（同步链路够用），而 `pair()` 直接走默认值；实测服务端 `POST /api/v1/devices/pair` 要 44.6 秒（`ms=44665`），必然先超时。超时抛出的 `SocketTimeoutException` message 是英文，`PairScreen` 的 `e.message ?: "配对失败"` 原样塞给用户，所以按中文关键词扫 dump 会完全漏掉这个现场。
- **判据**: 任何「首次/偶发慢」链路的请求，读超时必须 ≥ 该链路实测最坏耗时的 2 倍；异常文案不能直出英文 message，必须过一层中文化；耗时超过 2 秒的操作必须有等待文案。
- **证据**: 修复前进 `PairScreen` 必现（L-790 的「无等待文案」只是表象）；修复后 r462 正式包 `pm clear` 模拟首装 → 码 `244486` → 4 秒时按钮下出现「正在连 NAS，首次配对最长约 1 分钟，请别退出…」（`r462-01-pair-busy.png`）→ 55 秒内首页「全部已同步 / 23:04」（`r462-02-home-paired.png`），清单回拉 89 + 折叠 88 = 177 行（`r462-03-checklist.png`）。