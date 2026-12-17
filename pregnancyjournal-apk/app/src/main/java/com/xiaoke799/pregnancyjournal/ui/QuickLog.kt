package com.xiaoke799.pregnancyjournal.ui

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Clinical
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.data.Row
import com.xiaoke799.pregnancyjournal.data.intOrNull
import com.xiaoke799.pregnancyjournal.data.num
import com.xiaoke799.pregnancyjournal.data.objects
import com.xiaoke799.pregnancyjournal.data.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录页的「胎动 / 宫缩」条目 + 「快捷记一笔」小弹窗 + 「每次明细」弹窗。
 *
 * 真源：`frontend/src/components/record/{QuickLogDialog,SessionDetailDialog}.vue`、
 * `frontend/src/utils/quick-log.ts`、`RecordList.vue` 的 `getPreview` / 条目交互。
 *
 * 取值口径逐条照抄 `utils/quick-log.ts`（那是网页端唯一真源，有单测）：
 *   · 默认「追加」——一天分几次数胎动是常态，默认覆盖会**静默**抹掉上一次；
 *   · 胎动：次数、用时都累加；宫缩：次数 +1，持续 / 间隔 / 疼痛是**本次值覆盖**；
 *   · 本次没填的字段**不提交**（返回的 JSONObject 里没有这个键），
 *     后端按「不提交 = 保持原值」处理 —— 绝不能用 0 去清空用户已有的数据。
 */
enum class QuickLogType(val title: String, val label: String, val emoji: String) {
    FETAL("记录胎动", "胎动", "🦶"),
    CONTRACTION("记录宫缩", "宫缩", "⏱"),
}

enum class QuickLogMode { APPEND, REPLACE }

/** 当天 daily_record 里已经记下的汇总值（弹窗顶部「这一天已记 …」与追加计算都用它） */
data class QuickLogExisting(
    val count: Double? = null,
    val duration: Double? = null,
    val interval: Double? = null,
    val pain: String? = null,
)

data class QuickLogForm(
    val count: String = "",
    val duration: String = "",
    val interval: String = "",
    val pain: String = "",
    val note: String = "",
)

private fun parseNum(s: String?): Double? = s?.trim()?.takeIf { it.isNotEmpty() }?.toDoubleOrNull()

/** 6.0 → "6"，6.5 → "6.5"（与网页端 JS 数字字面量一致，别显示出 "6.0"） */
internal fun trimNumber(v: Double): String =
    if (v == v.toLong().toDouble()) v.toLong().toString() else String.format(java.util.Locale.US, "%.1f", v)

/** 宫缩疼痛程度：历史「中度」→「明显」（读时归一，存量不迁移），认不出的给空串 */
internal fun normalizePain(raw: String?): String {
    val s = raw?.trim().orEmpty()
    if (s.isEmpty()) return ""
    if (s in PAIN_VALUES) return s
    return if (s == "中度") "明显" else ""
}

private val PAIN_VALUES = listOf("无感", "轻微", "明显", "剧烈")

/**
 * 拼出要提交给 `daily_record` 的字段。
 *
 * 返回的 JSONObject **只含本次真正填了的列**：没填的键不出现 ⇒ `Repository.saveDaily`
 * 的合并逻辑不会动这一列（与网页端 `undefined` 不提交同义）。
 */
fun buildQuickLogFields(
    type: QuickLogType,
    mode: QuickLogMode,
    form: QuickLogForm,
    existing: QuickLogExisting?,
): JSONObject {
    val ex = existing ?: QuickLogExisting()
    val append = mode == QuickLogMode.APPEND
    val count = parseNum(form.count)
    val duration = parseNum(form.duration)
    val interval = parseNum(form.interval)
    val out = JSONObject()

    if (type == QuickLogType.FETAL) {
        if (count != null) {
            out.put("fetal_movement_count", (if (append) (ex.count ?: 0.0) + count else count).toInt())
        }
        if (duration != null) {
            out.put("fetal_movement_duration", if (append) (ex.duration ?: 0.0) + duration else duration)
        }
        return out
    }

    // ===== 宫缩 =====
    // 只按「有没有填持续时间」判定本次算不算一次宫缩：没填 ⇒ 连这个键都不返回 ⇒ 后端保持原值。
    // 旧实现 `duration ? 1 : 0` 那个 0 会把当天已有的 N 次清零。
    if (duration != null) {
        out.put("contraction_count", if (append) (ex.count ?: 0.0).toInt() + 1 else 1)
        out.put("contraction_duration", duration.toInt())
    }
    if (interval != null) out.put("contraction_interval", interval)
    val pain = normalizePain(form.pain)
    if (pain.isNotBlank()) out.put("contraction_pain", pain)
    return out
}

/** 弹窗顶部「这一天已记 …」；空串表示这一天还没记过（此时不显示这行、也不显示模式开关） */
fun describeExisting(type: QuickLogType, existing: QuickLogExisting?): String {
    val ex = existing ?: QuickLogExisting()
    val parts = mutableListOf<String>()
    if (type == QuickLogType.FETAL) {
        ex.count?.let { parts += "${trimNumber(it)} 次" }
        ex.duration?.let { parts += "用时 ${trimNumber(it)} 分钟" }
    } else {
        ex.count?.let { parts += "${trimNumber(it)} 次" }
        ex.duration?.let { parts += "持续 ${trimNumber(it)} 秒" }
        ex.interval?.let { parts += "间隔 ${trimNumber(it)} 分钟" }
        normalizePain(ex.pain).takeIf { it.isNotBlank() }?.let { parts += "疼痛 $it" }
    }
    return parts.joinToString(" · ")
}

/** 「保存后：…」预览 —— 按下保存之前先把结果说清楚 */
fun previewQuickLog(
    type: QuickLogType,
    mode: QuickLogMode,
    form: QuickLogForm,
    existing: QuickLogExisting?,
): String {
    val ex = existing ?: QuickLogExisting()
    val unit = if (type == QuickLogType.FETAL) "次胎动" else "次宫缩"
    val fields = buildQuickLogFields(type, mode, form, ex)
    if (type == QuickLogType.FETAL && parseNum(form.count) == null) {
        // 只填了用时：次数不动，说清楚次数保持原样
        return ex.count?.let { "胎动次数保持 ${trimNumber(it)} 次" } ?: ""
    }
    val next = fields.optDouble(
        if (type == QuickLogType.FETAL) "fetal_movement_count" else "contraction_count",
        Double.NaN,
    )
    if (next.isNaN()) return ""
    val base = ex.count ?: 0.0
    val filledNow = parseNum(form.count) != null || parseNum(form.duration) != null
    if (mode == QuickLogMode.APPEND && base > 0 && filledNow) {
        return "${trimNumber(base)} + ${trimNumber(next - base)} = ${trimNumber(next)} $unit"
    }
    return "${trimNumber(next)} $unit"
}

/** 条目右侧的当天汇总预览（对齐 RecordList.vue 的 getPreview：会不会为空） */
fun entryPreview(type: QuickLogType, row: Row?): String {
    val d = row?.data ?: return ""
    return if (type == QuickLogType.FETAL) {
        val parts = mutableListOf<String>()
        d.num("fetal_movement_count")?.let { parts += "${trimNumber(it)}次" }
        d.num("fetal_movement_duration")?.let { parts += "${trimNumber(it)}min" }
        parts.joinToString(" · ")
    } else {
        val parts = mutableListOf<String>()
        d.num("contraction_duration")?.let { parts += "${trimNumber(it)}s" }
        d.num("contraction_interval")?.let { parts += "${trimNumber(it)}min间隔" }
        normalizePain(d.str("contraction_pain")).takeIf { it.isNotBlank() }?.let { parts += it }
        parts.joinToString(" · ")
    }
}

fun quickLogExisting(type: QuickLogType, row: Row?): QuickLogExisting? {
    val d = row?.data ?: return null
    return if (type == QuickLogType.FETAL) {
        QuickLogExisting(
            count = d.num("fetal_movement_count"),
            duration = d.num("fetal_movement_duration"),
        )
    } else {
        QuickLogExisting(
            count = d.num("contraction_count"),
            duration = d.num("contraction_duration"),
            interval = d.num("contraction_interval"),
            pain = d.str("contraction_pain"),
        )
    }
}

// ======================= UI =======================

/** 记录页里「胎动 / 宫缩」两行条目（点行 → 有会话看明细，否则快捷记一笔） */
@Composable
fun FetalContractionEntryCard(
    fmPreview: String,
    ctPreview: String,
    fmSessions: Int,
    ctSessions: Int,
    onTap: (QuickLogType) -> Unit,
) {
    SectionCard(title = "胎动与宫缩", subtitle = "来自计数器 / 计时器，也可在这里补记") {
        EntryRow(QuickLogType.FETAL, fmPreview, fmSessions, onTap)
        Spacer(Modifier.height(6.dp))
        EntryRow(QuickLogType.CONTRACTION, ctPreview, ctSessions, onTap)
    }
}

@Composable
private fun EntryRow(type: QuickLogType, preview: String, sessions: Int, onTap: (QuickLogType) -> Unit) {
    val tint = if (type == QuickLogType.FETAL) Pj.c(0xFFA78BFA) else Pj.c(0xFFF43F5E)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable { onTap(type) }
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(32.dp)
                .background(tint.copy(alpha = 0.10f), CircleShape),
            contentAlignment = Alignment.Center,
        ) { Text(type.emoji, fontSize = 15.sp) }
        Spacer(Modifier.width(10.dp))
        Text(type.label, style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.weight(1f))
        if (preview.isNotBlank()) {
            Text(
                preview,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 160.dp),
            )
            Spacer(Modifier.width(8.dp))
            Text(
                if (sessions > 0) "查看" else "编辑",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
            )
        } else {
            Text(
                "＋",
                style = MaterialTheme.typography.titleMedium,
                color = tint,
            )
        }
    }
}

/**
 * 「快捷记一笔」弹窗（胎动 / 宫缩共用）。
 *
 * 与网页端一致：日期固定为记录页当前选中的那天（网页端首页锁日用同一套静态日期行），
 * 先显示「这一天已记 …」，再让用户选「追加 / 改为」，最后给出「保存后：…」预览。
 */
@Composable
fun QuickLogDialog(
    app: AppContainer,
    type: QuickLogType,
    dateStr: String,
    existing: QuickLogExisting?,
    note: String,
    onDismiss: () -> Unit,
) {
    val ctx = LocalContext.current
    var form by remember { mutableStateOf(QuickLogForm(note = note)) }
    // 每次打开都回到「追加」：覆盖是有风险的操作，不能顺手留着
    var mode by remember { mutableStateOf(QuickLogMode.APPEND) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    val existingText = remember(existing) { describeExisting(type, existing) }
    val canPickMode = existingText.isNotBlank()
    val preview = remember(type, mode, form, existing) { previewQuickLog(type, mode, form, existing) }
    val dateLabel = Dates.parseDate(dateStr)?.let { Dates.md(it) } ?: dateStr

    fun save() {
        if (saving) return
        if (type == QuickLogType.FETAL && parseNum(form.count) == null && (existing?.count ?: 0.0) <= 0.0) {
            error = "请填写本次胎动次数"
            return
        }
        val fields = buildQuickLogFields(type, mode, form, existing)
        if (fields.length() == 0) {
            error = if (type == QuickLogType.CONTRACTION) "请填写持续时间或间隔时间" else "请填写本次胎动次数"
            return
        }
        saving = true
        runCatching {
            app.repo.pregnancyId()
            fields.put("note", form.note.ifBlank { JSONObject.NULL })
            app.repo.saveDaily(dateStr, fields)
        }.onSuccess {
            saving = false
            Toast.makeText(ctx, "已保存，正在同步", Toast.LENGTH_SHORT).show()
            onDismiss()
        }.onFailure {
            saving = false
            error = it.message ?: "保存失败"
        }
    }

    Dialog(
        onDismissRequest = { if (!saving) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
                modifier = Modifier.fillMaxWidth().widthIn(max = 420.dp),
            ) {
                Column(Modifier.heightIn(max = 620.dp)) {
                    Row(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            type.title,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.weight(1f))
                        IconButton(onClick = { if (!saving) onDismiss() }) {
                            Icon(Icons.Outlined.Close, contentDescription = "关闭")
                        }
                    }

                    Column(
                        Modifier
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        // 记到哪天：记录页已经是「某一天」的上下文，这里只做静态说明
                        Surface(
                            color = Pj.c(0xFFFDF1F5),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                                // 网页端 `.qf-static-date` 左列文案就是「记到今天」（首页 lock-date 时）
                                Text("记到今天", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Spacer(Modifier.weight(1f))
                                Text(dateLabel, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                            }
                        }

                        if (existingText.isNotBlank()) {
                            Surface(
                                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.12f)),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                                    Text("这一天已记", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Spacer(Modifier.width(6.dp))
                                    Text(existingText, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }

                        if (type == QuickLogType.FETAL) {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                LabeledInput(
                                    "本次胎动次数", form.count, Modifier.weight(1f),
                                    placeholder = "次数",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { v -> form = form.copy(count = v.filter { it.isDigit() }); error = null },
                                )
                                LabeledInput(
                                    "本次用时", form.duration, Modifier.weight(1f),
                                    suffix = "分钟",
                                    placeholder = "分钟",
                                    onValueChange = { v -> form = form.copy(duration = decimal(v)); error = null },
                                )
                            }
                            Text(
                                "参考：孕 ${Clinical.FmStandard.startWeek} 周起每天早、中、晚各数 1 小时，" +
                                    "正常每小时 ≥${Clinical.FmStandard.perHourNormal} 次" +
                                    "（12 小时累计 ≥${Clinical.FmStandard.per12hNormal} 次）",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                LabeledInput(
                                    "持续时间", form.duration, Modifier.weight(1f),
                                    suffix = "秒",
                                    placeholder = "秒",
                                    keyboardType = KeyboardType.Number,
                                    onValueChange = { v -> form = form.copy(duration = v.filter { it.isDigit() }); error = null },
                                )
                                LabeledInput(
                                    "间隔时间", form.interval, Modifier.weight(1f),
                                    suffix = "分钟",
                                    placeholder = "分钟",
                                    onValueChange = { v -> form = form.copy(interval = decimal(v)); error = null },
                                )
                            }
                            Text("疼痛程度", style = MaterialTheme.typography.labelLarge)
                            // 不设默认值：用户没点就存空，不替他编一个没表达过的感受
                            ChipSelector(
                                options = PAIN_VALUES.map { it to it },
                                selected = form.pain.ifBlank { null },
                                onSelect = { form = form.copy(pain = if (form.pain == it) "" else it) },
                            )
                        }

                        if (canPickMode) {
                            Text("本次怎么记", style = MaterialTheme.typography.labelLarge)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                ModeChip("追加到已记", mode == QuickLogMode.APPEND) { mode = QuickLogMode.APPEND }
                                ModeChip("改为本次值", mode == QuickLogMode.REPLACE) { mode = QuickLogMode.REPLACE }
                            }
                            Text(
                                if (mode == QuickLogMode.REPLACE) "用本次填的数字替换这一天（填错了用这个）"
                                else if (type == QuickLogType.FETAL) "次数和用时加到这一天已记的数字上（一天分几次数就用这个）"
                                else "次数 +1；持续 / 间隔是单次平均值，按本次填的更新",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }

                        if (preview.isNotBlank()) {
                            Surface(
                                color = Pj.c(0xFFEEFAF3),
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(
                                    "保存后：$preview",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = Pj.c(0xFF2F7A54),
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                )
                            }
                        }

                        LabeledInput(
                            "当天备注", form.note,
                            placeholder = "可选",
                            keyboardType = KeyboardType.Text,
                            onValueChange = { form = form.copy(note = it) },
                        )

                        error?.let {
                            Text(it, style = MaterialTheme.typography.bodySmall, color = Pj.c(0xFFC62828))
                        }
                    }

                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        TextButton(onClick = { if (!saving) onDismiss() }) { Text("取消") }
                        Spacer(Modifier.width(8.dp))
                        androidx.compose.material3.Button(onClick = { save() }, enabled = !saving) {
                            if (saving) {
                                CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                                Spacer(Modifier.width(6.dp))
                            }
                            Text("保存")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ModeChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = if (selected) MaterialTheme.colorScheme.primary.copy(alpha = 0.12f) else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
        ),
        modifier = Modifier.clickable { onClick() },
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge,
            color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
        )
    }
}

/** 只允许数字与一个小数点 */
internal fun decimal(v: String): String {
    var dot = false
    val sb = StringBuilder()
    for (ch in v) {
        when {
            ch.isDigit() -> sb.append(ch)
            ch == '.' && !dot && sb.isNotEmpty() -> { dot = true; sb.append(ch) }
        }
    }
    return sb.toString()
}

/**
 * 「胎动 / 宫缩 · 每次明细」弹窗。
 *
 * 数据源与网页端同一接口 `GET /daily-records/session-detail`（一次取回当天全部会话）。
 * 只列 `count > 0` 的会话：空壳会话（进了计数器一条没记）与服务端 rollup 的口径一致，
 * 列出来只会让人困惑「我明明只记了 2 次，怎么冒出 3 次会话」。
 */
@Composable
fun SessionDetailDialog(
    app: AppContainer,
    type: QuickLogType,
    dateStr: String,
    onDismiss: () -> Unit,
    onQuickLog: () -> Unit,
    onOpenCounter: () -> Unit,
) {
    val version by app.store.changes.collectAsStateWithLifecycle()
    var sessions by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(dateStr, type, version) {
        loading = true
        error = null
        val result = withContext(Dispatchers.IO) {
            runCatching {
                val pid = app.repo.pregnancyId()
                val data = app.api.sessionDetail(pid, dateStr)
                val arr = data.optJSONArray(if (type == QuickLogType.FETAL) "fetal_movement" else "contraction")
                arr?.objects().orEmpty().filter { (it.num("count") ?: 0.0) > 0.0 }
            }
        }
        result
            .onSuccess { sessions = it; loading = false }
            .onFailure { error = it.message ?: "读取失败"; sessions = emptyList(); loading = false }
    }

    val isFm = type == QuickLogType.FETAL
    val stdText =
        if (isFm) {
            "参考：孕 ${Clinical.FmStandard.startWeek} 周起每天早、中、晚各数 1 小时，" +
                "正常每小时 ≥${Clinical.FmStandard.perHourNormal} 次（12 小时累计 ≥${Clinical.FmStandard.per12hNormal} 次）。"
        } else {
            "参考：规律宫缩为持续 ≥${Clinical.CtStandard.laborDurationSec} 秒、" +
                "间隔 ${Clinical.CtStandard.laborIntervalMin} 分钟内；不规律且休息后缓解多为假宫缩。"
        }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
                modifier = Modifier.fillMaxWidth().widthIn(max = 420.dp),
            ) {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            if (isFm) "胎动明细" else "宫缩明细",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.weight(1f))
                        IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, contentDescription = "关闭") }
                    }

                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(dateStr, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.weight(1f))
                        Text(
                            "来自计数器 / 计时器 · 汇总已计入当天记录",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
                        )
                    }
                    Spacer(Modifier.height(8.dp))

                    when {
                        loading -> Text(
                            "正在读取这一天…",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp),
                        )
                        error != null -> Text(
                            "明细读取失败：$error（汇总数字仍在记录里）",
                            style = MaterialTheme.typography.bodySmall,
                            color = Pj.c(0xFFC62828),
                            modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
                        )
                        sessions.isEmpty() -> Column(Modifier.fillMaxWidth().padding(vertical = 14.dp)) {
                            Text(
                                "这一天还没有${if (isFm) "胎动" else "宫缩"}会话记录",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(
                                "可以直接补记一笔，或进${if (isFm) "计数器" else "计时器"}现数现记",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                                modifier = Modifier.padding(top = 4.dp),
                            )
                        }
                        else -> Column {
                            Text(
                                "共 ${sessions.size} 次会话",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            sessions.forEach { s ->
                                SessionRow(s, isFm)
                            }
                        }
                    }

                    Spacer(Modifier.height(10.dp))
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.12f)),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            stdText,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                        )
                    }

                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = onQuickLog) { Text("再记一笔") }
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = onOpenCounter) {
                            Text("去${if (isFm) "胎动计数器" else "宫缩计时器"} →")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SessionRow(s: JSONObject, isFm: Boolean) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        Text(
            sessionRange(s.str("start_time"), s.str("end_time")),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.width(84.dp),
        )
        Text(
            if (isFm) "${trimNumber(s.num("count") ?: 0.0)} 次" else "${trimNumber(s.num("count") ?: 0.0)} 条",
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.SemiBold,
        )
        Spacer(Modifier.width(8.dp))
        val sub: String = if (isFm) {
            s.num("duration_minutes")?.let { "${trimNumber(it)} 分钟" } ?: "未计时"
        } else {
            val sb = StringBuilder()
            s.num("avg_duration")?.let { sb.append("${trimNumber(it)} 秒/次") }
            if (sb.isEmpty()) sb.append("未计时")
            s.num("avg_interval_minutes")?.let { sb.append(" · 间隔 ${trimNumber(it)} 分钟") }
            sb.toString()
        }
        Text(
            sub,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** 'HH:MM:SS' → 'HH:MM–HH:MM'；还在进行时只给开始时间 + 「进行中」 */
internal fun sessionRange(start: String?, end: String?): String {
    val s = start?.take(5) ?: ""
    if (s.isEmpty()) return "--:--"
    return if (end.isNullOrBlank()) "$s · 进行中" else "$s–${end.take(5)}"
}
