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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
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
/* 第 120 轮：网页端这两支是**写死的十六进制**（.filter-btn.active{background:#43A047}、.checklist-card.card-expanded{border-left-color:#43A047}、mandatory-filter.active{#ef4444}），html.dark 从不覆盖它们 —— 也就是说网页深色下仍是这颗深绿 / 深红。走 Pj.c() 会被亮度换算提亮成浅绿，白字压上去只有 1.8:1。所以这两支保持原值，不做深色折算。 */
private val GREEN_SOLID = Color(0xFF43A047)
private val RED_SOLID = Color(0xFFEF4444)
private const val RED = 0xFFEF4444.toInt()
/* 第 107 轮：这一页原来用的是 Tailwind slate 那一套灰（#334155 / #64748B / #94A3B8 / #F8FAFC），
   而网页端早就换成 `variables.css` 的暖色令牌了。同一个页面里两种灰并存，看着"都对"但一比就偏。
   下面六个是与网页一一对应的令牌，深浅两套都在 Palette 里有定义或走同一套锚点：
     --text-color #1f1730 / --text-secondary #5c5275 / --text-hint #6b6480
     --bg-card #ffffff / --bg-color-2 #f6f1ee / --border-color #efe7ef */
private const val TEXT_MAIN = 0xFF1F1730.toInt()
private const val TEXT_SECOND = 0xFF5C5275.toInt()
private const val TEXT_HINT = 0xFF6B6480.toInt()
private const val BG2 = 0xFFF6F1EE.toInt()
private const val CARD_BG = 0xFFFFFFFF.toInt()
private const val BORDER = 0xFFEFE7EF.toInt()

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
    /**
     * 第 460 轮：这张卡是「NAS 上有、但容器清单里没名字」的那一组（见 [sectionsOf] 的兜底），
     * [folded] 记这组里有多少条与已声明清单重名、被折叠掉了 —— 卡头拿它说清「这组原本多大」。
     */
    val folded: Int = 0,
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

/**
 * 第 460 轮：[sectionsOf] 的产物。除了屏上的卡，还要告诉页头「有多少行被折叠了」——
 * 真跑实测本地 177 行只画得出 89 条，差的 88 行全在缺容器的组里、且整组都与上面重名。
 * 这类行不出卡（出卡就是满屏重复行），但也不能静默：页头要用一句话说清它们去哪了。
 */
private data class ClSections(
    val list: List<ClSection>,
    val foldedRows: Int = 0,
    val foldedGroups: Int = 0,
)

private fun sectionsOf(app: AppContainer): ClSections {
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
    val declaredIds = containers.map { it.first }.toSet()
    val sections = containers.map { (id, name, type) ->
        ClSection(
            id = id,
            name = name,
            type = type,
            items = rows.filter { it.data.str("checklist_id") == id }.mapNotNull { it.toClItem() },
        )
    }
    // ── 第 460 轮：**缺容器的条目兜底上屏**（L-789）
    //
    // 真跑量到：本地 177 行落在 6 个 checklist_id，而 `meta.checklist_meta` 只带得到 3 个容器
    // （产房 / 住院 / 月子）—— 另外 3 组 88 行**永远不渲染**，页头「全部 N/M」也只算 3 组，
    // 用户看到「8/89」却怎么也勾不满。根因在服务端：同一份清单被建了多组（见 L-730 / L-775），
    // 客户端 `/checklists` 只回 3 组容器。这一轮先在客户端兜住，别让数据静默消失：
    //   · 容器缺失的 id → 补一张卡，名字「另有清单 · N 条」；
    //   · 卡片里只放**上面三张卡没有的物品名**（真跑实测：`4e9392bb` 40 条与月子清单重名、
    //     `d4de6ce9` 34 条与住院清单重名，全部折叠后这两组不再出卡；`9942be3c` 14 条里
    //     只有「身份证」与产房的「身份证（NAS 改）」不同名，于是只补出这一条）；
    //   · 折叠掉的条数记进 `folded`，卡头副标题说清「这组原本多大、折了几条」。
    // 这样页头合计与屏幕上能勾的条目**始终一致**，也不需要静默删用户数据。
    val declaredNames = rows.asSequence()
        .filter { it.data.str("checklist_id") in declaredIds }
        .mapNotNull { it.data.str("name")?.trim()?.takeIf { n -> n.isNotEmpty() } }
        .toSet()
    // 真跑确认（R460，`r460-d0.db` 实查）：三组缺容器的行（40 / 34 / 14）里的**每一个物品名**
    // 都在上面三张卡里出现过（如「身份证」在月子清单里就有），所以按名折叠后这三组一条都不剩。
    // 这时不出空卡、也不算进页头合计，只把条数交回给调用方去页头说一句（`foldedRows/foldedGroups`）。
    var foldedRows = 0
    var foldedGroups = 0
    val extras = rows.mapNotNull { it.data.str("checklist_id") }
        .filter { it.isNotBlank() && it !in declaredIds }
        .distinct()
        .mapNotNull { cid ->
            val all = rows.filter { it.data.str("checklist_id") == cid }.mapNotNull { it.toClItem() }
            val own = all.filter { it.name.trim() !in declaredNames }
            if (own.isEmpty()) {
                foldedRows += all.size
                foldedGroups += 1
                return@mapNotNull null
            }
            ClSection(
                id = cid,
                name = "另有清单 · ${own.size} 条",
                type = "",
                items = own,
                folded = all.size - own.size,
            )
        }
    return ClSections(
        list = sections + extras,
        foldedRows = foldedRows + extras.sumOf { it.folded },
        foldedGroups = foldedGroups,
    )
}

/**
 * 卡片头图标（第 246 轮，跟上游 `3a627e5`）：由 emoji 换成线性图标。
 * emoji 与页内其它 2px 描边线稿并排时，字形、基线、粗细三种风格一眼可辨；上游也是这个理由换掉的。
 */
private fun iconOf(type: String) = when (type) {
    "delivery_room" -> LineIconBed
    "hospital" -> LineIconHospital
    "confinement" -> LineIconBaby
    else -> LineIconClipboard
}

/**
 * 清单用途说明（第 246 轮，跟上游 `3a627e5` 的 3 条文案）。
 *
 * 改前是「生产时产房用品 / 待产用品、及生产完住院用品 / 坐月子用品」——「生产」是口语、
 * 「待产用品、及生产完住院用品」把「待产」与「住院」拆成了两段还会误读成「待产也要住院」。
 */
private fun descOf(type: String): String = when (type) {
    "delivery_room" -> "分娩时产房用品"
    "hospital" -> "待产及住院期间用品"
    "confinement" -> "产褥期（坐月子）用品"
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
    // 第 298 轮（§1 三态模板 / §9 五档）：清单页原先不管是断网、超时、5xx 还是 4xx，都只给一条
    // 同样的红条「清单没能加载出来」+ 重试 —— 用户分不出「等一会儿就好」和「得去改东西」。
    // 这里记下 `FailKind` 交给 `FailLine(kind, subject)`，文案由 `failHintOf()` 一处出，
    // 令牌失效 / 证书两档不给「重试」按钮（`worthRetry()` false，重试也是白试）。
    var loadFailKind by remember { mutableStateOf<FailKind?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var retry by remember { mutableStateOf(0) }
    // 断网进页面 → 横幅说「读不到清单」，但网络回来没人再跑一轮（第 163 轮）。
    // rememberNetworkRestart 已吞掉注册时那次回调，所以这不会让入场多跑一轮
    // （load() 里带 POST /checklists/ensure-defaults，多跑一次就是多一次写接口）。
    val netEpoch = rememberNetworkRestart()

    // 每张清单各自的筛选 / 搜索（网页端 perChecklistFilter 同一口径）
    val filters = remember { mutableStateMapOf<String, FilterState>() }
    // 展开状态：map 里没记录 = 默认展开（网页端首次加载把每张清单和每个分组都展开）
    val expanded = remember { mutableStateMapOf<String, Boolean>() }
    val groupOpen = remember { mutableStateMapOf<String, Boolean>() }
    val addMode = remember { mutableStateMapOf<String, Boolean>() }
    val newNames = remember { mutableStateMapOf<String, String>() }
    val newCats = remember { mutableStateMapOf<String, String>() }
    var catDialogFor by remember { mutableStateOf<String?>(null) }
    // 第 246 轮（跟上游 `3a627e5`）：三个在途/确认态
    //  · adding       —— 「+」添加在途（防双击把同一条插两遍）
    //  · itemBusy     —— 某个条目勾选在途（同一条连点两次会都按旧值算目标态，后回来的把本地改反）
    //  · deleteFor    —— 待确认删除的自定义物品（删除不可撤销，得先问一句）
    //  · confirmRefresh —— 刷新默认清单的确认弹窗（会重置默认条目勾选）
    var adding by remember { mutableStateOf(false) }
    val itemBusy = remember { mutableStateMapOf<String, Boolean>() }
    var deleteFor by remember { mutableStateOf<ClItem?>(null) }
    var confirmRefresh by remember { mutableStateOf(false) }

    suspend fun load() {
        // 【第 409 轮 · L-710】本地已经有清单行时不进「正在加载…」：列表本来就从本机库里画，
        // 进页面立刻可看、可勾。以前不管有没有缓存都先把 `loading` 置 true，弱网/挂起时
        // 首屏只剩一个「正在加载…」的空块，用户点哪儿都没反应。
        val hadCache = sectionsOf(app).list.isNotEmpty()
        if (!hadCache) loading = true
        loadError = null
        loadFailKind = null
        // 第 246 轮（跟上游 `3a627e5`）：`ensure-defaults` 与「读清单」拆成两步各自兜错。
        // 以前同一个 try 里：ensure 一抛异常，后面的 `GET /checklists` 就根本没跑，
        // 即便本地有几条能看的条目，页面也只剩一条红条 —— 网络抖一下整页不可用。
        //
        // 【第 409 轮 · L-710】两跳原来是**串行**的：`ensure-defaults` 先吃满 20 秒读超时，才发
        // `checklists`，挂起/弱网时首屏要等约 40 秒才落地（R408 桩日志 03:37:18 → 03:37:38）。
        // 这两跳互不依赖（ensure 只补默认清单、checklists 只读现有清单），并发发出去，最坏 20 秒。
        var initError: String? = null
        var list: org.json.JSONArray? = null
        try {
            withContext(Dispatchers.IO) {
                val pid = app.repo.pregnancy()?.id
                if (pid != null) {
                    // 网页端每次进入都先 ensure-defaults：首次安装时把三张默认清单补齐，
                    // 之后重复调用无副作用（服务端只同步必备标签、补空清单）。
                    val ensure = async { runCatching { app.api.ensureChecklistDefaults(pid) } }
                    list = app.api.checklists(pid)
                    ensure.await().onFailure {
                        initError = friendlyLoadError(it as? Exception ?: Exception(it))
                    }
                }
            }
        } catch (e: Exception) {
            // 断网时别把页面画成「清单是空的」——用户会以为准备项被清掉了（网页端同一考虑）
            loadError = friendlyLoadError(e)
            loadFailKind = e.failKind()
            // 档案对不上（本机记的 pregnancy 在 NAS 上不存在）时，光重试没用：
            // 让同步引擎跑一轮，它的 reconcileFullList 会把幽灵档案清掉（第 100 轮）。
            if (isArchiveMismatch(e)) app.sync.requestSync()
        } finally {
            loading = false
        }
        val arr = list
        if (arr != null) {
            withContext(Dispatchers.IO) { app.repo.applyServerChecklists(arr) }
            // 只有「一条都没读到」时，ensure 的失败原因才顶上来当页面错误 —— 有数据就先给用户看
            if (!initError.isNullOrBlank() && sectionsOf(app).list.all { it.total == 0 }) loadError = initError
        }
    }

    LaunchedEffect(retry, netEpoch) { load() }

    val sec = remember(ver) { sectionsOf(app) }
    val sections = sec.list
    val totalItems = sections.sumOf { it.total }
    val totalChecked = sections.sumOf { it.checked }
    val mandatoryTotal = sections.sumOf { it.mandatoryTotal }
    val mandatoryChecked = sections.sumOf { it.mandatoryChecked }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
        // 网页端没有统一的 item 间距，节奏由各块自己的 margin 决定（第 107 轮核对）：

        //   总览 ─6─ 全部 X/Y ─16─ 刷新按钮 ─16─ 第一张卡 ─14─ …
        // 所以这里把 spacedBy 归零，间距一律写在各自的 padding 上，才对得上。
        verticalArrangement = Arrangement.spacedBy(0.dp),
    ) {
        val err = loadError
        if (err != null) {
            item {
                Box(Modifier.padding(bottom = 12.dp)) {
                    // 第 298 轮：红条换成统一模板（首页看板 / 统计 / 相册 / 饮食同一行样式），
                    // 分档文案与「重试」按钮的显隐都交给 FailLine，页面不再自拼句子。
                    FailLine(
                        kind = loadFailKind,
                        subject = "清单",
                        detail = err,
                        onRetry = { retry += 1 },
                        modifier = Modifier
                            .background(Pj.c(0xFFFDF2F2), RoundedCornerShape(10.dp))
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                    )
                }
            }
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
                Box(Modifier.padding(bottom = 16.dp)) {
                Text(
                    // 第 246 轮（跟上游 `3a627e5`）：按钮自己就说清楚会重置什么、保留什么。
                    // 以前只写「刷新默认清单（含必备标签）」，用户点下去才发现自己勾过的默认条目全被清空。
                    if (refreshing) "刷新中..." else "刷新默认清单（重置默认条目勾选，保留自定义物品）",
                    lineHeight = 22.4.sp, fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(TEXT_SECOND).copy(alpha = if (refreshing) 0.5f else 1f),
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Pj.c(BG2), RoundedCornerShape(10.dp))
                        .dashedBorder(Pj.c(BORDER), 2.dp, 10.dp)
                        .clickable(enabled = !refreshing) {
                            if (refreshing) return@clickable
                            confirmRefresh = true
                        }
                        .padding(vertical = 12.dp),
                )
                }
            }
            // 第 460 轮：本地有行、但整组都与上面重名时不出卡（出卡就是满屏重复），
            // 也不能让这些行凭空消失 —— 页头用一句 11sp 小字说清「有多少条、为什么折叠」。
            // 文字里显式点出「NAS 上重复建了同名清单」，免得用户以为自己在手机上加过的东西丢了。
            if (sec.foldedRows > 0) {
                item(key = "cl-folded-note") {
                    Box(Modifier.padding(bottom = 16.dp)) {
                        Text(
                            "另有 ${sec.foldedGroups} 组清单里的 ${sec.foldedRows} 条与上面重名，已折叠" +
                                "（NAS 上重复建了同名清单，勾选以本页为准）",
                            fontSize = 11.sp,
                            lineHeight = 15.4.sp,
                            color = Pj.c(TEXT_HINT),
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }

        sections.forEach { section ->
            item(key = "cl-" + section.id) {
                val f = filters.getOrPut(section.id) { FilterState() }
                Box(Modifier.padding(bottom = 14.dp)) {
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
                    // 第 246 轮：点「+ 添加物品」只**激活**、不收起 —— 上游 `activateAddItem` 同一口径。
                    // 原来这里是 toggle：手滑点一下已展开的添加栏，整条输入框连内容一起消失。
                    onActivateAdd = {
                        addMode[section.id] = true
                        expanded[section.id] = true
                    },
                    adding = adding,
                    newName = newNames[section.id].orEmpty(),
                    onNameChange = { newNames[section.id] = it },
                    newCat = newCats[section.id].orEmpty(),
                    onOpenCatDialog = { catDialogFor = section.id },
                    onAdd = add@{
                        if (adding) return@add
                        val name = newNames[section.id].orEmpty().trim()
                        if (name.isEmpty()) {
                            toast(ctx, "先输入物品名称")
                            return@add
                        }
                        adding = true
                        scope.launch {
                            val r = withContext(Dispatchers.IO) {
                                runCatching {
                                    app.repo.addChecklistItem(section.id, name, newCats[section.id].orEmpty())
                                }
                            }
                            adding = false
                            r.onSuccess {
                                newNames[section.id] = ""
                                newCats[section.id] = ""
                                toast(ctx, "已添加")
                            }.onFailure { toast(ctx, "添加失败：" + (it.message ?: "本地写入异常"), true) }
                        }
                    },
                    onToggleItem = tog@ { item ->
                        // 在途忽略 + 乐观更新（本地先写、界面立刻变）+ 失败回滚
                        if (itemBusy[item.id] == true) return@tog
                        itemBusy[item.id] = true
                        scope.launch {
                            val r = withContext(Dispatchers.IO) {
                                runCatching { app.repo.setChecklistItemChecked(item.id, !item.checked) }
                            }
                            r.onFailure {
                                withContext(Dispatchers.IO) {
                                    runCatching { app.repo.setChecklistItemChecked(item.id, item.checked) }
                                }
                                toast(ctx, "更新失败，已恢复原状态", true)
                            }
                            itemBusy[item.id] = false
                        }
                    },
                    onAskDelete = { item -> deleteFor = item },
                )
                }
            }
        }

        // 第 246 轮（跟上游 `3a627e5`）：只在「真的没数据」时画空态。
        // 加载失败时上面已经有红条了，再补一句「暂无清单数据」= 同一屏两种说法互相打脸
        // （网页端 `&& !loadError` 同一个意思）。
        if (sections.isEmpty() && loadError == null) {
            item { ChecklistStateBlock(loading = loading) }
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

    // 刷新默认清单的确认（第 246 轮，跟上游 `confirmRefreshDefaults`）
    if (confirmRefresh) {
        AlertDialog(
            onDismissRequest = { confirmRefresh = false },
            title = { Text("刷新默认清单？", fontSize = 17.sp, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "将按最新默认模板重建三套清单的默认条目，已勾选的默认条目会恢复为未准备" +
                        "（你自己添加的自定义物品会保留）。",
                    fontSize = 14.sp, lineHeight = 21.sp,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmRefresh = false
                    if (refreshing) {
                        // 在途就什么都不做（不然两次点击会并发重置同一批清单）
                    } else {
                        refreshing = true
                        scope.launch {
                            // 逐张计失败（上游 `refreshAllDefaults` 同一口径）：中途某张失败时
                            // 前面几张可能已被重置，界面不能停在旧数据上 —— 所以最后**必须**重读一遍
                            val failed = withContext(Dispatchers.IO) {
                                var f = 0
                                sections.forEach { s ->
                                    runCatching { app.api.initChecklistDefault(s.id) }
                                        .onFailure { f++ }
                                }
                                f
                            }
                            load()
                            refreshing = false
                            if (failed > 0) toast(ctx, "有 $failed 套清单刷新失败，已重新加载当前数据", true)
                            else toast(ctx, "默认清单已刷新")
                        }
                    }
                }) { Text("继续刷新") }
            },
            dismissButton = { TextButton(onClick = { confirmRefresh = false }) { Text("取消") } },
        )
    }

    // 删除自定义物品的确认（第 246 轮，跟上游 `confirmDeleteItem`）：删除不可撤销，先问一句
    val del = deleteFor
    if (del != null) {
        AlertDialog(
            onDismissRequest = { deleteFor = null },
            title = { Text("删除这个自定义物品？", fontSize = 17.sp, fontWeight = FontWeight.Bold) },
            text = { Text("「${del.name}」删除后无法恢复。", fontSize = 14.sp, lineHeight = 21.sp) },
            confirmButton = {
                TextButton(onClick = {
                    deleteFor = null
                    scope.launch {
                        val r = withContext(Dispatchers.IO) {
                            runCatching { app.repo.deleteChecklistItem(del.id) }
                        }
                        r.onSuccess { toast(ctx, "已删除") }
                            .onFailure { toast(ctx, "删除失败：" + (it.message ?: "本地写入异常"), true) }
                    }
                }) { Text("删除", color = Pj.c(RED)) }
            },
            dismissButton = { TextButton(onClick = { deleteFor = null }) { Text("取消") } },
        )
    }
}

private fun toast(ctx: android.content.Context, msg: String, long: Boolean = false) {
    Toast.makeText(ctx, msg, if (long) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()
}

/**
 * 加载失败给用户看的话（第 100 轮）。
 *
 * 老服务端 / 外键失败会把 SQLite 原话当 `message` 透上来，红条上出现过
 * `FOREIGN KEY constraint failed` —— 用户看不懂，还以为是 App 坏了。
 * 这里统一收口：认得出的档案不一致换成一句人能读的，其余保留服务端文案。
 */
private fun isArchiveMismatch(e: Exception): Boolean {
    val m = e.message.orEmpty().lowercase()
    return m.contains("foreign key") || m.contains("constraint") ||
        m.contains("不存在") || m.contains("not found")
}

private fun friendlyLoadError(e: Exception): String {
    val m = e.message.orEmpty().trim()
    if (isArchiveMismatch(e)) {
        return "这台手机记着的孕期档案在 NAS 上找不到（可能换过服务器或恢复过备份），正在重新对齐档案…"
    }
    if (m.contains("sqlite", true)) return "清单没能加载出来，NAS 那边的数据出了点问题，请稍后重试"
    return m.ifBlank { "清单没能加载出来，可能是网络或服务暂时不可用" }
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
private fun DashedDivider(color: Color = Pj.c(0xFFEFE7EF)) {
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
            // 网页端 `.stat-num { line-height: 1 }`：行高等于字号，不留额外行距
            lineHeight = 22.sp,
            fontWeight = FontWeight.ExtraBold,
            color = Color.White,
        )
        Text("必备已准备", fontSize = 11.sp, lineHeight = 15.sp, color = Color.White.copy(alpha = 0.95f))
        // 手机档 `gap: 8px`（桌面为 14）：数字块 ↔ 进度槽之间 8
        Spacer(Modifier.height(8.dp))
        Box(
            Modifier
                .fillMaxWidth()
                .height(8.dp)
                .background(Color.White.copy(alpha = 0.35f), RoundedCornerShape(5.dp)),
        ) {
            Box(
                Modifier
                    .fillMaxWidth(percent / 100f)
                    .height(8.dp)
                    .background(Color.White, RoundedCornerShape(5.dp)),
            )
        }
        Spacer(Modifier.height(8.dp))
        Text("$percent%", lineHeight = 32.sp, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = Color.White)
    }

    // 网页端 `.progress-sub` 在渐变卡**外面**：右对齐 12sp 灰字「全部 X/Y · Z%」，
    // padding 为 `0 4px 16px 4px`，另有渐变卡自身的 margin-bottom 6
    val totalPercent = if (totalItems > 0) Math.round(totalChecked * 100.0 / totalItems).toInt() else 0
    Text(
        "全部 $totalChecked/$totalItems · $totalPercent%",
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = Pj.c(TEXT_SECOND),
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 4.dp, end = 4.dp, top = 6.dp, bottom = 16.dp),
        textAlign = TextAlign.End,
    )
}

// 第 298 轮：原来的 `ErrorBanner`（整句红条 + 小药丸重试，第 200 轮对齐网页 `n-button size="tiny"`）
// 已删除，读失败统一走 `FailLine(kind, subject, detail, onRetry)` —— 分档文案、重试按钮显隐
// （令牌失效 / 证书两档不给重试）、48dp 触控、`liveRegion` 都在那一处收口，页面不再各写一句。


// ─────────────────────────── 清单卡片 ───────────────────────────

/**
 * 网页端 `components/common/StateBlock.vue` 的空 / 加载两态（第 198 轮）。
 *
 * 网页那份的注释里写得很直白：「**「没加载出来」不许伪装成「没数据」**（P2-12/P2-13 真事故）」；
 * 并且「原先此处用 emoji 📋 做图标，安卓 WebView 强制反色时彩色 emoji 会变形，改成线性 SVG 图标」。
 * App 这边此前正好是那个 📋（56sp 灰字）+ 16sp 文案。
 * 布局照真源：`padding: 40px 20px`、`gap: 8`、`min-height: 180`、图标 48px（`--text-hint` 0.55 透明）、
 * 文案 14px / 500 / `--text-secondary`；加载态是 26px 转圈，不画图标。
 */
@Composable
private fun ChecklistStateBlock(loading: Boolean) {
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 180.dp)
            .padding(horizontal = 20.dp, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(Modifier.height(48.dp), contentAlignment = Alignment.Center) {
            if (loading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(26.dp),
                    strokeWidth = 2.dp,
                    color = MaterialTheme.colorScheme.primary,
                )
            } else {
                Icon(
                    LineIconInbox,
                    contentDescription = null,
                    tint = Pj.c(TEXT_HINT).copy(alpha = 0.55f),
                    modifier = Modifier.size(48.dp),
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            if (loading) "正在加载…" else "暂无清单数据",
            fontSize = 14.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.Medium,
            color = Pj.c(TEXT_SECOND),
        )
    }
}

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
    onActivateAdd: () -> Unit,
    adding: Boolean,
    newName: String,
    onNameChange: (String) -> Unit,
    newCat: String,
    onOpenCatDialog: () -> Unit,
    onAdd: () -> Unit,
    onToggleItem: (ClItem) -> Unit,
    onAskDelete: (ClItem) -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    val barColor = if (expanded) GREEN_SOLID else Pj.c(BORDER)
    Box(
        Modifier
            .fillMaxWidth()
            // 网页端：`box-shadow: 0 1px 4px rgba(0,0,0,.06)` + `border-left: 4px solid`
            .shadow(1.dp, shape)
            .background(Pj.c(CARD_BG), shape)
            .clip(shape)
            // 左侧 4px 竖条（网页端 border-left）：展开时 #43A047，收起时 --border-color。
            // 之前是把 6dp 宽的圆角矩形画在卡片底色**上面**，内容还是从 12dp 起 —— 文字压进了竖条里，
            // 而真值是「4px 边框 + 12px 内边距」，内容从 16px 开始。
            // 这里是画而不是放子 Box：卡片高度由内容决定（LazyColumn 里 maxHeight 无界），
            // 子 Box 用 fillMaxHeight 拿不到高度，实测直接画不出来。
            .drawBehind {
                drawRect(
                    color = barColor,
                    topLeft = Offset(0f, 0f),
                    size = Size(4.dp.toPx(), size.height),
                )
            },
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
        ) {
        // ── 头部（点整块展开/收起）──
        // 第 275 轮：第 274 轮实测折叠态这块可点区只有 105px（480dpi ⇒ 35dp），不足 48dp；
        // 现在点整块展开/收起，触控区必须 ≥48dp（§1）。收紧时仍是整块可点，语义不变。
        Column(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(onClick = onToggleExpand),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "▶",
                    fontSize = 12.sp,
                    color = Pj.c(TEXT_HINT),
                    modifier = Modifier
                        .width(16.dp)
                        .rotate(if (expanded) 90f else 0f),
                )
                // 网页端 `.card-title-row { gap: 8px }`：箭头 → 图标之间 8（箭头自身盒宽 16）
                Spacer(Modifier.width(8.dp))
                // 第 246 轮：emoji → 线性图标（与网页 `AppIcon name="bed|hospital|baby"` 同一套 path）
                Icon(
                    iconOf(section.type),
                    contentDescription = null,
                    tint = Pj.c(TEXT_SECOND),
                    modifier = Modifier.size(18.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    section.name,
                    fontSize = 14.sp,
                    // 第 107 轮补：不写 lineHeight 时 Text 继承 MaterialTheme.typography.bodyLarge 的 24sp，
                    // 一张 14sp 的标题被撑到 24sp 行高（网页端 card-title 只有 14*1.2≈17px），
                    // 卡片头、组头、条目行整体都被顶高。这里按 1.36 倍给死。
                    lineHeight = 19.sp,
                    fontWeight = FontWeight.Bold,
                    color = Pj.c(TEXT_MAIN),
                    // 第 198 轮：网页端 `.card-title` 是 `flex:1` —— 标题自己吃掉剩余宽度，
                    // 后面那枚 tag 才贴到右缘。之前这里是 `weight(1f, fill = false)` + 另一只
                    // `Spacer(weight(1f))`：两只带 weight 的子项把剩余空间对半分，标题只用到自己
                    // 那一半，tag 就停在「半截处」（实测右边缘 940 而不是 1255）。
                    modifier = Modifier.weight(1f),
                )
                // 网页端这一枚是 `<n-tag size="tiny" type="error" :bordered="false">`：
                // 文字 `--error-color #e64646`、底 = 同色 10% 压在卡片上（取样 #FCECEC）、12px、圆角 3；
                // 而且它是 `.card-title-row` 的**最后一个子元素**（`.card-title` 吃 `flex:1`），
                // 所以贴着卡片右缘 —— 不是紧跟标题。第 198 轮之前 App 画成「实心红 + 白字 + 紧贴标题」，
                // 颜色、底色、位置三处都不对（深色下网页这枚是 naive 的 `#f2a0a0`）。
                // 第 200 轮：手机档实测这枚 tag **39.2×16**、`padding: 0 7px`、`border-radius: 8px`
                // （圆角不是 3，且上下没有 1px 内边距）。
                if (section.mandatoryTotal > 0) {
                    Spacer(Modifier.width(8.dp))
                    val ink = if (Pj.dark) Color(0xFFF2A0A0) else Color(0xFFE64646)
                    Text(
                        "${section.mandatoryChecked}/${section.mandatoryTotal}",
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        modifier = Modifier
                            .background(ink.copy(alpha = 0.10f), RoundedCornerShape(8.dp))
                            .padding(horizontal = 7.dp),
                    )
                }
            }

            // 快捷添加按钮（网页端 card-quick-actions：`margin-top: 6px` 右对齐虚线胶囊）
            Row(
                Modifier.fillMaxWidth().padding(top = 6.dp),
                horizontalArrangement = Arrangement.End,
            ) {
                // 第 200 轮：`.quick-add-btn` 是 <button>，被 `button { min-height: 40px }` 顶到 40 高
                // （按 12px 字 + 上下 4px padding 只有 24）；仍是虚线胶囊、右对齐。
                Box(
                    Modifier
                        .dashedBorder(if (addMode) GREEN_SOLID else Pj.c(TEXT_HINT), 1.5.dp, 20.dp)
                        .clickable(onClick = onActivateAdd)
                        .height(40.dp)
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        // 网页端按钮文案固定「+ 添加物品」（激活时只是换配色，不换字）
                        "+ 添加物品",
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (addMode) GREEN_SOLID else Pj.c(TEXT_SECOND),
                    )
                }
            }

            // 第 460 轮：缺容器的「另有清单」卡要说明折叠了多少条 —— 只说「1 条」会让人以为
            // 服务端这组只有 1 条（真跑是 14 条里 13 条与产房清单重名、被折叠）。
            val subLine = listOfNotNull(
                descOf(section.type).takeIf { it.isNotBlank() },
                if (section.folded > 0)
                    "这组在 NAS 上共 ${section.total + section.folded} 条，其中 ${section.folded} 条与上面清单重名，已折叠"
                else null,
            ).joinToString(" · ")
            if (subLine.isNotBlank()) {
                Text(
                    subLine,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    color = Pj.c(TEXT_HINT),
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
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
                            .background(Pj.c(BG2), RoundedCornerShape(3.dp)),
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
                        lineHeight = 19.2.sp, fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = GREEN_SOLID,
                        // 网页端 `.progress-text { min-width: 36px }`：0% / 100% 时右边不会跳
                        modifier = Modifier.widthIn(min = 36.dp),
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
                            .border(1.5.dp, GREEN_SOLID, RoundedCornerShape(10.dp))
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
                onDone = if (adding) null else onAdd,
                // 网页端输入框 `@focus="showAddItemFor(cl)"`：一点进去整行就换成绿框 + 浅绿底。
                // 第 246 轮：只激活、不 toggle —— 上游也把「自动聚焦」与「切换」两件事分开了
                // （旧写法里自动聚焦会把激活态翻掉，用户刚点进输入框，绿框又收回去）。
                onFocus = { if (!addMode) onActivateAdd() },
                modifier = Modifier.fillMaxWidth(),
            )
            // 第 200 轮：`.add-item-row { gap: 6px }`，三段之间是 6（之前写了 8）
            Spacer(Modifier.height(6.dp))
            // 手机档 `.add-item-row { flex-direction: column; align-items: stretch }`：
            // 输入框、分类、＋ 按钮是**竖着三段**，不是「分类 + 按钮」并排一行。
            // ＋ 按钮有显式 width:36px，所以在 stretch 下仍是 36 宽、靠左。
            // 分类下拉 `.add-cat-select` 实测 **44 高**（手机档 select 也是 16px 字、8px padding），
            // 不是按 13px 字算出来的 36。直接给 Text 加 padding 会吃进字体上下边距，所以用固定高度的 Box 居中。
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .background(Pj.c(CARD_BG), RoundedCornerShape(8.dp))
                    .border(1.dp, Pj.c(BORDER), RoundedCornerShape(8.dp))
                    .clickable(onClick = onOpenCatDialog)
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(
                    if (newCat.isBlank()) "选择分类" else newCat,
                    fontSize = 16.sp,
                    lineHeight = 20.sp,
                    color = if (newCat.isBlank()) Pj.c(TEXT_HINT) else Pj.c(TEXT_MAIN),
                )
            }
            Spacer(Modifier.height(6.dp))
            // `min-height: 40px`（media query）压在 `.add-btn { width: 36px; height: 36px }` 上 ⇒ 36 宽 × **40 高**
            Box(
                Modifier
                    .width(36.dp)
                    .height(40.dp)
                    .background(
                        if (newName.trim().isEmpty()) MaterialTheme.colorScheme.primary.copy(alpha = 0.4f)
                        else MaterialTheme.colorScheme.primary,
                        RoundedCornerShape(8.dp),
                    )
                    .clickable(enabled = newName.trim().isNotEmpty() && !adding, onClick = onAdd),
                contentAlignment = Alignment.Center,
            ) {
                Text("+", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
        }

        Spacer(Modifier.height(12.dp))

        val groups = section.items.groupBy { it.category.ifBlank { "_none_" } }
        // 第 246 轮（跟上游 `3a627e5` 的 hasActiveFilter / visibleGroups）：先按筛选算每组剩下的条目。
        //  · 组头的「已勾/总数」与百分比一律按**筛完**的条目算 —— 旧版用整组算，
        //    搜「奶瓶」时组头还写着 12/20，和下面只露 1 行自相矛盾；
        //  · 有意义筛选下，一条都没命中的组整组不画 —— 否则十个空组头把屏幕刷满；
        //  · 一组都没有时给一句「没有符合条件的条目」，而不是静静留白。
        val hasFilter = hasActiveFilter(filter)
        val visible = groups.mapValues { (_, items) -> filterItems(items, filter) }
            .filter { (_, items) -> items.isNotEmpty() || !hasFilter }
        if (visible.isEmpty()) {
            Text(
                if (hasFilter) "没有符合条件的条目" else "暂无条目",
                lineHeight = 22.4.sp, fontSize = 14.sp,
                color = Pj.c(TEXT_HINT),
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
            )
        } else {
            visible.entries.forEachIndexed { gi, entry ->
                val (cat, items) = entry
                // 第 246 轮（跟上上游）：`_none_` 是内部键，界面上叫「未分类」。
                // 第 198 轮当时按网页原文「组头直接画键」照搬，把 `_none_` 露给了用户；
                // `3a627e5` 已经改成 `catName === '_none_' ? '未分类' : catName`，这里跟随。
                val label = if (cat == "_none_") "未分类" else cat
                val open = groupOpen(cat) || cat == "_none_"
                val shown = items
                val checkedCount = shown.count { it.checked }
                val pct = if (shown.isNotEmpty()) Math.round(checkedCount * 100.0 / shown.size).toInt() else 0

                Row(
                    Modifier
                        .fillMaxWidth()
                        // 网页端 `.item-group { margin-bottom: 12px }`：组与组之间 12，第一组紧贴添加行
                        .padding(top = if (gi == 0) 0.dp else 12.dp)
                        .background(Pj.c(BG2), RoundedCornerShape(8.dp))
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
                    // 网页端 `.group-header { gap: 6px }`：箭头 → 组名也吃这 6
                    Spacer(Modifier.width(6.dp))
                    Text(
                        label,
                        fontSize = 13.sp,
                        lineHeight = 17.sp,
                        fontWeight = FontWeight.Bold,
                        color = Pj.c(TEXT_SECOND),
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        "$checkedCount/${shown.size}",
                        lineHeight = 17.6.sp, fontSize = 11.sp,
                        color = Pj.c(TEXT_HINT),
                        modifier = Modifier
                            .background(Pj.c(CARD_BG), RoundedCornerShape(8.dp))
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                    if (cat != "_none_") {
                        Spacer(Modifier.width(6.dp))
                        Text(
                            "$pct%",
                            lineHeight = 17.6.sp, fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = GREEN_SOLID,
                            modifier = Modifier.width(32.dp),
                            textAlign = TextAlign.End,
                        )
                    }
                }

                if (open) {
                    // 网页端 `group-items` 里只有条目：筛完是空的时候**什么都不画**（只剩分组头），
                    // 所以这里也不再插「没有匹配的条目」提示 —— 之前十个空组会把整屏刷成十行同样的灰字
                    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                        shown.forEach { item ->
                            ItemRow(item, onToggleItem = onToggleItem, onAskDelete = onAskDelete)
                        }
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
                val activeColor = if (key == "mandatory") RED_SOLID else GREEN_SOLID
                // 第 200 轮：`.filter-btn` 是 <button>，被手机档 `button { min-height: 40px }` 顶到 **40 高**
                // （按 13px 字 + 上下 8px padding 只有 33）。所以用固定 40dp 的 Box 居中放文字。
                Box(
                    Modifier
                        .weight(1f)
                        .height(40.dp)
                        .background(if (active) activeColor else Pj.c(CARD_BG), RoundedCornerShape(8.dp))
                        .border(
                            1.dp,
                            if (active) activeColor else Pj.c(BORDER),
                            RoundedCornerShape(8.dp),
                        )
                        .clickable { filter.status = key },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        fontSize = 13.sp,
                        lineHeight = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (active) Color.White else Pj.c(TEXT_SECOND),
                        textAlign = TextAlign.Center,
                    )
                }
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
                    // 网页端 `.clear-search` 里是 `<AppIcon name="close" :size="12" />`，
                    // 不是一个「✕」字符（字符的字形、重心、描边跟 SVG 都不一样）
                    Icon(
                        LineIconClose,
                        contentDescription = "清除搜索",
                        tint = Pj.c(TEXT_HINT),
                        modifier = Modifier
                            .clickable { filter.search = "" }
                            .padding(horizontal = 6.dp, vertical = 6.dp)
                            .size(12.dp),
                    )
                }
            } else null,
        )
    }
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
    onFocus: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        // 第 200 轮：手机档 `input{font-size:16px!important}` ⇒ 输入文字 16sp（桌面是 13）
        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 16.sp, color = Pj.c(TEXT_MAIN)),
        singleLine = true,
        cursorBrush = androidx.compose.ui.graphics.SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
        modifier = modifier.then(
            if (onFocus == null) Modifier
            else Modifier.onFocusChanged { if (it.isFocused) onFocus() },
        ),
        decorationBox = { inner ->
            Row(
                Modifier
                    .fillMaxWidth()
                    // 第 200 轮：`padding 8px 12px + 13px 字` 是**桌面**算式。手机档
                    // `global.css` L417 `input, select, textarea { font-size: 16px !important }`
                    // 把输入框字顶到 16px，`.add-input / .search-input` 实测 **42 高**（不是 36）。
                    .height(42.dp)
                    .background(Pj.c(CARD_BG), RoundedCornerShape(8.dp))
                    .border(1.dp, Pj.c(BORDER), RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) {
                        Text(placeholder, lineHeight = 25.6.sp, fontSize = 16.sp, color = Pj.c(TEXT_HINT))
                    }
                    inner()
                }
                trailing?.invoke()
            }
        },
    )
}

/** 第 246 轮（跟上游 `hasActiveFilter`）：状态筛选或搜索任一非默认才算「筛选生效」 */
private fun hasActiveFilter(f: FilterState): Boolean =
    f.status != "all" || f.search.trim().isNotEmpty()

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
private fun ItemRow(item: ClItem, onToggleItem: (ClItem) -> Unit, onAskDelete: (ClItem) -> Unit) {
    // 网页端整行是 <label>：点名字也勾上。所以点击挂在整行上，方框只负责画
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (item.checked) Pj.c(0xFFF1FAF4) else Color.Transparent, RoundedCornerShape(8.dp))
            // 第 275 轮：勾选行整行可点（点名字也勾上），但实测 480dpi 下只有 105–126px（35–42dp）。
            // §1 要求触控区 ≥48dp —— 行高补到 48dp，内边距仍按 `.item-row { padding: 7px 8px }`。
            .heightIn(min = 48.dp)
            .clickable { onToggleItem(item) }
            // 手机档 `.item-row { padding: 7px 8px }`（无外层额外间距，行与行相接）
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(18.dp)
                .background(if (item.checked) GREEN_SOLID else Pj.c(CARD_BG), RoundedCornerShape(3.dp))
                .border(
                    1.5.dp,
                    if (item.checked) GREEN_SOLID else Pj.c(0xFFCBD5E1),
                    RoundedCornerShape(3.dp),
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (item.checked) {
                Text("✓", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
        }
        // `.item-row { gap: 8px }`
        Spacer(Modifier.width(8.dp))
        Text(
            item.name,
            fontSize = 13.sp,
            // 第 200 轮：手机档 `html,body{font-size:14.5px}` + 继承 1.6 行高 ⇒ `.item-name` 实测 13px/20.8px，
            // 整行 7+20.8+7 = **34.8**（之前写 17 行高，行只有 31）
            lineHeight = 21.sp,
            color = if (item.checked) Pj.c(TEXT_HINT) else Pj.c(TEXT_MAIN),
            textDecoration = if (item.checked) TextDecoration.LineThrough else TextDecoration.None,
            modifier = Modifier.weight(1f),
        )
        if (item.mandatory) {
            Text(
                "必备",
                fontSize = 10.sp,
                // 10sp 若不写 lineHeight 会继承 bodyLarge 的 24sp，徽章被撑成 26dp 高，
                // 反过来把整行顶到 40dp（网页端 item-row 只有 32px）
                // 第 200 轮：手机档实测徽章 **32×18**（10px 字 + 16px 行高 + 上下各 1px padding）
                lineHeight = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = Color.White,
                modifier = Modifier
                    .background(RED_SOLID, RoundedCornerShape(6.dp))
                    .padding(horizontal = 6.dp, vertical = 1.dp),
            )
            Spacer(Modifier.width(4.dp))
        }
        if (item.custom) {
            Text(
                "自定义",
                fontSize = 10.sp,
                lineHeight = 16.sp,
                color = Color.White,
                // `.custom-badge { background: #94a3b8 }` —— scoped 里写死的常量，深色模式也是这个灰蓝
                // （第 200 轮改成写死的 0xFF94A3B8；原来借的是 TEXT_HINT 的紫灰）
                //  ⚠️ 这是**背景色**不是文字色，别按 L-320 换成 text-hint 的 #6B6480
                modifier = Modifier
                    .background(Color(0xFF94A3B8), RoundedCornerShape(6.dp))
                    .padding(horizontal = 6.dp, vertical = 1.dp),
            )
            Spacer(Modifier.width(2.dp))
            // 网页端 `delete-custom-btn` 里是 `<AppIcon name="trash" :size="13" />`（第 246 轮由 close 换成 trash），
            // 红 #ef4444、默认 `opacity: .6`（hover 才 1，触屏没有 hover 就恒为 .6）。
            // 换图标的意义：✕ 与「清搜索」同形，两处都用它，用户分不清「删这条」和「清筛选」。
            Icon(
                LineIconTrash,
                contentDescription = "删除条目 ${item.name}",
                tint = RED_SOLID.copy(alpha = 0.6f),
                modifier = Modifier
                    .clickable { onAskDelete(item) }
                    // `.delete-custom-btn` 的触控区补到 24×24（图标本身 13，低于 48dp 的 Flutter/Compose 建议，
                    // 但行高只有 34dp，这里给 24 的可点区已比原来的 20×16 大一档）
                    .padding(horizontal = 4.dp, vertical = 2.dp)
                    .size(13.dp),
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
        title = { Text(if (adding) "新分类名" else "选择分类", lineHeight = 27.2.sp, fontSize = 17.sp, fontWeight = FontWeight.Bold) },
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
                            lineHeight = 20.8.sp, fontSize = 13.sp,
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
            lineHeight = 20.8.sp, fontSize = 13.sp,
            color = if (selected) GREEN_SOLID else Pj.c(TEXT_MAIN),
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            modifier = Modifier.weight(1f),
        )
        if (selected) Text("✓", fontSize = 14.sp, color = GREEN_SOLID)
    }
}
