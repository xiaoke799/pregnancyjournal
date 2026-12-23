# 服务端口径三族加固（P3-119，2026-12-23）

本轮对三个服务端零依赖/纯逻辑族做取证打磨：

- `app/server/node/services/checkup-identity.js`：产检「标记完成」身份判定
- `app/server/node/services/diet-filter.js` + `app/server/node/routes/diet.js`：食谱「孕周 × 阶段」筛选与查询参数解析
- `app/server/node/services/custom-record-rules.js` + `app/server/node/routes/custom-record.js`：自定义记录项定义校验与归一化

数据零上云、家庭共用、不做租户隔离为既定设计，本轮未改；医疗内容口径未新增诊断承诺，只收紧既有记录/提醒逻辑的输入边界。

## 一、改前证据与修复口径

### A. 产检身份判定（checkup-identity.js）

| # | 改前缺陷（实测） | 修复 |
|---|---|---|
| A1 | `tagIdsOf` 返回重复 tag（`[cs_002] [cs_002]` → 两个） | 按首次出现顺序去重 |
| A2 | 备注对象 `toString` 抛错时整条汇总抛异常 | 非字符串转换 try/catch，异常返回 `[]` |
| A3 | `coreName` 只剥第一对括号；`（建档）早孕检查` 得空串、嵌套括号剥不干净 | 循环剥嵌套/前置括号，落单括号替换为空格再合并空白 |
| A4 | `nameMatches` 区分大小写，`NT 检查`/`nt检查`、`b超`/`B超` 认不出 | 比较键忽略大小写与空白 |
| A5 | `weekMatches` 用 `Number()`：`null`/`''`/`' '` → 0、`true` → 1、`[11]` → 11、`'0x0b'` → 11、`'1e1'` → 10，把「没写周数」的早期数据误判成陈旧标记 | 严格十进制解析，仅接受有限 number 或纯十进制串；其余按「没写」返回 `null` |
| A6 | 排期 `week_start=null`/空白被 `Number()` 转成 0，伪造 0 周区间 | 起止值严格解析；缺失/invalid → 无从判断 |
| A7 | `week_end=0` 被 `|| start` 回退成 start，倒置/非法终点也能造出命中 | 仅缺失/空值按单周处理；`week_end` 非法、终点小于起点 → 无从判断；不再伪造命中 |
| A8 | `tagIsFresh(null, item)`、字符串 item、数组 item 会被保守接受（返回 true） | 非普通对象 row/item 一律 false |
| A9 | `checkup_type` 非字符串会被 `String()` 后参与名称认领（`toString` 伪装成 `NT检查` 可过） | 仅接受字符串再比较 |
| A10 | `summarizeCompleted` 遇到排期数组内 `null`、非对象、数字 id 直接抛异常 | 仅遍历合法排期条目（字符串 id 的普通对象） |
| A11 | `summarizeCompleted` 的 `weeks` 记录原始值：`"6"` 与数字 6 在 Set 里对不上，`null` 外的 `"abc"`/`[7]`/`"0x08"`/`"1e1"`/负数也混入 | 只记严格解析后的非负有限数值孕周 |
| A12 | `completedRows` 非数组（对象）会 `not iterable` 抛错 | 仅遍历数组；异常行跳过 |

### B. 食谱孕周筛选与路由（diet-filter.js + routes/diet.js）

| # | 改前缺陷（实测） | 修复 |
|---|---|---|
| B1 | `weekToStage('abc')`/`NaN`/`undefined` 所有比较为 false，一路落到 `nursing`，脏输入被当产后推荐 | 只接受有限 number；非法返回 `null` |
| B2 | `matchesWeekStage` 用 `Number(week)`：`''`/`' '`/null → 0、`true` → 1、`'0x0c'` → 12、`'1e1'` → 10，可把脏 week 当合法孕周推菜 | week 必须是有限 number，否则不匹配 |
| B3 | `suitable_stage` 为字符串/对象时跳过 `Array.isArray` 校验，直接通过阶段关卡 | 必须为非空数组且包含当前阶段，否则 fail-closed |
| B4 | `suitable_weeks` 为字符串/对象/0/空串/false 时由 `||` 变默认或跳过周窗 | 显式字段必须是长度 2 的数组；`null`/`undefined` 才走默认 `[0,42]` |
| B5 | `suitable_weeks` 长度不足/多余（`[]`、`[0]`、`[0,42,99]`）时跳过周窗校验 | 长度必须恰为 2 |
| B6 | 周窗元素为字符串/NaN/负起点时比较结果失真（如 `['0',42]` 仍放行、`[-5,10]` 放行 0 周） | 两端必须为有限 number、非负且终点不小于起点 |
| B7 | GET `/diet/recipes?week=12abc` 用 `parseInt` 得 12；`?week=0x0a` 得 10；`?week=1e1` 得 1 | 新增 `parseWeekValue`：只认整数串（±9999 内），其余回落 0 |
| B8 | POST `/diet/spin` 用 `parseInt(query) || parseInt(body) || 0`：`week=0` 被 body 顶掉；脏 query 回落 body；数组 `[12]` 也能变 12 | 新增 `pickSpinWeek`：query 非空以 query 为准，非法也回落 0，不偷读 body |
| B9 | 食物安全搜索 `?keyword=a&keyword=b` 时 `trim` 抛 TypeError 并把英文原文回给前端 | keyword 只收字符串；非字符串按空处理返回「请输入搜索关键词」 |
| B10 | 食物安全搜索区分大小写，`dha` 搜不到 `DHA` | 名称/别名/备注统一小写比较，打分顺序不变 |
| B11 | 食物安全分类 query 非字符串/空白时查找逻辑混乱 | 非字符串或空白直接返回 1001「未找到该分类」 |
| B12 | 四处路由 catch 直接返回 `error.message`（SQLite/内部细节） | 统一固定中文提示，仅日志留 error.message |

### C. 自定义记录项定义（custom-record-rules.js + routes/custom-record.js）

| # | 改前缺陷（实测） | 修复 |
|---|---|---|
| C1 | 请求体为 null/数组/字符串时静默当空对象处理 | 明确返回「请求内容格式不正确」 |
| C2 | `String(src.name)` 把 123/true/对象/数组 coercion 成名称 | 名称只接受字符串，非字符串明确报错 |
| C3 | `String(src.kind)` 把 `['text']` 变成 `text` 收下 | kind 只接受字符串且必须在三种类型内 |
| C4 | 名称/单位/选项用 UTF-16 `length`，16 个 emoji 名称被当 32 字误拒，限额与图标码点口径不一致 | 统一按 Unicode 码点计数（图标截断仍 ≤4 码点） |
| C5 | 名称/单位/选项/图标允许 NUL、换行、零宽空格、BOM、双向控制符 | 统一拒绝控制/不可见字符（选项串换行仅作分隔符拆分，拆出的单项仍校验） |
| C6 | 单位/图标非字符串（数字、数组）被 `String()` 收下 | 非字符串明确报错；文本/选项型忽略 unit 的既有口径不变 |
| C7 | 选项为数字/对象时被 `String()` 变成 `"123"`/`"[object Object]"` 单项；数组混入数字/null 也被转字符串 | 选项只接受字符串或字符串数组；数组元素必须全是字符串 |
| C8 | 落库 JSON 脏数据直接透传：非法 id、重复 id、空白名、超长字段、空选项定义、超过 30 条、任意颜色串、对象类型时间 | 新增 `normalizeStoredTypes`：逐项校验/截断/去重/封顶 30 条；颜色只认 6 位 hex（与前端 `custom-record.ts` 同口径）；时间非字符串归 null |
| C9 | 重名检查区分大小写，`Weight` 与 `weight` 可并存 | `sameName` 忽略首尾空白与英文大小写（中文不受影响） |
| C10 | 新 id 依赖 `db.generateId()` 去横线截 12 位，未显式查重、不保证形状 | `generateTypeId` 用 `crypto.randomBytes(6)` 生成 `cr_`+12 位小写 hex，查重并重试 10 次 |
| C11 | 路由 4 个 catch 把 `e.message` 原文回前端（SQLite 英文/内部细节） | 固定中文提示：「获取…失败」「保存失败」「删除失败」，仅日志留原文 |

## 二、验证证据

- 新增套件 `tools/verify/verify_server_domain_rules.js`：**87 通过 / 0 失败**（A 产检身份 33 项、B 食谱/路由 22 项、C 自定义记录 29 项、D 文档台账 3 项；含源码静态锚点与边界行为）。
- 既有套件回归：
  - `verify_checkup_identity.js`：25 通过 / 0 失败
  - `verify_recipes_data.js`：116 通过 / 0 失败
  - `verify_food_safety_data.js`：70 通过 / 0 失败
  - `verify_checkup_schedule_data.js`：264 通过 / 0 失败
  - `verify_record_entrypoints.js`：285 通过 / 0 失败
  - `verify_record_page_functions.js`：274 通过 / 0 失败（真实起临时服务，覆盖 custom-record-types 四个动作、daily_records/CSV 联动）
- Red Check：用改前四份源码副本 + 改前台账 + 不存在的旧校验服务路径运行新套件 → **15 通过 / 44 失败，exit 1**（原始输出 `tools/verify/.tmp/p3-119-red-run.txt`）。
- Break Check：`tools/verify/.tmp/p3-119-break.js` 对修复副本注入 41 处单点退化 → **41/41 捕获，0 漏，0 跳过**（日志 `tools/verify/.tmp/p3-119-break-log.txt`）。
- `docs/open-findings.md` 追加 P3-119 closed 行（6 列，无裸 `|`）。

## 三、Not run 与补验条件

- **npm run build / 全量回归 / 打包**：工作区仍有并行在途改动（前轮 dirty/untracked 约 148 项），按多会话纪律打磨阶段不构建、不跑全量、不打包。补验条件：并行改动收束或进入阶段 B。
- **真机 / 手机 WebView 实测**：本轮属于阶段 A 服务端口径加固，未访问 NAS（历史 2026-12-21 不可达）。补验条件：阶段 B 打包安装后按 `tools/device/` 巡检。
- **verify_frontend_types**：本轮未改前端 TS 文件；并行基线 `AuditCard.vue TS2322` 保持未动。
- **新套件尚未挂入 `tools/verify/rules.js` / `run_all_suites.js`**：两文件仍为并行会话在途脏文件，未触碰；待收束后补挂 `verify_server_domain_rules`（并把上一轮 `verify_clinical_utils`、`verify_postpartum_hardening` 一并登记）。