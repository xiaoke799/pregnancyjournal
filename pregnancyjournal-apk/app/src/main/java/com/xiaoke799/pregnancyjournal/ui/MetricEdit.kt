package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import org.json.JSONObject
import java.util.Locale
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页里点分类条目后打开的单指标弹窗。
 *
 * 字段 / 取值 / 校验逐条对着 `components/record/AddRecordDialog.vue`：
 * - 体重 min 30 max 200 step 0.1，必填（`!weight` ⇒ 「请输入体重」）
 * - 血压 收缩压 60–200 / 舒张压 40–140，**两个都必填**，提交时是**字符串**
 * - 血糖 时间段（空腹 / 餐后1h / 餐后2h）+ 值 0–30，只写选中那一列（三列互不清空）
 * - 饮水 0–5000 step 100，必填
 * - 心情 1–5（默认 3）+ 备注（空串=清空，写入 `mood_note`）
 *
 * 「清空这一项」是本轮新增的**App 端入口**（网页端只能整体覆盖）：服务端
 * `POST /daily-records` 对 `field !== undefined` 的字段做 UPDATE，JSON `null`
 * 会被写成 NULL ⇒ 清空是合法的「置空」而不是删行；本地照旧先进 outbox。
 */
/**
 * `title` 是分类列表 / 预览卡 / 清空确认里的短名（与 RecordView.vue `quickTypes` 同词）；
 * `dialogTitle` 是弹窗标题，照网页端各专属小弹窗的 `title`（「记录血糖」「好习惯打卡」这类），
 * 缺省就等于短名（第 53 轮：逐屏比对时发现这六类的标题和网页端不一致）。
 */
enum class MetricKind(val type: String, val title: String, val dialogTitle: String = title) {
    WEIGHT("weight", "体重"),
    BLOOD_PRESSURE("blood_pressure", "血压"),
    BLOOD_GLUCOSE("blood_glucose", "血糖", "记录血糖"),
    WATER("water", "饮水"),
    MOOD("mood", "心情", "记录心情"),
    // 第 7 轮补的五类：结构比单值复杂，但走的还是同一个弹窗壳子
    WAIST("waist", "三围"),
    TEMPERATURE("temperature", "体温"),
    FETAL_HEART_RATE("fetal_heart_rate", "测胎心"),
    SYMPTOMS("symptoms", "症状"),
    SLEEP("sleep", "睡眠"),
    // 第 8 轮补的五类：都是「单选（+ 便便次数）」的短表单，口径照 AddRecordDialog.vue
    EDEMA("edema", "水肿"),
    DISCHARGE("discharge", "分泌物"),
    SKIN("skin", "皮肤状况"),
    URINATION("urination", "排尿情况"),
    STOOL("stool", "便便"),
    // 第 9 轮补的五类：文本 / 多字段 / 标签多选，口径照 RecordView.vue 的对应专属小弹窗
    DIET("diet", "饮食备注"),
    EXERCISE("exercise", "运动"),
    SUPPLEMENT("supplement", "营养补充"),
    MEDICATION("medication", "用药"),
    HABIT("habit", "好习惯", "好习惯打卡"),
    // 第 10 轮补的三类：hCG / 尿酸 / 爱爱，口径照 RecordView.vue 的三个专属小弹窗
    HCG("hcg", "hCG", "HCG记录"),
    URIC_ACID("uric_acid", "尿酸", "尿酸记录"),
    INTIMACY("intimacy", "爱爱", "记录爱爱"),
}

fun metricKindOf(type: String): MetricKind? = MetricKind.entries.firstOrNull { it.type == type }

private fun fmt(d: Double?): String =
    if (d == null) "" else if (d % 1.0 == 0.0) d.toInt().toString() else String.format(Locale.CHINA, "%.1f", d)

/** AddRecordDialog.vue 里 `symptomOptions` 的原表，顺序不动（点选顺序 = 提交顺序） */
private val SYMPTOM_OPTIONS = listOf(
    "恶心", "呕吐", "头痛", "头晕", "水肿", "腰痛",
    "胃灼热", "便秘", "腹泻", "尿频", "失眠", "焦虑",
    "乏力", "气短", "心悸", "背痛", "腿抽筋",
)

/** 饮食的一餐：`diet_note` 里存的就是 `{type, content}` 这种对象 */
private data class DietMeal(val type: String, val content: String)

/** 餐次：与 AddRecordDialog / RecordView 的 diet 弹窗同一套取值，顺序不动 */
private val MEAL_TYPES = listOf("早餐", "午餐", "晚餐", "加餐")

/** 记录页小弹窗里运动类型的下拉预设（`exerciseTypeOptions`）；也允许直接手输别的 */
private val EXERCISE_TYPES = listOf("散步", "瑜伽", "游泳", "孕妇操", "骑行", "其他")

/** 营养补充的标签表（与 `supplementOptions` 逐项一致，顺序不动） */
private val SUPPLEMENT_OPTIONS = listOf(
    "叶酸", "铁剂", "钙片", "DHA", "复合维生素",
    "维生素D", "维生素B6", "维生素B12", "锌", "镁",
    "益生菌", "蛋白粉", "燕窝", "鱼胶",
)

/** 尿酸测量时段：`uaPeriodOptions` 的并集（空腹 / 餐后2小时 / 随机），顺序不动；默认「空腹」 */
private val UA_PERIODS = listOf("空腹", "餐后2小时", "随机")

/** 爱爱的措施类型（`protection_type` 存英文码，预览按 `typeMap` 译成中文） */
private val PROTECTION_TYPES = listOf("condom" to "避孕套", "pill" to "口服避孕药", "other" to "其他")

/** 睡眠入/起床时间：网页端是 00:00 ~ 23:30、每 30 分钟一档的下拉（48 项） */
private val HALF_HOUR_TIMES: List<String> =
    (0 until 48).map { i -> String.format(Locale.US, "%02d:%02d", i / 2, (i % 2) * 30) }

/** 与 `normalizeSleepQuality()` 同口径：历史中文值归一到 good / fair / poor */
private fun normalizeSleep(q: String?): String = when (q?.trim()?.lowercase(Locale.ROOT)) {
    "good", "好" -> "good"
    "fair", "一般" -> "fair"
    "poor", "差" -> "poor"
    else -> "fair"
}

/** `note` 里存的是 `22:00~07:00` 这种时间范围（网页端 sleep 类型对 note 的复用口径） */
private val TIME_RANGE_RE = Regex("""^\d{1,2}:\d{2}\s*[~\-～]\s*\d{1,2}:\d{2}$""")
private val TIME_RANGE_EXTRACT_RE = Regex("""(\d{1,2}:\d{2})[~\-～](\d{1,2}:\d{2})""")

/** 0.0 → "0"，9.5 → "9.5"：时长展示与预览同一口径 */
private fun hoursText(prev: String?, next: String?): Double? {
    val bh = prev?.split(":")?.getOrNull(0)?.toIntOrNull() ?: return null
    val bm = prev.split(":")[1].toIntOrNull() ?: return null
    val wh = next?.split(":")?.getOrNull(0)?.toIntOrNull() ?: return null
    val wm = next.split(":")[1].toIntOrNull() ?: return null
    var diff = (wh * 60 + wm) - (bh * 60 + bm)
    if (diff < 0) diff += 24 * 60 // 跨天
    return Math.round(diff / 6.0) / 10.0
}

@Composable
fun MetricEditDialog(
    app: AppContainer,
    kind: MetricKind,
    dateStr: String,
    row: Row?,
    onSaved: () -> Unit,
    onDismiss: () -> Unit,
) {
    val ctx = LocalContext.current
    val data = row?.data
    val hasData = categoryHasData(kind.type, data)

    var weight by remember { mutableStateOf(fmt(data?.num("weight"))) }
    var sys by remember { mutableStateOf(data?.str("blood_pressure_systolic") ?: "") }
    var dia by remember { mutableStateOf(data?.str("blood_pressure_diastolic") ?: "") }
    var glucosePeriod by remember {
        mutableStateOf(
            when {
                data?.num("blood_glucose_fasting") != null -> "fasting"
                data?.num("blood_glucose_1h") != null -> "1h"
                data?.num("blood_glucose_2h") != null -> "2h"
                else -> "fasting"
            }
        )
    }
    var glucose by remember {
        mutableStateOf(
            fmt(
                when (glucosePeriod) {
                    "fasting" -> data?.num("blood_glucose_fasting")
                    "1h" -> data?.num("blood_glucose_1h")
                    else -> data?.num("blood_glucose_2h")
                }
            )
        )
    }
    var water by remember { mutableStateOf(data?.num("water_intake")?.toInt()?.toString() ?: "") }
    // 血糖的「当天备注（可选）」也是共享的 note 列（RecordView.vue saveGlucose 里写 `note`）
    var glucoseNote by remember { mutableStateOf(data?.str("note") ?: "") }
    var mood by remember { mutableStateOf(data?.num("mood")?.toInt() ?: 3) }
    var moodNote by remember { mutableStateOf(data?.str("mood_note") ?: "") }

    // 三围：三项都可空，保存时只写填了的那几项（网页端同口径，不填的不动）
    var bust by remember { mutableStateOf(fmt(data?.num("bust"))) }
    var waistCm by remember { mutableStateOf(fmt(data?.num("waist"))) }
    var hip by remember { mutableStateOf(fmt(data?.num("hip"))) }
    var temperature by remember { mutableStateOf(fmt(data?.num("body_temperature"))) }
    var fetalHeart by remember { mutableStateOf(data?.num("fetal_heart_rate")?.toInt()?.toString() ?: "") }
    var symptoms by remember {
        mutableStateOf(
            runCatching {
                val arr = org.json.JSONArray(data?.str("symptoms") ?: "[]")
                (0 until arr.length()).mapNotNull { i -> arr.optString(i).takeIf { it.isNotBlank() } }
            }.getOrDefault(emptyList())
        )
    }
    // 睡眠：入/起床时间从 note 的 `22:00~07:00` 里解析回来（网页端也是这么回填的）
    var bedtime by remember {
        mutableStateOf(TIME_RANGE_EXTRACT_RE.find(data?.str("note") ?: "")?.groupValues?.get(1) ?: "")
    }
    var waketime by remember {
        mutableStateOf(TIME_RANGE_EXTRACT_RE.find(data?.str("note") ?: "")?.groupValues?.get(2) ?: "")
    }
    var sleepQuality by remember { mutableStateOf(normalizeSleep(data?.str("sleep_quality"))) }
    // 正在选哪个时间：「bed」入睡 / 「wake」起床 / null 没在选
    var timePick by remember { mutableStateOf<String?>(null) }

    // 第 8 轮：四类单选项的默认值与网页端表单初值一致（none / normal / normal / normal），
    // 也就是说「什么都不点直接保存」写进去的是默认项 —— 网页端行为相同（不是没记，是记成默认）。
    var edemaLevel by remember { mutableStateOf(data?.str("edema_level")?.takeIf { it.isNotBlank() } ?: "none") }
    var discharge by remember { mutableStateOf(data?.str("vaginal_discharge")?.takeIf { it.isNotBlank() } ?: "normal") }
    var skinCondition by remember { mutableStateOf(data?.str("skin_condition")?.takeIf { it.isNotBlank() } ?: "normal") }
    var urination by remember { mutableStateOf(data?.str("urination_frequency")?.takeIf { it.isNotBlank() } ?: "normal") }
    // 便便：一个 JSON 串 `{count, consistency, color}`，网页端就是整串覆盖；缺省「正常 / 棕色」
    val stool = remember {
        runCatching { data?.str("stool_record")?.let { JSONObject(it) } }.getOrNull()
    }
    var stoolCount by remember {
        mutableStateOf(stool?.num("count")?.toInt()?.toString() ?: "")
    }
    var stoolConsistency by remember {
        mutableStateOf(stool?.str("consistency")?.takeIf { it.isNotBlank() } ?: "normal")
    }
    var stoolColor by remember {
        mutableStateOf(stool?.str("color")?.takeIf { it.isNotBlank() } ?: "brown")
    }

    // 饮食：`diet_note` 是 `[{type,content}]` 整串 JSON。
    // 网页端记录页的小弹窗是「单餐次」，保存即整串覆盖；App 这里做成**多餐次**列表
    // （对齐大弹窗 AddRecordDialog）—— 否则「编辑」一次就把当天其它餐次冲掉。
    var meals by remember {
        mutableStateOf(
            run {
                val raw = data?.str("diet_note")?.trim().orEmpty()
                if (raw.isEmpty()) {
                    listOf(DietMeal("早餐", ""))
                } else {
                    runCatching {
                        val arr = org.json.JSONArray(raw)
                        (0 until arr.length()).mapNotNull { i ->
                            arr.optJSONObject(i)?.let { o ->
                                DietMeal(o.optString("type", "早餐").ifBlank { "早餐" }, o.optString("content"))
                            }
                        }
                    }.getOrNull()?.takeIf { it.isNotEmpty() }
                        // 老格式（纯文本 diet_note）当作一条「早餐」，与网页端大弹窗的兜底一致
                        ?: listOf(DietMeal("早餐", raw))
                }
            }
        )
    }
    // 正在改哪一餐的餐次（null = 没在选）
    var mealPick by remember { mutableStateOf<Int?>(null) }

    // 运动：记录页小弹窗里类型默认「散步」、时长必填（0–300）、强度可选（不设默认）
    var exerciseType by remember {
        mutableStateOf(data?.str("exercise_type")?.takeIf { it.isNotBlank() } ?: "散步")
    }
    var exerciseDuration by remember {
        mutableStateOf(data?.num("exercise_duration")?.toInt()?.toString() ?: "")
    }
    var exerciseIntensity by remember {
        mutableStateOf(data?.str("exercise_intensity")?.takeIf { it.isNotBlank() } ?: "")
    }
    // 运动 / 用药的弹窗里都有「当天备注（可选）」，网页端就是共享的 note 列（打开时预填）
    var exerciseNote by remember { mutableStateOf(data?.str("note") ?: "") }

    // 营养补充：14 个标签多选，整串写 `supplement_record = [{name}]`
    var supplements by remember {
        mutableStateOf(
            runCatching {
                val arr = org.json.JSONArray(data?.str("supplement_record") ?: "[]")
                (0 until arr.length()).mapNotNull { i ->
                    arr.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() }
                        ?: arr.optString(i).takeIf { it.isNotBlank() }
                }
            }.getOrElse { emptyList() }
        )
    }

    // 用药：整串写 `medication = [{name, dosage, frequency}]`，回填取第一条（网页端同口径）
    val medRow = remember {
        runCatching { org.json.JSONArray(data?.str("medication") ?: "[]").optJSONObject(0) }.getOrNull()
    }
    var medName by remember { mutableStateOf(medRow?.optString("name").orEmpty()) }
    var medDosage by remember { mutableStateOf(medRow?.optString("dosage").orEmpty()) }
    var medFrequency by remember { mutableStateOf(medRow?.optString("frequency").orEmpty()) }
    var medNote by remember { mutableStateOf(data?.str("note") ?: "") }

    var habitText by remember { mutableStateOf(data?.str("habit_text") ?: "") }

    // hCG：值（mIU/mL，必填、0 不算）+ 孕周（可选，写 `hcg_weeks`）+ 当天备注（共享 note）
    var hcgValue by remember { mutableStateOf(data?.num("hcg_value")?.let { fmt(it) } ?: "") }
    var hcgWeeks by remember { mutableStateOf(data?.num("hcg_weeks")?.let { fmt(it) } ?: "") }
    var hcgNote by remember { mutableStateOf(data?.str("note") ?: "") }

    // 尿酸：值（μmol/L，必填、0 不算）+ 时段（默认「空腹」）+ 当天备注（共享 note）
    var uricAcid by remember { mutableStateOf(data?.num("uric_acid")?.let { fmt(it) } ?: "") }
    var uaPeriod by remember {
        mutableStateOf(data?.str("uric_acid_period")?.takeIf { it.isNotBlank() } ?: "空腹")
    }
    var uaNote by remember { mutableStateOf(data?.str("note") ?: "") }

    // 爱爱：整串写 `intimacy_record = {count, has_protection, protection_type}`，回填按 JSON 解析；
    // 网页端默认「无措施」、措施类型空着（选了「有措施」才出现）
    val intimacyJson = remember {
        runCatching { data?.str("intimacy_record")?.let { JSONObject(it) } }.getOrNull()
    }
    var intimacyCount by remember {
        mutableStateOf(intimacyJson?.num("count")?.toInt()?.toString() ?: "")
    }
    var intimacyHasProtection by remember {
        mutableStateOf(if (intimacyJson?.str("has_protection") == "yes") "yes" else "no")
    }
    var intimacyProtectionType by remember {
        mutableStateOf(intimacyJson?.str("protection_type")?.takeIf { it.isNotBlank() } ?: "")
    }
    var intimacyNote by remember { mutableStateOf(data?.str("note") ?: "") }

    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var confirmingClear by remember { mutableStateOf(false) }

    val dateLabel = Dates.parseDate(dateStr)?.let { Dates.md(it) } ?: dateStr

    fun save() {
        if (saving) return
        error = null
        val fields = JSONObject()
        when (kind) {
            MetricKind.WEIGHT -> {
                val v = weight.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入体重"; return }
                if (v < 30.0 || v > 200.0) { error = "体重需在 30–200 kg 之间"; return }
                fields.put("weight", v)
            }
            MetricKind.BLOOD_PRESSURE -> {
                val s = sys.trim().toIntOrNull()
                val d = dia.trim().toIntOrNull()
                if (s == null || d == null || s <= 0 || d <= 0) { error = "请输入血压值"; return }
                if (s < 60 || s > 200) { error = "收缩压需在 60–200 mmHg 之间"; return }
                if (d < 40 || d > 140) { error = "舒张压需在 40–140 mmHg 之间"; return }
                // 网页端也是按字符串提交，列的形态一直没变
                fields.put("blood_pressure_systolic", s.toString())
                fields.put("blood_pressure_diastolic", d.toString())
            }
            MetricKind.BLOOD_GLUCOSE -> {
                val v = glucose.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入血糖值"; return }
                if (v < 0.0 || v > 30.0) { error = "血糖需在 0–30 mmol/L 之间"; return }
                val key = when (glucosePeriod) {
                    "fasting" -> "blood_glucose_fasting"
                    "1h" -> "blood_glucose_1h"
                    else -> "blood_glucose_2h"
                }
                fields.put(key, v)
                // 网页端 `note: glucoseForm.note` 是无条件写入（共享 note 列，空串=清空）
                fields.put("note", glucoseNote)
            }
            MetricKind.WATER -> {
                val v = water.trim().toIntOrNull()
                if (v == null || v <= 0) { error = "请输入饮水量"; return }
                if (v < 0 || v > 5000) { error = "饮水量需在 0–5000 ml 之间"; return }
                fields.put("water_intake", v)
            }
            MetricKind.MOOD -> {
                fields.put("mood", mood)
                fields.put("mood_note", moodNote.trim().ifBlank { null } ?: JSONObject.NULL)
            }
            MetricKind.WAIST -> {
                fun pick(raw: String, label: String, min: Double, max: Double): Double? {
                    val t = raw.trim()
                    if (t.isEmpty()) return null
                    val v = t.toDoubleOrNull() ?: run { error = "${label}请填数字"; return null }
                    if (v < min || v > max) { error = "${label}需在 ${fmt(min)}–${fmt(max)} cm 之间"; return null }
                    return v
                }
                if (error != null) return
                val b = pick(bust, "胸围", 50.0, 220.0)
                if (error != null) return
                val w = pick(waistCm, "腰围", 40.0, 200.0)
                if (error != null) return
                val h = pick(hip, "臀围", 60.0, 230.0)
                if (error != null) return
                if (b == null && w == null && h == null) {
                    error = "请至少填写胸围 / 腰围 / 臀围中的一项"
                    return
                }
                // 网页端只提交有值的那几项 ⇒ 空着的那项保持库里原值，不在这里置空
                b?.let { fields.put("bust", it) }
                w?.let { fields.put("waist", it) }
                h?.let { fields.put("hip", it) }
            }
            MetricKind.TEMPERATURE -> {
                val v = temperature.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入体温"; return }
                if (v < 35.0 || v > 42.0) { error = "体温需在 35–42℃ 之间"; return }
                fields.put("body_temperature", v)
            }
            MetricKind.FETAL_HEART_RATE -> {
                val v = fetalHeart.trim().toIntOrNull()
                if (v == null || v <= 0) { error = "请输入胎心率"; return }
                if (v < 60 || v > 200) { error = "胎心率需在 60–200 bpm 之间"; return }
                fields.put("fetal_heart_rate", v)
            }
            MetricKind.SYMPTOMS -> {
                if (symptoms.isEmpty()) { error = "请选择症状"; return }
                fields.put("symptoms", org.json.JSONArray(symptoms).toString())
            }
            MetricKind.SLEEP -> {
                // 网页端：有入/起床时间才算时长（跨天 +24h，保留一位小数）；都没有就是 null
                val hours = if (bedtime.isNotBlank() && waketime.isNotBlank()) hoursText(bedtime, waketime) else null
                fields.put("sleep_hours", hours ?: JSONObject.NULL)
                fields.put("sleep_quality", sleepQuality)
                // note 复用口径同网页端：只有「本来没备注」或「备注本身就是时间范围」时才写回，
                // 用户自己写的备注（如「起夜两次」）一律保留
                val prevNote = (data?.str("note") ?: "").trim()
                if (bedtime.isNotBlank() && waketime.isNotBlank() &&
                    (prevNote.isEmpty() || TIME_RANGE_RE.matches(prevNote))
                ) {
                    fields.put("note", "$bedtime~$waketime")
                }
            }
            MetricKind.EDEMA -> fields.put("edema_level", edemaLevel.ifBlank { "none" })
            MetricKind.DISCHARGE -> fields.put("vaginal_discharge", discharge.ifBlank { "normal" })
            MetricKind.SKIN -> fields.put("skin_condition", skinCondition.ifBlank { "normal" })
            MetricKind.URINATION -> fields.put("urination_frequency", urination.ifBlank { "normal" })
            MetricKind.STOOL -> {
                // 网页端：次数必填但 **0 合法**（今天没排也算记了），0–10 之间
                val c = stoolCount.trim().toIntOrNull()
                if (c == null) { error = "请输入排便次数"; return }
                if (c < 0 || c > 10) { error = "排便次数需在 0–10 次之间"; return }
                fields.put(
                    "stool_record",
                    JSONObject()
                        .put("count", c)
                        .put("consistency", stoolConsistency.ifBlank { "normal" })
                        .put("color", stoolColor.ifBlank { "brown" })
                        .toString(),
                )
            }
            MetricKind.DIET -> {
                // 空内容的餐次不提交（网页端 `filter(m => m.content.trim())` 同口径）
                val keep = meals.filter { it.content.isNotBlank() }
                if (keep.isEmpty()) { error = "请输入饮食内容"; return }
                fields.put(
                    "diet_note",
                    org.json.JSONArray().apply {
                        keep.forEach { m -> put(JSONObject().put("type", m.type).put("content", m.content)) }
                    }.toString(),
                )
            }
            MetricKind.EXERCISE -> {
                val type = exerciseType.trim()
                if (type.isEmpty()) { error = "请选择运动类型"; return }
                // 记录页小弹窗的判据是 `if (!duration)`：空和 0 都拦（「请输入运动时长」）
                val dur = exerciseDuration.trim().toIntOrNull()
                if (dur == null || dur <= 0) { error = "请输入运动时长"; return }
                if (dur > 300) { error = "运动时长需在 0–300 分钟之间"; return }
                fields.put("exercise_type", type)
                fields.put("exercise_duration", dur)
                // 强度是可选：没选就不提交（服务端按 `!== undefined` 更新 ⇒ 保持原值）
                if (exerciseIntensity.isNotBlank()) fields.put("exercise_intensity", exerciseIntensity)
                fields.put("note", exerciseNote)
            }
            MetricKind.SUPPLEMENT -> {
                // 网页端这一项**没有**必填校验：一个都没选也会写成 `[]`（列表按「无数据」显示）
                fields.put(
                    "supplement_record",
                    org.json.JSONArray().apply {
                        supplements.forEach { put(JSONObject().put("name", it)) }
                    }.toString(),
                )
            }
            MetricKind.MEDICATION -> {
                val name = medName.trim()
                if (name.isEmpty()) { error = "请输入药品名称"; return }
                fields.put(
                    "medication",
                    org.json.JSONArray().put(
                        JSONObject()
                            .put("name", name)
                            .put("dosage", medDosage.trim())
                            .put("frequency", medFrequency.trim()),
                    ).toString(),
                )
                fields.put("note", medNote)
            }
            MetricKind.HABIT -> {
                if (habitText.isBlank()) { error = "请输入内容"; return }
                fields.put("habit_text", habitText)
            }
            MetricKind.HCG -> {
                // 网页端判据是 `if (!hcgForm.value.value)`：空与 0 都拦
                val v = hcgValue.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入HCG值"; return }
                if (v > 1_000_000.0) { error = "HCG 值需在 0–1000000 mIU/mL 之间"; return }
                fields.put("hcg_value", v)
                // 孕周可选：网页端 `hcg_weeks: weeks || undefined` ⇒ 没填就不提交（不置空原值）
                val weeksRaw = hcgWeeks.trim()
                if (weeksRaw.isNotEmpty()) {
                    val w = weeksRaw.toDoubleOrNull()
                    if (w == null || w <= 0.0) { error = "孕周请填数字"; return }
                    if (w > 42.0) { error = "孕周需在 0–42 周之间"; return }
                    fields.put("hcg_weeks", w)
                }
                fields.put("note", hcgNote)
            }
            MetricKind.URIC_ACID -> {
                // 网页端判据同 hCG：`if (!uaForm.value.value)` ⇒ 空与 0 都拦
                val v = uricAcid.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入尿酸值"; return }
                if (v < 100.0 || v > 800.0) { error = "尿酸值需在 100–800 μmol/L 之间"; return }
                fields.put("uric_acid", v)
                // 时段可选：网页端 `uaForm.value.period || undefined`；有值才写
                if (uaPeriod.isNotBlank()) fields.put("uric_acid_period", uaPeriod)
                fields.put("note", uaNote)
            }
            MetricKind.INTIMACY -> {
                // 网页端这一项**没有任何必填校验**：次数空着也能存（JSON 里 count 为 null）
                val c = intimacyCount.trim().toIntOrNull()
                if (intimacyCount.isNotBlank() && c == null) { error = "次数请填数字"; return }
                if (c != null && (c < 0 || c > 10)) { error = "次数需在 0–10 次之间"; return }
                fields.put(
                    "intimacy_record",
                    JSONObject()
                        .put("count", c ?: JSONObject.NULL)
                        .put("has_protection", intimacyHasProtection)
                        // 无措施时网页端写的是空串，不是 null
                        .put(
                            "protection_type",
                            if (intimacyHasProtection == "yes") intimacyProtectionType else "",
                        )
                        .toString(),
                )
                fields.put("note", intimacyNote)
            }
        }
        saving = true
        runCatching { app.repo.saveDaily(dateStr, fields) }
            .onSuccess {
                saving = false
                android.widget.Toast.makeText(ctx, "已保存，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                onSaved()
                onDismiss()
            }
            .onFailure {
                saving = false
                error = it.message ?: "保存失败"
            }
    }

    fun clear() {
        if (saving) return
        val fields = JSONObject()
        when (kind) {
            MetricKind.WEIGHT -> fields.put("weight", JSONObject.NULL)
            MetricKind.BLOOD_PRESSURE -> {
                fields.put("blood_pressure_systolic", JSONObject.NULL)
                fields.put("blood_pressure_diastolic", JSONObject.NULL)
            }
            MetricKind.BLOOD_GLUCOSE -> {
                fields.put("blood_glucose_fasting", JSONObject.NULL)
                fields.put("blood_glucose_1h", JSONObject.NULL)
                fields.put("blood_glucose_2h", JSONObject.NULL)
            }
            MetricKind.WATER -> fields.put("water_intake", JSONObject.NULL)
            MetricKind.MOOD -> {
                fields.put("mood", JSONObject.NULL)
                fields.put("mood_note", JSONObject.NULL)
            }
            MetricKind.WAIST -> {
                fields.put("bust", JSONObject.NULL)
                fields.put("waist", JSONObject.NULL)
                fields.put("hip", JSONObject.NULL)
            }
            MetricKind.TEMPERATURE -> fields.put("body_temperature", JSONObject.NULL)
            MetricKind.FETAL_HEART_RATE -> fields.put("fetal_heart_rate", JSONObject.NULL)
            MetricKind.SYMPTOMS -> fields.put("symptoms", JSONObject.NULL)
            MetricKind.SLEEP -> {
                fields.put("sleep_hours", JSONObject.NULL)
                fields.put("sleep_quality", JSONObject.NULL)
                // note 里的 `22:00~07:00` 是这一项的存法；用户自己写的备注不动
                val prevNote = (data?.str("note") ?: "").trim()
                if (TIME_RANGE_RE.matches(prevNote)) fields.put("note", JSONObject.NULL)
            }
            MetricKind.EDEMA -> fields.put("edema_level", JSONObject.NULL)
            MetricKind.DISCHARGE -> fields.put("vaginal_discharge", JSONObject.NULL)
            MetricKind.SKIN -> fields.put("skin_condition", JSONObject.NULL)
            MetricKind.URINATION -> fields.put("urination_frequency", JSONObject.NULL)
            MetricKind.STOOL -> fields.put("stool_record", JSONObject.NULL)
            MetricKind.DIET -> fields.put("diet_note", JSONObject.NULL)
            // 运动 / 用药的 note 是共享列：清这一项时不动 note，只清本项自己的字段
            MetricKind.EXERCISE -> {
                fields.put("exercise_type", JSONObject.NULL)
                fields.put("exercise_duration", JSONObject.NULL)
                fields.put("exercise_intensity", JSONObject.NULL)
            }
            MetricKind.SUPPLEMENT -> fields.put("supplement_record", JSONObject.NULL)
            MetricKind.MEDICATION -> fields.put("medication", JSONObject.NULL)
            MetricKind.HABIT -> fields.put("habit_text", JSONObject.NULL)
            MetricKind.HCG -> {
                fields.put("hcg_value", JSONObject.NULL)
                fields.put("hcg_weeks", JSONObject.NULL)
            }
            MetricKind.URIC_ACID -> {
                fields.put("uric_acid", JSONObject.NULL)
                fields.put("uric_acid_period", JSONObject.NULL)
            }
            // 爱爱的 note 与 hCG / 尿酸一样是共享列：清这一项只清本项字段，用户自己写的备注不动
            MetricKind.INTIMACY -> fields.put("intimacy_record", JSONObject.NULL)
        }
        saving = true
        runCatching { app.repo.pregnancyId(); app.repo.saveDaily(dateStr, fields) }
            .onSuccess {
                saving = false
                android.widget.Toast.makeText(ctx, "已清空，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                onSaved()
                onDismiss()
            }
            .onFailure {
                saving = false
                confirmingClear = false
                error = it.message ?: "清空失败"
            }
    }

    Dialog(
        onDismissRequest = { if (!saving) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
                modifier = Modifier.fillMaxWidth().widthIn(max = 420.dp),
            ) {
                Column(Modifier.heightIn(max = 620.dp)) {
                    Row(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            kind.dialogTitle,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.weight(1f))
                        Text(
                            "记到 $dateLabel",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        IconButton(onClick = { if (!saving) onDismiss() }) {
                            Icon(Icons.Outlined.Close, contentDescription = "关闭")
                        }
                    }

                    Column(
                        Modifier
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 16.dp),
                    ) {
                        when (kind) {
                            MetricKind.WEIGHT -> {
                                LabeledInput(
                                    "体重",
                                    weight,
                                    suffix = "kg",
                                    placeholder = "请输入体重",
                                    supporting = "范围 30–200 kg",
                                    onValueChange = { weight = it },
                                )
                            }
                            MetricKind.BLOOD_PRESSURE -> {
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    LabeledInput(
                                        "收缩压",
                                        sys,
                                        Modifier.weight(1f),
                                        suffix = "mmHg",
                                        placeholder = "收缩压",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { sys = it.filter { ch -> ch.isDigit() } },
                                    )
                                    LabeledInput(
                                        "舒张压",
                                        dia,
                                        Modifier.weight(1f),
                                        suffix = "mmHg",
                                        placeholder = "舒张压",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { dia = it.filter { ch -> ch.isDigit() } },
                                    )
                                }
                            }
                            MetricKind.BLOOD_GLUCOSE -> {
                                Text("测量时段", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf("fasting" to "空腹", "1h" to "餐后1h", "2h" to "餐后2h"),
                                    selected = glucosePeriod,
                                    onSelect = { picked ->
                                        glucosePeriod = picked
                                        glucose = fmt(
                                            when (picked) {
                                                "fasting" -> data?.num("blood_glucose_fasting")
                                                "1h" -> data?.num("blood_glucose_1h")
                                                else -> data?.num("blood_glucose_2h")
                                            }
                                        )
                                    },
                                )
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "血糖值",
                                    glucose,
                                    suffix = "mmol/L",
                                    placeholder = "血糖值",
                                    supporting = "只写选中这一列，其它时间段不动",
                                    onValueChange = { glucose = it },
                                )
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "当天备注（可选）",
                                    glucoseNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "可选",
                                    onValueChange = { glucoseNote = it },
                                )
                            }
                            MetricKind.WATER -> {
                                LabeledInput(
                                    "饮水量",
                                    water,
                                    suffix = "ml",
                                    placeholder = "如：1500",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "孕期建议每日饮水 1500–2000 ml",
                                    onValueChange = { water = it.filter { ch -> ch.isDigit() } },
                                )
                            }
                            MetricKind.MOOD -> {
                                Text("今天心情如何？", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                MoodChipRow(selected = mood, onSelect = { mood = it })
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "心情备注（可选）",
                                    moodNote,
                                    singleLine = false,
                                    minLines = 2,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "记录一下今天的心情…",
                                    onValueChange = { moodNote = it },
                                )
                            }
                            MetricKind.WAIST -> {
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    LabeledInput(
                                        "胸围",
                                        bust,
                                        Modifier.weight(1f),
                                        suffix = "cm",
                                        placeholder = "如：92",
                                        onValueChange = { bust = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                    LabeledInput(
                                        "腰围",
                                        waistCm,
                                        Modifier.weight(1f),
                                        suffix = "cm",
                                        placeholder = "如：85",
                                        onValueChange = { waistCm = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                    LabeledInput(
                                        "臀围",
                                        hip,
                                        Modifier.weight(1f),
                                        suffix = "cm",
                                        placeholder = "如：95",
                                        onValueChange = { hip = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                }
                                Spacer(Modifier.height(8.dp))
                                HintText("只填其中一两项也可以；建议固定时间（如晨起空腹）测量，便于前后对比")
                            }
                            MetricKind.TEMPERATURE -> {
                                LabeledInput(
                                    "体温",
                                    temperature,
                                    suffix = "℃",
                                    placeholder = "如：36.5",
                                    onValueChange = { temperature = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期正常体温略高，36.5-37.2℃为正常范围")
                            }
                            MetricKind.FETAL_HEART_RATE -> {
                                LabeledInput(
                                    "胎心率",
                                    fetalHeart,
                                    suffix = "bpm",
                                    placeholder = "110-160",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { fetalHeart = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("正常胎心范围：110-160 bpm，低于110或高于160需关注")
                            }
                            MetricKind.SYMPTOMS -> {
                                Text("今天有哪些不适？", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                MultiChipSelector(
                                    options = SYMPTOM_OPTIONS,
                                    selected = symptoms,
                                    onToggle = { s ->
                                        symptoms = if (symptoms.contains(s)) symptoms - s else symptoms + s
                                    },
                                )
                            }
                            MetricKind.SLEEP -> {
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    SleepTimeField("入睡时间", bedtime, Modifier.weight(1f)) { timePick = "bed" }
                                    SleepTimeField("起床时间", waketime, Modifier.weight(1f)) { timePick = "wake" }
                                }
                                if (bedtime.isNotBlank() && waketime.isNotBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    HintText("睡眠时长 ${fmt(hoursText(bedtime, waketime))} 小时（跨天自动 +24h）")
                                }
                                Spacer(Modifier.height(12.dp))
                                Text("睡眠质量", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    // SLEEP_QUALITY_OPTIONS 的顺序（差 / 一般 / 好），值一律英文
                                    options = listOf("poor" to "差", "fair" to "一般", "good" to "好"),
                                    selected = sleepQuality,
                                    onSelect = { sleepQuality = it },
                                )
                            }
                            MetricKind.EDEMA -> {
                                Text("水肿程度", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf(
                                        "none" to "无", "mild" to "轻度",
                                        "moderate" to "中度", "severe" to "重度",
                                    ),
                                    selected = edemaLevel,
                                    onSelect = { edemaLevel = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕晚期轻微水肿较常见，可抬高下肢、少盐饮食；若短期内明显加重，或伴头痛、视物模糊、血压升高，请立即就医")
                            }
                            MetricKind.DISCHARGE -> {
                                Text("分泌物情况", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf("normal" to "正常", "more" to "偏多", "abnormal" to "异常"),
                                    selected = discharge,
                                    onSelect = { discharge = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期分泌物增多多为正常；若出现异味、颜色异常、豆腐渣样，或伴瘙痒灼痛，请就医检查")
                            }
                            MetricKind.SKIN -> {
                                Text("皮肤状况", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf(
                                        "normal" to "正常", "stretch_marks" to "妊娠纹",
                                        "itchy" to "瘙痒", "melasma" to "色素沉着",
                                    ),
                                    selected = skinCondition,
                                    onSelect = { skinCondition = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("妊娠纹多出现在腹部与大腿，控制体重增速有帮助；若全身瘙痒（尤其手心脚心）请尽快就医排查胆汁淤积")
                            }
                            MetricKind.URINATION -> {
                                Text("排尿情况", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf("normal" to "正常", "frequent" to "尿频", "painful" to "尿痛"),
                                    selected = urination,
                                    onSelect = { urination = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕早期与孕晚期尿频多为正常（子宫压迫膀胱）；若伴尿痛、尿急或发热，可能是尿路感染，需就医")
                            }
                            MetricKind.STOOL -> {
                                LabeledInput(
                                    "排便次数",
                                    stoolCount,
                                    suffix = "次",
                                    placeholder = "次数",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–10 次；今天没排可以填 0",
                                    onValueChange = { stoolCount = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(12.dp))
                                Text("便质", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf(
                                        "hard" to "干硬", "normal" to "正常",
                                        "soft" to "偏软", "diarrhea" to "腹泻",
                                    ),
                                    selected = stoolConsistency,
                                    onSelect = { stoolConsistency = it },
                                )
                                Spacer(Modifier.height(12.dp))
                                Text("颜色", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf(
                                        "brown" to "棕色", "dark" to "深色",
                                        "green" to "绿色", "yellow" to "黄色",
                                    ),
                                    selected = stoolColor,
                                    onSelect = { stoolColor = it },
                                )
                            }
                            MetricKind.DIET -> {
                                meals.forEachIndexed { idx, meal ->
                                    Column {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            OutlinedButton(
                                                onClick = { mealPick = idx },
                                                shape = RoundedCornerShape(12.dp),
                                            ) { Text(meal.type) }
                                            Spacer(Modifier.weight(1f))
                                            if (meals.size > 1) {
                                                IconButton(
                                                    onClick = {
                                                        meals = meals.toMutableList().also { it.removeAt(idx) }
                                                    },
                                                ) {
                                                    Icon(
                                                        Icons.Outlined.Close,
                                                        contentDescription = "删除这一餐",
                                                        tint = MaterialTheme.colorScheme.error,
                                                        modifier = Modifier.size(18.dp),
                                                    )
                                                }
                                            }
                                        }
                                        LabeledInput(
                                            "吃了什么",
                                            meal.content,
                                            singleLine = false,
                                            minLines = 2,
                                            keyboardType = KeyboardType.Text,
                                            placeholder = "记录吃了什么…",
                                            onValueChange = { v ->
                                                meals = meals.toMutableList().also {
                                                    it[idx] = it[idx].copy(content = v)
                                                }
                                            },
                                        )
                                    }
                                    Spacer(Modifier.height(10.dp))
                                }
                                OutlinedButton(
                                    onClick = {
                                        // 与网页端 addDietMeal 同口径：优先用第一个还没占用的餐次，占满则加餐
                                        val used = meals.map { it.type }
                                        val next = MEAL_TYPES.firstOrNull { it !in used } ?: "加餐"
                                        meals = meals + DietMeal(next, "")
                                    },
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                ) { Text("＋ 添加一餐") }
                                Spacer(Modifier.height(8.dp))
                                HintText("空着内容的餐次不会提交；只记一餐也可以")
                            }
                            MetricKind.EXERCISE -> {
                                LabeledInput(
                                    "运动类型",
                                    exerciseType,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如 散步、瑜伽、游泳",
                                    onValueChange = { exerciseType = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                ChipSelector(
                                    options = EXERCISE_TYPES.map { it to it },
                                    selected = exerciseType,
                                    onSelect = { exerciseType = it },
                                )
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "运动时长",
                                    exerciseDuration,
                                    suffix = "分钟",
                                    placeholder = "分钟",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–300 分钟",
                                    onValueChange = { exerciseDuration = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(12.dp))
                                Text("强度感受（可选）", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf("轻松" to "轻松", "中等" to "中等", "较累" to "较累"),
                                    selected = exerciseIntensity.takeIf { it.isNotBlank() },
                                    onSelect = { exerciseIntensity = it },
                                )
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "当天备注（可选）",
                                    exerciseNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "可选",
                                    onValueChange = { exerciseNote = it },
                                )
                            }
                            MetricKind.SUPPLEMENT -> {
                                DoseHint("长期按医嘱吃的（如叶酸、钙片）请到「用药/补充」建计划 —— 到点自动提醒、吃完打卡。这里只做临时补记。")
                                Spacer(Modifier.height(12.dp))
                                Text("今日补充（可多选）", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                MultiChipSelector(
                                    options = SUPPLEMENT_OPTIONS,
                                    selected = supplements,
                                    onToggle = { s ->
                                        supplements = if (supplements.contains(s)) supplements - s else supplements + s
                                    },
                                )
                            }
                            MetricKind.MEDICATION -> {
                                DoseHint("长期按医嘱吃的（如优甲乐）请到「用药/补充」建计划 —— 到点自动提醒、吃完打卡。这里只做临时补记。")
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "药品名称",
                                    medName,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：叶酸片、对乙酰氨基酚",
                                    onValueChange = { medName = it },
                                )
                                Spacer(Modifier.height(10.dp))
                                LabeledInput(
                                    "剂量",
                                    medDosage,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：500mg、1 片",
                                    onValueChange = { medDosage = it },
                                )
                                Spacer(Modifier.height(10.dp))
                                LabeledInput(
                                    "服用频次",
                                    medFrequency,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：一日三次、按需",
                                    onValueChange = { medFrequency = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期用药前请先咨询医生或药师；已确诊疾病需长期服药的，不要自行停药或减量")
                                Spacer(Modifier.height(10.dp))
                                LabeledInput(
                                    "当天备注（可选）",
                                    medNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：医生开的、饭后服用",
                                    onValueChange = { medNote = it },
                                )
                            }
                            MetricKind.HABIT -> {
                                LabeledInput(
                                    "今日完成的好习惯",
                                    habitText,
                                    singleLine = false,
                                    minLines = 3,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：喝了8杯水、散步30分钟、吃了叶酸…",
                                    onValueChange = { habitText = it },
                                )
                            }
                            MetricKind.HCG -> {
                                LabeledInput(
                                    "HCG 值",
                                    hcgValue,
                                    suffix = "mIU/mL",
                                    placeholder = "如：50000",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–1000000 mIU/mL",
                                    onValueChange = { hcgValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "孕周（可选，用于参考范围）",
                                    hcgWeeks,
                                    suffix = "周",
                                    placeholder = "如：6",
                                    supporting = "可留空；填了才写入 hcg_weeks",
                                    onValueChange = { hcgWeeks = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕3-4周: 50-500 | 孕4-5周: 100-5000 | 孕5-6周: 1000-50000 | 孕6-8周达峰值后逐渐下降")
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "当天备注（可选）",
                                    hcgNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：翻倍情况、医生建议等",
                                    onValueChange = { hcgNote = it },
                                )
                            }
                            MetricKind.URIC_ACID -> {
                                LabeledInput(
                                    "尿酸值",
                                    uricAcid,
                                    suffix = "μmol/L",
                                    placeholder = "如：350",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 100–800 μmol/L",
                                    onValueChange = { uricAcid = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(12.dp))
                                Text("测量时段", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = UA_PERIODS.map { it to it },
                                    selected = uaPeriod,
                                    onSelect = { uaPeriod = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("正常参考值：非孕期 150-360 μmol/L；孕期可能略高，>420需关注")
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "当天备注（可选）",
                                    uaNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：是否空腹、医生建议等",
                                    onValueChange = { uaNote = it },
                                )
                            }
                            MetricKind.INTIMACY -> {
                                LabeledInput(
                                    "次数",
                                    intimacyCount,
                                    suffix = "次",
                                    placeholder = "次数",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–10 次；留空也能保存",
                                    onValueChange = { intimacyCount = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(12.dp))
                                Text("是否有避孕措施", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(6.dp))
                                ChipSelector(
                                    options = listOf("no" to "无措施", "yes" to "有措施"),
                                    selected = intimacyHasProtection,
                                    onSelect = { intimacyHasProtection = it },
                                )
                                if (intimacyHasProtection == "yes") {
                                    Spacer(Modifier.height(12.dp))
                                    Text("措施类型", style = MaterialTheme.typography.labelLarge)
                                    Spacer(Modifier.height(6.dp))
                                    ChipSelector(
                                        options = PROTECTION_TYPES,
                                        selected = intimacyProtectionType.takeIf { it.isNotBlank() },
                                        onSelect = { intimacyProtectionType = it },
                                    )
                                }
                                Spacer(Modifier.height(12.dp))
                                LabeledInput(
                                    "当天备注（可选）",
                                    intimacyNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "可选",
                                    onValueChange = { intimacyNote = it },
                                )
                            }
                        }

                        error?.let { msg ->
                            Spacer(Modifier.height(8.dp))
                            Text(
                                msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        Spacer(Modifier.height(8.dp))
                    }

                    Row(
                        Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp, bottom = 12.dp, top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (hasData) {
                            TextButton(onClick = { confirmingClear = true }, enabled = !saving) {
                                Text("清空这一项", color = MaterialTheme.colorScheme.error)
                            }
                        }
                        Spacer(Modifier.weight(1f))
                        OutlinedButton(
                            onClick = { if (!saving) onDismiss() },
                            shape = RoundedCornerShape(20.dp),
                            enabled = !saving,
                        ) { Text("取消") }
                        Spacer(Modifier.width(8.dp))
                        Button(
                            onClick = { save() },
                            shape = RoundedCornerShape(20.dp),
                            enabled = !saving,
                        ) { Text(if (saving) "保存中…" else "保存") }
                    }
                }
            }
        }
    }

    if (confirmingClear) {
        AlertDialog(
            onDismissRequest = { confirmingClear = false },
            title = { Text("清空「${kind.title}」？") },
            text = { Text("${dateLabel}这一天的${kind.title}会被置空并同步到 NAS（另一端的这一天也会跟着空）。") },
            confirmButton = {
                TextButton(onClick = { confirmingClear = false; clear() }) {
                    Text("清空", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmingClear = false }) { Text("取消") }
            },
            // 网页端确认弹窗是纯白卡片，M3 默认的 surfaceContainerHigh 会带一点粉调
            containerColor = MaterialTheme.colorScheme.surface,
        )
    }

    // 睡眠时间选择：48 个半小时档位，选完自动关
    timePick?.let { which ->
        AlertDialog(
            onDismissRequest = { timePick = null },
            title = { Text(if (which == "bed") "入睡时间" else "起床时间") },
            text = {
                LazyColumn(Modifier.height(420.dp)) {
                    items(HALF_HOUR_TIMES) { t ->
                        val current = if (which == "bed") bedtime else waketime
                        Text(
                            t,
                            style = MaterialTheme.typography.bodyLarge,
                            fontWeight = if (t == current) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (t == current) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    if (which == "bed") bedtime = t else waketime = t
                                    timePick = null
                                }
                                .padding(vertical = 12.dp),
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { timePick = null }) { Text("取消") }
            },
            containerColor = MaterialTheme.colorScheme.surface,
        )
    }

    // 餐次选择：4 个固定档位，白卡列表（DropdownMenu 在全屏 Dialog 里弹不出来，第 7 轮踩过）
    mealPick?.let { idx ->
        AlertDialog(
            onDismissRequest = { mealPick = null },
            title = { Text("餐次") },
            text = {
                Column {
                    MEAL_TYPES.forEach { t ->
                        val current = meals.getOrNull(idx)?.type
                        Text(
                            t,
                            style = MaterialTheme.typography.bodyLarge,
                            fontWeight = if (t == current) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (t == current) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    if (idx in meals.indices) {
                                        meals = meals.toMutableList().also { it[idx] = it[idx].copy(type = t) }
                                    }
                                    mealPick = null
                                }
                                .padding(vertical = 12.dp),
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { mealPick = null }) { Text("取消") }
            },
            containerColor = MaterialTheme.colorScheme.surface,
        )
    }
}

/**
 * 网页端 `.qf-dose-hint` 的同款提示条：浅蓝底 + 左侧 3dp 蓝色竖线 + 蓝字。
 * 文案把「长期按医嘱吃的」引导到「用药/补充」计划页；App 里没有可点的链接，
 * 所以只保留纯文字（计划页在首页「今日用药」卡片里能进去）。
 */
@Composable
private fun DoseHint(text: String) {
    val tint = Pj.c(0xFFF4F8FF)
    val accent = Pj.c(0xFF4FB6E8)
    val ink = Pj.c(0xFF17709B)
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = ink,
        modifier = Modifier
            .fillMaxWidth()
            .drawBehind {
                drawRoundRect(color = tint, cornerRadius = CornerRadius(8.dp.toPx(), 8.dp.toPx()))
                drawRect(
                    color = accent,
                    topLeft = Offset(0f, 0f),
                    size = Size(3.dp.toPx(), size.height),
                )
            }
            .padding(start = 12.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
    )
}

/** 网页端 `.form-hint` 的同款：浅蓝底小字提示 */
@Composable
private fun HintText(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/**
 * 心情 1–5 的选择按钮行，对齐网页端 `RecordView.vue` 的 `.mood-btn-row` / `.mood-pick-btn`
 * （L271–279 / L1759–1784）：`gap 6px`、`padding 6px 14px`、`border 1.5px`、`border-radius 20px`、
 * `font-size 13px`，选中态是品牌粉底 + 白字。没用 `FilterChip` 是因为 Material3 的 chip 自带
 * 16dp 内边距与 14sp 粗体，比网页端宽一截，五个选项在 448dp 上会被挤成 4+1 两行。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MoodChipRow(selected: Int, onSelect: (Int) -> Unit) {
    val primary = MaterialTheme.colorScheme.primary
    val borderIdle = Pj.c(0xFFE2E8F0)
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        moodOptions.forEach { (value, label) ->
            val active = selected == value
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(20.dp))
                    .background(if (active) primary else Color.Transparent)
                    .border(1.5.dp, if (active) primary else borderIdle, RoundedCornerShape(20.dp))
                    .clickable { onSelect(value) }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
            ) {
                Text(
                    label,
                    fontSize = 13.sp,
                    color = if (active) Color.White else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

private val moodOptions = listOf(
    1 to "😢 很差",
    2 to "😔 不好",
    3 to "😐 一般",
    4 to "😊 不错",
    5 to "😄 很好",
)

/** 症状类的多选标签（ChipSelector 是单选，这里单独做多选，点选顺序即提交顺序） */@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MultiChipSelector(
    options: List<String>,
    selected: List<String>,
    onToggle: (String) -> Unit,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        options.forEach { opt ->
            FilterChip(
                selected = selected.contains(opt),
                onClick = { onToggle(opt) },
                label = { Text(opt, style = MaterialTheme.typography.labelLarge) },
            )
        }
    }
}

/**
 * 睡眠的入/起床时间：网页端是 00:00–23:30 每 30 分钟一档的下拉，这里点开一个只列这 48 个
 * 时间的白色选择卡（不用 DropdownMenu —— 它在全屏 Dialog 里弹不出来，实测点不动）。
 */
@Composable
private fun SleepTimeField(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit,
) {
    Column(modifier) {
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(4.dp))
        OutlinedButton(
            onClick = onOpen,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                value.ifBlank { "选择" },
                style = MaterialTheme.typography.bodyMedium,
                color = if (value.isBlank()) {
                    MaterialTheme.colorScheme.onSurfaceVariant
                } else {
                    MaterialTheme.colorScheme.onSurface
                },
            )
        }
    }
}
