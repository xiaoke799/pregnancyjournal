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
import com.xiaoke799.pregnancyjournal.data.WeightU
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
 * 图标：网页端五类给的是 `<AppIcon name="weight|timer|heart|clipboard|thermometer">`（2px 描边线稿），
 * 其余是彩色字符。第 197 轮把那五个线稿按 `components/common/AppIcon.vue` 的 pathData 画出来了
 * （见 `LineIcons.kt` + [RecordGlyph]），不再一律用 emoji 顶替——之前体重行是「⚖️ 秤」、宫缩行是
 * 「⏱️ 秒表」，跟网页第一行就差一个字形。
 *
 * [menuLabel]：网页端 `RecordView.vue` 的「＋ 添加」下拉用的是 `quickTypes` 的文案，
 * 与 27 行列表的 `allCategories` 文案**本来就有四个不一样**（胎心 / 饮食 / 补充剂 / 血糖），
 * 两处都照原样，不要统一成一个词。
 */
data class RecordCategory(
    val type: String,
    val emoji: String,
    val label: String,
    val color: Color,
    /** 「＋ 添加」下拉里的文案，默认与列表标签相同 */
    val menuLabel: String = label,
    /**
     * 这个字形要不要走「网页端线稿」。
     *
     * 网页端 `allCategories` 里有五个类型给的是**图标名**（`weight/timer/heart/clipboard/thermometer`），
     * 其余给的是**字符**。本工程为了复用同一套 `emoji` 字段，把前五个折算成了对应的字符
     * （`⚖️/⏱️/❤️/📋/🌡️`）再由 [webIconOf] 映射成线稿。
     *
     * 第 230 轮：网页新增的「胎儿估重」用的也是 `⚖️` **字符**（不是 `weight` 图标）——
     * 若照样走映射，App 这边会画成体重那条线稿秤，和网页的 emoji 秤不是同一个字形。
     * 所以这里加一个开关：`lineIcon=false` 表示「这个 `⚖️` 是字符，别映射成线稿」。
     */
    val lineIcon: Boolean = true,
)

/**
 * 网页端 [`AppIcon`] 里那五个「记录类型线稿」在本工程对应的矢量；
 * 其余类型返回 null，仍按彩色字符渲染（与网页端的 glyph 兜底同一条规则）。
 */
fun webIconOf(
    emoji: String,
    lineIcon: Boolean = true,
): androidx.compose.ui.graphics.vector.ImageVector? {
    if (!lineIcon) return null
    return when (emoji) {
        "⚖️" -> LineIconWeight
        "⏱️" -> LineIconTimer
        "❤️" -> LineIconHeart
        "📋" -> LineIconClipboard
        "🌡️" -> LineIconThermometer
        else -> null
    }
}

/**
 * 一个分类字形：有网页线稿就画线稿（尺寸 / 颜色与网页端 `AppIcon :size` 一致），否则写字形。
 *
 * `iconSize` 取网页端传的 `:size`（列表 20 / 下拉 18 / 预览卡 18），`fontSize` 取网页端 CSS 的
 * `font-size`（三者都是 18px；列表行同款 18px）。
 */
@Composable
fun RecordGlyph(
    emoji: String,
    iconSize: androidx.compose.ui.unit.Dp,
    fontSize: androidx.compose.ui.unit.TextUnit,
    tint: Color = androidx.compose.material3.LocalContentColor.current,
    lineIcon: Boolean = true,
) {
    val vec = webIconOf(emoji, lineIcon)
    if (vec != null) {
        Icon(vec, contentDescription = null, tint = tint, modifier = Modifier.size(iconSize))
    } else {
        Text(glyph(emoji), fontSize = fontSize, lineHeight = fontSize, color = tint)
    }
}

/**
 * 老系统上画不出来的 emoji 兜底（第 96 轮）。
 *
 * 网页端这几类用的是 Unicode 11/12 的新 emoji（🩺🦶🦵🩸🧬🧪），浏览器自己带字体所以哪儿都能画；
 * Android 的 emoji 是跟系统版本绑的 —— API 26（Android 8.0）只到 Emoji 5.0，
 * 实测记录页这两行直接变成豆腐块 ▯（见 `.verify/<round>-01-records-after.png` 的血压 / 胎动）。
 * 这里给老版本换一个语义相近、且 Emoji 1.0 就有的字形，新系统仍用网页端原字形。
 */
private val LEGACY_EMOJI: Map<String, Pair<Int, String>> = mapOf(
    "🩺" to (29 to "💓"),
    "🩸" to (29 to "💉"),
    "🦶" to (28 to "👣"),
    "🦵" to (28 to "💦"),
    "🧬" to (28 to "🔬"),
    "🧪" to (28 to "⚗️"),
    // 第 230 轮新增字形：🧫（培养皿，Emoji 11.0/API 28）、🧲（磁铁，Emoji 11.0/API 28）
    "🧫" to (28 to "🔬"),
    "🧲" to (28 to "🔩"),
)

/**
 * 把网页端字形按系统版本折算：版本不够就退回 [LEGACY_EMOJI]，没有对应项原样返回。
 *
 * 预览卡（`PreviewItem` 里直接写字形）也走这里，所以入口做成「emoji → emoji」而不是挂在分类上。
 */
fun glyph(emoji: String): String {
    val alt = LEGACY_EMOJI[emoji] ?: return emoji
    return if (android.os.Build.VERSION.SDK_INT >= alt.first) emoji else alt.second
}

/** 当前系统能画出来的字形 */
val RecordCategory.glyph: String get() = glyph(emoji)


/**
 * 记录页用到的网页端颜色真值（第 96 轮逐屏对齐时引入）。
 *
 * 网页端整页走 CSS 变量，App 这边原来一律用 MaterialTheme 的「语义色」近似，深色没问题，
 * 但亮色下 `onSurface #241A18` / `onSurfaceVariant #54433F` 比真源 `#1F1730` / `#5C5275`
 * 明显偏棕（对屏看能看出灰字的颜色不一样）。这里直接照抄 `styles/variables.css` 的取值，
 * 深色仍由 [Pj.c] 折算（`#efe7ef`→`#2c2640` 是 [Pj] 亮度锚点里写死的一档）。
 *
 * **必须是 `@Composable get()`，不能写成 `val X = Pj.c(...)`**：`Pj.c` 读的是
 * `Pj.dark` 这个 `mutableStateOf`，写死在顶层 val 里就只在**类初始化那一刻**算一次
 * （App 冷启动是浅色 ⇒ 永远拿到浅色值），深色下整页白卡片、深字压深底（第 96 轮实拍
 * `.verify/<round>-16` 就是这样，改 getter 后恢复）。做成 getter 后每次读取都在组合期订阅
 * 主题状态，切主题即时生效，这是 [Palette] 文档里写明的唯一正确用法。
 */
internal val RecLine: Color @Composable get() = Pj.c(0xFFEFE7EF)     // --border-color
internal val RecCard: Color @Composable get() = Pj.c(0xFFFFFFFF)     // --bg-card
internal val RecInk: Color @Composable get() = Pj.c(0xFF1F1730)      // --text-color
internal val RecInk2: Color @Composable get() = Pj.c(0xFF5C5275)     // --text-secondary
internal val RecInk3: Color @Composable get() = Pj.c(0xFF6B6480)     // --text-hint
internal val RecPrimary: Color @Composable get() = Pj.c(0xFFC44680)  // --primary-color

val RECORD_CATEGORIES: List<RecordCategory> = listOf(
    RecordCategory("weight", "⚖️", "体重", Pj.c(0xFFA78BFA)),
    RecordCategory("blood_pressure", "🩺", "血压", Pj.c(0xFFEF4444)),
    RecordCategory("fetal_movement", "🦶", "胎动", Pj.c(0xFFA78BFA)),
    RecordCategory("contraction", "⏱️", "宫缩", Pj.c(0xFFF43F5E)),
    RecordCategory("fetal_heart_rate", "❤️", "测胎心", Pj.c(0xFFF472B6), menuLabel = "胎心"),
    RecordCategory("temperature", "🌡️", "体温", Pj.c(0xFFEF4444)),
    RecordCategory("waist", "📏", "三围", Pj.c(0xFF14B8A6)),
    // 第 230 轮跟进网页端 `1f4ea82`：产检 / B 超测量 7 项（宫高 / 腹围 / 胎位 / 宫颈长度 / 羊水指数 /
    // 脐动脉 S/D / 胎儿估重）。位置照 `record-types.ts` —— 插在「三围」之后、「水肿」之前。
    // 胎儿估重网页给的是 `⚖️` **字符**（不是 `weight` 线稿）⇒ lineIcon=false。
    // 第 267 轮跟进网页端 `7b09b31`：新增「孕囊」（B 超孕囊平均直径 mm，孕早期核对孕周用），
    // 位置照 `record-types.ts` —— 产检 · B超组**首位**、扁平分类型里插在「三围」之后。
    // 图标 `🫧` 是字符；颜色 #ec4899（与 App 的 Pj 令牌同值）。
    RecordCategory("gestational_sac", "🫧", "孕囊", Pj.c(0xFFEC4899)),
    RecordCategory("fundal_height", "📐", "宫高", Pj.c(0xFF0EA5E9)),
    RecordCategory("abdominal_girth", "🎯", "腹围", Pj.c(0xFF14B8A6)),
    RecordCategory("fetal_position", "👶", "胎位", Pj.c(0xFF6366F1)),
    RecordCategory("cervical_length", "📏", "宫颈长度", Pj.c(0xFF8B5CF6)),
    RecordCategory("amniotic_fluid_index", "💧", "羊水指数", Pj.c(0xFF06B6D4)),
    RecordCategory("umbilical_sd", "🔄", "脐动脉S/D", Pj.c(0xFFF97316)),
    RecordCategory("fetal_weight_est", "⚖️", "胎儿估重", Pj.c(0xFFEC4899), lineIcon = false),
    RecordCategory("edema", "🦵", "水肿", Pj.c(0xFF0EA5E9)),
    RecordCategory("symptoms", "📋", "症状", Pj.c(0xFF34D399)),
    RecordCategory("discharge", "💧", "分泌物", Pj.c(0xFF06B6D4)),
    RecordCategory("skin", "✨", "皮肤状况", Pj.c(0xFFD946EF)),
    RecordCategory("urination", "🚻", "排尿情况", Pj.c(0xFF22D3EE)),
    RecordCategory("stool", "💩", "便便", Pj.c(0xFFA3E635)),
    RecordCategory("sleep", "😴", "睡眠", Pj.c(0xFF818CF8)),
    RecordCategory("water", "💧", "饮水", Pj.c(0xFF38BDF8)),
    RecordCategory("diet", "🍎", "饮食备注", Pj.c(0xFFFB923C), menuLabel = "饮食"),
    RecordCategory("exercise", "🏃", "运动", Pj.c(0xFF22C55E)),
    RecordCategory("supplement", "💊", "营养补充", Pj.c(0xFF06B6D4), menuLabel = "补充剂"),
    RecordCategory("medication", "💊", "用药", Pj.c(0xFF9333EA)),
    RecordCategory("habit", "✅", "好习惯", Pj.c(0xFF6366F1)),
    // 第 128 轮：列表名照 record-types.ts 的 `label: '孕期血糖'`；`RecordView` 的 quickTypes 里是「血糖」，
    // 两处文案本来就不一样（一个在 27 行列表，一个在快捷入口），别统一成同一个词。
    RecordCategory(
        "blood_glucose", "🩸", "孕期血糖", Pj.c(0xFFF59E0B), menuLabel = "血糖",
    ),
    RecordCategory("hcg", "🧬", "hCG", Pj.c(0xFF8B5CF6)),
    // 第 229 轮跟进网页端 `285ef87`：早孕激素化验三项（孕酮 / 雌二醇 / 促黄体生成素）。
    // 顺序紧跟 hCG、排在尿酸之前 —— 与 record-types.ts / RecordView quickTypes 的插入位置一致。
    RecordCategory("progesterone", "🧪", "孕酮", Pj.c(0xFFD946EF)),
    RecordCategory("estradiol", "🌸", "雌二醇", Pj.c(0xFFEC4899)),
    RecordCategory("lh", "🧫", "促黄体生成素", Pj.c(0xFFF97316)),
    // 第 230 轮跟进网页端 `1f4ea82`：孕期常见化验 6 项（血红蛋白 / 促甲状腺激素 / 铁蛋白 /
    // 维生素D / 糖化血红蛋白 / 总胆汁酸）。位置照 `record-types.ts` —— 插在「促黄体生成素」之后、
    // 「尿酸」之前。
    RecordCategory("hemoglobin", "🩸", "血红蛋白", Pj.c(0xFFEF4444)),
    RecordCategory("tsh", "🦋", "促甲状腺激素", Pj.c(0xFFD946EF)),
    RecordCategory("ferritin", "🧲", "铁蛋白", Pj.c(0xFFF59E0B)),
    RecordCategory("vitamin_d", "☀️", "维生素D", Pj.c(0xFFEAB308)),
    RecordCategory("hba1c", "🍬", "糖化血红蛋白", Pj.c(0xFFF43F5E)),
    RecordCategory("bile_acid", "🧪", "总胆汁酸", Pj.c(0xFFA855F7)),
    RecordCategory("uric_acid", "🧪", "尿酸", Pj.c(0xFFEC4899)),
    RecordCategory("mood", "😊", "心情", Pj.c(0xFFF87171)),
    RecordCategory("plan", "📌", "计划", Pj.c(0xFF14B8A6)),
    RecordCategory("intimacy", "💑", "爱爱", Pj.c(0xFFF43F5E)),
)

fun categoryOf(type: String): RecordCategory? = RECORD_CATEGORIES.firstOrNull { it.type == type }

/**
 * 「管理记录项」弹窗的展示分组 —— 逐条对着 `record-types.ts` 的 `recordTypeGroups`（第 230 轮）。
 *
 * 记录项涨到 42 个后平铺一长列不好找，网页端按「基础体征 / 产检·B超 / 化验指标 / 日常记录」
 * 分成四组，每组可「全隐藏 / 全显示」。
 *
 * ⚠️ 这**只影响弹窗里的摆放**，不改变 [RECORD_CATEGORIES] 的全局顺序（记录列表 / 快捷菜单 /
 * 统计仍按全局顺序）。
 */
data class RecordTypeGroup(val key: String, val label: String, val types: List<String>)

val RECORD_TYPE_GROUPS: List<RecordTypeGroup> = listOf(
    RecordTypeGroup(
        "body", "基础体征",
        listOf(
            "weight", "blood_pressure", "fetal_heart_rate", "temperature",
            "waist", "fetal_movement", "contraction", "edema",
        ),
    ),
    RecordTypeGroup(
        "checkup", "产检 · B超",
        listOf(
            // 第 267 轮：孕囊照网页端 `recordTypeGroups.checkup` 放在组内首位
            "gestational_sac",
            "fundal_height", "abdominal_girth", "fetal_position", "cervical_length",
            "amniotic_fluid_index", "umbilical_sd", "fetal_weight_est",
        ),
    ),
    RecordTypeGroup(
        "lab", "化验指标",
        listOf(
            "blood_glucose", "hcg", "progesterone", "estradiol", "lh",
            "hemoglobin", "tsh", "ferritin", "vitamin_d", "hba1c", "bile_acid", "uric_acid",
        ),
    ),
    RecordTypeGroup(
        "daily", "日常记录",
        listOf(
            "symptoms", "discharge", "skin", "urination", "stool", "sleep", "water", "diet",
            "exercise", "supplement", "medication", "habit", "mood", "plan", "intimacy",
        ),
    ),
)

/**
 * 把分类按 [RECORD_TYPE_GROUPS] 摆好；组内顺序仍是全局顺序。
 *
 * 兜底与网页端一致：将来新增的类型若忘了登记进分组表，落到末尾「其他」组里 ——
 * 绝不少掉一个开关（网页端 `verify_record_entrypoints` 也会判红提醒补登记）。
 */
fun recordGroupsOf(
    categories: List<RecordCategory> = RECORD_CATEGORIES,
): List<Pair<String, List<RecordCategory>>> {
    val out = RECORD_TYPE_GROUPS.map { g ->
        g.label to categories.filter { g.types.contains(it.type) }
    }.filter { it.second.isNotEmpty() }
    val known = RECORD_TYPE_GROUPS.flatMap { it.types }.toSet()
    val rest = categories.filter { !known.contains(it.type) }
    return if (rest.isEmpty()) out else out + ("其他" to rest)
}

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
    // 自定义记录项（第 231 轮）：取值在 `daily_record.custom_records` 那一列 JSON 里
    if (type.startsWith(CustomRecords.TYPE_PREFIX)) {
        if (r == null) return false
        return CustomRecords.valueOf(r, type.removePrefix(CustomRecords.TYPE_PREFIX)) != null
    }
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
        // 第 230 轮：7 项产检 / B超 + 6 项化验（网页 `hasDataForType` 一律 `!!r.xxx`）
        // 第 267 轮：孕囊同口径（网页 `case 'gestational_sac': return any((r) => num(r,'gestational_sac'))`）
        // 第 319 轮：NAS v0.0.40 后只填三径（`gestational_sac_size`）同样是「这一项有数据」——
        // 网页 `RecordView` 预览与列表也按 `gestational_sac || gestational_sac_size` 判。
        "gestational_sac" -> r.filled("gestational_sac") || r.filled("gestational_sac_size")
        "fundal_height" -> r.filled("fundal_height")
        "abdominal_girth" -> r.filled("abdominal_girth")
        "fetal_position" -> r.filled("fetal_position")
        "cervical_length" -> r.filled("cervical_length")
        "amniotic_fluid_index" -> r.filled("amniotic_fluid_index")
        "umbilical_sd" -> r.filled("umbilical_sd")
        "fetal_weight_est" -> r.filled("fetal_weight_est")
        "hemoglobin" -> r.filled("hemoglobin")
        "tsh" -> r.filled("tsh")
        "ferritin" -> r.filled("ferritin")
        "vitamin_d" -> r.filled("vitamin_d")
        "hba1c" -> r.filled("hba1c")
        "bile_acid" -> r.filled("bile_acid")
        "hcg" -> r.filled("hcg_value")
        "progesterone" -> r.filled("progesterone")
        "estradiol" -> r.filled("estradiol")
        "lh" -> r.filled("lh")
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

/** 与 RecordList.vue 的 `getPreview` 一一对应（多段拼接、空值不外露） */
fun categoryPreview(
    type: String,
    r: JSONObject?,
    plans: List<Row> = emptyList(),
    // 第 256 轮：体重按设备偏好单位展示（库里永远是 kg，`WeightU.displayText` 负责换算）
    weightUnit: String = WeightU.KG,
): String {
    // 计划：优先展示当天待办的第一条 —— 「时间 标题前 22 字」+ 多条时的「等 N 项」
    if (type == "plan" && plans.isNotEmpty()) {
        val first = plans.first().data
        val time = first.str("trigger_time")?.take(5)?.let { if (it.isNotBlank()) "$it " else "" } ?: ""
        val title = (first.str("title") ?: "").take(22)
        val more = if (plans.size > 1) " 等 ${plans.size} 项" else ""
        return time + title + more
    }
    // 自定义记录项（第 231 轮）：数值带单位、文本/选项原样（网页端 `customRecordValue` + 单位拼接）
    if (type.startsWith(CustomRecords.TYPE_PREFIX)) {
        if (r == null) return ""
        val id = type.removePrefix(CustomRecords.TYPE_PREFIX)
        val v = CustomRecords.valueOf(r, id) ?: return ""
        return CustomRecords.displayValue(CustomRecords.typeOf(id), v)
    }
    if (r == null) return ""
    val s = { k: String -> r.str(k) }
    val n = { k: String -> r.num(k) }
    return when (type) {
        "weight" -> n("weight")?.let { WeightU.displayText(it, weightUnit) } ?: ""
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
                moodEmojiOf(m) + if (note.isNotBlank()) " $note" else ""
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
        // 早孕激素三项（第 229 轮）：网页端 `getPreview` 就是「值 + 单位」，没有附注
        "progesterone" -> n("progesterone")?.let { "${trim(it)} ng/mL" } ?: ""
        "estradiol" -> n("estradiol")?.let { "${trim(it)} pg/mL" } ?: ""
        "lh" -> n("lh")?.let { "${trim(it)} mIU/mL" } ?: ""
        // 第 230 轮：7 项产检 / B超 + 6 项化验，文案照 `RecordList.vue` 的 `getPreview`。
        // 注意「脐动脉S/D」列表里带 `S/D ` 前缀（而今日预览卡只显示数字，见 RecordsScreen 的 previewItems）
        // 第 267 轮：孕囊照 `RecordList.vue` —— `r.gestational_sac ? \`${r.gestational_sac} mm\` : ''`
        "gestational_sac" -> n("gestational_sac")?.let { "${trim(it)} mm" } ?: ""
        "fundal_height" -> n("fundal_height")?.let { "${trim(it)} cm" } ?: ""
        "abdominal_girth" -> n("abdominal_girth")?.let { "${trim(it)} cm" } ?: ""
        "fetal_position" -> s("fetal_position") ?: ""
        "cervical_length" -> n("cervical_length")?.let { "${trim(it)} mm" } ?: ""
        "amniotic_fluid_index" -> n("amniotic_fluid_index")?.let { "${trim(it)} cm" } ?: ""
        "umbilical_sd" -> n("umbilical_sd")?.let { "S/D ${trim(it)}" } ?: ""
        "fetal_weight_est" -> n("fetal_weight_est")?.let { "${trim(it)} g" } ?: ""
        "hemoglobin" -> n("hemoglobin")?.let { "${trim(it)} g/L" } ?: ""
        "tsh" -> n("tsh")?.let { "${trim(it)} mIU/L" } ?: ""
        "ferritin" -> n("ferritin")?.let { "${trim(it)} ng/mL" } ?: ""
        "vitamin_d" -> n("vitamin_d")?.let { "${trim(it)} ng/mL" } ?: ""
        "hba1c" -> n("hba1c")?.let { "${trim(it)} %" } ?: ""
        "bile_acid" -> n("bile_acid")?.let { "${trim(it)} μmol/L" } ?: ""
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
 * 分类条目列表 —— **通栏平铺**，不是一张大圆角卡（第 96 轮改正）。
 * （第 230 轮起是 42 类：网页端 `allCategories` 加了产检/B超 7 项 + 化验 6 项。）
 *
 * 网页端 `RecordList.vue` 的结构是：`.record-list{padding:0 2px}` →
 * `.category-list{padding:4px 0 16px; gap:0}` → 每条 `.category-item` 只有
 * `background: --bg-card` + `border-bottom: 1px solid --border-color`（最后一条没有底线），
 * 没有圆角、没有外框、没有阴影。App 之前把它们包进一张 radius 20dp + 1px 外框的 Surface，
 * 视觉上一眼就能看出是「两种页面」。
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
    categories: List<RecordCategory> = RECORD_CATEGORIES,
    weightUnit: String = WeightU.KG,
    onTap: (RecordCategory) -> Unit,
) {
    Column(Modifier.fillMaxWidth().background(RecCard)) {
        categories.forEachIndexed { idx, cat ->
            CategoryRow(
                cat = cat,
                hasData = categoryHasData(cat.type, row, plans),
                preview = categoryPreview(cat.type, row, plans, weightUnit),
                sessions = when (cat.type) {
                    "fetal_movement" -> fmSessions
                    "contraction" -> ctSessions
                    else -> 0
                },
                isSessionType = cat.type == "fetal_movement" || cat.type == "contraction",
                onTap = { onTap(cat) },
            )
            // 网页端 `.category-item:last-child{border-bottom:none}`
            if (idx != categories.lastIndex) {
                HorizontalDivider(thickness = 1.dp, color = RecLine)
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
            .background(if (hasData) Pj.c(0xFFF1FAF4) else RecCard)
            .clickable(onClick = onTap)
            .heightIn(min = 52.dp)
            // 第 113 轮：真渲染量得 `.category-row` 在手机档是 padding 12px 16px、盒高 58、
            // 行间距 59（dpr2 下 118px）；`.row-icon` 34×34 / 图标 18px。
            // 之前照 CSS 源码的 14px 与 36/20 画，27 行累计多出 ~170dp，滚到底差出一屏。
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 网页端 `.row-icon`：34×34、radius 10、底色 `cat.color + '15'`（8% 透明）、图标 18px
        Box(
            Modifier
                .size(34.dp)
                .background(cat.color.copy(alpha = 0.08f), RoundedCornerShape(10.dp)),
            contentAlignment = Alignment.Center,
        ) { RecordGlyph(cat.emoji, iconSize = 20.dp, fontSize = 18.sp, tint = cat.color, lineIcon = cat.lineIcon) }
        Spacer(Modifier.width(12.dp))
        Text(
            cat.label,
            modifier = Modifier.weight(1f).padding(end = 6.dp),
            lineHeight = 20.sp, fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            color = RecInk,
        )
        if (hasData) {
            if (preview.isNotBlank()) {
                Text(
                    preview,
                    lineHeight = 18.sp, fontSize = 13.sp,
                    color = RecInk, fontWeight = FontWeight.SemiBold,
                    textAlign = androidx.compose.ui.text.style.TextAlign.End,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.widthIn(max = if (isSessionType) 100.dp else 140.dp),
                )
                Spacer(Modifier.width(6.dp))
            }
            if (isSessionType && sessions > 0) {
                // `.row-view-hint`：12px、主色、opacity .75
                Text("查看", fontSize = 12.sp, color = RecPrimary.copy(alpha = 0.75f))
            } else {
                // `.row-edit-icon`：14px、opacity .6
                Icon(
                    Icons.Outlined.Edit,
                    contentDescription = "编辑",
                    tint = RecInk.copy(alpha = 0.6f),
                    modifier = Modifier.size(14.dp),
                )
            }
        } else {
            // `.add-circle`：24×24、1.5px 描边、字号 16
            Box(
                Modifier
                    .size(24.dp)
                    .border(1.5.dp, cat.color, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("+", fontSize = 16.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, color = cat.color)
            }
        }
    }
}
