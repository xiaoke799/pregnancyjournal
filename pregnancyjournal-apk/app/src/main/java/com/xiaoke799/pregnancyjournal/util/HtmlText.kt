package com.xiaoke799.pregnancyjournal.util

private val TAG_RE = Regex("<[^>]+>")
private val HTML_HINT = Regex("<[a-z][\\s\\S]*>", RegexOption.IGNORE_CASE)

/** 网页端日记可能是富文本 HTML，旧日记是纯文本 */
fun isHtml(s: String?): Boolean = s != null && HTML_HINT.containsMatchIn(s)

/**
 * 把日记内容还原成可读纯文本。
 * 只做展示/编辑用：手机端不解析富文本样式，也不把 HTML 当正文给用户看。
 */
fun diaryPlain(s: String?): String {
    if (s.isNullOrBlank()) return ""
    var t = s
    t = t.replace(Regex("(?i)<br\\s*/?>"), "\n")
    t = t.replace(Regex("(?i)</p\\s*>"), "\n\n")
    t = t.replace(Regex("(?i)</h[1-6]\\s*>"), "\n\n")
    t = t.replace(Regex("(?i)<li[^>]*>"), "· ")
    t = t.replace(Regex("(?i)</li\\s*>"), "\n")
    t = t.replace(Regex("(?i)<(strong|b)\\s*>"), "")
    t = TAG_RE.replace("", "")
    t = t.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&ldquo;", "“")
        .replace("&rdquo;", "”")
        .replace("&hellip;", "…")
    return t.replace(Regex("\n{3,}"), "\n\n").trim()
}

/** 纯文本存进 diary_entry.content 时保留换行（网页端按纯文本渲染） */
fun plainToStored(text: String): String = text.trim()