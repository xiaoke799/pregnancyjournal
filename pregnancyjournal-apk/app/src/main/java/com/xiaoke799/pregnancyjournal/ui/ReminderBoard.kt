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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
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
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.serverReasonOrNull
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/** 第 262 轮：与服务端 `services/reminder-rules.js` 的 `TITLE_MAX` 同一份（标题上限） */
private const val REMINDER_TITLE_MAX = 200

/**
 * 码点数（服务端 `codePointLength` 同口径）：emoji 算 1 个字。
 * 用 UTF-16 `length` 数会把一个 emoji 数成 2，同样 200 字的标题在两端会给出不同判据。
 */
private fun cpLen(s: String): Int = s.codePointCount(0, s.length)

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
    /** 第 275 轮：`today_todos` 那一份服务端数据还在读（首页 `GET /dashboard` 还没回来） */
    serverLoading: Boolean = false,
    /** 第 279 轮：读完了但没读到 —— 布尔换成档位（断网 / 5xx / 4xx / 令牌 / 时钟），文案由 `FailLine` 分档出 */
    serverFail: FailKind? = null,
    /** 4xx 时服务端那句中文 message（`FailKind.Rejected` 直接透出，见 net/Errors.kt） */
    serverDetail: String? = null,
    /** 页面给的「再读一次」（首页 `dashKick++`）；不该重试的两档（令牌失效 / 证书）按钮不出现 */
    onRetryDash: (() -> Unit)? = null,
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
    // 第 262 轮：两个就地失败位（不再只靠 Toast —— Toast 一飘过就没人知道刚发生了什么）
    var addErr by remember { mutableStateOf<String?>(null) }
    var pushErr by remember { mutableStateOf<String?>(null) }

    val todayCount = pending.count { it.days == 0 }
    val upcomingCount = pending.size - todayCount

    fun toast(text: String) {
        android.widget.Toast.makeText(ctx, text, android.widget.Toast.LENGTH_SHORT).show()
    }

    /**
     * 看板「推送消息」（网页端 `pushToWecom` → `POST /push/daily-push`，推到所有已启用渠道）。
     *
     * 第 262 轮：失败按 `FailKind` 分档。原来不分档，一律「推送失败，请先在设置页检查推送配置」——
     * 飞行模式下会把「手机没网」说成「配置有问题」，用户会跑去改一个没坏的配置。
     * 推送是**主动动作**、没有 outbox 兜底，所以断网档必须明说「不会自动重发，联网后再点一次」。
     */
    fun push() {
        if (pushing) return
        pushing = true
        pushErr = null
        scope.launch {
            val res = runCatching {
                withContext(Dispatchers.IO) { app.api.pushDaily(app.repo.pregnancyId()) }
            }
            pushing = false
            res.onSuccess { r ->
                if (r.optInt("code", -1) == 0) {
                    toast(r.optString("message").ifBlank { "每日看板已推送" })
                } else {
                    // 服务端 200 但 code != 0：这是业务拒绝（比如没有任何启用渠道），message 就是原话
                    pushErr = r.optString("message").ifBlank { "推送失败：NAS 没有返回原因" }
                }
            }.onFailure { e ->
                pushErr = when (e.failKind()) {
                    FailKind.Offline -> "连不上 NAS —— 这条推送没发出去（推送不会自动重发，联网后再点一次）"
                    FailKind.ServerDown -> "NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点一次"
                    FailKind.Rejected -> e.serverReasonOrNull() ?: "NAS 拒绝了这次推送，请到设置页看推送配置"
                    FailKind.Auth -> "这台设备的配对已失效 —— 到设置页重新配对后再推"
                    FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，再点一次"
                    FailKind.Tls -> e.serverReasonOrNull()
                        ?: "NAS 的 HTTPS 证书校验没通过 —— 到设置页「连接」卡清除证书信任后重新配对"
                    FailKind.Unknown -> e.serverReasonOrNull() ?: "推送失败，请先在设置页检查推送配置"
                }
            }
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
                    .onFailure { toast(it.serverReasonOrNull() ?: "操作失败") }
            }
            item.localRow != null -> {
                runCatching { app.repo.setReminderDone(item.id, true) }
                    .onSuccess { toast("已完成") }
                    .onFailure { toast(it.serverReasonOrNull() ?: "操作失败") }
            }
            else -> toast("这条还没同步到本机，请先在设置里同步一次")
        }
    }

    fun add() {
        val text = newTitle.trim()
        if (text.isEmpty()) return
        // 第 262 轮：200 码点上限就地拦（与 Repository 同一口径）。
        // 以前这里一条上限都没有 —— reminder 走 outbox，服务端 reminder-rules 不会触发，
        // 于是 300 字的标题能一路写进 NAS，网页端照原样显示。
        val n = cpLen(text)
        if (n > REMINDER_TITLE_MAX) {
            addErr = "提醒内容最多 $REMINDER_TITLE_MAX 字（现在 $n 字）"
            return
        }
        addErr = null
        runCatching { app.repo.addReminder(text, newDate, newTime) }
            .onSuccess {
                newTitle = ""
                newTime = ""
                toast("已添加")
            }
            .onFailure { addErr = it.serverReasonOrNull() ?: "添加失败" }
    }

    // `.section` 手机档真值：圆角 12、内边距 14、1dp 淡描边 + 轻阴影（DashboardView.vue 1632–1636 行）
    val shape = RoundedCornerShape(12.dp)
    Surface(
        modifier = Modifier.fillMaxWidth().shadow(1.dp, shape),
        shape = shape,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "提醒看板",
                    fontSize = 15.5.sp,
                    // 第 216 轮：网页 `.section-header h3{line-height:1.3}` = 20.15px（430 实测），
                    // 只给 fontSize 时 Compose 会继承 24sp 的**绝对**行高（L-328），卡头多出 3.9dp。
                    lineHeight = 20.15.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.15).sp,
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
                        color = Pj.c(0xFF6B6480),
                        maxLines = 1,
                    )
                    Spacer(Modifier.width(8.dp))
                    // 网页端 `n-button size=tiny`「推送消息」：430 实测 60×40、br8、`padding:0 6px`、
                    // 字 12/600 色 `#5C5275`、透明底 + 1px 淡描边（原来是无边框的 M3 TextButton，30 高）
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = Color.Transparent,
                        border = BorderStroke(1.dp, Pj.c(0xFFEFE7EF)),
                        modifier = Modifier.clickable(enabled = !pushing) { push() },
                    ) {
                        Box(
                            Modifier.height(40.dp).padding(horizontal = 6.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                if (pushing) "推送中…" else "推送消息",
                                fontSize = 12.sp,
                                lineHeight = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Pj.c(0xFF5C5275),
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(14.dp))

            // 推送失败就地一条（带「再试一次」）：推送没有 outbox 兜底，用户必须看见它没发出去
            pushErr?.let { msg ->
                Row(
                    Modifier.fillMaxWidth().padding(bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        msg,
                        modifier = Modifier.weight(1f),
                        fontSize = 12.sp,
                        lineHeight = 16.8.sp,
                        color = MaterialTheme.colorScheme.error,
                    )
                    TextButton(onClick = { push() }, enabled = !pushing) {
                        Text("再试一次", fontSize = 12.sp)
                    }
                }
            }

            // 第 275 轮：空态 / 加载态 / 读失败态分开（第 274 轮孪生轮实拍：回前台后看板先闪一行
            // 「暂无提醒，快添加一条吧」，3 秒后 4 条提醒才出现 —— 用户会以为提醒被清空了）。
            // 现在只在这三种情况里挑一种：还在读 → 正在读取；读完为空 → 空态；读完但没读到 → 说明本机为空的边界。
            if (items.isEmpty()) {
                when {
                    serverLoading -> {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(vertical = 8.dp)
                                .semantics { liveRegion = LiveRegionMode.Polite },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CircularProgressIndicator(
                                Modifier.size(12.dp),
                                strokeWidth = 1.5.dp,
                                color = Pj.c(0xFF9C93AC),
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                "正在读取提醒…",
                                fontSize = 12.sp,
                                lineHeight = 19.2.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    // 第 279 轮：不再是「断网或 NAS 不可用」一句话 —— 分档文案 + 可点的「重试」。
                    // 下面那句仍要说清「本机没有 ≠ NAS 上没有」，否则用户会以为提醒被清空了。
                    serverFail != null -> Column(
                        Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp),
                    ) {
                        FailLine(
                            kind = serverFail,
                            detail = serverDetail,
                            subject = "提醒",
                            onRetry = onRetryDash,
                        )
                        Text(
                            "本机没有提醒；下方仍可直接添加一条",
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    else -> EmptyHint("暂无提醒，快添加一条吧")
                }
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
                                            .onFailure { toast(it.serverReasonOrNull() ?: "操作失败") }
                                    } else {
                                        runCatching { app.repo.setReminderDone(item.id, false) }
                                            .onSuccess { toast("已取消完成") }
                                            .onFailure { toast(it.serverReasonOrNull() ?: "操作失败") }
                                    }
                                },
                                onOpen = { item.localRow?.let { editing = it } },
                            )
                        }
                    }
                }
                // 第 216 轮：网页 `.plan-list{margin-bottom:10px}`（430 实测卡高 619.9 = pad28 + head40 +
                // 14 + list413.9 + 10 + quick112），原来是 12dp 多出 2。
                Spacer(Modifier.height(10.dp))
            }

            // 快捷添加：网页端在 ≤768px 时是「标题整行 + 日期/时间各半 + 按钮整行」
            // 第 210 轮：标题框与下面两个小框同款（网页 `n-input size=small` 28 高 / br8 / #FFFAFD / #EFE7EF），
            // 原来用 M3 `OutlinedTextField`（48 高、棕色描边）比网页高一大截。
            Surface(
                shape = RoundedCornerShape(8.dp),
                color = Pj.c(0xFFFFFAFD),
                border = BorderStroke(1.dp, Pj.c(0xFFEFE7EF)),
                modifier = Modifier.fillMaxWidth(),
            ) {
                androidx.compose.foundation.text.BasicTextField(
                    value = newTitle,
                    onValueChange = { newTitle = it; if (addErr != null) addErr = null },
                    singleLine = true,
                    textStyle = androidx.compose.ui.text.TextStyle(
                        fontSize = 14.sp,
                        color = Pj.c(0xFF1F1730),
                    ),
                    cursorBrush = androidx.compose.ui.graphics.SolidColor(Pj.c(0xFFC44680)),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { add() }),
                    modifier = Modifier.height(28.dp).padding(horizontal = 8.dp),
                    decorationBox = { inner ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (newTitle.isEmpty()) {
                                Text("添加提醒...", lineHeight = 22.4.sp, fontSize = 14.sp, color = Pj.c(0xFFB7B0C4))
                            }
                            inner()
                        }
                    },
                )
            }
            // 第 262 轮：接近上限时给计数，超了给红字（不再静默拦，也不只弹一次 Toast）
            val titleLen = cpLen(newTitle.trim())
            when {
                addErr != null -> Text(
                    addErr.orEmpty(),
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    fontSize = 12.sp,
                    lineHeight = 16.8.sp,
                    color = MaterialTheme.colorScheme.error,
                )
                titleLen > REMINDER_TITLE_MAX - 20 -> Text(
                    "$titleLen / $REMINDER_TITLE_MAX",
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    fontSize = 12.sp,
                    // 超了就是红字：只靠按钮变灰会让人以为是「没填」，看不出是「填太多」
                    color = if (titleLen > REMINDER_TITLE_MAX) MaterialTheme.colorScheme.error
                    else Pj.c(0xFF6B6480),
                )
            }
            Spacer(Modifier.height(8.dp))
            // 网页端 ≤768px 的 `.quick-add-row` 是两列网格（1479–1485 行）：
            // 日期与时间各占一半，按钮整行；日期的显示值是完整 `yyyy-MM-dd`（原来是 MM-DD，与真源差一格），
            // 时间的 `n-select clearable` 把 ✕ 做在**框内**，不再另起一个「清除」按钮把网格挤成三列。
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                SmallField(
                    value = newDate,
                    modifier = Modifier.weight(1f),
                    onOpen = { newDatePick = true },
                )
                SmallField(
                    value = newTime.ifBlank { "时间" },
                    muted = newTime.isBlank(),
                    modifier = Modifier.weight(1f),
                    onOpen = { newTimePick = true },
                    onClear = if (newTime.isNotBlank()) ({ newTime = "" }) else null,
                )
            }
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = { add() },
                modifier = Modifier.fillMaxWidth().height(40.dp),
                shape = RoundedCornerShape(8.dp),   // 网页 `n-button` 的 br 8，不是 20 的胶囊
                // 第 262 轮：超上限直接禁用（与上方红字同一口径），点了也不会有请求
                enabled = newTitle.trim().isNotEmpty() && cpLen(newTitle.trim()) <= REMINDER_TITLE_MAX,
            ) { Text("添加", fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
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

/**
 * 日期 / 时间两个小框：对应网页端 `n-date-picker` / `n-select` 的 `size=small`。
 * `onClear` 非空时在框内右侧画一个 ✕（= `n-select` 的 `clearable`），点它只清时间、不打开选择器。
 */
@Composable
private fun SmallField(
    value: String,
    modifier: Modifier = Modifier,
    muted: Boolean = false,
    onOpen: () -> Unit,
    onClear: (() -> Unit)? = null,
) {
    // 第 210 轮按 430 真值改：网页 `n-input size=small` / `n-date-picker` / `n-select` 的框是
    // **28px 高、br8、底 `--bg-elev #FFFAFD`、1px `--border-color #EFE7EF`、字 14**。
    // 之前用 M3 `OutlinedButton` 承担这个框：M3 会强制 48dp 触摸高度、描边取 `outline`（偏棕的 #B9A6A1），
    // 于是这一行比网页高一倍、边框也重一档。改成 Surface + clickable，才能做出 28dp。
    // 第 341 轮：框还是 28dp，但外面套一层 48dp 的命中区（原先 28dp 高的框就是全部触控范围，点偏就点不到）。
    Box(
        modifier.heightIn(min = 48.dp).clickable(onClick = onOpen),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(8.dp),
            color = Pj.c(0xFFFFFAFD),
            border = BorderStroke(1.dp, Pj.c(0xFFEFE7EF)),
        ) {
            Row(
                Modifier.height(28.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    value,
                    lineHeight = 22.4.sp, fontSize = 14.sp,
                    color = if (muted) Pj.c(0xFFB7B0C4) else Pj.c(0xFF1F1730),
                    maxLines = 1,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (onClear != null) {
                    Text(
                        "✕",
                        fontSize = 11.sp,
                        color = Pj.c(0xFF6B6480),
                        modifier = Modifier
                            .padding(start = 4.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onClear)
                            .padding(2.dp),
                    )
                }
            }
        }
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
        // 第 216 轮：网页 `.plan-item.is-completed{background:var(--border-color-soft,#f1f5f9)}`，
        // 这个令牌在浅色下是 **#F6F0F6**（暖紫灰），不是兜底的 #F1F5F9（冷灰蓝）。
        isDone -> Pj.c(0xFFF6F0F6)
        // `is-today{background:var(--bg-tint-cream,#fef3c7)}`：令牌实测 **rgb(255,249,236)=#FFF9EC**
        // （430 截图取色 (254,243,199) 说明 App 之前用的正是兜底 #FEF3C7，今天那条比网页黄一档）。
        days == 0 -> Pj.c(0xFFFFF9EC)
        // 第 210 轮：网页 `.plan-item{background:var(--bg-color-2)}`，这个令牌在亮色下实测
        // `rgb(246,241,238)` = #F6F1EE（暖灰），不是 CSS 兜底值 #f8fafc（冷灰蓝）。
        // 之前照兜底值取 #F8FAFC，整排条目在白卡上发蓝、和网页的暖灰差一档。
        else -> Pj.c(0xFFF6F1EE)
    }
    // 网页端 `.plan-item.is-past { opacity: .6 }` / `.is-completed { opacity: .55 }`：
    // 过期与已完成的整行都要压暗（原来只把标题变色，行里其它文字还是实色）
    val rowAlpha = when {
        isDone -> 0.55f
        days != null && days < 0 -> 0.6f
        else -> 1f
    }
    // 第 210 轮：网页 `.plan-title{color:var(--text-color)}` = #1F1730、`.plan-meta{color:var(--text-hint)}`
    // = #6B6480（实测）；之前取的是 CSS 兜底值 #1e293b / #94a3b8（偏冷灰），与整页暖紫灰不一致。
    val titleColor = if (isDone) Pj.c(0xFF6B6480) else Pj.c(0xFF1F1730)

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
        Row(Modifier.height(IntrinsicSize.Min).alpha(rowAlpha), verticalAlignment = Alignment.CenterVertically) {
            if (days == 0) {
                Box(
                    Modifier
                        .width(3.dp)
                        .fillMaxHeight()
                        .background(Pj.c(0xFFF59E0B)),
                )
            }
            Row(
                // 第 216 轮：网页 `.plan-item{padding:10px 12px}`（430 实测 item 380×64、pad 10/12、
                // icon 起点 x=40 = 卡内 25 + 3px 竖条 + 12），原来水平只给 10。
                Modifier.weight(1f).padding(start = 12.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // 网页 `.plan-icon{font-size:18px}` 在 body 的 1.6 行高下占 28.8px 行盒
                Text(icon, fontSize = 18.sp, lineHeight = 28.8.sp, modifier = Modifier.padding(end = 10.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (isPlan) {
                            Surface(
                                shape = RoundedCornerShape(4.dp),
                                // 网页 `.plan-tag { background: var(--bg-tint-pink,#fdf1f5) }` → 真值 #FFF5FA
                                color = Pj.c(0xFFFFF5FA),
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
                            fontSize = 13.sp,
                            // 网页 `.plan-title{font-size:13px}`、body 行高 1.6 ⇒ 20.8px 行盒
                            lineHeight = 20.8.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = titleColor,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            textDecoration = if (isDone) TextDecoration.LineThrough else null,
                        )
                    }
                    val meta = metaText(days, item.date, item.time)
                    if (meta.isNotEmpty()) {
                        // 网页 `.plan-meta{font-size:11px}` 行盒 17.6px；标题底→meta 顶实测 5.0px 间隙，
                        // 这里用 5.6 让「标题 20.8 + 间隙 5.6 + meta 17.6」= 44，正好等于网页 item 64 − pad20。
                        Spacer(Modifier.height(5.6.dp))
                        Text(
                            meta,
                            fontSize = 11.sp,
                            lineHeight = 17.6.sp,
                            color = Pj.c(0xFF6B6480),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (isDone) {
                    Text(
                        "已完成",
                        fontSize = 11.sp,
                        // 网页 `.completed-badge{font-size:11px;color:#16a34a;font-weight:500}`
                        lineHeight = 17.6.sp,
                        fontWeight = FontWeight.Medium,
                        color = Pj.c(0xFF16A34A),
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onToggle)
                            .padding(horizontal = 6.dp),
                    )
                } else if (canComplete) {
                    // 第 216 轮：网页 `n-button size=tiny quaternary`「完成」430 实测 36×40、padding 0 6、
                    // br8、字 12/600 lh12、透明底（原来 labelMedium + padding(h10,v8) 只有 32 高）。
                    Box(
                        Modifier
                            .height(40.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onToggle)
                            .padding(horizontal = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "完成",
                            fontSize = 12.sp,
                            lineHeight = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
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
        // 服务端日期串异常短时，切片前守卫长度，回退整串避免 StringIndexOutOfBoundsException
        append(if (date.length > 5) date.substring(5) else date)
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
        // 第 262 轮：与 Repository / 服务端 reminder-rules 同一口径（200 码点）
        val n = cpLen(text)
        if (n > REMINDER_TITLE_MAX) {
            error = "提醒内容最多 $REMINDER_TITLE_MAX 字（现在 $n 字）"
            return
        }
        // 严格日历日：`Dates.parseDate` 会把 2026-02-30 宽容滚到 3 月，落库就成了另一天
        if (Dates.strictDay(date) == null) {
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
                error = it.serverReasonOrNull() ?: "保存失败"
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
                            supportingText = {
                                // 第 262 轮：上限 200 码点（服务端同口径），只在接近上限时出现，免得平时噪声
                                val n = cpLen(title.trim())
                                if (n > REMINDER_TITLE_MAX - 20) {
                                    Text(
                                        "$n / $REMINDER_TITLE_MAX",
                                        color = if (n > REMINDER_TITLE_MAX) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            },
                            isError = cpLen(title.trim()) > REMINDER_TITLE_MAX,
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
                            android.widget.Toast.makeText(ctx, it.serverReasonOrNull() ?: "删除失败", android.widget.Toast.LENGTH_LONG).show()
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
