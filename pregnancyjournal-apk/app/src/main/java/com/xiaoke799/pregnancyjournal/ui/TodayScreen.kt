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
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.flag
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.str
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
)

@Composable
fun TodayScreen(
    app: AppContainer,
    onRecord: () -> Unit,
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
    val today = Dates.todayStr()
    val ctx = androidx.compose.ui.platform.LocalContext.current

    val model = remember(version) {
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
        )
    }
    // 产后：首页看板、「本周变化」都换口径（DashboardView.vue 的 isPostpartum 分支）
    val postpartum = model.postpartumDay != null && model.postpartumDay >= 1

    // 今日用药的 taken：服务端为准（GET /dose-today），与「用药 / 补充」页共用同一份实现，
    // 否则家人在网页端打的卡在首页永远显示「待服」。
    val doseTaken = rememberDoseTaken(app, today)
    val doseScope = rememberCoroutineScope()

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
    LaunchedEffect(today, version) {
        dash = withContext(Dispatchers.IO) {
            runCatching {
                val pid = app.repo.pregnancyId()
                val data = app.api.dashboard(pid)
                HomeDash(
                    tools = ToolStats(
                        fmSessions = data.optInt("fetal_movement_sessions"),
                        ctSessions = data.optInt("contraction_sessions"),
                        ctActive = data.optBoolean("contraction_active", false),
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
                )
            }.getOrDefault(HomeDash())
        }
    }
    // 「记一笔」小弹窗：与记录页共用 QuickLog.kt 那一份（字段 / 校验 / 追加·改为 全是同一实现）
    var quickLogType by remember { mutableStateOf<QuickLogType?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item { HomeHero(model, today) }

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
        item {
            DoseTodayCard(
                items = model.plans,
                takenIds = doseTaken.value,
                timesOf = { app.repo.planTimes(it.data) },
                onToggle = { plan ->
                    toggleDoseOptimistic(app, doseTaken, plan.id, today, ctx, doseScope)
                },
                emptyText = "今天没有按医嘱要服的药品 / 补充剂。",
                manageAction = {
                    Text(
                        "管理 ›",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable(onClick = onDosePlan),
                    )
                },
            )
        }

        item {
            ReminderBoardCard(app, serverTodos = dash.todos, postpartum = postpartum)
        }

        // 网页端首页的 .eg-entry-card：运动指南入口（首页是唯一入口，不占底部 tab）
        item {
            ExerciseEntryCard(
                postpartum = postpartum,
                onClick = onExercise,
            )
        }

        // 月子入口（DashboardView.vue 的 .pp-entry-card）：底部 8 个 tab 已到极限，
        // 手机端不给月子单开 tab，这一张卡就是唯一入口。
        item {
            PostpartumEntryCard(
                day = model.postpartumDay,
                onClick = onPostpartum,
            )
        }

        // 网页端 `.tool-row v-if="!isPostpartum"`：产后藏掉这两张卡（已经没有胎动可数，
        // 宫缩计时器算的是产程，留着只会误导）。
        if (!postpartum) {
            item {
                ToolRow(
                    daily = model.daily?.data,
                    tools = dash.tools,
                    weeks = if (model.gestation.known) model.gestation.weeks else null,
                    onFetal = onFetal,
                    onContraction = onContraction,
                    onQuickLog = { quickLogType = it },
                )
            }
        }

        // 网页端「今日记录」板块（DashboardView.vue 209–247 行 + healthCards 954–987 行）：
        // 数据驱动宫格（9 类健康指标），没有健康指标但有记录时列「今天已记录」类目 chips，
        // 一条都没有才是空态。原来这里是固定 6 格「今日概览」瓦片，和网页端不是一套口径。
        item {
            TodayRecordSection(daily = model.daily, onRecord = onRecord)
        }

        // 网页端「宝宝成长曲线」（DashboardView.vue 249–265 行）：产后不显示 —— 曲线画的是胎儿身长体重，
        // 产后看「第 25 周 · 一个橡子南瓜」只会莫名其妙；一条曲线数据都没有时整块也不渲染。
        if (!postpartum && dash.curve.isNotEmpty()) {
            item {
                GrowthCurveCard(
                    week = if (model.gestation.known) model.gestation.weeks else null,
                    dev = dash.development,
                    curve = dash.curve,
                    mother = dash.motherWeights,
                )
            }
        }

        // 网页端「产检建议」（267–293 行）：当前周 ± 前 2 / 后 4 周内还没做的标准排期，最多 5 条。
        // 产后隐藏（唐筛 / 大排畸这些已经过去了，留「4 天后」只会让人以为漏做；产后复查在月子页）。
        if (!postpartum && dash.recommended.isNotEmpty()) {
            item {
                RecommendedCheckupsCard(items = dash.recommended, onOpen = onCheckup)
            }
        }

        // 网页端「准备清单」（DashboardView.vue 295–309 行）：必备进度条 + 「🔥 必备 X/Y 60% · 全部 A/B」，
        // 一条清单项都没有时整块不渲染（`v-if="checklistProgress && checklistProgress.total > 0"`）。
        if (model.checklist.total > 0) {
            item {
                ChecklistProgressCard(progress = model.checklist, onOpen = onChecklist)
            }
        }

        // 网页端「最近产检」（311–324 行）：已完成产检里 checkup_date 最新的一条，右侧写当时孕周。
        // 产后也照常显示（网页端这一块没有 isPostpartum 条件）。
        dash.lastCheckup?.let { last ->
            item {
                LastCheckupCard(last = last, onOpen = onCheckup)
            }
        }

        // 网页端首页最后一块「核心功能入口」（DashboardView.vue 326–355 行）：一排 5 张主题渐变小卡，
        // 卡上是「名字 + 一句状态」，点了就进对应的 tab（记录 / 饮食 / 日记 / 产检 / 设置）。
        // 此前 README 记的是「App 未做（待定）」，本轮按「逐屏对齐」的目标补上；不想要的话删掉这一个 item 即可回到旧样。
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
private fun HomeHero(model: TodayModel, today: String) {
    val g = model.gestation
    val postpartum = model.postpartumDay != null && model.postpartumDay >= 1
    val gradient = when {
        postpartum -> listOf(Pj.c(0xFF97E3A8), Pj.c(0xFF5BBE70))
        g.stage == "early" -> listOf(Pj.c(0xFFFFC784), Pj.c(0xFFFF9A52))
        g.stage == "mid" -> listOf(Pj.c(0xFF7DD0F4), Pj.c(0xFF2196D4))
        g.stage == "late" -> listOf(Pj.c(0xFFFF9EC0), Pj.c(0xFFC44680))
        g.stage == "preparing" -> listOf(Pj.c(0xFFCBB8E0), Pj.c(0xFF8A7BB3))
        g.known -> listOf(Pj.c(0xFFE06A78), Pj.c(0xFFF09A86))
        else -> listOf(Pj.c(0xFFCBB8E0), Pj.c(0xFF8A7BB3))
    }

    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Brush.linearGradient(gradient))
    ) {
        // 光斑（网页端 orb-1/2/3，只是装饰，不许吃掉点击）
        Box(
            Modifier
                .offset(x = 300.dp, y = (-50).dp)
                .size(140.dp)
                .background(Color.White.copy(alpha = 0.2f), CircleShape),
        )
        Box(
            Modifier
                .offset(x = (-16).dp, y = 116.dp)
                .size(90.dp)
                .background(Color.White.copy(alpha = 0.14f), CircleShape),
        )
        Box(
            Modifier
                .offset(x = 40.dp, y = 30.dp)
                .size(28.dp)
                .background(Color.White.copy(alpha = 0.32f), CircleShape),
        )

        Column(
            Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, end = 16.dp, top = 22.dp, bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (postpartum) {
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
                // 三态口径照 `DashboardView.vue` 475–496 行：
                // - 备孕期（LMP 在未来）：标签「距预产期」，副行「备孕期 · 距末次月经约 N 天 · 备孕期 · 预产期 …」
                // - 已过预产期：标签「已过预产期」，副行「已过预产期 N 天 · 预产期后 · 预产期 …」
                // - 正常：标签「距离预产期」，副行「X周Y天 · 孕X期 · 预产期 …」
                // 大数字照网页 `heroNumber = String(realtimeDaysUntilDue)`：过期时 daysUntilDue 是负数，
                // 网页原样显示「-36」（本轮改，之前 App 取绝对值，与真源差一格）。
                val pre = g.totalDays < 0
                val overdue = g.daysLeft < 0
                val label = when {
                    pre -> "距预产期"
                    overdue -> "已过预产期"
                    else -> "距离预产期"
                }
                val metaLeft = when {
                    pre -> "备孕期 · 距末次月经约${-g.totalDays}天 · ${g.trimester}"
                    overdue -> "已过预产期 ${-g.daysLeft} 天 · ${g.trimester}"
                    else -> "${g.weeks}周${g.days}天 · ${g.trimester}"
                }
                HeroCountdown(
                    label = label,
                    number = g.daysLeft.toString(),
                    metaLeft = metaLeft,
                    // 网页端这里直接拼的是 `pregnancy.due_date` 原值（2027-03-27），不是 MM-DD
                    metaRight = g.dueDate?.let { "预产期 $it" } ?: "",
                )
            } else {
                // 没档案 / 没末次月经也没预产期：网页端 `age = null` 时照常渲染同一条 DOM——
                // 标签 «距离预产期»、大数字 `daysUntilDue ?? 0` = 0、副行 «--周--天»，预产期那一段不渲染。
                // 底色网页取 `stage-unknown`（CSS 里没定义 ⇒ 白卡白字，正文根本看不见），
                // App 沿用上面的浅紫渐变保证可读，值是逐字对齐的。
                HeroCountdown(
                    label = "距离预产期",
                    number = "0",
                    metaLeft = "--周--天",
                    metaRight = "",
                )
            }
        }
    }
}

/** `.countdown-label` + `.countdown-row` + `.countdown-meta` 三段，孕期/产后共用 */
@Composable
private fun HeroCountdown(label: String, number: String, metaLeft: String, metaRight: String) {
    Text(
        label,
        fontSize = 12.5.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 2.sp,
        color = Color.White.copy(alpha = 0.88f),
    )
    Spacer(Modifier.height(6.dp))
    Row {
        Text(
            number,
            fontSize = 44.sp,
            fontWeight = FontWeight.Black,
            lineHeight = 44.sp,
            letterSpacing = (-1).sp,
            color = Color.White,
            modifier = Modifier.alignByBaseline(),
        )
        Spacer(Modifier.width(6.dp))
        Text(
            "天",
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = Color.White.copy(alpha = 0.9f),
            modifier = Modifier.alignByBaseline(),
        )
    }
    Spacer(Modifier.height(8.dp))
    Row {
        Text(
            metaLeft,
            fontSize = 13.sp,
            color = Color.White.copy(alpha = 0.92f),
        )
        if (metaRight.isNotBlank()) {
            Text(
                "·",
                fontSize = 13.sp,
                color = Color.White.copy(alpha = 0.5f),
                modifier = Modifier.padding(horizontal = 8.dp),
            )
            Text(
                metaRight,
                fontSize = 13.sp,
                color = Color.White.copy(alpha = 0.92f),
            )
        }
    }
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
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    tip.first,
                    fontSize = 13.sp,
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
                Brush.linearGradient(listOf(Pj.c(0xFFF0EBFB), Pj.c(0xFFE8F2FB))),
                RoundedCornerShape(12.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("🤸", fontSize = 28.sp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("孕期运动指南", fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(
                if (postpartum) "产后先从盆底肌和散步开始 · 别急着恢复孕前强度"
                else "根据孕周推荐适合的运动 · 科学助力顺产",
                fontSize = 12.sp,
                color = Pj.c(0xFF888888),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Text(
            "→",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = Pj.c(0xFF7C5CBF),
        )
    }
}

/**
 * 首页「月子」入口（DashboardView.vue 的 `.pp-entry-card`）：骨架同运动卡，
 * 底色换成暖米→薄荷（#FFF9EC → #F1FAF4），箭头用品牌色而不是紫。
 * 标题/说明与网页端 `ppEntryTitle / ppEntrySub` 同一套分支。
 */
@Composable
private fun PostpartumEntryCard(day: Int?, onClick: () -> Unit) {
    val title = if (day != null && day >= 1) "月子 · 产后第 $day 天" else "月子 · 产后恢复"
    val left = com.xiaoke799.pregnancyjournal.data.Postpartum.daysLeft(day) ?: 0
    val sub = when {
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
        Text("🌙", fontSize = 28.sp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(
                sub,
                fontSize = 12.sp,
                color = Pj.c(0xFF888888),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Text(
            "→",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.primary,
        )
    }
}

// ===== 宫缩 / 胎动 工具卡（`DashboardView.vue` 模板 150–187 行 + CSS 1518–1574） =====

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
    val ctActive: Boolean = false,
)

/**
 * 胎动卡一行字（`fetalMovementStatText`，843–861 行）。
 * 「N 次会话 · 共 M 次」只在 N > 1 时写 —— 一次会话时两个数字一样，写出来只会让人以为算重了。
 */
private fun statFetalMovement(d: JSONObject?, sessions: Int): String {
    val c = d?.num("fetal_movement_count")
    val dur = d?.num("fetal_movement_duration")
    if (c == null && dur == null) return "今天还没记 · 点「记一笔」或点卡片进计数器"
    val head = when {
        c == null -> "今日次数未记"
        sessions > 1 -> "今日 $sessions 次会话 · 共 ${trimNumber(c)} 次"
        else -> "今日 ${trimNumber(c)} 次"
    }
    return if (dur != null && dur != 0.0) "$head · 用时 ${trimNumber(dur)} 分钟" else head
}

/**
 * 宫缩卡一行字（`contractionStatText`，886–908 行）。
 * ⚠️ 计时中**不盖掉**当天已记的统计：状态放最前，数字照常拼在后面。
 */
private fun statContraction(d: JSONObject?, sessions: Int, active: Boolean): String {
    val c = d?.num("contraction_count")
    val dur = d?.num("contraction_duration")
    val itv = d?.num("contraction_interval")
    if (active && c == null && dur == null && itv == null) return "计时中…（点卡片继续）"
    if (!active && c == null && dur == null && itv == null) {
        return "今天还没记 · 点「记一笔」或点卡片进计时器"
    }
    val sb = StringBuilder(if (active) "计时中… " else "")
    when {
        c == null -> sb.append("今日次数未记")
        sessions > 1 -> sb.append("今日 $sessions 次会话 · 共 ${trimNumber(c)} 次")
        else -> sb.append("今日 ${trimNumber(c)} 次")
    }
    if (dur != null && dur != 0.0) sb.append(" · 持续 ${trimNumber(dur)} 秒")
    if (itv != null && itv != 0.0) sb.append(" · 间隔 ${trimNumber(itv)} 分")
    return sb.toString()
}

/** 手机端 `grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px` */
@Composable
private fun ToolRow(
    daily: JSONObject?,
    tools: ToolStats,
    weeks: Int?,
    onFetal: () -> Unit,
    onContraction: () -> Unit,
    onQuickLog: (QuickLogType) -> Unit,
) {
    // 空态判据与 `hasFetalMovementData` / `hasContractionData` 同口径（`utils/format.ts` 264–286 行）：
    // 判「填没填」用 `!= null`，不是真值判断 —— 手填 0 次是用户明确表达的事实，照样不算空。
    val fmEmpty = daily?.num("fetal_movement_count") == null &&
        daily?.num("fetal_movement_duration") == null
    val ctEmpty = !tools.ctActive &&
        daily?.num("contraction_count") == null &&
        daily?.num("contraction_duration") == null &&
        daily?.num("contraction_interval") == null

    // 临床参考（不是诊断）：只给一行结论，判不出来就不显示（`clinical-standards.ts` 同一个返回）
    val fmJudge = Clinical.judgeFetalMovement(
        count = daily?.num("fetal_movement_count")?.toInt(),
        durationMin = daily?.num("fetal_movement_duration"),
        weeks = weeks,
    )
    val ctJudge = Clinical.judgeContraction(
        durationSec = daily?.num("contraction_duration")?.toInt(),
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
            stat = statContraction(daily, tools.ctSessions, tools.ctActive),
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
            stat = statFetalMovement(daily, tools.fmSessions),
            empty = fmEmpty,
            live = false,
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
            .background(Brush.linearGradient(listOf(Pj.c(0xFFFDF1F5), Pj.c(0xFFF2F0FD))))
            .border(1.dp, Color.White.copy(alpha = 0.6f), shape)
            .clickable(onClick = onCard)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) { icon() }
            Spacer(Modifier.width(6.dp))
            Text(
                title,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            stat,
            fontSize = 12.sp,
            lineHeight = 16.sp,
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
                lineHeight = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(judge.color),
            )
        }
        Surface(
            shape = RoundedCornerShape(6.dp),
            color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.2f)),
            modifier = Modifier.clickable(onClick = onLog),
        ) {
            Text(
                "记一笔",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
            )
        }
    }
}


// ===== 准备清单 / 最近产检（`DashboardView.vue` 模板 295–324 行 + CSS 1619–1630） =====

/**
 * 分区壳子：与「今日记录」那块同一套外观（圆角 20、1dp 淡描边、内边距 16），
 * 标题行右侧是网页端 `.view-all`（13sp、主色、SemiBold）。
 */
@Composable
private fun HomeSection(
    title: String,
    action: String? = null,
    onAction: (() -> Unit)? = null,
    hint: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    title,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                // 成长曲线那块右侧是 `.section-hint`（「第 N 周」，不可点），
                // 其它块是 `.view-all` 链接（主色 13sp）—— 两种形态由参数决定。
                when {
                    hint != null -> Text(hint, fontSize = 12.sp, color = Pj.c(TR_HINT))
                    action != null && onAction != null -> Text(
                        action,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Pj.c(TR_PRIMARY),
                        modifier = Modifier.clickable(onClick = onAction),
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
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
                color = Pj.c(0xFF64748B),
            )
            Text(
                "${progress.mandatoryPercent}%",
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(TR_PRIMARY),
                modifier = Modifier.padding(start = 4.dp),
            )
            Text(
                "· 全部 ${progress.checked}/${progress.total}",
                fontSize = 12.sp,
                color = Pj.c(0xFF94A3B8),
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
                .background(Pj.c(0xFFF8FAFC), RoundedCornerShape(10.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                last.str("checkup_type").orEmpty(),
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.width(8.dp))
            Text(mdDash(last.str("checkup_date")), fontSize = 12.sp, color = Pj.c(TR_HINT))
            Spacer(Modifier.weight(1f))
            if (week != null) {
                Text(
                    "孕${week}周",
                    fontSize = 13.sp,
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
    val cards = listOf(
        CoreCardSpec(
            label = "记录",
            desc = if (hasTodayRecord) "今日已记录" else "今日未记录",
            colors = listOf(Pj.c(0xFFFFE8F0), Pj.c(0xFFFFC4D8)),
            onClick = onRecord,
        ),
        CoreCardSpec("饮食", "今日吃什么", listOf(Pj.c(0xFFFFF3E0), Pj.c(0xFFFFD9A6)), onDiet),
        CoreCardSpec("日记", "记录孕期点滴", listOf(Pj.c(0xFFECE7FF), Pj.c(0xFFC8C0F0)), onDiary),
        CoreCardSpec(
            label = "产检",
            desc = if (upcomingCheckups > 0) "${upcomingCheckups}项待完成" else "查看产检计划",
            colors = listOf(Pj.c(0xFFE0F5F1), Pj.c(0xFFA8E0D0)),
            onClick = onCheckup,
        ),
        CoreCardSpec("设置", "数据与管理", listOf(Pj.c(0xFFF5E8FF), Pj.c(0xFFDCC0F0)), onSettings),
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
    val shape = RoundedCornerShape(16.dp)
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
                lineHeight = labelSp * 1.25f,
                fontWeight = FontWeight.Bold,
                color = Pj.c(0xFF1E293B),
                maxLines = 1,
            )
            Text(
                spec.desc,
                fontSize = descSp,
                lineHeight = descSp * 1.2f,
                color = Pj.c(0xFF94A3B8),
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
        GrowthChart(curve = curve, mother = mother, currentWeek = week)
    }
}

/** `.dev-chip`：底色 #f3e8ff、字色 #7c3aed、12sp/600、圆角 8、内边距 4/10 */
@Composable
private fun devChip(text: String) {
    if (text.isBlank()) return
    Text(
        text,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        color = Pj.c(0xFF7C3AED),
        modifier = Modifier
            .background(Pj.c(0xFFF3E8FF), RoundedCornerShape(8.dp))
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
private fun GrowthChart(curve: List<CurvePoint>, mother: List<MotherWeight>, currentWeek: Int?) {
    val measurer = rememberTextMeasurer()
    val axisColor = Pj.c(0xFF94A3B8)
    // 网页端 splitLine 取 chartPalette(light).splitLine = #f1f5f9（比 axisLine #e2e8f0 更淡）
    val gridColor = Pj.c(0xFFF1F5F9)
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
                val t = measurer.measure(axisNum(v), TextStyle(fontSize = 10.sp, color = motherColor))
                drawText(t, topLeft = Offset(padLeft + w + 4.dp.toPx(), y - t.size.height / 2f))
            }
        }

        // 轴名：「宝宝(g)」左上紫、「妈妈(kg)」右上粉（10sp）
        val babyName = measurer.measure("宝宝(g)", TextStyle(fontSize = 10.sp, color = fetalColor))
        drawText(babyName, topLeft = Offset(padLeft, padTop - babyName.size.height - 2.dp.toPx()))
        if (mother.isNotEmpty()) {
            val momName = measurer.measure("妈妈(kg)", TextStyle(fontSize = 10.sp, color = motherColor))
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
                val momLine = momWeight?.let { measurer.measure("妈妈体重：${jsNumText(it)}kg", tipStyle) }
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
                    color = Pj.c(0xFFE2E8F0),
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
            val t = measurer.measure(label, TextStyle(fontSize = 9.sp, color = Pj.c(0xFF64748B)))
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
    HomeSection(title = "产检建议", action = "全部 →", onAction = onOpen) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items.forEach { item ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Pj.c(0xFFF0F9FF)),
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
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = Pj.c(0xFF3B82F6),
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                            maxLines = 1,
                            modifier = Modifier
                                .widthIn(min = 48.dp)
                                .background(Pj.c(0xFFDBEAFE), RoundedCornerShape(6.dp))
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    item.name,
                                    fontSize = 13.sp,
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
                                    color = Pj.c(TR_HINT),
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                        }
                        Text(
                            daysUntilText(item.daysUntil),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = when {
                                item.daysUntil != null && item.daysUntil < 0 -> Pj.c(0xFFEF4444)
                                item.daysUntil != null && item.daysUntil <= 14 -> Pj.c(0xFFF59E0B)
                                else -> Pj.c(0xFF94A3B8)
                            },
                        )
                    }
                }
            }
        }
    }
}

/** `n-tag size=tiny type=error` 必检（红）/ `type=warning` 选检（琥珀），无边框 */
@Composable
private fun CheckupTag(mandatory: Boolean) {
    Text(
        if (mandatory) "必检" else "选检",
        fontSize = 10.sp,
        fontWeight = FontWeight.SemiBold,
        color = if (mandatory) Pj.c(0xFFDC2626) else Pj.c(0xFFB45309),
        maxLines = 1,
        modifier = Modifier
            .background(
                if (mandatory) Pj.c(0xFFFEE2E2) else Pj.c(0xFFFEF3C7),
                RoundedCornerShape(4.dp),
            )
            .padding(horizontal = 5.dp, vertical = 1.dp),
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
private fun todayHealthCards(d: JSONObject): List<TodayHc> {
    val out = ArrayList<TodayHc>()
    d.num("weight")?.let { out += TodayHc("weight", jsNum(it).orEmpty(), "kg", "体重") }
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
}

/**
 * 今日记录板块：标题 + 右上角入口，下面是宫格 / 「今天已记录」chips / 空态三选一。
 * 外层样式与 `SectionCard` 同款（App 全局分区卡片口径），标题字号照网页 `.section-header h3`。
 */
@Composable
private fun TodayRecordSection(daily: Row?, onRecord: () -> Unit) {
    val d = daily?.data
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "今日记录",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    if (d != null) "查看详情 →" else "去记录 →",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(TR_PRIMARY),
                    modifier = Modifier.clickable(onClick = onRecord),
                )
            }
            Spacer(Modifier.height(10.dp))
            val cards = if (d == null) emptyList() else todayHealthCards(d)
            when {
                cards.isNotEmpty() -> GridCards(cards)
                d != null -> OtherRecorded(otherRecordedLabels(d))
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
        if (card.icon != null) Text(card.icon, fontSize = 20.sp)
        Row(verticalAlignment = Alignment.Bottom) {
            Text(card.value, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF1F1730))
            if (card.unit != null) {
                Text(
                    card.unit,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    color = Pj.c(TR_HINT),
                    modifier = Modifier.padding(start = 1.dp, bottom = 2.dp),
                )
            }
        }
        Text(card.label, fontSize = 11.sp, color = Pj.c(TR_HINT))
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
        Text("今天已记录", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(TR_SECONDARY))
        labels.forEach { label ->
            Text(
                label,
                fontSize = 12.sp,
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
        Text("今天还没有记录", fontSize = 13.sp, color = Pj.c(TR_HINT))
        Text("点击去记录 →", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(TR_PRIMARY))
    }
}
