package com.xiaoke799.pregnancyjournal.util

private val TAG_RE = Regex("<[^>]+>")
private val HTML_HINT = Regex("<[a-z][\\s\\S]*>", RegexOption.IGNORE_CASE)

// 正文剥标签/换行的正则只编译一次：日记列表按关键词过滤时每条都会走 diaryPlain，
// 在函数内每次 new Regex 是无谓的重复编译。
private val RE_BR = Regex("(?i)<br\\s*/?>")
private val RE_P_CLOSE = Regex("(?i)</p\\s*>")
private val RE_HEADING_CLOSE = Regex("(?i)</h[1-6]\\s*>")
private val RE_LI_OPEN = Regex("(?i)<li[^>]*>")
private val RE_LI_CLOSE = Regex("(?i)</li\\s*>")
private val RE_BOLD_OPEN = Regex("(?i)<(strong|b)\\s*>")
private val RE_BLANK_LINES = Regex("\n{3,}")

/** 网页端日记可能是富文本 HTML，旧日记是纯文本 */
fun isHtml(s: String?): Boolean = s != null && HTML_HINT.containsMatchIn(s)

/**
 * 把日记内容还原成可读纯文本。
 * 只做展示/编辑用：手机端不解析富文本样式，也不把 HTML 当正文给用户看。
 */
fun diaryPlain(s: String?): String {
    if (s.isNullOrBlank()) return ""
    var t = s
    t = RE_BR.replace(t, "\n")
    t = RE_P_CLOSE.replace(t, "\n\n")
    t = RE_HEADING_CLOSE.replace(t, "\n\n")
    t = RE_LI_OPEN.replace(t, "· ")
    t = RE_LI_CLOSE.replace(t, "\n")
    t = RE_BOLD_OPEN.replace(t, "")
    t = TAG_RE.replace(t, "")
    t = t.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&ldquo;", "“")
        .replace("&rdquo;", "”")
        .replace("&hellip;", "…")
    return RE_BLANK_LINES.replace(t, "\n\n").trim()
}

/** 纯文本存进 diary_entry.content 时保留换行（网页端按纯文本渲染） */
fun plainToStored(text: String): String = text.trim()