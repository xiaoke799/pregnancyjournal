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
  // 自定义推送出口（可多条 API，2026-12-22）：模板渲染 / 成功判据 / SSRF / 多出口并存
  [path.join(WECOM, 'test_custom_push.js'), '自定义推送出口', ''],
  // e2e_push_real_server 不自包含（要外部先起 smoke 服务），单独在最后手跑
  // ---- 导出 / 兼容 / 媒体 ----
  [path.join(UP, 'e2e_export_dir.js'), '导出到指定目录', ''],
  // 导出落点的「当前用户能不能写」（2026-12-11）：官方 FAQ 要求写之前按当前 uid 查 ACL，
  // 但那条分支只在 fnOS 上有 open API 才走得到 ⇒ 判定抽成纯函数，这里直接测三条分支。
  [path.join(UP, 'verify_export_write_gate.js'), '导出落点写权限闸(ACL/降级)', ''],
  [path.join(UP, 'e2e_restore_dirs.js'), '恢复目录分流', '约 95 秒'],
  // 恢复到「备份里这张表是空的」与「老备份没这张表」必须分开（审计 P1-2，2026-12-11）：
  // 前者要清空、后者要保留；混成一件会造出悬空行，而「恢复成功」的提示照旧。
  [path.join(UP, 'e2e_restore_empty_vs_missing.js'), '恢复空表与缺表分流', ''],
  [path.join(UP, 'e2e_restore_partial_fail.js'), '恢复失败可见性与体积上限', ''],
  [path.join(UP, 'e2e_checkup_migration.js'), '产检老用户迁移', ''],
  [path.join(UP, 'verify_checkup_frontend_patch.js'), '产检前端补丁', 'S2 已知常红'],
  [path.join(UP, 'verify_checkup_sorting.js'), '产检列表排序', ''],
  // 序号不是身份：排期 16→15 条后 [cs_00X] 前移，完成状态会挂到邻居项目（F4，2026-12-10）
  [path.join(UP, 'verify_checkup_identity.js'), '产检完成身份判定', ''],
  // 排期数据口径（2026-12-21）：cs_004 说明写「最佳时间22-26周」而条目周窗是 20-24 周；
  // 本套守排期 json 的结构 / 周窗自洽 / description 里的「X-Y周」必须落在本条周窗内
  [path.join(UP, 'verify_checkup_schedule_data.js'), '产检排期数据口径', ''],
  // 记录单 OCR（2026-12-23）：NAS 本地识别（onnxruntime-web WASM + PP-OCRv4 模型），
  // 真 server + 真 OCR 子进程：识别/缓存/force/落库/PDF 与格式不支持口径/并发合并/老库补列
  [path.join(UP, 'verify_report_ocr.js'), '记录单 OCR（本地识别）', '约 45 秒'],
  // 记录单 OCR 结构化抽取（2026-12-25）：纯函数单测，防「血红蛋白/RDW-SD 误成脐动脉 S/D」等价误命中
  [path.join(UP, 'verify_ocr_fields.js'), 'OCR 结构化字段抽取', '约 1 秒'],
  [path.join(UP, 'e2e_backup_field_coverage.js'), '备份字段覆盖', ''],
  [path.join(UP, 'verify_backup_schema_coverage.js'), '备份表结构覆盖核对', ''],
  [path.join(UP, 'e2e_backup_all_fields.js'), '备份全字段往返', ''],
  [path.join(UP, 'e2e_restore_db_file.js'), '整库恢复', '约 31 秒'],
  [path.join(UP, 'verify_record_entrypoints.js'), '记录类入口', ''],
  [path.join(UP, 'verify_record_page_functions.js'), '记录页全功能', ''],
  [path.join(UP, 'shot_record_quickmodals.js'), '快捷小弹窗风格一致', '约 60 秒·需无头浏览器'],
  // 记录备注按项隔离 + 单项删除（2026-12-29 用户反馈）：真后端 + 真浏览器，
  // 分泌物/皮肤/孕囊备注互不串台、单选按钮横向、列表与编辑弹窗单项删除、删空清行、统计备注不串旧共享。
  [path.join(UP, 'shot_record_notes_delete.js'), '记录备注隔离与单项删除', '约 25 秒·需无头浏览器·真后端'],
  // 记录项备注「弹窗内改日期」跨日期不串台（2026-12-30）：真后端 + 真浏览器，
  // 分泌物/睡眠/爱爱旧列/自定义项改日期时备注与取值跟随目标日期、手动改过不覆盖、保存不串日期。
  [path.join(UP, 'shot_record_note_date_sync.js'), '记录备注跨日期同步', '约 25 秒·需无头浏览器·真后端'],
  [path.join(UP, 'shot_fetal_movement_click.js'), '胎动/宫缩计时点击', '约 90 秒·需无头浏览器'],
  [path.join(UP, 'shot_contraction_view_error.js'), '宫缩六场景不崩溃', '约 150 秒·需无头浏览器'],
  [path.join(UP, 'shot_all_pages_fuzz.js'), '全页面点击不崩溃', '约 200 秒·需无头浏览器'],
  [path.join(UP, 'shot_record_all_types_e2e.js'), '记录页全类型模拟', '约 120 秒·需无头浏览器'],
  [path.join(UP, 'shot_record_stats_async.js'), '记录页统计异步加载(echarts 按需)', '约 60 秒·需无头浏览器'],
  [path.join(UP, 'shot_plan_flow.js'), '计划全流程（今日/孕期/推送）', '约 120 秒·需无头浏览器'],
  // ⚠️ 兼容层自测：Edge 159 起 `--dump-dom` 取不到 stdout（LESSONS L-063），
  //    所有套件靠 _browser_shim 转 CDP 才看得见页面。这套一红 ⇒ 全部浏览器套件的结论作废。
  [path.join(UP, '_browser_shim.js'), '浏览器取DOM通道(CDP兼容层)', '约 10 秒·需无头浏览器'],
  // 相册视频封面：网格此前对视频拉整文件（实测一段 77MB），改由服务端抽首帧。
  // 这套守「没有 ffmpeg 也不能假装成功」——本机没 ffmpeg 时真实抽帧那条会标未执行。
  [path.join(UP, 'verify_video_poster.js'), '相册视频封面(抽首帧)', '约 5 秒·无 ffmpeg 则真实抽帧未执行'],
  // 相册「从 NAS 导入」（2026-12-25 用户反馈）：/photos/nas/browse + /photos/from-nas，
  // 守路径白名单/软链越界/类型与大小校验/去重/HEIC/视频/删除引用计数与前端接线。
  [path.join(UP, 'verify_photo_nas_import.js'), '相册从 NAS 导入', '约 2 秒·真后端临时库'],
  // 独立 Web 访问（0.0.41）：公网反代支持 + 家庭访问密码 + 免责声明 + 权限矩阵 / CSRF / 限流 / HTTPS / 恢复失效 / PWA
  [path.join(UP, 'verify_web_access.js'), 'Web 访问鉴权与公网安全', '约 25 秒·真 server 临时库'],
  // 用户反馈三件事（2026-12-11，0.0.38 送审前修）：产检切图误删 + 落盘名可读 / 相册多选与自定义标签 / 日记图片限尺寸。
  [path.join(UP, 'verify_user_feedback_038.js'), '用户反馈三修(产检·相册·日记)', '约 1 秒'],
  // 产后（2026-12-11）：routes/postpartum.js 的读写/校验/白名单，含删除幂等与非法日期反例。
  // ⚠️ 只在 rules.js 登记了规则、忘了在这里登记套件 ⇒ 闸门会「未匹配到任何套件」判红（2026-12-11 巡检抓到）。
  [path.join(UP, 'verify_postpartum.js'), '产后记录', '约 3 秒'],
  // 依赖裁剪（2026-12-11）：包大 90% 由 node_modules 决定（app.tgz 49.88 MB 里 48.47 MB 是依赖，
  // ui 只有 2.73 MB）。裁剪把 app.tgz 压到 7.97 MB（-48.2%），但这条收益**一次 npm install
  // 就可能被冲掉**，而六步打包验证只查"文件在不在"、不查"体积对不对" ⇒ 必须有独立护栏。
  // 32 项：接线（build.ps1 失败必须 throw）+ 真跑 dry-run 与冒烟（未裁状态 15/15）+ 2 条反例。
  [path.join(UP, 'verify_prune_node_modules.js'), '依赖裁剪(包体积)', '约 10 秒'],
  // 真机核查工具自身的护栏（不联网）：九页清单 / 判据 selftest / some→every 反例
  [path.join(UP, 'verify_device_audit.js'), '真机核查工具自身', '约 3 秒'],
  // CSP 响应头 + 入口/静态 HTML 无内联脚本（2026-12-25 真机事故回归：strict CSP 拦掉 pair.html 内联脚本 → 配对码不显示）
  [path.join(UP, 'verify_csp_header.js'), 'CSP 响应头与静态页无内联脚本', '约 1 秒'],
  // 首页「宝宝成长曲线」依赖的逐周发育数据：文件曾在 v0.0.10 删 Python 后端时一起丢掉，
  // 页面照样 200、接口全 code:0，只是整段静默不显示（2026-12-09 真机抓到）。
  [path.join(UP, 'verify_fetal_dev_data.js'), '胎儿逐周发育数据', '约 1 秒'],
  // 食材安全库（2026-12-22，P3-63）：food_safety_v3.json 13 分类 1128 条驱动「能不能吃」卡片 / 食材搜索 /
  // 食谱 avoid 过滤，此前没有任何数据口径套件；本套守结构 / 元数据等级定义 / 计数 / 自洽 / 事实锚点 / 读取端耦合。
  [path.join(UP, 'verify_food_safety_data.js'), '食材安全库数据口径', '约 1 秒'],
  // 推荐食谱（2026-12-22，P3-66）：recipes.json 110 道驱动饮食页三餐推荐与 /diet/recipes、/diet/spin 的阶段过滤，
  // 此前没有任何数据口径套件；本套守结构 / 周窗×阶段可达 / 文案不得提到配料表里没有的孕期慎用食材 / 事实锚点 / 读取端耦合。
  [path.join(UP, 'verify_recipes_data.js'), '推荐食谱数据口径', '约 1 秒'],
  // 视图挂载不许写业务数据（2026-12-08 真机抓到「点开宫缩计时就多一条空会话」）
  [path.join(UP, 'verify_view_no_side_effect.js'), '视图挂载无副作用', ''],
  [path.join(UP, 'e2e_video_backup.js'), '相册视频备份', ''],
  [path.join(UP, 'e2e_push_config_backup.js'), '推送配置进备份', '约 40 秒'],
  // 定时全量备份（2026-12-23）：用户「硬盘坏了，修回来 app 起不来」→ 定时把完整备份写到指定目录。
  // 守配置落盘与非法拒绝 / 到点幂等 / 只裁 backup_sched_* 不碰手动 / 失败不阻断 / 同盘体检 / 进备份列表 + 带 backup_schedule.json。
  [path.join(UP, 'e2e_backup_schedule.js'), '定时全量备份', '约 25 秒'],
  [path.join(UP, 'e2e_export_mobile.js'), '导出手机端', ''],
  [path.join(UP, 'e2e_heic.js'), 'HEIC 转换链路', ''],
  // 上传内容去重（2026-12-10）：同一条视频被传 5 次就是盘上 5 份 78 MB，备份单份 380 MB。
  // 这套 e2e 同时钉住「删除共享文件不能连坐」与「索引失效要自愈」，含 3 条源码形态断言。
  [path.join(UP, 'e2e_media_dedup.js'), '上传内容去重(共享删除保护)', '约 15 秒'],
  [path.join(UP, 'e2e_media_backfill.js'), '媒体补齐', ''],
  [path.join(UP, 'test_image_thumb.js'), '缩略图生成', ''],
  // 解码进程边界（2026-12-11）：12MP 原图在主进程解码把 RSS 顶到 326MB 且 GC 不回落，
  // 用户反馈的「运行久了 300M+」就是这个。判据看子进程 runs 与主进程 RSS 双轨；
  // 非 Linux 采不到子进程峰值，那条记 SKIP（不假绿也不假红）。
  [path.join(UP, 'probe_media_watermark.js'), '媒体解码进程边界(主进程水位/子进程隔离)', '约 60 秒·需真起服务'],
  [path.join(UP, 'e2e_migrate_27_29.js'), '27→29 升级迁移', ''],
  [path.join(UP, 'e2e_album_pdf.js'), '相册 PDF', ''],
  // 按孕周分册（2026-12-06）：_buildAlbumPdf 逐本生成 → 落临时文件 → archiver 流式读，
  // 峰值锚在单本周册；check=1 预检只 stat。含补零 / 分组 / 无效孕周兜底的真 ZIP 解包核验。
  [path.join(UP, 'e2e_album_weekly_zip.js'), '相册按孕周分册(ZIP)', ''],
  // 检查单按孕周分册（2026-12-06）：与相册共用归档口径，但每册要重跑 _ckPlanBook 规划目录页码，
  // 并用 _mergeCheckupParts 的 outStream 落临时文件。含真 ZIP 解包 + 每册 pdf-lib 重新打开核验。
  [path.join(UP, 'e2e_checkup_weekly_zip.js'), '检查单按孕周分册(ZIP)', ''],
  // WebSocket 硬化（2026-12-06）：upgrade / message 两条不经过 Express 的输入通道，
  // 同步抛错会打进 server.js 的 uncaughtException → process.exit(1)。真子进程复现三种打法。
  [path.join(UP, 'probe_websocket_hardening.js'), 'WebSocket硬化(崩溃/泄漏)', ''],
  // 长任务超时口径（2026-12-06，2026-12-11 随 CGI 下线修订）：分册导出实测 250s，axios 默认 30s 会先放弃。
  // 数值真解析 + 逐条反例 + 心跳真起 express + 「包里不得再有 CGI 入口」的反向断言。
  [path.join(UP, 'probe_long_task_timeouts.js'), '长任务超时口径(前端/心跳)', ''],
  // 分册导出断连收手（2026-12-06）：只 cleanup 不置 aborted，客户端取消后服务端仍逐本生成；
  // 真子进程 + preload 计数实际开了几本册，反例下会留下「流已销毁」ERROR 日志。
  [path.join(UP, 'probe_export_abort.js'), '分册导出断连收手(资源)', ''],
  // 诊断分档（2026-12-07）：/storage-info 的 diag 含环境指纹，原先任何已登录成员都能拿。
  // fnos 真服务三种身份，断言落在响应体上（不是只看代码长什么样）。
  [path.join(UP, 'probe_storage_info_diag.js'), '存储诊断分档(环境指纹)', ''],
  // message 脱敏误伤（2026-12-08）：出口脱敏把带绝对路径的**业务引导**整句换成
  // 「操作失败，请稍后重试」。尺子直接取 server.js 的 SENSITIVE_MSG_RE 原文，
  // 静态扫全部 message 字面量 + 三个接口真链路。
  [path.join(UP, 'probe_user_msg_paths.js'), '业务文案不被脱敏吃掉', ''],
  // 网关鉴权失效（2026-12-08）：网关会话过期回 200 + 纯文本 `invalid token`，
  // 拦截器当成功 ⇒ 九页全显示「暂无数据」，用户以为数据丢了。
  [path.join(UP, 'probe_gateway_auth_response.js'), '登录失效不静默为空', ''],
  // 备份列表/「最新一份」（2026-12-08）：列表 size 恒为 4KB（stat 的是目录）；
  // restore-latest 按目录 mtime 挑最新 ⇒ 旧备份 cp 进来就被当成最新，静默覆盖当前数据。
  [path.join(UP, 'probe_backup_listing.js'), '备份体积与最新一份口径', ''],
  [path.join(UP, 'e2e_diary_image.js'), '日记插图', ''],
  [path.join(UP, 'e2e_checkup_upload.js'), '产检报告上传', ''],
  [path.join(UP, 'verify_checkup_reports_pdf.js'), '检查单 PDF 合集', ''],
  [path.join(UP, 'verify_checkup_report_view.js'), '检查单存储与查看', ''],
  [path.join(UP, 'verify_checkup_keepsake.js'), '孕期纪念册与原始文件包', ''],
  [path.join(UP, 'verify_pdf_export_quality.js'), 'PDF 导出富文本/字体/防溢出', ''],
  // 2026-12-30 用户反馈「相册/日记导出图片扭曲」：彩色 JPEG 变 DeviceGray（pdfkit 0.19.0 读错 SOF 字节）
  // + EXIF 竖拍图版面框用原始宽高被拉扁（真后端导出，读 PDF 的 ColorSpace 与绘制框）。
  [path.join(UP, 'verify_pdf_image_color.js'), 'PDF 插图颜色与 EXIF 方向', ''],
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
  // ---- 2026-12-20 新增：naive-ui 按需主题 ----
  // 官方 lightTheme/darkTheme 是含全部 89 个组件的单一对象，tree-shaking 拆不开
  // ⇒ 未用组件（Calendar/Carousel/Tree/Mention/Upload…）的主题全被下载。
  // 本项目改为按需组装，清单由 tools/build/gen_naive_theme.js 从
  // 「真实用到的组件 + peers 闭包」推导。
  // ⚠️ 必须守：漏一个组件或一个 peer ⇒ 该控件在深色模式下**静默回退成亮色**
  //    （naive-ui 找不到 theme 就用组件自带默认主题，不报错、控制台无提示）。
  //    这类故障肉眼看代码发现不了，只能机器钉。
  [path.join(UP, 'verify_naive_theme.js'), 'naive-ui 按需主题(不漏组件/不漏peer/深色不退化)', ''],
  // ---- 2026-12-20 新增：图表库不在首屏静态依赖链 ----
  // ECharts+zrender 实测 505 KB raw / 170 KB gzip，是本项目最大的单个依赖。
  // 首页之前静态 import 它 ⇒ 成长曲线被 v-if 挡住时也照下不误。
  // 静态依赖链体检（产物形态：静态 import 是 `from"./x.js"`，动态 import 是 `import("./x.js")`）。
  // ⚠️ 只证明「没被静态拉进去」，**不证明「点开能画出来」** —— 后者由真浏览器套件
  //    shot_record_stats_async 负责，两者互补。
  [path.join(UP, 'verify_chart_lazy_loading.js'), '图表库按需加载(不在首屏静态依赖链)', ''],
  // ---- 2026-12-20 新增：可增删列表的 key 稳定性 ----
  // 用数组下标当 :key，在列表**中间删除**时会让 Vue 复用被删项的 DOM，
  // n-input / n-select 的焦点、光标、下拉展开态会串到隔壁那一行。
  // 只在真机上点几下才看得见 ⇒ 必须静态钉。
  [path.join(UP, 'verify_stable_list_keys.js'), '可增删列表key稳定性(不许下标当key)', ''],
  // ---- 2026-12-20 新增：在途红灯基线的纪律 ----
  // 基线是为了「并行会话在途红灯不拦下不相关的提交」，但它同时是个危险机制 ——
  // 放行清单随手扩大 ⇒ 门禁形同虚设。这套钉住：必须入库 / 必须有截止日 /
  // 过期自动失效 / 逐套件放行 / 套件名不许写错。
  [path.join(UP, 'verify_inflight_baseline.js'), '在途红灯基线纪律(不变成万能放行)', ''],
  // ---- 2026-12-20 新增：状态块接线 + 三态互斥 ----
  // 「加载中 / 真的没有 / 加载失败」三态必须严格分开：
  //   把「没加载出来」显示成「没数据」⇒ 用户以为记录丢了（P2-12 那类静默失败）。
  // 顺带钉住「抽了共享组件但页面没接上」这种假绿（铁律④）。
  [path.join(UP, 'verify_state_block.js'), '状态块接线+三态互斥(加载≠空≠失败)', ''],
  // ---- 2026-09-30 新增：胎动/宫缩 会话 ↔ 记录页 ↔ 统计 联动 ----
  // 用户口径：「首页能记录，记录页要全部记录，统计里只统计今天最高的一个值做曲线」。
  // ⚠️ 这套是**真后端**（不起浏览器）：验写回口径、单位换算（秒/分差 60 倍）、
  //    「空会话不得把用户手填值清零」、统计「每天取次数最高的那一次」。
  [path.join(UP, 'e2e_session_rollup.js'), '胎动/宫缩会话写回与统计口径', ''],
  // ---- 2026-12-09 新增：待产清单（第 9 页的全部交互，此前零自动化覆盖）----
  // `/checklists/ensure-defaults` 与 `/checklists/items/:id` 在 tools/verify 里查不到任何引用；
  // 真机上只被手工点过。分母重复插入 / 勾选不幂等 / 删整套留孤儿条目，三种故障都只在页面上"看起来像卡了"。
  [path.join(UP, 'verify_checklist_progress.js'), '待产清单勾选/进度/级联删除', ''],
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
  // 静默失败专项（2026-12-11）：本仓库最贵的一类缺陷不是报错，而是「少做了一件事还报成功」。
  // 四条各配反例自检：①cmd/main 日志轮转按来源换算（旧写法把 100KB 当成 100MB 天天轮转）
  // ②升级/卸载/配置钩子日志不写 info.log（写进去就会被启动时的 5MB 轮转顶走，事后查无此行）
  // ③备份读表失败必须失败，只有「表不存在」降级 0 行 ④queryOne/queryAll 的 free 进 finally。
  [path.join(V, 'verify_silent_failures.js'), '静默失败(日志轮转单位/钩子落点/读表吞错/free)', ''],
  // 护栏脚本自身的纪律（L-016/017/026/029）：bash 真源、跨平台路径归一、
  // 总控退出码、同步子进程 fail-closed、结果断言配对。8 条规则各带反例。
  // ⚠️ 其中 R4（汇总后 process.exit）是**增量规则**：全量跑时显式跳过并计数，
  //    pre-commit 带 --staged 才拦新增。存量 26 处多是要硬退出杀后台的 e2e，不能一刀切。
  [path.join(UP, 'verify_harness_discipline.js'), '护栏脚本自身纪律', ''],
  // 规则表自身的覆盖（审计 P1-3，2026-12-11）：middleware/services 下 19 个生产文件
  // 曾被任何规则漏掉，gate 显示「未匹配到规则」——等于告诉改鉴权的人「不用跑」。
  [path.join(UP, 'verify_rule_coverage.js'), '闸门规则覆盖率', ''],
  // 设备巡检脚本的纪律（L-081）：真机巡检用的 shell 脚本过去只活在作者机器上、不在仓库。
  // 现在 round_check / install_pkg / clean_tmp 入库并由这套静态盯住：日志等级扫描必须 -F
  // （`[ERROR]` 当字符类会假报上万条）、备份旧安装必须 mv 不能 rm（rm 等于毁掉回滚路径）、
  // 清理脚本不许删 @appshare 的用户备份、不许硬编码「保留哪一份」的时间戳。每条规则配内存反例。
  [path.join(UP, 'verify_device_harness.js'), '设备巡检脚本纪律', '约 1 秒'],
  // 产物新鲜度必须按内容哈希判（P2-17）：只比 mtime 时，源码被 touch 也判红，
  // 假红能把打包挡住；而「真改了没重建」与「只 touch」分不开。这套钉构建戳的写入/读取/回退三条路径。
  [path.join(UP, 'verify_artifact_stamp.js'), '产物构建戳纪律', '约 1 秒'],
  // ---- 2026-12-13 新增：手机端增量同步（数据合并）----
  // 手机离线记录 → 联网回传的整条链路：通道开关（默认关、缺同意 1003）、配对换令牌、
  // op_id 幂等、base 不符转冲突且**不覆盖**、删除留痕（tombstone）与写回后清痕、
  // 冲突结案、级联删除留痕、凭据表拒收、单批上限。
  // 这些故障都不崩，只是"错得很像正常"（重复记录 / 静默覆盖 / 删了又复活），
  // 所以必须真进程 + 真请求验一遍。⚠️ 自己在临时目录起服务，别和本机跑着的应用抢数据。
  [path.join(UP, 'verify_sync_merge.js'), '手机端增量同步/删除/冲突', '约 20 秒'],
  // device-guard 直接单测（2026-12-21）：HTTP 层动不了时钟，封禁到期解封 / 5 分钟滑动窗口 /
  // 解封后重新计数 / 容量上限淘汰 / recent_blocks 降序截断 / succeed 不清封禁 只有拉出模块本身才验得到。
  [path.join(UP, 'verify_device_guard.js'), '设备失败限流封禁(device-guard)', '约 0.2 秒'],
  // device-sign 直接单测（2026-12-21）：HTTP 层拨不动时钟、也看不到 nonce 表内部，
  // ±300 秒时间窗边界 / nonce TTL 边界 / 签名错不占去重表 / multipart 摘要 / 落盘格式 /
  // 重启重载 / 内存表淘汰 / `.sign-nonce` 超 COMPACT_AT 行触发原子整理（P3-30）只有拉出模块才验得到。
  [path.join(UP, 'verify_device_sign.js'), '设备请求签名与 nonce 存储(device-sign)', '约 0.5 秒'],
  // ---- 模板 / 渲染 / 可读性 ----
  // ⚠️ 这三套此前**一直没进 runner**：记忆里写着「新增路由必须同步 verify_render.js」
  //    「改模板跑 verify_render.js」，但没人跑 ⇒ 约定形同虚设，脚本在旁边烂掉也不知道。
  //    verify_render / verify_template_vars 不打「N 通过 / M 失败」汇总行（只打结论行），
  //    在汇总表里会显示 NO-SUMMARY；但它们**失败时 exit 1**（verdict=EXIT1 会计入红灯），
  //    所以仍然有牙，只是不贡献项数。
  [path.join(UP, 'verify_render.js'), '15 页渲染(改模板必跑)', ''],
  [path.join(UP, 'verify_template_vars.js'), '模板变量引用(防 Undefined)', ''],
  [path.join(UP, 'verify_readability.js'), '文案可读性', ''],
  // week_range 的「周」单位（2026-12-10 F7 二次拼周 / F8 裸区间丢单位）。
  // 不靠 grep：把 DashboardView.vue 里的 weekText 本体抽出来真跑，模板/注释怎么改都不影响判据。
  [path.join(UP, 'verify_week_text.js'), '周区间单位（weekText 纯函数）', '约 0.3 秒'],
  // 推送数据源四表的改动影响面（记忆：动 pregnancy/schedule_dates/custom_checkup/reminder 前必跑）
  [path.join(UP, 'probe_push_schedule_impact.js'), '推送排期数据源影响面', ''],
  // 铁律 #28：saveDb()(同步) 与 saveDbAsync() 不可混 —— 异步落盘不能把内存快照盖回去
  [path.join(UP, 'probe_async_save_race.js'), '异步落盘不盖回旧快照', ''],
  // 内存（2026-12-12 巡检）：export.js 顶层 require pdfkit/pdf-lib/archiver ≈ +24MB 常驻，
  // 改惰加载后由本套件守住「顶层不得再 require + 加载后 cache 里不得出现」。
  [path.join(UP, 'probe_export_lazy_requires.js'), '导出重依赖懒加载', ''],
  // ---- 路径安全 ----
  [path.join(UP, 'verify_path_traversal.js'), '路径穿越', ''],
  [path.join(UP, 'verify_path_guard.js'), '路径锚定与白名单', '上线前检查修复回归'],
  [path.join(UP, 'verify_db_persist.js'), '落盘验证', ''],
  // 结构版本（2026-12-05）：`PRAGMA user_version` 读写、降级安装检测、迁移失败不写版本。
  // 动态部分真跑 initDb（老库/新库/全新库三场景），并用「摘掉写版本语句」做反例自检。
  [path.join(UP, 'probe_schema_version.js'), '数据库结构版本', ''],
  // 数据安全加固（2026-12-05）：fsync / 每日自动备份 / 单实例锁（真双进程）。
  [path.join(UP, 'probe_data_safety.js'), '数据安全(落盘/备份/单实例/恢复码闸门)', '约 12 秒'],
  // 路由加载失败（2026-12-07）：路由是逐个 try/catch 挂载的，一个语法错只让
  // 那一整块功能消失、进程照常 200。这条把「坏一个路由」真跑出来：health 必须 degraded。
  [path.join(UP, 'probe_route_load_fail.js'), '路由加载失败不静默(health degraded)', '约 15 秒'],
  // 数据目录权限（2026-12-07）：`normalizeDataPerms` 在 Windows 上一直 early-return，
  // 等于从未被验证过。这条真建目录树、真 chmod、真读回 stat.mode；本机自动转交 WSL 跑，
  // 没有 WSL 时打印 SKIP 并 exit 0（不阻塞）。断言含「根目录也要 0700」与 partial marker。
  [path.join(UP, 'probe_data_perms.js'), '数据目录权限(0700/0600 真读回)', '需 WSL，无则 SKIP'],
  // 边界条件与逻辑漏洞（2026-12-06）：分页夹取 / 会话结束幂等 / 孕周 NaN 与 DST。
  [path.join(UP, 'probe_boundary_conditions.js'), '边界条件(分页/会话/孕周)', ''],
  // 日记 v-html 的 HTML 净化（2026-12-06）：黑名单正则可被无引号 onerror 绕过，改 DOMPurify 白名单。
  [path.join(UP, 'probe_xss_sanitize.js'), 'XSS 净化(日记 v-html)', '需 frontend/node_modules 的 jsdom'],
  // 并发写串行化（2026-12-06）：sql.js 单连接 + await db.run 让出 microtask ⇒
  // 快速连点「记录胎动」时后一个请求会把前一个未提交的事务一起回滚。
  // 含确定性交错负向对照 + 真实 HTTP 并发打点（12 胎动 / 8 宫缩 / 6 打卡）。
  [path.join(UP, 'probe_write_serialization.js'), '并发写串行化(事务/连点)', ''],
  // D1 修复（2026-10-15）：run()/commitTransaction() 后 markDirty ⇒ setImmediate 合并落盘。
  // 含真·SIGKILL 硬杀场景 + 删掉 markDirty 的反例自检（证明不是恒绿）。
  [path.join(UP, 'verify_write_persist.js'), '写入即时落盘(D1/硬杀不丢)', ''],
  // ====================================================================
  // 2026-09-28 v0.0.31 十九项修复的专用探针（t9 / t11–t18）。
  // ⚠️ 这一段此前**漏收**过：探针写好了、人肉跑过，但没进 runner ⇒ 下轮改动时
  //    这些修复没有任何回归护栏。补进来的口径是「能打出 `N 通过 / M 失败` 汇总行」；
  //    t1–t8/t10（t1_sqljs_semantics、t2/t4/t5/t7/t8、t10_probe_choice）是**诊断型**探针，
  //    只打印对照表、没有断言与汇总行，收进来只会得到 NO-SUMMARY 的噪声，故有意不收。
  // 注：t17（CGI 请求体转发）已随 app/ui/index.cgi 下线删除，编号留空不复用，
  //     免得日志里 t17 指的是另一套东西（详见本文件 probe_long_task_timeouts 那一段的注释）。
  // ====================================================================
  [path.join(V, 't9_verify_db_fixes.js'), 'DB修复综合(外键/索引/损坏库)', ''],
  [path.join(V, 't11_contraction_511.js'), '宫缩5-1-1(含跨午夜/历史)', ''],
  [path.join(V, 't12_reference_photo.js'), '照片目录校验（reference 部分已随接口下线移除）', ''],
  [path.join(V, 't13_error_sanitize.js'), '错误脱敏(含URL不误伤)', ''],
  [path.join(V, 't14_access_control.js'), '访问控制(日志/导出鉴权)', ''],
  [path.join(V, 'verify_admin_gate.js'), 'B2 管理操作限管理员(破坏性操作闸门)', ''],
  // 恢复码（2026-12-07）：恢复/整库导入闸门从「身份」换成「口令」——
  // 挡的是「手滑点了恢复把整库盖掉」，不是防人。套件覆盖服务实现、5 条路由的校验位置、
  // 运行期错码 403 / 对码放行 / 改码要旧码、以及前端有没有把码真的发出去。
  [path.join(V, 'verify_restore_code.js'), '恢复码(防误恢复)', ''],
  [path.join(V, 't15_crash_flush.js'), '崩溃/退出前补落盘', ''],
  [path.join(V, 't16_storage_migrate.js'), '存储迁移不落假标记', ''],
  // t17（CGI 请求体转发）随 app/ui/index.cgi 一起下线：官方 2026-12-02 移除 index.cgi 方案，
  // 本应用只有统一网关一条入口（网关直连 app.sock），没有 CGI 可测；对应契约改由
  // probe_long_task_timeouts.js 的「包内不得出现 CGI 入口」反向断言守住。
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
    // ⚠️ 必须在**子进程启动前**预加载浏览器兼容层：套件大多在文件顶部就
    //    `const { spawn } = require('child_process')` 解构了 spawn，之后再 require('./_env')
    //    打补丁已经晚了（它手里拿的是原函数）。见 _browser_shim.js / LESSONS L-063。
    if (process.env.PJ_NO_BROWSER_SHIM !== '1' && path.basename(script) !== '_browser_shim.js') {
      const shim = path.join(V, '_browser_shim.js').split(path.sep).join('/');
      env.NODE_OPTIONS = '--require=' + shim;
    }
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

/** 把一次红灯的原始输出另存一份（按时间戳命名），只保留最近 5 份 */
function preserveRedLog(base, out) {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  const keep = path.join(OUT, `${base}.log.red-${ts}`);
  try {
    fs.writeFileSync(keep, out);
    const olds = fs.readdirSync(OUT)
      .filter(f => f.startsWith(`${base}.log.red-`))
      .sort();
    while (olds.length > 5) {
      const gone = olds.shift();
      try { fs.rmSync(path.join(OUT, gone), { force: true }); } catch (e) { /* 留不下来也不该让跑批失败 */ }
    }
  } catch (e) {
    // 留档失败不许影响判定：日志写不下时 console 里那几行仍然是唯一线索
    console.log(`     ⚠️ 红灯日志留档失败: ${e.message}`);
  }
}

async function runOne(script, name, note) {
  const base = path.basename(script, '.js');
  const outFile = path.join(OUT, base + '.log');
  process.stdout.write(`\n>>> ${name} (${base}) ${note ? '[' + note + ']' : ''} ... `);
  const t0 = Date.now();
  const r = await runChild(script, 300000);
  const secs = Math.round((Date.now() - t0) / 1000);
  const out = r.out || '';
  const sum = parseSummary(out);
  const status = r.status;
  let verdict;
  if (r.timedOut) verdict = 'TIMEOUT';
  else if (r.spawnError) verdict = 'SPAWNERR';
  // 没有汇总行但退出码 0 ⇒ 按退出码判绿（PASS(no-sum)）。以前这类记 NO-SUMMARY，
  // 既不算绿也不算红，于是「111/116 全绿」看着像 5 套没跑 —— 2026-12-10 全量回归踩到，
  // 逐个单跑才发现 5 套都真跑过且 exit 0。非 0 退出仍然判红（EXITn），红不会藏。
  else if (!sum) verdict = status === 0 ? 'PASS(no-sum)' : `EXIT${status}`;
  // 先按汇总行定性（红了几项一眼可见），再补一条 fail-closed：
  // --ci 下「汇总行全绿但进程退出码非 0」也算红 —— 套件常在收尾/清理阶段崩，
  // 只看汇总行会漏掉。
  else if (sum.fail > 0) verdict = `FAIL(${sum.fail})`;
  else if (CI_MODE && status !== 0) verdict = `EXIT${status}`;
  else verdict = 'PASS';
  fs.writeFileSync(outFile, out);
  // 红灯的日志必须留档：outFile 每次跑都会整份覆盖，而「跑红一次 → 再单跑一次取证」
  // 正是最常见的调查动作 —— 单跑若是绿的，就把唯一的失败现场覆盖掉了。
  // 2026-12-08 就因此连续两次只留下「红过一次、单跑绿」，连是哪个断言都不知道。
  if (verdict !== 'PASS' && !verdict.startsWith('PASS')) preserveRedLog(base, out);
  results.push({ name, base, verdict, sum, secs, status, outFile, note });
  console.log(`${verdict}  ${secs}s  ${sum ? sum.line : '(无汇总行，按退出码判绿)'}`);
  if (r.spawnError) console.log('     spawn error: ' + r.spawnError);
  // 套件直接崩了（没汇总行 + 非 0 退出 / 超时）：必须把报错首几行打出来。
  // 只看到一个 EXIT1 是查不出原因的 —— 2026-09-29 迁目录时就因此踩过
  // （wecom 子目录里 require('./_env') 层级写错，3 套静默崩溃）。
  if (verdict === 'SPAWNERR' || verdict === 'TIMEOUT' || verdict.startsWith('EXIT')) {
    out.split('\n').filter(l => l.trim()).slice(0, 6)
      .forEach(l => console.log('     | ' + l.trim().slice(0, 170)));
  }
  if (sum && sum.fail > 0) {
    // ⚠️ 失败行的标记各家不统一：✗(U+2717)、✘(U+2718)、✖、[FAIL]、FAIL: 都出现过。
    //    2026-12-10 之前这里只认 `🔴|✗|[FAIL]`，于是 e2e-command 的 `✘` 全被吞掉 ——
    //    闸门日志里只剩「39 通过 / 2 失败」，看不到是哪两条.  结果是红了也查不动。
    const bad = out.split('\n').filter(l => /🔴|✗|✘|✖|\[FAIL\]|FAIL:/i.test(l)).slice(0, 8);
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
  const okc = results.filter(r => r.verdict.startsWith('PASS')).length;
  const bad = results.filter(r => !r.verdict.startsWith('PASS'));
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
