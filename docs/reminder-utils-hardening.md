# 提醒接口与通用服务边界加固（P3-121）

范围：`routes/reminder.js` 与 6 个通用服务（`reminder-rules.js`、`path-guard.js`、`report-meta.js`、`photo-tags.js`、`csv.js`、`http-compress.js`）。
定位不变：孕程记只做记录 / 提醒，不做诊断承诺；家庭共用、零上云；本轮不改接口字段与既有成功路径。

## 1. 提醒写入口径（`services/reminder-rules.js` + `routes/reminder.js`）

- 标题：必须是非空字符串，去首尾空白后按 **Unicode 码点** ≤ 200，不按 UTF-16 误杀 emoji；拒绝 C0 / DEL / 零宽 / 双向控制符 / BOM。
- 备注：允许换行与制表符，拒绝其他控制与不可见字符，码点上限 5000，空串转 `null`。
- `pregnancy_id`：非空字符串、去空白 ≤ 128、无控制与不可见字符；GET 列表与 upcoming 区分「缺参」与「非法类型」。
- `trigger_date`：只收 `YYYY-MM-DD` 且必须是真实日历日期（1900–2100，UTC 回读校验），`2026-02-30` / 平年 2/29 / 不补零写法拒绝，不再让 JS 把日期滚到下月。
- `trigger_time`：只收 `HH:MM` 或 `HH:MM:SS`（00–23 / 00–59 / 00–59）。
- `priority`：缺省 `medium`，显式只允许 `high` / `medium` / `low`。
- 布尔：只收 `true/false/1/0/'1'/'0'`，`'false'` 不再被 truthy 存成 1。
- `reminder_type`：缺省 `custom`，仅小写字母开头的字母数字下划线 token；`source_type` 可空；`source_id` 只收字符串 / 数字、≤ 256。
- 请求体必须是普通对象：数组（含带属性伪数组）、原型非 `Object.prototype` 一律拒绝；更新只处理白名单字段，空更新报错，显式 `null` 可清空日期 / 时间 / source / notes。
- `upcoming.days`：只认纯十进制数字串（`1e2` / `3abc` / 数组 → 默认 7；`0` → 1；`>365` → 365）。
- 路由：POST 先校验、再预检孕期档案存在（不存在回「孕期档案不存在」，不再抛 FOREIGN KEY）；6 条 catch 统一固定中文「…失败，请稍后重试」，只经 `logger.error` 记细节，不把 `e.message` 拼进响应；`module.exports.rules` 保留给回归探针。

## 2. 路径守卫（`services/path-guard.js`）

- 拒绝含 NUL / 控制字符的路径字符串（旧实现 `realpathSync` 抛 `ERR_INVALID_ARG_VALUE` 被 catch 当合法放行）。
- `dirs` 非数组 fail-closed；过滤非字符串项并去重；允许目录本身不算文件，同前缀兄弟目录（如 `photos-evil/`）不能绕过。
- `catch` 只对 `ENOENT` / `ENOTDIR` 放行；权限失败 / 软链环 / 非法参数一律拒绝。
- 大小写折叠仅在 Windows / macOS 生效，fnOS（Linux）保持大小写敏感。

## 3. 报告元数据与响应头（`services/report-meta.js`）

- 统一 `toWellFormed` 处理孤立代理项：响应头 `encodeURIComponent` 不再抛 `URIError`；`rfc5987` 再兜一层。
- `safeFilename` / `buildStoredName` / `displayNameAfterConvert` 按 **Unicode 码点** 截断（不劈开 emoji）、保留 ≤12 字符扩展名、总长 ≤120；剔除零宽 / 双向 / BOM / C1 控制，控制符 / 引号 / 换行 / 反斜杠替换为 `_`；`.` / `..` / 全点号回落 `report` / `image`。
- `decodeUploadFilename`：含 `>0xFF` 的字符串原样返回，正常中文名不再被 latin1 二次破坏；纯 latin1 乱码仍正确还原。
- `reportFileSize`：只认有限正 number 或纯十进制数字串，`true` / `'0x10'` / `'1e20'` / 负数回落磁盘 stat。
- `classifyReport`：非对象 / 数组安全返回 `{}`；`file_type` 去前导点后再判图片 / PDF（`.JPG` 认成 jpg）。

## 4. 相册标签（`services/photo-tags.js`）

- `splitTags`：数组项只收字符串 / 数字（丢弃对象、布尔、嵌套数组、恶意 `toString`），数组元素内文本同样按分隔符拆开；顶层非字符串 / 数字返回空数组；单段按码点封顶 4096，片段最多 64 段。
- `normalizeTags`：剔除 C0/DEL/C1/零宽/双向/BOM/引号/反斜杠/尖括号；按码点截到 16 字不劈开 emoji；trim 后大小写不敏感去重、最多 8 个；空结果 `serializeTags` 返回 `null`。

## 5. CSV 公式注入（`services/csv.js`）

- `looksLikeFormula` 识别前导空白 / 不间断空格 / BOM / 零宽 / 双向字符之后的 `=` / `+` / `@`；制表 / 回车 / 换行前缀直接视为可疑（并继续按 CSV 规则加引号包裹）。
- 负号仅在后面是普通十进制整数 / 小数（`-1.5`、`-12`、` -1.5`）时保持原样；`-1e3` / `-0x10` / `-1.` 加单引号前缀。
- 既有 `escapeCsv` 引号双写与逗号 / 换行包裹行为不变。

## 6. 静态压缩缓存（`services/http-compress.js`）

- 新增并导出 `acceptsGzip`（解析 `gzip` / `x-gzip` / `*`、q 值 0–1、q=0 拒绝、畸形 q 按拒绝、显式 `gzip;q=0` 优先于 `*`）与 `etagMatches`（支持列表、弱校验器 `W/`、`*`）。
- `notWorthIt` 从无界 Set 改为有界 Map（上限 200，FIFO 淘汰），按文件 key 判断，文件重建后旧结论自动失效。
- 压缩缓存替换同一路径时不误删最旧条目；仅新增 key 且达到 200 条上限时淘汰。
- 中间件 304 改用 `etagMatches`，`stats()` 增加 `not_worth` / `not_worth_max` 信息，导出 `MAX_NOT_WORTH` 与 `_resetForTests` 供测试。

## 7. 验证证据（2026-12-23 P3-121 轮）

- 新套件 `tools/verify/verify_reminder_utils_hardening.js`：**97 通过 / 0 失败**，exit 0。
  - A 段 43 项（提醒规则 23 + 真实 HTTP 路由 20）：临时 DB + express 起服务，覆盖创建 / 更新 / 列表 / upcoming / 删除 / 坏日期 / 数组请求体 / 档案不存在 / 固定错误出口。
  - B 段 11 项：path-guard（含 NUL 拒绝、同前缀兄弟目录、`dirs` 非数组、软链、平台大小写）。
  - C 段 12 项：report-meta（孤立代理项、不可见字符、截断、文件大小、latin1 恢复、文件名转换、分类）。
  - D 段 10 项：photo-tags（数组过滤、分隔符、不可见字符、码点截断、上限、null 序列化）。
  - E 段 7 项：csv（前导空白 / BOM / 零宽 / 制表换行 / 负号例外 / 引号）。
  - F 段 14 项：http-compress（`acceptsGzip` / `etagMatches` / gzip / 304 / q=0 / `Vary` / notWorth 上限 / 重建恢复 / 缓存上限）。
- **Red Check**：将 6 个改前副本补丁后经 `PJ_RU_*` 环境变量注入，**54 通过 / 43 失败，exit 1**（日志 `tools/verify/.tmp/p3-121-red-run2.txt`）；失败覆盖旧提醒路由 11 项、path-guard 5 项、report-meta 11 项、photo-tags 8 项、csv 3 项、http-compress 5 项。
- **Break Check**：对 7 个文件注入 **61 处单点退化**，**61/61 全部被至少一条断言捕获**，exit 0（脚本 `tools/verify/.tmp/p3-121-break.js`，日志 `tools/verify/.tmp/p3-121-break-log.txt`）。
- 受影响既有套件：`verify_user_feedback_038` 203/0、`verify_checkup_report_view` 58/0、`verify_path_guard` 42/0、`verify_checkup_keepsake` 65/0、`verify_api_contracts` 4/0、`probe_route_load_fail` 10/0、`probe_push_schedule_impact` exit 0、`verify_rule_coverage` 8/8 通过。
- `probe_boundary_conditions` 229 通过 / 1 失败：唯一红为已登记的并行在途 P3-13（`routes/contraction.js` 抽取 COALESCE 后旧静态断言未同步），本轮未触碰该文件。
- Not run：`npm run build` / 全量回归 / 打包 / 真机与 WebView 实测（阶段 A 并行在途不构建，阶段 B 统一补验）；新套件暂未登记进并行脏的 `tools/verify/rules.js` 与 `run_all_suites.js`，待收束窗口补挂。