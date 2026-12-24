# 定时全量备份（2026-12-23）

> 起因：用户反馈「前些天把硬盘搞崩了，修复回来之后 app 运行不起来了，能否出个定时备份功能？」
> 现状是：`db.js` 的 `runAutoBackup()` 只备 SQLite 单库到 `BACKUPS_DIR/backups/auto-<day>.db`
> （**同盘**、留 7 份、6 小时一次）；手动「立即备份」和「导出到指定位置」都要人去点。
> 盘坏时同盘备份一起没 —— 所以这轮加的是「**按频率把完整备份写到用户指定的目录**」。

## 用户看到的（设置页 → 数据备份与恢复 → 定时备份）

- **开关**（默认关）、**频率**（每天 / 每周 / 每 N 天，N ∈ 2–30）、**时间**（默认 03:30，HH:MM）、
  **目标目录**（空 = 默认备份落点；或从「已授权目录」里点选；或手填路径后点「检查并使用」）、
  **保留份数**（默认 3，1–10）。显示 **下次自动备份** 与 **上次结果**（成功/失败、时间、手动/到点、消息）。
- **立即执行一次**：不看开关、不看时间，按当前已保存的配置跑一次（用于第一次验证落点写不写得进）。
- **同盘提醒**：
  - `same_disk === true` → 黄条「目标目录和当前数据在同一个存储空间上：硬盘坏了照样一起没……请换到另一块硬盘 / 另一个存储卷」；
  - `same_disk === false` → 绿条「不在同一个存储空间，能防硬盘损坏」；
  - `same_disk === null`（判断不了）→ **不提示**（绝不把「不知道」说成「安全」）。
  - 换了目录还没保存时，前端调 `GET /backup/schedule?preview=1&dir=…` 只做体检，不落盘。
- 未授权目录：保存即拒绝（`code:1003`）并引导去「飞牛应用中心 → 孕程记 → 设置 → 授权目录」添加。

## 口径（已实现 + 有护栏）

| 主题 | 口径 |
|---|---|
| 备份内容 | 与手动 `POST /backup` 同一套 `runFullBackup()`：全表数据 + 相册/视频 + 检查单原件 + `WRITABLE_CONFIG_FILES` 配置（含 `backup_schedule.json`） |
| 落点目录名 | `backup_sched_YYYY-MM-DDTHH-mm-ss`（前缀 `backup_` ⇒ `/export/backups` 列表与 `/restore-latest` 天然认得） |
| 权限 | 与「立即备份」同档：`verifyAuth`，不锁管理员（见 `docs/operations-policy.md` §2：备份/导出是全家日常功能） |
| 配置与状态 | `DATA_DIR/backup_schedule.json`：`{ version:1, config, state }`，写盘 = 临时文件 + rename + `0600`；文件坏 → 回落默认 + `store_error`，可保存覆盖 |
| 调度 | `server.js` 启动 `setInterval(60s).unref()`（`PJ_SCHED_BACKUP_TICK_MS` 可覆盖，`0`=关自动 tick）；`services/backup-schedule.js` 的 `tickScheduledBackup()` 带重入闸，绝不向上抛 |
| 到点判定 | `enabled && 今天未尝试(last_attempt_day !== 今天) && 当前 ≥ 时间 && 今日计划时刻 > anchor_at`；daily 到点即跑 / weekly 星期几匹配（1=周一…7=周日）/ every_n_days 距上次成功（无则锚点日）≥ N 天 |
| 当天刚开且已过点 | 不立刻补跑，顺延到下一个计划时刻（`anchor_at` 兜底） |
| 锚点重置 | 只有「由关到开 / frequency·time·weekday·every_days 变化 / anchor 为空」才重置；只改保留份数或目录不重拨「每 N 天」 |
| 互斥 | 与手动备份 / 恢复共用同一把闸（`_acquireDestructiveGate` / `_releaseDestructiveGate`）；撞上进行中的任务 → 不写 `last_attempt_day`、下一分钟再试（`retryLater`） |
| 保留清理 | 只删 `backup_sched_*` 里最旧的（名字字典序 = 时间序），**绝不碰**手动 `backup_*`、`auto-*.db` 与其它目录 |
| 失败 | 只 `log.warn` + 写 `state.last_result{ok:false,code,message}`；HTTP 立即返回非 0 code；服务、健康检查、业务照常 |
| 配置损坏 / 写盘失败 | `execute()` 读盘失败按默认配置继续并记告警；`updateState` 写盘失败只记告警不抛 |

## 接口

- `GET  /api/v1/backup/schedule` → `{ config, state, store_error, next_run_at, due_now, server_now, target_base, target_is_default, target_allowed, same_disk }`
  - `?preview=1&dir=<路径>`：只体检该目录（`dir` 为空 = 默认落点），不改配置。
- `PUT  /api/v1/backup/schedule` body `{ enabled, frequency, weekday, every_days, time, dir, keep }`
  - 校验失败 / 目录不在 `_exportAllowedRoots()` → `code:1003`，不落盘。
  - 成功返回与 GET 同形（含体检字段）。
- `POST /api/v1/backup/schedule/run-now` → 成功 `{code:0, data:<备份结果>, message}`；失败 `{code:非0, data:null, message}`。
  - 前端 `runBackupScheduleNow` 带 `timeout: LONG_TASK_TIMEOUT`（完整备份可能几分钟），
    `middleware/long-task-keepalive.js` 名单已加 `backup/schedule/run-now`（网关不 504）。

## 代码落点

- `app/server/node/routes/export.js`：`runFullBackup(rawDir, opts)`（抽出原 `POST /backup` 主体，`opts.prefix` 默认 `backup_`、定时传 `backup_sched_`）、`runScheduledBackupOnce(rawDir)`、`_acquireDestructiveGate/_releaseDestructiveGate`、`_sameStorageSpace/_deviceIdOf/inspectBackupTarget`、三条 `/backup/schedule*` 路由。
- `app/server/node/services/backup-schedule.js`：配置/状态读写、`isDue`/`nextRunAt`、`pruneOldScheduled`、`execute`/`runNow`/`tickScheduledBackup`/`startTimer`/`stopTimer`。
- `app/server/node/server.js`：listen 后 `require('./services/backup-schedule').startTimer()`（失败只 warn）。
- `frontend/src/api/export.ts`：`BackupScheduleConfig` 类型 + `getBackupSchedule(dir?, preview?)` / `saveBackupSchedule` / `runBackupScheduleNow`。
- `frontend/src/views/SettingsView.vue`：「定时备份」卡片（模板 + 脚本 + `.schedule-*` 样式）。
- 护栏：`tools/verify/e2e_backup_schedule.js`（接入 `rules.js` 的 `backup-restore` 规则、`run_all_suites.js`）。

## 已知边界（别当 Bug 报）

- `same_disk` 比较的是「设备号（dev）」：**同一块物理盘上的多个分区 / 挂载点**可能被判为不同 dev，
  这时提示「不在同一个存储空间」只是不完整、不是误报「安全」；反过来同 dev 一定是同一存储空间。
- 定时备份**不是版本历史**：保留份数用完就删最旧的；想长期留档请把目标目录选到另一块盘 / 外接存储，并自行做异地备份。
- 备份期间服务被停掉 → 该次没跑；下次 tick 时若还是「今天未尝试且已到点」会补跑（同一天只成功/尝试一次）。
- 定时任务只认「本地时区」的日期与时刻（`dateStr` / `parseHM` 全用本地时间，不用 `toISOString` 取日期）。