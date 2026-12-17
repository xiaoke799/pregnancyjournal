package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.ApiException
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * 相册「先存手机、连上 NAS 再传」的本地队列（第 77 轮）。
 *
 * 为什么需要它：同步协议 v1 不传文件流，照片/视频只能走 `POST /photos`（multipart +
 * `X-PJ-File-Sha256`）。以前断网时上传直接报「连接超时」，用户在相册里挑的十几张照片
 * 等于白选一次，得知网了再重新一张张点。App 的定位是「手机随时记录，联网后再合并」，
 * 照片文件也该按这个口径来——第 70 轮的报告队列就是这么做的，这轮把相册补齐。
 *
 * 为什么不建新表：数据层固定 `sync_row / outbox / conflict / meta` 四张表，且同步协议
 * 不传文件字节。队列落在 `filesDir/pending-photos/<uuid>/{meta.json,payload.bin}`，
 * 天然持久、进程被杀也不丢；传成功就整目录删掉。照片元数据（分类/日期/标签/描述/孕周）
 * 在 meta.json 里，补传时按原样带上，等价于用户当时点的那次上传。
 */
data class PendingPhoto(
    val id: String,
    val pregnancyId: String,
    val photoType: String,
    /** 上 NAS 时的文件名（`photo.<扩展名>`，与服务端扩展名口径一致） */
    val fileName: String,
    /** 用户在系统相册里挑的那个文件名，只用于「待上传」卡展示（实测时 `photo.png` 看着莫名其妙） */
    val displayName: String,
    val mime: String,
    val mediaType: String,
    val photoDate: String?,
    val note: String?,
    val tags: String?,
    val gestWeek: Int?,
    val gestDay: Int?,
    val createdAt: String,
    val attempts: Int,
    val lastError: String?,
    val bytes: Long,
)

object PendingPhotos {

    private fun root(ctx: Context) = File(ctx.filesDir, "pending-photos")

    /** 队列内容（按进队时间排）。读坏的目录直接清掉，不让一份坏文件卡住整条队列。 */
    fun list(ctx: Context): List<PendingPhoto> {
        val dirs = root(ctx).listFiles()?.filter { it.isDirectory } ?: return emptyList()
        val out = ArrayList<PendingPhoto>(dirs.size)
        for (d in dirs) {
            val meta = runCatching { JSONObject(File(d, "meta.json").readText(Charsets.UTF_8)) }.getOrNull()
            val payload = File(d, "payload.bin")
            if (meta == null || !payload.isFile) {
                d.deleteRecursively()
                continue
            }
            out += PendingPhoto(
                id = d.name,
                pregnancyId = meta.optString("pregnancy_id"),
                photoType = meta.optString("photo_type").ifBlank { "belly" },
                fileName = meta.optString("file_name").ifBlank { "photo.jpg" },
                displayName = meta.optString("display_name").ifBlank {
                    meta.optString("file_name").ifBlank { "photo.jpg" }
                },
                mime = meta.optString("mime").ifBlank { "image/jpeg" },
                mediaType = meta.optString("media_type").ifBlank { "image" },
                photoDate = meta.optString("photo_date").takeIf { it.isNotBlank() },
                note = meta.optString("note").takeIf { it.isNotBlank() },
                tags = meta.optString("tags").takeIf { it.isNotBlank() },
                gestWeek = meta.optInt("gestational_week", -1).takeIf { it >= 0 },
                gestDay = meta.optInt("gestational_day", -1).takeIf { it >= 0 },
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
     * 断网时把一份照片/视频存进队列。
     * @return 入队后的记录（写盘失败返回 null，调用方仍按「没传上去」报给用户）
     */
    fun enqueue(
        ctx: Context,
        pregnancyId: String,
        photoType: String,
        fileName: String,
        displayName: String,
        mime: String,
        bytes: ByteArray,
        mediaType: String,
        photoDate: String?,
        note: String?,
        tags: String?,
        gestWeek: Int?,
        gestDay: Int?,
    ): PendingPhoto? = runCatching {
        val id = UUID.randomUUID().toString()
        val dir = File(root(ctx), id)
        dir.mkdirs()
        File(dir, "payload.bin").writeBytes(bytes)
        val now = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(Date())
        val p = PendingPhoto(
            id = id,
            pregnancyId = pregnancyId,
            photoType = photoType,
            fileName = fileName,
            displayName = displayName,
            mime = mime,
            mediaType = mediaType,
            photoDate = photoDate,
            note = note,
            tags = tags,
            gestWeek = gestWeek,
            gestDay = gestDay,
            createdAt = now,
            attempts = 0,
            lastError = null,
            bytes = bytes.size.toLong(),
        )
        writeMeta(ctx, p, 0, null)
        p
    }.getOrNull()

    fun discard(ctx: Context, id: String) {
        runCatching { File(root(ctx), id).deleteRecursively() }
    }

    /** 补传时要带上的表单字段：与上传弹窗当时拼的 `extra` 完全同一套键名。 */
    private fun extraOf(p: PendingPhoto): Map<String, String> = buildMap {
        put("media_type", p.mediaType)
        p.photoDate?.let { put("photo_date", it) }
        p.note?.let { put("note", it) }
        p.tags?.let { put("tags", it) }
        p.gestWeek?.let { put("gestational_week", it.toString()) }
        p.gestDay?.let { put("gestational_day", it.toString()) }
    }

    private fun writeMeta(ctx: Context, p: PendingPhoto, attempts: Int, lastError: String?) {
        runCatching {
            File(root(ctx), p.id).mkdirs()
            File(root(ctx), p.id + "/meta.json").writeText(
                JSONObject().apply {
                    put("pregnancy_id", p.pregnancyId)
                    put("photo_type", p.photoType)
                    put("file_name", p.fileName)
                    put("display_name", p.displayName)
                    put("mime", p.mime)
                    put("media_type", p.mediaType)
                    put("photo_date", p.photoDate ?: "")
                    put("note", p.note ?: "")
                    put("tags", p.tags ?: "")
                    put("gestational_week", p.gestWeek ?: -1)
                    put("gestational_day", p.gestDay ?: -1)
                    put("created_at", p.createdAt)
                    put("attempts", attempts)
                    put("last_error", lastError ?: "")
                }.toString(),
                Charsets.UTF_8,
            )
        }
    }

    private fun isNetworkError(e: Throwable): Boolean =
        e is java.io.IOException || (e is ApiException && e.httpCode == 0)

    /**
     * 把队列里的照片全传一遍：传上去就地写回本地行（与服务端返回的整行对齐，
     * 之后 pull 下来不会判成冲突），然后删掉队列目录。
     *
     * 遇到「根本没连上」（`httpCode == 0` 那一类）立刻收工：后面的也一样传不上去，
     * 逐个撞 8 秒超时只会让用户以为卡了。服务端明确拒绝（扩展名不对 / sha256 不符等 4xx）
     * 不算网络问题，留着并记下原因，让用户在待上传卡里看到，不静默丢掉用户选的图。
     *
     * @return 这次传上去的张数
     */
    fun flush(ctx: Context, api: ApiClient, repo: Repository): Int {
        var done = 0
        for (p in list(ctx)) {
            val payload = File(root(ctx), p.id + "/payload.bin")
            val bytes = runCatching { payload.readBytes() }.getOrNull()
            if (bytes == null) {
                discard(ctx, p.id)
                continue
            }
            try {
                val saved = api.uploadPhoto(
                    pregnancyId = p.pregnancyId,
                    photoType = p.photoType,
                    fileName = p.fileName,
                    mime = p.mime,
                    bytes = bytes,
                    extra = extraOf(p),
                )
                repo.applyServerPhoto(saved)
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
