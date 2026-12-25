# 日常记录 / 孕周预产期 / 分页边界加固（P3-120）

> 范围：`app/server/node/routes/daily-record.js`、`app/server/node/services/gestational-calculator.js`、
> `app/server/node/services/paging.js`，新增纯函数服务 `app/server/node/services/daily-record-rules.js`。
> 背景：记录接口同时承担 POST upsert、PUT 单改、按日 / 列表 / 胎动宫缩会话查询与日记插图；
> 原先形状与日期都在路由里用 JS 隐式转换兜底，脏输入会静默改数据或把内部错误漏给前端。

## 一、改前缺陷（均有改前副本 / 新套件 Red 证据）

| 族 | 编号 | 改前缺陷 | 改前后果 |
|---|---|---|---|
| 记录数值 | A1-A4 | `normalizeNumericFields` 用 `!isNaN(Number(s))`；`shapeList` 不过滤元素形状 | `0x10`→16、`1e2`→100、`Infinity` 入数值；数组 / null 行也能进列表 |
| 自定义项 | A5-A12 | `custom_records` 普通对象接收任意键，`__proto__` 可钻原型链；只拦 UTF-16 长度；放行控制 / 零宽 / BOM / 双向符；数值无上限；原文无上限 | 原型污染、500 emoji 被误拒、隐藏字符入库、超大 JSON 被解析 |
| 记录日期 | A13-A20 | POST 用 `new Date()` 修复；非字符串回落今天 | `2026-02-30` 滚成 3 月 2 日；`...T20:00:00Z` 在东八区跨到次日；数字 / 数组 / 对象写体静默变今天；`date` 查询参数非法时静默回落今天 |
| 请求体 | A21-A25 | POST / PUT 不校验请求体、`pregnancy_id`、数值与文本字段形状 | 数组 / 对象 / 布尔 / 负数 / NUL 直进 SQLite 或报内部错误；空白 / 数组 id 绕过必填 |
| 路由出口 | B1-B9 | 同日已有记录查询只 `SELECT id`；10 个路由 catch 回传 `e.message`；插图 GET 只查 `..`；上传未知错误回传 `err.message`；列表 `shapeList` 调两遍 | 无字段更新响应只剩 `{id}`；SQL / 路径 / multer 内部英文泄漏；非图片扩展名可探测；列表重复归一 |
| 孕周预产期 | C1-C14 | `addDays` 接受小数天；`derivePregnancyDates(null/数组)` 抛 TypeError；LMP / 受孕日 / 预产期同时给出时只取 LMP、静默丢掉用户填的预产期 | 1.5 天被截断；字段矛盾时建档日期被悄悄改写 |
| 分页 | D1-D8 | `paging(null)` 抛错；`parseInt('3abc')` 收 3；数组取首项；`page_size=-1` 直通 SQLite；`page` 无上限 | 畸形查询落到错误页 / 全表拉取风险；超大 offset 非安全整数 |

## 二、修复口径

1. **`services/daily-record-rules.js` 收口纯函数**：`isPlainObject`、`parseStrictNumber`（仅有限 number 或严格十进制串）、
   `normalizeNumericFields`（只把严格十进制串转 number，脏文本原样保留）、`sanitizeCustomRecords`、
   `resolveRecordDate`、`normalizePregnancyId`、`prepareWriteBody`。
2. **custom_records**：只收普通对象 / 合法 JSON；键 `[A-Za-z0-9_]{1,40}`，拒绝 `__proto__` / `constructor` / `prototype`；
   数值有限且 `|v| <= 1e9`；字符串先查控制 / 零宽 / BOM / 双向符再去首尾空白，按 Unicode 码点计长 <=500；
   最多 60 键；原文 >64KB 直接丢弃。
3. **record_date**：缺失 / 空串才取今天；`YYYY-M-D` / `YYYY/M/D` 仅当真实日历存在才补零；
   带时间后缀只取前段日历日（不按 UTC 转本地跨天）；`2026-02-30`、非字符串拒绝，不再滚动或静默改今天。
4. **写体预检**：POST / PUT 必须普通对象；数值列负数与布尔 / 对象 / 数组拒绝，严格十进制串归一为 number；
   为兼容既有「PUT 任意字段通用改值」契约，数值列上的历史非十进制文本原样保留（不改读侧保留策略）；
   文本列拒绝对象 / 数组 / 布尔 / NUL。`custom_records` 仍由既有包装 `sanitizeCustomRecords` 接线，保留全部静态锚点。
5. **路由**：同日已有记录查询取整行，空更新响应不再只有 id；10 个路由 catch 全部改固定中文并保留日志；
   列表 / by-date / session-daily / session-detail / `:record_date` 统一校验 `pregnancy_id` 与真实日期，并拒绝 `start_date > end_date`；
   日记插图文件名只认 `DIARY_IMG_EXTS` 白名单 + 单段 basename + 无不可见字符；上传未知错误不吐 multer 英文；
   列表 `shapeList` 过滤普通对象且 `items` / `list` 复用一份。
6. **孕周预产期**：`addDays` / `subtractDays` 只接受整数天；`derivePregnancyDates` 非普通对象返回错误；
   LMP / 受孕日 / 预产期多字段同时给出时按 280 / 266 天口径互相校验，不一致明确报错。
7. **分页**：`paging` 兜 null / 数组查询；page / page_size 用纯数字串严格解析，拒 `3abc` / `0x10` / 数组；
   page 夹到 1e6、page_size 夹到 maxSize（默认 200），offset 保持安全整数；非法选项回落 20/200。

## 三、验证证据

- 新套件 `tools/verify/verify_daily_record_gestational.js`：**57 通过 / 0 失败**（A rules 25、B route 10、C gestational 14、D paging 8）。
- **Red Check**：改前四份副本（旧 route / 旧 gest / 旧 paging / 旧口径 rules 桩）→ **22 通过 / 35 失败，exit 1**
  （原始输出 `tools/verify/.tmp/p3-120-red-run.txt`）。
- **Break Check**：41 处单点退化注入 → **41/41 捕获，0 漏，0 跳过**（`tools/verify/.tmp/p3-120-break-log.txt`，脚本 `p3-120-break.js`）。
- 既有套件：`verify_record_entrypoints` 285/0、`verify_record_page_functions` 274/0、`verify_api_contracts` 4/0、`verify_naive_vmodel` 23/0。
- `probe_boundary_conditions`：229 通过 / 1 失败；唯一失败为并行在途 `routes/contraction.js` 把 `COALESCE(end_time, ?)`
  抽到 `services/contraction-session.js` 后旧静态断言未同步，属另一会话改动，本任务未触碰其文件。
- `gate --staged` / `scan_secrets --staged` 结果见本轮提交 body。

## 四、Not run

- `npm run build`、全量回归、fpk 打包、真机与手机 WebView 实测：阶段 A 工作区仍有大量并行在途 dirty/untracked，按纪律未跑；补验条件为并行收束或进入阶段 B。
- 新套件尚未登记进 `tools/verify/rules.js` / `run_all_suites.js`：两文件并行脏，待收束后补挂。
- 真机 192.168.1.131 未访问（阶段 A 无真机项，历史不可达记录不变）。