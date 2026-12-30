package com.xiaoke799.pregnancyjournal.data

import com.xiaoke799.pregnancyjournal.sync.Auditor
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
        // 孪生轮 T6（2026-12-23）：本地可能同时残留两条 `is_active=1` —— 切换 / 新建档案后，
        // 旧行的那一格只有在「服务端那次改动被 pull 下来」时才会变 0；在那之前
        // `firstOrNull` 拿到的是 `sync_row` 扫描序里插入更早的**旧档案**。清单页的
        // `POST /checklists/ensure-defaults`、每日记录、以及所有写入都拿它的 id 走，
        // 于是「在清单页勾了身份证」实际改的是旧档案那一份，重开 App 看当前档案仍是没勾
        // （T5 实拍：push 落到旧档案 9942be3c / d4de6ce9，服务端 updated_at=14:19:28，
        // 当前档案 3e7a8949 仍是 is_checked=0）。改为按 `server_updated_at` 取最新那条 ——
        // 也就是「服务端最后改过的那份档案」，与网页端 `GET /pregnancies` 里 active 的口径一致。
        val active = rows.filter { it.json.flag("is_active") }
            .maxByOrNull { it.serverUpdatedAt ?: "" }
        return (active ?: rows.maxByOrNull { it.serverUpdatedAt ?: "" })?.toRow()
    }

    fun gestation(today: LocalDate = Dates.today()): Gestation {
        val p = pregnancy() ?: return Gestation()
        return Dates.gestation(p.data.str("last_period_date"), p.data.str("due_date"), today)
    }

    /**
     * 只取「当前孕期档案」的行（第 96 轮修）。
     *
     * 本地这几张表是**所有档案共用**的：一次 pull 会把服务端全部孕期的行都下下来，
     * 同一天在 `daily_record` 里可能同时存在两份（产后档案 + 另一个孕期）。
     * `daily()` 原来只按 `record_date` 取第一条 —— 换过孕期之后记录页会显示**别的档案**的
     * 当天数据；更糟的是 `saveDaily()` 拿这条当 base，会把新值合并进**别的档案**的行里。
     * 网页端一直是 `GET /daily-records/:date?pregnancy_id=` 带档案查的，这里补上同一个口径。
     *
     * `pregnancy_id` 为空的老行（升级前本地造的）按「属于当前档案」处理，否则用户会突然看不到历史。
     */
    private fun scopedRows(table: String): List<StoredRow> {
        val pid = runCatching { pregnancyId() }.getOrNull()
        return store.rows(table).filter {
            val p = it.json.str("pregnancy_id")
            p.isNullOrBlank() || pid == null || p == pid
        }
    }

    fun daily(date: String): Row? =
        scopedRows("daily_record").firstOrNull { it.json.str("record_date") == date }?.toRow()

    fun recentDaily(days: Int = 30): List<Row> =
        scopedRows("daily_record")
            .sortedByDescending { it.json.str("record_date") ?: "" }
            .take(days)
            .map { it.toRow() }

    /**
     * 全孕期的每日记录，按日期升序。
     * 统计页要「一次取回、切时段本地过滤」（与网页端 StatsPanel 同一口径）：
     * 每切一次时段都重新查库会让曲线闪一下，而且「孕期增重」的基准要稳。
     */
    fun allDaily(): List<Row> =
        scopedRows("daily_record")
            .sortedBy { it.json.str("record_date") ?: "" }
            .map { it.toRow() }

    fun latestWeight(): Double? =
        scopedRows("daily_record")
            .sortedByDescending { it.json.str("record_date") ?: "" }
            .firstNotNullOfOrNull { it.json.num("weight") }

    /**
     * 日记列表。第 104 轮补上档案过滤：原来直接 `store.rows("diary_entry")`，
     * 而本地这张表是**所有孕期档案共用**的 —— 换过档案之后，日记页会把上一个档案的日记
     * 混在中间显示（实拍里就有一条 2026-09-26、属于旧档案的 `4热t`）。
     * 网页端列表是 `GET /diaries?pregnancy_id=<当前档案>`，这里补上同一个口径。
     */
    fun diaryList(): List<Row> =
        scopedRows("diary_entry")
            .sortedByDescending { (it.json.str("entry_date") ?: "") + (it.json.str("created_at") ?: "") }
            .map { it.toRow() }

    fun diary(id: String): Row? = store.row("diary_entry", id)?.toRow()

    /**
     * 第 109 轮修：`dose_plan` 与其它表一样是**所有孕期档案共用**的一张本地表
     * （一次 pull 会把服务端全部档案的方案都下下来）。原来这里直接 `store.rows`，
     * 于是「今日用药」「我的方案」会把别的档案的方案也画出来；而打卡
     * `POST /dose-checkins` 带的是**当前档案**的 `pregnancy_id` + 别人档案的 `plan_id`，
     * 服务端 `方案不存在` 直接拒，界面上勾一下又弹回去（实拍：0/3 打不动）。
     * 网页端一直是 `GET /dose-plans?pregnancy_id=` 带档案查的，这里补上同一个口径。
     */
    fun dosePlans(): List<Row> =
        scopedRows("dose_plan")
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
        scopedRows("dose_plan")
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
        perTime: Boolean? = null,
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
        require(times.size in 1..6 && times.size == reminderTimes.size) { "请设置 1 到 6 个不同的时间" }
        // 旧 NAS 不认识新列，按天新建仍省略字段。仅启停时沿用原模式。
        if (perTime == true) payload.put("checkin_mode", "per_time")
        if (perTime == false && payload.has("checkin_mode")) payload.put("checkin_mode", "daily")
        payload.put("reminder_times", org.json.JSONArray(times).toString())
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
        // 计划也归属孕期档案：本地表混着别的档案的计划时，记录页「计划」行会串味（第 96 轮同上）
        scopedRows("reminder")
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
        // 第 262 轮：三字段先过口径（计划也写 `reminder` 表，同一条路径）
        val cleanTitle = reminderTitle(title)
        val cleanDate = reminderDate(date)
        val cleanTime = reminderTime(time)
        val existing = id?.let { store.row("reminder", it)?.toRow() }
        val newIdValue = existing?.id ?: newId("rm")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", newIdValue)
        payload.put("pregnancy_id", payload.str("pregnancy_id") ?: pregnancyId())
        payload.put("title", cleanTitle)
        payload.put("trigger_date", cleanDate)
        payload.putNullable("trigger_time", cleanTime)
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
        val cleanTitle = reminderTitle(title)
        val cleanDate = reminderDate(date)
        val cleanTime = reminderTime(time)
        val id = newId("rm")
        val payload = JSONObject().apply {
            put("id", id)
            put("pregnancy_id", pregnancyId())
            put("title", cleanTitle)
            put("trigger_date", cleanDate)
            putNullable("trigger_time", cleanTime)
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
        val cleanTitle = reminderTitle(title)
        val cleanDate = reminderDate(date)
        val cleanTime = reminderTime(time)
        val payload = JSONObject(existing.json.toString())
        payload.put("title", cleanTitle)
        payload.put("trigger_date", cleanDate)
        payload.putNullable("trigger_time", cleanTime)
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

    /**
     * 自建产检项（用户自己在网页端加的检查项）
     *
     * ⚠️ 必须按当前档案过滤：网页端 `listCustom(pregnancyId)` 是
     * `GET /checkups/custom?pregnancy_id=…`，而本地 `custom_checkup` 表里存着
     * **所有档案**的行。第 133 轮实测：另两个档案的「自费加做检查 06/01」
     * 被画进了当前孕期的产检列表，还带着删除按钮 —— 会误删别人的数据。
     * 产检页与记录页日历都从这取，所以只在 Repository 这一处收口。
     */
    fun customCheckups(): List<Row> {
        val pid = pregnancy()?.id ?: return emptyList()
        return store.rows("custom_checkup")
            .filter { it.json.str("pregnancy_id") == pid }
            .sortedByDescending { it.json.str("checkup_date") ?: "" }
            .map { it.toRow() }
    }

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
    fun applyServerPhoto(json: JSONObject, force: Boolean = false) {
        val id = json.str("id") ?: return
        // 第 345 轮（真跑撞出来的缺口）：相册页每次进页都会 `GET /photos` 整表回写，
        // 走的就是这条路。它原来**无条件**用服务端快照盖本地、再 `dropPendingOps` ——
        // 于是「手机上刚改完描述、还没推到 NAS」时只要回到相册页（或联网后页面重载），
        // 本地改动就被服务端那份盖回去，op 也被删掉，留下 `dirty=1` 且没有 op 的幽灵行；
        // 而 `pregnancy_photo` 在 `ORPHAN_SKIP_TABLES` 里（第 321 轮为了防「空壳照片」故意跳过），
        // 幽灵行补建也不会管它 —— 改动就这么永远丢了（R345 实测：`r345off` 被 `note=""` 覆盖）。
        // pull 早就有这条守卫（`isLocallyDirty`：dirty / outbox / conflict 任一命中即跳过），
        // 这里照抄一份；只有「我们自己这笔写操作的服务端结果」（上传 / 设封面）才 force。
        if (!force && store.isLocallyDirty("pregnancy_photo", id)) return
        // 服务端的 updated_at 在 PATCH 后是 datetime('now')（秒级）；照抄它当本地版本，
        // 与 pull 下来的行一致，不会凭空造出一个「本地改过」的版本。
        store.upsertRow("pregnancy_photo", id, json.toString(), json.str("updated_at"))
        store.dropPendingOps("pregnancy_photo", id)
        store.bump()
    }

    /**
     * 第 345 轮：相册「编辑照片信息」（日期 / 分类 / 标签 / 描述）改走 outbox。
     *
     * 为什么改：此前这是全工程**唯一**还直连 REST 的日常写路径（`PUT /photos/:id`），断网保存
     * 只能把红字摆在弹窗里 —— 用户点了保存，却什么都没存住（L-587 / §5「断网写入可靠」）。
     * 而 `pregnancy_photo` 本来就是 upsert 同步表，服务端 `/sync/push` 对该表已存在的行执行
     * `UPDATE ... SET <这几个列>, updated_at = datetime('now')`，与 PUT 落的是同一批列。
     *
     * 为什么只发**改动的列**，不发整行：
     * ① 整行里带 `file_path / thumbnail_path`，服务端的路径守卫只认「相册/媒体目录内已存在的文件」
     *    （`services/sync.js` `_badPathColumn`），客户端自造或格式不同的路径会被整条拒收；
     * ② 这行若已被家人从网页端删掉，整行 upsert 会在服务端插回一条「有记录、点开空图」的壳
     *    （第 321 轮 ORPHAN_SKIP_TABLES 同一个理由）。
     * 局部列 + `base_updated_at` 同时避开这两点：行不存在 ⇒ 冲突，不插壳。
     */
    fun savePhotoMeta(id: String, patch: JSONObject) {
        val stored = store.row("pregnancy_photo", id) ?: return
        // 本地行 = 服务端那份 + 这次改的几列；密文由 upsertRow 的 sealRowPayload 负责落盘
        val payload = JSONObject(stored.json.toString())
        patch.keys().forEach { k -> payload.put(k, patch.get(k)) }
        // 相册日期在库里的真列是 `created_at`；`photo_date` 只是业务字段名（服务端 PUT 与
        // /sync/push 都把它映射到 created_at，纯日期 YYYY-MM-DD）。本地先按同一口径落进
        // created_at，卡片 / 「按月」分组 / 孕周提示当场就按新日期走，不用等 NAS 回来。
        patch.str("photo_date")?.takeIf { Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(it) }?.let {
            payload.put("created_at", it)
        }
        store.upsertRow("pregnancy_photo", id, payload.toString(), stored.serverUpdatedAt, localChange = true)
        store.dropPendingOps("pregnancy_photo", id)
        val data = JSONObject()
        patch.keys().forEach { k -> data.put(k, patch.get(k)) }
        // data.id 必须与 op.id 一致，否则整条被拒（validateOp 的契约）
        data.put("id", id)
        store.enqueue(
            OutboxOp(
                opId = UUID.randomUUID().toString(),
                table = "pregnancy_photo",
                rowId = id,
                op = "upsert",
                baseUpdatedAt = stored.serverUpdatedAt,
                payload = data.toString(),
                state = "pending",
                error = null,
            )
        )
        onLocalWrite?.invoke()
    }

    /**
     * 设封面之后把**同孕期其它照片**的 `is_cover` 就地归零（第 129 轮）。
     *
     * 服务端的互斥是写在 PATCH 里的（`UPDATE pregnancy_photo SET is_cover = 0
     * WHERE pregnancy_id = ? AND is_cover = 1 AND id != ?`，见 routes/photo.js），
     * 但它只回写「被点的那一行」。网页端 update 完立刻 `loadPhotos()` 整表重拉，所以看不到中间态；
     * 本地只落回写行时，另一张卡的「封面」角标会一直挂到下一次 pull —— 屏幕上同时出现两张封面
     * （实测：连续给两张设封面，两张都显示角标，重启同步后才恢复一张）。
     *
     * 这里照服务端的规则在本地补一刀，让 UI 立刻与 NAS 一致；不动 outbox —— 这是跟服务端走的
     * 结果，不是本地待提交的改动，`server_updated_at` 保持原值，下次 pull 不会误判成冲突。
     */
    fun clearOtherCovers(pregnancyId: String?, keepId: String) {
        if (pregnancyId.isNullOrBlank()) return
        var changed = false
        for (r in store.rows("pregnancy_photo")) {
            if (r.id == keepId) continue
            if (r.json.str("pregnancy_id") != pregnancyId) continue
            if (r.json.intOrNull("is_cover") != 1) continue
            r.json.put("is_cover", 0)
            store.upsertRow("pregnancy_photo", r.id, r.json.toString(), r.serverUpdatedAt)
            changed = true
        }
        if (changed) store.bump()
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

    /**
     * **某一天的孕周**（第 247 轮，对齐 `AlbumView.vue` 的 `gestationalWeekOn`）。
     *
     * 为什么不能复用 [currentWeek]：补传 20 周时拍的旧照片，用「今天的孕周」会记成 28 周，
     * 而服务端 `POST /photos` 是把 `gestational_week` **原样入库**的 —— 库里的孕周与照片日期
     * 从此自相矛盾（卡片按孕周分组、导出 PDF 都跟着错）。
     *
     * 口径与网页端逐字一致：
     *  - 基准日 = `last_period_date`，缺失时用 `due_date − 280 天` 反推（只有预产期也能记孕周）；
     *  - 早于基准日（LMP 还没到）→ null，**不记**孕周（不写 0，0 会被服务端 `|| null` 吞掉，
     *    也会让「孕 0 周」出现在分组里）；
     *  - 基准日缺 / 日期非法 → null。
     */
    fun weekOn(dateStr: String?): Pair<Int, Int>? {
        val d = dateStr?.trim()?.takeIf { it.isNotBlank() }?.let { Dates.parseDate(it) } ?: return null
        val p = pregnancy() ?: return null
        val lmp = Dates.parseDate(p.data.str("last_period_date"))
        val due = Dates.parseDate(p.data.str("due_date"))
        if (lmp == null && due == null) return null
        val base = lmp ?: due!!.minusDays(280)
        val total = java.time.temporal.ChronoUnit.DAYS.between(base, d).toInt()
        if (total < 0) return null
        return (total / 7) to (total % 7)
    }

    /** 日期→孕周提示文案（对齐 `weekHintFor`）：上传/编辑框里日期下面那行 */
    fun weekHintOn(dateStr: String?): String {
        val d = dateStr?.trim()?.takeIf { it.isNotBlank() }?.let { Dates.parseDate(it) } ?: return "日期不合法，不记录孕周"
        val p = pregnancy()
        val lmp = p?.data?.str("last_period_date")?.let { Dates.parseDate(it) }
        val due = p?.data?.str("due_date")?.let { Dates.parseDate(it) }
        if (lmp == null && due == null) return "档案缺末次月经或预产期，不记录孕周"
        val base = lmp ?: due!!.minusDays(280)
        val total = java.time.temporal.ChronoUnit.DAYS.between(base, d).toInt()
        if (total < 0) return "早于末次月经，不记录孕周"
        return "约孕 ${total / 7} 周" + if (total % 7 != 0) " ${total % 7} 天" else ""
    }

    fun pendingCount(): Int = store.pendingCount()

    fun failedCount(): Int = store.failedCount()

    fun conflictCount(): Int = store.conflictCount()

    fun conflicts(): List<ConflictRow> = store.conflicts()

    /** 被服务器明确拒收、留在队列里等用户处理的 op（第 86 轮：原来只有一个「失败 N 条」的数字） */
    fun failedOps(limit: Int = 20): List<FailedOp> = store.failedOps(limit)

    fun discardFailedOp(opId: String) = store.discardOp(opId)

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
                // 第 246 轮：与 pull 同一口径（dirty / outbox / conflict 任一 → 不覆盖）
                if (store.isLocallyDirty("checklist_item", iid)) continue
                val ts = item.str("updated_at") ?: item.str("created_at")
                store.upsertRow("checklist_item", iid, item.toString(), ts)
            }
        }
        kept.forEach { (checklistId, keepIds) ->
            checklistItemsOf(checklistId).forEach { row ->
                if (row.id !in keepIds && !store.isLocallyDirty("checklist_item", row.id)) {
                    store.deleteRow("checklist_item", row.id)
                }
            }
        }
        // 第 125 轮：这段「整张清单不在返回结果里就清掉它的条目」**取消**了。
        //
        // 当初（第 100 轮）是为了清「换过服务器之后留下的上一台服务器的条目」。但实测这台机器上
        // 被它删掉的 89 条属于**同一台 NAS 上的另一份孕期档案**（预产期 2026-10-08 那次的三张清单）：
        // 那不是脏数据，是真实数据。删掉之后本地 89 / NAS 178，「数据对账」里那 89 条
        // 永远挂在「只在 NAS」上；用户点「把游标退下来」能把它们拉回来，可一进「清单」页又被这段删掉，
        // 拉与删来回打转（第 125 轮实测复现）。所以：本地保留全部清单条目，页面只显示当前档案的那几张
        // （页面本来就按 `checklistMeta()` 里的容器渲染）。真要清理只在服务端删了清单时由 pull 的
        // `deletions` 带走 —— 那才是「这张清单真的没了」的唯一可靠信号。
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
        // 第 409 轮：用户写的刷新不被同步轮的批处理折叠住（L-710）
        store.bumpUserWrite()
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
     *
     * 时间一律走 [ServerClock.hms]：这两条路径**只在断网时**走得到，写进去的是墙钟字符串，
     * 必须换算成 NAS 的墙钟，否则网页端看到的时间会整差一个时区（第 143 轮）。
     *
     * 🔴 [date] 必须是**本次会话第一下所在的那一天**（调用方按 `entries.first().startMs` 算），
     * 不是「点结束那一刻的今天」。网页端建会话时由服务端 `config.localToday(now)` 定日期，
     * 即「点开始」那天；跨零点的一次计时（23:59 开始、00:00 结束）如果按结束时刻取日期，
     * 整条会话就被挪到次日 —— 起始日网页端看不到，次日的 `daily_record` 反而多出次数
     * （服务端 `syncContraction` 与 `getDailyRepresentative` 全按 `session_date` 归日）。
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
            put("start_time", ServerClock.hms(store, entries.first().startMs))
            put("end_time", ServerClock.hms(store, entries.last().endMs))
            put("total_count", entries.size)
            put("avg_duration", round1(durations.average()))
            put("avg_interval", if (intervals.isEmpty()) JSONObject.NULL else round1(intervals.average()))
        }
        enqueueUpsert("contraction_session", sessionId, session, null)

        entries.forEachIndexed { i, e ->
            val row = JSONObject().apply {
                put("id", newId("cx"))
                put("session_id", sessionId)
                put("start_time", ServerClock.hms(store, e.startMs))
                put("end_time", ServerClock.hms(store, e.endMs))
                put("duration", round1(durations[i]))
                put("interval_from_prev", if (i == 0) JSONObject.NULL else round1(intervals[i - 1]))
            }
            enqueueUpsert("contraction", row.optString("id"), row, null)
        }
    }

    /**
     * 手动补记**指定日期**（第 195 轮）。
     *
     * 与 [saveContractionSession] 的区别：那条从「第一下的绝对毫秒」推日期与时刻，
     * 只能用在「刚刚发生」的记录上；补记历史日子时毫秒只能按设备今天算，会落到错误的一天
     * （这点第 193 轮在计时页用手工毫秒绕过去了，代价是断网就写不了）。
     * 这里直接吃**日期 + 两个 `HH:mm:ss`**：都是 NAS 墙钟口径，与网页端 `handleSaveManual`
     * 发给服务端的字段一致，所以联网与否走同一份 payload。
     *
     * 为什么连在线也走 outbox：先 `POST /contractions/sessions` 建会话、再追加明细，
     * 第二步一旦失败就会在 NAS 上留一条 `total_count 0` 的空会话（没有接口能删），
     * 与其补一套「失败回滚」，不如把「建会话 + 写明细」一起交给同步层（服务端 push 后
     * 自会 `rollup`）。
     *
     * 跨零点的补记（`end < start`）：`end_time` 原样保留、`duration` 按 `end + 24h - start` 算，
     * 与服务端 `sessionSpanSeconds` 的口径一致。
     */
    fun saveContractionManual(date: String, startHms: String, endHms: String): Boolean {
        val pid = pregnancyId()
        if (pid.isBlank()) return false
        val a = hmsSeconds(startHms) ?: return false
        var b = hmsSeconds(endHms) ?: return false
        if (b <= a) b += 24 * 3600
        val sec = b - a
        if (sec <= 0) return false

        val sessionId = newId("cs")
        val session = JSONObject().apply {
            put("id", sessionId)
            put("pregnancy_id", pid)
            put("session_date", date)
            put("start_time", startHms)
            put("end_time", endHms)
            put("total_count", 1)
            put("avg_duration", round1(sec.toDouble()))
            put("avg_interval", JSONObject.NULL)
        }
        enqueueUpsert("contraction_session", sessionId, session, null)

        val row = JSONObject().apply {
            put("id", newId("cx"))
            put("session_id", sessionId)
            put("start_time", startHms)
            put("end_time", endHms)
            put("duration", round1(sec.toDouble()))
            put("interval_from_prev", JSONObject.NULL)
        }
        enqueueUpsert("contraction", row.optString("id"), row, null)
        return true
    }

    /** `HH:mm:ss`（或 `HH:mm`）→ 当天秒数；格式不合法返回 null */
    private fun hmsSeconds(hms: String?): Int? {
        val parts = hms?.trim()?.split(":") ?: return null
        if (parts.size < 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        val s = parts.getOrNull(2)?.toIntOrNull() ?: 0
        if (h !in 0..23 || m !in 0..59 || s !in 0..59) return null
        return h * 3600 + m * 60 + s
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

    /**
     * 胎动会话：1 条 session + N 条明细。
     *
     * `start_time` / `end_time` 走 [ServerClock.hms]（NAS 墙钟）；
     * 明细的 `timestamp` 仍是**绝对时刻**（ISO UTC），两种写法各司其职：
     * 前者给人看、给会话列表排序，后者给统计与判读用，互相不受时区影响。
     */
    fun saveFetalSession(date: String, startMs: Long, kicks: List<Long>) {
        if (kicks.isEmpty()) return
        val pid = pregnancyId()
        val sessionId = newId("fs")
        val endMs = kicks.last()
        val session = JSONObject().apply {
            put("id", sessionId)
            put("pregnancy_id", pid)
            put("session_date", date)
            put("start_time", ServerClock.hms(store, startMs))
            put("end_time", ServerClock.hms(store, endMs))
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
            // 第 185 轮：服务端 POST /dose-checkins 用 CURRENT_TIMESTAMP 写 UTC，
            // 离线补传这条 push 时原样落库，也必须写 UTC，否则两端同一行差一个时区
            put("taken_at", Dates.nowUtcTs())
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
    /**
     * 第 110 轮修：`postpartum_record` 和 `daily_record` / `diary_entry` / `dose_plan` 一样
     * 是**所有孕期档案共用**的一张本地表（一次 pull 会把服务端全部档案的月子记录都下下来）。
     * 原来这里直接 `store.rows`，于是月子页「最近 7 条」把别的档案的记录也画了出来
     * （实拍里那条 2026-12-14 属于 698ba9f4…，当前档案是 76ef6d8f…）。
     * 更糟的是下单日读取被 `savePostpartumRecord` 当 base 用 —— 编辑同一天会把**别的档案**的行改掉。
     * 网页端一直是 `GET /postpartum/records?pregnancy_id=` 带档案查的，这里补上同一个口径。
     */
    fun postpartumRecords(limit: Int = 30): List<Row> =
        scopedRows("postpartum_record")
            .sortedByDescending { it.json.str("record_date") ?: "" }
            .take(limit)
            .map { it.toRow() }

    fun postpartumRecord(date: String): Row? =
        scopedRows("postpartum_record").firstOrNull { it.json.str("record_date") == date }?.toRow()

    /**
     * 覆盖某一天的月子记录（网页端 `PUT /postpartum/records/:date` 的语义：同一天再保存是覆盖）。
     * 校验口径照抄 `routes/postpartum.js`：不能写未来、不能早于分娩日、没填分娩日不许记；
     * 枚举 / 区间 / 500 字上限都在这里拦，界面只负责把错误文案显示出来。
     */
    fun savePostpartumRecord(date: String, fields: JSONObject) {
        // 第 255 轮（上游 686513a / P3-116）：日期必须是**真实存在**的日历日。
        // 旧实现只过 `DATE_RE`，`2026-02-30` 这种格式对、日子不存在的值能一路写进本地库
        // （服务端 `config.isValidDate()` 会拒，于是手机多一条永远推不上去的 failed op）。
        if (!DATE_RE.matches(date) || Dates.strictDay(date) == null) {
            throw IllegalArgumentException("记录日期不合法（应为 YYYY-MM-DD）")
        }
        val today = Dates.todayStr()
        if (date > today) throw IllegalArgumentException("不能记录未来的日期")
        val p = pregnancy() ?: throw IllegalStateException("NAS 上还没有孕期数据，请先在网页端创建孕期")
        val delivery = p.data.str("delivery_date")
            ?: throw IllegalArgumentException("请先填写分娩日期，再记录月子")
        // 分娩日期本身坏了（别的端 / 手工改库写进来的）就别再往下算：服务端同样拒写，
        // 手机这边先拦住，用户拿到的是「去改分娩信息」而不是一条推不上去的改动。
        if (Dates.strictDay(delivery) == null) {
            throw IllegalArgumentException("分娩日期数据异常，请先重新填写分娩信息")
        }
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
        // 第 248 轮：疼痛「没记」与「0 分」必须分开（上游 a9b5d66 同一口径）。
        // 以前这里 `?: 0` 再原样写库，只填一句备注的一天也会在 NAS 上多出「疼痛 0/10」，
        // 概览的 chips 和网页端的疼痛统计都分不清「不痛」与「没记」。
        // 第 255 轮：取整数也走严格解析 —— `optDouble` 会把 "3e1" 变成 3、true 变成 1，
        // 这类隐式转换服务端 parseStrictNumber 已经拒了，客户端不能先把它「洗」成合法整数。
        val pain = strictInt(fields, "wound_pain", "伤口疼痛")
        if (pain != null && (pain < 0 || pain > 10)) throw IllegalArgumentException("伤口疼痛应为 0–10 的整数")

        val temp = rounded(fields, "body_temperature", 30.0, 45.0, "体温", "体温应在 30–45 ℃ 之间")
        val weight = rounded(fields, "weight", 20.0, 300.0, "体重", "体重应在 20–300 kg 之间")
        val sleep = rounded(fields, "sleep_hours", 0.0, 24.0, "睡眠时长", "睡眠时长应在 0–24 小时之间")

        val mood = strictInt(fields, "mood", "心情")?.takeIf { it > 0 }
        if (mood != null && (mood < 1 || mood > 5)) throw IllegalArgumentException("心情应为 1–5 的整数")
        val note = fields.str("note")?.let {
            if (it.length > 500) throw IllegalArgumentException("备注最多 500 字")
            it
        }

        val existing = postpartumRecord(date)
        // 幽灵行闸门（上游同一条）：全空的新对象不许插一条全 NULL 的记录 ——
        // 列表里多出一个打不开的日期，倒计时里也算不出天数。已有记录的空 patch 仍是 no-op
        // （各字段取到 null 就写 null 的语义没变，只是不新增行）。
        if (existing == null && listOf(
                amount, color, pain, breast, temp, weight, sleep, mood, note,
            ).all { it == null }
        ) {
            throw IllegalArgumentException("请至少填写一项恢复记录")
        }

        val id = existing?.id ?: newId("pp")
        val payload = existing?.let { JSONObject(it.data.toString()) } ?: JSONObject()
        payload.put("id", id)
        payload.put("pregnancy_id", payload.optString("pregnancy_id").ifBlank { p.id })
        payload.put("record_date", date)
        payload.put("lochia_amount", amount ?: JSONObject.NULL)
        payload.put("lochia_color", color ?: JSONObject.NULL)
        payload.put("wound_pain", pain ?: JSONObject.NULL)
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
        // 第 255 轮（上游 686513a）：日期要是真实日历日，且不能早于合法末次月经 ——
        // 后端 `PUT /postpartum/profile` 两条都拒；以前只有 `DATE_RE`，`2026-02-30` 能存进去，
        // 之后倒计时算不出天数，整页停在「产后第 0 天」，看起来像功能坏了。
        if (!DATE_RE.matches(deliveryDate) || Dates.strictDay(deliveryDate) == null) {
            throw IllegalArgumentException("分娩日期不合法（应为 YYYY-MM-DD）")
        }
        if (deliveryDate > Dates.todayStr()) throw IllegalArgumentException("分娩日期不能晚于今天")
        if (deliveryType != null && deliveryType !in DELIVERY_TYPES) {
            throw IllegalArgumentException("分娩方式只能是 ${DELIVERY_TYPES.joinToString("/")}")
        }
        val p = pregnancy() ?: throw IllegalStateException("NAS 上还没有孕期数据，请先在网页端创建孕期")
        // 分娩不可能早于末次月经：LMP 合法时挡掉这种明显矛盾，避免倒计时变成几百天。
        val lmp = p.data.str("last_period_date")
        if (lmp != null && Dates.strictDay(lmp) != null && deliveryDate < lmp) {
            throw IllegalArgumentException("分娩日期不能早于末次月经日期（$lmp）")
        }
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
    /**
     * 小数校验 + 保留一位（体温 / 体重 / 睡眠）。
     *
     * 第 255 轮：解析改走 [Clinical.strictNumber]，与 `routes/postpartum.js` 的
     * `parseStrictNumber()` 同一口径 —— 只认有限 number 或纯十进制字符串。
     * 旧实现 `optDouble` 会把 `"1e1"` 当 10、把 `"abc"` 当 NaN 静默丢成 null：
     * 前者是把用户没写的科学计数法「洗」成合法值，后者是默默吞掉输入还说保存成功。
     */
    private fun rounded(fields: JSONObject, key: String, min: Double, max: Double, label: String, message: String): Double? {
        if (!fields.has(key) || fields.isNull(key)) return null
        val raw = fields.opt(key)
        val n = Clinical.strictNumber(raw) ?: throw IllegalArgumentException("${label}只能填数字")
        if (n < min || n > max) throw IllegalArgumentException(message)
        return round1(n)
    }

    /** 整数严格解析：`true` / `[3]` / `"3e1"` 都不算整数（服务端 parseStrictNumber 同口径） */
    private fun strictInt(fields: JSONObject, key: String, label: String): Int? {
        if (!fields.has(key) || fields.isNull(key)) return null
        val n = Clinical.strictNumber(fields.opt(key)) ?: throw IllegalArgumentException("${label}应为整数")
        if (n != Math.floor(n)) throw IllegalArgumentException("${label}应为整数")
        return n.toInt()
    }

    // ---------------- 内部 ----------------

    fun pregnancyId(): String =
        pregnancy()?.id ?: throw IllegalStateException("NAS 上还没有孕期数据，请先在网页端创建孕期")

    /**
     * 把「只在手机」的行重新排进 outbox（第 121 轮，设置页「数据对账」的补推）。
     *
     * `base` 传 null 是**故意的**：这些 id 在 NAS 上查不到，只有 base 为空时 `services/sync.js`
     * 才走「行不存在 + base 空 ⇒ create」那条分支。反过来，万一这条其实还在 NAS 上
     * （巡检之后又被别人建回来了、或快照那一页没取全），base=null 会走冲突分支落进
     * `sync_conflict`，由用户在冲突页选版本 —— 不会静默覆盖服务端那一版。
     *
     * 返回值是真正排进队列的条数（表不支持 / 行已不在本地都会跳过）。
     */
    fun requeueLocalOnly(table: String, ids: List<String>): Int {
        if (table !in Auditor.REPUSHABLE) return 0
        var n = 0
        for (id in ids) {
            val row = store.row(table, id) ?: continue
            enqueueUpsert(table, id, row.json, null)
            n++
        }
        return n
    }

    /**
     * 把「本地改过但没排队」的行按**本地记的基准版本**重新排进 outbox（第 121 轮对账卡）。
     *
     * 与 [requeueLocalOnly] 的区别就在 base：那边传 null（行在 NAS 上不存在，让服务端 create），
     * 这边传 `serverUpdatedAt`（本地这份改动是基于哪一版改的）。基准比服务端旧，服务端就会
     * 按正常规则把它判成冲突、写进 `sync_conflict`，由用户在冲突页选 —— 不静默覆盖别人改的版本。
     */
    fun requeueStale(table: String, ids: List<String>): Int {
        if (table !in Auditor.REPUSHABLE) return 0
        var n = 0
        for (id in ids) {
            val row = store.row(table, id) ?: continue
            enqueueUpsert(table, id, row.json, row.serverUpdatedAt)
            n++
        }
        return n
    }

    /**
     * 把「只是本机版本号旧了」的行就地改回 NAS 的版本号（第 142 轮对账卡）。
     *
     * 和 [requeueStale] 的区别：那边是**内容真不同**，必须推上去让人选版本；
     * 这边内容逐字段比下来一模一样，唯一的问题是本地的 `server_updated_at` 落后 ——
     * 推上去只会让服务端判成冲突、给用户看两份完全一样的版本。所以只改本地这一列：
     * 不动 payload、不产生 op、不惊动同步。
     *
     * 为什么值得单独做：`enqueueUpsert` 用 `serverUpdatedAt` 当 `base_updated_at`，
     * 版本号旧了，**下一次正常编辑**就会变成假冲突（第 121 轮实测过一次）。
     *
     * @param pairs 表名 → （行 id to NAS 上的 updated_at）
     * @return 实际改到的行数
     */
    fun adoptServerStamps(table: String, pairs: List<Pair<String, String>>): Int {
        var n = 0
        for ((id, ts) in pairs) {
            if (ts.isBlank()) continue
            n += store.setServerUpdatedAt(table, id, ts)
        }
        return n
    }

    /**
     * 把一条「本地挂在 NAS 上已不存在的孕期档案」的行**改挂到当前档案**，再以 `base = null` 重新入队
     * （第 122 轮）。服务端那边这条 id 不存在，所以这是一次正常的 create。
     *
     * 为什么不是「丢掉」：这类行的数据是真的（那篇日记写了内容），丢掉就没了；改挂只改
     * `pregnancy_id` 一列，内容一个字不动。第 121 轮实测踩到的 FK 拒收就是这个成因 ——
     * 本地幽灵档案 `83dffc6d…` 在 NAS 上不存在，push 上去外键直接失败。
     *
     * @return 是否排进了队列（行已不在本地就返回 false）
     */
    fun rehomeFailedOp(table: String, rowId: String): Boolean {
        val row = store.row(table, rowId) ?: return false
        val payload = JSONObject(row.json.toString())
        payload.put("pregnancy_id", pregnancyId())
        store.dropOpsFor(table, rowId)
        enqueueUpsert(table, rowId, payload, null)
        return true
    }

    /** 批量改挂的结果（第 123 轮）。 */
    data class RehomeReport(
        /** 真改挂并排进队列的条数 */
        val rehomed: Int,
        /** 因为「当前档案同一天/同一名称已经有记录」而跳过的条数（搬过去就是两条，交给人决定） */
        val skippedDuplicate: Int,
        /** 逐条说明，给界面直接列出来（「每日记录 2026-12-17」） */
        val notes: List<String>,
    )

    /**
     * 把挂在**幽灵档案**（NAS 上已不存在的 `pregnancy_id`）上的行批量改挂到当前档案（第 123 轮）。
     *
     * 为什么需要批量：[rehomeFailedOp] 是「被拒收之后」的补救，得先让 push 撞一次
     * `FOREIGN KEY constraint failed` 才看得到入口。可幽灵档案的行不只有一条 —— 实测本机
     * 11 行（5 条产检 / 5 条日报 / 1 个用药方案）全挂在 `83dffc6d…` / `bdfb7c0f…` 上，
     * 逐条触发一遍拒收再逐条点，等于让用户拿错误提示当清单用。
     *
     * 为什么**不删**：这些行的内容是真实的，只是档案 id 失效了。改挂只动 `pregnancy_id` 一列，
     * 其余字段原样，服务端那边 id 不存在 ⇒ `base = null` 走正常 create。
     *
     * 为什么要预检「同一天已有」：`daily_record` 在服务端**没有** `(pregnancy_id, record_date)`
     * 唯一索引，搬过去不会报错，但记录页一天只显示一行，等于多出一条谁也看不见的影子行。
     * 所以键撞了就跳过并列出来，让人自己决定要不要合并 —— 批量操作不该替人做这种决定。
     */
    fun rehomeGhostRows(validPregnancyIds: Set<String>): RehomeReport {
        val current = pregnancyId()
        val notes = ArrayList<String>()
        var rehomed = 0
        var skippedDup = 0

        // 先把「当前档案已有行」的业务键收齐，整批只收一次：批内新增的行不该挡住批内后一条
        // （同一天多台产检本来就是合法的，比如 09-25 那天四条不同类型的检查）。
        val existing = HashMap<String, MutableSet<String>>()
        for (table in GHOST_REHOME_TABLES) {
            val keys = HashSet<String>()
            for (row in store.rows(table)) {
                if (row.json.optString("pregnancy_id") != current) continue
                ghostKey(table, row.json)?.let { keys += it }
            }
            existing[table] = keys
        }

        for (table in GHOST_REHOME_TABLES) {
            for (row in store.rows(table)) {
                val j = row.json
                val pid = j.optString("pregnancy_id")
                if (pid.isBlank() || pid == current || pid in validPregnancyIds) continue
                val key = ghostKey(table, j)
                if (key != null && existing[table]?.contains(key) == true) {
                    skippedDup++
                    notes += "${tableLabel(table)} ${ghostCaption(table, j)}"
                    continue
                }
                val payload = JSONObject(j.toString())
                payload.put("pregnancy_id", current)
                store.dropOpsFor(table, row.id)
                enqueueUpsert(table, row.id, payload, null)
                if (key != null) existing[table]?.add(key)
                rehomed++
            }
        }
        return RehomeReport(rehomed = rehomed, skippedDuplicate = skippedDup, notes = notes)
    }

    /**
     * 一条「同一天/同一名称撞车」的幽灵行（第 124 轮）。
     *
     * 第 123 轮的批量改挂遇到撞键就跳过 —— 因为直接搬过去会变成两条谁也看不见的影子行
     * （`daily_record` 服务端没有日期唯一索引，记录页一天只画一行）。跳过的这批需要人来定：
     * 把内容并进现有那条，还是把多余的这条丢掉。
     */
    data class DuplicateGhost(
        val table: String,
        val tableLabel: String,
        val ghostId: String,
        val targetId: String,
        /** 「每日记录 2026-12-16」 */
        val caption: String,
        /** 幽灵这条的非空字段摘要 */
        val ghostText: String,
        /** 现有这条的非空字段摘要 */
        val targetText: String,
    )

    /**
     * 列出所有「挂在幽灵档案上、且当前档案同一天/同名已有记录」的本地行，并带上它要合并进的那条 target。
     * 键口径与 [rehomeGhostRows] 完全一致（[ghostKey]），否则「跳过」和「可处理」两张名单会打架。
     */
    fun duplicateGhostRows(validPregnancyIds: Set<String>): List<DuplicateGhost> {
        val current = pregnancyId()
        val out = ArrayList<DuplicateGhost>()
        for (table in GHOST_REHOME_TABLES) {
            // 业务键 -> 当前档案里那一条（同键多条时取第一条：本来就不该有第二条）
            val mine = HashMap<String, StoredRow>()
            for (row in store.rows(table)) {
                if (row.json.optString("pregnancy_id") != current) continue
                val k = ghostKey(table, row.json) ?: continue
                mine.putIfAbsent(k, row)
            }
            if (mine.isEmpty()) continue
            for (row in store.rows(table)) {
                val pid = row.json.optString("pregnancy_id")
                if (pid.isBlank() || pid == current || pid in validPregnancyIds) continue
                val k = ghostKey(table, row.json) ?: continue
                val target = mine[k] ?: continue
                out += DuplicateGhost(
                    table = table,
                    tableLabel = tableLabel(table),
                    ghostId = row.id,
                    targetId = target.id,
                    caption = "${tableLabel(table)} ${ghostCaption(table, row.json)}",
                    ghostText = ghostDigest(row.json),
                    targetText = ghostDigest(target.json),
                )
            }
        }
        return out
    }

    /**
     * 把一条幽灵行的内容**并进**当前档案里同一天那条（第 124 轮）：以现有那条为底，
     * 只用幽灵行里「有值」的字段去补空的，从不覆盖已有值。
     *
     * 为什么是「只补空」：两台设备同一天各记了半份数据（手机记了体重、网页记了备注），
     * 合并的正确结果是一行同时有两样；而如果两边都填了同一个字段，谁新谁旧已经无法从数据判断，
     * 覆盖哪一边都是猜 —— 这种情况保留现有那条，并把它列在 `mergedFields` 里让人知道没动。
     *
     * 合并后走 upsert + `base = 服务器时间`，所以服务端看到的是「在已有版本上改」，
     * 不会变成两条。合并完把幽灵这条从本地删掉（它从来没上过云，删了不影响任何远端数据）。
     */
    fun mergeGhostInto(table: String, ghostId: String, targetId: String): List<String> {
        val ghost = store.row(table, ghostId) ?: return emptyList()
        val target = store.row(table, targetId) ?: return emptyList()
        val merged = JSONObject(target.json.toString())
        val filled = ArrayList<String>()
        val keys = ghost.json.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k in GHOST_META_KEYS) continue
            val v = ghost.json.opt(k)
            if (v == null || v == JSONObject.NULL) continue
            if (v is String && v.isBlank()) continue
            if (v is org.json.JSONArray && v.length() == 0) continue
            if (v is JSONObject && v.length() == 0) continue
            val old = merged.opt(k)
            val empty = old == null || old == JSONObject.NULL ||
                (old is String && old.isBlank()) ||
                (old is Number && old.toDouble() == 0.0)
            if (!empty) continue
            merged.put(k, v)
            filled += ghostFieldLabel(k)
        }
        if (filled.isNotEmpty()) {
            enqueueUpsert(table, targetId, merged, target.serverUpdatedAt)
        }
        store.dropOpsFor(table, ghostId)
        store.deleteRow(table, ghostId)
        return filled
    }

    /** 丢掉一条「同日重复」的幽灵行（只删本地：它从没上过云，远端不受影响）。 */
    fun discardGhostRow(table: String, rowId: String): Boolean {
        if (store.row(table, rowId) == null) return false
        store.dropOpsFor(table, rowId)
        store.deleteRow(table, rowId)
        return true
    }

    /**
     * 批量丢掉「只在本机、又永远推不上去」的带文件行（第 125 轮）。
     *
     * 只用于 `checkup_report` / `pregnancy_photo` 这类**索引行**：它们同步的是元数据，
     * 文件字节另走 multipart（`POST /checkups/:id/reports`）。当一条索引只在本机、
     * NAS 上又没有这个 id 时，它指向的那份文件手机里也不存在（`file_path` 是 NAS 侧路径），
     * 补推只会得到「记录在、点开是空图」的空壳 —— 真重传也重传不了，因为字节不在手机上。
     *
     * 所以只能删本地索引。NAS 上本来就没有它，删掉不欠任何人；删之前 `dropOpsFor`
     * 保证不会残留一个去删远端行的 op。
     */
    fun discardLocalRows(table: String, ids: List<String>): Int {
        var n = 0
        for (id in ids) {
            if (store.row(table, id) == null) continue
            store.dropOpsFor(table, id)
            store.deleteRow(table, id)
            n++
        }
        return n
    }

    /**
     * 这些行里的文件是不是就在这台手机上（`file_path` 指向 app 私有目录且文件真在）。
     *
     * 只用来决定文案：本机有文件 ⇒ 说「重新上传一次就能同步」；没有 ⇒ 说「只能清掉这条索引」。
     */
    fun hasLocalFile(table: String, id: String, filesDir: String): Boolean {
        val j = store.row(table, id)?.json ?: return false
        val p = j.str("file_path").orEmpty()
        if (p.isBlank() || !p.startsWith(filesDir)) return false
        return java.io.File(p).isFile
    }

    /** 把一行里**有值**的标量字段拼成人读的一小段，用于「这条写了什么」的对照。 */
    private fun ghostDigest(j: JSONObject): String {
        val parts = ArrayList<String>()
        val keys = j.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k in GHOST_META_KEYS) continue
            val v = j.opt(k) ?: continue
            if (v == JSONObject.NULL) continue
            if (v is JSONObject || v is org.json.JSONArray) continue
            val s = v.toString().trim()
            if (s.isEmpty() || s == "0" || s == "0.0" || s == "false") continue
            parts += ghostFieldLabel(k) + " " + s
        }
        if (parts.isEmpty()) return "（没有什么内容）"
        return if (parts.size <= 4) parts.joinToString(" · ")
        else parts.take(4).joinToString(" · ") + " 等 ${parts.size} 项"
    }

    /** 合并摘要/对照用的字段中文名。只覆盖各表常见的十来个，其余落回原键名（聊胜于无，但不编造）。 */
    private fun ghostFieldLabel(k: String): String = when (k) {
        "weight" -> "体重"
        "note" -> "备注"
        "mood" -> "心情"
        "systolic" -> "收缩压"
        "diastolic" -> "舒张压"
        "blood_sugar" -> "血糖"
        "fetal_heart_rate" -> "胎心率"
        "waist" -> "腰围"
        "hip" -> "臀围"
        "bust" -> "胸围"
        "water_intake" -> "饮水"
        "sleep_hours" -> "睡眠"
        "exercise_minutes" -> "运动"
        "contraction_count" -> "宫缩次数"
        "contraction_duration" -> "宫缩时长"
        "fetal_movement_count" -> "胎动次数"
        "fetal_movement_duration" -> "胎动时长"
        "is_plan_done" -> "计划打卡"
        "checkup_type" -> "类型"
        "checkup_date" -> "日期"
        "record_date" -> "日期"
        "hospital" -> "医院"
        "name" -> "名称"
        "dosage" -> "剂量"
        "frequency" -> "频次"
        "is_completed" -> "完成"
        else -> k
    }

    /**
     * 判断「同一天/同一名称已有」用的业务键。
     *
     * 只给**有天然唯一性的列**做键：日报按日期、产检按「日期 + 类型」、用药按方案名。
     * 返回 null 的表（日记、清单…）一律直接搬 —— 它们本来就没有「一天只能一条」的约束。
     */
    private fun ghostKey(table: String, j: JSONObject): String? = when (table) {
        "daily_record" -> j.str("record_date")
        "prenatal_checkup" -> j.str("checkup_date") + "|" + j.str("checkup_type")
        "custom_checkup" -> j.str("checkup_date") + "|" + j.str("name")
        "dose_plan" -> j.str("name")
        "postpartum_record" -> j.str("record_date")
        else -> null
    }

    private fun ghostCaption(table: String, j: JSONObject): String = when (table) {
        "daily_record", "postpartum_record" -> j.str("record_date").orEmpty()
        "prenatal_checkup" -> (j.str("checkup_date").orEmpty() + " " + j.str("checkup_type").orEmpty()).trim()
        "custom_checkup" -> (j.str("checkup_date").orEmpty() + " " + j.str("name").orEmpty()).trim()
        "dose_plan" -> j.str("name").orEmpty()
        else -> j.str("id").orEmpty().take(8)
    }

    private fun enqueueUpsert(table: String, id: String, payload: JSONObject, base: String?) {
        val data = JSONObject(payload.toString())
        // 服务端这两个列由它自己定（SERVER_COLUMNS），回传只会被丢掉，不如不发
        data.remove("created_at")
        data.remove("updated_at")
        // data.id 必须与 op.id 一致，否则整条被拒
        data.put("id", id)

        // 第 370 轮：改之前这一行长什么样，只有此刻拿得到 —— 冲突页的「谁改的字段」全靠它。
        // 本地新建的行（old == null）存 `{}`：没有「改之前」，归属判定就不参与（界面照旧只摆两边值）。
        val baseValues = store.row(table, id)?.json?.toString() ?: "{}"

        // 第 246 轮：本地改出来的内容 → local_seq + 1、dirty = 1（pull 见到它就不覆盖）
        // 第 407 轮：这三步（行内容 / 丢旧 op / 排新 op）并成**一个事务**（§5「先本地事务再推送」），
        // 中途被杀不再可能停在「旧 op 已丢、新 op 没建」的真空里
        store.applyLocalUpsert(
            table = table,
            rowId = id,
            payload = payload.toString(),
            base = base,
            op = OutboxOp(
                opId = UUID.randomUUID().toString(),
                table = table,
                rowId = id,
                op = "upsert",
                baseUpdatedAt = base,
                payload = data.toString(),
                state = "pending",
                error = null,
                baseValues = baseValues,
            ),
        )
        onLocalWrite?.invoke()
    }

    private fun enqueueDelete(table: String, id: String, base: String?) {
        // 第 407 轮：丢旧 op + 排 delete op 同一事务（与 enqueueUpsert 同口径）
        store.applyLocalDelete(
            table = table,
            rowId = id,
            op = OutboxOp(
                opId = UUID.randomUUID().toString(),
                table = table,
                rowId = id,
                op = "delete",
                baseUpdatedAt = base,
                payload = null,
                state = "pending",
                error = null,
            ),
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

    // ---------------- 提醒写入口径（第 262 轮，跟服务端 `services/reminder-rules.js` P3-121） ----------------

    /**
     * 为什么提醒的三个字段必须在**手机上**先拦一遍：
     * `reminder` 的写路径走 outbox（不直连 REST），所以服务端 `reminder-rules.js` 那套
     * 标题 200 码点 / 控制字符 / 真实日历日 / `HH:MM` 校验**根本不会被触发** ——
     * 手机写什么就落什么库。以前这里一条上限都没有：200 字以上的标题、
     * `2026-02-30`（会被 `Dates.parseDate` 宽容解析并回写正常日期，但脏值也能一路进库）、
     * 手改出来的 `24:00`，都能原样同步到 NAS，网页端再照着显示。
     */
    private fun reminderTitle(raw: String): String {
        val t = raw.trim()
        if (t.isEmpty()) throw IllegalArgumentException("请输入提醒内容")
        if (REMINDER_BAD_CHAR_RE.containsMatchIn(t)) {
            throw IllegalArgumentException("提醒内容不能包含换行或特殊控制字符")
        }
        if (cpLen(t) > REMINDER_TITLE_MAX) {
            throw IllegalArgumentException("提醒内容最多 $REMINDER_TITLE_MAX 字（现在 ${cpLen(t)} 字）")
        }
        return t
    }

    private fun reminderDate(raw: String): String {
        val d = Dates.strictDay(raw.trim())
            ?: throw IllegalArgumentException("日期无效：要 YYYY-MM-DD 的真实日历日（如 2026-02-30 这种不存在的日期会被拦下）")
        return d.format(Dates.DATE)
    }

    private fun reminderTime(raw: String?): String? {
        val t = raw?.trim().orEmpty()
        if (t.isEmpty()) return null
        if (!TIME_RE.matches(t)) throw IllegalArgumentException("时间格式应为 HH:MM（00:00–23:59），现在是「$t」")
        return t
    }

    /** 码点数：服务端 `codePointLength` 同口径（emoji 算 1 个字，UTF-16 `length` 会算成 2） */
    private fun cpLen(s: String): Int = s.codePointCount(0, s.length)

    private fun newId(prefix: String) = "$prefix-${UUID.randomUUID()}"

    private fun round1(v: Double): Double = Math.round(v * 10.0) / 10.0

    private companion object {
        /** 与服务端 routes/dose-plan.js 的 TIME_RE 同一份 */
        val TIME_RE = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
        val SERVER_TS_RE = Regex("^\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}")
        /** 与服务端 DATE_RE 同一份 */
        val DATE_RE = Regex("^\\d{4}-\\d{2}-\\d{2}$")
        /** 第 262 轮：与服务端 `services/reminder-rules.js` 的 TITLE_MAX 同一份 */
        const val REMINDER_TITLE_MAX = 200
        /** 服务端 `TITLE_BAD_RE` 的同一组不可见字符（控制符 / 零宽 / 双向 / BOM） */
        val REMINDER_BAD_CHAR_RE = Regex("[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\ufeff]")
        /** 月子页的枚举全部照抄 routes/postpartum.js（字面一致才能同步回读） */
        val LOCHIA_AMOUNTS = listOf("少", "中", "多")
        val LOCHIA_COLORS = listOf("鲜红", "暗红", "褐色", "淡黄", "白色")
        val BREAST_CONDITIONS = listOf("正常", "胀痛", "皲裂", "红肿")
        val DELIVERY_TYPES = listOf("顺产", "剖宫产", "其他")
        /** 清单容器（id/name/type）缓存：`checklist` 表不在同步白名单里，只能从 REST 拿 */
        const val META_CHECKLIST_META = "checklist_meta"

        /**
         * 批量改挂扫的表（第 123 轮）：只取 `Auditor.REPUSHABLE` 里那些**纯文本、没有文件字节**的表。
         * 照片 / 检查报告被排除的理由与补推一致 —— 搬一行上去只会得到一个点开是空图的壳子。
         */
        /**
         * 合并/摘要时要跳过的「不是人写的内容」的键（第 124 轮）：主键、所属档案、
         * 服务端自己维护的两个时间戳。它们既不该出现在「这条写了什么」里，
         * 也不该在合并时被幽灵行的旧值带进去。
         */
        val GHOST_META_KEYS = setOf(
            "id", "pregnancy_id", "created_at", "updated_at",
        )

        val GHOST_REHOME_TABLES = listOf(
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
    }
}

/** 库里数组列存的是 JSON 字符串；客户端代码里也可能传真数组，两种都认 */
internal fun jsonArrayOrNull(raw: String?): org.json.JSONArray? {
    if (raw.isNullOrBlank()) return null
    return runCatching { org.json.JSONArray(raw) }.getOrNull()
}