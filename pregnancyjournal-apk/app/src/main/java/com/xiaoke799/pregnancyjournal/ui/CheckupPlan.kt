@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.xiaoke799.pregnancyjournal.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.material3.CircularProgressIndicator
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
import com.xiaoke799.pregnancyjournal.data.LocalCrypto
import com.xiaoke799.pregnancyjournal.data.PendingReport
import com.xiaoke799.pregnancyjournal.data.PendingReports
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.ServerClock
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.ApiException
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOf
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.net.isRetryableTransport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 报告列表并发路数（第 159 轮）。
 *
 * 3 路足够把 13 条串行的 10-12 秒压到 4 秒上下（第 158 轮实测单条约 0.8-0.9 秒），
 * 又不至于把 NAS 的读接口和 tcp_shim 一起打满 —— 再高收益很小，反而容易和服务端的
 * 429 限流撞上。
 */
private const val CK_REPORT_FETCH_PARALLEL = 3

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
internal val CkDone: Color @Composable get() = Pj.c(0xFF4EA750)
internal val CkDoneBg: Color @Composable get() = Pj.c(0xFFF1FAF4)
internal val CkDoneInk: Color @Composable get() = Pj.c(0xFF3F7F42)
internal val CkInfo: Color @Composable get() = Pj.c(0xFF4FB6E8)
internal val CkInfoBg: Color @Composable get() = Pj.c(0xFFF4F8FF)
internal val CkInfoInk: Color @Composable get() = Pj.c(0xFF17709B)
internal val CkAttn: Color @Composable get() = Pj.c(0xFFF0A020)
internal val CkAttnBg: Color @Composable get() = Pj.c(0xFFFFF9EC)
internal val CkAttnLine: Color @Composable get() = Pj.c(0xFFF0DFB8)
internal val CkAttnInk: Color @Composable get() = Pj.c(0xFF7D4F0D)
internal val CkDanger: Color @Composable get() = Pj.c(0xFFE64646)
internal val CkDangerBg: Color @Composable get() = Pj.c(0xFFFDF2F2)
internal val CkDangerInk: Color @Composable get() = Pj.c(0xFFB32D2D)
internal val CkLine: Color @Composable get() = Pj.c(0xFFEFE7EF)
internal val CkLineSoft: Color @Composable get() = Pj.c(0xFFF1EBF2)
internal val CkInk: Color @Composable get() = Pj.c(0xFF1F1730)
internal val CkInk2: Color @Composable get() = Pj.c(0xFF5C5275)
internal val CkInk3: Color @Composable get() = Pj.c(0xFF6B6480)
internal val CkSurface2: Color @Composable get() = Pj.c(0xFFF6F1EE)
internal val CkAccent: Color @Composable get() = Pj.c(0xFFC44680)
internal val CkAccentSoft: Color @Composable get() = Pj.c(0xFFE8A0BF)
internal val CkCream: Color @Composable get() = Pj.c(0xFFFFF9EC)
internal val CkBlueTint: Color @Composable get() = Pj.c(0xFFF4F8FF)
internal val CkPinkTint: Color @Composable get() = Pj.c(0xFFFFF5FA)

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

/**
 * 第 261 轮：产检页写路径（标记完成 / 取消完成 / 改计划日）的失败态。
 *
 * 【为什么不直接用 `Throwable.failHint()`】那条通用文案里有「${subject}没丢，联网后会自动补上」——
 * 这句话只对**先落本地再排队推送**的写路径成立（日记、清单、自定义产检）。产检页这三件事是
 * **直连 NAS 写**的：没网就是没写上去，没有队列替你补。照搬那句会让用户以为「等会儿自己会好」，
 * 于是不再点重试，回来一看还是没勾上。所以这里按同一套 [FailKind] 分档，但动词换成「还没写上去」。
 */
private data class CkWriteErr(
    val kind: FailKind?,
    val subject: String,
    val detail: String?,
    val retry: (() -> Unit)?,
)

private fun ckWriteHint(kind: FailKind?, subject: String, detail: String?): String = when (kind) {
    FailKind.Offline ->
        "连不上 NAS（手机没网，或设备不在线）—— 这次「$subject」还没写上去，联网后点重试"
    FailKind.ServerDown ->
        "NAS 那边暂时不可用（服务重启或磁盘忙）—— 这次「$subject」还没写上去，稍等一下点重试"
    FailKind.Rejected ->
        detail?.trim()?.takeIf { it.isNotBlank() }
            ?: "服务端拒绝了这次「$subject」，重试也不会变，请到网页端看一眼"
    FailKind.Auth -> "这台设备的配对已失效 —— 到设置页重新配对，回来再操作一次"
    FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，点重试再来一次"
    else -> detail?.trim()?.takeIf { it.isNotBlank() } ?: "这次「$subject」没成功 —— 检查网络后点重试"
}

@Composable
fun CheckupScreen(app: AppContainer, onSettings: () -> Unit) {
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

    // 第 261 轮：写路径（标记完成 / 取消完成 / 改计划日）失败后不再只闪一个 Toast。
    // Toast 两秒就没了，用户既看不到「为什么点了没反应」，也没有就地重试的入口 ——
    // 而这三件事恰恰都能重试（没网等网络、5xx 等一会儿、4xx 得看服务端原话、配对失效只能去设置页）。
    var writeErr by remember { mutableStateOf<CkWriteErr?>(null) }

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

    // ---- 检查结果（第 256 轮，跟上游「检查结果」区块） ----
    // 卡片上只放一句摘要 + 「填写结果 / 查看 · 修改」。摘要由 `GET /checkups/results` 一次批量取回
    // （按条目 id 索引，含 `result_text / checkup_date / labs_count`），点进弹窗才读明细。
    // 结果不在同步协议里，断网时沿用内存里这一份（跟报告列表同一套退化策略）。
    var resultMap by remember(pid) { mutableStateOf<Map<String, CkResultSummary>>(emptyMap()) }
    var resultsEpoch by remember(pid) { mutableStateOf(0) }
    var resultTarget by remember(pid) { mutableStateOf<CkItem?>(null) }
    var resultStatus by remember(pid) { mutableStateOf("正在读取检查结果…") }
    var visitFilter by remember(pid) { mutableStateOf("全部") }
    var showExports by remember { mutableStateOf(false) }

    // 第 161 轮：让「离线」能自己回到在线，不用切出去再进来 / 去设置页手动同步。
    // 要点是**排期和报告一起重开**：只 `reportsEpoch += 1` 没用 —— `loadError` 还是上次那条失败信息，
    // 报告那段会直接走「排期都没读下来」的缓存捷径（`if (loadError != null) {用缓存}`），一条网络请求都不发。
    fun retryCheckups() {
        reload += 1
        reportsEpoch += 1
        resultsEpoch += 1
    }

    // 默认网络恢复（关掉飞行模式 / 连上 Wi-Fi）就重试一次。只在 `netEpoch` 变化时触发，
    // 所以「刚标上离线」不会立刻白跑一轮；注册回调时那次 onAvailable 也不算（`netEpoch` 从 0 起）。
    // 第 162 轮：这段提到 `ui/NetWatch.kt` 的 `rememberNetworkRestart()`，记录页 / 相册页共用同一份。
    val netEpoch = rememberNetworkRestart()
    LaunchedEffect(netEpoch) {
        if (netEpoch == 0) return@LaunchedEffect
        if (!reportsOffline || loading) return@LaunchedEffect
        retryCheckups()
    }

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
            // 第 160 轮：只有「这批报告是从本地缓存读出来的」才需要靠一次同步成功去重读。
            // 在线状态下每次后台同步完成都白拉一整批（18 条）—— 第 159 轮延迟代理日志里那 46 条就含这一轮。
            // 第 161 轮：这里也要连排期一起重开（`retryCheckups`），否则 `loadError` 还挂着，
            // 报告那段只会再念一遍本地缓存，「离线」横幅摘不掉。
            if (reportsOffline) retryCheckups()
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
            // 第 246 轮：本地对这条报告还有未确认改动（dirty / outbox / conflict）就不覆盖
            if (app.store.isLocallyDirty("checkup_report", rid)) continue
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

    /**
     * 单条：只做网络读取，失败给 `null`（不在这里落库）。
     *
     * 第 159 轮把「网络」和「落库 + 解析」拆开，是为了批量并发时**只有网络段并行**：
     * [cacheReports] 要写 `sync_row`，13 条一起并发写会互相抢 SQLite 锁；拆开后并发只发生在
     * HTTP 上，落库仍由同一个 IO 协程随后串行完成。
     */
    suspend fun fetchReportArray(item: CkItem): JSONArray? = withContext(Dispatchers.IO) {
        runCatching {
            app.api.checkupReports(item.id, if (item.custom) "custom" else "standard")
        }.getOrNull()
    }

    /** 在线优先；失败（断网 / 超时 / 服务端没起）回落到本地缓存，并告诉调用方这批是离线数据。 */
    suspend fun readReports(item: CkItem): Pair<List<CkReport>, Boolean> = withContext(Dispatchers.IO) {
        val type = if (item.custom) "custom" else "standard"
        val arr = fetchReportArray(item)
        if (arr == null) {
            cachedReports(item.id, type) to true
        } else {
            cacheReports(arr)
            parseCkReports(arr) to false
        }
    }

    // 报告列表：条目集合变了才重拉（`itemKeys` 当 key，避免每次刷新都 13 条请求打一遍）。
    // 第 160 轮：即使 key 变了也只补差集。第 159 轮的延迟代理日志里同一批被拉了整整两遍（46 条 vs 18 条），
    // 因为 `LaunchedEffect(reportsEpoch, pid, itemKeys, loadError)` 里任何一个 key 变化都会重开一整轮全量。
    var reportsLoadedSig by remember { mutableStateOf<String?>(null) }
    val itemKeys = merged.joinToString("|") { it.key }
    LaunchedEffect(reportsEpoch, pid, itemKeys, loadError, loading) {
        if (pid == null || !app.prefs.isPaired || merged.isEmpty()) return@LaunchedEffect
        // 排期还在读（缓存里可能只解析出 1 条）时不发报告请求：等 `checkup-schedule` 回来、条目定格再拉，
        // 否则首屏会先白打一小轮（实测会多出 1 条请求，且这一轮还会被后来的 `itemKeys` 变化取消）。
        if (loading) return@LaunchedEffect
        // 同一签名已经拉满一轮（且每个条目都有结果）⇒ 直接结束。
        val sig = "$reportsEpoch|$pid|${loadError ?: ""}"
        val have = reportMap
        if (reportsLoadedSig == sig && merged.all { have.containsKey(it.key) }) {
            return@LaunchedEffect
        }
        reportsLoading = true
        // 排期这一步都没读下来（断网 / NAS 不可达）⇒ 报告请求必然一条条超时。
        // 不要等 13 × 连接超时把界面转成两分钟的空卡：直接用本地缓存，并把「离线」摆出来。
        if (loadError != null) {
            reportMap = merged.associate { item ->
                item.key to cachedReports(item.id, if (item.custom) "custom" else "standard")
            }
            reportsOffline = true
            reportsLoadedSig = sig
            reportsLoading = false
            return@LaunchedEffect
        }
        // 显式刷新（reportsEpoch 变 / 正处于离线态要重试）才重拉全部；其余情况只补「还没有结果」的条目。
        val refetchAll = reportsLoadedSig != sig
        val targets = if (refetchAll) merged else merged.filter { !have.containsKey(it.key) }
        if (targets.isEmpty()) {
            reportsLoadedSig = sig
            reportsLoading = false
            return@LaunchedEffect
        }
        // 第 159 轮：13 个条目从「逐条串行」改成「限流 3 路并发」。
        // 串行时首屏瓦片要 10-12 秒才齐（第 158 轮实测）；这里只并行 HTTP，
        // 落库 / 解析在同一个 IO 协程里随后串行跑，`sync_row` 不会跨线程抢 SQLite 锁。
        val loaded = withContext(Dispatchers.IO) {
            coroutineScope {
                val gate = Semaphore(CK_REPORT_FETCH_PARALLEL)
                val fetched = targets.map { item ->
                    async { gate.withPermit { item to fetchReportArray(item) } }
                }.awaitAll()
                fetched.map { (item, arr) ->
                    val type = if (item.custom) "custom" else "standard"
                    val offline = arr == null
                    val list = if (arr == null) {
                        cachedReports(item.id, type)
                    } else {
                        cacheReports(arr)
                        parseCkReports(arr)
                    }
                    item.key to (list to offline)
                }
            }
        }
        val base = if (refetchAll) emptyMap() else reportMap
        reportMap = base + loaded.associate { (k, v) -> k to v.first }
        // 补差集时其他条目是上一轮在线读的，别把整页标成「离线」。
        reportsOffline = if (refetchAll) loaded.any { it.second.second } else reportsOffline || loaded.any { it.second.second }
        reportsLoadedSig = sig
        reportsLoading = false
    }
    // 检查结果摘要：排期读下来之后再批量取一次（断网 / NAS 不可达就不发请求，沿用上次的摘要）。
    // 只按条目 id 索引，不与报告那套 `item.key` 混用 —— 服务端只认产检项 id。
    LaunchedEffect(resultsEpoch, pid, loadError, loading) {
        if (pid == null || !app.prefs.isPaired || loadError != null) {
            resultStatus = when {
                pid == null -> "先创建孕期档案，再查看检查结果"
                !app.prefs.isPaired -> "请先配对 NAS 再查看检查结果"
                else -> "排期读取失败，结果可能不完整"
            }
            return@LaunchedEffect
        }
        if (loading) return@LaunchedEffect
        resultStatus = "正在读取检查结果…"
        val items = withContext(Dispatchers.IO) {
            runCatching { app.api.checkupResults(pid).optJSONObject("items") }.getOrNull()
        } ?: run {
            resultStatus = if (resultMap.isEmpty()) "检查结果暂时无法读取" else "读取失败，显示上次的结果"
            return@LaunchedEffect
        }
        val next = HashMap<String, CkResultSummary>()
        val keys = items.keys()
        while (keys.hasNext()) {
            val id = keys.next()
            CkResultSummary.of(items.optJSONObject(id))?.let { next[id] = it }
        }
        resultMap = next
        resultStatus = ""
    }

    val visibleVisits = when (visitFilter) {
        "未完成" -> merged.filterNot { it.isCompleted }
        "已完成" -> merged.filter { it.isCompleted }
        "有结果" -> merged.filter { resultMap[it.id]?.hasContent() == true }.sortedByDescending { resultMap[it.id]?.date }
        else -> merged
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
            // 第 157 轮：不再 `readBytes()`。报告上限 50MB，整包「读整份 + 拼整份 + 再拷一份」
            // 是 3 倍峰值（192m 堆上必 OOM），改成先问长度、字节交给 UploadSource 现读现写。
            var source: com.xiaoke799.pregnancyjournal.net.UploadSource? = null
            runCatching {
                withContext(Dispatchers.IO) {
                    name = pickDisplayName(ctx, uri)
                    mime = pickMime(ctx, uri, name)
                    source = com.xiaoke799.pregnancyjournal.net.contentUploadSource(ctx.contentResolver, uri)
                        ?: throw IOException("读不到这个文件")
                }
            }.onFailure { failed += "$name（${it.message ?: "读不到文件"}）" }
            val src = source ?: continue
            // 上限以服务端 upload.checkup_report.max_mb 为准（Prefs 兜底 50MB）；超限属明确拒收，不入补传队列
            if (src.length > app.prefs.reportMaxBytes()) {
                failed += "$name（文件超过 ${app.prefs.reportMaxMb}MB）"
                continue
            }
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    app.api.checkupReportUpload(
                        checkupId = t.item.id,
                        checkupType = if (t.item.custom) "custom" else "standard",
                        category = t.category,
                        subItem = t.subItem,
                        fileName = name,
                        mime = mime,
                        source = src,
                    )
                }
            }
            res.onSuccess { done += 1 }
            res.onFailure { e ->
                // 「NAS 现在收不了」→ 先把文件存手机，同步一通就补传：既包括没连上（IOException /
                // 没有 HTTP 状态码），也包括网关 5xx 与 NAS 暂时写不进去（服务端 retryable:true，第 84 轮）；
                // 服务端明确拒绝（扩展名不对、不是真 PDF）不排队，那种文件传上去也一样被拒。
                val offline = e.isRetryableTransport()
                val queuedRow = if (offline) withContext(Dispatchers.IO) {
                    PendingReports.enqueueSource(
                        ctx = ctx,
                        checkupId = t.item.id,
                        checkupType = if (t.item.custom) "custom" else "standard",
                        category = t.category,
                        subItem = t.subItem,
                        fileName = name,
                        mime = mime,
                        source = src,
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
        writeErr = null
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
                // 第 261 轮：失败原因分档留在页面上（Toast 只留 2 秒，用户回不到「刚才为什么没勾上」）
                writeErr = CkWriteErr(
                    kind = it.failKind(),
                    subject = if (item.isCompleted) "取消完成" else "标记完成",
                    detail = it.message,
                    retry = { toggleDone(item) },
                )
            }
        }
    }

    fun setPlanDate(item: CkItem, date: String) {
        if (date.isBlank()) return
        writeErr = null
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
            }.onFailure {
                writeErr = CkWriteErr(
                    kind = it.failKind(),
                    subject = "计划日",
                    detail = it.message,
                    retry = { setPlanDate(item, date) },
                )
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
        // 第 261 轮：写路径失败条**固定在列表上方**，不放进 LazyColumn。
        // 第一次真跑就撞到这个坑：放在列表第一项时，用户在第 6 张卡上点「标记完成」，
        // 列表早已滚下去，失败条在屏幕外 —— 文案再准也等于没显示。
        writeErr?.let { err ->
            CkWriteErrBar(
                err = err,
                onSettings = onSettings,
                onDismiss = { writeErr = null },
                modifier = Modifier.padding(start = 8.dp, end = 8.dp, top = 8.dp),
            )
        }

        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().weight(1f),
            // 网页端 `.checkup-schedule-view{padding:8px}`（@media ≤768px）；段间距离不是同一个值
            // （摘要 16 / 推荐条 16 / 操作栏 12 / 卡片 12 都是各自 `margin-bottom`），所以这里不用 spacedBy。
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
        ) {

        item {
            SummaryCard(
                done = doneCount,
                total = totalCount,
                percent = percent,
                next = nextItem,
                week = week,
                modifier = Modifier.padding(bottom = 16.dp),
            )
        }

        if (reportsOffline) {
            item {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "离线：报告列表来自本地缓存（新传的报告要联网才看得到，点开文件同样需要联网；在线挑的文件会先存在手机，连上 NAS 自动补传）",
                            style = MaterialTheme.typography.bodySmall,
                            color = CkInk3,
                            modifier = Modifier.weight(1f).padding(start = 12.dp, top = 8.dp, bottom = 8.dp),
                        )
                        // 第 161 轮：NAS 在、手机没网、或 Wi-Fi 换了网段时，网络回调未必能恢复；
                        // 留一个手动口子，免得让人以为页面卡死在「离线」。
                        TextButton(onClick = { retryCheckups(); toast("正在重试…") }) {
                            Text("重试", style = MaterialTheme.typography.bodySmall, color = CkInk2)
                        }
                    }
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

        if (currentItem != null && visitFilter == "全部") {
            item {
                CurrentBanner(currentItem, Modifier.padding(bottom = 16.dp)) {
                    val idx = merged.indexOfFirst { it.key == currentItem.key }
                    // 头部 item 数 = 摘要 + 离线提示? + 待上传? + 本次推荐 + 操作栏 + 读取失败?
                    // （写失败条固定在列表外面，不占 item 位）
                    val head = 1 +
                        (if (reportsOffline) 1 else 0) +
                        (if (pendingFiles.isNotEmpty()) 1 else 0) +
                        1 + 1 +
                        (if (loadError != null && !loading) 1 else 0)
                    if (idx >= 0) scope.launch { listState.animateScrollToItem(head + idx) }
                }
            }
        }

        // 操作栏（网页 `.action-bar`）：标题 16/700 独占一行，四个按钮在右侧按同一顺序换行排布。
        // 网页 DOM 顺序就是「三个导出 + 添加自定义」，所以添加按钮排在最后。
        item {
            Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("产检列表", modifier = Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.Bold, color = CkInk)
                    TextButton(onClick = { showExports = !showExports }) { Text(if (showExports) "收起导出" else "导出") }
                    CkPrimaryPill(label = "+ 自定义", onClick = { showAdd = true })
                }
                if (showExports || exportBusy != null) FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End),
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
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    listOf("全部", "未完成", "已完成", "有结果").forEach { filter ->
                        androidx.compose.material3.FilterChip(selected = visitFilter == filter,
                            onClick = { visitFilter = filter }, label = { Text(filter, fontSize = 13.sp) })
                    }
                }
                if (visitFilter == "有结果" && resultStatus.isNotEmpty()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(resultStatus, Modifier.weight(1f), color = CkInk2, fontSize = 13.sp)
                        TextButton(onClick = { resultsEpoch++ }) { Text("重试") }
                    }
                } else if (!loading && loadError == null && visibleVisits.isEmpty() && merged.isNotEmpty()) {
                    Text(if (visitFilter == "有结果") "还没有填写检查结果" else "此分类暂无产检项目", color = CkInk2)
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

        items(visibleVisits, key = { it.key }) { item ->
            if (visitFilter == "有结果") {
                val summary = resultMap[item.id] ?: return@items
                Surface(modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp).clip(RoundedCornerShape(16.dp))
                    .clickable { resultTarget = item }, color = MaterialTheme.colorScheme.surface) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(listOfNotNull(summary.date, if (item.isCompleted) "已完成" else "未完成").joinToString(" · "), color = CkInk2, fontSize = 12.sp)
                        Text(item.name, fontSize = 16.sp, color = CkInk, fontWeight = FontWeight.Bold)
                        Text(summary.line(), fontSize = 14.sp, color = CkInk2)
                        Text("查看结果 ›", color = CkAccent, fontWeight = FontWeight.SemiBold)
                    }
                }
                return@items
            }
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
                // 网页 `.checkup-card.is-current{box-shadow:0 0 0 2px var(--ck-attn)}`：只有标准条目会高亮
                isCurrent = !item.custom && item.key == currentItem?.key,
                modifier = Modifier.padding(bottom = 12.dp),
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
                // 第 256 轮：检查结果（文本 + 数值项）。摘要按条目 id 取，缺失就是「还没填过」
                resultSummary = resultMap[item.id],
                onOpenResult = { resultTarget = item },
            )
        }

        if (merged.isEmpty() && !loading && loadError == null) {
            item {
                Column(
                    Modifier.fillMaxWidth().padding(vertical = 40.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("📋", fontSize = 64.sp, color = CkInk3.copy(alpha = 0.5f))
                    Spacer(Modifier.height(16.dp))
                    Text("暂无产检时间表数据", lineHeight = 25.6.sp, fontSize = 16.sp, color = CkInk3)
                }
            }
        }
    }
    } // Column（写失败条 + 列表）

    planDatePick?.let { (item, current) ->
        PjDatePopup(current, onDismiss = { planDatePick = null }) { picked ->
            planDatePick = null
            setPlanDate(item, picked)
        }
    }

    // 检查结果弹窗（第 256 轮）：读明细在弹窗里做，保存成功后把摘要写回卡片（不用整页重拉）
    resultTarget?.let { item ->
        CheckupResultDialog(
            app = app,
            checkupId = item.id,
            checkupName = item.name,
            pregnancyId = pid.orEmpty(),
            fallbackDate = if (item.custom) item.checkupDate else dates[item.id],
            onSaved = { sum ->
                resultMap = if (sum == null) resultMap - item.id else resultMap + (item.id to sum)
                resultsEpoch++
                toast("检查结果已保存到 NAS")
            },
            onDismiss = { resultTarget = null },
        )
    }

    if (showAdd) {
        AddCustomDialog(
            app = app,
            onDismiss = { showAdd = false },
            onAdd = { name, items, date, notes ->
                app.repo.addCustomCheckup(name, items, date, notes)
                // 第 302 轮：添加成功 = 草稿使命结束（不清的话下次开弹窗又「恢复」出刚提交过的内容）
                clearCheckupDraft(app)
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
private fun CkWriteErrBar(
    err: CkWriteErr,
    onSettings: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = CkDangerBg,
        border = BorderStroke(1.dp, Pj.c(0xFFF3D6D6)),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 2.dp)) {
            Text(
                ckWriteHint(err.kind, err.subject, err.detail),
                lineHeight = 19.2.sp,
                fontSize = 13.sp,
                color = CkDangerInk,
            )
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onDismiss) {
                    Text("知道了", style = MaterialTheme.typography.bodySmall, color = CkInk2)
                }
                // Auth 档「再点一次」没有意义（令牌已经失效）：按钮换成出口，与 259/260 轮其它页同一口径
                if (err.kind == FailKind.Auth) {
                    TextButton(onClick = onSettings) {
                        Text("去设置页", style = MaterialTheme.typography.bodySmall, color = CkDangerInk)
                    }
                } else if (err.retry != null) {
                    TextButton(onClick = { val r = err.retry; onDismiss(); r?.invoke() }) {
                        Text("重试", style = MaterialTheme.typography.bodySmall, color = CkDangerInk)
                    }
                }
            }
        }
    }
}

@Composable
private fun SummaryCard(
    done: Int,
    total: Int,
    percent: Int,
    next: CkItem?,
    week: Int,
    modifier: Modifier = Modifier,
) {
    // 网页 `summaryStyle`：按孕期阶段给浅色底（early 奶油 / mid 蓝 / late 粉）
    val tint = when {
        week in 1..13 -> CkCream
        week in 14..27 -> CkBlueTint
        else -> CkPinkTint
    }
    // `.summary-section{border-radius:16px;padding:24px}`，但 ≤768px 是 `border-radius:12px;padding:16px`
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = tint,
        border = BorderStroke(1.dp, CkLineSoft),
    ) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                val accent = CkAccent
                Box(contentAlignment = Alignment.Center) {
                    androidx.compose.foundation.Canvas(Modifier.size(68.dp).padding(4.dp)) {
                        val stroke = androidx.compose.ui.graphics.drawscope.Stroke(6.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round)
                        drawCircle(accent.copy(alpha = .14f), style = stroke)
                        if (percent > 0) drawArc(accent, -90f, percent * 3.6f, false, style = stroke)
                    }
                    Text("$percent%", color = CkInk, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
                Column(Modifier.weight(1f)) {
                    Text("我的产检", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = CkInk)
                    Text("已完成 $done / $total 项", fontSize = 14.sp, color = CkInk2)
                }
            }
            if (next != null) {
                // `.next-checkup{padding-top:12px;border-top:1px solid var(--ck-line)}`
                Spacer(Modifier.height(12.dp))
                HorizontalDivider(color = CkLine)
                Column(Modifier.padding(top = 12.dp)) {
                    Text("下一次产检", lineHeight = 20.8.sp, fontSize = 13.sp, color = CkInk3)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        next.name + "（" + (next.weekRange?.takeIf { it.isNotBlank() } ?: "孕周待定") + "）",
                        lineHeight = 25.6.sp, fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = CkInk,
                    )
                }
            }
        }
    }
}

@Composable
private fun CurrentBanner(item: CkItem, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(
        modifier = modifier.fillMaxWidth().clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = CkAttnBg,
        border = BorderStroke(1.dp, CkAttnLine),
    ) {
        Row(Modifier.height(IntrinsicSize.Min).fillMaxWidth()) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(CkAttn))
            Text(
                "⭐ 本次推荐: ${item.name}（${item.weekRange ?: "孕周待定"}）→",
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = CkAttnInk,
                // `.current-recommend{padding:12px 16px}`，左侧竖条占 3dp ⇒ 文字内边距 13/11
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
    isCurrent: Boolean,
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
    /** 第 256 轮：已保存的检查结果摘要（null = 还没填过） */
    resultSummary: CkResultSummary? = null,
    onOpenResult: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val bg = if (item.isCompleted) CkDoneBg else MaterialTheme.colorScheme.surface
    val border = if (item.isCompleted) CkDone else CkLineSoft
    val leftColor = when {
        item.isCompleted -> CkDone
        item.custom -> CkInfo
        item.isMandatory -> CkAccent
        else -> Pj.c(0xFFE1D5E3)
    }

    // 左竖条不能用 `Row(IntrinsicSize.Min) + fillMaxHeight`：卡片里出现了 `FlowRow`
    // （报告分类标签、缩略图行）之后，内禀高度算不准，底部的「标记完成」会被裁掉半截
    // —— 第 29 轮真机看到自定义产检卡底部只剩一条细线。改成 drawBehind 直接画竖条，
    // 高度取 Column 实测高度，不再依赖内禀测量。
    // 网页端自定义条目的左竖条是**虚线**（`.checkup-card.is-custom { border-left-style: dashed }`），
    // 标准条目是实线；这里用一小段一小段的矩形模拟虚线。
    val leftDashed = item.custom && !item.isCompleted
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = bg,
        // `.checkup-card.is-current{box-shadow:0 0 0 2px var(--ck-attn)}` —— Compose 里用 2dp 描边等效
        border = BorderStroke(if (isCurrent) 2.dp else 1.dp, if (isCurrent) CkAttn else border),
    ) {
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
                // 标题行（网页 `.card-left`，手机档 width:100% 且 flex-wrap:wrap）：
                // 孕周徽章 + 名称 + 推荐/自定义标签一律左对齐、随宽度自然折行，标题不占满整行。
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = if (item.isCompleted) MaterialTheme.colorScheme.surface else CkInfoBg,
                    ) {
                        Text(
                            // 网页：标准用法 week_range；自定义有 week_start 时写「孕N周」；否则「自定义」
                            item.weekRange?.takeIf { it.isNotBlank() }
                                ?: item.weekStart?.let { "孕${it}周" }
                                ?: "自定义",
                            lineHeight = 19.2.sp, fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (item.isCompleted) CkDoneInk else CkInfoInk,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp),
                        )
                    }
                    Text(
                        item.name,
                        lineHeight = 24.sp, fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (item.isCompleted) CkInk3 else CkInk,
                        textDecoration = if (item.isCompleted) TextDecoration.LineThrough else null,
                        modifier = Modifier.align(Alignment.CenterVertically),
                    )
                    // 网页端 `n-tag type="warning"`：标准条目一律显示（不看是否已完成）
                    if (!item.custom) SmallTag("推荐", CkAttnBg, CkAttnInk)
                    if (item.custom) SmallTag("自定义", CkInfoBg, CkInfoInk)
                }

                Spacer(Modifier.height(8.dp))
                // 状态行（网页 `.card-right` 手机档：`justify-content:space-between`，计划日独占第二行）
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    StatusPill(item)
                    Spacer(Modifier.weight(1f))
                    if (!item.custom) {
                        if (item.isMandatory) {
                            SmallTag("必检", CkDangerBg, CkDangerInk, fontSize = 12.sp)
                        } else {
                            SmallTag("选检", CkSurface2, CkInk2, fontSize = 12.sp)
                        }
                    }
                    if (onDelete != null) {
                        Spacer(Modifier.width(8.dp))
                        Icon(
                            Icons.Outlined.DeleteOutline,
                            contentDescription = "删除这条自定义产检",
                            tint = CkDanger.copy(alpha = 0.85f),
                            modifier = Modifier.size(20.dp).clickable(onClick = onDelete),
                        )
                    }
                }

                Spacer(Modifier.height(8.dp))
                // 计划日（网页 `.date-field{order:9; flex:1 1 100%; max-width:300px}`：窄屏独占一整行且限宽）
                Row(Modifier.widthIn(max = 300.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("计划", fontSize = 11.sp, color = CkInk3)
                    Spacer(Modifier.width(6.dp))
                    Box(
                        Modifier.weight(1f)
                            .clip(RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colorScheme.surface)
                            .border(1.dp, CkLine, RoundedCornerShape(8.dp))
                            .clickable(onClick = onPickPlanDate)
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Text(
                            planDate.ifBlank { if (item.custom) "选择日期" else "计划日" },
                            lineHeight = 20.8.sp, fontSize = 13.sp,
                            color = if (planDate.isNotBlank()) CkInk else CkInk3,
                        )
                    }
                }

                if (item.preparation.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    PrepSection(item.preparation)
                }

                if (item.items.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    SubItemsSection(
                        item = item,
                        api = api,
                        reports = reports,
                        loading = reportsLoading,
                        uploadLabelFor = uploadLabelFor,
                        onUpload = onUpload,
                        onUploadNas = onUploadNas,
                        onOpenReport = onOpenReport,
                    )
                } else {
                    // 自定义产检 / 无子项的标准产检：分类标签 + 上传栏 + 瓦片（网页 `.report-section`）
                    Spacer(Modifier.height(12.dp))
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

                Spacer(Modifier.height(12.dp))
                // 第 256 轮：网页端 `.checkup-result-section` 在报告区之后、底部按钮之前
                CkResultSection(resultSummary, onOpenResult)

                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    if (!item.isCompleted) {
                        // 网页 `n-button size="small" type="primary" ghost`：视觉高 28 / 圆角 8 / 14px 主色描边。
                        // 第 341 轮：命中区改成 48dp（L-579 记的就是这一处点偏就点不到），视觉仍是 28dp。
                        PjTouchPill(
                            onClick = onToggleDone,
                            enabled = !busy,
                            borderColor = CkAccent,
                        ) {
                            Text(
                                if (busy) "标记中…" else "标记完成",
                                lineHeight = 22.4.sp, fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = CkAccent,
                            )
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

/**
 * 卡片上的「检查结果」区块（网页端 `.checkup-result-section`）。
 *
 * 与网页的口径差一处：网页摘要里 `text` 超 18 字截断的逻辑在 `CheckupScheduleView.vue` 里，
 * 数值项数量用 `· N 项数值`；这里搬进 [CkResultSummary.line]。
 * 还没有结果时按钮写「填写结果」，有结果写「查看 / 修改」（跟网页同一个判据）。
 */
@Composable
private fun CkResultSection(summary: CkResultSummary?, onOpen: () -> Unit) {
    val has = summary != null && summary.hasContent()
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("检查结果", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CkInk2)
            Spacer(Modifier.weight(1f))
            // 第 431 轮：视觉仍是 32dp 的小 ghost 按钮，**命中区**提到 48dp。
            // 与 R341 的 PjTouchPill 同一口径（L-579 记的就是「点偏一点就点不到」）：
            // 原来 clickable 挂在 32dp 的框上，手指落在上下各 8dp 的空白处是空点。
            Box(
                Modifier
                    .heightIn(min = 48.dp)
                    .clickable(onClick = onOpen),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .height(32.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .border(1.dp, CkAccent, RoundedCornerShape(8.dp))
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        if (has) "查看结果" else "填写结果",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = CkAccent,
                    )
                }
            }
        }
        if (has) {
            Spacer(Modifier.height(6.dp))
            Text(
                summary!!.line(),
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = CkInk3,
                modifier = Modifier.fillMaxWidth(),
            )
            summary.date?.let { d ->
                Spacer(Modifier.height(2.dp))
                Text("检查日期 ${md(d)}", fontSize = 11.sp, color = CkInk3)
            }
        } else {
            Spacer(Modifier.height(4.dp))
            Text(
                "把报告上的结论和数值记下来，下次复查能对上",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = CkInk3,
            )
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
        Text(text, lineHeight = 17.6.sp, fontSize = 11.sp, fontWeight = if (item.isCompleted) FontWeight.SemiBold else FontWeight.Normal, color = fg, modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp))
    }
}

@Composable
private fun SmallTag(text: String, bg: Color, fg: Color, fontSize: androidx.compose.ui.unit.TextUnit = 10.sp) {
    // 网页 `n-tag size="tiny"`（10px / padding 0 6）与 `size="small"`（12px / padding 0 8）
    val big = fontSize > 11.sp
    Surface(shape = RoundedCornerShape(8.dp), color = bg) {
        Text(
            text,
            fontSize = fontSize,
            fontWeight = FontWeight.SemiBold,
            color = fg,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = if (big) 8.dp else 6.dp, vertical = if (big) 2.dp else 1.dp),
        )
    }
}

@Composable
private fun PrepSection(prep: List<String>) {
    // 网页 `prepCollapsed` 初始为 `{}` ⇒ falsy ⇒ **默认展开**（与子项列表一致）
    var expanded by remember { mutableStateOf(true) }
    Surface(shape = RoundedCornerShape(8.dp), color = CkAttnBg, border = BorderStroke(1.dp, CkAttnLine)) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("检查准备", lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CkAttnInk, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(6.dp))
                Surface(shape = RoundedCornerShape(10.dp), color = CkAttnLine) {
                    Text("${prep.size}条提示", lineHeight = 17.6.sp, fontSize = 11.sp, color = CkAttnInk, modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp))
                }
                Spacer(Modifier.width(6.dp))
                Text(if (expanded) "▾" else "▸", fontSize = 11.sp, color = CkAttnInk)
            }
            if (expanded) {
                // `.preparation-list{padding:0 12px 10px 28px}`
                Column(Modifier.padding(start = 28.dp, end = 12.dp, bottom = 10.dp)) {
                    prep.forEach { tip ->
                        val warning = tip.contains("⚠️") || tip.contains("⚠")
                        Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.Top) {
                            Box(
                                Modifier.padding(top = 1.dp).size(16.dp)
                                    .background(if (warning) CkDanger else CkAttn, RoundedCornerShape(8.dp)),
                                contentAlignment = Alignment.Center,
                            ) {
                                if (warning) {
                                    Text("!", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                                } else {
                                    // 网页里是一枚「·」字形；用实心小圆点画，避免字形基线把点压到圆底
                                    Box(Modifier.size(4.dp).background(CkInk, RoundedCornerShape(2.dp)))
                                }
                            }
                            Spacer(Modifier.width(6.dp))
                            Text(
                                tip,
                                fontSize = 12.5.sp,
                                lineHeight = 20.sp,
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
    loading: Boolean,
    uploadLabelFor: (String?) -> String?,
    onUpload: (category: String, subItem: String?) -> Unit,
    onUploadNas: (category: String, subItem: String?) -> Unit,
    onOpenReport: (CkReport) -> Unit,
) {
    // 网页 `subItemsCollapsed` 初始为 `{}` ⇒ falsy ⇒ **默认展开**（`▾ 收起`）；
    // 单个子项的报告体由 `collapsedItems` 控制，同样默认展开。
    var expanded by remember { mutableStateOf(true) }
    var collapsedSubs by remember { mutableStateOf(setOf<String>()) }
    val required = item.items.count { it.required }
    // 「其他报告」兜底：没有 sub_item、或 sub_item 不在当前子项名里的（排期改过名/删过子项的老数据），
    // 网页端专门留了这一行 —— 不让任何一份检查单失去入口。
    val currentNames = item.items.map { it.name }.toSet()
    val uncategorized = reports.filter { it.subItem == null || it.subItem !in currentNames }
    Column {
        Row(
            Modifier.fillMaxWidth()
                .background(CkSurface2, RoundedCornerShape(8.dp))
                .border(1.dp, CkLine, RoundedCornerShape(8.dp))
                .clickable { expanded = !expanded }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("检查内容", lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CkInk2, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(6.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = CkLine) {
                Text("${item.items.size}项", lineHeight = 17.6.sp, fontSize = 11.sp, color = CkInk3, modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp))
            }
            Spacer(Modifier.width(4.dp))
            Surface(shape = RoundedCornerShape(10.dp), color = CkDangerBg) {
                Text("${required}必检", lineHeight = 17.6.sp, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = CkDangerInk, modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp))
            }
            Spacer(Modifier.width(6.dp))
            Text(if (expanded) "▾ 收起" else "▸ 展开查看", fontSize = 11.sp, color = CkInk3)
        }
        if (expanded) {
            Column(Modifier.padding(top = 4.dp)) {
                item.items.forEachIndexed { index, sub ->
                    val subReports = reports.filter { it.subItem == sub.name }
                    val subCollapsed = sub.name in collapsedSubs
                    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                sub.name,
                                // 第 223 轮：网页 `.sub-item-name{font-size:13px;font-weight:500}`，行盒走全局 1.6 ⇒ 20.8
                                lineHeight = 20.8.sp, fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                                color = CkInk,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            // 第 223 轮：网页 `.sub-item-header{gap:8px}` 是**统一 8px**，App 原来 6/4/4/2/4/2
                            // 一路递减，右侧那排「必检 / B超 / 1份 / ▾ / 上传 / NAS」看着比网页挤，根因就在这里。
                            Spacer(Modifier.width(8.dp))
                            if (sub.required) {
                                SmallTag("必检", CkDangerBg, CkDangerInk)
                            } else {
                                SmallTag("推荐", CkAttnBg, CkAttnInk)
                            }
                            Spacer(Modifier.width(8.dp))
                            SmallTag(ckAutoCategoryLabel(sub.name), CkSurface2, CkInk3)
                            if (subReports.isNotEmpty()) {
                                Spacer(Modifier.width(8.dp))
                                Text("${subReports.size}份", lineHeight = 17.6.sp, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = CkAccent)
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(
                                if (subCollapsed) "▸" else "▾",
                                fontSize = 10.sp,
                                color = CkInk3,
                                modifier = Modifier.clickable {
                                    collapsedSubs = if (subCollapsed) collapsedSubs - sub.name else collapsedSubs + sub.name
                                },
                            )
                            Spacer(Modifier.width(8.dp))
                            CkSubUploadPill(
                                label = uploadLabelFor(sub.name) ?: "上传",
                                busy = uploadLabelFor(sub.name) != null,
                                onClick = { onUpload(ckAutoCategory(sub.name), sub.name) },
                            )
                            Spacer(Modifier.width(8.dp))
                            // 子项行内的「从NAS选」小图标（网页 `.sub-item-nas-btn`，16px 图标 + opacity .6）
                            Icon(
                                Icons.Outlined.Computer,
                                contentDescription = "从NAS选择（${sub.name}）",
                                tint = CkInk3.copy(alpha = 0.6f),
                                modifier = Modifier
                                    .size(18.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .clickable { onUploadNas(ckAutoCategory(sub.name), sub.name) }
                                    .padding(1.dp),
                            )
                        }
                        if (!subCollapsed && subReports.isNotEmpty()) {
                            CkSubReportsRow(api, subReports, onOpenReport)
                        }
                    }
                    // `.sub-item-row{border-bottom:1px solid var(--ck-line-soft)}` 且 `:last-child` 无底线
                    if (index != item.items.lastIndex || uncategorized.isNotEmpty()) {
                        HorizontalDivider(color = CkLineSoft)
                    }
                }
                if (uncategorized.isNotEmpty()) {
                    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("其他报告", lineHeight = 19.2.sp, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = CkInk, modifier = Modifier.weight(1f))
                        Text("${uncategorized.size}份", lineHeight = 17.6.sp, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = CkAccent)
                    }
                    CkSubReportsRow(api, uncategorized, onOpenReport)
                }
                if (reports.isEmpty()) {
                    // 第 158 轮踩到：报告还在拉的时候这里就写「暂无报告」，看着像「NAS 上什么都没有」
                    // （3 秒后才出瓦片，被当成空态误判过一次）。第 159 轮补上加载态：有进度就别报空。
                    if (loading) {
                        Row(
                            Modifier.fillMaxWidth().padding(vertical = 12.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp, color = CkInk3)
                            Spacer(Modifier.width(6.dp))
                            Text("正在读取报告…", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkInk3)
                        }
                    } else {
                        Text(
                            "暂无报告，点击子项旁的📎上传",
                            fontSize = 12.sp,
                            color = CkInk3,
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                            modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
                        )
                    }
                }
            }
        }
    }
}

// ---------------- 自定义产检：添加弹窗 + 常用项目选择 ----------------

/**
 * 第 302 轮：自定义产检「添加」弹窗草稿（meta，密文）。
 *
 * 【为什么要有】这个弹窗是「写产检」入口里最容易被中断的一处：检查名称 + 若干子项 +
 * 计划日期 + 2000 字的检查备注，四组一起填。用户常在候诊室、诊室门口填，中途切去接电话、
 * 被系统回收，回来是一张空白表单 —— 记录页数值弹窗（第 273 轮）、用药方案（第 288 轮）、
 * 月子页（本轮）都有草稿，这里补齐最后一张长表单。
 *
 * 规矩（同一套）：
 *  - 键 `checkup_new_draft_v1`，值 `LocalCrypto.seal(...)` 密文，AAD = `meta|checkup_new_draft_v1|payload`；
 *    检查备注属于加密字段（`prenatal_checkup.notes` / `custom_checkup.notes`），草稿不能明文落盘；
 *  - 只在**新建态**（这个弹窗本来就只做「添加」）写；名称 / 子项 / 备注全空不写；
 *  - 清草稿的时机只有「添加成功」「用户点『丢弃草稿』」；
 *  - 7 天失效：`ts` 是落草稿那一刻的设备时刻，超过 7 天不再恢复（只清不提示），
 *    免得「上周在诊室填了一半的产检」几周后突然诈尸到表单里；
 *  - 解不开（换密钥 / 写坏）→ 清 meta + `Log.w`，不把半截乱码填进表单。
 */
private const val CK_DRAFT_META = "checkup_new_draft_v1"
private const val CK_DRAFT_AAD = "meta|checkup_new_draft_v1|payload"
private const val CK_DRAFT_TTL_MS = 7L * 24 * 3600 * 1000

private data class CheckupDraft(
    val name: String,
    val items: List<String>,
    val date: String,
    val notes: String,
    val at: String,
)

private fun readCheckupDraft(app: AppContainer): CheckupDraft? {
    val raw = app.store.meta(CK_DRAFT_META) ?: return null
    val plain = LocalCrypto.open(CK_DRAFT_AAD, raw) ?: run {
        app.store.setMeta(CK_DRAFT_META, null)
        android.util.Log.w("PjCheckup", "产检草稿解不开（可能换过密钥），已丢弃并置空")
        return null
    }
    val o = runCatching { JSONObject(plain) }.getOrNull() ?: return null
    val ts = o.optLong("ts", 0L)
    if (ts > 0L && System.currentTimeMillis() - ts > CK_DRAFT_TTL_MS) {
        app.store.setMeta(CK_DRAFT_META, null)
        android.util.Log.i("PjCheckup", "产检草稿已超 7 天，自动失效")
        return null
    }
    val items = o.optJSONArray("items")?.let { arr ->
        (0 until arr.length()).map { arr.optString(it) }
    } ?: emptyList()
    val d = CheckupDraft(
        name = o.optString("name"),
        items = items,
        date = o.optString("date"),
        notes = o.optString("notes"),
        at = o.optString("at").ifBlank { "刚刚" },
    )
    // 名称 / 子项 / 备注全空 ⇒ 这份草稿没有内容（日期有默认值，不能拿它判「有草稿」）
    if (d.name.isBlank() && d.notes.isBlank() && items.all { it.isBlank() }) return null
    return d
}

private fun writeCheckupDraft(app: AppContainer, name: String, items: List<String>, date: String, notes: String): Boolean {
    val o = JSONObject()
        .put("name", name)
        .put("items", JSONArray(items))
        .put("date", date)
        .put("notes", notes)
        .put("at", ServerClock.hms(store = app.store, deviceMs = System.currentTimeMillis()))
        .put("ts", System.currentTimeMillis())
    val sealed = LocalCrypto.seal(CK_DRAFT_AAD, o.toString()) ?: return false
    app.store.setMeta(CK_DRAFT_META, sealed)
    return true
}

private fun clearCheckupDraft(app: AppContainer) {
    app.store.setMeta(CK_DRAFT_META, null)
}

@Composable
private fun AddCustomDialog(
    app: AppContainer,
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
    /** 第 302 轮：草稿恢复提示（空 = 这次没有恢复出草稿） */
    var draftTip by remember { mutableStateOf("") }

    // 第 302 轮：一进弹窗先看有没有自动存的草稿（只在本弹窗的新建态，没有「编辑已有」这条路径）
    LaunchedEffect(Unit) {
        val d = readCheckupDraft(app)
        if (d != null) {
            if (d.name.isNotBlank()) name = d.name
            if (d.items.any { it.isNotBlank() }) items = d.items
            if (d.date.isNotBlank()) date = d.date
            if (d.notes.isNotBlank()) notes = d.notes
            draftTip = "已恢复 ${d.at} 自动存的草稿"
        }
    }
    // 停手 700ms 封一份草稿（与记录页 / 用药方案同一防抖）
    LaunchedEffect(name, items, date, notes) {
        if (name.isBlank() && notes.isBlank() && items.all { it.isBlank() }) return@LaunchedEffect
        delay(700)
        withContext(Dispatchers.IO) { writeCheckupDraft(app, name, items, date, notes) }
    }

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

                // 第 302 轮：草稿恢复提示条（同记录页 / 用药方案 / 月子页的文案与位置：表单最上面）
                if (draftTip.isNotBlank()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(top = 8.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(Pj.c(0xFFFBF3F7))
                            .padding(start = 10.dp, end = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            draftTip,
                            lineHeight = 19.sp, fontSize = 12.sp,
                            color = CkInk3,
                            modifier = Modifier.weight(1f),
                        )
                        Box(
                            Modifier.height(48.dp).clickable {
                                // 丢弃草稿 = 连表单一起清（只清提示条会留下恢复出来的旧值）
                                clearCheckupDraft(app)
                                name = ""
                                items = listOf("")
                                date = Dates.todayStr()
                                notes = ""
                                error = null
                                draftTip = ""
                            },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("丢弃草稿", lineHeight = 19.sp, fontSize = 12.sp, color = CkDanger, modifier = Modifier.padding(horizontal = 8.dp))
                        }
                    }
                }

                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it; error = null },
                    label = { Text("检查名称") },
                    placeholder = { Text("如：额外B超、专项复查") },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    // 第 261 轮：NAS 对自定义产检的 `name` 限 1–100 字（P3-128 `_cleanText(body.name, 100)`），
                    // 手机上不拦就会在推送时变成一条 4xx 失败 op，用户只看到「没传上 NAS」。
                    supportingText = if (name.length > 80) {
                        { Text("${name.length}/100") }
                    } else null,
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
                        // 服务端 `_parseCustomPayload` 限 items ≤ 60 条（P3-128），到顶就不再加行
                        TextButton(
                            enabled = items.size < 60,
                            onClick = { items = items + "" },
                        ) { Text("+ 手动输入子项") }
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = { showPreset = true }) { Text("+ 从常用项目中选择") }
                    }
                    Text(
                        if (items.size >= 60) "检查项目最多 60 条（NAS 上限），已到上限"
                        else "添加后每个子项可独立上传分类报告",
                        lineHeight = 17.6.sp, fontSize = 11.sp,
                        color = if (items.size >= 60) CkDanger else CkInk3,
                    )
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
                    // NAS 限 2000 字（P3-128 `_cleanOptionalText(body.notes, 2000, true)`）
                    supportingText = { Text("${notes.length}/2000") },
                    modifier = Modifier.fillMaxWidth(),
                )

                val err = error
                if (err != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(err, color = CkDanger, style = MaterialTheme.typography.bodySmall)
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
                            // 第 261 轮：先把 NAS 一定会 400 的三种情况挡在提交前。
                            // 自定义产检走 outbox 先落本地，服务端 400 不会当场报错 —— 它会变成
                            // 设置页那条「没传上 NAS 的改动」，用户得自己回去改。文案用服务端原话，
                            // 免得手机说一套、NAS 说一套。
                            if (n.length > 100) {
                                error = "检查名称最多 100 字（NAS 上限）"
                                return@Button
                            }
                            val picked = items.map { it.trim() }.filter { it.isNotEmpty() }
                            if (picked.size > 60) {
                                error = "检查项目最多 60 条（NAS 上限）"
                                return@Button
                            }
                            // 服务端按 JSON.stringify(items).length ≤ 20000 判
                            if (JSONArray(picked).toString().length > 20000) {
                                error = "检查项目内容过大（最多 20000 字符）"
                                return@Button
                            }
                            val noteText = notes.trim()
                            if (noteText.length > 2000) {
                                error = "检查备注最多 2000 字（NAS 上限）"
                                return@Button
                            }
                            onAdd(n, picked, date, noteText.ifBlank { null })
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
                        Text(cat, lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = CkInk, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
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
                                        lineHeight = 19.2.sp, fontSize = 12.sp,
                                        color = if (on) Color.White else CkInk2,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                                    )
                                }
                            }
                        }
                    }
                    if (groups.isEmpty()) {
                        Text("未找到匹配项目", lineHeight = 20.8.sp, fontSize = 13.sp, color = CkInk3, modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp))
                    }
                }
                HorizontalDivider(color = CkLineSoft)
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("已选 ${selected.size} 项", lineHeight = 20.8.sp, fontSize = 13.sp, color = CkInk3, modifier = Modifier.weight(1f))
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
    return ChronoUnit.DAYS.between(Dates.today(), d).toInt()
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
/**
 * 常用检查项目（对齐 CheckupScheduleView.vue 的 presetCategories；保持「分类 + 项目」两级）
 *
 * 【第 245 轮：跟上游 e3a3aff（P3-103）】网页端对这份清单做了 19 处医学纠偏，
 * 这里原样搬过来（8 组 109 项、全表无重复）：
 *  · 「尼氏症(地中海贫血)叶酸检测」→「地中海贫血基因检测(α/β)」（尼氏症不是规范病名）
 *  · 「地贫筛查(α+β)」→「地中海贫血筛查(血常规/血红蛋白电泳)」（筛查与基因检测是两步）
 *  · 补 早期唐筛 / 中期唐筛 / 无创DNA / 大排畸超声（旧死清单有、活清单反而不给点）
 *  · 白带常规 / 支原体 / 衣原体 从超声类移到阴道妇科（不是超声）
 *  · 多普勒听胎心只留胎心监护类一条；删重复的 肝功能筛查 / 尿蛋白定量(24h)
 *  · CVS 窗口 11-14 周 → 10-13 周+6；羊水穿刺补规范术名；霉菌性阴道炎 → VVC
 *  · TPOAb/TgAb 拆两条；铁代谢补转铁蛋白饱和度；25-OH-VD / 总胆汁酸 用规范全称
 * 清单内容由脚本 .verify/<round>preset.py 从 Vue 真源解析生成，不手抄。
 */
/**
 * 常用检查项目（对齐 CheckupScheduleView.vue 的 presetCategories；保持「分类 + 项目」两级）
 *
 * 【第 245 轮：跟上游 e3a3aff（P3-103）】网页端对这份清单做了 19 处医学纠偏，
 * 这里原样搬过来（8 组 109 项、全表无重复）：
 *  · 「尼氏症(地中海贫血)叶酸检测」→「地中海贫血基因检测(α/β)」（尼氏症不是规范病名）
 *  · 「地贫筛查(α+β)」→「地中海贫血筛查(血常规/血红蛋白电泳)」（筛查与基因检测是两步）
 *  · 补 早期唐筛 / 中期唐筛 / 无创DNA / 大排畸超声（旧死清单有、活清单反而不给点）
 *  · 白带常规 / 支原体 / 衣原体 从超声类移到阴道妇科（不是超声）
 *  · 多普勒听胎心只留胎心监护类一条；删重复的 肝功能筛查 / 尿蛋白定量(24h)
 *  · CVS 窗口 11-14 周 → 10-13 周+6；羊水穿刺补规范术名；霉菌性阴道炎 → VVC
 *  · TPOAb/TgAb 拆两条；铁代谢补转铁蛋白饱和度；25-OH-VD / 总胆汁酸 用规范全称
 * 清单内容由脚本 .verify/<round>preset.py 从 Vue 真源解析生成，不手抄。
 */
/**
 * 常用检查项目（对齐 CheckupScheduleView.vue 的 presetCategories；保持「分类 + 项目」两级）
 *
 * 【第 245 轮：跟上游 e3a3aff（P3-103）】网页端对这份清单做了 19 处医学纠偏，
 * 这里原样搬过来（8 组 109 项、全表无重复）：
 *  · 「尼氏症(地中海贫血)叶酸检测」→「地中海贫血基因检测(α/β)」（尼氏症不是规范病名）
 *  · 「地贫筛查(α+β)」→「地中海贫血筛查(血常规/血红蛋白电泳)」（筛查与基因检测是两步）
 *  · 补 早期唐筛 / 中期唐筛 / 无创DNA / 大排畸超声（旧死清单有、活清单反而不给点）
 *  · 白带常规 / 支原体 / 衣原体 从超声类移到阴道妇科（不是超声）
 *  · 多普勒听胎心只留胎心监护类一条；删重复的 肝功能筛查 / 尿蛋白定量(24h)
 *  · CVS 窗口 11-14 周 → 10-13 周+6；羊水穿刺补规范术名；霉菌性阴道炎 → VVC
 *  · TPOAb/TgAb 拆两条；铁代谢补转铁蛋白饱和度；25-OH-VD / 总胆汁酸 用规范全称
 * 清单内容由脚本 .verify/<round>preset.py 从 Vue 真源解析生成，不手抄。
 */
/**
 * 常用检查项目（对齐 CheckupScheduleView.vue 的 presetCategories；保持「分类 + 项目」两级）
 *
 * 【第 245 轮：跟上游 e3a3aff（P3-103）】网页端对这份清单做了 19 处医学纠偏，
 * 这里原样搬过来（8 组 109 项、全表无重复）：
 *  · 「尼氏症(地中海贫血)叶酸检测」→「地中海贫血基因检测(α/β)」（尼氏症不是规范病名）
 *  · 「地贫筛查(α+β)」→「地中海贫血筛查(血常规/血红蛋白电泳)」（筛查与基因检测是两步）
 *  · 补 早期唐筛 / 中期唐筛 / 无创DNA / 大排畸超声（旧死清单有、活清单反而不给点）
 *  · 白带常规 / 支原体 / 衣原体 从超声类移到阴道妇科（不是超声）
 *  · 多普勒听胎心只留胎心监护类一条；删重复的 肝功能筛查 / 尿蛋白定量(24h)
 *  · CVS 窗口 11-14 周 → 10-13 周+6；羊水穿刺补规范术名；霉菌性阴道炎 → VVC
 *  · TPOAb/TgAb 拆两条；铁代谢补转铁蛋白饱和度；25-OH-VD / 总胆汁酸 用规范全称
 * 清单内容由脚本 .verify/<round>preset.py 从 Vue 真源解析生成，不手抄。
 */
private val CK_PRESETS: List<Pair<String, List<String>>> = listOf(
    "🔬 筛查类" to listOf(
        "早期唐筛(血清学)", "中期唐筛(二联/三联)", "无创DNA(NIPT)", "染色体核型分析(G显带)", "染色体微阵列(CMA)", "全外显子组测序(WES)",
        "单基因病携带者筛查", "地中海贫血筛查(血常规/血红蛋白电泳)", "地中海贫血基因检测(α/β)", "G6PD缺乏症(蚕豆病)筛查",
        "脊髓性肌萎缩症(SMA)携带者筛查", "耳聋基因筛查", "TORCH筛查(弓形虫/风疹/巨细胞/单纯疱疹)", "HIV抗体", "梅毒螺旋体(TPPA/RPR)",
        "NT超声(颈项透明层)", "早孕B超(确认宫内)"
    ),
    "📊 超声类" to listOf(
        "经阴道B超", "经腹部B超", "大排畸超声(系统B超)", "小排畸超声(生长测量)", "三维/四维B超", "胎儿心脏彩超(胎儿超声心动图)",
        "胎儿生物物理评分(BPP)", "宫颈长度测量(经阴道)", "羊水指数(AFI)测量", "羊水最大深度测量", "胎盘位置及成熟度评估", "脐动脉血流S/D比值监测",
        "脐带绕颈评估", "胎位确认(B超)"
    ),
    "🩺 阴道/妇科" to listOf(
        "白带常规(阴道分泌物)", "BV检测(细菌性阴道病)", "外阴阴道假丝酵母菌病(VVC)检查", "支原体培养+药敏", "衣原体抗原检测", "淋球菌检测",
        "TCT(液基薄层细胞学)", "HPV分型检测(高危+低危)", "阴道镜检查", "宫颈活检", "绒毛穿刺取样术(CVS)(10-13周+6)",
        "羊膜腔穿刺术(羊水穿刺)(16-22周)", "脐血穿刺"
    ),
    "❤️ 胎心监护" to listOf(
        "胎心监护(NST,20分钟)", "胎心监护(NST,40分钟)", "缩宫素激惹试验(OCT/CST)", "多普勒听胎心", "电子胎心监护(产时)"
    ),
    "📋 体格检查" to listOf(
        "体重测量", "血压测量(收缩压/舒张压)", "宫高测量", "腹围测量", "骨盆测量(外测量)", "骨盆测量(内测量/CT)", "胎位检查(四步触诊法)",
        "宫颈检查(Bishop评分)", "乳房检查", "水肿评估", "静脉曲张检查", "心电图(ECG)", "眼底检查", "口腔检查", "骨密度检测"
    ),
    "🩸 血液检验" to listOf(
        "血常规(五分类)", "血型鉴定(ABO+Rh)", "ABO溶血筛查", "空腹血糖(FPG)", "餐后2h血糖", "随机血糖",
        "OGTT糖耐量试验(75g,3次抽血)", "糖化血红蛋白(HbA1c)", "胰岛素释放试验", "C肽释放试验", "肝功能(全套8项)", "总胆汁酸(TBA)",
        "肾功能(肌酐/尿素氮/尿酸)", "电解质(K/Na/Cl/Ca)", "甲状腺功能(甲功5项)", "甲状腺功能(甲功7项)", "抗甲状腺过氧化物酶抗体(TPOAb)",
        "抗甲状腺球蛋白抗体(TgAb)", "凝血功能4项(PT/APTT/TT/FIB)", "D-二聚体(D-Dimer)", "C反应蛋白(CRP,超敏)",
        "乙肝五项(两对半)", "HBV-DNA定量", "丙肝抗体(HCV-Ab)", "甲肝抗体(HAV)", "戊肝抗体(HEV)",
        "铁代谢(铁蛋白/血清铁/总铁结合力/转铁蛋白饱和度)", "叶酸水平", "25-羟基维生素D(25-OH-VitD)", "同型半胱氨酸(Hcy)", "血脂四项",
        "血沉(ESR)"
    ),
    "💧 尿液检验" to listOf(
        "尿常规(11项)", "尿沉渣镜检", "尿蛋白定性", "24小时尿蛋白定量", "尿培养+药敏", "尿酮体", "尿糖"
    ),
    "📌 其他" to listOf(
        "孕前BMI计算", "孕期体重管理评估", "营养咨询", "盆底肌评估", "产后康复评估", "母乳喂养指导"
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
                TextButton(onClick = onFlush) { Text("立即上传", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkAttnInk) }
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