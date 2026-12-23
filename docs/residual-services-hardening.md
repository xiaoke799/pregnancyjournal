# 收尾三服务边界加固（P3-126）

> 2026-12-23 · 打磨阶段 A · 数据零上云 / 家庭共用 / 不做租户隔离口径未变
> 范围：`device-channel.js`、`media-backfill.js`、`ocr-engine.js`
> 新增套件：`tools/verify/verify_residual_hardening.js`（50 项）

## 改动前取证（改前备份见 `tools/verify/.tmp/p3-126-pre-*.js`）

1. **device-channel.js（设备通道来源判定 / 开关读写）**
   - `_normIp` 用 `String(ip || '')`，无长度上限与控制字符清洗；`::ffff:` 前缀大小写敏感，
     `::FFFF:10.0.0.1` 不归并；`net.isIP` 未参与，`127.evil` / `127.999.999.999` 被 `/^127\./`
     直接当 loopback 放行；IPv6 仅用 `startsWith('fc'/'fd'/'fe8'…)` 判前缀，
     `fcnot-an-ip` 这类畸形串能通过 ula 分支；`LocalHost` 大小写不匹配 loopback。
   - `readSetting` 用 `!!o.enabled` / `!!o.allow_public`：脏 JSON 字符串 `"false"` 被当 true，
     `allow_public:"false"` 会意外放开公网来源；`enabled_at` 数字原样返回；`consent_at` 控制字符未洗。
   - `writeSetting` 不校验不白名单；`enable/disable/setAllowPublic` 的 `by` 对象/控制字符/超长原样落库；
     `enable({consent:'true'})` 字符串被 `!consent` 当同意；`enable(null)` / `disable(null)` /
     `setAllowPublic(false,null)` 解构抛 TypeError；`enable/setAllowPublic` 用 `!!` coercion；
   - `startListener` 只判 `if (!port)`，`-1` / `70000` / `1.5` 会交给 `srv.listen` 抛异常或行为未定，
     返回 `exception` 而非 `no-port`；`lastError` / 日志直接拼 `e.message` 未清洗截断。

2. **media-backfill.js（启动后媒体回填）**
   - `startMediaBackfill` 用 `Number(env || 3000)`：`'abc'` → NaN 被 `setTimeout` 当 0 立即执行；
     `'1e3'` → 1000；`'-5'` 被夹成 0；`Infinity`/超大值会触发 Node 超时溢出警告（实际 1ms）。
   - `_indexDir` 递归无深度与节点上限（大量空目录可无限下探）；`healPaths` 对 `null` 行 / 数字
     `file_path` 直接 `row.file_path` 或 `path.basename(123)` 抛错拖垮整轮；`fs.existsSync` 把目录当有效文件。
   - `_collectHeicJobs` 对 null 行 / 非字符串抛错，且 `fs.existsSync` 把 `.heic` 目录也排进转码任务；
     `_convertOne` 在 `result` 为 null / 缺 `jpegPath` 时抛 `result.ok` 或写 `undefined`；日志路径/错误未清洗。
   - `_backfillThumbnails` 对 null 行 / 数字路径 / 生成器抛错 / `makePoster` 返回 null 直接 reject；
     `healThumbPaths` 对非字符串行 `path.dirname(obj)` 抛错；`thumbnail_path` 末尾 `..` 可把候选
     拼到源文件目录外；目录也能被当有效缩略图沿用；日志未清洗。

3. **ocr-engine.js（本地记录单 OCR）**
   - `decodeImage` 直接 `fs.statSync`：非字符串 / 空路径 / NUL / 不存在 / 目录 / 空文件透出英文底层报错
     （`EISDIR`、`The "path" argument…`），未统一成中文口径；`readFileSync` 的 I/O 异常未兜底；
     超长未知扩展名原样拼进提示；解码后尺寸未复核。
   - `_readExifOrientation` 段长度可越过文件尾、未校验 TIFF 字节序头；`_peekImageSize` 只认小写扩展名；
     `_rotateRgba` / `_detTensor` / `_detectBoxes` / `_recTensor` / `_ctcDecode` 等内部处理函数
     无非法入参保护（空概率图、短数组、NaN 框/概率、负步长、越界步长等）。
   - `_detectBoxes` 无框数量上限（概率图噪声可产出大量框，rec 逐框推理拖垮 2 核 NAS）；
     `_ctcDecode` 无单行字符上限、首列 NaN 会吞掉后续有效字符；
     `recognize(srcPath, null)` 访问 `opts.detLimit` 抛错；`detLimit` 无上限可把 det 输入放大到原图尺寸。

## 改动

- **device-channel.js**
  - 新增 `_cleanText/_cleanStr/_isPlainObject`；`_normIp` 只接受字符串、去控制字符、限长 64、
    `::ffff:` 前缀大小写不敏感且余下必须 `net.isIP===4` 才归并。
  - `checkSource` 先经过 `net.isIP`：IPv4 loopback 仅合法 `127.*`（`127.evil/127.999` 不再放行）；
    IPv6 先合法再按首 hextet 位掩码判 `fe80::/10` 与 `fc00::/7`（`fcnot-an-ip/fc::zz/fe8x` 拒绝）；
    `localhost` 大小写不敏感；保留 `::1`、`fe80::1%eth0`、`fd7a:115c:a1e0::/48` 既有口径。
  - `readSetting/writeSetting` 严格布尔（只认 `=== true`）、字段白名单、时间字符串仅认字符串并清洗截断；
    `enable/disable/setAllowPublic` opts 归一（null 不抛）、consent 必须严格 true、allowPublic 严格布尔、
    `by` 清洗截断 ≤80；`startListener` 端口校验 1..65535 安全整数，非法回 `no-port`；
    `srv error` / catch / `_noteBlocked` / `status` 的 last_error 与 last_blocked_ip 全部清洗截断。
  - 导出补充 `_normIp/_cleanText/_writeSetting` 供回归测试，原有导出与 `KEY/CONSENT_VERSION` 不变。
- **media-backfill.js**
  - 新增 `_parseDelayMs`：仅认纯十进制非负整数，非法/负数/科学计数/Infinity 回落 3000ms，封顶 1 小时；
    `startMediaBackfill` 改用它；`_indexDir` 增 `MAX_DIR_DEPTH=32` 与 `MAX_SCAN_NODES=50000` 双预算。
  - 新增 `_cleanText/_safeErr/_isPlainRow/_isSafePath/_isExistingFile/_isSafeBasename/_isVideoRow`：
    普通文件（`lstat.isFile()`）才算有效媒体，目录/软链不参与自愈/任务/缩略图。
  - `healPaths` / `_collectHeicJobs` / `healThumbPaths` 对非数组、null、非对象、非字符串路径全部跳过；
    `_convertOne` 对非法 job / 转换异常 / null 结果 / 缺 jpegPath 一律返回 false 不写库；
    `_backfillThumbnails` 单张生成异常记 failed 继续，`makePoster` 返回 null 走正常失败计数；
    `healThumbPaths` 仅用合法 basename 在源文件同目录找同名文件且校验 dirname 未逃逸，目录不当缩略图；
    全部日志错误信息清洗截断 ≤200/240。
  - 导出补充 `_parseDelayMs/_isSafeBasename/_isExistingFile/_isVideoRow/_indexDir/_collectHeicJobs/_convertOne/_backfillThumbnails`，
    原有导出与关键静态字面量（`videoPoster.makePoster(row.file_path)`、`videoPoster.resolveFfmpeg()`）保留。
- **ocr-engine.js**
  - `decodeImage`：路径校验（字符串/非空/≤4096/无控制字符）→ `lstat` 只认普通文件且非空 →
    >30MB 拒绝 → `readFileSync` 异常兜底 → 扩展名白名单（超长未知扩展显示「未知」，常见 webp 仍保留 `.webp`）→
    文件头尺寸预检 → 解码后 `_assertDecodedDims` 复核，全部错误走既有中文口径。
  - 新增导出 `_readExifOrientation/_peekImageSize/_rotateRgba/_detTensor/_detectBoxes/_recTensor/_ctcDecode`
    及 `MAX_INPUT_BYTES/MAX_PIXELS/MAX_BOXES/DET_MAX_SIDE/REC_MIN_SCORE`；
    `_readExifOrientation` 校验段边界与 TIFF 字节序头；`_peekImageSize` 扩展名不区分大小写；
    `_rotateRgba` 坏 data 不抛；`_detTensor/_recTensor` 非法入参返回空/ null；
    `_detectBoxes` 非法入参返回 []、阈值非有限回落 0.3、最多输出 `MAX_BOXES=200` 框；
    `_ctcDecode` 校验 steps/classes/probs 长度、首列 NaN 回落 0、单行上限 `MAX_LINE_CHARS=4096`。
  - `recognize`：opts 归一（null/数组安全），`detLimit` 夹取到 `[32, DET_MAX_SIDE]`；
    det/rec 会话用 `try/finally` 保证 release；检测输出维度校验；rec 循环跳过空张量/非法输出，
    单行 score 非有限丢弃；保留既有识别流程与返回结构。

## 验证

- 新套件 `node tools/verify/verify_residual_hardening.js`：**50 通过 / 0 失败 exit 0**
  （D 17 / M 15 / O 18）。
- Red Check：改前三份副本（`tools/verify/.tmp/p3-126-pre-*.js` 临时复制到 services 同目录，跑完删除）
  → **5 通过 / 45 失败 exit 1**（设备通道来源/严格布尔/端口/入参，回填延迟/脏行/目录与 `..`，
  OCR 解码口径/EXIF/检测框/CTC 等均红）。
- Break Check：`tools/verify/.tmp/p3-126-break.js` 单点退化 **45/45 捕获，遗漏 0，锚点异常 0**。
- 既有回归：
  - `verify_report_ocr` **73/0**、`e2e_media_backfill` **20/0**、`test_image_thumb` 既有 12/0、
    `verify_video_poster` **28/0 + 1 未执行**（本机无 ffmpeg，真实抽帧留真机）；
  - `verify_sync_merge` **236/0**、`verify_device_guard` **35/0**、`verify_device_upload_hardening` **82/0**、
    `e2e_heic` **35/0**、`e2e_migrate_27_29` **11/0**、`e2e_video_backup` **28/0**、
    `verify_media_domain_hardening` **85/0**。
- staged 检查（`scan_secrets --staged`、`verify_harness_discipline --staged`、`gate --staged`）
  见本轮 commit body。

## Not run

- `npm run build` / 全量回归 / 打包 fpk / 真机 NAS 实测：阶段 A 工作区存在并行在途改动，按约定不构建不打包；
  留阶段 B 补验。
- ffmpeg 真抽帧：本机无 ffmpeg（`verify_video_poster` 1 项未执行），留真机。
- 新套件暂未登记进并行脏的 `tools/verify/rules.js` 与 `run_all_suites.js`，本轮手工单跑 + gate staged 选区。