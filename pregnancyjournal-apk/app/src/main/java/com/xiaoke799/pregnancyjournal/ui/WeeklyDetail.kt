package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 孕周详情（对齐 frontend/src/views/WeeklyDetailView.vue）
//
// 【数据从哪来】周次内容全部是**静态知识**，来自 frontend/src/data/weekly-development.ts
// （4~40 周，逐周大小类比 / 头臀长 vs 头脚长 / 平均体重 / 宝宝变化 / 妈妈变化 / 小贴士，
// 223 条要点）。用 tools/weekly-dev-extract.js 抽成 assets/weekly_development.json 后原样渲染，
// 不在 Kotlin 里手抄文案——手抄必错字、必漏段，网页端改一次就得两边对一遍。
//
// 【周次口径】与网页端逐字一致：当前周 = 实际孕周 `weeks` 钳制到 4~40（不看天数）；
// 备孕期 / 没有孕期档案时没有「当前周」，页面仍可左右浏览并显示一行提示。
// 从首页「本周变化」卡带 week 进来是「浏览态」，此时才出现「回到本周」。
// ═══════════════════════════════════════════════════════════════════════════

private const val WD_TEXT = 0xFF1F1730.toInt()
private const val WD_TEXT_SECOND = 0xFF5C5275.toInt()
private const val WD_TEXT_HINT = 0xFF6B6480.toInt()
private const val WD_PRIMARY = 0xFFC44680.toInt()
private const val WD_INFO = 0xFF4FB6E8.toInt()
private const val WD_WARNING = 0xFFF0A020.toInt()
private const val WD_TINT_BLUE = 0xFFF4F8FF.toInt()
private const val WD_TINT_PINK = 0xFFFFF5FA.toInt()
private const val WD_TINT_CREAM = 0xFFFFF9EC.toInt()
private const val WD_BORDER_SOFT = 0xFFF6F0F6.toInt()

/** 某一周的发育条目，字段与 `WeekEntry`（weekly-development.ts 17–36 行）一一对应 */
internal data class WeekEntry(
    val week: Int,
    val size: String,
    val lengthText: String,
    val lengthLabel: String,
    val weightText: String?,
    val baby: String,
    val babyPoints: List<String>,
    val mom: String,
    val momPoints: List<String>,
    val tip: String,
)

/** assets/weekly_development.json 的读取与索引（静态内容，读一次记住） */
internal object WeeklyDev {
    const val MIN_WEEK = 4
    const val MAX_WEEK = 40

    @Volatile private var cache: Map<Int, WeekEntry>? = null

    fun load(ctx: android.content.Context): Map<Int, WeekEntry> {
        cache?.let { return it }
        val raw = runCatching {
            ctx.assets.open("weekly_development.json").bufferedReader().use { it.readText() }
        }.getOrNull().orEmpty()
        val parsed = parse(raw)
        cache = parsed
        return parsed
    }

    /** 越界钳到 4~40（网页端 `getWeekEntry` 同样先钳后取） */
    fun week(w: Int): Int = w.coerceIn(MIN_WEEK, MAX_WEEK)

    fun entry(ctx: android.content.Context, week: Int): WeekEntry? =
        load(ctx)[week(week)]

    /**
     * 首页卡的宝宝摘要：取概述首句（按中文句读截断到 42 字），与真源 `weekBabyTeaser`
     * 的 `firstSentence(text, 42)` 同一算法（split /[。！？;]/ 取第一段，超长补省略号）。
     */
    fun babyTeaser(ctx: android.content.Context, week: Int): String =
        firstSentence(entry(ctx, week)?.baby.orEmpty())

    fun momTeaser(ctx: android.content.Context, week: Int): String =
        firstSentence(entry(ctx, week)?.mom.orEmpty())

    private fun firstSentence(text: String, maxlen: Int = 42): String {
        if (text.isEmpty()) return ""
        val head = text.split('。', '！', '？', ';').firstOrNull().orEmpty()
        val s = head.ifEmpty { text }
        // 真源按 JS 字符串长度（UTF-16）判，中文基本一字一单位；这里同样按码点长度近似
        return if (s.length > maxlen) s.substring(0, maxlen - 1) + "…" else s
    }

    private fun parse(raw: String): Map<Int, WeekEntry> {
        if (raw.isBlank()) return emptyMap()
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return emptyMap()
        val weeks = o.optJSONObject("weeks") ?: return emptyMap()
        val out = LinkedHashMap<Int, WeekEntry>()
        val keys = weeks.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val w = k.toIntOrNull() ?: continue
            val e = weeks.optJSONObject(k) ?: continue
            out[w] = WeekEntry(
                week = w,
                size = e.optString("size"),
                lengthText = e.optString("lengthText"),
                lengthLabel = e.optString("lengthLabel"),
                weightText = e.optString("weightText").takeIf { it.isNotBlank() },
                baby = e.optString("baby"),
                babyPoints = strList(e.optJSONArray("babyPoints")),
                mom = e.optString("mom"),
                momPoints = strList(e.optJSONArray("momPoints")),
                tip = e.optString("tip"),
            )
        }
        return out
    }

    private fun strList(a: org.json.JSONArray?): List<String> =
        if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }
}

/**
 * 孕周详情页。`initialWeek` 为 null 时跟随当前孕周（首页没带周次进来），
 * 非 null 时进入浏览态（首页卡带的是「当前周」，网页端同样算浏览态，于是会显示「回到本周」
 * ——`WeeklyDetailView.vue` 88–96 行：query 有 week 就置 browsingWeek，`isCurrentWeek` 随之为 false）。
 */
@Composable
fun WeeklyDetailScreen(
    app: AppContainer,
    initialWeek: Int?,
    onBack: () -> Unit,
) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val version by app.store.changes.collectAsStateWithLifecycle()
    val gestation = remember(version) { app.repo.gestation() }

    // 网页端 `hasGestationalAge`（80 行）：有档案、不在备孕期、也没过预产期。
    // 它只控制那行提示文案；「显示第几周」仍照 `currentRealWeek` 算（过期也钳到 40）。
    val hasGestationalAge =
        gestation.known && gestation.stage != "preparing" && gestation.trimester != "预产期后"

    // 网页端 weeklyCurrentWeek：没有档案或备孕期 → null（不定位到具体周）
    val realWeek: Int? = if (!gestation.known || gestation.stage == "preparing") {
        null
    } else {
        WeeklyDev.week(gestation.weeks)
    }

    var browsing by remember { mutableStateOf<Int?>(initialWeek?.let { WeeklyDev.week(it) }) }

    // 网页端 `watch(currentRealWeek, () => { browsingWeek.value = null })`（98–99 行）：
    // 孕周一变（跨天、或 pull 回新档案）就清掉浏览态回到本周 —— 否则页面会一直停在「第 25 周」，
    // 而实际已经 26 周，左右按钮的边界也跟着算错。
    // 首帧必须放过：从首页卡带 week 进来时本身就是浏览态，网页那时也不会清。
    var firstComposition by remember { mutableStateOf(true) }
    LaunchedEffect(realWeek) {
        if (firstComposition) firstComposition = false else browsing = null
    }
    val displayWeek = browsing ?: realWeek ?: WeeklyDev.MIN_WEEK
    val isCurrentWeek = browsing == null
    val entry = remember(displayWeek) { WeeklyDev.entry(ctx, displayWeek) }

    Column(Modifier.fillMaxSize()) {
        BackTopBar("孕周详情", onBack)

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item {
                WeekNav(
                    week = displayWeek,
                    isCurrentWeek = isCurrentWeek,
                    // 越界不动（网页端 shiftWeek 也是直接 return，不会把浏览态清回本周）
                    onPrev = { if (displayWeek > WeeklyDev.MIN_WEEK) browsing = displayWeek - 1 },
                    onNext = { if (displayWeek < WeeklyDev.MAX_WEEK) browsing = displayWeek + 1 },
                    onCurrent = { browsing = null },
                )
            }

            // 没设孕周时的提示（`v-if="!hasGestationalAge && isCurrentWeek"`，13–15 行）
            if (!hasGestationalAge && isCurrentWeek) {
                item {
                    Text(
                        "设置孕周后将自动定位到当前周 · 可先用左右按钮浏览",
                        fontSize = 12.sp,
                        color = Pj.c(WD_TEXT_HINT),
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Pj.c(WD_TINT_CREAM), RoundedCornerShape(8.dp))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }

            if (entry != null) {
                // 生理数据：flex-wrap + min-width 140px。手机宽度（~416dp 可用）放不下三张 140dp 卡，
                // 网页端此时会折成「大小 / 身长」一行 + 「体重」独占一行，这里照抄同一折法。
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            WdStat(entry.size, "大小类比（趣味参考）", Modifier.weight(1f))
                            WdStat(entry.lengthText, entry.lengthLabel, Modifier.weight(1f))
                        }
                        if (entry.weightText != null) {
                            WdStat(entry.weightText, "平均体重", Modifier.fillMaxWidth())
                        }
                    }
                }

                item {
                    WdBlock(
                        icon = "👶",
                        title = "宝宝变化",
                        text = entry.baby,
                        points = entry.babyPoints,
                        tint = WD_TINT_BLUE,
                        accent = WD_INFO,
                    )
                }
                item {
                    WdBlock(
                        icon = "🤰",
                        title = "妈妈变化",
                        text = entry.mom,
                        points = entry.momPoints,
                        tint = WD_TINT_PINK,
                        accent = WD_PRIMARY,
                    )
                }
                item {
                    WdBlock(
                        icon = "💡",
                        title = "本周小贴士",
                        text = entry.tip,
                        points = emptyList(),
                        tint = WD_TINT_CREAM,
                        accent = WD_WARNING,
                        lastLineNoMargin = true,
                    )
                }
            }

            item {
                Text(
                    "身长体重为人群平均值，个体差异较大（21 周及以前为头臀长、22 周起为头脚长，与 B 超单口径一致）；发育进度以产检超声评估为准。",
                    fontSize = 11.sp,
                    lineHeight = 17.6.sp,
                    color = Pj.c(WD_TEXT_HINT),
                    modifier = Modifier.padding(horizontal = 4.dp),
                )
            }
        }
    }
}

/**
 * 周导航（`.wd-nav`，122–166 行）：白卡 + 圆环按钮 34dp + 中间「第 N 周」，
 * 浏览态多一行「回到本周」（12px info 色）。按钮到边界后 disabled（α .35）。
 */
@Composable
private fun WeekNav(
    week: Int,
    isCurrentWeek: Boolean,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onCurrent: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, Pj.c(WD_BORDER_SOFT)),
    ) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NavCircle("‹", enabled = week > WeeklyDev.MIN_WEEK, onClick = onPrev)
            Column(
                Modifier.weight(1f),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    "第 $week 周",
                    fontSize = 17.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = Pj.c(WD_PRIMARY),
                )
                if (!isCurrentWeek) {
                    Box(Modifier.padding(top = 2.dp)) {
                        Text(
                            "回到本周",
                            fontSize = 12.sp,
                            color = Pj.c(WD_INFO),
                            modifier = Modifier
                                .clickable(onClick = onCurrent)
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            NavCircle("›", enabled = week < WeeklyDev.MAX_WEEK, onClick = onNext)
        }
    }
}

@Composable
private fun NavCircle(glyph: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .size(34.dp)
            .background(Pj.c(WD_TINT_PINK), CircleShape)
            .border(1.dp, Pj.c(WD_BORDER_SOFT), CircleShape)
            .then(if (enabled) Modifier.clickable(onClick = onClick) else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            glyph,
            fontSize = 18.sp,
            lineHeight = 18.sp,
            color = Pj.c(WD_PRIMARY).copy(alpha = if (enabled) 1f else 0.35f),
        )
    }
}

/** `.wd-stat`（182–201 行）：白卡 12dp 圆角，值 15px/700 主色，标签 11px 提示色 */
@Composable
private fun WdStat(value: String, label: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, Pj.c(WD_BORDER_SOFT)),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            Text(
                value,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(WD_PRIMARY),
            )
            Spacer(Modifier.height(2.dp))
            Text(label, fontSize = 11.sp, color = Pj.c(WD_TEXT_HINT))
        }
    }
}

/**
 * 内容块（`.wd-block`，204–258 行）：浅底 + 左侧 4px 色条（宝宝蓝 / 妈妈粉 / 小贴士暖黄），
 * 标题 = emoji + 15px 粗体，正文 14px/1.7，要点 13.5px/1.6 + 6px 圆点（点色随块）。
 */
@Composable
private fun WdBlock(
    icon: String,
    title: String,
    text: String,
    points: List<String>,
    tint: Int,
    accent: Int,
    lastLineNoMargin: Boolean = false,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .background(Pj.c(tint), RoundedCornerShape(12.dp)),
    ) {
        Box(
            Modifier
                .width(4.dp)
                .fillMaxHeight()
                .background(Pj.c(accent)),
        )
        Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(icon, fontSize = 17.sp, lineHeight = 17.sp)
                Spacer(Modifier.width(6.dp))
                Text(
                    title,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = Pj.c(WD_TEXT),
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                text,
                fontSize = 14.sp,
                lineHeight = 23.8.sp,
                color = Pj.c(WD_TEXT),
                modifier = Modifier.padding(bottom = if (lastLineNoMargin) 0.dp else 8.dp),
            )
            points.forEach { p ->
                Row(
                    Modifier.padding(start = 4.dp, bottom = 6.dp, end = 0.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Box(
                        Modifier
                            .padding(top = 7.dp)
                            .size(6.dp)
                            .background(Pj.c(accent), CircleShape),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        p,
                        fontSize = 13.5.sp,
                        lineHeight = 21.6.sp,
                        color = Pj.c(WD_TEXT_SECOND),
                    )
                }
            }
        }
    }
}

/**
 * 首页「本周变化」卡（`DashboardView.vue` 38–49 行 + CSS 1281–1326）：
 * 标题「本周变化」+ 右侧「第 N 周」，两行摘要（👶 宝宝 / 🤰 妈妈），末行「查看详情 ›」。
 * 没有孕周时（备孕期 / 无档案）退化成一行引导文案，仍然可点进详情页浏览。
 */
@Composable
internal fun WeeklyEntryCard(
    week: Int?,
    babyTeaser: String,
    momTeaser: String,
    onClick: () -> Unit,
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 14.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "本周变化",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.weight(1f))
                if (week != null) {
                    Text(
                        "第 $week 周",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            Spacer(Modifier.height(4.dp))
            if (week != null) {
                TeaserLine("👶", "宝宝：$babyTeaser")
                Spacer(Modifier.height(6.dp))
                TeaserLine("🤰", "妈妈：$momTeaser")
            } else {
                Text(
                    "设置孕周后自动定位到当前周 · 点击可浏览各周变化",
                    fontSize = 13.5.sp,
                    lineHeight = 21.6.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                "查看详情 ›",
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

@Composable
private fun TeaserLine(icon: String, text: String) {
    Row {
        Text(icon, fontSize = 13.sp, lineHeight = 13.sp)
        Spacer(Modifier.width(6.dp))
        Text(
            text,
            fontSize = 13.5.sp,
            lineHeight = 21.6.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
