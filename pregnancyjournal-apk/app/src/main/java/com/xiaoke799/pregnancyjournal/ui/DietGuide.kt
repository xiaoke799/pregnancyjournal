package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 饮食指南（孕期食谱 / 婴儿喂养）的静态内容。
//
// 内容不手抄：tools/diet-guide-extract.js 直接解析网页端 DietView.vue 的模板，
// 生成 app/src/main/assets/diet_guide.json。Vue 改了重跑脚本即可，
// 这里只负责把同样的块类型画成和网页端同构的样子。
// ═══════════════════════════════════════════════════════════════════════════

sealed interface GBlock
data class GSectionBlock(val title: String, val blocks: List<GBlock>) : GBlock
data class GTip(val tone: String, val text: String) : GBlock
data class GSubtitle(val text: String) : GBlock
data class GNutrients(val items: List<Pair<String, String>>) : GBlock
data class GTable(val head: List<String>, val rows: List<List<String>>) : GBlock
data class GRecipe(
    val emoji: String,
    val name: String,
    val tag: String,
    val tagType: String,
    val desc: String,
    val ingredients: String,
)
data class GRecipes(val items: List<GRecipe>) : GBlock
data class GBullets(val items: List<String>) : GBlock
data class GCol(val tone: String, val title: String, val items: List<String>)
data class GTwoCol(val cols: List<GCol>) : GBlock
data class GPosCard(val title: String, val desc: String)
data class GPosCards(val items: List<GPosCard>) : GBlock
data class GPara(val text: String) : GBlock
data class GBoostCat(val key: String, val label: String, val blocks: List<GBlock>)
data class GBoost(val cats: List<GBoostCat>) : GBlock

data class Guide(val pregnancy: List<GSectionBlock>, val baby: List<GSectionBlock>, val boost: GBoost?)

object DietGuideData {

    @Volatile private var cache: Guide? = null

    /** 从 assets 读一次就记住：这块内容是静态的，进页面不该反复解析 19KB JSON。 */
    fun load(ctx: android.content.Context): Guide {
        cache?.let { return it }
        val raw = runCatching {
            ctx.assets.open("diet_guide.json").bufferedReader().use { it.readText() }
        }.getOrNull().orEmpty()
        val g = parse(raw)
        cache = g
        return g
    }

    fun parse(raw: String): Guide {
        if (raw.isBlank()) return Guide(emptyList(), emptyList(), null)
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return Guide(emptyList(), emptyList(), null)
        val boostArr = o.optJSONArray("boost")
        val boost = boostArr?.let { arr ->
            GBoost((0 until arr.length()).map { i ->
                val c = arr.optJSONObject(i)
                GBoostCat(
                    key = c.optString("key"),
                    label = c.optString("label"),
                    blocks = blocks(c.optJSONArray("blocks")),
                )
            })
        }
        return Guide(
            pregnancy = sections(o.optJSONArray("pregnancy")),
            baby = sections(o.optJSONArray("baby")),
            boost = boost,
        )
    }

    private fun sections(arr: JSONArray?): List<GSectionBlock> {
        if (arr == null) return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            GSectionBlock(o.optString("title"), blocks(o.optJSONArray("blocks")))
        }
    }

    private fun blocks(arr: JSONArray?): List<GBlock> {
        if (arr == null) return emptyList()
        val out = mutableListOf<GBlock>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out += when (o.optString("t")) {
                "section" -> GSectionBlock(o.optString("title"), blocks(o.optJSONArray("blocks")))
                "tip" -> GTip(o.optString("tone", "info"), o.optString("text"))
                "subtitle" -> GSubtitle(o.optString("text"))
                "nutrients" -> GNutrients(strPairs(o.optJSONArray("items")))
                "table" -> GTable(
                    head = strList(o.optJSONArray("head")),
                    rows = (0 until (o.optJSONArray("rows")?.length() ?: 0)).map { r ->
                        strList(o.optJSONArray("rows")?.optJSONArray(r))
                    },
                )
                "recipes" -> GRecipes((0 until (o.optJSONArray("items")?.length() ?: 0)).map { r ->
                    val it = o.optJSONArray("items")!!.optJSONObject(r)
                    GRecipe(
                        emoji = it.optString("emoji"),
                        name = it.optString("name"),
                        tag = it.optString("tag"),
                        tagType = it.optString("tagType", "default"),
                        desc = it.optString("desc"),
                        ingredients = it.optString("ingredients"),
                    )
                })
                "bullets" -> GBullets(strList(o.optJSONArray("items")))
                "twocol" -> GTwoCol((0 until (o.optJSONArray("cols")?.length() ?: 0)).map { c ->
                    val it = o.optJSONArray("cols")!!.optJSONObject(c)
                    GCol(it.optString("tone", "pink"), it.optString("title"), strList(it.optJSONArray("items")))
                })
                "poscards" -> GPosCards((0 until (o.optJSONArray("items")?.length() ?: 0)).map { p ->
                    val it = o.optJSONArray("items")!!.optJSONObject(p)
                    GPosCard(it.optString("title"), it.optString("desc"))
                })
                "para" -> GPara(o.optString("text"))
                else -> continue
            }
        }
        return out
    }

    private fun strList(a: JSONArray?): List<String> =
        if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }

    private fun strPairs(a: JSONArray?): List<Pair<String, String>> =
        if (a == null) emptyList() else (0 until a.length()).map {
            val o = a.optJSONObject(it)
            o.optString("k") to o.optString("v")
        }
}

// ─────────────────────────── 样式（对齐 DietView.vue 的色板） ───────────────────────────

internal object DietColors {
    val PrimaryPink: Color get() = Pj.c(0xFFC44680)
    val ComboPink: Color get() = Pj.c(0xFFF8A4C8)
    val TextMain: Color get() = Pj.c(0xFF1E293B)
    val TextSecondary: Color get() = Pj.c(0xFF64748B)
    val TextHint: Color get() = Pj.c(0xFF94A3B8)
    val Line: Color get() = Pj.c(0xFFE2E8F0)
    val LineSoft: Color get() = Pj.c(0xFFF1F5F9)
    val BgSoft: Color get() = Pj.c(0xFFF8FAFC)
    val Cyan: Color get() = Pj.c(0xFF4FC3F7)
}

private fun tipStyle(tone: String): Triple<Color, Color, Color> = when (tone) {
    "pink" -> Triple(Pj.c(0xFFFEF3F0), Pj.c(0xFFEC4899), Pj.c(0xFF9D174D))
    "green" -> Triple(Pj.c(0xFFF0FDF4), Pj.c(0xFF22C55E), Pj.c(0xFF166534))
    "yellow" -> Triple(Pj.c(0xFFFFFBEB), Pj.c(0xFFEAB308), Pj.c(0xFF854D0E))
    "blue" -> Triple(Pj.c(0xFFEFF6FF), Pj.c(0xFF3B82F6), Pj.c(0xFF1E40AF))
    "warn" -> Triple(Pj.c(0xFFFFF7ED), Pj.c(0xFFF97316), Pj.c(0xFF9A3412))
    "red" -> Triple(Pj.c(0xFFFEF2F2), Pj.c(0xFFEF4444), Pj.c(0xFF991B1B))
    else -> Triple(Pj.c(0xFFF8FAFC), Pj.c(0xFF64748B), Pj.c(0xFF334155))
}

private fun colStyle(tone: String): Pair<Color, Color> = when (tone) {
    "blue" -> Pj.c(0xFFEFF6FF) to Pj.c(0xFF3B82F6)
    "green" -> Pj.c(0xFFF0FDF4) to Pj.c(0xFF22C55E)
    "red" -> Pj.c(0xFFFEF2F2) to Pj.c(0xFFEF4444)
    else -> Pj.c(0xFFFEF3F0) to Pj.c(0xFFEC4899)
}

/** `**粗体**` 是抽取脚本从 `<strong>` 转过来的；这里还原成 AnnotatedString。 */
@Composable
internal fun MdText(
    text: String,
    fontSize: androidx.compose.ui.unit.TextUnit,
    color: Color,
    lineHeight: androidx.compose.ui.unit.TextUnit = (fontSize.value * 1.55f).sp,
    weight: FontWeight = FontWeight.Normal,
    modifier: Modifier = Modifier,
) {
    val ann = remember(text, color, weight) {
        buildAnnotatedString {
            val parts = text.split("**")
            parts.forEachIndexed { i, p ->
                if (p.isEmpty()) return@forEachIndexed
                if (i % 2 == 1) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(p) }
                else append(p)
            }
        }
    }
    Text(
        ann,
        fontSize = fontSize,
        color = color,
        lineHeight = lineHeight,
        fontWeight = weight,
        modifier = modifier,
    )
}

// ─────────────────────────── 块渲染 ───────────────────────────

@Composable
fun GuideBlocks(blocks: List<GBlock>) {
    Column(Modifier.fillMaxWidth()) {
        blocks.forEach { b -> GuideBlock(b) }
    }
}

@Composable
private fun GuideBlock(b: GBlock) {
    when (b) {
        is GTip -> {
            val (bg, bar, ink) = tipStyle(b.tone)
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 5.dp)
                    .height(IntrinsicSize.Min)
                    .background(bg, RoundedCornerShape(8.dp)),
            ) {
                // 左侧 3dp 色条：高度撑满整条提示，和网页端的 border-left 一样
                Box(
                    Modifier
                        .width(3.dp)
                        .fillMaxHeight()
                        .background(bar),
                )
                MdText(b.text, 13.5.sp, ink, modifier = Modifier.padding(horizontal = 11.dp, vertical = 10.dp))
            }
        }

        is GSubtitle -> Text(
            b.text,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            color = Pj.c(0xFF334155),
            modifier = Modifier.padding(top = 18.dp, bottom = 8.dp),
        )

        is GNutrients -> {
            // 手机端网页就是两列（media max-width:600 → repeat(2,1fr)）
            Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                b.items.chunked(2).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { (k, v) ->
                            Column(
                                Modifier
                                    .weight(1f)
                                    .padding(vertical = 4.dp)
                                    .background(DietColors.BgSoft, RoundedCornerShape(8.dp))
                                    .border(1.dp, DietColors.Line, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Text(k, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF334155))
                                Text(v, fontSize = 11.5.sp, color = DietColors.TextHint, lineHeight = 16.sp)
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        is GTable -> FoodTable(b)

        is GRecipes -> {
            // 手机端 recipe-grid 是单列
            Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                b.items.forEach { r -> RecipeCard(r) }
            }
        }

        is GBullets -> Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            b.items.forEach { item ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(vertical = 6.dp),
                ) {
                    Text("•", color = Pj.c(0xFF3B82F6), fontWeight = FontWeight.Bold, fontSize = 13.5.sp, modifier = Modifier.padding(end = 8.dp))
                    MdText(item, 13.5.sp, Pj.c(0xFF475569))
                }
            }
        }

        is GTwoCol -> Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            b.cols.forEach { col ->
                val (bg, bar) = colStyle(col.tone)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min)
                        .background(bg, RoundedCornerShape(8.dp)),
                ) {
                    Box(Modifier.width(3.dp).fillMaxHeight().background(bar))
                    Column(Modifier.padding(start = 11.dp, end = 14.dp, top = 12.dp, bottom = 12.dp)) {
                        Text(col.title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = bar, modifier = Modifier.padding(bottom = 6.dp))
                        col.items.forEach { it2 ->
                            Row(Modifier.padding(vertical = 2.dp)) {
                                Text("•", color = bar, fontSize = 13.sp, modifier = Modifier.padding(end = 6.dp))
                                MdText(it2, 13.sp, Pj.c(0xFF475569))
                            }
                        }
                    }
                }
            }
        }

        is GPosCards -> Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            b.items.forEach { p ->
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(Pj.c(0xFFEFF6FF), RoundedCornerShape(10.dp))
                        .border(1.dp, Pj.c(0xFFBFDBFE), RoundedCornerShape(10.dp))
                        .padding(14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(p.title, fontSize = 13.5.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF1D4ED8))
                    Text(p.desc, fontSize = 12.sp, color = DietColors.TextSecondary, lineHeight = 18.sp, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }

        is GPara -> Text(
            b.text,
            fontSize = 13.sp,
            color = Pj.c(0xFF888888),
            lineHeight = 20.sp,
            modifier = Modifier.padding(vertical = 6.dp),
        )

        is GSectionBlock -> NestedSection(b)
        is GBoost -> Unit // 由催奶区块的 chips 驱动，单独渲染
    }
}

/** 抽出脚本里没有现成高度；色条高度跟着内容走：这里用 Row + IntrinsicSize.Min。 */

@Composable
private fun FoodTable(t: GTable) {
    val isThree = t.head.size >= 3
    val cols = if (isThree) t.head.indices.filter { it != 2 } else t.head.indices.toList()

    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(DietColors.LineSoft, RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp))
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            cols.forEachIndexed { i, c ->
                Text(
                    t.head.getOrElse(c) { "" },
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(0xFF475569),
                    modifier = Modifier.weight(if (i == 0) 0.8f else 1.4f),
                )
            }
        }
        t.rows.forEach { row ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                cols.forEachIndexed { i, c ->
                    val cell = row.getOrElse(c) { "" }
                    Text(
                        cell,
                        fontSize = if (i == 0) 13.sp else 12.5.sp,
                        fontWeight = if (i == 0) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (i == 0) Pj.c(0xFF334155) else DietColors.TextSecondary,
                        lineHeight = 18.sp,
                        modifier = Modifier.weight(if (i == 0) 0.8f else 1.4f),
                    )
                }
            }
            Box(Modifier.height(1.dp).fillMaxWidth().background(Pj.c(0xFFF8FAFC)))
        }
    }
}

@Composable
private fun RecipeCard(r: GRecipe) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(Pj.c(0xFFFAFAFA), RoundedCornerShape(10.dp))
            .border(1.dp, Pj.c(0xFFEEEEEE), RoundedCornerShape(10.dp))
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (r.emoji.isBlank()) r.name else "${r.emoji} ${r.name}",
                fontSize = 14.5.sp,
                fontWeight = FontWeight.Bold,
                color = DietColors.TextMain,
                modifier = Modifier.weight(1f),
            )
            if (r.tag.isNotBlank()) TagPill(r.tag, r.tagType)
        }
        if (r.ingredients.isNotBlank()) {
            Text(
                r.ingredients,
                fontSize = 11.5.sp,
                color = DietColors.TextHint,
                lineHeight = 16.sp,
                modifier = Modifier.padding(top = 3.dp),
            )
        }
        if (r.desc.isNotBlank()) {
            Text(
                r.desc,
                fontSize = 12.5.sp,
                color = DietColors.TextSecondary,
                lineHeight = 19.sp,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
}

/** naive-ui 的 n-tag size=tiny：info 蓝 / success 绿 / warning 橙 / error 红 / default 灰 */
@Composable
internal fun TagPill(text: String, type: String) {
    val (bg, ink, line) = when (type) {
        "info" -> Triple(Pj.c(0xFFE8F4FF), Pj.c(0xFF0369A1), Pj.c(0xFFBAE0FF))
        "success" -> Triple(Pj.c(0xFFF6FFED), Pj.c(0xFF389E0D), Pj.c(0xFFB7EB8F))
        "warning" -> Triple(Pj.c(0xFFFFF7E6), Pj.c(0xFFD46B08), Pj.c(0xFFFFD591))
        "error" -> Triple(Pj.c(0xFFFFF2F0), Pj.c(0xFFCF1322), Pj.c(0xFFFFCCC7))
        else -> Triple(Pj.c(0xFFF5F5F5), Pj.c(0xFF666666), Pj.c(0xFFE0E0E0))
    }
    Text(
        text,
        fontSize = 11.sp,
        color = ink,
        modifier = Modifier
            .background(bg, RoundedCornerShape(10.dp))
            .border(1.dp, line, RoundedCornerShape(10.dp))
            .padding(horizontal = 8.dp, vertical = 1.dp),
    )
}

/** 月子餐里嵌套的 n-collapse-item：默认收起，点标题展开（网页同款两层折叠）。 */
@Composable
private fun NestedSection(s: GSectionBlock) {
    var open by remember(s.title) { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .background(Pj.c(0xFFFCFCFD), RoundedCornerShape(10.dp))
            .border(1.dp, DietColors.Line, RoundedCornerShape(10.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { open = !open }
                .padding(horizontal = 12.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                s.title,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(0xFF334155),
                modifier = Modifier.weight(1f),
            )
            Text(if (open) "▲" else "▼", fontSize = 10.sp, color = DietColors.TextHint)
        }
        if (open) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                GuideBlocks(s.blocks)
            }
            Spacer(Modifier.height(10.dp))
        }
    }
}

/**
 * 阶段横幅（stage-banner）：网页端按当前孕周取色，
 * 五档颜色与 DietView.vue 的 .stage-* 一一对应。
 */
@Composable
fun StageBanner(key: String) {
    val (from, to) = when (key) {
        "preconception" -> Pj.c(0xFFA78BFA) to Pj.c(0xFF8B5CF6)
        "early" -> Pj.c(0xFFF472B6) to Pj.c(0xFFEC4899)
        "late" -> Pj.c(0xFFFB923C) to Pj.c(0xFFEA580C)
        "postpartum" -> Pj.c(0xFFF59E0B) to Pj.c(0xFFD97706)
        else -> Pj.c(0xFF34D399) to Pj.c(0xFF10B981)
    }
    val (name, desc, nutrients) = stageInfo(key)
    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp)
            .background(Brush.linearGradient(listOf(from, to)), RoundedCornerShape(12.dp))
            .padding(horizontal = 20.dp, vertical = 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(name, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = Color.White)
        Text(desc, fontSize = 13.sp, color = Color.White.copy(alpha = 0.88f), modifier = Modifier.padding(top = 4.dp))
        Row(
            Modifier.padding(top = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            nutrients.forEach { TagPillWhite(it) }
        }
    }
}

@Composable
private fun TagPillWhite(text: String) {
    Text(
        text,
        fontSize = 11.sp,
        color = Pj.c(0xFF1F2937),
        modifier = Modifier
            .background(Color.White.copy(alpha = 0.92f), RoundedCornerShape(10.dp))
            .padding(horizontal = 10.dp, vertical = 2.dp),
    )
}

/** 与 DietView.vue 的 currentDietStage 一致（只按周数取档）。 */
internal fun stageKeyOfWeek(weeks: Int): String = when {
    weeks <= 0 -> "preconception"
    weeks <= 13 -> "early"
    weeks <= 27 -> "mid"
    weeks <= 42 -> "late"
    else -> "postpartum"
}

internal fun stageInfo(key: String): Triple<String, String, List<String>> = when (key) {
    "preconception" -> Triple(
        "备孕期",
        "为受孕和胎儿早期发育打下坚实基础",
        listOf("叶酸", "铁", "蛋白质", "黑豆"),
    )
    "early" -> Triple("孕早期（1-12周）", "器官分化关键期，重点叶酸/DHA/碘", listOf("叶酸", "DHA", "碘", "碳水"))
    "late" -> Triple("孕晚期（29-40周）", "冲刺待产，重点钙/铁/锌/维K", listOf("钙", "铁", "锌", "维K", "纤维"))
    "postpartum" -> Triple("月子期", "四阶段科学调理恢复身体", listOf("蛋白质", "钙", "铁", "胶原蛋白"))
    else -> Triple("孕中期（13-28周）", "快速增长期，重点铁/钙/DHA/蛋白质", listOf("铁", "钙", "DHA", "蛋白质", "纤维"))
}
