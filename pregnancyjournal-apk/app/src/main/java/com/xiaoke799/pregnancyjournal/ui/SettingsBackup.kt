package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.Collections
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// 网页端 SettingsView.vue 的两段：`数据备份与恢复`（本轮只做「创建备份 + 备份列表 + 水位」，
// 整库覆盖的「一键恢复」仍在网页端，理由见 README 第 44 轮）与 `数据导出`（四个下载）。

/** 网页端 `.backup-card` / `.backup-result` / `.backup-path-hint` 的那几个色 */
private val BkCardBg: Color get() = Pj.c(0xFFF8FAFC)
private val BkCardBorder: Color get() = Pj.c(0xFFE2E8F0)
private val BkTitleInk: Color get() = Pj.c(0xFF1E293B)
private val BkHintInk: Color get() = Pj.c(0xFF94A3B8)
private val BkPathInk: Color get() = Pj.c(0xFF64748B)
private val BkCodeBg: Color get() = Pj.c(0xFFF1F5F9)
private val BkOkBg: Color get() = Pj.c(0xFFF0FDF4)
private val BkOkInk: Color get() = Pj.c(0xFF166534)
private val BkOkBorder: Color get() = Pj.c(0xFFBBF7D0)
private val BkErrBg: Color get() = Pj.c(0xFFFEF2F2)
private val BkErrInk: Color get() = Pj.c(0xFF991B1B)
private val BkErrBorder: Color get() = Pj.c(0xFFFECACA)
private val BkWarnBg: Color get() = Pj.c(0xFFFFFBEB)
private val BkWarnBorder: Color get() = Pj.c(0xFFF59E0B)
private val BkWarnInk: Color get() = Pj.c(0xFFB45309)
private val InfoBtnBlue: Color get() = Pj.c(0xFF2080F0)

/**
 * 「数据备份」段。
 *
 * 与网页端逐条对齐的部分：
 *   ① 文案、按钮名、结果句、保存在哪儿、磁盘水位（含 ≥90% 的黄条）都照抄 `SettingsView.vue`；
 *   ② 打完备份立刻重读一次备份列表与水位 —— 网页端 `loadBackups() + loadStorageInfo()` 同此，
 *      否则刚建的那份不出现在「最近一份」里，用户会以为没成功；
 *   ③ 备份是整机动作，不进 outbox，也不回写任何 sync_row。
 */
@Composable
fun BackupSection(app: AppContainer) {
    val scope = rememberCoroutineScope()

    var storage by remember { mutableStateOf<JSONObject?>(null) }
    var backups by remember { mutableStateOf<JSONArray?>(null) } // null = 还没读到
    var loadError by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    var reloadKey by remember { mutableStateOf(0) }
    var backingUp by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<Pair<Boolean, String>?>(null) }

    LaunchedEffect(reloadKey) {
        loading = true
        loadError = null
        withContext(Dispatchers.IO) {
            // 与网页端 loadStorageInfo + loadBackups 一样：两条各自容错，水位读不到不该挡住备份按钮
            val s = runCatching { app.api.storageInfo() }
            val b = runCatching { app.api.backups() }
            storage = s.getOrNull()
            s.exceptionOrNull()?.let { loadError = it.message }
            backups = b.getOrNull()
            b.exceptionOrNull()?.let { if (loadError == null) loadError = it.message }
        }
        loading = false
    }

    val disk = storage?.optJSONObject("disk")
    val defaultDir = storage?.str("default_backup_dir").orEmpty()

    SectionCard(title = "数据备份") {
        Surface(
            shape = RoundedCornerShape(10.dp),
            color = BkCardBg,
            border = BorderStroke(1.dp, BkCardBorder),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
                Row(Modifier.fillMaxWidth()) {
                    Text("💾", fontSize = 28.sp)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text("创建备份", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = BkTitleInk)
                        Spacer(Modifier.height(2.dp))
                        Text(
                            // 网页端 desc 里那句加粗的是重点：历史备份不覆盖，只增不减
                            buildAnnotatedString {
                                append("自动备份全部数据（记录、日记、相册等）。每次都会新建一份带时间戳的备份，")
                                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = BkTitleInk)) {
                                    append("历史备份会一直保留、不会覆盖")
                                }
                                append("，都放在下方「保存位置」里（可在文件管理器中查看；长期使用建议偶尔清理较早的备份）")
                            },
                            fontSize = 12.sp,
                            lineHeight = 17.sp,
                            color = BkHintInk,
                        )

                        if (loading && storage == null) {
                            Spacer(Modifier.height(6.dp))
                            Text("正在读取保存位置…", fontSize = 12.sp, color = BkPathInk)
                        }
                        if (defaultDir.isNotBlank()) {
                            Spacer(Modifier.height(6.dp))
                            HintLine("📍 保存位置：", defaultDir)
                        }
                        if (disk != null) {
                            val free = disk.num("free_bytes") ?: 0.0
                            val total = disk.num("total_bytes") ?: 0.0
                            val pct = disk.num("used_pct") ?: 0.0
                            val tight = pct >= 90
                            Spacer(Modifier.height(6.dp))
                            if (tight) {
                                // 网页端 `.backup-stale-hint`：左侧 3px 橙条 + 淡黄底，让「快满了」不像普通提示
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = BkWarnBg,
                                    border = BorderStroke(1.dp, BkWarnBorder),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                                        Text(
                                            "💽 磁盘：可用 ${fmtBytes(free)} / 共 ${fmtBytes(total)}（已用 ${trimNum(pct)}%）",
                                            fontSize = 12.sp,
                                            color = BkPathInk,
                                        )
                                        Text(
                                            "⚠️ 空间紧张：单份备份约 300–400 MB，建议到文件管理器里删掉较早的备份再继续",
                                            fontSize = 12.sp,
                                            color = BkWarnInk,
                                        )
                                    }
                                }
                            } else {
                                Text(
                                    "💽 磁盘：可用 ${fmtBytes(free)} / 共 ${fmtBytes(total)}（已用 ${trimNum(pct)}%）",
                                    fontSize = 12.sp,
                                    color = BkPathInk,
                                )
                            }
                        }

                        // 「最近一份」= 网页端「将恢复到」那条 hint 的同一份数据（data[0]）。
                        // 手机端不提供整库覆盖，所以这里只报「最新备份是哪一份」，不做恢复按钮。
                        Spacer(Modifier.height(6.dp))
                        val latest = backups?.objects()?.firstOrNull()
                        if (latest != null) {
                            val snap = latest.str("snapshot_at") ?: latest.str("created_at")
                            val rows = latest.intOrNull("rows")
                            val size = latest.num("size")
                            val text = buildString {
                                append(latest.str("name") ?: "（未命名备份）")
                                append("（")
                                append(fmtBackupTime(snap))
                                if (rows != null) append("，$rows 条记录")
                                if (size != null && size > 0) append("，${fmtBytes(size)}")
                                append("）")
                            }
                            HintLine("🕒 最近一份：", text)
                            val ageDays = backupAgeDays(snap)
                            if (ageDays >= 7) {
                                Spacer(Modifier.height(4.dp))
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = BkWarnBg,
                                    border = BorderStroke(1.dp, BkWarnBorder),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        "⚠️ 这是 $ageDays 天前的快照，之后这段时间的新记录不在里面",
                                        fontSize = 12.sp,
                                        color = BkWarnInk,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                                    )
                                }
                            }
                        } else if (!loading) {
                            HintLine("🕒 最近一份：", if (backups == null) "读取备份列表失败" else "还没有备份")
                        }
                    }
                }

                Row(
                    Modifier.fillMaxWidth().padding(top = 12.dp),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (backingUp) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                        Text("正在备份…", fontSize = 12.sp, color = BkPathInk)
                        Spacer(Modifier.width(12.dp))
                    }
                    Button(
                        onClick = {
                            if (backingUp) return@Button
                            backingUp = true
                            result = null
                            scope.launch {
                                val r = withContext(Dispatchers.IO) { runCatching { app.api.createBackup() } }
                                backingUp = false
                                r.fold(
                                    onSuccess = { d ->
                                        val dir = d.str("dir") ?: "未知路径"
                                        val rows = d.intOrNull("total_rows") ?: 0
                                        val files = d.optJSONObject("files")?.intOrNull("total") ?: 0
                                        // 与网页端 handleBackup 的成功句逐字相同
                                        result = true to (
                                            "备份完成！共 $rows 条记录，$files 个文件。备份位置：$dir，" +
                                                "请手动复制该备份文件到安全位置保存。"
                                            )
                                        reloadKey++   // 刚建的这份马上变成「最近一份」
                                    },
                                    onFailure = { e ->
                                        result = false to ("备份失败：" + (e.message ?: "未知原因"))
                                    },
                                )
                                // 失败不再额外弹 Toast：上面那块淡红结果条已经是同一句话，
                                // 弹一遍会和底栏叠在一起，反而看不清（网页端是 message.error 的那一套）。
                            }
                        },
                        enabled = !backingUp,
                        shape = RoundedCornerShape(8.dp),
                    ) { Text("立即备份") }
                }
            }
        }

        result?.let { (ok, msg) ->
            Spacer(Modifier.height(10.dp))
            ResultBlock(ok, msg)
        }

        loadError?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, fontSize = 12.sp, color = androidx.compose.material3.MaterialTheme.colorScheme.error)
        }

        Spacer(Modifier.height(10.dp))
        Text(
            "备份写到 NAS 上的「保存位置」里，不动当前数据；手机只是替你按下网页端那个按钮。",
            fontSize = 12.sp,
            color = BkHintInk,
        )

        // 网页端 `backup-simple` 这一列的第三张卡（SettingsView.vue 213–388 行）：
        // 「立即备份」写到默认落点，这张卡把同一份备份另存到用户自选的目录。
        Spacer(Modifier.height(12.dp))
        ExportBackupCard(app, storage) { reloadKey++ }
    }
}

/**
 * 「导出备份到指定位置」（网页端 SettingsView.vue 213–388 行的 `export-card`）。
 *
 * 为什么这张卡值得上手机：安卓的定位就是「在手机上记录、同步回 NAS」，
 * 而「立即备份」只能写进默认落点；想把备份另外存到移动硬盘 / 另一块卷 / 网盘挂载点，
 * 以前只能开网页端。这里把网页端**同一个接口**（`POST /backup { dir }`）搬过来，
 * 并用 `/browse-dir` + `/trust-dir` + `/permission-status` 让用户在手机上就能选到目录。
 *
 * 与网页端逐条对齐：
 *   ① 文案、按钮名（选择目录/收起/清除/检查并使用/刷新授权目录/上一级/用这个目录/导出备份）同一套；
 *   ② 结果句与网页端 `handleExportBackup` 一致（`导出完成！共 N 条记录、M 个文件。位置：…`）；
 *   ③ 手填路径交给 `/trust-dir` 做**真实写入测试**（写得进去才认），客户端不自己判权限；
 *   ④ 目录列表只认服务端回的 `canRW`：只读目录不给点「用这个目录」，也不给它发起导出。
 *
 * 与网页端的有意偏差（手机没有鼠标）：
 *   · 网页端是「单击选中 · 双击进入」；手机上一行只有一个动作 —— 点一下**进入**该目录，
 *     再按底部「用这个目录」确认。否则「选中」在触屏上没有任何可见反馈，用户会以为点坏了。
 *   · 网页端的「排查区」（`diag`，只有管理员能拿到）不上手机：设备令牌的 `is_admin` 恒为 false，
 *     服务端本来就把 diag 裁成 null。
 */
@Composable
private fun ExportBackupCard(app: AppContainer, storage: JSONObject?, onChanged: () -> Unit) {
    val scope = rememberCoroutineScope()

    var exportDir by remember { mutableStateOf("") }
    var showBrowser by remember { mutableStateOf(false) }
    var roots by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    /** 目录内部路径 → 语义化展示名（`/permission-status` 的 `semantic`，取不到就退回真实路径） */
    var semantic by remember { mutableStateOf(mapOf<String, String>()) }
    var rootsLoaded by remember { mutableStateOf(false) }
    var currentPath by remember { mutableStateOf("") }
    var currentCanRW by remember { mutableStateOf<Boolean?>(null) }
    var items by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var dirLoading by remember { mutableStateOf(false) }
    var manualDir by remember { mutableStateOf("") }
    var checking by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var exporting by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var tip by remember { mutableStateOf<String?>(null) }
    /** `tip` 是成功还是失败：`/trust-dir` 通了是「已选为导出位置」（绿），被拒是服务端原话（红） */
    var tipOk by remember { mutableStateOf(false) }

    val authorizedCount = storage?.optJSONArray("authorized_dirs")?.length() ?: 0

    suspend fun loadDir(path: String) {
        dirLoading = true
        // 🔴 必须切到 IO：`LaunchedEffect` 跑在主线程，Compose 里直接发 HttpURLConnection 会抛
        //    NetworkOnMainThreadException（它的 message 是 null，被 ApiClient 包成「网络请求失败」，
        //    看上去像服务端不通，其实一条请求都没发出去 —— 第 59 轮实拍就是这个坑）。
        val res = withContext(Dispatchers.IO) { runCatching { app.api.browseDir(path) } }.getOrNull()
        dirLoading = false
        if (res == null) {
            items = emptyList()
            currentCanRW = null
            tip = "读取目录失败，请检查手机和 NAS 的连接"; tipOk = false
            return
        }
        currentPath = res.str("current") ?: path
        currentCanRW = res.optBoolean("canRW", true)
        items = objList(res.optJSONArray("items"))
        tip = null
    }

    suspend fun loadRoots(force: Boolean) {
        // 两条各自容错：`/permission-status` 在大 NAS 上最坏要 8 秒（服务端自己限了预算），
        // 拿不到不该让「推荐位置」整块空着 —— 与网页端 loadStorageInfo + refreshAuthDirs 同构。
        // 🔴 一定切 IO：LaunchedEffect 在主线程，直接发请求会 NetworkOnMainThreadException（见 loadDir 注释）。
        val rootRes = withContext(Dispatchers.IO) { runCatching { app.api.browseDir(null) } }.getOrNull()
        val perm = withContext(Dispatchers.IO) { runCatching { app.api.permissionStatus(force) } }.getOrNull()
        val merged = LinkedHashMap<String, JSONObject>()
        objList(rootRes?.optJSONArray("roots")).forEach { r -> r.str("path")?.let { merged[it] = r } }
        val sem = HashMap<String, String>()
        objList(perm?.optJSONArray("items")).forEach { it ->
            val p = it.str("path") ?: return@forEach
            it.str("semantic")?.takeIf { s -> s.isNotBlank() }?.let { s -> sem[p] = s }
            // 授权目录若是在应用启动之后才加的，browse-dir 的 roots 里没有它（环境变量没赶上）
            if (merged.containsKey(p)) return@forEach
            if (it.optBoolean("exists", false)) {
                val canRW = it.optBoolean("app_can_write", true) && it.optBoolean("user_can_write", true)
                merged[p] = JSONObject().apply {
                    put("name", it.str("name") ?: p)
                    put("path", p)
                    put("canRW", canRW)
                    put("type", "accessible")
                    put("semantic", sem[p] ?: "")
                }
            }
        }
        val sharePath = perm?.str("share_dir").orEmpty()
        val shareSemantic = perm?.str("share_semantic").orEmpty()
        if (sharePath.isNotBlank() && shareSemantic.isNotBlank()) sem[sharePath] = shareSemantic
        semantic = sem
        roots = merged.values.toList()
        rootsLoaded = true
    }

    fun openBrowser() {
        if (showBrowser) {
            showBrowser = false
            return
        }
        showBrowser = true
    }

    // 目录浏览器的加载放在 LaunchedEffect 里（而不是 onClick 里 launch）：
    // `showBrowser` / `navPath` 一变就重新拉，Compose 自己保证「退出组合就取消」，
    // 比在点击回调里手动 launch 更好推理；`navPath` 用递增 key 兜住「同一目录重复点」。
    var navPath by remember { mutableStateOf<String?>(null) }
    var navSeq by remember { mutableStateOf(0) }

    LaunchedEffect(showBrowser, navSeq) {
        if (!showBrowser) return@LaunchedEffect
        if (!rootsLoaded) loadRoots(false)
        val p = navPath ?: exportDir.takeIf { it.isNotBlank() }
        p?.let { loadDir(it) }
    }

    fun goDir(path: String) {
        navPath = path
        navSeq++
    }

    fun applyManual() {
        val p = manualDir.trim()
        if (p.isBlank() || checking) return
        checking = true
        tip = null
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { app.api.trustDir(p) } }
            checking = false
            r.fold(
                onSuccess = { d ->
                    exportDir = d.str("dir") ?: p
                    manualDir = ""
                    result = null
                    tip = "目录可写，已选为导出位置"; tipOk = true
                    rootsLoaded = false
                    onChanged()
                },
                onFailure = { e -> tip = e.message ?: "该目录不可用"; tipOk = false },
            )
        }
    }

    fun startExport() {
        if (exportDir.isBlank() || exporting) return
        exporting = true
        result = null
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { app.api.createBackup(exportDir) } }
            exporting = false
            r.fold(
                onSuccess = { d ->
                    val where = d.str("dir") ?: exportDir
                    val rows = d.intOrNull("total_rows") ?: 0
                    val files = d.optJSONObject("files")?.intOrNull("total") ?: 0
                    // 与网页端 handleExportBackup 的成功句逐字相同
                    result = true to "导出完成！共 $rows 条记录、$files 个文件。位置：$where"
                    onChanged()   // 水位 / 备份列表跟着变（网页端同样 loadStorageInfo()）
                },
                onFailure = { e -> result = false to (e.message ?: "导出失败") },
            )
        }
    }

    Surface(
        shape = RoundedCornerShape(10.dp),
        color = BkCardBg,
        border = BorderStroke(1.dp, BkCardBorder),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
            Row(Modifier.fillMaxWidth()) {
                Text("📤", fontSize = 28.sp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text("导出备份到指定位置", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = BkTitleInk)
                    Spacer(Modifier.height(2.dp))
                    Text(
                        "把完整备份（数据库 + 照片 + 检查报告）另存到你指定的目录，方便同步到别的硬盘或网盘。",
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        color = BkHintInk,
                    )

                    // ---- 导出到：路径 + 选择目录 / 清除 ----
                    // 手机上「导出到：+ 长路径 + 两个按钮」一行摆不下（首版实拍把 D:\… 折成 4 行、
                    // 还把「收起/清除」挤到路径中间）。这里改成网页端 `.db-path` 那种做法：
                    // 一行「导出到：+ 已选/尚未选择」，完整路径单独放在等宽底纹块里（最多 3 行），
                    // 按钮另起一行靠右。
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        Text("导出到：", fontSize = 12.sp, color = BkPathInk)
                        Text(
                            if (exportDir.isBlank()) "尚未选择" else "已选（见下方路径）",
                            fontSize = 12.sp,
                            lineHeight = 17.sp,
                            color = if (exportDir.isBlank()) BkHintInk else BkTitleInk,
                            modifier = Modifier.weight(1f),
                        )
                    }
                    if (exportDir.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Surface(shape = RoundedCornerShape(6.dp), color = BkCodeBg, modifier = Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                                Text(
                                    exportDir,
                                    fontSize = 11.5.sp,
                                    lineHeight = 16.sp,
                                    maxLines = 3,
                                    overflow = TextOverflow.Ellipsis,
                                    color = BkPathInk,
                                )
                            }
                        }
                    }
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.End) {
                        BkSmallButton(if (showBrowser) "收起" else "选择目录") { openBrowser() }
                        if (exportDir.isNotBlank()) {
                            Spacer(Modifier.width(6.dp))
                            BkSmallButton("清除") {
                                exportDir = ""
                                result = null
                                tip = null
                            }
                        }
                    }

                    // ---- 或直接填路径：交给 /trust-dir 真写测试 ----
                    Spacer(Modifier.height(8.dp))
                    Text("或直接填路径：", fontSize = 12.sp, color = BkPathInk)
                    Spacer(Modifier.height(4.dp))
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        OutlinedTextField(
                            value = manualDir,
                            onValueChange = { manualDir = it },
                            singleLine = true,
                            // 与网页端 placeholder 同一句；服务端回「不存在 / 不是目录 / 无写权限」时原样提示
                            placeholder = { Text("/vol1/1000/备份", fontSize = 12.sp, color = BkHintInk) },
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 12.sp),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.weight(1f),
                        )
                        Spacer(Modifier.width(8.dp))
                        BkSmallButton(
                            label = if (checking) "检查中…" else "检查并使用",
                            enabled = manualDir.isNotBlank() && !checking,
                        ) { applyManual() }
                    }

                    // ---- 授权目录引导（与网页端 export-guide 同义） ----
                    // 网页端这句后面直接跟一个按钮；手机上整行太挤会把「到飞牛应用中心…」折成
                    // 一条 6 个字宽的竖排（第一版实拍就是这样），所以文案整段占满一行，
                    // 刷新按钮另起一行靠右 —— 与 `.export-guide` 的「文字 + 按钮」同序，只是折行更自然。
                    Spacer(Modifier.height(8.dp))
                    Text(
                        if (authorizedCount > 0) {
                            "已读到 $authorizedCount 个授权目录。要新增？到「飞牛应用中心 → 孕程记 → 应用设置 → 授权目录」添加文件夹，再点下面的「刷新授权目录」。"
                        } else {
                            "还没有读到授权目录。到「飞牛应用中心 → 孕程记 → 应用设置 → 授权目录」添加一个文件夹（例如存储空间 1 里的「备份」），再点下面的「刷新授权目录」—— 不需要重启应用。"
                        },
                        fontSize = 11.5.sp,
                        lineHeight = 17.sp,
                        color = BkHintInk,
                    )
                    if (authorizedCount == 0) {
                        Text(
                            "实在拿不到也不耽误：上面的「或直接填路径」当场能用。",
                            fontSize = 11.5.sp,
                            lineHeight = 17.sp,
                            color = BkHintInk,
                        )
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        BkSmallButton(if (refreshing) "刷新中…" else "刷新授权目录", enabled = !refreshing) {
                            refreshing = true
                            scope.launch {
                                loadRoots(true)
                                refreshing = false
                                onChanged()   // 与网页端 refreshAuthDirs 后 loadStorageInfo 同效果：授权数跟着变
                            }
                        }
                    }

                    tip?.let {
                        Spacer(Modifier.height(6.dp))
                        // `/trust-dir` 真写通过是成功态（绿）；被拒时是服务端原话（橙，引导用户改路径）
                        Text(
                            it,
                            fontSize = 12.sp,
                            lineHeight = 17.sp,
                            color = if (tipOk) BkOkInk else BkWarnInk,
                        )
                    }

                    // ---- 目录浏览器（网页端 dir-browser-inline） ----
                    if (showBrowser) {
                        Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
                            if (roots.isNotEmpty()) {
                                Text("推荐位置", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = BkPathInk)
                                Spacer(Modifier.height(4.dp))
                                roots.take(8).forEach { r ->
                                    val path = r.str("path").orEmpty()
                                    val canRW = r.optBoolean("canRW", true)
                                    val label = r.str("name") ?: path
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable(enabled = canRW && path.isNotBlank()) {
                                                exportDir = path
                                                goDir(path)
                                            }
                                            .padding(vertical = 7.dp),
                                    ) {
                                        Icon(
                                            if (canRW) Icons.Outlined.Folder else Icons.Outlined.Lock,
                                            contentDescription = null,
                                            modifier = Modifier.size(16.dp),
                                            tint = if (canRW) BkPathInk else BkHintInk,
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Column(Modifier.weight(1f)) {
                                            Text(
                                                label,
                                                fontSize = 12.5.sp,
                                                color = if (canRW) BkTitleInk else BkHintInk,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            Text(
                                                (semantic[path] ?: r.str("semantic") ?: path) + if (canRW) "" else "（只读）",
                                                fontSize = 11.sp,
                                                color = BkHintInk,
                                                maxLines = 2,
                                            )
                                        }
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                            }

                            // 当前浏览路径 + 可写标记（网页端 .db-path / .db-path-tag）
                            Surface(shape = RoundedCornerShape(6.dp), color = BkCodeBg, modifier = Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                                    Text(
                                        currentPath.ifBlank { "（点上面的推荐位置或下面任意文件夹进入）" },
                                        fontSize = 11.5.sp,
                                        lineHeight = 16.sp,
                                        color = BkPathInk,
                                    )
                                    if (currentCanRW != null) {
                                        Text(
                                            if (currentCanRW == true) "可写" else "只读，无法导出到这里",
                                            fontSize = 11.sp,
                                            color = if (currentCanRW == true) BkOkInk else BkErrInk,
                                        )
                                    }
                                }
                            }

                            Spacer(Modifier.height(4.dp))
                            when {
                                dirLoading -> Text("加载中…", fontSize = 12.sp, color = BkHintInk, modifier = Modifier.padding(vertical = 6.dp))
                                items.isEmpty() -> Text("该目录下没有子文件夹", fontSize = 12.sp, color = BkHintInk, modifier = Modifier.padding(vertical = 6.dp))
                                else -> items.forEach { it ->
                                    val path = it.str("path").orEmpty()
                                    val canRW = it.optBoolean("canRW", true)
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable(enabled = path.isNotBlank()) {
                                                exportDir = path
                                                goDir(path)
                                            }
                                            .padding(vertical = 7.dp),
                                    ) {
                                        Icon(
                                            if (canRW) Icons.Outlined.Folder else Icons.Outlined.Lock,
                                            contentDescription = null,
                                            modifier = Modifier.size(16.dp),
                                            tint = if (canRW) BkPathInk else BkHintInk,
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Text(
                                            it.str("name") ?: path,
                                            fontSize = 12.5.sp,
                                            color = if (canRW) BkTitleInk else BkHintInk,
                                        )
                                    }
                                }
                            }

                            // 上一级 / 用这个目录 各占一头，操作说明放它们下面一行：
                            // 三个东西挤一行时那句 22 字说明会被压成两行、把按钮顶歪（第 59 轮实拍）。
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                                BkSmallButton("上一级", enabled = parentOf(currentPath) != null) {
                                    parentOf(currentPath)?.let { p ->
                                        exportDir = p
                                        goDir(p)
                                    }
                                }
                                Spacer(Modifier.weight(1f))
                                BkSmallButton("用这个目录", enabled = currentPath.isNotBlank() && currentCanRW != false) {
                                    exportDir = currentPath
                                    showBrowser = false
                                    tip = null
                                }
                            }
                            Text(
                                "点一下进入该目录，再按「用这个目录」确认",
                                fontSize = 11.sp,
                                color = BkHintInk,
                                modifier = Modifier.padding(top = 4.dp),
                            )
                        }
                    }

                    // ---- 导出动作 ----
                    Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                        if (exporting) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            Spacer(Modifier.width(8.dp))
                            Text("正在导出…", fontSize = 12.sp, color = BkPathInk)
                            Spacer(Modifier.width(12.dp))
                        }
                        Button(
                            onClick = { startExport() },
                            // 网页端 `:disabled="!exportDir"`；只读目录也挡住（服务端会回 1003，但没必要让用户白等）
                            enabled = exportDir.isNotBlank() && !exporting && currentCanRW != false,
                            shape = RoundedCornerShape(8.dp),
                        ) { Text("📤 导出备份") }
                    }
                }
            }

            result?.let { (ok, msg) ->
                Spacer(Modifier.height(10.dp))
                ResultBlock(ok, msg)
            }
        }
    }
}

/** 小号描边按钮（网页端 `.db-nav-btn` 那一档：12px 字、灰描边、白底） */
@Composable
private fun BkSmallButton(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(6.dp),
        colors = ButtonDefaults.outlinedButtonColors(
            contentColor = BkPathInk,
            disabledContentColor = BkHintInk.copy(alpha = 0.6f),
        ),
        border = BorderStroke(1.dp, BkCardBorder),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 4.dp),
    ) {
        Text(label, fontSize = 12.sp, maxLines = 1, color = if (enabled) BkPathInk else BkHintInk)
    }
}

/** JSONArray → List<JSONObject>；`optJSONObject` 对非对象元素回 null，直接跳过 */
private fun objList(a: JSONArray?): List<JSONObject> =
    if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optJSONObject(it) }

/**
 * 「上一级」：NAS 是 POSIX 路径，但本机开发环境是 Windows（`D:\…`），两种分隔符都要认。
 * 到了根（`/`、`D:\`）或空串就回 null —— 按钮据此变灰，不会把用户带到 `/` 之外的系统目录。
 */
private fun parentOf(path: String): String? {
    val p = path.trimEnd('/', '\\')
    if (p.isBlank()) return null
    val sep = if (p.contains('\\')) '\\' else '/'
    val idx = p.lastIndexOf(sep)
    if (idx < 0) return null
    val parent = p.substring(0, idx)
    // `D:\a` 的上一级是 `D:\`；`/vol1` 的上一级是 `/`
    return when {
        parent.isBlank() -> if (sep == '\\') p.substring(0, idx + 1) else "/"
        parent.length == 2 && parent[1] == ':' -> parent + if (sep == '\\') "\\" else "/"
        else -> parent
    }
}

/**
 * 「数据导出」段（网页端 SettingsView.vue 392–414 行）。
 *
 * 四个按钮与网页端同名同序：健康记录 CSV / 日记 PDF / 纪念册 / 相册按孕周分册。
 * 两句与网页端**必须一致**的护栏：
 *   ① 先 `?check=1` 预检：0 条就直接给「还没有…」的提示，不要把 1001 的 JSON 存成假 CSV；
 *   ② 纪念册预检回 `over_limit` 时要拦 —— 后端此时仍是 code 0，只有真下载才回 1001，
 *      不拦的话用户会拿到一个装着错误提示的 .pdf（网页端注释里写明了这个坑）。
 */
@Composable
fun ExportSection(app: AppContainer, pregnancyId: String?) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<String?>(null) }
    var progress by remember { mutableStateOf("") }
    var result by remember { mutableStateOf<Pair<Boolean, String>?>(null) }

    fun startExport(ex: SettingsExport) {
        if (busy != null) return
        val pid = pregnancyId
        if (pid.isNullOrBlank()) {
            result = false to "请先创建孕期档案"
            return
        }
        busy = ex.key
        progress = "预检中…"
        result = null
        scope.launch {
            val pre = withContext(Dispatchers.IO) { runCatching { app.api.exportPrecheck(ex.endpoint, pid) } }
            val data = pre.getOrNull()
            if (data == null) {
                busy = null
                result = false to (ex.label + "失败：" + (pre.exceptionOrNull()?.message ?: "未知原因"))
                return@launch
            }
            val count = data.optInt("count", 0)
            if (count <= 0) {
                busy = null
                result = false to ex.emptyTip
                return@launch
            }
            if (data.optBoolean("over_limit")) {
                val mb = data.intOrNull("est_peak_mb")
                busy = null
                result = false to (
                    "照片太多，一次生成预计占用约 ${mb ?: "较多"}MB 内存，可能拖垮 NAS。" +
                        "请分批导出（每次约 80 张以内，可用孕期周数筛选）"
                    )
                return@launch
            }
            progress = "下载中…"
            val dir = File(ctx.cacheDir, "settings-exports").apply { if (!exists()) mkdirs() }
            val tmp = File(dir, "export_${ex.endpoint}.${ex.ext}")
            runCatching { tmp.delete() }
            var serverName: String? = null
            val dl = withContext(Dispatchers.IO) {
                runCatching {
                    app.api.exportDownload(
                        ex.endpoint, pid, tmp,
                        onProgress = { read, total ->
                            progress = if (total > 0) "下载中 ${read * 100 / total}%"
                            else "下载中 ${fmtBytes(read.toDouble())}"
                        },
                        onFileName = { serverName = it },
                    )
                }
            }
            busy = null
            dl.onSuccess {
                // 文件名优先用服务端 `Content-Disposition` 里的中文名（带 NAS 那天的日期）
                val name = serverName ?: ("孕程记_${ex.short}_" + Dates.todayStr() + "." + ex.ext)
                val saved = withContext(Dispatchers.IO) {
                    runCatching {
                        val where = saveToDownloads(ctx, tmp, name, ex.mime)
                        tmp.delete()
                        where
                    }
                }
                saved.fold(
                    onSuccess = { where -> result = true to "已保存到「$where」（$count${ex.unit}）" },
                    onFailure = { e -> result = false to ("保存到「下载」失败：" + (e.message ?: "未知原因")) },
                )
            }.onFailure {
                runCatching { tmp.delete() }
                result = false to (ex.label + "失败：" + (it.message ?: "未知原因"))
            }
        }
    }

    SectionCard(title = "数据导出") {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            ExportButton(app, EXPORTS[0], busy, progress, Modifier.weight(1f)) { startExport(it) }
            ExportButton(app, EXPORTS[1], busy, progress, Modifier.weight(1f)) { startExport(it) }
        }
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            ExportButton(app, EXPORTS[2], busy, progress, Modifier.weight(1f)) { startExport(it) }
            ExportButton(app, EXPORTS[3], busy, progress, Modifier.weight(1f)) { startExport(it) }
        }

        result?.let { (ok, msg) ->
            Spacer(Modifier.height(10.dp))
            ResultBlock(ok, msg)
        }

        Spacer(Modifier.height(10.dp))
        Text(
            "CSV 包含所有健康指标数据，可用 Excel 打开；日记和相册导出为 PDF 文件。",
            fontSize = 12.sp,
            lineHeight = 17.sp,
            color = BkHintInk,
        )
        Text(
            "「相册按孕周分册」按每个孕周各出一本 PDF、每 4 孕周一个文件夹打成一个 ZIP，照片多时会逐本生成。",
            fontSize = 12.sp,
            lineHeight = 17.sp,
            color = BkHintInk,
        )
        // 网页端这句是「点一下交给浏览器下载」；手机端没有浏览器下载列表，落到系统「下载」目录，
        // 所以这句按真实落点写（主动偏差，见 README）。
        Text(
            "导出文件会存到手机的「下载/孕程记」，可在「文件」应用里找到。",
            fontSize = 12.sp,
            lineHeight = 17.sp,
            color = BkHintInk,
        )
    }
}

@Composable
private fun ExportButton(
    app: AppContainer,
    ex: SettingsExport,
    busy: String?,
    progress: String,
    modifier: Modifier,
    onClick: (SettingsExport) -> Unit,
) {
    val label = if (busy == ex.key) progress else ex.label
    val content: @Composable () -> Unit = {
        Icon(ex.icon, contentDescription = null, modifier = Modifier.size(15.dp))
        Spacer(Modifier.width(6.dp))
        Text(label, fontSize = 12.sp, maxLines = 1)
    }
    // 与网页端按钮配色一致：primary / info / default / default
    when (ex.tone) {
        "primary" -> Button(
            onClick = { onClick(ex) },
            enabled = busy == null && app.prefs.isPaired,
            modifier = modifier,
            shape = RoundedCornerShape(8.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 8.dp),
        ) { content() }

        "info" -> Button(
            onClick = { onClick(ex) },
            enabled = busy == null && app.prefs.isPaired,
            modifier = modifier,
            shape = RoundedCornerShape(8.dp),
            colors = ButtonDefaults.buttonColors(containerColor = InfoBtnBlue),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 8.dp),
        ) { content() }

        else -> OutlinedButton(
            onClick = { onClick(ex) },
            enabled = busy == null && app.prefs.isPaired,
            modifier = modifier,
            shape = RoundedCornerShape(8.dp),
            // 网页端「生成纪念册 / 相册按孕周分册」是 n-button 的 default：灰描边 + 深色字。
            // 不显式给色的话会继承 MaterialTheme 主色（粉），四个按钮看起来像两个 primary。
            colors = ButtonDefaults.outlinedButtonColors(
                contentColor = Pj.c(0xFF333333),
                disabledContentColor = Pj.c(0xFF333333).copy(alpha = 0.4f),
            ),
            border = BorderStroke(1.dp, Pj.c(0xFFD9D9D9)),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 8.dp),
        ) { content() }
    }
}

/** 一条导出定义。endpoint / 空态文案 / 后缀与网页端 `handleExportXxx` 逐字对应。 */
private class SettingsExport(
    val key: String,
    val endpoint: String,
    val label: String,
    val short: String,
    val ext: String,
    val mime: String,
    val emptyTip: String,
    /** 预检 `count` 的口径：csv 是记录条数、diary 是日记篇数、两个相册导出都是照片张数 */
    val unit: String,
    val tone: String,
    val icon: ImageVector,
)

private val EXPORTS = listOf(
    SettingsExport(
        key = "csv", endpoint = "csv", label = "导出健康记录 CSV", short = "健康记录",
        ext = "csv", mime = "text/csv", emptyTip = "还没有健康记录，先去记录几笔再导出",
        unit = "条记录", tone = "primary", icon = Icons.Outlined.ContentPaste,
    ),
    SettingsExport(
        key = "diary", endpoint = "diary-pdf", label = "导出日记 PDF", short = "日记",
        ext = "pdf", mime = "application/pdf", emptyTip = "还没有写日记，先记几篇再导出",
        unit = "篇日记", tone = "info", icon = Icons.Outlined.Book,
    ),
    SettingsExport(
        key = "album", endpoint = "album-pdf", label = "生成纪念册", short = "纪念册",
        ext = "pdf", mime = "application/pdf", emptyTip = "相册里还没有照片，先上传几张再生成",
        unit = "张照片", tone = "plain", icon = Icons.Outlined.Image,
    ),
    SettingsExport(
        key = "weekly", endpoint = "album-weekly-zip", label = "相册按孕周分册", short = "相册分册",
        ext = "zip", mime = "application/zip", emptyTip = "相册里还没有照片，先上传几张再生成",
        unit = "张照片", tone = "plain", icon = Icons.Outlined.Collections,
    ),
)

/** 网页端 `.backup-result`：成功淡绿 / 失败淡红，8px 圆角、13px 字 */
@Composable
private fun ResultBlock(ok: Boolean, message: String) {
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = if (ok) BkOkBg else BkErrBg,
        border = BorderStroke(1.dp, if (ok) BkOkBorder else BkErrBorder),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            message,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            color = if (ok) BkOkInk else BkErrInk,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
        )
    }
}

/** 网页端 `.backup-path-hint`：label 常色 + 值带浅灰 `<code>` 底。
 *  手机上路径比较长（NAS 上形如 `…/backups`），所以 label 单独一行、值另起一行整段折 ——
 *  与网页端一致地「不截断」，只是不在同一行挤。 */
@Composable
private fun HintLine(label: String, value: String) {
    Column(Modifier.fillMaxWidth()) {
        Text(label, fontSize = 12.sp, color = BkPathInk)
        Spacer(Modifier.height(2.dp))
        Surface(shape = RoundedCornerShape(4.dp), color = BkCodeBg) {
            Text(
                value,
                fontSize = 11.5.sp,
                color = BkPathInk,
                modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp),
            )
        }
    }
}

// ---------------- 与网页端同一套格式化 ----------------

/** fmtBytes（1024 进制，GB 两位小数、MB/KB 整数，与网页端 fmtBytes 逐位一致） */
internal fun fmtBytes(n: Double): String {
    if (n <= 0) return ""
    val gb = 1024.0 * 1024 * 1024
    val mb = 1024.0 * 1024
    val kb = 1024.0
    return when {
        n >= gb -> String.format("%.2f GB", n / gb)
        n >= mb -> String.format("%.0f MB", n / mb)
        n >= kb -> String.format("%.0f KB", n / kb)
        else -> "${n.toInt()} B"
    }
}

/** used_pct 是 12.3 这种一位小数，整数时不要显示成「12.0%」 */
private fun trimNum(d: Double): String =
    if (d % 1.0 == 0.0) d.toInt().toString() else String.format("%.1f", d)

/** 快照时间：服务端给 UTC ISO，按手机本地时区显示 `YYYY-MM-DD HH:mm`（网页端 fmtBackupTime） */
internal fun fmtBackupTime(iso: String?): String {
    if (iso.isNullOrBlank()) return "时间未知"
    return runCatching {
        Instant.parse(iso).atZone(ZoneId.systemDefault())
            .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
    }.getOrDefault(iso!!)
}

/** 距今多少天（网页端 latestBackupAgeDays，≥7 天按「旧快照」显眼提示） */
internal fun backupAgeDays(iso: String?): Long {
    if (iso.isNullOrBlank()) return 0
    return runCatching {
        val at = Instant.parse(iso)
        val days = ChronoUnit.DAYS.between(at, Instant.now())
        if (days < 0) 0 else days
    }.getOrDefault(0)
}
