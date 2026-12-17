package com.xiaoke799.pregnancyjournal.data

import kotlin.math.roundToInt

/**
 * 胎动 / 宫缩的**临床参考口径** —— 逐条对着 `frontend/src/utils/clinical-standards.ts` 抄，
 * 数字与文案都要一致（同一个 App 和网页端对同一次数据给出不同结论，是最难解释的 bug）。
 *
 * 【依据】胎动：《妊娠晚期孕妇自我胎动监测指南》/ 中华医学会围产医学分会（2020）+
 *   《妇产科学》第 9 版：孕 28 周起规律自数；正常每小时 ≥3 次或 12 小时累计 ≥30 次；
 *   2 小时安静状态 <10 次视为胎动减少。
 *
 * 【合规红线】不做诊断，只做「对照参考值后的提醒」；数据不全（比如没有用时）一律
 * 返回 unknown，宁可不给结论，也不拿不完整的数据套公式。
 */
object Clinical {

    /** 级别：normal 正常 / watch 留意 / alert 建议就医 / unknown 数据不足不判 */
    enum class Level { Normal, Watch, Alert, Unknown }

    data class Judge(val level: Level, val text: String, val detail: String) {
        /** 与网页端 LEVEL_TOKEN 一致；unknown 用 hint 灰 */
        val color: Long
            get() = when (level) {
                Level.Normal -> 0xFF2F7A54
                Level.Watch -> 0xFFB45309
                Level.Alert -> 0xFFC62828
                Level.Unknown -> 0xFF94A3B8
            }
    }

    object FmStandard {
        const val startWeek = 28
        const val perHourNormal = 3
        const val per12hNormal = 30
        const val per12hWatch = 20
        const val per2hMin = 10
    }

    /**
     * 胎动判读。
     *
     * @param count 本次计数次数
     * @param durationMin 计数用时（分钟）；不足 1 分钟（null）不折算 ——
     *   数 3 次只过了 20 秒会折成 540 次/小时，那种数字除了吓人没有意义
     * @param weeks 当前孕周，用于「28 周起才需要数」的提示
     */
    fun judgeFetalMovement(count: Int?, durationMin: Double?, weeks: Int?): Judge {
        if (count == null) {
            return Judge(
                Level.Unknown,
                "还没记次数",
                "孕 ${FmStandard.startWeek} 周起建议每天早、中、晚各数 1 小时，正常每小时 ≥3 次。",
            )
        }
        if (weeks != null && weeks < FmStandard.startWeek) {
            return Judge(
                Level.Unknown,
                "已记 $count 次",
                "一般从孕 ${FmStandard.startWeek} 周起才规律计数，现在可以先熟悉宝宝的活动规律。",
            )
        }
        if (durationMin == null || durationMin <= 0.0) {
            return Judge(
                Level.Unknown,
                "已记 $count 次",
                "已记 $count 次；补上「用时」才能折算每小时次数。" +
                    "参考：每小时 ≥${FmStandard.perHourNormal} 次，或 12 小时累计 ≥${FmStandard.per12hNormal} 次。",
            )
        }
        val perHour = count / (durationMin / 60.0)
        val shown = (perHour * 10).roundToInt() / 10.0
        val shownText = trimNumber(shown)
        return when {
            perHour >= FmStandard.perHourNormal -> Judge(
                Level.Normal,
                "约 $shownText 次/小时 · 正常",
                "折算约 $shownText 次/小时，达到每小时 ≥${FmStandard.perHourNormal} 次的正常范围。继续保持每天固定时段记录。",
            )
            perHour >= FmStandard.perHourNormal / 2.0 -> Judge(
                Level.Watch,
                "约 $shownText 次/小时 · 偏少",
                "折算约 $shownText 次/小时，低于每小时 ${FmStandard.perHourNormal} 次。" +
                    "建议左侧卧位、安静环境下再数 1 小时；若仍偏少或比平时少一半以上，请及时就医。",
            )
            else -> Judge(
                Level.Alert,
                "约 $shownText 次/小时 · 明显偏少",
                "折算约 $shownText 次/小时，明显低于每小时 ${FmStandard.perHourNormal} 次。" +
                    "（2 小时不足 ${FmStandard.per2hMin} 次即视为胎动减少）建议尽快到医院做胎心监护。",
            )
        }
    }

    /** 6.0 → "6"，6.5 → "6.5"（与 JS 数字字面量输出一致，别显示出 "6.0"） */
    private fun trimNumber(v: Double): String =
        if (v == v.toLong().toDouble()) v.toLong().toString() else v.toString()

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
     */
    fun judgeContraction(durationSec: Int?, intervalMin: Double?, weeks: Int?): Judge {
        if (durationSec == null && intervalMin == null) {
            return Judge(
                Level.Unknown,
                "还没记时长/间隔",
                "记下每次持续多久、隔多久一次，才能对照临产宫缩的参考值（持续 ≥${CtStandard.laborDurationSec} 秒、间隔 5~6 分钟）。",
            )
        }
        val longEnough = durationSec != null && durationSec >= CtStandard.laborDurationSec
        val closeEnough = intervalMin != null && intervalMin > 0 && intervalMin <= CtStandard.laborIntervalMin
        val preterm = weeks != null && weeks < CtStandard.termWeek
        val itvText = intervalMin?.let(::trimNumber)

        if (longEnough && closeEnough) {
            if (preterm) {
                return Judge(
                    Level.Alert,
                    "规律宫缩 · 未足月",
                    "持续 $durationSec 秒、间隔 $itvText 分钟，已符合规律宫缩特征，但还没到 ${CtStandard.termWeek} 周，" +
                        "需警惕先兆早产，请立即就医。",
                )
            }
            return Judge(
                Level.Alert,
                "规律宫缩 · 建议联系医院",
                "持续 $durationSec 秒、间隔 $itvText 分钟，符合临产宫缩的参考特征（持续 ≥${CtStandard.laborDurationSec} 秒、" +
                    "间隔 ${CtStandard.laborIntervalMin} 分钟内）。建议联系医院或前往产科；是否临产以产科检查为准。",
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
                    "若持续时间逐渐延长到 30 秒以上，建议联系医院。",
            )
        }
        return Judge(
            Level.Normal,
            "未达规律宫缩标准",
            "未达到规律宫缩参考值（持续 ≥${CtStandard.laborDurationSec} 秒、间隔 ≤${CtStandard.laborIntervalMin} 分钟）。" +
                "若不规律、时强时弱且休息后缓解，多为假宫缩，属常见现象。",
        )
    }
}
