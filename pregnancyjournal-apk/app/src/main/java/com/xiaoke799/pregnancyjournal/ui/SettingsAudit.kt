package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.CacheJanitor
import com.xiaoke799.pregnancyjournal.data.Repository
import com.xiaoke799.pregnancyjournal.data.SyncStore
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failKind
import com.xiaoke799.pregnancyjournal.sync.Auditor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 设置页「数据对账」（第 121 轮）。
 *
 * 【网页端没有这一段，为什么 App 要有】
 * 这个 App 的定位是「手机上记录、同步到 NAS 合并」。同步协议本身是安全的（pull 只照 `deletions`
 * 删、本地未提交的行不被覆盖），但它有一个盲区：**两边的行数不一样时没人知道**。
 * 第 120 轮按 id 对账才发现 NAS 上少了 27 篇日记、17 条日报等一大批行 —— 本地没丢，
 * 可如果哪天用户换了手机、或者本地库被清掉，这些数据就真的没了，而界面上从来没有一处提示过。
 *
 * 所以这一段做三件事，顺序也是用户的心智顺序：
 *   ① 一点就比（[Auditor] 拉 NAS 全量 id 快照，与本地 `sync_row` 逐 id 差集，纯只读）；
 *   ② 差异分类说清（待上传 / 只在手机 / 只在 NAS，口径见 [Auditor] 文件头）；
 *   ③ 只在手机的纯文本行给一个「补推」—— 以 base=null 提交，NAS 侧按新建落库，
 *      万一其实存在则走冲突页让人选，绝不静默覆盖。
 *
 * 配色没有对应网页真值可抄，沿用设置页既有卡片语言（[SectionCard] + 主色按钮 + 红字告警），
 * 所以这里只用 `Pj.c()` 取主题令牌，不写死十六进制（深色才不会被亮度换算弄糊）。
 */
/**
 * 巡检卡的界面状态。
 *
 * 【为什么单独拎出来】它挂在 `MeScreen` 的 LazyColumn 里，而 LazyColumn 会把滚出屏幕的 item
 * 整个从组合里摘掉 —— 界面状态留在 item 内部的话，用户往下看结果、再滑回来就只剩「开始巡检」了
 * （第 121 轮实拍踩到，一次巡检要翻好几屏）。所以状态提到屏幕这一层，item 只负责画。
 */
class AuditUiState {
    var report by mutableStateOf<Auditor.Report?>(null)
    var running by mutableStateOf(false)
    /** 第 283 轮：失败不再只留一句 `message` —— 档位留着，文案统一由 `failHintOf()` 出。 */
    var errorKind by mutableStateOf<FailKind?>(null)
    var errorDetail by mutableStateOf<String?>(null)
    var note by mutableStateOf<String?>(null)
    var busyTable by mutableStateOf<String?>(null)
    /** 「改挂幽灵档案」的即时回执，贴在按钮下方（底部那条 `note` 离按钮太远，见渲染处注释）。 */
    var ghostNote by mutableStateOf<String?>(null)
    /** 同日重复的幽灵行（第 124 轮）：点「处理同日重复」后才有内容，逐条给合并 / 丢弃。 */
    var dups by mutableStateOf<List<Repository.DuplicateGhost>>(emptyList())
}

@Composable
fun AuditSection(app: AppContainer, state: AuditUiState) {
    val scope = rememberCoroutineScope()
    val auditor = remember { Auditor(app.api, app.store) }

    val report = state.report
    val running = state.running
    val errorKind = state.errorKind
    val errorDetail = state.errorDetail
    val note = state.note
    val busyTable = state.busyTable

    fun runAudit() {
        if (running) return
        state.running = true
        state.errorKind = null
        state.errorDetail = null
        state.note = null
        state.ghostNote = null
        state.dups = emptyList()
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            state.running = false
            r.onSuccess { state.report = it }
                .onFailure { e ->
                    // 「巡检失败」不是一种失败：断网 / NAS 5xx / 配对失效 / 时钟偏差要给人不同的话。
                    state.errorKind = e.failKind()
                    state.errorDetail = e.message
                }
        }
    }

    fun repush(t: Auditor.TableAudit) {
        if (busyTable != null) return
        state.busyTable = t.table
        scope.launch {
            val n = withContext(Dispatchers.IO) {
                runCatching {
                    // 幽灵档案的行推上去必被外键拒，先挑掉，别白跑一趟把失败区刷满。
                    app.repo.requeueLocalOnly(t.table, t.localOnly.filter { !it.orphan }.map { it.id })
                }
                    .getOrDefault(0)
            }
            state.busyTable = null
            if (n == 0) {
                state.note = "${t.label} 不支持在手机上补推。"
            } else {
                state.note = "已把 ${t.label} 的 $n 条排进上传队列，正在同步…"
                val ok = withContext(Dispatchers.IO) {
                    runCatching { app.sync.runSync() }.isSuccess
                }
                // 同步「跑完了」不等于「都推上去了」：实测 27 篇日记里有 1 篇属于本地幽灵档案
                // `83dffc6d…`，NAS 上没有这个 pregnancy，push 回 FOREIGN KEY constraint failed。
                // 所以按表回查 error 再说话，别把拒收说成成功。
                val errs = withContext(Dispatchers.IO) {
                    runCatching { app.store.errorCountOf(t.table) }.getOrDefault(0)
                }
                state.note = when {
                    !ok -> "已把 ${t.label} 的 $n 条排进上传队列，但这一轮同步没走通（网络？）；稍后会自动重试。"
                    errs == 0 -> "已把 ${t.label} 的 $n 条推到 NAS，下面的数字已重新核对。"
                    errs >= n -> "这 $n 条都被 NAS 拒了（多半是所属孕期档案在 NAS 上不存在），原因见下面「同步失败」。"
                    else -> "${t.label}：${n - errs} 条已推到 NAS，$errs 条被 NAS 拒收" +
                        "（多半是所属孕期档案在 NAS 上不存在），原因见下面「同步失败」。"
                }
                // 推完立刻重算，用户不用再点一次「重新巡检」才对得上账。
                val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
                r.onSuccess { state.report = it }
                    .onFailure { e ->
                        // 补推后重算也可能失败（这一轮网络又断了）：照样留档位，别留一句裸异常。
                        state.errorKind = e.failKind()
                        state.errorDetail = e.message
                    }
            }
        }
    }

    /**
     * 只是本机版本号旧了（内容逐字段一样）的行：就地改本地那一列，不推送、不产生 op（第 142 轮）。
     *
     * 为什么不推：推上去服务端只会因为 `base` 旧判成冲突，让用户在冲突页看两份一模一样的版本。
     * 为什么要修：`base` 旧了，**下一次正常编辑**就会被判成假冲突。
     */
    fun alignStamps() {
        if (busyTable != null) return
        val pairs = state.report?.tables?.map { it.table to it.drift } ?: return
        val total = pairs.sumOf { it.second.size }
        if (total == 0) return
        state.busyTable = "stamps"
        scope.launch {
            val n = withContext(Dispatchers.IO) {
                var acc = 0
                for ((table, list) in pairs) {
                    if (list.isEmpty()) continue
                    // 服务端那版的 updated_at 就在快照里；这里只认「本地少的那个版本号」
                    val stamps = list.mapNotNull { d -> d.stamp?.let { d.id to it } }
                    acc += runCatching { app.repo.adoptServerStamps(table, stamps) }.getOrDefault(0)
                }
                acc
            }
            state.note = "已把 $n 条的本地版本号对齐到 NAS —— 内容本来就一样，没有推送任何数据。"
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    /**
     * 「本地改过但没排队」的行：按本地记的基准版本重新入队。
     *
     * 走的是正常改动的老路（base = `server_updated_at`），所以服务端会按常规判冲突、
     * 落进 `sync_conflict` 等人在冲突页选 —— 这里不做任何「本地赢」的假设。
     */
    fun requeue(t: Auditor.TableAudit) {
        if (busyTable != null) return
        val ids = t.stale.map { it.id }
        if (ids.isEmpty()) return
        state.busyTable = t.table
        scope.launch {
            val n = withContext(Dispatchers.IO) {
                runCatching { app.repo.requeueStale(t.table, ids) }.getOrDefault(0)
            }
            withContext(Dispatchers.IO) { runCatching { app.sync.runSync() } }
            val conflicts = withContext(Dispatchers.IO) {
                runCatching { app.store.conflictCount() }.getOrDefault(0)
            }
            state.note = if (conflicts > 0) {
                "已把 ${t.label} 的 $n 条重新排队；其中需要你决定的已在「冲突」页（现在共 $conflicts 条）。"
            } else {
                "已把 ${t.label} 的 $n 条重新排队并同步完成。"
            }
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    /**
     * 把「幽灵档案」的行一次性改挂到当前档案（第 123 轮）。
     *
     * 为什么要有整批的入口：这些行推上去必被外键拒，而拒收卡只能一条条点（还得先让 push 撞出错误）。
     * 批量走的仍是 `base = null` 的新建语义，内容一个字不改；「同一天/同一名称已有记录」的会跳过，
     * 因为 `daily_record` 服务端没有日期唯一索引，搬过去会变成两条谁也看不见的影子行。
     */
    fun rehomeGhosts(ghost: Int) {
        if (busyTable != null || ghost <= 0) return
        state.busyTable = "ghost"
        state.ghostNote = "正在把 $ghost 条改挂到当前孕期档案…"
        scope.launch {
            // 哪些档案在 NAS 上真实存在，得现查 —— 本地那份可能还留着已删的幽灵行
            val valid = withContext(Dispatchers.IO) {
                runCatching {
                    app.api.pregnancies().objects().mapNotNull { it.str("id") }.toSet()
                }.getOrDefault(emptySet())
            }
            val res = withContext(Dispatchers.IO) {
                runCatching { app.repo.rehomeGhostRows(valid) }.getOrNull()
            }
            if (res == null) {
                state.busyTable = null
                state.ghostNote = "改挂没做成：读本地库出错，稍后再试。"
                return@launch
            }
            if (res.rehomed == 0) {
                state.busyTable = null
                state.ghostNote = if (res.skippedDuplicate > 0) {
                    "没有可改挂的行：${res.skippedDuplicate} 条在当前档案里已经有同一天的记录（" +
                        res.notes.take(3).joinToString("、") + "），要不要合并需要你来定。"
                } else {
                    "没有找到挂在幽灵档案上的行（可能已经处理过）。"
                }
                return@launch
            }
            state.ghostNote = "已把 ${res.rehomed} 条改挂到当前档案，正在同步…"
            withContext(Dispatchers.IO) { runCatching { app.sync.runSync() } }
            val failed = withContext(Dispatchers.IO) {
                runCatching { app.store.failedCount() }.getOrDefault(0)
            }
            state.ghostNote = buildString {
                append("已改挂并同步 ${res.rehomed} 条到 NAS。")
                if (res.skippedDuplicate > 0) {
                    append("另有 ${res.skippedDuplicate} 条没搬：当前档案里已经有同一天/同名的记录（")
                    append(res.notes.take(3).joinToString("、"))
                    if (res.notes.size > 3) append(" 等")
                    append("），合并与否需要你来定。")
                }
                if (failed > 0) append("同步后还有 $failed 条被 NAS 拒收，见下面「同步失败」。")
            }
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    /**
     * 找出「挂在幽灵档案上、但当前档案同一天/同名已经有记录」的那几条（第 124 轮）。
     *
     * 为什么单独一步、不跟着巡检一起算：巡检是只读的、要快，而这一步要先问服务端
     * 「哪些档案还存在」（本地那份可能还留着已删的幽灵行），再逐表比业务键 ——
     * 属于「用户想处理时才付的代价」。
     */
    fun loadDuplicates() {
        if (busyTable != null) return
        state.busyTable = "dups"
        state.ghostNote = "正在找同一天/同名的重复行…"
        scope.launch {
            val valid = withContext(Dispatchers.IO) {
                runCatching {
                    app.api.pregnancies().objects().mapNotNull { it.str("id") }.toSet()
                }.getOrDefault(emptySet())
            }
            val list = withContext(Dispatchers.IO) {
                runCatching { app.repo.duplicateGhostRows(valid) }.getOrDefault(emptyList())
            }
            state.dups = list
            state.ghostNote = if (list.isEmpty()) {
                "没有同一天/同名的重复行。"
            } else {
                "下面 ${list.size} 条跟当前档案里同一天/同名的记录撞车，挑一个处理方式。"
            }
            state.busyTable = null
        }
    }

    /**
     * 把一条重复行**并进**现有那条：以现有为底、只补空字段，然后走 upsert（base = 服务器版本），
     * 服务端看到的是「在已有版本上改」，不会多出一行。幽灵这条随后从本地删掉。
     */
    fun mergeDuplicate(d: Repository.DuplicateGhost) {
        if (busyTable != null) return
        state.busyTable = "dup:" + d.ghostId
        state.ghostNote = "正在合并 ${d.caption}…"
        scope.launch {
            val filled = withContext(Dispatchers.IO) {
                runCatching { app.repo.mergeGhostInto(d.table, d.ghostId, d.targetId) }
                    .getOrDefault(emptyList())
            }
            withContext(Dispatchers.IO) { runCatching { app.sync.runSync() } }
            val errs = withContext(Dispatchers.IO) {
                runCatching { app.store.errorCountOf(d.table) }.getOrDefault(0)
            }
            state.dups = state.dups.filterNot { it.ghostId == d.ghostId }
            state.ghostNote = buildString {
                append("已把 ${d.caption} 并进现有那条")
                if (filled.isEmpty()) {
                    append("：两边没有互补的空字段，现有记录保持原样（没有覆盖任何已有值）。")
                } else {
                    append("，补上了 ${filled.joinToString("、")}。")
                }
                if (errs > 0) append(" 同步后这张表还有 $errs 条被 NAS 拒收，见下面「同步失败」。")
            }
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    /**
     * 丢掉一条重复行。它从没上过云（`pregnancy_id` 指向 NAS 上不存在的档案），
     * 所以只删本地，远端不需要任何调用 —— 也不会留下「待删」op 去删一条不存在的行。
     */
    fun discardDuplicate(d: Repository.DuplicateGhost) {
        if (busyTable != null) return
        state.busyTable = "dup:" + d.ghostId
        scope.launch {
            val ok = withContext(Dispatchers.IO) {
                runCatching { app.repo.discardGhostRow(d.table, d.ghostId) }.getOrDefault(false)
            }
            state.dups = state.dups.filterNot { it.ghostId == d.ghostId }
            state.ghostNote = if (ok) {
                "已丢掉本地的 ${d.caption}（这条从没上过云，NAS 不受影响）。"
            } else {
                "没找到这条，可能已经被处理过。"
            }
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    /**
     * 清掉「只在本机、NAS 上也没有」的带文件索引行（第 125 轮）。
     *
     * 这类行（`checkup_report` / `pregnancy_photo`）同步的是文件索引，字节另走 multipart。
     * 它们只在本机、NAS 上又没有这个 id 时，指向的文件在手机上也不存在（`file_path` 是 NAS 侧路径），
     * 所以既补推不上去、也没法「重新上传」——留着只会让「只在手机」永远挂着一个红色数字。
     * 删的是本机索引，NAS 上没有这一行，删了不影响网页端。
     */
    fun discardLocalFileRows(t: Auditor.TableAudit) {
        if (busyTable != null) return
        val ids = t.localOnly.map { it.id }
        if (ids.isEmpty()) return
        state.busyTable = t.table
        scope.launch {
            val n = withContext(Dispatchers.IO) {
                runCatching { app.repo.discardLocalRows(t.table, ids) }.getOrDefault(0)
            }
            state.note = if (n > 0) {
                "已清掉 ${t.label} 的 $n 条本机索引（NAS 上本来就没有这些文件，网页端不受影响）。"
            } else {
                "没找到这些行，可能已经被处理过。"
            }
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    /** 「只在 NAS」的行：把增量游标退到那批最老的时间戳之前，下一次 pull 就会把它们全量带下来。 */
    fun pullDown(t: Auditor.TableAudit) {
        val since = t.serverOnlySince ?: return
        if (busyTable != null) return
        state.busyTable = t.table
        state.note = "已把同步游标退到 $since，正在拉取 ${t.label} 的 ${t.serverOnly} 条…"
        scope.launch {
            // 第 170 轮真跑修掉的坑：退游标会让 pull 重新扫过那一刻之后的**所有**行，
            // 而「内容与 NAS 不同、没排队」(stale) 的行没有 op —— `pullAllInner` 只跳过
            // `hasPending` 的行，于是这些本地改动会被 NAS 那版**整行覆盖**，静默丢掉。
            // 卡片上提示「另有 N 条内容与 NAS 不同、没排队」的同时就摆着这个按钮，用户很容易先点它。
            // 做法：退游标前先把 stale 行全部重新排队（走正常 base 比对，该冲突就冲突），
            // 再退游标；这样本地那份改动有了 op 护着，pull 会跳过它。
            val staleTables = state.report?.tables?.filter { it.stale.isNotEmpty() } ?: emptyList()
            val requeued = withContext(Dispatchers.IO) {
                var acc = 0
                for (st in staleTables) {
                    acc += runCatching {
                        app.repo.requeueStale(st.table, st.stale.map { it.id })
                    }.getOrDefault(0)
                }
                acc
            }
            if (requeued > 0) {
                withContext(Dispatchers.IO) { runCatching { app.sync.runSync() } }
                state.note = "退游标前先把 $requeued 条「内容与 NAS 不同、没排队」的改动排进上传队列" +
                    "（不然它们会被 NAS 那版整行覆盖），需要你决定的会出现在「冲突」页；" +
                    "正在把游标退到 $since，拉取 ${t.label} 的 ${t.serverOnly} 条…"
            }
            withContext(Dispatchers.IO) { runCatching { app.sync.rewindAndSyncAwait(since) } }
            state.note = buildString {
                append("已把同步游标退到 $since 并重新同步，下面的数字已重新核对。")
                // 别把「刚才顺手排了队」这句吞掉：冲突页里凭空多出一条，用户会不知道它哪来的。
                if (requeued > 0) {
                    append("退游标前先把 $requeued 条没排队的本地改动排进了上传队列（否则会被 NAS 版覆盖），")
                    append("需要你决定的在「冲突」页。")
                }
            }
            val r = withContext(Dispatchers.IO) { runCatching { auditor.run() } }
            r.onSuccess { state.report = it }
            state.busyTable = null
        }
    }

    SectionCard(
        title = "数据对账",
        subtitle = "手机负责记录、NAS 负责合并，两边本该是同一份。这里按 id 逐条比一遍，" +
            "找出只在手机里、还没上云的记录。",
    ) {
        val r = report
        Spacer(Modifier.height(14.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = { runAudit() },
                enabled = !running,
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp),
            ) {
                if (running) {
                    CircularProgressIndicator(
                        Modifier.width(16.dp).height(16.dp),
                        strokeWidth = 2.dp,
                        color = MaterialTheme.colorScheme.onPrimary,
                    )
                    Spacer(Modifier.width(8.dp))
                }
                Text(if (running) "比对中…" else if (r == null) "开始巡检" else "重新巡检")
            }
            OutlinedButton(
                onClick = {
                    state.report = null
                    state.errorKind = null
                    state.errorDetail = null
                    state.note = null
                },
                enabled = !running && r != null,
                modifier = Modifier.width(92.dp),
                shape = RoundedCornerShape(12.dp),
            ) { Text("清空") }
        }
        if (r != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AuditStat("手机", r.localTotal, Modifier.weight(1f))
                AuditStat("NAS", r.serverTotal, Modifier.weight(1f))
                AuditStat(
                    "只在手机",
                    r.localOnlyTotal,
                    Modifier.weight(1f),
                    warn = r.localOnlyTotal > 0,
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                // NAS 墙钟（第 143 轮）：`serverTime` 是 SQLite 的 UTC，直接显示会让 UTC+8 的用户
                // 看到差 8 小时的「服务端时间」。优先用 `local_time`，老服务端没有就退回原样。
                "服务端时间 " + r.serverLocalTime.ifBlank { r.serverTime }.ifBlank { "—" } +
                    if (r.pendingTotal > 0) " · 另有 ${r.pendingTotal} 条待上传（正常排队，不算差异）" else "",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (r.staleTotal > 0) {
                Spacer(Modifier.height(4.dp))
                Text(
                    "另有 ${r.staleTotal} 条内容与 NAS 不同、却没进上传队列：两边 id 都在，所以「只在手机」抓不到，" +
                        "它们会一直同步不上去。点下面的「重新排队」交给同步处理：本地版本比 NAS 旧就会进冲突页让你选，" +
                        "版本一致则直接覆盖上去。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            // 第 142 轮：版本号不同但内容逐字段一样的行。以前这类会被算进上面那条红字，
            // 用户照着点「重新排队」，服务端按 base 判成冲突，冲突页左右两边一模一样 —— 假冲突。
            if (r.driftTotal > 0) {
                Spacer(Modifier.height(4.dp))
                Text(
                    "另有 ${r.driftTotal} 条内容与 NAS 完全一致、只是本机记的版本号旧了：" +
                        "不用推数据，点一下就地对齐；不对齐的话，下次正常改这一行会被误判成冲突。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = { alignStamps() },
                    enabled = busyTable == null,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (busyTable == "stamps") {
                        CircularProgressIndicator(modifier = Modifier.height(16.dp).width(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text("对齐这 ${r.driftTotal} 条的版本号", lineHeight = 20.8.sp, fontSize = 13.sp)
                }
            }
            // 幽灵档案：这些行挂在 NAS 上已不存在的孕期档案上，点「补推」必被外键拒。
            // 一条条触发拒收再一条条点太折腾，这里给一个整批改挂的入口（第 123 轮）。
            val ghost = r.tables.sumOf { it.orphan }
            if (ghost > 0) {
                Spacer(Modifier.height(6.dp))
                Text(
                    "其中 $ghost 条挂在 NAS 上已经不存在的孕期档案上（幽灵档案），推上去会被外键拒收。" +
                        "改挂只改所属档案，内容一个字不动；当天已有记录的那几条会跳过，留给你自己定。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = { rehomeGhosts(ghost) },
                    enabled = busyTable == null,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (busyTable == "ghost") {
                        CircularProgressIndicator(modifier = Modifier.height(16.dp).width(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text("把这 $ghost 条改挂到当前档案", lineHeight = 20.8.sp, fontSize = 13.sp)
                }
                // 同日重复的那几条：批量改挂会把它们跳过去（搬过去就是两条影子行），
                // 得让人逐条选「并进现有那条」还是「丢掉多余这条」（第 124 轮）。
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = { loadDuplicates() },
                    enabled = busyTable == null,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (busyTable == "dups") {
                        CircularProgressIndicator(modifier = Modifier.height(16.dp).width(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text("处理同一天/同名的重复行", lineHeight = 20.8.sp, fontSize = 13.sp)
                }
            }
            // 改挂结果的回执贴在按钮下面、且在 `ghost > 0` 之外：搬完幽灵条数会归零，
            // 整块提示随之消失，如果回执写在块里就会「点完按钮，按钮和结果一起消失」。
            // 也不复用底部那条 `note`：对账卡按表逐条铺开，表多时底部离按钮好几屏（第 123 轮实拍踩到）。
            // 逐条列出来：左边是「手机这条写了什么」，右边是「NAS 现有这条写了什么」。
            // 不给默认选项 —— 两边的值都可能对，只有用户知道该留哪个。
            state.dups.forEach { d ->
                Spacer(Modifier.height(8.dp))
                Column(modifier = Modifier.fillMaxWidth()) {
                    Text(d.caption, lineHeight = 20.8.sp, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    Spacer(Modifier.height(2.dp))
                    Text(
                        "手机这条：" + d.ghostText,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        "NAS 现有：" + d.targetText,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { mergeDuplicate(d) },
                            enabled = busyTable == null,
                            modifier = Modifier.weight(1f),
                        ) {
                            if (busyTable == "dup:" + d.ghostId) {
                                CircularProgressIndicator(
                                    modifier = Modifier.height(16.dp).width(16.dp),
                                    strokeWidth = 2.dp,
                                )
                                Spacer(Modifier.width(8.dp))
                            }
                            Text("合并进现有", lineHeight = 20.8.sp, fontSize = 13.sp)
                        }
                        TextButton(
                            onClick = { discardDuplicate(d) },
                            enabled = busyTable == null,
                        ) {
                            Text("丢弃这条", lineHeight = 20.8.sp, fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
            val ghostNote = state.ghostNote
            if (ghostNote != null) {
                Spacer(Modifier.height(6.dp))
                Text(
                    ghostNote,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            Spacer(Modifier.height(12.dp))
            HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outline.copy(alpha = 0.16f))
            Spacer(Modifier.height(4.dp))
        }

        if (errorKind != null) {
            Spacer(Modifier.height(8.dp))
            // 不再用红字「巡检失败：<异常文本>」——那串是给开发者看的；给人看的话走 `failHintOf()`。
            // 不带「重试」按钮：本卡下面本来就有「开始巡检 / 重新巡检」，一个页面只留一个该怎么办的入口。
            FailLine(kind = errorKind, subject = "本地记录", detail = errorDetail)
        }

        r?.tables?.forEach { t ->
            AuditTableRow(
                t = t,
                busy = busyTable == t.table,
                onRepush = { repush(t) },
                onRequeue = { requeue(t) },
                onPullDown = { pullDown(t) },
                onDiscardLocal = { discardLocalFileRows(t) },
            )
        }

        if (report != null && report.tables.isEmpty()) {
            Text(
                "本地和 NAS 都还没有数据。先在任一页面记一条，再回来巡检验证通路。",
                fontSize = 13.sp,
                lineHeight = 19.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth(),
            )
        }

        if (note != null) {
            Spacer(Modifier.height(10.dp))
            Text(note, fontSize = 13.sp, lineHeight = 19.sp, color = MaterialTheme.colorScheme.primary)
        }


        Spacer(Modifier.height(10.dp))
        Text(
            "巡检只读：拉一份 NAS 的全量 id 快照，与本地逐条比，不改本地库、不动同步游标。" +
                "「补推」是以新建方式提交 —— 万一 NAS 上其实有同一条，会进冲突页让你选版本，不会被静默覆盖。" +
                "「对齐版本号」只改本机记的那一列，不推任何数据。" +
                "照片和检查报告带文件，补推只会得到空壳；这类行若只在本机、NAS 上也没有，可以直接清掉本机索引。",
            fontSize = 12.sp,
            lineHeight = 18.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    Spacer(Modifier.height(12.dp))
    // 第 244 轮（§5 兜底）：安全重建与缓存淘汰。三项非空就不许清 —— 这条不变量写死在
    // `SyncEngine.safeRebuild()` 里，界面这里只是把「还差多少条」先摆出来，别让用户点第二次才看到。
    SectionCard(
        title = "缓存与重建",
        subtitle = "手机上的数据是 NAS 的一份缓存：只有「拿过服务端回执」的行才算已同步，可以清掉再从 NAS 拉回；" +
            "还没交付的改动一条都不清。",
    ) {
        val ctx = androidx.compose.ui.platform.LocalContext.current
        val storeVersion by app.store.changes.collectAsState()
        var guard by remember { mutableStateOf<SyncStore.Unsynced?>(null) }
        var never by remember { mutableStateOf(0) }
        /** 第 386 轮：「从没拿到回执」按表拆开（表中文名 → 条数），让这串数字能被人核 */
        var neverBy by remember { mutableStateOf<List<Pair<String, Int>>>(emptyList()) }
        /** 第 443 轮：`lastAudit` 只装「真清理」（自动/手动/重建），检查另记一条
         *  —— 不再拿启动时那句「自动检查 · 未超水位」冒充「上次清理」。 */
        var lastAudit by remember { mutableStateOf<String?>(null) }
        var lastCheck by remember { mutableStateOf<String?>(null) }
        var marks by remember { mutableStateOf<CacheJanitor.Marks?>(null) }
        /** 第 304 轮：清理预演（只数不删）—— 回答「现在点清理会删什么」 */
        var preview by remember { mutableStateOf<CacheJanitor.Preview?>(null) }
        /** 第 255 轮：最近清理记录（审计环形保留最近 [SyncStore.EVICT_AUDIT_KEEP] 条） */
        var auditList by remember { mutableStateOf<List<String>>(emptyList()) }
        var busy by remember { mutableStateOf<String?>(null) }
        var cacheNote by remember { mutableStateOf<String?>(null) }
        var confirmRebuild by remember { mutableStateOf(false) }

        LaunchedEffect(storeVersion) {
            val snap = withContext(Dispatchers.IO) {
                Triple(app.store.unsynced(), app.store.neverSyncedCount(), app.store.lastEvictAudit())
            }
            guard = snap.first
            never = snap.second
            neverBy = withContext(Dispatchers.IO) { app.store.neverSyncedByTable() }
            lastAudit = snap.third
            lastCheck = withContext(Dispatchers.IO) { app.store.lastCheckAudit() }
            marks = withContext(Dispatchers.IO) {
                runCatching { CacheJanitor.marks(ctx, app.store) }.getOrNull()
            }
            preview = withContext(Dispatchers.IO) {
                runCatching { CacheJanitor.preview(ctx, app.store) }.getOrNull()
            }
            auditList = withContext(Dispatchers.IO) { app.store.evictAuditAll(5) }
            // 「还有 N 条未同步，已停止重建」是当场的判词：条数已经归零还挂着红字，
            // 用户会一边看到「全部已同步」一边看到「还有 1 条未同步」（第 244 轮真跑踩到）。
            val stale = cacheNote
            if (snap.first.total == 0 && snap.second == 0 && stale != null && stale.contains("已停止重建")) {
                cacheNote = null
            }
        }

        val g = guard
        if (g != null) {
            Text(
                if (g.total > 0) {
                    "待同步 ${g.total} 条（待传 ${g.pending} / 冲突 ${g.conflict + g.conflictOps} / 失败 ${g.failed}）"
                } else {
                    "全部已同步（0 条待传 / 0 条冲突 / 0 条失败）"
                },
                fontSize = 13.sp,
                lineHeight = 19.sp,
                fontWeight = FontWeight.Medium,
                color = if (g.total > 0) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurface,
            )
            // 第 386 轮：把「从没拿到回执 N 条」从同一行尾巴拆成单独一行，并**带表名**。
            // 原来两个数字挤在一句里：上面说「全部已同步 0/0/0」，尾巴说「从没拿到回执 2 条」，
            // 都不假（前者数 op、后者数没交付过的本地行），但用户只会读成「到底同步了没有」。
            if (never > 0) {
                val byTable = if (neverBy.isEmpty()) ""
                else "（" + neverBy.joinToString("、") { "${it.first} ${it.second} 条" } + "）"
                Spacer(Modifier.height(2.dp))
                Text(
                    "从没拿到回执 $never 条$byTable",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.error,
                )
                Text(
                    "这一行和上面不矛盾：上面数的是排队 / 冲突 / 失败三项，这一行数的是「本机有、NAS 还没有」的行" +
                        "（还没交付过，或交了没拿到逐行回执）。它们不会被清理或重建删掉 —— " +
                        "「立即同步」和下面的按钮都会先给它们补一条待推 op 再推。",
                    fontSize = 11.sp,
                    lineHeight = 17.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                // 第 429 轮：「N 条从没拿到回执」原来只报数 —— 用户看到红字却没有任何入口。
                // 同步跑起来时 `requeueDirtyOrphans` 已经把「从没交付过的行」一起补进去了，
                // 但用户不知道要按哪个键、也不知道补了没有。这里给一条 48dp 的显式出口：
                // 补建 op（不假造修订：payload 同源、base 用行上的 server_updated_at）→ 立刻踢一次同步 →
                // 三格与这行数字当场重读。失败时说清「队列保留，联网后再点」。
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = {
                        busy = "neverpush"
                        cacheNote = null
                        scope.launch {
                            val n = withContext(Dispatchers.IO) {
                                runCatching { app.sync.requeueOrphansNow() }.getOrDefault(-1)
                            }
                            val rep = runCatching { app.sync.runSync() }
                            busy = null
                            val pushed = rep.getOrNull()?.pushed ?: 0
                            val err = rep.getOrNull()?.error ?: rep.exceptionOrNull()?.message
                            // 「n = 0」不等于「没什么可做」：`requeueDirtyOrphans()` 每次同步开头都会兜一遍，
                            // 用户点按钮时这批多半**已经排进队列**了（真跑现场：飞行冷启那一趟就补建了 1 条）。
                            // 所以 n=0 也要照实说「已在队列里，这次只催同步」，并把同步结果摆出来。
                            cacheNote = when {
                                n < 0 -> "没补成：本地读库失败，稍后再点一次（这批行一直受保护，不会丢）"
                                err != null && n > 0 -> "已补建 $n 条待推 op，但同步没成：$err（队列保留，联网后再点一次）"
                                err != null -> "已在队列里（这次没有新增 op），但同步没成：$err（队列保留，联网后再点一次）"
                                // 不断言「同步完成」：退避窗口内 `syncBlocking` 会直接返回、error 为空但一条都没发，
                                // 这时写「完成」就是假汇报（R429 真跑现场踩到：飞行模式点按钮显示「完成：上传 0 条」）。
                                n > 0 -> "已补建 $n 条待推 op，并触发一次同步：这次上传 $pushed 条（没传完的看上面对应的格）"
                                else -> "已在队列里（这次没有新增 op），并触发一次同步：这次上传 $pushed 条。相册 / 检查报告要带文件的行请去各自页面补传"
                            }
                            guard = withContext(Dispatchers.IO) { app.store.unsynced() }
                            never = withContext(Dispatchers.IO) { app.store.neverSyncedCount() }
                            neverBy = withContext(Dispatchers.IO) { app.store.neverSyncedByTable() }
                            marks = withContext(Dispatchers.IO) {
                                runCatching { CacheJanitor.marks(ctx, app.store) }.getOrNull()
                            }
                        }
                    },
                    enabled = busy == null,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (busy == "neverpush") {
                        CircularProgressIndicator(
                            Modifier.width(16.dp).height(16.dp),
                            strokeWidth = 2.dp,
                        )
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(if (busy == "neverpush") "补推中…" else "现在补推这 $never 条", fontSize = 13.sp, lineHeight = 20.8.sp)
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        if (!confirmRebuild) {
            Button(
                onClick = { confirmRebuild = true; cacheNote = null },
                enabled = busy == null,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            ) {
                if (busy == "rebuild") {
                    CircularProgressIndicator(
                        Modifier.width(16.dp).height(16.dp),
                        strokeWidth = 2.dp,
                        color = MaterialTheme.colorScheme.onPrimary,
                    )
                    Spacer(Modifier.width(8.dp))
                }
                Text(if (busy == "rebuild") "重建中…" else "安全重建本地缓存")
            }
        } else {
            Text(
                "会先自检：还有 ${g?.total ?: 0} 条未同步、$never 条从没拿到回执。" +
                    "四项任一非空就停下不清；全空才清掉已同步行、从 NAS 全量重拉一遍。",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { confirmRebuild = false },
                    enabled = busy == null,
                    modifier = Modifier.weight(1f),
                ) { Text("取消") }
                Button(
                    onClick = {
                        confirmRebuild = false
                        busy = "rebuild"
                        cacheNote = null
                        scope.launch {
                            val r = withContext(Dispatchers.IO) { runCatching { app.sync.safeRebuild() } }
                            busy = null
                            r.onSuccess { cacheNote = it.message }
                                .onFailure { cacheNote = "重建失败：${it.message ?: "未知错误"}" }
                            guard = withContext(Dispatchers.IO) { app.store.unsynced() }
                            lastAudit = withContext(Dispatchers.IO) { app.store.lastEvictAudit() }; auditList = withContext(Dispatchers.IO) { app.store.evictAuditAll(5) }
                            lastCheck = withContext(Dispatchers.IO) { app.store.lastCheckAudit() }
                            never = withContext(Dispatchers.IO) { app.store.neverSyncedCount() }
                        }
                    },
                    enabled = busy == null,
                    modifier = Modifier.weight(1f),
                ) { Text("确认重建") }
            }
        }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(
            onClick = {
                busy = "evict"
                cacheNote = null
                scope.launch {
                    // 第 249 轮：手点这一下走的就是启动时那条同一个 janitor（force=true 不看水位），
                    // 顺序、保护集合、审计口径与自动清理完全一致 —— 不再有第二套「清 30 天」的写口。
                    val r = withContext(Dispatchers.IO) {
                        runCatching { CacheJanitor.run(ctx, app.store, "手动", force = true) }
                    }
                    busy = null
                    r.onSuccess { cacheNote = it }
                        .onFailure { cacheNote = "清理失败：${it.message ?: "未知错误"}" }
                    guard = withContext(Dispatchers.IO) { app.store.unsynced() }
                    lastAudit = withContext(Dispatchers.IO) { app.store.lastEvictAudit() }; auditList = withContext(Dispatchers.IO) { app.store.evictAuditAll(5) }
                    lastCheck = withContext(Dispatchers.IO) { app.store.lastCheckAudit() }
                    never = withContext(Dispatchers.IO) { app.store.neverSyncedCount() }
                    marks = withContext(Dispatchers.IO) {
                        runCatching { CacheJanitor.marks(ctx, app.store) }.getOrNull()
                    }
                    preview = withContext(Dispatchers.IO) {
                        runCatching { CacheJanitor.preview(ctx, app.store) }.getOrNull()
                    }
                }
            },
            enabled = busy == null,
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (busy == "evict") {
                CircularProgressIndicator(Modifier.width(16.dp).height(16.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text("立即检查并清理缓存", lineHeight = 20.8.sp, fontSize = 13.sp)
        }
        cacheNote?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, fontSize = 13.sp, lineHeight = 19.sp, color = MaterialTheme.colorScheme.primary)
        }
        if (lastAudit != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                "上次清理：$lastAudit",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            // 第 443 轮：从没真清过东西时，别拿「自动检查」顶上来说成「上次清理」。
            Spacer(Modifier.height(4.dp))
            Text(
                "上次清理：还没有清理过（库与缓存都在水位内，启动检查只看不动手）",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        lastCheck?.let {
            Spacer(Modifier.height(2.dp))
            Text(
                "上次检查：$it",
                fontSize = 11.sp,
                lineHeight = 17.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        // 第 255 轮（§5 淘汰审计）：审计不只在 meta 里躺着 —— 把最近几条摆到界面上，
        // 「什么时候、因为什么、清了哪张表多少条」一眼能核。只留最近 40 条（[SyncStore.EVICT_AUDIT_KEEP]）。
        if (auditList.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(
                "最近清理记录（只留最近 ${SyncStore.EVICT_AUDIT_KEEP} 条）",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            auditList.forEach { line ->
                Text(
                    "· " + line,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        // 第 249 轮（§5 水位）：把「现在离淘汰还有多远」直接摆出来，不用等被清了才知道。
        marks?.let { mk ->
            Spacer(Modifier.height(4.dp))
            Text(
                "当前水位：${mk.brief()}（阈值 40 MB / 15000 行 / 250 MB）",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = if (mk.pressured) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (mk.pressured) {
                Text(
                    "已超水位：${mk.over.joinToString("；")}",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            Text(
                "启动时会自动按水位清理；顺序固定：先清图片缓存（副本，可从 NAS 重下）→ 再清超期已同步行 → 最后 VACUUM。" +
                    "待传 / 冲突 / 失败 / 从没拿到回执 / 解不开的行，永远不会被清。",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        // 第 304 轮：预演一句。没超水位时 `run()` 只会写一条「未超水位」审计，按钮点了像没反应；
        // 这里先把「现在点它会删多少」摆出来，点完再刷新（下次要么变 0，要么还是这句）。
        preview?.let { pv ->
            Spacer(Modifier.height(4.dp))
            Text(
                pv.line(),
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (pv.nothing) {
                Text(
                    "（没有可清的副本，也没有超期已同步行：点「立即检查并清理」只会补一条审计）",
                    fontSize = 11.sp,
                    lineHeight = 17.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun AuditStat(label: String, value: Int, modifier: Modifier = Modifier, warn: Boolean = false) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(10.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
            Text(
                value.toString(),
                lineHeight = 32.sp, fontSize = 20.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (warn) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
            )
            Text(label, lineHeight = 19.2.sp, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun AuditTableRow(
    t: Auditor.TableAudit,
    busy: Boolean,
    onRepush: () -> Unit,
    onRequeue: () -> Unit,
    onPullDown: () -> Unit,
    onDiscardLocal: () -> Unit,
) {
    val dim = t.localOnly.isEmpty() && t.serverOnly == 0
    Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                t.label,
                lineHeight = 22.4.sp, fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = if (dim) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "手机 ${t.local} / NAS ${t.server}",
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        if (t.localOnly.isNotEmpty()) {
            Spacer(Modifier.height(2.dp))
            Text(
                "只在手机 ${t.localOnly.size} 条：" +
                    t.localOnly.take(3).joinToString("、") { it.caption } +
                    if (t.localOnly.size > 3) " 等" else "",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.error,
            )
            if (t.orphan > 0) {
                Spacer(Modifier.height(2.dp))
                Text(
                    "其中 ${t.orphan} 条属于 NAS 上已经不存在的孕期档案（幽灵档案），" +
                        "推上去会被外键拒；先把那份档案清掉再来补，本次只补剩下的 " +
                        "${t.localOnly.size - t.orphan} 条。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            if (t.repushable) {
                val pushable = t.localOnly.size - t.orphan
                // 全部是幽灵档案的行时（实测「每日记录」补推完剩 5 条），没有可推的了，
                // 别留一个「补推这 0 条到 NAS」的按钮让人点。
                if (pushable > 0) {
                    TextButton(onClick = onRepush, enabled = !busy) {
                        if (busy) {
                            CircularProgressIndicator(
                                Modifier.width(12.dp).height(12.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Spacer(Modifier.width(6.dp))
                        }
                        Text("补推这 $pushable 条到 NAS", lineHeight = 20.8.sp, fontSize = 13.sp)
                    }
                }
            } else {
                Text(
                    "这类行带文件（照片 / 报告），同步的是索引，文件字节走单独的上传接口。" +
                        "NAS 上没有这条索引、手机里也没有那份文件时，补推只会得到「有记录、点开是空图」的空壳。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                // 带文件的表没法「补推」，但也不该让这几位数字永远赖着不走：
                // NAS 上既然没有这一行，本机这份索引就是纯残留，删掉不影响任何人（第 125 轮）。
                TextButton(onClick = onDiscardLocal, enabled = !busy) {
                    if (busy) {
                        CircularProgressIndicator(
                            Modifier.width(12.dp).height(12.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.error,
                        )
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(
                        "清掉这 ${t.localOnly.size} 条本机索引（NAS 本来就没有）",
                        lineHeight = 20.8.sp, fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }

        if (t.stale.isNotEmpty()) {
            Spacer(Modifier.height(2.dp))
            Text(
                "内容与 NAS 不同、没排队 ${t.stale.size} 条：" +
                    t.stale.take(3).joinToString("、") { it.caption } +
                    if (t.stale.size > 3) " 等" else "",
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = MaterialTheme.colorScheme.error,
            )
            TextButton(onClick = onRequeue, enabled = !busy) {
                Text("把这 ${t.stale.size} 条重新排队上传", lineHeight = 20.8.sp, fontSize = 13.sp)
            }
        }

        // 版本号旧了、内容一致：不推送也能对齐（第 142 轮）
        if (t.drift.isNotEmpty()) {
            Text(
                "版本号旧了 ${t.drift.size} 条（内容与 NAS 一致）：" +
                    t.drift.take(3).joinToString("、") { it.caption } +
                    if (t.drift.size > 3) " 等" else "",
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        if (t.serverOnly > 0) {
            if (t.scoped) {
                Text(
                    "只在 NAS ${t.serverOnly} 条：属于另一份孕期档案的清单，手机只保留当前档案的，" +
                        "按档案裁剪，属正常。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                Text(
                    "只在 NAS ${t.serverOnly} 条（NAS 上有、这台手机没有）",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = MaterialTheme.colorScheme.error,
                )
                val since = t.serverOnlySince
                if (since != null) {
                    TextButton(onClick = onPullDown, enabled = !busy) {
                        Text("把游标退到 $since 拉下来", lineHeight = 20.8.sp, fontSize = 13.sp)
                    }
                } else {
                    Text(
                        "这批行没有 updated_at，退游标也拉不到；到对应页面重新查一次即可。",
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        if (t.pending > 0) {
            Text(
                "待上传 ${t.pending} 条（已排队，不算差异）",
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (t.truncated) {
            Text(
                "NAS 这一表还有没取完的页，本次比对不完整",
                lineHeight = 19.2.sp, fontSize = 12.sp,
                color = MaterialTheme.colorScheme.error,
            )
        }
        if (t.localOnly.isNotEmpty() || t.serverOnly > 0 || t.pending > 0) {
            Spacer(Modifier.height(6.dp))
            HorizontalDivider(
                thickness = 1.dp,
                color = MaterialTheme.colorScheme.outline.copy(alpha = 0.10f),
            )
        }
    }
}

