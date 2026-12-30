package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.WeightU
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页只保留月历、操作栏和记录列表；全天概览由统计页展示。
 *
 * 第 96 轮按 `RecordView.vue` / `RecordList.vue` 的手机档逐屏改过：
 * - 月历与列表都是**通栏**的（网页手机档 `.calendar-section` 去掉左右边框、`.record-list` 只留 2px），
 *   之前 App 用 16dp 页边距 + 一张大圆角卡包住 27 行，和网页不是一种页面；
 * - 列表每条之间只有 1px 分隔线（`.category-item{border-bottom}`），最后一条没有；
 * - 删掉两张**网页端没有**的卡：「当天备注」和「最近记录」。
 *   备注并没有失去入口 —— 网页端是把它放在每个类型的弹窗里（`当天备注（可选）`），
 *   App 的 `MetricEditDialog` / `QuickLogDialog` 同样带这个字段，改的是同一列 `note`。
 */

@Composable
fun RecordsScreen(
    app: AppContainer,
    startInStats: Boolean = false,
    onFetal: () -> Unit = {},
    onContraction: () -> Unit = {},
    // 第 251 轮：统计子标签「还没有孕期档案」要给「去设置孕周」的真入口（上游 P3-113 #5）
    onSettings: () -> Unit = {},
) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    // 第 256 轮：体重单位偏好（改了它，预览卡与分类行的体重立刻换单位，不用重进页面）
    val weightUnit by app.prefs.weightUnitFlow.collectAsStateWithLifecycle()
    var dateStr by remember { mutableStateOf(Dates.todayStr()) }
    var subTab by remember(startInStats) { mutableStateOf(if (startInStats) RecordSubTab.STATS else RecordSubTab.RECORD) }
    // 「＋ 添加」在操作栏里，但各类型的弹窗状态都在 RecordBody 内部：
    // 这里只传「要点开哪一类」，由 RecordBody 收到后打开并把请求清掉（第 31 轮）。
    var addRequest by remember { mutableStateOf<RecordCategory?>(null) }
    // 「管理记录项」弹窗（第 229 轮）：记录项显示偏好的入口，与网页端 `.record-manage-link` 同位
    var showManage by remember { mutableStateOf(false) }

    // 第 231 轮：自定义记录项定义（网页端 `loadCustomRecordTypes()`）。记录页每次进页面强刷一次，
    // 别的设备刚加过 / 改过才跟得上（与网页端 `onMounted` 强制刷新同口径）。
    // 第 349 轮：再挂一个「网络由断到通」的 epoch —— 离线冷启时这页只读到本机快照（或一条都没有），
    // 之后网络回来了不会自己重进页面，计数就永远停在旧值（第 348 轮 46 → 43 就是这么来的，
    // 而服务端其实一直有那 3 个定义）。回网重拉一次，失败仍保留旧列表。
    val netEpoch = rememberNetworkRestart()
    LaunchedEffect(netEpoch) { CustomRecords.refresh(app.api, force = true) }

    // 月历只在记录页出现；两个标签共享选中日，统计换日后返回不会跳回今天。
    val height = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp
    val compact = height < 680 || androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.25f
    var monthOpen by remember(compact) { mutableStateOf(!compact) }
    Column(Modifier.fillMaxSize()) {
        if (subTab == RecordSubTab.RECORD) {
            if (monthOpen) Box(Modifier.heightIn(max = (height * .54f).dp).verticalScroll(rememberScrollState())) {
                RecordCalendar(app, version, dateStr) {
                    dateStr = it
                    if (compact) monthOpen = false
                }
            }
            TextButton(onClick = { monthOpen = !monthOpen }, modifier = Modifier.fillMaxWidth()) {
                Text(if (monthOpen) "收起日历" else "展开日历 · 选择日期")
            }
        }
        RecordActionBar(dateStr, subTab, { subTab = it }, {
            subTab = RecordSubTab.RECORD
            addRequest = it
        }, { showManage = true })
        Box(Modifier.fillMaxWidth().weight(1f)) {
            if (subTab == RecordSubTab.STATS) {
                // 统计点「提醒明细」某一行 → 带着日期跳回记录
                StatsPanel(
                    app,
                    day = dateStr,
                    onDayChange = { dateStr = it },
                    onOpenDay = { d ->
                        dateStr = d
                        subTab = RecordSubTab.RECORD
                    },
                    onSettings = onSettings,
                    onRecordToday = {
                        dateStr = Dates.todayStr()
                        subTab = RecordSubTab.RECORD
                    },
                )
            } else {
                RecordBody(
                    app = app,
                    version = version,
                    dateStr = dateStr,
                    onFetal = onFetal,
                    onContraction = onContraction,
                    addRequest = addRequest,
                    weightUnit = weightUnit,
                    onAddConsumed = { addRequest = null },
                    onManage = { showManage = true },
                )
            }
        }
    }

    // 弹窗挂在页面根层（自己的窗口），记录页 / 统计页共用同一个组件
    if (showManage) RecordVisibilityDialog(app) { showManage = false }
}

@Composable
private fun RecordBody(
    app: AppContainer,
    version: Long,
    dateStr: String,
    onFetal: () -> Unit,
    onContraction: () -> Unit,
    addRequest: RecordCategory? = null,
    weightUnit: String = WeightU.KG,
    onAddConsumed: () -> Unit = {},
    onManage: () -> Unit = {},
) {
    val date = Dates.parseDate(dateStr) ?: Dates.today()

    val record = remember(version, dateStr) { app.repo.daily(dateStr) }
    // 第 378 轮（L-653 收编）：解不开的 daily_record 行会被摘出 sync_row，这一页会退成
    // 「今天什么都没记」—— 体重/血压像是被删了。列表页自己报一句（计数取同一份 meta 记账）。
    val unreadDays = remember(version) { app.store.unreadableCountOf("daily_record") }
    // 这一天「计划」类待办（reminder_type='plan'）：计划不在当天记录里，单独一张表
    val plans = remember(version, dateStr) { app.repo.plansOn(dateStr) }

    val ctx = LocalContext.current

    // 胎动 / 宫缩：这一天「有没有会话」决定点条目去哪儿
    // —— 有会话 ⇒ 看每次明细；只手填过、一次会话都没有 ⇒ 快捷记一笔（编辑）。
    // 判据与网页端 RecordList.vue 一致，只认 count > 0 的会话（空壳会话不代表这一天）。
    var sessionCounts by remember { mutableStateOf<Map<QuickLogType, Int>>(emptyMap()) }
    // 第 162 轮：断网时这段原来直接退成空 map（`getOrDefault(emptyMap())`）—— 有会话的日子会被画成
    // 「没记过」：右侧的「查看」变回铅笔，点进去是「记一笔」表单（用户以为在看历史，其实在写数据）。
    // 现在先记「这一次页面里最后一次在线读到的数字」，断网时用它兜底，再退到本地库那几条会话。
    val lastSessionCounts = remember { HashMap<String, Map<QuickLogType, Int>>() }
    // 网络回来时重取一次，否则离线进来的这一页会一直停在兜底数字上（第 161 轮那套复用 `ui/NetWatch.kt`）
    val netEpoch = rememberNetworkRestart()
    // 第 306 轮：兜底数字本身没错，但以前页面上没有任何痕迹 —— 用户看不出「这两个数是本机记的、可能不是
    // NAS 上的最新值」。现在把这次读失败按 FailKind 分档摆在列表顶部（与统计页「当天的胎动 / 宫缩会话值」
    // 同一档文案），能点的失败给「重试」，令牌 / 证书两档不给（重试也不会好）。
    var sessionStale by remember { mutableStateOf<FailKind?>(null) }
    var sessionRetryTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(dateStr, version, netEpoch, sessionRetryTick) {
        val res = withContext(Dispatchers.IO) {
            runCatching {
                val pid = app.repo.pregnancyId()
                val data = app.api.sessionDetail(pid, dateStr)
                mapOf(
                    QuickLogType.FETAL to positiveCount(data.optJSONArray("fetal_movement")),
                    QuickLogType.CONTRACTION to positiveCount(data.optJSONArray("contraction")),
                )
            }
        }
        val online = res.getOrNull()
        if (online != null) {
            lastSessionCounts[dateStr] = online
            sessionCounts = online
            sessionStale = null
        } else {
            sessionStale = res.exceptionOrNull()?.failKind() ?: FailKind.Unknown
            sessionCounts = lastSessionCounts[dateStr]
                ?: withContext(Dispatchers.IO) { localSessionCounts(app, dateStr) }
        }
    }

    // null = 没打开；打开时 type 决定弹窗看的是胎动还是宫缩
    var quickLog by remember { mutableStateOf<QuickLogType?>(null) }
    var detail by remember { mutableStateOf<QuickLogType?>(null) }
    // 单指标弹窗（体重 / 血压 / 血糖 / 饮水 / 心情 …）
    var metric by remember { mutableStateOf<MetricKind?>(null) }
    // 自定义记录项的「记一笔」弹窗（第 231 轮；类型来自 `CustomRecords.types`）
    var customTarget by remember { mutableStateOf<CustomRecordType?>(null) }
    // 计划弹窗（reminder 待办，不在当天记录里，所以单独一个弹窗）
    var showPlan by remember { mutableStateOf(false) }

    // 点分类条目：与 RecordList.vue 的 onCategoryClick 同一套去向
    fun openCategory(cat: RecordCategory) {
        // 自定义记录项（第 231 轮）：点条目直接开「记一笔」小弹窗（已记过就是编辑，回填当天值）
        if (cat.type.startsWith(CustomRecords.TYPE_PREFIX)) {
            val t = CustomRecords.typeOfTypeKey(cat.type)
            if (t == null) {
                android.widget.Toast.makeText(ctx, "这个自定义记录项已经不存在了", android.widget.Toast.LENGTH_SHORT).show()
            } else {
                customTarget = t
            }
            return
        }
        when (cat.type) {
            "fetal_movement", "contraction" -> {
                val t = if (cat.type == "fetal_movement") QuickLogType.FETAL else QuickLogType.CONTRACTION
                if ((sessionCounts[t] ?: 0) > 0) detail = t else quickLog = t
            }
            "plan" -> {
                // 与网页端一致：点「计划」条目直接打开「添加计划」表单（计划存 reminder 待办表）
                showPlan = true
            }
            else -> {
                val kind = metricKindOf(cat.type)
                if (kind != null) {
                    metric = kind
                } else {
                    // 26 类现在都在 MetricKind 或上面两个分支里；真出现未知类型就如实提示，别静默
                    android.widget.Toast.makeText(
                        ctx,
                        "「${cat.label}」的专属弹窗还没对齐（可先在网页端记）",
                        android.widget.Toast.LENGTH_SHORT,
                    ).show()
                }
            }
        }
    }

    // 「＋ 添加」：操作栏点某一类 → 这里直接走同一条 openCategory（弹窗复用它已有的状态）
    LaunchedEffect(addRequest) {
        val req = addRequest ?: return@LaunchedEffect
        openCategory(req)
        onAddConsumed()
    }

    // 网页端 `.list-section{padding:0 2px}` + `.category-list{padding:4px 0 16px}`：
    // 通栏列表，只有上下内边距，行与行之间靠 1px 分隔线，不额外留间距。
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 2.dp, end = 2.dp, top = 4.dp, bottom = 16.dp),
    ) {
        item(key = "unread") {
            UnreadRowsBanner(
                count = unreadDays,
                what = "天的身体记录（体重 / 血压 / 血糖等）",
                modifier = Modifier.padding(start = 8.dp, end = 8.dp, top = 2.dp, bottom = 6.dp),
                onRepull = {
                    app.store.dropUnreadableRows()
                    app.sync.syncNow()
                },
                lastRepull = app.store.meta(com.xiaoke799.pregnancyjournal.data.META_UNREAD_REPULL_LAST),
            )
        }
        // 记录项显示管理条（第 229 轮，网页 `RecordView.vue` 的 `.record-manage-bar`）：
        // 「显示 N / 29 个记录项 · 管理记录项」，再按开关决定列表里出现哪几行。
        item(key = "manage-bar") { RecordManageBar(onManage) }
        if (sessionStale != null) {
            // 只在「这一页的会话数是兜底值」时出现；读成功了立刻消失（不做常驻噪音）
            //
            // 第 315 轮孪生轮：`detail` 会覆盖 `failHintOf` 的默认句，原来是写死一句给断网用的
            // 「联网后会自动取 NAS 上的最新数字」。4xx（Rejected）实测时这句照样出现 —— 服务端
            // 已经拒了这一发，联网也不会自己好，等于骗人；ServerDown 那句「NAS 暂时不可用、稍等
            // 再点重试」也一起被顶掉。现在按档给 detail：ServerDown 不传（用默认句，它已经说清
            // 该干什么），Offline 用「联网后会自动」，其余档（含 4xx）只说数字是本机的、这次没取到。
            val staleDetail = when (sessionStale) {
                FailKind.Offline ->
                    "下面列表里的会话数是这台手机自己记下来的（数字没丢）；联网后会自动取 NAS 上的最新数字。"
                FailKind.ServerDown -> null
                else -> "下面列表里的会话数是这台手机自己记下来的（数字没丢）；这次没能从 NAS 取到最新数字。"
            }
            item(key = "session-stale") {
                FailLine(
                    kind = sessionStale,
                    subject = "这一天胎动 / 宫缩的会话数",
                    detail = staleDetail,
                    onRetry = { sessionRetryTick += 1 },
                    modifier = Modifier.padding(start = 8.dp, end = 8.dp, top = 2.dp, bottom = 6.dp),
                )
            }
        }
        if (RecordVisibility.visibleCount == 0) {
            // 全部关掉时网页给一句明说，不留一片空白（`.record-manage-empty`）
            item(key = "manage-empty") {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 8.dp, end = 8.dp, top = 4.dp, bottom = 10.dp)
                        .background(RecCard, RoundedCornerShape(10.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    Text(
                        "点「＋ 添加记录项」勾选需要的项目即可（已记录的数据都还在）。",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = RecInk2,
                    )
                }
            }
        }
        // 只画没被关掉的那几行。第 233 轮（跟上游 5c8c731）：**自定义条目置顶**，自己建的项不能埋在内置
        // 42 项末尾；内置仍按 RECORD_CATEGORIES 的顺序。自定义同样受显示开关控制（关掉的行不渲染）。
        item {
            RecordCategoryList(
                row = record?.data,
                fmSessions = sessionCounts[QuickLogType.FETAL] ?: 0,
                ctSessions = sessionCounts[QuickLogType.CONTRACTION] ?: 0,
                plans = plans,
                categories = CustomRecords.categories().filter { RecordVisibility.isVisibleCategory(it.type) } +
                    RECORD_CATEGORIES.filter { RecordVisibility.isVisible(it.type) },
                weightUnit = weightUnit,
                onTap = { openCategory(it) },
            )
        }
    }

    // 快捷记一笔：existing 从当天记录取；记录页的日期**可以改**（与网页端一致），
    // 改完由弹窗自己去取那一天的数字与备注
    quickLog?.let { type ->
        QuickLogDialog(
            app = app,
            type = type,
            dateStr = dateStr,
            existing = quickLogExisting(type, record),
            note = record?.data?.str("note") ?: "",
            lockDate = false,
            onDismiss = { quickLog = null },
        )
    }

    // 每次明细：有会话的日子点条目进来；「再记一笔」直接换成快捷弹窗
    detail?.let { type ->
        SessionDetailDialog(
            app = app,
            type = type,
            dateStr = dateStr,
            onDismiss = { detail = null },
            onQuickLog = {
                detail = null
                quickLog = type
            },
            onOpenCounter = {
                detail = null
                if (type == QuickLogType.FETAL) onFetal() else onContraction()
            },
        )
    }

    // 单指标弹窗：保存 / 清空成功后由 store 版本号触发重读，这里不用再把合并表单的草稿整体重置
    // （合并表单现在只剩运动/饮食备注/备注，重置会把用户没保存的草稿冲掉）
    metric?.let { kind ->
        MetricEditDialog(
            app = app,
            kind = kind,
            dateStr = dateStr,
            row = record,
            onSaved = { },
            onDismiss = { metric = null },
        )
    }

    if (showPlan) {
        PlanEditDialog(
            app = app,
            dateStr = dateStr,
            onDismiss = { showPlan = false },
        )
    }

    // 自定义记录项的「记一笔」弹窗（第 231 轮）
    customTarget?.let { t ->
        CustomRecordDialog(
            app = app,
            type = t,
            dateStr = dateStr,
            onSaved = { },
            onDismiss = { customTarget = null },
        )
    }
}

/** 服务端会话里 count > 0 的条数（空壳会话不代表这一天） */
private fun positiveCount(arr: org.json.JSONArray?): Int =
    arr?.objects()?.count { (it.num("count") ?: 0.0) > 0.0 } ?: 0

/**
 * 离线兜底：本地库里这一天「有次数」的会话数（第 162 轮）。
 *
 * `contraction_session` / `fetal_movement_session` 在服务端是 append 表、**不进增量拉取**，
 * 所以本地只有 App 自己写过的那些会话 —— 网页端建的会话这里看不到。够用：它只用来回答
 * 「这一天有没有会话可看」，拿不到就退回「记一笔」，拿到就照常给「查看」。
 * 按当前档案过滤（本地表里存着所有档案的行，第 133 轮的教训）。
 */
private fun localSessionCounts(app: AppContainer, dateStr: String): Map<QuickLogType, Int> {
    // 第 251 轮真跑撞到的崩溃：还没有孕期档案时 `pregnancyId()` 会抛
    // `IllegalStateException("NAS 上还没有孕期数据…")`，而这个函数在记录页的协程里被调，
    // 整个记录页直接崩（统计子标签的「还没有孕期档案」空态也因此根本到不了）。
    // 没有档案就没有「这一天有会话」可言，返回 0 即可，别把异常当信号往上抛。
    val pid = runCatching { app.repo.pregnancyId() }.getOrNull()
        ?: return mapOf(QuickLogType.FETAL to 0, QuickLogType.CONTRACTION to 0)
    fun count(rows: List<Row>): Int = rows.count { r ->
        val rowPid = r.data.str("pregnancy_id") ?: pid
        rowPid == pid && (r.data.num("total_count") ?: 0.0) > 0.0
    }
    return mapOf(
        QuickLogType.FETAL to count(app.repo.fetalSessions(dateStr)),
        QuickLogType.CONTRACTION to count(app.repo.contractionSessions(dateStr)),
    )
}

/**
 * 「今日数据预览」的一张卡（网页端 `preview-card`：图标 + 彩色值 + 灰色标签）。
 * 颜色照抄 RecordView.vue 的 `--preview-color`，值/标签也逐条对齐。
 */
/**
 * 记录项显示管理条（第 229 轮）。真源 `RecordView.vue` 的 `.record-manage-bar{display:flex;
 * justify-content:space-between;gap:8px;padding:2px 8px 6px}`，两端 12px：
 * 左 `.record-manage-count{color:hint}`「显示 N / 42 个记录项」，右 `.record-manage-link{font-weight:600;
 * color:primary;padding:2px 4px}`「管理记录项」。全部关掉时左端换成「已隐藏全部记录项」。
 */
@Composable
private fun RecordManageBar(onManage: () -> Unit) {
    // 第 233 轮（跟上游 c605392）：计数直接用 RecordVisibility 的 computed（内置 42 + 已登记自定义），
    // 不再手工加 `CustomRecords.types.size` —— 关掉的自定义项也要从「显示 N」里减掉。
    val visible = RecordVisibility.visibleCount
    val total = RecordVisibility.total
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 8.dp, end = 8.dp, top = 2.dp, bottom = 6.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = if (visible == 0) "已隐藏全部记录项" else "显示 $visible / $total 个记录项",
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            color = RecInk3,
        )
        Text(
            // 第 257 轮（跟 cdce0a8）：右端从「管理记录项」改成「＋ 添加记录项」——
            // 网页端把这个入口定义成「从 42 项里挑」，App 照抄同一句，两台设备看到的字一样。
            text = "＋ 添加记录项",
            // 第 275 轮：第 274 轮实测这枚可点区只有 125px（480dpi ⇒ 41.7dp），不足 48dp。
            // 网页端 `.record-manage-link` 就是 40px 高的瘦链接，手机上按 §1「触控区 ≥48dp」补到 48dp，
            // 但保持右对齐、不把整条管理栏顶高（栏本身高度由这枚撑）。
            modifier = Modifier
                .heightIn(min = 48.dp)
                .widthIn(min = 48.dp)
                .clickable(onClick = onManage)
                .padding(horizontal = 4.dp, vertical = 14.dp),
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            fontWeight = FontWeight.SemiBold,
            color = Pj.c(0xFFC44680),
            textAlign = androidx.compose.ui.text.style.TextAlign.End,
        )
    }
}

private data class PreviewItem(
    val emoji: String,
    val value: String,
    val label: String,
    val color: Color,
    /** 是否走网页端线稿（第 230 轮：胎儿估重的 `⚖️` 是字符，不是体重那条线稿） */
    val lineIcon: Boolean = true,
    val type: String = "",
)

/** 单日概览保留复合值的完整单位；其余类别与记录列表共用格式化。 */
private fun previewItems(r: JSONObject?, weightUnit: String = WeightU.KG): List<PreviewItem> {
    if (r == null) return emptyList()
    val out = ArrayList<Pair<String, PreviewItem>>()
    fun add(type: String, item: PreviewItem) { out.add(type to item) }
    fun posNum(key: String): Double? = r.num(key)?.takeIf { it > 0.0 }
    // 自定义项排在概览最前面；沿用原始 id 做可见性过滤。
    CustomRecords.types.forEach { t ->
        val v = CustomRecords.valueOf(r, t.id) ?: return@forEach
        val hex = runCatching { Color(android.graphics.Color.parseColor(t.color)) }.getOrElse { Color(0xFF0EA5E9) }
        add(t.id, PreviewItem(t.icon, CustomRecords.displayValue(t, v, maxLen = Int.MAX_VALUE), t.name, hex, lineIcon = false))
    }
    posNum("weight")?.let {
        // 第 256 轮：预览跟着设备偏好单位（库里是 kg，`displayText` 换算成「120.4 斤」/「60.2 kg」）
        add("weight", PreviewItem("⚖️", WeightU.displayText(it, weightUnit), "体重", Pj.c(0xFFA78BFA)))
    }
    if (posNum("blood_pressure_systolic") != null || posNum("blood_pressure_diastolic") != null) {
        val sys = posNum("blood_pressure_systolic")?.let { trimNum(it) } ?: "--"
        val dia = posNum("blood_pressure_diastolic")?.let { trimNum(it) } ?: "--"
        add("blood_pressure", PreviewItem("🩺", "$sys/$dia", "血压", Pj.c(0xFFEF4444)))
    }
    val glucoseParts = buildList {
        posNum("blood_glucose_fasting")?.let { add("空腹${trimNum(it)}") }
        posNum("blood_glucose_1h")?.let { add("1h${trimNum(it)}") }
        posNum("blood_glucose_2h")?.let { add("2h${trimNum(it)}") }
    }
    if (glucoseParts.isNotEmpty()) {
        add("blood_glucose", PreviewItem("🩸", glucoseParts.joinToString(" ") + " mmol/L", "血糖", Pj.c(0xFFF59E0B)))
    }
    posNum("fetal_heart_rate")?.let {
        add("fetal_heart_rate", PreviewItem("❤️", "${trimNum(it)} bpm", "胎心", Pj.c(0xFFF472B6)))
    }
    val waistParts = buildList {
        posNum("bust")?.let { add("胸${trimNum(it)}") }
        posNum("waist")?.let { add("腰${trimNum(it)}") }
        posNum("hip")?.let { add("臀${trimNum(it)}") }
    }
    if (waistParts.isNotEmpty()) {
        add("waist", PreviewItem("📏", waistParts.joinToString(" ") + " cm", "三围", Pj.c(0xFF14B8A6)))
    }
    r.str("edema_level")?.let {
        val map = mapOf("none" to "无", "mild" to "轻度", "moderate" to "中度", "severe" to "重度")
        add("edema", PreviewItem("🦵", map[it] ?: it, "水肿", Pj.c(0xFF0EA5E9)))
    }
    r.str("vaginal_discharge")?.let {
        val map = mapOf("normal" to "正常", "more" to "偏多", "abnormal" to "异常")
        add("discharge", PreviewItem("💧", map[it] ?: it, "分泌物", Pj.c(0xFF06B6D4)))
    }
    r.str("skin_condition")?.let {
        val map = mapOf(
            "normal" to "正常", "stretch_marks" to "妊娠纹", "itchy" to "瘙痒", "melasma" to "色素沉着",
        )
        add("skin", PreviewItem("✨", map[it] ?: it, "皮肤", Pj.c(0xFFD946EF)))
    }
    r.str("urination_frequency")?.let {
        val map = mapOf("normal" to "正常", "frequent" to "尿频", "painful" to "尿痛")
        add("urination", PreviewItem("🚻", map[it] ?: it, "排尿", Pj.c(0xFF22D3EE)))
    }
    r.intOrNull("mood")?.let { m ->
        val note = r.str("mood_note")?.take(8) ?: ""
        // 网页端心情卡固定用 😊 当图标（值里再带一个心情 emoji）—— 照抄，不自己改成随心情变
        add("mood", PreviewItem("😊", (moodEmojiOf(m) + if (note.isNotBlank()) " $note" else ""), "心情", Pj.c(0xFFF87171)))
    }
    // 早孕激素三项（第 229 轮）：网页端 `if (r.progesterone) ...`，单位不同、色取 record-types
    posNum("progesterone")?.let {
        add("progesterone", PreviewItem("🧪", "${trimNum(it)} ng/mL", "孕酮", Pj.c(0xFFD946EF)))
    }
    posNum("estradiol")?.let {
        add("estradiol", PreviewItem("🌸", "${trimNum(it)} pg/mL", "雌二醇", Pj.c(0xFFEC4899)))
    }
    posNum("lh")?.let {
        add("lh", PreviewItem("🧫", "${trimNum(it)} mIU/mL", "促黄体生成素", Pj.c(0xFFF97316)))
    }
    // 第 230 轮：7 项产检 / B超 + 6 项化验（文案照 `RecordView.vue` 的 previewItems）。
    // ⚠️ 脐动脉S/D 这里**只显示数字**（网页预览卡是 `String(r.umbilical_sd)`，列表行才带 `S/D ` 前缀）；
    //    胎儿估重的 ⚖️ 是字符，不走体重那条线稿（lineIcon=false）。
    // 第 267 轮（上游 `7b09b31`）：孕囊预览 `r.gestational_sac + ' mm'`，排在这组首位。
    // 第 319 轮（NAS v0.0.40）：库里还可能存了报告单原文三径 `gestational_sac_size`（如 14×13×10）——
    // 网页预览是 `sacDisplay(r.gestational_sac_size, r.gestational_sac)`：**有大小先显示大小**，没有才显示平均直径。
    val sacSize = r.str("gestational_sac_size")?.trim()?.takeIf { it.isNotEmpty() }
    val sacMean = posNum("gestational_sac")
    if (sacSize != null || sacMean != null) {
        val sacText = if (sacSize != null) "$sacSize mm" else "${trimNum(sacMean!!)} mm"
        add("gestational_sac", PreviewItem("🫧", sacText, "孕囊", Pj.c(0xFFEC4899)))
    }
    posNum("fundal_height")?.let {
        add("fundal_height", PreviewItem("📐", "${trimNum(it)} cm", "宫高", Pj.c(0xFF0EA5E9)))
    }
    posNum("abdominal_girth")?.let {
        add("abdominal_girth", PreviewItem("🎯", "${trimNum(it)} cm", "腹围", Pj.c(0xFF14B8A6)))
    }
    r.str("fetal_position")?.takeIf { it.isNotBlank() }?.let {
        add("fetal_position", PreviewItem("👶", it, "胎位", Pj.c(0xFF6366F1)))
    }
    posNum("cervical_length")?.let {
        add("cervical_length", PreviewItem("📏", "${trimNum(it)} mm", "宫颈长度", Pj.c(0xFF8B5CF6)))
    }
    posNum("amniotic_fluid_index")?.let {
        add("amniotic_fluid_index", PreviewItem("💧", "${trimNum(it)} cm", "羊水指数", Pj.c(0xFF06B6D4)))
    }
    posNum("umbilical_sd")?.let {
        add("umbilical_sd", PreviewItem("🔄", trimNum(it), "脐动脉S/D", Pj.c(0xFFF97316)))
    }
    posNum("fetal_weight_est")?.let {
        add(
            "fetal_weight_est",
            PreviewItem("⚖️", "${trimNum(it)} g", "胎儿估重", Pj.c(0xFFEC4899), lineIcon = false),
        )
    }
    posNum("hemoglobin")?.let {
        add("hemoglobin", PreviewItem("🩸", "${trimNum(it)} g/L", "血红蛋白", Pj.c(0xFFEF4444)))
    }
    posNum("tsh")?.let {
        add("tsh", PreviewItem("🦋", "${trimNum(it)} mIU/L", "促甲状腺激素", Pj.c(0xFFD946EF)))
    }
    posNum("ferritin")?.let {
        add("ferritin", PreviewItem("🧲", "${trimNum(it)} ng/mL", "铁蛋白", Pj.c(0xFFF59E0B)))
    }
    posNum("vitamin_d")?.let {
        add("vitamin_d", PreviewItem("☀️", "${trimNum(it)} ng/mL", "维生素D", Pj.c(0xFFEAB308)))
    }
    posNum("hba1c")?.let {
        add("hba1c", PreviewItem("🍬", "${trimNum(it)} %", "糖化血红蛋白", Pj.c(0xFFF43F5E)))
    }
    posNum("bile_acid")?.let {
        add("bile_acid", PreviewItem("🧪", "${trimNum(it)} μmol/L", "总胆汁酸", Pj.c(0xFFA855F7)))
    }
    val known = out.mapTo(hashSetOf()) { it.first }
    for (cat in RECORD_CATEGORIES) {
        if (cat.type in known || !categoryHasData(cat.type, r)) continue
        val value = categoryPreview(cat.type, r, weightUnit = weightUnit)
        if (value.isNotBlank()) add(cat.type, PreviewItem(cat.emoji, value, cat.label, cat.color, cat.lineIcon))
    }
    return out.filter { RecordVisibility.isVisible(it.first) }.map { (type, item) -> item.copy(type = type) }
}

@Composable
internal fun StatsDayOverview(
    data: JSONObject?, weightUnit: String, day: String,
    onDay: (String) -> Unit, onEdit: (String) -> Unit,
    metricKeys: Set<String>, onMetric: (String) -> Unit,
) {
    var expanded by remember(day) { mutableStateOf(false) }
    val today = Dates.today()
    val date = runCatching { LocalDate.parse(day) }.getOrDefault(today)
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("全天概览", Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.Bold, color = RecInk)
        TextButton(onClick = { onEdit(day) }) { Text("编辑这天") }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = { onDay(date.minusDays(1).toString()) }) { Text("前一天") }
        TextButton(onClick = { onDay(today.toString()) }, enabled = date != today) {
            Text(if (date == today) "今天" else "回到今天")
        }
        TextButton(onClick = { onDay(date.plusDays(1).toString()) }, enabled = date < today) { Text("后一天") }
    }
    // `CustomRecords.rev`：改定义/删自定义项时当天 JSON 没变，必须再挂这个计数才会重算；
    // `RecordVisibility.hidden`：关掉某项后预览也要立刻少一张（第 233 轮）。
    val items = remember(data?.toString(), CustomRecords.rev, RecordVisibility.hidden, weightUnit) {
        previewItems(data, weightUnit)
    }
    if (items.isEmpty()) {
        Text("这一天暂无可展示的指标", Modifier.padding(12.dp), color = RecInk2, fontSize = 14.sp)
        return
    }
    val widthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp
    val scale = androidx.compose.ui.platform.LocalDensity.current.fontScale
    val cols = when { scale >= 1.45f -> 1; widthDp >= 640 -> 4; else -> 2 }
    val aliases = mapOf(
        "blood_pressure" to "bp", "blood_glucose" to "glucose", "temperature" to "temp",
        "fetal_movement" to "fm", "fetal_heart_rate" to "fhr", "waist" to "girth",
    )
    Column(
        Modifier.fillMaxWidth().padding(top = 2.dp, bottom = 6.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        (if (expanded) items else items.take(4)).chunked(cols).forEach { rowItems ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                rowItems.forEach { item ->
                    val metric = aliases[item.type] ?: if ("custom_${item.type}" in metricKeys) "custom_${item.type}" else item.type
                    val link = metric in metricKeys
                    Surface(
                        modifier = Modifier.weight(1f).clickable(onClickLabel = if (link) "查看趋势" else "查看当日记录") {
                            if (link) onMetric(metric) else onEdit(day)
                        },
                        shape = RoundedCornerShape(12.dp),
                        color = RecCard,
                        border = BorderStroke(1.dp, RecLine),
                    ) {
                        Column(Modifier.fillMaxWidth().heightIn(min = 84.dp).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Box(Modifier.background(item.color.copy(alpha = .13f), RoundedCornerShape(8.dp)).padding(5.dp)) {
                                    RecordGlyph(item.emoji, iconSize = 18.dp, fontSize = 18.sp, lineIcon = item.lineIcon)
                                }
                                Text(item.label, Modifier.weight(1f), color = RecInk2, fontSize = 13.sp, lineHeight = 17.sp)
                                if (link) Text("↗", color = RecPrimary)
                            }
                            Text(item.value, fontSize = if (item.value.length > 14) 14.sp else 16.sp,
                                lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = RecInk)
                        }
                    }
                }
                repeat(cols - rowItems.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        if (items.size > 4) TextButton(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth()) {
            Text(if (expanded) "收起概览" else "展开全部 ${items.size} 项")
        }
    }
}

private fun trimNum(v: Double): String =
    if (v % 1.0 == 0.0) v.toInt().toString() else String.format(java.util.Locale.CHINA, "%.1f", v)

private fun LocalDate.toLocalText(): String = Dates.md(this)
