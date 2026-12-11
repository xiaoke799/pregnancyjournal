# 孕程记 FPK 打包 & 部署说明

> **2026-10-16 改写**：本文件此前停留在 2026-09 之前的「3867 端口 + fnpack 手动打包」时代，
> 多处与现状矛盾（见文末「历史问题存档」）。现行内容以 `build.ps1` 与 `manifest` 为权威。

## 1. 现行打包流程（唯一入口 = `build.ps1`）

```bash
# 在仓库根目录执行
pwsh -File build.ps1
```

**发版实测顺序**（错一步就出「新号旧货」）：

1. 改 `manifest` 的 `version` / `sub_version` / `changelog`（**唯一真源**，sub_version 必须 3 段式）
2. `cd frontend && npm run build`（版本号被 `vite.config.ts` 的 define 烤进产物，**不重建 ⇒ 包里还是旧版本号**，此坑踩过 2 次）
3. 核验产物里带新版本号
4. 提交（工作区必须干净，见闸门）
5. `pwsh -File build.ps1`

### 版本号同步清单（8 处）

| # | 位置 | 校验方 |
|---|---|---|
| 1 | `manifest`（version + sub_version + changelog） | Step1 |
| 2 | `app/server/node/config.js` `APP_VERSION` | Step1 |
| 3 | `build.ps1` `$Version` | Step1 |
| 4 | `CHANGELOG.md` | Step1 |
| 5 | `README.md` | Step1 |
| 6 | `frontend/package.json` | `tools/verify/verify_pkg_versions.js`（Step1 fail-closed 调它） |
| 7 | `app/server/node/package.json` | 同上 |
| 8 | `app/server/node/package-lock.json`（顶层 + `packages[""]`） | 同上 |

### build.ps1 七步与发布闸门

| 步骤 | 内容 |
|---|---|
| Step 1 | 源码完整性 + **版本号一致性闸门**（8 处上表全查；前端产物必须真的带版本号；changelog 必须与本版同步） |
| Step 1.5 | 清理 `app/ui/assets` 冗余产物（依赖图驱动；**正则修不好时 fail-closed 拒打包**，不准靠 `-Force` 硬过） |
| Step 2 | 安装生产依赖（`npm install --omit=dev`） |
| Step 3 | 规范 `cmd/` 脚本编码（无 BOM、LF）+ 同步 `app/cmd` 副本 |
| Step 4 | 组装干净 stage 目录 |
| Step 5 | `fnpack_tool.exe` 打包 |
| Step 5.5 | 补包内脚本执行位（`cmd/main` 必须 `-rwxr-xr-x`） |
| Step 6 | **解包验证**：结构逐名比对 + 引用闭合 |

**两道人工闸门**（上线前检查 #6 补）：
- 工作区脏（有未提交改动）**拒绝打包**，`-AllowDirty` 放行；
- 同名版本 fpk 已存在**拒绝覆盖**，`-Force` 放行。

> fnpack 工具：仓库根 `fnpack_tool.exe`（**v1.3.4**，2026-12-05 从 v1.2.0 升级；
> 该二进制被 gitignore，升级后需同步更新本机文件）。
> 历史坑：用 `bsdtar`/GNU tar 手动打 tar.gz 会报「应用包不符合系统要求 (code 10111)」。

**签名（官方 2026-11-19 起强制，2026-12-05 接入）**：
- 官方要求：上架包必须签名；`fnpack build --nosign` 只能本地调试 / 手动安装。
- `build.ps1` **默认签名**（用已导入的开发者证书；证书未配置直接 fail-closed，
  并打印 `fnpack cert status` 提示）；显式 `-NoSign` 才生成未签名包，
  产物名带 `.nosign` 后缀防误传。
- 证书材料（私钥 `*.key` / 证书 `*.crt`）**不入库、不放项目目录**，由 fnpack 存在本机证书库。
  🔴 发版时能传什么 / 不能传什么（私钥、CSR、证书、旧包、nosign 包各自去向）
  见 `docs/review-protocol.md` §八「发版 / 上架准入清单」；上传前必跑
  `node tools/verify/verify_fpk_integrity.js`。
  首次：`fnpack cert import -key <key> -crt <crt>`，用 `fnpack cert status` 查状态。
  申请流程见 `fnnas-docs-main/docs/quick-started/app-signing.md`（本地飞牛官方文档副本）。
- ✅ 2026-12-05 已导入开发者证书（fnOS App Center CA 签发，有效期至 2027-12-05）：
  直接跑 `pwsh -File build.ps1` 即产出签名包；本地调试才用 `pwsh -File build.ps1 -NoSign`。
  证书由 fnpack 存在本机证书库（`fnpack cert status` 可查），不入库。
  验签痕迹：签名包内有 `META-INF/signature.json`（RSA-SHA256）+ `META-INF/developer.crt`，
  `-NoSign` 包没有这两项。
- 🔴 **签名后绝不能再改包内容**（2026-12-05 上传被拒根因）：`fix_fpk_modes.js` 会重压
  `app.tgz` 却不更新 `META-INF/checksums.json`（也不会重新签名）⇒ 清单与包内实际内容
  不符，开发者中心报「应用包格式或签名校验失败」。`build.ps1` Step 5.5 现**默认跳过**，
  仅显式 `-FixModes` 才启用（只用于 `--nosign` 本地调试包）；Step 6 的执行位检查同样
  只在 `-FixModes` 时生效。fnOS 设备实测会自行补 755。
  验包方法：解包后逐项比对 `checksums.json` 与实际文件哈希，必须 **0 处不一致**。

## 2. 现行部署架构（统一网关，非独立端口）

- **前端不走 TCP 端口**：`app/ui/config` 是 `gatewaySocket: app.sock` + `gatewayPrefix: /app/pregnancyjournal`；
  后端 `server.js` 监听 **Unix Socket**（`FNOS_SOCKET_PATH` 指定），由飞牛网关转发。
- 🔴 **不再有 CGI 入口**：`app/ui/index.cgi` 已于 2026-12-11 移除。官方 2026-12-02 起
  不再提供 index.cgi 方案（静态页面与系统域名访问统一走网关），本应用只有网关一条入口。
  构建 Step 6 有反向断言：包里再出现 `ui/index.cgi` 直接打包失败。历史存档见文末②。
- 鉴权：飞牛网关在转发前校验 NAS 登录态，注入 `X-Trim-Userid` / `X-Trim-Isadmin` / `X-Trim-Username`；
  应用内 `middleware/auth.js` 缺头即 401（dev 模式 fallback）。
- **不做用户隔离**（2026-10-14 定）：家庭共用是既定设计，`allUsers: true`；
  破坏性/管理操作已限 `x-trim-isadmin`（删数据、改推送配置、导出/备份/恢复、看日志）。
- ⚠️ **不要把 NAS/应用暴露公网**（端口转发/内网穿透/DDNS）—— 孕期照片+产检报告等于公开。

## 3. manifest 现行关键字段

| 字段 | 现行值 | 说明 |
|---|---|---|
| `platform` | `all` | ~~`arch`~~ 已废弃；x86/ARM64 双架构 |
| `install_dep_apps` | `nodejs_v22` | 不是 nodejs_v24 |
| `disable_authorization_path` | `false` | 只管「设置页是否显示授权目录」，**与登录鉴权无关**；公网访问相关旧结论已作废（见存档②） |
| `checkport` | `false` | 不检查端口占用 |
| `ctl_stop` | `true` | 停止走优雅退出（SIGTERM → 落盘后退出） |
| `os_min_version` | `1.1.3100` | |
| `desktop_uidir` | `ui` | 运行时静态目录 = `${TRIM_APPDEST}/ui`（来自 `app.tgz:ui`，即 `app/ui`） |

上架物料约束：`desc` 单行且不含 `;` `#` `"`；`changelog` 纯文本；**改后必须重新打包**。

`changelog` 是**用户在应用中心看到的更新说明**，官方 manifest 文档要求「保持简洁，并面向用户表达」：
写用户能感知的变化（更安全 / 修好了什么 / 快了什么），不写实现（socket 权限位、CORS、退避公式、回归套件数），
**不写「包含 x.y.z 及此前的全部更新」这种累积段**（应用中心按版本展示，累积段只会把本版变化埋掉）。
工程细节留在 `CHANGELOG.md`。口径由 `tools/verify/verify_pkg_versions.js` 卡三条：含 `V<version>`、≤ 400 字符、无累积段。

## 4. 现行目录结构

```
pregnancy-journal/（仓库根 = 打包根）
├── manifest                  # 应用清单（根目录，版本唯一真源）
├── ICON.PNG / ICON_256.PNG   # 图标（根目录）
├── LICENSE                   # 协议（根目录）
├── build.ps1                 # 一键打包脚本（唯一入口）
├── fnpack_tool.exe           # 飞牛官方打包工具
├── app/
│   ├── server/node/          # Node.js 后端代码（package.json/lock 版本同步见上表）
│   ├── ui/                   # 前端构建产物 + config + assets（gitignore，构建生成）
│   └── cmd/                  # cmd/ 的构建期副本（由 build.ps1 Step3 同步，改根 cmd/ 即可）
├── cmd/                      # 9 个生命周期脚本（main/install_*/uninstall_*/upgrade_*/config_*）
├── config/                   # privilege, resource
├── wizard/                   # 安装/卸载/升级/配置向导
├── frontend/                 # 前端源码（Vue3 + TS + Vite + Naive UI）
├── tools/verify/             # 回归与核查套件（99 套，入口 run_all_suites.js；项数随版本变化，不在此写死）
└── data/                     # 本地开发库（gitignore，不进包）
```

**注意**：
- `cmd/` 在**根目录**（`app/cmd/` 是副本，两处都要对——改根 `cmd/` 后由 Step3 同步，或手动同步）。
- ~~`app/www/`~~ 已不存在（历史死重，已删）。
- 升级抢救：`cmd/upgrade_init` 是唯一钩子；`uninstall_init` **从不删用户数据**。
- 升级前数据库快照：`upgrade_init` 会把 `${TRIM_PKGVAR}/data/*.db` 复制到
  `data/backups/pre-upgrade-v<旧版本>-<库名>-<时间>.db`（只复制、不动原库，保留最近 5 个）。
  用途：结构迁移失败时的「升级前」回退点；它**不替代**用户手动备份。
- 备份可信三件套：**写后自检**（`probeDbFile`，坏文件删除并报错）、**恢复前预检**
  （坏备份不覆盖当前库）、**启动回退逐个探活**（最新备份坏了会自动跳过、继续找更早的）。
  库与备份文件权限收紧为 600；启动时清理 `.tmp` / `.tmp-async` 残留。
  回滚副本 `pre_restore_*` 只留最近 5 份；恢复接口有并发闸门（同时点第二次会被拒绝）。
- 落盘失败**指数退避**（5s→10s→20s→30s）：磁盘满时按 5ms 重试会不停写 error 日志、
  而日志在同一块盘上 ⇒ 自己加速写满。只有「快照过期」才立即重取。
- 存储迁移标记只在**复制 0 失败且路径改写成功**时落盘（`storage-migrate.js`）。
  半迁移落标记 = 下次永远跳过 ⇒ 没搬过去的照片永久停在安装目录。
  卸载「删除数据」先验 `TRIM_PKGVAR` 非空且含应用名，异常路径拒绝删除。
  日志目录 700 / 文件 600（含健康摘要与文件路径）。
- 隐私文件权限：数据库/备份/日志之外，**用户产出的媒体**（相册原图、HEIC 转码、
  缩略图、产检照片与报告、日记插图）落盘后一律 600。
- `/api/health` 分级：匿名只回 `status/version/uptime`；`pid`、路由数、库错误里的
  本机路径只给已认证请求（网关注入 `X-Trim-Userid`）。
- **`/storage-info` 的诊断分档**（2026-12-07）：排查区 `_buildDiagnostics()` 会回
  `pid/uid/gid`、Node 版本、**全部 `TRIM_*` 环境变量原始值**、应用安装目录与共享目录的
  文件名列表、网关注入的授权路径。它原先既没挂 `verifyAuth`、也不在鉴权分档注释里，
  任何已登录的家庭成员都能取到一份完整的运行环境指纹 —— 与上面 `/api/health` 的
  「匿名只回最小集」自相矛盾。现改为：路由挂 `verifyAuth`，`diag` 由
  `_canSeeDiagnostics(req)` 分档（dev 放行 / fnos 仅 `is_admin === 'true'`），
  普通成员回 `null`；前端本来就是 `v-if="diag"`，排查区自动收起，
  默认备份落点 / 授权目录 / 手动目录 / 授权开关四个日常字段一个不少。
  护栏 `probe_storage_info_diag.js` 27/0：6 条静态契约逐条反例 + fnos 真服务三种身份
  （匿名 401 / 普通成员响应体搜不到任何指纹 / 管理员 diag 完整）；
  Break Check：改回 `diag: _buildDiagnostics()` ⇒ 22/5，普通成员 9 类指纹全部泄露。
- **长任务的超时口径统一**（2026-12-06，2026-12-11 随 CGI 下线修订）：按孕周分册导出实测
  45 张/368MB 约 250s，备份/恢复逐表逐文件只会更慢，而前端 `api/client.ts` 默认 30s。
  超时**不等于服务端失败**：axios 先放弃，后端仍在生成，用户看到「备份失败」再点一次
  `/restore-latest` 就是并发整库覆盖。现改为只给 `/backup`·`/restore`·`/restore-latest`
  显式带 `LONG_TASK_TIMEOUT=600000`（600s），普通请求仍 30s；
  网关 300s 读超时由 `middleware/long-task-keepalive.js` 心跳（20s 一次、接管 `res.json`）顶住；
  `client.ts` 把 `ECONNABORTED` 翻成「服务端可能仍在处理，请勿重复操作」。
  护栏 `probe_long_task_timeouts.js`（数值真解析 + 逐条反例 + 真起 express 验心跳 + CGI 入口反向断言）。
  ⚠️ 网关 300s 这个值取自 fnOS 系统 nginx 配置，属 **Not run**（本机无法验证），真机需确认。
- **分册导出的断连收手**（2026-12-06）：按孕周分册是**逐本生成**的长任务，
  只在 `res.on('close')` 里删临时目录是不够的 —— 客户端取消下载后，服务端仍会把
  剩下 N-1 本册渲染完（45 张/15 册约 250s），反复「点导出再取消」就是 CPU 放大器；
  而且正在写的流没关时 Windows 上 `rmSync` 会失败，留下临时目录残骸，
  日志里还会出现 `Cannot call writev after a stream was destroyed` 被记成 ERROR。
  现改为三件套：close 时 `!res.writableFinished` 才置 `aborted`（正常完成不误判）、
  先 `destroy()` 正在写的流再删目录、生成循环每本开头查 `aborted` 并
  `archive.abort()` + `return`；catch 里 `aborted` 直接返回并打一条
  「客户端已断开，停止生成剩余分册」的可观测日志（断连不记成导出失败）。
  护栏 `probe_export_abort.js`：静态契约逐条反例 + 真子进程「收到响应头即断开」，
  用 preload 数 `fs.createWriteStream` 实际开了几本册；恢复旧行为后
  动态三条断言（停止日志 / 不记失败 / 无流已销毁噪音）同时变红。
- **WebSocket 通道的进程级硬化**（2026-12-06）：`websocket.js` 的 `upgrade` 与
  `message` 不经过 Express，同步抛错会落到 `server.js` 的 `uncaughtException`
  （补落盘后 `process.exit(1)`）。实测三种打法能让整台应用退出/泄漏 fd：
  畸形 upgrade 目标 `GET http://[::1 HTTP/1.1`（`new URL()` 抛 TypeError）、
  非 WS 路径的 upgrade 只 `return` 不关 socket、客户端发 `null` 报文
  （`JSON.parse('null')` 合法 ⇒ 读 `.type` 抛错）。现改为：解析自带 try/catch、
  统一 `rejectUpgrade()` 回 400/404/401 再关 socket（先 `end` 后 300ms `destroy`，
  不直接 `write`+`destroy` 丢响应）、报文非对象一律降成 raw、两个回调各自整体兜底、
  `type` 收敛到 `main`/`timer` 白名单。护栏 `probe_websocket_hardening.js` 39/0
  （真子进程复现 + 逐条反例注入 + 每步查进程存活）。
- 上传临时目录从 `data/uploads`（历史用户数据可能在里面）改到 `data/.upload-tmp`（700），
  启动时清空残留；**不要**去清 `uploads/`。落盘前预检磁盘剩余空间，
  `health.db.disk_low` 为真时前端会提示「存储空间不足」。
- 导入/恢复一律**整体事务**：`writeTable` 返回 `{count, failed}`，有失败即回滚
  （提示「原有数据未被修改」）。三个入口都按 `ALL_TABLES` 声明顺序遍历（父表先写）。
- **相册 PDF 有内存上限**：一次导出原图累计 ≤ 400MB（约 80 张 5MB 照片），超限返回
  `code 1001` 并提示分批。依据是压测：峰值内存 ≈ 输出体积 × **2.1**
  （pdfkit 必须把每张图作为文档级 XObject 保留，`bufferPages:false` 也省不掉这部分）。
  30/60/90 张 5.4MB 原图实测 415/736/1038MB。
- **检查单合集/纪念册**：系数同样可测（`--checkup` 模式）。原实现 3.2×（所有 PDF 原件被缓存
  常驻 + 输出再复制一遍），改成「逐份加载→复制→释放 + 零拷贝输出」后降到 **2.1×**
  （5/10/20 份 5.4MB PDF：增量 71/149/217MB），300MB 上限对应峰值约 630MB。
  重新压测：
  `node tools/verify/stress_pdf_memory.js 30 60 80`；要压真实大图设
  `PJ_STRESS_TEMPLATE_JPG=<5MB 的 jpg>`。纯色 PNG 走流式解码、不线性，别拿它下结论。
- **相册「按孕周分册」导出**（2026-12-06）：`GET /export/album-weekly-zip`，
  `?check=1` 只 stat 回报分组/册数/体积，不生成文件。
  - 口径：一个 `gestational_week` 一本周册 PDF，**每 4 孕周一个文件夹**（第 01–04 周 …，
    28 天，不是日历月）；补零文件名 `第 08 周.pdf`；空/0/非数/超范围孕周统一进
    `未标注孕周/`。这是**均匀归档**，与纪念册的孕早/中/晚叙事章节（`CK_CHAPTERS`）两套口径，别合并。
  - 服务端**只归档不合并 PDF**：逐本 `_buildAlbumPdf` → `fs.createWriteStream` 临时文件 →
    `archive.file(..., { store: true })` 流式读 → `archiver.pipe(res)`；不攒 Buffer 数组、
    不做 pdf-lib copyPages，因此没有字体子集重复嵌入与页码重排。合成单文件月册留给用户。
  - 按**单册**判 400MB，超了自适应拆 `第 08 周 (2).pdf`；独立临时目录在 `res.close` 清理。
  - 压测（`--weekly` 模式 + 8.17MB 噪声 JPEG，3 张/周）：10/30/45 张 → 峰值增量
    272/297/287MB，**不随总量线性涨**（整本模式 30/60/90 张 5.4MB 是 415/736/1038MB）。
    ⚠️ 绝对水平与耗时仍不理想：单册约 10s，45 张/368MB 约 250s，NAS 网关超时风险未验
    （**Not run**）。峰值里有一块与册数无关的固定开销，来源待定位；优化前不要对用户承诺
    「大库几秒导出」。纯色 PNG 走流式解码不线性，压测别拿它下结论。
- **检查单合集「按孕周分册」导出**（2026-12-06）：`GET /export/checkup-weekly-zip`，
  `?check=1` 只 stat 回报孕周/分组/册数/体积，不生成文件；旧整本路由
  `/export/checkup-reports-pdf` 保留给老客户端。
  - **与相册共用归档口径**（唯一真源 `_weekKeyOf` / `_weekGroupName` / `WEEKS_PER_GROUP`）：
    一个孕周一本册，每 4 孕周一夹（28 天，不是日历月），补零文件名，推不出孕周的
    （未知排期 / 0 周 / 越界）统一进 `未标注孕周/`。孕周来自内置排期 `week_start`，
    自定义产检由末次月经推算 —— 与 `CK_CHAPTERS` 的孕早/中/晚叙事章节不是一回事。
  - 每本册是一本**完整的小合集**：`_ckPlanBook` 按本册重算封面/目录/页序，
    `_mergeCheckupParts` 照常 `copyPages` 并入 PDF 原件。所以目录页码是本册自洽的，
    不是整本页码截一段；`bookTitle` 给每册独立书名。
  - 峰值锚在单册：合并器新增 `opts.outStream` 分支，`out.save()` 后直接
    `outStream.end(buf)` 落临时文件，不再返回 Buffer；逐本生成 → `archive.file(..., { store: true })`
    流式读 → `archiver.pipe(res)`，任何时刻内存里只有一册。服务端**不合成整本 PDF**。
  - 单册上限 `CK_WEEK_BYTES_LIMIT = 120MB`（≈ 2.1× ⇒ 250MB 峰值），超了自动拆
    `第 08 周 (2).pdf`；上传单份上限 50MB ⇒ 任何一份都装得进一册。总包沿用 1GB 上限。
    临时目录 `pj-checkup-weekly-*` 在 `res.close` 清理，异常路径先 `destroy()` 挂起的写流。
  - 护栏 `e2e_checkup_weekly_zip.js`：静态契约（含 8 组反例注入）、`check=1` 预检、
    真 ZIP 解包、每册 `pdf-lib` 重新打开验页数与元数据、旧整本路由不受影响。
  - 压测入口 `PJ_STRESS_TEMPLATE_JPG=<真实大 jpg> node tools/verify/stress_pdf_memory.js 5 10 20 --ckweekly`
    （把报告散到 15 个内置排期孕周；`embedJpg` 不认 PNG，纯色 PNG 夹具跑不了这条）。
    8.17MB 噪声 JPEG 实测 5/10/20 份（41/82/163MB）→ 峰值增量 **70/100/114MB，不随总量线性涨**，
    响应 40.9/81.8/163.6MB，耗时 8.9/18.2/53.8s。⚠️ 与相册分册一样有一块与册数无关的
    固定开销（约 70MB）且耗时随总量明显变长；NAS 网关超时 / 真机：**Not run**，
    优化前不要承诺「大库几秒导出」。
  - 前端入口（同一套「`check=1` 预检 → 隐藏 `<a>` 直链」手机 WebView 友好路径）：
    产检列表操作栏「按孕周分册导出」（`CheckupScheduleView.vue` → `exportApi.checkupWeeklyZipCheck`）；
    设置页「相册按孕周分册」（`SettingsView.vue` → `/export/album-weekly-zip`，带 `pregnancy_id`）。
    `over_limit` / `readable=0` 都沿用 `exportViaCheck` 的提前拦截，直链不会把 1001 的 JSON 存成假 ZIP。
    两套 `e2e_*_weekly_zip.js` 都带前端静态契约与反例，入口被摘掉会直接红。
- 数据库结构版本：`db.js` 的 `SCHEMA_VERSION` + SQLite 原生 `PRAGMA user_version`。
  ⚠️ 它是**结构代数**，与 `manifest` 的应用版本号（0.0.x）不是一回事：只有动了表结构才 +1，
  改文案/前端功能不动它。版本号存在库文件头，`db.export()` 落盘与整库备份都会保留。
  🔴 只有**迁移全部成功**才写新版本；失败保持旧值（下次启动重试，ADD COLUMN 幂等）。
  库版本高于应用版本（降级安装）时 `/api/health` 会报 `ok:false` 并说明原因 —— 此时**别继续录入**。
- 数据目录：`TRIM_APPDEST`（安装目录，升级覆盖）≠ `TRIM_PKGVAR`（持久数据）；`DATA_DIR`(可写)=STORAGE_DIR，`ASSETS_DIR`(只读)=`<安装目录>/server/node/data`，**绝不能合并**。

## 5. 回归（打包前至少跑落盘相关）

```bash
node tools/verify/run_all_suites.js              # 全套 99 套（约 9–14 分钟）
node tools/verify/run_all_suites.js --only=落盘   # 只跑关键字命中的套件
```

改动落盘逻辑必跑：`probe_write_durability.js`（端到端硬杀）+ `verify_write_persist.js`（单元层+打桩反例）+ `verify_db_persist.js` + `probe_async_save_race.js` + `probe_schema_version.js`（结构版本 / 降级检测 / 迁移失败不写版本）。
回退/回滚见 `docs/ROLLBACK.md`。

---

## 历史问题存档（已解决，保留备查）

**① FPK 安装报「应用包不符合系统要求 (code 10111)** —— tar 手动打包格式不符 fnOS 要求，必须用 `fnpack_tool.exe`。已由 build.ps1 Step5 固化。

**② 公网访问 Connection refused / `disable_authorization_path` 旧结论作废** —— 早期 `app/ui/config` 用 `url` 字段指向 `/cgi/ThirdParty/.../index.cgi/`，外网经网关转发失败；当时建议 `disable_authorization_path=true`。现行架构是 Unix Socket + 网关前缀（网关直连 `app.sock`），`index.cgi` 已于 2026-12-11 随官方移除该方案一起删掉，该字段与公网可用性无关，现行值 `false`。

**③ `lab_result` 路由 404** —— v0.0.28：路由误写成下划线 `/lab_results/:id`。该死路由面已于 2026-10 整体清理（前端实际用 `checkup.js` 内的 `/checkups/:id/lab-results`）。

**④ v0.0.30 sub_version 4 段式** —— `0.0.30.0` 上架无效；现已纳入 Step1 与 `verify_pkg_versions.js` 双重校验。

**⑤ v0.0.28 包在日志里谎报 v0.0.27** —— 前端产物没注入版本号（main.ts 兜底写死）；Step1 现已校验「产物必须真的带本版版本号」。
