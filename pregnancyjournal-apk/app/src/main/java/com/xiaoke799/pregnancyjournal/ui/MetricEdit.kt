package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import android.util.Log
// 第 273 轮：数值弹窗草稿（密文落 meta）
import com.xiaoke799.pregnancyjournal.data.LocalCrypto
import com.xiaoke799.pregnancyjournal.data.ServerClock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.WeightU
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import org.json.JSONArray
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
    WEIGHT("weight", "体重", "记录体重"),
    BLOOD_PRESSURE("blood_pressure", "血压", "记录血压"),
    BLOOD_GLUCOSE("blood_glucose", "血糖", "记录血糖"),
    WATER("water", "饮水", "记录饮水"),
    MOOD("mood", "心情", "记录心情"),
    // 第 7 轮补的五类：结构比单值复杂，但走的还是同一个弹窗壳子
    WAIST("waist", "三围", "📏 记录三围"),
    TEMPERATURE("temperature", "体温", "记录体温"),
    FETAL_HEART_RATE("fetal_heart_rate", "测胎心"),
    SYMPTOMS("symptoms", "症状", "记录症状"),
    SLEEP("sleep", "睡眠", "记录睡眠"),
    // 第 8 轮补的五类：都是「单选（+ 便便次数）」的短表单，口径照 AddRecordDialog.vue
    EDEMA("edema", "水肿", "记录水肿"),
    DISCHARGE("discharge", "分泌物", "记录分泌物"),
    SKIN("skin", "皮肤状况", "记录皮肤状况"),
    URINATION("urination", "排尿情况", "记录排尿情况"),
    STOOL("stool", "便便", "记录便便"),
    // 第 9 轮补的五类：文本 / 多字段 / 标签多选，口径照 RecordView.vue 的对应专属小弹窗
    DIET("diet", "饮食备注", "记录饮食"),
    EXERCISE("exercise", "运动", "记录运动"),
    SUPPLEMENT("supplement", "营养补充", "临时补记 · 营养补充"),
    MEDICATION("medication", "用药", "临时补记 · 用药"),
    HABIT("habit", "好习惯", "好习惯打卡"),
    // 第 10 轮补的三类：hCG / 尿酸 / 爱爱，口径照 RecordView.vue 的三个专属小弹窗
    HCG("hcg", "hCG", "HCG记录"),
    // 第 229 轮（跟进网页端 285ef87）：早孕激素化验三项，弹窗标题照各自的 `title`
    // （「孕酮记录 / 雌二醇记录 / 促黄体生成素记录」），顺序紧跟 hCG
    PROGESTERONE("progesterone", "孕酮", "孕酮记录"),
    ESTRADIOL("estradiol", "雌二醇", "雌二醇记录"),
    LH("lh", "促黄体生成素", "促黄体生成素记录"),
    // 第 230 轮跟进网页端 `1f4ea82`：产检 / B 超 7 项 + 孕期常见化验 6 项。
    // 弹窗标题照 `RecordView.vue` 各专属小弹窗的 `title`（「宫高记录」「脐动脉S/D记录」这类），
    // 顺序也与网页端三处清单一致（产检 7 项在「三围」之后，化验 6 项在「促黄体生成素」之后）。
    // 第 267 轮跟进网页端 `7b09b31`：新增「孕囊」（B 超孕囊平均直径 mm）。
    // `RecordView.vue` 的专属弹窗 `title="孕囊记录"`，排在三围之后、宫高之前。
    GESTATIONAL_SAC("gestational_sac", "孕囊", "孕囊记录"),
    FUNDAL_HEIGHT("fundal_height", "宫高", "宫高记录"),
    ABDOMINAL_GIRTH("abdominal_girth", "腹围", "腹围记录"),
    FETAL_POSITION("fetal_position", "胎位", "胎位记录"),
    CERVICAL_LENGTH("cervical_length", "宫颈长度", "宫颈长度记录"),
    AMNIOTIC_FLUID_INDEX("amniotic_fluid_index", "羊水指数", "羊水指数记录"),
    UMBILICAL_SD("umbilical_sd", "脐动脉S/D", "脐动脉S/D记录"),
    FETAL_WEIGHT_EST("fetal_weight_est", "胎儿估重", "胎儿估重记录"),
    HEMOGLOBIN("hemoglobin", "血红蛋白", "血红蛋白记录"),
    TSH("tsh", "促甲状腺激素", "促甲状腺激素记录"),
    FERRITIN("ferritin", "铁蛋白", "铁蛋白记录"),
    VITAMIN_D("vitamin_d", "维生素D", "维生素D记录"),
    HBA1C("hba1c", "糖化血红蛋白", "糖化血红蛋白记录"),
    BILE_ACID("bile_acid", "总胆汁酸", "总胆汁酸记录"),
    URIC_ACID("uric_acid", "尿酸", "尿酸记录"),
    INTIMACY("intimacy", "爱爱", "记录爱爱"),
}

fun metricKindOf(type: String): MetricKind? = MetricKind.entries.firstOrNull { it.type == type }

/**
 * 第 206 轮 430 宽实测：网页端各专属小弹窗的宽度不是一档 ——
 * `width: 94vw` 的那 8 类（症状 / 补充剂 / 饮食 / 运动 / 计划 / 爱爱 / hcg / 尿酸）实测 404.2，
 * 其余 `width: 92vw`（max-width 400）实测 395.6。App 之前统一 0.92f + max 420 ⇒ 448dp 屏上给到 412。
 */
private val WIDE_DIALOG_KINDS = setOf(
    MetricKind.SYMPTOMS, MetricKind.SUPPLEMENT, MetricKind.DIET,
    MetricKind.EXERCISE, MetricKind.HCG, MetricKind.URIC_ACID, MetricKind.INTIMACY,
    // 第 229 轮：网页端三个新弹窗都是 `width:94vw; max-width:440px`
    MetricKind.PROGESTERONE, MetricKind.ESTRADIOL, MetricKind.LH,
    // 第 230 轮：13 个新弹窗（产检 7 + 化验 6）网页端同样是 `width:94vw; max-width:440px`
    // 第 267 轮：孕囊弹窗网页端同样 `width:94vw; max-width:440px`（跟 `7b09b31` 的 sac 弹窗）
    MetricKind.GESTATIONAL_SAC,
    MetricKind.FUNDAL_HEIGHT, MetricKind.ABDOMINAL_GIRTH, MetricKind.FETAL_POSITION,
    MetricKind.CERVICAL_LENGTH, MetricKind.AMNIOTIC_FLUID_INDEX, MetricKind.UMBILICAL_SD,
    MetricKind.FETAL_WEIGHT_EST, MetricKind.HEMOGLOBIN, MetricKind.TSH, MetricKind.FERRITIN,
    MetricKind.VITAMIN_D, MetricKind.HBA1C, MetricKind.BILE_ACID,
)

/**
 * 这批弹窗网页端都带「当天备注（可选）」，且 `save*` 里**无条件**写共享 `note` 列。
 *
 * 第 207 轮把睡眠也纳进来：网页 `saveSleep`（`RecordView.vue` L1386–1402）写的是
 * `note: sleepForm.note`（自由文本备注），时长单独算 `sleep_hours`；而 App 之前把 `note`
 * 当 `22:00~07:00` 的时长来源（见 [TIME_RANGE_EXTRACT_RE]），同步到网页端备注栏就是那串时间。
 * 现在改成同网页口径：时间只算 `sleep_hours`、`note` 只放备注；老数据（note 恰好是时间范围）
 * 打开时仍能解析回入睡/起床，兼容不丢。
 */
private val DAILY_NOTE_KINDS = setOf(
    MetricKind.WEIGHT, MetricKind.BLOOD_PRESSURE, MetricKind.FETAL_HEART_RATE,
    MetricKind.TEMPERATURE, MetricKind.WATER, MetricKind.WAIST, MetricKind.EDEMA,
    MetricKind.DISCHARGE, MetricKind.SKIN, MetricKind.URINATION, MetricKind.STOOL,
    MetricKind.SLEEP,
)

private fun fmt(d: Double?): String =
    if (d == null) "" else if (d % 1.0 == 0.0) d.toInt().toString() else String.format(Locale.CHINA, "%.1f", d)

/**
 * 第 257 轮：孕 6 周 3 天 → `6.4`（网页 `gestationalAgeForPregnancyOn` 的 `decimal`，一律 1 位小数）。
 * 不套 [fmt]：那边的口径是「整数不带小数点」，而 `hcg_weeks` 这个字段网页就是按 1 位小数写进去的，
 * 6.0 和 6 在参考范围判断上等价，但两台设备显示不一致会让人以为数据被改过。
 */
private fun hcgWeekText(weeks: Int, days: Int): String =
    String.format(Locale.CHINA, "%.1f", weeks + days / 7.0)

/** 第 350 轮：把症状名列表序列化成 `["a","b"]`（本机快照格式，与服务端 `items` 同形） */
private fun jsonNames(names: List<String>): String {
    val arr = JSONArray()
    names.forEach { arr.put(it) }
    return arr.toString()
}

/** `utils/format.ts` 的 `SYMPTOM_OPTIONS` 原表，顺序不动（点选顺序 = 提交顺序） */
private val SYMPTOM_OPTIONS = listOf(
    "恶心", "呕吐", "头痛", "头晕", "水肿", "腰痛",
    "胃灼热", "便秘", "腹泻", "尿频", "失眠", "焦虑",
    "乏力", "气短", "心悸", "背痛", "腿抽筋",
    // 第 230 轮跟进网页端 `1f4ea82`：症状标签补 3 项（腹痛 / 阴道出血 / 皮肤瘙痒）
    "腹痛", "阴道出血", "皮肤瘙痒",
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

/**
 * 第 230 轮：13 个新弹窗里有 12 个是**同一副骨架** —— 一个 `n-input-number` + 一行
 * `.form-hint-text`（参考范围/测量方式说明）+ 「当天备注（可选）」。
 *
 * 逐条照 `RecordView.vue` 的专属小弹窗（宫高 / 腹围 / 宫颈长度 / 羊水指数 / 脐动脉S/D /
 * 胎儿估重 / 血红蛋白 / 促甲状腺激素 / 铁蛋白 / 维生素D / 糖化血红蛋白 / 总胆汁酸）：
 * `label` 连单位、`min/max/step`、`placeholder`、提示原文都不改一个字。
 * （胎位是选项型，单独一支，见 [FETAL_POSITION_OPTIONS]。）
 */
private data class NumberFieldSpec(
    val key: String,
    /** 网页 `<label>` 原文（带单位） */
    val label: String,
    /** 短名 —— 校验提示「请输入${short}值」 */
    val short: String,
    /** `.form-hint-text` 原文 */
    val hint: String,
    val min: Double,
    val max: Double,
    val placeholder: String,
    val notePlaceholder: String,
)

private val NUMBER_FIELD_SPECS: Map<MetricKind, NumberFieldSpec> = mapOf(
    // 第 267 轮（上游 `7b09b31` 原文）：标签「孕囊平均直径 (mm)」、`:min="0" :max="120" :step="0.1"`、
    // placeholder「如：18」、note placeholder「如：卵黄囊、胎芽、胎心等医生记录」。
    // 提示文案照抄网页（保守口径：只做记录/趋势、不做诊断，不同医院口径不同）。
    MetricKind.GESTATIONAL_SAC to NumberFieldSpec(
        key = "gestational_sac", label = "孕囊平均直径 (mm)", short = "孕囊",
        hint = "B 超孕囊（妊娠囊）平均直径（mm），孕早期用于核对孕周；不同医院测量口径不同，以 B 超报告单和医生解读为准",
        min = 0.0, max = 120.0, placeholder = "如：18", notePlaceholder = "如：卵黄囊、胎芽、胎心等医生记录",
    ),
    MetricKind.FUNDAL_HEIGHT to NumberFieldSpec(
        key = "fundal_height", label = "宫高 (cm)", short = "宫高",
        hint = "产检测量：耻骨联合上缘到子宫底的距离（cm），孕中晚期每次产检记录，以医生测量为准",
        min = 0.0, max = 60.0, placeholder = "如：26.5", notePlaceholder = "如：产检医院、医生建议等",
    ),
    MetricKind.ABDOMINAL_GIRTH to NumberFieldSpec(
        key = "abdominal_girth", label = "腹围 (cm)", short = "腹围",
        hint = "产检测量：经肚脐绕腹一周的长度（cm），与三围里的「腰围」不是同一项",
        min = 40.0, max = 200.0, placeholder = "如：92", notePlaceholder = "如：产检医院、医生建议等",
    ),
    MetricKind.CERVICAL_LENGTH to NumberFieldSpec(
        key = "cervical_length", label = "宫颈长度 (mm)", short = "宫颈长度",
        hint = "经阴道超声测量（mm）；孕中期（尤其 16~24 周）一般 ≥25mm，偏短提示早产风险，请遵医嘱随访",
        min = 0.0, max = 100.0, placeholder = "如：35", notePlaceholder = "如：测量方式、医生建议等",
    ),
    MetricKind.AMNIOTIC_FLUID_INDEX to NumberFieldSpec(
        key = "amniotic_fluid_index", label = "羊水指数 (cm)", short = "羊水指数",
        hint = "B 超四项羊水暗区之和（AFI，cm），孕中晚期一般 8~24cm；≤5cm 或 ≥25cm 需医生评估，以 B 超报告和医生解读为准",
        min = 0.0, max = 50.0, placeholder = "如：12.5", notePlaceholder = "如：产检医院、医生建议等",
    ),
    MetricKind.UMBILICAL_SD to NumberFieldSpec(
        key = "umbilical_sd", label = "脐动脉S/D 比值", short = "脐动脉S/D",
        hint = "B 超脐动脉血流 S/D 比值，孕 30 周后一般 ＜3.0（随孕周下降）；孕周较小或数值偏高，请以 B 超报告和医生解读为准",
        min = 0.0, max = 10.0, placeholder = "如：2.5", notePlaceholder = "如：产检医院、医生建议等",
    ),
    MetricKind.FETAL_WEIGHT_EST to NumberFieldSpec(
        key = "fetal_weight_est", label = "胎儿估重 (g)", short = "胎儿估重",
        hint = "B 超估算胎儿体重（g），存在约 ±10%~15% 的估算误差，看趋势即可，以 B 超报告和医生评估为准",
        min = 0.0, max = 6000.0, placeholder = "如：2500", notePlaceholder = "如：产检医院、医生建议等",
    ),
    MetricKind.HEMOGLOBIN to NumberFieldSpec(
        key = "hemoglobin", label = "血红蛋白 (g/L)", short = "血红蛋白",
        hint = "血常规里的血红蛋白（Hb，g/L）；孕期低于 110 g/L 提示妊娠期贫血（缺铁性贫血最常见），请遵医嘱进一步评估",
        min = 0.0, max = 250.0, placeholder = "如：118", notePlaceholder = "如：检测医院、医生建议等",
    ),
    MetricKind.TSH to NumberFieldSpec(
        key = "tsh", label = "促甲状腺激素 (mIU/L)", short = "促甲状腺激素",
        hint = "甲功（TSH，mIU/L）；孕期参考范围随孕周和医院检测方法不同，请以检验报告单为准",
        min = 0.0, max = 100.0, placeholder = "如：1.8", notePlaceholder = "如：检测医院、医生建议等",
    ),
    MetricKind.FERRITIN to NumberFieldSpec(
        key = "ferritin", label = "铁蛋白 (ng/mL)", short = "铁蛋白",
        hint = "血清铁蛋白（ng/mL），反映体内铁储备；低于 20 ng/mL 提示铁缺乏，是否补铁及剂量请遵医嘱",
        min = 0.0, max = 1000.0, placeholder = "如：45", notePlaceholder = "如：检测医院、医生建议等",
    ),
    MetricKind.VITAMIN_D to NumberFieldSpec(
        key = "vitamin_d", label = "维生素D (ng/mL)", short = "维生素D",
        hint = "25-羟维生素D（ng/mL）；低于 20 ng/mL 常视为缺乏，是否需要补充及剂量请遵医嘱",
        min = 0.0, max = 200.0, placeholder = "如：28", notePlaceholder = "如：检测医院、医生建议等",
    ),
    MetricKind.HBA1C to NumberFieldSpec(
        key = "hba1c", label = "糖化血红蛋白 (%)", short = "糖化血红蛋白",
        hint = "糖化血红蛋白（HbA1c，%），反映近 2~3 个月平均血糖；孕期不能替代 OGTT 糖耐检查，控制目标请遵医嘱",
        min = 0.0, max = 20.0, placeholder = "如：5.2", notePlaceholder = "如：检测医院、医生建议等",
    ),
    MetricKind.BILE_ACID to NumberFieldSpec(
        key = "bile_acid", label = "总胆汁酸 (μmol/L)", short = "总胆汁酸",
        hint = "总胆汁酸（TBA，μmol/L），孕中晚期筛查妊娠期肝内胆汁淤积症（ICP）；升高或伴皮肤瘙痒（尤其手足心）请及时就医",
        min = 0.0, max = 500.0, placeholder = "如：3.5", notePlaceholder = "如：检测医院、医生建议等",
    ),
)

/**
 * 第 319 轮：孕囊大小三径（NAS v0.0.40，服务端 `services/gestational-sac.js` 是同一口径的真源）。
 *
 * 网页端（`utils/gestational-sac.ts` + `RecordView.vue` 的 `sac` 弹窗）：
 *   · 记录页可直接填报告单上的「长 × 宽 × 高」（如 14×13×10 mm），存 `gestational_sac_size`；
 *   · 平均直径 `gestational_sac` 由三径均值自动算（保留 1 位小数），输入框跟着变、不让人另填一个矛盾的数；
 *   · 只填 1 个径线不算「大小」，提示改填平均直径；单径上限 120mm（超了基本是把 cm 当 mm 填）；
 *   · 一个都不填 ⇒ 保持旧行为，只写平均直径（老记录 / 旧客户端完全兼容）。
 * 服务端收到 size 时也会自己重算均值（`applySacFieldsToBody`），客户端算的只是即时回显。
 */
private const val SAC_MAX_MM = 120.0

/** 三径均值（保留 1 位小数），与网页 `Math.round(sum / n * 10) / 10` 同口径 */
private fun sacMean(dims: List<Double>): Double = Math.round(dims.sum() / dims.size * 10.0) / 10.0

/** 把库里存的 `14×13×10`（可带 mm / 全角×）解析成「长 / 宽 / 高」三个输入值；解析不了 ⇒ 三个空串 */
private fun sacParseSize(size: String?): Triple<String, String, String> {
    if (size.isNullOrBlank()) return Triple("", "", "")
    // 先去末尾单位（报告单里常见「14×13×10mm」），再去空白；不用正则，避免和 Kotlin `replace` 重载打架
    var s = size.trim().lowercase(Locale.ROOT)
    when {
        s.endsWith("mm") -> s = s.dropLast(2)
        s.endsWith("毫米") -> s = s.dropLast(2)
    }
    s = s.replace(" ", "")
    if (s.isEmpty()) return Triple("", "", "")
    val parts = s.split('×', 'x', '*', '＊')
    if (parts.size < 2 || parts.size > 3) return Triple("", "", "")
    val nums = ArrayList<Double>()
    for (p in parts) {
        val n = p.toDoubleOrNull() ?: return Triple("", "", "")
        if (n <= 0.0 || n > SAC_MAX_MM) return Triple("", "", "")
        nums.add(n)
    }
    val t = (0..2).map { i -> nums.getOrNull(i)?.let { fmt(it) } ?: "" }
    return Triple(t[0], t[1], t[2])
}

/** 胎位的四个取值（网页 `n-radio-group` 的 `n-radio-button`，顺序不动） */
private val FETAL_POSITION_OPTIONS = listOf(
    "头位" to "头位", "臀位" to "臀位", "横位" to "横位", "斜位" to "斜位",
)

/** 「数值一项 + 提示 + 备注」这一类新弹窗（胎位单独处理） */
private val NUMBER_KINDS: Set<MetricKind> get() = NUMBER_FIELD_SPECS.keys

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

/**
 * 记录页单指标弹窗的**外壳**（第 225 轮）：网页端 `RecordView.vue` 每个 `n-modal` 的第一个字段
 * 都是「日期」+ `n-date-picker`，提交时写 `record_date`（`saveWeight` 等一律 `record_date: weightForm.date`）。
 *
 * App 原来只在标题右角挂一句静态「记到 MM-DD」，改不了 —— 想补记 12-18 的体重，
 * 得先改整页的日期再点进来。功能上等于缺了「弹窗内补记」这条路。
 *
 * 改成外壳持有「要写进哪一天」：切日时用本地库那一天的行**整张表单重新初始化**
 * （`key(date, activeRow)`，与 `QuickLogDialog` 第 194 轮同一套做法；`repo.daily` 是同步读库，
 * 切日当帧就能拿到新行，不用等协程）。保存仍是 `saveDaily(date, fields)`，口径不变。
 */
/**
 * 第 273 轮：记录页「数值弹窗」草稿（meta，密文）。
 *
 * 为什么要有：写宫高 / 孕囊 / 化验值这类弹窗，用户敲完数字还没点保存就被杀进程（或系统回收），
 * 数字就归零了 —— 与第 271 轮日记正文同一个缺口。网页端是浏览器表单，刷新也会丢，但它没有离线补录的语义。
 *
 * 规矩（与 `diary_draft_v1` 同一套）：
 *  - 键 `metric_draft_v1`，值 `LocalCrypto.seal(...)` 的密文，AAD = `meta|metric_draft_v1|payload`；
 *  - 只覆盖 15 个 `NUMBER_FIELD_SPECS` 数值弹窗（单值 + 当天备注里的那个值），别的 kind 表单各有各的字段，本轮不硬套；
 *  - **只在新建态落草稿**（`row == null`）：编辑已有记录时原文就在库里，草稿只会多一份要维护的副本；
 *  - 清草稿的时机只有「保存成功」「清空该记录成功」「用户点『丢弃草稿』」；
 *  - 解不开（换密钥 / 写坏）→ 清 meta + `Log.w("PjMetric")`，不把半截乱码填进输入框。
 */
private const val METRIC_DRAFT_META = "metric_draft_v1"
private const val METRIC_DRAFT_AAD = "meta|metric_draft_v1|payload"

private data class MetricDraft(
    val value: String,
    val at: String,
    /** 主值以外的格：血压舒张压 / 血糖时段 / 三围的另两围（第 277 轮） */
    val extra: Map<String, String> = emptyMap(),
)

/**
 * 第 277 轮：多字段弹窗在 `MULTI_DRAFT_KINDS` 里 —— 第 273 轮的草稿只装得下**一个数**，
 * 于是血压只回来收缩压（舒张压空着，点保存直接报「请输入血压值」）、三围只回来胸围、
 * 血糖回来了值却换了时段（空腹 / 1h / 2h 是三个不同的列，填错时段等于写错数据）、
 * 体重 / 饮水干脆连草稿都没有（它们不是 `NUMBER_FIELD_SPECS` 的成员）。
 * 现在 `x` 里放除主值以外的整份快照，主值仍在 `v`（老草稿原样能读，不必迁移）。
 */
private val MULTI_DRAFT_KINDS = setOf(
    MetricKind.WEIGHT, MetricKind.BLOOD_PRESSURE, MetricKind.BLOOD_GLUCOSE,
    MetricKind.WATER, MetricKind.WAIST,
    // 第 293 轮：睡眠也纳进来 —— 它的「主值」不是一个数字（入睡/起床两格才能算出
    // `sleep_hours`），第 277 轮的多格快照正好装得下：`x` 里放 bed / wake / q / note。
    // 之前睡眠是唯一「有表单、会丢输入」却没草稿的记录项（宫高那批单值有，血压那批多值有）。
    MetricKind.SLEEP,
)

/** 「这一天这一项还没有值」——口径与单值弹窗的 `data.num(key) == null` 一致，多字段逐格看过 */
private fun multiIsNew(kind: MetricKind, data: JSONObject?): Boolean = when (kind) {
    MetricKind.WEIGHT -> data?.num("weight") == null
    MetricKind.BLOOD_PRESSURE -> data?.str("blood_pressure_systolic").isNullOrBlank() &&
        data?.str("blood_pressure_diastolic").isNullOrBlank()
    MetricKind.BLOOD_GLUCOSE -> data?.num("blood_glucose_fasting") == null &&
        data?.num("blood_glucose_1h") == null && data?.num("blood_glucose_2h") == null
    MetricKind.WATER -> data?.num("water_intake") == null
    MetricKind.WAIST -> data?.num("bust") == null && data?.num("waist") == null &&
        data?.num("hip") == null
    // 第 293 轮：睡眠三列全空才算「新建」（时长 / 质量 / 备注；老数据 note 里那串
    // `22:00~07:00` 也算有内容 —— 它是时间范围，打开时会解析回时间格）
    MetricKind.SLEEP -> data?.num("sleep_hours") == null &&
        data?.str("sleep_quality").isNullOrBlank() && data?.str("note").isNullOrBlank()
    else -> false
}

private fun readMetricDraft(app: AppContainer, kindType: String, dateStr: String): MetricDraft? {
    val raw = app.store.meta(METRIC_DRAFT_META) ?: return null
    val plain = LocalCrypto.open(METRIC_DRAFT_AAD, raw) ?: run {
        app.store.setMeta(METRIC_DRAFT_META, null)
        Log.w("PjMetric", "数值草稿解不开（可能换过密钥），已丢弃并置空")
        return null
    }
    val o = runCatching { JSONObject(plain) }.getOrNull() ?: return null
    if (o.optString("k") != kindType || o.optString("d") != dateStr) return null
    val v = o.optString("v").trim()
    val x = o.optJSONObject("x")
    val extra: Map<String, String> = if (x == null) {
        emptyMap()
    } else {
        val m = LinkedHashMap<String, String>()
        x.keys().forEach { k ->
            x.optString(k).trim().takeIf { it.isNotEmpty() }?.let { m[k] = it }
        }
        m
    }
    // 主值空、额外格也空 ⇒ 这份草稿没有内容（不把空 JSON 当成「有草稿」去弹提示条）
    if (v.isEmpty() && extra.isEmpty()) return null
    return MetricDraft(v, o.optString("at").ifBlank { "刚刚" }, extra)
}

private fun writeMetricDraft(
    app: AppContainer,
    kindType: String,
    dateStr: String,
    value: String,
    at: String,
    extra: Map<String, String> = emptyMap(),
): Boolean {
    val o = JSONObject().put("k", kindType).put("d", dateStr).put("v", value).put("at", at)
    if (extra.isNotEmpty()) o.put("x", JSONObject(extra))
    val sealed = LocalCrypto.seal(METRIC_DRAFT_AAD, o.toString()) ?: return false
    app.store.setMeta(METRIC_DRAFT_META, sealed)
    return true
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
    var date by remember { mutableStateOf(dateStr) }
    var datePick by remember { mutableStateOf(false) }
    // 那一天的行：切回调用方那天就用调用方给的行（省一次读库），否则现读
    val activeRow: Row? = remember(date, row) {
        if (date == dateStr) row else app.repo.daily(date)
    }
    // 第 226 轮：日期盘改由 body 在自己的 Dialog 窗口里画（`PjDateOverlay`），
    // 不再另开一个 DatePickerDialog 窗口 —— 窗口层级偶发反了会让日期盘被弹窗压住。
    key(date, activeRow) {
        MetricEditBody(
            app = app,
            kind = kind,
            dateStr = date,
            row = activeRow,
            onSaved = onSaved,
            onDismiss = onDismiss,
            onPickDate = { datePick = true },
            datePick = datePick,
            onPickDismiss = { datePick = false },
            onDatePicked = { picked ->
                date = picked
                datePick = false
            },
        )
    }
}

@Composable
private fun MetricEditBody(
    app: AppContainer,
    kind: MetricKind,
    dateStr: String,
    row: Row?,
    onSaved: () -> Unit,
    onDismiss: () -> Unit,
    onPickDate: () -> Unit,
    datePick: Boolean = false,
    onPickDismiss: () -> Unit = {},
    onDatePicked: (String) -> Unit = {},
) {
    val ctx = LocalContext.current
    val data = row?.data
    val hasData = categoryHasData(kind.type, data)

    // 体重单位偏好（第 256 轮，跟上游 `utils/weight-unit.ts`）：库里的 `weight` 永远是 kg，
    // 这里只决定「输入框里显示什么单位」。改了要落本机偏好（别的页面跟着换）。
    val weightUnit by app.prefs.weightUnitFlow.collectAsStateWithLifecycle()
    // 第 230 轮：13 个新弹窗（12 个数值型 + 胎位选项型）的输入值。
    // 第 273 轮：判「新建」看的是**这一项在这天有没有值**，不是整行在不在。
    // 第 277 轮：草稿要能带住「主值以外的格」，所以读草稿必须挪到下面这些 `remember` 之前。
    val numSpec = NUMBER_FIELD_SPECS[kind]
    val multiKind = kind in MULTI_DRAFT_KINDS
    val metricIsNew =
        if (multiKind) multiIsNew(kind, data) else numSpec != null && data?.num(numSpec.key) == null
    val draft = remember(kind, dateStr) {
        if (metricIsNew) readMetricDraft(app, kind.type, dateStr) else null
    }
    /** 只有当前 kind 才算数：草稿是「一份」，别的 kind 的残留不能塞进本弹窗的输入框 */
    fun draftVal(): String? = draft?.value?.takeIf { it.isNotBlank() }
    fun draftExtra(key: String): String? = draft?.extra?.get(key)?.takeIf { it.isNotBlank() }

    var weight by remember {
        mutableStateOf(
            if (kind == MetricKind.WEIGHT) draftVal() ?: WeightU.inputText(data?.num("weight"), weightUnit)
            else WeightU.inputText(data?.num("weight"), weightUnit),
        )
    }
    var sys by remember {
        mutableStateOf(if (kind == MetricKind.BLOOD_PRESSURE) draftVal() ?: (data?.str("blood_pressure_systolic") ?: "") else (data?.str("blood_pressure_systolic") ?: ""))
    }
    var dia by remember {
        mutableStateOf(
            if (kind == MetricKind.BLOOD_PRESSURE) draftExtra("dia") ?: (data?.str("blood_pressure_diastolic") ?: "")
            else (data?.str("blood_pressure_diastolic") ?: ""),
        )
    }
    var glucosePeriod by remember {
        mutableStateOf(
            if (kind == MetricKind.BLOOD_GLUCOSE) draftExtra("period") ?: "fasting"
            else when {
                data?.num("blood_glucose_fasting") != null -> "fasting"
                data?.num("blood_glucose_1h") != null -> "1h"
                data?.num("blood_glucose_2h") != null -> "2h"
                else -> "fasting"
            }
        )
    }
    // 第 297 轮（孪生）：血糖的「值」必须也从草稿里恢复。之前 primary 明明写进了草稿 meta，
    // 这里却只读库里的三列 ⇒ 杀进程回来只剩「已恢复草稿」提示条、输入框是空的（看着提示丢数据）。
    var glucose by remember {
        mutableStateOf(
            if (kind == MetricKind.BLOOD_GLUCOSE) {
                draftVal() ?: fmt(
                    when (glucosePeriod) {
                        "fasting" -> data?.num("blood_glucose_fasting")
                        "1h" -> data?.num("blood_glucose_1h")
                        else -> data?.num("blood_glucose_2h")
                    },
                )
            } else {
                fmt(
                    when (glucosePeriod) {
                        "fasting" -> data?.num("blood_glucose_fasting")
                        "1h" -> data?.num("blood_glucose_1h")
                        else -> data?.num("blood_glucose_2h")
                    }
                )
            }
        )
    }
    var water by remember {
        mutableStateOf(
            if (kind == MetricKind.WATER) draftVal() ?: (data?.num("water_intake")?.toInt()?.toString() ?: "")
            else (data?.num("water_intake")?.toInt()?.toString() ?: ""),
        )
    }
    // 第 206 轮：体重/血压/胎心/体温/饮水/三围/水肿/分泌物/皮肤/排尿/便便这 11 类网页端也带
    // 「当天备注（可选）」，而且**无条件**写共享 note 列（RecordView.vue 各 save* 里 `note: form.note`）。
    // App 之前这些弹窗既没有输入框、save 也不写 note ⇒ 字段与口径都缺一块。共用一个状态即可
    // （同一时刻只可能开一个 kind 的弹窗）。
    var dailyNote by remember {
        mutableStateOf(
            // 第 293 轮：睡眠草稿里的备注优先（它可能比库里那行还新）
            (if (kind == MetricKind.SLEEP) draftExtra("note") else null)
                ?: (
                    // 睡眠历史数据把「22:00~07:00」写进过 note，那串不是备注 ⇒ 不预填（时间已由
                    // bedtime / waketime 解析出来；保存时改写成 sleep_hours，note 才成为真备注）
                    (data?.str("note") ?: "").takeIf {
                        !(kind == MetricKind.SLEEP && TIME_RANGE_RE.matches(it.trim()))
                    } ?: ""
                    )
        )
    }
    // 血糖的「当天备注（可选）」也是共享的 note 列（RecordView.vue saveGlucose 里写 `note`）
    // 第 297 轮（孪生）：备注同样优先取草稿（草稿比库里那行新）
    var glucoseNote by remember {
        mutableStateOf(
            (if (kind == MetricKind.BLOOD_GLUCOSE) draftExtra("note") else null)
                ?: (data?.str("note") ?: ""),
        )
    }
    var mood by remember { mutableStateOf(data?.num("mood")?.toInt() ?: 3) }
    var moodNote by remember { mutableStateOf(data?.str("mood_note") ?: "") }

    // 三围：三项都可空，保存时只写填了的那几项（网页端同口径，不填的不动）
    // 第 277 轮：草稿里三围是整份快照（主值=胸围，另两围在 `x`），否则恢复回来只剩胸围、
    // 腰围臀围空着，用户点保存就把原来填过的另两围当成「没填」——网页端 save 里不填的不动，
    // 两端口径会就此分叉。
    var bust by remember { mutableStateOf(if (kind == MetricKind.WAIST) draftVal() ?: fmt(data?.num("bust")) else fmt(data?.num("bust"))) }
    var waistCm by remember { mutableStateOf(if (kind == MetricKind.WAIST) draftExtra("waist") ?: fmt(data?.num("waist")) else fmt(data?.num("waist"))) }
    var hip by remember { mutableStateOf(if (kind == MetricKind.WAIST) draftExtra("hip") ?: fmt(data?.num("hip")) else fmt(data?.num("hip"))) }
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
    // 第 347 轮：自定义症状（网页端 `RecordView.vue` 的 `.symptom-chip` 里也混着自建的标签）。
    // 定义存在 NAS 的 `app_config` 里、不是同步表 ⇒ 只能直连服务端读/写；取值仍随
    // `daily_record.symptoms` 走 outbox 同步，所以「加一个标签」之后今天这条记录照常离线也能保存。
    val scope = rememberCoroutineScope()
    var customSymptoms by remember { mutableStateOf<List<String>>(emptyList()) }
    // 取不到定义时只说一次真话（离线进弹窗很常见），不把它做成红字错误 —— 内置清单还能正常选。
    var customSymptomHint by remember { mutableStateOf<String?>(null) }
    var addSymptomOpen by remember { mutableStateOf(false) }
    var addSymptomName by remember { mutableStateOf("") }
    var addSymptomError by remember { mutableStateOf<String?>(null) }
    var addingSymptom by remember { mutableStateOf(false) }
    // 第 353 轮：自定义症状的**删除入口**（网页端 `customSymptomApi.remove` 有、手机端一直缺）。
    // 口径与「添加」一致：定义类直连动作，不进 outbox，失败当场说真话、弹窗不关。
    // 删除只摘掉可选清单，**不动已经记下的值**（`daily_record.symptoms` 里的历史值照旧保留）。
    var manageSymptomOpen by remember { mutableStateOf(false) }
    var deletingSymptom by remember { mutableStateOf<String?>(null) }
    var manageSymptomError by remember { mutableStateOf<String?>(null) }
    // 睡眠：网页端入睡/起床是表单输入、`note` 是自由文本备注，**不从 note 回填时间**。
    // 但 App 历史版本把 `22:00~07:00` 写进过 note（第 207 轮前），所以打开时先认一遍：
    // note 恰是时间范围 ⇒ 解析回时间、备注留空；否则 note 当备注预填、时间留空（与网页一致）。
    var bedtime by remember {
        mutableStateOf(
            // 第 293 轮：睡眠的草稿把两格时间也带上（只恢复备注/质量等于没恢复时长）
            (if (kind == MetricKind.SLEEP) draftExtra("bed") else null)
                ?: ((data?.str("note") ?: "").trim()
                    .takeIf { TIME_RANGE_RE.matches(it) }
                    ?.let { TIME_RANGE_EXTRACT_RE.find(it)?.groupValues?.get(1) } ?: "")
        )
    }
    var waketime by remember {
        mutableStateOf(
            (if (kind == MetricKind.SLEEP) draftExtra("wake") else null)
                ?: ((data?.str("note") ?: "").trim()
                    .takeIf { TIME_RANGE_RE.matches(it) }
                    ?.let { TIME_RANGE_EXTRACT_RE.find(it)?.groupValues?.get(2) } ?: "")
        )
    }
    var sleepQuality by remember {
        mutableStateOf(
            (if (kind == MetricKind.SLEEP) draftExtra("q") else null)
                ?.let { normalizeSleep(it) }
                ?: normalizeSleep(data?.str("sleep_quality"))
        )
    }
    // 正在选哪个时间：「bed」入睡 / 「wake」起床 / null 没在选
    var timePick by remember { mutableStateOf<String?>(null) }
    // 正在选哪个下拉项（第 208 轮）：exercise 运动类型 / ua 尿酸测量时段 / null 没在选
    var optionPick by remember { mutableStateOf<String?>(null) }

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
    // 第 257 轮（跟上游 7e5ba23 一带的「HCG 自动孕周」）：孕周不再让用户自己算，
    // 按**记录当天**从末次月经推出来预填（可以改）。只在两个条件同时成立时填：
    // 这条记录原本没有 hcg_weeks、且用户没动过这个框 —— 否则会覆盖补录/回改的值。
    var hcgWeeksTouched by remember { mutableStateOf(data?.num("hcg_weeks") != null) }

    // 尿酸：值（μmol/L，必填、0 不算）+ 时段（默认「空腹」）+ 当天备注（共享 note）
    var uricAcid by remember { mutableStateOf(data?.num("uric_acid")?.let { fmt(it) } ?: "") }
    var uaPeriod by remember {
        mutableStateOf(data?.str("uric_acid_period")?.takeIf { it.isNotBlank() } ?: "空腹")
    }
    var uaNote by remember { mutableStateOf(data?.str("note") ?: "") }

    // 早孕激素化验三项（第 229 轮，网页 `285ef87`）：值 + 当天备注（共享 note）。
    // 网页端三个弹窗都没有额外的可选字段，参考范围提示也不写死孕周阈值（以报告单为准）。
    var progesteroneValue by remember { mutableStateOf(data?.num("progesterone")?.let { fmt(it) } ?: "") }
    var progesteroneNote by remember { mutableStateOf(data?.str("note") ?: "") }
    var estradiolValue by remember { mutableStateOf(data?.num("estradiol")?.let { fmt(it) } ?: "") }
    var estradiolNote by remember { mutableStateOf(data?.str("note") ?: "") }
    var lhValue by remember { mutableStateOf(data?.num("lh")?.let { fmt(it) } ?: "") }
    var lhNote by remember { mutableStateOf(data?.str("note") ?: "") }

    // 第 230 轮：13 个新弹窗（12 个数值型 + 胎位选项型）的输入值。
    // 同一时刻只可能开一个 kind，所以一个「当前弹窗的数值」+ 一个「胎位」就够，不必各开一个 var。
    // 初值取当天记录里对应列（`key` 见 NUMBER_FIELD_SPECS；胎位是 `fetal_position` 文本）。
    // `numSpec` / `metricIsNew` / `draft` 已在函数开头算好（第 277 轮挪上去，为的是让多字段弹窗也能带草稿）。
    var newNumValue by remember {
        mutableStateOf(
            // 第 277 轮：多字段弹窗的主值不叫 `newNumValue`（血压是 `sys`、三围是 `bust`…），
            // 这份草稿的 `v` 不能塞进这个单值输入框 —— 否则单值草稿副作用会拿它去覆盖多字段快照
            if (numSpec == null) "" else draft?.value ?: (data?.num(numSpec.key)?.let { fmt(it) } ?: "")
        )
    }
    // 提示条只在「恢复出来的草稿」上出现；自己刚敲的那份不弹（否则像在说自己恢复自己）
    var draftAt by remember { mutableStateOf(draft?.at) }
    var newNumNote by remember { mutableStateOf(data?.str("note") ?: "") }
    // 第 319 轮：孕囊三径（NAS v0.0.40 新增 `gestational_sac_size`）。打开时按 `14×13×10` 回填三格。
    val sacInit = remember { sacParseSize(data?.str("gestational_sac_size")) }
    var sacLen by remember { mutableStateOf(sacInit.first) }
    var sacWid by remember { mutableStateOf(sacInit.second) }
    var sacHei by remember { mutableStateOf(sacInit.third) }
    // 只填了 1 个径线时给一行提示（网页 `sacDimsFilled === 1` 同口径）；填满 2～3 个才由均值接管平均直径。
    val sacFilledCount = listOf(sacLen, sacWid, sacHei).count { it.trim().isNotEmpty() }
    val sacAutoMean: Double? = run {
        val raw = listOf(sacLen.trim(), sacWid.trim(), sacHei.trim()).filter { it.isNotEmpty() }
        val dims = raw.mapNotNull { it.toDoubleOrNull()?.takeIf { v -> v > 0.0 && v <= SAC_MAX_MM } }
        if (dims.size == raw.size && dims.size >= 2) sacMean(dims) else null
    }
    // 均值一算出来就覆盖平均直径输入框（网页 `watch(sacAutoMean, v => sacForm.value.value = v)` 同口径），
    // 用户不用自己算，也避免出现「大小 14×13×10 但均值写 15」这种自相矛盾的记录。
    LaunchedEffect(sacAutoMean) { if (sacAutoMean != null) newNumValue = fmt(sacAutoMean) }
    var fetalPosition by remember {
        mutableStateOf(data?.str("fetal_position")?.takeIf { it.isNotBlank() } ?: "")
    }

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
    // 第 228 轮：日期气泡挂在「日期」框正下方 ⇒ 记住那个框在**窗口坐标**里的位置
    var dateAnchor by remember { mutableStateOf<Rect?>(null) }

    // 第 273 轮：停下敲键盘 700ms 就把「当前数值」封一份写进 meta（密文，AAD 绑定 meta 键）。
    // 只对 15 个数值弹窗 + 新建态生效；输入被清空 ⇒ 只清「本次 kind + 日期」那份，别误删别的弹窗的草稿。
    LaunchedEffect(kind, dateStr, row, newNumValue) {
        // 第 277 轮：只给「单值弹窗」写这一份。多字段弹窗有自己的快照副作用（下面那段），
        // 两边都写同一个 meta 键会互相覆盖 —— 实测血压恢复后 700ms 被这里覆写成「只有收缩压」。
        if (!metricIsNew || numSpec == null) return@LaunchedEffect
        if (newNumValue.isBlank()) {
            if (readMetricDraft(app, kind.type, dateStr) != null) app.store.setMeta(METRIC_DRAFT_META, null)
            return@LaunchedEffect
        }
        delay(700)
        val at = ServerClock.hms(app.store, System.currentTimeMillis())
        withContext(Dispatchers.IO) {
            writeMetricDraft(app, kind.type, dateStr, newNumValue.trim(), at)
        }
    }
    // 第 277 轮：多字段弹窗（体重 / 血压 / 血糖 / 饮水 / 三围）同样「停手 700ms 就封一份」，
    // 区别是快照里把主值以外的那几格一并带上（`x`）——血压的舒张压、血糖的时段、三围的另两围。
    // 只在这一项当天还没有值时才写（编辑已有记录时原文就在库里，草稿只会多一份副本）。
    LaunchedEffect(
        kind, dateStr, row,
        weight, sys, dia, glucose, glucosePeriod, water, bust, waistCm, hip,
        bedtime, waketime, sleepQuality, dailyNote,
    ) {
        if (!multiKind || !metricIsNew) return@LaunchedEffect
        // 第 293 轮：睡眠的「质量」有默认值（fair），但它本身不代表用户动过手 ——
        // 两格时间与备注全空时不写草稿，否则一打开弹窗就冒出一条假「已恢复」提示条。
        if (kind == MetricKind.SLEEP &&
            bedtime.isBlank() && waketime.isBlank() && dailyNote.isBlank()
        ) {
            return@LaunchedEffect
        }
        val primary = when (kind) {
            MetricKind.WEIGHT -> weight
            MetricKind.BLOOD_PRESSURE -> sys
            MetricKind.BLOOD_GLUCOSE -> glucose
            MetricKind.WATER -> water
            MetricKind.SLEEP -> ""
            else -> bust
        }.trim()
        val extra = when (kind) {
            MetricKind.BLOOD_PRESSURE -> mapOf("dia" to dia.trim())
            MetricKind.BLOOD_GLUCOSE -> mapOf("period" to glucosePeriod, "note" to glucoseNote.trim())
            MetricKind.WAIST -> mapOf("waist" to waistCm.trim(), "hip" to hip.trim())
            MetricKind.SLEEP -> mapOf(
                "bed" to bedtime.trim(),
                "wake" to waketime.trim(),
                // 质量即便还是默认值也一起存：恢复后用户看到的选中项要与杀进程前一致
                "q" to sleepQuality,
                "note" to dailyNote.trim(),
            )
            else -> emptyMap()
        }.filterValues { it.isNotBlank() }
        if (primary.isBlank() && extra.isEmpty()) {
            if (readMetricDraft(app, kind.type, dateStr) != null) app.store.setMeta(METRIC_DRAFT_META, null)
            return@LaunchedEffect
        }
        delay(700)
        val at = ServerClock.hms(app.store, System.currentTimeMillis())
        withContext(Dispatchers.IO) {
            writeMetricDraft(app, kind.type, dateStr, primary, at, extra)
        }
    }

    // 第 347 轮：进症状弹窗时取一次自定义症状定义。取不到（飞行模式 / NAS 不可达）就退回内置清单，
    // 并把原话挂在「＋ 自定义症状」下面 —— 用户至少知道「现在加不了」而不是以为按钮坏了。
    // 第 350 轮：定义落本机快照（`Prefs.customSymptomsCache`，与 L-616 同型护栏）。取不到时先用
    // 上次成功取到的清单，用户自建的症状仍然选得到；提示改成「用的是本机缓存，新增要联网」，
    // 不再是「只能用内置清单」（那句在离线冷启时等于把用户自己的症状藏了）。
    LaunchedEffect(kind) {
        if (kind != MetricKind.SYMPTOMS) return@LaunchedEffect
        runCatching { withContext(Dispatchers.IO) { app.api.customSymptoms() } }
            .onSuccess { arr ->
                customSymptoms = (0 until arr.length())
                    .mapNotNull { i -> arr.optString(i).takeIf { it.isNotBlank() } }
                customSymptomHint = null
                runCatching { app.prefs.customSymptomsCache = jsonNames(customSymptoms) }
            }
            .onFailure { e ->
                val cached = runCatching {
                    JSONArray(app.prefs.customSymptomsCache.ifBlank { "[]" })
                }.getOrNull()
                    ?.let { arr -> (0 until arr.length()).mapNotNull { i -> arr.optString(i).takeIf { it.isNotBlank() } } }
                    .orEmpty()
                if (cached.isNotEmpty()) {
                    customSymptoms = cached
                    customSymptomHint = "自定义症状用的是本机上次取到的 ${cached.size} 条；现在加不了新的（" +
                        (e.message ?: "网络异常") + "）"
                } else {
                    customSymptomHint = "自定义症状没取到（" + (e.message ?: "网络异常") + "），现在只能用内置清单"
                }
            }
    }

    val today = Dates.todayStr()
    val isToday = dateStr == today
    // 清空确认里要写「MM-DD 这一天的…」，与记录页顶部日期标签同口径
    val dateLabel = Dates.parseDate(dateStr)?.let { Dates.md(it) } ?: dateStr

    fun save() {
        if (saving) return
        error = null
        val fields = JSONObject()
        when (kind) {
            MetricKind.WEIGHT -> {
                // 网页端 `saveWeight()`：先按当前单位换回 kg，再按 kg 判 20–400；
                // 单位选错时给「请检查单位是否选对」，比「需在 20–400 kg 之间」更指向问题。
                val v = WeightU.toKg(weight.trim().toDoubleOrNull(), weightUnit)
                if (v == null) { error = "请输入体重"; return }
                if (v < 20.0 || v > 400.0) { error = "体重数值看起来不太对，请检查单位是否选对"; return }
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
                // 第 293 轮：网页 `saveSleep` 里 `hours` 是 `number | undefined`，没填时间时
                // **这个字段根本不提交**（`doUpsert` 的 PATCH 只带有的键）⇒ 库里原来的 sleep_hours
                // 保持原值。App 之前一律写 `JSONObject.NULL`：编辑一条已存过时长的睡眠、两格时间
                // 本来就是空的（时间只落成 sleep_hours，不落 bedtime/waketime 两列），点「保存」
                // 就把 2 小时清成了空 —— 实测 09:55:25 applied 的 `sleep_hours=2`，再点一次保存变 null。
                // 现在同网页口径：编辑态且库里已有值 ⇒ 不碰这一列；只有新建态（库里本来就空）
                // 才显式写 NULL 把「没记」表达清楚。
                if (hours != null) {
                    fields.put("sleep_hours", hours)
                } else if (row?.data?.num("sleep_hours") == null) {
                    fields.put("sleep_hours", JSONObject.NULL)
                }
                fields.put("sleep_quality", sleepQuality)
                // 第 207 轮：网页 `saveSleep` 里 note 就是自由文本备注（`note: sleepForm.note`），
                // 不写时间范围。时间只体现在 sleep_hours，note 交给尾部统一的
                // `if (kind in DAILY_NOTE_KINDS) fields.put("note", dailyNote)`。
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
            // 早孕激素三项（第 229 轮）：网页端判据是 `if (!form.value.value)`（空与 0 都拦），
            // 上限来自各 `n-input-number` 的 `max`；`note` 与 hCG/尿酸一样无条件写。
            MetricKind.PROGESTERONE -> {
                val v = progesteroneValue.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入孕酮值"; return }
                if (v > 1000.0) { error = "孕酮值需在 0–1000 ng/mL 之间"; return }
                fields.put("progesterone", v)
                fields.put("note", progesteroneNote)
            }
            MetricKind.ESTRADIOL -> {
                val v = estradiolValue.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入雌二醇值"; return }
                if (v > 100000.0) { error = "雌二醇值需在 0–100000 pg/mL 之间"; return }
                fields.put("estradiol", v)
                fields.put("note", estradiolNote)
            }
            MetricKind.LH -> {
                val v = lhValue.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入促黄体生成素值"; return }
                if (v > 1000.0) { error = "促黄体生成素值需在 0–1000 mIU/mL 之间"; return }
                fields.put("lh", v)
                fields.put("note", lhNote)
            }
            // 第 319 轮：孕囊（NAS v0.0.40「大小三径 + 自动均值」，与网页 `saveSac` 同口径）。
            // 填了 2～3 个径线 ⇒ 平均直径按均值算并一起提交；只填 1 个 ⇒ 拦回，让人改填平均直径；
            // 一个都不填 ⇒ 旧行为（只写平均直径），同时把 size 显式置空（网页也是 `gestational_sac_size: null`）。
            MetricKind.GESTATIONAL_SAC -> {
                val raw = listOf(sacLen.trim(), sacWid.trim(), sacHei.trim()).filter { it.isNotEmpty() }
                val dims = raw.mapNotNull { it.toDoubleOrNull()?.takeIf { v -> v > 0.0 && v <= SAC_MAX_MM } }
                if (dims.size != raw.size) {
                    error = "孕囊大小每个数值需在 0–${fmt(SAC_MAX_MM)} mm 之间，请检查单位"
                    return
                }
                if (dims.size == 1) {
                    error = "孕囊大小请填写 2～3 个数值（长、宽、高）；只有 1 个数值时直接填平均直径"
                    return
                }
                if (dims.size >= 2) {
                    fields.put("gestational_sac", sacMean(dims))
                    fields.put("gestational_sac_size", dims.joinToString("×") { fmt(it) })
                } else {
                    val v = newNumValue.trim().toDoubleOrNull()
                    if (v == null || v <= 0.0) { error = "请输入孕囊大小或平均直径"; return }
                    if (v < 0.0 || v > SAC_MAX_MM) { error = "孕囊需在 0–${fmt(SAC_MAX_MM)} mm 之间"; return }
                    fields.put("gestational_sac", v)
                    fields.put("gestational_sac_size", JSONObject.NULL)
                }
                fields.put("note", newNumNote)
            }
            // 第 230 轮：12 个数值型新弹窗（产检 7 + 化验 6）。
            // 网页端判据一律 `if (!form.xxx)` —— 空与 0 都拦，提示「请输入X值」；上限来自 `n-input-number`
            // 的 `max`（网页是输入时夹住，这里在保存时挡回去并说明范围）。
            MetricKind.FUNDAL_HEIGHT, MetricKind.ABDOMINAL_GIRTH, MetricKind.CERVICAL_LENGTH,
            MetricKind.AMNIOTIC_FLUID_INDEX, MetricKind.UMBILICAL_SD, MetricKind.FETAL_WEIGHT_EST,
            MetricKind.HEMOGLOBIN, MetricKind.TSH, MetricKind.FERRITIN,
            MetricKind.VITAMIN_D, MetricKind.HBA1C, MetricKind.BILE_ACID,
            -> {
                val spec = NUMBER_FIELD_SPECS.getValue(kind)
                val v = newNumValue.trim().toDoubleOrNull()
                if (v == null || v <= 0.0) { error = "请输入${spec.short}值"; return }
                val unit = spec.label.substringAfter("(", "").substringBefore(")", "").trim()
                if (v < spec.min || v > spec.max) {
                    error = "${spec.short}需在 ${fmt(spec.min)}–${fmt(spec.max)}" +
                        (if (unit.isNotEmpty()) " $unit" else "") + " 之间"
                    return
                }
                fields.put(spec.key, v)
                // 与 hCG/尿酸/三项激素同一个口径：网页 `note: form.note` 无条件写共享 note 列
                fields.put("note", newNumNote)
            }
            // 胎位是**选项型**（头位/臀位/横位/斜位），存文本原样（网页 `data.fetal_position = value`）
            MetricKind.FETAL_POSITION -> {
                if (fetalPosition.isBlank()) { error = "请选择胎位"; return }
                fields.put("fetal_position", fetalPosition)
                fields.put("note", newNumNote)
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
        // 第 206 轮：这 11 类网页端都是 `note: form.note` 无条件写入（空串=清空当天共享备注），
        // 与上面血糖/运动/用药/hCG/尿酸/爱爱那几支同一个口径。
        if (kind in DAILY_NOTE_KINDS) fields.put("note", dailyNote)
        saving = true
        runCatching { app.repo.saveDaily(dateStr, fields) }
            .onSuccess {
                saving = false
                // 第 273 轮：保存成功 ⇒ 清草稿（否则下次打开会把已存过的值当成「恢复的草稿」再填一遍）
                // 第 277 轮：多字段弹窗（体重/血压/血糖/饮水/三围）也有了草稿，同一处一起清
                if (numSpec != null || multiKind) app.store.setMeta(METRIC_DRAFT_META, null)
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
                // 第 208 轮：血糖保存时写的是 `note`（共享列）；清空这一项也得把备注一起清
                fields.put("note", JSONObject.NULL)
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
                // note 由下面 `if (kind in DAILY_NOTE_KINDS)` 统一清（第 207 轮起睡眠的 note 就是备注）；
                // 老数据里 note 若还是 `22:00~07:00`，那串在这里也是同一个值、一起清掉。
            }
            MetricKind.EDEMA -> fields.put("edema_level", JSONObject.NULL)
            MetricKind.DISCHARGE -> fields.put("vaginal_discharge", JSONObject.NULL)
            MetricKind.SKIN -> fields.put("skin_condition", JSONObject.NULL)
            MetricKind.URINATION -> fields.put("urination_frequency", JSONObject.NULL)
            MetricKind.STOOL -> fields.put("stool_record", JSONObject.NULL)
            MetricKind.DIET -> fields.put("diet_note", JSONObject.NULL)
            // 第 208 轮：这 6 类（血糖 / 运动 / 用药 / hCG / 尿酸 / 爱爱）保存时都无条件写共享 `note`
            // （网页 `save*` 里 `note: form.note`），所以「清空这一项」也要一并清 note ——
            // 否则清完指标，网页端「当天备注」还挂着刚写的那句话（L-309 的残留）。
            MetricKind.EXERCISE -> {
                fields.put("exercise_type", JSONObject.NULL)
                fields.put("exercise_duration", JSONObject.NULL)
                fields.put("exercise_intensity", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.SUPPLEMENT -> fields.put("supplement_record", JSONObject.NULL)
            MetricKind.MEDICATION -> {
                fields.put("medication", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.HABIT -> fields.put("habit_text", JSONObject.NULL)
            MetricKind.HCG -> {
                fields.put("hcg_value", JSONObject.NULL)
                fields.put("hcg_weeks", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.URIC_ACID -> {
                fields.put("uric_acid", JSONObject.NULL)
                fields.put("uric_acid_period", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            // 第 229 轮：三项早孕激素保存时都无条件写共享 `note`，清空要一起清
            MetricKind.PROGESTERONE -> {
                fields.put("progesterone", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.ESTRADIOL -> {
                fields.put("estradiol", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.LH -> {
                fields.put("lh", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            // 第 319 轮：孕囊这一项现在还有「大小三径」，清空要把两列一起清（否则 size 留着、均值成了空，
            // 列表上就变成「14×13×10 mm」但库里没有均值 —— 网页清空时也是一并置空）。
            MetricKind.GESTATIONAL_SAC -> {
                fields.put("gestational_sac", JSONObject.NULL)
                fields.put("gestational_sac_size", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            // 第 230 轮：13 个新弹窗保存时都无条件写共享 note ⇒ 清空也得一并清
            MetricKind.FUNDAL_HEIGHT, MetricKind.ABDOMINAL_GIRTH, MetricKind.CERVICAL_LENGTH,
            MetricKind.AMNIOTIC_FLUID_INDEX, MetricKind.UMBILICAL_SD, MetricKind.FETAL_WEIGHT_EST,
            MetricKind.HEMOGLOBIN, MetricKind.TSH, MetricKind.FERRITIN,
            MetricKind.VITAMIN_D, MetricKind.HBA1C, MetricKind.BILE_ACID,
            -> {
                fields.put(NUMBER_FIELD_SPECS.getValue(kind).key, JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.FETAL_POSITION -> {
                fields.put("fetal_position", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
            MetricKind.INTIMACY -> {
                fields.put("intimacy_record", JSONObject.NULL)
                fields.put("note", JSONObject.NULL)
            }
        }
        // 第 206 轮：这 11 类保存时 `note` 是**无条件**写入（网页端 `note: form.note`），
        // 所以「清空这一项」也得把共享 note 一并置空，否则清完界面上还挂着刚写的备注。
        if (kind in DAILY_NOTE_KINDS) fields.put("note", JSONObject.NULL)
        saving = true
        runCatching { app.repo.pregnancyId(); app.repo.saveDaily(dateStr, fields) }
            .onSuccess {
                saving = false
                // 第 273 轮：清空该记录成功 ⇒ 这份草稿也作废（不然下次打开又把它填回来）
                if (numSpec != null || multiKind) app.store.setMeta(METRIC_DRAFT_META, null)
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
        // 第 226 轮：日期盘开在本窗口里，返回键要先收盘、再收弹窗（BackHandler 在同一窗口里
        // 抢不过 Dialog 自己的返回回调，实测一次返回会把两层一起关掉，所以在这里分流）
        onDismissRequest = {
            if (datePick) onPickDismiss() else if (!saving) onDismiss()
        },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                // 贴底摆放后，`navigationBarsPadding()` 在全屏 Dialog（decorFitsSystemWindows=false）里
                // 拿不到手势条高度，实测卡片会压到屏幕最底、页脚被遮——这里显式留 40dp（网页底距 10px 的等价）。
                .padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 76.dp),
            // 430 宽实测：网页端这张卡不是居中，而是**贴着底部**（top 890 / bottom 1390，视口 1400），
            // 左右留 (430-395.6)/2 = 17.2、底部留 10。App 原来居中，位置差半屏。
            contentAlignment = Alignment.BottomCenter,
        ) {
            // 第 201 轮：卡片按网页端 `n-modal preset="card"` 的 430 宽真值改
            // （`r201meas.mjs` 实测 `.n-modal` 395.6×430.4、br **18**、bg `#FFFAFD`；
            //  430×0.92 = 395.6 ⇒ `width: 92vw; max-width: 400/420px`）。
            // 第 206 轮：宽必须先夹上限再算 vw（`.fillMaxWidth(f).widthIn(max)` 顺序反了 ——
            // fillMaxWidth 把约束定成定值，内层的 widthIn 夹不动，448dp 屏上仍然是 412）。
            // 第 207 轮补：`BoxWithConstraints` 在左右各 12dp 的 padding **之后**，`maxWidth`
            // 已经少了 24（实测 424 而屏是 448）⇒ 92vw 算成 390 而不是网页的 412/400。
            // 所以基准要把这 24 加回来，才是网页 `width: 92vw` 的真分母。
            val capW = if (kind in WIDE_DIALOG_KINDS) 420.dp else 400.dp
            val vw = if (kind in WIDE_DIALOG_KINDS) 0.94f else 0.92f
            val screenW = maxWidth + 24.dp
            val cardW = minOf(screenW * vw, capW)
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
                modifier = Modifier.width(cardW),
            ) {
                Column(Modifier.heightIn(max = 620.dp)) {
                    // 网页端 `.n-card-header` 实测 h88 / padding 24、标题 18px·600·lh28.8（`#1F1730`）。
                    // 第 206 轮：上下补齐 24 ⇒ 24+40+24 = 88（原来 20/12 只有 72），标题基线才对得上。
                    // 第 225 轮：标题右角那句静态「记到 MM-DD」撤了 —— 网页端这里只有标题，
                    // 日期是**弹窗里的第一个字段**（`<label>日期</label>` + `n-date-picker`），见下方。
                    Row(
                        Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, top = 24.dp, bottom = 24.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            kind.dialogTitle,
                            fontSize = 18.sp,
                            lineHeight = 28.8.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Spacer(Modifier.weight(1f))
                        Box(
                            Modifier
                                .size(40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .clickable { if (!saving) onDismiss() },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                Icons.Outlined.Close,
                                contentDescription = "关闭",
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }

                    Column(
                        Modifier
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 24.dp),
                    ) {
                        // 第 273 轮：草稿恢复提示条（48dp，与日记页同款文案 / 配色；只在恢复出草稿时出现）
                        draftAt?.let { at ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .height(48.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "已恢复 $at 自动存的草稿",
                                    fontSize = 13.sp,
                                    lineHeight = 20.sp,
                                    color = Pj.c(0xFF5C5275),
                                    modifier = Modifier.weight(1f),
                                )
                                Box(
                                    Modifier
                                        .height(48.dp)
                                        .clickable {
                                            app.store.setMeta(METRIC_DRAFT_META, null)
                                            newNumValue = ""
                                            // 第 277 轮：多字段弹窗里恢复出来的几格也要一起清掉，
                                            // 否则「丢弃草稿」只清了提示条，输入框里还是那份恢复的值
                                            if (multiKind) {
                                                weight = ""; sys = ""; dia = ""
                                                glucose = ""; water = ""
                                                bust = ""; waistCm = ""; hip = ""
                                                // 第 293 轮：睡眠恢复出来的两格时间 / 质量 / 备注也一起清
                                                bedtime = ""; waketime = ""
                                                sleepQuality = "fair"; dailyNote = ""
                                            }
                                            draftAt = null
                                        },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text("丢弃草稿", fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                        // 网页 `RecordView.vue` 每个小弹窗的第一个字段都是「日期」+ `n-date-picker`
                        // （`.qf-group > label` 日期 ⇒ 提交 `record_date`）。这里做成可点的日期框，
                        // 点开走 `PjDatePopup`（与记录页顶部、`QuickLogDialog` 同一个日期盘）。
                        QfLabel("日期")
                        Spacer(Modifier.height(6.dp))
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                // 第 228 轮：点开时把本框在窗口里的位置交给日期气泡，让它贴着本框下沿弹出
                                .onGloballyPositioned { dateAnchor = it.boundsInWindow() }
                                .clickable(onClick = onPickDate),
                        ) {
                            Row(
                                Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    if (isToday) "$dateStr（今天）" else dateStr,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Spacer(Modifier.weight(1f))
                                Text(
                                    "更改",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                        if (!isToday) {
                            // 网页端改了日期只写 `record_date`，不解释写去哪一天；这里补一句，
                            // 否则用户以为在补今天、其实写进了另一天（与 QuickLogDialog 同款提示）
                            Surface(
                                color = Pj.c(0xFFFFF7E6),
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(
                                    "补记到 $dateStr：汇总写在那一天，当前这天不动",
                                    style = MaterialTheme.typography.bodySmall,
                                    // 网页 `.qf-date-hint { color: var(--warning-ink,#8a5a00) }` → 真值 #7D4F0D
                                    color = Pj.c(0xFF7D4F0D),
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                )
                            }
                        }
                        Spacer(Modifier.height(14.dp))
                        when (kind) {
                            MetricKind.WEIGHT -> {
                                // 网页端 `RecordView.vue` L157–178：label 右侧一个 kg/斤 分段开关，
                                // 输入框上下限按单位给（kg 30–200 / 斤 60–400），下面一句换算说明。
                                // 切单位时把**已填的数值**按旧单位换回 kg 再换成新单位（不让人重填）。
                                val unitLabel = WeightU.label(weightUnit)
                                val bounds = WeightU.bounds(weightUnit)
                                MetricField(
                                    "体重 ($unitLabel)",
                                    weight,
                                    placeholder = "请输入体重（$unitLabel）",
                                    supporting = "范围 ${WeightU.num(bounds.first)}–${WeightU.num(bounds.second)} $unitLabel",
                                    labelTrailing = {
                                        WeightUnitSwitch(weightUnit) { next ->
                                            if (next != weightUnit) {
                                                val kg = WeightU.toKg(weight.trim().toDoubleOrNull(), weightUnit)
                                                app.prefs.setWeightUnit(next)
                                                weight = WeightU.display(kg, next)?.let { WeightU.num(it) } ?: ""
                                            }
                                        }
                                    },
                                    onValueChange = { weight = it },
                                )
                                Spacer(Modifier.height(4.dp))
                                HintText(
                                    if (WeightU.isJin(weightUnit)) "按 kg 统一保存；填「斤」会自动换算（1 kg = 2 斤）"
                                    else "按 kg 统一保存；可切到「斤」直接填",
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕早期体重变化通常不大，整个孕期增重范围因孕前 BMI 而异（可参考统计页增重参考）；短期明显增重或下降请咨询医生")
                            }
                            MetricKind.BLOOD_PRESSURE -> {
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    MetricField(
                                        "收缩压 (mmHg)",
                                        sys,
                                        Modifier.weight(1f),
                                        placeholder = "高压",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { sys = it.filter { ch -> ch.isDigit() } },
                                    )
                                    MetricField(
                                        "舒张压 (mmHg)",
                                        dia,
                                        Modifier.weight(1f),
                                        placeholder = "低压",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { dia = it.filter { ch -> ch.isDigit() } },
                                    )
                                }
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期血压 ≥140/90 mmHg 提示偏高，需警惕妊娠期高血压；≥160/110 mmHg 或伴头痛、视物模糊、上腹不适，请立即就医")
                            }
                            MetricKind.BLOOD_GLUCOSE -> {
                                QfLabel("测量时段")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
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
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "血糖值 (mmol/L)",
                                    glucose,
                                    placeholder = "请输入",
                                    supporting = "只写选中这一列，其它时间段不动",
                                    onValueChange = { glucose = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("妊娠期血糖管理目标通常为：空腹 ＜5.3、餐后1小时 ＜7.8、餐后2小时 ＜6.7 mmol/L（日常自测口径）；具体目标请遵医嘱")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    glucoseNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "可选",
                                    onValueChange = { glucoseNote = it },
                                )
                            }
                            MetricKind.WATER -> {
                                MetricField(
                                    "饮水量 (ml)",
                                    water,
                                    placeholder = "今日总饮水量",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "孕期每日饮水建议：孕早期约 1500~1700 ml，孕中晚期约 1700 ml（《中国居民膳食指南（2022）》）；出汗多或天热可适当增加",
                                    onValueChange = { water = it.filter { ch -> ch.isDigit() } },
                                )
                            }
                            MetricKind.MOOD -> {
                                QfLabel("今天心情如何？")
                                Spacer(Modifier.height(6.dp))
                                MoodChipRow(selected = mood, onSelect = { mood = it })
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "心情备注（可选）",
                                    moodNote,
                                    singleLine = false,
                                    minLines = 2,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "记录一下今天的心情…",
                                    onValueChange = { moodNote = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期情绪波动较常见；若持续情绪低落、焦虑明显或影响睡眠和生活，请及时向家人或产科医生求助")
                            }
                            MetricKind.WAIST -> {
                                // 第 207 轮 430 宽实测（`r207-w-waist.png`）：网页三项是**竖排三行**
                                // （每项 `.qf-group` 100% 宽 = 345.6、高 66.8、input 40 / br8），
                                // App 之前塞在一行三列里，每列只有 ~110 宽，字被挤。
                                MetricField(
                                    "胸围 (cm)",
                                    bust,
                                    placeholder = "如：92",
                                    onValueChange = { bust = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "腰围 (cm)",
                                    waistCm,
                                    placeholder = "如：85",
                                    onValueChange = { waistCm = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "臀围 (cm)",
                                    hip,
                                    placeholder = "如：95",
                                    onValueChange = { hip = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                // `.form-hint-text` 紧跟臀围、`margin-top -6` ⇒ 视觉间隙 14-6=8
                                Spacer(Modifier.height(8.dp))
                                HintText("只填其中一两项也可以；建议固定时间（如晨起空腹）测量，便于前后对比")
                            }
                            MetricKind.TEMPERATURE -> {
                                MetricField(
                                    "体温 (°C)",
                                    temperature,
                                    placeholder = "36.5",
                                    onValueChange = { temperature = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期基础体温可较平时略高（约 0.3~0.5℃）；腋温 ≥37.3℃ 建议复测，≥38℃ 或伴寒战、咽痛等不适请及时就医")
                            }
                            MetricKind.FETAL_HEART_RATE -> {
                                MetricField(
                                    "胎心率 (bpm)",
                                    fetalHeart,
                                    placeholder = "110-160",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { fetalHeart = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("正常胎心基线 110~160 bpm；单次听诊短暂偏离可休息后复测，持续低于 110 或高于 160 请及时就医")
                            }
                            MetricKind.SYMPTOMS -> {
                                QfLabel("选择症状（可多选）")
                                Spacer(Modifier.height(6.dp))
                                MultiSegmentSelector(
                                    // 第 353 轮：已选中但**不在清单里**的值也要给一个 chip。
                                    // 场景：网页端/另一台手机把某个自定义症状删了，而今天这条记录里还留着它。
                                    // 以前这种值在弹窗里没有入口 ——「有值却看不见」，与 L-615 / L-616 同型。
                                    options = SYMPTOM_OPTIONS + customSymptoms +
                                        symptoms.filter { it !in SYMPTOM_OPTIONS && !customSymptoms.contains(it) },
                                    selected = symptoms,
                                    accent = Pj.c(0xFFF06292),
                                    onToggle = { s ->
                                        symptoms = if (symptoms.contains(s)) symptoms - s else symptoms + s
                                    },
                                )
                                // 第 347 轮：自建标签入口（对齐网页端 customSymptomApi.create）。
                                // 48dp 触控区照 §1；这里只加不删 —— 删除自定义症状网页端有、手机端见 README 待补。
                                Spacer(Modifier.height(2.dp))
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 48.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(enabled = !addingSymptom) {
                                            addSymptomError = null
                                            addSymptomName = ""
                                            addSymptomOpen = true
                                        },
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        "＋ 自定义症状",
                                        fontSize = 14.sp,
                                        lineHeight = 22.4.sp,
                                        color = Pj.c(0xFFF06292),
                                    )
                                }
                                // 第 353 轮：删除入口（替换掉原来那句「这里只加不删」的说明）。
                                // 只在真有自定义项时出现，48dp 触控区，点开是一张逐项删除的弹窗。
                                if (customSymptoms.isNotEmpty()) {
                                    Row(
                                        Modifier
                                            .fillMaxWidth()
                                            .heightIn(min = 48.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable(enabled = !addingSymptom) {
                                                manageSymptomError = null
                                                manageSymptomOpen = true
                                            },
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(
                                            "管理自定义症状（${customSymptoms.size}）",
                                            fontSize = 13.sp,
                                            lineHeight = 20.8.sp,
                                            color = Pj.c(0xFF6B6480),
                                        )
                                    }
                                }
                                val orphanSymptoms = symptoms.filter {
                                    it !in SYMPTOM_OPTIONS && !customSymptoms.contains(it)
                                }
                                if (orphanSymptoms.isNotEmpty()) {
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        "「${orphanSymptoms.joinToString("、")}」已经不在 NAS 的症状清单里了，" +
                                            "但今天这条记录里还留着 —— 不需要的话点一下即可取消。",
                                        fontSize = 12.sp,
                                        lineHeight = 19.2.sp,
                                        color = Pj.c(0xFF6B6480),
                                    )
                                }
                                if (customSymptomHint != null) {
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        customSymptomHint ?: "",
                                        fontSize = 12.sp,
                                        lineHeight = 19.2.sp,
                                        color = Pj.c(0xFF6B6480),
                                    )
                                }
                                Spacer(Modifier.height(8.dp))
                                HintText("如出现剧烈腹痛、阴道出血、持续头痛或视物模糊、胎动明显减少等情况，请立即就医；记录可带给产检医生参考")
                            }
                            MetricKind.SLEEP -> {
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    SleepTimeField("入睡时间", bedtime, Modifier.weight(1f)) { timePick = "bed" }
                                    SleepTimeField("起床时间", waketime, Modifier.weight(1f)) { timePick = "wake" }
                                }
                                if (bedtime.isNotBlank() && waketime.isNotBlank()) {
                                    Spacer(Modifier.height(8.dp))
                                    HintText("睡眠时长 ${fmt(hoursText(bedtime, waketime))} 小时（跨天自动 +24h）")
                                } else if (data?.num("sleep_hours") != null) {
                                    // 第 293 轮：编辑一条已记过时长的睡眠时，两格时间必然是空的
                                    // （时间只折算成 sleep_hours 落库），原来这里什么都不显示 ⇒
                                    // 用户看不出库里已有 2 小时，重选时间又只能从 00:00 附近翻。
                                    // 现在把「已记多少」摆出来，并说明不动时间就等于保持原值。
                                    Spacer(Modifier.height(8.dp))
                                    HintText("已记录睡眠时长 ${fmt(data.num("sleep_hours"))} 小时（不重选时间就保持原值）")
                                }
                                Spacer(Modifier.height(14.dp))
                                QfLabel("睡眠质量")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    // SLEEP_QUALITY_OPTIONS 的顺序（差 / 一般 / 好），值一律英文
                                    options = listOf("poor" to "差", "fair" to "一般", "good" to "好"),
                                    selected = sleepQuality,
                                    onSelect = { sleepQuality = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕晚期建议侧卧（左右均可），避免长时间仰卧")
                            }
                            MetricKind.EDEMA -> {
                                QfLabel("水肿程度")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = listOf(
                                        "none" to "无", "mild" to "轻度",
                                        "moderate" to "中度", "severe" to "重度",
                                    ),
                                    selected = edemaLevel,
                                    onSelect = { edemaLevel = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕晚期轻微水肿较常见，可抬高下肢、少盐饮食；若短期内明显加重，或伴头痛、视物模糊、血压升高，请立即就医；若出现单侧下肢肿胀、疼痛，需警惕静脉血栓，请及时就诊")
                            }
                            MetricKind.DISCHARGE -> {
                                QfLabel("分泌物情况")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = listOf("normal" to "正常", "more" to "偏多", "abnormal" to "异常"),
                                    selected = discharge,
                                    onSelect = { discharge = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期分泌物增多多为正常；若出现异味、颜色异常、豆腐渣样，或伴瘙痒灼痛，请就医检查；若阴道持续流出清亮液体、像流水一样止不住，需警惕胎膜早破，请立即就医")
                            }
                            MetricKind.SKIN -> {
                                QfLabel("皮肤状况")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = listOf(
                                        "normal" to "正常", "stretch_marks" to "妊娠纹",
                                        "itchy" to "瘙痒", "melasma" to "色素沉着",
                                    ),
                                    selected = skinCondition,
                                    onSelect = { skinCondition = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("妊娠纹多出现在腹部与大腿，控制体重增速有帮助；若出现无皮疹的全身瘙痒（尤其手心脚心），请尽快就医排查胆汁淤积")
                            }
                            MetricKind.URINATION -> {
                                QfLabel("排尿情况")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = listOf("normal" to "正常", "frequent" to "尿频", "painful" to "尿痛"),
                                    selected = urination,
                                    onSelect = { urination = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕早期与孕晚期尿频多为正常（子宫压迫膀胱）；若伴尿痛、尿急或发热，可能是尿路感染，需尽早就医，不要自行用药")
                            }
                            MetricKind.STOOL -> {
                                MetricField(
                                    "排便次数",
                                    stoolCount,
                                    placeholder = "次数",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–10 次；今天没排可以填 0",
                                    onValueChange = { stoolCount = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(14.dp))
                                QfLabel("便质")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = listOf(
                                        "hard" to "干硬", "normal" to "正常",
                                        "soft" to "偏软", "diarrhea" to "腹泻",
                                    ),
                                    selected = stoolConsistency,
                                    onSelect = { stoolConsistency = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期便秘较常见：多喝水、增加膳食纤维、适量活动有帮助；若便血、黑便或持续腹泻，请就医")
                                // 网页端这个小弹窗**没有**「颜色」这一组（颜色只在大弹窗 AddRecordDialog 里），
                                // 而且它的 saveStool 只写 `{count, consistency}` ⇒ 每存一次就把已填的颜色丢掉。
                                // App 这里不放这一组（视觉对齐），但保存时仍带上回填到的 color（不复制丢数据的行为）。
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
                                        MetricField(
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
                                    Spacer(Modifier.height(14.dp))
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
                                HintText("孕期饮食注意生熟分开、肉蛋奶煮熟，避免饮酒和未巴氏消毒的奶制品；记录大致吃了什么即可。空着内容的餐次不会提交，只记一餐也可以")
                            }
                            MetricKind.EXERCISE -> {
                                // 第 208 轮 430 宽实测（`r208-w-exercise.png`）：运动类型与时长是
                                // **一行两列**（`.qf-row { gap: 12 }`，各 171.1 宽），类型是 `n-select`
                                // （40 高 / br10），时长是 `n-input-number`（40 高 / br8）；App 原来
                                // 是「文本框 + 6 项分段 + 时长整行」，占三行、宽度也对不上。
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    PjSelectField(
                                        "运动类型",
                                        exerciseType,
                                        "选择运动类型",
                                        Modifier.weight(1f),
                                    ) { optionPick = "exercise" }
                                    MetricField(
                                        "时长(分钟)",
                                        exerciseDuration,
                                        Modifier.weight(1f),
                                        placeholder = "分钟",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { exerciseDuration = it.filter { ch -> ch.isDigit() } },
                                    )
                                }
                                Spacer(Modifier.height(14.dp))
                                QfLabel("强度感受（可选）")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = listOf("轻松" to "轻松", "中等" to "中等", "较累" to "较累"),
                                    selected = exerciseIntensity.takeIf { it.isNotBlank() },
                                    onSelect = { exerciseIntensity = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("无禁忌时孕期一般建议每周至少 150 分钟中等强度运动（如快走、游泳、孕期瑜伽）；如出现出血、腹痛、阴道流液或明显不适，请停止运动并及时就医")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    exerciseNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "可选",
                                    onValueChange = { exerciseNote = it },
                                )
                            }
                            MetricKind.SUPPLEMENT -> {
                                DoseHint("长期按医嘱吃的（如叶酸、钙片）请到「用药/补充」建计划 —— 到点自动提醒、吃完打卡。这里只做临时补记。")
                                Spacer(Modifier.height(14.dp))
                                QfLabel("今日补充（可多选）")
                                Spacer(Modifier.height(6.dp))
                                MultiSegmentSelector(
                                    options = SUPPLEMENT_OPTIONS,
                                    selected = supplements,
                                    accent = Pj.c(0xFF06B6D4),
                                    onToggle = { s ->
                                        supplements = if (supplements.contains(s)) supplements - s else supplements + s
                                    },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("补充剂种类和剂量请遵医嘱；燕窝、鱼胶等滋补品并无明确的孕期功效证据，均衡饮食优先")
                            }
                            MetricKind.MEDICATION -> {
                                DoseHint("长期按医嘱吃的（如优甲乐）请到「用药/补充」建计划 —— 到点自动提醒、吃完打卡。这里只做临时补记。")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "药品名称",
                                    medName,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：叶酸片、对乙酰氨基酚",
                                    onValueChange = { medName = it },
                                )
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "剂量",
                                    medDosage,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：500mg、1 片",
                                    onValueChange = { medDosage = it },
                                )
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "服用频次",
                                    medFrequency,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：一日三次、按需",
                                    onValueChange = { medFrequency = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期用药前请先咨询医生或药师；已确诊疾病需长期服药的，不要自行停药或减量")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    medNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：医生开的、饭后服用",
                                    onValueChange = { medNote = it },
                                )
                            }
                            MetricKind.HABIT -> {
                                MetricField(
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
                                // 网页 `gestationalAgeForPregnancyOn`：按**记录日期**算孕周，写成
                                // 小数（6 周 3 天 → 6.4），超过 42 周或早于末次月经就不自动填。
                                val autoAge = remember(dateStr) {
                                    app.repo.weekOn(dateStr)?.takeIf { it.first in 0..42 }
                                }
                                LaunchedEffect(dateStr, autoAge) {
                                    if (!hcgWeeksTouched) {
                                        hcgWeeks = autoAge?.let { (w, d) -> hcgWeekText(w, d) }.orEmpty()
                                    }
                                }
                                MetricField(
                                    "HCG 值 (mIU/mL)",
                                    hcgValue,
                                    placeholder = "如：50000",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–1000000 mIU/mL",
                                    onValueChange = { hcgValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "孕周（可选，用于参考范围）",
                                    hcgWeeks,
                                    placeholder = "如：6.5",
                                    supporting = null,
                                    onValueChange = {
                                        hcgWeeksTouched = true
                                        hcgWeeks = it.filter { ch -> ch.isDigit() || ch == '.' }
                                    },
                                )
                                // 网页 `.auto-week-hint`：把「自动算出来的 周+天」明明白白写出来，
                                // 手改过以后给一个「按日期重算」把它退回去 —— 否则用户改错了没路回来。
                                if (autoAge != null) {
                                    val (w, d) = autoAge
                                    Spacer(Modifier.height(4.dp))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            "按末次月经/预产期自动算：孕 $w 周 $d 天（" +
                                                (if (hcgWeeksTouched) "当前为手动填写" else "已自动填入 ${hcgWeekText(w, d)} 周") +
                                                "）",
                                            fontSize = 12.sp,
                                            lineHeight = 19.2.sp,
                                            color = Pj.c(0xFF6B6480),
                                            modifier = Modifier.weight(1f),
                                        )
                                        if (hcgWeeksTouched) {
                                            Text(
                                                "按日期重算",
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = Pj.c(0xFFC44680),
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(4.dp))
                                                    // 真跑踩坑（R257 取证）：只把 touched 置回 false 不够 ——
                                                    // LaunchedEffect 的 key 是 (dateStr, autoAge)，两者都没变就不会重跑，
                                                    // 按了「按日期重算」看不出反应。这里直接把值写回去，别靠副作用。
                                                    .clickable {
                                                        hcgWeeksTouched = false
                                                        hcgWeeks = autoAge.let { (aw, ad) -> hcgWeekText(aw, ad) }
                                                    }
                                                    .padding(horizontal = 4.dp, vertical = 2.dp),
                                            )
                                        }
                                    }
                                } else if (!hcgWeeksTouched) {
                                    // 网页 `hcgAutoNote`：日期落在孕期外时说清楚为什么不填，
                                    // 而不是让孕周输入框莫名其妙地空着。
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        app.repo.weekHintOn(dateStr),
                                        fontSize = 12.sp,
                                        lineHeight = 19.2.sp,
                                        color = Pj.c(0xFF6B6480),
                                    )
                                }
                                Spacer(Modifier.height(8.dp))
                                HintText("孕早期约 8~10 周达到峰值，之后逐渐下降；参考范围因孕周和检测方法不同而异，请以检验报告单为准")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    hcgNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：翻倍情况、医生建议等",
                                    onValueChange = { hcgNote = it },
                                )
                            }
                            // 第 229 轮：三项早孕激素（网页 `285ef87`）。三个小弹窗结构一样：
                            // 一个 `n-input-number` + 一行 `.form-hint-text` + 「当天备注（可选）」。
                            // 提示文案逐字照网页 —— 网页端刻意**不写死孕周阈值**（以报告单为准）。
                            MetricKind.PROGESTERONE -> {
                                MetricField(
                                    "孕酮 (ng/mL)",
                                    progesteroneValue,
                                    placeholder = "如：25.6",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { progesteroneValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("参考范围因孕周和检测方法不同而异，请以检验报告单为准；数值异常请咨询医生")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    progesteroneNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：检测医院、医生建议等",
                                    onValueChange = { progesteroneNote = it },
                                )
                            }
                            MetricKind.ESTRADIOL -> {
                                MetricField(
                                    "雌二醇 (pg/mL)",
                                    estradiolValue,
                                    placeholder = "如：300",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { estradiolValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("参考范围因孕周和检测方法不同而异，请以检验报告单为准；数值异常请咨询医生")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    estradiolNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：检测医院、医生建议等",
                                    onValueChange = { estradiolNote = it },
                                )
                            }
                            MetricKind.LH -> {
                                MetricField(
                                    "促黄体生成素 (mIU/mL)",
                                    lhValue,
                                    placeholder = "如：1.2",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { lhValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("孕期检测多用于辅助判断，请以检验报告单和医生解读为准")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    lhNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：检测医院、医生建议等",
                                    onValueChange = { lhNote = it },
                                )
                            }
                            // 第 319 轮：孕囊（NAS v0.0.40，网页 `RecordView.vue` 的 `sac` 弹窗）——
                            // 「孕囊大小（长 × 宽 × 高，mm，可选）」三个输入用 × 连 → 只填 1 个时一行提示
                            // → 「孕囊平均直径 (mm)」（均值已算好时输入框跟着变）→ form-hint 原文 → 备注。
                            // 网页端三个 `n-input-number` 都是 `:min="0" :max="120" :step="0.1"`。
                            MetricKind.GESTATIONAL_SAC -> {
                                QfLabel("孕囊大小（长 × 宽 × 高，mm，可选）")
                                Spacer(Modifier.height(6.dp))
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    MetricField(
                                        "长",
                                        sacLen,
                                        Modifier.weight(1f),
                                        placeholder = "如 14",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { sacLen = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                    Text("×", fontSize = 13.sp, color = Pj.c(0xFF5C5275))
                                    MetricField(
                                        "宽",
                                        sacWid,
                                        Modifier.weight(1f),
                                        placeholder = "如 13",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { sacWid = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                    Text("×", fontSize = 13.sp, color = Pj.c(0xFF5C5275))
                                    MetricField(
                                        "高",
                                        sacHei,
                                        Modifier.weight(1f),
                                        placeholder = "如 10",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { sacHei = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                }
                                if (sacFilledCount == 1) {
                                    Spacer(Modifier.height(8.dp))
                                    HintText("孕囊大小请填写 2～3 个数值（长、宽、高）；只有 1 个数值时直接填平均直径")
                                }
                                Spacer(Modifier.height(14.dp))
                                val spec = NUMBER_FIELD_SPECS.getValue(kind)
                                MetricField(
                                    spec.label,
                                    newNumValue,
                                    placeholder = if (sacAutoMean != null) {
                                        "已按三径均值自动计算"
                                    } else {
                                        "如：18（或填上方大小自动计算）"
                                    },
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { newNumValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("按 B 超报告单填写：写「孕囊大小 14×13×10mm」就填长、宽、高，平均直径自动按三径均值算（14、13、10 → 12.3mm）；孕早期用于核对孕周，不同医院测量口径不同，以 B 超报告单和医生解读为准")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    newNumNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：卵黄囊、胎芽、胎心等医生记录",
                                    onValueChange = { newNumNote = it },
                                )
                            }
                            // 第 230 轮：12 个数值型新弹窗（产检 7 + 化验 6）。
                            // 骨架与网页端 `.quick-form` 一模一样：`qf-group`（label + n-input-number）
                            // → `.form-hint-text`（8 的视觉间隙）→ 14 → 「当天备注（可选）」。
                            // 网页端刻意不给这些项加「supporting 范围」那一行（只有 form-hint 原文），
                            // 这里也不加，免得跟网页多出一行字。
                            MetricKind.FUNDAL_HEIGHT, MetricKind.ABDOMINAL_GIRTH,
                            MetricKind.CERVICAL_LENGTH, MetricKind.AMNIOTIC_FLUID_INDEX,
                            MetricKind.UMBILICAL_SD, MetricKind.FETAL_WEIGHT_EST,
                            MetricKind.HEMOGLOBIN, MetricKind.TSH, MetricKind.FERRITIN,
                            MetricKind.VITAMIN_D, MetricKind.HBA1C, MetricKind.BILE_ACID,
                            -> {
                                val spec = NUMBER_FIELD_SPECS.getValue(kind)
                                MetricField(
                                    spec.label,
                                    newNumValue,
                                    placeholder = spec.placeholder,
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { newNumValue = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText(spec.hint)
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    newNumNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = spec.notePlaceholder,
                                    onValueChange = { newNumNote = it },
                                )
                            }
                            // 胎位：网页是 `n-radio-group size="small"` 四个连体按钮（头位/臀位/横位/斜位）
                            MetricKind.FETAL_POSITION -> {
                                QfLabel("胎位")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    options = FETAL_POSITION_OPTIONS,
                                    selected = fetalPosition.takeIf { it.isNotBlank() },
                                    onSelect = { fetalPosition = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("产检四步触诊或 B 超所见，孕 28 周后每次产检记录；孕 30 周前臀位多可自行转为头位，30 周后仍为臀位是否矫正请遵医嘱；是否入盆等医生说明可写进备注")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    newNumNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：医生说明、是否入盆等",
                                    onValueChange = { newNumNote = it },
                                )
                            }
                            MetricKind.URIC_ACID -> {
                                // 第 208 轮 430 宽实测（`r208-w-ua.png`）：尿酸值与测量时段是**一行两列**
                                // （`.qf-row { gap: 12 }`，各 171.1 宽），值是 `n-input-number`（40 / br8），
                                // 时段是 `n-select`（40 / br10）；下面紧接 `.form-hint-text`（12·19.2 `#6B6480`，
                                // 与上面一行的视觉间隙 8），再 14 到备注。
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    MetricField(
                                        "尿酸值 (μmol/L)",
                                        uricAcid,
                                        Modifier.weight(1f),
                                        placeholder = "如：350",
                                        keyboardType = KeyboardType.Number,
                                        onValueChange = { uricAcid = it.filter { ch -> ch.isDigit() || ch == '.' } },
                                    )
                                    PjSelectField(
                                        "测量时段",
                                        uaPeriod,
                                        "选择",
                                        Modifier.weight(1f),
                                    ) { optionPick = "ua" }
                                }
                                Spacer(Modifier.height(8.dp))
                                HintText("非孕期女性约 150~360 μmol/L；孕期血尿酸随孕周变化（孕早期偏低、孕晚期逐渐回升），参考范围以检验报告单为准，明显升高请咨询医生")
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    uaNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "如：是否空腹、医生建议等",
                                    onValueChange = { uaNote = it },
                                )
                            }
                            MetricKind.INTIMACY -> {
                                MetricField(
                                    "次数",
                                    intimacyCount,
                                    placeholder = "次数",
                                    keyboardType = KeyboardType.Number,
                                    supporting = "范围 0–10 次；留空也能保存",
                                    onValueChange = { intimacyCount = it.filter { ch -> ch.isDigit() } },
                                )
                                Spacer(Modifier.height(14.dp))
                                QfLabel("是否有避孕措施")
                                Spacer(Modifier.height(6.dp))
                                SegmentSelector(
                                    // 网页端这一组的顺序是「有措施 → 无措施」
                                    options = listOf("yes" to "有措施", "no" to "无措施"),
                                    selected = intimacyHasProtection,
                                    onSelect = { intimacyHasProtection = it },
                                )
                                if (intimacyHasProtection == "yes") {
                                    Spacer(Modifier.height(14.dp))
                                    QfLabel("措施类型")
                                    Spacer(Modifier.height(6.dp))
                                    SegmentSelector(
                                        options = PROTECTION_TYPES,
                                        selected = intimacyProtectionType.takeIf { it.isNotBlank() },
                                        onSelect = { intimacyProtectionType = it },
                                    )
                                }
                                Spacer(Modifier.height(14.dp))
                                MetricField(
                                    "当天备注（可选）",
                                    intimacyNote,
                                    keyboardType = KeyboardType.Text,
                                    placeholder = "可选",
                                    onValueChange = { intimacyNote = it },
                                )
                                Spacer(Modifier.height(8.dp))
                                HintText("无产科高危因素（如前置胎盘、胎膜早破、先兆早产、不明原因出血等）时，孕期可适当同房；如有出血、腹痛或医生建议避免，请遵医嘱")
                            }
                        }

                        // 第 206 轮：这 11 类网页端弹窗的最后一个字段都是「当天备注（可选）」，
                        // 且写的是共享 `note` 列（打开时用当天已有备注预填，与 NOTE_FORMS 同口径）。
                        if (kind in DAILY_NOTE_KINDS) {
                            Spacer(Modifier.height(14.dp))
                            MetricField(
                                "当天备注（可选）",
                                dailyNote,
                                keyboardType = KeyboardType.Text,
                                placeholder = "可选",
                                onValueChange = { dailyNote = it },
                            )
                        }

                        error?.let { msg ->
                            Spacer(Modifier.height(8.dp))
                            Text(
                                msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        if (error != null) Spacer(Modifier.height(8.dp))
                    }

                    // 网页端 `.n-card__action` 实测：h88 / padding 24、底 `#FFF5FA`、
                    // 按钮 64×40 / br8 / fs14·600 / 左右 18，且**左对齐**（取消 → 保存）。
                    // App 的「清空这一项」网页端没有，放在右侧当额外能力（第 201 轮 README 记偏差）。
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .background(Pj.c(0xFFFFF5FA))
                            .padding(horizontal = 24.dp, vertical = 24.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        DialogActionButton(
                            text = "取消",
                            primary = false,
                            enabled = !saving,
                        ) { onDismiss() }
                        Spacer(Modifier.width(2.dp))
                        DialogActionButton(
                            text = if (saving) "保存中…" else "保存",
                            primary = true,
                            enabled = !saving,
                        ) { save() }
                        Spacer(Modifier.weight(1f))
                        if (hasData) {
                            TextButton(onClick = { confirmingClear = true }, enabled = !saving) {
                                Text("清空这一项", color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }
            // 第 228 轮：日期气泡画在**本弹窗同一个窗口**的根层（不受卡片 padding 影响），
            // 位置由日期框的窗口坐标推出来 ⇒ 贴着「日期」框下沿弹出，与网页 `n-date-picker` 同形。
            // 第 362 轮：自绘的日期气泡（`PjDateBubble`，仿网页 `n-date-picker`）换成 Material3
            // `DatePickerDialog`（与产检 / 相册 / 月子 / 用药同一套 `PjDatePopup`）—— 少一处自维护控件，
            // 深浅色、48dp 触控、无障碍语义全部跟系统走。
            if (datePick) {
                PjDatePopup(
                    value = dateStr,
                    onDismiss = onPickDismiss,
                    onPick = { onDatePicked(it) },
                )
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

    // 第 347 轮：添加自定义症状。定义写 NAS（`POST /custom-symptoms`），成功后才把标签塞进
    // 选项并顺手选中 —— 失败（重名 / 超上限 / 没联网）把服务端原话或网络原话摆在框下，
    // 弹窗不关、输入不丢（与相册直写动作同一口径：不说「会自动补上」）。
    if (addSymptomOpen) {
        AlertDialog(
            onDismissRequest = { if (!addingSymptom) addSymptomOpen = false },
            title = { Text("添加自定义症状") },
            text = {
                Column {
                    Text(
                        "会加到 NAS 的症状清单里，网页端和这台手机都能选到；今天选的症状照旧随记录同步。",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = addSymptomName,
                        onValueChange = { addSymptomName = it.take(12) },
                        label = { Text("症状名称") },
                        singleLine = true,
                        enabled = !addingSymptom,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (addSymptomError != null) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            addSymptomError ?: "",
                            fontSize = 13.sp,
                            lineHeight = 20.8.sp,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !addingSymptom && addSymptomName.isNotBlank(),
                    onClick = {
                        val name = addSymptomName.trim()
                        if (!addingSymptom && name.isNotEmpty()) {
                            addSymptomError = null
                            addingSymptom = true
                            scope.launch {
                                runCatching { withContext(Dispatchers.IO) { app.api.createCustomSymptom(name) } }
                                    .onSuccess {
                                        addingSymptom = false
                                        customSymptoms = if (customSymptoms.contains(name)) {
                                            customSymptoms
                                        } else {
                                            customSymptoms + name
                                        }
                                        symptoms = if (symptoms.contains(name)) symptoms else symptoms + name
                                        customSymptomHint = null
                                        // 第 350 轮：新建成功立刻进本机快照，断网冷启也还选得到
                                        runCatching {
                                            app.prefs.customSymptomsCache =
                                                jsonNames(customSymptoms)
                                        }
                                        addSymptomOpen = false
                                    }
                                    .onFailure { e ->
                                        addingSymptom = false
                                        addSymptomError = e.message ?: "没加上，稍后再试"
                                    }
                            }
                        }
                    },
                ) {
                    Text(if (addingSymptom) "添加中…" else "添加")
                }
            },
            dismissButton = {
                TextButton(enabled = !addingSymptom, onClick = { addSymptomOpen = false }) { Text("取消") }
            },
            containerColor = MaterialTheme.colorScheme.surface,
        )
    }

    // 第 353 轮：删除自定义症状（网页端 `DELETE /custom-symptoms/:name` 同款，手机端一直是缺口）。
    // 口径：只删「可选清单」，已经记在历史里的取值不动；失败把原话摆在弹窗里、列表不变，
    // 绝不本地假成功（与添加同一条规矩，沿用第 347 / 350 轮）。
    if (manageSymptomOpen) {
        AlertDialog(
            onDismissRequest = { if (deletingSymptom == null) manageSymptomOpen = false },
            title = { Text("管理自定义症状") },
            text = {
                Column {
                    Text(
                        "删除只影响「可选清单」：已经记在历史记录里的值不会被改掉；网页端和这台手机会同时看不到它。",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                    Spacer(Modifier.height(8.dp))
                    if (customSymptoms.isEmpty()) {
                        Text("现在没有自定义症状了。", fontSize = 13.sp, color = Pj.c(0xFF6B6480))
                    }
                    customSymptoms.forEach { name ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(name, fontSize = 14.sp, modifier = Modifier.weight(1f))
                            TextButton(
                                enabled = deletingSymptom == null,
                                onClick = {
                                    if (deletingSymptom == null) {
                                        manageSymptomError = null
                                        deletingSymptom = name
                                        scope.launch {
                                            runCatching {
                                                withContext(Dispatchers.IO) { app.api.deleteCustomSymptom(name) }
                                            }.onSuccess {
                                                deletingSymptom = null
                                                customSymptoms = customSymptoms - name
                                                // 清单变了、快照跟着改；今天已选中的值保留（口径见弹窗说明）
                                                runCatching {
                                                    app.prefs.customSymptomsCache = jsonNames(customSymptoms)
                                                }
                                                if (customSymptoms.isEmpty()) manageSymptomOpen = false
                                            }.onFailure { e ->
                                                deletingSymptom = null
                                                manageSymptomError = "没删掉：" + (e.message ?: "网络异常")
                                            }
                                        }
                                    }
                                },
                            ) { Text(if (deletingSymptom == name) "删除中…" else "删除") }
                        }
                    }
                    if (manageSymptomError != null) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            manageSymptomError ?: "",
                            fontSize = 13.sp,
                            lineHeight = 20.8.sp,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = deletingSymptom == null,
                    onClick = { manageSymptomOpen = false },
                ) { Text("完成") }
            },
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

    // 运动类型 / 尿酸时段的 `n-select` 选项（第 208 轮；取值表与服务端、网页端逐项一致）
    optionPick?.let { which ->
        val title = if (which == "exercise") "运动类型" else "测量时段"
        val options = if (which == "exercise") EXERCISE_TYPES else UA_PERIODS
        val current = if (which == "exercise") exerciseType else uaPeriod
        OptionPickerDialog(
            title = title,
            options = options,
            current = current,
            onPick = { picked ->
                if (which == "exercise") exerciseType = picked else uaPeriod = picked
                optionPick = null
            },
            onDismiss = { optionPick = null },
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

/** 网页端 `.form-hint-text` 的同款：12px / lh19.2 / `--text-hint`（浅色实测 #6B6480）小字提示 */
@Composable
private fun HintText(text: String) {
    Text(
        text,
        fontSize = 12.sp,
        lineHeight = 19.2.sp,
        color = Pj.c(0xFF6B6480),
    )
}

/**
 * 网页端 `.qf-group` 的真值：**label 在上、输入框在下**，`gap 6`。
 * `r201meas.mjs` 在 430 宽量到：label `13px / 500 / lh20.8 / #5C5275`；输入框 `40 高 / br8 / bg #FFFAFD /
 * 文字 16px（`input{font-size:16px!important}` 顶的）/ 占位 14px #C2C2C2`；`.quick-form` 组间 `gap 14`。
 *
 * 与 `Components.kt` 的 `LabeledInput`（OutlinedTextField 浮标签、56 高、圆角 12）不同：那一版还有配对页 /
 * 设置页在用，改动会牵连已对齐的页面，所以这里单独做一条「记录页小弹窗专用」的字段。
 */
/** 网页端 `.qf-group label`：13px / lh20.8 / 500 / `--text-secondary`（#5C5275，见 `variables.css`）。 */
@Composable
private fun QfLabel(text: String) {
    Text(
        text,
        fontSize = 13.sp,
        lineHeight = 20.8.sp,
        fontWeight = FontWeight.Medium,
        color = Pj.c(0xFF5C5275),
    )
}

/**
 * 网页端 `n-radio-group size="small"` 的等价物：**连体分段**，不是散芯片。
 * 430 宽实测（`r206-w-glucose.png` 逐块取色/扫描）：整组 1px `#EFE7EF` 外框、圆角 10、高 28；
 * 单段 fs13 / 左右 14 / 未选白底；选中段 = 白底 + 1px 品牌粉边 + 粉字。
 * 记录页 27 类小弹窗里 10 处单选全走这里（血糖时段 / 便质 / 睡眠质量 / 强度 / 措施有无 /
 * 措施类型 / 水肿 / 分泌物 / 皮肤 / 排尿）。
 */
@Composable
private fun <T> SegmentSelector(
    options: List<Pair<T, String>>,
    selected: T?,
    onSelect: (T) -> Unit,
) {
    val idle = Pj.c(0xFFEFE7EF)
    val primary = MaterialTheme.colorScheme.primary
    Row(
        Modifier
            .height(28.dp)
            .clip(RoundedCornerShape(10.dp))
            // 第 208 轮：原来写死 `Color.White` —— 深色下整组仍是白底，而文字 `#5C5275` 被
            // Pj.c 折算成 `#B6AFC7`（深色模式下的「次级文字」），白底浅灰字直接读不出来。
            // 换成 `Pj.c(0xFFFFFF)`：亮色仍是白（零回归）、深色按令牌换成 `#1A1730`
            // （网页 `html.dark` 的 `--bg-card`，`n-radio-button` 底就是它）。
            .background(Pj.c(0xFFFFFF))
            .border(1.dp, idle, RoundedCornerShape(10.dp)),
    ) {
        options.forEachIndexed { i, (value, label) ->
            if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(idle))
            val active = selected == value
            val shape = when {
                i == 0 -> RoundedCornerShape(topStart = 9.dp, bottomStart = 9.dp)
                i == options.lastIndex -> RoundedCornerShape(topEnd = 9.dp, bottomEnd = 9.dp)
                else -> RoundedCornerShape(0.dp)
            }
            Box(
                Modifier
                    .fillMaxHeight()
                    .then(if (active) Modifier.border(1.dp, primary, shape) else Modifier)
                    .clickable { onSelect(value) }
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    fontSize = 13.sp,
                    lineHeight = 13.sp,
                    color = if (active) primary else Pj.c(0xFF5C5275),
                )
            }
        }
    }
}

/**
 * 体重单位开关（第 256 轮，跟上游 `RecordView.vue` 的 kg / 斤 分段）。
 *
 * 与 [SegmentSelector] 的区别：那个是网页 `n-radio-group size=small` 的等价物（28dp 高），
 * 这里单独做一个**48dp 高**的版本 —— 它是弹窗里唯一会改变「后续所有页面展示口径」的开关，
 * 按安卓习惯给足触控区（网页 28px 在手机上偏小，手指稍歪就点到旁边）。
 */
@Composable
private fun WeightUnitSwitch(current: String, onPick: (String) -> Unit) {
    val idle = Pj.c(0xFFEFE7EF)
    val primary = MaterialTheme.colorScheme.primary
    Row(
        Modifier
            .height(48.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Pj.c(0xFFFFFF))
            .border(1.dp, idle, RoundedCornerShape(12.dp)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        listOf(WeightU.KG to "kg", WeightU.JIN to "斤").forEachIndexed { i, (value, label) ->
            if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(idle))
            val active = current == value
            val shape = when {
                i == 0 -> RoundedCornerShape(topStart = 11.dp, bottomStart = 11.dp)
                else -> RoundedCornerShape(topEnd = 11.dp, bottomEnd = 11.dp)
            }
            Box(
                Modifier
                    .fillMaxHeight()
                    .widthIn(min = 60.dp)
                    .then(if (active) Modifier.border(1.dp, primary, shape) else Modifier)
                    .clickable { onPick(value) }
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    fontSize = 14.sp,
                    lineHeight = 14.sp,
                    fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                    color = if (active) primary else Pj.c(0xFF5C5275),
                )
            }
        }
    }
}

@Composable
private fun MetricField(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    suffix: String? = null,
    placeholder: String? = null,
    keyboardType: KeyboardType = KeyboardType.Decimal,
    singleLine: Boolean = true,
    minLines: Int = 1,
    supporting: String? = null,
    labelTrailing: (@Composable () -> Unit)? = null,
    onValueChange: (String) -> Unit,
) {
    Column(modifier) {
        if (labelTrailing == null) {
            QfLabel(label)
        } else {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                QfLabel(label)
                Spacer(Modifier.weight(1f))
                labelTrailing()
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .then(if (singleLine) Modifier.height(40.dp) else Modifier.heightIn(min = 40.dp))
                .clip(RoundedCornerShape(8.dp))
                .background(Pj.c(0xFFFFFAFD))
                .border(1.dp, Pj.c(0xFFEFE7EF), RoundedCornerShape(8.dp))
                .padding(horizontal = 12.dp, vertical = if (singleLine) 10.dp else 8.dp),
            verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
        ) {
            Box(Modifier.weight(1f)) {
                if (value.isEmpty() && placeholder != null) {
                    Text(placeholder, lineHeight = 22.4.sp, fontSize = 14.sp, color = Pj.c(0xFFC2C2C2), maxLines = 1)
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = singleLine,
                    minLines = minLines,
                    textStyle = TextStyle(
                        fontSize = 16.sp,
                        lineHeight = 20.sp,
                        color = MaterialTheme.colorScheme.onSurface,
                    ),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (suffix != null) {
                Text(
                    suffix,
                    lineHeight = 20.8.sp, fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 6.dp),
                )
            }
        }
        if (supporting != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                supporting,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** 网页端 `.n-card__action` 里的按钮：64×40 / br8 / fs14·600 / 左右 18；主按钮实心主色白字。 */
@Composable
internal fun DialogActionButton(
    text: String,
    primary: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val bg = if (primary) MaterialTheme.colorScheme.primary else Color.Transparent
    val fg = if (primary) Color.White else Pj.c(0xFF5C5275)
    Box(
        Modifier
            .height(40.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            fontSize = 14.sp,
            lineHeight = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = fg.copy(alpha = if (enabled) 1f else 0.45f),
        )
    }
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
    val borderIdle = Pj.c(0xFFEFE7EF)
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        moodOptions.forEach { (value, label) ->
            val active = selected == value
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(20.dp))
                    .background(if (active) primary else Color.Transparent)
                    .border(1.5.dp, if (active) primary else borderIdle, RoundedCornerShape(20.dp))
                    .clickable { onSelect(value) }
                    // 第 206 轮：手机档 `button{min-height:40px}` + `.mood-pick-btn 8px 16px / fs 14`
                    // ⇒ 40 高、左右 16（原来 14/6 + fs13，比网页矮 8、窄一圈）
                    .heightIn(min = 40.dp)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    lineHeight = 22.4.sp, fontSize = 14.sp,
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

/**
 * 症状 / 补充剂的多选标签（单选走 [SegmentSelector]，这里单独做多选，点选顺序即提交顺序）。
 *
 * 网页端是自绘 `.symptom-chip` / `.supp-chip`：手机档 `padding 6px 14px` + `font-size 14px`
 * ⇒ 高 36.4（14·lh22.4 + 6×2 + 1×2 边框）、圆角 16、间距 7、选中底 = 类型色 + 白字
 * （症状 `#F06292`、补充剂 `#06B6D4`）。M3 `FilterChip` 是 32 高 / 8 圆角 / labelLarge，
 * 两个维度都对不上，所以自绘（`RecordView.vue` L1806 / L1834、手机档 L1856 起）。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MultiSegmentSelector(
    options: List<String>,
    selected: List<String>,
    accent: Color,
    onToggle: (String) -> Unit,
) {
    val idleBorder = Pj.c(0xFFEFE7EF)
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        options.forEach { opt ->
            val active = selected.contains(opt)
            Box(
                Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(if (active) accent else Color.Transparent)
                    .border(1.dp, if (active) accent else idleBorder, RoundedCornerShape(16.dp))
                    .clickable { onToggle(opt) }
                    // 第 207 轮：真值 36.4（14·lh22.4 + 6×2 padding + 1×2 边框）。Compose 的
                    // `Text(lineHeight=22.4sp)` 在单行 chip 里只改行距不改实测高度（量到 ≈31），
                    // 所以显式给外层下限 36 再把文字居中。
                    .heightIn(min = 36.dp)
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    opt,
                    fontSize = 14.sp,
                    lineHeight = 22.4.sp,
                    color = if (active) Color.White else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

/**
 * 网页端 `n-select` 的等价物（睡眠的入/起床时间、运动的「运动类型」、尿酸的「测量时段」共用）。
 *
 * 430 宽实测（`r207-w-sleep.png` / `r208-w-exercise.png` / `r208-w-ua.png`）：盒子 **40 高 / br10 /
 * bg `#FFFAFD`**、值 **14px**、占位 `rgb(194,194,194)`、右侧一个下拉箭头；`.qf-group { gap: 6 }`
 * ⇒ label 13·500 在上、盒子紧接 6。
 *
 * 第 207 轮从 M3 `OutlinedButton`（描边、br12、labelMedium 12sp）改过来；第 208 轮把「值 / 占位」
 * 参数化，睡眠以外的两类 select 也能直接用同一个盒子（否则三处各画一遍必然漂移）。
 */
@Composable
private fun PjSelectField(
    label: String,
    value: String,
    placeholder: String,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit,
) {
    Column(modifier) {
        QfLabel(label)
        Spacer(Modifier.height(6.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .height(40.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(Pj.c(0xFFFFFAFD))
                .border(1.dp, Pj.c(0xFFEFE7EF), RoundedCornerShape(10.dp))
                .clickable(onClick = onOpen)
                .padding(start = 12.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                value.ifBlank { placeholder },
                // `n-base-selection` 的值是 14px（不是输入框的 16）——两列并排时 16sp 会挤成两行
                lineHeight = 22.4.sp, fontSize = 14.sp,
                color = if (value.isBlank()) Pj.c(0xFFC2C2C2) else MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                modifier = Modifier.weight(1f),
            )
            Icon(
                Icons.Filled.ArrowDropDown,
                contentDescription = null,
                tint = Pj.c(0xFF9A94A8),
                modifier = Modifier.size(20.dp),
            )
        }
    }
}

/** 睡眠的入/起床时间：网页端是 00:00–23:30 每 30 分钟一档的下拉（48 项），盒子同 [PjSelectField]。 */
@Composable
private fun SleepTimeField(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit,
) = PjSelectField(label, value, "选择", modifier, onOpen)

/**
 * `n-select` 点开后的选项卡（下拉本身在实测里弹不出来 —— 全屏 Dialog 内的 `DropdownMenu`
 * 定位拿不到宿主窗口，所以统一用一层的选项列表）。
 */
@Composable
private fun OptionPickerDialog(
    title: String,
    options: List<String>,
    current: String,
    onPick: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, lineHeight = 27.2.sp, fontSize = 17.sp, fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.fillMaxWidth()) {
                options.forEach { opt ->
                    val selected = opt == current
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .background(
                                if (selected) Pj.c(0xFFF1FAF4) else Color.Transparent,
                                RoundedCornerShape(8.dp),
                            )
                            .clickable { onPick(opt) }
                            .heightIn(min = 44.dp)
                            .padding(horizontal = 8.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            opt,
                            lineHeight = 24.sp, fontSize = 15.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (selected) Pj.c(0xFF43A047) else MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                        )
                        if (selected) Text("✓", fontSize = 15.sp, color = Pj.c(0xFF43A047))
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
        // 与睡眠时间 / 餐次两个选择器同款：网页端弹层是纯白卡，M3 默认会给一层粉紫调
        containerColor = MaterialTheme.colorScheme.surface,
    )
}
