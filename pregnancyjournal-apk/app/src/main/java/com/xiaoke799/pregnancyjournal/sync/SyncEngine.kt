package com.xiaoke799.pregnancyjournal.sync

import com.xiaoke799.pregnancyjournal.data.ConflictRow
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.OutboxOp
import com.xiaoke799.pregnancyjournal.data.Prefs
import com.xiaoke799.pregnancyjournal.data.SyncStore
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.data.strings
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.Endpoints
import com.xiaoke799.pregnancyjournal.net.Tailnet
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

    init {
        refreshCounters()
        _status.update { it.copy(epoch = store.meta(META_EPOCH)?.toIntOrNull() ?: 0, lastSyncAt = store.meta(META_LAST_SYNC)?.toLongOrNull()) }
    }

    fun refreshCounters() {
        _status.update {
            it.copy(
                pending = store.pendingCount(),
                conflicts = store.conflictCount(),
                failed = store.failedCount(),
            )
        }
    }

    /** 界面点一下就走的入口：后台跑，不阻塞 UI */
    fun requestSync() {
        if (!prefs.isPaired) return
        scope.launch { runSync() }
    }

    /**
     * 用户手动点「立即同步」：清掉退避重试的计数，重新来一轮完整的 5/15/45 秒重试。
     * （自动重试次数用完、或用户觉得等太久时，这一下能把它重新武装起来。）
     */
    fun syncNow() {
        if (!prefs.isPaired) return
        retryAttempt = 0
        retryJob?.cancel()
        _status.update { it.copy(retryAttempt = 0, retryMax = 0, retryAt = null) }
        scope.launch { runSync() }
    }

    /**
     * 注意：内部必须切到 IO。调用方可能是 `LaunchedEffect`（跑在 Main），
     * 而 push/pull 是阻塞式 HttpURLConnection —— 在主线程直接调会抛
     * NetworkOnMainThreadException，异常还会被 catch 吃掉，表现成「同步成功但什么都没拉到」。
     */
    suspend fun runSync(): SyncReport = mutex.withLock {
        withContext(Dispatchers.IO) { syncBlocking() }
    }

    private fun syncBlocking(): SyncReport {
        if (!prefs.isPaired) {
            return SyncReport(error = "还没有配对这台设备")
        }
        _status.update { it.copy(running = true, lastError = null) }

        var pushed = 0
        var pulled = 0
        try {
            // 先补一次"可连地址清单"（最多 6 小时一次）：手机以前用组网地址配对的话，
            // 本地没有局域网地址，这里补上之后，紧接着的 push/pull 就会先试局域网。
            learnEndpoints()
            pushed = pushAll()
            pulled = pullAll()
            var repull = false
            try {
                repull = refreshConflicts()
            } catch (e: Exception) {
                // 冲突列表拉不到不该让整次同步算失败（数据已经传上去了）
            }
            if (repull) {
                // 刚发现「网页端已经替我们处理过冲突」并把游标退了回去：这一行的新值还没拉下来。
                // 立刻补拉一次，用户不必再点一次「立即同步」才看到一致的数据。
                pulled += pullAll()
                runCatching { refreshConflicts() }
            }
            val now = System.currentTimeMillis()
            store.setMeta(META_LAST_SYNC, now.toString())
            // 一次成功就把退避计数清零：网络确实通了，下次再断从第 1 档重新来
            retryAttempt = 0
            retryJob?.cancel()
            retryJob = null
            // 同步已经证明「网络通了」，趁这时把手机里攒着的报告文件发出去。
            // 失败不影响这次同步结果（文件仍在队列里，下次成功再试）。
            runCatching { onSynced?.invoke() }
            _status.update {
                it.copy(
                    running = false,
                    lastSyncAt = now,
                    pending = store.pendingCount(),
                    conflicts = store.conflictCount(),
                    failed = store.failedCount(),
                    epoch = store.meta(META_EPOCH)?.toIntOrNull() ?: it.epoch,
                    serverTime = store.meta(META_SERVER_TIME),
                    lastSummary = "上传 $pushed 条 · 拉取 $pulled 条",
                    lastError = null,
                    retryAttempt = 0,
                    retryMax = 0,
                    retryAt = null,
                )
            }
            return SyncReport(pushed, pulled, store.conflictCount())
        } catch (e: Exception) {
            // 组网刚启动时本地 SOCKS 代理还没建好，Go 会把底层错误原样抛上来
            // （SOCKS server general failure / connection refused）。直接显示给用户看不出该干什么，
            // 换成一句人话，跟 5/15/45 秒自动重试的提示连起来读才顺。
            val raw = e.message ?: "同步失败"
            val msg = if (raw.contains("SOCKS", ignoreCase = true) || raw.contains("127.0.0.1", ignoreCase = true)) {
                "组网通道还没建好（本地代理没通），正在自动重试"
            } else raw
            val networkish = e is ApiException && e.httpCode == 0 || e is java.io.IOException
            if (e is ApiException && e.httpCode == 401) {
                // 令牌被撤销/失效：留着地址，清掉令牌，界面回到配对页
                prefs.invalidateToken()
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
            if (networkish && prefs.isPaired && armed) {
                attempt = prev.retryAttempt
                max = prev.retryMax
                nextAt = prev.retryAt
            } else if (networkish && prefs.isPaired && retryAttempt < delays.size) {
                val wait = delays[retryAttempt]
                retryAttempt += 1
                attempt = retryAttempt
                max = delays.size
                nextAt = System.currentTimeMillis() + wait
                retryJob?.cancel()
                retryJob = scope.launch {
                    kotlinx.coroutines.delay(wait)
                    runSync()
                }
                android.util.Log.i("Sync", "网络还没通，$wait ms 后自动重试（第 $attempt/$max 次）")
            } else if (!networkish) {
                retryJob?.cancel()
                retryJob = null
                retryAttempt = 0
            }
            _status.update {
                it.copy(
                    running = false,
                    lastError = msg,
                    pending = store.pendingCount(),
                    conflicts = store.conflictCount(),
                    failed = store.failedCount(),
                    retryAttempt = attempt,
                    retryMax = max,
                    retryAt = nextAt,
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
        _status.update { it.copy(pending = store.pendingCount(), lastError = null) }
        // 小图别显示成「0 KB」：小于 1KB 就直接给字节数
        val size = if (bytes.size < 1024) "${bytes.size} B" else "${bytes.size / 1024} KB"
        "已上传（$size）"
    }

    private fun pushAll(): Int {
        var total = 0
        var guard = 0
        while (guard++ < 200) {
            val ops: List<OutboxOp> = store.pendingOps(MAX_OPS)
            if (ops.isEmpty()) break

            val arr = JSONArray()
            for (o in ops) {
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

            val data = api.push(arr)
            var progress = false

            data.optJSONArray("applied")?.strings()?.forEach { opId ->
                store.removeOp(opId)
                total++
                progress = true
            }
            data.optJSONArray("duplicates")?.strings()?.forEach { opId ->
                store.removeOp(opId)
                total++
                progress = true
            }
            data.optJSONArray("conflicts")?.objects()?.forEach { c ->
                c.str("op_id")?.let { opId ->
                    // 冲突由服务器落库。本地这条 op 改成 conflict 状态而不是删掉：
                    // 只要它还在，pull 就不会覆盖本地 —— 手机上的版本才能原样留在界面上等用户选。
                    store.markOpFailed(opId, "conflict", "服务器上已有更新的版本")
                    progress = true
                }
            }
            data.optJSONArray("rejected")?.objects()?.forEach { r ->
                val idx = r.optInt("index", -1)
                val reason = r.str("reason") ?: "被服务器拒绝"
                if (idx in ops.indices) {
                    store.markOpFailed(ops[idx].opId, "error", reason)
                    progress = true
                }
            }

            if (!progress) break
            if (ops.size < MAX_OPS) break
        }
        return total
    }

    // ---------------- 拉取 ----------------

    private fun pullAll(): Int {
        var since = store.meta(META_SINCE) ?: EPOCH_ZERO
        var pulledRows = 0
        var guard = 0

        while (guard++ < 60) {
            val data = api.pull(since, PULL_LIMIT)
            val serverTime = data.str("server_time") ?: Dates.nowServerTs()
            store.setMeta(META_SERVER_TIME, serverTime)

            // 代次：整库恢复过备份 ⇒ 本地缓存作废，从 1970 全量重拉
            val epoch = data.optInt("epoch", 0)
            val storedEpoch = store.meta(META_EPOCH)?.toIntOrNull()
            if (storedEpoch != null && epoch != storedEpoch) {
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
                    // 本地有未提交的改动：先不覆盖，等 push 的结果（可能是冲突）
                    if (store.hasPending(table, id)) continue
                    val ts = row.str("updated_at") ?: row.str("created_at")
                    store.upsertRow(table, id, row.toString(), ts)
                    pulledRows++
                }
            }

            // 截断：把这批里「还有更多」的表推进到该表最后一条，取最小（重叠无害，漏了才致命）
            var nextSince: String? = null
            data.optJSONArray("truncated")?.strings()?.forEach { table ->
                val rows = tables.optJSONArray(table) ?: return@forEach
                if (rows.length() == 0) return@forEach
                val last = rows.optJSONObject(rows.length() - 1)?.str("updated_at") ?: return@forEach
                nextSince = minTs(nextSince, last)
            }

            // 删除留痕：照单在本地删掉，否则白天删过的记录晚上又被拉回来
            val deletions = data.optJSONArray("deletions")
            deletions?.objects()?.forEach { d ->
                val table = d.str("table") ?: return@forEach
                val id = d.str("id") ?: return@forEach
                if (!store.hasPending(table, id)) {
                    store.deleteRow(table, id)
                }
            }
            if (data.optBoolean("deletions_truncated", false)) {
                val lastDeleted = deletions?.objects()?.lastOrNull()?.str("deleted_at")
                if (lastDeleted != null) nextSince = minTs(nextSince, lastDeleted)
            }

            if (nextSince == null) {
                store.setMeta(META_SINCE, serverTime)
                break
            }
            since = nextSince!!
        }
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
        // 顺手清掉「失效冲突」：服务器上这行已经没了、手机本地也没有这条数据，
        // 也就没有哪一侧可以选。留着它只会让「冲突 1 条」永远挂着、点哪个按钮都失败。
        val keep = ArrayList<ConflictRow>(list.size)
        for (c in list) {
            if (isOrphanConflict(c)) {
                // 'server' 这种解决方式不动数据，只是把服务器那条标记成已处理
                runCatching { api.resolveConflict(c.id, "server") }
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
        }
    }

    private fun fetchConflicts(): List<ConflictRow> {
        val arr = api.conflicts()
        return arr.objects().mapNotNull { c ->
            val id = c.str("id") ?: return@mapNotNull null
            ConflictRow(
                id = id,
                table = c.str("table") ?: "",
                rowId = c.str("row_id") ?: "",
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
                api.resolveConflict(id, resolution)
                if (target != null && target.table.isNotBlank() && target.rowId.isNotBlank()) {
                    // 解开了就放行这一行，让接下来的 pull/push 能正常流转
                    store.dropOpsFor(target.table, target.rowId)
                    // 选「保留 NAS 版本」时，服务器那一行的 updated_at 早就被增量游标越过了，
                    // 只放行 op 拉不到它 —— 手机上会一直显示自己那版。退游标，让 pull 重新取回来。
                    // （选「用手机版本」时这一行本来就已经是手机的值，退了也只是多拉一条，无害。）
                    if (resolution == "server") {
                        rewindSince(target.detail.str("server_updated_at"))
                    }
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
            if (learned) android.util.Log.i("PjSync", "已拿到局域网地址 ${prefs.lanBase}，下次请求优先走局域网")
            _status.update { it.copy(serverTime = data.str("server_time") ?: it.serverTime) }
        } catch (e: Exception) {
            android.util.Log.i("PjSync", "地址清单没拿到（不影响同步）：${e.javaClass.simpleName}: ${e.message}")
        }
    }

    fun retryFailed() {
        store.retryFailed()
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
        private const val EPOCH_ZERO = "1970-01-01 00:00:00"

        const val META_SINCE = "since"
        const val META_EPOCH = "epoch"
        const val META_LAST_SYNC = "last_sync"
        const val META_SERVER_TIME = "server_time"
    }
}