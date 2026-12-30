# 更新日志 / Changelog

所有显著变更都会记录在此文件 / All notable changes are documented here.

---

## [0.0.42] - 2026-12-30

### 修复 / Fixed

- **日记 PDF 彩色照片变灰 / EXIF 竖拍照片被拉扁**：导出日记 PDF 时嵌入的照片此前会被转成灰度且按 EXIF 标记的方向被压扁；现在保留彩色并读取 EXIF Orientation（1–8）自动转正、保持原始宽高比（`3812e88`）。
- **统计导出最近记录列与区间提醒**：统计汇总导出新增「最近记录」列与参考区间提醒（偏高/偏低项计入 `alertCount`），导出日志同步记录提醒数（`b0ec93a` / `1ceabf5`）。
- **记录备注按记录项隔离（2026-12-29 用户反馈）**：此前所有快捷小弹窗共用 `daily_record.note`，在「分泌物」写的备注会出现到「皮肤状况」「孕囊」等其它记录项。新增 `daily_record.record_notes`（JSON `{ 记录类型: 备注 }`，旧库自动补列、备份/恢复同步覆盖），快捷小弹窗、大弹窗编辑与列表/统计只读写各自记录项的备注；空串清除该键、单键最多 500 字/60 项，后端合并写入不会因一项保存覆盖同日其它备注，并拒绝原型污染键与非法键/控制字符；「当天备注」统一改为「备注（可选）」。
- **所有记录项补齐独立备注（2026-12-29 用户反馈）**：给此前没有备注入口的「症状 / 营养补充 / 好习惯 / 饮食」快捷小弹窗和大弹窗都补上「备注（可选）」，各自写入 `record_notes[<记录类型>]`；自定义记录项也按 `record_notes[<自定义项 id>]` 独立预填、保存与清除；清单/大弹窗仍保留心情、爱爱的专属备注，不再共用任何按天备注。
- **备注体系完善（2026-12-29 续）**：计划弹窗补上独立备注并存入 `reminder.notes`（首页计划待办与记录页列表都能看到）；睡眠时段拆到独立列 `sleep_start` / `sleep_end`，日记正文拆到 `diary_html`，不再与共享 `note` 互相覆盖（旧数据读取兼容旧 `note`，编辑保存/删除时按格式安全迁移清理）；记录列表按各项显示自己的备注（心情 `mood_note`、爱爱 `intimacy_note` / `record_notes.intimacy`、计划 `reminder.notes`、其余 `record_notes[type]`）。
- **记录项备注跨日期串台（2026-12-30 续）**：记录页 41 个内置快捷小弹窗与自定义项弹窗在弹窗内切换日期时，原来只保留打开当天的备注/取值不刷新，直接保存会把 A 天的备注写进 B 天、覆盖 B 天原本写的内容。现在每个日期选择器都绑定 `onQuickDateChange` / `onCustomDateChange`：用户没手动改动过备注（睡眠还包括入睡/起床时段与质量；自定义项还包括取值与「清除本项」按钮状态）时，改日期会异步读取目标日期同一记录项自己的备注并同步（带请求序号防连续切换时旧响应盖回；用户手动改过则保留输入不动）；目标日期无记录时清空回默认；保存只落到当前目标日期。爱爱旧列 `intimacy_note` 在小弹窗/改日期/大弹窗保存时统一迁移到 `record_notes.intimacy` 并清空旧列，避免清空备注后旧列回退又显示旧值。
- **编辑弹窗单选按钮竖排/错位**：`AddRecordDialog.vue` 的 scoped `.form-group label { display:block }` 误命中 naive-ui 单选按钮根 `<label>`，收紧选择器为 `.form-group > label, .weight-unit-head > label`，并同步收紧 `global.css` 的同类规则，分泌物等单选项恢复横向排列。
- **单项记录无法删除**：记录列表每个有数据的条目新增垃圾桶删除按钮，编辑已有记录的弹窗新增「删除此项」；两者都只清空当前记录项的独占字段及其 `record_notes` 备注，同一天其它记录不受影响；清掉最后一项后自动清理当天空行（仍保留睡眠时段与日记正文保护）。
- **统计页备注串台**：`StatsPanel.vue` 数据表不再拼共享 `note`，按指标映射只取对应记录项的 `record_notes`，避免睡眠时段/日记 HTML/旧备注出现在体重、血压等其它统计表。

### 新增 / Added

- **统计汇总与每日记录清单 CSV 导出**：新增 `GET /api/v1/export/stats-csv`，按日输出统计汇总（含自定义记录项）与每日记录清单（当天记录、产检、日记），并支持 `date_from` / `date_to` 自定义区间与 `check=1` 可导出天数预检（`3d9d620` / `215e94b` / `b0ec93a`）。
- **统计页「今日孕程表」**：统计页头下方新增只读表单卡，按基础体征 / 产检·B超 / 化验指标 / 日常记录 + 自定义记录分组，汇总今天已记录的全部数据（值、该项独立备注、血压/血糖/胎心参考区间提示），今天没记录时给空态与「去记录今天」入口；下方图表区补「趋势曲线」「分布汇总」分区标题（按真实卡片显隐）。新增 `utils/today-form.ts` 纯函数与 `views/StatsView/TodayFormCard.vue`，`verify_stats_view` 扩到 260 项。
- **孕程表单深入完善（日期切换 + 表单→图表联动）**：表单支持前一天/后一天/原生日期选择/回到今天查看任意一天（日期下界与当前统计时段对齐，切时段回到今天）；抽出 `applySessionDaily` 让历史表单与曲线共用胎动/宫缩会话口径；43 个内置记录项建立 `FORM_TYPE_METRIC` 全量映射，所有 `MetricCard` / `SummaryCard` 补 `data-metric` 锚点，表单行内「查看 ↓」可直接滚动并聚焦/脉冲对应图表（自定义项走 `custom-<id>`，无卡片时不显示入口）；血压越界提示细化到「收缩压偏高 / 舒张压偏低」。`verify_stats_view` 扩到 303 项。
- **孕程表单视觉与手机端查看体验深化**：头部改为「图标 + 标题 + 已记录项数胶囊 + 参考提示项数胶囊 + 胶囊编辑按钮」；日期切换改为三段式 `‹ [日历图标 日期 今天徽标 ▾] ›`，历史日期出现「回到今天」，360px 以下隐藏「今天」徽标防挤压；手机端新增横向分组快捷定位条（点按平滑滚到对应分组标题并聚焦，支持减少动态效果、不隐藏任何数据）；分组改浅底卡片、含参考提示的分组加强调条；行内「值 + 提示徽标」与「查看 ↓」胶囊分列，备注跨列带左边线，可跳转行 44px 触控并带按压反馈；空态改矢量图标，新增日期/项数 `aria-live` 读屏播报；全部走主题令牌兼容深色模式。`verify_stats_view` 扩到 342 项（含手机宽度预览实测）。

- **六个页面视觉与交互重构**：记录页移除日历下方与条目重复的数值预览并保留条目自身数值，矮屏可收起日历；统计页顶部改为图标宫格全天概览、下方趋势与分布图，支持日期联动与指标跳转；首页重排孕周/预产期、快捷入口、今日提醒与月兔插画并跨日刷新；产检页新增环形进度、结果只读单与独立编辑、清空确认；设置页改为分类导航与关键词搜索；全部兼容深浅主题与手机窄屏（320–430px 无横向溢出）。
- **今日用药支持每天分次打卡**：方案可选按天或分时段（最多 6 个时间点），每次服药独立打卡与撤销；提醒按具体时段判断，不再早晨打卡后整天静默；新增按日期分组的历史记录，展示计划时间与实际打卡时间；旧方案默认按天，切分次后当天旧记录需确认归属，旧设备离线记录与备份恢复字段兼容。
- **手机网页与安卓客户端同步跟进**：Android 原生端重做首页、记录、统计、产检、设置与用药六页，接入分次用药与历史记录；手机网页端同步窄屏排版、日历收起与深色模式修正。

### 安全 / Security

- **Web 入口路径规范化防绕过**：拦截 `/pair%2ehtml`、`/%70air.html`、`/./pair.html`、`//pair.js`、`/docs%2f`、`/openapi%2ejson` 等与原路径等价的配对页/文档访问，以及编码/`..` 段的 API 权限绕过；畸形编码路径返回 400。
- **响应安全头补齐**：Web 通道统一带 CSP、`Cross-Origin-Resource-Policy: same-origin`、`Cross-Origin-Opener-Policy: same-origin`、`X-Permitted-Cross-Domain-Policies: none`、`X-Robots-Tag: noindex`，全局关闭 `X-Powered-By` 框架指纹；Web HTTP 服务设置 `headersTimeout=20s`、`requestTimeout=300s`、`maxHeadersCount=100`。
- **密码/会话细节加固**：常见词变形（如 `Password123!`/`Admin@123456`/主题词）纳入弱口令拒绝；`POST /web-access/password` 支持 `public_mode` 意图提前按公网 ≥10 位校验；登录轮换与退出同时识别 LAN/Secure 两个 Cookie 名，退出和失效响应同时清除两个 Cookie 名；退出/崩溃前补落盘 Web 会话。
- **免责声明 v2**：新增「合法使用与家庭授权」；补充反代/CDN/WAF 不缓存与日志权限、公网安全事件处置步骤、Web 会话不提供备份恢复权限与离线备份验证责任。

### 完善 / Polish

- **真实局域网入口**：配置状态新增 `lan_urls`（按 `192.168`/`10`/`172.16-31` 优先排序，过滤回环、Docker/虚拟网桥与链路本地地址），设置卡片直接列真实地址并逐个复制；仅监听回环地址时给出明确告警而不是显示不可用占位符。
- **Web 访问设置面**：密码框显示/隐藏切换、8/10 位与字符种类/两次输入一致性实时提示；公网模式选中但密码不足时先本地拒绝；免责声明升级后卡片展示 fail-closed 重新确认入口。
- **登录页体验**：429 按 `Retry-After` 显示倒计时并禁用提交；Caps Lock 状态提示；保留错误/状态重试与完整免责声明入口。
- **设置入口与反代示例一致**：Web 登录页、安装向导、启动日志与文档中的设置路径统一为「设置 → 组网与 Web 访问」；设置卡片的 Nginx 反代示例补齐 `proxy_set_header Host $host;`（与 `docs/v0.0.41-web-access.md` 一致）。
- **记录数值小数位**：设置 → 记录单位新增 0–3 位小数偏好（默认 2 位、仅保存在本机 localStorage，末尾 0 不补）；记录列表、今日预览、首页、统计与快捷记录预览统一按偏好四舍五入展示（快捷记录追加时若四舍五入后算式不成立，改显示 `20 → 21` 箭头式预览，不伪造算式），越界提醒仍按原始数值判读；编辑回填与单位切换只换算不舍入（61.25 kg / 36.55℃ 等原值不会被展示位或旧固定位数改写），库内原值、导出、备份与纪念册不变；设置项带随选项变化的实时示例（61.255 / 36.55，0–3 位一眼可辨）。

### 稳定性 / Stability

- **Web 监听启停竞态加固**：启动尚未完成就被停止/替换时，迟到的 `listening` 回调会立刻关闭新 Server（避免「已关闭但端口仍在监听」的幽灵端口）；旧 Server 迟到的 `error` 不再覆盖当前 `last_error`、写日志或记 `listen_fail` 审计；运行期 error 也会释放监听句柄。回归新增「启动→立即停止→同端口重启」实测。
- **落盘竞态加固**：`saveDbAsync` 的过期检查通过后、`rename` 完成前若又有新写入，旧快照返回成功时曾误清 `_dirty`，导致新数据退回到最多等 30 秒兜底（硬杀即丢）；现在只有取快照后 `_writeCount` 未变才清脏标记，否则保留并 5ms 内补落盘。`verify_write_persist.js` 新增 G 段真子进程竞态回归。
- 补充 `headersTimeout`/`maxHeadersCount` 基础抗慢速连接限制；退出/异常退出时同步落盘 Web 会话状态。

### 测试 / Tests

- **记录备注隔离与单项删除回归**：`verify_record_entrypoints` / `verify_record_page_functions` 更新共享备注旧断言为按项隔离语义，并覆盖后端 record_notes 合并/清空/长度/原型污染/非法键与前端清除工具的纯函数/行为断言；新增真后端 + 真浏览器端到端 `shot_record_notes_delete.js`（桌面 1280×1000 与手机 504×900 各 44 项全通过），覆盖分泌物/皮肤/孕囊互不串备注、编辑弹窗单选横向、大弹窗与列表两条单项删除链路、删空清行、统计表备注隔离，以及症状/营养补充/好习惯/饮食的独立备注保存、列表展示与大弹窗编辑互不串台；本轮再补计划备注（写入 `reminder.notes` 并在首页待办与列表显示）、睡眠起止时间独立列 `sleep_start`/`sleep_end`、日记正文独立列 `diary_html` 的存取互不覆盖/旧 `note` 兼容清理断言（`verify_record_entrypoints` 350 项、`verify_record_page_functions` 326 项），真浏览器 E2E 虚拟时间预算调到 600000 以适配当前页面耗时；再增真后端 + 真浏览器端到端 `shot_record_note_date_sync.js`（桌面 1280×1000 与手机 504×900 各 24 项全通过），覆盖分泌物/睡眠/爱爱旧列/自定义项在弹窗内改日期时备注与取值跟随目标日期、手动改动不被覆盖、保存只写目标日期不串改当天数据；登记进 `rules.js` 与 `run_all_suites.js`（全量 146 套）。
- 新增 `tools/verify/verify_web_access.js`（真启动 server.js + 临时库 + 动态端口）：覆盖纯策略（白名单/路径规范化/密码/公网地址归一/同源/可信代理/限流/Cookie/免责声明）、默认关闭、开启/改密/审计、匿名面与静态屏蔽（含编码/点段/重复斜杠等价路径）、伪造网关头与设备令牌、登录/Cookie/CSRF/权限矩阵/导出/跨会话 CSRF/轮换/踢出/退出/持久化、公网模式（免责声明确认/HTTPS/HSTS/Secure Cookie/Origin/体积/WS/响应安全头）、关闭重开、备份恢复后失效、双重限流、敏感信息全盘扫描、端口占用回滚、前端静态契约与 PWA；登记进 `rules.js` 与 `run_all_suites.js`（全量 145 套）。
- 本地真浏览器（Edge 手机视口 390×844，隔离构建 UI + 真 server 临时库）覆盖设置页 Web 访问卡/密码校验/局域网开启/登录页/错密与正确登录/刷新恢复/权限拒绝/相册隐藏 NAS 上传/设置页受限与退出/管理员踢出/公网模式弹窗与 HTTPS 强制/关闭停监听，共 65 项全通过。

## [0.0.41] - 2026-12-26

### 新增 / Added

- **独立 Web 访问（默认关闭）**：仅飞牛网关管理员可在「设置 → Web 访问」开启；独立端口默认 `7803`（`PJ_WEB_PORT`/`PJ_WEB_HOST` 可配），复用同一套后端与前端，固定前缀 `/app/pregnancyjournal/`。支持局域网 HTTP 直连或自配 HTTPS 反向代理公网访问（公网地址归一为 `https://.../app/pregnancyjournal/`）。
- **家庭访问密码与会话**：全家共用一个访问密码（不做多账号）；密码仅存 `scrypt` 加盐哈希；随机会话令牌写入 HttpOnly + SameSite=Lax Cookie（HTTPS 下使用 `__Host-` + Secure），30 天闲置 + 90 天绝对过期；服务端只存令牌 SHA-256；登录轮换、退出/踢出/改密/关闭开关/切换模式/恢复数据库均使旧会话失效。
- **公网反代与软件内安全**：公网模式强制强密码（≥10 位且非弱口令）、HTTPS（非 HTTPS API 403 / 页面 302，仅留最小 health）、Secure Cookie、HSTS 与配置的 Origin 校验；会话级 CSRF 头 `X-PJ-CSRF` + `Sec-Fetch-Site`/Origin 同源校验；只信 `PJ_WEB_TRUSTED_PROXIES` 的 `X-Forwarded-For`/`X-Forwarded-Proto`；单 IP 5 次与全局 30 次失败双重限流（429 + Retry-After）；Web 入口删除 `X-Trim-*`、不认设备令牌、不挂 WebSocket，屏蔽 `/docs`、`/openapi.json`、`/redoc`、`/pair*`、`/ws`；匿名面只留登录页/静态资源/登录/status/disclaimer/最小 health；请求体前置限额（登录 4KB、匿名 16KB、仅有效会话 10MB）；审计 `<DATA_DIR>/audit-web-access.log`（0600、2MB 轮转），凭据不落日志/响应。
- **最小权限矩阵**：Web 会话允许日常记录、相册本地上传、产检/报告（本地选择）、日记、统计、提醒/清单等业务读写与 8 个页面级导出 GET；服务端拒绝整库备份/恢复、导入、恢复码、NAS 目录浏览/按路径导入（含任意 `.../from-nas`）、`/app-config`、同步/对账、设备配对、推送、日志、`/uploads` 与 Web 访问管理；前端同步隐藏 NAS 导入、备份/推送/日志/Web 配置等入口。
- **免责声明与隐私说明**：唯一真源 `services/web-disclaimer.js`（版本 `2026-12-26-v1`，7 段）；公网模式开启前强制勾选确认并记录版本/时间/管理员；版本变更需重新确认；登录页底部短提示、设置页「免责声明与隐私」入口、Web 会话设置页同步展示。
- **轻量 PWA**：`manifest.webmanifest` + 180/192/512/maskable 图标 + iOS/Android meta，可添加到主屏幕；不注册 Service Worker、不做离线数据缓存。
- **文档与向导**：新增 `docs/v0.0.41-web-access.md`（启用步骤、Nginx 反照样例、可信代理配置、安全清单、权限矩阵、故障排查、已知边界）；安装向导与隐私政策补充可选 Web 访问说明。

### 安全 / Security

- 修复登录响应泄漏管理状态（`status` 内全部会话列表、可信代理与最近审计）的问题：登录只返回当前会话 `csrf_token`/`session_id`/过期时间。
- 修复权限矩阵遗漏 `/restore-latest`、`/files`、`/photos/nas`、`/photos/from-nas` 与动态 `.../from-nas` 的问题；Web 匿名业务请求体限额从 10MB 收紧至 16KB（仅有效会话允许日常 10MB）。
- 修复 Web 入口 `status`/`health` 在会话识别前提前返回导致刷新后读不到登录态与 CSRF 的问题。
- 修复公网模式下缺少密码时先弹免责声明、提交后才报错的交互；先校密码强度/公网地址，再进入声明确认。

### 稳定性 / Stability

- 监听失败（端口被占/地址不可用）返回 409/1004 并回滚配置、记录 `last_error`，主网关健康不受影响；端口释放后可重试。
- 配置与密码写入走 `write-queue` 串行；Web 通道初始化/监听异常只记日志，不影响飞牛统一网关与设备通道。

### 测试 / Tests

- 新增 `tools/verify/verify_web_access.js`（真启动 server.js + 临时库 + 动态端口）：覆盖纯策略（白名单/密码/公网地址归一/同源/可信代理/限流/Cookie/免责声明）、默认关闭、开启/改密/审计、匿名面与静态屏蔽、伪造网关头与设备令牌、登录/Cookie/CSRF/权限矩阵/导出/跨会话 CSRF/轮换/踢出/退出/持久化、公网模式（免责声明确认/HTTPS/HSTS/Secure Cookie/Origin/体积/WS）、关闭重开、备份恢复后失效、双重限流、敏感信息全盘扫描、端口占用回滚、前端静态契约与 PWA；登记进 `rules.js` 与 `run_all_suites.js`（全量 145 套）。
- 本地真浏览器（Edge 手机视口 390×844，隔离构建 UI + 真 server 临时库）覆盖设置页 Web 访问卡/密码校验/局域网开启/登录页/错密与正确登录/刷新恢复/权限拒绝/相册隐藏 NAS 上传/设置页受限与退出/管理员踢出/公网模式弹窗与 HTTPS 强制/关闭停监听，共 65 项全通过。

## [0.0.40] - 2026-12-25

### 修复 / Fixed

- **组网配对页不显示配对码**：strict CSP（`script-src 'self'`）拦截 `pair.html` 内联脚本，导致按钮事件未绑定、配对码区域一直隐藏；脚本外置为同源 `pair.js`，`verify_csp_header` 新增静态页内联脚本检查，并登记进规则表与全量运行器。
- **产检报告识别偶发 400**：修复请求体为 null 时被严格 JSON 解析拒收的问题（`ceda135`）。

### 新增 / Added

- **B 超孕囊记录支持填写大小（三径）**：报告单上的 `14×13×10mm` 可直接按「长 × 宽 × 高」录入并保存为 `gestational_sac_size`；平均直径按三径均值自动计算（14、13、10 → 12.3mm），记录列表、当天预览、统计趋势、CSV/备份导出同步；只给平均直径的旧记录与旧客户端仍兼容。
- 回归护栏：`verify_record_entrypoints` / `verify_record_page_functions` 覆盖孕囊大小规范化、均值计算、PUT 重算、非法输入拒绝与旧值保护。

## [0.0.39] - 2026-12-13

> 这一版还没正式发布，改动都记在这里，不再单独跳版本号。

### 新增 / Added

**安卓端：首页「今日汇总」读失败口径收口 + 时钟补「上次对时」（2026-12-24，第 282 轮主线）**

- `ui/TodayScreen.kt`：`GET /dashboard` 失败时工具卡数字只有本机那份 ⇒ `localOnly = true` 让 `statFetalMovement` / `statContraction`
  在数字前写「本机记的 · 」、空态改成「本机今天还没记 · 点「记一笔」」（原来那句「今天还没记…」在断网时替数据下了假结论）；
- 宝宝成长曲线 / 产检建议「读过但没读到」时以前整块消失（和「本来就没有」长得一样）⇒ 空着且 `dashFail != null` 时补一行
  `DashMissingNote`（文案仍走 `failHintOf()`，**两块都缺时合并成一行**，且不带按钮 —— 重试入口仍在提醒看板那张卡上）。
- `data/ServerClock.kt`：新增 `META_CHECK_AT`「最后一次对上 NAS 时钟的设备时刻」，`Date` 头与 `/sync/state` 两条校准路径都写；
  `ui/MeScreen.kt` 同步卡那一行追加「，上次对时 HH:MM」——旧偏差不再看起来和刚校的一样可信。
- 真跑（release `10:52` 批次）：飞行模式冷启首页 → 「本机今天还没记 · 点「记一笔」」+ 合并缺失行
  「连不上 NAS……宝宝成长曲线与产检建议没丢」；关飞行冷启 → 工具卡与曲线卡全部回来；设置页读到「上次对时 10:38」。
  LESSONS **L-500**。

**安卓端：相册页读失败收编进 FailLine + 图片缓存把 cacheDir 临时件纳入水位（2026-12-24，第 280 轮主线）**

- `ui/AlbumScreen.kt`：`listFailed: Boolean` → `listFail: FailKind?` + `listDetail: String?`（布尔降级为派生值）；
  空态两处（档案没拉到 / 照片没拉到）换成 `FailLine(kind, subject, detail, onRetry)`，撤掉重复的「重新加载」按钮；
  有照片时刷新失败的 toast 与上传弹窗里「档案没拉到」那句同样走 `failHintOf()`。
  两种失败来源分开取：业务接口失败留异常对象，档案失败读 `SyncStatus.failKind / lastError`。
- `net/Errors.kt`：`failHintOf()` 兜底句改成主语可变（原来写死「这不代表你没建档」，相册问的是照片）。
- `data/CacheJanitor.kt`：水位与淘汰补上 `cacheDir` 根下的 `dl_*`（下载中转）/ `pj_shrink_*`（压缩中间件）——
  原来只数 `photos/videos/videothumb` 三个子目录，这两类谁都不清也不计数；淘汰带 1 小时年龄保护 + outbox 行保护，审计单列。
- 真跑（release）：切孕期造真空态 → 断网冷启得「照片没丢…联网后会自动补上」+ 48dp「重试」→ 关飞行点重试 8s 恢复
  → 切回原孕期相册 4 张（服务端 `pregnancy_photo` 4 行 `updated_at` 未变、`is_active=1` 仅 1 行）。LESSONS **L-498**。

**安卓端：首页提醒看板读失败分档 + 当场重试（2026-12-24，第 279 轮主线）**

- `ui/FailLine.kt`（新增）：错误三态模板的一行版式 —— 文案只从 `failHintOf()` 出，12sp/19.2sp/`onSurfaceVariant`，
  「重试」按钮只在 `FailKind.worthRetry()` 为真时出现，触控 ≥48dp，整行 `liveRegion=Polite`；`docs/android-ui-spec.md` §6 补五条细则。
- `ui/TodayScreen.kt`：`runCatching{}.getOrDefault(HomeDash())` 会把异常吞掉 ⇒ 改 `getOrElse` 留异常，出 `withContext` 后
  在主线程转 `FailKind` + 服务端 message；`LaunchedEffect` key 加 `dashKick` 实现「重试」，进 effect 先回加载态。
- `ui/ReminderBoard.kt`：`serverFailed: Boolean` → `serverFail: FailKind?` + `serverDetail` + `onRetryDash`，
  失败分支用 `FailLine(subject="提醒")` + 保留「本机没有 ≠ NAS 上没有」那句边界。
- 真跑（release）：飞行模式冷启 → 看板分档句 + 重试按钮（`r279-01`）；关飞行点重试 → 恢复「孕期计划 4 项」
  与四条提醒、用药卡回正常态（`r279-02`）。LESSONS **L-497**。

**验证与文档：补推触发点「网络由断到通」取证 + 两条台账纠偏（2026-12-24，第 278 轮孪生轮，无代码改动）**

- 真跑（release 1.0.0）：飞行模式勾掉清单「身份证」（`5/55 → 4/55`）→ App 停清单页前台不点任何按钮 →
  关飞行模式 → 先 `pushed=0` + 三次退避 `4899/15151/36789ms`（op 留 outbox）→ 网络起来后
  `round done: pushed=1 pulled=1 err=null`（`quiet=63ms`）→ 设置页 `上次同步 08:33 / 待上传 0 / 冲突 0 / 失败 0` →
  服务端 `checklist_item 1d4133c7-… is_checked=0 updated_at=00:33:31`、全表仍 178 行。证据 `r278-01/02/03`、`r278-q.js`。
- 台账纠偏：README「二、待补」里「提醒 `title`/`notes` 明文落盘」为过期结论（第 264 轮已入密），本轮改正；
  `release-checklist.md` §D 增一行指回表 1b/1c，避免把已修项当欠账重跑。
- LESSONS **L-496**：`checklist_item` 里「身份证」同名 4 行，按 name 回读会看错，判据必须
  `checklist_id` + `name` + `updated_at` 是否等于本次推送秒。

**安卓端：记录页多字段弹窗草稿升级为整份快照（2026-12-24，第 277 轮主线）**

- `ui/MetricEdit.kt`：`MetricDraft` 加 `extra: Map<String,String>`，草稿 payload 加 `x` 字段 —— 主值仍写 `v`
  （**老草稿原样能读，不迁移**）。新增 `MULTI_DRAFT_KINDS`（体重 / 血压 / 血糖 / 饮水 / 三围）与
  `multiIsNew(kind, data)`（逐格判「这天这一项还没值」，与单值弹窗 `data.num(key) == null` 同口径），
  读草稿挪到各 `remember` 之前，5 个弹窗初值改成 `draftVal()/draftExtra(…)` 优先。
  修掉：血压只回来收缩压、三围只回来胸围、血糖值回来但时段重置、体重 / 饮水根本没有草稿。
- 新增一段多字段快照副作用（停手 700ms 落盘，密文 AAD 不变）；「丢弃草稿」同时清掉恢复出来的几格；
  「保存成功」「清空成功」两处清草稿门槛扩成 `numSpec != null || multiKind`。
- 修掉一个真缺陷（LESSONS L-495）：单值草稿副作用与多字段快照副作用写同一个 meta 键互相覆盖 ——
  单值那段补 `numSpec == null` 提前 return，多字段主值不再塞进单值输入框状态。

**安卓端：第 274 轮量出的三处 UI 缺陷收口 + 网络退避加抖动（2026-12-24，第 275 轮主线）**

- `ui/RecordsScreen.kt`：记录页「今日预览」卡在 `fontScale ≥ 1.15` 时改成**值 / 标签上下两行**（值独占整卡宽度），
  修掉 1.3x 字号下 `18.5 m…` / `36 …` 这类**单位后缀被省略号吃掉**的缺陷；1.0x 仍是一行版式。
  同一文件：`＋ 添加记录项` 补 `heightIn(min = 48.dp) + widthIn(min = 48.dp)`（125px → 144px = 48dp）。
- `ui/ChecklistScreen.kt`：清单分组头（点整块展开/收起）与清单条目勾选行补 `heightIn(min = 48.dp)`
  （105px / 126px → 144px），触控区全部达到 §1 的 48dp。
- `ui/ReminderBoard.kt` + `ui/TodayScreen.kt`：首页「提醒看板」三态分开 —— 新增 `serverLoading` / `serverFailed`，
  `TodayScreen` 用 `dashTried` 标记 `GET /dashboard` 是否跑完；读取中显示 `◌ 正在读取提醒…`（`liveRegion = Polite`），
  读完为空才出原空态，读完但失败说清「本机没有提醒；NAS 上的提醒这次没读到」。修掉「假空态」观感。
- `sync/SyncEngine.kt`：网络失败退避重试从死数改成**带抖动**（`base ± 20% + Random`，仍是 5s/15s/45s 三档、
  组网未连上仍走 10s/30s/75s），并把「真实等待 / 基准 / 抖动幅度」打进 `PjSync` 日志便于取证；
  `retryAttempt` / `retryMax` / `retryAt` 与 4xx / 限流 / 签名三支语义不变。

**安卓端：记录页数值弹窗草稿落 meta（密文）—— 数字敲完被杀进程再来还在（2026-12-24，第 273 轮主线）**

- `ui/MetricEdit.kt`：新建（这天**这一项**还没有值）时，停止输入 700ms 就把「kind / 日期 / 值 / HH:mm」封成密文
  写进 meta `metric_draft_v1`（`LocalCrypto.seal`，AAD `meta|metric_draft_v1|payload`），覆盖 15 个数值弹窗
  （孕囊 / 宫高 / 腹围 / 宫颈长度 / 羊水指数 / 脐动脉 S/D / 胎儿估重 / 血红蛋白 / TSH / 铁蛋白 / 维生素 D /
  HbA1c / 胆汁酸）；重开同 kind + 同日期的新建弹窗自动预填并显示 48dp 提示条「已恢复 HH:mm 自动存的草稿 ＋
  丢弃草稿」；**保存成功 / 清空该记录成功 / 用户点「丢弃草稿」**三处清草稿；编辑已有值不读也不落草稿；
  解不开则清 meta + `Log.w("PjMetric")`。
- `sync/SyncEngine.kt`：拉取清库前先判「响应可信」（`data.has("tables") && epoch > 0`）。服务端回空 `data` 时旧代码
  会按 `epoch` 差异把本地镜像整库清掉（第 270 轮实拍「清单 0/0、预产期未设置」）；现在这种响应一律不清库、不动
  游标，只记日志与 `meta.pull_untrusted_at`。

**安卓端：写日记草稿落 meta（密文）—— 杀进程/被回收后回来字还在（2026-12-24，第 271 轮主线）**

- `ui/DiaryEditor.kt`：新建日记停止输入 700ms 后把「日期 / 标题 / 心情 / 正文 HTML」封成密文写进 meta
  `diary_draft_v1`（`LocalCrypto.seal`，AAD `meta|diary_draft_v1|payload`）；再进「写日记」自动恢复并显示
  48dp 提示条「已恢复 HH:mm 自动存的草稿 ＋ 丢弃草稿」；**保存成功**与**用户点「放弃」**两处才清草稿
  （确认框文案同步改为「内容和草稿都会清掉」）；密文解不开则清 meta + `Log.w`，不把半截乱码填进正文。
  编辑已有日记不落草稿（原文本来就在本地库）。
- 草稿时间戳走 `ServerClock.hms`（NAS 口径）：直写 `System.currentTimeMillis()` 时提示条显示「20:19」
  而本机是「04:19」（模拟器设备时钟是 UTC），已修并复验为 04:21。
- 真跑：输入 → `am force-stop` → 冷启恢复出正文；保存后列表出现该篇、服务端 `diary_entry` 回读出
  `dy-4c57bedd…`；再开「写日记」无草稿提示。

**安卓端：2xx 但无逐行回执 —— 明确喊「不算已同步」（2026-12-24，第 270 轮孪生轮）**

- `SyncEngine.pushAllInner` 加一段判定：服务端回 2xx 但 `applied / duplicates / applied_rows / conflicts / rejected` 一个都没有时，`Log.w("PjSync", "200 但回执为空：N 条 op 与本地基准都不动（2xx 无逐行回执不算已同步）")`。语义不变（op 不清、基准不抬），只是把「看着像成功、其实一条没落地」这个场面从静默变成有据可查。
- 造现场撞到两坑并已留档：mock 必须回 `{"code":0,"data":…}` 信封（否则恒 请求失败（-1））；隔离实例要先删库副本里的 `.instance.lock` 且别继承真 NAS 的 `FNOS_SOCKET_PATH`。
**安卓端：统计页补齐七张产检 / B超趋势卡 + 缓存审计「图片保留计数」（2026-12-24，第 269 轮）**

- 跟随网页 `StatsPanel.vue` 那一组：孕囊 / 宫高 / 腹围 / 宫颈长度 / 羊水指数 / 脐动脉S/D / 胎儿估重，同组同序、紧跟孕囊排在体温之前；单位 `mm/cm/cm/mm/cm/比值/g`、legend 用类目 label、颜色取 `utils/record-types.ts` 真源（`#0ea5e9 / #14b8a6 / #8b5cf6 / #06b6d4 / #f97316 / #ec4899`），不写字面量。卡片仍按「所选时段内有值才出现」，无数据不硬造空卡。
- `CacheJanitor.evictImages` 返回 `Triple(删除数, 字节, 保留数)`，审计拆成三档（`图片缓存 N 个` / `图片缓存保留 N 个（待传行还要用）` / `只剩待传行引用的文件，没删`）；outbox 引用副本不删的不变量未动。
- 真跑（release）：记录页写 `宫高 26 / 腹围 88 / 宫颈长度 36 / 羊水指数 14.5 / 脐动脉S/D 2.4 / 胎儿估重 1500` → 统计页七卡逐张截图；服务端 `daily_record 2026-12-24`（`dr-725f34b5…`，与孕囊同一行）六字段全部落地、同日无第二行；相册页生成 6 个图片副本后手动清理 → 审计「图片缓存 6 个 402 KB」。
**安卓端：新增「B 超孕囊平均直径（孕囊）」记录项（2026-12-24，第 267 轮）**

- 跟随上游 `7b09b31`（服务端 `daily_record` 已加 `gestational_sac REAL`，本轮服务端零改动）。App 侧按「字段 / 口径 / 文案 / 位置」跟：记录页内置项 42 → 43，快捷菜单顺序「三围 → 孕囊 → 宫高」，专属弹窗标题「孕囊记录」、字段「孕囊平均直径 (mm)」（0–120，placeholder 如：18）、原文提示「B 超孕囊（妊娠囊）平均直径（mm），孕早期用于核对孕周；不同医院测量口径不同，以 B 超报告单和医生解读为准」、备注 placeholder「如：卵黄囊、胎芽、胎心等医生记录」；列表预览「18.5 mm」、首页「今日记录」chip、统计页「孕囊变化」趋势卡同步补。**不做导出**（§11 已拍板）。
- 真跑（release 覆盖安装）：空值保存被拦「请输入孕囊值」→ 填 18.5 保存 → 记录页预览、统计卡、首页 chip 三处一致；服务端回读 `daily_record` 69 列 `gestational_sac=18.5`、`updated_at 2026-12-23 18:20:31`，logcat `pushed=1 pulled=1 err=null`。
- 加密口径：孕囊属 B 超测量项，与宫高/腹围同档**保持明文**（§4 入密范围只列体重/血压/血糖），判据写进 README「加密字段清单」脚注。

**安卓端：缓存淘汰不再清基础数据（2026-12-24，第 266 轮）**

- 缺陷：手动清理把「超期已同步行」全清时，连 `pregnancy` 那几行也一起删，设置页「当前预产期」当场变「未设置」、首页没有档案、统计/孕周/产检全空 —— 数据能靠重建拉回，但用户看到的是空壳 App，且和「刚装好没配对」长得一模一样。
- 修复：新增表级黑名单 `EVICT_PROTECTED_TABLES = {pregnancy, app_config}`，`evictSyncedRows()` 整表跳过；审计里显式写「基础数据整表跳过（pregnancy）」，避免下次误读成过滤条件写错。
- 真跑（release）：混合态（1 条离线改动 + 263 行超期已同步）→ 清理后 `行 263 → 行 4`，待传 1 条与 3 行 pregnancy 都在，首页 93 天 / 26 周 5 天 / 预产期 2027-03-27 正常。

**安卓端：整包 push 被 4xx 退回 → 逐条落「失败箱」（2026-12-24，第 265 轮）**

- 症状修复：`POST /sync/push` 整包 400 时，op 以前一直停在 `pending`（设置页显示「待传 1 / 失败 0」，看着像排队，其实永远传不上去）。现在 `SyncEngine` 在 4xx（排除 401 / 429 / 409 / 签名失败）时把这一批 op 逐条写进失败箱，顶部红条照常报错、不排自动重试。
- 设置页「没传上 NAS 的改动」卡：副标题按「同因聚合」写人话（「这 1 条是同一个原因：…改好一处再点上面的「重发」就行」），每条的标题带「· 改于 N 分钟前 / MM-dd HH:mm」；原因文案改成「NAS 退回了整包（HTTP 400），这条改动一点都没写进去。」（不再自我重复「（HTTP 400）：HTTP 400」）。
- 两条出口真跑过：点「重发」会把 op 改回 pending 再推；点「丢掉」（两步确认）删 op 且**不写 NAS**，同一事务清 `dirty`，下一轮 pull 用 NAS 版本覆盖本地这份。

**安卓端 HTTPS（自签证书指纹钉住）2026-12-24**

- 新增 `net/NasTls.kt`：系统 CA 直通、单张自签首次记住 `SHA-256(SPKI)`、之后只认这一枚；证书过期 / 未生效 / 指纹不一致一律拒连（`PinChangedException : CertificateException`，文案带上次与现在的指纹）。
- `ApiClient` 新增 `openTarget()` 统一 4 处建连并挂 TLS；`ApiException.tlsFail` + `FailKind.Tls` 让证书失败不进自动重试、错误分档不被当成「没网」。
- 设置页「连接」卡新增 `传输`（局域网/组网各是 HTTPS 还是明文）、`证书指纹`、`清除证书信任`；判断依据是两条已配置地址，不随当前线路走而消失。
- 配对页支持 NAS 开 HTTPS 后首次连接自动记指纹，并允许配对提交时重钉一次（凭 6 位配对码带外确认）。
**记录单 OCR：NAS 本地识别（2026-12-23，零上云）**

- 产检报告预览弹窗新增「识别文字」：在 NAS 本机把记录单图片（JPG/PNG，≤30MB、≤4000 万像素）识别成纯文字，
  结果显示在预览旁（可全选、一键复制；局域网 http 下 clipboard 不可用时退回 execCommand 复制），
  方便对照原图把血压、体重、宫高、胎心、血红蛋白等抄进记录。
  **数据不出 NAS**：模型随包发布，运行时不下载、不调用任何外部服务。
- 引擎：PP-OCRv4 mobile（det 4.5MB + rec 10.4MB + 字典 6.6K 行）ONNX，用 `onnxruntime-web` 的
  单线程 SIMD WASM 在 Node 里直接推理（不引入 Python、不引入原生 `.node` 库）。自写检测前后处理、
  连通域找框 + DB unclip、CTC 贪心解码、按行聚类排序，输出整页文本 + 逐行 text/box/score。
  手机竖拍的 EXIF Orientation（1–8）自动转正；XMP 排在 Exif 前的 APP1 也能继续找到 Exif。
  解码前先读文件头（PNG IHDR / JPEG SOF）拦「分辨率炸弹」（如 30MB 的 PNG 声称 20000×20000）：
  超 4000 万像素直接提示，不解码不占内存。
  本机实测 1000×1300 样张约 1.3–1.7s / 11 行全对；12MP JPEG 约 2s。
- 资源纪律：识别放进 `media-exec` 的一次性重内存子进程（`op:'ocr'`，与缩略图/HEIC 共用串行队列），
  超时 180s（`PJ_MEDIA_OCR_TIMEOUT_MS` 可调）；父进程不背 wasm 堆（子进程峰值约 300MB 上下，退出即还）。
  超时预算从**进队**算起：排在慢任务后面的缩略图/HEIC/第二次 OCR 不会「排满队再跑满超时」，
  轮到时已超预算就直接按超时返回（「排队超时」，不再白起子进程）。
- 手机同步隔离：`checkup_report` 同步的只是「检查报告元数据」（`docs/mobile-sync-protocol.md`），
  `ocr_text / ocr_status / ocr_at` 登记进 `NAS_ONLY_COLUMNS` 只留 NAS —— pull 返回前剥离这三列，
  push 夹带也按「服务器说了算」忽略（避免手机端覆盖识别结果；也避免全量拉带出、增量拉不带的口径分裂）。
- 接口 `POST /api/v1/checkups/reports/:id/ocr[?force=1]`（同步）：只收图片记录单，PDF / 不支持的格式 /
  超大 / 分辨率超限 / 超时 / 坏图都给明确中文提示（坏图统一「图片解码失败，请换一张图片或截图后重试」）；
  成功把文本写进 `checkup_report.ocr_text`（`ocr_status='done'`、`ocr_at`），
  再点默认直接回缓存（`cached:true`，空图认不出字时 `done + ''` 同样命中缓存、不每次重跑），`?force=1` 才重跑；
  同一份报告并发点两次只跑一个子进程（跟跑者不重复落库/记日志）。失败不覆盖已有文本（`failed` 只在没有成功文本时记）。
- 数据库：`checkup_report` 新增 `ocr_text / ocr_status / ocr_at` 三列；新库在 SCHEMA 里，老库由
  `migrateDb()` 自动 `ADD COLUMN`（默认 NULL，不动既有数据；外键重建的 `cols` 列表刻意不含 ocr_*，老库没这列）。
- 前端：`CheckupScheduleView.vue` 预览弹窗加「识别文字 / 重新识别 / 复制全部」与结果面板；
  `api/checkup.ts` 新增 `ocrReport(reportId, force)`（单独 200s 超时，不走全局短超时）。
- 兼容修复（2026-12-25 真机）：点「识别文字」报「请求体不是合法的 JSON」——`ocrReport` 传了 `null`，
  axios 会序列化成 JSON 字面量 `null`，`express.json` 严格模式只认对象/数组直接 400；
  前端改传 `{}`，后端只对 OCR 这条无参 POST 路径把顶层 `null` / 空体当空对象放行（旧前端与网关补
  `Content-Length: 0` 的形态也能用），其它路径和畸形 JSON 仍照旧回 400。
- 构建：`prune_node_modules.js` 给 `onnxruntime-web` 加白名单规则（只留 `dist/ort.node.min.js` +
  `ort-wasm-simd-threaded.mjs/.wasm`，其余 108MB 的 wasm 变体 / 浏览器构建 / `lib` 全裁）；
  `smoke_deps.js` 新增「记录单 OCR 真跑」冒烟（样张 `tools/verify/fixtures/ocr/sample-checkup.png`）；
  `build.ps1` 打包前校验三份模型文件与 wasm 入口在包内。
- 护栏 `tools/verify/verify_report_ocr.js`（78 项，真 server + 真 OCR 子进程：识别 / 落库 / 缓存 / force /
  webp 与 PDF 口径 / 并发合并 / 老库补列 / 源码静态；补齐 force 重跑撞坏原件不覆盖好结果、
  EXIF Orientation=6 与 Orientation=8（XMP 在前）自动转正、`PJ_MEDIA_OCR_TIMEOUT_MS` 超时口径与队列恢复、
  并发两份时排队等待计入超时（第二份直接「排队超时」不白起子进程）、
  >30MB / 假图 / PNG 与 JPEG 头部 4000 万像素上限的整链路守卫、空图 done 后命中缓存且只真跑一次、
  手机同步隔离：pull 不含 ocr_* 且保留 filename 等元数据、push 夹带 ocr_* 不覆盖已有识别结果、
  OCR 接口带 JSON `null` / 空体也命中缓存（畸形 JSON 仍 400）），
  接入 `report-ocr` 规则。补漏：备份/恢复列白名单 `TABLE_COLUMNS.checkup_report` 补上 `ocr_text / ocr_status / ocr_at`
  （否则恢复一次备份识别结果会被永久清空，`verify_backup_schema_coverage` 守）；损坏/改后缀假图统一中文口径；
  前端慢请求回来时若已关弹窗或切到另一份报告，不再把旧结果写进当前界面；上次识别失败的报告打开即提示可重试。

**定时全量备份（2026-12-23，用户反馈「硬盘搞崩了，修回来 app 起不来」）**

- 设置页「数据备份与恢复」新增「定时备份」卡片：开关、频率（每天 / 每周 / 每 N 天）、时间（默认 03:30）、
  目标目录（默认落点 / 已授权目录一键选 / 填路径先做真实写入测试）、保留份数（默认 3，1–10）、
  上次结果与下次执行时间；「立即执行一次」不看开关与时间。
- 到点由后端调度器（每分钟 tick、`.unref()`）执行**与「立即备份」同一套完整备份**：记录 + 相册/视频 +
  检查单原件 + 配置（含 `backup_schedule.json`），落点目录名 `backup_sched_<时间>`，同时进「一键恢复」的备份列表；
  与手动备份/恢复共用同一把互斥闸，撞上另一任务时顺延下一分钟再试、不算「今天已尝试」。
- 当天幂等（`last_attempt_day`）；频率/时间/星期变化或刚打开才重置计时锚点，只改保留份数不重拨「每 N 天」。
- 保留份数**只裁定时备份自己生成的 `backup_sched_*`**，手动 `backup_*` 与用户原始备份永不触碰。
- 同盘提醒：目标目录与数据在同一存储空间时醒目标注「能防误删/坏库，防不了硬盘损坏」；不在同一存储空间给绿条；
  判断不了（`same_disk=null`）不提示。换目录未保存也能先预览体检。
- 落点必须在应用授权范围内（未授权目录保存即拒绝并引导去「授权目录」添加）；配置与状态落
  `DATA_DIR/backup_schedule.json`（临时文件 + rename、0600），文件坏时回落默认并可覆盖保存；失败只写告警与
  `last_result`，不阻断正常使用。接口 `GET/PUT /backup/schedule`、`POST /backup/schedule/run-now`，
  与「立即备份」同档（`verifyAuth`，全家可用，不锁管理员）。
- 护栏 `tools/verify/e2e_backup_schedule.js`（接入 `backup-restore` 规则）；说明见 `docs/scheduled-backup.md`。

**推送：自定义多条 API 出口**

- 除四个内置机器人外，可自行添加**任意多条** HTTP 出口（上限 20 条），每条是一个独立渠道
  `custom:<id>`，与内置渠道同权：同样的每日调度、失败重试、推送记录、用药到点提醒。
  配置落 `DATA_DIR/push-custom.json`（0600，临时文件 + rename）。
- **同一种通道可配多份**：一条出口可选「类型」＝ Bark / 企业微信 / 飞书 / 钉钉，选完只填地址
  （飞书/钉钉可加密签密钥）即可。想要爸爸手机、妈妈手机各收一份，就加两条 Bark ——
  内置渠道每种只有一份配置，第二台手机原本无处可填。
- 类型出口**复用内置通道的那一份实现**（请求体、成功判据、重试码、内容上限、地址形状校验全部
  由 `push-engine` 的 `CHANNELS` 注入），不复制协议细节：复制的那份迟早和内置的不一致。
  判据必须用协议的（Bark `code=200`）—— 否则 `code:400 无效 Key` 会被「HTTP 2xx 即成功」当成发成功。
- 类型为「自定义」时用模板：字段 名称 / 地址 / 方法（POST·PUT·PATCH·GET）/ 请求头 / 正文模板 /
  内容上限 / 成功判据（只看 2xx，或再核一个 JSON 字段，如 `code=0`）/ 内容开关 / 每日时间。
- 模板占位符 `{{text}}`（自带引号的 JSON 字面量）、`{{text_raw}}`、`{{text_url}}`、
  `{{title}}` 三态、`{{date}}`；未知占位符**保存时就报错**，不会静默原样发出去。
  （自查抓到：只转义不带引号会让默认模板产出非法 JSON，已改为自带引号。）
- 对端不是 JSON 也不假失败：选「HTTP 2xx 即成功」时 `ok`/空 body 均算成功。
- **3xx 重定向**：直接判永久失败并提示「把地址改成重定向后的最终地址」，不再重试 4 次空转约 12 秒；
  不自动跟随（跟过去等于绕过出站守卫，对端可把请求引到内网）。
- **地址与「允许内网」一起判**：以前只校验本次提交的字段 ⇒ 存了内网地址后再关掉「允许内网」
  能保存成功，库里留下「内网地址 + 不允许内网」，心跳照打内网。现在每次保存都对最终生效的
  `(url, allow_private)` 复检一次，冲突时当场拒绝。
- **SSRF**：判据统一到 `services/url-guard.js`，Bark 也改用它（原来手写网段漏了
  `100.64/10` 与云元数据地址）。默认拒回环/私网/链路本地，`allow_private` 显式放宽，
  `169.254.169.254` 永不放行；请求头不许改 `Content-Length`/`Host` 等帧字段。
- 接口：`GET/POST /push/custom`、`PUT/DELETE /push/custom/:id`（写操作 requireAdmin）、
  `POST /push/custom/:id/test`、`POST /push/custom/:id/daily-push`、`GET /push/custom/:id/logs`。
- 推送记录每行带 `channel_name`：多条出口不再全叫「自定义推送」，能看出是哪条失败；出口删了显示
  「自定义推送（已删除）」。记录页的渠道筛选也按出口名逐条列出。
- 完善：名称**必填且唯一**（重名会在记录页分不清是哪条）；脱敏地址只留「协议 + 主机名」
  （路径 / 端口 / 查询串全打码 —— Bark 的 Key、企业微信 key 都在路径里）；预设类型也能填自定义
  请求头；飞书/钉钉加签密钥可「清除」（显式 `secret: ""`，留空仍是不改）；空白模板、失效的
  `preset`（回落为自定义 + 默认模板）都有兜底；重试已删除出口的记录会明说「所属自定义推送已删除」，
  已删除出口的 `/logs` 仍只返回它自己的记录。
- 影响面复核（2026-12-22 第 119 轮）：① **备份/恢复漏了 `push-custom.json`** —— `routes/export.js` 的
  `WRITABLE_CONFIG_FILES` 与 `configSources` 都没有它，换机恢复后自定义出口（含多个 Bark）的地址、请求头、
  密钥全丢；已补进两处，并把「自定义出口写→备份→删→恢复→读回」加进 `e2e_push_config_backup.js`
  （接入 `push` 与 `backup-restore` 规则）；`verify_backup_schema_coverage.js` 的扫描清单补上
  `push-custom.js`、文件名正则允许连字符（旧 `[a-z_]+` 匹配不到 `push-custom.json`）。② **`url-guard.js`
  的 IPv6 判定从字符串前缀改为真解析**：堵住 `[::ffff:127.0.0.1]`（URL 归一为 `[::ffff:7f00:1]`）、
  `[::ffff:10.x]`、`[::ffff:169.254.169.254]`、NAT64 `[64:ff9b::…]`、6to4 `[2002:…]`、`[fe90::1]`/`[febf::1]`
  等内嵌 IPv4 绕过，也不再误杀 `fcm.googleapis.com` 这类 fc/fd 开头的域名。
- 护栏 `tools/verify/wecom/test_custom_push.js`（132 项，含反例自检；第 18 节为 IPv6 地址矩阵）；
  `tools/verify/e2e_push_config_backup.js`（43 项，含自定义出口备份往返）。说明见 `docs/push-custom-channels.md`。

**自建客户端通道（为 Android / iOS 铺路）**

- 独立端口 `PJ_DEVICE_PORT`（默认 7801），与统一网关并行：网关继续服务浏览器（飞牛登录态），
  独立端口服务自建 App（设备令牌）。该端口只放行 `/api`，没有静态页与 SPA 兜底。
- **设备令牌**：`device` 表一设备一条，库里只存 `sha256(token)`；撤销后下一次请求即 401
  （每请求查库，不做进程内缓存）。
- **配对**：网页端 `pair.html` 生成一次性 6 位码（5 分钟有效、一次性、每 IP 限流 10 次/10 分钟；
  同一来源认证失败 8 次封 15 分钟，配对码错也计入 —— 见 `services/device-guard.js`），
  App 拿码换令牌，令牌只回一次。接口：`GET /api/v1/devices`、`POST /devices/pair-code`、
  `POST /devices/pair`、`DELETE /devices/:id`、`POST /devices/revoke-all`。
- **开关默认关闭**：状态存 `app_config.device_channel`（`{enabled, consent_at, consent_version, by}`），
  **没有记录 = 关闭 = 端口不绑定**；必须在「手机客户端」页勾选同意才能开（服务端也校验
  `consent:true`，缺失返回 1003），首次开启记下同意时间与协议版本 `2026-12-13-v1`。
  关闭立即 `server.close()`，已配对令牌保留。fail-closed：读配置失败、协议版本不符都不开。

**数据合并（增量同步 v1）**

- `POST /api/v1/sync/push`：批量提交（≤200 条 / 单条 ≤256KB）。每条 op 带 `op_id` + `id` +
  `base_updated_at`；同 `op_id` 重试走 `sync_receipt` 回执去重，弱网重发不会写两份。
- `GET /api/v1/sync/pull?since=…`：按各表 `updated_at >= since` 增量拉取（重叠由客户端按 id 去重），
  `truncated` 提示"该表还有更多"。
- **冲突不覆盖**：客户端基于的版本与服务端当前版本不一致时，写 `sync_conflict` 并返回
  `conflict_id`，服务器那份保持不变。`GET /sync/conflicts`、
  `POST /sync/conflicts/:id/resolve`（`client` 覆盖 / `server` 保留）。
- `GET /api/v1/sync/state`：服务器时间、可同步表清单、未解决冲突数、批量上限。
- **删除同步（tombstone）**：删掉的行不再"消失得无声无息"。数据库给白名单里的表挂了
  `AFTER DELETE` 触发器，不管是网页删除、级联删除还是手机提交的删除，都记一条
  `sync_tombstone`；`pull` 的 `deletions` 把这段时间被删的行带给客户端。
  - 手机端也能删：`push` 支持 `op: "delete"`，带 `base_updated_at` 才敢删，
    版本不一致就转冲突（不然会删掉别人刚改的内容）。
  - 恢复/导入备份时整表清空**不会**变成"全删了"：恢复期间 `sync_mute` 静音，
    恢复完清掉留痕并把**数据代次 `epoch` +1** —— 手机端发现代次变了就清缓存全量重拉。
  - 留痕保留 90 天，启动时强制解除静音（避免上次恢复中途崩溃留下永久静音）。
- **冲突处理界面**：设置页 →「手机客户端」→「同步冲突」（带待处理数量角标）。
  逐条摊开"服务器 / 手机"两边不一致的字段，可选「用手机那份」或「保留服务器的」；
  删除类冲突显示「按手机删掉」。按手机删的走真删除，留痕照常记。
- **冲突列表带服务器当前行**：每条冲突返回 `server_payload`、`changed_fields`、
  `table_label`，界面不用自己去查一遍。
- **表白名单抽成 `services/sync-tables.js`**：`db.js`（挂触发器）与 `services/sync.js`
  （收数据）共用同一份，避免两边写岔导致"这张表删了手机收不到"。
- **表白名单与两种语义**：`upsert`（有 `updated_at`，判冲突）与 `append`（宫缩 / 胎动 / 打卡，
  只追加 + 唯一索引兜底）。`device` / `app_config` / `push_log` 等表一律拒收。
- **文件引用闸门**：`push` 里带文件路径的列（`pregnancy_photo.file_path` / `thumbnail_path`）
  只接受相册/媒体目录内、且真实存在的文件；日记的 `image_urls` 与正文 `<img src>`
  只认 `/api/v1/daily-records/diary/<文件名>` 这一种形态（`jpg/png/webp/heic`）。
  以前路径列是"给什么写什么"：一条指向数据库文件的记录推上来，网页端点删除照片就会把库删掉
  （导入/恢复早就由 path-guard 拦，手机端这条新入口当时漏了）。
- `GET /api/v1/sync/state` 增加 `upload` 字段：照片 / 日记插图 / 检查单报告该调哪个接口、
  表单字段叫什么、上限多少 —— 客户端不用硬编码路径。
- **待产清单条目也能同步了**：`checklist_item` 补 `updated_at`（老库由迁移用 `created_at` 回填），
  加入同步白名单后可判冲突。以前没有版本字段，手机上勾一个只能是"整表覆盖"，
  两台设备各勾一项就会互相擦掉。
- **检查报告也能进增量同步了**：`checkup_report` 补 `updated_at`（老库迁移回填 `created_at`），
  加入同步白名单（upsert，可判冲突）；手机端删一份报告时，同步 delete op 连带把磁盘文件清掉
  （先过路径守卫，单个文件删除失败只告警，不把已成功的 op 判失败），避免留孤儿文件被备份照样打包。
  备份导出/恢复的 `TABLE_COLUMNS` 同步登记 `updated_at`，否则恢复后该列被永久置空。
- **每个请求都要签名**：配对时除 `token` 外再下发 `sign_key`，之后所有设备端口请求必须带
  `X-PJ-Ts` / `X-PJ-Nonce` / `X-PJ-Sign`（HMAC-SHA256，请求体摘要进签名，时间窗 ±5 分钟、
  nonce 10 分钟不重复）。起因是端口是明文 HTTP：同一个 Wi-Fi 下抓到包的人能改请求体、
  能把昨天的 push 原样重放；令牌只证明"你是谁"，证明不了"这条请求没被动过"。
  老设备（没有 `sign_key`）会被要求重新配对，不放行 —— 有 key 才验、没 key 就免签是后门。
- **nonce 落盘，重启后仍挡得住重放**：一次性 nonce 原来只在内存里，进程重启（升级 / 崩溃 /
  NAS 重启都是常态）就清空，抓一个窗口内的包等重启后重发就能重放一次。现在每次成功验签
  往 `<DATA_DIR>/.sign-nonce` 追加一行（约 100 字节，O_APPEND），启动读回未过期的行。
  试过落 SQLite 不行：sql.js 落盘是整库合并写，靠它就得等几百毫秒，进程被 kill 时那几百毫秒
  的 nonce 一起丢 —— 回归里"真的重启一次再重发"当场复现了 200，所以改成追加文件。
- **分块上传 / 断点续传**（给弱网手机）：`POST /uploads` 建会话（声明整份 size + sha256）→
  `PUT /uploads/:id?offset=N` 逐块传（每块原始字节进签名）→ `POST /uploads/:id/complete`
  收尾复核 sha256 → 带 `X-PJ-Staged-Upload` 调原来的 `/photos`、`/daily-records/diary-image`、
  `/checkups/:id/reports`，去重 / HEIC 转码 / 缩略图 / 入库照旧。offset 不符回 409 并告知
  已收字节数（客户端据此续传，不用从头再来）。会话绑设备、24 小时过期、暂存文件 6 小时清理；
  一个 upload_id 只能消费一次；只对设备通道开放（网关 403）。起因是 4G 上 30MB 原图断在 80%
  就得整张重传，切后台被杀同样全废。
- **上传的字节完整性也验了**：设备通道上传照片 / 报告 / 日记插图必须带 `X-PJ-File-Sha256`，
  这个值进签名，服务端落盘后自己算一遍比对，对不上删文件回 `400/1005`。
  签名对 multipart 只能锁大小，不补这一步，同网段的人可以在等长前提下把照片内容换掉。
- **局域网不用输 IP 也能连上**（同 Wi-Fi 直连，仍然不经过任何第三方服务器）：
  - 服务端会算出"现在有哪些地址可以连"（`lan` / `tailnet` 两组，排掉 docker / veth 之类虚拟网卡），
    放在 `POST /devices/pair` 的 `data.server`、`GET /sync/state` 的 `endpoints`、
    `GET /devices/channel` 的 `addresses` 里。路由器换租约、手机换网络都不用重新配对 ——
    每次同步都能拿到最新地址。
  - **UDP 自动发现**（`PJ_DISCOVER_PORT`，默认 7802）：App 在同一 Wi-Fi 里广播一句含 `PJ` 的短包，
    本机单播回 `{app, hostname, device_port, lan[], tailnet[]}` —— 地址栏可以直接不填。
  - 边界：只在通道开启时监听；只回内网/组网来源，公网不理；响应里没有任何令牌/密钥/路径；
    单播不回广播，同 IP 1 秒 1 次、全局 20 次/秒（防伪源反射放大）；UDP 起不来不影响设备端口，
    手输地址照旧能用。配对页把"手机该填哪一行"直接显示出来，并写明可以点「自动发现」。
  - 顺手修了：来源判定原来只认 `::1`，`127.0.0.1` 会被判成公网来源直接 403 ——
    本机调试（包括发现功能自测）一直在被自己挡。
- **同一 Wi-Fi 默认走局域网，出门才走组网**：
  - 服务端不只是给清单，还替客户端排好序：`lan[]` 按**和这次请求同 /24 优先**重排，
    并新增 `preferred`（`lan` / `tailnet` / `null`）说明"你这次是从哪条路来的"。
    配对响应、`/sync/state` 的 `endpoints`、UDP 发现响应都带上了。
  - 虚拟网卡过滤从"以…开头"改成"**包含**"：`VMware Network Adapter VMnet8`、
    `vEthernet (WSL)` 这类名字按开头匹配会漏，真机上确实漏过一次 —— 手机拿着 192.168.116.1
    去连，每条请求先白等一次超时。同时把 `169.254/16`（APIPA）从 `lan` 里剔掉：
    来源判定仍放行这个网段，但不作为"可连地址"推荐。
  - 客户端（App）：Wi-Fi / 以太网 → 局域网优先；**蜂窝数据 → 组网优先**，局域网排到最后而不是删掉
    （只配了局域网地址的用户不至于彻底连不上）。不这么分的话，在外面每条请求都要先撞一次 3 秒超时。
  - 冷却按**单条地址**算（60 秒），不按"局域网"整类算：一台 NAS 报回好几条内网地址时，
    只有一条真能连，整类冷却会把能连的那条一起压后。
  - 网络一变（`onAvailable` / `onCapabilitiesChanged`）立刻清冷却，回家不用等一分钟；
    请求成功后把实际连通的那条局域网地址写回本地，下次不必先试清单第一条；清单本身 6 小时刷一次。
  - 设置页新增一行「现在这条网」（Wi-Fi / 以太网 · 优先走局域网 / 蜂窝数据 · 直接走组网），
    用可订阅状态跟着网络实时变 —— 切 Wi-Fi 不会触发任何点击，靠重组是看不到变化的。

### 安全 / Security

- 独立端口**删除一切 `X-Trim-*` 头**：该端口前面没有可信代理，认这些头等于允许自封管理员。
- 设备令牌**固定 `is_admin=false`**：`/logs`、推送密钥写入、恢复码重置三处管理员闸门对设备端一律 403。
- 令牌只认 `Authorization: Bearer` 与 `X-Device-Token`，**不接受 URL query**（避免进访问日志）。
- **来源白名单**：设备端口在进 express 之前先判来源，只接受 loopback、`10/8`、`172.16/12`、
  `192.168/16`、`169.254/16`、`100.64/10`（Tailscale 等组网）、`fe80::/10`、`fc00::/7`。
  公网来源直接 403 + 计数 + 节流日志（每 50 次一条）。即便哪天路由器把 7801 映射出去也进不来。
- **可显式放开**：「允许公网来源」是二次确认的开关（默认关），改完立即生效（每请求读一次）；
  状态页显示当前策略与已拦截次数（`blocked_count` / `last_blocked_ip` / `enabled_at`）。
- **同站校验（CSRF）**：配对码、开关、撤销设备这几个网关侧写接口校验 `Sec-Fetch-Site` / `Origin`，
  跨站一律 403 —— 否则别的网页一段 fetch 就能替你开端口、签配对码。设备端口不受影响。
- 设备端口响应头：`X-Content-Type-Options: nosniff` + `Cache-Control: no-store`。

**失败限流与临时封禁（`services/device-guard.js`）**

- 同一个来源 IP，5 分钟内累计 8 次认证类失败（缺令牌 / 令牌无效 / 签名不对 / 配对码不对）
  ⇒ 封 15 分钟，期间**连正确令牌也返回 429**（带 `Retry-After` 与 `data.retry_after_s`）。
  这是 IP 级闸门，不区分对错 —— 不这么做就挡不住"换着码试"的脚本，而每次试错都要过一次
  HMAC 校验 + 一次 nonce 落盘，狂刷能把盘写满。
- 认证成功一次即清零该 IP 的计数：正常手机偶尔超时、切网抖一下，不该越攒越靠近封禁。
- 判定放在**进 express 之前**（`device-channel._handler`）：被封的请求不解析 body、不写业务日志。
- 只记内存、最多跟踪 500 个 IP（淘汰最久没动静的），重启即清空 —— 它是降噪，不是处罚。
- 状态页 `/devices/channel` 的 `guard` 字段给出 `blocked_now` / `failing_now` / `blocked_total`
  与最近 3 条被封来源，能直接回答"现在是不是有人在试"。

**设备动作审计（`services/device-audit.js`）**

- `<DATA_DIR>/audit-device.log`，JSONL、`0600`、超 2MB 轮转 `.1`。记录：`pair`、`pair_fail`、
  `upload`、`revoke`、`revoke_all`、`channel_on`、`channel_off`、`allow_public`、`guard_block`。
- **只记元数据**：设备名、设备 id、来源 IP、字节数、谁点的开关。令牌 / `sign_key` / 配对码
  一律不写（写入前按键名过滤，`token|sign_key|secret|password|code$` 全部丢弃）——
  日志是给人看的，泄露一次就是永久泄露，套件里有断言盯着这一点。
- 目的很具体：手机丢了要知道"什么时候撤的、撤了哪台"；通道被谁打开过、有没有开过
  「允许公网来源」；配对码有没有被人试。

**恢复码面只接受网页网关身份**（2026-12-14 巡检）

- `GET /restore-code/status`、`POST /restore-code` 原先只靠 `verifyAuth`（有身份即可），
  已配对的设备令牌走设备端口也能探"是否设过恢复码"、并在没设过码时直接设码。
  这两条现在挂 `requireBrowserUser`：fnos 生产模式下非网关（设备 / 无身份）一律 403，
  dev 模式放行便于本地调试。恢复码的查询与设置属于网页端管理面，手机端没有理由碰；
  设备令牌即便随丢失/备份被拿到，也不能探或改恢复码。`POST /restore-code/reset`
  仍走 `requireAdmin`（仅管理员），口径不变。

### 客户端 / Client（Android）

- `device_token` / `device_sign_key` / 组网 auth key 改为 **AndroidKeyStore（AES-256-GCM，
  密钥不可导出）加密后落盘**，格式 `k1:<iv>:<密文>`。`allowBackup=false` 之外再加一层：
  拿到 `pj_prefs.xml` 也解不开，备份恢复到别的手机也解不开（视为未配对，重新配一次即可）。
- 老版本的明文**首次读取时自动迁移**成密文；解不出来（Keystore key 失效、文件被改）时
  **清掉那一条并按未配对处理**，绝不退化成"把密文当令牌用"或"继续存明文"。
- 地址输入**全角折半角**：中文输入法会把 `.` 打成 `。`、`:` 打成 `：`、数字打成全角，
  界面上看起来一模一样却永远连不上（真机复现过 `192。168。1。9：7801`）。
  配对码同理，`Char.isDigit()` 认全角数字但服务端不认，现在先折半角再筛数字。
- 地址非法时给一句人话（"只要填 `192.168.1.190:7801` 这样的一个地址"），
  不再把 `NumberFormatException` 的原文（`For input string: "7801http:"`）甩到界面上。

### 文档 / Docs

- `docs/mobile-sync-protocol.md`：链路选择、传输安全边界、op 结构（含删除）、冲突语义、
  拉取游标、`deletions` 与 `epoch`、照片上传顺序、离线一天后的典型时序，
  以及明确列出的"还没做"（应用层 HMAC、照片分块、checklist_item、字段级手工合并）。
  第七节补分块上传/断点续传，第一节补「地址从哪来」「局域网自动发现」与
  「什么时候走局域网（客户端策略）」（含伪应答与 AP 隔离的残留风险）。
  安全边界一节补失败限流（429 语义、客户端该怎么退避）、审计日志的位置与内容，
  以及客户端凭据"加密存储 + 备份不带"的要求。

### 修复 / Fixed

- **同步冲突弹窗取数失败不再伪装成「没有待处理的冲突」**（`components/sync/ConflictResolveDialog.vue`）：
  `load()` 的 catch 原来只弹一个 toast，弹窗主体照常落到空态「没有待处理的冲突 / 手机端和 NAS 的
  数据是一致的」——用户会以为两边一致，把冲突关掉不管；重开弹窗若再次失败，还会继续显示上一次的
  旧列表（过期数据）。现在失败是独立一态：清掉旧列表、显示原因 +「重试」按钮，模板顺序
  loading → loadError → empty，空态只在真的拉成功且列表为空时出现；`changed_fields` 缺省时按
  两边字段差异兜底。护栏加进 `verify_state_block.js`【H】段（含 4 条内存反例 R5~R8）。
- **`/sync/state` 上报的上传体积上限与路由真实闸门对齐**：原先日记插图、检查单报告都广播成
  100MB，而真实闸门分别是 5MB / 50MB（相册照片 100MB）。客户端照着错的上限传，到收尾才被拒，
  弱网等于白传一张大图。现在按真实口径下发（日记 5 / 报告 50 / 照片 100），校验套件钉死这组数字，
  改路由上限时必须同步改这里。协议文档第十节列出安卓侧尚未接上的契约项（429 退避、分块上传、
  报告上传、文件下载、UDP 发现）。
- **分块上传 init 按目标口子限体积（fail-fast）**：建会话原先只按通用 100MB 把关，一个 60MB 的
  检查单报告能过 init、传完好几块，才在收尾被 50MB 闸门驳回，弱网前面的流量白走。现在 init 接受
  可选 `target`（`photo` / `diary_image` / `checkup_report`），按该口子真实上限（100 / 5 / 50MB）
  在传字节之前就拒；不传或认不出回退通用 100MB。收尾 `attachStaged` 仍按真实闸门再验一次，口径不变。
- **同源校验按主机名比对，兼容控制台跨端口嵌套**：fnOS 网关反代用 `Host $host`（`$host` 不含
  端口）转发，浏览器 Origin 却仍带访问端口（控制台 :5666 内嵌应用 :80）；旧逻辑拿含端口的 host 串
  做全等比对，同主机仅端口不同就被误判异源 403，网页端「开启通道」点不开、设备端口起不来。改为两端
  剥端口、只比主机名；跨主机仍拒，`Sec-Fetch-Site: cross-site` 拦截保留，设备端口 Bearer 通道豁免不变。
- **组网地址（100.64/10）不再被网卡名过滤整段丢掉**（`services/lan-info.js`）：容器/虚拟网卡的
  「名字含关键词就跳过」套在网卡循环最外层，名单里又含 `tailscale` —— 而 Tailscale 隧道网卡本身就叫
  `tailscale0`（Linux）/ `Tailscale`（Windows），100.x 只挂在这张网卡上，结果 `snapshot().tailnet`
  恒为 `[]`：配对响应、`/sync/state` 的 `endpoints.tailnet`、UDP 发现都不带组网地址，安卓
  `Endpoints.absorb` 永远学不到 `tailnetBase`（"出门走组网"自愈断链）。现在名字过滤只作用于 `lan`，
  `tailnet` 不看网卡名；`verify_sync_merge.js` 加两组网卡桩断言（Linux `tailscale0` / Windows
  `Tailscale`）钉死，本机实测修复前 `tailnet: []` → 修复后 `["100.64.7.5"]`。
- **分块上传清理补两处漏**（`services/chunked-upload.js`）：① 24 小时 TTL 原来按会话目录 mtime 算
  （= 建会话时刻），每追加一块只更新 `part` 文件的 mtime ⇒ 传了 23 小时、刚续上一块的会话会被当成
  过期删掉；现在按「最后活动」= `max(目录 mtime, part mtime)` 算。② 清理原来只在 `server.js`
  启动时跑一次，NAS 长跑几个月不重启就一直不清；现在模块自带每小时定时 `prune()`（`unref()`，
  不拖住进程退出），半截会话与未入库的暂存照片不再长期占盘。`verify_sync_merge.js` 加 5 条断言钉死。
- **产检排期「大排畸」说明里的时间窗与条目周窗对齐**（`data/checkup_schedule.json` 的 cs_004）：
  条目 `week_range` 是「20-24周」、`week_start=20 / week_end=24`（前端本周页也写「20~24 周的大排畸」），
  `description` 却写「最佳时间22-26周」—— 同一条目两个时间窗，接口/导出读到就会把常规筛查窗口
  记成 22 周以后。改为「最佳时间20-24周」。新增 `verify_checkup_schedule_data.js`（已注册进
  `run_all_suites.js`，并挂到 `rules.js` 的 `checkup` 规则）：守 15 条结构 / `week_range` 前缀与
  `week_start/week_end` 对齐 / 相邻周窗不倒序 / description 里的「X-Y周」必须落在本条周窗内
  （preparation、items 里的周窗至少要有交集）/ 关键周窗哨兵 / 五种坏数据反例。
- **胎儿逐周发育文案校对**（`data/fetal_development.json`）：① w30 `development`「大脑快速发育， wrinkly皮肤变光滑」
  是翻译残留（半角空格 + 英文），改为「大脑快速发育，皮下脂肪增多，皮肤变光滑」；② w27 `tips`「孕晚期开始，
  注意休息」提前一周宣布孕晚期（孕晚期从 28 周起算，排期 cs_006 与本周页都写 28 周），改为「即将进入孕晚期，
  注意休息」；③ w35 `tips`「每周产检，准备待产包」与排期打架（28 周起每两周一次，37 周 cs_010 才「从本周起
  每周产检」），改为「每两周产检，准备待产包」。`verify_fetal_dev_data.js` 新增 D3 段 8 条：中文文案不夹带
  未登记英文词（白名单仅 NT / OGTT / B）、无半角空白、28 周前不写已进入孕晚期、37 周前不写「每周产检」，
  并跨文件核对 `checkup_schedule.json` 的 cs_006 / cs_010 频率真源，外加三条反例。
- **产检排期「分娩前准备检查」周窗不再早于 GBS 筛查窗口**（`data/checkup_schedule.json` cs_009）：条目周窗原为
  34-36 周，而条目里的必做子项 `GBS筛查(35-37周)(阴道拭子)` 写的是 35-37 周（中华医学会围产医学分会
  《预防围产期B族链球菌病（中国）专家共识》2021：对所有孕 35~37 周孕妇行 GBS 筛查，推荐等级 1B；
  筛查有效期 5 周）—— 34 周产检就会把 GBS 排进来，34 周查到 40 周分娩相隔 6 周还得重筛。
  `week_range` 改「35-36周(孕9月)」、`week_start` 34→35（`week_end` 36 不变，与 cs_008 32-34、cs_010 37 周
  无缝衔接；`checkup-identity` ±1 周容差仍认 34 周旧完成标记）。`verify_checkup_schedule_data.js`：
  preparation/items 的临床窗口判据从「有交集」收紧为「本条周窗必须落在子项窗口内」，新增 cs_009 哨兵
  与「退回 34-36 周」「终点拖到 38 周」反例（含点名断言）。
- **配对码「单码最多试 5 次」是从不执行的死分支，已删除并校正口径**（`services/device-auth.js`、
  `routes/devices.js`）：`consumePairCode()` 里的 `rec.tries += 1; if (rec.tries > PAIR_MAX_TRIES) …`
  永远走不到 —— 错码在 `!rec` 直接返回 `not_found`，对码第一次校验通过就被 `_codes.delete(key)`
  ⇒ `rec.tries` 最多只到 1。真实防线一直是「5 分钟 TTL + 一次性 + `pairRateLimit`（每 IP 10 次/10 分钟）
  + `device-guard`（同一来源认证失败 8 次封 15 分钟，错码也计入）」；文件头 / 路由注释 / 本文件 0.0.39
  配对条目原先写的「最多试 5 次」与实现不符，现按真实防线改写，并删掉 `PAIR_MAX_TRIES` 与 `rec.tries`。
  `verify_sync_merge.js` 新增 2 条断言：同一配对码二次使用 → 1002（走「无效或已过期」统一口径）；
  静态判据（剥注释后）钉死 `device-auth.js` 不再出现单码试错计数、错码分支必须调 `device-guard.fail(req.ip, 'pair-code')`。
  行为不变（删的是死代码），套件 137 通过 / 0 失败。
- **OGTT 糖耐量试验检查期间提示改为「静坐、别走动」**（`data/checkup_schedule.json` cs_005）：`preparation` 原写
  「期间不能进食饮水，可少量活动」，与《妊娠期高血糖诊治指南（2022）》「检查期间静坐、禁烟」打架（活动会压低
  血糖读数），也和前端本周页 w24 tip「喝糖水 1 小时抽血期间别走动」两套口径。改为「期间不能进食饮水；喝糖水后
  静坐等候，别走动或剧烈运动（活动会影响血糖读数）」。`verify_checkup_schedule_data.js` 的 `audit()` 新增 OGTT
  检查期间判据（preparation 不得建议「可少量活动 / 可活动 / 适当活动」，必须含「静坐 / 别走动」提示），
  S4 新增 cs_005 哨兵、R 新增两条反例与点名断言（套件 25 通过 / 0 失败）。
- **设备失败限流 `device-guard` 补直接单测**（`tools/verify/verify_device_guard.js`）：原有 `verify_sync_merge.js`
  的 HTTP 集成只覆盖主干（8 次失败→429、封禁期内正确令牌也 429、别的来源不受牵连、中途成功清计数、
  `guard_block` 审计），HTTP 层拨不动时钟 ⇒ 封禁 15 分钟到期自动解封、5 分钟滑动窗口（含恰好满 5 分钟按
  过期算的边界）、解封后重新从 0 计数、封禁期内重复 fail 不延长封禁 / 不重复计 `blocked_total` / 不刷审计、
  `succeed` 只清失败计数不清封禁、`MAX_TRACKED=500` 淘汰最久没动静的来源（被淘汰的重新从 0 数）、
  `stats.recent_blocks` 按剩余时间降序只露 3 条、空 / 缺省来源归并 `unknown` 此前都没断言。新套件用模块自带
  `_setNow` 假时钟直接测 35 项；`DATA_DIR`/`STORAGE_DIR` 在 require 前指到系统临时目录（`guard_block` 审计
  写临时目录并读回断言，不碰仓库 `data/`）。注册进 `run_all_suites.js`（133→134 套），并挂到 `rules.js` 的
  `server-sync` 规则（改 `device-guard.js` 必跑）。
- **产检排期 38-40 周的引产时点统一为「满 41 周」**（`data/checkup_schedule.json` cs_011 / cs_013）：cs_011（38 周）
  `preparation` 原写「超过预产期(40+1周)未发动需讨论催产方案」，比同文件 cs_012（39 周）「41周未分娩通常需住院
  引产」和前端本周页 w40「超过 41 周医生会评估引产」早一周（《妊娠晚期促子宫颈成熟与引产指南》：延期妊娠 =
  妊娠已达 41 周仍未临产者，应予引产）；cs_013（40 周）原写「超过41周需住院处理」，把时点说成 41 周之后。
  改为 cs_011「满41周仍未临产需与医生讨论引产方案」、cs_013「满41周仍未分娩需住院引产」。
  `verify_checkup_schedule_data.js` 的 `audit()` 新增引产时点判据（38-40 周条目里带「引产 / 催产」的句子不得把
  时点写成早于 41 周，且不得写「超过 41 周」），S4 新增 cs_011/cs_012/cs_013 哨兵、R 新增两条反例与点名断言
  （套件 30 通过 / 0 失败）。
- **设备请求签名 `device-sign` 补直接单测，并修掉 `.sign-nonce` 整理分支不可达导致的只追加不收缩**
  （`tools/verify/verify_device_sign.js`、`services/device-sign.js`）：原整理触发条件写的是
  `_nonces.size > COMPACT_AT(20000)`，而内存表被 `NONCE_MAX=5000` 封顶（超了砍最早 1/4）⇒ 内存表永远到不了
  20000，`_compactStore` 是死分支，`<DATA_DIR>/.sign-nonce` 每个成功请求追加一行（过期行 / 重复行从不清理）
  只增不减，长跑后占盘且重启 `_loadStore` 要整份读入内存。改为按**文件行数**触发：`_loadStore` 数非空行、
  成功追加 +1、`_diskLines > COMPACT_AT` 时原子重写（去过期 + 去重）成功后归为实际写入行数，写失败不归零
  便于下一条重试。新套件 68 项直接单测：HMAC 已知向量、摘要与签名串独立复刻、±300 秒时间窗边界、nonce
  长度 / TTL 边界、签名错误不占去重表、按设备隔离、篡改体 / 路径 / 查询串 / 方法、multipart sha 校验、
  落盘格式与重启重载、512 常规清理与 5000 超额淘汰，以及 19999 行（19997 过期 + 2 条重复有效行）→
  20000 行不整理 → 20001 行整理成 3 行（去过期 + 去重）。注册进 `run_all_suites.js`（134→135 套）并挂到
  `rules.js` 的 `server-sync` 规则（改 `device-sign.js` 必跑）。
- **产检排期 `cs_003`（15-20 周）高龄产前诊断口径校正：子项名去掉「≥35岁首选」，文案改为「首选羊水穿刺等产前诊断，知情后可考虑无创DNA」**
  （`app/server/node/data/checkup_schedule.json`、`checkup_subitem_aliases.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  原数据写「无创DNA-PLUS(≥35岁首选)」「高龄孕妇(≥35岁)建议直接选择无创DNA-PLUS或羊水穿刺」、
  「≥35岁或唐筛高风险者选无创DNA或羊穿」，把 NIPT 筛查与介入性产前诊断并列成高龄「首选」。
  按《产前诊断技术管理办法》（预产期年龄 ≥35 岁为产前诊断指征）与《高龄妇女妊娠前、妊娠期及分娩期管理专家共识（2019）》
  （高龄孕妇首选侵入性产前诊断，拒绝或禁忌者知情后可考虑 NIPT），参考中华医学会围产医学分会高龄孕产妇管理共识
  （推荐所有高龄孕妇行产前诊断；<40 岁且仅年龄为高危因素者知情同意下可考虑 NIPT），改为：子项名
  「无创DNA-PLUS(扩展性筛查)」（旧名登记进 `checkup_subitem_aliases.json` 的 `cs_003` 别名，历史报告仍挂回原行）、
  description 写「预产期年龄≥35岁建议产前诊断（羊水穿刺），NIPT 属筛查不能替代诊断」、preparation[3] 写
  「高龄孕妇(预产期年龄≥35岁)建议首选羊水穿刺等产前诊断；拒绝或不宜穿刺时，知情选择后可考虑无创DNA（NIPT 属筛查，不能替代诊断）」。
  套件 `audit()` 新增高龄产前诊断口径判据（无创子项名不得含首选/优先；提高龄的文案不得把无创写成首选或并列选项、
  必须给出产前诊断建议；提 NIPT 的文案至少一条点明「属筛查 + 诊断」），S4 新增 cs_003 哨兵与别名登记断言，
  R 新增 5 条反例 + 2 条点名断言（30 → 39 项）。
- **nonce 内存表超额腾位不再让未过期的 nonce 丢掉防重放**（`services/device-sign.js`、`tools/verify/verify_device_sign.js`）：
  `_pruneNonces` 在 `_nonces.size > NONCE_MAX(5000)` 时原来不判过期、直接按插入顺序砍掉最早的 1/4，而
  `_compactStore` 只从内存表重建文件 ⇒ 被砍掉的**未过期** nonce 在内存和 `.sign-nonce` 里同时消失，
  抓包者在 ±300 秒时间窗内把这条请求重放会被当新 nonce 放行（需 10 分钟内 >5000 个合法签名请求才触发，
  属边缘，但不该拿防重放换内存）。改为：超额时先清过期条目，仍超额才腾到 3/4 水位（3750）并置
  `_evictedLive`；此后内存未命中先回查 `.sign-nonce`（同设备同 nonce 有未过期行即拒），整理改为以磁盘
  内容为底合并内存表（被腾出的未过期条目不会被顺手删掉；盘上不再有「只在盘上」的未过期条目时复位
  `_evictedLive`，日常路径仍零额外 IO）。`verify_device_sign.js` 68 → 74 项：新增 `NONCE_MAX` 导出断言与
  6 项超额腾位 / 磁盘回查断言（19990 条未过期 + 10 条过期种子 → 腾到 3750+1 有界、追加到 20001 行触发整理
  仍保留被腾条目、被腾 nonce 重放被拒且文案「已经处理过」、全新 nonce 不被误伤、满 10 分钟过期后可重新占用）。
- **产检排期 `cs_006`（28-30 周，小排畸）体重管理提示改为按孕前 BMI 分层（WS/T 801—2022），不再用「每周增重不超过 0.5kg」一把尺子**
  （`app/server/node/data/checkup_schedule.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  原 `preparation[2]` 写「记录近期体重变化（每周增重不超过0.5kg为宜）」—— 没按孕前 BMI 分层，也没说明只适用于单胎。
  按国家卫生行业标准 WS/T 801—2022《妊娠期妇女体重增长推荐值标准》（2022-07-28 发布、2022-10-01 实施，适用于我国妇女单胎自然妊娠），
  孕中晚期每周体重增长推荐值（范围）：低体重 BMI<18.5 为 0.46（0.37~0.56）kg/周、正常 18.5≤BMI<24.0 为 0.37（0.26~0.48）kg/周、
  超重 24.0≤BMI<28.0 为 0.30（0.22~0.37）kg/周、肥胖 BMI≥28.0 为 0.22（0.15~0.30）kg/周；统一的 0.5kg/周 上限对超重 / 肥胖偏松、
  对低体重偏紧（双胎另有推荐，不套此表）。改为 `preparation[2]`「记录近期体重变化：孕中晚期每周增重参考（单胎，按孕前BMI）——
  低体重(BMI<18.5) 0.37~0.56kg、正常(18.5≤BMI<24.0) 0.26~0.48kg、超重(24.0≤BMI<28.0) 0.22~0.37kg、肥胖(BMI≥28.0) 0.15~0.30kg」，
  并新增一条「增重过快或过慢请咨询产检医生」。套件 `audit()` 新增孕中晚期增重速率口径判据（preparation 提体重却缺「每周增重」参考判红；
  提每周增重的条目不得写「不超过 0.5kg」一把尺子，必须写全 4 档 BMI 区间 + BMI 切点 18.5/24.0/28.0 + 「单胎」限定），
  S4 新增 cs_006 哨兵，R 新增 4 条反例 + 2 条点名断言（39 → 46 项）。
  前端 `weekly-development.ts` 两处固定增重值（「每周约 0.3~0.5kg」「孕晚期每周约 0.5kg」）属前端共享产物，本轮未动。

- **请求签名 nonce 补字符集与长度上限校验**（`services/device-sign.js`、`tools/verify/verify_device_sign.js`）：
  nonce 原来只验「≥16 字符」，不验字符集也不设上限。`.sign-nonce` 是 `deviceId \t nonce \t 到期毫秒` 的 TSV，
  Node 的 HTTP 头解析放行制表符与超长值（换行被拒），带 `\t` 的合法签名请求（如 `aaaaaaaaaaaaaaaa\t9999999999999`）会把一行写成四段，
  重启重载按前三段解析成「另一个 nonce」（到期值还是客户端塞进 nonce 里的那个数）—— 原请求的 nonce 没被记住，
  10 分钟内重启后同一已签名请求可重放成功（探针实证重载后返回 `{"ok":true}`）；12,000 字符的长 nonce 也能通过并把单行撑到 12KB+，
  追加文件涨到 COMPACT_AT(20000) 行才整理前可达几百 MB，磁盘回查 / 整理还要整份读进内存。现在 `verifyRequest` 要求 nonce 为
  16–128 个字符、只允许字母数字与 `. _ ~ + / = -`（覆盖 Android 的 UUID hex 32 位、回归的 randomBytes(16).hex 与 base64/base64url），
  超长或含制表符 / 空白 / 冒号等一律 401 且不占用去重表、不落盘。`verify_device_sign.js` 74 → 79 项（制表符 / 空格 / 冒号拒收、
  128 字符用满字符集放行、129 字符拒收 5 项）。触发需同时持有 token 与 sign_key，属输入校验硬化；
  `docs/mobile-sync-protocol.md` 的「≥16 字符」措辞（该文件正被并行会话修改）本轮未动。

- **产检排期 41 周条目 `cs_014` 把「延期妊娠」误写成「过期妊娠」，与 42 周条目重名**（`app/server/node/data/checkup_schedule.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  原 `week_range` 写「41周(过期妊娠)」、`preparation[2]` 写「过期妊娠风险略增」、description 写「超过预产期1周…决定催产方式」。
  过期妊娠 = 妊娠达到或超过 42 周（≥294 日）尚未分娩（《妇产科学》；《妊娠并发症和合并症终止妊娠时机的专家共识》：过期妊娠（≥42 周），
  建议 41 周~41 周+6 终止妊娠）；妊娠已达 41 周仍未临产者称延期妊娠（《妊娠晚期促子宫颈成熟与引产指南》引产适应证：
  延期妊娠（妊娠已达 41 周仍未临产者）或过期妊娠）。改为 `week_range`「41周(延期妊娠)」、description「妊娠已达41周（延期妊娠），
  通常需住院评估胎儿状况与宫颈条件，讨论引产方式」、`preparation[2]`「做好心理准备，延期妊娠继续待产风险会逐渐增加」（cs_015 42 周不动）。
  套件 `audit()` 新增妊娠时限术语判据（week_range 写「过期妊娠」而 week_end<42 判红；≤41 周条目的 description/preparation 自称「过期妊娠」
  且同句无「≥42 / 42周」定义说明判红；文案写「延期妊娠」而本条 week_start<41 判红），S4 新增 cs_014 哨兵，R 新增 4 条反例 + 3 条点名断言（46 → 54 项）。
- **网关鉴权闸门的 API 路径判定区分大小写，与 Express 大小写不敏感路由不一致：无网关头的大写路径请求被当静态资源放行**（`app/server/node/middleware/auth.js`、`tools/verify/verify_sync_merge.js`）：
  Express 默认大小写不敏感地匹配路由（`app.use('/api/v1', router)` 同样命中 `/API/V1/pregnancies`），而
  `authMiddleware` 原先用 `req.path.startsWith('/api/')` 判「这不是 API」、白名单也用原始 req.path ⇒ fnos 模式下
  不带任何 X-Trim-* 网关头、路径写成 `/API/V1/...` 或 `/Api/V1/...` 就被当静态资源放行，`auth_source='none'`
  直接进业务路由（真服务探针实测 `/API/V1/pregnancies`、`/Api/V1/sync/state`、`/API/V1/daily-records` 均 200）。
  改为先算 `apiPath = String(req.path || '').toLowerCase()`，白名单与「非 API 放行」闸门都按 apiPath 判；
  设备端口配对免令牌仍用精确 `req.path === '/api/v1/devices/pair'`（不放宽大小写变体；设备端口大写前缀
  在 `services/device-channel.js` 已 404）。设备端口不受影响（大写 `/API/` → 404、`/api/v1/SYNC/state` → 401）。
  `verify_sync_merge.js` 137 → 145 项：网关缺头 6 项（大写/混合大小写一律 401、`/API/health` 200、带网关头大写路径 200）
  + 设备端口 2 项（大写前缀 404、大小写变体 401）；红检 HEAD 版 142/3 exit 1。
- **产检排期首次产检（`cs_001`，6-8 周建档）必检 / 推荐分级与《孕前和孕期保健指南（2018）》不符，且缺指南必查的地中海贫血筛查**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  指南首次产前检查（妊娠 6~13 周+6）必查：血常规、尿常规、血型(ABO 和 Rh)、肝功能、肾功能、空腹血糖、HBsAg 筛查、梅毒血清抗体筛查、
  HIV 筛查、地中海贫血筛查（广东、广西、海南、湖南、湖北、四川、重庆等地区）、早孕期超声（6~8 周）；备查：丙型肝炎（HCV）筛查、抗 D 滴度、
  75g OGTT（高危）、甲状腺功能检测、血清铁蛋白、PPD 试验、宫颈细胞学、宫颈分泌物淋球菌/衣原体、BV 检测、孕早期母体血清学筛查、NT 超声、
  绒毛穿刺、心电图检查；并明确「孕期不推荐常规检查：甲状腺功能筛查（尚无足够证据支持对所有孕妇常规筛查甲功）」。
  原 `cs_001` 把「尿常规」标成推荐（`required:false`）、把「甲状腺功能(TSH/FT3/FT4/TPOAb)」标成必检、「乙肝五项+丙肝抗体」合成一条必检
  （HBsAg 筛查属必查、HCV 筛查属备查），且没有地中海贫血筛查。改动：尿常规 → 必检；甲状腺功能 → 推荐（备查）；「乙肝五项+丙肝抗体」
  拆为「乙肝五项」必检 +「丙肝抗体(HCV筛查)」推荐，旧名登记进 `checkup_subitem_aliases.json` 的 `cs_001` 别名（读取时归一，历史报告仍挂回
  「乙肝五项」行）；新增「地中海贫血筛查(广东/广西/海南/湖南/湖北/四川/重庆等地区)」推荐（地区性必查，不替非高发地区用户硬标必检）。
  `verify_checkup_schedule_data.js` 的 `audit()` 新增首次产检必查 / 备查分级判据（首次产检条目：尿常规 / HBsAg / 超声必须必检；
  甲功 / 丙肝 HCV / 心电图必须推荐；不得缺地中海贫血筛查），S4 新增 cs_001 哨兵，C 新增 cs_001 拆行别名登记断言，
  R 新增 7 条反例 + 3 条点名断言（54 → 66 项）。红检：换回修前 `checkup_schedule.json` 跑同套 → 63 通过 / 3 失败 exit 1（audit 点名
  cs_001 尿常规标成推荐、甲功标成必检、「乙肝五项+丙肝抗体」标成必检、缺地中海贫血筛查；S4 哨兵与别名断言红），还原核 sha256 `E84A491D…` 一致后复跑 66/0。

- **产检附件上传在非法 :id 早退分支不删 `.upload-tmp` 临时文件，产检照片写库失败也不回滚已落盘文件**（`app/server/node/routes/checkup.js`、`tools/verify/e2e_checkup_upload.js`、`tools/verify/verify_checkup_report_view.js`）：
  multer 先把上传文件写进 `.upload-tmp/<随机名>`，路由才校验 `:id`（`POST /checkups/:id/photos`、`POST /checkups/:id/reports`）—— 非法 id（含
  `..%2F..%2Fevil` 路径穿越尝试）直接 `return 无效的ID格式` 不删临时文件；而 `.upload-tmp` 只在进程启动时清一次（`db.js` initDb），
  NAS 一跑几个月不重启 ⇒ 每次被拒上传都把孕期照片长期留在盘上（实测：原样跑一遍现有 e2e，`.upload-tmp` 里躺着 70B 残留文件）。
  同一类缺口还有产检照片落盘后写库失败不回滚：`/reports` 与 `/reports/from-nas` 早已是 `staged.push` + catch 里 `_cleanupStaged(staged)`，
  `/photos` 唯独缺这一处，`INSERT INTO checkup_photo` 失败时已 `moveFileSync` 到 `photos/checkups/<id>/photos/` 的文件成永久孤儿。
  改动：新增 `_dropUploaded(req)`，两条路由非法 `:id` 早退与其余早退分支（类型不符 / 缺字段 / 伪 PDF）及 catch 统一调用（原先 3 处裸 `unlinkSync`）；
  `/photos` 补 `staged` 跟踪（`moveFileSync` 后 push `destPath`、HEIC 转码后 push `photoPath`、catch 里 `_cleanupStaged(staged)` + `_dropUploaded(req)`）。
  `e2e_checkup_upload.js` 新增 `countTmp()` 与 6 项断言（7 → 13 项：报告 / 照片两条穿越被拒后 `.upload-tmp` 计数不变、正常产检照片上传成功并落盘、
  成功后 `.upload-tmp` 仍为 0）；`verify_checkup_report_view.js` audit 的 `_cleanupStaged(staged)` 阈值 2 → 3，新增反例「只摘第一处（/photos）回滚 ⇒ no-rollback」（57 → 58 项）。
  红检：HEAD 版 `routes/checkup.js` 下 e2e 3 项 FAIL exit 1（残留 1 / 2 / 2 个文件）、report_view 57/1 exit 1；还原修复版核 sha256 `3ACD27ED…` 一致后复跑 13/13 与 58/0。

- **产检排期第 3 次产检（`cs_004`，20-24 周「大排畸（系统超声）」）把指南必查的「血常规」「尿常规」标成推荐，且缺备查项目「经阴道超声测量子宫颈长度」**（`app/server/node/data/checkup_schedule.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  《孕前和孕期保健指南（2018）》妊娠 20~24 周产前检查：必查项目 ①胎儿系统超声筛查（妊娠 20~24 周）②血常规 ③尿常规；备查项目：经阴道超声测量子宫颈长度，进行早产的预测（早产高危者）。
  原 `cs_004` 的「血常规」「尿常规」为 `required:false`（界面显示「推荐」），且没有宫颈长度测量项。改动：血常规 / 尿常规 → 必检；新增「经阴道超声测量宫颈长度(早产高危者)」推荐（备查项，不强制）。
  `verify_checkup_schedule_data.js` 的 `audit()` 新增第 3 次产检必查 / 备查分级判据（20-24 周且名称含大排畸 / 系统超声的条目：系统超声 / 血常规 / 尿常规必须必检；不得缺备查项宫颈长度测量，存在时必须为推荐），
  S4 新增 cs_004 哨兵，R 新增 5 条反例 + 2 条点名断言（66 → 74 项）。红检：换回修前 `checkup_schedule.json` 跑同套 → 72 通过 / 2 失败 exit 1（audit 点名 cs_004 血常规 / 尿常规标成推荐或缺失、缺备查项「经阴道超声测量宫颈长度」；
  S4 哨兵红），还原核 sha256 `80338F0C…` 一致（CRLF 279 行 / LF-only 0）后复跑 74/0。Break Check：禁用该判据分支 → 67 通过 / 7 失败 exit 1，还原核 sha256 `6FC0BAF5…` 一致。
  相关 7 套（verify_checkup_schedule_data 74 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 238 项 exit 0。
- **分块上传入参用 `Number()` 隐式转换：`size` 收下 `true` / `[5]` / `"100"` / `1.5`，`offset` 收下空串 `?offset=` 当成 0**（`app/server/node/services/chunked-upload.js`、`app/server/node/routes/uploads.js`）：
  `create()` 原先 `Number(size)` 后只判有限正数：`Number(true)=1`、`Number([5])=5`、`Number("100")=100` 都能建出会话；`1.5` 小数会话永远凑不齐（append 整字节加、complete 要求 got === size），只能等 24h TTL 清掉。
  改动：`size` 必须是 JSON 数字且 `Number.isInteger(size) && size > 0`，否则 400「size 必须是正整数（字节）」；`PUT /uploads/:id` 的 `offset` 必须是匹配 `/^\d+$/` 的字符串且 `Number.isSafeInteger`，否则 400「offset 必须是非负整数」。
  `tools/verify/verify_sync_merge.js` 新增 12 项断言（145 → 157 项）：4 种非法 size 各 400 + code 1001 + 文案含「正整数」、被拒 init 不在 `.upload-sessions` 留目录、`size=1` 最小正整数照常建会话、
  `?offset=` / `?offset=0x0` / `?offset=0.0` 各 400、纯十进制 offset=0 正常收下（对照）、1 字节会话 complete 通过、删除后 `.upload-sessions` 计数回初值。
  改前先跑新断言：147 通过 / 10 失败 exit 1（四类非法 size 均 200，会话目录 2→6；`?offset=` 回 200 offset 1）。改后 157/0 exit 0；断点检查：只回退 `routes/uploads.js` → 153 通过 / 4 失败，只回退 `chunked-upload.js` → 151 通过 / 6 失败，还原核 sha256 一致后复跑 157/0。
  相关 8 套（verify_device_guard 35 / verify_device_sign 79 / verify_admin_gate 111 / t14_access_control 21 / verify_backup_schema_coverage 8 / verify_harness_discipline 71 / verify_inflight_baseline 42 / verify_rule_coverage 8）8/8 全绿 375 项 exit 0；`gate.js --staged` 14/14 套 615 项 exit 0。
- **产检排期第 5 次产检（cs_007，30-32 周「晚孕常规检查」）缺指南必查的超声检查，preparation 三条全在讲没有子项的胎心监护**（`app/server/node/data/checkup_schedule.json`）：
  《孕前和孕期保健指南（2018）》妊娠 29~32 周产前检查必查项目：①血常规、尿常规 ②超声检查：胎儿生长发育情况、羊水量、胎位、胎盘位置等；常规保健含胎位检查；备查项目：无。
  改动：cs_007 新增必检「B超(胎儿生长发育/羊水量/胎位/胎盘位置)」与「胎位检查」，description 补超声评估，preparation 三条「胎心监护…」改为 B 超无需空腹、继续每天自数胎动并带胎动计数记录、提前了解分娩方式 / 母乳喂养 / 新生儿护理知识。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增第 5 次产检必查口径判据（29-32 周条目：超声必检且名称写明胎儿生长发育 / 羊水量 / 胎位 / 胎盘位置；血常规 / 尿常规 / 胎位检查必检；preparation 提「胎心监护」但 items 无 NST 子项判红），
  S4 新增 cs_007 哨兵，R 新增 7 条反例 + 3 条点名断言 + 1 条真实文件形态断言（74 → 86 项）。红检：换回修前 json 跑同套 → 83 通过 / 3 失败 exit 1，还原核 sha256 `FF87B604…` 一致（CRLF 281 行 / LF-only 0）后复跑 86/0。Break Check：禁用该判据分支 → 75 通过 / 11 失败 exit 1，还原核 sha256 `EFC02097…` 一致。
  相关 7 套（verify_checkup_schedule_data 86 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 250 项 exit 0。
- **分块上传底层 fs 异常归一：ENOENT 回 404「会话不存在」，磁盘满 / 只读回 500 + 人话 + `retryable:true`，不再透出 `DATA_DIR` 路径**（`app/server/node/services/chunked-upload.js`、`app/server/node/routes/uploads.js`）：
  旧实现里 `create` / `append` / `complete`（`sha256File`、`_writeMeta`）/ `consume`（`renameSync`）的 fs 报错原文（带 `.upload-sessions\<id>\part` 绝对路径）
  从 `routes/uploads.js` 的 `_fail(res, e)` 按 400 + `e.message` 原样回出去：fnos 模式被出口脱敏整句换成通用「操作失败，请稍后重试」，客户端分不清
  「会话没了、重新 init」与「NAS 暂时写不进、字节先留着」；dev 模式 / 设备端口还会把绝对路径漏给客户端。现在 `chunked-upload.js` 新增
  `_fsFailure`（与 `photo.js` 的 `storageFailureOf` 同口径）：ENOENT → 404「上传会话不存在或已过期」（`create` 例外走通用 500）；ENOSPC / EDQUOT →
  500「NAS 磁盘空间不足，上传暂存没有写进去」、EROFS / EACCES / EPERM → 500「NAS 上的上传暂存目录暂时不能写入（权限或只读）」、其它存储 errno →
  500「NAS 写入失败，上传暂存没有写进去」，三种都带 `retryable: true`；EISDIR 等其余 → 500「上传暂存写入失败，请稍后重试」；errno 与路径只进服务端日志。
  `create` 失败先清半截会话目录；`consume` 先查 part 是否还在（不在 → 清空壳 + 404，part 还在不误删会话）；`attachStaged` 透 `retryable` 且
  未预期异常回固定 500；`routes/uploads.js` 的 `_fail` 不再把无 status 的异常原文回给客户端，并把 `retryable: true` 透进响应体。
  `verify_sync_merge.js` 157 → 176 项（HTTP 层删 part 收尾 404/1006 + part 占成目录 EISDIR 500 固定文案 + DELETE 清理；服务层子进程逐 errno 故障注入 11 项；
  routes 桩件 4 项）。红检 160 通过 / 16 失败 exit 1（含 `ENOSPC: ... write 'C:\...\.upload-sessions\...'` 原文泄露），改后 176/0；Break Check 禁用 ENOENT 分支
  173/3、击穿 `_fail` 兜底与 `retryable` 透传 174/2，还原核 sha256 一致后复跑 176/0；选区 14 套 634 项全绿 exit 0。
- **产检排期第 6 次产检（cs_008，32-34 周「晚孕复查」）preparation 写「胎心监护前适当进食活动」但 items 没有 NST 子项，且缺 32~34 周备查项与常规保健胎位检查**（`app/server/node/data/checkup_schedule.json`）：
  《孕前和孕期保健指南（2018）》妊娠 33~36 周产前检查：必查项目 尿常规；备查项目 ①妊娠 35~37 周 B 族链球菌（GBS）筛查（高危因素孕妇）②妊娠 32~34 周肝功能、血清胆汁酸检测（妊娠期肝内胆汁淤积症高发病率地区的孕妇）③妊娠 32~34 周后可开始电子胎心监护（NST，高危孕妇）④心电图复查（高危孕妇）；常规保健要询问胎动、阴道出血、宫缩、皮肤瘙痒等，体格检查同妊娠 29~32 周产前检查（含胎位检查）。
  改动：cs_008 新增必检「胎位检查」，新增三项备查（推荐）子项「胎心监护(NST)(高危孕妇)」「肝功能+血清胆汁酸(妊娠期肝内胆汁淤积症高发地区)」「心电图复查(高危孕妇)」；preparation 改为「胎心监护(NST)前适当进食活动，避免空腹导致胎动减少」「抽血查肝功能、血清胆汁酸需空腹，妊娠期肝内胆汁淤积症高发地区或高危孕妇可提前咨询医生是否加做」「关注是否有规律宫缩感或下坠感；如出现皮肤瘙痒（尤其手心脚心）或阴道出血，及时告知医生」。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增第 6 次产检备查 / 常规保健口径判据（32-34 周条目：尿常规必检；胎位检查必检；NST / 肝功能+血清胆汁酸 / 心电图复查三项备查必须存在且为推荐；preparation 提「胎心监护」但 items 无 NST 子项判红；preparation 缺「皮肤瘙痒」提示判红），
  S4 新增 cs_008 哨兵，R 新增 9 条反例 + 6 条点名断言 + 1 条真实文件形态断言（86 → 103 项）。红检：换回修前 json 跑同套 → 100 通过 / 3 失败 exit 1，还原核 sha256 `A062B280…` 一致（CRLF 285 行 / LF-only 0）后复跑 103/0。Break Check：禁用该判据分支 → 87 通过 / 16 失败 exit 1，还原核 sha256 `EB7FBD71…` 一致。
  相关 7 套（verify_checkup_schedule_data 103 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 267 项 exit 0。
- **设备通道「开启」在端口被占用时谎报成功：`POST /devices/channel` 回 `code:0` + `listening:true`，实际一个字节都没在听**（`app/server/node/services/device-channel.js`、`app/server/node/routes/devices.js`）：
  `startListener()` 以前同步调 `_srv.listen(...)` 后立刻 `return { ok: true, port }` —— `EADDRINUSE` 是异步 `error` 事件，HTTP 响应早已写完 `code:0` + `data.listening:true`（`listening: !!_srv`），
  `pair.html` 显示「已开启 · 端口 7801 正在监听」，实际没在听；路由里 `!r.ok` 的 1004「开启失败：端口可能已被占用，请查看应用日志」对真实占端口场景不可达（只有 `no-port` / `no-app` / 同步异常才回 1004）。
  改动：`startListener()` 返回 Promise，等 listen 的 `listening` / `error` 事件回来再 resolve —— 失败 `{ok:false, reason:'listen-failed'}`（先 `if (_srv === srv) _srv = null` 再 resolve，`status().listening` 如实为 `false`、`last_error` 记真实 errno 文案）；
  `lanDiscovery.start()` 包 try/catch，绑定失败不开发现；新增 `_starting` 记「正在 bind 的 Promise」（bind 未完成时再点「开启」等同一个结果，不再回 `already:true` 报成功）；
  `enable()` 与 `POST /devices/channel` 处理器改 `async`，`await` 之后 `!r.ok` 按 `reason` 回 1004（`listen-failed` → 「开启失败：端口可能已被占用，请查看应用日志」，`no-port` 照旧，其余 → 「开启失败：请查看应用日志」）。`attach()` 仍不 await（该 Promise 只 resolve 不 reject）。
  `verify_sync_merge.js` 176 → 179 项：端口被占时开启回 1004 且 `data.listening === false`、文案含「端口可能已被占用」且带 `last_error`、此时 UDP 发现也没开；另把「勾同意后开启」「能重新开启通道」收紧为响应里 `listening === true`。
  红检 177 通过 / 2 失败 exit 1（实得 `{"code":0,"enabled":true,"listening":true}`、`{"message":"success","last_error":null}`）；改后 179/0；Break Check A（失败也报成功）177/2、B（不摘 `_srv`）42/2，还原核 sha256 `8915E4DD…` 一致后复跑 179/0；选区 11 套 568 项全绿 exit 0。
- **产检排期 35-36 周「分娩前准备检查」（cs_009）8 项 items 全标必检：胎心监护(NST) 与 心电图(ECG) 被标成必检，缺常规保健的胎位检查与「皮肤瘙痒」提示**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`）：
  《孕前和孕期保健指南（2018）》妊娠 33~36 周产前检查（cs_008 与 cs_009 同属该窗口）：必查项目 尿常规；备查项目 ③ 妊娠 32~34 周后可开始电子胎心监护（NST，高危孕妇）④ 心电图复查（高危孕妇）；常规保健要询问胎动、阴道出血、宫缩、皮肤瘙痒等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
  改动：cs_009 新增必检「胎位检查」；「胎心监护(NST)」→「胎心监护(NST)(高危孕妇)」required:false、「心电图(ECG)」→「心电图复查(高危孕妇)」required:false；GBS 保持必检（《预防围产期B族链球菌病（中国）专家共识》2021：对所有孕 35~37 周孕妇进行 GBS 筛查，推荐等级 1B）；preparation 改为 6 条（NST / 心电图复查按「如医生建议加做」提示，新增皮肤瘙痒提示）；两个旧子项名登记进 `checkup_subitem_aliases.json` 的 cs_009 别名。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增 35-36 周条目备查 / 常规保健口径判据（尿常规 / GBS / 胎位检查必检；NST / 心电图复查必须为推荐；preparation 提胎心监护但无 NST 子项判红；缺皮肤瘙痒提示判红），
  S4 新增 cs_009 哨兵，C 新增 cs_009 改名别名断言，R 新增 8 条反例 + 8 条点名断言 + 1 条真实文件形态断言（103 → 122 项）。红检：换回修前 json 跑同套 → 116 通过 / 6 失败 exit 1，还原核 sha256 `EBE0DC8E…` 一致（CRLF 286 行 / LF-only 0）后复跑 122/0。Break Check：禁用该判据分支 → 105 通过 / 17 失败 exit 1，还原核 sha256 `BE661AF4…` 一致。
  相关 7 套（verify_checkup_schedule_data 122 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 286 项 exit 0。
- **配对接口的 IP 限流 429 不带 `Retry-After` 头与 `data.retry_after_s`，文案里的「10 分钟」写死**（`app/server/node/routes/devices.js`、`tools/verify/verify_sync_merge.js`）：
  `pairRateLimit` 超过「每 IP 10 次 / 10 分钟（含成功）」后原样回 `{"code":429,"data":null,"message":"尝试过于频繁，请 10 分钟后再试"}` —— 与设备端口 `device-guard` 封禁 429 及 `docs/mobile-sync-protocol.md` §429 约定的形状（HTTP 429 + `Retry-After` + `data.retry_after_s`）不一致；
  安卓 `ApiClient.callOnce` 从这两处取较大者作 `retryAfterSec`，配上对 429 时只能拿到 0；且固定窗口从该 IP 第一次请求算起，剩余时间可能远不到 10 分钟。
  改动：`pairRateLimit` 按 `rec.resetAt - now` 算 `retryS = Math.max(1, Math.ceil((rec.resetAt - now) / 1000))`，带 `Retry-After` 头与 `data: { retry_after_s: retryS }`，文案改为 `尝试过于频繁，请 ${Math.ceil(retryS / 60)} 分钟后再试`。
  `verify_sync_merge.js` 179 → 182 项：`httpReq` 返回值补 `hdr: res.headers`；末尾新增 3 项 —— 重启后从 127.0.0.1 签新码配对，第 11 次必须 HTTP 429、`Retry-After` 头与 `data.retry_after_s` 相等且在 1..600、文案分钟数与 `Retry-After` 一致。
  红检 180 通过 / 2 失败 exit 1（实得 `data:null`、无头）；改后 182/0；Break Check 去掉 `Retry-After` 头 → 180/2，还原核 sha256 `2F10D81B…` 一致后复跑 182/0
- **产检排期 37 周「足周初检」（cs_010）缺指南必查的超声检查，把备查的宫颈检查(Bishop评分)标成必检，缺常规保健的胎位检查**（`app/server/node/data/checkup_schedule.json`）：
  《孕前和孕期保健指南（2018）》妊娠 37~41 周产前检查：必查项目 ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可测脐动脉 S/D 比值] ② NST 检查（每周 1 次）；备查项目：子宫颈检查及 Bishop 评分；常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
  改动：cs_010 items 6 → 8 项 —— 首位新增必检「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」，新增必检「胎位检查」；「宫颈检查(Bishop评分)」required → false（备查，推荐）；「胎心监护(NST)」保持必检（37 周起由备查转为必查）；血常规、尿常规、血压体重宫高腹围、分娩征兆评估 保留必检（指南未列，国内临床常查，待医学顾问确认）；description 与 preparation 未动。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增第 7 次产检（37~41 周窗口）分级判据（超声必检且子项名写明胎儿大小 / 羊水量 / 胎盘成熟度 / 胎位；NST、胎位检查必检；宫颈检查(Bishop评分)必须存在且为推荐），S4 新增 cs_010 哨兵，R 新增 7 条反例 + 6 条点名断言 + 1 条真实文件形态断言（122 → 137 项）。红检：换回修前 json（sha256 `EBE0DC8E…`）跑同套 → 134 通过 / 3 失败 exit 1，还原核 sha256 `E6E85AA2…` 一致（CRLF 288 行 / LF-only 0）后复跑 137/0。Break Check：禁用该判据分支 → 123 通过 / 14 失败 exit 1，还原核 sha256 `41F9098C…` 一致。
  相关 7 套（verify_checkup_schedule_data 137 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 301 项 exit 0。
- **配对错码 8 次封 15 分钟只有静态接线断言、没有行为级护栏（P3-26「未覆盖」遗留）**（`tools/verify/verify_sync_merge.js`）：
  `routes/devices.js` 错码分支的 `device-guard.fail(req.ip, 'pair-code')` 此前只被源码正则盯着 —— 8 次错码是否真的把来源封掉、第 9 次是否真的在设备端口入口被 429 拦下，一条断言都没有。
  P3-46 把 `pairRateLimit` 的 429 形态修齐后两处阈值可分开观测（`pairRateLimit` 每 IP 10 次/10 分钟 > 封禁阈值 8 次）：套件末尾再重启一次进程清空内存态，
  从 127.0.0.1 连发 8 次错码（`code:'000000'`）→ 全部 HTTP 200 + 1002，第 9 次必须 HTTP 429 且带 `Retry-After` 头 + `data.retry_after_s`（840 < s ≤ 900，
  文案「来源认证失败次数过多，已临时限制；{ceil(s/60)} 分钟后再试」），审计 `guard_block` 记下 `kind: 'pair-code'`（182 → 187 项）。
  Break Check：摘掉那行 `guard.fail` 跑同套 → 182 通过 / 5 失败 exit 1（原静态 `guardHook` + 新 4 条打红），还原核 sha256 一致；改后 187/0 exit 0。
- **产检排期 38 周「足周复检」（cs_011）把必查的超声写成「如需要」标成推荐、把备查的宫颈评分(Bishop)标成必检，缺常规保健的胎位检查**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`）：
  《孕前和孕期保健指南（2018）》妊娠 37~41 周产前检查：必查项目 ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可测脐动脉 S/D 比值] ② NST 检查（每周 1 次）；备查项目：子宫颈检查及 Bishop 评分；常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
  改动：cs_011 items 6 → 7 项（按 cs_010 同序）—— 「B超(羊水/胎盘/脐带)(如需要)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」且 required false → true（必查 ① 超声）；新增必检「胎位检查」；「宫颈评分(Bishop)」→「宫颈检查(Bishop评分)」且 required true → false（备查，推荐）；「胎心监护(NST)」保持必检（每周 1 次）；血常规、尿常规、血压体重宫高腹围 保留必检（指南未列，国内临床常查，待医学顾问确认）；description 与 preparation 未动。
  `checkup_subitem_aliases.json` 的 cs_011 登记 2 条旧名别名（「B超(羊水/胎盘/脐带)(如需要)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈评分(Bishop)」→「宫颈检查(Bishop评分)」），读时归一、不改库。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增 38 周（cs_011）分级判据（超声必检且子项名写明胎儿大小 / 羊水量 / 胎盘成熟度 / 胎位；NST、胎位检查必检；宫颈检查(Bishop评分)必须存在且为推荐），S4 新增 cs_011 哨兵，C 段新增 cs_011 别名断言，R 新增 7 条反例 + 6 条点名断言 + 1 条真实文件形态断言（137 → 154 项）。红检：换回修前 json（sha256 `E6E85AA2…`）与修前别名表（sha256 `02F4940A…`）跑同套 → 149 通过 / 5 失败 exit 1，还原核 sha256 `A914CD7F…`（CRLF 290 行 / LF-only 0）与 `ACD7108D…` 一致后复跑 154/0。Break Check：禁用该判据分支 → 140 通过 / 14 失败 exit 1，还原核 sha256 `DE0B9F75…` 一致。
  相关 7 套（verify_checkup_schedule_data 154 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 318 项 exit 0。
- **本机回环来源的 `preferred` 固定回 `lan`，`lan` 清单为空时指向一条不存在的路**（`app/server/node/services/lan-info.js`、`tools/verify/verify_sync_merge.js`）：
  `preferredForSource` 对 `127.x` 直接 `return 'lan'`，不看本机 `snapshot().lan` 是否真有地址 —— NAS 只装组网或网卡全被 `VIRTUAL_NAME` 滤掉时，`/sync/state` endpoints、配对响应 `server`、UDP 发现都回 `preferred:'lan'` 而 `lan:[]`；`::1` 则落进 null。
  改动：回环来源（`127.x` / `::1` / `localhost`）改按 `snapshot()` 实际地址给 `'lan'` → `'tailnet'` → `null`；有局域网地址时行为不变。
  `verify_sync_merge.js` 187 → 192 项（169.254 → null 纯函数断言 + `withIfaces` 桩 4 条：只有组网 → tailnet、只有虚拟网卡 → null、有内网 → lan）。
  改后 192/0 exit 0；Break Check 换回修前 `lan-info.js` → 188 通过 / 4 失败 exit 1，还原核 sha256 `7F54DE50…` 一致后复跑 192/0。
- **产检排期 39 周「预产期前检查」（cs_012）把必查的超声写成「B超(羊水和胎盘评估)」标成推荐、把备查的宫颈检查标成必检，缺常规保健的胎位检查**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`）：
  《孕前和孕期保健指南（2018）》妊娠 37~41 周产前检查：必查项目 ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可测脐动脉 S/D 比值] ② NST 检查（每周 1 次）；备查项目：子宫颈检查及 Bishop 评分；常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
  改动：cs_012 items 6 → 7 项（按 cs_010 / cs_011 同序）—— 「B超(羊水和胎盘评估)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」且 required false → true（必查 ① 超声）；新增必检「胎位检查」；「宫颈检查」→「宫颈检查(Bishop评分)」且 required true → false（备查，推荐）；「胎心监护(NST)」保持必检（每周 1 次）；血常规、尿常规、血压体重宫高腹围 保留必检（指南未列，国内临床常查，待医学顾问确认）；description 与 preparation 未动。
  `checkup_subitem_aliases.json` 的 cs_012 登记 2 条旧名别名（「B超(羊水和胎盘评估)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈检查」→「宫颈检查(Bishop评分)」），读时归一、不改库。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增 39 周（cs_012）分级判据（超声必检且子项名写明胎儿大小 / 羊水量 / 胎盘成熟度 / 胎位；NST、胎位检查必检；宫颈检查(Bishop评分)必须存在且为推荐），S4 新增 cs_012 哨兵，C 段新增 cs_012 别名断言，R 新增 7 条反例 + 6 条点名断言 + 1 条真实文件形态断言（154 → 171 项）。红检：换回修前 json（sha256 `A914CD7F…`）与修前别名表（sha256 `ACD7108D…`）跑同套 → 166 通过 / 5 失败 exit 1，还原核 sha256 `2EA9CF59…`（CRLF 290 行 / LF-only 0）与 `1BC6BCAE…`（LF 24 行）一致后复跑 171/0。Break Check：禁用该判据分支 → 157 通过 / 14 失败 exit 1，还原核 sha256 `722AA552…` 一致。
  相关 7 套（verify_checkup_schedule_data 171 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 335 项 exit 0。
- **UDP 局域网自动发现在端口被占时被静默吞掉：`start()` 同步回 `ok:true` 不看 bind 结果，`status()` 只有 `{listening:false, port}`，说不出为什么、还能不能自动发现**（`app/server/node/services/lan-discovery.js`、`app/server/node/services/device-channel.js`、`tools/verify/verify_sync_merge.js`）：
  UDP 7802 被别的程序占着（或两个实例）时，`bind` 的 error 是异步的：旧 `start()` 同步 `return { ok: true, port }`、`_sock` 先赋值 ⇒ 刚调用那一瞬 `status().listening` 是 true；下一拍 error 才把 `_sock` 摘掉，接口里只剩 `discover:{port, listening:false}`，没有 `last_error`（顶层 `last_error` 只记 TCP，WARN 只在日志里）；且通道已在监听时再点「开启」直接回 `already`，不会重试发现。
  改动：`lan-discovery.start()` 改返回 Promise，等 `listening` / `error` 回来才 resolve（成功 `{ok:true, port}`，失败 `{ok:false, reason:'bind-failed'}`），`status()` 增 `last_error`、`listening` 只在 bind 成功（`_bound`）后为 true，`stop()` 结算在飞的 bind 并清 `last_error`；`device-channel.startListener()` 在 TCP listening 回调里等发现 bind 结果再 `finish`（发现起不来不影响设备端口、仍 `code:0`），已在监听时再点「开启」顺带重试一次发现（端口腾出来后自愈，不用先关通道）。
  `verify_sync_merge.js` 192 → 209 项：子进程直测模块（端口被占：`ok:false + bind-failed`、同步读到 `listening:false`、`last_error` 非空、`stop()` 清错；空闲端口同口径）+ 开启响应 `discover.listening:true` + 端到端（占住 UDP 端口 → 通道照常开启、`discover.last_error` 带原因、顶层 `last_error` 仍 null、设备端口 401 照常；释放后再点开启 → 自愈 + 探询恢复应答）。
  改后 209/0 exit 0；Red Check 换回修前两文件 → 199 通过 / 10 失败 exit 1，还原核 sha256 `3C215EF2…` / `A0FDE356…` 一致后复跑 209/0；Break Check A（`listening: !!_sock`）→ 207/2、Break Check B（去掉已在监听时的发现重试）→ 207/2，各还原复核一致。
- **产检排期 40 周「预产期检查」（cs_013）的超声缺指南必查的胎儿大小 / 胎盘成熟度 / 胎位要素、把备查的宫颈评分(Bishop)标成必检、缺常规保健的胎位检查**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  同属《孕前和孕期保健指南（2018）》妊娠 37~41 周产前检查窗口（与 37 周 cs_010、38 周 cs_011、39 周 cs_012 同口径）：必查 ① 超声检查（评估胎儿大小、羊水量、胎盘成熟度、胎位）② NST 每周 1 次；备查：子宫颈检查及 Bishop 评分；常规保健体格检查同 30~32 周（含胎位检查）。cs_013 items 6 → 7 项（按 cs_010 / cs_011 / cs_012 同序）：「B超(羊水量/胎盘钙化程度)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」且保持必检；新增必检「胎位检查」；「宫颈评分(Bishop)」→「宫颈检查(Bishop评分)」且改为备查（推荐）；「胎心监护(NST)」保持必检；血常规、尿常规、血压体重宫高腹围 保留必检（指南未列，国内临床常查，待医学顾问确认）；description 与 preparation 未动。
  `checkup_subitem_aliases.json` 的 cs_013 登记 2 条旧名别名（「B超(羊水量/胎盘钙化程度)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈评分(Bishop)」→「宫颈检查(Bishop评分)」），读时归一、不改库。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增 40 周（cs_013）分级判据（超声必检且子项名写明胎儿大小 / 羊水量 / 胎盘成熟度 / 胎位；NST、胎位检查必检；宫颈检查(Bishop评分)必须存在且为推荐），S4 新增 cs_013 单点与分级哨兵，C 段新增 cs_013 别名断言，R 新增 7 条反例 + 6 条点名断言 + 1 条真实文件形态断言（171 → 188 项）。红检：换回修前 json（sha256 `2EA9CF59…`）与修前别名表（sha256 `1BC6BCAE…`）跑同套 → 184 通过 / 4 失败 exit 1，还原核 sha256 `3283B0F0…`（CRLF 291 行 / LF-only 0）与 `E840760A…`（LF 28 行）一致后复跑 188/0。Break Check：禁用该判据分支 → 174 通过 / 14 失败 exit 1，还原核 sha256 `16C72B28…` 一致。
  相关 7 套（verify_checkup_schedule_data 188 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 352 项 exit 0。
- **产检 NAS 路径白名单解析软链 + 修 Windows 盘符分隔（P3-54）**：`routes/checkup.js` 的 `_nasRoots()` 改用 `path.delimiter` 拆分 `TRIM_DATA_*` 并把根统一成 `/` 形态，`_isNasPathSafe()` 在字面前缀判断之后追加 `fs.realpathSync` 复判（请求路径与各根都取 realpath，大小写只在 win32 折叠）——授权目录内软链指向目录外时 `/files/browse` 不再跟过去列目录、`POST /checkups/:id/reports/from-nas` 不再顺软链把目录外 jpg/pdf 拷进产检报告。`tools/verify/verify_path_traversal.js` 35 → 40 项（软链越界拒绝 2 条 + 授权目录 `/files/browse`、from-nas 导入、测试报告清理正向对照 3 条）。红检换回修前 `checkup.js`（sha256 `3ACD27ED…`）→ 37 通过 / 2 失败 exit 1；Break Check 去掉 realpath 复判 → 38 通过 / 2 失败 exit 1（顺软链列出目录外内容 / 把目录外文件拷进报告）；修复版复跑 40/0 exit 0。
- **产检排期 41 周「催产评估」（cs_014）的超声缺指南必查的胎儿大小 / 胎盘成熟度 / 胎位要素、缺常规保健的胎位检查、宫颈评分命名不统一，且把「妊娠≥41周，住院并引产」写成「讨论引产方式」「通常需住院观察」**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  同属《孕前和孕期保健指南（2018）》妊娠 37~41 周产前检查窗口（与 37 周 cs_010、38 周 cs_011、39 周 cs_012、40 周 cs_013 同口径）：必查 ① 超声检查（评估胎儿大小、羊水量、胎盘成熟度、胎位）② NST 每周 1 次；备查：子宫颈检查及 Bishop 评分；常规保健体格检查同 30~32 周（含胎位检查）；健康教育 ⑤「妊娠≥41周，住院并引产」。《妊娠晚期促子宫颈成熟与引产指南》：延期妊娠（妊娠已达 41 周仍未临产者）属引产适应证；引产前行胎心监护和超声检查；宫颈成熟度用 Bishop 评分法评估（≥6 分提示宫颈成熟，<6 分需先促宫颈成熟）。cs_014 items 7 → 8 项：「B超评估羊水量」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」（必检）；「宫颈成熟度评分(Bishop评分)」→「宫颈检查(Bishop评分)」（与 37~40 周统一命名，41 周为引产评估、Bishop 评分是选择促宫颈成熟 / 引产方式的依据，保持必检）；新增必检「胎位检查」；「胎心监护(NST)」保持必检；胎盘功能评估、血压体重、尿常规 保留必检，凝血功能复查 保留推荐（指南未列，待医学顾问确认）。description 改为「妊娠已达41周（延期妊娠），按指南应住院并引产，评估胎儿宫内状况与宫颈条件后选择引产方式」；preparation 3 → 4 条（新增「妊娠≥41周，按指南应住院并引产，不建议继续在家待产」「引产前会先评估宫颈成熟度（Bishop评分）：评分<6分为宫颈不成熟，需先促宫颈成熟」）。
  `checkup_subitem_aliases.json` 的 cs_014 登记 2 条旧名别名（「B超评估羊水量」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈成熟度评分(Bishop评分)」→「宫颈检查(Bishop评分)」），读时归一、不改库。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增 41 周（cs_014）分级与住院引产口径判据（超声必检且子项名写明四要素；NST、胎位检查、宫颈检查(Bishop评分)必检；description 必须写「住院…引产」且不得写「讨论引产」；preparation 不得写「住院观察」，必须有「住院…引产」与 Bishop / 宫颈成熟提示），S4 新增 cs_014 单点与分级哨兵，C 段新增 cs_014 别名断言，R 新增 8 条反例 + 8 条点名断言 + 1 条真实文件形态断言（188 → 208 项）。红检：换回修前 json（sha256 `3283B0F0…`）与修前别名表（sha256 `E840760A…`）跑同套 → 204 通过 / 4 失败 exit 1，还原核 sha256 `F3FBE3F0…`（CRLF 292 行 / LF-only 0）与 `10DDA75D…`（LF 32 行）一致后复跑 208/0。Break Check：禁用该判据分支 → 191 通过 / 17 失败 exit 1，还原核 sha256 `90B5A3A3…` 一致。
  相关 7 套（verify_checkup_schedule_data 208 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 372 项 exit 0。
- **产检「从 NAS 添加报告」网页端一直失败 + 入口校验补齐（P3-56）**：前端 `uploadReportFromNas`（`frontend/src/api/checkup.ts` 与已构建 `app/ui` 产物）用 `FormData` 发 multipart，而 `POST /checkups/:id/reports/from-nas` 没有 multipart 解析，`req.body` 恒 `{}`，永远回「缺少必填字段」；`routes/checkup.js` 新增 `parseFromNasFields`（multipart 用 `multer.none()` 只收文本字段、拒收文件字段，JSON/urlencoded 照旧），并补 `_isSafeOwnerId`（非法 `:id` 回「无效的ID格式」）、字段类型校验（回「字段类型不正确」）、`stat.isFile()` 守卫（目录/管道等回「NAS源路径不是普通文件」）、`copyFileSync` 失败只回可读文案并清理半截目标（不再把带服务端绝对路径的 EPERM/EISDIR 原文回给客户端）。`tools/verify/verify_path_traversal.js` 40 → 46 项；红检换回修前 `checkup.js` 40 通过 / 5 失败 exit 1，Break Check A/B 分别 43/2、45/1，修复版 46/0 exit 0。
- **产检排期 42 周「过期妊娠处理」（cs_015）的超声缺胎儿大小 / 胎盘成熟度 / 胎位要素、胎心监护命名不统一、把可选的 OCT 标成必检、缺宫颈 Bishop 评分与胎位检查，且把剖宫产写成过期妊娠的常规选项**（`app/server/node/data/checkup_schedule.json`、`app/server/node/data/checkup_subitem_aliases.json`、`tools/verify/verify_checkup_schedule_data.js`）：
  过期妊娠 = 妊娠≥42 周（《妇产科学》）；《妊娠晚期促子宫颈成熟与引产指南》：引产适应证含过期妊娠，引产前应检查骨盆、胎儿大小、胎位、头盆关系并做胎心监护和超声，宫颈成熟度用 Bishop 评分（≥6 分成熟，<6 分先促宫颈成熟）；ACOG Practice Bulletin No. 146：妊娠≥41 周可开始胎儿监护（NST / OCT / 胎儿生物物理评分 / 改良 BPP 均为可选，未规定最优方式），42 周后至 42 周+6 应引产，剖宫产仅用于通常产科指征（单纯过期妊娠不是剖宫产指征）。cs_015 items 6 → 8 项：「持续电子胎心监护」→「胎心监护(NST)」；「B超(羊水量与胎盘钙化)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」；新增必检「胎位检查」「宫颈检查(Bishop评分)」；「OCT催产素激惹试验」必检 → 推荐；血压体重、尿常规、凝血功能与肝肾功能复查 保留必检（后两项待医学顾问确认）。description 改为「妊娠已达42周（过期妊娠），应住院并尽快终止妊娠：评估宫颈成熟度后引产，有胎儿窘迫、羊水过少等产科指征时行剖宫产」；preparation 4 条（住院并尽快终止妊娠、胎心监护 + B超、Bishop 评分<6 分先促宫颈成熟、胎动监测 + 剖宫产仅在有产科指征时考虑）。
  `checkup_subitem_aliases.json` 的 cs_015 登记 2 条旧名别名（「持续电子胎心监护」→「胎心监护(NST)」、「B超(羊水量与胎盘钙化)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」），读时归一、不改库。
  `tools/verify/verify_checkup_schedule_data.js` 的 `audit()` 新增 42 周（cs_015）过期妊娠判据分支（超声四要素、胎心监护(NST)、胎位检查、宫颈检查(Bishop评分)必检；OCT 须为推荐；description 写「住院…终止妊娠」与「引产」且不得写继续待产 / 期待治疗；preparation 须有住院终止妊娠 / Bishop / 胎动提示，剖宫产句须带产科指征语境），S4 新增 cs_015 哨兵，C 段新增 cs_015 别名断言，R 新增 15 条反例 + 14 条点名断言 + 1 条真实文件形态断言（208 → 239 项）。红检：换回修前 json（sha256 `F3FBE3F0…`）与修前别名表（sha256 `10DDA75D…`）跑同套 → 235 通过 / 4 失败 exit 1，还原核 sha256 `CDAC2AB5…`（CRLF 294 行 / LF-only 0）与 `0906B1A2…`（LF 36 行）一致后复跑 239/0。Break Check：禁用该判据分支 → 210 通过 / 29 失败 exit 1，还原核 sha256 `4A182B32…` 一致。
  相关 7 套（verify_checkup_schedule_data 239 / verify_checkup_identity 25 / verify_checkup_sorting 12 / e2e_checkup_migration 38 / probe_push_schedule_impact / verify_checkup_frontend_patch 12 / verify_fetal_dev_data 77）7/7 全绿 403 项 exit 0。
- **产检 NAS 目录浏览不再被单条坏条目拖垮 + 目录名含 % 可浏览（P3-58）**：`routes/checkup.js` 的 `GET /files/browse` 逐条 `statSync` 加 try/catch——共享目录里残留的坏软链 / 悬挂 junction（如 `gone.jpg` 指向已删目标）以前会让整页回 1001 + `ENOENT` 原文（带服务端绝对路径），现在只跳过该坏条目、其余图片 / PDF 照常列出；去掉对 `req.query.path` 的二次 `decodeURIComponent`（Express 已解码一次），目录名里合法的 `%`（如 `100%done`）不再抛 `URI malformed`，畸形转义与重复 `?path` 数组也不再把内部错误原文回给客户端；目标目录 stat 失败统一回「目录不存在」、顶层异常只进日志回「目录读取失败」。`verify_path_traversal.js` 46 → 51 项（+5），红检 47/4、Break Check A 49/2、B 50/1。真机验证 not-run。
- **胎儿逐周发育文案事实校对（P3-59）**：`app/server/node/data/fetal_development.json` 8 处文案按教材与《孕前和孕期保健指南（2018）》改正——w8「心脏开始跳动，四肢萌芽」与 w6 重复（胎心搏动始于孕 5~6 周）改为「初具人形，主要器官分化基本完成」、「可以听到胎心音，避免自行服药」改为「B超可见胎心搏动，避免自行服药」（多普勒听诊约 12 周、听诊器 18~20 周）；w9「胚胎期结束进入胎儿期」提前 2 周（妊娠 10 周内称胚胎、11 周起称胎儿）改为「手指脚趾分化，主要器官基本成形」，并把「进入胎儿期」挪到 w11；w14「中期唐筛时间窗口」改为「中期唐筛（15~20周）时间窗口，注意预约」；w26「坚持数胎动」改为「胎动逐渐明显，开始留意胎动规律」（指南 29~32 周产检才提开始注意胎动或计数胎动）；w35「大部分宝宝已入盆」/ w36「头部入盆」改为「肾脏发育成熟，部分宝宝开始入盆」「肺部接近成熟，胎头开始入盆」（初产妇多在预产期前 1~2 周、经产妇多在临产后衔接）。`tools/verify/verify_fetal_dev_data.js` 新增 D4 段 12 条（auditFacts + 4 条正向锚点 + 7 条反例），77 → 89 项；红检 85/4、Break Check 88/1、相关 3 套 3/3 全绿 101 项。真机验证 not-run。
- **设置向导「测试目录是否可写」接口（`POST /app-config/check-path`）不再顺软链跑出授权范围，也不再回 Node 原始报错（P3-60）**：`routes/app-config.js` 原来只做 `path.resolve` 字面前缀判断——授权目录里一条指向目录外的软链（NAS 相册/共享目录挂到别的盘很常见）就能让它往目录外写 `.write_test_*` 探针文件并回「可写」，`<授权目录>/link-out/新子目录` 更会在目录外 `mkdir` 建出真实目录；`path` 传数组/数字把 `The "paths[0]" argument…` 原文回给前端；`TRIM_DATA_SHARE_PATHS` 写死按 `:` 切会把 Windows 盘符切碎；写失败把带绝对路径的 `e.message` 放进 `data.error`。现在根目录兼容 JSON 数组与 `path.delimiter` 分隔清单；`path` 非字符串回中文 1001「path 参数必须是非空字符串」；先字面、再两侧 realpath（不存在的候选路径取最近存在祖先的 realpath 再拼回剩余段）复判，软链指向授权范围外一律 1001「不允许访问该路径，超出授权范围」；写失败 `data.error` 只回中文原因（原始 errno 进日志）。`tools/verify/verify_path_traversal.js` 51 → 56 项（+5），56 通过 / 0 失败；红检换回修前 `app-config.js` 53 通过 / 3 失败；Break A（退回不解析软链）54/2、Break B（删非字符串守卫）55/1。
- **默认待产 / 月子清单业务口径校对（P3-61）**：三份默认清单模板（89 项）里 9 项「必带」与官方口径不符——「准生证」×2（住院 / 产房）按国卫办人口发〔2021〕21 号已改「生育登记」（可网上办），改为非必带并提示；「奶粉」「奶瓶」×2（住院 / 月子）按国家卫健委《促进成功母乳喂养十项措施》第 6 / 9 条与《母乳喂养促进行动计划（2021-2025年）》纯母乳喂养口径改为非必带并写明「配方奶仅是无法纯母乳喂养时的替代选择」；「吸奶器」×2（住院 / 月子）按四川省卫健委科普（仅母婴分离等客观困难才建议用）改为非必带；产房「红牛/功能饮料」按《正常分娩指南》（2020）2-18 / 2-19（低危孕妇产程中可按意愿进食饮水）改为非必带并提示含咖啡因；「手套」×2 与月子「收腹带」保持非必带、补提示（不建议长期戴手套；收腹带不推荐常规使用、剖宫产后遵医嘱短期固定伤口）。必带 64 → 55（住院 25→21 / 产房 13→11 / 月子 26→23），条目名 / 顺序 / 总数 89 不变（`_syncMandatoryFlags` 按 name 映射）。`tools/verify/verify_checklist_progress.js` 43 → 53 项：分母 64→55，新增 G 段默认清单口径审计（`auditChecklistFacts` + 必带合计 55 + 条目名不重复 + 7 条反例），53 通过 / 0 失败；红检换回修前模板 49 通过 / 4 失败；Break Check 禁用「奶粉非必带」判据 52 通过 / 1 失败。
- **图片上传跨挂载点降级复制中途失败不再把半个文件留在最终目录（P3-62）**：`services/fs-move.js` 的 `moveFileSync` 在 `renameSync` 报 `EXDEV` 后降级为 `copyFileSync + 删源`，而 `copyFileSync` 中途失败（磁盘满 `ENOSPC` / 配额 `EDQUOT` / `EIO`）不会自己删掉写了一半的目标文件——目标已在最终目录（`photos/album`、`photos/checkups/<id>/photos` 与 `reports`、`photos/diary`），不是 `.upload-tmp`（启动清理扫不到），调用方的 `staged` 列表又是在 move 成功后才登记，于是一个没有数据库记录、权限 644 的半截孕期隐私文件会永久留在相册里。现在失败时就地 `unlinkSync(dst)` 回滚半个目标文件（源保留，原错误原样抛出）。`probe_boundary_conditions.js` 新增 3 条（注入 EXDEV + `copyFileSync` 半写 + `ENOSPC`）；改后 229 通过 / 1 失败（唯一红为在途基线 contraction 静态断言，与本改动无关），Red 换回修前 228 通过 / 2 失败。
- **食材安全库数据口径（P3-63）**：`app/server/node/data/food_safety_v3.json`（13 分类 1128 条）此前没有任何数据口径套件，且 `metadata.safety_level_definitions` 缺实际在用的 `unsafe` 等级（`safety_by_stage` 206 个单元格、前端「不建议」）、`note` 计数漂移（写 1129 条 / 118 个别名，实际 1128 条 / 119 个）、「罐头肉」在 肉禽类 与 加工食品 重名。补 `unsafe` 定义（仅阶段分级用）、`note` 改为「共 1128 条…119 个食材带口语别名」、删掉 肉禽类 重名块（version 3.3 → 3.4）；新增 `tools/verify/verify_food_safety_data.js`（45 项：结构/元数据等级定义覆盖/计数一致/无重名与阶段自洽/酒精·生食·高汞鱼·咖啡因 200mg·药材等事实锚点/diet.js 读取端耦合 + 18 条反例），注册进 `rules.js`（food-safety-data）与 `run_all_suites.js`（135 → 136 套），三份文档套数同步；45 通过 / 0 失败，红检换回修前数据 37 通过 / 8 失败，Break Check 44 通过 / 1 失败。
- **设置向导共享目录清单走向统一：`/app-config/paths` 与 `/app-config/check-path` 共用一份 `TRIM_DATA_SHARE_PATHS` 解析，`is_writable` 改为真实可写判定（P3-64）**：真机 fnOS 注入的是分隔符分隔的纯路径清单，旧实现 `JSON.parse` 失败即回空数组（配置了共享目录也列不出来），现抽出 `_sharePathEntries()` 两个接口共用（JSON 数组 / 单条对象 / `path.delimiter` 清单都吃，非数组 JSON 不按分隔符乱切）；`is_writable` 由 `fs.existsSync` 改为「存在 + 是目录 + `accessSync(W_OK)`」，指向普通文件的条目不再误报可写；catch 不再回 Node 原文。`verify_path_traversal.js` 新增 2c 段 6 条（56 → 62），改后 62/0；Red 换回修前 60/2，Break 分隔符写死冒号 60/2。
- **设备通道「开启后立刻关闭」不再挂死后续开启（P3-65）**：`enable()` 还在等 `srv.listen()` 或 UDP 发现 bind 时用户点关闭，旧实现直接 `close()` 掉未监听的 server，`listen` 回调不再来了、也没人结算 `startListener` 的 Promise ⇒ 开启请求永远 pending，模块级 `_starting` 卡在永不结算的那一个，之后每次「开启」都复用挂死直到重启；若关闭发生在「端口已 listening、发现还在 bind」窗口还会回 `ok:true` 谎报已开启。现 `stopListener()` 先通过 `_startCancel` 把在途 start 以 `{ ok:false, reason:stopped }` 收尾并清空 `_starting`，`listening` 回调与发现 `then` 都复核 `_srv === srv`，`routes/devices.js` 对 `stopped` 回「开启已取消：通道已关闭，需要时请重新开启」。`verify_sync_merge.js` 新增通道竞态段 5 条（209 → 214），改后 214/0；Red 换回修前 212/2（两条 timeout），Break 取消时误回 ok:true 213/1。
- **推荐食谱数据口径（P3-66）**：`app/server/node/data/recipes.json`（110 道）驱动饮食页三餐推荐与 `/diet/recipes`、`/diet/spin` 的周窗 × 阶段过滤，此前没有任何数据口径套件；5 道菜「食材清洗」后文案没跟着改（红豆小米粥 hb 还在讲「薏米」「红糖」、contraindications 写「慎用薏米」；红枣小米粥 special_notes 写「含桂圆，孕期不宜」；红豆水写「薏米孕期不宜…改用赤小豆+茯苓」；牛奶炖雪梨写「木瓜孕期不宜…产后哺乳期食谱」+ hb「传统催乳方」；豆浆蒸饺写「油条…」——配料表里根本没有这些食材，菜谱却标着全孕期适宜），另有全麦馒头写「全麦低GI，饱腹不升糖」（错误承诺）。6 道菜 10 处字段改成与配料一致的保守表述；新增 `tools/verify/verify_recipes_data.js`（47 项：结构 + 3 哨兵 / 周窗×阶段可达 / 文案不得提到配料表里没有的孕期慎用食材或写承诺词 / 6 道修后文案 + 猪肝·通草·全熟硬提示锚点 / food_safety avoid 交叉 / diet.js 与 DietView 读取端耦合 / 27 条反例），注册进 `rules.js`（recipes-data，57 → 58 条）与 `run_all_suites.js`（136 → 137 套），三份文档套数同步；47 通过 / 0 失败，红检换回修前数据 44 通过 / 3 失败，Break Check 40 通过 / 7 失败。
- **推荐食谱服务端按周筛选接口的 nursing（产后）阶段永远不可达（P3-67）**：`routes/diet.js` 的 `/diet/recipes?week=N` 与 `/diet/spin?week=N` 原先各自内联「`suitable_weeks` 周窗 + `_weekToStage(week)` 阶段」双过滤，而 `_weekToStage` 把 week>42 定为 `nursing`（产后）、`recipes.json` 全部 110 道菜的周窗上限却都是 42 —— 两条件叠加 week≥43 全被周窗剔掉，95 道带 `nursing` 的菜在服务端永远拿不到。真 server 实测（修前）：`GET /diet/recipes?week=43` → count=0、`POST /diet/spin?week=43` → 1001「没有匹配的食谱」；网页端 `DietView.vue` 走 `?all=true` 只按 `suitable_stage` 过滤能选到菜，前后端不一致。修法：筛选口径抽到 `app/server/node/services/diet-filter.js`（`weekToStage` + `matchesWeekStage` 唯一出处），`nursing` 阶段不套孕周窗（周窗只到孕 42 周）、只按 `suitable_stage` 取菜，其余阶段与原内联口径逐格一致；`routes/diet.js` 删本地 `_weekToStage` 与两处内联过滤改调 `matchesWeekStage(recipe, week)`。`verify_recipes_data.js`（47 → 55 项）C 段改守 diet-filter 耦合、新增 N 段行为级产后可达（require 真跑：week=43/50 命中 95 道、week=42 仍 103 道、week 0..42 与旧口径 110×43 格逐格一致 + 旧口径反例必红）；`rules.js` 的 recipes-data 规则 match 扩含 `services/diet-filter.js`（58 条规则不变）。55 通过 / 0 失败；红检：服务拿掉 nursing 早退 52/3 失败、diet.js 换回 HEAD 54/1 失败；Break Check：注入 week=20 单点漂移 54/1 失败、关掉逐格一致性循环后同注入 55/0（证明它是在把关的那一条）；相关 6 套全绿 193 项。
- **启动时库损坏后恢复备份成功，数据库健康状态不再永远停在「未就绪」（P3-68）**：`db.js` 的 `reloadFromFile()` 原来只在 `_dbHealth.ok` 已为真时才清标记，启动自检失败把 `health.ok` 置 false 后，用户在设置页整库恢复成功并重载内存，`/api/health` 仍永远 degraded、旧损坏 reason 一直挂着（还会挡住新问题的 reason）、每 6 小时的自动备份也一直被跳过直到重启。现换库成功后先复位 `_dbHealth`（保留 `preserved_path`、清旧 reason 与 `recovered_from`），再由 `applySchemaAndMigrate()` 在新库上复检，新库若仍有问题会重新标红。`t9_verify_db_fixes.js` 新增「场景4b」4 条（23 → 27），改后 27/0；Red 换回修前 db.js 25/2（health.ok 仍 false、旧 reason 仍在），Break 只改 ok 不清 reason 26/1；db-persist 规则 9 套逐套通过。
- **4 道月子菜不再混进孕晚期（38–42 周）食谱（P3-69）**：`recipes.json` 里 recipe_048 麻油猪肝 / 049 花生猪脚汤 / 050 通草鲫鱼汤 / 051 黄豆糙米粥 的文案写的是「产后第一周的经典补铁菜」「月子里的经典催乳汤」「下奶经典方」「产后主食的稳妥选择」，麻油猪肝还自述「孕期不宜多吃」（猪肝维生素A极高），可 `suitable_stage` 却标着 `["late","nursing"]` + `suitable_weeks` `[38,42]` —— 孕 38–42 周（stage=late）的 `GET /diet/recipes?week=N` 与饮食页孕晚期三餐桌都会把它们当孕期食谱推出来（修前真 server 实测：week=38/40 的 110 道、week=41/42 的 103 道候选里都有这 4 道，`spin?week=40` 抽 250 次命中 7 次）。现 `suitable_stage` 只留 `["nursing"]`（产后专用）、`suitable_weeks` 改 `[0,42]` 占位（周窗只描述孕期 0–42 周，nursing 匹配不套周窗）；孕 38/40 周 110→106、41/42 周 103→99，产后 week=43/50 仍 95 道且这 4 道可达（`spin?week=43` 抽 250 次命中 9 次）。`verify_recipes_data.js` 55→69 项：W 段产后专用菜不算死条目，新增 P 段（文案只讲产后/月子/下奶的菜不得标孕期阶段、自述「孕期不宜」的菜不得标孕期阶段、产后专用菜 `suitable_weeks` 用 [0,42] 占位；4 道月子菜 week 38–42 命不中、43/50 全命中；混合菜不误报）+ R 段 8 条反例；改后 69/0，红检：新套件喂修前数据 62/7、旧套件喂修后数据 51/4；Break Check：recipe_048 stage 写回 late 62/7、红烧排骨文案写成产后 67/2（摘掉 P 审计数据级调用后同注入 69/0）；相关 6 套全绿 207 项。
- **整库恢复到一个当前应用读不懂的库时，不再回报「恢复成功」（P3-70）**：`db.js` 的 `reloadFromFile()` 以前在 `applySchemaAndMigrate()` 之后不看 `_dbHealth.ok` 就 `return true` —— 降级安装后恢复了新版本应用生成的备份（`PRAGMA user_version` 高于当前应用 `SCHEMA_VERSION`，或新库上 Schema／迁移失败）时，`applySchemaAndMigrate()` 已把库标成「未就绪、请勿继续录入」，`POST /export/restore-db` 却回报 `code 0`「恢复成功，已立即生效」并照常递增数据代次，不会走 catch 里的 `pre_restore` 回滚。现在未就绪直接抛错，恢复接口按既有回滚分支拷回恢复前数据并回 `code 1001`「恢复失败（数据库未就绪：…），已回滚到恢复前的数据」。`t9_verify_db_fixes.js` 新增「场景4c」5 条（27 → 32），改后 32/0；Red 换回修前 db.js 31/1（reloadFromFile 仍返回 true 报成功）、Break 抛错但抹掉 ok:false 31/1；db-persist 9 套全绿（t9 32 / verify_db_persist 13 / verify_write_persist 21 / probe_write_durability 19 / probe_async_save_race 4 步 / t15 7 / probe_schema_version 18 / probe_data_safety 82 / verify_silent_failures 20）+ verify_user_feedback_038 151。
- **饮食页 38 道内置兜底菜（defaultRecipes）与主库 recipes.json 同名菜口径对齐（P3-71）**：`routes/diet.js` 的 `defaultRecipes` 是 `recipes.json` 缺失时顶上的 38 道家常菜（菜名全部与主库重名，正常 topUp=0），但从未审过：玉米排骨汤分类写成「主食」（deriveMeals 把汤派进早餐）、清炖鸽子汤写成「荤菜」；清蒸鲈鱼全五阶段 + [0,42]、冬瓜排骨汤写「全孕期」却只标 mid+late、清炖鸽子汤写「全孕期」漏 nursing；干煸四季豆没写「必须炒熟」（四季豆含皂素须彻底煮熟）、清炒菠菜没写「先焯水」、豆浆蒸饺只写「经典安全早餐」没写豆浆煮沸；10 道带「低GI，稳定血糖 / 补钙佳品 / 健脑益智 / 预防贫血 / 利尿消肿 / 补血养颜 / 润肺养颜 / 低糖饱腹 / 经典安全早餐 / 滋补气血」等功效承诺（13 处）；38 道全缺 meals 与 special_notes（真 server 临时 ASSETS_DIR 不放 recipes.json 实测：all=true 38 道、旧功效词 13 处、week=0→32 / 13→36 / 40→38 / 43→30）。现 38 道兜底的 分类 / 周窗 / 阶段 / 配料 / 文案 / 餐别 / 注意事项 全部复制主库同名菜（按主库分类分组重排，id 仍 def_01..def_38），`verify_recipes_data.js` 69→83 项：新增 `auditFallback`（逐字段一致 + 旧功效词 + 枚举/周窗/meals 合法）与 G 段 6 项（含 require diet-filter 行为哨兵 week=0→27 / 13→32 / 40→38 / 43→31）+ R 段 8 条反例；改后 83/0，Red Check 新套件喂修前 diet.js 78/5、旧套件喂修后 69/0（无覆盖）；Break Check 玉米排骨汤分类写回主食 80/3、杂粮饭文案写回「低GI，稳定血糖」81/2。
- **产检「计划/实际完成日期」写入接口不再照单全收脏值（P3-73）**：`routes/checkup-schedule.js` 的 `POST /checkup-schedule/schedule-date`（产检页写 `schedule_dates` 表）原先入参零校验 —— 真 server 实测 `date` 传 `2026-02-30`（不存在的日历日）/ `abc` / `2026-8-1` / 数字 / 布尔 / 数组 全回「设置成功」并原样落库（数组被 sql.js 绑成 `{"0":…}` 对象、`true` 落成 `"1"`），传对象回 `code:1002` 且响应里连 `message` 字段都没有；`schedule_id` 传不存在的 `no_such_item` 或 5000 字符也照写成功（孤儿行：排期页不显示、导出 / 推送仍扫到）；`pregnancy_id` 不存在把 SQLite 原文 `FOREIGN KEY constraint failed` 回给客户端。现在三字段须为字符串、`date` 过 `config.isValidDate`、`schedule_id` 必须在当前 15 条排期表里（「产检项目不存在」）、`pregnancy_id` 必须存在（「孕期档案不存在」），不合法一律 `code:1001` + 中文原因且不落库；catch 只进日志、回固定文案。`tools/verify/e2e_checkup_migration.js` 38 → 48 项（新增 T10 段 10 条，真 server 覆盖上述全部拒绝分支 + 合法写入回归）。
- **产检「标记完成」等入口错误口径收口：不存在的档案不再回 HTTP 500 + SQLite 原文（P3-75）**：`routes/checkup-schedule.js` 的 `PUT /checkup-schedule/:item_id/complete` 原先只判 `pregnancy_id` 空不空、不验存在 —— 真 server 实测传不存在的档案时 INSERT 撞外键，回 HTTP 500 + `插入失败: FOREIGN KEY constraint failed`（前端 `client.ts` 对 500 也取 `data.message` 原样弹给用户）；同文件另有 7 处 catch / 写失败分支仍拼 `error.message` / `updateErr.message` / `insertErr.message` 原文或裸「服务器内部错误」。现在：预检 `pregnancy` 表，无档案回 `code:1001`「孕期档案不存在」（与 P3-73 的 `POST /schedule-date` 同口径）；写失败 / catch 统一固定中文文案（更新完成状态失败 / 标记完成失败 / 服务器内部错误 / 获取已完成孕周失败 / 获取产检时间表失败 / 获取产检日期失败，均「请稍后重试」），`logger.error` 留痕不变。`tools/verify/e2e_checkup_migration.js` 48 → 52 项（新增 T11 段 4 条：真 server 拒绝分支 + 合法回归 + 两条源码静态守卫）。
- **食材安全库两条提示口径修正（料酒不得标 safe + 三文鱼须彻底煮熟）（P3-76）**：`food_safety_v3.json` 里 ① 料酒 `safety` safe → caution、五阶段全改 caution，`note` 由「烹饪用酒精挥发后无害」改为「含酒精，烹饪后仍有残留（不会完全挥发）；孕期及哺乳期建议少用或不用，可用葱姜、柠檬等去腥替代」（依据：孕期妇女膳食指南 2022「孕妇应禁烟酒」、中华医学会科普、USDA 营养素保留表——炖煮 15 分钟仍留约 40% 酒精）；② 三文鱼 `note` 补「务必彻底煮熟，不吃生鱼片或刺身」（FDA / Mayo Clinic：低汞鱼推荐但须做熟）。等级分布 safe 683 / caution 239 → 682 / 240。`tools/verify/verify_food_safety_data.js` 45 → 48 项（auditFacts ②-补锚点 + 正向锚点 + 2 条反例）。
- **共享目录清单解析收成单一真源：`config.SHARE_DIR` 不再写死冒号切分（P3-77）**：`config.js` 的 `SHARE_DIR` 一直用 `split(':')` 取第一条，而 P3-64 已把 `/app-config/paths`、`/app-config/check-path` 的 `TRIM_DATA_SHARE_PATHS` 解析统一成支持「JSON 数组 / 单条 `{path,label}` / `path.delimiter` 分隔清单」的 `_sharePathEntries` —— 两套口径分裂：JSON 清单形态下 `SHARE_DIR` 成了整串 JSON 的切片（本机实测 `[{"path"`），Windows 盘符路径被盘符后的冒号切碎成 `C`，`export.js` 的默认备份落点 `SHARE_DIR/backups`、`/export/with-photos` 的 `exports`、`_backupAllowedRoots()` 允许根与 `/storage-info` 的 `shareDir` 跟着偏（`e2e_export_dir.js` 头注释还专门写了「TRIM_DATA_SHARE_PATHS 刻意不设——config.js 里它按 ':' 切分」）。现在把解析挪到 `config.js` 的 `sharePathEntries(raw)` 作单一真源，`SHARE_DIR` 取解析后第一条 path，`routes/app-config.js` 改绑 `config.sharePathEntries`（两个调用点行为不变）；`verify_path_traversal.js` 新增 2d 段 3 条钉死（JSON 清单 / 分隔符清单 / 空串三形态，起子进程只 require config.js 不联网），修前基线 62 通过 → 修后 65 通过；Red Check 换回修前 config/app-config 62 通过 / 3 失败（`SHARE_DIR` 实得 `[{"path"` 与 `C`）；Break Check 分隔符改回写死冒号 62 通过 / 3 失败。
---
## [Unreleased]

> 对照飞牛官方开发者文档（2026-12-02/03 那批更新）做的一轮打包合规收敛。
> 没有功能改动，改的都是"包里带着平台已经不认的东西""声明与实际能力不一致"。

### 修复 / Fixed

- **恢复时文件复制失败不再被静默吞掉**（`routes/export.js`）：原来单个文件复制失败只
  `log.warn`，响应里只有成功数 —— 用户看到「恢复完成: 155 条记录, 300 个文件」，
  不知道其中 1 张照片其实没落地（记录指向了不存在的文件）。现在两个恢复入口都在响应体里
  返回 `files_failed` 与 `files_failed_samples`（前 5 个文件名 + 原因），文案追加
  「⚠️ 有 N 个文件复制失败……可重试恢复或检查磁盘权限」，`log.api` 里也带上了失败数。
- **备份 `data.json` 加体积上限**（`routes/export.js`）：`/export/import-dir`、`/restore`、
  `/restore-latest` 三个入口原来一律 `readFileSync + JSON.parse`，没有任何上限（列表侧却有 8MB
  门槛）。放一个几百 MB 的 data.json 进备份目录，`JSON.parse` 会先吃掉数倍于文件体积的堆，
  进程直接 OOM —— 现场就是「点了恢复，应用没了」。现在新增 `readBackupJson()`：
  先 `statSync` 再看体积，超过 64MB 抛 `JSON_TOO_LARGE`，三个入口都回
  「data.json 体积 65MB 超过上限 64MB，已拒绝导入」并在**写库之前**返回；
  `/import-dir` 顺带补了原来完全缺失的 try/catch（坏 JSON 以前是 500）。
- **长任务心跳真的开始重复发了**（`middleware/long-task-keepalive.js`）：原守卫是
  `wrote || beat || res.writableEnded || res.headersSent`，第一次心跳之后 `beat` 与
  `res.headersSent` 必然成立 ⇒ 之后每个 tick 都直接 return。也就是说文件头与文档写的
  "20s 一次心跳"从来没生效过：20s 发一次，然后静默到网关 300s 读超时被掐断。
  现在只守 `wrote || writableEnded`，响应头只在第一次心跳时设一遍。
- **备份/恢复不再独占事件循环**（`routes/export.js`）：心跳逻辑改对也没用 —— 复制循环是
  逐个 `copyFileSync` 的同步代码，定时器一个 tick 都插不进来。`restoreBucketFiles`、
  `copyDirContentsRecursive`、`/backup` 里的 `copyToBackup` 改成 async，每 20 个文件
  `await tick()`（`setImmediate`）让出一次；复制语义不变（仍是逐个同步复制），19 个调用点全部 `await`。
- **前端超时文案覆盖"网关先掐断"**（`api/client.ts`）：网关 300s 读超时先把连接掐了，
  此时 axios 拿到的是 `ERR_NETWORK`/`ECONNRESET` 而不是前端自己的 `ECONNABORTED`，
  旧拦截器只认后者 ⇒"服务端可能仍在处理，请勿重复操作"这句提示根本不出现。三个 code 统一翻译。

- **恢复不再把「这台机器的恢复码」一起回滚**（`routes/export.js` + `services/restore-code.js`）：
  恢复是把备份里的 `app_config` 整表灌回去，而恢复码哈希也住在这张表里 —— 于是「改过码之后
  用一份更早的备份恢复」会把哈希退回旧值，表现为"我设的新码不管用了，旧码又能开"，最坏是
  退回"根本没设码"。现在恢复前先 `snapshotForRestore()` 存下本机哈希，事务写完之后
  `reapplyAfterRestore()` 再盖回去：**恢复码属于这台机器，备份里那份一律丢弃**；本机本来没设码
  就继续保持没设码。
- **相册删除与去重的 TOCTOU 窗口关掉**（`routes/photo.js`）：删除原来先 `unlink` 文件、最后才
  `DELETE` 记录 —— 中间那一刻记录还在、文件已经没了（`GET /photos/:id/file` 开空、去重索引
  还可能"复用"出一个马上被删的路径，插进一条指向空洞的新记录）。现在先删记录再删文件；
  上传侧命中复用也先 `existsSync` 确认文件真在，不在就放弃复用并明确回
  「文件在保存过程中被删除了，请重新上传」，**绝不留悬空记录**。
- **`/permission-status` 最坏 32.5s 收敛进 8s 预算**（`routes/export.js` + `services/open-api.js`）：
  逐条补转原来不限条数（几十条共享目录 = 几十次子进程），三个远端调用各自还有 7.5s 超时。
  现在一律带 `deadline` 剩余时间做超时，ACL 查询与语义路径补转**并行**，逐条补转封顶 6 条。
- **推送响应体加 256KB 上限**（`services/push-engine.js`）：`setTimeout` 只是空闲超时，对端
  持续吐数据时一字节都不会触发它，内存就一路涨。现在累计超过 256KB 直接 `res.destroy()`
  并按失败计（`settled` 保证只结算一次）。
- **`/export/download-dir` 不再跟随软链、也不再无限递归**（`routes/export.js`）：`statSync` 会
  顺着软链走出导出根，目录里再放个自指的链接就是无限递归。改用 `lstatSync` 跳过软链，
  并加深度 20 / 文件数 2 万的硬上限，跳过的数量按 `symlink`/`depth`/`unreadable`/`truncated`
  分项回传，不假装"全导出了"。
- **备份与恢复互斥，同一秒的两次备份不再写进同一个目录**（`routes/export.js`）：`POST /backup`、
  `/restore`、`/restore-latest` 三个入口现在共用一把 `_withDestructiveGate` 闸（释放挂 `res` 的
  `finish`/`close`，带 1 小时兜底过期），第二个请求直接回「已经有一个「备份」任务在进行中」；
  备份目录名撞车时追加 `-2`、`-3` 后缀。
- **`_isUnderAnyRoot` 认真实路径**（`routes/export.js`）：原来只比 `path.resolve` 的字面结果，
  `/vol1/photos/../..` 或软链就能绕过根目录判断。现在字面路径与 `realpathSync` 两个口径都比，
  根自身也取真实路径。
- **`LOG_LEVEL=DEBUG` 时不再把验证码/密钥写进日志**（`server.js`）：请求体摘要对
  `code`/`old_code`/`new_code`/`restore_code`/`secret*`/`password`/`token*`/`api_key`/`key`
  统一打 `[redacted]`。
- **推送调度器「没有孕期档案」不再中断整轮**（`services/push-engine.js`）：那处 `return` 应为
  `continue` —— 一个渠道取不到档案，后面的渠道与宝宝提醒全被跳过；同时加了 `ticking` 重入闸，
  上一轮没跑完时不会叠第二轮。（`doseReminderTick` 里同名的那处 `return` 是对的，保留。）
> 护栏：`probe_long_task_timeouts.js` 之前只断言"心跳之后仍能拿到完整 JSON"，从没断言
> "心跳会重复"。本次补了 5 条 —— 重复心跳（250ms handler 内 ≥3 次）、反向用例（守卫带 `beat`
> 只发 1 次）、三处复制调用点逐个 `await`（抽掉一个实测打红）、三码超时提示。
- **「添加记录 → 日记」不再自己写一套净化**（新增 `utils/diary-html.ts`）：日记页走 DOMPurify 白名单，
  编辑弹窗却是一段黑名单正则（删 `<script>`、删**带引号**的 `on*`、替换**带引号**的 `javascript:`）
  —— `<img src=x onerror=…>` 这种无引号写法直接漏过，而日记内容可以来自导入的备份 JSON。
  现在两处共用同一份白名单实现，`probe_xss_sanitize` 的 11 条真实载荷对这条链路一起生效。
- **首页「产后第 N 天」与月子页对齐到同一天**（`utils/postpartum.ts` + `views/DashboardView.vue`）：
  前端原来用 `dayjs().startOf('day').diff(…, 'day')`（浏览器本地零点），后端 `dayDiff()` 是
  `Date.UTC(y,m,d)` 相减；手机与 NAS 时区不同就会一边第 12 天、一边第 13 天。前端换成与后端逐字
  等价的 UTC 日历算法，首页再从 `/postpartum/summary` 拿后端那一份 `today` 当基准（拿不到才退回
  浏览器日期）。
- **首页心情文案并回收口**（`views/DashboardView.vue`）：原来又抄了一份 `['', '很差', …, '很好']`，
  与 `utils/format` 的 `MOOD_OPTIONS` 同义重复 —— 将来只改一处就会出现同一格数据两种说法。
- **记录页和统计页不再把「加载失败」显示成「没有数据」**（`views/RecordView.vue`、`views/StatsView/StatsPanel.vue`）：
  记录页的 `fetchRecords` 是 `catch { /* ignore errors silently */ }` 且只有 `code===0` 才赋值 ——
  断网 / 500 / 网关掐断时列表空着，用户看到的是「这一天还没有记录」，等于告诉他数据没了。
  统计页更直接：catch 里只 `console.error`，图表空着的同时**空态文案照常显示**
  （"暂无数据，先去记录一些吧"），把"没加载出来"伪装成"没记过"。
- **清单页的加载异常不再无人接**（`views/ChecklistView.vue`）：`loadChecklists` 原来只有 `finally`、
  **没有 `catch`** —— 从 `onMounted`/`watch` 里被调起时，请求失败就是一个没人处理的 rejection，
  而页面同时渲染空清单，用户看到的是「我的准备项被清空了」。现在补 `catch` + `loadError`，
  失败给原因 + 就地重试（`code!==0` 同样按失败处理）。
  现在两页都区分「失败」与「空」，失败给一句原因 + 就地重试按钮，`code!==0` 也按失败处理。
> 护栏（本批）：`probe_boundary_conditions.js` 从 206 条加到 **227 条**，新增一段
> 「2026-12-11 加固批」逐条对着上面每个修法写断言，且每条都配一条"旧写法已消失"的反向自检
> —— 光断言新代码在，挡不住把旧代码再加回来。`e2e_restore_partial_fail.js` 加 E15–E17
> 真跑恢复码语义（改码 → 用老备份恢复 → 新码仍能过、老码不复活）；把 `reapplyAfterRestore`
> 开头加一句 `return;` 实测 E17 打红，还原后哈希一致。

### 变更 / Changed

- **移除 `app/ui/index.cgi`**：官方 2026-12-02 明确"移除 index.cgi 方案"，静态页面与系统域名
  访问统一走网关。本应用只有统一网关一条入口（网关直连 `app.sock`），这个 CGI 早已不被调用，
  却还挂着两套探针和一段部署文档口径（`PJ_CGI_MAX_TIME=600s`、t17 请求体转发）。
  连带下线 `t17_index_cgi_body.js`，长任务口径改由 `probe_long_task_timeouts.js` 守
  （前端数值 + 心跳 + 「包里不得再有 CGI 入口」的反向断言），构建 Step 6 也加了同一条反向断言。
- **`config/resource` 去掉 data-share 的自授权**：`permission.rw` 原来是给应用自己的运行用户授权，
  而系统本来就会给运行用户开 ACL，官方文档也写明 `permission` 只在"其他应用或系统用户需要访问"时才配。
- **`ui/images/icon_64.png` 换成真的 64×64**：之前和 `icon_256.png` 是同一个 256px 文件（字节数一致），
  入口按 `{0}` 取 64 尺寸时拿到的是张 256 的图。
- **构建不再把 `ui/.trash` 打进包**：Step 1.5 把冗余产物移进 `app/ui/.trash` 隔离，Step 4 整拷
  `app/ui` 时把它一起带进了 `app.tgz`（0.0.38 里能查到空目录 `ui/.trash/debug-20261207`）；
  Step 6 增加"包内不得含 `.trash`"的断言。

> `manifest` 的 `sub_version` **保留不动**：它不是官方现行字段表里的字段（只有 `version`），
> 但打包闸门拿它当版本一致性锚点（`build.ps1` Step1 / `gate.js` / `verify_pkg_versions.js` 三处都在比
> "`sub_version` == `version` 且 3 段式"）。删它要连带改三套校验和发版流程，收益只是少一个被忽略的字段，
> 风险却是把"5 处版本号同步"这条既有铁律弄松 —— 等确认官方确实不认它再一次性拆。

### 安全 / Security

- **导出到「整卷兜底目录」时补一道当前账号 ACL 校验**：`POST /backup` 原来只判断目标是否在
  `/vol1`~`/vol10` 之下就放行，官方 FAQ 要求"再限制到应用已获授权、且当前用户有权访问的目录"。
  现在落在授权目录/共享目录/备份落点/手动确认目录之外的路径，会再问一次 `trim.file.checkUserACL`；
  明确回"不可写"才拒（给的是"换个文件夹 / 去开权限"的人话引导），开放 API 不可用时降级放行
  —— 与 `/permission-status`、`probeDiskUsage` 的降级口径一致，绝不因为查不到就把正常导出挡死。

---

## [0.0.38] - 2026-12-07

> 真机实测驱动的修复批：socket 权限、错误语义、路由冲突、退避与历史权限。

### 安全 / Security

- **应用 socket 权限 0666 → 0600**
  原来任何本地账号都能 `curl --unix-socket app.sock -H 'X-Trim-Isadmin: true'`
  自封管理员（真机已复现）。收紧前先确认了网关侧的真实连接身份：同机 babycare
  (`srwxr-xr-x`)、xfb / fn-appstores-client (`srw-rw----`，组也不是 `www-data`)
  都照常工作 ⇒ 连过来的对端是 root 或应用自身 uid，0600 不会把网关挡掉。
  留 `PJ_SOCKET_MODE` 环境变量作为排障口子。
- **恢复/导入改由「恢复码」把关，不再只看身份**
  会覆盖整库的 5 条接口（`/restore`、`/restore-latest`、`/export/import-json`、
  `/export/import-dir`、`/export/restore-db`）原先是 `requireAdmin`：家里共用一台 NAS 时，
  「谁是谁」挡不住「手滑点错」。现在改成恢复码（4–20 位字母数字，sha256 + 定长比较）：
  没设码 **fail-closed**（403 + 人话提示，不是默默放行）、码错**不写库**、
  改码必须带旧码、忘记可让管理员清空后重设（清空期间谁都恢复不了）。
  🔴 定位写清楚：**防误点，不防人** —— 盐是固定串，hash 随备份一起导出，可离线暴破。
  这是有意取舍（家庭场景没有可信的密钥保管处），别把它当访问控制用。
- **CORS 预检不再 401**：`OPTIONS` 在 `authMiddleware` 之前应答 204（预检按规范不带身份头）。

### 修复 / Fixed

- **非法 JSON → 500「服务器内部错误」**：全局错误处理器只特判 413，`entity.parse.failed`
  被压成 500。现在所有 4xx 按原状态码回，JSON 语法错给可操作文案。
- **未知 `/api` 路径返回 HTML 200**：`/api/v1/no-such-endpoint` 落到 SPA 兜底，
  前端 `r.json()` 抛 SyntaxError，看到的却是「JSON 解析失败」。现在统一 JSON 404。
- **`/daily-records/diaries` 死路由**：被 `GET /daily-records/:record_date` 先吃掉，
  diary 路由的别名接口永不达。参数路由改为先验 `YYYY-MM-DD` 形状，否则 `next()`。
- **未知前端 hash 路由白屏**：`#/no-such-page` 下 `#app` 0 字符。加 catch-all 回首页。
- **日记页「孕X周」参照系错位**：卡片上的孕周把日记日期当成了末次月经 ——
  9 月 26 日的日记显示「孕10周」，按 LMP 9/1 实际是孕3周；今天写的则是「孕0周」，
  越老的日记数字越大。改为按「日记日期 − LMP」计算，并在保存时把 `gestational_week`
  落库（此前前端不传、后端不填，恒为 0，日记 PDF 的周数栏永远空着；老数据在下次编辑时补上）。
- **日记页其他完善**：标题独立成行（原来四块挤在一行，手机上被切成「4热t」）；
  只插图片不写字也能保存（贴 B 超图不配文字是常见用法）；列表改为 20 条/页 +
  「加载更多」（此前固定 `page_size=100`，第 101 篇起静默消失）；删除改成应用内确认框
  （手机 WebView 会吞原生 confirm）；过了预产期显示「已过预产期 N 天」，不再永远「0天」。
- **日记只看不写**：点卡片进只读预览（正文超 20000 字时按 id 取全文），想改要点「编辑」——
  原来点卡片直接进编辑器，手机上滑列表很容易误触改坏正文。
- **日记搜索与心情筛选**：标题/正文关键词 + 五档心情，都在服务端过滤（分页不会漏；
  `%` `_` 已转义，搜「100%」不会被当通配符），无结果可一键清除筛选。
- **日记 PDF 补插图与孕周**：正文插图按 `pathGuard` 嵌入（单张 15MB / 单篇 9 张 /
  全篇 120MB 三级上限，超出会写明「另有 N 张未嵌入」），周数写成「孕N周」，
  改版前的老日记按 LMP 兜底补算。
- **删除日记连盘一起清**：原先 `DELETE /diaries/:id` 只删库里的行，插图与 HEIC 原图留在
  磁盘上、`GET /daily-records/diary/:filename` 照样能打开 —— 确认框写着「删除后无法恢复」
  其实是假话。现在删除日记、编辑时把图从正文移除，都会清掉不再被任何日记引用的文件
  （仍被别的日记引用的只删记录不删文件）；上传成功但正文没保存的孤儿图由启动清理收走
  （只收 24 小时前的，正在写的草稿不会被扫）。解析口径与 PDF 导出共用
  `services/diary-images.js`。
- **写日记不再丢东西**：图片上传中禁用保存（此时图还没进正文，保存等于丢掉这张图）；
  点遮罩/关闭按钮时有未保存内容先确认（原先滑一下就没了）；保存直接取编辑器当前 HTML
  （不再依赖 `onUpdate` 是否同步过）；列表与预览请求带序号，先发后到的旧结果不会
  盖掉新筛选/新点开的那篇；标题限 80 字（服务端同样拒超长，不静默截断）。

### 稳定性 / Stability

- **落盘失败退避卡在 10s**：`_saveFailStreak` 只在异步路径计数，同步 `saveDb()` 失败不计账，
  计数停在中途 ⇒ 公式永远算不出 20/30s。两处都记账，并改用单一退避定时器
  （`markDirty` 不再插队），实测 5s→10s→20s→30s。`/api/health` 暴露 `save_fail_streak`。
- **历史文件权限不迁移**：早期包留下的照片/PDF/`data/*.json` 仍是 700（带执行位）。
  新增启动迁移 `services/data-perms.js`：目录 0700、文件 0600、跳过符号链接、按版本只跑一次。
- **备份里 `files/config/*.json` 是 775**：根因不在备份代码（全库无 `0o775`），而是
  `copyFileSync` 沿用源文件 mode，包里 `assets/*.json` 就是 775。复制后统一 chmod 0600，
  备份目录 0700、`data.json` 0600。
- **长任务被网关先掐**：网关 `proxy_read_timeout 300s`（系统配置，应用改不到）计的是
  「两次读到数据之间的间隔」。流式 ZIP/PDF 本来就有流量；「干完活才回 JSON」的
  备份/恢复/导入类接口加了 20s 心跳，避免前端看到失败而后端还在写盘。
- **一个路由文件出错 = 整块功能静默消失**：路由是逐个 `try/catch` 挂载的，某个文件语法错
  只会让那一整块（备份/恢复/导出）返回「接口不存在」，而进程照常运行、`/api/health` 照常 200。
  现在 `failedRoutes` 提到模块级：health 回 `degraded` + `routes_failed=N`，前端据此弹数据安全横幅。

### 12-09 → 12-11 追加（真机巡检驱动）

- **安装包 16.13 MB → 8.06 MB（-47.6%）**：裁掉的是同一份代码的多种构建 —— `pdf-lib` 的 UMD、
  `libheif-js` 的 asm.js 版与重复 `.mjs`、`pdfkit` 自带的 yarn 发布包与 standalone 版、
  `fontkit` browser 版、`sql.js` 变体，以及 `*.map` / `*.d.ts` / README / CHANGELOG / test / docs。
  入口加载路径一个不动（32 条必需入口 + 15 项真实调用冒烟兜底）。
- **上传按内容去重**：同一份字节的照片/视频只落一份盘，库里多条记录指同一文件；
  删除时改走引用计数，任一条记录删除都不会把别人还在用的文件带走。
- **孕周口径统一**：14–21 周按头臀长（CRL）显示同一数值，22 周起切头脚长；
  首页 chip 显式标注「头臀长/身长」；早期 0 克显示「不足 1g」。
- **视频封面固定单帧**：统一用 `ffmpeg -frames:v 1` 抽帧，不再多帧择优（避免同一视频每次封面都变）。
- **月子记录加前置闸门**：没填分娩日期时写月子记录直接拒绝（原先能写进库，
  但 `phase=unknown` / `day_index=null`，永远落不进倒计时），前端 `v-if` 只是渲染层不算闸门。
- **暗色主题对比度**：月子页删除按钮悬停色改用 `--error-color` 令牌，不再硬编码 `#d03050`。
- **导航高亮**：记录与统计之间新增「月子」tab，高亮断言由 9 项同步为 10 项（含手机 tabbar 独立白名单）。

---

## [0.0.37] - 2026-12-07

> 安全与稳定性硬化专项：鉴权分档、WebSocket 进程级兜底、长任务超时、分册导出与落盘可靠性。

### 安全 / Security

- **`/storage-info` 诊断分档**
  排查区原先既没挂 `verifyAuth`、也不在鉴权分档里：任何已登录的家庭成员都能取到
  `pid/uid/gid`、Node 版本、全部 `TRIM_*` 环境变量、安装目录与授权路径的文件名列表。
  现改为路由挂鉴权 + `_canSeeDiagnostics()` 分档（fnos 仅 `is_admin` 可见），普通成员
  `diag` 返回 `null`，前端 `v-if="diag"` 自动收起排查区；默认备份落点 / 授权目录 /
  手动目录 / 授权开关四个日常字段一个不少。
- **`/api/health` 保持分级**：匿名只回 `status/version/uptime`，`pid`、路由数、
  库错误里的本机路径只给已认证请求。
- 媒体产出一律 `600`，日志目录 `700` / 文件 `600`，数据库与备份 `600`。

### 稳定 / Stability

- **WebSocket 通道进程级硬化**
  `upgrade` 与 `message` 不经过 Express，同步抛错会落到 `uncaughtException` 并
  `process.exit(1)`：一条畸形请求（坏 upgrade 目标、非 WS 路径、`null` 报文）就能让整台
  应用退出或泄漏 fd。现改为解析自带 try/catch、统一 `rejectUpgrade()` 回 400/404/401 再关
  socket、报文非对象降成 raw、两个回调各自整体兜底、`type` 收敛白名单。
- **长任务超时统一 600s**
  按孕周分册导出实测 45 张/368MB 约 250s，而前端默认 30s、网关 curl 60s。超时不等于
  服务端失败：先放弃再重试就是并发整库覆盖。现只给 `/backup`·`/restore`·
  `/restore-latest` 带 `LONG_TASK_TIMEOUT`，`index.cgi` 同步 `PJ_CGI_MAX_TIME=600`，
  `ECONNABORTED` 翻成「服务端可能仍在处理，请勿重复操作」。
- **分册导出断连收手**：`close` 时 `!res.writableFinished` 才置 `aborted`，先 `destroy()`
  在写的流再删临时目录，循环每本开头查 `aborted`，断连不再把剩余 N-1 本册白烧完。
- 落盘失败指数退避（5s→10s→20s→30s），磁盘满时不再每 5ms 重试写同一个盘。

### 新增 / Added

- **相册按孕周分册导出**：一个孕周一本 PDF，每 4 孕周一个文件夹，`?check=1` 只 stat
  不生成；逐本 `createWriteStream` + `store: true` 流式读，内存不随总量线性涨。
- **检查单按孕周分册导出**：与相册共用 `_weekKeyOf` / `_weekGroupName` 口径，每册
  `_ckPlanBook` 重算目录页码；单册 120MB 上限，超了拆 `第 08 周 (2).pdf`。
- 升级前数据库快照：`upgrade_init` 把库复制到 `data/backups/pre-upgrade-v<旧版>-*.db`，
  只复制不动原库，保留最近 5 个。

### 修复 / Fixes

- **备份可信三件套**：写后自检（坏文件删掉并报错）、恢复前预检（坏备份不覆盖当前库）、
  启动回退逐个探活（最新备份坏了自动跳过）。
- **导入/恢复整体事务**：`writeTable` 返回 `{count, failed}`，有失败即回滚，提示
  「原有数据未被修改」。
- 存储迁移标记只在复制 0 失败且路径改写成功时落盘，半迁移不再永久跳过。
- 上传临时目录从 `data/uploads` 改到 `data/.upload-tmp`（700），启动清理残留；
  落盘前预检剩余空间，`health.db.disk_low` 为真时前端提示存储不足。
- 相册/检查单导出内存峰值从 3.2× 降到 2.1×，超限提前返回 `code 1001` 提示分批。

### 工程 / Engineering

- 回归体系扩至 99 套；新增 `probe_storage_info_diag`、`probe_long_task_timeouts`、
  `probe_export_abort`、`probe_websocket_hardening`、`probe_data_safety`、
  `probe_schema_version`、`e2e_*_weekly_zip` 等护栏，每条断言都带反例注入。
- `build.ps1` Step 5.5 默认跳过 `fix_fpk_modes`：签名后再改包会与
  `META-INF/checksums.json` 不一致，开发者中心直接拒收。
- 发版准入清单写入 `docs/review-protocol.md` §八，上传前必跑
  `verify_fpk_integrity.js`。

## [0.0.36] - 2026-11-27

> 产检资料导出专项：检查单合集、孕期纪念册、原始文件包，以及单份检查单的存储与查看链路。

### 新增 / Added

- **产检检查单 PDF 合集**
  把全部产检报告汇总成一本：先规划页序再生成与拼接，目录带 `P.n` 页码，封面含孕期信息，
  用户上传的 PDF 原件按原页并入（不再产生废弃占位页）；老数据 `file_size=0` 用磁盘 stat 兜底，
  总体积防护前移到只读 stat 阶段。
- **孕期纪念册**
  检查单报告与老版 `checkup_photo` 统一收录成按孕周分章的纪念册：非空章节出扉页、
  结语页汇总收录统计，封面带孕期信息。旧数据缺列 / `file_size=0` / HEIC 兄弟 `.jpg` /
  `thumbnail_path` / 两种落盘目录一律读时补齐，不写库、不改动原文件。
- **原始文件包**
  嵌不进 PDF 的老格式、损坏或越界文件用流式只读打包取回，附来源清单；
  与纪念册分设体积上限（300MB / 1GB），避免「超限 → 建议下载原始文件 → 原始文件也超限」的死胡同。

### 修复 / Fixes

- **单份检查单的存储与查看链路**
  缩略图判据写死 `file_type === 'image'`（库里存的是扩展名）导致图片报告恒不显示缩略图；
  PDF 只能在应用外下载，现改为应用内预览。新增 `services/report-meta.js` 作元数据唯一真源：
  四信号定种类、MIME 白名单、`%PDF-` 头校验、RFC 5987 中文名、写库失败回滚。
- **导出链路的旧数据兜底与直链防护**
  候选链不再因登记原路径失效就早退，原始文件包与纪念册共用同一份实际可读文件，
  清单如实标注打包的是原件还是转码副本；原始文件全部读不到时前端提前拦住，
  不会把 `code=1001` 的 JSON 存成 `.zip`。

### 工程 / Engineering

- 新增两套回归护栏（第 87 套存储与查看、第 88 套纪念册与原始文件包），
  后者用导出前后**逐表逐行 + 磁盘逐文件 sha256 全量比对**证明旧数据零改动；
  回归体系扩至 88 套。
- 修正 0.0.35 小节两处已被后续修复证伪的说明：推送记录两列均为本地时间、
  按本地解析；当时回归实际增至 85 套。

---

## [0.0.35] - 2026-11-10

> 时间显示修复（issue #3）+ 仓库自动化落地。

### 修复 / Fixes

- **时间显示差 8 小时 —— 日记 / 相册 / 推送记录 / 服务端日志（issue #3）**
  后端 SQLite 用 `datetime('now')` 落库，存的是**无时区标记的 UTC** 字符串（`2026-11-10 01:11:00`）；
  前端直接 `dayjs(s)` 按浏览器本地时间解析，东八区整体早 8 小时：
  9:11 写的日记显示成 1:11、相册月份分组在凌晨跨月、推送记录「待推送」条目时间对不上、
  `info.log` 时间戳与系统时间差 8 小时。
  现新增唯一入口 `utils/format.ts` 的 `parseServerTime()`：无时区标记的日期时间按 UTC 解析，
  纯日期串（`entry_date` / `record_date`）不参与换算；日记、相册（分组 / 详情 / 编辑回填 / 排序）
  与 `logger.js` 走该口径。⚠️ 推送记录是例外：`pushed_at` 与 `created_at` 都由
  `recordPushLog()` 用 `localStamp()` 写本地时间，两列一律按本地解析，不能套 UTC 换算。
  **存储不变，历史数据零迁移。**
  同时修掉相册「改日期」把 UTC 时间戳写进 `created_at`（与上传路径的纯日期格式混列）的写入侧问题。
  显示层改动源自社区 PR #5（@tc2664）；该分支此前一直未合入，本次一并合入并补齐它未覆盖的
  相册排序与改日期写入侧。

- **宫缩计时恢复的「今天」改用本地日期**
  `useContractionTimer` 在恢复「中途退出」的会话时，用 `new Date().toISOString().slice(0, 10)` 取今天 ——
  那是 UTC，东八区 00:00–08:00 会算成前一天，拼出的时间落在昨天，恢复后的走字起点就偏了。
  现与全项目统一为 `dayjs().format('YYYY-MM-DD')`。

### 工程 / Engineering

- **仓库自动化**：PR 自动审查（硬检查 + 模型审查 + 同类残留扫描）、自动合并（需 `automerge` 标签 +
  检查全绿 + 不含高危路径）、issue 自动分类与回复（事实源 `docs/known-issues.md`，
  「已在 x.y.z 修复」的说法可被 `git tag --contains` 验证）。
- **三层规则体系**：`AGENTS.md` 路由 / `LESSONS.md` 错题本（Seen ≥ 3 强制硬化）/
  `docs/code-standards.md` 硬化规范（每条挂可执行护栏）。
- **本地闸门** `tools/verify/gate.js`：按改动选套件；`run_all_suites.js` 新增 `--ci` 严格退出码
  （此前有红灯时退出码仍为 0，接 CI 会假绿）。
- **回归与 CI**：回归增至 85 套（新增 `probe_timezone_display` 41 项 —— 上面那条时区 bug
  返工三次都没被拦住，原因是**全程没有护栏**）；CI 分静态 / 前端 / 发版三层，main 与 tag 上禁止并发取消。

## [0.0.34] - 2026-10-16

> 统计数据完整性与写入可靠性专项：统计页补齐 13 类汇总卡并开放导航入口；修复日常写入"最多等 30 秒才落盘"的数据丢失窗口；修复快速待办两个"提示成功但数据不对"的问题。

### 新增 / Added
- **统计页 13 类汇总卡 + 导航入口**
  统计页补齐水肿 / 症状 / 分泌物 / 皮肤状况 / 排尿 / 便便 / 饮食备注等 13 类汇总卡片，
  并从导航栏可直接进入独立统计页 —— 此前这些数据记录页能录、统计里看不见。
- **部署文档与回滚指引入库**
  `DEPLOY_NOTES.md` 改写为现行打包流程（build.ps1 七步与发布闸门、版本号 8 处同步清单、
  统一网关架构）并入版本库；新增 `docs/ROLLBACK.md`（回退前备份、装回旧版 fpk、
  数据兼容性说明、作者侧 tag 重指）。

### 修复 / Fixes
- **🔴 日常写入不再"最多等 30 秒才落盘"（数据丢失窗口）**
  此前体重、血压、胎动、宫缩、用药等日常记录在接口返回成功后，最多要等 30 秒的定时落盘
  才写入磁盘 —— 这期间若进程被强制结束、应用崩溃或断电，**这段时间的记录会丢失，
  而界面显示的是"保存成功"**。现在写入成功后即时落盘（合并到当前这批写结束之后，
  一批写只落一次盘），同时修掉"异步落盘期间的新写入被旧快照盖回"的竞态；
  并以"写入后立即硬杀进程"的回归套件守住院子（端到端 + 单元层两套，含反例自检）。
- **快速待办两个"接口成功但数据不对"的问题**
  待办的完成状态与数据落值修正 —— 界面提示成功、库里对不上的两类问题。

### 优化 / Improved
- **深色模式下面色与状态文字的色彩对比**
  记录列表的「正常 / 提醒 / 警告」三态文字与进度方块改走主题语义色令牌，
  与已适配的徽章胶囊同口径；此前直接使用亮填充色书写文字，对比度不达标且深色下无翻转版。
- **心情文案收敛到唯一真源**
  日记页本地映射删除，心情分值 / emoji / 文案统一由 `utils/format.ts` 一处维护。
- **记录类别元数据收敛到唯一真源**
  各类别的图标 / 名称 / 颜色集中到 `record-types.ts`，记录页、统计页、快捷菜单三处同源，
  杜绝"加了类型但某处没有入口"或两页配色漂移。
- 清理三套从未启用的死路由与前端死代码；`docs/DEVLOG.md` 补齐 0.0.28–0.0.33 六个版本的开发记录。

---

## [0.0.33] - 2026-09-30

> 用药提醒与安全加固专项：新增「医嘱计划 + 打卡 + 到点推送」与深色模式；堵掉备份恢复 / 文件路径 / 推送三处安全面，管理操作仅限管理员。

### 新增 / Added
- **用药与补充：医嘱计划 + 打卡 + 到点提醒**
  一天可以记多条，每条带具体时间；支持每天 / 隔天 / 每周指定几天，也能按孕周或日期设定起止。
  到点自动推送到企业微信或飞书；可打卡、可撤销打卡，**打卡后当天不再重复提醒**。
- **一日三餐推荐按餐别归类**
  菜谱新增「餐别」归属，早餐只从早餐的菜里挑 ⇒ 不会再出现「早餐推荐里跳出晚餐菜」。
  缺字段的历史菜谱走兜底推导，**旧数据无需迁移**。
- **运动时长统计**
  统计页新增「运动时长」卡片 —— 此前 12 张卡里**没有运动这一项**，记录页能录、统计里看不见。
- **运动强度感受可记录**
  快捷弹窗与大弹窗都能记录「轻松 / 中等 / 较累」。此前该字段收集了值却从不提交，
  用户填了等于白填。
- **深色模式**
  设置里可切换「浅色 / 深色 / 跟随系统」，选择会被记住；跟随系统时随手机深色偏好自动切换。
  图表、弹窗、导航与所有页面同步适配深色（图表是画布渲染、不吃 CSS 变量，单独做了配色跟随）。
- **管理操作仅限管理员**
  数据备份恢复、整库导出、运行日志查看/清空、推送配置修改等整体性/破坏性操作仅管理员账号可用；
  普通家庭成员的日常记录、查看与单份导出不受影响。误触时界面会明确提示需要管理员权限。
- **胎动与宫缩的临床参考判读**
  首页卡片、胎动计数器、宫缩计时器与明细弹窗都会给出参考结论 —— 依据
  《妊娠晚期孕妇自我胎动监测指南》与《妇产科学》（第 9 版）：
  胎动孕 28 周起每天早/中/晚各数 1 小时，正常**每小时 ≥3 次**（12 小时累计 ≥30 次）；
  宫缩为**持续 ≥30 秒且间隔 ≤5~6 分钟**（未满 37 周会额外提示警惕早产）。
  胎动计数器还会**边数边折算**「约合每小时几次」。仅作参考提示，**不是诊断**；
  数据不足以折算时一律不给结论（只填次数没填用时的日子不会被误判）。

### 修复 / Fixes
- **首页血压/血糖「偏高」提醒漏报压线值**
  阈值从「大于」改为「大于等于」（临床口径本就是 ≥140/90、空腹 ≥5.1、餐后 ≥6.7），
  与记录列表的判定一致 —— 此前血压正好 140/90 时会出现「记录列表标红、首页不提醒」的两处打架。
- **首页「计时中」只认今天**
  昨天遗留的计时会话不再让首页一直显示「计时中」；设置页按当前模式正确回填预产期/末次月经。
- **安全：文件路径越界（报告 / 照片的下载与删除、导入与恢复）**
  新增统一的路径锚定校验：越界路径的下载请求直接拒绝，删除侧跳过越界文件，
  导入与恢复侧**整行丢弃**越界路径记录（而不是写空值 —— 会撞非空约束）。
  跨机恢复时 `_file_map` 登记的旧路径仍放行，不受误伤。
- **安全：恢复备份不再可被表名注入**
  恢复时按表名白名单校验，未知表跳过并告警，避免构造出的表名破坏数据。
- **安全：推送地址拒绝指向内网**
  推送 URL 指向本机 / 内网 / 链路本地地址时直接拒绝（Bark 等自建渠道此前可被当作内网探针）。
- **安全：推送失败不再回显对端返回内容**
  错误信息只保留自己的判断，不再把对方响应体拼进报错（该行为在全部渠道共享，一并受益）。
- **用药计划改「隔天」会丢掉锚点 ⇒ 变成每天提醒**
  编辑隔天方案时不再因为前端传空起始日而丢掉锚点；无锚点时才钉今天。
- **「每周指定」清空后变成每天提醒**
  空数组此前被当成"不过滤"，等于天天提醒。现在前后端都拒绝空选择。
- **页面加载失败不再伪装成「没有数据」**
  用药卡片与计划页此前把请求失败 catch 成空态，用户会以为"记录了但没存上"；
  现在明确显示加载失败，与「还没有方案」区分开。
- **前端类型错误清零（15 → 0）**
  根因是 `api/client.ts` 对外未声明「解包后」的调用签名，与 axios 自带类型冲突，
  导致每个调用点都报一次。已改为显式声明并加入回归门禁，防止再攒回来。
- **宫缩「手动补记」的持续时长保存不了**
  手动补记时时间以 UTC 格式发出，而记录表全按**本地时间**读取 ⇒ 时长算成无效值后落库为空，
  还会把**整个会话**的平均时长一起清空 —— 用户手动补一次，当天记录的宫缩持续时长整块丢失。
  已统一时间口径（写入与读取两侧都归一，兼容历史数据），并新增 47 项护栏。
- **「记一笔」会把当天已记的次数覆盖甚至清零（会丢数据）**
  首页/记录页的胎动与宫缩快捷记录直接**用本次填的数字覆盖当天汇总**：上午用计数器数了
  20 次、下午随手「记一笔」填 5 次，上午那 20 次就没了；宫缩更严重 —— 只填了间隔与疼痛、
  没填持续时间时会把当天已记的次数**写成 0**。
  现在默认**追加**（胎动次数与用时累加；宫缩次数 +1，持续与间隔按本次值更新，因为那是单次平均值），
  弹窗里会先显示「这一天已记 20 次」并给出一行「保存后：20 + 5 = 25 次」的结果预览，
  也可以切换成「改为本次值」用于修正。未填写的字段一律不提交，不再用 0 去清空。
- **计数/计时中途退出，那次记录就接不上了**
  两个页面退出时都不结束服务端会话，而重新进入**一律新建** ⇒ 未结束的会话越攒越多、
  首页一直显示「计时中」，之前记的那些在页面上再也接不上。
  现在进入页面会**接着上一次**：次数、每次明细、正在计时的走字状态都还原
  （只接当天的，昨天遗留的不会被算进今天）。
- **记录页的胎动/宫缩条目点进去是个死路**
  有会话时只能看明细，既补记不了也改不了 —— 而其余二十几个类型点条目都是编辑。
  明细弹窗现在带「再记一笔」与「去计数器/计时器」入口。
- **电脑上点一下像在编辑文档**
  全站只有原生按钮有手型光标，用 div/span 做的几十个可点元素都没有、且界面文字可以随意选中 ⇒
  鼠标停在卡片文字上是输入光标、点两下还会选中一片文字。已按 App 的口径统一
  （界面文字不可选、可点处手型；输入框与「排查」诊断块等需要复制的地方保留可选）。
- **深色模式的两处遗留**
  修掉两处深色下的白条（一个从未定义的令牌导致永远取亮色兜底），并把散落的硬编码亮色
  收进设计令牌；同时新增常驻检查，防止日后又写回硬编码颜色。

### 工程 / Internal
- **打包脚本新增四道发布闸门**：`manifest` 版本与 `build.ps1` 真比对（含 sub_version 必须 3 段式）、
  `config.js` 与 `CHANGELOG.md` 真校验（落实此前只在注释里声称的检查）、
  前端源码与产物 mtime 新鲜度检查（防「新号旧货」）、脏树拒绝打包、同名 fpk 拒绝覆盖。
- **multer 1.x（已 EOL）升级到 2.4**，上传相关回归全绿。
- 回归与核查体系：**78 套 / 1683 项**；新增「前端类型体检」（`vue-tsc` 收进回归，
  工具链缺失判失败，不报假绿）、「路径锚定与白名单」37 项、「线上老库升级闸门」25 项、
  「深色模式接线」「首页告警阈值含边界」等门禁。
- 安装向导补充「**谁能看到这些记录**」说明：明确访问需先登录 NAS、登录后所有账号看到同一份记录、
  以及不要把应用或 NAS 直接暴露到公网。

---

## [0.0.32] - 2026-09-29

> 记录体验与数据准确性专项：把「有数据、没入口」和「静默改写用户数据」两类问题逐条补齐。

### 新增 / Added
- **「用药」记录入口（此前完全没有入口）**
  `medication` 这一类型**数据表、保存逻辑、导出标签一直是齐的**，但快捷菜单、记录列表、
  录入弹窗三处都没有它 —— 用户根本没法记录。补上后四处入口齐全。
- **水肿 / 分泌物 / 皮肤状况 / 排尿情况 的专属录入弹窗**
  这四类此前点下去会掉进 26 个类型挤一屏的通用选择器，与其余各类交互完全不同。
- **宝宝与妈妈的逐周变化（孕 4~40 周）**
  首页新增入口卡，可进入逐周详情页；大小类比已与权威资料逐周核对修正（23 处）。

### 修复 / Fixes
- **当天备注被静默覆盖（会丢数据）**
  `note` 是**按天共享的一列**，不是每类型一列。此前先给体重写备注、再给睡眠写备注，
  前一条就被悄悄抹掉，而记录列表与预览卡都不显示备注 ⇒ 用户完全看不出来。
  现在打开弹窗会先带出当天已写的内容，不再盲写覆盖。
- **睡眠质量中英混排**
  快捷弹窗写中文、「添加记录」弹窗写英文，编辑一次就被换一种写法，导致列表 / 统计 / 导出里混排。
  现已统一为存储英文、展示走共享函数，**历史中文值自动兼容，无需迁移数据**。
- **非法日期被记到别的日子**
  日期不合法时此前会被静默改写（如 13 月被算成次年 2 月）。根因是 `dayjs(x,'YYYY-MM-DD',true)`
  的严格模式在本项目**不生效**（未加载 `customParseFormat` 插件），越界日期被"溢出进位"照样放行。
  已改为共享的 `isValidDateStr()`（正则 + 回环比对），越界 / 畸形日期一律提示重新选择。
- **编辑睡眠时吞掉用户备注**：大弹窗把 `note` 当时间范围无条件覆盖，现只在原本没有备注或备注本身就是时间范围时才写。
- **编辑「爱爱」时备注框出现一串原始数据**：此前把结构化 JSON 原文回填进备注框，保存后又写回库里。
- **录入日期格式漂移**：饮食备注此前存纯文本，被大弹窗打开一次就改写成 JSON，现已统一。

### 改进 / Improved
- 运动指南页配色改用全局设计令牌，与其它页面统一（含深色模式取值）。
- 宫缩疼痛取值域与快捷弹窗统一，历史取值「中度」做了读时归一（不迁移存量数据）。

### 工程 / Internal
- 回归体系补强：新增「记录页全功能」端到端套件与「快捷小弹窗风格一致」真实渲染核验；
  日期校验新增**运行时反例断言**（抠出真函数跑 7 个反例），不再只看源码文本。
- 清理构建产物孤儿 26 个（2.7 MB）。

---

## [0.0.31] - 2026-09-28

> 性能与启动体验专项（用户反馈：首次打开很慢、大概率白屏、偶尔有弹窗一闪而过）。

### 修复 / Fixes
- **首次打开白屏与「弹窗一闪而过」（用户反馈）**
  根因是 `index.cgi` 的一段兜底：后端冷启动期间 socket 还没生成，脚本就回退去连
  `127.0.0.1:3867`——而该端口**从来没有任何进程监听**（后端只监听 unix socket），
  于是必然连接被拒，curl 的英文报错被当成网页内容返回，页面既白屏、网关又把报错弹成提示。
  现在改为**等待 socket 出现（最多 15 秒）**后再转发；真等不到则返回一张中文提示页，
  不再把 curl 的英文原文甩给用户。
- **首屏加载慢**
  前端主包 1.40 MB 此前是**原样传输**的（未启用任何压缩）。现启用 gzip：1.40 MB → 约 0.39 MB
  （省约 72%）。压缩结果按文件缓存，**每个文件只压一次**，不会让 NAS 的 CPU 每次请求都干活。
- **加载期间页面纯白**
  `index.html` 里原本只有一个空的 `<div id="app">`，JS 下载解析期间没有任何内容。
  现增加内联加载骨架（不依赖外部 CSS/JS），Vue 挂载后自动消失；加载超过 8 秒会提示「加载较慢」。
- **启动后扫照片目录拖慢首屏**
  「历史媒体补齐」的目录扫描由同步 `readdirSync` 改为异步，且延迟 3 秒启动，
  不再与用户首次打开页面抢资源。
- **备份时只要有一个文件复制失败，整次备份就崩**
  备份的复制函数里，异常日志引用了两个根本不存在的变量（`src` / `destDir`）。
  看日志的那行代码平时不执行，可一旦真有文件复制失败（权限、磁盘满），
  它就会抛出 `ReferenceError` 并中断**整次备份** —— 而报错信息和真实原因毫无关系。
  现在修正为实际存在的变量，单个文件失败仍然只跳过该文件。
- **恢复完成后数据其实没写进磁盘**
  恢复的收尾是先 `saveDb()` 再 `unlockDb()`，而 `saveDb()` 在数据库处于锁定状态时
  会直接跳过 —— 等于恢复结果只留在内存里，要等下一个 30 秒自动落盘才真正保存，
  这中间重启/停止应用就会前功尽弃（接口当时已回报「恢复完成」）。
  两处恢复（全量恢复、一键恢复）均已调整为先解锁再落盘。
- **停止应用会丢掉最多 30 秒的记录**
  进程收到停止信号时直接退出，不做最后落盘。现在退出前会先保存一次。
- **宫缩计时器的时长不走字**
  「本次已持续」用的是 computed 直接读 `Date.now()`，而它并不是响应式依赖 ——
  计算一次之后就再也不更新，页面上的时长纹丝不动（甚至一直是 `--`）。
  现改为每秒更新一次计时基准，并在计时结束、页面离开时清理。
- **统计页每次进入都把同一份数据请求两遍**
  数据加载被 `onMounted` 和带 `immediate` 的 watcher 各触发一次。现去掉 `immediate`。
- **产检排期页整套请求打两遍**
  档案还没到手时就先加载一次（排期 + 逐项报告共 16 个请求），档案到位后再加载一遍。
  现改为等档案到手后只加载一次；只有确认用户尚未建档时才单独加载排期本体。
- **相册、待产清单加载期间下方一片空白**
  两者此前只有「有数据 / 暂无数据」两种状态，加载中落到空的分支。现补上「正在加载」。
- **相册进一次就把所有图片重新下载一遍**
  后端给所有接口响应统一设了 `no-store`（那是为了防止数据不刷新），
  照片却被一并波及，每张图每次进相册都要整张重下。
  现在原图缓存 1 天，缩略图改为可校验缓存（命中则 304，一个字节都不传）；
  同时给相册图片加上懒加载，不再一进页面就并发几十个图片请求。

### 改进 / Improvements
- 前端带 hash 的资源（`assets/*`）缓存策略由 `no-cache` 改为 `max-age=31536000, immutable`。
  文件名自带内容 hash，内容一变文件名就变，永久缓存是安全的；
  改后浏览器连「304 校验」那一轮往返都省了。
- **首页心情表情与其它页面不一致（已修正）**
  同一套「心情分 → 表情」的映射此前在 6 个文件里各写了一份，其中首页那份的字符
  与其它页面不同，导致同一天的心情在首页和日记页显示的表情不一样。
  现全部收敛到唯一出处。
- **代码整理**：重复的心情选项、文件类型映射表等合并为单一出处，
  避免以后改一处漏一处；清理已废弃且无人引用的模块。

### 修复 / Fixes（二轮：逐条核查外部问题清单后修复）

> 本版仍为 **0.0.31**：上面那一轮改动之外，又按一份外部问题清单逐条实测核查，
> 确认属实的部分在此一并修掉（核查过程与逐条结论见仓库内核查报告）。

- **宫缩不再误报「已满足 5-1-1，立即前往医院待产」（重要）**
  5-1-1 的第三个「1」——**持续满 1 小时**——原先完全没有校验：只要 12 次宫缩落在
  「距当前 60 分钟的滚动窗口」内就直接判定满足。实测 12 次宫缩哪怕只跨 **16.5 分钟**
  也会给出「建议立即前往医院待产」。现在同时要求窗口内首末宫缩的真实跨度 ≥ 55 分钟，
  没满 1 小时时给出中性提示（「密度已达标，请继续记录」）而不是催人去医院。
  另外，「最近一小时」原先以**真实墙钟**为基准，导致**回头查看历史会话时永远算不出结果**
  （恒显示「暂无足够数据」）；现改为以该次会话自身的时间线为基准，
  超过 3 小时的历史会话还会明确提示「这是 X 小时前的记录」。
- **数据库外键约束与级联删除其实从未生效**
  `db.export()`（每次落盘都会调用）会重建数据库连接，而连接级的
  `PRAGMA foreign_keys` 会被重置回默认关闭 —— 应用自己在启动时设的那一次随即失效，
  于是「声明了外键和 `ON DELETE CASCADE`，但一条都不管事」：
  父记录删掉后子数据仍留在库里、孤儿记录可以随便写入。现已修正为每次导出后立即重设。
  连带修掉一个被它掩盖的建表错误（详见下方「产检报告上传」一条）。
- **产检报告 / 照片上传会因为一个错误的外键而全部失败（同上一条暴露出来的）**
  `checkup_photo` / `checkup_report` / `lab_result` 三张表的 `checkup_id` 存的是
  **排期条目 id**（形如 `cs_003`）或**自定义产检的 UUID**，并不是产检记录表的主键，
  但建表语句里却把它们声明成了指向产检记录表的外键。外键强制一恢复，
  这三个接口就会直接报 `FOREIGN KEY constraint failed`。
  现已改正建表语句；**老数据库会自动重建这三张表**（在事务内整表搬运，列与数据一字不动，
  行数对不上会整体回滚），任何一步失败都会自动退回「不强制外键」以保证上传功能可用。
- **数据库损坏时不再「看起来一切正常」**
  库里存的是「内存数据库 + 每 30 秒整库落盘」。此前若库文件损坏，
  应用照常启动、接口照样有响应，但每个请求都失败，而且**下一次落盘还会把损坏内容写回去**，
  仅存的可恢复副本也被覆盖。（实测：库文件从中间某页开始损坏时，原有内容会被整库覆盖。）
  现在启动时会做真正的完整性检查（`PRAGMA quick_check`，不是只看能不能列出表），
  检出损坏就**把坏文件改名保留**（`.corrupt-<时间戳>`，不删），并自动回退到最近一份可用备份；
  没有可用备份时以空库启动并在健康检查里标记为 `degraded`。
  落盘失败也会写进错误日志并通过健康检查暴露，不再静默。
- **崩溃/异常退出会丢掉最后最多 30 秒的记录**
  进程因未捕获异常或未处理的 Promise 拒绝而退出时不做落盘。
  现在两种情况都会先补一次落盘（停止应用、收到中断信号的情况此前已覆盖）。
- **备份/恢复期间写操作可能落空**
  一次落盘导出会**整段回滚未提交的事务**，而接口当时仍会回报成功。
  现在事务期间一律不导出，并且新增了统一的事务封装，避免以后某处漏掉。
- **错误提示不再把内部细节吐给用户**
  大量接口直接把底层报错原文回给浏览器（SQL 报错、文件绝对路径、系统错误码），
  排查时看着方便，但会暴露服务器目录结构。现在统一在响应出口做一次脱敏，
  换成一句通用提示，原始信息带请求编号写进错误日志（开发模式下保留原文）。
- **历史数据多时列表变慢**：为主要查询补上 15 个索引。
- **照片文件接口的目录校验漏了分隔符**
  校验用的是「路径以允许目录开头」，于是同级的兄弟目录（如 `photos_backup`）
  也会被判定为「在允许目录内」而放行。现已按目录分隔符严格比较。
- **食物安全查询接口读错了目录和文件名**
  这些是随包发布的只读资料，却从「用户可写数据目录」读取，而且食材库的文件名也不对，
  导致该接口恒返回「数据不存在」。
- **日志接口的访问校验形同虚设**
  原先「取不到客户端 IP 就放行」，而线上所有请求都经统一网关走 Unix Socket、**根本没有 IP**，
  等于完全不校验。现改为按已认证身份判定；**清空日志**额外要求管理员身份。
- **升级/迁移的两处隐患**
  一是迁移的排除清单漏了一个只读数据文件，升级时会把它当用户数据搬到持久目录
  （与升级抢救脚本的口径已经不一致）；二是数据库路径改写失败时仍然写下「迁移完成」标记，
  导致那些指向旧目录的记录再也不会被修正。均已修正。
- **依赖漏洞清零**：移除一个不再需要的第三方库（改用 Node 内置实现），
  并将其余 4 个有安全公告的依赖升级到修复版本（均为补丁级升级）。
- **CGI 入口脚本没有转发请求体**
  只转发了 `Content-Type` / `Content-Length` 两个头而没有转发 body 本身。
  当前线上走的是统一网关直连、该脚本不在关键路径，但走 CGI 入口的场景会写入失败，
  现已补上（仅在确有请求体时转发）。

---

## [0.0.30] - 2026-09-26

> 0.0.29 的修订版。相对上一轮测试构建，本版新增以下修复（其余内容与下方 [0.0.29] 段一致）：

### 修复 / Fixes
- **首页「最近产检」显示不对（用户反馈）**
  旧版本标记的记录名字/周数错位一项、已取消完成的记录仍显示、已完成项目仍出现在「产检建议」——
  均为**读取侧修正，不改动任何已存数据**（详述见 [0.0.29] 段对应条目）。
- **日记里「插入图片」此前从未上传成功**
  上传接口字段名前后端不一致；现已对齐，上传失败也会给出人话提示。
- **相册上传视频/大文件点「上传」像没反应**
  新增进度条与全路径明确提示；超过 100MB 当场拦截说明原因；上传失败透传真实原因。

---

## [0.0.29] - 2026-09-26

### 修复 / Fixes
- **HEIC 照片在相册 / 产检报告里显示不出来（重要，影响所有 iPhone 用户）**
  iPhone 默认用 HEIC 格式拍照（部分安卓开启「高效图片格式」后也是）。此前后端只按扩展名放行上传，
  文件能存也能取（接口返回 200），但 **Chrome / Edge / Firefox 都不能解码 HEIC** ——
  浏览器渲染失败后触发 `<img>` 的 error，相册里只显示一张占位图、点开空白，
  而**服务端日志里没有任何报错**，所以一直没被发现。
  现改为：**上传时把 HEIC 转成同目录同名的 .jpg**（纯 JS/WASM，x86 与 ARM 通用）作为显示用文件，
  数据库指向 .jpg，**HEIC 原图保留不删**（删除记录时一并清理）；
  相册、产检照片、产检报告（含从 NAS 导入）三条链路都已覆盖；
  同时启动时**自动回填历史 HEIC 照片**，老照片也能正常显示。
  转码失败不阻断上传：保留原图入库，行为与修复前一致。
- **相册里"打不开的文件"不再默默坏掉**
  - 视频缩略图改用 `<video>` 让浏览器自己渲染首帧（后端本来就不做视频抽帧，
    此前每个视频格子里都是一个碎图标）。
  - 视频 / 图片预览失败时给出**明确说明 + 「下载原文件」入口**。典型场景是 iPhone 录制的
    HEVC / H.265 视频：手机浏览器一般能播，电脑端的 Chrome / Edge 播不了 ——
    现在会直接告诉用户原因和替代办法，而不是给一个黑框。
- **相册网格改用缩略图（手机流量与打开速度）**
  此前相册**没有任何缩略图**，网格里每张都加载全尺寸原图（12MP 约 3~4MB），一屏就是几十 MB。
  现在上传时顺带生成 640px 的 JPEG 缩略图（纯 JS，含 EXIF 方向校正 —— 手机竖拍不会躺倒），
  老照片也会在启动后自动补齐（每次上限 80 张，分几次补完，过程不阻塞使用）。
- **格式支持收口**
  - TIFF 改为**明确拒收**并提示转成 JPEG/PNG —— 浏览器显示不了、PDF 也嵌不进，收下只会变成一个打不开的文件。
  - 相册导出 PDF 时，若原图格式 pdfkit 嵌不进去（WebP / GIF / BMP / AVIF），
    自动**回退用缩略图**，不再留一个「图片无法加载」的空框。
  - `/file`、`/thumbnail` 响应补 `X-Content-Type-Options: nosniff`；SVG 以 `image/svg+xml`
    内联返回时额外加 CSP `sandbox`，堵住「上传的 SVG 在应用同源下执行脚本」这一面。
  - 相册**明确标注支持的格式**：上传对话框里写清「照片 JPG/PNG/WebP/GIF/BMP/HEIC·HEIF
    （HEIC 会自动转成 JPG 保存、原图保留）、视频 MP4/MOV/WebM/M4V」，并提前说明
    iPhone 的 HEVC 视频在电脑浏览器放不出来、TIFF 不支持；相册空状态也补了一行。
- **日记插图补齐两处缺口**
  - **支持 HEIC**：此前只放行 JPEG/PNG/WebP，而 iPhone 默认拍的就是 HEIC ⇒ iPhone 用户在日记里
    **根本插不了图**。现在同样自动转成 JPEG（原图保留）。
  - **纳入备份 / 恢复**：日记插图此前完全没被备份 —— 一旦重装后恢复，日记正文里的图会全部失效
    （正文存的是文件名 URL）。现在备份会带上它们，恢复时按**同名**放回。
  - 顺带：插图类型不符 / 超过 5MB 时给可读的中文提示（此前是「服务器内部错误」）。
- **手机端底部导航栏显示异常（vivo 等机型发虚 / 看似透明）**
  原因有两层：① 导航栏背景为半透明并依赖毛玻璃 `backdrop-filter`，在部分厂商集成的系统 WebView 上不生效；
  ② 本项目此前未声明 `color-scheme`，系统深色模式下 WebView 会对页面做「强制反色」，进一步导致 `position: fixed` 的半透明导航栏渲染异常。
  修复：导航栏改为**固定不透明配色**（不再依赖毛玻璃）；显式声明 `color-scheme: light`（应用内深色主题另有 `dark` 声明）；
  其余依赖毛玻璃的半透明元素统一加 `@supports` 兜底 —— 支持毛玻璃的设备视觉保持不变。

- **全面屏 / Android 15 底部空白与安全区适配**
  此前未声明 `viewport-fit=cover`，导致 `env(safe-area-inset-*)` 恒为 0，
  Android 15（targetSdk 35 强制 edge-to-edge）与全面屏机型上，屏幕底部会露出一条空白
  （系统导航栏透明区，用户描述为「导航栏透明」），导航栏也可能贴住系统手势条。
  修复：补充 `viewport-fit=cover`，同步修正导航栏高度计算（含安全区），并补齐移动端顶部安全区。

- **卸载前抢救照片数据（重要）**
  新增 `cmd/uninstall_init` 逻辑。v0.0.27 及更早版本的照片等用户数据存放在**安装目录**内，
  卸载时会被系统连同目录一起删除；而 `wizard/uninstall` 的「保留数据」选项只能保护持久目录，保护不到它们
  ⇒ 老用户「卸载后重装」会导致相册文件永久丢失（数据库记录仍在，点开图片 404）。
  现在会在卸载前把安装目录中的用户数据复制到持久目录，重装后即可正常显示。
  ⚠️ 该修复只能保护**今后**的卸载操作，此前已丢失的文件无法找回。

- **备份 / 恢复的数据不全，且没有任何提示（重要，影响所有做过备份的用户）**
  陆续修掉四处彼此独立、症状却很像（"恢复了但东西少了/没变"）的问题：
  - **恢复会静默丢字段**：恢复时按一份字段白名单写回数据，白名单里没有的列会被**永久丢掉**
    —— 三围、日记标题、提醒优先级，以及用户改过的**自定义产检日期**（整张表都没进备份范围）。
    备份文件里其实都有，但恢复时用不上。现已补齐，并加了「写真数据 → 备份 → 删掉 → 恢复 → 逐字段核对」的往返测试。
  - **一键恢复漏还原日记插图**：日记正文回来了、**配图全是裂图**（正文里存的是文件名，文件没跟着回来）。
  - **整库恢复被悄悄撤销**：本应用是「内存数据库 + 每 30 秒整库落盘」，原实现只替换文件、不更新内存，
    于是最迟 30 秒后系统又把**恢复前的旧数据**写了回去，而界面却提示"成功，重启后生效"。
    现改为恢复后立即重载内存，**无需重启**。
  - **整库备份可能偏旧**：同一原因，刚写的数据还没落盘就被打包，最多缺 30 秒，且毫无提示。
    现改为备份前先强制落盘。
- **用户填写的推送配置不进备份（企业微信 / 飞书的机器人地址与加签密钥）**
  这两项配置存在数据目录的**文件**里而不在数据库中，此前漏登记 ⇒ **备份里根本没有**；
  即便有也会被误判成应用自带资源、写到安装目录（下次升级就被覆盖）。
  表现就是：升级或换机后，推送不明原因地不发了。现已一并纳入备份与恢复。
  ⚠️ 该修复只对**今后新建的备份**有效，此前已丢失的配置需要重新填一次。
- **推送记录只保留最近一个月；记录列表也不再越滚越长**
  推送记录此前会无限增长：列表一次把全部历史拉回来渲染，页面越滚越长、越用越卡。
  现在：超过 30 天的记录自动清理（应用启动时清一次、之后每天再清一次）；
  列表最多显示最近 300 条并在框内滚动；界面注明「共 N 条 / 仅显示最近 300 条 / 只保留最近 30 天」，
  以防误以为旧记录丢了。
- **产检「标记完成」的几处不顺手**
  - 点完要等后台刷新才变状态（网速慢时像没点上）⇒ 改为**立即变色**，请求失败才回滚。
  - 新增**「取消完成」**：误按可以撤销。⚠️ 它只回退本应用自动生成并标记过的那条记录，
    **用户自己填写的产检数据一律不动**。
  - 撤销后如果该孕周还有**你自己填写的**产检记录，这一项依然会显示为已完成 ——
    现在会明确告诉你就是这个原因（不再出现"提示已取消、状态却没变"的自相矛盾）。
  - 已完成的项目现在能显示**实际完成日期**（由记录推导，不改动任何用户数据）。
- **产检排期改为单一数据源，并按最新规范校正**
  排期此前在后端代码里另有一份副本，与随包的排期表不一致；现统一以随包的排期表为准，
  产检页 / 首页 / 推送 / 导出共用同一份，并对若干检查项的**名称与建议孕周**做了校正。
  已有的产检记录全部保留：完成状态同时按「孕周区间」与「条目标记」两条口径判定，互为兜底，
  不会因为孕周调整而让用户标记过的项目"变回未完成"。
- **早上 8 点前做的备份 / 导出，文件名会写成前一天**
  文件名此前按 UTC 生成 ⇒ 东八区在早上 8 点前导出，会得到前一天的名字，
  同一天做的两个备份挤在一起、分不清先后。现改为按本机时间。
- **移动端日期输入框被截断**（部分窄屏机型看不到完整日期），改为自适应宽度。
- 设置页里较长的提示文字会把页面撑出横向滚动条，现在会自动换行。
- **直接打开「统计」页（或在该页刷新）时一直显示"暂无数据"**
  统计页此前依赖先在别的页面加载过孕期档案；直接进这一页时档案还是空的，于是数据明明都在却显示空列表。
  现在统计面板会自己先取一次档案，直链、刷新、从收藏夹打开都能正常出图。
- **首页导航在其他页面也一直高亮**（切到记录、相册等页面后，首页仍并肩高亮）
  根因是导航高亮用的是「前缀匹配」，而首页路径是 `/` —— 任何页面路径都以它开头，故永远命中。
  现改为精确匹配（子页面显式声明归属，比如从首页进入的「运动指南」）；手机端底部标签栏一并修复。
- **记录页一批图标显示为空白**
  结构性位置改用图形图标之后，一批「内容型」符号（心情、症状、分泌物、服药、运动等）因为不在
  图形字典里而被渲染成空白（记录页 25 个格子里约 20 个空）。现在这类符号按文本正常显示
  （保留原本直观的彩色样式）；只有真正的结构性位置才用图形图标。
- **相册上传对话框在手机上把页面撑宽**
  格式说明与文件选择框挤在同一行里，被压成竖排并顶出屏幕。现改为分行展示、长文自动换行；
  手机端时间线卡片同步收窄（一屏约可见两张照片）。
- **相册上传视频/大文件，点「上传」像没反应（用户实测反馈）**
  此前上传过程界面毫无变化（没有加载状态、没有进度），而视频动辄几十 MB，传起来像卡死；
  另有几种情况连一句提示都没有：未创建孕期档案时点上传请求都不发、超过 100MB 的文件
  先白传 100MB 再收到一句笼统的"失败"。
  现在：点上传**立即出现进度条与百分比**（并提示不要关页面）；未建档案、文件超限**当场说明原因**；
  上传失败显示**真实原因**（如「文件过大，最大支持 100MB」）而不是千篇一律的失败；
  成功后提示「视频/照片上传成功」并自动返回相册列表。
- **日记里「插入图片」一直传不上去（重要）**
  上传接口的字段名前后端对不上（前端发 `file`、后端却按 `image` 找），上传会静默失败、
  只弹一句模糊提示 —— 该功能**此前从未真正可用**（各版本皆如此）。现已对齐；
  上传失败也会给出可读原因（体积超限 / 程序问题 / 格式不支持），不再把英文报错原文弹给用户。
- **首页「最近产检」显示的内容不对（用户反馈）**
  三处问题一并修掉：
  ① 用旧版本（v0.0.28 及更早）标记过的产检，库里存的名字与周数可能是**错位的一项**
  （勾的是"大排畸"，存进去的却是"中期唐筛/无创DNA · 15 周"）——现在按记录里的条目编号
  回当前排期表重新解析，首页与产检页显示一致；
  ②「取消完成」过的记录此前仍被当成最近产检显示（还会挡住更早的有效记录）；
  ③「产检建议」列表此前不排除已完成的项目（做完的仍被建议去做）。
  以上均为**读取侧的修正，不改动任何已存数据**。

### 优化 / Improvements
- **数据导出（健康记录 CSV / 日记 PDF / 纪念册 PDF）现在手机端也能下载了**
  此前这三处用的是「前端取回文件再触发下载」，电脑上一直正常，但在手机 App 的内置浏览器里
  常常**点了没反应**、或者提示成功却在下载列表里找不到文件。现在改成直接把下载交给浏览器/系统，
  手机端会走系统的下载流程（文件在下载列表或「文件」应用里）；
  同时**中文文件名不再变成一串 `%E5%AD%95…`**。
  没有可导出内容时仍会先给一句提示，不会让你下载到一个错误页。
- 移动端 `isMobile` 判断在组件挂载时**立即重算一次**，避免个别 WebView 首屏误判为桌面端而渲染出侧边栏。
- **导航栏等结构性位置改用图形图标**（此前是表情符号）：深色模式下部分安卓系统会强行给表情符号改色、
  各家手机画得也不一样，同一处在两部手机上观感不同；图形图标不受系统主题与机型差异影响。
  记录里的食物、心情、症状、体征仍保留表情 —— 那里图形反而不好认。
- 食材搜索支持**口语别名**（输入「西红柿」也能搜到番茄），结果按相关度排序。

### 新增 / Added
- **「记录」里把腰围扩成三围（胸围 / 腰围 / 臀围）**
  三个输入框**可以只填其中一两项**（有的人只量腰围），一项不填才拦；没量的项不会被写成空值冲掉历史。
  统计页里胸围 / 腰围 / 臀围**合并成一张卡片、三条曲线同图对比**
  （此前是三张各自独立的小图，看不出三者的相对走势）；原先的腰围数据全部保留。
  此前的腰围数据全部保留、照常显示和编辑。
- **补上 4 个"数据库里有、界面却没入口"的记录项**
  水肿、阴道分泌物、皮肤状况、排尿情况 —— 这四列本来就在表里，却一直没法录入。
  每项带一句就医提示（如全身瘙痒需排查胆汁淤积、尿痛警惕尿路感染）。
- **饮食内容大扩充**
  - **「能不能吃」食物安全库 393 → 1112 条**（分类 11 → 13 个）：
    新增 **「菌菇类」**（香菇、木耳、金针菇、银耳等 46 种 —— 此前整类都没收录，
    而木耳、香菇恰恰是孕期最常被问的食材之一）与 **「药食同源」**
    （当归、人参、阿胶、益母草、黄芪等 44 种常见药材，孕期能不能吃一目了然）；
    水果（33→123）、肉禽（25→101）、水产（40→117）、蛋奶、谷物、调味、饮品、加工食品等
    也都补齐了日常品种。界面「搜索 1000+ 种食物」的说法现在名副其实。
  - 沿用**按孕期阶段分级**的口径：同一种食物在 **备孕 / 孕早期 / 孕中期 / 孕晚期 / 哺乳期**
    分别给出结论。对生食、酒精、孕期忌用药材等**风险贯穿全程**的条目（如生腌贝类、酒酿、
    益母草、大黄），明确标记为「整个孕期不建议」，而不是只在孕早期提示。
  - **「孕期食谱 / 婴儿喂养」71 → 141 道**：孕早期 7→15、孕中期 12→20、孕晚期 12→20、
    **月子餐 5→20**（原本最薄的一块）、婴儿辅食 19→34、催奶食谱 16→32；
    新增菜谱都写清了「为什么适合这一段」与注意事项（如月子酒的替代、四季豆必须炒熟）。
  - **「今日吃什么」随机池 58 → 73 道**，并修掉一个隐患：旧逻辑是「菜谱少于 30 条才补内置菜谱」，
    一旦数据文件补到 30 条以上，那些经典家常菜会**静默消失**、池子反而比原来更小；
    现改为按菜名去重补齐 —— 文件里有更详细的版本就用文件里的，没有才补内置版。
  - 数据仍标注「仅供参考，具体饮食请遵医嘱」，每条都能看到分阶段结论与原因。
- **统计页大改：补上缺失的曲线 + 每张图给出汇总数字**
  - **补上两项"有录入入口、却从来画不出图"的指标**：**胎心率**与**宫缩持续时间**
    （宫缩卡片里同时列出间隔与疼痛程度；间隔是分钟、持续时间是秒，单位不同所以不共用一条 Y 轴）。
  - **每张图标题下方新增一行汇总数字**：最新值、平均值、最小~最大范围、相对首次的变化量；
    血压、血糖这类多曲线的，每条线各给「最新 / 平均」并标出是哪条（收缩压、舒张压、餐后 1h…），
    避免几个数字摆在一起分不清谁是谁。体重额外给一项**孕期增重**（从孕期第一条体重算起，与所选时段无关）。
  - **记录页的「统计」标签与独立的「统计」页改为同一份实现**：此前两处各自写死一份一模一样的代码，
    改一边必漏另一边（本次新增的胎心率、宫缩就是两边都得改）。现在卡片清单、时段切换、汇总数字只有一处，
    以后新增指标不会再出现"记录页有、统计页没有"。
  - 时段在「近7天 / 近30天 / 近90天 / 孕期全部」之间切换**不再重新请求接口**：一次取回全部记录，
    切换在本地完成，切起来更跟手。
- **统计曲线：记录多了以后"看不见 / 看不懂"的几个问题（重要）**
  记录天天填满整个孕期时（实测 241 天），原来的统计图有以下问题，本次一并修掉：
  - **有些图整张是空白的，但下面明明写着"数据列表 (6条)"**
    原因是图表默认只显示**末尾约 20 个点**。像血糖（每 45 天抽一次）、HCG、尿酸（只在产检时测）
    这类稀疏指标，6 个点全被挪到视野之外 ⇒ 图看起来一片空白，**像是数据丢了**（其实一条没少）。
    现改为：**时段档位直接决定取哪一段数据**，默认把所有点都画出来；想细看再用下面的缩放条。
  - **体温、三围、体重被压成一条直线**
    图表的纵轴原来一律从 0 起：体温 36.1~36.7 被画在 0~40 的轴上、三围 87~104 画在 0~120 的轴上，
    趋势完全看不出来。现改为**纵轴自动贴合数据上下界**。
  - **新增可见的缩放条**：记录多时图下方出现一条可拖动的缩放条，手机上也能用
    （此前只有隐藏的双指缩放/滚轮手势，没人知道能缩放，也不知道当前看的是哪一段）。
  - **卡片右上角标出「起止日期 · 多少条」**，一眼看出这张图覆盖了哪一段、共几条记录。
  - **横轴时间标签不再只剩一个**：此前标签间隔按"总点数"计算，一旦只看其中一段就几乎只剩一个标签，
    现在交给图表按当前可见范围自动排布。
  - 顺带修掉：鼠标停在图上滚动时会变成缩放、页面滚不动；时段切换后不再重复请求接口。

---

## [0.0.28] - 2026-09-23

### 严重修复 / Critical Fixes
- **「记录」保存失败** — 日常记录 INSERT 语句的占位符数量与列名数量不一致（50 vs 51），
  SQLite 报 `50 values for 51 columns`，导致**体重 / 血压 / 血糖 / 腰围等所有日常记录都写不进去**，
  而接口仍返回 HTTP 200。现改为「列名数组自动生成占位符 + 数量自检」，此类问题不会再复发。
- **内置知识库丢失** — 修复「食材安全」显示 0 分类、待产包 / 住院 / 月子清单**初始化不出任何条目**、
  菜谱只剩 38 条兜底、产检计划时间轴为空的问题。根因是「随包发布的只读资源」与「可写业务数据」
  共用同一个目录变量，被一并指向了持久化目录。现已拆分为 `ASSETS_DIR`（安装目录，只读）与
  `DATA_DIR`（持久化，可写）。
- **应用白板** — 日记 / 相册 PDF 导出的流回调（`doc.on('end')`）位于 `try/catch` 之外，
  且未监听 `doc.on('error')`。导出大相册时**中途关闭页面**（响应已关闭）或 pdfkit 内部报错，
  都会抛出未捕获异常 → `process.exit(1)` → **整个应用白板**。现已补 `doc.on('error')`
  与回调内 try/catch。
- **备份后无法恢复** — 「备份」会写入应用共享目录，但「恢复」只允许持久化目录，
  导致「备份列表里能看到文件，点恢复却提示超出备份目录范围」。现已统一为同一套目录白名单。

### 修复 / Fixed
- **检验指标详情 / 编辑 / 删除 404** — `lab_result` 路由误写成下划线 `/lab_results/:id`，统一为 `/lab-results/:id`
- **产检建档失败** — `isValidDate` 在东八区把合法日期判为非法（本地时间解析 + UTC 取回导致回退一天），
  曾使 `POST /checkups` 恒报「checkup_date 格式无效」；改为纯年月日 UTC 校验
- **PDF 中文字体** — `.ttc`（字体集合）注册后报 `createSubset is not a function`，导致日记 / 相册 PDF 导出失败；
  改为优先单字体 `.ttf/.otf`，退回 `.ttc` 时传字族名
- **PDF 页脚版本号** — 引用了不存在的 `config.VERSION`，一直显示为 `v0.0.18`
- **企业微信推送「有的推不成功」**（本轮重点排查）— 逐项定位并修复：
  - **推送失败却记成「成功」** — 只要 HTTP 通了就把响应当成功，连「返回 HTML 错误页」也算成功，
    于是日志里全是绿色「成功」而群里根本没消息。现在严格校验 HTTP 状态码 + JSON 可解析 + `errcode === 0`，
    并把企业微信错误码翻译成中文（如 `93000 → Webhook 地址无效或机器人已被删除`）。
  - **失败没有重试** — 网络抖动、超时、频率超限一次就把当天的推送丢掉。现在网络类错误会
    自动重试（1s / 3s / 8s 共 4 次），`45009 频率超限` 也会重试；地址无效这类永久错误则立刻失败不空转。
  - **当天失败后不再补推** — 调度器在**发起推送前**就把「今天已推过」标记写死，失败也没有第二次机会。
    现在只有**推送成功**才算完成；失败后每 5 分钟自动重试，最多 6 次（覆盖 3 小时补推窗口）。
  - **有两个调度器在打架** — 一个是设置页可配的「每日推送时间」，另一个是代码里硬编码的 21:00。
    后者还查询了不存在的 `pregnancy.status` 列（真实列名 `is_active`），**每次都抛错、从未成功推送过**；
    一旦修好还会变成一天推两次。现已移除硬编码的那个，只保留设置页可配的一个。
  - **待办多时消息超长被整条拒收** — 企业微信 text 消息上限 2048 字节，超了直接报错。
    现在按字节自动截断并附说明，保证消息发得出去。
  - **「推送内容」三个勾选框形同虚设** — `产检提醒` / `提醒事项` 的勾选值只存不用，
    用户取消了照样推。现已真正生效，并改名为更准确的「孕期概览 / 产检安排 / 提醒事项」；
    三项全不勾时不再推送并给出明确提示。
  - **推送记录时间差 8 小时** — 时间戳混用 UTC 与本地时间，除显示错误外，
    东八区 08:00 前的「今天是否已推过」判断会算错。现统一为 NAS 本地时间。
  - **保存配置「测试失败就不保存」** — 网络抖一下用户就得重填一遍。现在先保存再测试，
    测试失败只提示「已保存，但测试发送失败」。
  - **重试按钮发错内容** — 点「重试」发出的是日志标题（如「测试消息」）而不是原文。现记录完整正文，重试原样重发。
  - **「清除」按钮其实没清掉** — 传空地址会被当成「地址不能为空」而报错，界面却把状态清空了，
    看着像清了、配置还在，刷新页面就复活。现明确支持「传空地址 = 清除配置」。
  - **再存一次地址会把推送内容勾选重置回全选** — 保存时未传的开关被当成「开」，
    用户取消过「提醒事项」等勾选后，只要再点一次保存就会被悄悄改回全选。现改为未传的字段保持原值。
- **企微推送报「表/列不存在」** — `schedule_dates` 表未建入 schema，且 JOIN 了不存在的列
- **数据导出「提示成功却找不到文件」** — 导出产物写入安装目录（升级即丢、用户不可见），改优先写共享目录；
  前端下载时过早释放 Blob URL 也已修正
- **手机端上传检查报告失败** — 放宽 MIME 判定（HEIC / 空类型 / `octet-stream` 按扩展名兜底），
  上传临时目录改到持久化目录，错误信息透传到前端
- **NAS 目录浏览失败** — 白名单缺少根路径 `/`，前端从根目录进入必然被拒
- **后端故障不再导致白板** — 前端新增错误边界，崩溃时给出「返回首页 / 刷新页面」出口
- **业务数据落盘位置** — 照片 / 报告 / 备份等不再写入安装目录，并附一次性迁移（复制旧文件 + 重写库内路径）
- **日志不再反噬业务** — 补回 `log.api` 方法；日志写盘整体 try/catch；
  日志刷盘与 WebSocket 心跳等定时器回调也加异常保护（定时器内同步抛出同样会终止进程）
- **导出备份的目录未做校验** — `POST /backup` 的 `dir` 参数此前未做任何校验，可被用于向任意路径写文件；
  现限制在「备份落点 / 用户授权目录 / 共享目录 / 存储卷」之内，越权时返回明确的中文操作指引

### 新增 / Added
- 「设置 → 数据备份与恢复」新增**导出备份到指定位置** —— 原有的「立即备份 / 一键恢复」行为完全不变，
  这是额外把完整备份（数据库 + 照片 + 检查报告）另存到你自己的目录：先在
  「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里授权一个文件夹，回到应用内点「选择目录」选中它，
  再点「导出备份」即可，方便同步到别的硬盘或网盘。页面上同时显示默认备份落点，
  未授权时会给出操作引导。
  - 内置**授权目录排查工具**（设置页可展开）：如果在应用中心授权了目录却选不到，
    这里会直接显示系统下发给应用的原始值，一眼分清是「没授权」「系统没下发」还是「应用没重启」。
  - 支持**手动指定导出目录**：填一个绝对路径即可，后端会先做一次真实写入测试，
    写得进去才接受（ACL 本身就是授权凭证），不依赖授权路径是否下发。
- **新增「飞书」推送**，与企业微信推送并列可选（也可以两个都开）：
  - 设置页出现独立的「飞书推送」区块：Webhook 地址、**加签密钥**（可选）、推送开关、
    推送内容（孕期概览 / 产检安排 / 提醒事项）、每日推送时间、保存 / 测试发送 / 清除。
  - 支持飞书自定义机器人三种安全设置：**签名校验**（自动带 `timestamp` + `sign`）、
    **自定义关键词**（关键词填「孕程记」即可，看板正文自带）、**IP 白名单**。
  - 推送引擎改为「多渠道共用一套逻辑」：**同一个调度器**按各渠道自己的时间推送，
    **同一份看板内容**发给所有已启用的渠道；首页「推送消息」按钮一次推到所有渠道。
  - 「推送记录」合并展示两个渠道，带渠道标签，可按渠道筛选；失败记录照旧可重试。
  - 企业微信原有的接口与配置（`wecom.json` / `/wecom/*`）**完全兼容**，老用户无需做任何事。
- 「记录」支持**腰围**记录（录入弹窗 + 预览卡片 + 趋势统计）
- 「日记」支持**富文本排版与图文混排**（加粗 / 斜体 / 标题 / 列表 / 插图，兼容旧纯文本日记）
- 为**宫缩计时器**（含 5-1-1 规律宫缩提醒）与**胎动计数器**补回首页入口 —— 两个页面此前已实现但无任何入口，用户无法进入

### 修复（沿用 0.0.28 早期改动） / Fixed (carried over)
- **应用中心启用失败** — 禁用高危字段 `disable_authorization_path=false`，避免应用中心误判需要 UI 授权变更导致启用被拦截
- **依赖配置补全** — 新增 `ctl_stop=true` 字段，对齐飞牛官方应用规范

### 说明 / Notes
- 本轮另外确认（不影响使用，未改动）：`/pdf/generate` 等 3 个接口前端已定义但无页面调用且后端未实现；
  `/reference/*` 6 个接口的数据文件从未随包发布（消费方组件同样未被引用）；
  前端存在 49 个重构后遗留的未引用组件（不参与打包）。

---

## [0.0.27] - 2026-09-03

### 迁移 / Migration
- **迁移至飞牛 OS 统一网关** — 由 CGI 模式切换为统一网关常驻服务模式，监听 Unix Socket
- 访问路径从 `/cgi/ThirdParty/pregnancyjournal/index.cgi/api/v1` 变更为 `/app/pregnancyjournal/api/v1`
- 由 TCP 端口改为 Unix Socket（`${TRIM_APPDEST}/target/app.sock`）
- 获取 NAS 登录态网关头（X-Trim-Userid / X-Trim-Isadmin / X-Trim-Username）
- 支持桌面 WebSocket 通信通道

### 修复 / Fixed
- **网关配置** — config 添加 `gatewaySocket`、`gatewayPrefix`、`url` 字段，去除 `port`
- **日记心情** — 修复心情保存后 UI 不显示 emoji 的问题
- **相册日期** — 上传改用 HTML5 `<input type="date">`，绕开 Naive UI DatePicker + date-fns v4 兼容性问题
- **相册编辑/删除** — 新增编辑、删除按钮及完整交互（照片日期/分类/描述可修改）
- **相册预览** — 预览弹窗显示孕周、日期、描述等元数据
- **首页提醒时间** — 时间选择器宽度 100→110px，完整显示时间选项
- **产检完成 UI** — 修复点击"标记完成"后不立即显示"已完成"的响应式问题（立即更新本地状态 + 后台同步）
- **启动顺序** — 修复数据库初始化晚于路由加载导致调度器执行报错的问题
- **日志格式** — 修复 daily-record 日志调用缺少分类参数导致尾部输出 `undefined` 的问题
- **BFCache 处理** — 添加 pageshow/pagehide 监听防止浏览器缓存恢复后 WebSocket 断开

### 基础设施 / Infrastructure
- **日志系统** — 重构为结构化 JSON 日志（异步写入、文件轮转、级别过滤、查询/统计 API）
- **FPK 打包** — 使用官方 `fnpack_tool.exe` 打包，输出标准格式（从 866MB tar 降至 74MB）
- **前端错误捕获** — 全局 Vue errorHandler + Promise rejection + window error 监听

---

## [0.0.10] - 2026

### 变更 / Changed
- 重大 UI 重构 — 导航切换优化
- 记录页单列布局 + 独立滚动 + 数据预览
- 添加记录拆分为 10 种独立小弹窗（体重血压血糖等）
- 日历记录点修复
