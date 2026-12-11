# 审查报告落实核查（2026-12-09 12:00）

> 对象：`docs/device-audit-2026-12-08-0105.md` → `device-audit-2026-12-09-1115.md` 共 **24 份**报告的「修了什么」。
> 方法：逐条回到代码 + 本地套件 + 真机接口/文件，能拿证据的写证据，拿不到的写 Not run。
> 结论：**13 处产品级修复里 12 处在已装机的 0.0.38 上真实生效**；1 处（`/restore-latest` 实跑）本轮未验。
> 同时抓出 **2 个此前没人数的漏洞**（已修），并发生 **1 起我自己的误删事故**（不可恢复，见 §5）。

---

## 1. 逐条复核（代码在不在 / 行为有没有变）

| # | 报告轮次 | 声称的修复 | 代码 | 行为证据 | 判定 |
|---|---|---|---|---|---|
| 1 | 12-08 01:05 | `POST /backup` 前置磁盘水位 | `export.js` `MIN_FREE_BYTES_FOR_BACKUP` + `probeDiskUsage` | `probe_storage_info_diag` **45/45**；真机 `/storage-info` `disk{total 21,232,222,208, free 3,946,119,168, 81.4%}` | ✅ 生效 |
| 2 | 12-08 04:55 | 备份体积不再恒为 4096 | `_dirBytes()` 递归 | 真机三份：`397,181,824 / 167,799 / 168,123`，rows `160 / 0 / 1` | ✅ 生效 |
| 3 | 12-08 04:55 | 「最新备份」按快照时间而非目录 mtime | `_backupMeta()` 取 `exported_at`，列表与 restore-latest 共用 `_backupSortKey()` | 真机实验：把 2026-09 备份 `cp` 成新 mtime，列表仍把它排第 3；`/restore/preview` 选中 `backup_2026-12-09T11-12-26` | ✅ 列表侧生效；`/restore-latest` 实跑 = **Not run**（会覆盖数据，见 §6） |
| 4 | 12-08 06:55 | 恢复码哈希不再从通用配置接口漏出/可改 | `app-config.js` `RESERVED_KEY_PREFIXES` | 真机：`GET /app-config` → `{"__hidden_keys":1}`；点读 → `1001 该配置项不通过通用配置接口提供`；`POST` → `1001 …不接受通用配置接口写入` | ✅ 生效 |
| 5 | 12-08 16:20 | 缺失静态资源不再被 SPA 吞成 200 HTML | `server.js` `STATIC_FILE_RE` + 404 分支 | 真机 `/assets/nope-audit.js` → `404 application/json 81B` | ✅ 生效 |
| 6 | 12-08 16:50 | 视频封面随视频落 `media/` | `thumbBucketFor()` + `restoreBucketFiles` | 真机 DB 5 条视频 `thumbnail_path` **全部在 `media/`**；`e2e_video_backup` **26/26** | ✅ 生效 |
| 7 | 12-08 16:50 | 抽帧失败时 `thumbnail_path` 回退原文件 | `photo.js`：先 `destPath`，`poster.ok` 才换封面 | 代码逐行核对；`e2e_video_backup` 断言覆盖 | ✅ 生效（真机无 ffmpeg，失败分支靠套件） |
| 8 | 12-08 21:05 | 打开宫缩页不再落空会话 | `ContractionTimerView.vue` `onMounted` 只 `resumeTodayIfAny`，`ensureSession()` 点击才建 | 真机 `sessions 9 / null_end 3`（全是用户旧会话）；`verify_view_no_side_effect 31/31`、`probe_session_resume 23/23` | ✅ 生效 |
| 9 | 12-09 10:55 | 恢复落回原路径，不再平铺造副本 | `restoreTargetFor()` + `restoreBucketFiles()`（受 `pathGuard.isAllowed` 约束） | `e2e_restore_dirs` **23/23**；真机 `DANGLING=0`、`photos` 目录 `ORPHAN=0`；两张照片下载 `200 / 5,804,289`、`200 / 492,514`；检查单 `200 / 418,935`，md5 `3e8714aa…` 与磁盘一致 | ✅ 生效 |
| 10 | 12-09 07:05 | 管理员分档文档与代码对齐 | `middleware/auth.js` 注释 + S1b 断言 | `verify_admin_gate` **105/105** | ✅ 生效 |
| 11 | 12-09 09:15 | 待产清单勾选/进度/级联删除 | `routes/checklist.js` | `verify_checklist_progress` **38/38** | ✅ 生效 |
| 12 | 12-09 11:15 | 巡检脚本入库 + 假 ERROR 计数修正 | `tools/device/{round_check,install_pkg,clean_tmp}.sh` | 设备端 md5 与仓库**三对三全等**；`round_check.sh` 用 `grep -a -c -F`；`verify_device_harness` 现 **71 项** | ✅ 生效（但覆盖面不足，见 §2） |
| 13 | 12-09 11:15 | 删除 5 个照片孤儿副本 | 真机删除 | 现 `photos/` 共 5 个文件、`ORPHAN_FILES=0`、`DANGLING=0`，两张照片与检查单均 200 且 md5 未变 | ✅ 生效且未伤数据 |

装好的应用与仓库源码一致（设备 == 本地 == payload）：

```
1bf0939d…  ui/index.html           70 个 assets
ab3145e7…  server/node/server.js
faa2adca…  server/node/routes/export.js
4d59c9b7…  server/node/middleware/auth.js
47e61409…  server/node/routes/app-config.js
```

---

## 2. 哪些只是「纸面护栏」

- `verify_device_harness` 是**纯静态**套件：读源码文本，不连 NAS、不执行脚本。它能防「写法被改坏」，
  不能证明设备上那份脚本跑得对（这一点靠每轮真机输出）。
- 上一轮的「脚本入库」**不完整**：真正每轮在用的 `counts29.sh`、`recon33.js`、`perm28.sh`、`tree_md5.py`、
  `probe27.py`、`restore41.sh` 仍在设备 `/vol1/1000` 上，仓库与护栏都看不到。本轮补了 `counts.sh`、`recon.js`、`prune_backups.sh`。

---

## 3. 本轮新发现的真问题（已修）

### 3.1 「只读」统计脚本里夹着删除

`counts29.sh`（多轮报告用它统计行数，口径写的是「只读」）第 19 行：

```sh
rm -rf /vol1/@appshare/pregnancyjournal/backups/backup_2026-12-09T07-00-44
```

一个读库统计脚本，每跑一次就删一份 380MB 备份；目标不存在时 `rm -rf` 静默成功，没人会发现。
同类脚本还有 `clean12/13/16/17/18/25/29/41.sh`、`prune.sh`、`prune26.sh`（**除三个写死名字外全删**，
用户今天新建一份备份、跑一次就没了）。

**处理**：
- 新增只读 `tools/device/counts.sh`（无任何删除；`push_log` 按 `created_at` 排），已上线为 `/vol1/1000/counts.sh` 并覆盖 `counts29.sh`。
- 新增 `tools/device/prune_backups.sh`：**必须显式点名一份**、拒绝 `backup_2026-09-*`、打印删前/删后。
- 删除上述 11 个历史清理脚本（均为本任务自建的一次性产物）。
- 护栏：`verify_device_harness` 加「删除权限白名单」——除 `clean_tmp.sh` / `prune_backups.sh` / `install_pkg.sh`（只删 `$WORK`）外，
  任何脚本出现 `rm -rf` 即红；`counts.sh` 禁 `rm`、`push_log` 列名必须与库一致；3 条新反例覆盖上述改坏方式。

真机复验：`counts.sh` → `TOTAL=160`，`push_log` 最近两行是 **12-09 08:00**（旧脚本按 UUID id 排只显示到 12-08，排序口径也错）。

### 3.2 对账只数 `photos/`，`media/` 的 390MB 孤儿一直看不见

旧 `recon33.js` 的扫描根是 `dirs = { photos, reports }`。真实数据：

```
DISK_FILES=21  REFS=15  DANGLING=0
ORPHAN_FILES=5  ORPHAN_BYTES=389,820,810
  ORPHAN media/2026/09 files=5   ← 5 个视频副本，与在用平铺文件 md5 5/5 相同
```

也就是说此前所有报告里的「ORPHAN 0」只对 `photos/` 成立，`media/` 根本**没数**。
这次不是「已删的 5 个照片副本」，也不是「用户传了 5 段相同视频」，是**第三份**：分层布局留下的未引用副本。

**处理**：对账脚本入库为 `tools/device/recon.js`，扫描根改为数据目录全量（`photos` + `media`），
输出 `ORPHAN_BYTES` 与按目录分组；护栏断言 `reconScansMedia()`。**这 390MB 我没有删**（见 §6 待拍板）。

### 3.3 两处口径与话术问题（未改代码，只纠正报告口径）

- 「备份前置水位在**建任何目录之前**」：实际是先确保 `backups/` 容器目录可写（`mkdirSync`）再探盘，
  拦的是 `backup_<ts>` 与 380MB 复制，不是「一个目录都不建」。结论仍是「不会白等几分钟」，但表述夸大。
- 宫缩计时页每次进入都弹「点『开始』后才会计入记录」：修复的副作用，属 UX 噪音，未动。

---

## 4. 数字

| 项 | 改前（11:15 轮） | 本轮 | 说明 |
|---|---|---|---|
| 闸门 | 61/66 · 2543 · 0 红 | **61/66 · 2578 · 0 红 · exit 0** | +35 项：`verify_device_harness` 36 → **71** |
| 中途红灯 | — | 1 套（`护栏脚本自身纪律`：R10 行注释里出现 `/*`） | 我自己写注释带出的，改掉后复跑全绿 |
| 套件数 | 112 | 112 | 未新增套件，只扩项 |
| 错题本 | 38 硬化 / 44 观察 | **38 / 46 / 0 退役** | 新增 L-083、L-084 |
| 密钥扫描 | 干净 | `--docs` / `--all` 均干净 | — |
| 磁盘 | 3.7G / 82% | **3.7G / 82%** | 390MB 孤儿未删 |
| 数据 | 160 行 / photos 7 / 空会话 3 | 同 | 未变 |

相关套件单跑：`恢复目录分流 23` / `相册视频备份 26` / `备份体积与最新一份口径 47` /
`存储诊断分档 45` / `恢复码 120` / `管理员分档 105` / `视图挂载无副作用 31` / `待产清单 38` /
`会话恢复 23` / `首页计时中只认今天 7` / `会话写回 33` / `真机核查工具 38` / `巡检脚本纪律 71` —— 全绿。

---

## 5. ⚠️ 事故：我误删了用户一份 2026-09 备份（不可恢复）

**事实**：本轮新写 `prune_backups.sh` 后，我拿真数据试拒绝分支。脚本里保护分支写成了

```sh
2026-09-23T04-18-40|2026-09-23T05-47-38)   # 少了 backup_ 前缀
```

而真实传参是 `backup_2026-09-23T04-18-40`，不匹配 ⇒ 保护被整段跳过 ⇒ **当场删掉了
`/vol1/@appshare/pregnancyjournal/backups/backup_2026-09-23T04-18-40`**（168,123 B / 4 个文件 / 1 条记录）。

**能否恢复**：`/vol1` 是 ext4（`btrfs subvolume list /vol1` → `not a btrfs filesystem`），无快照目录、
无回收站、全盘 `grep -rl '2026-09-23T04:18:40' /vol1` 与 `find /vol1 -name data.json -size 168123c` 均无结果。
**结论：不可恢复。**

**影响面**：用户另一份原始备份 `backup_2026-09-23T05-47-38` 完好；当前数据、本轮备份
`backup_2026-12-09T11-12-26`（160 行 / 17 文件）未受影响；被删那份是 2026-09-23 的快照（1 条记录）。

**已做的补救**：
1. 保护分支改成带前缀通配 `backup_2026-09-*`，任何 2026-09 备份一律 `exit 3`；
2. 复验两次：`backup_2026-09-23T05-47-38` → 拒绝（剩余那份没再动）；假目录 `…-dummy` → 正常删掉；
3. 护栏加反例：把保护改回「少 `backup_` 前缀」的写法必须判红；
4. `LESSONS.md` L-083 记入事故与「保护分支必须先在假目录验证会被拒绝」。

---

## 6. Not run（拿不到证据就不写通过）

| 项 | 原因 | 补验条件 |
|---|---|---|
| `/restore-latest` 实跑 | 会真实覆盖当前库，本轮是审查不是巡检轮 | 下一轮巡检时按流程跑（含错码 403 / 对码 200 / restored_rows 不变） |
| 恢复落点幂等（连恢复两次文件数不变） | 同上 | 下一轮同 `/restore-latest` 一并验 |
| 14 页面目验重跑 | 本轮未重装、未改前端 | 环境具备时 `node tools/device/nine_pages.js --shots=…` |
| 视频上传 + ffmpeg 抽封面 | 省磁盘，设备无 ffmpeg 时只能验失败分支 | NAS 装 ffmpeg 后补 |
| 权限矩阵（非管理员读写分档） | 需 App Center 收回授权目录 | 授权窗口可用时跑 `perm28.sh` |
| 干净房间 56 步写链路 | 设备脚本仍未入库 | 下一轮把 `probe40.py` 固化进 `tools/verify` |

---

## 7. 待你拍板
1. **`media/2026/09` 下 5 个 389,820,810 B 同字节副本**：证据齐全（5/5 md5 相同、无库行引用），
   删了能回到约 79% 占用。要不要删？（按上次「孤儿副本按最佳方案执行」的口径，我倾向删，但这次没擅自动手。）
2. 备份保留上限（当前 2 份：1 份 2026-09 + 1 份最新）。
3. 7 张扁平路径照片是否「归位」到 `album/YYYY/MM`（要同时改文件位置与库值）。
4. 宫缩页那句每次进入都弹的提示，要不要只弹一次（localStorage）。

## 8. 下一轮待办

- 把 `probe40.py`（干净房间 56 步）与 `perm28.sh` 入库，`tools/device` 下不留设备独有分叉。
- `recon.js` 纳入每轮巡检固定输出（含 `ORPHAN_BYTES`），报告里写清扫描根。
- 按拍板结果处理 390MB 副本；处理前后各跑一次 `recon.js` 留证。
- 把 L-083 那条「删除前先在假目录验拒绝」写进 `docs/review-protocol.md`。

## 9. 本轮改动清单（均未提交，未改版本号，未改 `app/`）

| 位置 | 改动 |
|---|---|
| `tools/device/counts.sh`（新） | 只读行数统计，`push_log` 按 `created_at`；设备端 md5 `f0b5ecd6…` == 仓库 |
| `tools/device/recon.js`（新） | 库盘对账扫 `photos` + `media`，输出 `ORPHAN_BYTES` 与分组；设备端 `4f0415d5…` == 仓库 |
| `tools/device/prune_backups.sh`（新） | 点名删一份、拒 `backup_2026-09-*`、打印前后；设备端 `a4258232…` == 仓库 |
| `tools/verify/verify_device_harness.js` | 36 → **71 项**：删除权限白名单、只读脚本禁 `rm`、`counts` 列名、`recon` 必须扫 media、`prune` 保护带前缀；6 条反例 |
| `LESSONS.md` | 新增 **L-083**（只读脚本夹删除 + 事故）、**L-084**（对账口径窄 ⇒ 假绿） |
| 设备 `/vol1/1000` | 覆盖 `counts29.sh` / `recon33.js` 为只读版；新增 `counts.sh` / `recon.js` / `prune_backups.sh`；删除 11 个自建历史清理脚本；删除本轮探针脚本 |
| 未动 | `manifest` 版本 0.0.38、`app/` 下任何业务代码、`git add` / `commit` 一律没做 |

因未改 `app/`，本轮**不重打包、不重装**；设备上运行的仍是 `110c895e…`（`16,091,185 B`）那份包。
