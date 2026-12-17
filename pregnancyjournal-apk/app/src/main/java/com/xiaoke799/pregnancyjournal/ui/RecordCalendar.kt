package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.YearMonth
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页月历 —— 对齐 `frontend/src/components/record/MiniCalendar.vue` +
 * `components/calendar/MonthCalendar.vue`（第 31 轮全量巡检补的缺口）。
 *
 * 网页端这一块是**固定不滚动**的：月历在最上面、紧跟一行「日期标题 + 记录/统计胶囊 + 添加」，
 * 下面才是可滚动的分类列表。App 之前完全没有月历，只能用 ‹ › 左右翻一天，
 * 既看不出「这个月哪天记过、哪天有产检」，也选不到隔好几天的日期。
 *
 * 口径逐条照抄真源：
 * - 42 格（6 周 × 7 天），前后月补位格 `otherMonth` → 透明度 0.3；
 * - `today` 实心主色 + 白字 + 圆角 md；`selected` 2dp 主色描边；
 * - `hasCheckup` 红点（#FF4D4F）在中心偏左、`hasRecord` 绿点（#52C41A）在中心偏右，都在格底；
 * - 孕期阶段底色：`getStageForDate()` 用**预产期倒推**（预产期 = 末次月经 + 280 天），
 *   `weeks < 13` 孕早期 / `< 28` 孕中期 / `<= 42` 孕晚期，等于预产日单独一套渐变；
 *   没有预产期才退回 LMP 口径（与网页端 fallback 一致，只是没有「预产期」这一档）。
 *
 * 数据：记录点来自本地 `daily_record`（离线也有），自定义产检日期来自本地 `custom_checkup`，
 * 标准排期的预计日期要服务端的 `week_start`（`GET /checkup-schedule`）才能算，
 * 所以那一路是**尽力而为**——拉不到就只有自定义产检的点，不报错、不空白。
 */
private object CalStyle {
    val earlyBg: Color get() = Pj.c(0xFFFFB74D).copy(alpha = 0.18f)
    val earlyInk: Color get() = Pj.c(0xFFE65100)
    val midBg: Color get() = Pj.c(0xFF4FC3F7).copy(alpha = 0.18f)
    val midInk: Color get() = Pj.c(0xFF0277BD)
    val lateBg: Color get() = Pj.c(0xFFF06292).copy(alpha = 0.18f)
    val lateInk: Color get() = Pj.c(0xFFAD1457)
    val dueBrush: Brush get() = Brush.linearGradient(listOf(Pj.c(0xFFE8A0BF), Pj.c(0xFFF06292)))
    val checkupDot: Color get() = Pj.c(0xFFFF4D4F)
    val recordDot: Color get() = Pj.c(0xFF52C41A)
}

private const val STAGE_EARLY = "孕早期"
private const val STAGE_MID = "孕中期"
private const val STAGE_LATE = "孕晚期"
private const val STAGE_DUE = "预产期"

private val WEEKDAYS = listOf("日", "一", "二", "三", "四", "五", "六")

private data class CalDay(
    val day: Int,
    val date: LocalDate,
    val inMonth: Boolean,
    val isToday: Boolean,
    val hasRecord: Boolean,
    val hasCheckup: Boolean,
    val stage: String,
)

/** 网页端 `getStageForDate()` 的逐字等价（见文件头注释） */
private fun stageForDate(target: LocalDate, lmp: LocalDate?, due: LocalDate?): String {
    if (due != null) {
        if (target == due) return STAGE_DUE
        val total = java.time.temporal.ChronoUnit.DAYS.between(due.minusDays(280), target).toInt()
        if (total < 0) return ""
        val weeks = total / 7
        return when {
            weeks < 13 -> STAGE_EARLY
            weeks < 28 -> STAGE_MID
            weeks <= 42 -> STAGE_LATE
            else -> ""
        }
    }
    val base = lmp ?: return ""
    val diff = java.time.temporal.ChronoUnit.DAYS.between(base, target).toInt()
    if (diff < 0) return ""
    val weeks = diff / 7
    return when {
        weeks < 13 -> STAGE_EARLY
        weeks < 28 -> STAGE_MID
        weeks <= 42 -> STAGE_LATE
        else -> ""
    }
}

/**
 * 月历本体（固定头部）。[month] 由内部自管：翻月只影响月历，不动 [selectedDate]——
 * 与网页端一致（点格子才改选中日；翻月只是换视图）。
 */
@Composable
fun RecordCalendar(
    app: AppContainer,
    version: Long,
    selectedDate: String,
    onSelectDate: (String) -> Unit,
) {
    val selected = Dates.parseDate(selectedDate) ?: Dates.today()
    var month by remember { mutableStateOf(YearMonth.from(selected)) }

    // 选中日跨月时（左右翻天后点别的日子 / 统计页跳过来）把视图跟过去，避免「选了 11 月的日子却在看 12 月」
    LaunchedEffect(selectedDate) {
        val m = YearMonth.from(selected)
        if (m != month) month = m
    }

    val pregnancy = remember(version) { app.repo.pregnancy() }
    val lmp = Dates.parseDate(pregnancy?.data?.str("last_period_date"))
    val due = Dates.parseDate(pregnancy?.data?.str("due_date"))

    // 本月有记录的日期：本地库直接读（网页端是 GET /daily-records?page_size=365，离线没有）
    val recordDates = remember(version, month) {
        app.repo.allDaily().mapNotNull { Dates.parseDate(it.data.str("record_date")) }.toSet()
    }
    // 自定义产检的日期：本地 custom_checkup 行
    val customDates = remember(version) {
        app.repo.customCheckups().mapNotNull { Dates.parseDate(it.data.str("checkup_date")) }.toSet()
    }
    // 标准排期：week_start（孕 N 周那天）+ LMP = 预计日期；要服务端给 week_start，拉不到就算了
    var scheduleDates by remember { mutableStateOf<Set<LocalDate>>(emptySet()) }
    LaunchedEffect(version, lmp) {
        scheduleDates = withContext(Dispatchers.IO) {
            runCatching {
                val arr = app.api.checkupSchedule(app.repo.pregnancyId())
                val l = lmp ?: return@runCatching emptySet()
                buildSet {
                    for (i in 0 until arr.length()) {
                        val o = arr.optJSONObject(i) ?: continue
                        if (!o.has("week_start") || o.isNull("week_start")) continue
                        add(l.plusDays(o.optInt("week_start").toLong() * 7))
                    }
                }
            }.getOrDefault(emptySet())
        }
    }
    val checkupDates = remember(scheduleDates, customDates) { scheduleDates + customDates }

    Column(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface)
            .padding(horizontal = 4.dp, vertical = 2.dp),
    ) {
        // ── 月份头：◀ 2026年12月 ▶ ──
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CalNavButton("◀") { month = month.minusMonths(1) }
            Text(
                "${month.year}年${month.monthValue}月",
                modifier = Modifier.weight(1f),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            CalNavButton("▶") { month = month.plusMonths(1) }
        }

        // ── 星期行 ──
        Row(Modifier.fillMaxWidth().padding(bottom = 2.dp)) {
            WEEKDAYS.forEach { w ->
                Text(
                    w,
                    modifier = Modifier.weight(1f),
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    fontSize = 10.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        // ── 6 × 7 格子 ──
        val days = remember(month, lmp, due, recordDates, checkupDates) {
            buildCalDays(month, lmp, due, recordDates, checkupDates)
        }
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            days.chunked(7).forEach { week ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(1.dp)) {
                    week.forEach { d ->
                        DayCell(d, selected = d.date == selected, onClick = {
                            onSelectDate(d.date.format(Dates.DATE))
                        })
                    }
                }
            }
        }
    }
}

private fun buildCalDays(
    month: YearMonth,
    lmp: LocalDate?,
    due: LocalDate?,
    recordDates: Set<LocalDate>,
    checkupDates: Set<LocalDate>,
): List<CalDay> {
    val first = month.atDay(1)
    val lead = first.dayOfWeek.value % 7 // 周日=0 … 周六=6，与 dayjs().day() 一致
    val today = Dates.today()
    val out = ArrayList<CalDay>(42)
    repeat(lead) { i ->
        val d = first.minusDays((lead - i).toLong())
        out.add(CalDay(d.dayOfMonth, d, false, false, false, false, ""))
    }
    for (i in 1..month.lengthOfMonth()) {
        val d = month.atDay(i)
        out.add(
            CalDay(
                i, d, true, d == today,
                hasRecord = d in recordDates,
                hasCheckup = d in checkupDates,
                stage = stageForDate(d, lmp, due),
            ),
        )
    }
    var next = 1
    while (out.size < 42) {
        val d = month.plusMonths(1).atDay(next)
        out.add(CalDay(next, d, false, false, false, false, ""))
        next++
    }
    return out
}

@Composable
private fun CalNavButton(text: String, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = Color.Transparent,
        border = androidx.compose.foundation.BorderStroke(
            1.dp,
            MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
        ),
        modifier = Modifier.clickable { onClick() },
    ) {
        Text(
            text,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.DayCell(d: CalDay, selected: Boolean, onClick: () -> Unit) {
    val primary = MaterialTheme.colorScheme.primary
    val shape = RoundedCornerShape(if (d.isToday) 10.dp else 8.dp)
    val bgModifier = when {
        d.isToday -> Modifier.background(primary, shape)
        d.stage == STAGE_DUE -> Modifier.background(CalStyle.dueBrush, shape)
        d.stage == STAGE_EARLY -> Modifier.background(CalStyle.earlyBg, shape)
        d.stage == STAGE_MID -> Modifier.background(CalStyle.midBg, shape)
        d.stage == STAGE_LATE -> Modifier.background(CalStyle.lateBg, shape)
        else -> Modifier
    }
    val ink = when {
        d.isToday -> Color.White
        d.stage == STAGE_DUE -> Color.White
        d.stage == STAGE_EARLY -> CalStyle.earlyInk
        d.stage == STAGE_MID -> CalStyle.midInk
        d.stage == STAGE_LATE -> CalStyle.lateInk
        else -> MaterialTheme.colorScheme.onSurface
    }
    Box(
        Modifier
            .weight(1f)
            .height(30.dp)
            .then(bgModifier)
            .then(
                if (!d.isToday && selected) {
                    Modifier.border(2.dp, primary, shape)
                } else Modifier,
            )
            .alpha(if (d.inMonth) 1f else 0.3f)
            .clickable { onClick() },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            d.day.toString(),
            fontSize = 12.sp,
            fontWeight = if (d.stage == STAGE_DUE) FontWeight.Bold else FontWeight.Normal,
            color = ink,
        )
        // 两个小圆点：产检红点在中心偏左、记录绿点在中心偏右（网页端 ::after / ::before 的位置）
        if (d.hasCheckup || d.hasRecord) {
            Row(
                Modifier.align(Alignment.BottomCenter).padding(bottom = 1.dp),
                horizontalArrangement = Arrangement.spacedBy(1.dp),
            ) {
                if (d.hasCheckup) {
                    Box(Modifier.size(5.dp).background(CalStyle.checkupDot, CircleShape))
                }
                if (d.hasRecord) {
                    Box(Modifier.size(5.dp).background(CalStyle.recordDot, CircleShape))
                }
            }
        }
    }
}

/**
 * 操作栏：`日期标题 · 记录/统计胶囊 · ＋添加`（对齐 RecordView.vue 的 `.action-bar`）。
 * 网页端手机版里胶囊是 13px / padding 5px 16px / radius 20px，比原来那条独立 SubTabBar 更紧凑。
 */
@Composable
fun RecordActionBar(
    dateStr: String,
    subTab: RecordSubTab,
    onSubTab: (RecordSubTab) -> Unit,
    onAdd: (RecordCategory) -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            dateStr,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.weight(1f))
        RecordSubTab.entries.forEach { tab ->
            val active = tab == subTab
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = if (active) Color.Transparent else MaterialTheme.colorScheme.surface,
                border = if (active) null else androidx.compose.foundation.BorderStroke(
                    1.5.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                ),
                modifier = Modifier
                    .then(
                        if (active) {
                            Modifier.background(
                                Brush.linearGradient(listOf(Pj.c(0xFFE879A0), Pj.c(0xFFC44680))),
                                RoundedCornerShape(20.dp),
                            )
                        } else Modifier,
                    )
                    .clickable { onSubTab(tab) },
            ) {
                Text(
                    tab.label,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (active) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Box {
            Button(
                onClick = { menu = true },
                shape = RoundedCornerShape(20.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
            ) {
                Text("＋ 添加", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                // 26 类全列出来会顶到屏幕上沿（一整屏高）——限高 + 内部滚动，
                // 观感接近网页端那个 maxWidth:320px / padding:8px 的 popover。
                val scroll = androidx.compose.foundation.rememberScrollState()
                Column(
                    Modifier
                        .heightIn(max = 460.dp)
                        .verticalScroll(scroll),
                ) {
                    RECORD_CATEGORIES.forEach { cat ->
                        DropdownMenuItem(
                            text = { Text("${cat.emoji} ${cat.label}", fontSize = 14.sp) },
                            onClick = {
                                menu = false
                                onAdd(cat)
                            },
                        )
                    }
                }
            }
        }
    }
}
