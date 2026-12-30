package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// 网页端 SettingsView.vue 的「推送渠道 ×4」+「推送记录」两段（第 45 轮）。
//
// 与网页端的差别（都是有意的，理由在 README 第 45 轮）：
//   ① Webhook 输入框 / 加签密钥 / 开关 / 勾选项 / 时间选择器 → **只读展示**。
//      原因是 `POST /{channel}/config` 挂 requireAdmin，而设备令牌的 is_admin 恒为 false
//      （middleware/auth.js），手机端就算画了框也保存不了 —— 画一个必然 403 的表单是假功能；
//   ② 「保存 / 清除」两个按钮不做，「测试发送」保留（`POST /push/test/:channel` 服务端不锁，
//      设备令牌能发）；推送记录的「重试」也保留（同一个道理）；
//   ③ 每个渠道底部的配置说明（`.wecom-section` 里的 ch.hint）换成一句统一提示，
//      因为原文写的是「粘贴到上面再点保存」—— 手机上根本没有那个框。

private val PkGreen: Color get() = Pj.c(0xFF07C160)      // .wecom-section 的左边条（四个渠道都是这支绿）
private val PkOkBg: Color get() = Pj.c(0xFFF0F9EB)
private val PkOkInk: Color get() = Pj.c(0xFF529B2E)
private val PkOkBorder: Color get() = Pj.c(0xFFE1F3D8)
private val PkErrBg: Color get() = Pj.c(0xFFFEF0F0)
private val PkErrInk: Color get() = Pj.c(0xFFC45656)
private val PkErrBorder: Color get() = Pj.c(0xFFFDE2E2)
private val PkIdleBg: Color get() = Pj.c(0xFFF4F4F5)
private val PkIdleInk: Color get() = Pj.c(0xFF909399)
private val PkIdleBorder: Color get() = Pj.c(0xFFE9E9EB)
private val PkRowLine: Color get() = Pj.c(0xFFEFE7EF)
private val PkLabelInk: Color get() = Pj.c(0xFF5C5275)
// 第 220 轮：`.push-log-item { background: var(--bg-color-2, #f8fafc) }`、`.push-log-type { color: var(--text-color, #333) }`、
// `.push-log-content { color: var(--text-secondary, #666) }` —— 三个令牌真值分别是 #F6F1EE / #1F1730 / #5C5275，
// 原来抄的是兜底（#F8FAFC / #333333 / #666666）。`.push-log-time` 的 #999 是网页字面量，不改。
private val PkItemBg: Color get() = Pj.c(0xFFF6F1EE)
// 第 213 轮：同 SettingsBackup 的 BkHintInk —— 网页 `.setting-hint` 的量测真值是 #6B6480，
// `#94a3b8` 只是 `var(--text-hint, …)` 的兜底。
private val PkHintInk: Color get() = Pj.c(0xFF6B6480)
private val PkTypeInk: Color get() = Pj.c(0xFF1F1730)
private val PkContentInk: Color get() = Pj.c(0xFF5C5275)
private val PkTimeInk: Color get() = Pj.c(0xFF999999)
private val PkErrorInk: Color get() = Pj.c(0xFFE53E3E)

/** 网页端 `pushChannelMeta` 的四个渠道：顺序、名称、图标都照抄（图标在这里只是标题前的符号）。 */
private class PushChannelMeta(val key: String, val name: String, val icon: String)

private val PUSH_CHANNELS = listOf(
    PushChannelMeta("wecom", "企业微信", "💬"),
    PushChannelMeta("feishu", "飞书", "🐦"),
    PushChannelMeta("dingtalk", "钉钉", "🔹"),
    PushChannelMeta("bark", "Bark", "🔔"),
)

private fun channelName(key: String?): String =
    PUSH_CHANNELS.firstOrNull { it.key == (key ?: "wecom") }?.name ?: (key ?: "企业微信")

/** 网页端 `typeLabel`：daily 每日看板 / test 测试 / checkup 产检提醒 / reminder 提醒 */
private fun pushTypeLabel(type: String?): String = when (type) {
    "daily" -> "每日看板"
    "test" -> "测试"
    "checkup" -> "产检提醒"
    "reminder" -> "提醒"
    else -> type ?: "推送"
}

private fun pushStatusLabel(status: String?): String = when (status) {
    "success" -> "成功"
    "failed" -> "失败"
    else -> "等待中"
}

/**
 * `push_log` 的两个时间字段都是**本地时间**字符串（`services/push-engine.js` 用 localStamp() 写），
 * 所以直接按文本取用：网页端 `formatLogTime` 是 `MM-DD HH:mm`。这里同口径，
 * **不要**当 UTC 去转时区 —— 0.0.35 就是这么把「待推送」显示成快 8 小时的。
 */
private fun pushLogTime(log: JSONObject): String {
    val raw = log.str("pushed_at") ?: log.str("created_at") ?: return ""
    val date = raw.take(10)
    val hm = raw.drop(11).take(5)
    return if (date.length == 10 && hm.length == 5) date.drop(5) + " " + hm else raw
}

/**
 * 设置页的「推送」整段：四张渠道卡 + 推送记录卡（网页端顺序：渠道在前、记录在后）。
 *
 * 做成**一个** `item`（内部再排 12dp 间距）是为了只读一次 `/push/channels`：
 * 推送记录段的显示条件是「至少一个渠道已配置」，两份 state 各读一次会白跑一趟。
 */
@Composable
fun PushSection(app: AppContainer) {
    var channels by remember { mutableStateOf<List<JSONObject>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var reloadKey by remember { mutableStateOf(0) }
    var testing by remember { mutableStateOf<String?>(null) }
    var testResult by remember { mutableStateOf<Pair<String, Pair<Boolean, String>>?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(reloadKey) {
        loadError = null
        withContext(Dispatchers.IO) {
            runCatching { app.api.pushChannels().objects() }
                .onSuccess { channels = it }
                .onFailure {
                    loadError = it.message
                    if (channels == null) channels = emptyList()
                }
        }
    }

    val list = channels ?: emptyList()
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (list.isEmpty()) {
            SectionCard(title = "推送渠道") {
                when {
                    loadError != null -> Text(
                        "读取推送配置失败：" + loadError,
                        lineHeight = 20.8.sp, fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.error,
                    )
                    else -> Text("读取中…", lineHeight = 20.8.sp, fontSize = 13.sp, color = PkHintInk)
                }
            }
        } else {
            // 按网页端 meta 的顺序排，服务端多出来的渠道跟在后面（不丢）
            val byKey = list.associateBy { it.str("channel").orEmpty() }
            val ordered = PUSH_CHANNELS.mapNotNull { byKey[it.key] } +
                list.filter { o -> PUSH_CHANNELS.none { it.key == o.str("channel").orEmpty() } }
            ordered.forEach { ch ->
                val key = ch.str("channel").orEmpty()
                val meta = PUSH_CHANNELS.firstOrNull { it.key == key }
                ChannelCard(
                    ch = ch,
                    meta = meta,
                    testing = testing == key,
                    result = testResult?.takeIf { it.first == key }?.second,
                    onTest = {
                        testing = key
                        scope.launch {
                            val r = withContext(Dispatchers.IO) {
                                runCatching { app.api.testPush(key) }
                            }
                            testing = null
                            testResult = key to r.fold(
                                { true to it },
                                { false to (it.message ?: "发送失败") },
                            )
                        }
                    },
                )
            }

            if (ordered.any { it.optBoolean("configured") }) {
                PushLogCard(app)
            } else {
                SectionCard {
                    Text(
                        "还没有配置任何推送渠道。在 NAS 网页端「设置」里加一个群机器人 Webhook，" +
                            "这里就会出现推送状态与推送记录。",
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = PkHintInk,
                    )
                }
            }
        }
    }
}

/** 一张渠道卡（网页端 `.section.wecom-section`：绿色 4px 左边条 + 标题 + 状态 + 只读各项）。 */
@Composable
private fun ChannelCard(
    ch: JSONObject,
    meta: PushChannelMeta?,
    testing: Boolean,
    result: Pair<Boolean, String>?,
    onTest: () -> Unit,
) {
    val configured = ch.optBoolean("configured")
    val enabled = ch.optBoolean("enabled", true)
    val status = ch.optJSONObject("status")
    val statusOk = status?.optBoolean("success") == true
    val statusMsg = status?.str("message") ?: if (configured) "已配置" else "未配置"
    val name = meta?.name ?: ch.str("name") ?: "推送"
    val icon = meta?.icon ?: "🔔"

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(PkGreen))
            Column(Modifier.padding(15.dp)) {
                Text(
                    "$icon $name 推送",
                    lineHeight = 25.6.sp, fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(10.dp))

                PushTag(
                    text = statusMsg,
                    bg = if (statusOk) PkOkBg else if (configured) PkErrBg else PkIdleBg,
                    ink = if (statusOk) PkOkInk else if (configured) PkErrInk else PkIdleInk,
                    border = if (statusOk) PkOkBorder else if (configured) PkErrBorder else PkIdleBorder,
                )

                if (configured) {
                    Spacer(Modifier.height(6.dp))
                    ReadRow("推送开关", if (enabled) "开" else "关")
                }
                if (configured && enabled) {
                    val checked = buildList {
                        if (ch.optBoolean("push_daily", true)) add("孕期概览")
                        if (ch.optBoolean("push_checkup", true)) add("产检安排")
                        if (ch.optBoolean("push_reminder", true)) add("提醒事项")
                    }
                    ReadRow(
                        "推送内容",
                        if (checked.isEmpty()) "全部未勾选（到点不会推内容）" else checked.joinToString("、"),
                    )
                    ReadRow("用药/补充提醒", if (ch.optBoolean("push_dose", true)) "开" else "关")
                    ReadRow("每日推送时间", ch.str("push_time") ?: "08:00")
                }

                Spacer(Modifier.height(10.dp))
                // 不给按钮旁边挂「只读」二字：紧挨着一个按钮写「只读」会被读成「这个按钮只读」。
                // 「手机端只读」这句话放在卡片底部那行提示里。
                OutlinedButton(
                    onClick = onTest,
                    enabled = configured && !testing,
                    shape = RoundedCornerShape(8.dp),
                    colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(
                        contentColor = Pj.c(0xFF333333),
                    ),
                    border = BorderStroke(1.dp, Pj.c(0xFFD9D9D9)),
                ) {
                    if (testing) {
                        CircularProgressIndicator(
                            Modifier.width(14.dp).height(14.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Spacer(Modifier.width(6.dp))
                    }
                    Text("测试发送", lineHeight = 20.8.sp, fontSize = 13.sp)
                }

                result?.let {
                    Spacer(Modifier.height(10.dp))
                    PushResult(it.first, it.second)
                }

                Spacer(Modifier.height(8.dp))
                Text(
                    "手机端只读：Webhook 地址、开关与时间要在 NAS 网页端「设置 → $name 推送」里由管理员修改。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = PkHintInk,
                )
            }
        }
    }
}

/** 一行只读项（网页端 `.setting-item`：label 72px 灰 + 值），底部 1dp 浅分隔线。
 *  label 用 `widthIn(min = 96.dp)` 而不是固定宽度：网页端是 72px + `flex-shrink: 0`，
 *  长标签（「用药/补充提醒」）自己撑开、值跟着往右让 —— 固定宽度会把两者挤在一起连成一句。 */
@Composable
private fun ReadRow(label: String, value: String) {
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            lineHeight = 22.4.sp, fontSize = 14.sp,
            color = PkLabelInk,
            modifier = Modifier.widthIn(min = 96.dp).padding(end = 12.dp),
        )
        Text(value, lineHeight = 22.4.sp, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
    }
    androidx.compose.material3.HorizontalDivider(
        thickness = 1.dp,
        color = PkRowLine.copy(alpha = 0.7f),
    )
}

/** Naive UI 的 n-tag：小圆角、可换行（状态句常常一长串）。 */
@Composable
private fun PushTag(text: String, bg: Color, ink: Color, border: Color) {
    Surface(
        shape = RoundedCornerShape(4.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Text(
            text,
            fontSize = 12.sp,
            lineHeight = 17.sp,
            color = ink,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
        )
    }
}

/** 测试发送 / 重试结果的单行提示（与备份卡的 `.backup-result` 同一套色；真值见 SettingsBackup.kt 顶部注释）。 */
@Composable
private fun PushResult(ok: Boolean, message: String) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(8.dp),
        color = if (ok) Pj.c(0xFFF1FAF4) else Pj.c(0xFFFDF2F2),
        border = BorderStroke(1.dp, if (ok) Pj.c(0xFFF1FAF4) else Pj.c(0xFFFECACA)),
    ) {
        Text(
            message,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            color = if (ok) Pj.c(0xFF3F7F42) else Pj.c(0xFFB32D2D),
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
        )
    }
}

/**
 * 「推送记录」卡（网页端 `.section` + `.push-log-list`）。
 *
 * 对齐点：默认「全部」、两排筛选（时间 + 渠道）、标题右侧「刷新」、
 * 计数「共 N 条 · 只保留最近 30 天」（满 300 条再加「仅显示最近 300 条」）、
 * 空态「暂无推送记录」、失败行才有「重试」、失败原因红字单列一行、
 * 列表在**区域内部**滚动（网页端 55vh，不把设置页拉得无边无际）。
 */
@Composable
private fun PushLogCard(app: AppContainer) {
    var logs by remember { mutableStateOf<List<JSONObject>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var filter by remember { mutableStateOf("all") }
    var channel by remember { mutableStateOf("") }
    var reloadKey by remember { mutableStateOf(0) }
    var retryingId by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    val scope = rememberCoroutineScope()
    val maxH = (LocalConfiguration.current.screenHeightDp * 0.55f).dp

    LaunchedEffect(reloadKey, filter, channel) {
        loadError = null
        withContext(Dispatchers.IO) {
            runCatching { app.api.pushLogs(filter, channel).objects() }
                .onSuccess { logs = it }
                .onFailure {
                    loadError = it.message
                    if (logs == null) logs = emptyList()
                }
        }
    }

    fun retry(id: String) {
        retryingId = id
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { app.api.retryPush(id) } }
            retryingId = null
            result = r.fold(
                { true to it },
                { false to (it.message ?: "重试失败") },
            )
            reloadKey++
        }
    }

    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("推送记录", lineHeight = 25.6.sp, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.width(6.dp))
            val n = logs?.size ?: 0
            Text(
                if (n >= 300) "共 $n 条（仅显示最近 300 条）· 只保留最近 30 天" else "共 $n 条 · 只保留最近 30 天",
                fontSize = 12.sp,
                color = PkHintInk,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { reloadKey++ }) { Text("刷新", fontSize = 13.sp) }
        }

        Spacer(Modifier.height(4.dp))
        ChipSelector(
            options = listOf("today" to "今天", "week7" to "近7天", "all" to "全部"),
            selected = filter,
            onSelect = { filter = it },
        )
        Spacer(Modifier.height(8.dp))
        ChipSelector(
            options = listOf("" to "全部渠道") + PUSH_CHANNELS.map { it.key to it.name },
            selected = channel,
            onSelect = { channel = it },
        )
        Spacer(Modifier.height(10.dp))

        loadError?.let {
            Text("读取推送记录失败：$it", lineHeight = 19.2.sp, fontSize = 12.sp, color = MaterialTheme.colorScheme.error)
            Spacer(Modifier.height(8.dp))
        }

        val current = logs
        when {
            current == null -> Text("读取中…", lineHeight = 20.8.sp, fontSize = 13.sp, color = PkHintInk)
            current.isEmpty() -> Text(
                "暂无推送记录",
                lineHeight = 20.8.sp, fontSize = 13.sp,
                color = PkTimeInk,
                modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
            )
            else -> Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = maxH)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                current.forEach { log ->
                    val id = log.str("id").orEmpty()
                    PushLogItem(
                        log = log,
                        retrying = retryingId == id,
                        onRetry = { retry(id) },
                    )
                }
            }
        }

        result?.let {
            Spacer(Modifier.height(10.dp))
            PushResult(it.first, it.second)
        }

        Spacer(Modifier.height(10.dp))
        Text(
            "「重试」会原样重发那条记录（正文与渠道都由 NAS 决定）；每天到「每日推送时间」自动推，失败会自己重试。",
            fontSize = 12.sp,
            lineHeight = 18.sp,
            color = PkHintInk,
        )
    }
}

/** 一条推送记录（网页端 `.push-log-item`）。内容单占一行是为了手机上不把标签挤成一团。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PushLogItem(log: JSONObject, retrying: Boolean, onRetry: () -> Unit) {
    val status = log.str("status")
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(8.dp),
        color = PkItemBg,
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                PushTag(
                    channelName(log.str("channel")),
                    // 第 220 轮：网页渠道标签是 `n-tag :bordered="false" style="background:var(--bg-elev);color:var(--text-secondary)"`，
                    // --bg-elev 真值 #FFFAFD（深色 #221D3B）。原来用的 #F6F0F6 + #EFE7EF 描边是自拟的。
                    bg = Pj.c(0xFFFFFAFD),
                    ink = PkLabelInk,
                    border = Pj.c(0xFFFFFAFD),   // bordered=false：描边同底色，等于不画
                )
                PushTag(
                    pushStatusLabel(status),
                    bg = when (status) {
                        "success" -> PkOkBg
                        "failed" -> PkErrBg
                        else -> PkIdleBg
                    },
                    ink = when (status) {
                        "success" -> PkOkInk
                        "failed" -> PkErrInk
                        else -> PkIdleInk
                    },
                    border = when (status) {
                        "success" -> PkOkBorder
                        "failed" -> PkErrBorder
                        else -> PkIdleBorder
                    },
                )
                Text(
                    pushTypeLabel(log.str("push_type")),
                    lineHeight = 19.2.sp, fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = PkTypeInk,
                )
            }

            val content = log.str("push_content").orEmpty()
            if (content.isNotBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(
                    content,
                    lineHeight = 19.2.sp, fontSize = 12.sp,
                    color = PkContentInk,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Row(
                Modifier.fillMaxWidth().padding(top = 4.dp),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(pushLogTime(log), lineHeight = 17.6.sp, fontSize = 11.sp, color = PkTimeInk)
                if (status == "failed") {
                    TextButton(onClick = onRetry, enabled = !retrying) {
                        if (retrying) {
                            CircularProgressIndicator(
                                Modifier.width(12.dp).height(12.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Spacer(Modifier.width(4.dp))
                        }
                        Text("重试", fontSize = 12.sp)
                    }
                }
            }

            log.str("error_message")?.takeIf { it.isNotBlank() }?.let {
                Text(it, fontSize = 11.sp, lineHeight = 16.sp, color = PkErrorInk)
            }
        }
    }
}

/** 只为让 `intOrNull` 的导入成立：推送记录里的 `limit` 口径偶尔要看（300 / 2000），保留同款解析。 */
@Suppress("unused")
private fun pushLimitOf(v: JSONObject): Int? = v.intOrNull("limit")
