package com.xiaoke799.pregnancyjournal.sync

import com.xiaoke799.pregnancyjournal.data.SyncStore
import com.xiaoke799.pregnancyjournal.data.tableLabel
import com.xiaoke799.pregnancyjournal.net.ApiClient

/**
 * 双端数据对账（第 121 轮）。
 *
 * 【为什么要有这个东西】
 * 第 120 轮按 id 对账时发现：手机上有 27 篇日记、17 条日报、6 条产检、15 份检查报告、1 个用药方案、
 * 1 条月子记录在 NAS 上**一行都没有**，而 `sync_tombstone` 只有 4 条、`epoch` 还是 1 ——
 * 既不是接口删的，也不是恢复备份，最像 `.verify/nas-data` 那个库被文件级替换过。
 * 本地没丢（`pullAll` 只照 `deletions` 删，不做集合差），但**两端长期不一致而没有任何一处能看见**。
 * 所以给设置页做一个能自己跑的巡检：把 NAS 的全量 id 快照和本地逐 id 比一遍，只说不做，看完再决定补不补。
 *
 * 【快照怎么取】
 * 用 `GET /sync/pull?since=1970-01-01 00:00:00`。这是**只读**接口、幂等，且服务端本来就按
 * `updated_at >= since` 分页下发，所以从纪元拉就是全量；`next_since` 非空就继续翻页，
 * 单表超过 `limit`（最大 500）也不会漏。**不动本地库、不动同步游标** —— 巡检就该是纯读的。
 *
 * 【三种差异分开算，别混成一个数字】
 *  · 待上传（`pending`）：本地有未提交的 op，本来就没推上去，是正常状态，报成「丢数据」会吓人；
 *  · 只在手机（`localOnly`）：两边都没有它的 op，NAS 上确实没有这一行 —— 这才是第 120 轮那种情况；
 *  · 只在 NAS（`serverOnly`）：正常是 0，出现在这里说明本地被清过或行被本地删了但没留 tombstones。
 */
class Auditor(private val api: ApiClient, private val store: SyncStore) {

    /**
     * append 表（宫缩 / 宫缩会话 / 胎动 / 胎动会话 / 用药打卡）**不参与 id 对账**。
     *
     * 理由：快照走 `GET /sync/pull`，而服务端的 `pull()` 只下发 `mode === 'upsert'` 的表
     * （`services/sync.js:561` 起的 `wanted` 过滤；append 表没有 `updated_at` 增量语义，只能整段追加）。
     * 于是本地的 append 行在快照里**永远查不到 id**，会被误判成「只在手机」——
     * 第 138 轮离线宫缩补传后实测就出现了这个假红字（手机 257 / NAS 253 / 只在手机 4，而 4 条
     * 恰恰是已经 push applied、服务端也确实写进去了的宫缩行）。
     * 拿掉这 5 张表后两端计数才可比；append 行的同步正确性由 outbox op 的 applied 回执保证。
     */
    private val appendOnly = setOf(
        "contraction", "contraction_session",
        "fetal_movement", "fetal_movement_session",
        "dose_checkin",
    )

    /**
     * 「只在手机」的一行：id + 给人看的标题（对账列表里要能认出是哪一篇日记）。
     *
     * [orphan] = 这行的 `pregnancy_id` 在 NAS 上不存在（本地遗留的幽灵档案）。补推它一定会被
     * 服务端 `FOREIGN KEY constraint failed` 拒掉 —— 实测 27 篇日记里就有 1 篇是这种
     * （第 121 轮），所以要在补推之前就把它们挑出来，不能等 push 报错。
     */
    data class LocalOnly(
        val id: String,
        val caption: String,
        val orphan: Boolean = false,
        /**
         * NAS 上这一行的 `updated_at`（第 142 轮）。
         *
         * 只有 stale / drift 两个列表会填：drift 要拿它把本地版本号对齐回去（纯本地写入），
         * stale 留着给回执里说明「NAS 那版是什么时候的」。`localOnly` 那一批永远是 null
         * —— 它在 NAS 上压根没有这一行。
         */
        val stamp: String? = null,
    )

    /** 一张表的对账结果。 */
    data class TableAudit(
        val table: String,
        val label: String,
        val local: Int,
        val server: Int,
        val pending: Int,
        val localOnly: List<LocalOnly>,
        val serverOnly: Int,
        /**
         * 「只在 NAS」这批行里最老的 `updated_at`。手机要看到它们，必须把增量游标退回到这一刻之前 ——
         * 游标已经越过它们，靠普通同步永远拉不到（第 105 轮同一类问题）。
         */
        val serverOnlySince: String?,
        /** 服务端这一表还有没翻完的页 —— 这种情况下 `serverOnly` / `localOnly` 都不作数。 */
        val truncated: Boolean,
        /** 能不能在设置页直接补推（见 [REPUSHABLE]）。 */
        val repushable: Boolean,
        /**
         * 这张表的本地副本被页面**按当前孕期档案裁过**，差异是设计使然（见 [SCOPED]）。
         * 这种表也不能「拉下来」：拉回来下一次进那个页面又会被裁掉。
         */
        val scoped: Boolean,
        /** 「只在手机」里属于 NAS 上不存在的孕期档案（幽灵档案）的条数，补推必被外键拒。 */
        val orphan: Int = 0,
        /**
         * 两边都有这个 id，但**本地的基准版本和服务端当前版本不一致、而且没有待上传的 op**。
         *
         * 这是第 121 轮实测撞出来的第三种差异：`daily_record` 里 `dr-efaf99…` 本地是体重 61.5 /
         * 心情 4 / 血压 118/76，NAS 还是 61 / 3 / 空 —— 本地改过，但那次改动没进 outbox
         * （某个写路径漏了 enqueue），于是它永远推不上去，而 `localOnly` 也抓不到它，
         * 因为 id 两边都存在。只能比 `server_updated_at` 才能发现。
         * 修法不是硬推：按本地记的基准版本重新排队，让服务端按正常规则判成冲突、由人在冲突页选。
         *
         * **第 142 轮修正**：这里只放「**内容真的不同**」的行 —— 比 `server_updated_at` 只能筛出候选，
         * 必须再逐字段比一遍 NAS 那一行。否则版本号一漂（推送 applied 后本地没拿到新版本号、或网页端
         * 写过一次又改回原值）就会把「两边一模一样」的行报成「本地改过没排队」，用户照着点「重新排队」，
         * 服务端因为 `base` 旧判成冲突，冲突页左右两边内容完全一样 —— 第 121 轮就这么制造过一次假冲突。
         */
        val stale: List<LocalOnly> = emptyList(),
        /**
         * 版本号不同、但**内容逐字段比下来完全一致**的行（第 142 轮）。
         *
         * 它不需要推送，也不需要用户选版本：本地记的 `server_updated_at` 旧了而已。
         * 用「对齐版本号」就地改掉本地这一列即可，不动 payload、不产生 op、不惊动冲突页。
         */
        val drift: List<LocalOnly> = emptyList(),
    )

    data class Report(
        val tables: List<TableAudit>,
        val serverTime: String,
        /**
         * NAS 本机墙钟（第 143 轮）。`serverTime` 是 UTC —— 两者差一个时区，
         * 给人看的「服务端时间」要用这个，别拿 UTC 那个去对表。
         */
        val serverLocalTime: String = "",
    ) {
        val localTotal: Int get() = tables.sumOf { it.local }
        val serverTotal: Int get() = tables.sumOf { it.server }
        val localOnlyTotal: Int get() = tables.sumOf { it.localOnly.size }
        val serverOnlyTotal: Int get() = tables.sumOf { it.serverOnly }
        val pendingTotal: Int get() = tables.sumOf { it.pending }
        /** 「本地改过没排队」的总条数：不会出现在差异列表里，但永远同步不上去，单独报。 */
        val staleTotal: Int get() = tables.sumOf { it.stale.size }
        /** 「只是本机版本号旧了」的总条数（内容其实一样），点一下对齐就行，不算差异。 */
        val driftTotal: Int get() = tables.sumOf { it.drift.size }
    }

    fun run(): Report {
        val snap = snapshot()
        val localCounts = store.tableCounts()
        val pending = store.pendingKeys()
        val names = (localCounts.keys + snap.ids.keys)
            .filter { it !in appendOnly }
            .toSortedSet()
        // NAS 上真实存在的孕期档案：用来判断「只在手机」的行推上去会不会撞外键。
        val serverPregnancies = snap.ids["pregnancy"] ?: emptySet()

        val rows = names.map { table ->
            val localIds = store.idsOf(table)
            val serverIds = snap.ids[table] ?: emptySet()
            val pend = localIds.count { (table to it) in pending }
            val only = localIds
                .filter { it !in serverIds && (table to it) !in pending }
                .sorted()
                .map { id ->
                    val pid = store.row(table, id)?.json?.optString("pregnancy_id").orEmpty()
                    LocalOnly(
                        id = id,
                        caption = store.captionOf(table, id),
                        orphan = pid.isNotBlank() && pid !in serverPregnancies,
                    )
                }
            val onlyOnServer = serverIds - localIds
            val stamps = snap.stamps[table]
            val stale = ArrayList<LocalOnly>()
            val drift = ArrayList<LocalOnly>()
            if (table in REPUSHABLE) {
                for (id in localIds) {
                    if (id !in serverIds || (table to id) in pending) continue
                    val row = store.row(table, id) ?: continue
                    val localTs = row.serverUpdatedAt
                    val srvTs = stamps?.get(id)
                    // 先比内容，再看版本号 —— 顺序不能反。
                    // 只按「版本号不同」筛候选会漏掉最该抓的那一类：本地改了、没入队，而服务端此后
                    // 也没再动过（版本号两边一样）。这类行以前永远不会出现在巡检里（第 142 轮）。
                    val serverBody = snap.bodies[table]?.get(id)
                    val differs = serverBody != null && contentDiffers(row.json, serverBody)
                    val cap = store.captionOf(table, id)
                    when {
                        differs -> stale += LocalOnly(id, cap, stamp = srvTs)
                        localTs != null && srvTs != null && localTs != srvTs ->
                            drift += LocalOnly(id, cap, stamp = srvTs)
                    }
                }
            }
            TableAudit(
                table = table,
                label = tableLabel(table),
                local = localIds.size,
                server = serverIds.size,
                pending = pend,
                localOnly = only,
                serverOnly = onlyOnServer.size,
                serverOnlySince = onlyOnServer.mapNotNull { stamps?.get(it)?.takeIf { s -> s.isNotBlank() } }
                    .minOrNull(),
                truncated = table in snap.truncated,
                repushable = table in REPUSHABLE,
                scoped = table in SCOPED,
                orphan = only.count { it.orphan },
                stale = stale,
                drift = drift,
            )
        }.sortedWith(
            // 有差异的排前面（这才是要看的），其余按中文名排
            compareByDescending<TableAudit> { it.localOnly.size }
                .thenByDescending { it.serverOnly }
                .thenBy { it.label }
        )
        return Report(rows, snap.serverTime, snap.serverLocalTime)
    }

    private class Snapshot(
        val ids: Map<String, Set<String>>,
        /** table → (id → updated_at)，用来算「只在 NAS」那批的最老时间（退游标要用）。 */
        val stamps: Map<String, Map<String, String>>,
        /**
         * table → (id → NAS 那一行的完整 JSON)。
         *
         * 只给 [REPUSHABLE] 表留：这些表才做 stale / drift 判定，留着别人的行体纯属占内存。
         * 反正 `pull` 本来就把整行下发了 —— 内容比对是**零额外请求**的（第 142 轮）。
         */
        val bodies: Map<String, Map<String, org.json.JSONObject>>,
        val truncated: Set<String>,
        val serverTime: String,
        /** NAS 本机墙钟（第 143 轮）：给人看的那个钟，`serverTime` 是 UTC 的游标钟。 */
        val serverLocalTime: String = "",
    )

    private fun snapshot(): Snapshot {
        val ids = HashMap<String, MutableSet<String>>()
        val stamps = HashMap<String, MutableMap<String, String>>()
        val bodies = HashMap<String, MutableMap<String, org.json.JSONObject>>()
        var truncated: Set<String> = emptySet()
        var serverTime = ""
        var serverLocalTime = ""
        var since = EPOCH
        var guard = 0

        while (guard++ < 40) {
            val data = api.pull(since, PAGE)
            data.optString("server_time").takeIf { it.isNotBlank() }?.let { serverTime = it }
            data.optString("local_time").takeIf { it.isNotBlank() }?.let { serverLocalTime = it }

            val tables = data.optJSONObject("tables")
            if (tables != null) {
                val keys = tables.keys()
                while (keys.hasNext()) {
                    val table = keys.next()
                    val arr = tables.optJSONArray(table) ?: continue
                    val set = ids.getOrPut(table) { HashSet() }
                    val stamp = stamps.getOrPut(table) { HashMap() }
                    val body = if (table in REPUSHABLE) bodies.getOrPut(table) { HashMap() } else null
                    for (i in 0 until arr.length()) {
                        val row = arr.optJSONObject(i) ?: continue
                        val id = row.optString("id")
                        if (id.isEmpty()) continue
                        set += id
                        val ts = row.optString("updated_at").ifBlank { row.optString("created_at") }
                        if (ts.isNotBlank()) stamp[id] = ts
                        body?.put(id, row)
                    }
                }
            }

            val tr = data.optJSONArray("truncated")
            truncated = if (tr == null) emptySet() else (0 until tr.length())
                .map { tr.optString(it) }
                .filter { it.isNotBlank() }
                .toSet()

            // 服务端说「这一页被截断了、下一页从这里继续」才继续翻；否则一次就够
            val next = data.optString("next_since").takeIf { it.isNotBlank() } ?: break
            if (next <= since) break
            since = next
        }

        return Snapshot(
            ids = ids.mapValues { it.value.toSet() },
            stamps = stamps.mapValues { it.value.toMap() },
            bodies = bodies.mapValues { it.value.toMap() },
            truncated = truncated,
            serverTime = serverTime,
            serverLocalTime = serverLocalTime,
        )
    }

    /**
     * 本地这一行和 NAS 那一行**内容**是否不同（第 142 轮）。
     *
     * 只比内容，不比版本号（版本号是另一回事，由 [TableAudit.drift] 单独处理）。三条变通：
     *  · `updated_at` / `created_at` 不参与比 —— 它们必然不同，比了就没意义；
     *  · 缺失 / `null` / 空串视为同一个值（同一份数据在两端可能一个存 `null` 一个干脆没这一列）；
     *  · 数字按数值比（`62.4` 与 `62.40`、`5` 与 `5.0`），字符串按原文比。
     *
     * NAS 那一行会比本地多出一些**只读**字段（`created_at` 之类），本地行也可能多出本机辅助列
     * （`schedule_item_id` 这种推不上去的），两边都按「并集」逐键比，谁少了谁就算差异 ——
     * 那确实是差异（少的那边推上去会把值抹掉），不能放过。
     */
    private fun contentDiffers(local: org.json.JSONObject, server: org.json.JSONObject): Boolean {
        val keys = HashSet<String>()
        keys += local.keys().asSequence().toList()
        keys += server.keys().asSequence().toList()
        for (k in keys) {
            if (k == "updated_at" || k == "created_at") continue
            val a = local.opt(k)
            val b = server.opt(k)
            if (a == null && b == null) continue
            if (a == org.json.JSONObject.NULL && b == null) continue
            if (b == org.json.JSONObject.NULL && a == null) continue
            if (a == org.json.JSONObject.NULL && b == org.json.JSONObject.NULL) continue
            if (sameValue(a, b)) continue
            return true
        }
        return false
    }

    /** 空值归一 + 数字按值比（`62.40` ≡ `62.4`、JSON 里的 `5` 与 `"5"` 也算同一个值）。 */
    private fun sameValue(a: Any?, b: Any?): Boolean {
        val sa = plainOf(a)
        val sb = plainOf(b)
        if (sa == sb) return true
        val da = sa.toDoubleOrNull()
        val db = sb.toDoubleOrNull()
        return da != null && db != null && da == db
    }

    private fun plainOf(v: Any?): String = when (v) {
        null, org.json.JSONObject.NULL -> ""
        is Number -> {
            val d = v.toDouble()
            if (d == Math.floor(d) && !d.isInfinite()) d.toLong().toString() else d.toString()
        }
        is Boolean -> v.toString()
        // 嵌套对象/数组按「键排序后的 JSON」比，免得同一份数据因为键顺序不同被判成差异
        is org.json.JSONObject -> canonical(v)
        is org.json.JSONArray -> v.toString()
        else -> v.toString()
    }

    private fun canonical(o: org.json.JSONObject): String {
        val keys = o.keys().asSequence().toList().sorted()
        return keys.joinToString(prefix = "{", postfix = "}") { k ->
            org.json.JSONObject.quote(k) + ":" + plainOf(o.opt(k)).let {
                // 字符串要带引号，数字不能带 —— 这里只求「两边同样处理」，所以统一按 JSON 文本包一层
                if (o.opt(k) is String) org.json.JSONObject.quote(it) else it
            }
        }
    }

    companion object {
        private const val EPOCH = "1970-01-01 00:00:00"

        /** 服务端 `services/sync.js` 的 `limit` 上限就是 500，取满一页最省往返。 */
        private const val PAGE = 500

        /**
         * 能直接补推的表：纯文本行，推上去就是完整的一行。
         *
         * 特意排除两类：
         *  · `pregnancy_photo` / `checkup_report`：字节存在手机和 NAS 两边（照片文件、PDF 报告），
         *    只补一行只会在网页端得到「有记录、点开是空图」的壳子 —— 这类要在对应页面重新上传；
         *  · `pregnancy`：把一条 NAS 上已经不存在的档案补回去，会让首页孕周按幽灵档案算，
         *    第 100 轮已经踩过（`is_active=1` 的幽灵行让清单页 FK 直接炸）。
         */
        val REPUSHABLE: Set<String> = setOf(
            "diary_entry",
            "daily_record",
            "prenatal_checkup",
            "custom_checkup",
            "dose_plan",
            "postpartum_record",
            "reminder",
            "checklist_item",
            "lab_result",
            "habit_checkin",
            "supplement_checkin",
        )

        /**
         * 本地副本**被页面裁剪过**的表（差异是设计使然，不给「拉下来」按钮）。
         *
         * 第 125 轮之后这里是**空的**：`checklist_item` 曾经是唯一成员 —— 本地只保留当前档案的
         * 清单，实测 89 / 178 的差额被说成「按档案裁剪，属正常」。但那条裁剪规则会把**同一台 NAS 上
         * 另一份孕期档案**的三张清单一并删掉：退游标拉回 178，一进清单页又变 89，来回打转。
         * 现在本地保留全部条目（页面只渲染当前档案的），差额应该是 0；真出现差额就是真差异。
         */
        val SCOPED: Set<String> = emptySet()
    }
}
