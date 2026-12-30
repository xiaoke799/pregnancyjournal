package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.DoseToday
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** 页面跨过午夜时切到新日期，即使没有同步事件也会重新读取计划。 */
@Composable
internal fun rememberDoseDay(): String {
    val day by produceState(Dates.todayStr()) {
        while (true) {
            kotlinx.coroutines.delay(30_000L)
            value = Dates.todayStr()
        }
    }
    return day
}

private fun doseClock(raw: String?, day: String): String {
    val local = Dates.utcTsToLocalText(raw) ?: return "时间未记录"
    return if (local.startsWith("$day ")) local.takeLast(5) else local
}

@Composable
internal fun DoseSlotGroup(
    app: AppContainer, day: String, plan: DoseToday.Plan, handle: DoseTakenHandle, onDaily: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val state = handle.state.value
    val id = plan.row.id
    val data = plan.row.data
    val name = data.str("name").orEmpty()
    val perTime = data.str("checkin_mode") == "per_time"
    val disabled = state.loading || state.error.isNotEmpty() || id in handle.busy.value
    var confirm by remember(plan) { mutableStateOf<DoseToday.Slot?>(null) }
    val pending = plan.unassigned
    fun apply(slot: DoseToday.Slot) {
        val pid = state.profileId
        if (disabled || id in handle.busy.value || handle.state.value.day?.byPlan?.get(id) != plan) return
        if (Dates.todayStr() != day || runCatching { app.repo.pregnancyId() }.getOrNull() != pid) {
            Toast.makeText(ctx, "档案或日期已变化，请重新打开今日用药", Toast.LENGTH_SHORT).show()
            handle.retry()
            return
        }
        // 按天方案新增保留既有离线队列；分时方案必须核实 NAS 的具体时段，不能降级成整天一条。
        if (!perTime && slot.recordId == null) return onDaily()
        handle.busy.value = handle.busy.value + id
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    runCatching {
                        if (slot.recordId == null) {
                            app.api.doseCheckin(pid, id, day, slot.time, pending?.recordId)
                        } else {
                            app.api.doseUndo(id, day, slot.time, slot.recordId, pid, slot == pending)
                        }
                    }
                }
                result.exceptionOrNull()?.let { e ->
                    Toast.makeText(ctx, DoseToday.errText(e), Toast.LENGTH_LONG).show()
                }
            } finally {
                handle.busy.value = handle.busy.value - id
                handle.state.value = handle.state.value.copy(loading = true)
                handle.retry()
            }
        }
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(listOfNotNull(name, data.str("dosage")).joinToString(" · "), color = RecInk, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        val times = data.optJSONArray("reminder_times")
        val schedule = if (perTime) "分 ${plan.slots.size} 次" else "按天打卡 · " +
            (0 until (times?.length() ?: 0)).joinToString("、") { times?.optString(it).orEmpty() }
        Text(listOfNotNull(schedule, data.str("note")).joinToString(" · "), color = RecInk2, fontSize = 13.sp, lineHeight = 18.sp)
        if (pending != null) {
            Text("已有一条未分时段的记录（${doseClock(pending.takenAt, day)}）。请确认对应时段，确认前暂停此项提醒。", color = RecInk, fontSize = 13.sp)
            TextButton(onClick = { confirm = pending }, enabled = !disabled) { Text("撤销未分时段记录") }
        }
        if (state.error.isNotEmpty()) Text("上次读取的时段，联网刷新后可操作", color = RecInk2, fontSize = 13.sp)
        val columns = if (LocalDensity.current.fontScale > 1.35f || plan.slots.size == 1) 1 else 2
        plan.slots.chunked(columns).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { slot ->
                    val done = slot.recordId != null
                    val label = when { done -> "撤销"; pending != null -> "归到本次"; else -> "记录服用" }
                    val accent = if (done) Pj.c(0xFF3F7F42) else RecPrimary
                    Column(
                        Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(accent.copy(alpha = .10f))
                            .clickable(enabled = !disabled, role = Role.Button, onClickLabel = "$name ${slot.time} $label") {
                                if (done || pending != null) confirm = slot else apply(slot)
                            }.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            if (perTime) Icon(if (slot.time >= "18:00" || slot.time < "06:00") Icons.Outlined.DarkMode else Icons.Outlined.LightMode,
                                contentDescription = null, tint = accent, modifier = Modifier.size(17.dp))
                            Text(slot.time.ifEmpty { "今日一次" }, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = RecInk)
                        }
                        Text(if (done) "${doseClock(slot.takenAt, day)} 已打卡" else if (pending != null) "待确认时段" else "待记录",
                            color = if (done) accent else RecInk2, fontSize = 12.sp)
                        Box(Modifier.fillMaxWidth().heightIn(min = 36.dp).background(if (done || disabled) RecCard else RecPrimary, RoundedCornerShape(10.dp)),
                            contentAlignment = Alignment.Center) {
                            Text(if (id in handle.busy.value) "提交中…" else label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                                color = if (done || disabled) accent else MaterialTheme.colorScheme.onPrimary)
                        }
                    }
                }
                if (pair.size < columns) Spacer(Modifier.weight(1f))
            }
        }
    }
    confirm?.let { slot ->
        val assign = slot.recordId == null
        val target = if (slot == pending) "未分时段" else slot.time.ifEmpty { "今天" }
        AlertDialog(onDismissRequest = { confirm = null }, title = { Text(if (assign) "确认打卡时段" else "撤销这次打卡？") },
            text = { Text(if (assign) "将「$name」原记录归入 $target，保留原打卡时间。" else "仅撤销「$name」$target 的记录，其他记录不变。") },
            confirmButton = { TextButton(onClick = { confirm = null; apply(slot) }, enabled = !disabled) { Text(if (assign) "确认归入" else "确认撤销") } },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("取消") } })
    }
}

@Composable
internal fun DoseHistoryDialog(app: AppContainer, pid: String, close: () -> Unit) {
    var date by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf(false) }
    var rows by remember(date, pid) { mutableStateOf(emptyList<JSONObject>()) }
    var more by remember(date, pid) { mutableStateOf(false) }
    var error by remember(date, pid) { mutableStateOf("") }
    var loading by remember(date, pid) { mutableStateOf(true) }
    var request by remember { mutableIntStateOf(0) }
    LaunchedEffect(pid, date, request) {
        val offset = rows.size
        val filter = date
        loading = true
        error = ""
        val response = withContext(Dispatchers.IO) {
            runCatching {
                val result = app.api.doseHistory(pid, filter, offset)
                val array = result.getJSONArray("items")
                val batch = (0 until array.length()).map { array.getJSONObject(it) }
                batch to result.getBoolean("has_more")
            }
        }
        response.onSuccess { (batch, next) -> rows = rows + batch; more = next }
            .onFailure { error = DoseToday.errText(it) }
        loading = false
    }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(modifier = Modifier.fillMaxWidth().padding(14.dp).heightIn(max = 600.dp), shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("服用记录", Modifier.weight(1f), fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    TextButton(onClick = close) { Text("关闭") }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(onClick = { picking = true }, modifier = Modifier.weight(1f)) { Text(date ?: "选择日期") }
                    TextButton(onClick = { date = null }, enabled = date != null) { Text("全部日期") }
                }
                Text("打卡时间是记录保存时间，不一定是实际服用时间。", color = RecInk2, fontSize = 12.sp, modifier = Modifier.padding(vertical = 10.dp))
                key(date) {
                    LazyColumn(Modifier.weight(1f, fill = false)) {
                        items(rows.size) { i ->
                            val row = rows[i]
                            val day = row.str("date").orEmpty()
                            if (i == 0 || rows[i - 1].str("date") != day) Text(day,
                                Modifier.fillMaxWidth().background(RecPrimary.copy(alpha = .09f), RoundedCornerShape(8.dp)).padding(8.dp),
                                color = RecPrimary, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Column(Modifier.weight(1.5f)) {
                                    Text(row.str("name").orEmpty(), fontWeight = FontWeight.SemiBold)
                                    Text(listOfNotNull(row.str("scheduled_time")?.let { "计划 $it" } ?: "未分时段", row.str("dosage")).joinToString(" · "), color = RecInk2, fontSize = 12.sp)
                                }
                                Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                                    Text(doseClock(row.str("taken_at"), day), fontWeight = FontWeight.Bold)
                                    Text("已打卡", color = Pj.c(0xFF3F7F42), fontSize = 12.sp)
                                }
                            }
                        }
                        item {
                            when {
                                loading -> Text("正在读取记录…")
                                error.isNotEmpty() -> Column { Text(error); TextButton(onClick = { request++ }) { Text("重试") } }
                                rows.isEmpty() -> Text("暂无打卡记录")
                                more -> TextButton(onClick = { request++ }, modifier = Modifier.fillMaxWidth()) { Text("查看更早记录") }
                            }
                        }
                    }
                }
            }
        }
    }
    if (picking) PjDatePopup(date ?: Dates.todayStr(), max = Dates.todayStr(), onDismiss = { picking = false }) {
        date = it
        picking = false
    }
}
