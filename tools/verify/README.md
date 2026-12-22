# tools/verify —— 回归与核查脚本

本目录是孕程记的**验证能力本体**。此前它散落在一个**本地私有工作目录**里（该目录被 git 排除
⇒ 一个文件都没入库），一旦本机磁盘或 `.git` 出事，代码能靠备份捞回来、
**这套验证能力却会整体丢失**。2026-09-29 迁入仓库内，目的就是让它跟着仓库走。

---

## 快速开始

```bash
# 全套（136 套，跑完约 9–14 分钟；项数以运行器末尾汇总为准）
node tools/verify/run_all_suites.js

# 日常：按本次改动自动选套件（闸门，红则非零退出）—— 改完代码就跑这个
node tools/verify/scan_secrets.js --all   # 门禁：确认没有凭据、也没有本机路径被带进仓库
node tools/verify/gate.js

# 只跑名字含关键字的套件（路径或中文名都能命中）
node tools/verify/run_all_suites.js --only=推送
node tools/verify/run_all_suites.js --only=HEIC
node tools/verify/run_all_suites.js --only=DB修复
```

`run_all_suites.js` 的两个额外开关（闸门与 CI 用）：

| 开关 | 作用 |
|---|---|
| `--suite=名字` | **精确**指定套件，可重复。拼错会 fail-closed 判红（exit 2），不会静默跳过 |
| `--ci` | 严格退出码：`FAIL` / `EXIT*` / `TIMEOUT` / `SPAWNERR` ⇒ exit 1；「汇总行全绿但进程退出码非 0」也判红 |
| `--list` | 列出全部套件的准确名字（写 `--suite=` 前先看一眼） |

> ⚠️ 不加 `--ci` 时，退出码只反映「README 声明数字是否一致」—— 有红灯也返回 0。
> 这是历史行为（本机看汇总行即可），但**直接接 CI 会假绿**，所以 CI/闸门一律带 `--ci`。

逐套日志落在 `tools/verify/regress-out/<套件名>.log`（不进版本库）。
控制台最后会打印「套件：N/N 全绿」与「项数合计」。

### 前置条件

| 依赖 | 说明 |
|---|---|
| Node.js | 直接用当前进程的 `process.execPath`，**不写死路径** |
| 后端依赖 | `app/server/node/node_modules` 必须已 `npm install`（`build.ps1` 会装） |
| 前端依赖 | `frontend/node_modules` 必须已 `npm install` —— `verify_frontend_types.js` 要用 `vue-tsc`（在 devDependencies）。**缺了它该套件判红**（fail-closed：工具链不可用 ≠ 类型没问题，这里报"通过"就是假绿） |
| 前端产物 | `app/ui/` 需已构建；模板类套件读它。未构建时这几套会红 |
| 夹具 | `fixtures/heic-test/sample.heic`、`rot.jpg` **已随仓库入库**，无需另行准备 |

---

## 目录结构

```
tools/verify/
├── _env.js              ← 路径/运行环境**唯一出处**（重构后新增，见下方"注意"）
├── run_all_suites.js    ← 全量运行器（`--list` / `--suite=` / `--ci`）
├── rules.js             ← **规则表单一真源**：`RULES`（改什么→跑什么）/ `HIGH_RISK`（禁止自动合并）/
│                           `parseDiffStats`（解析 diff）。闸门与 `tools/ci/` 三个机器人共用同一份，
│                           复制第二份必然漂移（这个仓库最熟的那类事故）
├── gate.js              ← **本地闸门**：读 git 改动 → 命中规则 → 只跑受影响套件 → 红则 exit 1
│                           不改 `RULES` 就不会知道新模块该跑什么；规则表即"改什么必跑什么"的代码化
├── lessons.js           ← **错题本检查器**：Seen ≥3 必须硬化、PROMOTED 锚点必须存在、缺字段判红
│                           `--bump=L-003` 把 Seen +1；`--list` 看摘要
├── scan_secrets.js      ← **门禁**：凭据（PAT/私钥/webhook/密钥赋值）+ 本机路径（CS-18）
│                           `--staged`/`--push`/`--all`/`--history`（历史只查凭据）
│                           三类规则：凭据 / 本机路径 / 提交信息与身份。--message= 供 commit-msg 钩子用
├── check_artifact_freshness.js ← **产物新鲜度**（CS-16）：版本注入 + 产物/源码时间比对；
│                           `build.ps1` Step1 用 `--require` 调，旧产物一律拦下
├── install_hooks.js     ← 可选：把门禁装成 `.git/hooks`（pre-commit + commit-msg + pre-push；默认不装）
├── tcp_shim.js          ← 测试垫片：把 server.js 的 Unix Socket 监听改写成 TCP 环回
├── _vue_extract.js      ← 从 .vue 源码里抽取 <script> 内容的共用小工具
├── e2e_*.js             ← 端到端（真起 server.js + 真库 + 真 HTTP）
├── verify_*.js          ← 静态/契约核查
│   ├── verify_frontend_types.js
│   │                    ← 前端类型体检：包装 `vue-tsc --noEmit`
│   │                      （先清掉的 15 个常驻错误：client.ts 未暴露"解包后"签名。
│   │                        用 PJ_VUE_TSC=<入口> 可指向桩做反例验证）
│   └── verify_pkg_versions.js
│                        ← 发版版本号同步：manifest 之外的 **3 处**（frontend / app/server/node 的
│                          package.json，以及 package-lock.json 的**两处**自指版本。
│                          真源 = `manifest`；PJ_PKG_ROOT=<dir> 可指向别处）。
│                          **同一份判定被 `build.ps1` Step1 直接调用**（fail-closed）
│                          —— 判定逻辑刻意放 node 不放 PowerShell：本机 PS 无法执行、没法验证
├── probe_*.js           ← 探针（诊断型，多数不打汇总行）
├── repro_*.js           ← 复现脚本（无头浏览器，产出截图 + JSON）
├── shot_*.js            ← 截图脚本（无头浏览器）
├── t*.js                ← 2026-09-28 十九项修复的专用探针（t9/t11–t18 已收进运行器）
├── _pkgver_gate_probe.ps1
│                        ← build.ps1「package.json / lock 版本号」闸门的**手工**反例探针
│                          （验的是外层包装会不会真把 node 的非零退出码变成打包错误。
│                            本机 PS 无法被自动化驱动 ⇒ 有意不进 run_all_suites，发版前手工跑）
├── *_color*.py / review_*.py / _check_chart_ink.py / _crop_cards.py
│                        ← 配色与图表"可读性体检"（铁律 #22 的 5 个配色审查脚本在此）
├── review_exercise_tokens.py
│                        ← 「某一页把私有硬编码色改成全局设计令牌」的六项完善性审查
│                          （① 选择器差集 ② 颜色映射/色系漂移 ③ 块外硬写色
│                            ④ 对比度（读源码、与改前并排）⑤ 死规则 ⑥ 令牌兜底不变量）
│                          支持 PJ_EX_VUE=<副本> 指到故意改坏的副本做**反例验证**
│                          （基线 = git HEAD 版本，首次运行自动导出到 .tmp/）
├── test_image_thumb.js  ← 缩略图生成
├── test_upgrade_init.sh ← cmd/upgrade_init 数据抢救逻辑的本地仿真
├── fkprobe.js           ← 外键探针
├── wecom/               ← 推送 5 套（企业微信 / 企微调度器 / 飞书 / 钉钉 / Bark）
├── fixtures/heic-test/  ← HEIC 测试样本（被 4 个套件依赖，勿删）
├── .tmp/                ← 运行期临时产物（gitignore）
└── regress-out/         ← 逐套日志（gitignore）
```

---

## 三类脚本，别混用

**① 收进运行器的套件**（数量看 `--list` 末尾或全量汇总，**别在这里抄数字** —— 这个数已经漂过三次）：
判定口径是「能打出 `N 通过 / M 失败` 汇总行」。
主题覆盖：推送、导出/备份/恢复、媒体（HEIC/缩略图/视频）、相册与日记、
产检迁移与排序、记录类入口与全类型、路径安全（穿越 + 锚定白名单）、
首屏/路由契约/导航、用药与补充（规则 + 计划 + 到点提醒）、前端类型体检、
胎动/宫缩会话写回与统计口径（含首页/记录页/统计三家联动的渲染核验）、
首页↔记录页覆盖率与 `?date=` 采纳（真后端 + 无头浏览器）、
无头浏览器点击类探针、`t9`–`t18` 系列。
⚠️ **逐套清单以 `run_all_suites.js` 的 `SUITES` 为准**（此处不再抄一份数量，避免像
「推送 3 → 实际 5」「56 套 → 实际 57」那样漂移；运行器末尾有绊线会自动比对本页声明的数字）。

**② 诊断型探针（有意**不**收）**：`t1`–`t8`、`t10_probe_choice`。
它们只打印对照表、没有断言与汇总行，收进运行器只会得到 `NO-SUMMARY` 噪声。
需要时手工跑，读输出判读。

**③ 手工脚本**：`repro_*.js`、`shot_*.js`、`probe_album_mobile.js`、`shot_stats.js`、
`shot_record_quickmodals.js`（记录页快捷小弹窗的**风格一致性**核验：把「新补的」小弹窗逐个点开
——现为 水肿/分泌物/皮肤状况/排尿情况/用药 ——读真实 DOM 与计算样式，与老牌类型（饮水）比对
宽度/配色/字段结构/有无提示条，并自出「统一/不统一」结论）；
等无头浏览器类脚本 —— 依赖本机装好的 Chrome/Edge，且产出是截图给人看，不适合进自动汇总。
`wecom/e2e_push_real_server.js` 需要外部先起 smoke 服务，**有意不收**。

**④ 真机（NAS）核查 —— `tools/device/`**（依赖 NAS 在线，同样**有意不进运行器**）

`tools/device/nine_pages.js` = 真机页面目验，覆盖**路由表里的全部 14 页**：
底部导航九页（首页/记录/统计/日记/相册/产检/饮食/清单/设置）+ 二级与全屏五页
（运动指南 `#/exercise-guide`、本周变化 `#/weekly-detail`、用药/补充 `#/dose-plan`、
宫缩计时 `#/contraction-timer`、胎动计数 `#/fetal-movement-counter`）。
先从真接口取「这一刻的真值」（预产期、孕周、首条日记日期、照片数、产检首条登记日期、用药方案名），
再逐页渲染核对页面上写的是不是同一份数据；`--shots=<目录>` 同时出 14 张截图存证，
退出码 0/1/2 分别是全过 / 有失败 / 前置不满足（接口都拿不到就别硬判）。
判据自测（不联网）：`node tools/device/nine_pages.js --selftest`。

`tools/device/text_clip_scan.js` = 真机「文字被切半截」扫描（14 页 × 多档 CSS 宽度）。
清单同样是三列（页面名 / 真 hash / 该页唯一根类名），量之前先证明落地；裁切判据排除了
`position:absolute|fixed` 装饰子节点探出的宽度（首页三个 `.orb` 圆点就曾把 scrollWidth 撑到 526 vs 484）。
`tools/device/recon.js` 除「库行 ↔ 磁盘文件」还数 `DANGLING_REPORTS`（检查单 → 产检外键悬空，
合法归属含排期条目 id / `prenatal_checkup` / `custom_checkup`）。

⚠️ **所有逐页脚本的页面清单都不许手抄**：`verify_device_harness` E/F 段把 `width_scan.js` 与
`text_clip_scan.js` 的清单逐条比对 `router/index.ts`，并对齐根类名；写错一条 hash ⇒ 套件变红。
（2026-12-09 22:40 与 2026-12-10 00:40 各栽过一次同样的坑，第二次就是因为护栏只盯了第一份脚本。）

⚠️ **页面清单不许手抄**：`verify_device_audit` 会读 `frontend/src/router/index.ts`，
路由表加一页而工具没加 ⇒ 该套件直接变红。原因是 2026-12-08 之前十几轮报告都写「九页面 9/9」，
而真实页面有 14 个 —— 手抄的清单漏了五页，报告却一直是绿的。

- 前提：网关会话会拦直连（整站返 200 + 13 字节 `invalid token`），需在 NAS 上起转发器、
  给 `app.sock` 补 `X-Trim-*` 头；工具只连转发器，**不持有任何凭据**。
- 为什么不进 `run_all_suites.js`：它要 NAS 在线 + 真库数据，塞进本机回归只会让「代码绿不绿」
  变成「网线通不通」。本地产物侧的「15 个页面点不崩」由 `shot_all_pages_fuzz.js` 管。

---

## 本机（Windows 沙箱）注意事项

1. 🔴 **同步子进程不是禁用，但用了就必须消费 `status` / `error`**（L-017 于 2026-11-13 修正）。
   旧口径「本机 `spawnSync` 恒 `EBUSY`、一律异步 spawn」**过宽**：实测
   `check_artifact_freshness.js` 与 `probe_timezone_display.js` 里的 `spawnSync` 都正常工作。
   真正的坑是 `t17` 那种「不检查返回值 ⇒ 子进程压根没跑起来、反例被静默跳过」。
   ⇒ 新脚本仍优先异步 `spawn`；若用同步，必须判 `status !== 0` 或 `error` 并计入失败数
   （护栏 `verify_harness_discipline.js` 的 R6 会查这一条）。
2. **`tcp_shim.js` 是本机唯一能跑真链路的方式**：安全策略禁止监听 Unix Domain Socket。
   用法 `node -r tcp_shim.js server.js`，端口由 `PJ_TCP_PORT` 覆盖（默认 38471）。
3. **bash 要用 `usr/bin/bash.exe`，不要用 `bin/bash.exe`**（Windows / Git for Windows）。
   `bin/bash.exe` 是启动器，PATH 挂载与 MSYS 路径转换行为不同 ⇒ `t17` 里 prepend 的假 curl
   目录找不到，**直接掉成 7 通过 / 9 失败**；而子进程本身能起来、不报 spawn 错误，极易误判成"测试写错了"。
   需要覆盖时用 `PJ_BASH`。
4. **反例来源写死为 tag 名**（如 `v0.0.30`），**不要写 `HEAD`** —— 修复一提交，反例就失效了。
   也不要用提交号：仓库历史一旦被重写（filter-branch + force-push），提交号就直接查不到了。
5. **换机器时**：只改 `_env.js` 一处。若某个外部程序（git / bash / node）探测不到，
   用 `PJ_NODE` / `PJ_BASH` / `PJ_GIT` / `PJ_VERIFY_TMP` 环境变量覆盖。

---

## 反例口径（写新套件必须自证"会红"）

铁律 #11：**一个从不失败的检查 = 安慰剂**。任何新套件上线前，必须让它**真的红一次**，
并保留复现方式。已实测的写法（可照抄）：

| 反例 | 做法 | 期望 |
|---|---|---|
| 判定逻辑真的会红 | `PJ_VUE_TSC=tools/verify/_fake_tsc_bad.js node tools/verify/verify_frontend_types.js`（桩件打两行 `error TS` + 退出码 2） | `0 通过 / 1 失败`，并列出这两行 |
| 真工具链能抓到真错误 | 往 `frontend/src/` 临时放一个 `__typecheck_probe.ts`，内容 `export const probe: number = 'not a number';` | 红，且报 `__typecheck_probe.ts(3,14): error TS2322`。**验完立即删除该文件** |
| 工具链缺失不报假绿 | `PJ_VUE_TSC=<不存在的路径>` | 红，提示"找不到 vue-tsc 入口"+ 排查建议 |
| 版本号判定真的会红 | `verify_pkg_versions.js` **自带**反例自检（无需手工构造）：它把 4 个文件复制到临时目录，依次① 把 `frontend/package.json` 版本改成 `9.9.9` ② 截断成非法 JSON ③ 删掉 lock 的 `packages[""]`，每步都要求判定**必须变红** | `9 通过 / 0 失败`（6 项实校 + 3 项反例自检）；任何一步没红 ⇒ 报"假护栏"并判红 |
| **闸门的外层包装**会真的拦下打包（**手工**） | `pwsh -File tools/verify/_pkgver_gate_probe.ps1` —— 逐字复刻 `build.ps1` Step1 那段，用 `%TEMP%` 里的假根验三个场景 | 三行 `OK`：真实仓库不拦 / 同步丢了被拦（node 退出码 1）/ 缺脚本 fail-closed。⚠️ **进不了自动套件**：本机 PowerShell 无法被驱动（工具 stdout 恒空、bash 调 `powershell.exe` 被安全策略拦）⇒ 改过 `build.ps1` Step1 后手工跑一次 |

> ⚠️ 反例用的探针文件一律放 `tools/verify/.tmp/`（gitignore），源码里的探针用完即时删；
> 跑完 `git status` 确认没有 `??` 残留。需要长期保留的桩件用 `_` 前缀入库（如 `_fake_tsc_bad.js`），
> 否则别人 clone 下来复现不了反例。

---

## 迁移说明（2026-09-29）

本目录原先散落在一个**本地私有工作目录**里（被 git 排除 ⇒ 一个文件都没入库）。
下面只写"从哪几类脚本来的"，不再列出那个私有目录的具体路径 —— 它不属于本仓库。

- 来源四类：核查/探针脚本（66 个顶层脚本）、v0.0.31 十九项修复的专项探针（20 个 t 系列 + 运行器）、
  推送套件（4 个）、HEIC 测试夹具。
- 入库 **93 个文件**：72 `.js` / 16 `.py` / 1 `.sh` / 1 `.heic` / 2 `.jpg` / 1 `README.md`。
  其中 **73 个做了路径改写**，其余无需改动。
- 改写手法：所有本机常量收敛到 `_env.js`，脚本内只保留 `require('./_env')`。
  改完 **72 个 .js 全部通过 `node --check`，16 个 .py 全部通过 `py_compile`**，
  并从新位置跑通全套 **40/40 全绿 / 756 项**（与迁移前基线逐套一致）。
- **原私有目录下的副本未删除**（按项目约定：先复制、跑绿、再谈删）。
- 未迁入（判断为一次性/本地维护工具，非验证）：`checkup.fixed.js`（临时修好的副本）、
  `clean_ui_assets.js`（一次性清理）、`_refactor_recordview_stats.py`（一次性重构）、
  食物库数据生成脚本（`food_add_*.js` / `expand_*.js` / `enhance_*.js` / `recipes_add.js`）。

### 迁移时踩过的两个坑（都值得记住）

1. 🔴 **子目录里的 `require('./_env')` 层级**。`wecom/` 下的 3 套推送脚本被批量改成了
   `require('./_env')`，但它们在子目录里 ⇒ 解析不到，**3 套静默崩溃（EXIT1，0 秒，无输出）**。
   修法是 `require('../_env')`。教训：批量改路径后**必须跑全套**，
   且运行器遇到崩溃要打印报错首行（已加）。只跑单套冒烟是发现不了的。
2. ⚠️ **`BASE` 指向了 `VERIFY_DIR` 而不是 `.tmp`**。`t13/t16/t17/t18` 会据此在
   `tools/verify/` **根下**建 `tmp_m_prod`、`tmp_q`、`tmp_r`、`tmp_s1/s2` 等碎片目录
   ⇒ 会被 git 一并收录。已全部改为指向 `.tmp`。教训：跑完回归后**必须 `git status` 看 `??`**。

---

## 真机接口速查（踩过坑的那几条）

真机 curl 模板、容易记错的参数名、裸数组/包一层的差异，都写在这里 ——
以前这些散在历次巡检报告里，每轮都要重新试一遍（2026-12-09 起收在这）。

- **模板**：`curl -s --unix-socket /vol1/@appcenter/pregnancyjournal/app.sock
  -H 'X-Trim-Userid: 1000' -H 'X-Trim-Username: <账号>' -H 'X-Trim-Isadmin: true' http://localhost/api/v1/<path>`
- **必须带 `pregnancy_id`**：`/dashboard`、`/daily-records`、`/diaries`、`/checkups`、`/checklists`、
  `/dose-plans`、`/reminders`、`/contractions/sessions`、`/fetal-movements/sessions`。
- **参数名是 `keyword` 不是 `q`**：`/diet/food-safety/search?keyword=牛奶`。
- **`data` 是裸数组**（不是 `{list:[...]}`）：`/photos`、`/export/backups`、`/contractions/sessions`、
  `/fetal-movements/sessions`；`/daily-records` 返回 `data.items`；`/logs` 返回 `data.entries`。
- **导出**：CSV `/export/csv?pregnancy_id=`；相册 PDF `/export/album-pdf?pregnancy_id=`；原件 `/photos/:id/file`（支持 Range）。
- **备份/恢复**：`POST /backup`（body `{}`）；`POST /restore`（body `{ dir, restore_code }`）；
  `POST /restore-latest`（body `{ restore_code }`）；恢复码校验失败返回 **403**（带剩余次数），
  业务错误一律 HTTP 200 + `{code:1001,...}`。
- **检查单**：列表 `/checkups/:checkupId/reports`，原件下载 `/checkups/reports/:rowId/download`
  —— 注意 `:rowId` 是数据库行 id，**不是文件名 stem**（这两个长得像，2026-12-09 曾因此误判一次 404）。
- **健康检查**在 `/api/health`（不在 `/api/v1` 下）。

---

## 相关铁律（改代码前先看）

| 场景 | 必须先跑 |
|---|---|
| 改前端任意 `.ts` / `.vue` / 动 `api/client.ts` 的类型 | `verify_frontend_types.js`（`vue-tsc --noEmit`；**常驻类型错误会淹没真错误**，必须保持 0 处） |
| 改前端模板 / 加页面功能 | `verify_template_vars.js`、`verify_render.js`、`verify_record_entrypoints.js`；**改记录页小弹窗**再加 `shot_record_quickmodals.js`（看风格是否与其它类型一致） |
| 改 `week_range` / 周数单位的展示（`weekText()`、产检页周区间文案） | `verify_week_text.js`（**行为级**：从 `DashboardView.vue` 抽出 `weekText` 本体 eval 后喂 15 组输入，39 项；含「无条件拼周 / 完全不拼 / 只认 `^\d+$`」三条退化反例）+ `verify_render.js` ⑧ 组（静态+反例）。⚠️ 闸门全绿仍可能带着文案回归 —— **装完必须跑** `node tools/device/week_text_probe.js --base=http://<nas>:7799/`（判 `BAD_DOUBLE_WEEK` / `OVER2_WEEK` / `UNIT_LOST`，非零 exit 1）。2026-12-10 F7/F8 两轮都是靠它才看见「15周」变「15」 |
| 改记录页任何字段的「提交 / 读回 / 备注写入」 | `verify_record_page_functions.js`（真后端端到端：25 类别逐类跑「建/读/部分更新/改/删」+ 写入格式与 remark 语义），再跑 `verify_record_entrypoints.js`（静态：取值域唯一真源、入口齐全） |
| 改睡眠质量 / 心情 / 其它「多处必须一致」的字面量 | 两套都跑：`verify_record_entrypoints.js`（会红在「全前端只有 format.ts 一处映射」）+ `verify_record_page_functions.js` |
| 改时间 / 日期显示、`utils/format.ts`、`logger.js`、日记·相册·推送记录的 `_at` 展示 | `probe_timezone_display.js`（`parseServerTime` 三分支 + 三个视图**真实函数**运行时 + 静态断言 + 旧实现反例自检）。SQLite `datetime('now')` 存的是**无时区标记的 UTC**，裸 `dayjs()` 在东八区早 8 小时；⚠️ **`push_log` 的 `pushed_at` 与 `created_at` 都是 `localStamp()` 写的本地时间**（`created_at` 由 `recordPushLog()` 显式传值，从不落到表的 UTC `DEFAULT`），两列都**不能**用 `parseServerTime`；0.0.35 曾误判 `created_at` 为 UTC，让「待推送 / 失败」记录快 8 小时（KI-002） |
| 改 `tools/verify/` / `tools/ci/` 下的检查脚本 | `verify_harness_discipline.js`（护栏自身纪律 8 条规则 + 每条单独反例）：bash 真源、跨平台路径归一、总控 `exitCode`、同步子进程必须消费 `status`、写操作断言落在结果上。`gate.js` 会自动跑；R4「汇总后 `process.exit(`」是**增量规则**，由 `pre-commit --staged` 拦新增，本地可用 `--worktree` 自检，CI static 层再用 `--range=<base>..HEAD` 兜底（钩子可被 `--no-verify` 绕过，CS-19） |
| 改检查单合集导出（`export.js` 的 `/export/checkup-reports-pdf`、产检页导出按钮、后端 PDF 依赖） | `verify_checkup_reports_pdf.js`（静态契约 + 两个纯函数真跑 + **真后端导出**）。生成顺序是**先规划页序 → 再生成 → 后拼接**：目录页码、封面孕期信息与统计、总体积防护都出自同一张规划表；老数据 `file_size=0` 靠磁盘 stat 兜底；成功并入的 PDF 原件**不生成占位页**（否则 `copyPages` 会把废弃页对象留在 context，产物级判据是遍历 `/Type /Page` 字典数 === 页面树页数，检测器自带孤立页反例）；PDF 元数据带中文统计串供机读；换页 2→3 页、原件损坏降级各跑一遍。🔴 断言**不能**写 `meta?.a === meta?.b`：导出失败时两边同为 `undefined` 会假绿（本轮真实反例注入实测抓到 3 条）。夹具用两张 JPEG —— 带 alpha 的 PNG 会额外生成 `/SMask`，同样算 `/Subtype /Image`，按图片对象计数会多算 1 |
| 改单份检查单的存储 / 查看（`routes/checkup.js`、`services/report-meta.js`、产检排期页、`api/checkup.ts`） | `verify_checkup_report_view.js`（元数据真源纯函数真跑 + 源码契约自带反例 + **真后端**：伪 PDF 上传被拒且不落盘、真 PDF/PNG 上传、列表归一字段、预览 inline / 下载 attachment / 不带参数保持老语义、中文名 RFC 5987、mime 投毒、SVG 永不 inline、越界 403、老数据 `file_size=0` 用 stat 兜底）。🔴 缩略图判据**不能**写死 `file_type === 'image'`（库里存的是扩展名，恒假）；`canInline` 只认白名单种类 + 白名单 MIME；归一字段是**读时新增**，不许覆盖 DB 的 `file_type`（迁移护栏直接查表断言 `jpg`） |
| 改孕期纪念册 / 原始文件包（`export.js` 的两个 `/export/checkup-*`、产检页两个导出按钮、`api/export.ts`） | `verify_checkup_keepsake.js`（章节与 ZIP 路径**纯函数真跑** + 零写入源码契约与反例 + **真后端**：导出前后五张表逐行、磁盘逐文件 sha256 全量比对）。🔴 收录 `checkup_report` **和老版 `checkup_photo`**，旧数据缺列 / `file_size=0` / HEIC 兄弟 `.jpg` / 两种落盘目录一律**读时补齐**，不回写、不移动、不删除；静态零写入扫描必须连**路由调用的 helper** 一起扫（只扫路由体可被绕过，真实反例注入实测过）；空章节不出扉页，页数按预检动态算而不是写死；ZIP 清单写清来源表，文件名里的 `..` 要整段净化；体积超限前端 `over_limit` 必须提前拦，否则隐藏直链会把 1001 的 JSON 存成 `.pdf`；🔴 **两个接口的体积上限必须不同**（纪念册 300MB 要把 PDF 原件读进内存，ZIP 是流式打包 1GB）——沿用同一个上限会让「超限 → 提示去下载原始文件 → 原始文件也超限」变成死胡同，D 段用 `file_size` 虚高 400MB 的**独立 DB 副本**起真后端，验证纪念册返回 1001 JSON 而原始文件包仍是真 ZIP；🔴 候选链 `_ckImageCandidates` **不许因登记原路径失效就早退**（否则恰好漏掉最需要兜底的旧数据），`_ckPrepareSizes` 要把实际打包路径落到 `it._originPath`，让「纪念册显示 / 体积 stat / 原始文件包取回」共用同一份口径 —— A 段纯函数真跑 + C 段夹具（登记 `.heic` 已删、只剩转码 `.jpg` 仍要进 ZIP，清单如实标注「转码副本/缩略图」）；清单逐格净化制表符与换行，防伪造整行；前端除 `over_limit` 外**还要拦 `readable=0`**，E 段独立 DB 副本起真后端证明此时直链返回的是 1001 JSON，不拦就会把 JSON 存成假 `.zip` |
| 改相册 / 检查单「按孕周分册」导出（`export.js` 的 `_weekKeyOf` / `_weekGroupName` / `_ckWeeklyPlan` / `_mergeCheckupParts` 的 `outStream` 分支） | `e2e_album_weekly_zip.js`、`e2e_checkup_weekly_zip.js`（静态契约 + 反例注入自检 + `check=1` 预检 + **真 ZIP 解包** + 每册 pdf-lib 重新打开验页数/元数据）。两条产物**共用**孕周归一与 4 周一夹口径，改 `_p2` 或 `WEEKS_PER_GROUP` 会同时打红两边；检查单每册要单独 `_ckPlanBook` 重算目录页码，不能从整本截一段；峰值锚在单册靠「合并器 `outStream` 落临时文件 + `store: true`」，改回攒 Buffer 数组会让内存随总册数涨；数据口径是 `checkup_report`（不是纪念册的 `_collectKeepsakeItems`），旧整本路由必须保留 |
| 改 WebSocket / `server.js` 的全局异常兜底 | `probe_websocket_hardening.js`（静态契约 10 条 + 逐条反例注入 + **真子进程**：畸形 upgrade 目标 / 非 WS 路径 ×20 / `null`·标量·坏 JSON 报文 / 正常 hello 与两种 ping-pong / fnos 401 与 101 / 每一步都查进程存活）。🔴 `upgrade` 与 `message` 是 EventEmitter 回调，Express 的 error handler 一个都拦不到；`server.js` 的 `uncaughtException` 会「补落盘后 `process.exit(1)`」，所以**一条畸形请求就能让整台应用退出**。三条硬口径：解析 `new URL` 自带 try/catch、每条 return 路径都 `rejectUpgrade()` 关 socket（没有第二个 upgrade 监听者，只 return 就是永久挂 fd）、`JSON.parse('null')` 合法要先降成 raw 再读 `.type` |
| 改备份/恢复/导出时长、`api/client.ts` 超时、`api/export.ts` 长任务封装 | `probe_long_task_timeouts.js`（7 条静态契约逐条反例 + 数值口径真解析 + 心跳真起 express 发请求 + CGI 入口已下线的反向断言）。🔴 口径基准：按孕周分册导出实测 45 张/368MB 约 **250s**，所以长任务 ≥ 300s；`client.ts` 普通请求**仍须 30s**（断网不能干等 10 分钟），只有 `/backup`·`/restore`·`/restore-latest` 显式带 `LONG_TASK_TIMEOUT`；网关 300s 读超时靠服务端 `long-task-keepalive` 心跳顶住（20s 一次，且必须接管 `res.json`）。🔴 2026-12-11：`app/ui/index.cgi` 已随官方移除该方案下线（统一网关直连 `app.sock`），原「前端 === CGI 600s」硬断言改为「包里不得出现 CGI 入口」的反向断言 —— 别把 index.cgi 又捡回来，否则长任务口径会重新分叉成两套。超时拦截器必须把 `ECONNABORTED` 翻成「服务端可能仍在处理，请勿重复操作」—— 否则用户会把还在跑的 `/restore-latest` 再点一次 |
| 改两个恢复入口「清空哪些表」的语义（`/restore`、`/restore-latest` 里的 `ALL_TABLES` 循环） | `e2e_restore_empty_vs_missing.js`（静态接线 + **真后端** 4 组：空数组 ⇒ 清空、缺键 ⇒ 保留、非数组 ⇒ 保留、`restore-latest` 同口径）。🔴 「键在但为空」与「键不在」必须是两件事：旧实现只看 `rows.length`，把空表当缺表跳过 —— 有 `pregnancy` 外键的 13 张子表被级联清空，没有外键的 7 张（`checkup_report` / `checkup_photo` / `lab_result` / `contraction_session` …）却原样留着；「恢复成功」之后既不是备份状态也不是恢复前状态，还会造出 `checkup_id` 指向已不存在产检的悬空行（界面看不到，检查单合集导出会带上）。反向验证过：把 `DELETE` 改回 `if (rows.length > 0)`，这套当场红 5 条 |
| 改 `tools/verify/rules.js` 的规则表 / 新增后端模块 | `verify_rule_coverage.js`（56 个后端源文件逐个 `pick()` 断言被命中、规则里引用的套件名真实存在、假路径反向自检、四条关键映射钉死、`boundary` 正则命中自证）。🔴 故意**不做** `.*` 式 catch-all：一条兜底规则就能让「覆盖率」永远绿，而「跑的是不相干套件」比「没覆盖」更危险。新增文件没挂钩 ⇒ 这套红，逼你决定它该由谁守。历史上 `boundary` 规则把 `$` 锚在整个分组末尾，`services/(paging|gestational-calculator)` 分支从未生效过 —— 写着 ≠ 生效 |
| 改导出落点的白名单 / ACL 校验（`_exportAllowedRoots`、`_backupSearchRoots`、`services/export-write-gate.js`） | `verify_export_write_gate.js` + `e2e_export_dir.js`、`e2e_restore_dirs.js`。🔴 官方 FAQ 要求「只接受 `/vol*` 下的绝对路径，**再限制到应用已获授权、且当前用户有权访问的目录**」；写侧闸门三条分支里，「开放 API 查不到」必须**放行**（非 fnOS / socket 不通时不能把导出整体废掉），只有明确 `writable=false` 才拒；对**尚不存在**的目标目录要查它**最近已存在祖先**的 ACL（拿目标本身去问，系统只认真实路径，必回不可写） |
| 改分册导出的临时目录 / 断连处理 / `res.on('close')` | `probe_export_abort.js`（两条分册路由各 7 条静态契约逐条反例 + **真子进程**：12 个孕周=12 本册、收到响应头即断开，preload 计数实际开了几本册）+ `e2e_album_weekly_zip.js`、`e2e_checkup_weekly_zip.js`。🔴 只 cleanup 不置 `aborted`，服务端会白烧掉剩余 N-1 本册；判据是 `!res.writableFinished`（正常完成不误判），且必须先 `destroy()` 正在写的流再删目录（Windows 句柄没关时 `rmSync` 会留残骸）。循环里 `archive.abort()` + `return`，catch 里 `aborted` 直接返回并留一条可观测日志 —— 别把客户端 EPIPE 记成导出失败 |
| 改到点提醒 / 推送夹具的时钟 | `verify_dose_push.js` + `verify_harness_discipline.js`（R9-fixed-clock）。🔴 夹具写死「还没到点」的 `23:00`，而引擎 `CATCHUP_WINDOW_MIN=180` ⇒ 本机 23:00~次日 02:00 跑全量 CI 时它变成「已到点可补推」，套件自己假红。参考时钟必须是固定 `new Date(YYYY, M, D, h, m)`，不许用本机 `new Date()`；断言一条都不放宽 |
| 改 `/storage-info`、授权目录诊断、鉴权分档 | `probe_storage_info_diag.js`（6 条静态契约逐条反例 + **fnos 真服务**三种身份：匿名 401 / 普通成员 `diag=null` 且响应体搜不到 `trim_env`·`app_dir_entries`·`pid`·`uid` 等 9 类指纹 / 管理员 diag 完整）+ `e2e_export_dir.js`、`verify_admin_gate.js`。🔴 挂 `verifyAuth` 不够 —— 网关已认证的家庭成员照样能拿环境指纹，必须按 `is_admin` 分档；普通成员的日常字段一个都不能少，前端 `v-if="diag"` 保证 null 时收起排查区而不是白屏 |
| 改月子（产后 42 天）记录 / 倒计时 / `routes/postpartum.js`、`PostpartumView.vue`、`api/postpartum.ts` | `verify_postpartum.js`（**真后端**：分娩当天算第 1 天、42 天倒计时、一天一条 upsert 覆盖而非新增、未来/分娩前日期拦截、字段越界不落库、两份档案互不串数据、备份白名单含新表新列；断言器自带「会红」自检） |
| 改前后端接口 | `verify_api_contracts.js`、`verify_upload_field_names.js` |
| 动用药/补充方案、打卡、到点提醒 | `verify_dose_rules.js`（**纯函数 17 项**：7 天节奏串正反例，专防"静默错判该不该吃"；自带 `TZ=Asia/Shanghai`）+ `verify_dose_plan.js`（真后端：建/校验/孕周·日期·频率约束/打卡幂等/撤销/停用/删连带）+ `verify_dose_push.js`（到点只推该推的、**打卡后当天不再推**、开关生效、日志可机读） |
| 动产检排期 json 的 id / 改 pregnancy·schedule_dates·custom_checkup·reminder 四表 | `probe_push_schedule_impact.js`；改排期周窗 / description 文案再跑 `verify_checkup_schedule_data.js`（结构 15 条 + `week_range` 与 `week_start/week_end` 对齐 + description 的「X-Y周」必须落在本条周窗内 + 五种坏数据反例，2026-12-21 起） |
| 改 `saveDb` / 落盘逻辑 | `t9_verify_db_fixes.js`、`verify_db_persist.js`、`probe_write_durability.js`（**D1 端到端层**：真后端四类业务路径 → SIGKILL 硬杀 → 重启读库 + 叠加写入不盖回）、`verify_write_persist.js`（**D1 单元层**：事务时序语义 + 打桩删 markDirty 的源码级反例）、`probe_async_save_race.js` |
| 改结构迁移 / `SCHEMA_VERSION` / `cmd/upgrade_init` | `probe_schema_version.js`（静态契约 + 真跑 `initDb` 三场景：老库版本推进、降级库报未就绪、全新库写版本；两个摘语句反例）。**回落口径**：迁移失败绝不推进 `user_version`；`upgrade_init` 只复制快照、不动原库 |
| 改 `server.js` 启动流程 / 落盘 fsync / 自动备份 | `probe_data_safety.js`（fsync 静态契约 + 真跑 `initDb` 验每日备份幂等/保留 7 份/不碰 `backup_*` + **真起两个进程**验第二个被拒、崩溃残留锁能接管 + **恢复码闸门**：没设码/错码/改码不带旧码一律 403 且库里零写入、错码不许覆盖已有记录）。🔴 单实例锁必须在 `initDb()` 之前：`initDb` 末尾会 `saveDb()`，晚一步就会用旧快照盖掉对方的新数据。🔴 闸门断言不能只看 403：先删后写再回滚也能返回 403，必须回头查数据 |
| 改 `server.js` 路由挂载 / 任何 `routes/*.js` | `probe_route_load_fail.js`（**故意弄坏一个路由文件**再真起服务：health 必须 `degraded` + `routes_failed=1`，坏掉那块 404 是 JSON 信封，别的模块照常 200）。🔴 路由是逐个 try/catch 挂的，一个语法错只让**那一整块功能消失**、进程照常 200 —— 2026-12-07 真实踩到（`restore-code` 语法错 ⇒ 备份/恢复/导出整块 404，服务看着一切正常） |
| 改 `services/data-perms.js` / 启动期数据目录权限 | `probe_data_perms.js`（真建目录树、真 `chmod`、**真读回 `stat.mode`**：子目录 0700、**根目录也 0700**、文件 0600、符号链接目标不被改动、同版本跳过、换版本重扫、失败项被统计且 marker 为 `版本:partial`）。Windows 上自动转交 WSL 跑（本机 `wsl` 不在 PATH，用 `C:\Windows\System32\wsl.exe`），无 WSL 时 SKIP 不阻塞。🔴 这段迁移写了大半年却**从未被真正断言过** —— Windows 上一直 early-return；首跑即抓到真 bug：根目录没被归一（775 保持）。🔴 看门狗别只看 `failed` 计数，要读回 mode：`chmod` 在 root 下「成功」不等于权限真的变了 |
| 改配色 / 主题令牌 | `audit_checkup_colors.py` 等 5 个配色审查脚本 + `_check_chart_ink.py` |
| 改 `cmd/upgrade_init` | `test_upgrade_init.sh` |
| 改打包脚本 / 签名包（`build.ps1` / `fix_fpk_modes.js`） | `verify_fpk_integrity.js`（签名后不许改包：静态断言 `-FixModes` 守卫存在 + 解包逐项比对 `checksums.json` 与实际文件必须 0 处不符 + 两个反例）。2026-12-05 事故：签名后跑权限修正重压了 `app.tgz` 却没更新清单 ⇒ 开发者中心拒收，而构建/解包验证全绿 |
| **发版 / 改版本号 / 改 `manifest`** | `verify_pkg_versions.js`（manifest 之外的 3 处：frontend / server 的 `package.json` + `package-lock.json` 的两处自指版本）。**改完 `manifest` 必须 `cd frontend && npm run build`**（版本号被 `vite.config.ts` 的 define 烤进产物，不重建 ⇒ 包里还是旧号）；打包前 `build.ps1` Step1 会再跑一遍同一份判定（fail-closed） |
| 动媒体解码 / 缩略图 / HEIC 转码 / `services/media-exec.js` / 内存相关 | `probe_media_watermark.js`（真起 server.js + 真 HTTP + 真 12MP 原图，判四段：**稳态**静置后主进程 RSS ≤ 220MB、**回落**相对基线涨幅 ≤ 60MB、**隔离**子进程 `runs ≥ 张数` 且 `in_process=0`（Linux 另判子进程峰值 ≥ 80MB）、**HEIC 单进程**传一张 HEIC 只 `runs+1`（优化前 +2）、**长跑**后 1/3 均值 − 前 1/3 均值 ≤ 30MB）。🔴 12MP 原图在主进程里解码实测 106MB→326MB 且 GC 不回落，一张就把 RSS 钉在 300MB（用户反馈的「运行久了 300M+」）；解码必须留在子进程，**退回主进程时「缩略图仍生成成功」不会红**，所以判据必须看 `media_worker.runs` 与主进程 RSS 双轨，不能只看接口 200。真机长跑用 `--minutes=1440 --interval=300 --upload-every=3`，CSV 留在设备上看趋势 |

