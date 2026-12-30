package com.xiaoke799.pregnancyjournal.net

import com.xiaoke799.pregnancyjournal.data.Prefs
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * @param httpCode 服务端的业务码（`code`）或 HTTP 状态码 —— 两种都用这个字段带出去，
 *   历史上就这样：`code == 0` 成功，非 0 时这里放的是 `code`（如 1001），HTTP 非 2xx 时放状态码。
 * @param retryable 服务端显式说明「这次失败是暂时的，等会儿再来一次可能就好了」
 *   （2026-12-17 第 84 轮：NAS 写盘失败/磁盘满会带 `retryable: true`）。客户端据此把字节
 *   先留在手机上等补传，而不是当成「这张图不合规」直接丢掉。
 */
class ApiException(
    message: String,
    val httpCode: Int = 0,
    val retryable: Boolean = false,
    /**
     * 429 限流：服务端要求等待的秒数，取自 `Retry-After` 头与 `data.retry_after_s`（取较大者）。
     * 0 表示服务端没给退避时长。其它状态码恒为 0。
     */
    val retryAfterSec: Int = 0,
    /**
     * 服务端这次回的 `data` 段（只在非 2xx 时带出来）。
     *
     * 为什么需要：分块上传的「偏移不对」是 **409 + `data.offset`**，客户端必须读到
     * 「服务端已经收到多少字节」才能接着发。以前这里只有 message，拿不到这个数字，
     * 只能从头重传 —— 而这恰好是分块唯一要解决的问题。
     */
    val dataJson: JSONObject? = null,
    /**
     * 第 245 轮：这次 401 是**签名/时钟**问题，不是令牌问题。
     *
     * 服务端 `services/device-sign.js` 的 401 有两族文案：
     *   · 「请求时间偏差过大（超过 5 分钟）」/「请求签名不正确」/「重放被拒绝」/「缺少请求签名」
     *     —— 设备时间偏了或签名串算错，**令牌本身是好的**；
     *   · 「这台设备的凭据过旧」/「设备令牌无效」 —— 真的没权限，得重新配对。
     * 以前统一按后者处理（`prefs.invalidateToken()`），手机时间慢 10 分钟就会被踢回配对页，
     * 而重新配对**并不能**修好时间 —— 用户按提示操作完还是 401。所以必须分开。
     */
    val sigFail: Boolean = false,
    /**
     * NAS 端 HTTPS 的证书问题（自签证书指纹变了 / 过期 / 链不合法）。
     *
     * 为什么单独一位：这类失败长得像「连不上」（httpCode 恒 0），但用户该做的是
     * 「到设置页清除证书信任」或「检查 NAS 换没换证书」，等一会儿、切个网都不会好。
     */
    val tlsFail: Boolean = false,
) : Exception(message)

/**
 * 第 257 轮（跟上游 3907c05）：用户按「停止上传」，或 45 秒没有任何进度被自动中止。
 *
 * 必须与网络失败区分开 —— 它**不是**「等会儿还能成」，不该被塞进补传队列、也不该计进网络失败次数；
 * 已经传完的字节留在服务端 24h（分块会话 TTL），下次重传同一份文件时能直接续上。
 */
class UploadCancelledException(reason: String = "已停止上传") : Exception(reason)

/**
 * 「这次失败该不该先存手机、等一会儿再补传」的唯一判据（第 84 轮统一）。
 *
 * 原来相册上传、相册补传、日记插图、产检报告四处各写了一份 `IOException || httpCode == 0`，
 * 于是两类**重试就能好**的失败被判成「服务端明确拒收」：
 *   · NAS 临时写不进去（照片目录只读 / 磁盘满）—— 服务端现在回 `retryable: true`；
 *   · 网关或中转回 5xx（502/503/504，组网页/反代抖动很常见）。
 * 判错的代价是字节当场丢掉，用户得回系统相册重新挑一遍图。
 */
/**
 * 大文件上传的字节源（第 156 轮）。
 *
 * 为什么需要它：整包 multipart 以前是「先把文件读成 ByteArray，再拼一份一样大的 body」，
 * 峰值是文件大小的 3 倍；`dalvik.vm.heapgrowthlimit=192m`、App 没开 largeHeap，
 * 所以一张 60MB 视频走整包时当场 OOM（第 156 轮真机复现：`Failed to allocate 125830160`）。
 * 有了这个源，整包改成「写头 → 流式拷文件 → 写尾」，内存只剩 64KB 缓冲。
 */
class UploadSource(val length: Long, val open: () -> java.io.InputStream) {
    /** 读 `[offset, offset+len)` 这一段（分块上传用）：重开流再跳过前 offset 字节。 */
    fun read(offset: Long, len: Int): ByteArray {
        open().use { ins ->
            skipFully(ins, offset)
            val out = ByteArray(len)
            var got = 0
            while (got < len) {
                val n = ins.read(out, got, len - got)
                if (n < 0) break
                got += n
            }
            return if (got == len) out else out.copyOf(got)
        }
    }

    companion object {
        fun ofFile(f: java.io.File) = UploadSource(f.length()) { java.io.FileInputStream(f) }

        /** 跳过 [offset] 字节：`skip()` 可能返回 0（MediaProvider 的流就会），退化成读一个字节也要推进。 */
        fun skipFully(ins: java.io.InputStream, offset: Long) {
            var skipped = 0L
            while (skipped < offset) {
                val n = ins.skip(offset - skipped)
                if (n <= 0) {
                    if (ins.read() < 0) break
                    skipped += 1
                } else {
                    skipped += n
                }
            }
        }
    }
}

/** 定长请求体的写入器：callOnce 只负责 `setFixedLengthStreamingMode(len)`，字节怎么产生由调用方决定。 */
class StreamingBody(val length: Long, val write: (java.io.OutputStream) -> Unit)

/**
 * `content://` 的流式字节源（第 157 轮）。
 *
 * 长度先问系统要（`openAssetFileDescriptor().length`）—— 系统相册 / 文件选择器给的 uri
 * 一般都能给出准确长度，拿不到就返回 null 让调用方按「读不到文件」处理（不能瞎猜长度：
 * multipart 是定长模式，长度错了服务端算出的摘要就对不上，整包直接 400）。
 */
fun contentUploadSource(
    resolver: android.content.ContentResolver,
    uri: android.net.Uri,
): UploadSource? {
    val len = runCatching {
        resolver.openAssetFileDescriptor(uri, "r")?.use { it.length }
    }.getOrNull() ?: -1L
    if (len <= 0L) return null
    return UploadSource(len) {
        resolver.openInputStream(uri) ?: throw java.io.IOException("读不到这个文件（可能已被移动或没有权限）")
    }
}

/**
 * 第 257 轮真跑踩坑：系统「照片选择器」（PhotoPicker，authority 是 media.module.picker 那一套）
 * 给的 uri 在 `openAssetFileDescriptor().length` 上返回 UNKNOWN_LENGTH，于是
 * [contentUploadSource] 直接 null，插图路径在压缩之前就抛「读不到这张图片」——大图压缩永远走不到。
 * 这里退一步：长度问不到就把字节读进内存（上限 [maxBytes]，超了给中文提示），
 * 目的是让「>5MB 先压缩」那条路能拿到图。只用于单张插图，不进相册/报告的分块上传。
 */
fun contentUploadSourceBuffered(
    resolver: android.content.ContentResolver,
    uri: android.net.Uri,
    maxBytes: Long = 200L * 1024L * 1024L,
): UploadSource? {
    contentUploadSource(resolver, uri)?.let { return it }
    val bytes = runCatching {
        resolver.openInputStream(uri)?.use { ins ->
            val out = java.io.ByteArrayOutputStream()
            val chunk = ByteArray(64 * 1024)
            while (true) {
                val n = ins.read(chunk)
                if (n < 0) break
                out.write(chunk, 0, n)
                if (out.size().toLong() > maxBytes) {
                    throw IllegalStateException("图片超过 200MB 上限，请先裁剪")
                }
            }
            out.toByteArray()
        }
    }.onFailure { e ->
        android.util.Log.w("PjDiary", "读取失败 ${uri.authority}: ${e::class.java.simpleName}: ${e.message}")
    }.getOrNull() ?: return null
    if (bytes.isEmpty()) return null
    return UploadSource(bytes.size.toLong()) { java.io.ByteArrayInputStream(bytes) }
}

internal fun Throwable.isRetryableTransport(): Boolean =
    this is java.io.IOException ||
        // 429 是 IP 级临时封禁（15 分钟）：字节必须先留在手机队列等解封，不能当「服务端明确拒收」丢掉。
        // 证书问题（tlsFail）例外：重试一百次也还是同一枚证书，只会白耗电并把「证书变了」埋进重试日志里。
        (this is ApiException && !tlsFail && (httpCode == 0 || httpCode == 429 || httpCode >= 500 || retryable))

/**
 * NAS 设备端口（默认 7801）上的 HTTP 客户端。
 *
 * 约定全部来自服务端 `routes/sync.js` / `routes/devices.js`：
 *   · 统一信封 {code, data, message}，code == 0 才算成功；
 *   · 令牌只走 `Authorization: Bearer pj_...`（服务端明确不接受 query 传令牌）；
 *   · 用 HttpURLConnection 而不是 OkHttp —— 依赖越少，离线打包越稳。
 */
class ApiClient(
    private val prefs: Prefs,
    /**
     * 按目标主机返回代理：内置 Tailscale 时，100.64/10 与 *.ts.net 走本地 SOCKS5，
     * 内网 IP 仍然直连。返回 null 表示这条请求直连。
     */
    private val proxyFor: ((String) -> java.net.Proxy?)? = null,
) {

    /**
     * 第 245 轮：每收到一个响应就把服务端的 `Date` 头（epoch 毫秒）报出来。
     * 由 `AppContainer` 接到 `ServerClock.calibrateFromEpoch`：之后「NAS 墙钟偏移」不必非得等
     * `/sync/state` 的 `local_time`，一次 401、一次列表请求就够；离线很久后第一次同步前
     * 也能先把时间对齐再算签名（§3「重试前先校准」）。
     */
    var onServerDate: ((Long) -> Unit)? = null

    /**
     * 第 374 轮：`callRaw` 的「签名 401 → 按 Date 头校准 → 原地重试一次」这条内层路径也要报一声。
     *
     * 【为什么】第 256 轮加了原地重试之后，签名 401 在 `ApiClient` 内部就被消化掉了：
     * `SyncEngine` 的 catch 根本看不到它，`fail:sign` 计数与 `fail:sign_at` 时刻因此**不会涨**
     * —— 真跑（R374）注入 +1 小时偏差时，logcat 只有 `PjApi: 签名被拒（…）…原地重试一次`
     * 与 `PjClock: …校准 -346ms`，设置页「签名被拒 10 次」纹丝不动。于是「手机时间又飘了」
     * 这种最该被看见的事件，在诊断卡上完全不可见。
     *
     * 由 `AppContainer` 接到 `SyncEngine.noteSigRetry()`：计数 +1、记下时刻（口径与 catch 里那支一致）。
     * 一次失败若内层重试没救回来，catch 那支还会再记一次 ⇒ 同一趟最多 +2；宁可略高，不漏记。
     */
    var onSigRetry: (() -> Unit)? = null

    /**
     * 建连的唯一入口：4 处 `openConnection` 都走这里，HTTPS 的证书处理才不会漏。
     *
     * 为什么要包一层：NAS 端开了 HTTPS 之后用的是自签证书，系统默认校验一定失败。
     * 证书策略（首次信任 + 指纹钉住）放在 [NasTls] 里，这里只负责把它挂到连接上 ——
     * 分散写在 4 个下载/上传/JSON 路径里，早晚漏一处，表现成「某类操作一到 https 就失败」。
     */
    private fun openTarget(target: java.net.URL): HttpURLConnection {
        val proxy = proxyFor?.invoke(target.host)
        val conn = (if (proxy != null) target.openConnection(proxy) else target.openConnection())
            as HttpURLConnection
        if (conn is javax.net.ssl.HttpsURLConnection) {
            val origin = NasTls.originOf(target)
            conn.sslSocketFactory = NasTls.socketFactory(prefs, origin)
            conn.hostnameVerifier = NasTls.hostnameVerifier(prefs, origin)
        }
        return conn
    }

    fun pair(base: String, code: String, name: String): JSONObject {
        val body = JSONObject().apply {
            put("code", code)
            put("name", name)
        }
        // 第 461 轮：配对接口在 NAS 端要现算通道地址（lan-info / preferredForSource / secureScheme），
        // 实测一次要 44.6 秒（R460 日志 `ms=44665`）。`call()` 默认读超时只有 15 秒 —— 首启配对
        // 走的正是这条路径，超时就变成「点了没反应 / 报一句英文 Read timed out」，等于劝退新用户。
        // 这里单给 120 秒，和上传/下载那几档同口径；页面同时加了「正在连 NAS」的等待提示。
        return call("POST", "$base/api/v1/devices/pair", body.toString(), token = null, readTimeoutMs = 120_000)
    }

    fun state(): JSONObject = call("GET", url("/sync/state"), null, requireToken())

    fun push(ops: JSONArray): JSONObject {
        val body = JSONObject().apply { put("ops", ops) }
        return call("POST", url("/sync/push"), body.toString(), requireToken(), readTimeoutMs = 30_000)
    }

    fun pull(since: String, limit: Int = 200): JSONObject {
        val q = URLEncoder.encode(since, "UTF-8")
        return call("GET", url("/sync/pull?since=$q&limit=$limit"), null, requireToken(), readTimeoutMs = 30_000)
    }

    fun conflicts(): JSONArray {
        val data = callRaw("GET", url("/sync/conflicts"), null, requireToken())
        // 第 332 轮：服务端 `code != 0`（例如 listConflicts 抛错被路由兜成 1001）时，
        // 这里以前直接把 `data` 当空格数组返回 —— 结果「NAS 上有 1 条冲突、设置页一张卡都没有」，
        // 而且连一条日志都不留（第 330 轮的 L-588 现场）。列出问题 ≠ 没有冲突，必须抛。
        val code = data.optInt("code", -1)
        if (code != 0) {
            throw ApiException(
                data.optString("message").ifBlank { "读取冲突列表失败（code=$code）" },
                code,
            )
        }
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun resolveConflict(id: String, resolution: String): JSONObject {
        val body = JSONObject().apply { put("resolution", resolution) }
        return call("POST", url("/sync/conflicts/$id/resolve"), body.toString(), requireToken())
    }

    // ---------------- 文件上传（照片 / 日记插图 / 产检报告） ----------------
    // 服务端对 multipart 的签名规则：摘要 = `multipart:<Content-Length>:<文件 sha256>`，
    // 文件 sha256 同时放在 `X-PJ-File-Sha256` 头里，落盘后服务端会再算一遍比对。
    // 所以这里**必须**：① 手拼 multipart（HttpURLConnection 没有现成的表单）；
    // ② 用定长流式模式，保证实际发送的 Content-Length 与签名里那个数字一致；
    // ③ 一次只传一个文件（服务端明确拒绝多文件）。

    /**
     * 相册照片。服务端直接入库并返回整行，App 存下这一行即可，不用再 push。
     * `extra` 放网页端上传表单里的可选字段：photo_date / note / tags / media_type / gestational_week。
     */
    fun uploadPhoto(
        pregnancyId: String,
        photoType: String,
        fileName: String,
        mime: String,
        bytes: ByteArray,
        extra: Map<String, String> = emptyMap(),
        /** 上传进度（0–100），网页端对话框里有百分比进度条，这里也要能报 */
        onProgress: ((Int) -> Unit)? = null,
    ): JSONObject = uploadFile(
        path = "/photos",
        fields = mapOf("pregnancy_id" to pregnancyId, "photo_type" to photoType) + extra,
        fileName = fileName,
        mime = mime,
        bytes = bytes,
        readTimeoutMs = 120_000,
        onProgress = onProgress,
    )

    /**
     * 日记插图（第 157 轮改成流式）。返回的 `url` 要写进 diary_entry.image_urls。
     *
     * 上限只有 5MB，但「5MB 图片 × 3 倍内存」在低端机 / 有其它大对象时一样会爆，
     * 而且这条路径与相册、报告共用同一套签名与 multipart 口径，没必要留两套实现。
     */
    fun uploadDiaryImage(
        fileName: String,
        mime: String,
        source: UploadSource,
        pregnancyId: String,
    ): JSONObject = uploadFileStreaming(
        path = "/daily-records/diary-image",
        fields = mapOf("pregnancy_id" to pregnancyId),
        fileName = fileName,
        mime = mime,
        source = source,
    )

    /** 相册照片（流式版）：文件不进内存，60MB 视频回退到整包也只占 64KB 缓冲。 */
    fun uploadPhotoStreaming(
        pregnancyId: String,
        photoType: String,
        fileName: String,
        mime: String,
        source: UploadSource,
        extra: Map<String, String> = emptyMap(),
        onProgress: ((Int) -> Unit)? = null,
        /** 第 257 轮（跟上游 3907c05）：「停止上传」与「45 秒无进度自动中止」都从这里进来 */
        shouldCancel: (() -> Boolean)? = null,
    ): JSONObject = uploadFileStreaming(
        path = "/photos",
        fields = mapOf("pregnancy_id" to pregnancyId, "photo_type" to photoType) + extra,
        fileName = fileName,
        mime = mime,
        source = source,
        readTimeoutMs = 120_000,
        onProgress = onProgress,
        shouldCancel = shouldCancel,
    )

    /**
     * 流式上传（第 156 轮）：字节从 [UploadSource] 现读现写，不落 Java 堆。
     *
     * 签名口径与整包版完全一致 —— `fileDigest = "multipart:<bodyLen>:<fileSha256>"`，
     * 另带 `X-PJ-File-Sha256`。`bodyLen` 是「multipart 头 + 文件字节 + 尾」的总长度，
     * 所以必须先算出头尾的字节数，再用 `setFixedLengthStreamingMode(bodyLen)` 发出去，
     * 服务端算出来的 Content-Length 才和签名里的那个数对得上。
     */
    fun uploadFileStreaming(
        path: String,
        fields: Map<String, String>,
        fileName: String,
        mime: String,
        source: UploadSource,
        readTimeoutMs: Int = 60_000,
        onProgress: ((Int) -> Unit)? = null,
        shouldCancel: (() -> Boolean)? = null,
    ): JSONObject {
        val total = source.length
        val fileSha = sha256Hex(source)
        return dedupeUpload(fileSha) {
            uploadFileStreaming0(path, fields, fileName, mime, source, total, fileSha, readTimeoutMs, onProgress, shouldCancel)
        }
    }

    private fun uploadFileStreaming0(
        path: String,
        fields: Map<String, String>,
        fileName: String,
        mime: String,
        source: UploadSource,
        total: Long,
        fileSha: String,
        readTimeoutMs: Int,
        onProgress: ((Int) -> Unit)?,
        shouldCancel: (() -> Boolean)? = null,
    ): JSONObject {
        // 第 257 轮：开传第一件事就认「用户已按停止」—— 别等第一块字节写完才发现
        if (shouldCancel?.invoke() == true) throw UploadCancelledException()
        // 分块优先（断点续传），403/404 静默回退整包 —— 与 bytes 版同一套判据
        ensureUploadCaps()
        if (total >= CHUNKED_MIN_BYTES && prefs.chunkedUploadSupported) {
            // 顺序读：分块本来就是从头往尾发的，只保留一条流按游标往下读。
            // 不能每块都「重开流 + skip(offset)」—— MediaProvider 的 skip 是逐字节的，
            // 60MB 传到第 3 块就要在设备上空转几十秒（第 156 轮实测）。
            var cur: java.io.InputStream? = null
            var curPos = 0L
            val reader: (Int, Int) -> ByteArray = { off, end ->
                val len = end - off
                if (cur == null || off.toLong() != curPos) {
                    cur?.close()
                    val s = source.open()
                    UploadSource.skipFully(s, off.toLong())
                    cur = s
                    curPos = off.toLong()
                }
                val out = ByteArray(len)
                var got = 0
                while (got < len) {
                    val n = cur!!.read(out, got, len - got)
                    if (n < 0) break
                    got += n
                }
                curPos += got
                if (got == len) out else out.copyOf(got)
            }
            try {
                return chunkedUpload(
                    path, fields, fileName, mime, total.toInt(), fileSha, readTimeoutMs, onProgress, reader, shouldCancel,
                )
            } catch (e: ApiException) {
                if (e.httpCode != 403 && e.httpCode != 404) throw e
                android.util.Log.i("PjApi", "分块上传不可用（HTTP ${e.httpCode}），退回整文件上传")
            } finally {
                cur?.close()
            }
        }
        val boundary = "----pj" + UUID.randomUUID().toString().replace("-", "")
        val head = StringBuilder()
        fun w(s: String) { head.append(s) }
        for ((k, v) in fields) {
            w("--$boundary\r\n")
            w("Content-Disposition: form-data; name=\"$k\"\r\n\r\n")
            w(v)
            w("\r\n")
        }
        w("--$boundary\r\n")
        w("Content-Disposition: form-data; name=\"file\"; filename=\"${safeFileName(fileName)}\"\r\n")
        w("Content-Type: $mime\r\n\r\n")
        val prefix = head.toString().toByteArray(Charsets.UTF_8)
        val suffix = "\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8)
        val bodyLen = prefix.size.toLong() + total + suffix.size.toLong()
        val progressCb: ((Long, Long) -> Unit)? = onProgress?.let { cb ->
            { written, all ->
                val p = if (all <= 0L) 100 else ((written * 100) / all).toInt().coerceIn(0, 100)
                cb(p)
            }
        }
        memLog("流式整包 n=${total / 1048576}MB body=${bodyLen / 1048576}MB")
        val obj = callRaw(
            method = "POST",
            urlStr = url(path),
            body = null,
            token = requireToken(),
            readTimeoutMs = readTimeoutMs,
            rawBody = null,
            contentType = "multipart/form-data; boundary=$boundary",
            fileDigest = "multipart:$bodyLen:$fileSha",
            extraHeaders = mapOf("X-PJ-File-Sha256" to fileSha),
            streamBody = StreamingBody(bodyLen) { os ->
                os.write(prefix)
                source.open().use { ins -> copyTo(ins, os, bodyLen, prefix.size.toLong(), progressCb) }
                os.write(suffix)
            },
        )
        val code = obj.optInt("code", -1)
        if (code != 0) {
            throw ApiException(
                obj.optString("message").ifBlank { "上传失败（$code）" },
                code,
                obj.optBoolean("retryable", false),
            )
        }
        onProgress?.invoke(100)
        return obj.optJSONObject("data") ?: JSONObject()
    }

    /** 把 [ins] 逐块拷进 [os]；[base] 是已经写出去的字节数（multipart 头），进度按总长报。 */
    private fun copyTo(
        ins: java.io.InputStream,
        os: java.io.OutputStream,
        total: Long,
        base: Long,
        cb: ((Long, Long) -> Unit)?,
    ) {
        var off = 0L
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = ins.read(buf)
            if (n < 0) break
            os.write(buf, 0, n)
            os.flush()
            off += n
            cb?.invoke(base + off, total)
        }
    }

    fun uploadFile(
        path: String,
        fields: Map<String, String>,
        fileName: String,
        mime: String,
        bytes: ByteArray,
        readTimeoutMs: Int = 60_000,
        onProgress: ((Int) -> Unit)? = null,
    ): JSONObject {
        val fileSha = sha256Hex(bytes)
        if (bytes.size >= 8 * 1024 * 1024) memLog("整包入口 n=${bytes.size / 1048576}MB")
        return dedupeUpload(fileSha) {
            uploadFileBytes0(path, fields, fileName, mime, bytes, fileSha, readTimeoutMs, onProgress)
        }
    }

    private fun uploadFileBytes0(
        path: String,
        fields: Map<String, String>,
        fileName: String,
        mime: String,
        bytes: ByteArray,
        fileSha: String,
        readTimeoutMs: Int,
        onProgress: ((Int) -> Unit)?,
    ): JSONObject {
        // 第 149 轮：弱网优先走分块上传。
        // 服务端 `/sync/state` 的 `upload.chunked` 一出现，大于 1MB 的东西就走
        // init → PUT 每块 → complete → 带 X-PJ-Staged-Upload 收尾。
        // 收益不只是「断了能续」：一次 POST 到底时，4G 上断在 80% 就得从头再来，
        // 相册一次挑十几张时这是最常被打断的一步。
        ensureUploadCaps()
        if (bytes.size >= CHUNKED_MIN_BYTES && prefs.chunkedUploadSupported) {
            try {
                return chunkedUpload(
                    path, fields, fileName, mime, bytes.size, fileSha, readTimeoutMs, onProgress,
                    { off, len -> bytes.copyOfRange(off, len) },
                )
            } catch (e: ApiException) {
                // 老服务端没有 /uploads 路由（403 / 404）：静默退回整文件 multipart，行为与以前一致。
                // 只在这两种状态上退 —— 其它错误（体积、鉴权、业务码）退回去只会更糟。
                if (e.httpCode != 403 && e.httpCode != 404) throw e
                android.util.Log.i("PjApi", "分块上传不可用（HTTP ${e.httpCode}），退回整文件上传")
            }
        }
        val boundary = "----pj" + UUID.randomUUID().toString().replace("-", "")
        val out = java.io.ByteArrayOutputStream(bytes.size + 512)
        fun w(s: String) { out.write(s.toByteArray(Charsets.UTF_8)) }
        for ((k, v) in fields) {
            w("--$boundary\r\n")
            w("Content-Disposition: form-data; name=\"$k\"\r\n\r\n")
            w(v)
            w("\r\n")
        }
        w("--$boundary\r\n")
        w("Content-Disposition: form-data; name=\"file\"; filename=\"${safeFileName(fileName)}\"\r\n")
        w("Content-Type: $mime\r\n\r\n")
        out.write(bytes)
        w("\r\n--$boundary--\r\n")
        val payload = out.toByteArray()
        memLog("整包拼完 len=${payload.size / 1048576}MB")
        // 进度回调：只有真正写请求体的那一刻才报，读响应阶段固定 100%
        val progressCb: ((Long, Long) -> Unit)? = onProgress?.let { cb ->
            { written, total ->
                val pct = if (total <= 0L) 100 else ((written * 100) / total).toInt().coerceIn(0, 100)
                cb(pct)
            }
        }
        val obj = callRaw(
            method = "POST",
            urlStr = url(path),
            body = null,
            token = requireToken(),
            readTimeoutMs = readTimeoutMs,
            rawBody = payload,
            contentType = "multipart/form-data; boundary=$boundary",
            fileDigest = "multipart:${payload.size}:$fileSha",
            extraHeaders = mapOf("X-PJ-File-Sha256" to fileSha),
            onWriteProgress = progressCb,
        )
        // 上传接口失败时服务端仍然回 HTTP 200 + 业务码（例如 1001 参数不全、1005 校验失败），
        // 不在这里看一眼就会把"上传失败"当成"上传成功但没返回行"——真机上就是这么被误导过一次。
        val code = obj.optInt("code", -1)
        if (code != 0) {
            throw ApiException(
                obj.optString("message").ifBlank { "上传失败（$code）" },
                code,
                // 服务端说「等会儿还能成」（NAS 暂时写不进去 / 磁盘满）时要把字节先留下
                obj.optBoolean("retryable", false),
            )
        }
        return obj.optJSONObject("data") ?: JSONObject()
    }

    // ---------------- 分块上传（弱网 / 大文件，第 149 轮） ----------------
    // 服务端契约就在 `GET /sync/state` 的 `upload.chunked`（实现见 services/chunked-upload.js）：
    //   ① POST /uploads {filename, mime, size, sha256, target} → {upload_id, offset, chunk_size}
    //   ② PUT  /uploads/:id?offset=N（原始字节，Content-Type: application/octet-stream）
    //   ③ GET  /uploads/:id → {offset, size, state}（进程被杀后再进来先问这一句，这就是断点续传）
    //   ④ POST /uploads/:id/complete → 服务端校验总字节数与 sha256
    //   ⑤ 带 `X-PJ-Staged-Upload: <id>` 调原来那个业务接口收尾（这一跳不带文件体，
    //      签名就是普通 JSON 体摘要，不再需要 `multipart:<len>:<sha>`）
    // offset 不符时服务端回 409 + `data.offset`，按它接着发，不从头再来。
    private fun chunkedUpload(
        path: String,
        fields: Map<String, String>,
        fileName: String,
        mime: String,
        total: Int,
        fileSha: String,
        readTimeoutMs: Int,
        onProgress: ((Int) -> Unit)?,
        /** 第 156 轮：字节从哪来交给调用方 —— bytes 版切数组，流式版按 offset 现读 */
        reader: (Int, Int) -> ByteArray,
        /** 第 257 轮：每块之前问一次「要不要停」；停止后已传的块留在服务端会话里可续 */
        shouldCancel: (() -> Boolean)? = null,
    ): JSONObject {
        val token = requireToken()
        var uploadId = prefs.uploadResumeId(fileSha)
        var offset = 0L
        if (uploadId != null) {
            // 先问「上次传到哪了」。404 = 服务端会话早过期（或换了台 NAS），重新 init。
            //
            // 第 234 轮修 P3-83①：服务端对已 `/complete` 过 sha256 的会话回 `state: "ready"`
            // （`services/chunked-upload.js:310`），这个会话的字节在 24h TTL 内都还在，
            // `/complete` 对 ready 会话是幂等的（同文件 L291 `if (meta.state === 'ready') return …`），
            // 业务接口只认 ready。所以**不能把 ready 当成"用不了"丢掉**——那会退化成全新 init + 整份重传
            // （相册单口上限 100MB，一次白传就是一整个视频）。
            try {
                val st = callRaw("GET", url("/uploads/$uploadId"), null, token)
                val d = st.optJSONObject("data")
                val state = if (st.optInt("code", -1) == 0) d?.optString("state") else null
                when (state) {
                    "open" -> {
                        offset = (d?.optLong("offset", 0L) ?: 0L).coerceIn(0L, total.toLong())
                        android.util.Log.i("PjApi", "续传：已收 $offset/$total 字节（$uploadId）")
                        onProgress?.invoke(pct(offset, total))
                    }
                    "ready" -> {
                        // 字节齐了、校验也过了，只差收尾那一跳：跳过 PUT 循环，直接 complete + 业务调用
                        offset = total.toLong()
                        android.util.Log.i("PjApi", "续传：会话已 ready，跳过重传直接收尾（$uploadId）")
                        onProgress?.invoke(100)
                    }
                    else -> uploadId = null
                }
            } catch (e: ApiException) {
                if (e.httpCode != 404) throw e
                uploadId = null
            }
        }
        if (uploadId == null) {
            val init = JSONObject().apply {
                put("filename", safeFileName(fileName))
                put("mime", mime)
                put("size", total)
                put("sha256", fileSha)
                put("target", uploadTarget(path))
            }
            val data = call("POST", url("/uploads"), init.toString(), token, readTimeoutMs = 30_000)
            uploadId = data.optString("upload_id")
            if (uploadId.isNullOrBlank()) throw ApiException("分块上传没拿到 upload_id")
            offset = data.optLong("offset", 0L).coerceIn(0L, total.toLong())
            // 立刻落盘：这一行就是「进程被系统杀掉后还能接着传」的全部依据
            prefs.setUploadResumeId(fileSha, uploadId)
        }
        val chunkSize = prefs.chunkSizeBytes.coerceIn(64 * 1024, 8 * 1024 * 1024)
        while (offset < total) {
            // 第 257 轮：块与块之间是唯一的「安全停点」——
            // 停在这里服务端会话还是 open，offset 已落盘，下次同 sha256 直接续传。
            if (shouldCancel?.invoke() == true) {
                android.util.Log.i("PjApi", "上传已停止：$offset/$total 字节已留在会话 $uploadId")
                throw UploadCancelledException()
            }
            val end = minOf(offset + chunkSize, total.toLong()).toInt()
            val part = reader(offset.toInt(), end)
            try {
                val r = callRaw(
                    method = "PUT",
                    urlStr = url("/uploads/$uploadId?offset=$offset"),
                    body = null,
                    token = token,
                    readTimeoutMs = 120_000,
                    rawBody = part,
                    contentType = "application/octet-stream",
                )
                val next = r.optJSONObject("data")?.optLong("offset", -1L) ?: -1L
                offset = if (next in 0..total.toLong()) next else end.toLong()
            } catch (e: ApiException) {
                // 409：服务端已经收到别的位置（上一次其实成功、只是响应丢了）。
                // 按它给的 offset 接着发 —— 这就是断点续传的核心一行。
                val serverOffset = e.dataJson?.optLong("offset", -1L) ?: -1L
                if (e.httpCode == 409 && serverOffset in 0..total.toLong()) {
                    offset = serverOffset
                    android.util.Log.i("PjApi", "分块偏移对齐：服务端已收 $serverOffset / $total")
                    continue
                }
                throw e
            }
            onProgress?.invoke(pct(offset, total))
        }
        // 收尾校验：总字节数 + sha256 不符时服务端会废掉会话（内容已经不可能是用户那张图了）
        call("POST", url("/uploads/$uploadId/complete"), "{}", token, readTimeoutMs = 120_000)
        val body = JSONObject()
        for ((k, v) in fields) body.put(k, v)
        // 第 234 轮修 P3-83②：续传凭据只在「确定服务端已经把这个会话处理掉」时才清。
        //
        // 以前是 `finally` 无条件清 —— 请求根本没到 NAS（超时 / 断网 / 进程被杀）时，
        // 会话其实还停在 ready，而下次重试的 resume id 已经被自己抹掉了，只能新 init + 整份重传。
        // 现在按「有没有收到 HTTP 应答」判：
        //   · `code == 0`（业务成功）        → 服务端 consume 过，清
        //   · ApiException.httpCode > 0      → 服务端答了（配额/字段校验/404），会话已被消费或不再可用，清
        //   · ApiException.httpCode == 0     → 没连上（IO 错误被 mapIoError 包成 httpCode 0），**保留**
        val obj = try {
            callRaw(
                method = "POST",
                urlStr = url(path),
                body = body.toString(),
                token = token,
                readTimeoutMs = readTimeoutMs,
                extraHeaders = mapOf("X-PJ-Staged-Upload" to uploadId),
            )
        } catch (e: ApiException) {
            if (e.httpCode > 0) prefs.setUploadResumeId(fileSha, null) else {
                android.util.Log.i("PjApi", "收尾没到服务端，保留续传凭据（$uploadId）")
            }
            throw e
        }
        prefs.setUploadResumeId(fileSha, null)
        val code = obj.optInt("code", -1)
        if (code != 0) {
            throw ApiException(
                obj.optString("message").ifBlank { "上传失败（$code）" },
                code,
                obj.optBoolean("retryable", false),
            )
        }
        onProgress?.invoke(100)
        return obj.optJSONObject("data") ?: JSONObject()
    }

    private fun pct(done: Long, total: Int): Int =
        if (total <= 0) 100 else ((done * 100) / total).toInt().coerceIn(0, 100)

    // ---------------- 同一份字节的上传去重（第 237 轮） ----------------
    // 第 237 轮真机实测撞到：22MB 图在「后台队列补推」和「用户手点立即上传」两条线程上并发，
    //   A 线：complete 200 → POST /photos 带 X-PJ-Staged-Upload（服务端 consume 掉会话）
    //   B 线：还在 PUT 循环 → 409 偏移对齐到 total → complete 404（会话已没了）
    //         → 落到「分块不可用（404）退回整文件」→ 又 POST 一次 /photos
    // 服务端按字节 sha 去重只复用磁盘文件，**落库行是两行**（c1a21ba2 / 3cd6a6e0 同一份 22.0MB，实拍复现）。
    // 所以在这里按「文件 sha」串行 + 90 秒缓存上一次结果：并发的那条排队等前一条；紧接着的重试直接复用结果。
    private val uploadGuards = java.util.concurrent.ConcurrentHashMap<String, Any>()
    private val uploadRecent: MutableMap<String, Pair<JSONObject, Long>> =
        java.util.Collections.synchronizedMap(
            object : LinkedHashMap<String, Pair<JSONObject, Long>>(8, 0.75f, true) {
                override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<JSONObject, Long>>) =
                    size > 8
            }
        )

    private fun dedupeUpload(fileSha: String, block: () -> JSONObject): JSONObject {
        val guard = uploadGuards.getOrPut(fileSha) { Any() }
        synchronized(guard) {
            val hit = uploadRecent[fileSha]
            if (hit != null && System.currentTimeMillis() - hit.second < 90_000L) {
                android.util.Log.i("PjApi", "同一份文件 90 秒内刚传成过，复用结果（${fileSha.take(8)}…）")
                return hit.first
            }
            val r = block()
            uploadRecent[fileSha] = Pair(r, System.currentTimeMillis())
            return r
        }
    }

    /**
     * 上传前确认「服务端到底支不支持分块」。
     *
     * 为什么要在这里补一次：能力位是 `applyServerCaps` 从 `/sync/state` 收下来的，
     * 而它只在「设置页体检」和「地址清单过期」两处被调 —— 刚装完 / 刚配对完、还没同步过的手机，
     * 这个字段就是空的，于是第一张图静默走了整文件 multipart（第 149 轮真机第一次跑就是这样）。
     * 这条分支只在「大文件 + 本进程还没查过」时跑一次，一次进程最多多一个 GET。
     */
    private fun ensureUploadCaps() {
        if (prefs.chunkedUploadSupported || _capsChecked) return
        _capsChecked = true
        ensureServerCaps()
    }

    /**
     * 补一次服务端能力位（`/sync/state`）：分块上传、删除同步都在这里。
     *
     * 第 151 轮从 `ensureUploadCaps` 里拆出来：删除闸门要在 push 之前知道
     * `supports_delete`，而它跟上传没有关系。`capsKnown` 已经置上就不再问。
     */
    fun ensureServerCaps() {
        if (prefs.capsKnown) return
        try {
            prefs.applyServerCaps(state())
        } catch (e: Exception) {
            // 查不到就按「不知道」处理：上传退回 multipart，删除照旧进队列
            android.util.Log.i("PjApi", "服务端能力探测失败：${e.javaClass.simpleName}: ${e.message}")
        }
    }

    /** 本进程是否已经问过一次能力位（避免每张图都多打一个 GET） */
    @Volatile
    private var _capsChecked = false

    /** init 的 `target`：服务端按口子卡体积上限（photo 100MB / diary_image 5MB / checkup_report 50MB） */
    private fun uploadTarget(path: String): String = when {
        path.startsWith("/checkups/") -> "checkup_report"
        path.contains("diary-image") -> "diary_image"
        else -> "photo"
    }

    // ---------------- 胎动计数（直连 REST，不走 sync 表） ----------------
    // 为什么不用 outbox：`fetal_movement_session` 在服务端是 append 表、不进增量拉取，
    // 而「结束计数」那一支会跑 `rollup.syncFetalMovement` 把当天汇总写回 daily_record
    // —— 首页「胎动 N 次」、记录页、统计都只读 daily_record。只推 sync 行的话这一步不会触发，
    // 表现就是「手机上数了，网页端什么都没发生」。所以这四个动作照网页端走业务接口。

    fun createFetalSession(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return call("POST", url("/fetal-movements/sessions"), body.toString(), requireToken())
    }

    fun fetalSessions(pregnancyId: String, date: String): JSONArray {
        val data = callRaw("GET", url("/fetal-movements/sessions?pregnancy_id=$pregnancyId&date=$date"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    /**
     * 计数页「接回未结束会话」：只要还没结束的会话（含昨天跨零点的那条），**不传日期** ——
     * 参考的「今天」由服务端按 NAS 本机日期取（手机时区/时钟不准时，自己传日期会整差一天，
     * 跨零点判断就全错了）。每行附 `carry_over / resumable / close_at_hms / idle_minutes`
     * （规则在服务端 `services/session-carry.js`，App 只照办，不另立阈值）。
     */
    fun fetalOpenSessions(pregnancyId: String): JSONArray {
        val data = callRaw("GET", url("/fetal-movements/sessions?pregnancy_id=$pregnancyId&include_open=1&open_only=1"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun fetalKicks(sessionId: String): JSONArray {
        val data = callRaw("GET", url("/fetal-movements/sessions/$sessionId/kicks"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun recordKick(sessionId: String): JSONObject =
        call("POST", url("/fetal-movements/sessions/$sessionId/kicks"), "{}", requireToken())

    /**
     * 结束计数：服务端只补一次 end_time（COALESCE），重复调用不会把时长拉长。
     * @param endTime 只在「跨零点收尾」时给：把会话收在**最后一次胎动**的时刻，
     *   而不是服务端「现在」—— 否则挂一夜的空转会被算成会话时长。
     */
    fun endFetalSession(sessionId: String, endTime: String? = null): JSONObject {
        val body = JSONObject().apply { if (endTime != null) put("end_time", endTime) }
        return call("PUT", url("/fetal-movements/sessions/$sessionId"), body.toString(), requireToken())
    }

    // ---------------- 宫缩（同理走业务接口，不走 outbox） -------------------
    // `contraction` / `contraction_session` 同样是 append 表，不进增量拉取；而「记一条」
    // 和「结束会话」两处都会跑 `rollup.syncContraction`，把当天次数/时长/间隔写回 daily_record。
    // 首页「宫缩 N 次」、记录页、统计都只读 daily_record —— 只推 sync 行的话那一步不会发生。

    fun createContractionSession(
        pregnancyId: String,
        sessionDate: String? = null,
        startTime: String? = null,
    ): JSONObject {
        // 第 193 轮：补记历史日期要用 `session_date`。服务端 `POST /contractions/sessions`
        // 本来就吃这两个字段（`routes/contraction.js:20-25`：`session_date || config.localToday()`
        // / `start_time || now`），只是客户端一直没传 —— 不传就等于「一律记在今天」。
        // 不传时保持原行为（自动计时用今天，跨零点由 `session-carry` 接回）。
        val body = JSONObject().apply {
            put("pregnancy_id", pregnancyId)
            if (!sessionDate.isNullOrBlank()) put("session_date", sessionDate)
            if (!startTime.isNullOrBlank()) put("start_time", startTime)
        }
        return call("POST", url("/contractions/sessions"), body.toString(), requireToken())
    }

    fun contractionSessions(pregnancyId: String, date: String): JSONArray {
        val data = callRaw("GET", url("/contractions/sessions?pregnancy_id=$pregnancyId&date=$date"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    /** 计时页「接回未结束会话」，口径同 `fetalOpenSessions` */
    fun contractionOpenSessions(pregnancyId: String): JSONArray {
        val data = callRaw("GET", url("/contractions/sessions?pregnancy_id=$pregnancyId&include_open=1&open_only=1"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun contractionItems(sessionId: String): JSONArray {
        val data = callRaw("GET", url("/contractions/sessions/$sessionId/contractions"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    /**
     * 记一条宫缩。
     * @param action start 开始计时 / end 结束本次 / manual 手动补记（此时必须传 startTime、endTime）
     * @param startTime / endTime 一律是**本地墙钟** `HH:mm:ss` —— 服务端这一列全库统一存这个格式，
     *   发 ISO 会被归一，但契约本身就该是墙钟时间，别让手机时区去污染它。
     */
    fun recordContraction(
        sessionId: String,
        action: String,
        startTime: String? = null,
        endTime: String? = null,
    ): JSONObject {
        val body = JSONObject().apply {
            put("action", action)
            if (action == "manual" && startTime != null && endTime != null) {
                put("start_time", startTime)
                put("end_time", endTime)
            } else if (action == "end" && endTime != null) {
                // 服务端 `action='end'` 本来就吃显式 end_time（routes/contraction.js：
                // `const endHms = toHmsLocal(end_time) || now`），只是客户端一直没传。
                // 断网补收尾必须传：不传就用服务端 now，等于把「断网了多久」算成这次宫缩的时长。
                put("end_time", endTime)
            }
        }
        return call("POST", url("/contractions/sessions/$sessionId/contractions"), body.toString(), requireToken())
    }

    /**
     * 结束会话：服务端补 end_time（COALESCE 只写一次）并刷新当天汇总。
     * @param endTime 跨零点收尾专用（会话自带的 `HH:mm:ss` 口径），不给就用服务端 now。
     */
    fun endContractionSession(sessionId: String, endTime: String? = null): JSONObject {
        val body = JSONObject().apply { if (endTime != null) put("end_time", endTime) }
        return call("PUT", url("/contractions/sessions/$sessionId"), body.toString(), requireToken())
    }

    /** 5-1-1 分析：`is_511_met` / `recommendation` / `window_span_minutes` */
    fun contractionAnalysis(sessionId: String): JSONObject {
        val data = callRaw("GET", url("/contractions/sessions/$sessionId/analysis"), null, requireToken())
        return data.optJSONObject("data") ?: JSONObject()
    }

    /**
     * 当天「每次会话」明细：网页端记录页的「胎动 / 宫缩明细」弹窗读的就是这一条
     * （`GET /daily-records/session-detail`），这里不再自己拼会话列表 —— 服务端的
     * 时长 / 间隔算法（`daily-rollup.getSessionDetail`）是唯一口径。
     */
    fun sessionDetail(pregnancyId: String, date: String): JSONObject =
        call("GET", url("/daily-records/session-detail?pregnancy_id=$pregnancyId&date=$date"), null, requireToken())

    /**
     * 每一天「次数最高的那一次会话」（`GET /daily-records/session-daily`）。
     *
     * 统计页的胎动 / 宫缩曲线要的是这个值，网页端也读它。**不要再用本地表重算**：
     *   · 会话表是 append 表，不进 `/sync/pull`（`services/sync.js` 把它们列进 `skipped`），
     *     手机本地只有「自己建的」那几条，网页端建的会话手机根本看不见（第 183 轮实测：
     *     12-19 网页 6 次、App 本地只有 2 次）；
     *   · 跨零点（`b < a ⇒ b+24h`）与「跨度超 12h 记 null」两条判据在 `sessionSpanSeconds()` 里，
     *     客户端再抄一份就等于两套算法，迟早走散。
     */
    fun sessionDaily(pregnancyId: String): JSONObject =
        call(
            "GET",
            url("/daily-records/session-daily?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )

    // ---------------- 用药打卡（直连业务接口，与网页端 DoseTodayCard 同一口径） ----------------
    // 为什么不再走 outbox 里的 dose_checkin：
    //   · 服务端把 `dose_checkin` 归 append 表、**不进增量拉取**（`services/sync-tables.js`），
    //     手机端只看本地行 ⇒ 永远看不到家人在网页端打的卡（README「已知缺口」第 1 条）；
    //   · append 表没有 `updated_at` 列 ⇒ 手机端「撤销」排出的 delete op 会被服务端拒
    //     （`no such column: updated_at`），同步卡上长期那条「失败 1 条」就是它。
    // 改成业务接口后：打卡 `POST /dose-checkins`、撤销 `DELETE /dose-checkins`、
    // 「今天该吃什么 + 谁打了卡」读 `GET /dose-today`（服务端按医嘱方案算，前端不做第二套规则）。

    /** `GET /dose-today?pregnancy_id&date` → `{date, items[], total, taken}`；items 每项带 `taken` */
    fun doseToday(pregnancyId: String, date: String): JSONObject =
        call(
            "GET",
            url(
                "/dose-today?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8") +
                    "&date=" + URLEncoder.encode(date, "UTF-8")
            ),
            null,
            requireToken(),
        )

    fun doseHistory(pregnancyId: String, date: String?, offset: Int): JSONObject {
        val query = "/dose-checkins?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8") +
            "&offset=$offset" + (date?.let { "&date=" + URLEncoder.encode(it, "UTF-8") } ?: "")
        return call("GET", url(query), null, requireToken())
    }

    fun doseCheckin(pregnancyId: String, planId: String, date: String, time: String? = null, assignId: String? = null): JSONObject {
        val body = JSONObject().apply {
            put("pregnancy_id", pregnancyId)
            put("plan_id", planId)
            put("date", date)
            put("today_only", true)
            if (time != null) put("scheduled_time", time)
            if (assignId != null) put("assign_id", assignId)
        }
        return call("POST", url("/dose-checkins"), body.toString(), requireToken())
    }

    /** 撤销：`DELETE /dose-checkins?plan_id=&date=`；本来就没打卡也不报错 */
    fun doseUndo(planId: String, date: String, time: String? = null, checkinId: String? = null,
                 pregnancyId: String? = null, unassigned: Boolean = false): JSONObject =
        call(
            "DELETE",
            url(
                "/dose-checkins?plan_id=" + URLEncoder.encode(planId, "UTF-8") +
                    "&date=" + URLEncoder.encode(date, "UTF-8") + "&today_only=1" +
                    (time?.let { "&scheduled_time=" + URLEncoder.encode(it, "UTF-8") } ?: "") +
                    (checkinId?.let { "&checkin_id=" + URLEncoder.encode(it, "UTF-8") } ?: "") +
                    (pregnancyId?.let { "&pregnancy_id=" + URLEncoder.encode(it, "UTF-8") } ?: "") +
                    (if (unassigned) "&unassigned=1" else "")
            ),
            null,
            requireToken(),
        )

    /**
     * 首页看板本体（`GET /dashboard`，网页端 `DashboardView.vue` 唯一的数据源）。
     * 首页工具卡的会话条数 / 计时中、最近产检都从这里取 —— 与网页端同一个接口、同一份口径，
     * 不再自己拿 `session-detail` 去数（会话条数在服务端是 `total_count > 0` 的计数）。
     * 返回的 `data` 里含 `fetal_movement_sessions` / `contraction_sessions` /
     * `contraction_active` / `last_checkup` / `checklist_progress`。
     */
    fun dashboard(pregnancyId: String): JSONObject =
        call(
            "GET",
            url("/dashboard?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )

    /**
     * 首页提醒看板右上角「推送消息」（网页端 `DashboardView.vue` 的 `pushToWecom` →
     * `pushApi.dailyPushAll` = `POST /push/daily-push`，推到所有已启用的渠道）。
     * 返回**原始响应**（不抛 code!=0）：网页端也是按 code 分支给提示，
     * 1001/1002 都只是「没配渠道 / 部分失败」，不该当成网络错误。
     */
    fun pushDaily(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return callRaw("POST", url("/push/daily-push"), body.toString(), requireToken())
    }

    // ---------------- 产检计划（排期 / 计划日 / 标记完成） ----------------
    // 为什么这几条走业务接口、不走 outbox：
    //   · 标准排期来自服务端随包的 `checkup_schedule.json`（`GET /checkup-schedule`），手机端没有这张表；
    //   · 「计划日」存 `schedule_dates`（复合主键、无 id 列，协议明确排除在同步之外）；
    //   · 「标记完成」的显示口径是「周区间命中 ∪ notes 里的 [cs_00X] 标记」，还要回
    //     `still_completed` / `date_cleared`，只有服务端算得准（见 routes/checkup-schedule.js）。
    // 自定义产检不同：`custom_checkup` 是 upsert 同步表，App 里新增/删除走 outbox（见 Repository）。

    fun checkupSchedule(pregnancyId: String): JSONArray {
        val data = callRaw(
            "GET",
            url("/checkup-schedule?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun checkupDates(pregnancyId: String): JSONObject {
        val data = callRaw(
            "GET",
            url("/checkup-schedule/dates?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )
        return data.optJSONObject("data") ?: JSONObject()
    }

    /** 计划日（哪天去）。网页端 `POST /checkup-schedule/schedule-date`，与是否完成无关。 */
    fun setCheckupDate(pregnancyId: String, scheduleId: String, date: String): JSONObject {
        val body = JSONObject().apply {
            put("pregnancy_id", pregnancyId)
            put("schedule_id", scheduleId)
            put("date", date)
        }
        return call("POST", url("/checkup-schedule/schedule-date"), body.toString(), requireToken())
    }

    /** 标记完成：服务端按 `[cs_00X]` 标记去重建「完成记录」，重复点不会写两条 */
    fun markCheckupComplete(pregnancyId: String, itemId: String): JSONObject =
        call(
            "PUT",
            url("/checkup-schedule/" + URLEncoder.encode(itemId, "UTF-8") + "/complete?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            "{}",
            requireToken(),
        )

    /** 取消完成：返回 `changed` / `still_completed` / `date_cleared`，界面按真实结果给文案 */
    fun unmarkCheckupComplete(pregnancyId: String, itemId: String): JSONObject =
        call(
            "DELETE",
            url("/checkup-schedule/" + URLEncoder.encode(itemId, "UTF-8") + "/complete?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )

    // ---------------- 产检检查结果（第 256 轮，跟上游 `CheckupScheduleView.vue` 的「检查结果」） ----------------
    // 【为什么走业务接口、不进同步】结果文本存在 `prenatal_checkup.notes` 的 `\n【检查结果】` 后缀里，
    // 数值项在独立的 `lab_result` 表（作用域键 `${pregnancyId}::${checkupId}`）——两张表都不在同步协议里。
    // 所以和检查单报告同一套做法：在线读写，离线只留一份摘要给卡片显示。
    // 【整组覆盖】`PUT` 会先删掉该（孕期+产检项）的旧数值项再写新的；服务端对「全空行」跳过、
    // 「有名称没数值 / 没名称有数值」逐条报错 —— 与网页同口径，App 端保存前也做同一份校验。

    /** 列表摘要：`{items: {id: {result_text, checkup_date, labs_count}}}`，只含有结果的条目 */
    fun checkupResults(pregnancyId: String): JSONObject = call(
        "GET",
        url("/checkups/results?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
        null,
        requireToken(),
    )

    /** 单项结果：`{result_text, checkup_date, completed, labs[]}`（没有归属记录时 labs 为空） */
    fun checkupResult(checkupId: String, pregnancyId: String): JSONObject = call(
        "GET",
        url(
            "/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/result?pregnancy_id=" +
                URLEncoder.encode(pregnancyId, "UTF-8"),
        ),
        null,
        requireToken(),
    )

    /**
     * 保存结果（整组覆盖）。`date` 为空串时服务端保留原日期；`labs` 每项 `{name, value, unit}`。
     * 返回值与 [checkupResult] 同形。
     */
    fun saveCheckupResult(
        checkupId: String,
        pregnancyId: String,
        date: String,
        text: String,
        labs: JSONArray,
    ): JSONObject {
        val body = JSONObject().apply {
            put("pregnancy_id", pregnancyId)
            put("checkup_date", date)
            put("result_text", text)
            put("labs", labs)
        }
        return call(
            "PUT",
            url("/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/result"),
            body.toString(),
            requireToken(),
            // 结果弹窗是「点了保存等结果」的同步动作，别让用户对着转圈等 15 秒
            readTimeoutMs = 20_000,
        )
    }

    // ---------------- 相册（读图 / 改信息 / 删 / 设封面） ----------------
    // `pregnancy_photo` 虽然是 upsert 同步表，但**文件只在 NAS 上**，而同步协议 v1 不传文件流：
    //   · 上传只能走 multipart（服务端落盘、算摘要、入库，再把整行回给我们）；
    //   · 编辑 / 删除 / 设封面必须走业务接口 —— 走 outbox 的 upsert 不会动文件，
    //     设封面也绕不过服务端「同孕期只留一张」的互斥写；删行走 outbox 更会把 NAS 上的
    //     文件留成孤儿。所以这几条照网页端 `AlbumView.vue` 的调法，改完把服务端返回的行
    //     写回本地（见 Repository.applyServerPhoto）。

    fun photoList(pregnancyId: String): JSONArray {
        val data = callRaw(
            "GET",
            url("/photos?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun photoUpdate(photoId: String, body: JSONObject): JSONObject =
        call("PUT", url("/photos/" + URLEncoder.encode(photoId, "UTF-8")), body.toString(), requireToken())

    fun photoDelete(photoId: String): JSONObject =
        call("DELETE", url("/photos/" + URLEncoder.encode(photoId, "UTF-8")), null, requireToken())

    /** 缩略图（相册网格用；服务端没生成缩略图时回原图，可能会大一点） */
    fun photoThumbnail(photoId: String): ByteArray =
        getBinary("/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/thumbnail")

    /** 原图（点开预览用；视频返回的是视频文件本体，App 不下载它） */
    fun photoFile(photoId: String): ByteArray =
        getBinary("/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/file", readTimeoutMs = 60_000)

    /**
     * 视频下载（点开预览时用）。网页端是 `<video :src="/api/v1/photos/:id/file">` 直接流播；
     * 手机端没有浏览器，而 `MediaPlayer` 拿不到我们这套 HMAC 头 —— 就算把签名塞进
     * `setDataSource(ctx, uri, headers)`，播放器内部一次播放会发好几个带 `Range` 的请求，
     * nonce 是一次性的（`services/device-sign.js` 的 `sign_nonce` 表，10 分钟只能用一个），
     * 第二个请求就 401。所以这里先**流式**落到 `cacheDir`（不整段读进内存，视频可能上百 MB），
     * 再让 MediaPlayer 播本地文件；进度回调给界面画百分比。
     *
     * 落盘策略：先写 `.part`，下完再 rename —— 半截文件不会被下次当成缓存复用。
     *
     * @return 下载完成的本地文件
     */
    fun photoDownloadTo(
        photoId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): java.io.File = downloadPath(
        "/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/file",
        dest,
        onProgress,
        "视频",
    )

    /**
     * 从 `Content-Disposition` 取中文文件名：RFC 5987 的 `filename*=UTF-8''…` 优先，
     * 老式 `filename="…"` 兜底。服务端两条都发（见 `routes/export.js`）。
     */
    private fun dispositionName(header: String?): String? {
        if (header.isNullOrBlank()) return null
        val ext = Regex("filename\\*=UTF-8''([^;]+)", RegexOption.IGNORE_CASE)
            .find(header)?.groupValues?.get(1)?.trim()
        if (!ext.isNullOrBlank()) {
            val decoded = runCatching { java.net.URLDecoder.decode(ext, "UTF-8") }.getOrNull()
            if (!decoded.isNullOrBlank()) return decoded
        }
        return Regex("filename=\"([^\"]+)\"", RegexOption.IGNORE_CASE)
            .find(header)?.groupValues?.get(1)?.takeIf { it.isNotBlank() }
    }

    /** 流式落盘 + 线路回退（photoDownloadTo / 产检报告下载 / 导出共用）。 */
    private fun downloadPath(
        path: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit,
        what: String,
        onFileName: (String) -> Unit = {},
    ): java.io.File {
        val attempts = attemptUrls(url(path), requireToken())
        var lastIo: java.io.IOException? = null
        // 第 391 轮（L-678）：和 `callOnce` 一样要分成「没握上手」与「握上手没回包」，
        // 否则照片/报告下载卡住时界面说「两个网都没连上」，用户去改了网络设置也没用。
        //
        // 第 396 轮：这个标记第 391 轮就加了，但**只写不读** —— 循环结束时抛的是
        // `mapIoError(lastIo)`（connected 默认 false），于是「握上手又断」在下载这条路
        // （相册下载原文件 / 视频 / 产检下载原件 / 预览 / 导出）依然是「两个网都没连上」。
        // 改成跨线路累计：任一条线路握过手，就不再是「没网」。
        var everConnected = false
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            try {
                downloadOnce(
                    attempt, requireToken(), dest,
                    connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                    onProgress = onProgress,
                    what = what,
                    onFileName = onFileName,
                    onConnected = { everConnected = true },
                )
                Endpoints.markSuccess(prefs, attempt)
                return dest
            } catch (e: java.io.IOException) {
                lastIo = e
                Endpoints.markUnreachable(attempt.substringBefore(apiPrefix))
            } catch (e: ApiException) {
                throw e
            }
        }
        throw mapIoError(lastIo, everConnected)
    }

    private fun downloadOnce(
        urlStr: String,
        token: String,
        dest: java.io.File,
        connectTimeoutMs: Int,
        onProgress: (Long, Long) -> Unit,
        what: String = "文件",
        onFileName: (String) -> Unit = {},
        /**
         * 第 391 轮（L-678）：建连成功那一刻回调一次。显式 `connect()` 之后，
         * 再出现的 SocketTimeoutException 就是「NAS 连上了没回包」，不是「两个网都没连上」。
         */
        onConnected: (() -> Unit)? = null,
    ) {
        val part = java.io.File(dest.path + ".part")
        var conn: HttpURLConnection? = null
        try {
            val target = URL(urlStr)
            conn = openTarget(target)
            conn.apply {
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                // 大视频慢慢下：读超时给足，不能几分钟就断
                readTimeout = 120_000
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Authorization", "Bearer $token")
                val signKey = prefs.signKey
                if (!signKey.isNullOrBlank()) {
                    signRequest(this, "GET", target, sha256Hex(ByteArray(0)), signKey)
                }
            }
            // 第 391 轮：显式建连，把「连不上」与「连上了但没回包/流断了」分开
            conn!!.connect()
            runCatching { onConnected?.invoke() }
            val status = conn.responseCode
            if (status !in 200..299) {
                val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val msg = runCatching { JSONObject(text).optString("message") }.getOrNull()
                throw ApiException(msg?.ifBlank { null } ?: "下载${what}失败（HTTP $status）", status)
            }
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: -1L
            // 导出接口的中文名只在 `Content-Disposition` 里（`filename*=UTF-8''…`），
            // 客户端自己拼会用设备日期，和 NAS 上那份差一天，所以把服务端给的名字读回来。
            dispositionName(conn.getHeaderField("Content-Disposition"))?.let { onFileName(it) }
            var read = 0L
            dest.parentFile?.mkdirs()
            part.delete()
            conn.inputStream.use { input ->
                part.outputStream().use { output ->
                    val buf = ByteArray(8 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        output.write(buf, 0, n)
                        read += n
                        onProgress(read, total)
                    }
                }
            }
            if (total > 0 && read != total) throw java.io.IOException("下载不完整（$read/$total 字节）")
            part.renameTo(dest)
        } finally {
            conn?.disconnect()
        }
    }

    // ---------------- 产检报告（列表 / 上传 / 预览 / 下载 / 删） ----------------
    // 对齐 `views/CheckupScheduleView.vue` + `routes/checkup.js`：
    //   · 报告行只存在 NAS 的 `checkup_report` 表里（不在同步协议里），所以和相册一样走业务接口；
    //   · 上传是 multipart（额外 X-PJ-File-Sha256），服务端落盘后会算一遍比对；
    //   · 下载接口三种口径：不带参数（图片 inline / 其它 attachment）、`?preview=1`、`?download=1`。
    //     App 里不拼 URL —— 非一次性 nonce 签不了，统一走带签名的字节/流式读取。

    fun checkupReports(checkupId: String, checkupType: String): JSONArray {
        val data = callRaw(
            "GET",
            url(
                "/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/reports?checkup_type=" +
                    URLEncoder.encode(checkupType, "UTF-8")
            ),
            null,
            requireToken(),
        )
        val code = data.optInt("code", -1)
        if (code != 0) throw ApiException(data.optString("message").ifBlank { "读取报告失败（$code）" }, code)
        return data.optJSONArray("data") ?: JSONArray()
    }

    /**
     * 上传一份检查单（图片或 PDF）。返回服务端入库后的整行。
     *
     * 第 157 轮改成流式：[UploadSource] 现读现写，50MB 的报告不再「读整份 + 拼整份 + 再拷一份」
     * （3 倍峰值在 `heapgrowthlimit=192m` 的机器上必 OOM）。
     */
    fun checkupReportUpload(
        checkupId: String,
        checkupType: String,
        category: String,
        subItem: String?,
        fileName: String,
        mime: String,
        source: UploadSource,
        readTimeoutMs: Int = 120_000,
    ): JSONObject {
        val fields = buildMap {
            put("checkup_type", checkupType)
            put("report_category", category)
            if (!subItem.isNullOrBlank()) put("sub_item", subItem)
        }
        return uploadFileStreaming(
            path = "/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/reports",
            fields = fields,
            fileName = fileName,
            mime = mime,
            source = source,
            readTimeoutMs = readTimeoutMs,
        )
    }

    /** 预览字节（`?preview=1`：PDF inline、图片照旧）。图片缩略图也用它，服务端没有单独缩略图接口。 */
    fun checkupReportBytes(reportId: String, readTimeoutMs: Int = 60_000): ByteArray =
        getBinary(
            "/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8") + "/download?preview=1",
            readTimeoutMs = readTimeoutMs,
        )

    /** 「下载原件」：`?download=1`（服务端强制 attachment + RFC 5987 文件名），流式落盘。 */
    fun checkupReportDownloadTo(
        reportId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): java.io.File = downloadPath(
        "/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8") + "/download?download=1",
        dest,
        onProgress,
        "检查单",
    )

    /**
     * 预览落盘（第 158 轮）：和 [checkupReportBytes] 同一条 `?preview=1`，但**流式写文件**。
     *
     * 之前查看侧是「整份读成 ByteArray → 再 `writeBytes` 落一份缓存」，一份 40MB 的扫描 PDF 会在堆里
     * 压两遍（字节 + 落盘副本）。改成直接写盘后，堆里只剩解码出来的那页位图。
     */
    fun checkupReportPreviewTo(
        reportId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): java.io.File = downloadPath(
        "/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8") + "/download?preview=1",
        dest,
        onProgress,
        "检查单",
    )

    fun checkupReportDelete(reportId: String): JSONObject =
        call("DELETE", url("/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8")), null, requireToken())

    /**
     * `POST /checkups/reports/:id/ocr[?force=1]` —— 记录单 OCR（第 257 轮，跟上游 7607d1a）。
     *
     * 口径（服务端 routes/checkup.js 670 行起）：
     *  · **在 NAS 本机识别**（PP-OCRv4 + onnxruntime WASM），图片不出家门；PDF 会回明确中文错误；
     *  · 同步请求，慢的话几十秒，所以读超时给到 120s（普通接口 20–30s 会先超时）；
     *  · 结果缓存在 `checkup_report.ocr_text/ocr_status`，同一份报告再点一次（不带 force）直接命中缓存；
     *  · 返回 `data: { text, at/lines/ms, cached, fields, record_date }`（第 320 轮）：
     *    `fields` 是 `services/ocr-fields.js` 从文字里抽出的「可写入日常记录」候选（`{key,label,value,unit,kind,display,mean?,raw}`），
     *    `record_date` 是报告单上识别到的日期（识别不到为 null，调用方用今天兜底）；
     *    识别失败是业务码 1001 + 人话理由。
     */
    fun checkupReportOcr(reportId: String, force: Boolean = false): JSONObject =
        call(
            "POST",
            url("/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8") + "/ocr" + if (force) "?force=1" else ""),
            null,
            requireToken(),
            // 识别是同步的：NAS 上 PP-OCRv4 跑一张 1080p 报告单 10–60 秒，默认 15s 会先 timeout
            readTimeoutMs = 120_000,
        )

    /**
     * `GET /files/browse?path=…` —— NAS 目录浏览（网页端 `checkupApi.browseNasFiles`）。
     * 返回 `data: { path, parent, entries: [{name, path, type:'dir'|'file', size, mtime}] }`。
     * 根目录是**虚拟根** `/`：给的是这台 NAS 上允许访问的几个卷 / 应用共享目录。
     */
    fun nasBrowse(path: String = "/", readTimeoutMs: Int = 20_000): JSONObject =
        call(
            "GET",
            url("/files/browse?path=" + URLEncoder.encode(path, "UTF-8")),
            null,
            requireToken(),
            readTimeoutMs,
        )

    /**
     * `POST /checkups/:id/reports/from-nas` —— 把 NAS 上**已有**的文件复制一份进报告库。
     * 服务端仍会做扩展名白名单（图片 / PDF）与「真 PDF」文件头校验，失败直接报错。
     */
    fun checkupReportFromNas(
        checkupId: String,
        checkupType: String,
        category: String,
        subItem: String?,
        nasPath: String,
        readTimeoutMs: Int = 60_000,
    ): JSONObject {
        val body = JSONObject().apply {
            put("nas_path", nasPath)
            put("checkup_type", checkupType)
            put("report_category", category)
            if (!subItem.isNullOrBlank()) put("sub_item", subItem)
        }
        return call(
            "POST",
            url("/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/reports/from-nas"),
            body.toString(),
            requireToken(),
            readTimeoutMs,
        )
    }

    // ---------------- 产检导出（孕期纪念册 / 原始文件包 / 按孕周分册） ----------------
    // 对齐 `views/CheckupScheduleView.vue` 的 `exportViaCheck`：先 `?check=1` 预检，通过后才直链下载。
    // 两处必须由客户端拦：① 超限时后端回的是 `code=1001` 的 JSON（直链会把它存成几百字节的假
    // .pdf/.zip）；② 原始文件包预检的 `readable === 0`（一个原文件都读不到）后端也回 1001 JSON。
    // 设备令牌能调全部业务路由，不需要服务端改动。

    /**
     * 预检：`GET /export/[endpoint]?check=1&pregnancy_id=…`，返回 `data` 原样
     * （纪念册 `count/chapters/over_limit`、原始文件包多一个 `readable`、分册多 `total_files/weeks`）。
     */
    fun exportPrecheck(endpoint: String, pregnancyId: String): JSONObject {
        val data = callRaw(
            "GET",
            url(
                "/export/" + endpoint + "?check=1&pregnancy_id=" +
                    URLEncoder.encode(pregnancyId, "UTF-8")
            ),
            null,
            requireToken(),
            readTimeoutMs = 30_000,
        )
        val code = data.optInt("code", -1)
        if (code != 0) throw ApiException(data.optString("message").ifBlank { "预检失败（$code）" }, code)
        return data.optJSONObject("data") ?: JSONObject()
    }

    /**
     * 真下载：流式落到 [dest]（`.part` → rename，半截文件不会被当成品）。
     * [onFileName] 拿到服务端 `Content-Disposition` 里的中文名（`filename*=UTF-8''…`）——
     * 客户端自己拼会拿设备日期，和 NAS 那份差一天。
     */
    fun exportDownload(
        endpoint: String,
        pregnancyId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
        onFileName: (String) -> Unit = {},
    ): java.io.File = downloadPath(
        "/export/" + endpoint + "?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8"),
        dest,
        onProgress,
        "导出文件",
        onFileName,
    )

    // ---------------- 设置页：数据备份（对齐 SettingsView.vue「数据备份与恢复」） ----------------
    // 这三条是**整机级**动作，不属于任何一张同步表，所以既不进 outbox、也不回写 sync_row：
    //   · `POST /backup` 会在 NAS 上新建 `backup_<时间戳>/`（data.json + 照片 + 检查报告 + 配置），
    //     不动当前库 —— 手机只是替人按下网页端那个「立即备份」；
    //   · `GET /export/backups` 与一键恢复共用同一把尺子（按 data.json 的 exported_at 倒序），
    //     所以 data[0] 就是网页端点「恢复数据」时会选中的那一份；
    //   · `GET /storage-info` 给默认落点与「备份所在盘水位」。网页端之所以把它显示出来：
    //     真机上 20G 盘被 4 份备份打到 99%、备份直接失败而界面毫无预兆（L-060）。
    // 设备令牌能调这三条（`verifyAuth` 只要求有已认证身份），不需要改服务端。

    /** `GET /storage-info` 的 data：default_backup_dir / disk{total_bytes,free_bytes,used_pct} / authorized_dirs */
    fun storageInfo(readTimeoutMs: Int = 20_000): JSONObject =
        call("GET", url("/storage-info"), null, requireToken(), readTimeoutMs)

    /** `GET /export/backups`：数组，按内容时间倒序（损坏的备份 rows/size 可能为 null） */
    fun backups(readTimeoutMs: Int = 20_000): JSONArray =
        callArray("/export/backups", requireToken(), readTimeoutMs)

    /**
     * `POST /backup`（不传 dir = 服务端按「共享目录/backups > BACKUPS_DIR > data/backups」自动挑落点，
     * 与网页端 handleBackup 完全一致）。要复制照片/报告，慢的时候几十秒，读超时给到 5 分钟。
     *
     * [dir] 非空 = 网页端「导出备份到指定位置」（`exportApi.backup(exportDir)`，SettingsView.vue 1243 行）。
     * 服务端会再做两道闸：`_isUnderAnyRoot(_exportAllowedRoots())`（不在授权范围内回 1003），
     * 以及「只靠整卷兜底进来」时的 ACL 复查（`openApi.checkUserACL`，明确不可写才拒）。
     * 这两条都是服务端决定，客户端只把服务端那句话原样显示，不自己预判。
     */
    fun createBackup(dir: String? = null, readTimeoutMs: Int = 300_000): JSONObject =
        call(
            "POST",
            url("/backup"),
            if (dir.isNullOrBlank()) "{}" else JSONObject().put("dir", dir).toString(),
            requireToken(),
            readTimeoutMs,
        )

    // ---------------- 设置页：导出备份到指定位置（对齐 SettingsView.vue 213–388 行的导出卡） ----------------
    // 这三条都只挂 `verifyAuth`（见 middleware/auth.js 185 行那档：目录浏览与信任目录「家人可用」），
    // 设备令牌可达；`/restore-code*`、`/logs*` 才挂 requireAdmin/requireBrowserUser，设备令牌必 403，不在此处。

    /**
     * `GET /browse-dir?path=…`：`{current, items[{name,path,isDir,canRW}], roots[{name,path,canRW,type,desc}], canRW}`
     *
     * `path` 传空 = 根查询，服务端只回 `roots`（授权目录 / 共享目录 / 存储卷 / 自选目录 / dev 工作目录），
     * 不列 `/` 下的系统目录；`.` 开头的隐藏目录被服务端过滤掉。
     */
    fun browseDir(path: String? = null, readTimeoutMs: Int = 20_000): JSONObject =
        call(
            "GET",
            url("/browse-dir" + if (path.isNullOrBlank()) "" else "?path=" + URLEncoder.encode(path, "UTF-8")),
            null,
            requireToken(),
            readTimeoutMs,
        )

    /**
     * `POST /trust-dir`：网页端「或直接填路径 → 检查并使用」（SettingsView.vue 1220 行）。
     *
     * 服务端做的是**真实写入测试**（写一个 `.pj_write_test_<ts>` 再删掉）：写得进去才记进
     * `trusted_dirs`（之后 `browse-dir` 的 roots 里也会出现「自选-…」）；不是目录 / 不存在 /
     * 无写权限分别回 1001 / 1002，文案就是给用户看的那句，客户端原样显示。
     */
    fun trustDir(dir: String, readTimeoutMs: Int = 20_000): JSONObject =
        call(
            "POST",
            url("/trust-dir"),
            JSONObject().put("dir", dir).toString(),
            requireToken(),
            readTimeoutMs,
        )

    /**
     * `GET /permission-status`：实时授权目录 + 当前账号 ACL + 语义化路径（`items[{path,name,semantic,…}]`）。
     *
     * 网页端只用它补「推荐位置」显示名与「运行时新加的授权目录」（SettingsView.vue 1138–1181 行）。
     * 开放 API 不可用（非 fnOS / socket 不通）时照样 code 0，`items` 退回启动时环境变量那批，
     * `open_api.available=false`；这里不据此判「无权限」，`user_can_write` 为 null 时不算不可写。
     */
    fun permissionStatus(force: Boolean = false, readTimeoutMs: Int = 30_000): JSONObject =
        call(
            "GET",
            url("/permission-status?refresh=" + (if (force) "1" else "0") + "&lang=zh-CN"),
            null,
            requireToken(),
            readTimeoutMs,
        )

    // ---------------- 设置页：推送渠道状态 + 推送记录（对齐 SettingsView.vue 的四段与「推送记录」）-------
    // 口径按 `routes/push.js` / `routes/push-channel-router.js` / `middleware/auth.js` 逐条核过：
    //   · GET /push/channels、GET /push/logs、POST /push/test/:channel、POST /push/retry/:id
    //     **都不挂 requireAdmin** —— 前者是只读展示，后两者是「最坏就是多发一条通知」的触发，
    //     服务端明确不锁（家里人也该能点）；
    //   · 唯一挂 requireAdmin 的是 `POST /{channel}/config`（写全家人共用的 webhook 密钥），
    //     而设备令牌的 `is_admin` 恒为 'false' ⇒ 手机上**改不了**推送配置。
    //     所以 App 这一段是「只读状态 + 测试发送 + 重试」，不画输入框、不做保存/清除；
    //   · 推送配置与推送记录都在 NAS 上，不属任何一张同步表 ⇒ 不进 outbox、不写 sync_row。

    /** `GET /push/channels`：四个渠道的摘要（脱敏 URL、开关、内容勾选、每日时间）+ 各自 status */
    fun pushChannels(readTimeoutMs: Int = 20_000): JSONArray =
        callArray("/push/channels", requireToken(), readTimeoutMs)

    /** `GET /push/logs`：filter ∈ today/week7/all；channel 传空串 = 全部渠道 */
    fun pushLogs(
        filter: String,
        channel: String = "",
        limit: Int = 300,
        readTimeoutMs: Int = 20_000,
    ): JSONArray = callArray(
        "/push/logs?filter=" + URLEncoder.encode(filter, "UTF-8") +
            "&channel=" + URLEncoder.encode(channel, "UTF-8") + "&limit=$limit",
        requireToken(),
        readTimeoutMs,
    )

    /** `POST /push/retry/:id`：原样重发那条记录（渠道与正文由服务端从记录里取）。返回服务端文案。 */
    fun retryPush(id: String, readTimeoutMs: Int = 40_000): String =
        envelopeMessage("POST", url("/push/retry/" + URLEncoder.encode(id, "UTF-8")), readTimeoutMs)

    /** `POST /push/test/:channel`：发一条测试消息。返回服务端文案（失败即抛，message 是中文原因）。 */
    fun testPush(channel: String, readTimeoutMs: Int = 40_000): String =
        envelopeMessage("POST", url("/push/test/" + URLEncoder.encode(channel, "UTF-8")), readTimeoutMs)

    /**
     * 只关心 `code` 与 `message` 的那几条 POST（重试 / 测试发送）：
     * 网页端就是 `res.code === 0 ? message.success(res.message) : message.error(res.message)`，
     * 所以这里把整句文案原样带回去，别自己拼。
     */
    private fun envelopeMessage(method: String, urlStr: String, readTimeoutMs: Int): String {
        val obj = callRaw(method, urlStr, "{}", requireToken(), readTimeoutMs)
        val code = obj.optInt("code", -1)
        val msg = obj.optString("message").ifBlank {
            if (code == 0) "成功" else "请求失败（$code）"
        }
        if (code != 0) throw ApiException(msg, code)
        return msg
    }

    // ---------------- 饮食知识库（NAS 内置只读资源，对齐 DietView.vue） --------------

    // 这三条都返回 `data: [...]`（数组而不是对象），所以不能用 call() 的 optJSONObject。
    // 设备令牌可以调全部业务路由，不需要服务端改动；签名照常走 callRaw。

    /** 全部菜谱（网页端 `getAllRecipes()` = GET /diet/recipes?all=true）。 */
    fun dietRecipes(readTimeoutMs: Int = 30_000): JSONArray =
        callArray("/diet/recipes?all=true", requireToken(), readTimeoutMs)

    /** 食材安全库全量分类（GET /diet/food-safety）。约 400KB，只在打开页面/下拉刷新时取。 */
    fun dietFoodSafety(readTimeoutMs: Int = 30_000): JSONArray =
        callArray("/diet/food-safety", requireToken(), readTimeoutMs)

    /** 按关键词搜食材（服务端会按相关度排序，别名同名优先）。 */
    fun dietSearch(keyword: String): JSONArray =
        callArray(
            "/diet/food-safety/search?keyword=" + URLEncoder.encode(keyword, "UTF-8"),
            requireToken(),
        )

    // ---------------- 孕期档案（第 100 轮） ----------------

    /**
     * `GET /pregnancies`：**全量档案列表**（不只是 active）。
     *
     * 只有它能把「本地留着上一台服务器 / 旧档案库的幽灵档案」清掉：同步的增量 pull
     * 只发 `updated_at >= since` 的行，配对当下的 since 落在服务端当前时间，
     * 此前就存在的档案一条都不会下来，本地凭空多出来的那份也永远不会被删。
     * 详见 `SyncStore.reconcileFullList`。
     */
    fun pregnancies(readTimeoutMs: Int = 15_000): JSONArray =
        callArray("/pregnancies", requireToken(), readTimeoutMs)

    // ---------------- 日记 ----------------
    // 第 104 轮这里曾有一对 `diaries()` / `diary()`（列表取 id + 单篇取全文），用来给日记补历史。
    // 第 105 轮换成「同步游标一次性退回 1970 让 pull 全量走一遍」之后，那对方法没有调用方了，
    // 一并删掉 —— 留着会让人以为日记还有一条特殊的补齐通路。

    // ---------------- 清单（对齐 ChecklistView.vue / routes/checklist.js） ----------------    // 两套语义并存，别混：
    //   · **条目**（checklist_item）在 `services/sync-tables.js` 白名单里（upsert），
    //     勾选 / 新增 / 删除一律走 outbox，离线可用 —— 网页端是 REST，协议上手机端用同步表；
    //   · **清单容器**（checklist 表：名称 / 类型 / 有没有三张默认清单）不在白名单里，
    //     它由服务端 `_ensureDefaultChecklists` 维护，所以这三条只读/初始化动作走 REST，
    //     返回的容器信息落 meta 缓存（见 ChecklistStore）。

    /** `GET /checklists?pregnancy_id=`，返回 `data: [ {id,name,type,items:[…]}, … ]` */
    fun checklists(pregnancyId: String, readTimeoutMs: Int = 20_000): JSONArray =
        callArray(
            "/checklists?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8"),
            requireToken(),
            readTimeoutMs,
        )

    /** `POST /checklists/ensure-defaults`：首次打开时把三张默认清单补齐（重复调用无副作用） */
    fun ensureChecklistDefaults(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return call("POST", url("/checklists/ensure-defaults"), body.toString(), requireToken(), 20_000)
    }

    /**
     * `POST /checklists/:id/init-default`：按默认模板重建该清单的非自定义条目
     * （服务端只删 `is_custom = 0`，用户自己加的不动）。网页端「刷新默认清单」就是逐张调它。
     */
    fun initChecklistDefault(checklistId: String): JSONObject =
        call(
            "POST",
            url("/checklists/" + URLEncoder.encode(checklistId, "UTF-8") + "/init-default"),
            "{}",
            requireToken(),
            20_000,
        )

    // ---------------- 自定义记录条目（第 231 轮跟进网页端 203593f / f60c4ff） ----------------
    // 定义存服务端 app_config（key=custom_record_types），每天的取值在 daily_record.custom_records
    // 这一列（随同步走，不用单独接口）。这四个动作与 `frontend/src/api/custom-record.ts` 一一对应。

    /** `GET /custom-record-types` → `data.items`（定义本身很小，不分页） */
    /**
     * `GET /daily-records/by-date/:date?pregnancy_id=…` —— 只在「合并前读旧值」时用（第 233 轮）。
     *
     * 返回语义照网页端 `customRecordsOfDate`：
     *   · `code=0` → 那天的记录对象（`custom_records` 可能有、也可能没有）；
     *   · `code=1001` 且 message 含「不存在」→ 这天还没记录，返回空对象（正常情况）；
     *   · 其它错误 / 网络异常 → 抛 [ApiException]，**调用方必须中止保存**：
     *     `custom_records` 是一整列 JSON，拿空 map 去写会把当天其它自定义项抹掉。
     */
    fun dailyByDate(pregnancyId: String, date: String): JSONObject {
        val encDate = URLEncoder.encode(date, "UTF-8")
        val encPid = URLEncoder.encode(pregnancyId, "UTF-8")
        val obj = callRaw("GET", url("/daily-records/by-date/$encDate?pregnancy_id=$encPid"), null, requireToken(), 15_000)
        val code = obj.optInt("code", -1)
        if (code == 0) return obj.optJSONObject("data") ?: JSONObject()
        val msg = obj.optString("message")
        if (code == 1001 && msg.contains("不存在")) return JSONObject()
        throw ApiException(msg.ifBlank { "读取当天记录失败（code=$code）" })
    }

    /** `GET /custom-record-types`：自定义记录条目定义（最多 30 项） */
    fun customRecordTypes(): JSONArray =
        call("GET", url("/custom-record-types"), null, requireToken()).optJSONArray("items") ?: JSONArray()

    /** `POST /custom-record-types`：名称空 / 类型非法 / 选项空 / 同名都由服务端给明确 message */
    fun createCustomRecordType(body: JSONObject): JSONObject =
        call("POST", url("/custom-record-types"), body.toString(), requireToken(), 20_000)

    /** `PUT /custom-record-types/:id`：类型创建后不可改（服务端会拒） */
    fun updateCustomRecordType(id: String, body: JSONObject): JSONObject =
        call(
            "PUT",
            url("/custom-record-types/" + URLEncoder.encode(id, "UTF-8")),
            body.toString(),
            requireToken(),
            20_000,
        )

    /** `DELETE /custom-record-types/:id`：只删定义，历史取值留在 daily_record 里 */
    fun deleteCustomRecordType(id: String): JSONObject =
        call(
            "DELETE",
            url("/custom-record-types/" + URLEncoder.encode(id, "UTF-8")),
            null,
            requireToken(),
            20_000,
        )

    // ---------------- 自定义症状（第 347 轮，跟上游 `frontend/src/api/custom-record.ts` 的 customSymptomApi） ----------------
    // 【为什么是直连】定义存在 NAS 的 `app_config` 里（服务端 `routes/custom-record.js` 的
    // loadSymptoms/saveSymptoms），既不是同步白名单里的表、也不按孕期隔离，所以没有 outbox 通道；
    // 症状的**取值**仍走 `daily_record.symptoms`（明文字段，随日常记录同步）。
    // 因此这三条与相册的直写动作同一口径：离线时只给「联网后再加」的真话，不做本地假成功。

    /** `GET /custom-symptoms`：服务端回 `{code:0, data:{items:[名称…], total}}` */
    fun customSymptoms(): JSONArray =
        call("GET", url("/custom-symptoms"), null, requireToken()).optJSONArray("items") ?: JSONArray()

    /** `POST /custom-symptoms`：名称为空 / 重名（忽略首尾空白与英文大小写）/ 超上限都由服务端给明确 message */
    fun createCustomSymptom(name: String): JSONObject =
        call("POST", url("/custom-symptoms"), JSONObject().put("name", name).toString(), requireToken(), 20_000)

    /** `DELETE /custom-symptoms/:name`：只删可选清单，不动 `daily_record.symptoms` 里的历史值 */
    fun deleteCustomSymptom(name: String): JSONObject =
        call(
            "DELETE",
            url("/custom-symptoms/" + URLEncoder.encode(name, "UTF-8")),
            null,
            requireToken(),
            20_000,
        )

    private fun callArray(path: String, token: String?, readTimeoutMs: Int = 15_000): JSONArray {
        val obj = callRaw("GET", url(path), null, token, readTimeoutMs)
        val code = obj.optInt("code", -1)
        if (code != 0) throw ApiException(obj.optString("message").ifBlank { "请求失败（$code）" }, code)
        return obj.optJSONArray("data") ?: JSONArray()
    }

    /**
     * 日记插图。正文里存的是 `/api/v1/daily-records/diary/<file>`（也可能是网页端存下来的
     * 绝对地址，换过网络后 host 不一定还是现在这条线路），所以这里只取 `/api/v1` 之后的路径，
     * 用当前可用线路重新拼、重新签名 —— 否则「在家里存的图，出门就打不开」。
     */
    fun diaryImage(src: String, readTimeoutMs: Int = 30_000): ByteArray =
        getBinary(diaryPathOf(src), readTimeoutMs = readTimeoutMs)

    /** 日记插图在设备端口上的路径（`/api/v1` 之后那一段） */
    private fun diaryPathOf(src: String): String {
        val s = src.trim()
        val idx = s.indexOf("/api/v1")
        val path = if (idx >= 0) s.substring(idx + "/api/v1".length) else "/" + s.substringAfterLast('/')
        return if (path.startsWith("/")) path else "/$path"
    }

    /**
     * 二进制 GET。签名与 JSON 接口同一套（`services/device-sign.js` 只看 method/path/body 摘要），
     * 区别只在响应体不是 JSON、不能用 `callRaw` 解析。
     */
    private fun getBinary(path: String, readTimeoutMs: Int = 20_000): ByteArray {
        val attempts = attemptUrls(url(path), requireToken())
        var lastIo: java.io.IOException? = null
        // 第 391 轮（L-678）：与 `downloadPath` 同源 —— 二进制读取也要分清「没握上手」与「没回包」
        var lastConnected = false
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            lastConnected = false
            try {
                val bytes = getBinaryOnce(
                    attempt, requireToken(), readTimeoutMs,
                    connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                    onConnected = { lastConnected = true },
                )
                Endpoints.markSuccess(prefs, attempt)
                return bytes
            } catch (e: java.io.IOException) {
                lastIo = e
                Endpoints.markUnreachable(attempt.substringBefore(apiPrefix))
            } catch (e: ApiException) {
                throw e
            } catch (e: Exception) {
                throw ApiException(e.message ?: "读取文件失败")
            }
        }
        throw mapIoError(lastIo, lastConnected)
    }

    /**
     * 条件 GET 的结果（第 177 轮）。
     *
     * 缓存副本只能当「显示用的副本」，不能当成「NAS 上还在」的证据。网页端由浏览器按
     * `no-cache` + ETag 自己校验（命中 304，文件没了就是 404 裂图）；App 的磁盘缓存在
     * `cacheDir` 里，之前只要文件还在就**一次网络都不发** —— 于是 NAS 上那张真没了，
     * 手机上还能一直看到它，用户以为已经安全躺在家里的 NAS 上。
     *
     * 这里只补一件事：把「还在吗」这件事问出来，并且用 `If-None-Match` 让「还在」这一步
     * 只花一个 304（几百字节），不要每次把整张图重下。
     */
    sealed class BinaryCheck {
        /** 200：服务端给了新内容；`etag` 留作下次 `If-None-Match` */
        class Fresh(val bytes: ByteArray, val etag: String?) : BinaryCheck()

        /** 304：NAS 上那份与本地副本一模一样 */
        object NotModified : BinaryCheck()

        /** 403 / 404 / 410：这份文件在 NAS 上确实不在了（403 也可能是越界，同样不该继续用） */
        object Gone : BinaryCheck()
    }

    /** 日记插图「还在吗」：带 `etag` 时只花一个 304 */
    fun diaryImageCheck(src: String, etag: String?): BinaryCheck =
        getBinaryCheck(diaryPathOf(src), etag, readTimeoutMs = 30_000)

    fun photoThumbnailCheck(photoId: String, etag: String?, readTimeoutMs: Int = 20_000): BinaryCheck =
        getBinaryCheck("/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/thumbnail", etag, readTimeoutMs)

    /**
     * `readTimeoutMs` 由调用方给：预览取原图那条收到 30s（第 394 轮，CS-44 一次失败 ≤90s），
     * 其余入口沿用 60s。
     */
    fun photoFileCheck(photoId: String, etag: String?, readTimeoutMs: Int = 60_000): BinaryCheck =
        getBinaryCheck("/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/file", etag, readTimeoutMs = readTimeoutMs)

    /**
     * 与 [getBinary] 同一套线路切换与签名，区别只有两处：
     * `If-None-Match` 请求头，以及把 304 / 4xx 当成**结果**而不是异常（调用方要用它决定界面）。
     */
    private fun getBinaryCheck(path: String, etag: String?, readTimeoutMs: Int = 20_000): BinaryCheck {
        val attempts = attemptUrls(url(path), requireToken())
        var lastIo: java.io.IOException? = null
        var lastConnected = false
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            lastConnected = false
            try {
                val result = getBinaryCheckOnce(
                    attempt, requireToken(), etag, readTimeoutMs,
                    connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                    onConnected = { lastConnected = true },
                )
                Endpoints.markSuccess(prefs, attempt)
                return result
            } catch (e: java.io.IOException) {
                // 根本没连上这条线路：换下一条。4xx/304 已经在 Once 里 return 掉了，
                // 不会被当成「连不上」再换一遍地址。
                lastIo = e
                Endpoints.markUnreachable(attempt.substringBefore(apiPrefix))
            } catch (e: ApiException) {
                throw e
            } catch (e: Exception) {
                throw ApiException(e.message ?: "读取文件失败")
            }
        }
        throw mapIoError(lastIo, lastConnected)
    }

    private fun getBinaryCheckOnce(
        urlStr: String,
        token: String,
        etag: String?,
        readTimeoutMs: Int,
        connectTimeoutMs: Int,
        onConnected: (() -> Unit)? = null,
    ): BinaryCheck {
        var conn: HttpURLConnection? = null
        try {
            val target = URL(urlStr)
            conn = openTarget(target)
            conn.apply {
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Authorization", "Bearer $token")
                if (!etag.isNullOrBlank()) setRequestProperty("If-None-Match", etag)
                val signKey = prefs.signKey
                if (!signKey.isNullOrBlank()) {
                    // 签名只看 method / path / body 摘要，多一个 If-None-Match 不影响
                    signRequest(this, "GET", target, sha256Hex(ByteArray(0)), signKey)
                }
            }
            // 第 391 轮：显式建连（同 downloadOnce）
            conn!!.connect()
            runCatching { onConnected?.invoke() }
            val status = conn.responseCode
            if (status == HttpURLConnection.HTTP_NOT_MODIFIED) return BinaryCheck.NotModified
            if (status in 200..299) {
                val bytes = conn.inputStream.use { it.readBytes() }
                return BinaryCheck.Fresh(bytes, conn.getHeaderField("ETag")?.takeIf { it.isNotBlank() })
            }
            if (status == 403 || status == 404 || status == 410) return BinaryCheck.Gone
            val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val msg = runCatching { JSONObject(text).optString("message") }.getOrNull()
            throw ApiException(msg?.ifBlank { null } ?: "读取文件失败（HTTP $status）", status)
        } finally {
            conn?.disconnect()
        }
    }

    private fun getBinaryOnce(
        urlStr: String,
        token: String,
        readTimeoutMs: Int,
        connectTimeoutMs: Int,
        onConnected: (() -> Unit)? = null,
    ): ByteArray {
        var conn: HttpURLConnection? = null
        try {
            val target = URL(urlStr)
            conn = openTarget(target)
            conn.apply {
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Authorization", "Bearer $token")
                val signKey = prefs.signKey
                if (!signKey.isNullOrBlank()) {
                    signRequest(this, "GET", target, sha256Hex(ByteArray(0)), signKey)
                }
            }
            // 第 391 轮：显式建连（同 downloadOnce）
            conn!!.connect()
            runCatching { onConnected?.invoke() }
            val status = conn.responseCode
            if (status !in 200..299) {
                val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val msg = runCatching { JSONObject(text).optString("message") }.getOrNull()
                throw ApiException(msg?.ifBlank { null } ?: "读取文件失败（HTTP $status）", status)
            }
            return conn.inputStream.use { it.readBytes() }
        } finally {
            conn?.disconnect()
        }
    }

    // ---------------- 线路选择（局域网优先） ----------------
    // 每条请求先按 `Endpoints` 的候选顺序试：家里先试局域网，连不上再去组网。
    // 只有「根本没连上」（IOException 一类）才换线路；已经连上 NAS、只是回了 401/403 的，
    // 换地址也没用，直接按接口错误报出去。

    private val apiPrefix = "/api/v1"

    private fun url(path: String): String = Endpoints.primary(prefs).trimEnd('/') + apiPrefix + path

    private fun requireToken(): String =
        prefs.token ?: throw ApiException("还没有配对这台设备", 401)

    /** 本次请求要依次尝试的完整 URL（配对那条没令牌、地址由调用方给，不参与切换） */
    private fun attemptUrls(urlStr: String, token: String?): List<String> {
        if (token.isNullOrBlank() || !urlStr.contains(apiPrefix)) return listOf(urlStr)
        val suffix = urlStr.substringAfter(apiPrefix)
        val basis = Endpoints.candidates(prefs)
            .map { it.trimEnd('/') + apiPrefix + suffix }
            .toMutableList()
        // 调用方给的那条一定在里面（prefs.baseUrl 已参与候选）；万一没有，也别丢
        if (basis.none { sameOrigin(it, urlStr) }) basis.add(0, urlStr)
        return basis.distinct()
    }

    private fun sameOrigin(a: String, b: String): Boolean =
        a.substringBefore(apiPrefix) == b.substringBefore(apiPrefix)

    /**
     * @return data 字段（没有 data 时给空对象）
     * @throws ApiException 网络失败 / HTTP 非 2xx / code != 0
     */
    private fun call(
        method: String,
        urlStr: String,
        body: String?,
        token: String?,
        readTimeoutMs: Int = 15_000,
    ): JSONObject {
        val obj = callRaw(method, urlStr, body, token, readTimeoutMs)
        val code = obj.optInt("code", -1)
        if (code != 0) {
            throw ApiException(
                obj.optString("message").ifBlank { "请求失败（$code）" },
                code,
                obj.optBoolean("retryable", false),
            )
        }
        return obj.optJSONObject("data") ?: JSONObject()
    }

    /**
     * 第 156 轮临时量测：整包 multipart 把「原字节 + 拼包缓冲 + 拷贝」同时压在 Java 堆上，
     * 峰值约为文件大小的 3 倍。模拟器 `dalvik.vm.heapgrowthlimit=192m`、App 未开 largeHeap，
     * 所以 >64MB 的文件在整包路径上必然会 OOM —— 这里先把真实水位打出来，再决定改不改。
     */
    private fun memLog(tag: String) {
        val rt = Runtime.getRuntime()
        val usedMb = (rt.totalMemory() - rt.freeMemory()) / 1048576
        val maxMb = rt.maxMemory() / 1048576
        android.util.Log.i("PjMem", "$tag used=${usedMb}MB max=${maxMb}MB")
    }

    /**
     * 第 258 轮（跟上游 e6fdce0 / P3-122）：读 JSON 响应，服务端声明 `Content-Encoding: gzip`
     * 时自己解压。只看头、不猜 —— 没声明就按原样读（老服务端、网页端路径都还是明文）。
     * 注意不能依赖 `contentLength`：压缩后长度是压缩体长度，文本长度只能读出来才知道。
     */
    private fun readMaybeGzip(conn: HttpURLConnection, stream: java.io.InputStream?): String {
        if (stream == null) return ""
        val enc = conn.getHeaderField("Content-Encoding").orEmpty().lowercase()
        if (enc.contains("gzip")) {
            return java.util.zip.GZIPInputStream(stream).bufferedReader(Charsets.UTF_8).use { it.readText() }
                .also { text -> android.util.Log.i("PjApi", "gzip 响应解压完成：${text.length} 字符") }
        }
        return stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
    }

    private fun callRaw(
        method: String,
        urlStr: String,
        body: String?,
        token: String?,
        readTimeoutMs: Int = 15_000,
        /** 上传时直接给字节（multipart），与 body 二选一 */
        rawBody: ByteArray? = null,
        contentType: String? = null,
        /** 签名串里的摘要：上传是 `multipart:<len>:<sha>`，其它情况按请求体字节算 */
        fileDigest: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        /** 写请求体时的进度（已写字节 / 总字节），只有大文件上传才用得上 */
        onWriteProgress: ((Long, Long) -> Unit)? = null,
        /** 第 156 轮：流式请求体（大文件 multipart）。与 rawBody 二选一，签名摘要仍走 fileDigest */
        streamBody: StreamingBody? = null,
    ): JSONObject {
        val attempts = attemptUrls(urlStr, token)
        var lastIo: java.io.IOException? = null
        // 第 387 轮：最后一次尝试到底有没有握上手（超时文案靠它分「没网」与「没回包」）
        var lastConnected = false
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            // 第 256 轮：**签名/时钟 401 在同一条线路上重试一次**。
            // 以前只有 `SyncEngine` 的重试环会重试，REST（比如新加的产检结果 PUT）撞上
            // 「设备时间偏了」就直接把错误抛到界面：用户看到「签名校验失败」，得手动再点一次才好。
            // `callOnce` 在读响应码之后已经调过 `notifyServerDate`（Date 头 → ServerClock），
            // 而签名 ts 是每次请求现算（`companion.tsAdjust`），所以**原地重试**这一次就带上了新偏差。
            var sigRetried = false
            retry@ while (true) {
                lastConnected = false
                try {
                    val obj = callOnce(
                        method, attempt, body, token, readTimeoutMs, rawBody, contentType, fileDigest, extraHeaders,
                        // 还有备选线路时，第一条的建连只等 3 秒：在外面时局域网那条永远连不上，
                        // 用默认 8 秒会让每次同步都白等
                        connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                        onWriteProgress = onWriteProgress,
                        streamBody = streamBody,
                        onConnected = { lastConnected = true },
                    )
                    Endpoints.markSuccess(prefs, attempt)
                    return obj
                } catch (e: java.io.IOException) {
                    lastIo = e
                    val base = attempt.substringBefore(apiPrefix)
                    // 只让"这一条地址"冷却：同一次同步里也许另一条局域网地址是通的
                    Endpoints.markUnreachable(base)
                    android.util.Log.i(
                        "PjApi",
                        "线路失败 ${Endpoints.describe(prefs, base)} $base · ${e.javaClass.simpleName}: ${e.message}" +
                            if (hasNext) "，换下一条" else "",
                    )
                    break@retry
                } catch (e: ApiException) {
                    // 已经连上 NAS 但服务端回了错（HTTP 5xx / code != 0）：把**原始**状态码与 retryable 原样抛出去。
                    // 以前这里被下面的 `catch (Exception)` 重新包成 ApiException(httpCode=0)，502/504 的
                    // 「服务端暂时不行」语义就丢了 —— 界面只能按"没网"处理，第 85 轮真跑 502 才暴露。
                    //
                    // 第 256 轮：签名族 401（`sigFail`）先重试一次，别的 401（令牌族）照旧直抛。
                    // `streamBody` 是单次可读的流（分块上传），不能重放，只给普通请求开这条路。
                    if (e.sigFail && !sigRetried && streamBody == null) {
                        sigRetried = true
                        // 第 417 轮（L-719）：同一批并发请求会各吃一发签名 401。
                        // 冷启时至少有四路同时在飞（`sync/pull` / `dashboard` / `dose-today` /
                        // `custom-record-types`），它们都用**校准前**那个 ts 发的签名：等回包时
                        // 第一发已经把 `ServerClock` 校正了，但剩下几发照样 401 —— 每条都记一次
                        // `fail:sign`，一次 2 小时的时钟错在设置页变成「签名被拒 4 次」。
                        // R416 实测：`07:45:07.039` 校准成功后，`09.413/09.537/09.567` 又打三条
                        // 「已按 Date 头校准并原地重试（累计 14/15/16 次）」。
                        // 判据只看时间：上一发签名 401 处理后 5 秒内的，一律算同一批 ——
                        // 校准已经做过，这一发只是**旧 ts 的回声**，不再计数（仍原地重试一次）。
                        // 5 秒外才是新事件（时钟不会 5 秒里飘两次），照旧计数。
                        val nowMs = System.currentTimeMillis()
                        val sincePrev = lastSigFailAtMs.let { if (it == 0L) -1L else nowMs - it }
                        val sameBatch = sincePrev in 0L..SIG_BATCH_WINDOW_MS
                        if (sameBatch) {
                            android.util.Log.i(
                                "PjApi",
                                "签名被拒（${e.message}）· 同一批（距上一发 ${sincePrev}ms，用旧 ts 发的并发请求），" +
                                    "不重复计数，原地重试一次",
                            )
                        } else {
                            lastSigFailAtMs = nowMs
                            android.util.Log.i("PjApi", "签名被拒（${e.message}），已按响应 Date 校准，原地重试一次")
                            // 第 374 轮：把「签名 401 已经发生过一次」告诉上层，诊断卡才看得见
                            runCatching { onSigRetry?.invoke() }
                        }
                        continue@retry
                    }
                    throw e
                } catch (e: Exception) {
                    // 其它异常（编解码等）没什么可切换的，原样报出去
                    android.util.Log.i("PjApi", "请求异常 $method ${e.javaClass.name}: ${e.message}", e)
                    throw ApiException(e.message ?: "网络请求失败")
                }
            }
        }
        throw mapIoError(lastIo, lastConnected)
    }

    /** 单条线路的一次完整请求（不换线路、不改全局状态） */
    private fun callOnce(
        method: String,
        urlStr: String,
        body: String?,
        token: String?,
        readTimeoutMs: Int,
        rawBody: ByteArray?,
        contentType: String?,
        fileDigest: String?,
        extraHeaders: Map<String, String>,
        connectTimeoutMs: Int = 8_000,
        /** 写请求体进度（已写 / 总字节）；大文件上传时网页端有百分比进度条，这里同步报 */
        onWriteProgress: ((Long, Long) -> Unit)? = null,
        /** 第 156 轮：流式请求体。给了它就忽略 rawBody，按 `streamBody.length` 定长写 */
        streamBody: StreamingBody? = null,
        /**
         * 第 387 轮：建连成功那一刻的回调（只报一次）。
         * 用它把「连不上」和「连上了但没回包」分开 —— 见 [mapIoError] 的超时文案。
         */
        onConnected: (() -> Unit)? = null,
    ): JSONObject {
        var conn: HttpURLConnection? = null
        val startedAt = System.currentTimeMillis()
        try {
            val target = URL(urlStr)
            conn = openTarget(target)
            val bodyBytes = rawBody ?: body?.toByteArray(Charsets.UTF_8)
            // 第 387 轮：请求体从 apply 块里搬出来，先显式建连再写。
            // HttpURLConnection 平时是「写第一段字节时顺手建连」，于是读超时和建连超时抛的是同一种
            // SocketTimeoutException，界面只能说「两个网都没连上」——挂起桩真跑时这句话是错的
            // （TCP 明明握上手了，是 NAS 没回）。显式 connect() 之后，这一步之后的超时就是读超时。
            conn.apply {
                requestMethod = method
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "application/json")
                // 第 258 轮（跟上游 e6fdce0 / P3-122）：设备端口已支持 API 响应 gzip，
                // 这里不再锁 `identity` —— sync/pull 这类 JSON 真机实测能省 83%。
                // 解压逻辑在下面按 `Content-Encoding` 判断；文件/二进制那 3 处仍然 identity。
                setRequestProperty("Accept-Encoding", "gzip")
                if (!token.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $token")
                }
                for ((k, v) in extraHeaders) setRequestProperty(k, v)
                // 设备端口是明文 HTTP：令牌之外还要一份 HMAC 才算「这条请求真没被改过」。
                // 配对本身没有 sign_key，所以只有拿到令牌之后才签（服务端也只免这一条）。
                val signKey = prefs.signKey
                if (!token.isNullOrBlank() && !signKey.isNullOrBlank()) {
                    val digest = fileDigest ?: sha256Hex(bodyBytes ?: ByteArray(0))
                    signRequest(this, method, target, digest, signKey)
                }
                if (streamBody != null) {
                    // 流式：先把长度钉死（签名里的 Content-Length 必须就是实际发的那个数），
                    // 再由调用方一段段写进来 —— 堆里只有它自己的 64KB 缓冲
                    doOutput = true
                    setRequestProperty("Content-Type", contentType ?: "application/octet-stream")
                    setFixedLengthStreamingMode(streamBody.length)
                } else if (bodyBytes != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", contentType ?: "application/json; charset=utf-8")
                    // 定长模式：签名里的 Content-Length 必须就是实际发出去的那个数，
                    // 用 chunked 会让服务端算出来的摘要对不上（表现为 401「签名不正确」）。
                    setFixedLengthStreamingMode(bodyBytes.size)
                }
            }

            // 建连单独一段：连不上会在这里抛（ConnectException / 建连超时），
            // 之后再出现 SocketTimeoutException 就只能是「连上了、NAS 不回包」。
            conn!!.connect()
            runCatching { onConnected?.invoke() }

            if (streamBody != null) {
                conn!!.outputStream.use { os ->
                    streamBody.write(os)
                    os.flush()
                }
            } else if (bodyBytes != null) {
                val c = conn!!
                if (onWriteProgress == null) {
                    c.outputStream.use { it.write(bodyBytes) }
                } else {
                    // 分块写 + 每块报一次进度：定长模式下 Content-Length 不变，
                    // 签名里的 `multipart:<len>:<sha>` 仍然对得上（只是多报几个数）
                    val total = bodyBytes.size.toLong()
                    c.outputStream.use { os ->
                        var off = 0
                        val chunk = 64 * 1024
                        while (off < bodyBytes.size) {
                            val len = minOf(chunk, bodyBytes.size - off)
                            os.write(bodyBytes, off, len)
                            os.flush()
                            off += len
                            onWriteProgress.invoke(off.toLong(), total)
                        }
                    }
                }
            }

            val status = conn.responseCode
            // 第 245 轮：每个响应都带 `Date` 头（Node http 自动加），拿它校准「设备墙钟 → NAS 墙钟」。
            // 为什么用头而不是 body：401「请求时间偏差过大」这一趟的 body 里没有任何可用时间，
            // 而恰恰是这一趟最需要校准 —— 校完再重试，签名就新了（§3 时钟口径）。
            notifyServerDate(conn)
            // 429 限流退避时长：先看标准 Retry-After 头（服务端设备通道同时在 body 里给了 retry_after_s）
            val retryAfterHeader = conn.getHeaderField("Retry-After")?.trim()?.toIntOrNull() ?: 0
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = readMaybeGzip(conn, stream)

            val obj = try {
                JSONObject(text)
            } catch (e: Exception) {
                throw ApiException(
                    when {
                        status == 401 -> "设备令牌无效或已被撤销，请重新配对"
                        status == 403 -> "NAS 拒绝了这次访问（来源不在内网/组网范围内）"
                        status in 200..299 -> "服务器返回的内容不是 JSON，确认地址是否指向设备端口 7801"
                        else -> "HTTP $status"
                    },
                    status,
                    false,
                    retryAfterHeader,
                )
            }

            val retryAfterBody = obj.optJSONObject("data")?.optInt("retry_after_s", 0) ?: 0
            val retryAfterSec = maxOf(retryAfterHeader, retryAfterBody)
            if (status !in 200..299) {
                val msg = obj.optString("message").ifBlank { "HTTP $status" }
                throw ApiException(
                    msg,
                    status,
                    // 5xx 一律按「暂时的」处理：反代/组网页抖动时重试就好了
                    status >= 500 || obj.optBoolean("retryable", false),
                    retryAfterSec,
                    // 分块上传靠这个拿「服务端已收到多少字节」（409 + data.offset）
                    obj.optJSONObject("data"),
                    // 第 245 轮：401 再分一族 —— 签名/时钟错不等于令牌失效
                    sigFail = status == 401 && isSignatureProblem(msg),
                )
            }
            if (System.currentTimeMillis() - startedAt > 1_000) {
                android.util.Log.i(
                    "PjApi",
                    "线路慢 ${Endpoints.describe(prefs, urlStr.substringBefore(apiPrefix))} " +
                        "${System.currentTimeMillis() - startedAt}ms",
                )
            }
            return obj
        } finally {
            conn?.disconnect()
        }
    }

    /**
     * 只测「这条地址现在通不通」，用于设置页的「测试线路」。
     * 成功也会返回耗时，但**不会**改动当前线路（测一下不该改变实际走向）。
     */
    fun testBase(base: String): Result<Long> = runCatching {
        val startedAt = System.currentTimeMillis()
        try {
            callOnce(
                "GET", base.trimEnd('/') + apiPrefix + "/sync/state", null, requireToken(), 5_000,
                null, null, null, emptyMap(), connectTimeoutMs = 3_000,
            )
        } catch (e: java.io.IOException) {
            // 设置页一行放不下整车文案，这里只给「为什么不通」的短标签
            val pinErr = NasTls.tlsCause(e)
            throw ApiException(
                when {
                    pinErr != null -> if (pinErr.message.orEmpty().contains("过期")) "证书过期" else "证书不匹配"
                    e is javax.net.ssl.SSLException -> "HTTPS 握手失败"
                    e is java.net.SocketTimeoutException -> "超时"
                    e is java.net.ConnectException -> "连不上"
                    e is java.net.UnknownHostException -> "地址解析失败"
                    else -> "网络错误"
                }
            )
        }
        System.currentTimeMillis() - startedAt
    }

    /**
     * 第 387 轮：`connected` = 这次失败发生前 TCP 已经握上手（[callOnce] 的显式 connect 之后）。
     * 同样是 SocketTimeoutException，两件事的处置完全不同：
     *   · 没握上手 → 手机没网 / 地址不通 / NAS 关机：**换网或开 NAS**；
     *   · 握上手了不回包 → NAS 进程卡住、磁盘忙、在重启：**等一会儿再试，别去折腾网络**。
     * 以前一律说「局域网和组网都没连上」，挂起桩真跑时这句是假话，用户会去乱改网络设置。
     */
    private fun mapIoError(e: java.io.IOException?, connected: Boolean = false): ApiException {
        // HTTPS 证书类问题（指纹变了 / 过期）：不是「没网」，等和重试都不会好，得让用户看到证书那一句
        NasTls.tlsCause(e)?.let { pin ->
            return ApiException(pin.message ?: "NAS 的 HTTPS 证书校验没通过", tlsFail = true)
        }
        if (e is javax.net.ssl.SSLException) {
            return ApiException(
                "HTTPS 握手失败：${e.message ?: "证书不被信任"} —— 确认 NAS 的证书地址与端口，或到设置页清除证书信任后重新配对",
                tlsFail = true,
            )
        }
        return when (e) {
            is java.net.SocketTimeoutException ->
                if (connected) {
                    ApiException("NAS 连上了但一直没回包（服务卡住、磁盘忙或在重启）—— 数据没丢，过一会儿再试，别改网络设置")
                } else {
                    ApiException("连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络或组网已连上")
                }
            is java.net.UnknownHostException -> ApiException("找不到服务器：地址填错了？")
            is java.net.ConnectException ->
                // 第 454 轮（L-768）：原来这句尾巴是「确认端口（7801）和网页端手机客户端通道」——
                // 端口号是开发视角、用户无从「确认」，而且它会把 `failHintOf` 的分档句顶掉（R452 飞行档实测）。
                // 现在只陈述事实与两种可能，不指挥用户做做不到的事；端口/通道这类排查留给设置页的线路卡。
                ApiException("连不上 NAS：局域网和组网两条路都不通（手机没网，或 NAS 不在线）")
            null -> ApiException("网络请求失败")
            // 握上手又断了（对端 RST / 读到一半 EOF）：也是 NAS 这边的事，不该说成「没网」
            else ->
                if (connected) {
                    ApiException("NAS 连上了但连接中途断了（${e.message ?: e.javaClass.simpleName}）—— 数据没丢，稍后再试")
                } else {
                    ApiException(e.message ?: "网络请求失败")
                }
        }
    }

    /**
     * 第 245 轮：把响应 `Date` 头交给 App 侧（[onServerDate]），失败不抛 —— 校不准不该影响这次请求。
     * 只在响应码已拿到（此时头一定已解析）之后调用。
     */
    private fun notifyServerDate(conn: java.net.HttpURLConnection) {
        val cb = onServerDate ?: return
        val raw = runCatching { conn.getHeaderField("Date") }.getOrNull() ?: return
        val ms = parseHttpDate(raw) ?: return
        runCatching { cb(ms) }
    }

    /**
     * `Date` 头是 RFC 7231 的 IMF-fixdate：`Tue, 23 Dec 2026 03:44:05 GMT`。
     * 用 `Locale.US` 固定英文星期/月份，否则某些系统区域会解析失败（德语环境里 "Dez" 不是 "Dec"）。
     */
    private fun parseHttpDate(raw: String): Long? = runCatching {
        val fmt = java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", java.util.Locale.US)
        fmt.timeZone = java.util.TimeZone.getTimeZone("GMT")
        fmt.isLenient = false
        fmt.parse(raw.trim())?.time
    }.getOrNull()

    /**
     * 401 里哪一族是「签名/时钟」问题（见 [ApiException.sigFail]）。
     * 服务端 `services/device-sign.js` 的 401 文案是这些；令牌族是「凭据过旧 / 令牌无效 / 已被撤销」。
     */
    private fun isSignatureProblem(message: String): Boolean {
        val m = message.trim()
        if (m.contains("令牌") || m.contains("凭据") || m.contains("撤销") || m.contains("配对")) return false
        return m.contains("签名") || m.contains("时间偏差") || m.contains("Unix 秒") ||
            m.contains("重放") || m.contains("Nonce", ignoreCase = true) ||
            m.contains("X-PJ-File-Sha256")
    }

    companion object {
        /**
         * 小于这个体积不用分块：块是 4MB 的，一两次 PUT 的往返开销比省下的重传更多。
         * 1MB 以上的图/视频才值得走 init + complete 这套。
         */
        private const val CHUNKED_MIN_BYTES = 1024 * 1024

        /**
         * 复刻服务端 `services/device-sign.js` 的签名串：
         *   `${ts}\n${nonce}\n${METHOD}\n${pathWithQuery}\n${bodyDigest}`
         * · ts     Unix 秒（服务端容差 ±300s，手机时钟不准会被拒，文案会提示对时）
         * · nonce  随机串（服务端要求 ≥16 字符，同一 nonce 10 分钟内只能用一次）
         * · path   含 `/api/v1` 前缀与查询串 —— 用 URL 自己的 path+query，别拿路径参数拼
         * · digest sha256(请求体原始字节) 的小写 hex；无请求体就是空串的 sha256
         */
        /**
         * 签名 ts 的「设备时间 → NAS 墙钟」修正（第 245 轮）。
         *
         * 服务端只容忍 ±5 分钟，而 `X-PJ-Ts` 以前直接用设备时间：用户手改过时间、
         * 很久没联网对时、机器从快照恢复，都会一路 401。App 本来就知道 NAS 时间
         * （`ServerClock` 的偏移），签名就该按 NAS 墙钟算 —— 设备时间不准不再等于同步不了。
         * 偏移还没校准时是 0（等于原来行为），第一次 401 会带来 `Date` 头，校准后重试即自愈。
         */
        @Volatile
        private var tsAdjust: () -> Long = { 0L }

        fun setTsAdjustMs(f: () -> Long) {
            tsAdjust = f
        }

        /**
         * 第 417 轮（L-719）：上一发「签名 401」被处理掉的时刻（ms）。0 = 从没有过。
         *
         * 只用来判「这是不是同一批并发请求的回声」：冷启那几路请求都带着校准前的 ts 发出去，
         * 第一发回来把时钟校正之后，剩下几发的 401 会陆续到达（R416 实测第一发与后三发相隔 2.4 秒）。
         * 窗口内的 401 不记 `fail:sign`，避免一次时钟错被记成 N 次。
         */
        @Volatile
        private var lastSigFailAtMs = 0L

        /** 同一批的判定窗口：5 秒。时钟不会在 5 秒里飘两次，超窗口就是新的签名 401 事件。 */
        private const val SIG_BATCH_WINDOW_MS = 5_000L

        private fun signRequest(
            conn: HttpURLConnection,
            method: String,
            target: URL,
            bodyDigest: String,
            key: String,
        ) {
            val ts = ((System.currentTimeMillis() + tsAdjust()) / 1000).toString()
            val nonce = UUID.randomUUID().toString().replace("-", "")
            val pathWithQuery = target.path + (target.query?.let { "?$it" } ?: "")
            val canonical = "$ts\n$nonce\n${method.uppercase()}\n$pathWithQuery\n$bodyDigest"
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(key.toByteArray(Charsets.UTF_8), "HmacSHA256"))
            val sign = mac.doFinal(canonical.toByteArray(Charsets.UTF_8))
                .joinToString("") { String.format("%02x", it) }
            conn.setRequestProperty("X-PJ-Ts", ts)
            conn.setRequestProperty("X-PJ-Nonce", nonce)
            conn.setRequestProperty("X-PJ-Sign", sign)
        }

        private fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { String.format("%02x", it) }

        /** 第 156 轮：文件不进内存算 sha256（`X-PJ-File-Sha256` 与服务端落盘复核用的是同一个值） */
        private fun sha256Hex(source: UploadSource): String {
            val md = MessageDigest.getInstance("SHA-256")
            source.open().use { ins ->
                val buf = ByteArray(8 * 1024)
                while (true) {
                    val n = ins.read(buf)
                    if (n < 0) break
                    md.update(buf, 0, n)
                }
            }
            return md.digest().joinToString("") { String.format("%02x", it) }
        }

        /**
         * 文件名要进 multipart 头的 `filename="..."`：非 ASCII、引号、换行都会破坏头部语法
         * （服务端只拿它取扩展名，落盘名是它自己生成的）。所以统一压成 ASCII 安全名，
         * 扩展名保留 —— 扩展名不对，服务端会按"不支持的文件类型"拒掉。
         */
        private fun safeFileName(name: String): String {
            val clean = name.replace("\\", "/").substringAfterLast('/')
            val ext = clean.substringAfterLast('.', "").lowercase().filter { it.isLetterOrDigit() }
            val base = clean.substringBeforeLast('.', "photo")
                .map { if (it.code in 32..126 && it != '"' && it != '\\') it else '_' }
                .joinToString("")
                .ifBlank { "photo" }
            return if (ext.isBlank()) base else "$base.$ext"
        }

        /** 允许直接粘贴 `192.168.1.5:7801`、`http://…/api/v1` 等写法 */
        fun normalizeBase(input: String): String {
            // 中文输入法会把 "." 打成 "。"、把 ":" 打成 "："，全角数字也很常见。
            // 用户照着 NAS 上的地址敲，一个字打错就变成"连不上"，而界面上看起来一模一样 ——
            // 这是最没必要让人踩的坑，所以在这里统一折成半角（真机复现过：`192。168。1。9：7801`）。
            var s = halfWidth(input).trim()
            if (s.isEmpty()) return s
            // 手机键盘容易带进来的零宽字符 / 空格
            s = s.replace("\u200B", "").replace("\u00A0", "").replace(" ", "")
            if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://$s"
            s = s.trimEnd('/')
            if (s.endsWith("/api/v1")) s = s.removeSuffix("/api/v1").trimEnd('/')
            // 没写端口时补设备端口，避免落到 80 端口拿到网页界面
            val schemeEnd = s.indexOf("://") + 3
            val rest = s.substring(schemeEnd)
            if (!rest.contains(':') && !rest.contains('/')) s = "$s:7801"
            // 到这里必须是「协议 + 主机 + 端口」这一个形状。粘错了（两个地址粘在一起、
            // 少了端口、带了路径）就在这里拦下给人一句人话，别让 NumberFormatException
            // 冒到界面上 —— 真机上见过用户被 "For input string: \"7801http:\"" 挡在门外。
            val m = Regex("^(https?)://([A-Za-z0-9._-]+)(?::(\\d{1,5}))?$").find(s)
                ?: throw ApiException("NAS 地址看起来不对，只要填 `192.168.1.190:7801` 这样的一个地址")
            val port = m.groupValues[3].ifBlank { "7801" }.toIntOrNull()
            if (port == null || port !in 1..65535) {
                throw ApiException("端口不对：设备端口默认是 7801，填 `192.168.1.190:7801` 这样")
            }
            return "${m.groupValues[1]}://${m.groupValues[2]}:$port"
        }

        /**
         * 全角 → 半角。
         * 只折 ASCII 区间（U+FF01–U+FF5E）与全角空格，中文本身不动 —— 地址里也不该有中文。
         * 顺带把中文句号 `。`(U+3002) 当 "."、全角冒号已在上面的区间里。
         */
        fun halfWidth(input: String): String {
            val sb = StringBuilder(input.length)
            for (ch in input) {
                when {
                    ch == '\u3000' -> sb.append(' ')
                    ch == '\u3002' -> sb.append('.')
                    ch.code in 0xFF01..0xFF5E -> sb.append((ch.code - 0xFEE0).toChar())
                    else -> sb.append(ch)
                }
            }
            return sb.toString()
        }
    }
}
