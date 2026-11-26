# 代码规范（L3 硬化层）

> 这里只放**已经转正**的规则：在 `LESSONS.md` 里被重复捕获 ≥3 次，或一次就造成真实数据损失。
> 每条必须挂一个**可执行护栏**；挂不上的标 `[人审]` 并写清人要看哪一眼 ——
> 没有牙的规则不许进这里，否则这份文档会退化成没人读的许愿池。
>
> 新增规则的口径：先写进 `LESSONS.md` 观察，到 3× 再往这里搬（`node tools/verify/lessons.js` 会提醒）。

## CS-01 一个从不失败的检查 = 安慰剂

**规则**：任何新断言 / 新核查脚本，**上线前必须让它真的红一次**，并留下复现方式。
解析用的正则一律容错：字段名 `[A-Za-z0-9_]+`、键名 `\w*[Cc]olor\w*`，别写 `[a-z_]`。
**判据**：说不出"我怎么让它红"的检查，不算检查。打印 🔴 必须同时计入失败计数器，否则结论行在撒谎。
**护栏**：所有套件自带反例自检（`verify_pkg_versions.js`、`verify_frontend_types.js`、`probe_write_durability.js` 等）
**来源**：L-002

## CS-02 「绿」必须有据：输入有效、退出码、红在哪、有没有真跑

**规则**：① **先断言"我拿到了要审的东西"** —— 输入为空/不可解析/**被分页截断**时判「不可判定」，
不许判通过；② 总控脚本的结论**必须落在退出码上**，不能只打印；③ 反例必须红在预期的那条断言上，
不是红在 `MODULE_NOT_FOUND` 之类的环境错误；④ 一条都没跑（筛错名字/文件缺失）必须**判红**，不许静默跳过。
**判据**：`echo $?` 是 0 才能说"通过"；`grep` 日志里红的行号是不是你期望那条；
空 diff / 空结果集 / 解析出 0 条 / `first:N` 取到的条数少于总数时，结论是不是"通过"（是 ⇒ 这里就有洞）。
**护栏**：`run_all_suites.js --ci`（`--suite` 拼错 ⇒ exit 2；红灯 ⇒ exit 1）、
`pr-review.js` 的 `empty-diff` 阻断、`auto-merge.js` 的 `files-truncated` 阻断（`selftest` C/E 两段）
**来源**：L-001、L-003、L-022、L-023

## CS-03 改「列表型 / 枚举型」功能前，先找第二个平行实现；修「坏模式」时扫全仓

**规则**：任何清单（记录类型、统计指标、推送渠道、产检条目、食谱分类）都必须有**唯一真源**；
发现两份就合并，合并前不许只改一边。
修某个「已知坏模式」（如 UTC 当本地日期、`formatted-value` 给空串）时，
必须扫一遍全仓还有没有同模式 —— **PR 只改了自己碰到的那个文件，不算修完**。
**判据**：`grep` 不到第二个清单、扫不到第二处坏模式，才算改完。已知历史雷区：统计面
（`RecordView` vs `StatsView.vue`）、食谱（页内 vs `recipes.json`）、产检数据。
**护栏**：`verify_record_entrypoints.js`；同类残留扫描 `pr-review.js` 的 `SIBLING_SCANS`（`selftest` E9/E10）
**来源**：L-004、L-021

## CS-04 动数据库**文件**先落盘，换文件后必重载

**规则**：内存 SQLite（每 30 秒整库落盘）下 —— 读文件前 `db.saveDb()`；换文件后 `db.reloadFromFile()`；
期间 `lockDb()/unlockDb()`。
**判据**：代码里出现 `config.DATABASE_PATH`、`fs.copyFile`、`restore` 字样，就必须能看到这两句。
**护栏**：`verify_db_persist.js`、`t9_verify_db_fixes.js`、`t15_crash_flush.js`
**来源**：L-005

## CS-05 加字段 / 加表必须同时登记备份与恢复白名单

**规则**：新列进 `export.js` 的 `TABLE_COLUMNS`；新表进 `ALL_TABLES`。只做导出不算完 ——
恢复侧是"先删再按白名单插"，漏了就是**永久变 null**。
**判据**：跑一遍「建数据 → 备份 → 恢复 → 逐字段比对」，不是看导出文件有没有那一列。
**护栏**：`verify_backup_schema_coverage.js`（不变量：白名单 ⊇ 建表字段）、`e2e_backup_all_fields.js`
**来源**：L-006

## CS-06 加锁写在所有校验之后，不是"记得补一句 unlock"

**规则**：`db.lockDb()` 必须在所有校验 / 提前 return **之后**。`saveDb()` 是唯一落盘点，
锁一旦卡住，写入只进内存、接口照样返回成功。
**判据**：`lockDb` 出现在函数前 10 行内 ⇒ 几乎一定错；出问题别只补 unlock。
**护栏**：`probe_async_save_race.js`、`verify_write_persist.js`
**来源**：L-007

## CS-07 naive-ui 组件用具名 prop，禁写裸 `v-model`

**规则**：`n-radio-group` / `n-input` / `n-select` / `n-date-picker` → `v-model:value`；
`n-modal` / `n-drawer` → `v-model:show`；`n-checkbox` → `v-model:checked`。
**判据**：`v-model="x"` 出现在 `n-*` 组件上就是 bug；**原生元素**（`input`/`select`/`textarea`）例外，别一起改。
**护栏**：`verify_naive_vmodel.js`（契约 + 全项目扫描 + 编译产物 + SSR 真实渲染，四层）
**来源**：L-008

## CS-08 `formatted-value` 无值给 `null`，禁给 `''`

**规则**：`n-time-picker` / `n-date-picker` 的 `formatted-value`、以及同类绑定的初值与回填，
无值一律 `null`，禁止 `|| ''`。
**判据**：症状只在「字段为空 + 打开含该控件的弹窗」时白屏，就该先看这里。
**护栏**：`[人审]` —— 崩在运行时错误边界，静态扫不干净；新表单优先用原生 `<input type="date|time">`
**来源**：L-009

## CS-09 composable 必须解构

**规则**：`const { a, b } = useXxx()`，不许 `const c = useXxx()` 之后在模板里写 `c.flag`。
**判据**：`v-if` / `v-show` 行为与预期相反（取到 Ref 对象恒真）时先查这条。
**护栏**：`[人审]` —— 类型系统查不出（Ref 也是合法类型）
**来源**：L-010

## CS-10 抽取共享组件后，断言要跟着搬，并补一条"确实被接上"

**规则**：① 新文件并入被检查源码集合；② 补「父组件真的引用了它 + 每个类型都有模板分支」的断言；
③ 共享组件里禁写 `v-else` 兜底（会静默空白），一律 `v-else-if="type === 'X'"`。
**判据**：功能在但静态断言集体红 ⇒ 多半是这个原因；反过来，只搬断言不补接线断言会变成假绿。
**护栏**：`verify_record_entrypoints.js`（含"组件确实被接上"与"每类型有分支"两条）
**来源**：L-011

## CS-11 调试产物不许写进被测目录

**规则**：临时 html / 截图 / 中间产物一律写 `tools/verify/.tmp/`（gitignore）。`app/ui/` 里除
`index.html` 外出现任何 html 都算错。
**判据**：检查脚本报"全绿"但你明明看见脏东西 ⇒ 先怀疑它把调试产物当成了正常输入。
**护栏**：`verify_ui_orphans.js`（只从 `index.html` 出发 + 多余 html 判红）
**来源**：L-012

## CS-12 类型错误保持 0 处；工具链缺失判失败

**规则**：`vue-tsc --noEmit` 必须是 0 错误。缺 `frontend/node_modules`、起不来、超时 ⇒ **判失败**，
不许报"通过"（工具链不可用 ≠ 类型没问题）。
**判据**：出现"常驻 N 个红"时，先找根因再估工作量；改前端任何 `.ts`/`.vue` 后必跑。
**护栏**：`verify_frontend_types.js`
**来源**：L-013

## CS-13 文档不写死会变的数字

**规则**：套数、项数、序号、"第 N 套"这类数字，要么不写，要么写成由脚本断言的**单一来源**。
**判据**：改完套件后 `run_all_suites.js` 末尾的绊线有没有红。
**护栏**：`run_all_suites.js` 文档一致性绊线（套数不符计入退出码）
**来源**：L-014

## CS-14 「配置项存在」≠「功能接通」

**规则**：主题、开关、模式类功能，必须有一条**静态断言钉住接线**（store → DOM 属性 / 组件 prop），
并配一条"退化后会红"的反例。
**判据**：构建通过、测试全绿，但用户看不到效果 —— 就是这类。
**护栏**：`verify_dark_mode.js`(含反例) + `probe_theme_tokens.js`(幽灵令牌 / 硬写亮色)
**来源**：L-015

---

## CS-15 后端存的是什么时区，必须先确认；日期字段不参与时区换算

**规则**：SQLite 的 `datetime('now')` / `CURRENT_TIMESTAMP` 是**无时区标记的 UTC**。
① 展示 `*_at` 列一律走唯一入口 `utils/format.ts` 的 `parseServerTime()`，
禁裸 `dayjs(..._at)` / `new Date(..._at)`；
② 纯日期字段（`entry_date` / `record_date` / `photo_date`）只表达"哪一天"：读时不补 `Z`，
写时也别把 `toISOString()` 的结果塞进去；
③ 同一张表两列口径可能不同（`push_log.pushed_at` 本地 / `created_at` UTC），
**必须按字段分别解析**，禁止 `pushed_at || created_at` 合并后统一处理；
④ 一列只允许一种写法 —— 日期列混进 UTC 时间戳后，`ORDER BY` 的字符串比较与月份分组都会中招。
**判据**：前端搜 `dayjs(` 后面跟 `_at`；后端搜 `DEFAULT (datetime('now'))` 且该列会显示给用户；
先问一句"这列存的是 UTC 还是本地"，答不上来就是嫌疑。
**护栏**：`tools/verify/probe_timezone_display.js`（parseServerTime 三分支 + 三个视图**真实函数**运行时 +
静态断言 + 反例自检）；`rules.js#datetime` 在改动 `format.ts` / `logger.js` / 日记·相册·设置三视图时自动拉它
**来源**：L-024、L-019

---

## CS-16 打包前必须证明「产物是由当前源码构建的」

**规则**：`build.ps1` Step1 调 `check_artifact_freshness.js --require`，两条判据同时过才许打包：
① 产物里注入的版本号 == `manifest.version`；② 产物 mtime >= `frontend/src` 所有源码文件 mtime 的最大值。
脚本缺失 / node 缺失 / 判红 ⇒ **fail-closed 拦下**，不许静默跳过。
时间判据用**源码文件 mtime**，不用 `git log --format=%ct`：后者是「提交动作」的时间，
源码内容可能早在 build 之前就改好了（提交晚于构建会假红）。本地打包环境不会 checkout 刷新
源码 mtime；CI 里没有 `app/ui`，脚本直接跳过（`--require` 只由 build.ps1 传）。

**判据**：改完前端不 build 直接打包 ⇒ 必须红；build 之后 ⇒ 绿；产物带旧版本号 ⇒ 必须红；
产物里找不到版本字符串 ⇒ 红（判不了就别放行）。
**「包内 md5 == 本地 md5」不能当新鲜度证据** —— 两边都是旧的照样相等。

**护栏**：`tools/verify/check_artifact_freshness.js`、`build.ps1` Step1 的调用、
`selftest` K 段纯函数反例（旧版本 / 新旧混着 / 无版本 / 产物旧 / 无产物 / 提交时间干扰）

**来源**：L-025

---

## CS-17 workflow 权限：顶层全无、逐 job 授予、必须和行为对齐

**规则**：`.github/workflows/*.yml` 的顶层一律写 `permissions: {}`（deny-all），
每个 job 在 `jobs.<id>.permissions` 里声明**它自己**需要的那几条；不使用顶层默认值传播。

三条理由，缺一条都不够：
① 顶层是**所有 job 的默认值** —— 顶层留一条 `write`，以后任何人新加 job 都会白拿，
   而他只是在"加个测试"，不会去想"我这个 job 有写权限意味着什么"；
② 写到 job 上，漏了会**立刻 403 暴露**；留在顶层，漏了是悄悄多给一份权限；
③ 只有逐 job 写，才逼着回答"这个 job 到底在写什么"。

**权限必须和代码行为对齐**：job 里 spawn 的每个脚本，要的写权限都得在该 job 里出现。
界面/文档承诺过的能力（如 `/merge`），必须能追溯到它所在 job 的权限来源 ——
这条用**耦合断言**守，不靠人记（`selftest` 会去读 `handle-command.js` 判断它是否 spawn
`auto-merge.js`，然后要求 `command` job 有 `contents: write`）。

**读权限同样适用**：不调模型的 job 不给 `models: read`，不碰 PR 的 job 不给
`pull-requests: write`。多给一份不会报错，只会白开一个面 —— 而"不报错"正是它会被
一直留着的原因。（实例：`issue-triage.js` 是关键词匹配、没有 `fetch`，
所以 `triage` job 不需要 `models: read`；将来它真去调模型，断言会红着提醒你加回来。）

**判据**：顶层非 `{}` ⇒ 红；某 job 没声明 permissions ⇒ 红；scope 名拼错 ⇒ 红
（拼错 GitHub 不报错，等于没申请）；`verify` 出现任何 `write` ⇒ 红（CI 只该读代码）；
`pr-review` 的 `contents` 是 `write` ⇒ 红（`pull_request_target` 加上 contents 写 ≈ 能推代码）；
某 job 申请了它代码里用不到的 scope ⇒ 红。

**护栏**：`tools/ci/workflow-perms.js`（解析 + 审计，`--matrix` 看权限矩阵）、
`selftest` G 段（含 4 条反例：缺顶层 / 顶层非空 / job 未声明 / scope 拼错）、
`gate.js` 的 `ci-config` 规则（改 `.github/` 自动跑 selftest + 权限审计）

**来源**：L-028（`/merge` 恒 403 —— 权限没对齐，而这条命令从没人发过）

---

## CS-18 仓库里不许出现「只有某台机器上才成立」的路径

**规则**：代码、脚本、文档里一律不写本机绝对路径（`C:\Users\…`、`/Users/…`、`/home/…`）
与私有配置目录（`~/.xxx/`）。需要凭据就从**环境变量**读；需要文件位置就用**相对仓库根**的路径。

判断标准只有一句：**clone 的人照着做，能不能成功？** 不能的路径就不该在仓库里。
这种路径的代价不是安全（它不含密钥），而是可用性 —— 别人做不到，
而且他分不清是自己配错了还是文档写错了。它还会顺带泄漏用户名、目录结构、用什么工具。

**判据**：`GITHUB_TOKEN=$(cat ~/.某工具/token)` ⇒ 红；`path.join(os.homedir(), '.某工具/x')` ⇒ 红；
`open /Users/xxx/…` ⇒ 红；文档里给命令时写具体凭据文件路径 ⇒ 红。
URL 里形如 `/Users/` 的片段**不拦**（那是正常链接）。

**护栏**：`tools/verify/scan_secrets.js` 的 `PATH_RULES`（3 条，全部 block，
随 pre-commit / pre-push / CI static 三道一起跑）、`selftest` H 段 13 条断言
（含 4 条"必须放行"的反向用例）、`docs/review-protocol.md` §八。
历史审计（`--history`）**有意不查路径**：历史里的路径改不掉，报出来只会变成每周噪音。

**来源**：L-030

---

## CS-19 「别让它进仓库」的检查，要覆盖所有通道，不只文件内容

**规则**：每加一条「禁止 X 进仓库」的检查，先列一遍 X 还能从哪些通道进来：
**文件内容 / 文件名 / 提交信息 / 提交身份（`user.email`）/ 分支名 / tag 名 / PR 描述**。
检查只覆盖其中一条通道，等于没做 —— 而且比没做更糟：它会给出"已经防住了"的错觉。

本仓库的三个通道与三道触发：

| 通道 | 谁在管 |
|---|---|
| 文件内容、文件名 | `scan_secrets` 内容规则 + `BAD_FILES` |
| 提交信息 | `scan_secrets --message=`（`commit-msg` 钩子）+ `--push` 扫历史提交的 message |
| 提交身份 | `pre-commit` / `--push` 读 `user.email` 与每个待推提交的 author/committer |
| 推送事件（CI 兜底） | `verify.yml` 里 `--push-event` 读 `github.event.commits` —— 钩子能被 `--no-verify` 绕过，这层不能 |

**本地钩子必须配一个"绕不过去"的兜底**。`--no-verify` 只要存在一次，本地那一层就等于可选；
只有 CI 是强制的。所以每加一层本地检查，问一遍：**它被跳过时谁来兜？**

**判据**：新增一类"不许进仓库"的东西时，必须同时回答两个问题 ——
① 它还能从哪个通道进来？② 那个通道上挂了什么？
只答一个就是漏。

**另一条口径：区分「功能必需」与「纯叙述」**。文件里的盘符路径常常是功能必需
（定位浏览器、处理导出路径），提交信息里的盘符路径则没有任何功能作用。
**禁止要按通道分级**，不能一刀切 —— 一刀切的结果是逼人加豁免，最后连真问题一起豁免掉。

**护栏**：`tools/verify/scan_secrets.js` 的 `MSG_RULES` / `identityHits` /
`--message=` 入口、`install_hooks.js` 的三个钩子、`selftest` H 段
（含"三个钩子都要装"的断言 —— 少装一个就少一层）。

**来源**：L-031

---

## CS-20 护栏脚本自己也要被检查

**规则**：`tools/verify/` 与 `tools/ci/` 下的脚本，最容易翻车的不是被测代码，而是
**检查脚本自己写错** —— 构建不报错、类型查不出、本地还一片绿。五条写法红线：

| 红线 | 事故形态 |
|---|---|
| bash 真源只能是 `usr/bin/bash.exe` | 用启动器 `bin/bash.exe`，子进程能起来、断言成片假红 |
| 跨平台比较的路径一律归一成正斜杠 | 白名单 key 写反斜杠 ⇒ 本机全绿、Linux 全红 |
| 总控用 `process.exitCode` 收尾 | 汇总输出后立刻 `process.exit(1)` ⇒ 管道里失败明细被吞，日志停在半句话 |
| 同步子进程必须消费 `status` / `error` | 失败被静默忽略 ⇒ 日志只剩「(无汇总行)」，看着像断言无牙 |
| 写操作断言落在**结果**上 | 只验「请求发出去了」，服务端 403 也照样全绿 |

**判据**：新写检查脚本时先问三句 —— ① 它在 Windows 和 Linux 上读到的是同一个 key 吗？
② 失败时日志里能看到**哪条断言**红了吗？③ 把下游改成返回失败，断言会红吗？

**口径：存量不追、新增必拦**。`process.exit(2)` 用在参数错误 / 起后台服务的 e2e 硬退出是合理的，
全仓上百处；一刀切只会逼出一片豁免，最后连真问题一起豁免掉（CS-18 的教训）。
⇒ 「汇总后 exit」做成**增量规则**，挂 `pre-commit --staged`，只拦本次新增；
新增的例外要在该行写 `pj-harness-ok` 并说明原因。全量跑时跳过必须**显式打印并计数**，
静默跳过会给出「已经查过了」的错觉（L-022）。

🔴 **全量版与增量版必须共用同一个判据**。第一版增量图省事写成「拦所有新增
`process.exit(`」，拿真实历史一跑就被 `.catch(e => process.exit(4))` 打红 ——
那是合理的错误退出。两份判据各写一遍必然漂移（L-004），现在统一走
`exitAfterSummary()`，并配「catch 退出放行」的配对反例。

**本地钩子必须配 CI 兜底**（CS-19）：`--no-verify` 或没装钩子都会让 pre-commit 失效。
所以 `verify.yml` 的 static job 同时做两件事 ——
① 把这套护栏列进 `--suite=`（全量结构规则，Linux 上也跑一遍）；
② 单独一个 step 用 `--range=<base>..HEAD` 查本次新增行（为此 checkout 必须
`fetch-depth: 0`，否则拿不到 base，脚本会 fail-closed 常红）。
脚本对 `git diff` 失败判红、不判绿。
`workflow-perms.js` 另有一条**耦合断言**：护栏套件已注册进 runner 却没进 CI ⇒ 判红，
防「只在本地跑」这种最安静的退化。

**护栏**：`tools/verify/verify_harness_discipline.js`（8 条规则，每条单独配反例，
断言「红的正好是预期那条」；另有 diff 解析的端到端反例）。改 `tools/verify/` 时
`gate.js` 自动跑它；改 `.github/` 时 `workflow-perms.js` 查 CI 清单。
**Not run**：CI 那两个新 step 尚未在 Actions 上真跑过（本机无法触发，需 push）；
本地已验 YAML 解析、shell 语法、`--range=` 链路与反例，但平台侧仍待一次真实运行。

**来源**：L-016 / L-017 / L-026 / L-029 / L-033

---

## CS-21 判定的「边界」与「归属」要先定清，再写判断

**规则**：写任何 `if (值 判定 阈值)` 或「是否算有内容」之前，先定两件事：

1. **边界**：临床/业务阈值一律**压线即报**（`>=`），且必须配一条「低一档不报」的反例 ——
   否则改成「一律报警」也能蒙混过关。同一个数在几处出现就全部对齐，别只改眼前这处。
2. **归属**：新增一个开关前先回答「它属不属于这个判断」。「用药/补充到点提醒」是
   **单独推**的，不进每日看板内容开关；混进 `hasAnyContent` 会让它用
   `!== false` 把「字段不存在」读成「已开启」，于是三项全关也发空看板。

**判据**：改阈值先 grep「这个数在几处出现」；加开关先找「哪些判断会读到它」。
两条都要有**配对反向断言**（压线报 / 低一档不报；不算内容 / 真开了算内容）。

**护栏**：`tools/verify/probe_alert_threshold.js`（三场景，已入 runner）、
`tools/verify/verify_dose_push.js`（三条配对断言，含老配置无该字段的形态）。

**来源**：L-018 / L-020

---

## CS-22 危险 Git 操作前先看工作区 `[人审]`

**规则**：`git reset --hard` / `git clean -fd` 之前**必须**先看 `git status`；
只想撤掉一个提交、保留改动 ⇒ `git reset --mixed HEAD~1`（或 `--soft`），不用 `--hard`。
为验证钩子而造测试提交是多余的：`sh .git/hooks/commit-msg <临时消息文件>`
就能在不产生任何提交的前提下验钩子。

**判据**：`--hard` 的语义是「工作区与索引一起回到那个提交」，它不管上面有没有没保存的活。
**护栏**：`[人审]` —— 这类动作发生在命令行，仓库内脚本拦不住；提交前看一眼
`git status`，有未提交改动就别用 `--hard`。

**来源**：L-032

---

## 修改本文件的口径

- 加一条 ⇒ 必须同时给出**护栏**（脚本名或 `[人审]` + 人要看哪一眼）与**来源**（`L-NNN`）。
  给不出来，说明它还没到转正的时候，回 `LESSONS.md` 继续观察。
- 删一条 ⇒ 先确认护栏也一起下线；只删文档不删护栏，会让下一次改动"以为没人管"。
- 改判据 ⇒ 顺带确认对应套件还能红（CS-01 适用于这份文档本身）。
