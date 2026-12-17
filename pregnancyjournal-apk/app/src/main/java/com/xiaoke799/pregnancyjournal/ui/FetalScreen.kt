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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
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
 * 胎动计数（对齐 `frontend/src/views/FetalMovementCounterView.vue`）。
 *
 * 与网页端同一套行为：
 *   · 进页面先接回今天还没结束的那次计数（多条未结束留最晚的一条，更早的顺手收尾）；
 *   · 「开始计数」建会话，「记录胎动」逐次追加，「结束计数」补 end_time ——
 *     服务端在这一步把当天汇总写回 daily_record，首页/记录/统计才看得到；
 *   · 数着数着实时折算「每小时几次」，不足 1 分钟不折算（那会得出荒谬数字）。
 *
 * 🔴 这里**不走 outbox**：`fetal_movement_session` 是 append 表，光推 sync 行不会触发
 *    上面的汇总，网页端就永远是空的。所以照网页端走业务接口（REST + HMAC 签名）。
 */
@Composable
fun FetalScreen(app: AppContainer, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var sessionId by remember { mutableStateOf<String?>(null) }
    var kickCount by remember { mutableIntStateOf(0) }
    var isRunning by remember { mutableStateOf(false) }
    var startTime by remember { mutableStateOf<String?>(null) }
    var starting by remember { mutableStateOf(false) }
    var recording by remember { mutableStateOf(false) }
    var ending by remember { mutableStateOf(false) }
    var nowTick by remember { mutableStateOf(System.currentTimeMillis()) }

    /**
     * 「已计多久」的基准：**以 NAS 的时间为准**。
     *
     * 会话的 `start_time` 是服务端本地墙上时间，若拿手机时钟直接相减，
     * 手机时区/时间不准（模拟器默认 UTC 就差了 8 小时）会算出「已计 960 分」这种数字。
     * 所以开局先问 NAS 现在几点（`/sync/state` 的 server_time），把差值固定成基准，
     * 之后每秒只在本地往上加 —— 手机时间再不准，也只影响走字快慢，不会整体错位。
     */
    var elapsedBase by remember { mutableStateOf<Int?>(null) }
    var baseAtMs by remember { mutableStateOf(0L) }

    // 「已计多久」要能走字：只有每秒变化的 state 参与计算，computed 才会重算
    LaunchedEffect(isRunning) {
        while (isRunning) {
            nowTick = System.currentTimeMillis()
            delay(1000)
        }
    }

    fun toast(msg: String) = Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()

    // 进页面：接回今天还没结束的会话
    // 🔴 网络调用必须切到 IO：LaunchedEffect 跑在 Main，HttpURLConnection 在上面会抛
    //    NetworkOnMainThreadException（message 为 null，界面上只剩一句「网络请求失败」）
    LaunchedEffect(Unit) {
        if (!app.prefs.isPaired) return@LaunchedEffect
        runCatching {
            val pregnancyId = app.repo.pregnancyId()
            if (pregnancyId.isBlank()) return@runCatching
            val today = Dates.todayStr()
            val picked = withContext(Dispatchers.IO) {
                val list: JSONArray = app.api.fetalSessions(pregnancyId, today)
                val open = (0 until list.length())
                    .mapNotNull { list.optJSONObject(it) }
                    // ⚠️ end_time 是 JSON null，org.json 的 optString 会把它变成字符串 "null"，
                    //    只判 isBlank() 会漏 → 会话永远接不回来。两个都要判。
                    .filter { o ->
                        val end = o.optString("end_time")
                        (o.isNull("end_time") || end.isBlank() || end == "null") &&
                            o.optString("session_date") == today
                    }
                    .sortedBy { it.optString("start_time") }
                if (open.isEmpty()) return@withContext null
                val keep = open.last()
                // 更早的未结束会话顺手收尾，别让它们永远挂着（首页会一直显示「计时中」）
                open.dropLast(1).forEach { s ->
                    runCatching { app.api.endFetalSession(s.optString("id")) }
                }
                val kickRows = app.api.fetalKicks(keep.optString("id"))
                ResumePick(
                    session = keep,
                    kickCount = kickRows.length(),
                    firstKickTs = kickRows.optJSONObject(0)?.optString("timestamp"),
                )
            } ?: return@runCatching
            sessionId = picked.session.optString("id")
            startTime = picked.session.optString("start_time").ifBlank { null }
            kickCount = if (picked.kickCount > 0) picked.kickCount else picked.session.optInt("total_count", 0)

            // 「已计多久」必须落在**绝对时间**上：
            //   · 胎动明细的 timestamp 是 UTC ISO（`new Date().toISOString()`）；
            //   · 会话的 created_at 是 db 的 datetime('now')，也是 UTC；
            //   · 而 start_time（16:45）是服务端**本地**墙上时间，直接和手机钟相减，
            //     在时区不一致时会算出「已计 962 分」这种数字（模拟器默认 GMT 就踩到了）。
            // 所以优先用第一条胎动的时刻做起点，没胎动才退回 created_at。
            val bornMs = picked.firstKickTs?.let(::isoUtcToMs)
                ?: dbUtcToMs(picked.session.optString("created_at"))
            if (bornMs != null) {
                elapsedBase = ((System.currentTimeMillis() - bornMs) / 1000).toInt().coerceAtLeast(0)
                baseAtMs = System.currentTimeMillis()
            }
            isRunning = true
            toast("已恢复今天 ${startTime?.take(5) ?: ""} 开始的计数，可以接着数")
        }
    }

    val elapsedSeconds: Int? = run {
        if (!isRunning) return@run null
        val base = elapsedBase
        if (base != null && baseAtMs > 0) {
            // 基准来自 NAS 的时钟，本地只负责每秒往上加
            base + ((nowTick - baseAtMs) / 1000).toInt()
        } else {
            // 拿不到 NAS 时间才退回手机时钟（此时若手机时区不准，数字会偏，属已知取舍）
            val s = hmsToSec(startTime) ?: return@run null
            val cal = java.util.Calendar.getInstance().apply { timeInMillis = nowTick }
            val nowSec = cal.get(java.util.Calendar.HOUR_OF_DAY) * 3600 +
                cal.get(java.util.Calendar.MINUTE) * 60 + cal.get(java.util.Calendar.SECOND)
            wrapDay(nowSec - s)
        }
    }

    val elapsedText = elapsedSeconds?.let { t ->
        val m = t / 60
        val s = t % 60
        if (m > 0) "$m 分 $s 秒" else "$s 秒"
    } ?: ""

    // 不足 1 分钟一律不折算：数 3 次只过 20 秒 ⇒ 540 次/小时，除了吓人没有意义
    val judge = Clinical.judgeFetalMovement(
        count = kickCount,
        durationMin = elapsedSeconds?.takeIf { it >= 60 }?.let { it / 60.0 },
        weeks = app.repo.gestation().takeIf { it.known }?.weeks,
    )

    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .padding(20.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack) {
                Text("关闭", fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.size(12.dp))
            Text("胎动计数", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(32.dp))

        Column(Modifier.weight(1f).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                kickCount.toString(),
                fontSize = 96.sp,
                lineHeight = 104.sp,
                fontWeight = FontWeight.ExtraBold,
                color = MaterialTheme.colorScheme.primary,
            )
            Text(
                "胎动次数",
                fontSize = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(32.dp))

            KickButton(
                enabled = isRunning,
                onClick = {
                    val sid = sessionId
                    if (sid == null || recording) return@KickButton
                    recording = true
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { app.api.recordKick(sid) } }
                            .onSuccess {
                                kickCount += 1
                                // 每记一次就刷一次首页/记录（服务端这一步已经写过 daily_record 汇总）
                                app.sync.requestSync()
                            }
                            .onFailure { toast(it.message ?: "记录胎动失败，请重试") }
                        recording = false
                    }
                },
            )

            if (startTime != null) {
                Spacer(Modifier.height(24.dp))
                Text(
                    buildString {
                        append("开始时间：${startTime!!.take(5)}")
                        if (isRunning) append(" · 已计 $elapsedText")
                    },
                    fontSize = 14.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
                )
            }

            if (isRunning && judge.level != Clinical.Level.Unknown) {
                Spacer(Modifier.height(12.dp))
                Column(
                    Modifier
                        .widthIn(max = 320.dp)
                        .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(10.dp))
                        .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.25f), RoundedCornerShape(10.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(judge.text, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Pj.c(judge.color))
                    Text(judge.detail, fontSize = 12.sp, lineHeight = 18.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }

            Spacer(Modifier.height(10.dp))
            Text(
                "参考：孕 ${Clinical.FmStandard.startWeek} 周起每天早、中、晚各数 1 小时，" +
                    "正常每小时 ≥${Clinical.FmStandard.perHourNormal} 次（12 小时累计 ≥" +
                    "${Clinical.FmStandard.per12hNormal} 次）；明显比平时少一半以上请及时就医。",
                modifier = Modifier.widthIn(max = 320.dp),
                fontSize = 11.5.sp,
                lineHeight = 17.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
            )
        }

        Spacer(Modifier.height(24.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            if (!isRunning) {
                Button(
                    onClick = {
                        if (starting) return@Button
                        starting = true
                        scope.launch {
                            runCatching {
                                if (!app.prefs.isPaired) throw IllegalStateException("还没有配对这台设备")
                                val pid = app.repo.pregnancyId()
                                if (pid.isBlank()) throw IllegalStateException("还没取到孕期信息，请先在「设置」里完成初始设置")
                                withContext(Dispatchers.IO) { app.api.createFetalSession(pid) }
                            }.onSuccess { data ->
                                sessionId = data.optString("id")
                                kickCount = 0
                                startTime = data.optString("start_time").ifBlank { null }
                                elapsedBase = 0
                                baseAtMs = System.currentTimeMillis()
                                isRunning = true
                            }.onFailure { toast("开始计数失败：${it.message ?: "请检查网络后重试"}") }
                            starting = false
                        }
                    },
                    enabled = !starting,
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 32.dp, vertical = 12.dp),
                ) { Text(if (starting) "正在开始…" else "开始计数", fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
            } else {
                Button(
                    onClick = {
                        val sid = sessionId
                        if (sid == null) { toast("还没开始计数"); return@Button }
                        if (ending) return@Button
                        ending = true
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { app.api.endFetalSession(sid) } }
                                .onSuccess {
                                    isRunning = false
                                    sessionId = null
                                    elapsedBase = null
                                    baseAtMs = 0L
                                    // 结束这一步服务端才把当天汇总写回 daily_record，
                                    // 拉一次让首页「胎动 N 次」立刻变（不用等 3 分钟轮询）
                                    app.sync.requestSync()
                                    toast("已记录 $kickCount 次胎动")
                                    onBack()
                                }
                                .onFailure { toast("结束计数失败，请重试：${it.message ?: ""}") }
                            ending = false
                        }
                    },
                    enabled = !ending,
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Pj.c(0xFFC44680)),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 32.dp, vertical = 12.dp),
                ) { Text(if (ending) "正在结束…" else "结束计数", fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}

/**
 * 网页端的圆形大按钮：160px、4px 主色描边、白底粉字。
 * 禁用态**不用 opacity**（会把文字和边框一起淡化，对比度掉到 2.4:1），
 * 改成显式弱化色：文字 hint 灰、边框变淡、底色下沉、去掉阴影。
 */
@Composable
private fun KickButton(enabled: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val textColor = if (enabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f)
    val borderColor = if (enabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)
    val bg = if (enabled) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
    Box(
        Modifier
            .size(160.dp)
            .background(bg, CircleShape)
            .border(BorderStroke(4.dp, borderColor), CircleShape)
            .clickable(
                interactionSource = interaction,
                indication = null,
                enabled = enabled,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Text("记录胎动", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = textColor)
    }
}

/** 恢复会话时挑出来的那一份现场 */
private data class ResumePick(val session: JSONObject, val kickCount: Int, val firstKickTs: String?)

/** 'HH:mm:ss' 混在 ISO 串里时也能剥出当日秒数（服务端 start_time 是纯 'HH:MM:SS'） */
private fun hmsToSec(hms: String?): Int? {
    if (hms.isNullOrBlank()) return null
    val parts = hms.trim().split(":")
    if (parts.size < 2) return null
    val h = parts[0].toIntOrNull() ?: return null
    val m = parts[1].toIntOrNull() ?: return null
    val s = parts.getOrNull(2)?.toIntOrNull() ?: 0
    return h * 3600 + m * 60 + s
}

/** 跨零点补一天：数胎动常在晚间，23:58 开始、00:03 结束不能被算成负数 */
private fun wrapDay(diff: Int): Int = if (diff < 0) diff + 86400 else diff

/** `2026-12-13T08:45:39.123Z`（胎动明细的 timestamp）→ 毫秒 */
private fun isoUtcToMs(s: String?): Long? =
    if (s.isNullOrBlank()) null else runCatching { java.time.Instant.parse(s).toEpochMilli() }.getOrNull()

/** `2026-12-13 08:45:30`（db 的 datetime('now')，UTC）→ 毫秒 */
private fun dbUtcToMs(s: String?): Long? =
    if (s.isNullOrBlank()) null else runCatching {
        // ⚠️ LocalDateTime.parse 只吃 ISO 的 'T'，不吃空格（这里之前写反了，导致兜底永远 null）
        java.time.LocalDateTime.parse(s.trim().replace(' ', 'T').take(19))
            .toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
    }.getOrNull()

/** 保留给「今天的记录」用：把 sessions JSONArray 转成可读摘要（记录页后续复用） */
internal fun fetalSessionSummary(row: JSONObject): String {
    val start = row.optString("start_time").take(5)
    val end = row.optString("end_time").take(5).ifBlank { "未结束" }
    return "$start – $end · ${row.optInt("total_count", 0)} 次"
}
