package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import kotlinx.coroutines.delay

sealed interface Screen {
    data object Home : Screen
    data object Records : Screen
    data object Diary : Screen
    data object Album : Screen
    data object Checkup : Screen
    data object Diet : Screen
    data object Checklist : Screen
    data object Settings : Screen
    data object Contraction : Screen
    data object Fetal : Screen
    data object DosePlan : Screen
    data object Exercise : Screen
    data object Postpartum : Screen
    data class WeeklyDetail(val week: Int?) : Screen
    data class DiaryEdit(val id: String?) : Screen
}

/**
 * 底部导航对齐网页端手机版（frontend/src/layouts/MainLayout.vue 的 tabbarItems）：
 * 首页 / 记录 / 日记 / 相册 / 产检 / 饮食 / 清单 / 设置，宫缩与胎动仍是二级页。
 */
private data class Tab(val screen: Screen, val label: String, val icon: ImageVector)

private val TABS = listOf(
    Tab(Screen.Home, "首页", TabIconHome),
    Tab(Screen.Records, "记录", TabIconRecords),
    Tab(Screen.Diary, "日记", TabIconDiary),
    Tab(Screen.Album, "相册", TabIconAlbum),
    Tab(Screen.Checkup, "产检", TabIconCheckup),
    Tab(Screen.Diet, "饮食", TabIconDiet),
    Tab(Screen.Checklist, "清单", TabIconChecklist),
    Tab(Screen.Settings, "设置", TabIconSettings),
)

@Composable
fun AppRoot(app: AppContainer) {
    val paired by app.prefs.paired.collectAsStateWithLifecycle()

    if (!paired) {
        PairScreen(app)
        return
    }

    var screen by remember { mutableStateOf<Screen>(Screen.Home) }
    var enterStats by remember { mutableStateOf(false) }

    // 冷启动先把 cacheDir 里「可随时清」的临时副本按上限收一遍（第 42 轮）：
    // 视频缓存 200MB / 8 段、视频卡片封面 40 张。之前只在「又下了一段视频」时才淘汰，
    // 不常看视频的用户那份缓存就一直躺着 —— 这两个目录都是副本，NAS 上的原件一件不动。
    val ctx = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(Unit) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching { pruneVideoCache(ctx) }
            runCatching { VideoPosters.prune(ctx) }
            // 第 249 轮（§5）：三道水位（库 40 MB / 行 15000 / 图片缓存 250 MB）超了就按固定顺序清：
            // 图片副本 → 超期已同步行 → VACUUM。没超水位时这一步只算一次水位，不动任何数据。
            runCatching { com.xiaoke799.pregnancyjournal.data.CacheJanitor.run(ctx, app.store, "启动") }
            // 第 244 轮（§5）：淘汰完 / 重建完别让库文件把空间占着不放 —— 启动时做一次 VACUUM，
            // 但不用每次冷启动都做（库才几百 KB 的家庭数据，一周一次足够，别拖慢启动）。
            runCatching {
                val last = app.store.meta("vacuum_at")?.toLongOrNull() ?: 0L
                if (System.currentTimeMillis() - last > 7L * 24 * 3600 * 1000) {
                    app.store.vacuum()
                    app.store.setMeta("vacuum_at", System.currentTimeMillis().toString())
                }
            }
        }
    }

    // 打开就同步一次；之后前台 3 分钟 / 后台 10 分钟的节拍由 AppContainer 的守护线程负责
    // （第 71 轮把循环搬过去了：Compose 的 LaunchedEffect 在息屏/切后台时靠不住）
    LaunchedEffect(Unit) {
        app.sync.runSync()
    }

    // 第 163 轮：网络恢复一次也跑一轮同步。
    // 之前「离线改完进 outbox」要等下一个节拍（前台 3 分钟）或重进 App 才补传 —— 用户看着
    // 网络已经回来了却还是「待上传 x」，会以为没同步上。这里只加一个触发点：
    // runSync 有 Mutex，撞上定时那轮只是排队，不会打两遍。
    // rememberNetworkRestart 已经吞掉「注册时回报现状」那次回调，所以这里不会把起动那轮再打一遍。
    val netEpoch = rememberNetworkRestart()
    LaunchedEffect(netEpoch) {
        if (netEpoch > 0) app.sync.requestSync()
    }

    // 网页端「孕周详情」「运动指南」都是 MainLayout 的子路由 ⇒ 底栏一直在，这两页靠切 tab 离开
    // （没有页头）。App 这边 8 个 tab 之外是「二级页」，之前一律隐藏底栏 + 自带返回顶栏；
    // 第 111 轮孕周详情、112 轮运动指南按真源去掉顶栏（Vue 模板第一块就是页面自己的内容），
    // 底栏就得跟着露出来，否则这两页没有任何可见的出口。
    // 其余二级页（用药 / 产后 / 宫缩 / 胎动 / 日记编辑）仍是「自带顶栏 + 无底栏」，不在改动范围内。
    val mainVisible = TABS.any { it.screen::class == screen::class } ||
        screen is Screen.WeeklyDetail || screen is Screen.Exercise

    // 网页端 MainLayout 的 isNavActive() 里，首页的 extraPaths 含 '/exercise-guide'、'/weekly-detail'、
    // '/dose-plan' —— 进这几个页面时**首页 tab 仍保持高亮**。App 之前这几页是「一个 tab 都不亮」，
    // 这里补上这条映射，底栏的高亮与网页端一致。
    val activeTab: Screen = when (screen) {
        is Screen.WeeklyDetail, is Screen.Exercise -> Screen.Home
        else -> screen
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            if (mainVisible) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    // 第 328 轮（§1「360–430dp 宽度自适应 + sp 跟随系统字体缩放」）：
                    // 8 个 tab 在 360dp 宽下每个只有 45dp，labelMedium(12sp) 一旦乘上系统 1.3x 字阶，
                    // 两个汉字就宽过 inner 宽度 ⇒ 被压成竖排两行（截图 r328-a/r328-b 里「首/页」「设/置」）。
                    // 现在：① 单行 + 不换行（宁可整条不折）；② 窄屏/大字阶下改用 10sp；
                    //        ③ 字阶 ≥1.6 时干脆只留图标（读屏靠 contentDescription 仍念得出名字），
                    //           避免 45dp 宽里硬塞两个放大的汉字被裁成半个字。
                    val fontScale = LocalDensity.current.fontScale
                    val labelSp = if (fontScale >= 1.15f) 10.sp else 12.sp
                    val showLabel = fontScale < 1.6f
                    TABS.forEach { tab ->
                        NavigationBarItem(
                            selected = activeTab::class == tab.screen::class,
                            onClick = { enterStats = false; screen = tab.screen },
                            icon = {
                                Icon(tab.icon, contentDescription = if (showLabel) null else tab.label)
                            },
                            label = if (!showLabel) null else {
                                {
                                    Text(
                                        tab.label,
                                        fontSize = labelSp,
                                        lineHeight = labelSp * 1.2f,
                                        maxLines = 1,
                                        softWrap = false,
                                    )
                                }
                            },
                        )
                    }
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when (val s = screen) {
                is Screen.Home -> TodayScreen(
                    app = app,
                    onRecord = { enterStats = false; screen = Screen.Records },
                    onStats = { enterStats = true; screen = Screen.Records },
                    onContraction = { screen = Screen.Contraction },
                    onFetal = { screen = Screen.Fetal },
                    onDosePlan = { screen = Screen.DosePlan },
                    onExercise = { screen = Screen.Exercise },
                    onPostpartum = { screen = Screen.Postpartum },
                    onWeeklyDetail = { week -> screen = Screen.WeeklyDetail(week) },
                    onCheckup = { screen = Screen.Checkup },
                    onChecklist = { screen = Screen.Checklist },
                    // 首页底部「核心功能」网格另外三个入口（饮食 / 日记 / 设置），与底栏 tab 同一个 Screen
                    onDiet = { screen = Screen.Diet },
                    onDiary = { screen = Screen.Diary },
                    onSettings = { screen = Screen.Settings },
                )

                is Screen.Records -> RecordsScreen(
                    app = app,
                    startInStats = enterStats,
                    onFetal = { screen = Screen.Fetal },
                    onContraction = { screen = Screen.Contraction },
                    // 第 251 轮：统计子标签空态「还没有孕期档案」→ 去设置页填孕周（上游 P3-113 #5）
                    onSettings = { screen = Screen.Settings },
                )

                is Screen.Diary -> DiaryScreen(
                    app = app,
                    onOpen = { screen = Screen.DiaryEdit(it) },
                    onNew = { screen = Screen.DiaryEdit(null) },
                )

                // 第 247 轮：相册空态里「去首页建档」要能真的切到首页（网页端 `goHome` → router.push('/')）
                is Screen.Album -> AlbumScreen(app, onHome = { screen = Screen.Home })

                // 第 261 轮：产检页写路径失败（尤其配对失效）需要一条去设置页的出口
                is Screen.Checkup -> CheckupScreen(app, onSettings = { screen = Screen.Settings })

                is Screen.Diet -> DietScreen(app)

                is Screen.Checklist -> ChecklistScreen(app)

                is Screen.Settings -> MeScreen(app, onUnpaired = { screen = Screen.Home })

                is Screen.Contraction -> ContractionScreen(app, onBack = { screen = Screen.Home })

                is Screen.Fetal -> FetalScreen(app, onBack = { screen = Screen.Home })

                is Screen.DosePlan -> DosePlanScreen(
                    app = app,
                    onBack = { screen = Screen.Home },
                    // 底部说明里的「去设置 ›」与网页端 router-link 一致，跳到消息推送设置
                    onSettings = { screen = Screen.Settings },
                )

                // 第 249 轮：未设置孕周 / 档案失败时要有出路 —— 「去设置孕周」与网页端 router-link 一致
                is Screen.Exercise -> ExerciseGuideScreen(
                    app = app,
                    onBack = { screen = Screen.Home },
                    onSettings = { screen = Screen.Settings },
                )

                // 月子：网页端底部不给 tab（8 个已到极限），首页那张 .pp-entry-card 是唯一入口
                is Screen.Postpartum -> PostpartumScreen(
                    app = app,
                    onBack = { screen = Screen.Home },
                    onChecklist = { screen = Screen.Checklist },
                    onSettings = { screen = Screen.Settings },
                )

                // 第 250 轮：无档案 / 孕周不全时给「去设置孕周」入口（与网页端 router-link 一致）
                is Screen.WeeklyDetail -> WeeklyDetailScreen(
                    app = app,
                    initialWeek = s.week,
                    onBack = { screen = Screen.Home },
                    onSettings = { screen = Screen.Settings },
                )

                is Screen.DiaryEdit -> DiaryEditScreen(app, id = s.id, onBack = { screen = Screen.Diary })
            }
        }
    }
}