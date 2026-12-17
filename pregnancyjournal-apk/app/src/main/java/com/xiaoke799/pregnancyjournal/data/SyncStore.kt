package com.xiaoke799.pregnancyjournal.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject

/**
 * 本地库（v1）。
 *
 * 【为什么用「表名 + 行 JSON」而不是给 17 张表各建一份实体】
 * 这个 App 是**同步客户端**，列结构由 NAS 端持有（`services/sync-tables.js` 是唯一真源）。
 * 服务端加一列、客户端不改代码也能收下来；反过来，本地定义一堆字段再映射，
 * 只要有一列口径不一致就会「写进去但没生效」，而且一条 op 会被整条拒收。
 * 所以本地只存三件事：服务器给的那一行（原样 JSON）、我的待发 op、冲突镜像。
 */
class AppDb(context: Context) : SQLiteOpenHelper(context, NAME, null, VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE sync_row (
                table_name TEXT NOT NULL,
                row_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                server_updated_at TEXT,
                PRIMARY KEY (table_name, row_id)
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_sync_row_table ON sync_row(table_name)")

        db.execSQL(
            """
            CREATE TABLE outbox (
                op_id TEXT PRIMARY KEY,
                created_at INTEGER NOT NULL,
                table_name TEXT NOT NULL,
                row_id TEXT NOT NULL,
                op TEXT NOT NULL,
                base_updated_at TEXT,
                payload TEXT,
                state TEXT NOT NULL DEFAULT 'pending',
                error TEXT
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_outbox_state ON outbox(state, created_at)")

        db.execSQL(
            """
            CREATE TABLE conflict (
                id TEXT PRIMARY KEY,
                table_name TEXT NOT NULL,
                row_id TEXT NOT NULL,
                created_at TEXT,
                detail TEXT NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL("CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // v1 还没有历史版本；加列请走 ALTER TABLE，不要 DROP（那会丢用户没同步的改动）
    }

    private companion object {
        const val NAME = "pregnancyjournal.db"
        const val VERSION = 1
    }
}

/** 从服务器拉下来的一行（payload 原样保存，含 id/created_at/updated_at） */
data class StoredRow(
    val table: String,
    val id: String,
    val json: JSONObject,
    val serverUpdatedAt: String?,
)

data class OutboxOp(
    val opId: String,
    val table: String,
    val rowId: String,
    val op: String,
    val baseUpdatedAt: String?,
    val payload: String?,
    val state: String,
    val error: String?,
)

data class ConflictRow(
    val id: String,
    val table: String,
    val rowId: String,
    val createdAt: String?,
    val detail: JSONObject,
)

/**
 * 本地读写。所有写操作都 bump 一次 [version]，界面据此重查（家庭级数据量，
 * 直接重读一张表比维护一整套观察者便宜，也不容易出「少订阅一处」的漏刷新）。
 */
class SyncStore(private val helper: AppDb) {

    private val version = kotlinx.coroutines.flow.MutableStateFlow(0L)
    val changes: kotlinx.coroutines.flow.StateFlow<Long> = version

    fun bump() {
        version.value = version.value + 1
    }

    // ---------------- sync_row ----------------

    fun upsertRow(table: String, id: String, payload: String, serverUpdatedAt: String?) {
        val cv = ContentValues().apply {
            put("table_name", table)
            put("row_id", id)
            put("payload", payload)
            put("server_updated_at", serverUpdatedAt)
        }
        helper.writableDatabase.insertWithOnConflict("sync_row", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        bump()
    }

    fun row(table: String, id: String): StoredRow? {
        helper.readableDatabase.rawQuery(
            "SELECT table_name, row_id, payload, server_updated_at FROM sync_row WHERE table_name = ? AND row_id = ?",
            arrayOf(table, id)
        ).use { c ->
            if (!c.moveToFirst()) return null
            return StoredRow(
                table = c.getString(0),
                id = c.getString(1),
                json = runCatching { JSONObject(c.getString(2)) }.getOrElse { JSONObject() },
                serverUpdatedAt = c.getString(3),
            )
        }
    }

    fun rows(table: String): List<StoredRow> {
        helper.readableDatabase.rawQuery(
            "SELECT table_name, row_id, payload, server_updated_at FROM sync_row WHERE table_name = ?",
            arrayOf(table)
        ).use { c ->
            val out = ArrayList<StoredRow>(c.count)
            while (c.moveToNext()) {
                out += StoredRow(
                    table = c.getString(0),
                    id = c.getString(1),
                    json = runCatching { JSONObject(c.getString(2)) }.getOrElse { JSONObject() },
                    serverUpdatedAt = c.getString(3),
                )
            }
            return out
        }
    }

    fun deleteRow(table: String, id: String) {
        helper.writableDatabase.delete("sync_row", "table_name = ? AND row_id = ?", arrayOf(table, id))
        bump()
    }

    fun clearRows() {
        helper.writableDatabase.delete("sync_row", null, null)
        bump()
    }

    fun rowCount(): Int = scalar("SELECT COUNT(*) FROM sync_row")

    // ---------------- outbox ----------------

    fun enqueue(op: OutboxOp) {
        val cv = ContentValues().apply {
            put("op_id", op.opId)
            put("created_at", System.currentTimeMillis())
            put("table_name", op.table)
            put("row_id", op.rowId)
            put("op", op.op)
            put("base_updated_at", op.baseUpdatedAt)
            put("payload", op.payload)
            put("state", op.state)
            put("error", op.error)
        }
        helper.writableDatabase.insertWithOnConflict("outbox", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        bump()
    }

    /** 同一行只留一条待发 op：本地连改三次不该产生三条 op（第二条必然撞版本） */
    /**
     * 同一行又有新的本地写入时，旧的排队 op 就没意义了 —— pending 与 error 一起丢。
     *
     * `error` 也要丢（第 78 轮补）：服务端拒收过的旧 payload 重发多少次都一样失败，
     * 用户改完再存一次，同步卡上不该继续挂着上一条的「失败 1 条」。
     * `conflict` 必须留着：那是等服务端/用户选版本的，不能被新写入悄悄吞掉。
     */
    fun dropPendingOps(table: String, rowId: String) {
        helper.writableDatabase.delete(
            "outbox",
            "table_name = ? AND row_id = ? AND state IN ('pending','error')",
            arrayOf(table, rowId)
        )
    }

    /**
     * 丢掉「服务端永远不可能接受」的一类 op（不看 state，pending / error 一起清）。
     *
     * 目前只有一处用得上：`dose_checkin` 是 append 表、没有 `updated_at`，
     * 早期版本给「撤销打卡」排过 delete op，服务端每次必回
     * `no such column: updated_at`，于是同步卡上长期挂一条「失败 1 条」。
     * 这类 op 重发多少次都不会成功，留着只会污染计数，所以启动时按 meta 标记一次性清掉。
     */
    fun dropImpossibleOps(table: String, op: String): Int {
        val n = helper.writableDatabase.delete(
            "outbox",
            "table_name = ? AND op = ?",
            arrayOf(table, op)
        )
        if (n > 0) bump()
        return n
    }

    fun pendingOps(limit: Int): List<OutboxOp> {
        helper.readableDatabase.rawQuery(
            """
            SELECT op_id, table_name, row_id, op, base_updated_at, payload, state, error
            FROM outbox WHERE state = 'pending' ORDER BY created_at ASC LIMIT ?
            """.trimIndent(),
            arrayOf(limit.toString())
        ).use { c ->
            val out = ArrayList<OutboxOp>(c.count)
            while (c.moveToNext()) {
                out += OutboxOp(
                    opId = c.getString(0),
                    table = c.getString(1),
                    rowId = c.getString(2),
                    op = c.getString(3),
                    baseUpdatedAt = c.getString(4),
                    payload = c.getString(5),
                    state = c.getString(6),
                    error = c.getString(7),
                )
            }
            return out
        }
    }

    fun hasPending(table: String, rowId: String): Boolean {
        helper.readableDatabase.rawQuery(
            "SELECT 1 FROM outbox WHERE table_name = ? AND row_id = ? AND state IN ('pending','conflict') LIMIT 1",
            arrayOf(table, rowId)
        ).use { return it.moveToFirst() }
    }

    /**
     * 还挂在冲突里的 op（`state = 'conflict'`）。`refreshConflicts` 拿它对照「服务器上还有没有这条冲突」：
     * 如果服务器列表里已经没有这一行（家人在网页端替我们选过版本、或另一台设备处理了），
     * 本机这条 op 就该放行 —— 否则 pull 会一直跳过这一行（`hasPending` 挡住），
     * 手机端就永远停在自己那版数字上，网页端改成的值拉不下来。
     */
    fun conflictOps(): List<Triple<String, String, String>> {
        helper.readableDatabase.rawQuery(
            "SELECT table_name, row_id, base_updated_at FROM outbox WHERE state = 'conflict'",
            null
        ).use { c ->
            val out = ArrayList<Triple<String, String, String>>(c.count)
            while (c.moveToNext()) {
                out += Triple(c.getString(0), c.getString(1), c.getString(2) ?: "")
            }
            return out
        }
    }

    fun removeOp(opId: String) {
        helper.writableDatabase.delete("outbox", "op_id = ?", arrayOf(opId))
        bump()
    }

    /**
     * 冲突解决后清掉这一行的 outbox 记录。
     * 未解决时这些 op 会以 state='conflict' 挂着，作用是让 pull **不覆盖**手机上的版本 ——
     * 否则用户刚改完的数字会在下一次拉取里被服务器版本悄悄冲掉，界面上看就是"我改的丢了"。
     */
    fun dropOpsFor(table: String, rowId: String) {
        helper.writableDatabase.delete(
            "outbox",
            "table_name = ? AND row_id = ? AND state IN ('pending','conflict')",
            arrayOf(table, rowId)
        )
        bump()
    }

    fun markOpFailed(opId: String, state: String, error: String) {
        val cv = ContentValues().apply {
            put("state", state)
            put("error", error)
        }
        helper.writableDatabase.update("outbox", cv, "op_id = ?", arrayOf(opId))
        bump()
    }

    fun pendingCount(): Int = scalar("SELECT COUNT(*) FROM outbox WHERE state = 'pending'")

    fun failedCount(): Int = scalar("SELECT COUNT(*) FROM outbox WHERE state = 'error'")

    fun retryFailed() {
        helper.writableDatabase.execSQL("UPDATE outbox SET state = 'pending', error = NULL WHERE state = 'error'")
        bump()
    }

    // ---------------- conflict（服务器冲突的本地镜像） ----------------

    fun replaceConflicts(list: List<ConflictRow>) {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("conflict", null, null)
            for (c in list) {
                val cv = ContentValues().apply {
                    put("id", c.id)
                    put("table_name", c.table)
                    put("row_id", c.rowId)
                    put("created_at", c.createdAt)
                    put("detail", c.detail.toString())
                }
                db.insertWithOnConflict("conflict", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bump()
    }

    fun conflicts(): List<ConflictRow> {
        helper.readableDatabase.rawQuery(
            "SELECT id, table_name, row_id, created_at, detail FROM conflict ORDER BY created_at DESC",
            null
        ).use { c ->
            val out = ArrayList<ConflictRow>(c.count)
            while (c.moveToNext()) {
                out += ConflictRow(
                    id = c.getString(0),
                    table = c.getString(1),
                    rowId = c.getString(2),
                    createdAt = c.getString(3),
                    detail = runCatching { JSONObject(c.getString(4)) }.getOrElse { JSONObject() },
                )
            }
            return out
        }
    }

    fun conflictCount(): Int = scalar("SELECT COUNT(*) FROM conflict")

    // ---------------- meta ----------------

    fun meta(key: String): String? {
        helper.readableDatabase.rawQuery("SELECT v FROM meta WHERE k = ?", arrayOf(key)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    fun setMeta(key: String, value: String?) {
        val db = helper.writableDatabase
        if (value == null) {
            db.delete("meta", "k = ?", arrayOf(key))
            return
        }
        val cv = ContentValues().apply {
            put("k", key)
            put("v", value)
        }
        db.insertWithOnConflict("meta", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun scalar(sql: String): Int {
        helper.readableDatabase.rawQuery(sql, null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }
}