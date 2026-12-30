package com.xiaoke799.pregnancyjournal.data

import kotlin.math.roundToInt

/**
 * 胎动 / 宫缩的**临床参考口径** —— 逐条对着 `frontend/src/utils/clinical-standards.ts` 抄，
 * 数字与文案都要一致（同一个 App 和网页端对同一次数据给出不同结论，是最难解释的 bug）。
 *
 * 【依据】胎动：《妊娠晚期孕妇自我胎动监测指南》/ 中华医学会围产医学分会（2020）+
 *   《妇产科学》第 9 版：孕 28 周起规律自数；正常每小时 ≥3 次或 12 小时累计 ≥30 次；
 *   12 小时 <20 次需警惕、<10 次应立即就医；安静状态下 2 小时 <10 次视为胎动减少。
 *
 * 【合规红线】不做诊断，只做「对照参考值后的提醒」；数据不全（比如没有用时）一律
 * 返回 unknown，宁可不给结论，也不拿不完整的数据套公式。
 *
 * 第 254 轮：跟上游 `87d08b5`（P3-117）对齐了两件事 ——
 *   ① 判读输入改成**严格解析**（[strictNumber]）：`"1e1"` / `"0x40"` / 空白串 / bool / 数组
 *      以前会被 Kotlin/JS 的隐式转换变成 10 / 64 / 0 / 1 / 3，直接进临床判读；
 *   ② 胎动按**用时长度分档**：≥12 小时先走 12 小时累计口径（≥30 正常 / <20 需警惕 /
 *      <10 尽快就医），120–720 分钟再看「折算 2 小时 <10 次」的胎动减少线。修复前
 *      「12 小时 35 次」会被折成 2.9 次/小时判「偏少」、「2 小时 8 次」会被判「正常」，
 *      两个都是会误导人的结论。
 */
object Clinical {

    /** 级别：normal 正常 / watch 留意 / alert 建议就医 / unknown 数据不足不判 */
    enum class Level { Normal, Watch, Alert, Unknown }

    data class Judge(val level: Level, val text: String, val detail: String) {
        /**
         * 与网页端 `LEVEL_TOKEN` 一致；unknown 用 hint 灰。
         * 第 219 轮：四个值原来抄的是 `clinical-standards.ts` 里的**兜底 hex**（#2f7a54 / #b45309 /
         * #c62828 / #94a3b8），但 `:root` 里这四个令牌都有定义（`--success-ink #3f7f42`、
         * `--warning-ink #7d4f0d`、`--error-ink #b32d2d`、`--text-hint #6b6480`），兜底永不生效。
         */
        val color: Long
            get() = when (level) {
                Level.Normal -> 0xFF3F7F42
                Level.Watch -> 0xFF7D4F0D
                Level.Alert -> 0xFFB32D2D
                Level.Unknown -> 0xFF6B6480
            }
    }

    /* ============================ 严格数值解析 ============================ */

    /**
     * 纯十进制字面量：`12` / `-3` / `1.5` / `.5`。**不接受**科学计数（`1e1`）、
     * 十六进制（`0x40`）、空白、正负号后无数字。
     *
     * 为什么不直接用 `String.toDoubleOrNull()`：它认 `1e1`（= 10），网页端 `n()` 不认；
     * 两端对同一串字符给出不同数字，判读结果就会分叉。
     */
    private val DEC = Regex("""^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$""")

    /** 严格数值：只接受有限 number 或纯十进制字符串；bool / 数组 / 对象 / 空白 / 非法串 → null */
    fun strictNumber(v: Any?): Double? = when (v) {
        null -> null
        is Double -> v.takeIf { it.isFinite() }
        is Float -> v.toDouble().takeIf { it.isFinite() }
        is Int -> v.toDouble()
        is Long -> v.toDouble()
        is Short -> v.toDouble()
        is Byte -> v.toDouble()
        is Number -> v.toDouble().takeIf { it.isFinite() }    // BigDecimal 之类
        is Boolean -> null
        is String -> {
            val s = v.trim()
            if (s.isEmpty() || !DEC.matches(s)) null else s.toDoubleOrNull()?.takeIf { it.isFinite() }
        }
        is CharSequence -> strictNumber(v.toString())
        else -> null                                          // JSONArray / JSONObject / List / Map …
    }

    /** 非负数；负数 / 非法值返回 null（按「没填」处理） */
    fun nonNeg(v: Any?): Double? = strictNumber(v)?.takeIf { it >= 0 }

    /** 非负整数；负数 / 小数 / 非法值返回 null */
    fun nonNegInt(v: Any?): Int? {
        val x = strictNumber(v) ?: return null
        if (x < 0 || x != floorOf(x)) return null
        return x.toInt()
    }

    /** 原始字段是否真的提供了内容（空白字符串、JSON null 都按没填） */
    fun hasRaw(v: Any?): Boolean = when (v) {
        null -> false
        is String -> v.trim().isNotEmpty()
        else -> true
    }

    private fun floorOf(x: Double): Double {
        val t = x.toLong()
        return if (t.toDouble() > x) (t - 1).toDouble() else t.toDouble()
    }

    /* ============================ 胎动 ============================ */

    object FmStandard {
        /** 从这一孕周起建议规律自数胎动 */
        const val startWeek = 28

        /** 每小时正常下限（次） */
        const val perHourNormal = 3

        /** 12 小时累计正常下限（次） */
        const val per12hNormal = 30

        /** 12 小时累计警戒线（次）：低于此值需提高警惕并复测 */
        const val per12hWatch = 20

        /** 12 小时累计就医线（次）：低于此值应尽快就医（第 254 轮新增，原先只用到 watch） */
        const val per12hAlert = 10

        /** 2 小时安静状态下限（次）：低于此值为胎动减少 */
        const val per2hMin = 10

        /** 单次记录的最长有效用时（分钟，24 小时）：超过视为录入错误 */
        const val maxDurationMin = 1440

        /** 12 小时口径的用时门槛（分钟） */
        const val twelveHourMin = 720

        /** 2 小时减少口径的用时门槛（分钟） */
        const val twoHourMin = 120
    }

    /**
     * 胎动判读。
     *
     * @param count 本次计数次数；非法值（负数 / 小数 / `"1e1"` / bool / 数组）按「记录无效」处理
     * @param durationMin 计数用时（分钟）；0 / 负数 / 超过 24 小时都按「用时无效」处理 ——
     *   数 3 次只过了 20 秒会折成 540 次/小时，那种数字除了吓人没有意义
     * @param weeks 当前孕周，用于「28 周起才需要数」的提示；非正数按未知处理
     */
    fun judgeFetalMovement(count: Any?, durationMin: Any?, weeks: Any?): Judge {
        val c = nonNegInt(count)
        val durParsed = nonNeg(durationMin)
        val dur = durParsed?.takeIf { it > 0 && it <= FmStandard.maxDurationMin }
        val w = nonNeg(weeks)

        if (c == null) {
            if (hasRaw(count)) {
                return Judge(
                    Level.Unknown,
                    "次数记录无效",
                    "胎动次数需为 0 或正整数，请重新填写后再判读。",
                )
            }
            return Judge(
                Level.Unknown,
                "还没记次数",
                "孕 ${FmStandard.startWeek} 周起建议每天早、中、晚各数 1 小时，正常每小时 ≥${FmStandard.perHourNormal} 次。",
            )
        }
        if (w != null && w < FmStandard.startWeek) {
            return Judge(
                Level.Unknown,
                "已记 $c 次",
                "一般从孕 ${FmStandard.startWeek} 周起才规律计数，现在可以先熟悉宝宝的活动规律。",
            )
        }
        if (dur == null) {
            val badDur = hasRaw(durationMin) && (durParsed == null || durParsed <= 0 || durParsed > FmStandard.maxDurationMin)
            return Judge(
                Level.Unknown,
                "已记 $c 次",
                if (badDur) {
                    "已记 $c 次；用时需为 1–${FmStandard.maxDurationMin} 分钟，请补充有效用时后再判读。"
                } else {
                    "已记 $c 次；补上「用时」才能折算每小时次数。" +
                        "参考：每小时 ≥${FmStandard.perHourNormal} 次，或 12 小时累计 ≥${FmStandard.per12hNormal} 次。"
                },
            )
        }

        val perHour = c / (dur / 60.0)
        // 与 JS `Math.round(x * 10) / 10` 同口径（四舍五入，不是截断）
        val shown = (perHour * 10).roundToInt() / 10.0

        // ① 12 小时累计口径：用时覆盖满 12 小时及以上
        if (dur >= FmStandard.twelveHourMin) {
            if (c >= FmStandard.per12hNormal) {
                return Judge(
                    Level.Normal,
                    "12 小时 $c 次 · 正常",
                    "12 小时累计 $c 次，达到 12 小时累计 ≥${FmStandard.per12hNormal} 次的正常范围。" +
                        "继续保持规律记录；如胎动模式突然明显改变，请及时咨询产科医生。",
                )
            }
            if (c < FmStandard.per12hAlert) {
                return Judge(
                    Level.Alert,
                    "12 小时 $c 次 · 明显偏少",
                    "12 小时累计 $c 次，低于 ${FmStandard.per12hAlert} 次的参考就医线。" +
                        "建议尽快到医院做胎心监护；若胎动明显减少请及时就医。",
                )
            }
            val belowWatch = c < FmStandard.per12hWatch
            return Judge(
                Level.Watch,
                if (belowWatch) "12 小时 $c 次 · 需警惕" else "12 小时 $c 次 · 偏少",
                "12 小时累计 $c 次，低于 ${FmStandard.per12hNormal} 次正常下限" +
                    if (belowWatch) {
                        "、已低于 ${FmStandard.per12hWatch} 次警戒线，但尚未低于 ${FmStandard.per12hAlert} 次就医线。"
                    } else {
                        "，但未低于 ${FmStandard.per12hWatch} 次警戒线。"
                    } +
                    "建议左侧卧位、安静环境下复测；若继续减少或低于 ${FmStandard.per12hAlert} 次，请及时就医。",
            )
        }

        // ② 2 小时胎动减少口径：用时 ≥2 小时且不足 12 小时，按用时折算成 2 小时次数
        if (dur >= FmStandard.twoHourMin) {
            val per2h = (c * FmStandard.twoHourMin) / dur
            if (per2h < FmStandard.per2hMin) {
                val shown2h = (per2h * 10).roundToInt() / 10.0
                return Judge(
                    Level.Alert,
                    "约 ${trimNumber(shown2h)} 次/2小时 · 胎动减少",
                    "按用时折算约 ${trimNumber(shown2h)} 次/2 小时，低于安静状态下 2 小时 ${FmStandard.per2hMin} 次的参考下限。" +
                        "建议左侧卧位、安静环境复测；若仍偏少或胎动明显减少，请尽快到医院做胎心监护。",
                )
            }
        }

        // ③ 每小时口径
        return when {
            perHour >= FmStandard.perHourNormal -> Judge(
                Level.Normal,
                "约 ${trimNumber(shown)} 次/小时 · 正常",
                "折算约 ${trimNumber(shown)} 次/小时，达到每小时 ≥${FmStandard.perHourNormal} 次的正常范围。继续保持每天固定时段记录。",
            )
            perHour >= FmStandard.perHourNormal / 2.0 -> Judge(
                Level.Watch,
                "约 ${trimNumber(shown)} 次/小时 · 偏少",
                "折算约 ${trimNumber(shown)} 次/小时，低于每小时 ${FmStandard.perHourNormal} 次。" +
                    "建议左侧卧位、安静环境下再数 1 小时；若仍偏少或比平时少一半以上，请及时就医。",
            )
            else -> Judge(
                Level.Alert,
                "约 ${trimNumber(shown)} 次/小时 · 明显偏少",
                "折算约 ${trimNumber(shown)} 次/小时，明显低于每小时 ${FmStandard.perHourNormal} 次。" +
                    "（2 小时不足 ${FmStandard.per2hMin} 次即视为胎动减少）建议尽快到医院做胎心监护。",
            )
        }
    }

    /** 6.0 → "6"，6.5 → "6.5"（与 JS 数字字面量输出一致，别显示出 "6.0"） */
    fun trimNumber(v: Double): String =
        if (v == v.toLong().toDouble()) v.toLong().toString() else v.toString()

    /* ============================ 宫缩 ============================ */

    object CtStandard {
        /** 临产宫缩的持续下限（秒） */
        const val laborDurationSec = 30

        /** 临产宫缩的间隔上限（分钟）：间歇 5~6 分钟 */
        const val laborIntervalMin = 6

        /** 未足月线（周）：早于此周出现规律宫缩 ⇒ 先兆早产 */
        const val termWeek = 37
    }

    /**
     * 宫缩判读（逐条对齐 `clinical-standards.ts` 的 `judgeContraction`）。
     *
     * ⚠️ 只能判「像不像规律宫缩」，**不能判是不是临产**：临产还要求宫颈管消失、
     *    宫口扩张、胎先露下降，这三项必须由产科医生检查。所以 alert 文案里都写清了
     *    「建议联系医院 / 就诊」，并注明最终以产科检查为准。
     *
     * ⚠️ `intervalMin` 是**分钟**。服务端 `contraction_session.avg_interval` 与明细的
     *    `interval_from_prev` 都是**秒**，调用方必须先 /60 —— 差 60 倍是这个模块最容易
     *    写错的一处（网页端注释里也专门标了）。
     *
     * 第 254 轮：0 / 负数 / 非法值一律按「没填」处理（以前 `interval=-5` 会算出「还偏长」
     * 或判「正常」），孕周非正按未知处理（以前 `weeks=0` 会被当成「未足月」，误报先兆早产）。
     */
    fun judgeContraction(durationSec: Any?, intervalMin: Any?, weeks: Any?): Judge {
        val durParsed = nonNeg(durationSec)
        val itvParsed = nonNeg(intervalMin)
        val weeksParsed = nonNeg(weeks)
        val dur = durParsed?.takeIf { it > 0 }
        val itv = itvParsed?.takeIf { it > 0 }
        val w = weeksParsed?.takeIf { it > 0 }

        if (dur == null && itv == null) {
            return Judge(
                Level.Unknown,
                "还没记时长/间隔",
                "记下每次持续多久、隔多久一次，才能对照临产宫缩的参考值" +
                    "（持续 ≥${CtStandard.laborDurationSec} 秒、间隔 ${CtStandard.laborIntervalMin} 分钟内）。",
            )
        }
        val longEnough = dur != null && dur >= CtStandard.laborDurationSec
        val closeEnough = itv != null && itv > 0 && itv <= CtStandard.laborIntervalMin
        val preterm = w != null && w < CtStandard.termWeek
        val durText = dur?.let(::trimNumber)
        val itvText = itv?.let(::trimNumber)

        if (longEnough && closeEnough) {
            if (preterm) {
                return Judge(
                    Level.Alert,
                    "规律宫缩 · 未足月",
                    "持续 $durText 秒、间隔 $itvText 分钟，已符合规律宫缩特征，但还没到 ${CtStandard.termWeek} 周，" +
                        "需警惕先兆早产，请立即就医。",
                )
            }
            return Judge(
                Level.Alert,
                "规律宫缩 · 建议联系医院",
                "持续 $durText 秒、间隔 $itvText 分钟，符合临产宫缩的参考特征" +
                    "（持续 ≥${CtStandard.laborDurationSec} 秒、间隔 ${CtStandard.laborIntervalMin} 分钟内）。" +
                    "建议联系医院或前往产科；是否临产以产科检查为准。",
            )
        }
        if (longEnough) {
            val text = if (itvText == null) "持续已达 ${CtStandard.laborDurationSec} 秒" else "间隔 $itvText 分钟 · 还偏长"
            return Judge(
                Level.Watch,
                text,
                "持续时间已达 ${CtStandard.laborDurationSec} 秒，但间隔还长（临产参考为 ${CtStandard.laborIntervalMin} 分钟内）。" +
                    "先休息观察，若间隔逐渐缩短、强度逐渐增强，再联系医院。",
            )
        }
        if (closeEnough) {
            return Judge(
                Level.Watch,
                "间隔 $itvText 分钟 · 持续偏短",
                "间隔已缩短到 $itvText 分钟，但单次持续不足 ${CtStandard.laborDurationSec} 秒。" +
                    "若持续时间逐渐延长到 ${CtStandard.laborDurationSec} 秒以上，建议联系医院。",
            )
        }
        return Judge(
            Level.Normal,
            "未达规律宫缩标准",
            "未达到规律宫缩参考值（持续 ≥${CtStandard.laborDurationSec} 秒、间隔 ≤${CtStandard.laborIntervalMin} 分钟）。" +
                "若不规律、时强时弱且休息后缓解，多为假宫缩，属常见现象。",
        )
    }

    /** 判读用的「口径版本」，写进 LESSONS / README 时对齐上游提交用 */
    const val SOURCE = "clinical-standards.ts@87d08b5 (P3-117)"
}
