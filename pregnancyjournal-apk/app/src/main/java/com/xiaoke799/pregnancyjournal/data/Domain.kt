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
        // 第 255 轮（上游 686513a / P3-116）：日期口径必须是**整串**真实日历日。
        // 旧实现走 `Dates.parseDate()`，它 `take(10)` 是为了容忍带时间戳的原值；
        // 放在天数口径上就成了「2026-06-20T99:99 也算 6 月 20 日」，服务端 `config.isValidDate()`
        // 早就会拒这种值，两端算出不同天数（网页端返回 unknown）。坏日期一律 null，不猜。
        val start = Dates.strictDay(deliveryDate) ?: return null
        val target = Dates.strictDay(date ?: Dates.todayStr()) ?: return null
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
        7 to ("第 1 周" to "最初 3~4 天恶露鲜红、量多属常见，之后转淡红并逐渐变少（正常有血腥味无臭味，约 4~6 周干净）。1 小时湿透一片产褥垫、有大血块或有臭味，要及时就医。"),
        14 to ("第 2 周" to "恶露多为淡红色浆液性恶露，约持续 10 天；伤口仍在愈合，别久站久蹲。喂奶疼可以调整含乳姿势。"),
        28 to ("第 3–4 周" to "恶露多为白色或淡黄，约 4~6 周才完全干净。可以开始短距离散步，但别急着做家务和提重物；剖宫产妈妈若突然大量鲜红出血（可能不痛），要立即就医。"),
        TOTAL_DAYS to ("第 5–6 周" to "准备产后 42 天复查：妈妈测血压体重、查子宫复旧、伤口和盆底功能（含血尿常规）；宝宝测身长体重、做全面体格检查。"),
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

    /**
     * NAS 墙钟 − 设备墙钟（毫秒）。由 [ServerClock] 校准后写进来。
     *
     * 【为什么「今天」要听 NAS 的】`daily_record.record_date`、会话的 `session_date`
     * 都是**NAS 本地那一天**（服务端 `config.localToday()` 定的），而手机过去一直用设备日期
     * 当「今天」。设备时区与 NAS 不一致时（模拟器默认 GMT、NAS UTC+8；或手机在别的时区），
     * 零点前后手机还停在昨天：首页孕周少一天、记录页停在昨天、日历圈在昨天，
     * 而这时点「记一笔」写进去的却是**昨天**那一行 —— 网页端那边今天仍是空的。
     * 会话时间早就按 NAS 墙钟写了（第 143 轮），日期没跟上就是同一件事的一半。
     */
    @Volatile
    var nasOffsetMs: Long = 0L

    /**
     * 此刻该用的偏移 —— 由 [ServerClock.peek] 实时给（第 187 轮）。
     *
     * 【为什么不再直接读 [nasOffsetMs] 这个快照】那个变量只在「有人调用 `ServerClock.offset()`」
     * 时才更新。页面里把偏移读进 state 之后，设备时区一变（出差 / 自动夏令时），写库那条路径
     * （`Repository` → `ServerClock.hms`）拿的是新偏移，而界面 / 弹窗默认值还读旧快照：
     * 实测同一屏上「第1次 13:44:25 ~ 13:44:29」，outbox 里却是 `04:44:25`（NAS 真值），
     * 差 9 小时 —— 用户看到的和存下来的不是同一个数。
     * [ServerClock.peek] 在时区没变时只读内存缓存（不查库），变了才走慢路径，
     * 所以把它当成「实时偏移」用是没有代价的。
     */
    fun nasOffsetNow(): Long = ServerClock.peek()

    /** 此刻的「NAS 墙钟」毫秒（设备时刻 + 实时校准偏移） */
    fun nasNowMs(): Long = System.currentTimeMillis() + nasOffsetNow()

    fun today(): LocalDate =
        java.time.Instant.ofEpochMilli(nasNowMs()).atZone(java.time.ZoneId.systemDefault()).toLocalDate()

    fun todayStr(): String = today().format(DATE)

    /** 某个时刻（毫秒）在设备时区下的日期串；会话的 `session_date` 用它算 NAS 那一天 */
    fun dateOf(ms: Long): String =
        java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).toLocalDate().format(DATE)

    fun parseDate(s: String?): LocalDate? =
        if (s.isNullOrBlank()) null else runCatching { LocalDate.parse(s.take(10), DATE) }.getOrNull()

    /**
     * 严格 `YYYY-MM-DD`：整串锚定（带时间 / 后缀 / 多一个字符都不认），且必须是真实存在的日历日。
     *
     * 与 `utils/postpartum.ts` 的 `utcDayMs()`、服务端 `config.isValidDate()` 同一口径：
     * `2026-02-30`、平年 `2-29`、`0099` 年这类「格式对但日子不存在」的值一律 null。
     * 为什么不直接用 [parseDate]：那个 `take(10)` 是为「原值带时间戳也尽量读出日期」兜底的，
     * 用在日期口径上会把坏值算成一个合法天数（第 255 轮 P3-116）。
     */
    private val DAY_RE = Regex("""^\d{4}-\d{2}-\d{2}$""")

    fun strictDay(s: String?): LocalDate? {
        val t = s?.trim() ?: return null
        if (!DAY_RE.matches(t)) return null
        val d = runCatching { LocalDate.parse(t, DATE) }.getOrNull() ?: return null
        // 回读比对：`0099-01-01` 在 `yyyy` 下会被当 99 年，格式化回来能看出差。
        return d.takeIf { it.format(DATE) == t }
    }

    fun md(d: LocalDate): String = d.format(MD)

    fun weekday(d: LocalDate): String = WEEK[d.dayOfWeek.value - 1]

    fun hms(ms: Long): String =
        java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).toLocalTime().format(HMS)

    fun hm(ms: Long): String =
        java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).toLocalTime().format(HM)

    /**
     * 此刻的「NAS 墙钟」`HH:mm:ss` / `HH:mm`（第 184 轮）。
     *
     * 【为什么「现在是几点」也要听 NAS 的】会话的 `start_time` / `end_time` 是**不带时区**的
     * 墙钟字符串，服务端按 NAS 本机时区写、网页端也按 NAS 墙钟显示。手机若拿设备墙钟当默认值，
     * 设备是 GMT 而 NAS 是 UTC+8 时，手动补记默认填的是 17:45，点「确定」就原样 POST 上去 ——
     * 同一次宫缩，手机记的是下午、网页显示的是凌晨，`session_date` 还按 NAS 那天算，
     * 等于「日期听 NAS、时刻听设备」的半错位（第 143 轮修的是会话写入，默认值没跟上）。
     *
     * 偏移由 [ServerClock] 校准后写进 [nasOffsetMs]；没校准过时偏移为 0，退化成设备墙钟。
     */
    fun nowHms(): String = hms(nasNowMs())

    fun nowHm(): String = hm(nasNowMs())

    /** 服务器 fetal_movement.timestamp 用 ISO（UTC），与网页端一致 */
    fun isoUtc(ms: Long): String = java.time.Instant.ofEpochMilli(ms).toString()

    /**
     * 此刻的 **UTC** 时间串 `yyyy-MM-dd HH:mm:ss`（第 185 轮）。
     *
     * 【为什么 `taken_at` 要写 UTC，而会话时间写 NAS 墙钟】同一份数据里两种时刻各有出处：
     *   · `contraction.start_time` / `fetal_movement_session.start_time` 是**不带时区的墙钟**，
     *     服务端用 `toTimeString()` 写 NAS 本机时间 ⇒ 客户端离线补要换算成 NAS 墙钟（[nowHms]）；
     *   · `dose_checkin.taken_at` 是**时间戳**，服务端 `POST /dose-checkins` 用 `CURRENT_TIMESTAMP` 写，
     *     SQLite 的 `CURRENT_TIMESTAMP` 永远是 **UTC**（`created_at` 也一样）。
     * App 的离线打卡（[com.xiaoke799.pregnancyjournal.data.Repository.localDoseCheckin] → sync push 原样落库）
     * 过去写的是 `nowServerTs()`（设备本地墙钟）：手机在 UTC+9 时，网页端打的那行是 `17:46:43`（UTC），
     * 手机离线补的是 `02:46:43` —— 同一个方案同一天，同一次服药在导出里差 9 小时。
     * 这里按服务端的口径写 UTC；**不是**给界面看的（界面不读 `taken_at`）。
     */
    fun nowUtcTs(): String =
        java.time.LocalDateTime.ofInstant(java.time.Instant.now(), java.time.ZoneOffset.UTC).format(FULL)

    /** 设备本地墙钟 `yyyy-MM-dd HH:mm:ss`（只给「按设备时区解释」的本地 meta 用，业务字段别用） */
    fun nowServerTs(): String = java.time.LocalDateTime.now().format(FULL)

    fun parseServerTs(s: String?): Long? =
        if (s.isNullOrBlank()) null
        else runCatching {
            java.time.LocalDateTime.parse(s.replace('T', ' ').take(19), FULL)
                .atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
        }.getOrNull()

    /**
     * 把**服务端 UTC 时间串**（SQLite `CURRENT_TIMESTAMP`，如 `sync_conflict.created_at`）按设备时区
     * 显示成 `yyyy-MM-dd HH:mm`（第 252 轮，对齐 `formatConflictTime()` / `parseServerTime()`）。
     *
     * 为什么不复用 [parseServerTs]：那个函数把串当**本地墙钟**解释（会话时间 / 手填时间都是 NAS 墙钟），
     * 而 `created_at` 是 UTC —— 直接 `replace('T',' ').take(16)` 让 UTC+8 的用户看到早 8 小时的「冲突时间」。
     * 空 / 非法返回 null，由调用方显示「时间未知」。
     */
    fun utcTsToLocalText(s: String?): String? {
        if (s.isNullOrBlank()) return null
        return runCatching {
            java.time.LocalDateTime.parse(s.replace('T', ' ').take(19), FULL)
                .atZone(java.time.ZoneOffset.UTC)
                .withZoneSameInstant(java.time.ZoneId.systemDefault())
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
        }.getOrNull()
    }

    fun gestation(lastPeriod: String?, dueDate: String?, today: LocalDate = Dates.today()): Gestation {
        val lfd = parseDate(lastPeriod)
        val due = parseDate(dueDate) ?: lfd?.plusDays(280)
        if (lfd == null && due == null) return Gestation()
        val base = lfd ?: due!!.minusDays(280)
        val total = ChronoUnit.DAYS.between(base, today).toInt()
        val daysLeft = ChronoUnit.DAYS.between(today, due ?: base.plusDays(280)).toInt()
        val safeTotal = total.coerceAtLeast(0)
        // 分段照 `utils/gestational.ts`（P3-114 后）：备孕期（LMP 在未来）→ 预产期后 → 晚/中/早。
        // 第 252 轮修边界：产科分期按《孕前和孕期保健指南（2018）》早期 ≤13 周+6、中期 14~27 周+6、
        // 晚期 ≥28 周 —— 旧写法 `weeksRaw >= 13` 会把孕 13+0~13+6 标成孕中期，与网页端、导出分期、
        // 服务端 `gestational-calculator.js getTrimester`（w < 14 早期）都不一致。
        val preterm = total < 0
        val overdue = daysLeft < 0
        val weeksRaw = safeTotal / 7
        val trimester = when {
            preterm -> "备孕期"
            overdue -> "预产期后"
            weeksRaw >= 28 -> "孕晚期"
            weeksRaw >= 14 -> "孕中期"
            else -> "孕早期"
        }
        val stage = when {
            preterm -> "preparing"
            overdue -> "nursing"
            weeksRaw >= 28 -> "late"
            weeksRaw >= 14 -> "mid"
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