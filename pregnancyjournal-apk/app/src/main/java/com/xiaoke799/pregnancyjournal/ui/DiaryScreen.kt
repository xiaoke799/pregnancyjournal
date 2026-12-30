package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.foundation.BorderStroke
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.PendingDiaryImages
import com.xiaoke799.pregnancyjournal.data.PendingDiaryImage
import com.xiaoke799.pregnancyjournal.data.Row as DataRow
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.util.diaryPlain
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.runtime.rememberCoroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/**
 * 日记列表（对齐 `frontend/src/views/DiaryView.vue`）。
 *
 * 【这轮换掉的东西】旧版是「标题 + 90 字纯文本」的简易列表，点卡片直接进编辑页；
 * 网页端是：日期行（日期 / 心情 / 孕周）+ 标题 + 富文本预览（可展开）+ 时间 + 编辑/删除，
 * 点卡片进「只看不写」的预览。手机上误触进编辑器很容易把正文写成半截，所以照网页端来。
 */
@Composable
fun DiaryScreen(app: AppContainer, onOpen: (String?) -> Unit, onNew: () -> Unit) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val list = remember(version) { app.repo.diaryList() }
    val gestation = remember(version) { app.repo.gestation() }
    val lmp = remember(version) { app.repo.pregnancy()?.data?.str("last_period_date") }
    val scope = rememberCoroutineScope()

    var keyword by remember { mutableStateOf("") }
    var moodFilter by remember { mutableStateOf<Int?>(null) }
    var shown by remember { mutableIntStateOf(PAGE) }
    var previewRow by remember { mutableStateOf<DataRow?>(null) }
    var pendingDelete by remember { mutableStateOf<DataRow?>(null) }
    var viewerSrc by remember { mutableStateOf<String?>(null) }
    val ctx = LocalContext.current

    val filtered = remember(list, keyword, moodFilter) {
        val kw = keyword.trim()
        list.filter { row ->
            val moodOk = moodFilter == null || row.data.intOrNull("mood") == moodFilter
            val kwOk = kw.isEmpty() ||
                (row.data.str("title") ?: "").contains(kw, ignoreCase = true) ||
                diaryPlain(row.data.str("content")).contains(kw, ignoreCase = true)
            moodOk && kwOk
        }
    }
    val hasFilter = keyword.trim().isNotEmpty() || moodFilter != null

    Column(Modifier.fillMaxSize()) {
        DiaryHeader(
            subtitle = gestationSubtitle(gestation),
            onNew = onNew,
        )
        // 断网写的日记插图（第 78 轮）：正文里是占位，这里列出「还没传上 NAS 的图」
        val pendingEpoch by app.pendingDiaryImageChanges.collectAsStateWithLifecycle()
        var pendingTick by remember { mutableIntStateOf(0) }
        val pendingImgs = remember(version, pendingEpoch, pendingTick) { PendingDiaryImages.list(ctx) }
        if (pendingImgs.isNotEmpty()) {
            Box(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 4.dp)) {
                PendingDiaryImagesCard(
                    files = pendingImgs,
                    onFlush = {
                        scope.launch(Dispatchers.IO) {
                            app.flushPendingDiaryImages()
                            withContext(Dispatchers.Main) { pendingTick += 1 }
                        }
                    },
                    onDiscard = { img ->
                        app.repo.replaceDiaryImagePlaceholder(img.id, null)
                        PendingDiaryImages.discard(ctx, img.id)
                        app.pendingDiaryImageChanges.value += 1
                    },
                )
            }
        }
        DiaryToolbar(
            keyword = keyword,
            onKeyword = {
                keyword = it
                shown = PAGE
            },
            mood = moodFilter,
            onMood = {
                // 点已选中的心情再点一次 = 取消筛选（手机上没有 hover，少一次往返）
                moodFilter = if (moodFilter == it) null else it
                shown = PAGE
            },
            onClearMood = {
                moodFilter = null
                shown = PAGE
            },
        )
        // 第 308 轮：日记页此前对「写了但还没到 NAS」一个字都没有 —— 正文还是加密字段，
        // 本地落盘是密文、上行前才解回明文，用户更没有理由知道攒了几条。这里挂与设置页同一份
        // `SyncStatus` 的 PendingBar（不另立账），只在 pending>0 时出现，传完自动消失。
        PendingBar(app, "日记", Modifier.padding(start = 12.dp, end = 12.dp, bottom = 4.dp))

        // 第 376 轮（L-653）：解不开的密文行会被摘出 sync_row，于是这一页退化成「还没有日记」这种
        // **正常空态** —— 用户翻到日记页只会以为日记被删了（R375 实测）。列表页自己报一句，
        // 别让人跑到设置页才看见真相；计数仍取 meta 里那份记账（不另立账）。
        val unreadDiary = remember(version) { app.store.unreadableCountOf("diary_entry") }
        UnreadRowsBanner(
            count = unreadDiary,
            what = "篇日记",
            modifier = Modifier.padding(start = 12.dp, end = 12.dp, bottom = 6.dp),
            onRepull = {
                app.store.dropUnreadableRows()
                app.sync.syncNow()
            },
            lastRepull = app.store.meta(com.xiaoke799.pregnancyjournal.data.META_UNREAD_REPULL_LAST),
        )

        when {
            list.isEmpty() -> Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
                DiaryEmpty(
                    icon = "📖",
                    title = "还没有日记",
                    desc = "记录孕期的每一天，留住珍贵的回忆",
                    action = "写第一篇日记",
                    onAction = onNew,
                )
            }
            filtered.isEmpty() -> Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
                DiaryEmpty(
                    icon = "🔍",
                    title = "没有找到匹配的日记",
                    desc = "换个关键词、或点「全部」看看所有日记",
                    action = "清除筛选",
                    onAction = {
                        keyword = ""
                        moodFilter = null
                        shown = PAGE
                    },
                )
            }
            else -> LazyColumn(
                modifier = Modifier.fillMaxWidth().weight(1f),
                contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 0.dp, bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                items(minOf(filtered.size, shown)) { index ->
                    val row = filtered[index]
                    DiaryCard(
                        row = row,
                        lmp = lmp,
                        api = app.api,
                        onOpen = { previewRow = row },
                        onEdit = { onOpen(row.id) },
                        onDelete = { pendingDelete = row },
                        onImage = { viewerSrc = it },
                    )
                }
                if (filtered.size > shown) {
                    item {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                            TextButton(onClick = { shown += PAGE }) {
                                Text("加载更多（已显示 ${shown.coerceAtMost(filtered.size)} / ${filtered.size} 篇）")
                            }
                        }
                    }
                }
            }
        }
    }

    previewRow?.let { row ->
        DiaryPreviewDialog(
            row = row,
            lmp = lmp,
            api = app.api,
            onImage = { viewerSrc = it },
            onClose = { previewRow = null },
            onEdit = {
                previewRow = null
                onOpen(row.id)
            },
            onDelete = {
                previewRow = null
                pendingDelete = row
            },
        )
    }

    viewerSrc?.let { src ->
        ImageViewerDialog(src = src, api = app.api, onClose = { viewerSrc = null })
    }

    pendingDelete?.let { row ->
        val whenText = fullDate(row.data.str("entry_date"))
        val titleText = row.data.str("title")?.takeIf { it.isNotBlank() }?.let { "《$it》" } ?: ""
        // 第 173 轮：删除确认框要把「插图会跟着消失」说清 —— 服务端删日记时会连文件一起删
        // （services/diary-images.js 的 cleanupUnused），原来只说「无法恢复」，用户不会想到相册里也少了几张。
        val (nasImgs, localImgs) = diaryImageCounts(row.data.str("content"), row.data.str("image_urls"))
        val extra = buildString {
            if (nasImgs > 0) append("\n\n正文里的 $nasImgs 张插图也会一起从 NAS 删除。")
            if (localImgs > 0) append("\n\n另有 $localImgs 张还没传上去的插图会从手机上丢弃。")
        }
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            containerColor = MaterialTheme.colorScheme.surface,
            title = { Text("删除这篇日记？") },
            text = { Text("$whenText$titleText 的日记删除后无法恢复。$extra") },
            confirmButton = {
                TextButton(onClick = {
                    // 这篇正文里若还有「待上传」占位，字节也一起清（删掉正文后没人会再补传它）
                    val queued = PendingDiaryImages.placeholderIdsIn(row.data.str("content"))
                    // 第 314 轮：`deleteDiary` 只动本机（删行 + 往 outbox 排一条 delete op），原来没有失败分支 ——
                    // 本地写失败时异常直接把界面崩掉，而 Toast 已经写了「日记已删除」，用户会以为删掉了。
                    // 现在失败就把行留在库里并明说；成功也不再说「已删除」了事，而是交代「手机上删了、稍后同步」，
                    // 断网删的情况与在线的结果一致，不会给一句到时候对不上的话（L-553 同一条道理）。
                    val res = runCatching { app.repo.deleteDiary(row.id) }
                    pendingDelete = null
                    if (res.isFailure) {
                        // 不超过两行、每行 ≤30 字（L-553：长 Toast 会被截尾）
                        android.widget.Toast.makeText(
                            ctx,
                            "没删掉：手机本地存储写入失败，这篇日记还在",
                            android.widget.Toast.LENGTH_SHORT,
                        ).show()
                        return@TextButton
                    }
                    if (queued.isNotEmpty()) {
                        for (qid in queued) PendingDiaryImages.discard(ctx, qid)
                        app.pendingDiaryImageChanges.value += 1
                    }
                    android.widget.Toast.makeText(
                        ctx,
                        "已在手机上删除，稍后自动同步到 NAS",
                        android.widget.Toast.LENGTH_SHORT,
                    ).show()
                }) { Text("删除", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) { Text("取消") }
            },
        )
    }
}

/**
 * 正文里的插图分两类（第 173 轮）：`first` = 已经在 NAS 上的（http 地址，删日记时服务端连文件一起删），
 * `second` = 还是 `pj-pending://` 占位的（只在手机队列里，删日记时本地丢弃）。
 * 两处一起认：`image_urls`（JSON 数组）与正文里的 `<img src>`，按文件名去重（同一张图两处存的名字相同）。
 */
private fun diaryImageCounts(content: String?, imageUrls: String?): Pair<Int, Int> {
    val nas = HashSet<String>()
    val local = HashSet<String>()
    fun take(src: String) {
        val s = src.substringBefore('?').substringBefore('#').trim()
        if (s.isEmpty()) return
        val base = s.substringAfterLast('/')
        if (s.startsWith("pj-pending://")) {
            if (base.isNotEmpty()) local.add(base)
        } else if (base.isNotEmpty()) nas.add(base)
    }
    if (!imageUrls.isNullOrBlank()) {
        runCatching {
            val arr = org.json.JSONArray(imageUrls)
            for (i in 0 until arr.length()) take(arr.optString(i))
        }
    }
    val re = Regex("<img\\b[^>]*\\bsrc\\s*=\\s*(\"([^\"]*)\"|'([^']*)')", RegexOption.IGNORE_CASE)
    re.findAll(content ?: "").forEach { m ->
        val s = m.groupValues[2].ifBlank { m.groupValues[3] }
        if (s.isNotBlank()) take(s)
    }
    return nas.size to local.size
}

private const val PAGE = 20

@Composable
private fun DiaryHeader(subtitle: String?, onNew: () -> Unit) {
    // 手机档 `.diary-view { padding: 12px }` + `.diary-header { margin-bottom: 24px }`、
    // `.diary-header-left { gap: 4px }`、`h2 { font-size: 18px }`（桌面档是 22px）
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "孕期日记",
                lineHeight = 28.8.sp, fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            if (subtitle != null) {
                Spacer(Modifier.height(4.dp))
                Text(
                    subtitle,
                    lineHeight = 20.8.sp, fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
        Surface(
            // 第 114 轮真渲染：`n-button round` 被 `global.css` 的 `.n-button{border-radius:8px}`
            // 压掉了 round，实测 102×40 / radius 8 / padding 0 18 / 14px·600。之前按 round 画成胶囊。
            shape = RoundedCornerShape(8.dp),
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.clickable(onClick = onNew),
        ) {
            Row(
                Modifier.height(40.dp).padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    Icons.Outlined.Edit,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    "写日记",
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
private fun DiaryToolbar(
    keyword: String,
    onKeyword: (String) -> Unit,
    mood: Int?,
    onMood: (Int) -> Unit,
    onClearMood: () -> Unit,
) {
    // 真源：`.diary-view` 12px 页边距 + `.diary-toolbar { gap: 8px; margin-bottom: 12px }`，
    // 搜索框是 `n-input size="small"`（高 28px、字号 13、圆角 3px、前缀 🔍），
    // 心情 chip 是 `.mood-chip { height: 28px; padding: 0 10px; border-radius: 14px; font-size: 13px }`。
    // 原来搜索框用 OutlinedTextField（56dp 高、放大镜占一整格），比网页端高出一倍，整块挤压列表首屏。
    val focused = remember { mutableStateOf(false) }
    Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            // 第 114 轮真渲染：`n-input size="small"` 实测 424×28 / radius **8** / bg **#FFFAFD** / 无边框，
            // 聚焦才出主色描边。之前照 base css 写成 radius 3 + 灰描边（那是桌面档的 n-input 外观）。
            shape = RoundedCornerShape(8.dp),
            color = Pj.c(0xFFFFFAFD),
            border = if (focused.value) BorderStroke(1.dp, MaterialTheme.colorScheme.primary) else null,
        ) {
            Row(
                Modifier.fillMaxWidth().height(28.dp).padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("🔍", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f))
                Spacer(Modifier.width(6.dp))
                Box(Modifier.weight(1f)) {
                    BasicTextField(
                        value = keyword,
                        onValueChange = onKeyword,
                        modifier = Modifier
                            .fillMaxWidth()
                            .onFocusChanged { focused.value = it.isFocused },
                        singleLine = true,
                        textStyle = TextStyle(fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        decorationBox = { inner ->
                            if (keyword.isEmpty()) {
                                Text(
                                    "搜索标题或正文",
                                    lineHeight = 22.4.sp, fontSize = 14.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
                                    maxLines = 1,
                                )
                            }
                            inner()
                        },
                    )
                }
                if (keyword.isNotEmpty()) {
                    // n-input 的 clearable：有值才出现的 ✕
                    Text(
                        "✕",
                        fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.clickable { onKeyword("") }.padding(start = 6.dp),
                    )
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            MoodChip(label = "全部", active = mood == null, onClick = onClearMood)
            (1..5).forEach { value ->
                MoodChip(label = moodEmojiOf(value), active = mood == value) { onMood(value) }
            }
        }
    }
}

@Composable
private fun MoodChip(label: String, active: Boolean, onClick: () -> Unit) {
    // 第 114 轮真渲染：`.mood-chip` 实际 40 高（base CSS 写的是 28，被 `global.css` 手机档的
    // `button{min-height:40px}` 抬上去了）、radius 14、padding 0 10、13/26、选中底 `#FFF5FA`。
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (active) Pj.c(0xFFFFF5FA) else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
        ),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Box(
            Modifier.height(40.dp).padding(horizontal = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                label,
                fontSize = 13.sp,
                lineHeight = 26.sp,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun DiaryCard(
    row: DataRow,
    lmp: String?,
    api: com.xiaoke799.pregnancyjournal.net.ApiClient?,
    onOpen: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onImage: (String) -> Unit,
) {
    val content = row.data.str("content")
    val blocks = remember(row.id, content) { parseDiaryHtml(content) }
    val plainLen = remember(blocks) { blocks.sumOf { it.plain.length } }
    var expanded by remember(row.id) { mutableStateOf(false) }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpen),
    ) {
        // 真源 `.diary-card { padding: 20px }`，但第 202 轮在 430 宽实测是 **16px**
        // （`@media (max-width:768px){ .diary-card{padding:16px} }`，量出来 x=28 = 12+16）。
        // 之前按桌面档 20 画，卡片四周各宽 4px、正文行宽少 8px。
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    fullDate(row.data.str("entry_date")),
                    // 手机档 `.date-text { font-size: 14px }`（桌面档 15px）
                    lineHeight = 22.4.sp, fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f),
                )
                row.data.intOrNull("mood")?.let { mood ->
                    Text(moodEmojiOf(mood), fontSize = 20.sp)
                    Spacer(Modifier.width(6.dp))
                }
                WeekBadge(weekLabel(lmp, row.data.str("entry_date")))
            }

            // `.diary-date-header`：日期行 + 标题都在虚线**上面**（gap 6、padding-bottom 8），
            // 虚线下面是正文（margin-bottom 12）。原来把虚线夹在日期行和标题之间，等于把标题挤到正文区去了。
            val title = row.data.str("title")
            if (!title.isNullOrBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    title,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = 22.5.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(8.dp))
            DashedDivider()
            Spacer(Modifier.height(12.dp))

            Column(
                Modifier
                    .fillMaxWidth()
                    .then(if (!expanded && plainLen > 200) Modifier.heightIn(max = 240.dp) else Modifier)
                    .clip(RoundedCornerShape(4.dp)),
            ) {
                DiaryRichBody(
                    blocks = blocks,
                    api = api,
                    textColor = MaterialTheme.colorScheme.onSurfaceVariant,
                    onImageClick = onImage,
                )
            }
            if (plainLen > 200) {
                Spacer(Modifier.height(4.dp))
                Text(
                    if (expanded) "收起 ↑" else "展开全文 ↓",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.clickable { expanded = !expanded },
                )
            }

            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    diaryTime(row.data.str("created_at")),
                    lineHeight = 19.2.sp, fontSize = 12.sp,
                    // `.diary-time { color: var(--text-hint, #94a3b8) }`，第 202 轮 430 宽实测 rgb(107,100,128)
                    // = #6B6480（本工程 `Pj` 里的 hint 色）。原来是 onSurfaceVariant 再加 0.7 透明度，
                    // 深色主题下会被二次压暗，跟日期行的对比拉开太多。
                    color = Pj.c(0xFF6B6480),
                    modifier = Modifier.weight(1f),
                )
                // 真渲染：`n-button size="tiny" quaternary` 实测 36×40 / radius 8 / padding 0 6 /
                // 12px·600（`global.css` 的 `button{min-height:40px}` 把 tiny 抬到 40 高）。
                // 之前用 TextButton 默认最小宽度 48 + 字重 400，两个按钮比网页宽 20dp、字也偏细。
                DiaryFooterButton("编辑", Pj.c(0xFF5C5275), onEdit)
                DiaryFooterButton("删除", Pj.c(0xFFE64646), onDelete)
            }
        }
    }
}

/** 预览弹窗页脚按钮（`.n-button` 默认档：40 高 / br8 / padding 0 18 / 14·600；主按钮实心主色白字）
 *  `bordered` 对「关闭」这类 default 型按钮补 1px 描边（网页端 `default 型 n-button` 有边框，quaternary 没有）。 */
@Composable
private fun DiaryDialogButton(
    label: String,
    color: Color,
    filled: Boolean,
    bordered: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .height(40.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (filled) MaterialTheme.colorScheme.primary else Color.Transparent)
            .then(
                if (bordered) Modifier.border(
                    1.dp,
                    MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                    RoundedCornerShape(8.dp),
                ) else Modifier,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = color, lineHeight = 14.sp)
    }
}

/** 卡片页脚的「编辑 / 删除」（`n-button size="tiny" quaternary`：36×40 / radius 8 / 12·600 / 透明底） */
@Composable
private fun DiaryFooterButton(label: String, color: Color, onClick: () -> Unit) {
    Box(
        Modifier
            .height(40.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = color, lineHeight = 12.sp)
    }
}

@Composable
private fun WeekBadge(text: String) {
    // 真源 `.week-text { background: var(--bg-tint-pink,#fdf4ff) }`。第 219 轮：`#fdf4ff` 只是兜底，
    // 令牌真值 #FFF5FA（深色 #2A1E2D，DARK_OVERRIDE 已覆盖），原来抄兜底会让浅色偏紫、深色走 adapt 折算。
    Surface(shape = RoundedCornerShape(8.dp), color = Pj.c(0xFFFFF5FA)) {
        Text(
            text,
            lineHeight = 19.2.sp, fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun DashedDivider() {
    val color = MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)
    Canvas(Modifier.fillMaxWidth().height(1.dp)) {
        drawLine(
            color = color,
            start = androidx.compose.ui.geometry.Offset(0f, 0f),
            end = androidx.compose.ui.geometry.Offset(size.width, 0f),
            strokeWidth = 1.dp.toPx(),
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx())),
        )
    }
}

@Composable
private fun DiaryEmpty(icon: String, title: String, desc: String, action: String, onAction: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().padding(12.dp),
    ) {
        // `.diary-empty { padding: 80px 20px }`、`.empty-icon { margin-bottom: 16px }`、
        // `h3 { margin: 0 0 8px }`、`p { margin: 0 0 24px }`
        Column(
            Modifier.padding(vertical = 80.dp, horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // 真渲染 `.empty-icon { font-size:64px; line-height:102.4px }` —— line box 是 102.4，
            // emoji 只占中间那段；Compose 里 Text 的行高按字体撑成 ~59dp，整卡会矮 44dp（实测 356 vs 400）。
            Box(Modifier.height(102.dp), contentAlignment = Alignment.Center) {
                Text(icon, fontSize = 64.sp, lineHeight = 102.sp)
            }
            Spacer(Modifier.height(16.dp))
            Text(
                title,
                fontSize = 20.sp,
                lineHeight = 26.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                desc,
                fontSize = 14.5.sp,
                lineHeight = 23.2.sp,
                color = Pj.c(0xFF6B6480),
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(24.dp))
            // 真渲染：120×40 / radius 8 / padding 0 18 / 14·600（round 被 global.css 压成 8）
            Button(
                onClick = onAction,
                shape = RoundedCornerShape(8.dp),
                contentPadding = PaddingValues(horizontal = 18.dp),
                modifier = Modifier.height(40.dp),
            ) {
                Text(action, lineHeight = 22.4.sp, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/**
 * 只读预览（网页端点卡片进的 `preview` 弹窗）：看全文、可删、可进编辑，关掉不会误改。
 */
@Composable
private fun DiaryPreviewDialog(
    row: DataRow,
    lmp: String?,
    api: com.xiaoke799.pregnancyjournal.net.ApiClient?,
    onImage: (String) -> Unit,
    onClose: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    val content = row.data.str("content")
    val blocks = remember(row.id, content) { parseDiaryHtml(content) }
    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            // 网页端 `style="max-width:640px; width:95vw"` + `.n-modal br18`，430 宽实测 408.5×…/br18。
            // 原先是 0.94 宽 + 圆角 24，比网页端窄 6px、圆角大一号。
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier
                .fillMaxWidth(0.95f)
                .padding(vertical = 24.dp),
        ) {
            Column(Modifier.padding(24.dp)) {
                // 头部 `.n-card-header h88 / padding 24` 里只有「日期 + 孕周」，日期 14·700、孕周 12·600 粉底
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        fullDate(row.data.str("entry_date")),
                        lineHeight = 22.4.sp, fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f),
                    )
                    WeekBadge(weekLabel(lmp, row.data.str("entry_date")))
                    // `.n-modal closable` 自带的右上 ✕（18 宽 × 40 高、点区 40）：网页端点它等于「关闭」
                    Box(
                        Modifier
                            .padding(start = 12.dp)
                            .size(40.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(onClick = onClose),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("✕", fontSize = 18.sp, color = Pj.c(0xFF666666))
                    }
                }
                Spacer(Modifier.height(10.dp))
                val title = row.data.str("title")
                if (!title.isNullOrBlank()) {
                    Text(
                        title,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 25.5.sp,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.height(6.dp))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    row.data.intOrNull("mood")?.let { mood ->
                        Text(
                            "${moodEmojiOf(mood)} ${MOOD_LABELS[mood] ?: ""}",
                            fontSize = 12.sp,
                            color = Pj.c(0xFF5C5275),
                        )
                    }
                    Text(
                        diaryTime(row.data.str("created_at")),
                        lineHeight = 19.2.sp, fontSize = 12.sp,
                        color = Pj.c(0xFF5C5275),
                    )
                }
                Spacer(Modifier.height(8.dp))
                Column(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(max = 520.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                    DiaryRichBody(
                        blocks = blocks,
                        api = api,
                        textColor = Pj.c(0xFF5C5275),
                        onImageClick = onImage,
                    )
                }
                Spacer(Modifier.height(12.dp))
                // `.preview-footer`：删除（红字次按钮）— 弹性空白 — 关闭 — 编辑（主色实心），
                // 三个按钮都是 n-button 默认档 40 高 / br8 / 14·600。
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    DiaryDialogButton("删除", Pj.c(0xFFE64646), false, onClick = onDelete)
                    Spacer(Modifier.weight(1f))
                    DiaryDialogButton("关闭", Pj.c(0xFF5C5275), false, bordered = true, onClick = onClose)
                    Spacer(Modifier.width(8.dp))
                    DiaryDialogButton("编辑", Color.White, true, onClick = onEdit)
                }
            }
        }
    }
}

/** 点正文里的插图看大图（网页端 `.diary-image-full`） */
@Composable
private fun ImageViewerDialog(src: String, api: com.xiaoke799.pregnancyjournal.net.ApiClient?, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.92f))
                .clickable(onClick = onClose),
            contentAlignment = Alignment.Center,
        ) {
            DiaryRichImage(
                api = api,
                src = src,
                modifier = Modifier.fillMaxWidth(0.92f),
            )
            Text(
                "✕",
                color = Color.White,
                fontSize = 22.sp,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(20.dp),
            )
        }
    }
}

// ---------------------------------------------------------------- 文案 / 口径

private val MOOD_LABELS = mapOf(1 to "很差", 2 to "不好", 3 to "一般", 4 to "不错", 5 to "很好")

private fun gestationSubtitle(g: com.xiaoke799.pregnancyjournal.data.Gestation): String? {
    if (!g.known) return null
    val due = when {
        g.daysLeft >= 0 -> "${g.daysLeft}天后预产期"
        else -> "已过预产期${-g.daysLeft}天"
    }
    return "孕${g.weeks}周+${g.days}天 | $due"
}

/** 网页端 `formatFullDate`：`2026年12月13日`，空日期给「日期未填」 */
private fun fullDate(s: String?): String {
    val d = Dates.parseDate(s) ?: return "日期未填"
    return "${d.year}年${d.monthValue}月${d.dayOfMonth}日"
}

/**
 * 这篇日记写在孕几周 —— 参照系是**日记日期**而不是今天（网页端 2026-12-11 修过这个坑）。
 * 早于末次月经给「孕前」，没有档案给「--」。
 */
private fun weekLabel(lmp: String?, dateStr: String?): String {
    val l = Dates.parseDate(lmp) ?: return "--"
    val d = Dates.parseDate(dateStr) ?: Dates.today()
    val days = ChronoUnit.DAYS.between(l, d)
    if (days < 0) return "孕前"
    return "孕${days / 7}周"
}

private val HM = DateTimeFormatter.ofPattern("HH:mm")
private val SERVER_TS = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")

/**
 * `created_at` 由 SQLite `datetime('now')` 写成 **UTC** 且没有时区标记（`2026-12-13 13:05:00`）。
 * 直接按本地时间解析会差 8 小时（网页端 9:11 写的日记显示成 1:11 的同一个坑），所以补 UTC。
 */
private fun diaryTime(s: String?): String {
    if (s.isNullOrBlank()) return ""
    val t = s.trim()
    if (!Regex("\\d{2}:\\d{2}").containsMatchIn(t)) return ""
    return runCatching {
        val local = java.time.LocalDateTime.parse(t.replace('T', ' ').take(19), SERVER_TS)
        local.atZone(java.time.ZoneOffset.UTC)
            .withZoneSameInstant(java.time.ZoneId.systemDefault())
            .format(HM)
    }.getOrNull().orEmpty()
}

/**
 * 日记插图「待补传」（第 78 轮）。与相册「待上传照片」同一套视觉与口径：
 * 断网时插图先存在手机上、正文里先显示占位，联网后自动补传并换成真地址。
 * 这里列出来是为了让用户看得到「还有几张没上 NAS」，并能手动催一次或丢弃。
 */
@Composable
private fun PendingDiaryImagesCard(
    files: List<PendingDiaryImage>,
    onFlush: () -> Unit,
    onDiscard: (PendingDiaryImage) -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = CkAttnBg,
        border = BorderStroke(1.dp, CkAttnLine),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "📤 待补传插图 ${files.size} 张",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = CkAttnInk,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onFlush) { Text("立即上传", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkAttnInk) }
            }
            Text(
                "断网时这张图先存在手机上，正文里显示为「待上传」；同步一连通就自动补传，并把正文换成真地址",
                lineHeight = 17.6.sp, fontSize = 11.sp,
                color = CkAttnInk,
            )
            files.forEach { p ->
                Row(
                    Modifier.fillMaxWidth().padding(top = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            p.displayName + " · " + diarySizeText(p.bytes),
                            fontSize = 11.sp,
                            // 米黄底（CkAttnBg）是固定色，深色主题下不能用 onSurface（会变浅色几乎看不见）
                            color = CkAttnInk,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            p.lastError?.let { "上次失败：$it" } ?: p.createdAt,
                            lineHeight = 17.6.sp, fontSize = 11.sp,
                            color = CkInk3,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    TextButton(onClick = { onDiscard(p) }) { Text("丢弃", fontSize = 12.sp, color = CkDanger) }
                }
            }
        }
    }
}

private fun diarySizeText(size: Long): String {
    if (size <= 0) return "大小未知"
    val mb = size / 1024.0 / 1024.0
    return if (mb >= 1) String.format("%.1f MB", mb) else "${maxOf(1, Math.round(size / 1024.0)).toLong()} KB"
}


