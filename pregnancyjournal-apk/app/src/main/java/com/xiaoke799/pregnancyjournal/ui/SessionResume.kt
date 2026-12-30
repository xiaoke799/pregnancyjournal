package com.xiaoke799.pregnancyjournal.ui

import org.json.JSONArray
import org.json.JSONObject

/**
 * 「进页面该接回哪一条会话」—— 胎动计数页与宫缩计时页共用的一份判断（第 178 轮抽出）。
 *
 * 【为什么需要一个文件】
 * 这两页原来各写一遍「今天还没结束的会话」筛选（`FetalScreen` / `ContractionScreen` 里
 * 两段几乎一样的 filter），改一处忘另一处是常态。本轮要加「跨零点」规则，正好收成一份。
 *
 * 【跨零点规则来自服务端】页面调 `fetalOpenSessions` / `contractionOpenSessions`
 * （`?include_open=1&open_only=1`，不传日期），服务端按 **NAS 本机今天** 给每条跨零点的会话算好：
 *   · `carry_over`    —— 不是 NAS 今天开始的；
 *   · `resumable`     —— 最后一次记录距今 ≤ 2 小时，还接得回来；
 *   · `close_at_hms`  —— 接不回来时该收在哪一刻（最后一次记录的时刻）；
 *   · `idle_minutes`  —— 空转多少分钟（文案要说人话）。
 * 口径在 `app/server/node/services/session-carry.js`，网页端 `utils/session-resume.ts` 执行同一份结论。
 * App 只**照办**，不自己另立阈值 —— 阈值只能有一个出处，否则两端迟早对不上。
 *
 * 【为什么不能拿「现在」收尾】挂一夜会话说「现在结束」等于把整夜空转算成会话时长，
 * 当天日报就毁了（`daily-rollup.sessionSpanSeconds` 虽然有 12 小时上限兜底，但那是止损不是正确）。
 *
 * ⚠️ `end_time` 是 JSON null，`org.json` 的 `optString` 会把它变成字符串 `"null"`，
 *    只判 `isBlank()` 会把未结束的会话当成已结束 —— 两个都要判。
 */
internal class OpenSessions(
    /** 该接着用的那一条（跨零点时它的 `session_date` 是前一天） */
    val keep: JSONObject?,
    /** 还挂着、该顺手收尾的（用各自的 `close_at_hms`；没有就用「现在」） */
    val stale: List<JSONObject>,
    /** 空转超过 2 小时的会话：收尾后要如实告诉用户「停在哪一刻」 */
    val expired: List<JSONObject>,
) {
    /** keep 是不是前一天开始的（跨零点），是则记下它属于哪一天 */
    val carriedFrom: String?
        get() = keep?.takeIf { it.optBoolean("carry_over", false) }?.let { k ->
            val d = k.optString("session_date")
            if (d.isNotBlank() && d != "null") d else null
        }
}

internal fun endTimeOf(o: JSONObject): String? {
    val e = o.optString("end_time")
    val open = o.isNull("end_time") || e.isBlank() || e == "null"
    return if (open) null else e
}

internal fun isOpenSession(o: JSONObject): Boolean = o.optString("id").isNotBlank() && endTimeOf(o) == null

/** 服务端算好的「收在哪一刻」（`HH:mm:ss`）；没有就返回 null（= 用现在收尾） */
internal fun closeAtOf(o: JSONObject): String? {
    val v = o.optString("close_at_hms")
    return if (v.isBlank() || v == "null") null else v
}

internal fun idleMinutesOf(o: JSONObject): Int? =
    if (o.has("idle_minutes") && !o.isNull("idle_minutes")) o.optInt("idle_minutes", 0) else null

/**
 * 从「未结束的会话」列表里挑出还该接着用的那一条。
 *
 * 多条候选取**开始时间最晚**的那条（用户最可能是在接着最近那次）。
 * 排序用 `(session_date, start_time)` 字符串拼接比较：两者都是定长格式，字典序 === 时间序。
 */
internal fun pickOpenSessions(list: JSONArray): OpenSessions {
    val rows = (0 until list.length()).mapNotNull { list.optJSONObject(it) }.filter(::isOpenSession)
    if (rows.isEmpty()) return OpenSessions(null, emptyList(), emptyList())
    // 服务端说「接不回来」的先收尾，再谈接回。
    // ⚠️ 第 179 轮：判据只认 `resumable=false`，不再要求 carry_over —— 空转 2 小时的阈值
    //    与「是否跨天」无关：今天 16:30 记了最后一次、20:00 再进页面同样判过期，
    //    否则页面显示「已计 3 小时 30 分」并据此算「每小时 0.3 次」—— 假警报。
    val expired = rows.filter { !it.optBoolean("resumable", true) }
    val live = rows.filter { it !in expired }
    if (live.isEmpty()) return OpenSessions(null, emptyList(), expired)
    val sorted = live.sortedWith(compareBy({ it.optString("session_date") }, { it.optString("start_time") }))
    return OpenSessions(sorted.last(), sorted.dropLast(1), expired)
}

/** 跨零点说明条的一句话（两页共用，免得文案各写一套） */
internal fun carryNote(carriedFrom: String, startTime: String?): String {
    val hm = (startTime ?: "").take(5)
    return "这次是 $carriedFrom $hm 开始的（跨过零点），结束时会记到 $carriedFrom 那天"
}
