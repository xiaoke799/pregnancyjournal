package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import android.util.Log
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.isRetryableTransport
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * 产检报告「先存手机、连上 NAS 再传」的本地队列。
 *
 * 为什么需要它：同步协议 v1 不传文件流，报告只能走 `POST /checkups/:id/reports`
 * （multipart + `X-PJ-File-Sha256`）。以前断网直接报「连接超时」，用户勾的检查单等于白选一次，
 * 得回相册重新点。而 App 的定位是「手机随时记录，联网后再合并」，报告文件也该按这个口径来。
 *
 * 为什么不建新表：数据层固定 `sync_row / outbox / conflict / meta` 四张表。队列落在
 * `filesDir/pending-reports/<uuid>/{meta.json,payload.bin}`，天然持久、进程被杀也不丢；
 * 传成功就整目录删掉，不会把「文件字节」塞进数据库。
 */
data class PendingReport(
    val id: String,
    val checkupId: String,
    val checkupType: String,
    val category: String,
    val subItem: String?,
    val fileName: String,
    val mime: String,
    val createdAt: String,
    val attempts: Int,
    val lastError: String?,
    val bytes: Long,
)

object PendingReports {

    private fun root(ctx: Context) = File(ctx.filesDir, "pending-reports")

    /** 队列内容（按进队时间排）。读坏的目录直接清掉，不让一份坏文件卡住整条队列。 */
    fun list(ctx: Context): List<PendingReport> {
        val dirs = root(ctx).listFiles()?.filter { it.isDirectory } ?: return emptyList()
        val out = ArrayList<PendingReport>(dirs.size)
        for (d in dirs) {
            val meta = runCatching { JSONObject(File(d, "meta.json").readText(Charsets.UTF_8)) }.getOrNull()
            val payload = File(d, "payload.bin")
            if (meta == null || !payload.isFile) {
                d.deleteRecursively()
                continue
            }
            out += PendingReport(
                id = d.name,
                checkupId = meta.optString("checkup_id"),
                checkupType = meta.optString("checkup_type").ifBlank { "standard" },
                category = meta.optString("category").ifBlank { "其他" },
                subItem = meta.optString("sub_item").takeIf { it.isNotBlank() },
                fileName = meta.optString("file_name").ifBlank { "报告" },
                mime = meta.optString("mime").ifBlank { "application/octet-stream" },
                createdAt = meta.optString("created_at"),
                attempts = meta.optInt("attempts", 0),
                lastError = meta.optString("last_error").takeIf { it.isNotBlank() },
                bytes = payload.length(),
            )
        }
        return out.sortedWith(compareBy({ it.createdAt }, { it.id }))
    }

    fun count(ctx: Context): Int = root(ctx).listFiles()?.count { it.isDirectory } ?: 0

    /**
     * 断网时把一份报告存进队列。
     *
     * 第 157 轮：改吃 [UploadSource]，边读边写盘 —— 50MB 的报告以前要「读整份 + 写整份」两份内存。
     * @return 入队后的记录（写盘失败返回 null，调用方仍按「没传上去」报给用户）
     */
    fun enqueueSource(
        ctx: Context,
        checkupId: String,
        checkupType: String,
        category: String,
        subItem: String?,
        fileName: String,
        mime: String,
        source: com.xiaoke799.pregnancyjournal.net.UploadSource,
    ): PendingReport? = runCatching {
        val id = UUID.randomUUID().toString()
        val dir = File(root(ctx), id)
        dir.mkdirs()
        source.open().use { ins ->
            File(dir, "payload.bin").outputStream().use { os -> ins.copyTo(os) }
        }
        val now = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(Date())
        File(dir, "meta.json").writeText(
            JSONObject().apply {
                put("checkup_id", checkupId)
                put("checkup_type", checkupType)
                put("category", category)
                put("sub_item", subItem ?: "")
                put("file_name", fileName)
                put("mime", mime)
                put("created_at", now)
                put("attempts", 0)
            }.toString(),
            Charsets.UTF_8,
        )
        PendingReport(id, checkupId, checkupType, category, subItem, fileName, mime, now, 0, null, source.length)
    }.onFailure { Log.w("PjPending", "入队待传报告写盘失败：${it.javaClass.simpleName}") }
        .getOrNull()

    fun discard(ctx: Context, id: String) {
        runCatching { File(root(ctx), id).deleteRecursively() }
    }

    private fun writeMeta(ctx: Context, p: PendingReport, attempts: Int, lastError: String?) {
        runCatching {
            File(root(ctx), p.id + "/meta.json").writeText(
                JSONObject().apply {
                    put("checkup_id", p.checkupId)
                    put("checkup_type", p.checkupType)
                    put("category", p.category)
                    put("sub_item", p.subItem ?: "")
                    put("file_name", p.fileName)
                    put("mime", p.mime)
                    put("created_at", p.createdAt)
                    put("attempts", attempts)
                    put("last_error", lastError ?: "")
                }.toString(),
                Charsets.UTF_8,
            )
        }
    }

    // 判据统一收在 net/ApiClient.kt 的 isRetryableTransport()（第 84 轮）：断网、网关 5xx、
    // NAS 暂时写不进去都算「等会儿还能成」，只有服务端明确拒收才逐张报原因
    private fun isNetworkError(e: Throwable): Boolean = e.isRetryableTransport()

    /**
     * 把队列里的报告全传一遍。
     *
     * 遇到「根本没连上」（`httpCode == 0` 那一类）就**立刻收工**：后面的也一样传不上去，
     * 逐个撞 8 秒超时只会让用户以为卡了。服务端明确拒绝（扩展名不对 / 不是真 PDF 等 4xx）
     * 不算网络问题，留着并在下一份里让用户看到原因，不静默丢掉用户勾的文件。
     *
     * @return 这次传上去的份数
     */
    fun flush(ctx: Context, api: ApiClient): Int {
        var done = 0
        for (p in list(ctx)) {
            val payload = File(root(ctx), p.id + "/payload.bin")
            if (!payload.isFile || payload.length() <= 0) {
                discard(ctx, p.id)
                continue
            }
            try {
                // 第 157 轮：补传从磁盘现读现写，不再 readBytes()
                api.checkupReportUpload(
                    checkupId = p.checkupId,
                    checkupType = p.checkupType,
                    category = p.category,
                    subItem = p.subItem,
                    fileName = p.fileName,
                    mime = p.mime,
                    source = com.xiaoke799.pregnancyjournal.net.UploadSource.ofFile(payload),
                )
                discard(ctx, p.id)
                done += 1
            } catch (e: Exception) {
                writeMeta(ctx, p, p.attempts + 1, e.message ?: "上传失败")
                if (isNetworkError(e)) return done
            }
        }
        return done
    }
}
