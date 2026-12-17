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

    // 冷启动先把 cacheDir 里「可随时清」的临时副本按上限收一遍（第 42 轮）：
    // 视频缓存 200MB / 8 段、视频卡片封面 40 张。之前只在「又下了一段视频」时才淘汰，
    // 不常看视频的用户那份缓存就一直躺着 —— 这两个目录都是副本，NAS 上的原件一件不动。
    val ctx = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(Unit) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching { pruneVideoCache(ctx) }
            runCatching { VideoPosters.prune(ctx) }
        }
    }

    // 打开就同步一次；之后前台 3 分钟 / 后台 10 分钟的节拍由 AppContainer 的守护线程负责
    // （第 71 轮把循环搬过去了：Compose 的 LaunchedEffect 在息屏/切后台时靠不住）
    LaunchedEffect(Unit) {
        app.sync.runSync()
    }

    val mainVisible = TABS.any { it.screen::class == screen::class }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            if (mainVisible) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    TABS.forEach { tab ->
                        NavigationBarItem(
                            selected = screen::class == tab.screen::class,
                            onClick = { screen = tab.screen },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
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
                    onRecord = { screen = Screen.Records },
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
                    onFetal = { screen = Screen.Fetal },
                    onContraction = { screen = Screen.Contraction },
                )

                is Screen.Diary -> DiaryScreen(
                    app = app,
                    onOpen = { screen = Screen.DiaryEdit(it) },
                    onNew = { screen = Screen.DiaryEdit(null) },
                )

                is Screen.Album -> AlbumScreen(app)

                is Screen.Checkup -> CheckupScreen(app)

                is Screen.Diet -> DietScreen(app)

                is Screen.Checklist -> ChecklistScreen(app)

                is Screen.Settings -> MeScreen(app, onUnpaired = { screen = Screen.Home })

                is Screen.Contraction -> ContractionScreen(app, onBack = { screen = Screen.Home })

                is Screen.Fetal -> FetalScreen(app, onBack = { screen = Screen.Home })

                is Screen.DosePlan -> DosePlanScreen(app, onBack = { screen = Screen.Home })

                is Screen.Exercise -> ExerciseGuideScreen(app, onBack = { screen = Screen.Home })

                // 月子：网页端底部不给 tab（8 个已到极限），首页那张 .pp-entry-card 是唯一入口
                is Screen.Postpartum -> PostpartumScreen(
                    app = app,
                    onBack = { screen = Screen.Home },
                    onChecklist = { screen = Screen.Checklist },
                    onSettings = { screen = Screen.Settings },
                )

                is Screen.WeeklyDetail -> WeeklyDetailScreen(
                    app = app,
                    initialWeek = s.week,
                    onBack = { screen = Screen.Home },
                )

                is Screen.DiaryEdit -> DiaryEditScreen(app, id = s.id, onBack = { screen = Screen.Diary })
            }
        }
    }
}