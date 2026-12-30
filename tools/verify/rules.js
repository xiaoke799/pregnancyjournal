/**
 * tools/verify/rules.js —— 「改了什么 → 要跑什么 / 能不能自动合」的**单一真源**
 *
 * 为什么单独抽出来（2026-11-10）：
 *   同一张表被三处要用：本地闸门（gate.js）、PR 自动审查（tools/ci/pr-review.js）、
 *   自动合并判定（tools/ci/auto-merge.js）。复制三份必然漂移 —— 这个仓库已经因为
 *   「两个平行实现」吃过多次亏（LESSONS L-004）。
 *
 * 三种规格别混：
 *   · RULES      —— 改了什么 ⇒ 该跑哪些套件（**建议**，不是门禁）
 *   · HIGH_RISK  —— 改了什么 ⇒ **必须人审 / 禁止自动合并**（硬红线）
 *   · SELF_PATH  —— 验证脚本自身，不反向触发业务套件
 */

// ---------------------------------------------------------------------------
// 一、改动 → 必跑套件
//   · suites 里的名字必须与 run_all_suites.js 的 SUITES **精确一致**（文件名去 .js）
//     拼错会被 runner 的 fail-closed 拦下（exit 2），不会静默跳过。
//   · scripts 是本目录里能直接 node 跑的单脚本（不是 SUITES 成员）。
//   · manual 是「本机才能跑、只能手工」的检查，只提示不执行。
//   · 新增规则时问一句：这条规则能不能说出「哪一类事故会因为它漏掉」。
// ---------------------------------------------------------------------------
const RULES = [
  {
    id: 'package-size',
    // 2026-12-11：包体积 90% 由 node_modules 决定（app.tgz 49.88 MB 里 48.47 MB 是依赖，
    // ui 只有 2.73 MB）。裁剪把 app.tgz 压到 7.97 MB（-48.2%）。两头都会出事：
    // 删多了 ⇒ 应用照常启动，但"导出 PDF / 上传 HEIC"整块静默失效；删少了 ⇒ 包体积静默回弹到 16 MB。
    // 而六步打包验证只查"文件在不在"，两件事它都抓不到 ⇒ 动打包脚本或裁剪规则必须跑这套。
    match: /^(build\.ps1|tools\/build\/(prune_node_modules|smoke_deps)\.js|tools\/verify\/verify_prune_node_modules\.js)$/i,
    suites: ['verify_prune_node_modules'],
    why: '裁剪剔除了 PDF/HEIC/sql.js/zip 四条运行时链的浏览器构建与开发文件；删错一个入口就是"能启动但某个功能整块没了"',
  },
  {
    id: 'artifact-stamp',
    // P2-17（2026-12-12）：产物新鲜度以前只比 mtime —— 源码被 touch（内容没变、git diff 为空）
    // 也判红，而 build.ps1 用的是同一套判据，假红能把打包挡住；反过来「真改了没重建」
    // 与「只 touch」只能靠人看 diff 才分得开。修法是构建戳（frontend/src 内容哈希）。
    // 动了构建戳的任一端（写入 / 读取 / 回退 / build 脚本）都必须跑这套。
    match: /^(build\.ps1|tools\/build\/src_hash\.js|tools\/verify\/(check_artifact_freshness|verify_artifact_stamp)\.js|frontend\/package\.json)$/i,
    suites: ['verify_artifact_stamp'],
    why: '没有构建戳或戳没接上 ⇒ 「产物是不是当前源码构建的」只能靠 mtime 猜，一边假红挡打包、一边漏放旧产物',
  },
  {
    id: 'csp',
    // 2026-12-25 真机事故：CSP script-src 'self' 下 pair.html 仍留着内联 <script>，
    // 浏览器整段拦截 → 生成配对码按钮不工作、配对码不显示。改 server.js 的安全头、
    // 入口 index.html 或 frontend/public 下静态页（pair.html/pair.js）都必须跑这套。
    match: /^(app\/server\/node\/server\.js|frontend\/index\.html|frontend\/public\/[^/]+\.(html|js)|tools\/verify\/verify_csp_header\.js)$/i,
    suites: ['verify_csp_header'],
    why: 'strict CSP 下任何内联脚本/内联事件属性都会被浏览器静默拦掉；静态页必须外链同源 JS 且套件守住',
  },
  {
    id: 'db-persist',
    match: /^app\/server\/node\/(db\.js|server\.js|config\.js|services\/(db|persist|storage|crash)[^/]*\.js)$/i,
    suites: ['verify_db_persist', 'verify_write_persist', 'probe_write_durability', 'probe_async_save_race', 't9_verify_db_fixes', 't15_crash_flush', 'probe_schema_version', 'probe_data_safety', 'verify_silent_failures'],
    why: '内存 SQLite 落盘：saveDb / reloadFromFile / lockDb 时序（一次踩错就是整段数据丢）',
  },
  {
    id: 'restore-code',
    // 2026-12-07：会覆盖整库的 5 条接口从「管理员闸门」换成「恢复码」——
    // 挡误点，不挡人。改动恢复链路或设置页的恢复入口，这两套必须跑。
    // 2026-12-08：`routes/app-config.js` 也进这条 —— 通用配置接口曾能读能写 `restore_code_hash`，
    // 「改码要旧码」只剩一条写路时才成立（L-061）。
    match: /^(app\/server\/node\/(routes\/(export|app-config)\.js|services\/restore-code\.js)|frontend\/src\/(views\/SettingsView\.vue|api\/(export|client)\.ts)|tools\/verify\/verify_restore_code\.js)$/i,
    suites: ['verify_restore_code', 'verify_admin_gate'],
    why: '没设码 fail-closed / 错码 403 且不改数据 / 校验必须在写库与置锁之前 / 改码要旧码 / 前端真把码发出去 / 通用配置接口不得旁路凭据',
  },
  {
    id: 'route-load',
    // 2026-12-07：路由是**逐个 try/catch** 挂的 —— 某个路由文件里一个语法错、或它 require
    // 的 service 挂了，结果只是那一整块功能消失，进程照常启动、health 照常 200。
    // 真实踩到过：给 restore-code 做 Break Check 时留下语法错 ⇒ 备份/恢复/导出整块 404，
    // 而服务看起来完全正常。改 server.js 或 routes/ 下任何路由文件都要跑这一套。
    match: /^app\/server\/node\/(server\.js|routes\/[^/]+\.js)$/i,
    suites: ['probe_route_load_fail'],
    why: '路由加载失败 ⇒ health 必须 degraded，不许变成「接口不存在」式的静默功能消失',
  },
  {
    id: 'web-access',
    // 0.0.41 独立 Web 访问（公网反代支持）+ 家庭访问密码鉴权 + 免责声明 + 软件内部安全。
    // 改动范围横跨独立端口/入口闸门/会话与密码/权限矩阵/前端登录页与设置面板；
    // verify_web_access 会真起 server.js 走完登录、CSRF、权限、限流、公网 HTTPS 与恢复失效。
    match: /^(app\/server\/node\/(middleware\/(auth|web-gate)\.js|routes\/(web-access|web-auth|app-config|devices)\.js|services\/web-(access|audit|channel|disclaimer|guard)\.js)|frontend\/(index\.html|public\/(manifest\.webmanifest|icons\/)|src\/(App\.vue|api\/client\.ts|utils\/web-(auth|disclaimer)\.ts|views\/(WebLoginView|SettingsView|AlbumView|CheckupScheduleView|DashboardView)\.vue|components\/web\/))|tools\/verify\/verify_web_access\.js)$/i,
    suites: ['verify_web_access'],
    why: 'Web 通道安全边界一旦松动就是公网未授权访问孕期隐私数据；密码/会话/CSRF/权限矩阵/免责声明确认/启停回滚必须有正反例实测',
  },
  {
    id: 'data-perms',
    // 2026-12-07：`normalizeDataPerms` 在 Windows 上一直 early-return —— 也就是说这个
    // 启动迁移写了大半年，**从未在任何机器上被真正断言过**。它是在 root 下跑 chmod 的，
    // 改错了的后果是「目录读不进去」而不是报错，所以必须有套件真读回 stat.mode：
    // 子目录 0700、根目录也 0700、文件 0600、符号链接目标不动、按版本只跑一次。
    match: /^(app\/server\/node\/(server\.js|services\/data-perms\.js)|tools\/verify\/probe_data_perms\.js)$/i,
    suites: ['probe_data_perms'],
    why: '启动期 chmod 迁移：根目录漏归一 / 顺手改了符号链接目标 / 失败被当成成功，都会让「列得出来但读不到」变成静默数据故障',
  },
  {
    id: 'backup-restore',
    match: /^app\/server\/node\/(export\.js|routes\/(export|backup|restore)[^/]*\.js|services\/(export|backup|restore)[^/]*\.js)$/i,
    /* 2026-12-09（L-076）：export.js 里不只有「字段白名单」，还有**恢复时的文件落点与路径重写**。
       那天就是漏跑落点类套件：闸门只选了 schema/字段覆盖三套，恢复把检查报告写进
       上一层目录也没人拦。落点错的表现是「页面 404、重启后自愈」，与字段丢失完全是两类事故。 */
    suites: ['verify_backup_schema_coverage', 'e2e_push_config_backup', 'e2e_backup_schedule', 'e2e_backup_field_coverage', 'e2e_backup_all_fields', 'e2e_video_backup', 'e2e_restore_dirs', 'e2e_restore_empty_vs_missing', 'e2e_restore_partial_fail', 'verify_export_write_gate', 'verify_silent_failures', 'probe_export_lazy_requires'],
    why: '备份/恢复：①白名单漏登记 ⇒ 恢复后字段永久变 null / 用户填的推送配置不进备份（2026-12-22 自定义出口 push-custom.json 就漏了两处清单，补 e2e_push_config_backup 往返护栏）；②文件落点与路径重写不一致 ⇒ 恢复完 404、靠重启自愈兜底（L-076）；③导出落点只凭「在 /vol 之下」就放行 ⇒ 官方 FAQ 要求的「当前用户有权访问」没人校验；④恢复时文件复制失败只进日志、data.json 无体积上限（2026-12-11 P2-2/P2-3）；⑤定时全量备份（2026-12-23）：配置/非法拒绝、到点幂等、只裁 backup_sched_* 不碰手动、失败不阻断、同盘体检、产物进备份列表且带 backup_schedule.json（e2e_backup_schedule）',
  },
  {
    id: 'album-weekly',
    // 2026-12-06：按孕周分册是「把峰值锚在单册」的唯一护栏，改 export.js 或本套件都要跑。
    match: /^(app\/server\/node\/routes\/export\.js|frontend\/src\/views\/SettingsView\.vue|tools\/verify\/e2e_album_weekly_zip\.js)$/i,
    suites: ['e2e_album_weekly_zip'],
    why: '每 4 孕周一组、一周一册、文件名补零、无效孕周归一；一旦退回「整本一次生成」或把周册 Buffer 全握在内存，峰值又会随总量线性涨',
  },
  {
    id: 'long-task-timeout',
    // 2026-12-06：按孕周分册导出实测 250s，比前端 axios 30s 长。
    // 2026-12-11：CGI 那条链路已随 index.cgi 下线（官方移除该方案），只剩前端与心跳两块。
    match: /^(frontend\/src\/api\/(client|export)\.ts|tools\/verify\/probe_long_task_timeouts\.js)$/i,
    suites: ['probe_long_task_timeouts'],
    why: '超时 ≠ 服务端失败：后端仍在跑，用户看到「备份失败」再点一次 /restore-latest 就是并发整库覆盖；只给三个长任务接口放宽，普通请求仍须 30s',
  },
  {
    id: 'export-abort',
    // 2026-12-06：分册是逐本生成的长任务，客户端取消后只 cleanup 不置 aborted，
    // 服务端仍会把剩下 N-1 本渲染完（45 张/15 册约 250s），且留下「流已销毁」ERROR。
    match: /^(app\/server\/node\/routes\/export\.js|tools\/verify\/(probe_export_abort|e2e_album_weekly_zip|e2e_checkup_weekly_zip)\.js)$/i,
    suites: ['probe_export_abort', 'e2e_album_weekly_zip', 'e2e_checkup_weekly_zip'],
    why: '断连收手三件套（writableFinished 判据 / destroy 流 / 循环查 aborted + archive.abort）；真子进程 + preload 计数实际生成了几本册，别退回「清理完目录还闷头跑」',
  },
  {
    id: 'storage-info-diag',
    // 2026-12-07：diag 含 pid/uid/gid、Node 版本、TRIM_* 原始值、安装目录文件名列表；
    // 挂 verifyAuth 不够（网关已认证的家庭成员照样能拿），必须按 is_admin 分档。
    match: /^(app\/server\/node\/routes\/export\.js|frontend\/src\/views\/SettingsView\.vue|frontend\/src\/api\/export\.ts|tools\/verify\/(probe_storage_info_diag|probe_backup_listing|e2e_export_dir|verify_admin_gate)\.js)$/i,
    suites: ['probe_storage_info_diag', 'probe_user_msg_paths', 'probe_gateway_auth_response', 'probe_backup_listing', 'e2e_export_dir', 'verify_admin_gate'],
    why: '环境指纹只给管理员，普通成员的 /storage-info 回 diag=null 且响应体里搜不到任何指纹；日常字段（默认落点/授权目录/手动目录/盘水位）一个都不能少；备份列表的体积/行数/快照时间与「最新一份」必须同一把尺子（按 mtime 挑最新 ⇒ 旧备份 cp 进来就静默覆盖当前数据）',
  },
  {
    id: 'fixed-clock',
    // 2026-12-06：全量 CI 在本机 23:10 红灯，夹具把「还没到点」写死 23:00，
    // 而引擎补推窗口 180 分钟 ⇒ 它变成「已到点可补推」。产品没坏，是护栏被时钟绊倒。
    match: /^tools\/verify\/(verify_dose_push|verify_harness_discipline)\.js$/i,
    suites: ['verify_dose_push', 'verify_harness_discipline'],
    why: '到点提醒类夹具必须用固定参考时钟；本机 new Date() 会让写死的未来时刻在某几个小时里变成过去，套件自己假红',
  },
  {
    id: 'websocket',
    // 2026-12-06：畸形 upgrade / null 报文都能让整个应用退出，非 WS 路径还会泄漏 fd。
    match: /^(app\/server\/node\/(websocket|server)\.js|tools\/verify\/probe_websocket_hardening\.js)$/i,
    suites: ['probe_websocket_hardening'],
    why: 'upgrade 与 message 是 EventEmitter 回调，Express error handler 拦不到；任何同步抛错都会被 server.js 的 uncaughtException 变成 process.exit(1)',
  },
  {
    id: 'user-feedback-038',
    // 2026-12-11 用户反馈三件事（0.0.38 送审前修）：
    //  ① 产检切图在手机端容易误删（瓦片上那颗隐形 18×18 删除按钮）+ 落盘名是裸 uuid；
    //  ② 相册要一次多选 + 自定义标签；
    //  ③ 日记插图占屏太大。
    // 事故形态各不相同，但共同点是「改完很容易被下一次重构顺手退回去」——
    // 瓦片又长出删除按钮、标签又只留在前端不落库、日记又只剩 max-width。
    match: /^(app\/server\/node\/(db\.js|routes\/(photo|checkup)\.js|services\/(photo-tags|report-meta)\.js)|frontend\/src\/views\/(CheckupScheduleView|AlbumView|DiaryView)\.vue|tools\/verify\/verify_user_feedback_038\.js)$/i,
    suites: ['verify_user_feedback_038'],
    why: '产检误删（瓦片不得挂删除+删除必须二次确认）/ 落盘名可读（项目_日期_原名_随机）/ 相册多选与自定义标签归一 / 日记图片限宽限高不裁切',
  },
  {
    id: 'checkup-weekly',
    // 2026-12-06：检查单合集按孕周分册与相册共用归档口径，且合并器新增 outStream 分支。
    match: /^(app\/server\/node\/routes\/export\.js|frontend\/src\/(api\/export\.ts|views\/CheckupScheduleView\.vue)|tools\/verify\/e2e_checkup_weekly_zip\.js)$/i,
    suites: ['e2e_checkup_weekly_zip'],
    why: '一周一册、每册独立规划目录页码、合并结果流式落盘；退回整本生成或换数据源都会让峰值随总量涨、老客户端拿不到整本',
  },
  {
    id: 'checkup-reports-pdf',
    match: /^(app\/server\/node\/routes\/export\.js|app\/server\/node\/package(-lock)?\.json|frontend\/src\/(api\/export\.ts|views\/CheckupScheduleView\.vue))$/i,
    suites: ['verify_checkup_reports_pdf'],
    why: '检查单合集：图片页 + 用户 PDF 原页拼接，任一步退化都会让整本缺页或打不开（真后端导出验证）',
  },
  {
    id: 'checkup-keepsake',
    match: /^(app\/server\/node\/(routes\/export\.js|services\/report-meta\.js)|frontend\/src\/(api\/export\.ts|views\/CheckupScheduleView\.vue))$/i,
    suites: ['verify_checkup_keepsake'],
    why: '孕期纪念册 / 原始文件包：只读收录 checkup_report + 老版 checkup_photo，导出前后逐表逐行 + 逐文件 sha256 必须完全一致（旧数据一个都不能丢）；空章节、页数规划、越界原文件、清单来源都要对得上',
  },
  {
    id: 'checkup-identity',
    // 2026-12-10（F4）：[cs_00X] 是序号不是身份。排期 16→15 条后序号前移，
    // 判定与展示都必须先核对「记录自述」（周数/类型），否则完成状态挂到邻居检查上。
    match: /^(app\/server\/node\/(services\/checkup-identity\.js|routes\/(checkup-schedule|dashboard)\.js)|frontend\/src\/views\/CheckupScheduleView\.vue)$/i,
    suites: ['verify_checkup_identity', 'verify_checkup_sorting'],
    why: '产检完成判定：记录自述优先、tag 只做去重；陈旧序号不得认领邻居项目，也不得改写首页"最近产检"的名字与周数',
  },
  {
    id: 'checkup-report-view',
    match: /^(app\/server\/node\/(routes\/checkup\.js|services\/report-meta\.js)|frontend\/src\/(api\/checkup\.ts|views\/CheckupScheduleView\.vue))$/i,
    suites: ['verify_checkup_report_view'],
    why: '单份检查单的存储与查看：file_type 归一（写死 === image 恒假）、PDF 文件头校验、写库失败回滚、inline 白名单与投毒 MIME、预览/下载两种口径',
  },
  {
    id: 'report-ocr',
    // 2026-12-23：记录单 OCR（NAS 本地识别，零上云）。模型/字典随包 + 一次性子进程（串行队列 + 超时）
    // + 文本落库缓存（force 重跑）+ 并发合并只跑一次 + 格式/PDF 明确口径；改其中任一处都要跑这套。
    match: /^(app\/server\/node\/(db\.js|routes\/checkup\.js|services\/(ocr-engine|ocr-fields|ocr-pdf|media-exec|media-worker-child)\.js|models\/ocr\/.*)|frontend\/src\/(api\/checkup\.ts|views\/CheckupScheduleView\.vue)|tools\/verify\/(verify_report_ocr|verify_ocr_fields)\.js)$/i,
    suites: ['verify_report_ocr', 'verify_ocr_fields'],
    why: '记录单 OCR：引擎只走本地模型不联网（含 WebP 解码）、结构化字段抽取/防误命中（含 PDF 表格/OGTT/妊娠囊）、确认后写日常记录、子进程失败 fail-open、识别文本落库/缓存/并发合并、图片与 PDF（数字文字层/扫描 OCR/混合/加密/超限）中文口径、老库自动补 ocr_* 三列',
  },
  {
    id: 'routes',
    match: /^app\/server\/node\/routes\/[^/]+\.js$/i,
    suites: ['verify_api_contracts'],
    why: '前后端路径契约：`/lab_results` vs `/lab-results` 这类全 404',
  },
  {
    id: 'upload-path',
    match: /(^app\/server\/node\/routes\/(upload|photo|checkup)[^/]*\.js$)|multer/i,
    suites: ['verify_upload_field_names', 'verify_path_traversal', 'e2e_media_dedup'],
    why: '上传字段名契约 + 路径穿越（前端传 file / 后端收 image ⇒ 100% 不可用但返 200）',
  },
  {
    id: 'push',
    match: /(^app\/server\/node\/(services\/push|routes\/push|services\/url-guard)[^/]*\.js$)|wecom|feishu|dingtalk|bark/i,
    suites: ['test_wecom_push', 'test_wecom_scheduler', 'test_feishu_push', 'test_dingtalk_push', 'test_bark_push', 'test_custom_push', 'e2e_push_config_backup'],
    why: '四个渠道的加签/成功判据各不相同（钉钉加签 ≠ 飞书加签；Bark 要 2xx 且 code===200）；自定义出口另有一套（模板/判据/SSRF）；渠道配置存在 DATA_DIR 的 json 里、要进备份并回落到 DATA_DIR（e2e_push_config_backup）',
  },
  {
    id: 'push-schedule-source',
    // 只认后端侧 + 排期 json。原先写 `schedule` 会命中前端的 `CheckupScheduleView.vue`
    // ⇒ 改个产检页的样式也会拉去跑"推送数据源影响面"，纯噪音。
    match: /^app\/server\/node\/.*(schedule|reminder).*\.js$|schedule.*\.json$/i,
    suites: ['probe_push_schedule_impact'],
    why: '推送排期四表（pregnancy / schedule_dates / custom_checkup / reminder）的影响面',
  },
  {
    id: 'dose',
    match: /dose/i,
    suites: ['verify_dose_rules', 'verify_dose_plan', 'verify_dose_push'],
    why: '医嘱计划 / 打卡幂等 / 到点只推该推的',
  },
  {
    id: 'checklist',
    // 2026-12-09：清单的两个写接口（ensure-defaults / items/:id）在全部套件里零引用。
    // 分母一旦被重复插入撑大，进度条就永远上不去；删整套若不级联删条目，孤儿行还能被 PUT 改写。
    match: /(routes\/checklist\.js|frontend\/src\/views\/ChecklistView\.vue|frontend\/src\/api\/checklist\.ts|default_checklist_.*\.json)$/i,
    suites: ['verify_checklist_progress'],
    why: '待产清单：初始化幂等 / 勾选幂等 / 必带分母 55 / 自定义项 / 删整套要级联删条目',
  },
  {
    id: 'postpartum',
    // 2026-12-11：月子记录一天一条（(pregnancy_id, record_date) 唯一）。
    // 重复保存必须覆盖；倒计时差一天、未来/分娩前日期没拦住，用户看到的都是假数据。
    match: /(routes\/postpartum\.js|frontend\/src\/views\/PostpartumView\.vue|frontend\/src\/api\/postpartum\.ts)$/i,
    suites: ['verify_postpartum'],
    why: '月子：倒计时口径 / 一天一条覆盖 / 未来与分娩前拦截 / 档案隔离 / 备份白名单',
  },
  {
    id: 'contraction',
    match: /(contraction|fetal|session)/i,
    suites: ['e2e_session_rollup', 'probe_contraction_manual_time', 'probe_session_resume', 'probe_contraction_active_stale'],
    why: '胎动/宫缩：分 vs 秒差 60 倍、空会话不许清零手填值、中途退出要能接回',
  },
  {
    id: 'xss',
    match: /(frontend\/src\/views\/DiaryView\.vue|frontend\/src\/utils\/(sanitize|format)[^/]*\.ts)$/i,
    suites: ['probe_xss_sanitize'],
    why: '日记用 v-html 渲染：净化退回正则黑名单就会被无引号 onerror / javascript: 击穿（存储型 XSS）',
  },
  {
    id: 'writeser',
    // 2026-12-06：单连接事务 + `await db.run` 让出 microtask ⇒ 连点会互相回滚。
    // 改这些路由或队列本身，必须跑并发护栏（含确定性交错负向对照）。
    match: /(services\/write-queue\.js|routes\/(fetal_movement|contraction|dose-plan|export|app-config|checkup-schedule|checkup)\.js)$/i,
    suites: ['probe_write_serialization'],
    why: 'sql.js 全进程共用一个连接：两个事务交错时 rollback 会连别人的写入一起回滚，「点 3 次只记 2 次」',
  },
  {
    id: 'boundary',
    // 2026-12-06：这一批改动都是「边界值」类错误 —— 不报错、但数据是错的/慢的。
    // 🔴 2026-12-11（审计 P1-3）修一个长期哑火的锚点：原正则把 `$` 加在整个分组末尾，
    //    第一个分支 `services/(paging|gestational-calculator)` 后面没有 `.js`，
    //    于是它永远匹配不到 `…/services/paging.js` —— 规则写着，实际一条都没命中。
    //    现在每个分支各自锚 `…\.js$`。
    match: /(^app\/server\/node\/services\/(paging|gestational-calculator)\.js$)|(^app\/server\/node\/routes\/(daily-record|diary|checkup|pregnancy|contraction|fetal_movement|export)\.js$)|(^frontend\/src\/views\/(DiaryView|SettingsView)\.vue$)/i,
    suites: ['probe_boundary_conditions'],
    why: '分页 page_size=-1 在 SQLite 里是「不限制」（拉全表）；重复「结束」会延长会话；非法日期会产 NaN 并污染孕周/预产期；新增字段/接口必须在前端接上（截断预览写回、over_limit 预检、四个恢复入口同顺序）',
  },
  {
    id: 'checkup',
    match: /checkup/i,
    // verify_checkup_schedule_data（2026-12-21）：排期 json 的结构 + 周窗自洽 + 文案里写的
    // 「X-Y周」必须落在条目周窗内（cs_004 曾写「最佳时间22-26周」与 20-24 周打架，无套件能发现）
    suites: ['e2e_checkup_migration', 'verify_checkup_sorting', 'verify_checkup_schedule_data'],
    why: '产检排期、老用户迁移、排序、排期数据口径（结构 / 周窗 / 文案一致性）',
  },
  {
    id: 'datetime',
    // 起因（2026-11-10）：外部 PR#5 改的正是 logger 时间戳与 format.ts 日期格式化，
    // 而规则表里**一条都没有覆盖到** —— 而 L-019 明确记着「UTC 与本地日期混用会差一天」。
    // 2026-11-10 补：此前只有 `verify_dose_rules` 自带 TZ=Asia/Shanghai 算「沾边」，
    // 它查的是用药提醒，**不检查显示层**；PR#5 长期未合入、v0.0.35 只修宫缩一处，
    // 全程没被任何套件拦住。现由 `probe_timezone_display` 正式接管这块。
    match: /(^frontend\/src\/utils\/(format|date|time|day)[^/]*\.(ts|js)$)|(^frontend\/src\/views\/(Diary|Album|Settings)View\.vue$)|(^app\/server\/node\/(logger|config)\.js$)|(^app\/server\/node\/utils\/(date|time)[^/]*\.js$)/i,
    suites: ['probe_timezone_display', 'verify_dose_rules', 'verify_frontend_types'],
    why: '时间/日期口径：SQLite 的 CURRENT_TIMESTAMP 是 UTC，前端直接 dayjs() 会早 8 小时（LESSONS L-019）',
  },
  {
    id: 'record-domain',
    // 2026-12-25：新增 services/gestational-sac.js 与 utils/gestational-sac.ts（孕囊大小三径），
    // 归入记录领域，改它必跑记录入口/记录页/naive 绑定三套。
    // 2026-12-29：新增 utils/record-notes.ts、utils/record-item-clear.ts（备注按项隔离/单项删除），
    // 再加真浏览器套件守住弹窗预填、单选横向与列表/编辑两条删除链路。
    // 2026-12-30：记录页 42 个日期选择器改日期时备注/睡眠/自定义项同步目标日期，加 shot_record_note_date_sync 守跨日期不串台账。
    match: /(record|quicklog|clinical-standards|gestational-sac)/i,
    suites: ['verify_record_entrypoints', 'verify_record_page_functions', 'verify_naive_vmodel', 'shot_record_notes_delete', 'shot_record_note_date_sync'],
    why: '记录类入口/取值域唯一真源/字段往返；naive-ui 绑定名（裸 v-model 会静默失效）',
  },
  {
    // 2026-12-08：统计面板改成异步组件后，「记录页首屏不该拉 echarts」这件事
    // 只有真浏览器能证（静态扫描与 verify_render 都证不了 —— 后者只渲染默认子标签）。
    // 2026-12-20 扩到「首页」：DashboardView 之前静态 import echarts，
    // 成长曲线整块被 v-if 挡住时也照样下载 170 KB(gzip)。现在统一走 ChartContainer。
    id: 'chart-lazy',
    match: /(RecordView|StatsPanel|MetricCard|DashboardView|chart-theme|ChartContainer)/i,
    suites: ['shot_record_stats_async', 'verify_record_entrypoints', 'verify_chart_lazy_loading'],
    why: '图表库按需加载：记录页首屏不得下载 echarts(488KB)，点「统计」后必须真能画出来；静态依赖链体检（首页/统计页同样不许白下）',
  },
  {
    // 2026-12-09 真机：首页「宝宝成长曲线」整段消失，接口仍是 code:0 ——
    // 因为 routes/dashboard.js 读的 data/fetal_development.json 在 v0.0.10 删 Python 后端时被删了，
    // 前端对 development/curve 都是 `v-if`，空数据 = 静默不渲染。这类「数据文件缺失」必须静态守。
    id: 'fetal-dev-data',
    match: /(app\/server\/node\/data\/fetal_development\.json|app\/server\/node\/routes\/dashboard\.js)$/i,
    suites: ['verify_fetal_dev_data', 'verify_api_contracts'],
    why: '逐周发育数据文件在包内且 40 周齐全：缺了首页成长曲线/本周大小整段静默消失（不报错、code:0）',
  },
  {
    // 2026-12-22（P3-63）：食材安全库 food_safety_v3.json（13 分类 1128 条）驱动饮食页「能不能吃」卡片、
    // 食材搜索与食谱 avoid 过滤，此前没有任何数据口径套件；同天发现元数据未定义实际在用的 unsafe 等级、
    // note 计数漂移（1129/118）与「罐头肉」重名，已修并由此套守住。
    id: 'food-safety-data',
    match: /(app\/server\/node\/data\/food_safety_v3\.json|app\/server\/node\/routes\/diet\.js)$/i,
    suites: ['verify_food_safety_data'],
    why: '食材安全库数据口径：结构/等级枚举、元数据等级定义覆盖实际用到的等级（含 unsafe）、note 计数与实际一致、无重名/自洽、酒精/生食/高汞鱼/咖啡因/药材等事实锚点、diet.js 读取端耦合',
  },
  {
    // 2026-12-22（P3-66）：推荐食谱 recipes.json（110 道）驱动饮食页三餐推荐（/diet/recipes、/diet/spin 与
    // DietView 的 suitable_stage 过滤），此前没有任何数据口径套件；当天发现 5 道菜「食材清洗」后文案没跟着改
    // （配料已无薏米/桂圆/木瓜/红糖/油条，health_benefits / special_notes / contraindications 还在讲它们，
    // 菜谱却标着全孕期适宜），另有「全麦馒头」写「饱腹不升糖」。已修并由此套守住。
    // 2026-12-22（P3-67）：筛选口径抽到 services/diet-filter.js —— 原先 /diet/recipes?week=N 与 /diet/spin?week=N
    // 内联「周窗 week≤42」+「week>42 才是 nursing」两个条件，week≥43 全被剔掉（nursing 95 道服务端永远不可达、
    // spin 回 1001）；现在 nursing 阶段不套孕周窗，一并挂进本规则（改 diet-filter.js 必跑本套）。
    id: 'recipes-data',
    match: /(app\/server\/node\/data\/recipes\.json|app\/server\/node\/routes\/diet\.js|app\/server\/node\/services\/diet-filter\.js)$/i,
    suites: ['verify_recipes_data'],
    why: '推荐食谱数据口径：结构/唯一 id 与菜名、周窗×阶段可达、产后 nursing 阶段可达（diet-filter：week>42 不套孕周窗、孕期 0..42 与原口径逐格一致）、文案不得提到配料表里没有的孕期慎用食材（薏米/桂圆/木瓜/红糖/油条等）也不得写「不升糖」等承诺、猪肝/通草/全熟硬提示锚点、diet.js 与 DietView 读取端耦合',
  },
  {
    id: 'frontend-types',
    match: /^frontend\/src\/.*\.(ts|tsx|js|vue)$/i,
    suites: ['verify_frontend_types', 'verify_template_vars'],
    why: '类型 0 错误（常驻噪音会让真错误淹没）+ 模板变量防 Undefined',
  },
  {
    id: 'frontend-view',
    // 2026-12-10：改模板必跑 verify_render 之外，还要跑 weekText 纯函数套件 ——
    // F7 那轮「闸门全绿、装完才发现首页丢单位」，说明模板级渲染检查管不到单位这类文案口径。
    match: /^(frontend\/src\/(views|components|layouts)\/.*\.vue|tools\/verify\/verify_week_text\.js)$/i,
    suites: ['verify_render', 'verify_week_text', 'verify_stable_list_keys', 'verify_state_block'],
    why: '15 页渲染 + week_range 单位口径 + 可增删列表的 key 稳定性 + 状态块接线与三态互斥（加载≠空≠失败）：改模板必跑',
  },
  {
    id: 'theme',
    match: /(variables\.css|global\.css|App\.vue|theme|token)/i,
    suites: ['probe_theme_tokens', 'verify_dark_mode', 'verify_naive_theme'],
    why: '幽灵令牌 / 硬写亮色 / 深色接线 / naive-ui 按需主题不漏组件不漏 peer（退化后构建不报错、测试不红）',
  },
  {
    id: 'version',
    match: /^(manifest|CHANGELOG\.md|build\.ps1)$|(^|\/)(package|package-lock)\.json$/i,
    suites: ['verify_pkg_versions'],
    why: '版本号 8 处同步（manifest 是唯一真源）',
  },
  {
    id: 'fpk-integrity',
    match: /^(build\.ps1|fix_fpk_modes\.js|DEPLOY_NOTES\.md)$/i,
    suites: [],
    scripts: ['tools/verify/verify_fpk_integrity.js'],
    why: '签名包绝不能在签名后改内容：重压 app.tgz 不更新 checksums.json ⇒ 开发者中心拒收（2026-12-05 上架被拒根因）',
  },
  {
    id: 'ui-artifact',
    match: /^app\/ui\//i,
    suites: ['verify_ui_orphans'],
    why: '产物孤儿 + 多余 html（调试产物会废掉这项检查）',
  },
  {
    id: 'cmd-hook',
    match: /^(cmd\/|app\/cmd\/)/i,
    // 2026-12-11：钩子日志落点与 cmd/main 日志轮转单位的静态钉子。
    // 这两条退化都不会报错（一条让升级记录永远查不到，一条让 100KB 的日志天天被轮转），
    // 只能靠静态断言钉死；行为侧仍由 manual 的 test_upgrade_init.sh 覆盖。
    suites: ['verify_silent_failures'],
    manual: ['bash tools/verify/test_upgrade_init.sh'],
    why: '升级抢救钩子的本机仿真（不在汇总运行器里）+ 钩子日志落点/日志轮转单位的静态护栏',
  },
  {
    id: 'rule-docs',
    match: /^(LESSONS\.md|AGENTS\.md|CLAUDE\.md|docs\/(code-standards|review-protocol|workflow|workflow-automation|known-issues)\.md)$/i,
    suites: ['selftest'],
    // scripts 与 suites 的区别：这些是**本目录里能直接 node 跑**的单脚本（不是 SUITES 成员）。
    // 有它才不至于"改了一堆规范，闸门什么都没检查"。
    scripts: ['tools/verify/lessons.js'],
    why: '错题本与规范自身的一致性（Seen 阈值、PROMOTED 锚点）；known-issues 的结构由 selftest 校验',
  },
  {
    id: 'bot-self',
    match: /^tools\/ci\//i,
    // selftest 测纯函数（判定/降级/契约），e2e-command 测"整条命令真跑起来"。
    // 两层缺一不可：判定函数对，不代表命令链路通（L-028 就是判定全对、链路全断）。
    // 2026-12-09：纪律套件的 F 段断言就写在 e2e-command.js 上（红灯要能自证），
    // 改它却不跑纪律套件，等于改动自己的护栏没人验。
    suites: ['selftest', 'e2e-command', 'verify_harness_discipline'],
    why: '审查/合并/回复机器人自身 —— 判定写反不会报错只会安静放行，必须每次自证',
  },
  {
    id: 'ci-config',
    match: /^\.github\//i,
    // selftest 的 G 段就是 workflow 的语义红线（权限下沉、不 checkout PR head、
    // concurrency 表达式、uses 钉版本）。改 workflow 而不跑它 = 闸门自己没人看。
    suites: ['selftest'],
    scripts: ['tools/ci/workflow-perms.js'],
    manual: [
      'python -c "import yaml;yaml.safe_load(open(\'.github/workflows/verify.yml\'))"  # 语法',
      '人工确认：触发条件 / concurrency 表达式 / 是否又把全量塞进 CI',
    ],
    why: 'CI 配置在本机跑不了 —— 只能静态校验；一旦取消 main 的「禁止并发取消」，等于拆掉物理急刹',
  },
  {
    id: 'device-audit',
    // 2026-12-08：真机九页面目验终于搬进仓库（tools/device/nine_pages.js）。
    // 这类工具最容易「静默变绿」：删掉一页、把判据改成必须全中、把自测关了 —— 报告照样写 9/9。
    // 2026-12-09：巡检用的 shell 脚本（round_check / install_pkg / clean_tmp）也入库了，
    // 它们写错同样不会报错、只会给出漂亮的假证据（L-081），所以一并挂上静态纪律套件。
    match: /^tools\/device\//i,
    suites: ['verify_device_audit', 'verify_device_harness'],
    why: '真机核查工具：清单与路由表对齐、判据自测必须全过；巡检 shell 脚本不许夹带凭据/恢复码、日志扫描必须 -F、备份必须 mv',
  },
  {
    id: 'view-side-effect',
    // 2026-12-08 真机实证：点开 #/contraction-timer 就会 startSession，库里多一条 end_time=NULL 的空会话。
    // 「看一眼 ≠ 在记录」必须由静态护栏守住，否则每次进页面都在写用户数据。
    match: /^(frontend\/src\/views\/(ContractionTimerView|FetalMovementCounterView)\.vue|tools\/verify\/verify_view_no_side_effect\.js)$/i,
    suites: ['verify_view_no_side_effect'],
    why: '视图 onMounted 不得直接写业务数据（会污染用户记录）',
  },
  {
    // ====================================================================
    // 2026-12-11 审计 P1-3：middleware/ 与 services/ 下 19 个生产文件不被任何规则命中。
    // gate 对着它们显示「未匹配到规则」，而 review-protocol §七 正是把这个信号当作
    // 「纯文案改动，可以不跑套件」—— 等于改了鉴权/去重/路径守卫，本地闸门说「不用跑」。
    // 下面这批是按**领域**挂钩，不是按文件堆套件：同一个领域共用的套件只写一次，
    // 免得「改一个 heic 也去跑导出」这种噪音把规则表养成摆设。
    // 兜底口径见 tools/verify/verify_rule_coverage.js：**新增文件必须显式挂上**，
    // 该套件会红 —— 故意不做 `.*` 式 catch-all，否则「覆盖」就变成恒真。
    // ====================================================================
    id: 'server-lib-auth',
    match: /^(app\/server\/node\/middleware\/auth\.js|app\/server\/node\/services\/open-api\.js)$/i,
    suites: ['verify_admin_gate', 't14_access_control', 'probe_gateway_auth_response', 'verify_export_write_gate', 'e2e_export_dir'],
    why: '鉴权分档（requireAdmin 本体）与飞牛开放 API 的目录授权/用户 ACL：判反了不会报错，只会安静放行；open-api 的 ACL 结果直接决定导出落点闸放不放行',
  },
  {
    id: 'server-lib-media',
    match: /^app\/server\/node\/services\/(heic|media-dedup|media-backfill|media-types|image-thumb|video-poster|fs-move|media-exec|media-worker-child|nas-media)\.js$/i,
    suites: ['e2e_heic', 'e2e_media_dedup', 'e2e_media_backfill', 'e2e_video_backup', 'verify_video_poster', 'test_image_thumb', 'probe_media_watermark', 'probe_data_safety', 't16_storage_migrate', 'verify_photo_nas_import'],
    why: '媒体链：HEIC 转码、内容去重（删错一个引用就是裂图）、缩略图/视频封面、跨挂载点搬迁（EXDEV 降级写错就是文件凭空消失）、解码的进程边界（退回主进程解码 = 12MP 一张就把 RSS 钉在 300MB）',
  },
  {
    id: 'server-lib-text',
    match: /^app\/server\/node\/services\/(csv|diary-images|daily-rollup|http-compress|hms-time)\.js$/i,
    suites: ['probe_boundary_conditions', 'e2e_export_mobile', 'e2e_diary_image', 'e2e_diary_image_upload', 'e2e_session_rollup', 'verify_boot_perf', 'probe_contraction_manual_time'],
    why: 'CSV 导出（公式注入前置单引号）、日记插图、日汇总、静态资源压缩、时分秒口径（分 vs 秒差 60 倍）',
  },
  {
    id: 'stats-export',
    // 2026-12-29：统计汇总 + 每日记录清单 CSV（services/stats-export.js + /export/stats-csv + StatsExportButton）。
    // 纯函数单测 + 真后端 e2e 是独立脚本（不占运行器套件数），由 gate 的 scripts 通道直接跑。
    match: /^(app\/server\/node\/services\/stats-export\.js|frontend\/src\/views\/StatsView\/StatsExportButton\.vue|tools\/verify\/(verify|e2e)_stats_export\.js)$/i,
    scripts: ['tools/verify/verify_stats_export.js', 'tools/verify/e2e_stats_export.js'],
    suites: ['e2e_export_mobile'],
    why: '统计汇总与每日清单：隐藏记录项过滤、日期过滤、自定义条目/产检/日记入清单、孕周与公式安全；预检 count 与下载头错一处就会导出空文件或露出隐藏项',
  },
  {
    id: 'pdf-image-color',
    // 2026-12-30 用户反馈「相册导出图片扭曲了」：pdfkit 0.19.0 解析 JPEG SOF 读错字节 ⇒
    // 3 通道彩色照片被声明成 DeviceGray（灰条纹）；日记 PDF 插图又拿原始宽高算版面框 ⇒
    // EXIF orientation 5–8 的竖拍照片被拉扁。改 export.js / 升级或降级 pdfkit / 动本套件都必须跑。
    match: /^(app\/server\/node\/(routes\/export\.js|package(-lock)?\.json)|tools\/verify\/verify_pdf_image_color\.js)$/i,
    suites: ['verify_pdf_image_color'],
    why: 'PDF 成品「能打开但照片是灰的/被压扁」：pdfkit 的 JPEG 通道数、EXIF 方向与调用方版面框任何一头退化都会重演',
  },
  {
    id: 'server-lib-path',
    match: /^app\/server\/node\/services\/path-guard\.js$/i,
    suites: ['verify_path_guard', 'verify_path_traversal', 'probe_boundary_conditions'],
    why: '路径守卫本体：realpath + 目录边界 + 软链防护，退回前缀比较就是任意读',
  },
  {
    id: 'server-keepalive',
    match: /^app\/server\/node\/middleware\/long-task-keepalive\.js$/i,
    suites: ['probe_long_task_timeouts', 'probe_export_abort'],
    why: '长任务心跳与断连收手：守卫条件写错 ⇒ 心跳只发一次，网关 300s 掐断而前端只看到网络错误（审计 P1-1 就在这里）',
  },
  {
    id: 'server-migrate',
    match: /^app\/server\/node\/storage-migrate\.js$/i,
    suites: ['t16_storage_migrate', 'e2e_upgrade_from_0027'],
    why: '存储迁移：落假标记 ⇒ 数据还在但应用认为已经搬完，重启后指向空目录',
  },
  {
    id: 'server-sync',
    // 2026-12-13：手机端通道 + 增量同步。这四份文件是「手机离线记录回传」的唯一入口，
    // 出错的表现全是安静型的：幂等坏了→同一条记录存五份；冲突判定坏了→家人刚改的被覆盖；
    // 留痕坏了→网页删掉的在手机复活；恢复后没换代次→手机拿旧游标永远补不齐。
    // 单独一套端到端（verify_sync_merge）盯业务语义，配对/令牌那一侧复用鉴权套件。
    // 2026-12-21：补挂 `nas-audit`（NAS 侧数据对账：删行写留痕、孤儿/冲突/缺文件修复）—— 它直接
    // 改 sync 表并触发 tombstone 广播到手机，漏挂规则等于改它时闸门说「不用跑」（P3-16）。
    // 2026-12-21：`device-guard` 的时间维度（15 分钟到期解封 / 5 分钟滑动窗口 / 容量上限淘汰）
    // 由直接单测 `verify_device_guard` 守——HTTP 层动不了时钟，verify_sync_merge 只覆盖到 429 主干。
    // 2026-12-21：`device-sign` 的时间窗 / nonce TTL / 去重表 / `.sign-nonce` 整理由
    // `verify_device_sign` 直接单测守（P3-30：整理阈值原先看内存表 size，被 NONCE_MAX 封顶永远到不了）。
    match: /^app\/server\/node\/services\/(sync|sync-tables|device-auth|device-channel|device-sign|device-guard|device-audit|device-delete-audit|upload-verify|chunked-upload|lan-info|lan-discovery|nas-audit)\.js$/i,
    scripts: ['tools/verify/verify_device_delete_audit.js'],
    suites: ['verify_sync_merge', 'verify_device_guard', 'verify_device_sign', 'verify_admin_gate', 't14_access_control', 'verify_backup_schema_coverage'],
    why: '设备令牌/配对码/请求签名、通道开关与来源白名单、增量同步的幂等与冲突、删除留痕与新表结构、局域网发现（UDP 会向外说话，只许回内网、只许回不含密钥的信息）、失败限流（封错来源=全家断网，封不住=白做）、审计日志（写进凭据=永久泄露）、数据对账（修错一行=写 tombstone 让全家手机跟着删）：错在"放行"或"静默覆盖"上，没有任何报错可依赖',
  },
  {
    id: 'server-route-sync',
    // 2026-12-21：补 `audit`（/sync/audit、/sync/audit/fix、/sync/audit/restore）—— 写接口只许网页侧，
    // 设备令牌 403；这条闸门写反了就是把「替全家删行/补文件」开放给手机端（P3-16）。
    match: /^app\/server\/node\/routes\/(sync|devices|uploads|audit)\.js$/i,
    suites: ['verify_sync_merge', 'verify_admin_gate', 't14_access_control'],
    why: '同步/配对/对账接口层：唯一免令牌入口是 POST /devices/pair，多放一个就是后门；对账写接口只许网页侧（设备令牌 403）',
  },
  {
    id: 'verify-self',
    match: /^tools\/verify\//i,
    // 改护栏自己，最容易写出「检查恒绿」的脚本 —— 让护栏自己被查一遍。
    // R4 的增量部分由 pre-commit 带 --staged 跑（全量模式下它显式跳过并计数）。
    suites: ['verify_harness_discipline', 'verify_inflight_baseline'],
    manual: ['node tools/verify/gate.js --self'],
    why: '验证脚本自身改动：护栏纪律 + 语法检查 + 两套快检 + 在途基线纪律（改了套件逻辑另跑全量）',
  },
];

// ---------------------------------------------------------------------------
// 二、高危路径：**禁止自动合并**，必须人看一眼
//   判定理由不是"代码难不难"，而是"错了以后能不能救回来"：
//   能靠 git revert 救的（普通业务代码）可以自动合；救不回来的（数据、闸门、发版链）不行。
// ---------------------------------------------------------------------------
const HIGH_RISK = [
  { match: /^\.github\//i, reason: 'CI / 审查配置 —— 改了它等于改闸门本身（自己给自己发通行证）' },
  { match: /^cmd\//i, reason: 'fnOS 生命周期钩子（升级抢救），写错一次会丢用户数据' },
  { match: /^manifest$|^build\.ps1$/i, reason: '版本真源与打包流程' },
  { match: /^app\/server\/node\/(db\.js|config\.js)$/i, reason: '落盘与路径配置（内存库快照语义）' },
  { match: /^tools\/verify\//i, reason: '验证能力本体 —— 允许外部改它，等于允许改考卷' },
  { match: /^tools\/ci\//i, reason: '审查/合并机器人自身' },
  { match: /^data\//i, reason: '运行时数据不该出现在版本库' },
  { match: /(^|\/)package-lock\.json$/i, reason: '依赖锁定：手工改 lock 是供应链风险' },
  { match: /^(scripts|hooks)\//i, reason: '自动化脚本' },
];

/** 验证脚本自身：不反向触发它要验的业务套件 */
const SELF_PATH = /^tools\/verify\//;

/**
 * 按改动文件挑出该跑的检查。
 * @param {string[]} files 仓库相对路径（正斜杠）
 */
function pick(files) {
  const hits = [];
  const suites = [];
  const scripts = [];
  const manual = [];

  for (const rule of RULES) {
    const scope = rule.id === 'verify-self' ? files : files.filter(f => !SELF_PATH.test(f));
    const matched = scope.filter(f => rule.match.test(f));
    if (!matched.length) continue;
    hits.push({ rule, matched });
    for (const s of rule.suites || []) if (!suites.includes(s)) suites.push(s);
    for (const s of rule.scripts || []) if (!scripts.includes(s)) scripts.push(s);
    for (const m of rule.manual || []) if (!manual.includes(m)) manual.push(m);
  }
  return { hits, suites, scripts, manual };
}

/** 命中高危路径的文件（去重，带理由） */
function findHighRisk(files) {
  const out = [];
  for (const f of files) {
    for (const h of HIGH_RISK) {
      if (h.match.test(f)) {
        if (!out.some(x => x.path === f)) out.push({ path: f, reason: h.reason });
        break;
      }
    }
  }
  return out;
}

/**
 * Git 对非 ASCII / 含空格路径的写法：加双引号 + 八进制转义（`"a/docs/\346\226\207.md"`）。
 * 不还原的话，中文文件名的改动会**整个从列表里消失** —— 高危路径漏检就是这么来的。
 */
function unquoteGitPath(s) {
  const raw = String(s || '').trim();
  if (!raw.startsWith('"')) return raw;
  const body = raw.slice(1, -1);
  const bytes = [];
  const SIMPLE = { n: 10, t: 9, r: 13, '"': 34, '\\': 92 };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\') {
      const oct = body.slice(i + 1, i + 4);
      if (/^[0-7]{3}$/.test(oct)) { bytes.push(parseInt(oct, 8)); i += 3; continue; }
      const nxt = body[i + 1];
      if (nxt in SIMPLE) { bytes.push(SIMPLE[nxt]); i += 1; continue; }
      bytes.push(92);
      continue;
    }
    for (const b of Buffer.from(ch, 'utf8')) bytes.push(b);
  }
  return Buffer.from(bytes).toString('utf8');
}

/** 去掉 `a/` `b/` 前缀 */
function stripPrefix(p) {
  const s = String(p || '');
  return /^[ab]\//.test(s) ? s.slice(2) : s;
}

/**
 * 把 diff 文本拆成「每个文件的增删行」。
 *
 * ⚠️ 三个踩过的坑（2026-11-10 第二轮对抗验证实测）：
 *   ① **CRLF**：Windows 保存的 diff 每行以 `\r` 结尾，`(.+)` 会把 `\r` 吃进路径 ⇒
 *      文件列表里是 `.github/workflows/x.yml\r`，规则匹配全部失效、高危路径直接漏检。
 *   ② **带引号的转义路径**：Git 对中文文件名写 `"a/docs/\346..."`，裸正则抓不到 ⇒ 整个文件消失。
 *   ③ **只看 `diff --git` 行**：纯重命名（rename from/to）、模式变更没有 `+++` 行，
 *      路径得从 `rename to` 或头部行兜底取。
 *
 * 现在的口径：以 `diff --git` 建记录，用 `+++ b/` / `rename to` 覆盖路径，头部行兜底。
 */
function parseDiffStats(diffText) {
  const files = [];
  let cur = null;
  const flush = () => { if (cur && cur.path) files.push(cur); };

  const headerPath = line => {
    const rest = line.slice('diff --git '.length).trim();
    const quoted = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*")$/.exec(rest);
    if (quoted) return stripPrefix(unquoteGitPath(quoted[2]));
    const i = rest.lastIndexOf(' b/');
    if (i > 0) return rest.slice(i + 3);
    return '';
  };

  for (const raw of String(diffText || '').split('\n')) {
    const line = raw.replace(/\r$/, '');   // ① CRLF

    if (line.startsWith('diff --git ')) {
      flush();
      cur = { path: headerPath(line), added: 0, removed: 0, binary: false };
      continue;
    }
    if (!cur) continue;

    if (line.startsWith('Binary files ')) { cur.binary = true; continue; }
    // ② ③ 先处理带前缀的元信息行，再统计 +/-（否则 `+++` 会被当成新增行）
    if (line.startsWith('rename to ')) {
      cur.path = stripPrefix(unquoteGitPath(line.slice(10)));
      continue;
    }
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      if (p !== '/dev/null') {
        const np = stripPrefix(unquoteGitPath(p));
        if (np) cur.path = np;
      }
      continue;
    }
    if (line.startsWith('--- ') || line.startsWith('index ') || line.startsWith('new file ')
      || line.startsWith('deleted file ') || line.startsWith('similarity index ')
      || line.startsWith('old mode ') || line.startsWith('new mode ')) {
      continue;
    }

    if (line.startsWith('+')) cur.added++;
    else if (line.startsWith('-')) cur.removed++;
  }
  flush();
  return files;
}

module.exports = { RULES, HIGH_RISK, SELF_PATH, pick, findHighRisk, parseDiffStats, unquoteGitPath };
