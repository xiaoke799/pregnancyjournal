/**
 * 「胎动 / 宫缩 · 快捷记一笔」的取值计算 —— **纯函数、零依赖**。
 *
 * 【为什么要单独抽一个文件】
 * 小弹窗（components/record/QuickLogDialog.vue）原来直接在 save() 里拼 payload：
 *
 *   胎动：fetal_movement_count = 本次填的次数
 *   宫缩：contraction_count    = 填了持续时间 ? 1 : 0
 *
 * 这两行都会**静默丢数据**：
 *   ① 用户上午用计数器数了 20 次（后端 daily-rollup 已把 20 写回当天记录），
 *      下午在首页「记一笔」里填 5 ⇒ 汇总值被**直接改成 5**，上午那 20 次凭空消失；
 *   ② 宫缩那行更狠：只填了间隔/疼痛、没填持续时间 ⇒ 写 **0**，
 *      把当天已经记下的 N 次宫缩**清零**。
 *
 * 而且这两行藏在组件里，**没法单测**（只能靠肉眼 review）⇒ 抽成纯函数，
 * 由 tools/verify/probe_quicklog_semantics.js 用 esbuild 转译后直接跑断言。
 * 因为要能被 esbuild 单独转译，**本文件刻意不 import 任何东西**（连 `@/utils/format` 也不引）。
 *
 * 【两种模式的语义】
 *   append（默认·追加）：本次记的是「又数了一阵」，次数在当天已有值上**累加**；
 *   replace（改为）    ：本次记的是「修正这一天」，直接用本次值覆盖。
 *
 * ⚠️ 默认给 append 而不是 replace：孕妇一天里分几次数胎动是常态（早中晚各一次），
 *    默认覆盖的话，第二次记一笔就会把第一次抹掉 —— 而这是**静默**的，
 *    用户要等到看统计曲线才发现数字不对。反过来，想修正的人可以显式切「改为」。
 *
 * 【各字段在 append 下的行为（不是一律相加）】
 *   胎动次数  = 已有 + 本次      （一天累计数，相加才对）
 *   胎动用时  = 已有 + 本次      （同上，是总用时）
 *   宫缩次数  = 已有 + 1         （本次填了一阵 ⇒ 就是 1 条宫缩）
 *   宫缩持续  = 本次值（覆盖）   （这是**单次平均值**，相加没有意义）
 *   宫缩间隔  = 本次值（覆盖）   （同上；与 daily-rollup 的"按条数加权平均"口径同源）
 *   疼痛程度  = 本次值（覆盖）   （只有手填才有，会话表里没有这一列）
 *
 * 【一条硬规则】本次**没填**的字段一律返回 undefined（= 不提交）。
 *    后端 daily-record 的 UPDATE 按 `!== undefined` 判「写不写」这一列（铁律 #43），
 *    不提交 = 保持原值。绝不允许用 0 去"清空"用户已有的数据。
 *
 * 【脏输入口径】表单 / 已有值可能来自接口字符串或异常输入：
 *   - 只接受有限非负 number 或纯十进制字符串（拒 bool / 数组 / 对象 / 十六进制 / 科学计数 / 空白 / 负数）；
 *   - 空白字符串按「没填」；负数 / 非法数值不提交（不清空、也不参与累加减数）；
 *   - 疼痛只接受非空字符串并 trim（纯空白不写）；已有值展示跳过非法数字，不伪造「0 次」。
 */

export type QuickLogType = 'fetal_movement' | 'contraction'

/** append=追加到今天已有值上；replace=用本次值覆盖这一天 */
export type QuickLogMode = 'append' | 'replace'

export interface QuickLogForm {
  /** 胎动：本次数了几次 */
  count?: number | null
  /** 胎动=本次用时(分钟)；宫缩=本次持续(秒) */
  duration?: number | null
  /** 宫缩：间隔(分钟) */
  interval?: number | null
  /** 宫缩：疼痛程度 */
  pain?: string
}

/** 当天 daily_record 里已经记下的汇总值（弹窗顶部要显示「今天已记…」） */
export interface QuickLogExisting {
  count?: number | null
  duration?: number | null
  interval?: number | null
  pain?: string
}

export interface QuickLogFields {
  fetal_movement_count?: number
  fetal_movement_duration?: number
  contraction_count?: number
  contraction_duration?: number
  contraction_interval?: number
  contraction_pain?: string
}

/**
 * 解析非负有限数：number 或纯十进制字符串；非法 / 负数 / 空白返回 null。
 * 刻意不用 `Number(v)`：`Number(' ')`=0、`Number(true)`=1、`Number([5])`=5、
 * `Number('0x10')`=16、`Number('1e2')`=100，脏输入会悄悄改掉用户当天的数字。
 */
function amount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || !/^\+?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** 一个数：非法 / 负数按 0（仅用于已有汇总值的基线，展示时用 amount 跳过非法值） */
function num(v: unknown): number {
  return amount(v) ?? 0
}

function text(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s ? s : null
}

/**
 * 拼出要提交给 `daily_record` 的字段。
 *
 * 返回值里**未填的键保留为 undefined**（不用 delete 掉）：
 * axios 序列化时值为 undefined 的键会被整个丢掉 ⇒ 后端收到 `undefined`
 * ⇒ 按铁律 #43 不更新这一列 ⇒ 保持用户原值。保留键也让单测能直接断言「这一列被跳过」。
 */
export function buildQuickLogFields(
  type: QuickLogType,
  mode: QuickLogMode,
  form: QuickLogForm,
  existing?: QuickLogExisting | null
): QuickLogFields {
  const ex = existing || {}
  const append = mode === 'append'

  if (type === 'fetal_movement') {
    const out: QuickLogFields = {}
    const count = amount(form.count)
    const duration = amount(form.duration)
    if (count != null) {
      out.fetal_movement_count = append ? num(ex.count) + count : count
    }
    if (duration != null) {
      out.fetal_movement_duration = append ? num(ex.duration) + duration : duration
    }
    return out
  }

  // ===== 宫缩 =====
  const out2: QuickLogFields = {}
  // 🔴 只按「有没有填有效持续时间」判定本次算不算一次宫缩。
  //    没填 ⇒ 连 contraction_count 这个键都不返回 ⇒ 后端保持原值。
  //    旧实现写 `duration ? 1 : 0`，那个 0 会把当天已有的 N 次清零。
  const duration = amount(form.duration)
  if (duration != null) {
    out2.contraction_count = append ? num(ex.count) + 1 : 1
    out2.contraction_duration = duration
  }
  const interval = amount(form.interval)
  if (interval != null) out2.contraction_interval = interval
  const pain = text(form.pain)
  if (pain != null) out2.contraction_pain = pain
  return out2
}

/** 可选展示格式化器（由调用方传当前小数位偏好的 formatRecordNumber，保持本文件零 import） */
export type QuickLogNumFormatter = (n: number) => string

function showNum(formatNum: QuickLogNumFormatter | undefined, n: number): string {
  if (!formatNum) return String(n)
  const s = formatNum(n)
  return typeof s === 'string' && s.trim() ? s : String(n)
}

/**
 * 弹窗顶部那行「今天已记 …」。
 *
 * ⚠️ 返回空串表示「这一天还没记过」—— 此时弹窗不显示这行、也不显示模式开关
 *    （没有可累加/可覆盖的对象，显示出来只会让人困惑）。
 */
export function describeExisting(
  type: QuickLogType,
  existing?: QuickLogExisting | null,
  formatNum?: QuickLogNumFormatter
): string {
  const ex = existing || {}
  const parts: string[] = []
  const count = amount(ex.count)
  const duration = amount(ex.duration)
  if (type === 'fetal_movement') {
    if (count != null) parts.push(`${showNum(formatNum, count)} 次`)
    if (duration != null) parts.push(`用时 ${showNum(formatNum, duration)} 分钟`)
  } else {
    const interval = amount(ex.interval)
    const pain = text(ex.pain)
    if (count != null) parts.push(`${showNum(formatNum, count)} 次`)
    if (duration != null) parts.push(`持续 ${showNum(formatNum, duration)} 秒`)
    if (interval != null) parts.push(`间隔 ${showNum(formatNum, interval)} 分钟`)
    if (pain != null) parts.push(`疼痛 ${pain}`)
  }
  return parts.length ? parts.join(' · ') : ''
}

/** 弹窗里「保存后会变成什么」的一行预览 */
export function previewQuickLog(
  type: QuickLogType,
  mode: QuickLogMode,
  form: QuickLogForm,
  existing?: QuickLogExisting | null,
  formatNum?: QuickLogNumFormatter
): string {
  const ex = existing || {}
  const fields = buildQuickLogFields(type, mode, form, ex)
  const unit = type === 'fetal_movement' ? '次胎动' : '次宫缩'
  const formCount = amount(form.count)
  const formDuration = amount(form.duration)
  if (type === 'fetal_movement' && formCount == null) {
    // 只填了用时（或次数无效）：次数不动，说清楚次数保持原样，别让用户以为会变
    const oldCount = amount(ex.count)
    return oldCount != null ? `胎动次数保持 ${showNum(formatNum, oldCount)} 次` : ''
  }
  const next = fields.fetal_movement_count ?? fields.contraction_count
  if (next == null) return ''
  const base = num(ex.count)
  const hasInput = formCount != null || formDuration != null
  if (mode === 'append' && base > 0 && hasInput) {
    const baseText = showNum(formatNum, base)
    const addText = showNum(formatNum, next - base)
    const nextText = showNum(formatNum, next)
    // 不传格式化器时逐字保留旧合同；传了格式化器时，四舍五入后的算式可能不成立
    // （如 0 位下 20.4 + 0.2 会显示成「20 + 0 = 21」），此时退回箭头式「20 → 21」。
    if (!formatNum) return `${baseText} + ${addText} = ${nextText} ${unit}`
    const b = Number(baseText), a = Number(addText), n = Number(nextText)
    const balanced = Number.isFinite(b) && Number.isFinite(a) && Number.isFinite(n)
      && Math.abs(b + a - n) <= 1e-9 * Math.max(1, Math.abs(n))
    return balanced
      ? `${baseText} + ${addText} = ${nextText} ${unit}`
      : `${baseText} → ${nextText} ${unit}`
  }
  return `${showNum(formatNum, next)} ${unit}`
}