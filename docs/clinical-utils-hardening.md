# 临床口径工具族加固（P3-117）

> 对象：`frontend/src/utils/clinical-standards.ts`、`frontend/src/utils/metric-ranges.ts`、
> `frontend/src/utils/quick-log.ts` 三个零依赖纯函数文件。
> 性质：输入 / 边界 / 异常值加固，**不改变**既有指南阈值（胎动 28 周起、每小时 ≥3 次、
> 12 小时 ≥30 次、<20 警惕、<10 尽快就医、安静 2 小时 <10 视为胎动减少；宫缩持续 ≥30 秒、
> 间隔 5~6 分钟；<37 周提示先兆早产；血压 ≥140/90、血糖管理目标 空腹 <5.3 / 餐后 1h <7.8 /
> 餐后 2h <6.7、胎心 110~160）。

## 一、改前取证（真实缺陷）

### 1. 胎动 / 宫缩判读（clinical-standards.ts）

| 编号 | 改前行为 | 问题 |
|---|---|---|
| C1 | 文案写「宝宝的活動规律」 | 繁体字混入用户可见文案 |
| C2 | `正常每小时 ≥3 次`、`每小时 ≥3 次` 直接写死 | 与「阈值唯一真源 FM_STANDARD」矛盾，改阈值文案会漂 |
| C3 | `per12hWatch` 定义未用；`per12hNormal` 只出现在文案，不参与判读 | 12 小时累计口径实际未生效 |
| C4 | 12 小时 35 次（折合 2.9 次/小时）判 `watch` | 已达「12 小时 ≥30 次」正常标准却被说偏少（假警报） |
| C5 | 12 小时 15 次（折合 1.25 次/小时）判 `alert`「明显偏少」 | 未按 12 小时 <20 警惕 / <10 就医分档 |
| C6 | 2 小时 8 次（折合 4 次/小时）判 `normal` | 忽略「安静 2 小时 <10 次视为胎动减少」的指南口径（假安心） |
| C7 | 2 小时口径只按原始总次数，不看实际用时 | 3 小时 12 次（折 2 小时 8 次）判 normal，仍属偏少 |
| C8 | `n()` 用 `Number(v)` 直接转 | `' '`→0、`true`→1、`[3]`→3、`'0x0a'`→10、`'1e1'`→10、`'Infinity'`→Infinity |
| C9 | `count=-1` 参与折算 | 输出「约 -1 次/小时 · 明显偏少」，负次数被当有效记录 |
| C10 | `count=2.5` 参与折算 | 胎动次数可为小数，不符合计数语义 |
| C11 | `durationMin=0` / 负数 / 超过 24 小时不拦 | 0 分钟走「无用时」分支但未说明无效；2000 分钟可被折算成正常 |
| C12 | `durationMin=true` / `Infinity` 等可进判读 | 脏输入直接变成临床结论 |
| C13 | 宫缩 `durationSec=-10` 或 `0` 且无间隔判 `normal` | 无效时长被当作「未达规律宫缩标准」的正常结论 |
| C14 | 宫缩 `intervalMin=-5` 且无时长判 `normal` | 负间隔也能得正常结论 |
| C15 | `intervalMin=-5` + 时长 40 秒，文案写「间隔 -5 分钟 · 还偏长」 | 负数直接展示给用户 |
| C16 | `weeks=-5` / `0` 被判为未足月 | 孕周缺失 / 脏值触发「先兆早产，请立即就医」假警报 |
| C17 | 文案写死「持续已达 30 秒」「延长到 30 秒以上」 | 与 CT_STANDARD.laborDurationSec 形成第二份阈值 |

### 2. 参考区间判定（metric-ranges.ts）

| 编号 | 改前行为 | 问题 |
|---|---|---|
| M1 | `judgeValue(REF_RANGES.systolic, ' ')` → `low` | 空白字符串先过 `String(value) === ''` 检查、再被 `Number(' ')` 转成 0 ⇒ 平白多一次「低血压」 |
| M2 | `true` / `false` → 1 / 0 → `low` | 布尔值被当测量值 |
| M3 | `[]` → 0 → `low`、`[140]` → 140 → `high` | 数组被当测量值 |
| M4 | `'Infinity'` / `Infinity` → `high` | 非有限数被判越界 |
| M5 | `'0x8c'` → 140 → `high`、`'1.4e2'` → 140 → `high` | 十六进制 / 科学计数不是测量录入格式，却参与判定 |
| M6 | 只判断 `isNaN(v)` 不判断非有限数 / 非 number 类型 | 与「没有结论绝不能当成异常」注释不一致 |

### 3. 快捷记一笔（quick-log.ts）

| 编号 | 改前行为 | 问题 |
|---|---|---|
| Q1 | `filled(' ')` 为真、`num(' ')` 为 0 | 空白次数 / 用时会被提交成 0（或覆盖已有值为 0） |
| Q2 | `filled(true)` / `num(true)` = 1 | 布尔值会被累加；`amount` 类脏输入同理 |
| Q3 | `num([5])` = 5、`num('0x5')` = 5、`num('1e1')` = 10 | 数组 / 十六进制 / 科学计数被当有效数字 |
| Q4 | `form.count=-5`、`form.duration=-10` 可直接参与累加 | 负数会把当天已有次数减掉或把持续写成负数 |
| Q5 | 已有 `count=-10` 时追加 5 得 -5 | 已有脏值不兜底 |
| Q6 | `describeExisting` 对 `' '` / `'abc'` / `true` 显示「0 次」 | 非法值被伪装成有效 0 |
| Q7 | 疼痛 `'   '` 也写入、`'  明显  '` 原样带空白写入 | 空白文本污染库；非字符串被 `String()` 转换 |
| Q8 | 宫缩 `duration=0` 时 `fields.contraction_count=9`，但 preview 走 `form.count \|\| form.duration` 得 falsy ⇒ 显示「1 次宫缩」 | 预览与保存结果不一致 |
| Q9 | 胎动 `count=0` 时 preview 不显示算式 | 与「保存后会变成什么」的承诺不一致 |

## 二、修复后的统一口径

### 1. clinical-standards.ts

- 严格数值解析 `n(v)`：只接收有限 `number` 或纯十进制字符串（`^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$`），
  拒绝 bool / 数组 / 对象 / 空白 / 十六进制 / 科学计数 / Infinity / NaN。
- 胎动：
  - 次数必须是 0 或正整数；负数 / 小数 / 非法值 → `unknown`（「次数记录无效」）；
  - 用时必须是 1–1440 分钟（`FM_STANDARD.maxDurationMin`）；无效 / 缺失 → `unknown` 并给出对应说明；
  - 12 小时累计口径（用时 ≥720 分钟）：≥30 正常、<20 需警惕并复测、<10 建议尽快就医（新增 `per12hAlert: 10`，并实际使用 `per12hWatch: 20`）；
  - 2 小时减少口径（120 ≤ 用时 <720 分钟）：按用时折算 2 小时次数，低于 `per2hMin`（10 次）即 `alert`「胎动减少」；
  - 其他仍按每小时口径（≥3 正常、≥1.5 watch、<1.5 alert）；
  - 所有文案中阈值数字一律引用 `FM_STANDARD`；繁体「活動」改「活动」。
- 宫缩：
  - 时长 / 间隔必须 >0；0 / 负数 / 非法值按没填处理；两者都无效 → `unknown`；
  - 孕周必须 >0，负数 / 0 按未知孕周处理（不触发先兆早产提示）；
  - 文案中的 30 秒全部引用 `CT_STANDARD.laborDurationSec`。
- 不改变 `FM_STANDARD` / `CT_STANDARD` 既有阈值与 `LEVEL_TOKEN`。

### 2. metric-ranges.ts

- `judgeValue` 只接收有限 `number` 或纯十进制字符串（trim 后校验）；空白 / bool / 数组 / 对象 /
  非有限数 / 十六进制 / 科学计数 / 带后缀串一律返回 `ok`（按「没测」处理，不计入越界）。
- 函数保持自包含（`verify_record_entrypoints.js` 会把函数体抽出用 `new Function` 执行）。
- `REF_RANGES` 六个区间的界值 / 开闭区间不变（压线即报：血压 ≥140/90、血糖 5.3/7.8/6.7，
  胎心 110~160 闭区间）。

### 3. quick-log.ts

- `amount(v)`：有限非负 number 或纯十进制字符串；其他 → `null`（不写入、不参与累加）。
- 表单数字为 `null` / 空白 / 负数 / bool / 数组 / 十六进制 / 科学计数 / Infinity → 不提交该字段
  （不覆盖当天已有值、也不做减法）。
- 已有汇总值用 `num()` 解析：非法 / 负数按 0 起算；展示用 `amount()` 跳过非法值（不伪造「0 次」），
  但合法的 0 仍展示。
- 疼痛只接收非空字符串并 trim；纯空白 / 非字符串不写入。
- 宫缩 `duration=0` 保持既有「0 算填了」契约（计 1 次、持续 0），preview 与提交结果一致；
  `previewQuickLog` 改用有效数值判断，修复 `duration=0` 显示「1 次宫缩」与胎动 `count=0` 不显示算式。

## 三、验证与证据

- 新增套件 `tools/verify/verify_clinical_utils.js`：**124 通过 / 0 失败**（esbuild 加载真实 TS 纯函数
  + 静态护栏 + 文档口径；支持 `PJ_CLINICAL_UTIL` / `PJ_METRIC_UTIL` / `PJ_QUICKLOG_UTIL` /
  `PJ_CLINICAL_DOC` 指反例副本）。
- 既有套件：`probe_quicklog_semantics.js` **53 通过 / 0 失败**；
  `verify_record_entrypoints.js` **275 通过 / 0 失败**（先修 `let v = 0` 保持函数体无 TS 残留，否则该套的
  `new Function` 抽取会红）；`verify_stats_view.js` **196 通过 / 0 失败**。
- Red Check：三份改前副本（`tools/verify/.tmp/p3-117-pre-*.ts`）+ 改前旧台账通过环境变量跑新套，
  **56 通过 / 68 失败（exit 1）**，红在 12h / 2h / 空白 / 负数 / preview / 新文档等对应断言上。
- Break Check：对修复副本逐点注入 24 处退化（见 `tools/verify/.tmp/p3-117-break.js`），
  **24/24 捕获（missed=0）**，每条至少一条断言变红。
- 完整脚本见 `docs/open-findings.md` P3-117 行与 commit body。

## 四、Not run

- `npm run build` / 全量回归 / 打包 / 真机与手机 WebView 实测：本轮处于打磨阶段 A、工作区存在并行在途改动，
  按提交纪律未执行；补验条件：并行收束后全量回归，发版构建后核对计数器页 / 计时器页 / 统计页 /
  快捷记一笔弹窗的判读与越界展示。
- 真机实测：本轮改动均为纯函数与文案口径，无后端 / 设备依赖；真机阶段 B 统一验收时再走首页 / 记录页 /
  胎动计数 / 宫缩计时 / 统计页实机目验。
