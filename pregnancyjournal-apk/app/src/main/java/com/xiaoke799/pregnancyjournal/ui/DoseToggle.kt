package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.DoseToday
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 「今日用药」卡的 taken 状态：**服务端为准**（`GET /dose-today`），断网才用缓存 + 本地离线打卡。
 *
 * 首页与「用药 / 补充」页共用这一份，所以抽在这里：两张卡长得一样、口径也必须一样。
 * 用 `store.changes` 当刷新信号 —— pull 回来、本地写一笔都会触发重读。
 */
@Composable
internal fun rememberDoseTaken(app: AppContainer, today: String): MutableState<Set<String>> {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val state = remember(today) { mutableStateOf(app.repo.doseLocalTaken(today)) }
    LaunchedEffect(today, version) {
        state.value = withContext(Dispatchers.IO) {
            runCatching {
                DoseToday.takenIds(app.api, app.store, app.repo, app.repo.pregnancyId(), today)
            }.getOrDefault(app.repo.doseLocalTaken(today))
        }
    }
    return state
}

/**
 * 打卡 / 撤销（点一下切换）：**先打服务端**，成功才算数；断网退回本地 + outbox。
 * 与网页端 `DoseTodayCard.toggle` 一样是乐观更新 —— 点下去立刻有反应，失败再回滚。
 *
 * @param takenNow 点之前是不是已打卡（决定这次是打卡还是撤销）
 * @return 回滚用的「点之前」状态与结果，调用方据此提示
 */
internal suspend fun toggleDose(
    app: AppContainer,
    planId: String,
    today: String,
    takenNow: Boolean,
): DoseToday.Outcome = withContext(Dispatchers.IO) {
    runCatching {
        DoseToday.toggle(
            api = app.api,
            store = app.store,
            repo = app.repo,
            pregnancyId = app.repo.pregnancyId(),
            planId = planId,
            date = today,
            takenNow = takenNow,
        )
    }.getOrElse { e ->
        DoseToday.Outcome(DoseToday.Result.REJECTED, e.message)
    }
}

/**
 * 结果提示。成功路径网页端不弹任何提示（卡片本身勾上了就是反馈），
 * 所以这里只处理「需要解释」的三种：断网记下了、撤销要联网、服务端拒绝。
 */
internal fun toastDoseOutcome(
    ctx: android.content.Context,
    outcome: DoseToday.Outcome,
    wasCheckin: Boolean,
) {
    val text = when (outcome.result) {
        DoseToday.Result.TAKEN_ONLINE, DoseToday.Result.UNTAKEN_ONLINE,
        DoseToday.Result.UNTAKEN_LOCAL -> null
        DoseToday.Result.TAKEN_OFFLINE -> "连不上 NAS，已记在本机，联网后自动同步"
        DoseToday.Result.UNDO_NEEDS_NETWORK -> "撤销要连上 NAS（局域网或组网）"
        DoseToday.Result.REJECTED -> outcome.message?.takeIf { it.isNotBlank() }
            ?: if (wasCheckin) "打卡失败，请重试" else "撤销失败，请重试"
    }
    if (text != null) Toast.makeText(ctx, text, Toast.LENGTH_SHORT).show()
}

/**
 * 点一下「今日用药」卡片 = 打卡 / 撤销，带乐观更新与回滚。
 *
 * 与网页端 `DoseTodayCard.toggle` 的手感一致：先改界面，再发请求，失败回滚并提示；
 * 只是这里的「成功」指服务端真的写进去了（断网那次会明确说「已记在本机」）。
 */
internal fun toggleDoseOptimistic(
    app: AppContainer,
    state: MutableState<Set<String>>,
    planId: String,
    today: String,
    ctx: android.content.Context,
    scope: kotlinx.coroutines.CoroutineScope,
) {
    val wasTaken = planId in state.value
    state.value = if (wasTaken) state.value - planId else state.value + planId
    scope.launch {
        val outcome = toggleDose(app, planId, today, wasTaken)
        when (outcome.result) {
            // 服务端拒绝 / 撤销必须联网：界面回滚回点之前的样子
            DoseToday.Result.REJECTED, DoseToday.Result.UNDO_NEEDS_NETWORK ->
                state.value = if (wasTaken) state.value + planId else state.value - planId
            else -> Unit
        }
        toastDoseOutcome(ctx, outcome, wasCheckin = !wasTaken)
    }
}
