# 媒体与领域基础服务 8 模块边界加固（P3-125）

> 2026-12-23 · 打磨阶段 A · 数据零上云 / 家庭共用 / 不做租户隔离口径未变
> 范围：`media-types.js`、`sync-tables.js`、`heic.js`、`image-thumb.js`、`video-poster.js`、
> `media-exec.js`、`media-worker-child.js`、`dose-plan-service.js`
> 新增套件：`tools/verify/verify_media_domain_hardening.js`（85 项）

## 改动前取证（改前备份见 `tools/verify/.tmp/p3-125-pre-*.js`）

1. **media-types.js**：`MIME_BY_EXT` 是带 Object.prototype 的普通对象且未冻结；`mimeOf('photo.constructor')`
   返回 `Object` 构造函数（真值），路由会把它塞进 `res.setHeader('Content-Type', fn)` 抛 TypeError；
   `path.extname` 对超长路径无上限；映射表可被运行时改写。
2. **sync-tables.js**：`TABLES` 与每条元数据未冻结，任意模块可往白名单塞 `device` 或把 append 改成 upsert；
   `labelOf(123)` 返回数字而非字符串（日志/通知模板拼接不稳定）。
3. **heic.js**：`displayPathFor(null)` 返回 `"null.jpg"`、对象返回 `"[object Object].jpg"`；
   `convertToJpeg(src, null)` 解构 opts 抛 TypeError；源文件无大小上限（100MB+ 会整块读入 WASM）；
   目标同名路径存在目录/软链时直接返回 `cached:true`（目录被当缓存、软链可导致写出目录外）；
   写 `.jpg` 非原子，失败可能留半成品；`siblingOriginals` 把同名目录当原图，且在 Windows/macOS
   大小写不敏感文件系统上对同一文件返回最多 6 条重复路径。
4. **image-thumb.js**：`makeThumbnail(src, null)` 解构抛 TypeError；`maxSide=NaN/quality=NaN` 参数
   直接进缩放/编码导致失败；`maxSide` 无上下限、`quality` 无夹取；`thumbPathFor(null)` 返回
   `"null_thumb.jpg"`；解码前不校验像素上限（压缩炸弹可让 pngjs/jpeg-js 分配巨量 RGBA）；
   输出直写正式文件非原子、可穿过预置软链、失败留 `.tmp` 或半截文件。
5. **video-poster.js**：`posterPathFor(null/123)` 在 `path.dirname` 抛 TypeError；
   `makePoster(video, null)` 读取 `opts.seekSeconds` 抛 TypeError；`seekSeconds` / `maxSide` / `quality`
   未校验（NaN/负数/超大直接拼进 ffmpeg 参数与 `scale=` 滤镜）；`PJ_FFMPEG` 指向目录也被当可执行文件；
   ffmpeg 直接写正式封面路径、失败留半截；reason 未洗控制字符且无限长。
6. **media-exec.js**：超时环境变量用 `Number(env)` 解析，`'abc'`/空值/负数会得到 NaN/0，
   `setTimeout(NaN)` 立即触发 ⇒ 所有媒体任务瞬间超时；子进程 stdout/stderr 无上限累积；
   子进程返回 `null`/数组/标量时直接当结果返回，调用方访问 `r.ok` 抛 TypeError；
   串行队列无上限；`_spawnJob` 超时参数 NaN 不兜底。
7. **media-worker-child.js**：stdin 无上限（超大任务 JSON 占满子进程堆）；任务为 null/数组/标量时
   `job.op` 读取或模板拼接成 `未知任务: undefined/[object Object]`；`op` 非字符串同样被拼接；
   `src` 非字符串仍传进解码器；错误信息未清洗控制字符/未截断；结果序列化失败无兜底。
8. **dose-plan-service.js**：`parseWeekday('0x2')`/`'1e0'`/`'+1'`/`'2.0'` 被 `Number()` 收成合法星期；
   `planTimes` 对数组元素 `String(t)` 会调用恶意 `toString` 抛错、对象/数组可被 coercion 成时间点、
   数组长度无上限；`localDateOf(123)`/数组被 `String()` 成日期；`isPlanDueOn` 对数组 plan 返回 true、
   `is_enabled: 'true'/'false'/2` 被当启用、`frequency: ['daily']` 被当 daily、`week` 为字符串绕过校验、
   `start_week: true/[]/'0x10'/'1e1'` 被 `Number()` 收成合法孕周。

## 改动

- **media-types.js**：`MIME_BY_EXT` 改为 `Object.freeze(Object.assign(Object.create(null), ...))`；
  `mimeOf` 只接受非空字符串、路径长度 ≤4096、拒 NUL/控制字符、扩展名 ≤16、`extname` 异常兜底、
  只认自有属性；导出常量 `MAX_EXT_CHARS` 未变（内部常量）。
- **sync-tables.js**：`TABLES` 与每条 `{mode,label}` 全部 `Object.freeze`；`labelOf` 非字符串返回 `''`，
  已知表查自有属性返回中文，未知表名原样返回。
- **heic.js**：新增 `_validPath/_safeErr`；`displayPathFor/isHeicFile/siblingOriginals` 拒绝非字符串与
  控制字符；`siblingOriginals` 只收 `lstat.isFile()` 并用 `realpath`（Windows/macOS 折叠大小写）去重；
  `convertToJpeg` opts 归一、`quality` 只认 `(0,1]` 有限数字默认 0.9、源必须是普通文件且 `0 < size ≤ 100MB`；
  目标存在时只认非软链普通文件，目录/软链 fail-closed；结果先写同目录随机临时文件（`mode:0600, flag:'wx'`）
  再原子 `renameSync`，失败清理临时文件；导出 `MAX_INPUT_BYTES`。
- **image-thumb.js**：opts 归一；`_normSide` 夹 `[16,2048]`、`_normQuality` 夹 `[1,100]`；
  路径校验拒非字符串/控制字符；源必须是普通文件（`lstat`，拒绝软链）；新增 `_pngDimensions`（PNG IHDR）
  与 `_jpegDimensions`（JPEG SOF），解码前校验总像素 ≤4000 万，解码后再核一次；输出同目录临时文件
  （0600 + wx）→ 校验/改名，失败清理；导出 `MAX_PIXELS/_pngDimensions/_jpegDimensions`。
- **video-poster.js**：路径校验；`posterPathFor` 非法返回 `''`；`resolveFfmpeg` 只认普通文件（环境变量/which）；
  `makePoster` opts 归一、`seekSeconds` 只认 `[0,3600]` 有限数字、`maxSide` 夹 `[16,2048]`、`quality` 夹
  `[2,31]`；源必须普通文件（拒绝软链/目录/空文件）；先写同目录随机隐藏临时文件（`chmod 600` 后原子 rename），
  失败/超时清理；`_safeReason` 清洗控制字符并截 300 码点；保留既有 `scale=${maxSide}:${maxSide}:force_original_aspect_ratio=decrease`
  盒子约束模板；导出 `_safeReason/TIMEOUT_MS`。
- **media-exec.js**：新增 `_timeoutFromEnv(name, fallback)` 只认 1..3600000 的正整数，脏值回落默认；
  `_plainOpts/_cleanText/_normalizeResult`；路径入参严格校验并短路失败；子进程 stdout 上限 2MB、
  stderr 上限 64KB，超限立即 SIGKILL；返回行只接受 JSON 普通对象并统一清洗 reason/error/stderr；
  队列深度上限 64 队满快速失败；`_spawnJob` 超时预算非法回落 1000ms；保留 `result.peak_mb` 采纳与既有导出
  契约（新增导出 `_timeoutFromEnv/_spawnJob/_normalizeResult` 与上限常量供测试）。
- **media-worker-child.js**：stdin 上限 1MB 字符，超限 reject；`run` 校验 job 为普通对象、`op` 为字符串、
  `src` 为非空无控制字符字符串、`opts` 非对象归一 `{}`；未知任务错误为固定 `未知任务` 或截断 op；
  `_safeErr` 清洗控制字符截 500 码点；结果序列化 `try/catch` 兜底；`peak_mb` 钳非负整数。
- **dose-plan-service.js**：`parseWeekday` 数字只收 1..7 整数、字符串只收 `/^[1-7]$/`（trim 后）；
  `planTimes` 只收字符串项、过滤非法、数组 >64 项回落默认 `08:00`；`localDateOf` 只收字符串；
  `isPlanDueOn` 要求 plan 为普通对象、`is_enabled` 只认 `undefined/true/1/'1'`、`week` 只认有限 number
  （null/undefined 视为不校孕周）、`start_week/end_week` 走 `parseWeekBound` 只认有限 number 或纯十进制串、
  `frequency` 只认字符串/空值默认 daily；weekdays 解析继承 `parseWeekday` 严格化。

## 兼容性

- `media-types.MIME_BY_EXT` 仍是对象（冻结、无原型），已有 `MIME_BY_EXT['.jpg']` 读取不变。
- `sync-tables` 表清单内容不变，仅冻结；`labelOf(unknownString)` 仍原样返回。
- `heic/image-thumb/video-poster` 成功返回形状与路径命名不变；HEIC 仍保留原图并复用已有普通 `.jpg` 缓存；
  缩略图 JPEG/PNG + EXIF 方向逻辑未改；视频封面仍用 480×480 盒子滤镜。
- `media-exec` 保留 `makeThumbnail/convertHeic/runOcr/stats/_drain/_resetStats` 与 `result.peak_mb` 字符串锚点；
  `PJ_MEDIA_OCR_TIMEOUT_MS=40` 这类极小合法超时仍生效（下限 1ms）。
- `dose-plan-service` 路由已先行校验/归一，常规 daily/weekdays/interval2 判定与 7 天节奏不变；
  仅收紧了脏数据（非字符串/布尔/数组/非十进制串）与超长提醒时间数组。

## 验证

- 新套件 `node tools/verify/verify_media_domain_hardening.js`：**85 通过 / 0 失败 exit 0**
  （`tools/verify/.tmp/p3-125-run3.txt`，A 9 / B 6 / C 12 / D 12 / E 9 / F 12 / G 8 / H 17）。
- Red Check：改前 8 份备份复制为同目录临时副本 + `PJ_MD_*` 覆写 → **49 失败，exit 1**
  （`tools/verify/.tmp/p3-125-red-run.txt`）。
- Break Check：40 处单点退化注入 → **40/40 捕获，遗漏 0，锚点异常 0，exit 0**
  （`tools/verify/.tmp/p3-125-break.js`、`p3-125-break.log`）。
- 既有受影响套件：`test_image_thumb` 12/0；`verify_video_poster` 28/0 + 1 未执行（本机无 ffmpeg）；
  `verify_dose_family` 163/0；`verify_dose_rules` 17/0；`verify_readability` 20/0；
  `verify_server_domain_rules` 87/0；`e2e_heic` 35/0；`verify_report_ocr` 73/0。

## Not run

- `npm run build` / 全量回归 / fpk 打包 / 真机与 WebView 实测：阶段 A 并行在途期不构建、不打包，阶段 B 补验。
- `probe_media_watermark` 真机内存水位长跑、ffmpeg 真抽帧：本机无 ffmpeg，留阶段 B 真机补验；既有
  `verify_video_poster` 已记录「真实抽帧未执行」。
- 新套件 `verify_media_domain_hardening.js` 尚未登记进并行脏的 `tools/verify/rules.js` 与
  `tools/verify/run_all_suites.js`，待收束窗口补挂。