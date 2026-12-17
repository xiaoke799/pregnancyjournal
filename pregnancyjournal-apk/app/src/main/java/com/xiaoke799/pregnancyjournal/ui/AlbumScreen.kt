package com.xiaoke799.pregnancyjournal.ui

import android.content.Context
import android.widget.Toast
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BrokenImage
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.PendingPhoto
import com.xiaoke799.pregnancyjournal.data.PendingPhotos
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.Locale
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 相册（对齐 `frontend/src/views/AlbumView.vue`）。
 *
 * 视频也能在手机上看（第 28 轮）：卡片用服务端抽的首帧做封面（`thumbnail_path`，抽帧失败
 * 时退回占位图标），点开预览先按进度把文件下到 `cacheDir`，再用 MediaPlayer 播本地文件
 * （`ui/VideoPlayer.kt`）——签名头带不进播放器，见那边的注释。编码解不了就照网页端 `<video @error>`
 * 的口径明说「这台手机放不出来」，不假装成功。
 * 其余读写全部对齐：上传（多选、分类/日期/标签/描述）、编辑、删除、批量删除、
 * 设为/取消封面、分类 tab、标签筛选、搜索、按月/按孕周分组、全屏预览左右翻页。
 */
@Composable
fun AlbumScreen(app: AppContainer) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val photos = remember(version) { app.repo.photos() }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var activeTab by remember { mutableStateOf("all") }
    var activeTag by remember { mutableStateOf("") }
    var keyword by remember { mutableStateOf("") }
    var groupMode by remember { mutableStateOf("month") } // month | week

    var selectMode by remember { mutableStateOf(false) }
    val selected = remember { mutableStateListOf<String>() }

    var showUpload by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Row?>(null) }
    var deleting by remember { mutableStateOf<Row?>(null) }
    var confirmBulk by remember { mutableStateOf(false) }
    var previewIndex by remember { mutableIntStateOf(-1) }
    var listFailed by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }

    // 「先存手机、联网补传」的相片队列（第 77 轮）：断网时选的照片不会丢，页面顶部给一条
    // 「待上传 N 张」，联网后由 sync.onSynced 自动发出去
    val pendingEpoch by app.pendingPhotoChanges.collectAsStateWithLifecycle()
    var pendingPhotos by remember { mutableStateOf(emptyList<PendingPhoto>()) }
    LaunchedEffect(pendingEpoch) {
        pendingPhotos = withContext(Dispatchers.IO) { PendingPhotos.list(ctx) }
    }

    fun toast(msg: String, long: Boolean = false) {
        android.widget.Toast.makeText(ctx, msg, if (long) android.widget.Toast.LENGTH_LONG else android.widget.Toast.LENGTH_SHORT).show()
    }

    // 打开相册先对一次服务端列表：本地行是同步下来的，换设备/刚装好时可能还没拉到；
    // 失败不清空本地（离线照样能看已同步的行），只把「刷新失败」标出来。
    LaunchedEffect(Unit) {
        val pid = app.repo.pregnancy()?.id ?: return@LaunchedEffect
        refreshing = true
        listFailed = false
        runCatching {
            withContext(Dispatchers.IO) { app.api.photoList(pid) }
        }.onSuccess { arr ->
            val ids = mutableSetOf<String>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                ids.add(o.optString("id"))
                app.repo.applyServerPhoto(o)
            }
            // 服务端已经删除的行（本地还留着）：只在这次刷新成功时才清，
            // 免得分页/网络抖动把本地照片「刷没了」。
            val stale = app.repo.photos().map { it.id }.filter { it !in ids }
            stale.forEach { app.repo.forgetPhoto(it) }
        }.onFailure { listFailed = true }
        refreshing = false
    }

    val allTags = remember(photos) {
        val out = mutableListOf<String>()
        photos.forEach { row -> tagList(row).forEach { t -> if (out.none { it.equals(t, true) }) out.add(t) } }
        out
    }

    val filtered = remember(photos, activeTab, activeTag, keyword) {
        photos.filter { row ->
            val d = row.data
            val isVideo = d.str("media_type") == "video"
            val tabOk = when (activeTab) {
                "video" -> isVideo
                "all" -> true
                else -> d.str("photo_type") == activeTab
            }
            val tagOk = activeTag.isEmpty() || tagList(row).any { it.equals(activeTag, true) }
            tabOk && tagOk && matchKeyword(row, keyword)
        }
    }

    val grouped = remember(filtered, groupMode) { groupRows(filtered, groupMode) }

    val countText = remember(photos, filtered) {
        if (photos.isEmpty()) ""
        else {
            val videos = photos.count { it.data.str("media_type") == "video" }
            val images = photos.size - videos
            val parts = buildList {
                if (images > 0) add("$images 张照片")
                if (videos > 0) add("$videos 段视频")
            }.joinToString(" · ")
            val base = "共 $parts"
            if (filtered.size == photos.size) base else "$base（当前 ${filtered.size} 项）"
        }
    }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f)) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(0.dp),
            ) {
                item("header") {
                    AlbumHeader(
                        countText = countText,
                        hasPhotos = photos.isNotEmpty(),
                        selectMode = selectMode,
                        onToggleSelect = {
                            selectMode = !selectMode
                            selected.clear()
                        },
                        onUpload = { showUpload = true },
                    )
                    if (pendingPhotos.isNotEmpty()) {
                        Spacer(Modifier.height(10.dp))
                        PendingPhotosCard(
                            files = pendingPhotos,
                            onFlush = {
                                scope.launch {
                                    val n = withContext(Dispatchers.IO) { app.flushPendingPhotos() }
                                    pendingPhotos = withContext(Dispatchers.IO) { PendingPhotos.list(ctx) }
                                    toast(
                                        if (n > 0) "$n 个已上传" else "还是连不上 NAS，已继续留在手机上",
                                    )
                                }
                            },
                            onDiscard = { p ->
                                scope.launch {
                                    withContext(Dispatchers.IO) { PendingPhotos.discard(ctx, p.id) }
                                    app.pendingPhotoChanges.value += 1
                                }
                            },
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    AlbumTabs(active = activeTab, onPick = { activeTab = it })
                    if (allTags.isNotEmpty()) {
                        Spacer(Modifier.height(10.dp))
                        TagFilterRow(allTags, activeTag) { t ->
                            activeTag = if (activeTag == t) "" else t
                        }
                    }
                    if (photos.isNotEmpty()) {
                        Spacer(Modifier.height(10.dp))
                        SearchRow(keyword) { keyword = it }
                        Spacer(Modifier.height(8.dp))
                        GroupSwitch(groupMode) { groupMode = it }
                    }
                    Spacer(Modifier.height(6.dp))
                }

                if (photos.isEmpty()) {
                    item("empty") {
                        EmptyState(
                            failed = listFailed,
                            refreshing = refreshing,
                            onRetry = {
                                scope.launch {
                                    val pid = app.repo.pregnancy()?.id ?: return@launch
                                    refreshing = true
                                    listFailed = false
                                    runCatching { withContext(Dispatchers.IO) { app.api.photoList(pid) } }
                                        .onSuccess { arr ->
                                            for (i in 0 until arr.length()) {
                                                arr.optJSONObject(i)?.let { app.repo.applyServerPhoto(it) }
                                            }
                                        }
                                        .onFailure { listFailed = true }
                                    refreshing = false
                                }
                            },
                            onUpload = { showUpload = true },
                        )
                    }
                } else if (filtered.isEmpty()) {
                    item("filteredEmpty") {
                        Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                Icons.Outlined.CameraAlt,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f),
                                modifier = Modifier.size(56.dp),
                            )
                            Spacer(Modifier.height(12.dp))
                            Text(
                                if (keyword.isNotBlank()) "没有匹配「${keyword.trim()}」的内容"
                                else if (activeTag.isNotEmpty()) "没有「$activeTag」标签的内容"
                                else "「${tabLabel(activeTab)}」分类下还没有内容",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(Modifier.height(10.dp))
                            OutlinedButton(onClick = {
                                activeTab = "all"; activeTag = ""; keyword = ""
                                selectMode = false; selected.clear()
                            }) { Text("查看全部") }
                            Spacer(Modifier.height(10.dp))
                            Text(
                                if (keyword.isNotBlank()) "关键词越短越容易搜到（可以只搜「B超」「9月」「孕27」）"
                                else "相册里还有 ${photos.size} 项，换个分类或标签就能看到",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                } else {
                    grouped.forEach { group ->
                        item("h:${group.key}") {
                            MonthHeader(group.label, group.items.size)
                        }
                        items(group.items, key = { it.id }) { row ->
                            PhotoCard(
                                app = app,
                                row = row,
                                selectMode = selectMode,
                                selected = row.id in selected,
                                onClick = {
                                    if (selectMode) {
                                        if (row.id in selected) selected.remove(row.id) else selected.add(row.id)
                                    } else {
                                        val idx = filtered.indexOfFirst { it.id == row.id }
                                        previewIndex = if (idx >= 0) idx else 0
                                    }
                                },
                                onEdit = { editing = row },
                                onDelete = { deleting = row },
                                onCover = {
                                    scope.launch {
                                        val row2 = row
                                        val want = if (row2.data.intOrNull("is_cover") == 1) 0 else 1
                                        runCatching {
                                            withContext(Dispatchers.IO) {
                                                app.api.photoUpdate(row2.id, JSONObject().put("is_cover", want))
                                            }
                                        }.onSuccess { saved ->
                                            app.repo.applyServerPhoto(saved)
                                            toast(if (want == 1) "已设为相册封面" else "已取消封面")
                                        }.onFailure { toast("设置封面失败：" + (it.message ?: "未知错误"), true) }
                                    }
                                },
                            )
                        }
                    }
                }

                item("footer") {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "图片存在 NAS 上，缩略图会缓存在手机里；视频点开会先下载（进度可见），下完即可播放。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                }
            }

            if (selectMode) {
                BulkBar(
                    count = selected.size,
                    hidden = selected.count { id -> filtered.none { it.id == id } },
                    allVisibleSelected = filtered.isNotEmpty() && filtered.all { it.id in selected },
                    onSelectAll = {
                        if (filtered.all { it.id in selected }) selected.clear()
                        else {
                            selected.clear()
                            selected.addAll(filtered.map { it.id })
                        }
                    },
                    onClear = { selected.clear() },
                    onDelete = { if (selected.isNotEmpty()) confirmBulk = true },
                    onExit = { selectMode = false; selected.clear() },
                    modifier = Modifier.align(Alignment.BottomCenter),
                )
            }
        }
    }

    if (showUpload) {
        UploadDialog(
            app = app,
            onDismiss = { showUpload = false },
            onDone = { msg, long -> toast(msg, long) },
        )
    }

    editing?.let { row ->
        EditDialog(
            app = app,
            row = row,
            onDismiss = { editing = null },
            onDone = { msg -> toast(msg) },
        )
    }

    deleting?.let { row ->
        DeleteOneDialog(
            row = row,
            onDismiss = { deleting = null },
            onConfirm = {
                val id = row.id
                deleting = null
                scope.launch {
                    runCatching { withContext(Dispatchers.IO) { app.api.photoDelete(id) } }
                        .onSuccess {
                            app.repo.forgetPhoto(id)
                            previewIndex = -1
                            toast("删除成功")
                        }
                        .onFailure { toast("删除失败：" + (it.message ?: "未知错误"), true) }
                }
            },
        )
    }

    if (confirmBulk) {
        val picked = photos.filter { it.id in selected }
        val videos = picked.count { it.data.str("media_type") == "video" }
        val images = picked.size - videos
        val covers = picked.count { it.data.intOrNull("is_cover") == 1 }
        ConfirmDialog(
            title = "删除选中的 ${picked.size} 项？",
            body = buildString {
                val parts = buildList {
                    if (images > 0) add("$images 张照片")
                    if (videos > 0) add("$videos 段视频")
                }.joinToString(" · ")
                append("$parts。")
                if (covers > 0) append("其中 $covers 张是纪念相册的封面。")
                append("文件会一起从 NAS 上删除，无法恢复。")
            },
            confirmLabel = "删除",
            onDismiss = { confirmBulk = false },
            onConfirm = {
                confirmBulk = false
                val ids = selected.toList()
                scope.launch {
                    val failed = mutableListOf<String>()
                    ids.forEach { id ->
                        runCatching { withContext(Dispatchers.IO) { app.api.photoDelete(id) } }
                            .onSuccess { app.repo.forgetPhoto(id) }
                            .onFailure { failed.add(id) }
                    }
                    val ok = ids.size - failed.size
                    selected.clear()
                    selected.addAll(failed)
                    if (ok > 0) toast("已删除 $ok 项")
                    if (failed.isNotEmpty()) toast("有 ${failed.size} 项没删掉（网络或服务异常），已留在选中列表里", true)
                    if (app.repo.photos().isEmpty()) {
                        selectMode = false; selected.clear()
                        activeTab = "all"; activeTag = ""; keyword = ""
                    }
                }
            },
        )
    }

    if (previewIndex >= 0 && filtered.isNotEmpty()) {
        val idx = previewIndex.coerceIn(0, filtered.size - 1)
        val row = filtered[idx]
        PreviewDialog(
            app = app,
            row = row,
            index = idx,
            total = filtered.size,
            onDismiss = { previewIndex = -1 },
            onStep = { delta -> previewIndex = ((idx + delta) + filtered.size) % filtered.size },
        )
    }
}

// ---------------- 顶部 ----------------

@Composable
private fun AlbumHeader(
    countText: String,
    hasPhotos: Boolean,
    selectMode: Boolean,
    onToggleSelect: () -> Unit,
    onUpload: () -> Unit,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("孕期相册", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            if (countText.isNotEmpty()) {
                Text(countText, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (hasPhotos) {
            OutlinedButton(onClick = onToggleSelect, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
                Text(if (selectMode) "退出选择" else "选择", style = MaterialTheme.typography.labelMedium)
            }
            Spacer(Modifier.width(8.dp))
        }
        Button(onClick = onUpload, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 4.dp)) {
            Text("上传", style = MaterialTheme.typography.labelMedium)
        }
    }
}

private val ALBUM_TABS = listOf(
    "all" to "📷 全部",
    "maternity" to "🤰 孕妇照",
    "belly" to "🫄 孕肚照",
    "baby" to "👶 婴儿照",
    "video" to "🎬 视频",
)

private fun tabLabel(key: String) = ALBUM_TABS.firstOrNull { it.first == key }?.second?.substringAfter(" ") ?: "全部"

@Composable
private fun AlbumTabs(active: String, onPick: (String) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScrollCompat(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        ALBUM_TABS.forEach { (key, label) ->
            val on = key == active
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                border = if (on) null else BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f)),
                modifier = Modifier.clickable { onPick(key) },
            ) {
                Text(
                    label,
                    style = MaterialTheme.typography.labelMedium,
                    color = if (on) Color.White else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
                )
            }
        }
    }
}

/** 横向滚动：直接套 horizontalScroll；包一层是为了别在文件里到处重复 import */
@Composable
private fun Modifier.horizontalScrollCompat(): Modifier = this.then(
    Modifier.horizontalScroll(rememberScrollState())
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagFilterRow(tags: List<String>, active: String, onPick: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        TagChip("全部标签", active.isEmpty()) { onPick("") }
        tags.forEach { t -> TagChip(t, active.equals(t, true)) { onPick(t) } }
    }
}

@Composable
private fun TagChip(text: String, active: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = if (active) Color.White else MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
        )
    }
}

@Composable
private fun SearchRow(keyword: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = keyword,
        onValueChange = onChange,
        modifier = Modifier.fillMaxWidth(),
        placeholder = { Text("搜描述、标签、日期或孕周（如 B超 / 2026-09 / 孕27）", style = MaterialTheme.typography.bodySmall) },
        leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
        trailingIcon = if (keyword.isNotEmpty()) ({
            TextButton(onClick = { onChange("") }) { Text("清除", style = MaterialTheme.typography.labelSmall) }
        }) else null,
        singleLine = true,
        shape = RoundedCornerShape(12.dp),
    )
}

@Composable
private fun GroupSwitch(mode: String, onChange: (String) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("分组", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(8.dp))
        Row(
            Modifier.clip(RoundedCornerShape(20.dp))
                .background(MaterialTheme.colorScheme.surface),
        ) {
            listOf("month" to "按月", "week" to "按孕周").forEach { (key, label) ->
                val on = mode == key
                Surface(
                    color = if (on) MaterialTheme.colorScheme.primary else Color.Transparent,
                    modifier = Modifier.clickable { onChange(key) },
                ) {
                    Text(
                        label,
                        style = MaterialTheme.typography.labelSmall,
                        color = if (on) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                    )
                }
            }
        }
    }
}

// ---------------- 时间线 ----------------

private data class AlbumGroup(val key: String, val label: String, val sortKey: Int, val items: List<Row>)

private fun groupRows(rows: List<Row>, mode: String): List<AlbumGroup> {
    val map = LinkedHashMap<String, MutableList<Row>>()
    val meta = HashMap<String, Pair<String, Int>>()
    rows.forEach { row ->
        val d = row.data
        if (mode == "week") {
            val week = d.intOrNull("gestational_week")
            val has = week != null && week >= 0
            val key = if (has) "w$week" else "w-unknown"
            map.getOrPut(key) { mutableListOf() }.add(row)
            meta[key] = (if (has) "孕 $week 周" else "未记录孕周") to (if (has) week!! else -1)
        } else {
            val date = (d.str("created_at") ?: "").take(10)
            val y = date.take(4).toIntOrNull() ?: 0
            val m = date.drop(5).take(2).toIntOrNull() ?: 0
            val key = String.format(Locale.US, "%04d-%02d", y, m)
            map.getOrPut(key) { mutableListOf() }.add(row)
            meta[key] = "${y}年${m}月" to (y * 100 + m)
        }
    }
    return map.map { (key, list) ->
        val (label, sortKey) = meta[key] ?: (key to 0)
        AlbumGroup(key, label, sortKey, list.sortedByDescending { (it.data.str("created_at") ?: "") })
    }.sortedByDescending { it.sortKey }
}

@Composable
private fun MonthHeader(label: String, count: Int) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Text(label, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            Text("$count 项", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.height(6.dp))
        Box(
            Modifier.fillMaxWidth().height(2.dp)
                .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.18f)),
        )
    }
}

@Composable
private fun PhotoCard(
    app: AppContainer,
    row: Row,
    selectMode: Boolean,
    selected: Boolean,
    onClick: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onCover: () -> Unit,
) {
    val d = row.data
    val isVideo = d.str("media_type") == "video"
    val isCover = d.intOrNull("is_cover") == 1
    val week = d.intOrNull("gestational_week")
    // 服务端**真的**抽到了首帧才会让 thumbnail_path ≠ file_path（见 video-poster.js 的 fail-closed）；
    // 相等就说明没有封面，此时 /thumbnail 返回的是原 mp4，绝不能去拉（第 42 轮）
    val hasPoster = isVideo && d.str("thumbnail_path") != null && d.str("thumbnail_path") != d.str("file_path")

    Row(Modifier.fillMaxWidth()) {
        // 左侧时间轴：竖直灰线 + 主色圆点（视频点是蓝色，和网页端一致）
        Box(Modifier.width(24.dp).heightIn(min = 148.dp), contentAlignment = Alignment.TopCenter) {
            Box(
                Modifier.width(2.dp).fillMaxHeight().padding(vertical = 0.dp)
                    .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
            )
            Box(
                Modifier.padding(top = 26.dp).size(12.dp).clip(CircleShape)
                    .background(if (isVideo) Pj.c(0xFF4FC3F7) else MaterialTheme.colorScheme.primary),
            )
        }

        Surface(
            modifier = Modifier.weight(1f).padding(bottom = 12.dp),
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(
                if (selectMode && selected) 2.dp else 1.dp,
                if (selectMode && selected) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.outline.copy(alpha = 0.14f),
            ),
        ) {
            Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(
                    Modifier.width(128.dp).height(128.dp).clip(RoundedCornerShape(8.dp))
                        .clickable(onClick = onClick),
                ) {
                    if (isVideo) {
                        VideoThumb(
                            api = app.api,
                            id = row.id,
                            hasServerPoster = hasPoster,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        PhotoImage(
                            api = app.api,
                            id = row.id,
                            full = false,
                            modifier = Modifier.fillMaxSize(),
                            contentScale = ContentScale.Crop,
                        )
                    }
                    if (isVideo) {
                        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.22f)), contentAlignment = Alignment.Center) {
                            Box(
                                Modifier.size(34.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.9f)),
                                contentAlignment = Alignment.Center,
                            ) { Icon(Icons.Outlined.PlayArrow, contentDescription = null, tint = Pj.c(0xFF333333), modifier = Modifier.size(20.dp)) }
                        }
                    }
                    if (isCover) CoverFlag(Modifier.align(Alignment.TopStart))
                    if (selectMode) {
                        Box(
                            Modifier.align(Alignment.TopEnd).padding(6.dp).size(24.dp).clip(CircleShape)
                                .background(if (selected) MaterialTheme.colorScheme.primary else Color.White.copy(alpha = 0.9f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (selected) Icon(Icons.Outlined.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(15.dp))
                        }
                    }
                }

                Column(Modifier.weight(1f)) {
                    Text(
                        cardMeta(d),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    val note = d.str("note")
                    if (!note.isNullOrBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(note, style = MaterialTheme.typography.bodySmall, maxLines = 4)
                    }
                    val tags = tagList(row)
                    if (tags.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        FlowTags(tags)
                    }
                    if (!selectMode) {
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            SmallAction("编辑", onClick = onEdit)
                            SmallAction("删除", danger = true, onClick = onDelete)
                            if (!isVideo) {
                                SmallAction(
                                    if (isCover) "取消封面" else "设为封面",
                                    highlight = isCover,
                                    onClick = onCover,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FlowTags(tags: List<String>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        tags.forEach { t ->
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
            ) {
                Text(
                    t,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                )
            }
        }
    }
}

@Composable
private fun CoverFlag(modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier.padding(6.dp),
        shape = RoundedCornerShape(50),
        color = MaterialTheme.colorScheme.primary,
    ) {
        Text(
            "封面",
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            color = Color.White,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun SmallAction(label: String, danger: Boolean = false, highlight: Boolean = false, onClick: () -> Unit) {
    val base = if (danger) MaterialTheme.colorScheme.error
    else if (highlight) MaterialTheme.colorScheme.primary
    else MaterialTheme.colorScheme.onSurfaceVariant
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, base.copy(alpha = 0.5f)),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = base,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

// ---------------- 批量条 ----------------

@Composable
private fun BulkBar(
    count: Int,
    hidden: Int,
    allVisibleSelected: Boolean,
    onSelectAll: () -> Unit,
    onClear: () -> Unit,
    onDelete: () -> Unit,
    onExit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 12.dp,
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("已选 $count 项", style = MaterialTheme.typography.bodySmall)
                if (hidden > 0) Text("（$hidden 项不在当前筛选）", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                SmallAction(if (allVisibleSelected) "取消全选" else "全选当前", onClick = onSelectAll)
                SmallAction("清空", onClick = onClear)
                SmallAction("删除", danger = true, onClick = onDelete)
                SmallAction("退出", onClick = onExit)
            }
        }
    }
}

// ---------------- 空态 ----------------

@Composable
private fun EmptyState(
    failed: Boolean,
    refreshing: Boolean,
    onRetry: () -> Unit,
    onUpload: () -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().padding(vertical = 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            Icons.Outlined.CameraAlt,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary.copy(alpha = 0.4f),
            modifier = Modifier.size(64.dp),
        )
        Spacer(Modifier.height(14.dp))
        when {
            refreshing -> {
                Text("正在加载照片…", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
            }
            failed -> {
                Text("照片没能加载出来", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                Text("网络或服务暂时不可用 —— 这不代表相册是空的", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(14.dp))
                OutlinedButton(onClick = onRetry) { Text("重新加载") }
            }
            else -> {
                Text("记录你珍贵的孕期时光", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(14.dp))
                Button(onClick = onUpload) { Text("上传第一张照片") }
                Spacer(Modifier.height(12.dp))
                Text(
                    "支持 JPG、PNG、WebP、GIF、BMP、HEIC/HEIF 与常见视频格式",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

// ---------------- 上传 ----------------

private data class PendingFile(val uri: Uri, val mime: String, val isVideo: Boolean, val size: Long, val name: String)

/** 网页端 `fileSizeText` 的同一口径：≥1MB 用一位小数 MB，否则取整 KB（最小 1 KB） */
/**
 * 「待上传 N 张」（第 77 轮）。与产检页的「待上传报告」同一套视觉：浅琥珀底 + 细边，
 * 一条说明 + 每条文件的文件名/大小/上次失败原因 + 「丢弃」。
 *
 * 不放进时间线是有意的：时间线里只有「NAS 上已有的照片」，队列里的还没上去，
 * 混在一起会让人以为已经传好了。
 */
@Composable
private fun PendingPhotosCard(
    files: List<PendingPhoto>,
    onFlush: () -> Unit,
    onDiscard: (PendingPhoto) -> Unit,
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
                    "📤 待上传照片/视频 ${files.size} 个",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = CkAttnInk,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onFlush) { Text("立即上传", fontSize = 12.sp, color = CkAttnInk) }
            }
            Text(
                "断网时先存在手机上，同步一连通就自动补传（文件本身不上同步队列，走相册上传接口）",
                style = MaterialTheme.typography.bodySmall,
                color = CkAttnInk,
            )
            files.forEach { p ->
                Row(
                    Modifier.fillMaxWidth().padding(top = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            p.displayName + " · " + formatFileSize(p.bytes),
                            style = MaterialTheme.typography.bodySmall,
                            // 卡片底色是固定的米黄（CkAttnBg），深色主题下 onSurface 会变成浅色字，
                            // 在米黄底上几乎看不见 —— 这类「固定底色卡」里的正文一律用固定深色墨 CkAttnInk。
                            color = CkAttnInk,
                            maxLines = 1,
                            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                        )
                        Text(
                            (if (p.mediaType == "video") "视频" else "照片") +
                                (p.photoDate?.let { " · $it" } ?: "") +
                                (p.note?.let { " · $it" } ?: "") +
                                (p.lastError?.let { " · 上次失败：$it" } ?: ""),
                            style = MaterialTheme.typography.bodySmall,
                            color = CkInk3,
                            maxLines = 1,
                            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                        )
                    }
                    TextButton(onClick = { onDiscard(p) }) { Text("丢弃", fontSize = 12.sp, color = CkDanger) }
                }
            }
        }
    }
}

private fun formatFileSize(size: Long): String {
    if (size < 0) return "大小未知"
    val mb = size / 1024.0 / 1024.0
    return if (mb >= 1) String.format("%.1f MB", mb) else "${maxOf(1, Math.round(size / 1024.0)).toLong()} KB"
}

@Composable
private fun UploadDialog(app: AppContainer, onDismiss: () -> Unit, onDone: (String, Boolean) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val files = remember { mutableStateListOf<PendingFile>() }
    var photoType by remember { mutableStateOf("belly") }
    var date by remember { mutableStateOf(Dates.todayStr()) }
    var tags by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var uploading by remember { mutableStateOf(false) }
    var progress by remember { mutableIntStateOf(0) }
    var curIdx by remember { mutableIntStateOf(0) }
    var batchTotal by remember { mutableIntStateOf(0) }
    var datePick by remember { mutableStateOf<String?>(null) }

    val MAX = 100L * 1024 * 1024

    fun addPicked(uris: List<Uri>, forceVideo: Boolean) {
        if (uris.isEmpty()) return
        val resolver = ctx.contentResolver
        uris.forEach { uri ->
            val mime = resolver.getType(uri) ?: if (forceVideo) "video/mp4" else "image/jpeg"
            val video = forceVideo || mime.startsWith("video/")
            val size = runCatching {
                resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
            }.getOrDefault(-1L)
            // 文件名要显示在「已选 1 个文件（xxx.png · 330 KB）」和失败汇总里
            val name = runCatching {
                resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
            }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: "文件"
            if (size > MAX) {
                onDone("$name 过大（${String.format("%.1f", size / 1024.0 / 1024.0)} MB），最大 100MB —— 已跳过", true)
                return@forEach
            }
            files.add(PendingFile(uri, mime, video, size, name))
        }
    }

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) {
        addPicked(it, forceVideo = false)
    }
    val videoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) {
        addPicked(it, forceVideo = true)
    }

    Dialog(onDismissRequest = { if (!uploading) onDismiss() }) {
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
            Column(
                Modifier.fillMaxWidth(0.94f).heightIn(max = 640.dp).verticalScroll(rememberScrollState()).padding(20.dp),
            ) {
                Text("上传照片/视频", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(12.dp))

                Text("选择文件", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { imagePicker.launch("image/*") }, enabled = !uploading) { Text("选照片") }
                    OutlinedButton(onClick = { videoPicker.launch("video/*") }, enabled = !uploading) { Text("选视频") }
                }
                if (files.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "已选 ${files.size} 个文件" + if (files.size == 1) {
                            "（${files[0].name} · ${formatFileSize(files[0].size)}）"
                        } else {
                            "（合计 ${formatFileSize(files.sumOf { if (it.size > 0) it.size else 0L })}）"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Spacer(Modifier.height(6.dp))
                Surface(color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f), shape = RoundedCornerShape(8.dp)) {
                    Column(Modifier.padding(8.dp)) {
                        // 三行与网页端 `format-hint` 一致：照片 / 视频各带一个加粗标签，第三行是灰字补充
                        FormatHintLine(
                            "照片",
                            "JPG、PNG、WebP、GIF、BMP、HEIC/HEIF —— iPhone 拍的 HEIC 会自动转成 JPG 保存（原图保留）",
                        )
                        FormatHintLine(
                            "视频",
                            "MP4、MOV、WebM、M4V 等常见格式，单个文件最大 100MB",
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(
                            "iPhone 录的 HEVC 视频（.MOV）在电脑浏览器上放不起来，手机上或下载后可正常观看；TIFF 图片暂不支持（浏览器无法预览）",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f),
                        )
                    }
                }
                if (uploading) {
                    Spacer(Modifier.height(10.dp))
                    LinearProgressIndicator(
                        progress = { progress / 100f },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        (if (batchTotal > 1) "第 ${minOf(curIdx + 1, batchTotal)}/$batchTotal 个 · " else "") +
                            "正在上传 $progress% —— 视频较大时请稍等，不要关闭页面",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                Spacer(Modifier.height(14.dp))
                Text("分类", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                ChipSelector(
                    options = PHOTO_TYPE_OPTIONS,
                    selected = photoType,
                    onSelect = { photoType = it },
                )

                Spacer(Modifier.height(12.dp))
                Text("日期", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedButton(onClick = { datePick = date }, enabled = !uploading) {
                    Text(date)
                }

                Spacer(Modifier.height(12.dp))
                Text("标签（可选）", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                QuickTags(tags) { tags = it }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = tags,
                    onValueChange = { v -> tags = v; if (v.isBlank()) tags = "" },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("自定义标签，用逗号分隔（如 孕肚,胎心,四维）", style = MaterialTheme.typography.bodySmall) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                )
                Text("最多 8 个，每个 16 字以内；相册顶部会按标签筛选", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

                Spacer(Modifier.height(12.dp))
                Text("描述", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("添加描述（可选）", style = MaterialTheme.typography.bodySmall) },
                    minLines = 2,
                    shape = RoundedCornerShape(12.dp),
                )

                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onDismiss, enabled = !uploading, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(
                        onClick = {
                            if (files.isEmpty()) { onDone("请先选择要上传的文件", false); return@Button }
                            val pid = app.repo.pregnancy()?.id
                            if (pid == null) { onDone("请先在首页创建孕期档案，再来上传", true); return@Button }
                            val batch = files.toList()
                            val st = app.repo.currentWeek()
                            uploading = true
                            batchTotal = batch.size
                            curIdx = 0
                            progress = 0
                            scope.launch {
                                var done = 0
                                var queued = 0
                                val failed = mutableListOf<PendingFile>()
                                val reasons = mutableListOf<String>()
                                batch.forEachIndexed { i, f ->
                                    curIdx = i
                                    progress = 0
                                    // 读到的字节留着：网络类失败要原地入「先存手机」队列，
                                    // 不能因为网断了就让用户重新去系统相册里挑一遍（第 77 轮）
                                    var bytes: ByteArray? = null
                                    try {
                                        bytes = withContext(Dispatchers.IO) {
                                            ctx.contentResolver.openInputStream(f.uri)?.use { it.readBytes() }
                                        } ?: throw IllegalStateException("读不到这个文件（可能已被移动或没有权限）")
                                        if (bytes.size > MAX) throw IllegalStateException("文件超过 100MB")
                                        val extra = buildMap {
                                            put("media_type", if (f.isVideo) "video" else "image")
                                            put("photo_date", date)
                                            if (note.isNotBlank()) put("note", note.trim())
                                            if (tags.isNotBlank()) put("tags", tags.trim())
                                            st?.let { (w, d) ->
                                                put("gestational_week", w.toString())
                                                put("gestational_day", d.toString())
                                            }
                                        }
                                        val saved = withContext(Dispatchers.IO) {
                                            app.api.uploadPhoto(
                                                pid, photoType, "photo.${uploadExt(f.name, f.mime)}", f.mime, bytes, extra,
                                                onProgress = { pct -> progress = pct },
                                            )
                                        }
                                        app.repo.applyServerPhoto(saved)
                                        done += 1
                                    } catch (e: Exception) {
                                        val body = bytes
                                        val networkish = e is java.io.IOException ||
                                            (e is com.xiaoke799.pregnancyjournal.net.ApiException && e.httpCode == 0)
                                        // 没连上（超时/拒连/组网通道没建好）：先落盘进队列，联网后自动补传。
                                        // 服务端明确拒绝（4xx，如扩展名不对）不算网络问题，照旧逐张报原因。
                                        val stored = if (networkish && body != null) {
                                            withContext(Dispatchers.IO) {
                                                PendingPhotos.enqueue(
                                                    ctx = ctx,
                                                    pregnancyId = pid,
                                                    photoType = photoType,
                                                    fileName = "photo.${uploadExt(f.name, f.mime)}",
                                                    displayName = f.name,
                                                    mime = f.mime,
                                                    bytes = body,
                                                    mediaType = if (f.isVideo) "video" else "image",
                                                    photoDate = date,
                                                    note = note.trim().ifBlank { null },
                                                    tags = tags.trim().ifBlank { null },
                                                    gestWeek = st?.first,
                                                    gestDay = st?.second,
                                                )
                                            }
                                        } else {
                                            null
                                        }
                                        if (stored != null) {
                                            queued += 1
                                        } else {
                                            // 逐张记账：网页端是「文件名（人话原因）」用「；」串起来，一张失败不影响其余
                                            reasons.add("${f.name}（${e.message ?: "未知原因"}）")
                                            failed.add(f)
                                        }
                                    }
                                }
                                uploading = false
                                progress = 0
                                batchTotal = 0
                                if (queued > 0) app.pendingPhotoChanges.value += 1
                                if (failed.isNotEmpty()) {
                                    files.clear(); files.addAll(failed)
                                    // 两类失败要分开说：入队的（联网后自动补传）和 4xx 被服务端拒收的
                                    // （字节没落盘、队列里也没有）。第 79 轮实测发现旧文案把二者混成
                                    // 「已留在待传列表」，可队列其实是空的——用户关掉窗口就再也找不到。
                                    val retryHint = if (queued > 0) {
                                        "这几个已留在待传列表，再点一次「上传」只重试它们" +
                                            "；另有 $queued 个已先存在手机上，联网后自动补传"
                                    } else {
                                        "这些文件没有被存到手机上（服务端明确拒收），" +
                                            "换成 JPEG / PNG 或从下方列表里去掉后再传"
                                    }
                                    onDone(
                                        "有 ${failed.size} 个没传上去：${reasons.joinToString("；")}。$retryHint",
                                        true,
                                    )
                                } else if (queued > 0) {
                                    files.clear()
                                    onDismiss()
                                    onDone(
                                        (if (done > 0) "$done 个已上传，" else "") +
                                            "$queued 个已先存在手机上，联网后自动补传",
                                        false,
                                    )
                                } else {
                                    files.clear()
                                    onDismiss()
                                    onDone(if (batch.size > 1) "$done 个文件上传成功" else "上传成功", false)
                                }
                            }
                        },
                        enabled = files.isNotEmpty() && !uploading,
                        modifier = Modifier.weight(1f),
                    ) {
                        // 网页端是 n-button 的 loading 态：转圈 + 文案不动
                        if (uploading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Spacer(Modifier.width(6.dp))
                        }
                        Text("上传")
                    }
                }
            }
        }
    }

    datePick?.let { raw ->
        PjDatePopup(raw, onDismiss = { datePick = null }) { picked ->
            date = picked
            datePick = null
        }
    }
}

private val PHOTO_TYPE_OPTIONS = listOf(
    "maternity" to "🤰 孕妇照",
    "belly" to "🫄 孕肚照",
    "baby" to "👶 婴儿照",
)

/** 网页端 `format-hint` 的一行：`<span class="fh-label">照片</span>JPG、PNG…`，标签加粗、正文灰字 */
@Composable
private fun FormatHintLine(label: String, text: String) {
    val bold = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.86f)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.labelSmall
    val annotated = buildAnnotatedString {
        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = bold)) { append(label) }
        append(" ")
        withStyle(SpanStyle(color = muted)) { append(text) }
    }
    Text(annotated, style = small)
}

private val QUICK_TAGS = listOf("孕肚", "B超", "胎心", "四维", "第一次", "婴儿房")

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickTags(current: String, onChange: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        QUICK_TAGS.forEach { t ->
            TagChip(t, splitTags(current).any { it.equals(t, true) }) { onChange(toggleTagText(current, t)) }
        }
    }
}

// ---------------- 编辑 ----------------

@Composable
private fun EditDialog(app: AppContainer, row: Row, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val d = row.data
    var photoType by remember { mutableStateOf(d.str("photo_type") ?: "belly") }
    var date by remember { mutableStateOf((d.str("created_at") ?: "").take(10)) }
    var tags by remember { mutableStateOf(tagList(row).joinToString(",")) }
    var note by remember { mutableStateOf(d.str("note") ?: "") }
    var saving by remember { mutableStateOf(false) }
    var datePick by remember { mutableStateOf<String?>(null) }

    Dialog(onDismissRequest = { if (!saving) onDismiss() }) {
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
            Column(
                Modifier.fillMaxWidth(0.94f).heightIn(max = 620.dp).verticalScroll(rememberScrollState()).padding(20.dp),
            ) {
                Text("编辑照片信息", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(12.dp))

                Text("日期", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedButton(onClick = { datePick = date }, enabled = !saving) { Text(date) }

                Spacer(Modifier.height(12.dp))
                Text("分类", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                ChipSelector(options = PHOTO_TYPE_OPTIONS, selected = photoType, onSelect = { photoType = it })

                Spacer(Modifier.height(12.dp))
                Text("标签（可选）", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                QuickTags(tags) { tags = it }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = tags,
                    onValueChange = { tags = it },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("用逗号分隔，留空 = 清空全部标签", style = MaterialTheme.typography.bodySmall) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                )

                Spacer(Modifier.height(12.dp))
                Text("描述", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                    shape = RoundedCornerShape(12.dp),
                )

                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onDismiss, enabled = !saving, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(
                        onClick = {
                            saving = true
                            scope.launch {
                                val body = JSONObject().apply {
                                    put("photo_date", date)
                                    put("note", note)
                                    put("photo_type", photoType)
                                    // 空串 = 显式清空（服务端 serializeTags 会落 NULL），与「没传」区分
                                    put("tags", tags)
                                }
                                runCatching { withContext(Dispatchers.IO) { app.api.photoUpdate(row.id, body) } }
                                    .onSuccess {
                                        app.repo.applyServerPhoto(it)
                                        saving = false
                                        onDismiss()
                                        onDone("保存成功")
                                    }
                                    .onFailure {
                                        saving = false
                                        onDone("保存失败：" + (it.message ?: "未知错误"))
                                    }
                            }
                        },
                        enabled = !saving,
                        modifier = Modifier.weight(1f),
                    ) { Text(if (saving) "保存中…" else "保存") }
                }
            }
        }
    }

    datePick?.let { raw ->
        PjDatePopup(raw, onDismiss = { datePick = null }) { picked ->
            date = picked
            datePick = null
        }
    }
}

@Composable
private fun DeleteOneDialog(row: Row, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val d = row.data
    val isVideo = d.str("media_type") == "video"
    val whenText = Dates.parseDate(d.str("created_at"))
        ?.let { "${it.year}年${it.monthValue}月${it.dayOfMonth}日" }
        ?: (d.str("created_at") ?: "").take(10)
    val week = d.intOrNull("gestational_week")?.let { " · 孕${it}周" } ?: ""
    val note = (d.str("note") ?: "").trim().let { if (it.length > 20) it.take(20) + "…" else it }
    val cover = d.intOrNull("is_cover") == 1
    ConfirmDialog(
        title = if (isVideo) "删除这段视频？" else "删除这张照片？",
        body = "${whenText}${week}" + (if (note.isNotBlank()) " · $note" else "") + "。" +
            (if (cover) "这是纪念相册的封面。" else "") + "文件会一起从 NAS 上删除，无法恢复。",
        confirmLabel = "删除",
        onDismiss = onDismiss,
        onConfirm = onConfirm,
    )
}

@Composable
private fun ConfirmDialog(
    title: String,
    body: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
            Column(Modifier.fillMaxWidth(0.9f).padding(20.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(10.dp))
                Text(body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(18.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onDismiss, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(onClick = onConfirm, modifier = Modifier.weight(1f)) { Text(confirmLabel) }
                }
            }
        }
    }
}

// ---------------- 预览 ----------------

@Composable
private fun PreviewDialog(
    app: AppContainer,
    row: Row,
    index: Int,
    total: Int,
    onDismiss: () -> Unit,
    onStep: (Int) -> Unit,
) {
    val d = row.data
    val isVideo = d.str("media_type") == "video"
    val week = d.intOrNull("gestational_week")
    val isCover = d.intOrNull("is_cover") == 1
    val hasPoster = isVideo && d.str("thumbnail_path") != null && d.str("thumbnail_path") != d.str("file_path")
    var dragX by remember { mutableStateOf(0f) }

    // ── 视频：点开先下到 cacheDir 再本地播（MediaPlayer 带不上 HMAC 头，见 VideoPlayer 注释）
    val ctx = LocalContext.current
    val videoFile = remember(row.id) {
        val ext = (d.str("file_path") ?: "").substringAfterLast('.', "mp4").takeIf { it.length in 2..5 } ?: "mp4"
        java.io.File(java.io.File(ctx.cacheDir, "videos"), "${row.id}.$ext")
    }
    var videoReady by remember(row.id) { mutableStateOf(videoFile.exists() && videoFile.length() > 0) }
    var videoLoading by remember(row.id) { mutableStateOf(false) }
    var videoProgress by remember(row.id) { mutableIntStateOf(0) }
    var videoError by remember(row.id) { mutableStateOf<String?>(null) }
    var imageFailed by remember(row.id) { mutableStateOf(false) }
    var saving by remember(row.id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    /**
     * 网页端的「下载原文件 / 下载视频」是 `<a download>`；手机上等价于把字节落到系统「下载」
     * （`MediaStore.Downloads`，与产检导出同一个 `saveToDownloads`）。视频已经下过就用缓存那份，
     * 没下过（比如放不出来、缓存被淘汰）就在这次点击里补拉。
     */
    fun downloadOriginal() {
        if (saving) return
        saving = true
        scope.launch {
            val name = downloadName(d, row.id)
            val mime = mimeForName(name)
            val path = withContext(Dispatchers.IO) {
                runCatching {
                    val src = if (isVideo && videoFile.exists() && videoFile.length() > 0) videoFile else {
                        val tmp = java.io.File(ctx.cacheDir, "dl_${row.id}.${name.substringAfterLast('.')}")
                        if (isVideo) app.api.photoDownloadTo(row.id, tmp) { done, total ->
                            if (total > 0) videoProgress = ((done * 100) / total).toInt().coerceIn(0, 100)
                        } else tmp.writeBytes(app.api.photoFile(row.id))
                        tmp
                    }
                    val saved = saveToDownloads(ctx, src, name, mime)
                    if (src != videoFile) runCatching { src.delete() }
                    saved
                }
            }
            saving = false
            val msg = path.getOrNull()?.let { "已保存到「$it」" }
                ?: "保存失败：${path.exceptionOrNull()?.message ?: "未知错误"}"
            Toast.makeText(ctx, msg, Toast.LENGTH_LONG).show()
        }
    }

    LaunchedEffect(row.id, isVideo) {
        if (!isVideo || videoReady || videoLoading) return@LaunchedEffect
        videoLoading = true
        videoProgress = 0
        val result = withContext(Dispatchers.IO) {
            // 进下载前先按上限淘汰旧缓存（网页端没有这一步，因为文件留在用户机器上；
            // 手机 cacheDir 不清会一直涨，见下方 pruneVideoCache 注释）
            pruneVideoCache(ctx, keep = videoFile)
            runCatching {
                app.api.photoDownloadTo(row.id, videoFile) { done, total ->
                    if (total > 0) videoProgress = ((done * 100) / total).toInt().coerceIn(0, 100)
                }
            }
        }
        videoLoading = false
        result.onSuccess {
            videoReady = true
            videoFile.setLastModified(System.currentTimeMillis())
            // 服务端没抽到封面（这台 NAS 没 ffmpeg）时，趁视频已经在本地抽一帧存成卡片封面：
            // 以后再进相册这张卡既不用重下整段，也不再是灰瓦片（第 42 轮）
            if (!hasPoster && withContext(Dispatchers.IO) { VideoPosters.capture(ctx, videoFile, row.id) }) {
                PhotoImages.bumpPosterVersion()
            }
        }.onFailure { videoError = it.message ?: "视频下载失败" }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        // 大图预览的遮罩必须始终是黑：网页端 `html.dark` 也不改这一层。
        // 第 50 轮实拍发现它套了 Pj.c 之后，深色下 0x000000 被「深底提亮」算法算成近白，
        // 整屏变成白色薄纱，压在上面的白字（张数 / 关闭 / 日期）几乎读不出来。
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.95f))) {
            Column(Modifier.fillMaxSize().padding(top = 28.dp, bottom = 18.dp)) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spacer(Modifier.weight(1f))
                    Text("${index + 1} / $total", color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.labelMedium)
                    Spacer(Modifier.width(8.dp))
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Outlined.Close, contentDescription = "关闭", tint = Color.White)
                    }
                }
                Box(
                    Modifier.weight(1f).fillMaxWidth()
                        .pointerInput(row.id, total) {
                            detectHorizontalDragGestures(
                                onDragEnd = {
                                    if (dragX > 80f) onStep(-1) else if (dragX < -80f) onStep(1)
                                    dragX = 0f
                                },
                                onHorizontalDrag = { _, delta -> dragX += delta },
                            )
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    if (isVideo) {
                        val err = videoError
                        when {
                            // ⚠️ 顺序很要紧：`videoReady` 只是「文件下完了」，**不代表放得出来**。
                            // 之前把 videoReady 放在最前，MediaPlayer 解不了码时错误被吞进播放器内部，
                            // 屏幕上永远停在「准备中…」（本轮真机踩过，坏掉的是网页端一样会走兜底的场景）。
                            err != null -> {
                                // 对齐网页端 `<video @error>` 的兜底：放不出来就明说，不假装成功
                                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                                    Box(Modifier.width(180.dp).aspectRatio(1f).clip(RoundedCornerShape(12.dp))) {
                                        VideoThumb(app.api, row.id, hasServerPoster = hasPoster, modifier = Modifier.fillMaxSize())
                                        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.35f)), contentAlignment = Alignment.Center) {
                                            Icon(Icons.Outlined.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(46.dp))
                                        }
                                    }
                                    Spacer(Modifier.height(14.dp))
                                    Text("这段视频这台手机放不出来：$err", color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.bodySmall)
                                    Spacer(Modifier.height(4.dp))
                                    Text("常见于 iPhone 录制的 HEVC / H.265：网页端浏览器多半也播不了，下载到本地用播放器能看。", color = Color.White.copy(alpha = 0.6f), style = MaterialTheme.typography.labelSmall)
                                    Spacer(Modifier.height(10.dp))
                                    DownloadLink("下载视频", saving = saving) { downloadOriginal() }
                                    Spacer(Modifier.height(2.dp))
                                    Text("（用手机或 VLC 等本地播放器打开）", color = Color.White.copy(alpha = 0.55f), style = MaterialTheme.typography.labelSmall)
                                }
                            }
                            videoReady -> {
                                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
                                    VideoPlayer(
                                        file = videoFile,
                                        modifier = Modifier.fillMaxWidth(),
                                        onError = { msg -> videoError = msg },
                                    )
                                }
                            }
                            else -> {
                                // 还没下完：封面 + 进度（视频常有几十 MB，必须有可见的「在传」）
                                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                                    Box(Modifier.width(180.dp).aspectRatio(1f).clip(RoundedCornerShape(12.dp))) {
                                        VideoThumb(app.api, row.id, hasServerPoster = hasPoster, modifier = Modifier.fillMaxSize())
                                        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.3f)), contentAlignment = Alignment.Center) {
                                            Icon(Icons.Outlined.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(46.dp))
                                        }
                                    }
                                    Spacer(Modifier.height(14.dp))
                                    LinearProgressIndicator(
                                        progress = { if (videoLoading) videoProgress / 100f else 0f },
                                        modifier = Modifier.width(180.dp),
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                    Spacer(Modifier.height(8.dp))
                                    Text(
                                        if (videoLoading) "视频加载中 $videoProgress% —— 下完就能在手机上直接看" else "准备播放…",
                                        color = Color.White.copy(alpha = 0.85f),
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                            }
                        }
                    } else {
                        if (imageFailed) {
                            // 对齐网页端 `imagePreviewFailed` 那条兜底：预览不了就明说，并且给原文件
                            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                                Icon(
                                    Icons.Outlined.BrokenImage,
                                    contentDescription = null,
                                    tint = Color.White.copy(alpha = 0.5f),
                                    modifier = Modifier.size(40.dp),
                                )
                                Spacer(Modifier.height(10.dp))
                                Text("这个文件在这台手机上预览不了", color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.bodySmall)
                                Spacer(Modifier.height(4.dp))
                                Text("可能是文件已丢失，或该格式不支持（如 TIFF）", color = Color.White.copy(alpha = 0.6f), style = MaterialTheme.typography.labelSmall)
                                Spacer(Modifier.height(10.dp))
                                DownloadLink("下载原文件", saving = saving) { downloadOriginal() }
                            }
                        } else {
                            PhotoImage(
                                app.api, row.id, full = true,
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                                contentScale = ContentScale.Fit,
                                onResult = { ok -> imageFailed = !ok },
                            )
                        }
                    }
                    if (total > 1) {
                        IconButton(
                            onClick = { onStep(-1) },
                            modifier = Modifier.align(Alignment.CenterStart).background(Color.Black.copy(alpha = 0.35f), CircleShape),
                        ) { Text("‹", color = Color.White, fontSize = 28.sp) }
                        IconButton(
                            onClick = { onStep(1) },
                            modifier = Modifier.align(Alignment.CenterEnd).background(Color.Black.copy(alpha = 0.35f), CircleShape),
                        ) { Text("›", color = Color.White, fontSize = 28.sp) }
                    }
                }
                Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            previewTitle(d),
                            color = Color.White,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                        )
                        if (isCover) {
                            Spacer(Modifier.width(8.dp))
                            Surface(shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.primary) {
                                Text("封面", color = Color.White, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp))
                            }
                        }
                    }
                    val note = d.str("note")
                    if (!note.isNullOrBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(note, color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.bodySmall, maxLines = 3)
                    }
                    val tags = tagList(row)
                    if (tags.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            tags.take(6).forEach { t ->
                                Surface(shape = RoundedCornerShape(10.dp), color = Color.White.copy(alpha = 0.14f)) {
                                    Text(t, color = Color.White, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp))
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        photoTypeLabel(d.str("photo_type")),
                        color = Color.White.copy(alpha = 0.6f),
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
    }
}

// ---------------- 工具 ----------------

/** 网页端 `.preview-download`：主色、14px、无下划线、上边距 12px —— 兜底分支里唯一可点的出口。 */
@Composable
private fun DownloadLink(text: String, saving: Boolean, onClick: () -> Unit) {
    Text(
        if (saving) "正在保存…" else text,
        color = if (saving) MaterialTheme.colorScheme.primary.copy(alpha = 0.6f) else MaterialTheme.colorScheme.primary,
        style = MaterialTheme.typography.bodySmall,
        fontWeight = FontWeight.Medium,
        modifier = Modifier
            .clickable(enabled = !saving) { onClick() }
            .padding(horizontal = 6.dp, vertical = 4.dp),
    )
}

/**
 * 「下载原文件 / 下载视频」落盘时的文件名。
 * 网页端 `<a download>` 用 URL 末段（服务端 id + 扩展名），手机上给个能认出来的名字：
 * `孕程记_20261215_ab12cd34.mp4`。
 */
private fun downloadName(d: JSONObject, rowId: String): String {
    val date = (d.str("created_at") ?: "").take(10).replace("-", "").ifBlank { "未知日期" }
    val rawExt = (d.str("file_path") ?: "").substringAfterLast('.', "")
    val ext = rawExt.takeIf { it.length in 2..5 && it.all { c -> c.isLetterOrDigit() } }
        ?: if (d.str("media_type") == "video") "mp4" else "jpg"
    return "孕程记_${date}_${rowId.take(8)}.$ext"
}

private fun mimeForName(name: String): String = when (name.substringAfterLast('.', "").lowercase()) {
    "mp4" -> "video/mp4"
    "mov" -> "video/quicktime"
    "webm" -> "video/webm"
    "m4v" -> "video/x-m4v"
    "3gp" -> "video/3gpp"
    "png" -> "image/png"
    "webp" -> "image/webp"
    "gif" -> "image/gif"
    "heic", "heif" -> "image/heic"
    "tif", "tiff" -> "image/tiff"
    else -> "image/jpeg"
}

/**
 * `cacheDir/videos` 的容量上限 —— 这一条是 **App 独有**，网页端没有对应逻辑：
 * 浏览器只往用户自己的磁盘存，手机 cacheDir 却会被「点开看一段」慢慢撑大。
 *
 * 口径：最多 200MB 或 8 段，超了按 `lastModified` 从最旧删；`keep` 是这次正要写进去的那份，
 * 永远不删。只清 cacheDir 里的临时副本，NAS 上的原件与相册数据都不动。
 */
private const val VIDEO_CACHE_MAX_BYTES = 200L * 1024 * 1024
private const val VIDEO_CACHE_MAX_FILES = 8

internal fun pruneVideoCache(ctx: Context, keep: File? = null) {
    val dir = File(ctx.cacheDir, "videos")
    if (!dir.exists()) return
    val others = dir.listFiles()?.filter { it.isFile && it != keep }?.sortedBy { it.lastModified() } ?: return
    var total = others.sumOf { it.length() } + (keep?.takeIf { it.exists() }?.length() ?: 0L)
    var count = others.size + (if (keep != null && keep.exists()) 1 else 0)
    if (total <= VIDEO_CACHE_MAX_BYTES && count <= VIDEO_CACHE_MAX_FILES) return
    for (f in others) {
        if (total <= VIDEO_CACHE_MAX_BYTES && count <= VIDEO_CACHE_MAX_FILES) break
        val len = f.length()
        if (f.delete()) {
            total -= len
            count -= 1
        }
    }
}

private fun cardMeta(d: JSONObject): String {
    val date = (d.str("created_at") ?: "").take(10)
    val md = if (date.length >= 10) "${date.substring(5, 7)}/${date.substring(8, 10)}" else date
    val week = d.intOrNull("gestational_week")
    return md + if (week != null && week >= 0) " · 孕${week}周" else ""
}

private fun previewTitle(d: JSONObject): String {
    val date = Dates.parseDate(d.str("created_at"))
    val head = if (date != null) "${date.year}年${String.format(Locale.US, "%02d", date.monthValue)}月${String.format(Locale.US, "%02d", date.dayOfMonth)}日" else (d.str("created_at") ?: "").take(10)
    val week = d.intOrNull("gestational_week")
    return head + if (week != null && week >= 0) " · 孕${week}周" else ""
}

private fun photoTypeLabel(type: String?): String = when (type) {
    "maternity" -> "🤰 孕妇照"
    "belly" -> "🫄 孕肚照"
    "baby" -> "👶 婴儿照"
    else -> type ?: "孕期照片"
}

private fun tagList(row: Row): List<String> = splitTags(row.data.str("tags")).take(8)

private fun splitTags(raw: String?): List<String> =
    (raw ?: "").split(Regex("[,，、;；|]")).map { it.trim() }.filter { it.isNotEmpty() }

private fun toggleTagText(current: String, t: String): String {
    val list = splitTags(current).toMutableList()
    val idx = list.indexOfFirst { it.equals(t, true) }
    if (idx >= 0) list.removeAt(idx) else if (list.size < 8) list.add(t)
    return list.joinToString(",")
}

/** 与服务端 `services/photo-tags.js` 的口径一致：最多 8 个、每个 16 字 */
private fun matchKeyword(row: Row, keyword: String): Boolean {
    val words = keyword.trim().lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
    if (words.isEmpty()) return true
    val d = row.data
    val date = (d.str("created_at") ?: "").take(10)
    val md = if (date.length >= 10) "${date.substring(5, 7)}月${date.substring(8, 10)}日" else ""
    val type = d.str("photo_type") ?: ""
    val week = d.intOrNull("gestational_week")
    val hay = listOf(
        d.str("note") ?: "",
        tagList(row).joinToString(" "),
        date,
        md,
        type,
        photoTypeLabel(type),
        if (week != null) "孕${week}周" else "",
        if (d.str("media_type") == "video") "视频" else "照片",
        if (d.intOrNull("is_cover") == 1) "封面" else "",
    ).joinToString(" ").lowercase()
    return words.all { hay.contains(it) }
}

/**
 * 上传时用的扩展名：**优先沿用文件名本身的扩展名**（网页端直接把 `File` 塞进 FormData，
 * 服务端按 `originalname` 取扩展名，所以 iPhone 的 `.MOV` 在网页端就存成 `.mov`）。
 *
 * 早先这里只按 mimetype 推（`extForMime`），后果是 `.mov` / `.MOV` / `.m4v` 一律被写成 `.mp4`：
 * 同一段视频网页端是 `.mov`、手机上变 `.mp4`，两端下载名不一致；`.mov` 走 QuickTime 分支
 * 也从没被真机验过（Android 的 MediaStore 会把 QuickTime 容器报成 `video/mp4`，
 * 光看 mime 根本拿不到 `video/quicktime` —— 见第 57 轮）。扩展名不在白名单里才回落到 mime。
 */
private val UPLOAD_EXTS = setOf(
    // 与服务端 `IMAGE_EXTS` / `VIDEO_EXTS` 一致
    "jpg", "jpeg", "jfif", "png", "webp", "gif", "bmp", "heic", "heif", "svg",
    "mp4", "webm", "mov", "avi", "ogg", "mkv", "flv", "wmv", "m4v",
    "3gp", "3g2", "mts", "m2ts", "ts", "vob", "rm", "rmvb", "asf",
)

internal fun uploadExt(name: String, mime: String): String {
    val ext = name.substringAfterLast('.', "").lowercase()
    return if (ext in UPLOAD_EXTS) ext else extForMime(mime)
}

/** 与服务端 `_isAllowedMedia` 的允许列表一致；文件名只用来取扩展名 */
private fun extForMime(mime: String): String = when (mime.lowercase()) {
    "image/png" -> "png"
    "image/webp" -> "webp"
    "image/gif" -> "gif"
    "image/bmp" -> "bmp"
    "image/heic" -> "heic"
    "image/heif" -> "heif"
    "video/webm" -> "webm"
    "video/quicktime" -> "mov"
    "video/x-m4v" -> "m4v"
    "video/mp4" -> "mp4"
    "video/3gpp" -> "3gp"
    else -> if (mime.startsWith("video/")) "mp4" else "jpg"
}
