package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.str
import java.time.LocalDate
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页「计划」弹窗 —— 逐条对着 `views/RecordView.vue` 的 `showPlanModal`（「添加计划」，约 512 行）
 * 与 `savePlan()`（约 1418 行）：
 * - 计划**不写当天记录的 `plan_text`**，而是作为 `reminder`（`reminder_type='plan'`）落库；
 * - 字段：计划日期（默认 = 当前选中日）、几点执行（可选，空则只按日期提醒）、计划内容（必填）；
 * - 校验：内容 trim 后为空 ⇒「请输入计划内容」；日期不合法 ⇒「日期无效，请重新选择日期」；
 * - 固定值：`reminder_type='plan'`、`priority='medium'`、`is_enabled=1`。
 *
 * 网页端记录页只有「添加」一个入口（预览行点开就是这张表单）；App 为了满足
 * 「每类数据都能改、能删」在表单上方多列了这一天的计划，点条目回填、点 × 删除。
 */
private val PLAN_TIME_RE = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")

@Composable
fun PlanEditDialog(
    app: AppContainer,
    dateStr: String,
    onDismiss: () -> Unit,
) {
    val ctx = LocalContext.current
    val version by app.store.changes.collectAsStateWithLifecycle()
    var editingId by remember { mutableStateOf<String?>(null) }
    var planDate by remember { mutableStateOf(dateStr) }
    var planTime by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var pendingDelete by remember { mutableStateOf<Row?>(null) }
    var datePick by remember { mutableStateOf(false) }
    var timePick by remember { mutableStateOf(false) }

    // 列表跟着表单里的「计划日期」走：改日期就能看到那一天已有的计划
    val plans = remember(version, planDate) { app.repo.plansOn(planDate) }

    fun resetForm() {
        editingId = null
        planDate = dateStr
        planTime = ""
        title = ""
        error = null
    }

    fun loadFrom(row: Row) {
        editingId = row.id
        planDate = row.data.str("trigger_date")?.take(10) ?: dateStr
        planTime = row.data.str("trigger_time")?.take(5) ?: ""
        title = row.data.str("title") ?: ""
        error = null
    }

    fun save() {
        val text = title.trim()
        if (text.isEmpty()) {
            error = "请输入计划内容"
            return
        }
        val d = Dates.parseDate(planDate)
        if (d == null) {
            error = "日期无效，请重新选择日期"
            return
        }
        val time = planTime.trim().ifBlank { null }
        if (time != null && !PLAN_TIME_RE.matches(time)) {
            error = "时间格式应为 HH:mm"
            return
        }
        error = null
        saving = true
        runCatching {
            app.repo.pregnancyId()
            app.repo.savePlan(editingId, d.format(Dates.DATE), time, text)
        }.onSuccess {
            saving = false
            val isToday = d.format(Dates.DATE) == Dates.todayStr()
            val msg = if (isToday) {
                "已加入今日计划"
            } else {
                "已加入孕期计划（${d.format(Dates.DATE).substring(5)}${time?.let { " $it" } ?: ""}）"
            }
            android.widget.Toast.makeText(ctx, msg, android.widget.Toast.LENGTH_SHORT).show()
            onDismiss()
        }.onFailure {
            saving = false
            error = it.message ?: "保存失败"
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
                            "添加计划",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.weight(1f))
                        Text(
                            "记到 ${Dates.md(Dates.parseDate(planDate) ?: Dates.today())}",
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
                        // 这一天的计划：网页端记录页只给「添加」，App 额外给回填与删除
                        if (plans.isNotEmpty()) {
                            Text("当天的计划", style = MaterialTheme.typography.labelLarge)
                            Spacer(Modifier.height(6.dp))
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                plans.forEach { plan ->
                                    PlanRow(
                                        plan = plan,
                                        editing = plan.id == editingId,
                                        onEdit = { loadFrom(plan) },
                                        onDelete = { pendingDelete = plan },
                                    )
                                }
                            }
                            Spacer(Modifier.height(12.dp))
                        } else {
                            Text(
                                "这一天还没有计划，先写一条吧。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(Modifier.height(10.dp))
                        }

                        PickerField(
                            label = "计划日期",
                            value = planDate,
                            placeholder = "选择日期",
                        ) {
                            datePick = true
                        }
                        Spacer(Modifier.height(12.dp))

                        Row(verticalAlignment = Alignment.Bottom) {
                            Box(Modifier.weight(1f)) {
                                PickerField(
                                    label = "几点执行（可选）",
                                    value = planTime,
                                    placeholder = "不填则只按日期提醒",
                                ) { timePick = true }
                            }
                            if (planTime.isNotBlank()) {
                                TextButton(
                                    onClick = { planTime = "" },
                                    modifier = Modifier.padding(bottom = 4.dp),
                                ) { Text("清除") }
                            }
                        }
                        Spacer(Modifier.height(12.dp))

                        LabeledInput(
                            "计划内容",
                            title,
                            keyboardType = KeyboardType.Text,
                            singleLine = false,
                            minLines = 3,
                            placeholder = "例如：做四维彩超 / 下午去散步",
                            onValueChange = { title = it; if (error == "请输入计划内容") error = null },
                        )
                        Spacer(Modifier.height(10.dp))
                        HintBar("日期是今天 ⇒ 归入「今日计划」；之后 ⇒ 归入「孕期计划」。到点会按你配置的渠道推送提醒。")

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
                        if (editingId != null) {
                            TextButton(onClick = { resetForm() }, enabled = !saving) {
                                Text("取消编辑")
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

    if (datePick) {
        PjDatePopup(planDate, onDismiss = { datePick = false }) { picked ->
            planDate = picked
            datePick = false
        }
    }

    if (timePick) {
        PjTimePopup(planTime.ifBlank { "09:00" }, onDismiss = { timePick = false }) { picked ->
            planTime = picked
            if (error == "时间格式应为 HH:mm") error = null
            timePick = false
        }
    }

    // 删除这一条计划：网页端没有删除入口，App 走白卡二次确认后置删除 op
    pendingDelete?.let { row ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text("删除这条计划？") },
            text = {
                Text("「${row.data.str("title") ?: ""}」会被删掉并同步到 NAS（另一端的这条也会消失）。")
            },
            confirmButton = {
                TextButton(onClick = {
                    val target = row
                    pendingDelete = null
                    runCatching { app.repo.deletePlan(target.id) }
                        .onSuccess {
                            if (editingId == target.id) resetForm()
                            android.widget.Toast.makeText(ctx, "已删除，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                        }
                        .onFailure {
                            android.widget.Toast.makeText(
                                ctx,
                                it.message ?: "删除失败",
                                android.widget.Toast.LENGTH_LONG,
                            ).show()
                        }
                }) { Text("删除", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) { Text("取消") }
            },
            containerColor = MaterialTheme.colorScheme.surface,
        )
    }

    // 时间选择统一走 `showHmPicker`（系统 TimePickerDialog，任意分钟），
    // 不再有 15 分钟一档的白卡列表；「不填」由表单里的「清除」承担。
}

@Composable
private fun PlanRow(
    plan: Row,
    editing: Boolean,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    val time = plan.data.str("trigger_time")?.take(5)?.takeIf { it.isNotBlank() }
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (editing) {
            MaterialTheme.colorScheme.primary.copy(alpha = 0.08f)
        } else {
            MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
        },
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 2.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                time ?: "不限时",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
            )
            Spacer(Modifier.width(10.dp))
            Text(
                plan.data.str("title") ?: "",
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).clickable(onClick = onEdit),
            )
            IconButton(onClick = onEdit, modifier = Modifier.size(32.dp)) {
                Icon(
                    Icons.Outlined.Edit,
                    contentDescription = "编辑这条计划",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                    modifier = Modifier.size(16.dp),
                )
            }
            IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                Icon(
                    Icons.Outlined.Close,
                    contentDescription = "删除这条计划",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

/** 网页端 `qf-group` 里的日期 / 时间选择框：label + 一个整宽可点按钮（点击弹选择器） */
@Composable
private fun PickerField(
    label: String,
    value: String,
    placeholder: String,
    onOpen: () -> Unit,
) {
    Column {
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
                value.ifBlank { placeholder },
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

/** 网页端 `.form-hint-text`：浅蓝提示条（计划归属与推送说明） */
@Composable
private fun HintBar(text: String) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = Pj.c(0xFFF4F8FF),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.bodySmall,
            color = Pj.c(0xFF17709B),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
        )
    }
}
