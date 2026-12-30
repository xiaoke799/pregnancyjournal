package com.xiaoke799.pregnancyjournal.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.sync.SyncEngine

/**
 * 本地库（v1）。
 *
 * 【为什么用「表名 + 行 JSON」而不是给 17 张表各建一份实体】
 * 这个 App 是**同步客户端**，列结构由 NAS 端持有（`services/sync-tables.js` 是唯一真源）。
 * 服务端加一列、客户端不改代码也能收下来；反过来，本地定义一堆字段再映射，
 * 只要有一列口径不一致就会「写进去但没生效」，而且一条 op 会被整条拒收。
 * 所以本地只存三件事：服务器给的那一行（原样 JSON）、我的待发 op、冲突镜像。
 */
class AppDb(private val context: Context) : SQLiteOpenHelper(context, NAME, null, VERSION) {

    /** 抢救文件要写在 filesDir（库被删时这个目录还在），[SyncStore] 靠它做 outbox 快照 */
    val filesDir: java.io.File get() = context.filesDir

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE sync_row (
                table_name TEXT NOT NULL,
                row_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                server_updated_at TEXT,
                local_seq INTEGER NOT NULL DEFAULT 0,
                dirty INTEGER NOT NULL DEFAULT 0,
                key_version INTEGER NOT NULL DEFAULT 0,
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
                error TEXT,
                key_version INTEGER NOT NULL DEFAULT 0,
                base_values TEXT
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
        addRowStateColumns(db)
    }

    /**
     * 第 246 轮：`sync_row` 补 `local_seq` / `dirty` 两列（只加列、不重建表）。
     *
     * 老库直接 ALTER 即可；列已存在时报 `duplicate column` —— 那是幂等调用，不算错。
     * 放在 `onOpen` 而不是 `onUpgrade`：库版本号一直是 1（历史迁移都走「启动时 ensure」那套），
     * 靠 onUpgrade 这条路径根本不会触发。
     */
    override fun onOpen(db: SQLiteDatabase) {
        super.onOpen(db)
        addRowStateColumns(db)
    }

    private fun addRowStateColumns(db: SQLiteDatabase) {
        for (col in listOf("local_seq", "dirty", "key_version")) {
            try {
                db.execSQL("ALTER TABLE sync_row ADD COLUMN $col INTEGER NOT NULL DEFAULT 0")
            } catch (_: Exception) {
                // 已经有了
            }
        }
        // 第 253 轮：outbox 也逐条记「这条 payload 用哪版密钥封的」
        try {
            db.execSQL("ALTER TABLE outbox ADD COLUMN key_version INTEGER NOT NULL DEFAULT 0")
        } catch (_: Exception) {
            // 已经有了
        }
        // 第 370 轮：outbox 再记一份「改之前这一行长什么样」（base 快照，密文）。
        // 冲突页要靠它回答「这个字段到底是谁改的」——服务端不存 base 内容，
        // 只有手机在排队那一刻手里才有。没列的老库补一列，值留 NULL（老 op 无法判定，照旧不臆断）。
        try {
            db.execSQL("ALTER TABLE outbox ADD COLUMN base_values TEXT")
        } catch (_: Exception) {
            // 已经有了
        }
    }

    companion object {
        private const val NAME = "pregnancyjournal.db"
        private const val VERSION = 1

        /** 库被判损坏时 outbox 的抢救文件（在 filesDir 下，库被删也还在） */
        const val RESCUE_FILE = "outbox-rescue.json"
    }
}

/** 第 242 轮：`sync_row` 敏感字段加密的迁移标记 + 「解不开的行」在 meta 里的前缀 */
private const val META_ENC_ROW = "enc_row_v2"

/**
 * 第 261 轮：加密封面扩到检查报告（filename / sub_item / ocr_text）与化验结果（item_name / value）。
 *
 * 只加 `SEC_FIELDS` 是不够的 —— 老库里的行不会自己变密文，`sealLegacyRows()` 是被
 * `enc_row_v2` 这个**一次性标记**挡住的。所以这里单独给一个 v3 标记：它不存在就再跑一遍
 * 那个幂等重封（只动敏感字段、只动明文行、`server_updated_at` 一格不动）。
 */
private const val META_ENC_ROW_V3 = "enc_row_v3"

/**
 * 第 264 轮：加密封面再扩到提醒（`reminder.title` / `reminder.notes`）。
 * 同上：`SEC_FIELDS` 扩了不等于老行会变密文，必须有新的 v4 标记把一次性重封重新触发一次。
 */
private const val META_ENC_ROW_V4 = "enc_row_v4"

/**
 * 第 398 轮：加密封面扩到产检记录的指标（weight / blood_pressure / fetal_heart_rate /
 * fundal_height / abdominal_circumference）。这是 L-692 的落地：以前白名单**按表**维护，
 * 同名字段在 `daily_record` 里是密文、在 `prenatal_checkup` 里是明文。
 * 同 R261/R264 的口径：扩了 `SEC_FIELDS` 就必须给一个新的 v5 标记，否则老库不会重封。
 */
private const val META_ENC_ROW_V5 = "enc_row_v5"
private const val META_ENC_CONFLICT = "enc_conflict_v1"

/**
 * 第 336 轮：密钥轮换 1 → 2 的三枚标记。
 *
 * · [META_KEK_ROTATE]          —— 重封跑完（库里只剩 v2 密文才算完成）；
 * · [META_KEK_V1_RETIRE_READY] —— 上一次启动时 v1 残留已归零；**再一次启动**重新数一遍才允许删旧钥匙
 *   （故意留一个启动的观察窗：万一还有没扫到的 v1 密文，删了就永久解不开）；
 * · [META_KEK_V1_RETIRED]      —— 旧钥匙已删（或本来就没有）。
 */
const val META_KEK_ROTATE = "enc_kek_rotate_v1"
const val META_KEK_V1_RETIRE_READY = "enc_kek_v1_retire_ready"
const val META_KEK_V1_RETIRED = "enc_kek_v1_retired"
private const val META_UNREAD_PREFIX = "enc_unread:"
// 第 261 轮：「解不开的那一行原来在 NAS 上是什么时间点」—— 前缀故意不叫 `enc_unread:`，
// 免得被 unreadableCount / dropUnreadableRows 的 LIKE 'enc_unread%' 当成"坏行"计数。
private const val META_UNREAD_TS_PREFIX = "unread_ts:"
// 第 362 轮（L-632）：「已经点过『从 NAS 重拉』、但还没真的拉回来」的行。
// 原来的写法是点下去就把 `enc_unread:` 标记清掉 —— 只要那一发 pull 失败（断网 / NAS 不在 / 超时），
// 用户看到的是「红字没了、数据也没了」，等于把「不得静默丢行」反过来做了一遍。
// 现在标记**留到行真的回到 sync_row 里**才清；这份 meta 只是把「在等哪几行、等了几轮」记下来。
private const val META_UNREAD_REPULL = "enc_unread_repull_v1"
// 上一次重拉的结局（设置页照着它说真话：没拉成就不许把红字收掉）
const val META_UNREAD_REPULL_LAST = "enc_unread_repull_last_v1"
// 第 379 轮（L-635 修）：从 `outbox-rescue.json` 导入过的 op_id 记账（近似环形，留最近 50 个）。
// 抢救文件会被「下一次 outbox 变动」按库内容重写一遍，于是**用户已经显式放弃 / 已同步掉的 op**
// 会靠这份文件在下次启动时复活 —— 设置页「失败 N 条」永远归不了零。记过账就不再导第二遍。
private const val META_RESCUE_SEEN = "outbox_rescue_seen_v1"
// 第 403 轮（幂等与逐行回执）：失败箱「重发」时换号留痕（时间 + 条数 + 被换掉的旧号前 8 位）。
// 为什么要留痕：换号会让 op_id 变，出问题时得能对上「这条改动进出过几次」。
const val META_OUTBOX_REKEY = "outbox_rekey_last_v1"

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
    /**
     * 第 241 轮：payload 是密文但解不开（换机、密钥被清、AAD 被搬）。此时 [payload] 是 null，
     * push 必须先把它标成失败**而不是**当 `{}` 发出去 —— 空 data 的 upsert 会把服务端那行清空。
     */
    val unreadable: Boolean = false,
    /**
     * 第 370 轮：**改之前这一行的完整 payload**（明文 JSON，落盘时封成密文存 `outbox.base_values`）。
     *
     * 只有「本地真改过」的那一瞬才拿得到它，所以只能在这儿存一份。冲突页拿它做三向比对：
     * base==手机 ⇒ 这个字段是 NAS 改的；base==NAS ⇒ 是手机改的；两边都跟 base 不同 ⇒ 两边都改过。
     * 没有它的时候（本地新建行 / 老 op / 抢救文件恢复）一律不给结论，照旧只摆两边值让人自己看。
     */
    val baseValues: String? = null,
)

data class ConflictRow(
    val id: String,
    val table: String,
    val rowId: String,
    val createdAt: String?,
    val detail: JSONObject,
)

/**
 * outbox 里 `state='error'` 的那条 op —— 服务端**明确拒收**（字段不认识 / 数据格式不对 / 引用的文件不在
 * 应用目录里），重试一万次也不会成功。第 86 轮真跑混合批次时暴露：这种 op 只在同步卡上留一个「失败 1 条」，
 * 用户既看不到原因，也没有任何办法把它清掉，这块卡片会永久挂着红字。所以要把原因和「丢弃」都摆出来。
 */
data class FailedOp(
    val opId: String,
    val table: String,
    val rowId: String,
    val error: String?,
    val label: String,
    /**
     * 这条改动是什么时候排进 outbox 的（毫秒）。设置页要显示它 —— 一堆失败条里，
     * 「三分钟前改的」多半是刚才试出来的、「昨天下午改的」才是真正积压没传上去的那条，
     * 用户得先能分清新旧，才知道该重发还是该丢掉。
     */
    val createdAt: Long = 0L,
)

/**
 * 表名 → 中文名。与网页端 / 服务端 `services/sync-tables.js` 的 `label` 逐项一致（同一条冲突，
 * 网页端写「每日记录」、手机上不该写成 `daily_record`）。不认识的表名原样返回，方便排查。
 */
internal fun tableLabel(table: String): String = when (table) {
    "pregnancy" -> "孕期"
    "prenatal_checkup" -> "产检"
    "custom_checkup" -> "自定义产检"
    "daily_record" -> "每日记录"
    "lab_result" -> "化验结果"
    "diary_entry" -> "日记"
    "reminder" -> "提醒"
    "habit_checkin" -> "习惯打卡"
    "supplement_checkin" -> "补充剂打卡"
    "dose_plan" -> "用药方案"
    "postpartum_record" -> "月子记录"
    "pregnancy_photo" -> "孕期照片"
    "checklist_item" -> "待产清单条目"
    "checkup_report" -> "检查报告"
    "contraction" -> "宫缩记录"
    "contraction_session" -> "宫缩计时"
    "fetal_movement" -> "胎动记录"
    "fetal_movement_session" -> "胎动计时"
    "dose_checkin" -> "用药打卡"
    else -> table
}

/**
 * 本地读写。数据镜像（sync_row / outbox / conflict）写操作都 bump 一次 [version]，
 * 界面据此重查（家庭级数据量，直接重读一张表比维护一整套观察者便宜，也不容易出
 * 「少订阅一处」的漏刷新）。meta 内部状态（同步游标 / 时钟偏移）、页面草稿、断网
 * 兜底缓存刻意不 bump：它们不驱动列表重查，触发全局重查反而会抹掉正在输入的内容。
 */
class SyncStore(private val helper: AppDb) {

    private val version = kotlinx.coroutines.flow.MutableStateFlow(0L)
    val changes: kotlinx.coroutines.flow.StateFlow<Long> = version

    /**
     * 批量写期间的 bump 折叠（第 165 轮）。
     *
     * 为什么：pull 是「一行一次 [upsertRow]」，每次都会 [bump] —— 一次 pull 拉下 N 行就把
     * 界面 [version] 推高 N 次。首页看板与今日用药的 `LaunchedEffect(today, version)` 会因此
     * 各重开一遍取数：冷启动实测同一个 `GET /dashboard`（服务端 6–8ms）被打了 5 次。
     * 对界面来说，「这一批写完了」只要一次信号，多出来的全是重复请求。
     *
     * 用法：拉取 / 全量对齐这类「成批写本地镜像」的地方包一层 begin/end；单个用户写操作
     * 仍旧走 [bump]，节奏不变。begin/end 只由同步线程使用（`SyncEngine` 的 Mutex 兜住），
     * 期间 UI 线程自己的写会被折进同一次 bump —— 少一次刷新，不会漏。
     */
    private var batchDepth = 0
    private var batchDirty = false

    fun beginBatch() {
        batchDepth++
    }

    fun endBatch() {
        if (batchDepth > 0) batchDepth--
        if (batchDepth == 0 && batchDirty) {
            batchDirty = false
            bump()
        }
    }

    fun bump() {
        if (batchDepth > 0) {
            batchDirty = true
            return
        }
        version.value = version.value + 1
    }

    /**
     * 第 409 轮（L-710 真因）：**用户写操作**的刷新 —— 批量折叠期间也立刻算数。
     *
     * 为什么需要：`bump()` 在 `beginBatch()` 期间只置脏标记，这是给「pull 逐行落盘」折叠用的
     * （第 165 轮，一次 pull 拉 N 行不该推 N 次界面）。但一轮同步最长能跑 30–60 秒
     * （`push` 读超时 30 秒 + `pull` 20 秒），而这一整轮都被包在 `beginBatch/endBatch` 里 ——
     * 用户在挂起/弱网时点一下勾选，本地事务早就提交了，界面却要等整轮同步跑完才翻数字
     * （R408 实测：点击后 4 秒 dump 仍是 `4/89`，十几秒后才变 `5/89`）。
     * 用户写路径一律走这里：立即 +1；`endBatch` 时照旧会再补一次折叠 bump，多一次刷新无害。
     */
    fun bumpUserWrite() {
        batchDirty = false
        version.value = version.value + 1
    }

    // ---------------- outbox 落盘快照（第 241 轮） ----------------

    /**
     * 每次 outbox 变动后，把整张表（通常 0–3 行、每行几百字节）原子写一份到
     * `filesDir/outbox-rescue.json`。
     *
     * 【为什么需要这个快照】outbox 是**用户还没交到 NAS 的改动**，而它和 `sync_row` 住在同一个
     * SQLite 文件里。这个文件一旦被 SQLite 判定损坏，Android 的默认处理是
     * `deleteDatabase()` —— 整库删掉重建，`sync_row` 从 NAS 重拉就回来了，**outbox 却一条不剩**，
     * 现网表现就是「库出过一次错之后，昨天断网时记的那几条凭空消失」，而且没有任何提示。
     *
     * 想在那个瞬间抢救是做不到的：`SQLiteOpenHelper.onCorruption` 不在公开 SDK 里
     * （`@hide`，Kotlin 编译期直接报 "overrides nothing"）。所以改成**持续快照**：
     * 只要 outbox 变过，磁盘上就有一份最新的副本；库真被删了，下次启动
     * [restoreRescuedOps] 把它放回队列。正常启动时快照与库内一致，导入是幂等空操作。
     *
     * 写失败只记日志：快照是兜底，不能因为它写不进去就把用户的这次保存搞失败。
     */
    private fun snapshotOutbox() {
        runCatching {
            val arr = org.json.JSONArray()
            helper.readableDatabase.rawQuery(
                "SELECT op_id, created_at, table_name, row_id, op, base_updated_at, payload, state, error FROM outbox",
                null,
            ).use { c ->
                while (c.moveToNext()) {
                    val o = JSONObject()
                    o.put("op_id", c.getString(0))
                    o.put("created_at", c.getLong(1))
                    o.put("table_name", c.getString(2))
                    o.put("row_id", c.getString(3))
                    o.put("op", c.getString(4))
                    o.put("base_updated_at", if (c.isNull(5)) null else c.getString(5))
                    o.put("payload", if (c.isNull(6)) null else c.getString(6))
                    o.put("state", c.getString(7))
                    o.put("error", if (c.isNull(8)) null else c.getString(8))
                    arr.put(o)
                }
            }
            val f = java.io.File(helper.filesDir, AppDb.RESCUE_FILE)
            val tmp = java.io.File(helper.filesDir, AppDb.RESCUE_FILE + ".tmp")
            tmp.writeText(arr.toString())
            if (!tmp.renameTo(f)) {
                f.delete()
                tmp.renameTo(f)
            }
        }.onFailure { android.util.Log.w("PjCrypto", "outbox 快照写入失败（${it.javaClass.simpleName}）") }
    }

    /** outbox 变了：刷新列表 + 刷新快照 */
    private fun bumpOutbox() {
        bump()
        snapshotOutbox()
    }

    // ---------------- sync_row 字段级加密（第 242 轮） ----------------

    /**
     * 落盘敏感字段白名单：表名 → 字段。`numeric = true` 的读回来要还原成数字（否则
     * `120` 会变成字符串 `"120"` 推回服务端，类型校验会判 400）。
     *
     * 范围按口径：日记正文 / 产检记录与报告备注 / 用药方案 / 体重·血压·血糖 / 相册备注与文件相对路径 /
     * 产后记录正文。清单、饮食、习惯、宫缩、胎动这类低敏数据保持明文 —— 加密是为了「整包读走时看不到内容」，
     * 不是给每张表都套一层（IO 成本和解不开的面都要控住）。
     */
    private data class SecField(val name: String, val numeric: Boolean = false)

    private val SEC_FIELDS: Map<String, List<SecField>> = mapOf(
        "diary_entry" to listOf(SecField("content")),
        "postpartum_record" to listOf(
            SecField("note"),
            // 第 248 轮补：月子记录的体温 / 体重 / 疼痛评分也是身体指标，以前只封了 note，
            // 落盘仍是明文数字（dump sqlite 能直接看到 58.5 / 36.9 / 3）。
            SecField("weight", numeric = true),
            SecField("body_temperature", numeric = true),
            SecField("wound_pain", numeric = true),
        ),
        "daily_record" to listOf(
            SecField("weight", numeric = true),
            SecField("body_temperature", numeric = true),
            SecField("blood_pressure_systolic", numeric = true),
            SecField("blood_pressure_diastolic", numeric = true),
            SecField("blood_glucose_fasting", numeric = true),
            SecField("blood_glucose_1h", numeric = true),
            SecField("blood_glucose_2h", numeric = true),
        ),
        "dose_plan" to listOf(SecField("name"), SecField("dosage"), SecField("note")),
        // 第 398 轮（L-692）：产检记录的**指标**这一档以前整张表只封了 `notes`，
        // `weight` / `blood_pressure` / `fetal_heart_rate` / `fundal_height` / `abdominal_circumference`
        // 全是明文 —— dump sqlite 能直接读到「59.5 kg / 112\/70 / 148 bpm / 宫高 23」。
        // 而同样五个数字在 `daily_record` 里（weight / blood_pressure_*）是密文：
        // 同一个产品、同一个字段名、一半密一半明，等于给「整包读走」留了后门（R397 逐字段审计查出）。
        // 边界：`hospital` / `checkup_type` 仍明文（低敏抬头，且产检卡标题与排序要按它们显示）；见 README 清单。
        "prenatal_checkup" to listOf(
            SecField("notes"),
            SecField("weight", numeric = true),
            SecField("blood_pressure"),
            SecField("fetal_heart_rate", numeric = true),
            SecField("fundal_height", numeric = true),
            SecField("abdominal_circumference", numeric = true),
        ),
        "custom_checkup" to listOf(SecField("notes")),
        // 第 261 轮补：检查报告原先只封了 `file_path`，`filename`（如「糖耐报告.pdf」）、
        // `sub_item`（如「NT测量」）和 `ocr_text`（服务端识别出的**整份报告正文**）一直是明文 ——
        // dump sqlite 能直接读到「谁做了哪项检查、报告里写了什么」。OCR 正文是这批里最敏感的一项。
        "checkup_report" to listOf(
            SecField("file_path"),
            SecField("filename"),
            SecField("sub_item"),
            SecField("ocr_text"),
        ),
        // 第 261 轮补：化验结果是逐项的血液指标（血红蛋白 125 g/L 这种），和体重/血压/血糖同一档。
        // `value` 是 REAL，读回来必须还原成数字（否则推回 NAS 会被 `_parseNumberField` 判 4xx）。
        "lab_result" to listOf(
            SecField("item_name"),
            SecField("value", numeric = true),
        ),
        "pregnancy_photo" to listOf(SecField("note"), SecField("file_path"), SecField("thumbnail_path")),
        // 第 264 轮（上线轮 L2）：提醒的标题与备注。
        // `title` 是最会「顺嘴写出病情」的一列（「明天糖耐」「复诊问出血」），而 reminder 表此前完全在
        // `SEC_FIELDS` 之外 —— dump sqlite 能直接看到全部计划与提醒内容。`notes` 同档。
        // 低敏的 `trigger_date` / `trigger_time` / `is_enabled` 保持明文：首页看板要按日期排序，
        // 加密这两列只会让每次看板都多解一遍。
        "reminder" to listOf(SecField("title"), SecField("notes")),
    )

    private fun dbg(msg: String) = android.util.Log.i("PjCrypto", msg)

    /** 写盘前把敏感字段封成 `enc1:`；已经是密文的跳过（幂等），加密失败就保留明文**绝不丢字段**。 */
    private fun sealRowPayload(table: String, rowId: String, raw: String): String {
        val fields = SEC_FIELDS[table] ?: return raw
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return raw
        var changed = false
        for (f in fields) {
            if (!json.has(f.name) || json.isNull(f.name)) continue
            val cur = json.optString(f.name, "")
            if (LocalCrypto.isSealed(cur)) continue
            val plain = json.get(f.name).toString()
            val sealed = LocalCrypto.seal(LocalCrypto.rowFieldAad(table, rowId, f.name), plain) ?: continue
            json.put(f.name, sealed)
            changed = true
        }
        return if (changed) json.toString() else raw
    }

    /**
     * 读出后解回明文；返回解不开的字段名列表（非空 = 这一行有内容读不出来了）。
     *
     * 解不开的原因只有几种：换机/系统清过 Keystore、密文被搬去别的行或字段（AAD 对不上）。
     * 此时**不能**把字段当成空串继续用：空串会被上层当成「这行没内容」再写回 NAS，等于抹掉对方的记录。
     */
    private fun openRowPayload(table: String, rowId: String, json: JSONObject): List<String> {
        val fields = SEC_FIELDS[table] ?: return emptyList()
        val bad = ArrayList<String>(0)
        for (f in fields) {
            if (!json.has(f.name) || json.isNull(f.name)) continue
            val stored = json.optString(f.name, "")
            if (!LocalCrypto.isSealed(stored)) continue
            val plain = LocalCrypto.open(LocalCrypto.rowFieldAad(table, rowId, f.name), stored)
            if (plain == null) {
                bad += f.name
                json.remove(f.name)
                continue
            }
            if (f.numeric) {
                val d = plain.toDoubleOrNull()
                if (d != null) json.put(f.name, d) else json.put(f.name, plain)
            } else {
                json.put(f.name, plain)
            }
        }
        return bad
    }

    /**
     * 解不开的行：**保留本地这份副本**，只记一条「无法解密」标记（第 447 轮，L-761 收口）。
     *
     * 旧写法（R242–R446）除了记标记还会 `DELETE FROM sync_row`，理由是「NAS 才是真源，pull 会重拉」。
     * 两处实证说明这个理由不成立：
     *  · R446 把一条已同步日记的密文改坏后冷启，`sync_row` 268→267、`diary_entry` 30→29 —— 行真没了，
     *    而日记页那句原话是「已暂时隐藏 —— 数据本身没丢」，说的是假的（L-761）；
     *  · 行没了以后，若 NAS 上那条恰好被删、或重拉那一发失败，用户手里就一点凭证都没有了
     *    （R361 孪生轮已经用同一个坑记过 L-632，只是当时只改了「标记延后清理」，没改「行不许删」）。
     *
     * 现在的口径与 §4 硬要求一致：**不得静默丢行，置行 unreadable**。具体做法：
     *  · `sync_row` 那行原样留着（坏密文照样躺着，不改成空 payload —— 空了会被当「内容为空」推上去）；
     *  · `enc_unread:<表>|<行id>` 记「哪个字段解不开」+ 首次发现时刻（同一份坏法不重复改写，避免每次读库都写一遍）；
     *  · `unread_ts:<表>|<行id>` 记它原来的 `server_updated_at` —— 用户点「从 NAS 重拉」时要靠这个把游标退回去；
     *  · 这一行**继续被排除在淘汰之外**（`countEvictable` 的 NOT EXISTS 早就按这个标记跳过），
     *    真实行回来了才由 [upsertRowGuarded] 在同一事务里清标记，红字才会消失。
     */
    private fun quarantineUnreadable(table: String, rowId: String, fields: List<String>) {
        val key = META_UNREAD_PREFIX + table + "|" + rowId
        val stamp = fields.joinToString(",")
        val prev = meta(key)
        // 同一行反复读、每次坏法都一样 ⇒ 一个字都不写。不这样写，日记页每滚一次就改一次 meta，
        // 证据里的「首次发现时刻」会被刷成最新一帧，事后根本分不清它是哪一轮坏的。
        if (prev != null && prev.substringBefore('@') == stamp) {
            dbg("行仍无法解密（本地副本保留）：$table / $rowId（$stamp）")
            return
        }
        // 第 261 轮：只在**首次发现**时把它原来的 `server_updated_at` 存下来。用户点「从 NAS 重拉」时
        // 只能靠这个时间点把增量游标退回去，否则 `since` 比它新，pull 永远送不下来 —— 告警清零、数据却没回来。
        helper.readableDatabase.rawQuery(
            "SELECT server_updated_at FROM sync_row WHERE table_name = ? AND row_id = ?",
            arrayOf(table, rowId),
        ).use { c ->
            if (c.moveToFirst() && !c.isNull(0)) setMeta(META_UNREAD_TS_PREFIX + table + "|" + rowId, c.getString(0))
        }
        setMeta(key, stamp + "@" + System.currentTimeMillis())
        dbg("行无法解密：本地副本保留、标为 unreadable（不是删除）：$table / $rowId（$stamp）")
    }

    /**
     * 老库里的明文行改写为密文（单事务、幂等、只动敏感字段，`server_updated_at` 一格不动）。
     * 失败的行保留明文，下次启动再试 —— 迁移不能因为一行写不进去就把整个库卡住。
     */
    fun sealLegacyRows(): Int {
        val db = helper.writableDatabase
        var n = 0
        db.beginTransaction()
        try {
            for ((table, fields) in SEC_FIELDS) {
                val pending = ArrayList<Pair<String, String>>()
                db.rawQuery("SELECT row_id, payload FROM sync_row WHERE table_name = ?", arrayOf(table)).use { c ->
                    while (c.moveToNext()) {
                        val id = c.getString(0)
                        val raw = c.getString(1)
                        val sealed = sealRowPayload(table, id, raw)
                        if (sealed != raw) pending += id to sealed
                    }
                }
                for ((id, sealed) in pending) {
                    val cv = ContentValues().apply {
                        put("payload", sealed)
                        put("key_version", LocalCrypto.versionOfPayload(sealed))
                    }
                    db.update("sync_row", cv, "table_name = ? AND row_id = ?", arrayOf(table, id))
                    n++
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        setMeta(META_ENC_ROW, "done")
        // 第 261 轮：同一趟把 v3 标记也落下 —— 扩面之后的库不该再被「v2 已 done」挡住
        setMeta(META_ENC_ROW_V3, "done")
        // 第 264 轮：同一趟把 v4 标记也落下（提醒标题/备注纳入范围之后）
        setMeta(META_ENC_ROW_V4, "done")
        // 第 398 轮：v5 —— 产检指标纳入范围（L-692）之后，老库要再重封一次
        setMeta(META_ENC_ROW_V5, "done")
        if (n > 0) bump()
        return n
    }

    /** 设置页要报的「N 条本地数据无法解密」 */
    fun unreadableCount(): Int =
        scalar("SELECT COUNT(*) FROM meta WHERE k LIKE '$META_UNREAD_PREFIX%'")

    /**
     * 第 376 轮（L-653）：按表报「这一页有 N 条解不开」。
     *
     * 之前只有设置页汇总一处 —— 坏密文行被摘出 `sync_row` 之后，日记页只剩「还没有日记」这种
     * 正常空态，用户翻到这一页会以为日记被删了（R375 实测）。列表页有自己的一份计数才能把话
     * 说在用户当时看的地方。键形如 `enc_unread:diary_entry|<row_id>`，按前缀 + 表名 + '|' 精确匹配。
     */
    fun unreadableCountOf(table: String): Int =
        scalar("SELECT COUNT(*) FROM meta WHERE k LIKE '$META_UNREAD_PREFIX$table|%'")

    /** 按表分组：表中文名 → 条数（设置页按表列出来，用户才知道丢的是哪类数据） */
    fun unreadableByTable(): Map<String, Int> {
        val out = HashMap<String, Int>()
        helper.readableDatabase.rawQuery(
            "SELECT k FROM meta WHERE k LIKE '$META_UNREAD_PREFIX%'",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                val rest = c.getString(0).removePrefix(META_UNREAD_PREFIX)
                val table = rest.substringBefore('|')
                out[tableLabel(table)] = (out[tableLabel(table)] ?: 0) + 1
            }
        }
        return out
    }

    /**
     * 第 253 轮：设置页「本地加密」诊断块的取数（一次查询解决四个问题）——
     *
     * ① 现在写盘用第几版密钥（meta `enc_kek_version`）；
     * ② 敏感表里还有多少行**没封**（`key_version = 0`）—— 迁移没跑完或封失败，等于明文躺在库里；
     * ③ 有多少行用的是**别的版本**（`key_version <> 当前`）—— 将来轮换才出现，出现即说明有旧钥匙在撑；
     * ④ 有多少条 outbox op 没封（用户还没交到 NAS 的那份）。
     *
     * 为什么不把「行数」直接当「安全」：`key_version = 0` 在**非敏感表**上是正常的（清单/饮食本就不加密），
     * 所以②只按 [SEC_FIELDS] 里的表去数，不能全库一刀切。
     */
    data class EncAudit(
        val kekVersion: Int,
        val rowSealed: Int,
        val rowPlainSensitive: Int,
        val rowOtherVersion: Int,
        val outboxSealed: Int,
        val outboxPlain: Int,
        val unreadable: Int,
        val migrationDone: Boolean,
    )

    /**
     * 第 253 轮：给**加列之前就写好**的密文行补 `key_version`。
     *
     * 老库加上这一列时默认值是 0（= 没有密文），可库里明明有一堆 `enc1:` —— 不补的话设置页会报
     * 「N 条敏感行仍是明文」，纯属误报，真出问题时反而没人信。这里只在 `key_version = 0` 且
     * payload 里确实有密文的行上补，**不碰明文行**（它们要等 [sealLegacyRows] 重封）。
     * 逐个 rowid 更新，避免用 payload 当 WHERE（大文本比较慢且转义麻烦）。
     */
    fun backfillKeyVersion(): Int {
        val db = helper.writableDatabase
        var n = 0
        db.beginTransaction()
        try {
            for (t in listOf("sync_row", "outbox")) {
                val pending = ArrayList<Pair<Long, Int>>()
                db.rawQuery(
                    "SELECT rowid, payload FROM $t WHERE key_version = 0 AND payload LIKE ?",
                    arrayOf("%${LocalCrypto.MARK}%"),
                ).use { c ->
                    while (c.moveToNext()) {
                        val ver = LocalCrypto.versionOfPayload(c.getString(1))
                        if (ver > 0) pending += c.getLong(0) to ver
                    }
                }
                for ((rid, ver) in pending) {
                    db.execSQL("UPDATE $t SET key_version = ? WHERE rowid = ?", arrayOf(ver, rid))
                    n++
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return n
    }

    /** 第 336 轮：密钥轮换的结果（给日志与 README 用） */
    data class RotateResult(
        /** `sync_row` 重封的行数 */
        val rows: Int,
        val outbox: Int,
        val conflict: Int,
        val meta: Int,
        /** 重封完之后还剩下多少处旧版（v1）密文；0 = 可以进入删旧钥流程 */
        val v1Left: Int,
        /** 非空 = 整笔回滚了（库一格没动），下次启动再试 */
        val error: String?,
    )

    /**
     * 第 336 轮：密钥轮换 1 → 2 的执行端 —— 把库里**所有** v1 密文用新钥匙重封一遍。
     *
     * 覆盖四处，跟 [LocalCrypto] 的封口点一一对应：
     * `sync_row` 的 `SEC_FIELDS` 字段 / `outbox.payload` / `conflict.detail` / `meta` 里以 `enc1:` 开头的草稿
     * （草稿 AAD 一律 `meta|<键>|payload`）。
     *
     * 四条不变量：
     * ① **单事务**：任一字段解不开（老钥匙丢了 / AAD 被搬过）或封不住，整笔回滚 —— meta 不动、v1 行原样，
     *    下次启动再试；绝不留下「改了一半、剩下解不开」的半截库。
     * ② 只换密文值与 `key_version`，行 id / `server_updated_at` / `local_seq` / `dirty` 一格不动
     *    —— 轮换不是一次本地修订，不该触发补推、也不该让 pull 跳过这一行。
     * ③ 已经就是 v2 的字段跳过（幂等，跑两遍结果一样）。
     * ④ 解不开的行**不删不藏**：回滚后仍是原样，用户看到的是既有的「N 条本地数据无法解密」诊断。
     */
    fun rotateKek(): RotateResult {
        val db = helper.writableDatabase
        var rows = 0
        var outN = 0
        var cfN = 0
        var metaN = 0
        var err: String? = null
        db.beginTransaction()
        try {
            // ① sync_row 的敏感字段
            for ((table, fields) in SEC_FIELDS) {
                val writes = ArrayList<Array<Any>>()
                db.rawQuery("SELECT row_id, payload FROM sync_row WHERE table_name = ?", arrayOf(table)).use { c ->
                    while (c.moveToNext()) {
                        val id = c.getString(0)
                        val raw = c.getString(1) ?: continue
                        if (!raw.contains(LocalCrypto.MARK)) continue
                        val json = JSONObject(raw)
                        var changed = false
                        for (f in fields) {
                            if (!json.has(f.name) || json.isNull(f.name)) continue
                            val cur = json.optString(f.name, "")
                            if (!LocalCrypto.isSealed(cur)) continue
                            if (LocalCrypto.versionOfSealed(cur) >= LocalCrypto.KEY_VERSION) continue
                            val aad = LocalCrypto.rowFieldAad(table, id, f.name)
                            val plain = LocalCrypto.open(aad, cur)
                                ?: throw IllegalStateException("$table/$id/${f.name} 解不开")
                            val resealed = LocalCrypto.seal(aad, plain)
                                ?: throw IllegalStateException("$table/$id/${f.name} 封不住")
                            json.put(f.name, resealed)
                            changed = true
                        }
                        if (!changed) continue
                        val text = json.toString()
                        writes += arrayOf<Any>(text, LocalCrypto.versionOfPayload(text), table, id)
                    }
                }
                for (w in writes) {
                    db.execSQL(
                        "UPDATE sync_row SET payload = ?, key_version = ? WHERE table_name = ? AND row_id = ?",
                        w,
                    )
                    rows++
                }
            }
            // ② outbox 里还没交到 NAS 的那一份（最要紧的一类 —— 丢了就真没了）
            val outWrites = ArrayList<Array<Any>>()
            db.rawQuery(
                "SELECT rowid, table_name, row_id, payload FROM outbox WHERE payload LIKE ?",
                arrayOf("%${LocalCrypto.MARK}%"),
            ).use { c ->
                while (c.moveToNext()) {
                    val rid = c.getLong(0)
                    val t = c.getString(1)
                    val id = c.getString(2)
                    val raw = c.getString(3) ?: continue
                    if (LocalCrypto.versionOfPayload(raw) >= LocalCrypto.KEY_VERSION) continue
                    val aad = LocalCrypto.outboxAad(t, id)
                    val plain = LocalCrypto.open(aad, raw)
                        ?: throw IllegalStateException("outbox/$rid 解不开")
                    val resealed = LocalCrypto.seal(aad, plain)
                        ?: throw IllegalStateException("outbox/$rid 封不住")
                    outWrites += arrayOf<Any>(resealed, LocalCrypto.versionOfSealed(resealed), rid)
                }
            }
            for (w in outWrites) {
                db.execSQL("UPDATE outbox SET payload = ?, key_version = ? WHERE rowid = ?", w)
                outN++
            }
            // ③ 冲突双方那份（detail 是整段 JSON 一起封的）
            val cfWrites = ArrayList<Array<Any>>()
            db.rawQuery(
                "SELECT id, detail FROM conflict WHERE detail LIKE ?",
                arrayOf("%${LocalCrypto.MARK}%"),
            ).use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0) ?: continue
                    val raw = c.getString(1) ?: continue
                    if (LocalCrypto.versionOfSealed(raw) >= LocalCrypto.KEY_VERSION) continue
                    val aad = conflictAad(id)
                    val plain = LocalCrypto.open(aad, raw)
                        ?: throw IllegalStateException("conflict/$id 解不开")
                    val resealed = LocalCrypto.seal(aad, plain)
                        ?: throw IllegalStateException("conflict/$id 封不住")
                    cfWrites += arrayOf<Any>(resealed, id)
                }
            }
            for (w in cfWrites) {
                db.execSQL("UPDATE conflict SET detail = ? WHERE id = ?", w)
                cfN++
            }
            // ④ meta 里的草稿（长表单填一半被杀进程时唯一的那份）
            val metaWrites = ArrayList<Array<Any>>()
            db.rawQuery(
                "SELECT k, v FROM meta WHERE v LIKE ?",
                arrayOf("${LocalCrypto.MARK}%"),
            ).use { c ->
                while (c.moveToNext()) {
                    val k = c.getString(0) ?: continue
                    val raw = c.getString(1) ?: continue
                    if (LocalCrypto.versionOfSealed(raw) >= LocalCrypto.KEY_VERSION) continue
                    val aad = "meta|$k|payload"
                    val plain = LocalCrypto.open(aad, raw)
                        ?: throw IllegalStateException("meta/$k 解不开")
                    val resealed = LocalCrypto.seal(aad, plain)
                        ?: throw IllegalStateException("meta/$k 封不住")
                    metaWrites += arrayOf<Any>(resealed, k)
                }
            }
            for (w in metaWrites) {
                db.execSQL("UPDATE meta SET v = ? WHERE k = ?", w)
                metaN++
            }
            db.setTransactionSuccessful()
        } catch (e: Throwable) {
            err = (e.message ?: e.javaClass.simpleName)
        } finally {
            db.endTransaction()
        }
        if (err != null) {
            dbg("密钥轮换中止（整笔回滚）：$err")
            return RotateResult(0, 0, 0, 0, oldVersionLocations(), err)
        }
        val v1Left = oldVersionLocations()
        setMeta("enc_kek_version", LocalCrypto.KEY_VERSION.toString())
        setMeta(
            "enc_kek_rotate_last_v1",
            JSONObject()
                .put("at", System.currentTimeMillis())
                .put("rows", rows)
                .put("outbox", outN)
                .put("conflict", cfN)
                .put("meta", metaN)
                .put("v1_left", v1Left)
                .toString(),
        )
        if (v1Left == 0) setMeta(META_KEK_V1_RETIRE_READY, System.currentTimeMillis().toString())
        bump()
        return RotateResult(rows, outN, cfN, metaN, v1Left, null)
    }

    /**
     * 第 336 轮：库里还有多少**处**旧版（v1）密文。
     *
     * 行级数 `key_version`（authoritative，写盘时就落），冲突与 meta 没有这一列，按密文首字节现算。
     * 这个数只服务一件事：**归零才允许删旧钥匙**。
     */
    fun oldVersionLocations(): Int {
        val db = helper.readableDatabase
        var n = 0
        for (t in listOf("sync_row", "outbox")) {
            db.rawQuery(
                "SELECT COUNT(*) FROM $t WHERE key_version > 0 AND key_version < ?",
                arrayOf(LocalCrypto.KEY_VERSION.toString()),
            ).use { c -> if (c.moveToFirst()) n += c.getInt(0) }
        }
        db.rawQuery(
            "SELECT detail FROM conflict WHERE detail LIKE ?",
            arrayOf("%${LocalCrypto.MARK}%"),
        ).use { c ->
            while (c.moveToNext()) {
                if (LocalCrypto.versionOfSealed(c.getString(0)) < LocalCrypto.KEY_VERSION) n++
            }
        }
        db.rawQuery("SELECT v FROM meta WHERE v LIKE ?", arrayOf("${LocalCrypto.MARK}%")).use { c ->
            while (c.moveToNext()) {
                if (LocalCrypto.versionOfSealed(c.getString(0)) < LocalCrypto.KEY_VERSION) n++
            }
        }
        return n
    }

    /**
     * 第 336 轮：删旧钥匙（不可逆）的最后一道闸 —— 只在「库里一处 v1 密文都没有」时动手。
     * 返回 `1` 刚删掉 / `0` 本来就没这把钥匙 / `-1` 还有残留，没删。
     */
    fun retireKekV1IfClean(): Int {
        if (oldVersionLocations() > 0) return -1
        if (!LocalCrypto.v1KeyExists()) return 0
        return if (LocalCrypto.retireV1Key()) 1 else 0
    }

    fun encAudit(): EncAudit {
        val cur = meta("enc_kek_version")?.toIntOrNull() ?: LocalCrypto.KEY_VERSION
        // 「敏感行还是明文」的真正定义是：这一行里**有非空的敏感字段，而且它是明文**。
        // 只按 `key_version = 0` 数会误报 —— 没量体温/没写备注的行本来就没有东西可封
        // （真机 255 行里有 9 行属于这种：字段在，值是 `""` 或 `null`）；只按「字段存在」也会误报。
        // 所以逐字段按类型判：字符串要有非空值且不是 `enc1:`；数字要有值且不是 `enc1:` 字符串。
        val conds = ArrayList<String>()
        for ((table, fields) in SEC_FIELDS) {
            for (f in fields) {
                val key = "%\"${f.name}\":"
                conds += if (f.numeric) {
                    "(table_name = '$table' AND payload LIKE '$key%' " +
                        "AND payload NOT LIKE '${key}\"%' AND payload NOT LIKE '${key}null%')"
                } else {
                    "(table_name = '$table' AND payload LIKE '$key\"_%' " +
                        "AND payload NOT LIKE '$key\"\"%' AND payload NOT LIKE '$key\"${LocalCrypto.MARK}%')"
                }
            }
        }
        // 注意：这里的每条 SQL 都自己带占位符，**不能**再统一追加参数 —— 参数个数对不上会让
        // rawQuery 直接抛 IllegalArgumentException（第 253 轮第一版就是这样在设置页崩了一次）。
        fun count(sql: String, vararg a: String): Int =
            helper.readableDatabase.rawQuery(sql, arrayOf(*a)).use { c ->
                if (c.moveToFirst()) c.getInt(0) else 0
            }
        return EncAudit(
            kekVersion = cur,
            rowSealed = count("SELECT COUNT(*) FROM sync_row WHERE key_version > 0"),
            rowPlainSensitive = if (conds.isEmpty()) 0 else count(
                "SELECT COUNT(*) FROM sync_row WHERE key_version = 0 AND (" + conds.joinToString(" OR ") + ")",
            ),
            rowOtherVersion = count(
                "SELECT COUNT(*) FROM sync_row WHERE key_version > 0 AND key_version <> ?",
                cur.toString(),
            ),
            outboxSealed = count("SELECT COUNT(*) FROM outbox WHERE key_version > 0"),
            outboxPlain = count("SELECT COUNT(*) FROM outbox WHERE payload IS NOT NULL AND key_version = 0"),
            unreadable = unreadableCount(),
            migrationDone = meta(META_ENC_ROW) == "done",
        )
    }

    /**
     * 用户点「从 NAS 重拉这几行」时：删掉这些已隔离的本地副本 + 清标记，然后由调用方触发同步。
     * 有 outbox 未推改动的行**不删**（那里面有用户还没交到 NAS 的编辑），返回实际清掉的行数。
     */
    fun dropUnreadableRows(): UnreadDrop {
        val keys = ArrayList<String>()
        helper.readableDatabase.rawQuery(
            "SELECT k FROM meta WHERE k LIKE '$META_UNREAD_PREFIX%'",
            null,
        ).use { c ->
            while (c.moveToNext()) keys += c.getString(0)
        }
        var dropped = 0
        var keptInConflict = 0
        // 第 362 轮：这次点下去「要等 NAS 送回来」的行（table|rowId → 隔离时的 server_updated_at）
        val waiting = JSONObject()
        // 第 261 轮真跑踩到的坑：删掉本地副本 + 清标记之后，**增量 pull 根本拉不回这几行** ——
        // `since` 游标停在最新处，而这些行的 `updated_at` 比游标旧。结果就是告警清零、
        // 数据却没回来，用户以为"重拉好了"，实际少一条。所以这里顺手把游标退回到
        // 这些行里最旧的那个 `server_updated_at`，下一轮 pull 用 `updated_at >= since` 就会带上它们。
        var earliest: String? = null
        for (k in keys) {
            val rest = k.removePrefix(META_UNREAD_PREFIX)
            val table = rest.substringBefore('|')
            val rowId = rest.substringAfter('|')
            val busy = helper.readableDatabase.rawQuery(
                "SELECT (SELECT COUNT(*) FROM outbox WHERE table_name = ? AND row_id = ?) AS o," +
                    " (SELECT COUNT(*) FROM conflict WHERE table_name = ? AND row_id = ?) AS c",
                arrayOf(table, rowId, table, rowId),
            ).use { c -> if (c.moveToFirst()) c.getInt(0) + c.getInt(1) else 0 }
            if (busy > 0) {
                // 第 359 轮（L-630）：冲突未解决期间 pull 冻结这一行，删了就再拉不回来 ——
                // 这种行**保留**，标记也保留（设置页继续报它），先让用户把冲突处理掉。
                keptInConflict++
                continue
            }
            if (table == "conflict") {
                // 第 362 轮：`enc_unread:conflict|<id>` 是「冲突详情这份密文解不开」，修法是把那条冲突
                // 处理掉（resolve 会重写 detail），不是删行 —— 别把它混进「重拉」里一起清标记。
                keptInConflict++
                continue
            }
            // 行在隔离那一刻就已经删了，这里通常只剩「隔离时存下来的时间点」可读
            val ts = meta(META_UNREAD_TS_PREFIX + table + "|" + rowId)?.takeIf { it.isNotBlank() }
                ?: helper.readableDatabase.rawQuery(
                    "SELECT server_updated_at FROM sync_row WHERE table_name = ? AND row_id = ?",
                    arrayOf(table, rowId),
                ).use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getString(0) else null }
            if (ts != null && (earliest == null || ts < earliest)) earliest = ts
            helper.writableDatabase.delete("sync_row", "table_name = ? AND row_id = ?", arrayOf(table, rowId))
            dropped++
            // 第 362 轮（L-632 的修法）：**不清** `enc_unread:` 标记 —— 只删本地副本。
            // 标记留到「这一行真的又落回 sync_row」之后才由 [settleUnreadRepull] 清掉；
            // 否则这一发 pull 失败（断网 / NAS 不在 / 超时）就变成「红字没了、数据也没了」。
            waiting.put(table + "|" + rowId, JSONObject().put("ts", ts ?: "").put("tries", 0))
        }
        if (dropped > 0) {
            // 与上一批「还在等的行」合并（tries 要继承，不能每点一次就从 0 重数）
            val old = meta(META_UNREAD_REPULL)?.let { runCatching { JSONObject(it) }.getOrNull() }
            val merged = JSONObject()
            if (old != null) old.keys().forEach { k ->
                merged.put(k, old.optJSONObject(k) ?: JSONObject())
            }
            waiting.keys().forEach { k ->
                val fresh = waiting.optJSONObject(k) ?: JSONObject()
                fresh.put("tries", merged.optJSONObject(k)?.optInt("tries", 0) ?: 0)
                merged.put(k, fresh)
            }
            setMeta(META_UNREAD_REPULL, merged.toString())
            val cur = meta(SyncEngine.META_SINCE)
            if (earliest != null && (cur.isNullOrBlank() || cur > earliest)) {
                setMeta(SyncEngine.META_SINCE, earliest)
                dbg("重拉解密失败行：游标退回到 $earliest（下一次同步会把 $dropped 行重新拉下来；标记等它们回来才清）")
            }
            bump()
        }
        return UnreadDrop(dropped, keptInConflict)
    }

    /**
     * 第 362 轮（L-632）：重拉的收尾 —— 只有**这一轮真的跑完且没报错**，才把「已经回来了」的行清标记。
     *
     * 现场（R361 孪生轮）：点「从 NAS 重拉」时 NAS 侧刚好不在（`err=连接超时`），旧代码在发起同步**之前**
     * 就把标记清掉、把本地副本删掉 ⇒ 设置页红字消失、`diary_entry 0 行`、界面一句解释都没有。
     * 现在的口径：标记 = 「这一行本地没有 / 读不出来」这个**事实**，事实没改变就不许清。
     *  · `ok=false`：一个标记都不动，只写 `enc_unread_repull_last_v1`（设置页照着它说「上次没拉成」）；
     *  · `ok=true` 且这一行已在 `sync_row` 里：清标记（行回来了，红字该消失）；
     *  · `ok=true` 但这一行仍不在：计一轮，连续两轮成功都不在 ⇒ 判「NAS 上也没有这一行了」，清标记并留日志。
     */
    fun settleUnreadRepull(ok: Boolean, err: String?, kind: String? = null): Int {
        val raw = meta(META_UNREAD_REPULL) ?: return 0
        val pending = runCatching { JSONObject(raw) }.getOrNull() ?: return 0
        if (pending.length() == 0) {
            setMeta(META_UNREAD_REPULL, null)
            return 0
        }
        val left = JSONObject()
        var settled = 0
        var gaveUp = 0
        pending.keys().forEach { k ->
            val entry = pending.optJSONObject(k) ?: return@forEach
            if (!ok) {
                left.put(k, entry)
                return@forEach
            }
            val table = k.substringBefore('|')
            val rowId = k.substringAfter('|')
            val back = helper.readableDatabase.rawQuery(
                "SELECT COUNT(*) FROM sync_row WHERE table_name = ? AND row_id = ?",
                arrayOf(table, rowId),
            ).use { c -> if (c.moveToFirst()) c.getInt(0) > 0 else false }
            if (back) {
                setMeta(META_UNREAD_PREFIX + k, null)
                setMeta(META_UNREAD_TS_PREFIX + k, null)
                settled++
                return@forEach
            }
            val tries = entry.optInt("tries", 0) + 1
            if (tries >= 2) {
                setMeta(META_UNREAD_PREFIX + k, null)
                setMeta(META_UNREAD_TS_PREFIX + k, null)
                gaveUp++
                return@forEach
            }
            entry.put("tries", tries)
            left.put(k, entry)
        }
        setMeta(META_UNREAD_REPULL, if (left.length() == 0) null else left.toString())
        setMeta(
            META_UNREAD_REPULL_LAST,
            JSONObject()
                .put("ok", ok)
                .put("at", System.currentTimeMillis())
                .put("settled", settled)
                .put("gaveUp", gaveUp)
                .put("left", left.length())
                .put("err", err ?: "")
                // 第 385 轮：只存一句 err 文本，界面就没法判断「该不该让用户再点」。
                // kind 取 net/Errors.kt 的 FailKind 名（Offline / ServerDown / Auth / Signature /
                // Rejected / Tls / Unknown），红条与设置页按它选建议，不解析 err 里的中文。
                .put("kind", kind ?: "")
                .toString(),
        )
        // 无论成没成都通知界面一次：设置页那句「上次重拉没成功…」读的就是这条 meta，
        // 不 bump 的话用户停在设置页看到的仍是点按钮之前那一帧（第 362 轮自测踩到）。
        bump()
        if (ok) {
            dbg("重拉收尾：回来 $settled 行（标记已清），仍缺 ${left.length()} 行，判 NAS 上也没有 $gaveUp 行")
        } else {
            dbg("重拉没成功（${err ?: "未知"}）：${left.length()} 行标记保留，等下一次同步成功再清")
        }
        return settled
    }

    /** 「从 NAS 重拉」的结果：清掉了几行、因为还在冲突/待推里而保留了几行（第 359 轮 L-630）。 */
    data class UnreadDrop(val dropped: Int, val keptInConflict: Int)

    // ---------------- sync_row ----------------

    /**
     * 写一行到本地镜像。
     *
     * 第 246 轮：`localChange = true` 表示**本地改出来的内容**（用户编辑 / 勾选 / 新建），
     * 此时 `local_seq + 1` 且 `dirty = 1`；`false` 表示**服务端送来的内容**（pull / GET 回读），
     * 原样保留本地的 `local_seq` 与 `dirty`，不得把用户的未提交状态抹掉。
     *
     * 为什么光有 `server_updated_at` 不够：它只答「NAS 这一行最新版是什么」，答不了
     * 「本地这一行有没有改过还没确认」。「推了但回执没到」的行走完 push 后 op 已被删、
     * `server_updated_at` 还是旧值，下一次 pull 就会把用户刚写的内容覆盖掉。`local_seq`
     * 就是用来分辨这两种情况的：pull 期间它变了 ⇒ 这行本地改过 ⇒ 不覆盖。
     */
    fun upsertRow(
        table: String,
        id: String,
        payload: String,
        serverUpdatedAt: String?,
        localChange: Boolean = false,
    ) {
        // 第 242 轮：敏感字段落盘加密（日记正文/产检备注/用药/指标/相册路径/产后正文）
        val sealed = sealRowPayload(table, id, payload)
        val (prevSeq, prevDirty) = rowState(table, id)
        val cv = ContentValues().apply {
            put("table_name", table)
            put("row_id", id)
            put("payload", sealed)
            put("server_updated_at", serverUpdatedAt)
            put("local_seq", if (localChange) prevSeq + 1 else prevSeq)
            put("dirty", if (localChange) 1 else prevDirty)
            // 第 253 轮：行级密钥版本（0=这格没有密文）
            put("key_version", LocalCrypto.versionOfPayload(sealed))
        }
        helper.writableDatabase.insertWithOnConflict("sync_row", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        bump()
    }

    /**
     * 第 407 轮：本地改动的「行内容 + 排队 op」**一次事务落盘**（§5「先本地事务 + 密文落盘再推送」）。
     *
     * 原来 `Repository.enqueueUpsert` 分三步、各是一个写事务：`upsertRow` → `dropPendingOps` → `enqueue`。
     * 三步之间进程被杀，库会停在半成品上，最坏的一段是「旧 op 已经被 `dropPendingOps` 吃掉、新 op 还没写」
     * —— 那一瞬间这条改动在库里**没有任何可补推的副本**（行虽然 dirty，但 R321 的幽灵行修补只认
     * 「dirty 且一条 op 都没有」，此时同样救得回来，可一旦 drop 之后 upsert 之前被杀就连行都是旧的）。
     * 并成一个事务后只有两种结果：全在（行是新值、dirty=1、一条 pending op），或全不在（回到改之前，
     * 用户再点一次即可）—— 不存在「界面说改了、库里没有」。
     *
     * 加密仍在事务内做：这是**一行改动的短事务**（毫秒级），与第 372 轮说的 pull 长事务不同。
     */
    fun applyLocalUpsert(table: String, rowId: String, payload: String, base: String?, op: OutboxOp) {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            upsertRow(table, rowId, payload, base, localChange = true)
            dropPendingOps(table, rowId)
            enqueue(op)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        // 第 409 轮：用户写的刷新不能被同步那一轮的批处理折叠住（见 bumpUserWrite）
        bumpUserWrite()
        bumpOutbox()
    }

    /** 删除同理：`dropPendingOps` + 排 delete op 必须同事务，不能出现「旧 op 没了、新 op 还没建」的真空 */
    fun applyLocalDelete(table: String, rowId: String, op: OutboxOp) {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            dropPendingOps(table, rowId)
            enqueue(op)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bumpUserWrite()
        bumpOutbox()
    }

    /**
     * 第 372 轮：**pull 写回的唯一入口** —— 判据与写回放在**同一个事务**里，不再「先查再写」。
     *
     * 为什么必须同事务：旧的写法是 `isLocallyDirty()` 查一遍、再 `upsertRow()` 写一遍。
     * 两步之间用户可能在另一个线程改了同一行（点勾选、填数字都在主线程写库），
     * 查的时候不脏、写的时候已经脏了 —— 刚敲进去的内容就被 NAS 上一版盖掉。
     * 把它并成一个写事务后，SQLite 的写锁保证判断与写之间插不进第二个写事务；
     * 「pull 期间本地新建/改动的行」这条用例（README 第 370 轮列的缺口）才真的有代码兜底。
     *
     * 判据沿用 §3 的行状态不变量三者任一：`dirty = 1` / outbox 里还有这一行的 op
     * （`hasPending` 口径：pending、conflict、以及失败的 delete）/ conflict 表里有未解决冲突。
     * 写回时**原样保留**本地 `local_seq` 与 `dirty`（服务端内容不许改写本地修订号）。
     *
     * @return true = 已写回；false = 本地有未提交改动，跳过（调用方记账即可）。
     */
    fun upsertRowGuarded(table: String, id: String, payload: String, serverUpdatedAt: String?): Boolean {
        // 加密在事务外做：Keystore 调用不该占着写锁
        val sealed = sealRowPayload(table, id, payload)
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            val (prevSeq, prevDirty) = rowState(table, id)
            val dirty = prevDirty == 1
            val hasOp = db.rawQuery(
                "SELECT 1 FROM outbox WHERE table_name = ? AND row_id = ? " +
                    "AND (state IN ('pending','conflict') OR (state = 'error' AND op = 'delete')) LIMIT 1",
                arrayOf(table, id),
            ).use { it.moveToFirst() }
            val hasConflict = db.rawQuery(
                "SELECT 1 FROM conflict WHERE table_name = ? AND row_id = ? LIMIT 1",
                arrayOf(table, id),
            ).use { it.moveToFirst() }
            if (dirty || hasOp || hasConflict) {
                db.setTransactionSuccessful()
                return false
            }
            val cv = ContentValues().apply {
                put("table_name", table)
                put("row_id", id)
                put("payload", sealed)
                put("server_updated_at", serverUpdatedAt)
                put("local_seq", prevSeq)
                put("dirty", prevDirty)
                put("key_version", LocalCrypto.versionOfPayload(sealed))
            }
            db.insertWithOnConflict("sync_row", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            // 第 447 轮（L-761 收口）：这一行是刚从 NAS 拉回来的**新密文**，之前那条「解不开」标记
            // 到这一刻才算事实改变 —— 与写回同一个事务清掉，界面上的「N 条本地数据无法解密」
            // 与日记页红条才会跟着一起消失（以前只有点过「从 NAS 重拉」才由 settleUnreadRepull 清，
            // 而普通 pull 把行换回来时标记会一直挂着，红字说「还有 1 条」、点进日记页却好好的）。
            db.delete(
                "meta",
                "k = ? OR k = ?",
                arrayOf(META_UNREAD_PREFIX + table + "|" + id, META_UNREAD_TS_PREFIX + table + "|" + id),
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bump()
        return true
    }

    /** 本地修订号 + 脏标记（行不在本地时给 0 / 0） */
    private fun rowState(table: String, rowId: String): Pair<Int, Int> =
        helper.readableDatabase.rawQuery(
            "SELECT local_seq, dirty FROM sync_row WHERE table_name = ? AND row_id = ?",
            arrayOf(table, rowId)
        ).use { c ->
            if (c.moveToFirst()) (c.getInt(0) to c.getInt(1)) else (0 to 0)
        }

    /**
     * 这一行本地是不是有「还没被 NAS 确认」的改动 —— 有就不许 pull 覆盖。
     *
     * 三个来源任一成立即算脏：①`dirty = 1`（本地改过、回执未到）；
     * ②outbox 里还有这一行的 op（任何状态，含 conflict / error）；
     * ③conflict 表里还有这一行的未解决冲突。
     * 三者必须一起看：只查 outbox 会漏「op 已删但回执丢」的第 ① 种（正是本轮要补的洞）。
     */
    fun isLocallyDirty(table: String, rowId: String): Boolean {
        if (rowState(table, rowId).second == 1) return true
        if (hasPending(table, rowId)) return true
        return helper.readableDatabase.rawQuery(
            "SELECT 1 FROM conflict WHERE table_name = ? AND row_id = ? LIMIT 1",
            arrayOf(table, rowId)
        ).use { it.moveToFirst() }
    }

    /**
     * 只把本地记的「NAS 这一行的版本号」改掉，不动 payload、不产生 op（第 142 轮）。
     *
     * 用在「巡检发现内容其实一样、只是版本号旧了」的行上。为什么必须修：`enqueueUpsert` 拿
     * `serverUpdatedAt` 当 `base_updated_at` 发给服务端，版本号旧了就会让下一次正常编辑被判成冲突
     * —— 用户明明是按顺序改的，却要进冲突页选一遍。
     *
     * @return 1 = 改到了；0 = 这一行已经不在本地（期间被删/被覆盖），调用方按成功处理即可。
     */
    fun setServerUpdatedAt(table: String, rowId: String, ts: String): Int {
        val cv = ContentValues().apply { put("server_updated_at", ts) }
        val n = helper.writableDatabase.update(
            "sync_row", cv, "table_name = ? AND row_id = ?", arrayOf(table, rowId)
        )
        if (n > 0) bump()
        return n
    }

    /** push 回执里的一条 applied：服务端给的落库后版本 + 发起它的 op（用于把飞行途中新排的 op 抬基准）。 */
    data class AppliedRow(
        val table: String,
        val rowId: String,
        val updatedAt: String,
        val opId: String,
        val oldBase: String?,
        /** 本地这一行原来的 id（业务键归并时服务端会把它落在别的 id 上） */
        val localRowId: String? = null,
    )

    /**
     * 第 247 轮：业务键归并后，服务端把这一行落在**另一个 id** 上（`daily_record` 一天一条，
     * 本地新建的 id 与网页端已存在的行不同）。本地必须跟着换 id，否则同一天在库里留两条，
     * 而网页 by-date 只回一条 —— 用户在网页上看不见手机记的内容。
     *
     * 为什么不能只改 row_id 列：`sync_row.payload` 与 `outbox.payload` 都是密文，
     * AAD 绑定 `表|行id|字段`。换 id 必须解回明文、再按新 AAD 重新封；只改列会让这些字段永远解不开。
     *
     * 目标 id 那一行本地还**脏**时不做（两份未提交改动合并不该由同步层擅自决定）。
     */
    fun adoptServerId(table: String, fromId: String, toId: String): Boolean {
        if (fromId == toId) return false
        if (isLocallyDirty(table, toId)) {
            dbg("放弃改挂：$table/$toId 本地还有未提交改动")
            return false
        }
        val db = helper.writableDatabase
        var ok = false
        db.beginTransaction()
        try {
            var payload: String? = null
            var su: String? = null
            var seq = 0
            db.rawQuery(
                "SELECT payload, server_updated_at, local_seq FROM sync_row WHERE table_name = ? AND row_id = ?",
                arrayOf(table, fromId),
            ).use { c ->
                if (c.moveToFirst()) {
                    payload = c.getString(0)
                    su = if (c.isNull(1)) null else c.getString(1)
                    seq = c.getInt(2)
                }
            }
            val raw = payload
            if (raw != null) {
                val json = runCatching { JSONObject(raw) }.getOrNull()
                if (json != null) {
                    json.put("id", toId)
                    SEC_FIELDS[table]?.forEach { f ->
                        if (!json.has(f.name) || json.isNull(f.name)) return@forEach
                        val stored = json.optString(f.name, "")
                        if (!LocalCrypto.isSealed(stored)) return@forEach
                        val plain = LocalCrypto.open(LocalCrypto.rowFieldAad(table, fromId, f.name), stored)
                        if (plain == null) {
                            json.remove(f.name) // 解不开就不留半截密文（与 openRowPayload 同口径）
                            return@forEach
                        }
                        val resealed = LocalCrypto.seal(LocalCrypto.rowFieldAad(table, toId, f.name), plain)
                        json.put(f.name, resealed ?: plain)
                    }
                    db.delete("sync_row", "table_name = ? AND row_id = ?", arrayOf(table, toId))
                    val cv = ContentValues().apply {
                        put("table_name", table)
                        put("row_id", toId)
                        put("payload", json.toString())
                        put("server_updated_at", su)
                        put("local_seq", seq)
                        put("dirty", 0)
                        put("key_version", LocalCrypto.versionOfPayload(json.toString()))
                    }
                    db.insertWithOnConflict("sync_row", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
                }
                db.delete("sync_row", "table_name = ? AND row_id = ?", arrayOf(table, fromId))
            }
            // 还排着的其它 op（同一行的第二次改动）也挂到新 id 上；基准由 applyPushReceipt 随后抬
            db.rawQuery(
                "SELECT op_id, payload FROM outbox WHERE table_name = ? AND row_id = ?",
                arrayOf(table, fromId),
            ).use { c ->
                val pend = ArrayList<Pair<String, String?>>()
                while (c.moveToNext()) pend += (c.getString(0) to if (c.isNull(1)) null else c.getString(1))
                for ((opId, stored) in pend) {
                    var plain = stored
                    if (stored != null) plain = LocalCrypto.open(LocalCrypto.outboxAad(table, fromId), stored) ?: stored
                    if (plain != null) {
                        val j = runCatching { JSONObject(plain) }.getOrNull()
                        if (j != null) { j.put("id", toId); plain = j.toString() }
                    }
                    val cv = ContentValues().apply {
                        put("row_id", toId)
                        val moved = plain?.let { LocalCrypto.seal(LocalCrypto.outboxAad(table, toId), it) ?: it }
                        put("payload", moved)
                        put("key_version", LocalCrypto.versionOfSealed(moved))
                    }
                    db.update("outbox", cv, "op_id = ?", arrayOf(opId))
                }
            }
            db.setTransactionSuccessful()
            ok = true
        } catch (e: Exception) {
            dbg("改挂服务端 id 失败：$table / $fromId → $toId（${e.javaClass.simpleName}: ${e.message}）")
        } finally {
            db.endTransaction()
        }
        if (ok) { bump(); bumpOutbox() }
        return ok
    }

    /**
     * 第 240 轮：把一次 push 的「成功回执」**在一个事务里**落到本地。
     *
     * 为什么必须是一个事务：删 outbox 与写 `server_updated_at` 原来分两次调用（先 `removeOp`、
     * 后 `setServerUpdatedAt`），中间只要进程被杀 / OOM / 用户强退，就会出现
     * 「op 没了、基准还是旧版」的行 —— 下次用户改同一行时拿旧 base 去推，服务端判冲突，
     * 而这个「更新的版本」正是用户自己刚推上去的那一版。结果是无辜弹出冲突页。
     * 反过来先写基准再删 op 也不安全：中途死掉会留下一条已 applied 的 op 重发，
     * 服务端虽按 op_id 幂等（`sync_receipt`），但客户端会白跑一轮。
     * 两者放进同一个事务后，只有「op 已删 ∧ 基准已抬」同时生效或同时不生效，不存在半截状态。
     *
     * @return 受影响行数（删掉的 op 数 + 抬到基准的行数），仅用于日志与进度判断。
     */
    fun applyPushReceipt(removeOpIds: Collection<String>, rows: List<AppliedRow>): Int {
        if (removeOpIds.isEmpty() && rows.isEmpty()) return 0
        val db = helper.writableDatabase
        var touched = 0
        db.beginTransaction()
        try {
            // 第 321 轮（孪生）：**只回 `applied`、不回 `applied_rows` 的表**（服务端那一行没有
            // `updated_at` 列，典型是追加表 `contraction` / `contraction_session`）走不到下面
            // 那段「写 server_updated_at + 清 dirty」。它们的结果是：op 被删了，`dirty` 却永远
            // 停在 1 —— 于是 ①`pendingCount` 看不见、②补推带不走、③pull 永远跳过这行、
            // ④淘汰永远不敢删（`EVICT_WHERE` 要求 dirty = 0）。真机库里就是这么攒下两条
            // 「dirty = 1 但没有 op」的幽灵行（宫缩会话 + 一条宫缩明细）。
            // 做法：删 op 之前先记下它属于哪一行，凡是不在 `applied_rows` 覆盖里的，
            // 事务里把该行 dirty 清 0（只清 `server_updated_at IS NULL` 的行，避免误清
            // 「另一版已同步、这一版还没」的行）。
            val covered = HashSet<Pair<String, String>>()
            for (r in rows) {
                covered += r.table to r.rowId
                r.localRowId?.takeIf { it.isNotEmpty() }?.let { covered += r.table to it }
            }
            val orphanClear = ArrayList<Pair<String, String>>()
            for (opId in removeOpIds) {
                db.rawQuery(
                    "SELECT table_name, row_id FROM outbox WHERE op_id = ?",
                    arrayOf(opId),
                ).use { c ->
                    if (c.moveToFirst()) {
                        val key = c.getString(0) to c.getString(1)
                        if (key !in covered) orphanClear += key
                    }
                }
                db.delete("outbox", "op_id = ?", arrayOf(opId))
            }
            for (r in rows) {
                // 第 247 轮：业务键归并（服务端落在另一个 id 上）时先把本地行改挂过去。
                // 必须在写 server_updated_at 之前：改挂会重建 sync_row 行，之后按新 id 写才对得上。
                val local = r.localRowId
                if (!local.isNullOrEmpty() && local != r.rowId) {
                    adoptServerId(r.table, local, r.rowId)
                }
                // 第 246 轮：回执到手即「这一版已在 NAS 上」→ 清 dirty（`local_seq` 不动，
                // 它只增不减：pull 靠它比「这行在我这轮拉取期间有没有被本地改写」）
                val cv = ContentValues().apply {
                    put("server_updated_at", r.updatedAt)
                    put("dirty", 0)
                }
                val n = db.update(
                    "sync_row", cv, "table_name = ? AND row_id = ?", arrayOf(r.table, r.rowId)
                )
                if (n > 0) touched++
                // 只抬「基准正好等于刚 applied 那条 op 的 base」的 op：那证明它是基于我们自己的版本改的。
                // 期间家人改过（服务端已到更新的版本）就不抬，仍旧按冲突让人选。
                if (!r.oldBase.isNullOrEmpty() && r.updatedAt.isNotBlank()) {
                    db.execSQL(
                        "UPDATE outbox SET base_updated_at = ? " +
                            "WHERE table_name = ? AND row_id = ? AND state = 'pending' AND base_updated_at = ?",
                        arrayOf<Any>(r.updatedAt, r.table, r.rowId, r.oldBase)
                    )
                }
            }
            // 追加表那条补丁（见方法头注释）：回执已到、但服务端不回 `applied_rows` 的行，
            // 在这一行没有别的 op 挂着时，把 dirty 清 0 —— 它确实已经在 NAS 上了。
            for ((table, rowId) in orphanClear) {
                val still = db.rawQuery(
                    "SELECT 1 FROM outbox WHERE table_name = ? AND row_id = ? LIMIT 1",
                    arrayOf(table, rowId),
                ).use { it.moveToFirst() }
                if (still) continue
                val n = db.update(
                    "sync_row",
                    ContentValues().apply { put("dirty", 0) },
                    "table_name = ? AND row_id = ? AND server_updated_at IS NULL",
                    arrayOf(table, rowId),
                )
                if (n > 0) touched++
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bump()
        return removeOpIds.size + touched
    }

    /**
     * 第 247 轮：`daily_record` 一天只能有一条 —— 按 `(pregnancy_id, record_date)` 归并本地行。
     *
     * 为什么需要这一步：修复前的历史数据（以及别的设备老版本推上来的数据）在库里就是
     * 「同一天两行、id 不同」，网页 by-date 只回其中一条。push 侧已经按业务键归并，
     * 但**已经存在**的重复行得在拉取后清一次，否则 App 上同一天仍然显示两条。
     *
     * 保留谁：`server_updated_at` 最新的那条（都有就比字符串，SQLite 的时间戳是同一种格式）；
     * 有未提交改动（dirty / outbox / conflict）的一律不删 —— 那可能正是用户刚改的那份。
     *
     * @return 删掉的行数（只用于日志）
     */
    fun dropDailyDuplicates(): Int {
        data class Cand(val id: String, val ts: String)
        val byKey = HashMap<String, MutableList<Cand>>()
        helper.readableDatabase.rawQuery(
            "SELECT row_id, payload, server_updated_at FROM sync_row WHERE table_name = 'daily_record'",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0)
                val json = runCatching { JSONObject(c.getString(1)) }.getOrNull() ?: continue
                val pid = json.optString("pregnancy_id", "")
                val date = json.optString("record_date", "").ifBlank { json.optString("date", "") }
                if (pid.isBlank() || date.length < 10) continue
                val ts = if (c.isNull(2)) "" else c.getString(2)
                byKey.getOrPut("$pid|$date") { ArrayList(2) }.add(Cand(id, ts))
            }
        }
        var dropped = 0
        for ((_, list) in byKey) {
            if (list.size < 2) continue
            val keep = list.maxByOrNull { it.ts } ?: continue
            for (row in list) {
                if (row.id == keep.id) continue
                if (isLocallyDirty("daily_record", row.id)) continue
                deleteRow("daily_record", row.id)
                dropped++
            }
        }
        if (dropped > 0) dbg("daily_record 同一天重复行已归并：删掉 $dropped 条")
        return dropped
    }

    /**
     * 孪生轮 T7（2026-12-23）：本地 `pregnancy` 表只留一条 `is_active=1`。
     *
     * 为什么需要：新建 / 切换档案后，旧行的 `is_active` 要等「服务端那次改动被 pull 下来」才变 0；
     * 中间这段窗口里本地会同时存在两条 `is_active=1`。取用侧（`Repository.pregnancy()`）已在
     * 孪生轮 T6 改成按 `server_updated_at` 取最新，但**落盘那格没清** —— 设置页「孕期管理」
     * 会同时显示两条在用，任何绕过 `pregnancy()` 直接读 `sync_row` 的路径仍可能挑错档案。
     *
     * 保留谁：`is_active=1` 里 `server_updated_at` 最新的那条（= 服务端当前那张档案，与 T6 同一口径）。
     * 有未提交改动（dirty / outbox / conflict）的行不动 —— 用户可能正在切换档案，
     * 那份意图要留给 push / 冲突流程，不能被本地顺手改掉。
     *
     * 改写走 [upsertRow] 且 `localChange=false`：只改本地这份，`local_seq` / `dirty` 保持、
     * 不落 outbox。服务端那条本来就是 0，下一次 pull 也不会把它拉回 1（不会来回抖）。
     *
     * @return 清掉的行数（只用于日志）
     */
    fun normalizePregnancyActive(): Int {
        val list = rows("pregnancy")
        val actives = list.filter { it.json.flag("is_active") }
        if (actives.size < 2) return 0
        val keep = actives.maxByOrNull { it.serverUpdatedAt ?: "" } ?: return 0
        var cleared = 0
        for (r in actives) {
            if (r.id == keep.id) continue
            if (isLocallyDirty("pregnancy", r.id)) continue
            val j = runCatching { JSONObject(r.json.toString()) }.getOrNull() ?: continue
            j.put("is_active", 0)
            upsertRow("pregnancy", r.id, j.toString(), r.serverUpdatedAt, localChange = false)
            cleared++
        }
        if (cleared > 0) dbg("pregnancy is_active 归一：清掉 $cleared 条，保留 ${keep.id}")
        return cleared
    }

    fun row(table: String, id: String): StoredRow? {
        helper.readableDatabase.rawQuery(
            "SELECT table_name, row_id, payload, server_updated_at FROM sync_row WHERE table_name = ? AND row_id = ?",
            arrayOf(table, id)
        ).use { c ->
            if (!c.moveToFirst()) return null
            val json = runCatching { JSONObject(c.getString(2)) }.getOrElse { JSONObject() }
            val bad = openRowPayload(table, id, json)
            if (bad.isNotEmpty()) {
                // 解不开：隔离本地这份副本（NAS 真源，pull 会重拉），并在设置页报出来
                quarantineUnreadable(table, id, bad)
                return null
            }
            return StoredRow(
                table = table,
                id = id,
                json = json,
                serverUpdatedAt = c.getString(3),
            )
        }
    }

    fun rows(table: String): List<StoredRow> {
        val quarantined = ArrayList<Pair<String, List<String>>>(0)
        val out = helper.readableDatabase.rawQuery(
            "SELECT table_name, row_id, payload, server_updated_at FROM sync_row WHERE table_name = ?",
            arrayOf(table)
        ).use { c ->
            val list = ArrayList<StoredRow>(c.count)
            while (c.moveToNext()) {
                val id = c.getString(1)
                val json = runCatching { JSONObject(c.getString(2)) }.getOrElse { JSONObject() }
                val bad = openRowPayload(table, id, json)
                if (bad.isNotEmpty()) {
                    quarantined += id to bad
                    continue
                }
                list += StoredRow(table = table, id = id, json = json, serverUpdatedAt = c.getString(3))
            }
            list
        }
        for ((id, bad) in quarantined) quarantineUnreadable(table, id, bad)
        return out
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

    // ---------------- 对账（第 121 轮） ----------------

    /**
     * 本地每张表有多少行。只做 `GROUP BY` 计数，不装载 payload —— 对账入口在设置页，
     * 一进去就要出数字，不能为了 170 行 JSON 卡一下。
     */
    fun tableCounts(): Map<String, Int> {
        helper.readableDatabase.rawQuery(
            "SELECT table_name, COUNT(*) FROM sync_row GROUP BY table_name",
            null
        ).use { c ->
            val out = HashMap<String, Int>()
            while (c.moveToNext()) out[c.getString(0)] = c.getInt(1)
            return out
        }
    }

    /** 一张表本地的全部 row_id。对账拿它跟服务端快照做集合差。 */
    fun idsOf(table: String): Set<String> {
        helper.readableDatabase.rawQuery(
            "SELECT row_id FROM sync_row WHERE table_name = ?",
            arrayOf(table)
        ).use { c ->
            val out = HashSet<String>(c.count.coerceAtLeast(8))
            while (c.moveToNext()) out += c.getString(0)
            return out
        }
    }

    /**
     * 还压在队里的 `(表名, row_id)`：`pending` 是等 push 的新改动、`conflict` 是等选版本。
     *
     * 对账必须把这类行单独算成「待上传」而不是「只在手机」—— 它们本来就没推上去，
     * 报成差异会让用户以为丢了数据（第 121 轮定口径）。
     */
    fun pendingKeys(): Set<Pair<String, String>> {
        helper.readableDatabase.rawQuery(
            "SELECT table_name, row_id FROM outbox WHERE state IN ('pending','conflict') " +
                "OR (state = 'error' AND op = 'delete')",
            null
        ).use { c ->
            val out = HashSet<Pair<String, String>>(c.count.coerceAtLeast(8))
            while (c.moveToNext()) out += c.getString(0) to c.getString(1)
            return out
        }
    }

    /** 某一行的展示用标题（对账明细里给用户认人用）：优先标题，其次日期，最后 id 前 8 位。 */
    fun captionOf(table: String, id: String): String {
        val row = row(table, id) ?: return id.take(8)
        val j = row.json
        val keys = when (table) {
            "diary_entry" -> listOf("title", "diary_date")
            "daily_record" -> listOf("record_date")
            "prenatal_checkup", "custom_checkup" -> listOf("name", "checkup_date")
            "checkup_report" -> listOf("report_name", "report_date")
            "dose_plan" -> listOf("plan_name", "medicine_name")
            "postpartum_record" -> listOf("record_date")
            "reminder" -> listOf("title", "remind_time")
            "checklist_item" -> listOf("item_name", "name")
            "pregnancy_photo" -> listOf("photo_type", "photo_date")
            "pregnancy" -> listOf("baby_name", "due_date")
            else -> listOf("name", "title", "record_date")
        }
        for (k in keys) {
            val v = j.optString(k).trim()
            if (v.isNotEmpty() && v != "null") return v
        }
        return id.take(8)
    }


    /**
     * 用一份**服务端全量列表**把一张表对齐过来（第 100 轮）。
     *
     * 为什么增量 pull 不够：`GET /sync/pull?since=` 只给 `updated_at >= since` 的行。
     * 配对那一刻 `since` 直接落在服务端当前时间，**服务端此前就存在的行一条都不会下发**；
     * 而本地如果还留着上一台服务器（或旧档案库）的行，它就会永远活着。
     * 实拍后果：本地存着一条服务端根本不存在的 pregnancy（`is_active=1`），
     * 首页按它的预产期算孕周、清单页拿它的 id 去 `POST /checklists/ensure-defaults`，
     * 服务端 FK 立刻炸，红条上直接写着 `FOREIGN KEY constraint failed`。
     *
     * 规矩：
     * · 列表里有 → 覆盖本地（**本地有未提交改动的行跳过**，等同 pull 的口径）；
     * · 列表里没有 → 删掉本地这行（有未提交改动的留着，等 push/冲突流程处理）；
     * · 列表是空的 → **什么都不做**（服务端还没档案时，别把用户离线新建的那份删了）。
     */
    fun reconcileFullList(table: String, list: org.json.JSONArray, idKey: String = "id"): Int {
        if (list.length() == 0) return 0
        val keep = HashSet<String>()
        for (i in 0 until list.length()) {
            val row = list.optJSONObject(i) ?: continue
            val id = row.optString(idKey).takeIf { it.isNotBlank() } ?: continue
            keep += id
            // 第 246 轮：口径从 hasPending 抬到 isLocallyDirty —— 「op 已删、回执丢了」的本地行
            // 也算未提交改动，不能被这份全量列表悄悄覆盖
            if (isLocallyDirty(table, id)) continue
            val ts = row.optString("updated_at").ifBlank { row.optString("created_at") }.ifBlank { null }
            upsertRow(table, id, row.toString(), ts)
        }
        var removed = 0
        for (r in rows(table)) {
            if (keep.contains(r.id)) continue
            if (isLocallyDirty(table, r.id)) continue
            deleteRow(table, r.id)
            removed++
        }
        return removed
    }

    // ---------------- outbox ----------------

    fun enqueue(op: OutboxOp) {
        // 第 241 轮：payload 落盘前加密（明文只在内存里存在一瞬间）。解密失败/钥匙不可用时
        // seal 返回 null —— 此时宁可按明文落盘，也不能丢这条用户改动：它是「断网也不能丢」的唯一副本；
        // 下一次启动的迁移会重试把它改成密文。
        val stored = op.payload?.let { LocalCrypto.seal(LocalCrypto.outboxAad(op.table, op.rowId), it) ?: it }
        // 第 370 轮：base 快照同口径落盘 —— 它同样是「用户改了什么」的反面（改之前的值），
        // 里面会带日记正文、体重血糖这些敏感字段，不能明文躺在库里。AAD 用单独的 `outbox_base`，
        // 免得 payload 与 base 之间互相搬运还能解开。
        val storedBase = op.baseValues?.let {
            LocalCrypto.seal(LocalCrypto.outboxBaseAad(op.table, op.rowId), it) ?: it
        }
        val cv = ContentValues().apply {
            put("op_id", op.opId)
            put("created_at", System.currentTimeMillis())
            put("table_name", op.table)
            put("row_id", op.rowId)
            put("op", op.op)
            put("base_updated_at", op.baseUpdatedAt)
            put("payload", stored)
            put("state", op.state)
            put("error", op.error)
            // 第 253 轮：这条 op 的 payload 是用哪版密钥封的（0=加密没成功，落的是明文，下次启动重封）
            put("key_version", LocalCrypto.versionOfSealed(stored))
            put("base_values", storedBase)
        }
        helper.writableDatabase.insertWithOnConflict("outbox", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        bumpOutbox()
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
        bumpOutbox()
    }

    /**
     * 把「还挂着的 pending op」的基准从旧版抬到服务端刚确认的新版（第 167 轮）。
     *
     * 场景：push 里这一行 applied 了（服务端变成 T1），但**在 push 还在飞的时候**用户又改了同一行，
     * 排出来的 op2 基准仍是本地的 T0（pull 还没回来）。不抬的话，op2 下一次上送就是
     * `base T0 vs 服务端 T1` —— 判冲突，而这个 T1 就是用户自己刚才那一笔。
     *
     * 只抬「基准正好等于刚 applied 那条 op 的 base」的 op：那证明它是**基于我们自己的版本**改的；
     * 如果期间家人在网页端改过（服务端已到 T2），它不会被抬到 T2，仍旧按冲突让人选，不会静默覆盖。
     */
    fun rebasePendingOps(table: String, rowId: String, oldBase: String?, newBase: String) {
        if (oldBase == null || newBase.isBlank()) return
        helper.writableDatabase.execSQL(
            "UPDATE outbox SET base_updated_at = ? " +
                "WHERE table_name = ? AND row_id = ? AND state = 'pending' AND base_updated_at = ?",
            arrayOf(newBase, table, rowId, oldBase)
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
        if (n > 0) bumpOutbox()
        return n
    }

    /**
     * 第 370 轮：这一行**挂着的那条 op** 里记录的「改之前长什么样」（base 快照）。
     *
     * 冲突页用它回答「这个字段是谁改的」。只认 `state = 'conflict'` 的那条：
     * · pending / error 的 op 还没进冲突，问了也是白问；
     * · 冲突一解决，`applyConflictResolution` 会把该行 op 删掉 —— base 跟着消失是对的，
     *   因为那时已经没有「谁改的」这个问题了。
     *
     * 返回 null = 没有快照（本地新建的行 / 老库没这一列 / 快照解不开）。**解不开不猜**，
     * 界面照旧只摆两边值 —— 编一个「谁改的」比不显示危险得多。
     */
    fun outboxBaseValues(table: String, rowId: String): JSONObject? {
        val raw = helper.readableDatabase.rawQuery(
            "SELECT base_values FROM outbox WHERE table_name = ? AND row_id = ? AND state = 'conflict' " +
                "ORDER BY created_at DESC LIMIT 1",
            arrayOf(table, rowId)
        ).use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getString(0) else null }
        if (raw.isNullOrBlank()) return null
        val plain = LocalCrypto.open(LocalCrypto.outboxBaseAad(table, rowId), raw) ?: return null
        val o = runCatching { JSONObject(plain) }.getOrNull() ?: return null
        // 空对象 = 本地新建行（没有「改之前」）→ 不参与归属判定
        return if (o.keys().hasNext()) o else null
    }

    fun pendingOps(limit: Int): List<OutboxOp> {        helper.readableDatabase.rawQuery(
            """
            SELECT op_id, table_name, row_id, op, base_updated_at, payload, state, error
            FROM outbox WHERE state = 'pending' ORDER BY created_at ASC LIMIT ?
            """.trimIndent(),
            arrayOf(limit.toString())
        ).use { c ->
            val out = ArrayList<OutboxOp>(c.count)
            while (c.moveToNext()) {
                val table = c.getString(1)
                val rowId = c.getString(2)
                // 第 241 轮：出网必须是明文（bodyDigest / HMAC 都按明文算），所以这里解一次。
                // 历史明文行 open() 原样返回；解不开的行 unreadable=true、payload=null，
                // 由 pushAll 标成失败摆到设置页，绝不静默丢、也绝不按 `{}` 发出去。
                val raw = if (c.isNull(5)) null else c.getString(5)
                val plain = LocalCrypto.open(LocalCrypto.outboxAad(table, rowId), raw)
                out += OutboxOp(
                    opId = c.getString(0),
                    table = table,
                    rowId = rowId,
                    op = c.getString(3),
                    baseUpdatedAt = c.getString(4),
                    payload = plain,
                    state = c.getString(6),
                    error = c.getString(7),
                    unreadable = raw != null && plain == null,
                )
            }
            return out
        }
    }

    /**
     * 第 241 轮：把老库里仍是明文的 outbox payload 一次性改写成密文（启动时跑，幂等）。
     *
     * 为什么不是「重建库」：重建会丢未同步的改动；这里只是原地改写同一单元格，
     * 加密失败的行原样留着明文（下次启动再试），**不会因为加密失败让 op 消失**。
     *
     * @return 改写成功的条数（0 = 本来就没有明文，或全部失败）。
     */
    fun sealLegacyOutbox(): Int {
        var sealed = 0
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.rawQuery("SELECT op_id, table_name, row_id, payload FROM outbox", null).use { c ->
                val ids = ArrayList<Pair<String, String>>(c.count) // op_id to 密文
                while (c.moveToNext()) {
                    val opId = c.getString(0)
                    val table = c.getString(1)
                    val rowId = c.getString(2)
                    val raw = if (c.isNull(3)) null else c.getString(3)
                    if (raw == null || LocalCrypto.isSealed(raw)) continue
                    val enc = LocalCrypto.seal(LocalCrypto.outboxAad(table, rowId), raw) ?: continue
                    ids += opId to enc
                }
                for ((opId, enc) in ids) {
                    val cv = ContentValues().apply {
                        put("payload", enc)
                        put("key_version", LocalCrypto.versionOfSealed(enc))
                    }
                    db.update("outbox", cv, "op_id = ?", arrayOf(opId))
                    sealed++
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return sealed
    }

    /**
     * 本地这一行还有「没交付出去的意图」吗？有的话 pull 就不能拿服务端版本盖回来。
     *
     * `error` 的 delete 也算（第 151 轮）：老 NAS 不支持删除同步时，闸门把这条 delete 标成
     * `error` 但**没发出去**，服务端那行还在。如果这里只认 pending/conflict，下一次 pull 就会
     * 把它当普通行重新插回本地 —— 用户在列表里看到的还是「删了又自己长回来」，
     * 只不过这次同步卡上多了一句原因。删除的意图必须一直挡着，直到用户真的把它发出去
     * （升级 NAS 后「重发」）或主动「丢弃」这条失败项。
     *
     * 只认 delete 不认 upsert：error 的 upsert 是服务端明确拒收的脏 payload，
     * 挡着 pull 反而会让手机端一直停在那一版错数据上（第 78/86 轮的口径）。
     */
    fun hasPending(table: String, rowId: String): Boolean {
        helper.readableDatabase.rawQuery(
            "SELECT 1 FROM outbox WHERE table_name = ? AND row_id = ? " +
                "AND (state IN ('pending','conflict') OR (state = 'error' AND op = 'delete')) LIMIT 1",
            arrayOf(table, rowId)
        ).use { return it.moveToFirst() }
    }

    /**
     * 第 321 轮（孪生）：`dirty = 1` 但 outbox 里**一条 op 都没有**、也不在冲突里的行 ——
     * 「本地改过、从没交付到 NAS」的幽灵行。
     *
     * 为什么会漏出来：仓库层写库成功但入队失败（例如进程正好被杀）、第 254 轮之前
     * `discardOp()` 只删 op 不清 dirty 的旧洞，都会留下这种行。它们有三重不可见性：
     * ① [pendingCount] 只数 `outbox.state='pending'`，三格数字里看不到；
     * ② 补推（[pendingOps]）只从 outbox 取，永远带不走它们；
     * ③ pull 见到 `dirty = 1` 就跳过 —— 连「拉回服务端那版」都不会发生。
     * 于是这条改动就永久停在手机上，直到用户下次手改这一行。
     *
     * 只返回「表名 + 行 id」，内容由调用方用 [row] 取（顺带把解不开的行走隔离分支）。
     * 排除 conflict 是想让「等用户在冲突页选版本」的那份继续冻结，不被自动补建悄悄推出去。
     */
    fun dirtyOrphans(): List<Pair<String, String>> {
        helper.readableDatabase.rawQuery(
            "SELECT s.table_name, s.row_id FROM sync_row s " +
                "WHERE s.dirty = 1 " +
                "AND NOT EXISTS (SELECT 1 FROM outbox o " +
                "WHERE o.table_name = s.table_name AND o.row_id = s.row_id) " +
                "AND NOT EXISTS (SELECT 1 FROM conflict c " +
                "WHERE c.table_name = s.table_name AND c.row_id = s.row_id)",
            null,
        ).use { c ->
            val out = ArrayList<Pair<String, String>>(c.count)
            while (c.moveToNext()) out += c.getString(0) to c.getString(1)
            return out
        }
    }

    /**
     * 第 429 轮：`server_updated_at` 空（从没交付过）、又没挂在 outbox / conflict 里的行。
     *
     * 与 [dirtyOrphans] 的区别只有一条：**不要求 `dirty = 1`**。`dirty` 的意思是「本地这一版比服务端那份新」，
     * 可「从没交付过」的行压根没有「服务端那份」，它 hold 不 hold `dirty` 都得补一次；
     * 而 [neverSyncedCount] 数的正是这一批（设置页「从没拿到回执 N 条」）。
     * 现场（R429 真跑造景）：把一行 `server_updated_at` 抹成空、`dirty` 留 0，就造出这种行 ——
     * 它既不在三格（`pendingCount` 只数 outbox）、也不进补推（`pendingOps` 只从 outbox 取），
     * 更挡住安全重建（自检拿 [neverSyncedCount] 当门槛）⇒ 用户只能看着「从没拿到回执 1 条」不知所措。
     * 排除 append 表（它们结构上就没有 `server_updated_at`，见 [APPEND_TABLES]）。
     */
    fun neverDeliveredRows(): List<Pair<String, String>> {
        helper.readableDatabase.rawQuery(
            "SELECT s.table_name, s.row_id FROM sync_row s " +
                "WHERE (s.server_updated_at IS NULL OR s.server_updated_at = '') " +
                "AND s.table_name NOT IN ($APPEND_NOT_IN) " +
                "AND NOT EXISTS (SELECT 1 FROM outbox o " +
                "WHERE o.table_name = s.table_name AND o.row_id = s.row_id) " +
                "AND NOT EXISTS (SELECT 1 FROM conflict c " +
                "WHERE c.table_name = s.table_name AND c.row_id = s.row_id)",
            null,
        ).use { c ->
            val out = ArrayList<Pair<String, String>>(c.count)
            while (c.moveToNext()) out += c.getString(0) to c.getString(1)
            return out
        }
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
        bumpOutbox()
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
        bumpOutbox()
    }

    fun markOpFailed(opId: String, state: String, error: String) {
        val cv = ContentValues().apply {
            put("state", state)
            put("error", error)
        }
        helper.writableDatabase.update("outbox", cv, "op_id = ?", arrayOf(opId))
        bumpOutbox()
    }

    /**
     * 服务端「未知字段」拒收后自愈：把被点名的字段从 payload 里剥掉，op 退回 `pending` 再传一次。
     *
     * 为什么需要：手机端缓存的行是**网页端 GET 返回的原样 JSON**，里面带着嵌套关系
     * （`contraction_record` / `fetal_movement_record` …）和本机加过的辅助列
     * （`schedule_item_id`）。这些键写进 outbox 再推回服务端，`sync-tables.js` 会整条回
     * 「未知字段: xxx」，于是「改挂档案」这种本该纯搬运的操作反而被拒。
     * 服务端的报错已经把该删的键列全了，照单剥掉即可，不需要客户端维护一份字段白名单
     * （白名单会和 `services/sync-tables.js` 漂移）。
     *
     * @return true = 确实剥掉了字段并退回队列（可以再传）；false = 一条没剥到，交给调用方按失败处理。
     */
    fun stripAndRequeue(opId: String, drop: Set<String>): Boolean {
        if (drop.isEmpty()) return false
        var raw = "{}"
        var table = ""
        var rowId = ""
        helper.readableDatabase.rawQuery(
            "SELECT payload, table_name, row_id FROM outbox WHERE op_id = ?", arrayOf(opId)
        ).use { c -> if (c.moveToFirst()) { raw = c.getString(0) ?: "{}"; table = c.getString(1); rowId = c.getString(2) } }
        // 第 241 轮：payload 在库里是密文，剥字段必须先在内存里解回明文（剥完再加密写回）
        val payload = LocalCrypto.open(LocalCrypto.outboxAad(table, rowId), raw) ?: return false
        val obj = runCatching { JSONObject(payload) }.getOrNull() ?: return false
        var changed = false
        for (k in drop) {
            if (obj.has(k)) {
                obj.remove(k)
                changed = true
            }
        }
        if (!changed) return false
        val stored = LocalCrypto.seal(LocalCrypto.outboxAad(table, rowId), obj.toString()) ?: obj.toString()
        val cv = ContentValues().apply {
            put("payload", stored)
            put("state", "pending")
            putNull("error")
            put("key_version", LocalCrypto.versionOfSealed(stored))
        }
        helper.writableDatabase.update("outbox", cv, "op_id = ?", arrayOf(opId))
        bumpOutbox()
        return true
    }

    fun pendingCount(): Int = scalar("SELECT COUNT(*) FROM outbox WHERE state = 'pending'")

    fun failedCount(): Int = scalar("SELECT COUNT(*) FROM outbox WHERE state = 'error'")

    /**
     * 某张表被服务端明确拒收的条数（第 121 轮对账卡「补推」用）。
     *
     * 为什么需要它：补推 27 篇日记时，其中 1 篇属于本地那条幽灵档案 `83dffc6d…`，
     * NAS 上没有这个 pregnancy，push 回 `FOREIGN KEY constraint failed` —— 同步本身
     * 算「跑完了」，界面上却会说「27 条都推到 NAS」了。必须按表回查 error，
     * 才能如实说出「26 条上去了、1 条被拒、原因是外键」。
     */
    fun errorCountOf(table: String): Int = helper.readableDatabase.rawQuery(
        "SELECT COUNT(*) FROM outbox WHERE state = 'error' AND table_name = ?",
        arrayOf(table),
    ).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }

    /**
     * 第 403 轮（幂等与逐行回执）：失败箱「重发」时**换一个新的提交号**。
     *
     * 为什么非换不可：服务端对「被拒」的 op 也写回执 —— `services/sync.js` 里
     * `_receipt(opId)` 命中 `result='rejected'` 就直接把当初那条拒绝理由再回一遍，
     * **不再重新判**。于是同一个 op_id 无论点多少次「重发」，拿到的永远是第一次那口拒绝：
     * NAS 升级到认识这个字段了、或引用的父行（档案/方案）已经在网页端补上了，
     * 这些「payload 没变但环境变了」的情形本该能收，却被长期表 `sync_receipt` 永久挡在门外。
     * 换号 = 让服务端**重新判一次**；payload 本身有错的仍会被拒（这时给的是新的、当下的理由）。
     *
     * 安全边界：`state='error'` 只由「服务端明确拒绝」产生（逐行 rejected 或整包 4xx），
     * 这两种都没有写进业务表 —— 换号不会把一条已经生效的改动再写一遍。
     * 其余列（payload / base_values / created_at / row_id）一格不动，密文也不解。
     *
     * @return 换了几条（0 表示失败箱本来是空的，什么都没做）。
     */
    fun retryFailed(): Int {
        val db = helper.writableDatabase
        val olds = db.rawQuery("SELECT op_id FROM outbox WHERE state = 'error'", null).use { c ->
            val out = ArrayList<String>(c.count)
            while (c.moveToNext()) out += c.getString(0)
            out
        }
        if (olds.isEmpty()) return 0
        db.beginTransaction()
        try {
            for (old in olds) {
                db.update(
                    "outbox",
                    ContentValues().apply {
                        put("op_id", java.util.UUID.randomUUID().toString())
                        put("state", "pending")
                        putNull("error")
                    },
                    "op_id = ? AND state = 'error'",
                    arrayOf(old),
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        val ts = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        // 旧号只留前 8 位：整串 op_id 对排查没额外价值，截断免得 meta 值过长
        val short = olds.joinToString("、") { it.take(8) }
        setMeta(META_OUTBOX_REKEY, "$ts 手动重发 ${olds.size} 条，换新提交号（原 $short）")
        bumpOutbox()
        bump()
        return olds.size
    }

    /**
     * 被服务器明确拒收的 op（`state='error'`）。只看不改，设置页要把原因原样摆给用户：
     * 「第 3 条 未知字段: bogus_field」这种话说人话比「同步失败」有用得多。
     */
    fun failedOps(limit: Int = 20): List<FailedOp> {
        helper.readableDatabase.rawQuery(
            "SELECT op_id, table_name, row_id, error, created_at FROM outbox WHERE state = 'error' ORDER BY created_at LIMIT ?",
            arrayOf(limit.toString())
        ).use { c ->
            val out = ArrayList<FailedOp>(c.count)
            while (c.moveToNext()) {
                val table = c.getString(1)
                out += FailedOp(
                    opId = c.getString(0),
                    table = table,
                    rowId = c.getString(2),
                    error = c.getString(3),
                    label = tableLabel(table),
                    createdAt = c.getLong(4),
                )
            }
            return out
        }
    }

    /**
     * 丢掉一条被拒收的改动。只允许删 `state='error'` 的：`pending` / `conflict` 里是用户还没
     * 交付的改动，误删就是丢数据（那两种状态各有自己的出口：等自动补传 / 冲突页选版本）。
     *
     * 删掉以后这条 op 不再挡住 push。注意：光删 op 并不会让本地自动回到服务端版本（第 86 轮实测，
     * 增量拉按全局游标走，服务端这行没有新 updated_at 就不会回传），清游标的动作在
     * `SyncEngine.discardFailed()` 里做。
     *
     * 第 254 轮补的洞：光清游标还不够 —— 第 246 轮起 `dirty = 1` 的行**永远不许被 pull 覆盖**
     * （那是「本地改过、回执没到」的唯一副本）。用户点了「丢掉这条改动」之后，这一行就成了
     * 「dirty = 1 但没有 op」的孤儿：全量拉也会跳过它，界面永远停在手机上那份，直到用户手改。
     * 所以丢掉一条 error op 时，同一个事务里把该行的 dirty 清掉（同表还有别的 op / 冲突则不动）。
     */
    fun discardOp(opId: String) {
        val db = helper.writableDatabase
        val row: Pair<String, String>? = db.rawQuery(
            "SELECT table_name, row_id FROM outbox WHERE op_id = ? AND state = 'error'",
            arrayOf(opId),
        ).use { c -> if (c.moveToFirst()) c.getString(0) to c.getString(1) else null }
        db.beginTransaction()
        try {
            db.delete("outbox", "op_id = ? AND state = 'error'", arrayOf(opId))
            if (row != null && !hasPending(row.first, row.second)) {
                db.update(
                    "sync_row",
                    ContentValues().apply { put("dirty", 0) },
                    "table_name = ? AND row_id = ?",
                    arrayOf(row.first, row.second),
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bumpOutbox()
        bump()
    }

    /**
     * 第 241 轮：把 [AppDb.onCorruption] 抢救出来的 outbox 重新入队（启动时调，幂等）。
     *
     * 为什么用 `CONFLICT_IGNORE` 而不是 REPLACE：正常路径下这些 op 已经不在库里了（库被删过），
     * 但如果这一轮 push 已经把同一条 op 交出去并 applied，REPLACE 会把一条已完成的历史 op 塞回队列
     * —— 服务端虽按 op_id 幂等不会写重，客户端却会白跑一轮、同步卡上多出一条「待同步」。
     * 有了就跳过，才是「只在真需要时补」。
     *
     * payload 原样搬（密文照旧），AAD 仍是 `表名|行 id|字段`，所以能解回来的照常推，
     * 解不回来的（例如行 id 被改过）走 [pendingOps] 的 unreadable 分支，摆到设置页让人处理。
     *
     * @return 真正补回队列的条数。
     */
    fun restoreRescuedOps(file: java.io.File): Int {
        if (!file.exists()) return 0
        val arr = runCatching { org.json.JSONArray(file.readText()) }.getOrNull() ?: return 0
        // 第 379 轮（L-635）：导入过的 op_id 只导一次。文件会被后续 outbox 变动重写，
        // 「已放弃的 op」不能靠它复活。
        val seen = runCatching {
            val a = org.json.JSONArray(meta(META_RESCUE_SEEN) ?: "[]")
            val s = HashSet<String>()
            for (i in 0 until a.length()) s += a.optString(i)
            s
        }.getOrDefault(HashSet())
        var n = 0
        val imported = ArrayList<String>()
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val opId = o.optString("op_id").trim()
                if (opId.isEmpty()) continue
                if (opId in seen) continue
                val cv = ContentValues().apply {
                    put("op_id", opId)
                    put("created_at", o.optLong("created_at"))
                    put("table_name", o.optString("table_name"))
                    put("row_id", o.optString("row_id"))
                    put("op", o.optString("op").ifBlank { "upsert" })
                    put("base_updated_at", o.optString("base_updated_at").ifBlank { null })
                    put("payload", o.optString("payload").ifBlank { null })
                    put("state", o.optString("state").ifBlank { "pending" })
                    put("error", o.optString("error").ifBlank { null })
                    // 抢救文件里的 payload 可能是明文（加密失败时故意按明文落的），启动时的迁移会重封
                    put("key_version", LocalCrypto.versionOfSealed(o.optString("payload").ifBlank { null }))
                }
                val id = db.insertWithOnConflict("outbox", null, cv, SQLiteDatabase.CONFLICT_IGNORE)
                if (id > 0) n++
                imported += opId
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        // 注：文件不在这里删 —— 调用方确认入队成功后再删，避免「读出来了但没写进去」还丢了文件。
        // 第 364 轮（孪生，L-635）：这里**只 bump、不 snapshotOutbox()**。
        // 原来写的是 bumpOutbox()，于是「刚读进来的那份快照」会立刻被按当前 outbox 重写一遍，
        // 和调用方紧接着的 f.delete() 形成竞态：delete 先落、重写后落，文件又回来了。
        // 下次启动再把已经「显式放弃」的 failed op 塞回 outbox —— 现网表现就是设置页
        // 「失败 N 条 / 重发 N 条」永远归不了零. 快照由下一次真正的 outbox 变动（bumpOutbox）刷新。
        if (n > 0) bump()
        // 第 379 轮（同一坑的根修）：文件被后续变动重写时，里面仍会有「已放弃」的 op。
        // 记过账（META_RESCUE_SEEN）就不再导第二遍 —— 光靠「导入后删文件」挡不住重写。
        if (imported.isNotEmpty()) {
            runCatching {
                val all = ArrayList(seen)
                all += imported
                val keep = if (all.size > 50) all.subList(all.size - 50, all.size) else all
                setMeta(META_RESCUE_SEEN, org.json.JSONArray(keep).toString())
            }
        }
        return n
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
                    // 第 243 轮：冲突双方的 payload 也按口径加密（它是「两版数据的完整拷贝」，
                    // 比 sync_row 单行更敏感：一份冲突里同时有 NAS 版与手机版）
                    put("detail", sealConflictDetail(c.id, c.detail.toString()))
                }
                db.insertWithOnConflict("conflict", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bumpOutbox()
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
                    detail = openConflictDetail(c.getString(0), c.getString(4)),
                )
            }
            return out
        }
    }

    private fun conflictAad(id: String) = "conflict|$id"

    /** 冲突详情：整块 JSON 封成 `enc1:`（AAD 绑 conflict 行 id，换行搬运解不开）。 */
    private fun sealConflictDetail(id: String, raw: String): String {
        if (LocalCrypto.isSealed(raw)) return raw
        return LocalCrypto.seal(conflictAad(id), raw) ?: raw
    }

    /**
     * 解不开时**不静默丢**：把这一条标成 `__unreadable`，由界面提示「详情无法解密，
     * 到 NAS 网页端处理」。整行 data 不猜、不补 —— 冲突页是拿它做字段级 diff 的，
     * 拿空串去 diff 会显示出「所有字段都被改成空」这种假结论。
     */
    private fun openConflictDetail(id: String, stored: String?): JSONObject {
        if (stored.isNullOrBlank()) return JSONObject()
        if (!LocalCrypto.isSealed(stored)) {
            return runCatching { JSONObject(stored) }.getOrElse { JSONObject() }
        }
        val plain = LocalCrypto.open(conflictAad(id), stored)
        if (plain == null) {
            setMeta(META_UNREAD_PREFIX + "conflict|" + id, "detail@" + System.currentTimeMillis())
            return JSONObject().put("__unreadable", true)
        }
        return runCatching { JSONObject(plain) }.getOrElse { JSONObject() }
    }

    /** 老库明文冲突详情原地改写为密文（幂等，单事务）。返回改写条数。 */
    fun sealLegacyConflicts(): Int {
        val db = helper.writableDatabase
        var n = 0
        db.beginTransaction()
        try {
            db.rawQuery("SELECT id, detail FROM conflict", null).use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0)
                    val raw = c.getString(1) ?: continue
                    if (LocalCrypto.isSealed(raw)) continue
                    val sealed = LocalCrypto.seal(conflictAad(id), raw) ?: continue
                    val cv = ContentValues().apply { put("detail", sealed) }
                    db.update("conflict", cv, "id = ?", arrayOf(id))
                    n++
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        if (n > 0) bumpOutbox()
        return n
    }

    /**
     * 冲突解决落库：**同一事务**里 ①删这条 conflict ②清掉该行的 outbox op ③把服务端新
     * `updated_at` 写进 sync_row ④（可选）删掉本机这一行。
     *
     * 为什么必须一个事务：拆开做任一步半途被杀，就会出现「冲突没了、但 op 还在队列」或
     * 「op 清了、updated_at 没写」——前者下次 push 把已经解决的改动再打一遍（变成新冲突），
     * 后者让已同步的行看起来从没同步过（清理/重建时会被当成本地新数据。
     */
    fun applyConflictResolution(
        conflictId: String,
        table: String?,
        rowId: String?,
        serverUpdatedAt: String?,
        deleteLocalRow: Boolean = false,
    ) {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("conflict", "id = ?", arrayOf(conflictId))
            if (!table.isNullOrBlank() && !rowId.isNullOrBlank()) {
                db.delete("outbox", "table_name = ? AND row_id = ?", arrayOf(table, rowId))
                if (deleteLocalRow) {
                    db.delete("sync_row", "table_name = ? AND row_id = ?", arrayOf(table, rowId))
                } else if (!serverUpdatedAt.isNullOrBlank()) {
                    // 第 246 轮：解决冲突后这行已在 NAS 上落定 → 同时清 dirty
                    val cv = ContentValues().apply {
                        put("server_updated_at", serverUpdatedAt)
                        put("dirty", 0)
                    }
                    db.update("sync_row", cv, "table_name = ? AND row_id = ?", arrayOf(table, rowId))
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bumpOutbox()
    }

    fun conflictCount(): Int = scalar("SELECT COUNT(*) FROM conflict")

    // ---------------- meta ----------------

    fun meta(key: String): String? {
        helper.readableDatabase.rawQuery("SELECT v FROM meta WHERE k = ?", arrayOf(key)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    /**
     * 第 376 轮（L-652 的修法）：meta 里的计数器**原子自增**，返回自增后的值。
     *
     * 原来的写法是 `store.meta(k).toInt() + 1` 再 `setMeta` —— 读和写之间隔着一次库操作，
     * 两路并发（push 与 pull 各撞一次 401，同一趟里都会回调 `noteSigRetry`）就会各读到同一个旧值、
     * 各写同一个新值，事件数 2 却只 +1（R374 实测：应 12，终值 11）。
     *
     * 这里把「建行 + 自增 + 回读」放进一个事务，SQLite 的写事务是串行的，两次自增一定前后相接。
     * 注意 v 列是 TEXT：`CAST(v AS INTEGER)` 换算，自增后再转回字符串，与现有读法（toIntOrNull）兼容。
     */
    fun bumpMetaCount(key: String): Int {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.execSQL("INSERT OR IGNORE INTO meta(k, v) VALUES(?, '0')", arrayOf(key))
            db.execSQL("UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = ?", arrayOf(key))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return meta(key)?.toIntOrNull() ?: 0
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

    // ---------------- 第 244 轮：安全重建自检 / 已同步行淘汰（带审计） ----------------

    /**
     * 未同步四项 —— 设置页同步卡与「安全重建」用同一份口径，不许两处各算一套。
     *
     * 为什么把 `conflictOps` 单列：outbox 里 `state='conflict'` 的 op 是「这次改动还没交付、
     * 等用户在冲突页选版本」，它既不进 [pendingCount]（那只数 `pending`）也不进 [failedCount]
     * （那只数 `error`）。早前只数后两个，于是「冲突 1 条」在自检里显示为 0。
     *
     * 第 291 轮（L-512）：一次冲突会同时留下「1 条 conflict 行 + 1 条 `state='conflict'` 的 op」，
     * 两条指向同一行同一件事。早前 `conflictOps` 不问有没有对应的 conflict 行就整笔相加，
     * 于是同一个问题被算成 2 条 —— 真跑时同步卡说「冲突 1」、缓存与重建卡说「冲突 2 / 待同步 2」，
     * 服务端却只有 1 条，用户没法判断哪个是真的。
     * 现在 `conflictOps` 只数**没有对应 conflict 行的孤儿 op**（如冲突行被误删、或服务端把 op 判成
     * conflict 但清单没拉下来）：这种 op 仍然必须挡住重建（它的行可能已被 pull 覆盖过），
     * 但不再和 conflict 行重复计数。
     */
    data class Unsynced(val pending: Int, val conflict: Int, val failed: Int, val conflictOps: Int) {
        val total: Int get() = pending + conflict + failed + conflictOps
    }

    fun unsynced(): Unsynced = Unsynced(
        pending = pendingCount(),
        conflict = conflictCount(),
        failed = failedCount(),
        conflictOps = scalar(
            "SELECT COUNT(*) FROM outbox WHERE state = 'conflict' " +
                "AND NOT EXISTS (SELECT 1 FROM conflict c WHERE c.table_name = outbox.table_name AND c.row_id = outbox.row_id)"
        ),
    )

    /**
     * 第 437 轮：`dirty = 1` 的行数（本地改过、回执未到）。
     *
     * 淘汰（[evictSyncedRows]）的谓词本身就要求 `server_updated_at` 非空，所以 dirty 行实际上
     * 一条也清不掉；这里单独数一遍是为了**让审计自证**——清理每次都会记一条「绕开 N 条未同步」，
     * 用户不用信我们的保证，看审计就知道那次清理到底碰没碰未同步的数据。
     */
    fun dirtyRowCount(): Int = scalar("SELECT COUNT(*) FROM sync_row WHERE dirty = 1")

    /**
     * 从没拿到服务端回执的本地行（`server_updated_at` 空）。
     *
     * 正常路径下这类行一定挂着一条 outbox op（本地写先入队再落行），所以 [unsynced] 已经能挡住；
     * 单独再数一遍是为了兜「op 被谁删掉了但行还留着」——这种行最像「从没同步过」，
     * 重建时清掉就真没了，NAS 上没有那一份。
     */
    fun neverSyncedCount(): Int = scalar(
        "SELECT COUNT(*) FROM sync_row WHERE (server_updated_at IS NULL OR server_updated_at = '') " +
            "AND table_name NOT IN ($APPEND_NOT_IN)"
    )

    /**
     * 第 386 轮（孪生轮 R385 之后暴露）：服务端是 **append 表**（只追加、没有 `updated_at` 列）的五张表。
     *
     * `services/sync.js` 的 `wanted` 过滤从不给这几张表回 `updated_at`，`services/sync-tables.js`
     * 也不把它们放进增量拉取 —— 所以这些行**结构上就拿不到 `server_updated_at`**。
     * 把它们算进「从没拿到回执」有两个后果，都真跑复现过（R386）：
     *   ① 设置页长期挂红「从没拿到回执 2 条（宫缩记录 1、宫缩计时 1）」，用户怎么同步都不会归零；
     *   ② `SyncEngine.safeRebuild()` 的自检拿这个数当门槛 —— 明明 outbox / conflict / failed 三项全空，
     *      也会被判「还有 N 条本地数据从没拿到同步回执」而**永远拒绝重建**。
     * append 行的同步正确性由 outbox op 的 applied 回执保证（见 `Audit.kt` 顶部说明），不靠这一列。
     */
    val APPEND_TABLES = setOf(
        "contraction", "contraction_session",
        "fetal_movement", "fetal_movement_session",
        "dose_checkin",
    )

    private val APPEND_NOT_IN: String = APPEND_TABLES.joinToString(",") { "'" + it + "'" }

    /**
     * 第 386 轮：把「从没拿到回执 N 条」拆成**表中文名 → 条数**（已排除 append 表）。
     *
     * 为什么要拆：设置页这张卡一边写「全部已同步（0 / 0 / 0）」、一边写「从没拿到回执 N 条」，
     * 两个数字都不假 —— 前者数的是 outbox / conflict / failed 三项（都有 op 或冲突行），
     * 后者数的是 `server_updated_at IS NULL` 的本地行（还没被推上去过，NAS 上没有备份）。
     * 只给总数，用户既看不出矛盾在哪、也不知道该不该管；给出「哪张表几条」才谈得上判断。
     */
    fun neverSyncedByTable(): List<Pair<String, Int>> {
        val out = ArrayList<Pair<String, Int>>()
        helper.readableDatabase.rawQuery(
            "SELECT table_name, COUNT(*) AS c FROM sync_row " +
                "WHERE (server_updated_at IS NULL OR server_updated_at = '') " +
                "AND table_name NOT IN ($APPEND_NOT_IN) " +
                "GROUP BY table_name ORDER BY c DESC, table_name",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                out += tableLabel(c.getString(0) ?: "?") to c.getInt(1)
            }
        }
        return out
    }

    /** 库文件实际占用（db + -wal + -shm）：只要 WAL 里还有没落盘的内容，只算主文件会低估。 */
    fun dbBytes(): Long {
        val path = runCatching { helper.readableDatabase.path }.getOrNull() ?: return 0L
        val main = File(path)
        return listOf(main, File("$path-wal"), File("$path-shm"))
            .sumOf { if (it.exists()) it.length() else 0L }
    }

    /** outbox 里还在队列上的行 id（淘汰图片缓存时避开这些行引用的文件） */
    fun outboxRowIds(): Set<String> {
        val out = HashSet<String>()
        helper.readableDatabase.rawQuery("SELECT DISTINCT row_id FROM outbox", null).use { c ->
            while (c.moveToNext()) out += c.getString(0)
        }
        return out
    }


    /** 只删「确实拿到过服务端回执」的行 —— 安全重建用，调用方必须先用 [unsynced] 自检。 */
    fun clearSyncedRows(): Int {
        val doomed = scalar(
            "SELECT COUNT(*) FROM sync_row WHERE server_updated_at IS NOT NULL AND server_updated_at <> ''"
        )
        if (doomed == 0) return 0
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.execSQL(
                "DELETE FROM sync_row WHERE server_updated_at IS NOT NULL AND server_updated_at <> ''"
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        bump()
        return doomed
    }

    /**
     * 淘汰「超期已同步行」（`server_updated_at < cutoff`，默认由调用方给 30 天前）。
     *
     * 四条硬边界（§5）：
     *   ① 有 `server_updated_at`（真的同步上去过，NAS 上有一份可回拉）；
     *   ② 不在 outbox（任何状态）—— 本地改过没推的行删了就是丢改动；
     *   ③ 不在 conflict、也不是「解不开」的行（`enc_unread:` 记账过，删掉用户就再也看不到那条）；
     *   ④ **`dirty` 必须为 0**（第 255 轮补）。只在 outbox 里查「有没有 op」不够：
     *      仓库层异常（写库成功但入队失败）、或历史上 `discardOp()` 那个只删 op 不清 dirty 的洞，
     *      都会留下「dirty=1 但没有 op」的行 —— 这正是「本地改过、从没交付到 NAS」的现场，
     *      只凭 `server_updated_at` 非空就淘汰，等于把用户最后一次改动悄悄删掉。
     *
     * 第 266 轮补第 ⑤ 条：**基础/主数据整表不淘汰**（见 [EVICT_PROTECTED_TABLES]）。
     * 这条是拿真现场逼出来的：一次手动清理把 262 行全清了，`pregnancy` 那 3 行也在里面，
     * 结果设置页「当前预产期」当场变成「未设置」、首页没有档案可选 —— 数据没丢（重建能拉回），
     * 但用户看到的是一个空壳 App，而且这个「空」和「刚装好没配对」长得一模一样。
     * 缓存是为了省空间，不是为了把产品变成空的。
     *
     * 逐表删并返回「表 → 条数」，由调用方写审计。
     */
    /**
     * 第 304 轮：**只数不删** —— 给设置页「现在能清多少」的预演用。
     *
     * 谓词必须与 [evictSyncedRows] 逐字一致（同一段 SQL 常量写两遍会漂移，这里抽成 [EVICT_WHERE]），
     * 否则预演说「能清 12 条」、真跑只清 3 条，比不显示更糟。
     */
    fun countEvictable(cutoff: String, protected: Boolean = false): Map<String, Int> {
        val db = helper.readableDatabase
        val out = LinkedHashMap<String, Int>()
        for (table in tableCounts().keys) {
            if (!protected && table in EVICT_PROTECTED_TABLES) continue
            val n = db.rawQuery(
                "SELECT COUNT(*) FROM sync_row WHERE $EVICT_WHERE",
                arrayOf(table, cutoff),
            ).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }
            if (n > 0) out[table] = n
        }
        return out
    }

    fun evictSyncedRows(cutoff: String): Map<String, Int> {
        val db = helper.writableDatabase
        val out = LinkedHashMap<String, Int>()
        val where = EVICT_WHERE
        db.beginTransaction()
        try {
            for (table in tableCounts().keys) {
                if (table in EVICT_PROTECTED_TABLES) continue
                val args = arrayOf(table, cutoff)
                val n = db.rawQuery("SELECT COUNT(*) FROM sync_row WHERE $where", args)
                    .use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }
                if (n > 0) {
                    db.execSQL("DELETE FROM sync_row WHERE $where", args)
                    out[table] = n
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        if (out.isNotEmpty()) bump()
        return out
    }

    /**
     * 淘汰 / 重建的审计：每次写一条 `evict:<时间>`，再留一条 `evict:last` 给设置页显示。
     *
     * 第 255 轮：`evict:<时间>` 是**有界**的 —— 只留最近 [EVICT_AUDIT_KEEP] 条。
     * 以前每一次启动都会写一条（没超水位也写，为了能回答「上次检查是什么时候」），
     * 一天开十次 App、一年下来就是几千行 meta，纯记账把库撑大，而这层正是管库体积的。
     */
    fun writeEvictAudit(what: String, detail: String) {
        val ts = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        setMeta("evict:$ts", "$what|$detail")
        setMeta("evict:last", "$ts $what $detail")
        // 第 443 轮（§5 审计说真话）：`evict:last` 是「最近一次检查」（多数时候是启动时那句
        // 「自动检查 · 未超水位」），拿它当「上次清理」显示等于把检查冒充成清理。
        // 真清理（自动清理 / 手动清理 / 重建）另记一条 `evict:last_real`，界面「上次清理」只读它。
        // 除「自动检查」外都算真清理（自动清理 / 手动清理 / rebuild 重建）：
        // 判断写成「不是检查」而不是「含清理」—— `rebuild` 那条也得进「上次清理」。
        if (what != "自动检查") {
            setMeta("evict:last_real", "$ts $what $detail")
        }
        pruneEvictAudit()
    }

    /** 审计环形保留：按 key 的字典序（= 时间序）删掉比最近 N 条更旧的 */
    private fun pruneEvictAudit() {
        runCatching {
            helper.writableDatabase.execSQL(
                """DELETE FROM meta WHERE k GLOB 'evict:[0-9][0-9][0-9][0-9]-*' AND k NOT IN (
                    SELECT k FROM meta WHERE k GLOB 'evict:[0-9][0-9][0-9][0-9]-*' ORDER BY k DESC LIMIT $EVICT_AUDIT_KEEP
                )"""
            )
            // 第 443 轮：启动检查（`自动检查`，未超水位时也写）是每开一次 App 一条的噪声，
            // 40 条环里它能占满全部 —— 真有清理动作的那几条反而被挤掉，用户翻「最近清理记录」
            // 只看到一屏「未超水位」。检查记录只留最近 [EVICT_CHECK_KEEP] 条，
            // 环的其余额度让给真清理（时间线不丢，「它还在不在检」照样答得出来）。
            helper.writableDatabase.execSQL(
                """DELETE FROM meta WHERE k GLOB 'evict:[0-9][0-9][0-9][0-9]-*' AND v LIKE '自动检查|%' AND k NOT IN (
                    SELECT k FROM meta WHERE k GLOB 'evict:[0-9][0-9][0-9][0-9]-*' AND v LIKE '自动检查|%'
                    ORDER BY k DESC LIMIT $EVICT_CHECK_KEEP
                )"""
            )
        }
    }

    /**
     * 最近一次**真清理**（自动/手动/重建）；没有清理过就回 null，不再拿「自动检查」冒充。
     *
     * 老库（第 443 轮之前）没有 `evict:last_real`，但环形里可能躺着一条真清理 ——
     * 落回环里找最近一条非「自动检查」的，免得升级后界面说「还没清理过」而记录就在下面。
     */
    fun lastEvictAudit(): String? {
        meta("evict:last_real")?.let { return it }
        var fallback: String? = null
        runCatching {
            helper.readableDatabase.rawQuery(
                "SELECT k, v FROM meta WHERE k GLOB 'evict:[0-9][0-9][0-9][0-9]-*'" +
                    " AND v NOT LIKE '自动检查|%' ORDER BY k DESC LIMIT 1",
                null,
            ).use { c ->
                if (c.moveToNext()) {
                    fallback = c.getString(0).removePrefix("evict:") + " " + (c.getString(1) ?: "").replaceFirst("|", " ")
                }
            }
        }
        return fallback
    }

    /** 最近一次检查（含「未超水位」那种只看没动的），用来回答「它还在不在检」 */
    fun lastCheckAudit(): String? = meta("evict:last")

    /** 最近 N 条审计（新的在前），设置页「淘汰记录」用。 */
    fun evictAuditAll(limit: Int = 10): List<String> {
        val out = ArrayList<String>()
        helper.readableDatabase.rawQuery(
            "SELECT k, v FROM meta WHERE k LIKE 'evict:%' AND k <> 'evict:last' ORDER BY k DESC LIMIT ?",
            arrayOf(limit.toString()),
        ).use { c ->
            while (c.moveToNext()) out += c.getString(0).removePrefix("evict:") + " " + c.getString(1)
        }
        return out
    }

    /** 启动时跑一次 `VACUUM`（淘汰完别让库文件把空间占着不放）。 */
    fun vacuum() {
        runCatching { helper.writableDatabase.execSQL("VACUUM") }
    }

    private fun scalar(sql: String): Int {
        helper.readableDatabase.rawQuery(sql, null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    companion object {
        /** 审计最多留几条（第 255 轮：够回答「最近清过什么」，又不至于把 meta 撑成日志） */
        const val EVICT_AUDIT_KEEP = 40

        /**
         * 第 443 轮：`自动检查`（未超水位也写）最多留几条。
         * 它是「每开一次 App 一条」的节拍记录，留 3 条足够回答「它还在不在检」，
         * 剩下的环额度留给真清理 —— 否则 40 条全是「未超水位」，真清理记录被挤掉。
         */
        const val EVICT_CHECK_KEEP = 3

        /**
         * 淘汰**整表跳过**的名单（第 266 轮）：基础 / 主数据不在「缓存」的范畴里。
         *
         * `pregnancy` 一删，首页就没有档案、设置页「当前预产期」变「未设置」、统计/孕周/产检全空 ——
         * 而 NAS 上明明有这份数据，用户看到却像「刚装好还没配对」。这类行每条就几百字节，
         * 省它没有任何意义；真要靠重建拉回，等于拿用户的一次惊吓换 3 KB。
         *
         * 判据：如果一行被删会让「产品看起来是空的」或「配置回默认」，就不该进淘汰。
         */
        val EVICT_PROTECTED_TABLES = setOf("pregnancy", "app_config")

        /**
         * 第 304 轮：淘汰行的唯一谓词（`evictSyncedRows` 真删与 `countEvictable` 预演共用一份）。
         * 六条保护：已同步（有 server_updated_at）· 早于 cutoff · 不是 dirty · 不在 outbox ·
         * 不在 conflict · 不是「解不开的密文行」（`enc_unread:` 前缀的 meta 标记）。
         */
        const val EVICT_WHERE: String = """table_name = ? AND server_updated_at IS NOT NULL AND server_updated_at <> ''
            AND server_updated_at < ?
            AND COALESCE(dirty, 0) = 0
            AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.table_name = sync_row.table_name AND o.row_id = sync_row.row_id)
            AND NOT EXISTS (SELECT 1 FROM conflict c WHERE c.table_name = sync_row.table_name AND c.row_id = sync_row.row_id)
            AND NOT EXISTS (SELECT 1 FROM meta m WHERE m.k = 'enc_unread:' || sync_row.table_name || '|' || sync_row.row_id)"""
    }
}