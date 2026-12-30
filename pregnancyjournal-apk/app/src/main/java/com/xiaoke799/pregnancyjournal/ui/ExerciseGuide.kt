package com.xiaoke799.pregnancyjournal.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Gestation
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOf
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 孕期运动指南（ExerciseGuideView.vue）的静态内容 + 渲染。
//
// 文案不手抄：tools/exercise-guide-extract.js 直接解析 Vue 模板，
// 生成 app/src/main/assets/exercise_guide.json（10 段折叠 / 93 块）。
// 这里只负责按网页端的块样式画出来，并按孕周选「当前阶段」。
//
// 第 112 轮按「网页端真渲染」重排（vite + 无头 Edge + CDP，448 宽实测）：
//   · 这一页是 MainLayout 子路由 ⇒ 没有页头、内容**左右贴边**（.exercise-guide padding 0 0 24），
//     底栏常驻（`/exercise-guide` 在首页的 extraPaths 里 ⇒ 首页 tab 保持高亮）。
//   · 折叠面板不是白卡：`n-collapse` 透明、每条 `margin-top:16px + border-top:1px`，
//     标题 15/24 Bold、padding 14px 4px，箭头在**左边**（18×18，展开转 90°）。
//   · 卡片/提示条都是整幅宽（x=0..448），卡片 padding 14px 16px、提示条 10px 14px。
//   · 文字令牌走 variables.css 的暖色（#1f1730 / #5c5275 / #6b6480 / #efe7ef），
//     不是此前那套 Tailwind slate。
// ═══════════════════════════════════════════════════════════════════════════

sealed interface EBlock
data class ESect(val title: String, val blocks: List<EBlock>) : EBlock
data class ETip(val tone: String, val text: String) : EBlock
data class EStep(val title: String, val items: List<String>)
data class ESteps(val items: List<EStep>) : EBlock
data class ETag(val text: String, val type: String)
data class ECard(val title: String, val tags: List<ETag>, val blocks: List<EBlock>) : EBlock
data class EPhase(val tone: String, val title: String, val desc: String)
data class EPhases(val items: List<EPhase>) : EBlock
data class ESignals(val items: List<String>) : EBlock
data class EForbid(val icon: String, val title: String, val desc: String)
data class EForbids(val items: List<EForbid>) : EBlock
data class ESubtitle(val text: String, val tone: String) : EBlock
data class EPara(val text: String) : EBlock
data class EBullets(val items: List<String>) : EBlock
data class EOList(val items: List<String>) : EBlock

data class ExerciseGuide(val sections: List<ESect>, val footer: List<String>)

object ExerciseGuideData {

    @Volatile private var cache: ExerciseGuide? = null

    fun load(ctx: android.content.Context): ExerciseGuide {
        cache?.let { return it }
        val raw = runCatching {
            ctx.assets.open("exercise_guide.json").bufferedReader().use { it.readText() }
        }.getOrNull().orEmpty()
        val g = parse(raw)
        cache = g
        return g
    }

    fun parse(raw: String): ExerciseGuide {
        if (raw.isBlank()) return ExerciseGuide(emptyList(), emptyList())
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return ExerciseGuide(emptyList(), emptyList())
        val arr = o.optJSONArray("sections") ?: JSONArray()
        val sections = (0 until arr.length()).mapNotNull { i ->
            val s = arr.optJSONObject(i) ?: return@mapNotNull null
            ESect(s.optString("title"), blocks(s.optJSONArray("blocks")))
        }
        val f = o.optJSONArray("footer") ?: JSONArray()
        return ExerciseGuide(sections, (0 until f.length()).map { f.optString(it) })
    }

    private fun blocks(arr: JSONArray?): List<EBlock> {
        if (arr == null) return emptyList()
        val out = mutableListOf<EBlock>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out += when (o.optString("t")) {
                "section" -> ESect(o.optString("title"), blocks(o.optJSONArray("blocks")))
                "tip" -> ETip(o.optString("tone", "info"), o.optString("text"))
                "steps" -> {
                    val items = o.optJSONArray("items")
                    ESteps(
                        (0 until (items?.length() ?: 0)).mapNotNull { k ->
                            val it = items?.optJSONObject(k) ?: return@mapNotNull null
                            EStep(it.optString("title"), strList(it.optJSONArray("items")))
                        }
                    )
                }
                "card" -> {
                    val tagsArr = o.optJSONArray("tags")
                    ECard(
                        title = o.optString("title"),
                        tags = (0 until (tagsArr?.length() ?: 0)).mapNotNull { k ->
                            val t = tagsArr?.optJSONObject(k) ?: return@mapNotNull null
                            ETag(t.optString("text"), t.optString("type", "default"))
                        },
                        blocks = blocks(o.optJSONArray("blocks")),
                    )
                }
                "phases" -> {
                    val items = o.optJSONArray("items")
                    EPhases(
                        (0 until (items?.length() ?: 0)).mapNotNull { k ->
                            val it = items?.optJSONObject(k) ?: return@mapNotNull null
                            EPhase(it.optString("tone", "blue"), it.optString("title"), it.optString("desc"))
                        }
                    )
                }
                "signals" -> ESignals(strList(o.optJSONArray("items")))
                "forbid" -> {
                    val items = o.optJSONArray("items")
                    EForbids(
                        (0 until (items?.length() ?: 0)).mapNotNull { k ->
                            val it = items?.optJSONObject(k) ?: return@mapNotNull null
                            EForbid(it.optString("icon"), it.optString("title"), it.optString("desc"))
                        }
                    )
                }
                "subtitle" -> ESubtitle(o.optString("text"), o.optString("tone", "plain"))
                "para" -> EPara(o.optString("text"))
                "bullets" -> EBullets(strList(o.optJSONArray("items")))
                "olist" -> EOList(strList(o.optJSONArray("items")))
                else -> continue
            }
        }
        return out
    }

    private fun strList(a: JSONArray?): List<String> =
        if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }
}

// ─────────────────────────── 阶段（第 249 轮跟 17ac0ce） ───────────────────────────
//
// 网页端把「卡片状态」与「折叠面板」拆成两套 key：
//   · `cardStageKey` 9 态：loading / profile-error / unknown / preparing / overdue / early / mid / late / prepartum
//   · `panelStageKey` 4 态：early / mid / late / prepartum（late 且 >=37 周归 prepartum）
// 旧版只有一个 stageKey，备孕被并进孕早期、过期被并进临产前、没设孕周也显示孕早期 —— 都是本轮要修的。

/** 卡片内容（对应 `STAGE_INFO[cardStageKey]`，文案逐字照抄） */
internal data class ExCard(
    val key: String,
    val name: String,
    val desc: String,
    val goal: String,
    val exercises: List<String>,
    val tagType: String,
)

/** `panelStageKey`：决定哪一段折叠面板默认展开 */
internal fun exPanelKey(g: Gestation): String = when {
    g.stage == "mid" -> "mid"
    g.stage == "late" -> if (g.weeks >= 37) "prepartum" else "late"
    g.stage == "nursing" -> "prepartum"
    else -> "early"
}

/**
 * `cardStageKey`：决定卡片显示哪一态。
 * 顺序照真源：加载中 → 读取失败 → 备孕 → 没孕周 → 过期 → 用面板 key。
 * （`!g.known` = 档案里既没有末次月经也没有预产期）
 */
internal fun exCardKey(g: Gestation, loading: Boolean, failed: Boolean): String = when {
    loading -> "loading"
    failed -> "profile-error"
    g.stage == "preparing" -> "preparing"
    !g.known || g.stage == "unknown" -> "unknown"
    g.stage == "nursing" || (g.known && g.daysLeft < 0) -> "overdue"
    else -> exPanelKey(g)
}

/** 卡片上「当前阶段 · X」里的 X：让用户知道推荐是按哪天算的 */
internal fun exContextText(g: Gestation, loading: Boolean, failed: Boolean): String = when {
    loading -> "正在读取档案"
    failed -> "档案读取失败"
    !g.known -> "未设置孕周"
    g.stage == "preparing" -> "备孕期"
    g.stage == "nursing" || g.daysLeft < 0 -> "已过预产期 ${Math.abs(g.daysLeft)} 天"
    else -> "孕 ${g.weeks} 周 ${g.days} 天"
}

internal fun exCardOf(key: String, kind: FailKind? = null, detail: String? = null): ExCard = when (key) {
    "loading" -> ExCard(
        key = "loading",
        name = "正在读取孕期档案",
        desc = "读取完成后会按实际孕周自动推荐运动阶段",
        goal = "本阶段目标：请稍候，正在同步你的孕期档案与孕周",
        exercises = emptyList(),
        tagType = "default",
    )
    "profile-error" -> ExCard(
        key = "profile-error",
        name = "孕期档案没拉到",
        // 第 259 轮：按档位说清是「等」还是「去改」。原来一律「可能是网络或 NAS 服务暂时不可用」，
        // 于是令牌失效、档案被删这类 4xx 也被说成「稍后再试」，用户会一直白等。
        desc = failHintOf(kind, "孕期档案", if (kind == FailKind.Rejected) detail else null) +
            "。下面先展示最保守的孕早期内容",
        // 目标那句以前对所有失败都一样（「请检查 NAS 服务」），断网的人照着做只是白折腾：
        // 网络没通时要做的是恢复网络，服务 5xx 时才是等 NAS。
        goal = when (kind) {
            FailKind.Auth -> "本阶段目标：先去「设置」重新配对这台设备，再回来按实际孕周推荐"
            FailKind.Offline -> "本阶段目标：先恢复网络（或让 NAS 在线），再点上方「重新读取」"
            FailKind.ServerDown -> "本阶段目标：稍等 NAS 服务恢复，再点上方「重新读取」"
            FailKind.Rejected -> "本阶段目标：到网页端确认孕期档案，再点上方「重新读取」"
            else -> "本阶段目标：点击上方「重新读取」再试；若仍失败，请检查 NAS 服务后再回来"
        },
        exercises = emptyList(),
        tagType = "default",
    )
    "unknown" -> ExCard(
        key = "unknown",
        name = "尚未设置孕周",
        desc = "先到「设置」完善孕期档案，这里才能按实际孕周推荐",
        goal = "本阶段目标：设置末次月经或预产期后再按孕周运动；在此之前先参考下方保守的孕早期内容",
        exercises = listOf("散步", "放松呼吸"),
        tagType = "default",
    )
    "preparing" -> ExCard(
        key = "preparing",
        name = "备孕期",
        desc = "先把规律运动的习惯建立起来，怀孕后会更从容",
        goal = "本阶段目标：每周累计 150 分钟中等强度（如快走、游泳、骑行），或先从每周 3~5 次、每次 20~30 分钟开始",
        exercises = listOf("快走", "游泳", "骑行", "力量训练", "放松呼吸"),
        tagType = "info",
    )
    "overdue" -> ExCard(
        key = "overdue",
        name = "已过预产期",
        desc = "预产期已过，多数宝宝会在 41 周前出生；到 41 周仍未分娩请按医生安排住院评估引产，不要自行催产",
        goal = "本阶段目标：以产检医生评估为准；安全前提下可平地散步、做呼吸练习，出现规律宫缩、破水、阴道出血或胎动明显减少立即就医",
        exercises = listOf("平地散步（有人陪同）", "腹式呼吸", "拉梅兹呼吸法"),
        tagType = "warning",
    )
    "mid" -> ExCard(
        key = "mid",
        name = "孕中期（4~7月）",
        desc = "胎儿稳定，运动黄金期",
        goal = "本阶段目标：每周累计 150 分钟中等强度，约每天 30 分钟、每周 5 天",
        exercises = listOf("游泳", "散步", "普拉提", "有氧操", "瑜伽"),
        tagType = "info",
    )
    "late" -> ExCard(
        key = "late",
        name = "孕晚期（8~9月+）",
        desc = "减轻水肿，锻炼盆底，备战分娩",
        goal = "本阶段目标：每周 3~5 次、每次 20~30 分钟，以\"不疲劳\"为上限",
        // 第 249 轮：网页端把「提肛练习」统一成「凯格尔」，第 4 个标签改「坐姿盆底肌」
        exercises = listOf("普拉提", "凯格尔", "散步", "坐姿盆底肌"),
        tagType = "error",
    )
    "prepartum" -> ExCard(
        key = "prepartum",
        // 37~40+6 周都属足月，不再把 37 周说成「孕10月临产」
        name = "足月与临产前（37 周起）",
        desc = "保持体力，放松身心，迎接分娩",
        goal = "本阶段目标：在医生允许的范围内坚持散步和呼吸练习，外出全程有人陪同",
        exercises = listOf("散步", "孕妇瑜伽", "呼吸法练习", "分娩球操"),
        tagType = "success",
    )
    else -> ExCard(
        key = "early",
        name = "孕早期（1~3月）",
        desc = "以缓慢为主，打好基础",
        goal = "本阶段目标：每周 3~5 次、每次 15~30 分钟，先把习惯建立起来",
        exercises = listOf("缓慢散步", "温和孕妇瑜伽", "凯格尔", "踝泵抬腿", "放松呼吸"),
        tagType = "warning",
    )
}

/**
 * 网页端 `n-collapse` 的 item 顺序（`expandedNames = [panelStageKey]` 是按 name 取，
 * 四个阶段分别落在第 2~5 项）。这里按索引取，比按标题 contains 稳。
 */
private fun stageSectionIndex(key: String): Int = when (key) {
    "mid" -> 3
    "late" -> 4
    "prepartum" -> 5
    else -> 2
}

// ─────────────────────────── 色板 ───────────────────────────
//
// 全部取 frontend/src/styles/variables.css 的令牌（第 112 轮从 Tailwind slate 换回来）：
//   --text-color #1f1730 / --text-secondary #5c5275 / --text-hint #6b6480
//   --border-color #efe7ef / --border-color-soft #f1ebf2（n-collapse 的分隔线实测值）
private object ExColors {
    val Primary: Color get() = Pj.c(0xFFA83468)
    val PrimaryDark: Color get() = Pj.c(0xFF862952)
    val TitlePink: Color get() = Pj.c(0xFFFFE1EE)
    val Text: Color get() = Pj.c(0xFF1F1730)
    val TextSecondary: Color get() = Pj.c(0xFF5C5275)
    val TextHint: Color get() = Pj.c(0xFF6B6480)
    val Line: Color get() = Pj.c(0xFFEFE7EF)
    val Divider: Color get() = Pj.c(0xFFF1EBF2)
    // 白卡底：走换算层（深色下 0xFFFFFF 在 DARK_OVERRIDE 里落到 #1a1730）
    val Card: Color get() = Pj.c(0xFFFFFF)

    val InfoInk: Color get() = Pj.c(0xFF17709B)
    val SuccessInk: Color get() = Pj.c(0xFF3F7F42)
    val WarningInk: Color get() = Pj.c(0xFF7D4F0D)
    val ErrorInk: Color get() = Pj.c(0xFFB32D2D)

    // naive-ui 的 n-tag 颜色（文字=类型色，底=同色低透明度）
    val WarningMain: Color get() = Pj.c(0xFFF0A020)
    val InfoMain: Color get() = Pj.c(0xFF4FB6E8)
    val SuccessMain: Color get() = Pj.c(0xFF4EA750)
    val ErrorMain: Color get() = Pj.c(0xFFE64646)
    val DefaultTagBg: Color get() = Pj.c(0xFFFAFAFC)

    fun stage(key: String): Pair<Color, Color> = when (key) {
        "early" -> Pj.c(0xFFFFF5E8) to Pj.c(0xFFF29E51)
        "mid" -> Pj.c(0xFFE8F5FC) to Pj.c(0xFF4FB6E8)
        "late" -> Pj.c(0xFFFDE7ED) to Pj.c(0xFFEC5D8A)
        "preparing" -> Pj.c(0xFFE8F5FC) to Pj.c(0xFF4FB6E8)
        "overdue" -> Pj.c(0xFFFFF9EC) to Pj.c(0xFFF0A020)
        "prepartum" -> Pj.c(0xFFEBF7ED) to Pj.c(0xFF5BBE70)
        // loading / profile-error / unknown：中性底，不能借「孕早期」的橙（那会像已经判定了阶段）
        else -> Pj.c(0xFFF6F3F8) to Pj.c(0xFFB0A6C0)
    }

    // 网页端 .eg-tip-*
    fun tip(tone: String): Triple<Color, Color, Color> = when (tone) {
        "good" -> Triple(Pj.c(0xFFF1FAF4), Pj.c(0xFF4EA750), SuccessInk)
        "warn" -> Triple(Pj.c(0xFFFFF9EC), Pj.c(0xFFF0A020), WarningInk)
        "danger" -> Triple(Pj.c(0xFFFDF2F2), Pj.c(0xFFE64646), ErrorInk)
        else -> Triple(Pj.c(0xFFF4F8FF), Pj.c(0xFF4FB6E8), InfoInk)
    }

    fun phase(tone: String): Pair<Color, Color> = when (tone) {
        "orange" -> Pj.c(0xFFFFF5E8) to Pj.c(0xFFF29E51)
        "yellow" -> Pj.c(0xFFFFF9EC) to Pj.c(0xFFF0A020)
        "green" -> Pj.c(0xFFF1FAF4) to Pj.c(0xFF4EA750)
        "purple" -> Pj.c(0xFFF4F6FA) to Pj.c(0xFFB08FD6)
        "pink" -> Pj.c(0xFFFDE7ED) to Pj.c(0xFFC44680)
        else -> Pj.c(0xFFF4F8FF) to Pj.c(0xFF4FB6E8)
    }
}

// ─────────────────────────── 页面 ───────────────────────────

/** 页面模型：有没有档案行 / 有没有拉过 / 孕周 —— 本地库一变（version）就重算 */
private data class ExModel(val hasProfile: Boolean, val pulled: Boolean, val g: Gestation)

private fun buildExModel(app: AppContainer): ExModel = ExModel(
    hasProfile = app.repo.pregnancy() != null,
    pulled = app.store.meta("since") != null,
    g = app.repo.gestation(),
)

@Composable
fun ExerciseGuideScreen(app: AppContainer, onBack: () -> Unit, onSettings: () -> Unit) {
    val ctx = LocalContext.current
    val guide = remember { ExerciseGuideData.load(ctx) }
    val version by app.store.changes.collectAsStateWithLifecycle()
    val sync by app.sync.status.collectAsStateWithLifecycle()
    val m = remember(version) { buildExModel(app) }

    // 网页端 `store.loading && !currentPregnancy` / `store.loadError && !currentPregnancy` 的等价物。
    // 「没有档案行 + 从没 pull 成功过」时手机还不知道自己在哪一态：正在拉就是 loading，
    // 拉失败才是 profile-error —— 不能先摆一句「尚未设置孕周」（NAS 上可能明明有档案）。
    val pending = !m.hasProfile && !m.pulled
    val loading = pending && (sync.running || sync.lastError == null)
    val failed = pending && !loading

    val panelKey = remember(m.g) { exPanelKey(m.g) }
    val cardKey = remember(m.g, loading, failed) { exCardKey(m.g, loading, failed) }
    val card = remember(cardKey, sync.failKind, sync.lastError) {
        exCardOf(cardKey, sync.failKind, sync.lastError)
    }
    val contextText = remember(m.g, loading, failed) { exContextText(m.g, loading, failed) }

    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var openIdx by remember { mutableStateOf(-1) }

    // 网页端 `watch(panelStageKey) → expandedNames = [key]`：孕周异步到达 / 跨天换阶段时自动展开对应面板。
    LaunchedEffect(panelKey, loading, failed) { openIdx = stageSectionIndex(panelKey) }

    val jumpIdx = stageSectionIndex(panelKey)
    val stageOpen = openIdx == jumpIdx
    val canJump = cardKey != "loading" && cardKey != "profile-error"

    val hintCount = if (cardKey == "unknown" || cardKey == "preparing" || cardKey == "profile-error") 1 else 0
    val stripCount =
        if (!pending && !sync.running && sync.lastError != null) 1 else 0
    // 折叠段在 LazyColumn 里的起始下标：0 页头 · 1 阶段卡 · 之后是提示条 + 各折叠段
    val sectionBase = 2 + hintCount + stripCount

    // 网页端正文没有字间距（CSS 默认 normal），M3 的 body* 自带 0.5/0.25 —— 整页归零。
    CompositionLocalProvider(LocalTextStyle provides LocalTextStyle.current.copy(letterSpacing = 0.sp)) {
        // 网页端这一页是 MainLayout 子路由：自始至终没有页头，`/exercise-guide` 还挂在
        // 「首页」的 extraPaths 上（进去后首页 tab 仍高亮）。离开方式 = 底栏切 tab / 系统返回键。
        BackHandler(onBack = onBack)

        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            // 网页端 `.exercise-guide{padding:0 0 var(--space-6)}` + `.main-content{padding:0}`：
            // 左右 0（卡片/提示条整幅贴边），底部 24。
            contentPadding = PaddingValues(start = 0.dp, end = 0.dp, top = 0.dp, bottom = 24.dp),
        ) {
            item { EgHeader() }
            item {
                CurrentStageCard(
                    card = card,
                    contextText = contextText,
                    canJump = canJump,
                    stageOpen = stageOpen,
                    onJump = {
                        if (stageOpen) {
                            openIdx = -1
                        } else {
                            openIdx = jumpIdx
                            // 网页端 `nextTick` 后滚到折叠区；这里滚到「那一段」的行首更准，
                            // 阶段卡收起后高度会变，滚到段首不会被吸顶遮住。
                            scope.launch { listState.animateScrollToItem(sectionBase + jumpIdx) }
                        }
                    },
                )
            }

            when (cardKey) {
                "unknown" -> item {
                    EgHint(
                        text = "尚未获取到孕周，下面先展示最保守的孕早期内容；补齐档案后会自动按孕周推荐。",
                        action = {
                            TextButton(onClick = onSettings, modifier = Modifier.heightIn(min = 48.dp)) {
                                Text("去设置孕周", fontSize = 13.sp)
                            }
                        },
                    )
                }
                "preparing" -> item {
                    EgHint(text = "当前处于备孕期，下面先展示可长期坚持的低强度内容；确认怀孕并设置孕周后会自动切换。")
                }
                "profile-error" -> item {
                    // 第 259 轮：按失败档位换一句话 + 换按钮的去处（令牌失效重试也没用，只能去设置页）
                    val kind = sync.failKind
                    EgHint(
                        text = failHintOf(
                            kind,
                            "孕期档案",
                            if (kind == FailKind.Rejected) sync.lastError else null,
                        ),
                        error = true,
                        action = {
                            if (kind == FailKind.Auth) {
                                TextButton(onClick = onSettings, modifier = Modifier.heightIn(min = 48.dp)) {
                                    Text("去设置页", fontSize = 13.sp)
                                }
                            } else {
                                TextButton(
                                    onClick = { app.sync.requestSync() },
                                    enabled = !sync.running,
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) {
                                    if (sync.running) {
                                        CircularProgressIndicator(
                                            Modifier.width(14.dp).height(14.dp),
                                            strokeWidth = 2.dp,
                                            color = ExColors.ErrorInk,
                                        )
                                        Spacer(Modifier.width(6.dp))
                                    }
                                    Text(if (sync.running) "读取中…" else "重新读取", fontSize = 13.sp)
                                }
                            }
                        },
                    )
                }
            }

            // 有档案但这次同步没过：数据还是上次取到的那份，别一声不响地拿旧孕周推荐
            if (!pending && !sync.running && sync.lastError != null) {
                item {
                    EgHint(
                        text = "这次没同步成功：${sync.lastError}。下面是上次取到的档案。",
                        error = true,
                        action = {
                            TextButton(
                                onClick = { app.sync.requestSync() },
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text("重试", fontSize = 13.sp) }
                        },
                    )
                }
            }

            itemsIndexed(guide.sections) { i, s ->
                EgAccordion(
                    s = s,
                    first = i == 0,
                    expanded = openIdx == i,
                    onToggle = { openIdx = if (openIdx == i) -1 else i },
                )
            }

            if (guide.footer.isNotEmpty()) {
                item {
                    // .eg-footer：margin-top 20 + border-top 1 + padding 20px 16px，12/20.4 居中
                    Column(Modifier.fillMaxWidth()) {
                        Spacer(Modifier.height(20.dp))
                        Box(Modifier.fillMaxWidth().height(1.dp).background(ExColors.Line))
                        Column(
                            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            guide.footer.forEach { line ->
                                Text(
                                    line,
                                    fontSize = 12.sp,
                                    lineHeight = 20.4.sp,
                                    color = ExColors.TextHint,
                                    modifier = Modifier.padding(vertical = 2.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 顶部渐变介绍条：primary-600 → primary-700，radius 14，padding 20/16，图标与文案 gap 16。 */
@Composable
private fun EgHeader() {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Brush.linearGradient(listOf(ExColors.Primary, ExColors.PrimaryDark)))
            .padding(horizontal = 16.dp, vertical = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 网页端 .eg-icon 是 36px 的行内 emoji，行高 1.6 ⇒ 57.6，整条高度由它撑起（97.6 = 57.6+40）
        // 装饰 emoji：`aria-hidden` 的等价物 —— 别让读屏念「体操人」。
        Text("🤸", fontSize = 36.sp, lineHeight = 57.6.sp, modifier = Modifier.clearAndSetSemantics { })
        Spacer(Modifier.width(16.dp))
        Column {
            Text("孕期运动指南", fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Text(
                "科学运动，助力顺产 · 根据孕周自动推荐",
                fontSize = 13.sp,
                lineHeight = 20.8.sp,
                color = ExColors.TitlePink,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
    }
}

/**
 * 当前阶段推荐卡（第 249 轮起是 9 态）：浅底 + 阶段色竖条（与记录页阶段标签同源）。
 * border-box：左 4 实色条 + 1px 边框 + padding 16/18 ⇒ 正文起点 x=22、y=17。
 *
 * 与网页端的差异：卡片标题行多了「当前阶段 · 孕 N 周 N 天」这一档上下文（网页端 `.stage-label`），
 * 「查看本阶段详细建议」是 48dp 触控的 TextButton（网页端 44px 按钮），箭头与展开态走 stateDescription。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CurrentStageCard(
    card: ExCard,
    contextText: String,
    canJump: Boolean,
    stageOpen: Boolean,
    onJump: () -> Unit,
) {
    val (bg, accent) = ExColors.stage(card.key)
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp)
            .height(IntrinsicSize.Min)
            .clip(shape)
            .background(bg)
            .border(1.dp, ExColors.Line, shape)
            // 注意：**不要**在这张卡上 mergeDescendants —— 里面还有「查看本阶段详细建议」按钮，
            // 整卡合并会把按钮吃掉，读屏就点不进折叠区了。卡片内各行各自成节点即可。
    ) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(accent))
        Column(Modifier.padding(start = 18.dp, end = 18.dp, top = 16.dp, bottom = 16.dp)) {
            Text(
                "当前阶段 · $contextText",
                fontSize = 11.sp,
                lineHeight = 17.6.sp,
                fontWeight = FontWeight.Bold,
                color = ExColors.TextHint,
                letterSpacing = 0.5.sp,
            )
            Text(
                card.name,
                fontSize = 17.sp,
                lineHeight = 22.1.sp,
                fontWeight = FontWeight.Bold,
                color = ExColors.Text,
                letterSpacing = (-0.17).sp,
                modifier = Modifier.padding(top = 4.dp, bottom = 6.dp),
            )
            Text(card.desc, fontSize = 13.sp, lineHeight = 20.8.sp, color = ExColors.TextSecondary)
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp, bottom = 10.dp)
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 7.dp),
            ) {
                // 网页端 🎯 是 aria-hidden 的 span，这里同样不念
                Text("🎯", fontSize = 12.5.sp, lineHeight = 18.75.sp, modifier = Modifier.clearAndSetSemantics { })
                Spacer(Modifier.width(4.dp))
                Text(card.goal, fontSize = 12.5.sp, lineHeight = 18.75.sp, color = ExColors.Text)
            }
            // 空 exercises 不渲染空标签组（网页端 v-if）
            if (card.exercises.isNotEmpty()) {
                FlowRow(
                    modifier = Modifier
                        .fillMaxWidth()
                        .semantics(mergeDescendants = true) {
                            contentDescription = "本阶段推荐运动：${card.exercises.joinToString("、")}"
                        },
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    card.exercises.forEach { ExTag(it, card.tagType) }
                }
            }
            // 加载中 / 读取失败不显示跳转按钮（网页端 canJumpToPanel）
            if (canJump) {
                TextButton(
                    onClick = onJump,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .semantics {
                            stateDescription = if (stageOpen) "本阶段详细建议已展开" else "本阶段详细建议已收起"
                        },
                ) {
                    Text(
                        if (stageOpen) "收起本阶段详细建议" else "查看本阶段详细建议",
                        fontSize = 13.sp,
                        color = ExColors.Primary,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Text(
                        if (stageOpen) "↑" else "↓",
                        fontSize = 13.sp,
                        color = ExColors.Primary,
                        modifier = Modifier.clearAndSetSemantics { },
                    )
                }
            }
        }
    }
}

/**
 * 阶段状态提示条（网页端 `.eg-hint`）：未设置 / 备孕 / 档案读取失败三档，
 * 失败档带 `role=alert`（这里用 liveRegion），并给「重新读取」按钮。
 */
@Composable
private fun EgHint(text: String, error: Boolean = false, action: (@Composable () -> Unit)? = null) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (error) Pj.c(0xFFFDF2F2) else Pj.c(0xFFF4F8FF))
            .border(1.dp, ExColors.Line, RoundedCornerShape(8.dp))
            .then(if (error) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            fontSize = 13.sp,
            lineHeight = 20.8.sp,
            color = if (error) ExColors.ErrorInk else ExColors.InfoInk,
            modifier = Modifier.weight(1f),
        )
        if (action != null) {
            Spacer(Modifier.width(6.dp))
            action()
        }
    }
}

/**
 * `n-collapse` 的一条。网页端**没有卡片外壳**：
 * 每条 `margin-top:16px; border-top:1px solid #f1ebf2`（首条没有），
 * header `padding:14px 4px`、15/24 700、箭头在标题左侧（18×18，margin-right 4），
 * 展开区 `padding:4px 0 16px`。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EgAccordion(s: ESect, first: Boolean, expanded: Boolean, onToggle: () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        if (!first) {
            Spacer(Modifier.height(16.dp))
            Box(Modifier.fillMaxWidth().height(1.dp).background(ExColors.Divider))
        }
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                // 读屏要能听出这是「可展开的一段」以及当前是展开还是收起（网页端 aria-expanded 的等价物）
                .semantics(mergeDescendants = true) {
                    role = Role.Button
                    stateDescription = if (expanded) "已展开" else "已收起"
                }
                .padding(horizontal = 4.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Chevron(expanded)
            Spacer(Modifier.width(4.dp))
            Text(
                s.title,
                fontSize = 15.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                color = ExColors.Text,
                modifier = Modifier.weight(1f),
            )
        }
        // 网页端 accordion 展开是带高度过渡的（.eg-accordion-body 的 max-height + transition），
        // 之前 App 是直接显隐，观感上一闪就出来。这里补一段 220ms 的高度动画。
        AnimatedVisibility(
            visible = expanded,
            enter = fadeIn(tween(180)) + expandVertically(tween(220)),
            exit = fadeOut(tween(120)) + shrinkVertically(tween(180)),
        ) {
            Column(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 16.dp)) {
                ExecBlocks(s.blocks)
            }
        }
    }
}

/** naive-ui 折叠头的箭头：18×18 的 chevron，展开时顺时针转 90°。 */
@Composable
private fun Chevron(expanded: Boolean) {
    val angle by animateFloatAsState(if (expanded) 90f else 0f, tween(180), label = "chevron")
    Canvas(Modifier.size(18.dp)) {
        rotate(angle) {
            val w = size.width
            val h = size.height
            val p = Path().apply {
                moveTo(w * 0.36f, h * 0.22f)
                lineTo(w * 0.66f, h * 0.5f)
                lineTo(w * 0.36f, h * 0.78f)
            }
            drawPath(
                p,
                ExColors.TextSecondary,
                style = Stroke(width = 1.7.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
        }
    }
}

@Composable
private fun ExecBlocks(blocks: List<EBlock>) {
    Column(Modifier.fillMaxWidth()) {
        blocks.forEach { ExecBlock(it) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ExecBlock(b: EBlock) {
    when (b) {
        is ETip -> EgTipBox(b)

        is ESteps -> {
            // 网页 step-grid：minmax(220px) 在手机宽度下就是单列；margin-top 10、gap 10
            Column(
                Modifier.fillMaxWidth().padding(top = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                b.items.forEach { st ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(Pj.c(0xFFF4F8FF), RoundedCornerShape(8.dp))
                            .border(1.dp, ExColors.Line, RoundedCornerShape(8.dp))
                            .padding(12.dp),
                    ) {
                        Text(st.title, fontSize = 14.sp, lineHeight = 22.4.sp, fontWeight = FontWeight.Bold, color = ExColors.InfoInk)
                        Column(Modifier.padding(top = 6.dp)) {
                            st.items.forEachIndexed { i, item ->
                                NumberedLine(i + 1, item, fontSize = 12.5.sp, lineHeight = 20.625.sp, gap = 2.dp)
                            }
                        }
                    }
                }
            }
        }

        is ECard -> EgCard(b)

        is EPhases -> {
            Column(
                Modifier.fillMaxWidth().padding(top = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                b.items.chunked(2).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        row.forEach { p ->
                            val (bg, accent) = ExColors.phase(p.tone)
                            Row(
                                Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(bg)
                                    .height(IntrinsicSize.Min),
                            ) {
                                Box(Modifier.width(3.dp).fillMaxHeight().background(accent))
                                Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 12.dp)) {
                                    Text(p.title, fontSize = 14.sp, lineHeight = 22.4.sp, fontWeight = FontWeight.Bold, color = ExColors.Text)
                                    Text(
                                        p.desc,
                                        fontSize = 12.sp,
                                        color = ExColors.TextSecondary,
                                        lineHeight = 18.sp,
                                        modifier = Modifier.padding(top = 4.dp),
                                    )
                                }
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        is ESignals -> FlowRow(
            modifier = Modifier
                .fillMaxWidth()
                // 网页端 role=list + aria-label：合并成一句话读，别把一串标签逐个念
                .semantics(mergeDescendants = true) {
                    contentDescription = "停止信号：${b.items.joinToString("、")}"
                },
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            b.items.forEach { ExTag(it, "error") }
        }

        is EForbids -> {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                b.items.chunked(2).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { f ->
                            Column(
                                Modifier
                                    .weight(1f)
                                    .background(Pj.c(0xFFFDF2F2), RoundedCornerShape(8.dp))
                                    .border(1.dp, ExColors.Line, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 12.dp, vertical = 10.dp)
                                    // 一项禁忌读成一句话：标题 + 说明（网页端 role=listitem + aria-label）
                                    .semantics(mergeDescendants = true) {
                                        contentDescription = "${f.title}：${f.desc}"
                                    },
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                // 装饰 emoji（aria-hidden 的等价物）：不念图标，只念标题与说明
                                Text(f.icon, fontSize = 24.sp, lineHeight = 38.4.sp, modifier = Modifier.clearAndSetSemantics { })
                                Text(
                                    f.title,
                                    fontSize = 13.sp,
                                    lineHeight = 20.8.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = ExColors.ErrorInk,
                                )
                                Text(
                                    f.desc,
                                    fontSize = 11.5.sp,
                                    color = ExColors.TextHint,
                                    lineHeight = 18.4.sp,
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        // 网页端这两行是 inline style 的 `font-weight:600` 小标题：
        //   ① 「出现以下症状…」带 --error-ink ⇒ 红字、无上边距、下 8；
        //   ② 「需要完全卧床…」没写 color ⇒ 跟着正文 --text-secondary，上 16 下 8。
        is ESubtitle -> {
            val danger = b.tone == "danger"
            Text(
                b.text,
                fontSize = 14.sp,
                lineHeight = 22.4.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (danger) ExColors.ErrorInk else ExColors.TextSecondary,
                modifier = Modifier.padding(top = if (danger) 0.dp else 16.dp, bottom = 8.dp),
            )
        }

        is EPara -> MdText(
            b.text,
            fontSize = 13.5.sp,
            color = ExColors.TextSecondary,
            lineHeight = 22.275.sp,
        )

        // 只出现在卡片里（`.card-steps`）：padding-left 20、13/22.1、li 间距 3
        is EBullets -> Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            b.items.forEach { item ->
                Row(Modifier.fillMaxWidth().padding(bottom = 3.dp)) {
                    Box(Modifier.width(20.dp), contentAlignment = Alignment.TopStart) {
                        Text("•", fontSize = 13.sp, lineHeight = 22.1.sp, color = ExColors.TextSecondary)
                    }
                    MdText(item, 13.sp, ExColors.TextSecondary, lineHeight = 22.1.sp)
                }
            }
        }

        is EOList -> Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            b.items.forEachIndexed { i, item ->
                NumberedLine(i + 1, item, fontSize = 13.sp, lineHeight = 22.1.sp, gap = 3.dp)
            }
        }

        is ESect -> {
            // 目前没有嵌套折叠，留个兜底
            Text(b.title, lineHeight = 22.4.sp, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = ExColors.Text)
        }
    }
}

/** 网页 ol 列表：数字 + 文本；数字占 18（= `padding-left:18px` 的悬挂缩进）。 */
@Composable
private fun NumberedLine(
    no: Int,
    text: String,
    fontSize: androidx.compose.ui.unit.TextUnit = 12.5.sp,
    lineHeight: androidx.compose.ui.unit.TextUnit = 20.625.sp,
    gap: androidx.compose.ui.unit.Dp = 2.dp,
) {
    Row(Modifier.fillMaxWidth().padding(bottom = gap)) {
        Text(
            "$no.",
            fontSize = fontSize,
            lineHeight = lineHeight,
            color = ExColors.TextSecondary,
            modifier = Modifier.width(18.dp),
        )
        MdText(text, fontSize, ExColors.TextSecondary, lineHeight = lineHeight)
    }
}

/** `.eg-tip`：整幅宽、radius 8、padding 10/14、左 3 色条、13.5/20.925。 */
@Composable
private fun EgTipBox(t: ETip) {
    val (bg, bar, ink) = ExColors.tip(t.tone)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 10.dp)
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(8.dp))
            .background(bg),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(bar))
        MdText(
            t.text,
            fontSize = 13.5.sp,
            color = ink,
            lineHeight = 20.925.sp,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
        )
    }
}

/** `.eg-card`：整幅宽、radius 12、padding 14/16、margin 10/0、1px #efe7ef。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EgCard(c: ECard) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 10.dp)
            .background(ExColors.Card, RoundedCornerShape(12.dp))
            .border(1.dp, ExColors.Line, RoundedCornerShape(12.dp))
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        if (c.title.isNotBlank()) {
            FlowRow(
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    c.title,
                    fontSize = 14.sp,
                    lineHeight = 22.4.sp,
                    fontWeight = FontWeight.Bold,
                    color = ExColors.TextSecondary,
                )
                c.tags.forEach { ExTag(it.text, it.type, tiny = true) }
            }
        }
        ExecBlocks(c.blocks)
    }
}

/**
 * naive-ui 的 `n-tag`（不是 antd 那种描边标签）：
 * small = 高 22 / padding 0 7.33 / 12px 500 / radius 8；tiny = 高 16 / padding 0 7。
 * 底色 = 类型色 ×（warning .12 / info .10 / success .10 / error .08），文字 = 类型色。
 */
@Composable
private fun ExTag(text: String, type: String, tiny: Boolean = false) {
    val (bg, ink) = when (type) {
        "info" -> ExColors.InfoMain.copy(alpha = 0.10f) to ExColors.InfoMain
        "success" -> ExColors.SuccessMain.copy(alpha = 0.10f) to ExColors.SuccessMain
        "warning" -> ExColors.WarningMain.copy(alpha = 0.12f) to ExColors.WarningMain
        "error" -> ExColors.ErrorMain.copy(alpha = 0.08f) to ExColors.ErrorMain
        else -> ExColors.DefaultTagBg to ExColors.TextSecondary
    }
    Box(
        Modifier
            .height(if (tiny) 16.dp else 22.dp)
            .background(bg, RoundedCornerShape(8.dp))
            .padding(horizontal = if (tiny) 7.dp else 7.33.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, fontSize = 12.sp, lineHeight = 12.sp, fontWeight = FontWeight.Medium, color = ink)
    }
}
