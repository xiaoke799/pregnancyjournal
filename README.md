# 孕程记 / Pregnancy Journal

Acknowledgment: This project is an open-source learning initiative. All code is independently written.
**④ 本轮改动（第 316 轮主线：相册上传失败分「入队 / 没入队」+ 清理「超水位真删」首次真跑；下面「第 315 轮」那几条是上一轮留档）**

- **本轮一处 Kotlin + 一处脚本**：`ui\AlbumScreen.kt` 新增 `uploadFailText(e, name)`（逐张上传失败原因按 `FailKind` 分档，且把「没排进待传队列」这句交代清楚），替换原来直接拼 `e.message` 的那一行；`.verify/<round>t-inflate.js` 是新造的「灌水位」脚本。`CacheJanitor` / `SyncStore.evictSyncedRows` 本轮**零代码改动** —— 「超水位」那一支是第一次被真跑碰到。
- **编译装机**：先 `:app:assembleDebug`（11s）+ 正式密钥重签（`r316-debug-resigned.apk` 46,411,286B）+ `install -r`（数据不丢、`run-as` 可用）用来造水位现场；收工 `:app:assembleRelease`（`BUILD SUCCESSFUL in 28s`）→ 四包 `06:19:48`（x86_64 SHA-256 `1242E330A91C…`，已在 dex 里核到新文案「没排进待传队列」）→ `install -r` **Success**。
- **真跑 A（相册上传 4xx 分档）**：`.verify/<round>t-photo400.js` 只脚本化 `POST /api/v1/uploads`（multipart）返 400、其余 503、逐请求落日志。相册「上传」→ 选照片（Android Photo Picker 选中推到 `/sdcard/Pictures` 的截图）→ 弹窗「上传」→ 原话「**有 1 个没传上去：照片_12-24_2223.png（r316 mock: 这张图服务端不收（扩展名不对，请换成 JPEG / PNG）。这些文件没有被存到手机上（服务端明确拒收），换成 JPEG / PNG 或从下方列表里去掉后再传**」（`r316-e-upload-rejected.png` 906,521B）；mock 日志唯一命中 `22:23:59 POST /api/v1/uploads SCRIPTED`（证伪「失败发生在别的一发」）。
- **真跑 B（清理「超水位 → 30 天口径 → 真删 + VACUUM + 审计」，第一次）**：`.verify/<round>t-inflate.js` 把客户端库灌到 **15,166 行**（`lab_result` 假行 15,057 条、`server_updated_at 2026-08-01`；外加 2 条受保护行：一条 `server_updated_at` 为空、一条 `dirty=1`），库 2.4 MB；冷启后 `CacheJanitor`（reason=启动）按**行数水位**动手，审计原话「**自动清理|原因=本地行 15166 超过 15000；基础数据整表跳过（pregnancy）；已同步行 15057 条（lab_result 15057，30 天前）；已 VACUUM；水位 库 2.4 MB · 行 15166 · 图片缓存 0 KB → 库 144 KB · 行 109 · 图片缓存 0 KB**」；回读客户端库：假行 **15057 → 0**、两条受保护行**原样还在**（`r316keep-noserver` / `r316keep-dirty`）、真实行一条没动；随后删掉两条试验行、写回基线 **107 行**（`r316-base.db` / `r316-inflated.db` / `r316-after.db` / `r316-clean.db` 四个留档）。设置页「缓存与重建」卡把这条审计原样摆出来（`r316-b-settings-evict-audit.png` 521,499B），同一张卡下面「现在可清：图片 0 个 · 临时副本 0 个 · 已同步行 0 条（30 天口径）」。
- **回归与复原**：停 mock → `r291-run.cmd` 起真服务端（PID <pid> → **64820**），无签名 `GET /api/v1/sync/pull` 回 **401** 验真；服务端只读副本 `r316-now.db`：日记 **30 行**、未解决冲突 **0**、`pregnancy_photo` 仍 **4 行**（第一发误按 503 进过待传队列的那个文件已用相册卡「丢弃」清掉，没有污染 NAS）；冷启后设置页「上次同步 12-25 06:25 · 待上传 / 冲突 / 失败 三格 · 手机时钟偏差 +0.6 秒（已按 NAS 时刻算）」（`r316-g-settings-sync.png` 431,332B）。
- **四张表**：本轮不新增敏感字段、不新增清理分支（只是把已有分支真跑）、不改接口；「兑底与清理规则」表里「超水位真删」那行的证据列本轮补上真跑。
- **本轮 Not run**：后台 30 分钟、`FailKind.Auth` 档、相册上传 `Offline` / `ServerDown` 两档（这两档会入队，文案本来是队列口径）、相册批量删除界面、`applied-then-deleted` 客户端一跳。
- **第 315 轮（孪生）留档如下**：
# 孕程记 / Pregnancy Journal

Acknowledgment: This project is an open-source learning initiative. All code is independently written.

# 孕程记 / Pregnancy Journal

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-FnOS%20x86--64%20%2F%20ARM64-8c8c8c.svg)](https://www.fnos.com/)
[![Version](https://img.shields.io/badge/version-0.0.42-green.svg)](manifest)

> 飞牛 OS 原生应用 · 数据 100% 本地存储 · 零上云
>
> FnOS Native App · 100% Local Data Storage · Zero Cloud Upload

---

## 简介 / Introduction

**孕程记**是[飞牛 OS](https://www.fnos.com/)（fnOS）上的一款原生应用，可一键从飞牛应用中心安装。所有数据保存在你的 NAS 本地，不收集、不上传、不同步任何个人数据至任何云端。

**Pregnancy Journal** is a native app for [FnOS](https://www.fnos.com/) (Feiniu OS), installable directly from the FnOS App Center. All data stays on your NAS — no collection, no upload, no sync to any cloud server.

### 隐私承诺 / Privacy Promise

- 🔒 **数据完全本地存储** — All data stored locally on NAS
- 🔒 **零上云** — Zero cloud upload
- 🔒 **零追踪** — No analytics, ads, or tracking SDKs
- 🔒 **零第三方数据传输** — No third-party data sharing
- 🔒 **您完全掌控数据** — You own your data, export anytime
- 🌐 **可选 Web 访问默认关闭** — v0.0.41 起可自行开启独立 Web 入口（家庭访问密码 + 最小权限）；公网 HTTPS 反向代理、域名与防火墙由用户自配并承担运维责任，应用只提供能力开关与软件内安全。详见 [Web 访问说明](docs/v0.0.41-web-access.md) / Optional Web access is off by default; public HTTPS reverse proxy, domain and firewall are user-managed.

---

## 安装要求 / Requirements

- **系统**: 飞牛 OS >= 1.1.3100 / FnOS >= 1.1.3100
- **运行时**: Node.js v22（应用中心自动安装 / auto-installed by App Center）
- **平台**: x86-64 / ARM64
- **架构**: 飞牛统一网关模式（FnOS unified gateway, app.sock）

### 安装方式 / Installation

从 [Releases](https://github.com/xiaoke799/pregnancyjournal/releases) 页面下载 `pregnancyjournal_v0.0.42.fpk`（**以 Releases 页最新版为准**；包体积随版本变化，不在此写死），然后在飞牛 OS 的「应用中心 → 手动安装」中上传即可。**只上传正式签名包，不要下载带 `.nosign` 后缀的文件。**

Download `pregnancyjournal_v0.0.42.fpk` from [Releases](https://github.com/xiaoke799/pregnancyjournal/releases) (always use the newest release; package size varies by version), then upload it in FnOS App Center via Manual Install. **Use only the signed package — never a `.nosign` build.**

> 应用依赖已完整内置在安装包中，安装后无需联网下载任何组件。
> All dependencies are bundled in the package — no network download needed after install.

---

## 功能特性 / Features

| 功能 / Feature | 说明 / Description |
|---|---|
| 📋 产检记录 | 产检日程管理、自定义产检、报告上传、指标追踪 / Checkup scheduling, custom checkups, report upload & tracking |
| 📈 体重曲线 | 孕期体重变化可视化 / Weight change visualization |
| ⏱️ 宫缩计时 | 宫缩频率与持续时间记录 / Contraction timing & duration |
| 📷 相册分类 | 孕期照片按阶段分类管理 / Photo management by pregnancy stage |
| 🍽️ 饮食推荐 | 孕期食谱与食物安全查询 / Diet recommendations & food safety lookup |
| ✅ 待产清单 | 待产包与入院准备清单 / Hospital bag & preparation checklist |
| 📝 日记功能 | 富文本孕期日记 / Rich-text pregnancy diary |
| 👶 胎动计数 | 胎动记录与统计 / Fetal movement counting & statistics |
| 🩺 每日健康记录 | HCG、尿酸、睡眠、运动、饮食、服药习惯等 / Daily logs: HCG, uric acid, sleep, exercise, diet & habits |
| 🏷️ 日历标签 | 日历视图自定义标签标记 / Custom calendar tags & labels |
| 🔔 提醒推送 | 产检、补充剂、自定义提醒 / Checkup, supplement & custom reminders |
| 📊 数据看板 | 综合统计仪表盘 / Dashboard with comprehensive stats |
| 📤 数据导出 | 备份与恢复（恢复需先设恢复码）、PDF导出 / Backup, restore (restore code required) & PDF export |
| 🔗 企业微信 | 消息推送集成 / WeCom message integration |

---

## 技术架构 / Architecture

### 飞牛 OS 应用结构 / FnOS App Structure

```
pregnancyjournal/                    # 仓库根 = 应用根 / repo root == app root
├── manifest                # 飞牛 OS 应用清单 / FnOS app manifest
├── cmd/                    # 应用生命周期脚本 / Lifecycle scripts
│   ├── install_init        #   安装前 / Pre-install
│   ├── install_callback    #   安装回调 / Install callback
│   ├── config_init         #   配置初始化 / Config init
│   ├── config_callback     #   配置回调 / Config callback
│   ├── main                #   主入口（常驻服务）/ Main entry (resident service)
│   ├── uninstall_init      #   卸载前 / Pre-uninstall
│   ├── uninstall_callback  #   卸载回调 / Uninstall callback
│   ├── upgrade_init        #   升级前（数据抢救唯一钩子）/ Pre-upgrade (data rescue hook)
│   └── upgrade_callback    #   升级回调 / Upgrade callback
├── wizard/                 # 安装向导 / Installation wizard
├── config/                 # 应用权限与资源限制 / App privilege & resource
├── app/                    # 运行时载荷（整包为 app.tgz）/ Runtime payload (becomes app.tgz)
│   ├── server/node/        #   后端服务 / Backend service (Node.js)
│   │   ├── routes/         #     API 路由 / API routes
│   │   ├── services/       #     业务逻辑 / Business logic
│   │   ├── data/           #     内置只读知识库 / Bundled read-only assets
│   │   ├── db.js           #     SQLite 数据库 / SQLite database
│   │   ├── storage-migrate.js  # 升级时迁移历史数据 / Migrate legacy data on upgrade
│   │   └── server.js       #     服务入口 / Server entry
│   └── ui/                 #   前端构建产物（gitignored）/ Frontend build output
├── frontend/               # 前端源码 / Frontend source
│   ├── public/config       #   网关配置（构建时自动复制到 app/ui/config）
│   └── src/
│       ├── api/            # API 客户端 / API client
│       ├── components/     # 组件 / Components
│       ├── views/          # 页面 / Views
│       └── stores/         # 状态管理 / State management
├── docs/                   # 文档 / Documentation
├── ICON.PNG                # 应用图标 64x64 / App icon
├── ICON_256.PNG            # 应用图标 256x256 / App icon
├── LICENSE                 # Apache-2.0
├── CHANGELOG.md            # 变更日志 / Changelog
└── build.ps1               # 一键打包脚本 / One-click packaging script
```

> 说明：`manifest` / `cmd/` / `config/` / `wizard/` / `ICON*.PNG` / `LICENSE` 位于仓库根，
> 由 fnpack 打进 `.fpk` 外层；`app/` 整体打包成包内的 `app.tgz`，安装时解到设备上的
> `TRIM_APPDEST`（即 `/vol1/@appcenter/pregnancyjournal`）。
>
> Note: `manifest`, `cmd/`, `config/`, `wizard/`, `ICON*.PNG` and `LICENSE` live at the repo
> root and are packed into the outer `.fpk`; the whole `app/` directory becomes `app.tgz`
> inside the package and is extracted to `TRIM_APPDEST` on the device.

### 统一网关模式 / Unified Gateway Mode

自 v0.0.27 起，应用接入飞牛统一网关，不再占用 TCP 端口：

Since v0.0.27, the app integrates with the FnOS unified gateway instead of binding a TCP port:

- 前端通过 `gatewaySocket: app.sock` + `gatewayPrefix: /app/pregnancyjournal` 接入
- 后端监听 Unix Socket（`FNOS_SOCKET_PATH`），自动剥离网关前缀
- 认证基于网关注入的 `X-Trim-Userid` / `X-Trim-Isadmin` / `X-Trim-Username` 请求头
- 启动脚本 `cmd/main` 使用 `setsid` 会话脱离进程，并验证 socket 就绪后才返回

### 技术栈 / Tech Stack

- **前端**: Vue 3 + TypeScript + Vite + Naive UI + ECharts + TipTap
- **后端**: Node.js + Express + SQLite (sql.js) + WebSocket
- **打包**: fnpack（FnOS 应用打包工具 / FnOS packaging tool）+ PowerShell 一键脚本

---

## 开发构建 / Development & Build

### 环境要求 / Requirements

- Node.js >= 18
- PowerShell 7（一键打包脚本需要 / required by the packaging script）
- 飞牛 OS 开发环境与 fnpack（用于 .fpk 打包 / for .fpk packaging）

### 本地开发 / Local Development

```bash
git clone https://github.com/xiaoke799/pregnancyjournal.git
cd pregnancyjournal          # 仓库根即应用根 / repo root is the app root

# 后端 / Backend
cd app/server/node
npm install
node server.js

# 前端 / Frontend（另开一个终端 / in a separate terminal）
cd frontend
npm install
npm run dev
```

### 打包 .fpk / Package FnOS App

```powershell
# 一键打包：清理冗余assets -> 构建校验 -> 安装生产依赖 -> 规范cmd编码 -> 组装stage -> fnpack签名打包 -> 解包验证
# 默认签名（需先 fnpack cert import 导入开发者证书）；上架包必须签名。
pwsh ./build.ps1

# 本地调试 / 手动安装：未签名包，产物名带 .nosign，不能提交上架
pwsh ./build.ps1 -NoSign
```

手动流程 / Manual steps:

```bash
# 1. 构建前端：产物输出到 app/ui，并把 frontend/public/config 一起带过去
#    （vite base 固定为 /app/pregnancyjournal/，即飞牛网关前缀）
cd frontend && npm install && npm run build

# 2. 组装 stage 后调用 fnpack（build.ps1 做的就是这件事，建议直接用脚本）
#    注意必须用 fnpack 的 build 子命令，手打 tar 会导致安装报 code 10111
#    fnpack >= 1.3.3 默认签名；本地调试才加 --nosign
fnpack build --directory <组装好的 stage 目录>
```

> **签名 / Signing**: 飞牛官方自 2026-11-19 起要求上架包签名。证书通过
> `fnpack cert import -key <key> -crt <crt>` 导入本机证书库（私钥绝不入库），
> `fnpack cert status` 查状态；`--nosign` 包仅供本地调试。
> For app-center submission the `.fpk` must be signed with a developer certificate;
> `--nosign` builds are for local debugging only.

> 注意：`frontend/public/config` 是网关配置的**唯一源文件**，Vite 构建时会自动复制到
> `app/ui/config`。请只改源文件，不要手工改 `app/ui/config`。
>
> Note: `frontend/public/config` is the single source of truth for the gateway config.
> Vite copies it to `app/ui/config` during build — edit only the source file.

> 打包细节（stage 要放哪些东西、为什么不能用"先整拷再删"、包内如何校验）见
> `DEPLOY_NOTES.md`。

### 回归测试 / Regression Tests

仓库自带一套端到端回归与核查脚本（**148 套**），位于 `tools/verify/`：

```bash
node tools/verify/run_all_suites.js              # 全套，约 6–10 分钟
node tools/verify/run_all_suites.js --only=HEIC  # 只跑名字含关键字的套件
node tools/verify/gate.js                        # 日常门禁：按本次改动自动选套件（红则非零退出）
```

它会真起后端服务（经 `tcp_shim.js` 把 Unix Socket 改写成 TCP 环回）、连真库、发真 HTTP，
覆盖上传/导出/备份恢复/推送/HEIC/迁移/权限/路径穿越等链路。
前置条件：`app/server/node` 依赖已安装、`app/ui` 已构建、`frontend` 依赖已安装（类型体检要 `vue-tsc`）。详见 [`tools/verify/README.md`](tools/verify/README.md)。

> This repo ships an 88-suite regression harness under `tools/verify/`.
> Run `node tools/verify/run_all_suites.js` (or `gate.js` for change-scoped checks).
> See `tools/verify/README.md` for details.

---

## 文档 / Documentation

- [系统设计](docs/system_design.md) / System design
- [开发日志](docs/DEVLOG.md) / Dev log
- [**仓库工作流**](docs/workflow.md) / Repo workflow —— 规则怎么长、闸门怎么跑、发版怎么卡
- [**仓库自动化**](docs/workflow-automation.md) / Automation —— PR 自动审查、自动合并、issue 自动回复
- [issue 关闭话术](docs/issue-replies.md) / Issue closing replies —— 关闭前该说什么、什么情况不该关
- [**参与贡献**](CONTRIBUTING.md) / Contributing —— 外部贡献者怎么进来、PR 要交什么证据
- [行为准则](CODE_OF_CONDUCT.md) / Code of Conduct
- [安全政策](SECURITY.md) / Security policy —— 🔴 报漏洞走私有渠道，**不要开公开 issue**
- [**协作入口**](AGENTS.md) / Agent & contributor entry —— 改代码前先看这个
- [**代码规范**](docs/code-standards.md) / Code standards（每条挂可执行护栏）
- [**错题本**](LESSONS.md) / Lessons learned（带 Seen 次数，到 3 次转正）
- [审查协议](docs/review-protocol.md) / Review protocol（Red Check · Break Check · Not run）
- [回归与核查脚本](tools/verify/README.md) / Regression & verification harness

---

## 许可证 / License

本项目采用 [Apache License 2.0](LICENSE) 开源协议。

This project is licensed under the [Apache License 2.0](LICENSE).

---

## 免责声明 / Disclaimer

本软件提供孕期健康数据的记录和参考功能，但：

- 不提供医疗诊断 — 所有健康建议仅供参考，不能替代专业医疗意见
- 不保证数据准确性 — 用户应自行核实所有记录数据
- 不承担健康责任 — 任何健康决策请咨询专业医生
- 可选 Web 访问公网风险自担 — 公网 HTTPS 反向代理、域名、证书、端口与防火墙由用户自行配置并承担运维责任；应用不保证公网链路不中断、不被攻击或数据不丢失。开启公网反代模式前必须在应用内勾选同意《孕程记 Web 访问免责声明与隐私说明》（当前版本 `2026-12-26-v2`），完整正文见 [docs/v0.0.41-web-access.md](docs/v0.0.41-web-access.md) 与登录页/设置页入口。

This software provides pregnancy health data recording and reference functions, but:

- Does NOT provide medical diagnosis — all health advice is for reference only
- Does NOT guarantee data accuracy — users should verify all recorded data
- Does NOT assume health responsibility — consult a professional doctor for health decisions
- Optional Web access / public exposure is user-managed — HTTPS reverse proxy, domain, certificates, ports and firewall are configured and operated by the user. Public reverse-proxy mode requires explicit acceptance of the in-app Web Access Disclaimer & Privacy Notice (version `2026-12-26-v2`).

---

## 关于 / About

**作者**: xiaoke799

**项目主页**: https://github.com/xiaoke799/pregnancyjournal

**致谢**: 本项目为开源学习项目，所有代码均为独立原创编写。

Author: xiaoke799

Homepage: https://github.com/xiaoke799/pregnancyjournal

Acknowledgment: This project is an open-source learning initiative. All code is independently written.

