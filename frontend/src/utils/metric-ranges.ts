/**
 * 统计图的「临床参考区间」—— **唯一真源**。
 *
 * 【为什么单独一份】
 * 之前统计页只有曲线，没有"多少算正常"的刻度：血压 138/88 和 108/70 在图上
 * 长得一样（y 轴自适应贴合数据，看起来都在中间），用户得自己记住阈值。
 * 现在把区间画成底色带、越界点标红、并在卡片顶部汇总"越界几次"。
 *
 * ⚠️ 阈值口径：
 * - 一律**压线即报**（`maxInclusive: false` ⇒ 等于上限也算超）。血压 ≥140/90、
 *   血糖空腹 ≥5.3 / 餐后1h ≥7.8 / 餐后2h ≥6.7 —— 都是"达到即算高"的界值，
 *   写成 `>` 会让正好压线的数据被静默放过。
 * - 胎心 110~160 是**闭区间**（110 和 160 都算正常），所以 `minInclusive/maxInclusive` 默认 true。
 * - 只登记有公认界值的指标。体重 / 三围 / 睡眠 / 饮水 / 运动 / 胎动 / 宫缩**没有**普适参考值，
 *   给了反而误导（同一个 7 小时睡眠，孕早期和孕晚期不是一个意思），这里不写。
 *
 * 【依据】妊娠期高血压疾病诊治指南（2020）：血压 ≥140/90 mmHg；
 *        妊娠期高血糖诊治指南（2022）：妊娠期**血糖管理目标** 空腹 <5.3、餐后1h <7.8、餐后2h <6.7 mmol/L；
 *        胎心率基线 110~160 bpm。界面文案只做提示，不作诊断。
 */

export interface RefRange {
  /** 区间文案（卡上展示用，如 `90–139`、`<7.8`） */
  label: string
  /** 下界（缺省 = 不设下界） */
  min?: number
  /** 上界（缺省 = 不设上界） */
  max?: number
  /** 下界是否属于正常范围（默认 true；false ⇒ 等于下界即越界） */
  minInclusive?: boolean
  /** 上界是否属于正常范围（默认 true；false ⇒ 压线即报，等于上界即越界） */
  maxInclusive?: boolean
  /** 高于上界时的提示文案 */
  highText?: string
  /** 低于下界时的提示文案 */
  lowText?: string
}

/** 越界判定结果；`null` 表示这个指标没有参考区间（不参与判定） */
export type RefVerdict = 'high' | 'low' | 'ok'

/**
 * 判定单个数值。
 * `range` 为空、数值为空 / 空白 / 非数字 / 非有限数 ⇒ 返回 `ok`（"没有结论"绝不能当成"异常"，
 * 否则空数据也会被算进"越界 N 次"）。
 *
 * 这里刻意只接收有限 number 或**纯十进制字符串**，不用裸 `Number(value)`：
 *   - `Number('   ')` = 0 ⇒ 空白字符串会被误判成 0（低血压 / 低血糖）；
 *   - `Number(true)` = 1、`Number([])` = 0 ⇒ 布尔 / 数组也会被当成有效测量值；
 *   - `Number('Infinity')` = Infinity ⇒ 会被判成"偏高"；
 *   - `Number('0x8c')` = 140、`Number('1e2')` = 100 ⇒ 十六进制 / 科学计数不是录入格式。
 */
export function judgeValue(range: RefRange | null | undefined, value: number | string | null | undefined): RefVerdict {
  if (!range) return 'ok'
  let v = 0
  if (typeof value === 'number') {
    v = value
  } else if (typeof value === 'string') {
    const s = value.trim()
    if (!s || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return 'ok'
    v = Number(s)
  } else {
    return 'ok'
  }
  if (!Number.isFinite(v)) return 'ok'
  if (range.max != null) {
    const over = range.maxInclusive === false ? v >= range.max : v > range.max
    if (over) return 'high'
  }
  if (range.min != null) {
    const under = range.minInclusive === false ? v <= range.min : v < range.min
    if (under) return 'low'
  }
  return 'ok'
}

/** 统计页用到的全部参考区间（按指标分组，键名与 daily_record 字段同源） */
export const REF_RANGES = {
  /** 收缩压：正常 90~139，≥140 为妊娠期高血压界值 */
  systolic: {
    label: '90–139',
    min: 90,
    max: 140,
    maxInclusive: false,
    highText: '偏高（≥140）',
    lowText: '偏低（<90）',
  } as RefRange,

  /** 舒张压：正常 60~89，≥90 为界值 */
  diastolic: {
    label: '60–89',
    min: 60,
    max: 90,
    maxInclusive: false,
    highText: '偏高（≥90）',
    lowText: '偏低（<60）',
  } as RefRange,

  /**
   * 血糖：按**妊娠期血糖管理目标**判读 —— 空腹 3.3~5.3、餐后1h <7.8、餐后2h <6.7。
   *
   * ⚠️ 坚决不用 75g OGTT 的**诊断界值**（5.1 / 10.0 / 8.5）。
   *    录入界面给的选项是「空腹 / 餐后1h / 餐后2h」的**日常自测**，不是 OGTT 化验单；
   *    拿诊断界值当日常参考，会把 9.0 的餐后1h 判成"正常"，而它已经远超管理目标 ——
   *    孕期最不能出的错就是这种"假安心"。
   *    真做了 OGTT 的人，5.1/10.0/8.5 那张单子由医生解读；App 只按日常目标提示。
   */
  glucoseFasting: {
    label: '3.3–5.3',
    min: 3.3,
    max: 5.3,
    maxInclusive: false,
    highText: '偏高（≥5.3）',
    lowText: '偏低（<3.3）',
  } as RefRange,

  /** 餐后1h：<7.8 */
  glucose1h: {
    label: '<7.8',
    max: 7.8,
    maxInclusive: false,
    highText: '偏高（≥7.8）',
  } as RefRange,

  /** 餐后2h：<6.7 */
  glucose2h: {
    label: '<6.7',
    max: 6.7,
    maxInclusive: false,
    highText: '偏高（≥6.7）',
  } as RefRange,

  /** 胎心率基线：110~160（闭区间） */
  fetalHeartRate: {
    label: '110–160',
    min: 110,
    max: 160,
    highText: '偏快（>160）',
    lowText: '偏慢（<110）',
  } as RefRange,
}