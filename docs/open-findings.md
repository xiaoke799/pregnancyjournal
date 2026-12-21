# 未落实问题台账（open findings）

> 为什么有这个文件：`docs/` 里从 2026-12-07 起累积了 90 份审查/审计报告，但没有一份回答
> 「现在还差什么」。报告是**快照**，不是台账 —— 每轮都在给上一轮的坑加注脚，
> 2026-12-11 的深度复核里还写着「上一轮的 F2/F3 仍未修」。
> 本文件只回答一个问题：**截至此刻，哪些报过的问题还没有真正落地。**

## 三条口径（比表格本身重要）

1. **闭环 = 修了 + 有套件守着。** 「套件」一栏为空的不许标 `closed` ——
   今天修好、明天被重构顺手退回去的，和没修没什么区别。
2. **工作区改好 ≠ 落地。** 没提交的修复标 `fixed-uncommitted`：clone 仓库拿不到，
   任何人都复现不出这份改动。这条不是洁癖，是 292 项未提交已经教过一次的事。
3. **每轮审查结束，先往这里加行，再写报告。** 报告可以只写「本轮发现什么」，
   台账必须写「谁、什么时候、用什么证明它没了」。

状态取值：`open`（原样未动）/ `fixed-uncommitted`（工作区已修，未入库）/ `closed`（已入库且有套件）/
`deferred`（评估后不做，必须写理由与重新评估的触发条件）/ `not-run`（缺环境，写清补验条件）。

---

## 一、代码类（来源：`上线前代码审计-2026-12-11-深度复核.md`，15:21 写完）

> 登记口径：P1 三条（P1-1 长任务心跳与事件循环、P1-2 恢复空表/缺表、P1-3 闸门规则兜底）
> 已入库并各有套件守着，状态 `closed`。P1-1 的真机复现仍挂在第三节 N-5（缺 NAS 环境，代码侧护栏已补）。
> 2026-12-17 审查轮收口：原 `fixed-uncommitted` 的六条（P2-17 / P2-22 / P2-24 / P2-25 / P2-26 / P2-27）
> 已于 2026-12-13 入库（`136ad2d` / `eebcb38`），本轮逐条核验文件已跟踪、套件已注册后改 `closed`。

| id | 级 | 问题 | 位置 | 状态 | 守着它的套件 |
|---|---|---|---|---|---|
| P1-1 | P1 | 长任务心跳只发一次（守卫含 `beat` 与 `res.headersSent`），且长任务全程同步阻塞 ⇒ 网关 300s 仍会掐断备份/恢复，前端只看到网络错误 | `middleware/long-task-keepalive.js`、`export.js` 的 `/backup`·`/restore`·`/restore-latest`、`frontend/src/api/client.ts` | closed | `probe_long_task_timeouts`：心跳 250ms handler 内 ≥3 次 + 反例（守卫带 `beat` 只 1 次）+ 三处复制调用点全 await + 三码超时提示；`probe_write_serialization` 守 `/restore` 的事务边界 |
| P1-2 | P1 | 恢复把「空表」当「缺表」跳过 ⇒ 有外键的 13 张子表被级联清空、没外键的 7 张原样留着；「恢复成功」后既不是备份状态也不是恢复前状态，还造出悬空 `checkup_id` | `export.js` `/restore` 与 `/restore-latest` 的 `ALL_TABLES` 循环 | closed | `e2e_restore_empty_vs_missing`（15 条；把 `DELETE` 改回 `if (rows.length > 0)` 实测红 5 条） |
| P1-3 | P1 | `middleware/` 与 `services/` 下 19 个生产文件不被任何规则命中，gate 显示「未匹配到规则」，而 review-protocol §七 把这个信号当「可以不跑」；另发现 `boundary` 正则 `$` 锚错位，`services/(paging\|gestational-calculator)` 分支从未生效 | `tools/verify/rules.js` | closed | `verify_rule_coverage`（6 条；新增未挂钩的 .js 实测红 A1） |
| P2-1 | P2 | 备份读表失败被 `catch` 吞成 `[]`，备份可以少一张表还报成功 | `export.js` `readTable()` | closed | `verify_silent_failures`（S3a–S3c 三条，反例=旧无条件 `return []`） |
| P2-11 | P2 | 钩子日志写进 `${TRIM_PKGVAR}/info.log`：钩子在启动前跑，随后启动按 5MB 轮转/重写 `info.log` ⇒ 升级痕迹（快照、抢救项）事后再也 grep 不到（12-11 15:49 升级实测：`info.log` 与 `info.log.1` 均 0 行） | `cmd/upgrade_init`、`cmd/uninstall_init`、`cmd/config_callback` | closed | `verify_silent_failures`（S2：`LOG_FILE` 必须落 `logs/`，反例=写 `info.log`） |
| P2-2 | P2 | 恢复时文件复制失败只 `log.warn`，响应里只有成功数 | `export.js` `restoreBucketFiles()` 及两个恢复入口 | closed | `e2e_restore_partial_fail`（E5–E9：真让 `copyFileSync` 失败 ⇒ `files_failed=1` + 点名 `fail.jpg` + 文案；反向=去掉占位后必须为 0；抽掉 `onFail` 实测红 4 条） |
| P2-3 | P2 | 三个入口读 `data.json` 无体积上限（列表侧有 8MB，真正读的时候没有）⇒ 超大文件撑爆进程 | `export.js` `/import-dir`、`/restore`、`/restore-latest` | closed | `e2e_restore_partial_fail`（E10–E14：65MB 合法 JSON ⇒ 1001 +「超过上限」，且两入口都没动数据；S5/S6 钉三处调用都走 `readBackupJson`） |
| P2-4 | P2 | `/export/download-dir` `statSync` 跟随软链且无深度上限 ⇒ 共享目录放个软链就能枚举整卷、软链成环栈溢出 | `export.js:742-750` | closed | `probe_boundary_conditions`（加固段：lstat + 跳软链 + 深度 20/2 万文件上限 + `skipped` 回传；反向=旧 statSync 写法已消失） |
| P2-5 | P2 | 恢复把 `app_config` 整表回滚 ⇒ 恢复码哈希退回备份里那份（早于设码就变「没设码」） | `export.js:461`、`services/restore-code.js:26` | closed | `e2e_restore_partial_fail`（E15–E17：改码后恢复老备份，新码仍有效、备份里的旧码不复活；把 `reapplyAfterRestore` 改成空函数实测 E17 红） |
| P2-6 | P2 | 相册去重的删除/上传有 TOCTOU 窗口，并发下可产生「记录指向已删文件」 | `routes/photo.js:145-252`、`348-389` | closed | `probe_boundary_conditions`（加固段：先删记录后删文件 + 去重复用前 `existsSync` 守卫；含源码顺序断言） |
| P2-7 | P2 | `/permission-status` 最坏 32.5s > 前端 30s ⇒ 只读接口也弹「服务端可能仍在处理，请勿重复操作」 | `services/open-api.js:253-293`、`routes/export.js:2839-2905` | closed | `probe_boundary_conditions`（加固段：8s 总预算 + ACL 与语义路径并行 + 逐条补转上限 6 条；反向=旧不限条数循环已消失） |
| P2-8 | P2 | 推送响应体无上限，`setTimeout` 只是空闲超时 ⇒ 对端持续吐数据会吃满内存 | `services/push-engine.js:411-413,449` | closed | `probe_boundary_conditions`（加固段：响应体 256KB 上限 + 超限断开；反向=旧无上限累加已消失） |
| P2-9 | P2 | `cmd/main` 把字节当 KB：100KB 的 `info.log` 每次启动都被轮转，日志还写「> 5MB」 | `cmd/main:57-65` | closed | `verify_silent_failures`（S1a–S1e 五条，反例=旧「按量级猜单位」写法）；真机实测 100KB/1000KB/5120KB 不轮转、6000KB 轮转） |
| P2-10 | P2 | `queryOne`/`queryAll` 抛错时 `stmt.free()` 不在 `finally`，sql.js 堆缓慢泄漏 | `db.js:1384-1407` | closed | `verify_silent_failures`（S4：`stmt.free()` 必须在 `finally`，反例=旧 `queryAll`） |
| P3-1 | P3 | `_isUnderAnyRoot` 与 `/browse-dir` 只用 `path.resolve` 比前缀，不 realpath ⇒ 允许目录里一个软链就带到外面（读侧 `path-guard` 已 realpath，两侧口径不一致） | `export.js:421-424`、`2907-3075` | closed | `probe_boundary_conditions`（加固段：`_isUnderAnyRoot` 用 realpath 双口径；反向=旧只比字面路径已消失） |
| P3-2 | P3 | `/browse-dir` 对**所有**登录账号开放整卷目录名枚举（家庭共用是既定设计，但 NAS 账号 ≠ 家人） | `export.js:2983-2995` | deferred | 触发条件：应用上商店后收到「非家人账号」场景反馈，或账号体系变化时重新评估 |
| P3-3 | P3 | `LOG_LEVEL=DEBUG` 时请求体摘要把 `code`/`old_code`/`secret` 明文写进 `app.jsonl` | `server.js:97-108` | closed | `probe_boundary_conditions`（加固段：`SECRET_BODY_KEYS` + `[redacted]`） |
| P3-4 | P3 | F2：`DashboardView.vue` 本地重复 `moodLabel`（与 `utils/format.ts` 唯一真源并存）；F3：`AddRecordDialog.vue` 用正则黑名单净化 HTML（与 `DiaryView` 白名单口径不一致） | 见左 | closed | `probe_xss_sanitize`（两入口共用 `utils/diary-html` 白名单 + 黑名单正则已消失，11 条真实载荷真跑）+ `verify_user_feedback_038`（心情文案取自 `utils/format`，首页不再私藏数组） |
| P3-5 | P3 | 同一秒两次 `POST /backup` 复用同一目录，两次备份混成一个；三个破坏性入口各管各的闸门 | `config.js:31-35`、`export.js:1035` | closed | `probe_boundary_conditions`（加固段：三个入口都过 `_withDestructiveGate` + 同秒备份加序号目录） |
| P3-6 | P3 | 推送调度器「没有孕期档案」时 `return`（应为 `continue`）会跳过后续渠道与用药提醒；`setInterval` 无重入保护 | `services/push-engine.js:1200,1254` | closed | `probe_boundary_conditions`（加固段：`continue` + 重入闸 + finally 释放；反向=只剩 doseReminderTick 一处 return） |
| P3-7 | P3 | 产后第 N 天两套算法（首页 `utils/postpartum.ts` 本地算、月子页读后端 `countdown()`），手机与 NAS 时区不一致时差一天 | `frontend/src/utils/postpartum.ts`、`DashboardView.vue` | closed | `verify_postpartum`（前端改 `Date.UTC` 日历数 + 首页用后端 `today`；反例=不再出现 `diff(…,'day')`/`startOf('day')`） |
| P2-12 | P2 | 记录页取数失败被吞成「这一天还没有记录」：`fetchRecords` 是 `catch { /* ignore */ }`，且只有 `code===0` 才赋值 ⇒ 断网/500/网关掐断时列表空着，用户读到的是"我的数据没了" | `frontend/src/views/RecordView.vue` | closed | `verify_record_page_functions`（recordsError 存在、失败写入原因、反例=不再有静默 catch、页面有提示+重试、code!==0 也算失败） |
| P2-13 | P2 | 统计面板同一类：`loadData` 的 catch 只 `console.error`，`allRecords` 保持空 ⇒ 图表区空着且**空态文案照常显示**（"暂无数据，先去记录一些吧"），把"没加载出来"伪装成"没记过" | `frontend/src/views/StatsView/StatsPanel.vue` | closed | `verify_record_page_functions`（loadError 与空态互斥、失败有提示+重试、反例=catch 不再只打 console） |
| P2-14 | P2 | 清单页 `loadChecklists` **只有 finally、没有 catch** ⇒ 从 `onMounted`/`watch` 调起时异常无人接（unhandled rejection），页面同时渲染空清单，用户以为准备项被清空 | `frontend/src/views/ChecklistView.vue` | closed | `verify_checklist_progress`（loadError 存在、有 catch、code!==0 也算失败、提示+重试、NButton 具名导入） |
| P2-15 | P2 | 规则里的套件名没进 `SUITES` 注册表 ⇒ 运行器 fail-closed 直接退出，闸门报「59 套 + 0 脚本」：**一个漏注册的名字让整套闸门失明**（2026-12-11 18:26 / 19:06 / 20:35 三轮 gate 均如此）。`verify_rule_coverage` A2 只校验套件**文件在磁盘上存在**，不校验**已注册**，而 `.gitignore` 之外的新脚本恰好「文件在、注册无」 | `tools/verify/rules.js:406`（`probe_media_watermark`）、`tools/verify/run_all_suites.js` 的 `SUITES`、`tools/verify/probe_media_watermark.js`（未入库） | closed | 2026-12-11→12 入库：`5eb27d9`（探针与注册）/ `0326e0b`（A6/A7）/ `fed6a8a`（gate 追加 +【J】）。2026-12-11 21:35 已把该套注册进 `SUITES`（124 套）并同步 `README.md` / `tools/verify/README.md` / `docs/workflow.md` 三处套数 ⇒ **gate 40/40 全绿、1,808 项、exit 0**（连续 4 轮零信号后首次恢复）。待补护栏：~~`verify_rule_coverage` A3「rules 引用的每个 suite 名必须存在于 `SUITES`」~~ **已补**（2026-12-11 22:55）：`verify_rule_coverage` 新增 A6（解析 `SUITES` 块建注册集，rules 引用的每个套件名必须在里面，并钉 `probe_media_watermark` / `verify_silent_failures` 两点防解析退化）+ A7（反例：注册集必须严格小于磁盘脚本集，解析若退化成「扫目录」立刻红）；反例实测（内存里抹掉该行 ⇒ 124→123 套、判定变红）= 有效。单跑 8/8。**并且闸门里跑得到**：`gate.js` 实测 22:46 补完 A6/A7 后仍只选 40 套（`rules.js` 没有规则映射 `verify_rule_coverage`，一条都没跑到），22:40 与 22:46 两次项数都是 1,811 可为证 ⇒ 22:49 在 `gate.js` 加「改了 `tools/verify/*.js` 自身就追加该套」+ `verify_harness_discipline`【J】3 项守这条追加；改后 **41/41 套全绿、1,822 项、exit 0**，全量 124/124、4,225 项 |
| P2-16 | P2 | 三处「取数失败」提示条用了不存在的令牌 `--error-bg` / `--error-text`（`var(..., #fdf2f2)` 兜底）⇒ 深色模式下是一块浅底 + 深红字的硬写色，与主题脱节；`probe_theme_tokens` 的幽灵令牌段当场判红 6 条 | `frontend/src/views/ChecklistView.vue:621-622`、`RecordView.vue:1670-1671`、`StatsView/StatsPanel.vue:990-991` | closed（`ee977e4`） | `probe_theme_tokens`（① 幽灵令牌段：0 项不通过；改后浅色用 `--bg-tint-danger`、文字用 `--error-ink`，两个令牌在 variables.css 明暗两套都有定义） |
| P2-17 | P2 | 产物新鲜度只按 mtime 判新旧：源码被 touch（内容没变、`git diff HEAD` 为空）也判红，而 `build.ps1` 用的是同一套判断 ⇒ 假红能把打包挡住；反过来说「真改了没重建」与「只 touch」只能靠人去看 diff 才能区分 | `tools/verify/check_artifact_freshness.js:80-86`、`build.ps1:159-161` | closed | 2026-12-12 19:20 已修：① 新增 `tools/build/src_hash.js`——对 `frontend/src`（75 文件，ts/vue/js/css/scss/json）按**相对路径 + 内容（CRLF→LF 归一化）**算 sha256，`--write` 写仓库根 `.build-stamp.json`、`--check` 与戳比对；② `frontend/package.json` 的 build 末尾接 `src_hash.js --write`（`npm run build` 自动刷戳）；③ `check_artifact_freshness.js` 有戳时优先比哈希（一致即绿、不一致判红），无戳才回退 mtime；④ `build.ps1` 打包前先跑 `--check`，戳一致就跳过 mtime 判据（假红不再挡打包）。**实测两方向**：touch `main.ts`（mtime +9s）→ 绿；改内容 → 红（点名「先 npm run build」）；`git checkout` 还原 → 绿。行尾归一化是被实测逼出来的：`git checkout` 按 autocrlf 把 LF 改 CRLF，按原始字节哈希会把「行尾被改写」误报成「内容变了」。护栏 `verify_artifact_stamp` 14 项（touch 不变哈希 / 改内容必变 / 哈希优先 mtime 回退 / 两端接线 / 现场戳），已注册进 `run_all_suites` 与 `rules.js`（artifact-stamp 规则），闸门 39 套 1968 项 → **40 套 1982 项** |

> **2026-12-12 02:10 入库批次**（工作区长期未提交那批，按功能拆细，方便单独回滚）：
> `80e1ae7` 媒体解码子进程 / `5eb27d9` 媒体探针与注册（124 套）/ `ee977e4` 前端深色幽灵令牌 /
> `faface1` 视频封面护栏切片终点 / `0326e0b` 规则覆盖率 A6/A7 / `fed6a8a` gate 追加 + harness【J】 /
> `95101e5` `_edge_dom` 现场快照 / 余下三笔为台账、巡检报告与两份记忆文档。
> P2-15 / P2-16 / P2-18 / P2-19 / P2-20 随之转 `closed`；P2-17（产物哈希戳）已于 2026-12-13 随 `136ad2d` 入库，2026-12-17 核验后转 `closed`。
| P2-18 | P2 | 套件把「默认端口被占」当硬失败直接 exit 2：`probe_media_watermark` 的 38477 被同机另一会话的同一个探针占住时，闸门 1 秒就红（2026-12-11 21:34 实测）。共享工作区里两人跑同一套是常态 ⇒ 这套件被钉成必红，而常红等于没有闸门 | `tools/verify/probe_media_watermark.js:145-157`（占端口即 `process.exitCode = 2`） | closed（`fed6a8a`） | `verify_harness_discipline`【H】段 4 项：默认端口被占自动往后找空闲端口、显式 `PJ_TCP_PORT` 仍 fail-closed、`PORT` 可变、反例（删掉自动换端口必红）。实测：占住 38477 后自动改用 38478 并 7 通过 / 0 失败 |
| P2-19 | P2 | 取 DOM 超时只说「没等到」，不带现场：`waitFor 超时（30000ms）：!!document.getElementById('DIAG')` 这一句同时覆盖「页面没加载」「加载了但脚本抛错」「等错页面」三种相反原因（2026-12-11 21:50 全量跑里 `记录页统计异步加载` 就这么红过一次，日志里再无别的线索） | `tools/verify/_edge_dom.js:259,349` | closed（`95101e5`） | `verify_harness_discipline`【I】段 3 项：超时附 `domSnapshot`（href + readyState + body 前 400 字）、正片/截图两条路径都带、反例（摘掉现场必红） |
| P2-20 | P2 | ~~**已修但不在运行实例上**~~（2026-12-12 01:49 已上机）：原记录——真机跑的是 16:31 那版包，比 HEAD 落后 9 个已提交后端文件 + 2 个未入库新文件 + 整个前端产物（52 个 chunk 名字全不同）。`a1ba468`（长任务心跳）/`9652c44`（恢复复制失败可见、data.json 64MB 上限）/`5c59cce`（恢复码不被回滚、相册 TOCTOU）**都没上机** ⇒ 真机上这些坑仍然活着，而台账里已标 closed | `/vol1/@appcenter/pregnancyjournal` vs 本地 `app/`（2026-12-11 22:40 轮逐字节对照，见 `docs/device-audit-2026-12-11-2240.md` §四；2026-12-12 00:40 轮把范围扩到首方 js 全集：真机 56 个、内容不同 10 个、本地独有 4 个，并逐行读回真机 `routes/photo.js` 删除路由仍是「先 unlink 文件、再 DELETE 记录」的旧顺序，见 `docs/device-audit-2026-12-12-0040.md` §四） | closed（2026-12-12 01:49 已重装） | 2026-12-12 01:26 与 01:49 两次「按包重装」：安装目录 vs payload 首方 js 逐个 md5 diff 为 0 行、`ui/index.html` 两侧同值、assets 74；装后 round_check 22/22 `code:0`、`ERROR_total=0`，`/photos/:id` 删除顺序已是「先删库记录再 unlink」（见 `docs/device-audit-2026-12-12-0210.md`）。根因是重打包死锁（工作区长期有另一会话 15 项未提交后端改动）。缺护栏：待做「device vs HEAD 差集直出」脚本（现在靠报告手工比对 md5）。对照证据：`middleware/auth.js` 两边同值 `4d59c9b7…` ⇒ 差异是真实内容差异，不是换行/口径 |

## 二、发布流程类（来源：`上线前检查报告-2026-12-11.md`）

| id | 级 | 问题 | 状态 | 说明 |
|---|---|---|---|---|
| R-1 | P1 | v0.0.36 / v0.0.37 / v0.0.38 / **v0.0.39** 没有 git tag（`git tag -l` 最后是 v0.0.35）。2026-12-17 复核：manifest 已是 0.0.39 且 fpk 已打，仍无 tag；0.0.39 对应的源码状态是提交 `8165241`（之后还有 12-17 的文档与安卓入库提交） | partial（0.0.38 已发版；0.0.36 / 0.0.37 暂缓；0.0.39 未 tag） | 2026-12-17 发版动作：**v0.0.38 已发 GitHub Release**（tag `v0.0.38` → `d842a97`，附注式；Release id `485764155`；附件 `pregnancyjournal_v0.0.38.fpk` 8,222,393 B，GitHub `digest` 与本地 sha256 `36032ee4…` 一致；CI 在 tag 上 success）。**v0.0.36 / v0.0.37 按用户 2026-12-17 决定暂缓**：① v0.0.36 的 fpk 于 12-07 从脏工作区重打，发布提交 `c2a16cc` 只有 18/46 个服务端文件逐字节一致；② v0.0.37 的 manifest 在 git 全历史（`--all` 与悬空对象）从未出现，只能指向构建前最后一个提交 `c215de9`（manifest 仍 0.0.36），推 tag 会让发版闸门判红；③ 0.0.39 仍未 tag。2026-12-11 实测证据：`git log -S"0.0.36" -- app/server/node/package.json frontend/package.json` 只命中 `ed958e6`（chore(release): 版本升至 0.0.36）；**`0.0.37` 在两个 package.json 的历史里一次都没出现过** ⇒ 该版本的源码状态在仓库里无法定位，只能靠 fpk 反推；`0.0.38` 对应 `5c9e201`/`eb16daf`（且是"存量批量入库"，不是 release 提交），而当时工作区还有 296 项未提交改动，打不出"就是这份代码"的 tag |
| R-2 | P2 | 工作区 **296 项未提交**（含 0.0.38 全部改动） | closed（2026-12-11 17:50 前） | `a8e9d08` 之后按主题分 12 批入库：`5e4524c`（静默失败四处+新套件）/ `cfe1db2`（备份读表、`stmt.free`）/ `81e6d0b`（套数 122）/ `5c9e201`（服务端）/ `eb16daf`（前端）/ `06633a2`（钩子回调）/ `df90b27`（打包清单）/ `0a8aecc`（验证套件）/ `4eb6dd1`（CI）/ `8592397`（真机脚本）/ `a68dcec`（文档台账）/ `baa25a8`（仓库元文件）；`git status` 已清空 |
| R-3 | P3 | 响应头无 CSP（`server.js` 已给 `nosniff` + `X-Frame-Options`，缺 `Content-Security-Policy`） | deferred | 2026-12-11 评估后**不做半成品**：`frontend/index.html` 里有内联 `<script>`（8s 加载提示）⇒ 真上 `script-src 'self'` 必须先把它挪进 `main.ts` 并重建 `app/ui`，而本机无法在不打包的情况下用浏览器验 CSP 违规（构建产物是共享的，另一会话在用）。落地步骤写成三步：① 内联脚本挪进 `main.ts` ② 加 `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'` ③ 真机开一次全部页面，控制台零 CSP 报错才算过 |

## 三、缺环境 / 没验过（Not run）

| id | 场景 | 补验条件 |
|---|---|---|
| N-1 | 0.0.37 → 0.0.38 **升级**路径（`upgrade_init` 系钩子差异） | 先装 0.0.37 的包，再走商店更新 |
| N-2 | 商店详情页「更新说明」是否真的渲染 changelog | 手动安装路径不渲染；等正式商店渠道更新时看详情页 |
| N-3 | 手机端 WebView 15 页目验 | 需要手机接管环境 |
| N-4 | 新包的 `build.ps1` Step 6 全流程（`.trash` / `index.cgi` 两条反向断言） | 判据已在现成 0.0.38 包上验证会命中，但**重打一遍新包再跑**才算闭环 |
| N-5 | P1-1 真机复现（备份 > 320s 时是否只有一次心跳） | NAS 上把 `keepaliveMs` 调到 2s 起一次备份，数 chunk 时间 |
| N-6 | 新钩子（`cmd/main` 轮转口径、`logs/` 日志落点）在 **App Center 真实调用链**上生效 | 关键事实：App Center 执行的是 `/var/apps/pregnancyjournal/cmd/`（root 所有、`target→@appcenter` 的链接目录），SSH 手工铺包只更新 `@appcenter`，钩子副本仍停在 15:49 的旧码（`cmd/main` md5 `5d9c304f…`）；`/var/apps` 对 uid=1000 不可写。补验条件 = 再做一次 App Center 安装/升级（同版本需先「卸载并保留数据」），然后比对 `/var/apps/pregnancyjournal/cmd/main` md5 = 新包 `5cae06…`，并确认 `logs/upgrade.log` 由系统调用产出。脚本逻辑本轮已在真机就地执行验证（见 `docs/device-audit-2026-12-11-1745.md`） |

## 四、评估后不做（deferred，附理由）

| id | 决定 | 理由 | 重新评估的触发条件 |
|---|---|---|---|
| D-1 | `manifest.sub_version` 保留 | 它被 `build.ps1`、`gate.js:199`、`verify_pkg_versions.js` 三处当作版本一致性锚点（`sub_version == version` + 三段式）；现行字段表里没有它，但删它要连带改三套校验与发版流程 | 官方明确拒收带该字段的包，或字段表正式声明它非法 |
| D-2 | 不加 `feature.app` | 唯一有收益的 `navigationStyle: custom` 会去掉原生标题栏与返回键，而移动端只有底部 tabbar、没有自绘顶栏 | 移动端做了自绘顶栏并在真机验证后 |
| D-3 | `node_modules/.bin` 里的 Windows shim 未清理 | 不在本轮范围，且 `.bin` 下全是软链/shim，对运行无影响 | 包体积或上架规则提出要求时 |

## 五、已经闭环的（留档，证明这张表不是只记坏消息）

| 事项 | 证据 |
|---|---|
| `index.cgi` 下线（官方 2026-12-02 移除该方案） | `a8e9d08`；`build.ps1` Step 6 反向断言 + `probe_long_task_timeouts` 的 `cgiGoneSection` |
| 包内混入 `ui/.trash` | `a8e9d08`；`build.ps1` Step 4 清理 + Step 6 反向断言（在 0.0.38 包上实测命中 2 条） |
| `config/resource` 给自己授 `permission.rw` | `a8e9d08`（系统本就会给运行用户开 ACL） |
| `icon_64.png` 实为 256px | `a8e9d08`（重采样为真 64×64） |
| 导出落点「当前用户有权访问」（官方 FAQ 要求） | 已入库：`services/export-write-gate.js`（`d875736`，12-11）+ `verify_export_write_gate`（`3252d8d`，17 条，已注册 `SUITES` 与 `rules.js`） |

---

## 六、2026-12-12 08:10 真机巡检轮新登记

| id | 级 | 问题 | 位置 | 状态 | 守着它的套件 |
|---|---|---|---|---|---|
| P2-21 | P2 | `routes/export.js` 启动即 eager `require('pdfkit')`/`require('pdf-lib')`/`require('archiver')`，本地逐步实测这三者常驻 **+24MB**（36→47→57→66→72MB，`express` 另 +10MB）；而 PDF/zip 导出是低频功能，闲时白占内存，直接叠在用户反馈的「内存 300M+」上 | `app/server/node/routes/export.js` | fixed | 2026-12-12 已改：顶层三个 require 换成 `pdfkit()` / `pdfLib()` / `zipArchiver()` 三只懒加载器（`_pdfkit/_pdfLib/_archiver` 缓存，首次调用才 require，调用点同步改 `new (pdfkit())(` / `pdfLib().PDFDocument.` / `zipArchiver()('zip', …)`）。本地实测 `require('./routes/export.js')` 36→49MB（原 36→73MB）。护栏 `tools/verify/probe_export_lazy_requires.js`（12 项：源码顶层不得 require + 加载后 `require.cache` 不得出现 + 两条反例 + 三包真跑出 PDF/ZIP）已注册进 `run_all_suites.js` 与 `rules.js` 的 export.js 规则。真机装后：开机 `/api/health` **rss 109MB**（改前同口径 121MB）；9 条导出接口（diary/album/checkup-reports/keepsake PDF + album-weekly/checkup-weekly/checkup-reports ZIP + CSV + POST /backup）全 200 且魔数正确，导出峰值 184MB（缓冲未归还，非泄漏） |
| P2-22 | P2 | 真机用户反馈实测脚本只活在 NAS `/vol1/1000/uf_check.sh` 与本地 `%TEMP%`，仓库里没有；旧版清理路径写成 `data/diary_images/`（实际落 `data/photos/diary/`），删了空目录就报「干净」⇒ 静默留下 6 个孤儿，连续 3 轮巡检才发现 | `tools/device/uf_check.sh`、`tools/verify/verify_device_harness.js` | closed | ① v2（2026-12-12 08:05）用 `find` 定位真实落点再删 + 收尾把 `photos/` 全清单与开跑前逐字节对比，残留即非零退出，真机 `RESIDUE=0`；② **2026-12-12 17:00 入库闭环**：脚本搬进 `tools/device/uf_check.sh`（头注释写明仓库是真源、设备副本只能由它上传；`PID` 改 `PJ_PID` 可覆盖），设备副本由 `pj_put` 上传后真机跑 `== ALL PASS ==`、`RESIDUE=0`；③ 护栏 `verify_device_harness` 新增 F2 段 6 项（真源声明 / find 现找不写死落点 / 全量快照 diff / 失败非零退出 / 不写死 pregnancy_id / 不碰 @appshare 备份）+ 2 条反例（退回 `data/diary_images/` 写法必红、收尾不比清单必红），并把 `uf_check.sh` 纳入 A 段 REQUIRED（shebang、凭据、恢复码、家目录、`-F` 五条逐项过）。套件项数 133 → **148** |
| P3-8 | P3 | `tools/ci/selftest.js` 的 B5「接口 500 ⇒ 声明未运行且不阻断」在**全量并行跑**时偶发红：机器人确实 exit 0 + 声明未运行，但报文里没有「模型接口 500」（看起来是模型请求在机器负载下超时，走的不是生成式 500 路径），测试脚手架的重试只覆盖传输层错误（`fetch failed/ECONNRESET/…`），超时不在其中 | `tools/ci/selftest.js:263-278` | fixed（已入库推送 `3f3f0d7`） | 2026-12-12 10:33 全量回归唯一红灯；单独复跑 3 次均 317/0。**不改断言**（报文级判据是对的）。2026-12-18 巡检补：B5 重试正则纳入模型超时特征（`AbortError` / `模型调用超时` / `超时` / `timeout`，对应 `pr-review.js:522` 的 reason「模型调用超时（90s）」）；传输层失败重试与报文级判据均未放松。复跑 selftest 317/0、rule_coverage 8/8。2026-12-19 巡检：改动随 `3f3f0d7` 入库并推送 origin/master（未推计数归零，bundle 离线备份在 `.workbuddy/tmp/`）；代码侧已落地，仅余全量并行复跑观察偶发是否消失 |
| P3-13 | P3 | 宫缩/胎动会话写回重构（L-201/205/209/210 对应在途工作）中两套套件红：① `e2e_session_rollup`：会话 2 从 `00:00:00` 到当前墙钟已结束，`fetal_movement_duration` 仍 null（≥1 分钟断言失败），胎动时长未汇总回 `daily_record`；② `probe_contraction_manual_time`：静态断言「明细 GET 排序用归一入口」仍正则找 `toHmsLocal(...)…localeCompare`，在途已把字符串 `localeCompare` 排序迁到 `sortBySessionClock`/`hmsOrderKey`，旧断言未跟上 | `app/server/node/services/daily-rollup.js`、`app/server/node/routes/contraction.js`、`tools/verify/e2e_session_rollup.js`、`tools/verify/probe_contraction_manual_time.js` | open（并行在途，非本轮引入；本轮只规整 LESSONS.md、更新台账，未碰服务端/前端代码） | 守着套件：`e2e_session_rollup`（32 通过 / 1 失败）、`probe_contraction_manual_time`（46 通过 / 1 失败）。**2026-12-19 定位（git show HEAD 对比）**：两套红灯均为在途重构引入，HEAD 基线下套件本应绿——① 胎动：HEAD 基线 `sessionSpan` 是 `b<a ⇒ null`（无 12h 上限）；在途改成跨零点 `b+86400-a` 并加 `MAX_SESSION_SECONDS=43200`（12h）护栏。套件会话 2 起点写死 `00:00:00`、end 取当前墙钟，白天跑 span>12h ⇒ 护栏判 null。收口二选一（套件侧把起点改为「当前时刻前一点」以保留 12h 护栏；或在途侧调整护栏边界），需由并行会话连同在途代码一起定；② 宫缩：HEAD 基线 `contraction.js` 用 `localeCompare`（旧断言匹配它），在途迁到 `sortBySessionClock`/`hmsOrderKey`，断言应随重构改为匹配归一入口，**不能松断言**。补验条件：并行会话收口后复跑 gate 两套转绿 |
| P2-23 | P2 | 包内 node_modules 卫生残留：`.uuid-wzjEHYMj/CHANGELOG.md`、`.xtend-0ytyYCS3/test.js`、`.package-lock.json`、`server/node/package-lock.json` 一直随包发布。三处根因：① `prune_node_modules.js` 的 `walk()` 对点开头目录一律跳过不下钻；② `scanNpmLeftovers()` 要求「顶层存在同名正式包」才删，而 `uuid`/`xtend` 只是嵌套依赖 ⇒ 整目录放过；③ `pkgmeta` 正则 `^package-lock\.json$` 不认前导点 | `tools/build/prune_node_modules.js`、`build.ps1` | fixed | 2026-12-12 已修：`scanNpmLeftovers` 改为「`.包名-8位` 一律删」（依据：Node 解析只会走 `node_modules/<名字>`，点开头路径永远不是解析目标），并补 `isDirectory()` 与「必须带连字符」两条守卫（防 `.eslintrc` 被误命中）；`pkgmeta` 正则允许前导点；`build.ps1` Step 4 显式移除 `server/node/package-lock.json`；Step 6 新增兜底断言（开发期文件 / source map / `*.d.ts` / 锁文件，LICENSE 与 CopyrightNotice 豁免）。真机实测：payload 文件 4020 → **3889**，包内开发期文件 0，fpk 8,469,467 → **8,220,352 B** |

---

## 怎么用

- 改代码前：搜一下这张表里有没有你正要碰的那块。
- 每轮审查收尾：新发现先加行（状态 `open`），再写报告。
- 提交前：本次修掉的条目，状态改成 `fixed-uncommitted` 并在「套件」栏写清是哪套；
  入库之后才改成 `closed`。
- 想让某条变成 `deferred`，理由必须写到「下次什么情况下该重新看」——
  否则它就是被悄悄扔掉了。
| P2-24 | P2 | 真机 15 页目验的首页判据写死「预产期」+ 预产期三种写法：档案一填 `delivery_date`，首页按口径切到「产后第 N 天」，判据立刻误报「首页缺真数据」，把正常页面判成缺陷（2026-12-12 11:00 实测 14/15 就是它） | `tools/device/nine_pages.js`（`PAGES` 首页项） | closed | 2026-12-12 已改：新增 `deliveryDate`（取自 `/pregnancies/active`），产后阶段改看「产后」关键字 + 页面实际写法「MM-DD 分娩」（`slice(5)` 拼串，因为产后首页只以月-日现身），孕期阶段保持原三种日期写法。复跑 15/15 全通过（`.shots-1102`）；月子页同轮 15 项里全过。**判据放宽到阶段双分支，不是删断言**：孕期仍必须命中预产期，产后必须命中分娩日期 |
| P2-25 | P2 | 宽屏侧边栏一直没进自动目验：`nine_pages.js` 只截 504×805 手机宽度，2026-12-11 把月子从 tabbar 摘掉后桌面 `navItems` 仍留着它，手机全绿照样漏掉用户看到的那一格；原桌面探针只活在 `%TEMP%\desk_nav_check.js`，且把 `probe()` 的返回值当 `{text}` 解析（实际是字符串本体），永远打印 undefined 并误报 FAIL | `tools/device/desk_nav_check.js`（新增） | closed | 2026-12-12 入仓：`tools/device/desk_nav_check.js` 1280×860 验 5 项（侧边栏 9 项 / 顺序 / 无「月子」/ 首页卡片指向 /postpartum / 月子页 active=0），返回解析改为「字符串先 JSON.parse、兼容 {value}」。真机实测 **DESK_PASS 5/0**（`.shots-1250-desk/desk-设置.png`、`desk-月子.png`）|
| P2-26 | P2 | 本地套件在闸门并发跑批时假红且会挂死：`shot_record_stats_async` 用 `freePort()`（listen(0) 拿到号立刻 close，等于把号还给系统）重启后端，两个并发套件会拿到同一个号；抢到的一方起来、另一方 `EADDRINUSE` 死，死的那边健康探针打到对方 `/api/health`（同为 200 / 22 路由）一路放行，对方收子进程后浏览器只剩「无法访问此页面」⇒ 2026-12-12 14:43 闸门 1 通过 / 4 失败，产品代码一行没动。第二层：对方若是裸 `net.Server`（只 listen 不回 HTTP），`http.request` 既不 error 也不 end，套件整轮挂住、闸门跟着挂死 | `tools/verify/shot_record_stats_async.js` | closed | 已修：① 请求全部 4s 超时（沉默端口收手）；② 子进程退出或日志出现 `EADDRINUSE` 立即判失败并换号重起（最多 3 次，显式 `PJ_TCP_PORT` 仍 fail-closed 只跑 1 次）；③ 就绪后校验回包身份（本套件镜像目录独有探针页 + 本次 runId），不再只信 health 200；④ 新增断言「取到浏览器诊断数据（不是空跑）」，并把「无 JS 报错」改成必须 `mm` 存在，堵掉空对象假绿（项数 5 → 6）。反例实测：裸 TCP 占端口 5.2s 明确 `EXIT=2` 并打印 `EADDRINUSE`（改前挂满 30s+）；正常路径 15.1s 6/6；闸门复跑 39/39 · 1915 项 exit 0。错题本 L-112 |

## 七、2026-12-12 17:55 巡检收尾轮新登记

| id | 级 | 问题 | 位置 | 状态 | 守着它的套件 |
|---|---|---|---|---|---|
| P2-27 | P2 | 装后实测的两个验收脚本 `export_check.sh` / `restore41.sh` 都只活在 NAS `/vol1/1000/`，仓库里没有（同 P2-22 类别：clone 的人拿不到、没人审、规则无处可挂）；且两者**各自** `POST /backup` 造一份备份——同轮连跑就是 +2 份，2026-12-12 16:55 实测把备份从 2 份顶到 **4 份 / 256,243,480 B**，`round_check` 当场 `BACKUP_POLICY=RED`、`df` 76% → 79%（L-113） | `tools/device/export_check.sh`、`tools/device/restore41.sh`、`tools/verify/verify_device_harness.js` | closed | 2026-12-12 17:55 ① 两脚本入库（头注释写明「真源在仓库，设备副本只能由它上传」，`PID` 改 `PJ_PID` 可覆盖）；② `restore41.sh` 第 1 步改为**默认复用最新的一份备份**（`PJ_REUSE_BACKUP` 默认 1、`PJ_BK_MAX_AGE` 默认 0 = 不限龄期，>0 才限龄），真要新建时把 `NEWBK=…` 打到 stdout，收尾打印份数/总量；③ `export_check.sh` 的备份节可关（`PJ_BACKUP=0` 跳过并明说「未新建备份」）；④ 护栏 `verify_device_harness` 新增 F3 段 10 项 + 3 条反例、F4 段 5 项 + 2 条反例，三脚本纳入 A 段 REQUIRED。套件 148 → **186**，闸门 1930 → **1968** |

---

## 八、2026-12-17 审查轮（仓库状态与台账核对）

| id | 级 | 问题 | 位置 | 状态 | 守着它的套件 / 证据 |
|---|---|---|---|---|---|
| P3-9 | P3 | 安卓客户端 `pregnancyjournal-apk/` 整个目录从未进版本控制（`git log` 0 条历史），2.7GB 里 `.verify/` 占 1.8GB、`app/build/` 851MB 都未被忽略 ⇒ `git status` 常驻 26,551 个未跟踪文件，`scan_secrets.js --all` 报 463 项（全部来自这个目录，其中 295 项来自 `.verify/` 的浏览器配置与截图） | `pregnancyjournal-apk/`、`pregnancyjournal-apk/.gitignore` | closed（`b8f4ede`） | 已入库 85 个源文件（56 kt + 构建配置 + `tailscale-embed/` Go 封装 + README，README 中 4 处本机用户目录绝对路径改为 `<仓库根>`/`$env:…` 写法）；`.gitignore` 新增 `.verify/` 与 `app/libs/pjts.aar`（62MB gomobile 产物）。入库后 `scan_secrets --all` 不再有未跟踪目录告警。判定：`git status --short` 只剩已跟踪改动 |
| P3-10 | P3 | `tailscale-main/`（约 32MB 上游 Go 源码副本）未忽略，`git status` 显示为未跟踪、`scan_secrets --all` 报 160+ 项 | 根 `.gitignore` | closed（`d21e68b`） | `tailscale-embed/go.mod` 走 module `tailscale.com v1.76.1`，不依赖本地副本 ⇒ 归入「第三方参考」忽略区并写明原因 |
| P3-11 | P3 | 错题本 L-115~L-122（8 条，2026-12-17 安卓第 74–82 轮验证教训）与 `.build-stamp.json` 刷新未提交 | `LESSONS.md`、`.build-stamp.json` | closed（`ccf6eed`、`6a5c1c2`） | 分别入库；`node tools/verify/lessons.js` 通过（125 条 / 47 硬化 / 0 退役）；`node tools/build/src_hash.js --check` 通过（77 文件哈希一致） |
| R-4 | P1 | **33 个本地提交未推送**：`origin/master` 停在 `7d04ca4`（12-13），本地 0.0.39 全部改造（设备通道、增量同步、检查报告纳入同步、同源校验修复）只在本地 `.git`；叠加本机 `.git` 多次被后台程序挪空的历史 ⇒ 单点丢失风险 | 本地 `master` | closed（本轮已 push） | `git rev-list --count origin/master..HEAD` 归零；推送前已 `git bundle create` 离线备份 |
| T-1 | — | 台账状态漂移：P2-17 / P2-22 / P2-24 / P2-25 / P2-26 / P2-27 仍标 `fixed-uncommitted`（实际 12-13 已入库）；§五 export-write-gate 仍写「未入库」；§一 抬头仍写「P1 三条 fixed-uncommitted」 | `docs/open-findings.md` | closed（本轮） | 逐条核对 `git ls-files` + `run_all_suites.js` 注册后改 `closed`；报告见 `docs/review-2026-12-17.md` |
| R-5 | P2 | v0.0.36 / v0.0.37 两个 fpk 与仓库历史对不上：v0.0.37 在 git 全历史（含 `--all` 与悬空对象）从未出现，只能靠 fpk 反推；v0.0.36 是 12-07 从脏工作区重打，与发布提交 `c2a16cc` 仅 18/46 服务端文件逐字节一致 | 仓库根 `pregnancyjournal_v0.0.36.fpk` / `pregnancyjournal_v0.0.37.fpk` | deferred（用户 2026-12-17 决定先跳过这两个版本的发版） | 重新评估条件：要补发 36 / 37 时，先决定接受 tag 指向近似提交（0.0.37 上 CI 发版闸门会判红）还是另作处理；在此之前两个 fpk 仅留本地不作 Release |

---

## 九、2026-12-18 巡检轮

| id | 级 | 问题 | 位置 | 状态 | 守着它的套件 / 证据 |
|---|---|---|---|---|---|
| P3-12 | P3 | 错题本 L-132~L-186 共 55 条未按 `lessons.js` 的 6 字段规范归档：L-132~158 段把判据/根因写成别名标签（`判据落地`/`做法`/`修法`/`反直觉点`/`方法论`），缺独立 `- **判据**:` 行；L-159~186 段是整套旧格式（`现象`/`根因`/`教训`/`代价与边界`），缺 `Seen`/`状态`/`症状`/`判据`/`证据`。`lessons.js` 判红 exit 1，gate 整体拦下。**缺证据的条目不能由巡检编造证据/Seen 次数/状态** | `LESSONS.md` | closed（2026-12-18 巡检轮） | `tools/verify/lessons.js` 通过：48 条已硬化 / 138 观察中 / 0 退役，186 条一一对应无丢失。收口方式：① 别名标签（真因/现象/教训）规整为标准字段行，状态行内嵌「判据：」抽成独立判据行，纯格式不改事实；② 旧格式补齐 Seen/状态/症状/根因/判据/证据，Seen 按条目轮次记 1×；③ 证据取自正文已记录的现场线索（截图编号/脚本名/回读计数/采样 RGB），正文未附编号的如实标注「本轮未附截图编号」，未编造编号。**残留边界**：这批无编号条目的现场证据仍缺可复核的截图/套件编号，后续归属会话回填时按真实轮次补；本轮未升级任何条目到 PROMOTED |
| P3-14 | P2 | 安卓客户端分块上传 / 断点续传：三处上传（相册、日记插图、检查单报告）走分块四步，弱网大图断在 80% 可按 offset 续传；能力位 `upload.chunked` 由 `/sync/state` 下发 | `pregnancyjournal-apk/.../net/ApiClient.kt`、`data/Repository.kt`、`sync/SyncEngine.kt`、`data/PendingPhotos.kt`/`PendingReports.kt`/`PendingDiaryImages.kt` | fixed-uncommitted（并行在途；静态已接线，弱网断点续传 + 收尾入库真机回归 not-run） | **服务端已就绪（2026-12-19 核对）**：`routes/uploads.js` 四步 + `services/chunked-upload.js`；三原接口 `photo.js:101`/`daily-record.js:134`/`checkup.js:108` 已接 `attachStaged`；`sync.js:797-829` state 下发 `upload.chunked`（init/chunk/status/complete/abort/finalize_header/chunk_size/max_mb/max_chunk_mb/resume）。套件：`日记插图上传契约` 14 通过、`上传内容去重` 26 通过、手机端增量同步 126 通过。**客户端现状（2026-12-20 静态核对，在途未提交）**：ApiClient 已接 `/uploads` init/PUT/GET/complete 四步，409 按 `data.offset` 对齐续传，`prefs` 记 `sha256→upload_id` 续传凭据，收尾带 `X-PJ-Staged-Upload: <upload_id>`；能力位缺失/非法时退回整文件 multipart。**待真机回归项**：① 弱网断在 80% 续传是否真接上；② 收尾入库（去重/转码/缩略图/路径闸门）是否生效；③ Pending 队列杀进程后先 GET 续传；④ target 映射 `photo`/`diary_image`/`checkup_report` 与服务端 `TARGET_MAX_BYTES` 一致。**补验条件**：并行会话收束在途 hunk、真机在线（adb 接入）后做真机回归，不能以编译通过代替证据 |
| P3-15 | P3 | 前端类型体检红灯：并行在途新文件 `frontend/src/components/settings/AuditCard.vue(14,52)` TS2322——`@click="run"` 把 `run(opts?: {keepNote?: boolean}): Promise<void>` 绑成鼠标事件处理器；vue-tsc 要求点击回调为 `(e: MouseEvent) => void`，返回 Promise 且形参不兼容。同一组件 `clear`（`() => void`）不报错 | `frontend/src/components/settings/AuditCard.vue` | open（并行在途新文件，未入库；本轮未改对方 hunk） | 守着套件：`verify_frontend_types`（1 处类型错误，日志 `tools/verify/regress-out/verify_frontend_types.log`）。收口方向（归属并行会话）：模板改为 `@click="() => run()"` 或把 `run` 包一层无参回调；不得用 `// @ts-ignore` 压掉。补验条件：该组件随在途 hunk 入库后复跑 `verify_frontend_types` 转绿 |
| P3-16 | P3 | 闸门规则覆盖率红灯：并行在途新文件 `app/server/node/services/nas-audit.js` 不被 `rules.js` 任何规则命中（A1：`app/server/node` 下每个 `.js` 都必须显式挂规则）。它属「数据对账/审计」领域，现 `server-sync` 规则的 services 正则未含 `nas-audit`；`audit.js` 路由走 `server-route-sync`/`routes` 规则，但服务层 service 漏挂 | `app/server/node/services/nas-audit.js`、`app/server/node/routes/audit.js`、`tools/verify/rules.js`、`tools/verify/inflight-baseline.json` | closed（2026-12-21 打磨轮，随本轮提交入库） | **改动**：`rules.js` 的 `server-sync` services 正则补 `nas-audit`（改它必跑 verify_sync_merge / verify_admin_gate / t14_access_control / verify_backup_schema_coverage），`server-route-sync` routes 正则补 `audit`（/sync/audit* 写接口只许网页侧、设备令牌 403 的闸门由同一组套件守）；`inflight-baseline.json` 撤掉 `verify_rule_coverage` 临时豁免（转绿即撤，避免继续掩盖后续回归）。**实测**：`verify_rule_coverage` 8/8（改前 7/8 FAIL A1 点名 `nas-audit.js`）；pick 核对 `services/nas-audit.js` → server-sync、`routes/audit.js` → route-load + routes + server-route-sync，`services/nas-audit-helper.js` 不命中（非通配兜底）；9 套相关套件（verify_rule_coverage / verify_inflight_baseline / verify_harness_discipline / verify_sync_merge / verify_admin_gate / t14_access_control / verify_backup_schema_coverage / verify_pkg_versions / verify_api_contracts）9/9 全绿 399 项退出码 0；`gate.js --self` 2/2 全绿。**注**：`nas-audit.js` / `audit.js` 仍是并行会话的未跟踪文件，本轮只改规则表与基线，未碰对方文件 |
| P3-17 | P1 | **残留临时调试桥绕过鉴权（高危）**：NAS 上历史临时脚本 `/vol1/1000/pjbridge21.py` 监听 `0.0.0.0:7799`，经 unix socket 转发到孕程记主 app，并给每个请求注入 `X-Trim-Isadmin: true` 管理员头，绕过 fnOS 网关鉴权与设备令牌边界；LAN 可达且返回 200。任何能到 7799 的局域网设备都能经此桥以**管理员**身份访问日志 / 推送配置 / 恢复码闸门等本应受限的面。脚本头注释自承「用完即杀、跑完立刻 kill」，但进程残留（pid 537737，PPID=1，Dec 18 起） | NAS `/vol1/1000/pjbridge21.py`（非仓库代码，仓库无对应文件） | fixed（2026-12-20 巡检轮已 kill 进程） | **证据（SSH 只读+处置实测）**：`ss -tlnp` 见 `0.0.0.0:7799` python3 pid 537737；脚本注入头 `X-Trim-Isadmin: true`；本机 LAN `http://192.168.1.13:7799/api/health` 200；无 systemd unit / crontab / rc.local 自启，重启不复起。处置后：7799 closed、无 pjbridge 残留进程；7801 loopback/LAN 复测均 200；本机复测 7799 端口不可达。**残留待办（未删用户文件）**：① 脚本本体仍在 `/vol1/1000/pjbridge21.py`，属后门式脚本，建议用户确认后删除或移出应用目录；② 同目录大量历史调试脚本（`audit*`/`install*`/`restore*`/`probe*`/`bk*` 等）建议归档清理；③ 纪律：调试桥不得绑 `0.0.0.0`、不得注入管理员头，用完即杀，禁止在 fpk 正式服务外留旁路 |
| P3-18 | P2 | **真机到 NAS 7801 不通（跨二层域隔离，非服务端问题）**：真机 M2011K2C（192.168.1.27）到 NAS `192.168.1.13:7801` 所有 TCP 不通（7801/22 均 000），但 ICMP ping 通。根因：真机连了光猫 SSID `ChinaNet--206`（2.4G，被隔离在上级网段）；NAS 与调试本机在下级 AP `滨河宾馆` 侧。NAS 邻居表 `192.168.1.27 INCOMPLETE`（ARP 解析不到真机），本机 `.9` 二层 REACHABLE——二者不在同一广播域，TCP 无法建立。已排除：服务绑 `0.0.0.0:7801`、NAS 防火墙 INPUT policy ACCEPT 无 DROP/REJECT、NAS 本机回环/LAN/Tailscale 三地址自测均 200 | 组网（路由器/AP 隔离），非仓库代码 | open（待真机切回同侧 SSID 复测） | **证据**：真机 SSID `ChinaNet--206` BSSID c4:51… 2.4G 2462MHz；本机 SSID `滨河宾馆` BSSID c2:cf…；NAS `ip neigh` `.27 INCOMPLETE`、`.9 DELAY/REACHABLE`；真机 ARP 表 `.13` 为代理 MAC。**收口路径**：① 真机 Wi-Fi 切到 `滨河宾馆`（与 NAS 同侧）后复测 7801；② 或在路由器/AP 放开客户端隔离、打通两层；③ 备选：真机 Tailscale 上线（当前离线 2d）后走组网地址。**补验条件**：连通后再做同步 pull/push 与照片/日记/报告上传链路真机回归，不能以 health 200 代替证据 |
| P3-19 | P2 | **设备权限分级未落地，导出/浏览/备份面对设备令牌未隔离**：① `device.scope` 字段空转——`db.js:486` 有 `scope TEXT DEFAULT 'write'`，`device-auth.js:110` 建设备恒写 `'write'`，`auth.js:118` 注入 `device_scope`，但全服务端无任何路由/中间件读取它做闸门，因此当前每台配对安卓端都是同一档全量写/删，没有只读设备档。② 导出/浏览面不区分身份：`export.js:156` `verifyAuth` 只查有无 `user_id`，不看 `auth_source`；故备份/CSV/PDF/相册/ZIP 导出、目录浏览下载、信任目录等 🟢 接口，持设备令牌的手机端也能调用（设备令牌泄露 = 整份孕期数据可被打包导出，虽不能恢复/删库）。③ 业务记录级删除（日记/照片/报告/打卡/清单项，经 sync delete op 或业务 DELETE）无设备侧二次闸门，也未在删除记录上留存 `device_id` 供事后追溯是谁删的。对照已收口面：管理员操作（日志/推送密钥/恢复码重置）由 `requireAdmin`/`requireBrowserUser` 挡住，设备令牌固定 `is_admin=false`；覆盖类（整库恢复/导入/恢复 DB）走恢复码闸门，fail-closed；设备只能撤自己，全撤仅网关用户 | `db.js:486`、`services/device-auth.js:110/125/149`、`middleware/auth.js:111-119`、`routes/export.js:156-166`、`routes/devices.js:219-242` | open（待产品决策；方向可落地，本轮未改在途代码） | **代码证据（只读核对 2026-12-20）**：Grep `device_scope` 全服务端仅命中 `auth.js:118` 注入点，无消费点；`scope` 其余命中为建列/存取/备份列名。**收口方向（需先拍板）**：a. 落地 `read`/`write` 两档，中间件或业务路由消费 `device_scope`：read 档拒绝 DELETE 与写 op、拒绝导出浏览；b. 在导出/浏览/备份下载路由按 `auth_source==='device'` 收口，整份数据导出回网页端；c. 业务删除落 `device_id`+时间，冲突页/网页可追溯删除来源。**边界**：家庭共用、不做租户隔离是既定产品口径；是否要只读端、是否隔离手机端导出属产品决策，不擅自改。另：局域网明文 HTTP 下令牌/请求体可被同段嗅探（签名只防篡改重放，不防窃听），多端接入时优先走 Tailscale 组网地址 |
| P3-20 | P2 | **组网地址（100.64/10）被网卡名过滤整段丢掉**：`services/lan-info.js` 把 `VIRTUAL_NAME` 过滤套在网卡循环最外层，而名单里含 `tailscale`；Tailscale 的隧道网卡本身就叫 `tailscale0`（Linux NAS）/ `Tailscale`（Windows），100.x 只挂在这张网卡上 ⇒ `snapshot().tailnet` 恒为 `[]`。后果：配对响应 `data.server.tailnet`、`/sync/state` 的 `endpoints.tailnet`、UDP 发现回包都不带组网地址，安卓 `Endpoints.absorb` 永远学不到 `tailnetBase`，「出门走组网」自愈断链（9b9994d 引入；该提交 Not run 真 Tailscale 链路，套件只断言了 `Array.isArray(tailnet)`） | `app/server/node/services/lan-info.js`、`tools/verify/verify_sync_merge.js` | closed（2026-12-21 打磨轮，随本轮提交入库） | **改动**：名字过滤下沉到 `lan` 分支（`if (virtual) continue`），`tailnet`（100.64/10）不再看网卡名；`verify_sync_merge.js` 新增 4 条网卡桩断言（Linux `tailscale0` + Windows `Tailscale` 两组）。**实测**：`verify_sync_merge.js` 130 通过 / 0 失败（原 126 + 4）；红检：临时换回 HEAD 版 `lan-info.js` 跑同套 128 通过 / 2 失败（两条 tailnet 断言红，已还原并核哈希）；本机真实网卡 `snapshot().tailnet` 修复前 `[]` → 修复后 `["100.75.87.5"]`；`verify_admin_gate` 111/0、`t14_access_control` 21/0、`verify_backup_schema_coverage` 8/0、`verify_harness_discipline` 71/0、`verify_inflight_baseline` 37/0、`gate.js --self` 2/2 全绿；`verify_rule_coverage` 7/8（已知 P3-16 A1 `nas-audit.js`，与本次无关）。**待跟**：`docs/mobile-sync-protocol.md` 第 39 行仍把 `tailscale` 写在排除网卡名单（该文件在别的会话在途修改，本轮未碰）；真机 NAS（Linux）上 `/devices/channel` 的 `addresses.tailnet` 待复验 |
