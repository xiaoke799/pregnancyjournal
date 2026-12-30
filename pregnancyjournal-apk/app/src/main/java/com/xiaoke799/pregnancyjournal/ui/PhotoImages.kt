package com.xiaoke799.pregnancyjournal.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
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

    /** 超过这个字节数就不落盘也不解码（视频被当成「缩略图」返回时） */
    private const val MAX_BYTES = 12 * 1024 * 1024

    /**
     * 原图口子（第 394 轮）：相册上传允许 100MB 的原图，NAS 上这张「孕肚照」实际是 14.5MB 的 4K PNG。
     * 以前原图也套用 12MB 这条线，于是它**永远**只能落进失败分支 —— 而分支文案又说「文件已丢失 / 格式不支持」，
     * 两句全是假的。原图放宽到 48MB 后再试解码，解不出来才报「解不出来」。
     */
    private const val MAX_FULL_BYTES = 48L * 1024 * 1024

    private fun fileOf(ctx: Context, id: String, full: Boolean): File =
        File(
            File(ctx.cacheDir, "photos").apply { if (!exists()) mkdirs() },
            (if (full) "full_" else "thumb_") + safe(id) + ".img",
        )

    private fun etagFileOf(ctx: Context, id: String, full: Boolean): File =
        File(fileOf(ctx, id, full).parentFile, (if (full) "full_" else "thumb_") + safe(id) + ".etag")

    private fun etagOf(ctx: Context, id: String, full: Boolean): String? =
        runCatching { etagFileOf(ctx, id, full).takeIf { it.exists() }?.readText()?.trim() }
            .getOrNull()?.takeIf { !it.isNullOrBlank() }

    private fun writeEtag(ctx: Context, id: String, full: Boolean, etag: String?) {
        val f = etagFileOf(ctx, id, full)
        runCatching {
            if (etag.isNullOrBlank()) {
                if (f.exists()) f.delete()
            } else {
                f.writeText(etag)
            }
        }
    }

    /** 只读磁盘副本（不联网）：进相册第一眼先有瓦片 */
    suspend fun fromDisk(ctx: Context, id: String, full: Boolean, maxDim: Int = if (full) 1600 else 480): Bitmap? =
        withContext(Dispatchers.IO) {
            cached(id, full)?.let { return@withContext it }
            val file = fileOf(ctx, id, full)
            if (!file.exists() || file.length() <= 0) return@withContext null
            val bmp = decode(file.readBytes(), maxDim) ?: run {
                runCatching { file.delete() }
                return@withContext null
            }
            mem.put(key(id, full), bmp)
            bmp
        }

    /**
     * 联网取一份（本机没有副本时走这条）。用条件请求那条路（不带 `If-None-Match`），
     * 顺带把服务端给的 ETag 留下 —— 之后校验「还在吗」就只花一个 304（第 177 轮）。
     */
    /** 取图的结果：要么有图，要么有原因（第 394 轮，CS-44） */
    data class FetchOutcome(val bmp: Bitmap?, val error: Throwable?)

    /** 这份文件在 NAS 上确实不在了（403 / 404 / 410） */
    class PhotoMissingException(message: String) : Exception(message)

    /** 字节拿到了，但这台手机解不出来（TIFF / HEIC，或文件本身坏了） */
    class PhotoDecodeException(message: String) : Exception(message)

    /** 服务端把视频原文件当缩略图返回，几十 MB，不落盘也不解码 */
    class PhotoTooLargeException(message: String) : Exception(message)

    /**
     * 联网取一份，并且**把失败原因带出来**。
     *
     * 第 394 轮修 L-684：以前这里是 `catch (e: Exception) { return null }`，界面只拿到 null，
     * 于是预览弹窗把「NAS 连上了但一直没回包」说成「文件已丢失 / 格式不支持（如 TIFF）」——
     * 用户在挂起桩下真跑时看到的就是这句假话（CS-44）。
     *
     * 读超时收到 30s：原图这条原来是 60s，两条线路串行再加一记「还在吗」最坏要 4 分钟才给一句话（L-685）；
     * 两条线路 × (3s 建连 + 30s 读) ≈ 66s，仍在 CS-44 要求的一次失败 ≤90s 之内。
     */
    suspend fun fetchOutcome(
        ctx: Context,
        api: ApiClient,
        id: String,
        full: Boolean,
        maxDim: Int = if (full) 1600 else 480,
        readTimeoutMs: Int = 30_000,
    ): FetchOutcome = withContext(Dispatchers.IO) {
        val result = try {
            if (full) api.photoFileCheck(id, etag = null, readTimeoutMs = readTimeoutMs)
            else api.photoThumbnailCheck(id, etag = null, readTimeoutMs = readTimeoutMs)
        } catch (e: Exception) {
            return@withContext FetchOutcome(null, e)
        }
        when (result) {
            is ApiClient.BinaryCheck.Gone -> FetchOutcome(
                null,
                PhotoMissingException("这份文件在 NAS 上已经不在了（可能被删掉，或路径换过）"),
            )
            // 没带 If-None-Match 却回 304：极少数服务端会这么干，交给调用方按「副本还在」处理
            is ApiClient.BinaryCheck.NotModified -> FetchOutcome(null, null)
            is ApiClient.BinaryCheck.Fresh -> {
                // 视频的「缩略图」在没抽到封面时是原视频文件，几十 MB 且解不出图：
                // 缩略图口子仍然卡 12MB；**原图**按相册允许的 100MB 放宽到 48MB，别把真照片挡在外面。
                val limit = if (full) MAX_FULL_BYTES else MAX_BYTES.toLong()
                if (result.bytes.size.toLong() > limit) {
                    val mb = String.format(java.util.Locale.US, "%.1f", result.bytes.size / 1048576.0)
                    FetchOutcome(
                        null,
                        PhotoTooLargeException(
                            "这张图有 $mb MB，超过手机端直接预览的上限（${limit / 1048576} MB）—— 可以下载到本地再看",
                        ),
                    )
                } else {
                    val bmp = decode(result.bytes, maxDim)
                    if (bmp == null) {
                        FetchOutcome(null, PhotoDecodeException("图片字节拿到了，但手机解不出来（可能是 TIFF / HEIC，或文件已损坏）"))
                    } else {
                        runCatching { fileOf(ctx, id, full).writeBytes(result.bytes) }
                        writeEtag(ctx, id, full, result.etag)
                        mem.put(key(id, full), bmp)
                        FetchOutcome(bmp, null)
                    }
                }
            }
        }
    }

    /** 只要图、不要原因的老调用方（视频卡 / [load]） */
    suspend fun fetch(
        ctx: Context,
        api: ApiClient,
        id: String,
        full: Boolean,
        maxDim: Int = if (full) 1600 else 480,
    ): Bitmap? = fetchOutcome(ctx, api, id, full, maxDim).bmp

    /**
     * 「NAS 上这张还在吗」—— 有副本时由界面调用（第 177 轮，与 `DiaryImages.recheck` 同口径）。
     * `force = true` 表示用户点了「重取」：不带校验器，真去要一份。
     */
    suspend fun recheck(
        ctx: Context,
        api: ApiClient,
        id: String,
        full: Boolean,
        force: Boolean = false,
        maxDim: Int = if (full) 1600 else 480,
    ): NasVerdict = withContext(Dispatchers.IO) {
        val etag = if (force) null else etagOf(ctx, id, full)
        val result = try {
            if (full) api.photoFileCheck(id, etag) else api.photoThumbnailCheck(id, etag)
        } catch (e: Exception) {
            return@withContext NasVerdict(NasState.UNKNOWN)
        }
        when (result) {
            is ApiClient.BinaryCheck.NotModified -> NasVerdict(NasState.OK)
            is ApiClient.BinaryCheck.Gone -> NasVerdict(NasState.GONE)
            is ApiClient.BinaryCheck.Fresh -> {
                if (result.bytes.size > MAX_BYTES) return@withContext NasVerdict(NasState.UNKNOWN)
                val bmp = decode(result.bytes, maxDim) ?: return@withContext NasVerdict(NasState.UNKNOWN)
                runCatching { fileOf(ctx, id, full).writeBytes(result.bytes) }
                writeEtag(ctx, id, full, result.etag)
                mem.put(key(id, full), bmp)
                NasVerdict(NasState.OK, bmp)
            }
        }
    }

    /** 缓存优先的完整取图（`loadVideoCard` 用；`PhotoImage` 自己走 fromDisk / fetch / recheck） */
    suspend fun load(
        ctx: Context,
        api: ApiClient,
        id: String,
        full: Boolean,
        maxDim: Int = if (full) 1600 else 480,
    ): Bitmap? = withContext(Dispatchers.IO) {
        cached(id, full)?.let { return@withContext it }
        fromDisk(ctx, id, full, maxDim)?.let { return@withContext it }
        fetch(ctx, api, id, full, maxDim)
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
 * `onResult`（可选）在拉取结束时回调：拿到图给 `null`，没拿到给**原因**。
 * 第 394 轮以前这里只回 Boolean，界面于是只能猜「为什么没图」，把网络问题说成文件丢了（CS-44）。
 *
 * `attempt` 是外部的「再试一次」计数器：弹窗里的重试按钮把它 +1，key 一变就重新拉。
 */
@Composable
fun PhotoImage(
    api: ApiClient,
    id: String,
    full: Boolean,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    attempt: Int = 0,
    onResult: ((Throwable?) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    // 网络恢复一次就重试一次（第 164 轮）：相册页的网络恢复自愈只会重读列表，
    // 而每张瓦片的 key 是 (id, full) —— 列表重读了，key 没变，裂着的图也就不会重拉。
    // 原图/缩略图都只在 NAS 上，手机侧只有 cacheDir 副本，没有本地兜底可走。
    val netEpoch = rememberNetworkRestart()
    var bmp by remember(id, full) { mutableStateOf<Bitmap?>(null) }
    // 「副本还在、NAS 上已经没了」（第 177 轮）：副本只负责显示，不能当成「NAS 上还在」的证据。
    var nasMissing by remember(id, full) { mutableStateOf(false) }
    // 第 415 轮（CS-44 规则 4）：取不到图时以前只有一只破图标 + 一句 toast（dump 抓不到），
    // 用户看到的是「这块灰了，不知道是网断了还是 NAS 上没了」。这里把原因留成状态，
    // 就地显示一句 4~8 字的短话（长原因仍走 onResult 给预览弹窗），并允许点一下重取。
    var failReason by remember(id, full) { mutableStateOf<Throwable?>(null) }
    var retry by remember(id, full) { mutableStateOf(0) }
    var firstPass by remember(id, full) { mutableStateOf(true) }
    LaunchedEffect(id, full, netEpoch, retry, attempt) {
        if (firstPass) {
            firstPass = false
            bmp = PhotoImages.cached(id, full) ?: PhotoImages.fromDisk(ctx, id, full)
        }
        var reason: Throwable? = null
        var fetchedNow = false
        if (bmp == null) {
            // 第 394 轮：不再先 fetch 再 recheck —— 取不到时 fetchOutcome 已经把原因带回来了，
            // 再问一次「还在吗」只会把两条线路的超时翻倍（L-685 的 4 分钟就是这么来的）。
            val out = PhotoImages.fetchOutcome(ctx, api, id, full)
            bmp = out.bmp
            fetchedNow = out.bmp != null
            reason = out.error
            if (reason is PhotoImages.PhotoMissingException) nasMissing = true
        }
        if (fetchedNow) nasMissing = false
        // 走到这里还没有图、也没有原因（比如 304 但本地副本已坏）：给一句中性但真实的兜底，别让界面空着
        val finalReason = if (bmp != null) null else reason
            ?: PhotoImages.PhotoDecodeException("这张图既不在手机上，也没能从 NAS 取到（本地副本可能已损坏）")
        onResult?.invoke(finalReason)
        failReason = finalReason
    }
    val image = bmp
    if (image != null) {
        Box(modifier) {
            Image(
                bitmap = image.asImageBitmap(),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = contentScale,
            )
            if (nasMissing) {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.94f),
                    shape = RoundedCornerShape(6.dp),
                    modifier = Modifier
                        .padding(6.dp)
                        .align(Alignment.BottomStart)
                        .clickable { retry++ },
                ) {
                    Text(
                        if (full) "NAS 上已没有这张 · 手机上留着副本，点一下重取" else "NAS 上已没有 · 点一下重取",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                    )
                }
            }
        }
    } else {
        val short = photoFailShort(failReason, nasMissing)
        Column(
            modifier
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .clickable { retry++ },
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(
                Icons.Outlined.BrokenImage,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                modifier = Modifier.fillMaxSize(0.28f),
            )
            // 问到了确切原因就明说（问不到才留模糊的破图标）—— 点一下这块就是重取
            if (short != null) {
                Text(
                    short,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.85f),
                    maxLines = 1,
                    modifier = Modifier.padding(top = 2.dp, start = 4.dp, end = 4.dp),
                )
            }
        }
    }
}

/**
 * 一张图「为什么没出来」的**就地短句**（第 415 轮，CS-44 规则 4）。
 *
 * 预览弹窗里有完整原因（`onResult` 带过去的 Throwable 原文），网格/卡片里放不下那么长，
 * 所以这里只留 4~8 个字区分四类：网上没了 / 手机解不了 / 图太大 / 连不上。
 * 宁可短也不能空着 —— 用户至少要知道「等网络」还是「去 NAS 上看看」。
 */
private fun photoFailShort(e: Throwable?, nasMissing: Boolean): String? = when {
    e == null && !nasMissing -> null
    nasMissing -> "NAS 上已没有这张"
    e is PhotoImages.PhotoTooLargeException -> "图太大，点开可下载"
    e is PhotoImages.PhotoMissingException -> "NAS 上已没有这张"
    e is PhotoImages.PhotoDecodeException ->
        if (e.message?.contains("解不出来") == true) "手机解不出来" else "取不到，点一下重试"
    e != null -> "连不上 NAS"
    else -> null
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
    // 网络恢复也重试一次（第 164 轮，与 PhotoImage 同一个理由）
    val netEpoch = rememberNetworkRestart()
    var bmp by remember(id) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(id, hasServerPoster, version, netEpoch) {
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
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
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
