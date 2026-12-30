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
 * 日记插图「先存手机、连上 NAS 再传」（第 78 轮）。
 *
 * 与相册（第 77 轮）、产检报告（第 70 轮）同一个口径，但日记插图多一步：正文里必须**当场**
 * 有一个图片块，用户才能边写边看。断网时拿不到服务端地址，所以正文先写占位
 * `pj-pending://<队列 id>`：
 *
 * 1. 编辑器/正文渲染层见这个 scheme 就读队列里的本地文件，右上角打「待上传」角标 ——
 *    手机上看到的就是刚挑的那张图；
 * 2. 保存照旧（正文、image_urls 都带占位进本地库与 outbox），随后正常推送；
 * 3. 网络一通（`sync.onSynced` 或用户点「立即上传」），这里把文件传到
 *    `POST /daily-records/diary-image`，拿回真地址后调
 *    [Repository.replaceDiaryImagePlaceholder] 把本地正文与 image_urls 一起换掉再推一次 ——
 *    网页端这时才看到真图，期间那条日记在网页端是「图裂」，所以补传窗口越短越好（自动跑）。
 *
 * 为什么占位而不是「先不插图」：这台手机的定位是随时记录，写完就关；让用户记得稍后回来补图
 * 等于没做。为什么落 `filesDir` 而不是建表：数据层固定 `sync_row / outbox / conflict / meta`
 * 四张表，且同步协议不传文件字节（与 70、77 轮一致）。
 */
const val PENDING_IMAGE_SCHEME = "pj-pending://"

data class PendingDiaryImage(
    val id: String,
    val pregnancyId: String,
    /** 上 NAS 时的文件名（按 mime 补齐扩展名，服务端只认 jpg/png/webp/heic/heif） */
    val fileName: String,
    /** 用户在系统相册里挑的原名，只给界面看 */
    val displayName: String,
    val mime: String,
    val createdAt: String,
    val attempts: Int,
    val lastError: String?,
    val bytes: Long,
    /**
     * 已经传到 NAS 的地址（第 157 轮）。
     *
     * 以前「传成功但正文里还没保存」时只记一句原因、把队列留着，下次 flush 又整份重传 ——
     * 4MB 的图每次启动都重来一遍，服务端还会多出一张没人引用的孤儿图。记住地址之后，
     * 下次只做「回填占位」，不再重传。
     */
    val remoteUrl: String? = null,
)

object PendingDiaryImages {

    private fun root(ctx: Context) = File(ctx.filesDir, "pending-diary-images")

    /** 队列里那张图的本地文件（渲染占位时直接读它）。不存在返回 null。 */
    fun payloadFile(ctx: Context, id: String): File? =
        File(root(ctx), id + "/payload.bin").takeIf { it.isFile && it.length() > 0 }

    fun list(ctx: Context): List<PendingDiaryImage> {
        val dirs = root(ctx).listFiles()?.filter { it.isDirectory } ?: return emptyList()
        val out = ArrayList<PendingDiaryImage>(dirs.size)
        for (d in dirs) {
            val meta = runCatching { JSONObject(File(d, "meta.json").readText(Charsets.UTF_8)) }.getOrNull()
            val payload = File(d, "payload.bin")
            if (meta == null || !payload.isFile) {
                d.deleteRecursively()
                continue
            }
            out += PendingDiaryImage(
                id = d.name,
                pregnancyId = meta.optString("pregnancy_id"),
                fileName = meta.optString("file_name").ifBlank { "diary.jpg" },
                displayName = meta.optString("display_name").ifBlank {
                    meta.optString("file_name").ifBlank { "diary.jpg" }
                },
                mime = meta.optString("mime").ifBlank { "image/jpeg" },
                createdAt = meta.optString("created_at"),
                attempts = meta.optInt("attempts", 0),
                lastError = meta.optString("last_error").takeIf { it.isNotBlank() },
                bytes = payload.length(),
                remoteUrl = meta.optString("remote_url").takeIf { it.isNotBlank() },
            )
        }
        return out.sortedWith(compareBy({ it.createdAt }, { it.id }))
    }

    fun count(ctx: Context): Int = root(ctx).listFiles()?.count { it.isDirectory } ?: 0

    /**
     * 断网时把一张插图存进队列；写盘失败返回 null（调用方照旧按「没传上去」告知用户）。
     *
     * 第 157 轮：改吃 [UploadSource]，字节边读边写盘，不再把整张图读进堆再写第二遍。
     */
    fun enqueueSource(
        ctx: Context,
        pregnancyId: String,
        fileName: String,
        displayName: String,
        mime: String,
        source: com.xiaoke799.pregnancyjournal.net.UploadSource,
    ): PendingDiaryImage? = runCatching {
        val id = UUID.randomUUID().toString()
        val dir = File(root(ctx), id)
        dir.mkdirs()
        source.open().use { ins ->
            File(dir, "payload.bin").outputStream().use { os -> ins.copyTo(os) }
        }
        val p = PendingDiaryImage(
            id = id,
            pregnancyId = pregnancyId,
            fileName = fileName,
            displayName = displayName,
            mime = mime,
            createdAt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(Date()),
            attempts = 0,
            lastError = null,
            bytes = source.length,
        )
        writeMeta(ctx, p, 0, null)
        p
    }.onFailure { Log.w("PjPending", "入队待传日记插图写盘失败：${it.javaClass.simpleName}") }
        .getOrNull()

    fun discard(ctx: Context, id: String) {
        runCatching { File(root(ctx), id).deleteRecursively() }
    }

    /**
     * 正文里出现的占位 id（`pj-pending://<id>`）。删整篇日记时按这张单子清队列，
     * 否则正文没了、字节还留着，谁也回填不了（第 80 轮）。
     */
    fun placeholderIdsIn(html: String?): List<String> {
        if (html.isNullOrBlank() || !html.contains(PENDING_IMAGE_SCHEME)) return emptyList()
        val out = ArrayList<String>()
        var i = html.indexOf(PENDING_IMAGE_SCHEME)
        while (i >= 0) {
            val start = i + PENDING_IMAGE_SCHEME.length
            var end = start
            while (end < html.length && html[end] !in charArrayOf('"', '<', ' ', '\'', ')')) end++
            val id = html.substring(start, end)
            if (id.isNotBlank() && id !in out) out += id
            i = html.indexOf(PENDING_IMAGE_SCHEME, end)
        }
        return out
    }

    private fun writeMeta(
        ctx: Context,
        p: PendingDiaryImage,
        attempts: Int,
        lastError: String?,
        remoteUrl: String? = p.remoteUrl,
    ) {
        runCatching {
            File(root(ctx), p.id).mkdirs()
            File(root(ctx), p.id + "/meta.json").writeText(
                JSONObject().apply {
                    put("pregnancy_id", p.pregnancyId)
                    put("file_name", p.fileName)
                    put("display_name", p.displayName)
                    put("mime", p.mime)
                    put("created_at", p.createdAt)
                    put("attempts", attempts)
                    put("last_error", lastError ?: "")
                    put("remote_url", remoteUrl ?: "")
                }.toString(),
                Charsets.UTF_8,
            )
        }
    }

    // 判据统一收在 net/ApiClient.kt 的 isRetryableTransport()（第 84 轮）：断网、网关 5xx、
    // NAS 暂时写不进去都算「等会儿还能成」，只有服务端明确拒收才逐张报原因
    private fun isNetworkError(e: Throwable): Boolean = e.isRetryableTransport()

    /**
     * 把队列里的插图全补传一遍：传上去 → 回填正文里的占位 → 删队列目录。
     *
     * 正文还没保存（占位改了 0 条）时不丢队列，只记一条原因 ——
     * 用户可能正在编辑、还没点保存，过一会儿再补就对了；实在不要了可以在日记页顶部点「丢弃」。
     *
     * @return 这次补传成功并回填了几张
     */
    fun flush(ctx: Context, api: ApiClient, repo: Repository): Int {
        var done = 0
        for (p in list(ctx)) {
            val file = payloadFile(ctx, p.id)
            if (file == null) {
                discard(ctx, p.id)
                continue
            }
            try {
                // 第 157 轮：补传也从磁盘现读现写，不再 `readBytes()` 把整张图顶进堆。
                // 已经传成功过（正文当时还没保存）就直接拿记住的地址回填，不重传第二遍。
                val url = p.remoteUrl ?: run {
                    val res = api.uploadDiaryImage(
                        p.fileName, p.mime, com.xiaoke799.pregnancyjournal.net.UploadSource.ofFile(file), p.pregnancyId,
                    )
                    val u = res.optString("url")
                    if (u.isBlank()) throw IllegalStateException("服务端没有返回图片地址")
                    writeMeta(ctx, p, p.attempts + 1, null, u)
                    u
                }
                val changed = repo.replaceDiaryImagePlaceholder(p.id, url)
                if (changed == 0) {
                    // 把已传成功的地址留在 meta 里，下次只回填、不重传
                    writeMeta(ctx, p, p.attempts + 1, "正文里还没保存这张图", url)
                    continue
                }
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
