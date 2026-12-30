package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.OutlinedTextField
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.R
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.ConflictRow
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.FailedOp
import com.xiaoke799.pregnancyjournal.data.flag
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.data.strings
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.Endpoints
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.failHint
import com.xiaoke799.pregnancyjournal.net.reasonMissingText
import com.xiaoke799.pregnancyjournal.net.serverReasonOrNull
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.sync.SyncEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import com.xiaoke799.pregnancyjournal.ui.theme.PjThemeMode

@Composable
fun MeScreen(app: AppContainer, onUnpaired: () -> Unit) {
    val status by app.sync.status.collectAsStateWithLifecycle()
    val version by app.store.changes.collectAsStateWithLifecycle()
    val conflicts = remember(version) { app.repo.conflicts() }
    val failedOps = remember(version) { app.repo.failedOps() }
    // 第 242 轮：本机有哪些行因为「密钥不在 / 密文被搬」读不出来（表中文名 → 条数）
    val unreadable = remember(version) { app.store.unreadableByTable() }
    // 第 362 轮（L-632）：上一次「从 NAS 重拉」的结局 —— 没拉成时红字必须留着、并且明说这一次没成
    val repullLast = remember(version) {
        app.store.meta(com.xiaoke799.pregnancyjournal.data.META_UNREAD_REPULL_LAST)
    }
    // 第 253 轮：本地加密诊断（密钥版本 / 逐行版本分布 / 还有多少敏感行没封）—— 只在设置页展开一次查询
    val encAudit = remember(version) { app.store.encAudit() }
    // 第 254 轮：最近一趟 push 的逐行回执（新写 / 重放命中 / 冲突 / 拒收），null = 还没推过
    val lastReceipt = remember(version) { app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_LAST_RECEIPT) }
    // 第 303 轮（孪生）：开机补推的结局（第 289 轮发现进程被冻结时它等于不存在，这里至少让它说出来）
    val bootPushLine = remember(version) { app.sync.bootPushLine() }
    val pregRows = remember(version) { app.repo.pregnancies() }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var confirmUnpair by remember { mutableStateOf(false) }
    var checking by remember { mutableStateOf(false) }
    val auditState = remember { AuditUiState() }

    // 第 285 轮：冲突列表的拉取失败必须让用户看见。
    // 之前这里是 `refreshConflictsAsync()`（fire-and-forget，失败只写一行 logcat）：
    // 底部计数（来自服务端 /sync/status 的 my_open_conflicts）照样显示「冲突 2」，
    // 而卡片渲染读的是本地 conflict 表 —— 拉取失败 / 拉回来是空的时候，表就是空的，
    // 于是「有冲突要处理」和「一条都不给我看」同时出现在同一屏，用户无从下手。
    var conflictFail by remember { mutableStateOf<Throwable?>(null) }
    var conflictBusy by remember { mutableStateOf(false) }
    suspend fun reloadConflicts() {
        conflictBusy = true
        // L-675（第 389 轮孪生）：这里原来用 `runCatching{}` 一把兜 —— 页面离开组合时协程被取消抛的
        // `CancellationException`（真实现场是 `IllegalStateException("The coroutine scope left the composition")`）
        // 也被当成「读冲突清单失败」记进 `conflictFail`，于是下次进设置页会凭空多出一张失败卡、
        // 且把英文异常串直接印给用户看。取消不是失败：原样抛回去，只让真正的读失败落到卡上。
        try {
            withContext(Dispatchers.IO) { app.sync.refreshConflicts() }
            conflictFail = null
        } catch (c: kotlinx.coroutines.CancellationException) {
            throw c
        } catch (t: Throwable) {
            conflictFail = t
        } finally {
            conflictBusy = false
        }
    }
    LaunchedEffect(Unit) { reloadConflicts() }
    // L-673（第 389 轮孪生）：恢复后不刷新。进页面只拉一次冲突清单，之后同步成功后
    // （`failKind` 从某一档回到 null）这张卡还挂着上一次的失败句与「待处理冲突（0）」，
    // 用户只能自己点「重试」。这里在同步档位变化时补拉一次：只在「本机确实记着一次失败」时触发，
    // 拉成功即清 `conflictFail`，不会再自激。
    LaunchedEffect(status.failKind) {
        if (conflictFail != null) reloadConflicts()
    }

    // 「N 秒后自动重试」这句要自己走字，否则它一直停在排上的那一刻
    var retryTick by remember { mutableStateOf(0L) }
    LaunchedEffect(status.retryAt) {
        retryTick = System.currentTimeMillis()
        while (status.retryAt != null) {
            kotlinx.coroutines.delay(1000)
            retryTick = System.currentTimeMillis()
        }
    }

    // 只检索功能名称，不把档案、连接地址或凭据放入搜索索引。
    val groups = remember { linkedMapOf(
        "孕期档案" to "宝宝 昵称 孕周 预产期 末次月经 切换",
        "外观与单位" to "体重 公斤 斤 kg 外观 主题",
        "同步与对账" to "数据 巡检 手动同步 冲突 上传 失败 重发 缓存 自动",
        "组网与连接" to "网络 设备 配对 NAS 证书 地址 断开",
        "消息推送" to "通知 提醒 企业微信 飞书 钉钉 Bark 测试",
        "备份与导出" to "恢复 导入",
        "关于应用" to "版本 支持 反馈",
    ) }
    var selected by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("孕期档案") }
    var search by remember { mutableStateOf("") }
    val choices = groups.filter { (name, words) -> "$name $words".contains(search.trim(), ignoreCase = true) }.keys
    val section = selected.takeIf { it in choices } ?: choices.firstOrNull()
    val settingsList = androidx.compose.foundation.lazy.rememberLazyListState()
    LaunchedEffect(section) { settingsList.scrollToItem(0) }
    LazyColumn(
        state = settingsList,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // 网页端 h2「设置」与首卡之间没有间距（h2 19/24.7·700、margin 0），所以并进同一个 item
        item {
            Column {
                Text(
                    "设置",
                    fontSize = 19.sp,
                    lineHeight = 24.7.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(value = search, onValueChange = { search = it }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
                    placeholder = { Text("搜索设置，如体重、推送、同步", fontSize = 14.sp) },
                    trailingIcon = { if (search.isNotEmpty()) TextButton(onClick = { search = "" }) { Text("清空") } })
                if (choices.isEmpty()) Text("没有匹配的设置，试试其他关键词", color = RecInk2, modifier = Modifier.padding(vertical = 12.dp))
                val available = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp - 32
                val scale = androidx.compose.ui.platform.LocalDensity.current.fontScale
                val columns = when { available / scale >= 300f -> 4; available / scale >= 218f -> 3; else -> 2 }
                choices.chunked(columns).forEach { group ->
                    Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        group.forEach { name ->
                            val active = section == name
                            val glyph = when (name) {
                                "孕期档案" -> Icons.Outlined.CalendarMonth
                                "外观与单位" -> Icons.Outlined.Palette
                                "同步与对账" -> Icons.Outlined.Sync
                                "组网与连接" -> Icons.Outlined.Devices
                                "消息推送" -> Icons.Outlined.Notifications
                                "备份与导出" -> Icons.Outlined.CloudDone
                                else -> Icons.Outlined.Info
                            }
                            Surface(modifier = Modifier.weight(1f).semantics { stateDescription = if (active) "已选中" else "未选中" },
                                onClick = { selected = name }, shape = RoundedCornerShape(12.dp),
                                color = if (active) RecPrimary.copy(alpha = .12f) else RecCard) {
                                Column(Modifier.heightIn(min = 64.dp).padding(vertical = 7.dp, horizontal = 2.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                                    Icon(glyph, contentDescription = null, tint = if (active) RecPrimary else RecInk2)
                                    Spacer(Modifier.height(4.dp))
                                    Text(name, fontSize = 12.sp, lineHeight = 16.sp, color = if (active) RecPrimary else RecInk,
                                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium)
                                }
                            }
                        }
                        repeat(columns - group.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
                if (section != "同步与对账" && (status.conflicts > 0 || failedOps.isNotEmpty())) {
                    TextButton(onClick = { search = ""; selected = "同步与对账" }) {
                        Text("同步待处理：${status.conflicts} 条冲突 · ${failedOps.size} 条失败 ›")
                    }
                }
            }
        }
        if (section == "外观与单位") item(key = "appearance") { AppearanceCard(app) }
        if (section == "孕期档案") item(key = "profile") { PregnancyCard(app, version, pregRows) }

        if (section == "孕期档案" && pregRows.size > 1) {
            item { PregnancySwitchCard(app, pregRows) }
        }

        // 第 242 轮：按用户拍板的口径，「数据备份与恢复」「数据导出」两张卡**整卡移除**。
        // 理由：NAS 是唯一真源，备份/恢复/导出都在 NAS 网页端做；手机端再留一套本地备份/导入，
        // 等于造出第二份真源，恢复时谁覆盖谁说不清。这里只留一句只读说明，不再给按钮。
        // （代码保留在 SettingsBackup.kt，只是不再挂到设置页；将来真要回收，整文件一起删。）
        if (section == "备份与导出") item(key = "backup-info") {
            SectionCard(title = "数据备份与导出") {
                Text(
                    "备份与恢复、数据导出都在 NAS（网页端）完成。手机端只做记录与同步，" +
                        "不提供本地备份 / 导入，避免出现两份互相覆盖的真源。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        if (section == "同步与对账") {
        item(key = "sync") {
            SectionCard(title = "同步") {
                // 第 441 轮（主线·同步卡动作区钉住，L-749 收口）：
                // 原来这一行状态块排在**三格与动作行之前**，它本身是变高的 —— 正常态一行（「上次同步 04:18」），
                // 离线/失败时多出 `lastError` 一行 + 重试行一行（「第 2/3 次自动重试 · 12 秒后开始（无网时…）」）。
                // 实测：0/0/0 时「立即同步」在 y=1919，离线积压 1 条时被推到 y=2043（+124px≈41dp）——
                // 用户手指记住的是「三格下面那颗键」，状态一变就戳到下面的文字上。
                // 口径：**数字与动作永远在最上面那一段，会变长的说明性文本一律往下排**。
                // 状态块（上次同步 / 失败原因 / 重试倒计时）移到动作行之后，位置见下面。
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    StatTile("待上传", status.pending.toString(), "条", Modifier.weight(1f))
                    StatTile("冲突", status.conflicts.toString(), "条", Modifier.weight(1f))
                    StatTile("失败", status.failed.toString(), "条", Modifier.weight(1f))
                }
                // 第 441 轮（主线·设置页同步卡稳定化，L-749）：
                // 原来「立即同步 / 检查连接」这行排在**所有可变文本之后** —— 三格下面是积压提示（0~2 行）、
                // 再下面诊断行（一行的 append 串，签名/网络两个括号一挂就折成两行）、再下面「清零诊断计数」
                // （条件渲染）、再下面「诊断计数已清零 · HH:MM」（点完才出现）。这四段任一变化都会把两颗键
                // 一起往下推（实测「有 1 条等 NAS」比「0 条」多推 ~1 行；点完清零再多一段）。用户手指记住的
                // 是「三格下面那条键」，状态一变就点到下一段文字上。
                // 口径：**动作钉在数字下面，说明性文本一律排在动作之后**。这样待上传/冲突/失败怎么变、
                // 诊断挂几个括号、清零按钮在与不在，两颗键的 y 都不动（下面的取证就是量这个）。
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = { app.sync.syncNow() },
                        enabled = !status.running,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Icon(Icons.Outlined.Sync, contentDescription = null, modifier = Modifier.width(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("立即同步")
                    }
                    OutlinedButton(
                        onClick = {
                            checking = true
                            scope.launch {
                                val r = app.sync.checkServer()
                                checking = false
                                android.widget.Toast.makeText(
                                    ctx,
                                    r.fold(
                                        { d -> "连接正常 · 服务器时间 ${d.str("server_time") ?: "—"}" },
                                        { e -> e.message ?: "连接失败" },
                                    ),
                                    android.widget.Toast.LENGTH_LONG,
                                ).show()
                            }
                        },
                        enabled = !checking,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    ) { Text(if (checking) "检查中…" else "检查连接") }
                }

                // 第 441 轮：状态块（上次同步 / 失败原因 / 自动重试倒计时）沉到动作行之后 —— 它行数会变，
                // 放在上面就会把两颗键推走（L-749）。这里保住原文与图标，只换位置。
                Spacer(Modifier.height(12.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        if (status.lastError == null) Icons.Outlined.CloudDone else Icons.Outlined.Warning,
                        contentDescription = null,
                        tint = if (status.lastError == null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            when {
                                status.running -> "正在同步…"
                                status.retryAt != null && status.serverSide -> "NAS 暂时不可用，正在自动重试"
                                status.retryAt != null -> "网络还没通，正在自动重试"
                                status.lastError != null && status.serverSide -> "NAS 暂时不可用"
                                status.lastError != null -> "同步失败"
                                // 时刻按 NAS 墙钟显示（第 184 轮）：lastSyncAt 记的是设备毫秒，
                                // 加校准偏移再格式化才是 NAS 上「上次同步」的真实时刻
                                // 第 187 轮：偏移改读实时值（`nasOffsetMs` 那个快照在页面打开后
                                // 设备换时区就不跟了）
                                status.lastSyncAt != null -> "上次同步 " + timeText(status.lastSyncAt!! + Dates.nasOffsetNow())
                                else -> "还没有同步过"
                            },
                            style = MaterialTheme.typography.bodyLarge,
                            fontWeight = FontWeight.Medium,
                        )
                        status.lastSummary?.let {
                            if (status.lastError == null) {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        status.lastError?.let {
                            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                        status.retryAt?.let { at ->
                            val left = ((at - retryTick) / 1000).coerceAtLeast(0)
                            Text(
                                "第 ${status.retryAttempt}/${status.retryMax} 次自动重试 · ${left} 秒后开始" +
                                    if (status.serverSide) {
                                        "（NAS 恢复后会自动补传，队列里的改动不会丢）"
                                    } else {
                                        "（无网时三次用完就停，下次进前台再试）"
                                    },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    if (status.running) {
                        CircularProgressIndicator(Modifier.width(22.dp).height(22.dp), strokeWidth = 2.dp)
                    }
                }
                // 第 295 轮在这里写过一条按「≥10 条 / ≥1 天」触发的积压提醒；第 431 轮又在下面（时钟行之前）
                // 补了第二条按「积压了多久」触发的。两条都让用户「点立即同步」，待上传 ≥10 条时一张卡里
                // **上下两句同义重复**（「有 10 条改动还没传到 NAS…」紧跟「有 10 条一直没传上去…」）。
                // 第 438 轮（孪生·可见性）合并为一处，见下面 `backlogTotal` 那段。
                // 第 245 轮：时钟 / 签名诊断。手机时间偏了会被服务端判成「请求时间偏差过大」回 401，
                // 以前这类 401 与「令牌失效」共用一条路，直接被踢回配对页（重配对也修不好时间）。
                // 现在分开处理，这里把「偏移多少」「被拒几次」摆出来，用户能自己判断是手机时间问题还是网络问题。
                var diagTick by remember { mutableStateOf(0) }
                // 第 307 轮（孪生）：这四行原来只跟 `diagTick`（「清零诊断计数」）走，于是**同步刚失败/刚校时之后
                // 它们不会重读** —— 实测签名被拒那一趟已经按 `Date` 头把偏差改成 +419.7 秒，卡片上仍写着
                // 「+0.3 秒，上次对时 01:35」，恰好是最该看这个数的时候给的是旧值（和 R282 加「上次对时」同一个坑）。
                // 把「本轮结局」也当 key：`lastError` 在每趟开始时被清空、结束时被写入，一趟同步因此至少换两次 key，
                // 读完即刷新；仍然走 remember，不会每次重组都去查 meta。
                val diagKey = Triple(diagTick, status.lastError, status.lastSyncAt)
                val skewMs = remember(diagKey) { com.xiaoke799.pregnancyjournal.data.ServerClock.skewMs(app.store) }
                val signFails = remember(diagKey) { app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_SIGN)?.toIntOrNull() ?: 0 }
                val netFails = remember(diagKey) { app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_NET)?.toIntOrNull() ?: 0 }
                // 第 282 轮：偏差值本身没有时间戳 —— 三天前离线时校的旧值，和此刻刚校的，长得一模一样。
                val checkAtMs = remember(diagKey) { com.xiaoke799.pregnancyjournal.data.ServerClock.checkAtMs(app.store) }
                // 第 402 轮（孪生）：偏移值有了「什么时候校的」，还缺「这个值算不算过期」。
                // 签名 `X-PJ-Ts` 只容忍 ±5 分钟（`ServerClock.SIGN_WINDOW_MS`），距上次对时超过这个窗口，
                // 这个偏移就**已经可能**把签名推出容忍区 —— 下一趟有东西要推时会先对时再推
                // （`SyncEngine.calibrateBeforePushIfStale`）。把那句话写在页面上，用户才知道该不该现在动手。
                val clockStale = remember(diagKey) {
                    checkAtMs > 0 && System.currentTimeMillis() - checkAtMs > com.xiaoke799.pregnancyjournal.data.ServerClock.SIGN_WINDOW_MS
                }
                // 第 374 轮：两个失败计数都补上「上一次是什么时候」。只有次数时，「签名被拒 10 次」
                // 分不清是「配对那天的老账」还是「刚才这一趟手机时间又飘了」—— 后者才需要用户去动系统时间。
                // 时刻按 `ServerClock.hms` 换算成 NAS 墙钟，与「上次对时」同一口径。
                val signAtMs = remember(diagKey) {
                    app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_SIGN_AT)?.toLongOrNull() ?: 0L
                }
                val netAtMs = remember(diagKey) {
                    app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_NET_AT)?.toLongOrNull() ?: 0L
                }
                // 第 405 轮：`meta.clock:probe_at` 从第 296 轮起一直是「只写不读」的死键 ——
                // `calibrateBeforePushIfStale()` 每一发推前对时都写它，可全仓库没有任何读取方，
                // 于是「上一趟到底有没有真的问过 NAS 墙钟」只能去 logcat 里翻。这里把它摆上界面：
                // 它记的是**那一发推前对时的发起时刻**（不是结果），所以措辞只说「问过」，不说「对上过」。
                val probeAtMs = remember(diagKey) {
                    app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_CLOCK_PROBE)?.toLongOrNull() ?: 0L
                }
                // 第 441 轮（孪生级基础设施：时钟校准审计落盘）：`clock:probe_at` 只记「问过」，不记「问出什么」。
                // 推前对时到底成功（拿到了 NAS 墙钟、偏差改了多少）还是失败（离线、带旧偏差硬推），过去只有
                // logcat 里那行 `PjClock` 能看，用户和后续轮次都读不到。现在每次对时落一条
                // `clock:calib_last = ok|偏差前|偏差后|时刻` 与累计次数 `clock:calib_n`，页面上跟在
                // 「上次推前问钟」后面说清楚这一次的结果。
                val calibN = remember(diagKey) {
                    app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_CLOCK_CALIB_N)?.toIntOrNull() ?: 0
                }
                val calibRaw = remember(diagKey) {
                    app.store.meta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_CLOCK_CALIB).orEmpty()
                }
                // 第 405 轮：「清零诊断计数」点完就只是数字变 0，没有任何「刚刚发生了什么」的回应 ——
                // 用户很容易怀疑按钮点空了（尤其是计数本来就快变成 0 的时候）。点完就地补一句带时刻的确认。
                var diagClearedAt by remember { mutableStateOf("") }
                // 第 438 轮（孪生·可见性）：积压提示只剩这一处（第 295 / 431 轮各写过一条，见上面注释）。
                // 五个分支按「用户当下该做什么」分，不按字数分：
                //   pending=0 但有冲突/失败 → 这些不是「没传上去」，是要用户处理，绝不说「点立即同步」；
                //   ≥10 条 → §5 的条数阈值，明说「该联网同步了」；
                //   从没同步过 / ≥1 天 → 时间维度阈值；
                //   其余 → 只是刚积压，说「会自动补推」，不上红色。
                val backlogTotal = status.pending + status.conflicts + status.failed
                val idleDays = status.lastSyncAt?.takeIf { it > 0L }?.let { at ->
                    ((System.currentTimeMillis() - at) / 86_400_000L).toInt()
                } ?: -1
                if (backlogTotal > 0) {
                    val pendingN = status.pending
                    val stuckN = status.conflicts + status.failed
                    val urgent = pendingN >= 10 || stuckN > 0 || idleDays < 0 || idleDays >= 1
                    val line = (when {
                        pendingN == 0 ->
                            "有 $stuckN 条改动卡在冲突或失败里 —— 不是没传上去，是要你处理：" +
                                "下面「冲突」「失败」两张卡里各有一条，处理掉才会继续同步。"
                        pendingN >= 10 -> buildString {
                            append("有 $pendingN 条改动还没传到 NAS（≥10 条就该联网同步了）")
                            if (idleDays >= 1) append("，最后一次同步成功是 $idleDays 天前")
                            append("。连上 Wi‑Fi 后点「立即同步」，这些记录一条都不会丢。")
                        }
                        idleDays < 0 ->
                            "还没成功同步过，现在有 $pendingN 条改动在排队。连上 Wi‑Fi 后点「立即同步」补传。"
                        idleDays >= 1 ->
                            "有 $pendingN 条改动一直没传上去（最后一次同步成功是 $idleDays 天前）。" +
                                "连上 Wi‑Fi 后点「立即同步」，别让这些记录只留在手机里。"
                        else ->
                            "有 $pendingN 条还在手机里等 NAS，联网后会自动补推（也可以点「立即同步」）。"
                    }) + if (pendingN > 0 && stuckN > 0) "另有 $stuckN 条卡在冲突或失败，要先在下面的卡片里处理。" else ""
                    Spacer(Modifier.height(6.dp))
                    Text(
                        line,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (urgent) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    buildString {
                        append("手机时钟偏差 ")
                        append(if (skewMs >= 0) "+" else "−")
                        // 一秒以内的偏差用一位小数：`Date` 头只有秒精度，真实值是 -424ms 这种量级，
                        // 直接整除会显示成刺眼的「−0 秒」（本轮实测）。
                        val absMs = kotlin.math.abs(skewMs)
                        append(if (absMs < 10_000) String.format("%.1f", absMs / 1000.0) else (absMs / 1000).toString())
                        append(" 秒（签名已按 NAS 时刻算）")
                        // 第 282 轮：把「这个偏差是什么时候校的」写出来 —— 没有它，旧偏差看起来和刚校的一样可信
                        if (checkAtMs > 0) {
                            val at = com.xiaoke799.pregnancyjournal.data.ServerClock
                                .hms(app.store, checkAtMs).take(5)
                            if (at.isNotBlank()) append("，上次对时 $at")
                            // 第 402 轮：过了签名窗口就直说「可能已过期 + 下次推送前会先对时」，
                            // 不让用户把一个几小时前的旧偏移当成刚校的准数。
                            if (clockStale) append("（已过 5 分钟签名窗口，下次推送前会先对时）")
                        }
                        if (signFails > 0) {
                            append(" · 签名被拒 $signFails 次")
                            val at = com.xiaoke799.pregnancyjournal.data.ServerClock
                                .hms(app.store, signAtMs).take(5)
                            if (signAtMs > 0 && at.isNotBlank()) append("（上次 $at）")
                        }
                        if (netFails > 0) {
                            append(" · 网络失败 $netFails 次")
                            val at = com.xiaoke799.pregnancyjournal.data.ServerClock
                                .hms(app.store, netAtMs).take(5)
                            if (netAtMs > 0 && at.isNotBlank()) append("（上次 $at）")
                        }
                        // 第 405 轮：死键接上界面（见上面 probeAtMs 的说明）。只在「问过」时才提一句，
                        // 从未问过（新装 / 从来没东西要推）不写这半句，免得读成「问过但没结果」。
                        if (probeAtMs > 0) {
                            val at = com.xiaoke799.pregnancyjournal.data.ServerClock
                                .hms(app.store, probeAtMs).take(5)
                            if (at.isNotBlank()) append(" · 上次推前问钟 $at")
                            // 第 441 轮：这次问出了什么（成功校准 / 离线没取到），以及累计问过几次。
                            if (calibN > 0) {
                                val parts = calibRaw.split('|')
                                val ok = parts.getOrNull(0) == "ok"
                                val sb = parts.getOrNull(1)?.toLongOrNull() ?: 0L
                                val sa = parts.getOrNull(2)?.toLongOrNull() ?: 0L
                                fun sec(ms: Long): String {
                                    val v = ms / 1000.0
                                    return (if (v >= 0) "+" else "−") + String.format("%.1f", kotlin.math.abs(v)) + " 秒"
                                }
                                append(
                                    "（第 $calibN 次" +
                                        if (ok) "：已按 NAS 墙钟校准，签名偏差 ${sec(sb)}→${sec(sa)}）"
                                        else "：离线没取到 NAS 墙钟，带旧偏差（${sec(sb)}）硬推）"
                                )
                            }
                        }
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (signFails > 0 || netFails > 0) {
                    TextButton(
                        onClick = {
                            app.store.setMeta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_SIGN, "0")
                            app.store.setMeta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_NET, "0")
                            // 第 374 轮：次数清了，两个「上次」时刻也得清 —— 否则下次数变成 1 时，
                            // 括号里会显示一个几天前的旧时刻，读起来像「这次失败发生在三天前」。
                            app.store.setMeta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_SIGN_AT, null)
                            app.store.setMeta(com.xiaoke799.pregnancyjournal.sync.SyncEngine.META_FAIL_NET_AT, null)
                            // 第 405 轮：清完给一句当场确认（时刻按 NAS 墙钟，与上面几行同一口径）：
                            // 原来点完按钮就整块消失（条件渲染 `signFails > 0 || netFails > 0`），
                            // 页面只剩数字归零，看不出「清的是哪两个」、也不知道是不是刚点过。
                            diagClearedAt = com.xiaoke799.pregnancyjournal.data.ServerClock
                                .hms(app.store, System.currentTimeMillis()).take(5)
                            diagTick++
                        },
                    ) { Text("清零诊断计数", style = MaterialTheme.typography.bodySmall) }
                }
                if (diagClearedAt.isNotBlank()) {
                    Text(
                        "诊断计数已清零 · $diagClearedAt（签名被拒 / 网络失败 从 0 起算；偏差与上次对时不清）",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                // 第 441 轮：动作行已上移到三格正下方（见上面 `StatTile` 那段），这里只剩失败重发。
                if (status.failed > 0) {
                    Spacer(Modifier.height(8.dp))
                    TextButton(onClick = { app.sync.retryFailed() }) {
                        Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.width(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("重发 ${status.failed} 条没传上去的提交")
                    }
                }

                // 第 242 轮：本地敏感字段落盘加密之后，「解不开」这件事必须让人看见 ——
                // 换机、系统清过 Keystore、密文被搬过字段，都会让某些行读不出来。
                // 这些行不静默丢：本地先隔离、这里报「N 条 + 是哪几张表」，给一个「从 NAS 重拉」的出口。
                if (unreadable.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "${unreadable.values.sum()} 条本地数据无法解密（" +
                            unreadable.entries.joinToString("、") { "${it.key} ${it.value} 条" } + "）。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                    // 第 447 轮（L-761 收口 + L-748 顺带）：归因不再一口咬定「密钥不在这台手机」。
                    // 解不开有三种成因：换机/系统清过 Keystore（密钥没了）、密文那段本身坏了、
                    // AAD 被搬过（表/行 id/字段对不上）。以前只写第一种，用户看到「密钥不在」会去重配设备，
                    // 而实际只是某一段密文坏了。三种都说，指向的动作仍是同一个：从 NAS 重拉。
                    //
                    // 「已停止显示」也改口：第 447 轮起本地副本**不再删除**，只是渲染时跳过。
                    Text(
                        "密文解不开有三种成因：换机或系统清过 Keystore（密钥不在了）、这段密文本身坏了、" +
                            "或密文被搬到别的表/字段上（AAD 对不上）。这些行在界面上暂时不显示，" +
                            "本地副本仍留在手机里、没有被删，NAS 上的原件也在。" +
                            "清理缓存时也只会清掉已经拿到服务端回执的行，这几行不会被当成缓存淘汰掉" +
                            "（淘汰记录里那句「无法解密 N 条」说的就是它们）。" +
                            "点下面「从 NAS 重拉」把它们换回明文（有未同步改动、或还在冲突里的行会先保留）。" +
                            "这条提示只在数据真的重新可读之后才会消失。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    TextButton(
                        onClick = {
                            val r = app.store.dropUnreadableRows()
                            app.sync.syncNow()
                            val msg = if (r.keptInConflict > 0) {
                                "已丢弃 ${r.dropped} 条本地副本，正在从 NAS 重拉；还有 ${r.keptInConflict} 条在冲突里，先处理冲突它才会回来"
                            } else {
                                "已丢弃 ${r.dropped} 条本地副本，正在从 NAS 重拉（拉回来之前提示不会消失）"
                            }
                            android.widget.Toast.makeText(ctx, msg, android.widget.Toast.LENGTH_LONG).show()
                        },
                    ) {
                        Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.width(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("从 NAS 重拉这几行")
                    }
                    // 第 362 轮（L-632）：点下去不等于拉回来。上一次重拉的结局照实写在这里 ——
                    // 旧版把标记在发起同步之前就清掉了，NAS 不在时用户看到的是「红字没了、数据也没了」。
                    // 第 384 轮（L-666）：文案搬进 `unreadRepullLine()`，与五页红条共用同一份口径
                    // （`enc_unread_repull_last_v1` 的 ok/left/err 三个字段），这里只负责渲染。
                    val line = unreadRepullLine(repullLast)
                    if (line != null) {
                        Text(
                            line,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.tertiary,
                        )
                    }
                }

                // 第 253 轮：本地加密诊断（常驻两行，异常才展开说明）。
                // 为什么放在同步卡里而不是单独一张卡：加密只保护「还没交到 NAS 的这份」，
                // 用户判断它是否有用，只能挨着「待同步 N 条」一起看。
                Spacer(Modifier.height(10.dp))
                Text(
                    "本地加密",
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    "密钥第 ${encAudit.kekVersion} 版 · 密文行 ${encAudit.rowSealed} 条 · " +
                        "待发 op 密文 ${encAudit.outboxSealed} / 明文 ${encAudit.outboxPlain} 条",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (encAudit.rowPlainSensitive > 0 || encAudit.rowOtherVersion > 0 || !encAudit.migrationDone) {
                    val parts = ArrayList<String>()
                    if (!encAudit.migrationDone) parts += "加密迁移标记还没落（下次启动会重试）"
                    if (encAudit.rowPlainSensitive > 0) {
                        parts += "${encAudit.rowPlainSensitive} 条敏感行仍是明文（迁移没跑完，下次启动会重封）"
                    }
                    if (encAudit.rowOtherVersion > 0) {
                        parts += "${encAudit.rowOtherVersion} 行用的是旧密钥版本（旧钥匙还在才解得开）"
                    }
                    Text(
                        parts.joinToString("；") + "。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }

                Spacer(Modifier.height(10.dp))
                Text(
                    "上传走 op 幂等 + 版本比对：重试不会写重，两台设备改同一条不会被静默覆盖。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                // 第 254 轮：最近一趟 push 的逐行回执。四种结果分开报 —— 「新写」说明数据真的上去了，
                // 「重放命中」说明服务端按 op_id 返回了首次结果（弱网重试的正常现象），
                // 「冲突」「拒收」各有自己的出口（冲突页 / 拒收列表），不能混成一句「同步成功」。
                if (lastReceipt != null) {
                    val rc = runCatching { org.json.JSONObject(lastReceipt) }.getOrNull()
                    if (rc != null) {
                        val at = rc.optLong("at", 0L)
                        val whenText = if (at > 0) {
                            java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.US)
                                .format(java.util.Date(at))
                        } else "—"
                        // 第 301/432 轮：两段尾巴（部分回执 / 业务键归并）先拼成一个字符串再交给 Text ——
                        // 写成 `+ run {}` 再跟一个 `, run {}` 时，第二个 run 会被当成 Text 的第二个
                        // 位置参数（Color），编译直接报「没有匹配的候选」（R432 踩过）。
                        val receiptTail = run {
                            val sb = StringBuilder()
                            // 第 432 轮（孪生）：业务键归并。手机给同一天新起了行 id、NAS 上已有这一天时，
                            // 服务端把改动并进已有那行（applied_rows 带 merged），**不会多出一条**；
                            // 「新写 1」若不说明，会被读成 NAS 上多了条重复日期的记录。
                            val mg = rc.optInt("merged", 0)
                            if (mg > 0) sb.append("（其中 $mg 条按业务键归并进已有那行，NAS 上没多出记录）")
                            val noRc = rc.optInt("noReceipt", 0)
                            val sent = rc.optInt("sent", 0)
                            if (noRc > 0) sb.append("（发出 $sent 条，其中 $noRc 条没回执，仍在队列）")
                            sb.toString()
                        }
                        Text(
                            "上次回执（$whenText）：新写 ${rc.optInt("applied", 0)} · " +
                                "重放命中 ${rc.optInt("replayed", 0)} · " +
                                "冲突 ${rc.optInt("conflict", 0)} · " +
                                "拒收 ${rc.optInt("rejected", 0)} 条" +
                                receiptTail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                // 第 303 轮（孪生）：开机补推一行。放在「上次回执」下面 —— 它解释的是
                // 「开机后那段没人看着的时间里，队列到底传完没有」，与回执是同一条时间线。
                if (bootPushLine != null) {
                    Text(
                        bootPushLine,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    // 第 355 轮（L-621）：这行是历史快照，三格是此刻实数 —— 两句摆在一起必须说清谁是谁。
                    Text(
                        "（这一行是当时那一次的留痕，不随之后的重发改变；现在还剩几条没结，看上面对应的格。）",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        // 第 339 轮：冲突卡**移到同步卡正下方**（原来排在「双端对账 / 组网 / 连接 / 推送测试」四张大卡
        // 之后，实测要点 5 次下滑才看得到）。为什么是这里：三格数字「冲突 N 条」就在上面十几 dp，
        // 用户刚看见「有冲突」、下一个动作就该能选版本；而 §6 要求「冲突期间该行 pull 冻结」，
        // 挂着不处理等于那条改动一直不上 NAS。只在有冲突时插入，不影响没冲突时的页面长度。
        if (conflicts.isNotEmpty()) {
            item {
                SectionCard(
                    title = "待处理冲突（${conflicts.size}）",
                    subtitle = "共 ${conflicts.size} 条待决定，每条只影响它自己那一行。逐条选一个版本，或到 NAS 网页端处理。",
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        conflicts.forEach { c -> ConflictItem(app, c) }
                    }
                }
            }
        } else if (conflictFail != null || status.conflicts > 0) {
            item {
                SectionCard(
                    title = "待处理冲突（${status.conflicts}）",
                    subtitle = "底部计数来自 NAS，卡片列表来自本机镜像。两者对不上时，先把清单重新读一遍。",
                ) {
                    FailLine(
                        kind = conflictFail?.failKind(),
                        subject = "待处理冲突",
                        // L-673（第 389 轮孪生）：这里原来把 `failHint()` 的**整句**当 detail 传下去。
                        // `failHint()` 自己就把原始 message 丢掉了（Offline 档恒返回默认句），于是
                        // `FailLine` 再调 `failHintOf(kind, subject, detail)` 时又把那句默认句原样印出来 ——
                        // 屏幕上永远是「连不上 NAS（手机没网，或设备不在线）」，而同一屏的同步卡
                        // 已经说出了真实原因（L-672 的「NAS 连上了但一直没回包…」）。现在只把**原始 message**
                        // 当 detail，且只认带中文的 message（Java/Kotlin 的 exception message 是英文技术串，
                        // 原样摆出来对用户更没用），拿不到才退回档位句。
                        detail = conflictFail?.let { e ->
                            // 只认带中文的 message —— ApiClient 映射过的那几句（L-672 的
                            // 「NAS 连上了但一直没回包…」）是中文，能给用户一个能行动的判断；
                            // 而 `timeout` / `The coroutine scope left the composition` 这类英文异常串
                            // 摆出来只会让人更慌，宁可退回中性句（真跑踩到的就是后者）。
                            e.message?.trim()?.takeIf { m -> m.isNotEmpty() && m.any { c -> c in '\u4e00'..'\u9fff' } }
                                ?: "网络或服务暂时不可用 —— 待处理冲突没丢，检查网络后重试"
                        } ?: "本机还没拿到冲突清单（可能刚断网/NAS 刚重启）。改完的数据都还在，联网后重新读一遍就行。",
                        onRetry = { scope.launch { reloadConflicts() } },
                    )
                    Text(
                        if (conflictBusy) "正在重新读取冲突清单…" else "点上面的「重试」重新读取。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        // 第 121 轮：双端数据对账（只读巡检 + 只在手机的行补推）。紧跟在同步卡后面 ——
        // 「同步正常但两边行数不一样」这件事，只有挨着同步状态看才想得起来去点。
        // 界面状态提到屏幕这一层（[AuditUiState]）：LazyColumn 会把滚出屏幕的 item 摘掉，
        // 状态留在 item 里的话，看完结果滑回来就只剩「开始巡检」了。
        item(key = "audit") { AuditSection(app, auditState) }
        }
        if (section == "组网与连接") {
            item(key = "network") { TailnetCard(app) }
            item(key = "connection") { ConnectionCard(app, epoch = status.epoch, onUnpair = { confirmUnpair = true }) }
        }

        // 网页端顺序：… → 手机客户端 → 四个「XX推送」→「推送记录」→ 软件日志 → 关于。
        // 推送这一段（第 45 轮）只读状态 + 测试发送 + 重试；写配置要管理员，手机端做不了，
        // 理由写在 SettingsPush.kt 文件头。
        if (section == "消息推送") item(key = "push") { PushSection(app) }

        // 被服务器明确拒收的改动（第 86 轮）。以前只有一个「失败 1 条」的数字，用户既看不到原因、
        // 也没有出口；这里把服务端给的原话摆出来，并给一个「丢掉」。
        // 第 403 轮：措辞从「这类 payload 重发只会再被拒」改成「重发会换号、NAS 重判一次」——
        // 因为重发行为改了（见 `SyncStore.retryFailed`），文案必须跟着改，不能再讲旧机制。
        if (section == "同步与对账" && failedOps.isNotEmpty()) {
            item(key = "failed") {
                // 同一批失败常常是同一个原因（整包被 HTTP 4xx 退回时，一批 op 会拿到同一句话）。
                // 把这件事说出来，用户才知道「改好一处再重发」比逐条丢掉更划算。
                val sameReason = failedOps.map { it.error ?: "" }.distinct().size == 1
                // 原因本身可能已经带了句号（`SyncEngine` 写的是完整句子），拼在这里要去掉尾巴，
                // 否则会出现「…一点都没写进去。。」这种双句号。
                val firstReason = (failedOps.first().error ?: "服务端没有说明原因").trimEnd('。')
                SectionCard(
                    title = "没传上 NAS 的改动（${failedOps.size}）",
                    subtitle = buildString {
                        if (sameReason) {
                            append("这 ${failedOps.size} 条是同一个原因：$firstReason。")
                            append("多半是同一件事，改好一处再点上面的「重发」就行。")
                        } else {
                            append("服务端退回、或本机判定发不出去（比如当前 NAS 版本不支持删除同步），都列在这里。")
                            append("重发不会成功的（字段不认识、格式不对、引用的文件不在应用目录）可以回对应页面改一改再存一次，或者在这里丢掉；")
                            append("外键类退回（这条记录挂在 NAS 上已不存在的孕期档案上）可以改挂到当前档案再传。")
                        }
                        // 第 403 轮（幂等与逐行回执）：以前「重发」是把同样的 op_id 再发一遍，
                        // 而服务端对被拒的 op 也存了回执 —— 同一个号永远只会拿回当初那口拒绝。
                        // 现在重发会给每条换新号，NAS 会重新判一次，这一点必须让用户知道。
                        append("点上面的「重发」会给每条换一个新的提交号，NAS 会重新判一次；原地不动再点几次是没用的。")
                    },
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        failedOps.forEach { f -> FailedOpItem(app, f) }
                    }
                }
            }
        }

        if (section == "关于应用") item(key = "about") { AboutCard() }
    }

    if (confirmUnpair) {
        AlertDialog(
            onDismissRequest = { confirmUnpair = false },
            title = { Text("断开这台设备？") },
            text = { Text("本机还没上传的记录会在重新配对后继续上传。NAS 上的数据不会被删除。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmUnpair = false
                    app.prefs.clearPairing()
                    onUnpaired()
                }) { Text("断开") }
            },
            dismissButton = {
                TextButton(onClick = { confirmUnpair = false }) { Text("取消") }
            },
        )
    }
}

/**
 * 网页端 `SettingsView.vue` 的「关于」分区（567–610 行）。
 *
 * 对齐点（第 221 轮收口，四项与网页一一对应）：
 *   ① 应用 / 理念 / 反馈 / 赞赏 四行，应用名与理念两句逐字照抄；
 *   ② 反馈三条都是**可点**的（mailto / GitHub / QQ 群邀请），每条 40dp 行盒（手机档 `a{min-height:40px}`）；
 *   ③ 赞赏两枚收款码：网页端图在 `frontend/public/images/`（被 .gitignore 排除、取不到就整段隐藏），
 *      App 把同一份 PNG 放进 `res/drawable-nodpi/`，点开可放大（网页 `.donate-thumb → n-modal`）；
 *   ④ 网页没有的内容不再补 —— 第 213 轮加的「客户端版本 / 同步协议」两行和底部自述句已删除，
 *      因为「关于」区在网页端只有上面四项。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AboutCard() {
    val ctx = LocalContext.current
    val uri = LocalUriHandler.current
    var donate by remember { mutableStateOf<String?>(null) }

    fun open(url: String) {
        // 模拟器或精简系统里可能没有邮件客户端 / 浏览器：不静默吞掉，把链接原样给用户
        runCatching { uri.openUri(url) }.onFailure {
            android.widget.Toast.makeText(ctx, "打不开：$url", android.widget.Toast.LENGTH_LONG).show()
        }
    }

    SectionCard(title = "关于") {
        // 第 213 轮：改成网页端 `.setting-item` 的版式 —— `label{min-width:72px; font-size:14px;
        // color:var(--text-secondary)}` + `gap:12px` + `padding:10px 0` + 1px 底分隔（末行无），
        // 值**紧跟标签左对齐**（14.5px）。原来用的是 InfoRow，把值推到最右，网页里没有这种对齐。
        //
        // 第 221 轮：删掉 App 独有的「客户端版本 / 同步协议」两行 —— 网页端「关于」只有
        // 应用 / 理念 / 反馈 / 赞赏 四项，这两行是当初「App 侧补充」的私货，属于结构差异。
        SettingRow("应用", "孕程记 (Pregnancy Journal)")
        SettingRow("理念", "数据私有 · NAS 本地 · 零上云")

        // 反馈（`SettingsView.vue:578–585`）：label 72 + 三条链接竖排、行间距 8。
        // 链接本身按 `global.css:412` 手机档 `a{min-height:40px}`：父容器是 flex column，
        // `<a>` 被块级化，40px 是真生效的 —— 所以每条都是 40dp 高的行盒、文字垂直居中。
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
            Text(
                "反馈",
                fontSize = 14.sp,
                lineHeight = 22.4.sp,
                color = Pj.c(0xFF5C5275),
                modifier = Modifier.width(72.dp),
            )
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                AboutLink("邮箱：celiang-xiang@foxmail.com") { open("mailto:celiang-xiang@foxmail.com") }
                AboutLink("GitHub：github.com/xiaoke799") { open("https://github.com/xiaoke799") }
                AboutLink("QQ群：689881692（xiaoke799 开发学习）") { open("https://qm.qq.com/q/BYvbmcnI4g") }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFEFE7EF)))

        // 赞赏（`SettingsView.vue:587–609`）：label 与其它行同款，右侧是说明文字 + 两枚码 + 一行提示。
        // 网页端两张图在 `frontend/public/images/` 下、取不到时整段 `v-if` 隐藏；App 把同一份
        // PNG 打进 `res/drawable-nodpi/`（构建产物里本来就有这两张图，不引入新素材）。
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
            Text(
                "赞赏",
                fontSize = 14.sp,
                lineHeight = 22.4.sp,
                color = Pj.c(0xFF5C5275),
                modifier = Modifier.width(72.dp),
            )
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    buildAnnotatedString {
                        append("下面是作者的")
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("微信赞赏码") }
                        append("与")
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("支付宝收款码") }
                        append("。孕程记完全免费开源，数据也只留在你自己的 NAS 上。")
                        append("\n如果它帮到了你，可以请作者喝杯奶茶 ☕")
                    },
                    fontSize = 13.sp,
                    lineHeight = 22.1.sp,
                    color = Pj.c(0xFF5C5275),
                )
                // `.donate-codes` 是 flex-wrap：430 宽下「72 + 12 + 160×2 + 16」放不下，会折成两行
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    DonateCode(R.drawable.donation_wechat, "微信赞赏码") { donate = "wechat" }
                    DonateCode(R.drawable.donation_alipay, "支付宝收款码") { donate = "alipay" }
                }
                Text(
                    "点击图片放大，再用对应 App 的「扫一扫」",
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFF6B6480),
                )
            }
        }
    }

    // `.donate-large`：宽 100%、最大 340、居中；tip 13px 居中 secondary
    val active = when (donate) {
        "wechat" -> Triple(R.drawable.donation_wechat, "微信赞赏码", "打开微信「扫一扫」")
        "alipay" -> Triple(R.drawable.donation_alipay, "支付宝收款码", "打开支付宝「扫一扫」")
        else -> null
    }
    if (active != null) {
        AlertDialog(
            onDismissRequest = { donate = null },
            title = { Text(active.second, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
            text = {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Image(
                        painter = painterResource(active.first),
                        contentDescription = active.second,
                        modifier = Modifier.fillMaxWidth().widthIn(max = 340.dp).clip(RoundedCornerShape(10.dp)),
                        contentScale = ContentScale.Fit,
                    )
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "${active.third}，或长按图片识别",
                        fontSize = 13.sp,
                        lineHeight = 22.1.sp,
                        color = Pj.c(0xFF5C5275),
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = { donate = null }) { Text("关闭", fontSize = 14.sp) }
            },
        )
    }
}

/** 网页端 `.donate-code`：160×160 缩略图（1px 描边 + br10 + 白底）+ 下方 12px 标签，整块可点。 */
@Composable
private fun DonateCode(drawable: Int, label: String, onClick: () -> Unit) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Image(
            painter = painterResource(drawable),
            contentDescription = label,
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .width(160.dp)
                .height(160.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(Pj.c(0xFFFFFFFF))
                .border(1.dp, Pj.c(0xFFEFE7EF), RoundedCornerShape(10.dp)),
        )
        Text(label, fontSize = 12.sp, lineHeight = 19.2.sp, color = Pj.c(0xFF5C5275))
    }
}

/** 网页端 `.setting-item` 的一行：标签定宽 72（`--text-secondary` 14px）+ 12 间距 + 值左对齐（14.5px），
 *  行间 1px `--border-color` 分隔线（`#EFE7EF`，深色由 [Pj.c] 换成 `#2C2640`）。 */
@Composable
private fun SettingRow(label: String, value: String, last: Boolean = false) {
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
            Text(
                label,
                fontSize = 14.sp,
                lineHeight = 22.4.sp,
                color = Pj.c(0xFF5C5275),
                modifier = Modifier.width(72.dp),
            )
            Spacer(Modifier.width(12.dp))
            Text(
                value,
                fontSize = 14.5.sp,
                lineHeight = 23.2.sp,
                color = Pj.c(0xFF1F1730),
                modifier = Modifier.weight(1f),
            )
        }
        if (!last) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFEFE7EF)))
        }
    }
}

/** 关于区里的一条可点链接（网页端 `.feedback-link`）：
 *  主色、14sp、**默认不带下划线**（网页端只有 `:hover` 才加 underline，手机没有 hover），
 *  长链接按 `word-break: break-all` 换行。整行可点。
 *
 *  第 221 轮补行高：`global.css:412` 手机档 `button, a, .n-button { min-height: 40px }`。
 *  反馈区父容器是 flex column ⇒ 三条 `<a>` 被块级化，min-height 真生效：每条 40px。
 *  原来只有 22.4 的行盒（实测 30.7），所以这里按 40dp 行盒 + 文字垂直居中。
 *
 *  第 445 轮（主线·触控收编）：40dp 是**网页 CSS 的像素值**，不是安卓规范。`docs/android-ui-spec.md`
 *  「触控 48dp」这一条对**所有可点区域**生效 —— 关于卡这三条反馈链接原来只有 40dp（=120px），
 *  比 48dp 矮 8dp，指头点在两行之间的缝里会落空。视觉行高不变（文字仍 22.4sp 居中），
 *  只把**可点盒**抬到 48dp（=144px）；链接之间的 8dp 间距保留，不会连成一片误触。 */
@Composable
private fun AboutLink(text: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text,
            fontSize = 14.sp,
            lineHeight = 22.4.sp,
            color = MaterialTheme.colorScheme.primary,
        )
    }
}

/**
 * 网页端 SettingsView「外观」的等价物（第 47 轮）。网页端这一段是**第一个分区**，
 * 只有「主题：浅色 / 深色 / 跟随系统」三档和一个提示句，所以这里也放在设置页最上面。
 *
 * 口径：
 *   · 三档键值与网页端 `stores/app.ts` 的 `pj-theme-mode` 完全一致（light / dark / system），
 *     落盘也沿用同一个语义，只是存进本机 prefs（手机端不跟 NAS 同步「我这台要看深色」）；
 *   · 默认「跟随系统」，与网页端没存过值时一致；
 *   · 选完立刻生效：`Pj.mode` 是 Compose 状态，颜色换算层（[Pj.c]）订阅了它，整棵树当场重组。
 */
@Composable
private fun AppearanceCard(app: AppContainer) {
    SectionCard(title = "外观") {
        FormLabel("主题")
        Spacer(Modifier.height(8.dp))
        SegmentedRow(
            PjThemeMode.entries.map { it.key to it.label },
            selected = Pj.mode.key,
            onSelect = { key ->
                val m = PjThemeMode.from(key)
                Pj.mode = m
                app.prefs.themeMode = m.key
            },
        )
        Spacer(Modifier.height(8.dp))
        Text(
            "选「跟随系统」时会随手机/电脑的深色偏好自动切换；选择会被记住。",
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            color = Pj.c(0xFF6B6480),
        )
    }
}

/**
 * 网页端 SettingsView「孕期管理」的等价物。
 *
 * 三点与网页端逐条对齐：
 *   ① 两种设置方式（末次月经推算 / 直接输入预产期）切换时按当前档回填 —— 网页端
 *      `watch(dueDateMode) → loadDateForMode()`；不这么做的话用户会看到标着「预产期」的框里
 *      躺着一个末次月经日期，再点一次保存就把孕周整体挪了 280 天；
 *   ② 校验文案逐字相同：LMP 模式空日期且空昵称 → 「请输入末次月经日期或宝宝昵称」，
 *      直接模式空日期 → 「请输入预产期日期」；
 *   ③ 写的是 `pregnancy` 这张表（同步 upsert 行），与网页端 `PUT /pregnancies/:id` 同一列，
 *      两列日期由 [Repository.savePregnancy] 按 280 天一起派生。
 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun PregnancyCard(app: AppContainer, version: Long, rows: List<com.xiaoke799.pregnancyjournal.data.Row>) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val active = rows.firstOrNull { it.data.flag("is_active") } ?: rows.firstOrNull()
    // 孕周与预产期必须是**同一份快照**。以前 g 取 `repo.gestation()`、预产期取 `active.data`，
    // 两次读之间若正好在切档案（或 push/pull 在改这几行），就会出现
    // 「预产期已经是新档案、当前孕周整块消失」的一帧 —— 第 101 轮切档案时实拍到
    // （r101-10-switched.png）。改成直接从 active 这一行的 payload 算，两者永远同源。
    val g = remember(active?.id, active?.serverUpdatedAt) {
        Dates.gestation(active?.data?.str("last_period_date"), active?.data?.str("due_date"))
    }

    var mode by remember { mutableStateOf("lmp") }
    var date by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var loadedKey by remember { mutableStateOf("?") }
    var dirty by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var savedText by remember { mutableStateOf<String?>(null) }
    var datePick by remember { mutableStateOf(false) }

    // 拉取回来后服务端 updated_at 会变：把框里换成 NAS 上的最新值；
    // 用户正在打字（dirty）就先别动他的输入 —— 后台每小时一次的同步不该吃掉刚敲的字。
    LaunchedEffect(version) {
        val k = (active?.id ?: "-") + "|" + (active?.serverUpdatedAt ?: "-")
        if (k != loadedKey && !dirty) {
            val first = loadedKey == "?"
            loadedKey = k
            val p = active?.data
            val lmp = p?.str("last_period_date")
            val due = p?.str("due_date")
            // 首次进页面才按「有 LMP 就用 LMP 模式」定默认值；之后（保存完 / 拉取回来）
            // 保持用户当前选的模式，只把那个日期换成 NAS 上的 —— 网页端 loadDateForMode 同此。
            if (first) mode = if (lmp != null) "lmp" else "direct"
            date = (if (mode == "lmp") lmp else due).orEmpty()
            name = p?.str("baby_name") ?: ""
            // 换了档案（或在别处改了这一行）：「孕期信息已更新」「请输入…」这些提示是上一份档案的，
            // 继续挂着会被读成「刚才那一下没生效」。
            if (!first) {
                error = null
                savedText = null
            }
        }
    }

    val derivedDue = if (mode == "lmp") Dates.parseDate(date)?.plusDays(280)?.format(Dates.DATE) else null

    SectionCard(title = "孕期管理") {
        // 网页端 `.pregnancy-status{background:var(--bg-elev,#f8f9fa);border-radius:10px;padding:14px 16px}`
        // 真令牌 `--bg-elev #FFFAFD`（深色 `#221D3B`）；以前写的是兜底 `#f8f9fa`，深色下会折成中性灰 #1B1D1E。
        // 注意色值必须写满 8 位 `0xFFFFFAFD`：只写 6 位 `0xFFFAFD` 会被当成 Int，alpha 变 0 直接透明。
        Surface(
            shape = RoundedCornerShape(10.dp),
            color = Pj.c(0xFFFFFAFD),
        ) {
            FlowRow(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column {
                    // 真源 `.status-label{color:var(--text-hint)}` —— 430 宽实量是令牌值 #6B6480
                    // （`#94A3B8` 只是 CSS 里没有令牌时的兜底，写死它会让这行比网页更浅、更冷）
                    Text("当前预产期", fontSize = 12.sp, lineHeight = 19.2.sp, color = Pj.c(0xFF6B6480))
                    Spacer(Modifier.height(4.dp))
                    Text(
                        active?.data?.str("due_date") ?: "未设置",
                        lineHeight = 23.2.sp, fontSize = 14.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
                if (g.known) {
                    Column {
                        Text("当前孕周", fontSize = 12.sp, lineHeight = 19.2.sp, color = Pj.c(0xFF6B6480))
                        Spacer(Modifier.height(4.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                "${g.weeks}周${g.days}天",
                                lineHeight = 23.2.sp, fontSize = 14.5.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                            TrimesterTag(g.trimester)
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(16.dp))
        FormLabel("设置方式")
        Spacer(Modifier.height(8.dp))
        SegmentedRow(
            listOf("lmp" to "末次月经推算", "direct" to "直接输入预产期"),
            selected = mode,
            onSelect = { m ->
                mode = m
                error = null
                savedText = null
                // 与网页端 loadDateForMode 一致：换模式就从当前档回填对应那个日期
                date = (if (m == "lmp") active?.data?.str("last_period_date") else active?.data?.str("due_date")).orEmpty()
                dirty = date.isNotBlank()
            },
        )

        Spacer(Modifier.height(16.dp))
        FormLabel(if (mode == "lmp") "末次月经日期" else "预产期")
        Spacer(Modifier.height(8.dp))
        DateFieldRow(
            value = date,
            placeholder = if (mode == "lmp") "请选择末次月经日期" else "请选择预产期",
            onClick = {
                datePick = true
            },
        )

        if (mode == "lmp" && !derivedDue.isNullOrBlank()) {
            Spacer(Modifier.height(16.dp))
            FormLabel("推算预产期")
            Spacer(Modifier.height(8.dp))
            Text(
                derivedDue,
                lineHeight = 25.6.sp, fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
            )
        }

        Spacer(Modifier.height(16.dp))
        FormLabel("宝宝昵称")
        Spacer(Modifier.height(8.dp))
        FlatField(
            name,
            onValueChange = {
                name = it
                dirty = true
                error = null
                savedText = null
            },
            placeholder = "可选，给宝贝起个小名",
        )

        error?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
        savedText?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
        }

        // 网页端 `.pregnancy-form{gap:16}` 里最后一个 .form-group 之后是 `.form-actions{padding-top:8}`
        // ⇒ 输入框到按钮 **24**（不是 16）
        Spacer(Modifier.height(24.dp))
        Button(
            onClick = {
                error = null
                savedText = null
                scope.launch {
                    val res = runCatching {
                        app.repo.savePregnancy(mode, date.ifBlank { null }, name.ifBlank { null })
                    }
                    res.fold(
                        onSuccess = {
                            dirty = false
                            savedText = if (active == null) "孕期档案已创建" else "孕期信息已更新"
                        },
                        onFailure = { error = it.message ?: "保存失败，请重试" },
                    )
                }
            },
            // 网页端 `.form-actions{padding-top:8px}` 里是 `n-button size=large`：40 高、8 圆角、不占满整行
            modifier = Modifier.height(40.dp),
            shape = RoundedCornerShape(8.dp),
            contentPadding = PaddingValues(horizontal = 18.dp),
        ) {
            Text(
                if (active == null) "创建孕期档案" else "更新孕期信息",
                lineHeight = 24.sp, fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }

        Spacer(Modifier.height(8.dp))
        Text(
            "预产期与末次月经在两端是同一列：这里改完会进待上传队列，NAS 与网页端下次拉取即同步；" +
                "改了末次月经，预产期会按 280 天重新推算。",
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            color = Pj.c(0xFF6B6480),
        )
    }

    if (datePick) {
        PjDatePopup(
            value = date,
            onDismiss = { datePick = false },
        ) { picked ->
            date = picked
            dirty = true
            error = null
            savedText = null
            datePick = false
        }
    }
}

/** 网页端 `.pregnancy-item`：当前那条是 2dp 主色描边 + 淡色底，点其它条即切换 */
@Composable
private fun PregnancySwitchCard(app: AppContainer, rows: List<com.xiaoke799.pregnancyjournal.data.Row>) {
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }

    SectionCard(title = "孕期切换") {
        rows.forEach { r ->
            val isActive = r.data.flag("is_active")
            Surface(
                shape = RoundedCornerShape(8.dp),
                color = if (isActive) MaterialTheme.colorScheme.primary.copy(alpha = 0.08f) else Pj.c(0xFFFFFFFF),
                border = BorderStroke(2.dp, if (isActive) MaterialTheme.colorScheme.primary else Color.Transparent),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 4.dp)
                    .clickable(enabled = !isActive) {
                        error = null
                        scope.launch {
                            val res = runCatching { app.repo.switchPregnancy(r.id) }
                            error = res.exceptionOrNull()?.message
                        }
                    },
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        r.data.str("baby_name") ?: "宝宝",
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "预产期：${r.data.str("due_date") ?: "未设置"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    if (isActive) {
                        Surface(shape = RoundedCornerShape(6.dp), color = Pj.c(0xFFE8F7EE)) {
                            Text(
                                "当前",
                                style = MaterialTheme.typography.labelSmall,
                                color = Pj.c(0xFF1B8A4B),
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
            }
        }
        error?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
    }
}

/** n-tag 的三种色（孕早期 warning / 中期 info / 晚期 error），备孕期与预产期后走 default 灰 */
@Composable
private fun TrimesterTag(text: String) {
    val colors = when (text) {
        "孕早期" -> Pj.c(0xFFFFF4E5) to Pj.c(0xFFB26B00)
        "孕中期" -> Pj.c(0xFFE8F3FF) to Pj.c(0xFF1E6FB8)
        "孕晚期" -> Pj.c(0xFFFDECEE) to Pj.c(0xFFC0392B)
        else -> Pj.c(0xFFF6F0F6) to Pj.c(0xFF5C5275)
    }
    Surface(shape = RoundedCornerShape(6.dp), color = colors.first) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = colors.second,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun FormLabel(text: String) {
    // 网页端 `.form-label{font-size:14px;font-weight:600;color:var(--text-secondary,#5c5275)}`
    Text(
        text,
        fontSize = 14.sp,
        lineHeight = 22.4.sp,
        fontWeight = FontWeight.SemiBold,
        color = Pj.c(0xFF5C5275),
    )
}

/** 网页端 `input[type=date]`（40px 高、1px 描边、点了弹日历）的等价物 */
@Composable
private fun DateFieldRow(value: String, placeholder: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(8.dp)
    // 网页端这是原生 `input[type=date]`：值按 zh-CN 显示成 `2026/06/20`，右端是浏览器自带的
    // 日历小图标（不是一截「修改」文字）。第 212 轮按 430 实拍改成同一形态 ——
    // 库里的值仍是 `YYYY-MM-DD`，只在显示时换分隔符。
    val shown = if (value.isBlank()) placeholder else value.replace('-', '/')
    Box(
        Modifier
            .fillMaxWidth()
            .height(40.dp)
            .clip(shape)
            .background(Pj.c(0xFFFFFAFD), shape)
            .border(1.dp, Pj.c(0xFFEFE7EF), shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                shown,
                // 第 200 轮：`.date-input{font-size:15px}` 被手机档 `input{font-size:16px!important}` 覆盖，
                // 430 宽实测字号 **16px**（高度仍是 40）
                lineHeight = 25.6.sp, fontSize = 16.sp,
                color = if (value.isBlank()) Pj.c(0xFFB7B0C4) else MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.weight(1f))
            Icon(
                LineIconCalendar,
                contentDescription = null,
                tint = Pj.c(0xFF5C5275),
                modifier = Modifier.width(16.dp).height(16.dp),
            )
        }
    }
}

@Composable
private fun ConnectionCard(app: AppContainer, epoch: Int, onUnpair: () -> Unit) {
    val scope = rememberCoroutineScope()
    var preferLan by remember { mutableStateOf(app.prefs.preferLan) }
    var editing by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var testResult by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }

    // prefs 不是可观察对象：改完地址 / 测试完把 tick 加一，读出来的值就跟着重算
    val lan = remember(tick) { app.prefs.lanBase }
    val remote = remember(tick) { app.prefs.tailnetBase }
    // 100.x / *.ts.net 落在「局域网」槽位时，界面上得说清楚：这条不是局域网，只能经组网到
    val lanIsRemote = remember(tick) {
        lan.isNotBlank() && Endpoints.isRemoteAddress(lan)
    }
    val current = remember(tick) {
        app.prefs.lastGoodBase.ifBlank { Endpoints.primary(app.prefs) }
    }
    // 网络本身变了不会触发重组，所以这条用可订阅状态（Endpoints 在 NetworkCallback 里更新它）
    val lanLikelyLive by Endpoints.lanLikelyFlow.collectAsStateWithLifecycle()

    SectionCard(
        title = "连接",
        subtitle = "在家直接走局域网，出门走组网；局域网不通会自动退回，不用手动切",
    ) {
        InfoRow(
            "当前线路",
            if (current.isBlank()) "—" else "${Endpoints.describe(app.prefs, current)} · ${current.removePrefix("http://")}",
        )
        InfoRow("局域网", if (lan.isBlank()) "未设置" else lan)
        InfoRow("组网", remote.ifBlank { "未设置" })
        if (lanIsRemote) {
            Text(
                "局域网那条填的是组网地址（100.x），连不上时会自动退回组网。回到家建议改成 192.168.x 的地址。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
        // 让"自动切换"这件事看得见：同一根 Wi-Fi 上显示优先局域网，切到流量立刻变过来，
        // 用户不用猜为什么这次慢了/为什么走了组网。
        InfoRow(
            "现在这条网",
            if (lanLikelyLive) "Wi-Fi / 以太网 · 优先走局域网" else "蜂窝数据 · 直接走组网",
        )

        // NAS 端 HTTPS（2026-12-24）：把「这条链路到底是明文还是 TLS、钉的是哪枚证书」摆到明面上。
        // 用户在 NAS 上换了证书（重装 / 续期 / 换域名）之后连不上时，第一眼就能在这里清掉旧指纹，
        // 不用去猜「为什么昨天还好好的」。
        // 注意看的是「已配置的两条地址」，不是「当前走的那条」：
        // 家里 Wi-Fi 下走局域网 HTTPS、蜂窝下走组网明文是常态，只按当前线路判断会让
        // 指纹和「清除证书信任」在家里看得见、出门就消失，用户想清旧证书时反而找不到。
        val httpsOrigins = remember(tick, lan, remote) {
            listOf(lan, remote).mapNotNull { base ->
                val b = base.trim().trimEnd('/')
                if (!b.startsWith("https://")) {
                    null
                } else {
                    runCatching {
                        com.xiaoke799.pregnancyjournal.net.NasTls.originOf(java.net.URL("$b/api/v1"))
                    }.getOrNull()
                }
            }.distinct()
        }
        val tlsPins = remember(tick, httpsOrigins) {
            httpsOrigins.mapNotNull { origin -> app.prefs.tlsPin(origin)?.let { origin to it } }
        }
        InfoRow(
            "传输",
            listOf("局域网" to lan, "组网" to remote)
                .filter { it.second.isNotBlank() }
                .joinToString(" · ") { (name, base) ->
                    "$name ${if (base.trim().startsWith("https://")) "HTTPS" else "明文"}"
                }
                .ifBlank { "HTTP 明文（内网/组网内可用；公网地址请改用 HTTPS）" },
        )
        tlsPins.forEach { (origin, fp) ->
            InfoRow(
                "证书指纹",
                "${com.xiaoke799.pregnancyjournal.net.NasTls.hostLabel(origin)} " +
                    com.xiaoke799.pregnancyjournal.net.NasTls.shortFingerprint(fp),
            )
        }
        if (tlsPins.isNotEmpty()) {
            Text(
                "首次连 HTTPS 时记住的指纹；NAS 换了证书会对不上并拒绝连接，确认是你自己换的就点下面清掉。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
            OutlinedButton(
                onClick = {
                    httpsOrigins.forEach { origin ->
                        com.xiaoke799.pregnancyjournal.net.NasTls.forget(app.prefs, origin)
                    }
                    testResult = "已清除证书信任，下次连 HTTPS 会重新记住新证书"
                    tick++
                },
                modifier = Modifier.padding(top = 6.dp),
            ) { Text("清除证书信任") }
        }

        Row(
            Modifier.fillMaxWidth().padding(top = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("局域网优先", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                Text(
                    "同一 Wi-Fi 下不再绕组网；关掉就一直先用组网地址",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            androidx.compose.material3.Switch(
                checked = preferLan,
                onCheckedChange = {
                    preferLan = it
                    app.prefs.preferLan = it
                    // 顺序变了，冷却也该清掉，下一次请求立刻按新顺序试
                    Endpoints.reset()
                    tick++
                },
            )
        }

        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                onClick = {
                    testing = true
                    testResult = null
                    scope.launch {
                        val lines = buildList {
                            val seen = HashSet<String>()
                            fun addBase(raw: String) {
                                val base = raw.trim().trimEnd('/')
                                if (base.isBlank() || !seen.add(base)) return
                                // 名字按地址形态判：两条地址被填成同一个 100.x 时不该出现「局域网」这种说法
                                add(Endpoints.describe(app.prefs, base) to base)
                            }
                            addBase(lan)
                            addBase(remote)
                            if (isEmpty()) add("NAS" to app.prefs.baseUrl)
                        }
                        val parts = lines.map { (name, base) ->
                            val r = withContext(Dispatchers.IO) { app.api.testBase(base) }
                            val shown = base.removePrefix("http://")
                            r.fold(
                                { ms -> "$name $shown · ${ms}ms" },
                                { e -> "$name $shown · ${shortError(e.message)}" },
                            )
                        }
                        testing = false
                        testResult = parts.joinToString("\n")
                        // 测试本身会走一次真握手：首次连 HTTPS 的指纹就是这一下记下来的，
                        // 不刷一下这张卡，用户会看到「测通了」却没有「证书指纹」那一行。
                        tick++
                    }
                },
                enabled = !testing,
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp),
            ) { Text(if (testing) "测试中…" else "测试两条线路") }

            OutlinedButton(
                onClick = { editing = true },
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp),
            ) { Text("编辑地址") }
        }
        testResult?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        Spacer(Modifier.height(12.dp))
        InfoRow("配对时填的地址", app.prefs.baseUrl.ifBlank { "—" })
        InfoRow("设备", app.prefs.deviceName.ifBlank { "—" })
        InfoRow("设备 ID", app.prefs.deviceId.take(8).ifBlank { "—" })
        InfoRow("数据代次", epoch.toString())

        // 第 151 轮：把服务端能力位摆出来。分块上传与删除同步都直接决定「手机上这件事能不能做成」，
        // 之前只在代码里悄悄生效 —— 老 NAS 删不掉东西时用户完全无从查起。这里给个能自己看的地方。
        val capsKnown = remember(tick) { app.prefs.capsKnown }
        val deleteOk = remember(tick) { app.prefs.supportsDelete }
        val chunkBytes = remember(tick) { app.prefs.chunkSizeBytes }
        InfoRow(
            "分块上传",
            when {
                !capsKnown -> "未确认（还没同步过）"
                chunkBytes > 0 -> "支持 · ${chunkBytes / (1024 * 1024)}MB 一块"
                else -> "不支持（整文件上传）"
            },
        )
        InfoRow(
            "删除同步",
            when {
                !capsKnown -> "未确认（还没同步过）"
                deleteOk -> "支持"
                else -> "不支持（删除会留在手机上等你决定）"
            },
        )

        Spacer(Modifier.height(8.dp))
        OutlinedButton(
            onClick = onUnpair,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
        ) { Text("断开这台设备") }
        Spacer(Modifier.height(6.dp))
        Text(
            "断开只清除本机令牌，NAS 上的数据不受影响。重新配对需要在网页端生成新的 6 位码。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    if (editing) {
        var lanInput by remember { mutableStateOf(app.prefs.lanBase) }
        var remoteInput by remember { mutableStateOf(app.prefs.tailnetBase) }
        var addrError by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { editing = false },
            title = { Text("NAS 的两条地址") },
            text = {
                Column {
                    Text(
                        "配对时 NAS 一般会自己给出这两条，这里只在地址变了（换路由、DHCP 换租约）时才需要改。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(12.dp))
                    // 边打边折半角：中文输入法会把「.」打成「。」、「:」打成「：」，全角数字也常见。
                    // 只在保存时折的话，框里显示的还是一串全角，用户看不出自己打的是什么，
                    // 下次再来核对该地址时又得猜一遍（真机复现过 `192。168。1。9：7801`）。
                    LabeledInput(
                        "局域网地址",
                        lanInput,
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri,
                        supporting = "在家连 Wi-Fi 时用，例如 192.168.1.131:7801",
                        onValueChange = { lanInput = ApiClient.halfWidth(it); addrError = null },
                    )
                    Spacer(Modifier.height(10.dp))
                    LabeledInput(
                        "组网地址",
                        remoteInput,
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri,
                        supporting = "出门时用，例如 100.64.1.2:7801 或 nas.xxx.ts.net:7801",
                        onValueChange = { remoteInput = ApiClient.halfWidth(it); addrError = null },
                    )
                    addrError?.let {
                        Spacer(Modifier.height(10.dp))
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    // 地址形状不对时给一句人话留在弹窗里，别让 ApiException 直接崩到桌面
                    // （这里是 onClick 里的同步代码，抛出去没人接）。
                    val parsed = runCatching { normalizeOrBlank(lanInput) to normalizeOrBlank(remoteInput) }
                    val ok = parsed.getOrNull()
                    if (ok == null) {
                        addrError = parsed.exceptionOrNull()?.message ?: "地址看起来不对"
                        return@TextButton
                    }
                    app.prefs.lanBase = ok.first
                    app.prefs.tailnetBase = ok.second
                    app.prefs.lastGoodBase = ""
                    Endpoints.reset()
                    tick++
                    editing = false
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { editing = false }) { Text("取消") } },
        )
    }
}

private fun normalizeOrBlank(raw: String): String =
    if (raw.isBlank()) "" else ApiClient.normalizeBase(raw)

/** 长报错在设置页里放不下，截到一行能看完 */
private fun shortError(msg: String?): String {
    val m = msg?.lineSequence()?.firstOrNull()?.ifBlank { null } ?: "连不上"
    return if (m.length > 24) m.take(24) + "…" else m
}

/**
 * 失败条上「改于 …」的短标签（第 265 轮）。
 *
 * 只回答一个问题：**这条是刚改出来的，还是积压没传上去的**。所以一分钟内不报秒、一天内只报小时，
 * 更久就直接给日期 —— 一串「9 分钟前 / 2 小时前 / 12-23 16:40」比一串绝对时间戳好读。
 * 算差值只能用 `System.currentTimeMillis()`：`outbox.created_at` 存的就是设备 epoch 毫秒，
 * 而 NAS 墙钟偏移（[com.xiaoke799.pregnancyjournal.data.Dates.nasNowMs]）是给「几点几分」用的。
 * 拿它减 epoch 会凭空多出时区差 —— 实测模拟器（UTC）上刚改的条目显示成「改于 8 小时前」。
 */
private fun opAge(createdAt: Long): String {
    if (createdAt <= 0L) return ""
    val d = System.currentTimeMillis() - createdAt
    return when {
        d < 60_000L -> "刚刚"
        d < 3_600_000L -> "${d / 60_000L} 分钟前"
        d < 86_400_000L -> "${d / 3_600_000L} 小时前"
        else -> java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.US).format(java.util.Date(createdAt))
    }
}

/**
 * 一条被服务端拒收的改动：表名 + 行 id 片段 + 什么时候改的 + 服务端原话 + 「丢掉」。
 *
 * 为什么不给「重试」：`state='error'` 只由服务端的 `rejected` 分支写入（`未知字段` / `data 必须是对象` /
 * `引用的文件不在应用目录` 之类），同一个 payload 再发一次一定还是同一个错误；用户真正能做的是
 * 回页面把数据改对，或者放弃这次改动。重试入口留在同步卡上（对历史上其它原因遗留的 error 也生效）。
 *
 * 第 265 轮补充：整包被 HTTP 4xx 退回时，`SyncEngine` 也会把这一批 op 转成 `error` ——
 * 这类失败的原因是同一句话，所以卡片标题下方会先说明「这 N 条是同一个原因」。
 */
@Composable
private fun FailedOpItem(app: AppContainer, f: FailedOp) {
    val ctx = LocalContext.current
    Column(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.width(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(
                buildString {
                    append(f.label)
                    append(" · ")
                    append(f.rowId.take(8))
                    // 一堆失败条里，「三分钟前改的」和「昨天下午改的」是两回事：前者多半是刚试出来的，
                    // 后者才是真正积压没传上去的。先把新旧摆出来，用户才知道该重发还是该丢掉。
                    val age = opAge(f.createdAt)
                    if (age.isNotBlank()) {
                        append(" · 改于 ")
                        append(age)
                    }
                },
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
            )
        }
        Text(
            f.error ?: "服务端没有说明原因",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
        )
        // 「丢掉」不可撤销（这条改动不会再到 NAS），所以两步：第一下变成红字确认，第二下才真删。
        var armed by remember { mutableStateOf(false) }
        // 外键拒收 = 这条行挂在 NAS 上已经不存在的那份孕期档案上（第 122 轮）。
        // 这种情况下「丢掉」等于白丢一份没写坏的稿子，真正该做的是把它挪到当前档案再传一次。
        val isFkReject = (f.error ?: "").contains("FOREIGN KEY", ignoreCase = true)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (isFkReject) {
                TextButton(
                    onClick = {
                        val ok = app.repo.rehomeFailedOp(f.table, f.rowId)
                        if (ok) {
                            app.sync.requestSync()
                            android.widget.Toast.makeText(ctx, "已改挂到当前孕期档案，正在重传", android.widget.Toast.LENGTH_LONG).show()
                        } else {
                            android.widget.Toast.makeText(ctx, "本地已经找不到这条数据了", android.widget.Toast.LENGTH_SHORT).show()
                        }
                    },
                ) {
                    Text(
                        "改挂到当前档案再传",
                        color = MaterialTheme.colorScheme.primary,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            TextButton(
                onClick = {
                    if (!armed) {
                        armed = true
                    } else {
                        app.sync.discardFailed(f.opId)
                        armed = false
                        android.widget.Toast.makeText(ctx, "已丢掉这条改动，下次同步会回到 NAS 上的版本", android.widget.Toast.LENGTH_LONG).show()
                    }
                },
            ) {
                Text(
                    if (armed) "确认丢掉？这次改动不会再到 NAS" else "丢掉这条改动",
                    color = if (armed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}

/**
 * 冲突卡：**逐字段三列对比**（项目 / NAS / 手机），对齐网页端 `ConflictResolveDialog.vue` 的 `.sc-diff` 表格。
 *
 * 第 122 轮改前这里是「冲突字段：weight、fetal_heart_rate、body_temperature、…」把 37 个列名一口气倒出来
 * （实测把卡片撑到 700px 高、还全是英文列名），再各挑 4 个非空字段做一句摘要 —— 两边挑到的键还不一样，
 * 人根本判断不出该选哪版。网页端的做法才是对的：一行一个字段、左右并排、值截 40 字。
 */
@Composable
private fun ConflictItem(app: AppContainer, c: ConflictRow) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    // 处理失败的文案就地留在卡片上：Toast 一闪而过，用户根本看不到为什么点了没反应
    var err by remember { mutableStateOf<String?>(null) }
    val d = c.detail
    val label = d.str("table_label") ?: c.table
    val isDelete = d.optBoolean("client_is_delete", false)
    val changed = d.optJSONArray("changed_fields")?.strings().orEmpty()
    val serverPayload = d.optJSONObject("server_payload")
    val clientPayload = d.optJSONObject("client_payload")
    // 第 370 轮：手机排队那一刻记下的「改之前」整行（`outbox.base_values`，密文，SyncEngine 塞进 detail）。
    // 有它才能回答「这个字段是谁改的」；没有（本地新建行 / 老库 / 快照解不开）就照旧只摆两边值。
    val basePayload = d.optJSONObject("base_payload")
    // NAS 上这一行已经没了（对方删了）。第 92 轮起，「我改过的行被对方删掉」不再静默丢弃，
    // 而是落成这种冲突——这句提示就是告诉用户「不是你改丢了，是对方删了」。
    val serverExists = d.optBoolean("server_exists", true)
    val serverDeleted = !serverExists && !isDelete
    val rows = remember(c.id) { diffRows(changed, clientPayload, serverPayload, basePayload) }
    // 判断「到底哪边改过」：冲突记录里同时存着手机上次看到的版本号（base_updated_at）
    // 和 NAS 这一行此刻的版本号（server_updated_at）。
    // 两者相同 ⇒ NAS 那行自上次同步后**根本没动**，这种冲突是手机单边写入（多半是 base 记旧了），
    // 选「用手机那份」没有风险；两者不同 ⇒ 两边都动过，谁改了哪些字段从冲突数据里看不出来
    // （服务端只保存了手机提交的整份 payload，没有 base 内容），所以不臆断，只让人逐字段比。
    val baseTs = d.str("base_updated_at")
    val serverTs = d.str("server_updated_at")
    val sameBase = baseTs != null && serverTs != null && baseTs == serverTs
    val bothMoved = baseTs != null && serverTs != null && baseTs != serverTs
    var expanded by remember(c.id) { mutableStateOf(false) }
    // 网页端 `.sc-meta`：`2026-12-18 10:03 · 来自 设备b7b96`（设备 id 只取后 6 位）
    // 第 252 轮：`created_at` 是 SQLite `CURRENT_TIMESTAMP`（UTC、无时区），必须按 UTC 解释再转设备时区显示；
    // 空 / 非法显示「时间未知」，不再原样 slice 出早 8 小时的串。
    val metaText = buildString {
        append(Dates.utcTsToLocalText(c.createdAt) ?: "时间未知")
        val tail = d.str("device_id").orEmpty().takeLast(6)
        if (tail.isNotBlank()) append(" · 来自 设备").append(tail)
    }

    Column(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.width(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(label, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            Text(metaText, fontSize = 11.sp, lineHeight = 16.sp, color = Pj.c(0xFF6B6480))
        }
        // 第 252 轮：两边的删除态要分开说。`client_is_delete` 原来先命中 `!server_exists` 之前的分支，
        // 「我在手机上删了、NAS 上也已经没有」会被错说成「服务器上它已经被改过」（网页端同样修过这一点）。
        val bothDeleted = isDelete && !serverExists
        if (bothDeleted) {
            ConflictDeleteHint("手机端删除了这条记录，服务器上", "也没有它了", "两边都已删除，选择任一项确认处理即可。")
        } else if (isDelete) {
            ConflictDeleteHint("手机端", "删除了", "这条记录，但服务器上它已经被改过 —— 所以先停下等你决定。")
        } else if (serverDeleted) {
            // 第 355 轮：服务端现在会带 `server_deleted_at`（tombstone 里的删除时间）。
            // 「可能被家人删掉」是猜；有时间就直接说时间 —— 用户要判断的正是「这是刚才删的，
            // 还是我两周前就删过、只是手机这边还挂着旧改动」。
            val delAt = Dates.utcTsToLocalText(d.str("server_deleted_at"))
            if (delAt != null) {
                ConflictDeleteHint("手机端修改了这条记录，服务器上", "已经没有它了", "（$delAt 被删掉）。")
            } else {
                ConflictDeleteHint("手机端修改了这条记录，但服务器上", "已经没有它了", "（可能被家人删掉）。")
            }
        } else {
            ConflictTriage(sameBase, bothMoved, rows.size, basePayload != null)
            ConflictDiffTable(rows, expanded)
            // 第 298 轮（§6「冲突未解决期间该行 pull 冻结」）：这条不变量以前只有代码判据
            // （`pullAllInner` 里 `skippedDirty` 把本地未提交的行跳过），界面上完全看不出来 ——
            // 用户看到「待处理冲突」，很自然会怕「NAS 那版会不会已经把手机改的盖掉了」。
            // 摆一句结论，就不用去解释 internal 实现。
            Text(
                "解决之前，这一行不会被 NAS 的版本覆盖（本地改动会一直留着）。",
                fontSize = 11.sp,
                lineHeight = 16.sp,
                color = Pj.c(0xFF6B6480),
            )
            if (rows.any { it.hasLong }) {
                Box(
                    Modifier.heightIn(min = 48.dp).clickable { expanded = !expanded },
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(
                        if (expanded) "收起长文本" else "展开长文本（备注 / 正文）",
                        fontSize = 12.sp, color = Pj.c(0xFFC44680),
                        modifier = Modifier.semantics {
                            stateDescription = if (expanded) "已展开" else "已折叠"
                        },
                    )
                }
            }
        }
        val timeText = Dates.utcTsToLocalText(c.createdAt) ?: "时间未知"
        // 第 365 轮：两边内容一模一样（0 个差异、也不是删除态）时只留**一个**按钮。
        // 摆两个按钮等于让用户在「用手机那份 / 保留服务器的」之间选，可这两条路的结果完全相同 ——
        // 全是误导，还会让人怀疑自己是不是漏看了什么。
        val noDiff = rows.isEmpty() && !isDelete && !serverDeleted
        val clientLabel = when {
            busy -> "处理中…"
            isDelete -> "按手机删掉"
            sameBase -> "用手机那份（推荐）"
            else -> "用手机那份"
        }
        val serverLabel = when {
            busy -> "处理中…"
            noDiff -> "结掉这条（两边内容相同）"
            bothDeleted -> "确认已删除"
            sameBase && !isDelete -> "保留服务器的（会丢手机改动）"
            else -> "保留服务器的"
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (!noDiff) {
                Button(
                onClick = {
                    // 单飞守卫：两个按钮 / 两条冲突都不允许并发提交（网页端 `if (busy.value) return`）
                    if (busy) return@Button
                    busy = true
                    err = null
                    scope.launch {
                        val r = app.sync.resolveConflict(c.id, "client")
                        busy = false
                        r.exceptionOrNull()?.let { err = conflictErrText(it) }
                    }
                },
                enabled = !busy,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .semantics {
                        contentDescription = "$clientLabel：$label，$timeText"
                        if (busy) stateDescription = "处理中，稍候"
                    },
                ) {
                    Text(clientLabel)
                }
            }
            OutlinedButton(
                onClick = {
                    if (busy) return@OutlinedButton
                    busy = true
                    err = null
                    scope.launch {
                        val r = app.sync.resolveConflict(c.id, "server")
                        busy = false
                        r.exceptionOrNull()?.let { err = conflictErrText(it) }
                    }
                },
                enabled = !busy,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .semantics {
                        contentDescription = "$serverLabel：$label，$timeText"
                        if (busy) stateDescription = "处理中，稍候"
                    },
            ) { Text(serverLabel) }
        }
        err?.let { msg ->
            Text(
                "没处理成功：$msg",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            )
        }
    }
}

/**
 * 冲突处理失败文案：只回业务 / 网络原因。
 * 网页端同样「过滤 JS 内部异常与 res 判空」—— 用户不需要看到 `IllegalStateException: ...` 这类实现细节，
 * 更不该因为异常串里带换行把整张卡片撑乱。
 *
 * 第 260 轮：接 `FailKind` 分档。以前不分档，四种情况都落到「网络没连上 NAS / 服务端没有返回原因」：
 *   · 手机没网 → 等网络（这句原来是对的）；
 *   · NAS 5xx → 原来被说成「服务端没有返回原因」，用户会以为自己的数据有问题，其实等一会儿就好；
 *   · 4xx（这条已被家人删掉 / base 过期）→ 原来被说成网络问题，用户反复重试同一个死局；
 *   · 401/403 → 原来也当网络问题，唯一该做的是重新配对，却没有任何提示。
 */
private fun conflictErrText(e: Throwable): String = when (e.failKind()) {
    FailKind.Offline -> "没连上 NAS（手机没网，或设备不在线）—— 这条改动还在手机上，联网后再点一次"
    FailKind.ServerDown -> "NAS 那边暂时不可用（服务重启或磁盘忙）—— 这条冲突还在，稍等一下再点"
    FailKind.Auth -> "这台设备的配对已失效 —— 到本页「断开这台设备」重新配对，这条冲突会留在这里"
    FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，再点一次就行"
    FailKind.Rejected -> e.serverReasonOrNull() ?: "服务端拒绝了这次处理 —— ${e.reasonMissingText()}（再点也不会变，可到网页端看一眼）"
    else -> e.serverReasonOrNull() ?: e.reasonMissingText()
}

/**
 * 第 411 轮（L-709 收口）：`usableErrMessage` 已删 —— 判据统一到
 * `net/Errors.kt::usableAsServerReason`（80 字 / 拒换行 / 拒 `Exception|java.|kotlin.` / 不按语言过滤）。
 * 兜底句也从「服务端没有返回原因」改成「这次没带上原因（HTTP xxx）」：服务端确实给了原因，
 * 只是这句太长或太技术化，不能说成"没说"（L-708 判据推广到长度过滤这一支）。
 */

/** 一行差异：字段中文名 + 服务端值 + 手机值（带未截断原文，供展开） */
private data class DiffRow(
    val key: String,
    val label: String,
    val server: String,
    val client: String,
    val serverFull: String,
    val clientFull: String,
    /**
     * 第 370 轮：这个字段是**谁改的** —— `"你改的"` / `"NAS 改的"` / `"两边都改"` / `"你新加的"`。
     * 空串 = 判断不出来（没有 base 快照）。判断依据只有一条：拿手机排队时记下的改前值和两边比。
     */
    val owner: String = "",
) {
    val hasLong: Boolean get() = serverFull.length > 40 || clientFull.length > 40
}

/**
 * 逐字段列出两边不一样的地方。字段清单优先用服务端给的 `changed_fields`；
 * 老服务端不给就自己比（与网页端 `diffRows()` 同口径）。
 *
 * @param base 手机排队那一刻的整行快照（`outbox.base_values`）。给了才会算 [DiffRow.owner]。
 */
private fun diffRows(
    changed: List<String>,
    client: org.json.JSONObject?,
    server: org.json.JSONObject?,
    base: org.json.JSONObject? = null,
): List<DiffRow> {
    val keys = if (changed.isNotEmpty()) {
        changed
    } else {
        val c = client ?: return emptyList()
        val names = c.keys()
      val out = ArrayList<String>()
        while (names.hasNext()) {
            val k = names.next()
            if (k == "id") continue
            if (c.optString(k) != (server?.optString(k) ?: "")) out += k
        }
        out
    }
    return keys.map { k ->
        DiffRow(
            key = k,
            label = fieldLabel(k),
            server = fmtVal(server, k),
            client = fmtVal(client, k),
            serverFull = fullVal(server, k),
            clientFull = fullVal(client, k),
            owner = ownerOf(k, base, client, server),
        )
    }
}

/**
 * 第 370 轮：字段归属 —— 只拿「改之前」那份值说话，不猜。
 *
 * 三向比：base vs 手机、base vs 服务器。哪一边跟 base 一样，就说明那一边**没动过**这个字段。
 *  · base == 手机 且 base != 服务器 → `NAS 改的`
 *  · base == 服务器 且 base != 手机 → `你改的`
 *  · 两边都跟 base 不同 → `两边都改`
 *  · base 里没有这个键（这一行原来是别的形状）且手机有值 → `你新加的`
 *  · 没 base / base 里这个键两边都和它一样 → 空串（不给结论）
 *
 * 数值比较要容 `1` 与 `1.0`（服务端回的是 SQLite 的整数、手机发的是 JSON 数字）。
 */
private fun ownerOf(
    key: String,
    base: org.json.JSONObject?,
    client: org.json.JSONObject?,
    server: org.json.JSONObject?,
): String {
    if (base == null) return ""
    val b = fullVal(base, key)
    val c = fullVal(client, key)
    val s = fullVal(server, key)
    if (b.isBlank() && !base.has(key)) {
        return if (c.isNotBlank()) "你新加的" else ""
    }
    val bc = sameVal(b, c)
    val bs = sameVal(b, s)
    return when {
        bc && !bs -> "NAS 改的"
        bs && !bc -> "你改的"
        !bc && !bs -> "两边都改"
        else -> ""
    }
}

/** 值相等判定：先按串比，再按数字比（`1` 与 `1.0` 视为同一个值） */
private fun sameVal(a: String, b: String): Boolean {
    if (a == b) return true
    val x = a.toDoubleOrNull() ?: return false
    val y = b.toDoubleOrNull() ?: return false
    return x == y
}

/** 未截断的原值（空值/缺列统一空串），只在「展开长文本」时用 */
private fun fullVal(payload: org.json.JSONObject?, key: String): String {
    if (payload == null) return ""
    if (!payload.has(key) || payload.isNull(key)) return ""
    return payload.opt(key)?.toString().orEmpty()
}

/** 空值统一显示「—」；对象按 JSON 串出；超过 40 字截断（网页端 `fmt()` 也是 40） */
private fun fmtVal(payload: org.json.JSONObject?, key: String): String {
    val s = fullVal(payload, key)
    if (s.isBlank()) return "—"
    return if (s.length > 40) s.take(40) + "…" else s
}

/**
 * 冲突分诊一句话：告诉用户「这次到底谁动过」，而不是让人对着两张表猜。
 *
 * 三种可能，全部由冲突记录里的两个版本号推出来，不臆断：
 *  · base_updated_at == server_updated_at：NAS 那行自上次同步后没动过 → 只有手机单边写入；
 *  · 不相等：两边都动过 → 谁改了哪些字段**无法判定**（服务端没存 base 内容），只能逐字段比；
 *  · 任一为空：老冲突记录没带版本号 → 老实说「看不出」。
 */
@Composable
private fun ConflictTriage(sameBase: Boolean, bothMoved: Boolean, diffCount: Int, hasBase: Boolean = false) {
    val (text, color) = when {
        sameBase -> Pair(
            "NAS 上这一行自你上次同步后没动过 —— 这次只有手机改过（多半是手机记了旧版本号）。" +
                "选「用手机那份」不会覆盖别人的改动。",
            0xFF2E7D62,
        )
        // 第 365 轮：0 个字段不一样时不能还说「请逐个确认」—— 表格是空的，用户对着空表没有任何可确认的东西，
        // 只会以为界面坏了（R364 收尾现场就是这句 + 空表 + 两个都写着「会丢改动」的按钮）。
        // 这类冲突的来源是「内容完全相同、只是提交时没带版本号」，选哪边都不改数据，直接说清楚怎么结掉。
        bothMoved && diffCount == 0 -> Pair(
            "两边内容一模一样，只是提交时带的版本号不一样 —— 选哪边都不会改动数据，点一下把它结掉即可。",
            0xFF2E7D62,
        )
        bothMoved && hasBase -> Pair(
            "手机和 NAS 两边都改过这一行：下面 ${diffCount} 个字段不一样，" +
                "每个字段后面标了「你改的 / NAS 改的 / 两边都改」—— 依据是手机排队那一刻记下的改前内容。" +
                "先看清归属，再决定用哪一版（选一边会把另一边的改动丢掉）。",
            0xFF9A6A00,
        )
        bothMoved -> Pair(
            "手机和 NAS 两边都改过这一行：下面 ${diffCount} 个字段不一样。" +
                "哪几个是对方改的、哪几个是你改的，冲突记录里看不出来（服务端只存了手机提交的整份内容），" +
                "请逐个字段确认后再选。",
            0xFF9A6A00,
        )
        diffCount == 0 -> Pair(
            "这条冲突没带版本号，但两边内容一模一样 —— 选哪边都不会改动数据，点一下把它结掉即可。",
            0xFF6B6480,
        )
        else -> Pair("这条冲突没带版本号，判断不出谁改过；下面 ${diffCount} 个字段不一样，请逐个确认。", 0xFF6B6480)
    }
    Box(
        Modifier
            .fillMaxWidth()
            .background(Pj.c(0xFFFAF6FA), RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(text, fontSize = 12.sp, lineHeight = 18.sp, color = Pj.c(color))
    }
}

/**
 * 三列表格：项目 / 服务器 / 手机。列宽比照网页端 `.sc-field 28%`、`.sc-val 36%`，
 * 行间只用 1px 细线分隔（网页端 `border-bottom: 1px solid rgba(0,0,0,.04)`）。
 * 表头文案跟 `ConflictResolveDialog.vue` 的 `<th>` 一致：`项目 / 服务器 / 手机`（不是「NAS」）。
 */
@Composable
private fun ConflictDiffTable(rows: List<DiffRow>, expanded: Boolean = false) {
    val hint = Pj.c(0xFF6B6480)
    val line = Pj.c(0xFFEFE7EF)
    Column(
        Modifier
            .fillMaxWidth()
            .semantics { contentDescription = "字段对比表，共 ${rows.size} 个字段" },
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(vertical = 4.dp)
                // 表头用一句读屏替掉三个单元格（读屏一遍「项目 服务器 手机」就够，与网页端 th scope=col 同目的）
                .clearAndSetSemantics { contentDescription = "表头：项目 / 服务器 / 手机" },
        ) {
            Text("项目", fontSize = 11.sp, lineHeight = 16.sp, color = hint, modifier = Modifier.weight(0.28f))
            Text("服务器", fontSize = 11.sp, lineHeight = 16.sp, color = hint, modifier = Modifier.weight(0.36f))
            Text("手机", fontSize = 11.sp, lineHeight = 16.sp, color = hint, modifier = Modifier.weight(0.36f))
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(line))
        if (rows.isEmpty()) {
            Text(
                "两边内容相同，只是提交时带的版本号不一致",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = hint,
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            )
        }
        rows.forEachIndexed { i, r ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 4.dp)
                    .semantics {
                        contentDescription = buildString {
                            append(r.label)
                            if (r.owner.isNotBlank()) append("（").append(r.owner).append("）")
                            append("：服务器 ").append(r.server).append("，手机 ").append(r.client)
                        }
                    },
            ) {
                Column(Modifier.weight(0.28f).padding(end = 4.dp)) {
                    Text(
                        r.label,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    // 第 370 轮：归属标签。没有 base 快照时 owner 是空串，这一行就不渲染 ——
                    // 宁可空着，也不写一句「猜的」。
                    if (r.owner.isNotBlank()) {
                        Text(
                            r.owner,
                            fontSize = 10.sp,
                            lineHeight = 14.sp,
                            color = Pj.c(
                                when (r.owner) {
                                    "NAS 改的" -> 0xFF9A6A00
                                    "你改的" -> 0xFF17709B
                                    else -> 0xFF8A3E6B
                                }
                            ),
                        )
                    }
                }
                Text(
                    if (expanded && r.serverFull.isNotBlank()) r.serverFull else r.server,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    maxLines = if (expanded) Int.MAX_VALUE else 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(0.36f).padding(end = 4.dp),
                )
                Text(
                    if (expanded && r.clientFull.isNotBlank()) r.clientFull else r.client,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = Pj.c(0xFF17709B),
                    maxLines = if (expanded) Int.MAX_VALUE else 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(0.36f),
                )
            }
            if (i < rows.lastIndex) Box(Modifier.fillMaxWidth().height(1.dp).background(line.copy(alpha = 0.6f)))
        }
    }
}

/**
 * 「删除类冲突」那句解释：网页端是**粉底圆角条**（`ConflictResolveDialog.vue` 的 `.sc-delete-hint`），
 * 不是一行普通灰字 —— `background: var(--bg-tint-danger)`（亮 #fdf2f2 / 深 #2b1c20）、
 * `color: var(--error-ink)`（亮 #b32d2d / 深 #f2a0a0）、`border-radius: 8px`、`padding: 8px 10px`、13px。
 *
 * 为什么这两种冲突要单独给一块底色：它们是**最容易丢数据**的一类（我删了但对方改过 / 我改了但对方删了），
 * 网页端刻意把它从「字段差异表」里拿出来单独强调；App 原来只当普通正文排，视觉上和一行普通说明没差别。
 * 关键词（「删除了」「已经没有它了」）网页端是 `<b>`，这里同样加粗。
 */
@Composable
private fun ConflictDeleteHint(prefix: String, emphasis: String, suffix: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .background(Pj.c(0xFFFDF2F2), RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(
            buildAnnotatedString {
                append(prefix)
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(emphasis) }
                append(suffix)
            },
            fontSize = 13.sp,
            lineHeight = 19.sp,
            color = Pj.c(0xFFB32D2D),
        )
    }
}

/** 字段中文名：常用列全覆盖，认不出来的照原样显示列名（排查时也想知道是哪一列） */
private fun fieldLabel(k: String): String = when (k) {
    "weight" -> "体重"
    "waist" -> "腰围"
    "hip" -> "臀围"
    "bust" -> "胸围"
    "note" -> "备注"
    "mood" -> "心情"
    "mood_note" -> "心情备注"
    "sleep_hours" -> "睡眠"
    "sleep_quality" -> "睡眠质量"
    "water_intake" -> "饮水"
    "title" -> "标题"
    "content" -> "正文"
    "symptoms" -> "症状"
    "diet_note" -> "饮食"
    "exercise_type" -> "运动"
    "exercise_duration" -> "运动时长"
    "exercise_intensity" -> "运动强度"
    "name" -> "名称"
    "dosage" -> "剂量"
    "notes" -> "备注"
    "fetal_heart_rate" -> "胎心率"
    "body_temperature" -> "体温"
    "blood_pressure_systolic" -> "收缩压"
    "blood_pressure_diastolic" -> "舒张压"
    "blood_glucose_fasting" -> "空腹血糖"
    "blood_glucose_1h" -> "餐后1h血糖"
    "blood_glucose_2h" -> "餐后2h血糖"
    "hcg_value" -> "HCG"
    "hcg_weeks" -> "HCG孕周"
    "uric_acid" -> "尿酸"
    "uric_acid_period" -> "尿酸时段"
    "stool" -> "大便"
    "stool_record" -> "大便记录"
    "medication" -> "用药"
    "supplement_record" -> "补充剂"
    "edema_level" -> "水肿"
    "vaginal_discharge" -> "分泌物"
    "skin_condition" -> "皮肤"
    "urination_frequency" -> "尿频"
    "contraction_count" -> "宫缩次数"
    "contraction_interval" -> "宫缩间隔"
    "contraction_duration" -> "宫缩时长"
    "contraction_pain" -> "宫缩痛感"
    "fetal_movement_count" -> "胎动次数"
    "fetal_movement_duration" -> "胎动时长"
    "intimacy_record" -> "同房记录"
    "intimacy_note" -> "同房备注"
    "plan_text" -> "计划"
    "plan_date" -> "计划日期"
    "is_plan_done" -> "计划完成"
    "habit_text" -> "习惯"
    "record_date" -> "日期"
    "entry_date" -> "日期"
    "checkup_date" -> "日期"
    "trigger_date" -> "提醒日期"
    "baby_name" -> "宝宝小名"
    "gestational_week" -> "孕周"
    "gestational_day" -> "孕天"
    "checkup_type" -> "检查类型"
    "is_custom" -> "自定义"
    "is_mandatory" -> "必做项"
    "filename" -> "文件名"
    "file_type" -> "文件类型"
    "due_date" -> "预产期"
    "last_period_date" -> "末次月经"
    "is_checked" -> "是否勾选"
    "is_completed" -> "是否完成"
    "sort_order" -> "排序"
    "category" -> "分类"
    "description" -> "说明"
    "amount" -> "数量"
    "dose" -> "剂量"
    "time" -> "时间"
    "duration" -> "时长"
    else -> k
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

private fun timeText(ms: Long): String =
    SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(ms))

