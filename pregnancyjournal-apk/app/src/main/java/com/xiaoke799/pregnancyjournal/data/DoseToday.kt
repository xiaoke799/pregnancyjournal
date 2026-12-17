package com.xiaoke799.pregnancyjournal.data

import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.ApiException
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
                    runCatching { repo.localDoseCheckin(planId, date) }
                    Outcome(Result.TAKEN_OFFLINE)
                } else {
                    Outcome(Result.REJECTED, e.message)
                }
            } catch (e: Exception) {
                runCatching { repo.localDoseCheckin(planId, date) }
                Outcome(Result.TAKEN_OFFLINE)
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
