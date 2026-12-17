package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页最后只剩「当天备注」这一个合并入口：饮食 / 运动 / 营养补充 / 用药 / 好习惯
 * 在第 9 轮都拆成了各自的弹窗（见 MetricEdit.kt），三围 / 体温 / 胎心 / 症状 / 睡眠等
 * 在第 7、8 轮已拆走。
 *
 * ⚠️ 只提交 `note` **一个字段**：别的字段都搬进弹窗了，这里若顺手 put 一个 `null`，
 *    就会把弹窗刚写进去的值清掉（第 7、8 轮踩过这条）。
 * ⚠️ `note` 是**按天共享**的一列（睡眠把 `22:00~07:00` 存这里、用药/运动弹窗也写它），
 *    所以这里只是「直接改备注」的入口，读的是同一列，不额外拆字段。
 */
private data class ExtraForm(
    val note: String = "",
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("note", note.ifBlank { null } ?: JSONObject.NULL)
    }

    companion object {
        fun from(row: Row?): ExtraForm {
            val d = row?.data ?: return ExtraForm()
            return ExtraForm(note = d.str("note") ?: "")
        }
    }
}

@Composable
fun RecordsScreen(
    app: AppContainer,
    onFetal: () -> Unit = {},
    onContraction: () -> Unit = {},
) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    var dateStr by remember { mutableStateOf(Dates.todayStr()) }
    var subTab by remember { mutableStateOf(RecordSubTab.RECORD) }
    // 「＋ 添加」在操作栏里，但各类型的弹窗状态都在 RecordBody 内部：
    // 这里只传「要点开哪一类」，由 RecordBody 收到后打开并把请求清掉（第 31 轮）。
    var addRequest by remember { mutableStateOf<RecordCategory?>(null) }

    // 固定头部（月历 + 操作栏）与网页端一致：只有下面的列表区域滚动，
    // 统计子标签也照样顶着这块月历（RecordView.vue 的 calendar-section 在 v-if 之外）。
    Column(Modifier.fillMaxSize()) {
        RecordCalendar(app, version, dateStr) { dateStr = it }
        RecordActionBar(dateStr, subTab, { subTab = it }, { addRequest = it })
        // 网页端 `preview-section`：这一天已经记下的指标做成一排小卡（最多 6 张、3 列、
        // 固定不滚动），扫一眼就知道「今天记了什么」。之前 App 完全没这块。
        if (subTab == RecordSubTab.RECORD) {
            val dayRow = remember(version, dateStr) { app.repo.daily(dateStr) }
            RecordPreviewRow(dayRow?.data)
        }
        Box(Modifier.fillMaxWidth().weight(1f)) {
            if (subTab == RecordSubTab.STATS) {
                // 统计点「提醒明细」某一行 → 带着日期跳回记录
                StatsPanel(app, onOpenDay = { d ->
                    dateStr = d
                    subTab = RecordSubTab.RECORD
                })
            } else {
                RecordBody(
                    app = app,
                    version = version,
                    dateStr = dateStr,
                    onDate = { dateStr = it },
                    onFetal = onFetal,
                    onContraction = onContraction,
                    addRequest = addRequest,
                    onAddConsumed = { addRequest = null },
                )
            }
        }
    }
}

@Composable
private fun RecordBody(
    app: AppContainer,
    version: Long,
    dateStr: String,
    onDate: (String) -> Unit,
    onFetal: () -> Unit,
    onContraction: () -> Unit,
    addRequest: RecordCategory? = null,
    onAddConsumed: () -> Unit = {},
) {
    val date = Dates.parseDate(dateStr) ?: Dates.today()

    val record = remember(version, dateStr) { app.repo.daily(dateStr) }
    val recent = remember(version) { app.repo.recentDaily(14) }
    // 这一天「计划」类待办（reminder_type='plan'）：计划不在当天记录里，单独一张表
    val plans = remember(version, dateStr) { app.repo.plansOn(dateStr) }

    var extra by remember(dateStr) { mutableStateOf(ExtraForm.from(record)) }
    var dirty by remember(dateStr) { mutableStateOf(false) }
    var showExtra by remember(dateStr) { mutableStateOf(false) }
    val ctx = LocalContext.current

    // 胎动 / 宫缩：这一天「有没有会话」决定点条目去哪儿
    // —— 有会话 ⇒ 看每次明细；只手填过、一次会话都没有 ⇒ 快捷记一笔（编辑）。
    // 判据与网页端 RecordList.vue 一致，只认 count > 0 的会话（空壳会话不代表这一天）。
    var sessionCounts by remember { mutableStateOf<Map<QuickLogType, Int>>(emptyMap()) }
    LaunchedEffect(dateStr, version) {
        sessionCounts = withContext(Dispatchers.IO) {
            runCatching {
                val pid = app.repo.pregnancyId()
                val data = app.api.sessionDetail(pid, dateStr)
                mapOf(
                    QuickLogType.FETAL to positiveCount(data.optJSONArray("fetal_movement")),
                    QuickLogType.CONTRACTION to positiveCount(data.optJSONArray("contraction")),
                )
            }.getOrDefault(emptyMap())
        }
    }

    // null = 没打开；打开时 type 决定弹窗看的是胎动还是宫缩
    var quickLog by remember { mutableStateOf<QuickLogType?>(null) }
    var detail by remember { mutableStateOf<QuickLogType?>(null) }
    // 单指标弹窗（体重 / 血压 / 血糖 / 饮水 / 心情 …）
    var metric by remember { mutableStateOf<MetricKind?>(null) }
    // 计划弹窗（reminder 待办，不在当天记录里，所以单独一个弹窗）
    var showPlan by remember { mutableStateOf(false) }

    LaunchedEffect(record?.serverUpdatedAt, dateStr) {
        if (!dirty) extra = ExtraForm.from(record)
    }

    fun set(block: ExtraForm.() -> ExtraForm) {
        extra = extra.block()
        dirty = true
    }

    // 点分类条目：与 RecordList.vue 的 onCategoryClick 同一套去向
    fun openCategory(cat: RecordCategory) {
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

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // 27 类分类条目（网页端 RecordList 的同构：图标底色块 + 标签 + 当天预览 + 铅笔 / ＋）
        item {
            RecordCategoryList(
                row = record?.data,
                fmSessions = sessionCounts[QuickLogType.FETAL] ?: 0,
                ctSessions = sessionCounts[QuickLogType.CONTRACTION] ?: 0,
                plans = plans,
                onTap = { openCategory(it) },
            )
        }

        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
            ) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { showExtra = !showExtra }
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            "当天备注",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                        )
                        Text(
                            "这一天的备注（网页端放在各弹窗里，App 单独留一张卡）",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Text(
                        if (showExtra) "收起" else "展开",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }

        if (showExtra) {
            item {
                SectionCard(title = "当天备注（可选）") {
                    LabeledInput(
                        "备注",
                        extra.note,
                        keyboardType = KeyboardType.Text,
                        singleLine = false,
                        minLines = 3,
                        placeholder = "如：今天状态不错、医生建议…",
                        onValueChange = { set { copy(note = it) } },
                    )
                }
            }

            item {
                Button(
                    onClick = {
                        runCatching { app.repo.saveDaily(dateStr, extra.toJson()) }
                            .onSuccess {
                                dirty = false
                                android.widget.Toast.makeText(ctx, "已保存，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                            }
                            .onFailure {
                                android.widget.Toast.makeText(
                                    ctx,
                                    it.message ?: "保存失败",
                                    android.widget.Toast.LENGTH_LONG,
                                ).show()
                            }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                ) {
                    Text(if (dirty) "保存当天备注" else "保存（无改动也会更新）")
                }
            }
        }

        item {
            SectionCard(title = "最近记录") {
                if (recent.isEmpty()) {
                    EmptyHint("还没有任何记录。")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        recent.forEach { row ->
                            val d = Dates.parseDate(row.data.str("record_date"))
                            Row(
                                Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    d?.let { "${Dates.md(it)} ${Dates.weekday(it)}" } ?: "—",
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                                Spacer(Modifier.weight(1f))
                                Text(
                                    buildString {
                                        row.data.num("weight")?.let { append("${trimNum(it)} kg") }
                                        row.data.intOrNull("water_intake")?.let {
                                            if (isNotEmpty()) append(" · ")
                                            append("饮水 $it")
                                        }
                                    }.ifBlank { "无指标" },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Spacer(Modifier.width(8.dp))
                                TextButton(onClick = { onDate(row.data.str("record_date") ?: dateStr) }) {
                                    Text("查看")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 快捷记一笔：existing 从当天记录取（改了日期就属于另一天，所以只在当前这一天打开）
    quickLog?.let { type ->
        QuickLogDialog(
            app = app,
            type = type,
            dateStr = dateStr,
            existing = quickLogExisting(type, record),
            note = record?.data?.str("note") ?: "",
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
}

/** 服务端会话里 count > 0 的条数（空壳会话不代表这一天） */
private fun positiveCount(arr: org.json.JSONArray?): Int =
    arr?.objects()?.count { (it.num("count") ?: 0.0) > 0.0 } ?: 0

/**
 * 「今日数据预览」的一张卡（网页端 `preview-card`：图标 + 彩色值 + 灰色标签）。
 * 颜色照抄 RecordView.vue 的 `--preview-color`，值/标签也逐条对齐。
 */
private data class PreviewItem(val emoji: String, val value: String, val label: String, val color: Color)

/** 对齐 RecordView.vue 的 `previewItems`：体重 / 血压 / 血糖 / 胎心 / 三围 / 水肿 / 分泌物 / 皮肤 / 排尿 / 心情，最多 6 张 */
private fun previewItems(r: JSONObject?): List<PreviewItem> {
    if (r == null) return emptyList()
    val out = ArrayList<PreviewItem>()
    fun posNum(key: String): Double? = r.num(key)?.takeIf { it > 0.0 }
    posNum("weight")?.let { out.add(PreviewItem("⚖️", "${trimNum(it)} kg", "体重", Pj.c(0xFFA78BFA))) }
    if (posNum("blood_pressure_systolic") != null || posNum("blood_pressure_diastolic") != null) {
        val sys = posNum("blood_pressure_systolic")?.let { trimNum(it) } ?: "--"
        val dia = posNum("blood_pressure_diastolic")?.let { trimNum(it) } ?: "--"
        out.add(PreviewItem("🩺", "$sys/$dia", "血压", Pj.c(0xFFEF4444)))
    }
    val glucoseParts = buildList {
        posNum("blood_glucose_fasting")?.let { add("空腹${trimNum(it)}") }
        posNum("blood_glucose_1h")?.let { add("1h${trimNum(it)}") }
        posNum("blood_glucose_2h")?.let { add("2h${trimNum(it)}") }
    }
    if (glucoseParts.isNotEmpty()) {
        out.add(PreviewItem("🩸", glucoseParts.joinToString(" ") + " mmol/L", "血糖", Pj.c(0xFFF59E0B)))
    }
    posNum("fetal_heart_rate")?.let { out.add(PreviewItem("❤️", "${trimNum(it)} bpm", "胎心", Pj.c(0xFFF472B6))) }
    val waistParts = buildList {
        posNum("bust")?.let { add("胸${trimNum(it)}") }
        posNum("waist")?.let { add("腰${trimNum(it)}") }
        posNum("hip")?.let { add("臀${trimNum(it)}") }
    }
    if (waistParts.isNotEmpty()) {
        out.add(PreviewItem("📏", waistParts.joinToString(" ") + " cm", "三围", Pj.c(0xFF14B8A6)))
    }
    r.str("edema_level")?.let {
        val map = mapOf("none" to "无", "mild" to "轻度", "moderate" to "中度", "severe" to "重度")
        out.add(PreviewItem("🦵", map[it] ?: it, "水肿", Pj.c(0xFF0EA5E9)))
    }
    r.str("vaginal_discharge")?.let {
        val map = mapOf("normal" to "正常", "more" to "偏多", "abnormal" to "异常")
        out.add(PreviewItem("💧", map[it] ?: it, "分泌物", Pj.c(0xFF06B6D4)))
    }
    r.str("skin_condition")?.let {
        val map = mapOf(
            "normal" to "正常", "stretch_marks" to "妊娠纹", "itchy" to "瘙痒", "melasma" to "色素沉着",
        )
        out.add(PreviewItem("✨", map[it] ?: it, "皮肤", Pj.c(0xFFD946EF)))
    }
    r.str("urination_frequency")?.let {
        val map = mapOf("normal" to "正常", "frequent" to "尿频", "painful" to "尿痛")
        out.add(PreviewItem("🚻", map[it] ?: it, "排尿", Pj.c(0xFF22D3EE)))
    }
    r.intOrNull("mood")?.let { m ->
        val note = r.str("mood_note")?.take(8) ?: ""
        // 网页端心情卡固定用 😊 当图标（值里再带一个心情 emoji）—— 照抄，不自己改成随心情变
        out.add(PreviewItem("😊", (moodEmojiOf(m) + if (note.isNotBlank()) " $note" else ""), "心情", Pj.c(0xFFF87171)))
    }
    return out.take(6)
}

@Composable
private fun RecordPreviewRow(data: JSONObject?) {
    val items = remember(data?.toString()) { previewItems(data) }
    if (items.isEmpty()) return
    // 网页端断点（RecordView.vue 1843 / 1929 行）：`≤768px` 3 列，`≤374px` 退成 2 列。
    // 手机端只跟后面那条（3 列是默认），窄屏（如 360dp 小屏）按 2 列排，卡宽仍是等分。
    val widthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp
    val cols = if (widthDp < 375) 2 else 3
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        items.chunked(cols).forEach { rowItems ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                rowItems.forEach { item ->
                    Surface(
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Text(item.emoji, fontSize = 15.sp)
                            // 网页端 `.preview-value` 是 nowrap + ellipsis，`.preview-label` 是 flex-shrink:0
                            // ⇒ 值太长时省略号只吃「值」，标签永远完整。Compose 里靠「值的 weight + fill=false」
                            // 复刻：非 weighted 的先量（emoji / 标签拿到完整宽度），剩下的才给值。
                            Text(
                                item.value,
                                modifier = Modifier.weight(1f, fill = false),
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                color = item.color,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                item.label,
                                fontSize = 10.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                            )
                        }
                    }
                }
                repeat(cols - rowItems.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

private fun trimNum(v: Double): String =
    if (v % 1.0 == 0.0) v.toInt().toString() else String.format(java.util.Locale.CHINA, "%.1f", v)

private fun LocalDate.toLocalText(): String = Dates.md(this)
