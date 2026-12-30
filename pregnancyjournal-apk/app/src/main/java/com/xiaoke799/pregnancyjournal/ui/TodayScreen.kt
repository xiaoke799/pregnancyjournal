package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Clinical
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Gestation
import com.xiaoke799.pregnancyjournal.data.Postpartum
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.WeightU
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.flag
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOf
import com.xiaoke799.pregnancyjournal.net.failKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

private data class TodayModel(
    val gestation: Gestation,
    val babyName: String?,
    val daily: Row?,
    val plans: List<Row>,
    val takenPlanIds: Set<String>,
    /** 产后第几天（分娩当天 = 1）；没填分娩日期时为 null —— 口径见 data/Postpartum */
    val postpartumDay: Int?,
    /** 分娩日期 / 方式：首页 hero 的产后副信息「12-08 分娩 · 顺产」 */
    val deliveryDate: String?,
    val deliveryType: String?,
    /** 准备清单进度（`checklist_progress`，本地按 checklist_item 现算，勾完立刻变） */
    val checklist: ChecklistProgress,
    /** 本地今天的胎动 / 宫缩会话汇总（第 191 轮）：断网记完，首页靠它说话 */
    val fmLocal: LocalSessions,
    val ctLocal: LocalSessions,
)

@Composable
fun TodayScreen(
    app: AppContainer,
    onRecord: () -> Unit,
    onStats: () -> Unit,
    onContraction: () -> Unit,
    onFetal: () -> Unit,
    onDosePlan: () -> Unit,
    onExercise: () -> Unit,
    onPostpartum: () -> Unit,
    onWeeklyDetail: (Int?) -> Unit,
    onCheckup: () -> Unit,
    onChecklist: () -> Unit,
    onDiet: () -> Unit,
    onDiary: () -> Unit,
    onSettings: () -> Unit,
) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    // 第 256 轮：体重单位偏好（今日健康卡与成长曲线右轴都跟着它走）
    val weightUnit by app.prefs.weightUnitFlow.collectAsStateWithLifecycle()
    val today = rememberDoseDay()
    val ctx = androidx.compose.ui.platform.LocalContext.current

    // 第 231 轮：首页也要拉一次自定义记录项定义（网页端 `DashboardView.onMounted` 的
    // `loadCustomRecordTypes()`）—— 否则「今天已记录」里认不出自定义条目。
    androidx.compose.runtime.LaunchedEffect(Unit) { CustomRecords.refresh(app.api) }

    val model = remember(version, today) {
        // 只算「按医嘱今天该服」的：起止日期 / 起止孕周 / 频率都要满足（与网页端同一口径）
        val plans = app.repo.doseDueOn(today)
        val daily = app.repo.daily(today)
        val pregnancy = app.repo.pregnancy()
        TodayModel(
            gestation = app.repo.gestation(),
            babyName = pregnancy?.data?.str("baby_name"),
            daily = daily,
            plans = plans,
            takenPlanIds = plans.mapNotNull { p ->
                if (app.repo.doseCheckin(p.id, today) != null) p.id else null
            }.toSet(),
            postpartumDay = Postpartum.dayIndex(pregnancy?.data?.str("delivery_date"), today),
            deliveryDate = pregnancy?.data?.str("delivery_date"),
            deliveryType = pregnancy?.data?.str("delivery_type"),
            // 网页端 `checklist_progress.total/checked/mandatory_*` 的口径就是 checklist_item 的这几列，
            // 本地这张表由同步维护，所以直接现算：勾完一项进度条立刻动，不用等下一次 pull。
            checklist = checklistProgress(app.repo.checklistItems()),
            // 断网数完胎动 / 计时完宫缩，本地条件「本机会话 → 当天汇总」先算好：
            // 首页卡不必等 push 成功、再等一次 pull 才看得见自己刚记的东西（第 191 轮）。
            // 只认 outbox 里还排队的那些会话 —— 已上 NAS 的会随 pull 进汇总列，重复算会数两遍。
            fmLocal = localFetalSessions(app.repo.fetalSessions(today)) { id ->
                app.store.hasPending("fetal_movement_session", id)
            },
            ctLocal = localContractionSessions(app.repo.contractionSessions(today)) { id ->
                app.store.hasPending("contraction_session", id)
            },
        )
    }
    // 产后：首页看板、「本周变化」都换口径（DashboardView.vue 的 isPostpartum 分支）
    // 第 255 轮：判定条件从「算得出第几天」改成「档案里有分娩日期」——
    // 分娩日期是坏值时 dayIndex 为 null（上游 countdown() 同样返回 null），
    // 只看 day>=1 会把一个已经生了的人退回「距离预产期」。
    val hasDelivery = !model.deliveryDate.isNullOrBlank()
    val postpartum = hasDelivery && (model.postpartumDay ?: 0) >= 1

    // 今日用药的 taken：服务端为准（GET /dose-today），与「用药 / 补充」页共用同一份实现，
    // 否则家人在网页端打的卡在首页永远显示「待服」。
    val doseTaken = rememberDoseTaken(app, today)
    val doseScope = rememberCoroutineScope()
    // 首页这张卡也要显示读没读到 / 打卡在途（第 253 轮：两处同一份状态，口径不许分叉）
    val doseState = doseTaken.state.value
    val doseBusy = doseTaken.busy.value

    // 网页端 weeklyCurrentWeek：备孕期 / 没档案时没有当前周（卡里退化成一行引导文案）
    val weeklyWeek: Int? = if (!model.gestation.known || model.gestation.stage == "preparing") {
        null
    } else {
        model.gestation.weeks.coerceIn(WeeklyDev.MIN_WEEK, WeeklyDev.MAX_WEEK)
    }

    // 首页「服务端那一份」数据：与网页端同一个 `GET /dashboard`（DashboardView.vue 的 dashboardData）。
    //   · 工具卡：会话条数与「计时中」见 routes/dashboard.js 214–237 行 ——
    //     `total_count > 0` 的会话才算 1 次（空壳会话不算），今天还有 end_time 为空的宫缩会话才算「计时中」；
    //   · 最近产检：`last_checkup`（is_completed = 1 里按 checkup_date 倒序的第一条，
    //     服务端还会按 notes 里的 [cs_00X] 回填名字/周数，App 不重复这套逻辑）；
    //   · 宝宝成长曲线：`fetal_development_curve`（4–40 周的体重）+ `development`（本周三个 chip）
    //     + `weight_history`（妈妈体重点，按 LMP 折算成孕周后叠在第二条轴上）；
    //   · 产检建议：`recommended_todos`（当前周 ± 前 2 / 后 4 周内没做完的标准排期，最多 5 条）。
    // 取不到（没配对 / 断网）就用默认空值 —— 各块自己退化，卡片照常显示 daily_record 里的「今日 N 次」。
    var dash by remember { mutableStateOf(HomeDash()) }
    // 第 275 轮：区分「还在读」与「读完了但没有」—— 提醒看板的空态只在后者出现。
    // 冷启动/回前台时 `GET /dashboard` 往往要几百毫秒到几秒，这段时间里看板不能冒充「暂无提醒」。
    var dashTried by remember { mutableStateOf(false) }
    // 第 279 轮：读失败要能分档（断网 / NAS 5xx / 4xx / 令牌失效 / 时钟偏差）并当场能点「重试」。
    // 以前 `runCatching{}.getOrDefault(HomeDash())` 把异常整个吞掉，看板只能写一句
    // 「断网或 NAS 不可用」—— 用户看不出该「等联网」还是该「去设置页重配对」，也没地方点第二次。
    // 现在把档位与 4xx 的 message 留下来，交给 `FailLine` 出文案；`dashKick` 是「再读一次」的触发器。
    var dashFail by remember { mutableStateOf<FailKind?>(null) }
    var dashDetail by remember { mutableStateOf<String?>(null) }
    var dashKick by remember { mutableStateOf(0) }
    LaunchedEffect(today, version, dashKick) {
        // 重试时先回到「正在读取」，否则失败行会原地挂着，看不出这次有没有真在读
        dashTried = false
        dashFail = null
        dashDetail = null
        var err: Throwable? = null
        dash = withContext(Dispatchers.IO) {
            runCatching {
                val pid = app.repo.pregnancyId()
                val data = app.api.dashboard(pid)
                HomeDash(
                    tools = ToolStats(
                        fmSessions = data.optInt("fetal_movement_sessions"),
                        // 第 181 轮：胎动卡也认服务端同一份判据（`session-carry`），与宫缩卡同源
                        fmActive = data.optBoolean("fetal_active", false),
                        fmStaleHm = data.optJSONObject("fetal_stale")
                            ?.str("close_at_hms")?.take(5)?.takeIf { it.isNotBlank() },
                        fmStaleIdle = data.optJSONObject("fetal_stale")?.intOrNull("idle_minutes"),
                        ctSessions = data.optInt("contraction_sessions"),
                        ctActive = data.optBoolean("contraction_active", false),
                        // 还挂着但已停下（空转 > 2 小时，第 179 轮）：服务端给同一份结论
                        ctStaleHm = data.optJSONObject("contraction_stale")
                            ?.str("close_at_hms")?.take(5)?.takeIf { it.isNotBlank() },
                        ctStaleIdle = data.optJSONObject("contraction_stale")?.intOrNull("idle_minutes"),
                        // 第 182 轮：当天汇总列里「不在会话明细里」的次数（手填/改过）——
                        // 与网页端同一个算法（服务端 `daily-rollup.manualDiff()`），App 只拼字
                        fmManual = data.optInt("fetal_manual_count"),
                        ctManual = data.optInt("contraction_manual_count"),
                    ),
                    lastCheckup = data.optJSONObject("last_checkup"),
                    curve = jsonList(data.optJSONArray("fetal_development_curve")).mapNotNull { o ->
                        o.intOrNull("week")?.let { CurvePoint(it, o.num("weight_g") ?: 0.0) }
                    },
                    development = data.optJSONObject("development")?.let { o ->
                        DevBrief(
                            size = o.str("size").orEmpty(),
                            weight = o.str("weight").orEmpty(),
                            lengthCm = o.num("length_cm"),
                            lengthLabel = o.str("length_label").orEmpty(),
                        )
                    },
                    motherWeights = motherWeights(
                        history = jsonList(data.optJSONArray("weight_history")),
                        lmp = data.optJSONObject("pregnancy")?.str("last_period_date"),
                    ),
                    recommended = jsonList(data.optJSONArray("recommended_todos")).map { o ->
                        RecommendedCheckup(
                            name = o.str("name").orEmpty(),
                            mandatory = o.optBoolean("is_mandatory", true),
                            weekRange = o.str("week_range").orEmpty(),
                            dueHint = o.str("due_hint").orEmpty(),
                            daysUntil = o.intOrNull("days_until"),
                        )
                    },
                    // 提醒看板：服务端把待办表 + 历史计划 + 产检提醒 + 自定义产检并成一份 today_todos
                    // （routes/dashboard.js 477–498 行），App 本地只有待办表，其余几种从这里补。
                    todos = jsonList(data.optJSONArray("today_todos")).mapNotNull { o ->
                        val id = o.str("id") ?: return@mapNotNull null
                        BoardTodo(
                            id = id,
                            title = (o.str("name") ?: o.str("title")).orEmpty(),
                            date = o.str("trigger_date")?.take(10),
                            time = o.str("trigger_time")?.take(5)?.takeIf { it.isNotBlank() },
                            days = o.intOrNull("days_until"),
                            type = o.str("type").orEmpty(),
                            reminderType = o.str("reminder_type"),
                            completed = o.optInt("is_completed", 0) == 1,
                        )
                    },
                    // 首页底部「核心功能」里「记录」卡的状态文案（`dashboard.js` 201/534 行：
                    // `has_today_record = !!(今天那条 daily_record)`，布尔值）
                    hasTodayRecord = data.optBoolean("has_today_record", false),
                    // 第 191 轮：拿到了就是拿到了 —— 工具卡的「0 次会话」才有资格被当成事实
                    loaded = true,
                )
            }.getOrElse { e ->
                err = e
                HomeDash()
            }
        }
        // 失败档位留在主线程写（异常对象不跨线程传，只传档位与 message 两个不可变值）
        val fail = err
        dashFail = fail?.failKind()
        dashDetail = fail?.message
        // 无论成功失败，这趟请求都算「读完了」：后面看板才能把「读失败」和「还没开始读」分开
        dashTried = true
    }
    // 「记一笔」小弹窗：与记录页共用 QuickLog.kt 那一份（字段 / 校验 / 追加·改为 全是同一实现）
    var quickLogType by remember { mutableStateOf<QuickLogType?>(null) }

    // 第 380 轮：`daily_record` 里解不开的密文行会被移出 `sync_row`（L-653），首页只读 `daily(today)`
    // 拿不到就是 null —— 只剩「今天还没记录」的空态，用户会以为记录丢了。这里按整表计数摆一条红条
    // （首页只看今天，但坏掉的那一行可能正是今天；不谎报「今天到底有没有」）。
    val unreadDays = remember(version) { app.store.unreadableCountOf("daily_record") }

    // 第 210 轮按网页 430 真值改：`.dashboard-view{padding:10px}`（原来是 16dp），
    // 卡与卡之间的间隙也不统一 —— 网页是「首屏看板 0、周变化卡 `margin-bottom:16`、
    // 用药卡 `margin-bottom:16`、运动/月子入口 `margin-top:16`、工具行 `margin-top:10`、
    // `.section{margin-top:14}`」几套 margin 叠出来的，不是一个 gap 能表达，
    // 所以这里改成 spacedBy(0) + 逐处置 `Spacer`（值见每处注释里的 CSS）。
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(0.dp),
    ) {
        item { HomeHero(model, today, onRecord, onStats) }

        // 第 458 轮（主线）：首页常驻的「待同步 / 上次成功同步」一行。
        // §5 的可见性要求是「首页或设置页常驻」，此前只有设置页有（要滑两屏才看得到），
        // 首页连一条都没有 —— 断网时记了一堆，用户在首页看不到「还没传到 NAS」。
        item { HomeSyncStrip(app) }

        if (unreadDays > 0) {
            item(key = "unread") {
                UnreadRowsBanner(
                    count = unreadDays,
                    what = "天的身体记录（体重 / 血压 / 血糖等）",
                    modifier = Modifier.padding(top = 8.dp),
                    onRepull = {
                        app.store.dropUnreadableRows()
                        app.sync.syncNow()
                    },
                    lastRepull = app.store.meta(com.xiaoke799.pregnancyjournal.data.META_UNREAD_REPULL_LAST),
                )
            }
        }

        item(key = "today-records") {
            Spacer(Modifier.height(10.dp))
            TodayRecordSection(daily = model.daily, weightUnit = weightUnit, onRecord = onRecord)
            Spacer(Modifier.height(12.dp))
        }
        // 网页端「本周变化」卡：孕期看胎宝（宝宝/妈妈两行摘要），产后换成「产后恢复 · 第 N 周」周提示
        if (!postpartum) {
            val week = weeklyWeek
            item {
                WeeklyEntryCard(
                    week = week,
                    babyTeaser = week?.let { WeeklyDev.babyTeaser(ctx, it) }.orEmpty(),
                    momTeaser = week?.let { WeeklyDev.momTeaser(ctx, it) }.orEmpty(),
                    onClick = { onWeeklyDetail(week) },
                )
            }
        } else {
            val weekTip = Postpartum.weekTip(model.postpartumDay)
            if (weekTip != null) {
                item { PostpartumWeeklyCard(model.postpartumDay ?: 0, weekTip, onPostpartum) }
            }
        }

        // 网页端顺序（DashboardView.vue 模板 51–157 行）：今日用药 → 提醒看板 → 运动入口 →
        // 月子入口 → 宫缩 / 胎动工具卡 → 今日记录。此前 App 把用药 / 提醒放在今日记录之后，
        // 还多一行安卓自有「记一笔 / 宫缩 / 胎动 / 日记」快捷行 —— 快捷行已被下面的
        // 工具卡取代（两张卡自带「记一笔」小弹窗，整卡可点进计时器 / 计数器）。
        item { Spacer(Modifier.height(16.dp)) }   // 周变化卡 `margin-bottom:16px`
        item {
            DoseTodayCard(
                app = app, today = today, handle = doseTaken,
                items = model.plans,
                taken = doseState,
                busyIds = doseBusy,
                timesOf = { app.repo.planTimes(it.data) },
                onToggle = { plan ->
                    toggleDoseOptimistic(app, doseTaken, plan.id, today, ctx, doseScope)
                },
                onRetry = { doseTaken.retry() },
                emptyText = "今天没有按医嘱要服的药品 / 补充剂。",
                manageAction = {
                    Text(
                        "管理 ›",
                        // 网页端 .dose-manage 是 12.5/600，不是 labelLarge 的 14
                        fontSize = 12.5.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable(onClick = onDosePlan),
                    )
                },
            )
        }

        item { Spacer(Modifier.height(16.dp)) }   // 今日用药卡 `margin-bottom:16px`
        item {
            ReminderBoardCard(
                app,
                serverTodos = dash.todos,
                postpartum = postpartum,
                serverLoading = !dashTried,
                // 第 279 轮：布尔改成档位 —— 看板据此出分档文案，并给「重试」（点了重读 /dashboard）
                serverFail = if (dashTried) dashFail else null,
                serverDetail = dashDetail,
                onRetryDash = { dashKick++ },
            )
        }

        // 网页端首页的 .eg-entry-card：运动指南入口（首页是唯一入口，不占底部 tab）
        item { Spacer(Modifier.height(16.dp)) }   // `.eg-entry-card{margin-top:16px}`
        item {
            ExerciseEntryCard(
                postpartum = postpartum,
                onClick = onExercise,
            )
        }

        // 月子入口（DashboardView.vue 的 .pp-entry-card）：底部 8 个 tab 已到极限，
        // 手机端不给月子单开 tab，这一张卡就是唯一入口。
        item { Spacer(Modifier.height(16.dp)) }   // `.pp-entry-card` 沿用 eg 卡 `margin-top:16px`
        item {
            PostpartumEntryCard(
                day = model.postpartumDay,
                // 分娩日期有值但算不出天数 = 那条日期是坏值（第 255 轮）：
                // 副行不能再说「记下分娩日期」，得说「去改分娩日期」。
                deliveryBad = !model.deliveryDate.isNullOrBlank() && model.postpartumDay == null,
                onClick = onPostpartum,
            )
        }

        // 网页端 `.tool-row v-if="!isPostpartum"`：产后藏掉这两张卡（已经没有胎动可数，
        // 宫缩计时器算的是产程，留着只会误导）。
        if (!postpartum) {
            // 第 191 轮：服务端 /dashboard（拿到就用它）+ 本地今天的会话（本机离线记的）合并成一份；
            // 数字对象也换成 `cardDaily` —— 断网刚记完、服务端 rollup 还没跑时，先按同一口径把空格补上
            val fmLocal = model.fmLocal
            val ctLocal = model.ctLocal
            val cardTools = mergeToolStats(dash.tools, dash.loaded, fmLocal, ctLocal)
            val cardValues = cardDaily(model.daily?.data, fmLocal, ctLocal)
            item { Spacer(Modifier.height(10.dp)) }   // `.tool-row{margin-top:10px}`
            item {
                ToolRow(
                    daily = cardValues,
                    tools = cardTools,
                    weeks = if (model.gestation.known) model.gestation.weeks else null,
                    // 第 282 轮：`/dashboard` 没读到 ⇒ 卡上的数只有本机那份，措辞要说出来
                    localOnly = dashFail != null,
                    onFetal = onFetal,
                    onContraction = onContraction,
                    onQuickLog = { quickLogType = it },
                )
            }
        }


        // 网页端「宝宝成长曲线」（DashboardView.vue 249–265 行）：产后不显示 —— 曲线画的是胎儿身长体重，
        // 产后看「第 25 周 · 一个橡子南瓜」只会莫名其妙；一条曲线数据都没有时整块也不渲染。
        if (!postpartum && dash.curve.isNotEmpty()) {
            item { Spacer(Modifier.height(14.dp)) }
            item {
                GrowthCurveCard(
                    week = if (model.gestation.known) model.gestation.weeks else null,
                    dev = dash.development,
                    curve = dash.curve,
                    mother = dash.motherWeights,
                    weightUnit = weightUnit,
                )
            }
        }

        // 第 282 轮：读过但没读到（`dashFail`）时，这一块以前整块消失 —— 和「这周本来就没有曲线数据」
        // 长得一模一样。这里补一行说明，不给按钮（重试入口在提醒看板那张卡上，全页只留一个）。
        if (!postpartum && dash.curve.isEmpty() && dashFail != null) {
            item { Spacer(Modifier.height(14.dp)) }
            item {
                dashFail?.let {
                    // 两块都缺时只写一行 —— 同一件事说两遍等于噪音（口径见 Round 282 的注释）
                    DashMissingNote(
                        it,
                        if (dash.recommended.isEmpty()) "宝宝成长曲线与产检建议" else "宝宝成长曲线",
                        dashDetail,
                    )
                }
            }
        }

        // 网页端「产检建议」（267–293 行）：当前周 ± 前 2 / 后 4 周内还没做的标准排期，最多 5 条。
        // 产后隐藏（唐筛 / 大排畸这些已经过去了，留「4 天后」只会让人以为漏做；产后复查在月子页）。
        if (!postpartum && dash.recommended.isNotEmpty()) {
            item { Spacer(Modifier.height(14.dp)) }   // `.section{margin-top:14px}`
            item {
                RecommendedCheckupsCard(items = dash.recommended, onOpen = onCheckup)
            }
        }
        if (!postpartum && dash.recommended.isEmpty() && dash.curve.isNotEmpty() && dashFail != null) {
            item { Spacer(Modifier.height(8.dp)) }
            item { dashFail?.let { DashMissingNote(it, "产检建议", dashDetail) } }
        }

        // 网页端「准备清单」（DashboardView.vue 295–309 行）：必备进度条 + 「🔥 必备 X/Y 60% · 全部 A/B」，
        // 一条清单项都没有时整块不渲染（`v-if="checklistProgress && checklistProgress.total > 0"`）。
        if (model.checklist.total > 0) {
            item { Spacer(Modifier.height(14.dp)) }
            item {
                ChecklistProgressCard(progress = model.checklist, onOpen = onChecklist)
            }
        }

        // 网页端「最近产检」（311–324 行）：已完成产检里 checkup_date 最新的一条，右侧写当时孕周。
        // 产后也照常显示（网页端这一块没有 isPostpartum 条件）。
        dash.lastCheckup?.let { last ->
            item { Spacer(Modifier.height(14.dp)) }
            item {
                LastCheckupCard(last = last, onOpen = onCheckup)
            }
        }

        // 网页端首页最后一块「核心功能入口」（DashboardView.vue 326–355 行）：一排 5 张主题渐变小卡，
        // 卡上是「名字 + 一句状态」，点了就进对应的 tab（记录 / 饮食 / 日记 / 产检 / 设置）。
        // 此前 README 记的是「App 未做（待定）」，本轮按「逐屏对齐」的目标补上；不想要的话删掉这一个 item 即可回到旧样。
        item { Spacer(Modifier.height(14.dp)) }
        item {
            CoreFeaturesSection(
                // 网页端取 `dashboardData?.has_today_record`（断网时 dashboardData 为空 ⇒ 显示「今日未记录」）；
                // 手机本地就有今天那条 daily_record，补一个 `||` 让离线时也说得准（联网时两者等价）。
                hasTodayRecord = dash.hasTodayRecord || model.daily != null,
                // 网页端 `upcomingCheckupCount = recommendedTodos.filter(t => t.days_until == null || t.days_until >= 0).length`
                // （第 607 行），同一个 `recommended_todos` 列表 App 已经解析了，直接按同一口径数。
                upcomingCheckups = dash.recommended.count { it.daysUntil?.let { d -> d >= 0 } ?: true },
                onRecord = onRecord,
                onDiet = onDiet,
                onDiary = onDiary,
                onCheckup = onCheckup,
                onSettings = onSettings,
            )
        }

        // 网页端首页到此结束（今日记录之后是宝宝成长曲线 / 产检建议，那两块还差，见 README「剩余差异」）。
        item {
            EmptyHint(
                "数据只在家里这台 NAS 上。手机断网时照常记录，联网后自动补传。",
                Modifier.fillMaxWidth(),
            )
        }
    }

    // 「记一笔」小弹窗：首页锁日期（只记今天，不露日期选择器 —— 网页端首页传 `lock-date` 同理）。
    // 顶部先显示「这一天已记 …」再让用户选「追加 / 改为」，保存后 version 变 ⇒ 工具卡数字与
    // 今日记录宫格跟着刷新（网页端靠 `record-added` 事件重拉 dashboard，同一个效果）。
    quickLogType?.let { type ->
        QuickLogDialog(
            app = app,
            type = type,
            dateStr = today,
            existing = quickLogExisting(type, model.daily),
            note = model.daily?.data?.str("note").orEmpty(),
            // 首页只显示今天：日期锁死，给选择器只会让人改完看不到反馈
            lockDate = true,
            onDismiss = { quickLogType = null },
        )
    }
}

/**
 * 首页顶部看板——逐项对着 `DashboardView.vue` 的 `.countdown-card`（模板 3–27 行、CSS 1173–1278）。
 *
 * 两套口径同一条 DOM：孕期倒计预产期，填了分娩日期就换产后（`isPostpartum` 分支）：
 * - 孕期：`距离预产期`（过期则 `已过预产期`）→ 大号天数 + `天`，副行 `X周Y天 · 孕X期 · 预产期 MM-DD`；
 * - 产后：`产后第` → 大号产后天数 + `天`，副行 `还有 X 天出月子`（满 42 天则 `已满 42 天`）`·` `MM-DD 分娩 · 顺产`。
 * 底色按阶段取网页端 `.stage-*` 渐变（产后固定 `nursing` 薄荷绿），右下角三个白色半透明光斑照抄 `orb-1/2/3`。
 * 手机端取 `@media (max-width:480px)` 的尺寸：数字 44sp、单位 16sp、圆角 14dp、内边距 22/16/16。
 */
@Composable
private fun HomeHero(model: TodayModel, today: String, onRecord: () -> Unit, onStats: () -> Unit) {
    val g = model.gestation
    // 第 255 轮：有分娩日期就进产后配色（哪怕是坏值 —— 生了就是生了）；
    // 天数只有在日期合法时才算，算不出时看板显示「—」而不是 0。
    val hasDelivery = !model.deliveryDate.isNullOrBlank()
    val postpartum = hasDelivery && (model.postpartumDay ?: 0) >= 1
    // 分娩日期是坏值（有日期但算不出天数）也走产后配色：人已经生了，只是那天读不出来。
    val nursingTone = postpartum || (hasDelivery && model.postpartumDay == null)
    val palette = MaterialTheme.colorScheme
    val accent = if (nursingTone) palette.tertiary else palette.primary
    val progress = when {
        postpartum -> (model.postpartumDay ?: 0).toFloat() / Postpartum.TOTAL_DAYS
        g.known && !nursingTone -> g.totalDays / 280f
        else -> null
    }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(palette.surface)
        .background(Brush.linearGradient(listOf(accent.copy(alpha = .12f), Color.Transparent))).padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(today, fontSize = 12.sp, color = RecInk2)
            if (hasDelivery && model.postpartumDay == null) {
                // 分娩日期坏值：不编天数（上游 countdown() 也是 null），只给一句实情和出路。
                HeroCountdown(
                    label = "产后第",
                    number = "—",
                    metaLeft = "分娩日期读不出来，去月子页重新填写",
                    metaRight = model.deliveryDate ?: "",
                )
            } else if (postpartum) {
                val day = model.postpartumDay ?: 0
                val left = Postpartum.daysLeft(day) ?: 0
                HeroCountdown(
                    label = "产后第",
                    number = day.toString(),
                    metaLeft = if (left > 0) "还有 $left 天出月子" else "已满 ${Postpartum.TOTAL_DAYS} 天",
                    metaRight = buildString {
                        // 网页端 `dayjs(delivery_date).format('MM-DD') 分娩 · 方式` → 「12-08 分娩 · 顺产」
                        append(mdDash(model.deliveryDate))
                        append(" 分娩")
                        if (!model.deliveryType.isNullOrBlank()) append(" · ${model.deliveryType}")
                    },
                )
            } else if (g.known) {
                val pre = g.totalDays < 0
                val overdue = g.daysLeft < 0
                HeroCountdown(
                    label = when { pre -> "备孕期"; overdue -> "已过预产期"; else -> g.trimester },
                    number = when { pre -> ""; overdue -> (-g.daysLeft).toString(); else -> "孕 ${g.weeks} 周 ${g.days}" },
                    metaLeft = when { pre -> "距末次月经约 ${-g.totalDays} 天"; overdue -> ""; g.daysLeft == 0 -> "今天是预产期"; else -> "距预产期 ${g.daysLeft} 天" },
                    metaRight = g.dueDate?.let { "预产期 $it" } ?: "",
                )
            } else {
                HeroCountdown("孕期档案", "", "设置孕周后查看进度", "")
            }
        }
        // 右侧月兔仅作装饰，不占用文字的点击区域。
        val paper = palette.surface
        val ink = palette.onSurface
        Canvas(Modifier.size(84.dp)) {
            val u = size.minDimension / 100f
            fun point(x: Int, y: Int) = Offset(x * u, y * u)
            drawCircle(accent.copy(alpha = .33f), 40*u, point(49,51))
            drawCircle(paper, 34*u, point(61,37))
            drawOval(accent, point(39,20), Size(10*u,30*u))
            drawOval(accent, point(55,17), Size(10*u,30*u))
            drawCircle(paper, 23*u, point(52,53))
            for (x in listOf(42,62)) drawArc(ink, 0f, 180f, false, point(x-4,48), Size(8*u,6*u), style = androidx.compose.ui.graphics.drawscope.Stroke(1.6f*u))
            drawCircle(accent, 2*u, point(52,57))
            for (x in listOf(35,69)) drawCircle(accent.copy(alpha = .35f), 3*u, point(x,57))
            for (star in listOf(point(23,16),point(86,29),point(81,78))) {
                drawLine(accent, star-Offset(0f,5*u),star+Offset(0f,5*u),2*u)
                drawLine(accent, star-Offset(4*u,0f),star+Offset(4*u,0f),2*u)
            }
        }
        }
        if (progress != null) {
            Spacer(Modifier.height(12.dp))
            Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(accent.copy(alpha = .12f))) {
                Box(Modifier.fillMaxWidth(progress.coerceIn(0f,1f)).height(6.dp).background(accent, CircleShape))
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            androidx.compose.material3.Button(onClick = onRecord, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("去记录") }
            androidx.compose.material3.OutlinedButton(onClick = onStats, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("看统计") }
        }
    }
}

/** 孕期与产后共用的标题层级。 */
@Composable
private fun HeroCountdown(label: String, number: String, metaLeft: String, metaRight: String) {
    Text(label, fontSize = 13.sp, lineHeight = 20.sp, color = RecPrimary, fontWeight = FontWeight.SemiBold)
    if (number.isNotBlank()) {
        val compact = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp < 360 ||
            androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.15f
        Text("$number 天", fontSize = if (compact) 20.sp else 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.Bold, color = RecInk)
    }
    if (metaLeft.isNotBlank()) Text(metaLeft, fontSize = 14.sp, lineHeight = 20.sp, color = RecInk)
    if (metaRight.isNotBlank()) Text(metaRight, fontSize = 12.sp, lineHeight = 18.sp, color = RecInk2)
}

/**
 * `weekly-entry` 卡的产后态（`DashboardView.vue` 30–37 行）：「产后恢复」+ 右侧周次，
 * 下面一行 🌙 + 本周护理提示，末行「去月子页记录 ›」。点整卡进月子页。
 * 周提示文案与月子页同源（`object Postpartum.weekTip`），不在首页另写一份。
 */
@Composable
private fun PostpartumWeeklyCard(day: Int, tip: Pair<String, String>, onClick: () -> Unit) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(14.dp),
        color = Pj.c(0xFFFFFFFF),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 14.dp)) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "产后恢复",
                    lineHeight = 25.6.sp, fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    tip.first,
                    lineHeight = 20.8.sp, fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            Spacer(Modifier.height(4.dp))
            Row {
                Text("🌙", fontSize = 13.sp)
                Spacer(Modifier.width(6.dp))
                Text(
                    tip.second,
                    fontSize = 13.5.sp,
                    lineHeight = 21.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                "去月子页记录 ›",
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

/**
 * 首页「孕期运动指南」入口（DashboardView.vue 的 .eg-entry-card）：
 * 浅粉→浅蓝渐变横条，左侧 🤸、中间标题 + 一行说明、右侧箭头。
 * 产后说明文案换成「产后先从盆底肌和散步开始」（网页端同一个 isPostpartum 分支）。
 */
@Composable
private fun ExerciseEntryCard(postpartum: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(
                // 网页 `.eg-entry-card { background: linear-gradient(135deg, var(--bg-tint-pink,#f0ebfb),
                // var(--bg-tint-blue,#e8f2fb)) }`。第 219 轮：两端都是兜底 hex，真值 #FFF5FA → #F4F8FF
                // （原来抄兜底会让这张卡偏紫，深色下也走不到 tint 的深色值）。
                Brush.linearGradient(listOf(Pj.c(0xFFFFF5FA), Pj.c(0xFFF4F8FF))),
                RoundedCornerShape(12.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 第 216 轮：网页 430 实测 `.eg-entry-icon{font-size:28px}` 行盒 44.8（28×1.6）、
        // `.eg-entry-body strong{15px}` 行盒 24、`span{12px}` 行盒 19.2（+ margin-top 2），
        // 卡高 = pad28 + 24 + 2 + 19.2 = **73.2**。原来只给 fontSize，行盒继承 24 绝对值（L-328），
        // 说明行被撑到 24、卡高 78，比网页高 4.8dp。
        Text("🤸", fontSize = 28.sp, lineHeight = 44.8.sp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("孕期运动指南", fontSize = 15.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)
            Text(
                if (postpartum) "产后先从盆底肌和散步开始 · 别急着恢复孕前强度"
                else "根据孕周推荐适合的运动 · 科学助力顺产",
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                color = Pj.c(0xFF888888),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Text(
            "→",
            fontSize = 18.sp,
            lineHeight = 28.8.sp,
            fontWeight = FontWeight.Bold,
            // 网页 `.eg-entry-arrow{color:var(--lilac-ink)}` 430 实测 rgb(124,58,237) = #7C3AED；
            // 原来按令牌名猜成 #7C5CBF（更暗更灰），颜色差一档。
            color = Pj.c(0xFF7C3AED),
        )
    }
}

/**
 * 首页「月子」入口（DashboardView.vue 的 `.pp-entry-card`）：骨架同运动卡，
 * 底色换成暖米→薄荷（#FFF9EC → #F1FAF4），箭头用品牌色而不是紫。
 * 标题/说明与网页端 `ppEntryTitle / ppEntrySub` 同一套分支。
 */
@Composable
private fun PostpartumEntryCard(day: Int?, deliveryBad: Boolean = false, onClick: () -> Unit) {
    val title = if (day != null && day >= 1) "月子 · 产后第 $day 天" else "月子 · 产后恢复"
    val left = com.xiaoke799.pregnancyjournal.data.Postpartum.daysLeft(day) ?: 0
    val sub = when {
        deliveryBad -> "分娩日期读不出来，去月子页重新填写才能算天数"
        day == null || day < 1 -> "记下分娩日期，42 天倒计时 · 每天记恶露、伤口、体温和心情"
        left > 0 -> "还有 $left 天出月子 · 点进来记今天的恢复情况"
        else -> "已满 42 天 · 漏记的日子还能补"
    }
    Row(
        Modifier
            .fillMaxWidth()
            .background(
                Brush.linearGradient(listOf(Pj.c(0xFFFFF9EC), Pj.c(0xFFF1FAF4))),
                RoundedCornerShape(12.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 第 216 轮同运动卡：`.pp-entry-icon{28px}` 行盒 44.8、`strong{15px}` 24、`span{12px}` 19.2。
        // 430 实测这张卡高 **92.4** = pad28 + 24 + 2 + 38.4（说明行在 297.5px 宽里折成两行）；
        // 原来说明行每行 24 ⇒ 卡高 102，比网页高 9.6dp。
        Text("🌙", fontSize = 28.sp, lineHeight = 44.8.sp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)
            Text(
                sub,
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                color = Pj.c(0xFF888888),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Text(
            "→",
            fontSize = 18.sp,
            lineHeight = 28.8.sp,
            fontWeight = FontWeight.Bold,
            // 网页 `.pp-entry-card .eg-entry-arrow{color:var(--primary-color)}`，430 实测 rgb(196,70,128)
            color = MaterialTheme.colorScheme.primary,
        )
    }
}

// ===== 宫缩 / 胎动 工具卡（`DashboardView.vue` 模板 150–187 行 + CSS 1518–1574） =====

/**
 * 本地「还没上 NAS」的今天会话汇总（第 191 轮）—— 服务端 `daily-rollup` 那套口径在本地先算一遍。
 *
 * 为什么需要它：`fetal_movement_session` / `contraction_session` 是 **append 表**，
 * 不进 `GET /sync/pull` 的增量（见服务端 `services/sync-tables.js`）——
 * 本地这张表里只有**本机自己记**的会话。而本机记的会话在断网时恰恰最需要被首页认出来：
 * 孕妈刚数了 4 次胎动、点了结束、回首页，卡片原来写的是「今天还没记」
 * （本地汇总列没人写）或「（手填，无计时明细）」（`/dashboard` 取不到，会话条数归 0）。
 * 两个说法都是替数据编的假话。
 *
 * ⚠️ 只算**还在 outbox 里排队**的会话（`pending`）：已 push 的会话服务端已经有了，
 * 它写回 `daily_record` 之后会随 pull 下来 —— 两边都算就会把同一次胎动数两遍。
 */
private data class LocalSessions(
    /** 非空会话条数（`total_count > 0` 才算，与 `dashboard.js` 的 `COUNT(*) … AND total_count > 0` 同一条） */
    val sessions: Int = 0,
    /** 各会话 `total_count` 合计 */
    val count: Int = 0,
    /**
     * 胎动：各会话墙钟跨度**合计秒数**（第 192 轮）。这里故意留着秒不换算 ——
     * 服务端是「全部会话的秒加起来，最后取整一次」，本地若先各自取整再相加，
     * 3 次的会话（9 秒 → 取整 1 分钟）叠在服务端的 1 分钟上会变成 2 分钟，
     * 而服务端真值是 79 秒 → 1 分钟。差 1 分钟就是这么来的。
     */
    val seconds: Int = 0,
    /** 宫缩：Σ(avg_duration × 条数)，未取整（同 `daily-rollup` 的 durWeighted） */
    val durWeighted: Double = 0.0,
    /** 宫缩：持续那一侧的权重 Σ条数 */
    val durWeight: Int = 0,
    /** 宫缩：Σ(avg_interval × 条数)，未取整 */
    val intWeighted: Double = 0.0,
    /** 宫缩：间隔那一侧的权重 Σ条数 */
    val intWeight: Int = 0,
)

/** 一天的胎动会话汇总，按 `daily-rollup.summarizeFetalMovement` 同一套口径（含 12 小时上限与跨零点） */
private fun localFetalSessions(rows: List<Row>, pending: (String) -> Boolean): LocalSessions {
    var sessions = 0
    var count = 0
    var seconds = 0
    for (r in rows) {
        if (!pending(r.id)) continue
        val c = r.data.intOrNull("total_count") ?: 0
        if (c <= 0) continue
        sessions++
        count += c
        sessionSpanSeconds(r.data.str("start_time"), r.data.str("end_time"))?.let { seconds += it }
    }
    // 服务端：秒合计 → 分钟，不足 1 分钟但确实计时过记 1 分钟（列是整数，0 分钟看起来像坏了）。
    // 这里**不取整**，把秒原样交给 `cardDaily` —— 取整只能在「服务端分钟 × 60 + 本地秒」合起来之后做一次。
    return LocalSessions(sessions, count, seconds = seconds)
}

/** 一天的宫缩会话汇总，按 `daily-rollup.summarizeContraction` 的加权平均（2 条的会话不与 20 条的等权） */
private fun localContractionSessions(rows: List<Row>, pending: (String) -> Boolean): LocalSessions {
    var sessions = 0
    var count = 0
    var durWeighted = 0.0
    var durWeight = 0
    var intWeighted = 0.0
    var intWeight = 0
    for (r in rows) {
        if (!pending(r.id)) continue
        val c = r.data.intOrNull("total_count") ?: 0
        if (c <= 0) continue
        sessions++
        count += c
        r.data.num("avg_duration")?.let { durWeighted += it * c; durWeight += c }
        r.data.num("avg_interval")?.let { intWeighted += it * c; intWeight += c }
    }
    // 与 `summarizeContraction` 一样只累加**原始量**：权重的除法与两次取整都留到 `cardDaily`
    // 与服务端已有的那一份合并之后再做，否则 10.6 秒先被取成 11 秒，合并结果会跟着偏。
    return LocalSessions(
        sessions = sessions,
        count = count,
        durWeighted = durWeighted,
        durWeight = durWeight,
        intWeighted = intWeighted,
        intWeight = intWeight,
    )
}

/** `'HH:MM:SS'` → 当日秒数；非法返回 null（`daily-rollup.toSeconds`） */
private fun hmsSeconds(hms: String?): Int? {
    val s = hms?.trim().orEmpty()
    val m = Regex("""^(\d{1,2}):(\d{2})(?::(\d{2}))?$""").find(s) ?: return null
    val h = m.groupValues[1].toIntOrNull() ?: return null
    val mi = m.groupValues[2].toIntOrNull() ?: return null
    val sec = m.groupValues[3].takeIf { it.isNotEmpty() }?.toIntOrNull() ?: 0
    return h * 3600 + mi * 60 + sec
}

/**
 * 一次会话的墙钟跨度（秒）。跨零点按次日算（23:58→00:03 = 5 分钟）；
 * 超过 12 小时判「算不出来」—— 挂着没收尾的会话会被算成十几小时，
 * 真人一次计数不会超过 12 小时（服务端 `sessionSpanSeconds` 同一条）。
 */
private fun sessionSpanSeconds(start: String?, end: String?): Int? {
    val a = hmsSeconds(start) ?: return null
    val b = hmsSeconds(end) ?: return null
    val span = if (b >= a) b - a else b + 86400 - a
    return if (span > 12 * 3600) null else span
}

/**
 * 首页两张工具卡的数字来源（第 191 轮）。
 *
 * 网页端（`DashboardView.vue` 895–915 / 948–975 行）只有一条路：会话条数与手填差额全来自
 * `GET /dashboard`。App 多了一个网页端没有的常态 —— **断网**。原来 `/dashboard` 取不到就
 * `dash = HomeDash()`，会话条数、手填差额双双归 0，卡片于是走进 `else` 分支写
 * 「今日 4 次（手填，无计时明细）」：当天明明有一次 4 下胎动的会话（明细就在服务端），
 * 却被说成一次计时都没用过。这是**把「不知道」当成「没有」**，比算错更糟 —— 它替数据编了假话。
 *
 * 现在的口径：
 *   · 服务端拿到 `/dashboard` ⇒ 认它（与网页端同一份）；
 *   · 本地还有**排队没上 NAS** 的今天会话 ⇒ 叠加上去（它们确实还没进服务端的汇总列，
 *     不叠加就等于「刚数完的这回在首页不存在」）；
 *   · 两边都没有会话 ⇒ 只有服务端明确说「今天 0 次会话」时才敢写「手填」，
 *     断网时**不写**这句（未知不等于没有）。
 */
private fun mergeToolStats(
    server: ToolStats,
    serverLoaded: Boolean,
    fm: LocalSessions,
    ct: LocalSessions,
): ToolStats {
    val fmSessions = server.fmSessions + fm.sessions
    val ctSessions = server.ctSessions + ct.sessions
    // 有排队会话时，`*_manual_count`（记录 − 会话合计）已经解释不了眼前这串数字了：
    // 它是按「服务端已有的会话」算的差，而卡片此刻显示的是叠加后的次数 —— 干脆不写「含手填」
    val fmManual = if (fm.sessions > 0) 0 else server.fmManual
    val ctManual = if (ct.sessions > 0) 0 else server.ctManual
    return server.copy(
        fmSessions = fmSessions,
        fmManual = fmManual,
        // 「有据」= 服务端给了这一份，或本地今天确有排队中的本机会话
        fmKnown = serverLoaded || fm.sessions > 0,
        ctSessions = ctSessions,
        ctManual = ctManual,
        ctKnown = serverLoaded || ct.sessions > 0,
    )
}

/**
 * 卡片的数字对象：把**还没上 NAS** 的本地会话叠到已拉下来的汇总列上，
 * 让「记完立刻看见」与「push 之后在网页端看见」是同一个数。
 *
 * 胎动次数/用时是加法（服务端 rollup 就是各会话求和，用时按各会话墙钟跨度合计）；
 * 宫缩的持续/间隔是**按条数加权平均**（不是加法），所以按两边的条数配权重 ——
 * 与 `daily-rollup.summarizeContraction` 同一个算法，叠加后也不会把平均算成总和。
 *
 * ⚠️ 第 192 轮：**取整只在最后做一次**。服务端拿的是「当天全部会话的原始秒」，末尾
 * `Math.round(秒/60)`；App 原来拿的是「服务端已取整的分钟 + 本地会话各自取整的分钟」，
 * 两个取整相加，9 秒的会话能从 1 分钟变 2 分钟（服务端真值 79 秒 = 1 分钟）。
 * 所以本地只交原始量（秒 / 加权和），在这里和服务端那份合起来、再取整一次。
 * ⚠️ 服务端 push 成功后会自己重算一遍并随 pull 下来，这里的值只是过渡，最终以服务端为准。
 */
private fun cardDaily(daily: JSONObject?, fm: LocalSessions, ct: LocalSessions): JSONObject? {
    if (daily == null) return null
    if (fm.sessions == 0 && ct.sessions == 0) return daily
    val out = JSONObject(daily.toString())
    if (fm.sessions > 0) {
        val base = out.num("fetal_movement_count") ?: 0.0
        out.put("fetal_movement_count", base + fm.count)
        // 服务端那份存的是分钟（INTEGER），换算回秒再加本地秒，然后只取整一次
        if (fm.seconds > 0) {
            val baseMin = out.num("fetal_movement_duration") ?: 0.0
            val mergedSec = baseMin * 60.0 + fm.seconds
            // 不足 1 分钟但确实计时过记 1 分钟 —— 与 `summarizeFetalMovement` 同一条
            out.put("fetal_movement_duration", maxOf(1.0, Math.round(mergedSec / 60.0).toDouble()))
        }
    }
    if (ct.sessions > 0) {
        val baseCount = out.num("contraction_count") ?: 0.0
        out.put("contraction_count", baseCount + ct.count)
        if (ct.durWeight > 0) {
            val base = out.num("contraction_duration")
            val merged = if (base != null && baseCount > 0) {
                (base * baseCount + ct.durWeighted) / (baseCount + ct.durWeight)
            } else {
                ct.durWeighted / ct.durWeight
            }
            out.put("contraction_duration", Math.round(merged).toDouble())
        }
        if (ct.intWeight > 0) {
            val base = out.num("contraction_interval")
            val merged = if (base != null && baseCount > 0) {
                (base * baseCount + ct.intWeighted) / (baseCount + ct.intWeight)
            } else {
                ct.intWeighted / ct.intWeight
            }
            // 秒 → 分：先除 6 取整到 0.1 分钟再除 10（`summarizeContraction` 的 1 位小数口径）
            out.put("contraction_interval", Math.round(merged / 6.0) / 10.0)
        }
    }
    return out
}

/**
 * 首页从 `GET /dashboard` 拿的那一份：工具卡会话数、最近产检、宝宝成长曲线（曲线 + 本周摘要）、
 * 妈妈体重点、产检建议。一次请求拿全，取不到就整份用默认值（卡片各自按空态退化）。
 */
private data class HomeDash(
    val tools: ToolStats = ToolStats(),
    val lastCheckup: JSONObject? = null,
    val curve: List<CurvePoint> = emptyList(),
    val development: DevBrief? = null,
    val motherWeights: List<MotherWeight> = emptyList(),
    val recommended: List<RecommendedCheckup> = emptyList(),
    val todos: List<BoardTodo> = emptyList(),
    /** 今天有没有 daily_record（`has_today_record`，首页「核心功能 → 记录」卡的状态文案） */
    val hasTodayRecord: Boolean = false,
    /**
     * `/dashboard` 是否真拿到了（第 191 轮）。false = 断网 / 未配对 / 还没拉到，
     * 此时工具卡的会话条数与手填差额**无从得知**，不能按 0 当作事实去拼文案。
     */
    val loaded: Boolean = false,
)

/** `fetal_development_curve[]`：周次 → 胎儿体重（克）。X 轴用整条曲线的周次。 */
private data class CurvePoint(val week: Int, val weightG: Double)

/**
 * `development`（本周摘要，`dashboard.js` 271–287 行）：
 * size = 水果/物品比喻，weight = 已格式化好的人类可读串（`不足1g` / `13g` / `1.0kg` 由服务端决定，
 * App 不重新算），length_cm + length_label（≥22 周叫「身长」，更早叫「头臀长」）。
 */
private data class DevBrief(
    val size: String,
    val weight: String,
    val lengthCm: Double?,
    val lengthLabel: String,
)

/** `weight_history[]` 折算到孕周后的妈妈体重点（网页端 `growthChartOption` 647–651 行的 motherWeights） */
private data class MotherWeight(val week: Int, val weight: Double)

/** `recommended_todos[]`（`dashboard.js` 502–529 行）：按孕周给的产检建议，最多 5 条 */
private data class RecommendedCheckup(
    val name: String,
    val mandatory: Boolean,
    val weekRange: String,
    val dueHint: String,
    val daysUntil: Int?,
)

/**
 * 准备清单进度（网页端 `checklist_progress`，`routes/dashboard.js` 327–345 行）：
 * total / checked / mandatory_total / mandatory_checked 四个整数，
 * 百分比一律 `Math.round(x / y * 100)`，y = 0 时给 0（与 `dashboard.js` 同一算式）。
 */
private data class ChecklistProgress(
    val total: Int,
    val checked: Int,
    val mandatoryTotal: Int,
    val mandatoryChecked: Int,
) {
    val mandatoryPercent: Int
        get() = if (mandatoryTotal > 0) Math.round(mandatoryChecked * 100.0 / mandatoryTotal).toInt() else 0
}

/** 本地 checklist_item 现算（口径见 `dashboard.js` 的 SUM(CASE WHEN is_mandatory = 1 ...)） */
private fun checklistProgress(items: List<Row>): ChecklistProgress {
    val all = items.map { it.data }
    return ChecklistProgress(
        total = all.size,
        checked = all.count { it.intOrNull("is_checked") == 1 },
        mandatoryTotal = all.count { it.intOrNull("is_mandatory") == 1 },
        mandatoryChecked = all.count { it.intOrNull("is_mandatory") == 1 && it.intOrNull("is_checked") == 1 },
    )
}

/** `JSONArray` → `List<JSONObject>`（空 / 非对象元素直接跳过） */
private fun jsonList(arr: org.json.JSONArray?): List<JSONObject> {
    if (arr == null) return emptyList()
    return (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i) }
}

/**
 * 妈妈体重折算到孕周（`growthChartOption` 631–651 行）：
 * `week = floor((记录日 - 末次月经) / 7天)`，早于 LMP 的记录（diffDays < 0）丢掉 ——
 * 网页端就是 `if (diffDays >= 0)` 这一句，负天数会被 Math.floor 折成负数周，画到轴外面。
 * X 轴仍然用胎儿曲线的周次，所以最后按周对齐在渲染时做（这里只给「第几周 = 多少 kg」）。
 */
private fun motherWeights(history: List<JSONObject>, lmp: String?): List<MotherWeight> {
    val start = Dates.parseDate(lmp) ?: return emptyList()
    return history.mapNotNull { row ->
        val date = Dates.parseDate(row.str("date")) ?: return@mapNotNull null
        val weight = row.num("weight") ?: return@mapNotNull null
        val diffDays = java.time.temporal.ChronoUnit.DAYS.between(start, date).toInt()
        if (diffDays < 0) null else MotherWeight(diffDays / 7, weight)
    }
}

/** 今日会话统计：条数与「计时中」只认服务端的今日会话（见 TodayScreen 里的 LaunchedEffect） */
private data class ToolStats(
    val fmSessions: Int = 0,
    val ctSessions: Int = 0,
    /** 计数中：还有未结束的胎动会话，且最后一次胎动距现在 ≤ 2 小时（服务端 `fetal_active`，第 181 轮） */
    val fmActive: Boolean = false,
    /** 挂着但已停下：最后一次胎动的时刻 `HH:MM`（服务端 `fetal_stale`，第 181 轮） */
    val fmStaleHm: String? = null,
    val fmStaleIdle: Int? = null,
    /** 计时中：还有未结束的会话，且最后一次宫缩距现在 ≤ 2 小时（服务端 `contraction_active`） */
    val ctActive: Boolean = false,
    /** 挂着但已停下：最后一次宫缩的时刻 `HH:MM`（空转 > 2 小时，服务端 `contraction_stale`） */
    val ctStaleHm: String? = null,
    val ctStaleIdle: Int? = null,
    /** 当天次数里不在会话明细里的部分（手填 / 追加补记，服务端 `*_manual_count`，第 182 轮） */
    val fmManual: Int = 0,
    val ctManual: Int = 0,
    /**
     * 「会话条数与手填差额」是否有据（第 191 轮）：服务端 `/dashboard` 给到，或本地今天确有本机会话。
     * false = 断网且本地一条会话都没有 —— 此时**不能**写「（手填，无计时明细）」，
     * 那等于把「不知道」当成「没有」。
     */
    val fmKnown: Boolean = false,
    val ctKnown: Boolean = false,
)

/** 空转多久（人话）—— 与网页端 `idleText()` 逐字一致 */
private fun idleText(minutes: Int?): String {
    if (minutes == null || minutes < 1) return "不到 1 分钟"
    if (minutes < 60) return "$minutes 分钟"
    val h = minutes / 60
    val m = minutes % 60
    return if (m != 0) "$h 小时 $m 分" else "$h 小时"
}

/**
 * 胎动卡一行字（网页端 `fetalMovementStatText` 的同一份措辞）。
 * 第 181 轮补「计数中 / 上次计数停在 HH:MM」：与宫缩卡同源（服务端 `fetal_active` / `fetal_stale`），
 * 状态放最前、当日数字照常拼在后面。
 * 「N 次会话 · 共 M 次」只在 N > 1 时写 —— 一次会话时两个数字一样，写出来只会让人以为算重了。
 */
private fun statFetalMovement(
    d: JSONObject?,
    sessions: Int,
    active: Boolean = false,
    staleHm: String? = null,
    staleIdle: Int? = null,
    manual: Int = 0,
    known: Boolean = false,
    localOnly: Boolean = false,
): String {
    val c = d?.num("fetal_movement_count")
    val dur = d?.num("fetal_movement_duration")
    val stale = staleHm != null
    val staleHead = if (stale) "上次计数停在 $staleHm（已停 ${idleText(staleIdle)}）" else ""
    if (c == null && dur == null) {
        if (active) return "计数中…（点卡片继续）"
        if (stale) return "$staleHead · 点卡片收尾"
        // 第 282 轮：NAS 汇总没读到 ⇒ 这句话只能代表「本机这份」，不能写成通用结论
        return if (localOnly) "本机今天还没记 · 点「记一笔」"
        else "今天还没记 · 点「记一笔」或点卡片进计数器"
    }
    // 第 182 轮：当天汇总列（本卡）与会话明细（明细弹窗 / 统计曲线）可能不同 ——
    // 用户在记录页「记一笔 · 追加」补的几次只进汇总列，没有会话行。
    // 差额由服务端 `daily-rollup.manualDiff()` 算好（与网页端同一个函数），这里只拼字。
    val head = when {
        c == null -> "今日次数未记"
        sessions > 1 -> "今日 $sessions 次会话 · 共 ${trimNumber(c)} 次" +
            (if (manual > 0) "（含手填 $manual 次）" else "")
        sessions == 1 -> "今日 ${trimNumber(c)} 次" + (if (manual > 0) "（含手填 $manual 次）" else "")
        // 第 191 轮：只有会话条数**有据**时才敢说「手填，无计时明细」；
        // 断网又没有任何本机会话 = 不知道，就只说次数，不替数据下结论
        known -> "今日 ${trimNumber(c)} 次（手填，无计时明细）"
        else -> "今日 ${trimNumber(c)} 次"
    }
    val prefix = when {
        active -> "计数中… "
        stale -> "$staleHead · "
        else -> ""
    }
    val tail = if (dur != null && dur != 0.0) " · 用时 ${trimNumber(dur)} 分钟" else ""
    val lead = if (localOnly) "本机记的 · " else ""
    return lead + prefix + head + tail
}

/**
 * 宫缩卡一行字（`contractionStatText`，886–908 行）。
 * ⚠️ 计时中**不盖掉**当天已记的统计：状态放最前，数字照常拼在后面。
 */
private fun statContraction(
    d: JSONObject?,
    sessions: Int,
    active: Boolean,
    staleHm: String? = null,
    staleIdle: Int? = null,
    manual: Int = 0,
    known: Boolean = false,
    localOnly: Boolean = false,
): String {
    val c = d?.num("contraction_count")
    val dur = d?.num("contraction_duration")
    val itv = d?.num("contraction_interval")
    // 第 179 轮：挂着的会话若空转 > 2 小时，服务端 `contraction_stale` 会给出「停在哪一刻」。
    // 这时不能再写「计时中…」—— 进计时页会按那一刻自动收尾，首页等于替一个早已停下的计时器作证。
    val stale = staleHm != null
    val staleHead = if (stale) "上次计时停在 $staleHm（已停 ${idleText(staleIdle)}）" else ""
    if (active && c == null && dur == null && itv == null) return "计时中…（点卡片继续）"
    if (!active && c == null && dur == null && itv == null) {
        if (stale) return "$staleHead · 点卡片收尾"
        // 第 282 轮：同胎动卡 —— NAS 汇总没读到时不写通用结论
        return if (localOnly) "本机今天还没记 · 点「记一笔」" else "今天还没记 · 点「记一笔」或点卡片进计时器"
    }
    val sb = StringBuilder(
        (if (localOnly) "本机记的 · " else "") +
            (if (active) "计时中… " else if (stale) "$staleHead · " else "")
    )
    when {
        c == null -> sb.append("今日次数未记")
        sessions > 1 -> sb.append("今日 $sessions 次会话 · 共 ${trimNumber(c)} 次")
            .apply { if (manual > 0) append("（含手填 $manual 次）") }
        sessions == 1 -> sb.append("今日 ${trimNumber(c)} 次")
            .apply { if (manual > 0) append("（含手填 $manual 次）") }
        // 第 191 轮：与胎动卡同一条 —— 断网且本地没有会话行时，「手填」只是猜测，不要写成事实
        known -> sb.append("今日 ${trimNumber(c)} 次（手填，无计时明细）")
        else -> sb.append("今日 ${trimNumber(c)} 次")
    }
    // 第 254 轮：时长/间隔只认 > 0（`clinical-standards.ts` 的 `posOf` 同口径）。
    // 服务端并不校验这两个列，脏数据里能出现 `interval = -5`；按旧写法会写成「间隔 -5 分」，
    // 用户以为记下了一次负间隔，而判读那边已经按「没填」算 —— 同一张卡两处口径打架。
    if (dur != null && dur > 0.0) sb.append(" · 持续 ${trimNumber(dur)} 秒")
    if (itv != null && itv > 0.0) sb.append(" · 间隔 ${trimNumber(itv)} 分")
    return sb.toString()
}

/** 手机端 `grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px` */
@Composable
private fun DashMissingNote(kind: FailKind, subject: String, detail: String?) {
    // 与 `FailLine` 同一份文案源（`failHintOf`），但不给「重试」：整页的重试入口在看板卡上，
    // 每块都给一个按钮会把同一件事说三遍、也把触控区挤成三处。
    Text(
        failHintOf(kind, subject, detail),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 2.dp, vertical = 2.dp),
        fontSize = 12.sp,
        lineHeight = 19.2.sp,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
@Composable
private fun ToolRow(
    daily: JSONObject?,
    tools: ToolStats,
    weeks: Int?,
    localOnly: Boolean = false,
    onFetal: () -> Unit,
    onContraction: () -> Unit,
    onQuickLog: (QuickLogType) -> Unit,
) {
    // 空态判据与 `hasFetalMovementData` / `hasContractionData` 同口径（`utils/format.ts` 264–286 行）：
    // 判「填没填」用 `!= null`，不是真值判断 —— 手填 0 次是用户明确表达的事实，照样不算空。
    // 第 181 轮：还有一条没结束的会话（计数中 / 已停）时不算空态 —— 与宫缩卡同口径
    val fmEmpty = !tools.fmActive && tools.fmStaleHm == null &&
        daily?.num("fetal_movement_count") == null &&
        daily?.num("fetal_movement_duration") == null
    val ctEmpty = !tools.ctActive && tools.ctStaleHm == null &&
        daily?.num("contraction_count") == null &&
        daily?.num("contraction_duration") == null &&
        daily?.num("contraction_interval") == null

    // 临床参考（不是诊断）：只给一行结论，判不出来就不显示（`clinical-standards.ts` 同一个返回）
    // 第 254 轮：这里不再 `toInt()` 截断 —— 8.5 次被截成 8 次会照常算出「正常」，
    // 上游对小数次数判的是「次数记录无效」；严格解析在 `Clinical` 里统一做。
    val fmJudge = Clinical.judgeFetalMovement(
        count = daily?.num("fetal_movement_count"),
        durationMin = daily?.num("fetal_movement_duration"),
        weeks = weeks,
    )
    val ctJudge = Clinical.judgeContraction(
        durationSec = daily?.num("contraction_duration"),
        intervalMin = daily?.num("contraction_interval"),
        weeks = weeks,
    )

    // 网格里两卡等高（CSS grid 默认 stretch）：用 IntrinsicSize 让矮的那张撑到高的一张的高度，
    // 否则「宫缩多了临床判读那一行」时两张卡底边会错开，一眼就看得出没对齐。
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Max),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ToolCard(
            modifier = Modifier.weight(1f).fillMaxHeight(),
            icon = {
                Icon(
                    Icons.Outlined.Timer,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                    tint = MaterialTheme.colorScheme.onSurface,
                )
            },
            title = "宫缩计时器",
            stat = statContraction(
                daily, tools.ctSessions, tools.ctActive, tools.ctStaleHm, tools.ctStaleIdle,
                manual = tools.ctManual, known = tools.ctKnown, localOnly = localOnly,
            ),
            empty = ctEmpty,
            live = tools.ctActive,
            judge = ctJudge,
            onCard = onContraction,
            onLog = { onQuickLog(QuickLogType.CONTRACTION) },
        )
        ToolCard(
            modifier = Modifier.weight(1f).fillMaxHeight(),
            icon = { Text("🦶", fontSize = 20.sp) },
            title = "胎动计数器",
            stat = statFetalMovement(
                daily, tools.fmSessions, tools.fmActive, tools.fmStaleHm, tools.fmStaleIdle,
                manual = tools.fmManual, known = tools.fmKnown, localOnly = localOnly,
            ),
            empty = fmEmpty,
            live = tools.fmActive,
            judge = fmJudge,
            onCard = onFetal,
            onLog = { onQuickLog(QuickLogType.FETAL) },
        )
    }
}

/**
 * 一张工具卡：浅粉→浅紫渐变、圆角 12、内边距 12、白色 0.6 描边 + 轻阴影，行距 6。
 * 整卡可点进计时器 / 计数器；「记一笔」按钮是卡内的独立点击区（在 Compose 里子级的
 * clickable 会先吃掉这次触摸，不会冒到整卡，正是网页端 `z-index` 抬高按钮的同一个效果）。
 */
@Composable
private fun ToolCard(
    modifier: Modifier = Modifier,
    icon: @Composable () -> Unit,
    title: String,
    stat: String,
    empty: Boolean,
    live: Boolean,
    judge: Clinical.Judge,
    onCard: () -> Unit,
    onLog: () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = modifier
            .shadow(2.dp, shape)
            .clip(shape)
            // `linear-gradient(135deg, var(--bg-tint-pink,#fdf1f5), var(--bg-tint-pink,#f2f0fd))`：
            // 两端写的是**同一个令牌**，令牌存在 ⇒ 实际是纯色 #FFF5FA（#fdf1f5 / #f2f0fd 都只是兜底，
            // L-320）。第 214 轮网页截图 x=100 竖扫整卡 rgb(255,245,250)，没有渐变。
            .background(Pj.c(0xFFFFF5FA))
            .border(1.dp, Color.White.copy(alpha = 0.6f), shape)
            .clickable(onClick = onCard)
            // 网页 `padding:12px` 之外还有 `border:1px`，内容起点在 13px；Compose 的 border 不占布局，
            // 所以这里多让 1dp，卡总高才对得上（网页整卡 170.9 = 2 边框 + 24 内边距 + 子块 144.9）
            .padding(13.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // `.tool-card-head` 高 **40** 而不是标题行高 22.4 —— 因为 `.tool-card-title` 是个
        // `<router-link>`（渲染成 `<a>`），手机档 `global.css` 的 `button, a, .n-button{min-height:40px}`
        // 把它顶到 40（第 215 轮量到的 170.9 vs 之前 App 的 154，差的 16dp 全在这里，见 L-327）。
        Row(
            Modifier.fillMaxWidth().heightIn(min = 40.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // `.tool-card-icon` 里是 `AppIcon size=18`（19 行的 timer 卡）⇒ 盒宽 18、标题从 18+6 起
            Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) { icon() }
            Spacer(Modifier.width(6.dp))
            Text(
                title,
                fontSize = 14.sp,
                // `.tool-card-title` 没写 line-height ⇒ 全局 1.6 ⇒ 22.4
                lineHeight = 22.4.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            stat,
            fontSize = 12.sp,
            // `.tool-card-stat{line-height:1.35}` ⇒ 12×1.35 = 16.2
            lineHeight = 16.2.sp,
            color = when {
                live -> MaterialTheme.colorScheme.primary
                empty -> Pj.c(0xFF9AA3AF)
                else -> Pj.c(TR_SECONDARY)
            },
            fontWeight = if (live) FontWeight.SemiBold else FontWeight.Normal,
            // 留最小高度：没数据时两卡高度不齐会显得像坏了一条
            modifier = Modifier.heightIn(min = 32.dp),
        )
        if (judge.level != Clinical.Level.Unknown) {
            Text(
                judge.text,
                fontSize = 11.5.sp,
                // `.tool-card-level{line-height:1.3}` ⇒ 11.5×1.3 = 14.95
                lineHeight = 14.95.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(judge.color),
            )
        }
        // 网页 `.tool-card :deep(.n-button){align-self:flex-start}` + `n-button size=tiny secondary`：
        // 实测 **48×40**、`padding:0 6px`、圆角 **8**、底 `rgba(196,70,128,.16)`、**没有描边**，
        // 字号 12 / 行高 12（Naive 的 tiny 只有 22 高，同样被手机档 `min-height:40` 顶成 40）。
        Surface(
            shape = RoundedCornerShape(8.dp),
            color = MaterialTheme.colorScheme.primary.copy(alpha = 0.16f),
            modifier = Modifier.height(40.dp).clickable(onClick = onLog),
        ) {
            Box(
                Modifier.fillMaxHeight().padding(horizontal = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "记一笔",
                    fontSize = 12.sp,
                    lineHeight = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}


// ===== 准备清单 / 最近产检（`DashboardView.vue` 模板 295–324 行 + CSS 1619–1630） =====

/**
 * 分区壳子：照网页端 `.section` 的手机档真值（`DashboardView.vue` 1632–1636 行）——
 * 圆角 **12dp**、内边距 **14dp**、1dp 淡描边 + 轻阴影；标题 `.section-header h3` 15.5sp / 700 /
 * letter-spacing -0.01em，标题行与内容之间 14dp（`.section-header { margin-bottom: 14px }`）。
 * 右侧要么是 `.view-all`（13sp 主色 SemiBold），要么是 `.section-hint`（12sp 灰）。
 */
@Composable
private fun HomeSection(
    title: String,
    action: String? = null,
    onAction: (() -> Unit)? = null,
    hint: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Surface(
        modifier = Modifier.fillMaxWidth().shadow(1.dp, shape),
        shape = shape,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    title,
                    fontSize = 15.5.sp,
                    // 网页 `h3` 全局 `line-height:1.3` ⇒ 15.5×1.3 = 20.15（第 214 轮实量 boardH3/recordH3 h=20.1）
                    lineHeight = 20.15.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.15).sp,
                    modifier = Modifier.weight(1f),
                )
                // 成长曲线那块右侧是 `.section-hint`（「第 N 周」，不可点），
                // 其它块是 `.view-all` 链接（主色 13sp）—— 两种形态由参数决定。
                when {
                    hint != null -> Text(hint, fontSize = 12.sp, lineHeight = 19.2.sp, color = Pj.c(TR_HINT))
                    action != null && onAction != null -> Text(
                        action,
                        fontSize = 13.sp,
                        lineHeight = 20.8.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Pj.c(TR_PRIMARY),
                        modifier = Modifier.clickable(onClick = onAction),
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
            content()
        }
    }
}

/**
 * 准备清单进度（295–309 行）：
 * `.cl-bar-outer.mandatory` 底是浅红 #fecaca、高 8、圆角 4，填充按必备完成率走 90° 红→橙渐变；
 * 下面一行居中：`🔥 必备 X/Y` + 主色 15sp 的百分比 + `· 全部 A/B`（12sp 灰）。
 * 进度条宽度取的是**必备**完成率（`mandatory_percentage`），不是全部完成率。
 */
@Composable
private fun ChecklistProgressCard(progress: ChecklistProgress, onOpen: () -> Unit) {
    HomeSection(title = "准备清单", action = "查看全部 →", onAction = onOpen) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(8.dp)
                .clip(RoundedCornerShape(4.dp))
                .background(Pj.c(0xFFFECACA)),
        ) {
            if (progress.mandatoryPercent > 0) {
                Box(
                    Modifier
                        .fillMaxWidth(progress.mandatoryPercent / 100f)
                        .fillMaxHeight()
                        .background(
                            Brush.horizontalGradient(listOf(Pj.c(0xFFEF4444), Pj.c(0xFFF97316))),
                        ),
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "🔥 必备 ${progress.mandatoryChecked}/${progress.mandatoryTotal}",
                fontSize = 13.sp,
                lineHeight = 20.8.sp,
                // `.cl-summary{color:var(--text-secondary)}` = #5C5275（原来用的是 CSS 兜底 #64748B）
                color = Pj.c(0xFF5C5275),
            )
            Text(
                "${progress.mandatoryPercent}%",
                fontSize = 15.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(TR_PRIMARY),
                modifier = Modifier.padding(start = 4.dp),
            )
            Text(
                "· 全部 ${progress.checked}/${progress.total}",
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                // `.cl-sub{color:#94a3b8}` 是字面量，不是 var(--text-hint) —— 这处保持原值是对的
                color = Pj.c(0xFF6B6480),
                modifier = Modifier.padding(start = 4.dp),
            )
        }
    }
}

/**
 * 最近产检（311–324 行）：`last_checkup` = 已完成产检里 checkup_date 最新的一条。
 * 一行浅灰底（#f8fafc、圆角 10、10/12 内边距）：左边「类型 + MM-DD」，右边主色「孕 N 周」。
 * 只在这条记录存在时渲染 —— 一次产检都没完成过时整块不出现（网页端 `v-if="lastCheckup"`）。
 */
@Composable
private fun LastCheckupCard(last: JSONObject, onOpen: () -> Unit) {
    val week = last.intOrNull("gestational_week")
    HomeSection(title = "最近产检", action = "全部 →", onAction = onOpen) {
        Row(
            Modifier
                .fillMaxWidth()
                // `.lc-row{background:var(--bg-color-2,#f8fafc)}`：令牌真值 #F6F1EE，
                // #f8fafc 只是兜底（第 214 轮实量 lcRow bg = rgb(246,241,238)）
                .background(Pj.c(0xFFF6F1EE), RoundedCornerShape(10.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                last.str("checkup_type").orEmpty(),
                fontSize = 14.sp,
                lineHeight = 22.4.sp,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.width(8.dp))
            Text(mdDash(last.str("checkup_date")), fontSize = 12.sp, lineHeight = 19.2.sp, color = Pj.c(TR_HINT))
            Spacer(Modifier.weight(1f))
            if (week != null) {
                Text(
                    "孕${week}周",
                    fontSize = 13.sp,
                    lineHeight = 20.8.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}

/**
 * 首页底部「核心功能」网格（`DashboardView.vue` 326–355 行 + CSS 1353–1417、1632–1660 行）。
 *
 * 网页端是一排 `repeat(5, 1fr)` 的主题渐变卡（无图标、只有 label + desc 两行文字）：
 * - 底色 135° 渐变（左上浅 → 右下深），上面再压一层 `linear-gradient(180deg, rgba(255,255,255,.5), transparent 60%)`
 *   的玻璃高光，1px `rgba(255,255,255,.5)` 描边，圆角 16；
 * - label 14px / 700 / `#1e293b`（≤768px 降到 12px），desc 11px / `#94a3b8` 居中（≤768px 降到 9px），中间 8px；
 * - 内边距 20/8/16（≤768px 是 14/4/10），间距 10（≤768px 是 6）；
 * - 断点：`≤480px` 改成 **3 列**（后两张自动换行、宽度仍是 1/3，靠 `grid-column: auto` 保持左对齐）。
 *
 * 手机端按 `screenWidthDp` 走同一套断点（Pixel_10_Pro_XL 是 448dp ⇒ 网页端也落在 3 列分支）。
 * 网页端的 hover 抬升 / 缩放是鼠标态，触屏没有对应手势，故不复刻（点击给 ripple）。
 */
@Composable
private fun CoreFeaturesSection(
    hasTodayRecord: Boolean,
    upcomingCheckups: Int,
    onRecord: () -> Unit,
    onDiet: () -> Unit,
    onDiary: () -> Unit,
    onCheckup: () -> Unit,
    onSettings: () -> Unit,
) {
    val widthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp
    val mobile = widthDp <= 768
    val cols = if (widthDp < 480) 3 else 5
    val gap = if (mobile) 6.dp else 10.dp
    val padV = if (mobile) 14.dp else 20.dp
    val padBottom = if (mobile) 10.dp else 16.dp
    val padH = if (mobile) 4.dp else 8.dp
    val labelSp = if (mobile) 12.sp else 14.sp
    val descSp = if (mobile) 9.sp else 11.sp

    // 网页端五张卡：底色渐变 / 名字 / 状态文案 / 去向（`v-if` 两个动态文案按 dashboardData 走）
    // 起点全部写的是 `var(--bg-tint-pink,#ffe8f0)` / `var(--bg-tint-cream,#fff3e0)` —— 令牌存在时
    // var 生效，`#ffe8f0`、`#fff3e0` 只是兜底值（L-320），真值是 #FFF5FA / #FFF9EC。
    // 网页 L1494 的 `.core-checkup` 起点也写的是 `--bg-tint-pink`（明显笔误，但渲染出来就是 #FFF5FA），
    // 所以「记录 / 日记 / 产检 / 设置」四张卡起点同色，差异只由终点决定。
    val cards = listOf(
        CoreCardSpec(
            label = "记录",
            desc = if (hasTodayRecord) "今日已记录" else "今日未记录",
            colors = listOf(Pj.c(0xFFFFF5FA), Pj.c(0xFFFFC4D8)),
            onClick = onRecord,
        ),
        CoreCardSpec("饮食", "今日吃什么", listOf(Pj.c(0xFFFFF9EC), Pj.c(0xFFFFD9A6)), onDiet),
        CoreCardSpec("日记", "记录孕期点滴", listOf(Pj.c(0xFFFFF5FA), Pj.c(0xFFC8C0F0)), onDiary),
        CoreCardSpec(
            label = "产检",
            desc = if (upcomingCheckups > 0) "${upcomingCheckups}项待完成" else "查看产检计划",
            colors = listOf(Pj.c(0xFFFFF5FA), Pj.c(0xFFA8E0D0)),
            onClick = onCheckup,
        ),
        CoreCardSpec("设置", "数据与管理", listOf(Pj.c(0xFFFFF5FA), Pj.c(0xFFDCC0F0)), onSettings),
    )

    HomeSection(title = "核心功能") {
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            // 3 列断点时最后一行只有 2 张：用等权的 Spacer 占住第 3 格，卡宽保持 1/3、靠左对齐
            //（= 网页端 `grid-column: auto` 的效果）
            cards.chunked(cols).forEach { rowCards ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    rowCards.forEach { spec ->
                        CoreFeatureCard(
                            spec = spec,
                            labelSp = labelSp,
                            descSp = descSp,
                            padding = PaddingValues(
                                start = padH,
                                end = padH,
                                top = padV,
                                bottom = padBottom,
                            ),
                            modifier = Modifier.weight(1f),
                        )
                    }
                    repeat(cols - rowCards.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** 一张核心功能卡的取值：名字 / 状态文案 / 底色两端 / 去向 */
private data class CoreCardSpec(
    val label: String,
    val desc: String,
    val colors: List<Color>,
    val onClick: () -> Unit,
)

@Composable
private fun CoreFeatureCard(
    spec: CoreCardSpec,
    labelSp: androidx.compose.ui.unit.TextUnit,
    descSp: androidx.compose.ui.unit.TextUnit,
    padding: PaddingValues,
    modifier: Modifier = Modifier,
) {
    // 网页 `.core-card{border-radius:var(--radius-lg,16px)}`，但 430 宽实量是 **14px**（coreCard1 br=14px），
    // 量到什么用什么（CS-40）
    val shape = RoundedCornerShape(14.dp)
    Box(
        modifier
            .clip(shape)
            .background(Brush.linearGradient(spec.colors, start = Offset.Zero, end = Offset(1000f, 1000f)))
            .border(1.dp, Color.White.copy(alpha = 0.5f), shape)
            .clickable(onClick = spec.onClick),
    ) {
        // `::before`：自上而下 50% 白 → 60% 处透明的高光层（内容压在上面）
        Box(
            Modifier
                .matchParentSize()
                .background(
                    Brush.verticalGradient(
                        0f to Color.White.copy(alpha = 0.5f),
                        0.6f to Color.Transparent,
                        1f to Color.Transparent,
                    ),
                ),
        )
        Column(
            Modifier.fillMaxWidth().padding(padding),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                spec.label,
                fontSize = labelSp,
                // 全局 line-height:1.6 ⇒ 12×1.6=19.2、14×1.6=22.4（第 214 轮量到 coreLabel h=19.2）
                lineHeight = labelSp * 1.6f,
                fontWeight = FontWeight.Bold,
                // `.core-label{color:var(--text-color,#1e293b)}`：令牌真值 #1F1730
                color = Pj.c(0xFF1F1730),
                maxLines = 1,
            )
            Text(
                spec.desc,
                fontSize = descSp,
                // 9×1.6=14.4、11×1.6=17.6（量到 coreDesc h=14.4）
                lineHeight = descSp * 1.6f,
                // `.core-desc{color:var(--text-hint,#94a3b8)}`：令牌真值 #6B6480
                color = Pj.c(0xFF6B6480),
                maxLines = 1,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
    }
}

/**
 * 宝宝成长曲线（`DashboardView.vue` 252–265 行 + `growthChartOption` 625–742 行）：
 * 标题右侧是「第 N 周」（不是链接），下面三枚 chip（大小 / 体重 / 身长·头臀长），再一张 260dp 的双轴曲线——
 * 左轴胎儿体重（g，紫 #AB47BC，带渐变填充区），右轴妈妈体重（kg，粉 #E8A0BF，圆点），
 * 一条竖的粉虚线标在当前周，X 轴每 4 周一个刻度 + 当前周必定出现。
 * 产后不渲染（调用方判断）；曲线为空也不渲染。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GrowthCurveCard(
    week: Int?,
    dev: DevBrief?,
    curve: List<CurvePoint>,
    mother: List<MotherWeight>,
    // 第 256 轮：右轴妈妈体重按设备偏好单位（kg / 斤）显示刻度与 tooltip；胎儿那侧与单位无关
    weightUnit: String = WeightU.KG,
) {
    HomeSection(title = "宝宝成长曲线", hint = week?.let { "第 $it 周" }) {
        dev?.let { d ->
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                devChip(d.size)
                devChip(d.weight)
                d.lengthCm?.let { devChip("${jsNumText(it)}cm（${d.lengthLabel}）") }
            }
            Spacer(Modifier.height(10.dp))
        }
        GrowthChart(curve = curve, mother = mother, currentWeek = week, weightUnit = weightUnit)
    }
}

/** `.dev-chip`：底色 #f3e8ff、字色 #7c3aed、12sp/600、圆角 8、内边距 4/10 */
@Composable
private fun devChip(text: String) {
    if (text.isBlank()) return
    Text(
        text,
        fontSize = 12.sp,
        lineHeight = 19.2.sp,
        fontWeight = FontWeight.SemiBold,
        color = Pj.c(0xFF7C3AED),
        modifier = Modifier
            // `.dev-chip{background:var(--bg-tint-pink,#f3e8ff)}`：令牌真值 #FFF5FA（量到 rgb(255,245,250)）
            .background(Pj.c(0xFFFFF5FA), RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
    )
}

/** `length_cm` 按 JS 口径显示（整数不补 .0）；12.5 这种照原样保留一位 */
private fun jsNumText(v: Double): String {
    val asInt = v.toInt()
    return if (v == asInt.toDouble()) asInt.toString() else v.toString()
}

/**
 * 轴刻度数字（echarts 会自己取整成好看的值，手绘得自己来）：
 * ≥100 取整（3570 / 2678… 不出现小数尾巴），<100 保留一位（妈妈轴的 58.4 / 61.5）。
 */
private fun axisNum(v: Double): String =
    if (v == 0.0) "0"
    else if (Math.abs(v) >= 100) Math.round(v).toString()
    else String.format(java.util.Locale.CHINA, "%.1f", v)

/**
 * 把一串点接成 Catmull-Rom 三次样条（`tension = 1/6`，即 echarts `smooth: true` 的观感）。
 * 调用前请先 `moveTo` 到首点；函数末尾正好落到末点，不多不少 n-1 段。
 */
private fun Path.appendCatmullRom(points: List<Offset>, tension: Float = 1f / 6f) {
    for (i in 0 until points.size - 1) {
        val p0 = if (i > 0) points[i - 1] else points[i]
        val p1 = points[i]
        val p2 = points[i + 1]
        val p3 = if (i + 2 < points.size) points[i + 2] else points[i + 1]
        val c1 = Offset(p1.x + (p2.x - p0.x) * tension, p1.y + (p2.y - p0.y) * tension)
        val c2 = Offset(p2.x - (p3.x - p1.x) * tension, p2.y - (p3.y - p1.y) * tension)
        cubicTo(c1.x, c1.y, c2.x, c2.y, p2.x, p2.y)
    }
}

/**
 * 双轴曲线（Canvas 手绘，替代网页端 echarts 的 `growthChartOption`）：
 * 左轴 0 → 曲线最大体重（g），4 条虚线网格 + 紫色刻度；右轴妈妈体重（kg）上下各留 1kg，粉色刻度。
 * 竖虚线按网页端 `markLine: { xAxis: (currentWeek - 1) + '周' }` 落在**当前周 - 1** 的位置
 * （真源如此，左边一格的视觉差在 4–40 周的轴上不明细；找不到该周就不画）。
 */
@Composable
private fun GrowthChart(
    curve: List<CurvePoint>,
    mother: List<MotherWeight>,
    currentWeek: Int?,
    weightUnit: String = WeightU.KG,
) {
    val measurer = rememberTextMeasurer()
    val axisColor = Pj.c(0xFF6B6480)
    // 网页端 splitLine 取 chartPalette(light).splitLine = #f1f5f9（比 axisLine #e2e8f0 更淡）
    val gridColor = Pj.c(0xFFF6F0F6)
    val fetalColor = Pj.c(0xFFAB47BC)
    val motherColor = Pj.c(0xFFE8A0BF)
    // 点按选中的周（对应 echarts 的 `tooltip.trigger: 'axis'`），再点同一列收起
    var picked by remember(curve) { mutableStateOf<Int?>(null) }
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(260.dp)
            .pointerInput(curve.size, curve.firstOrNull()?.week) {
                detectTapGestures { off ->
                    val padLeft = 30.dp.toPx()
                    val padRight = 30.dp.toPx()
                    val padTop = 16.dp.toPx()
                    val padBottom = 44.dp.toPx()
                    val plotW = size.width - padLeft - padRight
                    val plotH = size.height - padTop - padBottom
                    val hitSlop = 14.dp.toPx()
                    val inside = off.x >= padLeft - hitSlop && off.x <= padLeft + plotW + hitSlop &&
                        off.y >= padTop - hitSlop && off.y <= padTop + plotH + hitSlop
                    picked = if (!inside || curve.isEmpty()) {
                        null
                    } else {
                        val idx = ((off.x - padLeft) / plotW * (curve.size - 1))
                            .let { Math.round(it).toInt() }
                            .coerceIn(0, curve.size - 1)
                        if (picked == idx) null else idx
                    }
                }
            },
    ) {
        if (curve.isEmpty()) return@Canvas
        val padLeft = 30.dp.toPx()
        val padRight = 30.dp.toPx()
        val padTop = 16.dp.toPx()
        val padBottom = 44.dp.toPx()
        val w = size.width - padLeft - padRight
        val h = size.height - padTop - padBottom
        if (w <= 0f || h <= 0f) return@Canvas

        fun xOf(i: Int): Float =
            if (curve.size <= 1) padLeft + w / 2 else padLeft + w * i.toFloat() / (curve.size - 1).toFloat()

        // 左轴：0 → 最大值（echarts 的 value 轴默认从 0 起）
        val fetalMax = curve.maxOf { it.weightG }.coerceAtLeast(1.0) * 1.05
        fun yFetal(v: Double): Float = padTop + h - (v / fetalMax * h).toFloat()

        // 右轴：妈妈体重区间（没有体重点就整条不画）
        // 第 256 轮：坐标仍按库里的 kg 算（上下各留 1 kg），只把**刻度文字/tooltip/轴名**换成偏好单位
        val wScale = WeightU.factor(weightUnit)
        val wLabel = WeightU.label(weightUnit)
        fun wShow(kg: Double): Double = kg * wScale
        val mMin = (mother.minOfOrNull { it.weight } ?: 0.0) - 1.0
        val mMax = (mother.maxOfOrNull { it.weight } ?: 1.0) + 1.0
        fun yMother(v: Double): Float = padTop + h - ((v - mMin) / (mMax - mMin) * h).toFloat()

        // 同一周有多条记录时取**最早**那条（网页端 `motherData.find` 命中第一条，12-07…12-12 同在第 24 周）
        val momByWeek = mother.groupBy { it.week }.mapValues { it.value.first() }

        // 左轴 4 条虚线 + 刻度（紫色，10sp）
        val ticks = 4
        for (k in 0..ticks) {
            val v = fetalMax * k / ticks
            val y = yFetal(v)
            drawLine(
                gridColor,
                Offset(padLeft, y),
                Offset(padLeft + w, y),
                strokeWidth = 1f,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(4f, 4f)),
            )
            val t = measurer.measure(axisNum(v), TextStyle(fontSize = 10.sp, color = fetalColor))
            drawText(t, topLeft = Offset(padLeft - t.size.width - 4.dp.toPx(), y - t.size.height / 2f))
        }

        // 右轴刻度（粉色，10sp，右对齐）
        if (mother.isNotEmpty()) {
            for (k in 0..ticks) {
                val v = mMin + (mMax - mMin) * k / ticks
                val y = padTop + h - h * k.toFloat() / ticks.toFloat()
                val t = measurer.measure(axisNum(wShow(v)), TextStyle(fontSize = 10.sp, color = motherColor))
                drawText(t, topLeft = Offset(padLeft + w + 4.dp.toPx(), y - t.size.height / 2f))
            }
        }

        // 轴名：「宝宝(g)」左上紫、「妈妈(kg/斤)」右上粉（10sp）
        val babyName = measurer.measure("宝宝(g)", TextStyle(fontSize = 10.sp, color = fetalColor))
        drawText(babyName, topLeft = Offset(padLeft, padTop - babyName.size.height - 2.dp.toPx()))
        if (mother.isNotEmpty()) {
            val momName = measurer.measure("妈妈($wLabel)", TextStyle(fontSize = 10.sp, color = motherColor))
            drawText(momName, topLeft = Offset(padLeft + w - momName.size.width, padTop - momName.size.height - 2.dp.toPx()))
        }

        // 胎儿体重：先铺渐变面积（紫 20% → 2%），再画主折线。
        // 折线走 Catmull-Rom（= echarts `smooth: true` 的观感），面积区沿同一条曲线封到底，
        // 否则平滑后的线会从原来的直线折角里露出来。
        val fetalPts = curve.mapIndexed { i, p -> Offset(xOf(i), yFetal(p.weightG)) }
        val fetalPath = Path().apply {
            moveTo(fetalPts.first().x, fetalPts.first().y)
            appendCatmullRom(fetalPts)
        }
        val areaPath = Path().apply {
            moveTo(fetalPts.first().x, padTop + h)
            lineTo(fetalPts.first().x, fetalPts.first().y)
            appendCatmullRom(fetalPts)
            lineTo(fetalPts.last().x, padTop + h)
            close()
        }
        drawPath(
            areaPath,
            brush = Brush.verticalGradient(
                colors = listOf(Pj.c(0x33AB47BC), Pj.c(0x05AB47BC)),
                startY = padTop,
                endY = padTop + h,
            ),
        )
        drawPath(fetalPath, color = fetalColor, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 2.dp.toPx()))

        // 妈妈体重：按周对齐到曲线 X 轴，只连有记录的周（中间断开不画直连段）。
        // 同一周多条已在上面折成 `momByWeek`（取最早一条，与网页端 `.find` 同口径）。
        if (mother.isNotEmpty()) {
            var prev: Offset? = null
            curve.forEachIndexed { i, p ->
                val m = momByWeek[p.week] ?: return@forEachIndexed
                val pt = Offset(xOf(i), yMother(m.weight))
                prev?.let {
                    drawLine(motherColor, it, pt, strokeWidth = 2.dp.toPx())
                }
                drawCircle(motherColor, radius = 2.5.dp.toPx(), center = pt)
                prev = pt
            }
        }

        // 当前周竖虚线 + 「当前」标签（粉，10sp）
        val markWeek = currentWeek?.minus(1)
        val markIdx = curve.indexOfFirst { it.week == markWeek }
        if (markIdx >= 0 && currentWeek != null) {
            val x = xOf(markIdx)
            drawLine(
                motherColor,
                Offset(x, padTop),
                Offset(x, padTop + h),
                strokeWidth = 1.5.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 4f)),
            )
            val t = measurer.measure("当前", TextStyle(fontSize = 10.sp, color = motherColor))
            drawText(t, topLeft = Offset(x + 3.dp.toPx(), padTop + 2.dp.toPx()))
        }

        // X 轴：每 4 周一个刻度 + 当前周一定出现（网页端 interval 函数同一判据）
        curve.forEachIndexed { i, p ->
            if (i % 4 != 0 && p.week != currentWeek) return@forEachIndexed
            val t = measurer.measure("${p.week}周", TextStyle(fontSize = 9.sp, color = axisColor))
            val x = (xOf(i) - t.size.width / 2f).coerceIn(0f, size.width - t.size.width)
            drawText(t, topLeft = Offset(x, size.height - padBottom + 6.dp.toPx()))
        }

        /**
         * 点按提示（对标 `tooltip.trigger: 'axis'`）：竖虚线指针 + 两个圆点 + 白底浮层
         * 「25周 / ● 宝宝体重：660g / ● 妈妈体重：61.5kg」。颜色取 chartPalette(light)：
         * bg rgba(255,255,255,.95)、border #e2e8f0、文字 #1e293b，12sp。
         */
        picked?.let { sel ->
            if (sel in curve.indices) {
                val cp = curve[sel]
                val x = xOf(sel)
                drawLine(
                    Pj.c(0xFFCBD5E1),
                    Offset(x, padTop),
                    Offset(x, padTop + h),
                    strokeWidth = 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(4f, 4f)),
                )
                drawCircle(fetalColor, radius = 4.dp.toPx(), center = Offset(x, yFetal(cp.weightG)))
                val momWeight = momByWeek[cp.week]?.weight
                momWeight?.let {
                    drawCircle(motherColor, radius = 4.dp.toPx(), center = Offset(x, yMother(it)))
                }

                val tipStyle = TextStyle(fontSize = 12.sp, color = Pj.c(0xFF1E293B))
                val title = measurer.measure("${cp.week}周", tipStyle)
                val fetalLine = measurer.measure("宝宝体重：${jsNumText(cp.weightG)}g", tipStyle)
                val momLine = momWeight?.let {
                    measurer.measure("妈妈体重：${jsNumText(wShow(it))}$wLabel", tipStyle)
                }
                val padH = 8.dp.toPx()
                val padV = 6.dp.toPx()
                val gap = 3.dp.toPx()
                val markerW = 10.dp.toPx()
                val rows = if (momLine != null) 3 else 2
                val contentW = maxOf(
                    title.size.width.toFloat(),
                    fetalLine.size.width + markerW,
                    (momLine?.size?.width ?: 0) + markerW,
                )
                val contentH = title.size.height + fetalLine.size.height +
                    (momLine?.size?.height ?: 0) + gap * (rows - 1)
                val boxW = contentW + padH * 2
                val boxH = contentH + padV * 2
                val gapX = 12.dp.toPx()
                val boxX = (if (x + gapX + boxW <= padLeft + w) x + gapX else x - gapX - boxW)
                    .coerceIn(padLeft, (padLeft + w - boxW).coerceAtLeast(padLeft))
                val boxY = padTop + 4.dp.toPx()
                drawRoundRect(
                    color = Pj.c(0xF2FFFFFF),
                    topLeft = Offset(boxX, boxY),
                    size = Size(boxW, boxH),
                    cornerRadius = CornerRadius(4.dp.toPx()),
                )
                drawRoundRect(
                    color = Pj.c(0xFFEFE7EF),
                    topLeft = Offset(boxX, boxY),
                    size = Size(boxW, boxH),
                    cornerRadius = CornerRadius(4.dp.toPx()),
                    style = androidx.compose.ui.graphics.drawscope.Stroke(width = 1f),
                )
                var ty = boxY + padV
                drawText(title, topLeft = Offset(boxX + padH, ty))
                ty += title.size.height + gap
                drawCircle(
                    fetalColor,
                    radius = 3.dp.toPx(),
                    center = Offset(boxX + padH + 3.dp.toPx(), ty + fetalLine.size.height / 2f),
                )
                drawText(fetalLine, topLeft = Offset(boxX + padH + markerW, ty))
                ty += fetalLine.size.height + gap
                if (momLine != null) {
                    drawCircle(
                        motherColor,
                        radius = 3.dp.toPx(),
                        center = Offset(boxX + padH + 3.dp.toPx(), ty + momLine.size.height / 2f),
                    )
                    drawText(momLine, topLeft = Offset(boxX + padH + markerW, ty))
                }
            }
        }

        // 图例（底部居中）：● 宝宝体重 / ● 妈妈体重
        val legendItems = buildList {
            add("宝宝体重" to fetalColor)
            if (mother.isNotEmpty()) add("妈妈体重" to motherColor)
        }
        var legendX = padLeft
        val legendWidth = legendItems.sumOf { (label, _) ->
            val t = measurer.measure(label, TextStyle(fontSize = 9.sp, color = axisColor))
            (t.size.width + 18.dp.toPx()).toDouble()
        }
        legendX = (size.width - legendWidth.toFloat()) / 2f
        val legendY = size.height - 12.dp.toPx()
        legendItems.forEach { (label, color) ->
            drawCircle(color, radius = 3.dp.toPx(), center = Offset(legendX + 3.dp.toPx(), legendY + 4.dp.toPx()))
            val t = measurer.measure(label, TextStyle(fontSize = 9.sp, color = Pj.c(0xFF5C5275)))
            drawText(t, topLeft = Offset(legendX + 10.dp.toPx(), legendY - t.size.height / 2f + 4.dp.toPx()))
            legendX += t.size.width + 18.dp.toPx()
        }
    }
}

/**
 * 产检建议（`DashboardView.vue` 270–293 行 + CSS 1427–1442）：一行一条，
 * 浅蓝底 #f0f9ff + 左 3dp 蓝条 + 圆角 10：左边周数徽章（#dbeafe 底 / #3b82f6 字 / 700），
 * 中间「名称 + 必检·选检 tag」与「约孕N周」，右边「已过N天 / 今天 / N天后 / N周后」三色。
 */
@Composable
private fun RecommendedCheckupsCard(items: List<RecommendedCheckup>, onOpen: () -> Unit) {
    // `.ci-week` 的手机档：≤480px 时 min-width 48→**40**、字号 12→**11**（CSS 1652 行）
    val narrow = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp <= 480
    val weekWidth = if (narrow) 40.dp else 48.dp
    val weekFont = if (narrow) 11.sp else 12.sp
    HomeSection(title = "产检建议", action = "全部 →", onAction = onOpen) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items.forEach { item ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min)
                        .clip(RoundedCornerShape(10.dp))
                        // `.checkup-item{background:var(--bg-tint-blue,#f0f9ff)}`：真值 #F4F8FF
                        // （第 214 轮实量 recItem bg = rgb(244,248,255)），#f0f9ff 只是兜底
                        .background(Pj.c(0xFFF4F8FF)),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // `border-left: 3px solid #3b82f6`
                    Box(
                        Modifier
                            .width(3.dp)
                            .fillMaxHeight()
                            .background(Pj.c(0xFF3B82F6)),
                    )
                    Row(
                        Modifier
                            .weight(1f)
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            weekText(item.weekRange),
                            fontSize = weekFont,
                            lineHeight = 17.6.sp,
                            fontWeight = FontWeight.Bold,
                            color = Pj.c(0xFF3B82F6),
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                            maxLines = 1,
                            modifier = Modifier
                                .widthIn(min = weekWidth)
                                // `.ci-week{background:var(--bg-tint-blue,#dbeafe)}`：真值与行底色同值 #F4F8FF
                                //（第 214 轮实量 recWeek bg = rgb(244,248,255)，和 recItem 一模一样）
                                .background(Pj.c(0xFFF4F8FF), RoundedCornerShape(6.dp))
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    item.name,
                                    fontSize = 13.sp,
                                    lineHeight = 20.8.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f, fill = false),
                                )
                                Spacer(Modifier.width(6.dp))
                                CheckupTag(mandatory = item.mandatory)
                            }
                            if (item.dueHint.isNotBlank()) {
                                Text(
                                    item.dueHint,
                                    fontSize = 11.sp,
                                    lineHeight = 17.6.sp,
                                    color = Pj.c(TR_HINT),
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                        }
                        Text(
                            daysUntilText(item.daysUntil),
                            fontSize = 11.sp,
                            lineHeight = 17.6.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = when {
                                item.daysUntil != null && item.daysUntil < 0 -> Pj.c(0xFFEF4444)
                                item.daysUntil != null && item.daysUntil <= 14 -> Pj.c(0xFFF59E0B)
                                else -> Pj.c(0xFF6B6480)
                            },
                        )
                    }
                }
            }
        }
    }
}

/**
 * `n-tag size=tiny type=error` 必检 / `type=warning` 选检，无边框。
 *
 * 第 219 轮：`type=error` 那支按 430 宽实测重写（r219meas 打 `.checkup-item .n-tag`）：
 *   box 38×**16**、`font-size:12px / line-height:12px / font-weight:500`、`padding:0 7px`、
 *   `border-radius:8px`、`color:rgb(230,70,70)`、`background:rgba(230,70,70,0.1)`。
 * 原来画的是「#DC2626 字 + #FEE2E2 实色底 + br4 + 10sp/600 + 上下 2dp」，四处都不一样：
 * 网页那支红就是 `--error-color` #E64646 的 **10% 透明**，不是另调的浅红实色。
 * `type=warning`（选检）当前数据里没有样本、量不到，按同一组规则类推（第 220 轮改）：
 * naive 的 `type=warning` 用的是 `--warning-color` 真值 #F0A020 的 10% 透明，
 * 不是 `--warning-ink`（#7D4F0D）的旧兜底 #B45309 + 实色 #FFF9EC。
 * 该支仍记 Not run（没有样本可量）。
 */
@Composable
private fun CheckupTag(mandatory: Boolean) {
    Text(
        if (mandatory) "必检" else "选检",
        fontSize = 12.sp,
        // 实测 line-height 12px + 上下 0 padding = 盒高 16，比 13sp/20.8 的 `.ci-name` 行盒矮，
        // 不会把整条 `.checkup-item`（60.4）顶高
        lineHeight = 16.sp,
        fontWeight = FontWeight.Medium,
        color = if (mandatory) Pj.c(0xFFE64646) else Pj.c(0xFFF0A020),
        maxLines = 1,
        modifier = Modifier
            .background(
                if (mandatory) Pj.c(0x1AE64646) else Pj.c(0x1AF0A020),
                RoundedCornerShape(8.dp),
            )
            .padding(horizontal = 7.dp, vertical = 0.dp),
    )
}

/**
 * `weekText`（`weekText` 614–620 行）：`week_range` 有三种形态 ——
 * 裸数字「15」→「15周」；裸区间「15-20」/「15~20」→ 去空格后补「周」；已经是人话（「15-20周(孕4-5月)」）原样。
 */
private fun weekText(w: String?): String {
    val s = w?.trim().orEmpty()
    if (s.isEmpty()) return "--"
    if (s.all { it.isDigit() }) return s + "周"
    if (Regex("^\\d+\\s*[-~～]\\s*\\d+$").matches(s)) {
        return s.replace(Regex("\\s+"), "") + "周"
    }
    return s
}

/**
 * `formatDaysUntil`（783–789 行）：null → 空；负数「已过N天」；0「今天」；1–7「N天后」；再远「⌈N/7⌉周后」。
 */
private fun daysUntilText(days: Int?): String = when {
    days == null -> ""
    days < 0 -> "已过${-days}天"
    days == 0 -> "今天"
    days <= 7 -> "${days}天后"
    else -> "${Math.ceil(days / 7.0).toInt()}周后"
}

/** `yyyy-MM-dd` → `MM-DD`（网页端 `dayjs(...).format('MM-DD')` 的大写分隔样式） */
private fun mdDash(s: String?): String {
    val d = Dates.parseDate(s) ?: return "—"
    return String.format(java.util.Locale.CHINA, "%02d-%02d", d.monthValue, d.dayOfMonth)
}

private fun moodEmoji(mood: Int?): String = when (mood) {
    1 -> "😣"
    2 -> "😕"
    3 -> "😐"
    4 -> "🙂"
    5 -> "😄"
    else -> "—"
}

private fun moodLabel(mood: Int?): String = when (mood) {
    1 -> "很差"
    2 -> "不好"
    3 -> "一般"
    4 -> "不错"
    5 -> "很好"
    else -> "未记录"
}

// ===== 今日记录（今日记录板块，`DashboardView.vue` 209–247 行 / 954–1036 行） =====
// 配色取网页端变量：--bg-tint-pink #fff5fa、--text-hint #6b6480、--text-secondary #5c5275、
// --border-color #efe7ef、--bg-elev #fffafd、--primary-color #c44680。
private const val TR_TINT = 0xFFFFF5FA.toInt()
private const val TR_HINT = 0xFF6B6480.toInt()
private const val TR_SECONDARY = 0xFF5C5275.toInt()
private const val TR_BORDER = 0xFFEFE7EF.toInt()
private const val TR_ELEV = 0xFFFFFAFD.toInt()
private const val TR_PRIMARY = 0xFFC44680.toInt()

/** 宫格一张卡：value 必填，unit / icon 可空（与网页端 healthCards 的字段一一对应） */
private data class TodayHc(
    val key: String,
    val value: String,
    val unit: String? = null,
    val label: String,
    val icon: String? = null,
)

/** 数字按 JS 的默认渲染来（`58.5` → "58.5"，`60` → "60"，不补小数位） */
private fun jsNum(v: Double?): String? {
    if (v == null) return null
    val l = v.toLong()
    return if (v == l.toDouble()) l.toString() else v.toString()
}

private fun JSONObject.truthyNum(key: String): Boolean = num(key)?.let { it != 0.0 } == true

/** 睡眠质量文案（`utils/format.ts` 的 `sleepQualityLabel`：认 good/fair/poor 与历史中文） */
private fun sleepLabelOf(raw: String?): String = when (raw?.trim()) {
    "good", "好" -> "好"
    "fair", "一般" -> "一般"
    "poor", "差" -> "差"
    else -> ""
}

/** 网页端 healthCards（954–987 行）逐条照搬：只有「健康指标」进宫格 */
private fun todayHealthCards(d: JSONObject, weightUnit: String = WeightU.KG): List<TodayHc> {
    val out = ArrayList<TodayHc>()
    // 第 256 轮：体重卡的值与单位都按偏好换算（网页 `weightDisplay` + `weightUnitLabel`）
    d.num("weight")?.let {
        val lb = WeightU.label(weightUnit)
        out += TodayHc("weight", WeightU.display(it, weightUnit)?.let { v -> jsNum(v) }.orEmpty(), lb, "体重")
    }
    d.intOrNull("mood")?.let {
        out += TodayHc("mood", moodLabel(it), null, "心情", moodEmoji(it))
    }
    d.intOrNull("fetal_heart_rate")?.let { out += TodayHc("fetal_heart_rate", it.toString(), "bpm", "胎心") }
    val hours = jsNum(d.num("sleep_hours"))
    val quality = sleepLabelOf(d.str("sleep_quality"))
    if (hours != null || quality.isNotEmpty()) {
        out += TodayHc("sleep", hours ?: "--", "h", if (quality.isNotEmpty()) "睡眠 $quality" else "睡眠")
    }
    val systolic = jsNum(d.num("blood_pressure_systolic"))
    if (systolic != null && systolic != "0") {
        val diastolic = jsNum(d.num("blood_pressure_diastolic")) ?: "--"
        out += TodayHc("blood_pressure", "$systolic/$diastolic", null, "血压")
    }
    val temp = d.num("body_temperature")
    if (temp != null && temp != 0.0) out += TodayHc("body_temperature", jsNum(temp).orEmpty(), "°C", "体温")
    val glucose = buildList {
        d.num("blood_glucose_fasting")?.takeIf { it != 0.0 }?.let { add("空腹${jsNum(it)}") }
        d.num("blood_glucose_1h")?.takeIf { it != 0.0 }?.let { add("1h${jsNum(it)}") }
        d.num("blood_glucose_2h")?.takeIf { it != 0.0 }?.let { add("2h${jsNum(it)}") }
    }
    if (glucose.isNotEmpty()) out += TodayHc("blood_glucose", glucose.joinToString(" / "), null, "血糖")
    d.num("uric_acid")?.let { out += TodayHc("uric_acid", jsNum(it).orEmpty(), "μmol/L", "尿酸") }
    d.num("hcg_value")?.let { out += TodayHc("hcg", jsNum(it).orEmpty(), null, "HCG") }
    return out
}

/** `symptoms` / `medication` 在库里是 JSON 字符串，坏数据当空数组（照网页端 parseJsonArray） */
private fun arrayLen(d: JSONObject, key: String): Int {
    d.optJSONArray(key)?.let { return it.length() }
    val raw = d.str(key) ?: return 0
    return runCatching { org.json.JSONArray(raw).length() }.getOrDefault(0)
}

private fun nonBlankAny(d: JSONObject, vararg keys: String): Boolean =
    keys.any { d.num(it) != null || d.str(it) != null }

/**
 * 「非健康指标」里今天有数据的类目（`OTHER_RECORD_CATEGORIES` 1012–1036 行）。
 * label 与记录页类目逐字一致，缺一个首页就会漏掉一整类。
 */
private fun otherRecordedLabels(d: JSONObject): List<String> = buildList {
    if (d.truthyNum("fetal_movement_count") || d.truthyNum("fetal_movement_duration")) add("胎动")
    if (d.truthyNum("contraction_duration") || d.truthyNum("contraction_interval")) add("宫缩")
    // 第 229 轮：网页端 `OTHER_RECORD_CATEGORIES` 顺序是 胎动 / 宫缩 / 孕酮 / 雌二醇 / 促黄体生成素 / 三围…
    if (d.num("progesterone") != null) add("孕酮")
    if (d.num("estradiol") != null) add("雌二醇")
    if (d.num("lh") != null) add("促黄体生成素")
    // 第 230 轮：网页 `OTHER_RECORD_CATEGORIES` 在这 13 项之后才是「三围」——
    // 顺序照抄，否则「今天已记录」chips 的排列与网页对不上。
    // 第 267 轮（上游 `7b09b31` DashboardView 的 `OTHER_RECORD_CATEGORIES`）：孕囊排在这组首位
    // 第 319 轮（NAS v0.0.40）：只填了三径（大小）也算「今天记过孕囊」，与网页 `hasDataForType` 同口径
    if (d.num("gestational_sac") != null || !d.str("gestational_sac_size").isNullOrBlank()) add("孕囊")
    if (d.num("fundal_height") != null) add("宫高")
    if (d.num("abdominal_girth") != null) add("腹围")
    if (d.str("fetal_position") != null) add("胎位")
    if (d.num("cervical_length") != null) add("宫颈长度")
    if (d.num("amniotic_fluid_index") != null) add("羊水指数")
    if (d.num("umbilical_sd") != null) add("脐动脉S/D")
    if (d.num("fetal_weight_est") != null) add("胎儿估重")
    if (d.num("hemoglobin") != null) add("血红蛋白")
    if (d.num("tsh") != null) add("促甲状腺激素")
    if (d.num("ferritin") != null) add("铁蛋白")
    if (d.num("vitamin_d") != null) add("维生素D")
    if (d.num("hba1c") != null) add("糖化血红蛋白")
    if (d.num("bile_acid") != null) add("总胆汁酸")
    if (nonBlankAny(d, "bust", "waist", "hip")) add("三围")
    if (d.str("edema_level") != null) add("水肿")
    if (arrayLen(d, "symptoms") > 0) add("症状")
    if (d.str("vaginal_discharge") != null) add("分泌物")
    if (d.str("skin_condition") != null) add("皮肤状况")
    if (d.str("urination_frequency") != null) add("排尿情况")
    if (d.str("stool_record") != null) add("便便")
    if (d.truthyNum("water_intake")) add("饮水")
    if (d.str("diet_note") != null) add("饮食备注")
    if (nonBlankAny(d, "exercise_type", "exercise_duration", "exercise_intensity")) add("运动")
    if (d.str("supplement_record") != null) add("营养补充")
    if (arrayLen(d, "medication") > 0) add("用药")
    if (d.str("habit_text") != null) add("好习惯")
    if (d.str("intimacy_record") != null || d.str("intimacy_note") != null) add("爱爱")
    if (d.str("note") != null) add("备注")
    // 第 231 轮：自定义记录条目 —— 网页端 `f60c4ff` 让首页 `otherRecordedItems` 追加
    // 「今日有值的自定义条目名字」（与记录页同一份显示偏好：关掉的不出现在首页，第 233 轮）。
    CustomRecords.types.forEach { t ->
        if (RecordVisibility.isVisible(t.id) && CustomRecords.valueOf(d, t.id) != null) add(t.name)
    }
}

/**
 * 今日记录板块：标题 + 右上角入口，下面是宫格 / 「今天已记录」chips / 空态三选一。
 * 外层样式与 `SectionCard` 同款（App 全局分区卡片口径），标题字号照网页 `.section-header h3`。
 */
@Composable
private fun TodayRecordSection(daily: Row?, weightUnit: String = WeightU.KG, onRecord: () -> Unit) {
    val d = daily?.data
    val shape = RoundedCornerShape(12.dp)
    Surface(
        modifier = Modifier.fillMaxWidth().shadow(1.dp, shape),
        shape = shape,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "今日记录",
                    fontSize = 15.5.sp,
                    // h3 全局 line-height:1.3 ⇒ 20.15（第 214 轮量到 recordH3 h=20.1）
                    lineHeight = 20.15.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.15).sp,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    if (d != null) "查看详情 →" else "去记录 →",
                    fontSize = 13.sp,
                    lineHeight = 20.8.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(TR_PRIMARY),
                    modifier = Modifier.clickable(onClick = onRecord),
                )
            }
            Spacer(Modifier.height(14.dp))
            val cards = if (d == null) emptyList() else todayHealthCards(d, weightUnit)
            when {
                cards.isNotEmpty() -> GridCards(cards)
                d != null -> OtherRecorded(otherRecordedLabels(d))
                // 第 258 轮（跟上游 f30fba5）：记录项被全部隐藏时，空态要指到「＋ 添加记录项」，
                // 否则用户只会看到「今天还没有记录」，以为自己漏记了。
                RecordVisibility.hiddenCount > 0 && RecordVisibility.visibleCount == 0 ->
                    HiddenAllRecord(onRecord)
                else -> EmptyRecord(onRecord)
            }
        }
    }
}

/** 手机端 `grid-template-columns: repeat(2, 1fr)`（网页 768px 以下），gap 8 */
@Composable
private fun GridCards(cards: List<TodayHc>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        cards.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { HgCard(it, Modifier.weight(1f)) }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun HgCard(card: TodayHc, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .background(Pj.c(TR_TINT), RoundedCornerShape(10.dp))
            .padding(horizontal = 8.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (card.icon != null) Text(card.icon, fontSize = 20.sp, lineHeight = 32.sp)
        Row(verticalAlignment = Alignment.Bottom) {
            Text(card.value, fontSize = 16.sp, lineHeight = 25.6.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF1F1730))
            if (card.unit != null) {
                Text(
                    card.unit,
                    fontSize = 11.sp,
                    lineHeight = 17.6.sp,
                    fontWeight = FontWeight.Medium,
                    color = Pj.c(TR_HINT),
                    // 第 257 轮：中文单位（斤）和数字贴在一起会读成「125斤」，给一格空气；
                    // 西文单位（kg / bpm / °C）本身有字间空，不用加太多。
                    modifier = Modifier.padding(start = if (card.unit.any { it.code > 0x7F }) 3.dp else 2.dp, bottom = 2.dp),
                )
            }
        }
        Text(card.label, fontSize = 11.sp, lineHeight = 17.6.sp, color = Pj.c(TR_HINT))
    }
}

/** 有记录但没有健康指标：列出「今天记了什么」，不留空盒子（165 行说明同上） */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OtherRecorded(labels: List<String>) {
    FlowRow(
        modifier = Modifier
            .fillMaxWidth()
            .background(Pj.c(TR_TINT), RoundedCornerShape(10.dp))
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("今天已记录", lineHeight = 19.2.sp, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(TR_SECONDARY))
        labels.forEach { label ->
            Text(
                label,
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = Pj.c(TR_PRIMARY),
                modifier = Modifier
                    .background(Pj.c(TR_ELEV), RoundedCornerShape(999.dp))
                    .border(1.dp, Pj.c(TR_BORDER), RoundedCornerShape(999.dp))
                    .padding(horizontal = 9.dp, vertical = 2.dp),
            )
        }
        Text(
            "健康数据（体重 / 血压 / 胎心…）还没填，点右上角去补 →",
            fontSize = 11.sp,
            color = Pj.c(TR_HINT),
            modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
        )
    }
}

/** 记录项全被隐藏（跟上游 f30fba5「全隐藏时提示去记录页『＋ 添加记录项』」同口径） */
@Composable
private fun HiddenAllRecord(onRecord: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onRecord)
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("🙈", fontSize = 28.sp)
        Text("记录项都收起来了", lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(TR_HINT))
        Text(
            "去记录页点「＋ 添加记录项」重新打开 →",
            fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(TR_PRIMARY),
        )
    }
}

/** 一条记录都没有：整块可点，直接进记录页（`.empty-record` 1610–1617 行） */
@Composable
private fun EmptyRecord(onRecord: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onRecord)
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("📝", fontSize = 28.sp)
        Text("今天还没有记录", lineHeight = 20.8.sp, fontSize = 13.sp, color = Pj.c(TR_HINT))
        Text("点击去记录 →", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(TR_PRIMARY))
    }
}

/**
 * 第 458 轮（主线）：首页常驻的同步状态条（一行，48dp 触控）。
 *
 * 为什么放首页：§5 要求「首页或设置页常驻『待同步 N 条 / 上次成功同步时间』」。
 * 此前只有设置页同步卡有这句，得冷启 → 进设置 → 滑两屏才看得到；首页一排卡片里一个字都没有，
 * 断网时在首页记了用药 / 提醒 / 记录，用户完全看不出「这些还没到 NAS」。
 *
 * 口径（与设置页三格同一份 `SyncStatus`，不另立账）：
 * - `pending > 0 / conflicts > 0 / failed > 0` 三档都说人话，不合并成一句「同步异常」；
 * - 时刻按 NAS 墙钟显示（`lastSyncAt + Dates.nasOffsetNow()`，与设置页同一算法）；
 * - 清态也不隐藏（「全部已同步 · 上次 …」），常驻才叫常驻，不留「同步过就消失」的空档；
 * - 右侧「立即同步」走 `requestSync()`，与设置页 / 各页 PendingBar 同一个入口。
 */
@Composable
private fun HomeSyncStrip(app: AppContainer) {
    val st by app.sync.status.collectAsStateWithLifecycle()
    val waiting = st.pending > 0 || st.conflicts > 0 || st.failed > 0
    val accent = if (waiting) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)
    val title = when {
        st.running -> "正在往 NAS 传…"
        st.pending > 0 -> "还有 ${st.pending} 条只在这台手机上"
        st.conflicts > 0 -> "有 ${st.conflicts} 条冲突等你选"
        st.failed > 0 -> "有 ${st.failed} 条没传上 NAS"
        st.lastSyncAt == null -> "还没和 NAS 同步过"
        else -> "全部已同步"
    }
    val sub = buildString {
        val at = st.lastSyncAt
        if (at != null && at > 0L) {
            append("上次成功同步 ")
            append(nasHm(at + Dates.nasOffsetNow()))
        } else {
            append("联网后会自动补推")
        }
        if (st.conflicts > 0 && st.pending > 0) append(" · 冲突 ${st.conflicts}")
        if (st.failed > 0 && (st.pending > 0 || st.conflicts > 0)) append(" · 失败 ${st.failed}")
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, accent, RoundedCornerShape(12.dp))
            .padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                title,
                fontSize = 13.sp,
                lineHeight = 19.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Text(
                sub,
                fontSize = 11.sp,
                lineHeight = 16.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            st.lastError?.takeIf { !st.running }?.let {
                Text(
                    it,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    color = MaterialTheme.colorScheme.error,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Box(
            Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(8.dp))
                .clickable { app.sync.requestSync() }
                .padding(horizontal = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                if (st.running) "同步中" else "立即同步",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

/** 第 458 轮：`HH:mm`（首页同步条与设置页同一显示口径：传进来的已是 NAS 墙钟毫秒） */
private fun nasHm(ms: Long): String =
    java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(java.util.Date(ms))