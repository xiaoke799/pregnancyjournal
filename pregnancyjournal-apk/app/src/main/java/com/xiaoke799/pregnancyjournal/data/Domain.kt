package com.xiaoke799.pregnancyjournal.data

import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** 一行本地数据 + 我上次看到的服务器版本（= 下次提交时的 base_updated_at） */
data class Row(val id: String, val data: JSONObject, val serverUpdatedAt: String?)

/** 孕周。唯一口径：末次月经 day 0，预产期 = 末次月经 + 280 天（与服务端 gestational-calculator 一致） */
data class Gestation(
    val weeks: Int = 0,
    val days: Int = 0,
    val daysLeft: Int = 0,
    val progress: Float = 0f,
    val dueDate: LocalDate? = null,
    val known: Boolean = false,
    /** 「孕早期 / 孕中期 / 孕晚期 / 备孕期 / 预产期后」——照 `utils/gestational.ts` 的分段 */
    val trimester: String = "孕早期",
    /** 首页看板配色键：准备/早/中/晚/哺乳（= 网页端 `.stage-*`），产后由月子天数另判 */
    val stage: String = "unknown",
    /**
     * 从末次月经到今天的天数（**原始值，可以是负数**）。
     * 网页端 `totalDays`：备孕期（LMP 在未来）首页要显示「距末次月经约 N 天」，N 取绝对值；
     * `weeks/days` 已被钳到 0，拿不回这个数，所以单独存一份。见 `DashboardView.vue` realtimeAgeDisplay。
     */
    val totalDays: Int = 0,
)

/**
 * 月子（产后 42 天）的唯一口径。
 *
 * 与 `frontend/src/utils/postpartum.ts` 和 `app/server/node/routes/postpartum.js`
 * 的 `dayDiff() + 1` **逐字等价**：分娩当天 = 第 1 天，只按日历天算，跟时分秒/时区无关
 * （`ChronoUnit.DAYS` 对 LocalDate 就是纯日历天，不会出现跨时区差一天）。
 * 首页入口卡与月子页都读这里，别在页面里各写一遍 diff+1。
 */
object Postpartum {
    const val TOTAL_DAYS = 42

    fun dayIndex(deliveryDate: String?, date: String? = null): Int? {
        val start = Dates.parseDate(deliveryDate) ?: return null
        val target = Dates.parseDate(date ?: Dates.todayStr()) ?: return null
        return ChronoUnit.DAYS.between(start, target).toInt() + 1
    }

    /**
     * 距出月子还剩几天（第 42 天为 0，超出也算 0，不显示负数）。
     *
     * 分娩日填在**未来**（`day_index < 1`，服务端 `phase='before'`）时，服务端给的是
     * `days_left = TOTAL_DAYS`（`routes/postpartum.js` 86–89 行），不是 `42 - day_index`。
     * 这里同样钳在上界，月子页才会写「还有 42 天出月子」而不是算出个 47 天。
     * （网页端这一步因为只判 `phase === 'confinement'`，`before` 会落进 else 显示「已满 42 天」——
     *   那是网页的 bug；两个端的日期选择器都把上限封在今天，这个状态只能靠接口 / 改库造出来。）
     */
    fun daysLeft(dayIndex: Int?): Int? =
        if (dayIndex == null) null
        else Math.min(TOTAL_DAYS, Math.max(0, TOTAL_DAYS - dayIndex))

    /** 进度百分比：与服务端 `Math.min(100, Math.round(idx / 42 * 100))` 一致 */
    fun progress(dayIndex: Int?): Int =
        if (dayIndex == null || dayIndex <= 0) 0
        else Math.min(100, Math.round(dayIndex * 100.0 / TOTAL_DAYS).toInt())

    /** 分周护理提示，文案照抄 `frontend/src/data/postpartum-tips.ts`（唯一出处） */
    fun weekTip(dayIndex: Int?): Pair<String, String>? {
        if (dayIndex == null || dayIndex < 1) return null
        return WEEK_TIPS.firstOrNull { dayIndex <= it.first }?.second
            ?: WEEK_TIPS.last().second
    }

    private val WEEK_TIPS: List<Pair<Int, Pair<String, String>>> = listOf(
        7 to ("第 1 周" to "恶露鲜红、量偏多属常见。勤换产褥垫，留意「突然增多、有大血块、有臭味」这三种情况。"),
        14 to ("第 2 周" to "恶露逐渐变暗、变少。伤口仍在愈合，别久站久蹲；喂奶疼可以调整含乳姿势。"),
        28 to ("第 3–4 周" to "恶露多为淡黄或白色。可以开始短距离散步，但别急着做家务和提重物。"),
        TOTAL_DAYS to ("第 5–6 周" to "准备产后 42 天复查：妈妈查子宫复旧、伤口和盆底，宝宝测体重身长。"),
        9999 to ("已满 42 天" to "月子结束不等于恢复结束。漏记的日子仍可补，身体不适随时就医。"),
    )
}

data class CxEntry(val startMs: Long, val endMs: Long)

data class FetalEntry(val atMs: Long)

object Dates {
    val DATE: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd")
    private val HMS: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss")
    private val HM: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    private val MD: DateTimeFormatter = DateTimeFormatter.ofPattern("M月d日")
    private val FULL: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
    private val WEEK = arrayOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")

    fun today(): LocalDate = LocalDate.now()

    fun todayStr(): String = LocalDate.now().format(DATE)

    fun parseDate(s: String?): LocalDate? =
        if (s.isNullOrBlank()) null else runCatching { LocalDate.parse(s.take(10), DATE) }.getOrNull()

    fun md(d: LocalDate): String = d.format(MD)

    fun weekday(d: LocalDate): String = WEEK[d.dayOfWeek.value - 1]

    fun hms(ms: Long): String =
        java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).toLocalTime().format(HMS)

    fun hm(ms: Long): String =
        java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).toLocalTime().format(HM)

    /** 服务器 fetal_movement.timestamp 用 ISO（UTC），与网页端一致 */
    fun isoUtc(ms: Long): String = java.time.Instant.ofEpochMilli(ms).toString()

    fun nowServerTs(): String = java.time.LocalDateTime.now().format(FULL)

    fun parseServerTs(s: String?): Long? =
        if (s.isNullOrBlank()) null
        else runCatching {
            java.time.LocalDateTime.parse(s.replace('T', ' ').take(19), FULL)
                .atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
        }.getOrNull()

    fun minutesBetween(a: LocalDate, b: LocalDate): Long = ChronoUnit.DAYS.between(a, b)

    fun gestation(lastPeriod: String?, dueDate: String?, today: LocalDate = LocalDate.now()): Gestation {
        val lfd = parseDate(lastPeriod)
        val due = parseDate(dueDate) ?: lfd?.plusDays(280)
        if (lfd == null && due == null) return Gestation()
        val base = lfd ?: due!!.minusDays(280)
        val total = ChronoUnit.DAYS.between(base, today).toInt()
        val daysLeft = ChronoUnit.DAYS.between(today, due ?: base.plusDays(280)).toInt()
        val safeTotal = total.coerceAtLeast(0)
        // 分段照 `utils/gestational.ts` 42–57 行：备孕期（LMP 在未来）→ 预产期后 → 晚/中/早
        val preterm = total < 0
        val overdue = daysLeft < 0
        val weeksRaw = safeTotal / 7
        val trimester = when {
            preterm -> "备孕期"
            overdue -> "预产期后"
            weeksRaw >= 28 -> "孕晚期"
            weeksRaw >= 13 -> "孕中期"
            else -> "孕早期"
        }
        val stage = when {
            preterm -> "preparing"
            overdue -> "nursing"
            weeksRaw >= 28 -> "late"
            weeksRaw >= 13 -> "mid"
            else -> "early"
        }
        return Gestation(
            weeks = safeTotal / 7,
            days = safeTotal % 7,
            daysLeft = daysLeft,
            progress = (safeTotal / 280f).coerceIn(0f, 1f),
            dueDate = due,
            known = true,
            trimester = trimester,
            stage = stage,
            totalDays = total,
        )
    }
}