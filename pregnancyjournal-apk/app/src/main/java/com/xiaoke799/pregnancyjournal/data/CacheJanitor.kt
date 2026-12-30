package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import java.io.File
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 缓存水位与淘汰（第 249 轮，§5「兑底与清理」的基础设施轮换项）。
 *
 * 【为什么要有这一层】第 244 轮做的是「手动点一下清 30 天前」+ 安全重建自检；但真机上没人会
 * 天天去设置页点这个按钮 —— 库、行数、图片副本只会在后台一点点涨。这里补的是**水位触发**：
 *
 *   三道水位：库体积 40 MB / `sync_row` 15000 行 / 图片缓存 250 MB。
 *   触发后顺序**固定**（顺序错了会白删数据或白删副本）：
 *     ① 先清图片缓存 —— cacheDir 里的缩略图/原图副本/视频/封面，全都能从 NAS 再下一次；
 *     ② 再清「超期 + 已同步 + 不在队列」的行 —— 走 `SyncStore.evictSyncedRows()`，
 *        它的 WHERE 里已经排除 outbox / conflict / enc_unread（解不开的行删了用户就再也看不到），
 *        第 266 轮起还**整表跳过** `pregnancy` / `app_config`（基础数据删了 App 会变空壳）；
 *     ③ 最后 `VACUUM` —— 淘汰完不 vacuum，库文件还是把空间占着不放。
 *
 * 【永不动的】（逐条对应 §5「永不得被清理」）
 *   · outbox 全部 op（pending / conflict / error 三态一条不删）；
 *   · 未解决冲突两侧的版本（conflict 表 + conflict op）；
 *   · failedOps（4xx，只能由用户显式重试/放弃，见 `dropUnreadableRows`/failedOps 卡）；
 *   · `server_updated_at` 为空的本地行（从没拿到回执 = 可能只在手机上）；
 *   · `enc_unread:*` 记账过的行（解不开 ≠ 可以丢）。
 *
 * 【审计】每次真跑（含「检查完发现没超）也记一条 `evict:*`：时间 + 原因 + 逐表条数 + 前后水位。
 * 设置页「缓存与重建」卡直接读 `lastEvictAudit()` / `evictAuditAll()`。
 *
 * 【第 280 轮补的两个洞】水位原来只数 `photos / videos / videothumb` 三个子目录，而 `cacheDir` 根下
 * 还有两类临时件谁都不清：
 *   · `dl_<photoId>.<ext>` —— 「下载原文件」流式落盘的中转文件（成功才 `delete()`，失败/取消就留着）；
 *   · `pj_shrink_<nano>_q<q>.jpg` —— 大图上传前的压缩中间件（进程被杀就留着）。
 * 它们既不计入水位也不会被淘汰 —— 一首视频存几次、压缩崩几次，缓存就白涨几 MB 且永远看不见。
 * 现在：计入水位（`tmpBytes / tmpFiles`），淘汰时按「1 小时内不动」（在途下载/压缩还在写）+ outbox 行
 * 两种保护扫掉；审计里单列「临时副本 N 个」。
 */
object CacheJanitor {

    /** 三道水位（§5）。要改就改这里，别在页面里再写一遍数字。 */
    const val DB_LIMIT_BYTES = 40L * 1024L * 1024L
    const val ROW_LIMIT = 15000
    const val IMG_LIMIT_BYTES = 250L * 1024L * 1024L

    /** 常规保留 90 天；被体积/行数逼到清理时降到 30 天（仍然只动「超期 + 已同步」的行） */
    const val KEEP_DAYS = 90
    const val KEEP_DAYS_UNDER_PRESSURE = 30

    /** cacheDir 根下的临时件前缀（第 280 轮）：下载中转 `dl_<id>.<ext>`、压缩中间件 `pj_shrink_*.jpg` */
    private const val TMP_PREFIX_DL = "dl_"
    private const val TMP_PREFIX_SHRINK = "pj_shrink_"

    /** 临时件的在途保护窗：1 小时内不动 —— 点开预览正在下、上传正在压，都还在这条时间线上 */
    private const val TMP_GUARD_MS = 60L * 60L * 1000L

    /** 同一时刻只允许一趟（启动那趟和用户手点可能撞上） */
    private val guard = AtomicBoolean(false)

    data class Marks(
        val dbBytes: Long,
        val rows: Int,
        val imgBytes: Long,
        val imgFiles: Int,
        val tmpBytes: Long = 0L,
        val tmpFiles: Int = 0,
    ) {
        /** 超了哪几项（人话，直接进审计与界面） */
        val over: List<String>
            get() = buildList {
                if (dbBytes > DB_LIMIT_BYTES) add("库 ${mb(dbBytes)} 超过 ${DB_LIMIT_BYTES / 1024 / 1024} MB")
                if (rows > ROW_LIMIT) add("本地行 $rows 超过 $ROW_LIMIT")
                if (imgBytes > IMG_LIMIT_BYTES) add("图片缓存 ${mb(imgBytes)} 超过 ${IMG_LIMIT_BYTES / 1024 / 1024} MB")
            }

        val pressured: Boolean get() = over.isNotEmpty()

        fun brief(): String = buildString {
            append("库 ${mb(dbBytes)} · 行 $rows · 图片缓存 ${mb(imgBytes)}（$imgFiles 个文件）")
            // 临时件单独一句：它是「看得见的漏」，早先既不计数也不淘汰（第 280 轮）
            if (tmpFiles > 0) append(" · 临时副本 ${mb(tmpBytes)}（$tmpFiles 个）")
        }
    }

    /** cacheDir 根下的临时件（与三个图片子目录分开数，因为它们的问题不同：这些是「漏」的） */
    private fun tmpFiles(ctx: Context): List<File> = ctx.cacheDir.listFiles()
        ?.filter { it.isFile && (it.name.startsWith(TMP_PREFIX_DL) || it.name.startsWith(TMP_PREFIX_SHRINK)) }
        ?: emptyList()

    fun marks(ctx: Context, store: SyncStore): Marks {
        val dirs = imgDirs(ctx)
        var bytes = 0L
        var files = 0
        dirs.forEach { dir ->
            dir.listFiles()?.forEach { f ->
                if (f.isFile) {
                    files++
                    bytes += f.length()
                }
            }
        }
        val tmps = tmpFiles(ctx)
        return Marks(
            dbBytes = runCatching { store.dbBytes() }.getOrDefault(0L),
            rows = runCatching { store.rowCount() }.getOrDefault(0),
            imgBytes = bytes,
            imgFiles = files,
            tmpBytes = tmps.sumOf { it.length() },
            tmpFiles = tmps.size,
        )
    }

    /** cacheDir 下「可随时清」的图片/视频副本目录（都是 NAS 原件的一次性副本） */
    fun imgDirs(ctx: Context): List<File> = listOf("photos", "videos", "videothumb")
        .map { File(ctx.cacheDir, it) }
        .filter { it.exists() }

    /**
     * 清图片缓存：只删 cacheDir 里的副本，NAS 上一件不动。
     *
     * `keep` = outbox 里还在队列上的行 id —— 这些行可能正被页面取图/重试上传，
     * 文件名里带这个 id 的先跳过（缩略图/原图/视频/封面四种命名都按 contains 判）。
     *
     * @return Pair(删掉的个数, 释放的字节)
     */
    private fun evictImages(ctx: Context, keep: Set<String>): Triple<Int, Long, Int> {
        val safeKeep = keep.map { it.replace(Regex("[^A-Za-z0-9_-]"), "_") }.filter { it.isNotBlank() }
        var count = 0
        var bytes = 0L
        var kept = 0
        imgDirs(ctx).forEach { dir ->
            dir.listFiles()?.sortedBy { it.lastModified() }?.forEach { f ->
                if (!f.isFile) return@forEach
                if (safeKeep.any { f.name.contains(it) }) { kept++; return@forEach }
                val len = f.length()
                if (runCatching { f.delete() }.getOrDefault(false)) {
                    count++
                    bytes += len
                }
            }
        }
        return Triple(count, bytes, kept)
    }

    /**
     * 清 cacheDir 根下的临时件（第 280 轮）：`dl_*` 下载中转、`pj_shrink_*` 压缩中间件。
     *
     * 两道保护，缺一不可：
     *  · 1 小时内生成的不动 —— 预览正在下 / 上传正在压时把它们删了，正在写的那个句柄会出错或留下 0 字节；
     *  · 名字里带 outbox 行 id 的不动 —— 待传行的中转件可能还要续传。
     *
     * @return Triple(删掉个数, 释放字节, 保留个数)
     */
    private fun evictTemps(ctx: Context, keep: Set<String>): Triple<Int, Long, Int> {
        val safeKeep = keep.map { it.replace(Regex("[^A-Za-z0-9_-]"), "_") }.filter { it.isNotBlank() }
        val now = System.currentTimeMillis()
        var count = 0
        var bytes = 0L
        var kept = 0
        tmpFiles(ctx).forEach { f ->
            if (now - f.lastModified() < TMP_GUARD_MS) { kept++; return@forEach }
            if (safeKeep.any { f.name.contains(it) }) { kept++; return@forEach }
            val len = f.length()
            if (runCatching { f.delete() }.getOrDefault(false)) {
                count++
                bytes += len
            }
        }
        return Triple(count, bytes, kept)
    }

    /**
     * 第 304 轮：**预演**（只数不删）。
     *
     * 为什么要它：`run(force=false)` 在未超水位时只写一条「未超水位」审计，界面上一句「未超水位」
     * 既没回答「现在点清理会删什么」，也没回答「为什么删不动」——用户只看到按钮点了没反应。
     * 这里按**与真跑同一套保护**先数一遍：图片/临时副本（带 outbox id 或 1 小时内不动的不算）、
     * 已同步行（30 天口径 = 手动清理会用的那个，90 天口径 = 自动清理用的那个）。
     *
     * 谓词复用 `SyncStore.EVICT_WHERE`（第 304 轮抽出来的那份），预演与真删不会漂移。
     */
    data class Preview(
        val imgFiles: Int,
        val imgBytes: Long,
        val imgKept: Int,
        val tmpFiles: Int,
        val tmpBytes: Long,
        val tmpKept: Int,
        val rows30: Int,
        val rows90: Int,
    ) {
        val nothing: Boolean get() = imgFiles == 0 && tmpFiles == 0 && rows30 == 0

        fun line(): String = buildString {
            append("现在可清：图片 $imgFiles 个")
            if (imgKept > 0) append("（另 $imgKept 个待传行还要用，留着）")
            append(" · 临时副本 $tmpFiles 个")
            if (tmpKept > 0) append("（另 $tmpKept 个在途，留着）")
            append(" · 已同步行 $rows30 条（30 天口径）")
            // 两个口径分开说：手动清理按 30 天，自动清理按 90 天 —— 同一句话里混着说，用户会算不清
            if (rows90 > rows30) append("，更早的算上共 $rows90 条（90 天口径）")
        }
    }

    fun preview(ctx: Context, store: SyncStore): Preview {
        val keep = runCatching { store.outboxRowIds() }.getOrDefault(emptySet())
        val safeKeep = keep.map { it.replace(Regex("[^A-Za-z0-9_-]"), "_") }.filter { it.isNotBlank() }

        var imgFiles = 0
        var imgBytes = 0L
        var imgKept = 0
        imgDirs(ctx).forEach { dir ->
            dir.listFiles()?.forEach { f ->
                if (!f.isFile) return@forEach
                if (safeKeep.any { f.name.contains(it) }) {
                    imgKept++
                } else {
                    imgFiles++
                    imgBytes += f.length()
                }
            }
        }

        val now = System.currentTimeMillis()
        var tmpFiles = 0
        var tmpBytes = 0L
        var tmpKept = 0
        tmpFiles(ctx).forEach { f ->
            if (now - f.lastModified() < TMP_GUARD_MS || safeKeep.any { f.name.contains(it) }) {
                tmpKept++
            } else {
                tmpFiles++
                tmpBytes += f.length()
            }
        }

        val rows30 = runCatching { store.countEvictable(cutoff(KEEP_DAYS_UNDER_PRESSURE)).values.sum() }.getOrDefault(0)
        val rows90 = runCatching { store.countEvictable(cutoff(KEEP_DAYS)).values.sum() }.getOrDefault(0)

        return Preview(imgFiles, imgBytes, imgKept, tmpFiles, tmpBytes, tmpKept, rows30, rows90)
    }

    /** `server_updated_at` 是 UTC 串，cutoff 也必须按 UTC 格式化（CS-15） */
    private fun cutoff(days: Int): String = LocalDateTime
        .ofInstant(Instant.ofEpochMilli(System.currentTimeMillis() - days * 24L * 3600L * 1000L), ZoneOffset.UTC)
        .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"))

    /**
     * 检查并（必要时）清理。**阻塞函数**，调用方必须放到 IO 线程。
     *
     * @param reason 写进审计的来源（"启动" / "手动" / "同步后"）
     * @param force  true = 不看水位直接跑（设置页那个按钮）；false = 只有超水位才动手
     * @return 给界面/日志看的一句话；没动手时也返回「当前水位」那半句
     */
    fun run(ctx: Context, store: SyncStore, reason: String, force: Boolean = false): String {
        if (!guard.compareAndSet(false, true)) return "上次清理还没跑完，这次跳过"
        try {
            val before = marks(ctx, store)
            if (!force && !before.pressured) {
                // 第 288 轮：原来这里直接 return，一条审计都不留 —— 与文件头那句「每次真跑
                // （含检查完发现没超）也记一条 evict:*」不符。后果是设置页「上次清理」可能停在
                // 几天前某次手动清理，用户没法回答「它到底还在检不检查」；真出问题时也分不清
                // 「没超水位所以没清」和「根本没跑过」。
                // 记一条不花钱：evict 审计是环形有界的（EVICT_AUDIT_KEEP 条），每次启动一条不会撑大库。
                // 第 437 轮（§5）：没超水位这条审计也带上「绕开多少条未同步」——启动时的审计
                // 才是用户最常看到的那条，它自证了「这次检查一条未同步的行都没碰」。
                store.writeEvictAudit("自动检查", "未超水位：${before.brief()}" + skippedBrief(store))
                return "未超水位：${before.brief()}"
            }

            val why = if (before.pressured) before.over.joinToString("；") else "手动清理"
            val parts = ArrayList<String>()

            // ① 图片缓存（第 269 轮：保留个数单独计数 —— 原来「全保留」与「一个都没有」在审计里
            //    是同一句「只剩待传行引用的文件，没删」，看不出来到底留了几个）
            val (imgCount, imgBytes, imgKept) =
                if (before.imgFiles > 0) evictImages(ctx, store.outboxRowIds()) else Triple(0, 0L, 0)
            if (imgCount > 0) parts += "图片缓存 $imgCount 个 ${mb(imgBytes)}"
            if (imgKept > 0) parts += "图片缓存保留 $imgKept 个（待传行还要用）"
            if (imgCount == 0 && imgKept == 0 && before.imgFiles > 0) parts += "图片缓存里只剩待传行引用的文件，没删"

            // ①-b cacheDir 根下的临时件（第 280 轮）：下载中转 / 压缩中间件。水位里也计它，
            //     所以「图片缓存 0 MB 但 cacheDir 几十 MB」这种看不见的涨法不存在了。
            val (tmpGone, tmpBytes, tmpKept) = evictTemps(ctx, store.outboxRowIds())
            if (tmpGone > 0) parts += "临时副本 $tmpGone 个 ${mb(tmpBytes)}（下载中转/压缩中间件）"
            if (tmpKept > 0) parts += "临时副本保留 $tmpKept 个（1 小时内，或在待传行里）"

            // ② 超期已同步行（体积/行数压力下收紧到 30 天；用户手点「立即清理」也是 30 天，
            //    否则点了半天什么都没删，只能看到一句「没有 90 天前的行」，等于没提供出路）
            val days = if (force || before.dbBytes > DB_LIMIT_BYTES || before.rows > ROW_LIMIT) {
                KEEP_DAYS_UNDER_PRESSURE
            } else {
                KEEP_DAYS
            }
            // server_updated_at 存的是 SQLite datetime('now') 的 UTC 串（yyyy-MM-dd HH:mm:ss，无时区标记），
            // cutoff 必须按 UTC 格式化再做字符串比较；按设备本地时区会差一个时区偏移（CS-15）。
            // 第 304 轮：与 preview() 共用同一个 [cutoff]。
            val cut = cutoff(days)
            val gone = runCatching { store.evictSyncedRows(cut) }.getOrDefault(emptyMap())
            val rowsGone = gone.values.sum()
            // 第 266 轮：基础数据整表跳过，审计里必须写明「为什么某些表一条都没动」，
            // 否则下次看到「pregnancy 0 条」会以为过滤条件写错了。
            val keptTables = runCatching { store.tableCounts().keys.intersect(SyncStore.EVICT_PROTECTED_TABLES) }
                .getOrDefault(emptySet())
            if (keptTables.isNotEmpty()) parts += "基础数据整表跳过（${keptTables.sorted().joinToString(", ")}）"
            if (rowsGone > 0) {
                parts += "已同步行 $rowsGone 条（${gone.entries.joinToString(", ") { "${it.key} ${it.value}" }}，${days} 天前）"
            } else {
                parts += "没有 ${days} 天前的已同步行"
            }

            // ③ VACUUM（真删过东西才做；否则白占一次启动时间）
            val vacuumed = rowsGone > 0 || imgCount > 0 || tmpGone > 0
            if (vacuumed) runCatching { store.vacuum() }

            val after = marks(ctx, store)
            val detail = buildString {
                append("原因=").append(why)
                append("；").append(parts.joinToString("；"))
                if (vacuumed) append("；已 VACUUM")
                append(skippedBrief(store))
                append("；水位 ").append(before.brief()).append(" → ").append(after.brief())
            }
            store.writeEvictAudit(if (force) "手动清理" else "自动清理", detail)
            return if (imgCount > 0 || rowsGone > 0 || tmpGone > 0) {
                "已清理：${parts.joinToString("；")}。库 ${mb(after.dbBytes)} · 行 ${after.rows} · 图片缓存 ${mb(after.imgBytes)}"
            } else {
                "检查完没可清的：${parts.joinToString("；")}。当前 ${after.brief()}"
            }
        } finally {
            guard.set(false)
        }
    }

    /**
     * 第 437 轮（§5）：审计里那句「绕开了多少条未同步的数据」。
     *
     * [SyncStore.evictSyncedRows] 的谓词只动 `server_updated_at` 非空的已同步行，未同步的行
     * （`dirty = 1` / outbox 待发 / 冲突 / 失败箱）一条也删不到 —— 但那是实现细节，用户没有理由
     * 凭信任接受。把四个数写进每条审计（启动那次没超水位也写），事后翻「淘汰记录」就能自证。
     * 四项分列而不是给一个总数：和三格对不上时（例如 dirty 行有 op 已被算进待发）也说得清。
     */
    private fun skippedBrief(store: SyncStore): String {
        val u = runCatching { store.unsynced() }.getOrNull()
        val dirtyRows = runCatching { store.dirtyRowCount() }.getOrDefault(0)
        // 第 450 轮（L-765）：淘汰谓词里还有第五类排除 —— 记账过 `enc_unread:*` 的解不开行
        // （`evictSyncedRows` 的 NOT EXISTS 片段）。以前审计只报四类，坏行被静默跳过，
        // 用户看到「行 268 → 262」却找不到那第 7 条去哪了，容易误判成「坏行被悄悄删了」。
        val unread = runCatching { store.unreadableCount() }.getOrDefault(0)
        return "；绕开 本地改动 $dirtyRows / 待发 ${u?.pending ?: 0} / 冲突 ${u?.conflict ?: 0}" +
            " / 失败 ${u?.failed ?: 0} 条 / 无法解密 $unread 条（未同步一律不参与淘汰）"
    }

    private fun mb(bytes: Long): String =
        if (bytes < 1024 * 1024) "${bytes / 1024} KB" else String.format(Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0)
}
