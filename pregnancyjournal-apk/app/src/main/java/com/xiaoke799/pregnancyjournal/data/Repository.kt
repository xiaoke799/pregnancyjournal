package com.xiaoke799.pregnancyjournal.data

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.util.UUID

/**
 * 业务读写入口。所有「写」都同时做两件事：
 *   ① 立刻写本地（离线也能用、界面马上有反馈）；
 *   ② 落一条 outbox op，联网后由 SyncEngine 按协议提交。
 *
 * 【一条重要约定】本地行的 server_updated_at 只在**拉取**时更新，本地编辑不动它 ——
 * 它就是下次提交要回传的 base_updated_at。一旦本地编辑把它改成"现在"，
 * 服务端就会以为我基于一个不存在的版本改过，所有编辑都会变成冲突。
 */
class Repository(private val store: SyncStore, private val prefs: Prefs) {

    /** 本地写完触发一次同步；由 AppContainer 接到 SyncEngine，避免循环依赖 */
    var onLocalWrite: (() -> Unit)? = null

    val changes = store.changes

    // ---------------- 查询 ----------------

    fun pregnancy(): Row? {
        val rows = store.rows("pregnancy")
        val active = rows.firstOrNull { it.json.flag("is_active") }
        return (active ?: rows.firstOrNull())?.toRow()
    }

    fun gestation(today: LocalDate = LocalDate.now()): Gestation {
        val p = pregnancy() ?: return Gestation()
        return Dates.gestation(p.data.str("last_period_date"), p.data.str("due_date"), today)
    }

    fun daily(date: String): Row? =
        store.rows("daily_record").firstOrNull { it.json.str("record_date") == date }?.toRow()

    fun recentDaily(days: Int = 30): List<Row> =
        store.rows("daily_record")
            .sortedByDescending { it.json.str("record_date") ?: "" }
            .take(days)
            .map { it.toRow() }

    /**
     * 全孕期的每日记录，按日期升序。
     * 统计页要「一次取回、切时段本地过滤」（与网页端 StatsPanel 同一口径）：
     * 每切一次时段都重新查库会让曲线闪一下，而且「孕期增重」的基准要稳。
     */
    fun allDaily(): List<Row> =
        store.rows("daily_record")
            .sortedBy { it.json.str("record_date") ?: "" }
            .map { it.toRow() }

    fun latestWeight(): Double? =
        store.rows("daily_record")
            .sortedByDescending { it.json.str("record_date") ?: "" }
            .firstNotNullOfOrNull { it.json.num("weight") }

    fun diaryList(): List<Row> =
        store.rows("diary_entry")
            .sortedByDescending { (it.json.str("entry_date") ?: "") + (it.json.str("created_at") ?: "") }
            .map { it.toRow() }

    fun diary(id: String): Row? = store.row("diary_entry", id)?.toRow()

    fun dosePlans(): List<Row> =
        store.rows("dose_plan")
            .filter { !it.json.has("is_enabled") || it.json.flag("is_enabled") }
            .sortedWith(compareBy({ it.json.intOrNull("sort_order") ?: 0 }, { it.json.str("name") ?: "" }))
            .map { it.toRow() }

    fun doseCheckin(planId: String, date: String): Row? =
        store.rows("dose_checkin").firstOrNull {
            it.json.str("plan_id") == planId && it.json.str("date") == date
        }?.toRow()

    /**
     * 全部方案（含已停用）。网页端「我的方案」列表就是全量展示、停用的置灰，
     * 所以这里不能像 [dosePlans] 那样先过滤掉。
     */
    fun dosePlansAll(): List<Row> =
        store.rows("dose_plan")
            .sortedWith(compareBy({ it.json.intOrNull("sort_order") ?: 0 }, { it.json.str("created_at") ?: "" }))
            .map { it.toRow() }

    /**
     * 某天「按医嘱该服」的方案 —— 与 `services/dose-plan-service.js` 的 isPlanDueOn 同一口径：
     * 起止日期、起止孕周、频率（每天 / 隔天 / 每周指定）全部满足才算今天要吃。
     *
     * ⚠️ 这里是手机端自己的兜底，不是第二套业务规则：网页端算完的「今日待办」走 /dose-today，
     * 而 v1 同步协议不带这个接口，所以离线时只能本地按同一份规则算。规则改了两边都要改。
     */
    fun doseDueOn(date: String): List<Row> {
        val d = Dates.parseDate(date) ?: return emptyList()
        val week = gestation(d).let { if (it.known) it.weeks else null }
        return dosePlansAll().filter { row -> isPlanDueOn(row.data, d, week) }
    }

    /** 方案配置的提醒时间点（列里存的是 JSON 字符串，可能为空或坏数据） */
    fun planTimes(data: JSONObject): List<String> {
        val raw = data.str("reminder_times")
        val arr = jsonArrayOrNull(raw) ?: return listOf("08:00")
        val times = arr.strings().map { it.trim() }.filter { TIME_RE.matches(it) }.distinct().sorted()
        return times.ifEmpty { listOf("08:00") }
    }

    fun planWeekdays(data: JSONObject): List<Int> {
        val arr = jsonArrayOrNull(data.str("weekdays")) ?: return emptyList()
        return arr.strings().mapNotNull { it.trim().toIntOrNull() }.filter { it in 1..7 }.distinct().sorted()
    }

    // ---------------- 用药方案（写） ----------------

    /**
     * 新增 / 编辑一条方案。字段与 `routes/dose-plan.js` 的 normalizePlanBody 对齐：
     * reminder_times / weekdays 在库里是 **JSON 字符串**（不是数组），同步推的是原始行，
     * 所以这里必须自己序列化成字符串，否则服务端 TEXT 列里会落成 "[object]"。
     */
    fun saveDosePlan(
        id: String?,
        kind: String,
        name: String,
        dosage: String,
        reminderTimes: List<String>,
        frequency: String,
        weekdays: List<Int>,
        startDate: String?,
        endDate: String?,
        startWeek: Int?,
        endWeek: Int?,
        note: String,
        enabled: Boolean,
    ): String {
        val existing = id?.let { store.row("dose_plan", it)?.toRow() }
        val newIdValue = existing?.id ?: newId("dp")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", newIdValue)
        payload.put("pregnancy_id", payload.optString("pregnancy_id").ifBlank { pregnancyId() })
        payload.put("kind", kind)
        payload.put("name", name.trim())
        payload.put("dosage", dosage.trim())
        // 服务端同样会去重、排序、只认 HH:mm；这里先做一遍，界面上的值就是落库的值
        val times = reminderTimes.map { it.trim() }.filter { TIME_RE.matches(it) }.distinct().sorted()
        payload.put("reminder_times", org.json.JSONArray(times.ifEmpty { listOf("08:00") }).toString())
        payload.put("frequency", frequency)
        payload.put(
            "weekdays",
            org.json.JSONArray(if (frequency == "weekdays") weekdays.distinct().sorted() else emptyList<Int>()).toString(),
        )
        // 「隔天」必须有锚点日（服务端 POST/PUT 也会补），否则判定会变成天天都吃
        val anchor = startDate?.takeIf { it.isNotBlank() }
            ?: if (frequency == "interval2") Dates.todayStr() else null
        payload.putNullable("start_date", anchor)
        payload.putNullable("end_date", endDate?.takeIf { it.isNotBlank() })
        payload.putNullable("start_week", startWeek)
        payload.putNullable("end_week", endWeek)
        payload.put("note", note.trim())
        payload.put("is_enabled", if (enabled) 1 else 0)
        if (!payload.has("sort_order") || payload.isNull("sort_order")) payload.put("sort_order", 0)
        enqueueUpsert("dose_plan", newIdValue, payload, existing?.serverUpdatedAt)
        return newIdValue
    }

    /**
     * 删除方案。网页端删方案时会把它的打卡记录一起删（`routes/dose-plan.js` 第 212 行显式 DELETE），
     * 手机端只删本地打卡行、**不再给 `dose_checkin` 排 delete op**：
     * 服务端删方案那一支已经把打卡清干净了，而 append 表（没有 `updated_at`）的 delete op
     * 会被服务端拒成 `no such column: updated_at` —— 这正是同步卡上长期那条「失败 1 条」的来源。
     */
    fun deleteDosePlan(planId: String) {
        val existing = store.row("dose_plan", planId) ?: return
        store.rows("dose_checkin")
            .filter { it.json.str("plan_id") == planId }
            .forEach { checkin ->
                store.deleteRow("dose_checkin", checkin.id)
                store.dropPendingOps("dose_checkin", checkin.id)
            }
        store.deleteRow("dose_plan", planId)
        enqueueDelete("dose_plan", planId, existing.serverUpdatedAt)
    }

    // ---------------- 计划（reminder 待办） ----------------

    /**
     * 「计划」类待办。网页端 `RecordView.vue` 的计划**不写当天记录的 `plan_text`**，
     * 而是作为一条 `reminder`（`reminder_type='plan'`）保存：
     * 记录是一天一条、放不下多个时间点，而待办一条一记录、还能进推送链路。
     * `reminder` 在同步白名单里（`services/sync-tables.js` 的 upsert 表），
     * 所以这条路照旧走 outbox（带 base_updated_at），不直连 REST。
     */
    fun plans(): List<Row> =
        store.rows("reminder")
            .filter { it.json.str("reminder_type") == "plan" }
            // 网页端 getPreview 的排序口径：没填时间的排最后（'99:99'）
            .sortedWith(compareBy(
                { it.json.str("trigger_date") ?: "" },
                { it.json.str("trigger_time") ?: "99:99" },
            ))
            .map { it.toRow() }

    /** 选中日期当天的计划（`trigger_date` 可能带时间后缀，只比前 10 位） */
    fun plansOn(date: String): List<Row> =
        plans().filter { it.data.str("trigger_date")?.take(10) == date }

    /**
     * 新建 / 编辑一条计划。字段与网页端 `savePlan` 对齐：
     * `title` 必填（trim 后空 ⇒ 前端拦「请输入计划内容」，服务端也只校验非空）；
     * `trigger_time` 空 ⇒ 写 JSON null（只按日期提醒）；`reminder_type='plan'`、
     * `priority='medium'`、`is_enabled=1` 是网页端固定值。
     */
    fun savePlan(id: String?, date: String, time: String?, title: String): String {
        val existing = id?.let { store.row("reminder", it)?.toRow() }
        val newIdValue = existing?.id ?: newId("rm")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", newIdValue)
        payload.put("pregnancy_id", payload.str("pregnancy_id") ?: pregnancyId())
        payload.put("title", title.trim())
        payload.put("trigger_date", date)
        payload.putNullable("trigger_time", time?.takeIf { it.isNotBlank() })
        payload.put("reminder_type", "plan")
        payload.put("priority", payload.str("priority") ?: "medium")
        payload.put("is_enabled", 1)
        // 编辑时保留完成态；新建按网页端默认「未完成」
        if (payload.isNull("is_completed")) payload.put("is_completed", 0)
        enqueueUpsert("reminder", newIdValue, payload, existing?.serverUpdatedAt)
        return newIdValue
    }

    fun deletePlan(id: String) = deleteReminder(id)

    // ---------------- 首页「提醒看板」（reminder 全类型） ----------------

    /**
     * 首页看板窗口：网页端 `GET /dashboard` 的 today_todos 是
     * `trigger_date` ∈ [今天, 今天+30 天] 且 `is_enabled=1` 的待办（`routes/dashboard.js:346`）。
     * 这里按同一口径从本地 reminder 表现算 —— 离线也能看板，联网后随 pull 更新。
     * 排序同网页端：日期升序，没填时间的排最后（`'99:99'`）。
     */
    fun remindersWithin(from: String, to: String): List<Row> =
        store.rows("reminder").filter { r ->
            val j = r.json
            val d = j.str("trigger_date")?.take(10)
            val enabled = if (j.has("is_enabled") && !j.isNull("is_enabled")) j.flag("is_enabled") else true
            d != null && d >= from && d <= to && enabled
        }.sortedWith(
            compareBy(
                { it.json.str("trigger_date")?.take(10) ?: "" },
                { it.json.str("trigger_time")?.take(5) ?: "99:99" },
            )
        ).map { it.toRow() }

    /**
     * 勾选 / 取消「已完成」。网页端首页点「完成」走 `PUT /reminders/:id { is_completed: 1 }`；
     * App 照协议走 outbox（带 base_updated_at），不直连 REST。
     * 只改这一列、其余字段原样回传，避免把本地还没同步的其他字段冲掉。
     */
    fun setReminderDone(id: String, done: Boolean) {
        val existing = store.row("reminder", id) ?: return
        val payload = JSONObject(existing.json.toString())
        payload.put("is_completed", if (done) 1 else 0)
        enqueueUpsert("reminder", id, payload, existing.serverUpdatedAt)
    }

    /**
     * 首页快捷添加提醒（网页端 `quickAddReminder()`，`DashboardView.vue:1107`）：
     * 与「计划」不同，这里**不带** `reminder_type='plan'`（服务端默认 `'custom'`），
     * `source_type='manual'`、`priority='medium'`、`is_enabled=1`。
     * 日期为空时网页端补今天；时间空则只按日期提醒（写 null，不是空串）。
     */
    fun addReminder(title: String, date: String, time: String?): String {
        val id = newId("rm")
        val payload = JSONObject().apply {
            put("id", id)
            put("pregnancy_id", pregnancyId())
            put("title", title.trim())
            put("trigger_date", date)
            putNullable("trigger_time", time?.takeIf { it.isNotBlank() })
            put("reminder_type", "custom")
            put("source_type", "manual")
            put("priority", "medium")
            put("is_enabled", 1)
            put("is_completed", 0)
        }
        enqueueUpsert("reminder", id, payload, null)
        return id
    }

    /** 看板条目就地编辑（标题 / 日期 / 时间）；其余字段（类型、优先级、完成态）原样保留 */
    fun updateReminder(id: String, title: String, date: String, time: String?) {
        val existing = store.row("reminder", id) ?: return
        val payload = JSONObject(existing.json.toString())
        payload.put("title", title.trim())
        payload.put("trigger_date", date)
        payload.putNullable("trigger_time", time?.takeIf { it.isNotBlank() })
        enqueueUpsert("reminder", id, payload, existing.serverUpdatedAt)
    }

    fun deleteReminder(id: String) {
        val existing = store.row("reminder", id) ?: return
        store.deleteRow("reminder", id)
        enqueueDelete("reminder", id, existing.serverUpdatedAt)
    }

    fun contractionSessions(date: String? = null): List<Row> =
        store.rows("contraction_session")
            .filter { date == null || it.json.str("session_date") == date }
            .sortedWith(compareByDescending<StoredRow> { it.json.str("session_date") ?: "" }
                .thenByDescending { it.json.str("start_time") ?: "" })
            .map { it.toRow() }

    fun contractions(sessionId: String): List<Row> =
        store.rows("contraction")
            .filter { it.json.str("session_id") == sessionId }
            .sortedBy { it.json.str("start_time") ?: "" }
            .map { it.toRow() }

    fun fetalSessions(date: String? = null): List<Row> =
        store.rows("fetal_movement_session")
            .filter { date == null || it.json.str("session_date") == date }
            .sortedWith(compareByDescending<StoredRow> { it.json.str("session_date") ?: "" }
                .thenByDescending { it.json.str("start_time") ?: "" })
            .map { it.toRow() }

    fun fetalKicks(sessionId: String): Int {
        val row = store.row("fetal_movement_session", sessionId) ?: return 0
        return row.json.intOrNull("total_count") ?: 0
    }

    /** 产检记录：协议里 prenatal_checkup 是 upsert 表，会随同步下来 */
    fun checkups(): List<Row> =
        store.rows("prenatal_checkup")
            .sortedByDescending { it.json.str("checkup_date") ?: "" }
            .map { it.toRow() }

    /** 自建产检项（用户自己在网页端加的检查项） */
    fun customCheckups(): List<Row> =
        store.rows("custom_checkup")
            .sortedByDescending { it.json.str("checkup_date") ?: "" }
            .map { it.toRow() }

    /**
     * 新建自定义产检（网页端「+ 添加自定义」，`POST /checkups/custom` 同字段）。
     * `custom_checkup` 是 upsert 同步表，所以照协议走 outbox —— 离线也能加，联网自动推。
     * `items` 在库里是一段 JSON 字符串（服务端 `Array.isArray` 时才 stringify，这里给字符串最稳）。
     */
    fun addCustomCheckup(name: String, items: List<String>, date: String, notes: String?): String {
        val id = newId("cst")
        val payload = JSONObject().apply {
            put("id", id)
            put("pregnancy_id", pregnancyId())
            put("name", name.trim())
            val cleaned = items.map { it.trim() }.filter { it.isNotEmpty() }
            put("items", if (cleaned.isEmpty()) null else JSONArray(cleaned).toString())
            put("checkup_date", date)
            putNullable("notes", notes?.trim()?.takeIf { it.isNotEmpty() })
            put("is_completed", 0)
        }
        enqueueUpsert("custom_checkup", id, payload, null)
        return id
    }

    /** 自定义产检的完成态：和网页端一样只落 `is_completed`，走 outbox（离线也能勾） */
    fun setCustomCheckupDone(id: String, done: Boolean) {
        val existing = store.row("custom_checkup", id) ?: return
        val payload = JSONObject(existing.json.toString())
        payload.put("is_completed", if (done) 1 else 0)
        enqueueUpsert("custom_checkup", id, payload, existing.serverUpdatedAt)
    }

    /** 改自定义产检的「计划日」（网页端这一栏对自定义项写的是 schedule_dates，改不到自己的日期；App 直接改本行） */
    fun updateCustomCheckupDate(id: String, date: String) {
        val existing = store.row("custom_checkup", id) ?: return
        val payload = JSONObject(existing.json.toString())
        payload.put("checkup_date", date)
        enqueueUpsert("custom_checkup", id, payload, existing.serverUpdatedAt)
    }

    /** 删除自定义产检（协议里的 delete op；服务端按 id 删并留删除痕迹，下次 pull 不会再回来） */
    fun deleteCustomCheckup(id: String) {
        val existing = store.row("custom_checkup", id) ?: return
        store.deleteRow("custom_checkup", id)
        enqueueDelete("custom_checkup", id, existing.serverUpdatedAt)
    }

    /**
     * 相册列表。行来自同步（`pregnancy_photo` 是 upsert 表），图片文件另走
     * `GET /photos/:id/thumbnail|file`（见 ApiClient / PhotoImages），不依赖 outbox。
     */
    fun photos(): List<Row> =
        store.rows("pregnancy_photo")
            .sortedByDescending { (it.json.str("created_at") ?: "") }
            .map { it.toRow() }

    /**
     * 服务端刚回写的整行（上传 / PUT / 设封面之后）直接落本地。
     *
     * 为什么不用 outbox：这几类写操作在服务端还会动文件、动「同孕期只留一张封面」，
     * 本地只需要**跟着服务端的结果**走；把服务端给的 `updated_at` 当本地版本，
     * 下次 pull 拿到同一条时就不会被当成本地未提交的改动。
     */
    fun applyServerPhoto(json: JSONObject) {
        val id = json.str("id") ?: return
        // 服务端的 updated_at 在 PATCH 后是 datetime('now')（秒级）；照抄它当本地版本，
        // 与 pull 下来的行一致，不会凭空造出一个「本地改过」的版本。
        store.upsertRow("pregnancy_photo", id, json.toString(), json.str("updated_at"))
        store.dropPendingOps("pregnancy_photo", id)
        store.bump()
    }

    /** 服务端确认删除后清本地行（连同可能存在的待推送 op，避免下次 pull 复活） */
    fun forgetPhoto(id: String) {
        store.deleteRow("pregnancy_photo", id)
        store.dropPendingOps("pregnancy_photo", id)
        store.bump()
    }

    /** 新建孕期照片时用的当前孕周（与服务端 / 网页端同一口径：按末次月经推算） */
    fun currentWeek(): Pair<Int, Int>? {
        val g = gestation()
        return if (g.known) g.weeks to g.days else null
    }

    fun pendingCount(): Int = store.pendingCount()

    fun failedCount(): Int = store.failedCount()

    fun conflictCount(): Int = store.conflictCount()

    fun conflicts(): List<ConflictRow> = store.conflicts()

    // ---------------- 清单（ChecklistView） ----------------

    /**
     * 清单条目全部来自同步表 `checklist_item`（2026-12-13 起在 `sync-tables.js` 的 upsert 白名单里，
     * 服务端 `checklist_item` 有 updated_at，能判版本）。排序口径 = 网页端 `ORDER BY sort_order`。
     */
    fun checklistItems(): List<Row> =
        store.rows("checklist_item")
            .sortedWith(compareBy({ it.json.intOrNull("sort_order") ?: 0 }, { it.json.str("created_at") ?: "" }))
            .map { it.toRow() }

    fun checklistItemsOf(checklistId: String): List<Row> =
        checklistItems().filter { it.data.str("checklist_id") == checklistId }

    /**
     * 清单容器（id / name / type）不在同步白名单里：`checklist` 表由服务端
     * `_ensureDefaultChecklists` 维护，客户端只能读 `GET /checklists`。
     * 所以缓存一份到 meta —— 断网时靠它给条目配上名字和图标，否则只剩一堆 checklist_id。
     */
    fun checklistMeta(): JSONArray? = jsonArrayOrNull(store.meta(META_CHECKLIST_META))

    fun saveChecklistMeta(containers: JSONArray) {
        store.setMeta(META_CHECKLIST_META, containers.toString())
    }

    /**
     * 把 `GET /checklists` 的整份结果（容器 + 条目）落本地。
     * 条目按**服务端给的 updated_at** 存，与 pull 下来的行完全一致 ——
     * 不能凭空造版本，否则下一次提交会被自己判成冲突。
     * 本地有未提交改动的条目跳过（同 pull 的规矩：别覆盖用户刚点的勾）。
     */
    fun applyServerChecklists(list: JSONArray) {
        val containers = JSONArray()
        // 每张清单这次服务端给了哪些条目：用于清掉本地已经不存在的（如「刷新默认清单」
        // 之后服务端是按模板重建的，条目 id 全变了）。不清理就会在本地短暂看到两份。
        val kept = HashMap<String, MutableSet<String>>()
        for (i in 0 until list.length()) {
            val cl = list.optJSONObject(i) ?: continue
            val id = cl.str("id") ?: continue
            containers.put(
                JSONObject().apply {
                    put("id", id)
                    put("name", cl.str("name") ?: "清单")
                    put("type", cl.str("type") ?: "")
                }
            )
            val keep = kept.getOrPut(id) { HashSet() }
            val items = cl.optJSONArray("items") ?: continue
            for (j in 0 until items.length()) {
                val item = items.optJSONObject(j) ?: continue
                val iid = item.str("id") ?: continue
                keep += iid
                if (store.hasPending("checklist_item", iid)) continue
                val ts = item.str("updated_at") ?: item.str("created_at")
                store.upsertRow("checklist_item", iid, item.toString(), ts)
            }
        }
        kept.forEach { (checklistId, keepIds) ->
            checklistItemsOf(checklistId).forEach { row ->
                if (row.id !in keepIds && !store.hasPending("checklist_item", row.id)) {
                    store.deleteRow("checklist_item", row.id)
                }
            }
        }
        saveChecklistMeta(containers)
        store.bump()
    }

    /** 勾选 / 取消。网页端 `checklistApi.updateItem(id, {is_checked})`，手机端走 outbox */
    fun setChecklistItemChecked(id: String, checked: Boolean) {
        val existing = store.row("checklist_item", id) ?: return
        val payload = JSONObject(existing.json.toString())
        payload.put("is_checked", if (checked) 1 else 0)
        enqueueUpsert("checklist_item", id, payload, existing.serverUpdatedAt)
    }

    /**
     * 加一条自定义物品。网页端 `POST /checklists/:id/items`：`is_custom = 1`、
     * `is_mandatory = 0`、`is_checked = 0`、`sort_order = MAX+1`、`category` 为空串表示不分类。
     * 这里同字段落本地再推（服务端 upsert 对新 id 是 INSERT，等价于那条 POST）。
     */
    fun addChecklistItem(checklistId: String, name: String, category: String?): String {
        val id = newId("ci")
        val nextOrder = (checklistItemsOf(checklistId).maxOfOrNull { it.data.intOrNull("sort_order") ?: 0 } ?: -1) + 1
        val payload = JSONObject().apply {
            put("id", id)
            put("checklist_id", checklistId)
            put("name", name.trim())
            put("description", JSONObject.NULL)
            put("category", category?.trim().orEmpty())
            put("is_checked", 0)
            put("is_custom", 1)
            put("is_mandatory", 0)
            put("sort_order", nextOrder)
        }
        enqueueUpsert("checklist_item", id, payload, null)
        return id
    }

    /** 删自定义物品。网页端只允许删 `is_custom = 1` 的条目，这里也不给删默认项的机会 */
    fun deleteChecklistItem(id: String) {
        val existing = store.row("checklist_item", id) ?: return
        store.deleteRow("checklist_item", id)
        enqueueDelete("checklist_item", id, existing.serverUpdatedAt)
    }

    // ---------------- 每日记录 ----------------

    fun saveDaily(date: String, fields: JSONObject) {
        val existing = daily(date)
        val pid = pregnancyId()
        val id = existing?.id ?: newId("dr")
        val merged = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        merged.put("id", id)
        merged.put("pregnancy_id", merged.optString("pregnancy_id").ifBlank { pid })
        merged.put("record_date", date)
        val keys = fields.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            merged.put(k, fields.get(k))
        }
        enqueueUpsert("daily_record", id, merged, existing?.serverUpdatedAt)
    }

    // ---------------- 日记 ----------------

    fun saveDiary(
        id: String?,
        entryDate: String,
        title: String,
        content: String,
        mood: Int?,
        gestationalWeek: Int?,
        imageUrls: List<String> = emptyList(),
    ): String {
        val existing = id?.let { store.row("diary_entry", it)?.toRow() }
        val newIdValue = existing?.id ?: newId("dy")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", newIdValue)
        payload.put("pregnancy_id", payload.optString("pregnancy_id").ifBlank { pregnancyId() })
        payload.put("entry_date", entryDate)
        payload.put("title", title.ifBlank { JSONObject.NULL })
        payload.put("content", content)
        payload.put("mood", mood ?: JSONObject.NULL)
        payload.put("gestational_week", gestationalWeek ?: JSONObject.NULL)
        // 服务端这一列是 JSON 文本（路由里 JSON.stringify，同步里按字符串落库）；
        // 传数组给 sql.js 会被当成非法绑定，所以在这里就序列化好。
        payload.put(
            "image_urls",
            if (imageUrls.isEmpty()) JSONObject.NULL else org.json.JSONArray(imageUrls).toString(),
        )
        enqueueUpsert("diary_entry", newIdValue, payload, existing?.serverUpdatedAt)
        return newIdValue
    }

    fun deleteDiary(id: String) {
        val existing = store.row("diary_entry", id) ?: return
        store.deleteRow("diary_entry", id)
        enqueueDelete("diary_entry", id, existing.serverUpdatedAt)
    }

    /**
     * 把正文与 `image_urls` 里的占位 `pj-pending://<placeholderId>` 换成服务端真地址（第 78 轮）。
     *
     * 断网写的日记里，插图只能先写占位；补传成功后由 `PendingDiaryImages.flush` 调这里回填，
     * 再进 outbox 推一次（`base` 用行上现有的 `server_updated_at`，所以不会把自己判成冲突）。
     * `url` 传 null = 用户「丢弃」了这张待上传的图：把占位所在的 `<img>` 整段摘掉，
     * 免得正文里留一个永远裂的图。
     *
     * @return 被改写的日记条数（0 表示这条日记还没保存，调用方应保留队列项）
     */
    fun replaceDiaryImagePlaceholder(placeholderId: String, url: String?): Int {
        if (placeholderId.isBlank()) return 0
        val token = PENDING_IMAGE_SCHEME + placeholderId
        var changed = 0
        for (stored in store.rows("diary_entry")) {
            val payload = runCatching { JSONObject(stored.json.toString()) }.getOrNull() ?: continue
            val content = payload.optString("content", "")
            val urlsRaw = payload.opt("image_urls")
            val urlsText = when (urlsRaw) {
                null, JSONObject.NULL -> ""
                is org.json.JSONArray -> urlsRaw.toString()
                else -> urlsRaw.toString()
            }
            if (!content.contains(token) && !urlsText.contains(token)) continue

            payload.put("content", stripPlaceholderTag(content, token, url))
            val arr = runCatching { org.json.JSONArray(urlsText) }.getOrNull()
            val newUrls = if (arr == null) {
                if (urlsText.contains(token)) (if (url == null) "" else urlsText.replace(token, url)) else urlsText
            } else {
                var matched = false
                org.json.JSONArray().apply {
                    for (i in 0 until arr.length()) {
                        val v = arr.optString(i)
                        when {
                            !v.contains(token) -> put(v)
                            url != null -> {
                                put(v.replace(token, url))
                                matched = true
                            }
                        }
                    }
                    // 保存时 image_urls 里刻意不带占位（服务端会拒），所以这里要把真地址补回去
                    if (url != null && !matched) put(url)
                }.toString()
            }.let { s ->
                // 原来没有 image_urls（null），但这次补传成功：至少要有一条真地址
                if (url != null && s.isBlank()) org.json.JSONArray().put(url).toString() else s
            }
            payload.put("image_urls", if (newUrls.isBlank()) JSONObject.NULL else newUrls)
            enqueueUpsert("diary_entry", stored.id, payload, stored.serverUpdatedAt)
            changed += 1
        }
        return changed
    }

    /** 占位 → 真地址；`url == null` 时连 `<img>` 标签一起删掉（正文里不留裂图）。 */
    private fun stripPlaceholderTag(content: String, token: String, url: String?): String {
        if (url != null) return content.replace(token, url)
        val tag = Regex(
            "<img[^>]*src\\s*=\\s*([\"'])" + Regex.escape(token) + "\\1[^>]*>",
            setOf(RegexOption.IGNORE_CASE),
        )
        return tag.replace(content, "").replace(token, "")
    }

    // ---------------- 宫缩 ----------------

    /**
     * 一次计时会话落成 1 条 session + N 条明细（都是 append 表：只追加，服务端不判版本）。
     * 时长/间隔单位是**秒**，与 `routes/contraction.js` 的汇总口径一致。
     */
    fun saveContractionSession(date: String, entries: List<CxEntry>) {
        if (entries.isEmpty()) return
        val pid = pregnancyId()
        val sessionId = newId("cs")
        val durations = entries.map { (it.endMs - it.startMs) / 1000.0 }
        val intervals = entries.mapIndexedNotNull { i, e ->
            if (i == 0) null else (e.startMs - entries[i - 1].endMs) / 1000.0
        }
        val session = JSONObject().apply {
            put("id", sessionId)
            put("pregnancy_id", pid)
            put("session_date", date)
            put("start_time", Dates.hms(entries.first().startMs))
            put("end_time", Dates.hms(entries.last().endMs))
            put("total_count", entries.size)
            put("avg_duration", round1(durations.average()))
            put("avg_interval", if (intervals.isEmpty()) JSONObject.NULL else round1(intervals.average()))
        }
        enqueueUpsert("contraction_session", sessionId, session, null)

        entries.forEachIndexed { i, e ->
            val row = JSONObject().apply {
                put("id", newId("cx"))
                put("session_id", sessionId)
                put("start_time", Dates.hms(e.startMs))
                put("end_time", Dates.hms(e.endMs))
                put("duration", round1(durations[i]))
                put("interval_from_prev", if (i == 0) JSONObject.NULL else round1(intervals[i - 1]))
            }
            enqueueUpsert("contraction", row.optString("id"), row, null)
        }
    }

    fun deleteContractionSession(sessionId: String) {
        store.deleteRow("contraction_session", sessionId)
        enqueueDelete("contraction_session", sessionId, null)
        contractions(sessionId).forEach {
            store.deleteRow("contraction", it.id)
            enqueueDelete("contraction", it.id, null)
        }
    }

    // ---------------- 胎动 ----------------

    fun saveFetalSession(date: String, startMs: Long, kicks: List<Long>) {
        if (kicks.isEmpty()) return
        val pid = pregnancyId()
        val sessionId = newId("fs")
        val endMs = kicks.last()
        val session = JSONObject().apply {
            put("id", sessionId)
            put("pregnancy_id", pid)
            put("session_date", date)
            put("start_time", Dates.hms(startMs))
            put("end_time", Dates.hms(endMs))
            put("total_count", kicks.size)
        }
        enqueueUpsert("fetal_movement_session", sessionId, session, null)

        kicks.forEach { ms ->
            val row = JSONObject().apply {
                put("id", newId("fm"))
                put("session_id", sessionId)
                put("timestamp", Dates.isoUtc(ms))
            }
            enqueueUpsert("fetal_movement", row.optString("id"), row, null)
        }
    }

    // ---------------- 用药打卡 ----------------

    /** 某天本地记过的打卡方案 id（离线打的卡、以及断网兜底时写下的那几条） */
    fun doseLocalTaken(date: String): Set<String> =
        store.rows("dose_checkin")
            .filter { it.json.str("date") == date }
            .mapNotNull { it.json.str("plan_id") }
            .toSet()

    /**
     * 本地这条打卡是不是「还没上传」的。
     * 只有状态为 `pending` 的 op 才能直接丢掉：已经 applied 的那条服务端有了，
     * 必须走 `DELETE /dose-checkins` 才撤得掉。
     */
    fun doseLocalPendingRow(planId: String, date: String): Pair<String, String>? {
        val row = store.rows("dose_checkin").firstOrNull {
            it.json.str("plan_id") == planId && it.json.str("date") == date
        } ?: return null
        val op = store.pendingOps(200).firstOrNull {
            it.table == "dose_checkin" && it.rowId == row.id && it.state == "pending"
        } ?: return null
        return row.id to op.opId
    }

    fun dropLocalDoseCheckin(rowId: String) {
        store.deleteRow("dose_checkin", rowId)
        store.dropPendingOps("dose_checkin", rowId)
    }

    /**
     * 断网时在本地打卡（正路是 [DoseToday.toggle]，直接打服务端）。
     * 仍然走 outbox 的 append insert：服务端按 `(plan_id, date)` 唯一去重，重发不会写重。
     * **不做 delete**：append 表没有 `updated_at`，delete op 会被服务端拒（这就是以前那条长期失败的提交）。
     */
    fun localDoseCheckin(planId: String, date: String) {
        if (doseCheckin(planId, date) != null) return
        val id = newId("dc")
        val payload = JSONObject().apply {
            put("id", id)
            put("pregnancy_id", pregnancyId())
            put("plan_id", planId)
            put("date", date)
            put("taken_at", Dates.nowServerTs())
        }
        enqueueUpsert("dose_checkin", id, payload, null)
    }

    // ---------------- 月子（产后 42 天） ----------------

    /**
     * 月子记录（`postpartum_record`）在同步白名单里是 upsert 表，所以新建 / 修改 / 删除
     * 全部走本地 + outbox（带 base_updated_at），离线照常能记；拉取由 SyncEngine 负责。
     * 倒计时用的分娩日期存在 `pregnancy.delivery_date`（也是一张 upsert 表），
     * 与网页端 `PUT /postpartum/profile` 写的是同一列，不在手机上另开「月子档案」。
     */
    fun postpartumRecords(limit: Int = 30): List<Row> =
        store.rows("postpartum_record")
            .sortedByDescending { it.json.str("record_date") ?: "" }
            .take(limit)
            .map { it.toRow() }

    fun postpartumRecord(date: String): Row? =
        store.rows("postpartum_record").firstOrNull { it.json.str("record_date") == date }?.toRow()

    /**
     * 覆盖某一天的月子记录（网页端 `PUT /postpartum/records/:date` 的语义：同一天再保存是覆盖）。
     * 校验口径照抄 `routes/postpartum.js`：不能写未来、不能早于分娩日、没填分娩日不许记；
     * 枚举 / 区间 / 500 字上限都在这里拦，界面只负责把错误文案显示出来。
     */
    fun savePostpartumRecord(date: String, fields: JSONObject) {
        if (!DATE_RE.matches(date)) throw IllegalArgumentException("记录日期不合法（应为 YYYY-MM-DD）")
        val today = Dates.todayStr()
        if (date > today) throw IllegalArgumentException("不能记录未来的日期")
        val p = pregnancy() ?: throw IllegalStateException("NAS 上还没有孕期数据，请先在网页端创建孕期")
        val delivery = p.data.str("delivery_date")
            ?: throw IllegalArgumentException("请先填写分娩日期，再记录月子")
        if (date < delivery) throw IllegalArgumentException("分娩（$delivery）之前的日期不记月子")

        val amount = fields.str("lochia_amount")
        if (amount != null && amount !in LOCHIA_AMOUNTS) {
            throw IllegalArgumentException("恶露量只能是 ${LOCHIA_AMOUNTS.joinToString("/")}")
        }
        val color = fields.str("lochia_color")
        if (color != null && color !in LOCHIA_COLORS) {
            throw IllegalArgumentException("恶露颜色只能是 ${LOCHIA_COLORS.joinToString("/")}")
        }
        val breast = fields.str("breast_condition")
        if (breast != null && breast !in BREAST_CONDITIONS) {
            throw IllegalArgumentException("乳房情况只能是 ${BREAST_CONDITIONS.joinToString("/")}")
        }
        val pain = fields.intOrNull("wound_pain") ?: 0
        if (pain < 0 || pain > 10) throw IllegalArgumentException("伤口疼痛应为 0–10 的整数")

        val temp = rounded(fields, "body_temperature", 30.0, 45.0, "体温应在 30–45 ℃ 之间")
        val weight = rounded(fields, "weight", 20.0, 300.0, "体重应在 20–300 kg 之间")
        val sleep = rounded(fields, "sleep_hours", 0.0, 24.0, "睡眠时长应在 0–24 小时之间")

        val mood = fields.intOrNull("mood")?.takeIf { it > 0 }
        if (mood != null && (mood < 1 || mood > 5)) throw IllegalArgumentException("心情应为 1–5 的整数")
        val note = fields.str("note")?.let {
            if (it.length > 500) throw IllegalArgumentException("备注最多 500 字")
            it
        }

        val existing = postpartumRecord(date)
        val id = existing?.id ?: newId("pp")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", id)
        payload.put("pregnancy_id", payload.optString("pregnancy_id").ifBlank { p.id })
        payload.put("record_date", date)
        payload.put("lochia_amount", amount ?: JSONObject.NULL)
        payload.put("lochia_color", color ?: JSONObject.NULL)
        payload.put("wound_pain", pain)
        payload.put("breast_condition", breast ?: JSONObject.NULL)
        payload.put("body_temperature", temp ?: JSONObject.NULL)
        payload.put("weight", weight ?: JSONObject.NULL)
        payload.put("sleep_hours", sleep ?: JSONObject.NULL)
        payload.put("mood", mood ?: JSONObject.NULL)
        payload.put("note", note ?: JSONObject.NULL)
        enqueueUpsert("postpartum_record", id, payload, existing?.serverUpdatedAt)
    }

    fun deletePostpartumRecord(date: String) {
        val existing = postpartumRecord(date) ?: throw IllegalArgumentException("该日期没有记录")
        store.deleteRow("postpartum_record", existing.id)
        enqueueDelete("postpartum_record", existing.id, existing.serverUpdatedAt)
    }

    /**
     * 分娩信息写在 pregnancy 上（同网页端 `PUT /postpartum/profile` 落的两列）。
     * 走同步行而不是 REST：离线也能改，且与其它 pregnancy 字段共用同一版本号判冲突。
     */
    fun saveDeliveryProfile(deliveryDate: String, deliveryType: String?) {
        if (!DATE_RE.matches(deliveryDate)) throw IllegalArgumentException("分娩日期不合法（应为 YYYY-MM-DD）")
        if (deliveryDate > Dates.todayStr()) throw IllegalArgumentException("分娩日期不能晚于今天")
        if (deliveryType != null && deliveryType !in DELIVERY_TYPES) {
            throw IllegalArgumentException("分娩方式只能是 ${DELIVERY_TYPES.joinToString("/")}")
        }
        val p = pregnancy() ?: throw IllegalStateException("NAS 上还没有孕期数据，请先在网页端创建孕期")
        val payload = JSONObject(p.data.toString())
        payload.put("id", p.id)
        payload.put("delivery_date", deliveryDate)
        payload.put("delivery_type", deliveryType ?: JSONObject.NULL)
        enqueueUpsert("pregnancy", p.id, payload, p.serverUpdatedAt)
    }

    // ---------------- 孕期管理（设置页「孕期管理 / 孕期切换」） ----------------

    /** 全部孕期档案，按 `created_at` 倒序（同网页端 `GET /pregnancies` 的排序） */
    fun pregnancies(): List<Row> =
        store.rows("pregnancy")
            .sortedByDescending { it.json.str("created_at") ?: "" }
            .map { it.toRow() }

    /**
     * 设置页「孕期管理」保存 —— 与网页端 `SettingsView.vue` 的 `savePregnancy()` 同一口径：
     * 只认当前模式的那一个日期 + 宝宝昵称，两个日期列由 App 自己按 **280 天** 派生
     * （`services/gestational-calculator.js`：`calculateDueDateFromLmp` = +280、
     * `calculateLmpFromDueDate` = −280）。
     *
     * 为什么不直接打 `PUT /pregnancies/:id`：pregnancy 是 upsert 表，走同步行才能离线改、
     * 与分娩信息（`saveDeliveryProfile`）共用同一个 `base_updated_at` 判冲突；而服务端的
     * 双向派生只写在 REST 路由里，`services/sync.js` 的 apply 是**原样写列** —— 只发
     * `last_period_date` 的话 NAS 上的 `due_date` 会停在旧值（LMP 改了、预产期没变，
     * 两端孕周从此对不上）。所以两列必须一起算好发过去。
     */
    fun savePregnancy(mode: String, date: String?, babyName: String?) {
        val d = date?.trim()?.takeIf { it.isNotBlank() }
        val name = babyName?.trim()?.takeIf { it.isNotBlank() }
        if (mode == "lmp" && d == null && name == null) throw IllegalArgumentException("请输入末次月经日期或宝宝昵称")
        if (mode == "direct" && d == null) throw IllegalArgumentException("请输入预产期日期")

        val existing = pregnancy()
        if (existing == null && d == null) throw IllegalArgumentException("请先填写末次月经日期或预产期，再创建孕期档案")
        val id = existing?.id ?: newId("preg")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", id)
        if (existing == null) payload.put("is_active", 1)

        if (d != null) {
            if (!DATE_RE.matches(d)) throw IllegalArgumentException("日期不合法（应为 YYYY-MM-DD）")
            val base = Dates.parseDate(d) ?: throw IllegalArgumentException("日期不合法（应为 YYYY-MM-DD）")
            if (mode == "lmp") {
                payload.put("last_period_date", d)
                payload.put("due_date", base.plusDays(280).format(Dates.DATE))
            } else {
                payload.put("due_date", d)
                payload.put("last_period_date", base.minusDays(280).format(Dates.DATE))
            }
        }
        payload.put("baby_name", name ?: JSONObject.NULL)
        enqueueUpsert("pregnancy", id, payload, existing?.serverUpdatedAt)
    }

    /**
     * 孕期切换 —— 网页端是一条 SQL 的 `PUT /pregnancies/:id/activate`（把其它行清零），
     * 同步协议没有这种批量语义，所以这里按行推：目标行 `is_active=1`，其它行 `0`，
     * 每行各带自己的 `base_updated_at`；并发改动照样进冲突页，不会被静默覆盖。
     */
    fun switchPregnancy(targetId: String) {
        val rows = pregnancies()
        if (rows.none { it.id == targetId }) throw IllegalArgumentException("孕期档案不存在")
        rows.forEach { r ->
            val want = if (r.id == targetId) 1 else 0
            if (r.data.intOrNull("is_active") != want) {
                val payload = JSONObject(r.data.toString())
                payload.put("id", r.id)
                payload.put("is_active", want)
                enqueueUpsert("pregnancy", r.id, payload, r.serverUpdatedAt)
            }
        }
    }

    /** 读数字字段并按服务端口径取一位小数；空 → null；越界抛与路由同一句文案 */
    private fun rounded(fields: JSONObject, key: String, min: Double, max: Double, message: String): Double? {
        if (!fields.has(key) || fields.isNull(key)) return null
        val raw = fields.optDouble(key, Double.NaN)
        if (raw.isNaN()) return null
        if (raw < min || raw > max) throw IllegalArgumentException(message)
        return round1(raw)
    }

    // ---------------- 内部 ----------------

    fun pregnancyId(): String =
        pregnancy()?.id ?: throw IllegalStateException("NAS 上还没有孕期数据，请先在网页端创建孕期")

    private fun enqueueUpsert(table: String, id: String, payload: JSONObject, base: String?) {
        val data = JSONObject(payload.toString())
        // 服务端这两个列由它自己定（SERVER_COLUMNS），回传只会被丢掉，不如不发
        data.remove("created_at")
        data.remove("updated_at")
        // data.id 必须与 op.id 一致，否则整条被拒
        data.put("id", id)

        store.upsertRow(table, id, payload.toString(), base)
        store.dropPendingOps(table, id)
        store.enqueue(
            OutboxOp(
                opId = UUID.randomUUID().toString(),
                table = table,
                rowId = id,
                op = "upsert",
                baseUpdatedAt = base,
                payload = data.toString(),
                state = "pending",
                error = null,
            )
        )
        onLocalWrite?.invoke()
    }

    private fun enqueueDelete(table: String, id: String, base: String?) {
        store.dropPendingOps(table, id)
        store.enqueue(
            OutboxOp(
                opId = UUID.randomUUID().toString(),
                table = table,
                rowId = id,
                op = "delete",
                baseUpdatedAt = base,
                payload = null,
                state = "pending",
                error = null,
            )
        )
        onLocalWrite?.invoke()
    }

    private fun StoredRow.toRow() = Row(id, json, serverUpdatedAt)

    /** 某天该不该服：全部约束都满足才算（没配置的约束视为通过） */
    private fun isPlanDueOn(d: JSONObject, date: LocalDate, week: Int?): Boolean {
        val enabled = if (d.has("is_enabled") && !d.isNull("is_enabled")) d.flag("is_enabled") else true
        if (!enabled) return false

        val ds = date.format(Dates.DATE)
        d.str("start_date")?.let { if (ds < it.take(10)) return false }
        d.str("end_date")?.let { if (ds > it.take(10)) return false }

        if (week != null) {
            d.intOrNull("start_week")?.let { if (week < it) return false }
            d.intOrNull("end_week")?.let { if (week > it) return false }
        }

        when (d.str("frequency") ?: "daily") {
            "weekdays" -> {
                // 空数组**不等于**不限制：勾了「每周指定」却一天没勾 = 没有该吃的日子
                val days = planWeekdays(d)
                if (days.isEmpty()) return false
                if (date.dayOfWeek.value !in days) return false
            }
            "interval2" -> {
                // 锚点优先级与服务端一致：start_date → created_at（UTC 换成本地日）→ 查询日
                val anchor = d.str("start_date")?.take(10)?.takeIf { it.isNotBlank() }
                    ?: localDateOfServerTs(d.str("created_at"))
                    ?: ds
                val anchorDate = Dates.parseDate(anchor)
                if (anchorDate != null && Math.abs(java.time.temporal.ChronoUnit.DAYS.between(anchorDate, date)) % 2 != 0L) {
                    return false
                }
            }
        }
        return true
    }

    /** SQLite 的 CURRENT_TIMESTAMP 是 UTC，判定用的是本地日期，必须换时区后再取日期 */
    private fun localDateOfServerTs(ts: String?): String? {
        val s = ts?.trim().orEmpty()
        if (s.isEmpty()) return null
        if (!SERVER_TS_RE.containsMatchIn(s)) return s.take(10).ifBlank { null }
        return runCatching {
            java.time.LocalDateTime.parse(s.replace(' ', 'T').take(19))
                .toInstant(java.time.ZoneOffset.UTC)
                .atZone(java.time.ZoneId.systemDefault())
                .toLocalDate()
                .format(Dates.DATE)
        }.getOrNull() ?: s.take(10)
    }

    private fun newId(prefix: String) = "$prefix-${UUID.randomUUID()}"

    private fun round1(v: Double): Double = Math.round(v * 10.0) / 10.0

    private companion object {
        /** 与服务端 routes/dose-plan.js 的 TIME_RE 同一份 */
        val TIME_RE = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
        val SERVER_TS_RE = Regex("^\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}")
        /** 与服务端 DATE_RE 同一份 */
        val DATE_RE = Regex("^\\d{4}-\\d{2}-\\d{2}$")
        /** 月子页的枚举全部照抄 routes/postpartum.js（字面一致才能同步回读） */
        val LOCHIA_AMOUNTS = listOf("少", "中", "多")
        val LOCHIA_COLORS = listOf("鲜红", "暗红", "褐色", "淡黄", "白色")
        val BREAST_CONDITIONS = listOf("正常", "胀痛", "皲裂", "红肿")
        val DELIVERY_TYPES = listOf("顺产", "剖宫产", "其他")
        /** 清单容器（id/name/type）缓存：`checklist` 表不在同步白名单里，只能从 REST 拿 */
        const val META_CHECKLIST_META = "checklist_meta"
    }
}

/** 库里数组列存的是 JSON 字符串；客户端代码里也可能传真数组，两种都认 */
internal fun jsonArrayOrNull(raw: String?): org.json.JSONArray? {
    if (raw.isNullOrBlank()) return null
    return runCatching { org.json.JSONArray(raw) }.getOrNull()
}