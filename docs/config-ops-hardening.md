# 配置 / 日志 / 推送 / 实时通道 / 存储迁移边界加固（P3-127）

> 2026-12-23 · 打磨阶段 A · 数据零上云 / 家庭共用 / 不做租户隔离口径未变
> 范围：`logger.js`、`routes/logs.js`、`routes/app-config.js`、`storage-migrate.js`、
> `routes/push-channel-router.js`、`routes/push.js`、`websocket.js`
> 新增套件：`tools/verify/verify_config_ops_hardening.js`（86 项）

## 改动前取证（改前副本见 `tools/verify/.tmp/p3-127-pre/`）

1. **logger.js（日志入口 / 落盘 / 降级）**
   - `log()` 直接用 `level.padEnd(5)`：传 `null` / 非字符串级别会先抛 TypeError 被外层吞掉，整条日志丢失；
     级别大小写不一致时 `LOG_LEVELS[level]` 为 undefined，`undefined < CONFIG.level` 为 false 却被当有效级别。
   - `category` / `message` 不洗控制字符、不限长：含换行的分类把单行 JSONL 与控制台打花，超长栈整段落盘。
   - meta 可覆盖保留字段 `ts/level/cat/msg`；可带 `__proto__` / `constructor`；无键数上限；
     `JSON.stringify(meta)` 遇循环引用会在控制台分支抛错并被外层 catch 吞掉整条日志。
   - `_flush()` 降级 JSON 用 `{category, message}`，而 entry 字段是 `cat/msg` ⇒ 降级行落出来全是 undefined。
   - `localTimestamp(invalidDate)` 输出 `NaN-NaN-...`；`request(null)` 读 `reqInfo.status` 抛错被吞，HTTP 日志丢失。

2. **routes/logs.js（日志查询 / 清理 / 统计）**
   - `parseLines` 用 `Number(req.query.lines)`：`1e3` / `0x10` / `10.5` 被当合法条数，数组被 coercion；
   - `level/category/search` 直接取 query：数组/对象进入 `.toUpperCase()` / `.toLowerCase()` 抛错或变 `a,b`；
     `source` 任意值透传；GET 遇到数组 query 时筛选函数打挂回 1001。
   - `readJsonl` 只把非 JSON 行当 RAW，JSON `null` / 数字 / 数组进入后 `entry.level` 读取抛错；
     RAW 行绕过 level/category 过滤；缺 level/cat 的脏行蒙混过关。
   - `listLogFiles` 单文件 stat 失败拖垮整张表，目录型 `.log` 被当普通日志列出来。
   - DELETE `/logs` 对 `logDir` 里「名字带点」的文件无差别 unlink：会删掉 `notes.txt`、
     当前 `app.jsonl/error.jsonl` 也被删而不是清空（后续追加行为取决于重新建文件）。
   - `summarizeLevels` 用普通对象接收脏 level：`__proto__` / `constructor` 撞原型或丢计数。

3. **routes/app-config.js（通用配置 / setup / check-path）**
   - 通用配置 key 不校验：控制/零宽字符、超长 key、`__proto__/constructor/prototype/__hidden_keys` 可写；
   - value 只透传：对象/数组/`undefined`/`NaN`/`Infinity` 交给 sql.js，数组被存成 `"x"`、对象变 `[object Object]`；
   - GET 整表直接把 key 赋给普通对象：危险键可污染原型或把隐藏计数撞掉；
   - setup 的 `storage_dir/stage/baby_name` 不校验类型/控制字符/长度：对象、超长、控制字符原样落库；
     `storage_dir` trim 前的空白被存进配置；`req.body=null` 解构抛 TypeError 回英文。
   - check-path 不校验 path 长度/控制字符：NUL 串落到 `目录不可写` 而非明确拒绝，超长串透传；
     指向普通文件时落到 EEXIST 只报含糊「目录不可写」；探针名固定可预测且清理只靠顺序执行。

4. **storage-migrate.js（旧数据目录迁移）**
   - `_copyDir` 直接调时目标目录未建导致顶层文件 ENOENT；目标位于源目录内部无守卫，会递归自我复制；
   - 数据库路径改写用字符串拼 SQL：表名/列名未引用、LIKE 中 `%`/`_`/`\` 未转义（Windows 路径常含下划线，
     通配符会误匹配并错改）；`UPDATE` 异常被 catch 吞掉，`rewriteOk` 仍为 true ⇒ 失败仍落迁移标记，
     下次启动 early-return 永久不再修正数据库路径；读取 sqlite_master 失败也继续。
   - `migrateStorage` 未拒绝目标落在旧数据目录内部的场景。

5. **routes/push-channel-router.js / routes/push.js（推送路由）**
   - `Number(limit)` 收下 `1.5`/`1e3`/`0x10`/数组；`filter` 任意值透传给引擎；
   - `send-checkup-reminder` 的 `checkup_name` 缺省 ⇒ 日志标题出现 `产检提醒: undefined`；
     query 数组被模板拼成 `a,b`；null 值进正文出现 `null` / `undefined`；日期字段不校真实日历；
   - POST config 接受 `null`/数组 body 并调用引擎；daily-push 的 `pregnancy_id` 可为对象/数组/超长/控制字符；
     retry 的 id 可为控制字符/空；通用 test channel 不校格式；logs 的 channel 不洗控制字符/不限长。
   - `/push/channels` 遇 engine 返回非数组直接 `.map` 抛错；daily-push 遇非数组/空结果返回成功空列表；
     结果名称/失败原因与顶层错误 message 未清洗不限长，控制字符与超长失败原因直出前端。

6. **websocket.js（实时通道）**
   - 无连接上限；`wss` 无 `error` 监听；`?type=TIMER` 大小写不匹配回落 main；
   - fnos 网关认证头直接取 `x-trim-userid`：空白串放行、重复头被 Node 合并成 `"a, b"` 后仍当合法身份、
     超长/控制字符放行；
   - `server.on('upgrade', ...)` 匿名监听在 server.close 时不移除 ⇒ 监听泄漏；心跳 interval 清理缺失
     （本版原已 clearInterval，但 upgrade 监听与 wss.close 未收口）。

## 改动（7 模块 / 26 个打磨点）

- **logger.js**
  1. 新增 `normalizeLevel`：字符串 trim+大写、仅认 LOG_LEVELS 白名单，非法/null/对象回落 INFO；
  2. 新增 `cleanLogText`：控制/零宽/双向/BOM 压成单空格、trim、按码点限长（分类 60、消息 4000）；
  3. meta 最多 50 键、键名 ≤64 且无控制字符、跳过 `ts/level/cat/msg/__proto__/constructor/prototype`；
  4. 控制台 stringify 循环 meta 时回落 `[meta 无法序列化]`，落盘 entry 不再因循环 meta 丢日志；
  5. `_flush` 降级 JSON 字段修正为 `cat/msg`；`localTimestamp` 非法 Date 回落当前时间；
  6. `request(null)` 安全兜底并清洗 method/path；导出 `_localTimestamp/_normalizeLevel/_cleanLogText`。

- **routes/logs.js**
  7. 新增 `parseLinesParam`：数字只认非负安全整数（0→1、负数回默认），字符串只认 1..5000 纯十进制（超长→5000）；
  8. 新增 `cleanFilterText`（单值字符串、去控制字符、码点限长、可选大写；数组/对象→null）与 `parseSource`（仅 app/error/all）；
  9. `readJsonl` 把非对象/坏 JSON 统一成 RAW，并让 RAW 同样经过 level/category/search 过滤；缺 level/cat 不再蒙混；
  10. `listLogFiles` 单文件 stat 失败跳过、只回普通文件；`isRotatedLogFile` 只认 `app.N.jsonl` / `error.N.log`；
  11. `clearLogFiles` 保留并清空当前 app/error 文件、只删轮转历史、不动 `notes.txt` 等非日志；
  12. `summarizeLevels` 用 null-prototype 并将危险 level 归 UNKNOWN；GET/DELETE/stats 全部接入新 helper。

- **routes/app-config.js**
  13. 新增 `normalizeConfigKey`（trim、≤128 码点、无控制/零宽、拒绝危险键与 `__hidden_keys`）；
  14. 新增 `normalizeConfigValue`（字符串/有限 number/boolean → TEXT，≤100000 码点，拒绝对象/数组/NUL/NaN/Infinity）；
  15. 新增 `isReservedKey` / `isHiddenKey`：保留前缀大小写不敏感、`secretary` 不误伤；整表读取逐键隐藏并计数；
  16. `validateSetupField`：storage_dir ≤1024、阶段 ≤32、小名 ≤40，非字符串/控制字符拒绝并 trim 落库；
  17. check-path：path ≤4096 且无控制字符；存在但非目录明确返回「路径不是目录」；随机探针名 + finally 必清理；
      补充 EEXIST/ENAMETOOLONG/ELOOP 中文口径，导出 8 个 helper。

- **storage-migrate.js**
  18. 新增 `_quoteIdent`（双引号转义）与 `_escapeLike`（转义 `\ % _`）；SQL 表/列名引用、LIKE 带 `ESCAPE '\'`；
  19. 新增 `_rewriteDbPaths`：同时改写正斜杠与原生反斜杠路径，UPDATE 失败置 `ok=false`，表清单读取失败返回 ok=false；
  20. `_copyDir` 自带目标目录创建、目标位于源目录内部拒绝复制并计 failed；`migrateStorage` 目标在旧目录内提前跳过；
      改写/复制失败均不落迁移标记，下次启动可重试。

- **routes/push-channel-router.js**
  21. 新增 `parsePushLogLimit`（纯十进制 1..2000，其余/数组回 300）与 `normalizePushFilter`（all/today/week7）；
  22. 新增 `cleanQueryText` / `normalizePregnancyId` / `normalizeLogId`（去控制/零宽、合并空白、码点限长、≤128）；
  23. 新增 `parseCheckupReminderQuery` / `buildCheckupReminderContent`：名称缺省「产检」、数组 query 忽略、
      字段限长、日期走 `config.isValidDate` 校验；日志标题不再出现 `undefined`；POST config 拒非对象 body；
      daily-push/push-logs/retry/send-checkup-reminder 全部接入严格解析。

- **routes/push.js**
  24. 复用渠道 helper；`channelList` 非数组兜底 `[]`；logs limit/filter/channel 严格解析（channel 清洗 ≤64）；
  25. retry/test/daily-push 参数校验（非对象 body、pregnancy_id 对象/数组/超长/控制字符拒绝、test channel 仅 `[A-Za-z0-9_]{1,40}`）；
  26. `pushToAllChannels` 非数组/空数组回 1002；结果 name/message 与顶层错误 message 清洗限长 300，noChannel 仍映射 1001。

- **websocket.js**
  - 连接上限 `MAX_CLIENTS=200`，超限在 `handleUpgrade` 前回 503；`wss.on('error')` 日志兜底；
  - fnos 认证头仅接受 string、trim 非空、≤128 且不含控制字符/逗号（拒绝 Node 合并的重复头 `a, b`）；
  - `rawType` trim+小写后匹配白名单；`upgrade` 用具名 `onUpgrade` 并在 server close 时卸载监听、clearInterval、`wss.close()`；
  - 保留既有探针静态契约字符串与两条网关路径判断行。

## 验证

- 新套件 `node tools/verify/verify_config_ops_hardening.js`：**86 通过 / 0 失败 exit 0**
  （L 10 / G 16 / A 22 / S 13 / P 23 / W 5，含 logger 子进程、真实 sql.js 路由、stub 推送引擎、真实 HTTP upgrade）。
- Red Check：改前 7 份副本（`git show HEAD:` 导出，临时放到同目录，跑完删除）
  → **8 通过 / 78 失败 exit 1**（`tools/verify/.tmp/p3-127-red-run.txt`）。
- Break Check：`tools/verify/.tmp/p3-127-break.js` 单点退化 **45/45 捕获，遗漏 0，锚点异常 0**。
- 既有回归：
  - `probe_websocket_hardening` **39/0**；`verify_push_log_limit` **20/0**；
  - `t16_storage_migrate` **24/0**；`e2e_push_config_backup` **43/0**。
- staged 检查（`scan_secrets --staged`、`verify_harness_discipline --staged`、`gate --staged`）见本轮 commit body。

## Not run

- `npm run build` / 全量回归 / 打包 fpk / 真机 NAS 实测：阶段 A 工作区存在并行在途改动（约 150 条），按约定不构建不打包；
  留阶段 B 补验。
- 新套件暂未登记进并行脏的 `tools/verify/rules.js` 与 `run_all_suites.js`，本轮手工单跑 + gate staged 选区。