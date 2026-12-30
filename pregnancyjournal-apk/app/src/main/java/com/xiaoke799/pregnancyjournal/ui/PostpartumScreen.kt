package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Clinical
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.LocalCrypto
import com.xiaoke799.pregnancyjournal.data.Postpartum
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.FailKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 月子 / 产后 42 天（对齐 frontend/src/views/PostpartumView.vue）
//
// 【数据从哪来】`postpartum_record` 与 `pregnancy` 都在 `services/sync-tables.js`
// 的 upsert 白名单里，所以：读 = 本地 sync_row（离线完整可用），写 = 本地 + outbox
// （带 base_updated_at，push 不覆盖本地未提交改动，冲突走冲突页）。
// 倒计时不是本地另算一套：天数 / 剩余 / 百分比全部走 data/Postpartum（与网页端
// utils/postpartum.ts、routes/postpartum.js 的 dayDiff()+1 逐字等价）。
//
// 【第 248 轮】跟上游 a9b5d66（P3-107，月子页 47 点）按安卓特性适配：
//  · 三态：真没档案 vs 档案没拉到（上次同步失败且从没拉全）分开，各自有出路；
//  · 锁：保存 / 删除 / 改分娩信息各一把锁，在途时整组表单不可改、按钮显示「保存中…」；
//  · 口径：疼痛「未记录」与「0 分」分开（未勾选发 null，不再凭空写 0/10）；
//    输入区间与 routes/postpartum.js 同口径；备注显示 x/500；
//  · 竞态：切日期 / 切档案都先作废旧回包（pid + date 双校验），旧档案不许回填；
//  · 文案与语义：第 42 天「今天满 42 天」、分娩日前「还没到分娩日」，
//    进度条 / 分段按钮 / 心情 / 历史行都有 role 与朗读文案。
// ═══════════════════════════════════════════════════════════════════════════

private const val PP_TEXT = 0xFF1F1730.toInt()
private const val PP_TEXT_SECOND = 0xFF5C5275.toInt()
private const val PP_TEXT_HINT = 0xFF6B6480.toInt()
private const val PP_PRIMARY = 0xFFC44680.toInt()
private const val PP_PRIMARY_50 = 0xFFFFF0F7.toInt()
private const val PP_PRIMARY_100 = 0xFFFFE1EE.toInt()
private const val PP_MINT = 0xFF6EC9B2.toInt()
private const val PP_ERROR = 0xFFE64646.toInt()
private const val PP_WARN = 0xFF9A6A00.toInt()
private const val PP_BORDER_STRONG = 0xFFE1D5E3.toInt()
private const val PP_BORDER_SOFT = 0xFFF6F0F6.toInt()
private const val PP_DIVIDER = 0xFFF1EBF2.toInt()
private const val PP_INPUT_BG = 0xFFFDFAF7.toInt()
private const val PP_TINT_BLUE = 0xFFF4F8FF.toInt()
private const val PP_TINT_PINK = 0xFFFFF5FA.toInt()
private const val PP_TINT_CREAM = 0xFFFFF9EC.toInt()
private const val PP_BG_2 = 0xFFF6F1EE.toInt()

private val PP_GRADIENT: Brush get() = Brush.linearGradient(listOf(Pj.c(0xFFFFB6CF), Pj.c(0xFFF48CB0), Pj.c(0xFFC44680)))
private val PP_SOFT_GRADIENT: Brush get() = Brush.linearGradient(listOf(Pj.c(0xFFFFEAF2), Pj.c(0xFFFFD9E7)))

private val LOCHIA_AMOUNTS = listOf("少", "中", "多")
private val LOCHIA_COLORS = listOf("鲜红", "暗红", "褐色", "淡黄", "白色")
private val BREAST_CONDITIONS = listOf("正常", "胀痛", "皲裂", "红肿")
private val DELIVERY_TYPES = listOf("顺产", "剖宫产", "其他")
/** 心情：值 → (emoji, 文字)。网页端只画 emoji，手机在想清楚「点到的是哪个」这点上必须给字 */
private val MOODS = listOf(
    1 to ("😢" to "很差"),
    2 to ("😔" to "低落"),
    3 to ("😐" to "一般"),
    4 to ("😊" to "不错"),
    5 to ("😄" to "很好"),
)

private data class PPModel(
    val hasPregnancy: Boolean,
    val pregnancyId: String?,
    val deliveryDate: String?,
    /**
     * 分娩日期是不是一个**真实存在的日历日**（第 255 轮）。
     * `false` 时页面不再算「产后第 0 天」/「还有 42 天出月子」那套数 —— 服务端
     * `countdown()` 对坏日期返回全 null，两端不该一边 null 一边 297 天。
     */
    val deliveryDateValid: Boolean,
    val deliveryType: String?,
    val dayIndex: Int?,
    val daysLeft: Int?,
    val progress: Int,
    val recent: List<Row>,
    val todayDate: String,
    /** 这个档案是「手机上本来就没有」还是「从 NAS 从没拉全」 */
    val neverPulled: Boolean,
)

private data class PPForm(
    val lochiaAmount: String = "",
    val lochiaColor: String = "",
    /** null = 今天没记疼痛（不是 0 分）。网页端 `painTouched` 同一口径 */
    val pain: Int? = null,
    val breast: String = "",
    val temp: String = "",
    val weight: String = "",
    val sleep: String = "",
    val mood: Int = 0,
    val note: String = "",
) {
    /** 一项都没填（全 null / 空白）：新建这一天时用来挡「幽灵行」 */
    fun isEmpty(): Boolean = lochiaAmount.isBlank() && lochiaColor.isBlank() && pain == null &&
        breast.isBlank() && temp.isBlank() && weight.isBlank() && sleep.isBlank() &&
        mood <= 0 && note.isBlank()

    fun toJson(): JSONObject = JSONObject().apply {
        put("lochia_amount", lochiaAmount.trim().ifBlank { null } ?: JSONObject.NULL)
        put("lochia_color", lochiaColor.trim().ifBlank { null } ?: JSONObject.NULL)
        // 未勾选「记录今天的疼痛评分」就发 null：以前这里是恒定 put(0)，
        // 只写一句备注也会在 NAS 上多出一条「疼痛 0/10」，概览里分不清「不痛」和「没记」。
        put("wound_pain", pain ?: JSONObject.NULL)
        put("breast_condition", breast.trim().ifBlank { null } ?: JSONObject.NULL)
        put("body_temperature", numberOrNull(temp))
        put("weight", numberOrNull(weight))
        put("sleep_hours", numberOrNull(sleep))
        put("mood", mood.takeIf { it > 0 } ?: JSONObject.NULL)
        put("note", note.trim().ifBlank { null } ?: JSONObject.NULL)
    }

    companion object {
        fun from(r: Row?): PPForm = PPForm(
            lochiaAmount = r?.data?.str("lochia_amount") ?: "",
            lochiaColor = r?.data?.str("lochia_color") ?: "",
            pain = r?.data?.intOrNull("wound_pain"),
            breast = r?.data?.str("breast_condition") ?: "",
            temp = fmtNum(r?.data?.num("body_temperature")),
            weight = fmtNum(r?.data?.num("weight")),
            sleep = fmtNum(r?.data?.num("sleep_hours")),
            mood = r?.data?.intOrNull("mood") ?: 0,
            note = r?.data?.str("note") ?: "",
        )
    }
}

/**
 * 第 302 轮：月子「每日恢复」长表单草稿（meta，密文）。
 *
 * 【为什么要有】这张卡是 App 里第二长的表单（恶露量 / 恶露颜色 / 伤口疼痛 / 乳房 / 体温 /
 * 体重 / 睡眠 / 心情 / 备注 九项）。产后妈妈记这条时常常一手抱娃一手打字，中途被电话、被系统
 * 回收、被误杀进程都很正常 —— 以前回来就是一张空表，前面填的九项全没了。记录页数值弹窗
 * （第 273 轮）、用药方案（第 288 轮）都有同一套机制，这里把它扩到月子页。
 *
 * 规矩（与 `metric_draft_v1` / `dose_form_draft_v1` 同一套）：
 *  - 键 `pp_form_draft_v1`，值 `LocalCrypto.seal(...)` 密文，AAD = `meta|pp_form_draft_v1|payload`；
 *    产后正文本来就是加密字段（`postpartum_record.note` / 体重 / 体温 / 伤口疼），草稿不能明文落盘；
 *  - **只在「这一天还没有记录」时落草稿**：补改历史日期时正本就在库里，草稿只会多一份副本，
 *    还会让「恢复出来的值」和「库里的值」谁对谁错说不清；
 *  - 每天一个槽位（`d` 记日期）：切换日期后写的是新日期的草稿，上一天的草稿自然被覆盖；
 *  - 清草稿的时机只有「保存成功」「删除这天的记录」「用户点『丢弃草稿』」；
 *  - 九项全空不写草稿（否则下次进来会弹一条「已恢复」但其实什么都没有的提示条）；
 *  - 解不开（换密钥 / 写坏）→ 清 meta + `Log.w`，不把半截乱码填进表单。
 *
 * 【30 天失效】`d` 比今天早 30 天以上的草稿读出来也不认（只清不提示）。月子记录本身可以补记，
 * 但「一个月前写了一半的月子记录」恢复出来只会把用户带歪。
 */
private const val PP_DRAFT_META = "pp_form_draft_v1"
private const val PP_DRAFT_AAD = "meta|pp_form_draft_v1|payload"
private const val PP_DRAFT_TTL_DAYS = 30L

private data class PPDraft(val form: PPForm, val at: String)

private fun ppDraftStale(dateStr: String): Boolean {
    val d = Dates.strictDay(dateStr) ?: return false
    val today = Dates.strictDay(Dates.todayStr()) ?: return false
    return java.time.temporal.ChronoUnit.DAYS.between(d, today) > PP_DRAFT_TTL_DAYS
}

private fun readPPDraft(app: AppContainer, date: String): PPDraft? {
    val raw = app.store.meta(PP_DRAFT_META) ?: return null
    val plain = LocalCrypto.open(PP_DRAFT_AAD, raw) ?: run {
        app.store.setMeta(PP_DRAFT_META, null)
        android.util.Log.w("PjPostpartum", "月子草稿解不开（可能换过密钥），已丢弃并置空")
        return null
    }
    val o = runCatching { JSONObject(plain) }.getOrNull() ?: return null
    val d = o.optString("d")
    if (d != date) return null
    if (ppDraftStale(d)) {
        app.store.setMeta(PP_DRAFT_META, null)
        android.util.Log.i("PjPostpartum", "月子草稿已超 $PP_DRAFT_TTL_DAYS 天（$d），自动失效")
        return null
    }
    val f = o.optJSONObject("f") ?: return null
    val pain = if (f.has("wound_pain") && !f.isNull("wound_pain")) f.optInt("wound_pain") else null
    val form = PPForm(
        lochiaAmount = f.optString("lochia_amount"),
        lochiaColor = f.optString("lochia_color"),
        pain = pain,
        breast = f.optString("breast_condition"),
        temp = f.optString("body_temperature"),
        weight = f.optString("weight"),
        sleep = f.optString("sleep_hours"),
        mood = f.optInt("mood"),
        note = f.optString("note"),
    )
    if (form.isEmpty()) return null
    return PPDraft(form, o.optString("at").ifBlank { "刚刚" })
}

private fun writePPDraft(app: AppContainer, date: String, form: PPForm): Boolean {
    val f = JSONObject().apply {
        put("lochia_amount", form.lochiaAmount)
        put("lochia_color", form.lochiaColor)
        val p = form.pain
        if (p != null) put("wound_pain", p) else put("wound_pain", JSONObject.NULL)
        put("breast_condition", form.breast)
        put("body_temperature", form.temp)
        put("weight", form.weight)
        put("sleep_hours", form.sleep)
        put("mood", form.mood)
        put("note", form.note)
    }
    val o = JSONObject()
        .put("d", date)
        .put("at", ServerClock.hms(app.store, System.currentTimeMillis()))
        .put("f", f)
    val sealed = LocalCrypto.seal(PP_DRAFT_AAD, o.toString()) ?: return false
    app.store.setMeta(PP_DRAFT_META, sealed)
    return true
}

private fun clearPPDraft(app: AppContainer) {
    app.store.setMeta(PP_DRAFT_META, null)
}

/**
 * 输入框文本 → 落库数字。第 255 轮（上游 686513a `parseStrictNumber`）：
 * 只认纯十进制（`Clinical.strictNumber`）。以前 `toDoubleOrNull()` 会吃 `1e1`（=10）、
 * `Infinity`、`NaN`，等于把用户没写的科学计数法「洗」成合法值。
 * 解析不了 = 没填（真正的拒绝放在 [rangeField] 里，保存前先给一句人话）。
 */
private fun numberOrNull(s: String): Any {
    val t = s.trim()
    if (t.isEmpty()) return JSONObject.NULL
    val d = Clinical.strictNumber(t) ?: return JSONObject.NULL
    return Math.round(d * 10.0) / 10.0
}

private fun fmtNum(v: Double?): String {
    if (v == null) return ""
    return if (v == Math.floor(v)) v.toInt().toString()
    else String.format(java.util.Locale.CHINA, "%.1f", v)
}

/**
 * 区间校验：与 `routes/postpartum.js` 的 checkField 同一口径（不在界内就报一句人话，不静默清零）。
 *
 * 第 255 轮补的是「非数字」这一档：`1e1` / `0x40` / `Infinity` / 空白+字母 以前走
 * `toDoubleOrNull()` 会得到 10 / null，10 是「悄悄改成了合法值」，null 是「悄悄吞掉输入」，
 * 两种都不该发生 —— 直接说「只能填数字」。
 */
private fun rangeField(raw: String, lo: Double, hi: Double, unit: String, label: String): String? {
    val t = raw.trim()
    if (t.isEmpty()) return null
    val d = Clinical.strictNumber(t) ?: return "${label}只能填数字"
    if (d < lo || d > hi) return "${label}应在 $lo–$hi $unit 之间"
    return null
}

private fun isValidDateStr(s: String): Boolean = Dates.strictDay(s) != null

private fun buildModel(app: AppContainer): PPModel {
    val today = Dates.todayStr()
    val p = app.repo.pregnancy()
    val dd = p?.data?.str("delivery_date")
    val idx = Postpartum.dayIndex(dd, today)
    // 「真没档案」与「档案没拉到」在手机上是两种现场：本地 sync_row 里没有 pregnancy 行，
    // 可能是 NAS 上确实没有（用户还没建档），也可能是这台手机从没完整拉过（刚装机 / 一直离线）。
    // 全网只有 `meta.since` 能回答这个问题：它非空说明至少完成过一次 pull。
    val pulled = app.store.meta("since") != null
    return PPModel(
        hasPregnancy = p != null,
        pregnancyId = p?.id,
        deliveryDate = dd,
        deliveryDateValid = dd == null || Dates.strictDay(dd) != null,
        deliveryType = p?.data?.str("delivery_type"),
        dayIndex = idx,
        daysLeft = Postpartum.daysLeft(idx),
        progress = Postpartum.progress(idx),
        recent = app.repo.postpartumRecords(7),
        todayDate = today,
        neverPulled = !pulled,
    )
}

@Composable
fun PostpartumScreen(
    app: AppContainer,
    onBack: () -> Unit,
    onChecklist: () -> Unit,
    onSettings: () -> Unit,
) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val sync by app.sync.status.collectAsStateWithLifecycle()
    val m = remember(version) { buildModel(app) }

    var selectedDate by remember { mutableStateOf(Dates.todayStr()) }
    var form by remember { mutableStateOf(PPForm()) }
    var reload by remember { mutableIntStateOf(0) }
    /** 页级错误（档案 / 日期），和表单错误分开：一个输入框的错误不该顶掉整页的出路 */
    var pageError by remember { mutableStateOf("") }
    var formError by remember { mutableStateOf("") }
    var profileError by remember { mutableStateOf("") }
    /** 日期被拨回今天时的那句提示（网页端 message.warning 的等价物） */
    var dateNotice by remember { mutableStateOf("") }
    var savedTip by remember { mutableStateOf("") }
    /** 第 302 轮：草稿恢复提示（空 = 这次没有恢复出草稿） */
    var draftTip by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var showProfileEdit by remember { mutableStateOf(false) }
    var profileSaving by remember { mutableStateOf(false) }
    var profileDate by remember { mutableStateOf("") }
    var profileType by remember { mutableStateOf("") }
    var profileDatePick by remember { mutableStateOf<String?>(null) }
    var recordDatePick by remember { mutableStateOf<String?>(null) }

    val isToday = selectedDate == m.todayDate
    val busy = saving || deleting
    val currentRecord = remember(selectedDate, version) { app.repo.postpartumRecord(selectedDate) }

    // 切档案：先清掉上一个档案的日期 / 表单 / 编辑态，再重载。
    // 不清的话，从 A 档案的「产后第 30 天」切到刚建档的 B，页面还停在 A 的日期上，
    // 一点保存就会把两条记录写进 B（本地校验只管分娩日早于它，拦不住）。
    LaunchedEffect(m.pregnancyId) {
        if (m.pregnancyId != null) {
            selectedDate = m.todayDate
            form = PPForm()
            showProfileEdit = false
            profileDate = ""
            profileType = ""
            pageError = ""
            profileError = ""
            formError = ""
            dateNotice = ""
            savedTip = ""
            confirmingDelete = false
            reload++
        }
    }

    // 选中的日期变了才回填表单（网页端 watch(selectedDate) 同一时机）；
    // 每次本地写库都会 bump version，如果跟着 version 重填，正在输入的内容会被抹掉。
    // 第 248 轮：顺手把「读回时档案已经切走」挡掉 —— 慢一步的回包不许覆盖新档案的表单。
    LaunchedEffect(selectedDate, reload, m.pregnancyId) {
        val pidAtRead = m.pregnancyId
        val r = app.repo.postpartumRecord(selectedDate)
        if (m.pregnancyId != pidAtRead) return@LaunchedEffect
        // 保存后重读时可能撞上同步引擎正在覆盖这一行（读回 null），此时**保留用户刚填的内容**，
        // 否则保存成功却把整张表清空，看起来像「没存上」（第 110 轮实拍踩到）。
        if (r != null || reload == 0) form = PPForm.from(r)
        // 第 302 轮：这一天还没有记录（新建 / 补记）→ 先看有没有自动存的草稿。
        // 只在 `r == null` 时恢复：补改已有记录时正本就在库里，草稿不该盖过它。
        if (r == null) {
            val d = readPPDraft(app, selectedDate)
            if (d != null) {
                form = d.form
                draftTip = "已恢复 ${d.at} 自动存的草稿"
            }
        }
    }
    LaunchedEffect(selectedDate) {
        savedTip = ""
        dateNotice = ""
        draftTip = ""
        confirmingDelete = false
        formError = ""
    }

    // 第 302 轮：停手 700ms 就把当前这一份封成草稿（只在「这一天还没记录」时写）。
    // 与记录页 / 用药方案同一条防抖：每敲一个字都写库会把主线程拖慢，也白写几十次 meta。
    LaunchedEffect(form, selectedDate, currentRecord, m.pregnancyId) {
        if (m.pregnancyId == null) return@LaunchedEffect
        if (currentRecord != null) return@LaunchedEffect
        if (form.isEmpty()) return@LaunchedEffect
        delay(700)
        withContext(Dispatchers.IO) { writePPDraft(app, selectedDate, form) }
    }

    fun validate(): String? {
        // 先把「这一天是否合法」挡住：日期框的上限虽然封在今天，但离线改过系统日期、
        // 或者档案的分娩日被别的端改成更晚之后，selectedDate 仍可能越界。
        val delivery = m.deliveryDate
        if (!isValidDateStr(selectedDate)) return "记录日期不合法（应为 YYYY-MM-DD）"
        if (selectedDate > m.todayDate) return "不能记录未来的日期"
        // 第 255 轮：分娩日期本身坏了（格式对、日子不存在 / 带后缀）时不许写 ——
        // 服务端 `PUT /postpartum/records` 同样拒，手机这边先给出路，别等推回 failed。
        if (delivery != null && !isValidDateStr(delivery)) {
            return "分娩日期数据异常（$delivery），请先在上面重新填写分娩信息"
        }
        if (delivery != null && selectedDate < delivery) return "分娩（$delivery）之前的日期不记月子"
        rangeField(form.temp, 30.0, 45.0, "℃", "体温")?.let { return it }
        rangeField(form.weight, 20.0, 300.0, "kg", "体重")?.let { return it }
        rangeField(form.sleep, 0.0, 24.0, "小时", "睡眠时长")?.let { return it }
        form.pain?.let { if (it < 0 || it > 10) return "伤口疼痛应为 0–10 的整数" }
        if (form.note.length > 500) return "备注最多 500 字"
        // 幽灵行闸门（上游 686513a 同一条）：全新一天一项都没填就点保存，以前会写一条全 NULL 的行，
        // 列表多出一个打不开的日期、倒计时也算不出天数。已有记录的空 patch 仍是 no-op，不拦。
        if (currentRecord == null && form.isEmpty()) return "请至少填写一项恢复记录"
        return null
    }

    fun saveRecord() {
        if (saving || deleting) return
        pageError = ""
        formError = ""
        savedTip = ""
        // 保存即复位「再点一次确认删除」，否则删到一半点保存，删除态会一直挂着
        confirmingDelete = false
        val bad = validate()
        if (bad != null) {
            formError = bad
            return
        }
        saving = true
        try {
            app.repo.savePostpartumRecord(selectedDate, form.toJson())
            // 「已保存 … 16:55」和网页端 toast 同一口径：时刻按 NAS 墙钟（第 184 轮），
            // 否则设备时区不同时这句提示里的时间会比 NAS 上刚写入的那条早/晚整小时
            savedTip = "已保存 $selectedDate · " + Dates.nowHm()
            // 第 302 轮：存进库里了，草稿的使命结束（不清的话下次进来会「恢复」出一份和库里冲突的旧值）
            clearPPDraft(app)
            draftTip = ""
            reload++
        } catch (e: Exception) {
            formError = e.message ?: "保存失败"
        } finally {
            saving = false
        }
    }

    fun removeRecord() {
        if (saving || deleting) return
        if (!confirmingDelete) {
            confirmingDelete = true
            return
        }
        formError = ""
        deleting = true
        try {
            val date = selectedDate
            app.repo.deletePostpartumRecord(date)
            confirmingDelete = false
            // 第 302 轮：删掉这一天的记录，跟它有关的半截草稿也一起收尸
            clearPPDraft(app)
            draftTip = ""
            if (date != m.todayDate) {
                // 停在一个空白的历史日期上会让人以为「没删掉」：回今天更有交付感
                selectedDate = m.todayDate
                dateNotice = "已删除 $date 的记录"
            } else {
                form = PPForm()
                savedTip = "已删除 $date 的记录"
                reload++
            }
        } catch (e: Exception) {
            formError = e.message ?: "删除失败"
        } finally {
            deleting = false
        }
    }

    fun saveProfile() {
        if (profileSaving) return
        profileError = ""
        if (profileDate.isBlank()) {
            profileError = "请选择分娩日期"
            return
        }
        if (!isValidDateStr(profileDate)) {
            profileError = "分娩日期不合法（应为 YYYY-MM-DD）"
            return
        }
        if (profileDate > Dates.todayStr()) {
            profileError = "分娩日期不能晚于今天"
            return
        }
        profileSaving = true
        try {
            app.repo.saveDeliveryProfile(profileDate, profileType.ifBlank { null })
            showProfileEdit = false
            selectedDate = m.todayDate
            reload++
        } catch (e: Exception) {
            profileError = e.message ?: "保存失败"
        } finally {
            profileSaving = false
        }
    }

    Column(Modifier.fillMaxSize()) {
        BackTopBar("月子", onBack)

        // 网页端这一整页用的是 CSS 默认行高（normal ≈ 字号 × 1.2），没有一处 line-height 覆盖。
        // Compose 的 Text 默认吃 LocalTextStyle（M3 bodyLarge 16/24），12sp 的小字也按 24sp 排，
        // 整页比网页松一档（第 107/108/109 轮同一条坑）。这里把行高交回字体自身度量，
        // 需要卡死的段落再逐处显式写 lineHeight（如周提示 1.6、备注 1.5）。
        CompositionLocalProvider(
            LocalTextStyle provides MaterialTheme.typography.bodyMedium.copy(lineHeight = TextUnit.Unspecified),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (!m.hasPregnancy) {
                    item {
                        PPEmpty(
                            neverPulled = m.neverPulled,
                            syncing = sync.running,
                            loadError = sync.lastError,
                            onRetry = { app.sync.requestSync() },
                            onSettings = onSettings,
                        )
                    }
                    return@LazyColumn
                }

                // 有档案但这次同步没过：数据还在（本地缓存），只是不是最新。
                // 以前这种情况整页一声不响，用户看着昨天的数字以为已经同步了。
                if (sync.lastError != null && !sync.running) {
                    item {
                        SyncFailedStrip(
                            kind = sync.failKind,
                            message = sync.lastError ?: "",
                            onRetry = { app.sync.requestSync() },
                        )
                    }
                }

                if (m.deliveryDate != null && m.deliveryDateValid) {
                    item {
                        PPHero(
                            m = m,
                            editing = showProfileEdit,
                            onToggleEdit = {
                                showProfileEdit = !showProfileEdit
                                profileError = ""
                                if (showProfileEdit) {
                                    profileDate = m.deliveryDate
                                    profileType = m.deliveryType ?: ""
                                }
                            },
                        )
                    }
                }

                // 分娩日期坏了（格式对、日子不存在，或者被别的端写成带时间/后缀的串）：
                // 第 255 轮起不再拿它算「产后第 0 天」——那串数字全是编的。照上游口径
                // countdown() 返回 null，这里也把数摆成「—」，并把「改回一个真日子」当唯一出路。
                if (m.deliveryDate != null && !m.deliveryDateValid) {
                    item { PPBadProfileCard(m.deliveryDate ?: "", onEdit = { showProfileEdit = true }) }
                }

                if (showProfileEdit || m.deliveryDate == null || !m.deliveryDateValid) {
                    item {
                        PPProfileCard(
                            date = profileDate.ifBlank { m.deliveryDate ?: "" },
                            type = profileType.ifBlank { m.deliveryType ?: "" },
                            editing = m.deliveryDate != null,
                            error = profileError,
                            saving = profileSaving,
                            onTypeChange = { profileType = if (profileType == it) "" else it },
                            onSave = ::saveProfile,
                            onPickDate = { profileDatePick = profileDate.ifBlank { Dates.todayStr() } },
                        )
                    }
                }

                if (m.deliveryDate != null && m.deliveryDateValid) {
                    item {
                        PPDailyCard(
                            m = m,
                            selectedDate = selectedDate,
                            isToday = isToday,
                            form = form,
                            hasRecord = currentRecord != null,
                            error = formError,
                            notice = dateNotice,
                            savedTip = savedTip,
                            draftTip = draftTip,
                            confirmingDelete = confirmingDelete,
                            busy = busy,
                            saving = saving,
                            deleting = deleting,
                            onFormChange = { form = it },
                            onPickDate = { recordDatePick = selectedDate },
                            onBackToToday = {
                                selectedDate = m.todayDate
                                confirmingDelete = false
                            },
                            onDiscardDraft = {
                                // 第 302 轮：丢掉草稿 = 连表单里的那份内容一起清掉，
                                // 否则只清提示条、输入框里还是恢复出来的旧值（记录页踩过一次）
                                clearPPDraft(app)
                                form = PPForm.from(currentRecord)
                                draftTip = ""
                            },
                            onSave = ::saveRecord,
                            onDelete = ::removeRecord,
                        )
                    }
                }

                item { PPRecentCard(m, selectedDate) { selectedDate = it } }

                item { PPTips(onChecklist) }
            }
        }
    }

    profileDatePick?.let { raw ->
        PjDatePopup(raw, max = Dates.todayStr(), onDismiss = { profileDatePick = null }) { picked ->
            profileDate = picked
            profileError = ""
            profileDatePick = null
        }
    }
    recordDatePick?.let { raw ->
        PjDatePopup(raw, min = m.deliveryDate, max = m.todayDate, onDismiss = { recordDatePick = null }) { picked ->
            // 选到界外不再静默钳一位：说清楚被拨回了今天，日期框里显示的就是今天
            val lo = m.deliveryDate ?: ""
            when {
                lo.isNotEmpty() && picked < lo -> {
                    selectedDate = m.todayDate
                    dateNotice = "分娩（$lo）之前的日期不记月子，已回到今天"
                }
                picked > m.todayDate -> {
                    selectedDate = m.todayDate
                    dateNotice = "不能记录未来的日期，已回到今天"
                }
                else -> {
                    selectedDate = picked
                    dateNotice = ""
                }
            }
            recordDatePick = null
        }
    }
}

@Composable
private fun PPEmpty(
    neverPulled: Boolean,
    syncing: Boolean,
    loadError: String?,
    onRetry: () -> Unit,
    onSettings: () -> Unit,
) {
    // 三态：正在拉 → 拉失败了（有实情可看）→ 确实没有档案
    Column(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp),
    ) {
        PPCard {
            if (syncing || (neverPulled && loadError == null)) {
                Text(
                    "正在从 NAS 取孕期档案…",
                    fontSize = 14.sp, lineHeight = 22.4.sp,
                    color = Pj.c(PP_TEXT_SECOND),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
                Text(
                    "第一次打开要先同步一次，取到档案就能记月子。",
                    fontSize = 12.sp, lineHeight = 19.sp,
                    color = Pj.c(PP_TEXT_HINT),
                    modifier = Modifier.padding(top = 6.dp),
                )
            } else if (neverPulled) {
                // 从没拉全过 + 上次还失败：不能说「还没有档案」——NAS 上可能有，
                // 是这台手机没取到（刚装机 / 一直离线 / 地址配错）。
                Text("档案没能加载出来", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Pj.c(PP_TEXT))
                Text(
                    "这台手机还没成功从 NAS 取过数据" + (loadError?.let { "：" + it } ?: "。") + "\n" +
                        "先联网点一次重试；一直不通就去设置检查 NAS 地址与配对。",
                    fontSize = 12.sp, lineHeight = 19.sp,
                    color = Pj.c(PP_TEXT_SECOND),
                    modifier = Modifier.padding(top = 6.dp),
                )
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton("重新加载", primary = true, onClick = onRetry)
                    PillButton("去设置", primary = false, onClick = onSettings)
                }
            } else {
                Text("还没有孕期档案", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Pj.c(PP_TEXT))
                Text(
                    "月子记录要挂在孕期档案上。先在首页建档（末次月经或预产期），回来就能记。",
                    fontSize = 12.sp, lineHeight = 19.sp,
                    color = Pj.c(PP_TEXT_SECOND),
                    modifier = Modifier.padding(top = 6.dp),
                )
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton("去建档案", primary = true, onClick = onSettings)
                    if (loadError != null) PillButton("重新加载", primary = false, onClick = onRetry)
                }
            }
        }
    }
}

/** 同步失败但还有缓存可看时的那条提示：不锁页面，只说明「现在看到的是旧数据」 */
@Composable
private fun SyncFailedStrip(kind: FailKind?, message: String, onRetry: () -> Unit) {
    // 第 301 轮：收编到统一 `FailLine`（与首页看板 / 统计 / 相册 / 饮食 / 清单同一套三档模板）。
    // 原来是自绘的暖色条，只有一句「这次没同步成功：<服务端原文>。下面是上次取到的数据」——
    // 断网、NAS 5xx、令牌失效在界面上长得一模一样，用户不知道该等还是该去重新配对。
    // 底色沿用原来的暖色（月子页的 warn 令牌），文案交给 `failHintOf()` 一处出。
    FailLine(
        kind = kind,
        subject = "月子数据",
        detail = message,
        onRetry = onRetry,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Pj.c(0xFFFFF6EC))
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
}

@Composable
private fun PillButton(text: String, primary: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .height(40.dp)
            .clip(RoundedCornerShape(12.dp))
            .then(if (primary) Modifier.background(PP_GRADIENT) else Modifier.border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(12.dp)))
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (primary) Color.White else Pj.c(PP_TEXT_SECOND),
        )
    }
}

// ─────────────────────────── 倒计时 ───────────────────────────

@Composable
private fun PPHero(m: PPModel, editing: Boolean, onToggleEdit: () -> Unit) {
    val idx = m.dayIndex
    val ahead = idx != null && idx < 1
    Column(
        Modifier
            .fillMaxWidth()
            // 网页端 `.pp-hero { border-radius: var(--radius-lg, 18px) }`，而 global.css 的
            // `@media (max-width: 768px)` 把 `--radius-lg` 改成 **14px**（实测 br=14px），
            // 手机上不是桌面那份 16/18px（第 199 轮）
            .clip(RoundedCornerShape(14.dp))
            .background(PP_SOFT_GRADIENT)
            .border(1.dp, Pj.c(PP_PRIMARY_100), RoundedCornerShape(14.dp))
            .padding(start = 18.dp, end = 18.dp, top = 18.dp, bottom = 14.dp),
    ) {
        // 网页端 .pp-hero-top 是 align-items: baseline —— 30px 数字与 15px 文字按基线对齐，
        // 不是按底边（Compose 的 Bottom 会让两段文字在视觉上错半个字高）。
        Row(Modifier.fillMaxWidth()) {
            Row(Modifier.weight(1f)) {
                if (ahead) {
                    Text(
                        "还没到分娩日",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = Pj.c(PP_PRIMARY),
                        lineHeight = 26.sp,
                        modifier = Modifier.alignByBaseline(),
                    )
                } else {
                    Text(
                        "产后第 ",
                        lineHeight = 24.sp, fontSize = 15.sp,
                        color = Pj.c(PP_TEXT_SECOND),
                        modifier = Modifier.alignByBaseline(),
                    )
                    Text(
                        (idx ?: 0).toString(),
                        fontSize = 30.sp,
                        fontWeight = FontWeight.Bold,
                        color = Pj.c(PP_PRIMARY),
                        lineHeight = 30.sp,
                        modifier = Modifier.alignByBaseline(),
                    )
                    Text(
                        " 天",
                        fontSize = 15.sp,
                        color = Pj.c(PP_TEXT_SECOND),
                        modifier = Modifier.alignByBaseline(),
                    )
                }
            }
            // 第 42 天以前写「还有 1 天出月子」，到第 42 天就变成「还有 0 天出月子」——
            // 出月子当天说「还有 0 天」是错的，那天该说「今天满 42 天」。
            val tail = when {
                ahead -> "距分娩还有 " + (1 - (idx ?: 0)) + " 天"
                idx != null && idx == Postpartum.TOTAL_DAYS -> "今天满 ${Postpartum.TOTAL_DAYS} 天"
                idx != null && idx > Postpartum.TOTAL_DAYS -> "已满 ${Postpartum.TOTAL_DAYS} 天"
                else -> "还有 ${m.daysLeft ?: 0} 天出月子"
            }
            Text(
                tail,
                lineHeight = 20.8.sp, fontSize = 13.sp,
                color = if (idx != null && idx >= Postpartum.TOTAL_DAYS) Pj.c(PP_MINT) else Pj.c(PP_TEXT_HINT),
                fontWeight = if (idx != null && idx >= Postpartum.TOTAL_DAYS) FontWeight.SemiBold else FontWeight.Normal,
                modifier = Modifier.alignByBaseline(),
            )
        }

        Box(
            Modifier
                .fillMaxWidth()
                .padding(top = 14.dp)
                .height(8.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(Pj.c(0x1FC44680))
                .semantics {
                    progressBarRangeInfo = ProgressBarRangeInfo(m.progress / 100f, 0f..1f)
                    contentDescription = "月子进度 ${m.progress}%"
                },
        ) {
            if (m.progress > 0) {
                Box(
                    Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(m.progress / 100f)
                        .clip(RoundedCornerShape(999.dp))
                        .background(PP_GRADIENT),
                )
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
            Text("${m.progress}%", lineHeight = 17.6.sp, fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT), modifier = Modifier.weight(1f))
            Text("${Postpartum.TOTAL_DAYS} 天", lineHeight = 17.6.sp, fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT))
        }

        Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                (m.deliveryDate ?: "") + " · " + (m.deliveryType ?: "分娩"),
                fontSize = 12.sp,
                color = Pj.c(PP_TEXT_SECOND),
                modifier = Modifier.weight(1f),
            )
            // `.pp-link` 是 button：手机媒体查询 `min-height: 40px` → 这行实测 40 高
            Box(
                Modifier
                    .heightIn(min = 40.dp)
                    .clickable(onClick = onToggleEdit)
                    .semantics { stateDescription = if (editing) "已展开分娩信息" else "未展开分娩信息" },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (editing) "收起" else "修改",
                    lineHeight = 19.2.sp, fontSize = 12.sp,
                    color = Pj.c(PP_PRIMARY),
                )
            }
        }
    }
}

// ─────────────────────────── 分娩信息 ───────────────────────────

/**
 * 分娩日期坏了时的顶卡（第 255 轮）。
 *
 * 以前这种数据会一路算进 `Postpartum.dayIndex()`（`parseDate()` 只取前 10 个字符），
 * 页面照常显示「产后第 0 天 · 还有 42 天出月子」—— 数字是编的，服务端同一份数据返回的是 null。
 * 现在把「读不出来」当成一个明确状态：说清楚原值、为什么不认、以及唯一出路（改回真日子）。
 */
@Composable
private fun PPBadProfileCard(raw: String, onEdit: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Pj.c(0xFFFFF6EC))
            .border(1.dp, Pj.c(0xFFF1DCC0), RoundedCornerShape(12.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
    ) {
        Text(
            "分娩日期读不出来",
            fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Pj.c(PP_WARN),
            modifier = Modifier.semantics { heading() },
        )
        Text(
            "存到的值是「$raw」，不是有效的日历日（要 4 位年-2 位月-2 位日，且那天真的存在）。" +
                "月子天数和倒计时先不算 —— 编一个出来只会和 NAS 上的数字对不上。",
            fontSize = 12.sp, lineHeight = 19.sp, color = Pj.c(PP_TEXT_SECOND),
            modifier = Modifier.padding(top = 6.dp),
        )
        Spacer(Modifier.height(6.dp))
        Box(
            Modifier.heightIn(min = 40.dp).clickable(onClick = onEdit),
            contentAlignment = Alignment.CenterStart,
        ) {
            Text("重新填写分娩日期", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_PRIMARY))
        }
    }
}

@Composable
private fun PPProfileCard(
    date: String,
    type: String,
    editing: Boolean,
    error: String,
    saving: Boolean,
    onTypeChange: (String) -> Unit,
    onSave: () -> Unit,
    onPickDate: () -> Unit,
) {
    PPCard {
        Text(
            if (editing) "修改分娩信息" else "先记下宝宝哪天出生",
            lineHeight = 24.sp, fontSize = 15.sp,
            // 网页端 .pp-card-title 是 h3，只覆盖了 margin/font-size/color，字重吃 UA 默认 700
            fontWeight = FontWeight.Bold,
            color = Pj.c(PP_TEXT),
            modifier = Modifier.semantics { heading() },
        )
        Text(
            "月子从分娩当天算第 1 天，满 42 天出月子。日期只影响倒计时，随时可改。",
            fontSize = 12.sp,
            lineHeight = 19.sp, // .pp-card-sub：line-height 1.6 × 12
            color = Pj.c(PP_TEXT_SECOND),
            modifier = Modifier.padding(top = 6.dp, bottom = 12.dp),
        )

        FieldLabel("分娩日期")
        PpDateBox(date.ifBlank { "选择日期" }, onPickDate, enabled = !saving)

        Spacer(Modifier.height(14.dp))
        FieldLabel("分娩方式")
        SegRow(DELIVERY_TYPES, type, enabled = !saving, label = "分娩方式", onPick = onTypeChange)

        if (error.isNotBlank()) {
            Text(
                error,
                lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(PP_ERROR),
                modifier = Modifier.padding(top = 10.dp).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }

        Box(
            Modifier
                .fillMaxWidth()
                .padding(top = 16.dp)
                // .pp-primary-btn：padding 11px 18px + 14px 行盒 = **42**（CDP 实测，第 199 轮）
                .height(42.dp)
                .clip(RoundedCornerShape(12.dp))
                .then(if (saving) Modifier.background(Pj.c(0xFFE9DDE3)) else Modifier.background(PP_GRADIENT))
                .clickable(enabled = !saving, onClick = onSave),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                if (saving) "保存中…" else "保存",
                fontSize = 14.sp, fontWeight = FontWeight.SemiBold,
                color = if (saving) Pj.c(PP_TEXT_HINT) else Color.White,
                maxLines = 1,
            )
        }
    }
}

// ─────────────────────────── 今日恢复记录 ───────────────────────────

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PPDailyCard(
    m: PPModel,
    selectedDate: String,
    isToday: Boolean,
    form: PPForm,
    hasRecord: Boolean,
    error: String,
    notice: String,
    savedTip: String,
    /** 第 302 轮：草稿恢复提示（空 = 没有恢复出草稿） */
    draftTip: String,
    confirmingDelete: Boolean,
    busy: Boolean,
    saving: Boolean,
    deleting: Boolean,
    onFormChange: (PPForm) -> Unit,
    onPickDate: () -> Unit,
    onBackToToday: () -> Unit,
    onDiscardDraft: () -> Unit,
    onSave: () -> Unit,
    onDelete: () -> Unit,
) {
    PPCard {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (isToday) "今天的恢复" else "补记 / 修改",
                lineHeight = 24.sp, fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(PP_TEXT),
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                PpDateBox(selectedDate, onPickDate, compact = true, enabled = !busy)
                if (!isToday) {
                    Spacer(Modifier.width(6.dp))
                    // `.pp-link` 同样吃手机端 `button { min-height: 40px }`
                    Box(
                        Modifier.heightIn(min = 40.dp).clickable(enabled = !busy, onClick = onBackToToday),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("回到今天", lineHeight = 19.2.sp, fontSize = 12.sp, color = Pj.c(PP_PRIMARY))
                    }
                }
            }
        }

        if (notice.isNotBlank()) {
            Text(
                notice,
                fontSize = 12.sp, lineHeight = 19.sp,
                color = Pj.c(PP_WARN),
                modifier = Modifier
                    .padding(top = 10.dp)
                    .fillMaxWidth()
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
        }

        val tip = Postpartum.weekTip(Postpartum.dayIndex(m.deliveryDate, selectedDate))
        if (tip != null) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Pj.c(PP_TINT_BLUE))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                Text(tip.first, lineHeight = 19.2.sp, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_TEXT))
                Text(tip.second, fontSize = 12.sp, lineHeight = 19.sp, color = Pj.c(PP_TEXT_SECOND), modifier = Modifier.padding(top = 3.dp))
            }
        }

        // 读取中 / 保存中：整块不可改（网页端 fieldset :disabled 的等价物）。
        // 以前保存过程中还能继续点分段按钮 —— 存下去的是旧值，界面显示的是新值，两边对不上。
        val locked = busy

        // 第 302 轮：草稿恢复提示条（和记录页数值弹窗 / 用药方案同款文案与位置：表单最上面）
        if (draftTip.isNotBlank()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Pj.c(0xFFFBF3F7))
                    .padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    draftTip,
                    fontSize = 12.sp, lineHeight = 19.sp,
                    color = Pj.c(PP_TEXT_SECOND),
                    modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                )
                Box(
                    Modifier
                        .height(48.dp)
                        .clickable(enabled = !locked, onClick = onDiscardDraft),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "丢弃草稿",
                        fontSize = 12.sp,
                        color = Pj.c(PP_ERROR),
                        modifier = Modifier.padding(horizontal = 8.dp),
                    )
                }
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("恶露量")
        SegRow(LOCHIA_AMOUNTS, form.lochiaAmount, enabled = !locked, label = "恶露量") {
            onFormChange(form.copy(lochiaAmount = it))
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("恶露颜色")
        SegRow(LOCHIA_COLORS, form.lochiaColor, enabled = !locked, label = "恶露颜色") {
            onFormChange(form.copy(lochiaColor = it))
        }

        Spacer(Modifier.height(14.dp))
        // 疼痛：先问「今天记不记」，勾了才出现滑杆。
        // 不勾 = 未记录（发 null）；勾了拉到 0 才是「真的不痛」。这两种在概览里完全不一样。
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FieldLabel("伤口疼痛", modifier = Modifier.weight(1f))
            if (form.pain == null) {
                Text("未记录", lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(PP_TEXT_HINT))
            } else {
                Text(
                    "${form.pain} / 10",
                    lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_PRIMARY),
                    modifier = Modifier.semantics { stateDescription = "疼痛 ${form.pain} 分（满分 10）" },
                )
            }
        }
        PainToggle(
            checked = form.pain != null,
            enabled = !locked,
            onToggle = { onFormChange(form.copy(pain = if (form.pain == null) 0 else null)) },
        )
        val pain = form.pain
        if (pain != null) {
            Spacer(Modifier.height(10.dp))
            // 网页端是原生 <input type=range step=1> + accent-color：4px 轨道、已选段实心、
            // 16px 圆拇指、轨道上**没有刻度点**。M3 Slider 的刻度点和 48dp 高度都对不上，
            // 这里按原生样子自己画（21dp 高，轨道 4dp）。
            PpRange(pain, enabled = !locked) { onFormChange(form.copy(pain = it)) }
            Row(Modifier.fillMaxWidth()) {
                Text("不痛", fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT), modifier = Modifier.weight(1f))
                Text("很痛", fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT))
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("乳房情况")
        SegRow(BREAST_CONDITIONS, form.breast, enabled = !locked, label = "乳房情况") {
            onFormChange(form.copy(breast = it))
        }

        Spacer(Modifier.height(14.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) {
                FieldLabel("体温（℃）")
                PpInput(form.temp, "如 36.5", enabled = !locked, label = "体温，摄氏度") {
                    onFormChange(form.copy(temp = it))
                }
            }
            Column(Modifier.weight(1f)) {
                FieldLabel("体重（kg）")
                PpInput(form.weight, "如 62.5", enabled = !locked, label = "体重，公斤") {
                    onFormChange(form.copy(weight = it))
                }
            }
            Column(Modifier.weight(1f)) {
                FieldLabel("睡眠（小时）")
                PpInput(form.sleep, "如 6", enabled = !locked, label = "睡眠，小时") {
                    onFormChange(form.copy(sleep = it))
                }
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("心情") {
            if (form.mood > 0) {
                Text(
                    "今天：" + (MOODS.firstOrNull { it.first == form.mood }?.second?.second ?: ""),
                    lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(PP_TEXT_HINT),
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            MOODS.forEach { (value, pair) ->
                val active = form.mood == value
                Box(
                    Modifier
                        .weight(1f)
                        .height(48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (active) Pj.c(PP_PRIMARY_50) else Pj.c(PP_INPUT_BG))
                        .border(
                            1.dp,
                            if (active) Pj.c(PP_PRIMARY) else Pj.c(PP_BORDER_STRONG),
                            RoundedCornerShape(10.dp),
                        )
                        .selectable(
                            selected = active,
                            enabled = !locked,
                            role = Role.RadioButton,
                            onClick = { onFormChange(form.copy(mood = if (active) 0 else value)) },
                        )
                        .semantics {
                            contentDescription = "心情${pair.second}"
                            this.selected = active
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(pair.first, fontSize = 20.sp)
                        Text(pair.second, fontSize = 11.sp, color = if (active) Pj.c(PP_PRIMARY) else Pj.c(PP_TEXT_HINT))
                    }
                }
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("备注") {
            Text(
                "${form.note.length}/500",
                lineHeight = 17.6.sp, fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT),
            )
        }
        PpTextArea(
            value = form.note,
            placeholder = "今天身体感觉、喂奶情况、需要家人帮忙的事…",
            enabled = !locked,
            onChange = { onFormChange(form.copy(note = it.take(500))) },
        )

        if (error.isNotBlank()) {
            Text(
                error,
                lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(PP_ERROR),
                modifier = Modifier.padding(top = 10.dp).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }

        // 网页端「已保存 …」和按钮同一行、窄屏自动换行；Compose 的 Row 不换行，塞在一起
        // 会把提示挤成竖条（时间都看不见）。这里把提示单独放一行右对齐，信息完整。
        if (savedTip.isNotBlank()) {
            Text(
                savedTip,
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = Pj.c(PP_MINT),
                textAlign = TextAlign.End,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 14.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        Row(
            Modifier.fillMaxWidth().padding(top = if (savedTip.isNotBlank()) 8.dp else 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (hasRecord) {
                // 网页端 `.pp-delete-btn` 也是 button → 手机媒体查询 `min-height: 40px`（实测 h=40）
                Box(
                    Modifier.heightIn(min = 40.dp).clickable(enabled = !busy, onClick = onDelete),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(
                        when {
                            deleting -> "删除中…"
                            confirmingDelete -> "再点一次确认删除"
                            else -> "删除这天的记录"
                        },
                        lineHeight = 19.2.sp, fontSize = 12.sp,
                        color = if (confirmingDelete || deleting) Pj.c(PP_ERROR) else Pj.c(PP_TEXT_HINT),
                    )
                }
            }
            Spacer(Modifier.weight(1f))
            val label = when {
                saving -> "保存中…"
                hasRecord && isToday -> "更新今天的记录"
                hasRecord -> "保存这天的记录"
                isToday -> "保存今天的记录"
                else -> "补记这天的记录"
            }
            Box(
                Modifier
                    // .pp-primary-btn：padding 11px 18px + 14px 行盒 = **42**（CDP 实测，第 199 轮）
                    .height(42.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .then(if (busy) Modifier.background(Pj.c(0xFFE9DDE3)) else Modifier.background(PP_GRADIENT))
                    .clickable(enabled = !busy, onClick = onSave)
                    .padding(horizontal = 18.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    lineHeight = 22.4.sp, fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (busy) Pj.c(PP_TEXT_HINT) else Color.White,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

/** 「记录今天的疼痛评分」勾选框：不勾 = 未记录（区别于 0 分） */
@Composable
private fun PainToggle(checked: Boolean, enabled: Boolean, onToggle: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClick = onToggle)
            .semantics {
                stateDescription = if (checked) "已勾选，记录疼痛评分" else "未勾选，今天不记疼痛"
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(20.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(if (checked) Pj.c(PP_PRIMARY) else Color.Transparent)
                .border(1.dp, if (checked) Pj.c(PP_PRIMARY) else Pj.c(PP_BORDER_STRONG), RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) Text("✓", fontSize = 12.sp, color = Color.White)
        }
        Spacer(Modifier.width(10.dp))
        Text(
            if (checked) "记录今天的疼痛评分" else "今天不记疼痛（不会写成 0 分）",
            fontSize = 12.sp,
            color = Pj.c(PP_TEXT_SECOND),
        )
    }
}

// ─────────────────────────── 最近 7 条 ───────────────────────────

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PPRecentCard(m: PPModel, selectedDate: String, onSelect: (String) -> Unit) {
    PPCard {
        Text(
            "最近 7 条 · 点一条可补改",
            fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Pj.c(PP_TEXT),
            modifier = Modifier.semantics { heading() },
        )
        if (m.recent.isEmpty()) {
            // 以前这一整张卡在没有记录时直接消失，页面底部只剩「月子里要留意的信号」，
            // 用户不知道是「还没记」还是「功能没做」。
            Spacer(Modifier.height(10.dp))
            Text(
                "还没记过月子记录。上面记下今天的状态，这里就会出现这一条。",
                fontSize = 12.sp, lineHeight = 19.sp, color = Pj.c(PP_TEXT_HINT),
            )
            return@PPCard
        }
        Spacer(Modifier.height(10.dp))
        m.recent.forEachIndexed { i, r ->
            val d = r.data.str("record_date") ?: return@forEachIndexed
            val active = d == selectedDate
            val idx = Postpartum.dayIndex(m.deliveryDate, d)
            Column(
                Modifier
                    .fillMaxWidth()
                    // 网页端 .pp-row.is-active 是 margin: 0 -10px + padding 0 10px：
                    // 高亮块**宽出内容区 10px**（伸进卡片内边距），不是把内容往里缩。
                    .then(
                        if (active) {
                            Modifier
                                .hExpand(10.dp)
                                .background(Pj.c(PP_TINT_PINK), RoundedCornerShape(10.dp))
                        } else {
                            Modifier
                        }
                    )
                    .clickable { onSelect(d) }
                    .semantics {
                        // 没填分娩日期时 idx 为 null，别读成「第 0 天的记录」：直接不报天数。
                        contentDescription = (
                            if (idx != null && idx >= 1) "第 $idx 天的记录 $d" else "$d 的记录"
                            ) + if (active) "，正在编辑" else "，点开可补改"
                        this.selected = active
                    },
            ) {
                // 分隔线站在两条记录正中间：上一行的 10 下 + 线 + 本行的 10 上。
                if (i > 0) DashedRule()
                Column(Modifier.padding(horizontal = if (active) 10.dp else 0.dp, vertical = 10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(d, lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_TEXT))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            if (idx != null && idx >= 1) "第 $idx 天" else "第 — 天",
                            lineHeight = 17.6.sp, fontSize = 11.sp,
                            color = Pj.c(PP_TEXT_HINT),
                        )
                    }
                    val chips = chipsOf(r)
                    FlowRow(
                        Modifier.fillMaxWidth().padding(top = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (chips.isEmpty()) {
                            ChipText("只写了备注", empty = true)
                        } else {
                            chips.forEach { ChipText(it) }
                        }
                    }
                    val note = r.data.str("note")
                    if (note != null) {
                        Text(
                            note,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            color = Pj.c(PP_TEXT_SECOND),
                            modifier = Modifier.padding(top = 6.dp),
                            maxLines = 3,
                        )
                    }
                }
            }
        }
    }
}

/** `.pp-row { border-top: 1px dashed var(--divider-color) }`：Compose 没有 dashed 边框，用 Canvas 画 */
@Composable
private fun DashedRule() {
    Canvas(Modifier.fillMaxWidth().height(1.dp)) {
        val path = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()), 0f)
        drawLine(
            color = Pj.c(PP_DIVIDER),
            start = Offset(0f, size.height / 2),
            end = Offset(size.width, size.height / 2),
            strokeWidth = size.height,
            pathEffect = path,
        )
    }
}

/** 让自身比父宽度多 [extra]，并左右各外扩一半（网页端负 margin 的等价物） */
private fun Modifier.hExpand(extra: Dp): Modifier = this.layout { measurable, constraints ->
    val px = extra.roundToPx()
    val placeable = measurable.measure(
        constraints.copy(
            minWidth = constraints.maxWidth + px,
            maxWidth = constraints.maxWidth + px,
        )
    )
    layout(constraints.maxWidth, placeable.height) { placeable.place(-px / 2, 0) }
}

/** 网页端原生 `<input type=range step=1>` 的样子：4dp 灰轨 + 主色实心段 + 16dp 圆拇指 */
@Composable
private fun PpRange(value: Int, enabled: Boolean = true, onChange: (Int) -> Unit) {
    var widthPx by remember { mutableStateOf(1f) }
    Box(
        Modifier
            .fillMaxWidth()
            // 原生 `<input type=range>` 在 Chrome 上实测盒高 **16**（拇指 16px 撑满），
            // 不是第 110 轮留的 21（那多出 5dp 空白，把「不痛/很痛」两行挤下去）
            .height(16.dp)
            .onSizeChanged { widthPx = it.width.toFloat().coerceAtLeast(1f) }
            .semantics {
                contentDescription = "疼痛评分 $value 分，满分 10"
                stateDescription = if (enabled) "可拖动" else "锁定中"
            }
            .pointerInput(enabled) {
                if (!enabled) return@pointerInput
                // 网页端 <input type=range>：点哪跳哪、指头按下滑块跟着走。
                // 这里不能「按下就改值」——月子页是长表单，用户从滑轨上起手往下滚页面时
                // 会被顺手改掉疼痛分（第 110 轮实拍踩到：滑动截图里分数从 0 变 5）。
                // 所以只在「轻点抬手」或「横向位移超过 touchSlop」时才改值，纵向滑动不消费事件。
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    fun pick(x: Float) {
                        onChange(((x / widthPx).coerceIn(0f, 1f) * 10f).roundToInt())
                    }
                    val start = down.position
                    var engaged = false
                    var moved = false
                    var lastX = start.x
                    while (true) {
                        val ev = awaitPointerEvent()
                        val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                        lastX = ch.position.x
                        if (!ch.pressed) break
                        val dx = ch.position.x - start.x
                        val dy = ch.position.y - start.y
                        val slop = viewConfiguration.touchSlop
                        if (!engaged && (kotlin.math.abs(dx) > slop || kotlin.math.abs(dy) > slop)) moved = true
                        if (!engaged && kotlin.math.abs(dx) > slop &&
                            kotlin.math.abs(dx) > kotlin.math.abs(dy)
                        ) {
                            engaged = true
                        }
                        if (engaged) {
                            pick(ch.position.x)
                            ch.consume()
                        }
                    }
                    // 只有「按下没挪窝就抬手」才算点；竖向滑动（交给列表滚动）不能顺手改分数
                    if (!engaged && !moved) pick(lastX)
                }
            },
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val r = 8.dp.toPx()
            val h = 4.dp.toPx()
            val cy = size.height / 2
            val x0 = r
            val x1 = size.width - r
            val cx = x0 + (x1 - x0) * (value.coerceIn(0, 10) / 10f)
            drawRoundRect(
                color = Pj.c(0xFFE2DCE4),
                topLeft = Offset(x0, cy - h / 2),
                size = Size(x1 - x0, h),
                cornerRadius = CornerRadius(h / 2, h / 2),
            )
            if (cx > x0) {
                drawRoundRect(
                    color = if (enabled) Pj.c(PP_PRIMARY) else Pj.c(0xFFCFC4D6),
                    topLeft = Offset(x0, cy - h / 2),
                    size = Size(cx - x0, h),
                    cornerRadius = CornerRadius(h / 2, h / 2),
                )
            }
            drawCircle(
                color = if (enabled) Pj.c(PP_PRIMARY) else Pj.c(0xFFCFC4D6),
                radius = r,
                center = Offset(cx, cy),
            )
        }
    }
}

@Composable
private fun ChipText(text: String, empty: Boolean = false) {
    Box(
        Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(Pj.c(if (empty) PP_BG_2 else PP_TINT_PINK))
            .padding(horizontal = 8.dp, vertical = 3.dp),
    ) {
        Text(text, lineHeight = 17.6.sp, fontSize = 11.sp, color = Pj.c(if (empty) PP_TEXT_HINT else PP_PRIMARY))
    }
}

private fun chipsOf(r: Row): List<String> {
    val arr = ArrayList<String>()
    r.data.str("lochia_amount")?.let { arr += "恶露 $it" }
    r.data.str("lochia_color")?.let { arr += it }
    // 疼痛 0 分是**记过**的 0 分，必须显示；没勾选（null）才不显示。
    r.data.intOrNull("wound_pain")?.let { arr += "疼痛 $it/10" }
    // 乳房情况网页端第 107 轮补上了，手机上一直漏着：胀痛 / 皲裂是月子里最要紧的几条之一
    r.data.str("breast_condition")?.let { arr += "乳房 $it" }
    r.data.num("body_temperature")?.let { arr += "${fmtNum(it)}℃" }
    r.data.num("weight")?.let { arr += "${fmtNum(it)}kg" }
    r.data.num("sleep_hours")?.let { arr += "睡 ${fmtNum(it)}h" }
    r.data.intOrNull("mood")?.let { mood -> MOODS.firstOrNull { it.first == mood }?.let { arr += it.second.first } }
    return arr
}

// ─────────────────────────── 底部提醒 ───────────────────────────

@Composable
private fun PPTips(onChecklist: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Pj.c(PP_TINT_CREAM))
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Text(
            "月子里要留意的信号",
            lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Pj.c(PP_TEXT),
            modifier = Modifier.semantics { heading() },
        )
        Spacer(Modifier.height(8.dp))
        listOf(
            "产后 42 天左右做复查，妈妈和宝宝都要去；出院后 1 周内社区医生通常会上门做产后访视。",
            "恶露 1 小时湿透一片产褥垫、有大血块或有臭味，或体温 ≥ 38℃，别等，及时就医。",
            "一侧小腿或大腿肿胀、疼痛、发红发热，或突发胸痛、胸闷、呼吸困难，请立即去急诊，别揉按腿 —— 可能是产后血栓。",
            "情绪持续低落超过两周、对什么都提不起兴趣，或出现伤害自己的念头，请告诉家人并尽快就医 —— 这不是矫情。",
        ).forEach { line ->
            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                // 网页端是 ul 默认的实心圆点：列表缩进 18px，圆点约 4px，排在文字左边
                Canvas(Modifier.width(18.dp).height(19.dp)) {
                    drawCircle(
                        color = Pj.c(PP_TEXT_SECOND),
                        radius = 2.dp.toPx(),
                        center = Offset(6.dp.toPx(), size.height / 2),
                    )
                }
                Text(line, fontSize = 12.sp, lineHeight = 19.sp, color = Pj.c(PP_TEXT_SECOND))
            }
        }
        // `.pp-tips-link` 是 router-link（a）：手机媒体查询 `a { min-height: 40px }`
        Box(
            Modifier
                .padding(top = 10.dp)
                .heightIn(min = 40.dp)
                .clickable(onClick = onChecklist),
            contentAlignment = Alignment.CenterStart,
        ) {
            Text(
                "月子清单还没备齐？去看看 ›",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(PP_PRIMARY),
            )
        }
    }
}

// ─────────────────────────── 基础零件 ───────────────────────────

@Composable
private fun PPCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        // `.pp-card { border-radius: var(--radius-lg, 18px) }` + 手机媒体查询 --radius-lg=14px
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, Pj.c(PP_BORDER_SOFT)),
    ) {
        Column(Modifier.padding(16.dp), content = content)
    }
}

@Composable
private fun FieldLabel(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().padding(bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(PP_TEXT_SECOND), modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

@Composable
private fun SegRow(
    options: List<String>,
    value: String,
    enabled: Boolean = true,
    label: String = "",
    onPick: (String) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        options.forEach { option ->
            val active = value == option
            Box(
                Modifier
                    .weight(1f)
                    // `.pp-seg-btn`：padding 8px 10px / font 13 / 1px 边，但 global.css 手机媒体查询里
                    // `button { min-height: 40px }` 把它顶到 **40**（CDP 实测），不是 33.6（第 199 轮）
                    .height(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (active) Pj.c(PP_PRIMARY_50) else Pj.c(PP_INPUT_BG))
                    .border(
                        1.dp,
                        if (active) Pj.c(PP_PRIMARY) else Pj.c(PP_BORDER_STRONG),
                        RoundedCornerShape(10.dp),
                    )
                    .selectable(
                        selected = active,
                        enabled = enabled,
                        role = Role.RadioButton,
                        onClick = { onPick(if (active) "" else option) },
                    )
                    .semantics {
                        contentDescription = if (label.isBlank()) option else "$label：$option"
                        this.selected = active
                    },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    option,
                    lineHeight = 20.8.sp, fontSize = 13.sp,
                    color = when {
                        !enabled -> Pj.c(PP_TEXT_HINT)
                        active -> Pj.c(PP_PRIMARY)
                        else -> Pj.c(PP_TEXT_SECOND)
                    },
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun PpDateBox(text: String, onClick: () -> Unit, compact: Boolean = false, enabled: Boolean = true) {
    Box(
        Modifier
            // 网页端 `.pp-input` 是 width:100%（分娩日期那一栏），只有表头的日期切换是自适应宽度（max-width 150）
            .then(if (compact) Modifier else Modifier.fillMaxWidth())
            // 手机媒体查询把 input 的 font-size 顶成 16px !important（global.css L417-419），
            // 高度跟着从 37/26 变成实测 **44 / 38**（第 199 轮 CDP 量）
            .height(if (compact) 38.dp else 44.dp)
            .clip(RoundedCornerShape(if (compact) 8.dp else 10.dp))
            .background(Pj.c(PP_INPUT_BG))
            .border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(if (compact) 8.dp else 10.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = if (compact) 8.dp else 11.dp)
            .semantics { contentDescription = "记录日期 $text，点开选日期" },
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text,
            lineHeight = 25.6.sp, fontSize = 16.sp,
            color = if (enabled) Pj.c(PP_TEXT) else Pj.c(PP_TEXT_HINT),
            maxLines = 1,
        )
    }
}

@Composable
private fun PpInput(
    value: String,
    placeholder: String,
    enabled: Boolean = true,
    label: String = "",
    onChange: (String) -> Unit,
) {
    BasicTextField(
        value = value,
        onValueChange = onChange,
        enabled = enabled,
        singleLine = true,
        // 手机端 `input { font-size: 16px !important }`：网页端 `.pp-input` 写的 14px 被顶成 16px，
        // 盒子实测 44 高（第 199 轮），不是第 110 轮按 14px 算出来的 37
        textStyle = TextStyle(fontSize = 16.sp, color = if (enabled) Pj.c(PP_TEXT) else Pj.c(PP_TEXT_HINT)),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        cursorBrush = SolidColor(Pj.c(PP_PRIMARY)),
        modifier = Modifier.fillMaxWidth().semantics {
            if (label.isNotBlank()) contentDescription = label
        },
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    // .pp-input：padding 9px 11px / 1px 边 + 16px 行盒 → 44
                    .height(44.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Pj.c(PP_INPUT_BG))
                    .border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(10.dp))
                    .padding(horizontal = 11.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.isEmpty()) {
                    Text(placeholder, lineHeight = 25.6.sp, fontSize = 16.sp, color = Pj.c(PP_TEXT_HINT), maxLines = 1)
                }
                inner()
            }
        },
    )
}

@Composable
private fun PpTextArea(
    value: String,
    placeholder: String,
    enabled: Boolean = true,
    onChange: (String) -> Unit,
) {
    BasicTextField(
        value = value,
        onValueChange = onChange,
        enabled = enabled,
        textStyle = TextStyle(fontSize = 16.sp, color = if (enabled) Pj.c(PP_TEXT) else Pj.c(PP_TEXT_HINT), lineHeight = 19.2.sp),
        cursorBrush = SolidColor(Pj.c(PP_PRIMARY)),
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = "备注，最多 500 字" },
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    // .pp-textarea：rows=3 / 16px 行盒（19.2）/ padding 9px 11px → 实测 92
                    .height(92.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Pj.c(PP_INPUT_BG))
                    .border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(10.dp))
                    .padding(horizontal = 11.dp, vertical = 9.dp),
            ) {
                if (value.isEmpty()) Text(placeholder, fontSize = 16.sp, color = Pj.c(PP_TEXT_HINT), lineHeight = 19.2.sp)
                inner()
            }
        },
    )
}

