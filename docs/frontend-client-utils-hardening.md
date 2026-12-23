# 前端客户端与工具边界加固（P3-129，8 模块 44 点）

> 本轮处于两阶段工作模式的 **阶段 A（打磨阶段）**：并行在途改动仍多，不跑 `npm run build` / 全量回归 / 打包。
> 改动前 8 个目标源码文件均为 clean 且被 git 跟踪；新增 1 个自包含验证套件、本文件，并在 `docs/open-findings.md` 追加 P3-129 closed 行。

## 一、取证与选型

2026-12-23 第 7 轮：前几轮（P3-123 ~ P3-128）已把干净的 Node 服务端模块基本扫完，本轮转向**前端基础设施与领域工具**。
这些文件被所有页面共享，且存在多个可复现的边界问题：

- `utils/format.ts`：`formatWeight` 对 NaN/Infinity/负数会输出 `NaN kg` 或抛 `toFixed` 错误；`formatGestationalWeek` 会把非法孕周/天数渲染成 `NaN周NaN天`；`formatBloodPressure` 对象/数组会渲染成 `[object Object]`；`getMoodEmoji/getMoodLabel` 用 `Number(mood)` 收 `'0x4'` / 数组 / `valueOf` 对象；睡眠质量/宫缩疼痛用 `String(q)` 把对象/数组/布尔当合法输入；`filled` 把空白串与 `NaN` 当成有数据。
- `utils/weight-unit.ts`：`weightToKg('   ')` 因 `Number(' ')=0` 把空白输入当作 0 kg；`Number('0x10')`/`1e2`/布尔/数组被接收；`weightDisplay` 接受负数与超 1000 kg；`setWeightUnit('JIN')` 静默改回 kg 并写坏存储；`storage` 事件不处理 `localStorage.clear()`（`key=null`），内存保留旧单位。
- `utils/record-visibility.ts`：自定义 id 只卡 `^cr_[a-z0-9]+$` 不限长；隐藏清单与登记自定义条目无上限；`hiddenRecordTypes` 直接暴露内部响应式数组引用，外部 `push` 可绕过 `persist()` 污染状态；`registerCustomRecordTypeIds` 对非数组/超长不设防；批量开关对非数组/非布尔抛错；`storage` 事件不处理 `key=null`。
- `utils/logger.ts`：`setLogLevel('verbose')` 把阈值设成非法值，`LEVEL_VALUE[level]` 比较恒为 false，导致所有级别日志都被放行；缓冲 `data` 保存调用方引用且遇循环对象/BigInt 时 `exportLogs()` 整段抛错；`getLogBuffer({limit:0})` 走 `slice(-0)` 返回全部；`limit` 负数/NaN/小数无归一；条目直接返回内部对象可被调用方改坏。
- `utils/image-compress.ts`：`fitImageDimensions` 对 NaN/Infinity/负数产生 NaN；尺寸先被夹到 8192 再缩放会把 12000×9000 挤成方图；`maxDimension<800` 时候选尺寸列表后面的 2048/1600 又超过上限；`options=null` 解构抛错；非法 `maxBytes`/`maxInputBytes` 可绕过 5MB/200MB 线；输出文件名直接取 `file.name` 不洗路径;`getContext` 抛异常透出英文原始错误；canvas 创建失败没有中文兜底。
- `utils/diary-html.ts`：`sanitizeDiaryHtml` 非字符串会传给 DOMPurify 强转；IMG 的 `data:`/`blob:` 只认无前导空白；`<a target="_blank">` 未补 `rel=noopener noreferrer`（reverse tabnabbing），非 `_blank` 的 target 也原样保留。
- `api/photo.ts`：`get/update/delete/fileUrl/thumbnailUrl` 把 id 原样拼进路径，`a/b?c#d` 可注入路径/查询；上传进度超过 100% 不夹取、负数也上报；`options=null` 解构抛错、`timeoutMs` 无上限。
- `api/client.ts`：成功拦截器对非鉴权纯文本（如网关登录页 HTML）与空串直接当成功返回，页面静默显示空列表；缺 `code` 对象/数组/null 也被返回；错误拦截器假定 `error` 一定是对象，reject 字符串/null 时二次崩溃；401 纯文本 `invalid token` 保留英文 axios 原文；`response.data` 类型未包含 string 时类型检查会把字符串分支窄成 `never`。

## 二、改动（8 模块 44 点）

### 1. `frontend/src/utils/format.ts`（9 点）

1. 新增 `toFiniteDecimal`：只接受有限 number 或纯十进制数字串，拒绝空白串/布尔/数组/对象/十六进制/科学计数/NaN/Infinity。
2. `formatWeight` 对非法/负数/超 1000 kg 返回 `--`，保留 `0.0 kg` 与一位小数。
3. `formatBloodPressure` 仅接受字符串，去控制字符/trim/按码点限 32，空值与非字符串返回 `--/--`。
4. `formatGestationalWeek` 只展示整数孕周 0~42、天数 0~6，越界/小数/NaN 返回 `--`。
5. `getMoodEmoji`/`getMoodLabel` 收口到 `moodScore`：只认 1~5 整数，拒绝 `'0x4'`/数组/对象/小数/越界。
6. `normalizeSleepQuality`/`normalizeContractionPain` 新增 `normalizeTextToken`，拒绝对象/数组/布尔/数字/Symbol 的隐式 `String()`，保留历史中文归一。
7. `getStatusColor`/`getStatusText` 对状态做类型守卫 + trim + 小写归一。
8. `parseServerTime` 非字符串/空白返回 Invalid Date（不再 `String(t)`）；容忍日期与时间之间多空格，纯日期不加 Z、无时区时间按 UTC。
9. `filled` 判据：字符串 trim 后非空才有效、数字必须有限、对象不算已填，保留 `0` 与 `true`。

### 2. `frontend/src/utils/weight-unit.ts`（5 点）

10. 新增严格非负十进制解析：拒绝空白串/十六进制/科学计数/布尔/数组/对象/负数/NaN/Infinity。
11. `weightToKg` 空白输入返回 null（修复 `Number(' ')=0` 的 0 kg 假值），并限制换算后 0~1000 kg。
12. `weightDisplay` 非法/负数/超 1000 kg 返回 null，保持 kg↔斤换算与 1 位小数。
13. `setWeightUnit` 只接受 `'kg'|'jin'`，非法单位直接忽略，不再静默重置/写坏 localStorage。
14. `storage` 事件处理 `key === null`（`localStorage.clear()`）时重新读存储回落 kg；非法 `newValue` 也回落存储语义。

### 3. `frontend/src/utils/record-visibility.ts`（5 点）

15. 自定义 id 增加 64 字符长度上限（保留既有 `^cr_[a-z0-9]+$` 形态与 6 位测试 id 兼容）。
16. `normalizeHidden` 限制扫描量（上限×4）与结果总数 500，去重、只留合法 id。
17. `hiddenRecordTypes` 返回 `.slice()` 副本，外部修改不再绕过 `persist()` 污染内部数组。
18. `registerCustomRecordTypeIds` 容忍非数组/非字符串/重复/超长 id，最多登记 64 个。
19. `setRecordTypesVisible`/`setRecordTypeVisible`/`showAll` 参数守卫（非数组/非布尔/非字符串不抛错、不误改），批量输入截断到上限；`storage` 事件处理 `key=null` 清空。

### 4. `frontend/src/utils/logger.ts`（6 点）

20. `setLogLevel` 校验白名单，非法级别忽略，不再让阈值比较失效放行 debug。
21. 新增 `safeText`/`cleanCategory`/`cleanMessage`：任意值安全字符串化（Symbol/Error/toString 抛错），去控制/零宽字符，类别 ≤40、消息 ≤4000。
22. 新增 `cloneForBuffer`：写入缓冲区前安全深拷贝，处理循环引用/BigInt/函数/Symbol/Date/Error/超深/超宽对象并跳过 `__proto__`/`constructor`/`prototype` 键。
23. `getLogBuffer`：`limit=0` 返回 `[]`、负数按 0、NaN 回落 50、小数取整、最多 200；返回条目副本与 data 副本；非法 level 过滤忽略。
24. 环形缓冲区上限 200；控制台输出包 try/catch，控制台不可用/抛错不影响业务留档。
25. `exportLogs` 安全 JSON 序列化（BigInt replacer + try/catch 兜底），循环对象/异常对象不再让导日志抛错。

### 5. `frontend/src/utils/image-compress.ts`（7 点）

26. `fitImageDimensions` 严格正整数/有限尺寸校验，非法值回落 1/默认值；高像素原图（如 12000×9000）先按原始比例缩放，不被先截成方图；输出尺寸夹在 1~8192。
27. `prepareDiaryImage` 的 options 归一：null/非对象安全；maxBytes 限制在 [1KB, 500MB] 且默认 5MB、maxInputBytes 必须 ≥maxBytes 且默认 200MB、maxDimension 16..8192、decodeTimeoutMs 1..300000。
28. 文件大小校验：null/非对象/NaN/负数/Infinity 抛中文「图片文件无效」；小文件原样返回不再因 options=null 崩溃。
29. 输出文件名经 `safeOutputBaseName`：去路径、控制字符、非法文件名字符，按码点限 80，空名回落 `diary-image`，正常名保持 `IMG_1234.jpg`。
30. 候选尺寸每档都 `Math.min(maxDimension, s)`，首档超限降档也不会放大到 2048/1600 等超过 maxDimension 的尺寸。
31. `loadImageElement` 校验环境/file/超时范围；超时/错误/成功都清定时器与事件回调，失败清 src，统一 `revokeObjectURL`。
32. canvas 创建/getContext 抛异常都转中文「当前浏览器不支持图片压缩」；canvas 位图在 finally 释放（width/height=0）；`canvasToJpegBlob` 校验无 toBlob/抛错/质量参数非有限并夹到 (0,1]；缺 `File` 时中文兜底。

### 6. `frontend/src/utils/diary-html.ts`（4 点）

33. `sanitizeDiaryHtml` 非字符串/null/空直接返回 `''`；`isDiaryHtmlContent` 非字符串返回 false（不再强转对象）。
34. IMG hook 同时清 `data:`（保留 `^data:` 探针锚点）与 `blob:`，trim 后大小写不敏感匹配。
35. `<a target="_blank">` 自动补 `rel="noopener noreferrer"`，已有 rel 去重合并。
36. 非 `_blank` 的 target 被移除；`javascript:` 链接继续被白名单 URI 规则清洗。

### 7. `frontend/src/api/photo.ts`（4 点）

37. 新增 `encodePhotoId`：`get/update/delete` 的路径 id 全部 `encodeURIComponent`。
38. `fileUrl`/`thumbnailUrl` 的 id 同样编码，`../x` 变成 `..%2Fx`，不再注入路径/query。
39. `onUploadProgress` 保留 `Number(e.loaded) || 0` / `Number(e.total) || 0` 锚点，百分比夹在 0~100，非法/负数 loaded/total<=0 忽略。
40. upload 的 `options` null/负数/Infinity 回落 120000ms，`timeoutMs` 封顶 30 分钟，`signal: options.signal` 透传保持。

### 8. `frontend/src/api/client.ts`（4 点）

41. 成功拦截器新增非 JSON 兜底：非鉴权纯文本（HTML 登录页/纯文本）→「服务端返回格式异常」，空串 →「服务端返回为空」，null/数组/缺数字 `code` 的对象 → 格式异常；保留 `typeof data === 'string'` 文本闸在 errno 之前与 `Promise.reject` 路径。
42. 新增 `AUTH_LOST_MESSAGE`/`AUTH_LOST_RE` 单点常量，401 纯文本 `invalid token`/`unauthorized`/`token expired`/中文过期措辞翻成「登录状态已失效：请刷新页面重新登录后再试」。
43. 请求/响应错误拦截器对非对象 reject（字符串/null）包成 Error 或「请求失败」，不再在 `.code/.response` 上二次崩溃；错误响应 `data` 类型放宽为 unknown，经 `errorDataMessage` 提取 message/errmsg 或鉴权纯文本。
44. 保留 code!=0 / 网关 errno / 401 网关 errmsg / 403 / 404 / 500 日志语义；响应类型补充 `| string` 修复 `never.trim()` 类型错误；网关鉴权探针四个静态锚点保持唯一出现（反例自检可红）。

## 三、验证

- 新套件 `tools/verify/verify_frontend_client_utils_hardening.js`（自包含，读 TS 源码用前端本地 esbuild 打包 + Node 最小桩执行，支持 `PJ_P3_129_*` 指向改前/退化副本）：
  - **72 通过 / 0 失败 exit 0**（日志 `tools/verify/.tmp/p3-129-run7.txt`）
  - Red Check（8 份改前源码副本）：**21 通过 / 51 失败 exit 1**（`p3-129-red.txt`）
  - Break Check（16 个单点语义退化）：**16/16 捕获，0 遗漏**（`p3-129-break.log`）
- 既有回归：
  - `verify_record_entrypoints.js` **289/0 exit 0**
  - `probe_timezone_display.js` **48/0 exit 0**
  - `probe_xss_sanitize.js` **24/0 exit 0**
  - `probe_gateway_auth_response.js` **9/0 exit 0**
  - `probe_long_task_timeouts.js` **49/0 exit 0**
  - `verify_user_feedback_038.js` **205/0 exit 0**
  - `verify_clinical_utils.js` **124/0 exit 0**
  - `verify_readability.js` **20/0 exit 0**
  - `verify_frontend_types.js` 仅剩 1 处并行在途 `src/components/settings/AuditCard.vue(14,52) TS2322`，本轮 8 个 TS 文件 0 错误（前次新增的 client.ts 3 处类型错误已修复）
- `gate --staged` / `scan_secrets --staged` / `verify_harness_discipline --staged` 在提交前私有 index 上执行，真实结果见 commit body。

## 四、Not run

- `npm run build`、全量回归、打包 fpk、真机 NAS / WebView / 手机相册实拍照片压缩实测：阶段 A 并行在途不构建、不打包；阶段 B 补验。
- 新套件暂未登记进 `tools/verify/rules.js` 与 `tools/verify/run_all_suites.js`：这两个文件当前仍被并行会话占用（dirty），不触碰；并行窗口收敛后补登记。
- `app/ui` 产物未重建，因此 `probe_gateway_auth_response` 的产物检查只覆盖既有构建；本轮前端源码改动需在阶段 B 统一构建后验证产物。