# 前端共享基础设施与 API 层边界加固（P3-130）

本轮范围：`frontend/src/utils/`、`composables/`、`stores/`、`main.ts` 与 `api/` 共 23 个模块。只做边界与一致性加固，不改既有接口契约与页面文案；不触碰并行在途文件（`views/`、`components/`、后端、APK）。

## 一、改动清单

### utils（5）
- `utils/debounce.ts`：新增 `normalizeDelay`（非有限/负数回落 300ms，小数取整，封顶 32 位 `setTimeout` 上限）；`debounce`/`throttle` 非函数参数抛 `TypeError`；包装函数新增 `.cancel()`；`debounce` 触发后清空 timer；`throttle` 先排冷却定时器再执行回调（回调同步抛错不会永久卡死冷却），`.cancel()` 清定时器并复位冷却。
- `utils/scroll.ts`：`normalizeBehavior` 只接受 `smooth|auto`；`from` 只认 `nodeType === 1`；`getComputedStyle` 抛错跳过；`scrollTo` 缺失/抛错降级 `scrollTop = 0`；`window.scrollTo` options 抛错降级 `(0, 0)`；无 window（SSR）直接返回。
- `utils/api-base.ts`：`getApiBase()` 对无 window / 无 location / pathname 非字符串回落 `/api/v1`；新增并导出 `encodeApiPathSegment(value)`：只接受 string / 有限 number，其余返回空串；`a/b?c#d` 编成 `a%2Fb%3Fc%23d`；孤立代理项替换 U+FFFD 后再编码，不抛 `URIError`。
- `utils/gestational.ts`：`calculateGestationalAge` 对 `null`/`undefined`/空白串直接返回 `unknown` 零值（防 `dayjs(undefined)` 变成今天）；`calculateGestationalAgeFromDueDate` 非字符串/空白返回 `unknown` 零值；`calculateDueDate` / `calculateDueDateFromConception` 非字符串/空白/无效日期返回 `''`（不再出现 `"Invalid Date"`）。保留 `gestationalAgeOn` 静态锚点。
- `utils/record-types.ts`：`categoryColor` / `categoryOf` 对非字符串/空串返回中性色 / `null`。

### composables（4）
- `composables/useResize.ts`：`readViewport` 非有限值归 0；`callback` 类型守卫；`onUnmounted` 先 `debouncedHandler.cancel()` 再移除监听（卸载后 150ms 定时器不再回写 ref / 回调）；`onMounted` 无 window 保护。
- `composables/useStableKeys.ts`：新增 `normalizeCount`（NaN/负数/非有限值归 0，小数取整，封顶 10000）；`removeAt` 忽略非整数/负数/越界（修复 `removeAt(-1)` 误删尾部）；`sync`/`reset` 使用归一 count（修复负数 `sync` 死循环与 `reset(-1)` 抛 RangeError）。
- `composables/usePhotoUpload.ts`：`options` 为 null / 非对象安全；`upload` 校验文件对象、非空 `pregnancyId`/`photoType` 并抛中文错误；`mediaType` 只接受 `photo|video` 白名单，否则按 `file.type` 推断；孕周 0..45 / 天 0..6 整数才追加；`milestoneType`/`checkupId`/`note` trim 后追加；接上 `photoApi.upload(formData, cb)` 进度回调并把 percent 夹 0..100；catch 时 progress 归 0，`uploading` 在 finally 复位；导出 `PhotoUploadOptions`。
- `composables/useGestationalAge.ts`：`startRealtimeTicker` 立即刷新 ticker 且重复调用不叠加 interval；引入 `getCurrentScope/onScopeDispose`，作用域销毁时清理 timer；保留 `onMounted/onUnmounted` 清理。

### stores / main（3）
- `stores/app.ts`：新增 `isThemeMode` 白名单；`readStored`/`setThemeMode` 忽略非法值且不写 localStorage；matchMedia 初始化包 try/catch 并检查 `addEventListener`/`addListener` 函数存在；`onScopeDispose` cleanup 包 try/catch；保留 `const effectiveDark = computed(` 与 `prefers-color-scheme: dark` 锚点。
- `stores/pregnancy.ts`：新增 `fallbackGestationalAge`（预产期优先、其次 LMP）与 `stageKeyFor`；`_gen` 请求代际防旧请求覆盖新档案；`fetchActivePregnancy` 代际失配时不应用结果、不关 loading；`fetchGestationalAge(expectedGen)` 校验 weeks 0..60 / days 0..6 为有限数，`total_days`/`days_until_due` 非法则补算，按 weeks/overdue/pre 推导 `stageKey`，非法响应与异常都走 fallback，无有效日期时清空旧孕周；`activatePregnancy` trim/空 id 抛「缺少孕期档案 ID」，成功后 `_gen++`、`_inflight = null`、loading=false 再拉取；`clearState` 递增代际并清 inflight/loading。
- `main.ts`：新增 `safeErrText`/`safeStack`/`safeProp`；Vue errorHandler、unhandledrejection、window error 对非 Error / toString 抛错对象 / 非字符串 stack / 抛错 src getter / 非字符串 message 都不二次崩；`stopImmediatePropagation` 包 try；启动日志对 `navigator.userAgent` 缺失/非字符串回落空串；保留 `'0.0.0'` 版本兜底与 `ResizeObserver loop` 过滤。

### api（11，全部路径段编码）
统一用 `encodeApiPathSegment` 编码所有路径 id/日期：
- `api/checkup.ts`：标准产检 CRUD、照片上传/列表/删除、自定义产检四动作、报告上传/from-nas/列表/删除/OCR、检查结果读取/保存；保留三个报告 URL 函数里的 `encodeURIComponent(reportId)`、`preview=1`、`download=1` 静态锚点。
- `api/checkup-schedule.ts`：完成/取消完成 itemId。
- `api/checklist.ts`：清单 CRUD、条目增改删、initDefault 的 id。
- `api/custom-record.ts`：update/remove 先把 id 编码再套模板，保留 `custom-record-types/${id}` 静态形态。
- `api/daily-record.ts`：by-date 日期、记录 update/delete 的 id。
- `api/diary.ts`：get/update/delete 的 id。
- `api/dose-plan.ts`：update/remove 的 id。
- `api/pregnancy.ts`：get/update/activate 的 id。
- `api/reminder.ts`：get/update/delete/complete 的 id。
- `api/sync.ts`：resolveConflict 的 id。
- `api/postpartum.ts`：单日记录 get/save/remove 的 recordDate 编码；records 的 limit 归一为有限正数 floor 并夹 1..365，否则默认 30。

## 二、验证证据

- 新增套件：`tools/verify/verify_frontend_shared_api_hardening.js`（esbuild 打包 TS → CJS 注入最小桩真实执行，共 **94 项断言**）：**94 通过 / 0 失败 exit 0**。
- Red Check：改前 23 文件副本（`tools/verify/.tmp/p3-130-pre/`，运行后不提交）：**31 通过 / 63 失败 exit 1**。
- Break Check：23 个单点退化突变逐个注入：**23 抓红 / 0 漏检**（见 `tools/verify/.tmp/p3-130-break.txt`，临时目录不提交）。
- 既有静态锚点 / 关联套件：
  - `verify_api_contracts.js` 4/0
  - `verify_upload_field_names.js` 8/0
  - `verify_checkup_report_view.js` 58/0
  - `verify_dark_mode.js` 13/0
  - `verify_record_entrypoints.js` 289/0
  - `verify_report_ocr.js` 73/0
  - `verify_stats_view.js` 196/0
  - `probe_boundary_conditions.js` 229/1（唯一失败为并行在途脏文件 `routes/contraction.js` 的 `end_time COALESCE` 静态断言，与本轮 23 文件无关）
- 类型检查：`verify_frontend_types.js` 仅剩并行在途基线 `src/components/settings/AuditCard.vue(14,52) TS2322` 1 处；本轮 23 个 TS 文件 0 错误。

## 三、Not run / 边界

- `npm run build`、全量回归、打包 fpk、真机 NAS/WebView 实测：阶段 A 并行在途期禁构建，留阶段 B 真机验证统一补验（重点：上传进度/取消、主题切换、孕周兜底、切档案、各 API 含特殊字符 ID 的真实请求）。
- 新套件暂未登记进 `tools/verify/rules.js` 与 `tools/verify/run_all_suites.js`（二者仍在并行在途 dirty 集合，不触碰；收束时补挂）。
- `record-types.ts` 的非字符串守卫属行为等价的防御性一致性收敛（改前 `Array.find` 对 null 也碰巧返回中性色/null），Red 模式该项通过，其余 22 模块均有行为差异可红。