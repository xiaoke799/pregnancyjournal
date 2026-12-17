package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Postpartum
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import org.json.JSONObject
import java.time.ZoneId
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 月子 / 产后 42 天（对齐 frontend/src/views/PostpartumView.vue）
//
// 【数据从哪来】`postpartum_record` 与 `pregnancy` 都在 `services/sync-tables.js`
// 的 upsert 白名单里，所以：读 = 本地 sync_row（离线完整可用），写 = 本地 + outbox
// （带 base_updated_at，push 不覆盖本地未提交改动，冲突走冲突页）。
// 倒计时不是本地另算一套：天数 / 剩余 / 百分比全部走 data/Postpartum（与网页端
// utils/postpartum.ts、routes/postpartum.js 的 dayDiff()+1 逐字等价）。
// ═══════════════════════════════════════════════════════════════════════════

private const val PP_TEXT = 0xFF1F1730.toInt()
private const val PP_TEXT_SECOND = 0xFF5C5275.toInt()
private const val PP_TEXT_HINT = 0xFF6B6480.toInt()
private const val PP_PRIMARY = 0xFFC44680.toInt()
private const val PP_PRIMARY_50 = 0xFFFFF0F7.toInt()
private const val PP_PRIMARY_100 = 0xFFFFE1EE.toInt()
private const val PP_MINT = 0xFF6EC9B2.toInt()
private const val PP_ERROR = 0xFFE64646.toInt()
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
private val MOODS = listOf(1 to "😢", 2 to "😔", 3 to "😐", 4 to "😊", 5 to "😄")

private data class PPModel(
    val hasPregnancy: Boolean,
    val deliveryDate: String?,
    val deliveryType: String?,
    val dayIndex: Int?,
    val daysLeft: Int?,
    val progress: Int,
    val recent: List<Row>,
    val todayDate: String,
)

private data class PPForm(
    val lochiaAmount: String = "",
    val lochiaColor: String = "",
    val pain: Int = 0,
    val breast: String = "",
    val temp: String = "",
    val weight: String = "",
    val sleep: String = "",
    val mood: Int = 0,
    val note: String = "",
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("lochia_amount", lochiaAmount.trim().ifBlank { null } ?: JSONObject.NULL)
        put("lochia_color", lochiaColor.trim().ifBlank { null } ?: JSONObject.NULL)
        put("wound_pain", pain)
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
            pain = r?.data?.intOrNull("wound_pain") ?: 0,
            breast = r?.data?.str("breast_condition") ?: "",
            temp = fmtNum(r?.data?.num("body_temperature")),
            weight = fmtNum(r?.data?.num("weight")),
            sleep = fmtNum(r?.data?.num("sleep_hours")),
            mood = r?.data?.intOrNull("mood") ?: 0,
            note = r?.data?.str("note") ?: "",
        )
    }
}

private fun numberOrNull(s: String): Any {
    val t = s.trim()
    if (t.isEmpty()) return JSONObject.NULL
    val d = t.toDoubleOrNull() ?: return JSONObject.NULL
    return Math.round(d * 10.0) / 10.0
}

private fun fmtNum(v: Double?): String {
    if (v == null) return ""
    return if (v == Math.floor(v)) v.toInt().toString()
    else String.format(java.util.Locale.CHINA, "%.1f", v)
}

private fun buildModel(app: AppContainer): PPModel {
    val today = Dates.todayStr()
    val p = app.repo.pregnancy()
    val dd = p?.data?.str("delivery_date")
    val idx = Postpartum.dayIndex(dd, today)
    return PPModel(
        hasPregnancy = p != null,
        deliveryDate = dd,
        deliveryType = p?.data?.str("delivery_type"),
        dayIndex = idx,
        daysLeft = Postpartum.daysLeft(idx),
        progress = Postpartum.progress(idx),
        recent = app.repo.postpartumRecords(7),
        todayDate = today,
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
    val m = remember(version) { buildModel(app) }

    var selectedDate by remember { mutableStateOf(Dates.todayStr()) }
    var form by remember { mutableStateOf(PPForm()) }
    var reload by remember { mutableIntStateOf(0) }
    var error by remember { mutableStateOf("") }
    var savedTip by remember { mutableStateOf("") }
    var confirmingDelete by remember { mutableStateOf(false) }
    var showProfileEdit by remember { mutableStateOf(false) }
    var profileDate by remember { mutableStateOf("") }
    var profileType by remember { mutableStateOf("") }
    var profileDatePick by remember { mutableStateOf<String?>(null) }
    var recordDatePick by remember { mutableStateOf<String?>(null) }

    val isToday = selectedDate == m.todayDate
    val currentRecord = remember(selectedDate, version) { app.repo.postpartumRecord(selectedDate) }

    // 选中的日期变了才回填表单（网页端 watch(selectedDate) 同一时机）；
    // 每次本地写库都会 bump version，如果跟着 version 重填，正在输入的内容会被抹掉。
    LaunchedEffect(selectedDate, reload) {
        form = PPForm.from(app.repo.postpartumRecord(selectedDate))
    }
    LaunchedEffect(selectedDate) {
        savedTip = ""
        confirmingDelete = false
    }

    fun saveRecord() {
        error = ""
        savedTip = ""
        try {
            app.repo.savePostpartumRecord(selectedDate, form.toJson())
            savedTip = "已保存 $selectedDate · " + Dates.hm(System.currentTimeMillis())
            reload++
        } catch (e: Exception) {
            error = e.message ?: "保存失败"
        }
    }

    fun removeRecord() {
        if (!confirmingDelete) {
            confirmingDelete = true
            return
        }
        error = ""
        try {
            val date = selectedDate
            app.repo.deletePostpartumRecord(date)
            confirmingDelete = false
            savedTip = ""
            if (date != m.todayDate) {
                // 停在一个空白的历史日期上会让人以为「没删掉」：回今天更有交付感
                selectedDate = m.todayDate
            } else {
                form = PPForm()
                reload++
            }
        } catch (e: Exception) {
            error = e.message ?: "删除失败"
        }
    }

    fun saveProfile() {
        error = ""
        if (profileDate.isBlank()) {
            error = "请选择分娩日期"
            return
        }
        try {
            app.repo.saveDeliveryProfile(profileDate, profileType.ifBlank { null })
            showProfileEdit = false
            selectedDate = m.todayDate
            reload++
        } catch (e: Exception) {
            error = e.message ?: "保存失败"
        }
    }

    Column(Modifier.fillMaxSize()) {
        BackTopBar("月子", onBack)

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (!m.hasPregnancy) {
                item { PPEmpty(onSettings) }
                return@LazyColumn
            }

            if (m.deliveryDate != null) {
                item {
                    PPHero(
                        m = m,
                        editing = showProfileEdit,
                        onToggleEdit = {
                            showProfileEdit = !showProfileEdit
                            if (showProfileEdit) {
                                profileDate = m.deliveryDate
                                profileType = m.deliveryType ?: ""
                            }
                        },
                    )
                }
            }

            if (showProfileEdit || m.deliveryDate == null) {
                item {
                    PPProfileCard(
                        date = profileDate.ifBlank { m.deliveryDate ?: "" },
                        type = profileType.ifBlank { m.deliveryType ?: "" },
                        editing = m.deliveryDate != null,
                        error = error,
                                            onTypeChange = { profileType = if (profileType == it) "" else it },
                        onSave = ::saveProfile,
                        onPickDate = { profileDatePick = profileDate.ifBlank { Dates.todayStr() } },
                    )
                }
            }

            if (m.deliveryDate != null) {
                item {
                    PPDailyCard(
                        m = m,
                        selectedDate = selectedDate,
                        isToday = isToday,
                        form = form,
                        hasRecord = currentRecord != null,
                        error = error,
                        savedTip = savedTip,
                        confirmingDelete = confirmingDelete,
                        onFormChange = { form = it },
                        onPickDate = { recordDatePick = selectedDate },
                        onBackToToday = { selectedDate = m.todayDate },
                        onSave = ::saveRecord,
                        onDelete = ::removeRecord,
                    )
                }
            }

            if (m.recent.isNotEmpty()) {
                item {
                    PPRecentCard(m, selectedDate) { selectedDate = it }
                }
            }

            item { PPTips(onChecklist) }
        }
    }

    profileDatePick?.let { raw ->
        PjDatePopup(raw, max = Dates.todayStr(), onDismiss = { profileDatePick = null }) { picked ->
            profileDate = boundedPick(picked, null, Dates.todayStr())
            profileDatePick = null
        }
    }
    recordDatePick?.let { raw ->
        PjDatePopup(raw, min = m.deliveryDate, max = m.todayDate, onDismiss = { recordDatePick = null }) { picked ->
            selectedDate = boundedPick(picked, m.deliveryDate, m.todayDate)
            recordDatePick = null
        }
    }
}

@Composable
private fun PPEmpty(onSettings: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 64.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("🌙", fontSize = 42.sp)
        Spacer(Modifier.height(12.dp))
        Text("还没有孕期档案，月子记录暂时无处可放。", fontSize = 14.sp, color = Pj.c(PP_TEXT_SECOND))
        Spacer(Modifier.height(12.dp))
        Text(
            "去设置里建一份档案 ›",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = Pj.c(PP_PRIMARY),
            modifier = Modifier.clickable(onClick = onSettings),
        )
    }
}

// ─────────────────────────── 倒计时 ───────────────────────────

@Composable
private fun PPHero(m: PPModel, editing: Boolean, onToggleEdit: () -> Unit) {
    val idx = m.dayIndex ?: 1
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(PP_SOFT_GRADIENT)
            .border(1.dp, Pj.c(PP_PRIMARY_100), RoundedCornerShape(16.dp))
            .padding(start = 18.dp, end = 18.dp, top = 18.dp, bottom = 14.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.Bottom) {
                Text("产后第 ", fontSize = 15.sp, color = Pj.c(PP_TEXT_SECOND))
                Text(
                    idx.toString(),
                    fontSize = 30.sp,
                    fontWeight = FontWeight.Bold,
                    color = Pj.c(PP_PRIMARY),
                    lineHeight = 30.sp,
                )
                Text(" 天", fontSize = 15.sp, color = Pj.c(PP_TEXT_SECOND))
            }
            if (idx <= Postpartum.TOTAL_DAYS) {
                Text("还有 ${m.daysLeft ?: 0} 天出月子", fontSize = 13.sp, color = Pj.c(PP_TEXT_HINT))
            } else {
                Text("已满 ${Postpartum.TOTAL_DAYS} 天", fontSize = 13.sp, color = Pj.c(PP_MINT), fontWeight = FontWeight.SemiBold)
            }
        }

        Box(
            Modifier
                .fillMaxWidth()
                .padding(top = 14.dp)
                .height(8.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(Pj.c(0x1FC44680)),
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
            Text("${m.progress}%", fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT), modifier = Modifier.weight(1f))
            Text("${Postpartum.TOTAL_DAYS} 天", fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT))
        }

        Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                (m.deliveryDate ?: "") + " · " + (m.deliveryType ?: "分娩"),
                fontSize = 12.sp,
                color = Pj.c(PP_TEXT_SECOND),
                modifier = Modifier.weight(1f),
            )
            Text(
                if (editing) "收起" else "修改",
                fontSize = 12.sp,
                color = Pj.c(PP_PRIMARY),
                modifier = Modifier.clickable(onClick = onToggleEdit).padding(4.dp),
            )
        }
    }
}

// ─────────────────────────── 分娩信息 ───────────────────────────

@Composable
private fun PPProfileCard(
    date: String,
    type: String,
    editing: Boolean,
    error: String,
    onTypeChange: (String) -> Unit,
    onSave: () -> Unit,
    onPickDate: () -> Unit,
) {
    PPCard {
        Text(
            if (editing) "修改分娩信息" else "先记下宝宝哪天出生",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = Pj.c(PP_TEXT),
        )
        Text(
            "月子从分娩当天算第 1 天，满 42 天出月子。日期只影响倒计时，随时可改。",
            fontSize = 12.sp,
            lineHeight = 19.sp,
            color = Pj.c(PP_TEXT_SECOND),
            modifier = Modifier.padding(top = 6.dp, bottom = 12.dp),
        )

        FieldLabel("分娩日期")
        PpDateBox(date.ifBlank { "选择日期" }, onPickDate)

        Spacer(Modifier.height(14.dp))
        FieldLabel("分娩方式")
        SegRow(DELIVERY_TYPES, type, onTypeChange)

        if (error.isNotBlank()) {
            Text(error, fontSize = 13.sp, color = Pj.c(PP_ERROR), modifier = Modifier.padding(top = 10.dp))
        }

        Box(
            Modifier
                .fillMaxWidth()
                .padding(top = 16.dp)
                .height(44.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(PP_GRADIENT)
                .clickable(onClick = onSave),
            contentAlignment = Alignment.Center,
        ) {
            Text("保存", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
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
    savedTip: String,
    confirmingDelete: Boolean,
    onFormChange: (PPForm) -> Unit,
    onPickDate: () -> Unit,
    onBackToToday: () -> Unit,
    onSave: () -> Unit,
    onDelete: () -> Unit,
) {
    PPCard {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (isToday) "今天的恢复" else "补记 / 修改",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(PP_TEXT),
                modifier = Modifier.weight(1f),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                PpDateBox(selectedDate, onPickDate, compact = true)
                if (!isToday) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "回到今天",
                        fontSize = 12.sp,
                        color = Pj.c(PP_PRIMARY),
                        modifier = Modifier.clickable(onClick = onBackToToday).padding(4.dp),
                    )
                }
            }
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
                Text(tip.first, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_TEXT))
                Text(tip.second, fontSize = 12.sp, lineHeight = 19.sp, color = Pj.c(PP_TEXT_SECOND), modifier = Modifier.padding(top = 3.dp))
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("恶露量")
        SegRow(LOCHIA_AMOUNTS, form.lochiaAmount) { onFormChange(form.copy(lochiaAmount = it)) }

        Spacer(Modifier.height(14.dp))
        FieldLabel("恶露颜色")
        SegRow(LOCHIA_COLORS, form.lochiaColor) { onFormChange(form.copy(lochiaColor = it)) }

        Spacer(Modifier.height(14.dp))
        FieldLabel("伤口疼痛") {
            Text("${form.pain} / 10", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_PRIMARY))
        }
        Slider(
            value = form.pain.toFloat(),
            onValueChange = { onFormChange(form.copy(pain = it.roundToInt().coerceIn(0, 10))) },
            valueRange = 0f..10f,
            steps = 9,
            colors = SliderDefaults.colors(
                thumbColor = Pj.c(PP_PRIMARY),
                activeTrackColor = Pj.c(PP_PRIMARY),
                inactiveTrackColor = Pj.c(0x1FC44680),
            ),
            // 网页端是原生 range，滑块是圆点；M3 默认的竖条滑块在这里看着像根柱子
            thumb = {
                Box(
                    Modifier
                        .size(18.dp)
                        .clip(CircleShape)
                        .background(Pj.c(PP_PRIMARY)),
                )
            },
            modifier = Modifier.fillMaxWidth(),
        )
        Row(Modifier.fillMaxWidth()) {
            Text("不痛", fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT), modifier = Modifier.weight(1f))
            Text("很痛", fontSize = 11.sp, color = Pj.c(PP_TEXT_HINT))
        }

        Spacer(Modifier.height(10.dp))
        FieldLabel("乳房情况")
        SegRow(BREAST_CONDITIONS, form.breast) { onFormChange(form.copy(breast = it)) }

        Spacer(Modifier.height(14.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) {
                FieldLabel("体温（℃）")
                PpInput(form.temp, "36.5") { onFormChange(form.copy(temp = it)) }
            }
            Column(Modifier.weight(1f)) {
                FieldLabel("体重（kg）")
                PpInput(form.weight, "—") { onFormChange(form.copy(weight = it)) }
            }
            Column(Modifier.weight(1f)) {
                FieldLabel("睡眠（小时）")
                PpInput(form.sleep, "—") { onFormChange(form.copy(sleep = it)) }
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("心情")
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MOODS.forEach { (value, emoji) ->
                val active = form.mood == value
                Box(
                    Modifier
                        .weight(1f)
                        .height(40.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (active) Pj.c(PP_PRIMARY_50) else Pj.c(PP_INPUT_BG))
                        .border(
                            1.dp,
                            if (active) Pj.c(PP_PRIMARY) else Pj.c(PP_BORDER_STRONG),
                            RoundedCornerShape(10.dp),
                        )
                        .clickable { onFormChange(form.copy(mood = if (active) 0 else value)) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(emoji, fontSize = 22.sp)
                }
            }
        }

        Spacer(Modifier.height(14.dp))
        FieldLabel("备注")
        PpTextArea(
            value = form.note,
            placeholder = "今天身体感觉、喂奶情况、需要家人帮忙的事…",
            onChange = { onFormChange(form.copy(note = it.take(500))) },
        )

        if (error.isNotBlank()) {
            Text(error, fontSize = 13.sp, color = Pj.c(PP_ERROR), modifier = Modifier.padding(top = 10.dp))
        }

        // 网页端「已保存 …」和按钮同一行、窄屏自动换行；Compose 的 Row 不换行，塞在一起
        // 会把提示挤成竖条（时间都看不见）。这里把提示单独放一行右对齐，信息完整。
        if (savedTip.isNotBlank()) {
            Text(
                savedTip,
                fontSize = 12.sp,
                color = Pj.c(PP_MINT),
                textAlign = TextAlign.End,
                modifier = Modifier.fillMaxWidth().padding(top = 14.dp),
            )
        }
        Row(
            Modifier.fillMaxWidth().padding(top = if (savedTip.isNotBlank()) 8.dp else 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (hasRecord) {
                Text(
                    if (confirmingDelete) "再点一次确认删除" else "删除这天的记录",
                    fontSize = 12.sp,
                    color = if (confirmingDelete) Pj.c(PP_ERROR) else Pj.c(PP_TEXT_HINT),
                    modifier = Modifier.clickable(onClick = onDelete).padding(vertical = 4.dp),
                )
            }
            Spacer(Modifier.weight(1f))
            val label = when {
                hasRecord && isToday -> "更新今天的记录"
                hasRecord -> "保存这天的记录"
                isToday -> "保存今天的记录"
                else -> "补记这天的记录"
            }
            Box(
                Modifier
                    .height(40.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(PP_GRADIENT)
                    .clickable(onClick = onSave)
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color.White,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

// ─────────────────────────── 最近 7 条 ───────────────────────────

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PPRecentCard(m: PPModel, selectedDate: String, onSelect: (String) -> Unit) {
    PPCard {
        Text("最近 7 条 · 点一条可补改", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_TEXT))
        Spacer(Modifier.height(10.dp))
        m.recent.forEachIndexed { i, r ->
            val d = r.data.str("record_date") ?: return@forEachIndexed
            val active = d == selectedDate
            Column(
                Modifier
                    .fillMaxWidth()
                    .then(if (active) Modifier.background(Pj.c(PP_TINT_PINK), RoundedCornerShape(10.dp)) else Modifier)
                    .clickable { onSelect(d) }
                    .padding(horizontal = if (active) 10.dp else 0.dp, vertical = 10.dp),
            ) {
                if (i > 0) {
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .padding(bottom = 10.dp)
                            .height(1.dp)
                            .background(Pj.c(PP_DIVIDER)),
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(d, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_TEXT))
                    Spacer(Modifier.width(8.dp))
                    val idx = Postpartum.dayIndex(m.deliveryDate, d)
                    Text(
                        if (idx != null && idx >= 1) "第 ${idx} 天" else "第 — 天",
                        fontSize = 11.sp,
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
                    )
                }
            }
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
        Text(text, fontSize = 11.sp, color = Pj.c(if (empty) PP_TEXT_HINT else PP_PRIMARY))
    }
}

private fun chipsOf(r: Row): List<String> {
    val arr = ArrayList<String>()
    r.data.str("lochia_amount")?.let { arr += "恶露 $it" }
    r.data.str("lochia_color")?.let { arr += it }
    r.data.num("wound_pain")?.let { arr += "疼痛 ${it.toInt()}/10" }
    r.data.num("body_temperature")?.let { arr += "${fmtNum(it)}℃" }
    r.data.num("weight")?.let { arr += "${fmtNum(it)}kg" }
    r.data.num("sleep_hours")?.let { arr += "睡 ${fmtNum(it)}h" }
    r.data.intOrNull("mood")?.let { mood -> MOODS.firstOrNull { it.first == mood }?.let { arr += it.second } }
    return arr
}

// ─────────────────────────── 底部提醒 ───────────────────────────

@Composable
private fun PPTips(onChecklist: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Pj.c(PP_TINT_CREAM))
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Text("月子里的三个提醒", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(PP_TEXT))
        Spacer(Modifier.height(8.dp))
        listOf(
            "产后 42 天左右做复查，妈妈和宝宝都要去。",
            "恶露突然变多、有臭味，或体温 ≥ 38℃，别等，及时就医。",
            "情绪持续低落超过两周，主动告诉家人和医生，这不是矫情。",
        ).forEach { line ->
            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                Text("•", fontSize = 12.sp, color = Pj.c(PP_TEXT_SECOND), modifier = Modifier.width(12.dp))
                Text(line, fontSize = 12.sp, lineHeight = 19.sp, color = Pj.c(PP_TEXT_SECOND))
            }
        }
        Text(
            "月子清单还没备齐？去看看 ›",
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = Pj.c(PP_PRIMARY),
            modifier = Modifier.padding(top = 10.dp).clickable(onClick = onChecklist),
        )
    }
}

// ─────────────────────────── 基础零件 ───────────────────────────

@Composable
private fun PPCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, Pj.c(PP_BORDER_SOFT)),
    ) {
        Column(Modifier.padding(16.dp), content = content)
    }
}

@Composable
private fun FieldLabel(text: String, trailing: (@Composable () -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, fontSize = 13.sp, color = Pj.c(PP_TEXT_SECOND), modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

@Composable
private fun SegRow(options: List<String>, value: String, onPick: (String) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        options.forEach { option ->
            val active = value == option
            Box(
                Modifier
                    .weight(1f)
                    .height(36.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (active) Pj.c(PP_PRIMARY_50) else Pj.c(PP_INPUT_BG))
                    .border(
                        1.dp,
                        if (active) Pj.c(PP_PRIMARY) else Pj.c(PP_BORDER_STRONG),
                        RoundedCornerShape(10.dp),
                    )
                    .clickable { onPick(if (active) "" else option) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    option,
                    fontSize = 13.sp,
                    color = if (active) Pj.c(PP_PRIMARY) else Pj.c(PP_TEXT_SECOND),
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun PpDateBox(text: String, onClick: () -> Unit, compact: Boolean = false) {
    Box(
        Modifier
            // 网页端 `.pp-input` 是 width:100%（分娩日期那一栏），只有表头的日期切换是自适应宽度
            .then(if (compact) Modifier else Modifier.fillMaxWidth())
            .height(if (compact) 30.dp else 40.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(Pj.c(PP_INPUT_BG))
            .border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(text, fontSize = 12.sp, color = Pj.c(PP_TEXT))
    }
}

@Composable
private fun PpInput(value: String, placeholder: String, onChange: (String) -> Unit) {
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = TextStyle(fontSize = 14.sp, color = Pj.c(PP_TEXT)),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        cursorBrush = SolidColor(Pj.c(PP_PRIMARY)),
        modifier = Modifier.fillMaxWidth(),
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Pj.c(PP_INPUT_BG))
                    .border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(10.dp))
                    .padding(horizontal = 11.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.isEmpty()) Text(placeholder, fontSize = 14.sp, color = Pj.c(PP_TEXT_HINT))
                inner()
            }
        },
    )
}

@Composable
private fun PpTextArea(value: String, placeholder: String, onChange: (String) -> Unit) {
    BasicTextField(
        value = value,
        onValueChange = onChange,
        textStyle = TextStyle(fontSize = 14.sp, color = Pj.c(PP_TEXT), lineHeight = 20.sp),
        cursorBrush = SolidColor(Pj.c(PP_PRIMARY)),
        modifier = Modifier.fillMaxWidth(),
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 84.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Pj.c(PP_INPUT_BG))
                    .border(1.dp, Pj.c(PP_BORDER_STRONG), RoundedCornerShape(10.dp))
                    .padding(horizontal = 11.dp, vertical = 9.dp),
            ) {
                if (value.isEmpty()) Text(placeholder, fontSize = 14.sp, color = Pj.c(PP_TEXT_HINT), lineHeight = 20.sp)
                inner()
            }
        },
    )
}

/** 带上下限的日期选择（网页端 `<input type=date :min :max>` 的等价物，弹窗本体是 Compose 版 `PjDatePopup`） */
private fun boundedPick(picked: String, min: String?, max: String?): String {
    val lo = min ?: ""
    val hi = max ?: ""
    return picked.coerceAtLeast(lo).coerceAtMost(if (hi.isEmpty()) picked else hi)
}

