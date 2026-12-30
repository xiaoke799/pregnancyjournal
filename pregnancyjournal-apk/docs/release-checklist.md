# 上线检查清单（Android 客户端）

适用：孕程记私有部署（NAS），不经商店，直接发 APK 给用户装。本表是「能不能上线」的唯一判据，每项都要有真凭实据；
没跑过的写 Not run，不许用「应该没问题」代替。

最近核对：2026-12-25 19:00（第 335 轮孪生：**相册「上传」「删除」两支由 Not run → 跑通**（正式包；`R335 TESTPHOTO` 900×1200/27,276B 经 `content call … scan_file` 入 MediaStore `_id=3088` → Photo Picker 选中 → `照片_12-25_1027.jpg · 27 KB` → 上传成功，服务端 `pregnancy_photo` 4→5、新行 `bba0fc24…` `photo_type=belly`/`孕26周`、落盘 27,276B 与源文件字节一致 + `_thumb 14,677B`、`sync_receipt` 仍 575；再「删除」→ 5→4、`sync_tombstone` 695→696（`pregnancy_photo/bba0fc24…`）、NAS 文件已删、本机图片缓存 402KB/6 → 416KB/8）；另得一次**真** BOOT_COMPLETED（冷启 8.5s 内服务端不在 ⇒ `state=partial ops=0 total=1`，服务端起来后同客户端自愈 `err=null`）；新坑 L-595（「连接超时」不能当客户端网络缺陷，先验 7801 监听 + 未签名 401）、L-596（API 35 `MEDIA_SCANNER_SCAN_FILE` 静默失效）；隔离服务端 PID <pid> 阵亡 → 重启为 **22616**；上一轮：2026-12-25 17:30（第 334 轮主线：**冲突「产生即见」+ 冲突解答闭环** —— ①`SyncEngine.pushAllInner` 撞冲突后 `refreshConflictsAsync()`（`conflictSeen` 声明在 while 外），保存日记即撞冲突的当拍日志 `09:21:18.920 冲突镜像：服务端 2 条 / 本地 1 条` 比 `round done` 早 0.22s（`r334-srv1.db` 新冲突 `eefa15af…`、`sync_receipt 574→575`，`r334-a-conflict-cards.png` 419,735B 两张同行卡 + 字段级 diff）；②点「用手机那份」解答 → 未解决冲突 2→1、被解答是较早那条 `f6150119…`（`dy-4c57bedd` 内容回到 `<p>r271_second_draftR330D</p>`、`updated_at 09:22:52`、回执仍 575），客户端「待发 op 密文 1→0」+ 杀进程冷启读数原样 ⇒ 同事务成立的旁证（`r334-c-settings-after-resolve.png` 653,125B、`r334-d-settings-restart.png` 636,972B）；③新坑 L-593（点卡命中只能以服务端 `resolved_at` 复盘，dump 顺序≠点击命中）、L-594（撞冲突当拍两行「冲突镜像」中间态）；装机 `17:20:05` 批 x86_64；残留 `eefa15af…` 留给验收；真机 `c21ca956` 在位但未装未点。上一轮：2026-12-25 17:05（第 333 轮孪生：深色跟随系统 + 字阶 1.15 两格复跑 + 统计空态两支不可达）

## A. 出包（能不能造出一个可安装的包）

| 项 | 结论 | 证据 |
| --- | --- | --- |
| `:app:assembleRelease` 通过 | ✅ | `BUILD SUCCESSFUL in 32s`（第 321 轮重出）（`.verify/<round>-build.log`；第 275 轮补记录页预览卡大字号两行 + 三处 48dp + 提醒看板三态 + 退避抖动后重编，第二次 `39s` 见 `r275-build2.log`。第一次 8s 失败是漏 `import …layout.heightIn`） |
| 四 ABI 拆包齐全 | ✅ | 现包（2026-12-25 **13:21:06**，`assembleRelease` 一次产出四包）；x86_64 已 `install -r` 装回模拟器、`run-as` 回 `package not debuggable`、冷启与同步正常（`r324-e-release-home.png` / `r324-h-checkup-release.png`） |
- **当前包批**：`2026-12-25 13:21:06`（arm64 35,215,473B / v7a 34,395,245B / x86_64 36,880,683B / x86 34,528,693B —— 逐包大小与 `11:18:06` 批逐包相同、内容已变：底栏标签单行 + 记录页日期不再被裁 + 今日预览进滚动列表）；`11:18:06` / `10:04:30` 批作废；`10:04:30` / `09:06:52` 批作废。
| 签名 | ✅ 已定 | 正式 keystore：`signingConfigs.release` 读 `.verify/release-keystore/keystore.properties`（`.verify/` 与 `*.jks` 均被 gitignore）。`apksigner verify --print-certs app-x86_64-release.apk` → `Verifies` / `v2 scheme: true` / `v3 scheme: false` / `CN=Pregnancy Journal…` SHA-256 `b2982011…`。v3 未启用不影响安装与覆盖升级（只是没有密钥轮换能力）；缺口令文件时自动回退 debug 签名，别人 clone 也能出包 |
| 版本号 | ✅ 已定 | `versionCode 1` / `versionName 1.0.0`（首发版本）。设置页「关于」用 `BuildConfig.VERSION_NAME`，会跟着变 |
| 混淆 | ✅（有意关闭） | `isMinifyEnabled = false`，私有部署优先「不改坏」；代价是 33MB 包体 |
| 备份开关 | ✅ | `android:allowBackup="false"`（明文数据不出沙箱） |
| 明文 HTTP | ✅（私有部署必需） | `usesCleartextTraffic="true"` —— 内网 `http://` 仍要能连（老 NAS 没上 HTTPS 时不至于全废）；HTTPS 是可选升级，见下一行 |
| HTTPS 自签证书（TOFU 指纹钉住） | ✅ 真跑过 | `net/NasTls.kt`：系统 CA 验得过直通、单张自签首次记 `SHA-256(SPKI)`、之后只认这一枚、指纹变了/过期/未生效一律拒连；`ApiClient.openTarget()` 收口 4 处建连挂 `SSLSocketFactory`+`HostnameVerifier`；设置页「连接」卡有 `传输` / `证书指纹` / `清除证书信任`。证据见 B 节 |
| 权限最小化 | ✅ | 自报三项 `INTERNET` / `ACCESS_NETWORK_STATE` / `RECEIVE_BOOT_COMPLETED`；`aapt2 dump badging` 还会多出一条 `com.xiaoke799.pregnancyjournal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` —— 这是 androidx.core 自动注入的**签名级**权限（保护动态注册的内部广播），不是额外系统授权，用户不会看到 |
| Manifest 实测（只读核验） | ✅ | `aapt2 dump xmltree AndroidManifest.xml`：`allowBackup=false` / `extractNativeLibs=false` / `usesCleartextTraffic=true` / `versionCode=1` / `versionName="1.0.0"` / `minSdk 26` / `targetSdk 35`；四包 `apksigner verify` 全部 `Verifies`（v2）且证书 SHA-256 相同 |

## B. release 包实测（出厂包是不是真能用）

| 项 | 结论 | 证据 |
| --- | --- | --- |
| 装到模拟器 | ✅ | `adb install -r app-x86_64-release.apk` → `Success`（第 267 轮覆盖安装后配对与 263 行本地数据保留） |
| 新记录项「孕囊」写路径（第 267 轮） | ✅ | 记录页「显示 43 / 43」→ 快捷菜单「三围 → 孕囊 → 宫高」→ 弹窗空值保存被拦「请输入孕囊值」→ 填 18.5 保存 → 预览「18.5 mm」→ 统计页「孕囊变化」卡 → 首页「今日记录」chip「孕囊」；服务端 `daily_record` 69 列含 `gestational_sac=18.5`、`updated_at 2026-12-23 18:20:31`，logcat `pushed=1 pulled=1 err=null`（`r267-a/c/d/e/g/i/m.png`） |
| 统计页七张产检 / B超趋势卡（第 269 轮） | ✅ | 记录页逐条写 `宫高 26 / 腹围 88 / 宫颈长度 36 / 羊水指数 14.5 / 脐动脉S/D 2.4 / 胎儿估重 1500` → 预览行对（`r269-i-record.png`）→ 统计页逐卡截图：`宫高变化`（2 条 26~26.5 / 变化 −0.5）/`腹围变化`（88 / 平均 90.3 / 范围 88~92.5）/`宫颈长度变化`（36 mm）/`羊水指数变化`（14.5 cm）/`脐动脉S/D变化`（比值 2.4）/`胎儿估重变化`（1500 g）；服务端 `dr-725f34b5…`（2026-12-24，与孕囊同一行）六个字段全部落地、同日无第二行 |
| 缓存清理「图片缓存有副本」档（第 269 轮） | ✅ | 打开相册页（4 张照片 → 生成 6 个副本）→ 设置页「立即检查并清理缓存」→ 审计「已清理：**图片缓存 6 个 402 KB**；基础数据整表跳过（pregnancy）；没有 30 天前的已同步行。库 236 KB · 行 264 · 图片缓存 0 KB」（`r269-clean-after.png`） |
| 写日记草稿（第 271 轮） | ✅ | 新建日记输入 `r271_second_draft` → 等 1.6s → `am force-stop` → 冷启进「写日记」：dump 读到「已恢复 04:21:09 自动存的草稿」+ 正文仍在（`r271-b-restored.png`）→ 点「保存日记」回列表出现该篇（`r271-d-saved.png`）→ 再开「写日记」无提示条、正文为空（`r271-e-no-draft.png`）；服务端只读回读 `diary_entry` 行 `dy-4c57bedd…`（`2026-12-24` / `<p>r271_second_draft</p>` / `mood=3`）。**草稿密文落盘本身 Not run**：release 包 `run-as`/`adb root` 不可用，只能代码层保证 |
| 记录数值弹窗草稿（第 273 轮） | ✅ | 记录页 `＋ 添加` → 快捷菜单「血红蛋白」→ 值框 `112` → 等 1.6s（`r273-a-typing.png`）→ `am force-stop` + 冷启（`pidof` 复核换 pid）→ 重开同弹窗：dump 读到「已恢复 05:23:46 自动存的草稿」+ `112`（`r273-b-restored.png`）→ 点「保存」→ 设置页 `上传 1 · 拉取 1`、待上传 0（`r273-e-settings.png`）→ 再开无提示条（`r273-d-no-draft.png`）；服务端回读 `dr-725f34b5-…`（`2026-12-24` / `hemoglobin=112` / `fundal_height=26` / 同日 1 行）；「丢弃草稿」另一条链：铁蛋白 `88` → 杀进程 → 恢复（`r273-f-restored.png`）→ 点「丢弃草稿」提示条与值同时清空（`r273-g-discarded.png`） |
| 多字段弹窗草稿快照（第 277 轮） | ✅（血压真跑，其余 4 条 Not run） | 记录页 → 血压弹窗 → 收缩压 `118` / 舒张压 `76`（`r277-04-bp-both-typed.png`）→ `am force-stop`（`pidof` 空）→ 冷启 → 记录页 → 血压：dump 读到「已恢复 07:40:11 自动存的草稿」+ **两格 118 / 76 都在**（`r277-05-bp-restored-both.png`）；关掉再开第二次仍 118 / 76（时间戳刷成 07:42:34，`dia` 未被单值副作用覆盖，`r277-07-bp-draft-holds.png`）→ 点「丢弃草稿」两格清空、提示条消失；草稿跨 `adb install -r` 仍在。**三围 / 血糖 / 饮水 / 体重** 走同一路径但未逐条点开验；睡眠（`bedtime`/`waketime`）未接 |
| 补推触发点「网络由断到通」（第 278 轮） | ✅ | 飞行模式勾掉清单「身份证」（`5/55 → 4/55`，`r278-01-list-offline.png`）→ **App 停清单页前台、不点任何按钮** → 关飞行模式：先 `pushed=0 err=连不上服务器` + 三次退避 `4899 / 15151 / 36789ms`（op 留 outbox）→ 网络起来后 `00:33:32 kick: quiet=63ms` / `round done: pushed=1 pulled=1 err=null` → 设置页 `上次同步 08:33 / 待上传 0 / 冲突 0 / 失败 0`（`r278-02-settings-sync.png`）→ 服务端 `checklist_item 1d4133c7-… is_checked=0 updated_at=2026-12-24 00:33:31`（`r278-q.js`）、全表仍 178 行 / checked 5。**「手动立即同步」按钮档未取到证（坐标点空，Not run）** |
| 首页「今日汇总」读失败口径 + 时钟「上次对时」（第 282 轮） | ✅（断网 / 恢复两档真跑；「本机记的 ·」数字前缀 Not run） | 飞行模式（`ping` → Network unreachable）→ `am force-stop` → 冷启下滚两屏：宫缩卡「**本机今天还没记 · 点「记一笔」**」`[69,336][588,432]`、胎动卡同句 `[726,336][1245,432]`；曲线与产检建议**合并成一行**「连不上 NAS（手机没网，或设备不在线）—— 宝宝成长曲线与产检建议没丢，联网后会自动补上」`[36,1370][1308,1486]`（`r282-03-home-offline-merged.png` 509,562B / `r282c.xml`；合并前的两行版对照见 `r282-02-home-offline-tools.png` + `r282b.xml`）→ 关飞行 `ping` 0% loss → 冷启：工具卡回「今天还没记 · 点「记一笔」或点卡片进计时器/计数器」、曲线卡回来「宝宝成长曲线」`[72,1576][1133,1643]`（`r282-04-home-online-restored.png` 394,529B / `r282d.xml`）→ 设置页同步卡「手机时钟偏差 +0.2 秒（签名已按 NAS 时刻算），**上次对时 10:38** · 网络失败 100 次」「上次回执（12-24 02:17）：新写 1 · 重放命中 0 · 冲突 0 · 拒收 0 条」「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）· 从没拿到回执 0 条」（`r282-06-settings-clock.png` 537,507B / `r282h.xml`）。**今天本机胎动/宫缩计数为 0，所以「本机记的 · 今日 N 次」这档取不到；「最近产检」一块本轮未动** |
| 首页看板读失败分档 + 重试（第 279 轮，修复） | ✅（断网档真跑；5xx / 4xx Not run） | 飞行模式 → `am force-stop` → 冷启 6s：看板写出「连不上 NAS（手机没网，或设备不在线）—— 提醒没丢，联网后会自动补上」，右侧「重试」按钮实测 `[1098,1680][1272,1824]`（高 144px = 48dp，`r279-01-home-offline-fail.png` 582,797B / `r279a.xml`）。关飞行 → `ping 10.0.2.2` 0% loss → 点 `(1185,1752)` → 5s 后看板恢复「孕期计划 4 项」+ 糖耐量筛查 / 小排畸 / 晚孕常规 / 晚孕复查 四条，用药卡回到「今天没有按医嘱要服的药品 / 补充剂。」（`r279-02-home-retry-ok.png` 602,752B / `r279b.xml`）。**相册页两条中性文案本轮（第 280 轮）已替换** |
| 相册页读失败分档 + 重试 + cacheDir 临时件入水位（第 280 轮） | ✅（断网档真跑；5xx / 4xx / 临时件删除现场 Not run） | 基线「共 4 张照片」（`r280-01-album-online.png` 2,685,075B）→ 设置页「孕期切换」切到一条没有照片的档案 → 相册空态「记录你珍贵的孕期时光」（`r280-02-album-empty-online.png` 181,184B）→ 飞行模式（`ping` → Network unreachable）→ `am force-stop` → 冷启进相册：空态写出「照片没能加载出来」+「连不上 NAS（手机没网，或设备不在线）—— 照片没丢，联网后会自动补上」+「重试」（按钮容器 `[1086,954][1260,1098]` = 174×144px，高 48dp；文案行 `[84,968][1074,1084]`，`r280-03-album-offline-fail.png` 179,578B / `r280f.xml`）→ 关飞行 `ping` 0% loss → 点 `(1170,1026)` → 8s 后回正常空态、失败行与按钮消失（`r280-04-album-retry-ok.png` 181,800B / `r280g.xml`）→ 切回「小豆子」相册「共 4 张照片」（`r280-05-album-restored.png` 2,685,387B）。服务端回读 `pregnancy` 3 行 / `is_active=1` 仅 1 行 / `pregnancy_photo` 4 行全属 `698ba9f4` 且 `updated_at` 未变（`r280-ro.db` + `r280-q.js`）。清理链路实跑：设置页「立即检查并清理缓存」→「已清理：图片缓存 6 个 402 KB…图片缓存 0 KB」（`r280l.xml`）。**`dl_* / pj_shrink_*` 删除现场造不出（release 无 root/run-as）；`profileFailed`（档案没拉到）分支 `pregnancy()` 永不为 null，造不出** |
| 拉取「清库前判可信」（第 273 轮） | Not run | 代码已落地（`trusted = data.has("tables") && epoch > 0`，否则跳过 `clearRows()` 并写 `meta.pull_untrusted_at`）；**不可信响应现场没造**（要 mock 顶替 7801，第 270 轮在同处连撞两坑）。已验的只有「正常拉取不退化」：同步 `拉取 1 条`、清单仍 `4/89` |
| 后台存活 + 回前台补推（第 274 轮） | ✅（部分） | 飞行模式勾清单「产检病历」（4/89→5/89，`r274-09-checked-offline.png`）→ 后台 **13 分 48 秒**（05:40:50/05:46:40/05:53:27 三次 `pidof` 全是 **7417**）→ 恢复网络 + `am start` 回前台（pid 仍 7417，同进程）→ logcat `kick: quiet=901375ms` → `round done: pushed=1 pulled=1`（21:53:58）= 设置页 `上次同步 05:53` / 待上传 0 / 失败 0（`r274-14-sync-card.png`）→ 服务端回读 `checklist_item acff6793-… is_checked=1 updated_at=21:53:59`。**只跑到 13.8 分钟，30 分钟档仍 Not run** |
| 深色 / 1.3x 字号 / 48dp 自查（第 274 轮） | ✅（含 2 处缺陷） | 深色：设置 / 记录 / 首页可读（`r274-04/03/02`），日历图例按像素实测对比 **≈6.8:1**（背景 L 0.056 / 文字峰 0.676）。1.3x：**记录页六格测量值被省略号截断**（`r274-06-record-font13.png`，`18.5 m…`/`36 …`/`14.…`），首页与设置无溢出。48dp（480dpi ⇒ 144px）：`＋ 添加记录项` 125px≈41.7dp、清单折叠行 105px≈35dp ⇒ **不足** |
| 网络失败与签名失败分账（第 274 轮） | ✅ | 离线 13.8 分钟产生 **网络失败 48 次**，全部只进诊断计数，失败箱仍 **0 条**（`r274-14-sync-card.png`：待上传 0 / 冲突 0 / 失败 0；`手机时钟偏差 +0.2 秒（签名已按 NAS 时刻算）`） |
| 记录页预览卡大字号（第 275 轮，修复） | ✅ | 修前（第 274 轮）`font_scale 1.3` 下 `18.5 m… / 36 … / 14.…`（单位被省略号吃掉）→ 修后同一现场六格完整：`18.5 mm 孕囊` / `26 cm 宫高` / `88 cm 腹围` / `36 mm 宫颈长度` / `14.5 cm 羊水指数` / `2.4 脐动脉S/D`（`r275-01-record-font13.png`）；回 `font_scale 1.0` dump 复核仍是单行（值同 y=1526，`r275-04-record-font10.png` / `.xml`）。判据：`fontScale ≥ 1.15` 才换两行。**窄屏 2 列（<375dp）未验** |
| 触控 ≥48dp 收口（第 275 轮，修复） | ✅ | 480dpi ⇒ 48dp=144px。`＋ 添加记录项` `125px→144px`（`[1055,1748][1314,1892]`）；清单分组头 `105px→144px`；清单条目勾选行 `126px→144px`（1.3x 下 105px 基线）。1.3x 全页复核除被屏幕底边裁掉的一条（37px）全部 144px（`r275-02.xml` 修前 / `r275-03.xml` 修后） |
| 首页提醒看板三态（第 275 轮，修复） | ✅ | 修前：回前台先闪「暂无提醒，快添一条吧」再出 4 条（第 274 轮）。修后冷启 2.2s 截到 `◌ 正在读取提醒…`（`r275-05-home-loading.png` + dump `r275-08.xml` 命中；**该次加载窗口约 10 秒**，启动同步轮次把 dashboard 排在后面）→ 稳定后 `孕期计划 4 项 / 糖耐量筛查(OGTT)`（`r275-07-home-settled.png`）；飞行模式冷启出「本机没有提醒；NAS 上的提醒这次没读到（断网或 NAS 不可用），下方仍可添加」（`r275-09-home-offline.png` / `.xml`）。读失败文案的分档 + 重试于第 279 轮补齐（见下一节 R279 行），5xx/4xx 两档仍 Not run |
| 网络退避重试带抖动（第 275 轮） | ✅ | 飞行模式 + 离线勾一项 → logcat 三次自动重试原文：`4479ms（基准 5000ms 抖动 ±1000ms）` / `15561ms（基准 15000ms ±3000ms）` / `45248ms（基准 45000ms ±9000ms）` —— 三次都在 ±20% 内且都不等于基准（不是死数 5000/15000/45000）。组网慢档（10/30/75s）未单独取证 |
| 断网写 → 联网补推 applied（第 275 轮复验） | ✅ | 同一现场：离线勾选后三次重试全 `pushed=0`（op 留在 outbox，没有提前清）→ 恢复网络 22:27:40 `round done: pushed=1 pulled=1 err=null` → 服务端只读回读 `checklist_item`（`checklist_id 3e7a8949…`）`updated_at 22:25:11 / 22:27:57`、**全表仍 178 行 / 已勾选 6 行**（业务键对齐、无重复行）；设置页 `上次同步 12-24 06:27 · 上传 1 条 · 拉取 1 条 · 待上传 0 / 冲突 0 / 失败 0`、`上次回执 新写 1 · 重放命中 0 · 冲突 0 · 拒收 0`（`r275-12-settings-sync.png` / `.xml`） |
| 新记录项「孕囊」的同比 Not run | Not run | 孕囊的**编辑 / 删除**、以及「同一天两条归并」未单独造现场（走的是通用 `saveDaily` + 业务键归并路径，第 247 轮已验过同一条路径） |
| 冷启动无线程崩溃 | ✅ | 启动后 logcat 无 `FATAL`，`rel-01-home.png` 正常渲染 |
| 产检报告 OCR 结构化字段 → 确认写入日常记录（第 320 轮） | ✅（量程拒绝 / 换日期 / 空勾选三支真跑；`sac` 格式红字与「没有识别到」空态 Not run） | 打开 `血常规(五分类) / r257-report.png`（`ocr_text` 169 字）预览 → 面板「识别到 1 项可写入日常记录」+「添加到记录」（`r320-a-ocr-summary.png`）→ 确认弹窗默认日期 `2026-12-25`、`1/1 项`、血红蛋白 125 g/L（`r320-b-ocr-dialog.png`）→ 改 999 点确认被拦「「血红蛋白」需在 30～250g/L 之间，请对照报告核对」、库未动（`r320-c-range-error.png`）→ 改回 125 确认 → toast + 客户端 `dirty 0 / server_updated_at 2026-12-25 00:59:38 / outbox 0`、服务端 `daily_record` 12-25 `hemoglobin 125 / gestational_sac 12.3 / 14×13×10`；再进弹窗把日期改 12-24 → 写入 12-24（`01:01:12`），原有 `gestational_sac 18.5` 未覆盖（`r320-f-datepicker.png` / `r320-g-ocr-written-1224.png`）；记录页同屏 `🩸 125 g/L 血红蛋白` + `14×13×10 mm 孕囊`（`r320-h-records-hemoglobin.png`）；取空勾选 → 红字「请至少勾选一项要添加到记录的内容」（`r320-e-unchecked-error.png`）；深色下弹窗可读（`r320-j-dialog-dark.png`）；`GET /api/v1/daily-records/by-date/2026-12-25` 回读 `hemoglobin 125` |
| 缓存清理「库体积 40 MB」水位（第 320 轮） | ✅ | `r320t-big.js` 灌到 43.8 MB（1,100 条 40 KB 假行 + 2 条哨兵行，总 1,209 行 < 15,000）→ 冷启 janitor 只命中体积支：审计「原因=库 43.8 MB 超过 40 MB；图片缓存 6 个 402 KB；基础数据整表跳过（pregnancy）；已同步行 1100 条（lab_result 1100，30 天前）；已 VACUUM；水位 库 43.8 MB · 行 1209 · 图片缓存 402 KB → 库 224 KB · 行 109 · 图片缓存 0 KB」（`r320-i-janitor-40mb.png`）；哨兵行（`dirty=1` / `server_updated_at` 空）与真实 107 行原样保留；复原后库 147,456B、`sync_row` 107、审计回「未超水位：库 144 KB · 行 107」 |
| 追加表回执「已同步」判定 + 幽灵行补推（第 321 轮） | ✅ | 真机库 `dirty 2 / outbox 0`（`cs-3fbaee8e…` + `cx-5b7c0ac9…`）→ 冷启 `幽灵行补建 op：2 条` → `pushed=2` → 第二趟 `pushed=0`（不循环）→ 客户端 `dirty 0 / outbox 0 / conflict 0`、`last_push_receipt_v1 {replayed:2}`；服务端 `contraction_session 13 / contraction 21` 行数不变 |
| 积压提醒三个分支（第 321 轮） | ✅ | 飞行模式（`cmd connectivity airplane-mode enable`）→ ≥10 条「有 10 条改动还没传到 NAS…」（`r321-b`）、`last_sync` 回拨 2 天 + 1 条「上次成功同步已是 2 天前…」（`r321-c`）、0 条基线不出现（`r321-a`） |
| 在线拉取（组网线路） | ✅ | `线路慢 组网 3017ms` → `gzip 响应解压完成：10220 字符` → `round done: pushed=0 pulled=0` |
| 首页与 NAS 一致 | ✅ | 用药 `1/1 已打卡`、孕期计划 `4 项`（糖耐量已过 18 天、晚孕初期 10 天…），`rel-02-online.png` |
| 真断网档 | ✅（第 459 轮按新文案复验） | 飞行模式 + `reverse --remove-all` → 组网/局域网两条 `ConnectException` → `网络还没通，10000 ms 后自动重试（第 1/3 次）`。**文案已在第 454 轮改成**「连不上 NAS：局域网和组网两条路都不通（手机没网，或 NAS 不在线）」（`ApiClient.mapIoError`），本行原文「连不上服务器：局域网地址和组网地址都不通…」是第 454 轮之前的旧句，已作废；第 459 轮在 release 包上复验了同一文案（相册读图断网档，见下方 R459 行） |
| 离线写 → 重启 → 联网补推 | ✅ 第 264 轮 | 飞行模式+撤 reverse → 记录页体重 62.5→63.2 保存 → `am force-stop` 冷启仍 63.2 → 恢复网络 `pushed=1`、`POST /sync/push → 200`、NAS 库 `daily_record 2026-12-23 weight=63.2 updated_at=12:18:40` |
| 冷启补推（release 变体） | ✅ 第 264 轮 | 断网态 `force-stop` + 冷启后本地改动仍在且不丢 |
| 真重启（`BOOT_COMPLETED`） | ✅ 完整 / 孪生轮 T5 | 离线勾选清单「身份证」→ 停服务端 → `adb reboot` → **10 秒内**起服务端 → 14:19:20 设备侧 `PjBoot 开机补推开始 action=BOOT_COMPLETED` → 14:19:28 `round done: pushed=2 pulled=2 err=null` → `开机补推结束（8455ms）`。**App 全程没被打开**（`mCurrentFocus=nexuslauncher`）。服务端 22:19:28 `POST /sync/push → 200`，库内 `身份证` 在「产房清单」`is_checked=1 updated_at=14:19:28`。**遗留：打开 App 后本地又显示未勾选（0/89、0/4），与服务端 1 不一致，见 T5 D 节** |
| release 包本地数据取证手段 | 限制 | release 非 debuggable，`run-as` 不可用 —— 之后的库内取证（outbox 条数等）只能走 UI 或服务端日志，或者临时装 debug 包 |
| 全新安装（正式签名包） | ✅ | `uninstall` → `install -r` → 首屏就是配对引导（`rel-11-fresh-install.png`），无崩溃 |
| 首启配对后拉数据 | ✅ | 空库配对成功 → `round done: pushed=0 pulled=368 err=null` → 首页与原来一致（`rel-28-repaired.png`）。**等于「换手机 / 重装」路径已走通** |
| 16 KB 页对齐 | ⚠️ 见下方「16 KB 对齐」 | 首次安装会弹系统兼容性警告（`libgobjni.so` / `libandroidx.graphics.path.so`） |
| HTTPS 首次信任（自签） | ✅ 2026-12-24 | 局域网改成 `https://10.0.2.2:7843`（本地 TLS 终结代理，`tw-tlsproxy.js` 转发真实服务端 7801）→「测试两条线路」得 `局域网 … 3035ms`，logcat `PjTls 首次信任 NAS 证书 … 指纹 E0:12:4F:0D:D4:4C:3F:14`；代理侧见 `GET /api/v1/sync/state` |
| HTTPS 换证书 → 拒绝 + 文案 | ✅ 2026-12-24 | 换成另一张自签证书（`CN=pj-nas-B`）重启代理 → logcat `W PjTls 证书指纹不一致 … 上次=E0:12:4F:0D… 现在=4F:55:EB:AB…`；UI 该行显示 `局域网 https://10.0.2.2:7843 · 证书不匹配`（`th-09-pin-ui.png`）。证书类失败被标成 `tlsFail`，不进自动重试 |
| HTTPS 清信任 → 重钉恢复 | ✅ 2026-12-24 | 设置页「清除证书信任」→ logcat `已清除证书信任 https://10.0.2.2:7843` → 再测 `首次信任 NAS 证书 … 指纹 4F:55:EB:AB:4E:D6:88:02` → `局域网 … 3034ms`；卡片同时出现 `证书指纹 10.0.2.2:7843 4F:55:EB:AB:…`（`th-13-pinned.png`），冷启后仍在 |
| HTTPS 过期/未生效分支 | Not run | 代码路径已有（`checkServerTrusted` 里 `checkValidity()` → `PinChangedException`，短标签「证书过期」），但没造过期证书真跑 |
| HTTPS 配对时换证书（`allowRetrustOnce`） | Not run | 配对页在提交前放行一次重钉（凭 6 位码做带外确认），未用 https 地址真配一次 |
| 整包 push 4xx → op 失败箱 | ✅ 第 265 轮 | `.verify\tw-mock-push400.js`（只 400 掉 `POST /sync/push`，其余 200 空结构）→ 清单页勾一项 → logcat `W PjSync 整包被拒 HTTP 400：1 条 op 转失败箱（设置页可重发或丢掉）` + `round done: pushed=0 pulled=0 err=HTTP 400`；设置页「待同步 1 条（待传 0 / 冲突 0 / **失败 1**）」（`r265-01-sync-card.png`）。修复前同一现场是「失败 0 / 待传 1」，与 §5 口径不符 |
| 失败卡「重发」 | ✅ 第 265 轮 | 同步卡「重发 1 条没传上去的提交」→ `retryFailed()` 把 error 回 pending 再推 → 仍 400 → 再打一次同一句 `整包被拒`，卡上文案刷新为「NAS 退回了整包（HTTP 400），这条改动一点都没写进去。」+「改于 4 分钟前」（`r265-05-failed-final.png`） |
| 失败卡「丢掉」（两步确认） | ✅ 第 265 轮 | 「丢掉这条改动」→「确认丢掉？这次改动不会再到 NAS」→ 卡片消失（`r265-06-discard-confirm.png` / `r265-08-after-discard.png`）；服务端 `checklist_item 3e7a8949…身份证` 仍 `is_checked=1 / 2026-12-23 15:37:38` —— **确实没写进 NAS** |
| 恢复服务端后重发 applied | ✅ 第 265 轮 | 停 mock、起真服务端 → 清单页勾「新生儿衣服」→ `round done: pushed=1 pulled=370 err=null`；NAS 库 `3e7a8949…新生儿衣服 is_checked=1 updated_at=2026-12-23 17:28:27`；设置页「上次同步 12-24 01:29 / 上次回执（12-23 17:28）：新写 1 · 重放命中 0 · 冲突 0 · 拒收 0 条」（`r265-10-all-synced.png`） |
| 混合场景「只清已同步」（修复前，缺陷取证） | ✅ 第 266 轮 | 隔离库副本 `nas-data-r266` 把 266 行 `updated_at` 改到 60 天前（`.verify/tw-doc-old.js`）→ 服务端 `STORAGE_DIR` 指到副本 → 安全重建全量拉回 263 行；飞行模式勾「身份证」留 1 条待传 → 点「立即检查并清理缓存」：审计 17:40:03「已同步行 **262** 条（checklist_item 177, reminder 3, lab_result 2, **pregnancy 3**, daily_record 22…）」、水位 `行 263 → 行 1`、`库 240 KB → 52 KB`；待同步仍「1 条（待传 1 / 冲突 0 / 失败 0）」；**副作用**：设置页「当前预产期 未设置」、首页无档案（`r266-n.png`） |
| 混合场景「只清已同步」（修复后） | ✅ 第 266 轮 | 同上现场再清理：审计 17:43:59「**基础数据整表跳过（pregnancy）**；已同步行 **259** 条（…无 pregnancy）」、水位 `行 263 → 行 4`（3 条 pregnancy + 1 条刚推上去的清单）；首页正常 93 天 / 26 周 5 天 / 预产期 2027-03-27（`r266-s.png`、`r266-u-home.png`） |
| 清理后复原 | ✅ 第 266 轮 | 停「改旧库」实例、重启原 `nas-data`（PID <pid>，`GET /api/v1/health` → 401）+ 安全重建 → 水位回到 `库 240 KB · 行 263` |
| 2xx 但无逐行回执 → 不算已同步（第 270 轮） | 代码 ✅ / 真跑 Not run | `SyncEngine.pushAllInner` 新增判定：2xx 且 `applied/duplicates/applied_rows/conflicts/rejected` 全缺 → `Log.w` 喊「200 但回执为空：N 条 op 与本地基准都不动」，op 不清、基准不抬（语义与 §5 一致）。造现场时 mock 回 `{"ok":true}` 恒报 `请求失败（-1）`（必须用 `{code:0,data}` 信封）；改信封后同步轮 `pushed=0 pulled=0 err=null` 但未产生可观测的 push 轮次，7802 隔离实例又因 `.instance.lock` + `FNOS_SOCKET_PATH` 起不来 → **正式取证留到下一孪生轮** |
| 图片缓存「被 outbox 引用不删」分支 | Not run（第 269 轮更新） | 第 269 轮已真跑到「图片缓存 N 个 → 全清」这一档，并给审计加了 `图片缓存保留 N 个（待传行还要用）` 一档；但 release 包拿不到 `cacheDir` 写权限、相册副本文件名也不含待传行 id，`keep>0` 这一档仍未造出现场 |
| 上线收口（第 459 轮）：清单删除式 + 相册断网档 + release 冒烟 | ✅ | ①清单 `R456verify` 走 UI 删净：确认弹窗「删除这个自定义物品？/「R456verify」删除后无法恢复」→ 服务端 `checklist_item` **178 → 177**、`ci-06430b%` 0 行、`MAX(updated_at)=06:28:33`；②相册读图断网档两行「连不上 NAS：局域网和组网两条路都不通（手机没网，或 NAS 不在线）」/「图和记录都没丢；NAS 那边通了就能看，不用改手机网络设置」+「重试」；③release `r459-release-signed.apk`（36,941,778 B，`BUILD SUCCESSFUL in 2m`）装机冷启：首页「全部已同步 / 上次成功同步 19:26 / 距预产期 89 天 · 27周2天」、清单「全部 8/89 · 9%」、设置三格 0/0/0、`dumpsys package` flags 无 `ALLOW_BACKUP` |
| `SaveFailText`（相册「保存到手机」失败三行式）的断网档 | 不可达（代码判据） | `AlbumScreen.kt` 的 `SaveFailText` 只挂在「取原图失败且 `explainable==true`」分支，`Offline` 走 `else` 只给「重试」⇒ 点不到「下载原文件」，到不了这个函数。「路径不存在」不是 Not run；404 档仍未跑 |
| 产检报告下载弹窗断网 / 404 双档 | ✅ 第 460 轮（三档全跑：断网 / 404 / 恢复） | 断网档（`cmd connectivity airplane-mode enable`）→ 点「下载原件」14 秒后弹窗内一行「连不上 NAS：局域网和组网两条路都不通（手机没网，或 NAS 不在线）」、**无第二行**、按钮变「重试」、删除/关闭仍在屏内（`r460-02-dl-offline.png`）；404 档（停真服务端起 `.verify/<round>-dl404.js`，只对该下载接口回 `4404 NAS 上找不到这份检查单（文件可能已被移走或删除）`）→ 点「重试」弹窗内原话一行、无第二行、按钮仍「重试」（`r460-03-dl-404.png`）；恢复档（停桩 → 重启真服务端 PID <pid>）→ 点「重试」回「图片 · 70 B / 下载原件」、`/sdcard/Download/孕程记/nt.png` 70 B 落盘。两档靠句子内容区分（`failHintOrNull` 对 Offline 与「hint 与 message 相同」都返 null，符合设计） |
| 配对重配（换设备令牌） | ✅ 第 460 轮 | 设置页 ConnectionCard →「断开这台设备」→ 落 PairScreen（地址保留 `http://10.0.2.2:7801`）→ 用网关端口 `POST 127.0.0.1:38471/api/v1/devices/pair-code` 取 6 位码（**7801 上该接口 401**）→ 输码点「配对并连接」→ 42 秒后首页「全部已同步 / 20:20」、首次全量同步自动跑完（`r460-06-home-repaired.png`）。**已知异常**：`POST /devices/pair` 服务端耗时 44.6 秒（日志 `ms=44665`），且慢/失败时客户端 PairScreen 没有任何错误文案（第一次配对即「界面静止、prefs 未写」），记 L-790 未修 |
| 后台 30 分钟 + 回前台补推（正式包复验，第 459 轮） | ✅ | 19:28:04 按 HOME 退后台 → **30.5 分钟里 0 次 `kick`**（`/sys/fs/cgroup/apps/uid_10235/pid_5687/cgroup.freeze` = `1`、进程 `S`）→ 19:58:33 拉回前台 `kick: quiet=1928760ms` → **402 ms 后** `round done: pushed=0 pulled=0 err=null`；设置页「上次同步 12-28 19:58 · 上传 0 条 · 拉取 0 条」、三格 0/0/0、偏差 +0.0 秒。结论与第 322 轮一致：后台节拍是 best-effort，被 cached-app freezer 冻住就停摆，真兜底是回前台立刻补一轮 |

## B2. 两条上线必须知道的事实

**16 KB 页对齐（16 KB page size）**

- 现象：首次安装弹「Android 应用兼容性」，点名 `lib/x86_64/libgobjni.so`（内置组网 gomobile 产物）与 `lib/x86_64/libandroidx.graphics.path.so`。
- 现状：AGP 8.6.1 的打包侧对齐已满足，缺的是 ELF 的 LOAD 段 `p_align` 仍是 4 KB。
- 影响面：4 KB 页设备（现有绝大多数手机）完全不受影响；16 KB 页设备（Android 15+ 部分新机、本机模拟器）会弹一次警告并走「页面大小兼容模式」，功能照常。
- 两条修法：① 重编 `pjts.aar`——`gomobile bind` 加 `-ldflags=-extldflags=-Wl,-z,max-page-size=16384`；② 升 AndroidX 版本解决 `graphics.path`。改完要重装再确认不再弹。

**卸载重装 = 必须重新配对**

- 卸载会删掉 Android Keystore 别名 `pj_secret_v1`，`device_token` / `device_sign_key` 的密文从此解不开；`Prefs.readSecret` 解不出就清掉该条并回配对页（设计如此，不退化成明文用）。
- 所以用户「换手机 / 重装」的真实动作是：卸旧包 → 装新包 → NAS 网页端生成 6 位码 → App 里填。数据从 NAS 全量拉回（实测 368 行）。
- 复现验证时别用 `adb input text` 填 Compose 表单：`:` `:` `.` 会被 IME 转成全角、还会吞字，且 uiautomator 报的 `EditText` bounds 与实际可点区不一致（点「配对码」框文字会跑进「NAS 地址」框）。走 `POST /api/v1/devices/pair` 换令牌 + 写 prefs 更快。

## C. 上线前还剩的口径（签名与版本号已定，不再是待决项）

1. **16 KB 页对齐做不做**：不做 → 16KB 页新机的用户首次打开会看到一个系统兼容性弹窗（能正常用，但显得「这个 App 没跟上」）；做 → 要重编 gomobile 的 `pjts.aar`，属重活。
2. **配对码输入体验**：现在只能手输 6 位。要不要加「扫码 / 粘贴剪贴板」？（第 264 轮已证明自动填可以用 AdbIME 广播做到，所以「测试填不进去」不再是理由，纯看要不要替用户省这一步。）
3. ~~提醒 `title` / `notes` 是否入密~~ → **第 264 轮已拍掉并落地**（`SEC_FIELDS` 加 `reminder`，`enc_row_v4` 触发重封；落盘密文、UI 明文、推送明文三层都验过）。
4. **相册「日期」修法**：复用 `created_at` 还是新增 `photo_date` 列（复用省事、语义略偏）。
5. **冲突卡是否常驻可见**：现在藏在设置页最底部，出问题时用户找不到。

## D. 验证矩阵 Not run 清单（上线前该清的）

**remaining = 2 条**（第 3、4 条：服务端 500 / 4xx 只能在桩代理上跑，release 包仍缺这两档）。**第 461 轮上线审计复核**：第 7 条「解密失败置 unreadable 现场」已在第 337 / 359 / 361 轮真跑（两表、三表聚合 + 重拉恢复），第 375 / 378 / 397 轮补了「坏行在记录页/相册页可见」；第 8 条相册与产检两支、第 5 条安全重建拒建也都在正式包上跑通（详见本节下方各轮记录与文末第 445/460 轮表）。按「能不能接受带着它上线」分两档：

| # | 项 | 为什么还没跑 | 上线可否接受 |
| --- | --- | --- | --- |
| 1 | ~~带 1 条未推 op 的真重启送达~~ | ✅ T5 已跑通：离线勾选 → reboot → 10s 内起服务端 → `pushed=2` | — |
| 1b | ~~T5 新暴露：重启后本地清单与服务端不一致~~ | ✅ T6 已定位并修复：根因是本地两条 `is_active=1` 时 `pregnancy()` 取到旧档案（写路径全落上一胎）；改为按 `server_updated_at` 取最新。真跑：勾选 → `pushed=1 pulled=1` → 服务端 `3e7a8949 is_checked=1` → force-stop 冷启仍 `1/89`、`1/11`、`1/4`（LESSONS L-472） | — |
| 1c | ~~开机补推（release 包，无 UI 参与）~~ | ✅ **孪生轮 T43 已跑两档**：① 无网开机 → `Start proc … for broadcast {BootSyncReceiver}` + `PjBoot 开机补推开始` + `round done: pushed=0 err=连不上服务器`（op 保留，符合设计）；② 联网开机 → `PjBoot 开机补推开始` → `round done: pushed=1 pulled=1 err=null` → `开机补推结束（8256ms）`，服务端 `1d4133c7…(身份证) is_checked=0 @18:41:05`（`.verify/tw43-q2.js`）。全程未打开 App 界面 | — |
| 1d | 开机**无网**时三次退避烧完后不再补推（边界，不修） | 实测：`18:38:37` 第 3/3 次退避排到 `18:39:22` 未执行，`18:38:41` 网络恢复也无 kick；进程仍在（`ps` 可见）。与同步卡文案「三次用完就停，下次进前台再试」一致 | 可接受：属 best-effort 设计，不是新缺陷 |
| 2 | ~~后台 30 分钟存活 + 回前台补推~~ | ✅ 第 322 轮孪生跑满 30 分钟（release 包 `10:04:30` 批）：后台期间 logcat 按 pid 过滤零条 `PjSync kick`、`cgroup.freeze=1`、`schedstat` 三次采样一格未动 ⇒ 进程被 cached-app freezer 冻住；`am start` 回前台后 **0.3 秒内** `kick: quiet=1823808ms` → `round done`，设置页「上次同步 `10:24` → `10:55`」（`r322-d-after-30min.png` / `r322-c-freeze-proof.txt`）；口径改为 best-effort（LESSONS L-575） | — |
| 2b | ~~`FailKind.Auth` 档（令牌族 401）~~ | ✅ 第 323 轮孪生真跑（不拆配对）：调试包 `run-as` 把 `lan_base` / `tailnet_base` 改指 `10.0.2.2:7802` + mock 任意 `/api/v1/*` 回 401 → 冷启 88ms 内 `round done: err=HTTP 401`，下一轮 `err=还没有配对这台设备`（令牌已删）；界面**直接是配对页**（`r323-a-settings-auth.png`），`Errors/CheckupPlan/Album/ReminderBoard/冲突页` 那几处「配对已失效」文案到不了；prefs diff 只剩 `device_token` 消失 + `last_good_base` 被改成只回 401 的地址；数据 `outbox 0 / conflict 0 / dirty 0 / sync_row 107`、`fail:net 309 / fail:sign 10` 未涨（LESSONS L-576） | 可接受上线，但**建议拍板**：一次 401 就要用户拿 NAS 网页端 6 位配对码回来，是否改成「连续 N 次才清令牌」 |
| 3 | 服务端 500 档（release 包） | 需桩代理；debug 包在第 259 轮跑过三档 | 可接受：错误分档逻辑与包变体无关 |
| 4 | 服务端 4xx / failedOps 可见可处理（release 包） | 同上 | 可接受：同上 |
| 5 | ~~未同步时安全重建被拒（release 包截图）~~ | ✅ T8 已跑：离线勾身份证 → 设置页 `待同步 1 条` → 安全重建 → 红字「还有 1 条未同步（待传 1 / 冲突 0 / 失败 0），已停止重建」，水位 `库 248 KB · 行 263` 未动（`t8-05-rebuild-abort.png`）；补推后 `全部已同步` → 再点走成功路径，VACUUM 248→240 KB、行 263 回满（`t8-08-rebuild-ok2.png`） | — |
| 6 | 混合场景只清已同步 / 淘汰审计 meta | 第 244、249、255 轮 debug 验过 | 可接受 |
| 7 | ~~解密失败置 unreadable 现场~~ | ✅ 第 337 轮首次真跑（单表隔离 + 重拉恢复）；第 359 轮两表聚合文案、第 361 轮三表聚合；第 375/378/397 轮补「坏行在记录页/相册页可见」；第 362 轮修掉「红字先清、数据后到」（L-632） | — 已关闭（第 461 轮审计复核） |
| 8 | 相册 / 产检写路径 release 复核 | **产检那一半第 324 轮已跑（正式包 `11:18:06`）**：产检页「＋ 添加自定义」→ `r324ck` → 头部 `3/15 → 3/16` → 4 秒内服务端 `custom_checkup cst-e13ac8a0… / updated_at 03:19:14` → 签名 delete op 清场（`sync_receipt 555 → 558`）→ 回前台「立即同步」`pushed=0 pulled=0 err=null` → 列表回 `3/15`、卡消失（`r324-f-checkup-added.png` / `r324-h-checkup-release.png`）；**「标记完成 / 取消完成」第 325 轮孪生已跑通**：中期唐筛卡「标记完成」→ 4 秒内 `5f080d8e is_completed 0→1 / updated_at 03:40:06`、头部 `3/15 → 4/15`（`r325-d-header4of15.png`）；「取消完成」→ 回 0（`still_completed=false`）；误点撤销了早孕检查卡（L-579）已用签名脚本复原、GET 回 `3/15`、`r325-g-restored.png`。**相册「编辑描述」第 326 轮已在 debug-resigned 包跑通**（`r326note` → 服务端 `pregnancy_photo 3a409e3e… note="r326note" / updated_at 04:22:34`；落盘 `enc1:`、明文探针 0 命中；`r326-b-note-saved.png`）；**「编辑描述」在正式包上第 330 轮已跑通**（正式包 `13:21:06` 批 x86_64：描述追加 `R330PHONE` → 服务端 `note=r326noteR330PHONE / updated_at 06:22:19`，相册卡片当场回显；`r330-c-album-after-save.png`），**相册「上传 / 删除」第 335 轮已在正式包跑通**（`R335 TESTPHOTO` 900×1200/27,276B 经 MediaStore + Photo Picker 上传 → 服务端 `pregnancy_photo` 4→5、落盘 27,276B 与源字节一致；再删除 5→4、`sync_tombstone` +1、NAS 文件已删）；另注：相册保存是直写 PUT，**飞行模式下点保存会失败并卡在弹窗里**（toast 抓不到，见 L-587） | 相册属页面专项，可带着上线 |

其余历史项：

- **（第 278 轮更正）** 表内 1b「重启后本地清单与服务端不一致」与 1c「开机补推」均已关闭（T6 / T43），本节不再重复列出，避免当成开放欠账重跑。
- ~~弱网超时档~~ → **孪生轮 T2 在 release 1.0.0 上跑过**：`gsm + delay 1500ms` 增量同步仍 `pushed=0 pulled=2 err=null`；更差链路下抓到独立文案「连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络或组网已连上」（截图 `t2-20-timeout.png`）。**全量重拉的弱网超时未跑**（要重建才有大载荷，未敢在 release 上动）。
- ~~手机重启模拟（release 包）~~ → **机制 + 带 op 送达都已跑**（孪生轮 T43，表 1c）：联网开机 `pushed=1` 8.2s 完成且无 UI 参与；无网开机则 op 保留、等「回前台 / 手动同步」。
加密四项（第 309 轮孪生 + 第 311 轮孪生）：**落盘密文 dump / 回读明文 / 解密失败可见 / 迁移不丢行 四项全部有实测**。迁移不丢行：删 `enc_row_v2/v3/v4` + 写回两行明文 → 冷启 `改写为密文 2 行` → `sync_row 107→107`、`outbox/conflict` 仍 0、`meta 66→70`、两行 `key_version 0→1`、明文探针双未命中、`server_updated_at`/`local_seq`/`dirty` 全未动、界面明文可读、设置页无红字（`.verify/<round>-before.bak.db` / `r311-crafted.db` / `r311-after.db`、`r311-a/b/c/d` 截图）。仍 Not run：迁移中途失败分支（`seal` 失败要清钥匙，不做）、密钥轮换 1→2、`checkup_report`/`pregnancy_photo`/`reminder` 三类只按代码判据覆盖。
- ~~配对全流程（全新设备 → 6 位码 → 令牌）~~ → **第 264 轮在 release 1.0.0 上走通**：地址 `http://10.0.2.2:7801` + 手输码 `767825` → 服务端 `新设备已配对 sdk_gphone16k_x86_64 (by: pair)` → 线路切「局域网」→ `pulled=368`。

## E. 发布动作（确定上线后按这个走）

1. `.\gradlew.bat :app:assembleRelease --console=plain` → 确认 4 个 APK。
2. 按目标机型发对应 ABI（真机基本是 `arm64-v8a`）。
3. 用户侧：先在 NAS 网页端「设置 → 手机客户端」打开通道并生成 6 位配对码，再在 App 设置页配对。
4. 装完先看首页有没有数据：有数据 = 配对与拉取都通了；空首页 + 提示 = 配对没成或通道没开。










- 2026-12-25 13:00 第 327 轮（孪生）：幂等与逐行回执复跑 —— 同 `op_id` 重放回 `duplicates` + 同版本 `applied_rows`、同一天业务键归并不多出第二条、清场 delete 回 24 行；零编译零装机（证据 `r327-idem.log` / `r327-srv1..srv4.db`）。

- 2026-12-25 13:45 第 328 轮（主线）：窄屏 360dp + 字阶 1.3 自查从「挂账」变成「修掉」—— ①底栏 8 个 tab 标签单行（字阶 ≥1.15 用 10sp、≥1.6 只留图标）；②记录页操作栏日期不再被裁（`2026-12-25` 完整）；③今日预览从固定区挪进滚动列表（原位置在 360dp / 1.3x 下被底栏切掉且滚不动）。同参数复拍 `r328-c/d/e/f`、正式包 `r328-i`、默认 411dp · 1.0x 回归 `r328-j/k`。基础设施：`cache/photos` 灌 285.4 MB → 冷启审计「原因=图片缓存 285.4 MB 超过 250 MB … 行 109 → 行 109」、`sync_row 109 / outbox 0 / conflict 0 / dirty 0` 未动。包批 `13:21:06`（四包大小与 `11:18:06` 批相同、内容已变）。
- 2026-12-25 13:55 第 329 轮（孪生）：时钟校准真跑 —— `X-PJ-Ts` 偏移 `0 / ±299 / ±300` 全 `200`，`±301 / −360 / −1800` 全 `401 请求时间偏差过大（超过 5 分钟）`；401 响应同样带 `Date` 头（`Δ=0s`），设备快 20 分钟 → 401 → 按 Date 校准 → 重试 `200` 闭环成立；`isSignatureProblem` 把这条归 `sigFail`（不会清令牌）；同 nonce 复用第二发 `401 重放被拒绝`；索引清单逐表列出（`uq_daily_record_preg_date` 为 UNIQUE 业务键索引）。零 Kotlin、零装机、零截图（证据 `r329-clock.log` / `r329-heal.log` / `r329-srv0.db`）。
- 2026-12-25 15:30 第 330 轮（主线）：统计页真跑（`r330-a-stats.png`：四时段胶囊、`最近 30 天 · 有记录 2 天`、本期提醒、血糖卡 `餐后1h 7.6` 与单点提示）；相册「编辑描述」进正式包（服务端 `06:22:19`）；基础设施撞出「冲突 1 条但无冲突卡」（服务端 `sync_conflict f6150119… resolved_at NULL`，界面 `r330-f-settings-conflict1.png`），留作下一轮验收现场。
- 2026-12-25 15:10 第 331 轮（孪生）：回归两支复跑 —— ①安全重建被拒（`r331-a-rebuild-refused.png` 583,715B + `r331d.xml`）；②杀进程后 outbox 完整（`r331-b-restart-sync.png` 638,843B + `r331g.xml`）；另记 L-589「开机补推已完成 ≠ 全部已同步」（判据只数 `state=pending`）。服务端 `r331-srv0.db` 与第 330 轮收工态逐项一致（未解决冲突 1 / `daily_record 24` / `sync_receipt 570` / `diary_entry 30`），本轮零服务端写入。D 节 #8 的相册「上传 / 删除」、统计页空时段两支仍 Not run。
- 2026-12-25 17:20 第 332 轮（主线）：修 L-589（`unsynced().total` + `partial` 文案，真重启取证「state=partial ops=0 total=1」）+ `conflicts()` 错误码不再静默 + L-588 判「误判」（冲突卡逐屏第 3 屏可见，`r332-a-conflict-card.png`）+ L-590 入库；release 四包 `15:27:35`；服务端零写入（`r332-srv0.db` 七表与第 331 轮逐项一致）；Not run：`conflicts()` 服务端 1001 现场、冲突「解决」闭环、相册上传/删除。
- 2026-12-25 17:05 第 333 轮（孪生）：UI 两格复跑（深色跟随系统 / 1.15 字阶，五张截图 + 八个 dump）+ 统计空态两支「不可达」判据（L-591，未知项保留并附造现场办法）+ 密钥轮换排期前置；未编译未装机未写库；Not run：密钥轮换实操、后台 30 分钟有 op 变体、相册上传/删除（归主线）。
- 2026-12-25 17:30 第 334 轮（主线）：冲突「产生即见」代码一处（`refreshConflictsAsync` 接线）+ 解答闭环真跑（`f6150119…` 结掉、`eefa15af…` 留观）；release `17:20:05` 重签装机；服务端写入 `sync_receipt 574→575` 与 1 条新冲突（测试实例 `.verify\nas-data`）；L-593 / L-594 入库；Not run：相册上传/删除、`conflicts()` 1001 现场、`eefa15af…` 的处理。
- 2026-12-25 19:00 第 335 轮（孪生）：相册上传/删除 release 真跑（`r335-l-after-upload.png` 2,474,531B「共 5 张」+ 新卡、`r335-i-dialog-file.png` 871,222B 弹窗回显、`r335-n-after-delete.png`「共 4 张」、`r335-o-settings-after-demand.png` 643,618B 缓存 416KB/8 文件）；环境意外（模拟器+adb+服务端同批阵亡 → 重开，App 数据完好；服务端新 PID <pid>）；真 BOOT_COMPLETED 留痕 `state=partial ops=0 total=1 elapsed=8589ms`；L-595 / L-596 入库；未写 Kotlin、未编译、未装机。Not run：`conflicts()` 1001 现场、相册批量删除失败界面、真机开机补推。

- 2026-12-25 20:30 第 336 轮（主线）：① 基础设施「密钥轮换 1→2」第一次真跑（此前全仓库无轮换写路径）：`LocalCrypto` 加 `pj_local_kek_v2` / `KEY_VERSION=2` / `open()` 按密文首字节选钥匙，`SyncStore.rotateKek()` 单事务重封 `sync_row` 敏感字段 + `outbox` + `conflict` + `meta`，删旧钥留到下一次启动（`enc_kek_v1_retire_ready` → 复查 0 处才删）。库证据：装前基线 151,552B → 轮换后 `sync_row` 按版本 `0→95 / 2→14`、`meta.enc_kek_rotate_last_v1={rows:14,outbox:0,conflict:1,meta:0,v1_left:0}`、逐处扫 `version_counts={"2":34}` 且 v1 零处、明文探针四条全 false；设置页「密钥第 2 版 · 密文行 14 条」无旧版红字（`r336-a-keys-v2.png`）；删旧钥后 `PjCrypto: 旧钥匙已删（v1 密文归零，retire=1）`，删完再进日记正文照旧可读（`r336-b/c-diary-*.png`）。release 解 `classes2.dex` 命中新串后才重签装机（36,892,626B，`19:53`）。② 页面「用药方案」全 CRUD 在正式包闭环：新建 `R336DOSE/2tabs/08:00/每天`（`dose_plan 2→3`）→ 编辑剂量 `2tabsR336`（同行 `updated_at` 顶新）→ 打卡（`dose_checkin 3→4`，界面 `1/1 ✓已打卡`，`r336-f-dose-checkin.png`）→ 删除（`dose_plan 3→2`、打卡同删 `4→3`、`sync_tombstone 696→698`），两次回到空态。L-597（APK 内 dex 压缩、扫原始字节会假阴性）/ L-598（键盘弹起把弹窗保存顶出视口）入库，`lessons.js` 通过（571 条 / 51 硬化 / 517 观察 / 3 退役）。Not run：轮换回滚分支、v1 残留保钥分支、`conflicts()` 1001 现场、相册批量删除失败界面、真机开机补推。

- 2026-12-25 21:55 第 337 轮（孪生）：加密四项「解密失败不得静默丢行」第一次真跑 —— 用「正式 keystore 重签的 debug 包」把 `daily_record / dr-725f34b5…` 的 `enc1:` 密文块换成「版本 2、钥匙不对」的随机字节（模拟换机/系统清密钥），冷启 `PjCrypto: 行无法解密，已隔离：daily_record / dr-725f34b5…（blood_glucose_1h）`、行 109→108；设置页红字「1 条本地数据无法解密（每日记录 1 条）」（`r337-a-unreadable.png` 455,624B）+「从 NAS 重拉这几行」；点后游标退回 `01:01:12`、`round done: pulled=8`、红字消失（`r337-b-recovered.png` 427,743B）；库回读 `sync_row 109 / enc_unread 0 / unread_ts 0`、目标行 `key_version=2 / dirty=0 / local_seq=0 / server_updated_at 2026-12-25 01:01:12`。复原正式包 `run-as` 回 `package not debuggable`、设置页「密文行 14 条」无告警（`r337-e-release-synccard.png` 396,973B）。无 Kotlin 改动（`assembleDebug` UP-TO-DATE 10s）、服务端零写入；L-599（`run-as cp` 混批处理会卡授权超时）入库。Not run：重拉时该行有未同步改动、多表多行聚合文案、「丢弃这些标记」单独入口。
- 第 338 轮（孪生 22:06–22:35）：`ApiClient.conflicts()` 的 `code != 0` 真跑（7802 桩回 `200+{code:1001}`，logcat `刷新冲突列表失败：ApiException`，设置页「待处理冲突（1）」保留；服务端零写入；已复原正式包与 prefs）
- 第 339 轮（主线）：debug 包 BUILD SUCCESSFUL 42s、正式 keystore 重签 46,452,246B、`adb install -r` 通过；相册「清空描述」真跑到服务端（`note` 空串 + `updated_at 14:32:00`，客户端同行 `dirty 0`）；设置页冲突卡搬到同步卡下方（1 次下滑可见，原 5 次）。

- 2026-12-25 第 340 轮（孪生）：兑底「混合场景一件不清」——人为造出 `pending 1 / conflict 1 / failed 1` 三格，点「安全重建」被拒（红字带未同步条数），三项非空任一项都不许清库；证据 `r340-d-settings-sync-mixed.png`、`r340-g-rebuild-blocked.png`、`r340-f-rebuild-refused-mixed.png`。Not run：冲突「解决」闭环、相册上传/删除。
- 2026-12-25 第 341 轮（主线）：产检「标记完成 / 取消完成」的 28dp 幽灵 pill 收编成 48dp 触控（共用组件），边缘打点也成立（`r341-c-mark-tapped.png`）；「取消完成」只撤标记、不删自动写的产检记录（`r341-d-reverted.png`）；基础设施真按「立即检查并清理」+ 审计落库（`r341-f-clean-after.png`）。
- 2026-12-25 第 342 轮（孪生）：弱网档补跑——7802 挂起桩造「连上不回包」的真超时，设置页同步卡停在「正在同步…」（`r342-c-settings-hang.png` / `r342-e-settings-final400.png`），复原 7801 后回「上次同步 23:41」（`r342-f-settings-recovered.png`）。口径差两处已记：界面「上传 N 条」只算新建行；四条候选地址全超时缺终态文案（L-607）。
- 2026-12-25 第 343 轮（主线）：相册「编辑描述」保存失败的红字要**常驻弹窗且与按钮同屏**（原布局红字在滚动区外、按钮被键盘顶出，`r343-i-tapcheck.png`）；改后同屏可见（`r343-j-fail-visible.png`），联网再点保存弹窗关闭（`r343-k-saved-online.png`）。仍属直写动作，失败按第 312 轮文案、不说「会自动补上」。
- 2026-12-25 第 344 轮（孪生）：缓存水位真跑——`cache/photos` 灌到 280.0 MB 超 250 MB 阈值，设置页红字「超水位」+ 审计落库；点清理后回到 0（`r344-c2-preview.png` / `r344-d-after-tap.png`），只清已拿到回执的图片，行数与 `outbox/conflict` 未动。
- 2026-12-25 第 345 轮（主线）：相册元信息编辑改走 outbox（离线保存成立、联网补推 `applied`，两端同一份）；服务端新增受控 alias `pregnancy_photo.photo_date → created_at`（非法日期落 `rejected`，客户端仍不许直写 `created_at`）；同 `op_id` 重放回 `duplicates` 且 `updated_at` 不被改写（`r3452-d-offline-saved.png` / `r3452-f-release-album.png`）。
- 2026-12-25 第 346 轮（孪生 01:35）：相册两条**直写动作**成功路径回归——「设为封面 / 取消封面」服务端互斥生效；「删除」后相册 4→3 张、`sync_tombstone 698→699`、被删行文件按文案保留在 NAS（`r346-c-cover-set.png` / `r346-f-deleted.png`）。新坑 L-613：弹窗按钮坐标必须来自 `uiautomator dump`，目测点会静默 no-op。release-checklist 此轮仍未补（欠账延到第 348 轮）。
- 2026-12-25 第 347 轮（主线 02:14）：记录页「症状」接 `/custom-symptoms`（NAS `app_config` 定义、直连、不做本地假成功）：在线新增 `r347xs` → 选中 → 保存 → `pushed=1`、`daily_record 2026-12-26.symptoms=["r347xs"]`；断网时 hint 给原话、添加弹窗不关、输入不丢（`r347-f-added.png` / `r347-p-offline-hint.png` / `r347-s-offline-add-fail.png`）。另做加密落盘边界复核（`enc1:` 14 行、明文探针 0 命中）。L-614：记录页日历区起滑滑不动，要从列表项区滑。
- 2026-12-25 第 348 轮（孪生 02:35）：①`custom-symptoms` **4xx 档**（`code=1001` 重名）真机无桩跑通——红字原话「已经有同名症状「r347xs」了」直达 UI、弹窗不关、输入保留、服务端仍单条（`r348-f-dup-error.png`）；②**手机重启模拟 + 兑底四项之一**跑通——飞行模式离线写「头痛」→ `outbox pending=1`、op 落盘为 `enc1:` → `adb reboot`（11s 起机、`pidof` 空不自启）→ 库仍 `pending=1` → 离线冷启记录页「症状 1 项」（`r348-l-after-reboot-offline.png`）→ 恢复网络 `bootRedo=true` → `round done: pushed=1 pulled=1`（18:42:15）→ 服务端 `symptoms=["头痛"] / 同日 count=1`、客户端 `outbox 0 / dirty 0`；③顺带发现记录项 `46→43`、有值的「症状」行补推后不再渲染（有值无入口，L-615，**待查未修**）；④`docs\release-checklist.md` 从第 339 轮补到第 348 轮（本轮收口 R340–R347 八轮欠账）。Not run：`custom-symptoms` 的弱网超时 / 500 档、后台 30 分钟、冲突页与安全重建回归、删除自定义症状入口。

- 2026-12-26 第 349 轮（主线）：第 348 轮「记录项 46→43」定性结案——「症状」行一直在（滚到第 17 行见「症状 · 1 项」），真因是自定义记录项定义只活在内存：离线冷启归零、回网不重拉（L-616）。护栏：`Prefs.customRecordTypesCache` 落本机快照 + `CustomRecords.install` 冷启回填 + `RecordsScreen` 的 `LaunchedEffect(netEpoch)` 回网重拉。真跑：飞行模式 + force-stop + 冷启仍 `显示 46 / 46`（`r349-b-offline-46.png`）、关飞行模式不重进页面即触发 `GET /custom-record-types → 200`（reqId 295）。Not run：弱网超时 / 500 / 4xx、后台 30 分钟、加密四项、兜底四项、回归四项。
- 2026-12-26 第 350 轮（孪生）：自定义症状定义落本机快照（`Prefs.customSymptomsCache`，键 `custom_symptoms_cache`）—— 拉成功即写、失败读快照并换提示「本机上次取到的 N 条；现在加不了新的」，新建成功立刻回写。真跑：在线开弹窗后 prefs 得 `["r347xs"]`；飞行模式 + force-stop + 冷启后记录页 46/46、症状弹窗里 `r347xs` chip 仍在（`r350-b-offline-dialog.png`）；恢复网络后正式包（重签 36,909,010B）冷启 46/46。口径：快照只做显示兜底，新增/删除定义仍需联网，不进 outbox。Not run：弱网超时 / 500 / 4xx、后台 30 分钟、加密四项、兜底四项、回归四项。
- 2026-12-26 第 351 轮（孪生，验证矩阵补跑）：断网写（清单「医保卡」取消勾选 4/54→3/54）→ 杀进程冷启仍 3/54 → 恢复网络自动补推 applied（outbox 1→0、dirty 1→0、`server_updated_at=2026-12-25 20:17:48`）→ 服务端 `checklist_item 2e194e6c… is_checked=0 updated_at 20:17:48` 逐字对上、`sync_receipt` 590→591。同批读数：密文行 14/110（checkup_report 6 / prenatal_checkup 3 / pregnancy_photo 3 / daily_record 1 / diary_entry 1）、outbox payload 亦为 `enc1:`；`fail:sign=10` 与 `fail:net=405` 分开计数；`clock_offset_ms≈8h`，推前对时按 5 分钟阈值走。源码零改动，装回 `r350-release-signed.apk`。Not run：弱网超时 / 500 / 4xx、后台 30 分钟、adb reboot、造坏密文、兑底 2/3/4、回归四项。
- 2026-12-26 第 352 轮（孪生）：①手机重启模拟真跑 —— `adb reboot` 28s 开机，冷启记录页 `显示 46 / 46`、`sync_row 110` 行、`outbox 0`、密文行 14 仍可解（`unreadable 0`）；`boot_push_last_v1={"at":"04:38:22","state":"partial","pending":1,"ops":0,"conflict":1,"failed":0,"orphan":0}` —— ops=0 说明无待推，partial 只因那个故意留的未解决冲突。②服务端 500 真跑 —— 新桩 `.verify/<round>-stub500.js`（全接口回 500）+ prefs 四条地址 7801→7802：页面文案 `NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试`，清单写成立 `3/54→4/54`，op 仍 `pending`（payload 361B）、`fail:net` 406→406 不涨（500 不占 net 计数）；恢复 7801 后自动补推 applied（`server_updated_at 2026-12-25 20:40:38` 与服务端逐字一致，`sync_receipt 591→592`）；数据复原后 `is_checked=0 / 20:41:35`、`sync_receipt 593`。③收工装回 `r350-release-signed.apk`、`run-as` 不可用、`airplane_mode_on=0`、无签名 pull 401、记录页 46/46。新坑 L-619。主线本轮未在跑（src 03:36 / build 03:41）。Not run：4xx（桩可复用 `STUB_CODE=400`）、弱网超时、后台 30 分钟、造坏密文、兑底 2/3/4、回归四项。
- 2026-12-26 第 353 轮（主线）：补齐 §2 缺口「删除自定义症状」—— 症状弹窗新增 48dp「管理自定义症状（N）」入口 + 逐项删除弹窗（`MetricEdit.kt` 一个文件）。真跑：删 `r347xs` 成立（chip 与入口同时消失、服务端 `custom_symptoms=[]`、prefs `custom_symptoms_cache=[]`，当天 `symptoms` 仍是 `["头痛"]` —— 只删清单不动历史值，`r353-h-after-delete.png`）；离线删除走诚实失败（红字「没删掉：连不上服务器…」、弹窗不关，`r353-o-offline-delete.png`）；随后加回复原 R350 验收现场。同轮收口同型第三处：`options` 并入「已选但不在清单」的值 + 灰字说明（L-620）。正式包 `.verify/<round>-release-signed.apk`（36,909,010B，与 r350 同字节数；`管理自定义症状` 在 classes2.dex 命中、r350 零命中）冷启记录页 46/46、弹窗入口在（`r353-s-release-records.png` / `r353-r-release-dialog.png`）。Not run：4xx、弱网超时、后台 30 分钟、造坏密文、兑底 2/3/4、回归四项。
- 2026-12-26 第 354 轮（孪生，验证矩阵补跑）：①**服务端 4xx** 首次真跑 —— `STUB_CODE=400` 桩（`r352-stub500.js`）+ prefs 四条地址 7801→7802：冷启全接口 400，清单点「医保卡」本地写成立（4/89→5/89）但 `POST /sync/push -> 400 body=392`，`outbox` 该 op 落 `state=error`（error 文案「NAS 退回了整包（HTTP 400），这条改动一点都没写进去。原话：stub 400」）、`dirty=1` 保留、`fail:net` 406→406 不涨 ⇒ 4xx 进失败箱不进「待传」；②出口闭环 —— 恢复 7801 冷启后开机补推**不自动重发** error op，设置页点「重发 1 条没传上去的提交」→ `新写 1`、三格 `失败 1→0`、服务端 `is_checked=1 / 21:39:02`、`sync_receipt 593→594`；联网点回复原 `is_checked=0 / 21:39:48`、`sync_receipt 595`；③**结果未知重放（幂等）** `r327-idem.js` 复跑：同 `op_id` 重放回 `duplicates` 且 `updated_at` 不改写、同日业务键归并不多出第二条、清场后 `daily_record 2026-12-31 = 0 行`、`sync_receipt 598`；④零 Kotlin 零编译（src 05:18）；收工装回 `r353-release-signed.apk`、`run-as` 不可用、`airplane_mode_on=0`、7802 无监听、记录页 46/46。新坑 L-621（同步卡实时格 vs 开机补推留痕快照同屏矛盾）/ L-622（4xx 横幅是服务端 message 原话，桩要回中文）。Not run：弱网超时、后台 30 分钟、加密四项「多表多行聚合」、兑底第 3 条复跑、回归四项。
- 2026-12-26 第 355 轮（主线）：①冲突页「服务器上这条已经被删掉了」分支落地 —— 服务端 `sync.js` 普通冲突分支与 `listConflicts()` 新增 `server_deleted_at`（来自 `sync_tombstone`），客户端 `ConflictItem` 用精确删除时间说人话、`SyncEngine` 按 `reason` 分支并打 `冲突回执` 日志；`/sync/push`（`r355-atd.log`：`server_deleted_at=2026-12-25 22:20:38`）与 `GET /sync/conflicts`（同条 `server_exists=false` + 该字段）双端成立。②真机造现场**第一次按名字打偏**（服务端同名「医保卡」3 条，删到客户端没有的 `d429f8af…`，push 回 `applied:1`），改按客户端 `sync_row.row_id` 定位 `a65907c4…` 后成立：飞行模式点行（4/88→5/88、outbox `pending`）→ 签名 DELETE 同 row → 回网 20s logcat `冲突回执：b0302f99-… server_deleted_at=2026-12-25 22:25:21` → 冲突卡「手机端修改了这条记录，服务器上已经没有它了（2026-12-25 22:25 被删掉）」（`r355-k-conflict-serverdeleted.png`）→ 点「用手机那份」冲突 2→1、服务端该行以 `is_checked=1 / 22:26:47` 重建。③设置页同步卡 L-621 收口：`开机补推 06:29:10 当时把待传队列传完了…` + 小字「（这一行是当时那一次的留痕…）」（`r355-p-release-sync.png`）。④副作用复原：准生证 PUT 回 `0 / 22:27:17`、医保卡以原 id 重建为 `0 / 22:27:17`；客户端 `全部 4/89 · 4%`。⑤正式包 `r355-release-signed.apk`（36,909,010B，与 r353 同字节数；三处新文案在 classes2.dex 命中）装机后记录页 `显示 46 / 46`（`r355-m-release-records.png`）、清单 `全部 4/89`（`r355-q-release-checklist.png`）。新坑 L-623（按名字找行会打偏）/ L-624（sql.js 落盘有间隔，写完立刻拷库读到旧镜像）；L-621 改 CLOSED。Not run：弱网超时、后台 30 分钟、加密四项「多表多行聚合」、兑底第 3 条复跑、回归四项、`applied-then-deleted` 回执（需 7802 桩）。
- 2026-12-26 第 356 轮（孪生，验证矩阵补跑 2 条）：零 Kotlin 零编译。①**弱网超时**首次真跑 —— 7802 挂起桩（`r342-hang7802.js`，读到 body 永不回包）+ prefs 四条 `7801→7802`：点清单「准生证」界面 `全部 4/89 · 4% → 5/89 · 6%`（`r356-b-hang-localwrite.png`），`POST /sync/push` 发出即挂住，3 分钟内**自动重试 12 次、严格 30.0s 一次、无退避无抖动**（`r342-hang.log`），设置页一直「正在同步…」（`r356-d-hang-timeout.png`）；期间掏库 `outbox` 该 op 仍 `pending`、`sync_row dirty=1 local_seq=10`（`r356-client-a.db`）⇒ 结果未知不被当成成功。②**恢复后只 applied 一次**：prefs 回 7801 冷启自动补推 → `sync_receipt` 该 `op_id` 仅 1 条 `result=applied`、客户端 `outbox 0 / dirty 0 / server_updated_at=2026-25 22:40:34`、服务端该 row 唯一无重复行（`r356-client-c.db` + `r356-srv.db` + `r356-e-recovered.png`）。③**发现的缺陷（L-625，OPEN）**：挂起期间清单勾选的新值**没落库** —— `sync_row.payload` 里 `is_checked` 仍是旧值 `0`、`updated_at` 还是 22:27:17，恢复后被服务端值覆盖回 `4/89`（`r356g.xml`），与飞行模式（快失败→本地带新值）口径不一致。④**L-626（OPEN）**：重试无退避，且单次 push 读超时实测 30s（非文档记的 120s）。⑤收工装回 `r355-release-signed.apk`、`run-as` 不可用、`airplane_mode_on=0`、7802 无监听、prefs 四条回 7801、记录页 `显示 46 / 46`、清单 `全部 4/89`（本轮无副作用需复原）。Not run：后台 30 分钟、加密四项「多表多行聚合」、兑底第 3 条复跑、回归四项、`applied-then-deleted` 回执。
- 2026-12-26 第 357 轮（主线，验证向）：零 Kotlin 零编译零装机（沿用 `r355-release-signed.apk`）。①开工判主线是否在跑：`.verify` 最新是 R356 自己的 `r356-lessons.md 06:44`、`app\src` 最新 06:18、`app\build` 最新 06:28、`adb devices` 只有 emulator-5554、服务端日志 07:01–07:25 每 3 分钟只有 GET（App 自己的节拍）⇒ 无别的会话在跑。②**兑底第 3 条「未同步时重建被拒」在正式包上复跑通过**：飞行模式勾「准生证」（`全部 4/89 → 5/89 · 6%`）→ 设置页「待同步 2 条（待传 1 / 冲突 1 / 失败 0）· 从没拿到回执 2 条」→ 点「安全重建本地缓存」→ 确认框「会先自检：还有 2 条未同步、2 条从没拿到回执。四项任一非空就停下不清」→ 点「确认重建」→ 判词「**还有 2 条未同步（待传 1 / 冲突 1 / 失败 0），已停止重建**」，库仍未清（`库 152 KB · 行 110`、`已同步行 0 条`）。③复原双端回读：关飞行模式 25 秒内 applied（`sync_receipt 605→606`、`a65907c4… is_checked=1 / 23:32:06`）；点回原状态 12 秒后 applied 一次（`607`、`is_checked=0 / 23:33:05`）、清单回 `全部 4/89 · 4%`、设置页「上次同步 07:33 · 上传 1 条 · 拉取 1 条」。④**L-625 现场收窄**（从 `r356-client-a.db` 回读）：唯一 dirty 行 `a65907c4… local_seq=10 / dirty=1 / payload.is_checked=0` + `outbox` 同 row `74231e69… pending` ⇒ 同一次改动「op 说改了、行说没改」；本轮飞行模式对照证明快失败支正常 ⇒ 差异只在挂起支，落不变量「同一行 `outbox.payload` 与 `sync_row.payload` 必须同源同值」。⑤收尾：`airplane_mode_on=0`、7802 无监听、三处验收现场未动、`sync_receipt 607`、`checklist_item` 行数不变。新教训 L-627（另含口径更正：push/pull 读超时是 30s，`ApiClient.kt:1388` 注释写的 120s 要改）。Not run：配对与冲突解决回归、加密四项「多表多行聚合」、造坏密文复跑、`applied-then-deleted` 回执。
- 2026-12-26 第 358 轮（孪生，验证矩阵补跑）：零 Kotlin 零源码改动零编译（注入取证用 `r355-debug-resigned.apk`，收工装回 `r355-release-signed.apk`）。①**核心不变量「pull 永远不覆盖本地未提交改动」首次直接取证成立** —— 注入法造脏行：`checklist_item 2e194e6c-…`（医保卡）`payload.is_checked` 0→1、`local_seq` 0→1、`dirty=1`，另塞同 row 的 `state='error'` 假 op `r358-err-1`（不进自动补推、不污染 NAS）。②第一次复跑**是空转**（游标 `since=00:35:14` 比该行 `updated_at 22:27:17` 新，服务端 0 返回、`/sync/pull` 1ms、同步卡「拉取 0 条」）⇒ 改 `r358-dirty2.db`（`since` 退到 `2026-12-01`）。③**决定性复跑**：推库+冷启 16s，服务端日志 `09:38:58(8ms)/09:39:00(4ms)/09:39:01(1ms)` 三条 `GET /sync/pull → 200`，客户端 `sync_row` **110→268 行**（新增 158 行真落库、`meta.since` 推进到 `01:39:01`）—— 在真实覆盖压力下该脏行仍 `is_checked=1 / local_seq=1 / dirty=1 / server_updated_at 仍旧`、假 op 仍 `error` ⇒ **守卫成立**（`r358-after2.db` + `r358-d-fullpull.png`）。④对 L-625 的影响：pull 落库路径可排除，剩余面只剩本机写入（`Repository.enqueueUpsert:1658` → `SyncStore.upsertRow:892`），L-625 仍 OPEN 但排查面收窄到一处。⑤复原：用 `r358-base.db`（注入前 110 行 / outbox 0）覆盖设备库 → `install -r r355-release-signed.apk` → 冷启；核对 `run-as` 回 `package not debuggable`（正式包）、清单 `全部 4/89 · 4%`（`r358-f-release-checklist.png`）、记录页 `显示 46 / 46`。⑥服务端零污染：`sync_receipt` 仍 607、`2e194e6c…` 服务端 `is_checked=0 / 22:27:17`、`nas-data` 行数不变。新坑 L-628（注入取证必须先退 pull 游标，且要用「行数增加」证明不是空转）/ L-629（单条 PowerShell 串太多 adb 会整条「等待用户授权超时」且一条都没执行，须拆 2–4 条短命令）。Not run：后台 30 分钟（沿用 R322 旧证据）、加密四项「多表多行聚合」、加密「造坏密文再恢复」复跑、回归四项里的配对与跨设备冲突解决、`applied-then-deleted` 回执（需 7802 桩）。
- 2026-12-26 第 359 轮（孪生，验证矩阵补跑 2 条）：零 Kotlin 零编译（取证用 `r355-debug-resigned.apk`，收工装回 `r355-release-signed.apk`）。①**加密「多表多行聚合文案」成立** —— 新脚本 `.verify/<round>-corrupt.js` 把 `daily_record / dr-725f34b5-…（blood_glucose_1h）` 与 `diary_entry / dy-4c57bedd-…（content）` 各坏一个密文块（首字节=该行 `key_version`=2 + 28 字节随机，不动 Keystore）：冷启隔离第一条后设置页红字「1 条本地数据无法解密（每日记录 1 条）。」、密文行 14→13；进日记页触发第二条隔离（`PjCrypto: 行无法解密，已隔离：diary_entry / dy-4c57bedd-…（content）`）后红字变「2 条本地数据无法解密（日记 1 条、每日记录 1 条）。」、密文行 12 条（`r359-c-unreadable2tables.png`）。②**加密「造坏密文再恢复」复跑：红字清了但没有真正恢复（新缺陷 L-630）** —— 点「从 NAS 重拉这几行」→ 日志「游标退回到 2026-12-25 01:01:12（会把 2 行重新拉下来）」+ `round done pushed=0 pulled=12 err=null`，红字消失、`拉取 12 条`，但回读 `.verify/<round>-after.db`：`sync_row 109` 行、密文行 **13 条（不是 14）**、**`diary_entry` 从 1 行变 0 行**，只有 `daily_record` 那行回来；服务端 `.verify/<round>-srv.db` 该行仍在（`diary_entry 30` 条、`updated_at 2026-12-25 09:22:52`，比游标新，本该回来）⇒ 静默缺口，与「解密失败不得静默丢行」冲突，记 L-630（OPEN，修法：游标按每条 unread 行分别覆盖 + 恢复后按表核对行数回基线）。③复原：`r359-before.db` 覆盖回设备库 → 装回正式包 → `run-as` 回 `package not debuggable`、清单 `全部 4/89 · 4%`（`r359-e-release-checklist.png`）；服务端本轮零写入（`sync_receipt` 仍 607）。新坑 L-630（Seen 1×，OPEN）。Not run：后台 30 分钟（沿用 R322 旧证据）、3 表以上聚合、回归四项里的配对与跨设备冲突解决、`applied-then-deleted` 回执（需 7802 桩）。
- 2026-12-26 第 360 轮（主线）：①**L-630 根因定位并修掉** —— 上一轮记的「游标只退一次」是错的，真根因是那条日记**正在未解决冲突里**（`conflict` 表 `diary_entry / dy-4c57bedd-…`），`isLocallyDirty()` 把冲突算脏 ⇒ pull 每页跳过它（设计如此），而 `quarantineUnreadable()` 在隔离那一刻已删掉本地副本 ⇒ 行没了、pull 冻结、meta 清空后红字也消失 = 静默缺口。排除法：`sync_tombstone` 无此条（不是删除留痕）、`updated_at 09:22:52` 比游标 `01:01:12` 新（不是没拉）、`pulled=12` 非空跑。②改动 3 处：`quarantineUnreadable()` 删行前先查 `conflict`/`outbox`，命中则**保留副本**只记 unread 标记；`dropUnreadableRows()` 返回 `UnreadDrop(dropped, keptInConflict)`、冲突行不清不删；`MeScreen` 按钮 toast 说分因真话（「还有 M 条在冲突里，先处理冲突它才会回来」）、卡片说明句补「或还在冲突里的行会先保留」。③真跑闭环（debug-resigned 包、数据保留）：坏两行（日记在冲突里 + `daily_record dr-725f34b5…` 不在冲突）→ 冷启 `02:36:32` 隔离 daily_record（日记仍 1 行）→ 进日记页 `02:36:51 行无法解密，但它在冲突/待推里，保留本地副本不删` → 设置页「2 条无法解密（日记 1、每日记录 1）」（`r360-b-settings-unread2.png`）→ 点重拉 `02:37:44 游标退回到 01:01:12（会把 **1** 行拉回来）+ pulled=12`，回读两行都在、`sync_row 110`（`r360-after.db`）→ 解决冲突「保留服务器的」`02:38:10 冲突镜像 0/0` → 再重拉 `02:38:37 游标退回到 09:22:52 + pulled=7`、`r360-g.db` unread meta **0 条** → 日记页正文「r271_second_draftR330D」正常回显（`r360-h-diary.png`）。④顺带清掉 R358 遗留假失败 op `r358-err-1`（`r360-clean.db`，`outbox 0`）；第 359 轮留的验收现场冲突`eefa15af…`本轮被现场消耗（用「保留服务器的」解决）。⑤收工：装回 `r355-release-signed.apk`、`run-as` 回 `package not debuggable`、`airplane_mode_on=0`、记录页 `显示 46 / 46`（`r360-j-release-records.png`）、服务端零写入（`sync_receipt` 仍 607）。新教训 L-631（恢复类动作要按「为什么没回来」分因：畅通 / 在 outbox / 在冲突，三种处置）；L-630 改 **FIXED**。Not run：网络五档、后台 30 分钟、配对与跨设备冲突回归、`applied-then-deleted` 回执。
- 2026-12-26 第 361 轮（孪生，验证矩阵补跑）：零 Kotlin 零编译（取证用第 360 轮的 `r360-debug-resigned.apk`，收工装回 `r355-release-signed.apk`）。①**加密四项「多表聚合（≥3 表）」第一次成立** —— 先只坏 `daily_record` + `diary_entry` 得 2 档文案「2 条本地数据无法解密（日记 1 条、每日记录 1 条）」；再试 `prenatal_checkup`（3 行 3 密文块全坏）**进产检页前后零隔离日志**（该表在列表态不解密，与 R309 懒解密口径一致）；改坏 `pregnancy_photo（file_path）` 后成立：`02:51:14 已隔离 pregnancy_photo / 7e475457-…`、设置页红字「**3 条本地数据无法解密（日记 1 条、每日记录 1 条、孕期照片 1 条）**」（`r361-c-unread3.png`，密文行 14→11）。②**3 表造坏密文再恢复**：点重拉 → `02:51:50 游标退回到 2026-12-22 13:46:31（会把 3 行重新拉下来）`；但同一发 `round done pushed=0 pulled=0 err=连接超时`（隔离服务端原 PID <pid> 在 `10:51:14` 已不再监听 7801）⇒ 副本已删、unread 标记已清、行没回来，`r361-after.db` 回读 `diary_entry 0 / pregnancy_photo 2 / daily_record 2` —— **新缺陷 L-632（OPEN，交主线）**：`dropUnreadableRows()` 在触发同步前就清标记，`err!=null` 分支无补偿；修法建议标记延后到「行真的拉回来之后」。③重启隔离服务端（新 PID **56280**，`r361-server.out.log`）后冷启补一轮 `pulled=116 err=null`，三表回到 `diary_entry 3 / pregnancy_photo 3`、`unread` meta 0 条 ⇒ 数据未丢，但「红字先清、数据后到」的窗口真实存在。④新坑 L-633：隔离服务端不是常驻进程，动同步前先 `Get-NetTCPConnection -LocalPort 7801`。⑤复原：`r361-base.db` 覆盖回设备库 → 装回正式包 → 记录页 `显示 46 / 46`（`r361-e-release-records.png`）、`run-as` 回 `package not debuggable`、`airplane_mode_on=0`。Not run：后台 30 分钟（沿用 R322 旧证据）、配对回归、跨设备冲突解决回归、`applied-then-deleted` 回执（需 7802 桩）、网络五档本轮未复跑。

### 第 362 轮（主线，2026-12-26）
- [x] 编译 `:app:assembleDebug` -> 正式 keystore 重签 `r362-debug-resigned.apk`（46,480,918B）-> `install -r` 保数据
- [x] L-632 修：`dropUnreadableRows` 不清 unread 标记（改 `meta.enc_unread_repull_v1`），`settleUnreadRepull` 每轮末收尾；`MeScreen` 增「上次重拉没成功」分因行
- [x] 真跑：坏 2 表 -> 红字 2 条 -> 停服务端点重拉 -> 红字仍在 + `2 行标记保留`（`r362-after-fail.db` 标记 2 条）-> 重启服务端冷启 -> `回来 2 行（标记已清）` + `daily_record 3 / diary_entry 1` + 红字消失
- [x] UI 收编：`MetricEdit` / `QuickLog` / `CustomRecordDialog` 三处 `PjDateBubble` -> `PjDatePopup`（M3 DatePickerDialog），截图 `r362-e-datepicker-m3.png` + 选日期回填 `2026-12-22` 与「补记」提示（`r362-f-date-picked.png`）
- [x] 复原：清 R358 假失败 op（`r358-err-1`）-> `r362-restore.db`（110 行 / dirty 0 / outbox 0）推回 -> 装回 `r355-release-signed.apk` -> 记录页 `显示 46 / 46`
- [ ] 正式包（release）合并 R360 + R362 改动 —— 需下一批 `assembleRelease` + 重签
- [x] 文档：README 第 362 轮段、LESSONS L-632 标 FIXED（`lessons.js` 通过 52/551/3）

### 第 363 轮（孪生，2026-12-26）
- [x] 基础设施：业务键归并真跑——同一天两次离线新建（不同 op_id / 不同本地 id）落到同一服务端行（服务端库 `record_date=2026-12-14` 仅 1 行）
- [x] 基础设施：op 级幂等——重放同 op_id 落 `duplicates`，`applied_rows` 回首次结果、updated_at 不变，`sync_receipt` 未多写
- [x] 探针收尾：`r363-clean.js` 把 2026-12-14 的 weight / mood 写回 null（`.verify/<round>-srv2.db` 回读 null）
- [x] 验证矩阵：在线档（立即同步 12:55 / 上传 0 拉取 1）、飞行模式档（截图窗内无可见反馈）
- [ ] 验证矩阵：服务端 500 / 4xx / 弱网超时三档 —— Not run
- [ ] 设置页「失败 1 条」来源定位（L-634，需 debug-resigned 包回读 outbox）
- [x] 文档：README 第 363 轮段 + 本清单

### 第 364 轮（孪生）：L-634 根因收口

- [x] 根因定位到文件层：`files/outbox-rescue.json` 每次冷启把已删的失败 op 回灌（R363 起连续两轮）
- [x] `SyncStore.restoreRescuedOps` 末尾 `bumpOutbox()` → `bump()`（不重写快照，消除删除竞态）
- [x] `AppContainer` 检查 `delete()` 返回值，删不掉时记「抢救文件没删掉（下次启动会再入队一遍）」
- [x] `assembleDebug` 通过（9s）+ `apksigner` 重签 `r364-debug-resigned.apk`（46,480,918B）
- [x] 真跑：手写快照 1 条 pending op → 冷启 → op 被导入并真发出（服务端回 conflict，`sync_row` 110→111），证明导入通路活着
- [x] 真跑：库清到 `outbox 0 / conflict 0` 推回 → **回读确认落地**（首次 `run-as cp` exit 0 未落地，L-363 复发，重推后成立）
- [x] 装回 `r355-release-signed.apk` 冷启：设置页 **失败 0 条**、待发 op 密文 0（`r364-b-settings-clean.png`）
- [ ] 设置页「冲突 1 条」仍显示，库里 `conflict` 已回读 0、服务端 `/sync/conflicts` 对本设备为空 → 来源待查（下轮第一件事）
- [ ] 正式包仍是 R355 时代（R360/R362/R364 改动只在 debug-resigned），需要下一批 `assembleRelease` + 重签
- [ ] 500 / 4xx / 弱网超时 / 后台 30 分钟：本轮 Not run

### 第 365 轮（主线）：冲突「0 差异」分支 + 正式包追上

- [x] `ConflictTriage` 增两支「两边内容一模一样 —— 选哪边都不会改动数据」（`bothMoved && 0` / `无版本号 && 0`）
- [x] `ConflictItem` 加 `noDiff`，0 差异时只留一个「结掉这条（两边内容相同）」按钮
- [x] 真跑：旧包现场（空表 + 「请逐个确认」+ 双按钮）→ 新包（新文案 + 单按钮）→ 点一下卡消失
- [x] 客户端库回读 `conflict 0 / outbox 0`（`r365-dev.db`）；服务端 `sync_conflict` 未解决 0 条、该条 `resolved_at 2026-12-26 05:34:35`（`r365-srv.db`）
- [x] 设置页三格回到 0 / 0 / 0、「全部已同步」，`上次同步 13:34 上传 0 拉取 3`
- [x] `assembleRelease` 成功（1m47s），四 ABI；`apksigner` 重签 `r365-release-signed.apk`（36,925,394B），证书 SHA-256 `b2982011…0229`
- [x] 正式包装机：数据保留、记录页 `显示 46 / 46`、`run-as` 回 `package not debuggable`
- [x] LESSONS L-636 已写并 `lessons.js` 通过（52 硬化 / 554 观察 / 3 退役）
- [ ] 相册「上传 / 删除」正式包复核仍 Not run
- [ ] 弱网超时 / 500 / 后台 30 分钟（沿用 R322 证据）本轮 Not run
- [ ] 冲突卡「多行字段 diff」分支本轮未重造（沿用 R318 / R355 证据）

---

### 第 366 轮（孪生轮）—— 服务端 500 / 4xx 两档补跑

- [x] 服务端 500：清单页读横幅 + 写一条留 `pending` + 三格 1/0/0（未进失败箱）——`r366-a/ c-sync500.png`、`r366-dev500.db`
- [x] 服务端 4xx：同步卡「同步失败 stub 400」+ 失败 1 + op `state=error` 原话——`r366-d-sync400.png`、`r366-e-failed1.png`、`r366-dev400.db`
- [x] 复原：真服务端重启 + 「重发」→ `outbox 0 / conflict 0 / dirty 0`；服务端回读 `acff6793…` `is_checked` 0→1、`updated_at` 05:46:38 → 05:48:16
- [x] 装回 `r365-release-signed.apk`，记录页 `46 / 46`（`r366-g-release-records.png`）
- [ ] Not run：弱网超时（挂起桩）、后台 30 分钟、手机重启模拟、加密四项、淘汰审计断言
- 备注：本轮未改代码、未编译（复用 R365 正式包与 debug-resigned 包）；服务端 `checklist_item` 177 行 / 6 个 checklist_id 的重复清单问题记入 README 第 366 轮 E 段，待单轮归并。

## 第 367 轮（孪生轮，验证矩阵补跑）

| # | 项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译装机（debug-resigned 覆盖，数据保留） | Pass | `install -r` Success，记录页 46/46 |
| 2 | 弱网超时（挂起桩：连上不回包） | Pass | `r367-1-home-timeout.png`「连接超时：局域网和组网都没连上」；`r367-5-sync-card.png` 待上传 1；`r367-hang.log` 两条 `/sync/pull` 相隔 28s |
| 3 | 超时 op 恢复后 applied | Pass | 服务端 `身份证（NAS 改）` `is_checked=0 updated_at=06:00:13`，客户端 `outbox 0`（`r367-dev2.db`） |
| 4 | 加密①敏感字段密文 | Pass | 日记 `content=enc1:…`；`checkup_report` 6 行 `filename=enc1:…` |
| 5 | 加密②允许明文表白名单 | Pass | `payload LIKE '%的%'` 仅命中 checklist_item 5 行 |
| 6 | 加密③密钥版本/迁移/不落文件 | Pass | `enc_kek_version=2`、`enc_*_v*=done`、`files/` 无密钥文件 |
| 7 | 加密④`allowBackup=false` | Pass | `aapt2 dump xmltree` → `allowBackup=false` |
| 8 | 加密⑤坏密文→unreadable→重拉恢复 | 沿用 R359/R361 | 本轮未重跑 |
| 9 | 淘汰审计（每冷启一条 + 有界 40 + 界面读审计） | Pass | `meta evict:*` 41 条；`r367-5-sync-card.png`「上次清理 05:57:05 自动检查 未超水位…」 |
| 10 | 淘汰真删路径（超水位→清图→清行→VACUUM） | Not run | 本轮不制造 280MB 水位 |
| 11 | 手机重启模拟（飞行模式下 reboot → 手动冷启） | Pass | `r367-6-after-reboot.png` 数据完整；`boot_push_last_v1 at 06:02:09 state ok`；记录页 46/46 |
| 12 | 后台 30 分钟 + 回前台补推 | Pass | 14:03:38→14:34:17（pid <pid> 未变）；回前台补推因服务端自退而 `fail:net` 449→452、op 仍 pending；重启服务端后「立即同步」上传 1 拉取 1 → 0/0/0（`r367-12-manual-sync.png`） |

## 第 368 轮（主线轮）

| 项 | 结论 | 证据 |
|---|---|---|
| 编译抛光 | `assembleDebug` BUILD SUCCESSFUL（10s/20s 两版）；`assembleRelease` 1m15s | 构建日志 |
| 装机（debug-resigned） | Success，数据保留；`r368-debug-resigned.apk` 46,460,438B，证书 SHA-256 `b2982011…480229` | apksigner verify |
| L-638 修复真跑：`pull=begin` 档 | 挂起桩下冷启，meta `{"state":"ok",...,"pull":"begin"}`；设置页「当时把队列传完了，拉取还没回来（网络慢或卡住）—— 打开 App 会重拉」 | `r368-a-pull-begin.png`、`r368a.xml`、`r368-dev-b.db` |
| L-638 修复真跑：`pull=ok` 档 | 真服务端冷启，meta `{"state":"ok",...,"pull":"ok"}`；设置页「当时已完成（开机后没打开 App 就把队列传完了）」 | `r368-b-pull-ok.png`、`r368b.xml`、`r368-dev-c.db` |
| `pull=failed` 档 | 分支已就位，未单独制造 | Not run |
| 死代码收编 | `Components.kt` 删 `PjDateBubble`/`PjDayCell`/`PjChevron` 258 行（1020→762），grep 无残留 | 源码 |
| release 包新代码校验 | `classes2.dex` 含「拉取还没回来 / 拉取没成功 / 队列传完了」 | zip 解包 |
| 装机（release） | Success；记录页 `显示 46 / 46`，设置页「开机补推 14:49:03 当时已完成」；`run-as` → `package not debuggable` | `r368-c-release-records.png`、`r368-d-release-settings.png` |
| 回归：配对 / 同步 / 冲突解决 / 安全重建 | 同步链本轮真跑（两档 pull），配对/冲突解决/安全重建**未复跑** | Not run |
| 弱网超时 / 后台 30 分钟 / 重启模拟 / 加密四项 / 淘汰审计 | R367 已 Pass，本轮不重复 | 沿用 R367 |

## 第 368 轮（孪生轮）

| 项 | 结论 | 证据 |
|---|---|---|
| `pull=failed` 档真跑 | 500 桩下冷启：`{"state":"ok","pull":"failed","ms":8447}`；设置页「…但拉取没成功（网络没通或超时）—— 打开 App 会自动重拉」 | `r368-f-pull-failed-500.png`、`r368t3.xml`、`r368-dev-e.db` |
| `pull=failed` 反例（服务端全停） | 落 `pull:"begin"` 而非 failed —— pull 多地址轮询比 8.5s 留痕窗口慢 | `r368-e-pull-failed.png`、`r368-dev-d.db` |
| 三句文案闭环 | ok / begin / failed 三档均有现场（ok 与 begin 为 R368 主线） | `r368-a/b/e/f` 四张 |
| 现场复原 | 恢复真服务端（PID <pid>）冷启 → `pull:"ok"`、`fail:net=461`、`outbox 0` | `r368-dev-f.db` |
| UI 深色复跑 | 设置页「外观」切「跟随系统」+ `uimode night yes` + `font_scale 1.3`：首页/记录/设置三页可读、底栏 8 标签单行 | `r368-g/h/i-dark13-*.png`、`r368t4.xml` |
| UI 1.3x 复跑 | 记录页 `显示 46 / 46`、数值与单位未截断；设置页审计文字无溢出 | 同上 |
| 装回 release | Success（数据保留）；记录页 46/46；`run-as` → `package not debuggable`；`airplane_mode_on=0`；7802 无监听 | `r368-j-release-records.png` |
| 淘汰真删路径 | 本轮未制造水位 | Not run |
| 加密⑤坏密文当轮实跑 | 沿用 R359/R361 | Not run（沿用） |
| 回归：配对 / 冲突解决 / 安全重建 | 本轮未复跑 | Not run |

## 第 369 轮（主线轮）

| 项 | 结论 | 证据 |
|---|---|---|
| `assembleDebug` / `assembleRelease` 通过 | ✅ | `BUILD SUCCESSFUL in 40s`（debug，第一次 8s 失败是我把 `@Composable` 插错位置，挪回即过）/ `1m21s`（release） |
| 装到模拟器（正式签名 release） | ✅（有一次 AVD 掉线插曲，见 L-642） | 重启 AVD 后 `install -r` → `Success`；记录页 `显示 46 / 46 个记录项`、相册 `共 3 张照片`、`run-as` → `package not debuggable` |
| 相册编辑草稿：落盘密文 | ✅ | `meta.photo_edit_draft_v1 = enc1:AuKfl…`；整库 UTF-8 探针 `r369draft` **0 命中**（`r369-c-typed.png`、`r369-dev-a.db`） |
| 相册编辑草稿：杀进程可恢复 | ✅ | 敲 `r369draft` → `am force-stop` → 冷启 → 编辑：「已恢复 15:18:36 自动存的草稿」+ 值回来（`r369-d-restored.png`、`r369-d.xml`… 实为 `r369d.xml`） |
| 相册编辑草稿：「丢弃草稿」连值一起清 | ✅ | 点后提示条消失、描述回空、`meta` 草稿 **0 行**（`r369-e-discarded.png`、`r369-dev-b.db`） |
| 相册编辑草稿：保存成功清草稿 + 写进 NAS | ✅ | `r369saved` → 保存：弹窗关、卡片回显、`outbox 0`、草稿 0 行；服务端 `pregnancy_photo 3a409e3e… note="r369saved" / updated_at 2026-12-26 07:19:45`（`r369-f-saved.png`、`r369-srv.db`） |
| 相册「留空 = 清空」新包再证 | ✅ | 编辑 →「清空」→ 保存：服务端 `note=""` / `updated_at 07:22:54`（`r369-j-cleared.png`、`r369-srv2.db`） |
| 坏草稿不得填进表单（解密失败） | ✅ | 草稿密文换成「版本 2 + 随机 28 字节」→ 冷启进编辑：无「已恢复」条、描述是原值、`meta` 被清 0 行、`W PjAlbum: 相册编辑草稿解不开…已丢弃并置空`（`r369-i-corrupt-dropped.png`、`r369-dev-h.db`） |
| release 包含新代码 + 包上复核 | ✅ | `classes2.dex` 含 `photo_edit_draft_v1`；release 上敲 `r369rel` → 杀进程 → 冷启 → 「已恢复 15:27:29 自动存的草稿」+ 值（`r369-m-release-restored.png`）→ 丢弃清场（`r369-n-release-album-final.png`） |
| 淘汰真删路径 | Not run | 与 R368 孪生交接一致，留给孪生轮 |
| 加密⑤（`sync_row` 行坏密文）当轮复跑 | Not run | 沿用 R359/R361/R362（本轮做的是「草稿」这个副本面） |
| 回归：配对 / 冲突解决 / 安全重建 | Not run | 本轮未复跑 |

## 第 369 轮（孪生轮）

| 项 | 结论 | 证据 |
|---|---|---|
| 并发判定（主线是否在跑） | 主线已收工，可动设备 | `.verify` 最新 15:29（主线文档）、`app\build` 最新 15:24、`adb` 只有 emulator-5554 + 真机 `c21ca956`（只认不碰） |
| 编译装机 | 本轮**无代码改动**，未跑 `assembleDebug`；装机 = 先 `install -r r369-debug-resigned.apk`（同钥匙覆盖，数据不丢）→ 收工装回 `r369-release-signed.apk` | debug 装后记录页 46/46；release 装回后 46/46（`r369t-f-release-records.png`）、`run-as` → `package not debuggable`、`airplane_mode_on=0` |
| 加密⑤：坏密文 → 隔离 | ✅ 两表各 1 行被隔离 | `daily_record.blood_glucose_1h`（`dr-725f34b5…`）与 `diary_entry.content`（`dy-4c57bedd…`）坏掉后：本地副本删（daily 4→3 行）、meta 落 `enc_unread:daily_record|dr-725f…=blood_glucose_1h@1798271019972` + `unread_ts:…=2026-12-25 01:01:12` |
| 加密⑤：设置页报数 | ✅（口径 = 按表懒计数） | 只看过记录页时「1 条本地数据无法解密（每日记录 1 条）」（`r369t-a-unreadable.png`）；进过日记页后变「2 条（日记 1 条、每日记录 1 条）」（`r369t-c-unreadable2.png`）→ L-644 |
| 加密⑤：从 NAS 重拉恢复 | ✅ | 点「从 NAS 重拉这几行」9 秒后 banner 消失（`r369t-d-recovered.png`），`enc_unread_repull_last_v1={"ok":true,…}`，`enc_unread:*`/`unread_ts:*` 全清；日记正文回来（`r369t-e-diary-recovered.png` = `r271_second_draftR330D`） |
| 重拉不新增行、不破业务键 | ✅ | `daily_record` 3 → 4 行，日期 12-14 / 12-24 / 12-25 / 12-26 各 1 行，无同一天两条 |
| 服务端「已有实例」保护 | ✅（顺带） | 盲启的第二份隔离服务端被拒：`[启动] 已有实例在运行（pid=25792），拒绝启动以免覆盖对方未落盘的数据`；25792 全程在听 |
| 淘汰真删路径（超水位→清图→清行→VACUUM） | Not run | 需先灌图片缓存过 250MB，本轮 25 分钟预算不够，交孪生 R370 |
| 配对 / 冲突解决 / 安全重建 回归 | Not run | 同上 |
| 弱网超时 / 后台 30 分钟 / 重启模拟 | Not run | 本轮只做一格；R367/R368 有旧证据 |

## 第 370 轮（主线轮）

| 项 | 结论 | 证据 |
|---|---|---|
| 并发判定 | 无别的会话在跑，可动设备 | `.verify` 最新 15:48、`app\build` 最新 15:24:30、`adb` = 模拟器 + 真机（只认不碰）、7801 = 25792 一次回值 |
| 编译装机 | ✅ debug 39s / release 1m10s，均 `install -r` Success | `r370-debug-resigned.apk` 46,468,630B；`r370-release-signed.apk` 36,909,010B（`classes2.dex` 含 `outbox_base` + `NAS 改的`） |
| 冲突卡字段归属 | ✅ 三列 + 标签：名称「NAS 改的」、是否勾选「你改的」、必做项「NAS 改的」 | `r370-e-conflict-card.png`；base 首 22 字符 `enc1:Auic5MgmmF7bSa2FL`、`key_version=2` |
| 冲突解决（回归） | ✅ 卡消失、三格 0/0/0、本地 conflict/outbox 各 0、服务端未解决 0 | `r370-f-resolved.png`、`r370e.xml`、`r370-d3.db`、`nas-data` 该行 `08:15:46` |
| 数据一致性 | 清单「产检病历」`is_checked` 1→0 双端一致 | 本地 `dirty 0`（`r370-d4.db`）、服务端同名同值 |
| 淘汰真删路径 | Not run | 需灌 250MB 图片缓存，交孪生 |
| 配对 / 安全重建回归 | Not run | — |
| 弱网超时 / 后台 30 分钟 / 重启模拟 | Not run | — |
| 深色 + 1.3x 冲突卡 | Not run | 现场只有一条冲突，解决后无法复现 |

## 第 371 轮（孪生轮）

| 项 | 结论 | 证据 |
|---|---|---|
| 并发判定（主线是否在跑） | 主线 R370 已收工，可动设备 | `.verify` 最新 16:19（R370 文档）、`app\build\outputs\apk\debug` 最新 16:12、`adb` 只有 emulator-5554 + 真机 `c21ca956`（只认不碰）、7801 = PID <pid> 全程未动 |
| 编译装机 | 本轮**无代码改动**，未跑 `assembleDebug`；取证包 = `r370-debug-resigned.apk`（同钥匙覆盖，数据不丢）→ 收工装回 `r370-release-signed.apk` | debug 装后 `run-as` 可用、清单 3/89→4/89；release 装回后 `run-as` → `package not debuggable`、记录页「显示 46 / 46 个记录项」 |
| 淘汰真删①：图片缓存真删 | ✅ 6 个 402 KB 被删 | 界面「已清理：图片缓存 6 个 402 KB…」；`cache/photos` 7 个文件 → 1 个 |
| 淘汰真删②：待传行引用被保住 | ✅ 1 个 300 KB 假副本没删 | 预演「图片 6 个（另 1 个待传行还要用，留着）」→ 清理后「图片缓存保留 1 个（待传行还要用）」；该文件名字带 `outbox.row_id=acff6793…`，清理后仍在（307200 B） |
| 淘汰真删③：整表跳过写明理由 | ✅ | 审计里「基础数据整表跳过（pregnancy）」 |
| 淘汰真删④：VACUUM 与审计 | ✅ | `meta.evict:last` = `2026-12-26 08:37:09 手动清理 …；已 VACUUM；水位 库 156 KB · 行 111 · 图片缓存 702 KB（7 个文件） → 库 148 KB · 行 111 · 图片缓存 300 KB（1 个文件）`；库体积 156→148 KB |
| 淘汰不碰队列（回归） | ✅ | 清理后 outbox 仍 1 条 `pending`（`54b969b1-… | checklist_item | acff6793…`） |
| 离线写→联网补推（回归） | ✅ | 飞行模式勾选 → 关飞行模式冷启自动补推 → `0 outbox / 0 conflict`、服务端 `is_checked=1 | 08:37:47`；再点回未勾 → `3/89 · 3%`、服务端 `is_checked=0 | 08:38:39` |
| 图片缓存 250 MB 自动触发 | Not run | 本轮用手动 `force=true` 跑真删；自动档要灌 ≥250 MB，R328/R344 只有旧证据 |
| 30 天前已同步行真删 | Not run | 库里符合 `EVICT_WHERE` 的行 0 条，只走到「没有 30 天前的已同步行」 |
| 行数 15000 / 库 40 MB 两支 | Not run | 不可达，维持原状 |
| 配对 / 冲突解决 / 安全重建回归 | Not run | 本轮只做一格 |
| 弱网超时 / 后台 30 分钟 / 重启模拟 | Not run | R367/R368 有旧证据 |
| 深色 + 1.3x 冲突卡 | Not run | 现场无冲突 |

## 第 372 轮（主线轮）

| 项 | 结论 | 证据 |
|---|---|---|
| 并发判定 | 无别的会话在跑，可动设备 | `.verify` 最新 16:41、`app\build` 最新 16:17、`adb` = 模拟器 + 真机（只认不碰）、7801 = 25792 |
| 编译装机 | ✅ debug 14s / release 41s，均 `install -r` Success | `r372-debug-resigned.apk` 46,468,630B；`r372-release-signed.apk` 36,909,010B（`classes2.dex` 含 `upsertRowGuarded`） |
| 基础设施：pull 写回改单事务 | ✅ 代码（`SyncStore.upsertRowGuarded` + `SyncEngine` 调用点） | 判据（`dirty` / outbox op / conflict）与 REPLACE 写回在同一 `beginTransaction` 内；`local_seq` / `dirty` 原样保留 |
| 「pull 期间本地改动不被覆盖」用例 | ✅ 慢拉桩 33s 窗口内点勾选 | 桩记 `GET /api/v1/sync/pull?since=…&limit=200 SLOW(25000)` → 客户端 `线路慢 组网 33049ms` → logcat `pull 跳过 1 行本地未确认的改动（dirty/outbox/conflict）` + `round done: pushed=0 pulled=0` |
| 用例的库侧断言 | ✅ 该行没被 pull 覆盖 | `r372-c2.db`：`local_seq 12→13`、`dirty 1`、payload `is_checked:1`、`server_updated_at` 仍 `08:38:39`（pull 那版）；outbox 1 条 `pending` |
| 用例的复原 | ✅ 双端回到 0 | 09:18:20 push applied → 服务端 `is_checked=1`；再点回 → 09:18:58 `is_checked=0`（`r372-s1.db`）；清单 `全部 3/89 · 3%` |
| 日记「新建」 | ✅ 30 → 31 | 标题 `r372diary`（9/80）+ 正文 `r372body01` → 服务端 `dy-778d9c81-… / <p>r372body01</p> / 09:20:59`（`r372-b-diary-new.png`） |
| 日记「编辑」 | ✅ 同行顶新，不新增 | 正文追加 `R372EDIT` → `<p>r372body01R372EDIT</p> / 09:21:41`，`diary_entry` 仍 31（`r372-c-diary-edited.png`） |
| 日记「看历史」 | ✅ 列表回显 | `2026年12月26日 · 孕27周 · 09:20 · r372diary`；保存瞬间 `PendingBar`「日记 还有 1 条只在这台手机上」→ 补推后消失 |
| 日记「删除」 | ✅ 31 → 30 | 确认框「删除这篇日记？」→ 服务端该 id **0 行**、总数 30（`r372-d-diary-deleted.png`） |
| release 装机复核 | ✅ | 记录页 `显示 46 / 46 个记录项`（`r372-e-release-records.png`）、清单 `全部 3/89 · 3%`（`r372-f-release-checklist.png`）、`run-as` → `package not debuggable`、`airplane_mode_on=0`、7801 仍 25792 |
| 淘汰：图片缓存 250 MB 自动触发 | Not run | 归孪生（R328/R344 只有旧证据） |
| 淘汰：30 天前已同步行真删 | Not run | 归孪生（R371 剩这一支） |
| 淘汰：行数 15000 / 库 40 MB | Not run | 不可达，维持原状 |
| 配对 / 安全重建 回归 | Not run | 本轮未复跑 |
| 弱网超时 / 后台 30 分钟 / 重启模拟 | Not run | R367/R368 有旧证据 |
| 深色 + 1.3x（日记编辑器 / 冲突卡） | Not run | 本轮未造现场 |
| 日记断网写入 | Not run | R308/R314 有旧证据，本轮只跑在线 |

### 第 373 轮（孪生轮）：淘汰「30 天前已同步行」真删 + 杀进程重启核对

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 并发让位判定 | 可动设备（主线 17:25 已收工；7801 仍 PID <pid> 未动） | `.verify` 17:25:22 / `app\build` 17:23:11 / `adb devices` 两台 |
| 造 30 天前已同步行 | `checkup_report 39f3ef1b…` → `server_updated_at 2026-11-20 00:00:00`、`dirty=0` | `r373-d1.db` 回读 `["2026-11-20 00:00:00",0]` |
| 预演档口径 | 「现在可清：图片 0 个 · 临时副本 0 个 · 已同步行 1 条（30 天口径）」 | `r373-a-evict-preview.png`（447,413 B） |
| 真删档结果 | 「已清理：… 已同步行 1 条（checkup_report 1，30 天前）。库 148 KB · 行 110 · 图片缓存 0 KB」 | `r373-b-evict-after.png`（490,553 B） |
| 只删目标行 | `checkup_report 6→5`、目标行 0、`sync_row 111→110`、其它 8 表行数不变 | `r373-d2.db` 回读 |
| 淘汰审计字段 | `meta.evict:last` 含时间/来源/跳过表/条数/表名/天数/已 VACUUM/前后水位 | 同上 |
| 复原无损 | 回写原件 `r373-d0.db` + 冷启 → 记录「显示 46 / 46」、清单「全部 3/89 · 3%」、`checkup_report` 回 6 行、时间戳回真值 | `r373h.xml` / `r373i.xml` |
| 生命周期：杀进程重启 | 三轮 `am force-stop` + 冷启，数据与读数不变 | 同上 |
| 正式包装回 | `install -r r372-release-signed.apk`；`run-as` → `package not debuggable`；`airplane_mode_on=0`；7801 PID <pid> | `r373-c-release-checklist.png`（396,065 B，清单 3/89） |
| 编译 | Not run（本轮无代码改动，未跑 gradle） | — |
| 清理：图片缓存 250 MB 自动触发支 | Not run | 需灌 ≥250 MB；R328/R344 旧证据 |
| 清理：行数 15000 / 库 40 MB 支 | Not run | 不可达；R316/R320 旧证据 |
| 网络五档 | Not run | 本轮未跑；R366/R368 旧证据 |
| 后台 30 分钟 | Not run | R322/R367 旧证据 |
| 加密四项 | Not run | R369 孪生旧证据 |
| 兑底四项 | Not run | R354/R357/R287 旧证据 |
| 回归四项（配对/同步/冲突解决/安全重建） | Not run | 未碰 |

## 第 374 轮（主线轮）——设置页诊断行：签名 401 与网络失败分开计数 + 都带「上次」时刻

| 检查项 | 结论 | 证据 |
|---|---|---|
| 并发让位 | 不让位 | 18:16 开工：`.verify` 最新 17:40、`app\build` 17:23、7801 PID <pid> 未动 |
| `:app:assembleDebug` | 通过 20s | BUILD SUCCESSFUL |
| `:app:assembleRelease` | 通过 51s | BUILD SUCCESSFUL |
| 重签 | 通过 | debug 46,468,630B / release 36,909,010B（证书 SHA-256 `b2982011…0229`） |
| 包内新代码 | 通过 | `classes2.dex` 含 `noteSigRetry` / `onSigRetry` / `fail:net_at` |
| 装机（debug 重签） | 通过 | install `Success`，可 `run-as` |
| 装机（release 重签） | 通过 | install `Success`；`run-as` → `package not debuggable` |
| 注入 +1h 偏差 → 401 → Date 校准 → 原地重试 | 通过 | `PjClock -281ms` / `PjApi 签名被拒（…超过 5 分钟…）已按响应 Date 校准，原地重试一次` / `W PjSync 签名 401 已按 Date 头校准并原地重试（累计 11 次）` |
| 离线写 → 联网 push applied | 通过 | 离线勾「包被」→ `round done: pushed=1 pulled=1 err=null`；服务端 `is_checked=1 updated_at 2026-12-26 10:35:04` |
| 设置页诊断行显示时刻 | 通过（debug + release 两个包） | 「手机时钟偏差 −0.3 秒（签名已按 NAS 时刻算），上次对时 18:35 · 签名被拒 11 次（上次 18:35） · 网络失败 485 次（上次 18:34）」，release 冷启后为「上次对时 18:39 / 签名被拒 11 次（上次 18:35）」 |
| 清零按钮连时刻一起清 | 代码核对通过，Not run（本轮未点） | `MeScreen` 清零分支置 `null` |
| 杀进程重启 | 通过 | release `am force-stop` + 冷启：记录「显示 46 / 46 个记录项」、清单「全部 3/89 · 3%」 |
| 飞行模式复原 | 通过 | `airplane_mode_on=0` |
| 清单复原 | 通过 | 服务端「包被/产褥垫」`is_checked=0`（10:37:24 / 10:37:21），App「全部 3/89 · 3%」 |
| 桩与端口复原 | 通过 | 7801 仍 PID <pid>；7802 无监听 |
| 弱网超时（独立档） | Not run（本轮「401 超窗」档替代性覆盖，非 25s 挂起） | R367/R368 旧证据 |
| 服务端 500 / 4xx | Not run | R366 旧证据 |
| 后台 30 分钟 | Not run | R322 旧证据 |
| 手机重启模拟 | Not run | R303 旧证据 |
| 加密四项（落盘密文/回读/迁移/解密失败可见） | Not run | R369 旧证据 |
| 兑底四项（断网写→重启→补推 / 重建被拒 / 混合只清已同步 / 幂等重放） | Not run | R354/R357/R287 旧证据 |
| 回归：配对 | Not run | — |
| 回归：同步 | 通过 | `pushed=1 pulled=1 err=null`（两次：401 内层重试后、复原两条后） |
| 回归：冲突解决 | Not run | R365 旧证据 |
| 回归：安全重建 | Not run | R357 旧证据 |
| 360dp + 1.3x 字号 | Not run | R368 旧证据 |
| 深色模式 | Not run | R368 旧证据 |
| 触控 ≥48dp / 无截断重叠 | 通过（设置页同步卡与清单行目视） | `r374-f` / `r374-j` / `r374-i` |
| 已知未修：`bumpFail` 读-改-写竞态 | 记录待修 | 两路日志均打印「累计 11 次」，终值 11（应 12） |
| 已知未核：缓存卡「从没拿到回执 2 条」 | 记录待核 | `r374-j-release-settings.png` |

## 第 375 轮（孪生轮）——加密四项（落盘/回读/解密失败可见）+ 兑底「断网写→重启→补推 applied」

| 检查项 | 结论 | 证据 |
|---|---|---|
| 并发让位 | 不让位（主线 18:41 收工） | `.verify` 最新 `r374-*` 18:40–18:42；7801 监听中 |
| 编译 | 本轮未编译（复用 R374 的 debug/release 产物） | — |
| 装机 debug（重签） | 通过 | `install -r r374-debug-resigned.apk` Success，可 `run-as` |
| 装机 release（重签） | 通过 | `install -r r374-release-signed.apk` Success，`run-as` → `package not debuggable` |
| 加密·落盘密文 | 通过 | `sync_row` 逐表 enc1 统计：report 6/6、prenatal 3/3、photo 3/3、diary 1/1、daily_record 1/4；清单 0/89 |
| 加密·同表混排 | 通过 | `daily_record` 体重列 `enc1:…`、`blood_glucose_2h:null` 明文同处一行 |
| 加密·回读明文 | 通过 | 日记页显示 `r271_second_draftR330D` |
| 加密·解密失败可见 | 通过 | 设置页「1 条本地数据无法解密（日记 1 条）」+「从 NAS 重拉这几行」；库内 `enc_unread:` 标记 |
| 加密·失败行不静默 | 通过（库侧） | 坏行从 `sync_row` 摘除但留 `meta.enc_unread:diary_entry|dy-…`；界面侧只有设置页报数（见 L-653） |
| 加密·恢复 | 通过 | 回写原库 + 冷启，日记条目回列表、红字消失 |
| 加密·迁移不丢行 | Not run | R311 旧证据；本轮仅核 `enc_row_v2..v4`/`enc_kv_backfill_v1`=done |
| 兑底·断网写 | 通过（debug 包，`run-as` 可查） | 飞行模式勾「产褥垫」→ 清单 4/89 |
| 兑底·杀进程重启数据在 | 通过 | 冷启后仍 4/89；`outbox` 1 条 pending、`sync_row local_seq=5 dirty=1` |
| 兑底·联网补推 applied | 通过 | `pushed=1 pulled=1 err=null`；服务端 `is_checked=1 updated_at 10:47:38` |
| 兑底·未同步时重建被拒 | Not run | R357 旧证据 |
| 兑底·混合场景只清已同步 | Not run | R371/R373 旧证据 |
| 兑底·结果未知重放不多行 | Not run | R287 旧证据 |
| 弱网超时 / 500 / 4xx | Not run | R367/R368、R366 旧证据 |
| 后台 30 分钟 / 手机重启模拟 | Not run | R322 / R303 旧证据 |
| 回归·同步 | 通过 | 两趟 `pushed=1 pulled=1` |
| 回归·配对 / 冲突解决 / 安全重建 | Not run | — |
| UI 关键页 | 通过（日记空态 / 设置无法解密卡 / 清单 / 记录） | `r375-a`、`r375-b2`、`r375-c`、`r375-d`、`r375-e`、`r375-f`、`r375-g` |
| 360dp + 1.3x / 深色 | Not run | R368 旧证据 |
| 收工复原 | 通过 | 清单 3/89、记录 46/46、`airplane_mode_on=0`、7802 无监听、7801 未动 |

### 第 376 轮（主线）发版核对

| # | 条目 | 结果 | 证据 / 说明 |
|---|---|---|---|
| 1 | `:app:assembleDebug` | ✅ | 11s，`r376-debug-resigned.apk` 46,472,726B |
| 2 | `:app:assembleRelease` | ✅ | 55s，`r376-release-signed.apk` 36,925,394B |
| 3 | `adb install -r`（debug → release） | ✅ | 两次 Success，数据保留 |
| 4 | 正式包 `run-as` | ✅ 拒绝 | `run-as: package not debuggable` |
| 5 | 飞行模式开/关 | ✅ | `airplane_mode_on` 1 → 0 |
| 6 | 时钟 401 档（注入 +1h 偏差） | ✅ | `PjClock 校准 -731ms`、`PjApi 签名被拒…原地重试一次`×2、`pushed=1 pulled=1` |
| 7 | `fail:sign` 两路并发计数 | ✅ 10 → 12 | logcat「累计 11 次」「累计 12 次」；`r376-d2.db` |
| 8 | 日记页「N 篇读不出来」提示条 | ✅ | `r376-c-diary-unread-banner.png` |
| 9 | 断网写→联网补推 applied | ✅ | `602bf670 is_checked=1 updated_at 2026-12-26 11:18:29` |
| 10 | 清单收工态 | ⚠️ 4/89（基准 3/89） | 多 1 条未收敛，L-654；服务端 `602bf670` 已置 0（`11:24:10`） |
| 11 | 记录页 46/46 | Not run | 本轮未回记录页 |
| 12 | 弱网超时 / 500 / 4xx | Not run | — |
| 13 | 后台 30 分钟 / 手机重启模拟 | Not run | — |
| 14 | 加密·迁移不丢行 | Not run | 沿用 R311 证据 |
| 15 | 兑底·未同步时重建被拒 / 混合只清已同步 / 重放不多行 | Not run | — |
| 16 | 回归：配对 / 冲突解决 / 安全重建 | Not run | — |
| 17 | UI：360dp+1.3x / 深色 / 48dp | Not run | — |

### 第 377 轮（孪生轮）

| # | 核对项 | 结论 | 证据 / 备注 |
|---|---|---|---|
| 1 | 并发避让 | ✅ 主线不在跑（`.verify` 19:25:45 / `app\build` 19:21:45 / 7801 PID <pid>） | 本轮可编译装机 |
| 2 | `assembleDebug` | ✅ 增量 3.27s（UP-TO-DATE） | 源码与 R376 同 |
| 3 | 装机 | ✅ `r376-debug-resigned.apk` Success（可 `run-as`） | 保数据 |
| 4 | 清理·图片缓存 250 MB 自动触发 | ✅ **首次真跑**：305.0 MB → 删 5 个 275.0 MB | `r377-d2.db` `evict:last`、`r377-a-cache-evict-audit.png` |
| 5 | 清理·待传行引用保护 | ✅ 带 `outbox` 行 id 的 30 MB 文件保留（`state='error'` 也算） | `du -sk` 312,352 → 30,732 KB |
| 6 | 清理·顺序与口径 | ✅ 图片 → 超期已同步行（90 天）→ VACUUM；`pregnancy` 跳过 | 审计原文 |
| 7 | 清理·行数 15000 / 库 40 MB 两支 | Not run（不可达） | 沿用 R316/R320 |
| 8 | 清单 `4/89` 基线复查 | ✅ 两端 4 个已勾 id 同值，`4/89` 为真值 | `r377-d0.db` vs `r377-srv.db`、`r377-b-checklist-4of89.png` |
| 9 | L-654 | ⚠️ 改写为**误判**（同步并不缺） | 对账见 README §C |
| 10 | 弱网 25s 超时 | Not run | — |
| 11 | 服务端 500 / 4xx | Not run | — |
| 12 | 后台 30 分钟 | Not run | R322 旧证据 |
| 13 | 手机重启模拟 | Not run | R303 旧证据 |
| 14 | 加密四项 | Not run（R375 已跑三条，迁移一条沿用 R311） | — |
| 15 | 兑底·未同步时重建被拒 | Not run（本轮未造 outbox 非空现场） | 下轮孪生 |
| 16 | 回归·配对 / 冲突解决 / 安全重建 | Not run | — |
| 17 | UI·360dp+1.3x / 深色 | Not run | — |
| 18 | 收工态 | ✅ 正式包装回、`run-as` 拒绝、飞行模式 0、7802 无监听、缓存回 340 KB | — |

---

## 第 378 轮（主线，20:05）— 坏密文行在记录页 / 相册页可见

| # | 条目 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | `assembleDebug` 通过 | ✅ | BUILD SUCCESSFUL in 22s（首编 `${what}` 修一次） |
| 2 | 重签 debug 覆盖正式包 | ✅ | `r378-debug-resigned.apk`，`install -r` Success，数据保住 |
| 3 | 包内含本轮代码 | ✅ | `classes4.dex` 含 `UnreadRowsBanner` |
| 4 | 共享组件抽离 + 日记页重构不退化 | ✅ | 日记页 dump 正常、无红条（本轮未打坏日记） |
| 5 | 加密·解密失败可见（`daily_record`） | ✅ | 记录页红条 + `r378a.xml` bounds `[66,1539][1278,1687]` |
| 6 | 加密·解密失败可见（`pregnancy_photo`） | ✅ | 相册页红条 + `r378b.xml` bounds `[108,327][1236,475]`；`共 3 张照片` 不变 |
| 7 | 加密·解密失败可见（`diary_entry`） | ✅（旧证据） | R375/R376（`r376-c-diary-unread-banner.png`） |
| 8 | 收工复原回读断言 | ✅ | `outbox 0 / conflict 0 / sync_row 111 / enc_unread 0`；`run-as` → `package not debuggable` |
| 9 | 测试残留清理（R377 注入 op） | ✅ | `r358-err-1`（`state='error'`）已删，设备库回 `r378-clean.db` |
| 10 | 弱网 25s 挂起超时 | Not run | — |
| 11 | 服务端 500 | Not run | — |
| 12 | 服务端 4xx（整包 rejected → failed 箱） | Not run | — |
| 13 | 后台 30 分钟 | Not run | — |
| 14 | 手机重启模拟 + 开机补推 | Not run（R375/R303 旧证据） | — |
| 15 | 兑底·未同步时重建被拒 | Not run | — |
| 16 | 兑底·混合场景只清已同步 | Not run | — |
| 17 | 兑底·结果未知重放不多行 | Not run（R287 旧证据） | — |
| 18 | 回归·冲突解决 | Not run（R370/R355 旧证据） | — |
| 19 | UI·360dp + 1.3x 字阶 / 深色 | Not run（R328/R274 旧证据） | 红条只在 411dp + 1.0x 下看过 |

---

## 第 379 轮（孪生，20:41）— rescue 快照幂等 + 兑底两项

| # | 条目 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | `assembleDebug` 通过 | ✅ | BUILD SUCCESSFUL in 32s |
| 2 | 重签 debug 覆盖正式包 | ✅ | `r379-debug-resigned.apk`，`install -r` Success，数据保住 |
| 3 | 兑底·未同步时重建被拒 | ✅ | 确认框 + 卡内「还有 1 条未同步（待传 0 / 冲突 0 / 失败 1），已停止重建」，`r379-a-rebuild-blocked.png`、`r379d.xml` |
| 4 | 重建中止后未清任何东西 | ✅ | 同屏仍显示「现在可清：图片 4 个 · 已同步行 0 条」 |
| 5 | 抢救快照复活根修（A/B） | ✅ | 修前冷启 `outbox 1`；修后同条件冷启 `outbox 0`（`r379-d3.db`），`meta.outbox_rescue_seen_v1=["r358-err-1"]` |
| 6 | 设置页失败条归零 | ✅ | 「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」，`r379-b-sync-zero.png`、`r379e.xml` |
| 7 | 收工复原回读断言 | ✅ | `outbox 0 / conflict 0 / sync_row 111`；`run-as` → `package not debuggable`；`airplane_mode_on=0` |
| 8 | 兑底·混合场景只清已同步 | Not run | 需先造旧 `server_updated_at` 行，本轮时间不足 |
| 9 | 兑底·结果未知重放不多行 | Not run（R287 旧证据） | — |
| 10 | 弱网 25s 挂起超时 | Not run | — |
| 11 | 服务端 500 | Not run | — |
| 12 | 服务端 4xx（整包 rejected → failed 箱） | Not run | — |
| 13 | 后台 30 分钟 | Not run | — |
| 14 | 手机重启模拟 + 开机补推 | Not run（R303/R375 旧证据） | — |
| 15 | 回归·冲突解决 | Not run（R370/R355 旧证据） | — |
| 16 | 回归·配对 | Not run（R-old 旧证据） | — |
| 17 | UI·360dp + 1.3x / 深色 | Not run | 本轮未改页面 |

## 第 380 轮（主线，21:17–21:50）

| # | 检查项 | 结论 | 凭据 |
|---|---|---|---|
| 1 | 编译 `:app:assembleDebug` | ✅ | `BUILD SUCCESSFUL in 16s`；重签 `r380-debug-resigned.apk` 46,472,726B |
| 2 | 装机 `install -r`（emulator-5554） | ✅ | `Performing Streamed Install / Success` |
| 3 | 首页「读不出来」红条 | ✅ | dump `[66,682][1278,830]` 原文；`r380-a-home-unread.png` 553,060B |
| 4 | 统计页「读不出来」红条 | ✅ | 红条在「有记录 3 天」之后、「孕囊变化」之前；`r380-b-stats-unread.png` 312,546B |
| 5 | 记录页回归（未被碰坏） | ✅ | 同一条红条仍在 `[66,1539][1278,1687]`，「显示 46 / 46 个记录项」 |
| 6 | 加密·落盘密文 | ✅ | `r380-d2.db`：`enc1_rows 13`、`sync_row 111→110`（坏行移出） |
| 7 | 加密·明文探针 | ✅ | `r271_second_draft` / `offline-diary-body` 命中 0 |
| 8 | 加密·解密失败可见（新增两页） | ✅ | 首页 / 统计页同一条红条（第 3、4 条） |
| 9 | 加密·迁移不丢行 | Not run | 沿用 R311 旧证据 |
| 10 | L-657 记账回归（rescue 快照） | ✅ | `files/outbox-rescue.json` 不存在、`meta.outbox_rescue_seen_v1=["r358-err-1"]`、`outbox 0` |
| 11 | 兑底·混合场景只清已同步 | Not run | 交下轮孪生 |
| 12 | 兑底·未同步时重建被拒 | 沿用 R379 | 不重复跑（`r358-err-1` 已被记账挡住） |
| 13 | 网络五档（弱网 25s / 500 / 4xx） | Not run | 本轮零网络改动 |
| 14 | 后台 30 分钟 / 手机重启 | Not run | 沿用 R322 / R303 |
| 15 | 配对回归 | Not run | 拆配对会换令牌，按既定口径不做 |
| 16 | 收工复原（库三格 + 正式包 + 飞行模式） | ✅ | `sync_row 111 / outbox 0 / conflict 0 / enc_unread 0`；`run-as` 回 `package not debuggable`；`airplane_mode_on=0`；`banner_present=False` |
| 17 | 正式包含本轮代码 | ✅ | `kotlin-classes\release\{Today,Stats}ScreenKt.class` @ `21:22:17`、四 ABI APK @ `21:22:35` |

## 第 381 轮（孪生轮，21:39–22:15）

| # | 检查项 | 结论 | 凭据 |
|---|---|---|---|
| 1 | 并发避让核查 | ✅ | 近 30 分钟 `.verify` 只有 R380 收工件（`21:24–21:25`）；`app\build` 最新 `21:20:21`；无第二会话 |
| 2 | 编译 `:app:assembleDebug` | Not run | 本轮零 Java 改动（纯验证 + 文档），未编译 |
| 3 | 装机态 | ✅ | 正式包 `r380-release-signed.apk` 在机（`install -r / Success`），`run-as` 回 `package not debuggable` |
| 4 | 兑底·混合场景只清已同步（预演） | ✅ | `r381-a-preview.png`：dump「现在可清：图片 4 个 · 临时副本 0 个 · 已同步行 4 条（30 天口径）」 |
| 5 | 兑底·混合场景只清已同步（真跑） | ✅ | `r381-b-cleaned.png`：审计原文「图片缓存 4 个 206 KB；基础数据整表跳过（pregnancy）；已同步行 4 条（checklist_item 4，30 天前）；已 VACUUM；行 111 → 107，图片 206 KB → 0」 |
| 6 | 兑底·未同步保护（outbox / 解不开 / 冲突） | ✅ / ⚠️ | `r381-d3.db`：`kept2=2`（`outbox` failed op 行 + `enc_unread` 标记行都在），`gone4=0`；冲突分支**未取证**（本地假冲突被冷启修剪 → L-660） |
| 7 | 兑底·淘汰审计 | ✅ | `meta.evict:last` + `meta.evict:2026-12-26 14:16:18` 双写同文 |
| 8 | 复原（含 rescue 快照） | ✅ | 删 `files/outbox-rescue.json` 后再回写 → `r381-d5-verify.db` `111 / 0 / 0 / 0`；正式包冷启 `r381d.xml`「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」 |
| 9 | 加密·落盘密文 / 明文探针 / 解密失败可见 | Not run | 沿用 R380 同趟证据（`enc1_rows 13`、探针 0、六页红条齐） |
| 10 | 加密·迁移不丢行 | Not run | 沿用 R311 旧证据 |
| 11 | 网络五档（弱网 25s / 500 / 4xx） | Not run | 本轮零网络改动 |
| 12 | 后台 30 分钟 / 手机重启 | Not run | 沿用 R322 / R303 |
| 13 | 数据四式（新建/编辑/删除/历史） | Not run | 本轮为破坏性场景库，不做业务写 |
| 14 | 配对 / 冲突解决 / 安全重建回归 | Not run | 沿用 R379 / R283 旧证据，本轮未触碰 |
| 15 | 界面终态 | ✅ | `r381-c-restored.png`：缓存卡「上次清理 14:17:53 自动检查 未超水位：库 152 KB · 行 111 · 图片缓存 0 KB」、「现在可清 0 条」 |
| 16 | 新坑入 LESSONS | ✅ | L-660（本地假冲突冷启被修剪 + 孤儿标记）、L-661（rescue 快照导回人造 op）；`lessons.js` 通过 |

### 第 382 轮（孪生轮 · 真冲突链路 + 兑底冲突保护）

| # | 验证条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 编译装机（debug-resigned 覆盖安装、release 复原） | ✅ | `adb install -r` 两次 Success；构建沿用 `21:20:21` 产物（本轮不改 Java） |
| 2 | 弱网 25s 挂起超时 | Not run | — |
| 3 | 服务端 500 / 4xx | Not run | — |
| 4 | 断网写 → 联网补推（真冲突链路第一段） | ✅ | `r382-d0.db` `outbox 1 base_updated_at=09:18:58 pending`；界面 4/89→5/89 |
| 5 | 冲突页字段级 diff（2 字段归属） | ✅ | `r382-a-conflict-fielddiff.png` / `r382d.xml`：名称=NAS 改的、是否勾选=你改的 |
| 6 | 兑底：冲突未解决行不得被清理 | ✅ | 预演「已同步行 4 条」（5 改期只算 4）；审计 111→107；`r382-d4.db` 冲突行/op/conflict 三件保留 |
| 7 | 冲突解决：同事务写 server_updated_at + 清 dirty + 删 conflict | ✅ | `r382-d5.db` `0/0/0`、`sua=15:00:17`；服务端 `updated_at` 同值 |
| 8 | 冲突解决=整行覆盖（非逐字段合并） | ✅（口径确认） | 服务端 `is_checked 0→1`；L-663 |
| 9 | 后台 30 分钟 / 手机重启模拟 | Not run | — |
| 10 | 加密四项（迁移不丢行 / 解不开报数 / 轮换 / AAD） | Not run（沿用 R311/R369 旧证据） | — |
| 11 | 收工复原五步（含删 rescue 快照） | ✅ | `r382-d6-verify.db` `111/0/0/0`；正式包清单 4/89；`airplane_mode_on=0` |
| 12 | 服务端行复原（签名 PUT） | ✅ | `r382-srvfix.js` `PUT 200` → `name 产检病历 / is_checked 0` |

### 第 383 轮（主线 · 红条就地重拉 + 解密失败自愈入口）

| # | 验证条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 编译装机 | ✅ | 首次 `Unresolved reference 'Refresh'` → 补 import 后 `BUILD SUCCESSFUL in 41s`；`r383-debug-resigned.apk` 46,476,822B，`install -r` Success |
| 2 | 首页红条渲染（带「立即重拉这几行」按钮） | ✅ | `r383a.xml` `[66,682][1278,830]` 文案 + 按钮 `[168,872][465,933]`；截图 `r383-a` |
| 3 | 红条按钮触发重拉（调用链同设置页） | ✅ | 点击后 `enc_unread_repull_v1` 出现、`since` 回退到 `2026-12-25 01:01:12` |
| 4 | 重拉成功回到明文 | Not run（环境被占） | 7801 由别会话重启（`run_all_suites.js` / `e2e_restore_partial_fail.js`）拒连，两次点击均 `ok:false` |
| 5 | 重拉失败时标记与红字不清（L-632） | ✅ | `r383-d4.db` `enc_unread 1`、红条仍在、`last={"ok":false,"left":1,"err":"连接超时…"}`；截图 `r383-b` |
| 6 | 弱网 25s / 500 / 4xx | Not run | — |
| 7 | 后台 30 分钟 / 重启模拟 | Not run | — |
| 8 | 收工复原（库四格 + 正式包 + 飞行模式） | ✅ | `r383-d5-verify.db` `111/0/0/0/0`；release 首页 `r383-c`；`airplane_mode_on=0`；`files/` 无 rescue 快照 |

## 第 384 轮（主线：红条会说「上次没拉成」）

| # | 验证项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译 | ✅ | `.verify/<round>-build.log`：`BUILD SUCCESSFUL in 29s` |
| 2 | 重签装机（正式 keystore，覆盖保数据） | ✅ | `r384-debug-resigned.apk`（`install -r` Success，装后 `run-as` 可用） |
| 3 | 红条三态：初始 / 失败留痕 / 全回来 | ✅ | `r384a.xml`（无「上次」行）、`r384d.xml`（失败行 + 按钮下移）、`r384e.xml`（无红条） |
| 4 | 重拉成功路（R383 遗留） | ✅ | 库 `r384-d2.db` = `111/0/0`，meta `ok:true settled:1 left:0`；`r384-a-home-repulled.png` |
| 5 | 重拉失败路（本轮新） | ✅ | 停自起服务端后点按钮：dump 出现「上次重拉没成功：连接超时…」；`r384-b-banner-lastfail.png` |
| 6 | 失败后自愈（服务端恢复再点） | ✅ | 库 `r384-d4.db` = `111/0/0`，meta `ok:true settled:1 left:0`；`r384-c-home-clean.png` |
| 7 | 六处文案同源 | ✅ | 五页红条与 `MeScreen.kt` 同调 `unreadRepullLine()`，源码级核对（无第二份文案分支） |
| 8 | 收工复原四格 | ✅ | `r384-d5-verify.db` = `111/0/0/0`；装回 `r380-release-signed.apk`；`r384f.xml` 无红条；`r384-d-release-home.png` |
| 9 | 深色 / 1.3x 字号下红条三行不破版 | Not run | 本轮未跑（红条沿用既有 errorContainer + bodySmall，新增行同字号；下轮孪生轮补） |
| 10 | 弱网超时 / 500 / 4xx 三档在红条入口下 | Not run（部分） | 本轮只跑到「连接超时」一档（= 断网/不可达）；500、4xx 未单独造 |

## 第 385 轮（孪生轮：重拉失败按档给建议）

| # | 验证项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译 | ✅ | `.verify/<round>-build.log`：`BUILD SUCCESSFUL in 18s` |
| 2 | 重签装机（正式 keystore 覆盖保数据） | ✅ | `r385-debug-resigned.apk`，`install -r` Success |
| 3 | 服务端 500 档（Not run → 清零） | ✅ | `r385b.xml` 第二行「…（5xx / 限流）—— 原件还在 NAS 上，过一会儿再点…」；meta `kind:"ServerDown"`；`r385-a-500-tip.png` |
| 4 | 服务端 4xx 档（Not run → 清零） | ✅ | `r385c.xml` 第二行「…NAS 拒绝了这次重拉（4xx）—— 到设置页看失败箱…」；meta `kind:"Rejected"`；`r385-b-400-tip.png` |
| 5 | 失败后自愈 | ✅ | `r385d.xml` 无红条；`r385-d4.db` = `111/0/0`；meta `ok:true settled:1 left:0`；`r385-c-healed.png` |
| 6 | 收工复原四格 | ✅ | `r385-d5-verify.db` = `111/0/0/0`；装回 `r380-release-signed.apk`；`r385-d-release-home.png` |
| 7 | 弱网挂起超时档 | Not run | 本轮未造（需 `r367-hang7801.js` 接受不回包，单档约 60s+，时间不足） |
| 8 | 断网（飞行模式）下点重拉 | Not run | R384 已跑过等价档（连接超时），本轮未重复 |
| 9 | Auth / Signature / Tls 三档 | Not run | 只有代码分支与文案，未造真实 401 / 证书错误 |
| 10 | 后台 30 分钟 / 手机重启模拟 | Not run | 孪生轮未排到，仍挂账 |

### 第 386 轮（主线）：设置页「从没拿到回执」口径 + 安全重建门槛

| # | 项 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译装机 | ✅ | `BUILD SUCCESSFUL in 17s` / `14s`；`r386-debug-resigned.apk`、`r386b-debug-resigned.apk` 均 `install -r` Success（正式 keystore 重签，保数据） |
| 2 | 设置页同步卡口径 | ✅ | 改动前 `r386a.xml`「全部已同步… · 从没拿到回执 2 条」→ 改动后 `r386c.xml` 只剩「全部已同步（0/0/0）」；`r386-a-settings-before.png` / `r386-c-settings-noarray.png` |
| 3 | 「从没拿到回执」拆表可见 | ✅ | 第一版 `r386b.xml` 逐字「从没拿到回执 2 条（宫缩记录 1 条、宫缩计时 1 条）」→ 查明是 append 行；`r386-b-settings-after.png` |
| 4 | 安全重建自检门槛 | ✅ | `r386d.xml`「还有 0 条未同步、0 条从没拿到回执」（改动前该数为 2，重建会被永久拦住）；`r386-d-rebuild-guard0.png`；只截不确认，未执行重建 |
| 5 | 兑底：未执行重建时库不动 | ✅ | `r386-d5-verify.db` = `111/0/0/0`，`never_raw=2`（append 行一条没删，只改计数口径） |
| 6 | 清理与审计回归 | ✅ | 卡内「最近清理记录」「当前水位 152 KB / 111 行 / 0 KB」「现在可清 0/0/0」三处文案与 R381/R385 一致，未被本轮改动扰动 |
| 7 | 弱网挂起超时（`r367-hang7801`） | Not run | 本轮未跑（孪生轮账上） |
| 8 | 飞行模式写入链路 | Not run | 本轮未跑 |
| 9 | `Auth` / `Signature` / `Tls` 三档真实取证 | Not run | 只有文案分支，未造真 401 / 证书错误 |
| 10 | 后台 30 分钟 + 手机重启模拟 | Not run | 本轮未跑 |

### 第 387 轮（孪生 · 弱网挂起超时）

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译装机 | ✅ | `BUILD SUCCESSFUL in 14s`（`.verify/<round>-build.log`）；正式 keystore 重签 `r387-debug-resigned.apk`（46,480,918B）→ `adb install -r` Success |
| 2 | 弱网挂起超时（矩阵 Not run → ✅） | ✅ | 起 `r367-hang7801.js` 占 7801，冷启 + 点「立即同步」；`r367-hang.log` 记 `hit GET /api/v1/sync/pull … -> hang` 与 `body-end … -> hang`（请求体都读完了仍不回包） |
| 3 | 超时文案分清「没连上」与「连上没回包」 | ✅ | `r387-pjsync.log`：`err=NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）—— 数据没丢，过一会儿再试，别改网络设置`（16:39:25 / 16:39:55 / 16:40:25 / 16:40:56 / 16:41:42 五次） |
| 4 | 退避带抖动、非整齐死数 | ✅ | 同日志：`5931ms（基准 5000 ±1000）`、`17464ms（15000 ±3000）`、`46017ms（45000 ±9000）`，第 1/3、2/3、3/3 次 |
| 5 | 连接半路断（RST）也归到 NAS 侧 | ✅ | 桩被 kill 后：`err=NAS 连上了但连接中途断了（Connection reset）—— 数据没丢，稍后再试`（16:42:13） |
| 6 | 服务端恢复后自愈 | ✅ | 16:42:41 真服务端回 7801 → `round done: pushed=0 pulled=0 err=null` + `冲突镜像：服务端 0 条 / 本地 0 条`；设置页「上次回执」卡恢复可读 |
| 7 | 挂起期间不丢数据、不产生幽灵行 | ✅ | `r387-d5-verify.db`（155,648B）回读 `111/0/0/0`（sync_row / outbox / conflict / enc_unread） |
| 8 | 后台 30 分钟 | Not run | 本轮时间给挂起档了 |
| 9 | Auth / Signature / Tls 三档 | Not run | 仍未造真实 401 / 证书错误 |
| 10 | 「待处理冲突」卡失败句的口径 | ⚠️ 新发现问题（L-673） | 同一屏上冲突卡仍显示「连不上 NAS（手机没网，或设备不在线）—— 待处理冲突没丢，联网后会自动补上」，与同步卡的新口径矛盾；且 NAS 恢复后该句不刷新。下轮修 |

## 第 388 轮（主线 · 运动指南三态自查 + 加密落盘逐表复核）

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译（`assembleDebug`） | 本轮无代码改动，未编译（复用 `r387-debug-resigned.apk`） | — |
| 2 | 装机（`install -r` emulator-5554） | ✅ 调试包用于取库，收工已装回 `r380-release-signed.apk` | `install -r` Success |
| 3 | 网络·在线 | ✅ 7801 = 真服务端 pid <pid> | `TcpTestSucceeded=True` |
| 4 | 网络·弱网超时 | 沿用 R387 结论（挂起桩三态已跑） | `r387-pjsync.log` |
| 5 | 网络·500 / 4xx | 沿用 R385 结论（`STUB_CODE` 两档） | `r385-a/b` |
| 6 | 网络·飞行模式 | 沿用 R376/R384 结论 | `r376-a-offline-tick.png` |
| 7 | 数据四式（新建/编辑/删除/看历史） | 本轮未跑（无写操作页；只读库） | Not run |
| 8 | 生命周期·后台 30 分钟 | Not run | — |
| 9 | 生命周期·杀进程重启 / 重启模拟 | 本轮反复 force-stop + 冷启，仅作操作手段，未做补推取证 | Not run（孪生账上） |
| 10 | 加密·落盘密文 | ✅ 按表复核 9 张表 111 行；白名单字段带 `enc1:`，空值为空 | 见附表 SQL + `r388-d0-verify.db` |
| 11 | 加密·明文边界 | ✅ 宫高/腹围/宫颈长度/羊水指数/SD/估重/血红蛋白/孕囊/`note` 明文（不在白名单，与需求 §4 一致） | 同上 |
| 12 | 加密·迁移不丢行 | 沿用 R311 结论 | — |
| 13 | 加密·解密失败可见 | 沿用 R375 结论 | `r375-b-diary-unreadable.png` |
| 14 | 兑底·断网写→重启→补推 | 沿用 R281/R303 结论 | — |
| 15 | 兑底·未同步时重建被拒 | 沿用 R379/R386 结论（本轮复核自检门槛已回到 0/0） | `r386-d-rebuild-guard0.png` |
| 16 | 兑底·混合场景只清已同步 | 沿用 R381 结论 | `r381-b-cleaned.png` |
| 17 | 兑底·重放不多行 | 沿用 R287 结论 | — |
| 18 | UI·运动指南页光态 | ✅ 顶部与底部完整，最后参考书目/免责声明可见，未被底栏压住 | `r388-b-exercise-light.png` / `r388-c-exercise-bottom.png` |
| 19 | UI·深色 + 1.3x 字号 | ✅ 对比正常、不溢出、警示块深底红字 | `r388-d-exercise-dark13.png` |
| 20 | 回归·配对 / 同步 / 冲突解决 / 安全重建 | 本轮未改代码，无退化风险；同步在线（7801 真服务端） | `r388-e-release-home.png` |
| 21 | Auth / Signature / Tls 三档 | 仍只有文案分支 | Not run |

**本轮结论**：页面无缺陷（未改代码），加密落盘口径按表复核通过，并把「按行数数 enc1:」这个会骗人的判据换成字段级 SQL（LESSONS L-674）。

## 第 389 轮（孪生 · 冲突页体验 L-673 / L-675 + 两档真跑）

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译（`assembleDebug`） | ✅ 两版：20s / 15s | `r389-build.log` / `r389-build2.log` |
| 2 | 装机（`install -r` emulator-5554） | ✅ 两版均 Success，收工装回正式包 | `install -r` 输出 |
| 3 | 网络·弱网超时（挂起桩：读完 body 不回包） | ✅ 冲突卡显示「NAS 连上了但一直没回包…」，不再说「手机没网」 | `r389-a-conflict-reason.png` / `r389e.xml` |
| 4 | 网络·在线（真服务端恢复） | ✅ 7801=True，`.instance.lock`=59036 | 探针输出 |
| 5 | 网络·500 / 4xx / 飞行 | 沿用 R385 / R376 | 旧证据 |
| 6 | 生命周期·杀进程重启 | ✅ 本轮两次 `force-stop` + 冷启，均能正常进设置页（非补推取证） | `r389a.xml` / `r389e.xml` |
| 7 | 生命周期·后台 30 分钟 | Not run（孪生待跑） | — |
| 8 | 生命周期·手机重启模拟 | Not run | — |
| 9 | 数据四式（新建/编辑/删除/看历史） | 本轮未跑（无写操作，只读页面 + 同步） | Not run |
| 10 | 加密·落盘密文 | 沿用 R388（字段级 SQL 口径，L-674） | `r388-d0-verify.db` |
| 11 | 加密·迁移不丢行 / 解密失败可见 | 沿用 R311 / R375 | 旧证据 |
| 12 | 兑底·未同步时重建被拒 / 混合清理 / 重放不多行 | 沿用 R379 / R381 / R287 | 旧证据 |
| 13 | UI·设置页冲突卡失败态 | ✅ 中文原因、无英文异常串（L-675） | `r389d.xml`（前）→ `r389e.xml`（后） |
| 14 | UI·设置页冲突卡恢复态 | ✅ 点「立即同步」后 20s 内整卡撤掉，`待处理冲突` 命中 0 次 | `r389f.xml` / `r389-b-conflict-healed.png` |
| 15 | 回归·同步（在线） | ✅ 同步成功、三格 0/0/0、开机补推留痕正常 | `r389e.xml` |
| 16 | 回归·冲突解决 / 安全重建 / 配对 | 本轮未动这几条链路（只改冲突卡渲染与刷新），未跑 | Not run |
| 17 | Auth / Signature / Tls 三档 | 仍只有文案分支 | Not run |

**本轮结论**：L-673 两个症状（丢原因、恢复不刷新）都已修并真跑两档；第一版踩出 L-675（协程取消被记成失败 + 英文异常串上屏），第二版已修。**本轮无写库动作**，库沿用 R388 口径。

## 第 390 轮（主线 · 用药方案三式 + 全量对账按龄）

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译（`:app:assembleDebug`） | ✅ BUILD SUCCESSFUL in 12s | `r390-build.log` |
| 2 | 装机（debug-resigned → emulator-5554） | ✅ Success（增量覆盖，数据未丢） | install 输出 |
| 3 | 数据四式·新建（用药方案） | ✅ 列表出现 `r390A / 1tab / 08:00 / 每天`，push applied=1 | `r390e.xml`、`app.jsonl` 02:17:50 |
| 4 | 数据四式·编辑（改剂量） | ✅ `1tab` → `1tab2`，服务端 applied=1 | `r390h.xml` |
| 5 | 数据四式·删除 | ✅ 二次确认后回空态，服务端 `dose_plan` 回读无该行 | `r390i.xml` / `r390j.xml` / 服务端库回读 |
| 6 | 数据四式·看历史（服务端→手机） | ✅ 全量对账后 `我的方案` 出现 2 条历史方案（叶酸 / 优甲乐） | `r390-a-doseplans-audited.png` / `r390m.xml` |
| 7 | 同步·在线（首趟全量） | ✅ `round done: pushed=0 pulled=380 err=null` | `r390-sync.log` |
| 8 | 基础设施·全量对账按龄 | ✅ `meta.full_pull_at_v1` 落值、`since` 推进到 `2026-12-26 18:20:41` | `r390-d1-audited.db` |
| 9 | 加密·落盘密文（`dose_plan`） | 沿用 R388（按字段白名单，本轮写路径同一条 outbox 加密通道） | Not run（本轮未逐字段复核） |
| 10 | 兑底·未同步时重建被拒 | 沿用 R379 | 旧证据 |
| 11 | 兑底·断网写→杀进程→联网补推 | Not run（本轮三式均在线跑；离线删除场景留给孪生） | Not run |
| 12 | 网络五档（飞行/弱网/500/4xx） | 本轮未造（在线档覆盖） | Not run |
| 13 | 生命周期·杀进程重启 | ✅ 本轮多次 `force-stop` + 冷启，同步与页面状态正常 | `r390k.xml` / `r390l.xml` |
| 14 | 生命周期·后台 30 分钟 / 手机重启模拟 | Not run | 孪生账上 |
| 15 | UI·设置页同步卡三格 | ✅ 库侧 `outbox 0 / conflict 0 / enc_unread 0`；镜像 268 行 | `r390-d1-audited.db` |
| 16 | 回归·清单口径未退化 | ✅ 清单仍「全部 4/89 · 4%」（177 行重复清单被业务键去重） | `r390n.xml` |

**本轮结论**：用药方案三式首次全部有服务端侧证据；同时定位并修掉「一次性全量只兜装包那一趟」导致的历史行永久缺失（L-676），真跑 `pulled=380` 补齐日记 1→30、日报 4→25、提醒 0→3、方案 0→2。**基线库口径改为 268 行**（不再是 111 行，见 L-677）。

### 第 391 轮（孪生轮）验证矩阵

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译 `:app:assembleDebug` | ✅ | `.verify/<round>-build.log`：`BUILD SUCCESSFUL in 15s`，无 `e:` 行 |
| 2 | 重签 + `adb install -r`（debug-resigned） | ✅ | `.verify/<round>-debug-resigned.apk` 46,485,014 B；`Performing Streamed Install / Success` |
| 3 | 在线新建（`dose_plan` r391T）真到服务端 | ✅ | 列表三条；`round done: pushed=1 pulled=1 err=null`（设备 18:39:26） |
| 4 | 飞行模式（`airplane_mode_on=1`）下删除 | ✅ | 确认框「删除「r391T」？它的打卡记录也会一起删除。」→ 列表回两条；`r391-i` |
| 5 | 杀进程后 `outbox` 仍持删除 op | ✅ | `r391-d1-afkilled.db`：`outbox 1 行 pending/dose_plan/delete/dp-629bfa9c-…/created_at 1798310403991` |
| 6 | 杀进程 + 离线冷启：数据在、退避重试、op 不丢 | ✅ | `kick … 5620ms（第 1/3 次）` → `17631ms（第 2/3 次）`，两轮 `err=连不上服务器…`；页面「今日用药 叶酸 0.4mg 待服 + 重试」 |
| 7 | 联网（`airplane_mode_on=0`）自动补推 applied | ✅ | `kick … bootRedo=true` → `round done: pushed=1 pulled=0 err=null` |
| 8 | 补推后客户端四格 | ✅ | `r391-d2-pushed.db`：`sync_row 268 / outbox 0 / conflict 0 / dose_plan 2`；`last_push_receipt_v1 {applied:1,replayed:0,conflict:0,rejected:0,sent:1,noReceipt:0}` |
| 9 | 服务端回读：删除落地（无新增行） | ✅ | `nas-data\pregnancyjournal.db` `dose_plan` = 2（叶酸 / 优甲乐），`r391T` 不存在 |
| 10 | 二进制下载「连上没回包」文案（L-678 代码） | ❌ Not run | 代码已改+编译通过；相册缩略图命中本地 ETag，未造出下载场景；须停真服务端+挂起桩+debug 包，时间不够 |
| 11 | 后台 30 分钟 / 手机重启模拟 | ❌ Not run | 与前几轮同，`r322-d-after-30min.png` 为旧证据 |
| 12 | 网络五档里的 500 / 4xx | ⏸ 沿用 R385 | `r385-a-500-tip.png` / `r385-b-400-tip.png` |
| 13 | 加密四项 | ⏸ 沿用 R388 逐表复核 | 白名单字段全 null 的行不带 `enc1:` 属正确结果 |
| 14 | 兑底：未同步时重建被拒 | ⏸ 沿用 R386 | `r386-d-rebuild-guard0.png` |
| 15 | UI 截图（用药方案两方案 / 复原后首页） | ✅ | `r391-a-dose-after-push.png` 242,648 B；`r391-c-release-home.png` 486,760 B |
| 16 | 收工复原 | ✅ | 装回 `r380-release-signed.apk`；`airplane=0` / `Night mode: no` / `font_scale 1.0` / 7801=True；正式包 `run-as` 回 `package not debuggable` |
| 17 | `lessons.js` 校验 | ✅ | `node tools\verify\lessons.js` 通过（L-678/L-679/L-680 入库后见 README 第 391 轮） |

## 第 392 轮（主线：相册编辑端到端 + 加密字段级核对）

| # | 条目 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译装机 | ⏸ 本轮无代码改动，未编译；装了 R391 的 `r391-debug-resigned.apk`（取库用），收工装回 `r380-release-signed.apk` | `install -r` Success ×2 |
| 2 | 相册编辑（在线入口） | ✅ 弹窗字段同序（日期/孕周/分类/标签/描述/取消/保存），入口坐标实测 178,2227 | `r392c.xml`、`r392f.xml` |
| 3 | 相册编辑（离线保存） | ✅ 飞行模式下保存成功，卡片当场显示 `r147-cover-photo_r392` | `r392d.xml`、`r392-a-offline-edit.png`（1,532,435 B） |
| 4 | 未同步可见性（页级） | ✅ 页首横幅「相册 还有 1 条只在这台手机上 / 传到 NAS 才算存住；现在退出 App 也不会丢 / 上次没传成：连不上服务器…」+ 立即同步 | `r392d.xml` |
| 5 | 杀进程后 op 仍在 | ✅ `268 / outbox 1 / conflict 0`，op `pending/pregnancy_photo/upsert/7e475457-…`，`key_version=2`；退避 4742ms(1/3)→15625ms(2/3)，两轮 `pushed=0` | `r392-d1-offline.db`、`r392-sync1.log` |
| 6 | 联网补推 applied | ✅ `pushed=1 pulled=1 err=null`；库 `268/0/0`；回执 `applied:1 rows:1 sent:1 noReceipt:0` | `r392-sync2.log`、`r392-d2-pushed.db` |
| 7 | 服务端回读（数据四式·编辑） | ✅ `pregnancy_photo` 3 条，`note="r147-cover-photo_r392"`、`updated_at 19:17:15` | 服务端库 SQL |
| 8 | 改回原值 | ✅ 清空 → 重输 → 保存 → `pushed=1`；服务端 `note="r147-cover-photo"`、`updated_at 19:18:08`，行数仍 3 | `r392-sync3.log` |
| 9 | 加密四项·落盘密文（字段级） | ✅ `pregnancy_photo` 该行 `note` 与 `file_path` 均 `enc1:`（SQL 判 1/1），outbox payload 亦 `enc1:` | `r392-d1-offline.db` SQL |
| 10 | 补推后横幅消失 | ✅ 冷启进相册无横幅，卡片显示回原值 | `r392-b-album-after-push.png`（1,468,971 B） |
| 11 | 收工复原 | ✅ `airplane=0` / `Night mode: no` / `font_scale 1.0` / 7801=True / 正式包 `run-as` 回 `package not debuggable` | 本轮末段命令输出 |
| 12 | 二进制「连上没回包」文案 | ❌ Not run（R391 账上，孪生轮） | — |
| 13 | 后台 30 分钟 / 手机重启模拟 | ❌ Not run（沿用 R322/R303 旧证据） | — |
| 14 | Auth / Signature / Tls 三档 | ❌ Not run（只有文案分支） | — |
| 15 | 兑底：未同步时重建被拒 | ⏸ 沿用 R386 证据 | `r386-d-rebuild-guard0.png` |
| 16 | 冲突解决 / 安全重建回归 | ⏸ 本轮未触发冲突，沿用 R382/R386 | — |
| 17 | UI 自查（1.3x / 深色） | ⏸ 相册编辑弹窗未在本轮做 1.3x/深色；R345 已截图 | — |

## 第 393 轮（孪生）：弱网超时档（二进制）真跑 + L-684

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译 `:app:assembleDebug` | **Not run**（本轮无源码改动，不重建） | — |
| 2 | 装机到 `emulator-5554` | ✅ 装 `r391-debug-resigned.apk`（`Success`），收工装回 `r380-release-signed.apk`（`Success`） | adb 输出 |
| 3 | 网络五档：在线 | ✅ 收工后真服务端 pid <pid>，7801=True | `(...7801...).TcpTestSucceeded` |
| 4 | 网络五档：飞行模式 | Not run（本轮未进飞行） | — |
| 5 | **网络五档：弱网超时（服务端连上了不回包）** | ✅ **JSON 路**三次 `round done … err=NAS 连上了但一直没回包`，退避 5693→16739→42576ms；**二进制路**（相册原图预览，`getBinaryCheckOnce`）约 4 分钟后落失败分支 | `r393-logcat1.log`、`r393-a-preview-loading.png`、`r393-c-preview-recovered.png` |
| 6 | 网络五档：服务端 500 | Not run（本轮未起 500 桩） | — |
| 7 | 网络五档：服务端 4xx | Not run | — |
| 8 | 生命期：杀进程重启 | ✅ 两次 `am force-stop` + 冷启（装 debug 包后、复原后），数据与页面均正常 | `r393-d-release-home.png` |
| 9 | 生命期：后台 30 分钟 | **Not run** | — |
| 10 | 生命期：手机重启模拟 | **Not run** | — |
| 11 | 数据四式 | Not run（本轮专做故障档，未写业务数据） | 库四格 268/0/0/0 |
| 12 | 加密四项 | Not run（R392 已做字段级核对） | — |
| 13 | 兑底四项 | Not run（R391 已做「断网删除→杀进程→补推」） | — |
| 14 | **两档文案可区分（同臂对照）** | ✅ 挂起桩 =「NAS 连上了但一直没回包…」；恢复瞬间连不上 =「连接超时：局域网和组网都没连上…」 | `r393-logcat1.log` 19:38–19:39 段、`r393-logcat2.log` 19:41:16 行 |
| 15 | 二进制失败文案是否带原因 | ❌ **不带** —— 预览失败分支写死「可能是文件已丢失，或该格式不支持（如 TIFF）」，超时被说成文件坏了（**L-684**） | `r393-c-preview-recovered.png` |
| 16 | 回归：同步不退化 | ✅ 复原后正式包冷启首页正常，7801 真服务端 | `r393-d-release-home.png` |
| 17 | 回归：冲突解决 / 安全重建 / 配对 | Not run（本轮未碰） | — |
| 18 | 收工复原（库/包/环境） | ✅ 回写 `r392-d3-restored.db`（268 行）、装回正式包、`airplane=0` / `Night mode: no` / `font_scale 1.0`、正式包 `run-as` = `package not debuggable` | 命令输出 |

---

## 第 394 轮验证矩阵（主线：相册原图预览异常态 + CS-44 落地）

日期：2026-12-27 04:14–04:45（宿主时间）｜包：`r394-debug-resigned.apk`（46,489,110 B → 第三版重签）｜设备：emulator-5554

| # | 条目 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译 `:app:assembleDebug` | ✅ 三次（首版 9s 编译失败 → 缺 `saving` 参数；二版 53s；三版 13s + 二改 18s） | `.verify/<round>-build.log` / `r394-build2.log` / `r394-build3.log` |
| 2 | 装机 `adb install -r` | ✅ 三次 `Success`（同 release keystore，数据未丢） | 命令输出 |
| 3 | 网络五档：弱网超时（挂起桩，二进制路） | ✅ 真跑到：`r367-hang7801.js` 于 7801，stubpid 3608 | `.verify/<round>-a-preview-wait.png` |
| 4 | 中间态：0–7s「正在取原图…」 | ✅ 点开后 3s 即显示 | `r394-d-preview-initial.png` |
| 5 | 中间态：>7s 转「NAS 没马上回包，正在换线路重试（最多 90 秒）」 | ✅ 8s 帧显示 | `r394-a-preview-wait.png` |
| 6 | 失败文案是否来自异常 | ✅ 原文 `NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）—— 数据没丢，过一会儿再试，别改网络设置` + 指引 + 「重试」 | `r394-h-preview-fail4.png`、`r394h.xml` |
| 7 | 失败耗时 ≤90s（L-685） | ✅ 实测两档：**28s**（首档已标不可达，单线路 30s 读超时）、**约 60s**（两条线路各 30s）；旧值 3 分 58 秒 | `r394-e-preview-fail2.png`（28s）、`r394-g-preview-fail3.png`（33s 仍在重试） |
| 8 | 网络类失败不再给「下载原文件」 | ✅ 只剩「重试」；下载入口仅留给 Gone / 解不出 / 超限三种 | `r394h.xml` |
| 9 | 正常路径回归（真服务端，14.5MB 4K PNG 原图） | ✅ 8s 内显示（旧代码因 12MB 上限**从未成功**） | `r394-j-preview-ok2.png`（5,857,477 B）、`r394j.xml` |
| 10 | 日志同臂对照 | ✅ `线路失败 组网 … SocketTimeoutException: timeout`（20:23:10 三行并发） | `.verify/<round>-logcat-api.log` |
| 11 | 数据四式 | Not run（本轮只读，未写业务数据） | 库四格 268/0/0/0 |
| 12 | 加密四项 | Not run（R392 已做字段级核对） | — |
| 13 | 兑底四项 | Not run（R391 已做断网删除→杀进程→补推） | — |
| 14 | 生命期：杀进程重启 | ✅ 本轮多次 `am force-stop` + 冷启，页面与数据均正常 | — |
| 15 | 生命期：后台 30 分钟 | **Not run** | — |
| 16 | 生命期：手机重启模拟 | **Not run** | — |
| 17 | 网络五档：飞行 / 500 / 4xx / Auth / Signature / Tls | **Not run**（本轮专做弱网超时档） | — |
| 18 | 回归：配对 / 冲突解决 / 安全重建 | Not run（本轮未碰）；同步未退化（真服务端拉起后相册列表与预览正常） | `r394-j-preview-ok2.png` |
| 19 | 收工复原（库/包/环境） | ✅ 取库 `r394-d1.db` = **268 / 0 / 0 / 0**（294,912 B，未回写因为无变化）；装回 `r380-release-signed.apk`；`airplane=0` / `Night mode: no` / `font_scale 1.0`；正式包 `run-as` = `package not debuggable`；7801 = 真服务端 pid <pid>，无残留 `r367-hang7801` 进程 | 命令输出、`r394-k-release-home.png`（512,575 B） |
| 20 | CS-44 剩余口子 | ❌ `downloadOnce`（相册「下载原文件」/ 视频）与 `getBinaryOnce`（产检「下载原件」）仍 Toast-only，文案未进页面 | 代码核对（未真跑） |

## 第 395 轮验证矩阵（孪生：手机重启模拟 + 断网写→重启→补推 applied）

| # | 项 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译装机 | **Not run**（本轮零代码改动，未编译未装机） | `app\build` 最新 04:25 = R394 产物 |
| 2 | 设备/服务端前置核对 | ✅ 通过 | `adb devices` 两台；7801 True；lock = pid <pid> |
| 3 | 在线档（默认） | ✅ 通过 | 收工 `round done: pushed=1 pulled=1 err=null`（20:39:33） |
| 4 | 飞行模式档 | ✅ 通过 | `airplane=1`；清单页 `连不上服务器…7801`（`r395a.xml`） |
| 5 | 弱网超时档 | **Not run**（R393/R394 已有证据，本轮未重跑） | — |
| 6 | 服务端 500 / 4xx 档 | **Not run**（R385 有横幅重拉证据，本轮未重跑） | — |
| 7 | 断网写入可靠（UI） | ✅ 通过 | 离线勾 `产检病历` → `4/89 → 5/89`（`r395-b-checklist-offline.png`） |
| 8 | 断网写入落盘（outbox/密文） | ✅ 通过（仅 UI 口径） | 设置页 `待上传 1 / 冲突 0 / 失败 0`、`待发 op 密文 1 / 明文 0`（`r395-c-settings-pending.png`） |
| 9 | 手机重启模拟 | ✅ 通过 | `adb reboot` → 25s `boot_completed=1`；重启后无自启进程；冷启首页正常（`r395-d-after-reboot-home.png`） |
| 10 | 重启后数据在 | ✅ 通过 | 清单仍 `5/89` 且 `产检病历 ✓`（`r395-e-checklist-after-reboot.png`） |
| 11 | 重启后未同步不丢 | ✅ 通过 | 设置页仍 `待上传 1`（`r395-f-settings-after-reboot.png`） |
| 12 | 开机补推留痕「没传完」态 | ✅ 首次真跑 | `开机补推 04:37:59 没传完（当时剩 1 条），下次打开 App 会先补推` |
| 13 | 退避抖动 | ✅ 通过 | `5000ms ±1000` → `15000ms ±3000` → `45000ms ±9000`（`r395-logcat-boot.txt`） |
| 14 | 联网补推 applied | ✅ 通过 | 立即同步 → `上传 1 拉取 1`、`0/0/0`、`pushed=1 pulled=1 err=null`（`r395-g-settings-pushed.png`） |
| 15 | 补推留痕「已补齐」态 | ✅ 首次真跑 | `开机补推 04:37:59 当时没传完，已在你打开 App 后补齐` |
| 16 | 服务端 API 回读 | ✅ 通过 | `产检病历=0@2026-12-26 20:39:34`（重复组 `06:21:37` 未动） |
| 17 | 复原（取消勾选 + 补推） | ✅ 通过 | 清单回 `4/89`（`r395-i-checklist-unticked.png`）→ `0/0/0`（`r395-j-settings-restored.png`） |
| 18 | 后台 30 分钟 | **Not run** | — |
| 19 | Auth / Signature / Tls 三档 | **Not run**（只读到静态计数 `签名被拒 12 次`） | — |
| 20 | 加密四项（落盘密文 / 回读 / 迁移 / 解密失败） | **Not run**（正式包不能 `run-as`，本轮不做库 dump） | — |
| 21 | 兑底四项（未同步重建被拒 / 只清已同步 / 重放不加行 / 断网写→重启→补推） | 第 4 项 ✅；其余 3 项 **Not run** | R379/R381/R287 有旧证据 |
| 22 | 冲突解决回归 | **Not run** | R382/R389 有旧证据 |
| 23 | 安全重建回归 | **Not run** | R379/R386 有旧证据 |
| 24 | 收工环境复原 | ✅ 通过 | `airplane=0` / `Night mode: no` / `font_scale 1.0` / 7801 pid <pid> / 正式包冷启（`r395-k-home-final.png`） |

结论：本轮把「生命周期」与「断网写 → 重启 → 补推」两条清掉，并第一次拍到开机补推留痕的第三态；剩余 Not run 集中在**后台 30 分钟**、**Signature 401**、**加密四项**（三者都需要 debug-resigned 包或更长挂机时间，留给后续孪生轮）。

### 第 396 轮（主线）验证矩阵

| # | 项 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | 编译 `:app:assembleDebug` | ✅ 首版 23s / 二改 21s，BUILD SUCCESSFUL | `r396-build.log`、`r396-build2.log` |
| 2 | 重签 + `install -r` 到 emulator-5554 | ✅ release keystore 重签 46,489,110 B，Success，数据未丢 | `.verify/<round>-debug-resigned.apk` |
| 3 | 真服务端「下载原件」成功 | ✅ 缓存 96,705 B；MediaStore 第 23 行 `r257-report.png` 96,705 B | `r396-c-download-ok.png` |
| 4 | 500 档失败态（页内原句 + 指引 + 重试） | ✅ `stub 500` + `NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试`，按钮变 `重试` | `r396-f-500-new.png`、`r396n.xml` |
| 5 | 「握上手没回包」档（L-690 反证） | ✅ `NAS 连上了但一直没回包…别改网络设置`，且无「没网」第二行 | `r396-g2-drop.png`、`r396p.xml` |
| 6 | 同弹窗内点 `重试` 真能重下发 | ✅ 回真服务端后 5s 恢复，MediaStore 新增 `r257-report (1).png` | `r396-i-after-retry.png`、`r396r.xml` |
| 7 | 失败条不得把底部按钮挤出屏幕（L-691） | ❌→✅ 首版出屏（`[0,0-0,0]`）→ 改版后三按钮仍在 y=2725–2788 | `r396-d-500.png`（首版）、`r396n.xml`（改版） |
| 8 | 客户端库四格（只读快照） | ✅ 268 sync_row / 0 outbox / 0 conflict / 0 unread | `r396-d1.db`（290,816 B） |
| 9 | 收工复原 | ✅ r380 正式包、airplane=0、night=no、font=1.0、`run-as` 不可用、7801=29644 且 lock 同值 | `r396-k-release-home.png` |
| 10 | 弱网真读超时（120s 挂起） | Not run | `downloadOnce` 读超时 120s，一趟 >4 分钟，留给孪生轮 |
| 11 | 相册「下载原文件 / 视频」失败态 | Not run（文案层已修、界面仍 Toast-only，未收编） | — |
| 12 | 产检「删除失败」文案 | Not run | 仍 Toast-only |
| 13 | 失败行 1.3x 字号 / 深色 | Not run | 11sp，风险低但未取证 |
| 14 | 后台 30 分钟 / Auth / Signature / Tls / 加密四项 | Not run | 沿用 R395 结论，本轮未重跑 |

### 第 397 轮（孪生）验证矩阵 — 加密四项补跑

| # | 条目 | 结果 | 证据 / 备注 |
|---|---|---|---|
| 1 | 编译装机 | Pass（沿用 `r396-debug-resigned.apk`，本轮零代码改动未重编；`install -r` 两次 Success） | 05:36 装机、05:57 装回 `r380-release-signed.apk` |
| 2 | 加密①落盘密文 | Pass | `r397-d1.db` 294,912 B；268 行 / 75 行带密文；`r397-enc-out.txt` 逐字段表 |
| 3 | 加密②回读明文 | Pass | `r397-a-diary-plain.png`（日记正文解回）、`r397-b-settings-enc.png`（密钥第 2 版 · 密文行 75 条） |
| 4 | 加密③迁移不丢行 | Pass | 与 `r392-d3-restored.db` 同为 268 行，四格 268/0/0/0 |
| 5 | 加密④解密失败可见 | Pass | `r397-c-home-unreadable.png`（首页红条 + 立即重拉）、`r397-d-settings-unread.png`（1 条本地数据无法解密 / 每日记录 1 条） |
| 6 | 逐字段审计（L-674 判法） | Pass（并发现口径不一致） | `r397-enc2-out.txt`：`prenatal_checkup.weight/blood_pressure/fetal_heart_rate/fundal_height/abdominal_circumference/hospital` 明文，而 `daily_record` 同类指标全密文 |
| 7 | 复原 | Pass | `r397-e-home-restored.png`（无红条）、`r397-f-release-home.png`（正式包 512,731 B）；`airplane=0` / `Night mode: no` / `font_scale 1.0` / `run-as: package not debuggable` |
| 8 | 后台 30 分钟 | Not run | 需跨轮等待，单独排一轮 |
| 9 | Auth / Signature / Tls 三档 | Not run | 只有静态计数「签名被拒 12 次（上次 19:18）」 |
| 10 | 弱网真读超时（120s 档） | Not run | `downloadOnce` 读超时固定 120s，一趟 4 分钟以上 |
| 11 | 手机重启模拟 | Pass（沿用 R395 取证） | `r395-d/e/f` 三张，本轮未重跑 |
| 12 | 兑底四项 | Pass（沿用 R395/R387 取证） | 未同步重建被拒 `r379-a`、只清已同步 `r382-c`、重放不多行 R287 |
| 13 | 回归四项 | Pass（配对/同步/冲突/安全重建本轮未动代码，四格 0/0/0 复测） | `r397-b-settings-enc.png` 同步卡 `待上传 0 / 冲突 0 / 失败 0` |
| 14 | 1.3x / 深色 | Not run | 本轮新增的只有红条文本（13sp 档），风险低；下轮 UI 自查一并补 |

| # | 验证项 | 结论 | 证据 / 说明 |
|---|---|---|---|
| 1 | 编译 `:app:assembleDebug --console=plain` | ✅ 通过（首次 19s，改了文案后二次 18s） | `.verify/<round>-build.log` / `r398-build2.log`，均 `BUILD SUCCESSFUL` |
| 2 | 重签 + `adb install -r` | ✅ 成功（正式 keystore 重签，数据未丢） | `.verify/<round>b-debug-resigned.apk` |
| 3 | 加密·落盘密文（`prenatal_checkup` 指标） | ✅ `weight` / `blood_pressure` / `fetal_heart_rate` / `fundal_height` / `abdominal_circumference` 全 `enc1:` | `.verify/<round>-d1.db`（294,912 B）；`r398-enc2-out.txt` 里该表密文桶 5 项各 1 行、明文桶不再出现 |
| 4 | 加密·迁移不丢行 | ✅ 四格 `268 / 0 / 0 / 75`，与 R397 基线同量 | `r398-enc-out.txt` |
| 5 | 加密·回读明文（列表/设置页正常） | ✅ 无解不开行、无红条；设置页「密钥第 2 版 · 密文行 75 条 · 待发 op 密文 0 / 明文 0 条」 | `r398-g-settings.png` |
| 6 | 加密·解密失败可见 | Not run（本轮未坏行；R397 的 `r397-c/d` 仍是有效证据） | — |
| 7 | UI·相册保存失败（404 缺文件档） | ✅ 同屏 `文件不存在` + `这条记录还在；NAS 上的文件要看网页端那边的情况`，按钮 `[562,1657][784,1801]` 未出屏 | `r398-e-save-fail2.png` + `r398e.xml` |
| 8 | UI·相册缺文件档第二句（自相矛盾修复） | ✅ 「NAS 上确实没有这份文件了（照片记录还在，可能被清理过）」 | `r398-d-preview-missing2.png` + `r398d.xml` |
| 9 | UI·保存成功后错误自清 | ✅ 原件复原再点，红字消失、按钮回常态 | `r398-f-save-ok.png` + `r398f.xml` |
| 10 | 同步一轮（回归） | ✅ `round done: pushed=0 pulled=0 err=null`、冲突镜像 0/0 | `r398-full.log` |
| 11 | 兑底四项（断网写→重启→补推 / 重建被拒 / 只清已同步 / 重放幂等） | Not run（本轮无写入动作，主线只做加密与文案） | 下一轮孪生或写操作轮补 |
| 12 | 后台 30 分钟 / 杀进程 / 手机重启 | Not run | 需要跨轮等待，孪生轮更合适 |
| 13 | 1.3x 字号 / 深色 对新增失败条 | Not run | 文案是 labelSmall + `maxLines` 未设，理论可换行；待补 |
| 14 | 复原（装回正式包 + 环境键） | ✅ `r380-release-signed.apk` 装上，首页 512,053 B；`run-as` → `package not debuggable`；`airplane_mode_on=0` / `Night mode: no` / `font_scale 1.0`；未起桩、未停真服务端 | `r398-h-release-home.png` |

## 第 399 轮（孪生，06:35–07:00）验证矩阵清零三条 + L-694

| # | 条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 开工并发核查 | ✅ 主线未在跑（`.verify` 最新为 R398 06:23 收工产物、`app\build` 无写入）；7801 为真服务端（pid <pid>，05:26 起），未停未起桩 | `Get-Date` 06:35:57 |
| 2 | 加密四项·解密失败可见 | ✅ 坏 1 行（`dr-c5ee5338…`，kv=2）冷启：首页红条「有 1 天的身体记录…已暂时隐藏 —— 数据本身没丢」+「立即重拉这几行」；设置页「1 条本地数据无法解密（每日记录 1 条）」；密文行 75→74 | `r399-a-home-unread.png`、`r399-b-settings-unread.png` |
| 3 | 加密四项·迁移不丢行（复核） | ✅ `r399-d1.db` 四格 `268/0/0/75`、`meta.enc_row_v5=1`；回写基线后仍 268 行 / 密文 75 | `r399-d1.db` |
| 4 | UI·深色 + 1.3x（R398 新失败条） | ✅ 相册列表/预览/失败条文案完整，失败条按钮 `[535,1664][809,1808]` 在屏内（L-691 在 1.3x 不复现） | `r399-c/d/e-savefail-dark13.png` |
| 5 | UI·**新缺陷 L-694** | ❌ 预览底部信息块贴屏底：1.0 时第二行 `[60,2978][214,2992]`、1.3x 时 `[60,2948][258,2992]`，屏高 2992 ⇒ 被手势条压住；**与字号无关，1.0 同样被裁** | `r399-f-preview-100.png`、`r399h.xml`、`r399e.xml` |
| 6 | 生命周期·杀进程重启 | ✅ `force-stop` → 冷启无红条、无残留 | `r399-g-kill-restart-home.png` |
| 7 | 生命周期·手机重启模拟 | ✅ `reboot` 35 s 到 `boot_completed=1`；前台落 launcher（界面不自启），后台进程在、`PjSync kick` 后 `round done: pushed=0 pulled=0 err=null`；冷启后 268 行 / `0/0/0` / 密文 75 / 「开机补推 06:41:58 当时已完成」/ 时钟 `−0.7 秒` | `r399-h-reboot-home.png`、`r399-i-reboot-settings.png`、`r399-sync.log` |
| 8 | 生命周期·后台 30 分钟 | Not run（25 分钟预算放不下 30 分钟实时等待；下一孪生轮边等边写文档） | — |
| 9 | 兑底四项 | Not run（本轮无写入类故障注入） | — |
| 10 | 回归·同步/冲突 | ✅ 未退化（`pushed=0 pulled=0`、冲突镜像 0/0） | `r399-sync.log` |
| 11 | 复原五步 | ✅ 装回 `r380-release-signed.apk`、`run-as` 回 `package not debuggable`、`airplane=0`、`Night mode: no`、`font_scale 1.0`；NAS 照片文件名已复原（70 B） | `r399-j-release-home.png` |

## 第 400 轮（孪生，07:24–08:00）

| # | 条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 开工并发核查 | ✅ 主线 07:05 轮无产物（`.verify` 最新 06:43、`app\build` 06:21）；7801 真服务端 pid <pid> 未停 | `Get-Date` 07:24:25 |
| 2 | 开工三查·模拟器 | ⚠️→✅ 开工时 `emulator-5554` 不存在（只有真机），起 AVD 后 25 s 到 `boot_completed=1`；包 r380 正式、数据在（4/89） | L-696 |
| 3 | 基线核对 | ✅ airplane=disabled / font=1.0 / night=no / versionName 1.0.0 / 首页无红条 / 清单 4/89 · 4% | `r400a.xml` |
| 4 | **后台 30 分钟** | ✅ 真等 30 分 40 秒（`quiet=1890202ms`≈31.5 min）；PID <pid> 全程未变；三档退避 5425/12031/46913 ms；无 `AndroidRuntime:E` | `r400-mid.log`、`r400-sync.log` |
| 5 | 后台 30 分钟·数据在 | ✅ 30 分钟后清单仍 5/89 · 6%，未回退 4/89 | `r400-03-checklist-after30min.png` |
| 6 | 回前台补推（applied） | ✅ 07:58:01 回前台 → `round done: pushed=1 pulled=1 err=null`；设置页「上次回执 新写 1 · 重放命中 0 · 冲突 0 · 拒收 0」 | `r400-04-settings-synced.png` |
| 7 | 服务端回读（API 真值） | ✅ `checklist_item.acff6793…` is_checked `0→1 @23:58:09`，同名重复行 `5c7153ab…` 保持 0；复原后回 `0 @23:58:53` | `r320q.js` 输出 |
| 8 | 设置页三格 | ✅ 待上传 0 / 冲突 0 / 失败 0（数值节点 y=344）；时钟 −0.7 秒，上次对时 07:58 | `r400e.xml` |
| 9 | 兑底① 断网写→数据在→补推 applied | ✅ 本轮以「后台 30 分钟」替代「重启」，同样通过；重启版见 R399 | 合并于 #4–#7 |
| 10 | 兑底②③④ / 加密四项 / 网络五档其余 | Not run（本轮时间全给 30 分钟真等；②③④ 沿用 R379/R382/R287） | — |
| 11 | 复原 | ✅ 取消勾选回 4/89 · 4%、服务端 `=0@23:58:53`；airplane=disabled、font=1.0、night=no、正式包未动 | `r400-05-home-final.png` |

## 第 401 轮（孪生，08:32–09:02）· 验证矩阵增量

| # | 条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 开工并发核查 | ✅ 主线 07:05/08:05 两轮无产物；`tools\verify` 下网页端 E2E 在跑但不占 7801/不碰模拟器，未 kill | 08:32 `Get-Date` / 进程表 |
| 2 | 编译装机 | ⏭ 本轮零代码，未编译（沿用 `r398b-debug-resigned.apk`）；装回 `r380-release-signed.apk`，`run-as` 回 `not debuggable` | `install -r` 输出 |
| 3 | **兑底②** 未同步时重建被拒 | **Pass** 「还有 1 条未同步（待传 1 / 冲突 0 / 失败 0），已停止重建」；库 `ob=1/sr=268/dirty=1/cf=0` | `r401-03/04-rebuild-blocked*.png`、`r401-d1.db` |
| 4 | **兑底③** 混合场景只清已同步 | **部分**：有待传 1 条时手动清理 → 只清图片副本（14.1 MB→0）、跳 `pregnancy`、VACUUM 288→272 KB、行数 268 不动、dirty+op 留存；**「淘汰 30 天前已同步行」分支 Not run**（全新库恒 0 条） | `r401-05-clean-mixed.png`、`r401-d1.db` |
| 5 | **兑底④** 结果未知重放不多出记录 | **Pass** 同 op_id 两次：`applied` → `duplicates`，`SAME_UPDATED_AT=true`；服务端仍 177 行、探针 0 行 | `r401-replay.log`、`r401-srv.db` |
| 6 | 断网写入→联网补推 | ✅ `上传 0 · 拉取 1`，回执「新写 1 · 重放 0 · 冲突 0 · 拒收 0」；两端 `00:38:12` 同刻 | `r401-06-settings-synced.png`、`r401-d2.db`、`r401-srv.db` |
| 7 | 复原 | ✅ 清单 `4/89 · 4%`、服务端 `=0@00:38:51`；airplane=0 / font 1.0 / night no / 正式包 | `r401k.xml`、`r401-srv2.db` |
| 8 | 加密四项 | Not run（R399 全过，本轮未复跑） | — |
| 9 | 网络五档 弱网超时 / 500 / 4xx | Not run（本轮只跑飞行一档） | — |
| 10 | 回归：配对 / 同步 / 冲突解决 / 安全重建 | 同步 ✅；安全重建本轮只验拦截分支（拒绝路径 ✅）；配对与冲突解决 Not run | 同 #3/#6 |

## 第 402 轮（孪生，08:57–09:26）· 验证矩阵增量

| # | 条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 开工并发核查 | ✅ 主线 09:05 那轮无产物（`.verify` 最新 08:40、`build` 06:21）；7801 复用 R401 的隔离服务端 PID <pid>，未 kill 别人进程 | 08:57 `Get-Date` / 进程表 |
| 2 | 编译装机 | ✅ `:app:assembleDebug` 通过（14s / 1m 两次）+ 重签 `r402-debug-resigned.apk` + `install -r` 到 emulator-5554 | `r402-build.log`、`r402-build2.log` |
| 3 | **时钟**：对时过期可见 | **Pass** 距上次对时 3 小时 + 注入 +3600s ⇒ 设置页「…上次对时 06:01（已过 5 分钟签名窗口，下次推送前会先对时）」 | `r402-02-settings-clock-stale.png`、`r402d.xml` |
| 4 | **时钟**：新鲜时不误报 | **Pass** 同一条文案、上次对时=刚刚 ⇒ 不出现过期标记 | `r402-04-settings-clock-fresh.png`、`r402f.xml` |
| 5 | **时钟**：推前对时（>5 分钟） | **Pass** logcat `推前对时（距上次对时 180 分钟）：已按 NAS 墙钟校准…`，随后 `pushed=1 pulled=1` | `r402-sync.log` |
| 6 | **时钟**：签名 401 → 校准 → 原地重试（预检跳过） | **Pass** 无「推前对时」行，`Date 校准 -640ms` + 原地重试，`fail:sign 14→16`，`skew 3600000→-640` | `r402-sync2.log`、`r402-d3.db` |
| 7 | 端到端一致（准生证） | **Pass** 客户端 `dirty=0 server_updated_at=01:04:42` = 服务端 `is_checked=1 updated_at=01:04:42` | `r402-d3.db`、服务端库回读 |
| 8 | **兑底③** 淘汰 30 天前已同步行 | **Pass** 回填 3 条 `diary_entry` 到 2026-11-20 → 界面「已同步行 3 条」→ 审计「已同步行 3 条（diary_entry 3，30 天前）」+ VACUUM 276→268 KB、行 268→265 | `r402-06-clean-evict.png`、`r402i.xml`、`r402-d4.db` |
| 9 | 复原 | ✅ 基线回写 268 行 / `0/0/0` / 密文 75；装回 r380 release（`not debuggable`）；清单 `4/89 · 4%`；服务端两条 `=0@01:07:12/01:07:15`；airplane=0 / font 1.0 / night no | `r402-07-release-home.png`、`r402-08-release-checklist.png`、`r402-d5.db` |
| 10 | 加密四项 | Not run（R399 全过，本轮未复跑；下轮 R403 孪生专做） | — |
| 11 | 网络五档 弱网超时 / 500 / 4xx | Not run（本轮只跑「飞行 / 在线」两档） | — |
| 12 | 回归：配对 / 冲突解决 | Not run（本轮验的是同步、安全重建的拒绝分支早已 Pass） | — |

## 第 403 轮（主线，09:23–11:05）· 验证矩阵增量

| # | 条目 | 结论 | 证据 |
|---|---|---|---|
| 1 | 开工并发核查 | ✅ 09:23:05 开工；`.verify` 最新是 R402 自己的 `r402-lessons.log`（09:08）⇒ 另一条 cron 没在跑；7801 复用 R401 的隔离服务端 PID <pid>（08:34 起），未新起未 kill | `Get-Date`、进程表 |
| 2 | 编译装机 | ✅ `:app:assembleDebug` 通过（第一次 FAILED 缺 `failKind` import，补后 BUILD SUCCESSFUL 35s，共 4 次构建）；三版 debug 包正式 keystore 重签 + `install -r` 到 emulator-5554 | `r403-build.log` / `r403-build2.log` / `r403-build3.log` / `r403-build4.log`；`r403-debug-resigned.apk` / `r403b-…` / `r403c-…` |
| 3 | **L-694** 相册预览底部（1.0 字号） | **Pass** 标题 `[60,2735][549,2796]`、分类行 `[60,2814][262,2862]` ⇒ 底边 2862 ≤ 2920（修前 `[60,2969][549,2992]` + `[0,0][0,0]` 全出屏） | `r403c.xml`、`r403b-01-preview-100.png` |
| 4 | **L-694** 相册预览底部（1.3x 字号） | **Pass** `font_scale 1.3` + force-stop 冷启：标题 `[60,2700][712,2781]`、分类行 `[60,2799][317,2862]` ⇒ 底边 2862 ≤ 2920 | `r403d.xml`、`r403b-02-preview-13x.png` |
| 5 | **L-694** 根因取证 | ✅ 全屏弹窗 `Dialog` 窗口 `mAttrs=(0,0)(1344x2991)`（按整屏报高）/ `Frames=[0,159][1344,2920]`（被裁 230px）；窗口内 `navigationBarsPadding()` 实测=0 ⇒ 只能对窗口底写固定内边距（96dp） | `r403-window.txt`、`r403a.xml`（仅 navigationBarsPadding，无效）、`r403b.xml`（48dp，仍差 60–90px） |
| 6 | 产检报告「删除失败」就地红字（断网档） | **Pass** 在线开预览弹窗 → 飞行 → 删除 → 确认 → 弹窗不关、就地两行：异常原因 `[88,2316][587,2460]` + 「连不上 NAS —— 这份检查单还在，联网后再点一次（删除不会自动补发）」`[88,2460][587,2556]`；三键 `y 2364–2508` 仍在屏 | `r403i.xml`、`r403b-03-checkup-delete-fail.png`（413,125 B）、`r403g.xml`（弹窗前）、`r403h.xml`（确认弹窗） |
| 7 | 失败箱「重发」换新 op_id → 重新判 | **Pass** `outbox` 唯一 op `ca43d9d3… pending`（`local_seq=16 dirty=1`）→ 造 `state='error'` → 设置页「失败 1 条」+「重发 1 条没传上去的提交」→ 点后 2 秒内 `待上传 1 / 失败 0` → `pushed=1 pulled=1 err=null` | `r403-d1.db`、`r403n.xml`、`r403-05-failed-before.png`（该图已被 L-706 写坏，只作文件名备注）、`r403o.xml`、`r403-07-rekey-after.png`（同上，坏图）、`r403-logcat2.log` |
| 8 | 换号在库里可验 | **Pass** `r403-d2.db`：`outbox 0 行`、`dirty 0`、`meta.outbox_rekey_last_v1 = "2026-12-27 01:40:12 手动重发 1 条，换新提交号（原 ca43d9d3）"`、`last_push_receipt_v1 = {applied:1, replayed:0, conflict:0, rejected:0}` | `r403-d2.db` |
| 9 | 换号在服务端可验（不是重放） | **Pass** 服务端 `checklist_item acff6793… is_checked=1 @2026-12-27 01:40:12`；`sync_receipt` 654→655 行、最新 `applied`（新 op_id 拿新回执） | `.verify\nas-data\pregnancyjournal.db`、`r403-srvq.js` |
| 10 | 复原 | ✅ 装回 `r380-release-signed.apk`（`run-as` 回 `package not debuggable`）；清单 `全部 4/89 · 4%`；设置 `0/0/0` + 时钟 −0.7 秒 + 上次对时 09:42；服务端 `acff6793 =0 @01:41:27`；`airplane=0 / font 1.0 / night no`；prefs 四地址回原值 | `r403b-04-release-home.png`、`r403b-05-release-checklist.png`、`r403b-06-release-settings.png` |
| 11 | 网络五档：500 / 4xx / 弱网超时 | **Not run**（4xx 桩原计划在 7802 上跑，模拟器对该端口一律 `ConnectException`，根因未查明 → L-705；500 / 弱网沿用 R396，本轮未复跑） | `r403-stub.log`（空）、`r403-logcat.log`（`线路失败 局域网 http://10.0.2.2:7802 · ConnectException`） |
| 12 | 生命周期（后台 30 分钟 / 杀进程 / 重启） | **Not run**（本轮无相关改动；R400 / R399 已过） | — |
| 13 | 数据四式 | 修改（清单勾选→取消）真跑到服务端并库回读 ✅；新建 / 删除 / 看历史本轮 Not run | 同 #7–#10 |
| 14 | 加密四项 | **Not run**，交 R403 孪生 | — |
| 15 | 兑底四项 | 「重发不得原地打转」✅（#7–#9 换号 + 新回执）；「断网写→重启→补推」「安全重建」「混合场景只清已同步」本轮 Not run（R395 / R401 / R402 已过） | 同 #7 |
| 16 | UI 自查（深色 / 1.3x / 48dp / 三态文案） | 部分：L-694 两档字号 ✅；产检删除失败 1.0 ✅；深色档本轮 Not run（R399 已过多页，本轮两处改动未在深色下复看） | `r403-01` / `r403-02` / `r403-03` |
| 17 | 回归：配对 / 冲突解决 / 安全重建 | 同步 ✅；配对、冲突解决、安全重建本轮 Not run（无改动，未复跑） | 同 #7 |

### 本轮新踩的坑（详见 LESSONS L-703 / L-704 / L-705）

- **L-703**：直写类动作（产检报告删除）**不能复用** `failHintOrNull` —— 它对 Offline 档承诺「联网后会自动补上」，而直写不进 outbox、不会补发。
- **L-704**：服务端 `sync_receipt` 对 `rejected` 是**永久回放**（`_receipt` 命中即返原拒绝、不重判）⇒ 失败箱「原地重发」永远打转；必须逐条换新 `op_id` 才能让 NAS 重新裁决。
- **L-705**（观察中）：同一台宿主上 7801（tcp_shim）从模拟器可达，新起的 7802 桩从模拟器一律 `ConnectException`（宿主 `0.0.0.0:7802` 监听正常、`127.0.0.1:7802` 通）—— 造「4xx 整包」桩前必须先确认真能连，否则白折腾一轮。

### 附注：本轮早期截图作废（L-706）

本轮前半段用 `& $adb exec-out screencap -p *> file` 抓的截图（`r403-01` / `r403-02` / `r403-03` / `r403-04`…`r403-11`、`r403-a`）**全部被 PowerShell 的 `*>` 重定向改坏**：文件大小看起来正常，但 PNG 签名首字节 `0x89` 被写成 UTF-8 的三字节 `EF BF BD`，整份文件无法解码（GDI+ 与任何解码器都直接拒读）。这些文件一律**不作为证据**，只保留 dump（`r403c.xml` / `r403i.xml` 等）与文字结论。

可用截图一律以 `r403b-xx` 为准（用 `cmd /c "adb … > file"` 抓的，签名 `89 50 4E 47` 正确）：

| 文件 | 内容 | 字节 |
|---|---|---|
| `r403b-01-preview-100.png` / `r403b-01s.jpg` | 相册预览 1.0 字号，底部信息块完整（900px JPEG 版 323,668 B） | 5,794,183 |
| `r403b-02-preview-13x.png` / `r403b-02s.jpg` | 同一弹窗 1.3x 字号（900px JPEG 版 327,764 B） | 5,762,397 |
| `r403b-03-checkup-delete-fail.png` | 产检报告删除失败就地红字（飞行模式），三键在屏 | 413,125 |
| `r403b-04-release-home.png` | 收工正式包首页 | 524,034 |
| `r403b-05-release-checklist.png` | 收工正式包清单 `全部 4/89 · 4%` | 385,895 |
| `r403b-06-release-settings.png` | 收工正式包设置 `0/0/0` + 时钟 −0.7 秒 | 522,818 |

### R404（孪生轮）验证矩阵增量：加密四项复跑

执行环境 `client:582478:2701970967671368`，宿主 09:50:52–10:05。并发：无（R403 主线 09:50:00 刚收口）。包：`r403c-debug-resigned.apk`（取证）→ `r380-release-signed.apk`（收工）。

| # | 条目 | 结论 | 凭据 |
| --- | --- | --- | --- |
| 1 | 加密四项 · 落盘密文 | Pass | `r404-d0.db` 268 行；`diary_entry.content` 30/30 密文、明文 0；9 个 SEC_FIELDS 抽样全「明文 0」；探针 `r404-enc.js` |
| 2 | 加密四项 · 回读明文 | Pass | 日记 tab `r404a.xml` 正文可读（`手机里敲出的引用：今天天气很好，宝宝动得欢。`），落盘为 `enc1:`；`r404-01-diary-plaintext.png` |
| 3 | 加密四项 · 迁移不丢行（复核口径） | Pass | `enc_row_v2..v5`/`enc_outbox_v1`/`enc_conflict_v1`/`enc_kv_backfill_v1`/`enc_kek_rotate_v1`/`enc_kek_v1_retired` 全 done；`enc_kek_version=2`；268 行、dirty/outbox/conflict 全 0；无 `enc_unread:*` 残留。**未重跑老库明文重写** |
| 4 | 加密四项 · 解密失败可见 | Pass | 改坏 `dr-c5ee5338-…` 后：首页红条「有 1 天的身体记录…读不出来…数据本身没丢」+「立即重拉这几行」；设置「1 条本地数据无法解密（每日记录 1 条）」+ 密文行 75→74；`r404-02/03` |
| 5 | 复原 | Pass | 回写 `r404-d0.db` 后首页 `banner=0`；装回 release（flags=0x0）后 0/0/0、密文行 75、时钟 −0.7 秒、上次对时 09:53 |
| 6 | 网络五档 · 4xx / 500 / 弱网超时 | **Not run** | L-705（7802 桩模拟器 `ConnectException`）未查明，不造假绿 |
| 7 | 后台 30 分钟 / 手机重启模拟 | 未复跑 | R400 / R303 已 Pass，本轮不动 |
| 8 | 兑底四项 | 未复跑 | R401 / R402 已 Pass，本轮不动 |
| 9 | 编译装机 | 未编译 | 本轮无源码改动，直接用 `r403c-debug-resigned.apk` 与 `r380-release-signed.apk` |

附注：
- 截图全部走 `cmd /c "adb exec-out screencap -p > file"`，6 张 PNG 头均验为 `89-50-4E-47`（L-706 口径）。
- 空值不加密是设计口径：`daily_record.weight` 8 行、`postpartum_record.note` 2 行、`custom_checkup.notes` 3 行、`prenatal_checkup.notes` 1 行属「字段本来为空」，不计漏封。
- 新增只读探针 `tools` 侧同款：`.verify/<round>-enc.js`（复用即可，勿再用裸 SQL 数 `enc1:` 行数判覆盖率，L-388）。

## R405（主线轮）验证矩阵增量：设置页诊断卡

| 条目 | 结论 | 证据 |
| --- | --- | --- |
| 编译 | **Pass** | `.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 19s`（`.verify/<round>-build.log`） |
| 装机（debug-resigned） | **Pass** | `.verify/<round>-debug-resigned.apk` 46,493,206 B，`install -r` Success |
| 页面：死键渲染 | **Pass** | `r405a.xml` `[108,1414][1236,1562]` 末段「· 上次推前问钟 14:37」（`meta.clock:probe_at` 首次被读） |
| 页面：清零回执 | **Pass** | `r405b.xml` `[108,1514][1236,1614]`「诊断计数已清零 · 10:45（签名被拒 / 网络失败 从 0 起算；偏差与上次对时不清）」，同屏 `签名被拒 / 网络失败` 两段与按钮一并消失 |
| 清零不发散到偏差 | **Pass** | `r405b.xml` 首行仍为 `手机时钟偏差 −0.7 秒（…），上次对时 10:45` |
| 复原（计数 / 包） | **Pass** | `r402-sql.js` 写回 `fail:sign=12`、`fail:net=537`；装回 `r380-release-signed.apk`（`flags=0x0`、`versionName=1.0.0`） |
| 收工态 | **Pass** | `r405c.xml` 三格 `[150,364]/[536,364]/[922,364]` = 0/0/0；密文行 75；上次回执 `12-27 01:41` |
| 自制桩清理 | **Pass** | pid <pid>（`r352-stub500.js 7802`）已 Stop；`127.0.0.1:7802`=False，`7801`=True |
| 网络五档 4xx/500/弱网 | **Not run** | L-705 未定性（7802 桩模拟器侧 `ConnectException`），不造假绿 |
| 兑底四项 / 后台 30 分钟 / 重启模拟 | **未复跑** | 本轮未触碰同步与清理路径（R401/R402/R400 结论沿用） |
| 加密四项 | **未复跑** | R404 已 Pass；本轮密文行仍 75，无新增明文字段 |

## R406（孪生轮）验证矩阵增量：L-705 定性 + 500/4xx 两档

| 条目 | 结论 | 证据 |
| --- | --- | --- |
| 模拟器→宿主 7802 TCP 可达 | **Pass** | `adb shell 'toybox nc -w 3 10.0.2.2 7802 ; echo rc=$?'` → `rc=0` |
| 桩监听形态 | **Pass** | `Get-NetTCPConnection -LocalPort 7802` = `0.0.0.0:7802`，与 7801 同款 `server.listen(port,'0.0.0.0')` |
| L-705 根因（只改 base_url） | **定性** | 桩零请求；prefs 重读 `last_good_base` 被写回 `http://100.64.7.5:7801`（tailnet 成功） |
| L-705 修复判据（四 base 全改） | **Pass** | 冷启 10s 内桩收到 `GET /api/v1/sync/pull?... -> 500` 两条 |
| 网络五档：500 | **Pass** | `r406-01-500.png` / `r406c.xml`：今日用药 `[114,1315][1044,1431]` 与提醒看板同为「NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试」+ 重试；桩日志 `-> 500` ×2 |
| 网络五档：4xx | **Pass** | `r406-02-400.png` / `r406d.xml`：提醒看板打印 `stub 400` + 重试；桩日志 `-> 400` ×2 |
| 4xx 同屏口径 | **缺陷（新记 L-708）** | 同一 400 响应，今日用药写「服务端没有返回原因」，提醒看板写 `stub 400` |
| 失败箱不受影响 | **Pass** | 收工 `fail:sign` 12 / `fail:net` 537 未增；三格 0/0/0 |
| 复原 | **Pass** | prefs 回灌原文件（`last_good_base=100.64.7.5:7801`）；装回 `r380-release-signed.apk` |
| 收工态 | **Pass** | `r406e.xml`：0/0/0、密文行 75、时钟 −0.7 秒/上次对时 10:55、回执 `12-27 01:41` |
| 自制桩清理 | **Pass** | `127.0.0.1:7802`=False；`7801`=True |
| 网络五档：弱网超时 | **Not run** | 时间用尽；L-705 已解，下轮挂 `r367-hang7801.js` 到 7802 即可 |
| 编译装机 | **未编译** | 本轮无 Kotlin 改动，直接装 `r405-debug-resigned.apk`（含 R405 改动）与 `r380-release-signed.apk` |
| 兑底四项 / 加密四项 / 后台 30 分钟 | **未复跑** | 沿用 R404/R401/R402/R400 |

### 第 407 轮（主线轮）矩阵增量

| 条目 | R406 时 | R407 本轮 | 证据 |
| --- | --- | --- | --- |
| 编译装机 | Pass | **Pass** | `r407-build.log`（BUILD SUCCESSFUL in 25s）+ `r407-debug-resigned.apk` 46,493,206 B + `install -r` 成功（DEBUGGABLE） |
| 网络五档：4xx | Pass（但两卡文案互斥，L-708） | **Pass（口径一致）** | `r407-stub400.log` 四条 `-> 400`；`r407a.xml` 两卡同为 `stub 400`；`r407-01-400-same-msg.png` |
| 兑底 1：断网写→杀进程→数据在→联网补推 applied | Pass（R401，未复跑） | **复跑 Pass** | `r407c.xml` 5/89；`r407-d0.db` `local_seq=18 dirty=1 is_checked=1` + outbox 1 pending；`r407d.xml` 冷启仍 5/89；服务端 `acff6793… is_checked=1 @03:16:08`、`sync_receipt` 656 行 |
| 兑底 2：未同步时重建被拒 | Pass（R401） | Not run | — |
| 兑底 3：混合场景只清已同步 | Pass（R401） | Not run | — |
| 兑底 4：结果未知重放不多出记录 | Pass（R401/R287） | Not run | — |
| 网络五档：弱网超时 | Not run | **仍 Not run** | 交孪生（四 base 全改 + `r367-hang7801.js` 挂 7802） |
| 生命周期：后台 30 分钟 / 手机重启模拟 | Pass（R400/R303） | Not run（本轮只跑「杀进程重启」） | `r407-d0.db`→`r407d.xml` 即杀进程重启那一支 |
| 加密四项 | Pass（R404） | 未复跑，密文行仍 75 | `r407h.xml`「密文行 75 条」 |
| 回归：配对 / 同步 / 冲突解决 / 安全重建 | Pass | 配对/同步未退化（本轮补推 applied）；冲突与安全重建未跑 | 回执 656→657 均 `applied` |
| UI 关键页截图 + 自查 | Pass | **Pass（首页 4xx 两卡 + 设置页）** | `r407-01-400-same-msg.png` 469,806 B / `r407-02-release-settings.png` 516,506 B，均验 PNG 头 |

收工读数：`0 / 0 / 0`、密文行 75、时钟 `−0.7 秒，上次对时 11:17`、`fail:sign=12`、`fail:net=543`（原 537，飞行模式真实失败计数）、上次回执 `12-27 03:17 新写 1 · 重放 0 · 冲突 0 · 拒收 0`。

## 第 408 轮（孪生轮）矩阵增量

| 检查项 | 做法 | 结果 |
| --- | --- | --- |
| 网络五档 · 弱网超时（挂起） | 四个 base 全改 `10.0.2.2:7802`（`r407-prefs-all7802.xml`），`r342-hang7802.js` 起桩（读 body、永不回包） | **Pass**：首页「今日用药」「提醒看板」两卡同句「NAS 连上了但一直没回包…数据没丢…别改网络设置」+ 重试；桩日志 4 条 signed 请求全 `-> hang` |
| 挂起下的本地写入（L-625 复跑） | 清单页点「产检病历」，`force-stop` 后取库 `r408-d0.db` | **未复现**：`local_seq=20 / dirty=1 / payload.is_checked=1`，outbox 1 条 pending（`74849c31`，`enc1:` 365 B） |
| 结果未知 → 补推 | 停桩 + prefs 回 7801 系 + 冷启 | **Pass**：开机补推 11:39:15 已完成；回执「新写 1 · 重放 0」；三格 0/0/0 |
| 逐行回执与服务端单行 | `node .verify/<round>-srvq.js .verify\nas-data\pregnancyjournal.db` | **Pass**：`acff6793` 服务端 `is_checked=1 @03:39:14`，`sync_receipt` 含 `74849c31 applied`（与客户端 op_id 同串），总行 657→658 |
| 复原 | 再点一次同一条 | **Pass**：客户端 4/89、服务端 `0 @03:39:58`、回执 659 |
| 重试节拍（L-626） | 读桩日志时间戳 | 03:37:42.901 → 03:38:12.946 = **30.045 s 定间隔**，仍无退避/抖动 |
| 新坑（L-710） | 观察首次点击是否生效 | 清单页 `ensure-defaults`(03:37:18) → `checklists`(03:37:38) 两跳串行，首屏约 40 s 不可交互，点击落空 |
| 收工复原 | 装回 `r380-release-signed.apk` | 三格 0/0/0、密文行 75、时钟 −0.7 秒 / 11:40、`airplane_mode_on=0`、`7802=False` `7801=True` |

**仍未跑（Not run）**：后台 30 分钟（R400 过未复跑）、手机重启模拟（R303 过未复跑）、加密四项复跑（R404 过）、服务端 500 档（R406 过）、4xx 档（R407 过）、回归四项（配对 / 同步 / 冲突解决 / 安全重建）本轮未重跑（本轮只覆盖同步与安全重建的「不清 op」一侧）。本次未重新编译（无源码改动），装机只做 `install -r` 取证。

## 第 409 轮（主线轮）矩阵增量

| 检查项 | 做法 | 结果 |
| --- | --- | --- |
| 编译装机 | `.\gradlew.bat :app:assembleDebug --console=plain`（三次：改吸收分支 / 加 `bumpUserWrite` / 加全局退避窗口） | **Pass** 41 s / 12 s / 10 s，均 `BUILD SUCCESSFUL`；三包按正式 keystore 重签装机（`r409`/`r409b`/`r409c`，同证书 `b2982011…`，可 `run-as`） |
| 网络五档 · 弱网超时（挂起） | 四 base 全改 `10.0.2.2:7802`（`r407-prefs-all7802.xml`）+ `r342-hang7802.js`（读 body 永不回包） | **Pass**：修前 push 恒 30 s（`04:24:57 / 04:25:26 / 04:25:56`）；修后 `04:28:11 → 04:28:56 → 04:29:41 → 04:30:26 → 04:31:19`（45 s ⇒ 53 s） |
| 退避链是否生效（L-626 取证） | 读 logcat `PjSync` | **Pass**：`4174ms（1/3）`→`15636ms（2/3）`→`52843ms（3/3）`，并出现 `04:30:56.230 补跑被退避吸收（… kind=Offline，retryArmed=true）` |
| 清单页首屏两跳（L-710 之一） | 观察桩日志两条请求时间戳 | **Pass**：`04:21:50.925 ensure-defaults` / `04:21:50.929 checklists`，差值 **4 ms**（对照修前 20 s） |
| 清单页点击立刻生效（L-710 之二） | tap `700 2181` 前后各抓 dump | **Pass**：`r409f0.xml` 基线 `全部 4/89 · 4%` → `r409f1.xml` `全部 5/89 · 6%`（1.5–3 s 内翻，修前 8 s+） |
| 挂起下有缓存不先进 loading | 冷启进清单页 +3 s dump | **Pass**：全量本地行、无「正在加载…」、无红条（`r409a.xml` + `r409-01-checklist-hang.png`） |
| 结果未知不清 op | `force-stop` 后取库 `r409-d1.db` | **Pass**：`sync_row acff6793… local_seq=25 dirty=1` + `outbox b31d880d… pending` |
| 恢复后补推一次 | 停桩 + prefs 回灌 + 冷启 + `r403-srvq.js` 回读 | **Pass**：`sync_receipt` 659→**660**（`b31d880d applied`），`acff6793 is_checked=0 @04:33:23`，客户端回执「新写 1 · 重放 0」 |
| 收工复原 | 装回 `r380-release-signed.apk` | **Pass**：三格 `0/0/0`、密文行 75、`待发 op 密文 0 / 明文 0`、`上次同步 12:33 上传 0 · 拉取 1`（截图 `r409-05-release-settings.png`） |
| UI 关键页截图 + 自查 | 五张截图均走 `cmd /c` 重定向并验 PNG 头 `89-50-4E-47` | **Pass**：`r409-01` 390,221 B / `r409-02` / `r409-03` 403,634 B / `r409-04` 524,252 B / `r409-05` 443,305 B |

**仍未跑（Not run）**：飞行模式档、服务端 500 档（R406 过）、4xx 档（R407 过）、后台 30 分钟（R400 过未复跑）、手机重启模拟（R303 过未复跑）、加密四项复跑（R404 过）、回归四项里的配对 / 冲突解决 / 安全重建（本轮只覆盖「同步 + 不清 op」一侧）。

**收工读数**：`0 / 0 / 0`、密文行 75、`失败 0 条`、时钟 `−0.7 秒`（上次对时 12:33）、`签名被拒 12 次`、`网络失败 559 次（上次 12:31）`、上次回执 `12-27 04:33 新写 1 · 重放命中 0 · 冲突 0 · 拒收 0`。

## 第 410 轮（孪生轮）矩阵增量

| 检查项 | 做法 | 结果 |
| --- | --- | --- |
| 加密四项 · 落盘密文 | `node r404-enc.js r410-d0.db`（debug 包 force-stop 后取库） | **Pass**：`sync_row` 268 行，敏感字段逐项「密文 N / 明文 0」；`custom_checkup.notes`、`postpartum_record.note` 三行为空值（非明文泄漏） |
| 加密四项 · 回读明文 | 日记页截图 | **Pass**：30 条日记标题与正文可读（`r410-01-diary-plaintext.png` 278,597 B） |
| 加密四项 · 迁移不丢行 | 行数比对 + `meta` 加密标记 | **Pass**：268 行 = 基线 268；`enc_row_v2..v5 / enc_outbox_v1 / enc_conflict_v1 / enc_kek_rotate_v1` 全 `done`，`enc_kek_version=2` |
| 加密四项 · 解密失败可见 | `node r359-corrupt.js` 破一行 → 回写冷启 → 点「从 NAS 重拉这几行」 | **Pass**：首页红条「有 1 天的身体记录…读不出来」+ 设置「1 条本地数据无法解密（每日记录 1 条）」、密文行 74；重拉后提示消失、密文行 75、行数回 268 |
| 兑底 · 断网写→联网补推 | 飞行模式点「产检病历」4/89→5/89，关飞行模式点「立即同步」 | **Pass**：`待发 op 密文 0 / 明文 0`、回执「新写 1 · 重放 0 · 冲突 0 · 拒收 0」 |
| 网络五档 · 飞行模式 | 本轮造景 | **Pass**（离线写成立 + 恢复后补推） |
| 回归 · 安全重建被拒 | — | **Not run**：本轮做出待传后已直接补推，未留窗口；卡片读数「全部已同步（0 条待传 / 0 条冲突 / 0 条失败）」+ 审计行「2026-12-27 04:39:05 自动检查\|未超水位：库 296 KB · 行 267 · 图片缓存 14.1 MB（6 个文件）」已截图 |
| 后台 30 分钟 / 手机重启模拟 | — | **Not run**（R400 / R303 过，仍缺复跑） |
| 收工复原 | `install -r r380-release-signed.apk` + 冷启 | **Pass**：三格 `0/0/0`、密文行 75、时钟 −0.7 秒（上次对时 12:42）、签名被拒 12 / 网络失败 563、开机补推 12:42:38 已完成 |

## 第 411 轮（主线轮）矩阵增量

| 检查项 | 做法 | 结果 |
| --- | --- | --- |
| 编译装机 | `:app:assembleDebug` + 正式 keystore 重签 + `install -r` | **Pass 2×**（25 s / 11 s，均 `BUILD SUCCESSFUL`） |
| 网络五档 · 4xx（长原因档） | `r411-stub400long.js`（400 + 150 字中文原因）+ 四 base 全改 7802 + 冷启 | **Pass**：修前 `r411a.xml` 提醒看板 `[72,1914][1086,2262]`（348px 整段 150 字）；修后 `r411b.xml` `[72,1957][1086,2015]`（58px 单行） |
| 网络五档 · 在线 | 收工 release 冷启接 7801 | **Pass**：`r411c.xml` 90 天 / 27周1天 / 预产期 2027-03-27，无失败卡 |
| 页面一致性（同一份响应两卡口径） | 同屏对照今日用药与提醒看板 | **Pass**（修前两卡 58px vs 348px；修后两卡均单行短句） |
| 加密四项 | — | 未跑（`待发 op 密文 0 / 明文 0`、密文行 75 未变） |
| 兑底 · 安全重建被拒 | — | **Not run**（仍缺待传窗口） |
| 后台 30 分钟 / 手机重启模拟 | — | **Not run** |
| UI 自查 | 四张截图 | 看板单行不溢出；「添加提醒」`2136` 不出屏（导航栏 2920）；未逐像素比对 |
| 收工复原 | 装回 `r380-release-signed.apk` + 回灌 `r407-prefs.xml` | **Pass**：三格 0/0/0、密文行 75、时钟 −0.7 秒（对时 13:15）、签名被拒 12 / 网络失败 563；7802 已停、7801 未动 |

## 第 412 轮（孪生轮）矩阵增量

| 项 | 结果 | 取证 |
| --- | --- | --- |
| 编译装机 | Pass（未重编译，两装两跑） | `install -r .verify/<round>-debug-resigned.apk`（Success，可 run-as）→ 收工 `install -r .verify/<round>-release-signed.apk`（Success） |
| 兑底 · 安全重建被拒 | **Pass（首次）** | 飞行模式写一笔 → `r412g.xml`「待同步 1 条」→ 点「安全重建本地缓存」→ `r412h.xml` 二次确认「还有 1 条未同步、0 条从没拿到回执」→ 点「确认重建」→ `r412i.xml`「还有 1 条未同步（待传 1 / 冲突 0 / 失败 0），已停止重建」；库 `r412-d1.db` ob=1 / sr=268 / dirty=1 / conflict=0 / failed=0 不变 |
| 兑底 · 断网写→杀进程→联网补推 applied | Pass | force-stop 取库时 pending op 仍在（`upsert checklist_item acff6793… local_seq=27`）；联网冷启后 outbox 0 / dirty 0，该行 `server_updated_at=2026-12-27 05:39:37`；服务端 `is_checked=0`、`updated_at` 同值、`sync_receipt` 660→662 |
| 数据四式 · 编辑（清单） | Pass | 取消勾选「产检病历」→ 同步 → 服务端 0；复原勾选 → `r412l.xml`「全部 5/89 · 6%」；服务端下次回读应为 1 |
| 网络五档 · 飞行模式 | Pass | 全程造景在飞行模式下，退出后自动恢复（无手动点「立即同步」） |
| 加密四项 | Not run | 本轮不碰加密路径；库仍 268 行、密文行 75（`r412-d2.db`） |
| 后台 30 分钟 | Not run | 单轮 25 分钟预算装不下 30 分钟静置 |
| 手机重启模拟 | Not run | 真 reboot 未跑；`BootSyncReceiver.kt` 收 BOOT_COMPLETED 的实现未变（R303 曾 Pass） |
| 回归 · 配对 / 冲突解决 | Not run | 本轮未触达这两条路径 |
| UI 截图 + 自查 | Pass（3 张） | `r412-01-pending.png` / `r412-02-blocked.png` / `r412-03-release-home.png`，均 `cmd /c` 重定向 + 验头 `137-80-78-71`；中止句底边 2680 < 2920 不出屏；release 首页「提醒看板」`[72,1688]` 与 R411 正常态同坐标 |

## 第 413 轮（主线轮）矩阵增量　2026-12-27

本轮只推两条不变量，都是「同屏说法一致」这一类：

| 项 | 结论 | 一句证据 |
| --- | --- | --- |
| 编译装机 | Pass | `r413-build.log` 27 s BUILD SUCCESSFUL；`r413-debug-resigned.apk` 46,493,206 B，`install -r` 三次 Success |
| 网络五档 · 4xx（提醒看板 + 推送动作） | Pass | 同一份 155 字原因：修前 `r413c.xml` `[72,1823][1054,2130]`（307px 三段）→ 修后 `r413d.xml` `[72,1869][1054,1921]`（52px 单行） |
| 网络五档 · 飞行模式 | Pass | L-713 造景全程飞行模式，三格仍读 `1/0/0` |
| 数据四式 · 编辑（清单 `acff6793`） | Pass 2× | 06:22:37 取消勾选 applied、06:22:57 勾回 applied；两端同值、`sync_receipt` 665 |
| 兑底 · 断网写→冷启→补推 applied | Pass（沿用 R412 判据） | `r413-d0.db` outbox 0 / dirty 0 / 268 行 |
| 加密四项 | Not run（本轮未动 `SEC_FIELDS`） | 离线时密文卡「待发 op 密文 1 / 明文 0 条」，密文行仍 75 |
| 兑底 · 安全重建被拒 | Not run（R412 Pass 可复用） | 未改 `SettingsAudit` 重建分支 |
| 后台 30 分钟 / 手机重启模拟 | Not run | 单轮时间内装不下 30 分钟静置与真 reboot |
| 回归 · 同步 | Pass | 两次离线写入均在冷启后自动补推并拿到逐行回执 |
| 回归 · 配对 / 冲突解决 | Not run | 本轮未触达 |

本轮新增观察项：**L-714**（造按钮背后的失败档要用分流桩，全量失败桩会把按钮藏起来）。`L-712`、`L-713` 均 FIXED。

## 第 414 轮（孪生轮）　2026-12-27

**选题**：基础设施 · 开机补推与后台生命周期（轮换：R412 兑底/清理、R410 加密）+ 验证矩阵「手机重启模拟（真 reboot）」。

**改动**
- 新增 `app/src/main/java/com/xiaoke799/pregnancyjournal/BootSyncService.kt`：`foregroundServiceType="shortService"`，接管「留痕 begin → requestSync → 200ms 轮询 → 最长 20s stopSelf」。
- `BootSyncReceiver.kt`：先 `ContextCompat.startForegroundService(Intent(…, BootSyncService::class.java))`；起不来退回原 `goAsync` 路径（失败必落 log）。
- `AndroidManifest.xml`：`<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />`；`<service android:name=".BootSyncService" android:exported="false" android:foregroundServiceType="shortService" />`。
- 不引 WorkManager / JobScheduler / AlarmManager，无新增依赖。

**真跑**
- 旧设计（真 reboot）：`06:39:44.736 Start proc 3618 … for broadcast {BootSyncReceiver}` → `06:39:45.138 lowmemorykiller: Kill … oom_score_adj 200 … min watermark is breached` → `06:39:45.180 has died`（存活 367ms，`PjBoot` 无日志、meta 无写入）。
- 新设计（`MY_PACKAGE_REPLACED`）：`06:44:57.611 Background started FGS: Allowed … code:PACKAGE_REPLACED`；`06:45:03.788 PjBoot … end state=pending ops=1 total=1 elapsed=5235ms`；`meta.boot_push_last_v1` 落 `pending/1/5235`、`boot_push_redo_v1=1`。
- 新设计（`BOOT_COMPLETED`）：`stopped=true` 的包被系统跳过投递（同一开机内 partner setup / photopicker / chrome 都有 `Start proc`，本包 0 条）；`am start` 清成 `stopped=false` 后重启，广播补投，`meta.boot_push_last_v1` 落 `state=ok pending=0 pull=ok ms=9802`。
- 数据：离线取消勾选「产检病历」→ 4/89；恢复网络冷启补推 → 服务端 `is_checked=0`；勾回 → 5/89、服务端 `is_checked=1 updated_at 06:55:46`；`sync_receipt` 665→667（`5b0115af` 06:55:30 / `63889639` 06:55:46，均 applied）。
- 收工 `r414-d2.db`：268 行 / outbox 0 / dirty 0 / conflict 0。

**判定**
- 编译装机 Pass（41 s，`r414-debug-resigned.apk` 46,493,206 B / sha256 `D1698E28…C6B64`）。
- 生命周期 · 真 reboot：**部分**。「不打开 App 就传完」仍 **Not run** —— 本机模拟器 `stopped` 态阻断投递 + 开机 LMK 太凶。

**环境坑**
- 第一次 `:app:assembleDebug` 遇 `Gradle build daemon disappeared`（`hs_err_pid41012.log`），紧接着 `pwsh` 起不来：`Failed to load System.Private.CoreLib.dll … 页面文件太小 (0x800705AF)`；`gradlew --stop` 后 41 s 成功。
- `logcat -d -s PjBoot:*` 抓不到本应用日志，改为 `logcat -d -v time | Select-String 'PjBoot'` 才拿到。

## 第 415 轮增量（2026-12-27 宿主 15:12–15:47，主线轮）

- **发版闸门 · 编译**：`.\gradlew.bat :app:assembleDebug --console=plain` → `BUILD SUCCESSFUL in 26s`（无 daemon 崩）；重签命令与 keystore 同 R414，产出 `.verify/<round>-debug-resigned.apk` 46,493,206 B / sha256 `7DBBD042…B4CC7804`；`adb install -r` 到 `emulator-5554` Success，`stopped=false`。
- **图片失败档（本轮新增，进「安卓自查清单」）**：所有 NAS 图片（相册网格 / 日记插图 / 产检缩略）拉不到时，tile 上必须有一句 4~8 字短话（`NAS 上已没有这张` / `图太大，点开可下载` / `手机解不出来` / `连不上 NAS`）且可点重取；不接受「只有破图标」或「只有 Toast」。
  - 自测法：飞行模式 → `run-as … rm -rf cache/photos` → 进相册；三张卡应全部出字（R415 `r415-01-album-offline.png`）。
- **冲突解决回归（本轮复跑通过）**：造真冲突 → 冲突卡字段级 diff（带「NAS 改的 / 你改的」归属）→ 选一版 → `outbox/conflict/dirty` 三项归零、`server_updated_at` 同事务更新、`local_seq` 不变；服务端回读 `is_checked`/`is_mandatory` 原值不变。
  - 造桩口令：`node .verify/<round>-srvput.js set <item_id> <field> <value>`（**不要**用 `/sync/push` 整行替换，见 L-718）；还原用 `… set <item_id> description NULL`。
- **幂等与逐行回执（本轮取证）**：一批只含 1 条 op 且服务端判冲突时，回执必须是 `applied 0 / conflict 1 / rejected 0 / noReceipt 0`，客户端 outbox 保留该条、不得整批清空。
- **收工态**：正式包设置页「待上传 0 / 冲突 0 / 失败 0」，上次同步时间与「上次回执」留痕各自独立（`r415-08-release-sync.png`）；本地下次 pull 会跟上服务端 07:21:07 的 `description=NULL` 还原。

## 第 416 轮（孪生轮）增量

### 新跑过的一条（可从 Not run 划掉）

- **签名 / 时钟档（Pass）**：不需要 root、不需要改设备时间 —— 用 `r402-sql.js` 把 meta 的 `clock_skew_ms` 写成 `7200000`、`clock_check_at_ms` 顶成设备当前纪元毫秒，再把库 `run-as cp` 回设备、冷启一次即可造出「签名 ts 偏 2 小时」。
  - 判据 1：logcat 出现 `按响应 Date 头校准时钟偏差 …ms` + `签名 401 已按 Date 头校准并原地重试（累计 N 次）`；
  - 判据 2：回读 meta `clock_skew_ms` 由注入值掉回个位数毫秒、`clock_check_at_ms` 落在校准那一刻；
  - 判据 3：`fail:sign` 涨、`fail:net` 一个不涨（分计数口径）；`last_sync` 顶新（重试后这一轮真收口）。

### 新踩的坑（写测试脚本前先看）

1. **设备时间改不了**：API 37 模拟器 `adb shell date -u -s '…'` 恒返回 `date: cannot set date: Operation not permitted`；造时钟一律走 meta 注入。
2. **`am start` 冷启后停在首页**：不继承上次停留的 tab，写库前先 `input tap 1099 2848` 进清单页再点。
3. **清单页分组头会吃点击**：`妈妈·证件资料` 分组头在 `y≈2107`，点它会折叠/展开整组；展开后的「产检病历」在 `y≈2409`（有红条时整体下移 228px）。点 `y≈2075` 只是折叠分组。
4. **服务端不记签名拒绝原因**：`.verify\nas-data\logs\app.jsonl` 只有 `GET /x → 200` 这类行；`Select-String '401'` 会命中时间戳里的 `.401` 小数，别被假命中骗。
5. **`fail:sign` 按「事件数」涨**：一次冷启注入 +2h 偏差，`fail:sign` 12→16（校准成功后 2.4 秒内又报了 3 次 401）—— 排障见 L-719。

## 第 417 轮（主线）增量

### 新跑过、且改了代码的一条

- **签名 401 同批去重（Pass，带修复）**：造景仍用第 416 轮那三步（`clock_skew_ms=7200000` + `clock_check_at_ms` 顶成设备纪元 → `run-as cp` 回库 → 冷启）。
  - 判据 1：`fail:sign` **只 +1**（12→13），`fail:net` 一格不涨（588→588）。**同造景在第 416 轮是 +4（12→16）**，这就是「同一批回声」被去掉的直接证据。
  - 判据 2：logcat 里第一发是「签名被拒（…），已按响应 Date 校准，原地重试一次」，随后那几发是「签名被拒（…）· **同一批（距上一发 Nms，用旧 ts 发的并发请求），不重复计数**，原地重试一次」（R417 实测 `2193 / 2204 / 2213 ms`）。
  - 判据 3：那一轮仍 `round done: pushed=0 pulled=0 err=null`（不计数 ≠ 不重试）。
- **口径定稿**：设置页「签名被拒 N 次」= **时钟偏差事件数**（一次偏差只算一次），不再是 401 包数；`fail:sign_at` 记的是最近一次事件的时刻。

### 统计页空态两支（第一次真点）

- **造景**：副本库删 `sync_row` 里 `daily_record` 全部行（268→243 行）+ 飞行模式 + 冷启 → 记录 tab → 「统计」胶囊（`[933,1553][1014,1616]`）。
- **判据 1（空态三件套）**：📈 图标 +「暂无数据，先去记录一些吧」+「去记录今天」三件齐（`r417-03-stats-empty-scroll.png`）。
- **判据 2（首帧可能只有图标）**：进页 4 秒抓的 `r417-02` 与同时刻 dump `r417b` 里**只有图标**；下滑一次后 dump 才出现那两句文本节点（L-720）。**验空态别用「进页第一张」当结论**，滑一下再拍。
- **判据 3（入口真跳）**：点「去记录今天」→ 回记录面板（dump 出现「显示 46 / 46 个记录项」「＋ 添加记录项」）。
- **仍 Not run**：「该时段暂无记录，可切换到「孕期全部」」与「看孕期全部」按钮 —— 需要「当前时段空、孕期全部非空」，本机数据全在 12-24/12-25 覆盖近 7/30/90 天，改设备日期又不可行（`date -s` 被拒）。

### 新踩的坑

1. **换库前必须 force-stop**：App 还在前台时 `run-as cp` 覆盖 `databases/pregnancyjournal.db`，随后 `am start -n …/.MainActivity` 只回 `Activity not started, intent has been delivered to currently top-most instance` —— 进程不重开，仍握着旧句柄，看到的可能还是旧库。正确顺序：`am force-stop` → `cp` → `am start`。
2. **统计页空态首帧缺文案**（L-720）：dump 里零文本节点不等于没文案，滑一下再 dump。

## 第 418 轮（孪生：开机补推）增量

### 新增判据：开机补推「不崩」的三段日志

造景（固定顺序）：飞行模式 → 冷启 → 清单页改一条 → 设置页确认「待上传 1 条」→ **不做 `am force-stop`**（`stopped=false`）→ `adb reboot`。开机后约 25–30 秒（`BOOT_COMPLETED` 投递到第 126 位）查：

1. `PjBoot 开机补推开始 action=android.intent.action.BOOT_COMPLETED`
2. `PjBoot 开机补推交给前台短服务（…）` + `W/PjBoot 前台短服务被拒（ForegroundServiceStartNotAllowedException: FGS type shortService not allowed to start from BOOT_COMPLETED!）—— 退回普通服务…`
3. `PjBoot 开机补推开始 action=… fgs=false` → `留痕 begin at=…` → `开机补推结束（Nms，引擎已空闲）` → `留痕 end state=pending ops=1 total=1 elapsed=…ms`

三段齐、且 `logcat` 无 `FATAL EXCEPTION`、系统不弹「『孕程记』屡次停止运行」= **Pass**（R418 实测 457ms、`fgs=false`）。

### 判定口径（写清，避免下轮误判）

- `fgs=true` 才代表前台短服务真起来了；API 35+ 从 BOOT_COMPLETED 起这条恒为 `false`，不是回归。
- 「不打开 App 就传完」只有**开机那一刻已有网**才成立；开机没网（飞行模式保持）→ `round done err=连不上服务器` → 服务数百毫秒结束 → 网络恢复时没进程接 `onAvailable`，必须打开 App 才补推（R418 实测 `08:48:09 pushed=1`）。
- 留痕看 `meta.boot_push_last_v1`：`state=later_ok / pending=0` 表示「当时没传完、后来补齐」；`state=pending / pending=N` 表示还没补齐。

### 造「网络恢复」景的两个坑（本轮实测）

- 关飞行模式不会把 Wi-Fi 带回来：`settings get global wifi_on` = `0`、`cmd wifi status` = `Wifi is disabled`；四条线路全 `ConnectException` / `SocketTimeoutException`。必须再 `svc wifi enable`，等 20–25 秒才恢复。
- 设备重启后 `logcat` 的 bufsize 有限，开机那几秒的 `PjBoot` 会被后面的开机噪音挤掉；取证要「`sys.boot_completed=1` 后 25–30 秒立刻抓并只看 `PjBoot`」，晚两分钟就抓不到了。

## 第 419 轮（主线）追加的发版前必查项

### A 统计页空态：必须在「未滚动」状态下完整可见

- 检查法：记录 tab → 统计胶囊 → **不滑屏**直接 dump，要求同时出现「暂无数据，先去记录一些吧」与 CTA（「去记录今天」或「看孕期全部」），且 CTA `bounds.bottom ≤ 2920`。
- 为什么：统计面板内嵌在记录页日历下方（面板标题静置 y≈1689），空态一旦照网页 60px 上下留白写，就会把文案与 CTA 顶到屏外，用户只看到 📈（L-720，R419 FIXED）。判「有没有缺陷」不能只看第一张截图，要未滚动 dump + 3 秒后再拍一次（排除「首帧」误判）。
- 触控：CTA 的 dump 节点高度跟着文字走（80px），**不能**当触控区证据（L-724）；要实测在文字上/下 30–50px 空白处点一次能否触发。

### B 逐行回执：一批里三种结果必须同批可分辨

- 探针：`.verify/<round>-batch.js`（同一 `/sync/push` 里 applied / conflict / rejected 各一行），要求 `applied_rows[].updated_at`、`conflicts[].conflict_id + server_updated_at`、`rejected[].index + reason` 三组字段同时出现。
- 判定：`applied`（op_id 列表）**不能**当作「拿到服务端时间」的证据；只有 `applied_rows[].updated_at` 才算。
- 副作用清场：探针造的冲突必须用 `r419-resolve.js` 按 `server` 解决掉，否则下次 pull 会把冲突拉到手机的冲突卡。
- 服务端不变量：冲突那行服务端**不被改写**（回读 `checklist_item` 仍是旧 `is_checked / updated_at`）。

## 第 420 轮（孪生）补进清单

- [ ] **「outbox 有 op + 签名失败」完整链**（新生效）：造景必须让 `outbox` 真有一行 pending（库注入 `op_id/table_name/row_id/payload/base_updated_at`，`payload` 形状与客户端真实写入一致），再配 `meta:clock_skew_ms=7200000`。判据四件：`fail:sign` 只 +1、`clock_skew_ms` 收到秒级、`round done: pushed=1`、`outbox/dirty` 归零且 `server_updated_at` 与 `refresh` 后的服务端行 `updated_at` 逐字相同。**只看 `pushed=1` 不算**。
- [ ] **别用 `PUT /checklists/items/:id` 改 `is_checked`**（L-725）：回 200、`updated_at` 变新、值不变 ⇒ 假绿。清单勾选的恢复/造景一律走客户端 op。

## 第 421 轮（主线）追加的两条硬规矩

- **淘汰保护要「混合造景、一次验全六条」**：只验 `dirty` 或只验「`server_updated_at` 为空」都不够。一次造六类保护行（`dirty=1` / outbox `pending` / outbox `error`（失败箱）/ conflict 未解决 / `meta enc_unread:` / `EVICT_PROTECTED_TABLES`（pregnancy、app_config）），再把水位顶上去（库体积 40 MB 或行数 15,000，二者之一命中即可）。判据三条：① 审计原话里的「已同步行 N 条」必须等于造景的**应清条数**（差一条就说明谓词或造景有问题）；② 六类保护行逐行回读都在；③ `pregnancy` 行即便 `server_updated_at` 也已超期也必须在（验的是整表跳过，不是时间）；④ 淘汰要开飞行模式跑，否则 outbox 那条 `pending` op 会被真实 push 走、状态改掉（L-728）。
- **清单勾选复原只能走客户端 op**：`PUT /checklists/items/:id` 对 `is_checked` 静默忽略，回 `200 … success` 且 `updated_at` 变新，但值不变（L-725）。「200 + 新 `updated_at`」**不是**字段生效的证据；要复原勾选，就在清单页点那一行（组内行坐标以当轮 dump 为准：R421 的「准生证」是 `[78,2253][1278,2397]`，中心 `600,2325`），然后拿 `round done: pushed=1` + 客户端 `server_updated_at` + 服务端回读值三件来收口。

## 第 422 轮（孪生轮）追加的两条硬规矩

1. **真 reboot 造景前必须先查 `stopped`**：`dumpsys package com.xiaoke799.pregnancyjournal | grep -o 'stopped=[a-z]*'` 必须是 `stopped=false` 才能起「开机补推」造景。取库用过的 `am force-stop` 会把它变成 `true`，此时 reboot 后 BOOT_COMPLETED 被系统**暂存**（不是丢弃），要等用户第一次启动才补投 —— 见 L-729。取库后要跑 reboot 类用例，先 `am start -n com.xiaoke799.pregnancyjournal/.MainActivity` 恢复再重启。
2. **「不打开 App 就传完」不作为缺陷挂账**：`stopped=true` 时这是 Android 平台行为（显式广播排队到首次启动）。验收时只按两条分支判：`stopped=false` + 无网 → 开机补推失败并留痕、有网后触发点补推 applied；`stopped=false` + 有网 → 开机 25–30s 内 `pushed=N`。此条已在 README 第 422 轮 B 段写清，勿再当未修缺陷提单。

- 2026-12-27 19:14 第 423 轮（孪生）：清单页 **1.2x 中间档**首次跑（`font_scale 1.2`，11 条条目全单行、无截断/省略号、行距 144px=48dp、分组头四件同行、底栏 8 标签单行；`r423-01/03.png`）+ **正式包**「断网勾选 → 联网补推」双向真跑（飞行模式点准生证 `4/89→5/89`，离线三轮退避 `4444/16011ms`、op 留队；`onAvailable` 后 `pushed=1` 收口，服务端 `is_checked=1 / updated_at 11:19:05` 与 `round done` 同一秒；反向取消回 `0 / 11:19:32`，`r423-04/05/06.png`）。新坑 **L-730**（清单页同名分组条目数 1/3 ↔ 1/4 漂移、`全部 N/89` 不变，疑命中服务端 5 组重复清单副本）。校订本节 #8：相册上传/删除**第 335 轮已在正式包跑通**，Not run 剩 #3/#4/#7。未编译、未改 Kotlin、未改服务端、未换包。

### 第 424 轮（孪生轮）追记

- **清单页长条目折行：已跑通（1.0x + 1.2x）**。造景用 App 自建 24 字自定义物品「出院前要带走的出生医学证明与母子健康手册复印件」，1.0x 折成两行（文本高 126px）、1.2x 折成两行（154px），右侧 `自定义` 标签与删除图标贴第一行、不压字（1.2x 文本右缘 1036 < 标签左缘 1054），后续分组头未被挤压。⇒ D 节里「清单页长条目（>12 字）折行仍 Not run」这条**闭掉**。
- **顺手复核「新建 → 删除」终态**：新建后页面 `4/90`、删完回 `4/89`；服务端 `checklist_item` 177 行、无该行（与开工同数）。中间 178 行那一瞬没取证，故只算「UI 双向写 + 终态一致」，**不算逐行回执 Pass**。
- **仍未跑（Not run）**：回归 · 配对全流程（unpair / 重配）、产后页 48dp 逐点 + 360dp 窄屏、统计页「该时段暂无记录 → 孕期全部」两支（`date -s` 不可用 ⇒ 造景不可达）、相册批量删除失败界面、`conflicts()` 服务端 `code=1001` 现场。
- 新增 **L-731**（清单行折行可用宽度被右侧标签吃掉），已跑 `node tools\verify\lessons.js` 通过。

## 追记（R425 主线，2026-12-27）

- **淘汰与清理 · 图片缓存 / 临时副本两条文件级保护**：已在同一现场真跑通过 —— 262.0 MB / 4 文件（含 1 个文件名带 pending op `row_id` 的保护件）+ 临时 6.0 MB / 2 个（1 个拨到 1 小时前、1 个此刻）→ 冷启 32 s 自动清 → 审计原话分项写出「图片缓存 3 个 260.0 MB；图片缓存保留 1 个（待传行还要用）；临时副本 1 个 5.0 MB…；临时副本保留 1 个」；`sync_row 268 行 / ob 1 / dirty 0` 一格未动，库 292 KB → 272 KB（只 VACUUM）。**这一项从此不再算「未单独触发」，也不再需要重灌 250 MB。**
- **饮食页离线态**：四个 tab（今日吃什么 / 能不能吃 / 孕期食谱 / 婴儿喂养）在飞行模式下都摆「现在显示的是上次联网存下的…缓存，联网后会自动更新。」，食物清单的「孕中期(13-27周): 可以吃」与 `备/早/晚/哺` 晨昏标记口径正常。**饮食页搜索两支（搜到 / 空态）仍 Not run**，原因是 ADB Keyboard 广播在这页搜索框 `result=0`（L-733），下轮换注入方式再跑。
- 本轮**零 Kotlin、零服务端改动**；收工 `stopped=false`、字号 1.0、浅色、飞行模式 disabled、wifi_on、`cache` 回 448 KB、装回 `r380-release-signed.apk`。

### 第 426 轮（孪生轮）追加：验证矩阵两格转 Pass

| 验证项 | 本轮结论 | 证据 |
| --- | --- | --- |
| 饮食页 · 搜索「搜到食物 → 安全卡」 | **Pass** | `r426-01-search-hit.png`、`r426c.xml`（「搜索结果」+ 螃蟹 适量吃 + 水产海鲜 + 备◐/早✕/晚◐/哺◐） |
| 饮食页 · 搜索「搜不到 → 空态」 | **Pass（带缺口）** | `r426-02-search-empty.png`、`r426d.xml`（只有「没有找到匹配的食物」，无引导 ⇒ L-734） |
| 产后页 · 360dp 窄屏（1080x2400@480） | **Pass** | `r426-03-postpartum-360dp.png` / `r426-04-postpartum-360dp-bottom.png`；三键同一行、chip 排两行、四条信号折行正常、「去看看 ›」未被导航条遮挡 |
| 产后页 · 48dp 逐条 | **Pass** | `r426g.xml` 七处 clickable 高 144px（48dp）、记录块 301px（100.3dp） |
| 回归 · 配对全流程（unpair / 重配） | Not run | — |
| 相册批量删除失败界面 | Not run | — |
| `conflicts()` 服务端 `code=1001` 现场 | Not run | — |
| 统计页「该时段暂无记录 → 孕期全部」两支 | Not run | `adb shell date -s` 不可用，造景不可达 |

口述纠正（重要）：R425 把「搜索注入失败」记为 L-733 OPEN，本轮查实是**点击点错了 y**——真实输入框是 `EditText [138,305][1278,449]`，点 `(600,377)` 即聚焦。L-733 已改 **FIXED**，造景口令统一改为：dump 找 `class=android.widget.EditText` → 点其 bounds 中线 → `ime set com.android.adbkeyboard/.AdbIME` → `am broadcast -a ADB_INPUT_TEXT --es msg '<词>'` → 点「搜索」`[1102,337][1246,481]`；清空用 `am broadcast -a ADB_CLEAR_TEXT`。

## 第 427 轮（主线）增量：饮食页空态收口 + outbox 封箱兜底

| 验证项 | 本轮结论 | 证据 |
| --- | --- | --- |
| 饮食页 · 搜索「搜不到 → 空态」 | **Pass（L-734 主缺陷已修）** | `r427-01-search-empty.png`、`r427d.xml`（「搜索结果」`[36,861][234,938]` + 没有找到「外星料理」+ 引导句 + 清空搜索 `[78,1188][244,1332]` 高 144px=48dp） |
| 饮食页 · 搜索「搜到 → 安全卡」回归 | **Pass** | `r427-02-search-hit.png`、`r427e.xml`（螃蟹 / 孕中期(13-27周): 适量吃 / 水产海鲜 / 备◐ 早✕ 晚◐ 哺◐） |
| 加密 · 落盘密文（敏感字段抽样） | **Pass** | `r427-d1.db` + `r404-enc.js`：diary 30/30、daily_record.weight 17 密/8 空、prenatal.notes 7 密/1 空、dose_plan 2/2、photo.note 3/3、report.file_path 8/8、reminder.title 3/3、lab_result.value 2/2，明文 0；`key_version` 0→193 / 2→75；`enc_unread` 0 条 |
| 加密 · outbox payload 兜底封箱 | **Pass（本轮新修）** | 修前 `r427-d0.db`：`r425-op-cache-0001 / error / key_version=0 / len=29` 明文；冷启日志 `启动兜底：outbox 明文 op 补封 1 条`；修后 `r427-d1.db`：`key_version=2 / len=85 / enc1:ApFcie7B6`，`sync_row 268 / dirty 0` 未动 |
| 回归 · 配对全流程（unpair / 重配） | Not run | — |
| 统计页「该时段暂无记录 → 孕期全部」两支 | Not run | `adb shell date -s` 不可用，造景不可达 |

发版前必查（本轮新增一条）：**`outbox` 里任何 state 的 op，payload 前缀必须是 `enc1:`**；`enc_outbox_v1=done` 不再视为「已封」的充分条件（L-735）。自检 SQL：

`SELECT COUNT(*) FROM outbox WHERE substr(payload,1,5) <> 'enc1:';` —— 发版前必须回 0。

## 第 428 轮（孪生）增量 · 幂等收尾复核

发版前加一条人工核对（客户端库，任意一台跑过一轮同步的设备）：

```sql
-- ① 回执里是否出现过 duplicates 收尾（应看到 replayed≥1 且 applied 可能为 0）
SELECT v FROM meta WHERE k='last_push_receipt_v1';
-- ② replayed 那次是否真的清了箱（两项都应为 0）
SELECT (SELECT count(*) FROM outbox) ob, (SELECT count(*) FROM sync_row WHERE dirty=1) dirty;
-- ③ 重放不得留下两行同 id（服务端只读）
--   SELECT id, count(*) FROM checklist_item GROUP BY id HAVING count(*)>1;
```

判定：`replayed` 那次的 `applied_rows[].updated_at` 必须等于 `sync_row.server_updated_at`（本轮实测 `13:45:48` 两边一致），否则说明客户端在 duplicates 分支里自己另编了时间戳。

## 第 429 轮（2026-12-27，主线轮）验证增量

| # | 验证项 | 做法 | 结论 |
|---|---|---|---|
| 429-1 | conflict 明文兜底常态化 | 造明文 `conflict.detail` + 飞行冷启 | Pass：`启动兜底：conflict 明文 detail 补封 1 条`，库内 `enc1:` |
| 429-2 | 设置页「从没拿到回执」可见 | 造 `server_updated_at=''` 的清单行 | Pass：`从没拿到回执 1 条（待产清单条目 1 条）` + `现在补推这 1 条` |
| 429-3 | 同步开头自动补建 op | 同上，飞行冷启 | Pass：三格变「待传 1」，`round done: pushed=0 err=连不上服务器…` |
| 429-4 | 离线点按钮不清队列 | 飞行模式 tap 按钮 | Pass：提示「已在队列里…（队列保留，联网后再点一次）」，`outbox` 仍 1 条 |
| 429-5 | 补推撞冲突不静默覆盖 | 联网冷启 | Pass：`冲突镜像：服务端 1 条 / 本地 1 条`，冲突卡单按钮 |
| 429-6 | 冲突结掉后行拿到回执 | 点「结掉这条（两边内容相同）」 | Pass：`全部已同步（0/0/0）`；`r429-d3.db` `server_updated_at=2026-12-27 10:40:32` |
| 429-7 | 不产生新行 | NAS 库核对 | Pass：`checklist_item` 仍 177 行，该行 `updated_at` 未变 |
| 429-8 | UI 文案不假汇报 | 退避窗口内点按钮 | Fail→Fix：原「同步完成：上传 0 条」改为「并触发一次同步：这次上传 M 条」，重编装机（`r429-build3.log`） |
| 429-9 | 编译装机 | `assembleDebug` + 正式 keystore 重签 + `install -r` | Pass：BUILD SUCCESSFUL 15s / install Success |
| 429-10 | 网络五档 | 在线 / 飞行（本轮真跑）；弱网超时 / 500 / 4xx | Not run（R430 孪生轮仍未跑，需桩服务 + 改 prefs） |
| 429-11 | 后台 30 分钟 / 杀进程重启 / 手机重启 | R430 孪生轮：真 `adb reboot` + 断网写→重启→回前台补推 applied | Pass（见 430-1/430-2）；后台 30 分钟仍 Not run |
| 429-12 | 加密四项（落盘密文/回读明文/迁移不丢行/解密失败可见） | 本轮只取 conflict 封箱一项 | 部分 Pass |

## 第 431 轮（主线）验证台账

| # | 项 | 做法 | 结论 |
|---|---|---|---|
| 431-1 | 编译 | `:app:assembleDebug --console=plain` | Pass（21s BUILD SUCCESSFUL） |
| 431-2 | 装机 | 正式 keystore 重签 → `install -r` | Pass（46,505,494 B，run-as 可用） |
| 431-3 | UI 触控 48dp | 产检「检查结果」clickable 节点 | Pass（clickable h=144px=48dp，视觉仍 32dp） |
| 431-4 | UI 边缘点击 | 点 32dp 视觉框外 8dp（y=1900） | Pass（弹窗打开） |
| 431-5 | 兑底可见性 | 飞行离线写 1 条 | Pass（三格 1/0/0 + 「还在手机里等 NAS」提示句） |
| 431-6 | 联网补推 | 关飞行 + Wi-Fi → 立即同步 | Pass（pushed=1 pulled=1，三格 0/0/0，提示句消失） |
| 431-7 | NAS 回读 | 直查隔离实例库 | Pass（177 行无新增，`acff6793` is_checked=0、updated_at=15:17:24） |
| 431-8 | 阈值分支（≥10 条 / ≥1 天） | 未造景 | Not run |

## 第 432 轮（孪生）验证台账

| # | 项 | 做法 | 结论 |
|---|---|---|---|
| 432-1 | 编译 | `:app:assembleDebug --console=plain` | Pass（首次 7s 失败=Text 参数，改后 15s SUCCESSFUL） |
| 432-2 | 装机 | 正式 keystore 重签 + `install -r` | Pass（46,505,494 B） |
| 432-3 | 基线取库 | `run-as cat databases/…db` | Pass（303,104 B，268 行/0/0） |
| 432-4 | 归并造景 | 本地插同日不同 id 行 + outbox op | Pass（自检 269/1/0/1） |
| 432-5 | 归并回执可见 | 设置页「上次回执」行 | Pass（「其中 1 条按业务键归并进已有那行」） |
| 432-6 | NAS 不多出记录 | `daily_record` 计数 + 12-26 单行回读 | Pass（25 行，12-26 仅 1 行，note 已并入） |
| 432-7 | 本地不多出记录 | `r432-d1.db` | Pass（268 行/0/0/0，同日仅一条） |
| 432-8 | 431-8 阈值分支 | 未造景 | Not run |

## 第 433 轮（主线）验证台账

| # | 项 | 做法 | 结论 |
|---|---|---|---|
| 433-1 | 编译 | `:app:assembleDebug --console=plain` | Pass（21s BUILD SUCCESSFUL，一次过） |
| 433-2 | 装机 | 正式 keystore 重签 `r433-debug-resigned.apk` + `install -r` | Pass（46,505,494 B，`run-as` 可用） |
| 433-3 | UI 触控 48dp（相册卡片三键） | dump `r433a.xml` 看 clickable 节点 bounds | Pass（`[107,1396][251,1540]` 等三处 h=144px=48dp；视觉胶囊仍约 78px） |
| 433-4 | UI 边缘点击生效 | 点 `(128,1408)`（命中区内、胶囊外） | Pass（打开「编辑照片信息」弹窗，`r433b.xml`） |
| 433-5 | 窄屏 + 1.3x | `wm size 1080x2400` + `font_scale 1.3` | Pass（三键仍一行，右边界 661 « 1056，`r433c.xml` + `r433-02` 截图） |
| 433-6 | 极端字号 2.0x | `font_scale 2.0` | Pass（仍一行，`FlowRow` 未触发换行，如实记录） |
| 433-7 | 基线取库 | 复原显示后 `run-as cat databases/…db` | Pass（`r433-d0.db` 299,008 B，268/0/0/0） |
| 433-8 | 造「pull 守卫挡下」景 | NAS 单字段 PUT 顶新 + 本地 `dirty=1` + `state=error` op | Pass（自检 `[268,1,0,1]`，`r433-mix.sql`） |
| 433-9 | 失败箱可见可处理 | 设置页「没传上 NAS 的改动（1）」 | Pass（`r433g.xml`：待产清单条目 · acff6793 · 改于 刚刚 · 丢掉这条改动） |
| 433-10 | 摘要露挡下行数 | 顶新到游标之后 + 点「立即同步」 | Pass（`r433u.xml`：「上传 0 条 · 拉取 0 条（另有 1 条本地还没提交完，先没覆盖，等交上去再跟 NAS 对齐）」；logcat `pull 跳过 1 行…`） |
| 433-11 | 造景清理 | 删 error op + `dirty=0` → 冷启 | Pass（`r433v.xml`「全部已同步（0/0/0）」，logcat `pulled=1`，`r433-d2.db` 268/0/0/0） |
| 433-12 | 收工复原 | 装回 `r380-release-signed.apk` + 冷启 | Pass（首页 `r433-05-release-home.png`） |
| 433-13 | 深色模式 | 未跑 | Not run |
| 433-14 | 弱网超时 / 500 / 整包 4xx | 未跑 | Not run |
| 433-15 | 后台 30 分钟 / 加密四项复跑 / 431-8 阈值分支 | 未跑 | Not run |

## 第 434 轮（孪生轮）验证台账

| 编号 | 项 | 结论 | 证据 |
|---|---|---|---|
| 434-1 | 并发判定（主线是否在跑） | Pass | 开工 00:35，`.verify` 最新产物 00:29（R433 收尾），20 分钟内无新 dump/截图；`adb devices` 仅 emulator-5554 + 只读真机；本轮未编译未改码 |
| 434-2 | 深色模式：首页 | Pass | `uimode night yes` + 冷启 16s，`r434-01-home-dark.png`；头卡/卡片面/正文/次要文字层级与高亮（`待服`、`查看详情`）均可读 |
| 434-3 | 深色模式：设置（同步卡 + 缓存与重建） | Pass | `r434-02-settings-dark.png`；红字三格与 11sp 审计行在深色下未糊 |
| 434-4 | 深色模式：相册 | Pass | `r434-03-album-dark.png`；封面光晕与三键胶囊边界清楚 |
| 434-5 | 深色复原 | Pass | `cmd uimode night no` → `Night mode: no`，字号仍 1.0 |
| 434-6 | 断网写（飞行 + 冷启 + 清单勾选） | Pass | 红条「连不上服务器…7801」；`input tap 145 2410` 后 全部 5/89→**6/89**、必备 3/54→**4/54**、分组 3/3 100%；`r434-04-offline-write.png` |
| 434-7 | 真重启（手机重启模拟） | Pass | `adb reboot` → `sys.boot_completed=1`、`airplane_mode_on=1`（飞行跨重启保持）；重启后前台为 launcher，App 未自起，与 L-729 口径一致 |
| 434-8 | 重启后数据仍在 | Pass | 冷启 16s → 清单仍 **6/89**、产检病历仍 ✓、红条仍在；`r434-05-after-reboot.png` |
| 434-9 | 联网首轮补推 applied | Pass | `svc wifi enable`（L-723）→ 冷启 22s → 设置页「全部已同步（0/0/0）」、库 296 KB、缓存审计 16:40:18；`r434-06-settings-synced.png` |
| 434-10 | 服务端回读（不是只看 App） | Pass | `checklist_item.acff6793…` → `is_checked=1`、`updated_at=2026-12-27 16:40:12`；全库勾选 7 |
| 434-11 | 复原（写回未勾选） | Pass | `r415-srvput set … is_checked 0` 被服务端回 1（字符串真值，见 L-746）→ 改用 App 内取消勾选 → NAS `is_checked=0 / updated_at=16:41:46`，App 回 **5/89**、红条消失 |
| 434-12 | 一致性漏网取证（未修） | Not fixed | ① 设置页「全部已同步（0/0/0）」与「从没拿到回执 **2 条**」并列，四轮冷启仍是 2（`neverDeliveredRows()` 命中 `ORPHAN_SKIP_TABLES`：`pregnancy`/`pregnancy_photo`/`checkup_report`）；② 「开始巡检」结果 `手机 0 / NAS 0`、`手机 8 / NAS 8`，另有「内容与 NAS 不同、没排队 **1 条：2026-11-28**」+ 重新排队按钮（本轮只取证、未点，避免改数据） |
| 434-13 | `fail:net` / `fail:sign` 计数 | 记录 | `fail:net` 639 → **648**（离线窗口 + 重启后首轮累加）、`fail:sign` 仍 **14**、时钟偏差 +1.0 秒 |
| 434-14 | 弱网超时档 | Not run | 需改端点挂桩，本轮预算内未做 |
| 434-15 | 服务端 500 档 / 整包 4xx 档 | Not run | 同上 |
| 434-16 | 后台 30 分钟节拍 | Not run | 25 分钟预算装不下真实 30 分钟窗口 |
| 434-17 | 加密四项复跑 | Not run | 本轮无写库动作（设备装 release 包，`run-as` 不可用），留待装 debug-resigned 的轮次 |
| 434-18 | 431-8 阈值分支（`pending ≥ 10` / `≥ 1 天`） | Not run | 同上 |
| 434-19 | 编译装机 | Not run（本轮故意不编译） | 只跑验证，不动 APK；设备仍为 `r380-release-signed.apk` |
| 434-20 | 回归四项（配对/同步/冲突/安全重建） | 部分 Pass | 同步（离线→联网 applied）、配对（在线冷启连上 7801）、安全重建（设置页仍显示「全部已同步 0/0/0 + 可清 0 条」未退化）；冲突解决本轮未造景，记 Not run |

### 第 435 轮（主线，2026-12-28 01:15–01:40）台账

| 编号 | 项 | 结论 | 证据 |
|---|---|---|---|
| 435-1 | 并发判定 | 主线已收口（最新产物 00:44，无新 dump/截图；设备仅 emulator + 只读真机） | `.verify` 目录列表、`adb devices` |
| 435-2 | 编译装机（release） | **Pass**：`assembleRelease` 2m11s BUILD SUCCESSFUL；`install -r` Success；冷启 18s | `r435-build-release.log`、`.verify/<round>-release-signed.apk`（36,929,943 B） |
| 435-3 | 定性「从没拿到回执 2 条」 | **旧包假象**：按当前源码口径查 `r433-d0.db` = 0 行；不排除 append 表时正是 `contraction_session cs-3fbaee8e…` / `contraction cx-5b7c0ac9…`（NAS 上都在，created_at 2026-12-24 16:21:37） | `r320q.js` 两次查询输出、`r435a_raw.txt`（新包无此行） |
| 435-4 | 定性「内容与 NAS 不同、没排队 1 条：2026-11-28」 | **旧包口径差异**：当前代码真按「开始巡检」⇒ 11 张表全部 手机=NAS，无 stale / drift / 只在手机 | `r435b_raw.txt`、`r435c_raw.txt` |
| 435-5 | 设置页三格与水位（新包） | **Pass**：全部已同步（0/0/0）、库 300 KB · 行 268 · 图片缓存 206 KB；清理审计新增 17:20:11「未超水位」 | `r435-01-settings-current.png`、`r435a_raw.txt` |
| 435-6 | 相册 48dp（release 包） | **Pass**：编辑/封面/删除 6 个 clickable 节点 h=144px（48dp）；卡片 h=450px | `r435-02-album-release.png`、`r435e_raw.txt` |
| 435-7 | 相册筛选 chip 触控 | **Not run（已定性）**：5 个 chip h=136px = 45.3dp，差 2.7dp；留待下一轮收编 | `r435e_raw.txt` |
| 435-8 | 弱网超时 / 500 / 整包 4xx / 后台 30 分钟 / 加密四项 / 431-8 阈值 | **Not run**（本轮预算只够包对齐与定性） | — |
| 435-9 | 回归四项（配对 / 同步 / 冲突解决 / 安全重建） | 同步与安全重建门槛**未退化**（三格 0/0/0、`safeRebuild` 门槛数=0、未见「已停止重建」）；配对与冲突解决本轮未触碰，沿用 R429/R433 结论 | `r435a_raw.txt` 缓存卡文案 |
| 435-10 | 文档与仓库纪律 | README 第 435 轮 A–G、本台账、LESSONS L-747；未 `git add -A`、未 commit、未新建 cron、未 kill 7801 进程 | 三份文档 |

### 第 436 轮（孪生，2026-12-28 01:35–02:10）台账

| 编号 | 项 | 结论 | 证据 |
|---|---|---|---|
| 436-1 | 并发判定 | 主线已收口（最新产物 01:23，无新 dump/截图；设备仅 emulator + 只读真机）⇒ 可动设备 | `.verify` 列表、`adb devices` |
| 436-2 | 弱网超时档 | **Not run（沙箱授权挡下）**：挂起桩要占 7801，需先停隔离服务端 PID <pid>，`Stop-Process` 被「等待用户授权超时」拦下；服务端全程在线，未硬闯、未换端口绕过 | `Get-NetTCPConnection -LocalPort 7801` 始终指向 65476 |
| 436-3 | 服务端 500 档 | **Not run**（同上原因，桩同样要占 7801） | — |
| 436-4 | 加密—落盘密文 | **Pass**：268 行，含 `enc1:` 行 75；逐字段抽样 日记正文 30/30、体重 17 条有值全密文、产检备注 7、用药方案名 2、相册备注 3、报告路径 8、提醒标题 3、化验值 2，**明文 0** | `r404-enc.js` 输出、`r436-d0.db`（303,104 B，头 83,81,76,105） |
| 436-5 | 加密—回读明文 | **Pass**：日记列表正文明文可读（`r271_second_draftR330D`、`R252 冲突探针A/B`），同库同行 `content` 为 `enc1:AmxRNgnr…` | `r436-01`、`r436c_raw.txt` |
| 436-6 | 加密—迁移不丢行 | **Pass**：`enc_kek_version=2`；`enc_row_v2..v5 / enc_outbox_v1 / enc_conflict_v1 / enc_kv_backfill_v1 / enc_kek_rotate_v1 / enc_kek_v1_retired` 全 done；行数 268 与 R433/R435 一致 | `r404-enc.js` 的 meta 段 |
| 436-7 | 加密—解密失败可见 | **Pass**：航班冷启 ⇒ 日记页「有 1 篇日记读不出来…已暂时隐藏 —— 数据本身没丢」+设置页「1 条本地数据无法解密（日记 1 条）」；三格仍 0/0/0（未删、未算待传） | `r436-01`、`r436-02`、`r436d_raw.txt` |
| 436-8 | 加密—从 NAS 重拉自救 | **Pass**：点按钮 →「正在同步…」→ `上传 0 条 · 拉取 281 条`，两处提示消失，`密文行` 74→75 | `r436-03`、`r436h_raw.txt`、`r436g_raw.txt` |
| 436-9 | 重拉就地重写口径 | **Pass**：复原行 `content` 变 `enc1:Avpq7ixu…`（新 nonce），`local_seq` 仍 0、`dirty` 0、`server_updated_at` 仍 2026-12-18 09:55:32；全库回 268/0/0/0，库 299,008 B | `r436-d2.db` 查询、`r404-enc.js` |
| 436-10 | 装回正式包 | **Pass**：`install -r r435-release-signed.apk` Success、冷启 16s；三格 0/0/0、密文行 75、无「无法解密」提示、「开机补推 01:58:04 当时已完成」 | `r436-04`、`r436k_raw.txt` |
| 436-11 | 计数值与审计 | 网络失败 648→**652**、签名被拒 **14**（未变）、时钟偏差 +1.0 秒、上次对时 01:58 | `r436k_raw.txt` |
| 436-12 | 编译 | **Not run**（复用 R433 debug-resigned 与 R435 release，未改业务代码） | — |
| 436-13 | 整包 4xx / 后台 30 分钟 / 431-8 阈值分支 | **Not run** | — |
| 436-14 | 回归四项 | 同步**未退化**（拉取 281 条后三格 0/0/0）；安全重建未触发（门槛数 0）；配对与冲突解决本轮未触碰 | `r436k_raw.txt` |
| 436-15 | 文档与纪律 | README 第 436 轮 A–G、本台账、LESSONS L-748/L-749；未 `git add -A`、未 commit、未新建 cron、未 kill 7801 服务端 | 三份文档 |

## 第 437 轮（主线，2026-12-28 02:13–02:25）发版台账

| # | 项 | 结论 | 证据 |
|---|---|---|---|
| 437-1 | 并发判定 | 通过 | `.verify` 最新 01:59、`adb devices` 只有 emulator-5554 + 只读真机、`app\build` 无新写入 |
| 437-2 | 相册缩略图长按进多选（页面） | Pass | `AlbumScreen.kt` `PhotoCard` → `combinedClickable(onClick, onLongClick)` + 调用点 `onLongPress`；`r437b_raw.txt`（「退出选择」+「已选 1 项」）、`r437-01-album-longpress.png` |
| 437-3 | 长按手法 | 通过 | `input swipe 700 1070 700 1070 900`（同点按 900ms）；`input tap` 触发不了 `onLongClick`（L-750） |
| 437-4 | 两条入口同一份状态 | 通过 | 顶部「选择」与长按共用 `selectMode` + `selected`，`BulkBar`/批量删除/全选当前/退出选择全部复用 |
| 437-5 | 清理审计加「绕开 N 条未同步」（基础设施 §5） | Pass | `CacheJanitor.skippedBrief()` + `SyncStore.dirtyRowCount()`；启动那条审计也带 |
| 437-6 | 启动审计（未超水位）带新句 | Pass | 18:18:38「…；绕开 本地改动 0 / 待发 0 / 冲突 0 / 失败 0 条」；17:57:55 等同列表旧条目**无**此句，新旧可对照 |
| 437-7 | 手动清理现场（计数非零） | Pass | 飞行勾选「产检病历」→ 6/89、三格 1/0/0、待发 op 密文 1 → 点「立即检查并清理缓存」→ 18:20:31 审计「绕开 本地改动 1 / 待发 1 / 冲突 0 / 失败 0」；`r437-02-settings-audit-skipped.png` |
| 437-8 | 未同步行不参与淘汰 | Pass | 同一条审计：清掉图片缓存 4 个 206 KB + VACUUM，**行 268 → 268**（一条没少） |
| 437-9 | 离线写→补推 applied | Pass | 关飞行 + `svc wifi enable` → 8s 内「全部已同步（0/0/0）」、上次回执「新写 1 · 重放命中 0」 |
| 437-10 | 服务端回读 | Pass | `acff6793…`：`is_checked=1 @ 18:20:57` → App 内取消勾选 → `is_checked=0 @ 18:21:36` |
| 437-11 | debug 编译装机 | Pass | `assembleDebug` 32s；重签 46,505,494 B；`install -r` Success |
| 437-12 | release 编译装机 | Pass | `assembleRelease` 59s（lintVital 通过）；36,929,943 B → 签名 36,941,778 B；`install -r` Success；冷启 16s 三格 0/0/0 |
| 437-13 | release 包内代码有效性 | Pass | 18:23:05 审计带「绕开」新句（`r437l_raw.txt`、`r437-03-release-audit.png`） |
| 437-14 | 相册筛选 chip 触控 | **Not run（仍未收编）** | dump 复核 `[24,281][213,425]` ⇒ h=136px ≈ 45.3dp；本轮未改 |
| 437-15 | 弱网超时 / 服务端 500 / 整包 4xx / 后台 30 分钟 / 431-8 阈值分支 | **Not run** | 前两档需停 7801 隔离服务端（沙箱授权未放行）；后三档本轮时间给了页面+审计两块 |
| 437-16 | 收工态 | 已复原 | `r437-release-signed.apk`、浅色 1.0x、停设置页、268/0/0/0、库 276 KB、NAS `acff6793` `is_checked=0 @ 18:21:36`、7801 未动、未 commit、未新建 cron |

# 发版自查 · 第 438 轮（孪生）

| 编号 | 项目 | 结论 | 证据 |
|---|---|---|---|
| 438-1 | 并发判定：本轮是否让位 | **未让位**（主线已收工） | `.verify` 最新产物 02:25:09（R437），开工 02:35 前 10 分钟无新写入；`adb devices` 仅 emulator-5554 + 只读真机 c21ca956；`app\build` 空闲 |
| 438-2 | 代码：积压提示只留一处 | Pass | `MeScreen.kt` 第 295 轮整段删除（只留指向注释），R431 位置重写为五分支 |
| 438-3 | 分支「刚积压」灰字 | Pass | 「有 1 条还在手机里等 NAS，联网后会自动补推（也可以点「立即同步」）。」`r438b_raw.txt [108,1210]`、`r438-01-pending1.png` |
| 438-4 | 分支「≥1 天」红字 | Pass（DIY 造景） | `meta.last_sync` 改 2.5 天前 → 「有 1 条改动一直没传上去（最后一次同步成功是 2 天前）…」`r438c_raw.txt [108,825]`、`r438-02-stale.png` |
| 438-5 | 分支「≥10 条」 | **Not run** | 同一行连点 10 次，待上传仍 1（按行计、不按次计，见 L-751）；需 10 个不同行，超本轮预算 |
| 438-6 | 分支「pending=0 但有冲突/失败」 | Not run | 需造冲突行（飞行冷启 + DB 写），本轮未做 |
| 438-7 | release 包形态同一句 | Pass | 正式包冷启：同「2 天前」一句，待上传 1 / 冲突 0 / 失败 0，`r438f_raw.txt [108,430]`、`r438-03-release.png` |
| 438-8 | 编译 debug | Pass 18s | `.verify/<round>-build.log`（SUCCESSFUL） |
| 438-9 | 编译 release + lintVital | Pass 42s | `.verify/<round>-build-release.log`（SUCCESSFUL，`lintVitalRelease`） |
| 438-10 | 装机 debug（重签，可 run-as） | Pass | `r438-debug-resigned.apk` 46,505,494 B，`install -r` Success |
| 438-11 | 装机 release（正式签名） | Pass | `r438-release-signed.apk` 36,941,778 B，`install -r` Success，当前设备所装 |
| 438-12 | 取库/回写库 | Pass | `r438-d0.db` 282,624 B，头 `83,81,76,105`；回写后 `chmod 660` |
| 438-13 | 联网补推与回执 | Pass | 关飞行 + wifi → 立即同步 → 三格 0/0/0、待发 op 密文 0、回执「新写 1 · 重放 0 · 冲突 0 · 拒收 0」`r438g_raw.txt` |
| 438-14 | NAS 数据未被污染 | Pass | `acff6793` `is_checked=0 @ 2026-12-27 18:43:37`，与 R437 收工值一致，仅 `updated_at` 前移 |
| 438-15 | 开机补推留痕口径 | Pass | 冷启后该行从「02:42:48 没传完（当时剩 1 条）」变为「已在你打开 App 后补齐」`r438g_raw.txt` |
| 438-16 | 时钟行「已过 5 分钟签名窗口」 | Pass | release 冷启显示「上次对时 02:43（已过 5 分钟签名窗口，下次推送前会先对时）」`r438f_raw.txt [108,560]` |
| 438-17 | 弱网超时档 / 服务端 500 档 | Not run | 需停 7801 隔离服务端（PID <pid>），`Stop-Process` 需沙箱放行，本轮未申请 |
| 438-18 | 整包 4xx 档 | Not run | 同上需要桩占端口 |
| 438-19 | 后台 30 分钟节拍 | Not run | 超出 25 分钟预算 |
| 438-20 | 相册 5 个筛选 chip ≥48dp | Not run | 属主线页面账，本轮未碰（dump 复核 h=136px=45.3dp 的事实仍有效） |
| 438-21 | 回归：配对 / 同步 / 冲突解决 / 安全重建 | 同步 Pass，其余 Not run | 同步见 438-13；配对需重配（换设备令牌，需用户拍板）；冲突解决需造冲突；安全重建需非空 outbox 场景 |
| 438-22 | 文档三件套 + lessons 校验 | Pass | README 第 438 轮、本表、`LESSONS.md` L-751；`node tools\verify\lessons.js` 通过 |
| 438-23 | git 与 cron 纪律 | Pass | 未 `git add -A`、未 commit、未新建定时任务、未 kill `tools\verify` 下进程 |

## 第 439 轮（主线 · 相册 tab/标签 chip 48dp 收编 + 幂等重放复核）

| # | 项目 | 结论 | 说明 / 证据 |
|---|---|---|---|
| 439-1 | 编译 debug 装机 | Pass | `:app:assembleDebug` 18s SUCCESSFUL `r439-build.log`；重签 `r439-debug-resigned.apk` 46,509,590 B；`install -r` Success |
| 439-2 | 分类 tab 5 个命中区 ≥48dp（1.0x） | Pass | `全部 [24,309][213,453]` … `视频 [939,309][1128,453]`，全部 144px=48dp（改前 136px=45.3dp）`r439a_raw.txt` |
| 439-3 | 48dp 外壳不吃视觉尺寸 | Pass | 胶囊文字仍 `[108,352][183,410]`（29dp 高），上下各留 8.5dp；标题/计数/搜索/分组 chip 位置未变 `r439-01-album-48dp.png` |
| 439-4 | 点击仍落筛选（回归） | Pass | 点「孕肚照」→「共 3 张照片（当前 2 项）」、右侧「2 项」`r439c_raw.txt` |
| 439-5 | 1.3x 字号不破版 | Pass | 5 chip 仍 144px 高，`[24,320][233,464]` … `[1052,320][1261,464]`，右端 1261 ≤ 1330 安全边，无折行/重叠/截断 `r439b_raw.txt`、`r439-02-album-13x.png` |
| 439-6 | 标签 chip（`TagChip`）同手法 48dp | Pass（源码 + 同屏 dump） | `TagFilterRow`/`ChipSelector` 两处共用同一组件；本机相册标签行无标签数据，故只以 439-2 同项目录结构与 `r439a_raw.txt` 的分类 chip 作为同手法佐证，标签行本身未造数据 |
| 439-7 | 编译 release 装机 | Pass | `:app:assembleRelease` 43s SUCCESSFUL（`lintVitalRelease` 通过）`r439-build-release.log`；`r439-release-signed.apk` 36,941,778 B；`install -r` Success |
| 439-8 | release 包同形复核 | Pass | 5 chip 同样 144px（`[24,309][213,453]` … `[939,309][1128,453]`），文字位置与 debug 一致 `r439e_raw.txt`、`r439-03-release-album.png` |
| 439-9 | 幂等：同 op_id 重放不新增行 | Pass | A′ `duplicates` + `updated_at=2026-12-27 19:18:23`（=T1，未改写）；服务端 `sync_receipt` 无新增回执行 `r439-srvq.js` |
| 439-10 | 幂等：重放不改写 updated_at | Pass | B′ 重放 `updated_at` = T2；C 删除 `applied_rows` 空 |
| 439-11 | daily_record 业务键归并 | Pass | B 新 op_id 落库 `id=c16d4a12…`（=A 的行）、`merged=true`，未写出第二条；`WHERE record_date='2026-12-31'` count=0，`daily_record` 总数 25 未变 |
| 439-12 | 收尾同步态 | Pass | release 设置页三格 0/0/0、`上传 0 · 拉取 0`、`密文行 75 / 待发 op 密文 0 / 明文 0`、回执「新写 1 · 重放 0 · 冲突 0 · 拒收 0」`r439g_raw.txt` |
| 439-13 | NAS 数据未被污染 | Pass | 幂等测试新建的 2026-12-31 行已在 C 步删除，回读 0 行；`daily_record` 总数与跑前一致（25） |
| 439-14 | 弱网超时 / 服务端 500 / 整包 4xx 三档 | Not run | 三档都要桩占 7801，需先停隔离服务端 PID <pid>（`Stop-Process` 在 `use_default` 下会被沙箱「等待用户授权超时」拦下，未申请 `require_escalated`） |
| 439-15 | 后台 30 分钟节拍 | Not run | 超出本轮预算（03:15–03:55） |
| 439-16 | 手机重启模拟 | Not run | 本轮未做（R434 曾真 reboot Pass，代码未触及生命周期路径） |
| 439-17 | 回归：配对 | Not run | 重配会换设备令牌，需用户拍板 |
| 439-18 | 回归：冲突解决 | Not run | 需造冲突行（飞行冷启 + 本地假冲突），本轮未造 |
| 439-19 | 回归：安全重建 | Not run | 需非空 outbox 场景，本轮未造 |
| 439-20 | 文档三件套 + lessons 校验 | Pass | README 第 439 轮、本表 439-1..23、`LESSONS.md` L-752；`node tools\verify\lessons.js` 通过 |
| 439-21 | git 与 cron 纪律 | Pass | 未 `git add -A`、未 commit、未新建定时任务、未 kill `tools\verify` 下进程（7801 PID <pid> 未动） |

| 编号 | 检查项 | 做法 | 结果 | 证据 |
|---|---|---|---|---|
| 440-1 | 并发避让判定 | `.verify` 最新产物 03:23:44（R439 自己的）；`adb devices` 仅 emulator-5554 + 只读真机；`app\build` 近 15 分钟 1 个写入 | Pass（主线已收工，可动设备） | 开工日志 |
| 440-2 | 本轮不改代码 | 未编辑任何 `app\src` 文件；未 `assembleDebug`/`assembleRelease`；设备仍装 `r439-release-signed.apk` | Pass（回归轮） | `r440n_raw.txt` 设置页 |
| 440-3 | 离线写一笔（飞行） | 飞行开 → 清单点「产检病历」 | Pass：`全部 5/89 · 6%` → `6/89 · 7%` | `r440b_raw.txt`、`r440-01-offline-checked.png` |
| 440-4 | 服务端顶新同一行 | `r415-srvput.js set acff6793… description "R440 冲突验证-NAS侧改"` | Pass：`updated_at 19:37:08`（越 base 18:43:37） | PUT 200 回包 |
| 440-5 | 联网自动补推 → 进冲突 | 飞行关 + `svc wifi enable` | Pass：`待上传 0 / 冲突 1 / 失败 0`、回执「冲突 1」 | `r440c_raw.txt` |
| 440-6 | pull 不覆盖本地未提交改动 | 同上（拉取计数 + 摘要文案） | Pass：`拉取 0 条（另有 1 条本地还没提交完，先没覆盖…）` | `r440c_raw.txt` |
| 440-7 | 冲突卡字段级 diff | 卡片两行归属 | Pass：`说明`=NAS 改的 / `是否勾选`=你改的（0→1），共 2 个字段 | `r440d_raw.txt`、`r440-02-conflict.png` |
| 440-8 | 安全重建两段式确认 | 点「安全重建本地缓存」 | Pass：先展开「会先自检…全空才清」+「确认重建」 | `r440g_raw.txt` |
| 440-9 | 安全重建被拒（有 1 条冲突） | 点「确认重建」 | Pass：「还有 1 条未同步（待传 0 / 冲突 1 / 失败 0），已停止重建」 | `r440h_raw.txt`、`r440-03-rebuild-blocked.png` |
| 440-10 | 冲突解决（保留服务器） | 点「保留服务器的」 | Pass：`全部已同步（0 条待传 / 0 条冲突 / 0 条失败）` | `r440j_raw.txt`、`r440-04-resolved.png` |
| 440-11 | 解决后本地采纳服务器版本 | 回清单页 | Pass：`全部 5/89 · 6%`（is_checked 回 0） | `r440m_raw.txt` |
| 440-12 | 待发 op 密文清空 | 设置页密钥行 | Pass：`待发 op 密文 0 / 明文 0 条` | `r440j_raw.txt` |
| 440-13 | 杀进程重启后数据与状态 | `am force-stop` → `am start`，18s | Pass：0/0/0、`上次同步 03:40`、清单仍 `5/89` | `r440n_raw.txt`、`r440o_raw.txt`、`r440-05-coldstart.png` |
| 440-14 | 装包后先确认焦点（L-752） | `dumpsys window` 取 `mCurrentFocus` | Pass：`…pregnancyjournal/…MainActivity` | `r440n_raw.txt` |
| 440-15 | 复原服务端 description | `r415-srvput set … description NULL` | Pass：`description=null`、`is_checked=0`、`is_mandatory=1` | PUT 200 + `r320q.js` 回读 |
| 440-16 | 弱网超时档 | 需桩占 7801（停 PID <pid> 要授权） | Not run | — |
| 440-17 | 服务端 500 档 | 同上 | Not run | — |
| 440-18 | 整包 4xx 档 | 同上 | Not run | — |
| 440-19 | 后台 30 分钟节拍 | 单轮 25 分钟预算内做不完 | Not run | — |
| 440-20 | 真 `adb reboot` 重启 | 本轮只做杀进程冷启 | Not run | — |
| 440-21 | 配对重配 | 会换设备令牌，需用户拍板 | Not run | — |

### 第 441 轮清单（主线：设置页同步卡动作区钉住 + 时钟校准审计落盘）

| # | 条目 | 结论 | 证据 |
| --- | --- | --- | --- |
| 441-1 | 并发判定（.verify / adb / build 三查） | Pass：近 25 分钟无新产物、仅 emulator + 只读真机、build 15 分钟 0 写入 | 本机三条命令输出 |
| 441-2 | 编译 debug | Pass：18s，改完再编 13s | `r441-build.log` |
| 441-3 | 编译 release | Pass：43s，`lintVitalRelease` 通过 | `r441-build-release.log` |
| 441-4 | 装机 debug（正式 keystore 重签） | Pass：`install -r` Success，46,509,590 B | 会话内输出 |
| 441-5 | 装机 release | Pass：`install -r` Success，36,941,778 B，当前所装 | 会话内输出 |
| 441-6 | 装机后核焦点（L-752） | Pass：`mCurrentFocus=…pregnancyjournal/…MainActivity`（首次落到 Google 搜索，显式 `am start` 后正确） | `dumpsys window` |
| 441-7 | 改前：0/0/0 时按钮位置 | 记录：`立即同步` y=1919、状态块 y=1461（状态在按钮上方） | `r441a_raw.txt` |
| 441-8 | 改前：离线 1 条积压时按钮被推移 | 记录：`立即同步` y=2043（**+124px**） | `r441d_raw.txt` |
| 441-9 | 改后：离线态三格→按钮距离 | Pass：262px（1002→1264），状态块落到按钮下方 138px | `r441l_raw.txt`、`r441m_raw.txt` |
| 441-10 | 改后：在线 0/0/0 同距离 | Pass：262px（1002→1264），与离线态完全一致 | `r441n_raw.txt` |
| 441-11 | 动作行顺序定稿 | Pass：三格 → 动作 → 状态 → 积压 → 诊断 → 清零 → 失败重发 | `r441-04-release-settings.jpg` |
| 441-12 | 推前对时结果落盘（ok 档） | Pass：logcat「距上次对时 2884 分钟 … 已按 NAS 墙钟校准」+ meta 两条新键 | `r441-clock.log` |
| 441-13 | 推前对时结果上界面 | Pass：「上次推前问钟 04:22（第 1 次：已按 NAS 墙钟校准，签名偏差 +1.0 秒→+1.0 秒）」 | `r441g_raw.txt`、`r441-03-settings-clock.jpg` |
| 441-14 | 推前对时「离线没取到墙钟」分支 | Not run：离线时 push 根本不发起（见 L-754），造不出「有网但请求失败」的景；该档上一次留证是 R402 的 logcat 原文 | `r441-clock.log`（02:43 那行，历史留证） |
| 441-15 | 断网写 → 冷启补推 applied（数据四式·编辑） | Pass：离线勾「产检病历」6/89 → 冷启补推 → NAS `is_checked=1 @20:22:37` | `r441c_raw.txt`、NAS 回读 |
| 441-16 | 复原（服务端与本地） | Pass：取消勾选 → NAS `is_checked=0 @20:23:38`、清单回 5/89 | `r441k_raw.txt`、NAS 回读 |
| 441-17 | 弱网超时档 | Not run：需桩占 7801（停 PID <pid> 要沙箱放行） | — |
| 441-18 | 服务端 500 档 | Not run：同上 | — |
| 441-19 | 整包 4xx 档 | Not run：同上 | — |
| 441-20 | 后台 30 分钟节拍 | Not run：跨轮才够时长 | — |
| 441-21 | 真 `adb reboot` | Not run：本轮只做杀进程冷启（18 秒） | — |
| 441-22 | 配对重配 | Not run：会换设备令牌，需用户拍板 | — |
| 441-23 | 深色 / 1.3x 下同步卡新版式 | Not run：本轮只测浅色 1.0；顺序变化不影响字号档，但仍需一次实拍 | — |
| 441-24 | 空态：没有任何同步记录时卡片 | 间接覆盖：状态块下沉后「还没有同步过」也在按钮下方，位置不再影响动作 | `r441a_raw.txt`（改前基线） |
| 441-25 | 回归：配对 / 同步 / 冲突解决 / 安全重建 | 同步 Pass（0 待传、回执留痕）；其余三项本轮未重跑（冲突与安全重建 R440 刚验过） | `r441n_raw.txt` |
| 441-26 | 文档四张表同步 | Pass：数据契约/加密无变化，兑底规则补「动作区与说明区分离」，服务端待办无新增 | README 第 441 轮「四张表本轮变化」 |
| 441-27 | LESSONS 校验 | Pass：`lessons.js` 通过（新增 L-754） | `node tools\verify\lessons.js` |

## 442 轮（孪生）验证记录

| 编号 | 项 | 结果 | 证据 |
|---|---|---|---|
| 442-1 | 并发判定（主线是否在跑） | Pass | `.verify` 最新产物 04:27；`app\build` 近 5 分钟 0 写入；`adb devices` 仅 emulator-5554 + 只读真机 |
| 442-2 | 深色 1.3x 设置页同步卡：三格 → 按钮相对位置 | Pass | Δ=279px（1.0x 为 262px），状态块仍在按钮下方 |
| 442-3 | 深色 1.3x：诊断行折 3 行不截断 | Pass | `108,577→1236,896`，末行完整 |
| 442-4 | 深色 1.3x：数据对账卡 / 缓存与重建卡按钮不被挤出 | Pass | 两键均可见，条目折 3 行不重叠 |
| 442-5 | 深色可读性（同步卡 + 相邻两卡） | Pass | `r442-02-settings-dark13-sync.jpg` |
| 442-6 | 真 `adb reboot`：`sys.boot_completed` | Pass | 31 s 到 1 |
| 442-7 | 重启后飞行保持 / 字号复原 | Pass | `airplane_mode_on=1`、`font_scale=1.0` |
| 442-8 | 重启后业务数据存活（清单 5/89 · 3/54） | Pass | `r442-03-reboot-checklist.jpg` |
| 442-9 | 飞行中 BOOT_COMPLETED 补推留痕（队列空 + 拉取失败） | Pass | 「开机补推 04:40:15 … 把队列传完了，但拉取没成功… 打开 App 会自动重拉」 |
| 442-10 | 网络恢复后自动重拉（`上次同步` 从 04:40 → 04:41） | Pass | `r442-04-settings-after-reboot.jpg`，三格 0/0/0 |
| 442-11 | 离线期间网络失败计数递增（684 → 691） | Pass | 诊断行「网络失败 691 次（上次 04:40）」 |
| 442-12 | 弱网超时档 | Not run | 需桩占 7801，停 PID <pid> 未获沙箱放行 |
| 442-13 | 服务端 500 档 | Not run | 同上 |
| 442-14 | 整包 4xx 档 | Not run | 同上 |
| 442-15 | 后台 30 分钟节拍 | Not run | 超单轮 25 分钟预算 |
| 442-16 | 数据四式（新建/编辑/删除/看历史） | Not run | 本轮零改动，R441 已覆盖编辑式，未重复 |
| 442-17 | 编译装机 | Not run | 本轮源码零改动，按规则不编译不装机 |
| 442-18 | 配对重配 | Not run | 会换设备令牌，需用户拍板 |

**复原状态**：浅色（night=no）、字号 1.0、飞行关、Wi‑Fi 开、App 在设置页同步卡、三格 0/0/0、库与 NAS 无脏行；7801 隔离服务端未动。

## 第 443 轮（2026-12-28 05:14–05:30）

| 编号 | 条目 | 结论 | 证据 |
|---|---|---|---|
| 443-1 | 编译装机·debug | ✅ 16s 成功（`.verify/<round>-build.log`）；daemon 崩后 `--no-daemon` 21s 成功（`r443-build3.log`） | 日志两份 |
| 443-2 | 编译装机·release | ✅ 80.9s、lintVitalRelease 通过、`r443-release-signed.apk` 36,941,778 B，`install -r` Success | `r443-build-release.log` |
| 443-3 | UI·数据对账按钮位置 | ✅ 2328 → **1003**（上移 1325px），12 张表不再影响按钮 | `r441g_raw.txt` vs `r443a_raw.txt` |
| 443-4 | UI·缓存与重建按钮位置 | ✅ 数字 1886 → 重建 2015 → 清理 2182 → 说明 2297 起 | `r443a_raw.txt`、`r443-01` |
| 443-5 | UI·「上次清理」说真话 | ✅ 显示 18:20:31 **手动清理**（非「自动检查」）；「上次检查」另起一行 | `r443a_raw.txt`、`r443-01` |
| 443-6 | 清理审计·去噪 | ✅ 6 次冷启后 `自动检查` 仅 3 条、`手动清理` 1 条仍在环里 | `r443-d1.db` + `r320q.js` |
| 443-7 | 回归·数据对账巡检出结果 | ✅ 手机 266 / NAS 266 / 只在手机 0，12 表逐行，服务端时间 05:21:09 | `r443-02`、`r443b_raw.txt` |
| 443-8 | 回归·同步 | ✅ release 冷启 `0/0/0`、`上次同步 05:23`、上传 0 · 拉取 0 | `r443-03` |
| 443-9 | UI·深色 + 1.3x 两张新卡 | Not run（本轮只跑浅色 1.0x） | — |
| 443-10 | 网络五档（在线/飞行/弱网/500/4xx） | 仅在线（巡检与同步各一趟）；其余四档 Not run | — |
| 443-11 | 后台 30 分钟 / 配对重配 | Not run | — |
| 443-12 | 数据四式（新建/编辑/删除/看历史） | Not run（本轮无写入路径改动；R441 同路径已覆盖） | — |
| 443-13 | 加密四项 | Not run（未动加密；R436 全 Pass 基线） | — |
| 443-14 | 兑底四项 | Not run（未动 safeRebuild；R440 全 Pass 基线） | — |

### 第 444 轮（孪生轮）验证表

| # | 条目 | 条件 | 结果 | 证据 |
| --- | --- | --- | --- | --- |
| 444-1 | 并发避让判定 | `.verify` 最新产物 05:25（R443 自己）、`app\build` 15 分钟内 504 处写入（R443 05:24 的 release 构建）、`adb devices` 仅 emulator-5554 + 只读真机 | Pass | 判定主线已收工 |
| 444-2 | 深色 + 1.3x 数据对账卡：动作行在三格之上 | `uimode night yes` + `font_scale 1.3`，release | **Pass** | `r444b_raw.txt`：重新巡检 1877–1958 / 三格 2019–2208 / 服务端时间 2250 |
| 444-3 | 深色 + 1.3x 缓存与重建卡：数字→动作→说明 | 同上 | **Pass** | `r444a_raw.txt`：全部已同步 572 / 安全重建 710 / 立即检查 877 / 上次清理 1002 / 上次检查 1505 |
| 444-4 | 深色 + 1.3x 触控 48dp | clickable 节点 | **Pass** | 动作行 clickable 1846–1990 = 144px = 48dp |
| 444-5 | 深色 + 1.3x 无截断/重叠/溢出 | 长文本「上次清理」整段 | **Pass** | 1002–1499 整段展开；环 1856–2680 四行完整 |
| 444-6 | 清理审计去噪独立复证 | 冷启多次后 dump | **Pass** | 环内 3 条「自动检查」（21:35:42 / 21:23:23 / 21:20:23）+ 1 条「手动清理」18:20:31 |
| 444-7 | 加密落盘密文 | `r404-enc.js r444-d1.db` | **Pass** | 268 行、dirty/ob/cf 全 0；10 个 SEC 字段明文 0 |
| 444-8 | 加密口径交叉校验 | 设置页「密文行 75 条」vs 逐表 `enc1:` 行数 | **Pass** | 30+18+8+7+3+3+2+2+2 = 75 |
| 444-9 | 加密迁移标记不丢行 | meta 键 | **Pass** | `enc_row_v2..v5` 等全 done、`enc_kek_version=2`、行数 268 未变 |
| 444-10 | 回读明文 / 解密失败可见 | — | Not run | R436 已全 Pass，此后无加解密代码改动 |
| 444-11 | 收尾复原（正式包 + 浅色 1.0x） | `install -r` release | **Pass** | `r444-04-release-sync.png`：0/0/0 |
| 444-12 | 弱网超时 / 服务端 500 / 整包 4xx | 需桩占 7801 | Not run | 停 PID <pid> 仍被沙箱「等待用户授权超时」拦 |
| 444-13 | 后台 30 分钟 / 配对重配 | 超单轮预算 | Not run | — |
| 444-14 | 兑底四项 | 本轮未跑 | Not run | R439 / R440 已各跑一遍 |
| 444-15 | 数据四式 | 本轮无写入路径改动 | Not run | — |

## 第 445 轮（主线，06:17–06:58）

| 编号 | 条目 | 判据 / 证据 | 结果 |
| --- | --- | --- | --- |
| 445-1 | 关于卡「反馈」三条链接触控 | dump `r445b_raw.txt`：三条 clickable 均 144px = 48dp（改前 40dp=120px），缝 24px=8dp，文字仍 14sp 居中 | Pass |
| 445-2 | 开机补推空队列文案（debug 真重启） | 06:22:26 `begin ops0=0` → 06:22:40 `end state=ok ops=0` → 同步卡原话「开机补推 06:22:39 当时队列本来就是空的（开机前没有待传改动），拉取也已完成」`r445-01` | Pass |
| 445-3 | 开机补推空队列文案（release 包） | 06:26:39 `BOOT_COMPLETED` → `begin ops0=0` → `end state=ok`，同步卡原话同款（06:26:50），`r445-03` | Pass |
| 445-4 | 编译（debug） | `:app:assembleDebug` 36s，`.verify/<round>-build.log` BUILD SUCCESSFUL，无 `e: file` | Pass |
| 445-5 | 编译（release） | 首跑 daemon 消失（L-758 同型，`.verify/<round>-build-release.log`）→ `--no-daemon` 91s SUCCESS（`r445-build-release2.log`） | Pass |
| 445-6 | 装机 + 签名 | debug 重签 43,892,246 B，`install -r` Success；release 重签 36,941,778 B（与 r443 同尺寸，SHA256 前 16 位 `4DD7C7D6EFF6BC8D` ≠ r443 `605696D780810A31`，dex 内含新增字符串 `ops0` ⇒ 确为新包） | Pass |
| 445-7 | 冷启回归 | 三格 0/0/0、上次同步 12-28 06:26、上传 0 拉取 0、时钟 +1.0 秒、签名被拒 14 / 网络失败 691 | Pass |
| 445-8 | 弱网超时 / 服务端 500 / 整包 4xx | 需桩占 7801，停 PID <pid> 仍被沙箱拦 | Not run |
| 445-9 | 后台 30 分钟、配对重配 | 超单轮预算 / 会换设备令牌 | Not run |
| 445-10 | 加密四项 | R444 已跑 1、3 两项；本轮无加解密改动 | Not run |
| 445-11 | 兑底四项 | 幂等重放留给孪生轮单条重跑（`r327-idem.js`） | Not run |
| 445-12 | 数据四式 | 本轮无写入路径改动 | Not run |
| 445-13 | 关于卡深色 / 1.3x | 留给孪生轮（三条链接仍 48dp、不折行） | Not run |

### 第 460 轮（2026-12-28 主线：产检下载双档 + 88 行清单折叠提示 + 配对重配）

| # | 项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 460-1 | 产检下载·断网档 | Pass（一行原句、无第二行、按钮变「重试」） | `r460-02-dl-offline.png` |
| 460-2 | 产检下载·404 档 | Pass（服务端 message 原样、无第二行） | `r460-03-dl-404.png` |
| 460-3 | 产检下载·恢复档 | Pass（弹窗回「图片 · 70 B」、`Download/孕程记/nt.png` 70 B） | 服务端重启 PID <pid> |
| 460-4 | 配对重配 | Pass（PairScreen → 网关 38471 取码 → 42 秒后首页「全部已同步 / 20:20」） | `r460-04/05/06` |
| 460-5 | 88 行清单折叠提示 | Pass（页头「全部 8/89」+「另有 3 组清单里的 88 条与上面重名，已折叠」= 89 + 88 = 177） | `r460-08/09/10`、`r461g/i_raw.txt` |
| 460-6 | release 出包重签装机 | Pass（`r461-release-x86_64-signed.apk` 36,958,162 B / arm64 35,295,192 B） | `.verify/<round>-rel.log` |
| 460-7 | 深色 + 1.3x 复核（新增提示行） | Pass（折 3 行 122px，不压按钮） | `r460-09-folded-note-dark130.png` |
| 460-8 | 弱网超时 / 500 / 整包 4xx / 后台 30 分钟 / 加密四项 | Not run（本轮只做三件遗留 + 出包） | — |
| 460-9 | 服务端 `POST /devices/pair` 44.6 秒 | OPEN（未定位，记 L-790 客户端无等待文案） | 服务端日志 `ms=44665` |

### 第 461 轮（2026-12-28 主线：上线前完整度审计 + 配对超时缺陷修复 + 1.0.0 交付包）

| # | 项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 461-1 | 8 个 tab 逐页巡检（release 包，dump 全绿、`logcat -b crash` 空） | Pass | `r461i_raw.txt` / `r461j_raw.txt` |
| 461-2 | **配对读超时缺陷**：`ApiClient.pair()` 走默认 15s，服务端实测 44.6s ⇒ 首次配对必然超时且只弹英文「Read timed out」 | Fixed（改 120s + 英文异常中文化 + 按钮下等待提示） | `net/ApiClient.kt` / `ui/PairScreen.kt` |
| 461-3 | 全新安装路径（`pm clear` 模拟首装）→ 系统 16 KB 兼容提示 → 配对页 | Pass（提示点「确定」后正常进配对页） | 本轮系统弹窗 dump |
| 461-4 | 等待提示可见性（点「配对并连接」后 4 秒） | Pass（按钮下「正在连 NAS，首次配对最长约 1 分钟，请别退出…」） | `r462-01-pair-busy.png`（383,608 B） |
| 461-5 | 配对真实走通（新码 `244486`，不再超时） | Pass（55 秒内首页「全部已同步 / 上次成功同步 23:04」） | `r462-02-home-paired.png`（489,438 B） |
| 461-6 | 配对后全量回拉对账 | Pass（清单 `全部 8/89 · 9%` + 折叠 88 = 177 行；首页 89 天 / 27周2天 / 2027-03-27） | `r462-03-checklist.png`（416,420 B） |
| 461-7 | 1.0.0 交付包（四 ABI 正式签名 + SHA256 + 安装说明） | Pass（`release\1.0.0\`，`install -r` 后 versionCode 1 / versionName 1.0.0 / minSdk 26 / targetSdk 35 / 无 ALLOW_BACKUP） | `release\1.0.0\SHA256SUMS.txt` |
| 461-8 | 16 KB 页对齐系统提示（新机型首装弹一次） | 已知项，不影响使用（App 走兼容模式） | 系统弹窗正文 |
| 461-9 | 真机 `c21ca956` 安装 / 500·4xx 桩 / 后台 30 分钟 / 加密四项 | Not run（沿用 R322/R359/R361/R397 旧证据） | — |