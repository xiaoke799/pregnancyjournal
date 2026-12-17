@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.xiaoke799.pregnancyjournal.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Divider
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.PendingReport
import com.xiaoke799.pregnancyjournal.data.PendingReports
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.ApiException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 产检计划（对齐 `views/CheckupScheduleView.vue`）。
 *
 * 真源口径：
 *  · 标准排期来自服务端随包的 `checkup_schedule.json`（`GET /checkup-schedule`，含完成状态）；
 *  · 「计划日」存 `schedule_dates`（`POST /checkup-schedule/schedule-date`，协议里明确不同步这张表）；
 *  · 「标记完成 / 取消完成」走 `PUT|DELETE /checkup-schedule/:id/complete`，
 *    服务端的显示口径是「孕周区间命中 ∪ notes 里的 [cs_00X] 标记」，还会回报
 *    `still_completed`（用户自己填过同孕周记录时仍算完成）与 `date_cleared`；
 *  · 自定义产检存 `custom_checkup`（upsert 同步表）——新增/删除走 outbox，离线可用。
 *
 * 与网页端一致的部分：顶部摘要（已完成 X/Y + 进度条 + 下一次产检）、「本次推荐」琥珀条、
 * 卡片左色条（必检=粉 / 自定义=蓝 / 完成=绿）、孕周徽章、预计日期 + 还有 N 天、
 * 「计划」日期框、检查准备（可折叠）、检查内容子项（可折叠）、底部标记完成 / 已完成 + 取消完成。
 *
 * 第 29 轮补上检查单（报告）：分类标签 + 84dp 瓦片（无子项条目）、子项行内的「📎 上传」与
 * 64dp 小瓦片、预览弹窗（图片直读 / PDF 用系统 PdfRenderer 渲染 + 翻页）、删除（只在预览里，
 * 带二次确认）、下载原件（落系统「下载/孕程记」）。见 `CheckupReports.kt`。
 *
 * 第 30 轮补上「NAS选择」上传：报告区（无子项条目）多一个蓝色虚线的 NAS 按钮、子项行右侧多一个
 * 显示器小图标，点开 `CkNasBrowserDialog`（`/files/browse` 逐层浏览，点文件即导入），
 * 走 `POST /checkups/:id/reports/from-nas`（服务端自己复制文件并复核扩展名 / 真 PDF）。
 * 手机宽度下按网页 `@media ≤768px` 的口径隐藏「当前: 全部」提示，上传栏只留两个按钮。
 *
 * 仍未做：纪念册 / 原始文件包导出（`export` 下的三条接口），留到后续轮次。
 */

// ---- 本页配色（对齐 CheckupScheduleView.vue 的 --ck-* 令牌；主色沿用 Theme 的 #E06A78） ----
// 报告区（CheckupReports.kt）共用这套令牌，所以是 internal 而不是 private。
internal val CkDone = Pj.c(0xFF4EA750)
internal val CkDoneBg = Pj.c(0xFFF1FAF4)
internal val CkDoneInk = Pj.c(0xFF3F7F42)
internal val CkInfo = Pj.c(0xFF4FB6E8)
internal val CkInfoBg = Pj.c(0xFFF4F8FF)
internal val CkInfoInk = Pj.c(0xFF17709B)
internal val CkAttn = Pj.c(0xFFF0A020)
internal val CkAttnBg = Pj.c(0xFFFFF9EC)
internal val CkAttnLine = Pj.c(0xFFF0DFB8)
internal val CkAttnInk = Pj.c(0xFF7D4F0D)
internal val CkDanger = Pj.c(0xFFE64646)
internal val CkDangerBg = Pj.c(0xFFFDF2F2)
internal val CkDangerInk = Pj.c(0xFFB32D2D)
internal val CkLine = Pj.c(0xFFEFE7EF)
internal val CkLineSoft = Pj.c(0xFFF1EBF2)
internal val CkInk = Pj.c(0xFF1F1730)
internal val CkInk2 = Pj.c(0xFF5C5275)
internal val CkInk3 = Pj.c(0xFF6B6480)
internal val CkSurface2 = Pj.c(0xFFF6F1EE)
internal val CkCream = Pj.c(0xFFFFF9EC)
internal val CkBlueTint = Pj.c(0xFFF4F8FF)
internal val CkPinkTint = Pj.c(0xFFFFF5FA)

// ---- 数据模型 ----
private data class CkSub(val name: String, val required: Boolean)

private data class CkItem(
    val key: String,
    val custom: Boolean,
    val id: String,
    val name: String,
    val weekRange: String?,
    val weekStart: Int?,
    val weekEnd: Int?,
    val expectedDate: String?,
    val checkupDate: String?,
    val notes: String?,
    val items: List<CkSub>,
    val isMandatory: Boolean,
    val isCompleted: Boolean,
    val completedAt: String?,
    val preparation: List<String>,
)

@Composable
fun CheckupScreen(app: AppContainer) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val version by app.store.changes.collectAsStateWithLifecycle()
    val listState = rememberLazyListState()

    val pid = remember(version) { runCatching { app.repo.pregnancyId() }.getOrNull() }
    val lmp = remember(version) { app.repo.pregnancy()?.data?.str("last_period_date")?.let { Dates.parseDate(it) } }
    val week = remember(version) { app.repo.gestation().weeks }

    var standard by remember { mutableStateOf<List<CkItem>>(emptyList()) }
    var dates by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var pendingKeys by remember { mutableStateOf(setOf<String>()) }
    var showAdd by remember { mutableStateOf(false) }
    var pendingDelete by remember { mutableStateOf<CkItem?>(null) }
    // 计划日选择（Compose 日期弹窗需要宿主持有状态，不能像平台弹窗那样在 onClick 里直接 show）
    var planDatePick by remember { mutableStateOf<Pair<CkItem, String>?>(null) }

    // ---- 检查单（报告）状态 ----
    // `reportMap` 按条目 key 缓存；上传进度 key = 条目 key + "::" + 子项（同一卡片的不同子项互不干扰，
    // 与网页端 `uploadBusyKey` 同一口径）。报告行不在同步协议里，每次进页面/刷新都从 NAS 重读。
    var reportMap by remember { mutableStateOf<Map<String, List<CkReport>>>(emptyMap()) }
    var reportsLoading by remember { mutableStateOf(false) }
    // 有一张卡的报告是从本地缓存读出来的（在线请求失败了）⇒ 页面顶部给一句提示，
    // 别让人以为「NAS 上就这些报告」。
    var reportsOffline by remember { mutableStateOf(false) }
    var uploadProgress by remember { mutableStateOf<Map<String, Pair<Int, Int>>>(emptyMap()) }
    var reportsEpoch by remember { mutableStateOf(0) }
    var preview by remember { mutableStateOf<Pair<CkItem, CkReport>?>(null) }
    var uploadTarget by remember { mutableStateOf<CkUploadTarget?>(null) }
    // 「NAS选择」：目标（条目 + 子项 + 分类）+ 导入中的报错（弹窗留在原地，把服务端那句话显示出来）
    var nasTarget by remember { mutableStateOf<CkUploadTarget?>(null) }
    var nasBusy by remember { mutableStateOf(false) }
    var nasError by remember { mutableStateOf<String?>(null) }
    // 「先存手机」的报告队列：断网时勾的文件不再丢，页面顶上给一条「待上传 N 份」，
    // 同步一成功（AppContainer 里 onSynced）就自动补传；数量一变这里跟着刷新。
    val pendingEpoch by app.pendingReportChanges.collectAsStateWithLifecycle()
    var pendingFiles by remember { mutableStateOf(emptyList<PendingReport>()) }
    LaunchedEffect(pendingEpoch, version) {
        pendingFiles = withContext(Dispatchers.IO) { PendingReports.list(ctx) }
        // 补传成功后要重读一次报告列表：否则刚传上去的那份不出现，
        // 顶部那条「离线：报告列表来自本地缓存」也会一直挂到下次进页面。
        if (pendingEpoch > 0) reportsEpoch += 1
    }

    // 同步一旦成功，说明网络现在通了：把报告列表重读一次，顺手摘掉「离线」提示。
    // 不这么做的话，断网进页面 → 联网 → 页面还挂着「报告来自本地缓存」，看着像没恢复。
    val syncState by app.sync.status.collectAsStateWithLifecycle()
    var seenSyncAt by remember { mutableStateOf(syncState.lastSyncAt) }
    LaunchedEffect(syncState.lastSyncAt) {
        val at = syncState.lastSyncAt
        if (at != null && at != seenSyncAt) {
            seenSyncAt = at
            reportsEpoch += 1
        }
    }

    LaunchedEffect(reload, pid) {
        if (pid == null) {
            loading = false
            loadError = "NAS 上还没有孕期数据"
            return@LaunchedEffect
        }
        if (!app.prefs.isPaired) {
            loading = false
            loadError = "还没有配对这台设备"
            return@LaunchedEffect
        }
        loading = true
        val cached = app.store.meta("checkup_schedule")
        if (standard.isEmpty() && !cached.isNullOrBlank()) {
            standard = runCatching { parseStandard(JSONArray(cached), lmp) }.getOrDefault(emptyList())
        }
        val result = withContext(Dispatchers.IO) {
            runCatching {
                val arr = app.api.checkupSchedule(pid)
                val d = app.api.checkupDates(pid)
                arr to d
            }
        }
        result.onSuccess { (arr, d) ->
            app.store.setMeta("checkup_schedule", arr.toString())
            standard = parseStandard(arr, lmp)
            dates = buildMap {
                val keys = d.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    d.optString(k).takeIf { it.isNotBlank() }?.let { put(k, it.take(10)) }
                }
            }
            loadError = null
        }.onFailure {
            loadError = it.message ?: "读取排期失败"
        }
        loading = false
    }

    val customs = remember(version, lmp) { parseCustom(app.repo.customCheckups(), lmp) }
    val merged = remember(standard, customs) { (standard + customs).sortedWith(ckComparator()) }

    // 报告行也进同步（服务端 `services/sync-tables.js` 里的 `checkup_report`，2026-12-16 起）：
    // 在线读一次就把服务端那几行落进本地 `sync_row`，断网时按 checkup_id + checkup_type 回读，
    // 卡片不至于空成「还没传过报告」。文件本身仍走上传/下载接口，离线只保证「看得见有哪些」。
    fun cacheReports(arr: JSONArray) {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val rid = o.optString("id")
            if (rid.isBlank()) continue
            app.store.upsertRow(
                "checkup_report", rid, o.toString(),
                o.optString("updated_at").takeIf { it.isNotBlank() },
            )
        }
    }

    fun cachedReports(checkupId: String, checkupType: String): List<CkReport> {
        val arr = JSONArray()
        app.store.rows("checkup_report").forEach { r ->
            val j = r.json
            if (j.optString("checkup_id") == checkupId &&
                j.optString("checkup_type").ifBlank { "standard" } == checkupType
            ) {
                arr.put(j)
            }
        }
        return parseCkReports(arr).sortedByDescending { it.createdAt }
    }

    /** 在线优先；失败（断网 / 超时 / 服务端没起）回落到本地缓存，并告诉调用方这批是离线数据。 */
    suspend fun readReports(item: CkItem): Pair<List<CkReport>, Boolean> = withContext(Dispatchers.IO) {
        val type = if (item.custom) "custom" else "standard"
        runCatching {
            val arr = app.api.checkupReports(item.id, type)
            cacheReports(arr)
            parseCkReports(arr) to false
        }.getOrElse { cachedReports(item.id, type) to true }
    }

    // 报告列表：条目集合变了才重拉（`itemKeys` 当 key，避免每次刷新都 13 条请求打一遍）。
    val itemKeys = merged.joinToString("|") { it.key }
    LaunchedEffect(reportsEpoch, pid, itemKeys, loadError) {
        if (pid == null || !app.prefs.isPaired || merged.isEmpty()) return@LaunchedEffect
        reportsLoading = true
        // 排期这一步都没读下来（断网 / NAS 不可达）⇒ 报告请求必然一条条超时。
        // 不要等 13 × 连接超时把界面转成两分钟的空卡：直接用本地缓存，并把「离线」摆出来。
        if (loadError != null) {
            reportMap = merged.associate { item ->
                item.key to cachedReports(item.id, if (item.custom) "custom" else "standard")
            }
            reportsOffline = true
            reportsLoading = false
            return@LaunchedEffect
        }
        val loaded = withContext(Dispatchers.IO) {
            merged.map { item -> item.key to readReports(item) }
        }
        reportMap = loaded.associate { (k, v) -> k to v.first }
        reportsOffline = loaded.any { it.second.second }
        reportsLoading = false
    }
    val doneCount = merged.count { it.isCompleted }
    val totalCount = merged.size
    val percent = if (totalCount == 0) 0 else Math.round(doneCount * 100f / totalCount)

    val currentItem = standard.firstOrNull { s ->
        val start = s.weekStart ?: return@firstOrNull false
        val end = s.weekEnd ?: start
        week >= start && week <= end
    }
    val nextItem = merged.filter { !it.isCompleted && !it.custom }.firstOrNull { (it.weekStart ?: 999) >= week }
        ?: merged.firstOrNull { !it.isCompleted && !it.custom }
        ?: merged.firstOrNull { !it.isCompleted }

    fun toast(msg: String, long: Boolean = false) {
        android.widget.Toast.makeText(ctx, msg, if (long) android.widget.Toast.LENGTH_LONG else android.widget.Toast.LENGTH_SHORT).show()
    }

    // ---- 检查单（报告）：读 / 上传 / 刷新 ----

    suspend fun loadReportsFor(item: CkItem): List<CkReport>? = withContext(Dispatchers.IO) {
        readReports(item).first
    }

    suspend fun refreshItem(item: CkItem) {
        reportMap = reportMap + (item.key to (loadReportsFor(item) ?: emptyList()))
    }

    /**
     * 串行上传（与网页端 `uploadReportsSerial` 一致）：
     *  · 手机相册一次能勾多张，逐张传并显示「上传中 2/3」；
     *  · 一张失败不拦其余，最后把失败的文件名和原因逐条列出来，不用一句「上传失败」糊过去。
     */
    suspend fun uploadReportSerial(t: CkUploadTarget, uris: List<Uri>) {
        val key = t.item.key + "::" + (t.subItem ?: "")
        val failed = mutableListOf<String>()
        var done = 0
        var queued = 0
        for ((i, uri) in uris.withIndex()) {
            uploadProgress = uploadProgress + (key to ((i + 1) to uris.size))
            var name = "文件"
            var mime = "application/octet-stream"
            var payload: ByteArray? = null
            runCatching {
                withContext(Dispatchers.IO) {
                    name = pickDisplayName(ctx, uri)
                    mime = pickMime(ctx, uri, name)
                    payload = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                        ?: throw IOException("读不到这个文件")
                }
            }.onFailure { failed += "$name（${it.message ?: "读不到文件"}）" }
            val bytes = payload ?: continue
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    app.api.checkupReportUpload(
                        checkupId = t.item.id,
                        checkupType = if (t.item.custom) "custom" else "standard",
                        category = t.category,
                        subItem = t.subItem,
                        fileName = name,
                        mime = mime,
                        bytes = bytes,
                    )
                }
            }
            res.onSuccess { done += 1 }
            res.onFailure { e ->
                // 「没连上 NAS」（IOException / 没有 HTTP 状态码）→ 先把文件存手机，同步一通就补传；
                // 服务端明确拒绝（扩展名不对、不是真 PDF）不排队，那种文件传上去也一样被拒。
                val offline = e is IOException || (e is ApiException && e.httpCode == 0)
                val queuedRow = if (offline) withContext(Dispatchers.IO) {
                    PendingReports.enqueue(
                        ctx = ctx,
                        checkupId = t.item.id,
                        checkupType = if (t.item.custom) "custom" else "standard",
                        category = t.category,
                        subItem = t.subItem,
                        fileName = name,
                        mime = mime,
                        bytes = bytes,
                    )
                } else null
                if (queuedRow != null) queued += 1
                else failed += "$name（${e.message ?: "未知原因"}）"
            }
        }
        uploadProgress = uploadProgress - key
        if (failed.isNotEmpty()) {
            toast("有 ${failed.size} 份没传上去：" + failed.joinToString("；"), long = true)
        }
        if (queued > 0) {
            toast("已存到手机：$queued 份报告，连上 NAS 后自动补传", long = true)
            pendingFiles = withContext(Dispatchers.IO) { PendingReports.list(ctx) }
        }
        if (done > 0) toast(if (uris.size > 1) "$done 份报告上传成功" else "上传成功")
        refreshItem(t.item)
    }

    val reportPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        val t = uploadTarget
        uploadTarget = null
        if (t != null && uris.isNotEmpty()) scope.launch { uploadReportSerial(t, uris) }
    }

    /**
     * 从 NAS 导入一份：`POST /checkups/:id/reports/from-nas`。
     * 服务端会自己复制文件进报告库（并复核扩展名 / 真 PDF），所以手机端只发路径，不传字节流。
     * 与网页端 `nasSelectFile` 同口径：成功才关弹窗，失败把服务端的原话留在弹窗里。
     */
    suspend fun importFromNas(t: CkUploadTarget, entry: CkNasEntry) {
        val key = t.item.key + "::" + (t.subItem ?: "")
        nasBusy = true
        nasError = null
        uploadProgress = uploadProgress + (key to (1 to 1))
        val res = withContext(Dispatchers.IO) {
            runCatching {
                app.api.checkupReportFromNas(
                    checkupId = t.item.id,
                    checkupType = if (t.item.custom) "custom" else "standard",
                    category = t.category,
                    subItem = t.subItem,
                    nasPath = entry.path,
                )
            }
        }
        uploadProgress = uploadProgress - key
        nasBusy = false
        res.onSuccess {
            nasTarget = null
            toast("已从NAS添加报告：${entry.name}")
            refreshItem(t.item)
        }.onFailure { nasError = it.message ?: "导入失败" }
    }

    // ---- 导出（纪念册 / 原始文件包 / 按孕周分册）：预检 → 流式下载 → 落「下载/孕程记」 ----
    var exportBusy by remember { mutableStateOf<String?>(null) }
    var exportLabel by remember { mutableStateOf<String?>(null) }

    /**
     * 对齐网页端 `exportViaCheck`（`CheckupScheduleView.vue` 1159–1186）：先 `?check=1` 预检，
     * 拦掉三种必然失败的情形（0 份 / 体积超限 / 一个原文件都读不到），通过才真下载。
     * 差别只在「怎么拿到文件」：网页端交给浏览器下载、toast 里说「已开始生成…需要等一会儿」；
     * 手机端没有下载管理器，就流式下到缓存再落「下载/孕程记」，提示改成「已保存到…」，
     * 但份数 / 章节 / 缺失的措辞与网页端同一口径。
     */
    fun startExport(ex: CkExport) {
        if (exportBusy != null) return
        val p = pid
        if (p == null) {
            toast("NAS 上还没有孕期数据")
            return
        }
        if (!app.prefs.isPaired) {
            toast("导出要读 NAS 上的检查单，需要先配对并联网")
            return
        }
        exportBusy = ex.endpoint
        exportLabel = "预检中…"
        scope.launch {
            val pre = withContext(Dispatchers.IO) { runCatching { app.api.exportPrecheck(ex.endpoint, p) } }
            val data = pre.getOrNull()
            if (data == null) {
                exportBusy = null
                exportLabel = null
                toast(ex.label + "失败：" + (pre.exceptionOrNull()?.message ?: "未知原因"), true)
                return@launch
            }
            fun stop(msg: String) {
                exportBusy = null
                exportLabel = null
                toast(msg, true)
            }
            val count = data.optInt("count", 0)
            if (count <= 0) {
                stop("还没有检查单或产检照片，先去产检卡片里上传几份")
                return@launch
            }
            if (data.optBoolean("over_limit")) {
                stop(ex.overLimitHint)
                return@launch
            }
            if (data.has("readable") && data.optInt("readable", 0) == 0) {
                stop("所有原文件都不在允许目录或已丢失，应用里的记录仍在；请先在应用内核对文件位置")
                return@launch
            }
            val chapterHint = runCatching {
                val ch = data.optJSONArray("chapters") ?: JSONArray()
                if (ch.length() == 0) "" else {
                    val names = (0 until ch.length()).mapNotNull { i ->
                        ch.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() }
                    }
                    if (names.isEmpty()) "" else "，按 " + names.joinToString(" / ") + " 分章"
                }
            }.getOrDefault("")
            val missing = data.optInt("missing", 0)
            val missingHint = if (missing > 0) "，$missing 份原文件已缺失（记录仍在应用里）" else ""

            exportLabel = "下载中…"
            val dir = File(ctx.cacheDir, "checkup-exports").apply { if (!exists()) mkdirs() }
            val tmp = File(dir, "export_" + ex.endpoint + "." + ex.ext)
            runCatching { tmp.delete() }
            var serverName: String? = null
            val dl = withContext(Dispatchers.IO) {
                runCatching {
                    app.api.exportDownload(
                        ex.endpoint, p, tmp,
                        onProgress = { read, total ->
                            exportLabel = if (total > 0) "下载中 " + (read * 100 / total) + "%"
                            else "下载中 " + ckSizeText(read)
                        },
                        onFileName = { serverName = it },
                    )
                }
            }
            exportBusy = null
            exportLabel = null
            dl.onSuccess {
                // 文件名用服务端 `Content-Disposition` 里的中文名（带 NAS 的日期）；没有就自己拼
                val name = serverName ?: ("孕程记_" + ex.label + "_" + Dates.todayStr() + "." + ex.ext)
                val saved = withContext(Dispatchers.IO) {
                    runCatching {
                        val target = saveToDownloads(ctx, tmp, name, ex.mime)
                        tmp.delete()
                        target
                    }
                }
                saved.onSuccess {
                    toast("已保存到「下载/孕程记」：$name（共 $count 份$chapterHint$missingHint）", true)
                }.onFailure {
                    toast("保存到「下载」失败：" + (it.message ?: "未知原因"), true)
                }
            }.onFailure {
                runCatching { tmp.delete() }
                toast(ex.label + "失败：" + (it.message ?: "未知原因"), true)
            }
        }
    }

    fun toggleDone(item: CkItem) {
        if (item.key in pendingKeys) return
        if (item.custom) {
            runCatching { app.repo.setCustomCheckupDone(item.id, !item.isCompleted) }
                .onSuccess { toast(if (item.isCompleted) "已取消完成" else "已标记完成，正在同步") }
                .onFailure { toast(it.message ?: "操作失败") }
            return
        }
        val p = pid
        if (p == null) {
            toast("请先在网页端创建孕期")
            return
        }
        if (!app.prefs.isPaired) {
            toast("完成状态要写到 NAS，需要先配对并联网")
            return
        }
        pendingKeys = pendingKeys + item.key
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    if (item.isCompleted) app.api.unmarkCheckupComplete(p, item.id)
                    else app.api.markCheckupComplete(p, item.id)
                }
            }
            pendingKeys = pendingKeys - item.key
            res.onSuccess { data ->
                if (item.isCompleted) {
                    val changed = data.optInt("changed", 0)
                    val still = data.optBoolean("still_completed", false)
                    when {
                        changed == 0 -> toast("这条完成记录不是在本页标记的，无法在这里取消", true)
                        still -> toast("已撤销本页的标记；不过你在该孕周还有自己填写的产检记录，所以仍显示为已完成", true)
                        else -> toast("已取消完成")
                    }
                } else {
                    toast("已标记完成")
                }
                reload++
            }.onFailure {
                toast("操作失败：" + (it.message ?: "请检查网络"), true)
            }
        }
    }

    fun setPlanDate(item: CkItem, date: String) {
        if (date.isBlank()) return
        if (item.custom) {
            runCatching { app.repo.updateCustomCheckupDate(item.id, date) }
                .onSuccess { toast("计划日已设为 $date") }
                .onFailure { toast(it.message ?: "设置失败") }
            return
        }
        val p = pid ?: return
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching { app.api.setCheckupDate(p, item.id, date) }
            }
            res.onSuccess {
                dates = dates + (item.id to date)
                toast("计划日已设为 $date")
            }.onFailure { toast("设置日期失败：" + (it.message ?: "请检查网络"), true) }
        }
    }

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column {
                Text("产检", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    "产检排期、计划日与完成状态，和 NAS 上是同一份数据",
                    style = MaterialTheme.typography.bodySmall,
                    color = CkInk3,
                )
            }
        }

        item {
            SummaryCard(
                done = doneCount,
                total = totalCount,
                percent = percent,
                next = nextItem,
                week = week,
            )
        }

        if (reportsOffline) {
            item {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                ) {
                    Text(
                        "离线：报告列表来自本地缓存（新传的报告要联网才看得到，点开文件同样需要联网；在线挑的文件会先存在手机，连上 NAS 自动补传）",
                        style = MaterialTheme.typography.bodySmall,
                        color = CkInk3,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }
        }

        if (pendingFiles.isNotEmpty()) {
            item {
                PendingReportsCard(
                    files = pendingFiles,
                    nameOf = { id -> merged.firstOrNull { it.id == id }?.name ?: "产检" },
                    onFlush = {
                        scope.launch {
                            val n = withContext(Dispatchers.IO) { app.flushPendingReports() }
                            pendingFiles = withContext(Dispatchers.IO) { PendingReports.list(ctx) }
                            if (n > 0) {
                                toast(if (n == 1) "补传成功 1 份报告" else "补传成功 $n 份报告")
                                reportsEpoch++
                            } else {
                                toast("还是连不上 NAS：等网络通了会自动重试", long = true)
                            }
                        }
                    },
                    onDiscard = { p ->
                        scope.launch {
                            withContext(Dispatchers.IO) { PendingReports.discard(ctx, p.id) }
                            pendingFiles = withContext(Dispatchers.IO) { PendingReports.list(ctx) }
                            toast("已丢弃「${p.fileName}」")
                        }
                    },
                )
            }
        }

        if (currentItem != null) {
            item {
                CurrentBanner(currentItem) {
                    val idx = merged.indexOfFirst { it.key == currentItem.key }
                    if (idx >= 0) scope.launch { listState.animateScrollToItem(idx + 3) }
                }
            }
        }

        item {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("产检列表", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = CkInk)
                    Spacer(Modifier.weight(1f))
                    Button(
                        onClick = { showAdd = true },
                        shape = RoundedCornerShape(20.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 7.dp),
                    ) {
                        Text("+ 添加自定义", style = MaterialTheme.typography.labelLarge)
                    }
                }
                // 网页端 `.action-bar-btns` 把这四个按钮排在标题右侧、窄屏自动换行；
                // 手机一行放不下四个，这里按同一顺序排成标题下的第二行（间距 6dp 同窄屏口径）。
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    CK_EXPORTS.forEach { ex ->
                        val busy = exportBusy == ex.endpoint
                        CkExportPill(
                            label = if (busy) (exportLabel ?: ex.buttonLabel) else ex.buttonLabel,
                            busy = busy,
                            onClick = { startExport(ex) },
                        )
                    }
                }
            }
        }

        if (loadError != null && !loading) {
            item {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = CkDangerBg,
                    border = BorderStroke(1.dp, Pj.c(0xFFF3D6D6)),
                ) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "排期读取失败：$loadError（" + (if (standard.isEmpty()) "暂无缓存" else "显示上次缓存") + "）",
                            style = MaterialTheme.typography.bodySmall,
                            color = CkDangerInk,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(onClick = { reload++ }) { Text("重试") }
                    }
                }
            }
        }

        items(merged, key = { it.key }) { item ->
            val planDate = if (item.custom) item.checkupDate.orEmpty() else (dates[item.id] ?: "")
            val reports = reportMap[item.key].orEmpty()
            fun busyLabel(subItem: String?): String? {
                val p = uploadProgress[item.key + "::" + (subItem ?: "")] ?: return null
                return if (p.second > 1) "上传中 ${p.first}/${p.second}" else "上传中…"
            }
            CheckupCard(
                item = item,
                planDate = planDate,
                busy = item.key in pendingKeys,
                onPickPlanDate = {
                    planDatePick = item to planDate
                },
                onToggleDone = { toggleDone(item) },
                onDelete = if (item.custom) ({ pendingDelete = item }) else null,
                api = app.api,
                reports = reports,
                reportsLoading = reportsLoading && reports.isEmpty(),
                uploadLabelFor = { sub -> busyLabel(sub) },
                onUpload = { category, subItem ->
                    uploadTarget = CkUploadTarget(item, subItem, category)
                    reportPicker.launch(arrayOf("image/*", "application/pdf"))
                },
                onUploadNas = { category, subItem ->
                    nasError = null
                    nasTarget = CkUploadTarget(item, subItem, category)
                },
                onOpenReport = { r -> preview = item to r },
            )
        }

        if (merged.isEmpty() && !loading) {
            item {
                Column(
                    Modifier.fillMaxWidth().padding(vertical = 40.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("📋", fontSize = 48.sp, color = CkInk3)
                    Spacer(Modifier.height(10.dp))
                    Text("暂无产检时间表数据", style = MaterialTheme.typography.titleMedium, color = CkInk3)
                }
            }
        }

        item {
            Text(
                "标准排期由 NAS 随包下发；「计划日」「标记完成」写回 NAS，自定义产检走同步队列（离线也能加）。",
                style = MaterialTheme.typography.bodySmall,
                color = CkInk3,
            )
        }
    }

    planDatePick?.let { (item, current) ->
        PjDatePopup(current, onDismiss = { planDatePick = null }) { picked ->
            planDatePick = null
            setPlanDate(item, picked)
        }
    }

    if (showAdd) {
        AddCustomDialog(
            onDismiss = { showAdd = false },
            onAdd = { name, items, date, notes ->
                app.repo.addCustomCheckup(name, items, date, notes)
                showAdd = false
                toast("已添加，正在同步")
            },
        )
    }

    pendingDelete?.let { item ->
        ConfirmDeleteDialog(
            name = item.name,
            onDismiss = { pendingDelete = null },
            onConfirm = {
                app.repo.deleteCustomCheckup(item.id)
                pendingDelete = null
                toast("已删除，正在同步")
            },
        )
    }

    // 检查单预览：删除只在这里出现（网页端 2026-12-11 为「手机端点图误删」改的口径），删完刷新该条目
    preview?.let { (item, report) ->
        CkReportPreviewDialog(
            app = app,
            report = report,
            onDismiss = { preview = null },
            onChanged = { scope.launch { refreshItem(item) } },
        )
    }

    // 「从NAS选择文件」：选到文件才关弹窗，失败把服务端那句话留在弹窗里（网页端同口径）
    nasTarget?.let { t ->
        CkNasBrowserDialog(
            api = app.api,
            busy = nasBusy,
            errorText = nasError,
            onDismiss = {
                if (!nasBusy) {
                    nasTarget = null
                    nasError = null
                }
            },
            onPick = { entry -> scope.launch { importFromNas(t, entry) } },
        )
    }
}

@Composable
private fun SummaryCard(done: Int, total: Int, percent: Int, next: CkItem?, week: Int) {
    val tint = when {
        week in 1..13 -> CkCream
        week in 14..27 -> CkBlueTint
        else -> CkPinkTint
    }
    Surface(shape = RoundedCornerShape(16.dp), color = tint, border = BorderStroke(1.dp, CkLineSoft)) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text("$done/$total", fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, color = CkInk)
                Spacer(Modifier.width(12.dp))
                Text("已完成产检", style = MaterialTheme.typography.bodySmall, color = CkInk3, modifier = Modifier.padding(bottom = 3.dp))
            }
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.weight(1f).height(10.dp)
                        .background(CkLine, RoundedCornerShape(5.dp)),
                ) {
                    if (percent > 0) {
                        Box(
                            Modifier.fillMaxWidth(percent / 100f).fillMaxHeight()
                                .background(
                                    Brush.horizontalGradient(listOf(Pj.c(0xFFE8A0BF), MaterialTheme.colorScheme.primary)),
                                    RoundedCornerShape(5.dp),
                                ),
                        )
                    }
                }
                Spacer(Modifier.width(10.dp))
                Text("$percent%", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = CkInk)
            }
            if (next != null) {
                Spacer(Modifier.height(12.dp))
                HorizontalDivider(color = CkLine)
                Spacer(Modifier.height(10.dp))
                Text("下一次产检", style = MaterialTheme.typography.bodySmall, color = CkInk3)
                Spacer(Modifier.height(2.dp))
                Text(
                    next.name + "（" + (next.weekRange?.takeIf { it.isNotBlank() } ?: "孕周待定") + "）",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CkInk,
                )
            }
        }
    }
}

@Composable
private fun CurrentBanner(item: CkItem, onClick: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = CkAttnBg,
        border = BorderStroke(1.dp, CkAttnLine),
    ) {
        Row(Modifier.height(IntrinsicSize.Min).fillMaxWidth()) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(CkAttn))
            Text(
                "⭐ 本次推荐: ${item.name}（${item.weekRange ?: "孕周待定"}）→",
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = CkAttnInk,
                modifier = Modifier.padding(horizontal = 13.dp, vertical = 11.dp),
            )
        }
    }
}

@Composable
private fun CheckupCard(
    item: CkItem,
    planDate: String,
    busy: Boolean,
    onPickPlanDate: () -> Unit,
    onToggleDone: () -> Unit,
    onDelete: (() -> Unit)?,
    api: com.xiaoke799.pregnancyjournal.net.ApiClient,
    reports: List<CkReport>,
    reportsLoading: Boolean,
    uploadLabelFor: (String?) -> String?,
    onUpload: (category: String, subItem: String?) -> Unit,
    onUploadNas: (category: String, subItem: String?) -> Unit,
    onOpenReport: (CkReport) -> Unit,
) {
    val bg = if (item.isCompleted) CkDoneBg else MaterialTheme.colorScheme.surface
    val border = if (item.isCompleted) CkDone else CkLineSoft
    val leftColor = when {
        item.isCompleted -> CkDone
        item.custom -> CkInfo
        item.isMandatory -> MaterialTheme.colorScheme.primary
        else -> Pj.c(0xFFE1D5E3)
    }

    // 左竖条不能用 `Row(IntrinsicSize.Min) + fillMaxHeight`：卡片里出现了 `FlowRow`
    // （报告分类标签、缩略图行）之后，内禀高度算不准，底部的「标记完成」会被裁掉半截
    // —— 第 29 轮真机看到自定义产检卡底部只剩一条细线。改成 drawBehind 直接画竖条，
    // 高度取 Column 实测高度，不再依赖内禀测量。
    // 网页端自定义条目的左竖条是**虚线**（`.checkup-card.is-custom { border-left-style: dashed }`），
    // 标准条目是实线；这里用一小段一小段的矩形模拟虚线。
    val leftDashed = item.custom && !item.isCompleted
    Surface(shape = RoundedCornerShape(12.dp), color = bg, border = BorderStroke(1.dp, border)) {
        Column(
            Modifier.fillMaxWidth()
                .drawBehind {
                    val barW = 4.dp.toPx()
                    if (leftDashed) {
                        val dash = 7.dp.toPx()
                        val gap = 5.dp.toPx()
                        var y = 0f
                        while (y < size.height) {
                            drawRect(leftColor, topLeft = Offset(0f, y), size = Size(barW, minOf(dash, size.height - y)))
                            y += dash + gap
                        }
                    } else {
                        drawRect(leftColor, size = Size(barW, size.height))
                    }
                }
                .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
        ) {
                // 标题行：孕周徽章 + 名称 + 推荐/自定义标签
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = if (item.isCompleted) MaterialTheme.colorScheme.surface else CkInfoBg,
                    ) {
                        Text(
                            item.weekRange?.takeIf { it.isNotBlank() } ?: "自定义",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (item.isCompleted) CkDoneInk else CkInfoInk,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 1.dp),
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                    Text(
                        item.name,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (item.isCompleted) CkInk2 else CkInk,
                        textDecoration = if (item.isCompleted) TextDecoration.LineThrough else null,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(6.dp))
                    if (!item.custom && !item.isCompleted) SmallTag("推荐", CkAttnBg, CkAttnInk)
                    // 网页端 `<n-tag v-if="item._type === 'custom'" type="info">自定义</n-tag>`
                    // —— 自定义条目在「孕X周」徽章之后还有一枚蓝色的「自定义」小标签。
                    if (item.custom) {
                        Spacer(Modifier.width(6.dp))
                        SmallTag("自定义", CkInfoBg, CkInfoInk)
                    }
                }

                Spacer(Modifier.height(8.dp))
                // 状态日期 + 计划日期框 + 必检标签 + 删除
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    StatusPill(item)
                    Spacer(Modifier.weight(1f))
                    if (!item.custom) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("计划", fontSize = 11.sp, color = CkInk3)
                            Spacer(Modifier.width(4.dp))
                            Box(
                                Modifier.clickable(onClick = onPickPlanDate)
                                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            ) {
                                Text(
                                    if (planDate.isNotBlank()) planDate else "计划日",
                                    fontSize = 12.sp,
                                    color = if (planDate.isNotBlank()) CkInk else CkInk3,
                                )
                            }
                        }
                        Spacer(Modifier.width(4.dp))
                        if (item.isMandatory) SmallTag("必检", CkDangerBg, CkDangerInk) else SmallTag("选检", CkSurface2, CkInk3)
                    } else {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("计划", fontSize = 11.sp, color = CkInk3)
                            Spacer(Modifier.width(4.dp))
                            Box(
                                Modifier.clickable(onClick = onPickPlanDate)
                                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            ) {
                                Text(
                                    planDate.ifBlank { "选择日期" },
                                    fontSize = 12.sp,
                                    color = if (planDate.isNotBlank()) CkInk else CkInk3,
                                )
                            }
                        }
                    }
                    if (onDelete != null) {
                        Icon(
                            Icons.Outlined.DeleteOutline,
                            contentDescription = "删除这条自定义产检",
                            tint = CkDanger.copy(alpha = 0.85f),
                            modifier = Modifier.size(20.dp).clickable(onClick = onDelete),
                        )
                    }
                }

                if (item.preparation.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    PrepSection(item.preparation)
                }

                if (item.items.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    SubItemsSection(
                        item = item,
                        api = api,
                        reports = reports,
                        uploadLabelFor = uploadLabelFor,
                        onUpload = onUpload,
                        onUploadNas = onUploadNas,
                        onOpenReport = onOpenReport,
                    )
                } else {
                    // 自定义产检 / 无子项的标准产检：分类标签 + 上传栏 + 84dp 瓦片（网页 `.report-section`）
                    Spacer(Modifier.height(8.dp))
                    CkReportSection(
                        api = api,
                        itemKey = item.key,
                        reports = reports,
                        loading = reportsLoading,
                        uploadLabel = uploadLabelFor(null),
                        onUploadLocal = { category -> onUpload(category, null) },
                        onUploadNas = { category -> onUploadNas(category, null) },
                        onOpenReport = onOpenReport,
                    )
                }

                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.End) {
                    if (!item.isCompleted) {
                        OutlinedButton(
                            onClick = onToggleDone,
                            enabled = !busy,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.primary),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
                        ) {
                            Text(if (busy) "标记中…" else "标记完成", style = MaterialTheme.typography.labelLarge)
                        }
                    } else {
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = CkDoneBg,
                            border = BorderStroke(1.dp, CkDone),
                        ) {
                            Text(
                                "✓ 已完成",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = CkDoneInk,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp),
                            )
                        }
                        TextButton(onClick = onToggleDone, enabled = !busy) {
                            Text(if (busy) "处理中…" else "取消完成", style = MaterialTheme.typography.labelMedium, color = CkInk2)
                        }
                    }
                }
        }
    }
}

@Composable
private fun StatusPill(item: CkItem) {
    val text: String
    val bg: Color
    val fg: Color
    if (item.isCompleted) {
        val actual = item.completedAt?.take(10)
        text = "已完成" + if (!actual.isNullOrBlank()) " · 实际 " + md(actual) else ""
        bg = CkDoneBg
        fg = CkDoneInk
    } else {
        val expected = item.expectedDate?.take(10) ?: item.checkupDate?.take(10)
        if (expected.isNullOrBlank()) {
            text = "日期待定"
            bg = CkInfoBg
            fg = CkInfoInk
        } else {
            val days = daysUntil(expected)
            text = when {
                days == 0 -> "预计 ${md(expected)} · 今天"
                days > 0 -> "预计 ${md(expected)} · 还有${days}天"
                else -> "预计 ${md(expected)} · 已过${-days}天"
            }
            val urgent = days in 0..7
            bg = if (urgent) CkAttnBg else CkInfoBg
            fg = if (urgent) CkAttnInk else CkInfoInk
        }
    }
    Surface(shape = RoundedCornerShape(10.dp), color = bg) {
        Text(text, fontSize = 11.sp, fontWeight = if (item.isCompleted) FontWeight.SemiBold else FontWeight.Normal, color = fg, modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp))
    }
}

@Composable
private fun SmallTag(text: String, bg: Color, fg: Color) {
    Surface(shape = RoundedCornerShape(8.dp), color = bg) {
        Text(text, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = fg, modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp))
    }
}

@Composable
private fun PrepSection(prep: List<String>) {
    var expanded by remember { mutableStateOf(false) }
    Surface(shape = RoundedCornerShape(8.dp), color = CkAttnBg, border = BorderStroke(1.dp, CkAttnLine)) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("检查准备", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CkAttnInk)
                Spacer(Modifier.width(6.dp))
                Surface(shape = RoundedCornerShape(10.dp), color = CkAttnLine) {
                    Text("${prep.size}条提示", fontSize = 10.sp, color = CkAttnInk, modifier = Modifier.padding(horizontal = 6.dp))
                }
                Spacer(Modifier.weight(1f))
                Text(if (expanded) "▾" else "▸", fontSize = 11.sp, color = CkAttnInk)
            }
            if (expanded) {
                Column(Modifier.padding(start = 16.dp, end = 12.dp, bottom = 8.dp)) {
                    prep.forEach { tip ->
                        val warning = tip.contains("⚠️") || tip.contains("⚠")
                        Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.Top) {
                            Box(
                                Modifier.size(14.dp).background(if (warning) CkDanger else CkAttn, RoundedCornerShape(7.dp)),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(if (warning) "!" else "·", fontSize = 9.sp, fontWeight = FontWeight.Bold, color = if (warning) Color.White else CkInk)
                            }
                            Spacer(Modifier.width(5.dp))
                            Text(
                                tip,
                                fontSize = 12.sp,
                                color = if (warning) CkDangerInk else CkInk2,
                                fontWeight = if (warning) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SubItemsSection(
    item: CkItem,
    api: com.xiaoke799.pregnancyjournal.net.ApiClient,
    reports: List<CkReport>,
    uploadLabelFor: (String?) -> String?,
    onUpload: (category: String, subItem: String?) -> Unit,
    onUploadNas: (category: String, subItem: String?) -> Unit,
    onOpenReport: (CkReport) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    val required = item.items.count { it.required }
    // 「其他报告」兜底：没有 sub_item、或 sub_item 不在当前子项名里的（排期改过名/删过子项的老数据），
    // 网页端专门留了这一行 —— 不让任何一份检查单失去入口。
    val currentNames = item.items.map { it.name }.toSet()
    val uncategorized = reports.filter { it.subItem == null || it.subItem !in currentNames }
    Column {
        Row(
            Modifier.fillMaxWidth()
                .background(CkSurface2, RoundedCornerShape(8.dp))
                .clickable { expanded = !expanded }
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("检查内容", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CkInk2)
            Spacer(Modifier.width(6.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = CkLine) {
                Text("${item.items.size}项", fontSize = 10.sp, color = CkInk3, modifier = Modifier.padding(horizontal = 6.dp))
            }
            Spacer(Modifier.width(4.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = CkDangerBg) {
                Text("${required}必检", fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = CkDangerInk, modifier = Modifier.padding(horizontal = 6.dp))
            }
            Spacer(Modifier.weight(1f))
            Text(if (expanded) "▾ 收起" else "▸ 展开查看", fontSize = 11.sp, color = CkInk3)
        }
        if (expanded) {
            Column(Modifier.padding(top = 2.dp)) {
                item.items.forEach { sub ->
                    val subReports = reports.filter { it.subItem == sub.name }
                    Column(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                sub.name,
                                fontSize = 12.sp,
                                color = CkInk,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(6.dp))
                            if (sub.required) SmallTag("必检", CkDangerBg, CkDangerInk) else SmallTag("推荐", CkAttnBg, CkAttnInk)
                            Spacer(Modifier.width(4.dp))
                            SmallTag(ckAutoCategoryLabel(sub.name), CkSurface2, CkInk3)
                            if (subReports.isNotEmpty()) {
                                Spacer(Modifier.width(4.dp))
                                Text("${subReports.size}份", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                            }
                            Spacer(Modifier.width(6.dp))
                            CkSubUploadPill(
                                label = uploadLabelFor(sub.name) ?: "上传",
                                busy = uploadLabelFor(sub.name) != null,
                                onClick = { onUpload(ckAutoCategory(sub.name), sub.name) },
                            )
                            Spacer(Modifier.width(2.dp))
                            // 子项行内的「从NAS选」小图标（网页 `.sub-item-nas-btn`，逐个 16px 的显示器图标）
                            Icon(
                                Icons.Outlined.Computer,
                                contentDescription = "从NAS选择（${sub.name}）",
                                tint = CkInk3.copy(alpha = 0.75f),
                                modifier = Modifier
                                    .size(22.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .clickable { onUploadNas(ckAutoCategory(sub.name), sub.name) }
                                    .padding(2.dp),
                            )
                        }
                        if (subReports.isNotEmpty()) {
                            CkSubReportsRow(api, subReports, onOpenReport)
                        }
                    }
                    HorizontalDivider(color = CkLineSoft)
                }
                if (uncategorized.isNotEmpty()) {
                    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("其他报告", fontSize = 12.sp, color = CkInk, modifier = Modifier.weight(1f))
                        Text("${uncategorized.size}份", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                    }
                    CkSubReportsRow(api, uncategorized, onOpenReport)
                }
                if (reports.isEmpty()) {
                    Text(
                        "暂无报告，点击子项旁的📎上传",
                        fontSize = 12.sp,
                        color = CkInk3,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
                    )
                }
            }
        }
    }
}

// ---------------- 自定义产检：添加弹窗 + 常用项目选择 ----------------

@Composable
private fun AddCustomDialog(
    onDismiss: () -> Unit,
    onAdd: (String, List<String>, String, String?) -> Unit,
) {
    val ctx = LocalContext.current
    var name by remember { mutableStateOf("") }
    var items by remember { mutableStateOf(listOf("")) }
    var date by remember { mutableStateOf(Dates.todayStr()) }
    var notes by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var showPreset by remember { mutableStateOf(false) }
    var datePick by remember { mutableStateOf(false) }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).imePadding(),
        ) {
            Column(Modifier.fillMaxWidth().padding(16.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("添加自定义产检", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = CkInk)
                    Spacer(Modifier.weight(1f))
                    IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, contentDescription = "关闭", tint = CkInk3) }
                }

                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it; error = null },
                    label = { Text("检查名称") },
                    placeholder = { Text("如：额外B超、专项复查") },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                Spacer(Modifier.height(10.dp))
                Text("检查子项", style = MaterialTheme.typography.bodySmall, color = CkInk3)
                Spacer(Modifier.height(4.dp))
                Column(Modifier.fillMaxWidth()) {
                    items.forEachIndexed { idx, v ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(
                                value = v,
                                onValueChange = { nv -> items = items.toMutableList().also { it[idx] = nv } },
                                placeholder = { Text("如：B超、血常规") },
                                singleLine = true,
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(6.dp))
                            Icon(
                                Icons.Outlined.Close,
                                contentDescription = "删除子项",
                                tint = CkDanger,
                                modifier = Modifier.size(20.dp).clickable {
                                    items = items.toMutableList().also { it.removeAt(idx) }.ifEmpty { listOf("") }
                                },
                            )
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = { items = items + "" }) { Text("+ 手动输入子项") }
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = { showPreset = true }) { Text("+ 从常用项目中选择") }
                    }
                    Text("添加后每个子项可独立上传分类报告", fontSize = 11.sp, color = CkInk3)
                }

                Spacer(Modifier.height(8.dp))
                Text("计划日期", style = MaterialTheme.typography.bodySmall, color = CkInk3)
                Spacer(Modifier.height(4.dp))
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, CkLine),
                    modifier = Modifier.fillMaxWidth().clickable { datePick = true },
                ) {
                    Text(
                        if (date.isBlank()) "请选择或输入日期" else date,
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (date.isBlank()) CkInk3 else CkInk,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                    )
                }

                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = notes,
                    onValueChange = { notes = it },
                    label = { Text("检查备注（选填）") },
                    minLines = 2,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                if (error != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(error!!, color = CkDanger, style = MaterialTheme.typography.bodySmall)
                }

                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(onClick = onDismiss, shape = RoundedCornerShape(999.dp)) { Text("取消") }
                    Spacer(Modifier.width(10.dp))
                    Button(
                        onClick = {
                            val n = name.trim()
                            if (n.isEmpty()) {
                                error = "请输入检查名称"
                                return@Button
                            }
                            if (date.isBlank() || Dates.parseDate(date) == null) {
                                error = "请选择计划日期"
                                return@Button
                            }
                            onAdd(n, items.filter { it.isNotBlank() }, date, notes.trim().ifBlank { null })
                        },
                        shape = RoundedCornerShape(999.dp),
                    ) { Text("添加") }
                }
            }
        }
    }

    if (datePick) {
        PjDatePopup(date, onDismiss = { datePick = false }) { d ->
            date = d
            datePick = false
            error = null
        }
    }

    if (showPreset) {
        PresetPickerDialog(
            initial = items.filter { it.isNotBlank() },
            onDismiss = { showPreset = false },
            onConfirm = { picked ->
                items = if (picked.isEmpty()) listOf("") else picked
                showPreset = false
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PresetPickerDialog(
    initial: List<String>,
    onDismiss: () -> Unit,
    onConfirm: (List<String>) -> Unit,
) {
    var selected by remember { mutableStateOf(initial) }
    var query by remember { mutableStateOf("") }
    val groups = remember(query) {
        val q = query.trim().lowercase()
        CK_PRESETS.mapNotNull { (cat, list) ->
            val filtered = if (q.isEmpty()) list else list.filter { it.lowercase().contains(q) }
            if (filtered.isEmpty()) null else cat to filtered
        }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).heightIn(max = 640.dp).imePadding(),
        ) {
            Column(Modifier.fillMaxWidth()) {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("选择检查项目", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = CkInk)
                    Spacer(Modifier.weight(1f))
                    IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, contentDescription = "关闭", tint = CkInk3) }
                }
                Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = { Text("搜索检查项目...") },
                        singleLine = true,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    groups.forEach { (cat, list) ->
                        Text(cat, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = CkInk, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            list.forEach { name ->
                                val on = name in selected
                                Surface(
                                    shape = RoundedCornerShape(14.dp),
                                    color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                                    border = if (on) null else BorderStroke(1.dp, Pj.c(0xFFE1D5E3)),
                                    modifier = Modifier.clickable {
                                        selected = if (on) selected - name else selected + name
                                    },
                                ) {
                                    Text(
                                        name,
                                        fontSize = 12.sp,
                                        color = if (on) Color.White else CkInk2,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                                    )
                                }
                            }
                        }
                    }
                    if (groups.isEmpty()) {
                        Text("未找到匹配项目", fontSize = 13.sp, color = CkInk3, modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp))
                    }
                }
                HorizontalDivider(color = CkLineSoft)
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("已选 ${selected.size} 项", fontSize = 13.sp, color = CkInk3, modifier = Modifier.weight(1f))
                    Button(onClick = { onConfirm(selected) }, shape = RoundedCornerShape(999.dp)) { Text("确定") }
                }
            }
        }
    }
}

@Composable
private fun ConfirmDeleteDialog(name: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
            Column(Modifier.padding(20.dp)) {
                Text("删除这条自定义产检？", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = CkInk)
                Spacer(Modifier.height(8.dp))
                Text(
                    "「$name」及其记录会从手机和 NAS 上删除，删除后需要重新添加。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = CkInk2,
                )
                Spacer(Modifier.height(16.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onDismiss) { Text("取消") }
                    Spacer(Modifier.width(6.dp))
                    TextButton(onClick = onConfirm) { Text("删除", color = CkDanger) }
                }
            }
        }
    }
}

// ---------------- 解析与工具 ----------------

private fun JSONObject.boolish(key: String): Boolean {
    if (!has(key) || isNull(key)) return false
    return when (val v = opt(key)) {
        is Boolean -> v
        is Number -> v.toInt() == 1
        is String -> v == "1" || v.equals("true", ignoreCase = true)
        else -> false
    }
}

private fun JSONObject.intish(key: String): Int? {
    if (!has(key) || isNull(key)) return null
    return when (val v = opt(key)) {
        is Number -> v.toInt()
        is String -> v.toIntOrNull()
        else -> null
    }
}

private fun parseStandard(arr: JSONArray, lmp: LocalDate?): List<CkItem> {
    val out = ArrayList<CkItem>(arr.length())
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val id = o.str("id") ?: continue
        val weekStart = o.intish("week_start")
        val expected = if (lmp != null && weekStart != null) lmp.plusDays(weekStart.toLong() * 7).format(Dates.DATE) else null
        val subs = ArrayList<CkSub>()
        o.optJSONArray("items")?.let { a ->
            for (j in 0 until a.length()) {
                when (val v = a.opt(j)) {
                    is JSONObject -> v.str("name")?.takeIf { it.isNotBlank() }?.let { subs += CkSub(it, v.boolish("required")) }
                    is String -> if (v.isNotBlank()) subs += CkSub(v, true)
                }
            }
        }
        val prep = ArrayList<String>()
        o.optJSONArray("preparation")?.let { a -> for (j in 0 until a.length()) a.optString(j)?.takeIf { it.isNotBlank() }?.let { prep += it } }
        out += CkItem(
            key = "std_$id",
            custom = false,
            id = id,
            name = o.str("name") ?: "产检",
            weekRange = o.str("week_range"),
            weekStart = weekStart,
            weekEnd = o.intish("week_end"),
            expectedDate = expected,
            checkupDate = null,
            notes = o.str("description"),
            items = subs,
            isMandatory = o.boolish("is_mandatory"),
            isCompleted = o.boolish("is_completed"),
            completedAt = o.str("completed_at")?.take(10),
            preparation = prep,
        )
    }
    return out
}

private fun parseCustom(rows: List<Row>, lmp: LocalDate?): List<CkItem> = rows.map { r ->
    val d = r.data
    val date = d.str("checkup_date")?.take(10)
    val weekStart = if (lmp != null && date != null) {
        val days = ChronoUnit.DAYS.between(lmp, Dates.parseDate(date) ?: lmp)
        if (days >= 0) (days / 7).toInt() else null
    } else null
    val raw = d.str("items")
    val subs = ArrayList<CkSub>()
    if (!raw.isNullOrBlank()) {
        runCatching {
            val a = JSONArray(raw)
            for (j in 0 until a.length()) a.optString(j)?.takeIf { it.isNotBlank() }?.let { subs += CkSub(it, true) }
        }
    }
    CkItem(
        key = "cst_${r.id}",
        custom = true,
        id = r.id,
        name = d.str("name") ?: "自定义产检",
        weekRange = weekStart?.let { "孕${it}周" },
        weekStart = weekStart,
        weekEnd = null,
        expectedDate = null,
        checkupDate = date,
        notes = d.str("notes"),
        items = subs,
        isMandatory = false,
        isCompleted = d.intish("is_completed") == 1,
        completedAt = if (d.intish("is_completed") == 1) date else null,
        preparation = emptyList(),
    )
}

private fun sortDate(i: CkItem): String =
    if (i.isCompleted) (i.completedAt ?: i.checkupDate ?: "") else (i.expectedDate ?: i.checkupDate ?: "")

private fun ckComparator(): Comparator<CkItem> = Comparator { a, b ->
    val da = sortDate(a).ifBlank { "9999-99-99" }
    val db = sortDate(b).ifBlank { "9999-99-99" }
    if (da != db) return@Comparator da.compareTo(db)
    val wa = a.weekStart ?: 999
    val wb = b.weekStart ?: 999
    if (wa != wb) return@Comparator wa - wb
    if (a.custom != b.custom) return@Comparator if (a.custom) 1 else -1
    0
}

private fun daysUntil(date: String): Int {
    val d = Dates.parseDate(date) ?: return 0
    return ChronoUnit.DAYS.between(LocalDate.now(), d).toInt()
}

private fun md(date: String): String {
    val d = Dates.parseDate(date) ?: return date
    return String.format(java.util.Locale.US, "%02d/%02d", d.monthValue, d.dayOfMonth)
}

// ---------------- 检查单上传：文件选择结果的「文件名 / mime」解析 ----------------

/** 一次「本地上传」的目标：哪个条目、哪个子项（null=条目级）、归到哪个分类。 */
private data class CkUploadTarget(val item: CkItem, val subItem: String?, val category: String)

/** `OpenMultipleDocuments` 给的是 content:// Uri，名字要从 OpenableColumns 查；查不到退回路径末段。 */
private fun pickDisplayName(ctx: android.content.Context, uri: Uri): String {
    runCatching {
        ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst() && c.columnCount > 0) {
                val v = c.getString(0)
                if (!v.isNullOrBlank()) return v
            }
        }
    }
    return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() } ?: "检查单"
}

/**
 * 取 mime：先问 ContentResolver，拿不到（或回 application/octet-stream）再按扩展名兜底。
 * 服务端 `ALLOWED_REPORT_MIMES` 只收图片与 PDF，移动端相册常把 jpg 报成 octet-stream ——
 * 不兜底就会被「不支持的文件类型」拒掉，而用户在网页端明明能传同一张图。
 */
private fun pickMime(ctx: android.content.Context, uri: Uri, fileName: String): String {
    val resolved = runCatching { ctx.contentResolver.getType(uri) }.getOrNull()
    if (!resolved.isNullOrBlank() && resolved != "application/octet-stream") return resolved
    return when (fileName.substringAfterLast('.', "").lowercase()) {
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "heic", "heif" -> "image/heic"
        "pdf" -> "application/pdf"
        else -> resolved ?: "application/octet-stream"
    }
}

/** 常用检查项目（对齐 CheckupScheduleView.vue 的 presetCategories；保持「分类 + 项目」两级） */
private val CK_PRESETS: List<Pair<String, List<String>>> = listOf(
    "🔬 筛查类" to listOf(
        "早期唐筛(血清学)", "中期唐筛(二联/三联)", "无创DNA(NIPT)", "染色体核型分析", "染色体微阵列(CMA)",
        "全外显子组测序(WES)", "单基因病携带者筛查", "地贫筛查(α+β)", "G6PD缺乏症(蚕豆病)筛查",
        "脊髓性肌萎缩症(SMA)携带者筛查", "耳聋基因筛查", "TORCH筛查(弓形虫/风疹/巨细胞/单纯疱疹)",
        "HIV抗体", "梅毒螺旋体(TPPA/RPR)", "NT超声(颈项透明层)", "早孕B超(确认宫内)",
    ),
    "📊 超声类" to listOf(
        "经阴道B超", "阴道B超", "大排畸超声(系统B超)", "小排畸超声(生长测量)", "三维/四维B超",
        "胎儿心脏彩超(胎儿超声心动图)", "胎儿生物物理评分(BPP)", "宫颈长度测量(经阴道)",
        "羊水指数(AFI)测量", "羊水最大深度测量", "胎盘位置及成熟度评估", "脐动脉血流S/D比值监测",
        "脐带绕颈评估", "多普勒听胎心", "胎位确认(B超)",
    ),
    "🩺 阴道/妇科" to listOf(
        "白带常规(阴道分泌物)", "BV检测(细菌性阴道病)", "支原体培养+药敏", "衣原体抗原检测", "淋球菌检测",
        "TCT(液基薄层细胞学)", "HPV分型检测(高危+低危)", "阴道镜检查", "宫颈活检",
        "GBS(B族链球菌)筛查(35-37周)", "绒毛膜活检(CVS)(11-14周)", "羊水穿刺(16-22周)", "脐血穿刺",
    ),
    "❤️ 胎心监护" to listOf(
        "胎心监护(NST,20分钟)", "胎心监护(NST,40分钟)", "缩宫素激惹试验(OCT/CST)",
        "多普勒听胎心(常规)", "电子胎心监护(产时)",
    ),
    "📋 体格检查" to listOf(
        "体重测量", "血压测量(收缩压/舒张压)", "宫高测量", "腹围测量", "骨盆测量(外测量)",
        "骨盆测量(内测量/CT)", "胎位检查(四步触诊法)", "宫颈检查(Bishop评分)", "乳房检查",
        "水肿评估", "静脉曲张检查", "心电图(ECG)", "眼底检查", "口腔检查", "骨密度检测",
    ),
    "🩸 血液检验" to listOf(
        "血常规(五分类)", "血型鉴定(ABO+Rh)", "ABO溶血筛查", "空腹血糖(FPG)", "餐后2h血糖", "随机血糖",
        "OGTT糖耐量试验(75g,3次抽血)", "OGTT糖耐量筛查(50g)", "糖化血红蛋白(HbA1c)",
        "胰岛素释放试验", "C肽释放试验", "肝功能(全套8项)", "肝功能(谷丙/谷草转氨酶)", "胆汁酸(TBA)",
        "肾功能(肌酐/尿素氮/尿酸)", "电解质(K/Na/Cl/Ca)", "甲状腺功能(甲功5项)",
        "甲状腺功能(甲功7项)", "TPOAb/TgAb抗体", "凝血功能4项(PT/APTT/TT/FIB)", "D-二聚体(D-Dimer)",
        "C反应蛋白(CRP,超敏)", "降钙素原(PCT)", "血沉(ESR)", "铁蛋白(SF)", "铁代谢(铁/铁结合力/转铁蛋白饱和度)",
        "维生素B12", "叶酸", "25-羟基维生素D(25-OH-VitD)", "乙肝五项(两对半)", "HBV-DNA定量",
        "丙肝抗体(HCV-Ab)", "HCV-RNA定量", "甲肝抗体(HAV)", "戊肝抗体(HEV)",
    ),
    "💧 尿液检验" to listOf(
        "尿常规(11项)", "尿沉渣镜检", "尿蛋白定性", "尿蛋白定量(24h)", "尿培养+药敏", "尿酮体", "尿糖",
        "24小时尿蛋白总量",
    ),
    "📌 其他" to listOf(
        "孕前BMI计算", "孕期体重管理评估", "营养咨询", "盆底肌评估", "产后康复评估", "母乳喂养指导",
    ),
)


/**
 * 「先存手机」的报告条：告诉用户哪些文件还在手机上等网络，并给「立即上传 / 丢弃」两个出口。
 *
 * 不放进报告瓦片区是有意的：瓦片区对应「NAS 上已有的报告」，而这份队列是**还没上 NAS**的，
 * 混在一起会让人以为报告已经传上去了。放在页面顶部、摘要卡下面，一眼能看到还剩几份。
 */
@Composable
private fun PendingReportsCard(
    files: List<PendingReport>,
    nameOf: (String) -> String,
    onFlush: () -> Unit,
    onDiscard: (PendingReport) -> Unit,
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
                    "📤 待上传报告 ${files.size} 份",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = CkAttnInk,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onFlush) { Text("立即上传", fontSize = 12.sp, color = CkAttnInk) }
            }
            Text(
                "断网时先存在手机上，同步一连通就自动补传（文件本身不上同步队列，走报告上传接口）",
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
                            p.fileName + " · " + ckSizeText(p.bytes),
                            style = MaterialTheme.typography.bodySmall,
                            color = CkInk,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            nameOf(p.checkupId) + (p.subItem?.let { " · $it" } ?: "") +
                                (p.lastError?.let { " · 上次失败：$it" } ?: ""),
                            style = MaterialTheme.typography.bodySmall,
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
