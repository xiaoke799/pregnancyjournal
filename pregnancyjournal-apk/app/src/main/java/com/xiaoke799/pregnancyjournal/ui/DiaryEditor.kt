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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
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
import com.xiaoke799.pregnancyjournal.data.PENDING_IMAGE_SCHEME
import com.xiaoke799.pregnancyjournal.data.PendingDiaryImages
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.ApiException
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

    fun isNetworkFailure(e: Throwable): Boolean =
        e is java.io.IOException || (e is ApiException && e.httpCode == 0)

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            uploading = true
            // 这三个变量要留到 catch 里：断网时靠它们把图原样存进队列
            var mime = "image/jpeg"
            var bytes: ByteArray? = null
            var uploadName = "diary.jpg"
            var displayName = "diary.jpg"
            try {
                val resolver = ctx.contentResolver
                mime = resolver.getType(uri) ?: "image/jpeg"
                bytes = withContext(Dispatchers.IO) {
                    resolver.openInputStream(uri)?.use { it.readBytes() }
                } ?: throw IllegalStateException("读不到这张图片")
                if (bytes.size > 5 * 1024 * 1024) {
                    throw IllegalStateException("图片大小不能超过 5MB")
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
                    app.api.uploadDiaryImage(uploadName, mime, bytes, pid)
                }
                val url = res.optString("url")
                if (url.isBlank()) throw IllegalStateException("服务端没有返回图片地址")
                insertImageBlock(url)
                Toast.makeText(ctx, "图片已插入", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                val data = bytes
                // 断网（含组网通道没建好）：图先存手机，正文里写 `pj-pending://<id>` 占位，
                // 联网后由 sync.onSynced 自动补传并回填真地址（第 78 轮，与相册/报告同一口径）
                if (data != null && isNetworkFailure(e)) {
                    val queued = PendingDiaryImages.enqueue(
                        ctx = ctx,
                        pregnancyId = app.repo.pregnancyId(),
                        fileName = uploadName,
                        displayName = displayName,
                        mime = mime,
                        bytes = data,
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
        // 顶栏：取消 / 标题 / 保存（网页端弹窗 footer 的「取消 / 保存日记」）
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = { requestBack() }) { Text("取消") }
            Text(
                if (id == null) "写日记" else "编辑日记",
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            TextButton(onClick = { save() }, enabled = !uploading) {
                Text(if (uploading) "图片上传中…" else if (id == null) "保存日记" else "保存修改")
            }
        }

        Column(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            FormLabel("日期")
            Surface(
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        datePick = true
                    },
            ) {
                Text(
                    fullDateText(dateStr),
                    fontSize = 14.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 11.dp),
                )
            }

            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                FormLabel("标题（可选）", Modifier.weight(1f))
                Text("${title.length}/80", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            OutlinedTextField(
                value = title,
                onValueChange = { if (it.length <= 80) title = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                placeholder = { Text("给今天起个标题...") },
                shape = RoundedCornerShape(8.dp),
                textStyle = MaterialTheme.typography.bodyMedium,
            )

            Spacer(Modifier.height(8.dp))
            FormLabel("日记内容")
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
                        .heightIn(min = 220.dp, max = 460.dp)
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
                            registerFocuser = { fr -> focusers[b.key] = fr },
                        )
                    }
                    TextButton(
                        onClick = { addBlock(blocks.lastOrNull()?.key) },
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 4.dp),
                    ) { Text("+ 添加段落", fontSize = 13.sp) }
                }
            }

            Spacer(Modifier.height(10.dp))
            FormLabel("心情")
            MoodSelector(mood) { mood = it }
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
            text = { Text("现在关掉的话，这次写的内容不会保存。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDiscard = false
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
    Text(
        text,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier,
    )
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
        color = if (active) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            label,
            fontSize = 12.sp,
            fontWeight = if (bold) FontWeight.Bold else if (active) FontWeight.SemiBold else FontWeight.Normal,
            fontStyle = if (italic) androidx.compose.ui.text.font.FontStyle.Italic else androidx.compose.ui.text.font.FontStyle.Normal,
            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
        )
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
                fontSize = 14.sp,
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
        IconButton(onClick = onDelete, modifier = Modifier.size(30.dp)) {
            Icon(
                Icons.Outlined.Close,
                contentDescription = "删除这一段",
                modifier = Modifier.size(14.dp),
                tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
            )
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
                    fontSize = 13.sp,
                    color = if (active) androidx.compose.ui.graphics.Color.White else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )
            }
        }
    }
}

// 心情分值 → emoji 的唯一真源在网页端 `utils/format.ts`（MOOD_EMOJIS）；
// 这里必须逐字对齐，否则同一个心情分在日记页和首页会是两张脸。
internal fun moodEmojiOf(mood: Int): String = when (mood) {
    1 -> "😢"
    2 -> "😔"
    3 -> "😐"
    4 -> "😊"
    5 -> "😄"
    else -> ""
}

internal val MOOD_OPTIONS = listOf(
    Triple(1, "😢", "很差"),
    Triple(2, "😔", "不好"),
    Triple(3, "😐", "一般"),
    Triple(4, "😊", "不错"),
    Triple(5, "😄", "很好"),
)
