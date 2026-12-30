package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.WeightU
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlin.math.roundToInt
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 统计（对齐 frontend/src/views/StatsView/StatsPanel.vue + MetricCard.vue + SummaryCard.vue）。
 *
 * 口径与网页端逐条对齐，几条容易写错的：
 *  - 一次取回全孕期记录，**切时段只做本地过滤**（不重新查库，也不靠缩放遮数据）；
 *  - 胎动 / 宫缩**一天只画一个点**：取当天「次数最高的那一次会话」，且空会话（0 次）不算；
 *    当天没有会话就沿用手填值，不能被 0 覆盖；
 *  - 参考区间压线即报（血压 ≥140/90、空腹 ≥5.3、餐后 1h ≥7.8、2h ≥6.7；胎心 110~160 闭区间）；
 *  - 「超出参考 N 天」按**日期去重**，与顶部「本期提醒」同一单位；
 *  - 没测过 ≠ 正常：没记录到相关指标时不说「均在参考区间内」。
 *
 * 第 251 轮跟上游 `0492117`（P3-113 统计页组件族 43 点），安卓侧落地的部分见本轮 README：
 * 三态可区分（无档案 / 读取失败 / 空时段）+ 入口、近 N 天**含今天上界**、跨年标签、
 * `finiteNumber`（空串 / Infinity 不算值）、胎心改「越界」、越界明细可展开全部、
 * 触控 48dp 与 12sp 说明文字、`validDayCount` 按天、缩放条与圆点按**实际点数**、
 * 图表与汇总卡的读屏语义、切换档案/时段时清旧数据。
 */
private data class RefRange(
    val label: String,
    val min: Double? = null,
    val max: Double? = null,
    val minInclusive: Boolean = true,
    val maxInclusive: Boolean = true,
) {
    /** 0 = 正常（或没有结论），1 = 偏高，-1 = 偏低 */
    fun judge(v: Double?): Int {
        if (v == null) return 0
        if (max != null) {
            val over = if (maxInclusive) v > max else v >= max
            if (over) return 1
        }
        if (min != null) {
            val under = if (minInclusive) v < min else v <= min
            if (under) return -1
        }
        return 0
    }
}

private val REF_SYSTOLIC = RefRange("90–139", 90.0, 140.0, maxInclusive = false)
private val REF_DIASTOLIC = RefRange("60–89", 60.0, 90.0, maxInclusive = false)
private val REF_FASTING = RefRange("3.3–5.3", 3.3, 5.3, maxInclusive = false)
private val REF_1H = RefRange("<7.8", max = 7.8, maxInclusive = false)
private val REF_2H = RefRange("<6.7", max = 6.7, maxInclusive = false)
private val REF_FHR = RefRange("110–160", 110.0, 160.0)

private const val ALERT_ROW_LIMIT = 8
// 缩放窗口最少保留的点数：拖到 1–2 个点会看不出走势
private const val MIN_ZOOM_POINTS = 8

private enum class StatsPeriod(val label: String, val short: String, val days: Int?) {
    D7("近7天", "最近 7 天", 7),
    D30("近30天", "最近 30 天", 30),
    D90("近90天", "最近 90 天", 90),
    ALL("孕期全部", "孕期全部", null),
}

private data class AlertChip(val text: String, val metric: String)
private data class AlertRow(val date: String, val label: String, val value: String, val unit: String, val high: Boolean)

private data class TableRow(
    val date: String,
    val value: String,
    val extra: String? = null,
    val note: String? = null,
    val warn: Boolean = false,
    /** 完整日期 `2026-12-20`（第 251 轮跟上游 `TableRow.fullDate`）：卡头跨年时才分得清 */
    val fullDate: String? = null,
)

private data class MetricCardData(
    val key: String,
    val title: String,
    val unit: String,
    val color: Color,
    val series: List<List<Double?>>,
    val legend: List<String>,
    val ranges: List<RefRange?>,
    val hint: String? = null,
    /** 没有曲线时**这张卡自己的**说明（第 251 轮跟上游 `noChartText`）；空则用通用兜底 */
    val noChartText: String? = null,
    val rows: List<TableRow>,
    val extras: List<Pair<String, String>> = emptyList(),
)

private data class SummaryCardData(
    val title: String,
    val color: Color,
    val days: Int,
    val rows: List<Triple<String, Int, Int>>, // label / count / percent
)

// ====== 小工具 ======

private fun fmt(v: Double): String {
    if (v.isNaN() || v.isInfinite()) return "--"
    return if (v == Math.floor(v) && Math.abs(v) < 1e9) v.toInt().toString() else String.format(java.util.Locale.CHINA, "%.1f", v)
}

private fun JSONObject.value(field: String): Double? = num(field)?.takeIf { it.isFinite() }

/**
 * 「有值」的统一判据（第 251 轮跟上游 `finiteNumber`）。
 *
 * 【为什么要它】`org.json.optDouble` 对 `"Infinity"` / `"1e999"` 这类串会真的解出 Infinity，
 * 图表按它算范围就把整条线压成一条平线；空白串在网页端原来被 `Number('') = 0` 当成 0 参与
 * 基线（「孕期增重」第一条基线因此变成 0 kg）。这里统一：非有限数 = 没有值；`0` 仍然算有值。
 */
private fun finiteNumber(v: Any?): Double? = when (v) {
    null -> null
    is Number -> v.toDouble().takeIf { it.isFinite() }
    is String -> v.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull()?.takeIf { it.isFinite() }
    else -> null
}

/**
 * 近 N 天判据（第 251 轮跟上游 `isRecordDateInPeriod`）：**含今天上界**。
 *
 * 原来只判 `record_date >= start`：手机时间被改过 / 从网页端补记时误填了未来日期，
 * 那些行会混进「近 7 天」，曲线右端跑到今天之后。`days = null`（孕期全部）全保留。
 */
private fun isRecordDateInPeriod(recordDate: String?, days: Int?, today: LocalDate): Boolean {
    if (days == null) return true
    val d = recordDate?.let { Dates.parseDate(it) } ?: return false
    return !d.isBefore(today.minusDays((days - 1).toLong())) && !d.isAfter(today)
}

/** 完整日期 `2026-12-20`（表格行的 `fullDate`；卡头、折叠块的标题用） */
private fun fullDate(date: String): String = date

/** 时段摘要的起止（第 251 轮）：跨年时写 `YYYY/MM/DD`，同年保持 `MM/DD` */
private fun periodRangeText(first: String, last: String): String {
    val a = Dates.parseDate(first) ?: return "$first ~ $last"
    val b = Dates.parseDate(last) ?: return "$first ~ $last"
    val pattern = if (a.year != b.year) "yyyy/MM/dd" else "MM/dd"
    val f = DateTimeFormatter.ofPattern(pattern)
    return "${a.format(f)} ~ ${b.format(f)}"
}

/**
 * 系统「移除动画」开关（设置 → 无障碍 → 移除动画 / 开发者选项动画缩放 0）。
 * 第 251 轮跟上游 `prefers-reduced-motion`：有动画的地方降级成静态，不是直接不管。
 */
private fun reduceMotion(context: android.content.Context): Boolean = runCatching {
    android.provider.Settings.Global.getFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE) == 0f
}.getOrDefault(false)

private fun shortDate(date: String): String =
    runCatching { LocalDate.parse(date).format(DateTimeFormatter.ofPattern("MM-dd")) }.getOrDefault(date)

/**
 * 图表横轴与「有记录 N 天（a ~ b）」用的是**斜杠**格式 `MM/DD`（真源 StatsPanel.vue L411 `format('MM/DD')`）。
 * 表格与卡头「起止 · N 条」用的是横杠 `MM-DD`（真源 L777 `format('MM-DD')`）。
 * 两个格式在网页端是两处代码，别在这里统一成一格 —— 统一了必然有一处对不上。
 */
private fun chartDate(date: String): String =
    runCatching { LocalDate.parse(date).format(DateTimeFormatter.ofPattern("MM/dd")) }.getOrDefault(date)

private fun sleepQualityText(raw: String?): String? = when (raw?.trim()) {
    "good", "好" -> "好"
    "fair", "一般" -> "一般"
    "poor", "差" -> "差"
    else -> null
}

private fun moodText(v: Int): String? = when (v) {
    1 -> "很差"
    2 -> "不好"
    3 -> "一般"
    4 -> "不错"
    5 -> "很好"
    else -> null
}

/**
 * 宫缩那天的读法（第 251 轮跟上游 `contractionText`）：有秒数也有次数时写「40 秒（3 次）」，
 * 只记了次数的日子写「2 次」—— 原来只用持续秒数当列值，那些日子会被当成「--」过滤掉。
 */
private fun contractionText(r: JSONObject): String {
    val dur = r.value("contraction_duration")
    val count = r.value("contraction_count")
    val c = count?.toInt()
    return when {
        dur != null && c != null -> "${fmt(dur)} 秒（$c 次）"
        dur != null -> "${fmt(dur)} 秒"
        c != null -> "$c 次"
        else -> "--"
    }
}

// ====== 每日代表会话（唯一口径 = 服务端 /daily-records/session-daily） ======
//
// 第 183 轮删掉了这里原来的本地重算（读 fetal_movement_session / contraction_session 自己挑
// 「次数最高的一次」并算时长）。症状：同一页两个数字 —— 记录页「查看」弹窗走服务端
// `/daily-records/session-detail`（6 条会话），统计页却用本地表重算成 2 次。
// 根因两条：
//   1. 会话表是 append 表，`services/sync.js` 的 pull 把它们列进 `skipped`
//      （没有 updated_at，协议要求走业务接口按日期查）⇒ 手机本地只有自己建的会话，
//      网页端建的会话在手机上根本不存在；
//   2. 跨零点（`b < a ⇒ b + 24h`）与「跨度 > 12h 记 null」两条判据在 `sessionSpanSeconds()`，
//      客户端再抄一遍就是第二套算法。
// 现在整段改读服务端那一份，网页端统计页读的也是它 —— 两端同一个数字。
// 离线拿不到就沿用 daily_record 里的值（与网页端请求失败时同一个退法）。

private fun dayRep(reps: JSONObject?, date: String, key: String): JSONObject? =
    reps?.optJSONObject(date)?.optJSONObject(key)

// ====== 面板 ======

/** 三态（第 251 轮跟上游 `profileMissing` / `loadError` / 空时段 三档可区分） */
private enum class StatsState { Ready, Empty, ProfileMissing, LoadFailed }

@Composable
fun StatsPanel(
    app: AppContainer,
    day: String,
    onDayChange: (String) -> Unit,
    onOpenDay: (String) -> Unit,
    onSettings: () -> Unit = {},
    onRecordToday: () -> Unit = {},
) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    var period by remember { mutableStateOf(if (isRecordDateInPeriod(day, 30, Dates.today())) StatsPeriod.D30 else StatsPeriod.ALL) }
    var showAlertList by remember { mutableStateOf(false) }
    // 第 251 轮：越界明细默认只列 8 条，底部给「展开全部 N 条」按钮（上游 #16）
    var showAllAlerts by remember { mutableStateOf(false) }
    var flashKey by remember { mutableStateOf("") }
    // 第 229 轮：统计页自己的「管理记录项」入口（同一个弹窗组件，记录页也用）
    var showManage by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val ctx = LocalContext.current
    val noMotion = remember(ctx) { reduceMotion(ctx) }

    // 本地数据：一次读全，切时段只过滤（与网页端一致）。
    // 第 251 轮：**读失败不再伪装成「没有记录」**（原来 `runCatching{}.getOrDefault(emptyList())`
    // 把库读错/加密解密失败都吞成了空列表，用户看到的是「暂无数据，先去记录一些吧」）。
    var reloadTick by remember { mutableIntStateOf(0) }
    val loadTry = remember(version, reloadTick) {
        runCatching { app.repo.pregnancy() to app.repo.allDaily() }
    }
    val loadFailed = loadTry.isFailure
    val pregRow = loadTry.getOrNull()?.first
    val allDaily = loadTry.getOrNull()?.second ?: emptyList()
    val lastPeriodDate = pregRow?.data?.str("last_period_date")

    // 每日代表会话：一次取回整个孕期，本地按时段过滤（与网页端一样只请求一次）。
    // 15 秒内不重复请求：统计页跟着 `version` 重组的次数不少，别每次重组都发一条 GET。
    // 第 251 轮加了 requestSeq：切档案 / 切后台回来时旧请求晚回，不能覆盖新档案的数字；
    // 失败也记下来（顶部给一条「会话数据未能读取」+ 重试），不再静默退成「按手填值」。
    val pid = pregRow?.id
    var sessionReps by remember { mutableStateOf<JSONObject?>(null) }
    var repsAtMs by remember { mutableStateOf(0L) }
    var repsFailed by remember { mutableStateOf(false) }
    // 第 260 轮：失败原因不能只留一个 boolean —— 没网 / NAS 5xx / 4xx 被拒 / 配对失效
    // 要做的事完全不同（等网络 / 等一会儿 / 去网页端改 / 重新配对），一句「未能读取」说不清。
    var repsErr by remember { mutableStateOf<Throwable?>(null) }
    var repsSeq by remember { mutableIntStateOf(0) }
    var repsTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(version, pid, repsTick) {
        if (pid.isNullOrBlank()) return@LaunchedEffect
        val now = System.currentTimeMillis()
        if (!repsFailed && sessionReps != null && now - repsAtMs < 15_000 && repsTick == 0) return@LaunchedEffect
        val seq = repsSeq + 1
        repsSeq = seq
        val res = withContext(Dispatchers.IO) { runCatching { app.api.sessionDaily(pid) } }
        if (seq != repsSeq) return@LaunchedEffect // 过期响应：丢掉，别覆盖新档案
        val reps = res.getOrNull()
        if (reps != null) {
            sessionReps = reps
            repsAtMs = System.currentTimeMillis()
            repsFailed = false
            repsErr = null
        } else {
            // 切档案时旧档案的会话必须清掉（上游 #4：`clearStatsData`），否则新档案画出旧数字
            repsFailed = true
            repsErr = res.exceptionOrNull()
        }
    }
    // 档案 id 变了：清掉上一份档案的会话数据（上游 #4）
    var lastPid by remember { mutableStateOf<String?>(null) }
    if (lastPid != pid) {
        lastPid = pid
        sessionReps = null
        repsAtMs = 0L
        repsFailed = false
        repsErr = null
        showAlertList = false
        showAllAlerts = false
    }

    val today = Dates.today()
    val filtered = remember(allDaily, period, today) {
        allDaily.filter { isRecordDateInPeriod(it.data.str("record_date"), period.days, today) }
    }
    // 切时段收起明细（上游 #16：切时段不收起会让人以为明细属于新时段）
    var lastPeriod by remember { mutableStateOf(period) }
    if (lastPeriod != period) {
        lastPeriod = period
        showAlertList = false
        showAllAlerts = false
    }

    // 胎动 / 宫缩换成「当天次数最高的那一次会话」的值，其它字段不动。
    // 服务端给 null 的（跨零点算不出 / 跨度超 12h / 没结束时间）要**从行里删掉**，
    // 否则 daily_record 里那条旧值会顶上去，曲线又变成两个口径混着的数。
    val chartRows = remember(filtered, sessionReps) {
        filtered.map { row ->
            val date = row.data.str("record_date") ?: ""
            val out = JSONObject(row.data.toString())
            dayRep(sessionReps, date, "fetal_movement")?.let { rep ->
                val c = rep.optInt("count", 0)
                if (c > 0) out.put("fetal_movement_count", c)
                val dur = rep.optDouble("duration_minutes", Double.NaN)
                if (dur.isNaN()) out.remove("fetal_movement_duration") else out.put("fetal_movement_duration", dur)
            }
            dayRep(sessionReps, date, "contraction")?.let { rep ->
                val c = rep.optInt("count", 0)
                if (c > 0) out.put("contraction_count", c)
                val dur = rep.optDouble("duration_seconds", Double.NaN)
                if (dur.isNaN()) out.remove("contraction_duration") else out.put("contraction_duration", dur)
                val itv = rep.optDouble("interval_minutes", Double.NaN)
                if (itv.isNaN()) out.remove("contraction_interval") else out.put("contraction_interval", itv)
            }
            out
        }
    }

    val shortDates = remember(chartRows) { chartRows.map { chartDate(it.str("record_date") ?: "") } }

    val periodLabel = remember(filtered, period, lastPeriodDate) {
        val head = if (period == StatsPeriod.ALL) {
            lastPeriodDate?.take(7)?.let { "从 $it 至今" } ?: "孕期全部记录"
        } else period.short
        if (filtered.isEmpty()) "$head · 暂无记录"
        else {
            // 第 251 轮：跨年时用 YYYY/MM/DD，否则 `12/20 ~ 01/05` 看起来像倒序（上游 #8）
            val a = filtered.first().data.str("record_date") ?: ""
            val b = filtered.last().data.str("record_date") ?: ""
            "$head · 有记录 ${filtered.size} 天（${periodRangeText(a, b)}）"
        }
    }

    // 本期提醒
    val alertDays = remember(chartRows) {
        fun daysOf(fields: List<String>, ranges: List<RefRange>): Int =
            chartRows.count { r ->
                fields.indices.any { i ->
                    val v = r.value(fields[i]) ?: return@any false
                    ranges[i].judge(v) != 0
                }
            }
        val chips = mutableListOf<AlertChip>()
        daysOf(listOf("blood_pressure_systolic", "blood_pressure_diastolic"), listOf(REF_SYSTOLIC, REF_DIASTOLIC))
            .takeIf { it > 0 }?.let { chips += AlertChip("血压越界 $it 天", "bp") }
        daysOf(
            listOf("blood_glucose_fasting", "blood_glucose_1h", "blood_glucose_2h"),
            listOf(REF_FASTING, REF_1H, REF_2H),
        ).takeIf { it > 0 }?.let { chips += AlertChip("血糖越界 $it 天", "glucose") }
        daysOf(listOf("fetal_heart_rate"), listOf(REF_FHR))
            // 第 251 轮跟上游 #15：写「异常」偏诊断化，血压 / 血糖都用「越界」，胎心也统一
            .takeIf { it > 0 }?.let { chips += AlertChip("胎心越界 $it 天", "fhr") }
        // 第 229 轮：越界胶囊也只统计「显示中的记录项」（隐藏了血压就别再提醒血压）
        val chipType = mapOf("bp" to "blood_pressure", "glucose" to "blood_glucose", "fhr" to "fetal_heart_rate")
        chips.filter { RecordVisibility.isVisible(chipType[it.metric] ?: "") }
    }

    val alertDefs = listOf(
        Triple("blood_pressure_systolic", "收缩压", "mmHg") to REF_SYSTOLIC,
        Triple("blood_pressure_diastolic", "舒张压", "mmHg") to REF_DIASTOLIC,
        Triple("blood_glucose_fasting", "空腹血糖", "mmol/L") to REF_FASTING,
        Triple("blood_glucose_1h", "餐后1h", "mmol/L") to REF_1H,
        Triple("blood_glucose_2h", "餐后2h", "mmol/L") to REF_2H,
        Triple("fetal_heart_rate", "胎心率", "bpm") to REF_FHR,
    )

    val alertRows = remember(chartRows) {
        val rows = mutableListOf<AlertRow>()
        // 第 229 轮：越界行同样按可见性收（判据字段 → 记录项 type）
        val fieldType = mapOf(
            "blood_pressure_systolic" to "blood_pressure", "blood_pressure_diastolic" to "blood_pressure",
            "blood_glucose_fasting" to "blood_glucose", "blood_glucose_1h" to "blood_glucose",
            "blood_glucose_2h" to "blood_glucose", "fetal_heart_rate" to "fetal_heart_rate",
        )
        for ((def, range) in alertDefs) {
            val (field, label, unit) = def
            if (!RecordVisibility.isVisible(fieldType[field] ?: "")) continue
            chartRows.forEach { r ->
                val v = r.value(field) ?: return@forEach
                val verdict = range.judge(v)
                if (verdict == 0) return@forEach
                rows += AlertRow(
                    date = r.str("record_date") ?: "",
                    label = label,
                    value = fmt(v),
                    unit = unit,
                    high = verdict > 0,
                )
            }
        }
        rows.sortedByDescending { it.date }
    }

    val measuredText = remember(chartRows) {
        fun measured(fields: List<String>) = chartRows.any { r -> fields.any { r.value(it) != null } }
        val names = mutableListOf<String>()
        if (RecordVisibility.isVisible("blood_pressure") && measured(listOf("blood_pressure_systolic", "blood_pressure_diastolic"))) names += "血压"
        if (RecordVisibility.isVisible("blood_glucose") && measured(listOf("blood_glucose_fasting", "blood_glucose_1h", "blood_glucose_2h"))) names += "血糖"
        if (RecordVisibility.isVisible("fetal_heart_rate") && measured(listOf("fetal_heart_rate"))) names += "胎心"
        names.joinToString("、")
    }

    // 第 229 轮：`RecordVisibility.hidden` 也进 key —— 关掉一个记录项统计卡要立刻消失
    // 第 233 轮（跟上游 c605392）：自定义条目也出卡 —— 数值型走趋势曲线卡（排在内置数值卡之后），
    // 文本 / 选项型走汇总卡（取值分布 Top5，排在内置汇总卡之后）；隐藏的自定义项不出卡。
    // 第 256 轮：体重单位偏好（体重卡的曲线/表格/孕期增重全按单位换算，改完立刻重算）
    val weightUnit by app.prefs.weightUnitFlow.collectAsStateWithLifecycle()
    val builtinMetrics = remember(chartRows, allDaily, shortDates, RecordVisibility.hidden, weightUnit) {
        buildMetrics(chartRows, allDaily, shortDates, weightUnit)
    }
    val customCharts = remember(chartRows, RecordVisibility.hidden, CustomRecords.rev) {
        buildCustomCharts(chartRows)
    }
    val metrics = builtinMetrics + customCharts
    val summaries = remember(chartRows, RecordVisibility.hidden, CustomRecords.rev) {
        buildSummaries(chartRows) + buildCustomSummaries(chartRows)
    }

    // 三态（第 251 轮）：读库失败 / 真没档案 / 时段内没有可画的记录 —— 三档文案与入口都不同，
    // 不再一律显示「暂无数据，先去记录一些吧」（真没档案的人去记录页也画不出孕周）。
    val state = when {
        loadFailed -> StatsState.LoadFailed
        pregRow == null -> StatsState.ProfileMissing
        filtered.isEmpty() -> StatsState.Empty
        else -> StatsState.Ready
    }

    // 点胶囊 → 滚到那张卡并闪一下（13 张卡，靠肉眼找太费劲）
    fun focus(key: String) {
        val idx = metrics.indexOfFirst { it.key == key }
        if (idx < 0) return
        flashKey = key
    }
    val unreadDays = remember(version) { app.store.unreadableCountOf("daily_record") }
    LaunchedEffect(flashKey) {
        if (flashKey.isEmpty()) return@LaunchedEffect
        val idx = metrics.indexOfFirst { it.key == flashKey }
        if (idx >= 0) {
            // 系统移除动画时直接跳（上游 `focusMetric` 按 prefers-reduced-motion 选 auto / smooth）
            val target = idx + 1 + if (unreadDays > 0) 1 else 0
            if (noMotion) listState.scrollToItem(target) else listState.animateScrollToItem(target)
        }
        delay(1800)
        flashKey = ""
    }

    // 第 380 轮：`app.repo.allDaily()` 读的是本地 `sync_row`；解不开的密文行已被移出这张表（L-653），
    // 统计页原来只会少算几天、看起来像「那几天没记录」。按表计数摆一条红条，别让坏行在统计里隐身。
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        // 第 211 轮按 430 真值（记录页「统计」子标签，compact 版式）：
        // `.stats-panel{padding:0 2px}` ⇒ 左右各 2dp；`.charts-section{gap:12}` ⇒ 卡间距 12；
        // 最后一张汇总卡带 `margin-bottom:12`，所以底部再留 12（不是随手写的 24）。
        contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 2.dp, end = 2.dp, bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "stats-head") {
            if (!loadFailed && pregRow != null) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)) {
                    StatsDayOverview(
                        data = chartRows.firstOrNull { it.str("record_date") == day }, weightUnit = weightUnit, day = day,
                        onDay = { next ->
                            if (!isRecordDateInPeriod(next, period.days, today)) period = StatsPeriod.ALL
                            onDayChange(next)
                        },
                        onEdit = onOpenDay, metricKeys = metrics.mapTo(hashSetOf()) { it.key }, onMetric = { focus(it) },
                    )
                }
            }
            StatsHeader(
                period = period,
                onPeriod = {
                    period = it
                    if (!isRecordDateInPeriod(day, it.days, today)) onDayChange(today.toString())
                },
                info = periodLabel,
                state = state,
                chips = alertDays,
                alertRows = alertRows,
                showList = showAlertList,
                onToggleList = { showAlertList = !showAlertList },
                showAllAlerts = showAllAlerts,
                onToggleAllAlerts = { showAllAlerts = !showAllAlerts },
                measuredText = measuredText,
                onFocus = { focus(it) },
                onOpenDay = onOpenDay,
                hiddenCount = RecordVisibility.hiddenCount,
                onManage = { showManage = true },
                repsFailed = repsFailed && !loadFailed,
                repsKind = repsErr?.failKind(),
                repsDetail = repsErr?.message,
                onRetryReps = {
                    repsFailed = false
                    repsErr = null
                    repsTick += 1
                },
                onSettings = onSettings,
                repsPending = pid != null && sessionReps == null && !repsFailed,
            )
        }

        if (unreadDays > 0) {
            item(key = "unread") {
                UnreadRowsBanner(
                    count = unreadDays,
                    what = "天的身体记录（体重 / 血压 / 血糖等）",
                    modifier = Modifier.padding(start = 12.dp, end = 12.dp),
                    onRepull = {
                        app.store.dropUnreadableRows()
                        app.sync.syncNow()
                    },
                    lastRepull = app.store.meta(com.xiaoke799.pregnancyjournal.data.META_UNREAD_REPULL_LAST),
                )
            }
        }

        if (state != StatsState.Ready || (metrics.isEmpty() && summaries.isEmpty())) {
            item {
                if (state == StatsState.ProfileMissing) {
                    StatsNotice(
                        icon = "🍼",
                        title = "还没有孕期档案",
                        body = "统计要先有孕周才能算。去设置里填末次月经或预产期，回来这里就有数据了。",
                        actionLabel = "去设置孕周",
                        onAction = onSettings,
                    )
                } else if (state == StatsState.LoadFailed) {
                    StatsNotice(
                        icon = "📥",
                        title = "本地数据读取失败",
                        body = "记录可能读不出来（库损坏或某一行解密失败）。重试一次；还不行就去设置页看「无法解密 N 条」并重新同步。",
                        actionLabel = "重试",
                        onAction = { reloadTick += 1 },
                    )
                } else if (RecordVisibility.hiddenCount > 0 && metrics.isEmpty() && summaries.isEmpty()) {
                    // 第 229 轮：全被隐藏时给一条明说 + 入口（网页 `.stats-all-hidden`
                    // `{padding:28px 16px;border-radius:14px;font-size:13px;line-height:1.6;
                    // color:secondary;background:bg-card;gap:10px}`）
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(14.dp))
                            .padding(horizontal = 16.dp, vertical = 28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            "当前没有可展示的统计项：记录项可能被隐藏了，或所选时段内只有被隐藏的记录。",
                            fontSize = 13.sp,
                            lineHeight = 20.8.sp,
                            color = Pj.c(0xFF5C5275),
                            textAlign = TextAlign.Center,
                        )
                        Text(
                            "管理记录项",
                            modifier = Modifier
                                .clickable(onClick = { showManage = true })
                                .padding(horizontal = 8.dp, vertical = 6.dp),
                            fontSize = 13.sp,
                            lineHeight = 20.8.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Pj.c(0xFFC44680),
                        )
                    }
                } else {
                    // 文案/字段口径照网页 `.empty-state{15/24 #6B6480}`、`.empty-icon{48px}`、CTA 13sp 主色；
                    // 但**纵向留白按安卓收窄**（第 419 轮 L-720）：统计面板内嵌在记录页日历下方
                    // （面板顶 ≈1689px，屏高 2992、内容底 2920），照网页 60px 上下留白 + 76.8px 图标会把
                    // 「暂无数据，先去记录一些吧」和「去记录今天」顶到屏幕底之外 —— 用户只看到一个 📈，
                    // 滑一下才出字（r417-02 / r419-01 vs r419-03）。改成 24dp 留白 + 56dp 图标位，
                    // 三段总高 204dp，内嵌场景下不必滚动也看得全。
                    Column(
                        Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(Modifier.height(56.dp).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
                            Text("📈", fontSize = 40.sp, lineHeight = 56.sp)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(
                            if (period != StatsPeriod.ALL && allDaily.isNotEmpty()) "该时段暂无记录，可切换到「孕期全部」" else "暂无数据，先去记录一些吧",
                            fontSize = 15.sp,
                            lineHeight = 24.sp,
                            color = Pj.c(0xFF6B6480),
                            textAlign = TextAlign.Center,
                        )
                        // 第 251 轮跟上游 #5/#20：空态给真入口（独立页「去记录今天」，时段空则给「看孕期全部」）
                        Spacer(Modifier.height(10.dp))
                        val ctaText = if (period != StatsPeriod.ALL && allDaily.isNotEmpty()) "看孕期全部" else "去记录今天"
                        val ctaAction: () -> Unit = if (period != StatsPeriod.ALL && allDaily.isNotEmpty()) {
                            { period = StatsPeriod.ALL }
                        } else {
                            { onRecordToday() }
                        }
                        // 第 419 轮：原来 `.clickable().padding().height(48.dp)` 的点击区只是文字本身
                        // （dump 实测 [535,2612][809,2680] = 68px ≈ 22.6dp），不符合「触控 ≥48dp」；
                        // 改成 Box 先占 48dp 再由 clickable 收口，点击区 = 144px。
                        Box(
                            Modifier
                                .height(48.dp)
                                .clickable(role = Role.Button, onClick = ctaAction)
                                .padding(horizontal = 12.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                ctaText,
                                fontSize = 13.sp,
                                lineHeight = 20.8.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Pj.c(0xFFC44680),
                            )
                        }
                    }
                }
            }
        }

        items(metrics, key = { it.key }) { m ->
            MetricCardView(m, flash = flashKey == m.key, labels = shortDates)
        }

        // 汇总卡自带 `margin-bottom:12`（SummaryCard.vue `.summary-card`），叠在 flex `gap:12` 上
        // ⇒ 汇总卡之间是 **24**，而最后一张 metric 到第一张 summary 仍是 12。
        // 网页只有这一处是 24，所以单独插 12dp 补隙，而不是把整列的 spacedBy 改成 24（L-316）。
        summaries.forEachIndexed { i, s ->
            if (i > 0) item(key = "sum-gap-" + i) { Spacer(Modifier.height(12.dp)) }
            item(key = "sum-" + s.title) { SummaryCardView(s) }
        }
    }

    if (showManage) RecordVisibilityDialog(app) { showManage = false }
}  // StatsPanel 结束

/**
 * 「还没有档案 / 本地读不出来」用的整块提示（第 251 轮跟上游两档错误块）。
 * 文案说清**为什么**没图 + 下一步去哪儿；入口是真按钮（48dp），不是一句淡色文字。
 */
@Composable
private fun StatsNotice(
    icon: String,
    title: String,
    body: String,
    actionLabel: String,
    onAction: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(14.dp))
            .padding(horizontal = 18.dp, vertical = 26.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            icon,
            fontSize = 40.sp,
            lineHeight = 56.sp,
            modifier = Modifier.clearAndSetSemantics { },
        )
        Text(
            title,
            fontSize = 15.sp,
            lineHeight = 24.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            body,
            fontSize = 13.sp,
            lineHeight = 20.8.sp,
            color = Pj.c(0xFF6B6480),
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(4.dp))
        Box(
            Modifier
                .height(48.dp)
                .clickable(role = Role.Button, onClick = onAction)
                .padding(horizontal = 16.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                actionLabel,
                fontSize = 14.sp,
                lineHeight = 22.4.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(0xFFC44680),
            )
        }
    }
}

// ====== 头部 ======

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StatsHeader(
    period: StatsPeriod,
    onPeriod: (StatsPeriod) -> Unit,
    info: String,
    state: StatsState,
    chips: List<AlertChip>,
    alertRows: List<AlertRow>,
    showList: Boolean,
    onToggleList: () -> Unit,
    showAllAlerts: Boolean,
    onToggleAllAlerts: () -> Unit,
    measuredText: String,
    onFocus: (String) -> Unit,
    onOpenDay: (String) -> Unit,
    hiddenCount: Int = 0,
    onManage: () -> Unit = {},
    repsFailed: Boolean = false,
    onRetryReps: () -> Unit = {},
    repsPending: Boolean = false,
    repsKind: FailKind? = null,
    repsDetail: String? = null,
    onSettings: () -> Unit = {},
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 1.dp,
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Text(
                "数据统计",
                // 第 211 轮 430 真值（compact 版式）：`.stats-title` 手机档 **14/18.2·700**（16 是独立页 `--page` 的）
                style = MaterialTheme.typography.titleSmall.copy(fontSize = 14.sp, lineHeight = 18.2.sp),
                fontWeight = FontWeight.Bold,
                // 第 251 轮跟上游 #43：这一块是页面的标题层级（读屏要能当标题跳过去）
                modifier = Modifier.semantics { heading() },
            )
            // `.stats-title{margin:0 0 10px}`（compact；page 版才是 12）
            Spacer(Modifier.height(10.dp))
            // 第 251 轮跟上游 #18：时段是个「组」，按钮要报出选中状态
            val columns = if (androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.15f) 2 else 4
            Column(Modifier.fillMaxWidth().semantics { contentDescription = "统计时段" }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                StatsPeriod.entries.chunked(columns).forEach { periods ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        periods.forEach { p ->
                            PeriodPill(p.label, p == period, Modifier.weight(if (p == StatsPeriod.ALL && columns == 4) 1.22f else 1f)) { onPeriod(p) }
                        }
                    }
                }
            }
            // `.period-tabs{margin-bottom:6px}`（compact）
            Spacer(Modifier.height(6.dp))
            Text(
                info,
                style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp, lineHeight = 19.2.sp),
                // `.period-info` color: var(--text-hint) = #6B6480（App 令牌 onSurfaceVariant 是偏棕的 #54433F）
                color = Pj.c(0xFF6B6480),
                // 第 251 轮跟上游 #19：时段摘要变化 = 状态变化，读屏要主动念一遍
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )

            // 第 251 轮跟上游 ChartContainer #41：会话数据（胎动/宫缩当天代表）读失败不再静默 ——
            // 失败时说清「当天按手填值画」并给原地重试；读取中给一行 progress 语义。
            if (repsPending && state == StatsState.Ready) {
                Spacer(Modifier.height(4.dp))
                Text(
                    "正在读取胎动 / 宫缩会话…",
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFF6B6480),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            if (repsFailed) {
                Spacer(Modifier.height(4.dp))
                // 第 290 轮：收编 `FailLine`（第 279 轮的模板），句子一律由 `failHintOf` 一处出。
                // 之前这里是第 260 轮手写的一整段 when + 自绘 48dp 下划线按钮，五个档位各写一句，
                // 与首页看板/相册/饮食那几页措辞已经开始漂（同样的「断网」说了三种话）。
                // 主语取「当天的胎动 / 宫缩会话值」而不是「会话」—— 断网时图表照旧按手填值画，
                // 「值没丢」这句话才落得到实处；档位为「配对失效」时模板不给重试按钮（那是骗人）。
                FailLine(
                    kind = repsKind,
                    subject = "当天的胎动 / 宫缩会话值",
                    detail = repsDetail,
                    onRetry = onRetryReps,
                    modifier = Modifier.padding(vertical = 2.dp),
                )
            }


            // 第 229 轮：`.stats-manage-row{justify-content:flex-end;gap:8px;margin-top:4px}`
            // 有记录项被隐藏时才出现（`v-if="hiddenRecordTypeCount"`）：左边一句 hint，右边入口。
            if (hiddenCount > 0) {
                Spacer(Modifier.height(4.dp))
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "已隐藏 $hiddenCount 个记录项（统计里不显示）",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                    Text(
                        "管理记录项",
                        modifier = Modifier
                            .clickable(onClick = onManage)
                            .padding(horizontal = 4.dp, vertical = 2.dp),
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Pj.c(0xFFC44680),
                    )
                }
            }
            // 真源里「本期提醒」标签、越界胶囊、「看是哪几天」是**同一个 flex-wrap 行**
            // （StatsPanel.vue L17–26 的 .alert-row），不是"标签+按钮一行、胶囊另起一行"。
            if (chips.isNotEmpty() || !measuredText.isNullOrBlank()) {
                Spacer(Modifier.height(8.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    // FlowRow 没有「行内垂直居中」参数（本工程 Compose 版本里没有 itemVerticalAlignment），
                    // 给标签加一点上下内边距，让它的视觉中线与 30dp 高的胶囊齐平。
                    Text(
                        "本期提醒",
                        style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp),
                        fontWeight = FontWeight.SemiBold,
                        // `.alert-label` color: var(--text-secondary) = #5C5275
                        color = Pj.c(0xFF5C5275),
                        modifier = Modifier.padding(vertical = 6.dp),
                    )
                    if (chips.isNotEmpty()) {
                        chips.forEach { c ->
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = Pj.c(0xFFFDF2F2),
                                border = BorderStroke(1.dp, Pj.c(0xFFE64646).copy(alpha = 0.22f)),
                                modifier = Modifier
                                    // 第 251 轮：触控 48dp（上游 #22 把 40 → 44；安卓按 48dp 无障碍下限）
                                    .height(48.dp)
                                    .clickable(role = Role.Button) { onFocus(c.metric) }
                                    .semantics { contentDescription = "${c.text}，点按跳到这张卡" },
                            ) {
                                Box(
                                    Modifier.padding(horizontal = 12.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        c.text,
                                        style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp, lineHeight = 19.2.sp),
                                        fontWeight = FontWeight.SemiBold,
                                        color = Pj.c(0xFFB32D2D),
                                    )
                                }
                            }
                        }
                        AlertMoreButton(showList, onToggleList)
                    } else {
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Pj.c(0xFFF1FAF4),
                            border = BorderStroke(1.dp, Pj.c(0xFF4EA750).copy(alpha = 0.24f)),
                            modifier = Modifier.height(48.dp),
                        ) {
                            Box(
                                Modifier.padding(horizontal = 12.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    "已记录的${measuredText}均在参考区间内",
                                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp, lineHeight = 19.2.sp),
                                    fontWeight = FontWeight.SemiBold,
                                    color = Pj.c(0xFF3F7F42),
                                )
                            }
                        }
                    }
                }
            }

            if (showList && alertRows.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    // 真源 `.alert-list{background:var(--bg-color-2,#f6f1ee); border:1px solid var(--border-color,#efe7ef)}`
                    color = Pj.c(0xFFF6F1EE),
                    border = BorderStroke(1.dp, Pj.c(0xFFEFE7EF)),
                ) {
                    Column(
                        Modifier
                            .padding(horizontal = 10.dp, vertical = 6.dp)
                            .semantics { contentDescription = "越界明细，共 ${alertRows.size} 条" },
                    ) {
                        Text(
                            "点某一行可跳到那天的记录",
                            // 第 251 轮：11px 提到 12（上游 #23，说明文字太小）
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            color = Pj.c(0xFF6B6480),
                            modifier = Modifier.padding(bottom = 4.dp),
                        )
                        val shown = if (showAllAlerts) alertRows else alertRows.take(ALERT_ROW_LIMIT)
                        shown.forEachIndexed { idx, o ->
                            // 真源 `.alert-item + .alert-item{border-top:1px dashed var(--border-color,#efe7ef)}`：
                            // 第 211 轮漏了这条，三行之间没有分隔，读起来像一行折了三次
                            if (idx > 0) {
                                Canvas(
                                    Modifier.fillMaxWidth().height(1.dp),
                                ) {
                                    val dash = 3.dp.toPx()
                                    drawLine(
                                        color = Pj.c(0xFFEFE7EF),
                                        start = androidx.compose.ui.geometry.Offset(0f, size.height / 2),
                                        end = androidx.compose.ui.geometry.Offset(size.width, size.height / 2),
                                        strokeWidth = size.height,
                                        pathEffect = androidx.compose.ui.graphics.PathEffect
                                            .dashPathEffect(floatArrayOf(dash, dash), 0f),
                                    )
                                }
                            }
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .clickable(role = Role.Button) { onOpenDay(o.date) }
                                    .semantics {
                                        // 第 251 轮跟上游 #17：一行本来只有「12-20 收缩压 142 mmHg 偏高 ›」，
                                        // 读屏念成一串碎片；这里拼一句完整描述。
                                        contentDescription =
                                            "${o.date}，${o.label} ${o.value} ${o.unit}，" +
                                                (if (o.high) "偏高" else "偏低") + "，查看当天记录"
                                    }
                                    .padding(vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    o.date,
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    color = Pj.c(0xFF6B6480),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    o.label,
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    color = Pj.c(0xFF5C5275),
                                )
                                Spacer(Modifier.weight(1f))
                                Text(
                                    "${o.value} ${o.unit}",
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (o.high) Pj.c(0xFFB32D2D) else Pj.c(0xFF17709B),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    if (o.high) "偏高" else "偏低",
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    color = Pj.c(0xFF6B6480),
                                    modifier = Modifier.width(28.dp),
                                    textAlign = TextAlign.End,
                                )
                                Spacer(Modifier.width(6.dp))
                                Text("›", fontSize = 12.sp, color = Pj.c(0xFF6B6480))
                            }
                        }
                        // 第 251 轮跟上游 #16：原来只有一句「另有 N 条未展开」，没有入口 ——
                        // 越界记录多的时候那 N 条永远看不到。这里给「展开全部」按钮（48dp）。
                        if (alertRows.size > ALERT_ROW_LIMIT) {
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .clickable(role = Role.Button, onClick = onToggleAllAlerts)
                                    .semantics {
                                        stateDescription = if (showAllAlerts) "已展开全部 ${alertRows.size} 条" else "只显示前 $ALERT_ROW_LIMIT 条"
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    if (showAllAlerts) "收起，只看前 $ALERT_ROW_LIMIT 条"
                                    else "展开全部 ${alertRows.size} 条（按日期倒序）",
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = Pj.c(0xFF5C5275),
                                    textDecoration = TextDecoration.Underline,
                                )
                            }
                        }
                    }
                }
            }

            if (!measuredText.isNullOrBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    "参考区间取自妊娠期高血压、高血糖诊治指南与胎心基线；血糖按日常管理目标判读（不是 75g OGTT 的诊断界值）。仅作提示，不替代医生判断。",
                    // 第 251 轮：11 → 12sp（上游 #23）
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFF6B6480),
                )
            }
        }
    }
}

/** 真源 `.alert-more-btn`（padding 6px 4px / 12px）：裸文字 + 下划线，不是主色按钮 */
@Composable
private fun AlertMoreButton(showList: Boolean, onToggleList: () -> Unit) {
    // 第 251 轮：40 → 48dp 触控，并报出展开状态（上游 #17 的 aria-expanded）
    Box(
        Modifier
            .height(48.dp)
            .clickable(role = Role.Button, onClick = onToggleList)
            .semantics { stateDescription = if (showList) "明细已展开" else "明细未展开" },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (showList) "收起明细" else "看是哪几天",
            style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp),
            color = Pj.c(0xFF5C5275),
            textDecoration = TextDecoration.Underline,
            modifier = Modifier.padding(horizontal = 4.dp),
        )
    }
}

@Composable
private fun PeriodPill(label: String, active: Boolean, modifier: Modifier, onClick: () -> Unit) {
    // 第 251 轮跟上游 #22：选中不再硬写粉色渐变 + 白字（深色主题下对比度不可控），
    // 改用主题主色 + onPrimary；高度 40 → 48dp（安卓触控下限）。
    Surface(
        shape = RoundedCornerShape(24.dp),
        color = if (active) MaterialTheme.colorScheme.primary else Pj.c(0xFFFFFAFD),
        border = if (active) null else BorderStroke(1.dp, Pj.c(0xFFEFE7EF)),
        modifier = modifier.heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { stateDescription = if (active) "已选中" else "未选中" },
    ) {
        Box(Modifier.padding(horizontal = 3.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
            Text(
                label,
                fontSize = 13.sp,
                lineHeight = 20.8.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (active) MaterialTheme.colorScheme.onPrimary else Pj.c(0xFF5C5275),
            )
        }
    }
}

// ====== 数值卡 ======

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MetricCardView(m: MetricCardData, flash: Boolean, labels: List<String>) {
    var showTable by remember(m.key) { mutableStateOf(false) }
    // 第 251 轮跟上游 #24：原来按**点数**求和 —— 血压一天收缩 + 舒张算 2，只记过一天的卡
    // 不会显示「只有 1 次记录」；现在按**天**去重（有任意一个系列有值就算这天一条）。
    val validDayCount = m.series.firstOrNull()?.indices?.count { i ->
        m.series.any { s -> s.getOrNull(i) != null }
    } ?: 0
    val total = m.series.firstOrNull()?.size ?: m.rows.size
    val labelList = if (labels.size == total) labels else m.rows.map { it.date }
    // 第 251 轮跟上游 #25：缩放条按**实际点数**（任一序列 > 40）决定，不按坐标轴天数 ——
    // 30 天窗口里只有 2 个点的稀疏指标原来也会冒出一条没用的缩放条。
    val zoomable = m.series.any { s -> s.count { it != null } > 40 }
    var winStart by remember(m.key, total) { mutableIntStateOf(0) }
    var winEnd by remember(m.key, total) { mutableIntStateOf(maxOf(total - 1, 0)) }
    // 第 251 轮跟上游 #30/#14：卡头起止用**完整日期**，否则跨年时 `12-20~01-05` 分不清年份
    fun d(r: TableRow) = r.fullDate ?: r.date
    val meta = when (m.rows.size) {
        0 -> ""
        1 -> "${d(m.rows[0])} · 1 条"
        else -> "${d(m.rows.first())}~${d(m.rows.last())} · ${m.rows.size} 条"
    }

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            // 点胶囊跳过来时读屏能听到「已定位到某张卡」，而不是静默滚过去
            .semantics { if (flash) liveRegion = LiveRegionMode.Polite },
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 1.dp,
        border = if (flash) BorderStroke(2.dp, Pj.c(0xFFE64646).copy(alpha = 0.7f)) else null,
    ) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    m.title,
                    style = MaterialTheme.typography.titleSmall.copy(fontSize = 14.sp),
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f).semantics { heading() },
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (meta.isNotEmpty()) {
                    Text(
                        meta,
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                    Spacer(Modifier.width(6.dp))
                }
                // 第 251 轮跟上游 #28：没有单位（自定义无单位项）不再渲染一个空胶囊
                if (m.unit.isNotBlank()) {
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = Pj.c(0xFFF6F1EE),
                    ) {
                        Text(
                            m.unit,
                            // `.card-unit` bg var(--bg-color-2)=#F6F1EE、字色 #6B6480
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            color = Pj.c(0xFF6B6480),
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        )
                    }
                }
            }

            // 卡片头 `margin-bottom:12`；其下每个块的 `margin` 会吃掉一部分：
            // hint 是 `-6 0 10`、参考行是 `-4 0 10`、汇总条是 `0 0 10` ⇒ 头→第一块的间距 6 / 8 / 12。
            val refLabels = m.ranges.filterNotNull().map { it.label }
            Spacer(Modifier.height(if (m.hint != null) 6.dp else if (refLabels.isNotEmpty()) 8.dp else 12.dp))

            if (m.hint != null) {
                Text(
                    m.hint,
                    // 第 251 轮：10 → 12sp（上游 #35 的 meta/hint/ref 字号）
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFF6B6480),
                )
            }

            if (refLabels.isNotEmpty()) {
                if (m.hint != null) Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier
                            .width(14.dp)
                            .height(8.dp)
                            .background(Pj.c(0x2410B981), RoundedCornerShape(2.dp))
                            .border(1.dp, Pj.c(0x8CEF4444), RoundedCornerShape(2.dp)),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "参考 ${refLabels.joinToString(" / ")}",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = Pj.c(0xFF5C5275),
                    )
                    Text(
                        "（超出区间的点标红）",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                }
            }

            val summary = summaryItems(m)
            if (summary.isNotEmpty()) {
                // 上一块自带 `margin-bottom:10`；但若汇总条就是**第一块**，它上面的间距已经由
                // 卡片头的 `margin-bottom:12` 给过了 —— 这里再加一次就变成 24（第 211 轮实拍抓到的 24dp 偏差）
                if (m.hint != null || refLabels.isNotEmpty()) Spacer(Modifier.height(10.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    summary.forEach { (label, value, warn) ->
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            // `.sum-item` bg var(--bg-color-2)=#F6F1EE、border 1px var(--divider-color)=#F1EBF2
                            color = if (warn) Pj.c(0xFFFDF2F2) else Pj.c(0xFFF6F1EE),
                            border = BorderStroke(
                                1.dp,
                                if (warn) Pj.c(0xFFE64646).copy(alpha = 0.25f) else Pj.c(0xFFF1EBF2),
                            ),
                        ) {
                            Row(Modifier.padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    label,
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    color = if (warn) Pj.c(0xFFB32D2D) else Pj.c(0xFF6B6480),
                                )
                                Spacer(Modifier.width(5.dp))
                                Text(
                                    value,
                                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp, lineHeight = 20.8.sp),
                                    fontWeight = if (warn) FontWeight.Bold else FontWeight.Medium,
                                    color = if (warn) Pj.c(0xFFB32D2D) else Pj.c(0xFF1F1730),
                                )
                            }
                        }
                    }
                }
            }

            if (m.series.size > 1) {
                // 与网页端一致：多系列在图表上方给出图例（颜色 + 名称）
                Spacer(Modifier.height(8.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    val palette = listOf(m.color, Pj.c(0xFFF97316), Pj.c(0xFF10B981))
                    m.legend.forEachIndexed { idx, name ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                Modifier
                                    .size(8.dp)
                                    .background(palette.getOrNull(idx) ?: m.color, RoundedCornerShape(4.dp)),
                            )
                            Spacer(Modifier.width(5.dp))
                            Text(
                                name,
                                fontSize = 12.sp,
                                lineHeight = 19.2.sp,
                                color = Pj.c(0xFF6B6480),
                            )
                        }
                    }
                }
            }

            if (validDayCount == 1) {
                // `.card-note{margin:-4 0 8;color:#6B6480}` ⇒ 汇总条 mb10 减 4 = 6
                Spacer(Modifier.height(6.dp))
                Text(
                    // 第 251 轮跟上游 #24：按「天」说 —— 血压一天测一次会画两个点，说「只有 1 次记录」是错的
                    "只有 1 天记录，画出的是单点，还看不出走势",
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFF6B6480),
                )
            }

            // 到图的间距：单点提示 mb8 / 图例（网页端图例在 echarts 内底部，这里改画在上方）8 / 汇总条 mb10
            Spacer(
                Modifier.height(
                    when {
                        validDayCount == 1 -> 8.dp
                        m.series.size > 1 -> 8.dp
                        summary.isNotEmpty() -> 10.dp
                        m.hint != null || refLabels.isNotEmpty() -> 10.dp
                        else -> 12.dp
                    },
                ),
            )
            if (validDayCount > 0) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        // 第 251 轮跟上游 #29/#40：图表本身就是一张「图」，读屏要能听到「哪张卡、几个点、
                        // 最新/平均多少」；只绑 contentDescription，不给 role=img（Compose 没有等价标签，
                        // clickable=false 的 Box 在 TalkBack 里本来就是图片式朗读）。
                        .semantics {
                            contentDescription = buildString {
                                append(m.title)
                                append("趋势图，")
                                append("${m.rows.size} 条记录，")
                                val first = summary.firstOrNull()
                                summary.forEachIndexed { i, s ->
                                    if (i > 0) append("，")
                                    append("${s.label} ${s.value}")
                                }
                                if (first == null) append("暂无汇总数字")
                            }
                        }
                        // 网页端 dataZoom 是两段：slider（下面的缩放条）+ inside（图内双指/滚轮缩放，MetricCard.vue L536–549）。
                        // 手机上没有滚轮，这里补「图内双指捏合」这一段，和缩放条共用同一个 winStart/winEnd。
                        .pinchWindow(zoomable, total, winStart, winEnd) { a, b ->
                            winStart = a
                            winEnd = b
                        },
                ) {
                    StatChart(
                        series = m.series,
                        color = m.color,
                        ranges = m.ranges,
                        labels = labelList,
                        winStart = winStart,
                        winEnd = winEnd,
                        // 真源手机档：`.chart-wrap` 180px、带缩放条时 `.has-zoom` 226px
                        modifier = Modifier.fillMaxWidth().height(if (zoomable) 226.dp else 180.dp),
                    )
                }
            } else {
                // 第 251 轮跟上游 #34：运动 / 宫缩这类「只填类型或次数」的记录没有可画的数，
                // 原来一律说「数据不足，无法绘制图表」，看起来像数据坏了；改说清口径。
                Box(Modifier.fillMaxWidth().height(80.dp), contentAlignment = Alignment.Center) {
                    Text(
                        m.noChartText ?: "数据不足，无法绘制图表",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 12.dp),
                    )
                }
            }

            // 点数多时给一条拖得动的缩放条（对应网页 MetricCard.vue 的 dataZoom slider）：
            // 默认整段显示，拖窄后只看那一段；两端都不会把数据「偷偷裁掉」。
            if (zoomable && total > 1) {
                Spacer(Modifier.height(4.dp))
                ZoomStrip(
                    total = total,
                    start = winStart,
                    end = winEnd,
                    onChange = { a, b ->
                        winStart = a
                        winEnd = b
                    },
                )
            }

            // `.chart-wrap{margin-bottom:4}` + `.table-section{margin-top:8;border-top:1px solid var(--bg-color-2)}`
            // ⇒ 图 → 分隔线 4、线 → 「数据列表」12，而且**有一条 1px 分隔线**（此前直接贴在一起）
            Spacer(Modifier.height(4.dp))
            Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFF6F1EE)))
            Spacer(Modifier.height(8.dp))
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button) { showTable = !showTable }
                    .semantics { stateDescription = if (showTable) "数据列表已展开" else "数据列表已收起" },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (showTable) "▾ 收起" else "▸ 数据列表 (${m.rows.size}条)",
                    // `.table-toggle{padding:8px;font-size:12;font-weight:600;color:#6B6480}`
                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.sp, lineHeight = 19.2.sp),
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(0xFF6B6480),
                )
            }

            if (showTable && m.rows.isNotEmpty()) {
                val hasExtra = m.rows.any { it.extra != null }
                val hasNote = m.rows.any { it.note != null }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp)
                        // 第 251 轮跟上游 #31：表头读屏要念出「日期 / 数值 / 补充 / 备注」，
                        // 否则 TalkBack 逐格念数字，听不出哪一格是什么
                        .semantics { contentDescription = "表头：日期 数值" + (if (hasExtra) " 补充" else "") + (if (hasNote) " 备注" else "") },
                ) {
                    Text("日期", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.8f))
                    Text("数值", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1.6f))
                    if (hasExtra) Text("补充", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.9f))
                    if (hasNote) Text("备注", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                }
                m.rows.forEach { r ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(vertical = 3.dp)
                            // 每一行拼成一句（上游 #31 的 aria-label）
                            .semantics {
                                contentDescription = buildString {
                                    append(r.fullDate ?: r.date)
                                    append("，")
                                    append(r.value)
                                    if (r.extra != null) append("，补充 ${r.extra}")
                                    if (r.note != null) append("，备注 ${r.note}")
                                    if (r.warn) append("，超出参考范围")
                                }
                            },
                        verticalAlignment = Alignment.Top,
                    ) {
                        Text(
                            r.date,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(0.8f),
                        )
                        Text(
                            r.value,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = if (r.warn) Pj.c(0xFFB32D2D) else MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1.6f),
                        )
                        if (hasExtra) Text(
                            r.extra ?: "-",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(0.9f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (hasNote) Text(
                            r.note ?: "-",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.85f),
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

/**
 * 图内缩放 + 平移，对齐网页 `dataZoom[{type:'inside'}]`（MetricCard.vue L536–549）。
 * - 两指捏合：以当前窗口中心为锚点收放（`inside` 的 zoom）。
 * - 单指横向拖动：窗口已经拖窄时左右平移（`inside` 的 pan）。只吃横向，竖向留给外层 LazyColumn。
 * 两者共用缩放条那套 winStart/winEnd 状态，最小 MIN_ZOOM_POINTS 个点。
 */
@Composable
private fun Modifier.pinchWindow(
    enabled: Boolean,
    total: Int,
    start: Int,
    end: Int,
    onChange: (Int, Int) -> Unit,
): Modifier {
    if (!enabled || total <= MIN_ZOOM_POINTS) return this
    val curStart by rememberUpdatedState(start)
    val curEnd by rememberUpdatedState(end)
    val curChange by rememberUpdatedState(onChange)
    val minPoints = minOf(MIN_ZOOM_POINTS, total)
    return this
        .pointerInput(total) {
            awaitEachGesture {
                // 混着单指也可以，但只有出现第二根手指才动作
                awaitFirstDown(requireUnconsumed = false)
                do {
                    val ev = awaitPointerEvent()
                    if (ev.changes.count { it.pressed } >= 2) {
                        val zoom = ev.calculateZoom()
                        if (zoom > 0f && zoom != 1f) {
                            val span = curEnd - curStart + 1
                            val newSpan = (span / zoom).roundToInt().coerceIn(minPoints, total)
                            val anchor = (curStart + curEnd) / 2f
                            var ns = (anchor - (newSpan - 1) / 2f).roundToInt()
                            var ne = ns + newSpan - 1
                            if (ns < 0) {
                                ns = 0
                                ne = newSpan - 1
                            }
                            if (ne > total - 1) {
                                ne = total - 1
                                ns = ne - newSpan + 1
                            }
                            if (ns != curStart || ne != curEnd) curChange(ns, ne)
                        }
                        // 两指事件一律消费：否则会同时触发外层列表滚动
                        ev.changes.forEach { it.consume() }
                    }
                } while (ev.changes.any { it.pressed })
            }
        }
        .pointerInput(total) {
            var acc = 0f
            detectHorizontalDragGestures(
                onDragStart = { acc = 0f },
                onDragEnd = { acc = 0f },
                onDragCancel = { acc = 0f },
                onHorizontalDrag = { change, dragX ->
                    val span = curEnd - curStart + 1
                    // 整段都在窗口里时平移没有意义，别把滚动顺手吃掉
                    if (span < total) {
                        change.consume()
                        val perPoint = size.width.toFloat().coerceAtLeast(1f) / (total - 1).coerceAtLeast(1)
                        // 手指往右 = 看更早的日期（窗口左移）
                        acc += -dragX / perPoint
                        val step = acc.toInt()
                        if (step != 0) {
                            acc -= step
                            var ns = (curStart + step).coerceIn(0, total - span)
                            if (ns != curStart) {
                                curChange(ns, ns + span - 1)
                            }
                        }
                    }
                },
            )
        }
}

/**
 * 统计卡下方的缩放条，对齐网页 ECharts `dataZoom.slider` 的形态：
 * 细轨道（4dp）+ 半透明选中带 + 两个圆手柄，而不是 Material3 那种 16dp 粗滑杆。
 * 拖左/右手柄改变可见窗口下标；保底 MIN_ZOOM_POINTS 个点，避免拖成一条线看不出走势。
 */
@Composable
private fun ZoomStrip(total: Int, start: Int, end: Int, onChange: (Int, Int) -> Unit) {
    val denom = maxOf(total - 1, 1)
    val keep = minOf(MIN_ZOOM_POINTS, total)
    val curStart by rememberUpdatedState(start)
    val curEnd by rememberUpdatedState(end)
    val curChange by rememberUpdatedState(onChange)
    // 深色下 22%/30% 太淡，实测几乎看不出轨道（真机截图扫像素才找到）——深色加一档
    val dark = isSystemInDarkTheme()
    val trackColor = MaterialTheme.colorScheme.outline.copy(alpha = if (dark) 0.45f else 0.22f)
    val bandColor = Pj.c(0xFFE879A0).copy(alpha = if (dark) 0.42f else 0.30f)
    val handleColor = Pj.c(0xFFE879A0)

    Box(
        Modifier
            .fillMaxWidth()
            // 两端各留 36dp：手柄贴到屏幕边缘时，横向拖动会被系统手势导航识别成「返回」，
            // 直接退出页面（真机踩过）。这段内缩是触屏必要的安全边界。
            .padding(horizontal = 36.dp)
            .height(26.dp)
            .pointerInput(total) {
                var mode = 0 // 1 = 左端，2 = 右端
                // 只认横向拖动：竖向滑动留给外层 LazyColumn 滚动，
                // 否则手指落在缩放条上往上划，整页纹丝不动（真机踩过）。
                detectHorizontalDragGestures(
                    onDragStart = { off ->
                        val w = size.width.toFloat().coerceAtLeast(1f)
                        val xs = w * curStart / denom
                        val xe = w * curEnd / denom
                        mode = if (Math.abs(off.x - xs) <= Math.abs(off.x - xe)) 1 else 2
                    },
                    onDragEnd = { mode = 0 },
                    onDragCancel = { mode = 0 },
                    onHorizontalDrag = { change, _ ->
                        change.consume()
                        val w = size.width.toFloat().coerceAtLeast(1f)
                        val idx = ((change.position.x / w).coerceIn(0f, 1f) * denom).roundToInt()
                        when (mode) {
                            1 -> curChange(idx.coerceIn(0, maxOf(curEnd - keep + 1, 0)), curEnd)
                            2 -> curChange(curStart, idx.coerceIn(minOf(curStart + keep - 1, total - 1), total - 1))
                        }
                    },
                )
            },
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val tw = size.width
            val cy = size.height / 2f
            val th = 4.dp.toPx()
            drawRoundRect(trackColor, Offset(0f, cy - th / 2f), Size(tw, th), CornerRadius(th / 2f))
            val xs = tw * start / denom
            val xe = tw * end / denom
            drawRoundRect(bandColor, Offset(xs, cy - th / 2f), Size((xe - xs).coerceAtLeast(0f), th), CornerRadius(th / 2f))
            listOf(xs, xe).forEach { x ->
                drawCircle(handleColor, 6.dp.toPx(), Offset(x, cy))
                drawCircle(Color.White, 2.2f.dp.toPx(), Offset(x, cy))
            }
        }
    }
}

private data class SumItem(val label: String, val value: String, val warn: Boolean)private fun summaryItems(m: MetricCardData): List<SumItem> {
    val out = mutableListOf<SumItem>()
    val multi = m.series.size > 1
    m.series.forEachIndexed { idx, s ->
        val nums = s.filterNotNull()
        if (nums.isEmpty()) return@forEachIndexed
        val range = m.ranges.getOrNull(idx)
        val prefix = if (multi) m.legend.getOrNull(idx)?.plus(" ") ?: "" else ""
        val last = nums.last()
        val lastText = fmt(last)
        out += SumItem(prefix + "最新", lastText, range?.judge(lastText.toDoubleOrNull())?.let { it != 0 } ?: false)
        val avg = nums.average()
        val avgText = fmt(avg)
        out += SumItem(prefix + "平均", avgText, range?.judge(avgText.toDoubleOrNull())?.let { it != 0 } ?: false)
        if (!multi) {
            val min = nums.min()
            val max = nums.max()
            out += SumItem("范围", "${fmt(min)}~${fmt(max)}", false)
            val delta = last - nums.first()
            val sign = when {
                delta > 0 -> "+"
                delta < 0 -> "−"
                else -> "±"
            }
            out += SumItem("变化", sign + fmt(Math.abs(delta)), false)
        }
    }
    if (m.ranges.any { it != null }) {
        // 表里可能有被过滤掉的空行，用整段日期更准：按有值的日期判
        val badDays = countOutlierDays(m)
        out += SumItem("超出参考", if (badDays > 0) "$badDays 天" else "0 天", badDays > 0)
    }
    m.extras.forEach { (l, v) -> out += SumItem(l, v, false) }
    return out
}

private fun countOutlierDays(m: MetricCardData): Int {
    val days = HashSet<Int>()
    m.series.forEachIndexed { idx, s ->
        val range = m.ranges.getOrNull(idx) ?: return@forEachIndexed
        s.forEachIndexed { i, v -> if (v != null && range.judge(v) != 0) days += i }
    }
    return days.size
}

// ====== 曲线 ======

@Composable
private fun StatChart(
    series: List<List<Double?>>,
    color: Color,
    ranges: List<RefRange?>,
    labels: List<String>,
    modifier: Modifier = Modifier,
    winStart: Int = 0,
    winEnd: Int = labels.size - 1,
) {
    val measurer = rememberTextMeasurer()
    val axisColor = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
    val gridColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.22f)

    Canvas(modifier) {
        val padLeft = 36.dp.toPx()
        val padRight = 8.dp.toPx()
        val padTop = 10.dp.toPx()
        val padBottom = 20.dp.toPx()
        val w = size.width - padLeft - padRight
        val h = size.height - padTop - padBottom
        if (w <= 0f || h <= 0f) return@Canvas

        // 可见窗口：y 轴范围、点、标签都只按这一段算（对应网页 dataZoom 的窗口语义）
        val n = labels.size
        val ws = winStart.coerceIn(0, maxOf(n - 1, 0))
        val we = winEnd.coerceIn(ws, maxOf(n - 1, 0))
        val all = series.flatMap { row -> (ws..we).mapNotNull { row.getOrNull(it) } }
        if (all.isEmpty()) return@Canvas
        var minV = all.min()
        var maxV = all.max()
        // 近似常数序列给一个窄窗口（单点 36.6℃ 贴在 0~40 轴上等于"图坏了"）
        val span = maxV - minV
        if (span == 0.0 || span < Math.abs(maxV) * 0.02) {
            // 常数序列优先用参考区间撑开，让区间带和单点都能看见
            val only = ranges.filterNotNull().firstOrNull { it.min != null && it.max != null }
            if (only != null) {
                minV = only.min!!
                maxV = only.max!!
            } else {
                val pad = maxOf(0.5, Math.abs(maxV) * 0.02)
                minV -= pad
                maxV += pad
            }
        } else {
            // 有真实走势时不给额外哨兵留白：网页端 `scale:true` 直接取数据范围，上下界由整刻度自己撑开
        }

        // y 轴整刻度：网页端 yAxis 是 `scale:true` + 不传 interval，由 ECharts 自己挑整刻度，
        // 所以 17.7 的跨度会画出 54/57/60/63/66/69/72 这种整数刻度，而不是 54.5/58.9/63.4/67.8/72.2 的等分线
        // （第 211 轮 App↔网页实拍对账：小数等分刻度是本轮新发现的差异）。
        fun niceStep(x: Double): Double {
            if (x <= 0 || x.isNaN() || x.isInfinite()) return 1.0
            var v = x
            var p = 1.0
            while (v >= 10.0) { v /= 10.0; p *= 10.0 }
            while (v < 1.0) { v *= 10.0; p /= 10.0 }
            val m = when {
                v <= 1.0 -> 1.0
                v <= 2.0 -> 2.0
                v <= 3.0 -> 3.0
                v <= 5.0 -> 5.0
                else -> 10.0
            }
            return m * p
        }
        val rawSpan = maxV - minV
        var step = niceStep(rawSpan / 6.0)
        var base = Math.floor(minV / step) * step
        var ticks = Math.floor((maxV - base) / step + 1e-9).toInt()
        // 刻度太密或太疏时换一档步长（保证 4~8 条，和 ECharts 默认观感一致）；主步长已经合适就不动它
        if (ticks !in 4..8) for (cand in listOf(8.0, 7.0, 5.0, 4.0, 3.0)) {
            val s2 = niceStep(rawSpan / cand)
            val b2 = Math.floor(minV / s2) * s2
            val t2 = Math.floor((maxV - b2) / s2 + 1e-9).toInt()
            if (t2 in 4..8) { step = s2; base = b2; ticks = t2; break }
        }
        // 轴下界落到整刻度上（否则最低一条网格会画到画布外）
        minV = base
        if (maxV - minV <= 0.0) maxV = minV + 1.0
        val axisTop = maxV

        fun yOf(v: Double): Float = padTop + h - ((v - minV) / (axisTop - minV)).toFloat() * h
        fun xOf(i: Int): Float {
            if (we <= ws) return padLeft + w / 2
            return padLeft + w * (i - ws).toFloat() / (we - ws).toFloat()
        }

        // 横向网格 + y 轴刻度
        for (k in 0..ticks) {
            val v = base + step * k
            if (v > axisTop + 1e-9) break
            val y = yOf(v)
            drawLine(gridColor, Offset(padLeft, y), Offset(padLeft + w, y), strokeWidth = 1f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4f, 4f)))
            val t = measurer.measure(fmt(v), TextStyle(fontSize = 9.sp, color = axisColor))
            drawText(t, topLeft = Offset(0f, y - t.size.height / 2f))
        }

        // 参考区间浅带（有上下界的才涂；单边阈值只画虚线）
        ranges.forEach { r ->
            if (r?.min != null && r.max != null) {
                // 夹到绘图区内：参考区间超出可视轴时不能画到卡片/表格上
                val top = yOf(r.max).coerceIn(padTop, padTop + h)
                val bottom = yOf(r.min).coerceIn(padTop, padTop + h)
                drawRect(
                    color = Pj.c(0x1010B981),
                    topLeft = Offset(padLeft, top),
                    size = Size(w, bottom - top),
                )
            }
        }

        // 上限 / 下限虚线（只给第一条曲线，与网页端一致）
        ranges.getOrNull(0)?.let { r ->
            r.max?.let { drawLine(Pj.c(0x8CEF4444), Offset(padLeft, yOf(it)), Offset(padLeft + w, yOf(it)), strokeWidth = 1f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5f, 5f))) }
            r.min?.let { drawLine(Pj.c(0x73EF4444), Offset(padLeft, yOf(it)), Offset(padLeft + w, yOf(it)), strokeWidth = 1f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5f, 5f))) }
        }

        // 单条曲线叠一条均值虚线
        if (series.size == 1) {
            val nums = series[0].filterNotNull()
            if (nums.isNotEmpty()) {
                val avg = nums.average()
                drawLine(axisColor.copy(alpha = 0.5f), Offset(padLeft, yOf(avg)), Offset(padLeft + w, yOf(avg)), strokeWidth = 1f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 4f)))
                val t = measurer.measure("均 ${fmt(avg)}", TextStyle(fontSize = 9.sp, color = axisColor))
                // 网页端 markLine 的 label 默认落在线的末端（右端）上方，App 原来贴在左端，实拍对账时发现位置不一致
                drawText(t, topLeft = Offset(padLeft + w - t.size.width - 4f, yOf(avg) - t.size.height - 1f))
            }
        }

        val seriesColors = listOf(color, Pj.c(0xFFF97316), Pj.c(0xFF10B981))
        series.forEachIndexed { idx, s ->
            val c = seriesColors.getOrNull(idx) ?: color
            val dash = idx > 0
            val effect = if (dash) PathEffect.dashPathEffect(floatArrayOf(5f, 5f)) else null
            var prev: Offset? = null
            for (i in ws..we) {
                val v = s.getOrNull(i) ?: continue
                val p = Offset(xOf(i), yOf(v))
                prev?.let { drawLine(c, it, p, strokeWidth = if (dash) 2f else 2.5f, pathEffect = effect) }
                prev = p
            }
            // 点与越界标注，口径同网页：系列 `symbol` 由**点数**决定（dates.length > 20 就是 none），
            // 越界点则走独立 markPoint，不管点多少都要红，但只在越界点 ≤6 个时写数值。
            val range = ranges.getOrNull(idx)
            val outCount = (ws..we).count { i ->
                val v = s.getOrNull(i)
                v != null && ((range?.judge(v) ?: 0) != 0)
            }
            // 第 251 轮跟上游 #26：圆点按**这一序列自己的点数**决定，不按坐标轴天数 ——
            // 长时段但只有 2~3 个点的稀疏指标原来把点也藏了，图上几乎看不到记录在哪天。
            val seriesPoints = s.count { it != null }
            if (seriesPoints <= 20) {
                for (i in ws..we) {
                    val v = s.getOrNull(i) ?: continue
                    if (outCount > 0 && (range?.judge(v) ?: 0) != 0) continue
                    drawCircle(color = c, radius = 3.dp.toPx(), center = Offset(xOf(i), yOf(v)))
                }
            }
            for (i in ws..we) {
                val v = s.getOrNull(i) ?: continue
                if ((range?.judge(v) ?: 0) == 0) continue
                val p = Offset(xOf(i), yOf(v))
                drawCircle(Color.White, 5.dp.toPx(), p)
                drawCircle(Pj.c(0xFFEF4444), 4.dp.toPx(), p)
                if (outCount <= 6) {
                    val t = measurer.measure(fmt(v), TextStyle(fontSize = 9.sp, color = Pj.c(0xFFEF4444), fontWeight = FontWeight.SemiBold))
                    drawText(t, topLeft = Offset(xOf(i) - t.size.width / 2f, yOf(v) - 14.dp.toPx()))
                }
            }
        }

        // x 轴日期：对齐网页 axisLabel（dates > 12 时 rotate 45°，并按可见窗口自适应排布，
        // 而不是只画首/中/末三根）。斜排后右端落在刻度上，向左上方展开，不会掉出画布。
        val winSpan = we - ws + 1
        val rotate = n > 12
        // 网页 `hideOverlap` 是「能塞多少塞多少」，不是固定 6 根：斜排 10px 标签占地约 20px，
        // App 原来写死 6 根，30 天窗口里比网页稀一大截（第 211 轮实拍对账）。
        val maxTicks = if (rotate) maxOf(2, (w / 20.dp.toPx()).toInt()) else maxOf(2, (w / 44.dp.toPx()).toInt())
        val tickCount = minOf(winSpan, maxTicks)
        val marks = if (tickCount <= 1) listOf(ws)
        else List(tickCount) { k -> ws + (we - ws) * k / (tickCount - 1) }.distinct()
        marks.forEach { i ->
            val label = labels.getOrNull(i) ?: return@forEach
            val t = measurer.measure(label, TextStyle(fontSize = 9.sp, color = axisColor))
            if (rotate) {
                val anchorX = xOf(i).coerceIn(padLeft + t.size.width + 2f, padLeft + w)
                val anchorY = size.height - 2.dp.toPx()
                rotate(degrees = -45f, pivot = Offset(anchorX, anchorY)) {
                    drawText(t, topLeft = Offset(anchorX - t.size.width, anchorY - t.size.height))
                }
            } else {
                val x = (xOf(i) - t.size.width / 2f).coerceIn(padLeft - 6f, padLeft + w - t.size.width)
                drawText(t, topLeft = Offset(x, size.height - t.size.height))
            }
        }

        drawLine(gridColor, Offset(padLeft, padTop + h), Offset(padLeft + w, padTop + h), strokeWidth = 1f)
    }
}

// ====== 汇总卡 ======

@Composable
private fun SummaryCardView(s: SummaryCardData) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        // `.summary-card{border:1px solid var(--border-color-soft)=#F6F0F6}`（不是 12% 透明的棕 outline）
        border = BorderStroke(1.dp, Pj.c(0xFFF6F0F6)),
        shadowElevation = 1.dp,
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                // 第 251 轮跟上游 #37：装饰圆点不参与朗读（`aria-hidden`）
                Box(Modifier.width(8.dp).height(8.dp).background(s.color, RoundedCornerShape(50)).clearAndSetSemantics { })
                Spacer(Modifier.width(8.dp))
                Text(
                    s.title,
                    style = MaterialTheme.typography.titleSmall.copy(fontSize = 15.sp, lineHeight = 24.sp),
                    fontWeight = FontWeight.SemiBold,
                    // 第 251 轮跟上游 #36：汇总卡标题也要是标题（读屏按标题导航能跳过去）
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                Text(
                    "${s.days} 天有记录",
                    fontSize = 13.sp,
                    lineHeight = 20.8.sp,
                    color = Pj.c(0xFF5C5275),
                )
            }
            Spacer(Modifier.height(12.dp))
            if (s.rows.isEmpty()) {
                Text(
                    "记了 ${s.days} 天（这类多为自由文字，不做取值分布）",
                    fontSize = 13.sp,
                    lineHeight = 20.8.sp,
                    color = Pj.c(0xFF6B6480),
                )
            } else {
                Column(
                    Modifier.semantics { contentDescription = "${s.title}取值分布，共 ${s.days} 天" },
                ) {
                s.rows.forEachIndexed { i, (label, count, percent) ->
                    if (i > 0) Spacer(Modifier.height(8.dp))
                    Row(
                        // 第 251 轮跟上游 #37：一行拼成「水肿 好 3 次 42%」
                        Modifier.semantics {
                            contentDescription = "$label，$count 次，占 $percent%"
                        },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            label,
                            style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp, lineHeight = 20.8.sp),
                            color = Pj.c(0xFF5C5275),
                            modifier = Modifier.width(84.dp),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.width(10.dp))
                        Box(
                            Modifier
                                .weight(1f)
                                .height(8.dp)
                                .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(4.dp))
                                .clearAndSetSemantics { },
                        ) {
                            Box(
                                Modifier
                                    .fillMaxWidth(percent / 100f)
                                    .height(8.dp)
                                    .background(s.color, RoundedCornerShape(4.dp)),
                            )
                        }
                        // `.sm-row{gap:10}`：条→占比 10、占比→次数 10
                        Spacer(Modifier.width(10.dp))
                        Text(
                            "$percent%",
                            // 第 251 轮跟上游 #38：11 → 12sp，颜色从 hint 提到 secondary
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            color = Pj.c(0xFF5C5275),
                            modifier = Modifier.width(40.dp),
                            textAlign = TextAlign.End,
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            "$count",
                            style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp, lineHeight = 20.8.sp),
                            fontWeight = FontWeight.Medium,
                            color = Pj.c(0xFF1F1730),
                            modifier = Modifier.width(32.dp),
                            textAlign = TextAlign.End,
                        )
                    }
                }
                }
            }
        }
    }
}

// ====== 指标构建 ======

private fun buildMetrics(
    chart: List<JSONObject>,
    allDaily: List<Row>,
    shortDates: List<String>,
    weightUnit: String = WeightU.KG,
): List<MetricCardData> {
    val out = mutableListOf<MetricCardData>()

    fun has(fields: List<String>): Boolean = chart.any { r -> fields.any { r.value(it) != null } }

    fun seriesOf(fields: List<String>): List<List<Double?>> =
        fields.map { f -> chart.map { it.value(f) } }

    fun rowsOf(
        mainField: String,
        format: ((JSONObject) -> String)? = null,
        include: ((JSONObject) -> Boolean)? = null,
        extra: ((JSONObject) -> String?)? = null,
        note: ((JSONObject) -> String?)? = null,
        warn: ((JSONObject) -> Boolean)? = null,
    ): List<TableRow> {
        val rows = chart.mapNotNull { r ->
            val ok = include?.invoke(r) ?: (r.value(mainField) != null)
            if (!ok) return@mapNotNull null
            val dateRaw = r.str("record_date") ?: ""
            val value = format?.invoke(r) ?: fmt(r.value(mainField) ?: Double.NaN)
            TableRow(
                date = shortDate(dateRaw),
                value = value,
                extra = extra?.invoke(r),
                note = note?.invoke(r),
                warn = warn?.invoke(r) ?: false,
                fullDate = fullDate(dateRaw),
            )
        }
        // 数值全是「--」且没有补充/备注的行不列（"那天量了但没记"是假象）
        return rows.filter { it.value.replace("-", "").replace("/", "").replace(" ", "").isNotEmpty() || it.extra != null || it.note != null }
    }

    fun joinNote(vararg fields: String): ((JSONObject) -> String?)? = { r ->
        fields.mapNotNull { f ->
            val v = r.str(f)
            if (v.isNullOrBlank() || v == "[]" || v == "{}") null else v
        }.joinToString(" · ").ifBlank { null }
    }

    // 体重（多一格「孕期增重」：孕期第一条 → 最新一条，与所选时段无关）
    if (has(listOf("weight"))) {
        // 第 251 轮跟上游 #9：基线只认**有限数** —— 空串 / Infinity 原来会被 `Number()` 当成
        // 0 kg 参与基线，「孕期增重」因此多出一个假的起点。
        val wRows = allDaily.mapNotNull { r -> finiteNumber(r.data.str("weight"))?.let { r to it } }
        // 第 256 轮：曲线/表格/增重三处都按设备偏好单位换算（库里永远 kg，1 kg = 2 斤）。
        // 换算放在**展示层**做，`seriesOf` 出来的是 kg 原值 → 这里统一乘系数。
        val f = WeightU.factor(weightUnit)
        val unitLabel = WeightU.label(weightUnit)
        val extras = if (wRows.size >= 2) {
            val first = wRows.first().second
            val last = wRows.last().second
            val d = last - first
            val sign = when {
                d > 0 -> "+"
                d < 0 -> "−"
                else -> "±"
            }
            // 差值先换单位再取 1 位小数：4.6 kg → 9.2 斤（不是 4.6 斤）
            val dShow = WeightU.num(Math.abs(WeightU.display(d, weightUnit) ?: 0.0))
            listOf("孕期增重" to (sign + dShow + " " + unitLabel))
        } else emptyList()
        out += MetricCardData(
            key = "weight", title = "体重变化", unit = unitLabel, color = Pj.c(0xFFA78BFA),
            series = seriesOf(listOf("weight")).map { col -> col.map { v -> v?.times(f) } },
            legend = listOf("体重"), ranges = listOf(null),
            // 第 251 轮跟上游 #9：说清「孕期增重」不是孕前体重、也不受时段影响
            hint = "孕期增重按孕期第一条体重记录起算，不受所选时段影响",
            rows = rowsOf(
                "weight",
                format = { r ->
                    finiteNumber(r.str("weight"))?.let { kg ->
                        WeightU.display(kg, weightUnit)?.let { d -> WeightU.num(d) }
                    } ?: "--"
                },
            ),
            extras = extras,
        )
    }

    if (has(listOf("blood_pressure_systolic", "blood_pressure_diastolic"))) {
        out += MetricCardData(
            key = "bp", title = "血压变化", unit = "mmHg", color = Pj.c(0xFFEF4444),
            series = seriesOf(listOf("blood_pressure_systolic", "blood_pressure_diastolic")),
            legend = listOf("收缩压", "舒张压"),
            ranges = listOf(REF_SYSTOLIC, REF_DIASTOLIC),
            rows = rowsOf(
                "blood_pressure_systolic",
                format = { r ->
                    val a = r.value("blood_pressure_systolic")?.let { fmt(it) } ?: "--"
                    val b = r.value("blood_pressure_diastolic")?.let { fmt(it) } ?: "--"
                    "$a/$b"
                },
                include = { r -> r.value("blood_pressure_systolic") != null || r.value("blood_pressure_diastolic") != null },
                warn = { r -> REF_SYSTOLIC.judge(r.value("blood_pressure_systolic")) != 0 || REF_DIASTOLIC.judge(r.value("blood_pressure_diastolic")) != 0 },
            ),
        )
    }

    if (has(listOf("blood_glucose_fasting", "blood_glucose_1h", "blood_glucose_2h"))) {
        out += MetricCardData(
            key = "glucose", title = "血糖变化", unit = "mmol/L", color = Pj.c(0xFFF59E0B),
            series = seriesOf(listOf("blood_glucose_fasting", "blood_glucose_1h", "blood_glucose_2h")),
            legend = listOf("空腹", "餐后1h", "餐后2h"),
            ranges = listOf(REF_FASTING, REF_1H, REF_2H),
            rows = rowsOf(
                "blood_glucose_fasting",
                format = { r ->
                    listOf("blood_glucose_fasting" to "空腹", "blood_glucose_1h" to "餐后1h", "blood_glucose_2h" to "餐后2h")
                        .mapNotNull { (f, l) -> r.value(f)?.let { "$l ${fmt(it)}" } }
                        .joinToString(" / ").ifBlank { "--" }
                },
                include = { r -> r.value("blood_glucose_fasting") != null || r.value("blood_glucose_1h") != null || r.value("blood_glucose_2h") != null },
                warn = { r -> REF_FASTING.judge(r.value("blood_glucose_fasting")) != 0 || REF_1H.judge(r.value("blood_glucose_1h")) != 0 || REF_2H.judge(r.value("blood_glucose_2h")) != 0 },
            ),
        )
    }

    if (has(listOf("hcg_value"))) {
        out += MetricCardData(
            key = "hcg", title = "HCG变化", unit = "mIU/mL", color = Pj.c(0xFFEC4899),
            series = seriesOf(listOf("hcg_value")), legend = listOf("HCG"), ranges = listOf(null),
            rows = rowsOf("hcg_value", extra = { r -> r.str("hcg_weeks") }),
        )
    }

    // 第 229 轮：三项早孕激素统计卡，紧接 HCG、排在尿酸之前（与网页端 `buildMetrics` 同序）
    listOf(
        Triple("progesterone", "孕酮变化" to "ng/mL", 0xFFD946EFL),
        Triple("estradiol", "雌二醇变化" to "pg/mL", 0xFFEC4899L),
        Triple("lh", "促黄体生成素变化" to "mIU/mL", 0xFFF97316L),
    ).forEach { (type, titleUnit, color) ->
        if (has(listOf(type))) {
            out += MetricCardData(
                key = type, title = titleUnit.first, unit = titleUnit.second, color = Pj.c(color),
                series = seriesOf(listOf(type)),
                legend = listOf(titleUnit.first.removeSuffix("变化")),
                ranges = listOf(null),
                rows = rowsOf(type),
            )
        }
    }

    if (has(listOf("uric_acid"))) {
        out += MetricCardData(
            key = "uric_acid", title = "尿酸变化", unit = "μmol/L", color = Pj.c(0xFF06B6D4),
            series = seriesOf(listOf("uric_acid")), legend = listOf("尿酸"), ranges = listOf(null),
            rows = rowsOf("uric_acid", extra = { r -> r.str("uric_acid_period") }),
        )
    }

    // 第 267 轮（上游 `7b09b31` `StatsPanel.vue`）：孕囊变化卡，`unit="mm"`、颜色取分类色 #ec4899。
    // 第 269 轮：补齐网页 `StatsPanel.vue` 这组的**其余六张**（宫高 / 腹围 / 宫颈长度 / 羊水指数 /
    // 脐动脉S/D / 胎儿估重）。口径逐项照网页原文：单位 `cm/cm/mm/cm/比值/g`，颜色取
    // `utils/record-types.ts` 里的类目色（唯一真源），legend 用类目 label。
    // 位置同网页 —— 紧跟孕囊、排在体温之前（这一段是「产检 · B超测量」一组）。
    if (has(listOf("gestational_sac"))) {
        out += MetricCardData(
            key = "gestational_sac", title = "孕囊变化", unit = "mm", color = Pj.c(0xFFEC4899),
            series = seriesOf(listOf("gestational_sac")), legend = listOf("孕囊平均直径"), ranges = listOf(null),
            rows = rowsOf("gestational_sac"),
        )
    }

    if (has(listOf("fundal_height"))) {
        out += MetricCardData(
            key = "fundal_height", title = "宫高变化", unit = "cm", color = Pj.c(0xFF0EA5E9),
            series = seriesOf(listOf("fundal_height")), legend = listOf("宫高"), ranges = listOf(null),
            rows = rowsOf("fundal_height"),
        )
    }

    if (has(listOf("abdominal_girth"))) {
        out += MetricCardData(
            key = "abdominal_girth", title = "腹围变化", unit = "cm", color = Pj.c(0xFF14B8A6),
            series = seriesOf(listOf("abdominal_girth")), legend = listOf("腹围"), ranges = listOf(null),
            rows = rowsOf("abdominal_girth"),
        )
    }

    if (has(listOf("cervical_length"))) {
        out += MetricCardData(
            key = "cervical_length", title = "宫颈长度变化", unit = "mm", color = Pj.c(0xFF8B5CF6),
            series = seriesOf(listOf("cervical_length")), legend = listOf("宫颈长度"), ranges = listOf(null),
            rows = rowsOf("cervical_length"),
        )
    }

    if (has(listOf("amniotic_fluid_index"))) {
        out += MetricCardData(
            key = "amniotic_fluid_index", title = "羊水指数变化", unit = "cm", color = Pj.c(0xFF06B6D4),
            series = seriesOf(listOf("amniotic_fluid_index")), legend = listOf("羊水指数"), ranges = listOf(null),
            rows = rowsOf("amniotic_fluid_index"),
        )
    }

    if (has(listOf("umbilical_sd"))) {
        out += MetricCardData(
            key = "umbilical_sd", title = "脐动脉S/D变化", unit = "比值", color = Pj.c(0xFFF97316),
            series = seriesOf(listOf("umbilical_sd")), legend = listOf("脐动脉S/D"), ranges = listOf(null),
            rows = rowsOf("umbilical_sd"),
        )
    }

    if (has(listOf("fetal_weight_est"))) {
        out += MetricCardData(
            key = "fetal_weight_est", title = "胎儿估重变化", unit = "g", color = Pj.c(0xFFEC4899),
            series = seriesOf(listOf("fetal_weight_est")), legend = listOf("胎儿估重"), ranges = listOf(null),
            rows = rowsOf("fetal_weight_est"),
        )
    }

    if (has(listOf("body_temperature"))) {
        out += MetricCardData(
            key = "temp", title = "体温变化", unit = "°C", color = Pj.c(0xFFF97316),
            series = seriesOf(listOf("body_temperature")), legend = listOf("体温"), ranges = listOf(null),
            rows = rowsOf("body_temperature"),
        )
    }

    if (has(listOf("bust", "waist", "hip"))) {
        out += MetricCardData(
            key = "girth", title = "三围变化", unit = "cm", color = Pj.c(0xFF0D9488),
            series = seriesOf(listOf("bust", "waist", "hip")),
            legend = listOf("胸围", "腰围", "臀围"), ranges = listOf(null, null, null),
            rows = rowsOf(
                "bust",
                format = { r ->
                    listOf("bust" to "胸", "waist" to "腰", "hip" to "臀")
                        .mapNotNull { (f, l) -> r.value(f)?.let { "$l${fmt(it)}" } }
                        .joinToString(" / ").ifBlank { "--" }
                },
                include = { r -> r.value("bust") != null || r.value("waist") != null || r.value("hip") != null },
            ),
        )
    }

    if (has(listOf("sleep_hours"))) {
        out += MetricCardData(
            key = "sleep", title = "睡眠时长", unit = "小时", color = Pj.c(0xFF8B5CF6),
            series = seriesOf(listOf("sleep_hours")), legend = listOf("睡眠"), ranges = listOf(null),
            rows = rowsOf("sleep_hours", extra = { r -> sleepQualityText(r.str("sleep_quality")) }),
        )
    }

    if (has(listOf("water_intake"))) {
        out += MetricCardData(
            key = "water", title = "饮水量", unit = "ml", color = Pj.c(0xFF3B82F6),
            series = seriesOf(listOf("water_intake")), legend = listOf("饮水"), ranges = listOf(null),
            rows = rowsOf("water_intake"),
        )
    }

    if (has(listOf("exercise_duration", "exercise_type", "exercise_intensity"))) {
        out += MetricCardData(
            key = "exercise", title = "运动时长", unit = "分钟", color = Pj.c(0xFF22C55E),
            series = seriesOf(listOf("exercise_duration")), legend = listOf("运动"), ranges = listOf(null),
            // 第 251 轮跟上游 #11：只填类型 / 强度的日子没有可画的数，说明按什么口径看
            hint = "曲线按运动时长画；只记了类型或强度的日子看下方数据列表",
            noChartText = "这段时间只记了运动类型 / 强度，没有填时长，所以没有趋势线；下方数据列表能看到每天记了什么",
            rows = rowsOf(
                "exercise_duration",
                include = { r ->
                    r.value("exercise_duration") != null || !r.str("exercise_type").isNullOrBlank() || !r.str("exercise_intensity").isNullOrBlank()
                },
                extra = { r -> r.str("exercise_type") },
                note = { r -> r.str("exercise_intensity") },
            ),
        )
    }

    if (has(listOf("fetal_heart_rate"))) {
        out += MetricCardData(
            key = "fhr", title = "胎心率", unit = "bpm", color = Pj.c(0xFFF472B6),
            series = seriesOf(listOf("fetal_heart_rate")), legend = listOf("胎心"), ranges = listOf(REF_FHR),
            rows = rowsOf("fetal_heart_rate", warn = { r -> REF_FHR.judge(r.value("fetal_heart_rate")) != 0 }),
        )
    }

    if (has(listOf("fetal_movement_count"))) {
        out += MetricCardData(
            key = "fm", title = "胎动次数", unit = "次", color = Pj.c(0xFF10B981),
            series = seriesOf(listOf("fetal_movement_count")), legend = listOf("胎动"), ranges = listOf(null),
            hint = "每天一个点：取当天次数最高的那一次会话（当天只用表格手填的日子，用手填值）",
            rows = rowsOf("fetal_movement_count", extra = { r -> r.value("fetal_movement_duration")?.let { fmt(it) } }),
        )
    }

    if (has(listOf("contraction_duration", "contraction_count"))) {
        out += MetricCardData(
            key = "contraction", title = "宫缩持续时间", unit = "秒", color = Pj.c(0xFFDC2626),
            series = seriesOf(listOf("contraction_duration")), legend = listOf("宫缩"), ranges = listOf(null),
            hint = "每天一个点：取当天条数最多的那一次会话（持续与间隔都来自同一次，不会前后不一致）",
            // 第 251 轮跟上游 #12：只记了次数（没有持续）的日子原来被「按持续过滤」丢成 0 行，空图 + 空表
            noChartText = "这段时间只记了宫缩次数、没有持续秒数，所以没有趋势线；下方数据列表能看到每天几次",
            rows = rowsOf(
                "contraction_duration",
                format = { r -> contractionText(r) },
                include = { r -> r.value("contraction_duration") != null || r.value("contraction_count") != null },
                extra = { r -> r.value("contraction_interval")?.let { fmt(it) } },
                note = { r -> r.str("contraction_pain") },
            ),
        )
    }

    // 第 229 轮：被隐藏的记录项在统计里也不出现（网页端 `isVisible` 门；只影响显示，数据不删）
    val keyToType = mapOf(
        "weight" to "weight", "bp" to "blood_pressure", "glucose" to "blood_glucose",
        "hcg" to "hcg", "progesterone" to "progesterone", "estradiol" to "estradiol", "lh" to "lh",
        "uric_acid" to "uric_acid", "temp" to "temperature", "girth" to "waist", "sleep" to "sleep",
        "water" to "water", "exercise" to "exercise", "fhr" to "fetal_heart_rate",
        "fm" to "fetal_movement", "contraction" to "contraction",
    )
    val filteredKeys = out.filter { RecordVisibility.isVisible(keyToType[it.key] ?: "") }
    return filteredKeys
}

// ====== 汇总卡数据 ======

private fun buildSummaries(chart: List<JSONObject>): List<SummaryCardData> {
    fun hasField(r: JSONObject, f: String): Boolean {
        val v = r.str(f) ?: return false
        return v.isNotEmpty() && v != "[]" && v != "{}"
    }

    fun daysOf(vararg fields: String): Int = chart.count { r -> fields.any { hasField(r, it) } }

    fun distPlain(field: String): List<Triple<String, Int, Int>> {
        val counts = LinkedHashMap<String, Int>()
        chart.forEach { r ->
            val v = r.str(field)?.trim().orEmpty()
            if (v.isEmpty()) return@forEach
            counts[v] = (counts[v] ?: 0) + 1
        }
        return top5(counts)
    }

    fun distJson(field: String, key: String? = null): List<Triple<String, Int, Int>> {
        val counts = LinkedHashMap<String, Int>()
        chart.forEach { r ->
            val raw = r.str(field) ?: return@forEach
            val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return@forEach
            for (i in 0 until arr.length()) {
                val item = arr.opt(i)
                val label = when {
                    key != null && item is JSONObject -> item.str(key)
                    item is String -> item
                    else -> null
                }
                val t = label?.trim().orEmpty()
                if (t.isNotEmpty()) counts[t] = (counts[t] ?: 0) + 1
            }
        }
        return top5(counts)
    }

    fun distMood(): List<Triple<String, Int, Int>> {
        val counts = LinkedHashMap<String, Int>()
        chart.forEach { r ->
            val v = r.intOrNull("mood") ?: return@forEach
            val label = moodText(v) ?: return@forEach
            counts[label] = (counts[label] ?: 0) + 1
        }
        return top5(counts)
    }

    val out = mutableListOf<SummaryCardData>()
    fun add(title: String, color: Color, days: Int, rows: List<Triple<String, Int, Int>> = emptyList()) {
        if (days > 0) out += SummaryCardData(title, color, days, rows)
    }

    add("水肿", Pj.c(0xFF0EA5E9), daysOf("edema_level"), distPlain("edema_level"))
    add("症状", Pj.c(0xFF34D399), daysOf("symptoms"), distJson("symptoms"))
    add("分泌物", Pj.c(0xFF06B6D4), daysOf("vaginal_discharge"), distPlain("vaginal_discharge"))
    add("皮肤状况", Pj.c(0xFFD946EF), daysOf("skin_condition"), distPlain("skin_condition"))
    add("排尿情况", Pj.c(0xFF22D3EE), daysOf("urination_frequency"), distPlain("urination_frequency"))
    add("便便", Pj.c(0xFFA3E635), daysOf("stool", "stool_record"), distPlain("stool"))
    add("饮食备注", Pj.c(0xFFFB923C), daysOf("diet_note"))
    add("营养补充", Pj.c(0xFF06B6D4), daysOf("supplement_record"), distJson("supplement_record", "name"))
    add("用药", Pj.c(0xFF9333EA), daysOf("medication"))
    add("好习惯", Pj.c(0xFF6366F1), daysOf("habit_text"))
    add("心情", Pj.c(0xFFF87171), daysOf("mood"), distMood())
    add("计划", Pj.c(0xFF14B8A6), daysOf("plan_text"))
    add("爱爱", Pj.c(0xFFF43F5E), daysOf("intimacy_record", "intimacy_note"))
    return out
}

private fun top5(counts: Map<String, Int>): List<Triple<String, Int, Int>> {
    val entries = counts.filterValues { it > 0 }.entries.sortedByDescending { it.value }.take(5)
    val total = counts.values.sum().coerceAtLeast(1)
    return entries.map { (k, n) -> Triple(k, n, Math.round(n * 100.0 / total).toInt()) }
}

/**
 * 自定义数值型记录条目在所选时段里的趋势曲线卡 —— 对着网页端 `StatsPanel.vue` 的 `customCharts`：
 * 与内置数值指标同款 MetricCard（最新 / 平均 / 范围 / 变化 + 数据表），
 * 共用同一份横轴（没值的日子留 null，不错位）；隐藏的自定义项不出卡；
 * 时段内没有有效数值（空串 / 非数）也不出卡。
 */
private fun buildCustomCharts(chart: List<JSONObject>): List<MetricCardData> {
    val out = mutableListOf<MetricCardData>()
    CustomRecords.types.forEach { t ->
        if (t.kind != CustomRecords.KIND_NUMBER) return@forEach
        if (!RecordVisibility.isVisible(t.id)) return@forEach
        val values = chart.map { r ->
            val v = CustomRecords.valueOf(r, t.id) ?: return@map null
            val n = (v as? Number)?.toDouble() ?: runCatching { v.toString().trim().toDouble() }.getOrNull()
            n?.takeIf { it.isFinite() }
        }
        if (values.none { it != null }) return@forEach
        // 数据表：只列「那天记了这项」的行，数值按 formatCustomRecordValue 带单位（网页 `format(...,0)`）
        val rows = chart.mapNotNull { r ->
            val v = CustomRecords.valueOf(r, t.id) ?: return@mapNotNull null
            TableRow(
                date = shortDate(r.str("record_date") ?: ""),
                value = CustomRecords.displayValue(t, v, maxLen = 0),
                fullDate = fullDate(r.str("record_date") ?: ""),
            )
        }
        out += MetricCardData(
            key = "custom_" + t.id,
            title = t.name,
            unit = t.unit,
            color = CustomRecords.parseColor(t.color),
            series = listOf(values),
            legend = listOf(t.name.ifBlank { "记录值" }),
            ranges = listOf(null),
            rows = rows,
        )
    }
    return out
}

/**
 * 自定义「文本 / 选项」型记录条目的汇总卡 —— 取值分布 Top5，与网页端 `customStats` 同口径：
 * 数值型不走这里（走 [buildCustomCharts]）；隐藏的不出卡；时段内一条都没有就不出卡（days===0）；
 * 取值按**完整文本**计数（第 251 轮改，上游 #10），超长标签由汇总卡省略号展示。
 */
private fun buildCustomSummaries(chart: List<JSONObject>): List<SummaryCardData> {
    val out = mutableListOf<SummaryCardData>()
    CustomRecords.types.forEach { t ->
        if (t.kind == CustomRecords.KIND_NUMBER) return@forEach
        if (!RecordVisibility.isVisible(t.id)) return@forEach
        val counts = LinkedHashMap<String, Int>()
        var days = 0
        chart.forEach { r ->
            val v = CustomRecords.valueOf(r, t.id) ?: return@forEach
            val raw = v.toString().trim()
            if (raw.isEmpty()) return@forEach
            days++
            // 第 251 轮跟上游 #10：key 用**完整文本** —— 原来截到 12 字加 `…`，
            // 「今天心情不错想出去走走」与「今天心情不错想睡一觉」会被合并成一类。
            counts[raw] = (counts[raw] ?: 0) + 1
        }
        if (days == 0) return@forEach
        out += SummaryCardData(t.name, CustomRecords.parseColor(t.color), days, top5(counts))
    }
    return out
}
