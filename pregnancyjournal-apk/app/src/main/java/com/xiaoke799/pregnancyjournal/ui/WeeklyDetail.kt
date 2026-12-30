package com.xiaoke799.pregnancyjournal.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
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
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOf
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlin.math.abs

// ═══════════════════════════════════════════════════════════════════════════
// 本周变化 / 孕周详情（对齐 frontend/src/views/WeeklyDetailView.vue，P3-111）
//
// 【数据从哪来】周次内容全部是**静态知识**，来自 frontend/src/data/weekly-development.ts
// （4~40 周，逐周大小类比 / 头臀长 vs 头脚长 / 平均体重 / 宝宝变化 / 妈妈变化 / 小贴士，
// 223 条要点）。用 tools/weekly-dev-extract.js 抽成 assets/weekly_development.json 后原样渲染，
// 不在 Kotlin 里手抄文案——手抄必错字、必漏段，网页端改一次就得两边对一遍。
//
// 【第 250 轮跟 P3-111（36 点）】网页端把这一页从「一周内容 + 一行提示」改成了
// **七态档案状态机**（loading / error / empty / incomplete / preparing / overdue / ready）+
// 页头 h1 + 动态副标题 + 分状态提示条（带「去设置孕周」入口）+ 「本周」角标 +
// 动态「回到第 N 周」文案 + 动态上一周/下一周无障碍标签 + 脚注两段（口径修正 + 科普免责）。
//
// 【安卓适配（不逐像素）】网页端的 URL `?week`、左右方向键、`:focus-visible` 焦点环、
// `prefers-reduced-motion` 在安卓上没有对应物 —— 分别落到「屏内浏览态 + 系统返回」、
// 「左右箭头按钮 + TalkBack 手势」、ripple 反馈、系统「移除动画」。
// 触控目标统一抬到 ≥48dp（网页 44px），「本周」角标与提示条按 Material3 卡片重绘。
// ═══════════════════════════════════════════════════════════════════════════

private const val WD_TEXT = 0xFF1F1730.toInt()
private const val WD_TEXT_SECOND = 0xFF5C5275.toInt()
private const val WD_TEXT_HINT = 0xFF6B6480.toInt()
private const val WD_PRIMARY = 0xFFC44680.toInt()
private const val WD_INFO = 0xFF4FB6E8.toInt()
private const val WD_INFO_INK = 0xFF17709B.toInt()
private const val WD_WARNING = 0xFFF0A020.toInt()
private const val WD_WARNING_INK = 0xFF7D4F0D.toInt()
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

/**
 * 档案状态（P3-111 `ProfileState`，7 态）。
 *
 * 【和网页端的一处差异】网页端靠 `store.loading` 判「加载中」，App 没有这个字段：
 * 冷启动时 `AppRoot` 先跑同步、页面后开，`loadError` 也还没写。这里用「没档案 + 没游标 + 没错误」
 * 落 [Loading]，比「先渲染第 4 周再跳」诚实 —— 与网页端「不误报未设置」是同一个诉求。
 */
private enum class WdState { Loading, Error, Empty, Incomplete, Preparing, Overdue, Ready }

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
 * 非 null 时进入浏览态（首页卡带的是「当前周」）。
 *
 * 【第 250 轮改了两处口径，都跟 P3-111 对齐】
 * ① 删掉「孕周一变就清浏览态」的那段逻辑：跨天或 pull 回新档案时会把用户正在看的第 18 周
 *    直接弹回本周（网页端 A13 点同样删了 `watch(currentRealWeek)`）；
 * ② `isCurrentWeek` 从「浏览态为空」改成「显示周 == 当前实际周」：首页卡带 `week=当前周`
 *    进来时本就是当前周，不该再显示「回到本周」（网页端 A14 点）。
 */
@Composable
fun WeeklyDetailScreen(
    app: AppContainer,
    initialWeek: Int?,
    onBack: () -> Unit,
    onSettings: () -> Unit = {},
) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val version by app.store.changes.collectAsStateWithLifecycle()
    val sync by app.sync.status.collectAsStateWithLifecycle()

    // 与网页端一致的三个事实来源：档案行、同步游标（=「至少成功同步过一次」）、上次错误
    val hasProfile = remember(version) { app.repo.pregnancy() != null }
    val pulled = remember(version) { app.store.meta("since") != null }
    val gestation = remember(version) { app.repo.gestation() }

    val state: WdState = when {
        hasProfile && !gestation.known -> WdState.Incomplete
        hasProfile && gestation.stage == "preparing" -> WdState.Preparing
        hasProfile && gestation.trimester == "预产期后" -> WdState.Overdue
        hasProfile -> WdState.Ready
        sync.lastError != null -> WdState.Error
        pulled -> WdState.Empty
        else -> WdState.Loading
    }

    // 网页端 `hasKnownWeek`：备孕 / 无档案 / 孕周不明时没有「本周」可回
    val hasKnownWeek = state == WdState.Ready || state == WdState.Overdue

    // 跟随用的当前周（有档案就钳 4~40；没有档案 / 孕周不明时从第 4 周开始展示）
    val followWeek = if (gestation.known) WeeklyDev.week(gestation.weeks) else WeeklyDev.MIN_WEEK

    var browsing by remember { mutableStateOf<Int?>(initialWeek?.let { WeeklyDev.week(it) }) }
    val displayWeek = browsing ?: followWeek
    // A14：显式浏览到「当前周」也算本周（之前只看 browsing 是否为 null）
    val isCurrentWeek = displayWeek == followWeek
    // A16：只有 ready 且实际孕周 ≥ 4 时才标「本周」；过期与 0~3 周不标
    val isActualCurrentWeek = state == WdState.Ready && gestation.weeks >= WeeklyDev.MIN_WEEK && isCurrentWeek
    val canReturnCurrent = hasKnownWeek && !isCurrentWeek

    val entry = remember(displayWeek) { WeeklyDev.entry(ctx, displayWeek) }

    // 失败态的重试按钮：防重入 + 同步结束后自动放开
    var retrying by remember { mutableStateOf(false) }
    LaunchedEffect(state, retrying) {
        if (retrying && (state != WdState.Error || !sync.running)) retrying = false
    }

    val statusSummary = wdSummary(state, gestation.weeks, gestation.days, gestation.daysLeft, displayWeek, isCurrentWeek)
    val notice = wdNotice(state, displayWeek, gestation.totalDays, gestation.daysLeft)
    val backLabel = wdBackLabel(state, gestation.weeks)

    // 网页端正文没有字间距（CSS letter-spacing 默认 normal），而 Material3 的 bodyLarge/bodyMedium
    // 自带 letterSpacing（0.5 / 0.25）。整页把字间距归零，卡片高度才不被撑出一行。
    CompositionLocalProvider(
        LocalTextStyle provides LocalTextStyle.current.copy(letterSpacing = 0.sp),
    ) {
        Column(Modifier.fillMaxSize()) {
            // 离开的方式照网页端：底栏（这一页也显示底栏）+ 系统返回键。
            BackHandler(onBack = onBack)

            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 0.dp, end = 0.dp, top = 16.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                // ── 页头（A9）：h1「本周变化」+ 动态副标题 ─────────────────────
                item {
                    Column(
                        Modifier.padding(horizontal = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            "本周变化",
                            fontSize = 22.sp,
                            lineHeight = 28.6.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Pj.c(WD_TEXT),
                            modifier = Modifier.semantics { heading() },
                        )
                        Text(
                            statusSummary,
                            fontSize = 13.sp,
                            lineHeight = 19.5.sp,
                            color = Pj.c(WD_TEXT_SECOND),
                            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        )
                    }
                }

                when (state) {
                    WdState.Loading -> item {
                        WdStateBlock(
                            loading = true,
                            title = "正在读取孕期档案…",
                        )
                    }

                    WdState.Error -> item {
                        // 第 259 轮：失败按档位分文案。原来只有一句「网络或服务暂时不可用」，
                        // 5xx（NAS 服务重启）与 4xx（档案被删/参数被拒）看着一模一样，
                        // 用户不知道该等还是该去网页端看一眼；令牌失效更该直接去设置页。
                        val kind = sync.failKind
                        WdStateBlock(
                            loading = false,
                            title = "孕期档案没能加载出来",
                            hint = failHintOf(
                                kind,
                                "孕期档案",
                                // 4xx 才把服务端那句中文原话带上来（5xx/断网时 lastError 已是拼好的句子）
                                if (kind == FailKind.Rejected) sync.lastError else null,
                            ),
                            actionLabel = when {
                                retrying -> "读取中…"
                                kind == FailKind.Auth -> "去设置页重新配对"
                                else -> "重新读取"
                            },
                            actionEnabled = !retrying,
                            onAction = {
                                if (kind == FailKind.Auth) {
                                    onSettings()
                                } else {
                                    retrying = true
                                    app.sync.requestSync()
                                }
                                // requestSync 在未配对时直接返回（没有 running 变化），这里兜一下
                            },
                        )
                    }

                    else -> {
                        // ── 提示条（A8）：所有「没有当前周」的状态在任意浏览周都显示 ──
                        if (notice != null) {
                            item {
                                WdNotice(
                                    text = notice.first,
                                    warn = notice.second,
                                    actionLabel = notice.third,
                                    onAction = if (notice.third != null) onSettings else null,
                                )
                            }
                        }

                        item {
                            WeekNav(
                                week = displayWeek,
                                isActualCurrentWeek = isActualCurrentWeek,
                                backLabel = if (canReturnCurrent) backLabel else null,
                                prevLabel = wdPrevLabel(displayWeek),
                                nextLabel = wdNextLabel(displayWeek),
                                onPrev = { if (displayWeek > WeeklyDev.MIN_WEEK) browsing = displayWeek - 1 },
                                onNext = { if (displayWeek < WeeklyDev.MAX_WEEK) browsing = displayWeek + 1 },
                                onCurrent = { browsing = null },
                            )
                        }

                        if (entry != null) {
                            // 生理数据（`.wd-stats`）：网页端 auto-fit minmax(140px,1fr)，
                            // 一行放几张是算出来的。Compose 没有 auto-fit，这里按宽度算每行张数。
                            item {
                                BoxWithConstraints(
                                    Modifier
                                        .fillMaxWidth()
                                        .semantics { contentDescription = "本周发育参考数据" },
                                ) {
                                    val gap = 10.dp
                                    val perRow = (((maxWidth + gap) / (140.dp + gap))).toInt().coerceAtLeast(1)
                                    val all = buildList {
                                        add(entry.size to "大小类比（趣味参考）")
                                        add(entry.lengthText to entry.lengthLabel)
                                        entry.weightText?.let { add(it to "平均体重") }
                                    }
                                    Column(verticalArrangement = Arrangement.spacedBy(gap)) {
                                        all.chunked(perRow).forEach { line ->
                                            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                                                line.forEach { (v, l) -> WdStat(v, l, Modifier.weight(1f)) }
                                            }
                                        }
                                    }
                                }
                            }

                            item {
                                WdBlock(
                                    icon = "👶",
                                    title = "宝宝变化",
                                    text = entry.baby,
                                    points = entry.babyPoints,
                                    pointsLabel = "宝宝本周发育要点",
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
                                    pointsLabel = "妈妈本周变化要点",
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
                                    pointsLabel = null,
                                    tint = WD_TINT_CREAM,
                                    accent = WD_WARNING,
                                    lastLineNoMargin = true,
                                )
                            }
                        }

                        // ── 脚注（A14 口径修正 + A15 科普免责，两段，12sp）──────────
                        item {
                            Column(
                                Modifier.padding(horizontal = 16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    "身长体重为人群平均值，个体差异较大。孕 4~6 周仅标注胚泡/胚芽大小，" +
                                        "孕 7~21 周为头臀长（坐高），孕 22 周起为头脚长（全身），与 B 超单口径一致；" +
                                        "发育进度以产检超声评估为准。",
                                    fontSize = 12.sp,
                                    lineHeight = 19.8.sp,
                                    color = Pj.c(WD_TEXT_HINT),
                                )
                                Text(
                                    "本页为科普参考，不构成诊断或治疗建议；如出现腹痛、阴道出血、胎动异常等情况，请及时就医。",
                                    fontSize = 12.sp,
                                    lineHeight = 19.8.sp,
                                    color = Pj.c(WD_TEXT_HINT),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

// ───────────────────────────── 文案与口径（照抄 Vue computed） ─────────────────────────────

private fun wdSummary(
    state: WdState,
    weeks: Int,
    days: Int,
    daysLeft: Int,
    displayWeek: Int,
    isCurrentWeek: Boolean,
): String = when (state) {
    WdState.Loading -> "正在读取孕期档案…"
    WdState.Error -> "孕期档案读取失败"
    WdState.Ready -> {
        val ga = "孕 $weeks 周 $days 天"
        when {
            weeks < WeeklyDev.MIN_WEEK -> "$ga · 当前展示第 ${WeeklyDev.MIN_WEEK} 周（最早一周）科普"
            isCurrentWeek -> "$ga · 本周第 $displayWeek 周"
            else -> "$ga · 正在浏览第 $displayWeek 周"
        }
    }
    // 已过预产期：`daysUntilDue` 为负，取绝对值
    WdState.Overdue -> {
        val d = abs(daysLeft)
        if (isCurrentWeek) "已过预产期 $d 天 · 第 $displayWeek 周科普"
        else "已过预产期 $d 天 · 正在浏览第 $displayWeek 周"
    }
    WdState.Preparing -> "备孕期 · 正在浏览第 $displayWeek 周科普"
    WdState.Incomplete -> "孕周信息不完整 · 可先浏览逐周科普"
    WdState.Empty -> "还没有孕期档案 · 可先浏览逐周科普"
}

/** (文案, 是否 warn 样式, 入口按钮文案 or null) */
private fun wdNotice(
    state: WdState,
    displayWeek: Int,
    totalDays: Int,
    daysLeft: Int,
): Triple<String, Boolean, String?>? = when (state) {
    WdState.Empty -> Triple(
        "还没有孕期档案，当前显示第 $displayWeek 周科普内容。",
        false,
        "去设置孕周",
    )
    WdState.Incomplete -> Triple(
        "档案里还没有可用的预产期或末次月经，无法定位当前孕周；当前显示第 $displayWeek 周科普内容。",
        false,
        "去补充孕周",
    )
    WdState.Preparing -> Triple(
        "处于备孕期（距末次月经约 ${abs(totalDays)} 天），当前显示第 $displayWeek 周科普内容。",
        false,
        null,
    )
    WdState.Overdue -> Triple(
        "已过预产期 ${abs(daysLeft)} 天，页面最高展示到第 ${WeeklyDev.MAX_WEEK} 周，当前显示第 $displayWeek 周科普内容。" +
            "超过 41 周请按产科医生安排评估，不要自行催产。",
        true,
        null,
    )
    else -> null
}

private fun wdBackLabel(state: WdState, weeks: Int): String = when {
    state == WdState.Overdue -> "回到第 ${WeeklyDev.MAX_WEEK} 周"
    weeks < WeeklyDev.MIN_WEEK -> "回到第 ${WeeklyDev.MIN_WEEK} 周（最早一周）"
    else -> "回到本周"
}

private fun wdPrevLabel(week: Int): String =
    if (week > WeeklyDev.MIN_WEEK) "上一周：第 ${week - 1} 周" else "已是第 4 周（最早一周），没有上一周"

private fun wdNextLabel(week: Int): String =
    if (week < WeeklyDev.MAX_WEEK) "下一周：第 ${week + 1} 周" else "已是第 40 周（最后一周），没有下一周"

// ───────────────────────────────── 组件 ─────────────────────────────────

/**
 * 加载 / 失败两态（网页端 `StateBlock` 的安卓版）。
 * 网页端给的是 `state` + `text` + `hint` + `#action` 插槽；这里合成一张卡：
 * 图标（加载用进度圈）+ 主文案 + 说明 + 可选按钮（≥48dp，主色描边）。
 */
@Composable
private fun WdStateBlock(
    loading: Boolean,
    title: String,
    hint: String? = null,
    actionLabel: String? = null,
    actionEnabled: Boolean = true,
    onAction: (() -> Unit)? = null,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, Pj.c(WD_BORDER_SOFT)),
    ) {
        Column(
            Modifier.padding(horizontal = 18.dp, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (loading) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = Pj.c(WD_PRIMARY),
                    )
                } else {
                    // 网页端 `icon="inbox"`；emoji 只做装饰，读屏跳过
                    Text(
                        "📥",
                        fontSize = 17.sp,
                        lineHeight = 24.sp,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                Spacer(Modifier.width(8.dp))
                Text(
                    title,
                    fontSize = 14.5.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(WD_TEXT),
                )
            }
            if (hint != null) {
                Text(
                    hint,
                    fontSize = 12.5.sp,
                    lineHeight = 19.sp,
                    color = Pj.c(WD_TEXT_SECOND),
                )
            }
            if (actionLabel != null && onAction != null) {
                Box(
                    Modifier
                        .heightIn(min = 48.dp)
                        .clip(CircleShape)
                        .border(1.dp, Pj.c(WD_PRIMARY), CircleShape)
                        .clickable(enabled = actionEnabled, onClick = onAction)
                        .semantics {
                            role = Role.Button
                            contentDescription = actionLabel
                            if (!actionEnabled) stateDescription = "正在读取，请稍候"
                        }
                        .padding(horizontal = 18.dp, vertical = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        actionLabel,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Pj.c(WD_PRIMARY).copy(alpha = if (actionEnabled) 1f else 0.55f),
                    )
                }
            }
        }
    }
}

/**
 * 分状态提示条（`.wd-notice--info` / `--warn`）。
 * 网页端 `flex-wrap` 一行塞文案 + 链接；安卓窄屏改成「文案在上、入口在下」，
 * 链接抬到 48dp 高（网页 44px），下划线 + info-ink（#4FB6E8 压白底只有 2.29，不达标）。
 */
@Composable
private fun WdNotice(
    text: String,
    warn: Boolean,
    actionLabel: String?,
    onAction: (() -> Unit)?,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(Pj.c(if (warn) WD_TINT_CREAM else WD_TINT_BLUE), RoundedCornerShape(12.dp))
            .padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = if (actionLabel != null) 2.dp else 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            text,
            fontSize = 13.sp,
            lineHeight = 20.8.sp,
            color = Pj.c(if (warn) WD_WARNING_INK else WD_TEXT_SECOND),
            modifier = Modifier.padding(bottom = if (actionLabel != null) 0.dp else 0.dp),
        )
        if (actionLabel != null && onAction != null) {
            Box(
                Modifier
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClick = onAction)
                    .semantics { role = Role.Button; contentDescription = actionLabel }
                    .padding(horizontal = 4.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(
                    actionLabel,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(WD_INFO_INK),
                    textDecoration = TextDecoration.Underline,
                )
            }
        }
    }
}

/**
 * 周导航（`.wd-nav`）：白卡 + 左右圆按钮 + 中间「第 N 周」（可带「本周」角标）+
 * 浏览态多一行「回到第 N 周」。
 *
 * 与网页端的三处适配：① 圆按钮 44px → **48dp**（Material 最小触控目标）；
 * ② 网页端 `aria-keyshortcuts="ArrowLeft/Right"` + `@keydown` 在安卓没有对应物，
 *    改成按钮 contentDescription 直接说「上一周：第 N 周」，TalkBack 顺序滑就能切换；
 * ③ 网页端 40px 的 `min-height` 把 34×34 的圆压成椭圆，安卓直接用正圆。
 */
@Composable
private fun WeekNav(
    week: Int,
    isActualCurrentWeek: Boolean,
    backLabel: String?,
    prevLabel: String,
    nextLabel: String,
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
            Modifier.padding(horizontal = 13.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NavCircle("‹", prevLabel, enabled = week > WeeklyDev.MIN_WEEK, onClick = onPrev)
            Column(
                Modifier.weight(1f),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.semantics {
                        liveRegion = LiveRegionMode.Polite
                    },
                ) {
                    Text(
                        "第 $week 周",
                        fontSize = 17.sp,
                        lineHeight = 27.2.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = Pj.c(WD_PRIMARY),
                    )
                    if (isActualCurrentWeek) {
                        Box(
                            Modifier
                                .border(1.dp, Pj.c(WD_BORDER_SOFT), CircleShape)
                                .background(Pj.c(WD_TINT_PINK), CircleShape)
                                .padding(horizontal = 8.dp, vertical = 2.dp),
                        ) {
                            Text(
                                "本周",
                                fontSize = 11.sp,
                                lineHeight = 15.4.sp,
                                fontWeight = FontWeight.Bold,
                                color = Pj.c(WD_TEXT_SECOND),
                            )
                        }
                    }
                }
                if (backLabel != null) {
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onCurrent)
                            .semantics { role = Role.Button; contentDescription = backLabel }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            backLabel,
                            fontSize = 13.sp,
                            lineHeight = 20.8.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Pj.c(WD_INFO_INK),
                            textDecoration = TextDecoration.Underline,
                        )
                    }
                }
            }
            NavCircle("›", nextLabel, enabled = week < WeeklyDev.MAX_WEEK, onClick = onNext)
        }
    }
}

@Composable
private fun NavCircle(glyph: String, label: String, enabled: Boolean, onClick: () -> Unit) {
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    // `.wd-nav-btn:not(:disabled):active { transform: scale(0.92) }`
    // 网页端在 `prefers-reduced-motion: reduce` 下关掉这层缩放；安卓对应系统「移除动画」，
    // Compose 的 animateFloatAsState 会跟着系统动画缩放自动变即时，无需另判。
    val scale by animateFloatAsState(if (pressed && enabled) 0.92f else 1f, label = "navScale")
    Box(
        Modifier
            .size(48.dp)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .clip(CircleShape)
            .background(Pj.c(WD_TINT_PINK))
            .border(1.dp, Pj.c(WD_BORDER_SOFT), CircleShape)
            .clickable(
                enabled = enabled,
                interactionSource = src,
                indication = null,
                onClick = onClick,
            )
            .semantics {
                role = Role.Button
                contentDescription = label
                if (!enabled) stateDescription = "已到边界，不可再切换"
            },
        contentAlignment = Alignment.Center,
    ) {
        // 箭头是装饰，读屏念的是上面的 contentDescription
        Text(
            glyph,
            fontSize = 20.sp,
            lineHeight = 20.sp,
            color = Pj.c(WD_PRIMARY).copy(alpha = if (enabled) 1f else 0.35f),
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

/**
 * `.wd-stat`：白卡 12dp 圆角 + 1px 边框，值 15px 主色 700，
 * 标签 11px → **12px**（P3-111 C9：11px 偏小）。
 */
@Composable
private fun WdStat(value: String, label: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, Pj.c(WD_BORDER_SOFT)),
    ) {
        Column(
            Modifier
                .padding(horizontal = 15.dp, vertical = 11.dp)
                .clearAndSetSemantics { contentDescription = "$value，$label" },
        ) {
            Text(
                value,
                fontSize = 15.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(WD_PRIMARY),
            )
            Spacer(Modifier.height(2.dp))
            Text(
                label,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = Pj.c(WD_TEXT_HINT),
            )
        }
    }
}

/**
 * 内容块（`.wd-block`）：浅底 + 左侧 4dp 色条（宝宝蓝 / 妈妈粉 / 小贴士暖黄），
 * 标题 = emoji + 6dp + 15sp 粗体；正文 14sp 下留 8；要点 13.5sp，行间 6，圆点 6dp。
 *
 * 无障碍（P3-111 C3/C5/C6）：标题按 heading 报读、emoji 不进读屏、
 * 要点列表整体给一个「宝宝本周发育要点 / 妈妈本周变化要点」的名字。
 */
@Composable
private fun WdBlock(
    icon: String,
    title: String,
    text: String,
    points: List<String>,
    pointsLabel: String?,
    tint: Int,
    accent: Int,
    lastLineNoMargin: Boolean = false,
) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            // 网页端色条是 border-left，会被 border-radius 一起裁圆；不 clip 的话色条是方块，左上角会翘出去
            .clip(shape)
            .background(Pj.c(tint)),
    ) {
        Box(
            Modifier
                .width(4.dp)
                .fillMaxHeight()
                .background(Pj.c(accent)),
        )
        Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    icon,
                    fontSize = 17.sp,
                    lineHeight = 27.2.sp,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    title,
                    fontSize = 15.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.Bold,
                    color = Pj.c(WD_TEXT),
                    modifier = Modifier.semantics { heading() },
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
            if (points.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .semantics(mergeDescendants = true) {
                            if (pointsLabel != null) contentDescription = pointsLabel
                        },
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    points.forEach { p ->
                        Row(Modifier.padding(start = 4.dp), verticalAlignment = Alignment.Top) {
                            Box(
                                Modifier
                                    .offset(y = 8.4.dp)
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
                    // `.weekly-entry-head h3{font-size:16px}` 吃全局 line-height:1.3 ⇒ 20.8（第 214 轮量到 h=20.8）
                    lineHeight = 20.8.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.weight(1f))
                if (week != null) {
                    Text(
                        "第 $week 周",
                        fontSize = 13.sp,
                        lineHeight = 20.8.sp,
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
                    // 网页 `.weekly-entry-teaser{color:var(--text-secondary)}` = #5C5275
                    color = Pj.c(0xFF5C5275),
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                "查看详情 ›",
                fontSize = 12.5.sp,
                // `.weekly-entry-more{font-size:12.5px}` ⇒ 12.5×1.6 = 20（量到 weeklyMore h=19）
                lineHeight = 20.sp,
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
            color = Pj.c(0xFF5C5275),
        )
    }
}
