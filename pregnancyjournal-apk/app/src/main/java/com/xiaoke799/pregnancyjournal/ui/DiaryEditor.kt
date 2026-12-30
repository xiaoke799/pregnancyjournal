package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.LocalCrypto
import com.xiaoke799.pregnancyjournal.data.PENDING_IMAGE_SCHEME
import com.xiaoke799.pregnancyjournal.data.PendingDiaryImages
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.isRetryableTransport
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * 写 / 编辑日记（对齐 `DiaryView.vue` 的「写日记」弹窗）。
 *
 * 【与网页端一致的部分】日期、标题（上限 80，带计数）、心情（😢😔😐😊😄，默认「一般」）、
 * 内容非空校验（有文字或图片都算）、未保存时的「放弃这篇日记？」确认、保存后清筛选。
 *
 * 【内容编辑的取舍】Compose 没有 TipTap 那样的一体化富文本编辑器，这里用「块编辑器」：
 * 一段一个输入框，工具栏改当前块的类型（正文 / H2 / H3 / 无序 / 有序），
 * B / I 作用于选区；回车自动分段；插图走服务端 `POST /daily-records/diary-image`，
 * 正文里存 `/api/v1/daily-records/diary/<file>`（同步服务端只认这一种 URL）。
 * 保存时序列化回网页端同一套 HTML —— 排版与插图不会再被手机编辑吃掉。
 */
private data class EditBlock(
    val key: Long,
    val kind: DKind,
    val tf: TextFieldValue,
    val src: String? = null,
)

/**
 * 新建日记的草稿键（第 271 轮）。只给「写日记」用，编辑已有日记不落草稿 ——
 * 原文本来就在本地库里，草稿只会多一份要维护的副本。
 */
private const val DIARY_DRAFT_META = "diary_draft_v1"

@Composable
fun DiaryEditScreen(app: AppContainer, id: String?, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val version by app.store.changes.collectAsStateWithLifecycle()
    val existing = remember(id, version) { id?.let { app.repo.diary(it) } }

    var dateStr by remember(id) { mutableStateOf(existing?.data?.str("entry_date") ?: Dates.todayStr()) }
    var title by remember(id) { mutableStateOf(existing?.data?.str("title") ?: "") }
    var mood by remember(id) { mutableStateOf(existing?.data?.intOrNull("mood") ?: 3) }
    val seq = remember(id) { java.util.concurrent.atomic.AtomicLong(0) }
    // 编辑态只给链接上色（不加下划线：下划线在这套「段 + 4 个布尔」的模型里就是 `<u>` 标记，
    // 拿它做链接样式会被 runsOf() 读成用户真加了下划线，回写时凭空多出一堆 <u>）
    val linkColor = MaterialTheme.colorScheme.primary
    var blocks by remember(id) {
        mutableStateOf(
            parseDiaryHtml(existing?.data?.str("content"))
                .ifEmpty { listOf(DBlock(DKind.P)) }
                .map { EditBlock(seq.incrementAndGet(), it.kind, TextFieldValue(it.annotated(SpanStyle(color = linkColor))), it.src) },
        )
    }
    var nextKey by remember(id) { mutableStateOf(seq.get() + 1) }
    var focusTarget by remember { mutableStateOf<Long?>(null) }
    var focusedKey by remember { mutableStateOf<Long?>(null) }
    var uploading by remember { mutableStateOf(false) }
    var confirmDiscard by remember { mutableStateOf(false) }
    var datePick by remember { mutableStateOf(false) }
    val focusers = remember { mutableStateMapOf<Long, FocusRequester>() }
    val scope = rememberCoroutineScope()
    // 本次编辑里入队（断网插图）的队列 id：正文没保存就走了 / 用户把占位块删了，都要把字节丢掉，
    // 否则 files/pending-diary-images 会留下永远回填不了的孤儿文件（第 80 轮）
    val sessionPending = remember(id) { LinkedHashSet<String>() }
    // 从已保存正文里带来的占位块被删：等这次修改真的保存了再丢字节（用户若点「继续写」/取消，图还得留着）
    val savedPlaceholderDrops = remember(id) { LinkedHashSet<String>() }

    // ── 第 271 轮：新建日记的草稿落 meta。正文属敏感字段，落盘前用 LocalCrypto 封成密文
    //    （AAD 绑 meta|diary_draft_v1|payload），杀进程 / 被系统回收后回来，字还在。
    //    §5「会话草稿 meta 机制扩展到所有页面」：宫缩 / 胎动是「会话」，日记是「未保存的正文」，
    //    两种都算「用户已经写出来但还没提交的东西」，都不许只活在内存里。
    var draftBanner by remember(id) { mutableStateOf<String?>(null) }
    val draftAad = "meta|$DIARY_DRAFT_META|payload"
    if (id == null) {
        remember(id) {
            val raw = app.store.meta(DIARY_DRAFT_META)
            if (raw.isNullOrBlank()) return@remember Unit
            val plain = LocalCrypto.open(draftAad, raw)
            if (plain == null) {
                // 解不开就清掉并留日志：宁可让用户重写，也不把半截乱码填进正文
                app.store.setMeta(DIARY_DRAFT_META, null)
                android.util.Log.w("PjDiary", "草稿密文解不开（换了密钥或写坏了），已清掉")
                return@remember Unit
            }
            runCatching {
                val o = org.json.JSONObject(plain)
                val h = o.optString("h")
                if (h.isBlank()) return@runCatching
                val d = o.optString("d").takeIf { it.length == 10 }
                title = o.optString("t")
                mood = o.optInt("m", 3).takeIf { it in 1..5 } ?: 3
                if (d != null) dateStr = d
                blocks = parseDiaryHtml(h)
                    .ifEmpty { listOf(DBlock(DKind.P)) }
                    .map {
                        EditBlock(
                            seq.incrementAndGet(),
                            it.kind,
                            TextFieldValue(it.annotated(SpanStyle(color = linkColor))),
                            it.src,
                        )
                    }
                nextKey = seq.get() + 1
                draftBanner = o.optString("at").takeIf { it.isNotBlank() && it != "null" }
            }.onFailure {
                android.util.Log.w("PjDiary", "草稿内容读不懂，跳过恢复：${it.message}")
            }
        }
    }

    fun dropQueued(id: String) {
        sessionPending.remove(id)
        PendingDiaryImages.discard(ctx, id)
        app.pendingDiaryImageChanges.value += 1
    }

    /** 不保存就离开：本次入队的图都作废（已保存的占位不算，走 save() 时已清空 sessionPending）。 */
    fun discardSessionPending() {
        // 取消/放弃：正文里带来的占位块即使被删，也不能把队列字节丢掉（这次修改没保存）
        savedPlaceholderDrops.clear()
        if (sessionPending.isEmpty()) return
        for (qid in sessionPending.toList()) {
            PendingDiaryImages.discard(ctx, qid)
        }
        sessionPending.clear()
        app.pendingDiaryImageChanges.value += 1
    }

    fun bumpKey(): Long {
        val k = nextKey
        nextKey += 1
        return k
    }

    val initialSnapshot = remember(id) { snapshotOf(dateStr, title, blocks) }

    fun textHasBody(): Boolean = blocks.any { b ->
        b.kind == DKind.IMG || b.tf.text.isNotBlank()
    }

    /** 停下敲键盘 700ms 就封一份草稿到 meta（空正文不留草稿；编辑已有日记不落草稿）。 */
    LaunchedEffect(id, dateStr, title, mood, blocks) {
        if (id != null) return@LaunchedEffect
        if (!textHasBody()) {
            app.store.setMeta(DIARY_DRAFT_META, null)
            return@LaunchedEffect
        }
        delay(700)
        val html = htmlOf(blocks.filter { it.kind == DKind.IMG || it.tf.text.isNotBlank() })
        val payload = org.json.JSONObject()
            .put("d", dateStr)
            .put("t", title)
            .put("m", mood)
            .put("h", html)
            // 时间戳按 NAS 口径（设备 + 已校准偏移）：设备时钟是 UTC 时，直写 System.currentTimeMillis()
            // 会让提示条显示「20:19」而手机上明明是 04:19（第 271 轮真跑撞到）
            .put("at", ServerClock.hms(app.store, System.currentTimeMillis()))
            .toString()
        withContext(Dispatchers.IO) {
            LocalCrypto.seal(draftAad, payload)?.let { app.store.setMeta(DIARY_DRAFT_META, it) }
        }
    }

    fun save() {
        if (uploading) {
            Toast.makeText(ctx, "图片还在上传，等插入完成再保存", Toast.LENGTH_SHORT).show()
            return
        }
        if (!textHasBody()) {
            Toast.makeText(ctx, "写点内容，或者插入一张图片", Toast.LENGTH_SHORT).show()
            return
        }
        val clean = blocks.filter { it.kind == DKind.IMG || it.tf.text.isNotBlank() }
        val html = htmlOf(clean)
        // image_urls 只放**服务端真地址**：同步 push 会校验这一列（「非本应用上传的地址」直接拒），
        // 占位 `pj-pending://` 只留给正文渲染，补传成功后再由 replaceDiaryImagePlaceholder 补进这一列
        val urls = imageSrcsOf(clean.map { it.toDBlock() })
            .filterNot { it.startsWith(PENDING_IMAGE_SCHEME) }
        if (html.length > 1_000_000) {
            Toast.makeText(ctx, "日记正文过长（上限 1MB，约 50 万字）", Toast.LENGTH_LONG).show()
            return
        }
        runCatching {
            app.repo.saveDiary(
                id = id,
                entryDate = dateStr,
                title = title.trim(),
                content = html,
                mood = mood.takeIf { it in 1..5 },
                gestationalWeek = weeksAt(app, dateStr),
                imageUrls = urls,
            )
        }.onSuccess {
            // 已落库：草稿使命完成，立刻清掉（否则下次「写日记」会恢复出一篇已经存过的旧文）
            if (id == null) app.store.setMeta(DIARY_DRAFT_META, null)
            val queuedImgs = clean.count { it.kind == DKind.IMG && (it.src ?: "").startsWith(PENDING_IMAGE_SCHEME) }
            // 已保存：占位进了正文，队列里的字节要留着等补传
            sessionPending.clear()
            // 这次保存把正文里的旧占位删掉了：对应队列字节也不必再等补传
            for (qid in savedPlaceholderDrops) {
                PendingDiaryImages.discard(ctx, qid)
            }
            if (savedPlaceholderDrops.isNotEmpty()) app.pendingDiaryImageChanges.value += 1
            savedPlaceholderDrops.clear()
            val base = if (id == null) "日记已保存，正在同步" else "日记已更新，正在同步"
            Toast.makeText(
                ctx,
                if (queuedImgs > 0) "$base（$queuedImgs 张图待联网补传）" else base,
                Toast.LENGTH_SHORT,
            ).show()
            onBack()
        }.onFailure {
            Toast.makeText(ctx, it.message ?: "保存失败，请重试", Toast.LENGTH_LONG).show()
        }
    }

    fun requestBack() {
        if (snapshotOf(dateStr, title, blocks) != initialSnapshot && textHasBody()) {
            confirmDiscard = true
        } else {
            // 没改内容就走（例如只插了图又撤回来）：本次入队的图不用等补传了
            discardSessionPending()
            onBack()
        }
    }

    fun addBlock(afterKey: Long?, kind: DKind = DKind.P) {
        val key = bumpKey()
        val idx = if (afterKey == null) blocks.size else blocks.indexOfFirst { it.key == afterKey } + 1
        blocks = blocks.toMutableList().apply {
            add(idx.coerceIn(0, size), EditBlock(key, kind, TextFieldValue("")))
        }
        focusTarget = key
    }

    fun onBlockChange(key: Long, value: TextFieldValue) {
        // 输入规则：正文段首敲「> 」立刻变引用块 —— 网页端 TipTap 的 blockquote input rule 行为，
        // 手机上敲不出 Shift+> 之外的按钮，靠这条规则才能产出引用（工具栏保持与网页端完全一致，不加按钮）。
        val cur0 = blocks.firstOrNull { it.key == key }
        if (cur0?.kind == DKind.P && value.text.startsWith("> ")) {
            val cut = value.annotatedString.subSequence(2, value.annotatedString.length)
            val sel = (value.selection.start - 2).coerceAtLeast(0)
            blocks = blocks.map {
                if (it.key == key) it.copy(kind = DKind.QUOTE, tf = TextFieldValue(cut, TextRange(sel))) else it
            }
            return
        }
        if (value.text.contains('\n')) {
            val nl = value.text.indexOf('\n')
            val ann = value.annotatedString
            val before = ann.subSequence(0, nl)
            val after = ann.subSequence(nl + 1, ann.length)
            val newKey = bumpKey()
            val current = blocks.firstOrNull { it.key == key }
            blocks = blocks.toMutableList().apply {
                val i = indexOfFirst { it.key == key }
                if (i >= 0) {
                    set(
                        i,
                        (current ?: EditBlock(key, DKind.P, value)).copy(
                            tf = TextFieldValue(before, TextRange(nl, nl)),
                        ),
                    )
                    // 回车后新段落继承当前块的类型（列表里回车 = 下一条，网页端 TipTap 就是这样）
                    add(
                        i + 1,
                        EditBlock(
                            newKey,
                            current?.kind ?: DKind.P,
                            TextFieldValue(after, TextRange(0, 0)),
                        ),
                    )
                }
            }
            focusTarget = newKey
            return
        }
        blocks = blocks.map { if (it.key == key) it.copy(tf = value) else it }
    }

    fun updateFocused(transform: (EditBlock) -> EditBlock) {
        val key = focusedKey ?: return
        blocks = blocks.map { if (it.key == key) transform(it) else it }
    }

    /** 在当前光标块后面插一个图片块；`src` 可能是服务端地址，也可能是断网时的 `pj-pending://` 占位。 */
    fun insertImageBlock(src: String) {
        val key = bumpKey()
        val at = focusedKey?.let { k -> blocks.indexOfFirst { it.key == k } + 1 } ?: blocks.size
        blocks = blocks.toMutableList().apply {
            add(at.coerceIn(0, size), EditBlock(key, DKind.IMG, TextFieldValue(""), src))
        }
    }

    // 判据统一收在 net/ApiClient.kt 的 isRetryableTransport()（第 84 轮）
    fun isNetworkFailure(e: Throwable): Boolean = e.isRetryableTransport()

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            uploading = true
            // 这三个变量要留到 catch 里：断网时靠它们把图原样存进队列
            var mime = "image/jpeg"
            // 第 157 轮：不再 `readBytes()`。字节交给 UploadSource 现读现写，
            // 「读整份 + 拼整份 body + 再拷一份」= 3 倍文件内存，这条路径虽只有 5MB 上限，也统一掉。
            var source: com.xiaoke799.pregnancyjournal.net.UploadSource? = null
            var uploadName = "diary.jpg"
            var displayName = "diary.jpg"
            // 第 257 轮：>5MB 的图不再硬拦，先压到 5MB 以内再传（跟网页端同一口径）
            var shrinkFile: java.io.File? = null
            try {
                val resolver = ctx.contentResolver
                mime = resolver.getType(uri) ?: "image/jpeg"
                val src = withContext(Dispatchers.IO) {
                    // 第 257 轮真跑补修：照片选择器给的 uri 只能稳定开一次流，先问长度再开流的老写法
                    // 在这里会拿到 null（真机日志「读不到这张图片（压缩阶段取不到流）」）。
                    // 现在一次性读成字节（≤200MB 保护线），压缩和上传都用这一份，不再二次 open。
                    val bytes = resolver.openInputStream(uri)?.use { ins ->
                        val out = java.io.ByteArrayOutputStream()
                        val chunk = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            val n = ins.read(chunk)
                            if (n < 0) break
                            total += n
                            if (total > com.xiaoke799.pregnancyjournal.data.ImageShrink.GUARD_BYTES) {
                                throw IllegalStateException("这张图超过 200MB 上限，请先裁剪或换一张")
                            }
                            out.write(chunk, 0, n)
                        }
                        out.toByteArray()
                    } ?: throw IllegalStateException("读不到这张图片")
                    if (bytes.isEmpty()) throw IllegalStateException("读不到这张图片")
                    if (bytes.size.toLong() <= com.xiaoke799.pregnancyjournal.data.ImageShrink.OVER_BYTES) {
                        com.xiaoke799.pregnancyjournal.net.UploadSource(bytes.size.toLong()) {
                            java.io.ByteArrayInputStream(bytes)
                        }
                    } else {
                        // 压缩放在 IO 线程：解码 + 缩放 + 重编码是几百毫秒级的重活，放主线程会卡住整个编辑器
                        val shrunk = com.xiaoke799.pregnancyjournal.data.ImageShrink.shrinkBytes(ctx, bytes, mime)
                        if (shrunk == null) {
                            com.xiaoke799.pregnancyjournal.net.UploadSource(bytes.size.toLong()) {
                                java.io.ByteArrayInputStream(bytes)
                            }
                        } else {
                            shrinkFile = shrunk.file
                            // 压出来的是 JPEG：扩展名和 content-type 都要跟着换，否则会拿
                            // 「.png 名字 + JPEG 字节」去服务端存（浏览器能嗅探，但没必要留这个坑）
                            mime = shrunk.mime
                            com.xiaoke799.pregnancyjournal.net.UploadSource(shrunk.compressedBytes) {
                                java.io.FileInputStream(shrunk.file)
                            }
                        }
                    }
                }
                source = src
                if (src.length > app.prefs.diaryMaxBytes()) {
                    throw IllegalStateException("图片大小不能超过 ${app.prefs.diaryMaxMb}MB")
                }
                // 展示名要问系统要：content:// 的 lastPathSegment 常是 `image:28` 这种内部 id，
                // 队列卡上显示出来没人认得（相册那边第 77 轮踩过同一个坑）
                val picked = runCatching {
                    resolver.query(
                        uri,
                        arrayOf(android.provider.OpenableColumns.DISPLAY_NAME),
                        null, null, null,
                    )?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
                }.getOrNull()
                val name = picked?.takeIf { it.isNotBlank() }
                    ?: (uri.lastPathSegment ?: "diary.jpg").substringAfterLast('/')
                displayName = name
                val ext = when (mime.lowercase()) {
                    "image/png" -> "png"
                    "image/jpeg", "image/jpg" -> "jpg"
                    "image/webp" -> "webp"
                    "image/heic" -> "heic"
                    "image/heif" -> "heif"
                    else -> "jpg"
                }
                uploadName = "${name.substringBeforeLast('.', name)}.$ext"
                val pid = app.repo.pregnancyId()
                val res = withContext(Dispatchers.IO) {
                    // 服务端只认 .jpg/.jpeg/.png/.webp/.heic/.heif，而 photo picker 给的
                    // uri.lastPathSegment 经常是纯数字 id（没有扩展名），必须按 mime 补一个，
                    // 否则会白白吃一个「不支持的图片扩展名」的 200 业务错误。
                    app.api.uploadDiaryImage(uploadName, mime, src, pid)
                }
                val url = res.optString("url")
                if (url.isBlank()) throw IllegalStateException("服务端没有返回图片地址")
                insertImageBlock(url)
                Toast.makeText(ctx, "图片已插入", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                // 第 257 轮真跑踩坑：插图失败只有一条 Toast，logcat 里查不到原因（大图压缩那一步出错时
                // 尤其难受）。这里补一行日志，只记类型和消息，不记地址。
                android.util.Log.w("PjDiary", "插入图片失败：${e::class.java.simpleName}: ${e.message}")
                val src = source
                // 断网（含组网通道没建好）：图先存手机，正文里写 `pj-pending://<id>` 占位，
                // 联网后由 sync.onSynced 自动补传并回填真地址（第 78 轮，与相册/报告同一口径）
                if (src != null && isNetworkFailure(e)) {
                    val queued = PendingDiaryImages.enqueueSource(
                        ctx = ctx,
                        pregnancyId = app.repo.pregnancyId(),
                        fileName = uploadName,
                        displayName = displayName,
                        mime = mime,
                        source = src,
                    )
                    if (queued != null) {
                        sessionPending += queued.id
                        insertImageBlock(PENDING_IMAGE_SCHEME + queued.id)
                        app.pendingDiaryImageChanges.value += 1
                        Toast.makeText(
                            ctx,
                            "网络不通：这张图先存在手机上，联网后自动补传",
                            Toast.LENGTH_LONG,
                        ).show()
                    } else {
                        Toast.makeText(ctx, "图片存不进手机，请重试", Toast.LENGTH_LONG).show()
                    }
                } else {
                    Toast.makeText(ctx, e.message ?: "图片上传失败", Toast.LENGTH_LONG).show()
                }
            } finally {
                uploading = false
                // 压缩临时文件用完即删：入队的那份已经被 PendingDiaryImages 拷进私有目录了
                shrinkFile?.delete()
            }
        }
    }

    LaunchedEffect(focusTarget, blocks.size) {
        val target = focusTarget ?: return@LaunchedEffect
        delay(80)
        focusers[target]?.requestFocus()
        focusTarget = null
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        // 弹窗头（第 202 轮按 430 宽实测 `.n-card-header`：h88 / padding 24 / 标题 18·28.8·600 / ✕ 18×40 br10 靠右）。
        // 原来是「取消 / 居中标题 / 保存」三件套顶栏，与网页端弹窗（标题在头、按钮在底）不是同一套结构。
        Row(
            Modifier
                .fillMaxWidth()
                .height(88.dp)
                .padding(start = 24.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                if (id == null) "写日记" else "编辑日记",
                fontSize = 18.sp,
                lineHeight = 28.8.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            Box(
                Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable { requestBack() },
                contentAlignment = Alignment.Center,
            ) {
                Text("✕", fontSize = 18.sp, color = Pj.c(0xFF666666))
            }
        }

        // 第 271 轮：草稿恢复提示条（只在「新建日记」且从 meta 恢复出正文时出现，保存/放弃后消失）
        draftBanner?.let { at ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .padding(horizontal = 24.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "已恢复 $at 自动存的草稿",
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    color = Pj.c(0xFF5C5275),
                    modifier = Modifier.weight(1f),
                )
                Box(
                    Modifier
                        .height(48.dp)
                        .clickable {
                            app.store.setMeta(DIARY_DRAFT_META, null)
                            draftBanner = null
                            title = ""
                            dateStr = Dates.todayStr()
                            mood = 3
                            blocks = listOf(EditBlock(bumpKey(), DKind.P, TextFieldValue("")))
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Text("丢弃草稿", fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
                }
            }
        }

        Column(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(rememberScrollState())
                // 内容区左右 24（实测 form x=35.8 = 弹窗 11.8 + 24）
                .padding(horizontal = 24.dp)
                .padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(0.dp),
        ) {
            FormLabel("日期")
            Spacer(Modifier.height(6.dp))
            Surface(
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                color = Pj.c(0xFFFFFFFF),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clickable {
                        datePick = true
                    },
            ) {
                // `.diary-date-input { padding:10px 12px; border-radius:8px; font-size:14px }`
                // 但 `global.css` 手机档把 `input{font-size:16px!important}` 顶上去 ⇒ 430 宽实测 48 高、字 16。
                Box(Modifier.fillMaxSize().padding(horizontal = 12.dp), contentAlignment = Alignment.CenterStart) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            fullDateText(dateStr),
                            lineHeight = 25.6.sp, fontSize = 16.sp,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                        )
                        // `<input type="date">` 在 Chrome/Edge 的右侧自带日期图标（点哪都能开日历），
                        // App 用自绘日期框，补同一个图标，别让人以为这块只能看不能点。
                        Text("📅", fontSize = 16.sp)
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
            FormLabel("标题（可选）")
            Spacer(Modifier.height(6.dp))
            // 网页端是 `n-input`（默认档高 34px、圆角 3px、字号 14，`show-count` 的「0/80」在框内右侧）。
            // 原来用 OutlinedTextField：56dp 高、计数在标签行上，跟日期框一对比就明显不是同一套控件。
            // 430 宽实测：`n-input` **40 高 / br8 / 底 #FFFAFD**，框内文字被手机档媒体查询顶到 **16**，
            // 计数「0/80」14（`.n-input__suffix`）。之前按桌面档画成 34 高 / br3，比日期框(48)矮一截，
            // 三个字段看起来不像同一套控件。
            var titleFocused by remember { mutableStateOf(false) }
            Surface(
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(
                    1.dp,
                    if (titleFocused) MaterialTheme.colorScheme.primary
                    else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                ),
                color = Pj.c(0xFFFFFAFD),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    Modifier.fillMaxWidth().height(40.dp).padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f)) {
                        if (title.isEmpty()) {
                            Text(
                                "给今天起个标题...",
                                lineHeight = 25.6.sp, fontSize = 16.sp,
                                color = Pj.c(0xFFC2C2C2),
                            )
                        }
                        BasicTextField(
                            value = title,
                            onValueChange = { if (it.length <= 80) title = it },
                            modifier = Modifier
                                .fillMaxWidth()
                                .onFocusChanged { titleFocused = it.isFocused },
                            singleLine = true,
                            textStyle = TextStyle(fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurface),
                            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        )
                    }
                    Text("${title.length}/80", lineHeight = 22.4.sp, fontSize = 14.sp, color = Pj.c(0xFF5C5275))
                }
            }

            Spacer(Modifier.height(16.dp))
            FormLabel("日记内容")
            Spacer(Modifier.height(6.dp))
            EditorToolbar(
                focused = focusedKey?.let { key -> blocks.firstOrNull { it.key == key } },
                uploading = uploading,
                onBold = {
                    val key = focusedKey
                    if (key == null) {
                        Toast.makeText(ctx, "先点一下要加粗的那段文字", Toast.LENGTH_SHORT).show()
                    } else {
                        val b = blocks.firstOrNull { it.key == key }
                        val sel = b?.tf?.selection
                        if (b == null || sel == null || sel.collapsed) {
                            Toast.makeText(ctx, "选中要加粗的文字再点 B", Toast.LENGTH_SHORT).show()
                        } else {
                            val allBold = selectionStyle(b.tf, sel.min, sel.max, bold = true)
                            updateFocused {
                                it.copy(tf = TextFieldValue(applyInlineStyle(it.tf.annotatedString, sel.min, sel.max, bold = !allBold), it.tf.selection))
                            }
                        }
                    }
                },
                onItalic = {
                    val key = focusedKey
                    if (key == null) {
                        Toast.makeText(ctx, "先点一下要改成斜体的那段文字", Toast.LENGTH_SHORT).show()
                    } else {
                        val b = blocks.firstOrNull { it.key == key }
                        val sel = b?.tf?.selection
                        if (b == null || sel == null || sel.collapsed) {
                            Toast.makeText(ctx, "选中要斜体的文字再点 I", Toast.LENGTH_SHORT).show()
                        } else {
                            val allItalic = selectionStyle(b.tf, sel.min, sel.max, italic = true)
                            updateFocused {
                                it.copy(tf = TextFieldValue(applyInlineStyle(it.tf.annotatedString, sel.min, sel.max, italic = !allItalic), it.tf.selection))
                            }
                        }
                    }
                },
                onKind = { kind -> updateFocused { it.copy(kind = kind) } },
                onImage = { if (!uploading) imagePicker.launch("image/*") },
            )
            Surface(
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    Modifier
                        .heightIn(min = 220.dp, max = 420.dp)
                        .verticalScroll(rememberScrollState())
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    var ol = 0
                    blocks.forEach { b ->
                        if (b.kind == DKind.OL) ol++ else ol = 0
                        BlockRow(
                            block = b,
                            api = app.api,
                            ordinal = ol,
                            onChange = { onBlockChange(b.key, it) },
                            onFocus = { focusedKey = b.key },
                            onDelete = {
                                if (b.kind != DKind.P || b.tf.text.isNotEmpty() || blocks.size > 1) {
                                    // 删掉的是「待上传」占位块：本次新入队的当场丢；正文里带来的等保存成功再丢
                                    val src = b.src ?: ""
                                    if (b.kind == DKind.IMG && src.startsWith(PENDING_IMAGE_SCHEME)) {
                                        val qid = src.removePrefix(PENDING_IMAGE_SCHEME)
                                        if (sessionPending.contains(qid)) dropQueued(qid) else savedPlaceholderDrops += qid
                                    }
                                    blocks = blocks.filterNot { it.key == b.key }.ifEmpty {
                                        listOf(EditBlock(bumpKey(), DKind.P, TextFieldValue("")))
                                    }
                                }
                            },
                            canDelete = blocks.size > 1 || b.tf.text.isNotEmpty() || b.kind != DKind.P,
                            registerFocuser = { fr -> focusers[b.key] = fr },
                        )
                    }
                    TextButton(
                        onClick = { addBlock(blocks.lastOrNull()?.key) },
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 4.dp),
                    ) { Text("+ 添加段落", lineHeight = 20.8.sp, fontSize = 13.sp) }
                }
            }

            Spacer(Modifier.height(16.dp))
            FormLabel("心情")
            Spacer(Modifier.height(6.dp))
            MoodSelector(mood) { mood = it }
        }

        // 页脚（第 202 轮实测 `.n-card__action`：h88 / padding 24 / 底 #FFF5FA / 按钮 40 高 br8
        // · 14px·600 / **左对齐**：取消 64、保存 92，两者挨着没有间隔）。
        // 网页端把「取消 / 保存日记」放在弹窗底部而不是顶栏，App 之前放在顶栏右上角，位置与视觉都不同。
        Row(
            Modifier
                .fillMaxWidth()
                .height(88.dp)
                .background(Pj.c(0xFFFFF5FA))
                .padding(horizontal = 24.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            DiaryActionButton(
                label = "取消",
                primary = false,
                onClick = { requestBack() },
            )
            DiaryActionButton(
                label = if (uploading) "图片上传中…" else if (id == null) "保存日记" else "保存修改",
                primary = true,
                enabled = !uploading,
                onClick = { save() },
            )
        }
    }

    if (datePick) {
        PjDatePopup(dateStr, onDismiss = { datePick = false }) { picked ->
            dateStr = picked
            datePick = false
        }
    }

    if (confirmDiscard) {
        AlertDialog(
            onDismissRequest = { confirmDiscard = false },
            containerColor = MaterialTheme.colorScheme.surface,
            title = { Text("放弃这篇日记？") },
            text = { Text("现在关掉的话，这次写的内容和自动存的草稿都会清掉，回来不会恢复。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDiscard = false
                    // 明确放弃：草稿也清掉，免得下次进来又「恢复」出一篇用户已经否掉的正文
                    if (id == null) app.store.setMeta(DIARY_DRAFT_META, null)
                    // 放弃这篇：本次入队的插图字节一起作废（正文没保存，没人会再回填它们）
                    discardSessionPending()
                    onBack()
                }) { Text("放弃", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDiscard = false }) { Text("继续写") }
            },
        )
    }
}

// `save()` 成功后直接退出，避免未保存确认在退出瞬间又弹一次
private fun EditBlock.toDBlock(): DBlock =
    if (kind == DKind.IMG) DBlock(DKind.IMG, src = src)
    else DBlock(kind, runsOf(tf.annotatedString))

private fun htmlOf(blocks: List<EditBlock>): String =
    blocksToHtml(blocks.filter { it.kind == DKind.IMG || it.tf.text.isNotBlank() }.map { it.toDBlock() })

private fun snapshotOf(date: String, title: String, blocks: List<EditBlock>): String =
    "$date|$title|${htmlOf(blocks)}"

private fun selectionStyle(tf: TextFieldValue, start: Int, end: Int, bold: Boolean = false, italic: Boolean = false): Boolean {
    val runs = runsOf(tf.annotatedString)
    var pos = 0
    var all = true
    for (r in runs) {
        val s = pos
        val e = pos + r.text.length
        pos = e
        if (e <= start || s >= end) continue
        val ok = if (bold) r.bold else if (italic) r.italic else true
        if (!ok) all = false
    }
    return all
}

private fun fullDateText(s: String): String {
    val d = Dates.parseDate(s) ?: return "日期未填"
    return "${d.year}年${d.monthValue}月${d.dayOfMonth}日"
}

/** 这篇日记的孕周：按末次月经 + 日记日期算（与网页端 `gestationalAgeOn` 同一口径） */
private fun weeksAt(app: AppContainer, dateStr: String): Int? {
    val lmp = app.repo.pregnancy()?.data?.str("last_period_date") ?: return null
    val l = Dates.parseDate(lmp) ?: return null
    val d = Dates.parseDate(dateStr) ?: return null
    val days = ChronoUnit.DAYS.between(l, d)
    if (days < 0) return null
    return (days / 7).toInt()
}

@Composable
private fun FormLabel(text: String, modifier: Modifier = Modifier) {
    // `.form-group label { font-size:13px; font-weight:600; color:#5c5275 }`，430 宽实测 13/20.8/600
    Text(
        text,
        fontSize = 13.sp,
        lineHeight = 20.8.sp,
        fontWeight = FontWeight.SemiBold,
        color = Pj.c(0xFF5C5275),
        modifier = modifier,
    )
}

/**
 * 弹窗页脚按钮（`.n-button`：40 高 / br8 / padding 0 18 / 14·600；主按钮实心 `#C44680` 白字、
 * 次按钮透明 `#5C5275` 字）。与 `MetricEdit.kt` 里记录弹窗的 `DialogActionButton` 同源，
 * 但那边是 private，这里各留一份实现（两处都在自己的文件里定义，避免为一个 20 行的按钮改公共组件）。
 */
@Composable
private fun DiaryActionButton(
    label: String,
    primary: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val bg = if (primary) MaterialTheme.colorScheme.primary else Color.Transparent
    val ink = if (primary) Color.White else Pj.c(0xFF5C5275)
    Box(
        Modifier
            .height(40.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = ink, lineHeight = 14.sp)
    }
}

@Composable
private fun EditorToolbar(
    focused: EditBlock?,
    uploading: Boolean,
    onBold: () -> Unit,
    onItalic: () -> Unit,
    onKind: (DKind) -> Unit,
    onImage: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        ToolButton("B", active = false, onClick = onBold, bold = true)
        ToolButton("I", active = false, onClick = onItalic, italic = true)
        ToolButton("H2", active = focused?.kind == DKind.H2) { onKind(DKind.H2) }
        ToolButton("H3", active = focused?.kind == DKind.H3) { onKind(DKind.H3) }
        ToolButton("• 列表", active = focused?.kind == DKind.UL) { onKind(DKind.UL) }
        ToolButton("1. 列表", active = focused?.kind == DKind.OL) { onKind(DKind.OL) }
        ToolButton(if (uploading) "上传中…" else "图片", active = false, onClick = onImage)
        ToolButton("正文", active = focused == null || focused.kind == DKind.P) { onKind(DKind.P) }
    }
}

@Composable
private fun ToolButton(
    label: String,
    active: Boolean,
    bold: Boolean = false,
    italic: Boolean = false,
    onClick: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (active) MaterialTheme.colorScheme.primary
            else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
        ),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        // 430 宽实测 `.diary-toolbar .n-button`：32×40 / br8 / padding 0 8 / 12px·600 / min-width 32。
        // （`global.css` 的 `button{min-height:40px}` 把 size="tiny" 抬到 40 高，App 原先是 24 高的矮按钮）
        Box(
            Modifier
                .height(40.dp)
                .defaultMinSize(minWidth = 32.dp)
                .padding(horizontal = 8.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                label,
                fontSize = 12.sp,
                lineHeight = 12.sp,
                fontWeight = if (active || bold) FontWeight.SemiBold else FontWeight.Normal,
                fontStyle = if (italic) androidx.compose.ui.text.font.FontStyle.Italic else androidx.compose.ui.text.font.FontStyle.Normal,
                color = if (active) Color.White else Pj.c(0xFF5C5275),
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BlockRow(
    block: EditBlock,
    api: com.xiaoke799.pregnancyjournal.net.ApiClient?,
    ordinal: Int,
    onChange: (TextFieldValue) -> Unit,
    onFocus: () -> Unit,
    onDelete: () -> Unit,
    canDelete: Boolean = true,
    registerFocuser: (FocusRequester) -> Unit,
) {
    val fr = remember(block.key) { FocusRequester() }
    remember(block.key) { registerFocuser(fr); true }

    if (block.kind == DKind.IMG) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(180.dp)
                .padding(vertical = 2.dp),
        ) {
            DiaryRichImage(
                api = api,
                src = block.src ?: "",
                modifier = Modifier.fillMaxSize(),
            )
            IconButton(
                onClick = onDelete,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(4.dp)
                    .size(30.dp)
                    .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.85f), CircleShape),
            ) {
                Icon(Icons.Outlined.Close, contentDescription = "删除这张图", modifier = Modifier.size(16.dp))
            }
        }
        return
    }

    val style = when (block.kind) {
        DKind.H1 -> TextStyle(fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
        DKind.H2 -> TextStyle(fontSize = 18.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        DKind.H3 -> TextStyle(fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        DKind.H4 -> TextStyle(fontSize = 15.sp, lineHeight = 23.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
        DKind.H5, DKind.H6 -> TextStyle(fontSize = 14.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
        else -> TextStyle(fontSize = 14.sp, lineHeight = 24.sp, color = MaterialTheme.colorScheme.onSurface)
    }
    val marker = when (block.kind) {
        DKind.UL -> "•"
        DKind.OL -> "$ordinal."
        else -> null
    }

    Row(
        Modifier
            .fillMaxWidth()
            .then(if (block.kind == DKind.QUOTE) Modifier.padding(start = 14.dp) else Modifier),
        verticalAlignment = Alignment.Top,
    ) {
        if (marker != null) {
            Text(
                marker,
                lineHeight = 22.4.sp, fontSize = 14.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.width(if (block.kind == DKind.OL && ordinal >= 10) 26.dp else 16.dp).padding(top = 3.dp),
            )
        }
        Box(Modifier.weight(1f).padding(vertical = 3.dp)) {
            if (block.tf.text.isEmpty()) {
                Text(
                    if (block.kind == DKind.P || block.kind == DKind.QUOTE || block.kind == DKind.UL || block.kind == DKind.OL) {
                        "记录今天的感受、宝宝的胎动、身体的变化..."
                    } else {
                        "小标题"
                    },
                    fontSize = style.fontSize,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                )
            }
            BasicTextField(
                value = block.tf,
                onValueChange = onChange,
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(fr)
                    .onFocusChanged { if (it.isFocused) onFocus() },
                textStyle = style,
                cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Default),
            )
        }
        // 只剩一个空段落时不画删除 ✕：网页端编辑器里没有「删段」入口，
        // App 保留它是为了能删掉多余段落，但空白编辑器上挂一个 ✕ 会让人以为能关掉整个弹窗。
        if (canDelete) {
            IconButton(onClick = onDelete, modifier = Modifier.size(30.dp)) {
                Icon(
                    Icons.Outlined.Close,
                    contentDescription = "删除这一段",
                    modifier = Modifier.size(14.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                )
            }
        } else {
            Spacer(Modifier.size(30.dp))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MoodSelector(mood: Int, onPick: (Int) -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        MOOD_OPTIONS.forEach { (value, emoji, label) ->
            val active = mood == value
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                border = BorderStroke(
                    1.5.dp,
                    if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                ),
                modifier = Modifier.clickable { onPick(value) },
            ) {
                Text(
                    "$emoji $label",
                    lineHeight = 20.8.sp, fontSize = 13.sp,
                    color = if (active) androidx.compose.ui.graphics.Color.White else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )
            }
        }
    }
}

// 心情分值 → emoji / 文案：唯一真源在网页端 `utils/format.ts`（MOOD_EMOJIS），
// 这里必须逐字对齐，否则同一个心情分在日记页和首页会是两张脸。
// 本文件内 MOOD_OPTIONS 是唯一清单；moodEmojiOf 按分值反查，不再另写一份 emoji 字面量（CS-03）。
internal val MOOD_OPTIONS = listOf(
    Triple(1, "😢", "很差"),
    Triple(2, "😔", "不好"),
    Triple(3, "😐", "一般"),
    Triple(4, "😊", "不错"),
    Triple(5, "😄", "很好"),
)

internal fun moodEmojiOf(mood: Int): String =
    MOOD_OPTIONS.firstOrNull { it.first == mood }?.second ?: ""
