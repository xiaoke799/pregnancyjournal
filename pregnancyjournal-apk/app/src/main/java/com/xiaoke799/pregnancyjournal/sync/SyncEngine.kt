package com.xiaoke799.pregnancyjournal.sync

import com.xiaoke799.pregnancyjournal.data.ConflictRow
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.OutboxOp
import com.xiaoke799.pregnancyjournal.data.Prefs
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.data.SyncStore
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.data.strings
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.Endpoints
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.Tailnet
import com.xiaoke799.pregnancyjournal.net.isRetryableTransport
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.failHint
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

data class SyncStatus(
    val running: Boolean = false,
    val lastSyncAt: Long? = null,
    val pending: Int = 0,
    val conflicts: Int = 0,
    val failed: Int = 0,
    val epoch: Int = 0,
    val serverTime: String? = null,
    val lastError: String? = null,
    val lastSummary: String? = null,
    /** 已经排上第几次自动重试（1..retryMax）；0 表示当前没有待重试的失败 */
    val retryAttempt: Int = 0,
    val retryMax: Int = 0,
    /** 下一次自动重试的计划时刻（毫秒时间戳）；null 表示没有排 */
    val retryAt: Long? = null,
    /**
     * 这次失败是「NAS 那边暂时不行」而不是「手机没网」。
     *
     * 为什么要分开：网关/反代回 502/503/504 时手机 Wi-Fi 是好的，界面却写「网络还没通」，
     * 用户会去开关 Wi-Fi、重启路由器 —— 治不了。第 85 轮真跑 502/503/504 时才发现这句是错的。
     */
    val serverSide: Boolean = false,
    /**
     * 第 259 轮：这次失败的**档位**（`FailKind`），供各页面把「等一会儿」和「去改数据 / 重新配对」
     * 分开。`lastError` 只是一句话，页面自己没法再判断；`serverSide` 只分了「谁的问题」，
     * 没分 5xx 与 4xx。首次同步成功后清空。
     */
    val failKind: com.xiaoke799.pregnancyjournal.net.FailKind? = null,
)

data class SyncReport(
    val pushed: Int = 0,
    val pulled: Int = 0,
    val conflicts: Int = 0,
    val error: String? = null,
)

/**
 * 增量同步实现，逐条对着 `docs/mobile-sync-protocol.md` 落：
 *   · 上传：op_id 幂等；冲突不覆盖、留在服务器等人选；rejected 进错误箱不乱重试；
 *   · 拉取：since 游标（含等号，靠 id 去重）、truncated 逐表推进、deletions 照单删、
 *     epoch 变了清缓存全量重拉；
 *   · 本地有未提交改动的行，拉取时**不覆盖**（否则白天离线记的东西晚上同步就被服务器旧版盖掉）。
 */
class SyncEngine(
    private val store: SyncStore,
    private val api: ApiClient,
    private val prefs: Prefs,
) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutex = Mutex()

    /**
     * 正在跑 / 排队中的同步轮数（第 165 轮）：`requestSync` 据此把并发的踢单折成一个
     * 「跑完再来一轮」。用计数而不是布尔是因为 `runSync` 也可能被直接调用（起动同步、
     * 设置页巡检），两处撞在一起时后一轮在 Mutex 上排队，布尔会被前一轮提前还原成空闲。
     */
    private val runningCount = java.util.concurrent.atomic.AtomicInteger(0)

    /** 跑着的时候又被踢了一下：跑完立刻补一轮（同一轮里已经 pull 过的数据不会因此重复拉） */
    private val rerunPending = java.util.concurrent.atomic.AtomicBoolean(false)

    /** 上一轮同步成功的时刻（毫秒）：`requestSync` 的「刚同步过就别再踢」闸门用它 */
    @Volatile
    private var lastSuccessAt = 0L

    /**
     * 一次同步成功后回调（在 IO 线程上）。目前只用来补传「先存手机的报告文件」：
     * 那些报告不在 outbox 里（同步协议不传文件流），只能等网络真通了再自己发。
     */
    var onSynced: (() -> Unit)? = null
    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status

    /**
     * 网络类失败的自动重试：5 秒 / 15 秒 / 45 秒各一次。
     *
     * 为什么要有：冷启动那十几秒 tsnet 还在握手，第一批请求必定撞超时；以前只能等
     * `Tailnet.onConnected` 那一次补同步，中间任何一环错过（比如自愈重建时状态没跳回 connected）
     * 用户就只能自己点「立即同步」。退避重试把这条路兜住了，而且三次用完就停，不会空转耗电。
     */
    private val retryDelaysMs = longArrayOf(5_000L, 15_000L, 45_000L)

    /**
     * 组网还没起来时的节奏（第 73 轮）。
     *
     * 真机实测：切到蜂窝冷启动，tsnet 从 start 到 connected 要 10–30 秒，
     * 而 5/15/45 秒这三档在前 20 秒里就会把「SOCKS server general failure」撞掉两次，
     * 第三次排在 45 秒——恰好落在握手结束前后，看着像"三次都没通"。
     * 组网本身还能起的时候不该按断网算，所以这里把第一档拉长、最后一档再等久一点：
     * 前面两次"通道还没建好"不再抢跑，最后一次给足 DERP 换区的时间。
     */
    private val retryDelaysSlowMs = longArrayOf(10_000L, 30_000L, 75_000L)
    private var retryAttempt = 0
    private var retryJob: kotlinx.coroutines.Job? = null

    /**
     * 第 409 轮（L-626）：**全局退避窗口** —— 排上重试之后，自动触发的一轮同步在到点前一律不发。
     *
     * 为什么需要：R356 / R408 / 本轮三次实测都量到「两次 `POST /sync/push` 间隔恒定 30.045 秒」。
     * 根因不在 5/15/45 那条退避链（它一直是好的），而在**多入口排队**：冷启动时
     * `AppRoot` 的 `LaunchedEffect { runSync() }`、前台自动节拍（首次 tick 在 +10 秒）、
     * 网络回调、`runSync` 尾部的补跑，各自 `launch` 一轮；`Mutex` 让它们**串行**跑完，
     * 于是「push 读超时 30 秒」一结束，下一轮已经等在那儿、立刻再打一发 —— 看起来就是
     * 恒定 30 秒、无退避无抖动。
     *
     * 现在把「排好的下一次重试时刻」写成全局窗口：窗口内的自动轮次直接跳过（日志
     * `跳过这一轮：退避还没到`），到点那一发由 `retryJob` 发出。用户手动点「立即同步」
     * （`syncNow`）与网络真的变了（`rearmBackoffForNetwork`）都会把这个窗口清掉，不受影响。
     */
    @Volatile
    private var backoffUntilMs = 0L

    /**
     * 第 368 轮（修 L-638）：**这一轮**的 pull（拉取）到底成没成。
     *
     * 为什么要有：`noteBootPushEnd` 写的 `state` 只看 outbox 与 unsynced 计数，队列空了就写
     * `ok`/「已完成」。可同一轮里 pull 可能被挂起/超时（孪生 R367 现场：`/sync/pull` 两次挂住，
     * `boot_push_last_v1` 仍是 `ok`），只读这个字段的人会以为「这轮同步没问题」。
     * 取值：`begin`（这一轮开始了还没拉到）/ `ok`（pull 正常返回）/ `failed`（这一轮抛错，pull 没成）。
     */
    @Volatile private var lastRoundPull: String = "none"

    /**
     * 第 433 轮（§3 行状态不变量的可见面）：**这一轮 pull 被本地未提交改动挡下来的行数**。
     *
     * 为什么要有：`upsertRowGuarded` 挡下这些行是对的（不覆盖用户还没交出去的东西），
     * 但挡下之后界面上什么都不说 —— 用户在网页端（或另一台设备）明明改了「产检病历」，
     * 手机打开还是自己那版，只会以为「同步没成」。同步卡只写「拉取 N 条」，
     * 而 N 恰好不含被挡下的那些，看着像「NAS 上没有这条更新」。
     * 这里把上一轮挡下的条数带出去，由同步卡补一句「另有 M 条本地还没提交，先没覆盖」。
     * `pullAll()` 每轮可能跑两次（冲突处理后补拉），所以按「这一轮累计」记，轮开始清零。
     */
    @Volatile private var lastPullSkipped: Int = 0

    init {
        refreshCounters()
        _status.update { it.copy(epoch = store.meta(META_EPOCH)?.toIntOrNull() ?: 0, lastSyncAt = store.meta(META_LAST_SYNC)?.toLongOrNull()) }
    }

    fun refreshCounters() {
        // 第 291 轮（L-512）：同步卡与「缓存与重建」卡必须是同一份口径。以前这里分开算
        // pendingCount()/conflictCount()/failedCount()，而缓存卡走 store.unsynced() 并把卡住的
        // conflict op 也算进冲突 —— 同一次冲突能出现「冲突 1」与「冲突 2 / 待同步 2」两个数，
        // 服务端却只有 1 条（第 290 轮真跑踩到）。现在两处都从 unsynced() 取。
        val u = store.unsynced()
        _status.update {
            it.copy(
                pending = u.pending,
                conflicts = u.conflict + u.conflictOps,
                failed = u.failed,
            )
        }
    }

    /**
     * 第 262 轮：给**进程外入口**（开机广播接收器）一个「这一轮跑完没有」的观测点。
     *
     * 为什么需要：`requestSync()` 是 fire-and-forget，接收器拿不到回调；而 `goAsync()` 必须在
     * 10 秒内 `finish()`，否则系统会记一次 ANR。没有这个查询点，「开机后补推」只能盲等一个
     * 固定时长（短了没跑完、长了白占广播配额）。
     */
    fun isRunning(): Boolean = runningCount.get() > 0

    // ---------------- 第 303 轮（孪生）：开机补推的「跑没跑成」留痕 ----------------
    // 为什么留痕：第 289 轮真跑发现，开机后进程被系统当 cached 进程冻结，退避链在冻结期间不走钟，
    // 「开机补推」在最需要它的场景（用户开机后一直没打开 App）里等于不存在（L-510）。当时把取舍
    // 留给后面：要么引 AlarmManager（用户明确禁止），要么把「开机补推没成」写进 meta、下次冷启/回前台
    // 强制补一轮。这里落第二种，且必须**看得见** —— 不然它就是另一个「永远没人知道坏没坏的黑盒」。
    //
    // 三条：① `boot_push_last` 只记最近一次开机补推的结局（state=begin/ok/pending + 剩余条数）；
    // ② 没传完就置 `boot_push_redo_v1`，`requestSync()` 看到它就不吃「2.5 秒静默」那道闸门
    // （那一轮成功与否跟它没关系，用户刚开机的改动必须尽快上去）；
    // ③ 只有等到真正「pending 清零」的那一轮跑完才清标记 —— 不靠「踢过一次」自我安慰。
    fun noteBootPushBegin(action: String) {
        val at = ServerClock.hms(store, System.currentTimeMillis())
        // 第 445 轮（修 L-755）：**开机那一刻队列里有几条**必须一起留痕。
        // 原来只记 begin/ok，收尾那句「把队列传完了」在「开机时队列本来就是空的」时也照写 ——
        // 用户什么都没记，却被告诉「传完了」，反而怀疑是不是把什么传丢了。次轮实测这一支最常见
        // （0/0/0 稳态下真重启，队列恒空）。留个 0 下来，收尾就能说实话。
        val p0 = runCatching { store.pendingCount() }.getOrDefault(-1)
        store.setMeta(
            META_BOOT_PUSH,
            """{"at":"$at","state":"begin","ops0":$p0,"action":"${action.takeLast(24)}"}""",
        )
        android.util.Log.i("PjBoot", "开机补推留痕 begin at=$at ops0=$p0")
    }

    fun noteBootPushEnd(elapsedMs: Long) {
        val at = ServerClock.hms(store, System.currentTimeMillis())
        // 第 332 轮（修 L-589）：判据从 `pendingCount() == 0` 换成 `unsynced().total == 0`。
        // 待传队列真空只说明「没有还等着发的 op」—— 冲突（`failed(reason=conflict)`）、失败箱、
        // 孤儿行都不在里面。第 331 轮现场：同一屏上「开机补推 14:47:56 已完成（队列传完了）」
        // 与「待同步 1 条（冲突 1）」并存，用户会以为已经传干净。
        val ops = runCatching { store.pendingCount() }.getOrDefault(-1)
        val uns = runCatching { store.unsynced() }.getOrNull()
        val total = uns?.total ?: ops
        val st = when {
            total == 0 -> "ok"
            ops == 0 -> "partial" // 队列空了，但冲突 / 失败 / 孤儿行还没结
            else -> "pending"
        }
        // 第 445 轮（L-755）：「开机那一刻队列有几条」由 begin 那条写下的 `ops0` 带过来，
        // 收尾这条 JSON 会整条覆盖 meta，不带上就等于没记。
        val ops0 = runCatching {
            org.json.JSONObject(store.meta(META_BOOT_PUSH) ?: "{}").optInt("ops0", -1)
        }.getOrDefault(-1)
        store.setMeta(
            META_BOOT_PUSH,
            """{"at":"$at","state":"$st","pending":${if (total < 0) 0 else total},""" +
                """"ops":${if (ops < 0) 0 else ops},"ops0":$ops0,"conflict":${uns?.conflict ?: 0},""" +
                """"failed":${uns?.failed ?: 0},"orphan":${uns?.conflictOps ?: 0},""" +
                // 第 368 轮（L-638）：把这一轮 pull 的结局一起写进去 —— 只有 push 那半「ok」不够
                """"pull":"$lastRoundPull","ms":$elapsedMs}""",
        )
        // redo 只在「还有 op 等着发」时置：冲突 / 失败得靠人去处理，强制再踢一轮不会变好
        if (ops != 0) store.setMeta(META_BOOT_REDO, "1")
        android.util.Log.i("PjBoot", "开机补推留痕 end state=$st ops=$ops total=$total elapsed=${elapsedMs}ms")
    }

    /** 设置页「开机补推」一行；null = 这台设备装好之后还没经历过一次开机补推 */
    fun bootPushLine(): String? {
        val raw = store.meta(META_BOOT_PUSH) ?: return null
        val o = runCatching { org.json.JSONObject(raw) }.getOrNull() ?: return null
        val at = o.optString("at", "—")
        // 第 355 轮（L-621）：这一行读的是 `meta.boot_push_last_v1` 的**历史快照**，不随后续的
        // 「重发 / 补推」改写。原来写成「开机补推 05:38 已把队列传完，但还有 1 条没结」，
        // 与同一张卡上「三格（实时）= 失败 0」并排摆着，用户看到的就是两个自相矛盾的数字。
        // 现在每一句都带「当时」，再说清现在的读数看三格 —— 两句才分得开。
        return when (o.optString("state")) {
            "begin" -> "开机补推 $at 当时正在跑"
            // 第 368 轮（修 L-638）：只有 pull 也成了才配说「已完成」。孪生 R367 现场：挂起桩下
            // `/sync/pull` 两次被挂住，可这一行写的仍是「已完成（队列传完了）」—— 队列确实传完了，
            // 但「数据有没有拉下来」是另一件事，混成一句就是假好消息。
            "ok" -> when (o.optString("pull", "ok")) {
                // 第 445 轮（修 L-755）：ok 有两种现场 —— 「开机时真有队列、传完了」与
                // 「开机时队列本来就是空的」。老文案一律说「把队列传完了」，第二种现场听着像
                // 传了什么看不见的东西。`ops0` = begin 那一刻的待传条数（老 meta 没有这个键 ⇒ -1）。
                "ok" -> when {
                    o.optInt("ops0", -1) == 0 ->
                        "开机补推 $at 当时队列本来就是空的（开机前没有待传改动），拉取也已完成"
                    o.optInt("ops0", -1) > 0 ->
                        "开机补推 $at 当时把 ${o.optInt("ops0")} 条待传的传完了，拉取也已完成"
                    else -> "开机补推 $at 当时已完成（开机后没打开 App 就把队列传完了）"
                }
                "begin" -> "开机补推 $at 当时把队列传完了，拉取还没回来（网络慢或卡住）—— 打开 App 会重拉"
                else -> "开机补推 $at 当时把队列传完了，但拉取没成功（网络没通或超时）—— 打开 App 会自动重拉"
            }
            // 第 332 轮（L-589）：队列传完 ≠ 全部已同步。冲突 / 失败 / 孤儿行要人去处理，
            // 所以这句必须把「还剩几条没结」摆出来，不能再写「已完成」。
            "partial" -> "开机补推 $at 当时把待传队列传完了，但当时还有 ${o.optInt("pending", 0)} 条没结" +
                "（冲突 ${o.optInt("conflict", 0)} / 失败 ${o.optInt("failed", 0)} / 孤儿 ${o.optInt("orphan", 0)}）"
            "later_ok" -> "开机补推 $at 当时没传完，已在你打开 App 后补齐"
            else -> "开机补推 $at 没传完（当时剩 ${o.optInt("pending", 0)} 条），下次打开 App 会先补推"
        }
    }

    /**
     * 界面点一下就走的入口：后台跑，不阻塞 UI。
     *
     * 第 165 轮起这里是**去重闸门**，不再是无条件 `launch`：冷启动那几秒里
     * `AppRoot` 的起动同步、`Tailnet.onConnected`、网络回调三处会各踢一下，
     * 以前三个 `launch` 被 `runSync` 的 Mutex 串成三轮完整的 push+pull（实测 3 次 `/sync/pull`）。
     *
     * 两道闸：
     *   ① 已经有一轮在跑 ⇒ 只记一个「跑完补一轮」，不再排第二份（既不丢改动，也不重复拉）；
     *   ② 刚成功同步过 2.5 秒内、且 outbox 是空的 ⇒ 远端不可能已经变了，这一下直接跳过。
     *      有 pending 的改动照常放行（用户的写入必须尽快上去）。
     */
    fun requestSync() {
        if (!prefs.isPaired) return
        val quiet = System.currentTimeMillis() - lastSuccessAt
        val running = runningCount.get()
        // 第 303 轮（孪生）：开机补推没传完的那一轮还欠着 —— 这次不许被静默闸门吃掉
        val bootRedo = store.meta(META_BOOT_REDO) != null
        android.util.Log.i("PjSync", "kick: running=$running quiet=${quiet}ms bootRedo=$bootRedo")
        if (running > 0) {
            rerunPending.set(true)
            return
        }
        if (!bootRedo && quiet < 2_500 && store.pendingCount() == 0) return
        scope.launch { runSync() }
    }

    /**
     * 重新配对之后把「本地镜像」清干净（第 105 轮）。
     *
     * 为什么必须清：`since` 游标是跟着**上一台服务器**走的。换一台 NAS 再配一次时，
     * 若两台服务器的 `epoch` 恰好相同（同一份数据目录克隆出来就是同一个 epoch），
     * `pullAll` 的 `epoch != storedEpoch` 分支不会触发，于是新服务器上**比旧游标旧的行
     * 一条都不会下来** —— 表现就是"换了服务器以后，记录页 / 日记页空了一大半"，
     * 而手机上还留着旧服务器同步过来的行冒充当前数据。
     *
     * outbox 不清：那是用户还没传上去的改动，留着给下一次 push（服务端没有就新建，
     * 有就按 `base_updated_at` 判冲突），比悄悄丢掉安全。
     */
    fun resetLocalMirrorForPairing() {
        store.clearRows()
        store.setMeta(META_SINCE, null)
        store.setMeta(META_EPOCH, null)
        store.setMeta(META_FULL_PULL, null)
        refreshCounters()
    }

    /**
     * 用户手动点「立即同步」：清掉退避重试的计数，重新来一轮完整的 5/15/45 秒重试。
     * （自动重试次数用完、或用户觉得等太久时，这一下能把它重新武装起来。）
     */
    fun syncNow() {
        if (!prefs.isPaired) return
        retryAttempt = 0
        retryJob?.cancel()
        backoffUntilMs = 0L
        _status.update { it.copy(retryAttempt = 0, retryMax = 0, retryAt = null) }
        scope.launch { runSync() }
    }

    /**
     * 第 282 轮（孪生）：「网络由断到通」时把退避预算重新武装一遍。
     *
     * 为什么需要（当天实测，02:44:51 → 02:46:51）：关掉飞行模式后 App 在后台，
     * 网络回调确实踢了补推（`PjNet onAvailable` + 5 轮 `PjSync kick`），但 NAS 侧
     * 的组网线在刚恢复的 90 秒里一直撞 `connect timeout 8000ms`，5/15/45 三档退避
     * 数到 3/3 就**彻底放手**；此后后台再不尝试，一直到 02:46:43 用户手动把 App
     * 切回前台才推上去（`pushed=1 pulled=1`）。
     * 结论：网络真的变了（不是同一条网的抖动），就该重新给一整轮 5/15/45 的机会 ——
     * 而不是继承「上一段离线已经用尽的计数」。只在网络事件里重置，不动重试算法本身。
     */
    fun rearmBackoffForNetwork() {
        if (!prefs.isPaired) return
        retryAttempt = 0
        retryJob?.cancel()
        retryJob = null
        // 网络真的换了：把退避窗口也清掉，让这一发立刻出去（第 409 轮）
        backoffUntilMs = 0L
        _status.update { it.copy(retryAttempt = 0, retryMax = 0, retryAt = null) }
    }

    /**
     * 把增量游标退回到 `ts` 再同步一次（第 121 轮「数据对账」用）。
     *
     * 巡检发现有行只在 NAS 上、手机上完全没有 —— 而游标已经越过它们的 `updated_at`，
     * 正常 pull 永远拉不到（第 105 轮踩的是同一类坑：`since` 比服务端已有数据还新）。
     * `rewindSince` 只在 `ts` 确实更旧时退，退完那一轮 pull 会把这些行重新下发，
     * 本地没有未提交改动的行会被覆盖成服务端版本，这是期望结果。
     */
    fun rewindAndSync(ts: String) {
        if (ts.isBlank()) return
        rewindSince(ts)
        syncNow()
    }

    /**
     * 同 [rewindAndSync]，但**等这一轮同步跑完才返回**（第 121 轮对账卡用：
     * 点完要立刻重算差异，不能拿着上一轮的旧数字糊弄）。走的是 `runSync()` 的互斥锁，
     * 与正在跑的自动同步不会打架。
     */
    suspend fun rewindAndSyncAwait(ts: String) {
        if (ts.isBlank()) return
        rewindSince(ts)
        runSync()
    }

    /**
     * 注意：内部必须切到 IO。调用方可能是 `LaunchedEffect`（跑在 Main），
     * 而 push/pull 是阻塞式 HttpURLConnection —— 在主线程直接调会抛
     * NetworkOnMainThreadException，异常还会被 catch 吃掉，表现成「同步成功但什么都没拉到」。
     *
     * 第 165 轮：跑完一轮后如果 `requestSync` 期间又攒了踢单（`rerunPending`），补跑一轮。
     * 这样「同步进行中用户又改了一笔」不会被饿到下一轮定时同步，也不需要并排三份同步。
     */
    /** 安全重建的结果。§5：不许「无自检一键清空」，所以失败时一定要带得走「还差多少条」。 */
    data class RebuildResult(
        val ok: Boolean,
        val blocked: Int,
        val cleared: Int,
        val pulled: Int,
        val message: String,
    )

    /**
     * 安全重建本地缓存（第 244 轮，§5 兜底最高优先）。
     *
     * 顺序严格按 §5：
     *   ① 自检 outbox / conflict / failed + 「从没拿到回执的本地行」；
     *   ② 有未同步就先自动补推一轮（很多「未同步」只是断网时攒的，通了就走）；
     *   ③ 补推后仍非空 ⇒ **中止**，并把条数原样告诉用户（绝不先清后问）；
     *   ④ 四项全空才清「确实有 server_updated_at」的行、把游标退回起点、全量重拉。
     *
     * 为什么用 `clearSyncedRows()` 而不是 `clearRows()`：后者把没有 `server_updated_at` 的行
     * 也一起删掉，那是「本地写过但 NAS 上可能只有旧版」的数据，重建后会消失。
     */
    suspend fun safeRebuild(): RebuildResult = withContext(Dispatchers.IO) {
        if (!prefs.isPaired) return@withContext RebuildResult(false, 0, 0, 0, "还没有配对这台设备")
        var g = store.unsynced()
        if (g.total > 0) {
            // 补推失败（断网 / 5xx）不该当成「自检通过」：下面还会重查一遍
            runCatching { runSync() }
            g = store.unsynced()
        }
        if (g.total > 0) {
            return@withContext RebuildResult(
                false, g.total, 0, 0,
                "还有 ${g.total} 条未同步（待传 ${g.pending} / 冲突 ${g.conflict + g.conflictOps} / 失败 ${g.failed}），已停止重建",
            )
        }
        val never = store.neverSyncedCount()
        if (never > 0) {
            return@withContext RebuildResult(
                false, never, 0, 0,
                "还有 $never 条本地数据从没拿到同步回执（NAS 上没有备份），已停止重建",
            )
        }
        val cleared = store.clearSyncedRows()
        store.setMeta(META_SINCE, null)
        store.setMeta(META_FULL_PULL, null)
        val rep = runSync()
        store.writeEvictAudit("rebuild", "清已同步行 $cleared 条，重拉 ${rep.pulled} 条")
        store.vacuum()
        RebuildResult(
            true, 0, cleared, rep.pulled,
            if (rep.error != null) {
                "已清掉 $cleared 条已同步缓存，但从 NAS 重拉失败（${rep.error}）—— 再点一次「立即同步」即可补齐"
            } else {
                "已清掉 $cleared 条已同步缓存，从 NAS 重新拉回 ${rep.pulled} 条"
            },
        )
    }

    /**
     * 超期已同步行淘汰（§5 缓存水位）。图片缓存由相册 / 视频播放器各自按张数与体积淘汰，
     * 这里管 DB 行：只动「有 server_updated_at 且早于 cutoff」、不在 outbox / conflict /
     * unreadable 的行，逐表删完写一条审计。
     */
    fun evictOldSyncedRows(days: Int = 30): Pair<Int, Map<String, Int>> {
        val cutoff = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
            .format(Date(System.currentTimeMillis() - days * 24L * 3600L * 1000L))
        val gone = store.evictSyncedRows(cutoff)
        val n = gone.values.sum()
        val detail = if (n > 0) {
            gone.entries.joinToString(", ") { "${it.key} ${it.value}" }
        } else {
            "无超期已同步行"
        }
        store.writeEvictAudit("evict", "${days}d 共 $n 条（$detail）")
        if (n > 0) store.vacuum()
        return n to gone
    }

    suspend fun runSync(): SyncReport {
        // 第 409 轮（L-626）：退避窗口内不跑 —— 见 backoffUntilMs 的注释
        val until = backoffUntilMs
        val leftMs = until - System.currentTimeMillis()
        if (leftMs > 0) {
            android.util.Log.i("PjSync", "跳过这一轮：退避还没到（还有 ${leftMs}ms）")
            return SyncReport()
        }
        runningCount.incrementAndGet()
        val rep = try {
            mutex.withLock {
                withContext(Dispatchers.IO) {
                    // 一轮同步里的所有本地写（pull 落行、档案对齐、冲突镜像、op 出队）折成一次界面刷新。
                    // 不折的话：一次 pull 逐行 bump，首页看板 / 今日用药跟着重开好几遍取数（第 165 轮）。
                    store.beginBatch()
                    try {
                        syncBlocking()
                    } finally {
                        store.endBatch()
                    }
                }
            }
        } finally {
            runningCount.decrementAndGet()
        }
        if (rep.error == null) lastSuccessAt = System.currentTimeMillis()
        // 第 362 轮（L-632）：点过「从 NAS 重拉」的那些行，标记要等**这一轮真的跑成**才许清。
        // 放在这里而不是 `dropUnreadableRows` 里：那一发 pull 会不会成，只有跑完这一轮才知道。
        withContext(Dispatchers.IO) {
            // 第 385 轮：把失败档一起交下去 —— 红条要按档给下一步建议（5xx 让等、401 让重配对）。
            runCatching {
                store.settleUnreadRepull(rep.error == null, rep.error, _status.value.failKind?.name)
            }
        }
        // 跑这一轮的时候界面又踢过同步（用户刚写完、网络刚回来）：补跑一轮，别等下一个节拍。
        // 只补一次：`requestSync` 的两道闸会拦住「其实没什么可传」的空跑。
        //
        // 【第 409 轮 · L-626】结果未知（超时 / 断连 / NAS 侧 5xx）那一趟**不许**从这里立刻补跑。
        // 补跑挂在 `runSync` 的尾巴上、紧贴上一发失败，而 `push` 的读超时正好 30 秒 ——
        // 于是「30 秒读超时 → 立刻再打一发」就变成了恒定的 30 秒重试节拍（R356 与 R408 两次实测
        // 间隔都是 30.045 s），5 / 15 / 45 秒那条带抖动的退避链**根本没机会生效**。
        // 现在：上一趟是网络/服务类失败时，这一发交给已排好的退避重试（`retryJob`）或自动节拍
        // （前台 3 分钟 / 后台 2 分钟，`AppContainer.startAutoSync`）；用户手动点「立即同步」走
        // `syncNow()`，仍是当场发，不受这里影响。
        if (runningCount.get() == 0 && rerunPending.compareAndSet(true, false)) {
            val kind = _status.value.failKind
            val retryArmed = retryJob?.isActive == true
            val unknownOutcome = rep.error != null &&
                (kind == FailKind.Offline || kind == FailKind.ServerDown)
            if (unknownOutcome) {
                android.util.Log.i(
                    "PjSync",
                    "补跑被退避吸收（上一趟结果未知 / 网络失败，kind=$kind，retryArmed=$retryArmed）",
                )
            } else {
                requestSync()
            }
        }
        android.util.Log.i(
            "PjSync",
            "round done: pushed=${rep.pushed} pulled=${rep.pulled} err=${rep.error}",
        )
        return rep
    }

    /**
     * 第 296 轮（§7「长时间离线后首次同步先校准时钟再推送」）。
     *
     * 【要解决的事】`Date` 头校准（第 245 轮）只有在**已经发出一次请求**之后才发生；
     * `/sync/state` 的墙钟校准（第 185 轮）挂在 pull 里，也在 push 之后。于是「手机放了两天没开、
     * 或者用户改过系统时间」这种场景里，第一趟同步必然拿旧偏移去签 `X-PJ-Ts` —— 401 回来才校准、
     * 才重试，用户看到的是「签名被拒」，实际只是手机时间旧了。
     *
     * 【判据】用已有的 [ServerClock.checkAtMs]（每次对时写一次）算「多久没对过时」，
     * 超过 [CLOCK_STALE_MS]（5 分钟，正好是签名容忍窗口）或从没对过时，就在 push 前先打一发
     * `/sync/state` 把墙钟偏移刷新（[ServerClock.calibrateFromState]）。**有 op 要推才做**：
     * 没东西推时 pull 自己会校准，空推一轮纯浪费。
     *
     * 【失败不挡路】离线时这发请求本身会失败：记一条 w 日志、照常往下走 push（push 会用
     * 同一套错误分档报「网络还没通」）。对时不是同步的前置条件，别让它变成新的阻塞点。
     */
    private fun calibrateBeforePushIfStale() {
        // 没东西要推就不必多打这一发：pull 本来就会顺手校准（第 185 轮），空推一轮纯属浪费。
        if (store.pendingCount() <= 0) return
        val now = System.currentTimeMillis()
        val checkAt = ServerClock.checkAtMs(store)
        val gapMs = if (checkAt <= 0L) Long.MAX_VALUE else now - checkAt
        if (gapMs < CLOCK_STALE_MS) return
        val offBefore = ServerClock.offset(store)
        val skewBefore = ServerClock.skewMs(store)
        val ok = runCatching { ServerClock.calibrateFromState(store, api.state()) }.getOrDefault(false)
        val offAfter = ServerClock.offset(store)
        val skewAfter = ServerClock.skewMs(store)
        store.setMeta(META_CLOCK_PROBE, now.toString())
        // 第 441 轮：结果也落盘（成功/离线 + 偏差前后 + 时刻 + 累计次数），设置页读它说话。
        store.setMeta(
            META_CLOCK_CALIB,
            (if (ok) "ok" else "off") + "|" + skewBefore + "|" + skewAfter + "|" + now,
        )
        val calibN = store.meta(META_CLOCK_CALIB_N)?.toIntOrNull() ?: 0
        store.setMeta(META_CLOCK_CALIB_N, (calibN + 1).toString())
        val gapText = if (checkAt <= 0L) "从未对过时" else "距上次对时 ${gapMs / 60_000} 分钟"
        android.util.Log.i(
            "PjClock",
            if (ok) {
                // 第 402 轮（孪生）：原来这里只打「偏移 …ms」，可那个数是**墙钟偏移**（含时区差，
                // 正常就有 +8h），真正决定签名能不能过的是 `skew`（与时区无关）。注入 +1h 偏差时，
                // 旧日志写着「偏移 28800102→28799603ms」，看不出问题在哪。两个数分开标。
                "推前对时（$gapText）：已按 NAS 墙钟校准，签名偏差 ${skewBefore}→${skewAfter}ms" +
                    "（墙钟偏移 ${offBefore}→${offAfter}ms），继续补推"
            } else {
                "推前对时（$gapText）：没取到 NAS 墙钟（离线？），带旧偏差补推" +
                    "（签名偏差 ${skewBefore}ms / 墙钟偏移 ${offBefore}ms）"
            },
        )
    }

    /**
     * 第 321 轮（孪生）：把「本地改过、从没交付到 NAS」的幽灵行重新排进 outbox。
     *
     * 现场：真机库里有 2 行 `dirty = 1`（宫缩会话 + 一条宫缩明细），outbox 却一条 op 都没有 ——
     * 它们是第 254 轮之前 `discardOp()` 只删 op 不清 dirty 的老洞留下的残渣。三格数字里
     * 「待上传 0」、积压提醒不出现、补推也不带它们，等于用户那两次宫缩记录永远只在这台手机上。
     *
     * 口径：
     *  · 基准用行上记的 `server_updated_at`（null ⇒ 服务端也没有这行 ⇒ 走 create）；
     *  · 服务端可能不认的表（`pregnancy` 幽灵档案、两个带二进制的表）跳过 —— 补一行
     *    `pregnancy_photo` / `checkup_report` 只会在网页端得到「有记录、点开是空图」的空壳，
     *    这和 [com.xiaoke799.pregnancyjournal.sync.Auditor.REPUSHABLE] 排除它们是同一个理由；
     *  · 解不开的行交给 [SyncStore.row] 的隔离分支（设置页会报「N 条无法解密」），不在这里硬推。
     */
    private fun requeueDirtyOrphans(): Int {
        // 第 429 轮：这一批从「dirty 幽灵行」扩到「从没交付过的行」（`server_updated_at` 空且不在
        // outbox / conflict 里）。后者是设置页「从没拿到回执 N 条」的来源：`dirty` 可能为 0，
        // 于是既不在三格、也不进补推、还挡着安全重建 —— 只能靠用户手改那一行才会被带走。
        // 两份清单都过 [ORPHAN_SKIP_TABLES]，去重后一起补建 op（同一个 enqueue 写口，payload 同源）。
        val orphans = runCatching { store.dirtyOrphans() }.getOrDefault(emptyList()) +
            runCatching { store.neverDeliveredRows() }.getOrDefault(emptyList())
        val uniq = orphans.distinct()
        if (uniq.isEmpty()) return 0
        var n = 0
        for ((table, rowId) in uniq) {
            if (table in ORPHAN_SKIP_TABLES) continue
            val row = runCatching { store.row(table, rowId) }.getOrNull() ?: continue
            val data = runCatching { JSONObject(row.json.toString()) }.getOrNull() ?: continue
            // 服务端这两列由它自己定（SERVER_COLUMNS），与 enqueueUpsert 同口径
            data.remove("created_at")
            data.remove("updated_at")
            data.put("id", rowId)
            store.enqueue(
                OutboxOp(
                    opId = java.util.UUID.randomUUID().toString(),
                    table = table,
                    rowId = rowId,
                    op = "upsert",
                    baseUpdatedAt = row.serverUpdatedAt,
                    payload = data.toString(),
                    state = "pending",
                    error = null,
                )
            )
            n++
        }
        if (n > 0) {
            val ts = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
            store.setMeta(META_ORPHAN_LAST, "$ts 补建 $n 条（" +
                uniq.take(6).joinToString("、") { "${it.first}/${it.second.take(8)}" } + "）")
            android.util.Log.i("PjSync", "幽灵行补建 op：$n 条")
        }
        return n
    }

    /**
     * 第 429 轮：设置页「现在补推这 N 条」的入口 —— 先把「从没拿到回执」的行补建 op，
     * 再由调用方踢一次同步。返回补建的 op 条数（0 = 没有可补的，或全被排除表挡掉）。
     */
    suspend fun requeueOrphansNow(): Int = withContext(Dispatchers.IO) { requeueDirtyOrphans() }

    private fun syncBlocking(): SyncReport {
        if (!prefs.isPaired) {
            return SyncReport(error = "还没有配对这台设备")
        }
        _status.update { it.copy(running = true, lastError = null, failKind = null) }

        // 第 245 轮：记下这一趟开始前的时钟偏移。签名 401 回来时要判断「到底是不是时间问题」——
        // 时钟偏差被响应 `Date` 头改动了 = 确实是设备时间不准；没动 = 时间本来就对，是签名/凭据本身不对，
        // 那种情况再 1.5 秒重试只会变成每 1.5 秒一次的死循环。
        val skewBeforeMs = ServerClock.skewMs(store)
        var pushed = 0
        var pulled = 0
        // 第 368 轮（L-638）：这一轮从「开始」记起 —— 抛错时才知道 pull 没成过
        lastRoundPull = "begin"
        // 第 433 轮：挡下行数按「这一轮」累计，开轮清零（否则上一轮的 1 会挂在下一轮摘要里）
        lastPullSkipped = 0
        try {
            // 先补一次"可连地址清单"（最多 6 小时一次）：手机以前用组网地址配对的话，
            // 本地没有局域网地址，这里补上之后，紧接着的 push/pull 就会先试局域网。
            learnEndpoints()
            // 能力位（分块上传 / 删除同步）没问过就先问一次：删除闸门要赶在 push 之前拿到答案，
            // 否则第一次同步会把 delete 发给一台不认识它的老服务端。问到过一次就不再问。
            api.ensureServerCaps()
            // 历史补齐（第 105 轮）：`pull` 只给 `updated_at >= since` 的行，而 `since` 完全可能
            // 比服务端已有的数据都新 —— 换服务器重配对时 epoch 恰好相同、恢复备份没抬 epoch、
            // 或者数据是带旧时间戳导进来的，都会变成「服务端有、手机永远看不到」。
            // 实拍：服务端 13 条日报手机只有 4 条（还是手机上自己写的）、产检报告 13 vs 2、
            // 月子记录 / 提醒一条都没有。日记在第 104 轮已单独补过，但那是按表打补丁 ——
            // 每张表都要再写一遍，还得各自处理分页与截断口径。这里改成**一次性全量重拉**：
            // 把游标退回起点，让 pull 自己把全库走一遍（它本来就是按 id 去重 + next_since 翻页）。
            // 只做一次（META_FULL_PULL 标记），之后仍旧走增量。
            var didFullPull = false
            if (store.meta(META_FULL_PULL) == null) {
                store.setMeta(META_SINCE, null)
                didFullPull = true
            }
            // 第 390 轮：「一次性全量」只兜住装上新库的第一趟。库里从备份 / 基线快照恢复过、
            // 或者 meta 被整份回写之后，`full_pull_v1` 还在，`since` 却已经被推到老行之后 ——
            // 服务端 12-18 建的那条用药方案手机就永远看不到（实拍：服务端 2 条、手机「我的方案」0 条，
            // 游标 since=2026-12-26）。这里改成**按龄对账**：距上次全量对账超过 7 天就把游标退回起点，
            // 让 pull 自己按 id 去重 + next_since 翻页重走一遍。成本是每 7 天多一趟全表拉，
            // 换来「家族在网页端配好的方案 / 提醒，手机迟早能看到」，不再依赖「装包那一次运气好」。
            val lastFullAt = store.meta(META_FULL_AT)?.toLongOrNull() ?: 0L
            if (!didFullPull && System.currentTimeMillis() - lastFullAt > FULL_AUDIT_MS) {
                store.setMeta(META_SINCE, null)
                didFullPull = true
            }
            // 第 321 轮（孪生）：先把「本地改过、从没入过队」的幽灵行补进 outbox，再走对时 + push。
            // 放在 push 之前是必须的：不补，这一趟 push 只发 outbox 里现有的 op，这些行再怎么点
            // 「立即同步」都上不去；放在对时之前则无害（补建是纯本地操作，不签名、不联网）。
            requeueDirtyOrphans()
            // 第 296 轮（§7 时钟校准）：长时间离线 / 很久没对时的第一趟同步，先把时钟对上再补推。
            // 顺序有讲究：push 是签名请求，`X-PJ-Ts` 只容忍 ±5 分钟；先推送会被 401 打回，
            // 打完再校准、再重试 —— 白白多烧一次握手与一次失败计数。对时放在 push 之前。
            calibrateBeforePushIfStale()
            pushed = pushAll()
            pulled = pullAll()
            // 第 368 轮（L-638）：pull 真回来了才叫 ok —— 只有它回来，这一轮才算「数据也看到了」
            lastRoundPull = "ok"
            // 上面这轮 pull 正常返回才落标记：中途抛错（断网 / 5xx）时留空，下次同步重来一遍
            if (store.meta(META_FULL_PULL) == null) store.setMeta(META_FULL_PULL, "1")
            // 第 390 轮：全量对账**成功回来**才落时间戳（抛错时留空，下次同步再重走一遍），
            // 否则一次失败的拉取就会把「7 天后再对账」白白记满。
            if (didFullPull) store.setMeta(META_FULL_AT, System.currentTimeMillis().toString())
            // 档案列表对齐（第 100 轮）：增量 pull 只能保证「游标之后变过的行」是对的，
            // 游标之前就存在、本地却没有的行它一概不管；本地若还留着上一台服务器/旧档案库的
            // pregnancy 行（is_active=1），它会一直冒充"当前孕期"——首页按别人的预产期算孕周，
            // 清单页拿它的 id
            // 去 ensure-defaults，服务端外键当场炸（红条写着 FOREIGN KEY constraint failed）。
            // 这里拿一次全量列表把本地多余的行清掉（有未提交改动的行留给 push/冲突流程）。
            runCatching {
                val removed = store.reconcileFullList("pregnancy", api.pregnancies())
                if (removed > 0) {
                    android.util.Log.i("PjSync", "reconcile pregnancy: removed $removed stale row(s)")
                }
            }
            // 日记历史补齐（第 104 轮）在本轮被上面那次「全量重拉」取代：日记只是最早暴露
            // 问题的那张表，日报 / 产检报告 / 月子记录 / 提醒一样缺。按表打补丁的做法（每张表
            // 一个 backfillXxx + 各自的分页口径）已删掉，验过 26 篇日记同样靠全量 pull 补齐。
            var repull = false
            try {
                repull = refreshConflicts()
            } catch (e: Exception) {
                // 冲突列表拉不到不该让整次同步算失败（数据已经传上去了）；留一条 w 日志便于排障
                android.util.Log.w("PjSync", "刷新冲突列表失败：${e.javaClass.simpleName}")
            }
            if (repull) {
                // 刚发现「网页端已经替我们处理过冲突」并把游标退了回去：这一行的新值还没拉下来。
                // 立刻补拉一次，用户不必再点一次「立即同步」才看到一致的数据。
                pulled += pullAll()
                runCatching { refreshConflicts() }
                    .onFailure { android.util.Log.w("PjSync", "补拉后刷新冲突列表失败：${it.javaClass.simpleName}") }
            }
            val now = System.currentTimeMillis()
            store.setMeta(META_LAST_SYNC, now.toString())
            // 第 303 轮（孪生）：开机补推欠下的那一条，等到队列真空了才算补齐（不是「踢过就算」）
            if (store.meta(META_BOOT_REDO) != null && store.pendingCount() == 0) {
                store.setMeta(META_BOOT_REDO, null)
                // 结局要改写：那句「没传完，下次打开 App 会先补推」不能永远挂在设置页上 ——
                // 用户打开 App、队列真清零了，它就该变成「已补齐」。保留开机那一刻的 at，
                // 这样「几点开机 / 几点补上」还是一条时间线。
                val prevAt = runCatching {
                    org.json.JSONObject(store.meta(META_BOOT_PUSH) ?: "{}").optString("at", "")
                }.getOrNull()?.takeIf { it.isNotBlank() }
                    ?: ServerClock.hms(store, System.currentTimeMillis())
                store.setMeta(META_BOOT_PUSH, """{"at":"$prevAt","state":"later_ok","pending":0}""")
                android.util.Log.i("PjBoot", "开机补推欠的那一轮已补齐（pending 清零）")
            }
            // 一次成功就把退避计数清零：网络确实通了，下次再断从第 1 档重新来
            retryAttempt = 0
            retryJob?.cancel()
            retryJob = null
            backoffUntilMs = 0L
            // 同步已经证明「网络通了」，趁这时把手机里攒着的报告文件发出去。
            // 失败不影响这次同步结果（文件仍在队列里，下次成功再试）。
            runCatching { onSynced?.invoke() }
                .onFailure { android.util.Log.w("PjSync", "同步成功后补传队列失败：${it.javaClass.simpleName}") }
            _status.update {
                it.copy(
                    running = false,
                    lastSyncAt = now,
                    pending = store.pendingCount(),
                    conflicts = store.conflictCount(),
                    failed = store.failedCount(),
                    epoch = store.meta(META_EPOCH)?.toIntOrNull() ?: it.epoch,
                    serverTime = store.meta(META_SERVER_TIME),
                    // 第 433 轮：被 pull 守卫挡下的行必须说出来。否则「拉取 0 条」会被读成
                    // 「NAS 上没有新东西」，而真相是「有一条本地还没提交，按不变量先不覆盖」。
                    // 只在这轮真挡下过时才加尾巴，干净轮次的文案与以前一字不差。
                    lastSummary = "上传 $pushed 条 · 拉取 $pulled 条" +
                        if (lastPullSkipped > 0) "（另有 $lastPullSkipped 条本地还没提交完，先没覆盖，等交上去再跟 NAS 对齐）" else "",
                    lastError = null,
                    failKind = null,
                    retryAttempt = 0,
                    retryMax = 0,
                    retryAt = null,
                    serverSide = false,
                )
            }
            return SyncReport(pushed, pulled, store.conflictCount())
        } catch (e: Exception) {
            // 组网刚启动时本地 SOCKS 代理还没建好，Go 会把底层错误原样抛上来
            // （SOCKS server general failure / connection refused）。直接显示给用户看不出该干什么，
            // 换成一句人话，跟 5/15/45 秒自动重试的提示连起来读才顺。
            val raw = e.message ?: "同步失败"
            // 第 368 轮（L-638）：这一轮抛错了 ⇒ pull 没成过。写给开机补推的留痕用。
            lastRoundPull = "failed"
            // 第 245 轮：401 分族。「请求时间偏差过大 / 签名不正确 / 重放被拒绝」是签名与时钟问题，
            // 令牌本身是好的；只有「凭据过旧 / 令牌无效 / 已撤销」才该清令牌回配对页。
            val sigFail = e is ApiException && e.sigFail
            // 这一趟的 `Date` 头是否真的把偏移改了（≥0.5 秒算动了）。只对「时间偏了」给自动重试，
            // 对「时间本来没错、签名还是被拒」直接报出来让人重新配对，不排重试。
            val clockMoved = kotlin.math.abs(ServerClock.skewMs(store) - skewBeforeMs) >= 500
            val kindNow = e.failKind()
            val msg = when {
                sigFail && clockMoved -> "手机时间与 NAS 差得太多（签名被拒）。已按服务端时间校准，正在重试"
                sigFail -> "签名被拒，但手机时间已和 NAS 对齐：这台设备的凭据多半过期了，请在网页端撤销后重新配对"
                raw.contains("SOCKS", ignoreCase = true) || raw.contains("127.0.0.1", ignoreCase = true) ->
                    "组网通道还没建好（本地代理没通），正在自动重试"
                // 第 259 轮：5xx 与断网都写成同一句「网络或服务不可用」时，用户没法判断该等还是该改。
                // 5xx 明确说是 NAS 那边的事（跟第 85 轮 serverSide 同口径，但这里给的是可读的一句话）。
                kindNow == com.xiaoke799.pregnancyjournal.net.FailKind.ServerDown && e is ApiException &&
                    e.httpCode >= 500 -> "NAS 服务暂时不可用（HTTP ${e.httpCode}），稍后自动重试"
                else -> raw
            }
            // 429 是 IP 级临时封禁（服务端封 15 分钟）：和 5xx 一样属于「再等会儿能成」，
            // 但退避时长必须按 Retry-After 走，不能套 5/15/45 秒那三档 —— 封禁没解除前再试也是 429。
            val isRateLimited = e is ApiException && e.httpCode == 429
            // 网络类失败才退避重试：4xx/业务拒绝再试也是一样的结果，别浪费一次握手。
            // 5xx 也算「再试可能就好」（反代/组网抖动），见 isRetryableTransport()（第 84 轮）
            val networkish = isRateLimited || e.isRetryableTransport()
            // 5xx / 服务端说 retryable：手机侧网络是通的，是 NAS 那边暂时不行，文案不能写成「网络还没通」
            val serverSide = e is ApiException && (e.httpCode >= 500 || e.retryable || isRateLimited)
            if (e is ApiException && e.httpCode == 401 && !sigFail) {
                // 令牌被撤销/失效：留着地址，清掉令牌，界面回到配对页
                prefs.invalidateToken()
            }
            // 分计数（§3）：签名失败与网络失败各记各的。签名失败这一趟的响应已经带着 `Date` 头，
            // `ApiClient.notifyServerDate` 在校验签名失败**之前**就把它交给 ServerClock 校准了，
            // 所以这里只负责记账 + 紧接着重试。
            if (sigFail) {
                bumpFail(META_FAIL_SIGN)
                store.setMeta(META_FAIL_SIGN_AT, System.currentTimeMillis().toString())
                android.util.Log.w(
                    "PjSync",
                    "签名被拒：$raw（偏差 ${skewBeforeMs}→${ServerClock.skewMs(store)}ms，" +
                        (if (clockMoved) "已校准，1.5s 后重试" else "时间本就对齐，不重试") + "）",
                )
            } else if (e !is ApiException || e.httpCode == 0) {
                bumpFail(META_FAIL_NET)
                // 第 374 轮：连同时刻一起记，设置页才能说「上次网络失败 09:38」而不是只有累计次数
                store.setMeta(META_FAIL_NET_AT, System.currentTimeMillis().toString())
            }
            // 网络类失败才退避重试：4xx/业务拒绝再试也是一样的结果，别浪费一次握手
            var nextAt: Long? = null
            var attempt = 0
            var max = 0
            // 组网开着但还没连上（冷启动握手 10–30 秒）时用慢节奏，免得三次都撞在"通道没建好"上
            val delays = if (prefs.tailnetEnabled && Tailnet.status() != "connected") {
                retryDelaysSlowMs
            } else {
                retryDelaysMs
            }
            // 已经排上一次重试了（并发的另一路同步也失败了）：保持原来那一档不动。
            // 否则两路并发失败会把档位一路顶到 3/3，还把 10 秒那档取消掉，等于白等。
            val prev = _status.value
            val armed = retryJob?.isActive == true
            if (sigFail && clockMoved && prefs.isPaired) {
                // 签名/时钟被拒：校准已经在这趟响应里完成（`ApiClient.notifyServerDate`），
                // 紧接着只等 1.5 秒重试一次就够 —— 不必走 5/15/45 秒那三档，也不消耗网络退避的次数
                // （这条不是「网络没通」，占用退避预算会把真正的断网重试挤掉）。
                retryJob?.cancel()
                nextAt = System.currentTimeMillis() + 1_500
                retryJob = scope.launch {
                    kotlinx.coroutines.delay(1_500)
                    // 先把自己从 `retryJob` 上摘下来：成功分支会 `retryJob?.cancel()`，
                    // 若不清空就是「自己取消自己」，runSync 在 withContext 返回处抛取消异常，
                    // 连 "round done" 日志都打不出来（本轮实测日志里就丢了这一条）。
                    retryJob = null
                    runSync()
                }
                attempt = 1
                max = 1
                android.util.Log.i("PjSync", "签名/时钟被拒，已按响应 Date 头校准，1.5s 后重试")
            } else if (isRateLimited && prefs.isPaired) {
                // 限流按 Retry-After 等到解封，只排这一次；不清令牌、不丢队列字节。
                val apiEx = e as ApiException
                val waitSec = apiEx.retryAfterSec.coerceIn(1, 15 * 60)
                val wait = waitSec * 1000L
                retryAttempt = 1
                attempt = 1
                max = 1
                nextAt = System.currentTimeMillis() + wait
                retryJob?.cancel()
                retryJob = scope.launch {
                    kotlinx.coroutines.delay(wait)
                    retryJob = null
                    runSync()
                }
                android.util.Log.i("PjSync", "被限流，${waitSec}s 后自动重试")
            } else if (networkish && prefs.isPaired && armed) {
                attempt = prev.retryAttempt
                max = prev.retryMax
                nextAt = prev.retryAt
            } else if (networkish && prefs.isPaired && retryAttempt < delays.size) {
                val base = delays[retryAttempt]
                // 第 275 轮（§3「结果未知 → 指数退避重试，带抖动」）：原来 5/15/45（慢档 10/30/75）是死数。
                // 断网恢复的那一秒，多台手机（这台 + 家人的）会在同一刻一起打上来；死数还会让「同一档
                // 重试」永远在同一相位撞在 NAS 重启窗口上。抖动 ±20% 仍保持指数增长量级，但把撞车窗口打散。
                // 日志把真实等待与基准一起打出来，便于真跑核对「不是硬编码整齐的 5000/15000」。
                val jitterSpan = (base * 0.2).toLong()
                val wait = base - jitterSpan + kotlin.random.Random.nextLong(jitterSpan * 2 + 1)
                retryAttempt += 1
                attempt = retryAttempt
                max = delays.size
                nextAt = System.currentTimeMillis() + wait
                retryJob?.cancel()
                retryJob = scope.launch {
                    kotlinx.coroutines.delay(wait)
                    retryJob = null
                    runSync()
                }
                android.util.Log.i(
                    "PjSync",
                    "网络还没通，${wait}ms 后自动重试（第 $attempt/$max 次，基准 ${base}ms 抖动 ±${jitterSpan}ms）"
                )
            } else if (!networkish) {
                retryJob?.cancel()
                retryJob = null
                retryAttempt = 0
                backoffUntilMs = 0L
            }
            // 第 409 轮（L-626）：排上重试就把「到点前不发」的窗口关上（见 backoffUntilMs）
            backoffUntilMs = nextAt ?: 0L
            _status.update {
                it.copy(
                    running = false,
                    lastError = msg,
                    failKind = e.failKind(),
                    pending = store.pendingCount(),
                    conflicts = store.conflictCount(),
                    failed = store.failedCount(),
                    retryAttempt = attempt,
                    retryMax = max,
                    retryAt = nextAt,
                    serverSide = serverSide,
                )
            }
            return SyncReport(pushed, pulled, store.conflictCount(), msg)
        }
    }

    // ---------------- 上传 ----------------

    /**
     * 从手机上传一张相册照片。
     *
     * 为什么**不进 outbox**：这个接口服务端直接入库并返回整行，文件也已经落在 NAS 上了。
     * 再 push 一条同 id 的行只会被判成"和服务器版本不一致"的冲突 —— 自己跟自己打架。
     * 所以这里拿到返回行就地写进本地（连 `server_updated_at` 一起），界面立刻能看到。
     *
     * @return 给界面显示的一句话
     */
    suspend fun uploadPhoto(
        pregnancyId: String,
        bytes: ByteArray,
        fileName: String,
        mime: String,
        photoType: String,
    ): String = withContext(Dispatchers.IO) {
        if (!prefs.isPaired) throw ApiException("还没有配对这台设备", 401)
        if (pregnancyId.isBlank()) throw ApiException("还没建立孕期档案：先在 NAS 网页端新建一个孕期")
        val row = api.uploadPhoto(pregnancyId, photoType, fileName, mime, bytes)
        val id = row.optString("id")
        if (id.isBlank()) throw ApiException("上传成功但没拿到照片记录，请刷新同步")
        val serverAt = row.optString("updated_at").ifBlank { null }
        store.upsertRow("pregnancy_photo", id, row.toString(), serverAt)
        store.bump()
        _status.update { it.copy(pending = store.pendingCount(), lastError = null, failKind = null) }
        // 小图别显示成「0 KB」：小于 1KB 就直接给字节数
        val size = if (bytes.size < 1024) "${bytes.size} B" else "${bytes.size / 1024} KB"
        "已上传（$size）"
    }

    private fun pushAll(): Int {
        store.beginBatch()
        try {
            return pushAllInner()
        } finally {
            // 第 167 轮：applied 之后要把每行的基准改掉，逐条 bump 会让看板重开好几次，折成一次
            store.endBatch()
        }
    }

    private fun pushAllInner(): Int {
        var total = 0
        // 第 151 轮：服务端不认 `op: 'delete'` 时，把删除拦在本地。
        // 老服务端会把 delete 当 upsert，手机刚删掉的行立刻被"顶"回来 —— 用户看到的是
        // 「删了又自己长回来」，而且没有任何一处报错。宁可停下来告诉他，也不发一条注定被误读的 op。
        total += blockDeletesIfUnsupported()
        var guard = 0
        // 本次 pushAll 里已经剥过一次字段的 op（见下面「未知字段」分支）
        val stripped = HashSet<String>()
        // 第 334 轮：这一趟 push 里有没有撞到冲突 —— 撞到就立刻刷一次冲突镜像（见函数末尾）。
        // 声明在循环外：ar progress 是每批的局部变量，冲突可能发生在任意一批。
        var conflictSeen = false
        while (guard++ < 200) {
            val ops: List<OutboxOp> = store.pendingOps(MAX_OPS)
            if (ops.isEmpty()) break

            // 第 241 轮：payload 在库里是密文，`pendingOps` 已经解回明文。解不开的行（换机恢复、
            // 密钥被系统清掉）**绝不能按 `{}` 发出去** —— 空 data 的 upsert 会把服务端那行清空。
            // 也不能静默删掉（那是用户还没交出去的唯一副本），所以标成 error 摆到设置页，等用户处理。
            var blockedUnreadable = false
            val sendable = ArrayList<OutboxOp>(ops.size)
            for (o in ops) {
                if (o.unreadable) {
                    store.markOpFailed(o.opId, "error", MSG_OUTBOX_UNREADABLE)
                    blockedUnreadable = true
                } else {
                    sendable += o
                }
            }
            if (sendable.isEmpty()) {
                if (blockedUnreadable) continue
                break
            }

            val arr = JSONArray()
            for (o in sendable) {
                val jo = JSONObject()
                jo.put("op_id", o.opId)
                jo.put("table", o.table)
                jo.put("id", o.rowId)
                o.baseUpdatedAt?.let { jo.put("base_updated_at", it) }
                if (o.op == "delete") {
                    jo.put("op", "delete")
                } else {
                    jo.put("data", JSONObject(o.payload ?: "{}"))
                }
                arr.put(jo)
            }

            val data = try {
                api.push(arr)
            } catch (e: ApiException) {
                // 第 265 轮：整包被 HTTP 4xx 退回来（不是逐行 `rejected` 那种 200 回执）。
                //
                // 以前这类失败只在同步卡上闪一句红字，op 全部留在 `pending`：设置页显示「待传 N 条」，
                // 看起来像在排队，实际服务端每次都把整包原样退回来，永远不会自己好。§5 的口径是
                // 4xx 进 failedOps「只能用户显式重试 / 放弃」，所以这里翻成 op 级 error 摆到
                // 「没传上 NAS 的改动」里，再照常抛出去让顶部红条说明这次失败。
                //
                // 不翻的四档各有各的路：「401」是令牌失效（上面已清令牌回配对页）、「429」按 Retry-After
                // 等解封、「5xx」和断网走退避重试、「409」按冲突处理 —— 这几类都不是「这条数据本身有问题」。
                if (e.httpCode in 400..499 && e.httpCode != 401 && e.httpCode != 429 && e.httpCode != 409 && !e.sigFail) {
                    // 原因用一句人话打头：服务端给的 `HTTP 400` 本身不含任何信息，直接拼上去会变成
                    // 「NAS 退回了整包（HTTP 400）：HTTP 400」这种自我重复。原文里真带了别的内容才附在后面。
                    val extra = e.message.orEmpty()
                    val reason = buildString {
                        append("NAS 退回了整包（HTTP ${e.httpCode}），这条改动一点都没写进去。")
                        if (extra.isNotBlank() && !extra.equals("HTTP ${e.httpCode}", ignoreCase = true)) {
                            append("原话：")
                            append(extra)
                        }
                    }
                    for (o in sendable) store.markOpFailed(o.opId, "error", reason)
                    android.util.Log.w(
                        "PjSync",
                        "整包被拒 HTTP ${e.httpCode}：${sendable.size} 条 op 转失败箱（设置页可重发或丢掉）",
                    )
                }
                throw e
            }
            var progress = false

            // 第 240 轮：成功回执（applied + duplicates + applied_rows）**收齐后一次性落库**。
            // 原来三条分支各自 removeOp / setServerUpdatedAt，任一步之间进程被杀就会留下
            // 「op 已删、基准仍是旧版」的行 —— 下一次正常编辑被判冲突（冤案）。现在整批进一个事务，
            // 要么全部生效，要么全部不生效，语义与「已同步」的定义严格一致。
            val removeOpIds = ArrayList<String>()
            data.optJSONArray("applied")?.strings()?.forEach { removeOpIds += it }
            data.optJSONArray("duplicates")?.strings()?.forEach { removeOpIds += it }
            val appliedRows = ArrayList<SyncStore.AppliedRow>()
            data.optJSONArray("applied_rows")?.objects()?.forEach { a ->
                val t = a.str("table") ?: return@forEach
                val rid = a.str("id") ?: return@forEach
                val ts = a.str("updated_at") ?: return@forEach
                val op = ops.firstOrNull { it.opId == a.str("op_id") }
                appliedRows += SyncStore.AppliedRow(
                    table = t,
                    rowId = rid,
                    updatedAt = ts,
                    opId = a.str("op_id") ?: "",
                    oldBase = op?.baseUpdatedAt,
                    // 第 247 轮：业务键归并时服务端会回真实行 id（与本地 id 不同），
                    // 本地要据此把这一行改挂过去，否则同一天在库里留两条
                    localRowId = op?.rowId,
                )
            }
            if (removeOpIds.isNotEmpty() || appliedRows.isNotEmpty()) {
                store.applyPushReceipt(removeOpIds, appliedRows)
                total += removeOpIds.size
                progress = true
            }
            // 第 167 轮把 `applied_rows`（服务端落库后版本）写回本地基准；
            // 第 240 轮起这一步与删 op 合并进 `store.applyPushReceipt` 的同一个事务，见上面。
            data.optJSONArray("conflicts")?.objects()?.forEach { c ->
                c.str("op_id")?.let { opId ->
                    // 冲突由服务器落库。本地这条 op 改成 conflict 状态而不是删掉：
                    // 只要它还在，pull 就不会覆盖本地 —— 手机上的版本才能原样留在界面上等用户选。
                    //
                    // 第 355 轮：**两种「服务器上没这条了」要分开说**。
                    // `applied-then-deleted` = 这一发其实早就写进去了，之后这行被删掉（重放才发现），
                    // 而普通的冲突分支只是「服务器这行被改过 / 被删过」。原来一律写「服务器上已有更新的版本」，
                    // 撞上「被删了」时这句话是错的（没有更新版本，是根本没有这行），
                    // 服务端回了 `reason` / `server_deleted_at` 却没人看（R353 起挂账）。
                    val reason = c.str("reason")
                    val deletedAt = c.str("server_deleted_at")
                    val why = if (reason == "applied-then-deleted") {
                        buildString {
                            append("服务器上这条已经被删掉了")
                            if (!deletedAt.isNullOrBlank()) append("（删除时间 $deletedAt）")
                            append("。你这边的改动还在手机上，去冲突页选「用手机那份」可以把它重建回来")
                        }
                    } else {
                        "服务器上已有更新的版本"
                    }
                    if (reason != null || deletedAt != null) {
                        android.util.Log.i(
                            "PjSync",
                            "冲突回执：$opId reason=${reason ?: "—"} server_deleted_at=${deletedAt ?: "—"}",
                        )
                    }
                    store.markOpFailed(opId, "conflict", why)
                    conflictSeen = true
                    progress = true
                }
            }
            data.optJSONArray("rejected")?.objects()?.forEach { r ->
                val idx = r.optInt("index", -1)
                val reason = r.str("reason") ?: "被服务器拒绝"
                if (idx in sendable.indices) {
                    val op = sendable[idx]
                    // 「未知字段」是**可以自动修**的拒收：手机缓存的行带着网页端 GET 的嵌套关系
                    // （contraction_record 等）和本机辅助列（schedule_item_id），服务端
                    // sync-tables.js 不认识就整条退回。它把该删的键列在 reason 里，照单剥掉重传。
                    // 每条 op 在一次 pushAll 里最多剥一次，避免服务端一直拒（reason 不变）时死循环。
                    val unknown = unknownFields(reason)
                    if (unknown.isNotEmpty() && stripped.add(op.opId) &&
                        store.stripAndRequeue(op.opId, unknown)
                    ) {
                        progress = true
                    } else {
                        store.markOpFailed(op.opId, "error", reason)
                        progress = true
                    }
                }
            }

            // 第 301 轮：**部分回执**也要喊出来。服务端 200 了、但 `applied / duplicates /
            // conflicts / rejected` 里只认了 10 条里的 8 条，剩下 2 条既没回执也不在冲突/拒收里 ——
            // 它们必须继续留在 outbox（这条路径本来就没删），只是以前没人说，设置页看起来
            // 「这趟都成功了」。§3/§5 的判据是**逐行**回执，所以这里只计数 + 写日志；
            // 落库仍由 `applyPushReceipt` 的事务决定，不改「已同步」的定义。
            val receiptOps = HashSet<String>()
            data.optJSONArray("applied")?.strings()?.forEach { receiptOps += it }
            data.optJSONArray("duplicates")?.strings()?.forEach { receiptOps += it }
            data.optJSONArray("conflicts")?.objects()?.forEach { c -> c.str("op_id")?.let { receiptOps += it } }
            data.optJSONArray("rejected")?.objects()?.forEach { r ->
                val idx = r.optInt("index", -1)
                if (idx in sendable.indices) receiptOps += sendable[idx].opId
            }
            val noReceipt = sendable.count { it.opId !in receiptOps }
            if (noReceipt > 0) {
                android.util.Log.w(
                    "PjSync",
                    "部分回执：${sendable.size} 条里 $noReceipt 条没有拿到逐行回执 —— " +
                        "这些 op 与本地基准都不动，下一轮重发（2xx 部分回执不算已同步）",
                )
            }

            // 第 270 轮（孪生轮）：**2xx 但一条逐行回执都没有** —— 不算同步。
            // 旧服务端 / 中间代理可能只回 {"ok":true}；这时 op 与本地基准一律不动
            // （下面的 `progress` 仍是 false，循环直接 break），但必须喊一声，
            // 否则设置页看起来「同步过了」，实际一条都没落地。
            val anyReceipt = data.optJSONArray("applied") != null ||
                data.optJSONArray("duplicates") != null ||
                data.optJSONArray("applied_rows") != null ||
                data.optJSONArray("conflicts") != null ||
                data.optJSONArray("rejected") != null
            if (!anyReceipt && sendable.isNotEmpty()) {
                android.util.Log.w(
                    "PjSync",
                    "200 但回执为空：${sendable.size} 条 op 与本地基准都不动（2xx 无逐行回执不算已同步）",
                )
            }

            // 第 254 轮：回执审计（只计数落 meta，不参与「已同步」判定）；第 301 轮起把「发了几条 /
            // 有几条没拿到逐行回执」也记进去，设置页那行从此能看出「部分回执」。
            recordPushReceipt(data, sendable.size, noReceipt)

            if (!progress) break
            if (ops.size < MAX_OPS) break
        }
        // 第 334 轮：**撞到冲突就立刻刷一次冲突镜像**。
        //
        // 以前镜像只在同一次 runSync 的末尾（pull 之后）刷一次；用户操作撞冲突往往发生在
        // 上一趟同步已经跑完之后的写入里（保存日记 / 改记录 → 下一趟 push 撞冲突），而下一趟
        // 同步要等 3 分钟节拍或用户手动点「立即同步」才来 —— 设置页这段时间显示「冲突 1 条」
        // 却一张卡都没有（第 330 轮把这条当缺陷查过一轮）。这里 fire-and-forget，失败只留日志：
        // 冲突已经由服务端落库，镜像早到晚到不影响数据，只影响「什么时候看得见」。
        if (conflictSeen) refreshConflictsAsync()
        return total
    }

    /** 第 254 轮：回执审计的 meta 键（设置页同步卡「上次回执」那一行读它） —— 见 companion object */

    /**
     * 第 254 轮：把最近一趟 push 的**逐行回执**计数落 meta（`last_push_receipt_v1`）。
     *
     * 为什么要存：设置页原来只有一句「上传走 op 幂等 + 版本比对」，用户看不到这一趟里
     * 到底有几条是新写、几条是重放命中（服务端按 op_id 幂等返回首次结果）、几条撞了冲突、
     * 几条被拒收。这四种结果对应四种不同的后续动作（继续/无事/去冲突页/去改数据），
     * 混成一个「同步成功」就等于把回执吞了。
     *
     * 只统计、不判断：清 outbox 与抬基准仍由 `applyPushReceipt` 的事务负责，这里错了也只是显示错。
     */
    private fun recordPushReceipt(data: org.json.JSONObject, sent: Int, noReceipt: Int) {
        runCatching {
            store.setMeta(
                META_LAST_RECEIPT,
                org.json.JSONObject().apply {
                    put("applied", data.optJSONArray("applied")?.length() ?: 0)
                    put("replayed", data.optJSONArray("duplicates")?.length() ?: 0)
                    put("conflict", data.optJSONArray("conflicts")?.length() ?: 0)
                    put("rejected", data.optJSONArray("rejected")?.length() ?: 0)
                    put("rows", data.optJSONArray("applied_rows")?.length() ?: 0)
                    // 第 432 轮（孪生）：**业务键归并**要单独报。daily_record 按 (pregnancy_id, date)
                    // 归并 —— 手机端给同一天起了个新行 id、NAS 上已有这一天时，服务端把改动并进
                    // 已有那行，回执的 `applied_rows` 带 `merged: true` 与**服务端那行的 id**。
                    // 数据没错（同一天仍只有一条），但「新写 1 条」会被读成「NAS 上多出一条重复日期」，
                    // 所以把归并条数从新写里分出来（`merged` 由服务端逐行给，不是客户端猜的）。
                    put("merged", data.optJSONArray("applied_rows")?.objects()?.count { it.optBoolean("merged", false) } ?: 0)
                    // 第 301 轮：这一趟发出去几条、其中几条**没有任何逐行回执**。
                    // 非 0 说明这个批次只是「部分交付」，那几条仍在 outbox，等下一轮重发。
                    put("sent", sent)
                    put("noReceipt", noReceipt)
                    put("at", System.currentTimeMillis())
                }.toString(),
            )
        }
    }

    /**
     * 服务端不认 `op: 'delete'` 时，把排队中的删除标出来、且**不发**（第 151 轮）。
     *
     * 为什么必须拦：[`docs/mobile-sync-protocol.md`] 里 `op` 只有 upsert / delete 两种，
     * 老服务端不认识 delete 会按 upsert 处理 —— 手机删掉的行被原样写回去，
     * 下一次 pull 又把它拉下来，界面上的表现是「删了又自己长回来」，且没有任何报错。
     *
     * 拦下来的 op 走 `state='error'`：设置页「被 NAS 拒收的改动」会带着这句原因显示出来，
     * 用户可以等 NAS 升级后点「重发」，或者直接去网页端删。
     *
     * returns 恒定 0（没有一条真正上去），留着返回值是为了与 pushAll 的计数口径一致。
     */
    private fun blockDeletesIfUnsupported(): Int {
        if (!prefs.capsKnown || prefs.supportsDelete) return 0
        val blocked = store.pendingOps(MAX_OPS).filter { it.op == "delete" }
        if (blocked.isEmpty()) return 0
        for (o in blocked) store.markOpFailed(o.opId, "error", MSG_DELETE_UNSUPPORTED)
        android.util.Log.w(
            "PjSync",
            "NAS 不支持删除同步（supports_delete=false）：拦下 ${blocked.size} 条删除，未发送",
        )
        return 0
    }

    /**
     * 从服务端拒收原因里抠出「未知字段」的键名。
     *
     * 真实报文长这样（`app/server/node/routes/sync.js` 的 rejected 分支）：
     * `第 1 条 未知字段: contraction_record,fetal_movement_record`、`第 3 条 未知字段: schedule_item_id`。
     * 只认「未知字段」这一种，其他原因（外键、data 必须是对象、超长）仍然走 error 箱等人处理。
     */
    private fun unknownFields(reason: String): Set<String> {
        val i = reason.indexOf("未知字段")
        if (i < 0) return emptySet()
        val tail = reason.substring(i + 4)
        val colon = tail.indexOfFirst { it == ':' || it == '：' }
        if (colon < 0) return emptySet()
        return tail.substring(colon + 1)
            .split(',', '，', '、', ' ')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .toSet()
    }

    // ---------------- 拉取 ----------------

    /**
     * 拉取入口：把「逐行写本地镜像」折成**一次**界面刷新（第 165 轮）。
     *
     * 之前一次 pull 落 N 行就 bump N 次，首页看板 / 今日用药跟着各重开一遍取数，
     * 冷启动时同一个 `/dashboard` 被打 5 次。这里包一层批量，写多少行都只在收尾时通知一次。
     */
    private fun pullAll(): Int {
        store.beginBatch()
        try {
            return pullAllInner()
        } finally {
            store.endBatch()
        }
    }

    private fun pullAllInner(): Int {
        var since = store.meta(META_SINCE) ?: EPOCH_ZERO
        var pulledRows = 0
        // 第 246 轮：被 local_seq / dirty 挡下来的行数（只为日志与自查，不影响结果）
        var skippedDirty = 0
        var guard = 0

        while (guard++ < 60) {
            val data = api.pull(since, PULL_LIMIT)
            // 第 185 轮：每轮 pull 都就地校准「NAS 墙钟 − 设备墙钟」。
            // `/sync/pull` 的响应里带着 `local_time`（NAS 本机墙钟），一次同步必然拿到；
            // 而在这之前只有「设置里点测试线路」（checkServer）和「还没学到局域网地址」（learnEndpoints）
            // 两条冷路径会写 `clock_offset_ms`。于是手机换了时区（出差、夏令时切换）以后，
            // 偏移一直是上一次那个 —— 界面的「今天 / 现在」、离线会话的 start_time 会一直错下去，
            // 直到用户碰巧去设置里点了「测试线路」。校准放在这里，跟着每一次同步自动跟上。
            ServerClock.calibrateFromState(store, data)
            // `server_time` 是 SQLite 的 UTC；兜底也要写 UTC（第 185 轮），
            // 否则「服务器时间」回退那一格会显示设备本地墙钟，与在线读到的时间差一个时区
            val serverTime = data.str("server_time") ?: Dates.nowUtcTs()
            store.setMeta(META_SERVER_TIME, serverTime)

            // 代次：整库恢复过备份 ⇒ 本地缓存作废，从 1970 全量重拉
            val epoch = data.optInt("epoch", 0)
            val storedEpoch = store.meta(META_EPOCH)?.toIntOrNull()
            // 第 273 轮：清库前先判「这份响应可不可信」。
            // 服务端回空 data（缺 `tables` 或 epoch 缺省 0）时，旧代码会走下面这个分支把本地镜像整库清掉 ——
            // 第 270 轮实拍过：换 mock 顶替服务端后「清单 0/0、预产期未设置」，看着像丢档（数据真在 NAS 上）。
            // 清库是不可逆动作，宁可这一轮不拉，也不能因为一份看不懂的响应把用户手机上的缓存清空。
            val trusted = data.has("tables") && epoch > 0
            if (storedEpoch != null && epoch != storedEpoch) {
                if (!trusted) {
                    android.util.Log.w(
                        "PjSync",
                        "拉取响应不可信（缺 tables 或 epoch=$epoch）：跳过清库，本地行与游标都不动",
                    )
                    store.setMeta(META_PULL_UNTRUSTED, Dates.nowUtcTs())
                    return pulledRows
                }
                store.clearRows()
                store.setMeta(META_SINCE, null)
                since = EPOCH_ZERO
            }
            store.setMeta(META_EPOCH, epoch.toString())
            _status.update { it.copy(epoch = epoch) }

            val tables = data.optJSONObject("tables") ?: JSONObject()
            val keys = tables.keys()
            while (keys.hasNext()) {
                val table = keys.next()
                val rows = tables.optJSONArray(table) ?: continue
                for (row in rows.objects()) {
                    val id = row.str("id") ?: continue
                    val ts = row.str("updated_at") ?: row.str("created_at")
                    // 第 372 轮：判据与写回并进同一个事务（`upsertRowGuarded`），
                    // 消灭「先查 isLocallyDirty、再 upsertRow」两步之间被本地改动插进来的窗口。
                    if (!store.upsertRowGuarded(table, id, row.toString(), ts)) {
                        skippedDirty++
                    } else {
                        pulledRows++
                    }
                }
            }

            // 下一页的起点：优先用服务端给的 `next_since`（截断点已经对齐到整秒）。
            // 为什么不自算：`updated_at` 只到秒，同一秒里写进 300 行时，拿「最后一行的时间戳」
            // 当 since 会把这 300 行整页重取一遍 —— 后 100 行永远轮不到（第 90 轮 450 条同秒日记撞到）。
            val serverNext: String? = data.str("next_since")?.takeIf { it.isNotBlank() }
            var nextSince: String? = serverNext
            if (serverNext == null) {
                // 老服务端没有 next_since：退回原来那套按行时间戳推进的算法
                // 截断：把这批里「还有更多」的表推进到该表最后一条，取最小（重叠无害，漏了才致命）
                data.optJSONArray("truncated")?.strings()?.forEach { table ->
                    val rows = tables.optJSONArray(table) ?: return@forEach
                    if (rows.length() == 0) return@forEach
                    val last = rows.optJSONObject(rows.length() - 1)?.str("updated_at") ?: return@forEach
                    nextSince = minTs(nextSince, last)
                }
            }

            // 删除留痕：照单在本地删掉，否则白天删过的记录晚上又被拉回来
            val deletions = data.optJSONArray("deletions")
            deletions?.objects()?.forEach { d ->
                val table = d.str("table") ?: return@forEach
                val id = d.str("id") ?: return@forEach
                if (!store.isLocallyDirty(table, id)) {
                    store.deleteRow(table, id)
                }
            }
            if (serverNext == null && data.optBoolean("deletions_truncated", false)) {
                val lastDeleted = deletions?.objects()?.lastOrNull()?.str("deleted_at")
                if (lastDeleted != null) nextSince = minTs(nextSince, lastDeleted)
            }

            val nxt = nextSince
            if (nxt == null) {
                store.setMeta(META_SINCE, serverTime)
                break
            }
            // 防御：下一页起点必须比当前游标新，否则这一轮就是在原地打转（老服务端的同秒分页会这样）。
            // 宁可停下、下次再来，也不要把游标直接推到 serverTime —— 那会把中间没发的行永远漏掉。
            if (nxt <= since) break
            since = nxt
            // 【第 250 轮】每页都把游标落库，而不是等整轮拉完再写。
            // 为什么：下面 `while (guard++ < 60)` 是「一次同步最多 60 页」的上限（每页 200 行 ⇒ 12000 行）。
            // 空库首拉撞到上限时旧代码只在 `nxt == null`（整轮无截断）才写 `META_SINCE`，
            // 于是这一步白走：下一轮又从 1970 重放同样 60 页，永远停在第 12000 行
            // （第 249 轮实测：15100 行探针、90 秒内 `sync_row` 只从 12080 涨到 12100）。
            // 游标含义本来就只是「已拉到哪儿」，半途落库不会漏行 —— 剩余的截断表都 >= 这个点。
            store.setMeta(META_SINCE, nxt)
        }
        if (skippedDirty > 0) {
            android.util.Log.i("PjSync", "pull 跳过 $skippedDirty 行本地未确认的改动（dirty/outbox/conflict）")
        }
        // 第 433 轮：把这轮挡下的条数带出 `pullAll()`，供同步卡写一句人话（只增不减，见字段注释）
        lastPullSkipped += skippedDirty
        // 第 247 轮：拉完清一次 `daily_record` 的同一天重复行（历史数据 / 老版本客户端推上去的）。
        // 放在 pull 之后：这时本地这份已被服务端最新版覆盖，`server_updated_at` 能分辨该留哪条。
        runCatching { store.dropDailyDuplicates() }
            .onFailure { android.util.Log.w("PjSync", "daily_record 归并失败（不影响同步结果）: ${it.message}") }
        // 孪生轮 T7：拉完把 `pregnancy` 本地归一成「只有一条 is_active=1」。
        // 与 T6 的取用侧修复配套 —— 取用侧已经按 server_updated_at 挑对了，这一步负责把落盘那格清干净。
        runCatching { store.normalizePregnancyActive() }
            .onFailure { android.util.Log.w("PjSync", "pregnancy is_active 归一失败（不影响同步结果）: ${it.message}") }
        return pulledRows
    }

    // ---------------- 冲突 ----------------

    /**
     * 把增量游标退回到某个时间点，让下一次 pull 能把「之前被跳过的那一行」重新送下来。
     *
     * pull 用 `updated_at >= since` 取（按 id 去重），所以退游标只会多拉几条，不会写坏数据；
     * 只在候选时间确实比当前游标旧的时候才退，避免把游标推来推去。
     */
    private fun rewindSince(ts: String?) {
        if (ts.isNullOrBlank()) return
        val cur = store.meta(META_SINCE)
        if (cur.isNullOrBlank() || cur > ts) store.setMeta(META_SINCE, ts)
    }

    /**
     * 服务器上的未解决冲突（设备只看自己的），镜像到本地供界面渲染。
     *
     * @return 是否因为「网页端已经处理掉了」而回退了游标 —— 这种情况下本轮 pull 结果已经过期，
     *   调用方应当再 pull 一次，用户才不用手动点第二次同步。
     */
    fun refreshConflicts(): Boolean {
        val list = fetchConflicts()
        // 第 332 轮：把「拉回来几条 / 本地几条」留成一行常规日志。
        // 第 330 轮查 L-588 时只能靠「有没有那句 mismatch 警告」倒推，证明不了「页面上到底拉了什么」。
        android.util.Log.i("PjSync", "冲突镜像：服务端 ${list.size} 条 / 本地 ${store.conflictCount()} 条")
        // 第 285 轮：只在对不上账的时候留一条线索。
        // 背景：底部「冲突 N 条」来自服务端 /sync/status 的 my_open_conflicts，
        // 卡片列表来自本机 conflict 表；这里把「拉回来是 0 条、本地却还挂着」这种
        // 静默分叉记下来，免得排查时只能看见界面自相矛盾。
        if (list.isEmpty() && store.conflictCount() > 0) {
            android.util.Log.w("PjSync", "冲突刷新：服务端 0 条但本地还挂着 ${store.conflictCount()} 条（下拉清单可能没拉到）")
        }
        // 顺手清掉「失效冲突」：服务器上这行已经没了、手机本地也没有这条数据，
        // 也就没有哪一侧可以选。留着它只会让「冲突 1 条」永远挂着、点哪个按钮都失败。
        val keep = ArrayList<ConflictRow>(list.size)
        for (c in list) {
            if (isOrphanConflict(c)) {
                // 'server' 这种解决方式不动数据，只是把服务器那条标记成已处理
                runCatching { api.resolveConflict(c.id, "server") }
                    .onFailure { android.util.Log.w("PjSync", "清理失效冲突失败：${it.javaClass.simpleName}") }
                continue
            }
            keep += c
        }
        // 另一半情况：本机还挂着 `state = 'conflict'` 的 op，但服务器上这条冲突已经不在未解决列表里
        // （家人在网页端替我们选了版本，或者网页端把它删了）。这时必须把 op 放行，
        // 否则 pull 因为 hasPending 一直跳过这一行 —— 手机上永远显示自己那版，
        // 网页端已经采纳/改成的值永远拉不下来，两端就会长期不一致。
        val openRows = keep.map { it.table to it.rowId }.toSet()
        var rewind: String? = null
        for ((t, r, base) in store.conflictOps()) {
            if (t.isBlank() || r.isBlank()) continue
            if ((t to r) in openRows) continue
            store.dropOpsFor(t, r)
            if (base.isNotBlank() && (rewind == null || base < rewind!!)) rewind = base
        }
        // 光放行还不够：这条 op 挂着的时候 pull 跳过过这一行，增量游标已经越过它的 updated_at，
        // 再拉也拉不到。把游标退回到 op 记录的 base 版本点，下一次 pull 才会把服务器那一行重新送下来
        // （pull 按 id 去重、`>=` 取，退回游标只会多拉几条，不会重复写坏数据）。
        val rw = rewind
        if (rw != null) rewindSince(rw)
        store.replaceConflicts(keep)
        refreshCounters()
        return rw != null
    }

    /**
     * 两侧都没有数据的冲突：`server_exists = false`（NAS 那行不存在），
     * 本机 `sync_row` 里也查不到这行（多半是清过库 / 换了数据集）。
     * 手机删掉它的那种冲突不算（删除本身就是要做的事）。
     */
    private fun isOrphanConflict(c: ConflictRow): Boolean {
        val d = c.detail
        if (d.optBoolean("server_exists", true)) return false
        if (d.optBoolean("client_is_delete", false)) return false
        if (c.table.isBlank() || c.rowId.isBlank()) return false
        return store.row(c.table, c.rowId) == null
    }

    fun refreshConflictsAsync() {
        scope.launch {
            runCatching { refreshConflicts() }
                .onFailure { android.util.Log.w("PjSync", "异步刷新冲突列表失败：${it.javaClass.simpleName}") }
        }
    }

    private fun fetchConflicts(): List<ConflictRow> {
        val arr = api.conflicts()
        return arr.objects().mapNotNull { c ->
            val id = c.str("id") ?: return@mapNotNull null
            val table = c.str("table") ?: ""
            val rowId = c.str("row_id") ?: ""
            // 第 370 轮：把手机这条 op 记下的「改之前」塞进 detail（服务端不存 base 内容，
            // 这是冲突页回答「谁改的字段」的唯一来源）。拿不到就不塞，界面不臆断。
            if (table.isNotBlank() && rowId.isNotBlank()) {
                runCatching { store.outboxBaseValues(table, rowId) }
                    .getOrNull()?.let { c.put("base_payload", it) }
            }
            ConflictRow(
                id = id,
                table = table,
                rowId = rowId,
                createdAt = c.str("created_at"),
                detail = c,
            )
        }
    }

    suspend fun resolveConflict(id: String, resolution: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                // 先用本地镜像查出行标识：解决完以后这条冲突就没了，不能等之后再查
                val target = store.conflicts().firstOrNull { it.id == id }
                val resp = api.resolveConflict(id, resolution)
                val serverUpdatedAt = resp.optString("updated_at").takeIf { it.isNotBlank() }
                if (target != null && target.table.isNotBlank() && target.rowId.isNotBlank()) {
                    // 「我改过、对方删了」这种冲突（第 92 轮）：NAS 上没有这一行了，
                    // 也就不存在一条能拉回来的版本 —— 直接删掉本机这行，否则手机上会一直
                    // 显示一条已经被对方删掉的记录。
                    val serverDeleted = resolution == "server" && resp.optBoolean("deleted", false) &&
                        !target.detail.optBoolean("client_is_delete", false)
                    // 第 243 轮：删冲突 + 清该行 op + 写 server_updated_at 收进**同一事务**。
                    // 半途被杀时不会出现「冲突没了但 op 还在」（下次 push 又撞一次）或
                    // 「op 清了但 updated_at 没写」（已同步行被当成未同步）。
                    store.applyConflictResolution(
                        conflictId = id,
                        table = target.table,
                        rowId = target.rowId,
                        serverUpdatedAt = serverUpdatedAt,
                        deleteLocalRow = serverDeleted,
                    )
                    // 选「保留 NAS 版本」时，服务器那一行的 updated_at 早就被增量游标越过了，
                    // 只放行 op 拉不到它 —— 手机上会一直显示自己那版。退游标，让 pull 重新取回来。
                    // （选「用手机版本」时这一行本来就已经是手机的值，退了也只是多拉一条，无害。）
                    if (resolution == "server" && !serverDeleted) {
                        rewindSince(target.detail.str("server_updated_at"))
                    }
                } else {
                    store.applyConflictResolution(id, null, null, null)
                }
                refreshConflicts()
                refreshCounters()
                // 选完「用手机版本 / 保留服务器」以后，把服务器结果拉回本地
                scope.launch { runSync() }
                Unit
            }
        }

    /** 服务器体检：给「我的」页一个明确的连通性判断，而不是只有同步成功/失败 */
    suspend fun checkServer(): Result<JSONObject> = withContext(Dispatchers.IO) {
        runCatching {
            val data = api.state()
            // 顺手把地址清单收下（用户手动点「测试线路」时也算一次刷新）
            Endpoints.absorb(prefs, data)
            // 上传体积上限、分块、删除同步这些能力位都以服务端 state 为准，别在客户端写死
            prefs.applyServerCaps(data)
            // 顺手校准「NAS 墙钟 − 设备墙钟」（第 143 轮）：离线记会话时要把时间写成 NAS 认的钟
            ServerClock.calibrateFromState(store, data)
            _status.update {
                it.copy(
                    serverTime = data.str("server_time") ?: it.serverTime,
                    epoch = data.optInt("epoch", it.epoch),
                    conflicts = data.optInt("my_open_conflicts", it.conflicts),
                )
            }
            data
        }
    }

    /**
     * 补一次「可连地址清单」（`/sync/state → endpoints`）。
     *
     * 为什么单独一步而不是塞进 pull：pull 里没有地址信息，而这一步要赶在 push/pull 之前 ——
     * 手机如果以前是用组网地址配对的，本地根本没有局域网地址，只有这一步跑完，
     * 紧接着的 push 才会先试 192.168.x（同 Wi-Fi 时又快又不出门）。
     *
     * 失败一律忽略：地址清单只是"更优解"，拿不到就继续用现有地址，不该让整次同步失败。
     */
    private fun learnEndpoints() {
        if (!Endpoints.needsRefresh(prefs)) return
        try {
            val data = api.state()
            val learned = Endpoints.absorb(prefs, data)
            prefs.applyServerCaps(data)
            ServerClock.calibrateFromState(store, data)
            if (learned) android.util.Log.i("PjSync", "已拿到局域网地址 ${prefs.lanBase}，下次请求优先走局域网")
            _status.update { it.copy(serverTime = data.str("server_time") ?: it.serverTime) }
        } catch (e: Exception) {
            android.util.Log.i("PjSync", "地址清单没拿到（不影响同步）：${e.javaClass.simpleName}: ${e.message}")
        }
    }

    /**
     * 失败分计数（第 245 轮）：`fail:sign` / `fail:net` 各记各的。
     * 两个计数都只增不减 —— 设置页要回答的是「这台设备平时是不是老在对时/老断网」，
     * 清掉反而看不出趋势；真要清零就由用户在设置页点「清零诊断计数」。
     */
    private fun bumpFail(key: String) {
        // 第 376 轮（L-652）：改成 store 里的原子自增。读-改-写在两路并发时会丢一次事件。
        store.bumpMetaCount(key)
    }

    /**
     * 第 374 轮：`ApiClient` 在 `callRaw` 里把「签名 401 → 按 Date 头校准 → 原地重试一次」做掉了，
     * 于是 `runRound` 的 catch 看不到这类失败，`fail:sign` 计数与 `fail:sign_at` 时刻一次都不会写。
     * 真跑证据（R374）：注入 +1 小时偏差后，logcat 有 `PjApi: 签名被拒（…），已按响应 Date 校准，
     * 原地重试一次` 与 `PjClock: 按响应 Date 头校准时钟偏差 -346ms`，而设置页仍写着「签名被拒 10 次」。
     *
     * 这里只记「事件发生过」：计数 +1、时刻写当前；校准本身由 `onServerDate` 那条路完成，不重复做。
     */
    fun noteSigRetry() {
        // 第 376 轮：计数走原子自增，日志打的就是这一次自增后的值 —— 两路并发应当打出两个不同的数字。
        val n = store.bumpMetaCount(META_FAIL_SIGN)
        store.setMeta(META_FAIL_SIGN_AT, System.currentTimeMillis().toString())
        android.util.Log.w("PjSync", "签名 401 已按 Date 头校准并原地重试（累计 $n 次）")
    }

    fun retryFailed() {
        store.retryFailed()
        refreshCounters()
        requestSync()
    }

    /**
     * 丢掉一条被服务器明确拒收的改动（第 86 轮）。这类 op 的 payload 本身就是服务端不认的
     * （未知字段 / 字段类型不对 / 引用的文件不在应用目录），重发只会再被拒一次 —— 留着它，
     * 同步卡上的「失败 1 条」就永远清不掉。
     *
     * 只删 op 还不够（第 86 轮实测踩到）：pull 是按全局游标 `since` 增量拉的，被拒的这一行在
     * 服务端并没有新的 `updated_at`，增量拉永远不会把它送回来 —— 本地会一直停在被拒的那份值上
     * （实测 12-16 体重本地 68.4 / NAS 68.3，两次同步都没回滚）。所以顺手把游标清掉，让下一次
     * pull 从 1970 全量拉一遍，真正把这一行还原成 NAS 上的版本。全量拉只在「主动丢弃」这种低频
     * 动作上发生，代价可以接受。
     */
    fun discardFailed(opId: String) {
        store.discardOp(opId)
        store.setMeta(META_SINCE, null)
        refreshCounters()
        requestSync()
    }

    private fun minTs(a: String?, b: String?): String? = when {
        a == null -> b
        b == null -> a
        else -> if (a <= b) a else b
    }

    companion object {
        private const val MAX_OPS = 200
        private const val PULL_LIMIT = 200

        /**
         * 第 321 轮（孪生）：幽灵行自动补建时**不碰**的表。
         *
         * `pregnancy`：把 NAS 上已经不存在的档案补回去会让首页孕周按幽灵档案算（第 100 轮踩过）。
         * `pregnancy_photo` / `checkup_report`：字节在手机和 NAS 两边，只补一行会在网页端得到
         * 「有记录、点开是空图」的壳子，这类要在相册 / 产检页重新上传。
         * 其余表照推：服务端不认的会被判 4xx 落进失败箱（用户在设置页看得见、可丢弃），
         * 比留在本地「谁也不知道」强。
         */
        private val ORPHAN_SKIP_TABLES = setOf("pregnancy", "pregnancy_photo", "checkup_report")

        /**
         * 服务端不支持 `op: 'delete'` 时，那条删除留在本地的原因（第 151 轮）。
         * 这句会原样出现在设置页「被 NAS 拒收的改动」里，所以必须说清「没发出去」而不是「被拒了」。
         */
        private const val MSG_DELETE_UNSUPPORTED =
            "当前 NAS 版本不支持删除同步，这条删除没有发出去（NAS 上还有这条数据）。" +
                "升级 NAS 端后点上面的「重发」，或去网页端删除。"

        private const val EPOCH_ZERO = "1970-01-01 00:00:00"

        /**
         * 第 241 轮：本地这条改动加密落盘后解不开了（换机恢复 / 密钥被系统清掉 / 密文被搬过位置）。
         * 这条 op 既不能发（payload 解不出明文，发 `{}` 会把 NAS 那行清空），也不能删
         * （它是用户还没交出去的唯一副本）。只能摆到设置页让用户看到并决定重试还是放弃。
         */
        private const val MSG_OUTBOX_UNREADABLE =
            "本地这条改动无法解密（可能是换机或系统清过密钥），没有发出去。" +
                "可先点「重发」再试；仍不行就去网页端重新录入，然后在这里丢弃这条。"

        const val META_SINCE = "since"
        const val META_EPOCH = "epoch"
        // 第 273 轮：最近一次「拉取响应不可信、已拒绝清库」的时间（UTC），写在这里当审计
        const val META_PULL_UNTRUSTED = "pull_untrusted_at"
        const val META_LAST_SYNC = "last_sync"
        // 第 303 轮（孪生）：最近一次开机补推的结局（begin / ok / pending）+ 「欠一轮」标记
        const val META_BOOT_PUSH = "boot_push_last_v1"
        const val META_BOOT_REDO = "boot_push_redo_v1"
        /**
         * 第 321 轮（孪生）：最近一次「dirty 但没进 outbox 的幽灵行」自动补建记录。
         * 格式 `yyyy-MM-dd HH:mm:ss 补建 N 条（表名/行 id 前 8 位…）`，给设置页留痕用。
         */
        const val META_ORPHAN_LAST = "orphan_repush_last_v1"
        const val META_SERVER_TIME = "server_time"

        /**
         * 「全量重拉过了」的标记（第 105 轮）。值里带版本号，将来再需要一次性重拉时换成 _v2。
         * 放在 meta 里而不是代码常量：重装 / 清数据后标记自然消失，正好再全量拉一次。
         */
        const val META_FULL_PULL = "full_pull_v1"

        /**
         * 第 390 轮：上一次**全量对账**成功回来的时刻（epoch ms）。
         *
         * `full_pull_v1` 只管「装上新库的第一趟」；库从备份 / 基线快照恢复、或 meta 被整份回写之后，
         * 标记还在而 `since` 已被推到老行之后 —— 服务端的用药方案、提醒就永远拉不到（实拍：
         * 服务端 2 条方案、手机「我的方案」0 条，`since=2026-12-26` 而两条方案 `updated_at=12-18`）。
         * 有了这个时间戳，同步就按龄做全量对账，不再依赖「装包那一次运气好」。
         */
        const val META_FULL_AT = "full_pull_at_v1"

        /** 全量对账间隔：7 天。太短会天天全表拉（列表 100+ 行也要分批），太长补不回历史行。 */
        const val FULL_AUDIT_MS = 7L * 24 * 60 * 60 * 1000

        /**
         * 失败分计数（第 245 轮，§3「签名失败与网络失败分开计数」）。
         *
         * 为什么必须分开：两种失败的重试前动作不同 —— 签名/时钟失败要先按服务端 `Date` 头
         * 校准偏移再重试（校完往往一次就过），网络失败要退避等待。混成一个数时，
         * 「手机时间偏了 10 分钟」会一直涨「网络失败」，而设置页看不出该干什么。
         * 两个计数都是**累计**的（不随成功清零），设置页拿它判断「这台设备是不是长期在对时」。
         */
        const val META_FAIL_SIGN = "fail:sign"
        const val META_FAIL_NET = "fail:net"

        /** 最近一次签名失败的时刻（epoch ms），给设置页显示「上次签名失败：…」 */
        const val META_FAIL_SIGN_AT = "fail:sign_at"

        /**
         * 第 374 轮：最近一次网络类失败的**时刻**（epoch ms）。
         *
         * 【为什么补它】第 245 轮只给签名失败记了 `fail:sign_at`（常量注释里就写着「给设置页显示
         * 上次签名失败」），网络失败只有计数没有时刻 —— 而设置页原来一个时刻都没显示。于是
         * 「网络失败 461 次」看不出是「十年前的老账」还是「刚才断网那一趟」，用户没法判断
         * 「现在还要不要再点一次同步」。两个时刻都摆出来，和「上次对时」一起构成一条时间线。
         */
        const val META_FAIL_NET_AT = "fail:net_at"

        /**
         * 第 254 轮：最近一趟 push 的逐行回执计数（JSON：applied / replayed / conflict / rejected / rows / at）。
         * 设置页同步卡「上次回执（…）：新写 N · 重放命中 D · 冲突 C · 拒收 R 条」读它。
         */
        const val META_LAST_RECEIPT = "last_push_receipt_v1"

        /**
         * 第 296 轮：距上次对时超过这么久就先对时再补推。
         *
         * 5 分钟不是拍脑袋：签名 `X-PJ-Ts` 服务端只容忍 ±5 分钟（`TS_SKEW_SEC=300`），
         * 对时超过这个窗口，旧偏移就**已经可能**把签名推出容忍区 —— 这时候先花一发
         * `/sync/state`（毫秒级、本来也用于能力位）把时间对上，比推上去等 401 再校准更省。
         *
         * 第 402 轮（孪生）：数值挪到 [ServerClock.SIGN_WINDOW_MS] 当唯一真源 —— 设置页要拿
         * 同一个数判断「这个偏移是不是已经过期」，两处各写一个 5 分钟迟早会漂。
         */
        private const val CLOCK_STALE_MS = ServerClock.SIGN_WINDOW_MS

        /** 第 296 轮：最近一次「推前对时」的时刻（epoch ms），只为自查与日志 */
        const val META_CLOCK_PROBE = "clock:probe_at"

        /**
         * 第 441 轮：「推前对时」的结果审计（落盘 + 上界面）。
         *
         * 过去 `clock:probe_at` 只记「问过没」，`ok / 偏差改了多少` 只进了 logcat 那行 `PjClock`。
         * 于是「上次推前问钟 03:58」这种话对用户和后续轮次都没有信息量：是校准成功了，还是离线硬推？
         * 一并写盘，格式 `ok|偏差前ms|偏差后ms|时刻ms`（`ok` 或 `off`），只留最近一次；
         * 累计次数单独进 [META_CLOCK_CALIB_N]，用来区分「装完还没问过」与「问过 0 次」。
         */
        const val META_CLOCK_CALIB = "clock:calib_last"

        /** 第 441 轮：推前对时的累计次数（设置页显示「第 N 次」） */
        const val META_CLOCK_CALIB_N = "clock:calib_n"
    }
}