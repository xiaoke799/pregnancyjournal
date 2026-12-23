# 配置 / 产检排期 / 产检记录边界加固（P3-128）

> 2026-12-23 · 打磨阶段 A · 数据零上云 / 家庭共用 / 不做租户隔离口径未变
> 范围：`app/server/node/config.js`、`app/server/node/routes/checkup-schedule.js`、
> `app/server/node/routes/checkup.js`
> 新增套件：`tools/verify/verify_checkup_schedule_config_hardening.js`（69 项）
> 基线：HEAD `bb7324c`；改动前 3 个目标文件均为 clean（工作区其余约 149 条为并行会话在途改动，未触碰）

## 改动前取证

1. **`config.js`（日期 / 本地时间 / 共享路径 / 端口装配）**
   - `isValidDate` 只卡 `YYYY-MM-DD` 正则，不卡年份上下界；`Date.UTC(0..99)` 会把 0–99 年映射到 1900+，
     年份校验不可靠。
   - `localToday(d)` / `localFileTimestamp(d)` 直接调用 `d.getFullYear()` 等方法：传 `new Date('bad')`、
     `null` 或非 Date 会输出 `NaN-NaN-NaN` 或直接抛 TypeError。
   - `sharePathEntries(raw)` 对非字符串 / 非数组（Symbol、普通对象）会落到字符串/分隔符分支或产出
     `[object Object]` / `Symbol(x)`；不去重、不限条数、不清洗控制字符与 NUL、不限单条长度，
     label 可带换行并无限长。
   - 端口直接 `parseInt(process.env.X) || 默认`：`3867abc`、`0x10`、`1.5`、`70000`、负数等被部分接受或绕过默认；
     设备/发现端口 `0` 表示关闭，需要与非法输入区分（`DEVICE_PORT` 还混用旧 `PJ_DEVICE_PORT`/默认 0 口径）。

2. **`routes/checkup-schedule.js`（产检排期读取 / 完成标记 / 日期映射）**
   - 无 id 归一 helper：`pregnancy_id` / `item_id` 传数组、对象、控制字符、超长、含 `%` / 空格等原样进 SQL 参数或
     `LIKE` 模式；`checkup_schedule.json` 坏数据（null、重复 id、`__proto__`、非法 id、周数越界/倒挂、items 非数组）
     原样返回前端。
   - `GET /checkup-schedule/completed-weeks`：`Number(null)` 为 0，`Number('abc')` 为 NaN，布尔/对象被强转，
     且未校验 `pregnancy_id`；数组 query 直接透传。
   - `GET /checkup-schedule`：`completed_at` 直接赋值普通对象，`__proto__` 等危险键未跳过；`pregnancy_id` 不校验格式。
   - `PUT /:item_id/complete`：`existing = await db.queryOne(...)` 漏写 `await`（旧代码为 pending Promise），
     `LIKE` 中 `_` / `%` / `\` 未转义、无 `ESCAPE`，item_id 未校验；`is_completed` 用 truthy 判断。
   - `DELETE /:item_id/complete`：参数未校验；查询 remaining 时未选 `id`，`undoneIds` 拿不到列；
     脏 rows 未过滤。
   - `POST /checkup-schedule/schedule-date`：不校验 raw 类型，`trim()` 前控制字符/尾换行可混入，
     pid/sid 未归一，日志未截断。
   - `GET /checkup-schedule/dates`：返回普通对象，脏 `schedule_id`（`__proto__` 等）与空日期会被收进映射；
     数组 query 未拒绝。

3. **`routes/checkup.js`（产检记录 / 照片 / 自定义产检 / 报告 / 结果接口）**
   - 多个写接口直接解构 `req.body`：传 `null` / 非对象请求体回英文 TypeError 或 500；
     `pregnancy_id` / `checkup_date` / `gestational_week` 等类型与范围不校验，对象/数组可进 SQL 绑定。
   - `POST/PUT /checkups`：`gestational_week=abc`、`weight`/`fetal_heart_rate` 越界或对象、
     `notes` 超长/控制字符、`blood_pressure` 对象均可入库；PUT 无字段白名单/partial 口径。
   - `POST/GET/PUT/DELETE /checkups/custom*`：`name` 可传对象、`items` 非数组/超大、日期非真实日历、
     id 未校验；GET 全表把每条 `id + name` 打进日志（隐私泄露）；catch 回 `e.message` 英文原文。
   - 照片接口：note 未清洗限长、id 未校验、日志未截断、异常文案透传内部错误。
   - 报告接口（上传/OCR/下载/删除/from-nas）：id 未统一 `_isSafeOwnerId` 校验；`checkup_type` /
     `report_category` / `sub_item` 未限长；`from-nas` 在校验字段前先查 NAS 路径（错误优先级错位）；
     下载非法 id 的响应口径与其它报告接口不一致；catch 文案透传内部错误。
   - 数值项解析 `_sanitizeResultLabs`：`name` / `unit` / `category` 接受对象或未洗控制字符、不限长；
     `value` 用 `Number()` 接受 `0x10` 等非十进制字符串；缺少数值/名称的错误口径不统一。
   - `GET /checkups/results`、`GET/PUT /checkups/:id/result`：`pregnancy_id` 未校验；
     `items`/`labCounts`/`scheduleById` 用普通对象接收 DB 脏键；`result_text` 可传对象、不洗 NUL/控制字符、
     不限长；`checkup_date` 未拒控制字符；catch 透传英文。

## 改动（3 模块 / 24 个打磨点）

### `config.js`（6 点）

1. 新增 `_validDateObj(d)`：仅接受有限时间 `Date`，非法/`null`/非 Date 回落当前时间；
   `localToday` / `localFileTimestamp` 全部接入，不再输出 `NaN` 或抛错。
2. `isValidDate` 收紧：必须是 10 位字符串且匹配 `^\d{4}-\d{2}-\d{2}$`；年份限 1900..2100；
   用 `new Date(0)` + `setUTCHours(0,0,0,0)` + `setUTCFullYear(y,m-1,d)` 反推年月日，
   避开 `Date.UTC(0..99)` 映射 1900+ 的历史坑。
3. 新增 `_cleanOneLine(raw, maxLen)`：清洗控制/零宽/双向/BOM 字符并 trim，按码点限长。
4. `sharePathEntries` 类型守卫：只接 string / array，`null`、Symbol、普通对象等返回 `[]`；
   数组内仅收字符串或非数组对象（对象 path/label 按单条清洗）。
5. `sharePathEntries` 上限与清洗：最多 32 条、按清洗后 path 去重、单条 path ≤4096、
   label 清洗控制字符/NUL 并 ≤100；保留 JSON 数组 / 单对象 / `path.delimiter` 分隔清单解析。
6. 新增 `parsePort(raw, fallback, allowZero)`：只认整数或 1..5 位纯十进制字符串；
   `PORT`/`TRIM_SERVICE_PORT` 走 `allowZero=false`（默认 3867），`DEVICE_PORT`（默认 0）、
   `DISCOVER_PORT`（默认 7802）走 `allowZero=true`；非法串/小数/负数/越界回落默认；导出 `_parsePort`。

### `routes/checkup-schedule.js`（8 点）

7. 新增 `SAFE_ID_REGEX`、`DANGEROUS_KEYS`、`normalizePregnancyId`（trim、1..128、单值字符串）、
   `normalizeScheduleItemId`（trim、1..64）；数组/对象/控制字符/空白/危险键均拒。
8. `getSchedule` 缓存改为 `_cleanScheduleList(list)`：过滤 null/非对象/非法 id/重复 id/危险 id；
   `week_start`/`week_end` 转整数并钳制 0..50，`week_end >= week_start`；`items` 只留字符串/非数组对象且 ≤60 条；
   加载失败日志只带 `e.message`。
9. `GET /checkup-schedule/completed-weeks`：校验 `pregnancy_id`（缺失/格式错分别 1001）；
   `weeks` 只保留非 null/非空/非布尔/非对象的有限数字，修复 `Number(null)=0`。
10. `GET /checkup-schedule`：`pregnancy_id` 传了但格式错回 1001；`completed_at` 用 `hasOwnProperty`
    并跳过危险键；无档案分支仍返回清洗后的排期本体（保留既有「不白屏」口径）。
11. `PUT /:item_id/complete`：规范化并校验 item/pregnancy 参数（缺/格式错 1001）；补 `await db.queryOne`；
    `notes LIKE ? ESCAPE '\'` + `_escapeLike(item_id)`；`existing.is_completed` 用 `Number(...) === 1`；
    items 安全化并 `itemNamesStr.slice(0, 2000)`；保留静态契约 `existing = null;`、
    `if (existing && !checkupIdentity.tagIsFresh(existing, item)) {`、`summarizeCompleted(completedCheckups, schedule)`。
12. `DELETE /:item_id/complete`：同套参数校验；过滤脏 rows；remaining 查询补选 `id` 使 `undoneIds` 生效；
    响应 item_id 用规范化值。
13. `POST /checkup-schedule/schedule-date`：先校验 raw 类型并归一 pid/sid；`date` 含任何控制字符直接 1001，
    `trim()` 后走 `config.isValidDate`；写入用清洗后 pid/sid/date；日志截断。
14. `GET /checkup-schedule/dates`：校验 `pregnancy_id`；内部 `Object.create(null)`，跳过 null/非对象/
    非法或危险 `schedule_id`/空日期，返回仅含合法键；导出 `_helpers` 供验证套件复用。

### `routes/checkup.js`（10 点）

15. 新增统一入参 helper：`_isPlainObject`、`_cleanText`（控制/零宽/BOM 压空格、按码点限长、多行保留 `\n`）、
    `_cleanOptionalText`、`_cleanId`、`_cleanDateValue`（拒任何控制字符、严格日期）、
    `_parseNumberField`（只收 number/十进制数字串，可 integer/范围/null）、`_parseScalarText`、
    `_parseBool01`（0/1/true/false）、`_logText`。
16. `_parseCheckupPayload`（POST/PUT 共用）：非对象请求体「请求体格式不正确」；create 缺必填保持
    「缺少必填字段」；pid 严格；日期严格；孕周整数 0..50、日 0..6；hospital ≤100、notes 多行 ≤4000、
    checkup_type ≤64、blood_pressure ≤32；体重 0..500、胎心 0..300、宫高 0..200、腹围 0..300；
    布尔字段归 0/1；PUT partial 只校验出现字段。
17. `_parseCustomPayload`：pid/name（1..100）严校验；checkup_date 可空但必须真实合法；
    notes 多行 ≤2000；items 必须数组、≤60 条、`JSON.stringify` ≤20000；is_completed 0/1。
18. `_sanitizeResultLabs`：name/unit/category 只收 string/number（对象拒绝），清洗控制字符，按码点限
    40/20/40；value 字符串只认十进制/科学计数（拒 `0x10`）；status 白名单四值；错误口径中文明确。
19. `/checkups` CRUD 全面接入校验：POST/PUT/DELETE/GET 参数校验；`GET /checkups/:id` UUID 匹配额外限长
    ≤64；catch 统一回中文固定文案；保留分页/静态契约（`require('../services/paging')`、无 `parseInt(page_size)`）。
20. 照片接口：id 用 `_isSafeOwnerId`/`_cleanId` 校验，note 清洗 ≤500，日志截断，catch 中文固定文案。
21. 自定义产检全套接口（POST/GET/PUT/DELETE/complete/uncomplete）：接入 `_parseCustomPayload`；
    删除 GET 全表把 id+name 写日志的隐私泄露；catch 中文固定文案。
22. 报告接口：新增 `_isSafeOwnerId` 统一校验报告/归属 id；checkup_type/report_category ≤64、
    sub_item ≤100；download 非法 id 回 400「无效的ID格式」，OCR/delete 回 1001；
    from-nas 先清洗 nas_path ≤4096/checkup_type ≤64/report_category ≤64/sub_item ≤100 再走路径白名单与复制；
    catch 中文固定文案；保留 CSP/sandbox 与 `reportMeta` 静态契约。
23. 结果接口：`GET /checkups/results`、`GET/PUT /checkups/:id/result` 严格校验 pregnancy_id/id；
    items/labCounts/scheduleById 改 null-prototype 并跳危险键；PUT result_text 必须 string（拒对象）、
    清洗 NUL 等控制字符、按码点 ≤1000；checkup_date 拒控制字符；catch 中文固定文案。
24. 导出 `router._helpers`（`_isPlainObject`、`_cleanText`、`_cleanOptionalText`、`_cleanId`、
    `_cleanDateValue`、`_parseNumberField`、`_parseScalarText`、`_parseBool01`、`_logText`、
    `_parseCheckupPayload`、`_parseCustomPayload`、`_sanitizeResultLabs`、`_extractScheduleResultText`、
    `_composeResultNotes`）供套件直接验证；保留 `checkup_identity`、`write-queue` 写队列等多语句约束。

## 验证

- 新套件 `node tools/verify/verify_checkup_schedule_config_hardening.js`：**69 通过 / 0 失败 exit 0**
  （C 16 / S 16 / K 37；子进程 stub db + 临时 fixture，支持 `PJ_CSC_CONFIG`/`PJ_CSC_SCHED`/`PJ_CSC_CHECKUP`
  指向改前或突变副本做 Red/Break）。
- Red Check：用 `git show HEAD:` 导出 3 份改前副本到同目录临时文件，环境变量指向后跑新套件
  → **6 通过 / 63 失败 exit 1**（`tools/verify/.tmp/p3-128-red.txt`，跑完已删除副本）。
- Break Check：`tools/verify/.tmp/p3-128-break.js` 对 3 个文件做 10 个单点语义退化
  → **10/10 突变被套件抓住**，遗漏 0（`tools/verify/.tmp/p3-128-break.log`）：
  - B1 年份边界放宽 → 68/1；B2 共享路径去重失效 → 68/1；B3 端口上限放宽 → 67/2；
  - B4 LIKE 转义失效 → 67/2；B5 pregnancy_id 校验放宽 → 67/2；B6 排期清洗去重/危险键失效 → 67/2；
  - B7 日期退化为仅正则（接收 2026-02-30）→ 66/3；B8 数值项接受 0x10 → 68/1；
  - B9 文本限长加倍 → 66/3；B10 result_text 对象被吞成空串 → 67/2。
- 既有相关套件（全部实跑）：
  - `verify_checkup_identity` **25/0**；`verify_checkup_schedule_data` **264/0**；
  - `verify_config_ops_hardening` **86/0**；`verify_restore_code` **128/0**；
  - `verify_checkup_report_view` **58/0**；`verify_checkup_sorting` **25/0**；
  - `verify_checkup_reports_pdf` **56/0**；`verify_report_ocr` **73/0**；
  - `e2e_checkup_upload` 换端口 `PJ_TCP_PORT=38512` 后**通过**（默认端口 38471 被前次残留进程占用，非代码失败）；
  - `probe_boundary_conditions` **229 通过 / 1 失败**：唯一失败项为
    「routes/contraction.js 的 end_time 用 COALESCE 只写一次」，该文件为并行会话在途修改（`git status` 显示 `M`），
    与本轮 3 个文件无关，按纪律不触碰、不纳入本轮修改。
- 提交前 staged 检查（私有 index）：见 commit body 的 `verify: gate-staged / scan-secrets / harness`。

## Not run

- `npm run build`、全量回归、打包 fpk、真机 NAS / WebView 实测：本轮属阶段 A 打磨，工作区约 149 条并行在途改动，
  按纪律不构建、不打包、不跑全量；阶段 B 启动条件未满足（仍有多项 open/用户拍板项）。
- 新套件暂未登记进并行脏的 `tools/verify/rules.js` 与 `tools/verify/run_all_suites.js`（不碰别人文件）；
  本轮以手工单跑 + `gate --staged` 选区验证覆盖，待并行窗口收敛后补登记。