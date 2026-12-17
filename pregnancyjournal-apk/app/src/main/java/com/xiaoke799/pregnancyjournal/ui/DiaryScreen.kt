package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.foundation.BorderStroke
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.platform.LocalContext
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
            Box(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 4.dp)) {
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
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp),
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
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            containerColor = MaterialTheme.colorScheme.surface,
            title = { Text("删除这篇日记？") },
            text = { Text("$whenText$titleText 的日记删除后无法恢复。") },
            confirmButton = {
                TextButton(onClick = {
                    pendingDelete = null
                    // 这篇正文里若还有「待上传」占位，字节也一起清（删掉正文后没人会再补传它）
                    val queued = PendingDiaryImages.placeholderIdsIn(row.data.str("content"))
                    app.repo.deleteDiary(row.id)
                    if (queued.isNotEmpty()) {
                        for (qid in queued) PendingDiaryImages.discard(ctx, qid)
                        app.pendingDiaryImageChanges.value += 1
                    }
                    android.widget.Toast.makeText(ctx, "日记已删除", android.widget.Toast.LENGTH_SHORT).show()
                }) { Text("删除", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) { Text("取消") }
            },
        )
    }
}

private const val PAGE = 20

@Composable
private fun DiaryHeader(subtitle: String?, onNew: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "孕期日记",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            if (subtitle != null) {
                Spacer(Modifier.height(3.dp))
                Text(
                    subtitle,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
        Surface(
            shape = RoundedCornerShape(50),
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.clickable(onClick = onNew),
        ) {
            Row(
                Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    Icons.Outlined.Edit,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(5.dp))
                Text("写日记", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium)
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
    Column(Modifier.padding(horizontal = 16.dp, vertical = 2.dp)) {
        OutlinedTextField(
            value = keyword,
            onValueChange = onKeyword,
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            textStyle = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp),
            leadingIcon = { Text("🔍", fontSize = 13.sp) },
            placeholder = { Text("搜索标题或正文", fontSize = 13.sp) },
            trailingIcon = if (keyword.isNotEmpty()) {
                { Text("✕", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.clickable { onKeyword("") }.padding(8.dp)) }
            } else null,
            shape = RoundedCornerShape(12.dp),
        )
        Spacer(Modifier.height(8.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            MoodChip(label = "全部", active = mood == null, onClick = onClearMood)
            MOODS.forEach { (value, emoji) ->
                MoodChip(label = emoji, active = mood == value, title = MOOD_LABELS[value] ?: "") { onMood(value) }
            }
        }
        Spacer(Modifier.height(6.dp))
    }
}

@Composable
private fun MoodChip(label: String, active: Boolean, title: String = "", onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (active) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
        ),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            if (title.isNotEmpty()) "$label " else label,
            fontSize = 13.sp,
            lineHeight = 14.sp,
            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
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
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    fullDate(row.data.str("entry_date")),
                    fontSize = 14.sp,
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
            Spacer(Modifier.height(6.dp))
            DashedDivider()
            Spacer(Modifier.height(8.dp))

            val title = row.data.str("title")
            if (!title.isNullOrBlank()) {
                Text(
                    title,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(6.dp))
            }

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
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onEdit, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)) {
                    Text("编辑", fontSize = 12.sp)
                }
                TextButton(onClick = onDelete, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)) {
                    Text("删除", fontSize = 12.sp, color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

@Composable
private fun WeekBadge(text: String) {
    Surface(shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.primaryContainer) {
        Text(
            text,
            fontSize = 12.sp,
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
        modifier = Modifier.fillMaxWidth().padding(16.dp),
    ) {
        Column(
            Modifier.padding(vertical = 56.dp, horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(icon, fontSize = 64.sp)
            Spacer(Modifier.height(12.dp))
            Text(title, fontSize = 20.sp, color = MaterialTheme.colorScheme.onSurface)
            Spacer(Modifier.height(8.dp))
            Text(
                desc,
                fontSize = 14.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(20.dp))
            Button(onClick = onAction, shape = RoundedCornerShape(20.dp)) { Text(action) }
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
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .padding(vertical = 24.dp),
        ) {
            Column(Modifier.padding(20.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        fullDate(row.data.str("entry_date")),
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f),
                    )
                    WeekBadge(weekLabel(lmp, row.data.str("entry_date")))
                }
                Spacer(Modifier.height(10.dp))
                val title = row.data.str("title")
                if (!title.isNullOrBlank()) {
                    Text(
                        title,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 25.sp,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.height(6.dp))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    row.data.intOrNull("mood")?.let { mood ->
                        Text(
                            "${moodEmojiOf(mood)} ${MOOD_LABELS[mood] ?: ""}",
                            fontSize = 12.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Text(
                        diaryTime(row.data.str("created_at")),
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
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
                        textColor = MaterialTheme.colorScheme.onSurfaceVariant,
                        onImageClick = onImage,
                    )
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = onDelete, contentPadding = PaddingValues(horizontal = 8.dp)) {
                        Text("删除", color = MaterialTheme.colorScheme.error)
                    }
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = onClose) { Text("关闭") }
                    Spacer(Modifier.width(4.dp))
                    Button(onClick = onEdit, shape = RoundedCornerShape(12.dp)) { Text("编辑") }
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

private val MOODS = listOf(1 to "😢", 2 to "😔", 3 to "😐", 4 to "😊", 5 to "😄")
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
    val d = Dates.parseDate(dateStr) ?: LocalDate.now()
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
                TextButton(onClick = onFlush) { Text("立即上传", fontSize = 12.sp, color = CkAttnInk) }
            }
            Text(
                "断网时这张图先存在手机上，正文里显示为「待上传」；同步一连通就自动补传，并把正文换成真地址",
                fontSize = 11.sp,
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
                            fontSize = 11.sp,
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
