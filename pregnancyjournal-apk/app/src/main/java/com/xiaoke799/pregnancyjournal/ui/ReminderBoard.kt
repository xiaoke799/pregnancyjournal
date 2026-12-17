package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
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
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 首页「提醒看板」——逐条对着 `views/DashboardView.vue` 的 `reminder-board`（约 55–123 行）：
 * - 数据窗口：`trigger_date ∈ [今天, 今天+30 天]` 且 `is_enabled=1`（`routes/dashboard.js:346` 同口径）；
 * - 标题右侧提示：`今日 N 项 · 孕期计划 M 项`；
 * - 条目：图标 + 「计划」小标签 + 标题 + 元信息（今天 / N天后 / 已过N天 · MM-DD · HH:mm）；
 *   今天的条目是米黄底 + 左侧琥珀竖条；点右侧「完成」→ `is_completed=1`；
 * - 空态「暂无提醒，快添加一条吧」；
 * - 底部快捷添加：标题 + 日期 + 时间（可选）+ 添加。
 *
 * App 额外：① 点条目可改标题 / 日期 / 时间、可删除（网页端看板没有编辑入口）；
 * ② 已完成的不立刻消失，收在下方「已完成 N 项」里，点「已完成」可撤销（网页端要等下一次刷新才消失）。
 */
@Composable
fun ReminderBoardCard(
    app: AppContainer,
    serverTodos: List<BoardTodo> = emptyList(),
    postpartum: Boolean = false,
) {
    val ctx = LocalContext.current
    val version by app.store.changes.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val today = Dates.todayStr()
    val windowEnd = remember(today) {
        Dates.parseDate(today)?.plusDays(30)?.format(Dates.DATE) ?: today
    }

    val localRows = remember(version, today, windowEnd) { app.repo.remindersWithin(today, windowEnd) }
    // 本地 reminder（离线也在）+ 服务端 today_todos 里 App 本地没有的那几种
    // （产检提醒 / 自定义产检 / 历史 plan_text）。两边同 id 时本地优先 —— 本地可能刚改过还没 push。
    val items = remember(localRows, serverTodos, postpartum, today) {
        boardItems(localRows, serverTodos, postpartum, today)
    }
    val pending = items.filter { !it.isCompleted }
    val done = items.filter { it.isCompleted }

    var editing by remember { mutableStateOf<Row?>(null) }
    var pushing by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var newDate by remember { mutableStateOf(today) }
    var newTime by remember { mutableStateOf("") }
    var newDatePick by remember { mutableStateOf(false) }
    var newTimePick by remember { mutableStateOf(false) }

    val todayCount = pending.count { it.days == 0 }
    val upcomingCount = pending.size - todayCount

    fun toast(text: String) {
        android.widget.Toast.makeText(ctx, text, android.widget.Toast.LENGTH_SHORT).show()
    }

    /** 看板「推送消息」（网页端 `pushToWecom` → `POST /push/daily-push`，推到所有已启用渠道） */
    fun push() {
        if (pushing) return
        pushing = true
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching { app.api.pushDaily(app.repo.pregnancyId()) }.getOrNull()
            }
            pushing = false
            val text = when {
                res == null -> "推送失败，请先在设置页检查推送配置"
                res.optInt("code", -1) == 0 -> res.optString("message").ifBlank { "每日看板已推送" }
                else -> res.optString("message").ifBlank { "推送失败" }
            }
            toast(text)
        }
    }

    /**
     * 点「完成」。口径照 `DashboardView.vue` 的 `completeTodo`：
     * ① 待办表条目（手动提醒 / reminder_type=plan）→ 只改这一条的 is_completed；
     * ② 历史计划（daily_record.plan_text，type=plan）→ 写当天记录的 `is_plan_done`；
     *    当天还没有任何记录时网页端会直接报「今天还没有任何记录」而不是凭空建一条（同一句文案）；
     * ③ 产检类不在首页完成（去产检页）。
     */
    fun complete(item: BoardItem) {
        when {
            item.type == "plan" -> {
                // 历史计划的完成态是「那条记录上的一列 is_plan_done」，所以写它自己那天
                // （网页端写 `today_record.id`，两边是同一行；按行自己的日期写可免受设备/服务端日期偏差影响）
                val dateKey = item.date?.take(10) ?: today
                if (app.repo.daily(dateKey) == null) {
                    toast("今天还没有任何记录，暂时无法标记计划完成")
                    return
                }
                runCatching { app.repo.saveDaily(dateKey, JSONObject().put("is_plan_done", 1)) }
                    .onSuccess { toast("已完成") }
                    .onFailure { toast(it.message ?: "操作失败") }
            }
            item.localRow != null -> {
                runCatching { app.repo.setReminderDone(item.id, true) }
                    .onSuccess { toast("已完成") }
                    .onFailure { toast(it.message ?: "操作失败") }
            }
            else -> toast("这条还没同步到本机，请先在设置里同步一次")
        }
    }

    fun add() {
        val text = newTitle.trim()
        if (text.isEmpty()) return
        runCatching { app.repo.addReminder(text, newDate, newTime) }
            .onSuccess {
                newTitle = ""
                newTime = ""
                android.widget.Toast.makeText(ctx, "已添加", android.widget.Toast.LENGTH_SHORT).show()
            }
            .onFailure {
                android.widget.Toast.makeText(ctx, it.message ?: "添加失败", android.widget.Toast.LENGTH_LONG).show()
            }
    }

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "提醒看板",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.weight(1f))
                if (pending.isNotEmpty()) {
                    Text(
                        buildString {
                            if (todayCount > 0) append("今日 $todayCount 项")
                            if (todayCount > 0 && upcomingCount > 0) append(" · ")
                            if (upcomingCount > 0) append(if (postpartum) "待办 $upcomingCount 项" else "孕期计划 $upcomingCount 项")
                        },
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                    Spacer(Modifier.width(8.dp))
                    // 网页端 `n-button size=tiny`「推送消息」：只看板有条目时出现
                    TextButton(
                        onClick = { push() },
                        enabled = !pushing,
                        contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp),
                        modifier = Modifier.height(30.dp),
                    ) {
                        Text(
                            if (pushing) "推送中…" else "推送消息",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
            }
            Spacer(Modifier.height(10.dp))

            if (items.isEmpty()) {
                EmptyHint("暂无提醒，快添加一条吧")
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    pending.forEach { item ->
                        TodoRow(
                            item = item,
                            today = today,
                            onToggle = { complete(item) },
                            onOpen = { item.localRow?.let { editing = it } },
                        )
                    }
                    if (done.isNotEmpty()) {
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "已完成 ${done.size} 项",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(2.dp))
                        done.forEach { item ->
                            TodoRow(
                                item = item,
                                today = today,
                                onToggle = {
                                    // 历史计划的「已完成」是当天记录的 is_plan_done 位，
                                    // 拿 id 去改待办表会落空（`plan_xxx` 根本不是 reminder 行），所以分开撤销
                                    if (item.type == "plan") {
                                        val dateKey = item.date?.take(10) ?: today
                                        runCatching { app.repo.saveDaily(dateKey, JSONObject().put("is_plan_done", 0)) }
                                            .onSuccess { toast("已取消完成") }
                                            .onFailure { toast(it.message ?: "操作失败") }
                                    } else {
                                        runCatching { app.repo.setReminderDone(item.id, false) }
                                            .onSuccess { toast("已取消完成") }
                                            .onFailure { toast(it.message ?: "操作失败") }
                                    }
                                },
                                onOpen = { item.localRow?.let { editing = it } },
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
            }

            // 快捷添加：网页端在 ≤768px 时是「标题整行 + 日期/时间各半 + 按钮整行」
            OutlinedTextField(
                value = newTitle,
                onValueChange = { newTitle = it },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("添加提醒...") },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                textStyle = MaterialTheme.typography.bodyMedium,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { add() }),
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                SmallField(
                    value = newDate.substring(5),
                    modifier = Modifier.weight(1f),
                ) {
                    newDatePick = true
                }
                SmallField(
                    value = newTime.ifBlank { "时间" },
                    muted = newTime.isBlank(),
                    modifier = Modifier.weight(1f),
                ) { newTimePick = true }
                if (newTime.isNotBlank()) {
                    TextButton(onClick = { newTime = "" }) { Text("清除") }
                }
            }
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = { add() },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(20.dp),
                enabled = newTitle.trim().isNotEmpty(),
            ) { Text("添加") }
        }
    }

    if (newDatePick) {
        PjDatePopup(newDate, onDismiss = { newDatePick = false }) { picked ->
            newDate = picked
            newDatePick = false
        }
    }
    if (newTimePick) {
        PjTimePopup(newTime.ifBlank { "09:00" }, onDismiss = { newTimePick = false }) { picked ->
            newTime = picked
            newTimePick = false
        }
    }

    editing?.let { row ->
        ReminderEditDialog(app, row, onDismiss = { editing = null })
    }
}

@Composable
private fun SmallField(
    value: String,
    modifier: Modifier = Modifier,
    muted: Boolean = false,
    onOpen: () -> Unit,
) {
    OutlinedButton(
        onClick = onOpen,
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Text(
            value,
            style = MaterialTheme.typography.bodyMedium,
            color = if (muted) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
        )
    }
}

@Composable
private fun TodoRow(
    item: BoardItem,
    today: String,
    onToggle: () -> Unit,
    onOpen: () -> Unit,
) {
    val isPlan = item.isPlan
    val isDone = item.isCompleted
    val days = item.days
    // 网页端 todoIcon：产检 🏥 / 计划 📋 / 手动待办 📌 / 其余 ⏰
    val icon = when {
        item.isCheckup -> "🏥"
        isPlan -> "📋"
        item.sourceType == "manual" -> "📌"
        else -> "⏰"
    }

    val bg = when {
        isDone -> Pj.c(0xFFF1F5F9)
        days == 0 -> Pj.c(0xFFFEF3C7)
        else -> Pj.c(0xFFF8FAFC)
    }
    val titleColor = if (isDone) Pj.c(0xFF94A3B8) else Pj.c(0xFF1E293B)

    // 网页端 `canCompleteOnDashboard`：产检类去产检页完成；历史计划（plan_text）只有今天这条能完成
    // （`trigger_date === todayStr || id === 'plan_today'` —— 后一条是服务端自己标的「今天」，
    //   设备与服务端日期差一天时靠它兜住，第 33 轮补上）
    val canComplete = !isDone && when {
        item.type == "plan" -> item.date == today || item.id == "plan_today"
        item.type == "reminder" || item.type.isBlank() -> true
        else -> false
    }

    Surface(
        shape = RoundedCornerShape(10.dp),
        color = bg,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = item.localRow != null, onClick = onOpen),
    ) {
        Row(Modifier.height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
            if (days == 0) {
                Box(
                    Modifier
                        .width(3.dp)
                        .fillMaxHeight()
                        .background(Pj.c(0xFFF59E0B)),
                )
            }
            Row(
                Modifier.weight(1f).padding(start = 10.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(icon, fontSize = 18.sp, modifier = Modifier.padding(end = 10.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (isPlan) {
                            Surface(
                                shape = RoundedCornerShape(4.dp),
                                color = Pj.c(0xFFFDF1F5),
                                modifier = Modifier.padding(end = 5.dp),
                            ) {
                                Text(
                                    "计划",
                                    fontSize = 10.sp,
                                    lineHeight = 16.sp,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(horizontal = 5.dp),
                                )
                            }
                        }
                        Text(
                            item.title.ifBlank { "提醒" },
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = titleColor,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            textDecoration = if (isDone) TextDecoration.LineThrough else null,
                        )
                    }
                    val meta = metaText(days, item.date, item.time)
                    if (meta.isNotEmpty()) {
                        Spacer(Modifier.height(2.dp))
                        Text(meta, fontSize = 11.sp, color = Pj.c(0xFF94A3B8), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (isDone) {
                    Text(
                        "已完成",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        color = Pj.c(0xFF16A34A),
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onToggle)
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                    )
                } else if (canComplete) {
                    Text(
                        "完成",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onToggle)
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                    )
                }
            }
        }
    }
}

/** 网页端 `formatDaysUntil`：<0 已过N天 / 0 今天 / ≤7 N天后 / 其余向上取整到周 */
private fun daysUntil(item: Row, today: String): Int? {
    val date = Dates.parseDate(item.data.str("trigger_date")?.take(10)) ?: return null
    val base = Dates.parseDate(today) ?: return null
    return ChronoUnit.DAYS.between(base, date).toInt()
}

/**
 * 服务端 `GET /dashboard` 的 `today_todos[]` 里 App 本地没有的那几种：
 * `checkup_reminder`（标准排期的预计日）/ `custom_checkup` / `plan`（历史 `plan_text`）。
 * 前两种在 App 的产检页里，但网页端首页看板是把它们并进来的，所以这里也照抄一份。
 */
data class BoardTodo(
    val id: String,
    val title: String,
    val date: String?,
    val time: String?,
    val days: Int?,
    val type: String,
    val reminderType: String?,
    val completed: Boolean,
)

/** 看板渲染用的一行：本地 reminder 行（可编辑 / 可完成）+ 服务端并进来的只读行 */
private data class BoardItem(
    val id: String,
    val title: String,
    val date: String?,
    val time: String?,
    val days: Int?,
    val type: String,
    val reminderType: String?,
    val sourceType: String?,
    val isCompleted: Boolean,
    val localRow: Row?,
) {
    val isPlan: Boolean get() = type == "plan" || reminderType == "plan"
    val isCheckup: Boolean get() = type == "checkup_reminder" || type == "custom_checkup"
}

/**
 * 合并顺序照 `dashboard.js:477–498` 的 `allTodos`：待办表（含 reminder_type='plan'）→ 历史计划 →
 * 产检提醒 → 自定义产检；同 id 时本地优先（本地可能刚改过、还没 push，pull 也不会覆盖）。
 * 产后不再挂孕期产检（与 `DashboardView.vue` 的 `todayTodos` 过滤同口径）。
 */
private fun boardItems(
    localRows: List<Row>,
    serverTodos: List<BoardTodo>,
    postpartum: Boolean,
    today: String,
): List<BoardItem> {
    val localById = localRows.associateBy { it.id }
    val local = localRows.map { r ->
        val d = r.data
        BoardItem(
            id = r.id,
            title = d.str("title").orEmpty(),
            date = d.str("trigger_date")?.take(10),
            time = d.str("trigger_time")?.take(5)?.takeIf { it.isNotBlank() },
            days = daysUntil(r, today),
            type = "reminder",
            reminderType = d.str("reminder_type"),
            sourceType = d.str("source_type"),
            isCompleted = d.intOrNull("is_completed") == 1,
            localRow = r,
        )
    }
    val extra = serverTodos
        .filter { t ->
            val isLocalReminder = t.type == "reminder" && localById.containsKey(t.id)
            !isLocalReminder && !(postpartum && t.type.contains("checkup"))
        }
        .sortedWith(
            compareBy(
                { when (it.type) { "plan" -> 0; "checkup_reminder" -> 1; "custom_checkup" -> 2; else -> 3 } },
                { it.days ?: 9999 },
            )
        )
        .map { t ->
            BoardItem(
                id = t.id,
                title = t.title,
                date = t.date,
                time = t.time,
                days = t.days,
                type = t.type,
                reminderType = t.reminderType,
                sourceType = null,
                isCompleted = t.completed,
                localRow = null,
            )
        }
    return local + extra
}

private fun metaText(days: Int?, date: String?, time: String?): String = buildString {
    when {
        days == null -> {}
        days < 0 -> append("已过${-days}天")
        days == 0 -> append("今天")
        days <= 7 -> append("${days}天后")
        else -> append("${(days + 6) / 7}周后")
    }
    if (date != null && days != 0) {
        if (isNotEmpty()) append(" · ")
        append(date.substring(5))
    }
    if (time != null) {
        if (isNotEmpty()) append(" · ")
        append(time)
    }
}

/**
 * 编辑一条看板条目（标题 / 日期 / 时间 / 删除）。
 * 网页端看板只读 + 完成，没有编辑；App 为了「每类数据都能改、能删」补上这个入口。
 */
@Composable
private fun ReminderEditDialog(app: AppContainer, row: Row, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    var title by remember(row.id) { mutableStateOf(row.data.str("title") ?: "") }
    var date by remember(row.id) { mutableStateOf(row.data.str("trigger_date")?.take(10) ?: Dates.todayStr()) }
    var time by remember(row.id) { mutableStateOf(row.data.str("trigger_time")?.take(5)?.takeIf { it.isNotBlank() } ?: "") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var datePick by remember { mutableStateOf(false) }
    var timePick by remember { mutableStateOf(false) }

    val isPlan = row.data.str("reminder_type") == "plan"

    fun save() {
        val text = title.trim()
        if (text.isEmpty()) {
            error = "请输入提醒内容"
            return
        }
        if (Dates.parseDate(date) == null) {
            error = "日期无效，请重新选择日期"
            return
        }
        error = null
        saving = true
        runCatching { app.repo.updateReminder(row.id, text, date, time) }
            .onSuccess {
                saving = false
                android.widget.Toast.makeText(ctx, "已保存，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                onDismiss()
            }
            .onFailure {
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
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            if (isPlan) "编辑计划" else "编辑提醒",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.weight(1f))
                        Text(
                            "记到 ${Dates.md(Dates.parseDate(date) ?: Dates.today())}",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Column(
                        Modifier
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        OutlinedTextField(
                            value = title,
                            onValueChange = { title = it; if (error == "请输入提醒内容") error = null },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("内容") },
                            singleLine = false,
                            minLines = 2,
                            shape = RoundedCornerShape(12.dp),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text),
                        )
                        Spacer(Modifier.height(12.dp))
                        Text(
                            "日期",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(4.dp))
                        OutlinedButton(
                            onClick = {
                                datePick = true
                            },
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text(date, style = MaterialTheme.typography.bodyMedium) }
                        Spacer(Modifier.height(12.dp))
                        Row(verticalAlignment = Alignment.Bottom) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    "几点（可选）",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Spacer(Modifier.height(4.dp))
                                OutlinedButton(
                                    onClick = { timePick = true },
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        time.ifBlank { "不填则只按日期提醒" },
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = if (time.isBlank()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                                    )
                                }
                            }
                            if (time.isNotBlank()) {
                                TextButton(
                                    onClick = { time = "" },
                                    modifier = Modifier.padding(bottom = 4.dp),
                                ) { Text("清除") }
                            }
                        }
                        error?.let { msg ->
                            Spacer(Modifier.height(8.dp))
                            Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                    }
                    Row(
                        Modifier.fillMaxWidth().padding(start = 8.dp, end = 12.dp, top = 4.dp, bottom = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(
                            onClick = { confirmingDelete = true },
                            enabled = !saving,
                        ) { Text("删除", color = MaterialTheme.colorScheme.error) }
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
        PjDatePopup(date, onDismiss = { datePick = false }) { picked ->
            date = picked
            datePick = false
        }
    }
    if (timePick) {
        PjTimePopup(time.ifBlank { "09:00" }, onDismiss = { timePick = false }) { picked ->
            time = picked
            timePick = false
        }
    }

    if (confirmingDelete) {
        AlertDialog(
            onDismissRequest = { confirmingDelete = false },
            title = { Text(if (isPlan) "删除这条计划？" else "删除这条提醒？") },
            text = {
                Text("「${row.data.str("title") ?: ""}」会被删掉并同步到 NAS（另一端的这条也会消失）。")
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmingDelete = false
                    runCatching { app.repo.deleteReminder(row.id) }
                        .onSuccess {
                            android.widget.Toast.makeText(ctx, "已删除，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                            onDismiss()
                        }
                        .onFailure {
                            android.widget.Toast.makeText(ctx, it.message ?: "删除失败", android.widget.Toast.LENGTH_LONG).show()
                        }
                }) { Text("删除", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmingDelete = false }) { Text("取消") }
            },
            containerColor = MaterialTheme.colorScheme.surface,
        )
    }
}
