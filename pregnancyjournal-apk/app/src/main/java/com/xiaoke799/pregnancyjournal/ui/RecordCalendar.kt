package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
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
 * 口径逐条照抄真源（第 252 轮跟上游 `59dbcbe` P3-114）：
 * - 42 格（6 周 × 7 天）固定；**前后月补位格与本月格同口径**标产检 / 记录 / 阶段（原来补位格恒空，
 *   会出现「9 月 30 日是孕晚期、10 月 1 日反而不着色」的视觉割裂）；
 * - `today` 实心主色 + 白字 + 圆角 md（优先级最高）；`selected` 2dp 主色描边；
 * - `hasCheckup` 红点、`hasRecord` 绿点在格底；另有一条 6 项图例（产检 / 记录 / 孕早中晚 / 预产期）；
 * - 孕期阶段底色：`stageForDate()` 用**预产期倒推**（预产期 = 末次月经 + 280 天），
 *   `weeks < 14` 孕早期 / `< 28` 孕中期 / `<= 42` 孕晚期（产科分期 ≤13+6 周算早期，与
 *   `utils/gestational.ts`、服务端 `getTrimester` 同一口径），等于预产日单独一套渐变；
 *   没有预产期才退回 LMP 口径（与网页端 fallback 一致，只是没有「预产期」这一档）；
 * - 非本月格透明度 0.55（原 0.3 在深色下几乎看不见字）；格子最小 48dp、导航按钮 48dp；
 * - 每格读屏一句「2026年12月7日，星期日，孕中期，有产检，已选中」；月份标题 heading + liveRegion。
 *
 * 数据：记录点来自本地 `daily_record`（离线也有），自定义产检日期来自本地 `custom_checkup`，
 * 标准排期的预计日期要服务端的 `week_start`（`GET /checkup-schedule`）才能算，
 * 所以那一路是**尽力而为**——拉不到就只有自定义产检的点，并在图例下明说「产检排期没取到」+ 重试。
 */
private object CalStyle {
    val earlyBg: Color get() = Pj.c(0xFFFFB74D).copy(alpha = 0.18f)
    val earlyInk: Color get() = Pj.c(0xFFE65100)
    // 第 220 轮：`.day-cell.stageMid { color: var(--info-ink,#0277BD) }`、
    // `.day-cell.stageLate { color: var(--rose-ink,#AD1457) }` —— 两个令牌在 :root 都有定义，
    // 真值分别是 #17709B / #9D174D，原来抄的是兜底。早/中/晚的**底色**（rgba(255,183,77,.18)、
    // rgba(79,195,247,.18)、rgba(240,98,146,.18)）和 `.stageEarly` 的字色 #E65100 是网页字面量，不动。
    val midBg: Color get() = Pj.c(0xFF4FC3F7).copy(alpha = 0.18f)
    val midInk: Color get() = Pj.c(0xFF17709B)
    val lateBg: Color get() = Pj.c(0xFFF06292).copy(alpha = 0.18f)
    val lateInk: Color get() = Pj.c(0xFF9D174D)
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

/**
 * 网页端 `pregnancyStageLabelOn()` 的逐字等价：due 优先、due 非法回退 LMP、两边都没有返回空、
 * LMP+280 那天标「预产期」、超过 42 周+6 不着色。
 */
private fun stageForDate(target: LocalDate, lmp: LocalDate?, due: LocalDate?): String {
    val base = when {
        due != null -> due.minusDays(280)
        lmp != null -> lmp
        else -> return ""
    }
    val dueDate = due ?: base.plusDays(280)
    val total = java.time.temporal.ChronoUnit.DAYS.between(base, target).toInt()
    if (total < 0) return ""
    if (target == dueDate) return STAGE_DUE
    val weeks = total / 7
    return when {
        // 第 252 轮：产科分期 ≤13 周+6 为早期 ⇒ weeks=13（13+0~13+6）仍属早期
        weeks < 14 -> STAGE_EARLY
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
    // 第 252 轮：排期没取到不再静默 —— 图例下明说「产检点可能不完整」并给重试（网页端 MiniCalendar 的
    // `/checkup-schedule` 失败分类提示同一条）
    var scheduleFailed by remember { mutableStateOf(false) }
    var scheduleTick by remember { mutableStateOf(0) }
    LaunchedEffect(version, lmp, scheduleTick) {
        val l = lmp
        if (l == null) {
            scheduleDates = emptySet()
            scheduleFailed = false
            return@LaunchedEffect
        }
        val res = withContext(Dispatchers.IO) {
            runCatching {
                val arr = app.api.checkupSchedule(app.repo.pregnancyId())
                buildSet {
                    for (i in 0 until arr.length()) {
                        val o = arr.optJSONObject(i) ?: continue
                        if (!o.has("week_start") || o.isNull("week_start")) continue
                        add(l.plusDays(o.optInt("week_start").toLong() * 7))
                    }
                }
            }
        }
        res.onSuccess {
            scheduleDates = it
            scheduleFailed = false
        }.onFailure { scheduleFailed = true }
    }
    val checkupDates = remember(scheduleDates, customDates) { scheduleDates + customDates }

    // 网页端 `.calendar-section`：通栏（手机档 radius 0 / 无左右上下边框）、`padding:2px`、
    // 只有一条 `border-bottom: 1px solid --border-color` 把它和操作栏分开。
    Column(Modifier.fillMaxWidth().background(RecCard)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 2.dp, vertical = 2.dp)) {
        // ── 月份头：◀ 2026年12月 ▶ ──
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 2.dp).padding(bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CalNavButton("◀", "上一个月", month.minusMonths(1)) { month = month.minusMonths(1) }
            Text(
                "${month.year}年${month.monthValue}月",
                modifier = Modifier.weight(1f).semantics {
                    // 翻月后读屏会主动播报新月份（网页端 `aria-live="polite"`）
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                lineHeight = 22.4.sp, fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = RecInk,
            )
            CalNavButton("▶", "下一个月", month.plusMonths(1)) { month = month.plusMonths(1) }
        }

        // ── 星期行（纯装饰，读屏不重复念「日 一 二 …」）──
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp).clearAndSetSemantics { }) {
            WEEKDAYS.forEach { w ->
                Text(
                    w,
                    modifier = Modifier.weight(1f).padding(vertical = 1.dp),
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    lineHeight = 16.sp, fontSize = 11.sp,
                    color = RecInk3,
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
        CalLegend()
        if (scheduleFailed) {
            Row(
                Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 2.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    "产检排期没取到，日历上的产检点可能不完整",
                    modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                    fontSize = 11.sp, lineHeight = 16.sp, color = Pj.c(0xFF9A6A00),
                )
                Box(
                    Modifier
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.Button) { scheduleTick++ }
                        .padding(horizontal = 8.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("重试", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = RecPrimary)
                }
            }
        }
        }
        androidx.compose.material3.HorizontalDivider(thickness = 1.dp, color = RecLine)
    }
}

/** 六项图例：产检 / 记录 / 孕早期 / 孕中期 / 孕晚期 / 预产期（装饰点不进读屏） */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CalLegend() {
    val items = listOf(
        Triple("产检", CalStyle.checkupDot, Color.Transparent),
        Triple("记录", CalStyle.recordDot, Color.Transparent),
        Triple("孕早期", CalStyle.earlyBg, CalStyle.earlyInk),
        Triple("孕中期", CalStyle.midBg, CalStyle.midInk),
        Triple("孕晚期", CalStyle.lateBg, CalStyle.lateInk),
        Triple("预产期", CalStyle.lateBg, Color.White),
    )
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        items.forEach { (label, dot, _) ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Box(
                    Modifier
                        .size(6.dp)
                        .background(dot, CircleShape)
                        .clearAndSetSemantics { },
                )
                Text(label, fontSize = 11.sp, lineHeight = 16.sp, color = RecInk3)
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

    /** 一格：阶段 / 产检点 / 记录点一律按真实日期算，不再对补位格特判 */
    fun cell(d: LocalDate, inMonth: Boolean) = CalDay(
        day = d.dayOfMonth,
        date = d,
        inMonth = inMonth,
        isToday = d == today,
        hasRecord = d in recordDates,
        hasCheckup = d in checkupDates,
        stage = stageForDate(d, lmp, due),
    )

    repeat(lead) { i ->
        out.add(cell(first.minusDays((lead - i).toLong()), false))
    }
    for (i in 1..month.lengthOfMonth()) {
        out.add(cell(month.atDay(i), true))
    }
    var next = 1
    while (out.size < 42) {
        out.add(cell(month.plusMonths(1).atDay(next), false))
        next++
    }
    return out
}

@Composable
private fun CalNavButton(text: String, label: String, target: YearMonth, onClick: () -> Unit) {
    // 网页端 `.nav-btn`：`padding:4px 12px`、`border:1px solid --border-color`、`radius-sm`(8px)；
    // 第 252 轮把可点区提到 48dp（网页 44px 是浏览器的下限，安卓按 Material 48dp）
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = Color.Transparent,
        border = androidx.compose.foundation.BorderStroke(1.dp, RecLine),
        modifier = Modifier
            .size(width = 56.dp, height = 48.dp)
            .semantics {
                contentDescription = "$label，${target.year}年${target.monthValue}月"
                role = Role.Button
            }
            .clickable(role = Role.Button) { onClick() },
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                text,
                fontSize = 13.sp,
                lineHeight = 20.sp,
                color = RecInk,
            )
        }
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
        else -> RecInk
    }
    // 读屏一句说全：日期 / 星期 / 今天 / 阶段 / 产检 / 记录 / 已选中 / 非本月（网页端 aria-label 同口径）
    val a11y = buildString {
        append(d.date.year).append("年").append(d.date.monthValue).append("月").append(d.day).append("日")
        append("，星期").append(WEEKDAYS[d.date.dayOfWeek.value % 7])
        if (d.isToday) append("，今天")
        if (d.stage.isNotEmpty()) append("，").append(d.stage)
        if (d.hasCheckup) append("，有产检")
        if (d.hasRecord) append("，有记录")
        if (selected) append("，已选中")
        if (!d.inMonth) append("，非本月")
    }
    Box(
        Modifier
            .weight(1f)
            .heightIn(min = 48.dp)
            .then(bgModifier)
            .then(
                if (!d.isToday && selected) {
                    Modifier.border(2.dp, primary, shape)
                } else Modifier,
            )
            .alpha(if (d.inMonth) 1f else 0.55f)
            .semantics {
                contentDescription = a11y
                role = Role.Button
                if (selected) stateDescription = "已选中"
            }
            .clickable(role = Role.Button, onClickLabel = "查看这一天的记录") { onClick() },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            d.day.toString(),
            fontSize = 13.sp,
            lineHeight = 16.sp,
            fontWeight = if (d.stage == STAGE_DUE) FontWeight.Bold else FontWeight.Normal,
            color = ink,
            modifier = Modifier.clearAndSetSemantics { },
        )
        // 两个小圆点：产检红点在中心偏左、记录绿点在中心偏右（网页端 ::after / ::before 的位置）
        if (d.hasCheckup || d.hasRecord) {
            Row(
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 1.dp)
                    .clearAndSetSemantics { },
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
    onManage: () -> Unit = {},
) {
    var menu by remember { mutableStateOf(false) }
    // 第 328 轮（§1「360–430dp 自适应 + sp 跟随系统字体缩放」）：原来左右两个 `weight(1f)` 把
    // 剩下的宽度**对半劈** —— 360dp + 1.3x 字阶时「记录 / 统计」胶囊加「＋ 添加」已经占掉 229dp，
    // 日期那一格只剩 ~61dp，`2026-12-25` 被硬裁成 `2026-12-2`（截图 r328-b-records 里少了一位）。
    // 现在：日期拿「剩下的全部」（weight 1f），胶囊与按钮按自身宽度排在右边、按钮前留 8dp；
    // 字阶 ≥1.5 时日期字号降到 13sp，保证 10 个字符仍能单行放得下（不改日期口径）。
    val fontScale = LocalDensity.current.fontScale
    val narrow = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp / fontScale < 365
    val dateSp = if (narrow) 13.sp else 15.sp
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            Text(
                if (narrow && fontScale > 1.15f) dateStr.replaceFirst("-", "\n") else dateStr,
                lineHeight = 18.sp, fontSize = dateSp,
                fontWeight = FontWeight.SemiBold,
                color = RecInk,
            )
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RecordSubTab.entries.forEach { tab ->
                val active = tab == subTab
                val pill = RoundedCornerShape(20.dp)
                Box(
                    Modifier
                        .then(
                            if (active) {
                                // `.sub-tab-btn.active`：linear-gradient(135deg,#e879a0,#c44680) + 白字
                                Modifier.background(
                                    Brush.linearGradient(listOf(Pj.c(0xFFE879A0), Pj.c(0xFFC44680))),
                                    pill,
                                )
                            } else {
                                // 非选中：bg `--bg-elev` #fffafd、`border:1.5px solid --border-color`、字 `--text-secondary`
                                Modifier
                                    .background(Pj.c(0xFFFFFAFD), pill)
                                    .border(1.5.dp, RecLine, pill)
                            },
                        )
                        .clip(pill)
                        .clickable { onSubTab(tab) },
                ) {
                    Text(
                        tab.label,
                        modifier = Modifier.padding(horizontal = if (narrow) 9.dp else 14.dp, vertical = 9.dp),
                        lineHeight = 20.8.sp, fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (active) Color.White else RecInk2,
                    )
                }
            }
        }
        Spacer(Modifier.width(8.dp))
        Box {
            // `n-button type="primary" round size="medium"`：高 34px、圆角 999、字号 14、左右内边距 18
            Box {
                Button(
                    onClick = { menu = true },
                    shape = CircleShape,
                    modifier = Modifier.heightIn(min = 44.dp),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = if (narrow) 8.dp else 14.dp, vertical = 0.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = RecPrimary),
                ) {
                    Text(if (narrow) "添加" else "＋ 添加", fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium)
                }
                DropdownMenu(
                    expanded = menu,
                    onDismissRequest = { menu = false },
                    modifier = Modifier
                        .widthIn(min = 300.dp, max = 340.dp)
                        .background(RecCard),
                ) {
                    // 第 230 轮跟进网页端 `5ee9b08`：手机版 `.type-menu` 是**两列网格**，
                    // `max-height:min(58vh,440px)` 内部滚动，底部还有一条
                    // 「N / M 项 · 管理记录项」入口（点它直接开显示管理弹窗）。
                    // 行规格取手机档：`.type-menu-item{padding:10px 8px;gap:6px;br 8}`、
                    // `.type-menu-label{font-size:13px}`、`.type-menu-icon{font-size:18px;width:20px}`。
                    // 第 231 轮：自定义记录项接进「＋」菜单；
                    // 第 233 轮（跟上游 c605392 / 5c8c731）：**自定义排最前面**，并且同样受显示开关控制
                    // （关掉的自定义项不出现在菜单里）；页脚计数直接用 RecordVisibility 的 computed。
                    val builtinCats = RECORD_CATEGORIES.filter { RecordVisibility.isVisible(it.type) }
                    val customCats = CustomRecords.categories().filter { RecordVisibility.isVisibleCategory(it.type) }
                    val visibleCats = customCats + builtinCats
                    val maxMenuH = (LocalConfiguration.current.screenHeightDp * 0.58f).dp
                    Column(Modifier.padding(8.dp)) {
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(max = maxMenuH.coerceAtMost(440.dp))
                                .verticalScroll(androidx.compose.foundation.rememberScrollState()),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            visibleCats.chunked(2).forEach { pair ->
                                Row(
                                    Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    pair.forEach { cat ->
                                        Row(
                                            Modifier
                                                .weight(1f)
                                                .clip(RoundedCornerShape(8.dp))
                                                .clickable {
                                                    menu = false
                                                    onAdd(cat)
                                                }
                                                .padding(horizontal = 8.dp, vertical = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            Box(Modifier.width(20.dp), contentAlignment = Alignment.Center) {
                                                RecordGlyph(
                                                    cat.emoji,
                                                    iconSize = 18.dp,
                                                    fontSize = 18.sp,
                                                    lineIcon = cat.lineIcon,
                                                )
                                            }
                                            Text(
                                                cat.menuLabel,
                                                lineHeight = 20.8.sp,
                                                fontSize = 13.sp,
                                                color = RecInk,
                                                maxLines = 1,
                                                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                        // `.type-menu-footer`：`border-top:1px solid #EFE7EF;margin-top:6px;padding:8px 6px 2px`
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .padding(top = 6.dp)
                                .background(Color.Transparent),
                        ) {
                            androidx.compose.material3.HorizontalDivider(thickness = 1.dp, color = RecLine)
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(start = 6.dp, end = 6.dp, top = 8.dp, bottom = 2.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "${visibleCats.size} / ${RecordVisibility.total} 项",
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    color = RecInk2,
                                )
                                Text(
                                    // 第 257 轮（跟 cdce0a8）：菜单底部这个入口网页端叫「＋ 添加记录项」，
                                    // 点下去仍然是打开同一个显示管理弹窗（它本身就带「新建自定义项」的组头）。
                                    "＋ 添加记录项",
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = RecPrimary,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .clickable {
                                            menu = false
                                            onManage()
                                        }
                                        .padding(horizontal = 4.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
