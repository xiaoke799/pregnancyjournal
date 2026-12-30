package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.LocalCrypto
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.data.SyncStore
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Repository
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.flag
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.jsonArrayOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import org.json.JSONObject

/**
 * 用药 / 补充方案页 —— 对齐 `frontend/src/views/DosePlanView.vue` + `components/dose/DoseTodayCard.vue`。
 *
 * ⚠️ 这两个真源**都没有 `@media`**（第 109 轮核过：DosePlanView 只有 406–644 一段样式，
 * DoseTodayCard 只有 141–294）：手机上看到的就是桌面那套值，不存在「两套真值」。
 * 所以这里所有字号/间距都直接照 CSS 的 px 抄成 sp/dp，不再去找手机档覆盖。
 *
 * 写操作：方案本身走本地 + outbox（`dose_plan` 是 upsert 表）；**打卡走业务接口**
 * （`GET /dose-today` 读、`POST/DELETE /dose-checkins` 写），否则手机上永远看不到家人在网页端
 * 打的卡、撤销还会排出一条服务端必拒的 delete op（见 `data/DoseToday.kt` 文件头）。
 */

// ── 网页端 styles/variables.css 里这一页用到的语义色（亮色取原文，深色由 Pj.c 折算）──
private val InfoInk: Color get() = Pj.c(0xFF17709B)
private val TintBlue: Color get() = Pj.c(0xFFF4F8FF)
private val InfoColor: Color get() = Pj.c(0xFF4FB6E8)
private val SuccessInk: Color get() = Pj.c(0xFF3F7F42)
private val TintMint: Color get() = Pj.c(0xFFF1FAF4)
private val SuccessColor: Color get() = Pj.c(0xFF4EA750)
private val ErrorInk: Color get() = Pj.c(0xFFB32D2D)
private val WarningInk: Color get() = Pj.c(0xFF7D4F0D)
private val TintPink: Color get() = Pj.c(0xFFFFF5FA)
private val BgColor2: Color get() = Pj.c(0xFFF6F1EE)
private val TextPrimary: Color get() = Pj.c(0xFF1F1730)
private val TextSecondary: Color get() = Pj.c(0xFF5C5275)
private val TextHint: Color get() = Pj.c(0xFF6B6480)
private val BorderLine: Color get() = Pj.c(0xFFEFE7EF)
private val BorderStrong: Color get() = Pj.c(0xFFE1D5E3)
private val BorderSoft: Color get() = Pj.c(0xFFF6F0F6)

private val WEEKDAYS = listOf(
    1 to "一", 2 to "二", 3 to "三", 4 to "四", 5 to "五", 6 to "六", 7 to "日",
)

/** 常用模板：用户主要就是怕忘了优甲乐、叶酸这类每天固定要吃的（与 DosePlanView.vue 同一份） */
private data class Preset(
    val name: String,
    val kind: String,
    val dosage: String,
    val times: List<String>,
    val note: String,
)

private val PRESETS = listOf(
    Preset("优甲乐", "medication", "按医嘱", listOf("08:00"), "空腹服用，与钙铁间隔 4 小时"),
    Preset("叶酸", "supplement", "0.4mg", listOf("08:00"), ""),
    Preset("钙片", "supplement", "600mg", listOf("20:00"), ""),
    Preset("铁剂", "supplement", "按医嘱", listOf("12:00"), "与钙片错开服用"),
    Preset("DHA", "supplement", "200mg", listOf("12:00"), ""),
)

private data class PlanForm(
    val perTime: Boolean = false,
    val kind: String = "medication",
    val name: String = "",
    val dosage: String = "",
    val times: List<String> = listOf("08:00"),
    val frequency: String = "daily",
    val weekdays: List<Int> = emptyList(),
    val startDate: String = "",
    val endDate: String = "",
    val startWeek: String = "",
    val endWeek: String = "",
    val note: String = "",
    val enabled: Boolean = true,
) {
    companion object {
        fun fromPlan(d: JSONObject): PlanForm = PlanForm(
            perTime = d.str("checkin_mode") == "per_time",
            kind = d.str("kind") ?: "medication",
            name = d.str("name") ?: "",
            dosage = d.str("dosage") ?: "",
            times = jsonArrayOrNull(d.str("reminder_times"))
                ?.let { arr -> (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() } } }
                ?.ifEmpty { null }
                ?: listOf("08:00"),
            frequency = d.str("frequency") ?: "daily",
            weekdays = jsonArrayOrNull(d.str("weekdays"))
                ?.let { arr -> (0 until arr.length()).mapNotNull { arr.optString(it).toIntOrNull() }.filter { it in 1..7 } }
                ?: emptyList(),
            startDate = d.str("start_date")?.take(10) ?: "",
            endDate = d.str("end_date")?.take(10) ?: "",
            startWeek = d.intOrNull("start_week")?.toString() ?: "",
            endWeek = d.intOrNull("end_week")?.toString() ?: "",
            note = d.str("note") ?: "",
            enabled = if (d.has("is_enabled") && !d.isNull("is_enabled")) d.flag("is_enabled") else true,
        )
    }
}

/**
 * 第 288 轮：用药方案**表单草稿**（meta，密文）。
 *
 * 为什么要有：这一版表单是全 App 最长的一张 —— 类型 / 名称 / 剂量 / 提醒时间（可加多个）/
 * 频率 / 每周指定 / 起止日期 / 起止孕周 / 备注 / 启用开关，一共十几格。用户敲到一半切走、
 * 被系统回收或误杀进程，回来就只剩一张空白表单（原来连「上次在写什么」都看不出来）。
 * 记录页数值弹窗（第 273 轮）与日记正文（第 271 轮）已有同一套机制，这里把它扩到用药。
 *
 * 规矩（与 `metric_draft_v1` 同一套）：
 *  - 键 `dose_form_draft_v1`，值 `LocalCrypto.seal(...)` 密文，AAD = `meta|dose_form_draft_v1|payload`；
 *    用药方案本身就属于加密字段（`name` / `dosage` / `note`），草稿绝不能明文落盘；
 *  - **只在新建态落草稿**（`existing == null`）：编辑已有方案时正本就在库里，草稿只会多一份副本；
 *  - 清草稿的时机只有「保存成功」「用户点『丢弃草稿』」；什么都没填（名称 + 剂量都空）不写草稿，
 *    否则下次打开会弹一条「已恢复」但其实什么都没有的提示条；
 *  - 解不开（换密钥 / 写坏）→ 清 meta + `Log.w`，不把半截乱码填进表单。
 */
private const val DOSE_DRAFT_META = "dose_form_draft_v1"
private const val DOSE_DRAFT_AAD = "meta|dose_form_draft_v1|payload"

private data class DoseDraft(val form: PlanForm, val at: String)

/** 「这份表单其实什么都没写」——名称与剂量都空时不算草稿（时间/开关都有默认值，不能拿它们判） */
private fun DoseDraft.isBlank() = form.name.isBlank() && form.dosage.isBlank()

private fun readDoseDraft(store: SyncStore): DoseDraft? {
    val raw = store.meta(DOSE_DRAFT_META) ?: return null
    val plain = LocalCrypto.open(DOSE_DRAFT_AAD, raw) ?: run {
        store.setMeta(DOSE_DRAFT_META, null)
        android.util.Log.w("PjDose", "用药方案草稿解不开（可能换过密钥），已丢弃并置空")
        return null
    }
    val o = runCatching { JSONObject(plain) }.getOrNull() ?: return null
    val times = o.optJSONArray("times")
        ?.let { arr -> (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() } } }
        ?.ifEmpty { null }
        ?: listOf("08:00")
    val weekdays = o.optJSONArray("weekdays")
        ?.let { arr -> (0 until arr.length()).mapNotNull { arr.optString(it).toIntOrNull() }.filter { it in 1..7 } }
        ?: emptyList()
    val form = PlanForm(
        kind = o.optString("kind").ifBlank { "medication" },
        name = o.optString("name"),
        dosage = o.optString("dosage"),
        times = times,
        perTime = o.optBoolean("perTime"),
        frequency = o.optString("frequency").ifBlank { "daily" },
        weekdays = weekdays,
        startDate = o.optString("startDate"),
        endDate = o.optString("endDate"),
        startWeek = o.optString("startWeek"),
        endWeek = o.optString("endWeek"),
        note = o.optString("note"),
        enabled = o.optBoolean("enabled", true),
    )
    val draft = DoseDraft(form, o.optString("at").ifBlank { "刚刚" })
    return if (draft.isBlank()) null else draft
}

private fun writeDoseDraft(store: SyncStore, form: PlanForm, at: String): Boolean {
    val o = JSONObject()
        .put("kind", form.kind)
        .put("name", form.name)
        .put("dosage", form.dosage)
        .put("times", org.json.JSONArray(form.times))
        .put("perTime", form.perTime)
        .put("frequency", form.frequency)
        .put("weekdays", org.json.JSONArray(form.weekdays))
        .put("startDate", form.startDate)
        .put("endDate", form.endDate)
        .put("startWeek", form.startWeek)
        .put("endWeek", form.endWeek)
        .put("note", form.note)
        .put("enabled", form.enabled)
        .put("at", at)
    val sealed = LocalCrypto.seal(DOSE_DRAFT_AAD, o.toString()) ?: return false
    store.setMeta(DOSE_DRAFT_META, sealed)
    return true
}

@Composable
fun DosePlanScreen(app: AppContainer, onBack: () -> Unit, onSettings: () -> Unit) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val today = rememberDoseDay()
    val plans = remember(version) { app.repo.dosePlansAll() }
    val due = remember(version, today) { app.repo.doseDueOn(today) }
    val takenState = rememberDoseTaken(app, today)
    val taken = takenState.state.value
    val doseBusy = takenState.busy.value
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var editing by remember { mutableStateOf<Editing?>(null) }
    var deleting by remember { mutableStateOf<Row?>(null) }

    Column(Modifier.fillMaxSize()) {
        BackTopBar("用药 / 补充", onBack)

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            // .dose-plan-view{padding:16px}；底部 80px 是网页端给 tabbar 让的位
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp),
        ) {
            item { Spacer(Modifier.height(10.dp)) }

            item {
                DoseTodayCard(
                    app = app, today = today, handle = takenState,
                    items = due,
                    taken = taken,
                    busyIds = doseBusy,
                    timesOf = { app.repo.planTimes(it.data) },
                    onToggle = { plan ->
                        toggleDoseOptimistic(app, takenState, plan.id, today, ctx, scope)
                    },
                    onRetry = { takenState.retry() },
                    emptyText = "今天没有按医嘱要服的药品 / 补充剂",
                )
                Spacer(Modifier.height(16.dp))               // .dose-card{margin-bottom:16px}
            }

            item {
                PlansCard(
                    plans = plans,
                    repo = app.repo,
                    onAdd = { editing = Editing(null) },
                    onEdit = { editing = Editing(it) },
                    onDelete = { deleting = it },
                    onToggleEnabled = { plan, checked ->
                        val d = plan.data
                        runCatching {
                            app.repo.saveDosePlan(
                                id = plan.id,
                                kind = d.str("kind") ?: "medication",
                                name = d.str("name") ?: "",
                                dosage = d.str("dosage") ?: "",
                                reminderTimes = app.repo.planTimes(d),
                                frequency = d.str("frequency") ?: "daily",
                                weekdays = app.repo.planWeekdays(d),
                                startDate = d.str("start_date")?.take(10),
                                endDate = d.str("end_date")?.take(10),
                                startWeek = d.intOrNull("start_week"),
                                endWeek = d.intOrNull("end_week"),
                                note = d.str("note") ?: "",
                                enabled = checked,
                            )
                        }.onFailure {
                            android.widget.Toast.makeText(ctx, it.message ?: "操作失败", android.widget.Toast.LENGTH_SHORT).show()
                        }
                    },
                )
            }

            item { IntroBar() }
            item { FootTip(onSettings) }
            item { Spacer(Modifier.height(80.dp)) }          // 网页端 <div style="height:80px">
        }
    }

    editing?.let { target ->
        PlanEditDialog(
            app = app,
            existing = target.row,
            doseState = taken,
            onDismiss = { editing = null },
            onSaved = { wasEdit ->
                editing = null
                android.widget.Toast.makeText(
                    ctx,
                    if (wasEdit) "已更新" else "已添加",
                    android.widget.Toast.LENGTH_SHORT,
                ).show()
            },
        )
    }

    deleting?.let { plan ->
        val name = plan.data.str("name") ?: "这个方案"
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("删除「$name」？") },
            text = { Text("它的打卡记录也会一起删除。") },
            confirmButton = {
                TextButton(onClick = {
                    deleting = null
                    runCatching { app.repo.deleteDosePlan(plan.id) }
                        .onSuccess {
                            android.widget.Toast.makeText(ctx, "已删除", android.widget.Toast.LENGTH_SHORT).show()
                        }
                        .onFailure {
                            android.widget.Toast.makeText(ctx, it.message ?: "删除失败", android.widget.Toast.LENGTH_LONG).show()
                        }
                }) { Text("删除", color = ErrorInk) }
            },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("取消") } },
        )
    }
}

private data class Editing(val row: Row?)

/** 网页端 `.dp-intro`：淡蓝底 + **只有左边** 3px 蓝线（没有整圈边框），radius 12，padding 10/14，行距 2 */
@Composable
private fun IntroBar() {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = TintBlue,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(
                Modifier
                    .width(3.dp)
                    .fillMaxHeight()
                    .background(InfoColor)
            )
            Column(Modifier.padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 14.dp)) {
                Text(
                    "按医嘱提醒 · 打卡记今天",
                    fontSize = 13.5.sp,
                    lineHeight = 21.6.sp,          // 实测 lh 21.6（1.6 倍行高），不是 19
                    fontWeight = FontWeight.Bold,
                    color = InfoInk,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    "一天服用多次，请编辑方案选择「分次打卡」。按天打卡的多个时间只用于重复提醒。",
                    fontSize = 12.5.sp,
                    lineHeight = 20.sp,            // 实测 lh 20（旧值 19 让整条矮 2.6）
                    color = TextSecondary,
                )
            }
        }
    }
}

/**
 * 网页端 `.dose-card` / `.dp-section`：padding 16/18、1px 边框 + shadow-sm。
 *
 * 圆角取 `var(--radius-lg)`：桌面 16、**手机档（≤768）被 global.css 改成 14** ——
 * 430 宽实测 `br:14px`（`r205-w-dose.txt` doseCard/section），所以这里跟 14。
 */
@Composable
private fun CardShell(content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, BorderSoft),
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 16.dp), content = content)
    }
}

/** 首页和方案页共用同一份服务端时段；旧 NAS 仍使用按天打卡。 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
internal fun DoseTodayCard(
    app: AppContainer,
    today: String,
    handle: DoseTakenHandle,
    items: List<Row>,
    taken: DoseTakenState,
    busyIds: Set<String>,
    timesOf: (Row) -> List<String>,
    onToggle: (Row) -> Unit,
    onRetry: () -> Unit,
    emptyText: String,
    manageAction: (@Composable () -> Unit)? = null,
) {
    val remote = taken.day?.byPlan.orEmpty()
    val shown = if (taken.day?.supportsSlots == true && taken.error.isBlank()) {
        remote.values.map { it.row } + items.filter { it.serverUpdatedAt == null && it.id !in remote }
    } else items
    val total = shown.sumOf { plan -> remote[plan.id]?.slots?.size ?:
        if (plan.data.str("checkin_mode") == "per_time") timesOf(plan).size else 1 }
    val takenCount = shown.sumOf { plan ->
        val details = remote[plan.id]
        if (details != null && details.row.data.str("checkin_mode") == "per_time") details.slots.count { it.recordId != null }
        else if (plan.id in taken.ids) 1 else 0
    }
    var history by remember(taken.profileId, today) { mutableStateOf(false) }
    if (history) DoseHistoryDialog(app, taken.profileId) { history = false }
    CardShell {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // 第 253 轮（上游第 51 点）：emoji 不进读屏，标题自己是一条 heading
            Text(
                "💊",
                fontSize = 16.sp,
                lineHeight = 20.8.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
            Text(
                "今日用药",
                fontSize = 16.sp,
                lineHeight = 20.8.sp,              // 实测 h3 lh 20.8（旧值 22 把卡头顶高 1.2）
                fontWeight = FontWeight.Bold,
                color = TextPrimary,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            if (taken.day?.supportsSlots == true) {
                TextButton(onClick = { history = true }, enabled = busyIds.isEmpty()) { Text("服用记录", fontSize = 13.sp) }
            }
            manageAction?.let {
                Spacer(Modifier.width(12.dp))
                it()
            }
        }

        // ---- 三态（上游第 44–46 点）：加载中 / 失败可重试 / 空态 ----
        if (taken.loading) {
            Text(
                "正在读取今日用药…",
                fontSize = 12.5.sp,
                lineHeight = 18.sp,
                color = TextHint,
                modifier = Modifier
                    .padding(top = 8.dp)
                    .semantics {
                        liveRegion = LiveRegionMode.Polite
                        contentDescription = "正在读取今日用药"
                    },
            )
        }
        if (taken.error.isNotBlank()) {
            // 第 301 轮：收编到统一 `FailLine`（与首页看板 / 统计 / 相册 / 饮食 / 清单同一套三档模板）。
            // 原来是一句自绘红字「没读到 NAS 上的今日用药（<原文>），下面按最近一次结果显示」——
            // 断网和 NAS 5xx 说的是同一句话，用户分不出「等一会儿」还是「去查 NAS」。
            // 失败时**不隐藏本地这份**这个口径不变：错误行只说明「下面这份是缓存」。
            FailLine(
                kind = taken.fail?.failKind(),
                subject = "今日用药",
                detail = taken.error,
                onRetry = onRetry,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp)
                    .background(Pj.c(0xFFFDF2F2), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
            )
        }

        if (total > 0 && taken.error.isBlank() && !taken.loading) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { DoseBar(fraction = takenCount.toFloat() / total, taken = takenCount, total = total) }
                Text("已记 $takenCount/$total 次", color = RecPrimary, fontSize = 13.sp,
                    modifier = Modifier.padding(start = 10.dp).semantics { liveRegion = LiveRegionMode.Polite })
            }
            Spacer(Modifier.height(12.dp))
        }

        if (shown.isEmpty()) {
            if (taken.loading || taken.error.isNotBlank()) return@CardShell   // 空列表 + 正在读 / 读失败：别谎称「今天没有」
            // .dose-empty{padding:4px 0 2px;font-size:13px}
            Text(
                emptyText,
                fontSize = 13.sp,
                lineHeight = 19.sp,
                color = TextHint,
                modifier = Modifier.padding(top = 4.dp, bottom = 2.dp),
            )
            return@CardShell
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {   // margin-bottom:8px
            shown.forEach { plan ->
                val detail = remote[plan.id]
                if (detail != null && (detail.row.data.str("checkin_mode") == "per_time" ||
                        (taken.error.isBlank() && (plan.id in taken.ids) == (detail.slots.first().recordId != null)))) {
                    androidx.compose.runtime.key(taken.profileId, today, plan.id) {
                        DoseSlotGroup(app, today, detail, handle, onDaily = { onToggle(plan) })
                    }
                } else if (plan.data.str("checkin_mode") == "per_time") {
                    Text("${plan.data.str("name").orEmpty()} · ${timesOf(plan).joinToString("、")}\n连接新版 NAS 并同步方案后可分次打卡", color = TextSecondary, fontSize = 13.sp)
                } else {
                    DoseRow(plan = plan, times = timesOf(plan), taken = plan.id in taken.ids,
                        busy = taken.loading || plan.id in busyIds, onToggle = { onToggle(plan) })
                }
            }
        }
    }
}

/** 网页端 `.dose-bar` 6px + 渐变填充（gradient-primary 三段） */
@Composable
private fun DoseBar(fraction: Float, taken: Int, total: Int) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(6.dp)
            .background(BorderSoft, CircleShape)
            // 第 253 轮（上游第 51 点）：进度条要有 progressbar 语义，读屏能报「已完成 1/2」
            .semantics {
                contentDescription = "今日用药与补充完成进度"
                progressBarRangeInfo = ProgressBarRangeInfo(fraction.coerceIn(0f, 1f), 0f..1f, total)
                stateDescription = "已完成 $taken / $total 次"
            },
    ) {
        if (fraction > 0f) {
            Box(
                Modifier
                    .fillMaxWidth(fraction.coerceIn(0f, 1f))
                    .fillMaxHeight()
                    .background(
                        Brush.linearGradient(
                            listOf(Pj.c(0xFFFFB6CF), Pj.c(0xFFF48CB0), Pj.c(0xFFC44680))
                        ),
                        CircleShape,
                    )
                    .clearAndSetSemantics {},
            )
        }
    }
}

/** 网页端 `.dose-item`：左边 3px 类型色、10px 间距、20px 勾选框、右侧「待服 / 已打卡」 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun DoseRow(
    plan: Row,
    times: List<String>,
    taken: Boolean,
    busy: Boolean,
    onToggle: () -> Unit,
) {
    val d = plan.data
    val kind = d.str("kind") ?: KIND_MEDICATION
    val accent = when (kind) {
        KIND_MEDICATION -> InfoColor
        KIND_SUPPLEMENT -> SuccessColor
        else -> BorderStrong
    }
    val name = d.str("name") ?: "未命名"
    val dosage = d.str("dosage")
    val schedule = doseScheduleText(times, d.str("frequency"), weekdaysOf(d), d.str("note"))
    val aria = doseItemAriaLabel(kind, name, dosage, schedule, taken, busy)

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (taken) TintMint else MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, BorderLine),
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(
                enabled = !busy,
                onClickLabel = if (taken) "撤销这一项的打卡" else "给这一项打卡",
                role = Role.Button,
                onClick = onToggle,
            )
            // 第 253 轮（上游第 50 点）：整行一条读屏串，状态用 stateDescription 单独说
            .semantics {
                contentDescription = aria
                stateDescription = when {
                    busy -> "正在处理"
                    taken -> "已打卡"
                    else -> "待服"
                }
            },
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(
                Modifier
                    .width(3.dp)
                    .fillMaxHeight()
                    .background(accent)
                    .clearAndSetSemantics {},
            )
            Row(
                Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.Top,
            ) {
                DoseCheckBox(taken)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        KindBadge(kind, hPad = 6.dp, vPad = 1.dp)
                        Text(
                            name,
                            fontSize = 14.5.sp,
                            lineHeight = 21.sp,        // 实测 .dose-name 行盒 21（旧值 20）
                            fontWeight = FontWeight.SemiBold,
                            color = TextPrimary,
                        )
                        dosage?.takeIf { it.isNotBlank() }?.let {
                            Text(
                                it,
                                fontSize = 13.sp,
                                lineHeight = 19.sp,
                                fontWeight = FontWeight.Medium,
                                color = TextSecondary,
                            )
                        }
                    }
                    Spacer(Modifier.height(2.dp))              // .dose-sub{margin-top:2px;line-height:1.5}
                    Text(
                        schedule,
                        fontSize = 12.5.sp,
                        lineHeight = 18.75.sp,
                        color = TextHint,
                    )
                }
                Spacer(Modifier.width(10.dp))
                Text(
                    when {
                        busy -> "处理中…"                    // 上游第 50 点：在途时明确说在做什么
                        taken -> "已打卡"
                        else -> "待服"
                    },
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (taken) SuccessInk else WarningInk,
                )
            }
        }
    }
}

/** 一行方案里的星期（脏数据在这里就被收干净；payload 里可能是数组，也可能是 JSON 字符串） */
private fun weekdaysOf(d: org.json.JSONObject): List<Int> {
    val arr = d.optJSONArray("weekdays")
        ?: jsonArrayOrNull(d.str("weekdays"))
        ?: return emptyList()
    val out = ArrayList<Int>()
    for (i in 0 until arr.length()) {
        val v = arr.optString(i, "").trim().toIntOrNull() ?: arr.optInt(i, 0)
        if (v in 1..7) out.add(v)
    }
    return normalizeWeekdays(out)
}

/** 网页端 `.dose-box`：20×20、2px 实边、radius 6；打卡后绿底白勾（不是灰底） */
@Composable
private fun DoseCheckBox(taken: Boolean) {
    Box(
        Modifier
            .padding(top = 1.dp)
            .size(20.dp)
            .background(if (taken) SuccessColor else Color.Transparent, RoundedCornerShape(6.dp))
            .border(2.dp, if (taken) SuccessColor else BorderStrong, RoundedCornerShape(6.dp)),
        contentAlignment = Alignment.Center,
    ) {
        if (taken) {
            Text("✓", fontSize = 11.sp, lineHeight = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
        }
    }
}

/** 「我的方案」整块：一个卡片里装标题 + 空态 + 方案卡（网页端 .dp-section 包着 .dp-card） */
@Composable
private fun PlansCard(
    plans: List<Row>,
    repo: Repository,
    onAdd: () -> Unit,
    onEdit: (Row) -> Unit,
    onDelete: (Row) -> Unit,
    onToggleEnabled: (Row, Boolean) -> Unit,
) {
    CardShell {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "我的方案",
                fontSize = 16.sp,
                lineHeight = 20.8.sp,                  // 实测 .dp-section-head h3 lh 20.8
                fontWeight = FontWeight.Bold,
                color = TextPrimary,
            )
            Spacer(Modifier.weight(1f))
            AddButton(onAdd)
        }
        Spacer(Modifier.height(12.dp))                       // .dp-section-head{margin-bottom:12px}

        if (plans.isEmpty()) {
            Text(
                "还没有方案。把医生交代的吃法配进来，到点就会提醒。",
                fontSize = 13.sp,
                lineHeight = 19.sp,
                color = TextHint,
                modifier = Modifier.padding(vertical = 8.dp),
            )
            return@CardShell
        }

        plans.forEachIndexed { index, plan ->
            PlanCard(
                plan = plan,
                repo = repo,
                onEdit = { onEdit(plan) },
                onDelete = { onDelete(plan) },
                onToggleEnabled = { onToggleEnabled(plan, it) },
            )
            if (index != plans.lastIndex) Spacer(Modifier.height(10.dp))   // .dp-card{margin-bottom:10px}
        }
    }
}

/** 网页端 `.dp-add-btn`：1px 主色描边、卡片底、12.5/600、padding 5/12、全圆角；手机档 `button{min-height:40px}` */
@Composable
private fun AddButton(onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Box(
            Modifier
                .heightIn(min = 40.dp)                 // 实测 addBtn h=40
                .padding(horizontal = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                "+ 添加",
                fontSize = 12.5.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

/** 网页端 `.dp-card`：radius 12、padding 12/14、1px 边框；停用时整卡 opacity .6 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun PlanCard(
    plan: Row,
    repo: Repository,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onToggleEnabled: (Boolean) -> Unit,
) {
    val d = plan.data
    val kind = d.str("kind") ?: "medication"
    val enabled = if (d.has("is_enabled") && !d.isNull("is_enabled")) d.flag("is_enabled") else true
    val times = repo.planTimes(d)
    val weekdays = repo.planWeekdays(d)

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, BorderLine),
        // `.dp-card.disabled{opacity:.6}`：整卡变淡，而不只是名字变灰
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.6f),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                KindBadge(kind, hPad = 7.dp, vPad = 2.dp, lineHeight = 18.4f)
                Spacer(Modifier.width(8.dp))
                Text(
                    d.str("name") ?: "未命名",
                    fontSize = 14.5.sp,
                    lineHeight = 23.2.sp,              // 实测 .dp-name lh 23.2（继承 1.6 倍）
                    fontWeight = FontWeight.SemiBold,
                    color = TextPrimary,
                )
                d.str("dosage")?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.width(8.dp))
                    Text(it, fontSize = 12.5.sp, lineHeight = 20.sp, color = TextSecondary)
                }
                Spacer(Modifier.weight(1f))
                // 网页端方案卡里是 naive-ui small 开关：**轨道 32×18、滑块 14、圆角 9**
                // （430 宽实测`.n-switch`/`.n-switch__rail`）。M3 Switch 既大 52×32，
                // 又带 48dp 最小触摸区——会把这一行撑高 16dp，所以这里自绘。
                PjSwitch(checked = enabled, width = 32.dp, height = 18.dp, onChange = onToggleEnabled)
            }

            Spacer(Modifier.height(6.dp))                    // .dp-card-meta{margin-top:6px}
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                MetaText(if (d.str("checkin_mode") == "per_time") "分 ${times.size} 次打卡" else "按天打卡")
                MetaText(times.joinToString(" · ").ifBlank { "08:00" })
                MetaText("🔁 ${freqText(d.str("frequency"), weekdays)}")
                rangeText(d)?.let { MetaText("📅 $it") }
            }
            d.str("note")?.takeIf { it.isNotBlank() }?.let {
                Spacer(Modifier.height(4.dp))
                Text(it, fontSize = 12.5.sp, lineHeight = 20.sp, color = TextSecondary)
            }

            Spacer(Modifier.height(8.dp))                    // .dp-card-actions{margin-top:8px}
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Spacer(Modifier.weight(1f))
                PlainAction("编辑", MaterialTheme.colorScheme.primary, onEdit)
                PlainAction("删除", ErrorInk, onDelete)
            }
        }
    }
}

@Composable
private fun MetaText(text: String) {
    Text(text, fontSize = 12.5.sp, lineHeight = 20.sp, color = TextHint)
}

/**
 * 网页端 `.dp-act`：无边框、无底色，12.5/600 的纯文字按钮（不是 Material TextButton）。
 * 手机档 `button{min-height:40px}` 把这一行撑到 **40**（实测 act1 25×40），文字垂直居中。
 */
@Composable
private fun PlainAction(label: String, color: Color, onClick: () -> Unit) {
    Box(
        Modifier
            .heightIn(min = 40.dp)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = 12.5.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.SemiBold,
            color = color,
        )
    }
}

@Composable
private fun KindBadge(
    kind: String,
    hPad: androidx.compose.ui.unit.Dp,
    vPad: androidx.compose.ui.unit.Dp,
    // `.dose-kind` 行盒 16（高 18）/ `.dp-kind` 行盒 18.4（高 22.4）—— 同一个组件两处真值不同
    lineHeight: Float = 16f,
) {
    // 第 253 轮（上游第 35 点）：未知种类显示「其它」+ 中性色，不再一律冒充「药品」
    val label = kindLabel(kind)
    val (bg, ink) = when (kind) {
        KIND_MEDICATION -> TintBlue to InfoInk
        KIND_SUPPLEMENT -> TintMint to SuccessInk
        else -> BorderSoft to TextSecondary
    }
    Surface(shape = RoundedCornerShape(4.dp), color = bg) {
        Text(
            label,
            fontSize = 12.sp,                 // 上游第 54 点：徽章字号 12px
            lineHeight = lineHeight.sp,
            fontWeight = FontWeight.SemiBold,
            color = ink,
            modifier = Modifier.padding(horizontal = hPad, vertical = vPad),
        )
    }
}

/** 网页端 `.dp-foot-tip` + `router-link`：「去设置 ›」是行内主色链接 */
@Composable
private fun FootTip(onSettings: () -> Unit) {
    val primary = MaterialTheme.colorScheme.primary
    val text = buildAnnotatedString {
        append("提醒推送需要在「设置 → 消息推送」里配好渠道；每个渠道可单独开关「用药/补充提醒」。")
        withLink(
            LinkAnnotation.Clickable(
                tag = "settings",
                linkInteractionListener = { onSettings() },
            )
        ) {
            pushStyle(SpanStyle(color = primary, fontWeight = FontWeight.SemiBold))
            append("去设置 ›")
            pop()
        }
    }
    Text(
        text,
        fontSize = 12.5.sp,
        lineHeight = 20.sp,
        color = TextHint,
        modifier = Modifier.padding(top = 12.dp),
    )
}

/**
 * 网页端 naive-ui 开关的自绘等价物（`.n-switch__rail` + `.n-switch__button`）。
 *
 * 为什么不用 M3 `Switch`：①M3 轨道 52×32，网页 small 档只有 32×18、medium 40×22；
 * ②M3 会给控件强加 48dp 最小触摸区，放在方案卡头里会把整行从 18 撑到 48，
 * 直接让每张方案卡高 16dp（第 205 轮实测 144dp vs 网页 123.2dp 的根因）。
 * 颜色：轨道开=主色、关=`#E1D5E3`，滑块白；圆角=高度一半，滑块=高度-4、两端各留 2。
 */
@Composable
private fun PjSwitch(
    checked: Boolean,
    width: androidx.compose.ui.unit.Dp,
    height: androidx.compose.ui.unit.Dp,
    onChange: (Boolean) -> Unit,
) {
    Box(
        Modifier
            .width(width)
            .height(height)
            .background(
                if (checked) MaterialTheme.colorScheme.primary else BorderStrong,
                RoundedCornerShape(height / 2),
            )
            .clickable { onChange(!checked) },
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .padding(horizontal = 2.dp),
            contentAlignment = if (checked) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
            Box(
                Modifier
                    .size(height - 4.dp)
                    .background(Color.White, CircleShape)
            )
        }
    }
}

/**
 * 用药 / 营养补充的展示文案与读屏文案 —— 第 253 轮跟上游 `frontend/src/utils/dose.ts`（P3-115 第 35–41 点）。
 *
 * 这几条纯函数是「同一字面量只留一处」的落点：卡片副标题、方案卡 meta、读屏串都从它们取。
 * 与网页端的差异只允许在「安卓没有的东西」上（比如网页端的 `kind_label` 由接口返回，App 直接按 kind 算）。
 */
internal val KIND_MEDICATION = "medication"
internal val KIND_SUPPLEMENT = "supplement"

private val WEEKDAY_NAMES = arrayOf("", "一", "二", "三", "四", "五", "六", "日")

/** 只接受 1~7 的整数（周一=1…周日=7），去重并按周一到周日排序；脏数据一律丢 */
internal fun normalizeWeekdays(days: List<Int>): List<Int> =
    days.filter { it in 1..7 }.distinct().sorted()

/** 「周一、周三、周五」；空 / 非法返回空串（由调用方决定回退文案） */
internal fun weekdaysLabel(days: List<Int>): String =
    normalizeWeekdays(days).joinToString("、") { "周" + WEEKDAY_NAMES[it] }

/** 未知种类不再冒充「营养补充」，与后端 `KIND_LABEL[kind] || '其它'` 同口径 */
internal fun kindLabel(kind: String?): String = when (kind) {
    KIND_MEDICATION -> "药品"
    KIND_SUPPLEMENT -> "营养补充"
    else -> "其它"
}

/** 频率文案：未知频率显示「按医嘱」，不再把脏数据说成每天服药；空频率仍按每天 */
private fun freqLabel(freq: String?): String {
    val key = freq?.trim().orEmpty()
    return when {
        key.isEmpty() || key == "daily" -> "每天"
        key == "interval2" -> "隔天"
        key == "weekdays" -> "每周指定"
        else -> "按医嘱"
    }
}

/** 带星期口径的频率文案：每周指定 →「每周一、周三」，缺星期回退「每周指定」 */
internal fun frequencyLabel(freq: String?, weekdays: List<Int>): String {
    if (freq?.trim() == "weekdays") {
        val days = weekdaysLabel(weekdays)
        return if (days.isEmpty()) "每周指定" else "每$days"
    }
    return freqLabel(freq)
}

/**
 * 今日卡副标题：提醒时间 · 频率（非每天才写）· 备注。
 * 空提醒时间显示「未设置提醒时间」，不再伪造 08:00、也不留孤立的间隔点。
 */
internal fun doseScheduleText(
    times: List<String>,
    freq: String?,
    weekdays: List<Int>,
    note: String?,
): String {
    val parts = ArrayList<String>()
    val cleanTimes = times.map { it.trim() }.filter { it.isNotEmpty() }
    parts += if (cleanTimes.isEmpty()) "未设置提醒时间" else cleanTimes.joinToString(" · ")
    val key = freq?.trim().orEmpty()
    if (key.isNotEmpty() && key != "daily") parts += frequencyLabel(key, weekdays)
    note?.trim()?.takeIf { it.isNotEmpty() }?.let { parts += it }
    return parts.joinToString(" · ")
}

/**
 * 打卡行读屏串：不能只有药名三个字，要带种类、剂量、日程与当前动作。
 * 例：「药品 优甲乐 50μg，08:00，待服，点击打卡」。
 */
internal fun doseItemAriaLabel(
    kind: String?,
    name: String,
    dosage: String?,
    schedule: String,
    taken: Boolean,
    busy: Boolean,
): String {
    val n = name.trim().ifEmpty { "未命名" }
    val d = dosage?.trim().orEmpty()
    val action = when {
        busy -> "正在处理"
        taken -> "已打卡，点击撤销"
        else -> "待服，点击打卡"
    }
    return "${kindLabel(kind)} $n${if (d.isEmpty()) "" else " $d"}，$schedule，$action"
}

/** 旧调用点用的「频率 + 星期」合成文案（方案卡 meta 行） */
private fun freqText(freq: String?, weekdays: List<Int>): String = frequencyLabel(freq, weekdays)

private fun rangeText(d: JSONObject): String? {
    val parts = ArrayList<String>()
    val start = d.str("start_date")?.take(10)
    val end = d.str("end_date")?.take(10)
    if (start != null || end != null) {
        parts += "${start ?: "起"} ~ ${end ?: "长期"}"
    }
    val sw = d.intOrNull("start_week")
    val ew = d.intOrNull("end_week")
    if (sw != null || ew != null) {
        parts += "孕 ${sw?.toString() ?: ""}-${ew?.toString() ?: ""} 周"
    }
    return parts.joinToString(" · ").ifBlank { null }
}

/**
 * 新增 / 编辑表单：字段、校验、常用模板与网页端 DosePlanView 一致。
 *
 * 输入框按网页端 `.dp-input`（padding 8/10、字号 14、radius 8、1px #e1d5e3）自绘成 36dp 高，
 * 不用 OutlinedTextField —— 后者光容器就 56dp，整张表单会比网页端高出一大截。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PlanEditDialog(
    app: AppContainer,
    existing: Row?,
    doseState: DoseTakenState,
    onDismiss: () -> Unit,
    onSaved: (Boolean) -> Unit,
) {
    val repo = app.repo
    // 第 288 轮：新建态先看有没有上次没保存的草稿（编辑态不读：正本就在库里）
    val restored = remember { if (existing == null) readDoseDraft(app.store) else null }
    var form by remember {
        mutableStateOf(restored?.form ?: existing?.let { PlanForm.fromPlan(it.data) } ?: PlanForm())
    }
    var draftAt by remember { mutableStateOf(restored?.at) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var timeTarget by remember { mutableStateOf<Int?>(null) }
    var dateTarget by remember { mutableStateOf<DateField?>(null) }

    // 第 288 轮：新建态逐次落草稿（密文 meta）。名称与剂量都空时清掉 —— 空表单不是草稿。
    // `at` 沿用恢复出来的那个时间，避免用户每敲一个字就把「上次自动存」的时间刷新掉。
    LaunchedEffect(form) {
        if (existing != null) return@LaunchedEffect
        if (form.name.isBlank() && form.dosage.isBlank()) {
            app.store.setMeta(DOSE_DRAFT_META, null)
        } else {
            val at = draftAt ?: ServerClock.hms(app.store, System.currentTimeMillis())
            writeDoseDraft(app.store, form, at)
        }
    }

    fun fail(msg: String) {
        error = msg
    }

    Dialog(
        onDismissRequest = { if (!saving) onDismiss() },
        // targetSdk 35 起系统强制 edge-to-edge：Dialog 默认 decorFitsSystemWindows=true，
        // 窗口会画到状态栏/手势条底下，而 Compose 拿到的 inset 是 0 —— 表现就是
        // 「保存」按钮被贴到屏幕最底、只剩一条边。关掉它，下面的 padding 才真正生效。
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            // 全屏 Dialog 拿到的窗口高度是「整屏」但位置在状态栏之下：
            // 不自己留出状态栏/导航栏/输入法的高度，底部的「取消 / 保存」会被切掉一截。
            Column(
                Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .imePadding(),
            ) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 4.dp, top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        // 网页 n-modal title：18px / 行高 28.8 / 600（430 宽弹窗标题真值）
                        if (existing == null) "添加方案" else "编辑方案",
                        fontSize = 18.sp,
                        lineHeight = 28.8.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = TextPrimary,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = { if (!saving) onDismiss() }) {
                        Icon(Icons.Outlined.Close, contentDescription = "关闭")
                    }
                }

                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),   // .dp-form{gap:14px}
                ) {
                    // 第 288 轮：草稿恢复提示条（48dp，与记录页数值弹窗同款文案/配色）
                    draftAt?.let { at ->
                        item {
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
                                    color = TextSecondary,
                                    modifier = Modifier.weight(1f),
                                )
                                Box(
                                    Modifier
                                        .height(48.dp)
                                        .clickable {
                                            app.store.setMeta(DOSE_DRAFT_META, null)
                                            form = PlanForm()
                                            draftAt = null
                                        }
                                        .padding(horizontal = 10.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text("丢弃草稿", fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                    }
                    item {
                        FieldLabel("类型")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SegButton("💊 药品", form.kind == "medication", Modifier.weight(1f)) { form = form.copy(kind = "medication") }
                            SegButton("🥛 营养补充", form.kind == "supplement", Modifier.weight(1f)) { form = form.copy(kind = "supplement") }
                        }
                    }

                    if (existing == null) {
                        item {
                            FieldLabel("常用模板（可选）")
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                PRESETS.forEach { t ->
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = BgColor2,
                                        border = BorderStroke(1.dp, BorderLine),
                                        modifier = Modifier.clickable {
                                            form = form.copy(
                                                kind = t.kind,
                                                name = t.name,
                                                dosage = t.dosage,
                                                times = t.times,
                                                note = t.note,
                                            )
                                        },
                                    ) {
                                        // 实测 tpl 59.5×40（手机档 button min-height 40）
                                        Box(
                                            Modifier
                                                .heightIn(min = 40.dp)
                                                .padding(horizontal = 10.dp),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Text(
                                                t.name,
                                                fontSize = 12.5.sp,
                                                lineHeight = 18.sp,
                                                color = TextSecondary,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        FieldLabel("名称 *")
                        PjInput(
                            value = form.name,
                            onValueChange = { form = form.copy(name = it) },
                            placeholder = "如：优甲乐 / 叶酸",
                            maxLength = 40,
                        )
                    }

                    item {
                        FieldLabel("每次剂量")
                        PjInput(
                            value = form.dosage,
                            onValueChange = { form = form.copy(dosage = it) },
                            placeholder = "如：1 片 / 50μg / 0.4mg",
                            maxLength = 40,
                        )
                    }

                    item {
                        FieldLabel("打卡方式")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SegButton("按天打卡", !form.perTime, Modifier.weight(1f)) { form = form.copy(perTime = false) }
                            SegButton("分次打卡", form.perTime, Modifier.weight(1f)) {
                                if (!form.perTime && form.times.size == 1) timeTarget = form.times.size
                                form = form.copy(perTime = true)
                            }
                        }
                        Text(if (form.perTime) "每个时间分别打卡，其他时段仍会提醒。" else "一天只记一次，多个时间用于重复提醒。",
                            fontSize = 13.sp, color = TextSecondary, modifier = Modifier.padding(vertical = 8.dp))
                        FieldLabel(if (form.perTime) "计划服用时间（最多 6 次）" else "提醒时间点（最多 6 个）")
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {   // .dp-times{gap:6px}
                            form.times.forEachIndexed { i, t ->
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    PjBox(
                                        text = t,
                                        filled = true,
                                        modifier = Modifier.weight(1f),
                                        icon = Icons.Outlined.Schedule,
                                        onClick = { timeTarget = i },
                                    )
                                    if (form.times.size > 1) {
                                        Spacer(Modifier.width(6.dp))   // .dp-time-row{gap:6px}
                                        Box(
                                            // 实测 28×40：宽是 CSS 的 28，高被手机档 min-height:40 撑开
                                            Modifier
                                                .width(48.dp)
                                                .heightIn(min = 40.dp)
                                                .clickable {
                                                    form = form.copy(
                                                        times = form.times.filterIndexed { idx, _ -> idx != i },
                                                    )
                                                },
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Box(
                                                Modifier
                                                    .fillMaxSize()
                                                    .border(1.dp, BorderStrong, RoundedCornerShape(8.dp)),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                Text("×", fontSize = 15.sp, lineHeight = 15.sp, color = ErrorInk)
                                            }
                                        }
                                    }
                                }
                            }
                            if (form.times.size < 6) {
                                // 实测 timeAdd 85.2×40（手机档 min-height 40）
                                Box(
                                    Modifier
                                        .heightIn(min = 40.dp)
                                        .clickable {
                                            timeTarget = form.times.size
                                        },
                                    contentAlignment = Alignment.CenterStart,
                                ) {
                                    Text(
                                        if (form.perTime) "+ 增加一次服用" else "+ 增加提醒",
                                        fontSize = 12.5.sp,
                                        lineHeight = 18.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                    }

                    item {
                        FieldLabel("频率")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SegButton("每天", form.frequency == "daily", Modifier.weight(1f)) { form = form.copy(frequency = "daily") }
                            SegButton("隔天", form.frequency == "interval2", Modifier.weight(1f)) { form = form.copy(frequency = "interval2") }
                            SegButton("每周指定", form.frequency == "weekdays", Modifier.weight(1f)) { form = form.copy(frequency = "weekdays") }
                        }
                    }

                    if (form.frequency == "weekdays") {
                        item {
                            FieldLabel("星期（可多选）")
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {   // .dp-weekdays{gap:6px}
                                WEEKDAYS.forEach { (value, label) ->
                                    val on = value in form.weekdays
                                    Surface(
                                        shape = RoundedCornerShape(8.dp),
                                        color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                                        border = BorderStroke(1.dp, if (on) MaterialTheme.colorScheme.primary else BorderStrong),
                                        modifier = Modifier
                                            // 实测 32×40（CSS 是 32×32，手机档 min-height 抬到 40）
                                            .width(32.dp)
                                            .heightIn(min = 40.dp)
                                            .clickable {
                                                form = form.copy(
                                                    weekdays = if (on) form.weekdays - value else form.weekdays + value,
                                                )
                                            },
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                label,
                                                lineHeight = 20.8.sp, fontSize = 13.sp,
                                                fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                                                color = if (on) MaterialTheme.colorScheme.onPrimary else TextSecondary,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        FieldLabel("起止日期（选填，按医生交代的疗程）")
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            PjBox(
                                text = form.startDate.ifBlank { "起始日期" },
                                filled = form.startDate.isNotBlank(),
                                modifier = Modifier.weight(1f),
                                icon = Icons.Outlined.CalendarMonth,
                                onClick = { dateTarget = DateField.Start },
                            )
                            Text("至", fontSize = 12.5.sp, lineHeight = 20.sp, color = TextHint)
                            PjBox(
                                text = form.endDate.ifBlank { "结束日期" },
                                filled = form.endDate.isNotBlank(),
                                modifier = Modifier.weight(1f),
                                icon = Icons.Outlined.CalendarMonth,
                                onClick = { dateTarget = DateField.End },
                            )
                        }
                        if (form.startDate.isNotBlank() || form.endDate.isNotBlank()) {
                            Box(
                                Modifier
                                    .heightIn(min = 40.dp)   // 手机档 button/a min-height:40
                                    .padding(top = 2.dp)
                                    .clickable { form = form.copy(startDate = "", endDate = "") },
                                contentAlignment = Alignment.CenterStart,
                            ) {
                                Text(
                                    "清空日期",
                                    fontSize = 12.5.sp,
                                    lineHeight = 18.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                    }

                    item {
                        FieldLabel("起止孕周（选填，医嘱常按孕周下）")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            PjInput(
                                value = form.startWeek,
                                onValueChange = { v -> if (v.all { it.isDigit() }) form = form.copy(startWeek = v) },
                                placeholder = "起始周",
                                maxLength = 2,
                                keyboardType = KeyboardType.Number,
                                modifier = Modifier.weight(1f),
                            )
                            Text("至", fontSize = 12.5.sp, lineHeight = 20.sp, color = TextHint, modifier = Modifier.align(Alignment.CenterVertically))
                            PjInput(
                                value = form.endWeek,
                                onValueChange = { v -> if (v.all { it.isDigit() }) form = form.copy(endWeek = v) },
                                placeholder = "结束周",
                                maxLength = 2,
                                keyboardType = KeyboardType.Number,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    item {
                        FieldLabel("备注")
                        PjInput(
                            value = form.note,
                            onValueChange = { form = form.copy(note = it) },
                            placeholder = "如：空腹服用 / 饭后半小时",
                            maxLength = 120,
                        )
                    }

                    item {
                        // .dp-field-inline：label 左、开关右
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "启用提醒",
                                fontSize = 12.5.sp,
                                lineHeight = 18.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = TextSecondary,
                            )
                            Spacer(Modifier.weight(1f))
                            // 弹窗里是 medium 档：轨道 40×22（实测 `.dp-field-inline .n-switch`）
                            PjSwitch(checked = form.enabled, width = 40.dp, height = 22.dp) {
                                form = form.copy(enabled = it)
                            }
                        }
                    }

                    error?.let {
                        item {
                            Text(it, fontSize = 12.5.sp, lineHeight = 18.sp, color = ErrorInk)
                        }
                    }

                    // 按钮跟着内容一起滚：全屏 Dialog 的窗口比可见区域高出一截，
                    // 固定底栏会被系统导航条压住，真机上「保存」根本点不到。
                    item {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(top = 4.dp, bottom = 20.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Button(
                                onClick = onDismiss,
                                shape = RoundedCornerShape(999.dp),
                                border = BorderStroke(1.dp, BorderStrong),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.surface,
                                    contentColor = TextSecondary,
                                ),
                                contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp),
                            ) {
                                Text("取消", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                            }
                            Button(
                                onClick = {
                                    error = null
                                    if (form.name.isBlank()) return@Button fail("请填名称")
                                    if (form.startDate.isNotBlank() && form.endDate.isNotBlank() && form.startDate > form.endDate) {
                                        return@Button fail("开始日期不能晚于结束日期")
                                    }
                                    val sw = form.startWeek.toIntOrNull()
                                    val ew = form.endWeek.toIntOrNull()
                                    if (sw != null && ew != null && sw > ew) return@Button fail("开始孕周不能大于结束孕周")
                                    // 「每周指定」一个都不勾 = 后端不过滤 = 每天都提醒，必须拦住
                                    if (form.frequency == "weekdays" && form.weekdays.isEmpty()) {
                                        return@Button fail("每周指定至少要勾一天")
                                    }
                                    if (form.times.distinct().size != form.times.size) return@Button fail("时间重复，请选择不同时间")
                                    val wasSplit = existing?.data?.str("checkin_mode") == "per_time"
                                    if (form.perTime && !wasSplit && doseState.day?.supportsSlots != true) {
                                        return@Button fail("请连接支持分次打卡的新版 NAS 后再启用")
                                    }
                                    val recorded = doseState.day?.byPlan?.get(existing?.id)?.slots.orEmpty()
                                    if (recorded.any { it.recordId != null && it.time.isNotEmpty() && (!form.perTime || it.time !in form.times) }) {
                                        return@Button fail("请保留今天已经打卡的时段，明天再调整")
                                    }
                                    saving = true
                                    runCatching {
                                        repo.saveDosePlan(
                                            id = existing?.id,
                                            kind = form.kind,
                                            name = form.name,
                                            dosage = form.dosage,
                                            reminderTimes = form.times,
                                            perTime = form.perTime,
                                            frequency = form.frequency,
                                            weekdays = form.weekdays,
                                            startDate = form.startDate.ifBlank { null },
                                            endDate = form.endDate.ifBlank { null },
                                            startWeek = sw,
                                            endWeek = ew,
                                            note = form.note,
                                            enabled = form.enabled,
                                        )
                                    }.onSuccess {
                                        saving = false
                                        // 第 288 轮：保存成功 ⇒ 清草稿（否则下次「添加方案」会把已存过的方案当成草稿再填一遍）
                                        if (existing == null) app.store.setMeta(DOSE_DRAFT_META, null)
                                        onSaved(existing != null)
                                    }.onFailure {
                                        saving = false
                                        fail(it.message ?: "保存失败")
                                    }
                                },
                                enabled = !saving,
                                shape = RoundedCornerShape(999.dp),
                                contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp),
                            ) {
                                Text(if (saving) "保存中…" else "保存", lineHeight = 21.6.sp, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
        }
    }

    timeTarget?.let { index ->
        val current = form.times.getOrNull(index) ?: "08:00"
        PjTimePopup(current, onDismiss = { timeTarget = null }) { picked ->
            // 网页端就是「改这一格」，不重排也不去重
            form = form.copy(
                times = if (index == form.times.size) form.times + picked else form.times.mapIndexed { i, v -> if (i == index) picked else v },
            )
            timeTarget = null
        }
    }

    dateTarget?.let { field ->
        val current = if (field == DateField.Start) form.startDate else form.endDate
        PjDatePopup(current, onDismiss = { dateTarget = null }) { picked ->
            form = if (field == DateField.Start) form.copy(startDate = picked) else form.copy(endDate = picked)
            dateTarget = null
        }
    }
}

private enum class DateField { Start, End }

/** `.dp-label`：12.5/600、次要文字色，与输入框间距 6（实测行盒 20） */
@Composable
private fun FieldLabel(text: String) {
    Text(
        text,
        fontSize = 12.5.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
        color = TextSecondary,
        modifier = Modifier.padding(bottom = 6.dp),
    )
}

/** 网页端 `.dp-input`（padding 8/10、radius 8、1px #e1d5e3）的等价物。
 *  手机档 `input{font-size:16px!important}` → 实测 **380×42**（fs16、行盒 24）。 */
@Composable
private fun PjInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    maxLength: Int = 200,
    keyboardType: KeyboardType = KeyboardType.Text,
) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val borderColor = if (focused) MaterialTheme.colorScheme.primary else BorderStrong
    BasicTextField(
        value = value,
        onValueChange = { if (it.length <= maxLength) onValueChange(it) },
        singleLine = true,
        textStyle = TextStyle(fontSize = 16.sp, lineHeight = 24.sp, color = TextPrimary),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        interactionSource = interaction,
        modifier = modifier.fillMaxWidth(),
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 42.dp)
                    // `.dp-input:focus{border-color:var(--primary-color)}`：聚焦时边框换主色
                    .border(1.dp, borderColor, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.isEmpty()) {
                    Text(
                        placeholder,
                        fontSize = 16.sp,
                        lineHeight = 24.sp,
                        color = TextHint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                inner()
            }
        },
    )
}

/** 与 `.dp-input` 同尺寸的「只读框」：点开日期/时间选择器（网页端是原生 input） */
@Composable
private fun PjBox(
    text: String,
    filled: Boolean,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    onClick: () -> Unit,
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 42.dp)
            .clickable(onClick = onClick)
            .border(1.dp, BorderStrong, RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            fontSize = 16.sp,
            lineHeight = 24.sp,
            color = if (filled) TextPrimary else TextHint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        // 网页端时间/日期是原生 input，右侧带时钟/日历图标；自绘框补同款灰图标
        if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp), tint = TextSecondary)
        }
    }
}

/**
 * `.dp-seg-btn`：等分、padding 7/10、13 号；选中＝主色描边 + 主色字 + 淡粉底 + 600。
 * 手机档 `button{min-height:40px}` → 实测 186×40。
 */
@Composable
private fun SegButton(label: String, active: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(
        modifier = modifier.heightIn(min = 40.dp).clickable(onClick = onClick),
        shape = RoundedCornerShape(8.dp),
        color = if (active) TintPink else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (active) MaterialTheme.colorScheme.primary else BorderStrong,
        ),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 40.dp)
                .padding(horizontal = 10.dp, vertical = 7.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                label,
                fontSize = 13.sp,
                lineHeight = 19.sp,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                color = if (active) MaterialTheme.colorScheme.primary else TextSecondary,
            )
        }
    }
}
