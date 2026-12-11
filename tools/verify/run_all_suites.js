// 全量回归运行器：顺序跑所有套件，抽取「N 通过 / M 失败」，最后汇总。
// 用法：node tools/verify/run_all_suites.js [--only=kw] [--suite=name ...] [--ci]
//   --only=关键字   只跑路径或中文名含该关键字的套件（例：--only=推送）
//   --suite=名字    精确指定套件（文件名去 .js，或中文名），可重复。闸门/CI 用这一种，
//                   避免 --only 子串误命中；**拼错名字会 fail-closed 判红**，不静默跳过。
//   --ci            严格退出码模式：出现 FAIL / EXIT* / TIMEOUT / SPAWNERR ⇒ exit 1；
//                   并且「汇总行全绿但进程退出码非 0」也判红（默认模式下这种会显示 PASS）。
//                   没有它时退出码只反映文档数字是否一致 —— 直接接 CI 会假绿（2026-11-10 发现）。
//   产物：tools/verify/regress-out/<套件名>.log，控制台打印逐套结论与总计。
//
// ⚠️ 本机必须用**异步 spawn**：沙箱下 spawnSync(任意 exe) 恒 EBUSY。
// ⚠️ 只收「能打出 N 通过 / M 失败 汇总行」的套件；诊断型探针（只打对照表）不收，
//    否则只会得到 NO-SUMMARY 噪声。诊断型探针见 tools/verify/README.md。
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const ENV_ONLY = require('./_env');
const REPO = ENV_ONLY.REPO;
const V = ENV_ONLY.VERIFY_DIR;
const UP = V;                                   // 两个来源目录已合并到 tools/verify/
const WECOM = path.join(V, 'wecom');
const CI_DIR = path.join(REPO, 'tools', 'ci');
const OUT = path.join(V, 'regress-out');
const NODE = ENV_ONLY.NODE;
const SERVER_DIR = ENV_ONLY.SERVER_DIR;
const NODE_PATH = ENV_ONLY.NODE_MODULES;

fs.mkdirSync(OUT, { recursive: true });

// [脚本路径, 中文名, 备注]
const SUITES = [
  // ---- 推送（企业微信 / 企微调度器 / 飞书 / 钉钉 / Bark）----
  // ⚠️ 分组注释**不写套数**：这类写死的数字已漂过多次（「推送 4 套」实际 5、
  //    README「56 套」实际 57）。要数量请看运行器末尾的汇总，别在这里抄。
  [path.join(WECOM, 'test_wecom_push.js'), '企业微信推送', ''],
  [path.join(WECOM, 'test_wecom_scheduler.js'), '企微调度器', ''],
  [path.join(WECOM, 'test_feishu_push.js'), '飞书推送', ''],
  [path.join(WECOM, 'test_dingtalk_push.js'), '钉钉推送', ''],
  [path.join(WECOM, 'test_bark_push.js'), 'Bark推送', ''],
  // e2e_push_real_server 不自包含（要外部先起 smoke 服务），单独在最后手跑
  // ---- 导出 / 兼容 / 媒体 ----
  [path.join(UP, 'e2e_export_dir.js'), '导出到指定目录', ''],
  [path.join(UP, 'e2e_restore_dirs.js'), '恢复目录分流', '约 95 秒'],
  [path.join(UP, 'e2e_checkup_migration.js'), '产检老用户迁移', ''],
  [path.join(UP, 'verify_checkup_frontend_patch.js'), '产检前端补丁', 'S2 已知常红'],
  [path.join(UP, 'verify_checkup_sorting.js'), '产检列表排序', ''],
  [path.join(UP, 'e2e_backup_field_coverage.js'), '备份字段覆盖', ''],
  [path.join(UP, 'verify_backup_schema_coverage.js'), '备份表结构覆盖核对', ''],
  [path.join(UP, 'e2e_backup_all_fields.js'), '备份全字段往返', ''],
  [path.join(UP, 'e2e_restore_db_file.js'), '整库恢复', '约 31 秒'],
  [path.join(UP, 'verify_record_entrypoints.js'), '记录类入口', ''],
  [path.join(UP, 'verify_record_page_functions.js'), '记录页全功能', ''],
  [path.join(UP, 'shot_record_quickmodals.js'), '快捷小弹窗风格一致', '约 60 秒·需无头浏览器'],
  [path.join(UP, 'shot_fetal_movement_click.js'), '胎动/宫缩计时点击', '约 90 秒·需无头浏览器'],
  [path.join(UP, 'shot_contraction_view_error.js'), '宫缩六场景不崩溃', '约 150 秒·需无头浏览器'],
  [path.join(UP, 'shot_all_pages_fuzz.js'), '全页面点击不崩溃', '约 200 秒·需无头浏览器'],
  [path.join(UP, 'shot_record_all_types_e2e.js'), '记录页全类型模拟', '约 120 秒·需无头浏览器'],
  [path.join(UP, 'shot_plan_flow.js'), '计划全流程（今日/孕期/推送）', '约 120 秒·需无头浏览器'],
  [path.join(UP, 'e2e_video_backup.js'), '相册视频备份', ''],
  [path.join(UP, 'e2e_push_config_backup.js'), '推送配置进备份', '约 40 秒'],
  [path.join(UP, 'e2e_export_mobile.js'), '导出手机端', ''],
  [path.join(UP, 'e2e_heic.js'), 'HEIC 转换链路', ''],
  [path.join(UP, 'e2e_media_backfill.js'), '媒体补齐', ''],
  [path.join(UP, 'test_image_thumb.js'), '缩略图生成', ''],
  [path.join(UP, 'e2e_migrate_27_29.js'), '27→29 升级迁移', ''],
  [path.join(UP, 'e2e_album_pdf.js'), '相册 PDF', ''],
  [path.join(UP, 'e2e_diary_image.js'), '日记插图', ''],
  [path.join(UP, 'e2e_checkup_upload.js'), '产检报告上传', ''],
  [path.join(UP, 'verify_checkup_reports_pdf.js'), '检查单 PDF 合集', ''],
  [path.join(UP, 'verify_checkup_report_view.js'), '检查单存储与查看', ''],
  [path.join(UP, 'verify_checkup_keepsake.js'), '孕期纪念册与原始文件包', ''],
  // ---- 契约 / 探针 ----
  [path.join(UP, 'verify_navbar_highlight.js'), '导航高亮', ''],
  [path.join(UP, 'verify_push_log_limit.js'), '推送记录限量', ''],
  [path.join(UP, 'probe_cancel_still_completed.js'), '取消完成三场景', ''],
  [path.join(UP, 'verify_upload_field_names.js'), '上传字段名契约', ''],
  [path.join(UP, 'e2e_diary_image_upload.js'), '日记插图上传契约', ''],
  [path.join(UP, 'probe_dashboard_checkup.js'), '首页最近产检', ''],
  // ---- 2026-09-28 新增 ----
  [path.join(UP, 'verify_boot_perf.js'), '首屏性能', ''],
  // ---- 2026-09-29 新增：用药/补充 医嘱计划 + 打卡 + 到点提醒 ----
  // ⚠️ rules 那套是**纯函数**（不起服务），跑得快，专防「静默错判该不该吃」；
  //    它自带 TZ=Asia/Shanghai（UTC→本地 换算的缺陷只有在非 UTC 时区才暴露）。
  [path.join(UP, 'verify_dose_rules.js'), '用药/补充判定规则', '纯函数'],
  [path.join(UP, 'verify_dose_plan.js'), '用药/补充计划与打卡', '真后端'],
  [path.join(UP, 'verify_dose_push.js'), '用药/补充到点提醒', ''],
  // ---- 2026-09-30 新增：发布前升级闸门 ----
  // 用线上 v0.0.27 的真实库结构造老库、灌老数据，再跑当前代码的迁移。
  // ⚠️ 含 31 秒落盘等待；并会顺带复现「D1 业务写入不落盘」（只打印、不判红）。
  [path.join(UP, 'e2e_upgrade_from_0027.js'), '线上老库升级闸门', '约 45 秒'],
  [path.join(UP, 'verify_api_contracts.js'), '前后端路由契约', ''],
  [path.join(UP, 'verify_ui_orphans.js'), 'UI产物孤儿', ''],
  // ---- 2026-09-30 新增：发版版本号同步（manifest 之外的 3 处）----
  // 发版要同步 8 处，其中 5 处由 build.ps1 Step1 强制；剩下 3 处（frontend/server 的
  // package.json + package-lock 的**两处**自指版本）此前「无人管」、只能靠人记。
  // ⚠️ 自带**反例自检**（改错版本 / 截断 JSON / 删掉 lock 的 packages[""] 三种都要变红），
  //    防止这套断言变成恒绿的假护栏。同一份判定也被 build.ps1 Step1 调用（fail-closed）。
  [path.join(UP, 'verify_pkg_versions.js'), '发版版本号同步(package.json/lock)', ''],
  // ---- 2026-09-30 新增：前端类型体检 ----
  // 把 `vue-tsc --noEmit` 收进回归。此前仓库常驻 15 个类型错误（client.ts 没暴露
  // 「解包后」的调用签名），噪音大到真错误没人看；清零后必须有套件守住，否则会悄悄攒回来。
  // ⚠️ 需要 frontend/node_modules（vue-tsc 在 devDependencies）；缺了它按**失败**处理，
  //    不报"通过"（fail-closed：工具链缺失 ≠ 类型没问题）。
  [path.join(UP, 'verify_frontend_types.js'), '前端类型体检(vue-tsc)', '约 15 秒'],
  // ---- 2026-10-01 新增：深色模式接线 ----
  // 历史上深色是「半成品」：store 有 currentTheme、CSS 有 html.dark，但都没接到 DOM（页面恒亮色）。
  // 这种退化构建不报错、测试不红，只能靠肉眼看 ⇒ 静态钉死接线（含反例自检）。
  [path.join(UP, 'verify_dark_mode.js'), '深色模式接线(theme/html.dark/图表配色)', ''],
  // ---- 2026-10-01 新增：主题令牌体检 ----
  // verify_dark_mode 只管「接线通不通」；这套管「令牌用得对不对」——两类静默故障：
  //   ① 幽灵令牌：var(--bg-secondary, …) 从未定义 ⇒ 恒取兜底亮色 ⇒ 深色下白条（踩过两次）。
  //   ② 硬写亮色：background:#f8fafc / white 没令牌化 ⇒ 同上。
  // 半透明玻璃层等人工核定无害的走脚本内 ALLOW 白名单（带额度，超额会重新变红）。
  [path.join(UP, 'probe_theme_tokens.js'), '主题令牌体检(幽灵令牌/硬写亮色)', ''],
  // ---- 2026-09-30 新增：胎动/宫缩 会话 ↔ 记录页 ↔ 统计 联动 ----
  // 用户口径：「首页能记录，记录页要全部记录，统计里只统计今天最高的一个值做曲线」。
  // ⚠️ 这套是**真后端**（不起浏览器）：验写回口径、单位换算（秒/分差 60 倍）、
  //    「空会话不得把用户手填值清零」、统计「每天取次数最高的那一次」。
  [path.join(UP, 'e2e_session_rollup.js'), '胎动/宫缩会话写回与统计口径', ''],
  // 前端那一半：卡片上到底有没有数字、点「记一笔」弹的是不是那个专属小弹窗、
  // 记录页同一天多次会话是否**一条一行**都列出来、统计页口径说明与取最高值。
  // ⚠️ 依赖 app/ui 已构建（先 `npm run build`），否则只会看到空壳页面。
  [path.join(UP, 'shot_dashboard_session_link.js'), '首页/记录页/统计 联动渲染', '约 90 秒·需无头浏览器'],
  // 记录页点「胎动 / 宫缩」条目的**去向**：条目上「有没有数据」读 daily_record 的汇总列
  //（手填也写这里），而「每次明细」读 *_session 表（只有计数器 / 计时器才写）——两者会不一致。
  // 只手填、零会话的日子若一律跳明细弹窗，用户看到空框且**再也点不开编辑表单**（数据看得见、改不了）。
  // 本套用三个日期钉住三条去处：只手填→编辑 / 有会话→明细（行数≥1）/ 只有空会话→记录小弹窗。
  [path.join(UP, 'probe_session_row_handfill.js'), '胎动宫缩条目点击去向(手填/会话/空会话)', '约 15 秒·需无头浏览器'],
  // 首页「今日记录」板块 ↔ 记录页的**覆盖率**：只记了饮水/运动/备注、或只用过一次胎动计数器时，
  // 板块以前会渲染成一块 0px 的**空盒子**（头部写着「查看详情 →」、正文什么都没有，连空态都被
  // v-else 挡掉）；另外首页「查看详情 →」带的 `?date=` 曾被记录页**静默忽略**（RecordView 不读 route.query）。
  // ⚠️ 这套是**真后端 + 无头浏览器**，5 个场景各起一次浏览器 + 2 次记录页取证 ⇒ 约 2 分钟。
  [path.join(UP, 'probe_dashboard_record_coverage.js'), '首页↔记录页 覆盖与 ?date= 采纳', '约 120 秒·需无头浏览器'],
  // 首页「计时中…」标志的**日期归属**：进一次计时器页面（onMounted 立刻建会话）却没点
  // 「结束计时」，这条会话 end_time 永远是 NULL；本应用没有恢复旧会话的入口（每次进来都新建），
  // 所以只按 pregnancy_id 找未结束会话 ⇒ 一次中途退出就让首页宫缩卡**永久**显示「计时中…」，
  // 而 contractionStatText 在该分支直接 return，把「今日 N 次 · 持续 X 秒」整个盖掉、无法自愈。
  // 三个场景：昨天遗留空壳会话（必须 false）/ 今天确实在计时（true）/ 结束后回落（false）。
  [path.join(UP, 'probe_contraction_active_stale.js'), '首页「计时中」只认今天(陈旧会话不卡住)', ''],
  // 首页时间轴「血压/血糖偏高」的**边界值**：临床阈值一律是「≥」（140/90、空腹 5.1、餐后2h 6.7），
  // 而记录列表 RecordList.vue 也是 `>=140 || >=90`、空腹 `<5.1` 才算正常。
  // dashboard.js 原先写 `>` ⇒ 恰好压线时出现「记录列表标红、首页时间轴一声不响」的两处打架。
  // 场景 A 压线必报（5 项）/ B 低一档必不报（4 项，反例）/ C 明显偏高仍报（1 项）。
  [path.join(UP, 'probe_alert_threshold.js'), '首页告警阈值含边界(压线不漏报)', ''],
  // 胎动 / 宫缩「记一笔」的取值语义 + 临床参考判读（51 项）。
  // 🔴 修掉的是两处**静默丢数据**：① 胎动手填直接覆盖计数器写回的当天汇总；
  //    ② 宫缩「没填持续就写 0」把当天已记次数清零。取值已抽成零依赖纯函数
  //    （utils/quick-log.ts、utils/clinical-standards.ts），本脚本用 esbuild 转译后直接单测。
  //    场景 G 用「修复前的旧实现」跑反例，证明断言不是恒真（铁律 #11）。
  [path.join(UP, 'probe_quicklog_semantics.js'), '胎动宫缩记一笔语义+临床判读', ''],
  // 计数器/计时器「中途退出后能接着用」（22 项）：两页退出时都不结束服务端会话，
  // 此前再进来一律**新建** ⇒ 未结束会话越攒越多、首页一直「计时中…」、原数据接不上。
  // 现在进页面先接回今天那条（utils/session-resume.ts）。场景 D 用错误实现跑反例自检。
  [path.join(UP, 'probe_session_resume.js'), '会话恢复(不再重复新建)', ''],
  // 电脑 Web 端「点一下像在编辑文档」：鼠标指针变 I 形 + 点两下选中文字（18 项）。
  // 只能读**计算后**的 cursor/user-select —— 写了规则 ≠ 元素拿得到（要过继承、UA 样式、
  // Tailwind preflight、scoped 特异性）⇒ 必须真起页面读 getComputedStyle。
  [path.join(UP, 'probe_ui_cursor_select.js'), '光标与文本可选性(App 观感)', '约 40 秒·需无头浏览器'],
  // 🔴 D1「业务写入不落盘」：写入后**立即硬杀**（SIGKILL）再重启，数据不许丢（18 项）。
  //    这是本项目唯一的「真实数据丢失窗口」类缺陷 —— 写路由 commit 后不落盘，
  //    只靠 30 秒定时器 ⇒ 硬杀 / OOM / 断电丢最多 30 秒，而接口照常报成功。
  //    场景 C 用「撤掉 markDirty 接线」做反例自检（A5~A8/B1/B2 全红才算有区分度）。
  [path.join(UP, 'probe_write_durability.js'), '写入硬杀持久化(D1)', '约 25 秒'],
  // 宫缩「手动补记」的时间格式与时长（40 项）：`contraction.start_time/end_time` 历史上
  // 混着 'HH:MM:SS'（自动计时）与 ISO（早期手动补记原样落库）两种写法，下游全按
  // 'HH:MM:SS' 解析 ⇒ 手动补记一条就把**整个会话**的时长算成 NaN（落库变 NULL），
  // 连带当天记录的「宫缩持续时长」整体丢失、明细乱序、5-1-1 分析忽略该条。
  // 修法：统一走 `services/hms-time.js` 归一（写侧落 'HH:MM:SS'、读侧兼容老 ISO 行）。
  // ⚠️ 纯函数单测 + 真后端 + 静态断言 + 反例自检（内联旧算法，必须得出 NaN）。
  [path.join(UP, 'probe_contraction_manual_time.js'), '宫缩手动补记时间格式与时长', ''],
  // 时间显示「时区口径」（41 项）：后端 SQLite `datetime('now')` 存的是**无时区标记的 UTC**，
  // 前端直接 `dayjs(s)` 按本地解析 ⇒ 东八区整体早 8 小时（9:11 的日记显示 1:11、相册凌晨跨月、
  // 推送「待推送」条目错位、info.log 与系统时间差 8 小时）。
  // 这条 bug 返工过三次（PR #4 关闭 / PR #5 长期未合入 / v0.0.35 只修了宫缩一处），全程无护栏。
  // ⚠️ 纯函数运行时（format.ts 源码原文）+ 三个视图真实函数 + 静态断言 + 反例自检。
  [path.join(UP, 'probe_timezone_display.js'), '时间显示时区口径(日记/相册/推送/日志)', '约 1 秒'],
  // 护栏脚本自身的纪律（L-016/017/026/029）：bash 真源、跨平台路径归一、
  // 总控退出码、同步子进程 fail-closed、结果断言配对。8 条规则各带反例。
  // ⚠️ 其中 R4（汇总后 process.exit）是**增量规则**：全量跑时显式跳过并计数，
  //    pre-commit 带 --staged 才拦新增。存量 26 处多是要硬退出杀后台的 e2e，不能一刀切。
  [path.join(UP, 'verify_harness_discipline.js'), '护栏脚本自身纪律', ''],
  // ---- 模板 / 渲染 / 可读性 ----
  // ⚠️ 这三套此前**一直没进 runner**：记忆里写着「新增路由必须同步 verify_render.js」
  //    「改模板跑 verify_render.js」，但没人跑 ⇒ 约定形同虚设，脚本在旁边烂掉也不知道。
  //    verify_render / verify_template_vars 不打「N 通过 / M 失败」汇总行（只打结论行），
  //    在汇总表里会显示 NO-SUMMARY；但它们**失败时 exit 1**（verdict=EXIT1 会计入红灯），
  //    所以仍然有牙，只是不贡献项数。
  [path.join(UP, 'verify_render.js'), '15 页渲染(改模板必跑)', ''],
  [path.join(UP, 'verify_template_vars.js'), '模板变量引用(防 Undefined)', ''],
  [path.join(UP, 'verify_readability.js'), '文案可读性', ''],
  // 推送数据源四表的改动影响面（记忆：动 pregnancy/schedule_dates/custom_checkup/reminder 前必跑）
  [path.join(UP, 'probe_push_schedule_impact.js'), '推送排期数据源影响面', ''],
  // 铁律 #28：saveDb()(同步) 与 saveDbAsync() 不可混 —— 异步落盘不能把内存快照盖回去
  [path.join(UP, 'probe_async_save_race.js'), '异步落盘不盖回旧快照', ''],
  // ---- 路径安全 ----
  [path.join(UP, 'verify_path_traversal.js'), '路径穿越', ''],
  [path.join(UP, 'verify_path_guard.js'), '路径锚定与白名单', '上线前检查修复回归'],
  [path.join(UP, 'verify_db_persist.js'), '落盘验证', ''],
  // D1 修复（2026-10-15）：run()/commitTransaction() 后 markDirty ⇒ setImmediate 合并落盘。
  // 含真·SIGKILL 硬杀场景 + 删掉 markDirty 的反例自检（证明不是恒绿）。
  [path.join(UP, 'verify_write_persist.js'), '写入即时落盘(D1/硬杀不丢)', ''],
  // ====================================================================
  // 2026-09-28 v0.0.31 十九项修复的专用探针（t9 / t11–t18）。
  // ⚠️ 这一段此前**漏收**过：探针写好了、人肉跑过，但没进 runner ⇒ 下轮改动时
  //    这些修复没有任何回归护栏。补进来的口径是「能打出 `N 通过 / M 失败` 汇总行」；
  //    t1–t8/t10（t1_sqljs_semantics、t2/t4/t5/t7/t8、t10_probe_choice）是**诊断型**探针，
  //    只打印对照表、没有断言与汇总行，收进来只会得到 NO-SUMMARY 的噪声，故有意不收。
  // 注：t17 已随 app/ui/index.cgi 下线删除，编号留空不复用。
  // ====================================================================
  [path.join(V, 't9_verify_db_fixes.js'), 'DB修复综合(外键/索引/损坏库)', ''],
  [path.join(V, 't11_contraction_511.js'), '宫缩5-1-1(含跨午夜/历史)', ''],
  [path.join(V, 't12_reference_photo.js'), '照片目录校验（reference 部分已随接口下线移除）', ''],
  [path.join(V, 't13_error_sanitize.js'), '错误脱敏(含URL不误伤)', ''],
  [path.join(V, 't14_access_control.js'), '访问控制(日志/导出鉴权)', ''],
  [path.join(V, 'verify_admin_gate.js'), 'B2 管理操作限管理员(破坏性操作闸门)', ''],
  [path.join(V, 't15_crash_flush.js'), '崩溃/退出前补落盘', ''],
  [path.join(V, 't16_storage_migrate.js'), '存储迁移不落假标记', ''],
  // t17（CGI 请求体转发）随 app/ui/index.cgi 一起下线：官方 2026-12-02 移除 index.cgi 方案，
  // 本应用只有统一网关一条入口（网关直连 app.sock），没有 CGI 可测。编号留空不复用。
  [path.join(V, 't18_fk_schema_fix.js'), '错误外键重建(逐字校验)', ''],
  // ---- 2026-10-01 新增：naive-ui 「裸 v-model」误用 ----
  // naive-ui **没有** modelValue 约定（各组件用**具名** prop：value / show / checked）
  // ⇒ 写 `v-model="x"` 时 Vue 编译成 modelValue，**组件一个都不认**：外部状态永不更新、
  //   选中态也不动（渲染出来一个 checked 都没有）。真实事故：饮食页「催奶食谱大全」
  //   只有「猪蹄系列」能显示 —— 因为 boostCat 停在初值 'pig'，点其它分类只 emit
  //   `update:value` 而没人听。
  // ⚠️ 四层证据：契约（类型定义无 modelValue）+ 全项目扫描 + **编译期**（看 createVNode
  //    实际绑到哪个 prop）+ **组件级运行时**（SSR 真实渲染，数 checked 个数）+ 反例自检。
  [path.join(UP, 'verify_naive_vmodel.js'), 'naive-ui 裸 v-model 误用', ''],
  // 饮食页「催奶食谱大全」的 5 个分类切换（真后端 + 无头浏览器）。
  // verify_naive_vmodel 钉的是「**绑定名**对不对」，本套件钉的是「**行为**对不对」：
  // 真点 5 个分类，确认**内容与选中态都跟着换**。反例已验证：源码改回裸 v-model 会 ❌
  // （内容一直停在猪蹄，且 radio 列表里一个选中态都没有）。
  // ⚠️ 踩坑：naive-ui 的折叠头**不响应合成 click()**（点了 DOM 也不展开、内容区还是
  //    `<!---->`），必须派发冒泡的真实 MouseEvent（mousedown/mouseup/click）。
  [path.join(UP, 'probe_diet_categories.js'), '饮食页催奶食谱分类切换', '约 90 秒·需无头浏览器'],
  // ---- 2026-11-10 新增：PR/issue 自动化机器人自身的回归 ----
  // 为什么机器人也要护栏：它是"自动决定别人的代码能不能合"的东西。
  // 判定写反了（高危路径忘了拦、模型挂了却当成通过、已知问题解析断半截）
  // 不会报错，只会安静地放行/回复错话 —— 这类缺陷比业务 bug 危险得多。
  // 纯 node + 本地 mock 服务，不依赖浏览器与产物，可进 CI 的 static 层。
  [path.join(CI_DIR, 'selftest.js'), '审查机器人自身(判定/降级/回复)', ''],
  // 斜杠命令的离线端到端：起假 GitHub API + 真实子进程，验证 `/merge` 这条写链路。
  // 它补的是 selftest 覆盖不到的那一层：selftest 测的是纯函数，这里测的是"整条命令真跑起来"。
  // 起因是 L-028 —— `/merge` 因为权限没对齐从上线起就合不动，而没人发现，
  // 因为这条命令在真实仓库上从来没有被触发过。
  [path.join(CI_DIR, 'e2e-command.js'), '斜杠命令离线端到端(/merge 写链路)', '起本地假 API'],
];

const onlyArg = process.argv.find(a => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length) : null;
// 严格退出码模式：给闸门（gate.js）与 CI 用。默认关闭，保持本机原有使用习惯。
const CI_MODE = process.argv.includes('--ci');
// --suite=xxx 精确指定（可重复）。`--only` 是子串匹配，闸门点名某个套件时容易误命中兄弟套件。
const suiteFilters = process.argv
  .filter(a => a.startsWith('--suite='))
  .map(a => a.slice('--suite='.length).trim())
  .filter(Boolean);

const RE_SUM = /(?:合计|总计|结果)[:：]?\s*(\d+)\s*(?:通过)?\s*[/／]\s*(\d+)\s*(?:通过|失败)?/;
const RE_SUM2 = /(\d+)\s*通过\s*[/／]\s*(\d+)\s*失败/;
const RE_SUM3 = /总计\s*(\d+)\s*[/／]\s*(\d+)\s*通过/;
// 「通过 19 / 24，失败 5」这种把「通过」放前面的写法
const RE_SUM4 = /通过\s*(\d+)\s*[/／]\s*(\d+)\s*[，,]\s*失败\s*(\d+)/;

function parseSummary(out) {
  const lines = out.split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    let m = RE_SUM4.exec(l);
    if (m) return { pass: Number(m[1]), total: Number(m[2]), fail: Number(m[3]), line: l.trim() };
    m = RE_SUM2.exec(l);
    if (m) return { pass: Number(m[1]), fail: Number(m[2]), line: l.trim() };
    m = RE_SUM3.exec(l);
    if (m) return { pass: Number(m[1]), total: Number(m[2]), fail: Number(m[2]) - Number(m[1]), line: l.trim() };
  }
  // 兜底：按 [OK]/[FAIL] 或行首 PASS/FAIL 计数（有些套件不打汇总行）
  let okN = 0, failN = 0;
  for (const l of lines) {
    if (/^\s*\[OK\]|^\s*PASS\b/.test(l)) okN++;
    else if (/^\s*\[FAIL\]|^\s*FAIL\b/.test(l)) failN++;
  }
  if (okN + failN > 0) return { pass: okN, fail: failN, line: `(按逐项统计) ${okN} 通过 / ${failN} 失败` };
  return null;
}

const results = [];
// ⚠️ 本机沙箱下 `spawnSync(<node.exe>)` 一律返回 EBUSY（子进程创建被 broker 拦），
//    但**异步 spawn** 是好的。所以这里全部用异步 spawn + Promise 包一层。
function runChild(script, timeoutMs) {
  return new Promise((resolve) => {
    const env = { ...process.env, NODE_PATH, PJ_UI_DIR: process.env.PJ_UI_DIR || ENV_ONLY.UI_DIR };
    delete env.NODE_OPTIONS;
    const child = spawn(NODE, [script], { cwd: SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (e) { } }, timeoutMs);
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => out += d);
    child.on('error', e => { clearTimeout(timer); resolve({ out: out + '\n[spawn error] ' + e.message, status: null, spawnError: e.message, timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ out, status: code, timedOut }); });
  });
}

async function runOne(script, name, note) {
  const base = path.basename(script, '.js');
  const outFile = path.join(OUT, base + '.log');
  process.stdout.write(`\n>>> ${name} (${base}) ${note ? '[' + note + ']' : ''} ... `);
  const t0 = Date.now();
  const r = await runChild(script, 300000);
  const secs = Math.round((Date.now() - t0) / 1000);
  const out = r.out || '';
  fs.writeFileSync(outFile, out);
  const sum = parseSummary(out);
  const status = r.status;
  let verdict;
  if (r.timedOut) verdict = 'TIMEOUT';
  else if (r.spawnError) verdict = 'SPAWNERR';
  else if (!sum) verdict = status === 0 ? 'NO-SUMMARY' : `EXIT${status}`;
  // 先按汇总行定性（红了几项一眼可见），再补一条 fail-closed：
  // --ci 下「汇总行全绿但进程退出码非 0」也算红 —— 套件常在收尾/清理阶段崩，
  // 只看汇总行会漏掉。
  else if (sum.fail > 0) verdict = `FAIL(${sum.fail})`;
  else if (CI_MODE && status !== 0) verdict = `EXIT${status}`;
  else verdict = 'PASS';
  results.push({ name, base, verdict, sum, secs, status, outFile, note });
  console.log(`${verdict}  ${secs}s  ${sum ? sum.line : '(未识别到汇总行)'}`);
  if (r.spawnError) console.log('     spawn error: ' + r.spawnError);
  // 套件直接崩了（没汇总行 + 非 0 退出 / 超时）：必须把报错首几行打出来。
  // 只看到一个 EXIT1 是查不出原因的 —— 2026-09-29 迁目录时就因此踩过
  // （wecom 子目录里 require('./_env') 层级写错，3 套静默崩溃）。
  if (verdict === 'SPAWNERR' || verdict === 'TIMEOUT' || verdict.startsWith('EXIT')) {
    out.split('\n').filter(l => l.trim()).slice(0, 6)
      .forEach(l => console.log('     | ' + l.trim().slice(0, 170)));
  }
  if (sum && sum.fail > 0) {
    const bad = out.split('\n').filter(l => /🔴|✗|\[FAIL\]/.test(l)).slice(0, 8);
    bad.forEach(b => console.log('     ' + b.trim().slice(0, 160)));
  }
}

function selectSuites() {
  if (!suiteFilters.length) {
    return SUITES.filter(([script, name]) => !only || script.includes(only) || name.includes(only));
  }
  const picked = [];
  const missed = [];
  for (const f of suiteFilters) {
    const hit = SUITES.filter(([script, name]) =>
      path.basename(script, '.js') === f || name === f);
    if (!hit.length) missed.push(f);
    picked.push(...hit);
  }
  // fail-closed：点名了却一个都没匹配上，绝大多数是名字拼错/套件被改名。
  // 若静默跳过，闸门会「跑了 0 套 ⇒ 无红灯 ⇒ 绿」，这正是最危险的假绿。
  if (missed.length) {
    console.error(`\n🔴 --suite 未匹配到任何套件：${missed.join(', ')}`);
    console.error('   已存在的套件名请跑 `node tools/verify/run_all_suites.js --list` 查看。');
    process.exit(2);
  }
  // 去重（同一套件被 --suite 与中文名各点一次时）
  return [...new Map(picked.map(s => [s[0], s])).values()];
}

(async () => {
  if (process.argv.includes('--list')) {
    for (const [script, name, note] of SUITES) {
      console.log(`${path.basename(script, '.js').padEnd(42)} ${name}${note ? '   # ' + note : ''}`);
    }
    console.log(`\n共 ${SUITES.length} 套`);
    return;
  }

  const selected = selectSuites();
  for (const [script, name, note] of selected) {
    if (!fs.existsSync(script)) {
      if (CI_MODE || suiteFilters.length) {
        console.error(`\n🔴 套件文件不存在（fail-closed）：${path.relative(REPO, script)}`);
        process.exitCode = 1;
        continue;
      }
      console.log(`\n>>> 跳过（文件不存在）: ${script}`);
      continue;
    }
    await runOne(script, name, note);
  }

  console.log('\n================ 汇总 ================');
  const pad = (s, n) => String(s).padEnd(n, ' ');
  for (const r of results) {
    console.log(`${pad(r.verdict, 10)} ${pad(r.name, 22)} ${String(r.secs).padStart(4)}s  ${r.sum ? `${r.sum.pass} 通过` : ''}${r.note ? '   # ' + r.note : ''}`);
  }
  const okc = results.filter(r => r.verdict === 'PASS').length;
  const bad = results.filter(r => r.verdict !== 'PASS' && r.verdict !== 'NO-SUMMARY');
  console.log(`\n套件：${okc}/${results.length} 全绿；有红灯的：${bad.length ? bad.map(b => b.name + '(' + b.verdict + ')').join(', ') : '无'}`);
  const totalItems = results.reduce((a, r) => a + (r.sum ? r.sum.pass + r.sum.fail : 0), 0);
  console.log(`项数合计：${totalItems}`);

  // ---- --ci 判定：只看「有没有红灯」与「有没有真的跑」----
  // 这两件事必须计入退出码，否则 CI 会在一片红里报绿。
  if (CI_MODE) {
    if (!results.length) {
      console.log('\n🔴 CI 判定：没有运行任何套件 —— 退出码 1（筛条件是否写错）');
      process.exitCode = 1;
    } else if (bad.length) {
      console.log(`\n🔴 CI 判定：${bad.length} 套红灯（${bad.map(b => b.verdict).join(', ')}）—— 退出码 1`);
      process.exitCode = 1;
    } else {
      console.log(`\n✅ CI 判定：${okc}/${results.length} 套全绿 —— 退出码 0`);
    }
  }

  // ---- 文档一致性绊线：README 声明的套数必须与实际相符 ----
  // 为什么设：这套数字已漂过多次（42/778 → 56/1220 → 57/1266 → 83/1861 …），靠人记必漏。
  // ⚠️ 2026-11-12 改口径：**项数不再写死**。
  //    每加一条断言项数就变，本会话已经手工追了四次；而项数本来也只是"跑一次才知道"的值。
  //    ⇒ 文档只声明套数（`83 套`），绊线只校验套数；项数如果还写着就只告警、不判死。
  //    这既保留了"加/删套件必须同步文档"的约束，又去掉了反复漂移的根源（CS-13）。
  // ⚠️ 只在全量跑时检查：--only / --suite 的部分运行数字天然对不上。
  if (!only && !suiteFilters.length) {
    // docs/workflow.md 也一起查：它此前写「81 套」写了两批都没人发现（不在绊线里 = 不会漂红）。
    const docs = [
      path.join(REPO, 'README.md'),
      path.join(V, 'README.md'),
      path.join(REPO, 'docs/workflow.md'),
    ];
    const rxSuite = /(\d+)\s*套/;
    const rxPair = /(\d+)\s*套\s*\/\s*约?\s*(\d+)\s*项/;
    let docBad = 0;
    for (const f of docs) {
      if (!fs.existsSync(f)) continue;
      const txt = fs.readFileSync(f, 'utf-8');
      const m = rxSuite.exec(txt);
      if (!m) { console.log(`⚠️ 文档声明：${path.relative(REPO, f)} 里找不到「N 套」声明行（已跳过）`); continue; }
      const rel = path.relative(REPO, f);
      if (Number(m[1]) !== SUITES.length) {
        docBad++;
        console.log(`🔴 文档声明不符：${rel} 写「${m[1]} 套」，实际 ${SUITES.length} 套 —— 请同步`);
      }
      const p = rxPair.exec(txt);
      if (p && Number(p[2]) !== totalItems) {
        console.log(`⚠️ 文档项数：${rel} 写「${p[2]} 项」，本次实际 ${totalItems} 项（项数会随断言增加，建议删掉）`);
      }
    }
    if (docBad) process.exitCode = 1;
  }
})();
