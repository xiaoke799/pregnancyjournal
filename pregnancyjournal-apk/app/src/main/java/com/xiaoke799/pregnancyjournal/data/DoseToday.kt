package com.xiaoke799.pregnancyjournal.data

import android.util.Log
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.reasonMissingText
import com.xiaoke799.pregnancyjournal.net.serverReasonOrNull
import org.json.JSONArray
import org.json.JSONObject

/**
 * 「今日用药打卡」的服务端真相 —— 对应网页端 `components/dose/DoseTodayCard.vue` 的 `load()` / `toggle()`。
 *
 * 为什么这一块单独抽出来、而且**不走 outbox**：
 *   · `dose_checkin` 在服务端是 **append 表、不进增量拉取**（`services/sync-tables.js`），
 *     只读本地行的手机永远看不到家人在网页端打的卡 —— 而「今天吃没吃」本来就是全家共享的事实；
 *   · append 表没有 `updated_at` 列，手机端以前「撤销」会排一条 delete op，被服务端拒成
 *     `no such column: updated_at` —— 同步卡上长期那条「失败 1 条」就是它。
 *
 * 现在：读 `GET /dose-today`（服务端按医嘱方案算 due + taken）、写 `POST /dose-checkins` /
 * `DELETE /dose-checkins`。断网时仍能打卡：退回本地 `dose_checkin` + outbox 的 append insert
 * （服务端按 `(plan_id, date)` 唯一去重，重发不会写重），界面上标「已打卡」，联网后自动补上。
 */
object DoseToday {

    /** 断网兜底缓存：`dose_taken:<date>` = 服务端当时返回的 taken 方案 id 数组 */
    private const val CACHE_PREFIX = "dose_taken:"

    private fun cacheKey(date: String) = CACHE_PREFIX + date

    /** 打卡 / 撤销的结果，UI 只用它决定提示文案与是否重画 */
    enum class Result {
        /** 已在服务端打卡 */
        TAKEN_ONLINE,

        /** 已在服务端撤销 */
        UNTAKEN_ONLINE,

        /** 断网：只在本地打了卡，已进 outbox 等补推 */
        TAKEN_OFFLINE,

        /** 断网：本地这条还没上传，直接丢掉了（不需要服务端撤销） */
        UNTAKEN_LOCAL,

        /** 撤销需要连上 NAS（这条卡是网页端或别的设备打的，本地没有可丢的 op） */
        UNDO_NEEDS_NETWORK,

        /** 服务端拒绝（如方案已被删），message 是服务端原话 */
        REJECTED,
    }

    data class Outcome(val result: Result, val message: String? = null)

    /** 一次「今日该服 + 谁打过卡」的读取结果：`total` 是服务端算出来的今日条数 */
    data class Slot(val time: String, val recordId: String?, val takenAt: String?)
    data class Plan(val row: Row, val slots: List<Slot>, val unassigned: Slot?)
    data class Fetch(val ids: Set<String>, val total: Int, val byPlan: Map<String, Plan>, val supportsSlots: Boolean)

    /**
     * 第 253 轮（跟上游 P3-115 第 47 点）：响应必须是**数组、且每项有字符串 id**。
     *
     * 网页端原来把非数组 / 畸形 items 当空态，用户看到「今天没有要服的药」—— 其实是接口坏了。
     * 这里改成抛出去，由上层切成失败态 + 重试，绝不把脏响应伪装成空态。
     */
    fun fetch(api: ApiClient, pregnancyId: String, date: String): Fetch =
        parseDay(api.doseToday(pregnancyId, date), date)

    internal fun parseDay(data: JSONObject, date: String): Fetch {
        val items = data.optJSONArray("items") ?: throw IllegalStateException(BAD_SHAPE)
        require(data.str("date") == date) { BAD_SHAPE }
        val ids = LinkedHashSet<String>()
        val plans = linkedMapOf<String, Plan>()
        val supportsSlots = data.has("total_slots")
        for (i in 0 until items.length()) {
            val o = items.optJSONObject(i) ?: throw IllegalStateException(BAD_SHAPE)
            val id = o.str("id")?.takeIf { it.isNotBlank() } ?: error(BAD_SHAPE)
            if (o.optBoolean("taken")) ids.add(id)
            if (!supportsSlots) continue
            val arr = o.optJSONArray("slots") ?: error(BAD_SHAPE)
            val perTime = o.str("checkin_mode") == "per_time"
            val times = o.optJSONArray("reminder_times") ?: error(BAD_SHAPE)
            require(arr.length() in 1..6 && arr.length() == (if (perTime) times.length() else 1)) { BAD_SHAPE }
            val slots = (0 until arr.length()).map { j ->
                val s = arr.getJSONObject(j)
                val time = s.getString("scheduled_time")
                val record = s.str("checkin_id")?.takeIf { it.isNotBlank() }
                require(time == (if (perTime) times.getString(j) else "") && (!perTime || time.isNotBlank()) &&
                    s.getBoolean("taken") == (record != null)) { BAD_SHAPE }
                Slot(time, record, s.str("taken_at"))
            }
            require(slots.distinctBy { it.time }.size == slots.size) { BAD_SHAPE }
            val pending = o.optJSONObject("unassigned")?.let { Slot("", it.str("id") ?: error(BAD_SHAPE), it.str("taken_at")) }
            plans[id] = Plan(Row(id, o, null), slots, pending)
        }
        return Fetch(ids, items.length(), plans, supportsSlots)
    }

    /**
     * 失败文案：网络类一律翻成人话，其余只留业务原因（内部异常串 / 英文代理错误不外露）。
     *
     * 第 407 轮（L-708）：这里原来要求「原因里必须有汉字」才算可用 —— 于是服务端真回了一句
     * `message: "stub 400"`（非中文原话）时被换成兜底的「服务端没有返回原因」，而同屏「提醒看板」
     * 走 `MeScreen.usableErrMessage` 把原话照打了出来：**同一次 400、同一屏、两句话互相打脸**，
     * 用户会以为服务端两次行为不同。现在改成：
     *   · 4xx（Rejected）→ 与 `usableErrMessage` 同一口径：够短、单行、不是异常类名就用原话，**不要求中文**；
     *   · 连不上 / 5xx / 令牌 / 签名四档 → 与页面其它入口用同一套话术（别在这里另写一句）；
     *   · 兜底句不再断言「服务端没说」（那是结论性措辞、读起来是谎话），改成「这次没带上原因（HTTP xxx）」。
     */
    fun errText(e: Throwable): String {
        val kind = e.failKind()
        // 断网、超时、DNS、代理错误：ApiClient 的 mapIoError 已经按「没握上手 / 握上没回包 / 中途断了」
        // 分了三句中文（第 387 轮），原话比这里再写一句概括更准，所以优先用它
        if (kind == FailKind.Offline) {
            return e.serverReasonOrNull() ?: "连接超时：局域网和组网都没连上"
        }
        if (kind == FailKind.ServerDown) {
            return "NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试"
        }
        if (kind == FailKind.Auth) return "这台设备的配对已失效，请到设置页重新配对"
        if (kind == FailKind.Signature) return "手机时间与 NAS 偏差太大，已自动校准，点重试再来一次"
        if (kind == FailKind.Tls) {
            return e.serverReasonOrNull() ?: "NAS 的 HTTPS 证书校验没通过 —— 到设置页「连接」卡清除证书信任后重新配对"
        }
        return e.serverReasonOrNull() ?: if (kind == FailKind.Rejected) {
            // 「没拿到原因」与「服务端没说」要分开（L-708 判据）；第 411 轮起与 MeScreen / CustomRecords 共用一套
            "服务端拒绝了这次读取 —— ${e.reasonMissingText()}"
        } else {
            "读取今日用药失败，请重试"
        }
    }

    /**
     * 第 411 轮（L-709 收口）：这里原来有一份私有 `usableReason`，与 `ui/MeScreen.kt` 的
     * `usableErrMessage`、`ui/CustomRecords.kt` 的内联过滤三份并存、规则还不一致。
     * 现在全部收进 `net/Errors.kt::usableAsServerReason`（长度 80 / 拒换行 / 拒 `Exception|java.|kotlin.` / 不按语言过滤）。
     */
    private const val BAD_SHAPE = "今日用药返回数据格式不正确"

    /**
     * 读「今天谁打了卡」：服务端成功就用服务端（并写缓存），失败就用缓存 + 本地离线打卡。
     * 返回的集合直接给 `DoseTodayCard` 的 `takenIds` 用。
     */
    fun takenIds(
        api: ApiClient,
        store: SyncStore,
        repo: Repository,
        pregnancyId: String,
        date: String,
    ): Set<String> {
        val out = LinkedHashSet<String>()
        val online = runCatching {
            val data = api.doseToday(pregnancyId, date)
            val items = data.optJSONArray("items") ?: JSONArray()
            val ids = JSONArray()
            for (i in 0 until items.length()) {
                val o = items.optJSONObject(i) ?: continue
                if (o.optBoolean("taken")) {
                    val id = o.optString("id")
                    if (id.isNotBlank()) {
                        out.add(id)
                        ids.put(id)
                    }
                }
            }
            store.setMeta(cacheKey(date), ids.toString())
            true
        }.getOrDefault(false)

        if (!online) out.addAll(cached(store, date))
        // 本地离线打的卡（还没推上去的那几条）也要算进来，否则断网时卡片会把刚点的又显示成「待服」
        repo.doseLocalTaken(date)?.let { out.addAll(it) }
        return out
    }

    /** 离线缓存（`takenIds` 里已经在线的分支不读它，这里只给断网用） */
    fun cached(store: SyncStore, date: String): Set<String> {
        val raw = store.meta(cacheKey(date)) ?: return emptySet()
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptySet()
        val out = LinkedHashSet<String>()
        for (i in 0 until arr.length()) {
            val id = arr.optString(i)
            if (id.isNotBlank()) out.add(id)
        }
        return out
    }

    /**
     * 点一下 = 打卡，再点一下 = 撤销（按「种类」一天一条，不是按次）。
     * 必须在 IO 线程调用（内部直接发 HTTP）。
     */
    fun toggle(
        api: ApiClient,
        store: SyncStore,
        repo: Repository,
        pregnancyId: String,
        planId: String,
        date: String,
        takenNow: Boolean,
    ): Outcome {
        if (!takenNow) {
            return try {
                api.doseCheckin(pregnancyId, planId, date)
                addToCache(store, date, planId, true)
                Outcome(Result.TAKEN_ONLINE)
            } catch (e: ApiException) {
                if (e.httpCode == 0) {
                    // 断网：本地记一笔 + 进 outbox（append insert 服务端认，(plan_id, date) 去重）
                    saveOffline(repo, planId, date)
                } else {
                    Outcome(Result.REJECTED, e.message)
                }
            } catch (e: Exception) {
                saveOffline(repo, planId, date)
            }
        }

        // ---- 撤销 ----
        // 本地有「还没上传」的那条时，直接丢本地 + 取消 op，不必打扰服务端（服务端本来就没有它）
        val localPending = repo.doseLocalPendingRow(planId, date)
        if (localPending != null) {
            repo.dropLocalDoseCheckin(localPending.first)
            return Outcome(Result.UNTAKEN_LOCAL)
        }
        return try {
            api.doseUndo(planId, date)
            addToCache(store, date, planId, false)
            Outcome(Result.UNTAKEN_ONLINE)
        } catch (e: ApiException) {
            if (e.httpCode == 0) Outcome(Result.UNDO_NEEDS_NETWORK) else Outcome(Result.REJECTED, e.message)
        } catch (e: Exception) {
            Outcome(Result.UNDO_NEEDS_NETWORK)
        }
    }

    private fun saveOffline(repo: Repository, planId: String, date: String): Outcome = runCatching {
        repo.localDoseCheckin(planId, date)
        check(repo.doseLocalPendingRow(planId, date) != null)
        Outcome(Result.TAKEN_OFFLINE)
    }.getOrElse {
        Log.w("PjDose", "离线打卡未确认：${it.javaClass.simpleName}")
        Outcome(Result.REJECTED, "未能确认保存，请联网核对服用记录")
    }

    private fun addToCache(store: SyncStore, date: String, planId: String, taken: Boolean) {
        val cur = cached(store, date).toMutableSet()
        if (taken) cur.add(planId) else cur.remove(planId)
        store.setMeta(cacheKey(date), JSONArray(cur).toString())
    }

    /** 给调试 / README 用：把服务端 items 原样转成可打印的字符串 */
    fun debugItems(items: JSONArray): String {
        val sb = StringBuilder()
        for (i in 0 until items.length()) {
            val o = items.optJSONObject(i) ?: continue
            sb.append(o.optString("name")).append(':').append(o.optBoolean("taken")).append(' ')
        }
        return sb.toString().trim()
    }

    /** 空对象（某些老接口没有 data）时也给一份，避免调用方到处判空 */
    fun empty(): JSONObject = JSONObject()
}
