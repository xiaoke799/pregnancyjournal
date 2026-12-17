package com.xiaoke799.pregnancyjournal.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BrokenImage
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material3.Icon
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.xiaoke799.pregnancyjournal.net.ApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 相册图片的下载 + 解码 + 缓存。
 *
 * 网页端是浏览器直接 `<img src="/api/v1/photos/:id/thumbnail">`；App 里没有浏览器，
 * 所以自己拉字节：内存 LRU（解码后的 Bitmap，按 KB 计）+ 磁盘缓存（原始字节，
 * 放在 cacheDir —— 这是**可以随时清掉**的副本，原图永远只在 NAS 上）。
 *
 * ⚠️ 只用缩略图铺网格、点开才拉原图；原图按目标尺寸降采样解码，避免一张 12MP
 * 照片在手机上占 48MB。视频的「缩略图」是服务端抽的首帧（jpg），照常走这条缓存；
 * 视频本体的下载不走这里，由 `ApiClient.photoDownloadTo` 流式落盘给 `VideoPlayer`。
 */
object PhotoImages {

    private val mem = object : LruCache<String, Bitmap>(8 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }

    /**
     * 视频卡封面的「版本号」（第 42 轮）：用户点开播过一段视频之后，卡片上那张灰瓦片
     * 就该换成真首帧。封面是**展示层**的缓存，不进同步库，所以用这个 Compose 快照状态
     * 通知所有正在显示的卡片重新取一次图 —— 只加一个 Int，不引入事件总线。
     */
    var posterVersion by mutableIntStateOf(0)
        private set

    fun bumpPosterVersion() {
        posterVersion += 1
    }

    /**
     * 视频卡封面。
     *
     * 网页端的口径是「服务端抽了首帧就用 jpg，抽不到退回 `<video>` 取首帧」——
     * 后者在浏览器里等于把整段视频拉下来（`video-poster.js` 注释里记的那 77MB）。
     * 手机上更不能这么干：`/thumbnail` 在没封面时返回的就是原 mp4 本体，
     * 一屏五段视频 = 几百兆流量，而且 `decode()` 也解不出图（12MB 闸门直接 null）。
     *
     * 所以这里分两条路：
     *   · 服务端**真抽到了**首帧（thumbnail_path ≠ file_path）→ 走原来的缩略图缓存；
     *   · 没抽到 → **不发** /thumbnail 请求，先看本地抽帧缓存（用户播过的视频会留一张），
     *     视频本体已在 cacheDir 就现抽一帧存起来，否则返回 null 交给占位图标。
     */
    suspend fun loadVideoCard(
        ctx: Context,
        api: ApiClient,
        id: String,
        hasServerPoster: Boolean,
    ): Bitmap? = withContext(Dispatchers.IO) {
        if (hasServerPoster) {
            load(ctx, api, id, full = false)?.let { return@withContext it }
            // 封面文件丢了（服务端清过盘 / 老数据回填失败）：退回本地那张，别直接裂开
        }
        VideoPosters.local(ctx, id)?.let { return@withContext it }
        val video = videoCacheFile(ctx, id) ?: return@withContext null
        // 已经下到本地的视频：现抽一帧，下次进相册就直接命中
        if (VideoPosters.capture(ctx, video, id)) VideoPosters.local(ctx, id) else null
    }

    /** `cacheDir/videos/<id>.<ext>`：扩展名来自 file_path，拼不出来就按目录里找同名前缀 */
    fun videoCacheFile(ctx: Context, id: String): File? {
        val dir = File(ctx.cacheDir, "videos")
        if (!dir.exists()) return null
        return dir.listFiles()?.firstOrNull { it.isFile && it.name.startsWith("$id.") && it.length() > 0 }
    }

    fun cached(id: String, full: Boolean): Bitmap? = mem.get(key(id, full))

    suspend fun load(
        ctx: Context,
        api: ApiClient,
        id: String,
        full: Boolean,
        maxDim: Int = if (full) 1600 else 480,
    ): Bitmap? = withContext(Dispatchers.IO) {
        cached(id, full)?.let { return@withContext it }
        val dir = File(ctx.cacheDir, "photos").apply { if (!exists()) mkdirs() }
        val file = File(dir, (if (full) "full_" else "thumb_") + safe(id) + ".img")
        val bytes = try {
            if (file.exists() && file.length() > 0) file.readBytes()
            else {
                val fetched = if (full) api.photoFile(id) else api.photoThumbnail(id)
                // 视频的「缩略图」在没抽到封面时是原视频文件，几十 MB 且解不出图：
                // 超过 12MB 就不落盘也不解码，交给占位图标（避免把手机内存吃穿）。
                if (fetched.size > 12 * 1024 * 1024) return@withContext null
                runCatching { file.writeBytes(fetched) }
                fetched
            }
        } catch (e: Exception) {
            return@withContext null
        }
        val bmp = decode(bytes, maxDim) ?: run {
            // 缓存文件坏了（半截下载 / 不是图片）：删掉，下次重新拉
            runCatching { file.delete() }
            return@withContext null
        }
        mem.put(key(id, full), bmp)
        bmp
    }

    private fun key(id: String, full: Boolean) = (if (full) "f:" else "t:") + id

    private fun safe(id: String) = id.replace(Regex("[^A-Za-z0-9_-]"), "_")

    private fun decode(bytes: ByteArray, maxDim: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > maxDim * 2 || bounds.outHeight / sample > maxDim * 2) sample *= 2
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) }.getOrNull()
    }
}

/**
 * 一张 NAS 上的图。`full = false` 走缩略图（网格/卡片），`true` 走原图（预览）。
 * 拉不到就显示灰底破图标 —— 不假装成功，也不让整页崩掉。
 *
 * `onResult`（可选）在拉取结束时回调是否拿到图：预览弹窗靠它决定要不要走网页端
 * `imagePreviewFailed` 那条「这个文件无法预览 + 下载原文件」的兜底分支。
 */
@Composable
fun PhotoImage(
    api: ApiClient,
    id: String,
    full: Boolean,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    onResult: ((Boolean) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    var bmp by remember(id, full) { mutableStateOf(PhotoImages.cached(id, full)) }
    LaunchedEffect(id, full) {
        if (bmp == null) bmp = PhotoImages.load(ctx, api, id, full)
        onResult?.invoke(bmp != null)
    }
    val image = bmp
    if (image != null) {
        Image(
            bitmap = image.asImageBitmap(),
            contentDescription = null,
            modifier = modifier,
            contentScale = contentScale,
        )
    } else {
        Box(
            modifier.background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Outlined.BrokenImage,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                modifier = Modifier.fillMaxSize(0.28f),
            )
        }
    }
}

/**
 * 视频卡的图（第 42 轮新增，`PhotoCard` / `PreviewDialog` 共用）。
 *
 * 与 [PhotoImage] 的差别只有一处，但很关键：`hasServerPoster == false` 时**不发请求**。
 * 服务端没抽到封面的时候 `/thumbnail` 返回的是原视频字节，拉一次就是几十兆，
 * 而且解不成图 —— 光看结果（灰底占位）与现在一样，代价却完全不同。
 *
 * 拿不到就画深色底 + 胶片图标（视频占位），不是「图片坏了」的破图图标。
 */
@Composable
fun VideoThumb(
    api: ApiClient,
    id: String,
    hasServerPoster: Boolean,
    modifier: Modifier = Modifier,
    onResult: ((Boolean) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    // 读一下版本号：用户播完那段视频、抽帧成功之后，卡片要自己换成真封面
    val version = PhotoImages.posterVersion
    var bmp by remember(id) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(id, hasServerPoster, version) {
        bmp = PhotoImages.loadVideoCard(ctx, api, id, hasServerPoster)
        onResult?.invoke(bmp != null)
    }
    val image = bmp
    if (image != null) {
        Image(
            bitmap = image.asImageBitmap(),
            contentDescription = null,
            modifier = modifier,
            contentScale = ContentScale.Crop,
        )
    } else {
        Box(
            modifier.background(Pj.c(0xFF2E2A31)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Outlined.Movie,
                contentDescription = null,
                tint = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.55f),
                modifier = Modifier.fillMaxSize(0.26f),
            )
        }
    }
}

/**
 * 视频卡的「本地首帧」缓存（第 42 轮）。
 *
 * 网页端靠服务端 ffmpeg 抽帧；这台机器（以及任何没装 ffmpeg 的 NAS）抽不出来，
 * 卡片就只能是灰瓦片 —— 而用户明明已经在这台手机上看过那段视频。既然播放时
 * 文件已经落到 `cacheDir/videos`，就用 `MediaMetadataRetriever` 现抽一帧存成 jpg，
 * 下次进相册直接命中：**不依赖服务端能力，也不额外下载任何字节**。
 *
 * 纪律：只写 `cacheDir`（可随时清），抽不出帧就返回 false 保持占位，不假装成功。
 */
object VideoPosters {

    /** 封面张数上限（一张 ≈ 20~60KB，40 张顶多 2MB；按末次使用时间淘汰最旧的） */
    private const val MAX_FILES = 40
    private const val MAX_SIDE = 480
    private const val QUALITY = 82

    private val mem = object : LruCache<String, Bitmap>(4 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }

    fun dir(ctx: Context): File = File(ctx.cacheDir, "videothumb").apply { if (!exists()) mkdirs() }

    fun fileOf(ctx: Context, id: String): File =
        File(dir(ctx), id.replace(Regex("[^A-Za-z0-9_-]"), "_") + ".jpg")

    suspend fun local(ctx: Context, id: String): Bitmap? = withContext(Dispatchers.IO) {
        mem.get(id)?.let { return@withContext it }
        val f = fileOf(ctx, id)
        if (!f.exists() || f.length() <= 0) return@withContext null
        val bmp = runCatching { BitmapFactory.decodeFile(f.absolutePath) }.getOrNull()
            ?: run {
                runCatching { f.delete() }
                return@withContext null
            }
        mem.put(id, bmp)
        bmp
    }

    /** 从本地视频文件抽 1 秒处那一帧（与网页端 `#t=0.5` 同一口径：0 帧常是黑屏） */
    suspend fun capture(ctx: Context, video: File, id: String): Boolean = withContext(Dispatchers.IO) {
        if (!video.exists() || video.length() <= 0) return@withContext false
        val mmr = MediaMetadataRetriever()
        try {
            mmr.setDataSource(video.absolutePath)
            val frame = mmr.getFrameAtTime(1_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: mmr.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: return@withContext false
            val w = frame.width
            val h = frame.height
            if (w <= 0 || h <= 0) return@withContext false
            val scale = MAX_SIDE.toFloat() / maxOf(w, h)
            val scaled = if (scale >= 1f) frame else Bitmap.createScaledBitmap(
                frame,
                (w * scale).toInt().coerceAtLeast(1),
                (h * scale).toInt().coerceAtLeast(1),
                true,
            )
            val out = fileOf(ctx, id)
            val tmp = File(out.parentFile, out.name + ".tmp")
            val ok = runCatching {
                FileOutputStream(tmp).use { scaled.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
                tmp.length() > 0
            }.getOrDefault(false)
            if (!ok) {
                runCatching { tmp.delete() }
                return@withContext false
            }
            if (out.exists()) runCatching { out.delete() }
            if (!tmp.renameTo(out)) {
                runCatching { tmp.delete() }
                return@withContext false
            }
            out.setLastModified(System.currentTimeMillis())
            mem.put(id, scaled)
            prune(ctx)
            true
        } catch (e: Exception) {
            false
        } finally {
            runCatching { mmr.release() }
        }
    }

    /** 冷启动 / 每次抽帧后按张数收一遍：只删 cacheDir 里的封面，NAS 上的东西一件不动 */
    fun prune(ctx: Context) {
        val files = dir(ctx).listFiles()?.filter { it.isFile }?.sortedByDescending { it.lastModified() } ?: return
        files.drop(MAX_FILES).forEach { runCatching { it.delete() } }
    }
}
