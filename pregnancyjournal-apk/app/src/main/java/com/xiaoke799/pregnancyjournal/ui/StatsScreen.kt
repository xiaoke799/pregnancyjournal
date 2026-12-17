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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.delay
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

private fun JSONObject.value(field: String): Double? = num(field)

private fun hmsToSeconds(s: String?): Long? {
    val t = s?.trim().orEmpty()
    if (t.isEmpty()) return null
    val parts = t.split(':')
    if (parts.size < 2) return null
    val h = parts[0].toLongOrNull() ?: return null
    val m = parts[1].toLongOrNull() ?: return null
    val sec = if (parts.size >= 3) (parts[2].toLongOrNull() ?: 0L) else 0L
    return h * 3600 + m * 60 + sec
}

private fun shortDate(date: String): String =
    runCatching { LocalDate.parse(date).format(DateTimeFormatter.ofPattern("MM-dd")) }.getOrDefault(date)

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

// ====== 每日代表会话（与 services/daily-rollup.js 的 getDailyRepresentative 同口径） ======

private data class FmRep(val count: Int, val durationMinutes: Int?)
private data class CtRep(val count: Int, val durationSeconds: Double?, val intervalMinutes: Double?)

private fun representativeSessions(app: AppContainer): Pair<Map<String, FmRep>, Map<String, CtRep>> {
    val fm = LinkedHashMap<String, FmRep>()
    app.repo.fetalSessions()
        .sortedWith(compareByDescending<Row> { it.data.intOrNull("total_count") ?: 0 }
            .thenByDescending { it.data.str("start_time") ?: "" })
        .forEach { row ->
            val d = row.data.str("session_date") ?: return@forEach
            if (fm.containsKey(d)) return@forEach
            val c = row.data.intOrNull("total_count") ?: 0
            if (c <= 0) return@forEach // 空会话不代表这一天
            val a = hmsToSeconds(row.data.str("start_time"))
            val b = hmsToSeconds(row.data.str("end_time"))
            val dur = if (a != null && b != null && b >= a) maxOf(1, Math.round((b - a) / 60.0).toInt()) else null
            fm[d] = FmRep(c, dur)
        }

    val ct = LinkedHashMap<String, CtRep>()
    app.repo.contractionSessions()
        .sortedWith(compareByDescending<Row> { it.data.intOrNull("total_count") ?: 0 }
            .thenByDescending { it.data.str("start_time") ?: "" })
        .forEach { row ->
            val d = row.data.str("session_date") ?: return@forEach
            if (ct.containsKey(d)) return@forEach
            val c = row.data.intOrNull("total_count") ?: 0
            if (c <= 0) return@forEach
            val dur = row.data.num("avg_duration")
            val itv = row.data.num("avg_interval")?.let { Math.round(it / 6.0) / 10.0 }
            ct[d] = CtRep(c, dur, itv)
        }
    return fm to ct
}

// ====== 面板 ======

@Composable
fun StatsPanel(app: AppContainer, onOpenDay: (String) -> Unit) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    var period by remember { mutableStateOf(StatsPeriod.D30) }
    var showAlertList by remember { mutableStateOf(false) }
    var flashKey by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    // 本地数据：一次读全，切时段只过滤（与网页端一致）
    val allDaily = remember(version) { runCatching { app.repo.allDaily() }.getOrDefault(emptyList()) }
    val sessionReps = remember(version) { runCatching { representativeSessions(app) }.getOrNull() }
    val lastPeriodDate = remember(version) { app.repo.pregnancy()?.data?.str("last_period_date") }

    val today = LocalDate.now()
    val filtered = remember(allDaily, period, today) {
        val days = period.days ?: return@remember allDaily
        val start = today.minusDays((days - 1).toLong()).format(DateTimeFormatter.ISO_LOCAL_DATE)
        allDaily.filter { (it.data.str("record_date") ?: "") >= start }
    }

    // 胎动 / 宫缩换成「当天次数最高的那一次会话」的值，其它字段不动
    val chartRows = remember(filtered, sessionReps) {
        val fm = sessionReps?.first ?: emptyMap()
        val ct = sessionReps?.second ?: emptyMap()
        filtered.map { row ->
            val date = row.data.str("record_date") ?: ""
            val out = JSONObject(row.data.toString())
            fm[date]?.let { rep ->
                out.put("fetal_movement_count", rep.count)
                rep.durationMinutes?.let { out.put("fetal_movement_duration", it) }
            }
            ct[date]?.let { rep ->
                out.put("contraction_count", rep.count)
                rep.durationSeconds?.let { out.put("contraction_duration", it) }
                rep.intervalMinutes?.let { out.put("contraction_interval", it) }
            }
            out
        }
    }

    val shortDates = remember(chartRows) { chartRows.map { shortDate(it.str("record_date") ?: "") } }

    val periodLabel = remember(filtered, period) {
        val head = if (period == StatsPeriod.ALL) {
            lastPeriodDate?.take(7)?.let { "从 $it 至今" } ?: "孕期全部记录"
        } else period.short
        if (filtered.isEmpty()) "$head · 暂无记录"
        else {
            val a = shortDate(filtered.first().data.str("record_date") ?: "")
            val b = shortDate(filtered.last().data.str("record_date") ?: "")
            "$head · 有记录 ${filtered.size} 天（$a ~ $b）"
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
            .takeIf { it > 0 }?.let { chips += AlertChip("胎心异常 $it 天", "fhr") }
        chips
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
        for ((def, range) in alertDefs) {
            val (field, label, unit) = def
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
        if (measured(listOf("blood_pressure_systolic", "blood_pressure_diastolic"))) names += "血压"
        if (measured(listOf("blood_glucose_fasting", "blood_glucose_1h", "blood_glucose_2h"))) names += "血糖"
        if (measured(listOf("fetal_heart_rate"))) names += "胎心"
        names.joinToString("、")
    }

    val metrics = remember(chartRows, allDaily, shortDates) {
        buildMetrics(chartRows, allDaily, shortDates)
    }
    val summaries = remember(chartRows) { buildSummaries(chartRows) }

    // 点胶囊 → 滚到那张卡并闪一下（13 张卡，靠肉眼找太费劲）
    fun focus(key: String) {
        val idx = metrics.indexOfFirst { it.key == key }
        if (idx < 0) return
        flashKey = key
    }
    LaunchedEffect(flashKey) {
        if (flashKey.isEmpty()) return@LaunchedEffect
        val idx = metrics.indexOfFirst { it.key == flashKey }
        if (idx >= 0) listState.animateScrollToItem(idx + 1)
        delay(1800)
        flashKey = ""
    }

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            StatsHeader(
                period = period,
                onPeriod = { period = it },
                info = periodLabel,
                chips = alertDays,
                alertRows = alertRows,
                showList = showAlertList,
                onToggleList = { showAlertList = !showAlertList },
                measuredText = measuredText,
                onFocus = { focus(it) },
                onOpenDay = onOpenDay,
            )
        }

        if (metrics.isEmpty() && summaries.isEmpty()) {
            item {
                Column(
                    Modifier.fillMaxWidth().padding(vertical = 56.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("📈", fontSize = 44.sp, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f))
                    Spacer(Modifier.height(10.dp))
                    Text(
                        if (period != StatsPeriod.ALL && allDaily.isNotEmpty()) "该时段暂无记录，可切换到「孕期全部」" else "暂无数据，先去记录一些吧",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        items(metrics, key = { it.key }) { m ->
            MetricCardView(m, flash = flashKey == m.key, labels = shortDates)
        }

        items(summaries, key = { "sum-" + it.title }) { s -> SummaryCardView(s) }
    }
}

// ====== 头部 ======

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StatsHeader(
    period: StatsPeriod,
    onPeriod: (StatsPeriod) -> Unit,
    info: String,
    chips: List<AlertChip>,
    alertRows: List<AlertRow>,
    showList: Boolean,
    onToggleList: () -> Unit,
    measuredText: String,
    onFocus: (String) -> Unit,
    onOpenDay: (String) -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Text(
                "数据统计",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(10.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StatsPeriod.entries.forEach { p ->
                    PeriodPill(p.label, p == period) { onPeriod(p) }
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(info, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

            if (chips.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "本期提醒",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        if (showList) "收起明细" else "看是哪几天",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.clickable { onToggleList() },
                    )
                }
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    chips.forEach { c ->
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Pj.c(0xFFFDF2F2),
                            border = BorderStroke(1.dp, Pj.c(0xFFE64646).copy(alpha = 0.22f)),
                            modifier = Modifier.clickable { onFocus(c.metric) },
                        ) {
                            Text(
                                c.text,
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = Pj.c(0xFFB32D2D),
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                            )
                        }
                    }
                }
            } else if (!measuredText.isNullOrBlank()) {
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "本期提醒",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.width(6.dp))
                    Surface(shape = RoundedCornerShape(10.dp), color = Pj.c(0xFFF1FAF4)) {
                        Text(
                            "已记录的${measuredText}均在参考区间内",
                            style = MaterialTheme.typography.labelMedium,
                            color = Pj.c(0xFF3F7F42),
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }
            }

            if (showList && alertRows.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.18f)),
                ) {
                    Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                        Text(
                            "点某一行可跳到那天的记录",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        alertRows.take(ALERT_ROW_LIMIT).forEach { o ->
                            Row(
                                Modifier.fillMaxWidth().clickable { onOpenDay(o.date) }.padding(vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    o.date,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(o.label, style = MaterialTheme.typography.labelSmall)
                                Spacer(Modifier.weight(1f))
                                Text(
                                    "${o.value} ${o.unit}",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.Bold,
                                    color = if (o.high) Pj.c(0xFFB32D2D) else Pj.c(0xFF17709B),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    if (o.high) "偏高" else "偏低",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Spacer(Modifier.width(6.dp))
                                Text("›", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        if (alertRows.size > ALERT_ROW_LIMIT) {
                            Text(
                                "另有 ${alertRows.size - ALERT_ROW_LIMIT} 条未展开（按日期倒序）",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }

            if (!measuredText.isNullOrBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    "参考区间取自妊娠期高血压、高血糖诊治指南与胎心基线；血糖按日常管理目标判读（不是 75g OGTT 的诊断界值）。仅作提示，不替代医生判断。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
                )
            }
        }
    }
}

@Composable
private fun PeriodPill(label: String, active: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = if (active) Color.Transparent else MaterialTheme.colorScheme.surface,
        border = if (active) null else BorderStroke(1.5.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
        modifier = Modifier
            .then(
                if (active) Modifier.background(
                    Brush.linearGradient(listOf(Pj.c(0xFFE879A0), Pj.c(0xFFC44680))),
                    RoundedCornerShape(20.dp),
                ) else Modifier,
            )
            .clickable { onClick() },
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = if (active) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
        )
    }
}

// ====== 数值卡 ======

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MetricCardView(m: MetricCardData, flash: Boolean, labels: List<String>) {
    var showTable by remember(m.key) { mutableStateOf(false) }
    val validCount = m.series.sumOf { s -> s.count { it != null } }
    val total = m.series.firstOrNull()?.size ?: m.rows.size
    val labelList = if (labels.size == total) labels else m.rows.map { it.date }
    // 网页端 showZoom（MetricCard.vue L274）：点数 > 40 才给缩放条，且**默认显示全部**
    val zoomable = total > 40
    var winStart by remember(m.key, total) { mutableIntStateOf(0) }
    var winEnd by remember(m.key, total) { mutableIntStateOf(maxOf(total - 1, 0)) }
    val meta = when (m.rows.size) {
        0 -> ""
        1 -> "${m.rows[0].date} · 1 条"
        else -> "${m.rows.first().date}~${m.rows.last().date} · ${m.rows.size} 条"
    }

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = if (flash) BorderStroke(2.dp, Pj.c(0xFFE64646).copy(alpha = 0.7f)) else null,
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    m.title,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (meta.isNotEmpty()) {
                    Text(meta, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(6.dp))
                }
                Surface(shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)) {
                    Text(
                        m.unit,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                }
            }

            if (m.hint != null) {
                Spacer(Modifier.height(6.dp))
                Text(m.hint, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }

            val refLabels = m.ranges.filterNotNull().map { it.label }
            if (refLabels.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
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
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        "（超出区间的点标红）",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
                    )
                }
            }

            val summary = summaryItems(m)
            if (summary.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    summary.forEach { (label, value, warn) ->
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = if (warn) Pj.c(0xFFFDF2F2) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                            border = BorderStroke(
                                1.dp,
                                if (warn) Pj.c(0xFFE64646).copy(alpha = 0.25f) else MaterialTheme.colorScheme.outline.copy(alpha = 0.12f),
                            ),
                        ) {
                            Row(Modifier.padding(horizontal = 9.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    label,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (warn) Pj.c(0xFFB32D2D) else MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Spacer(Modifier.width(5.dp))
                                Text(
                                    value,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = if (warn) FontWeight.Bold else FontWeight.Medium,
                                    color = if (warn) Pj.c(0xFFB32D2D) else MaterialTheme.colorScheme.onSurface,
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
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }

            if (validCount == 1) {
                Spacer(Modifier.height(6.dp))
                Text(
                    "只有 1 次记录，画出的是单点，还看不出走势",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            Spacer(Modifier.height(6.dp))
            if (validCount > 0) {
                Box(
                    Modifier
                        .fillMaxWidth()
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
                        modifier = Modifier.fillMaxWidth().height(180.dp),
                    )
                }
            } else {
                Box(Modifier.fillMaxWidth().height(80.dp), contentAlignment = Alignment.Center) {
                    Text(
                        "数据不足，无法绘制图表",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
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

            Spacer(Modifier.height(6.dp))
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text(
                    if (showTable) "▾ 收起" else "▸ 数据列表 (${m.rows.size}条)",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .clickable { showTable = !showTable }
                        .padding(vertical = 8.dp),
                )
            }

            if (showTable && m.rows.isNotEmpty()) {
                val hasExtra = m.rows.any { it.extra != null }
                val hasNote = m.rows.any { it.note != null }
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Text("日期", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.8f))
                    Text("数值", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1.6f))
                    if (hasExtra) Text("补充", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.9f))
                    if (hasNote) Text("备注", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                }
                m.rows.forEach { r ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.Top) {
                        Text(
                            r.date,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(0.8f),
                        )
                        Text(
                            r.value,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            color = if (r.warn) Pj.c(0xFFB32D2D) else MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1.6f),
                        )
                        if (hasExtra) Text(
                            r.extra ?: "-",
                            style = MaterialTheme.typography.labelSmall,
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
            val pad = span * 0.08
            minV -= pad
            maxV += pad
        }

        fun yOf(v: Double): Float = padTop + h - ((v - minV) / (maxV - minV)).toFloat() * h
        fun xOf(i: Int): Float {
            if (we <= ws) return padLeft + w / 2
            return padLeft + w * (i - ws).toFloat() / (we - ws).toFloat()
        }

        // 横向网格 + y 轴刻度
        val ticks = 4
        for (k in 0..ticks) {
            val v = minV + (maxV - minV) * k / ticks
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
                drawText(t, topLeft = Offset(padLeft + 4f, yOf(avg) - t.size.height - 1f))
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
            if (labels.size <= 20) {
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
        val maxTicks = if (rotate) 6 else 3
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
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.12f)),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(8.dp).height(8.dp).background(s.color, RoundedCornerShape(50)))
                Spacer(Modifier.width(8.dp))
                Text(s.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                Text("${s.days} 天有记录", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.height(10.dp))
            if (s.rows.isEmpty()) {
                Text(
                    "记了 ${s.days} 天（这类多为自由文字，不做取值分布）",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                s.rows.forEachIndexed { i, (label, count, percent) ->
                    if (i > 0) Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            label,
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.width(84.dp),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.width(10.dp))
                        Box(
                            Modifier
                                .weight(1f)
                                .height(8.dp)
                                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f), RoundedCornerShape(4.dp)),
                        ) {
                            Box(
                                Modifier
                                    .fillMaxWidth(percent / 100f)
                                    .height(8.dp)
                                    .background(s.color, RoundedCornerShape(4.dp)),
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        Text("$percent%", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(36.dp))
                        Text("$count", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium, modifier = Modifier.width(28.dp))
                    }
                }
            }
        }
    }
}

// ====== 指标构建 ======

private fun buildMetrics(chart: List<JSONObject>, allDaily: List<Row>, shortDates: List<String>): List<MetricCardData> {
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
            val value = format?.invoke(r) ?: fmt(r.value(mainField) ?: Double.NaN)
            TableRow(
                date = shortDate(r.str("record_date") ?: ""),
                value = value,
                extra = extra?.invoke(r),
                note = note?.invoke(r),
                warn = warn?.invoke(r) ?: false,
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
        val wRows = allDaily.filter { it.data.value("weight") != null }
        val extras = if (wRows.size >= 2) {
            val first = wRows.first().data.value("weight")!!
            val last = wRows.last().data.value("weight")!!
            val d = last - first
            val sign = when {
                d > 0 -> "+"
                d < 0 -> "−"
                else -> "±"
            }
            listOf("孕期增重" to (sign + fmt(Math.abs(d)) + " kg"))
        } else emptyList()
        out += MetricCardData(
            key = "weight", title = "体重变化", unit = "kg", color = Pj.c(0xFFA78BFA),
            series = seriesOf(listOf("weight")), legend = listOf("体重"), ranges = listOf(null),
            rows = rowsOf("weight"), extras = extras,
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

    if (has(listOf("uric_acid"))) {
        out += MetricCardData(
            key = "uric_acid", title = "尿酸变化", unit = "μmol/L", color = Pj.c(0xFF06B6D4),
            series = seriesOf(listOf("uric_acid")), legend = listOf("尿酸"), ranges = listOf(null),
            rows = rowsOf("uric_acid", extra = { r -> r.str("uric_acid_period") }),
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
            rows = rowsOf(
                "contraction_duration",
                include = { r -> r.value("contraction_duration") != null || r.value("contraction_count") != null },
                extra = { r -> r.value("contraction_interval")?.let { fmt(it) } },
                note = { r -> r.str("contraction_pain") },
            ),
        )
    }

    return out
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
