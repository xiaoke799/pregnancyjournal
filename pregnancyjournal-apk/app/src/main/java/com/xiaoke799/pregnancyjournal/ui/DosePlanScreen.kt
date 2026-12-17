package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Medication
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Repository
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.flag
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.jsonArrayOrNull
import com.xiaoke799.pregnancyjournal.data.str
import org.json.JSONObject
import java.time.LocalDate
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/** 网页端 styles 里的语义色（徽章用 ink 那一档，填充色对比度不够） */
private val InfoInk: Color get() = Pj.c(0xFF17709B)
private val TintBlue: Color get() = Pj.c(0xFFF4F8FF)
private val SuccessInk: Color get() = Pj.c(0xFF3F7F42)
private val TintMint: Color get() = Pj.c(0xFFF1FAF4)
private val ErrorInk: Color get() = Pj.c(0xFFB32D2D)
private val WarningInk: Color get() = Pj.c(0xFF7D4F0D)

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
            kind = d.str("kind") ?: "medication",
            name = d.str("name") ?: "",
            dosage = d.str("dosage") ?: "",
            times = jsonArrayOrNull(d.str("reminder_times"))
                ?.let { arr -> (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() } } }
                ?.distinct()?.sorted()?.ifEmpty { null }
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
 * 「用药 / 补充」方案管理页 —— 对齐网页端 views/DosePlanView.vue：
 * 顶部说明 → 今日打卡 → 我的方案（增/改/启停/删）→ 提醒渠道说明。
 *
 * 写操作：方案本身走本地 + outbox（`dose_plan` 是 upsert 表）；**打卡走业务接口**
 * （`GET /dose-today` 读、`POST/DELETE /dose-checkins` 写），否则手机上永远看不到家人在网页端
 * 打的卡、撤销还会排出一条服务端必拒的 delete op（见 `data/DoseToday.kt` 文件头）。
 */
@Composable
fun DosePlanScreen(app: AppContainer, onBack: () -> Unit) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val today = Dates.todayStr()
    val plans = remember(version) { app.repo.dosePlansAll() }
    val due = remember(version) { app.repo.doseDueOn(today) }
    val takenState = rememberDoseTaken(app, today)
    val takenIds = takenState.value
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var editing by remember { mutableStateOf<Editing?>(null) }
    var deleting by remember { mutableStateOf<Row?>(null) }

    Column(Modifier.fillMaxSize()) {
        BackTopBar("用药 / 补充", onBack)

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { IntroBar() }

            item {
                DoseTodayCard(
                    items = due,
                    takenIds = takenIds,
                    timesOf = { app.repo.planTimes(it.data) },
                    onToggle = { plan ->
                        toggleDoseOptimistic(app, takenState, plan.id, today, ctx, scope)
                    },
                    emptyText = "今天没有按医嘱要服的药品 / 补充剂，按下面的「+ 添加」建计划。",
                )
            }

            item {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("我的方案", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.weight(1f))
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
                        color = MaterialTheme.colorScheme.surface,
                        modifier = Modifier.clickable { editing = Editing(null) },
                    ) {
                        Text(
                            "+ 添加",
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                        )
                    }
                }
            }

            if (plans.isEmpty()) {
                item { EmptyHint("还没有方案。把医生交代的吃法配进来，到点就会提醒。") }
            }

            items(plans, key = { it.id }) { plan ->
                PlanCard(
                    plan = plan,
                    repo = app.repo,
                    onEdit = { editing = Editing(plan) },
                    onDelete = { deleting = plan },
                    onToggleEnabled = { checked ->
                        val d = plan.data
                        val weekdays = app.repo.planWeekdays(d)
                        runCatching {
                            app.repo.saveDosePlan(
                                id = plan.id,
                                kind = d.str("kind") ?: "medication",
                                name = d.str("name") ?: "",
                                dosage = d.str("dosage") ?: "",
                                reminderTimes = app.repo.planTimes(d),
                                frequency = d.str("frequency") ?: "daily",
                                weekdays = weekdays,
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

            item {
                Text(
                    "说明：到点提醒由 NAS 的推送渠道发出（网页端「设置 → 消息推送」里配，用药/补充可单独开关）；" +
                        "手机端只负责查看与打卡，本身不发通知。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
        }
    }

    editing?.let { target ->
        PlanEditDialog(
            repo = app.repo,
            existing = target.row,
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

@Composable
private fun IntroBar() {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = TintBlue,
        border = BorderStroke(width = 0.5.dp, color = Pj.c(0xFFCFE6F4)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row {
            Box(
                Modifier
                    .width(3.dp)
                    .fillMaxHeight()
                    .background(Pj.c(0xFF4FB6E8))
            )
            Column(Modifier.padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 12.dp)) {
                Text("按医嘱提醒 · 打卡记今天", style = MaterialTheme.typography.labelLarge, color = InfoInk, fontWeight = FontWeight.SemiBold)
                Text(
                    "只在方案里配的时间点提醒；打完卡，当天就不再推这一项。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** 今日打卡卡：与网页端 components/dose/DoseTodayCard.vue 一致（按种类一天一条，点一下=打卡/撤销） */
@Composable
@OptIn(ExperimentalLayoutApi::class)
internal fun DoseTodayCard(
    items: List<Row>,
    takenIds: Set<String>,
    timesOf: (Row) -> List<String>,
    onToggle: (Row) -> Unit,
    emptyText: String,
    manageAction: (@Composable () -> Unit)? = null,
) {
    val taken = items.count { it.id in takenIds }
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("💊 今日用药 / 补充", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            if (items.isNotEmpty()) {
                Text(
                    "$taken/${items.size}",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                    fontWeight = FontWeight.Bold,
                )
            }
            manageAction?.let {
                Spacer(Modifier.width(12.dp))
                it()
            }
        }

        if (items.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            LinearProgressIndicator(
                progress = { taken.toFloat() / items.size },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp),
                color = MaterialTheme.colorScheme.primary,
                trackColor = MaterialTheme.colorScheme.surfaceVariant,
            )
            Spacer(Modifier.height(12.dp))
        } else {
            Spacer(Modifier.height(6.dp))
        }

        if (items.isEmpty()) {
            EmptyHint(emptyText)
            return@SectionCard
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items.forEach { plan ->
                val d = plan.data
                val isTaken = plan.id in takenIds
                val kind = d.str("kind") ?: "medication"
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = if (isTaken) TintMint else MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onToggle(plan) },
                ) {
                    Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                        Box(
                            Modifier
                                .width(3.dp)
                                .height(44.dp)
                                .background(if (kind == "medication") Pj.c(0xFF4FB6E8) else Pj.c(0xFF4EA750), RoundedCornerShape(2.dp))
                        )
                        Spacer(Modifier.width(10.dp))
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = if (isTaken) Pj.c(0xFF4EA750) else MaterialTheme.colorScheme.surfaceVariant,
                            modifier = Modifier.size(20.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                if (isTaken) {
                                    Icon(Icons.Outlined.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                                }
                            }
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp),
                            ) {
                                KindBadge(kind)
                                Text(
                                    d.str("name") ?: "未命名",
                                    style = MaterialTheme.typography.bodyLarge,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                d.str("dosage")?.let {
                                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            val sub = buildString {
                                append(timesOf(plan).joinToString(" · "))
                                val freq = d.str("frequency") ?: "daily"
                                if (freq != "daily") append(" · ").append(freqLabel(freq))
                                d.str("note")?.let { append(" · ").append(it) }
                            }
                            Text(
                                sub,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 2.dp),
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        Text(
                            if (isTaken) "已打卡" else "待服",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = if (isTaken) SuccessInk else WarningInk,
                        )
                    }
                }
            }
        }
    }
}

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
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                KindBadge(kind)
                Spacer(Modifier.width(8.dp))
                Text(
                    d.str("name") ?: "未命名",
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                d.str("dosage")?.let {
                    Spacer(Modifier.width(6.dp))
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Spacer(Modifier.weight(1f))
                Switch(checked = enabled, onCheckedChange = onToggleEnabled, modifier = Modifier.height(28.dp))
            }

            Spacer(Modifier.height(8.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text("⏰ ${times.joinToString(" · ")}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("🔁 ${freqText(d.str("frequency"), weekdays)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                rangeText(d)?.let {
                    Text("📅 $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            d.str("note")?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onEdit) { Text("编辑", fontWeight = FontWeight.SemiBold) }
                TextButton(onClick = onDelete) { Text("删除", color = ErrorInk, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}

@Composable
private fun KindBadge(kind: String) {
    val medication = kind != "supplement"
    Surface(
        shape = RoundedCornerShape(4.dp),
        color = if (medication) TintBlue else TintMint,
    ) {
        Text(
            if (medication) "药品" else "营养补充",
            style = MaterialTheme.typography.labelSmall,
            color = if (medication) InfoInk else SuccessInk,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
        )
    }
}

private fun freqLabel(freq: String?): String = when (freq) {
    "interval2" -> "隔天"
    "weekdays" -> "每周指定"
    else -> "每天"
}

private fun freqText(freq: String?, weekdays: List<Int>): String {
    if (freq == "weekdays") {
        val labels = weekdays.mapNotNull { v -> WEEKDAYS.firstOrNull { it.first == v }?.second }
        return if (labels.isEmpty()) "每周指定" else "每周 ${labels.joinToString("")}"
    }
    return freqLabel(freq)
}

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

/** 新增 / 编辑表单：字段、校验、常用模板与网页端 DosePlanView 一致 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun PlanEditDialog(
    repo: Repository,
    existing: Row?,
    onDismiss: () -> Unit,
    onSaved: (Boolean) -> Unit,
) {
    var form by remember { mutableStateOf(existing?.let { PlanForm.fromPlan(it.data) } ?: PlanForm()) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var timeTarget by remember { mutableStateOf<Int?>(null) }
    var dateTarget by remember { mutableStateOf<DateField?>(null) }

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
                        .padding(start = 8.dp, end = 8.dp, top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { if (!saving) onDismiss() }) {
                        Icon(Icons.Outlined.Close, contentDescription = "关闭")
                    }
                    Text(
                        if (existing == null) "添加方案" else "编辑方案",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                    )
                }

                LazyColumn(
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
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
                                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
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
                                        Text(
                                            t.name,
                                            style = MaterialTheme.typography.labelLarge,
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }

                    item {
                        FieldLabel("名称 *")
                        OutlinedTextField(
                            value = form.name,
                            onValueChange = { if (it.length <= 40) form = form.copy(name = it) },
                            modifier = Modifier.fillMaxWidth(),
                            placeholder = { Text("如：优甲乐 / 叶酸") },
                            singleLine = true,
                            shape = RoundedCornerShape(10.dp),
                        )
                    }

                    item {
                        FieldLabel("剂量")
                        OutlinedTextField(
                            value = form.dosage,
                            onValueChange = { if (it.length <= 40) form = form.copy(dosage = it) },
                            modifier = Modifier.fillMaxWidth(),
                            placeholder = { Text("如：1 片 / 50μg / 0.4mg") },
                            singleLine = true,
                            shape = RoundedCornerShape(10.dp),
                        )
                    }

                    item {
                        FieldLabel("提醒时间点（最多 6 个）")
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            form.times.forEachIndexed { i, t ->
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Surface(
                                        shape = RoundedCornerShape(10.dp),
                                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                                        color = MaterialTheme.colorScheme.surface,
                                        modifier = Modifier.weight(1f).clickable { timeTarget = i },
                                    ) {
                                        Text(
                                            t,
                                            style = MaterialTheme.typography.bodyLarge,
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                                        )
                                    }
                                    if (form.times.size > 1) {
                                        IconButton(onClick = {
                                            form = form.copy(times = form.times.filterIndexed { idx, _ -> idx != i })
                                        }) {
                                            Icon(Icons.Outlined.Close, contentDescription = "删除这个时间点", tint = ErrorInk)
                                        }
                                    }
                                }
                            }
                            if (form.times.size < 6) {
                                TextButton(onClick = {
                                    form = form.copy(times = form.times + (form.times.lastOrNull() ?: "08:00"))
                                }) { Text("+ 加一个时间点") }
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
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                WEEKDAYS.forEach { (value, label) ->
                                    val on = value in form.weekdays
                                    Surface(
                                        shape = RoundedCornerShape(8.dp),
                                        color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                                        border = BorderStroke(1.dp, if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline),
                                        modifier = Modifier.size(32.dp).clickable {
                                            form = form.copy(
                                                weekdays = if (on) form.weekdays - value else form.weekdays + value,
                                            )
                                        },
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                label,
                                                style = MaterialTheme.typography.bodyMedium,
                                                color = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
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
                            DateBox(form.startDate.ifBlank { "起始日期" }, form.startDate.isNotBlank(), Modifier.weight(1f)) {
                                dateTarget = DateField.Start
                            }
                            Text("至", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            DateBox(form.endDate.ifBlank { "结束日期" }, form.endDate.isNotBlank(), Modifier.weight(1f)) {
                                dateTarget = DateField.End
                            }
                        }
                        if (form.startDate.isNotBlank() || form.endDate.isNotBlank()) {
                            TextButton(onClick = { form = form.copy(startDate = "", endDate = "") }) { Text("清空日期") }
                        }
                    }

                    item {
                        FieldLabel("起止孕周（选填，医嘱常按孕周下）")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = form.startWeek,
                                onValueChange = { v -> if (v.all { it.isDigit() } && v.length <= 2) form = form.copy(startWeek = v) },
                                modifier = Modifier.weight(1f),
                                placeholder = { Text("起始周") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                shape = RoundedCornerShape(10.dp),
                            )
                            OutlinedTextField(
                                value = form.endWeek,
                                onValueChange = { v -> if (v.all { it.isDigit() } && v.length <= 2) form = form.copy(endWeek = v) },
                                modifier = Modifier.weight(1f),
                                placeholder = { Text("结束周") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                shape = RoundedCornerShape(10.dp),
                            )
                        }
                    }

                    item {
                        FieldLabel("备注")
                        OutlinedTextField(
                            value = form.note,
                            onValueChange = { if (it.length <= 120) form = form.copy(note = it) },
                            modifier = Modifier.fillMaxWidth(),
                            placeholder = { Text("如：空腹服用 / 饭后半小时") },
                            singleLine = true,
                            shape = RoundedCornerShape(10.dp),
                        )
                    }

                    item {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text("启用提醒", style = MaterialTheme.typography.bodyLarge)
                            Spacer(Modifier.weight(1f))
                            Switch(checked = form.enabled, onCheckedChange = { form = form.copy(enabled = it) })
                        }
                    }

                    error?.let {
                        item { Text(it, style = MaterialTheme.typography.bodySmall, color = ErrorInk) }
                    }

                    // 按钮跟着内容一起滚：全屏 Dialog 的窗口比可见区域高出一截，
                    // 固定底栏会被系统导航条压住，真机上「保存」根本点不到（模拟器截图里只露出一点粉边就是它）。
                    item {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(top = 4.dp, bottom = 20.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Button(
                                onClick = onDismiss,
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.surfaceVariant,
                                    contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                ),
                                shape = RoundedCornerShape(999.dp),
                            ) { Text("取消") }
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
                                    saving = true
                                    runCatching {
                                        repo.saveDosePlan(
                                            id = existing?.id,
                                            kind = form.kind,
                                            name = form.name,
                                            dosage = form.dosage,
                                            reminderTimes = form.times,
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
                                        onSaved(existing != null)
                                    }.onFailure {
                                        saving = false
                                        fail(it.message ?: "保存失败")
                                    }
                                },
                                enabled = !saving,
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(999.dp),
                            ) { Text(if (saving) "保存中…" else "保存") }
                        }
                    }
                }
            }
        }
    }

    timeTarget?.let { index ->
        val current = form.times.getOrNull(index) ?: "08:00"
        PjTimePopup(current, onDismiss = { timeTarget = null }) { picked ->
            form = form.copy(
                times = form.times.mapIndexed { i, v -> if (i == index) picked else v }.distinct().sorted(),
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

@Composable
private fun FieldLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(bottom = 6.dp),
    )
}

@Composable
private fun SegButton(label: String, active: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(8.dp),
        color = if (active) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
        ),
    ) {
        Box(Modifier.padding(vertical = 9.dp), contentAlignment = Alignment.Center) {
            Text(
                label,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun DateBox(text: String, filled: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(10.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.bodyMedium,
            color = if (filled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
        )
    }
}

