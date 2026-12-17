package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Clinical
import com.xiaoke799.pregnancyjournal.data.Dates
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 宫缩计时（对齐 `frontend/src/views/ContractionTimerView.vue` + `useContractionTimer.ts`）。
 *
 * 与网页端同一套行为：
 *   · 「自动计时」点开始/停止，每次宫缩一条明细，服务端算好本次持续与「距上次间隔」；
 *   · 「手动输入」补记一段（开始→结束），落库格式同为本地墙钟 `HH:mm:ss`；
 *   · 每次记录后都取一次 5-1-1 分析（每 5 分钟 1 次、每次 ≥1 分钟、持续满 1 小时），
 *     满足就显示红条告警；
 *   · 只有用户第一次动手才建会话（只打开页面不落库，否则首页永远「计时中」）；
 *   · 进页面先接回今天没结束的会话，更早的未结束会话顺手收尾。
 *
 * 🔴 不走 outbox：`contraction` / `contraction_session` 是 append 表，只推 sync 行不会触发
 *    `rollup.syncContraction`，daily_record 的宫缩次数/时长就永远是空的 ——
 *    首页、记录页、统计读的都是 daily_record。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ContractionScreen(app: AppContainer, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var mode by remember { mutableStateOf("auto") }
    var sessionId by remember { mutableStateOf<String?>(null) }
    var isRunning by remember { mutableStateOf(false) }
    var rows by remember { mutableStateOf<List<CxRow>>(emptyList()) }
    var lastDuration by remember { mutableStateOf(0) }
    var lastInterval by remember { mutableStateOf(0) }
    var alert511 by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }

    // 「正在计时」的走字：用**设备单调时钟**的差值，不碰墙上时间（时区不一致也不会歪）
    var elapsedBase by remember { mutableStateOf(0) }
    var baseAtMs by remember { mutableStateOf(0L) }
    var nowTick by remember { mutableStateOf(System.currentTimeMillis()) }

    var manualStart by remember { mutableStateOf<String?>(null) }
    var manualEnd by remember { mutableStateOf<String?>(null) }
    var editingSlot by remember { mutableStateOf<String?>(null) }

    fun toast(msg: String) = Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()

    LaunchedEffect(isRunning) {
        while (isRunning) {
            nowTick = System.currentTimeMillis()
            delay(1000)
        }
    }

    /** 懒建会话：只有真的开始计时 / 保存补记才落一条（与网页端 ensureSession 一致） */
    suspend fun ensureSession(): String? {
        sessionId?.let { return it }
        if (!app.prefs.isPaired) throw IllegalStateException("还没有配对这台设备")
        val pid = app.repo.pregnancyId()
        if (pid.isBlank()) throw IllegalStateException("还没取到孕期信息，请先在「设置」里完成初始设置")
        val data = withContext(Dispatchers.IO) { app.api.createContractionSession(pid) }
        val id = data.optString("id")
        if (id.isBlank()) throw IllegalStateException("初始化失败，计时可能不可用，请返回后重新进入")
        sessionId = id
        rows = emptyList()
        alert511 = false
        return id
    }

    suspend fun refreshAnalysis(id: String) {
        runCatching { withContext(Dispatchers.IO) { app.api.contractionAnalysis(id) } }
            .onSuccess { alert511 = it.optBoolean("is_511_met", false) }
    }

    /**
     * 每次写操作之后都**从服务端重拉明细**，而不是本地拼一行。
     *
     * 为什么必须重拉：一次「停止」可能闭合的是**恢复时那条还开着的记录**，本地再接一行就会把
     * 同一次宫缩显示成两条（第 1 次 `18:06:26 ~ --`、第 2 次 `18:06:26 ~ 18:09:45`，真机踩过）；
     * 手动补记的顺序也由服务端按 start_time 排。列表只认服务端这一份，界面才不会和库里分叉。
     * 相对上一次「距上次间隔」同理只能由服务端算。
     */
    suspend fun reload(id: String) {
        val arr = withContext(Dispatchers.IO) { app.api.contractionItems(id) }
        rows = buildRows(arr)
        rows.lastOrNull { it.end != null }?.let {
            lastDuration = it.duration ?: 0
            it.interval?.let { iv -> lastInterval = iv }
        }
    }

    // 进页面：接回今天还没结束的会话（不新建）
    LaunchedEffect(Unit) {
        if (!app.prefs.isPaired) return@LaunchedEffect
        runCatching {
            val pid = app.repo.pregnancyId()
            if (pid.isBlank()) return@runCatching
            val today = Dates.todayStr()
            val picked = withContext(Dispatchers.IO) {
                val list: JSONArray = app.api.contractionSessions(pid, today)
                val open = (0 until list.length())
                    .mapNotNull { list.optJSONObject(it) }
                    .filter { o ->
                        // end_time 是 JSON null：org.json 的 optString 会返回字符串 "null"
                        val end = o.optString("end_time")
                        (o.isNull("end_time") || end.isBlank() || end == "null") &&
                            o.optString("session_date") == today
                    }
                    // 多条未结束：留 start_time 最晚的（time 字符串可直接比），更早的顺手收尾
                    .sortedBy { it.optString("start_time") }
                if (open.isEmpty()) return@withContext null
                val keep = open.last()
                open.dropLast(1).forEach { s ->
                    runCatching { app.api.endContractionSession(s.optString("id")) }
                }
                val items = app.api.contractionItems(keep.optString("id"))
                CopyResume(keep, items)
            } ?: return@runCatching

            sessionId = picked.session.optString("id")
            rows = picked.rows
            val done = rows.filter { it.end != null }
            done.lastOrNull()?.let {
                lastDuration = it.duration ?: 0
                lastInterval = it.interval ?: 0
            }
            // 最后一条没有 end_time ⇒ 退出时正计到一半，接着走字
            val lastRaw = picked.rawItems.length().let { n -> if (n > 0) picked.rawItems.optJSONObject(n - 1) else null }
            val runningRow = lastRaw?.takeIf {
                val end = it.optString("end_time")
                it.isNull("end_time") || end.isBlank() || end == "null"
            }
            if (runningRow != null) {
                // created_at 是 db 的 datetime('now') = UTC，与设备绝对时钟可直接相减
                val bornMs = dbUtcToMs(runningRow.optString("created_at"))
                elapsedBase = if (bornMs != null) ((System.currentTimeMillis() - bornMs) / 1000).toInt().coerceAtLeast(0) else 0
                baseAtMs = System.currentTimeMillis()
                isRunning = true
            } else {
                isRunning = false
            }
            refreshAnalysis(sessionId!!)
            toast("已恢复今天 ${picked.session.optString("start_time").take(5)} 开始的会话，可以接着计时")
        }
    }

    val liveSeconds: Int? = if (!isRunning) null else
        (elapsedBase + ((nowTick - baseAtMs).coerceAtLeast(0) / 1000)).toInt()

    val judge = Clinical.judgeContraction(
        durationSec = lastDuration.takeIf { it > 0 },
        // 明细里的间隔是**秒**，判读要**分钟** —— 这里少除一次 60 就会把「3 分钟」写成「180 分钟」
        intervalMin = lastInterval.takeIf { it > 0 }?.let { it / 60.0 },
        weeks = app.repo.gestation().takeIf { it.known }?.weeks,
    )

    Column(
        Modifier
            .fillMaxSize()
            .background(if (alert511) Pj.c(0xFFFFF2F0) else MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) {
                Text("关闭", fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.size(12.dp))
            Text("宫缩计时", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(16.dp))

        // 模式切换（网页端 .mode-tabs：整条浅底 + 选中项浮起变白加粗）
        Row(
            Modifier
                .fillMaxWidth()
                .widthIn(max = 400.dp)
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f), RoundedCornerShape(10.dp))
                .padding(3.dp),
        ) {
            ModeTab("自动计时", mode == "auto", Modifier.weight(1f)) { mode = "auto" }
            ModeTab("手动输入", mode == "manual", Modifier.weight(1f)) { mode = "manual" }
        }
        // 网页端 `.mode-tabs` 手机档 `margin-bottom: 16px`（桌面是 24px，手机上永远命中 768 那一档）
        Spacer(Modifier.height(16.dp))

        if (mode == "auto") {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                BigStartButton(isRunning) {
                    if (busy) return@BigStartButton
                    busy = true
                    scope.launch {
                        runCatching {
                            val sid = ensureSession()!!
                            if (isRunning) {
                                withContext(Dispatchers.IO) { app.api.recordContraction(sid, "end") }
                                isRunning = false
                                reload(sid)
                                refreshAnalysis(sid)
                                app.sync.requestSync()
                            } else {
                                withContext(Dispatchers.IO) { app.api.recordContraction(sid, "start") }
                                reload(sid)
                                elapsedBase = 0
                                baseAtMs = System.currentTimeMillis()
                                isRunning = true
                            }
                        }.onFailure {
                            toast(if (isRunning) "结束这次宫缩失败，请重试" else "开始计时失败，请重试")
                        }
                        busy = false
                    }
                }

                if (rows.isNotEmpty() || isRunning) {
                    Spacer(Modifier.height(24.dp))
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.Top,
                    ) {
                        if (isRunning) Stat("正在计时", formatDur(liveSeconds), live = true)
                        if (lastDuration > 0 && !isRunning) Stat("本次持续", formatDur(lastDuration))
                        if (lastInterval > 0) Stat("距上次间隔", formatDur(lastInterval))
                        Stat("总次数", rows.size.toString())
                    }
                }
            }
        } else {
            Column(
                Modifier
                    .fillMaxWidth()
                    .widthIn(max = 400.dp)
                    // 网页端 `.manual-input-section`：白卡 + `0 2px 12px rgba(0,0,0,.06)` 阴影 + 圆角 10
                    .shadow(4.dp, RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(10.dp))
                    .padding(horizontal = 16.dp, vertical = 18.dp),
            ) {
                Text("开始时间", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                TimeBox(manualStart, "选择或输入开始时间") { editingSlot = "start" }
                Text("→", modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp), textAlign = TextAlign.Center, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                Text("结束时间", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                TimeBox(manualEnd, "选择或输入结束时间") { editingSlot = "end" }

                val manualSec = manualDurationSec(manualStart, manualEnd)
                if (manualSec != null && manualSec > 0) {
                    Spacer(Modifier.height(12.dp))
                    Text(
                        "持续 ${formatDur(manualSec)}",
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Pj.c(0xFFFFF5F7), RoundedCornerShape(8.dp))
                            .padding(vertical = 8.dp),
                        textAlign = TextAlign.Center,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }

                Spacer(Modifier.height(14.dp))
                Button(
                    onClick = {
                        val s = manualStart
                        val e = manualEnd
                        val sec = manualDurationSec(s, e)
                        if (s == null || e == null || sec == null || sec <= 0) return@Button
                        if (busy) return@Button
                        busy = true
                        scope.launch {
                            runCatching {
                                val sid = ensureSession()!!
                                withContext(Dispatchers.IO) { app.api.recordContraction(sid, "manual", s, e) }
                                reload(sid)
                                manualStart = null
                                manualEnd = null
                                refreshAnalysis(sid)
                                app.sync.requestSync()
                                toast("已保存")
                            }.onFailure { toast("保存失败，请重试") }
                            busy = false
                        }
                    },
                    enabled = !busy && (manualDurationSec(manualStart, manualEnd) ?: 0) > 0,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    // 网页端禁用态是 `opacity: 0.35`（主色按钮整块变半透明），
                    // Material 默认禁用是灰底 —— 换成主色 0.35 才与网页一致
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.primary,
                        contentColor = Color.White,
                        disabledContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.35f),
                        disabledContentColor = Color.White.copy(alpha = 0.9f),
                    ),
                ) { Text("保存记录", fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
            }
        }

        // 参考判读（不是诊断）：两个模式都能看到 —— 手动补记的人同样需要知道数字意味着什么
        if (judge.level != Clinical.Level.Unknown) {
            Spacer(Modifier.height(16.dp))
            Column(
                Modifier
                    .fillMaxWidth()
                    .widthIn(max = 400.dp)
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                    .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(judge.text, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Pj.c(judge.color))
                Text(judge.detail, fontSize = 12.sp, lineHeight = 18.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        Spacer(Modifier.height(8.dp))
        Text(
            "参考：规律宫缩为持续 ≥${Clinical.CtStandard.laborDurationSec} 秒、间隔 ${Clinical.CtStandard.laborIntervalMin} 分钟内；" +
                "不规律、时强时弱且休息后能缓解的多为假宫缩。是否临产以产科检查为准。",
            modifier = Modifier.widthIn(max = 400.dp),
            fontSize = 11.5.sp,
            lineHeight = 17.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
        )

        if (rows.isNotEmpty()) {
            Spacer(Modifier.height(24.dp))
            Column(Modifier.fillMaxWidth().widthIn(max = 400.dp)) {
                Text("宫缩记录", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(12.dp))
                rows.forEachIndexed { i, c ->
                    // 网页端 `.contraction-item`：`display:flex; flex-wrap:wrap; gap:4px 8px;
                    // padding:8px 10px; font-size:12px`（手机档）。flex-wrap 对应 Compose 的 FlowRow ——
                    // 一条 4 段文字（第N次 / 起止时间 / 持续 / 间隔）在 448dp 上单行放不下时会折到第二行。
                    FlowRow(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.Bottom),
                    ) {
                        Text("第${i + 1}次", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary, modifier = Modifier.widthIn(min = 48.dp))
                        Text("${hmsLabel(c.start)} ~ ${hmsLabel(c.end)}", fontSize = 12.sp)
                        Text("持续 ${formatDur(c.duration)}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFFE74C3C))
                        c.interval?.takeIf { it > 0 }?.let {
                            Text("间隔 ${formatDur(it)}", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f))
                        }
                    }
                    Box(Modifier.fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outline.copy(alpha = 0.15f)))
                }
            }
        }

        if (alert511) {
            Spacer(Modifier.height(16.dp))
            Text(
                "⚠️ 已满足5-1-1法则！建议立即前往医院！",
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 400.dp)
                    .background(Pj.c(0xFFFF4D4F), RoundedCornerShape(10.dp))
                    .padding(vertical = 14.dp),
                textAlign = TextAlign.Center,
                color = Color.White,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }

        if (sessionId != null) {
            Spacer(Modifier.height(24.dp))
            Button(
                onClick = {
                    val sid = sessionId ?: return@Button
                    if (busy) return@Button
                    busy = true
                    scope.launch {
                        runCatching {
                            withContext(Dispatchers.IO) { app.api.endContractionSession(sid) }
                            // 结束会话这一步服务端才把当天汇总写回 daily_record
                            app.sync.requestSync()
                            sessionId = null
                            isRunning = false
                            toast("已结束本次会话")
                            onBack()
                        }.onFailure { toast("结束记录失败，请重试") }
                        busy = false
                    }
                },
                enabled = !busy,
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Pj.c(0xFFC44680)),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 32.dp, vertical = 12.dp),
            ) { Text("结束本次会话", fontSize = 15.sp) }
        }

        Spacer(Modifier.height(24.dp))
    }

    editingSlot?.let { slot ->
        HmsDialog(
            title = if (slot == "start") "开始时间" else "结束时间",
            initial = if (slot == "start") manualStart else manualEnd,
            onConfirm = { value ->
                if (slot == "start") manualStart = value else manualEnd = value
                editingSlot = null
            },
            onDismiss = { editingSlot = null },
        )
    }
}

/** 恢复会话时挑出来的那一份现场 */
private class CopyResume(val session: JSONObject, val rawItems: JSONArray) {
    val rows: List<CxRow> = buildRows(rawItems)
}

/** 服务端明细 → 界面行（只有这一处解析，避免各处口径不一） */
private fun buildRows(raw: JSONArray): List<CxRow> =
    (0 until raw.length()).mapNotNull { i ->
        raw.optJSONObject(i)?.let { o ->
            CxRow(
                start = o.optString("start_time"),
                end = o.strOrNull("end_time"),
                duration = if (o.isNull("duration")) null else o.optInt("duration", 0),
                interval = if (o.isNull("interval_from_prev")) null else o.optInt("interval_from_prev", 0),
            )
        }
    }

/**
 * 取字符串字段，但**把 JSON null 当成 null**。
 * org.json 的 `optString` 遇到 JSON null 会返回字符串 `"null"` —— 直接用会让「还没结束」
 * 的判断全部失效（胎动恢复那次就踩过）。
 */
private fun JSONObject.strOrNull(key: String): String? {
    if (isNull(key)) return null
    val v = optString(key)
    return if (v.isBlank() || v == "null") null else v
}

private data class CxRow(val start: String, val end: String?, val duration: Int?, val interval: Int?)

@Composable
private fun ModeTab(text: String, active: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier
            .background(if (active) MaterialTheme.colorScheme.surface else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            // 网页端手机档 `.mode-tab { padding: 7px 0 }`
            .padding(vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            fontSize = 13.sp,
            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** 网页端圆形大按钮：桌面 180px/30sp/4px，手机两档 —— `≤768` 150px/26sp/3px，`≤480` 130px/22sp */
@Composable
private fun BigStartButton(running: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val accent = if (running) Pj.c(0xFFFF4D4F) else MaterialTheme.colorScheme.primary
    // 448dp（Pixel_10_Pro_XL）命中 `≤480` 这一档：130dp / 22sp
    val compact = LocalConfiguration.current.screenWidthDp <= 480
    Box(
        Modifier
            .size(if (compact) 130.dp else 150.dp)
            .background(if (running) Pj.c(0xFFFFF2F0) else MaterialTheme.colorScheme.surface, CircleShape)
            .border(BorderStroke(3.dp, accent), CircleShape)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (running) "停止" else "开始",
            fontSize = if (compact) 22.sp else 26.sp,
            fontWeight = FontWeight.Bold,
            color = accent,
        )
    }
}

@Composable
private fun Stat(label: String, value: String, live: Boolean = false) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.widthIn(min = 60.dp)) {
        Text(label, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f))
        Spacer(Modifier.height(4.dp))
        Text(
            value,
            fontSize = if (live) 20.sp else 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (live) Pj.c(0xFFFF4D4F) else MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun TimeBox(value: String?, placeholder: String, onClick: () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f), RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 13.dp),
    ) {
        Text(
            value ?: placeholder,
            fontSize = 15.sp,
            color = if (value != null) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
        )
    }
}

/**
 * 时间输入。
 *
 * 网页端用的是 `n-date-picker type=datetime`，但真正落库的只有 `HH:mm:ss`
 * （日期在创建会话时已经固定成今天，补记传日期没有意义）。手机上没有同款控件，
 * 这里就老老实实按 时/分/秒 三段输入 —— 秒很重要（宫缩常见 30~90 秒，
 * 只到分钟会把「45 秒」抹成「0 秒」或「1 分钟」）。
 */
@Composable
private fun HmsDialog(title: String, initial: String?, onConfirm: (String) -> Unit, onDismiss: () -> Unit) {
    val now = java.util.Calendar.getInstance()
    val init = initial?.split(":") ?: emptyList()
    var h by remember { mutableStateOf(init.getOrNull(0)?.trimStart('0')?.ifBlank { "0" } ?: now.get(java.util.Calendar.HOUR_OF_DAY).toString()) }
    var m by remember { mutableStateOf(init.getOrNull(1) ?: now.get(java.util.Calendar.MINUTE).toString().padStart(2, '0')) }
    var s by remember { mutableStateOf(init.getOrNull(2)?.take(2) ?: now.get(java.util.Calendar.SECOND).toString().padStart(2, '0')) }
    val valid = (h.toIntOrNull() ?: -1) in 0..23 &&
        (m.toIntOrNull() ?: -1) in 0..59 &&
        (s.toIntOrNull() ?: -1) in 0..59

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                HmsField(h, { h = it }, "时", Modifier.weight(1f))
                Text(":")
                HmsField(m, { m = it }, "分", Modifier.weight(1f))
                Text(":")
                HmsField(s, { s = it }, "秒", Modifier.weight(1f))
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val hh = (h.toIntOrNull() ?: 0)
                    val mm = (m.toIntOrNull() ?: 0)
                    val ss = (s.toIntOrNull() ?: 0)
                    onConfirm("%02d:%02d:%02d".format(hh, mm, ss))
                },
                enabled = valid,
            ) { Text("确定") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@Composable
private fun HmsField(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier) {
    OutlinedTextField(
        value = value,
        onValueChange = { v -> onChange(v.filter { it.isDigit() }.take(2)) },
        modifier = modifier,
        singleLine = true,
        label = { Text(label, fontSize = 11.sp) },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        textStyle = MaterialTheme.typography.bodyLarge.copy(textAlign = TextAlign.Center),
    )
}

// ---------------- 纯函数口径 ----------------

/** 网页端 formatDuration：0 → '--'；≥1 分钟 → "X分Y秒"，否则 "Y秒" */
private fun formatDur(seconds: Int?): String {
    if (seconds == null || seconds == 0) return "--"
    val min = seconds / 60
    val sec = Math.round((seconds % 60).toFloat()) // 与 JS Math.round(seconds % 60) 一样按秒取整
    return if (min > 0) "${min}分${sec}秒" else "${sec}秒"
}

/** `HH:mm:ss` 之间相差多少秒；任一缺失或非法返回 null（同一天内，跨零点补一天） */
private fun manualDurationSec(start: String?, end: String?): Int? {
    val a = hmsToSec(start) ?: return null
    val b = hmsToSec(end) ?: return null
    val diff = b - a
    return if (diff < 0) diff + 86400 else diff
}

private fun hmsToSec(hms: String?): Int? {
    if (hms.isNullOrBlank()) return null
    val parts = hms.trim().split(":")
    if (parts.size < 2) return null
    val h = parts[0].toIntOrNull() ?: return null
    val m = parts[1].toIntOrNull() ?: return null
    val s = parts.getOrNull(2)?.toIntOrNull() ?: 0
    return h * 3600 + m * 60 + s
}

/**
 * 明细时间显示：后端这一列混着 `HH:MM:SS`（自动计时 / 修复后的手动补记）与
 * ISO（修复前手动补记的老数据）。两种都要能显示，否则整列变成 "Invalid Date"。
 */
private fun hmsLabel(t: String?): String {
    if (t.isNullOrBlank()) return "--"
    if (Regex("^\\d{1,2}:\\d{2}(:\\d{2})?$").matches(t)) return t.take(8)
    return runCatching {
        val iso = t.replace(' ', 'T')
        java.time.OffsetDateTime.parse(iso).toLocalTime().toString().take(8).let {
            if (it.length >= 8) it else it + ":00"
        }
    }.getOrDefault(t)
}

/** `2026-12-13 08:45:30`（db 的 datetime('now')，UTC）→ 毫秒 */
private fun dbUtcToMs(s: String?): Long? =
    if (s.isNullOrBlank()) null else runCatching {
        // ⚠️ LocalDateTime.parse 只吃 ISO 的 'T'，不吃空格（写反过一版，整段静默失败）
        java.time.LocalDateTime.parse(s.trim().replace(' ', 'T').take(19))
            .toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
    }.getOrNull()
