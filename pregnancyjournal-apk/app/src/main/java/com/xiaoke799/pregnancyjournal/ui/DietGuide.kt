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
import androidx.compose.ui.draw.rotate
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
            GBoost((0 until arr.length()).mapNotNull { i ->
                val c = arr.optJSONObject(i) ?: return@mapNotNull null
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
                "recipes" -> {
                    val items = o.optJSONArray("items")
                    GRecipes(
                        (0 until (items?.length() ?: 0)).mapNotNull { r ->
                            val it = items?.optJSONObject(r) ?: return@mapNotNull null
                            GRecipe(
                                emoji = it.optString("emoji"),
                                name = it.optString("name"),
                                tag = it.optString("tag"),
                                tagType = it.optString("tagType", "default"),
                                desc = it.optString("desc"),
                                ingredients = it.optString("ingredients"),
                            )
                        }
                    )
                }
                "bullets" -> GBullets(strList(o.optJSONArray("items")))
                "twocol" -> {
                    val cols = o.optJSONArray("cols")
                    GTwoCol(
                        (0 until (cols?.length() ?: 0)).mapNotNull { c ->
                            val it = cols?.optJSONObject(c) ?: return@mapNotNull null
                            GCol(it.optString("tone", "pink"), it.optString("title"), strList(it.optJSONArray("items")))
                        }
                    )
                }
                "poscards" -> {
                    val items = o.optJSONArray("items")
                    GPosCards(
                        (0 until (items?.length() ?: 0)).mapNotNull { p ->
                            val it = items?.optJSONObject(p) ?: return@mapNotNull null
                            GPosCard(it.optString("title"), it.optString("desc"))
                        }
                    )
                }
                "para" -> GPara(o.optString("text"))
                else -> continue
            }
        }
        return out
    }

    private fun strList(a: JSONArray?): List<String> =
        if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }

    private fun strPairs(a: JSONArray?): List<Pair<String, String>> =
        if (a == null) emptyList() else (0 until a.length()).mapNotNull {
            val o = a.optJSONObject(it) ?: return@mapNotNull null
            o.optString("k") to o.optString("v")
        }
}

// ─────────────────────────── 样式（对齐 DietView.vue 的色板） ───────────────────────────

internal object DietColors {
    val PrimaryPink: Color get() = Pj.c(0xFFC44680)
    val ComboPink: Color get() = Pj.c(0xFFF8A4C8)
    // 第 115 轮：这一组原来抄的是 Vue 里 `var(--text-color, #1e293b)` 的**兜底值**（tailwind slate），
    // 而变量在 variables.css 里是真值（暖色调墨），所以整页字色比网页偏蓝、也偏浅。
    // 现在按 variables.css 逐值对齐：正文 #1F1730、次要 #5C5275、提示 #6B6480、线 #EFE7EF。
    val TextMain: Color get() = Pj.c(0xFF1F1730)
    val TextSecondary: Color get() = Pj.c(0xFF5C5275)
    val TextHint: Color get() = Pj.c(0xFF6B6480)
    val Line: Color get() = Pj.c(0xFFEFE7EF)
    val LineSoft: Color get() = Pj.c(0xFFF6F0F6)
    // FoodSafetyCard 的 `.detail-stage-cell` / `.note-content` 都是 `var(--bg-color-2, #f8fafc)`,
    // 真令牌是 `--bg-color-2 #F6F1EE`；此前抄的是兜底 `#f8f9fa`（冷灰），深色下会折成中性灰。
    val BgSoft: Color get() = Pj.c(0xFFF6F1EE)
    val Cyan: Color get() = Pj.c(0xFF4FC3F7)
}

/**
 * 第 204 轮：底色/文字色原来抄的是 Vue 里 `var(--bg-tint-*, #fallback)` 的**兜底值**，
 * 而 variables.css 里这些令牌有真值（浅色档 #f4f8ff / #f1faf4 / #fff9ec / #fdf2f2，
 * 语义文字色 --info-ink #17709b / --success-ink #3f7f42 / --warning-ink #7d4f0d /
 * --error-ink #b32d2d / --rose-ink #9d174d）。430 宽实量的 dg-tip-blue 底是 rgb(244,248,255)、
 * 字是 rgb(23,112,155)，正是令牌值 —— 按令牌对齐后深色档也会跟着 Pj.c() 一起折。
 */
private fun tipStyle(tone: String): Triple<Color, Color, Color> = when (tone) {
    "pink" -> Triple(Pj.c(0xFFFFF9EC), Pj.c(0xFFEC4899), Pj.c(0xFF9D174D))
    "green" -> Triple(Pj.c(0xFFF1FAF4), Pj.c(0xFF22C55E), Pj.c(0xFF3F7F42))
    "yellow" -> Triple(Pj.c(0xFFFFF9EC), Pj.c(0xFFEAB308), Pj.c(0xFF7D4F0D))
    "blue" -> Triple(Pj.c(0xFFF4F8FF), Pj.c(0xFF3B82F6), Pj.c(0xFF17709B))
    "warn" -> Triple(Pj.c(0xFFFFF9EC), Pj.c(0xFFF97316), Pj.c(0xFF7D4F0D))
    "red" -> Triple(Pj.c(0xFFFDF2F2), Pj.c(0xFFEF4444), Pj.c(0xFFB32D2D))
    // .dg-tip-info 用 var(--bg-color-2,#f8fafc) + var(--text-color,#334155)：底色走令牌 #f6f1ee，
    // 字色实测 rgb(51,65,85)=#334155（该处 --text-color 未解析，仍是兜底）
    else -> Triple(Pj.c(0xFFF6F1EE), Pj.c(0xFF5C5275), Pj.c(0xFF334155))
}

/** 返回 (底色, 左侧 3px 色条, 文字色)。文字色 = 该 tone 的语义 ink（列表项继承它）。 */
private fun colStyle(tone: String): Triple<Color, Color, Color> = when (tone) {
    "blue" -> Triple(Pj.c(0xFFF4F8FF), Pj.c(0xFF3B82F6), Pj.c(0xFF17709B))
    "green" -> Triple(Pj.c(0xFFF1FAF4), Pj.c(0xFF22C55E), Pj.c(0xFF3F7F42))
    "red" -> Triple(Pj.c(0xFFFDF2F2), Pj.c(0xFFEF4444), Pj.c(0xFFB32D2D))
    else -> Triple(Pj.c(0xFFFFF9EC), Pj.c(0xFFEC4899), Pj.c(0xFF9D174D))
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
fun GuideBlocks(blocks: List<GBlock>, recipeTagType: String? = null) {
    Column(Modifier.fillMaxWidth()) {
        blocks.forEach { b -> GuideBlock(b, recipeTagType) }
    }
}

@Composable
private fun GuideBlock(b: GBlock, recipeTagType: String? = null) {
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
                // .dg-tip { padding:10px 14px; font-size:13.5; line-height:1.55 }
                MdText(b.text, 13.5.sp, ink, modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp))
            }
        }

        is GSubtitle -> Text(
            b.text,
            fontSize = 15.sp,
            lineHeight = 19.5.sp,
            fontWeight = FontWeight.Bold,
            color = Pj.c(0xFF1F1730),
            modifier = Modifier.padding(top = 18.dp, bottom = 10.dp),
        )

        is GNutrients -> {
            // 手机端网页就是两列（media max-width:600 → repeat(2,1fr)），
            // `.nutrient-grid{margin:12px 0; gap:8px}` —— 网格自己没有额外上下内边距（行内再加 4 会整格变高）
            Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
                b.items.chunked(2).forEachIndexed { idx, row ->
                    if (idx > 0) Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { (k, v) ->
                            Column(
                                Modifier
                                    .weight(1f)
                                    // .nut-item { background:var(--bg-color-2,#f8fafc); border:1px solid var(--border-color); radius 8; padding:10px 12px }
                                    .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(8.dp))
                                    .border(1.dp, DietColors.Line, RoundedCornerShape(8.dp))
                                    .padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 14.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Text(
                                    k,
                                    fontSize = 14.sp,
                                    lineHeight = 22.4.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = Pj.c(0xFF1F1730),
                                    modifier = Modifier.padding(bottom = 2.dp),
                                )
                                // `.nut-item small { color:#94a3b8 }` —— 这处网页端**没**用令牌，保持原值
                                Text(v, fontSize = 11.5.sp, color = Pj.c(0xFF6B6480), lineHeight = 18.4.sp)
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        is GTable -> FoodTable(b)
        is GRecipes -> {
            // 手机端 recipe-grid 是单列；`.recipe-grid{margin:8px 0 14px}`
            Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                b.items.forEach { r -> RecipeCard(r, recipeTagType) }
            }
        }

        is GBullets -> Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
            // 网页 .plain-list li：padding 6px 0 6px 22px、行间 1px 分隔线（最后一条没有）
            b.items.forEachIndexed { idx, item ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 8.dp, top = 6.dp, bottom = 6.dp),
                ) {
                    Text("•", color = Pj.c(0xFF3B82F6), fontWeight = FontWeight.Bold, fontSize = 13.5.sp, lineHeight = 21.sp, modifier = Modifier.padding(end = 8.dp))
                    // 第 220 轮：网页 `.plain-list li` / `.tips-list li` 都是
                    // `color: var(--text-secondary, #475569)`，令牌真值 #5C5275；原来抄的是兜底。
                    MdText(item, 13.5.sp, Pj.c(0xFF5C5275))
                }
                if (idx != b.items.lastIndex) {
                    Box(Modifier.fillMaxWidth().height(1.dp).background(DietColors.LineSoft))
                }
            }
        }

        is GTwoCol -> Column(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            b.cols.forEach { col ->
                val (bg, bar, ink) = colStyle(col.tone)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min)
                        .background(bg, RoundedCornerShape(8.dp)),
                ) {
                    Box(Modifier.width(3.dp).fillMaxHeight().background(bar))
                    Column(Modifier.padding(start = 11.dp, end = 14.dp, top = 12.dp, bottom = 12.dp)) {
                        // .col-box strong 没有自己的 color，继承 .col-* 的语义 ink：14/23.1·700、下 6
                        Text(col.title, fontSize = 14.sp, lineHeight = 23.14.sp, fontWeight = FontWeight.Bold, color = ink, modifier = Modifier.padding(bottom = 6.dp))
                        // .col-box li 无上下 padding（只有 margin-bottom 2），行高 1.65=21.45；文字色继承 tone ink
                        col.items.forEachIndexed { idx, it2 ->
                            Row(Modifier.padding(bottom = if (idx == col.items.lastIndex) 0.dp else 2.dp)) {
                                Text("•", color = ink, fontSize = 13.sp, lineHeight = 21.45.sp, modifier = Modifier.padding(end = 6.dp))
                                MdText(it2, 13.sp, ink, lineHeight = 21.45.sp)
                            }
                        }
                    }
                }
            }
        }

        is GPosCards -> Column(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            b.items.forEach { p ->
                Column(
                    Modifier
                        .fillMaxWidth()
                        // .pos-card{background:var(--bg-tint-blue) → 真令牌 #f4f8ff；
                        // border:1px var(--border-color) → #efe7ef；radius 10；padding 14}
                        .background(Pj.c(0xFFF4F8FF), RoundedCornerShape(10.dp))
                        .border(1.dp, DietColors.Line, RoundedCornerShape(10.dp))
                        .padding(14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    // strong 13.5/21.6·700，颜色是 --info-ink 真值 #17709b（不是兜底 #1d4ed8）
                    Text(p.title, fontSize = 13.5.sp, lineHeight = 21.6.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF17709B))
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

/**
 * 网页 `.ft-row { display:grid; gap:8px; padding:8px 12px; border-bottom:1px solid }`
 * 没有写 `grid-template-columns`，所以每个 `<span>` 独占一行、上下 8px 间距 ——
 * 手机档再叠一条 `.food-table .ft-row span:nth-child(3){display:none}`，第三列直接不显示。
 * 之前按「2/3 列表格」画的 0.8fr+1.4fr 是臆造，这里改成真值：单元格竖排。
 */
@Composable
private fun FoodTable(t: GTable) {
    val isThree = t.head.size >= 3
    val cols = if (isThree) t.head.indices.filter { it != 2 } else t.head.indices.toList()

    Column(
        Modifier
            .fillMaxWidth()
            // `.food-table{margin:8px 0 14px}`
            .padding(top = 8.dp, bottom = 14.dp),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                // .ft-row.ft-head { background:#f6f1ee; radius 6 6 0 0; padding 8 12; font 12.5/20 600; color #5C5275 }
                .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            cols.forEach { c ->
                Text(
                    t.head.getOrElse(c) { "" },
                    fontSize = 12.5.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DietColors.TextSecondary,
                )
            }
        }
        t.rows.forEach { row ->
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                cols.forEachIndexed { i, c ->
                    Text(
                        row.getOrElse(c) { "" },
                        fontSize = 13.sp,
                        fontWeight = if (i == 0) FontWeight.SemiBold else FontWeight.Normal,
                        color = Pj.c(0xFF1F1730),
                        lineHeight = 20.8.sp,
                    )
                }
            }
            Box(Modifier.height(1.dp).fillMaxWidth().background(DietColors.LineSoft))
        }
    }
}

@Composable
private fun RecipeCard(r: GRecipe, tagTypeOverride: String? = null) {
    Column(
        Modifier
            .fillMaxWidth()
            // .rcp-card { background:var(--bg-color-2,#fafafa) → 真值 #F6F1EE; border 1px --border-color; radius 10; padding 14/16 }
            .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
            .border(1.dp, DietColors.Line, RoundedCornerShape(10.dp))
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        // 430 宽真值：`.rcp-name` 独占一行（14.5/23.2·700），**tag 在名字**下方**另起一行**（x 与名字对齐、
        // 距名字 8、16 高），再下面才是 ingredients / desc —— 不是「名字 + 右侧 tag」的横排。
        Text(
            if (r.emoji.isBlank()) r.name else "${r.emoji} ${r.name}",
            fontSize = 14.5.sp,
            lineHeight = 23.2.sp,
            fontWeight = FontWeight.Bold,
            color = DietColors.TextMain,
        )
        if (r.tag.isNotBlank()) {
            // 催奶食谱的 tag 类型是**模板里按分类写死**的（猪蹄 warning / 鱼类 info / 禽肉 success /
            // 素食 default），JSON 里没有 tagType，所以由调用方按分类覆盖
            TagPill(r.tag, tagTypeOverride ?: r.tagType, Modifier.padding(top = 8.dp))
        }
        if (r.ingredients.isNotBlank()) {
            Text(
                r.ingredients,
                fontSize = 11.5.sp,
                color = DietColors.TextHint,
                // 430 宽真值：11.5/18.4，距 tag 下沿 4
                lineHeight = 18.4.sp,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
        if (r.desc.isNotBlank()) {
            Text(
                r.desc,
                fontSize = 12.5.sp,
                color = DietColors.TextSecondary,
                lineHeight = 19.4.sp,
                // 网页 .rcp-desc{margin:4px 0 0}
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
}

/** naive-ui 的 n-tag size=tiny：info 蓝 / success 绿 / warning 橙 / error 红 / default 灰。
 *  430 宽真值：**16 高 / 字 12·500 / 行高 12 / 圆角 8 / 左右 5.33 / 上下 2**，
 *  底色是「类型色 8% alpha」（`rgba(230,70,70,.08)`），**没有描边**。 */
@Composable
internal fun TagPill(text: String, type: String, modifier: Modifier = Modifier) {
    val (bg, ink) = when (type) {
        "info" -> Pj.c(0x140369A1) to Pj.c(0xFF0369A1)
        "success" -> Pj.c(0x14389E0D) to Pj.c(0xFF389E0D)
        "warning" -> Pj.c(0x14D46B08) to Pj.c(0xFFD46B08)
        "error" -> Pj.c(0x14E64646) to Pj.c(0xFFE64646)
        else -> Pj.c(0x14666666) to Pj.c(0xFF666666)
    }
    Text(
        text,
        fontSize = 12.sp,
        lineHeight = 12.sp,
        fontWeight = FontWeight.Medium,
        color = ink,
        modifier = modifier
            .background(bg, RoundedCornerShape(8.dp))
            .padding(horizontal = 5.5.dp, vertical = 2.dp),
    )
}

/**
 * 月子餐里嵌套的 `n-collapse-item`：网页端 `.n-collapse-item__header` 的 deep 覆写同样作用于嵌套层，
 * 所以子标题也是 15px 加粗 + 12px 4px 的 padding，没有卡片外壳。
 */
@Composable
private fun NestedSection(s: GSectionBlock) {
    var open by remember(s.title) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFEFEFEF)))
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { open = !open }
                .padding(horizontal = 4.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(12.dp), contentAlignment = Alignment.Center) {
                Text(
                    "›",
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                    color = DietColors.TextHint,
                    modifier = Modifier.rotate(if (open) 90f else 0f),
                )
            }
            Text(
                s.title,
                fontSize = 15.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(0xFF1F1730),
                modifier = Modifier.weight(1f),
            )
        }
        if (open) {
            Column(Modifier.padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 16.dp)) {
                GuideBlocks(s.blocks)
            }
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
        // 真渲染里 h3 是**深墨**、p 是白色：`.stage-banner{color:#fff}` 被全局 `h3{color:var(--text-color)}` 压掉
        Text(
            name,
            fontSize = 17.sp,
            lineHeight = 22.1.sp,
            fontWeight = FontWeight.Bold,
            color = Pj.c(0xFF1F1730),
            modifier = Modifier.padding(bottom = 4.dp),
        )
        Text(
            desc,
            fontSize = 13.sp,
            lineHeight = 20.8.sp,
            color = Color.White.copy(alpha = 0.88f),
            modifier = Modifier.padding(bottom = 10.dp),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            nutrients.forEach { TagPillWhite(it) }
        }
    }
}

/** `.stage-tags .n-tag`：22 高、radius 8、底 #FAFAFC、字 12/12·500 `#5C5275`、左右 7.33 */
@Composable
private fun TagPillWhite(text: String) {
    Box(
        Modifier
            .height(22.dp)
            .background(Color(0xFFFAFAFC), RoundedCornerShape(8.dp))
            .padding(horizontal = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            fontSize = 12.sp,
            lineHeight = 12.sp,
            fontWeight = FontWeight.Medium,
            color = Color(0xFF5C5275),
            maxLines = 1,
        )
    }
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
    // 第 242 轮：跟着上游 301c756（P3-95）的 currentDietStage 改口径 ——
    // 备孕把「黑豆」换成「碘」，孕晚去「维K/锌」改「碘/DHA」，产后去「胶原蛋白」改「纤维」，
    // 文案里也不再出现「科学调理」这类功效承诺。
    "preconception" -> Triple(
        "备孕期",
        "为受孕和胎儿早期发育打下坚实基础",
        listOf("叶酸", "铁", "蛋白质", "碘"),
    )
    "early" -> Triple("孕早期（1-12周）", "器官分化关键期，重点叶酸/DHA/碘", listOf("叶酸", "DHA", "碘", "碳水"))
    "late" -> Triple("孕晚期（29-40周）", "冲刺待产，重点钙/铁/碘/DHA", listOf("钙", "铁", "碘", "DHA", "纤维"))
    "postpartum" -> Triple("月子期", "四阶段饮食参考，均衡恢复", listOf("蛋白质", "钙", "铁", "纤维"))
    else -> Triple("孕中期（13-28周）", "快速增长期，重点铁/钙/DHA/蛋白质", listOf("铁", "钙", "DHA", "蛋白质", "纤维"))
}


