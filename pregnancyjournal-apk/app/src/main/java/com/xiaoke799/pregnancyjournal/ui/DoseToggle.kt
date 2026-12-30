package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.DoseToday
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 「今日用药」卡要显示的全部状态（第 253 轮，跟上游 `DoseTodayCard.vue` 的 `loading / loadError / loadSeq`）。
 *
 * 为什么不能只回一个 `Set<String>`：断网时曾经的实现会静默退回缓存，界面照常显示「待服 / 已打卡」，
 * 用户以为这就是 NAS 上的事实。现在把「这一份是读来的、还是缓存的」明确摆出来，失败给重试。
 */
internal data class DoseTakenState(
    val ids: Set<String> = emptySet(),
    val day: DoseToday.Fetch? = null,
    val profileId: String = "",
    /** 正在读 NAS（卡片顶上给「正在读取今日用药…」） */
    val loading: Boolean = false,
    /** 非空 = 这次没读到，`ids` 来自缓存 + 本地离线打卡 */
    val error: String = "",
    /**
     * 第 301 轮：失败原始异常（`error` 是给人看的文本，这里留档位用的 Throwable）。
     * 有了它，卡片才能走统一 `FailLine(kind = fail?.failKind())` 分档 ——
     * 断网 / NAS 5xx / 4xx 三档文案不同，用户知道该等还是该改数据。
     */
    val fail: Throwable? = null,
    /** 服务端算出来的今日条数；null = 还没读到过 */
    val total: Int? = null,
)

/**
 * 给界面用的句柄：状态 + 正在提交的方案 id（单飞）+ 手动重试。
 *
 * `busy` 放这里而不是放卡片内部，是因为首页和「用药 / 补充」页共用同一份状态 ——
 * 两处看到的「打卡中…」必须一致，同一方案也不能被两个页面同时提交两次。
 */
internal class DoseTakenHandle(
    val state: MutableState<DoseTakenState>,
    val busy: MutableState<Set<String>>,
    val retry: () -> Unit,
)

/**
 * 「今日用药」卡的 taken 状态：**服务端为准**（`GET /dose-today`），断网才用缓存 + 本地离线打卡。
 *
 * 首页与「用药 / 补充」页共用这一份，所以抽在这里：两张卡长得一样、口径也必须一样。
 * 用 `store.changes` 当刷新信号 —— pull 回来、本地写一笔都会触发重读。
 *
 * 第 253 轮补的三件事（对应上游第 43–49 点）：
 *   ① `seq` 请求序号：切档案 / 连续刷新时，晚到的旧响应一律丢弃，不许覆盖新档案的状态；
 *   ② 失败保留缓存并置 `error`，界面给「重试」，不再静默；
 *   ③ 畸形响应（非数组 / 项里没 id）由 `DoseToday.fetch` 抛错，落失败态而不是伪装空态。
 */
@Composable
internal fun rememberDoseTaken(app: AppContainer, today: String): DoseTakenHandle {
    val version by app.store.changes.collectAsStateWithLifecycle()
    val pid = remember(version) { runCatching { app.repo.pregnancyId() }.getOrDefault("") }
    val state = remember(today, pid) {
        mutableStateOf(DoseTakenState(ids = app.repo.doseLocalTaken(today), profileId = pid, loading = pid.isNotEmpty()))
    }
    val busy = remember(today, pid) { mutableStateOf(emptySet<String>()) }
    var tick by remember(today, pid) { mutableIntStateOf(0) }
    var seq by remember(today, pid) { mutableIntStateOf(0) }
    val netEpoch = rememberNetworkRestart()
    LaunchedEffect(today, pid, version, tick, netEpoch) {
        if (pid.isBlank()) return@LaunchedEffect
        val my = ++seq
        state.value = state.value.copy(loading = true, error = "")
        val outcome = withContext(Dispatchers.IO) {
            runCatching {
                val fetched = DoseToday.fetch(app.api, pid, today)
                // 服务端那份 taken 写进缓存，断网时才有得退
                app.store.setMeta(
                    "dose_taken:$today",
                    org.json.JSONArray(fetched.ids.toList()).toString(),
                )
                fetched
            }
        }
        if (my != seq) return@LaunchedEffect               // 过期响应直接丢
        outcome.onSuccess { fetched ->
            state.value = DoseTakenState(
                ids = fetched.ids + app.repo.doseLocalTaken(today).filter { app.repo.doseLocalPendingRow(it, today) != null },
                profileId = pid, day = fetched,
                loading = false,
                error = "",
                total = fetched.total,
            )
        }.onFailure { e ->
            state.value = DoseTakenState(
                ids = DoseToday.cached(app.store, today) + app.repo.doseLocalTaken(today),
                profileId = pid, day = state.value.day,
                loading = false,
                error = DoseToday.errText(e),
                fail = e,
                total = null,
            )
        }
    }

    return remember(today, pid) {
        DoseTakenHandle(state = state, busy = busy, retry = { tick++ })
    }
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
 *
 * 第 253 轮（上游第 50 点）：同一条方案在途时**直接 return**（单飞），
 * 界面上按钮同时置灰 + `stateDescription`「打卡中」，防止连点发两次请求。
 */
internal fun toggleDoseOptimistic(
    app: AppContainer,
    handle: DoseTakenHandle,
    planId: String,
    today: String,
    ctx: android.content.Context,
    scope: CoroutineScope,
) {
    if (planId in handle.busy.value) return
    val state = handle.state
    val wasTaken = planId in state.value.ids
    handle.busy.value = handle.busy.value + planId
    state.value = state.value.copy(ids = if (wasTaken) state.value.ids - planId else state.value.ids + planId)

    scope.launch {
        val outcome = toggleDose(app, planId, today, wasTaken)
        when (outcome.result) {
            // 服务端拒绝 / 撤销必须联网：界面回滚回点之前的样子
            DoseToday.Result.REJECTED, DoseToday.Result.UNDO_NEEDS_NETWORK ->
                state.value = state.value.copy(
                    ids = if (wasTaken) state.value.ids + planId else state.value.ids - planId,
                )
            else -> Unit
        }
        handle.busy.value = handle.busy.value - planId
        toastDoseOutcome(ctx, outcome, wasCheckin = !wasTaken)
        if (outcome.result == DoseToday.Result.TAKEN_ONLINE || outcome.result == DoseToday.Result.UNTAKEN_ONLINE) handle.retry()
    }
}
