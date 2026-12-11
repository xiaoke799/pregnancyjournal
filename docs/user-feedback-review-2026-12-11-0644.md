# 用户反馈复核（2026-12-11 06:44）—— 三条反馈 + 日记宫格

> 触发：用户「检查完善一下用户反馈问题」。
> 本轮只做**代码复核与补漏 + 本地验证**；打包 / 按包重装 / 真机实测记 **Not run**（原因见 §5）。

## 1. 复核结论

反馈三件事 + 宫格缩图，主线实现都在，且本地护栏全绿。本轮复核又抓到 **4 个真实缺陷**（都是"用户会看到但自测看不到"那类），全部已修并补断言：

| # | 缺陷 | 用户会看到什么 | 修法 |
|---|---|---|---|
| 1 | HEIC 检查单的**展示名变盘名** | 同一个子项里，JPG 显示原名、HEIC 显示 `大排畸_20261211_IMG_1234_ab12cd34.jpg` —— 用户以为传错了文件 | 新增 `report-meta.displayNameAfterConvert()`：展示名只从上传原名推导、只换扩展名；本地上传与 NAS 导入两条 HEIC 路径都改用它 |
| 2 | 产检上传**只取 `files[0]`** | 手机相册一次勾 3 张检查单，只进库 1 张，零提示 | 两个入口都加 `multiple`，读侧 `Array.from(target.files)` 全收，逐张串行；按钮原地显示「上传中 2/3」；失败逐条列文件名与原因 |
| 3 | 相册**部分失败后无法原地重试** | 3 张里失败 1 张：对话框还开着，但「已选 0 个文件」，描述和标签也被清空 —— 得关框、重选、重填 | 失败的那几张留在 `uploadFiles` 里，描述/标签/日期一并保留；提示写明「再点一次上传只重试这几个」；只有全成功才清空并关框 |
| 4 | 相册**关框不清选择** | 取消后下次点「上传」，看到上次残留的「已选 3 个文件」，直接点上传就把旧文件重传一遍 | 加 `@after-leave="resetUploadForm"`，关框（含遮罩）即清选择与元信息 |

已确认**无需改**的部分（都已有护栏）：瓦片段零内联删除、删除只走预览弹窗二次确认、瓦片显示文件名；相册多选 + 自定义标签（库列 `tags` / 迁移 / 备份列白名单齐）；日记连续多图成组、单图不套宫格、隔文字不成组、点图看全图。

## 2. 数字

| 项 | 本轮 |
|---|---|
| `gate.js` | **71 / 71 套全绿 · 2947 项 · exit 0**（上一轮为 70/71 · 2916 · exit 1，唯一红灯「主题令牌体检」已被并发会话修掉） |
| `verify_user_feedback_038.js` | **95 通过 / 0 失败**（原 73 项，新增 U 段 22 项含 3 条反例） |
| `vue-tsc --noEmit` | 0 error |
| `e2e_heic` | 35 / 0（HEIC 转码链路未受影响） |
| `e2e_checkup_upload` | OK（自定义产检上传仍正常） |
| `verify_checkup_report_view` | 57 / 0 |
| `e2e_diary_image` | 15 / 0 |
| `verify_harness_discipline` | 61 / 0（1 项跳过：增量规则） |
| `lessons.js` | 47 硬化 / 59 观察 / 0 退役（新增 L-105 / L-106） |

## 3. 改动清单（不 bump 版本，仍 0.0.38）

- `app/server/node/services/report-meta.js` — 新增 `displayNameAfterConvert(originalName, newExt)`
- `app/server/node/routes/checkup.js` — 两处 HEIC 转码分支不再 `path.basename(reportPath)` 当展示名
- `frontend/src/views/CheckupScheduleView.vue` — `multiple` ×2、`uploadReportsSerial` 串行、`uploadBtnText` 在途文案、input 选完即清空
- `frontend/src/views/AlbumView.vue` — 失败文件保留可重试、失败不再清空描述/标签/日期、`resetUploadForm`
- `tools/verify/verify_user_feedback_038.js` — 73 → 95 项，新增 U 段（HEIC 展示名 7 项 / 产检多选 9 项 / 相册重试 3 项 + 反例）
- `LESSONS.md` — L-105（展示名 ≠ 盘名）、L-106（`multiple` 只在读侧取第一个 = 静默丢文件）

## 4. 本地产物

| 项 | 值 |
|---|---|
| `app/ui/index.html` | md5 `97d786f5e9bce037ecc6892ff0b77d5e` |
| 入口 chunk | `index-Cjx5PSDH.js`（468.99 kB） / `index-VsVZcPTX.js`（406.38 kB） |
| assets | 70 个（`prune-ui` 移出 47 个孤儿到 `.trash/ui-assets-20261211-064445/`） |
| 新鲜度 | `check_artifact_freshness --require` 三项全过（版本一致 / 晚于源码 / 由当前源码构建） |
| 包完整性 | `verify_fpk_integrity` 全过（checksums 20 项 0 不符 + 篡改反例判红） |

## 5. Not run 与补验条件

| 项 | 状态 | 补验条件 |
|---|---|---|
| 重打包（仍 0.0.38） | **Not run** | 夜间只读窗口（00:40—08:40）不打包；08:40 后首个轮次执行 |
| 按包重装 + 装机 md5 比对 | **Not run** | 同上 |
| 日记宫格真机效果（手机目验） | **Not run** | 装新包后在手机上开一条多图日记 + 一条单图日记 |
| 相册多选 + 自定义标签（真机） | **Not run** | 装包后：`PRAGMA table_info(pregnancy_photo)` 有 `tags`；多选 3 张 → 3 张都在；备份→恢复后标签不丢 |
| 产检瓦片点按不误删 | **Not run** | 装包后手机点瓦片只看预览；删除只在预览弹窗并且要确认 |
| 产检一次选多张（新行为） | **Not run** | 装包后手机相册勾 3 张，看「上传中 2/3」与 3 份都入库 |
| HEIC 检查单展示名 | **Not run** | 装包后传一张 HEIC 检查单，界面名字应为 `<原名>.jpg`（无随机后缀） |
| 备份→错码 403→对码 200 | **Not run** | 装包后按巡检脚本 `restore41.sh` 跑 |

## 6. 下一轮待办

1. 08:40 轮（只读）：只要 `gate` 与 22 接口无新红灯，就等 10:40 轮做完整闭环。
2. 重打包 → 上传覆盖 `/vol1/1000/pregnancyjournal_v0.0.38.fpk` → 按包重装 → 逐项补测 §5。
3. 并发会话提醒：`StatsView/{MetricCard,StatsPanel}.vue` 在 06:30 还有写入（现已被闸门判为绿），重打包前再确认一次它们没有新的未完成改动。
