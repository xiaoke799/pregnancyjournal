package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Clinical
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
 * 胎动计数（对齐 `frontend/src/views/FetalMovementCounterView.vue`）。
 *
 * 与网页端同一套行为：
 *   · 进页面先接回今天还没结束的那次计数（多条未结束留最晚的一条，更早的顺手收尾）；
 *   · 「开始计数」建会话，「记录胎动」逐次追加，「结束计数」补 end_time ——
 *     服务端在这一步把当天汇总写回 daily_record，首页/记录/统计才看得到；
 *   · 数着数着实时折算「每小时几次」，不足 1 分钟不折算（那会得出荒谬数字）。
 *
 * 在线路径照网页端走业务接口（REST + HMAC 签名）：会话结束那一步由服务端写汇总。
 * 离线路径（第 139 轮补）走本地 outbox：1 条 `fetal_movement_session` + N 条 `fetal_movement`，
 * 联网后由 SyncEngine 补传，服务端 `sync.js` 的 `_rollupAppended` 再把当天汇总写回 daily_record。
 * 两条路径的字段口径完全一致（`total_count` / `start_time` / 每条明细的 UTC `timestamp`），
 * 所以补传之后网页端与 App 看到的是同一次计数，不会出现「手机上有、网页上没有」。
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
     * 离线兜底（第 139 轮，和宫缩页同一套思路）。
     *
     * 原来这里「开始计数」一发不出去就只弹一句「开始计数失败」，用户断网时根本没法数胎动 ——
     * 而数胎动恰恰常发生在家里信号差的时候。现在连不上 NAS 就把整页切成离线：
     * 每次点「记录胎动」只往内存里追加一个时间戳，本地判读照常走；
     * 点「结束计数」时一次落成 1 条 session + N 条明细进 outbox，联网后自动补传。
     */
    var offline by remember { mutableStateOf(false) }
    var localStartMs by remember { mutableStateOf(0L) }
    var localKicks by remember { mutableStateOf<List<Long>>(emptyList()) }
    // 第 143 轮：离线会话的时间也要按 NAS 墙钟写（设备 GMT、NAS UTC+8 会整差 8 小时）
    // 第 187 轮：每秒对一次实时偏移（页面开着时换时区，屏上时间与落库时间不能各用一套钟）
    var offsetMs by remember { mutableStateOf(ServerClock.offset(app.store)) }
    LaunchedEffect(Unit) {
        while (true) {
            offsetMs = ServerClock.peek()
            delay(1000)
        }
    }
    // 第 143 轮：断网中途网回来了 —— 只做提示，不把正在进行的一次计数拆成两半
    var netBack by remember { mutableStateOf(false) }

    /** 第 190 轮：接回草稿时的说明条（与跨零点说明条同位、同色） */
    var draftNote by remember { mutableStateOf<String?>(null) }

    /**
     * 把「断网时正在数的这一次」写进 `meta`（第 190 轮）。
     *
     * 为什么必须落盘：`localKicks` / `localStartMs` 只是 `remember` 的页面 state。修前实测——
     * 断网点「开始计数」、记了 2 下、按系统返回键退出（或进程被回收），再进这一页**一次都不剩**：
     * `meta` 里没有任何草稿、`outbox` 一条没多。点「关闭」按钮那条路会落库（第 139 轮），
     * 但返回键 / 划走 / 被杀这条更常见的路什么都没留 —— 「串」的断点决定了数据在不在。
     *
     * 落的是**设备绝对值**（毫秒），不落 `HH:MM:SS`：恢复时按当下 NAS 偏移换算（同第 187 轮），
     * 归属日仍在落库那一刻按起点算（同第 188 轮）。
     * 心跳不用单独存：胎动这边「最后一次活动」天然是 `kicks.last()`（一次都没记时才是起点），
     * 与服务端 `session-carry` 判「停了多久」的口径完全同一份。
     */
    fun persistFmDraft() {
        val start = localStartMs
        if (start <= 0L || !offline || localKicks.isEmpty() && !isRunning) {
            app.store.setMeta(KEY_FM_DRAFT, null)
            return
        }
        val arr = JSONArray()
        localKicks.forEach { arr.put(it) }
        val o = JSONObject()
            .put("v", 1)
            .put("start", start)
            .put("kicks", arr)
            .put("sid", sessionId ?: JSONObject.NULL)
        app.store.setMeta(KEY_FM_DRAFT, o.toString())
    }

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

    /**
     * 离线期间每 5 秒探一次活（第 143 轮，宫缩页同一套）。
     *
     * 原来切到离线后这一页到关掉为止都不再试网络：出电梯、Wi-Fi 回来了，界面还挂着
     * 「连不上 NAS」，而且接着点「开始计数」仍走本地路径，数据要多等一次同步才上 NAS。
     * 这里只探活、不中途换路（一次计数拆两半会让 total_count 和时长都对不上），
     * 把「网回来了」告诉用户，下一次开始自动走在线。
     */
    LaunchedEffect(offline) {
        if (!offline) {
            netBack = false
            return@LaunchedEffect
        }
        while (offline && !netBack) {
            delay(5000)
            runCatching { withContext(Dispatchers.IO) { app.api.state() } }
                .onSuccess { st ->
                    ServerClock.calibrateFromState(app.store, st)
                    offsetMs = ServerClock.offset(app.store)
                    if (offline) netBack = true
                }
        }
    }

    fun toast(msg: String) = Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()

    /**
     * 「离开这一页」的唯一出口（第 190 轮把「关闭」按钮与系统返回键合并到这里）。
     *
     * 原来只有「关闭」按钮这条路会落库，按系统返回键则**整个 App 直接退出**（这一页没有 BackHandler，
     * 返回键落到 Activity 默认行为）—— 实测断网记了 2 下、按返回键、再进页面：一次都不剩。同一个「离开」，
     * 两种入口两种命运；现在两个入口都走这里。
     *
     * 三档：① 离线且已经记了几次 ⇒ 先落成会话进 outbox 再走；② 离线、开始了但一次都没记 ⇒
     * 把「还在计数」留在草稿里（下次进来接着数，不丢一个正在走的计时器）；③ 在线 ⇒ 只补一轮同步。
     */
    fun closeScreen() {
        if (offline && localKicks.isNotEmpty()) {
            val kicks = localKicks
            val start = localStartMs
            localKicks = emptyList()
            app.store.setMeta(KEY_FM_DRAFT, null)
            scope.launch {
                withContext(Dispatchers.IO) {
                    app.repo.saveFetalSession(ServerClock.dateStr(app.store, start), start, kicks)
                }
                app.sync.requestSync()
                toast("已把 ${kicks.size} 次胎动记在本机，联网后自动同步")
                onBack()
            }
        } else if (offline && isRunning) {
            persistFmDraft()
            toast("这次还在计数（还没记胎动），下次进这一页接着数")
            onBack()
        } else {
            // 在线数到一半就退出：服务端这几下都记下了，但本地 daily_record 镜像
            // 还停在进页面时的数字。整轮同步只踢这一次（第 166 轮：原来每记一笔就踢，
            // 页面挂着的这几十秒里谁都不读镜像，纯浪费；离开时补一次就够）。
            if (kickCount > 0) app.sync.requestSync()
            onBack()
        }
    }

    // 进页面：接回还没结束的会话（不新建）
    // 🔴 网络调用必须切到 IO：LaunchedEffect 跑在 Main，HttpURLConnection 在上面会抛
    //    NetworkOnMainThreadException（message 为 null，界面上只剩一句「网络请求失败」）
    //
    // 【跨零点（第 178 轮）】原来只看今天的会话：23:50 开始数、00:10 接着数，第二天一条都查不到
    // ⇒ 点「开始」新建一条，昨天那条永远挂着（首页一直「计时中」，再没有任何人能结束它）。
    // 现在 `includeOpen = true` 会把昨天未结束的带回来，收/接的结论由服务端给（见 SessionResume.kt）：
    // 最后一次胎动 ≤ 2 小时 ⇒ 接着数；更久 ⇒ 按「最后一次胎动的时刻」收尾，记回昨天。
    var carriedFrom by remember { mutableStateOf<String?>(null) }
    // 第 310 轮：这一段（与宫缩页同构）原来整块 `runCatching` 吞异常 —— 连不上 NAS 时页面看起来
    // 就是「今天还没开始数」，用户以为上午那次数没了。现在把读失败按 `FailKind` 分档摆在 PendingBar 下面。
    var resumeStale by remember { mutableStateOf<FailKind?>(null) }
    var resumeDetail by remember { mutableStateOf<String?>(null) }
    var resumeTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(resumeTick) {
        // ---- 第 190 轮：先接回上次断网时攒下的草稿 ----
        // 有草稿就**不再走下面「接回服务端未结束会话」**：那一段会把服务端那条会话的次数铺进来，
        // 与本地这一批各算一份。三档语义按「最后一次胎动距今多久」分（与服务端 `session-carry` 同一条 2 小时线）：
        //   ① ≤ 2 小时  ⇒ 接着数（计时器继续走字，已记的次数接回来）；
        //   ② > 2 小时且已经记了几次 ⇒ 按**最后一次胎动的时刻**封存进 outbox（不编造「到现在」，
        //      也不丢那几次 —— 每一下都是用户真按过的）；
        //   ③ > 2 小时且一次都没记   ⇒ 直接丢（没有任何数据可留），说清原因。
        val draft = parseFmDraft(app.store.meta(KEY_FM_DRAFT))
        if (draft != null) {
            val start = draft.startMs
            val kicks = draft.kicks.sorted()
            val lastAt = kicks.lastOrNull() ?: start
            val idleMs = System.currentTimeMillis() - lastAt
            val startHm = Dates.hms(start + offsetMs)
            offline = true
            when {
                idleMs > FM_DRAFT_LIMIT_MS && kicks.isEmpty() -> {
                    app.store.setMeta(KEY_FM_DRAFT, null)
                    offline = false
                    draftNote = "上次 $startHm 开始的那次计数已经停了 ${idleMs / 3_600_000L} 小时，" +
                        "一次都没记，这次没有算成一次计数"
                }
                idleMs > FM_DRAFT_LIMIT_MS -> {
                    withContext(Dispatchers.IO) {
                        // 数到一半断网时服务端那条会话还开着：能收就收掉（同「结束计数」的离线分支）
                        draft.sid?.let { s -> runCatching { app.api.endFetalSession(s) } }
                        app.repo.saveFetalSession(ServerClock.dateStr(app.store, start), start, kicks)
                    }
                    app.store.setMeta(KEY_FM_DRAFT, null)
                    offline = false
                    app.sync.requestSync()
                    draftNote = "上次 $startHm 开始的那次计数已经停了 ${idleMs / 3_600_000L} 小时，" +
                        "记下的 ${kicks.size} 次已经存在手机上（按最后一次胎动的时刻 " +
                        "${Dates.hms(lastAt + offsetMs)} 收尾），联网后自动同步"
                }
                else -> {
                    sessionId = draft.sid
                    localStartMs = start
                    localKicks = kicks
                    kickCount = kicks.size
                    startTime = startHm
                    elapsedBase = ((System.currentTimeMillis() - start) / 1000).toInt().coerceAtLeast(0)
                    baseAtMs = System.currentTimeMillis()
                    isRunning = true
                    draftNote = if (kicks.isNotEmpty()) {
                        "已接回上次断网时记的 ${kicks.size} 次胎动（还没上 NAS），点「结束计数」一起提交"
                    } else {
                        "上次 $startHm 开始的那次还在计数，接着数"
                    }
                }
            }
            return@LaunchedEffect
        }

        if (!app.prefs.isPaired) return@LaunchedEffect
        val resumeRes = runCatching {
            val pregnancyId = app.repo.pregnancyId()
            if (pregnancyId.isBlank()) return@runCatching
            val picked = withContext(Dispatchers.IO) {
                // 只取「还没结束」的会话（含昨天跨零点的）；参考「今天」由服务端按 NAS 本机日期算
                val list: JSONArray = app.api.fetalOpenSessions(pregnancyId)
                val open = pickOpenSessions(list)
                // 「早就停了」的跨零点会话先收尾：收在最后一次胎动的时刻，不把挂一夜的空转算成时长
                open.expired.forEach { s ->
                    runCatching { app.api.endFetalSession(s.optString("id"), closeAtOf(s)) }
                }
                val keep = open.keep ?: return@withContext null
                // 更早的未结束会话顺手收尾，别让它们永远挂着（首页会一直显示「计时中」）
                open.stale.forEach { s ->
                    runCatching { app.api.endFetalSession(s.optString("id"), closeAtOf(s)) }
                }
                val kickRows = app.api.fetalKicks(keep.optString("id"))
                ResumePick(
                    session = keep,
                    kickCount = kickRows.length(),
                    firstKickTs = kickRows.optJSONObject(0)?.optString("timestamp"),
                    carriedFrom = open.carriedFrom,
                    expiredNote = open.expired.firstOrNull()?.let { s ->
                        val idle = idleMinutesOf(s)
                        // 「记在前一天」只对跨零点的会话成立（第 179 轮）：当天空转 3 小时的那条
                        // 收尾后仍属今天，写成「前一天」会把人指到昨天根本不存在的日报
                        val which = if (s.optBoolean("carry_over", false)) "记在前一天" else "记在今天"
                        "${s.optString("session_date")} ${s.optString("start_time").take(5)} 那次计数停了" +
                            (if (idle != null && idle >= 60) "约 ${idle / 60} 小时" else "一会儿") +
                            "，已按最后一次胎动的时刻（${(closeAtOf(s) ?: "").take(5)}）收尾，$which"
                    },
                )
            } ?: return@runCatching
            sessionId = picked.session.optString("id")
            startTime = picked.session.optString("start_time").ifBlank { null }
            kickCount = if (picked.kickCount > 0) picked.kickCount else picked.session.optInt("total_count", 0)
            carriedFrom = picked.carriedFrom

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
            picked.expiredNote?.let { toast(it) }
            toast(
                "已恢复" + (picked.carriedFrom?.let { "$it " } ?: "今天 ") +
                    (startTime?.take(5) ?: "") + " 开始的计数，可以接着数"
            )
        }
        resumeStale = resumeRes.exceptionOrNull()?.let { it.failKind() }
        resumeDetail = resumeRes.exceptionOrNull()?.message
    }

    val elapsedSeconds: Int? = run {
        if (!isRunning) return@run null
        val base = elapsedBase
        if (base != null && baseAtMs > 0) {
            // 基准来自 NAS 的时钟，本地只负责每秒往上加
            base + ((nowTick - baseAtMs) / 1000).toInt()
        } else {
            // 拿不到绝对时刻才退回墙钟相减：start_time 是 NAS 墙钟，所以「现在」也要换算过去（第 143 轮）
            val s = hmsToSec(startTime) ?: return@run null
            val cal = java.util.Calendar.getInstance().apply { timeInMillis = nowTick + offsetMs }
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
        // 系统返回键与「关闭」走同一条出口（第 190 轮）：否则返回键会让整个 App 退出，
        // 离线这一刻攒下的次数连落库的机会都没有
        BackHandler { closeScreen() }

        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            // 网页 `.close-btn` 是裸文字按钮：文字左沿就落在页面 20px 内边距上。
            // 不能用 TextButton —— Material3 给它 `defaultMinSize(minWidth = 58.dp)` + 居中内容，
            // 就算 contentPadding 归零，「关闭」仍被推到中间（实测左沿 33dp 而不是 20dp），
            // 标题也跟着右移 26dp。这里用裸 Text + clickable，纵向补 8dp 撑到 ~42dp 触摸高度。
            Text(
                "关闭",
                modifier = Modifier
                    .clickable { closeScreen() }
                    // 网页 `.close-btn`：盒子 32×40、左沿就在页面 20px 内边距上，标题 x64
                    // （430 宽实量）—— 原来多带 `end=12`，标题被推到 x77
                    .padding(top = 8.dp, bottom = 8.dp),
                fontSize = 16.sp,
                lineHeight = 25.6.sp,
                color = Pj.c(0xFF5C5275),
            )
            Spacer(Modifier.size(12.dp))
            // 网页 `h2`（手机档 global.css `@media max-width:768px { h2 { font-size: 19px } }`）：
            // 19px / 700 / line-height 1.3 / letter-spacing -0.01em。原先是 titleLarge 22sp + SemiBold。
            Text(
                "胎动计数",
                fontSize = 19.sp,
                lineHeight = 24.7.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.19).sp,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        Spacer(Modifier.height(32.dp))

        // 第 304 轮：与宫缩页同一条「还没传到 NAS」提示（胎动也是先落本机、再补推）；
        // 与下面那条 `offline` 说明分工不同：这条数的是**队列里还有几条**，那条说的是「这次记在哪」
        PendingBar(app, "这次胎动")

        // 第 310 轮：进页接回上次计数失败（以前被 `runCatching` 吞掉，页面像「今天还没开始数」）
        if (resumeStale != null) {
            FailLine(
                kind = resumeStale,
                subject = "上次的胎动计数",
                detail = resumeDetail,
                onRetry = { resumeTick += 1 },
                modifier = Modifier.padding(top = 2.dp, bottom = 2.dp),
            )
        }

        // 跨零点接回 / 草稿接回的说明条：网页端这两条在**会话信息条下面**（kick 按钮 → 开始时间
        // → carry-note → fm-live → fm-std 的顺序），所以在 KickButton 之后才画（见下面那一段）。

        // 离线态明说一句：数据现在只在手机上（联网后自动补传），不能让用户以为没记上
        if (offline) {
            Text(
                if (netBack) "网络已恢复：这次仍先存在手机上，结束后一起补传" else "连不上 NAS，本次记录先存在手机上，联网后自动同步",
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Pj.c(0xFFFFF5FA), RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                textAlign = TextAlign.Center,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                // 第 144 轮：亮 4.32:1 / 深 4.03:1 都不到 AA 的 4.5:1（12sp 小字），
                // 改用 Pj.bannerInk（亮 #B23C72 5.2:1 / 深 #F0A6C8 8.2:1）。
                color = Pj.bannerInk,
            )
            Spacer(Modifier.height(12.dp))
        }

        // 网页是整页滚动（`.fetal-counter` 只给 min-height:100vh），411×683 这类屏幕
        // 内容比视口高约 45px，要滚一点才能看到底部按钮。App 这里保留「底部按钮常驻」，
        // 只让中间内容滚动 —— 静态取景与网页一致，又不把主操作按钮推到屏幕外。
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // `.count-display { font-size: 96px }` 且没有覆盖 line-height ⇒ 继承 body 的 1.6
            // （96 × 1.6 = 153.6）。原先写死 104sp，数字下方比网页紧 50dp。
            Text(
                kickCount.toString(),
                fontSize = 96.sp,
                lineHeight = 153.6.sp,
                fontWeight = FontWeight.ExtraBold,
                color = Pj.c(0xFFC44680),
            )
            Text(
                "胎动次数",
                fontSize = 18.sp,
                lineHeight = 28.8.sp,
                color = Pj.c(0xFF5C5275),
            )
            Spacer(Modifier.height(32.dp))

            KickButton(
                enabled = isRunning,
                onClick = {
                    if (recording) return@KickButton
                    // 离线：一次点击就是一条胎动，时间戳就用手机本地时钟（补传时原样上去）
                    if (offline) {
                        localKicks = localKicks + System.currentTimeMillis()
                        kickCount += 1
                        persistFmDraft() // 第 190 轮：每一下都落盘，别等离开这一页才想起来
                        return@KickButton
                    }
                    val sid = sessionId
                    if (sid == null) return@KickButton
                    recording = true
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { app.api.recordKick(sid) } }
                            .onSuccess {
                                kickCount += 1
                                // 第 166 轮起**不再每记一次就踢一整轮同步**：
                                // 这一下服务端确实写了 daily_record 汇总，但镜像没人读（首页/记录页
                                // 都没挂载），每踢一次就是 pull + pregnancies + conflicts 三条白跑。
                                // 收口挪到「结束计数」与「在线中途关闭」各一次。
                            }
                            .onFailure { e ->
                                // 数到一半断网：这一下不能白点。已经在线记下的那些服务端有，
                                // 从这里开始转离线，结束时另落一条本地会话，一天的合计仍然对得上。
                                if (e.isRetryableTransport()) {
                                    val now = System.currentTimeMillis()
                                    offline = true
                                    localStartMs = now
                                    localKicks = listOf(now)
                                    kickCount += 1
                                    elapsedBase = ((now - (baseAtMs.takeIf { it > 0 } ?: now)) / 1000).toInt()
                                        .coerceAtLeast(0)
                                    baseAtMs = now
                                    persistFmDraft() // 第 190 轮：中途转离线这一批也要落盘
                                    toast("连不上 NAS，已切到离线记录，联网后自动同步")
                                } else {
                                    toast(e.message ?: "记录胎动失败，请重试")
                                }
                            }
                        recording = false
                    }
                },
            )

            val st = startTime
            if (st != null) {
                Spacer(Modifier.height(24.dp))
                Text(
                    buildString {
                        // 网页端直接渲染服务端的 `start_time`（`HH:MM:SS`），这里保持一致；
                        // 只截到分钟会让「16:45:03」和「16:45:58」看起来是同一次。
                        append("开始时间：$st")
                        if (isRunning) append(" · 已计 $elapsedText")
                    },
                    modifier = Modifier.widthIn(max = 320.dp),
                    textAlign = TextAlign.Center,
                    fontSize = 14.sp,
                    lineHeight = 22.4.sp,
                    color = Pj.c(0xFF6B6480),
                )
            }

            // 跨零点接回 / 草稿接回的说明条：网页 `.carry-note { margin:10px auto 0; max-width:320;
            // padding:8px 10px; border-radius:10px; font-size:12/1.55; color:var(--text-secondary);
            // background:var(--bg-color-2); border:1px solid var(--warning-color) }`
            val noteStyle: Modifier = Modifier
                .widthIn(max = 320.dp)
                .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
                // 第 219 轮：`--warning-color` 真值 #F0A020（`#f59e0b` 只是兜底）
                .border(1.dp, Pj.c(0xFFF0A020), RoundedCornerShape(10.dp))
                .padding(horizontal = 10.dp, vertical = 8.dp)
            carriedFrom?.let { day ->
                Spacer(Modifier.height(10.dp))
                Text(
                    carryNote(day, startTime),
                    modifier = noteStyle,
                    textAlign = TextAlign.Center,
                    fontSize = 12.sp,
                    lineHeight = 18.6.sp,
                    color = Pj.c(0xFF5C5275),
                )
            }
            draftNote?.let { note ->
                Spacer(Modifier.height(10.dp))
                Text(
                    note,
                    modifier = noteStyle,
                    textAlign = TextAlign.Center,
                    fontSize = 12.sp,
                    lineHeight = 18.6.sp,
                    color = Pj.c(0xFF5C5275),
                )
            }

            if (isRunning && judge.level != Clinical.Level.Unknown) {
                Spacer(Modifier.height(12.dp))
                Column(
                    Modifier
                        .widthIn(max = 320.dp)
                        // 网页 `.fm-live`：底 --bg-color-2 #f6f1ee、边 --border-color-soft #f6f0f6
                        .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
                        .border(1.dp, Pj.c(0xFFF6F0F6), RoundedCornerShape(10.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        judge.text,
                        fontSize = 14.sp,
                        lineHeight = 22.4.sp,
                        fontWeight = FontWeight.Bold,
                        color = Pj.c(judge.color),
                    )
                    Text(
                        judge.detail,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = Pj.c(0xFF5C5275),
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            Text(
                "参考：孕 ${Clinical.FmStandard.startWeek} 周起每天早、中、晚各数 1 小时，" +
                    "正常每小时 ≥${Clinical.FmStandard.perHourNormal} 次（12 小时累计 ≥" +
                    "${Clinical.FmStandard.per12hNormal} 次）；明显比平时少一半以上请及时就医。",
                modifier = Modifier.widthIn(max = 320.dp),
                fontSize = 11.5.sp,
                lineHeight = 17.25.sp,
                color = Pj.c(0xFF6B6480),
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
                            /** 本地开一次计数：起点用手机时钟，结束时间与每条明细都从这些毫秒推出来 */
                            fun startLocally() {
                                val now = System.currentTimeMillis()
                                localStartMs = now
                                localKicks = emptyList()
                                kickCount = 0
                                // 界面上的「开始时间」与最终写进 NAS 的 start_time 必须同一个口径，
                                // 否则手机看到 01:48、网页看到 09:48（第 143 轮）
                                startTime = Dates.hms(now + offsetMs)
                                elapsedBase = 0
                                baseAtMs = now
                                isRunning = true
                                persistFmDraft() // 第 190 轮：开始了就落盘（一次都没记时也要能「接着数」）
                            }
                            // 网回来了、手里也没有待落库的离线计数：就地回在线，别让用户退出重进
                            if (offline && netBack && localKicks.isEmpty() && !isRunning) {
                                offline = false
                                netBack = false
                                app.store.setMeta(KEY_FM_DRAFT, null) // 第 190 轮：回在线就不再留草稿
                            }
                            if (offline) {
                                startLocally()
                                starting = false
                                return@launch
                            }
                            runCatching {
                                if (!app.prefs.isPaired) throw IllegalStateException("还没有配对这台设备")
                                val pid = app.repo.pregnancyId()
                                if (pid.isBlank()) throw IllegalStateException("还没取到孕期信息，请先在「设置」里完成初始设置")
                                withContext(Dispatchers.IO) { app.api.createFetalSession(pid) }
                            }.onSuccess { data ->
                                sessionId = data.optString("id")
                                // 就地校准 NAS 墙钟（第 143 轮）：服务端刚回的 start_time 就是「此刻」
                                ServerClock.calibrateFromHms(app.store, data.optString("start_time"))
                                offsetMs = ServerClock.offset(app.store)
                                kickCount = 0
                                startTime = data.optString("start_time").ifBlank { null }
                                elapsedBase = 0
                                baseAtMs = System.currentTimeMillis()
                                isRunning = true
                            }.onFailure { e ->
                                // 连不上 NAS（断网 / 网关 5xx）：本地先把计数开起来，别让用户白等
                                if (e.isRetryableTransport()) {
                                    offline = true
                                    startLocally()
                                    toast("连不上 NAS，已切到离线计数，联网后自动同步")
                                } else {
                                    toast("开始计数失败：${e.message ?: "请检查网络后重试"}")
                                }
                            }
                            starting = false
                        }
                    },
                    enabled = !starting,
                    // 网页 `.start-btn { border-radius: var(--radius-lg) }`，手机档 --radius-lg 是 14px
                    // （global.css `@media max-width:768px` 覆盖成 14），原来是 12dp。
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Pj.c(0xFFC44680)),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 32.dp, vertical = 12.dp),
                ) { Text(if (starting) "正在开始…" else "开始计数", fontSize = 16.sp, lineHeight = 25.6.sp, fontWeight = FontWeight.SemiBold) }
            } else {
                Button(
                    onClick = {
                        val sid = sessionId
                        if (sid == null && !offline) { toast("还没开始计数"); return@Button }
                        if (ending) return@Button
                        ending = true
                        scope.launch {
                            // 离线结束：一次落成 1 条 session + N 条明细进 outbox
                            if (offline) {
                                val kicks = localKicks
                                val onlineSession = sid
                                if (kicks.isEmpty()) {
                                    // 一条都没记就别留空壳会话（网页端结束空会话也会留一条 total_count=0 的壳）
                                    toast("这次还没记录胎动")
                                    isRunning = false
                                    offline = false
                                    startTime = null
                                    app.store.setMeta(KEY_FM_DRAFT, null) // 第 190 轮：空计数没有可提交的东西
                                    draftNote = null
                                    ending = false
                                    return@launch
                                }
                                withContext(Dispatchers.IO) {
                                    // 数到一半断网时服务端那条会话还开着：能收就顺手收掉，
                                    // 收不掉也无妨，下次进页面会自动接回它。
                                    if (onlineSession != null) {
                                        runCatching { app.api.endFetalSession(onlineSession) }
                                    }
                                    app.repo.saveFetalSession(ServerClock.dateStr(app.store, localStartMs), localStartMs, kicks)
                                }
                                // 第 190 轮：这一批已经落了 outbox，草稿要立刻清掉 ——
                                // 不清的话下次进页面会把它当成「还没提交」再接回来，同一批提交两遍
                                app.store.setMeta(KEY_FM_DRAFT, null)
                                isRunning = false
                                sessionId = null
                                localKicks = emptyList()
                                elapsedBase = null
                                baseAtMs = 0L
                                draftNote = null
                                app.sync.requestSync()
                                toast("已记在本机 ${kicks.size} 次胎动，联网后自动同步")
                                ending = false
                                onBack()
                                return@launch
                            }
                            runCatching { withContext(Dispatchers.IO) { app.api.endFetalSession(sid!!) } }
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
                                .onFailure { e ->
                                    // 在线记的次数服务端都已经有了，丢的只是「结束」这一步；
                                    // 会话仍挂着，下次进本页会自动接回，所以这里不写本地 outbox（避免重复计）。
                                    if (e.isRetryableTransport()) {
                                        toast("连不上 NAS，这次计数还没结束，下次进页面会自动接回")
                                    } else {
                                        toast("结束计数失败，请重试：${e.message ?: ""}")
                                    }
                                }
                            ending = false
                        }
                    },
                    enabled = !ending,
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Pj.c(0xFFC44680)),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 32.dp, vertical = 12.dp),
                ) { Text(if (ending) "正在结束…" else "结束计数", fontSize = 16.sp, lineHeight = 25.6.sp, fontWeight = FontWeight.SemiBold) }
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
    // 三个色都直接取网页 `.kick-button` 的变量，不再走 Material 的近似色：
    //   可用：文字/边框 --primary-color #c44680、底 --bg-card #fff（Material primary 是 #e06a78，偏粉）
    //   禁用：文字 --text-hint #6b6480、边框 --border-color-strong #e1d5e3、底 --bg-color-2 #f6f1ee
    val textColor = if (enabled) Pj.c(0xFFC44680) else Pj.c(0xFF6B6480)
    val borderColor = if (enabled) Pj.c(0xFFC44680) else Pj.c(0xFFE1D5E3)
    val bg = if (enabled) Pj.c(0xFFFFFFFF) else Pj.c(0xFFF6F1EE)
    // 网页端 `.kick-button:active { transform: scale(0.95) }` —— 按下去要有「被按下」的实感，
    // 否则这个大圆按钮点完只有 toast，手指感觉不到自己点到了。
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed && enabled) 0.95f else 1f, label = "kickScale")
    Box(
        Modifier
            .size(160.dp)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .shadow(if (enabled) 12.dp else 0.dp, CircleShape)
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
        Text("记录胎动", fontSize = 20.sp, lineHeight = 32.sp, fontWeight = FontWeight.SemiBold, color = textColor)
    }
}

/** 恢复会话时挑出来的那一份现场 */
private data class ResumePick(
    val session: JSONObject,
    val kickCount: Int,
    val firstKickTs: String?,
    /** 昨天开始的（跨零点）会话属于哪一天；今天开始的是 null */
    val carriedFrom: String?,
    /** 「昨天那次已经停了、按最后一条记录收尾」的说明（没有则 null） */
    val expiredNote: String?,
)

// ---------------- 第 190 轮：离线草稿 ----------------

/** `meta` 里那张草稿：断网时正在数的那一次（还没提交到 outbox） */
private const val KEY_FM_DRAFT = "pj_fetal_draft"

/**
 * 「上次那一批还能不能接着算」的阈值：最后一次胎动距今 ≤ 2 小时即接着数，
 * 与 `services/session-carry.js`、App `SessionResume.kt` 用的同一条线。
 */
private const val FM_DRAFT_LIMIT_MS = 2 * 3_600_000L

private data class FmDraft(
    val startMs: Long,
    val kicks: List<Long>,
    /** 数到一半断网时，服务端那条会话的 id（能收就收掉，免得网页端永远「计数中」） */
    val sid: String?,
)

private fun parseFmDraft(raw: String?): FmDraft? {
    if (raw.isNullOrBlank()) return null
    return runCatching {
        val o = JSONObject(raw)
        val start = o.optLong("start", 0L)
        if (start <= 0L) return null
        val arr = o.optJSONArray("kicks") ?: JSONArray()
        val kicks = (0 until arr.length()).mapNotNull { i ->
            arr.optLong(i, 0L).takeIf { it > 0L }
        }
        val sid = if (o.isNull("sid")) null else o.optString("sid").takeIf { it.isNotBlank() }
        FmDraft(start, kicks, sid)
    }.getOrNull()
}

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
