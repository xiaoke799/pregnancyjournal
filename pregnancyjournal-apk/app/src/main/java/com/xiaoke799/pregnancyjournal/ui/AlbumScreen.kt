package com.xiaoke799.pregnancyjournal.ui

import android.content.Context
import android.widget.Toast
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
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
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.LocalCrypto
import com.xiaoke799.pregnancyjournal.data.PendingPhoto
import com.xiaoke799.pregnancyjournal.data.PendingPhotos
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.SyncStore
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOf
import com.xiaoke799.pregnancyjournal.net.failHintOrNull
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.isRetryableTransport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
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
fun AlbumScreen(app: AppContainer, onHome: () -> Unit = {}) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val photos = remember(version) { app.repo.photos() }
    // 第 378 轮（L-653 收编）：照片备注/相对路径是密文字段，解不开的行会被摘出 sync_row ——
    // 相册会少几张、看着像「照片被删了」。这一页自己报一句，别让人跑到设置页才知道。
    val unreadPhotos = remember(version) { app.store.unreadableCountOf("pregnancy_photo") }
    // 第 247 轮：空态要分「真没建档」与「档案没拉到」—— 判据不只是本地有没有 pregnancy 行，
    // 还要看最近一轮同步有没有报错（网页端靠 store 的 `loadError`，App 这边在 SyncStatus 上）。
    val syncStatus by app.sync.status.collectAsStateWithLifecycle()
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
    // 第 135 轮对齐网页 `bulkDeleting / bulkDone / bulkTotal`：批量删是串行发 DELETE，
    // 删的过程中批量条要显进度、按钮要锁住 —— 否则用户能在删除途中再点一次「删除」，
    // 对同一批 id 发两遍 DELETE（网页有 bulkConfirming / bulkDeleting 双重闸门）。
    var bulkDeleting by remember { mutableStateOf(false) }
    var bulkDone by remember { mutableIntStateOf(0) }
    var bulkTotal by remember { mutableIntStateOf(0) }
    var previewIndex by remember { mutableIntStateOf(-1) }
    // 第 280 轮：读失败只留一个布尔，页面就只能写出「网络或服务暂时不可用」——用户分不出
    // 该等一会儿还是该去重配对。这里留住档位 + 服务端那句 message，文案统一交给 `FailLine`。
    var listFail by remember { mutableStateOf<FailKind?>(null) }
    var listDetail by remember { mutableStateOf<String?>(null) }
    // 判据（沿用第 247 轮口径：没有本地 photos 且有失败 ⇒ 「没拉到」而不是「是空的」）
    val listFailed = listFail != null
    var refreshing by remember { mutableStateOf(false) }
    // 第 247 轮（跟上游 `3291eb5`）：单张删除 / 设封面各自的在途锁（网页 `deletingId` / `coverBusyId`）。
    // 原来是「关框即发请求」，同一张连点两次确认框能对同一 id 发两遍 DELETE；
    // 设封面更糟 —— 服务端会把同孕期其它照片的封面清零，两次请求互相对打。
    var deletingId by remember { mutableStateOf<String?>(null) }
    var coverBusyId by remember { mutableStateOf<String?>(null) }
    // 第 247 轮：刷新请求序号（网页 `loadSeq`）。慢的旧回包既不能覆盖新列表，也不能提前关掉
    // 新请求的 loading —— 网络抖一下时页面会闪成「空白 + 转圈」再跳回旧数据。
    var loadSeq by remember { mutableIntStateOf(0) }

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
    suspend fun refreshFromServer() {
        val seq = ++loadSeq
        refreshing = true
        listFail = null
        listDetail = null
        val pid = app.repo.pregnancy()?.id
        if (pid == null) {
            // 第 247 轮（L-058 同源陷阱）：没有 pid 分两种 —— 真没建档 vs 档案没拉到。
            // 后者不该提示「去首页建档」，那是让用户以为档案丢了；只把失败标出来、文案在空态里分开。
            // 第 280 轮：档案是靠同步拉下来的，失败档位只能从 `SyncStatus.failKind` 取（拿不到原始异常）。
            if (seq == loadSeq) {
                val st = app.sync.status.value
                listFail = if (st.lastError != null) (st.failKind ?: FailKind.Unknown) else null
                listDetail = st.lastError
                refreshing = false
            }
            return
        }
        runCatching {
            withContext(Dispatchers.IO) { app.api.photoList(pid) }
        }.onSuccess { arr ->
            if (seq != loadSeq) return@onSuccess // 旧回包：既不能覆盖新列表，也不能替新请求关 loading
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
            // 第 247 轮（网页 `pruneSelection`）：刷新后别的端删掉的照片还留在选中列表里，
            // 批量删会带上已经不存在的 id（服务端逐条 1001「照片不存在」，白跑一轮）。
            val alive = app.repo.photos().map { it.id }.toSet()
            selected.removeAll { it !in alive }
        }.onFailure { e ->
            if (seq != loadSeq) return@onFailure
            listFail = e.failKind()
            listDetail = e.message
            // 第 247 轮（网页「刷新失败保留已有列表并提示」）：网络抖一下不该把正在看的整页
            // 变成错误页 —— 已有数据时只弹一句，列表照旧留着。
            // 第 280 轮：这句也走 `failHintOf`，跟空态那行同一个口径（断网档要带「没丢」）。
            if (app.repo.photos().isNotEmpty()) toast(failHintOf(listFail, "相册", listDetail), true)
        }
        if (seq == loadSeq) refreshing = false
    }

    // 第 247 轮（对齐网页 `retryLoad`）：档案没拉到时光拉照片没用 —— pid 都拿不到。
    // 先补一轮同步（`runSync` 有 Mutex，撞上定时那轮只是排队），再拉列表。
    suspend fun retryLoad() {
        if (app.repo.pregnancy() == null) {
            runCatching { withContext(Dispatchers.IO) { app.sync.runSync() } }
        }
        refreshFromServer()
    }

    // 第 162 轮：网络恢复时补一次。断网进相机会一直停在「本地那份」上：
    // ① 服务端删掉的照片留在页面上（`listFailed` 只在「一张都没有」的空态里可见，有照片时连提示都没有）；
    // ② 网页端改过的封面 / 分类 / 描述也不会跟过来（同步协议不带 `photo`，只能靠这个业务接口）。
    // 第一次进页面总要刷；之后每次网络恢复也刷 —— 这一条 GET 很便宜，而它有实际用处：
    // 断网进相册后，服务端删掉的照片会一直留在页面上（`listFailed` 只在「一张都没有」的空态里可见），
    // 网页端改过的封面 / 分类 / 描述也跟不过来。`lastRefreshAt` 用来吃掉「注册回调时框架立刻给的那次
    // onAvailable」造成的紧挨着重复刷（<3 秒内的第二次直接跳过）。
    val netEpoch = rememberNetworkRestart()
    var lastRefreshAt by remember { mutableStateOf(0L) }
    LaunchedEffect(netEpoch) {
        if (System.currentTimeMillis() - lastRefreshAt < 3_000) return@LaunchedEffect
        lastRefreshAt = System.currentTimeMillis()
        retryLoad()
    }

    // 第 247 轮（对齐网页 `watch(currentPregnancy.id)`）：切了孕期档案就清掉筛选/选择/预览再重拉。
    // 否则旧档案的照片、选中态、全屏预览会留在页面上（网页端实测就是这个症状）。
    // 第一次组合不触发（prev 为 null），起动那轮由上面的 netEpoch 负责。
    val pidNow = app.repo.pregnancy()?.id
    var lastPid by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(pidNow) {
        val prev = lastPid
        lastPid = pidNow
        if (prev == null || pidNow == null || prev == pidNow) return@LaunchedEffect
        activeTab = "all"; activeTag = ""; keyword = ""
        selectMode = false; selected.clear(); previewIndex = -1
        refreshFromServer()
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
                // 第 103 轮：真源 `@media (max-width:768px) .album-view { padding: 8px }`
                contentPadding = androidx.compose.foundation.layout.PaddingValues(8.dp),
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
                    // 第 345 轮：编辑照片信息改走 outbox 之后，相册也要能看见「改了但还没到 NAS」。
                    // 复用宫缩/胎动页那条 PendingBar（同一份 SyncStatus，不另立账）：只在 pending>0 时出现，
                    // 文案只说「只在这台手机上」，不承诺「已保存」。间距写进 PendingBar 的 modifier ——
                    // 它 pending 为 0 时直接 return、连 padding 都不占，卡片不会为一条见不到的提示条上下飘。
                    PendingBar(
                        app,
                        "相册",
                        Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 4.dp),
                    )
                    UnreadRowsBanner(
                        count = unreadPhotos,
                        what = "张照片的备注",
                        modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 0.dp),
                        onRepull = {
                            app.store.dropUnreadableRows()
                            app.sync.syncNow()
                        },
                        lastRepull = app.store.meta(com.xiaoke799.pregnancyjournal.data.META_UNREAD_REPULL_LAST),
                    )
                    Spacer(Modifier.height(12.dp))
                    AlbumTabs(active = activeTab, onPick = { activeTab = it })
                    if (allTags.isNotEmpty()) {
                        // `.album-tabs { margin-bottom: 16px }`
                        Spacer(Modifier.height(16.dp))
                        TagFilterRow(allTags, activeTag) { t ->
                            activeTag = if (activeTag == t) "" else t
                        }
                    }
                    if (photos.isNotEmpty()) {
                        // `.album-tags { margin: 4px 0 12px }` / `.album-search { margin: 0 0 8px }`
                        Spacer(Modifier.height(12.dp))
                        SearchRow(keyword) { keyword = it }
                        Spacer(Modifier.height(8.dp))
                        GroupSwitch(groupMode) { groupMode = it }
                    }
                    // `.album-toolbar { margin: 0 0 8px }`
                    Spacer(Modifier.height(8.dp))
                }

                if (photos.isEmpty()) {
                    item("empty") {
                        EmptyState(
                            fail = listFail,
                            failDetail = listDetail,
                            refreshing = refreshing,
                            // 第 247 轮：没有孕期档案时上传必然 1004 失败，不能再诱导用户点「上传第一张照片」；
                            // 档案是「没拉到」而不是「没有」时，文案也要说清楚（L-058）。
                            profileMissing = app.repo.pregnancy() == null && !listFailed,
                            profileFailed = app.repo.pregnancy() == null && listFailed,
                            onRetry = { scope.launch { retryLoad() } },
                            onUpload = { showUpload = true },
                            onGoHome = onHome,
                        )
                    }
                } else if (filtered.isEmpty()) {
                    item("filteredEmpty") {
                        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 60.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                Icons.Outlined.CameraAlt,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary.copy(alpha = 0.5f),
                                modifier = Modifier.size(64.dp),
                            )
                            Spacer(Modifier.height(16.dp))
                            Text(
                                if (keyword.isNotBlank()) "没有匹配「${keyword.trim()}」的内容"
                                else if (activeTag.isNotEmpty()) "没有「$activeTag」标签的内容"
                                else "「${tabLabel(activeTab)}」分类下还没有内容",
                                lineHeight = 25.6.sp, fontSize = 16.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(Modifier.height(24.dp))
                            OutlinedButton(onClick = {
                                activeTab = "all"; activeTag = ""; keyword = ""
                                selectMode = false; selected.clear()
                            }) { Text("查看全部") }
                            Spacer(Modifier.height(12.dp))
                            Text(
                                if (keyword.isNotBlank()) "关键词越短越容易搜到（可以只搜「B超」「9月」「孕27」）"
                                else "相册里还有 ${photos.size} 项，换个分类或标签就能看到",
                                lineHeight = 19.2.sp, fontSize = 12.sp,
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
                                deleting = deletingId == row.id,
                                anyDeleting = deletingId != null,
                                covering = coverBusyId == row.id,
                                anyCoverBusy = coverBusyId != null,
                                onClick = {
                                    if (selectMode) {
                                        if (row.id in selected) selected.remove(row.id) else selected.add(row.id)
                                    } else {
                                        val idx = filtered.indexOfFirst { it.id == row.id }
                                        previewIndex = if (idx >= 0) idx else 0
                                    }
                                },
                                // 第 437 轮：长按 = 进多选并选中这张（只在没选中时补选中，
                                // 免得长按一张已经选中的卡反而把它取消掉）
                                onLongPress = {
                                    if (row.id !in selected) {
                                        selectMode = true
                                        selected.add(row.id)
                                    } else if (!selectMode) {
                                        selectMode = true
                                    }
                                },
                                onEdit = { editing = row },
                                onDelete = { if (deletingId == null) deleting = row },
                                onCover = {
                                    // 第 247 轮：在途锁 + 「设置中…」。服务端设封面时会把同孕期其它照片的
                                    // is_cover 清零，两次并发请求会互相对打（留下两张或一张都没有）。
                                    if (coverBusyId == null && deletingId == null) {
                                        val row2 = row
                                        val want = if (row2.data.intOrNull("is_cover") == 1) 0 else 1
                                        coverBusyId = row2.id
                                        scope.launch {
                                            runCatching {
                                                withContext(Dispatchers.IO) {
                                                    app.api.photoUpdate(row2.id, JSONObject().put("is_cover", want))
                                                }
                                            }.onSuccess { saved ->
                                                app.repo.applyServerPhoto(saved, force = true)
                                                // 设封面时服务端会把同孕期其它照片的 is_cover 清零，但只回写这一行；
                                                // 本地不跟一下就同时出现两张「封面」（第 129 轮实测）
                                                if (want == 1) app.repo.clearOtherCovers(row2.data.str("pregnancy_id"), row2.id)
                                                toast(if (want == 1) "已设为相册封面" else "已取消封面")
                                            }.onFailure { toast("设置封面失败：" + (it.message ?: "未知错误"), true) }
                                            coverBusyId = null
                                        }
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
                    // 第 247 轮：当前筛选没有结果时「全选当前」不该还能点（点了什么也不会发生）
                    canSelectAll = filtered.isNotEmpty(),
                    deleting = bulkDeleting,
                    done = bulkDone,
                    total = bulkTotal,
                    onSelectAll = {
                        // 显式 if 包裹，不用 return@ 标签（第 246 轮 L-399：同名 label 会撞）
                        if (filtered.isNotEmpty()) {
                            if (filtered.all { it.id in selected }) {
                                selected.clear()
                            } else {
                                selected.clear()
                                selected.addAll(filtered.map { it.id })
                            }
                        }
                    },
                    onClear = { selected.clear() },
                    // 与网页 `confirmBulkDelete()` 同口径：框已经开着或正在删时，再点不叠加
                    onDelete = { if (selected.isNotEmpty() && !bulkDeleting && !confirmBulk) confirmBulk = true },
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
        // 第 88 轮：内容去重之后，**一份文件可能被多条记录共享**（同一张图传两次、同一段视频传多次）。
        // 服务端删除时会先问 `otherRefCount`，还有别人指着这份文件就只删记录、不删文件；
        // 所以确认框不能再一律写「文件会一起从 NAS 上删除」—— 那是单条独占时的口径。
        // 这里用与服务端同一个判据在本地算一遍（file_path / thumbnail_path 交叉比对）。
        val shared = sharedRefCount(row, photos)
        DeleteOneDialog(
            row = row,
            sharedCount = shared,
            busy = deletingId != null,
            onDismiss = { if (deletingId == null) deleting = null },
            onConfirm = {
                // 第 247 轮：闸门 —— 框已开着或已有删除在途时不再起第二遍（网页 `deleteConfirmingId`）
                if (deletingId == null) {
                    val id = row.id
                    deleting = null
                    deletingId = id
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { app.api.photoDelete(id) } }
                            .onSuccess {
                                app.repo.forgetPhoto(id)
                                previewIndex = -1
                                if (shared > 0) toast("已删除这一条，文件仍被其它 $shared 条记录使用") else toast("删除成功")
                            }
                            .onFailure { e -> toast(deleteFailText(e.failKind(), 1, e.message), true) }
                        deletingId = null
                    }
                }
            },
        )
    }

    if (confirmBulk) {
        val picked = photos.filter { it.id in selected }
        val videos = picked.count { it.data.str("media_type") == "video" }
        val images = picked.size - videos
        val covers = picked.count { it.data.intOrNull("is_cover") == 1 }
        // 选中的项里，有没有「删完之后文件还得留下」的（别的记录也在用它）
        val sharedKept = picked.count { sharedRefCount(it, photos.filter { r -> r.id !in selected }) > 0 }
        ConfirmDialog(
            title = "删除选中的 ${picked.size} 项？",
            body = buildString {
                val parts = buildList {
                    if (images > 0) add("$images 张照片")
                    if (videos > 0) add("$videos 段视频")
                }.joinToString(" · ")
                append("$parts。")
                if (covers > 0) append("其中 $covers 张是纪念相册的封面。")
                if (sharedKept > 0) {
                    append("其中 $sharedKept 项与别的记录共用同一个文件，删除后文件会保留在 NAS 上。")
                } else {
                    append("文件会一起从 NAS 上删除，无法恢复。")
                }
            },
            confirmLabel = "删除",
            onDismiss = { confirmBulk = false },
            onConfirm = {
                confirmBulk = false
                if (bulkDeleting) return@ConfirmDialog // 双重闸门：删的过程中绝不再起一轮
                val ids = selected.toList()
                scope.launch {
                    bulkDeleting = true
                    bulkTotal = ids.size
                    bulkDone = 0
                    val failed = mutableListOf<String>()
                    val failKinds = mutableListOf<FailKind?>()
                    try {
                        ids.forEach { id ->
                            runCatching { withContext(Dispatchers.IO) { app.api.photoDelete(id) } }
                                .onSuccess {
                                    app.repo.forgetPhoto(id)
                                    bulkDone += 1 // 与网页一致：只有成功的才推进度
                                }
                                .onFailure { e -> failed.add(id); failKinds.add(e.failKind()) }
                        }
                        val ok = ids.size - failed.size
                        selected.clear()
                        selected.addAll(failed)
                        if (ok > 0) toast("已删除 $ok 项")
                        if (failed.isNotEmpty()) {
                            // 同因合并（第 312 轮）：一批里全是同一个档位就说一句，别让用户对着
                            // 「有 N 项没删掉（网络或服务异常）」猜是哪一种
                            val same = failKinds.distinct().singleOrNull()
                            toast(
                                if (same != null) deleteFailText(same, failed.size)
                                else "有 ${failed.size} 项没删掉（网络或服务异常不同频），已留在选中列表里",
                                true,
                            )
                        }
                        if (app.repo.photos().isEmpty()) {
                            selectMode = false; selected.clear()
                            activeTab = "all"; activeTag = ""; keyword = ""
                        }
                    } finally {
                        bulkDeleting = false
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
        Row(
            Modifier.weight(1f),
            verticalAlignment = Alignment.Bottom,
        ) {
            // 手机档 `.album-title { font-size: 17px }`（桌面档才是 20px）
            Text("孕期相册", lineHeight = 27.2.sp, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            if (countText.isNotEmpty()) {
                // `.album-count` 与标题同一行、基线对齐（`align-items: baseline; gap: 8px`）
                Spacer(Modifier.width(8.dp))
                Text(countText, lineHeight = 19.2.sp, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (hasPhotos) {
            // 网页端是 n-button size="small"（28px 高、14px 字），Material3 默认 40dp 会明显偏胖
            OutlinedButton(
                onClick = onToggleSelect,
                modifier = Modifier.height(30.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 0.dp),
            ) {
                Text(if (selectMode) "退出选择" else "选择", lineHeight = 20.8.sp, fontSize = 13.sp)
            }
            Spacer(Modifier.width(8.dp))
        }
        Button(
            onClick = onUpload,
            modifier = Modifier.height(30.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 0.dp),
        ) {
            Text("上传", fontSize = 13.sp)
        }
    }
}

/**
 * 分类 tab（第 247 轮跟上游 `3291eb5` 第 42/43/47 点）：图标由 emoji 换成 `AppIcon` 同名线性图标。
 * 上游 `albumTabs` 用的是 `image / heart / camera / baby / video`；这里 `pathData` 逐字抄，
 * 与清单页第 246 轮的 bed/hospital/baby 同一套 `LineIcons`。
 */
private data class AlbumTab(val key: String, val label: String, val icon: ImageVector)

private val ALBUM_TABS = listOf(
    AlbumTab("all", "全部", LineIconImage),
    AlbumTab("maternity", "孕妇照", LineIconHeart),
    AlbumTab("belly", "孕肚照", LineIconCamera),
    AlbumTab("baby", "婴儿照", LineIconBaby),
    AlbumTab("video", "视频", LineIconVideo),
)

private fun tabLabel(key: String) = ALBUM_TABS.firstOrNull { it.key == key }?.label ?: "全部"

@Composable
private fun AlbumTabs(active: String, onPick: (String) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScrollCompat(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        ALBUM_TABS.forEach { tab ->
            val on = tab.key == active
            // 第 439 轮：5 个分类 tab 的触控区收编到 48dp —— 外壳撑到 48dp 承接点击，
            // 里面仍是 29dp 的视觉胶囊（R435/R438 记下的 45.3dp 欠账，这里只加高不改观感）。
            Box(
                Modifier
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .clickable { onPick(tab.key) },
                contentAlignment = Alignment.Center,
            ) {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                    border = if (on) null else BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f)),
                ) {
                    Row(
                        // `.album-tab` 是 inline-flex + 图标文字居中对齐（上游第 47 点）
                        Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            tab.icon,
                            contentDescription = null,
                            tint = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            tab.label,
                            // 手机档 `.album-tab { padding: 5px 10px; font-size: 12px }`（桌面档 6/14、13px）
                            lineHeight = 19.2.sp, fontSize = 12.sp,
                            color = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                        )
                    }
                }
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
    // 第 439 轮：标签 chip 与分类 tab 同一手法 —— 外层 48dp 承接点击，内层保留 29dp 视觉胶囊。
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
        ) {
            Text(
                text,
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = if (active) Color.White else MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
            )
        }
    }
}

@Composable
private fun SearchRow(keyword: String, onChange: (String) -> Unit) {
    // 手机档 `.album-search-input { padding: 8px 12px; font-size: 13px; border: 1px solid; border-radius: 8px }`
    // —— 网页端这是个 33px 高的裸 input（没有放大镜图标），Material 的 OutlinedTextField 默认 56dp 高，
    // 所以这里用 BasicTextField 自己搭一个，尺寸才跟网页端一样。
    val focused = remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Surface(
            modifier = Modifier.weight(1f),
            shape = RoundedCornerShape(8.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(
                1.dp,
                if (focused.value) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.outline.copy(alpha = 0.45f),
            ),
        ) {
            BasicTextField(
                value = keyword,
                onValueChange = onChange,
                modifier = Modifier.fillMaxWidth()
                    .onFocusChanged { focused.value = it.isFocused }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                singleLine = true,
                textStyle = TextStyle(fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurface),
                cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                decorationBox = { inner ->
                    if (keyword.isEmpty()) {
                        Text(
                            "搜描述、标签、日期或孕周（如 B超 / 2026-09 / 孕27）",
                            lineHeight = 20.8.sp, fontSize = 13.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis
                        )
                    }
                    inner()
                },
            )
        }
        if (keyword.isNotEmpty()) {
            // `.search-clear { padding: 4px 12px; font-size: 12px; border-radius: 999px }`
            Spacer(Modifier.width(8.dp))
            Surface(
                shape = RoundedCornerShape(50),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
                modifier = Modifier.clickable { onChange("") },
            ) {
                Text(
                    "清除",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                )
            }
        }
    }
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
    // 手机档 `.month-header { font-size: 14px; padding: 10px 0 6px }` + 2px 底边线 + 线后 8px
    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 6.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                Text(label, lineHeight = 22.4.sp, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Text("$count 项", lineHeight = 19.2.sp, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Box(
            Modifier.fillMaxWidth().height(2.dp)
                .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.18f)),
        )
        Spacer(Modifier.height(8.dp))
    }
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
private fun PhotoCard(
    app: AppContainer,
    row: Row,
    selectMode: Boolean,
    selected: Boolean,
    // 第 247 轮（网页 `deletingId` / `coverBusyId`）：这张正在删 / 有别的在删 / 这张正在设封面 /
    // 有别的在设封面 —— 四个状态决定按钮文案与可用性
    deleting: Boolean = false,
    anyDeleting: Boolean = false,
    covering: Boolean = false,
    anyCoverBusy: Boolean = false,
    onClick: () -> Unit,
    // 第 437 轮（§1「允许按 Android 习惯」）：长按缩略图 = 进入批量选择并选中这张。
    // 网页端只有顶部「选择」按钮一条入口；安卓用户长按缩略图会期望直接进多选（相册、邮件、
    // 文件列表都是这个习惯）。两条入口最终落到同一份 `selectMode` / `selected` 状态，
    // 不存在第二套选择逻辑。
    onLongPress: () -> Unit,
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

    // 第 103 轮：手机档真值 —— `.timeline-item { gap: 6px }`、`.timeline-axis { width: 14px }`、
    // `.axis-dot { 8px; margin-top: 18px }`、`.timeline-card { flex-direction: column; gap: 8px; padding: 10px }`。
    // 第 14/28 轮那版是照桌面档画的（左 128dp 方图 + 右侧文字），和网页手机版不是一个版式。
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // 左侧时间轴：竖直灰线 + 主色圆点（视频点是蓝色，和网页端一致）
        Box(Modifier.width(14.dp).fillMaxHeight(), contentAlignment = Alignment.TopCenter) {
            Box(
                Modifier.width(2.dp).fillMaxHeight()
                    .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
            )
            Box(
                Modifier.padding(top = 18.dp).size(8.dp).clip(CircleShape)
                    // 第 220 轮：网页 `.axis-dot.dot-video { background: var(--stage-mid-color,#4FC3F7) }`，
                    // `--stage-mid-color` 在 variables.css:79 有定义（真值 #4FB6E8），兜底永不生效，
                    // 原来抄的是兜底 #4FC3F7（更亮一档的蓝）。
                    .background(if (isVideo) Pj.c(0xFF4FB6E8) else MaterialTheme.colorScheme.primary),
            )
        }

        // `.timeline-card { border-radius: var(--radius-lg, 12px) }`：
        // variables.css 里 `--radius-lg` 是 16px，但 global.css 的 `@media (max-width:768px)`
        // 把它改成 **14px**，430 宽实测 br=14px（第 218 轮 r214meas 量过）。
        // 之前这里按 16 画，注释还写着「手机档没有覆盖圆角」——那是推的不是量的（CS-40 / CS-41 同源错误）。
        val cardShape = RoundedCornerShape(14.dp)
        Surface(
            modifier = Modifier.weight(1f).padding(bottom = 10.dp).shadow(1.dp, cardShape),
            shape = cardShape,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(
                if (selectMode && selected) 2.dp else 1.dp,
                if (selectMode && selected) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.outline.copy(alpha = 0.14f),
            ),
        ) {
            // 手机档 `.timeline-card { flex-direction: column; gap: 8px; padding: 10px }`：
            // 图在上、整宽、最高 150；文字在下。桌面档才是「左图右文」。
            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(
                    Modifier.fillMaxWidth().height(150.dp).clip(RoundedCornerShape(8.dp))
                        .combinedClickable(onClick = onClick, onLongClick = onLongPress),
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
                            // `.play-icon { width/height: 48px; font-size: 20px }`
                            Box(
                                Modifier.size(48.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.9f)),
                                contentAlignment = Alignment.Center,
                            ) { Icon(Icons.Outlined.PlayArrow, contentDescription = null, tint = Color(0xFF333333), modifier = Modifier.size(20.dp)) }
                        }
                    }
                    if (isCover) CoverFlag(Modifier.align(Alignment.TopStart))
                    if (selectMode) {
                        // 网页 `.pick-mark{width/height:26px;border:2px solid var(--border-color-strong);
                        //   background:var(--bg-card)}`，选中换 `--primary-color`（第 120 轮按令牌改）
                        Box(
                            Modifier.align(Alignment.TopEnd).padding(6.dp).size(26.dp).clip(CircleShape)
                                .background(if (selected) MaterialTheme.colorScheme.primary else Pj.c(0xFFFFFFFF))
                                .then(
                                    if (selected) Modifier
                                    else Modifier.border(2.dp, Pj.c(0xFFE1D5E3), CircleShape)
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (selected) Icon(Icons.Outlined.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(15.dp))
                        }
                    }
                }

                Column(Modifier.fillMaxWidth()) {
                    // `.card-date { font-size: 12px; margin-bottom: 6px }`
                    Text(
                        cardMeta(d),
                        lineHeight = 19.2.sp, fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    val note = d.str("note")
                    if (!note.isNullOrBlank()) {
                        // `.card-note { font-size: 13px; margin-top: 8px }`
                        Spacer(Modifier.height(8.dp))
                        Text(
                            note,
                            fontSize = 13.sp,
                            lineHeight = 19.5.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 4,
                        )
                    }
                    val tags = tagList(row)
                    if (tags.isNotEmpty()) {
                        // `.card-tags { gap: 5px; margin-top: 4px }`
                        Spacer(Modifier.height(4.dp))
                        FlowTags(tags)
                    }
                    if (!selectMode) {
                        // `.card-actions { margin-top: 6px; gap: 8px }`（手机档把 10px 改成 6px）
                        Spacer(Modifier.height(6.dp))
                        // 第 433 轮：三个键从固定 `Row` 换成 `FlowRow` —— 360dp 窄屏 + 系统字号 1.3x
                        // 时「编辑 / 删除 / 设为封面（取消封面）」三颗加起来会超出卡片右边界被裁掉。
                        // 换行不改变一行放得下时的样子（间距仍是 8dp），只把放不下的那颗折到下一行。
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(0.dp),
                        ) {
                            SmallAction("编辑", enabled = !deleting && !covering, onClick = onEdit)
                            SmallAction(
                                if (deleting) "删除中…" else "删除",
                                danger = true,
                                enabled = !anyDeleting && !anyCoverBusy,
                                onClick = onDelete,
                            )
                            if (!isVideo) {
                                SmallAction(
                                    if (covering) "设置中…" else if (isCover) "取消封面" else "设为封面",
                                    highlight = isCover,
                                    enabled = !anyDeleting && !anyCoverBusy,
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
                    lineHeight = 19.2.sp, fontSize = 12.sp,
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
private fun SmallAction(
    label: String,
    danger: Boolean = false,
    highlight: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val base = if (danger) MaterialTheme.colorScheme.error
    else if (highlight) MaterialTheme.colorScheme.primary
    else MaterialTheme.colorScheme.onSurfaceVariant
    // 第 433 轮：触控 48dp 收编（与 R341 `PjTouchPill` / R431 产检「检查结果」同一口径）。
    // 原来 `clickable` 挂在这一层胶囊上 —— 视觉高度 = labelSmall(11sp) 行高 + 上下各 4dp ≈ 26dp，
    // 手指落在胶囊上下的空白是空点，而且三个键挨在一起（间距 8dp）时更容易点错到隔壁。
    // 现在外层吃点击并给足 48dp，内层胶囊仍是原来那个视觉，一个字一个像素都没动。
    // 禁用态（「删除中…」「设置中…」）的 alpha 0.45 跟着整块走，看不出变化（第 247 轮口径不变）。
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(16.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .alpha(if (enabled) 1f else 0.45f),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, base.copy(alpha = 0.5f)),
        ) {
            Text(
                label,
                style = MaterialTheme.typography.labelSmall,
                color = base,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            )
        }
    }
}

// ---------------- 批量条 ----------------

@Composable
private fun BulkBar(
    count: Int,
    hidden: Int,
    allVisibleSelected: Boolean,
    canSelectAll: Boolean = true,
    deleting: Boolean,
    done: Int,
    total: Int,
    onSelectAll: () -> Unit,
    onClear: () -> Unit,
    onDelete: () -> Unit,
    onExit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        // `.bulk-bar{background:var(--bg-elev);border-top:1px solid var(--border-color);box-shadow:var(--shadow-lg)}`
        // 第 120 轮：原来用 surface（= --bg-card）+ outline@0.2，深色下和卡片同色、和底栏贴不住
        color = Pj.c(0xFFFFFAFD),
        shadowElevation = 12.dp,
        border = BorderStroke(1.dp, Pj.c(0xFFEFE7EF)),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                // `.bulk-info` 里三件事同行：主计数 13sp / `（N 项不在当前筛选）` 12sp hint /
                // `· 正在删除 x/y` 12sp hint —— 第 135 轮原来把后两者各占一行，与网页不同行；
                // 改成单个 AnnotatedString 后既能同行、也能像网页那样自然折行
                // （第一版用 Row 拼三块，批量删时被 Column 的宽度裁掉，进度文案看不见）
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontSize = 13.sp, color = Pj.c(0xFF1F1730))) { append("已选 $count 项") }
                        if (hidden > 0) {
                            withStyle(SpanStyle(fontSize = 12.sp, color = Pj.c(0xFF6B6480))) { append("（$hidden 项不在当前筛选）") }
                        }
                        if (deleting) {
                            withStyle(SpanStyle(fontSize = 12.sp, color = Pj.c(0xFF6B6480))) { append("· 正在删除 ${done + 1}/$total") }
                        }
                    },
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                BulkBtn(if (allVisibleSelected) "取消全选" else "全选当前", enabled = !deleting && canSelectAll, onClick = onSelectAll)
                BulkBtn("清空", enabled = count > 0 && !deleting, onClick = onClear)
                BulkBtn("删除", danger = true, enabled = count > 0 && !deleting, onClick = onDelete)
                BulkBtn("退出", enabled = !deleting, onClick = onExit)
            }
        }
    }
}

/**
 * 批量条按钮，规格照网页 `.bulk-btn`：`padding:4px 12px;font-size:13px;border-radius:var(--radius-full);
 * background:var(--bg-card);border:1px solid var(--border-color-strong);color:var(--text-secondary)`，
 * 删除档是 `.bulk-btn-del{background:var(--primary-color);color:var(--text-inverse)}`，
 * 禁用态 `opacity:.45`。第 120 轮之前这里复用了卡片操作钮（危险档只有粉描边、没实心、也没禁用态）。
 */
@Composable
private fun BulkBtn(
    label: String,
    danger: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val bg = if (danger) MaterialTheme.colorScheme.primary else Pj.c(0xFFFFFFFF)
    val fg = if (danger) Color.White else Pj.c(0xFF5C5275)
    val line = if (danger) MaterialTheme.colorScheme.primary else Pj.c(0xFFE1D5E3)
    // 第 433 轮：同 SmallAction —— 批量条四颗键原来只有 13sp 行高 + 上下 4dp ≈ 29dp，
    // 手指点「删除」时很容易擦到相邻的「清空」。外层给 48dp，内层胶囊视觉不动。
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(percent = 50))
            .clickable(enabled = enabled, onClick = onClick)
            .alpha(if (enabled) 1f else 0.45f),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(percent = 50),
            color = bg,
            border = BorderStroke(1.dp, line),
        ) {
            Text(label, lineHeight = 20.8.sp, fontSize = 13.sp, color = fg, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        }
    }
}

// ---------------- 空态 ----------------

@Composable
private fun EmptyState(
    fail: FailKind?,
    failDetail: String?,
    refreshing: Boolean,
    profileMissing: Boolean,
    profileFailed: Boolean,
    onRetry: () -> Unit,
    onUpload: () -> Unit,
    onGoHome: () -> Unit,
) {
    Column(
        // `.empty-state { padding: 60px 20px }`
        Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 60.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            if (profileMissing) LineIconBaby else Icons.Outlined.CameraAlt,
            contentDescription = null,
            // `.empty-icon { font-size: 64px; margin-bottom: 16px; opacity: 0.5 }`
            tint = MaterialTheme.colorScheme.primary.copy(alpha = 0.5f),
            modifier = Modifier.size(64.dp),
        )
        Spacer(Modifier.height(16.dp))
        when {
            refreshing -> {
                Text("正在加载照片…", lineHeight = 25.6.sp, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
            }
            // 第 247 轮：这三种状态的先后不能乱 —— 「档案没拉到」不能写成「还没建档」，
            // 「还没建档」也不能给「上传第一张照片」（后端必然 1004 失败）。
            // 第 280 轮：这两条失败态里的「网络或服务暂时不可用」换成 `FailLine` —— 档位由
            // `SyncStatus.failKind`（档案是同步拉的）或 photoList 的异常给出，重试按钮就是这里的「重新加载」。
            profileFailed -> {
                Text("孕期档案没能加载出来", lineHeight = 25.6.sp, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
                FailLine(kind = fail, subject = "孕期档案", detail = failDetail, onRetry = onRetry)
            }
            profileMissing -> {
                Text("还没有孕期档案", lineHeight = 25.6.sp, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
                Text("在首页填末次月经或预产期建好档案，照片会自动归到对应孕周", lineHeight = 19.2.sp, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(16.dp))
                Button(onClick = onGoHome) { Text("去首页建档") }
            }
            fail != null -> {
                Text("照片没能加载出来", lineHeight = 25.6.sp, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
                // 第 280 轮：断网档要带「照片没丢」（`failHintOf` 的 Offline 句自带），
                // 已有照片在本地时不该走到这个分支（刷新失败只弹一句、列表照旧留着）。
                FailLine(kind = fail, subject = "照片", detail = failDetail, onRetry = onRetry)
            }
            else -> {
                Text("记录你珍贵的孕期时光", lineHeight = 25.6.sp, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                // `.empty-text { margin-bottom: 24px }`
                Spacer(Modifier.height(24.dp))
                Button(onClick = onUpload) { Text("上传第一张照片") }
                Spacer(Modifier.height(12.dp))
                Text(
                    "支持 JPG、PNG、WebP、GIF、BMP、HEIC/HEIF 与常见视频格式",
                    lineHeight = 19.2.sp, fontSize = 12.sp,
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
                TextButton(onClick = onFlush) { Text("立即上传", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkAttnInk) }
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
    // 第 155 轮：失败原因原来只走原生 Toast —— 真机实测 2 行就被截断（LENGTH_LONG 也只到 3 行），
    // 最关键的那句「这些文件没有被存到手机上（服务端明确拒收）」根本显示不出来。
    // 现在完整原因摆进弹窗正文（弹窗本身可滚动），Toast 只留一句「原因在下方」指路。
    var errorText by remember { mutableStateOf<String?>(null) }
    // 第 257 轮（跟上游 3907c05）：大视频上传要能停、要能看到「已传多少字节」，
    // 并且 45 秒一个字节没动就自动中止 —— 否则 500MB 视频卡在弱网会一直转圈到用户自己杀 App。
    var uploadedBytes by remember { mutableLongStateOf(0L) }
    var curTotalBytes by remember { mutableLongStateOf(0L) }
    var curFileName by remember { mutableStateOf("") }
    var stoppedByUser by remember { mutableStateOf(false) }
    val cancelFlag = remember { java.util.concurrent.atomic.AtomicBoolean(false) }
    val lastTick = remember { java.util.concurrent.atomic.AtomicLong(0L) }
    // 第 258 轮（跟上游 f30fba5）：字节全部发完之后，剩下的时间是服务端在处理（500MB 视频要几十秒），
    // 这段时间本来就不会有进度回调。看门狗必须在这时自动解除，否则「上传其实成了」也会被误杀。
    val bytesDone = remember { java.util.concurrent.atomic.AtomicBoolean(false) }

    // 上限以服务端 /sync/state 的 upload.photos.max_mb 为准（Prefs 兜底 100MB），不在这里写死
    val MAX = app.prefs.photoMaxBytes()

    fun addPicked(uris: List<Uri>, forceVideo: Boolean) {
        if (uris.isEmpty()) return
        errorText = null
        val resolver = ctx.contentResolver
        uris.forEach { uri ->
            val mime = resolver.getType(uri) ?: if (forceVideo) "video/mp4" else "image/jpeg"
            val video = forceVideo || mime.startsWith("video/")
            val size = runCatching {
                resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
            }.getOrDefault(-1L)
            // 文件名要显示在「已选 1 个文件（xxx.png · 330 KB）」和失败汇总里
            val rawName = runCatching {
                resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
            }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: "文件"
            val name = friendlyPickName(rawName, video)
            if (size > MAX) {
                onDone("$name 过大（${String.format("%.1f", size / 1024.0 / 1024.0)} MB），最大 ${app.prefs.photoMaxMb}MB —— 已跳过", true)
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
                            "MP4、MOV、WebM、M4V 等常见格式，单个文件最大 ${app.prefs.photoMaxMb}MB",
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
                            "正在上传 $progress%" +
                            (if (curTotalBytes > 0) "（${formatFileSize(uploadedBytes)} / ${formatFileSize(curTotalBytes)}）" else "") +
                            " —— 视频较大时请稍等，45 秒没有进度会自动中止",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(6.dp))
                    OutlinedButton(
                        onClick = { cancelFlag.set(true) },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("停止上传") }
                }

                Spacer(Modifier.height(14.dp))
                Text("分类", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                ChipSelector(
                    options = PHOTO_TYPE_OPTIONS,
                    selected = photoType,
                    onSelect = { photoType = it },
                    enabled = !uploading,
                )

                Spacer(Modifier.height(12.dp))
                Text("日期", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedButton(onClick = { datePick = date }, enabled = !uploading) {
                    Text(date)
                }
                Spacer(Modifier.height(4.dp))
                // 第 247 轮（网页 `uploadWeekPreview`）：日期下面实时给一句「这张会记成第几周」。
                // 以前上传固定用「今天的孕周」，补传旧照片会记错周 —— 用户在这里就能看见会记成什么。
                Text(
                    app.repo.weekHintOn(date),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                Spacer(Modifier.height(12.dp))
                Text("标签（可选）", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                QuickTags(tags, onFull = { onDone("最多添加 8 个标签，先删掉一个再加", false) }) { tags = it }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = tags,
                    onValueChange = { v -> tags = v; if (v.isBlank()) tags = "" },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !uploading,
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
                    enabled = !uploading,
                    placeholder = { Text("添加描述（可选）", style = MaterialTheme.typography.bodySmall) },
                    minLines = 2,
                    shape = RoundedCornerShape(12.dp),
                )

                Spacer(Modifier.height(16.dp))
                errorText?.let { msg ->
                    Surface(
                        color = CkDanger.copy(alpha = 0.08f),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            msg,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            style = MaterialTheme.typography.bodySmall,
                            color = CkDanger,
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onDismiss, enabled = !uploading, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(
                        onClick = {
                            // 第 247 轮：入口拦重入（网页 `handleUploadSubmit` 开头 `if (uploading) return`）。
                            // 按钮虽然 disabled，但连点两下的第二次可能落在状态提交之前。
                            if (uploading) {
                                // 已在传：什么都不做
                            } else if (files.isEmpty()) {
                                onDone("请先选择要上传的文件", false)
                            } else if (app.repo.pregnancy() == null) {
                                // 档案没拉到时上传必然 1004 —— 文案指向真正的原因（L-058）
                                // 第 280 轮：这句也按同步档位分，跟相册空态用的同一个文案源
                                val st = app.sync.status.value
                                val msg = if (st.lastError != null) {
                                    failHintOf(st.failKind, "孕期档案", st.lastError)
                                } else "请先在首页创建孕期档案，再来上传"
                                onDone(msg, true)
                            } else {
                                // 上面的分支已确认档案存在；这里取具体 id 时仍可能为 null（并发建/删档），再兜一次
                                val pidOrNull = app.repo.pregnancy()?.id
                                if (pidOrNull == null) {
                                    onDone("请先在首页创建孕期档案，再来上传", true)
                                } else {
                                val pid = pidOrNull
                                val batch = files.toList()
                                // 第 247 轮：整批用**开始时**的字段快照。原来循环里直接读 `photoType/date/note/tags`，
                                // 传到一半改分类，后面几张就带着新值进 NAS（同一批文件混两个分类）。
                                val useType = photoType
                                val useDate = date
                                val useNote = note.trim()
                                val useTags = tags.trim()
                                // 孕周按**所选日期**算（对齐网页 `gestationalWeekOn(uploadDate)`）：
                                // 无基准 / 早于 LMP 传 null，绝不把旧照片记成今天的孕周。
                                val wk = app.repo.weekOn(useDate)
                                uploading = true
                                errorText = null
                                stoppedByUser = false
                                cancelFlag.set(false)
                                bytesDone.set(false)
                                batchTotal = batch.size
                                curIdx = 0
                                progress = 0
                                uploadedBytes = 0L
                                // 45 秒没有任何进度就自己停：弱网/服务端卡住时不能一直让人干等
                                val watchdog = scope.launch {
                                    while (uploading) {
                                        kotlinx.coroutines.delay(1000)
                                        // 字节已经发完 = 正在等服务端落盘，不该按「没进度」中止
                                        if (bytesDone.get()) continue
                                        val t = lastTick.get()
                                        if (t > 0 && android.os.SystemClock.elapsedRealtime() - t > 45_000L) {
                                            cancelFlag.set(true)
                                            errorText = "已经 45 秒没有收到进度，上传自动中止了。已传的部分会保留，下次选同一个文件可以接着传"
                                            break
                                        }
                                    }
                                }
                                scope.launch {
                                    var done = 0
                                    var queued = 0
                                    // 入队的里面有多少是「NAS 盘写不进去」而不是断网：文案里补传时机不一样
                                    var queuedServerSide = 0
                                    val failed = mutableListOf<PendingFile>()
                                    val reasons = mutableListOf<String>()
                                    batch.forEachIndexed { i, f ->
                                        curIdx = i
                                        progress = 0
                                        uploadedBytes = 0L
                                        curTotalBytes = if (f.size > 0) f.size else 0L
                                        curFileName = f.name
                                        bytesDone.set(false)
                                        lastTick.set(android.os.SystemClock.elapsedRealtime())
                                        if (cancelFlag.get()) {
                                            failed.add(f)
                                            return@forEachIndexed
                                        }
                                        // 第 156 轮：不再 `readBytes()`。原来「读整份字节 + 拼整份 body + 再拷一份」
                                        // 是文件大小的 3 倍内存，60MB 视频在整包路径上当场 OOM（真机复现）。
                                        // 现在只查长度，字节交给 UploadSource 现读现写；失败入队也用同一个源。
                                        var source: com.xiaoke799.pregnancyjournal.net.UploadSource? = null
                                        try {
                                            val length = withContext(Dispatchers.IO) {
                                                ctx.contentResolver.openAssetFileDescriptor(f.uri, "r")?.use { it.length }
                                            } ?: -1L
                                            if (length < 0) throw IllegalStateException("读不到这个文件（可能已被移动或没有权限）")
                                            if (length > MAX) throw IllegalStateException("文件超过 ${app.prefs.photoMaxMb}MB")
                                            val src = com.xiaoke799.pregnancyjournal.net.UploadSource(length) {
                                                ctx.contentResolver.openInputStream(f.uri)
                                                    ?: throw IllegalStateException("读不到这个文件（可能已被移动或没有权限）")
                                            }
                                            source = src
                                            val extra = buildMap {
                                                put("media_type", if (f.isVideo) "video" else "image")
                                                put("photo_date", useDate)
                                                if (useNote.isNotBlank()) put("note", useNote)
                                                if (useTags.isNotBlank()) put("tags", useTags)
                                                wk?.let { (w, d) ->
                                                    put("gestational_week", w.toString())
                                                    put("gestational_day", d.toString())
                                                }
                                            }
                                            val saved = withContext(Dispatchers.IO) {
                                                app.api.uploadPhotoStreaming(
                                                    pid, useType, "photo.${uploadExt(f.name, f.mime)}", f.mime, src, extra,
                                                    onProgress = { pct ->
                                                        progress = pct
                                                        // 字节数按「本份文件长度 × 百分比」算，不用再回读文件
                                                        uploadedBytes = (length * pct) / 100
                                                        if (pct >= 100) bytesDone.set(true)
                                                        lastTick.set(android.os.SystemClock.elapsedRealtime())
                                                    },
                                                    shouldCancel = { cancelFlag.get() },
                                                )
                                            }
                                            app.repo.applyServerPhoto(saved, force = true)
                                            done += 1
                                        } catch (e: com.xiaoke799.pregnancyjournal.net.UploadCancelledException) {
                                            // 第 257 轮：停下来不是失败 —— 不进补传队列、不算网络错误，
                                            // 已传字节留在服务端会话里（同一次运行里再点上传能续）
                                            stoppedByUser = true
                                            reasons.add("${f.name}（已停止上传，已传 ${formatFileSize(uploadedBytes)}）")
                                            failed.add(f)
                                            return@forEachIndexed
                                        } catch (e: Exception) {
                                            // 没连上（超时/拒连/组网通道没建好）：先落盘进队列，联网后自动补传。
                                            // 网关 5xx、NAS 暂时写不进去（服务端回 retryable:true）同样算「等会儿还能成」——
                                            // 第 84 轮之前这两类被判成「服务端明确拒收」，字节当场丢掉。
                                            // 服务端明确拒绝（4xx，如扩展名不对）不算网络问题，照旧逐张报原因。
                                            val storable = e.isRetryableTransport()
                                            // 「NAS 盘那边的问题」重试时机不是「联网」，文案要分开说；429 限流同属 NAS 侧临时限制
                                            val serverSide = e is ApiException && (e.retryable || e.httpCode == 429)
                                            val src = source
                                            val stored = if (storable && src != null) {
                                                withContext(Dispatchers.IO) {
                                                    PendingPhotos.enqueueSource(
                                                        ctx = ctx,
                                                        pregnancyId = pid,
                                                        photoType = useType,
                                                        fileName = "photo.${uploadExt(f.name, f.mime)}",
                                                        displayName = f.name,
                                                        mime = f.mime,
                                                        source = src,
                                                        mediaType = if (f.isVideo) "video" else "image",
                                                        photoDate = useDate,
                                                        note = useNote.ifBlank { null },
                                                        tags = useTags.ifBlank { null },
                                                        gestWeek = wk?.first,
                                                        gestDay = wk?.second,
                                                    )
                                                }
                                            } else {
                                                null
                                            }
                                        if (stored != null) {
                                            queued += 1
                                            if (serverSide) queuedServerSide += 1
                                        } else {
                                            // 逐张记账：网页端是「文件名（人话原因）」用「；」串起来，一张失败不影响其余
                                            // 第 316 轮：原因走 uploadFailText（分档 + 「没排队」这句真话），不再拼原始 message
                                            reasons.add(uploadFailText(e, f.name))
                                            failed.add(f)
                                        }
                                    }
                                }
                                uploading = false
                                progress = 0
                                batchTotal = 0
                                uploadedBytes = 0L
                                curTotalBytes = 0L
                                if (queued > 0) app.pendingPhotoChanges.value += 1
                                // 全是「NAS 写不进去」就别提「联网」——网好好的，是 NAS 那边的问题
                                val flushWhen = if (queued > 0 && queuedServerSide == queued) {
                                    "NAS 恢复写入后自动补传"
                                } else {
                                    "联网后自动补传"
                                }
                                if (stoppedByUser) {
                                    // 第 257 轮：停止 ≠ 失败。措辞不能写成「服务端拒收」，
                                    // 因为字节其实还在服务端会话里，只是没走完。
                                    if (done > 0) files.clear()
                                    if (failed.isNotEmpty()) {
                                        files.clear(); files.addAll(failed)
                                    }
                                    errorText = "已停止上传" + (if (done > 0) "（这一批已传完 $done 个）" else "") +
                                        "。已传的字节留在服务端，下次选同一个文件可以接着传"
                                    onDone("已停止上传", false)
                                } else if (failed.isNotEmpty()) {
                                    files.clear(); files.addAll(failed)
                                    // 两类失败要分开说：入队的（等会儿自动补传）和 4xx 被服务端拒收的
                                    // （字节没落盘、队列里也没有）。第 79 轮实测发现旧文案把二者混成
                                    // 「已留在待传列表」，可队列其实是空的——用户关掉窗口就再也找不到。
                                    val retryHint = if (queued > 0) {
                                        "这几个已留在待传列表，再点一次「上传」只重试它们" +
                                            "；另有 $queued 个已先存在手机上，$flushWhen"
                                    } else {
                                        "这些文件没有被存到手机上（服务端明确拒收），" +
                                            "换成 JPEG / PNG 或从下方列表里去掉后再传"
                                    }
                                    val detail = "有 ${failed.size} 个没传上去：${reasons.joinToString("；")}。$retryHint"
                                    errorText = detail
                                    onDone(
                                        "有 ${failed.size} 个没传上去，原因在弹窗里",
                                        true,
                                    )
                                } else if (queued > 0) {
                                    files.clear()
                                    onDismiss()
                                    onDone(
                                        (if (done > 0) "$done 个已上传，" else "") +
                                            "$queued 个已先存在手机上，$flushWhen",
                                        false,
                                    )
                                } else {
                                    files.clear()
                                    onDismiss()
                                    onDone(if (batch.size > 1) "$done 个文件上传成功" else "上传成功", false)
                                }
                                }
                                } // 结束「pid 非空」与「档案存在」两层分支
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

/**
 * 分类选项（第 247 轮跟上游 `3291eb5` 第 42/45 点）：去掉 emoji。
 * 网页端 `PHOTO_TYPE_LABELS` 只剩文字、图标由 `photoTypeOptions` 的 `AppIcon` 提供；
 * Compose 的 `FilterChip` 里塞两套字形会更乱，这里只保留文字，图标由上面的分类 tab 承担。
 */
private val PHOTO_TYPE_OPTIONS = listOf(
    "maternity" to "孕妇照",
    "belly" to "孕肚照",
    "baby" to "婴儿照",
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

/** 标签上限（服务端与网页端同一口径：最多 8 个，每个 16 字以内） */
private const val MAX_TAGS = 8

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickTags(current: String, onFull: () -> Unit = {}, onChange: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        QUICK_TAGS.forEach { t ->
            val on = splitTags(current).any { it.equals(t, true) }
            TagChip(t, on) {
                // 第 247 轮（网页 `clickQuickTag`）：已有 8 个时再点常用标签不是「没反应」，
                // 要明说上限 —— 原来点了什么都不发生，用户以为是 App 卡了。已选中的仍可点（取消）。
                if (!on && splitTags(current).size >= MAX_TAGS) onFull()
                else onChange(toggleTagText(current, t))
            }
        }
    }
}

// ---------------- 编辑 ----------------

/**
 * 第 369 轮：相册「编辑照片信息」弹窗的**草稿**（meta，密文）。
 *
 * 为什么要有：这个弹窗改一次要动四样（日期 / 分类 / 标签 / 描述），其中描述常要写一段话。
 * 写一半切走、被系统回收、误杀进程，回来弹窗是空的 —— 用户只能凭记忆重敲。第 273 轮给记录页
 * 数值弹窗、第 288 轮给用药方案、第 302 轮给产后与产检都补过同一套机制，§5「会话草稿 meta
 * 机制扩展到所有页面」还差相册这一处（第 330 轮遗留）。
 *
 * 规矩（与 `metric_draft_v1` / `dose_form_draft_v1` 同一套）：
 *  - 键 `photo_edit_draft_v1`，值 `LocalCrypto.seal(...)` 密文，AAD = `meta|photo_edit_draft_v1|payload`；
 *    §4 把「相册备注与文件相对路径」列为敏感字段，描述草稿绝不能明文落盘；
 *  - 草稿带 `row_id`：**只恢复到自己那张照片**。恢复成别的照片的草稿等于把 A 的描述写到 B 上；
 *  - 四项与打开时**完全一样**就不写（否则每次只是点开看看也会留下一条「已恢复」提示）；
 *  - 清草稿只有三处：「保存成功」「用户点『丢弃草稿』」「超 7 天」；
 *  - 解不开（换密钥 / 写坏）→ 清 meta + `Log.w`，不把半截乱码填进表单。
 */
private const val PHOTO_EDIT_DRAFT_META = "photo_edit_draft_v1"
private const val PHOTO_EDIT_DRAFT_AAD = "meta|photo_edit_draft_v1|payload"
private const val PHOTO_EDIT_DRAFT_DAYS = 7L

private data class PhotoEditDraft(
    val id: String,
    val photoType: String,
    val date: String,
    val tags: String,
    val note: String,
    val at: String,
)

private fun readPhotoEditDraft(store: SyncStore): PhotoEditDraft? {
    val raw = store.meta(PHOTO_EDIT_DRAFT_META) ?: return null
    val plain = LocalCrypto.open(PHOTO_EDIT_DRAFT_AAD, raw) ?: run {
        store.setMeta(PHOTO_EDIT_DRAFT_META, null)
        android.util.Log.w("PjAlbum", "相册编辑草稿解不开（可能换过密钥），已丢弃并置空")
        return null
    }
    val o = runCatching { JSONObject(plain) }.getOrNull() ?: return null
    val ts = o.optLong("ts", 0L)
    // 「超期」只在读的时候判（与其它草稿同一口径）：没定时清扫，超过 7 天就当没有
    if (ts <= 0L || System.currentTimeMillis() - ts > PHOTO_EDIT_DRAFT_DAYS * 24L * 3600L * 1000L) {
        store.setMeta(PHOTO_EDIT_DRAFT_META, null)
        return null
    }
    return PhotoEditDraft(
        id = o.optString("row_id"),
        photoType = o.optString("photo_type"),
        date = o.optString("date"),
        tags = o.optString("tags"),
        note = o.optString("note"),
        at = o.optString("at").ifBlank { "刚刚" },
    )
}

/** 写草稿；返回 false 表示封不住（Keystore 异常）—— 调用方不提示，草稿机制坏了不该妨碍改数据 */
private fun writePhotoEditDraft(
    store: SyncStore,
    id: String,
    photoType: String,
    date: String,
    tags: String,
    note: String,
): Boolean {
    val o = JSONObject()
        .put("row_id", id)
        .put("photo_type", photoType)
        .put("date", date)
        .put("tags", tags)
        .put("note", note)
        .put("at", Dates.nowHms())
        .put("ts", System.currentTimeMillis())
    val sealed = LocalCrypto.seal(PHOTO_EDIT_DRAFT_AAD, o.toString()) ?: return false
    store.setMeta(PHOTO_EDIT_DRAFT_META, sealed)
    return true
}

@Composable
private fun EditDialog(app: AppContainer, row: Row, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val d = row.data
    // 打开弹窗那一刻的四项原值 —— 草稿「有没有写东西」按它判，丢弃草稿也回到它
    val origType = d.str("photo_type") ?: "belly"
    val origDate = (d.str("created_at") ?: "").take(10)
    val origTags = tagList(row).joinToString(",")
    val origNote = d.str("note") ?: ""
    var photoType by remember { mutableStateOf(origType) }
    var date by remember { mutableStateOf(origDate) }
    var tags by remember { mutableStateOf(origTags) }
    var note by remember { mutableStateOf(origNote) }
    var saving by remember { mutableStateOf(false) }
    // 第 343 轮：保存失败原来只弹一句 toast，而 dump 抓不到 toast —— 离线保存时
    // 弹窗不关、按钮回「保存」，用户看到的就是「点了没反应」（第 330 轮现场）。
    // 现在同一句真话常驻在按钮上方，改任何一项就清掉，不必再猜。
    var saveFail by remember { mutableStateOf<String?>(null) }
    // 红字放在按钮下方（放上方会把「保存」顶出 620dp 的可视区），但要保证它真的被看见：
    // 一出现就滚到底。否则红字落在滚动区外，用户只看得到一闪而过的 toast（第 343 轮实测）。
    val scrollState = rememberScrollState()
    LaunchedEffect(saveFail) {
        if (saveFail != null) {
            kotlinx.coroutines.delay(60)
            scrollState.animateScrollTo(scrollState.maxValue)
        }
    }
    var datePick by remember { mutableStateOf<String?>(null) }

    // 第 369 轮：草稿恢复（规矩见上方 PHOTO_EDIT_DRAFT_* 注释）
    val store = app.store
    var draftAt by remember(row.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(row.id) {
        val draft = withContext(Dispatchers.IO) { readPhotoEditDraft(store) } ?: return@LaunchedEffect
        // 只恢复自己那张照片的草稿：恢复成别的照片的草稿等于把 A 的描述写到 B 上
        if (draft.id != row.id) return@LaunchedEffect
        if (draft.photoType.isNotBlank()) photoType = draft.photoType
        if (draft.date.isNotBlank()) date = draft.date
        tags = draft.tags
        note = draft.note
        saveFail = null
        draftAt = draft.at
    }
    // 改了就存（1.2s 防抖）：四项都与打开时一样则不写，免得「点开看一眼」也留下草稿
    LaunchedEffect(row.id, photoType, date, tags, note) {
        val changed = photoType != origType || date != origDate || tags != origTags || note != origNote
        if (!changed) return@LaunchedEffect
        delay(1200)
        withContext(Dispatchers.IO) { writePhotoEditDraft(store, row.id, photoType, date, tags, note) }
    }

    // 第 247 轮（网页 `editingIsVideo`）：编辑视频时标题不能还写「编辑照片信息」
    val editingIsVideo = d.str("media_type") == "video"

    Dialog(onDismissRequest = { if (!saving) onDismiss() }) {
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
            Column(
                Modifier.fillMaxWidth(0.94f).heightIn(max = 620.dp).verticalScroll(scrollState).padding(20.dp),
            ) {
                Text(
                    if (editingIsVideo) "编辑视频信息" else "编辑照片信息",
                    style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(12.dp))

                // 第 369 轮：草稿恢复提示条（48dp，与记录页数值弹窗 / 用药方案同一套文案与触控）
                draftAt?.let { at ->
                    Row(
                        Modifier.fillMaxWidth().height(48.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "已恢复 $at 自动存的草稿",
                            fontSize = 13.sp,
                            lineHeight = 20.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f),
                        )
                        Box(
                            Modifier.height(48.dp).clickable {
                                // 丢弃 = 连恢复出来的值一起清（四项回到打开时的原值），
                                // 否则「丢弃草稿」只清了提示条、框里还是那份恢复的值（第 277 轮的老坑）
                                scope.launch {
                                    withContext(Dispatchers.IO) { store.setMeta(PHOTO_EDIT_DRAFT_META, null) }
                                }
                                photoType = origType
                                date = origDate
                                tags = origTags
                                note = origNote
                                saveFail = null
                                draftAt = null
                            },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("丢弃草稿", fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }

                Text("日期", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedButton(onClick = { datePick = date }, enabled = !saving) { Text(date) }
                Spacer(Modifier.height(4.dp))
                // 第 247 轮（网页 `editWeekPreview`）：改日期后孕周跟着重算，用户能先看到结果再保存
                Text(
                    app.repo.weekHintOn(date),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                Spacer(Modifier.height(12.dp))
                Text("分类", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                ChipSelector(options = PHOTO_TYPE_OPTIONS, selected = photoType, onSelect = { photoType = it; saveFail = null }, enabled = !saving)

                Spacer(Modifier.height(12.dp))
                Text("标签（可选）", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                QuickTags(tags, onFull = { onDone("最多添加 8 个标签，先删掉一个再加") }) { tags = it }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = tags,
                    onValueChange = { tags = it; saveFail = null },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !saving,
                    placeholder = { Text("用逗号分隔，留空 = 清空全部标签", style = MaterialTheme.typography.bodySmall) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    // 第 339 轮：加一个能按的「清空」。
                    // 起因是第 326 轮想把描述清空（留空 = 清空）没验成 —— 用 adb 键事件把 Compose
                    // 输入框逐字删空并不可靠（L-577），dump 里看着空了、提交上去的还是老值。给一个
                    // 明确的手势入口，用户和自动验证都不用再赌「删干净没有」。
                    trailingIcon = {
                        if (tags.isNotEmpty() && !saving) {
                            TextButton(onClick = { tags = "" }) { Text("清空") }
                        }
                    },
                )
                // 第 247 轮（第 16 点）：编辑框也要说清上限，和上传框一个口径
                Text("最多 8 个，每个 16 字以内；点常用标签可快速增删", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

                Spacer(Modifier.height(12.dp))
                Text("描述", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it; saveFail = null },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !saving,
                    minLines = 2,
                    shape = RoundedCornerShape(12.dp),
                    // 同上（第 339 轮）：右侧一个「清空」，点一下就把描述清掉；
                    // 保存时空串会被显式发成 ""（服务端落 NULL），所以「清空 + 保存」真的会把
                    // NAS 上那条描述一起清掉，不是只清了界面上这份。
                    trailingIcon = {
                        if (note.isNotEmpty() && !saving) {
                            TextButton(onClick = { note = "" }) { Text("清空") }
                        }
                    },
                )
                Text(
                    "留空保存 = 清掉这条描述（不是「没改动」）",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onDismiss, enabled = !saving, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(
                        onClick = {
                            // 第 247 轮：保存闸门（网页 `editSaving`）—— 连点两次会发两次 PUT，
                            // 第二次带着第一次的结果做基准，白写一遍 updated_at。
                            if (!saving) {
                                saving = true
                                // 孕周按**编辑后的日期**重算（网页 `gestational_week: gestationalWeekOn(editDate)`）。
                                // 改了日期孕周就跟着变；无基准 / 早于 LMP 必须**显式发 null 清旧值**，
                                // 否则库里留着「9 月拍的照片写着孕 27 周」这种自相矛盾。
                                val wk = app.repo.weekOn(date)
                                scope.launch {
                                    // 孕周按**编辑后的日期**重算（网页 `gestational_week: gestationalWeekOn(editDate)`）。
                                    // 改了日期孕周就跟着变；无基准 / 早于 LMP 必须**显式发 null** 清旧值。
                                    val patch = JSONObject().apply {
                                        put("photo_date", date)
                                        put("note", note)
                                        put("photo_type", photoType)
                                        put("gestational_week", wk?.first ?: JSONObject.NULL)
                                        put("gestational_day", wk?.second ?: JSONObject.NULL)
                                        // 空串 = 显式清空（服务端 serializeTags 会落 NULL），与「没传」区分
                                        put("tags", tags)
                                    }
                                    // 第 345 轮：从「直写 PUT /photos/:id」改成走 outbox（§5 断网写入可靠）。
                                    // 本地事务 + 密文落盘先成立，弹窗当场关掉；联网 / 回前台 / 开机由
                                    // 同步引擎补推。失败只剩「本地落盘失败」这一类，网络类不再在这里出现。
                                    runCatching { withContext(Dispatchers.IO) { app.repo.savePhotoMeta(row.id, patch) } }
                                        .onSuccess {
                                            // 第 369 轮：保存成功才清草稿（与录音/用药同一口径）
                                            withContext(Dispatchers.IO) { store.setMeta(PHOTO_EDIT_DRAFT_META, null) }
                                            saving = false
                                            onDismiss()
                                            onDone("已保存到手机，联网后自动同步到 NAS")
                                        }
                                        .onFailure {
                                            saving = false
                                            saveFail = photoSaveFailText(it)
                                            onDone(photoSaveFailText(it))
                                        }
                                }
                            }
                        },
                        enabled = !saving,
                        modifier = Modifier.weight(1f),
                    ) { Text(if (saving) "保存中…" else "保存") }
                }
                // 红字放在按钮**下方**：弹窗高度封顶 620dp，放在上方会把「保存」顶出可视区
                // （第 343 轮第一次摆法实测就被顶下去了）。放下面按钮始终可按，红字在滚动区内。
                saveFail?.let { msg ->
                    Spacer(Modifier.height(10.dp))
                    Text(
                        msg,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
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
private fun DeleteOneDialog(
    row: Row,
    sharedCount: Int,
    busy: Boolean = false,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val d = row.data
    val isVideo = d.str("media_type") == "video"
    val whenText = Dates.parseDate(d.str("created_at"))
        ?.let { "${it.year}年${it.monthValue}月${it.dayOfMonth}日" }
        ?: (d.str("created_at") ?: "").take(10)
    val week = weekSuffix(d.intOrNull("gestational_week"))
    val note = (d.str("note") ?: "").trim().let { if (it.length > 20) it.take(20) + "…" else it }
    val cover = d.intOrNull("is_cover") == 1
    ConfirmDialog(
        title = if (isVideo) "删除这段视频？" else "删除这张照片？",
        body = "${whenText}${week}" + (if (note.isNotBlank()) " · $note" else "") + "。" +
            (if (cover) "这是纪念相册的封面。" else "") +
            if (sharedCount > 0) {
                // 文件还有别人在用：服务端只删记录（`mediaDedup.otherRefCount`），别承诺删文件
                "这份文件和另外 $sharedCount 条记录共用，删除后文件会保留在 NAS 上。"
            } else "文件会一起从 NAS 上删除，无法恢复。",
        confirmLabel = if (busy) "删除中…" else "删除",
        busy = busy,
        // 危险动作要用错误色确认钮（网页 `positiveButtonProps: { type: 'error' }`），
        // 之前和「取消」一样是主色，一眼看不出这是不可恢复的操作
        danger = true,
        onDismiss = onDismiss,
        onConfirm = onConfirm,
    )
}

/** 孕周后缀，卡片 / 删除确认 / 预览三处同一口径（第 247 轮：原来各写一遍，容易一处改了别处没改） */
private fun weekSuffix(week: Int?): String = if (week != null && week >= 0) " · 孕${week}周" else ""

/**
 * 与目标行共用同一份字节的**其它**记录条数（第 88 轮）。
 *
 * 判据与服务端 `mediaDedup.otherRefCount` 对齐：任一方的 `file_path` 或 `thumbnail_path`
 * 落在对方这两个字段里就算共用（视频的封面也是共享的，只比 `file_path` 会漏）。
 * 只用于把删除确认的文案说准 —— 真正删不删文件由服务端说了算。
 */
/**
 * 第 312 轮：相册删除是**直写**动作（`DELETE /photos/:id` 当场打给 NAS，不走 outbox 队列），
 * 所以不能照搬 `failHintOf` 的 Offline 句 ——「联网后会自动补上」对这条路径是谎话：
 * 请求失败就是没删成，文件仍在 NAS 上，只能用户联网后再点一次。
 * 档位仍然复用同一套 `FailKind`（断网 / 5xx / 令牌 / 证书 / 4xx），只是把「会不会自己补」换成真话。
 */
/**
 * 第 343 轮：相册「编辑照片信息 → 保存」当时是**直写**（`PUT /photos/:id`），没有 outbox 通道，
 * 失败只弹 toast（dump 抓不到、用户看到的是「点了没反应」，第 330 轮现场），所以把真话常驻进弹窗。
 *
 * 第 345 轮：这条写路径改走 outbox 之后，**网络类失败不再走到这里** —— 保存已经在本地事务里
 * 成立（密文落盘 + dirty/local_seq），联网由同步引擎补推。这里只剩「本地都没落下」这一类
 * （库损坏 / 磁盘满 / 该行已被清掉），所以说的是「没存到手机上」，而不是「NAS 上没改成」。
 */
private fun photoSaveFailText(e: Throwable): String {
    val detail = e.message?.takeIf { it.isNotBlank() }
    return "没存到手机上：${detail ?: "本地数据库写入失败（可能是存储空间不足）"} —— 这条改动没有落下，稍后再点一次保存"
}

private fun deleteFailText(kind: FailKind?, count: Int, detail: String? = null): String {    val what = if (count > 1) "这 $count 项" else "这张照片"
    return when (kind) {
        FailKind.Offline ->
            "没连上 NAS（没网或设备不在线）—— ${what}没删掉，文件还在，联网后再点一次删除"
        FailKind.ServerDown ->
            "NAS 暂时不可用（重启或磁盘忙）—— ${what}没删掉，文件还在，稍后再点一次删除"
        FailKind.Auth, FailKind.Tls -> failHintOf(kind, what)
        else -> failHintOf(kind, what, detail)
    }
}

/**
 * 第 316 轮：相册上传失败里「没进待传队列」的那一支，同样是**直写动作** ——
 * `PendingPhotos` 只在 `isRetryableTransport()`（断网 / 5xx 可重试）且拿到 `UploadSource` 时才入队；
 * 4xx 拒收、以及连 `UploadSource` 都没建起来的失败，字节**没有落在手机上**，队列里也没有。
 * 原来这一行直接拼 `e.message`（`java.io.IOException: …` / `org.json…` 这种原文），
 * 与第 312 轮删除同一个坑：文案必须说清「没排队、要你自己再点一次」，并且 4xx 摆服务端原话。
 */
private fun uploadFailText(e: Throwable, name: String): String {
    val detail = e.message?.takeIf { it.isNotBlank() }
    return when (e.failKind()) {
        FailKind.Offline ->
            "$name（没连上 NAS：没网或设备不在线。这份文件没排进待传队列，联网后再点一次上传）"
        FailKind.ServerDown ->
            "$name（NAS 暂时不可用：服务重启或磁盘忙。这份文件没排进待传队列，稍后再点一次上传）"
        FailKind.Auth -> "$name（这台设备的配对已失效，请到设置页重新配对）"
        FailKind.Tls -> "$name（${failHintOf(FailKind.Tls, "这份文件", detail)}）"
        else -> "$name（${detail ?: "服务端没说明原因（HTTP ${(e as? ApiException)?.httpCode ?: 0}）"}"
    }
}

private fun sharedRefCount(row: Row, others: List<Row>): Int {
    val paths = listOf(row.data.str("file_path"), row.data.str("thumbnail_path"))
        .filterNotNull().filter { it.isNotBlank() }
    if (paths.isEmpty()) return 0
    return others.count { other ->
        if (other.id == row.id) return@count false
        val theirs = listOf(other.data.str("file_path"), other.data.str("thumbnail_path"))
            .filterNotNull().filter { it.isNotBlank() }
        paths.any { p -> theirs.any { t -> t == p } }
    }
}

@Composable
private fun ConfirmDialog(
    title: String,
    body: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
    busy: Boolean = false,
    danger: Boolean = false,
) {
    Dialog(onDismissRequest = { if (!busy) onDismiss() }) {
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
            Column(Modifier.fillMaxWidth(0.9f).padding(20.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(10.dp))
                Text(body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(18.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = onDismiss, enabled = !busy, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(
                        onClick = onConfirm,
                        enabled = !busy,
                        modifier = Modifier.weight(1f),
                        colors = if (danger) {
                            androidx.compose.material3.ButtonDefaults.buttonColors(
                                containerColor = MaterialTheme.colorScheme.error,
                                contentColor = MaterialTheme.colorScheme.onError,
                            )
                        } else androidx.compose.material3.ButtonDefaults.buttonColors(),
                    ) { Text(confirmLabel) }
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
    // 第 394 轮（CS-44）：不再只记一个 `imageFailed = true` —— 失败要留住**原因**，文案由原因决定。
    var imageError by remember(row.id) { mutableStateOf<Throwable?>(null) }
    var imageDone by remember(row.id) { mutableStateOf(false) }
    var imageSlow by remember(row.id) { mutableStateOf(false) }
    var imageAttempt by remember(row.id) { mutableIntStateOf(0) }
    var saving by remember(row.id) { mutableStateOf(false) }
    // 第 398 轮（CS-44 规则 4 第三处入口）：保存到手机失败以前只弹一句 Toast ——
    // 「保存失败：xxx」一闪就没，用户还没看清就不知道刚才那次点击到底成没成、该不该再点。
    // 这里留住异常，在按钮下面就地写出原因（与 R394 原图预览、R396 产检下载原件同一模板）。
    var saveError by remember(row.id) { mutableStateOf<Throwable?>(null) }
    val scope = rememberCoroutineScope()

    // 中间态：取原图不再是一屏灰图干等 4 分钟。7 秒还没到就说明「NAS 没马上回包」，
    // 把正在重试这件事说出来（CS-44 规则 3：串行多线路必须有可见中间态）。
    LaunchedEffect(row.id, imageAttempt) {
        if (isVideo) return@LaunchedEffect
        imageSlow = false
        delay(7_000)
        if (!imageDone && imageError == null) imageSlow = true
    }

    /**
     * 网页端的「下载原文件 / 下载视频」是 `<a download>`；手机上等价于把字节落到系统「下载」
     * （`MediaStore.Downloads`，与产检导出同一个 `saveToDownloads`）。视频已经下过就用缓存那份，
     * 没下过（比如放不出来、缓存被淘汰）就在这次点击里补拉。
     */
    fun downloadOriginal() {
        if (saving) return
        saving = true
        saveError = null
        scope.launch {
            val name = downloadName(d, row.id)
            val mime = mimeForName(name)
            val path = withContext(Dispatchers.IO) {
                runCatching {
                    val src = if (isVideo && videoFile.exists() && videoFile.length() > 0) videoFile else {
                        val tmp = java.io.File(ctx.cacheDir, "dl_${row.id}.${name.substringAfterLast('.')}")
                        // 第 153 轮：图片也改走同一条流式落盘。相册口子允许 100MB 的原图，
                        // 之前 `photoFile()` 会把整张图读进一个 ByteArray —— 一张 4K 长图就够把堆顶到 OOM，
                        // 而且 OOM 是 Error 不是 Exception，`runCatching` 也接不住，整个页面会崩。
                        // `photoDownloadTo` 先写 `.part` 再 rename，断在半路不会留下被当成缓存的半截文件。
                        app.api.photoDownloadTo(row.id, tmp) { done, total ->
                            if (isVideo && total > 0) videoProgress = ((done * 100) / total).toInt().coerceIn(0, 100)
                        }
                        tmp
                    }
                    val saved = saveToDownloads(ctx, src, name, mime)
                    if (src != videoFile) runCatching { src.delete() }
                    saved
                }
            }
            saving = false
            val saved = path.getOrNull()
            if (saved != null) {
                saveError = null
                Toast.makeText(ctx, "已保存到「$saved」", Toast.LENGTH_LONG).show()
            } else {
                // 失败不再只弹 Toast：原因留在页面上，按钮还能再点一次（Toasty 一闪就没，也没法截图取证）
                saveError = path.exceptionOrNull() ?: java.io.IOException("保存失败，原因未知")
            }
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
            // 第 403 轮（L-694）：底部「日期 · 分类」这一行被手势条压住（1.0 与 1.3x 都会，底边正好 = 屏高）。
            // 根因不在内边距，而在窗口尺寸对不上：`dumpsys window` 里这个弹窗窗口
            //   mAttrs=(0,0)(1344x**2991**)（按整屏报高，即 Compose 根视图的可用高），
            //   Frames= frame=[0,159][1344,**2920**]（被状态栏/导航栏 inset 真裁掉了 230px）。
            // 也就是 `fillMaxSize()` 的「底」在 3150 附近，而屏幕只到 2992 —— 最下面那 230px 永远看不见。
            // `navigationBarsPadding()` 在这种窗口里拿到的是 0（实测：加它前后位置一格没动），
            // 所以这里按「被裁掉的高度 + 想要留白」直接让位：230px(≈77dp) + 18dp ≈ 96dp。
            Column(Modifier.fillMaxSize().navigationBarsPadding().padding(top = 28.dp, bottom = 96.dp)) {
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
                                    SaveFailText(saveError)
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
                        val err = imageError
                        // 第 394 轮（CS-44）：失败文案**只能来自异常本身**。以前这里写死「这个文件在这台手机上
                        // 预览不了 / 可能是文件已丢失，或该格式不支持（如 TIFF）」，挂起桩真跑时 NAS 明明只是
                        // 没回包，用户却被告知照片没了（L-684）。
                        val explainable = err is PhotoImages.PhotoMissingException ||
                            err is PhotoImages.PhotoDecodeException ||
                            err is PhotoImages.PhotoTooLargeException
                        if (imageDone && err != null) {
                            val kind = err.failKind()
                            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                                Icon(
                                    Icons.Outlined.BrokenImage,
                                    contentDescription = null,
                                    tint = Color.White.copy(alpha = 0.5f),
                                    modifier = Modifier.size(40.dp),
                                )
                                Spacer(Modifier.height(10.dp))
                                Text(
                                    err.message?.takeIf { it.isNotBlank() } ?: "这张图没取到，原因未知",
                                    color = Color.White.copy(alpha = 0.88f),
                                    style = MaterialTheme.typography.bodySmall,
                                    textAlign = TextAlign.Center,
                                )
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    when (kind) {
                                        FailKind.Offline -> "图和记录都没丢；NAS 那边通了就能看，不用改手机网络设置"
                                        FailKind.ServerDown -> "等 NAS 缓过来再试（服务重启 / 磁盘忙）"
                                        FailKind.Rejected -> "服务端拒绝了这次读取，到网页端看一眼"
                                        FailKind.Auth -> "这台设备的配对失效了，到设置页重新配对"
                                        FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，点重试再来一次"
                                        FailKind.Tls -> "到设置页「连接」卡清除证书信任后重新配对"
                                        else -> if (explainable) {
                                            // 第 398 轮：这一句原来说「原图还在 NAS 上」—— 但「文件已经不在」这一档
                                            // 说的正是原件没了，同一屏两句对着干。按异常分开说。
                                            if (err is PhotoImages.PhotoMissingException) "NAS 上确实没有这份文件了（照片记录还在，可能被清理过）"
                                            else "原图在 NAS 上，但本机这会儿显示不了，可以下载到手机再看"
                                        } else "过一会儿再试"
                                    },
                                    color = Color.White.copy(alpha = 0.6f),
                                    style = MaterialTheme.typography.labelSmall,
                                    textAlign = TextAlign.Center,
                                )
                                Spacer(Modifier.height(10.dp))
                                if (explainable) {
                                    DownloadLink("下载原文件", saving = saving) { downloadOriginal() }
                                    SaveFailText(saveError)
                                } else {
                                    DownloadLink("重试", saving = false) {
                                        imageDone = false
                                        imageError = null
                                        imageSlow = false
                                        imageAttempt++
                                    }
                                }
                            }
                        } else {
                            Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
                                PhotoImage(
                                    app.api, row.id, full = true,
                                    modifier = Modifier.fillMaxWidth(),
                                    contentScale = ContentScale.Fit,
                                    attempt = imageAttempt,
                                    onResult = { e ->
                                        imageError = e
                                        imageDone = true
                                    },
                                )
                                // 中间态（CS-44 规则 3）：取原图期间不能只是一屏灰图；7 秒还没回就说出「在重试」
                                if (!imageDone) {
                                    Column(
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        modifier = Modifier.align(Alignment.Center)
                                            .clip(RoundedCornerShape(12.dp))
                                            // 第 394 轮实拍：0.55 太透，底下的破图标会透到转圈上，看着像「坏图 + 转圈」
                                            .background(Color.Black.copy(alpha = 0.86f))
                                            .padding(horizontal = 20.dp, vertical = 16.dp),
                                    ) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(22.dp),
                                            color = Color.White,
                                            strokeWidth = 2.dp,
                                        )
                                        Spacer(Modifier.height(10.dp))
                                        Text(
                                            if (imageSlow) "NAS 没马上回包，正在换线路重试（最多 90 秒）" else "正在取原图…",
                                            color = Color.White.copy(alpha = 0.9f),
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                }
                            }
                        }
                    }
                    if (total > 1) {
                        IconButton(
                            onClick = { onStep(-1) },
                            modifier = Modifier.align(Alignment.CenterStart).background(Color.Black.copy(alpha = 0.35f), CircleShape),
                        ) {
                            // 第 247 轮（第 37 点）：读屏文案「上一张/下一张」在视频上也说「张」，
                            // 改成「上一项/下一项」；Compose 里这条就是 contentDescription。
                            Text("‹", color = Color.White, fontSize = 28.sp, modifier = Modifier.semantics { contentDescription = "上一项" })
                        }
                        IconButton(
                            onClick = { onStep(1) },
                            modifier = Modifier.align(Alignment.CenterEnd).background(Color.Black.copy(alpha = 0.35f), CircleShape),
                        ) {
                            Text("›", color = Color.White, fontSize = 28.sp, modifier = Modifier.semantics { contentDescription = "下一项" })
                        }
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
                        // 第 247 轮（第 36 点）：信息栏要区分照片/视频，原来只写分类 ——
                        // 视频预览里写「孕肚照」会让人以为这是一张照片
                        (if (isVideo) "视频" else "照片") + " · " + photoTypeLabel(d.str("photo_type")),
                        color = Color.White.copy(alpha = 0.6f),
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
    }
}

// ---------------- 工具 ----------------

/**
 * 第 398 轮（CS-44 规则 2/4）：保存到手机失败后，把**原因**写在按钮下面。
 *
 * 规则与 R394/R396 一致：第一行是异常原句（`mapIoError` 已分好「没握上手 / 握上手没回包 / 中途断了」），
 * 第二行只在 `failHintOrNull` 认为有必要时补一句「该怎么办」—— `Offline` 档返回 null，
 * 免得把「连上了但一直没回包」又讲回成「没网」。没有任何异常时不占位（不留空白行）。
 */
@Composable
private fun SaveFailText(err: Throwable?) {
    if (err == null) return
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 12.dp)) {
        Spacer(Modifier.height(6.dp))
        Text(
            err.message?.takeIf { it.isNotBlank() } ?: "保存失败，原因未知",
            color = Color.White.copy(alpha = 0.85f),
            style = MaterialTheme.typography.labelSmall,
            textAlign = TextAlign.Center,
        )
        val hint = err.failHintOrNull("文件")
        if (hint != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                hint,
                color = Color.White.copy(alpha = 0.6f),
                style = MaterialTheme.typography.labelSmall,
                textAlign = TextAlign.Center,
            )
        }
        Spacer(Modifier.height(4.dp))
        // 第 398 轮：这一句以前写死「NAS 上的原件与这条记录都还在」—— 而 404「文件不存在」这一档
        // 恰恰是原件**已经没了**。同一屏上一行说「文件不在了」、下一行说「原件还在」，正是 L-684 那一类
        // 自相矛盾（用户不知道该信哪句）。所以按档位分：可重试的三档才承诺「原件与记录都在」，
        // 4xx 只说记录还在、文件要回网页端看。
        Text(
            when (err.failKind()) {
                FailKind.Offline, FailKind.ServerDown, FailKind.Signature ->
                    "再点一次会重试，NAS 上的原件与这条记录都还在"
                FailKind.Rejected -> "这条记录还在；NAS 上的文件要看网页端那边的情况"
                else -> "这条记录还在，可到网页端核对这份文件"
            },
            color = Color.White.copy(alpha = 0.55f), style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center,
        )
    }
}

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
    return md + weekSuffix(d.intOrNull("gestational_week"))
}

private fun previewTitle(d: JSONObject): String {
    val date = Dates.parseDate(d.str("created_at"))
    val head = if (date != null) "${date.year}年${String.format(Locale.US, "%02d", date.monthValue)}月${String.format(Locale.US, "%02d", date.dayOfMonth)}日" else (d.str("created_at") ?: "").take(10)
    return head + weekSuffix(d.intOrNull("gestational_week"))
}

private fun photoTypeLabel(type: String?): String = when (type) {
    // 第 247 轮（第 42 点）：与 `PHOTO_TYPE_LABELS` 同步去 emoji —— 预览信息栏里
    // 彩色 emoji 和白色小字并排，深色底上还会变形
    "maternity" -> "孕妇照"
    "belly" -> "孕肚照"
    "baby" -> "婴儿照"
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

/**
 * 系统选择器有时只回一个 `media id` 当文件名（第 152 轮实测：选 `/sdcard/Download/r152-video.mp4`，
 * App 里显示成「已选 1 个文件（**866.mp4** · 17.4 MB）」，补传后的待上传卡也照抄「866.mp4」）。
 * 网页端 `<input type=file>` 拿到的是真文件名，手机端拿到的是 Photo Picker 的内部 id ——
 * 用户根本认不出这是自己刚挑的那段视频。
 *
 * 这里只处理「主名全是数字」这一种：就地合成 `视频_12-19_1244.mp4` / `照片_…`。
 * **扩展名必须保留**，`uploadExt(name, mime)` 和上传时拼的 `photo.<ext>` 都靠它。
 */
internal fun friendlyPickName(
    raw: String,
    isVideo: Boolean,
    now: java.util.Date = java.util.Date(),
): String {
    val base = raw.substringBeforeLast('.', raw)
    if (base.isEmpty() || !base.all { it.isDigit() }) return raw
    val ext = raw.substringAfterLast('.', "")
    val stamp = java.text.SimpleDateFormat("MM-dd_HHmm", Locale.CHINA).format(now)
    val tag = if (isVideo) "视频" else "照片"
    return if (ext.isBlank()) "${tag}_$stamp" else "${tag}_$stamp.$ext"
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
