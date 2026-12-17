package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 清单（对齐 `frontend/src/views/ChecklistView.vue`）
 *
 * 【数据从哪来 —— 两套来源，别混】
 * · **条目**：服务端 `checklist_item` 是同步白名单里的 upsert 表（`services/sync-tables.js`，
 *   0.0.39 起补了 updated_at）。所以勾选 / 加物品 / 删物品全部走本地 + outbox（带 base_updated_at），
 *   离线照常能点，联网由 SyncEngine 推上去；pull 下来时本地未提交的改动不会被覆盖。
 * · **容器**（三张清单的 id / 名称 / 类型）：`checklist` 表**不在**白名单里 —— 它由服务端
 *   `_ensureDefaultChecklists` 维护。手机端只在打开页面时 `POST /checklists/ensure-defaults`
 *   + `GET /checklists` 拿一次，把容器信息存 meta 缓存（断网时靠它给条目配名字）。
 *
 * 【上一轮的结论被服务端代码推翻了】
 * 第 17 轮 README 写「checklist* 在 sync-tables 被拒收、只能做说明页」，是把 0.0.39 之前的注释
 * 当成了现状。实际 `checklist_item` 早在白名单里，这一页完全可以做成可写。本轮按真源重做。
 */
private const val GREEN = 0xFF43A047.toInt()
private const val TEXT_MAIN = 0xFF334155.toInt()
private const val TEXT_SECOND = 0xFF64748B.toInt()
private const val TEXT_HINT = 0xFF94A3B8.toInt()
private const val RED = 0xFFEF4444.toInt()
private const val PAGE_BG = 0xFFF8FAFC.toInt()

// ─────────────────────────── 数据模型 ───────────────────────────

private data class ClItem(
    val id: String,
    val name: String,
    val category: String,
    val checked: Boolean,
    val custom: Boolean,
    val mandatory: Boolean,
    val order: Int,
)

private data class ClSection(
    val id: String,
    val name: String,
    val type: String,
    val items: List<ClItem>,
) {
    val total get() = items.size
    val checked get() = items.count { it.checked }
    val percent get() = if (total > 0) Math.round(checked * 100.0 / total).toInt() else 0
    val mandatoryTotal get() = items.count { it.mandatory }
    val mandatoryChecked get() = items.count { it.mandatory && it.checked }
    val mandatoryPercent
        get() = if (mandatoryTotal > 0) Math.round(mandatoryChecked * 100.0 / mandatoryTotal).toInt() else 0
    val categories: List<String> get() = items.map { it.category }.filter { it.isNotBlank() }.distinct()
}

private fun Row.toClItem(): ClItem? {
    val id = data.str("id") ?: return null
    return ClItem(
        id = id,
        name = data.str("name") ?: "",
        category = data.str("category").orEmpty(),
        checked = (data.intOrNull("is_checked") ?: 0) == 1,
        custom = (data.intOrNull("is_custom") ?: 0) == 1,
        mandatory = (data.intOrNull("is_mandatory") ?: 0) == 1,
        order = data.intOrNull("sort_order") ?: 0,
    )
}

private fun sectionsOf(app: AppContainer): List<ClSection> {
    val rows = app.repo.checklistItems()
    val meta = app.repo.checklistMeta()?.objects().orEmpty()
    val containers: List<Triple<String, String, String>> = if (meta.isNotEmpty()) {
        meta.mapNotNull { c ->
            val id = c.str("id") ?: return@mapNotNull null
            Triple(id, c.str("name") ?: "清单", c.str("type") ?: "")
        }
    } else {
        // 还没成功拉过清单（首次打开就断网）：只有条目、没有容器名，按 checklist_id 兜底
        rows.mapNotNull { it.data.str("checklist_id") }.distinct().map { Triple(it, "清单", "") }
    }
    return containers.map { (id, name, type) ->
        ClSection(
            id = id,
            name = name,
            type = type,
            items = rows.filter { it.data.str("checklist_id") == id }.mapNotNull { it.toClItem() },
        )
    }
}

private fun iconOf(type: String): String = when (type) {
    "delivery_room" -> "🛏️"
    "hospital" -> "🏥"
    "confinement" -> "🤱"
    else -> "📋"
}

private fun descOf(type: String): String = when (type) {
    "delivery_room" -> "生产时产房用品"
    "hospital" -> "待产用品、及生产完住院用品"
    "confinement" -> "坐月子用品"
    else -> ""
}

private class FilterState {
    var status by mutableStateOf("all") // all / mandatory / unchecked / checked
    var search by mutableStateOf("")
}

// ─────────────────────────── 页面 ───────────────────────────

@Composable
fun ChecklistScreen(app: AppContainer) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val ver by app.repo.changes.collectAsStateWithLifecycle()

    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var retry by remember { mutableStateOf(0) }

    // 每张清单各自的筛选 / 搜索（网页端 perChecklistFilter 同一口径）
    val filters = remember { mutableStateMapOf<String, FilterState>() }
    // 展开状态：map 里没记录 = 默认展开（网页端首次加载把每张清单和每个分组都展开）
    val expanded = remember { mutableStateMapOf<String, Boolean>() }
    val groupOpen = remember { mutableStateMapOf<String, Boolean>() }
    val addMode = remember { mutableStateMapOf<String, Boolean>() }
    val newNames = remember { mutableStateMapOf<String, String>() }
    val newCats = remember { mutableStateMapOf<String, String>() }
    var catDialogFor by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        loading = true
        loadError = null
        try {
            withContext(Dispatchers.IO) {
                val pid = app.repo.pregnancy()?.id
                if (pid != null) {
                    // 网页端每次进入都先 ensure-defaults：首次安装时把三张默认清单补齐，
                    // 之后重复调用无副作用（服务端只同步必备标签、补空清单）。
                    app.api.ensureChecklistDefaults(pid)
                    app.repo.applyServerChecklists(app.api.checklists(pid))
                }
            }
        } catch (e: Exception) {
            // 断网时别把页面画成「清单是空的」——用户会以为准备项被清掉了（网页端同一考虑）
            loadError = e.message?.takeIf { it.isNotBlank() }
                ?: "清单没能加载出来，可能是网络或服务暂时不可用"
        } finally {
            loading = false
        }
    }

    LaunchedEffect(retry) { load() }

    val sections = remember(ver) { sectionsOf(app) }
    val totalItems = sections.sumOf { it.total }
    val totalChecked = sections.sumOf { it.checked }
    val mandatoryTotal = sections.sumOf { it.mandatoryTotal }
    val mandatoryChecked = sections.sumOf { it.mandatoryChecked }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (loadError != null) {
            item { ErrorBanner(loadError!!, onRetry = { retry += 1 }) }
        }

        if (sections.isNotEmpty()) {
            item {
                ProgressOverview(
                    mandatoryChecked = mandatoryChecked,
                    mandatoryTotal = mandatoryTotal,
                    totalChecked = totalChecked,
                    totalItems = totalItems,
                )
            }
            item {
                Text(
                    if (refreshing) "刷新中..." else "刷新默认清单（含必备标签）",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(TEXT_SECOND).copy(alpha = if (refreshing) 0.5f else 1f),
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Pj.c(0xFFF8FAFC), RoundedCornerShape(10.dp))
                        .dashedBorder(Pj.c(0xFFE2E8F0), 2.dp, 10.dp)
                        .clickable(enabled = !refreshing) {
                            if (refreshing) return@clickable
                            refreshing = true
                            scope.launch {
                                val r = withContext(Dispatchers.IO) {
                                    runCatching {
                                        sections.forEach { app.api.initChecklistDefault(it.id) }
                                        val pid = app.repo.pregnancy()?.id
                                        if (pid != null) app.repo.applyServerChecklists(app.api.checklists(pid))
                                    }
                                }
                                refreshing = false
                                r.onSuccess { toast(ctx, "默认清单已刷新") }
                                    .onFailure { toast(ctx, "刷新失败：" + (it.message ?: "网络或服务异常"), true) }
                            }
                        }
                        .padding(vertical = 12.dp),
                )
            }
        }

        sections.forEach { section ->
            item(key = "cl-" + section.id) {
                val f = filters.getOrPut(section.id) { FilterState() }
                ChecklistCard(
                    app = app,
                    section = section,
                    filter = f,
                    expanded = expanded[section.id] ?: true,
                    onToggleExpand = { expanded[section.id] = !(expanded[section.id] ?: true) },
                    groupOpen = { cat -> groupOpen["${section.id}|$cat"] ?: true },
                    onToggleGroup = { cat ->
                        val k = "${section.id}|$cat"
                        groupOpen[k] = !(groupOpen[k] ?: true)
                    },
                    addMode = addMode[section.id] == true,
                    onToggleAddMode = {
                        val next = addMode[section.id] != true
                        addMode[section.id] = next
                        if (next) expanded[section.id] = true
                    },
                    newName = newNames[section.id].orEmpty(),
                    onNameChange = { newNames[section.id] = it },
                    newCat = newCats[section.id].orEmpty(),
                    onOpenCatDialog = { catDialogFor = section.id },
                    onAdd = {
                        val name = newNames[section.id].orEmpty().trim()
                        if (name.isNotEmpty()) {
                            app.repo.addChecklistItem(section.id, name, newCats[section.id].orEmpty())
                            newNames[section.id] = ""
                            newCats[section.id] = ""
                            addMode[section.id] = false
                            toast(ctx, "已添加")
                        }
                    },
                    onToggleItem = { item ->
                        app.repo.setChecklistItemChecked(item.id, !item.checked)
                    },
                    onDeleteItem = { item ->
                        app.repo.deleteChecklistItem(item.id)
                        toast(ctx, "已删除")
                    },
                )
            }
        }

        if (sections.isEmpty()) {
            item {
                Column(Modifier.fillMaxWidth().padding(top = 50.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("📋", fontSize = 52.sp, color = Pj.c(TEXT_HINT).copy(alpha = 0.4f))
                    Spacer(Modifier.height(10.dp))
                    Text(
                        if (loading) "正在加载…" else "暂无清单数据",
                        fontSize = 16.sp,
                        color = Pj.c(TEXT_HINT),
                    )
                }
            }
        }
    }

    // 分类选择（网页端 `add-cat-select`：已有分类 / 新分类 / 不分类）
    val dialogSectionId = catDialogFor
    if (dialogSectionId != null) {
        val section = sections.firstOrNull { it.id == dialogSectionId }
        CategoryDialog(
            categories = section?.categories.orEmpty(),
            current = newCats[dialogSectionId].orEmpty(),
            onDismiss = { catDialogFor = null },
            onPick = { picked ->
                newCats[dialogSectionId] = picked
                catDialogFor = null
            },
        )
    }
}

private fun toast(ctx: android.content.Context, msg: String, long: Boolean = false) {
    Toast.makeText(ctx, msg, if (long) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()
}

private fun Modifier.dashedBorder(color: Color, width: Dp, radius: Dp): Modifier = drawBehind {
    val w = width.toPx()
    val stroke = Stroke(
        width = w,
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(8.dp.toPx(), 5.dp.toPx()), 0f),
    )
    drawRoundRect(
        color = color,
        topLeft = Offset(w / 2, w / 2),
        size = Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(radius.toPx(), radius.toPx()),
        style = stroke,
    )
}

/** 网页端 `.add-item-row` 的 `border-top: 1px dashed`（未激活时那条分隔线） */
@Composable
private fun DashedDivider(color: Color = Pj.c(0xFFE2E8F0)) {
    androidx.compose.foundation.Canvas(Modifier.fillMaxWidth().height(1.dp)) {
        drawLine(
            color = color,
            start = Offset(0f, 0.5f),
            end = Offset(size.width, 0.5f),
            strokeWidth = 1.dp.toPx(),
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()), 0f),
        )
    }
}

// ─────────────────────────── 顶部总览 ───────────────────────────

@Composable
private fun ProgressOverview(
    mandatoryChecked: Int,
    mandatoryTotal: Int,
    totalChecked: Int,
    totalItems: Int,
) {
    val percent = if (mandatoryTotal > 0) Math.round(mandatoryChecked * 100.0 / mandatoryTotal).toInt() else 0
    val done = mandatoryTotal > 0 && mandatoryChecked >= mandatoryTotal
    // 网页端三档配色：0% 与进行中都是品牌粉渐变，100% 换成功绿（状态不是装饰）
    val gradient = if (done) {
        Brush.linearGradient(listOf(Pj.c(0xFF8AB98C), Pj.c(0xFF3F7F42)))
    } else {
        Brush.linearGradient(listOf(Pj.c(0xFFFFB6CF), Pj.c(0xFFF48CB0), Pj.c(0xFFC44680)))
    }
    Column(
        Modifier
            .fillMaxWidth()
            .background(gradient, RoundedCornerShape(14.dp))
            .padding(14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            "$mandatoryChecked/$mandatoryTotal",
            fontSize = 22.sp,
            fontWeight = FontWeight.ExtraBold,
            color = Color.White,
        )
        Text("必备已准备", fontSize = 11.sp, color = Color.White.copy(alpha = 0.95f))
        Spacer(Modifier.height(10.dp))
        Box(
            Modifier
                .fillMaxWidth()
                .height(8.dp)
                .background(Color.White.copy(alpha = 0.35f), RoundedCornerShape(4.dp)),
        ) {
            Box(
                Modifier
                    .fillMaxWidth(percent / 100f)
                    .height(8.dp)
                    .background(Color.White, RoundedCornerShape(4.dp)),
            )
        }
        Spacer(Modifier.height(8.dp))
        Text("$percent%", fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = Color.White)
    }

    // 网页端 `.progress-sub` 在渐变卡**外面**：右对齐 12sp 灰字「全部 X/Y · Z%」
    val totalPercent = if (totalItems > 0) Math.round(totalChecked * 100.0 / totalItems).toInt() else 0
    Text(
        "全部 $totalChecked/$totalItems · $totalPercent%",
        fontSize = 12.sp,
        color = Pj.c(TEXT_SECOND),
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp, end = 4.dp),
        textAlign = TextAlign.End,
    )
}

@Composable
private fun ErrorBanner(message: String, onRetry: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(Pj.c(0xFFFDF2F2), RoundedCornerShape(10.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            message,
            fontSize = 12.sp,
            color = Pj.c(0xFFB3261E),
            lineHeight = 18.sp,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        Text(
            "重试",
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = Pj.c(RED),
            modifier = Modifier
                .clickable(onClick = onRetry)
                .background(Color.White, RoundedCornerShape(6.dp))
                .padding(horizontal = 8.dp, vertical = 3.dp),
        )
    }
}

// ─────────────────────────── 清单卡片 ───────────────────────────

@Composable
private fun ChecklistCard(
    app: AppContainer,
    section: ClSection,
    filter: FilterState,
    expanded: Boolean,
    onToggleExpand: () -> Unit,
    groupOpen: (String) -> Boolean,
    onToggleGroup: (String) -> Unit,
    addMode: Boolean,
    onToggleAddMode: () -> Unit,
    newName: String,
    onNameChange: (String) -> Unit,
    newCat: String,
    onOpenCatDialog: () -> Unit,
    onAdd: () -> Unit,
    onToggleItem: (ClItem) -> Unit,
    onDeleteItem: (ClItem) -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
            .drawBehind {
                // 网页端卡片左侧 4px 竖条：展开时 #43A047，收起时描边灰
                val barW = 4.dp.toPx()
                drawRoundRect(
                    color = if (expanded) Pj.c(GREEN) else Pj.c(0xFFE2E8F0),
                    topLeft = Offset(0f, 0f),
                    size = Size(barW + 2.dp.toPx(), size.height),
                    cornerRadius = CornerRadius(12.dp.toPx(), 12.dp.toPx()),
                )
            }
            .padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
    ) {
        // ── 头部（点整块展开/收起）──
        Column(Modifier.fillMaxWidth().clickable(onClick = onToggleExpand)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "▶",
                    fontSize = 11.sp,
                    color = Pj.c(TEXT_HINT),
                    modifier = Modifier
                        .width(16.dp)
                        .rotate(if (expanded) 90f else 0f),
                )
                Text(iconOf(section.type), fontSize = 18.sp)
                Spacer(Modifier.width(6.dp))
                Text(
                    section.name,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (section.mandatoryTotal > 0) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "${section.mandatoryChecked}/${section.mandatoryTotal}",
                        fontSize = 10.sp,
                        color = Color.White,
                        modifier = Modifier
                            .background(Pj.c(RED), RoundedCornerShape(4.dp))
                            .padding(horizontal = 5.dp, vertical = 1.dp),
                    )
                }
            }

            // 快捷添加按钮（网页端 card-quick-actions 右对齐的虚线胶囊）
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                Text(
                    if (addMode) "收起添加" else "+ 添加物品",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (addMode) Pj.c(GREEN) else Pj.c(TEXT_SECOND),
                    modifier = Modifier
                        .dashedBorder(if (addMode) Pj.c(GREEN) else Pj.c(TEXT_HINT), 1.5.dp, 20.dp)
                        .clickable(onClick = onToggleAddMode)
                        .padding(horizontal = 12.dp, vertical = 3.dp),
                )
            }

            if (descOf(section.type).isNotBlank()) {
                Text(
                    descOf(section.type),
                    fontSize = 12.sp,
                    color = Pj.c(TEXT_HINT),
                    modifier = Modifier.padding(top = 4.dp, start = 24.dp),
                )
            }

            if (section.total > 0) {
                Row(
                    Modifier.fillMaxWidth().padding(top = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier
                            .weight(1f)
                            .height(6.dp)
                            .background(Pj.c(0xFFF1F5F9), RoundedCornerShape(3.dp)),
                    ) {
                        Box(
                            Modifier
                                .fillMaxWidth(section.mandatoryPercent / 100f)
                                .height(6.dp)
                                .background(
                                    Brush.linearGradient(listOf(Pj.c(0xFF66BB6A), Pj.c(0xFF42A5F5))),
                                    RoundedCornerShape(3.dp),
                                ),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Text(
                        "${section.mandatoryPercent}%",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Pj.c(GREEN),
                    )
                }
            }
        }

        if (!expanded) return@Column

        // ── 条目区 ──
        Spacer(Modifier.height(12.dp))

        // 添加行（网页端 add-item-row：未激活是「一条虚线分隔 + 透明底」，
        // 激活后换成 1.5px 实心绿框 + 浅绿底 + 10px 内边距 —— 两层盒子叠出来的）
        if (!addMode) DashedDivider()
        Column(
            Modifier
                .fillMaxWidth()
                .then(
                    if (addMode) {
                        Modifier
                            .border(1.5.dp, Pj.c(GREEN), RoundedCornerShape(10.dp))
                            .background(Pj.c(0xFFF1FAF4), RoundedCornerShape(10.dp))
                    } else {
                        Modifier
                    },
                )
                .padding(
                    // 未激活：线上方 12、下方 12，左右贴边（网页端 padding-top: 12px）
                    if (addMode) PaddingValues(10.dp) else PaddingValues(top = 12.dp, bottom = 12.dp),
                ),
        ) {
            CompactInput(
                value = newName,
                onValueChange = onNameChange,
                placeholder = "输入物品名称，回车或点击+添加...",
                onDone = onAdd,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (newCat.isBlank()) "选择分类" else newCat,
                    fontSize = 13.sp,
                    color = if (newCat.isBlank()) Pj.c(TEXT_HINT) else Pj.c(TEXT_MAIN),
                    modifier = Modifier
                        .weight(1f)
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                        .border(1.dp, Pj.c(0xFFE2E8F0), RoundedCornerShape(8.dp))
                        .clickable(onClick = onOpenCatDialog)
                        .padding(horizontal = 12.dp, vertical = 9.dp),
                )
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier
                        .size(36.dp)
                        .background(
                            if (newName.trim().isEmpty()) MaterialTheme.colorScheme.primary.copy(alpha = 0.4f)
                            else MaterialTheme.colorScheme.primary,
                            RoundedCornerShape(8.dp),
                        )
                        .clickable(enabled = newName.trim().isNotEmpty(), onClick = onAdd),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("+", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
            }
        }

        Spacer(Modifier.height(12.dp))

        val groups = section.items.groupBy { it.category.ifBlank { "_none_" } }
        if (groups.isEmpty()) {
            Text(
                "暂无条目",
                fontSize = 14.sp,
                color = Pj.c(TEXT_HINT),
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
            )
        } else {
            groups.forEach { (cat, items) ->
                val label = if (cat == "_none_") "未分类" else cat
                val open = groupOpen(cat) || cat == "_none_"
                val checkedCount = items.count { it.checked }
                val pct = if (items.isNotEmpty()) Math.round(checkedCount * 100.0 / items.size).toInt() else 0

                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 6.dp)
                        .background(Pj.c(PAGE_BG), RoundedCornerShape(8.dp))
                        .clickable(enabled = cat != "_none_") { onToggleGroup(cat) }
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "▶",
                        fontSize = 10.sp,
                        color = Pj.c(TEXT_HINT),
                        modifier = Modifier
                            .width(16.dp)
                            .rotate(if (open) 90f else 0f),
                    )
                    Text(
                        label,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = Pj.c(0xFF475569),
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        "$checkedCount/${items.size}",
                        fontSize = 11.sp,
                        color = Pj.c(TEXT_HINT),
                        modifier = Modifier
                            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                    if (cat != "_none_") {
                        Spacer(Modifier.width(6.dp))
                        Text(
                            "$pct%",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Pj.c(GREEN),
                            modifier = Modifier.width(34.dp),
                            textAlign = TextAlign.End,
                        )
                    }
                }

                if (open) {
                    // 网页端 `group-items` 里只有条目：筛完是空的时候**什么都不画**（只剩分组头），
                    // 所以这里也不再插「没有匹配的条目」提示 —— 之前十个空组会把整屏刷成十行同样的灰字
                    filterItems(items, filter).forEach { item ->
                        ItemRow(item, onToggleItem = onToggleItem, onDeleteItem = onDeleteItem)
                    }
                }
            }
        }

        Spacer(Modifier.height(12.dp))

        // 筛选按钮（全部 / 必备 / 未准备 / 已准备）
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(
                "all" to "全部",
                "mandatory" to "必备",
                "unchecked" to "未准备",
                "checked" to "已准备",
            ).forEach { (key, label) ->
                val active = filter.status == key
                val activeColor = if (key == "mandatory") Pj.c(RED) else Pj.c(GREEN)
                Text(
                    label,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (active) Color.White else Pj.c(TEXT_SECOND),
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .weight(1f)
                        .background(if (active) activeColor else MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                        .border(
                            1.dp,
                            if (active) activeColor else Pj.c(0xFFE2E8F0),
                            RoundedCornerShape(8.dp),
                        )
                        .clickable { filter.status = key }
                        .padding(vertical = 8.dp),
                )
            }
        }

        Spacer(Modifier.height(12.dp))

        CompactInput(
            value = filter.search,
            onValueChange = { filter.search = it },
            placeholder = "搜索物品...",
            modifier = Modifier.fillMaxWidth(),
            trailing = if (filter.search.isNotEmpty()) {
                {
                    Text(
                        "✕",
                        fontSize = 14.sp,
                        color = Pj.c(TEXT_HINT),
                        modifier = Modifier
                            .clickable { filter.search = "" }
                            .padding(horizontal = 8.dp),
                    )
                }
            } else null,
        )
    }
}

/**
 * 网页端 `<input>` 的等价物（清单的「加物品 / 搜索」两处用）。
 * 不用 Material 的 OutlinedTextField：它最低 56dp，比网页端 36–38px 的输入框高一大截，
 * 卡片里塞两个就整块变形了。
 */
@Composable
private fun CompactInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    onDone: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = Pj.c(TEXT_MAIN)),
        singleLine = true,
        cursorBrush = androidx.compose.ui.graphics.SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
        modifier = modifier,
        decorationBox = { inner ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                    .border(1.dp, Pj.c(0xFFE2E8F0), RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) {
                        Text(placeholder, fontSize = 13.sp, color = Pj.c(TEXT_HINT))
                    }
                    inner()
                }
                trailing?.invoke()
            }
        },
    )
}

private fun filterItems(items: List<ClItem>, f: FilterState): List<ClItem> {
    var out = items
    when (f.status) {
        "checked" -> out = out.filter { it.checked }
        "unchecked" -> out = out.filter { !it.checked }
        "mandatory" -> out = out.filter { it.mandatory }
    }
    val q = f.search.trim().lowercase()
    if (q.isNotEmpty()) out = out.filter { it.name.lowercase().contains(q) }
    return out
}

@Composable
private fun ItemRow(item: ClItem, onToggleItem: (ClItem) -> Unit, onDeleteItem: (ClItem) -> Unit) {
    // 网页端整行是 <label>：点名字也勾上。所以点击挂在整行上，方框只负责画
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 1.dp)
            .background(if (item.checked) Pj.c(0xFFF1FAF4) else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable { onToggleItem(item) }
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(18.dp)
                .background(if (item.checked) Pj.c(GREEN) else MaterialTheme.colorScheme.surface, RoundedCornerShape(3.dp))
                .border(
                    1.5.dp,
                    if (item.checked) Pj.c(GREEN) else Pj.c(0xFFCBD5E1),
                    RoundedCornerShape(3.dp),
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (item.checked) {
                Text("✓", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
        }
        Spacer(Modifier.width(10.dp))
        Text(
            item.name,
            fontSize = 13.sp,
            color = if (item.checked) Pj.c(TEXT_HINT) else Pj.c(TEXT_MAIN),
            textDecoration = if (item.checked) TextDecoration.LineThrough else TextDecoration.None,
            modifier = Modifier.weight(1f),
        )
        if (item.mandatory) {
            Text(
                "必备",
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
                color = Color.White,
                modifier = Modifier
                    .background(Pj.c(RED), RoundedCornerShape(6.dp))
                    .padding(horizontal = 6.dp, vertical = 1.dp),
            )
            Spacer(Modifier.width(4.dp))
        }
        if (item.custom) {
            Text(
                "自定义",
                fontSize = 10.sp,
                color = Color.White,
                modifier = Modifier
                    .background(Pj.c(TEXT_HINT), RoundedCornerShape(6.dp))
                    .padding(horizontal = 6.dp, vertical = 1.dp),
            )
            Spacer(Modifier.width(2.dp))
            Text(
                "✕",
                fontSize = 12.sp,
                color = Pj.c(RED).copy(alpha = 0.7f),
                modifier = Modifier
                    .clickable { onDeleteItem(item) }
                    .padding(horizontal = 6.dp),
            )
        }
    }
}

// ─────────────────────────── 分类选择弹窗 ───────────────────────────

@Composable
private fun CategoryDialog(
    categories: List<String>,
    current: String,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    var adding by remember { mutableStateOf(false) }
    var typed by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (adding) "新分类名" else "选择分类", fontSize = 17.sp, fontWeight = FontWeight.Bold) },
        text = {
            if (adding) {
                OutlinedTextField(
                    value = typed,
                    onValueChange = { typed = it },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    placeholder = { Text("例如：👩 妈妈·证件", fontSize = 13.sp) },
                    shape = RoundedCornerShape(8.dp),
                )
            } else {
                LazyColumn(Modifier.heightIn(max = 320.dp)) {
                    item {
                        CategoryOption(
                            label = "不分类",
                            selected = current.isBlank(),
                            onClick = { onPick("") },
                        )
                    }
                    categories.forEach { cat ->
                        item(key = cat) {
                            CategoryOption(
                                label = cat,
                                selected = current == cat,
                                onClick = { onPick(cat) },
                            )
                        }
                    }
                    item {
                        Text(
                            "＋ 新分类",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { adding = true }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                        )
                    }
                }
            }
        },
        confirmButton = {
            if (adding) {
                TextButton(
                    onClick = {
                        val v = typed.trim()
                        if (v.isNotEmpty()) onPick(v)
                    },
                    enabled = typed.trim().isNotEmpty(),
                ) { Text("确定") }
            }
        },
        dismissButton = {
            TextButton(onClick = { if (adding) adding = false else onDismiss() }) {
                Text(if (adding) "返回" else "取消")
            }
        },
    )
}

@Composable
private fun CategoryOption(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (selected) Pj.c(0xFFF1FAF4) else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            fontSize = 13.sp,
            color = if (selected) Pj.c(GREEN) else Pj.c(TEXT_MAIN),
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            modifier = Modifier.weight(1f),
        )
        if (selected) Text("✓", fontSize = 14.sp, color = Pj.c(GREEN))
    }
}
