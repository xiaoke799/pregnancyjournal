package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页的分类条目 —— 逐条对着 `frontend/src/utils/record-types.ts` 的 `allCategories`
 * （**顺序、label、类目色**都照抄；网页端顺序变了这里也要跟着变，否则两端第一眼就不一样）。
 *
 * 图标：网页端部分是 `<AppIcon name="weight">` 这类图标字体，本工程没有那套图标，
 * 统一用 emoji 顶替（同一位置、同一底色 token，观感对齐；不引第三方图标库）。
 */
data class RecordCategory(
    val type: String,
    val emoji: String,
    val label: String,
    val color: Color,
)

val RECORD_CATEGORIES: List<RecordCategory> = listOf(
    RecordCategory("weight", "⚖️", "体重", Pj.c(0xFFA78BFA)),
    RecordCategory("blood_pressure", "🩺", "血压", Pj.c(0xFFEF4444)),
    RecordCategory("fetal_movement", "🦶", "胎动", Pj.c(0xFFA78BFA)),
    RecordCategory("contraction", "⏱️", "宫缩", Pj.c(0xFFF43F5E)),
    RecordCategory("fetal_heart_rate", "❤️", "测胎心", Pj.c(0xFFF472B6)),
    RecordCategory("temperature", "🌡️", "体温", Pj.c(0xFFEF4444)),
    RecordCategory("waist", "📏", "三围", Pj.c(0xFF14B8A6)),
    RecordCategory("edema", "🦵", "水肿", Pj.c(0xFF0EA5E9)),
    RecordCategory("symptoms", "📋", "症状", Pj.c(0xFF34D399)),
    RecordCategory("discharge", "💧", "分泌物", Pj.c(0xFF06B6D4)),
    RecordCategory("skin", "✨", "皮肤状况", Pj.c(0xFFD946EF)),
    RecordCategory("urination", "🚻", "排尿情况", Pj.c(0xFF22D3EE)),
    RecordCategory("stool", "💩", "便便", Pj.c(0xFFA3E635)),
    RecordCategory("sleep", "😴", "睡眠", Pj.c(0xFF818CF8)),
    RecordCategory("water", "💧", "饮水", Pj.c(0xFF38BDF8)),
    RecordCategory("diet", "🍎", "饮食备注", Pj.c(0xFFFB923C)),
    RecordCategory("exercise", "🏃", "运动", Pj.c(0xFF22C55E)),
    RecordCategory("supplement", "💊", "营养补充", Pj.c(0xFF06B6D4)),
    RecordCategory("medication", "💊", "用药", Pj.c(0xFF9333EA)),
    RecordCategory("habit", "✅", "好习惯", Pj.c(0xFF6366F1)),
    RecordCategory("blood_glucose", "🩸", "血糖", Pj.c(0xFFF59E0B)),
    RecordCategory("hcg", "🧬", "hCG", Pj.c(0xFF8B5CF6)),
    RecordCategory("uric_acid", "🧪", "尿酸", Pj.c(0xFFEC4899)),
    RecordCategory("mood", "😊", "心情", Pj.c(0xFFF87171)),
    RecordCategory("plan", "📌", "计划", Pj.c(0xFF14B8A6)),
    RecordCategory("intimacy", "💑", "爱爱", Pj.c(0xFFF43F5E)),
)

fun categoryOf(type: String): RecordCategory? = RECORD_CATEGORIES.firstOrNull { it.type == type }

/** `filled()` 同款：数字 0 也算「记了」，空串 / null 才算没记 */
private fun JSONObject.filled(key: String): Boolean {
    if (!has(key) || isNull(key)) return false
    return when (val v = opt(key)) {
        null, JSONObject.NULL -> false
        is Number -> true
        else -> v.toString().isNotBlank()
    }
}

private fun JSONObject.arr(key: String): JSONArray? =
    runCatching { JSONArray(optString(key)) }.getOrNull()

/** 与 RecordList.vue 的 `hasDataForType` 一一对应（胎动 / 宫缩的判据见 utils/format 的同名函数） */
fun categoryHasData(type: String, r: JSONObject?, plans: List<Row> = emptyList()): Boolean {
    // 计划现在存在待办表里（reminder_type='plan'），当天有任一条就算「记了」
    if (type == "plan" && plans.isNotEmpty()) return true
    if (r == null) return false
    return when (type) {
        "weight" -> r.filled("weight")
        "waist" -> r.filled("bust") || r.filled("waist") || r.filled("hip")
        "edema" -> r.filled("edema_level")
        "discharge" -> r.filled("vaginal_discharge")
        "skin" -> r.filled("skin_condition")
        "urination" -> r.filled("urination_frequency")
        "blood_pressure" -> r.filled("blood_pressure_systolic") || r.filled("blood_pressure_diastolic")
        "blood_glucose" -> r.filled("blood_glucose_fasting") || r.filled("blood_glucose_1h") || r.filled("blood_glucose_2h")
        "symptoms" -> {
            val raw = r.str("symptoms")
            if (raw == null) false else (r.arr("symptoms")?.length() ?: 1) > 0
        }
        "sleep" -> r.filled("sleep_hours") || r.filled("sleep_quality")
        "exercise" -> r.filled("exercise_type") || r.filled("exercise_duration") || r.filled("exercise_intensity")
        "diet" -> r.filled("diet_note")
        "medication" -> {
            val raw = r.str("medication")
            if (raw == null) false else (r.arr("medication")?.length() ?: 1) > 0
        }
        "mood" -> r.filled("mood")
        "fetal_heart_rate" -> r.filled("fetal_heart_rate")
        "water" -> r.filled("water_intake")
        "stool" -> r.filled("stool_record")
        "contraction" -> r.filled("contraction_count") || r.filled("contraction_duration") ||
            r.filled("contraction_interval") || r.filled("contraction_pain")
        "fetal_movement" -> r.filled("fetal_movement_count") || r.filled("fetal_movement_duration")
        "temperature" -> r.filled("body_temperature")
        "hcg" -> r.filled("hcg_value")
        "uric_acid" -> r.filled("uric_acid")
        "habit" -> r.filled("habit_text")
        "supplement" -> {
            val raw = r.str("supplement_record")
            if (raw == null) false else (r.arr("supplement_record")?.length() ?: 1) > 0
        }
        "intimacy" -> r.filled("intimacy_record") || r.filled("intimacy_note")
        "plan" -> r.filled("plan_text")
        else -> false
    }
}

private fun trim(v: Double): String =
    if (v % 1.0 == 0.0) v.toInt().toString() else String.format(Locale.CHINA, "%.1f", v)

private fun sleepLabel(q: String?): String = when (q?.lowercase()) {
    "good", "好" -> "好"
    "fair", "一般" -> "一般"
    "poor", "差" -> "差"
    else -> ""
}

private val MOOD_EMOJI = mapOf(1 to "😢", 2 to "😔", 3 to "😐", 4 to "😊", 5 to "😄")

/** 与 RecordList.vue 的 `getPreview` 一一对应（多段拼接、空值不外露） */
fun categoryPreview(type: String, r: JSONObject?, plans: List<Row> = emptyList()): String {
    // 计划：优先展示当天待办的第一条 —— 「时间 标题前 22 字」+ 多条时的「等 N 项」
    if (type == "plan" && plans.isNotEmpty()) {
        val first = plans.first().data
        val time = first.str("trigger_time")?.take(5)?.let { if (it.isNotBlank()) "$it " else "" } ?: ""
        val title = (first.str("title") ?: "").take(22)
        val more = if (plans.size > 1) " 等 ${plans.size} 项" else ""
        return time + title + more
    }
    if (r == null) return ""
    val s = { k: String -> r.str(k) }
    val n = { k: String -> r.num(k) }
    return when (type) {
        "weight" -> n("weight")?.let { "${trim(it)} kg" } ?: ""
        "waist" -> buildList {
            s("bust")?.let { add("胸 $it") }
            s("waist")?.let { add("腰 $it") }
            s("hip")?.let { add("臀 $it") }
        }.joinToString(" ").let { if (it.isBlank()) "" else "$it cm" }
        "edema" -> mapOf(
            "none" to "无水肿", "mild" to "轻度水肿",
            "moderate" to "中度水肿", "severe" to "重度水肿",
        )[s("edema_level") ?: ""] ?: ""
        "discharge" -> mapOf("normal" to "分泌物正常", "more" to "分泌物偏多", "abnormal" to "分泌物异常")[s("vaginal_discharge") ?: ""] ?: ""
        "skin" -> mapOf(
            "normal" to "皮肤正常", "stretch_marks" to "妊娠纹",
            "itchy" to "皮肤瘙痒", "melasma" to "色素沉着",
        )[s("skin_condition") ?: ""] ?: ""
        "urination" -> mapOf("normal" to "排尿正常", "frequent" to "尿频", "painful" to "尿痛")[s("urination_frequency") ?: ""] ?: ""
        "blood_pressure" -> "${s("blood_pressure_systolic") ?: "--"}/${s("blood_pressure_diastolic") ?: "--"} mmHg"
        "blood_glucose" -> buildList {
            s("blood_glucose_fasting")?.let { add("空腹 $it") }
            s("blood_glucose_1h")?.let { add("1h $it") }
            s("blood_glucose_2h")?.let { add("2h $it") }
        }.joinToString("  ").let { if (it.isBlank()) "" else "$it mmol/L" }
        "fetal_heart_rate" -> n("fetal_heart_rate")?.let { "${trim(it)} bpm" } ?: ""
        "symptoms" -> (r.arr("symptoms")?.length() ?: 0).let { if (it > 0) "$it 项" else "" }
        "sleep" -> n("sleep_hours")?.let { h ->
            val q = sleepLabel(s("sleep_quality"))
            "${trim(h)}h" + if (q.isNotBlank()) " · $q" else ""
        } ?: ""
        "exercise" -> {
            val type0 = s("exercise_type") ?: ""
            val dur = n("exercise_duration")?.let { trim(it) }
            val intensity = s("exercise_intensity")
            if (type0.isBlank() && dur == null && intensity == null) ""
            else buildString {
                append(type0.ifBlank { "运动" })
                if (dur != null) append(" $dur" + "min")
                if (intensity != null) append(" · $intensity")
            }
        }
        "diet" -> {
            val raw = s("diet_note") ?: ""
            if (raw.isBlank()) "" else {
                val meals = runCatching { JSONArray(raw) }.getOrNull()
                if (meals != null) {
                    (0 until meals.length()).mapNotNull { i ->
                        meals.optJSONObject(i)?.let { m ->
                            val t = m.optString("type")
                            val c = m.optString("content").take(10)
                            "$t: $c"
                        }
                    }.joinToString(" | ")
                } else {
                    raw.take(30) + if (raw.length > 30) "…" else ""
                }
            }
        }
        "medication" -> r.arr("medication")?.let { a ->
            (0 until a.length()).mapNotNull { i -> a.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() } }
                .joinToString("、")
        } ?: ""
        "mood" -> {
            val m = r.intOrNullSafe("mood")
            if (m == null) "" else {
                val note = s("mood_note")?.take(10) ?: ""
                (MOOD_EMOJI[m] ?: "") + if (note.isNotBlank()) " $note" else ""
            }
        }
        "water" -> n("water_intake")?.let { "${trim(it)} ml" } ?: ""
        "stool" -> r.str("stool_record")?.let { raw ->
            runCatching {
                val o = JSONObject(raw)
                val count = o.optInt("count", -1).let { if (it < 0) "?" else it.toString() }
                val c = mapOf("hard" to "干硬", "normal" to "正常", "soft" to "偏软", "diarrhea" to "腹泻")[o.optString("consistency")] ?: ""
                "$count 次 · $c"
            }.getOrDefault(raw)
        } ?: ""
        "contraction" -> entryPreview(QuickLogType.CONTRACTION, com.xiaoke799.pregnancyjournal.data.Row("", r, null))
        "fetal_movement" -> entryPreview(QuickLogType.FETAL, com.xiaoke799.pregnancyjournal.data.Row("", r, null))
        "temperature" -> n("body_temperature")?.let { "${trim(it)}℃" } ?: ""
        "hcg" -> n("hcg_value")?.let { v ->
            "${trim(v)} mIU/mL" + (n("hcg_weeks")?.let { " · 孕${trim(it)}周" } ?: "")
        } ?: ""
        "uric_acid" -> n("uric_acid")?.let { v ->
            "${trim(v)} μmol/L" + (s("uric_acid_period")?.let { "($it)" } ?: "")
        } ?: ""
        "habit" -> s("habit_text")?.take(30) ?: ""
        "supplement" -> r.arr("supplement_record")?.let { a ->
            (0 until a.length()).mapNotNull { i -> a.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() } }
                .joinToString("、")
        } ?: ""
        "intimacy" -> r.str("intimacy_record")?.let { raw ->
            runCatching {
                val o = JSONObject(raw)
                buildList {
                    // 网页端判据是 `if (s.count != null)`（RecordList.vue L401）：次数留空存的是
                    // JSON null，那时**只显示「无措施」，不该冒出「0次」**（`optInt` 会把 null 读成 0）
                    if (o.has("count") && !o.isNull("count")) add("${o.optInt("count")}次")
                    if (o.optString("has_protection") == "yes") {
                        val t = mapOf("condom" to "避孕套", "pill" to "口服避孕药", "other" to "其他")[o.optString("protection_type")] ?: o.optString("protection_type")
                        add("有措施" + if (t.isNotBlank()) "($t)" else "")
                    } else add("无措施")
                }.joinToString(" · ")
            }.getOrDefault(raw)
        } ?: ""
        "plan" -> s("plan_text")?.let { it.take(30) + if (it.length > 30) "…" else "" } ?: ""
        else -> ""
    }
}

private fun JSONObject.intOrNullSafe(key: String): Int? {
    val d = num(key) ?: return null
    return d.toInt()
}

/**
 * 27 类分类条目：一张圆角卡，行间 1px 分隔（对应 `.category-item` 的 border-bottom），
 * 每行：34dp 方底色块 + label +（预览 + 铅笔 / ＋）。
 *
 * 胎动 / 宫缩两行：**有会话**才给「查看」（点进每次明细），否则与其它行一样是编辑入口 ——
 * 与 RecordList.vue 的 `hasSessions()` 判据一致（只手填过、一次会话都没有的日子没有明细可看）。
 */
@Composable
fun RecordCategoryList(
    row: JSONObject?,
    fmSessions: Int,
    ctSessions: Int,
    plans: List<Row> = emptyList(),
    onTap: (RecordCategory) -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column {
            RECORD_CATEGORIES.forEachIndexed { idx, cat ->
                CategoryRow(
                    cat = cat,
                    hasData = categoryHasData(cat.type, row, plans),
                    preview = categoryPreview(cat.type, row, plans),
                    sessions = when (cat.type) {
                        "fetal_movement" -> fmSessions
                        "contraction" -> ctSessions
                        else -> 0
                    },
                    isSessionType = cat.type == "fetal_movement" || cat.type == "contraction",
                    onTap = { onTap(cat) },
                )
                if (idx != RECORD_CATEGORIES.lastIndex) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.12f))
                }
            }
        }
    }
}

@Composable
private fun CategoryRow(
    cat: RecordCategory,
    hasData: Boolean,
    preview: String,
    sessions: Int,
    isSessionType: Boolean,
    onTap: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onTap)
            .heightIn(min = 52.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(34.dp)
                .background(cat.color.copy(alpha = 0.08f), RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) { Text(cat.emoji, fontSize = 17.sp) }
        Spacer(Modifier.width(12.dp))
        Text(
            cat.label,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.weight(1f))
        if (hasData) {
            if (preview.isNotBlank()) {
                Text(
                    preview,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.widthIn(max = if (cat.type == "plan") 178.dp else 150.dp),
                )
                Spacer(Modifier.width(6.dp))
            }
            if (isSessionType && sessions > 0) {
                Text(
                    "查看",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
            } else {
                Icon(
                    Icons.Outlined.Edit,
                    contentDescription = "编辑",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
                    modifier = Modifier.size(15.dp),
                )
            }
        } else {
            Box(
                Modifier
                    .size(26.dp)
                    .border(1.5.dp, cat.color, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("＋", style = MaterialTheme.typography.labelLarge, color = cat.color)
            }
        }
    }
}
