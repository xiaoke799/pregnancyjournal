# 孕程记 · 安卓客户端

孕程记（fnOS 应用）的配套安卓 App：**离线优先**，数据只在你自己的 NAS 上，不需要账号、不经过任何第三方服务器。

- 包名：`com.xiaoke799.pregnancyjournal`
- 版本：0.1.0（versionCode 1）
- 最低系统：Android 8.0（API 26），targetSdk 35
- 技术栈：Kotlin + Jetpack Compose(Material3) + 原生 `SQLiteOpenHelper` + `HttpURLConnection`
  （刻意不用 Room / Navigation / OkHttp / KSP，减少离线环境下的构建风险）

## 和服务端的关系

协议契约以仓库里的 `docs/mobile-sync-protocol.md`（v1，2026-12-13）为准，端点实现在
`app/server/node/routes/sync.js` / `routes/devices.js`，表分类在 `services/sync-tables.js`。

| 做的事 | 走的接口 |
| --- | --- |
| 配对（6 位码换设备令牌） | `POST /api/v1/devices/pair` |
| 上传本地改动 | `POST /api/v1/sync/push` |
| 增量拉取（`since` 游标 + `epoch` 代次） | `GET /api/v1/sync/pull` |
| 冲突列表 / 逐条选择 | `GET /api/v1/sync/conflicts`、`POST /api/v1/sync/conflicts/:id/resolve` |
| 连接体检 | `GET /api/v1/sync/state` |

设备通道默认是**关**的，必须在 NAS 网页端「设置 → 手机客户端」里打开并生成 6 位配对码；该通道只接受
内网 / Tailscale 组网来源，公网来源在进 express 之前就被 403。手机端只把令牌放在 `Authorization: Bearer`
（服务端不接受 query 里带令牌）。

**签名**：设备端口上除 `POST /api/v1/devices/pair` 外，所有 `/api/v1` 请求都带
`X-PJ-Ts` / `X-PJ-Nonce` / `X-PJ-Sign`，签名串是 `${ts}\n${nonce}\n${METHOD}\n${pathWithQuery}\n${bodyDigest}`
（`services/device-sign.js`，`ApiClient` 已统一实现）。相册 multipart 上传额外带 `X-PJ-File-Sha256`（文件字节
sha256），服务端落盘后会重算复核。

**同步口径**：本地改动先进 `outbox`（带 `base_updated_at`）；`pull` 不覆盖本地未提交的改动；真冲突进冲突页
由人选择，不静默丢数据。本地四张表：`sync_row` / `outbox` / `conflict` / `meta`。

**局域网优先**：本地存两条地址（`lan_base` 与组网地址），在家直连局域网、出门回落 Tailscale，避免「用组网
地址配对后回家也一直绕组网」。

## 页面（与网页端手机版一致）

底部导航按 `frontend/src/layouts/MainLayout.vue` 的 `tabbarItems` 对齐，8 个 tab（结构与顺序固定，未改过）：

| Tab | 内容 |
| --- | --- |
| 首页 | 孕期三态看板（正常 / 备孕 / 过期 / 无档案 / 产后）、本周变化卡、今日用药、提醒看板（今日 + 孕期计划，勾选完成、快捷添加、编辑删除、并入产检计划项）、运动 / 月子入口、宫缩·胎动工具卡、今日记录宫格、宝宝成长曲线、产检建议、准备清单进度、最近产检 |
| 记录 | 月历（42 格、产检红点 + 记录绿点、孕期底色）+ 27 类分类条目 + 10 类预览卡 + 记录 / 统计子标签 |
| 日记 | 富文本（加粗 / 引用 / 插图）、搜索与心情筛选、分页（>20 篇）、未保存确认 |
| 相册 | 图文时间线、上传（多文件 / 进度 / 逐文件失败汇总）、编辑、封面、下载、删除、视频播放 |
| 产检 | 排期与计划、标记完成、自定义增删、报告区（子项上传 / 分类归档 / 预览 / 下载 / 删除）、三个导出 |
| 饮食 | 菜谱 4 tab（含月子餐 4 段嵌套、催奶 5 分类）、食材安全库、`n-tag` 五档、色条与结论卡 |
| 清单 | 三张清单、勾选、加物品、改名、删除、四档筛选、搜索、离线新增补推 |
| 设置 | 配对与连接、局域网地址、孕期管理 / 切换、数据备份与恢复、数据导出（CSV / 日记 PDF / 纪念册 / 相册 ZIP）、推送渠道与记录、外观（浅 / 深 / 跟随系统）、软件日志（受限，见下） |

二级页（与网页端同名视图一一对应）：统计、孕周详情、用药方案、胎动计数、宫缩计时、运动指南、产后 / 月子、
备份与导出、推送记录、冲突页。

## 对齐进度

判据是「页面 + 功能」双对齐：网页手机版能查看 / 新建 / 修改 / 删除的，App 里都要有；字段、校验、口径与
网页端一致，同步后两端看到同一份数据。截至第 82 轮：

> 组网（内置 Tailscale）四 ABI 全覆盖（arm64-v8a / armeabi-v7a / x86 / x86_64，Android 8.0 及以上），
> 按 ABI 拆包（每包 38–43MB）。第 73 轮补上了 **32 位 x86 真跑验证（Android 8.0 模拟器，装机 + 组网库启动 +
> 写数据落到服务端）**，并把重试节奏改成能跟着组网握手速度自适应（10/30/75 秒）+ 并发失败不再互相顶掉档位。
> 第 74 轮把**同步的异常路径**整条真跑：断网写入 → 退避重试 → 网络恢复补推；网页端改同一行 → 真冲突 →
> 冲突页选版本 → 两端一致（含一条测试教训：服务端是 sql.js 内存库，直接改 .db 文件造不出网页端写入）。
> 第 75 轮把**用药方案**与**产后月子**两个模块的写路径逐字段做实：新增 / 修改 / 删除全跑一遍并回读比对，
> 收尾数据清理干净，另记一条「判同步丢数据前先怀疑自己的读取脚本」的方法论。
> 第 76 轮把上一轮自己留的三条欠账补成证据：**月子「补记历史日期」的增 / 改 / 删逐字段回读**、
> **删除在 `GET /sync/pull` 的 deletions 段留痕**、**用药「每周指定」的当日相位（今天不在勾选星期就不进今日清单）**。
> 第 77 轮把**相册的断网队列**做出来了（照第 70 轮报告队列的口径）：断网时挑的照片先存手机，
> 联网后自动补传、sha256 与源文件一致，页面顶上给「待上传 N 个」可立即上传或丢弃。
> 第 78 轮把**日记插图**也接进同一条思路，但不是「先别插」而是**正文里先放占位块**（`pj-pending://`）：
> 断网时图照样显示在正文、带「待上传」角标，联网后自动补传并把占位替换成真地址再推一次；丢弃则把那段
> `<img>` 从正文摘掉。顺带修掉两个会导致同步卡长期挂「失败 1 条」的缺陷（详见小节）。
> 第 79 轮把第 77/78 轮留的两条欠账补成证据：**服务端明确拒绝（4xx）的文件一律不入队、逐张报人话原因**
> （相册 `.tiff` + 日记插图 `.tiff` 两条都在 5556 真跑），过程中发现并修掉一处**会误导用户的文案**
> （4xx 文件字节根本没落盘，旧文案却说「已留在待传列表」）；同时补了**深色主题下待上传卡**的实拍。
> 第 80 轮不新开模块，收掉 77–79 轮自报的 Not run：修掉日记插图的**孤儿队列泄漏**（删占位块 / 放弃草稿 /
> 删整篇日记时队列字节没人清，会永久占磁盘并让「待补传」常驻），并把相册「部分成功 + 部分 4xx」的
> **混合批次**在设备上真跑明白（成功项照常入库、失败项逐条报原因、4xx 不入队）。
> 第 81 轮继续收第 80 轮的两条 Not run（「编辑已保存占位 → 删块 → 保存成功 → 丢字节」「删整篇日记 → 清占位队列」，
> 两条都在 5556 断网真跑通过），并抓到一处**深色真缺陷**：待补传/待补传插图卡是固定米黄底，文件名却用主题色
> `onSurface`，进程「先浅色启动再切深色」时变成浅字压米黄底、几乎看不见 —— 已改成同源固定墨 `CkAttnInk`
> （日记、相册两处），重装实拍验证。
> 第 82 轮不改代码，只把第 81 轮剩下的两条 Not run 补成**帧证据**：深色相册「待上传」卡（文件名
> `r82-album.png · 290 KB` 清晰可读）+ 深色「立即上传」**按下态 + 失败 toast**（连拍 0.27s/帧抓到
> 「还是连不上 NAS，已继续留在手机上」），并据此再次真跑「断网入队 → 联网自动补传 → 落盘 sha256 逐字节一致」。
> 详见下方第 71–82 轮小节。

| 模块 | 页面 | 写操作（增 / 改 / 删） | 真机 + 真服务端验证 |
| --- | --- | --- | --- |
| 首页 DashboardView | 已对齐（五态 + 全部卡片 + core-grid + 断点 3/2/5 列） | 提醒勾选 / 快捷添加 / 编辑删除 / 工具卡补记 / 产检计划完成 | 是（第 20–27、32、37、39 轮） |
| 记录 RecordView | 已对齐（27 类条目 + 10 类预览卡 + 月历 + 子标签） | 27 类弹窗全可写、清空某项、计划待办 | 是（第 5–12、33、53 轮） |
| 日记 DiaryView | 已对齐（富文本 / 引用 / 插图 / 筛选 / 分页） | 新建、编辑、删除、插图上传（断网先入队、正文占位、联网补传，第 78 轮；4xx 不入队并逐张报原因，第 79 轮；删占位块 / 放弃草稿 / 删整篇时清队列，第 80 轮；「编辑已保存占位 → 删块 → 保存丢字节」分支 + 深色待补传卡文件名对比度，第 81 轮） | 是（第 15、35 轮；插图队列第 78 轮；4xx 第 79 轮；孤儿队列第 80 轮；占位分支第 81 轮） |
| 相册 AlbumView | 已对齐（时间线 / 封面 / 播放 / 下载 / 空态 / 服务端 ffmpeg 首帧封面） | 上传（多文件、sha256 复核；断网先存手机、联网自动补传，第 77 轮；服务端明确拒收的文件不入队、文案不再误称「已留在待传列表」，第 79 轮；部分成功 + 部分 4xx 混合批次，第 80 轮；待上传卡文件名对比度 + 深色按下态 / 失败 toast，第 81–82 轮）、编辑、封面、删除 | 是（第 14、28、36、42、51、52、57、58 轮；文件队列第 77 轮；4xx 第 79 轮；混合批次第 80 轮；深色卡与 toast 帧第 82 轮） |
| 产检 CheckupScheduleView | 已对齐（排期 / 计划 / 报告区 / 导出 / 待上传报告区） | 计划增改删、标记完成、报告上传（断网先存手机，联网自动补传）/ 删除、NAS 选择、丢弃待上传 | 是（第 13、29、30、34 轮；报告元数据第 61 轮进同步；断网补传第 70 轮） |
| 统计 StatsView | 已对齐（13 指标卡 + 13 汇总卡 + 折叠表 + 缩放 / 斜标签 / 越界点） | 只读（改数跳回记录页，与网页一致） | 是（第 4、54、56 轮） |
| 孕周详情 WeeklyDetailView | 已对齐（跨天复位 / 每周内容） | 只读 | 是（第 21、41 轮） |
| 用药方案 DosePlanView | 已对齐（今日用药 / 我的方案 / 打卡相位） | 方案增改删、打卡、撤销、每周指定当日相位 | 是（第 1、46、49 轮；相位第 76 轮） |
| 胎动 FetalMovementCounterView | 已对齐（计时 / 计数 / 临床判读） | 开始计数、记一笔、结束并回写 `daily_record` | 是（第 2、39 轮） |
| 宫缩 ContractionTimerView | 已对齐（自动计时 / 手动输入 / 判读） | 会话增改删、手动补记 | 是（第 3、39 轮） |
| 饮食 DietView | 已对齐（4 tab / 月子餐 / 催奶 / tagType / 色条） | 只读知识库（与网页一致） | 是（第 16、40 轮） |
| 清单 ChecklistView | 已对齐（三张清单 / 筛选 / 搜索 / 空态） | 勾选、加物品、改名、删除、刷新默认 | 是（第 18、38 轮） |
| 运动指南 ExerciseGuideView | 已对齐（10 段折叠 / 四档阶段卡） | 只读 | 是（第 17、40 轮） |
| 产后 PostpartumView | 已对齐（倒计时 / 每日恢复 / 边界态） | 每日记录增改删、补记历史日期（选 12-15 增改删并回读） | 是（第 19、27 轮；补记历史日期第 76 轮） |
| 设置 SettingsView | 已对齐（十段里九段可交互 + 导出备份到指定位置 + 线路名按地址判 + 内置组网断线自愈） | 孕期档案、备份、导出到自选目录（browse/trust）、四条导出、推送测试与重试、内置组网登录 | 是（第 43–45、47–49、59、67–69 轮） |

**深色主题**：`PjThemeMode` 三档 + `Palette.kt` 的 `Pj.c()` 换算层把全工程 504 处硬编码色在深色下统一折算；
8 个 tab 与二级页逐屏实拍（第 47、48 轮），日期 / 时间弹窗全量换成 Compose `DatePicker` / `TimePicker`（第 49 轮）。
深色品牌粉第 61 轮统一成两个值：主色 `#C9567E`、浅端 `#E58AAE`，渐变停点改成同支玫红的暗调三段
（统一前 `#E8A0BF` / `#F8A4C8` / `#F06292` / `#E879A0` / `#FF9EC0` 各自被折算成 5 个不同的粉）。

**底栏图标**：8 个 tab 直接使用网页端 `pathData`（`ui/TabIcons.kt`），第 55 轮替换完成。

**组网（Tailscale）实测（第 62 轮）**：设备端口带 HMAC 签名，组网只是换一条 IP 通路，协议不变。本轮验证结论：

1. 用户提供的 auth key `tskey-auth-…kergPaQK…` **有效但单次**：成功注册节点 `pj-android-test`（100.64.7.55）后，
   同一把 key 再登录被控制面拒绝（`invalid key: API key kergPaQKc921CNTRL not valid`）。再测需新 key，建议勾选 reusable。
2. App 侧「组网」这条线路本身可用：设置页把局域网填成不可达地址、只留组网地址后，
   `测试两条线路` 得到「局域网 · 超时 / 组网 · 26ms」，且此时在记录页写体重 59.0 → `POST /sync/push → 200`
   （`applied:1, conflicts:0`）→ 服务端回读 `weight:59`，说明 100.x 地址上的同步链路完整。
3. 真 NAS（`ceshi` / 100.64.9.91）**组网可达但孕程记设备端口没开**：PC 侧 `tailscale ping` 1ms、HTTP 302，
   端口 5667/80/443 开，`7801`、`38471` 关；App 两条线路均指向真 NAS 后测得「局域网 192.168.1.131:7801 · 超时 /
   组网 100.64.9.91:7801 · 超时」。端到端同步要等 NAS 上孕程记服务启动并监听 7801。
   验收后 App 里两条地址已改回验证环境（`10.0.2.2:7802` / `100.64.7.5:7802`）；真 NAS 起服务后应改为
   `192.168.1.131:7801` / `100.64.9.91:7801`。
4. **手机侧前提**：App 内置的是 tsnet（userspace），`build.gradle.kts` 只保留 `arm64-v8a`，x86_64 模拟器无法加载
   `libgojni.so`；本轮的 100.x 可达性来自「模拟器经宿主机 NAT 走宿主机已有 tailnet」，真手机出门要靠 App 内组网
   登录成功（需要 arm64 真机 + 有效 key），或在手机上另装 Tailscale。此项 Not run。


## 轮次索引（1–61）

| 轮次 | 模块 / 主题 | 关键结果 |
| --- | --- | --- |
| 1 | 用药 / 补充 DosePlanView | 页面双对齐 + 打卡写回读 |
| 2 | 胎动计数 | 计数、结束、回写 `daily_record.fetal_movement_count` |
| 3 | 宫缩计时 | 自动计时 / 手动补记、判读三色 |
| 4 | 统计 StatsPanel | 13 指标卡 + 图表，修 x 轴错位与空图 |
| 5 | 记录页胎动 / 宫缩条目 | 条目 + 快捷补记 + 会话明细 |
| 6 | 记录页 27 类分类条目 | 5 类指标弹窗 + 清空某项 |
| 7 | 三围 / 体温 / 胎心 / 症状 / 睡眠 | 五类弹窗写操作 |
| 8 | 水肿 / 分泌物 / 皮肤 / 排尿 / 便便 | 五类枚举弹窗 |
| 9 | 饮食 / 运动 / 营养补充 / 用药 / 好习惯 | 五类文本多字段弹窗 |
| 10 | hCG / 尿酸 / 爱爱 | 三类专属弹窗 |
| 11 | 记录页「计划」 | reminder 待办增改删 |
| 12 | 首页提醒看板 | 今日 / 孕期计划分组、勾选完成、快捷添加 |
| 13 | 产检计划 | 排期、计划日、自定义增删 |
| 14 | 相册 | 时间线、上传、编辑、封面、删除 |
| 15 | 日记 | 富文本读写 + 插图 + 筛选 |
| 16 | 饮食 | 4 tab 知识库 |
| 17 | 运动指南 | 10 段折叠 |
| 18 | 清单 | 三张清单全功能（含写） |
| 19 | 产后 / 月子 | 倒计时 + 每日恢复记录 |
| 20 | 首页产后态 | `isPostpartum` 完整变体 |
| 21 | 孕周详情 + 本周变化卡 | 二级页 + 首页联动 |
| 22 | 首页 hero 边界态 | 无档案 / 过期口径 |
| 23 | 首页工具卡 | 宫缩 / 胎动 + 分区顺序 |
| 24 | 首页准备清单 + 最近产检 | 进度条与最近完成项 |
| 25 | 首页成长曲线 + 产检建议 | 双轴曲线 + 建议卡 |
| 26 | 首页边界态 + 曲线交互 | 点按浮层、平滑插值 |
| 27 | 月子页边界态 | 已满 42 天 / 分娩日未来 / 无档案 |
| 28 | 相册视频 | 手机内播放 + 孕周口径 |
| 29 | 产检报告 | 子项上传、分类、预览、删除 |
| 30 | 产检 NAS 选择 | `/files/browse` + `from-nas` |
| 31 | 全量逐屏巡检 | 网页手机版真机并排比对 |
| 32 | 提醒看板并入产检项 | 「推送消息」入口 |
| 33 | 预览卡 10 类 + 历史计划 | `plan_text` 完成入口、产后过滤 |
| 34 | 产检三个导出 | 纪念册 / 原始文件 / 按孕周分册 |
| 35 | 日记收尾 | 富文本结构保真、>20 篇分页、中文输入、未保存确认 |
| 36 | 相册视频尾巴 | 下载入口、缓存淘汰、视频上传、修「准备中…」死循环 |
| 37 | 首页 core-grid | 5 卡 + 3/2/5 列断点 |
| 38 | 清单收尾 | 离线新增补推、四档筛选、空组提示 |
| 39 | 首页工具卡 + 两个全屏页 | 整卡点击、改为本次值、断网回落 |
| 40 | 饮食收尾 + 运动三阶段 | 色条 / 嵌套 / 催奶分类 / tagType |
| 41 | 孕周详情跨天复位 + 地址框 | 边打边折半角、校验不崩 |
| 42 | 相册视频封面 | 无 ffmpeg 时本地抽帧 + 冷启动收缓存 |
| 43 | 设置页孕期管理 | LMP / 预产期 / 昵称、孕期切换 |
| 44 | 设置页备份 + 导出 | 四条导出真落盘到 `下载/孕程记` |
| 45 | 设置页推送 | 渠道状态 + 记录 + 重试 |
| 46 | 用药打卡口径 | `/dose-today` + `/dose-checkins` 对齐 |
| 47 | 外观（深色） | 主题三档 + `Pj.c()` 换算层 |
| 48 | 深色补拍 | 未实拍屏收尾 + 系统弹窗换主题 |
| 49 | 日期 / 时间弹窗 | 全量 Compose 化，删 XML 主题 |
| 50 | 弹窗补点 + 真双端冲突 | 冲突页选版流程真走通 |
| 51 | 计划弹窗 + 相册上传 | 真传图 sha256 落盘复核 |
| 52 | 相册多文件 | 逐文件失败汇总、真百分比、深色弹窗 |
| 53 | 记录页六类弹窗 | 血糖补「当天备注」、标题 / 分类名 / 心情几何 |
| 54 | 统计长序列 | `dataZoom` 缩放条 + 轴标签自适应 + 越界点口径 |
| 55 | 剩余未做项收口 | 底栏 8 图标、两列时间弹窗、`dataZoom` inside、折叠过渡 |
| 56 | 验证欠账收尾 | 越界点 >6 分支、统计页深色逐屏、样本清理 |
| 57 | 相册 `.webm` 真上传 + 扩展名口径 | 见下节 |
| 58 | 相册视频封面走真 ffmpeg | 服务端首帧 → `thumbnail_path` → App 卡片 |
| 59 | 设置页「导出备份到指定位置」 | `/browse-dir` + `/trust-dir` + `/backup {dir}` 真导出 |
| 60 | 验证欠账收口 | 导出目录两失败分支、离线写→杀进程→补推、`assembleRelease` 真跑 |
| 61 | 检查报告纳入同步 + 深色品牌粉统一 | 服务端 `updated_at` + 白名单 + 删文件；App 报告缓存与离线回落；三段式 outbox 验证 |
| 58 | 相册视频封面（服务端真 ffmpeg） | 首帧 480×360 JPEG 落盘、`thumbnail_path` 换封面、App 冷启动即用 |
| 62 | 组网（Tailscale）同步实测 | 密钥单次性验证、双线路可达性、组网线路真写入 applied、真 NAS 设备端口未监听 |

## 第 57 轮（2026-12-16）：相册 `.webm` 真上传打通 + 上传扩展名口径修正

1. **先看真源**：网页端 `AlbumView.vue` 把浏览器的 `File` 原样 `formData.append('file', file)`，文件名（含扩展名）
   带给服务端；服务端 `routes/photo.js` 按 `originalname` 的扩展名判类型、落盘也用它。App 之前是
   `"photo.${extForMime(f.mime)}"` —— 只按 mimetype 推，`.mov / .MOV / .m4v` 全被写成 `.mp4`。
   真机实测基线：382 647 字节的 QuickTime 文件，旧逻辑服务端日志 `file=photo.mp4`、落盘 `…3d6f4da4….mp4`。
2. **改动（唯一一处 Kotlin）**：`ui/AlbumScreen.kt` 新增 `UPLOAD_EXTS`（与服务端 `IMAGE_EXTS` / `VIDEO_EXTS` 逐项
   一致）与 `uploadExt(name, mime)`，**优先沿用文件名扩展名**，不在白名单才回落 `extForMime`；上传调用改成
   `"photo.${uploadExt(f.name, f.mime)}"`。
3. **`.webm` 端到端**：ffmpeg 造 3 秒 VP8（152 021 字节，sha256 `096E85D1…79B6`）→ `adb push` + 媒体库入库 →
   App「上传 → 选视频 → 拾取器」选中 → 上传成功：服务端 `file=photo.webm, size=152021`，落盘
   `…52a779ea….webm`，`X-PJ-File-Sha256` 复核通过；磁盘 sha256 与本地一致；网页端 API 回读 `media_type=video`、
   `gestational_week=25 / day=4`、`file_path` 以 `.webm` 结尾；App 内点开**能直接播放**（`r57-19-preview-webm.png`）。
4. **`.mov` 走到的边界**：QuickTime 容器能传上去、服务端还按 sha256 **内容去重**复用同一份文件；但 Android
   拾取器把它报成 `video/mp4`、合成名 `{id}.mp4`，所以扩展名这一环只能验到 `.mp4`。这是拾取器的行为，不是
   App 的锅；改后的 `uploadExt` 在拿到真实文件名时会把 `.MOV` 原样保留（见 Not run）。
5. **清理与无回归**：三张测试照片逐条 `DELETE /api/v1/photos/{id}` → 网页端回读 `count=6` 回到基线；设备侧删掉
   媒体库条目与 `Download/r57-*`；App 冷启动 pull 后相册回「3 张照片 · 3 段视频 / 6 项」，`/sync/conflicts` 为
   `[]`；`assembleDebug` `BUILD SUCCESSFUL`（48s）。临时停用的 `com.google.android.photopicker` 已复原。

本轮截图：`r57-01-album.png`（基线）、`r57-06-sheet-mov-bottom.png`（拾取器改名证据：`434.mp4 · 374 KB`）、
`r57-18-after-webm.png`（上传后 3 图 5 视频）、`r57-19-preview-webm.png`（webm 在 App 内播放）、
`r57-21-album-clean.png`（清理后回基线）。

## 第 58 轮（2026-12-16）：相册视频封面走真 ffmpeg（服务端首帧 → App 卡片）

1. **背景**：第 42 轮起 App 侧就有「服务端抽到了才走 `/thumbnail`，没抽到就本地抽帧」的分支，但本机 / NAS
   一直没装 ffmpeg，服务端 `video-poster.js` 恒走 fail-closed，`thumbnail_path` 永远等于原文件 ——
   这条链路**只验过兜底，没验过正路**。`video-poster.js` 支持 `PJ_FFMPEG` 指定二进制，本轮用
   imageio-ffmpeg 自带的 `ffmpeg-win-x86_64-v9.0.2.exe` 把它接上。
2. **起服务端**：设备口 `7802`、网关 `38471`，`STORAGE_DIR=.verify\nas-r46`（与上一轮同一份库），额外
   `$env:PJ_FFMPEG=<ffmpeg 绝对路径>`；日志 `.verify/<round>-out.log`。
3. **真写 + 真封面**：App「相册 → 上传 → 选视频」选中 148 KB 的 `.webm` → 服务端
   `file=photo.webm, size=152021`、`id=282be96b…`、落盘 `81136c55….webm`，紧接着
   **`[视频封面] 生成 poster_81136c55….jpg (16KB)`**（177 ms 内完成上传+抽帧）。
4. **字段回读（网关）**：`thumbnail_path` = `…\poster_81136c55….jpg`、`file_path` = `…\81136c55….webm`，
   两者不等（App 的 `hasPoster` 判定成立）；`media_type=video`、`gestational_week=25 / day=4`；
   封面文件 16 774 B、magic `FFD8FFE0`、`ffmpeg -i` 读出 **480×360**（`scale=480:480:force_original_aspect_ratio=decrease`
   的盒子约束生效）；`GET /photos/{id}/thumbnail` → 200、`image/jpeg`、16 774 B（与封面文件同字节）。
5. **App 侧证据**：上传完成后 App 立刻打了一次 `/thumbnail`（服务端日志 reqId 7）；卡片显示的是彩条
   首帧（带烧录的 `00.000 / 25`）。为排除「其实是本地抽帧」，核过
   `run-as … ls cache/videothumb`：只有 3 个旧 id，**没有本条 282be96b** —— 封面只能来自服务端。
   冷启动（`am force-stop` → 重开 → 相册）后仍是 7 项、首卡封面不变，说明不是一次性内存效果。
6. **启动回填也验到了**：服务端起在带 ffmpeg 的环境后，回填给两条共用同一文件的视频补出了
   `poster_5b62a511….jpg (51KB)`（日志「缩略图回填: 完成 2 张，失败 2 张」）。
7. **失败边界（fail-closed 成立）**：库里 `be1e5e38….mp4`（102 400 B）是早期半截上传，`ffmpeg -i`
   直接报错退出 —— 服务端按设计不产封面、`thumbnail_path` 保持原文件，App 走本地抽帧兜底，没有假装成功。
8. **清理与无回归**：`DELETE /photos/282be96b…` → `code=0`，网关回读 `photos=6`；服务端把
   `81136c55….webm` 与 `poster_81136c55….jpg` 一并删掉（只留 `5b62a511` 那对与 `be1e5e38`）；
   设备侧删媒体条目 455（`content delete` 走条目 URI，`--where` 会挂）与 `Download/r58-poster-test.webm`
   后冷启动相册回「3 张照片 · 3 段视频 / 6 项」，`/sync/conflicts` = `[]`；
   `assembleDebug` `BUILD SUCCESSFUL`（4s，本轮无 Kotlin 改动，全部 UP-TO-DATE）。

**本轮没有改 Kotlin**：App 的「服务端封面优先 / 无封面本地抽帧」逻辑在第 28、42 轮就写好了，本轮是把
缺的那半（服务端正路）用真 ffmpeg 验通。截图：`r58-06-sheet-back.png`（「已选 1 个文件（455.webm · 148 KB）」）、
`r58-07-after-upload.png`（新卡彩条封面 + 7 项）、`r58-08-cold-album.png`（冷启动后封面仍在）、
`r58-09-album-clean.png`（清理回 6 项基线）。

## 第 59 轮（2026-12-16）：设置页「导出备份到指定位置」（目录浏览 / 真写测试 / 真导出）

1. **选题**：README 未决清单 + 剩余差异里的「导出备份指定目录」。真源是网页端 `SettingsView.vue`
   213–388 行的 `export-card`（`📤 导出备份到指定位置`），落点接口 `POST /backup { dir }`，
   配套 `/browse-dir`、`/trust-dir`、`/permission-status`。
2. **先核鉴权分档（结论：不用改服务端）**：`middleware/auth.js` 文件头写明「备份、单份与整份导出、
   目录浏览与下载、信任授权目录 ⇒ 只 `verifyAuth`，家人可用」；`requireAdmin` 只挡 `logs/*`、push
   config、`/restore-code/reset`；`requireBrowserUser` 只挡 `/restore-code` 的查询/设置。所以设备令牌
   （`is_admin` 恒 `'false'`）能调 `/browse-dir`、`/trust-dir`、`/storage-info`、`/permission-status`
   和 `/backup { dir }`。
3. **代码改动（两处 Kotlin，已落盘）**：
   - `net/ApiClient.kt`：`createBackup(dir: String? = null)`（带 `{dir}` 走 `/backup`，不带就是「立即备份」）、
     `browseDir(path)`、`trustDir(dir)`、`permissionStatus(force)`；沿用既有 HMAC `signRequest`，没动同步协议。
   - `ui/SettingsBackup.kt`：`BackupSection` 尾部插 `ExportBackupCard`，新增 `BkSmallButton` / `objList` /
     `parentOf`（POSIX 与 Windows 两种分隔符都认，根处回 null，让「上一级」到根自动变灰）。
   - 与网页端逐条对齐：文案与按钮名同一套（选择目录/收起/清除/检查并使用/刷新授权目录/上一级/用这个目录/
     导出备份）；成功句逐字相同 `导出完成！共 N 条记录、M 个文件。位置：…`；手填路径一律交给 `/trust-dir`
     做**真实写入测试**（客户端不自己判权限）；目录列表只认服务端 `canRW`，只读目录不给「用这个目录」。
   - 有意偏差写在注释里：网页端「单击选中 · 双击进入」→ 手机「点一下进入，再按用这个目录确认」；网页端
     管理员 `diag` 排查区不上手机（设备令牌本来就拿不到）。授权目录引导保留但不上 `openApi` 刷新细节。
4. **踩到的三个坑（都值得记住）**：
   - **主线程发请求**：`LaunchedEffect` 里直接调 `app.api.…` 抛 `NetworkOnMainThreadException`，它的
     `message` 是 `null`，被 `callRaw` 包成「网络请求失败」——看起来像 NAS 不通，其实**一条请求都没发出**。
     判据：服务端日志里没有对应 reqId。改 `withContext(Dispatchers.IO)` 后立刻通。
   - **`input text` 会转全角**：Gboard 把 `: / . - \` 全变成全角，服务端正确回「这个文件夹不存在」，
     连试三次都是同一句（不是 App 的锅，是注入方式）。换 `com.android.adbkeyboard/.AdbIME` +
     `am broadcast -a ADB_INPUT_TEXT` 注入纯 ASCII 才验通；字段复用要先 `keyevent 67` 清空。
   - **首版布局三处挤**：授权引导被 `Row + weight` 挤成 6 字宽竖排；「导出到：+ 长路径 + 两个按钮」一行
     把 `D:\…` 折成 4 行、按钮被夹在路径中间；「上一级」那行 22 字说明把两个按钮顶歪。改法：引导整段独占
     一行、路径进等宽底纹块（网页 `.db-path` 那种，最多 3 行 + 省略号）、操作说明挪到按钮下一行。
5. **真写验证（全部打到服务端）**：
   - 手填 `D:/…/.verify/<round>-export-dir` → `POST /trust-dir` 200，`/storage-info.trusted_dirs` 出现该目录，
     `/browse-dir` 的推荐位置多出「自选-r59-export-dir」；不存在的路径回 `code=1001`，App 原样显示服务端文案。
   - 推荐位置 → 进入目录（列表回 `backup_…` 子目录 + `可写` 标记）→ 用这个目录 → 导出备份：
     `POST /backup` 200（94 ms），落盘 `backup_2026-12-16T11-56-17/data.json`（2 012 …B）+
     `files/{album,checkup_reports,config,diary,media}`；结果句「611 条记录、26 个文件」，位置与落盘一致。
   - 再从「自选-r59-export-dir」推荐位置导一次（12:01:07，81 ms，服务端日志明写
     `userDir=…r59-export-dir`），「最近一份」卡自动变成新备份 → `/export/backups` 确实跨目录读。
   - 清单口径：`file_manifest.total=26`（album 3 / media 5 / checkup_reports 13 / diary 1 / config 4），
     实际落盘 23 个文件；默认备份也是「manifest 23 行 vs 落盘 21 个」同一比例 —— 差额是库里指向已删文件的
     旧行，服务端按文件存在性跳过（具体哪 3 条没逐条定位，见 Not run）。
6. **清理与无回归**：两个测试备份删除、`trusted_dirs.json` 复位 `[]` 后 `/storage-info.trusted_dirs` 为空、
   `/browse-dir` 回到只有「工作目录」；`POST /backup {}`（不带 dir，即原来的「立即备份」）复验仍可用
   （611 条 / 26 文件 → `backup_2026-12-16T12-04-45`，验完删除，`/export/backups` 回两条基线）；
   App 冷启动仍是首页 101 天 / 25 周 4 天，`/sync/conflicts` = `[]`，
   深色下导出卡实拍正常（`Pj.c()` 换算层覆盖新卡片）；`assembleDebug` `BUILD SUCCESSFUL`（9–11 s，三次）。

本轮截图：`r59-21-card-fixed.png`（导出卡改版后：导出到 / 手填 / 引导 / 导出备份置灰）、
`r59-24-browser.png`（推荐位置含「自选-r59-export-dir」）、`r59-25-deep.png`（进入目录：完整路径 + 可写 +
子文件夹 + 上一级/用这个目录）、`r59-26-selected.png`（已选状态 + 清除）、`r59-27-export2.png`（导出后
「最近一份」自动更新）、`r59-28-result2.png`（成功句 611 条记录、26 个文件）、`r59-29-dark.png`（深色卡）。

## 第 60 轮（2026-12-16）：验证欠账收口（失败分支 / 离线 outbox / release 构建）

模块层 15 个视图已经全绿，剩下的都是「跑了才算证据」的欠账。本轮挑三件在本机能真跑完的收掉，
不改 UI、不改协议。

1. **`/trust-dir` 两个失败分支**（第 59 轮只验到「文件夹不存在」，而且那还是输入全角化造成的）
   - 夹具：`r60-not-a-dir.txt`（真文件）、`r60-readonly`（`icacls /deny X:(W,AD)` 拒写）。
   - 服务端直连：文件 → `code=1001`「填写的路径指向的是一个文件，不是文件夹…」；拒写目录 → `code=1002`
     「应用没有这个文件夹的文件夹写权限…请在授权目录里加进来」。两条都是服务端原话，App 不自己编。
   - App 内复现：手填路径 → 「检查并使用」，两个分支都把服务端原话原样显示，橙色 warn 色（不是绿色成功色）。
   - 夹具与 ACL 验完删除，`trusted_dirs` 没被写脏（两条都在写入测试阶段被拒）。
2. **离线写 → 杀进程 → 补推（outbox 完整性）**
   - 先把本机服务端停掉（连 38471 都不通），记录页体重填 `58.6`：卡片立即显示 `58.6 kg`，
     本地库 `outbox` 恰好一条 `pending` 的 upsert，`base_updated_at=2026-12-15 21:52:27`（跟协议一致）。
   - `adb shell am force-stop` + 重启：`58.6` 还在，`outbox` 仍是同一条 `op_id`、仍 `pending`
     —— 杀进程没有把待上传队列丢掉。
   - 起回服务端 → 立即同步：界面「上传 1 条 · 拉取 1 条」，待上传/冲突/失败全 0；服务端日志
     `[同步] 客户端提交完成 applied:1 conflicts:0 duplicates:0 rejected:0`；
     `GET /daily-records?date=2026-12-16` 回读 `weight=58.6`、`updated_at=2026-12-16 04:46:00`。
   - 清理：App「清空这一项」+ 同步 → 服务端 `weight` 回空、`outbox` 0 条、`/sync/conflicts` 仍 `[]`。
   - 诚实备注：离线当次没有截到「待上传 1 条」的界面（只留了 UI dump：`同步失败 / 连接超时…` + 待上传区），
     截图是「杀进程后记录页」和「补推后同步区」。
3. **`:app:assembleRelease` 真跑**
   - `BUILD SUCCESSFUL in 2m 26s`，`lintVitalRelease` 通过；产物 `app-release.apk` 34.5 MB。
   - 签名面：`app/build.gradle.kts` 里 release 仍是 `signingConfig = signingConfigs["debug"]`、
     `isMinifyEnabled = false`，所以这是「debug 签名的 release 包」，`apksigner verify` 显示
     `CN=Android Debug`。能装机冒烟，但不是可分发的生产包。
   - 装机冒烟：`adb install -r` 成功后冷启动正常，首页 `101 天 / 25 周 4 天`、配对与数据都在；
     验完装回 debug 包（release 无 `debuggable`，装它会让 `run-as` 读库失效，影响后续轮次取证）。
4. **顺手纠错**：表里把「清单改名 / 删整张」记成「网页端可」，核真源 `frontend/src/views/ChecklistView.vue`
   只有 `updateItem` / `deleteItem`（335、383 行），没有任何清单级 rename/delete 调用；服务端
   `PUT/DELETE /checklists/:id` 存在但网页 UI 没入口。App 端的清单改名 / 删整张属**有意多出**，不是缺口，
   已从未决事项里改写。

本轮截图：`r60-03-file-rejected.png`（指向文件被拒）、`r60-07-ro-rejected.png`（无写权限被拒）、
`r60-11-after-kill.png`（杀进程后 `58.6 kg` 仍在）、`r60-15-synced.png`（补推成功 上传 1 / 拉取 1、
三项全 0）、`r60-20-release-home.png`（release 包冷启动首页）。

## 第 61 轮（2026-12-16）：检查报告纳入同步 + 深色品牌粉统一 + outbox 三段验证

本轮按用户拍板的三件事落地：**检查报告元数据进同步**、**深色品牌粉统一**，外加把第 60 轮欠的两张证据补上。

1. **检查报告（`checkup_report`）纳入同步**（服务端 4 处 + App 1 处）
   - `services/sync-tables.js`：白名单新增 `checkup_report: { mode: 'upsert', label: '检查报告' }`。
   - `db.js`：SCHEMA 的 `checkup_report` 加 `updated_at`；`tableCols` 迁移项加 `checkup_report: { updated_at: null }`；
     `migrateDb()` 末尾回填 `UPDATE … SET updated_at = COALESCE(NULLIF(created_at,''), datetime('now'))`。
     老库 ALTER 补出来的列没有默认值，不回填就永远挑不到增量。
   - `routes/checkup.js`：两处 `INSERT INTO checkup_report` 显式写 `updated_at = datetime('now')`。
   - `services/sync.js`：push 的 delete 分支对 `checkup_report` 先查 `file_path` 再删行，并新增
     `_deleteReportFile()`（先 `pathGuard.isAllowed` 再 unlink，失败只 `log.warn`），避免手机删报告后 NAS 留孤儿文件；
     客户端 upsert 不能自造路径（`pathGuard.PATH_COLUMNS` 已含 `checkup_report: ['file_path']`）。
   - 服务端真验：重启后日志 `[迁移] 添加列 updated_at → checkup_report` + `完成: 共迁移 1 个字段`；
     `GET /sync/state` 的 `sync_tables` 已含该项；`GET /sync/pull?since=1970-01-01 00:00:00` 返回 13 行报告，
     `updated_at` 已回填成 `created_at`。
   - App（`ui/CheckupPlan.kt`）：新增 `cacheReports()`（服务端返回的报告行写进 `sync_row`）、
     `cachedReports()`（按 `checkup_id + checkup_type` 回读、按 `createdAt` 倒序）、`readReports()`（在线优先 +
     失败回落缓存并返回 `(rows, isOffline)`）；顶部提示条「离线：报告列表来自本地缓存（新传的报告要联网才看得到，
     点开文件同样需要联网）」。
   - 快路径：离线冷启动时 13 个报告请求逐个超时会拖到两分钟，所以排期一旦失败（`loadError != null`）就直接
     用缓存并置 `reportsOffline`，不再等 13 次超时。
   - 真验：在线进产检页 `sync_row` 141 → **152**（11 条报告行落本地），截图 `r61-08`；停服务端 + 冷启动，
     约 20s 出提示条（`r61-12`），滚到 NT 卡报告区仍显示「报告 (4)」（`r61-14`）；服务端起回后再冷启动，提示条消失（`r61-15`）。
   - **仍欠**（第 70 轮已补）：报告「文件上传」本身还是走业务接口（要联网），没进 outbox；~~离线传报告仍会直接报错~~
     ——第 70 轮改为「断网先存手机 + 联网自动补传」，详见下方第 70 轮小节。
2. **深色品牌粉统一**（`theme/Palette.kt`）
   - 死值表新增：`#E879A0` / `#FF9EC0` / `#E8A0BF` / `#F8A4C8` / `#F06292` / `#E06A78` → 主色 `#C9567E` 或浅端 `#E58AAE`；
     渐变停点 `#FFB6CF → #C9567E`、`#F48CB0 → #B04E74`。
   - 动机是实拍出来的：统一前清单页 hero 卡是一块发亮的淡粉，白字 `2/64` 糊在上面（`r61-21`）；改成暗调三段后
     同一张卡白字读得清（`r61-23`）。产检页进度条 / 推荐条 / 「标记完成」按钮同步变同一支玫红（`r61-25`）。
3. **outbox 三段验证 + 补拍**（第 60 轮欠的两条）
   - 离线写：停服务端 → 记录页体重 `58.4` → `outbox` 1 条 `pending`、`base_updated_at=2026-12-16 04:46:36`；
     设置页实拍到「待上传 1 条 / 冲突 0 / 失败 0」+ 顶部「连接超时…」（`r61-05`），补上第 60 轮只留 UI dump 的画面。
   - 息屏 / 后台：`HOME` + 息屏（`mWakefulness=Asleep`，进程仍在），13:46 / 13:47 两次读库仍是同一条 `pending`。
   - 低内存回收：`am kill com.xiaoke799.pregnancyjournal` → 进程消失，读库仍是同一条 `op_id`（`r61-afterkill.db`）。
   - 起回服务端 + 冷启动：自动同步 `applied:1 conflicts:0`，`outbox` 0；回读 `weight=58.4`、`updated_at=05:51:05`；
     随后用「清空这一项」清掉测试数据并同步，回读 `weight=null`、`outbox` 0 条。
4. **日记 `content_truncated` 提示（结论：App 侧没有触发路径）**
   - 网页端列表走 `GET /diary/entries`，服务端 `_truncatePreview` 会给 `content_truncated`；App 日记列表直接读
     本地 `sync_row` 的全量行（正文完整），不走那种预览接口，所以这个提示在 App 里既不需要、也不会出现。
5. **「网页端没有」的澄清**：清单改名 / 删整张指的是 **NAS 网页端 UI 没有入口**（`ChecklistView.vue` 只有
   `updateItem` / `deleteItem`），服务端 `PUT/DELETE /checklists/:id` 是有的；App 的这份能力属有意多出。

本轮截图：`r61-05-pending.png`（待上传 1 条）、`r61-07-synced.png`、`r61-08-checkup-online.png`、
`r61-12-offline-tip.png`（离线提示条）、`r61-14-offline-nt.png`（离线仍见「报告 (4)」）、`r61-15-online.png`、
`r61-19-cleared.png`（清空测试体重）、`r61-21` / `r61-23`（统一前 / 后清单 hero）、`r61-24` / `r61-25` / `r61-26`（深色三屏）。
编译：`.\gradlew.bat :app:assembleDebug --console=plain` 两次通过（29s / 5s），`adb install -r` 装机正常。

1. **统计页不就地改数**：编辑 / 删除跳回记录页，与网页端一致（不是缺口，写在这里免得误判）。
2. **相册视频封面**：服务端正路已在第 58 轮用真 ffmpeg（`PJ_FFMPEG`）验通（480×360 JPEG、字段回读、
   App 冷启动复用）；仍欠的是**生产 NAS 上装 ffmpeg 后的同一轮验收**，以及 `saveToDownloads` 的
   MediaStore 写失败分支（没造出失败场景）。
3. **设置页「软件日志」**：`GET /logs`、`/logs/stats`、`DELETE /logs` 全部挂 `requireAdmin`，设备令牌 `is_admin`
   恒为 `'false'`，生产必 403；`.verify` 里能读是 dev 放行，属假象。要接就得放宽服务端鉴权，不动。
4. **设置页「一键恢复」不上手机**：恢复码管理面（`GET/POST /restore-code`、`reset`）是 `requireBrowserUser`，
   设备令牌拿不到，手机连「有没有设过恢复码」都查不了。
5. **推送渠道只读状态**：手机端只显示状态 + 测试发送 + 重试，不做渠道配置（网页端才有）。
6. 首页 core-grid 5 卡定稿、记录页窄屏（<375px）两列退化、计划弹窗「记到 MM-DD」文案、断网记录卡本地兜底、
   清单空分组不提示、宫缩手动补记三段弹窗、`dataZoom` inside 触屏可发现性 —— 这些是
   与网页端「有意 / 待拍板」的差异，逐条列在下方未决事项。（「导出备份指定目录」已在第 59 轮补齐；
   「清单改名 / 删整张」经第 60 轮核对，网页端 UI 没有入口，App 属有意多出，不是缺口。）

### 未决事项（需拍板）

- ~~`checkup_report` 是否纳入同步~~：第 61 轮已落地（元数据 + 本地缓存 + 离线回落）；**报告文件本体**第 70 轮
  以「本地文件队列 + 联网补传」落地（不进 outbox，同步协议 v1 不传文件流；四表结构不变）。
  **相册图片 / 视频**第 77 轮照相册这套队列落地（`filesDir/pending-photos`，页顶「待上传 N 个」可立即上传 / 丢弃）；
  **日记插图**第 78 轮落地（`filesDir/pending-diary-images`，正文先放占位 `pj-pending://`，
  日记页顶「待补传插图 N 张」可立即上传 / 丢弃，联网自动补传后回填真地址）。
- 16KB 页对齐弹窗要不要在手机上做（网页端有）。
- ~~日记 `content_truncated` 是否给用户提示~~：第 61 轮核查，App 列表读本地 `sync_row` 全量行，没有该接口的触发路径。
- 清单「改名 / 删整张」：App 有、网页端没有入口（已核 `ChecklistView.vue`），属有意多出，是否保留等你定。
- 「一键恢复」是否上手机：第 61 轮据用户意见**不做**（服务端 `requireBrowserUser` 挡着设备令牌）。
- ~~深色品牌粉是否统一成 `#C9567E`~~：第 61 轮已落地（`#C9567E` + `#E58AAE` 两值）。
- 首页 `core-grid` 是否固定 5 卡。
- 记录页窄屏（<375px）是否退化成两列。
- 计划弹窗是否保留「记到 MM-DD」文案。
- 断网时记录卡是否给本地兜底提示。
- 清单空分组是否提示。
- 宫缩手动补记是否做三段弹窗。
- `dataZoom` inside 在触屏上的可发现性（是否加提示）。
- 导出备份到自选目录：手机上是否也要「另存到网盘挂载点」的快捷入口（已能选任意已授权目录，第 59 轮）。

## 第 63 轮（2026-12-16）：真 NAS 组网同步端到端实测（拉 108 行 / 推体重 60.5）

用户手动在 NAS 的「手机客户端」页勾同意、开外网访问通道（端口 7801 监听、给出一次性配对码）之后，这一轮把
「安卓端 ↔ 真机 NAS」的同步真跑了一遍。链路走的是组网地址 `100.64.9.91:7801`（真 NAS `ceshi`）。

1. **配对**：设置页 → 连接 → 两条地址改成真 NAS（`192.168.1.131:7801` / `100.64.9.91:7801`）→ 配对页填
   `http://100.64.9.91:7801` + 6 位配对码 `754327` → 配对成功回首页，App 拿到 NAS 签发的设备令牌（`r64-01-pair.png`）。
2. **拉（NAS → 手机）**：先删 App 私有库（保留令牌）造「全新客户端」，再同步一次：
   `sync_row` 落地 **108 行** —— `checklist_item` 89、`pregnancy_photo` 7、`prenatal_checkup` 5、`daily_record` 3、
   `checkup_report` 1、`diary_entry` 1、`dose_plan` 1、`pregnancy` 1；`meta.server_time = 2026-12-16 08:09:15`。
   页面同时长出 NAS 的真实档案：首页「产后第 5 天 · 12-12 分娩 · 顺产」+ 今日用药「优甲乐 08:00 空腹」（`r64-10-home.png`）、
   清单 `7/89`（`r64-13-checklist.png`）、相册「2 张照片 · 5 段视频」（缩略图是真从 NAS 拉下来的二进制，`r64-12-album.png`）、
   产检 `1/15` 带 NAS 的计划日（`r64-14-checkup.png`）。
3. **推（手机 → NAS）**：记录页给 2026-12-16 写体重 `60.5` → 自动同步「上传 1 条 · 拉取 1 条」（`r64-09-synced.png`）→
   服务端落 `daily_record dr-531cfd78-5cd7-45e2-87a9-6aaba63d6bb3`，`server_updated_at = 2026-12-16 08:10:12`、
   `weight: 60.5`，本地 `outbox` 归 0、冲突不新增。回读记录页仍是 `60.5 kg`（`r64-11-records.png`）。
4. **路径澄清**：这一轮的 100.x 可达是「模拟器经宿主机 NAT 复用宿主机已入网的 `P16Pro`（100.64.7.5）」，
   App 内置 tsnet 仍未参与（`pjts.aar` 只有 `arm64-v8a`）。真手机出门仍需 arm64 真机或手机另装 Tailscale。
5. **遗留缺陷（下一轮修）**：NAS 上挂着一条幽灵冲突 `9478cc21-85f7-…`（`server_exists=false`、`server_payload=null`、
   `changed_fields=[]`，行属于旧 dev 数据集 `698ba9f4…`），设置页点「用手机版本」没有任何反应；
   `SyncEngine.resolveConflict` 把异常吞在 `runCatching` 里。要做的是（a）失败必须给文案（b）`server_exists=false`
   且本机已无该行时自动丢弃，不再挂在待处理里。

6. **Android 8.0 兼容性实测（顺带验的）**：`minSdk = 26`，在 API 26（Android 8.0，x86_64，Pixel 2 AVD）上装 debug 包并跑通
   配对 → 拉 → 写 → 推：配对码配对成功，首页显示「25周4天 · 预产期 2027-03-27」，记录页写体重 `58.2`，
   服务端 `dr-9f861772…` 回读 `weight: 58.2`、`updated_at 08:29:51`，同步卡「上传 0 条 · 拉取 1 条、待上传 0 / 冲突 0 / 失败 0」。
   两点限制要记住：**(a)** 正式包只带 `arm64-v8a` 原生库，在非 arm64 设备上连装都装不上
   （API 26 x86_64 直接 `INSTALL_FAILED_NO_MATCHING_ABIS`，12+ 的系统才放宽成「能装但库加载失败」）；
   **(b)** 这轮 8.0 的验证包是临时剔掉原生库重签的（仅为绕过 ABI 门槛），所以那台机器上「内置组网」不可用，
   与 arm64 真机行为不同。Android 7.x 及以下装不了。

本轮截图：`r64-01-pair.png`（配对成功）、`r64-07-pull.png` / `r64-09-synced.png`（同步卡）、`r64-08-write.png`（写体重）、
`r64-10-home.png` / `r64-11-records.png` / `r64-12-album.png` / `r64-13-checklist.png` / `r64-14-checkup.png`（NAS 数据落页面）、
`r65-01-api26-home.png`（Android 8.0 首屏）、`r65-06-api26-sync.png`（8.0 同步卡）。

## 第 64 轮（2026-12-16）：冲突页从「点了没反应」修成能用（失效冲突自动清理 + 失败原因就地显示）

上一轮在真 NAS 上留了一条点不动的冲突：`9478cc21…`（`daily_record / dr-9f861772…`，`server_exists = false`、
`server_payload = null`、`changed_fields = []`，`client_payload` 还属于早就清掉的旧数据集 `698ba9f4…`）。
点「用手机版本」什么都不会发生，`冲突 1 条` 永远挂着 —— 因为服务端 `resolveConflict('client')` 会拿这份
旧 payload 去 `_applyUpsert`，外键/字段校验直接 500，而 App 只用 Toast 闪一下，用户看不到原因。

两处改动：

1. **失效冲突自动清理**（`SyncEngine.refreshConflicts`）：拉完冲突列表逐条判 `isOrphanConflict` ——
   `server_exists = false` 且 `client_is_delete = false` 且本机 `sync_row` 里查不到这行（两侧都没数据可合），
   就调一次 `api.resolveConflict(id, 'server')`。`'server'` 这种解决方式**不动任何业务数据**，只把服务器那条
   标成已处理，所以既不会把旧数据写回 NAS，也不会让数字永远挂着。手机删掉行的那种冲突（`client_is_delete = true`）不在此列。
2. **失败原因留在卡片上**（`MeScreen.ConflictItem`）：两个按钮的失败文案改成红色 `bodySmall`
   「没处理成功：<原因>」就地挂在卡片下方，不再只靠一闪而过的 Toast；成功仍走原来的 `refreshConflicts + runSync`。

真机验证（`emulator-5554` + 真 NAS 组网地址 `100.64.9.91:7801`）：

- 装新包冷启动自动同步后，本地 `conflict` 表**0 行**，设置页「待上传 0 / 冲突 0 / 失败 0」（`r66-01-sync-zero.png`）。
- 再点一次「立即同步」仍是 0（`r66-02-sync-again.png`）——说明是 NAS 上那条被标成已处理，不是本地把数字藏起来。
- 回归（Android 8.0 / API 26 模拟器装同一版包）：记录页体重 `58.2 → 58.3`，服务端 `dr-9f861772…` 回读
  `weight = 58.3`、`updated_at 09:00:31`（`r66-04-api26-write.png`）。

**没跑到**：可处理冲突（两侧都有数据）点「用手机版本 / 保留 NAS 版本」的成功链路这轮没复验（手上没有可造的可处理冲突）；
新加的「没处理成功：…」红字也没拍到实图 —— 失效冲突被自动清掉后，没有一条会失败的冲突可点。
（这两条在第 65 轮补上了，见下节。）

## 第 65 轮（2026-12-16）：在模拟器上真造冲突 → 补验「选手机版本」与失败红字，并修掉「网页端先解决 → 手机卡住不走」

第 64 轮把「失效冲突」清掉了，但**可处理冲突**（两侧都改了同一行）在真 NAS 上一时造不出来，两条验证只能写 Not run。
这轮改用本机 dev 服务端（`7802` / tcp_shim `38471`，库 `STORAGE_DIR = .verify\nas-r46`）+ Android 8.0 模拟器
`emulator-5556`（API 26 / x86_64，装的是剥库重签的 `r65-noabi.apk`）来造：能造，而且真造出来了。

**造冲突的两个前提（都是踩出来的）**

1. 服务端是 `sql.js` 内存库 + 整库快照落盘（`db.js` 里 `db.export()` → `saveDbAsync`），`PRAGMA journal_mode=WAL`
   只是 SCHEMA 文本。所以**直接往 `.verify\nas-r46\pregnancyjournal.db` 插 `sync_conflict` 行无效**——下一次落盘就把整库覆盖掉
   （实测插了两次，两秒内都消失）。造冲突必须走 API。
2. 网关（`38471`）带上 `X-Trim-Userid` / `X-Trim-Username` / `X-Trim-Isadmin` + `Origin`/`Referer` 就是 `auth_source=gateway`，
   可以直接调业务路由。于是用 `POST /api/v1/daily-records` 扮演「家人在这台 NAS 的网页端改了同一条」。

**具体手法**：网关把今日体重改到 61.0 → App「立即同步」拉到 61（本地 base 变新）→ 精确断 App 出网
（`adb root` 后 `iptables -I OUTPUT -m owner --uid-owner 10077 -j DROP`；这台 API 26 镜像上 `svc wifi/data disable`、
`cmd connectivity airplane-mode` 都不生效）→ 在 App 里把体重改成 60.2（outbox 留一条 `pending`，`base_updated_at` 落在旧时间）
→ 网关再把服务端改成 61.5 → 删规则恢复网络 → App「立即同步」→ 服务端判 base 与服务端版本不符，生成一条**可处理**冲突
（手机 60.2 / NAS 61.5，`changed_fields = [weight]`）。

**成功链路（已实拍）**：设置页冲突卡显示「冲突字段：weight / 手机：体重=60.2… / NAS：体重=61.5…」+ 两个按钮
（`r67-07-conflict-card.png`）→ 点「用手机版本」→ 服务端 `sync_conflict da3175b7-…` 写 `resolution = client`、
`resolved_at 09:18:58`，`daily_record dr-9f861772-…` 变 `weight 60.2`、`updated_at 09:18:58`，卡片消失（`r67-08-resolved.png`）。

**失败链路（已实拍）**：再造一轮（手机 62.4 / NAS 63 → 冲突 `88d06679-…`），先用网关
`POST /api/v1/sync/conflicts/:id/resolve {"resolution":"server"}` 扮演「网页端已经处理过」，再在 App 点「用手机版本」→
卡片下方出现红字「**没处理成功：该冲突已处理过**」（`r67-10-fail-text.png`），正是第 64 轮加的那行文案。

**由此暴露一个新缺陷并已修**：网页端先解决之后，App 的 outbox 那条 op 还停在 `state = 'conflict'`，`hasPending` 会让
pull 永远跳过这一行，而冲突卡又因服务器列表已无该条而消失 —— 结果手机停在 62.4、NAS 63.0，**两端长期不一致，且没有任何提示**。

- `SyncStore.conflictOps()`：返回 `state = 'conflict'` 的 op 三元组 `(table, rowId, base_updated_at)`。
- `SyncEngine.refreshConflicts`：若某条冲突 op 的 `(table, rowId)` 不在服务器「未解决」列表里（说明网页端已处理完），
  就 `dropOpsFor(table, rowId)` 放行该行，并把 `META_SINCE` 回退到这些 op 里最小的 `base_updated_at`
  （pull 用 `updated_at >= since`，回退只会多拉、按 id 去重，不会写坏）。

**修复后实测**（`BUILD SUCCESSFUL`，再剥库重签装 5556）：旧卡死态被放行（outbox 0 / conflict 0）；再造一轮
（手机 64 / NAS 65 @ `09:28:53`，冲突 `d536c5d5-…`），网关 `resolve('server')` 后在 App 点「立即同步」：
outbox 0、conflict 0；**但这一次记录页仍是 64**——`refreshConflicts` 在 pull 之后执行，回退的游标要等下一次同步才生效。
**再点一次同步**「拉取 1 条」→ 记录页 `65 kg`（同步卡「上传 0 / 拉取 1 / 冲突 0 / 失败 0」，`r67-14-pulled-65.png`），
本地库 `sync_row 154 / outbox 0 / conflict 0`。两端一致。

**真 NAS 回归**：新包装 `emulator-5554`（组网地址 `100.64.9.91:7801`），冷启动后 `sync_row 109 / outbox 0 / conflict 0`，
首页/记录页数据正常，无回归。

**遗留**：①「保留 NAS 版本」这个按钮本轮没在 App 上点过（第 65 轮的成功链路只点了「用手机版本」）；
② 回退游标后要用户**再点一次同步**才追平，还没有做成「检测到网页端已解决就自动补拉一次」；
③ 造冲突用的 `adb root` + 临时 `iptables` 规则是测试手段，本轮已删规则、`adb unroot`、`airplane_mode_on` 复位为 0。

本轮截图：`r67-02-client-61.png`（网关改 61 后 App 拉到 61）、`r67-04-offline-write.png` / `r67-05-offline.png`（断网写 59.6）、
`r67-06-conflict-1.png`（同步卡「冲突 1 条」首现）、`r67-07-conflict-card.png`（冲突卡两侧字段与两按钮）、
`r67-08-resolved.png`（点「用手机版本」后卡片消失）、`r67-09-conflict-2.png`（第二轮 62.4 / 63）、
`r67-10-fail-text.png`（红字「没处理成功：该冲突已处理过」）、`r67-14-pulled-65.png`（第二次同步后 65 kg）。

## 第 66 轮（2026-12-16）：把「网页端已处理」后的追平压进一次同步，并首次点通「保留 NAS 版本」

第 65 轮的收尾留了两件事：① 网页端先处理掉冲突后，App 要**再点一次同步**才追平（第一次 pull 时游标已越过那行）；
②「保留 NAS 版本」这个按钮从来没在 App 上点过。这一轮都补上了，而且在补②的时候又挖出同源的第二个洞。

三处改动（都在 `sync/SyncEngine.kt`，无服务端改动）：

1. **`refreshConflicts()` 改成返回 `Boolean`**：表示「因为发现网页端已经处理掉了，所以把增量游标退了回去」。
   只要退了游标，本轮 pull 的结果就是过期的。
2. **`runSync` 里发现上面这种情况就自己补拉一轮**（`pulled += pullAll()`，随后再刷一次冲突列表）。
   于是用户只需点一次「立即同步」（或冷启动自动同步一次），两端就一致，不用再点第二次。只补一轮，不做循环重试。
3. **`resolveConflict(id, "server")` 退游标**：点「保留 NAS 版本」时，服务器那一行的 `updated_at` 早就被增量游标越过了，
   光把本地 op 放行是拉不到它的 —— 手机上会一直显示自己那版（65），NAS 上却是 69，用户会以为按钮没生效。
   现在按冲突里带的 `server_updated_at` 把游标退回去，紧接着的 `runSync` 就能把 NAS 那版拉下来。
   抽了个 `rewindSince(ts)` 小函数，两处共用。

模拟器实测（`emulator-5556` / Android 8.0 / dev 服务端 `7802`+`38471`，造冲突手法同第 65 轮：网关扮演网页端 + `iptables` 精确断网）：

- **一次同步追平**：造冲突（手机 64.5 / NAS 67.5，`r68-02-conflict.png`）→ 网关 `resolve('server')` 扮演「网页端已处理」→
  **只冷启动一次**（一次 runSync）→ 记录页直接是 `67.5 kg`（`r68-03-autopull.png`），本地 `outbox 0 / conflict 0`。
  改前这个位置会停在 64.5、要再点一次同步。
- **「保留 NAS 版本」首次点通**：再造一轮（手机 65 / NAS 69，`r68-05-conflict-card.png`）→ 点「保留 NAS 版本」→
  冲突卡消失、服务端 `weight` 保持 `69.0`（`updated_at 09:46:54` 未被改写）、`sync_conflict` 已 `resolved`；
  手机记录页变成 `69 kg`（`r68-06-kept-nas.png`），`outbox 0 / conflict 0`。改前点完按钮手机仍是 65。
- **真 NAS 回归**：新包装 `emulator-5554`（组网 `100.64.9.91:7801`），冷启动后 `sync_row 109 / outbox 0 / conflict 0`，无回归。
- 编译 `BUILD SUCCESSFUL`（8s）；8.0 用剥库重签包 `r65-noabi.apk` 安装。

**遗留**：自动补拉只做一轮（若那一轮里又冒出新的「网页端已处理」，要等下次同步）；`resolveConflict` 里退游标是按
`server_updated_at` 算的，极端情况下（同一行在冲突期间又被网页端改过两次）可能多拉一次，但不会写坏数据（按 id upsert）。

本轮截图：`r68-02-conflict.png`（冲突卡 64.5 / 67.5）、`r68-03-autopull.png`（一次同步后 67.5）、
`r68-05-conflict-card.png`（冲突卡 65 / 69 + 两个按钮）、`r68-06-kept-nas.png`（点「保留 NAS 版本」后 69）。

### 补充：自动同步到底在什么时候跑（2026-12-16 下午实测）

代码里的自动同步有三个触发点，都不是「手动点」：① 冷启动进前台先 `runSync()` 一次；② 本地任何写操作（
`repo.onLocalWrite`）立刻 `requestSync()`，写完自动上传；③ 前台期间每 3 分钟 `requestSync()` 补拉一次
（`AppRoot.kt` 的 `LaunchedEffect` + `delay(180_000L)`）。离线时都是安静失败，改动留在 outbox。

实测（5556 / dev 服务端，全程不点「立即同步」）：

- **自动拉**：网关把今日体重改成 `70.5`（`updated_at 09:54:51`）→ 完全不碰 App → 等 200 秒回读本地库，
  `sync_row` 里今日已是 `70.5`，记录页也显示 `70.5 kg`，`outbox 0 / conflict 0`。
- **自动推**：记录页体重弹窗改成 `68.2` → 点保存后 12 秒读服务端，`weight 68.2 @09:59:49`，本地 `outbox 0`。

**边界**：只在 App 进程活着且在前台/前台切后台未回收时跑，杀进程后不会自己醒（没有 WorkManager / 前台服务 /
定时唤醒）；`息屏` 情况第 61 轮验过 outbox 不丢，但息屏期间不主动拉；冲突不会自动替用户选，仍进设置页冲突卡。

### 补充：组网（Tailscale）线路复测（2026-12-16 上行 10:0x）

5554（`Pixel_10_Pro_XL`）一直配对的是真 NAS 的组网地址 `http://100.64.9.91:7801`（局域网备用
`http://192.168.1.131:7801`）。这次在模拟器上直接看线路与真跑一轮：

- 设置页「当前线路」显示 **组网 · 100.64.9.91:7801**，「现在这条网」是 `蜂窝数据 · 直接走组网`；
- 「测试两条线路」：局域网 `192.168.1.131:7801 · 66ms`、组网 `100.64.9.91:7801 · 29ms`，两条都通；
- 「立即同步」返回 `上传 0 条 · 拉取 0 条`，无失败、无冲突（上次同步时间正常刷新）；
- 真写一条走组网：记录页今日体重 60.5 → **60.6**，同步卡变 `上传 1 条 · 拉取 1 条`、`待上传 0 / 冲突 0 / 失败 0`，
  本地 `sync_row 109 / outbox 0`；测完再把体重**改回 60.5**（同样 `上传 1 条`，outbox 归零），数据恢复原值。

**说明**：这条通道不是 App 内置 tsnet（x86_64 模拟器加载不了 arm64 的 `.so`，卡片也写「当前设备不支持」），
而是模拟器复用宿主机已入网的 Tailscale 节点 `P16Pro`（100.64.7.5）走 100.x 网段，所以「组网线路可用」在模拟器上能真验。

## 第 67 轮（2026-12-16）：内置 tsnet 在 arm64 真机上真正入网（不装外部 Tailscale）

目标：App 自带的 `tsnet`（`app/libs/pjts.aar`）在 Android 11+ 真机上登录并连到 NAS，出门也能同步。
本轮在 Mi 11（`c21ca956` / M2011K2C / Android 14 / arm64-v8a）上端到端跑通，改的是 Go 侧
`tailscale-embed/` 与 Kotlin 侧 `net/Tailnet.kt`，服务端、同步协议、鉴权一律未动。

**三个坑与对应改动**

1. **`netlinkrib: permission denied`（首次直接 SIGABRT）**：Android 11+ 不给普通应用走 `netlink`，
   `net.Interfaces()` 必失败。改用官方钩子 `netmon.RegisterInterfaceGetter` 注册替代实现。
2. **没有任何网卡 → `SetNetworkUp(false)` → `tsnet.Up: context deadline exceeded`**：日志里
   `link state: interfaces.State{ifs={} v4=false}`。Kotlin 侧用 `ConnectivityManager.allNetworks` +
   `getLinkProperties` 收集网卡与地址（过滤 `100.*` / `fe80` / `::1`），序列化后调新导出的
   `pjts.Pjts.setInterfaces(json)`；Go 侧 `android_ifaces.go` 解析成 `netmon.Interface{Interface, AltAddrs}`。
   装后日志立即出现 `wlan0 / 192.168.1.127/24`、`magicsock: home is now derp-17 (lax)`、`up ok: status connected`。
3. **`srv.Listen("127.0.0.1:0")` 不是本地 SOCKS**（那是 tailnet 上的监听，端口恒为 0）；官方
   `srv.Loopback()` 的 SOCKS 要用户名密码，`java.net.Proxy` 带不了认证。于是 Go 侧自写一个无认证
   SOCKS5（`net.Listen("tcp","127.0.0.1:0")` + 手工握手 + `srv.Dial` + 双向 `io.Copy`），
   `SocksAddr()` 返回真实端口，并加 `probe()` 启动即打 `100.64.9.91:7801` 自检。

顺带修掉 `panic: no safe place found to store log state`（Android 无 `/tmp`、无 `$HOME/.cache`）：
`pjts.Start()` 里先建 `logs/`、`tmp/` 并设 `TS_LOGS_DIR` / `TMPDIR`，同时把 tsnet 内部日志落到
`files/tailnet/tsnet.log`——这是本轮排障最有效的入口。

**构建**：`gomobile bind -target=android/arm64 -androidapi 26` 必须在 `cwd=tailscale-embed`、
`GOPROXY=off`、`GOSUMDB=off`、**`GOFLAGS=-mod=readonly`** 下跑，14–30 秒出 `pjts-new.aar`（约 15.3MB）；
用 `-mod=mod` 会卡在 `go list -deps` 40–50 分钟。产物 `Copy-Item` 到 `app/libs/pjts.aar` 后
`.\gradlew.bat :app:assembleDebug --console=plain` 通过，`adb -s c21ca956 install -r` 覆盖安装正常。

**真机证据（全程没有外部 Tailscale 客户端）**

- `files/tailnet/tsnet.log`：`up ok: status connected`、`magicsock: home is now derp-17 (lax)`、
  持续 `netcheck report udp=true … derp=10`、`socks probe to NAS ok via 127.0.0.1:<port>`；
- 设置页「测试两条线路」：**组网 100.64.9.91:7801 · 644ms**、局域网 · 2548ms；
- 关闭直连条件确认：手机 `ping 100.64.9.91` 仍是 **100% 丢包**，但 `POST /sync/push` 能过，
  说明请求只能从内置 SOCKS 出去；
- **真写回读**：记录页今日体重 `60.5 → 60.7` → 本地 `sync_row` 的 `server_updated_at` 变成
  `2026-12-16 13:55:22`（服务端返回的更新时间），`outbox 0 / conflict 0`，记录页显示 `60.7 kg`；
  再点「立即同步」得「上传 0 条 · 拉取 0 条」，`线路慢 局域网 1040ms`（该线路文案是 App 对
  `lan_base` 的标签，真机上 `lan_base` 被填成 100.x 时同样走代理，不影响结果）。

**已知限制**

- 真机 prefs 的 `base_url / lan_base / tailnet_base` 目前都是 `http://100.64.9.91:7801`（测试态），
  回家的正常态应改回 `192.168.1.131:7801` + `100.64.9.91:7801` 双地址；
- `libgojni.so` 只打进 `arm64-v8a`（`.aar` 也含 x86_64），Android 8/9 与 32 位机型未验；
- tsnet 在 Wi-Fi 换网后会重跑 `netcheck`（日志里成片的 report 属正常现象），换网瞬间的同步会慢几秒。

**Not run**：老系统（Android 8.0）内置组网、32 位机型、长时间（小时级）驻留外网后的 DERP 切换、
复用同一把 auth key 重登（本轮的 key 已消耗）。

## 第 68 轮（2026-12-16）：线路名按地址判 + 组网连上自动补同步（真机冷启动复验）

上一轮 tsnet 通了，但真机设置页露了两个「看起来像 bug」的现象，这轮都收掉：

1. **线路名会叫错**。`Endpoints.describe()` 原来先看槽位：地址填在 `lan_base` 槽位就叫「局域网」。
   真机上 `lan_base` 被填成 `100.64.9.91`（组网地址），于是设置页「当前线路 · 局域网」、
   logcat 里也全是 `线路慢 局域网 1040ms` —— 实际走的是内置组网 SOCKS。
   改成**地址形态优先**：`100.64/10` 与 `*.ts.net` 一律判「组网」；组网槽位里放私有地址（出口 NAT 的部署）
   仍按槽位判「组网」，不会两条都叫局域网。
2. **服务端把 100.x 报进 `lan` 列表时会把 `lan_base` 写坏**。`Endpoints.absorb()` 现在按形态分流：
   `lan` 里是 100.x 就落到 `tailnet_base`，并把已经被写坏的 `lan_base` 清掉。否则每条请求都先撞一次
   注定失败的直连超时（约 3 秒）再退回代理。
3. **冷启动那张「同步失败」红字**。App 启动立刻 `runSync()`，而 tsnet 要 8–30 秒才握手完，
   第一批请求必定 `连接超时：局域网和组网都没连上`。新增 `Tailnet.onConnected` 回调：
   后台每 2 秒查一次 status，`connected` 就补一次 `requestSync()`（`AppContainer` 里接线），
   登录失败 / error 状态则不补。

**真机验证（Mi 11 `c21ca956`，Android 14，无外部 Tailscale 客户端）**

- 设置页「当前线路」：`局域网 · 100.64.9.91:7801` → **`组网 · 100.64.9.91:7801`**；
  「局域网」行下新增一句提示「局域网那条填的是组网地址（100.x），连不上时会自动退回组网」。
- 冷启动（`am force-stop` → 启动 → 50 秒不碰手机）logcat：
  `tsnet connected, 补一次同步`（启动后 8 秒）→ 首次仍 `SocketTimeoutException`（DERP 还在建）
  → 紧接着 `线路慢 组网 1685ms` 成功；设置页同步卡自己变回
  「上次同步 12-16 22:03 · 上传 0 条 · 拉取 0 条」，`待上传 / 冲突 / 失败` 全 0，红字消失。
- 写读回归：今日体重 `60.7 → 60.8`，本地 `server_updated_at` 变 `14:07:05`、`outbox 0`；
  再改回 `60.7`，`server_updated_at 14:07:35`、`outbox 0 / conflict 0`，数据恢复原值。
- 模拟器 `emulator-5554`（x86_64）覆盖安装、冷启动正常，首页产后态渲染无异常（深色）。

**本轮改动文件**：`net/Endpoints.kt`（`describe` / `absorb` / 新增 `isRemoteAddress`）、
`net/Tailnet.kt`（`onConnected` + `watchUp()` 轮询）、`ui/MeScreen.kt`（连接卡提示、测试两条线路按形态命名、重复地址去重）、
`data/AppContainer.kt`（连上后补同步）。

**Not run**：Android 8.0 与 32 位机型的内置组网；小时级驻留后 DERP 切换；`lan` 列表里同时有真局域网与 100.x 的混合场景（服务端当前只报一条）。

## 第 69 轮（2026-12-16）：把「组网同步」做成自己能恢复的闭环（换网跟手 / 掉线自愈 / 恢复即补同步）

第 68 轮之后，组网只在「冷启动等它连上」这一条路上是通的：手机换 Wi-Fi、开飞行模式、坐地铁断一阵，
tsnet 不会自己跟着变，只能重启 App。这轮按源码事实重做了一层「健康 + 自愈」：

1. **网卡快照跟着系统网络走**。Android 上 netmon 走轮询（`netmon_polling.go` 的 build tag 含 `android`，
   每 10 秒问一次接口），所以网卡变化最多 10 秒生效，且 `net.Interfaces()` 在 untrusted_app 下永远失败。
   `ConnectivityManager` 的网络回调里现在会重推网卡（`Tailnet.refreshInterfaces`）并调
   `netmon.UpdateLastKnownDefaultRouteInterface(ifName)` 告诉它默认路由走谁；5 秒节流，断网/连上也各推一次。
2. **自己探自己**。tsnet 连上不等于「能到 NAS」——DERP 刚连上时数据面还在建，第一批请求必定超时。
   新增 `pjts` 内的健康巡检：直接走自己的无认证 SOCKS 端口去连 `100.64.9.91:7801`（`probeOnce`），
   正常时 30 秒一次，已经探不通就 5 秒一次。
3. **状态机显式化**：`idle / starting / running / needs_login / connected / degraded / error`。
   连续 2 次探不通 → `degraded`（设置页文案变「网络抖动：探不通 NAS，正在自动重连」），
   一探通就回 `connected`；连续 8 次（约 40 秒）仍不通 → `restart()` 重建 tsnet（保留 stateDir，端口不变）。
4. **恢复即补同步**。`Tailnet.watchUp()` 从「最多轮询 120 次」改成常驻：任何一次变成 `connected`
   （含 `degraded → connected` 和自愈重建后）都回调 `onConnected` → `requestSync()`；
   网络回调另外在组网模式下延迟 8 秒（给 tsnet 重连时间）补一次，纯局域网则立即补。
5. **SOCKS 端口不再漂移**。listener 只在首次 `Start()` 建、`Stop()` 才关，重启 tsnet 时只换后端 srv，
   设置页显示的 `127.0.0.1:3711x` 不再每次变一个。

**真机验证（Mi 11 `c21ca956`，Android 14，arm64，手机没装 Tailscale 客户端，蜂窝数据关闭 = 断 Wi-Fi 即彻底断网）**

| 时刻（设备本地） | 动作 / 现象 |
| --- | --- |
| 22:30:08 | 冷启动：`socks listener ready at 127.0.0.1:37111`、`ifaces refreshed (count=2)`（`wlan0 192.168.1.127/24` + `rmnet_data1` IPv6） |
| 22:30:16 / 22:30:23 | `up ok: status connected` / `magicsock: home is now derp-17 (lax)` |
| 22:30:17–22:30:37 | 首探失败（握手太早，预期）→ 同步走组网成功：`线路慢 组网 3799ms / 1023ms / 7218ms` |
| 22:31:48 | `svc wifi disable` → `ifaces refreshed (count=2)`（网卡快照重推） |
| 22:32:02 / 22:32:15 | `probe failed (1)` / `probe failed (2)` → 状态 `degraded`，设置页组网卡显示「网络抖动：探不通 NAS，正在自动重连（本地代理 127.0.0.1:37111）」（截图 `r74-02`） |
| 22:32:25–22:32:28 | `svc wifi enable` → `ifaces refreshed` → `derp-17 connected` → `probe recovered, back to connected` → logcat `tsnet connected (was 'degraded'), 补一次同步` |
| 22:32:36 | 自愈后自动补同步成功：`线路慢 组网 3472ms` |
| 22:35:0x–22:35:20 | 第二次断/恢复复现：`svc wifi disable` → 组网卡降级 → `svc wifi enable` → 25 秒内 `tsnet connected (was 'degraded')` |
| 22:36 | 设置页同步卡「上次同步 12-16 22:36 · 上传 0 条 · 拉取 0 条」，`待上传 0 / 冲突 0 / 失败 0`（截图 `r74-04`） |

**写读回归（断网恢复之后，走组网真写回服务端）**：今日体重 `60.7 → 60.9`，本地 `server_updated_at`
变 `2026-12-16 14:38:30`；再改回 `60.7`，`server_updated_at 14:38:55`，`outbox 0 / conflict 0`（截图 `r75-record-607`）。

**模拟器**：`emulator-5554`（x86_64）覆盖安装本轮的 `app-debug.apk`、冷启动正常，首页产后态渲染无异常
（截图 `r75-emu-home`）。x86 上没有 arm64 的 `libgojni.so`，`pjts.Pjts.<clinit>` 抛 `UnsatisfiedLinkError`
被 `Tailnet.start` 的兜底接住，只落一条 W 级日志、同步照旧走直连——这是预期行为，不是新问题。

**本轮改动文件**：`tailscale-embed/pjts.go`（重写：`healthLoop` / `restart` / `upLoop(gen)` / `probeOnce` /
`SetProbeAddr` / `ProbeNow` / listener 复用）、`tailscale-embed/android_ifaces.go`（RWMutex 快照替换、
`InterfaceCount`、`SetDefaultRoute`、getter 回退）、`net/Tailnet.kt`（`refreshInterfaces` / `defaultIfaceName` /
`probeAddrOf` / 常驻 `watchUp` / `probeNow`）、`data/AppContainer.kt`（`onNetworkChanged` 节流重推网卡与补同步、
`onLost` 也推网卡）、`ui/TailnetCard.kt`（`degraded` 文案）；重新 `gomobile bind` 出 AAR（`.verify/pjts-new.aar`
15,344,517 字节）覆盖 `app/libs/pjts.aar`，旧版备份在 `.verify/pjts-old.aar`。

**Not run**：连续 8 次探不通触发的 `restart()` 重建路径（本轮两次断网都在 40 秒内恢复，只走到 `degraded`）；
带推送中（outbox 非 0）恰好断网的自愈；小时级驻留后 DERP 换区；Android 8.0 / 32 位机型的自愈路径；
真机上「网络从 Wi-Fi 切到蜂窝再切回」的完整切换（本机蜂窝数据是关的，等价于彻底断网）。

## 第 70 轮（2026-12-16）：产检报告「断网先存手机、联网自动补传」

前 69 轮里 15 个模块的页面和写操作都对齐了，但产检报告上传还有个真实缺口：断网时点「📎 上传」，选完文件
直接弹失败，用户白选一次。同步协议 v1 只同步 `sync_row` 的 JSON 行、不走文件流，所以这轮在业务层补一条
**文件队列**，不新增表（守住四表约束）：

1. **`data/PendingReports.kt`（本轮唯一新文件）**：队列落在 `filesDir/pending-reports/<uuid>/{meta.json,payload.bin}`，
   `list()` 扫目录（坏目录自清）、`enqueue()` 写 meta + payload、`discard()` 删目录、`writeMeta()` 记
   `attempts` / `last_error`、`flush(ctx, api)` 逐份调 `api.checkupReportUpload`，成功即删目录。
   判「没连上 NAS」用 `IOException || ApiException(httpCode == 0)`，命中就**立刻收工**，后面的不再逐份撞超时；
   服务端 4xx（扩展名不对 / 不是真 PDF）不算网络问题，保留并在 UI 写明原因，不静默丢用户文件。
2. **补传触发点**：`SyncEngine` 加 `onSynced` 回调（成功路径 `runCatching` 调用，失败不影响同步结果），
   `AppContainer` 接成 `flushPendingReports()`，与既有的 `Tailnet.onConnected` 并列——**任何一次同步成功都会顺手补传**。
3. **产检页**：新增琥珀色 `PendingReportsCard`（`📤 待上传报告 N 份` / 「立即上传」/ 每份 `文件名 · 大小`、
   `检查单 · 子项 · 上次失败原因` / 「丢弃」），插在离线条之后、当天卡之前，不混进报告瓦片区；
   离线条文案补「在线挑的文件会先存在手机，连上 NAS 自动补传」。

**真机验证（Mi 11 `c21ca956`，Android 14，蜂窝数据关闭 = 断 Wi-Fi 即彻底断网，NAS 走内置组网 `100.64.9.91:7801`）**

| 步骤 | 结果 |
| --- | --- |
| 断网（`svc wifi disable`）上传 `/sdcard/Download/pj-test-report.pdf` 到 NT 卡「NT超声测量」 | logcat `SOCKS server general failure` / `Connect timed out` → `run-as ls files/pending-reports/<id>/` 有 `meta.json` + `payload.bin` → 页面顶部 dump 出「📤 待上传报告 1 份 / 立即上传 / 丢弃」（截图 `r76-02`） |
| 恢复网络（`svc wifi enable`） | 8–45 秒内组网重连 → 同步成功 → 队列目录消失；服务端落行 `2827dcb6…`（`server_updated_at 2026-12-16 14:49:35`、`pj-test-report.pdf`、144630 B、`b80`、`NT超声测量(颈项透明层厚度)`），本地 `outbox 0 / conflict 0` |
| 丢弃分支 | 伪造 `files/pending-reports/<uuid>/`（`discard-test.pdf`）→ 冷启动见横幅（截图 `r76-05`）→ 点「丢弃」→ 目录删除、横幅消失、无服务端行（截图 `r76-06`） |
| 在线态复验 | 修掉「补传后离线条不摘」后重新装机：联网进产检页只剩「已完成产检」，无离线条、无待上传条（截图 `r76-07`）；NT 卡内服务端回写的报告瓦片可见（截图 `r76-08`） |

**本轮改动文件**：新增 `data/PendingReports.kt`；改 `sync/SyncEngine.kt`（`onSynced`）、
`data/AppContainer.kt`（`pendingReportChanges` / `flushPendingReports()` / 接线）、
`ui/CheckupPlan.kt`（上传失败落队列、`PendingReportsCard`、同步时间与补传后重读报告列表、离线条文案）。

**Not run**：服务端 4xx 保留项在真机上的二次展示（只做过代码路径审读）；队列跨重启后的 `attempts`
累加文案（队列项在重启前就被补传清空）；相册 / 日记插图的同类队列（尚未做）。

## 第 71 轮（2026-12-16）：组网同步自己会重试 + 前后台按节拍自动同步

第 69 轮解决了「掉线能自愈」，但冷启动那十几秒仍有洞：tsnet 报 `connected` 时到 NAS 的 WireGuard
路径还没铺好，第一批 HTTP 必撞 `Connect timed out`，用户一进 App就看到红字「连接超时」，
得手动点「立即同步」才恢复。这轮把这条兜住：

1. **网络类失败退避重试**（`sync/SyncEngine.kt`）：`SyncStatus` 加 `retryAttempt / retryMax / retryAt`；
   失败时只有 `ApiException(httpCode == 0) || IOException` 且 `retryAttempt < 3` 才排下一次，
   间隔 **5s / 15s / 45s**（`retryDelaysMs`），成功立即清零并 `retryJob?.cancel()`；
   4xx / 业务拒绝不重试（再试也是一样的结果）。新增 `syncNow()` 给「立即同步」按钮，点一下把计数重新武装。
2. **前后台自动同步**（`data/AppContainer.kt`）：`registerActivityLifecycleCallbacks` 里
   `onActivityStarted` 判断「从后台回到前台且距上次自动同步 > 20s」→ 立刻补一次；
   守护线程 `pj-auto-sync` 每 10s 醒一次，前台间隔 180s、后台 600s 触发 `requestSync()`。
   `ui/AppRoot.kt` 里原来那个 `while(true){ delay(180_000); requestSync() }` 删掉，避免两套节拍打架。
3. **设置页同步卡**（`ui/MeScreen.kt`）：`retryAt != null` 时标题改「网络还没通，正在自动重试」，
   红字下加一行「第 N/3 次自动重试 · X 秒后开始（无网时三次用完就停，下次进前台再试）」，
   `LaunchedEffect(status.retryAt)` 每秒刷新倒计时。SOCKS 代理的原始报错（`SOCKS server general failure`）
   换成「组网通道还没建好（本地代理没通），正在自动重试」——这条是第 72 轮顺手补的。

**真机验证（Mi 11 `c21ca956` / Android 14 / NAS 走内置组网 `100.64.9.91:7801`）**

| 步骤 | 结果 |
| --- | --- |
| 冷启动（Wi-Fi 正常） | `I/Tailnet: tsnet connected (was 'running'), 补一次同步` → 首访 `SocketTimeoutException` → `I/Sync: 网络还没通，5000 ms 后自动重试（第 1/3 次）` → 2 秒后 `I/PjApi: 线路慢 组网 2281ms` 成功，**没有停在红字上** |
| 断网写一条清单（`svc wifi disable` → 清单加 `syncRetry83`） | 本地库 `outbox` 立增 1 条（`checklist_item` / `ci-987d7fbb…`）；设置页 dump 出「网络还没通，正在自动重试 / 第 3/3 次自动重试 · 43 秒后开始」（截图 `r83-01`） |
| 恢复网络（`svc wifi enable`）后冷启动 | 45 秒内 `outbox` 归零、`conflict 0`，该行 `server_updated_at 2026-12-16 15:54:59`（服务端时间），列表总数 89 → 90 → 删掉测试项后回到 89 |
| 删除分支 | 长按行尾 `✕` 删除 → 本地行消失、`outbox` 归零（删除 op 服务端已接受），清单总数回到 89 |

**改动文件**：`sync/SyncEngine.kt`（`retryAttempt/retryMax/retryAt`、`retryDelaysMs`、`syncNow()`、SOCKS 文案）、
`data/AppContainer.kt`（`foreground/lastAutoSync`、`watchLifecycle()`、`startAutoSync()`）、`ui/AppRoot.kt`、
`ui/MeScreen.kt`（倒计时）。

**Not run**：后台 600s 节拍的真机长跑证据（只验了前台 180s 与回前台即同步）；
三次重试用完之后的下一次前台自动补齐（靠回前台触发，未单独造场景）。

## 第 72 轮（2026-12-16）：内置组网从「只有 arm64」扩到四个 ABI —— Android 8.0+ 所有机型

老问题：`app/libs/pjts.aar` 里只有 `jni/arm64-v8a/libgojni.so`，32 位（armeabi-v7a）、x86、x86_64 机型
`System.loadLibrary` 抛 `UnsatisfiedLinkError`，`Tailnet.start` 捕获后退回直连 —— 等于「te 组网」只在
2020 年后的 64 位 ARM 手机上可用。这轮把库补齐，并顺手解决包体膨胀：

1. **四 ABI 重新 bind**（`gomobile bind -target=android/arm,android/arm64,android/386,android/amd64`，
   `tailscale-embed/` 的 Go 代码不含架构相关逻辑，无需改动）→ `pjts-all.aar` 62,071,200 B，
   内含 `armeabi-v7a 38.2MB / arm64-v8a 43.8MB / x86 38.7MB / x86_64 45.4MB`（未压缩）。
   坑：`gomobile` 自己跑的 `go mod tidy` 用的是默认 `GOPROXY=https://proxy.golang.org`（国内 8 秒超时），
   必须先 `GOPROXY=https://goproxy.cn,direct` + `GOSUMDB=off` + `GOFLAGS=-mod=mod`，且 `Path` 里同时有
   `%USERPROFILE%\go\bin`（gobind）与 Go 安装目录的 `bin`（go），否则不是卡住就是报 `gobind was not found`。
   单 ABI 44s，四 ABI 3m06s。
2. **按 ABI 拆包**（`app/build.gradle.kts`）：四个 ABI 的 `.so` 合在一个包里会 170MB+，改用
   `splits.abi { include(4 个); isUniversalApk = false }`，同时**删掉 `defaultConfig.ndk.abiFilters`**
   —— Gradle 明确禁止「abiFilters 与 splits 同时出现」（第一次编译就是这条报错）。
   产出 4 个包：`arm64-v8a 39.0MB / armeabi-v7a 36.6MB / x86_64 40.6MB / x86 36.8MB`。
3. **文案**：`net/Tailnet.kt` 缺库提示与 `ui/TailnetCard.kt` 都改成「已覆盖 arm64-v8a / armeabi-v7a / x86 / x86_64，Android 8.0 及以上」。

**真机 / 模拟器验证**

| 设备 | 结果 |
| --- | --- |
| Mi 11 `c21ca956`（arm64 / Android 14）装 `app-arm64-v8a-debug.apk` | 冷启动 `tsnet connected` → 首访超时 → 自动重试 → `线路慢 组网 2281ms` 成功；设置页「上传 0 条 · 拉取 0 条 / 待上传 0」（截图 `r83-05`） |
| `emulator-5556`（**API 26 / Android 8.0 / x86_64**）装 `app-x86_64-debug.apk` | 打开内置组网开关后 `I/GoLog: tsnet starting with hostname "孕程记-Android SDK built for x86_64"`、`LocalBackend state is NeedsLogin; running StartLoginInteractive` —— **库加载成功并真的起来了**，只差授权码（这台模拟器没填）；没有 `UnsatisfiedLinkError`、没有「架构没有内置组网库」提示 |
| `emulator-5554`（API 35 / x86_64）装同包 | `tsnet starting` / `ifaces refreshed` 正常，首页、清单、设置全部可用（截图 `r83-04`） |
| `emulator-5556` 写清单 `srvCheck83` → dev 服务端（`10.0.2.2:7802`，库 `.verify/nas-r46`） | 本地 `outbox` 归零；**服务端库直接回读**同一行：`ci-fadb3508…`、`checklist_id 90b7438d…`、`name srvCheck83`、`category ''`、`is_custom 1`、`sort_order 15`、`created_at/updated_at 2026-12-16 16:01:21` 与手机侧逐字段一致 |

**改动文件**：`app/build.gradle.kts`（splits + 去掉 abiFilters）、`app/libs/pjts.aar`（四 ABI 替换单 ABI）、
`net/Tailnet.kt`、`ui/TailnetCard.kt`（文案）、`sync/SyncEngine.kt`（SOCKS 报错换人话）。
旧单 ABI 包备份在 `.verify/pjts-arm64only.aar`，四 ABI 原始产物在 `.verify/pjts-all.aar`。

**Not run**：32 位真机 / armeabi-v7a 与 x86 的运行验证（本机只装了 x86_64 系统镜像，没有 32 位镜像可起）；
真 NAS 上的写入「网页端 API 回读」（设备令牌不便复用，改用「push 接受 + 服务端时间戳」与 dev 服务端库直读作为证据）。

## 第 73 轮（2026-12-17）：32 位 x86 真跑通了 + 重试节奏跟着组网握手走

上一轮把四个 ABI 都编出来了，但 32 位只做过「编译 + 包里有没有 .so」的静态检查。这轮补上运行时：

1. **装了 32 位系统镜像**：`sdkmanager --install system-images;android-26;default;x86`，
   建 AVD `api26x86`（Android 8.0 / x86 32 位），`adb -s emulator-5570` 启动，`primaryCpuAbi=x86`
   —— 是货真价实的 32 位进程，不是 64 位系统跑 32 位库。
2. **静态核对四 ABI 的 ELF 头**（`.verify/<round>-elf.py`）：`armeabi-v7a` machine=40、`arm64-v8a` 183、
   `x86` 3、`x86_64` 62；四个分包各自只带自己那一份 `libgojni.so`（x86 包 19.3MB 压缩前 38.7MB）。
3. **32 位机型上组网库能起来**：装 `app-x86-debug.apk` 后打开组网开关，日志
   `I/Tailnet: tsnet starting, socks=127.0.0.1:57702` → `I/GoLog: tsnet starting with hostname "孕程记-Android SDK built for x86"`
   → `LocalBackend state is NeedsLogin`。没有 `UnsatisfiedLinkError`，没有「架构没有内置组网库」。
   这台模拟器没填授权码，所以停在 NeedsLogin（授权码只有一份、已经用在真机上）。
4. **32 位机型写数据真落到服务端**：在 `emulator-5570` 用新配对码重新配对 dev 服务端（`10.0.2.2:7802`）→
   首次拉取 `sync_row 155` 行（清单 90 / 日记 26 / 记录 10 / 相册 6 …）→ 清单里加 `x86Check73` →
   本地 `outbox` 归零 → 服务端库 `.verify/nas-r46` 回读到同一行
   `ci-e21e9d54-4adb-4827-8028-da19d951e402`（`name x86Check73`、`sort_order 16`、
   `created_at/updated_at 2026-12-16 16:21:14`），与服务端时间戳逐字段一致。
   顺带发现：把另一台设备的 `shared_prefs/pj_prefs.xml` 直接拷过来是**不行**的 ——
   令牌/签名密钥是 AndroidKeyStore 加密的，换台机器解不开（日志 `PjSecret: 凭据解密失败`），
   会静默退回配对页。这是设计如此（凭据不跟备份走），不是 bug。
5. **重试节奏改成自适应**（`sync/SyncEngine.kt`）：
   - 组网开着但还没 `connected` 时用 `10s / 30s / 75s`（`retryDelaysSlowMs`），
     不再用 `5/15/45` —— 真机实测切蜂窝冷启动时 tsnet 握手要 10–30 秒，前三档会全撞在
     「SOCKS server general failure」上，看着像「三次都没通」。
   - 并发失败不再互相顶档：已经排上一次重试（`retryJob` 还活着）时，后到的失败只更新红字，
     不取消已有那一档、也不把 `retryAttempt` 往上顶（以前两路并发失败会把 10 秒那档直接跳掉）。
6. **后台节拍按「有没有欠传」分档**（`data/AppContainer.kt`）：`pending > 0` 时后台从 10 分钟收到 2 分钟，
   出门记的一条不会揣在兜里等十分钟。
7. **缺库文案带机型信息**（`net/Tailnet.kt` + `abiHint()`）：读 `Build.SUPPORTED_ABIS` 显示成
   「这个 CPU 架构（arm64-v8a/armeabi-v7a）没有内置组网库…」，32 位系统上 arm64 机型也不会误判。
8. **真机地址回到生产口径**：`c21ca956` 的 `lan_base` 从测试时留下的 `100.64.9.91` 改回 `192.168.1.131:7801`，
   `last_good_base` 清空；重启后 `线路切换 → 局域网 http://192.168.1.131:7801`，设置页
   「上次同步 12-17 00:30 / 上传 0 条 · 拉取 0 条 / 待上传 0 / 冲突 0 / 失败 0」，
   组网卡「已连接（本地代理 127.0.0.1:41803）」（截图 `r73-04-real-sync-ok.png`）。

**验证证据**

| 设备 / 场景 | 结果 |
| --- | --- |
| `emulator-5570`（API 26 / Android 8.0 / **x86 32 位**）装 `app-x86-debug.apk` | 首页正常渲染（截图 `r73-01-x86-home.png`）；组网库 `tsnet starting` → `NeedsLogin`，无 `UnsatisfiedLinkError` |
| 同上，配对 dev 服务端后 | 首拉 155 行 `sync_row`；清单加 `x86Check73` → `outbox 0` → 服务端库同 id 同行同时间戳（截图 `r73-02-x86-checklist.png`） |
| Mi 11 `c21ca956`（arm64 / Android 14），局域网线路 | `线路切换 → 局域网 192.168.1.131:7801`；设置页同步卡全 0、组网「已连接」 |
| 同上，关 Wi-Fi 冷启动 | `I/Sync: 网络还没通，10000 ms 后自动重试（第 1/3 次）`，10 秒后 `30000`，再后 `75000` —— 自适应节奏生效；并发失败没再出现第二档跳级 |
| 同上，恢复 Wi-Fi | `ifaces refreshed` → `tsnet connected (was 'running')` → 补一次同步，无红字残留 |

**改动文件**：`sync/SyncEngine.kt`（慢节奏数组 + 并发去重 + 引入 `Tailnet`）、
`data/AppContainer.kt`（`pending > 0` 时后台 120s）、`net/Tailnet.kt`（`abiHint()` 与三处 catch 文案）。
测试数据已清：dev 服务端 `.verify/nas-r46` 里 `x86Check73` / `srvCheck83` 两行已删（清单回 89 条），
本地库快照同步清理。

**Not run**
- **armeabi-v7a 运行时**：`sdkmanager --list` 里 API 26+ 只有 `arm64-v8a` 的 ARM 镜像，没有 32 位 ARM 镜像可起；
  这台机器也没有 32 位 ARM 真机。所以 armeabi-v7a 目前只有「ELF 头 = ARM(40) + 分包内含该 .so + gomobile 绑定成功」的静态证据。
- **出门（只在组网线路）的端到端同步**：真机插的 SIM 只有 IMS、没有数据网（`Active default network: none`，
  蜂窝侧只有 IPv6 的 `rmnet_data1`），关 Wi-Fi 后连公网都不通，组网自然起不来（`tsnet` 停在握手），
  所以「外网只靠内置组网拉数据」这条没能在本轮造出真实网络条件。家里 Wi-Fi 下组网是连上的（`已连接`），
  局域网线路优先且同步正常。
- 真 NAS 上的「网页端 API 回读」仍缺可用的 `pj_/sk_` 明文凭据（prefs 里是 Keystore 密文），
  本轮证据用「push 接受 + 服务端库逐字段回读」替代。

## 第 74 轮（2026-12-17）：断网写入 → 自动重试 → 双端冲突 → 冲突页解决，整条链路真跑 + 一条测试教训

这一轮不再改 UI，专攻「同步这件事在真断网、真有第二个人改同一行时还站得住吗」，全程在 Android 8.0
（`emulator-5556`，API 26 / x86_64）上跑，服务端是本地 dev 实例（`7802` 设备端口 / `38471` 网关），
读回一律走**网关业务 API**（`GET /checklists/:id`、`GET /sync/conflicts`），不是猜库。

**1. 断网写入 + 自适应重试（outbox 非 0 时断网，第 73 轮遗留的 Not run 项）**

`adb root` 后 `svc wifi disable` + `svc data disable`（`shell` 身份关不掉，必须 root），确认 `ip route` 为空、
`ping 10.0.2.2` 不通；然后在清单页点「身份证」→ 本地 `outbox` 立刻多一条
`checklist_item … upsert base=2026-12-16 16:47:03 state=pending`。同步退避日志：

```
16:43:59 I/Sync  网络还没通，5000 ms 后自动重试（第 1/3 次）
16:44:04 I/PjApi 线路失败 局域网 http://192.168.1.190:7802 · ConnectException
16:44:32 I/Sync  网络还没通，15000 ms 后自动重试（第 2/3 次）
16:44:47 I/PjApi 当前走蜂窝数据，局域网排到最后（先试组网）
16:44:50 I/PjApi 回到 Wi-Fi/以太网，下次请求优先试局域网
```

也就是：断网期间 op 一直留在 outbox（没丢、没被并发顶档），网络一回来自动补推。

**2. 造真冲突（网页端改同一行）**

网关上 `PUT /api/v1/checklists/items/:id`（带 `X-Trim-Userid/Username/Isadmin`，就是网页端走的那条路）
把同一行 `is_checked` 改回 1、`updated_at` 推到 `16:48:19`，而手机这版 `base_updated_at` 是 `16:47:03`。
恢复网络后 push 回执：

```
[00:48:28] [同步] 客户端提交完成 {"applied":0,"conflicts":1,"duplicates":0,"rejected":0}
```

本地 `outbox` 那条变 `state=conflict`（`error=服务器上已有更新的版本`），`conflict` 表落一条
`base=2026-12-16 16:47:03 / server=2026-12-16 16:48:19`，设置页同步卡「冲突 1」，并出现
「待处理冲突（1）· 待产清单条目 · 冲突字段：is_checked · 手机：is_checked=0 / NAS：is_checked=1」
（截图 `r74-03-conflict.png`、`r74-04-conflict-detail.png`）。

**3. 冲突页解决 → 两端一致**

点「用手机版本」后回读：`GET /checklists/90b7438d…` 里该行 `is_checked=0 / updated_at=2026-12-16 16:54:27`，
`GET /sync/conflicts` 未解决数 0（截图 `r74-05-conflict-resolved.png`）。随后把该行按测试前的原值
（勾选=1）用同一条 API 改回去，手机重启后 pull 到 `is_checked=1 / server_updated_at=16:56:55`，
`outbox 0 / conflict 0` —— 测试数据已还原，两端同一份。

**4. 一条测试教训（写进 LESSONS 级的事实）**

服务端 `db.js` 用的是 **sql.js（整库常驻内存 + 定时/脏标记落盘）**，不是直连 SQLite 文件。
所以「用 python 直接 `UPDATE` 服务端 `.db` 文件来假装网页端改了一行」是**无效**的：进程看不到这次修改，
push 时比对的仍是它内存里的旧 `updated_at`，于是判成 `applied` 并把自己的值写回去（本轮前两次就是这么被
"和平覆盖"的）。要造网页端写入，只能走网关业务 API（`38471` + `X-Trim-*`），或重启服务端让它重新读盘。

**5. 回归（配对 / 同步 / 冲突之外）**

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0，x86_64） | 装最新 `app-x86_64-debug.apk`：首页 / 清单 / 设置全正常；断网写→重试→补推、冲突→解决全跑通 |
| `emulator-5554`（API 37 / x86_64 / Pixel_10_Pro_XL） | 装同包：设置页同步卡「上次同步 12-16 16:55，上传 0 · 拉取 0，待上传 0 / 冲突 0 / 失败 0」（`r74-06-5554-sync.png`） |
| Mi 11 `c21ca956`（arm64 / Android 14） | 重启后「上次同步 12-17 00:56，全 0」，组网「已连接（本地代理 127.0.0.1:40143）」（`r74-07-real-sync.png`） |

**6. armeabi-v7a 运行时：确认是环境缺口，不是代码问题**

`sdkmanager --list` 全量扫过：32 位 ARM（`armeabi-v7a`）系统镜像**最高只到 `android-25`（Android 7.1）**，
API 26+ 只发 `arm64-v8a`；本工程 `minSdk 26`，装不进 Android 7.1 的镜像，这台机器也没有 32 位 ARM 真机。
所以 armeabi-v7a 仍只有静态证据（ELF `machine=40` 的 `libgojni.so` 已打进 `app-armeabi-v7a-debug.apk`）。

**Not run**
- armeabi-v7a 运行时（原因同上：无 API 26+ 的 32 位 ARM 镜像 / 无 32 位 ARM 真机）。
- 「只走组网出门」端到端（真机 SIM 无数据网，关 Wi-Fi 后公网都不通，第 73 轮已记录）。
- 三次重试用完（3/3）后「下次进前台再补」的独立场景（本轮只看到第 1/2 档升级）。
- 连续 8 次探不通触发 `restart()` 重建组网（未单独造场景）。

## 第 75 轮（2026-12-17）：用药方案 + 产后月子，两条写路径的增 / 改 / 删逐字段回读 + 一条脚本教训

15 个模块在表里都已标「已对齐」，所以本轮不再画界面，专挑两个「写操作多、枚举多、口径细」的模块，
在 Android 8.0（`emulator-5556`）上把**新增 / 修改 / 删除**全跑一遍，并且每条都走
「UI 写入 → push applied → 网关 API 回读逐字段比对」；改完的数据全部清理回原状。

**1. 先读真源再动手（`frontend/src/views/DosePlanView.vue` / `PostpartumView.vue`）**

逐条比对 App 的 `ui/DosePlanScreen.kt`、`ui/PostpartumScreen.kt`：字段集、校验文案
（「请填名称」「开始日期不能晚于结束日期」「开始孕周不能大于结束孕周」「每周指定至少要勾一天」）、
预设模板（优甲乐 / 叶酸 / 钙片 / 铁剂 / DHA）、枚举（恶露量 少中多、颜色 鲜红/暗红/褐色/淡黄/白色、
乳房 正常/胀痛/皲裂/红肿、分娩方式 顺产/剖宫产/其他）、两段式删除确认、「已满 42 天」边界、
区间口径（体温 30–45、体重 20–300、睡眠 0–24、疼痛 0–10、备注 ≤500）**全部一致**，
本轮没有需要改代码的缺口 —— 产出以实测证据 + 一条方法论为主。

**2. 用药方案：四条写操作全跑通（含打卡口径联动）**

路径：首页「💊 今日用药 / 补充 · 管理 ›」→ 用药页 → `+ 添加` → 预设「钙片」→ 时间点 20:00 + 加一个
再改成 08:00 → 频率「每周指定」勾 一/三/五 → 起止孕周 20/36 → 备注 `r75-verify` → 保存。

- **新增**回读：`name 钙片 / dosage 600mg / reminder_times ["08:00","20:00"] / frequency weekdays /
  weekdays [1,3,5] / start_week 20 / end_week 36 / note r75-verify / is_enabled 1 / updated_at 17:46:05`；
  本地 `sync_row` 立刻出现 `dose_plan dp-1c40faa7…`，outbox 随即清空（自动同步已推）。
- **停用**（点卡片开关）→ 回读 `is_enabled 0 / updated_at 17:46:22`；首页「今日用药」从 `0/2` 变 `0/1`
  —— 停用方案不再进当日清单，与网页 `DoseTodayCard` 同口径。
- **编辑**（剂量 600mg → 650mg）→ 回读 `650mg / updated_at 17:47:13`。
- **删除**（确认框「删除『钙片』？它的打卡记录也会一起删除。」）→ 服务端 `dose-plans` 只剩叶酸 1 条，
  重启 App 后本地 `sync_row` 里 `dose_plan` 也只剩叶酸，`outbox 0 / conflict 0`。

**3. 产后月子：分娩信息 + 每日恢复的 增 / 改 / 删**

- **分娩信息写入**：月子页「先记下宝宝哪天出生」→ 日期弹窗选 `2026-12-14`（`PjDatePopup`，`max=今天`）
  → 分娩方式「顺产」→ 保存。网关 `GET /postpartum/summary` 回读
  `delivery_date 2026-12-14 / delivery_type 顺产 / day_index 4 / days_left 38 / phase confinement`。
- **新增今日恢复**：恶露量「中」、颜色「暗红」、伤口疼痛 5、乳房「胀痛」、体温 36.9、体重 59.2、睡眠 7、
  心情 😊、备注 `r75pp` → 保存后回读新行 `pp-4ec63c70…`：字段逐项一致（`wound_pain 0 → 5` 是下一步改的），
  `created_at 17:49:55`，页面提示「已保存 2026-12-16 · 17:49」。
- **修改同一天**：点「最近 7 条」里那条回填表单 → 疼痛滑块拖到 5、乳房改「胀痛」、备注追加 `-u` →
  「更新今天的记录」→ 回读 `wound_pain 5 / breast_condition 胀痛 / note r75pp-u / updated_at 17:50:58`，
  `id` 不变（同日覆盖语义与 `PUT /postpartum/records/:date` 一致）。
- **删除**：同一位置两段式确认（第一下变红「再点一次确认删除」）→ 回读 `records` 只剩 12-14 那条、
  `today_record null / record_count 1`；本地重启后 `postpartum_record` 也只剩 12-14，`outbox 0 / conflict 0`。

**4. 一条脚本教训（本轮踩到，已写进 LESSONS）**

本轮一度以为「分娩日期只写到了服务端、本地 `pregnancy.delivery_date` 还是 null，同步丢了」——
真相是**自写的 `.verify/<round>-inspect.py` 里把库路径写死成了第一份快照 `r75-5556.db`**，argv 传进去的新快照
根本没被读，于是每次都在打印旧数据。用 `row_id` 精确查 + `md5sum` 比对设备库与本机拷贝（`379d6a99…` 一致）后，
本地行其实是 `delivery_date 2026-12-14 / server_updated_at 2026-12-16 17:49:02`，App 冷启动后首页
「月子 · 产后第 3 天 · 还有 39 天」和 5554/真机上的分娩信息也都对得上。**结论：判「同步丢数据」之前，
先怀疑自己的读取脚本，再用第二条独立查询交叉验证。**

附带一条环境事实：`emulator-5556` 的系统日期是 `2026-12-16`，宿主机/服务端是 `2026-12-17`，
所以同一份分娩日期在 App 里显示「产后第 3 天」、在服务端 summary 里是 `day_index 4`——离线优先必然按设备本地
日期算，不是 bug；真机日期正确时两端一致（真机 `c21ca956` 与 5554 均显示「产后第 6 / 5 天」）。

**5. 回归（本轮改动未动代码，编译器只做确认）**

`.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 3s`（35 tasks up-to-date，
四个 ABI 包时间戳仍是 `2026/12/17 0:29:30`），`adb install -r` 到 `emulator-5554` 与 Mi 11 `c21ca956` 均 Success。

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0，x86_64） | 用药方案 4 条写操作 + 月子 3 条写操作逐字段回读一致；收尾 `outbox 0 / conflict 0`（`r75-10…16`、`r75-19…26`） |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | 首页产后态「产后第 5 天 · 12-12 分娩 · 顺产」、月子页 hero 12% / 42 天（`r75-29-5554-home.png`、`r75-30-5554-dose.png`、`r75-32-5554-pp.png`） |
| Mi 11 `c21ca956`（arm64 / Android 14） | 首页「产后第 6 天 · 12-12 分娩 · 顺产」；设置页「上次同步 12-17 01:59，上传 0 · 拉取 0，待上传 0 / 冲突 0 / 失败 0」，组网「已连接（127.0.0.1:37099）」（`r75-33-real-home.png`、`r75-34-real-sync.png`） |

**Not run**
- 月子「补记历史日期（非今天）」的独立场景：本轮 create 用的是「今天」，历史日期只走到「点最近一条回填再改」。
- 月子删除后的服务端删除留痕（`deletions` 里是否有该 `postpartum_record`）未单独查 `GET /sync/pull` 的 deletions 段。
- 用药方案「每周指定」跨周日的当日清单相位（只在 `weekdays [1,3,5]` 的当天看过 `0/2 → 0/1`）。

## 第 76 轮（2026-12-17）：补上第 75 轮三条欠账——月子「补记历史日期」、删除留痕、用药「每周指定」相位

本轮没有改代码（上一轮两个模块的代码与真源逐条比对无缺口），选题直接取第 75 轮自己写下的三条 Not run，
把它们在三台设备 + 真服务端上逐条跑成证据。

**1. 月子「补记历史日期」：增 / 改 / 删全跑，逐字段回读**

`emulator-5556`（设备日期 2026-12-16，分娩日 2026-12-14）→ 首页「月子 · 产后第 3 天」→ 月子页
「今天的恢复」右侧日期框（`2026-12-16`）→ 弹出 Compose 日期弹窗，**12-13 及更早置灰、12-17 及更晚置灰**
（`min = 分娩日`、`max = 今天`，与网页端 `<input type=date :min :max>` 同口径）→ 选 `2026-12-15` →
卡片标题从「今天的恢复」变「补记 / 修改」，日期框变 `2026-12-15` 并出现「回到今天」，按钮文案变
「补记这天的记录」（`r76-04-pp-pick15.png`）。

- 填 恶露 中 / 暗红 / 疼痛 3 / 乳房 胀痛 / 体重 59.3 / 睡眠 6.5 / 心情 🙂 / 备注 `r76pp-backfill`
  → 保存，页面提示「已保存 2026-12-15 · 18:43」，按钮变「保存这天的记录」，出现「删除这天的记录」，
  「最近 7 条」新增 `2026-12-15 第 2 天`（`r76-07-pp-filled.png`、`r76-08-pp-saved.png`）。
- 服务端回读 `GET /postpartum/records/2026-12-15`：`id pp-c2a26638-788e-4613-bfa7-c6a504065a29`、
  `lochia_amount 中 / lochia_color 暗红 / wound_pain 3 / breast_condition 胀痛 / weight 59.3 /
  sleep_hours 6.5 / mood 4 / note r76pp-backfill / created_at 2026-12-16 18:43:34`，
  **`body_temperature: null`** —— 体温框是空值，网页端同样 `placeholder="36.5"` + `numOrNull()` 存 null，
  不是丢字段（`source: frontend/src/views/PostpartumView.vue` L158、L443）。
- 改：滑块拖到 6、备注追加 `-u` → 保存，提示「已保存 2026-12-15 · 18:44」，「最近 7 条」显示
  `疼痛 6/10`、`r76pp-backfill-u`；服务端回读 `wound_pain 6 / note r76pp-backfill-u /
  updated_at 2026-12-16 18:44:45`，**id 不变**（同日覆盖，与 `PUT /postpartum/records/:date` 语义一致）。
- 删：两段式（第一下变「再点一次确认删除」）→ 删完**自动回到今天**、表单复位（体温回到占位 36.5、
  体重/睡眠/备注清空、按钮回「保存今天的记录」），「最近 7 条」只剩 `2026-12-14`
  （`r76-12-pp-del-confirm.png`、`r76-13-pp-deleted.png`）；服务端 `summary.record_count 1`、
  12-15 查不到。

**2. 删除留痕：`GET /sync/pull` 的 deletions 段（第 75 轮没查的那一段）**

`since=2026-12-16 18:40:00` 拉一次，`deletions` 里正是刚删的那条：
`{"table":"postpartum_record","id":"pp-c2a26638-788e-4613-bfa7-c6a504065a29","deleted_at":"2026-12-16 18:45:09"}`，
`server_time 18:45:15 / epoch 1`。设备库（force-stop 后拷快照 `r76-5556b.db`）里该行已消失、
`outbox 0 / conflict 0`，说明删除是「本地先删 → push → 服务端留痕 → pull 再确认」的闭环，不是只删本地。

**3. 用药「每周指定」的当日相位：今天不在勾选星期就不进今日清单**

用药页「+ 添加」→ 名称 `r76phase`、剂量 `1tab`、频率「每周指定」→ 勾 **二 / 四**（`r76-18-dose-weekdays.png`）
→ 保存。服务端 `GET /dose-plans` 回读 `frequency weekdays / weekdays [2,4] / is_enabled 1 /
id dp-51b0e398-0152-439f-8c2c-13cc29f6ea87`；「我的方案」卡片显示「⏰ 08:00 · 每周 二四」，而
「今日用药 / 补充」仍是 **`0/1`（只有叶酸）**（`r76-19-dose-added.png`）。

按日期打服务端 `GET /dose-today` 的相位，和 App 的「今日」判定完全一致：

| 日期 | 星期 | total | 命中方案 |
| --- | --- | --- | --- |
| 2026-12-15 | 二 | 2 | 叶酸、r76phase |
| 2026-12-16 | 三 | 1 | 叶酸（App 今日卡 `0/1`） |
| 2026-12-17 | 四 | 2 | 叶酸、r76phase |
| 2026-12-18 | 五 | 1 | 叶酸 |

收尾删除该方案（确认框「删除『r76phase』？它的打卡记录也会一起删除。」）→ 服务端 `dose-plans` 只剩叶酸，
12-17 的 `dose-today` 回落到 `total 1`；设备库 `dose_plan` 只剩叶酸，`outbox 0 / conflict 0`
（`r76-20-dose-del-confirm.png`、`r76-21-dose-deleted.png`）。

**4. 回归（本轮无代码改动，只做编译确认 + 双机装机）**

`.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 3s`（35 tasks up-to-date，
四包时间戳仍 `2026/12/17 0:29:30`）；`adb install -r` 到 `emulator-5554`（x86_64 包）与 Mi 11
`c21ca956`（arm64-v8a 包）均 Success。

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0 / x86_64） | 月子补记 12-15 增 / 改 / 删逐字段回读一致 + deletions 段留痕；用药每周指定相位四日期核对；收尾 `outbox 0 / conflict 0`（`r76-04…13`、`r76-18…21`） |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | 冷启动首页「产后第 5 天 · 12-12 分娩 · 顺产」、今日用药 `0/1` 优甲乐（`r76-22-5554-home.png`） |
| Mi 11 `c21ca956`（arm64 / Android 14） | 首页「产后第 6 天」、提醒日期 `12-17`；月子页 hero `14% / 42 天`，日期弹窗下限 `12-12`、上限 `12-17`（`r76-23-real-home.png`、`r76-25-real-datepopup.png`） |

**Not run**
- 用药「每周指定」**跨周日**（今天勾了、明天不勾）的自动切换：本轮按日期直接打服务端核对相位，没在设备上把系统日期跨过周日再重启 App 看。
- 月子补记日期的「早于分娩日 / 晚于今天」被后端再拦一道：App 已用日期弹窗上下限挡住，后端拦截分支没直接构造请求验证。
- 相册图片 / 视频、日记插图断网是否复用第 70 轮文件队列：相册已在第 77 轮落地并真跑，日记插图仍未动。

## 第 77 轮（2026-12-17）：相册「断网先存手机、联网自动补传」——把第 70 轮的报告队列口径铺到照片

**选题**：README 未决清单里挂着「相册图片 / 视频、日记插图断网时仍直接报错，是否复用第 70 轮文件队列」。
相册是 15 个模块里唯一一类**用户一次会挑十几张**的数据，断网时整批报错等于让用户回系统相册重挑一遍，
与「手机随时记录、联网后再合并」的定位冲突。本轮把相册这条补齐（日记插图仍未动，留待拍板）。

**改动**（不新增数据表，四表结构不变；同步协议 v1 仍不传文件流）：

1. 新增 `data/PendingPhotos.kt`：队列落 `filesDir/pending-photos/<uuid>/{meta.json,payload.bin}`，
   与 `PendingReports` 同一套设计（进程被杀、App 重装都不丢）。
   照片元数据（分类 / 日期 / 标签 / 描述 / 孕周 / 媒体类型）整份存进 `meta.json`，
   补传时按原样带上 `media_type / photo_date / note / tags / gestational_week / gestational_day`——
   与用户当时点「上传」那次请求的表单字段完全同一套键名。
2. `AppContainer`：`pendingPhotoChanges` 计数 + `flushPendingPhotos()`，挂进 `sync.onSynced`
   （每次同步成功顺手发照片，和报告文件并排）。首次进队列 / 发完 / 丢弃都 +1，界面据此刷新。
3. `AlbumScreen` 上传弹窗：失败时先分辨「没连上」还是「服务端拒绝」。
   前者（`IOException` / `httpCode == 0`，含组网通道没建好的 SOCKS 错）**先把字节落盘入队**，
   文案从「这几个已留在待传列表」改成「$n 个已先存在手机上，联网后自动补传」；
   后者（4xx，如扩展名不对、sha256 不符）照旧逐张报人话原因，不静默吞掉。
4. `AlbumScreen` 顶部新增 `PendingPhotosCard`（视觉与产检页「待上传报告」同一套）：
   「📤 待上传照片/视频 N 个 · 立即上传 · 丢弃」+ 每条的**原名 / 大小 / 分类 · 日期 · 描述 / 上次失败原因**。
   卡片显示的原名是用户在系统相册里挑的那个名字（实测第一版显示成 `photo.png` 太难认，已改成 `display_name`）。

**真跑证据**（`emulator-5556`，同步到 dev 服务端 `.verify/nas-r46`）：断网（`svc wifi disable; svc data disable`，
`ip route` 空）→ 相册「上传」→ 系统选图器挑 `r77-album-test.png`（201,074 B）→ 标签 `r77off`、
描述 `r77-offline-queue` → 点「上传」：

| 阶段 | 观察 |
| --- | --- |
| 断网入队 | 弹窗关闭，顶部出现「待上传照片/视频 1 个」，`files/pending-photos/` 多一个 uuid 目录（`r77-09`、`r77-10`） |
| 进程重启后 | `am force-stop` + 重装同版本包 + 冷启动，卡片仍在（队列不随进程/安装丢） |
| 恢复网络 | `svc wifi enable; svc data enable`，**没点任何按钮**，25 秒内自动补传：卡片消失、时间线从 3 张变 4 张、`files/pending-photos` 空 |
| 服务端回读 | `GET /photos?pregnancy_id=698ba9f4-…` → `id 1058b7da-…`、`photo_type belly`、`gestational_week 25 / day 4`、`note r77-offline-queue`、`tags r77off`、`created_at 2026-12-16`、`updated_at 2026-12-16 19:48:25`（就是自动补传那一刻） |
| 字节一致 | 源文件与 NAS 落盘 `photos/album/2026/12/682f2b19-….png` 的 sha256 都是 `3104874d627eb743…a7d7f4`、长度都是 201,074 B |
| 失败分支 | 断网状态下点「立即上传」→ 卡片保留并显示「上次失败：连不上服务器：局域网地址和组网地址都不通…」，toast 说「还是连不上 NAS，已继续留在手机上」（`r77-13`） |
| 丢弃 | 点「丢弃」→ 卡片消失、队列目录空、时间线不变（`r77-14`） |
| 收尾 | 服务端 `DELETE /photos/1058b7da-…` → 回读该行消失（7 → 6 条）；手机端自动同步回 3 张、`/sdcard/Pictures` 测试图已删（`r77-15`） |

| 设备 | 回归 |
| --- | --- |
| `emulator-5554`（API 37 / x86_64） | 相册「共 2 张照片 · 5 段视频」、无待上传卡；设置页同步卡「上次同步 12-16 19:51，上传 0 · 拉取 0，待上传 / 冲突 / 失败 全 0」（`r77-16`、`r77-17`） |
| Mi 11 `c21ca956`（arm64-v8a） | 相册「共 2 张照片 · 5 段视频」；设置页「上次同步 12-17 03:53」、全 0，内置组网「已连接（本地代理 127.0.0.1:42603）」（`r77-19`、`r77-20`） |

编译：`.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 13s`（35 tasks: 4 executed / 31 up-to-date）；
按 ABI 挑包装机：5556 & 5554 装 `app-x86_64-debug.apk`、真机装 `app-arm64-v8a-debug.apk`，三台均 `Success`。

**顺带发现（不是本轮改动引入）**：5554 的内置组网现在停在「等待登录 ·
`tsnet.Up: backend: invalid key: API key k5kiyxy2u121CNTRL not valid`」——该机填过的那把 auth key 已被控制面作废
（第 62 轮就记过「单次 key」这条），局域网线路照常可用。要恢复组网需在网页端生成新 key 重填，本轮未动。

**Not run**
- 日记插图（`DiaryEditor` 插图上传）断网仍直接报错，是否照相册这套队列做，待拍板，本轮未动。
- 队列的**服务端明确拒绝分支**（4xx，例如扩展名不在白名单）：只核了代码路径（不入队、逐张报原因），没在设备上真造。
- 大文件（接近 100MB）在队列里反复失败时的耗电/重试节奏未测；相册页「待上传」卡在深色主题下未实拍。
- 5554 的组网登录态（失效 auth key）未修复，只记录了现状。

## 第 78 轮（2026-12-17）：日记插图「断网先存手机 + 正文占位 + 联网回填」

**选题**：第 77 轮末自报「下轮默认接日记插图队列」，本轮按这个口径做（日记配图在手机上很常见，
断网时整篇保存不了等于丢记录，与「手机随时记录、联网合并」的定位直接冲突）。

**与相册 / 报告队列的关键差异**：那两类是**独立数据**，断网时整条不入库、排队等补传即可；
日记插图是**正文的一部分**——用户写日记时图必须当场出现在正文里，否则他以为自己没插上。
所以本轮不是「先别插」，而是**先写占位**：正文里放 `<img src="pj-pending://<队列 id>">`，
渲染层见该 scheme 直接读队列里的本地字节显示、并打「待上传」角标；联网补传成功后
把占位替换成服务端返回的真地址、再推一次；选「丢弃」则把整段 `<img>` 从正文里摘掉。

**改动**（不新增数据表，四表结构不变；同步协议 v1 仍不传文件流）：

1. 新增 `data/PendingDiaryImages.kt`：`PENDING_IMAGE_SCHEME = "pj-pending://"`，队列落
   `filesDir/pending-diary-images/<uuid>/{meta.json,payload.bin}`（与 `PendingPhotos` 同构，进程被杀 / 重装不丢）；
   `flush(ctx, api, repo)` 逐条上传 → `repo.replaceDiaryImagePlaceholder(id, url)`，改写到 0 条（孤儿）时
   不丢队列、只记「正文里还没保存这张图」，网络类错误立刻 `return`（不把后面的条目也拖失败）。
2. `Repository.replaceDiaryImagePlaceholder(placeholderId, url)`：遍历 `diary_entry` 命中含 token 的行 →
   改正文 → 重建 `image_urls`（三种形态都兼容：`JSONObject.NULL` / 空数组 / 普通数组）→ 重新 `enqueueUpsert`；
   `url == null` 时用正则把整段 `<img … src="pj-pending://id" …>` 删掉。
3. `AppContainer`：`flushPendingDiaryImages()` 挂进 `sync.onSynced`（与报告、照片三个 flush 并排）。
4. `DiaryEditor`：抽出 `insertImageBlock(src)`；上传失败先分辨「没连上」还是「服务端拒绝」——
   前者入队 + 插占位块 + toast「网络不通：这张图先存在手机上，联网后自动补传」；
   **保存时 `image_urls` 过滤掉占位**（只放真地址），成功 toast 追加「（N 张图待联网补传）」。
5. `DiaryRich`：`DiaryImages.load` 支持 `pj-pending://`（直接读队列文件）；`DiaryRichImage` 加「待上传」角标。
6. `DiaryScreen`：页头下方新增 `PendingDiaryImagesCard`（「📤 待补传插图 N 张 · 立即上传 · 丢弃」+
   每条原名 · 大小 · 时间或上次失败原因）。

**实测暴露并当场修掉的三处缺陷（重要，都是会长期挂账的）**：

| 现象 | 根因 | 修法 |
| --- | --- | --- |
| `POST /sync/push` 回「第 1 条 image_urls 里有非本应用上传的地址（请先上传再用返回值）：`pj-pending://…`」，op 落 `state='error'`，同步卡长期显示「失败 1 条」 | 服务端对 `image_urls` 有白名单校验（只认本应用上传返回的地址），`content` 不校验 | 保存时 `image_urls` 只放真地址，补传成功后由 repo 追加；占位只留在 `content` 里 |
| 上面那条 error op 一直不清 | `SyncStore.dropPendingOps` 只删 `state='pending'` | 改成 `state IN ('pending','error')`（`conflict` 仍保留），注释写明「同一行有新写入时旧错误 op 不该继续占计数」 |
| 队列卡显示 `image:28` | `uri.lastPathSegment` 是 content provider 的内部 id | 查 `OpenableColumns.DISPLAY_NAME` 取原名（第 77 轮相册踩过同一个坑） |
| 「待上传」角标被块右上角的 × 盖住 | 角标放 `Alignment.TopEnd` | 改 `TopStart` |

**三套真跑证据**（`emulator-5556`，连 dev 服务端 7802 / `.verify/nas-r46`；断网 = `adb root` +
`svc wifi disable; svc data disable`，`ip route` 空、`ping 10.0.2.2` unreachable；
测试图 `.verify/<round>-diary-src.png`，296,805 B，sha256 `D4020A23…FDA94A47`）：

| 分支 | 过程 → 结论 |
| --- | --- |
| A：入队 → 手动补传失败 → 自动补传 | 断网写「r78diary-offline」+ 插图 → 队列目录出现、块内显示本地图 + 「待上传」→ 保存 → 页顶「待补传插图 1 张」→ 断网点「立即上传」→ 卡片保留并显示「上次失败：连不上服务器…」→ **恢复网络后没点按钮**，约 30 秒内自动补传（队列目录空）→ 服务端 `GET /diaries` 回读 `id dy-f255993e-…`、`content=<p>offline-diary-body</p><img src="/api/v1/daily-records/diary/30630616-….png">`、`image_urls=[同上]`、`updated_at 20:47:17`；落盘 `photos/diary/30630616-….png` 296,805 B，sha256 与源文件一致 |
| B：丢弃 | 断网写「r78diary-discard」+ 插图（卡上显示 `r78-diary.png · 290 KB`，证明原名修复生效）→ 保存 → 点「丢弃」→ 卡片消失、队列目录空 → 回读 `content=<p>discard-path-body</p>`（img 已摘除）、`image_urls=[]` |
| C：修复后 clean 路径 | 断网写「r78diary-clean」+ 插图 → 保存 → 恢复网络 35 秒内自动补传 → 回读 `content` 带真 img、`image_urls` 一条真地址、`updated_at 20:53:27`；设备库该行 `server_updated_at` 同值、**无 error op** |
| 收尾 | 用 App 日记页「删除」逐篇删掉三篇（确认框「删除这篇日记？…取消 / 删除」）→ 服务端回到 20 篇、无 r78 残留；设备库 `outbox 0 / conflict 0 / 无 r78 行`（旧 error op 随删除被 `dropPendingOps` 清掉）；两个落盘测试图与 `/sdcard/Pictures/r78-diary.png` 已手动删除 |

修复前的现场快照留在 `.verify/<round>-5556.db`：`outbox: ('diary_entry','dy-f255993e-…','upsert','error')`，
`error` 就是那条 `pj-pending://490f3766-…`（这张快照是本轮「error op 会粘住」的直接证据）。

**回归**（本轮最后一批：装最新包后逐台看）

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0 / x86_64） | 本轮全部真跑（上表），收尾后 outbox / conflict 归零 |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | 日记页 1 篇「2026年9月26日 · 4热t」正常渲染、**无待补传卡**（`r78-17`）；设置页「上次同步 12-16 20:56，上传 0 · 拉取 0，待上传 / 冲突 / 失败 全 0」（`r78-19`） |
| Mi 11 `c21ca956`（arm64-v8a / Android 14） | 日记页「孕15周+2天 · 173 天后预产期」、筛选条与列表正常（`r78-21`）；设置页「上次同步 12-17 04:57」、三项全 0、内置组网卡在位（`r78-22`） |

编译：`.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 11s`；
四 ABI 包同批产出（`app-x86_64/arm64-v8a/x86/armeabi-v7a-debug.apk`，44.4 / 42.8 / 40.5 / 40.3 MB），
5556、5554 装 x86_64 包、真机装 arm64-v8a 包，三台 `Success`。

**代价（已实测确认，写清楚免得以后当 bug）**：占位期间网页端那条日记的图是**裂的**（`src` 指向不存在的 scheme），
补传后自动恢复正常；若用户在手机上写了占位但**没保存日记**，flush 改写到 0 条，队列项会保留并记原因，
不会静默丢字节，但也不会有任何一端看到这张图，需要用户回日记页再插一次。

**Not run**
- 占位期间网页端「图裂」这个窗口期没在网页端实拍，只从 `content` / `image_urls` 回读推断。
- 「写了占位但没保存日记」的孤儿分支只核了代码路径（改写到 0 条、队列保留、记原因），没在设备上真造。
- 队列的服务端 4xx 明确拒绝分支（扩展名白名单等）仍未真造（与第 77 轮同一条欠账）。

## 第 79 轮（2026-12-17）：队列「服务端明确拒绝（4xx）」分支真跑 + 深色待上传卡实拍

**选题**：第 77/78 轮各留了一条同款欠账——队列的 4xx 分支「只核了代码路径，没在设备上真造」。
本轮把它补成证据，顺带补第 77 轮留的「待上传卡在深色下未实拍」。

**怎么造出「选图器能选到、但服务端一定拒收」的文件**（Android 8 的坑，方法留档）：
Android 8 的 MediaScanner **不索引 `.tiff`**（`am broadcast MEDIA_SCANNER_SCAN_FILE` 之后
`content query content://media/external/images/media` 里没有它），所以得用 root 手工插一条媒体行：

```
content insert --uri content://media/external/images/media \
  --bind _data:s:/sdcard/Pictures/r79-test.tiff --bind _display_name:s:r79-test.tiff \
  --bind mime_type:s:image/tiff --bind _size:i:556 --bind date_added:i:1766000000
```

之后系统选图器就能看到 `r79-test.tiff`（显示 `556 B`）。TIFF 源文件用 PowerShell `System.Drawing` 生成
（`.verify/<round>-tiff-source.tiff`，556 B，sha256 `A7AAF1A7…29D2D31`）。
服务端两条拒收口径（已核代码，都在 **mime** 这关命中，与扩展名无关——App 侧 `uploadExt` 把 `image/tiff`
归到 `jpg`，上传名是 `photo.jpg` / `r79-test.jpg`）：
`routes/photo.js` 的 `_isAllowedMedia` 对 `image/tiff` 直接 false（「TIFF 暂不支持…请先转成 JPEG 或 PNG 再上传」）；
`routes/daily-record.js` 的 diary-image `fileFilter` 只许 `image/jpeg|png|webp|heic|heif`，
拒收回 **HTTP 200 + 业务码 1001**（「不支持的图片类型，仅允许 JPEG / PNG / WebP / HEIC」）。

**结果（`emulator-5556`，dev 服务端 7802 / `.verify\nas-r46`）**

| 分支 | 过程 → 结论 |
| --- | --- |
| 相册 4xx | 上传弹窗里选 `r79-test.tiff` → 点「上传」→ 弹窗保留、toast 逐张报原因；`files/pending-photos` **空**（字节没落盘）；服务端 `r74-srv.err.log` 记 `[photo] 拒绝上传: photo.jpg (image/tiff)`（05:44:21、05:47:48 两次） |
| 日记插图 4xx | 编辑器点「图片」选同一个 tiff → toast `不支持的图片类型，仅允许 JPEG / PNG / WebP / HEIC`，**正文没有插入任何块**；`files/pending-diary-images` 空；服务端记 `[daily-record] 日记插图上传失败: 不支持的图片类型…`（05:48:36） |

**实测抓到的真缺陷（本轮唯一代码改动）**：相册 4xx 的旧文案不分情况都说「这几个已留在待传列表，
再点一次「上传」只重试它们」，但 4xx 文件的字节**根本没落盘、队列是空的**（截图 `r79-07` 的文案与
`pending-photos` 空目录自相矛盾，用户照做会一直点一个不存在的重试）。改 `ui/AlbumScreen.kt` 失败分支：

```kotlin
val retryHint = if (queued > 0)
    "这几个已留在待传列表，再点一次「上传」只重试它们；另有 $queued 个已先存在手机上，联网后自动补传"
else
    "这些文件没有被存到手机上（服务端明确拒收），换成 JPEG / PNG 或从下方列表里去掉后再传"
onDone("有 ${failed.size} 个没传上去：${reasons.joinToString("；")}。$retryHint", true)
```

改后 `BUILD SUCCESSFUL in 12s`，5556 重装复跑同一条 tiff → 文案变成
「…这些文件没有被存到手机上（服务端明确拒收），换成 JPEG / PNG 或从下方列表里去掉后再传」（`r79-13`）。
日记侧文案本来只回显服务端原因、没有「留在待传列表」这类误导，未改。

**深色待上传卡实拍**（5556 设置页「外观 → 深色」生效后断网造队列）：

| 屏 | 证据 |
| --- | --- |
| 相册「⬆ 待上传照片/视频 1 个 · 立即上传 / 丢弃」+ `r79-album.png · 290 KB / 照片 · 2026-12-16` | `r79-16`：琥珀卡在深底上正文可读、按钮位置正常 |
| 日记编辑器块内本地图 + 左上「待上传」角标 + toast「网络不通：这张图先存在手机上，联网后自动补传」 | `r79-18` |
| 日记页「📤 待补传插图 1 张 · 立即上传 / 丢弃」+ 说明 + `r79-album.png · 290 KB` | `r79-19` |

恢复网络后**没点任何按钮**，约 35 秒内自动补传：两个队列目录都空；服务端回读
日记 `dy-1b1c4fc5-…` 的 `content=<p>dark-body</p><img src="/api/v1/daily-records/diary/23e3f68f-….png">`、
`image_urls` 一条真地址、`updated_at 21:52:14`；照片 `6b87c5f5-…`（`updated_at 21:52:13`），
落盘 `photos/album/2026/12/0f4395f6-….png` 与 `photos/diary/23e3f68f-….png` **都是 296,805 B、
sha256 `D4020A23…FDA94A47`，与源文件逐字节一致**。

**收尾（两端都核过）**：删这两个测试对象（`DELETE /photos/6b87c5f5-…`、`DELETE /diaries/dy-1b1c4fc5-…`）→
客户端点「立即同步」（12-16 21:55）→ 服务端回到 `diaries 20 / photos 6`，两个落盘文件已随删除清理；
设备库 `diary_entry 26 · r79dark 已消失 · pregnancy_photo 6 · outbox 0 · conflict 0`。
5556 已恢复浅色主题、重新 `ime enable` + `ime set` 回 LatinIME、删掉 `/sdcard/Pictures/r79-*.{tiff,png}`
并清掉手工插的媒体行（`content delete` id 27/28/32/33，媒体库现为空）。

**回归**（装本轮包）

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0 / x86_64） | 本轮全部真跑；收尾后首页浅色正常、底栏 8 tab 不变（`r79-23`） |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | `Success`；相册「共 2 张照片 · 5 段视频」、无待上传卡（`r79-25`） |
| Mi 11 `c21ca956`（arm64-v8a / Android 14） | `Success`；设置页「上次同步 12-17 05:57，上传 0 · 拉取 0，待上传 / 冲突 / 失败 全 0」、组网已连接（`r79-27`） |

编译：`.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 12s`
（35 tasks: 4 executed / 31 up-to-date）；四 ABI 包同批产出（44,473,174 / 42,817,436 / 40,480,608 / 40,329,472 B）。

**Not run**
- 4xx 只真跑了 `.tiff` 这一类（mime 白名单 + 扩展名黑名单两条口径各命中一次），其它 4xx（超大文件、
  服务端 5xx、磁盘满）仍未真造。
- 深色只拍了三类待上传表面（相册卡、日记卡、编辑器占位角标），「立即上传」按钮在深色下的点击反馈
  （按下态 / toast）没截到帧。
- 同一批里「部分成功 + 部分 4xx」的混合结果只在代码里核过（成功项照常入库、失败项逐条报原因），没真造。

## 第 80 轮（2026-12-17）：收口 77–79 的 Not run（日记插图孤儿队列 + 相册混合批次）

**选题**：第 79 轮末进度表里 15 个模块已是「已对齐 + 写操作 + 真机真服务端验证」，饮食 / 统计 / 孕周详情 /
运动指南按网页端本来就是只读，所以本轮不再新开模块，改为把 77–79 轮自报的 Not run 收掉。

**真缺陷①：日记插图「孤儿队列」泄漏（本轮代码改动）**
78 轮落地「断网把插图先存手机 + 正文放 `pj-pending://` 占位」后，`PendingDiaryImages.flush()` 只会写
「正文里还没保存这张图」并**永久保留字节**。于是这四条路径都会留下永远补不完的孤儿：
删占位块 ✕、放弃整篇草稿、编辑已保存日记时删掉旧占位块、直接删除整篇日记 → 磁盘泄漏 + 日记页顶部
常驻「待补传插图」。

修法（`ui/DiaryEditor.kt` + `data/PendingDiaryImages.kt` + `ui/DiaryScreen.kt`）：

```kotlin
// DiaryEditor：本次会话入队的 id，与「正文里带来的旧占位」分开记
private val sessionPending = linkedSetOf<String>()      // enqueue 成功即 += queued.id
private val savedPlaceholderDrops = mutableListOf<String>()  // 旧占位被删，等保存成功再丢字节

fun dropQueued(id: String) { sessionPending.remove(id); PendingDiaryImages.discard(id) }

// 块删除时：本次会话入的立刻丢，旧占位先记账
val qid = src.removePrefix("pj-pending://")
if (sessionPending.contains(qid)) dropQueued(qid) else savedPlaceholderDrops += qid

// save() 成功后：sessionPending.clear() + 丢弃 savedPlaceholderDrops
// requestBack() 无改动分支 / 「放弃这篇日记？」→ discardSessionPending()（清集合，不删字节）
```

`PendingDiaryImages.placeholderIdsIn(html)` 新增：按 `pj-pending://` 扫出正文里的占位 id（遇
`"`/`<`/空格/`'`/`)` 截断）。`DiaryScreen` 删整篇日记时先取这些 id，`deleteDiary` 之后逐个 `discard`。

编译 `BUILD SUCCESSFUL`（11s / 9s，35 tasks），x86_64 包两次 `install -r` 到 5556 均 `Success`。

**真跑（5556 / dev 7802 / `.verify\nas-r46`）**

| 分支 | 过程 → 结论 |
| --- | --- |
| 删占位块 | 断网写日记 → 插图 `r80-diag.png` 入队 `83065249-…` → 点块右上 ✕ → `files/pending-diary-images` **立即空**、块消失（`r80-05`/`r80-06`） |
| 放弃草稿 | 再入队 `4f431ab1-…` → 取消 → 「放弃这篇日记？」→ 放弃 → 回列表、队列空、**无待补传卡**（`r80-07`/`r80-08`） |
| 旧占位删块但不保存（安全分支） | 编辑已保存带占位的 `r80orphan`，删块后点取消、正文无改动 → 队列**仍保留 1 条**（证明「没保存就不丢字节」） |
| 联网自动补传 | 恢复网络不点任何按钮，30–40s 内队列清空；网关回读 `dy-77970829-…` 正文 `<p>r80del</p><img src="/api/v1/daily-records/diary/c2700d33-….png">`、`dy-8d8a8e4a-…`（`r80orphan`，单 img `4ac98004-….png`） |

收尾：`DELETE /diaries` 三条 r80 日记（均 `code=0`），服务端 `diaries=20`、无 r80 残留。

**真缺陷②（本轮补证据，不是新改）**：相册「部分成功 + 部分 4xx」混合批次
（79 轮只核过代码路径，`r79` Not run 里挂在最后）：选图器里长按多选 `r80-bad.tiff`（556 B，root 手插媒体行
`_id=35`）+ `r80-diag.png`（296,805 B），顶栏「2 selected」→ OPEN → 弹窗「已选 2 个文件（合计 290 KB）」
（`r80-29`/`r80-30`/`r80-31`）→ 点「上传」：

- toast：`有 1 个没传上去：r80-bad.tiff（暂不支持 TIFF 格式（浏览器无法预览），请先转成 JPEG 或 PNG 再上传）。这些文件没有被存到手机上（服务端明确拒收），换成 JPEG / PNG 或从下方列表里去掉后再传`（`r80-32`）；
- 成功那张照常入库：相册头部 3 张照片 / 6 项 → **4 张 / 7 项**，弹窗保留只列失败项（`r80-33`）；
- `files/pending-photos` **空**（4xx 的字节没落盘，符合 79 轮口径）；
- 服务端 `/photos` 7 条，新增 `c2846975-…`（`file_path …\nas-r46\photos\album\2026\12\3cf37588-….png`）**296,805 B、
  sha256 `D4020A23…FDA94A47` 与源文件逐字节一致**；`r74-srv.err.log` 记 `[photo] 拒绝上传: photo.jpg (image/tiff)`（06:55:56）。
- 收尾：`DELETE /photos/c2846975-…` → 落盘文件已删、`photos=6`；客户端「立即同步」22:57（0/0/0）→
  相册回到「共 3 张照片 · 3 段视频 / 6 项」、队列三目录全空（`r80-34`/`r80-35`）。

**回归**（本轮包）

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0 / x86_64） | `Success`；本轮全部真跑；收尾后媒体行 34/35 与 `/sdcard/Pictures/r80-*` 已清 |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | `Success`；深色首页「产后第 5 天 · 0/1 优甲乐」正常、底栏 8 tab 不变（`r80-36`） |
| Mi 11 `c21ca956`（arm64-v8a / Android 14） | `Success`；浅色首页「产后第 6 天 / 还有 36 天」正常（`r80-37`） |

**Not run**
- `savedPlaceholderDrops`「编辑已保存占位 → 删块 → 保存成功 → 丢字节」：设备上屡次被「正文为空禁保存」
  与空段落 `BasicTextField` 聚焦失败挡住（点正文行中部/行首会把字打进**标题**，出现 `title=r80orpha r80fix…`），未跑成。
- `DiaryScreen` 删整篇日记时清占位队列：卡片太长滚不到「删除」、中途误入全屏图片预览，未跑成。
- 深色下「立即上传」按钮按下态 / toast 未截帧（承 79 轮）。

## 第 81 轮（2026-12-17）：补掉第 80 轮两条 Not run + 修一处深色真缺陷（固定底色卡里用主题色文字）

本轮不新开模块，继续收口第 80 轮自己报的 Not run，并在过程中抓到一个**只有切主题才会暴露**的深色缺陷。

**真跑 A：`savedPlaceholderDrops`「编辑已保存占位 → 删块 → 保存成功 → 丢字节」**（80 轮屡次被挡住的分支）

前两轮的拦路点有两个：一是「正文为空禁保存」，二是空段落 `BasicTextField` 点不到（点正文行会把字打进标题）。
绕开办法是**先写字再插图**：断网（`svc wifi disable; svc data disable`）→ 新建日记 → 点正文行 `input text "r81keep"`
（`r81-02`）→ 点「图片」入队 `58da1465-…`（占位块 + 待上传角标，`r81-05`）→ 保存（`r81-06b`）→ 列表里重新
「编辑」这篇（`r81-08`）→ 点图块右上 ✕ 删块 → 队列**仍保留**（安全分支：没保存就不丢字节，`r81-09`）→
点「保存修改」→ `files/pending-diary-images` **立刻空**、正文变 `<p>r81keep</p>`、无 `image_urls`（`r81-10`）。
联网同步后网关回读该条 content `<p>r81keep</p>`、`image_urls` 空，再 `DELETE /diaries/dy-73f7ac43-…`（`code=0`）。

**真跑 B：`DiaryScreen` 删整篇日记时清占位队列**

离线再造一篇 `r81del`（文字 + 同图入队 `d73b9f2b-…`）→ 保存成 `dy-42066ed9-…`（正文是占位形态、队列保留）→
列表里点该卡「删除」→ 弹「删除这篇日记？2026年12月17日 的日记删除后无法恢复。」（`r81-15`）→ 点「删除」→
队列目录**空**、`sync_row` 里该篇计数 0（从未 push 过的本地稿，删的是本地行，`r81-16` 顶部待补传卡消失）。

**真缺陷：深色下待补传卡的**文件名**几乎看不见**

切到深色后重造一篇带插图的离线日记，实拍 `r81-19-dark-card.png`：米黄卡里的 `r81-diag.png · 290 KB` 淡到
几乎读不出。根因不是「配色写错」，而是**底色和文字来源不同源**：

- 卡片底色 `CkAttnBg = Pj.c(0xFFFFF9EC)` 是「浅米黄」语义，`Pj.c()` 在深色下会折算成深橄榄；
- 但文件名用的是 `MaterialTheme.colorScheme.onSurface.copy(alpha = 0.86f)`，深色下变成浅色；
- 于是**进程先在浅色下启动、再切深色**时，卡片底色仍在首帧算出的米黄 → 浅字压米黄底。

改法是把这类**固定底色卡**里的文字一律换成同源的固定墨 `CkAttnInk`（`Pj.c(0xFF7D4F0D)`），两处都改：
`DiaryScreen.kt` 待补传卡文件名、`AlbumScreen.kt` `PendingPhotosCard` 文件名。编译 `BUILD SUCCESSFUL in 13s`
（35 tasks / 4 executed），x86_64 包 `install -r` 5556 `Success`；重装后进程以深色启动，文件名清晰可读
（`r81-23-dark-card-fixed.png`）——两个方向（启动即深色 / 浅色启动后切深色）都成立。

深色下点「立即上传」的反馈也一并实拍：行内出现「上次失败：连不上服务器：局域网地址和组网地址都不通，…」
（`r81-20`）；网络恢复后 `r81dark` 插图自动补传成功，服务端回读
`dy-343cf8a0-…` 正文 `<p>r81dark</p><img src="/api/v1/daily-records/diary/01dcdd5f-….png">`、`image_urls` 一条真地址。

**回归**（本轮包）

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0 / x86_64） | 本轮全部真跑；收尾已回**浅色**（`r81-25`）、`/sdcard/Pictures/r81-diag.png` 与媒体行 `_id=186` 已清、队列三目录空、`outbox=0` / `conflict=0` / `sync_row` 无 r81 行 |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | `Success`；深色首页「产后第 6 天 / 还有 36 天 · 12-12 分娩」正常、8 tab 不变（`r81-26`） |
| Mi 11 `c21ca956`（arm64-v8a / Android 14） | `Success`；浅色首页「产后第 6 天 / 还有 36 天」、0/1 优甲乐正常（`r81-27`） |

数据清理：`DELETE /diaries` 两条（r81keep / r81dark，均 `code=0`）、本地稿 r81fix 从列表删除；服务端
`diaries=20`、r81 零残留，落盘插图 `01dcdd5f-…png` 随日记删除一并清掉（`.verify\nas-r46` 递归查无此文件）。

**Not run**
- ~~深色**相册**待上传卡（`AlbumScreen.kt` `PendingPhotosCard`）本轮只改了代码 + 日记卡实拍~~：第 82 轮已在 5556
  深色下入队一张真照片实拍（`r82-04-dark-pending.png`，文件名 `r82-album.png · 290 KB` 清晰）。
- ~~深色「立即上传」的**按下态 / toast 帧**仍未截到~~：第 82 轮连拍抓到按下态 + toast「还是连不上 NAS，
  已继续留在手机上」（`r82-b2-frame.png`）。
- 4xx 其余类别（超大文件 / 5xx / 磁盘满）仍未真造（承 79 轮）。

## 第 82 轮（2026-12-17）：把第 81 轮两条 Not run 补成帧证据（深色相册待上传卡 + 立即上传按下态 / toast）

本轮**不改代码**（第 81 轮的两处 `CkAttnInk` 已是当前 HEAD），只补证据。`.\gradlew.bat :app:assembleDebug`
`BUILD SUCCESSFUL in 3s`、35 tasks 全 `UP-TO-DATE`（说明工作区与已装机包同一份代码）。

**A：深色相册「待上传」卡**（81 轮 Not run 第一条）

5556 设置页切深色（`r82-01-dark-settings.png`）→ 断网（`ip route` 空）→ 推 `r78-diary-src.png`（296,805 B）到
`/sdcard/Pictures/r82-album.png` 并 root 手插媒体行 `_id=187` → 相册「上传」→ 弹窗「上传照片/视频」选分类
（默认孕肚照）→「选照片」→ 选文件 → 「已选 1 个文件（r82-album.png · 290 KB）」→ 「上传」：

- 相册顶部立刻出现「⬆️ 待上传照片/视频 1 个 / 立即上传 / 断网时先存在手机上…（文件本身不上同步队列，
  走相册上传接口）/ `r82-album.png · 290 KB` / 照片 · 2026-12-17 / 丢弃」，**深色下文件名清晰可读**
  （`r82-13-frame.png`；对照第 79 轮缺陷图 `r79-16-dark-album-pending.png` 的「几乎看不见」）；
- 同帧底部 toast「1 个已先存在手机上，联网后自动补传」；
- 队列目录 `files/pending-photos/4a32f12a-9017-4229-a12d-71023b96bc5b` 有字节（断网确实先落手机）。

**B：深色「立即上传」按下态 + 失败 toast**（81 轮 Not run 第二条）

离线状态点卡的「立即上传」，以 0.27s 间隔连拍 6 帧（`r82-b1…b6-frame.png`）：

- `b2`（0.55s）：按钮呈**实心胶囊按下态**（旁边「上传」仍是描边态可对照），底部 toast
  「**还是连不上 NAS，已继续留在手机上**」；
- 卡内行内文案追加「上次失败：连不上服务器：局域…」（截断）——与 81 轮日记页同款口径（`r81-20`）；
- 点完队列**未清**（符合「失败就留着」）。

**联网自动补传真跑**

恢复网络（`svc wifi enable; svc data enable`）后不点任何按钮，20s 内 `files/pending-photos` 清空，相册
「共 3 张 → **4 张照片 · 3 段视频 / 7 项**」、新增卡「12/17 · 孕25周」（`r82-05-flushed.png`，深色）；
网关回读 `e4cc1297-80be-4164-9b13-2008b0fcdbaf`：`file_path …\nas-r46\photos\album\2026\12\867af33e-….png`、
`media_type=image`、`photo_type=belly`、`gestational_week=25 / day=5`（按当日孕期自动算）、
`updated_at 2026-12-17 00:49:45`，**落盘 290 KB、sha256 `D4020A2310…FDA94A47` 与源文件逐字节一致**。

收尾：`DELETE /photos/e4cc1297-…`（`code=0`，落盘文件已删）→ 媒体行 `_id=187` 与
`/sdcard/Pictures/r82-album.png` 清掉 → 客户端「立即同步」→ 相册回「共 3 张照片 · 3 段视频 / 6 项」
（浅色 `r82-07-light-album.png`）；`outbox=0` / `conflict=0` / `sync_row` 无 r82 行，5556 已回**浅色**。

**回归**

| 设备 | 结果 |
| --- | --- |
| `emulator-5556`（Android 8.0 / x86_64） | 本轮全部真跑；收尾浅色相册 3 张 / 6 项、首页正常（`r82-08-light-home.png`） |
| `emulator-5554`（API 37 / Pixel_10_Pro_XL） | 同第 81 轮包（本轮无改动）；深色首页「产后第 6 天 / 还有 36 天」正常、8 tab 不变（`r82-09`） |
| Mi 11 `c21ca956`（arm64-v8a / Android 14） | 同包；浅色首页正常（`r82-10`） |

**Not run**
- 4xx 其余类别（超大文件 / 5xx / 磁盘满）仍未真造（承 79 轮）。
- 深色相册「丢弃」按下态、深色「上传」弹窗里进度条 0%→完成的逐帧，本轮未单独截（只抓到按下态+toast）。
- 真 NAS 遗留 `pj-test-report.pdf`（`2827dcb6…`）与 5554 内置组网 auth key 仍待处理（需你拍板/给 key）。

## Not run（没跑过的检查，不算证据）

- 双指捏合的真机注入：代码已实现（`Modifier.pinchWindow`），平移分支真机走通；模拟器无法注入多点触控
  （`input swipe` 并发不构成同一 gesture、`adb root` 被拒、`sendevent` 无写权限）。需可 root 的模拟器或真机。
- `.MOV` 扩展名保真的真机验证：模拟器拾取器只给合成名 `{id}.mp4`，`content update` 改媒体库 mime 被拒。
- 缩放条与「数据列表」展开同时存在的布局、深色下拖拽过程逐帧。
- `saveToDownloads` MediaStore 写失败分支（没造出失败场景）；生产 NAS（真机 fnOS）上装 ffmpeg 后的封面验收。
- arm64 真机安装（只在 `Pixel_10_Pro_XL` AVD / API 35 / x86_64 上装过）。
- 生产形态的 release 包：第 60 轮 `:app:assembleRelease` 已跑通（2m26s、lintVitalRelease 通过、装机冒烟正常），
  但 `app/build.gradle.kts` 里 release 仍用 debug 签名、`isMinifyEnabled = false`，正式签名 + R8 混淆后的
  release 没做；也没有走 AAB / 上架流程。
- Android 8 / 9 老系统兼容性；**长时间**（小时级）后台同步与 Doze 白名单外的系统低内存回收。第 61 轮补了
  「息屏 5 分钟 + 首页切后台」和 `am kill` 两档（outbox 均保住），但仍不是数小时级。
- 生产 NAS 上的真实目录选择：本轮只在本机 dev 落点（`D:\…\.verify`）验通 `/browse-dir` → `/trust-dir` →
  `/backup {dir}`；`/vol1/1000/备份` 这类 fnOS 卷路径、以及「应用中心加授权目录后在 App 里点刷新才看见」
  的运行时增量没在真 NAS 上走过。`/permission-status` 的 8 秒预算下的 loading 态也没实拍。
- `/trust-dir` 的「无权限」分支剩下的是「%USERNAME% 本身有 ACL 但目录不可写」之外的形态（第 60 轮补了
  「指向文件 → 1001」「`icacls` 拒写 → 1002」两条，App 文案已实拍）；网络盘 / 只读挂载的 fnOS 卷还没造。
- ~~第 60 轮离线验证时没截到「待上传 1 条」的界面~~：第 61 轮已补拍（`r61-05-pending.png`，待上传 1 / 冲突 0 / 失败 0）。
- App 内置 tsnet（`pjts.aar` 只有 arm64-v8a）在 arm64 真机上的入网：新 auth key `tskey-auth-…k5kiyxy2…` 已填进
  App prefs（`ts_hostname=pj-emulator`），但 x86_64 模拟器加载不了 `libgojni.so`，入网与「真手机出门只靠 App」没验过。
- 真机 NAS 上「孕程记服务」自启（NAS 重启后 7801 是否自动恢复监听）：只验了手动开通道后的可达。
- ~~冲突页「可处理冲突」的完整链路（两侧都有数据 → 选手机版本 → 数据落地）第 64 轮没复验；
  「没处理成功：…」红字的实拍也没拿到~~：第 65 轮已在模拟器上真造冲突并实拍（`r67-07` / `r67-10` / `r67-14`）；
  「保留 NAS 版本」按钮也已在第 66 轮点通（`r68-05` / `r68-06`）。
- 冲突「网页端已处理」后的追平只验到单轮：一次同步内补拉一轮即停，若那一轮里又出现新的已处理冲突要等下次同步。
- ~~离线时报告「文件上传」仍走业务接口、进不了 outbox：没验证（当前设计如此，离线会直接报错）~~
  ：第 70 轮已改（断网落 `files/pending-reports/` 文件队列，同步成功后自动补传，真机断网/恢复实测通过）。
- 导出清单 `file_manifest.total=26` 与实际落盘 23 个文件的差额，没逐条定位到具体哪 3 条。

## 构建与验证环境

```powershell
$env:JAVA_HOME = "<JDK 21 安装目录>"
cd <仓库根>\pregnancyjournal-apk
.\gradlew.bat :app:assembleDebug --console=plain
# 产物按 ABI 拆成 4 个（第 72 轮起）：
#   app\build\outputs\apk\debug\app-arm64-v8a-debug.apk    ← 绝大多数手机
#   app\build\outputs\apk\debug\app-armeabi-v7a-debug.apk  ← 32 位老机
#   app\build\outputs\apk\debug\app-x86_64-debug.apk       ← x86_64 模拟器（API 26/35）
#   app\build\outputs\apk\debug\app-x86-debug.apk          ← 32 位 x86 模拟器
adb -s c21ca956 install -r app\build\outputs\apk\debug\app-arm64-v8a-debug.apk
adb -s emulator-5554 install -r app\build\outputs\apk\debug\app-x86_64-debug.apk
```

前置：JDK 17+（本机用 21）、Android SDK（platform 35、build-tools 35）。

**内置组网库（`app/libs/pjts.aar`，四 ABI）怎么重建**：Go 源码在 `tailscale-embed/`，需要
`go` + `gomobile` + NDK 26：

```powershell
$env:Path = "$env:USERPROFILE\go\bin;<Go 安装目录>\bin;$env:Path"   # gobind 与 go 都要能找到
$env:GOPROXY = "https://goproxy.cn,direct"; $env:GOSUMDB = "off"; $env:GOFLAGS = "-mod=mod"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_NDK_HOME = "$env:LOCALAPPDATA\Android\Sdk\ndk\26.1.10909125"
cd <仓库根>\pregnancyjournal-apk\tailscale-embed
gomobile bind "-target=android/arm,android/arm64,android/386,android/amd64" `
  -o ..\.verify\pjts-all.aar ./...
Copy-Item ..\.verify\pjts-all.aar ..\app\libs\pjts.aar -Force   # 然后重跑 assembleDebug
```

单 ABI 约 44 秒，四 ABI 约 3 分钟；`GOPROXY` 不换会卡在 `go mod tidy`（日志 0 字节、CPU 几乎不动）。

**真服务端**（设备口 + 网关口各一个，网关走 tcp_shim）：

```powershell
Set-Location <仓库根>\app\server\node
$env:PJ_DEVICE_PORT = "7801"; $env:PJ_TCP_PORT = "38471"
$env:STORAGE_DIR = "<仓库根>\pregnancyjournal-apk\.verify\nas-data"
$env:FNOS_SOCKET_PATH = "\var\apps\pregnancyjournal\app.sock"
# 有 ffmpeg 时视频首帧封面才走正路；不设则 fail-closed 回落原文件（第 58 轮）
$env:PJ_FFMPEG = "<ffmpeg 绝对路径>"
node -r <仓库根>\tools\verify\tcp_shim.js "<仓库根>\app\server\node\server.js"
```

- 模拟器配对地址：`http://10.0.2.2:7801`
- 配对码：网关 `POST /devices/pair-code`（带 `X-Trim-Userid` / `X-Trim-Username` / `X-Trim-Isadmin` 头）
- 网关基址：`http://127.0.0.1:38471`（`PJ_TCP_PORT`），可直接回读业务 API 做字段核对
- 截图：`adb exec-out screencap -p > .verify\rNN-xx.png`，逐屏与网页手机版比对

## 目录

```text
app/src/main/java/com/xiaoke799/pregnancyjournal/
├── PjApp.kt / MainActivity.kt
├── data/    AppContainer, Prefs, SyncStore, Repository, Domain, Json
├── net/     ApiClient（HttpURLConnection + org.json）、Tailnet（内置组网封装）
├── sync/    SyncEngine（push/pull/冲突/代次）
├── util/    HtmlText（把日记富文本转纯文本展示）
└── ui/      AppRoot, PairScreen, TodayScreen, RecordsScreen, RecordCalendar,
            DiaryScreen, DiaryEditor, DiaryRich, ContractionScreen, FetalScreen,
            AlbumScreen, PhotoImages, VideoPlayer, CheckupScreen, CheckupPlan,
            CheckupReports, DietScreen, DietGuide, ExerciseGuide, ChecklistScreen,
            PostpartumScreen, WeeklyDetail, MeScreen, SettingsPush, TailnetCard,
            Components, theme
tools/     diet-guide-extract.js / exercise-guide-extract.js / weekly-dev-extract.js
app/src/main/assets/  diet_guide.json, exercise_guide.json, weekly_development.json
tailscale-embed/   Go 侧的 tsnet 封装（编译出 app/libs/pjts.aar）
app/libs/pjts.aar  gomobile 产物：pjts.Pjts + arm64 原生库
```

`.verify/` 下是验证用的脚手架（mock NAS、请求日志、截图、造数据脚本），不属于 App 代码，可整目录删掉。

> 说明：第 57 轮末尾把 README 重排成结构化版本（模块状态表 + 57 轮索引 + 剩余差异 / 未决 / Not run）。
> 重排前的逐轮长文原文留在 `.verify/<round>-readme-flat-20261216.txt`（纯文本、无换行，内容完整、可检索）。
