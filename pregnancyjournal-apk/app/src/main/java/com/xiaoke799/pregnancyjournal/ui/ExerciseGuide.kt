package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import org.json.JSONArray
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 孕期运动指南（ExerciseGuideView.vue）的静态内容 + 渲染。
//
// 文案不手抄：tools/exercise-guide-extract.js 直接解析 Vue 模板，
// 生成 app/src/main/assets/exercise_guide.json（10 段折叠 / 93 块）。
// 这里只负责按网页端的块样式画出来，并按孕周选「当前阶段」。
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
                "steps" -> ESteps((0 until (o.optJSONArray("items")?.length() ?: 0)).map { k ->
                    val it = o.optJSONArray("items")!!.optJSONObject(k)
                    EStep(it.optString("title"), strList(it.optJSONArray("items")))
                })
                "card" -> ECard(
                    title = o.optString("title"),
                    tags = (0 until (o.optJSONArray("tags")?.length() ?: 0)).map { k ->
                        val t = o.optJSONArray("tags")!!.optJSONObject(k)
                        ETag(t.optString("text"), t.optString("type", "default"))
                    },
                    blocks = blocks(o.optJSONArray("blocks")),
                )
                "phases" -> EPhases((0 until (o.optJSONArray("items")?.length() ?: 0)).map { k ->
                    val it = o.optJSONArray("items")!!.optJSONObject(k)
                    EPhase(it.optString("tone", "blue"), it.optString("title"), it.optString("desc"))
                })
                "signals" -> ESignals(strList(o.optJSONArray("items")))
                "forbid" -> EForbids((0 until (o.optJSONArray("items")?.length() ?: 0)).map { k ->
                    val it = o.optJSONArray("items")!!.optJSONObject(k)
                    EForbid(it.optString("icon"), it.optString("title"), it.optString("desc"))
                })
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

// ─────────────────────────── 阶段 ───────────────────────────

/** 与 ExerciseGuideView.vue 的 stageKey / currentStage 同一口径。 */
internal data class ExStage(
    val key: String,
    val name: String,
    val desc: String,
    val goal: String,
    val exercises: List<String>,
    val tagType: String,
)

internal fun exStageOf(weeks: Int, known: Boolean): ExStage {
    // unknown（未设置孕周）→ early；nursing（已过预产期）/ 足月 → prepartum
    if (!known) return EX_EARLY
    return when {
        weeks >= 37 -> EX_PREPARTUM
        weeks >= 28 -> EX_LATE
        weeks >= 14 -> EX_MID
        else -> EX_EARLY
    }
}

private val EX_EARLY = ExStage(
    key = "early",
    name = "孕早期（1~3月）",
    desc = "以缓慢为主，打好基础",
    goal = "本阶段目标：每周 3~5 次、每次 15~30 分钟，先把习惯建立起来",
    exercises = listOf("缓慢散步", "温和孕妇瑜伽", "凯格尔", "踝泵抬腿", "运动胎教"),
    tagType = "warning",
)

private val EX_MID = ExStage(
    key = "mid",
    name = "孕中期（4~7月）",
    desc = "胎儿稳定，运动黄金期",
    goal = "本阶段目标：每周累计 150 分钟中等强度，约每天 30 分钟、每周 5 天",
    exercises = listOf("游泳", "散步", "普拉提", "有氧操", "瑜伽"),
    tagType = "info",
)

private val EX_LATE = ExStage(
    key = "late",
    name = "孕晚期（8~9月+）",
    desc = "减轻水肿，锻炼盆底，备战分娩",
    goal = "本阶段目标：每周 3~5 次、每次 20~30 分钟，以\"不疲劳\"为上限",
    exercises = listOf("普拉提", "凯格尔", "散步", "提肛练习"),
    tagType = "error",
)

private val EX_PREPARTUM = ExStage(
    key = "prepartum",
    name = "临产前（足月 · 孕10月）",
    desc = "帮助入盆，储备体力，迎接分娩",
    goal = "本阶段目标：在医生建议下坚持适量运动促进入盆，外出全程有人陪同",
    exercises = listOf("爬楼梯", "散步", "孕妇瑜伽", "呼吸法练习", "分娩球操"),
    tagType = "success",
)

private fun stageSectionIndex(sections: List<ESect>, key: String): Int {
    val marker = when (key) {
        "mid" -> "孕中期"
        "late" -> "孕晚期"
        "prepartum" -> "临产前"
        else -> "孕早期"
    }
    return sections.indexOfFirst { it.title.contains(marker) }
}

// ─────────────────────────── 色板 ───────────────────────────

private object ExColors {
    val Primary: Color get() = Pj.c(0xFFA83468)
    val PrimaryDark: Color get() = Pj.c(0xFF862952)
    val TitlePink: Color get() = Pj.c(0xFFFFE1EE)
    val Text: Color get() = Pj.c(0xFF334155)
    val TextSecondary: Color get() = Pj.c(0xFF64748B)
    val TextHint: Color get() = Pj.c(0xFF94A3B8)
    val Line: Color get() = Pj.c(0xFFE2E8F0)
    // 白卡底：走换算层（深色下 0xFFFFFF 在 DARK_OVERRIDE 里落到 #1a1730）
    val Card: Color get() = Pj.c(0xFFFFFF)

    val InfoInk: Color get() = Pj.c(0xFF17709B)
    val SuccessInk: Color get() = Pj.c(0xFF3F7F42)
    val WarningInk: Color get() = Pj.c(0xFF7D4F0D)
    val ErrorInk: Color get() = Pj.c(0xFFB32D2D)

    fun stage(key: String): Pair<Color, Color> = when (key) {
        "early" -> Pj.c(0xFFFFF5E8) to Pj.c(0xFFF29E51)
        "mid" -> Pj.c(0xFFE8F5FC) to Pj.c(0xFF4FB6E8)
        "late" -> Pj.c(0xFFFDE7ED) to Pj.c(0xFFEC5D8A)
        else -> Pj.c(0xFFEBF7ED) to Pj.c(0xFF5BBE70)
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

@Composable
fun ExerciseGuideScreen(app: AppContainer, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val guide = remember { ExerciseGuideData.load(ctx) }
    val g = remember { app.repo.gestation() }
    val stage = remember(g) { exStageOf(g.weeks, g.known) }
    val defaultIdx = remember(stage.key) { stageSectionIndex(guide.sections, stage.key) }
    var openIdx by remember(stage.key) { mutableIntStateOf(defaultIdx) }

    Column(Modifier.fillMaxSize()) {
        BackTopBar("运动指南", onBack)

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 24.dp),
        ) {
            item { EgHeader() }
            item { CurrentStageCard(stage) }

            itemsIndexed(guide.sections) { i, s ->
                EgAccordion(
                    s = s,
                    expanded = openIdx == i,
                    onToggle = { openIdx = if (openIdx == i) -1 else i },
                )
            }

            if (guide.footer.isNotEmpty()) {
                item {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .padding(top = 20.dp, bottom = 8.dp)
                            .padding(horizontal = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        guide.footer.forEach { line ->
                            Text(
                                line,
                                fontSize = 12.sp,
                                color = ExColors.TextHint,
                                lineHeight = 20.sp,
                                modifier = Modifier.padding(vertical = 2.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

/** 顶部渐变介绍条：primary-600 → primary-700，圆角 + 阴影。 */
@Composable
private fun EgHeader() {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp)
            .background(
                Brush.linearGradient(listOf(ExColors.Primary, ExColors.PrimaryDark)),
                RoundedCornerShape(16.dp),
            )
            .padding(horizontal = 16.dp, vertical = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("🤸", fontSize = 36.sp)
        Spacer(Modifier.width(14.dp))
        Column {
            Text("孕期运动指南", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Text(
                "科学运动，助力顺产 · 根据孕周自动推荐",
                fontSize = 13.sp,
                color = ExColors.TitlePink,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
    }
}

/** 当前阶段推荐卡：浅底 + 阶段色竖条（与记录页阶段标签同源）。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CurrentStageCard(stage: ExStage) {
    val (bg, accent) = ExColors.stage(stage.key)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp)
            .height(IntrinsicSize.Min)
            .background(bg, RoundedCornerShape(12.dp))
            .border(1.dp, ExColors.Line, RoundedCornerShape(12.dp)),
    ) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(accent))
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 16.dp)) {
            Text(
                "当前阶段",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = ExColors.TextHint,
                letterSpacing = 0.5.sp,
            )
            Text(
                stage.name,
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = ExColors.Text,
                modifier = Modifier.padding(top = 4.dp, bottom = 6.dp),
            )
            Text(stage.desc, fontSize = 13.sp, color = ExColors.TextSecondary)
            Text(
                "🎯 ${stage.goal}",
                fontSize = 12.5.sp,
                color = ExColors.Text,
                lineHeight = 19.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp, bottom = 10.dp)
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(6.dp))
                    .padding(horizontal = 10.dp, vertical = 7.dp),
            )
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                stage.exercises.forEach { TagPill(it, stage.tagType) }
            }
        }
    }
}

@Composable
private fun EgAccordion(s: ESect, expanded: Boolean, onToggle: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .background(ExColors.Card, RoundedCornerShape(12.dp))
            .border(1.dp, Pj.c(0xFFF1F1F1), RoundedCornerShape(12.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                .padding(horizontal = 14.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                s.title,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = ExColors.Text,
                modifier = Modifier.weight(1f),
            )
            Text(if (expanded) "▲" else "▼", fontSize = 11.sp, color = ExColors.TextHint)
        }
        // 网页端 accordion 展开是带高度过渡的（.eg-accordion-body 的 max-height + transition），
        // 之前 App 是直接显隐，观感上一闪就出来。这里补一段 220ms 的高度动画。
        AnimatedVisibility(
            visible = expanded,
            enter = fadeIn(tween(180)) + expandVertically(tween(220)),
            exit = fadeOut(tween(120)) + shrinkVertically(tween(180)),
        ) {
            Column(Modifier.padding(horizontal = 14.dp)) {
                ExecBlocks(s.blocks)
                Spacer(Modifier.height(12.dp))
            }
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
            // 网页 step-grid：minmax(220px) 在手机宽度下就是单列
            Column(Modifier.fillMaxWidth().padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                b.items.forEach { st ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(Pj.c(0xFFF4F8FF), RoundedCornerShape(6.dp))
                            .border(1.dp, ExColors.Line, RoundedCornerShape(6.dp))
                            .padding(12.dp),
                    ) {
                        Text(st.title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = ExColors.InfoInk)
                        Column(Modifier.padding(top = 6.dp)) {
                            st.items.forEachIndexed { i, item ->
                                NumberedLine(i + 1, item)
                            }
                        }
                    }
                }
            }
        }

        is ECard -> EgCard(b)

        is EPhases -> {
            Column(Modifier.fillMaxWidth().padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                b.items.chunked(2).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        row.forEach { p ->
                            val (bg, accent) = ExColors.phase(p.tone)
                            Row(
                                Modifier
                                    .weight(1f)
                                    .background(bg, RoundedCornerShape(12.dp))
                                    .height(IntrinsicSize.Min),
                            ) {
                                Box(Modifier.width(3.dp).fillMaxHeight().background(accent))
                                Column(Modifier.padding(start = 11.dp, end = 11.dp, top = 12.dp, bottom = 12.dp)) {
                                    Text(p.title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = ExColors.Text)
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
            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            b.items.forEach { TagPill(it, "error") }
        }

        is EForbids -> {
            Column(Modifier.fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                b.items.chunked(2).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { f ->
                            Column(
                                Modifier
                                    .weight(1f)
                                    .background(Pj.c(0xFFFDF2F2), RoundedCornerShape(6.dp))
                                    .border(1.dp, ExColors.Line, RoundedCornerShape(6.dp))
                                    .padding(horizontal = 10.dp, vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Text(f.icon, fontSize = 24.sp)
                                Text(
                                    f.title,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = ExColors.ErrorInk,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                                Text(
                                    f.desc,
                                    fontSize = 11.5.sp,
                                    color = ExColors.TextHint,
                                    lineHeight = 17.sp,
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        is ESubtitle -> Text(
            b.text,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (b.tone == "danger") ExColors.ErrorInk else ExColors.Text,
            modifier = Modifier.padding(top = 10.dp, bottom = 8.dp),
        )

        is EPara -> MdText(
            b.text,
            fontSize = 13.5.sp,
            color = ExColors.TextSecondary,
            lineHeight = 22.sp,
            modifier = Modifier.padding(vertical = 3.dp),
        )

        is EBullets -> Column(Modifier.fillMaxWidth().padding(top = 6.dp)) {
            b.items.forEach { item ->
                Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                    Text("•", fontSize = 13.sp, color = ExColors.TextSecondary, modifier = Modifier.padding(end = 8.dp))
                    MdText(item, 13.sp, ExColors.TextSecondary, lineHeight = 22.sp)
                }
            }
        }

        is EOList -> Column(Modifier.fillMaxWidth().padding(top = 6.dp)) {
            b.items.forEachIndexed { i, item -> NumberedLine(i + 1, item) }
        }

        is ESect -> {
            // 目前没有嵌套折叠，留个兜底
            Text(b.title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = ExColors.Text)
        }
    }
}

/** 网页 ord 列表：数字 + 文本，行距 1.65。 */
@Composable
private fun NumberedLine(no: Int, text: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(
            "$no.",
            fontSize = 12.5.sp,
            color = ExColors.TextSecondary,
            modifier = Modifier.width(20.dp),
        )
        MdText(text, 12.5.sp, ExColors.TextSecondary, lineHeight = 20.sp)
    }
}

@Composable
private fun EgTipBox(t: ETip) {
    val (bg, bar, ink) = ExColors.tip(t.tone)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 5.dp)
            .height(IntrinsicSize.Min)
            .background(bg, RoundedCornerShape(6.dp)),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(bar))
        MdText(
            t.text,
            fontSize = 13.5.sp,
            color = ink,
            lineHeight = 21.sp,
            modifier = Modifier.padding(horizontal = 11.dp, vertical = 9.dp),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EgCard(c: ECard) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 5.dp)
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
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = ExColors.Text,
                )
                c.tags.forEach { TagPill(it.text, it.type) }
            }
        }
        ExecBlocks(c.blocks)
    }
}
