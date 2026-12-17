package com.xiaoke799.pregnancyjournal.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BrokenImage
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.PENDING_IMAGE_SCHEME
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.util.isHtml
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * 日记富文本（网页端 TipTap 输出的 HTML 子集）在安卓侧的模型 / 解析 / 回写 / 渲染。
 *
 * 【为什么要自己写】网页端正文是 HTML（`<p> / <h2> / <h3> / <strong> / <em> / <ul> / <ol> /
 * <li> / <img>`），旧版 App 用 `diaryPlain()` 把标签全剥掉、再按纯文本保存回去 ——
 * 用户只要在手机上编辑一次，网页端那篇日记的排版和插图就永久没了。
 * 这里改成「块模型」：读的时候按块渲染（标题更大、列表带序号、插图显示），
 * 写的时候按块序列化回同一套 HTML，编辑只改文字不毁结构。
 *
 * 【口径】与网页端 `utils/diary-html.ts` 的白名单子集一致，只认这些标签；
 * 图片地址必须是服务端上传接口给的 `/api/v1/daily-records/diary/<file>` ——
 * 同步服务端 `services/sync.js` 的 `DIARY_URL_PREFIX` 只放行这一种形态。
 */
enum class DKind { P, QUOTE, H1, H2, H3, H4, H5, H6, UL, OL, IMG }

/**
 * 一段同样式文字（把 HTML 的内联标签压成 4 个布尔 + 一个链接地址）。
 *
 * [href] 是第 35 轮加的：网页端 TipTap v3 的 StarterKit **自带 Link 扩展**（工具栏没有按钮，
 * 但粘贴 / 自动识别 URL 会生成 `<a href>`），净化白名单也放行 `a`。旧版解析器把 `a` 当未知标签
 * 忽略 —— 手机上编辑一次就把所有链接变成死文字，这是数据丢失，不只是少个样式。
 */
data class DRun(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val underline: Boolean = false,
    val strike: Boolean = false,
    val href: String? = null,
)

/** 一个块（段落 / 标题 / 列表项 / 插图）。列表项的 [num] 只在 OL 里有意义。 */
data class DBlock(
    val kind: DKind,
    val runs: List<DRun> = emptyList(),
    val src: String? = null,
    val num: Int = 0,
) {
    val plain: String get() = runs.joinToString("") { it.text }
}

// ---------------------------------------------------------------- HTML → 块

private val TAG_RE = Regex("(?is)<(/?)([a-z0-9]+)([^>]*)>")
private val SRC_RE = Regex("(?is)\\bsrc\\s*=\\s*(\"([^\"]*)\"|'([^']*)')")
private val HREF_RE = Regex("(?is)\\bhref\\s*=\\s*(\"([^\"]*)\"|'([^']*)')")

private fun unescape(s: String): String = s
    .replace("&nbsp;", " ")
    .replace("&lt;", "<")
    .replace("&gt;", ">")
    .replace("&quot;", "\"")
    .replace("&#39;", "'")
    .replace("&amp;", "&")

private fun escape(s: String): String = s
    .replace("&", "&amp;")
    .replace("<", "&lt;")
    .replace(">", "&gt;")
    .replace("\"", "&quot;")

private fun srcOf(tag: String): String? {
    val m = SRC_RE.find(tag) ?: return null
    return (m.groupValues[2].ifBlank { m.groupValues[3] }).trim().ifBlank { null }
}

/** `<a href="…">` 的地址（与 [srcOf] 同一种「双引号优先、单引号兜底」的取法） */
private fun hrefOf(tag: String): String? {
    val m = HREF_RE.find(tag) ?: return null
    return (m.groupValues[2].ifBlank { m.groupValues[3] }).trim().ifBlank { null }
}

private fun headingKind(name: String): DKind = when (name) {
    "h1" -> DKind.H1
    "h3" -> DKind.H3
    "h4" -> DKind.H4
    "h5" -> DKind.H5
    "h6" -> DKind.H6
    else -> DKind.H2
}

/**
 * 把日记正文解析成块。纯文本（老日记）按行拆成段落，与网页端「纯文本保留换行」等价。
 *
 * 解析器刻意做得很小：日记正文只可能来自 TipTap 或导入备份，标签是白名单里的那一套。
 * 不认识的标签直接忽略（文字留下），这样即使网页端以后加了新标签，这里也不会整篇丢内容。
 */
fun parseDiaryHtml(content: String?): List<DBlock> {
    val raw = content ?: return emptyList()
    if (raw.isBlank()) return emptyList()
    if (!isHtml(raw)) {
        return raw.split("\n").map { DBlock(DKind.P, listOf(DRun(it))) }
    }

    val out = mutableListOf<DBlock>()
    var kind: DKind? = null
    val runs = mutableListOf<DRun>()
    var bold = 0
    var italic = 0
    var underline = 0
    var strike = 0
    var list: DKind? = null
    var olIndex = 0
    // 引用块里通常还套一层 <p>（TipTap 就是 `<blockquote><p>…</p></blockquote>`），
    // 所以「段落」在引用里必须落成 QUOTE 块，不能每层 <p> 都把引用降级成正文。
    var quote = 0
    var href: String? = null

    fun append(text: String) {
        if (text.isEmpty()) return
        appendRun(runs, unescape(text), bold > 0, italic > 0, underline > 0, strike > 0, href)
    }

    fun flush() {
        if (runs.isNotEmpty() || kind != null) {
            val k = kind ?: DKind.P
            out.add(DBlock(k, runs.toList(), num = if (k == DKind.OL) olIndex else 0))
            runs.clear()
        }
        kind = null
    }

    var pos = 0
    for (m in TAG_RE.findAll(raw)) {
        if (m.range.first > pos) append(raw.substring(pos, m.range.first))
        pos = m.range.last + 1
        val closing = m.groupValues[1] == "/"
        val name = m.groupValues[2].lowercase()
        val full = m.value
        when (name) {
            "br" -> append("\n")
            "img" -> {
                flush()
                val src = srcOf(full)
                if (src != null) out.add(DBlock(DKind.IMG, src = src))
            }
            "blockquote" -> if (!closing) {
                flush(); quote += 1; kind = DKind.QUOTE
            } else {
                flush(); quote = (quote - 1).coerceAtLeast(0)
            }
            "p" -> if (!closing) {
                flush(); kind = if (quote > 0) DKind.QUOTE else DKind.P
            } else flush()
            "h1", "h2", "h3", "h4", "h5", "h6" -> if (!closing) {
                flush(); kind = headingKind(name)
            } else flush()
            "ul", "ol" -> {
                flush()
                list = if (name == "ol") DKind.OL else DKind.UL
                if (name == "ol") olIndex = 0
                if (closing) list = null
            }
            "li" -> if (!closing) {
                flush()
                kind = if (list == DKind.OL) DKind.OL else DKind.UL
                if (kind == DKind.OL) olIndex += 1
            } else flush()
            "a" -> href = if (closing) null else hrefOf(full)
            "strong", "b" -> bold = if (closing) (bold - 1).coerceAtLeast(0) else bold + 1
            "em", "i" -> italic = if (closing) (italic - 1).coerceAtLeast(0) else italic + 1
            "u" -> underline = if (closing) (underline - 1).coerceAtLeast(0) else underline + 1
            "s", "del" -> strike = if (closing) (strike - 1).coerceAtLeast(0) else strike + 1
            else -> Unit
        }
    }
    if (pos < raw.length) append(raw.substring(pos))
    flush()
    // 尾巴上的空段落没有任何意义（TipTap 也常留一个），清掉；中间的空行保留
    while (out.size > 1 && out.last().kind == DKind.P && out.last().runs.isEmpty()) out.removeAt(out.lastIndex)
    return out
}

private fun appendRun(
    runs: MutableList<DRun>,
    text: String,
    bold: Boolean,
    italic: Boolean,
    underline: Boolean,
    strike: Boolean,
    href: String? = null,
) {
    val last = runs.lastOrNull()
    if (last != null && last.bold == bold && last.italic == italic &&
        last.underline == underline && last.strike == strike && last.href == href
    ) {
        runs[runs.lastIndex] = last.copy(text = last.text + text)
    } else {
        runs.add(DRun(text, bold, italic, underline, strike, href))
    }
}

// ---------------------------------------------------------------- 块 → HTML

private fun inlineHtml(runs: List<DRun>): String = buildString {
    runs.forEach { r ->
        var s = escape(r.text).replace("\n", "<br>")
        if (r.underline) s = "<u>$s</u>"
        if (r.strike) s = "<s>$s</s>"
        if (r.italic) s = "<em>$s</em>"
        if (r.bold) s = "<strong>$s</strong>"
        // 链接放最外层（`<a><strong>x</strong></a>`），与 TipTap 一致
        val href = r.href
        if (href != null) s = "<a href=\"${escape(href)}\">$s</a>"
        append(s)
    }
}

private fun headingTag(kind: DKind): String? = when (kind) {
    DKind.H1 -> "h1"
    DKind.H2 -> "h2"
    DKind.H3 -> "h3"
    DKind.H4 -> "h4"
    DKind.H5 -> "h5"
    DKind.H6 -> "h6"
    else -> null
}

/** 块序列化回网页端认的 HTML（图片地址原样保留，服务端只放行日记插图那一种 URL） */
fun blocksToHtml(blocks: List<DBlock>): String {
    val sb = StringBuilder()
    var i = 0
    while (i < blocks.size) {
        val b = blocks[i]
        val h = headingTag(b.kind)
        when {
            b.kind == DKind.P -> sb.append("<p>").append(inlineHtml(b.runs)).append("</p>")
            h != null -> sb.append("<").append(h).append(">").append(inlineHtml(b.runs)).append("</").append(h).append(">")
            b.kind == DKind.IMG -> sb.append("<img src=\"").append(escape(b.src ?: "")).append("\">")
            b.kind == DKind.QUOTE -> {
                // 连续的引用段落并进同一个 blockquote（TipTap 的结构就是多段一个容器）
                sb.append("<blockquote>")
                while (i < blocks.size && blocks[i].kind == DKind.QUOTE) {
                    sb.append("<p>").append(inlineHtml(blocks[i].runs)).append("</p>")
                    i++
                }
                sb.append("</blockquote>")
                continue
            }
            b.kind == DKind.UL || b.kind == DKind.OL -> {
                val tag = if (b.kind == DKind.UL) "ul" else "ol"
                sb.append("<").append(tag).append(">")
                while (i < blocks.size && blocks[i].kind == b.kind) {
                    sb.append("<li>").append(inlineHtml(blocks[i].runs)).append("</li>")
                    i++
                }
                sb.append("</").append(tag).append(">")
                continue
            }
        }
        i++
    }
    return sb.toString()
}

/** 正文里的插图地址（与网页端 image_urls 同口径：按出现顺序） */
fun imageSrcsOf(blocks: List<DBlock>): List<String> =
    blocks.filter { it.kind == DKind.IMG }.mapNotNull { it.src }

// ---------------------------------------------------------------- 编辑态（AnnotatedString ↔ 块）

/** 块 → 可编辑的带样式文本（标题/列表的「字号」由渲染侧决定，这里只管内联样式） */
fun DBlock.annotated(linkSpan: SpanStyle? = null): AnnotatedString = buildAnnotatedString {
    runs.forEach { r ->
        val start = length
        val href = r.href
        if (href != null) {
            withLink(LinkAnnotation.Url(href)) { append(r.text) }
            val extra = linkSpan
            if (extra != null) addStyle(extra, start, length)
        } else {
            append(r.text)
        }
        if (r.bold || r.italic || r.underline || r.strike) addStyle(spanOf(r), start, length)
        // 链接地址在「可编辑文本」里只能靠 StringAnnotation 携带：runsOf() 靠它把 href 还回 DRun，
        // 否则用户在手机上改一个字再保存，整段链接就永久变成死文字。
        if (href != null) addStringAnnotation(LINK_TAG, href, start, length)
    }
}

internal const val LINK_TAG = "pj-link"

private fun spanOf(r: DRun): SpanStyle {
    if (!r.bold && !r.italic && !r.underline && !r.strike) return SpanStyle()
    val decoration = when {
        r.underline && r.strike -> TextDecoration.combine(
            listOf(TextDecoration.Underline, TextDecoration.LineThrough),
        )
        r.underline -> TextDecoration.Underline
        r.strike -> TextDecoration.LineThrough
        else -> null
    }
    return SpanStyle(
        fontWeight = if (r.bold) FontWeight.SemiBold else null,
        fontStyle = if (r.italic) FontStyle.Italic else null,
        textDecoration = decoration,
    )
}

/** 可编辑文本 → 段（按 span / 链接标注边界切分；重叠 span 按「区间内任一 span 命中即算」处理） */
fun runsOf(a: AnnotatedString): List<DRun> {
    val text = a.text
    if (text.isEmpty()) return emptyList()
    val cuts = sortedSetOf(0, text.length)
    a.spanStyles.forEach {
        cuts.add(it.start.coerceIn(0, text.length))
        cuts.add(it.end.coerceIn(0, text.length))
    }
    // 链接地址是 StringAnnotation，不是 SpanStyle —— 不在这里切，链接边界就会落在同一段里被抹掉
    a.getStringAnnotations(LINK_TAG, 0, text.length).forEach {
        cuts.add(it.start.coerceIn(0, text.length))
        cuts.add(it.end.coerceIn(0, text.length))
    }
    val points = cuts.toList()
    val out = mutableListOf<DRun>()
    for (i in 0 until points.size - 1) {
        val s = points[i]
        val e = points[i + 1]
        if (e <= s) continue
        var bold = false
        var italic = false
        var underline = false
        var strike = false
        a.spanStyles.forEach { sp ->
            if (sp.start <= s && sp.end >= e) {
                val st = sp.item
                if (st.fontWeight != null) bold = true
                if (st.fontStyle != null) italic = true
                val d = st.textDecoration
                if (d != null) {
                    if (d == TextDecoration.Underline) underline = true
                    if (d == TextDecoration.LineThrough) strike = true
                }
            }
        }
        val href = a.getStringAnnotations(LINK_TAG, s, e).firstOrNull()?.item
        appendRun(out, text.substring(s, e), bold, italic, underline, strike, href)
    }
    return out
}

/** 给 [start, end) 区间统一置/清加粗或斜体（网页端工具栏的等价操作） */
fun applyInlineStyle(
    a: AnnotatedString,
    start: Int,
    end: Int,
    bold: Boolean? = null,
    italic: Boolean? = null,
): AnnotatedString {
    val s0 = start.coerceIn(0, a.length)
    val e0 = end.coerceIn(0, a.length)
    if (e0 <= s0) return a
    val text = a.text
    val runs = runsOf(a)
    val pieces = mutableListOf<Pair<IntRange, DRun>>()
    var pos = 0
    for (r in runs) {
        val s = pos
        val e = pos + r.text.length
        pos = e
        val marks = sortedSetOf(s, e)
        listOf(s0, e0).forEach { if (it in s..e) marks.add(it) }
        val pts = marks.toList()
        for (i in 0 until pts.size - 1) {
            val range = pts[i] until pts[i + 1]
            pieces.add(range to r.copy(text = text.substring(range.first, range.last + 1)))
        }
    }
    return buildAnnotatedString {
        pieces.forEach { (range, run) ->
            val inRange = range.first >= s0 && range.last < e0
            val r = if (inRange) {
                run.copy(bold = bold ?: run.bold, italic = italic ?: run.italic)
            } else run
            val s = length
            append(r.text)
            if (r.bold || r.italic || r.underline || r.strike) addStyle(spanOf(r), s, length)
            // 重新拼过之后 href 必须跟着搬过去，否则点一次「加粗」链接就没了
            val href = r.href
            if (href != null) addStringAnnotation(LINK_TAG, href, s, length)
        }
    }
}

// ---------------------------------------------------------------- 渲染

/**
 * 富文本渲染。`api == null` 时插图位置只留占位（编辑态里图片由单独的可删卡片画）。
 * 连续 2 张以上的图收成宫格（网页端 `groupConsecutiveImages` 的同一条规则）。
 */
/** 标题类块：渲染时上方多留 6dp（网页端 h2/h3 的 `margin: 12px 0 6px`） */
private val HEADING_KINDS = setOf(DKind.H1, DKind.H2, DKind.H3, DKind.H4, DKind.H5, DKind.H6)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DiaryRichBody(
    blocks: List<DBlock>,
    api: ApiClient?,
    textColor: Color,
    modifier: Modifier = Modifier,
    baseSize: TextUnit = 14.sp,
    baseLine: TextUnit = 24.sp,
    onImageClick: ((String) -> Unit)? = null,
) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        var i = 0
        while (i < blocks.size) {
            val b = blocks[i]
            if (b.kind == DKind.IMG) {
                val srcs = mutableListOf<String>()
                while (i < blocks.size && blocks[i].kind == DKind.IMG) {
                    blocks[i].src?.let { srcs.add(it) }
                    i++
                }
                if (srcs.size == 1) {
                    val click = onImageClick
                    DiaryRichImage(
                        api = api,
                        src = srcs[0],
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(200.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .then(if (click != null) Modifier.clickable { click(srcs[0]) } else Modifier),
                    )
                } else if (srcs.size > 1) {
                    val click = onImageClick
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        srcs.forEach { src ->
                            DiaryRichImage(
                                api = api,
                                src = src,
                                modifier = Modifier
                                    .size(96.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .then(if (click != null) Modifier.clickable { click(src) } else Modifier),
                            )
                        }
                    }
                }
                continue
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .then(if (b.kind == DKind.QUOTE) Modifier.padding(start = 16.dp) else Modifier),
                verticalAlignment = Alignment.Top,
            ) {
                val marker = when (b.kind) {
                    DKind.UL -> "•"
                    DKind.OL -> "${b.num}."
                    else -> null
                }
                if (marker != null) {
                    Text(
                        marker,
                        color = textColor,
                        fontSize = baseSize,
                        lineHeight = baseLine,
                        fontWeight = if (b.kind == DKind.OL) FontWeight.SemiBold else FontWeight.Normal,
                        modifier = Modifier.width(if (b.num >= 10) 26.dp else 18.dp),
                    )
                }
                val style = when (b.kind) {
                    DKind.H1 -> MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 20.sp,
                        lineHeight = 28.sp,
                        fontWeight = FontWeight.Bold,
                        color = textColor,
                    )
                    DKind.H2 -> MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 17.sp,
                        lineHeight = 25.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = textColor,
                    )
                    DKind.H3 -> MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 15.sp,
                        lineHeight = 23.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = textColor,
                    )
                    DKind.H4 -> MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 15.sp,
                        lineHeight = 23.sp,
                        fontWeight = FontWeight.Bold,
                        color = textColor,
                    )
                    DKind.H5, DKind.H6 -> MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 14.sp,
                        lineHeight = 22.sp,
                        fontWeight = FontWeight.Bold,
                        color = textColor,
                    )
                    else -> MaterialTheme.typography.bodyMedium.copy(
                        fontSize = baseSize,
                        lineHeight = baseLine,
                        color = textColor,
                    )
                }
                Text(
                    text = b.annotated(
                        SpanStyle(
                            color = MaterialTheme.colorScheme.primary,
                            textDecoration = TextDecoration.Underline,
                        ),
                    ),
                    style = style,
                    modifier = Modifier
                        .weight(1f)
                        .padding(top = if (b.kind in HEADING_KINDS) 6.dp else 0.dp),
                )
            }
            i++
        }
    }
}

@Composable
fun DiaryRichImage(
    api: ApiClient?,
    src: String,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Fit,
) {
    val ctx = LocalContext.current
    var bmp by remember(src) { mutableStateOf(DiaryImages.cached(src)) }
    LaunchedEffect(src) {
        if (bmp == null) bmp = DiaryImages.load(ctx, api, src)
    }
    val image = bmp
    if (image != null) {
        Box(modifier) {
            Image(
                bitmap = image.asImageBitmap(),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = contentScale,
            )
            // 断网时先存手机的那张（第 78 轮）：给个角标，免得用户以为已经上 NAS 了
            if (src.startsWith(PENDING_IMAGE_SCHEME)) {
                Surface(
                    color = MaterialTheme.colorScheme.primary.copy(alpha = 0.92f),
                    shape = RoundedCornerShape(6.dp),
                    modifier = Modifier.padding(6.dp).align(Alignment.TopStart),
                ) {
                    Text(
                        "待上传",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
        }
    } else {
        Box(
            modifier.background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Outlined.BrokenImage,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f),
                modifier = Modifier.fillMaxSize(0.3f),
            )
        }
    }
}

/**
 * 日记插图的下载 + 解码 + 缓存。与 `PhotoImages` 同一套路，但地址是正文里的
 * `/api/v1/daily-records/diary/<file>`（不是照片 id），所以按 src 字符串做 key。
 */
object DiaryImages {
    private val mem = object : LruCache<String, Bitmap>(6 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }

    fun cached(src: String): Bitmap? = mem.get(src)

    suspend fun load(ctx: Context, api: ApiClient?, src: String, maxDim: Int = 1400): Bitmap? =
        withContext(Dispatchers.IO) {
            if (src.isBlank()) return@withContext null
            cached(src)?.let { return@withContext it }
            // 断网时插进来的图：正文里是 `pj-pending://<队列 id>`，直接读队列里的原文件（第 78 轮）
            if (src.startsWith(PENDING_IMAGE_SCHEME)) {
                val queued = src.removePrefix(PENDING_IMAGE_SCHEME).trim()
                val bytes = runCatching {
                    com.xiaoke799.pregnancyjournal.data.PendingDiaryImages.payloadFile(ctx, queued)?.readBytes()
                }.getOrNull() ?: return@withContext null
                val bmp = decode(bytes, maxDim) ?: return@withContext null
                mem.put(src, bmp)
                return@withContext bmp
            }
            val client = api ?: return@withContext null
            val dir = File(ctx.cacheDir, "diary").apply { if (!exists()) mkdirs() }
            val name = src.substringAfterLast('/').replace(Regex("[^A-Za-z0-9_.-]"), "_").ifBlank { "img" }
            val file = File(dir, name)
            val bytes = try {
                if (file.exists() && file.length() > 0) file.readBytes()
                else {
                    val fetched = client.diaryImage(src)
                    if (fetched.size > 12 * 1024 * 1024) return@withContext null
                    runCatching { file.writeBytes(fetched) }
                    fetched
                }
            } catch (e: Exception) {
                return@withContext null
            }
            val bmp = decode(bytes, maxDim) ?: run {
                runCatching { file.delete() }
                return@withContext null
            }
            mem.put(src, bmp)
            bmp
        }

    private fun decode(bytes: ByteArray, maxDim: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > maxDim * 2 || bounds.outHeight / sample > maxDim * 2) sample *= 2
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) }.getOrNull()
    }

    /** 编辑态里删掉插图后用不到，但留着能让「重新插入同一张」不再走网络 */
    fun clear() = mem.evictAll()
}
