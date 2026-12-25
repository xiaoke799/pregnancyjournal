package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.ConflictRow
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.flag
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.data.strings
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.Endpoints
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import com.xiaoke799.pregnancyjournal.ui.theme.PjThemeMode

@Composable
fun MeScreen(app: AppContainer, onUnpaired: () -> Unit) {
    val status by app.sync.status.collectAsStateWithLifecycle()
    val version by app.store.changes.collectAsStateWithLifecycle()
    val conflicts = remember(version) { app.repo.conflicts() }
    val pregRows = remember(version) { app.repo.pregnancies() }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var confirmUnpair by remember { mutableStateOf(false) }
    var checking by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { app.sync.refreshConflictsAsync() }

    // 「N 秒后自动重试」这句要自己走字，否则它一直停在排上的那一刻
    var retryTick by remember { mutableStateOf(0L) }
    LaunchedEffect(status.retryAt) {
        retryTick = System.currentTimeMillis()
        while (status.retryAt != null) {
            kotlinx.coroutines.delay(1000)
            retryTick = System.currentTimeMillis()
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column {
                Text("设置", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                Text(
                    "数据只在你的 NAS 上，不上云、不需要账号",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        item { AppearanceCard(app) }

        item { PregnancyCard(app, version, pregRows) }

        if (pregRows.size > 1) {
            item { PregnancySwitchCard(app, pregRows) }
        }

        // 网页端 SettingsView 的分区顺序：孕期管理 → 孕期切换 → 数据备份与恢复 → 数据导出 → 手机客户端。
        // App 里「手机客户端」对应下面的同步 / 组网 / 连接卡，所以这两段插在它们之前。
        item { BackupSection(app) }
        item {
            ExportSection(
                app,
                pregnancyId = (pregRows.firstOrNull { it.data.flag("is_active") } ?: pregRows.firstOrNull())?.id,
            )
        }

        item {
            SectionCard(title = "同步") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        if (status.lastError == null) Icons.Outlined.CloudDone else Icons.Outlined.Warning,
                        contentDescription = null,
                        tint = if (status.lastError == null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            when {
                                status.running -> "正在同步…"
                                status.retryAt != null -> "网络还没通，正在自动重试"
                                status.lastError != null -> "同步失败"
                                status.lastSyncAt != null -> "上次同步 " + timeText(status.lastSyncAt!!)
                                else -> "还没有同步过"
                            },
                            style = MaterialTheme.typography.bodyLarge,
                            fontWeight = FontWeight.Medium,
                        )
                        status.lastSummary?.let {
                            if (status.lastError == null) {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        status.lastError?.let {
                            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                        status.retryAt?.let { at ->
                            val left = ((at - retryTick) / 1000).coerceAtLeast(0)
                            Text(
                                "第 ${status.retryAttempt}/${status.retryMax} 次自动重试 · ${left} 秒后开始（无网时三次用完就停，下次进前台再试）",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    if (status.running) {
                        CircularProgressIndicator(Modifier.width(22.dp).height(22.dp), strokeWidth = 2.dp)
                    }
                }

                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    StatTile("待上传", status.pending.toString(), "条", Modifier.weight(1f))
                    StatTile("冲突", status.conflicts.toString(), "条", Modifier.weight(1f))
                    StatTile("失败", status.failed.toString(), "条", Modifier.weight(1f))
                }

                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = { app.sync.syncNow() },
                        enabled = !status.running,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Icon(Icons.Outlined.Sync, contentDescription = null, modifier = Modifier.width(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("立即同步")
                    }
                    OutlinedButton(
                        onClick = {
                            checking = true
                            scope.launch {
                                val r = app.sync.checkServer()
                                checking = false
                                android.widget.Toast.makeText(
                                    ctx,
                                    r.fold(
                                        { d -> "连接正常 · 服务器时间 ${d.str("server_time") ?: "—"}" },
                                        { e -> e.message ?: "连接失败" },
                                    ),
                                    android.widget.Toast.LENGTH_LONG,
                                ).show()
                            }
                        },
                        enabled = !checking,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    ) { Text(if (checking) "检查中…" else "检查连接") }
                }

                if (status.failed > 0) {
                    Spacer(Modifier.height(8.dp))
                    TextButton(onClick = { app.sync.retryFailed() }) {
                        Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.width(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("重试 ${status.failed} 条失败的提交")
                    }
                }

                Spacer(Modifier.height(10.dp))
                Text(
                    "上传走 op 幂等 + 版本比对：重试不会写重，两台设备改同一条不会被静默覆盖。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        item { TailnetCard(app) }

        item { ConnectionCard(app, epoch = status.epoch, onUnpair = { confirmUnpair = true }) }

        // 网页端顺序：… → 手机客户端 → 四个「XX推送」→「推送记录」→ 软件日志 → 关于。
        // 推送这一段（第 45 轮）只读状态 + 测试发送 + 重试；写配置要管理员，手机端做不了，
        // 理由写在 SettingsPush.kt 文件头。
        item { PushSection(app) }

        if (conflicts.isNotEmpty()) {
            item {
                SectionCard(
                    title = "待处理冲突（${conflicts.size}）",
                    subtitle = "两台设备改了同一条，两边都没被覆盖。逐条选一个版本，或到 NAS 网页端处理。",
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        conflicts.forEach { c -> ConflictItem(app, c) }
                    }
                }
            }
        }

        item {
            SectionCard(title = "关于") {
                InfoRow("客户端版本", "0.1.0")
                InfoRow("同步协议", "v1（2026-12-13）")
                Spacer(Modifier.height(8.dp))
                Text(
                    "开源项目「孕程记」的安卓配套客户端：只连你自己的 NAS，没有第三方服务器，" +
                        "不需要注册账号，也不采集任何个人信息。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }

    if (confirmUnpair) {
        AlertDialog(
            onDismissRequest = { confirmUnpair = false },
            title = { Text("断开这台设备？") },
            text = { Text("本机还没上传的记录会在重新配对后继续上传。NAS 上的数据不会被删除。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmUnpair = false
                    app.prefs.clearPairing()
                    onUnpaired()
                }) { Text("断开") }
            },
            dismissButton = {
                TextButton(onClick = { confirmUnpair = false }) { Text("取消") }
            },
        )
    }
}

/**
 * 网页端 SettingsView「外观」的等价物（第 47 轮）。网页端这一段是**第一个分区**，
 * 只有「主题：浅色 / 深色 / 跟随系统」三档和一个提示句，所以这里也放在设置页最上面。
 *
 * 口径：
 *   · 三档键值与网页端 `stores/app.ts` 的 `pj-theme-mode` 完全一致（light / dark / system），
 *     落盘也沿用同一个语义，只是存进本机 prefs（手机端不跟 NAS 同步「我这台要看深色」）；
 *   · 默认「跟随系统」，与网页端没存过值时一致；
 *   · 选完立刻生效：`Pj.mode` 是 Compose 状态，颜色换算层（[Pj.c]）订阅了它，整棵树当场重组。
 */
@Composable
private fun AppearanceCard(app: AppContainer) {
    SectionCard(title = "外观") {
        FormLabel("主题")
        Spacer(Modifier.height(8.dp))
        ChipSelector(
            PjThemeMode.entries.map { it to it.label },
            selected = Pj.mode,
            onSelect = { m ->
                Pj.mode = m
                app.prefs.themeMode = m.key
            },
        )
        Spacer(Modifier.height(8.dp))
        Text(
            "选「跟随系统」时会随手机/电脑的深色偏好自动切换；选择会被记住。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/**
 * 网页端 SettingsView「孕期管理」的等价物。
 *
 * 三点与网页端逐条对齐：
 *   ① 两种设置方式（末次月经推算 / 直接输入预产期）切换时按当前档回填 —— 网页端
 *      `watch(dueDateMode) → loadDateForMode()`；不这么做的话用户会看到标着「预产期」的框里
 *      躺着一个末次月经日期，再点一次保存就把孕周整体挪了 280 天；
 *   ② 校验文案逐字相同：LMP 模式空日期且空昵称 → 「请输入末次月经日期或宝宝昵称」，
 *      直接模式空日期 → 「请输入预产期日期」；
 *   ③ 写的是 `pregnancy` 这张表（同步 upsert 行），与网页端 `PUT /pregnancies/:id` 同一列，
 *      两列日期由 [Repository.savePregnancy] 按 280 天一起派生。
 */
@Composable
private fun PregnancyCard(app: AppContainer, version: Long, rows: List<com.xiaoke799.pregnancyjournal.data.Row>) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val active = rows.firstOrNull { it.data.flag("is_active") } ?: rows.firstOrNull()
    val g = remember(version) { app.repo.gestation() }

    var mode by remember { mutableStateOf("lmp") }
    var date by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var loadedKey by remember { mutableStateOf("?") }
    var dirty by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var savedText by remember { mutableStateOf<String?>(null) }
    var datePick by remember { mutableStateOf(false) }

    // 拉取回来后服务端 updated_at 会变：把框里换成 NAS 上的最新值；
    // 用户正在打字（dirty）就先别动他的输入 —— 后台每小时一次的同步不该吃掉刚敲的字。
    LaunchedEffect(version) {
        val k = (active?.id ?: "-") + "|" + (active?.serverUpdatedAt ?: "-")
        if (k != loadedKey && !dirty) {
            val first = loadedKey == "?"
            loadedKey = k
            val p = active?.data
            val lmp = p?.str("last_period_date")
            val due = p?.str("due_date")
            // 首次进页面才按「有 LMP 就用 LMP 模式」定默认值；之后（保存完 / 拉取回来）
            // 保持用户当前选的模式，只把那个日期换成 NAS 上的 —— 网页端 loadDateForMode 同此。
            if (first) mode = if (lmp != null) "lmp" else "direct"
            date = (if (mode == "lmp") lmp else due).orEmpty()
            name = p?.str("baby_name") ?: ""
        }
    }

    val derivedDue = if (mode == "lmp") Dates.parseDate(date)?.plusDays(280)?.format(Dates.DATE) else null

    SectionCard(title = "孕期管理") {
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(24.dp),
            ) {
                Column {
                    Text("当前预产期", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        active?.data?.str("due_date") ?: "未设置",
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
                if (g.known) {
                    Column {
                        Text("当前孕周", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.height(4.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "${g.weeks}周${g.days}天",
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Spacer(Modifier.width(8.dp))
                            TrimesterTag(g.trimester)
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(16.dp))
        FormLabel("设置方式")
        Spacer(Modifier.height(8.dp))
        ChipSelector(
            listOf("lmp" to "末次月经推算", "direct" to "直接输入预产期"),
            selected = mode,
            onSelect = { m ->
                mode = m
                error = null
                savedText = null
                // 与网页端 loadDateForMode 一致：换模式就从当前档回填对应那个日期
                date = (if (m == "lmp") active?.data?.str("last_period_date") else active?.data?.str("due_date")).orEmpty()
                dirty = date.isNotBlank()
            },
        )

        Spacer(Modifier.height(16.dp))
        FormLabel(if (mode == "lmp") "末次月经日期" else "预产期")
        Spacer(Modifier.height(8.dp))
        DateFieldRow(
            value = date,
            placeholder = if (mode == "lmp") "请选择末次月经日期" else "请选择预产期",
            onClick = {
                datePick = true
            },
        )

        if (mode == "lmp" && !derivedDue.isNullOrBlank()) {
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                FormLabel("推算预产期")
                Spacer(Modifier.weight(1f))
                Text(
                    derivedDue,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }

        Spacer(Modifier.height(16.dp))
        LabeledInput(
            "宝宝昵称",
            name,
            placeholder = "可选，给宝贝起个小名",
            keyboardType = androidx.compose.ui.text.input.KeyboardType.Text,
            onValueChange = {
                name = it
                dirty = true
                error = null
                savedText = null
            },
        )

        error?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
        savedText?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
        }

        Spacer(Modifier.height(16.dp))
        Button(
            onClick = {
                error = null
                savedText = null
                scope.launch {
                    val res = runCatching {
                        app.repo.savePregnancy(mode, date.ifBlank { null }, name.ifBlank { null })
                    }
                    res.fold(
                        onSuccess = {
                            dirty = false
                            savedText = if (active == null) "孕期档案已创建" else "孕期信息已更新"
                        },
                        onFailure = { error = it.message ?: "保存失败，请重试" },
                    )
                }
            },
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
        ) { Text(if (active == null) "创建孕期档案" else "更新孕期信息") }

        Spacer(Modifier.height(8.dp))
        Text(
            "预产期与末次月经在两端是同一列：这里改完会进待上传队列，NAS 与网页端下次拉取即同步；" +
                "改了末次月经，预产期会按 280 天重新推算。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    if (datePick) {
        PjDatePopup(
            value = date,
            onDismiss = { datePick = false },
        ) { picked ->
            date = picked
            dirty = true
            error = null
            savedText = null
            datePick = false
        }
    }
}

/** 网页端 `.pregnancy-item`：当前那条是 2dp 主色描边 + 淡色底，点其它条即切换 */
@Composable
private fun PregnancySwitchCard(app: AppContainer, rows: List<com.xiaoke799.pregnancyjournal.data.Row>) {
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }

    SectionCard(title = "孕期切换") {
        rows.forEach { r ->
            val isActive = r.data.flag("is_active")
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = if (isActive) MaterialTheme.colorScheme.primary.copy(alpha = 0.08f) else MaterialTheme.colorScheme.surface,
                border = BorderStroke(2.dp, if (isActive) MaterialTheme.colorScheme.primary else Color.Transparent),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 6.dp)
                    .clickable(enabled = !isActive) {
                        error = null
                        scope.launch {
                            val res = runCatching { app.repo.switchPregnancy(r.id) }
                            error = res.exceptionOrNull()?.message
                        }
                    },
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        r.data.str("baby_name") ?: "宝宝",
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "预产期：${r.data.str("due_date") ?: "未设置"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    if (isActive) {
                        Surface(shape = RoundedCornerShape(6.dp), color = Pj.c(0xFFE8F7EE)) {
                            Text(
                                "当前",
                                style = MaterialTheme.typography.labelSmall,
                                color = Pj.c(0xFF1B8A4B),
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
            }
        }
        error?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
    }
}

/** n-tag 的三种色（孕早期 warning / 中期 info / 晚期 error），备孕期与预产期后走 default 灰 */
@Composable
private fun TrimesterTag(text: String) {
    val colors = when (text) {
        "孕早期" -> Pj.c(0xFFFFF4E5) to Pj.c(0xFFB26B00)
        "孕中期" -> Pj.c(0xFFE8F3FF) to Pj.c(0xFF1E6FB8)
        "孕晚期" -> Pj.c(0xFFFDECEE) to Pj.c(0xFFC0392B)
        else -> Pj.c(0xFFF1F5F9) to Pj.c(0xFF64748B)
    }
    Surface(shape = RoundedCornerShape(6.dp), color = colors.first) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = colors.second,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun FormLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** 网页端 `input[type=date]`（40px 高、1px 描边、点了弹日历）的等价物 */
@Composable
private fun DateFieldRow(value: String, placeholder: String, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.25f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                if (value.isBlank()) placeholder else value,
                style = MaterialTheme.typography.bodyLarge,
                color = if (value.isBlank()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.weight(1f))
            Text(
                if (value.isBlank()) "选择" else "修改",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

@Composable
private fun ConnectionCard(app: AppContainer, epoch: Int, onUnpair: () -> Unit) {
    val scope = rememberCoroutineScope()
    var preferLan by remember { mutableStateOf(app.prefs.preferLan) }
    var editing by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var testResult by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }

    // prefs 不是可观察对象：改完地址 / 测试完把 tick 加一，读出来的值就跟着重算
    val lan = remember(tick) { app.prefs.lanBase }
    val remote = remember(tick) { app.prefs.tailnetBase }
    // 100.x / *.ts.net 落在「局域网」槽位时，界面上得说清楚：这条不是局域网，只能经组网到
    val lanIsRemote = remember(tick) {
        lan.isNotBlank() && Endpoints.isRemoteAddress(lan)
    }
    val current = remember(tick) {
        app.prefs.lastGoodBase.ifBlank { Endpoints.primary(app.prefs) }
    }
    // 网络本身变了不会触发重组，所以这条用可订阅状态（Endpoints 在 NetworkCallback 里更新它）
    val lanLikelyLive by Endpoints.lanLikelyFlow.collectAsStateWithLifecycle()

    SectionCard(
        title = "连接",
        subtitle = "在家直接走局域网，出门走组网；局域网不通会自动退回，不用手动切",
    ) {
        InfoRow(
            "当前线路",
            if (current.isBlank()) "—" else "${Endpoints.describe(app.prefs, current)} · ${current.removePrefix("http://")}",
        )
        InfoRow("局域网", if (lan.isBlank()) "未设置" else lan)
        InfoRow("组网", remote.ifBlank { "未设置" })
        if (lanIsRemote) {
            Text(
                "局域网那条填的是组网地址（100.x），连不上时会自动退回组网。回到家建议改成 192.168.x 的地址。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
        // 让"自动切换"这件事看得见：同一根 Wi-Fi 上显示优先局域网，切到流量立刻变过来，
        // 用户不用猜为什么这次慢了/为什么走了组网。
        InfoRow(
            "现在这条网",
            if (lanLikelyLive) "Wi-Fi / 以太网 · 优先走局域网" else "蜂窝数据 · 直接走组网",
        )

        Row(
            Modifier.fillMaxWidth().padding(top = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("局域网优先", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                Text(
                    "同一 Wi-Fi 下不再绕组网；关掉就一直先用组网地址",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            androidx.compose.material3.Switch(
                checked = preferLan,
                onCheckedChange = {
                    preferLan = it
                    app.prefs.preferLan = it
                    // 顺序变了，冷却也该清掉，下一次请求立刻按新顺序试
                    Endpoints.reset()
                    tick++
                },
            )
        }

        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                onClick = {
                    testing = true
                    testResult = null
                    scope.launch {
                        val lines = buildList {
                            val seen = HashSet<String>()
                            fun addBase(raw: String) {
                                val base = raw.trim().trimEnd('/')
                                if (base.isBlank() || !seen.add(base)) return
                                // 名字按地址形态判：两条地址被填成同一个 100.x 时不该出现「局域网」这种说法
                                add(Endpoints.describe(app.prefs, base) to base)
                            }
                            addBase(lan)
                            addBase(remote)
                            if (isEmpty()) add("NAS" to app.prefs.baseUrl)
                        }
                        val parts = lines.map { (name, base) ->
                            val r = withContext(Dispatchers.IO) { app.api.testBase(base) }
                            val shown = base.removePrefix("http://")
                            r.fold(
                                { ms -> "$name $shown · ${ms}ms" },
                                { e -> "$name $shown · ${shortError(e.message)}" },
                            )
                        }
                        testing = false
                        testResult = parts.joinToString("\n")
                    }
                },
                enabled = !testing,
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp),
            ) { Text(if (testing) "测试中…" else "测试两条线路") }

            OutlinedButton(
                onClick = { editing = true },
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp),
            ) { Text("编辑地址") }
        }
        testResult?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        Spacer(Modifier.height(12.dp))
        InfoRow("配对时填的地址", app.prefs.baseUrl.ifBlank { "—" })
        InfoRow("设备", app.prefs.deviceName.ifBlank { "—" })
        InfoRow("设备 ID", app.prefs.deviceId.take(8).ifBlank { "—" })
        InfoRow("数据代次", epoch.toString())

        Spacer(Modifier.height(8.dp))
        OutlinedButton(
            onClick = onUnpair,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
        ) { Text("断开这台设备") }
        Spacer(Modifier.height(6.dp))
        Text(
            "断开只清除本机令牌，NAS 上的数据不受影响。重新配对需要在网页端生成新的 6 位码。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    if (editing) {
        var lanInput by remember { mutableStateOf(app.prefs.lanBase) }
        var remoteInput by remember { mutableStateOf(app.prefs.tailnetBase) }
        var addrError by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { editing = false },
            title = { Text("NAS 的两条地址") },
            text = {
                Column {
                    Text(
                        "配对时 NAS 一般会自己给出这两条，这里只在地址变了（换路由、DHCP 换租约）时才需要改。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(12.dp))
                    // 边打边折半角：中文输入法会把「.」打成「。」、「:」打成「：」，全角数字也常见。
                    // 只在保存时折的话，框里显示的还是一串全角，用户看不出自己打的是什么，
                    // 下次再来核对该地址时又得猜一遍（真机复现过 `192。168。1。9：7801`）。
                    LabeledInput(
                        "局域网地址",
                        lanInput,
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri,
                        supporting = "在家连 Wi-Fi 时用，例如 192.168.1.131:7801",
                        onValueChange = { lanInput = ApiClient.halfWidth(it); addrError = null },
                    )
                    Spacer(Modifier.height(10.dp))
                    LabeledInput(
                        "组网地址",
                        remoteInput,
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri,
                        supporting = "出门时用，例如 100.64.1.2:7801 或 nas.xxx.ts.net:7801",
                        onValueChange = { remoteInput = ApiClient.halfWidth(it); addrError = null },
                    )
                    addrError?.let {
                        Spacer(Modifier.height(10.dp))
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    // 地址形状不对时给一句人话留在弹窗里，别让 ApiException 直接崩到桌面
                    // （这里是 onClick 里的同步代码，抛出去没人接）。
                    val parsed = runCatching { normalizeOrBlank(lanInput) to normalizeOrBlank(remoteInput) }
                    val ok = parsed.getOrNull()
                    if (ok == null) {
                        addrError = parsed.exceptionOrNull()?.message ?: "地址看起来不对"
                        return@TextButton
                    }
                    app.prefs.lanBase = ok.first
                    app.prefs.tailnetBase = ok.second
                    app.prefs.lastGoodBase = ""
                    Endpoints.reset()
                    tick++
                    editing = false
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { editing = false }) { Text("取消") } },
        )
    }
}

private fun normalizeOrBlank(raw: String): String =
    if (raw.isBlank()) "" else ApiClient.normalizeBase(raw)

/** 长报错在设置页里放不下，截到一行能看完 */
private fun shortError(msg: String?): String {
    val m = msg?.lineSequence()?.firstOrNull()?.ifBlank { null } ?: "连不上"
    return if (m.length > 24) m.take(24) + "…" else m
}

@Composable
private fun ConflictItem(app: AppContainer, c: ConflictRow) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    // 处理失败的文案就地留在卡片上：Toast 一闪而过，用户根本看不到为什么点了没反应
    var err by remember { mutableStateOf<String?>(null) }
    val d = c.detail
    val label = d.str("table_label") ?: c.table
    val isDelete = d.optBoolean("client_is_delete", false)
    val changed = d.optJSONArray("changed_fields")?.strings().orEmpty()
    val serverPayload = d.optJSONObject("server_payload")
    val clientPayload = d.optJSONObject("client_payload")

    Column(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.width(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("$label · ${c.createdAt ?: ""}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        }
        if (isDelete) {
            Text("手机上删除了这一条，但 NAS 上它已被改动过。", style = MaterialTheme.typography.bodySmall)
        } else if (changed.isNotEmpty()) {
            Text("冲突字段：${changed.joinToString("、")}", style = MaterialTheme.typography.bodySmall)
            Text(
                "手机：${summary(clientPayload)}\nNAS：${summary(serverPayload)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    busy = true
                    err = null
                    scope.launch {
                        val r = app.sync.resolveConflict(c.id, "client")
                        busy = false
                        r.exceptionOrNull()?.let { err = it.message ?: "处理失败" }
                    }
                },
                enabled = !busy,
                shape = RoundedCornerShape(10.dp),
            ) { Text(if (isDelete) "按手机删掉" else "用手机版本") }
            OutlinedButton(
                onClick = {
                    busy = true
                    err = null
                    scope.launch {
                        val r = app.sync.resolveConflict(c.id, "server")
                        busy = false
                        r.exceptionOrNull()?.let { err = it.message ?: "处理失败" }
                    }
                },
                enabled = !busy,
                shape = RoundedCornerShape(10.dp),
            ) { Text("保留 NAS 版本") }
        }
        err?.let { msg ->
            Text(
                "没处理成功：$msg",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

private fun summary(payload: org.json.JSONObject?): String {
    if (payload == null) return "（已不存在）"
    val skip = setOf("id", "pregnancy_id", "created_at", "updated_at", "record_date", "entry_date")
    val parts = ArrayList<String>()
    val keys = payload.keys()
    while (keys.hasNext()) {
        val k = keys.next()
        if (k in skip) continue
        val v = if (payload.isNull(k)) null else payload.optString(k)
        if (!v.isNullOrBlank()) {
            parts += "${fieldLabel(k)}=$v"
        }
        if (parts.size >= 4) break
    }
    return if (parts.isEmpty()) "（只有元数据不同）" else parts.joinToString("，")
}

private fun fieldLabel(k: String): String = when (k) {
    "weight" -> "体重"
    "waist" -> "腰围"
    "hip" -> "臀围"
    "bust" -> "胸围"
    "note" -> "备注"
    "mood" -> "心情"
    "mood_note" -> "心情备注"
    "sleep_hours" -> "睡眠"
    "water_intake" -> "饮水"
    "title" -> "标题"
    "content" -> "正文"
    "symptoms" -> "症状"
    "diet_note" -> "饮食"
    "exercise_type" -> "运动"
    "name" -> "名称"
    "dosage" -> "剂量"
    "notes" -> "备注"
    else -> k
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

private fun timeText(ms: Long): String =
    SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(ms))

