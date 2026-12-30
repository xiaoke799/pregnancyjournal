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
import androidx.compose.foundation.layout.defaultMinSize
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DateRange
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
import androidx.compose.runtime.mutableIntStateOf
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
import com.xiaoke799.pregnancyjournal.data.CxEntry
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.isRetryableTransport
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
 * 🔴 在网时仍走业务接口（REST + HMAC）：`contraction` / `contraction_session` 是 append 表，
 *    业务路由写完会立刻调 `rollup.syncContraction` 把当天次数/持续/间隔写回 `daily_record`。
 *    第 138 轮起补了**离线兜底**：连不上 NAS 时（`isRetryableTransport()`）页面切成离线模式，
 *    宫缩先攒在本机，点「结束本次会话」时由 `Repository.saveContractionSession` 落成
 *    1 条 session + N 条明细进 outbox；服务端在 `services/sync.js` 应用 append 行之后
 *    补调同一份 rollup（`_rollupAppended`），所以补传后首页/记录/统计照样能看到数字。
 *
 * 第 140 轮补的是「**在线已经开了会话、记到一半网断了**」这一档（第 138 轮只兜住「一上来就连不上」）：
 * 在线那条宫缩的起点在 `baseAtMs - elapsedBase*1000`（本地时钟，恢复会话时也折算过），点「停止」失败时
 * 用它落一条**完整的本地记录**，再顺手试一次把服务端会话收尾（服务端 PUT 只写会话 `end_time`，
 * 那条 `end_time IS NULL` 的明细它收不了，留个「~ --」在网页端列表里，见 README 待办）；
 * 收尾失败就把会话 id 记在 `meta` 里，下次进页面先关它——否则页面会把它当「未结束会话」接回去、
 * 从 `created_at` 一路走字到几小时。
 *
 * 第 141 轮把第 140 轮留下的那条尾巴收干净：`action='end'` 其实**本来就吃显式 `end_time`**
 * （`routes/contraction.js`：`const endHms = toHmsLocal(end_time) || now`），客户端一直没传而已。
 * 所以现在「停止失败」不再往 outbox 写一份（append 表按 id 去重，写了就是同一次宫缩算两遍），
 * 改成把 `{会话 id, 实际持续秒数}` 记进 `meta`，下次进页面用「**服务端那条明细的起点 + 秒数**」
 * 算出 `end_time` 发过去 —— 基准取服务端自己的 start_time，设备时区与 NAS 差 8 小时也不会写歪。
 * 收尾之后服务端 `refreshSessionAggregate` + `rollup.syncContraction` 会把当天三列重算正确。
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
    // 第 193 轮：补记的「哪一天」。网页端两个 `n-date-picker[type=datetime]` 都能选日期，
    // 但 `handleSaveManual` 只把 `HH:mm:ss` 发给服务端、会话又是 `createSession()` 建的今天那条 ——
    // 选了昨天等于没选（数据照样落在今天，且没有任何提示）。App 这边先把日期做实：
    // 选的是哪天，就用 `session_date=<那天>` 建会话，服务端 rollup 自然把汇总写回那一天。
    var manualDate by remember { mutableStateOf(Dates.todayStr()) }
    var datePickerOpen by remember { mutableStateOf(false) }
    // 第 166 轮：在线写完一条宫缩后，本地 daily_record 镜像与「首页/记录页」的数字都对不上，
    // 但这两页此刻都没挂载 —— 每写一条就踢一整轮同步（pull + pregnancies + conflicts）纯浪费。
    // 改成只置脏，离开本页时补一次。
    var mirrorDirty by remember { mutableStateOf(false) }

    // ---- 离线记录（第 138 轮）----
    // 连不上 NAS 时不再只弹一句「开始计时失败」：宫缩是用来判断要不要去医院的，
    // 破网那一刻恰恰是最不能丢数据的时候。这里改成「先记在本机、进 outbox」，
    // 联网后按 append 行推到 NAS，服务端应用完 append 行会补一次当天汇总。
    var offline by remember { mutableStateOf(false) }
    var localEntries by remember { mutableStateOf<List<CxEntry>>(emptyList()) }
    var runningStartMs by remember { mutableStateOf<Long?>(null) }
    // 第 140 轮：在线开了会话、中途断网时，服务端那条会话还没收尾 —— 记下 id 下次进页面先关掉
    var staleSessionId by remember { mutableStateOf<String?>(null) }
    // 第 141 轮：这条已经落在服务端（会话 + 一条没 end_time 的明细）的宫缩，实际持续了多少秒。
    // 有它才能在收尾时把 end_time 补成「服务端起点 + 本地时长」，而不是服务端 now。
    var staleSpec by remember { mutableStateOf<String?>(null) }
    // 第 141 轮：已经进了服务端、只是明细还没收尾的那次宫缩，**不再往 outbox 写一份**
    // （append 表按 id 去重，写进去就是同一次宫缩记两遍）。只在这里挂一条用于显示。
    var carry by remember { mutableStateOf<List<CxEntry>>(emptyList()) }
    // 第 143 轮：离线记的会话也要按「NAS 墙钟」写，界面上的时间也得跟着走，
    // 否则手机上看到 01:48、推到 NAS 后网页显示 09:48，用户会以为同步错乱。
    // 偏移来自 `/sync/state.local_time`，进页面时读一次、探活成功后再刷新。
    // 第 187 轮：**不能只在进页面读一次**。页面开着的时候设备时区变了（出差、自动夏令时），
    // 写进 outbox 的 `start_time` 走的是实时偏移，屏幕上这几行却还是旧偏移 ——
    // 实测同一屏「第1次 13:44:25 ~ 13:44:29」而 outbox 是 04:44:25（NAS 真值），差 9 小时。
    // 改成每秒对一次：`ServerClock.peek()` 在时区没变时只读内存缓存（不查库），变了才走慢路径。
    var offsetMs by remember { mutableStateOf(ServerClock.offset(app.store)) }
    // 第 189 轮：接回草稿时要说清「这些是哪来的、还差什么」（挂在模式切换下方，与接回会话条同位）
    var draftNote by remember { mutableStateOf<String?>(null) }

    /**
     * 把「断网时攒下的这一批」写进 `meta`（第 189 轮）。
     *
     * 为什么必须落盘：`localEntries` / `runningStartMs` 都只是 `remember` 的页面 state。
     * 用户断网记了两条、点「关闭」退出，或者 Android 把进程回收了，这一批就**原地消失**——
     * 页面回来是空的、首页/记录页也没数字，而且没有任何提示。断网恰恰是这条链路最需要保住数据的时刻
     * （第 138 轮加离线兜底的初衷），却只在内存里存了一份。
     *
     * 落的是**设备绝对值**（`startMs` / `endMs`），不是格式化后的 `HH:mm:ss`：
     * 恢复时仍按当下的 NAS 偏移换算，跨时区/夏令时都不会把旧草稿显示歪（同第 187 轮）。
     * 归属日也不在草稿里写死 —— 落库那一刻仍按 `entries.first().startMs` 算（第 188 轮）。
     */
    fun persistDraft() {
        val items = localEntries
        val run = runningStartMs
        if (items.isEmpty() && run == null) {
            app.store.setMeta(KEY_CX_DRAFT, null)
            return
        }
        val arr = JSONArray()
        items.forEach { arr.put(JSONArray().put(it.startMs).put(it.endMs)) }
        val o = JSONObject()
            .put("v", 1)
            .put("seen", System.currentTimeMillis())
            .put("run", run ?: JSONObject.NULL)
            .put("items", arr)
        app.store.setMeta(KEY_CX_DRAFT, o.toString())
    }

    LaunchedEffect(Unit) {
        while (true) {
            offsetMs = ServerClock.peek()
            delay(1000)
        }
    }
    // 第 143 轮：断网后网络恢复了，但这一次的离线记录还要先落库（等结束会话时一起上传）。
    // 用单独一个状态告诉用户「网回来了」，而不是偷偷把 offline 关掉让记录路径前后不一致。
    var netBack by remember { mutableStateOf(false) }
    val displayRows: List<CxRow> = if (offline) buildLocalRows(localEntries + carry, offsetMs) else rows

    fun toast(msg: String) = Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()

    /**
     * 尽可能把「断网时没能收尾」的服务端会话关掉；关不掉就把凭据留在 meta 里下次再试。
     *
     * 第 141 轮的关键改动：**明细的 end_time 由客户端显式给出**。
     * 原来只调 `endContractionSession`（会话级），那条明细永远 `end_time IS NULL` ——
     * 网页端显示「~ --」，当天的 `contraction_count` 还会多算 1、时长被这条 0 秒拉低。
     * 现在先按「服务端起点 + 本地量到的时长」算出 end_time 再发，时区差自然抵消
     * （设备墙钟与 NAS 可能差 8 小时，直接发手机时间会把 end_time 写成几小时前）。
     */
    suspend fun closeStale(raw: String?): Boolean {
        val spec = parseStaleCx(raw) ?: return true
        val ok = runCatching {
            withContext(Dispatchers.IO) {
                val items = app.api.contractionItems(spec.sessionId)
                val open = (0 until items.length())
                    .mapNotNull { items.optJSONObject(it) }
                    .filter { it.strOrNull("end_time").isNullOrBlank() }
                    .maxByOrNull { it.optString("start_time") }
                if (open != null) {
                    // 没有时长（第 140 轮留下的纯 id）就退回服务端 now —— 至少别让它一直挂着
                    val endHms = spec.durationSec?.let { addSeconds(open.optString("start_time"), it) }
                    app.api.recordContraction(spec.sessionId, "end", endTime = endHms)
                }
                app.api.endContractionSession(spec.sessionId)
            }
        }.isSuccess
        if (ok) {
            app.store.setMeta(KEY_STALE_CX, null)
            staleSpec = null
            if (staleSessionId == spec.sessionId) staleSessionId = null
            // 收尾会重算当天的 daily_record（时长变成真实值），不拉一次记录页 / 首页就是旧数字
            app.sync.requestSync()
        } else {
            app.store.setMeta(KEY_STALE_CX, raw)
        }
        return ok
    }

    /** 离线时把最后一条的持续/间隔顶到统计位（与在线 `reload` 的口径一致） */
    fun refreshLocalStats() {
        val done = buildLocalRows(localEntries + carry, offsetMs)
        done.lastOrNull()?.let {
            lastDuration = it.duration ?: 0
            it.interval?.let { iv -> lastInterval = iv }
        }
        alert511 = local511(localEntries)
    }

    /** 离线记一笔：开始 → 只记起点；停止 → 落一条完整记录 */
    fun localTick() {
        if (!isRunning) {
            runningStartMs = System.currentTimeMillis()
            elapsedBase = 0
            baseAtMs = System.currentTimeMillis()
            isRunning = true
        } else {
            val s = runningStartMs
            val e = System.currentTimeMillis()
            runningStartMs = null
            if (s != null && e > s) localEntries = localEntries + CxEntry(s, e)
            isRunning = false
            refreshLocalStats()
        }
        // 每一次「开始/停止」都立刻落盘（第 189 轮）：起始点只在内存里的话，退出页面就没了
        persistDraft()
    }

    LaunchedEffect(isRunning) {
        var beat = 0
        while (isRunning) {
            nowTick = System.currentTimeMillis()
            // 第 189 轮：离线记到一半时每 10 秒把「最后一次还活着」写进草稿的 `seen`
            // （走字仍每秒一次，别为了心跳把界面刷成 10 秒一跳）。
            // 这个时刻只用于判断「回来时已经挂了多久」（≤2 小时接着走 / 更久按丢弃说明），
            // 不参与任何时长计算 —— 10 秒粒度足够，也不用每秒写库。
            if (offline && ++beat % 10 == 0) persistDraft()
            delay(1_000)
        }
    }

    /**
     * 离线期间每 5 秒探一次活（第 143 轮）。
     *
     * 原来一旦切到离线，这一页到关掉为止都不会再试网络：用户走出电梯、Wi-Fi 回来了，
     * 界面上还写着「连不上 NAS」，接着点「开始」也还走本地路径 —— 数据要多等一次同步才上 NAS。
     * 这里只探活、不自动切记录路径：本次已经开始的离线记录继续按离线落库（中途换路会把一次
     * 会话拆成两半），只是把「网回来了」告诉用户；下一次开始就自动走在线。
     */
    LaunchedEffect(offline) {
        if (!offline) {
            netBack = false
            return@LaunchedEffect
        }
        while (offline && !netBack) {
            delay(5000)
            val ok = runCatching {
                withContext(Dispatchers.IO) { app.api.state() }
            }
            ok.onSuccess { st ->
                ServerClock.calibrateFromState(app.store, st)
                offsetMs = ServerClock.offset(app.store)
                if (offline) netBack = true
            }
        }
    }

    /** 懒建会话：只有真的开始计时 / 保存补记才落一条（与网页端 ensureSession 一致） */
    suspend fun ensureSession(): String? {        sessionId?.let { return it }
        if (!app.prefs.isPaired) throw IllegalStateException("还没有配对这台设备")
        val pid = app.repo.pregnancyId()
        if (pid.isBlank()) throw IllegalStateException("还没取到孕期信息，请先在「设置」里完成初始设置")
        val data = withContext(Dispatchers.IO) { app.api.createContractionSession(pid) }
        val id = data.optString("id")
        if (id.isBlank()) throw IllegalStateException("初始化失败，计时可能不可用，请返回后重新进入")
        // 服务端刚给的 start_time 就是 NAS 墙钟的「此刻」：就地校准，之后断网记的会话才对得上（第 143 轮）
        ServerClock.calibrateFromHms(app.store, data.optString("start_time"))
        offsetMs = ServerClock.offset(app.store)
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

    // 进页面：接回还没结束的会话（不新建）
    var resumedNow = false
    // 第 310 轮：这一段原来整块 `runCatching` 吞掉异常 —— 连不上 NAS 时页面看起来就是「没有进行中的会话」，
    // 用户会以为昨晚那次记录没了。现在把这次读失败按 `FailKind` 分档摆在 PendingBar 下面，
    // 能重试的档给「重试」（令牌 / 证书两档不给，重试也不会好，见 `worthRetry`）。
    var resumeStale by remember { mutableStateOf<FailKind?>(null) }
    var resumeDetail by remember { mutableStateOf<String?>(null) }
    var resumeTick by remember { mutableIntStateOf(0) }
    // 跨零点接回时记下它属于哪一天（null = 今天开始的，不显示说明条）—— 第 178 轮
    var carriedFrom by remember { mutableStateOf<String?>(null) }
    var carriedHm by remember { mutableStateOf("") }
    LaunchedEffect(resumeTick) {
        // ---- 第 189 轮：先接回上次断网时攒下的草稿 ----
        // 有草稿就**不再走下面的「接回未结束会话」**：那一段会把服务端那条会话的明细铺进 `rows`，
        // 与本地这一批各算一份，同一次宫缩会被记两遍。
        val draft = parseDraft(app.store.meta(KEY_CX_DRAFT))
        if (draft != null) {
            offline = true
            localEntries = draft.items.sortedBy { it.startMs }
            val notes = mutableListOf<String>()
            draft.runStartMs?.let { r ->
                val idleMs = System.currentTimeMillis() - draft.seenMs
                if (idleMs <= DRAFT_RESUME_LIMIT_MS) {
                    // 只是切出去了一会儿（≤2 小时，与「未结束会话」同一条阈值）：接着走字
                    runningStartMs = r
                    elapsedBase = ((System.currentTimeMillis() - r) / 1000).toInt().coerceAtLeast(0)
                    baseAtMs = System.currentTimeMillis()
                    isRunning = true
                    notes += "上次 ${Dates.hms(r + offsetMs)} 开始的那次还在计时，接着走字"
                } else {
                    // 挂了很久：本地只存了起点、用户没按过停止，**编不出结束时刻**，不能瞎补一个时长
                    // （补成「到现在」就是把挂一夜的空转算成一次宫缩 —— 服务端 `session-carry` 的
                    //  2 小时规则也是这个取向）。明确说出来，并指出能补的地方。
                    runningStartMs = null
                    notes += "上次 ${Dates.hms(r + offsetMs)} 开始的那次计时没有停，" +
                        "已经过了 ${idleMs / 3_600_000L} 小时，这次没算进记录（要补请用「手动输入」）"
                }
            }
            if (draft.items.isNotEmpty()) {
                notes += "已接回上次断网时记的 ${draft.items.size} 条（还没上 NAS），点「结束本次会话」一起提交"
            }
            draftNote = notes.joinToString("；")
            refreshLocalStats()
            persistDraft() // 悬挂的那条已丢弃，草稿要跟着瘦身
            return@LaunchedEffect
        }

        if (!app.prefs.isPaired) return@LaunchedEffect
        // 上次断网没能在服务端收尾的会话先关掉，再谈「接回未结束会话」——
        // 否则它会被当成进行中的会话接回来，从 created_at 一路走字到几小时（第 140 轮）
        runCatching { closeStale(staleSpec ?: app.store.meta(KEY_STALE_CX)) }
        carry = emptyList()
        val resumeRes = runCatching {
            val pid = app.repo.pregnancyId()
            if (pid.isBlank()) return@runCatching
            val picked = withContext(Dispatchers.IO) {
                // 只取「还没结束」的会话（含昨天跨零点的，第 178 轮）；参考「今天」由服务端按 NAS 本机日期算。
                // 收/接的结论由服务端给（SessionResume.kt）：最后一次宫缩 ≤ 2 小时 ⇒ 接着计；
                // 更久 ⇒ 按最后一次宫缩的时刻收尾，记回昨天，不把挂一夜的空转算成时长。
                val list: JSONArray = app.api.contractionOpenSessions(pid)
                val open = pickOpenSessions(list)
                open.expired.forEach { s ->
                    runCatching { app.api.endContractionSession(s.optString("id"), closeAtOf(s)) }
                }
                val keep = open.keep ?: return@withContext null
                open.stale.forEach { s ->
                    runCatching { app.api.endContractionSession(s.optString("id"), closeAtOf(s)) }
                }
                val items = app.api.contractionItems(keep.optString("id"))
                CopyResume(
                    session = keep,
                    rawItems = items,
                    carriedFrom = open.carriedFrom,
                    expiredNote = open.expired.firstOrNull()?.let { s ->
                        val idle = idleMinutesOf(s)
                        // 同胎动页（第 179 轮）：跨零点的才「记在前一天」，当天过期的仍记在今天
                        val which = if (s.optBoolean("carry_over", false)) "记在前一天" else "记在今天"
                        "${s.optString("session_date")} ${s.optString("start_time").take(5)} 那次计时停了" +
                            (if (idle != null && idle >= 60) "约 ${idle / 60} 小时" else "一会儿") +
                            "，已按最后一次宫缩的时刻（${(closeAtOf(s) ?: "").take(5)}）收尾，$which"
                    },
                )
            } ?: return@runCatching

            sessionId = picked.session.optString("id")
            rows = picked.rows
            carriedFrom = picked.carriedFrom
            carriedHm = picked.session.optString("start_time").take(5)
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
            resumedNow = true
            picked.expiredNote?.let { toast(it) }
            toast(
                "已恢复" + (picked.carriedFrom?.let { "$it " } ?: "今天 ") +
                    picked.session.optString("start_time").take(5) + " 开始的会话，可以接着计时"
            )
        }
        resumeStale = resumeRes.exceptionOrNull()?.let { it.failKind() }
        resumeDetail = resumeRes.exceptionOrNull()?.message
        // 网页端：没恢复会话、且第一次进这个页面时提一句「点开始后才会计入记录」
        // （`localStorage.pj.contractionHintSeen` 只弹一次）。等价物换成本地 prefs 标记。
        if (!resumedNow && !app.prefs.hintSeen(HINT_CONTRACTION)) {
            toast("点「开始」后才会计入记录")
            app.prefs.markHintSeen(HINT_CONTRACTION)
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
            // 网页 `.contraction-timer.alert { background: var(--bg-tint-danger,#fff2f0) }`，
            // 第 219 轮：`#fff2f0` 是兜底，令牌真值 #FDF2F2（深色 #2B1C20）
            .background(if (alert511) Pj.c(0xFFFDF2F2) else MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            // 网页端手机档 `.contraction-timer { padding: 12px 10px }`（430 宽实量：内容左沿 x10、
            // 标题顶 y12）。原来是 16/16，整页比网页窄 12、整体低 8
            .padding(horizontal = 10.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            // 同胎动页：TextButton 有 `defaultMinSize(minWidth = 58.dp)` 且内容居中，
            // 即使 contentPadding 归零，「关闭」也不是紧贴页面左内边距。用裸 Text + clickable。
            Text(
                "关闭",
                modifier = Modifier
                    .clickable {
                        // 第 189 轮：离线记到一半就退出，不能一声不响地丢掉这一批。
                        // 草稿已经每次开始/停止都落过盘，这里再写一次（把「最后一次活着」记准），
                        // 并明确告诉用户「还在手机上、下次进这一页接着记」—— 页面回来会自己接回来。
                        if (offline && (localEntries.isNotEmpty() || runningStartMs != null)) {
                            persistDraft()
                            val n = localEntries.size
                            val running = runningStartMs != null
                            toast(
                                when {
                                    n > 0 && running -> "已暂存 $n 条，这次还在计时，下次进这一页继续"
                                    n > 0 -> "已暂存 $n 条，下次进这一页继续"
                                    else -> "这次还在计时，下次进这一页接着计"
                                }
                            )
                        }
                        // 本页写过宫缩就补一轮同步：首页/记录页回来时要看见新数字
                        if (mirrorDirty) app.sync.requestSync()
                        onBack()
                    }
                    // 网页端 `.close-btn` 是裸文字（430 宽实量：盒子 32×40、左沿就在页面 10px 内边距上，
                    // 文字与 h2 之间由 header 的 `gap:12px` 给出）。这里原来多带了 `end=12`，
                    // 让「关闭」盒子变 48 宽、标题被推到 x77（网页 54）
                    .padding(top = 8.dp, bottom = 8.dp),
                fontSize = 16.sp,
                color = Pj.c(0xFF5C5275),
            )
            Spacer(Modifier.size(12.dp))
            // 网页 `h2` 手机档 19px / 700 / line-height 1.3 / letter-spacing -0.01em
            Text(
                "宫缩计时",
                fontSize = 19.sp,
                lineHeight = 24.7.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.19).sp,
            )
        }
        Spacer(Modifier.height(16.dp))

        // 第 304 轮：这里写的每条宫缩都是「先落本机、再补推 NAS」，队列还没清空时说一声
        PendingBar(app, "这批宫缩")

        // 第 310 轮：进页接回上次会话失败（以前被 `runCatching` 吞掉，页面像「没有会话」）
        if (resumeStale != null) {
            FailLine(
                kind = resumeStale,
                subject = "上次的宫缩会话",
                detail = resumeDetail,
                onRetry = { resumeTick += 1 },
                modifier = Modifier.padding(top = 2.dp, bottom = 2.dp),
            )
        }

        // 模式切换（网页端 .mode-tabs：整条浅底 + 选中项浮起变白加粗）
        Row(
            Modifier
                .fillMaxWidth()
                // 网页端 `.mode-tabs` 手机档是 `max-width: 100%`（430 宽实量 410 = 整行），
                // 桌面的 400px 上限在手机上已被覆盖 —— 原来留着 400 就比网页窄 28
                // 网页端 `.mode-tabs{background:var(--border-color)}`：亮 #EFE7EF / 深 #2C2640，走令牌而不是 surfaceVariant 透明度
                .background(Pj.c(0xFFEFE7EF), RoundedCornerShape(10.dp))
                .padding(3.dp),
        ) {
            ModeTab("自动计时", LineIconTimer, mode == "auto", Modifier.weight(1f)) { mode = "auto" }
            ModeTab("手动输入", LineIconEdit, mode == "manual", Modifier.weight(1f)) { mode = "manual" }
        }
        // 网页端 `.mode-tabs` 手机档 `margin-bottom: 16px`（桌面是 24px，手机上永远命中 768 那一档）
        Spacer(Modifier.height(16.dp))

        // 跨零点接回的那次（第 178 轮）：与网页端 `.carry-note` 同文案、同位置（模式切换下方）
        // 网页 `.carry-note`：`width:100%; padding:8px 10px; border-radius:10px; font-size:12px;
        // line-height:1.55; color:var(--text-secondary); background:var(--bg-color-2);
        // border:1px solid var(--warning-color)` —— 之前是自造的琥珀底 + 深琥珀字，没有边框
        // 第 219 轮：`--warning-color` 真值 #F0A020（`#f59e0b` 只是兜底），两处边框一起改
        carriedFrom?.let { day ->
            Text(
                carryNote(day, carriedHm),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
                    .border(1.dp, Pj.c(0xFFF0A020), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                fontSize = 12.sp,
                lineHeight = 18.6.sp,
                color = Pj.c(0xFF5C5275),
            )
            Spacer(Modifier.height(12.dp))
        }

        // 第 189 轮：接回草稿时说清「哪来的、还差什么」（同 `.carry-note` 的说明条样式）
        draftNote?.let { note ->
            Text(
                note,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
                    .border(1.dp, Pj.c(0xFFF0A020), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                fontSize = 12.sp,
                lineHeight = 18.6.sp,
                color = Pj.c(0xFF5C5275),
            )
            Spacer(Modifier.height(12.dp))
        }

        // 离线态明说一句：这时候数据只在手机上，用户要看得见（联网后自动补传）
        if (offline) {
            Text(
                if (netBack) "网络已恢复：这次仍先存在手机上，结束时一起补传" else "连不上 NAS，本次记录先存在手机上，联网后自动同步",
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 400.dp)
                    .background(Pj.c(0xFFFFF5FA), RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                textAlign = TextAlign.Center,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                // 第 144 轮：与胎动页同一条横幅，同样换 Pj.bannerInk（原 primary 只有 4.0–4.3:1）
                color = Pj.bannerInk,
            )
            Spacer(Modifier.height(12.dp))
        }

        if (mode == "auto") {
            Column(
                Modifier
                    .fillMaxWidth()
                    // 网页 `.timer-main { min-height:200px; justify-content:center }`：
                    // 大圆 130 在 200 高的容器里**竖直居中**，所以圆底到下面「参考」那行有 35+8=43px。
                    // 之前没有 min-height，圆直接顶在列首，圆底离参考只有 14dp
                    .defaultMinSize(minHeight = 200.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                BigStartButton(isRunning) {
                    if (busy) return@BigStartButton
                    busy = true
                    scope.launch {
                        // 网已经回来了、手里也没有待落库的离线记录：就地回到在线路径，
                        // 别让用户为了「重新联网」退出去再进来（第 143 轮）
                        if (offline && netBack && localEntries.isEmpty() && carry.isEmpty() && !isRunning) {
                            offline = false
                            netBack = false
                        }
                        if (offline) {
                            localTick()
                            busy = false
                            return@launch
                        }
                        runCatching {
                            val sid = ensureSession()!!
                            if (isRunning) {
                                withContext(Dispatchers.IO) { app.api.recordContraction(sid, "end") }
                                isRunning = false
                                reload(sid)
                                refreshAnalysis(sid)
                                // 只置脏：本页还在计时，镜像这会儿没人读（第 166 轮）
                                mirrorDirty = true
                            } else {
                                withContext(Dispatchers.IO) { app.api.recordContraction(sid, "start") }
                                reload(sid)
                                elapsedBase = 0
                                baseAtMs = System.currentTimeMillis()
                                isRunning = true
                            }
                        }.onFailure { e ->
                            // 连不上 NAS（断网 / 网关 5xx）：本次不能白点，直接转离线记录
                            if (e.isRetryableTransport()) {
                                val now = System.currentTimeMillis()
                                // 在线这条宫缩的本地起点：正常开始是 baseAtMs（elapsedBase=0），
                                // 从服务端接回来的会话则是 baseAtMs - elapsedBase*1000（第 140 轮）
                                val onlineStart = baseAtMs - elapsedBase * 1000L
                                offline = true
                                if (isRunning && now > onlineStart) {
                                    // 「停止」失败：这次宫缩已经结束，但服务端那条明细还开着。
                                    // 第 141 轮不再往 outbox 写一份（append 表按 id 去重，写了就是同一次算两遍），
                                    // 改成：本地挂一条用于显示 + 把「会话 id + 实际时长」记进 meta，
                                    // 下次进页面按「服务端起点 + 时长」把明细收尾。
                                    val dur = ((now - onlineStart) / 1000).toInt().coerceAtLeast(1)
                                    carry = carry + CxEntry(onlineStart, now)
                                    isRunning = false
                                    runningStartMs = null
                                    refreshLocalStats()
                                    sessionId?.let { stale ->
                                        staleSessionId = stale
                                        sessionId = null
                                        val spec = JSONObject().put("s", stale).put("d", dur).toString()
                                        staleSpec = spec
                                        app.store.setMeta(KEY_STALE_CX, spec)
                                    }
                                } else {
                                    // 「开始」失败：还没开始计，从这一刻起本地记
                                    localTick()
                                }
                                elapsedBase = 0
                                // 服务端那条会话这条链路已经写不动了：记下来，进页面 / 结束时各试一次收尾
                                sessionId?.let { stale ->
                                    staleSessionId = stale
                                    sessionId = null
                                    app.store.setMeta(KEY_STALE_CX, JSONObject().put("s", stale).toString())
                                }
                                closeStale(staleSpec ?: app.store.meta(KEY_STALE_CX))
                                if (isRunning) toast("连不上 NAS，已切到离线记录，联网后自动同步")
                                else toast("连不上 NAS，这次宫缩已记在本机，联网后自动同步")
                            } else {
                                toast(if (isRunning) "结束这次宫缩失败，请重试" else "开始计时失败，请重试")
                            }
                        }
                        busy = false
                    }
                }

                if (displayRows.isNotEmpty() || isRunning) {
                    // 网页手机档 `.timer-stats { margin-top: 20px }`（桌面 28）
                    Spacer(Modifier.height(20.dp))
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.Top,
                    ) {
                        if (isRunning) Stat("正在计时", formatDur(liveSeconds), live = true)
                        if (lastDuration > 0 && !isRunning) Stat("本次持续", formatDur(lastDuration))
                        if (lastInterval > 0) Stat("距上次间隔", formatDur(lastInterval))
                        Stat("总次数", displayRows.size.toString())
                    }
                }
            }
        } else {
            // 结束时间的「显示日期」：填了时间且早于开始时间 ⇒ 跨零点，显示成次日
            // （与保存时 `endMs += 86400000` 的口径一致，网页端 n-date-picker 也是这么显示的）
            val manualEndDate = run {
                val a = hmsToSec(manualStart)
                val b = hmsToSec(manualEnd)
                if (a != null && b != null && b < a) {
                    Dates.parseDate(manualDate)?.plusDays(1)?.format(Dates.DATE) ?: manualDate
                } else manualDate
            }
            // 网页端 `.manual-input-section` 只有两组字段（开始时间 → 结束时间），手机档
            // `max-width:100%; padding:18px 14px`（430 宽实量 410×281.4，第一行 label 就在 y148）。
            // App 之前多出一整组「日期」行，卡片被撑到 416dp 高、比网页高 135 —— 这一轮并进两个
            // 输入框里（值显示成「2026-12-22 10:00:00」，与网页 n-date-picker 的显示完全一致），
            // 补记历史日期仍然点开始时间那一格先选日子。
            Column(
                Modifier
                    .fillMaxWidth()
                    .shadow(4.dp, RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(10.dp))
                    .padding(horizontal = 14.dp, vertical = 18.dp),
            ) {
                // 手机档 `.input-group label { font-size: 12px; margin-bottom: 6px }`，
                // 颜色是 `var(--text-secondary)` 亮 #5C5275 —— 之前用 Material 的 onSurfaceVariant（#54433F），偏棕
                Text("开始时间", fontSize = 12.sp, lineHeight = 19.2.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFF5C5275))
                Spacer(Modifier.height(6.dp))
                TimeBox(
                    manualStart?.let { "$manualDate $it" },
                    "选择或输入开始时间",
                    onClear = { manualStart = null },
                ) { datePickerOpen = true }
                // 网页端 `.input-arrow { margin: 4px 0 16px }` + 上一组 `.input-group` 的 12px 下边距
                // ⇒ 输入框到箭头 16px、箭头到「结束时间」16px（原先是 6/6，箭头贴得太紧）
                Spacer(Modifier.height(8.dp))
                Text("→", modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), textAlign = TextAlign.Center, fontSize = 20.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.height(8.dp))
                Text("结束时间", fontSize = 12.sp, lineHeight = 19.2.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFF5C5275))
                Spacer(Modifier.height(6.dp))
                TimeBox(
                    manualEnd?.let { "$manualEndDate $it" },
                    "选择或输入结束时间",
                    onClear = { manualEnd = null },
                ) { editingSlot = "end" }

                val manualSec = manualDurationSec(manualStart, manualEnd)
                if (manualSec != null && manualSec > 0) {
                    Spacer(Modifier.height(12.dp))
                    Text(
                        "持续 ${formatDur(manualSec)}",
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Pj.c(0xFFFFF5FA), RoundedCornerShape(8.dp))
                            .padding(vertical = 8.dp),
                        textAlign = TextAlign.Center,
                        lineHeight = 24.sp, fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }

                // 网页端用的是带日期的 `n-date-picker[type=datetime]`，跨零点由日期字段显式表达；
                // App 只录「时:分:秒」，`结束 < 开始` 时按次日兜底（服务端 `hmsDiffSeconds`
                // 也是 `if (sec < 0) sec += 86400`，两边口径一致）。这里把这次判定**显式说出来**，
                // 免得把「20:00 → 06:00」这种手误当成 10 小时宫缩静默存下去。
                val crossesMidnight = run {
                    val a = hmsToSec(manualStart)
                    val b = hmsToSec(manualEnd)
                    a != null && b != null && b < a
                }
                if (crossesMidnight) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "结束时间早于开始时间，已按次日（跨零点）计算",
                        modifier = Modifier.fillMaxWidth(),
                        textAlign = TextAlign.Center,
                        fontSize = 11.5.sp,
                        lineHeight = 17.25.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                }

                // 第 193 轮：选了「昨天 / 更早」就要说清楚这条会写到哪一天 ——
                // 会话按 `session_date=<那天>` 建，服务端 rollup 写的是**那一天**的汇总行。
                val pastDate = manualDate != Dates.todayStr()
                if (pastDate) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "补记到 $manualDate：汇总写在那一整天，今天的记录不动",
                        modifier = Modifier.fillMaxWidth(),
                        textAlign = TextAlign.Center,
                        fontSize = 11.5.sp,
                        lineHeight = 17.25.sp,
                        color = Pj.c(0xFF6B6480),
                    )
                }

                // 网页端 `.input-group { margin-bottom: 12px }`（手机档），保存按钮就紧跟在这 12px 后面
                Spacer(Modifier.height(12.dp))
                Button(
                    onClick = {
                        val s = manualStart
                        val e = manualEnd
                        val date = manualDate
                        val sec = manualDurationSec(s, e)
                        if (s == null || e == null || sec == null || sec <= 0) return@Button
                        // 未来的日期不是「补记」，是写错：先拦住（NAS 墙钟口径的今天）
                        if (date > Dates.todayStr()) {
                            toast("还不能补记未来的日期")
                            return@Button
                        }
                        if (busy) return@Button
                        busy = true
                        scope.launch {
                            /** 断网兜底：把这段补记直接落进本地 outbox（append 行） */
                            fun saveLocally() {
                                val startMs = todayHmsMs(s) ?: return
                                var endMs = todayHmsMs(e) ?: return
                                if (endMs <= startMs) endMs += 86_400_000L // 跨零点，与上面那句提示同口径
                                localEntries = (localEntries + CxEntry(startMs, endMs)).sortedBy { it.startMs }
                                offline = true
                                manualStart = null
                                manualEnd = null
                                refreshLocalStats()
                                persistDraft() // 第 189 轮：补记的这一条也立刻落盘
                                app.sync.requestSync()
                                // 会话可能是刚建好就写不动了（ensureSession 已经落过库）：同样记下来收尾
                                sessionId?.let { stale ->
                                    staleSessionId = stale
                                    sessionId = null
                                    val spec = JSONObject().put("s", stale).toString()
                                    staleSpec = spec
                                    app.store.setMeta(KEY_STALE_CX, spec)
                                }
                                toast("连不上 NAS，已记在本机，联网后自动同步")
                            }

                            // 🔴 第 195 轮：补记**历史日期**一律走本机 outbox，不再要求联网。
                            //    以前这里是「先 createSessionForDate 再 append」，第二步撞上传输错就只剩
                            //    一句「保存失败，请重试」；更糟的是会话已经落到 NAS 上（`total_count 0`），
                            //    而服务端没有删会话的接口，那条空会话会一直挂着。
                            //    现在「建会话 + 写明细」一起进 outbox（`session_date` = 所选那天），
                            //    push 之后服务端自己 `rollup` 写回那一天（与计时页离线路径同一套）。
                            if (pastDate) {
                                val ok = withContext(Dispatchers.IO) {
                                    app.repo.saveContractionManual(date, s, e)
                                }
                                if (ok) {
                                    manualStart = null
                                    manualEnd = null
                                    manualDate = Dates.todayStr()
                                    app.sync.requestSync()
                                    // 文案按「NAS 通不通」说实话：本页的 `offline` 只在**请求失败过**之后才为真，
                                    // 飞行模式下冷启动进页面时它是 false（第 195 轮实测：断网保存却说「正在同步」）。
                                    // 探一次 `state` 最直接，顺带校准 NAS 墙钟偏移。
                                    val st = runCatching {
                                        withContext(Dispatchers.IO) { app.api.state() }
                                    }.getOrNull()
                                    st?.let { ServerClock.calibrateFromState(app.store, it) }
                                    toast(
                                        if (st != null) "已补记到 $date，正在同步"
                                        else "连不上 NAS，已补记到 $date（本机），联网后自动同步"
                                    )
                                } else {
                                    toast("保存失败，请重试")
                                }
                                busy = false
                                return@launch
                            }
                            if (offline) {
                                saveLocally()
                                busy = false
                                return@launch
                            }
                            runCatching {
                                val sid = ensureSession()!!
                                withContext(Dispatchers.IO) { app.api.recordContraction(sid, "manual", s, e) }
                                reload(sid)
                                manualStart = null
                                manualEnd = null
                                refreshAnalysis(sid)
                                // 同上：补记一条也不踢整轮，离开本页时统一补（第 166 轮）
                                mirrorDirty = true
                                toast("已保存")
                            }.onFailure { err ->
                                if (err.isRetryableTransport()) saveLocally()
                                else toast("保存失败，请重试")
                            }
                            busy = false
                        }
                    },
                    enabled = !busy && (manualDurationSec(manualStart, manualEnd) ?: 0) > 0,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    // 网页端禁用态是 `opacity: 0.35`（主色按钮整块变半透明），
                    // Material 默认禁用是灰底 —— 换成主色 0.35 才与网页一致；
                    // 手机档 `.save-manual-btn { padding: 11px; font-size: 15px }`
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.primary,
                        contentColor = Color.White,
                        disabledContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.35f),
                        disabledContentColor = Color.White.copy(alpha = 0.9f),
                    ),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 11.dp),
                ) { Text("保存记录", lineHeight = 24.sp, fontSize = 15.sp, fontWeight = FontWeight.SemiBold) }
            }
        }

        // 参考判读（不是诊断）：两个模式都能看到 —— 手动补记的人同样需要知道数字意味着什么
        if (judge.level != Clinical.Level.Unknown) {
            Spacer(Modifier.height(16.dp))
            Column(
                Modifier
                    .fillMaxWidth()
                    .widthIn(max = 400.dp)
                    // 网页 `.ct-judge{background:var(--bg-color-2);border:1px solid var(--border-color-soft)}`
                    .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
                    .border(1.dp, Pj.c(0xFFF6F0F6), RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(judge.text, lineHeight = 22.4.sp, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Pj.c(judge.color))
                Text(judge.detail, fontSize = 12.sp, lineHeight = 18.sp, color = Pj.c(0xFF5C5275))
            }
        }

        Spacer(Modifier.height(8.dp))
        Text(
            "参考：规律宫缩为持续 ≥${Clinical.CtStandard.laborDurationSec} 秒、间隔 ${Clinical.CtStandard.laborIntervalMin} 分钟内；" +
                "不规律、时强时弱且休息后能缓解的多为假宫缩。是否临产以产科检查为准。",
            modifier = Modifier.widthIn(max = 400.dp),
            fontSize = 11.5.sp,
            lineHeight = 17.sp,
            color = Pj.c(0xFF6B6480),
        )

        if (displayRows.isNotEmpty()) {
            Spacer(Modifier.height(24.dp))
            // 网页手机档 `.contraction-list { max-width:100% }`
            Column(Modifier.fillMaxWidth()) {
                Text("宫缩记录", lineHeight = 24.sp, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(12.dp))
                displayRows.forEachIndexed { i, c ->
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
                        Text("第${i + 1}次", lineHeight = 19.2.sp, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary, modifier = Modifier.widthIn(min = 48.dp))
                        Text("${hmsLabel(c.start)} ~ ${hmsLabel(c.end)}", lineHeight = 19.2.sp, fontSize = 12.sp)
                        Text("持续 ${formatDur(c.duration)}", lineHeight = 19.2.sp, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFFE74C3C))
                        c.interval?.takeIf { it > 0 }?.let {
                            // 网页 `.item-interval { color:var(--text-hint) }`（亮 #6B6480）
                            Text("间隔 ${formatDur(it)}", lineHeight = 19.2.sp, fontSize = 12.sp, color = Pj.c(0xFF6B6480))
                        }
                    }
                    // 网页 `.contraction-item { border-bottom:1px solid var(--border-color) }`（亮 #EFE7EF）
                    Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFEFE7EF)))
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
                    // 网页手机档 `.alert-banner { padding:12px; font-size:13px }`
                    .padding(horizontal = 12.dp, vertical = 12.dp),
                textAlign = TextAlign.Center,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }

        if (sessionId != null || (offline && localEntries.isNotEmpty())) {
            Spacer(Modifier.height(24.dp))
            Button(
                onClick = {
                    if (busy) return@Button
                    busy = true
                    scope.launch {
                        if (offline) {
                            // 离线攒下的这一批：一次落成 1 条 session + N 条明细，全进 outbox
                            val entries = localEntries
                            if (entries.isEmpty() && carry.isEmpty()) {
                                toast("还没有记下一条宫缩")
                                busy = false
                                return@launch
                            }
                            if (entries.isNotEmpty()) {
                                withContext(Dispatchers.IO) {
                                    // 🔴 session_date 必须取「本次会话第一下的起点」落在 NAS 的哪一天，
                                    //    不是「点结束那一刻的今天」（第 188 轮）。
                                    //    网页端建会话时压根不传日期，服务端用 `config.localToday(now)` 定
                                    //    ⇒ 记到**点开始**那天；App 离线这条没有会话行可依，只能自己按起点算。
                                    //    以前用 `dateStr(store)`（= 现在），实测：设备离线、NAS 墙钟 23:59:19
                                    //    开始、00:00:25 结束的那一次，outbox 里 `session_date=2026-11-06`
                                    //    而 `start_time=23:59:19` —— 跨零点那次被整条挪到次日，网页端
                                    //    11-05 看不到，11-06 的 daily_record 却多了 1 次。
                                    //    胎动离线路径一直是 `dateStr(store, start)`（同一条规则），
                                    //    宫缩这里不跟它对齐就是「同一晚的两次记录落在两天」。
                                    app.repo.saveContractionSession(
                                        ServerClock.dateStr(app.store, entries.first().startMs),
                                        entries,
                                    )
                                }
                            }
                            // 断网前那条服务端会话（在线记的）：按「服务端起点 + 本地时长」把明细收尾。
                            // carry 里那条**不进 outbox** —— 它已经在 NAS 上了，再写一份就是同一次算两遍（第 141 轮）
                            val closed = closeStale(staleSpec ?: app.store.meta(KEY_STALE_CX))
                            localEntries = emptyList()
                            carry = emptyList()
                            runningStartMs = null
                            isRunning = false
                            offline = false
                            netBack = false
                            draftNote = null
                            // 第 189 轮：这一批已经落进 outbox，草稿必须跟着清掉 ——
                            // 留着的话下次进页面会把它当成「还没提交」又接回来，用户按结束会话就提交两遍
                            app.store.setMeta(KEY_CX_DRAFT, null)
                            app.sync.requestSync()
                            toast(
                                when {
                                    entries.isEmpty() && closed -> "已把断网那次宫缩补记到 NAS"
                                    entries.isEmpty() -> "那次宫缩还在 NAS 上挂着，联网后自动收尾"
                                    else -> "已记在本机 ${entries.size} 条，联网后自动同步"
                                }
                            )
                            onBack()
                            busy = false
                            return@launch
                        }
                        val sid = sessionId
                        if (sid == null) {
                            busy = false
                            return@launch
                        }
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
            ) { Text("结束本次会话", lineHeight = 24.sp, fontSize = 15.sp) }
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

    // 第 193 轮：日期盘（补记到哪一天）。第 209 轮起它是「开始时间」那一格的第一步：
    // 网页端 `n-date-picker type=datetime` 点开先给日历再给时间，这里同样先选日子、紧接着弹时间
    if (datePickerOpen) {
        ManualDateDialog(
            initial = manualDate,
            onPick = { picked ->
                if (picked > Dates.todayStr()) toast("还不能补记未来的日期") else manualDate = picked
                datePickerOpen = false
                editingSlot = "start"
            },
            onDismiss = { datePickerOpen = false },
        )
    }
}

/** 恢复会话时挑出来的那一份现场 */
private class CopyResume(
    val session: JSONObject,
    val rawItems: JSONArray,
    /** 昨天开始的（跨零点）会话属于哪一天；今天开始的是 null */
    val carriedFrom: String?,
    /** 「昨天那次已经停了、按最后一条记录收尾」的说明（没有则 null） */
    val expiredNote: String?,
) {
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
private fun ModeTab(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, active: Boolean, modifier: Modifier, onClick: () -> Unit) {
    // 网页端 `.mode-tab` 选中态：白底 + 主色粗字 + `box-shadow: 0 1px 4px rgba(0,0,0,.08)`
    // 网页端 `.mode-tab` 未选中是 `color:var(--text-secondary)`（亮 #5C5275），
    // 之前用 Material 的 onSurfaceVariant（#54433F）偏棕
    val tint = if (active) MaterialTheme.colorScheme.primary else Pj.c(0xFF5C5275)
    Box(
        modifier
            .let { if (active) it.shadow(2.dp, RoundedCornerShape(8.dp)) else it }
            .background(if (active) MaterialTheme.colorScheme.surface else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            // 网页端手机档 `.mode-tab { padding: 7px 0 }`
            .padding(vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // 网页端 `<AppIcon :size="15" />` + 一个空格再接文字
            androidx.compose.material3.Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(15.dp))
            Spacer(Modifier.size(4.dp))
            Text(
                text,
                lineHeight = 20.8.sp, fontSize = 13.sp,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                color = tint,
            )
        }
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
            // 网页 `.big-button { box-shadow: var(--shadow-lg) }`：圆外有一圈柔和投影，
            // 少了它圆就是一圈硬描边（实拍对比最明显的一处）
            .shadow(12.dp, CircleShape)
            // 网页 `.big-button.running { background: var(--bg-tint-danger,#fff2f0) }` → 真值 #FDF2F2
            .background(if (running) Pj.c(0xFFFDF2F2) else MaterialTheme.colorScheme.surface, CircleShape)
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
    // 网页 `.stat-label { font-size:12px; color:var(--text-hint) }`（亮 #6B6480）；
    // `.stat { min-width:55px }` 是 ≤480 那一档（≤768 是 70，桌面 80 —— 448dp 命中 55）
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.widthIn(min = 55.dp)) {
        Text(label, lineHeight = 19.2.sp, fontSize = 12.sp, color = Pj.c(0xFF6B6480))
        Spacer(Modifier.height(4.dp))
        Text(
            value,
            fontSize = if (live) 20.sp else 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (live) Pj.c(0xFFFF4D4F) else MaterialTheme.colorScheme.onSurface,
        )
    }
}

/**
 * 时间输入框。
 *
 * 网页端是 `n-date-picker ... clearable`：有值时右上角会出现一个清除按钮，点一下把值清空。
 * 原生这边没有这个控件，补一个同样的「有值才出现的 ✕」—— 否则填错时间只能打开弹窗
 * 再手输一遍，等于少了网页端一个标准动作。
 */
@Composable
private fun TimeBox(value: String?, placeholder: String, onClear: (() -> Unit)? = null, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            // 网页 `n-date-picker`（430 宽实量）：382×40、圆角 8、底 #FFFAFD、1px #EFE7EF 边，
            // 内部 input 字号 16px（lh 40）。之前是 15sp + 上下 13dp padding ⇒ 实测 48dp 高
            .height(40.dp)
            .background(Pj.c(0xFFFFFAFD), RoundedCornerShape(8.dp))
            .border(1.dp, Pj.c(0xFFEFE7EF), RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(start = 12.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            value ?: placeholder,
            modifier = Modifier.weight(1f),
            lineHeight = 25.6.sp, fontSize = 16.sp,
            color = if (value != null) Pj.c(0xFF1F1730) else Pj.c(0xFFB7B0C4),
        )
        if (value != null && onClear != null) {
            Box(
                Modifier
                    .size(20.dp)
                    .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.12f), CircleShape)
                    .clickable(onClick = onClear),
                contentAlignment = Alignment.Center,
            ) {
                Text("✕", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            // 网页 `n-date-picker` 右侧常驻一个日历图标（12×12 的图标位、16px 大小）
            androidx.compose.material3.Icon(
                Icons.Outlined.DateRange,
                contentDescription = null,
                tint = Pj.c(0xFFB7B0C4),
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

/**
 * 第 193 轮：补记「哪一天」的日期盘。
 *
 * 网页端两个 `n-date-picker[type=datetime]` 都带日期，但保存时只发 `HH:mm:ss`、会话又是
 * 今天那条 —— 选昨天等于白选（第 193 轮 README 记录）。App 这边把日期做实：
 * 选中的日期就是 `session_date`，服务端 rollup 把汇总写进那一天。
 * 回传 `yyyy-MM-dd`；未来日期由调用方拦（见 `onPick`）。
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun ManualDateDialog(initial: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val zone = java.time.ZoneId.systemDefault()
    val initDate = Dates.parseDate(initial) ?: Dates.today()
    val state = androidx.compose.material3.rememberDatePickerState(
        initialSelectedDateMillis = initDate.atStartOfDay(zone).toInstant().toEpochMilli(),
    )
    androidx.compose.material3.DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(
                onClick = {
                    // M3 日期盘回的是 **UTC 零点**的毫秒，按 UTC 取日期才是它显示的那一天
                    val picked = state.selectedDateMillis?.let {
                        java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneOffset.UTC).toLocalDate()
                    }
                    if (picked != null) onPick(picked.format(Dates.DATE))
                },
            ) { Text("确定") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    ) {
        androidx.compose.material3.DatePicker(state = state, showModeToggle = false)
    }
}

/**
 * 时间输入。
 *
 * 网页端用的是 `n-date-picker type=datetime`，但真正落库的只有 `HH:mm:ss`
 * （日期是上面那一行单独选的：默认今天，补记历史日子时按所选那天建会话 —— 第 193 / 195 轮）。
 * 手机上没有同款控件，这里就老老实实按 时/分/秒 三段输入 —— 秒很重要（宫缩常见 30~90 秒，
 * 只到分钟会把「45 秒」抹成「0 秒」或「1 分钟」）。
 */
@Composable
private fun HmsDialog(title: String, initial: String?, onConfirm: (String) -> Unit, onDismiss: () -> Unit) {
    // 默认值 = **NAS 墙钟**的此刻（第 184 轮）。这里填出来的值会原样 POST 给
    // `POST /contraction/:sid/items`（或断网时落进 outbox），服务端按 NAS 本机时区解释，
    // 所以默认值不能用设备墙钟：模拟器 GMT 时原来默认 17:45，网页端显示同一次宫缩在下午，
    // 而它真实发生在 NAS 的 01:45 —— 日期按 NAS、时刻按设备的半错位。
    val nowParts = Dates.nowHms().split(":")
    val init = initial?.split(":") ?: emptyList()
    var h by remember { mutableStateOf(init.getOrNull(0)?.trimStart('0')?.ifBlank { "0" } ?: (nowParts.getOrNull(0) ?: "0").trimStart('0').ifBlank { "0" }) }
    var m by remember { mutableStateOf(init.getOrNull(1) ?: nowParts.getOrNull(1) ?: "00") }
    var s by remember { mutableStateOf(init.getOrNull(2)?.take(2) ?: nowParts.getOrNull(2) ?: "00") }
    val valid = (h.toIntOrNull() ?: -1) in 0..23 &&
        (m.toIntOrNull() ?: -1) in 0..59 &&
        (s.toIntOrNull() ?: -1) in 0..59

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, lineHeight = 25.6.sp, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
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
        label = { Text(label, lineHeight = 17.6.sp, fontSize = 11.sp) },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        textStyle = MaterialTheme.typography.bodyLarge.copy(textAlign = TextAlign.Center),
    )
}

// ---------------- 纯函数口径 ----------------

/** 一次性提示标记的键（对应网页端 `pj.contractionHintSeen`） */
private const val HINT_CONTRACTION = "pj_contraction_hint_seen"

/** 断网时没能收尾的服务端会话 id（`meta` 表），下次进页面先关它，别被当成「未结束会话」接回去 */
private const val KEY_STALE_CX = "pj_contraction_stale_session"

/**
 * 离线草稿（第 189 轮，`meta` 表）：断网时攒下的 `localEntries` + 还在走字的起点。
 * 这两样原来只是页面 state，一离开页面 / 进程被回收就没了（详见 `persistDraft` 的注释）。
 */
private const val KEY_CX_DRAFT = "pj_contraction_draft"

/**
 * 「回来时已经挂了多久」的分界线：≤2 小时算「只是切出去了一会儿」，接着走字；
 * 更久则**不把空转算成一次宫缩** —— 与 `services/session-carry.js`、App `SessionResume.kt`
 * 收/接未结束会话的那条 2 小时规则同一个数值，别再各写一个。
 */
private const val DRAFT_RESUME_LIMIT_MS = 2 * 3_600_000L

/** 断网收尾凭据（第 141 轮）：会话 id + 那次宫缩实际持续了多少秒。
 * 只有时长在手，收尾时才能把 end_time 补成「服务端起点 + 时长」，
 * 而不是服务端 `now`（那等于把断网时长算成一次宫缩，能把当天的平均时长彻底带偏）。
 */
private class StaleCx(val sessionId: String, val durationSec: Int?)

/**
 * 离线草稿（第 189 轮）：`items` 是已经「开始→停止」的完整几次，`runStartMs` 是尚未停止的那一次的起点，
 * `seenMs` 是最后一次确认「它还活着」的时刻（只在恢复时用来判断挂了多久，不参与任何时长计算）。
 */
private class CxDraft(val items: List<CxEntry>, val runStartMs: Long?, val seenMs: Long)

/**
 * `meta` 里的草稿 JSON → [CxDraft]。脏数据一律当作「没有草稿」，绝不半信半疑地接一半回来。
 * 落的是**设备绝对值**，所以这里不做任何时区换算（换算发生在显示 / 落库那一刻）。
 */
private fun parseDraft(raw: String?): CxDraft? {
    val s = raw?.trim().orEmpty()
    if (s.isEmpty()) return null
    val o = runCatching { JSONObject(s) }.getOrNull() ?: return null
    val arr = o.optJSONArray("items") ?: JSONArray()
    val items = (0 until arr.length()).mapNotNull { i ->
        val p = arr.optJSONArray(i) ?: return@mapNotNull null
        val a = p.optLong(0, 0)
        val b = p.optLong(1, 0)
        // 结束 ≤ 开始的行没有意义（时长 0 / 负数），不进草稿
        if (a <= 0 || b <= a) null else CxEntry(a, b)
    }
    val run = if (o.isNull("run")) null else o.optLong("run", 0).takeIf { it > 0 }
    val seen = o.optLong("seen", 0)
    if (items.isEmpty() && run == null) return null
    return CxDraft(items, run, if (seen > 0) seen else System.currentTimeMillis())
}

/**
 * `meta` 里这条凭据有两种形态，都要认：
 *  - 第 140 轮写下的纯会话 id；
 *  - 第 141 轮起的 `{"s":"会话id","d":持续秒数}`。
 */
private fun parseStaleCx(raw: String?): StaleCx? {
    val s = raw?.trim().orEmpty()
    if (s.isEmpty()) return null
    if (!s.startsWith("{")) return StaleCx(s, null)
    val o = runCatching { JSONObject(s) }.getOrNull() ?: return null
    val sid = o.optString("s")
    if (sid.isBlank()) return null
    return StaleCx(sid, o.optInt("d", 0).takeIf { it > 0 })
}

/** `'HH:MM:SS'` 加 N 秒，跨零点回绕（与 `hmsDiffSeconds` 的 `+86400` 同口径） */
private fun addSeconds(hms: String, add: Int): String? {
    val base = hmsToSec(hms) ?: return null
    val t = ((base + add) % 86_400 + 86_400) % 86_400
    return String.format("%02d:%02d:%02d", t / 3600, (t % 3600) / 60, t % 60)
}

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

/**
 * 离线记录：把本地攒的 `(startMs, endMs)` 折成界面行。
 * 口径照服务端（`routes/contraction.js` 的明细查询）：持续/间隔都取整秒，
 * 第一行的「距上次间隔」为空。
 */
private fun buildLocalRows(entries: List<CxEntry>, offsetMs: Long): List<CxRow> {
    val sorted = entries.sortedBy { it.startMs }
    return sorted.mapIndexed { i, e ->
        val dur = ((e.endMs - e.startMs) / 1000).toInt().coerceAtLeast(0)
        val iv = if (i == 0) null else ((e.startMs - sorted[i - 1].endMs) / 1000).toInt()
        CxRow(Dates.hms(e.startMs + offsetMs), Dates.hms(e.endMs + offsetMs), dur, iv)
    }
}

/**
 * 离线版 5-1-1 判读 —— 与 `routes/contraction.js` 的 analysis 同一套规则：
 * 以**最后一条宫缩**为锚点往前取 60 分钟窗口，窗口内 ≥12 次、每次都 ≥60 秒、
 * 且窗口内首末跨度 ≥55 分钟（留 5 分钟余量）才算满足。
 */
private fun local511(entries: List<CxEntry>): Boolean {
    val done = entries.filter { it.endMs > it.startMs }.sortedBy { it.startMs }
    if (done.isEmpty()) return false
    val anchor = done.last().startMs
    val window = done.filter { it.startMs <= anchor && it.startMs >= anchor - 60L * 60 * 1000 }
    if (window.size < 12) return false
    if (!window.all { (it.endMs - it.startMs) >= 60_000 }) return false
    return (anchor - window.first().startMs) / 60_000 >= 55
}

/** 今天的 `HH:mm:ss` → 当天毫秒时间戳（离线落库用；时区跟设备走） */
private fun todayHmsMs(hms: String?): Long? {
    val sec = hmsToSec(hms) ?: return null
    val base = Dates.today()
        .atStartOfDay(java.time.ZoneId.systemDefault())
        .toInstant()
        .toEpochMilli()
    return base + sec * 1000L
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
