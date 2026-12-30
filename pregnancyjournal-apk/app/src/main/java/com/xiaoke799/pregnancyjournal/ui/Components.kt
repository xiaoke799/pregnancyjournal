package com.xiaoke799.pregnancyjournal.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlin.math.abs
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Refresh
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 网页端 `.section` 的等价物（第 113 轮按 448 宽真渲染重写）。
 *
 * 真值：`border-radius:12px; padding:20px; margin-bottom:16px; background:var(--bg-card);
 * box-shadow:0 1px 3px rgba(0,0,0,.05)` —— **没有描边**；`h3{font-size:16px; margin-bottom:16px}`
 * （16/20.8·700）。改之前这里是 20dp 圆角 + 16dp 内边距 + 1dp 描边，一屏下来比网页端"胖"一圈。
 */
@Composable
fun SectionCard(
    title: String? = null,
    subtitle: String? = null,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 1.dp,
    ) {
        Column(Modifier.padding(20.dp)) {
            if (title != null) {
                Text(
                    title,
                    fontSize = 16.sp,
                    lineHeight = 20.8.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(16.dp))
            }
            if (subtitle != null) {
                Text(
                    subtitle,
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
            }
            content()
        }
    }
}

/**
 * 网页端 `n-radio-group` + `n-radio-button`（按钮组档）的等价物。
 *
 * 真值（448 宽实测）：整组高 **34**、圆角 10、外框 1px `--border-color`；每段 `padding:0 14px`、
 * 文字 14/34·400，未选 `--text-secondary #5c5275`、选中 `--primary-color #c44680` **且描边换成主色**；
 * 段间是一条 1px 浅色分隔线，选中的那段左右两端只有首尾带圆角。
 *
 * 为什么不用 [ChipSelector]：网页端这是一条**连体分段控件**，不是三个独立胶囊；App 之前画成
 * FilterChip 三个分离药丸，视觉上差一整档（第 113 轮实拍对比 r113-web-set-top.png）。
 */
@Composable
fun SegmentedRow(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val outline = MaterialTheme.colorScheme.outline.copy(alpha = 0.30f)
    val primary = MaterialTheme.colorScheme.primary
    val idle = MaterialTheme.colorScheme.onSurfaceVariant
    val groupShape = RoundedCornerShape(10.dp)
    Row(
        modifier
            .height(34.dp)
            .clip(groupShape)
            .border(1.dp, outline, groupShape),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        options.forEachIndexed { i, (value, label) ->
            if (i > 0) {
                Box(Modifier.width(1.dp).fillMaxHeight().background(outline))
            }
            val on = value == selected
            val endShape = when {
                options.size == 1 -> groupShape
                i == 0 -> RoundedCornerShape(topStart = 10.dp, bottomStart = 10.dp)
                i == options.size - 1 -> RoundedCornerShape(topEnd = 10.dp, bottomEnd = 10.dp)
                else -> RoundedCornerShape(0.dp)
            }
            Box(
                Modifier
                    .fillMaxHeight()
                    .then(if (on) Modifier.border(1.dp, primary, endShape) else Modifier)
                    .clickable { if (!on) onSelect(value) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    fontSize = 14.sp,
                    lineHeight = 34.sp,
                    color = if (on) primary else idle,
                    modifier = Modifier.padding(horizontal = 14.dp),
                )
            }
        }
    }
}

/**
 * 网页端 `input.date-input` / `n-input`（large 档）的等价物：**40 高、8 圆角、1px 描边、
 * `--bg-elev #fffafd` 底、15/22.5 正文**。
 *
 * 与 [LabeledInput] 的区别：这里的 label 在框**外面**（网页 `.form-label` 14/600 `#5c5275`），
 * 框里只有值或 placeholder —— Material 的 OutlinedTextField 把 label 浮在描边上，形态完全不同。
 */
@Composable
fun FlatField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    keyboardType: KeyboardType = KeyboardType.Text,
    singleLine: Boolean = true,
    minHeight: Dp = 40.dp,
) {
    val shape = RoundedCornerShape(8.dp)
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = minHeight)
            .clip(shape)
            .background(Pj.c(0xFFFFFAFD), shape)
            .border(1.dp, Pj.c(0xFFEFE7EF), shape)
            .padding(horizontal = 12.dp, vertical = if (singleLine) 0.dp else 10.dp),
        textStyle = TextStyle(
            fontSize = 15.sp,
            lineHeight = 22.5.sp,
            color = MaterialTheme.colorScheme.onSurface,
        ),
        singleLine = singleLine,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        decorationBox = { inner ->
            Box(
                Modifier.fillMaxWidth().let { if (singleLine) it.height(40.dp) else it },
                contentAlignment = if (singleLine) Alignment.CenterStart else Alignment.TopStart,
            ) {
                if (value.isEmpty() && placeholder.isNotEmpty()) {
                    Text(
                        placeholder,
                        fontSize = 15.sp,
                        lineHeight = 22.5.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                    )
                }
                inner()
            }
        },
    )
}

@Composable
fun StatTile(
    label: String,
    value: String,
    unit: String? = null,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                if (unit != null) {
                    Spacer(Modifier.width(3.dp))
                    Text(
                        unit,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(bottom = 3.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun LabeledInput(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    suffix: String? = null,
    placeholder: String? = null,
    keyboardType: KeyboardType = KeyboardType.Decimal,
    singleLine: Boolean = true,
    minLines: Int = 1,
    supporting: String? = null,
    onValueChange: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier.fillMaxWidth(),
        label = { Text(label) },
        suffix = if (suffix != null) ({ Text(suffix, style = MaterialTheme.typography.bodySmall) }) else null,
        placeholder = if (placeholder != null) ({ Text(placeholder) }) else null,
        singleLine = singleLine,
        minLines = minLines,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        supportingText = if (supporting != null) ({ Text(supporting) }) else null,
        shape = RoundedCornerShape(12.dp),
    )
}

/**
 * 选项超过一行宽度时**必须换行**：Row 里溢出到父容器外的子项虽然能画出来，
 * 但收不到点击（指针事件被父容器边界裁掉），表现为「最后一个选项点不动」。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun <T> ChipSelector(
    options: List<Pair<T, String>>,
    selected: T?,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    // 第 247 轮：上传/编辑在途时整组选项要锁住（网页端在途时分类也点不动，
    // 否则「这张按孕妇照传、下一张按婴儿照传」会让同一批文件混两个分类）
    enabled: Boolean = true,
) {
    FlowRow(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        options.forEach { (value, label) ->
            FilterChip(
                selected = selected == value,
                onClick = { onSelect(value) },
                enabled = enabled,
                label = { Text(label, style = MaterialTheme.typography.labelLarge) },
            )
        }
    }
}

@Composable
fun EmptyHint(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.padding(vertical = 8.dp),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackTopBar(title: String, onBack: () -> Unit, action: (@Composable () -> Unit)? = null) {
    TopAppBar(
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        navigationIcon = {
            IconButton(onClick = onBack) {
                Icon(Icons.Outlined.ArrowBack, contentDescription = "返回")
            }
        },
        actions = { action?.invoke() },
    )
}

private fun dateToUtcMillis(d: java.time.LocalDate): Long =
    d.atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()

private fun utcMillisToDate(ms: Long): String =
    java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneOffset.UTC).toLocalDate()
        .format(com.xiaoke799.pregnancyjournal.data.Dates.DATE)

/**
 * 网页端原生 `<input type="date">` 的等价物（产检「计划日」/ 相册日期 / 月子日期 / 用药方案起止日期用）。
 * 值统一是 `YYYY-MM-DD`，与服务端 `isValidDate` 的口径一致；`min` / `max` 对应 `:min` / `:max`。
 *
 * 为什么不用平台 `android.app.DatePickerDialog`：它不读 Compose 的 colorScheme，只认 XML 主题，
 * 而 App 主题固定是 `Theme.Material.Light`。第 48 轮给它单独套过一套深色 XML 主题，body 与按钮能压暗，
 * 但**弹窗头部始终是系统灰 `#555555`**（多组属性都覆盖不到）。改用 Compose 的 `DatePickerDialog`，
 * 底色、选中日、按钮全部跟 `colorScheme` 走，深浅色一体，也省掉一套重复的 XML 主题。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PjDatePopup(
    value: String,
    min: String? = null,
    max: String? = null,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    val initial = com.xiaoke799.pregnancyjournal.data.Dates.parseDate(value)
        ?: com.xiaoke799.pregnancyjournal.data.Dates.parseDate(max.orEmpty())
        ?: com.xiaoke799.pregnancyjournal.data.Dates.today()
    val minMs = com.xiaoke799.pregnancyjournal.data.Dates.parseDate(min.orEmpty())?.let { dateToUtcMillis(it) }
    val maxMs = com.xiaoke799.pregnancyjournal.data.Dates.parseDate(max.orEmpty())?.let { dateToUtcMillis(it) }
    val state = rememberDatePickerState(
        initialSelectedDateMillis = dateToUtcMillis(initial),
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long): Boolean {
                if (minMs != null && utcTimeMillis < minMs) return false
                if (maxMs != null && utcTimeMillis > maxMs) return false
                return true
            }
        },
    )
    val pickerColors = pjDatePickerColors()
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                val ms = state.selectedDateMillis
                if (ms != null) onPick(utcMillisToDate(ms)) else onDismiss()
            }) { Text("确定") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
        colors = pickerColors,
    ) {
        DatePicker(state = state, colors = pickerColors)
    }
}

/** 日期盘配色：两个入口（独立窗口 `PjDatePopup` / 同窗口 `PjDateOverlay`）共用一份 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun pjDatePickerColors() = DatePickerDefaults.colors(
    // 默认是 M3 的 surfaceContainerHigh（浅色下带一层淡紫），统一压成 App 的卡片底色
    containerColor = MaterialTheme.colorScheme.surface,
    titleContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
    headlineContentColor = MaterialTheme.colorScheme.onSurface,
    weekdayContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
    subheadContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
    navigationContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
    yearContentColor = MaterialTheme.colorScheme.onSurface,
    currentYearContentColor = MaterialTheme.colorScheme.primary,
    selectedYearContentColor = MaterialTheme.colorScheme.onPrimary,
    selectedYearContainerColor = MaterialTheme.colorScheme.primary,
    dayContentColor = MaterialTheme.colorScheme.onSurface,
    selectedDayContentColor = MaterialTheme.colorScheme.onPrimary,
    selectedDayContainerColor = MaterialTheme.colorScheme.primary,
    todayContentColor = MaterialTheme.colorScheme.primary,
    todayDateBorderColor = MaterialTheme.colorScheme.primary,
    dividerColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.3f),
)
/**
 * 网页端 `n-time-picker format="HH:mm"` 的等价物：**任意时:分**、24 小时制。
 *
 * 第 49 轮先用 M3 表盘顶替，观感与网页差得远（表盘 vs 两列滚动）。这里按 naive-ui 的
 * `TimePickerPanel` 结构重做：顶部大号当前值 + 「现在」，下面**时 / 分两列可滚动数字**，
 * 选中项是玫红药丸、白字；滚动带吸附（`rememberSnapFlingBehavior`），停下即更新取值。
 * 点「时」只改小时，点「分」直接确定（与 naive 一致：选完分就收起），底部另有取消 / 确定兜底。
 * 值统一 `HH:mm`。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PjTimePopup(value: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val parts = value.trim().take(5).split(":")
    var hour by remember { mutableIntStateOf(parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 9) }
    var minute by remember { mutableIntStateOf(parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0) }
    fun commit() = onPick(String.format(java.util.Locale.US, "%02d:%02d", hour, minute))

    Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface) {
            Column(Modifier.width(272.dp).padding(horizontal = 16.dp, vertical = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text(
                        String.format(java.util.Locale.US, "%02d:%02d", hour, minute),
                        lineHeight = 41.6.sp, fontSize = 26.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = {
                        // 「现在」取的是 **NAS 墙钟**（第 184 轮）：这里选出来的值会被原样写进
                        // `dose_plan.time` / `reminder.time` / 产检计划时间，服务端与网页端都按
                        // NAS 本机时区读；用设备墙钟会在时区不同的机器上差整小时（模拟器 GMT
                        // 时点「现在」得到 17:45，NAS 上其实是 01:45）。
                        val now = com.xiaoke799.pregnancyjournal.data.Dates.nowHm()
                        onPick(now)
                    }) { Text("现在") }
                }
                HorizontalDivider(
                    modifier = Modifier.padding(top = 2.dp),
                    color = MaterialTheme.colorScheme.outline.copy(alpha = 0.16f),
                )
                Row(Modifier.height(174.dp).fillMaxWidth()) {
                    TimeWheelColumn(
                        count = 24,
                        selected = hour,
                        modifier = Modifier.weight(1f),
                        onScroll = { hour = it },
                        onClick = { hour = it },
                    )
                    VerticalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.16f))
                    TimeWheelColumn(
                        count = 60,
                        selected = minute,
                        modifier = Modifier.weight(1.2f),
                        onScroll = { minute = it },
                        onClick = {
                            minute = it
                            commit()
                        },
                    )
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onDismiss) { Text("取消") }
                    TextButton(onClick = { commit() }) { Text("确定") }
                }
            }
        }
    }
}

/**
 * 一列可滚动数字（时 0–23 / 分 0–59），对齐 naive-ui `TimePickerPanel` 的列。
 * 上下各留 (列高 - 行高)/2 的内边距，让选中项正好停在中间；滚动停下时把中间那项回写。
 */
@Composable
private fun TimeWheelColumn(
    count: Int,
    selected: Int,
    modifier: Modifier = Modifier,
    onScroll: (Int) -> Unit,
    onClick: (Int) -> Unit,
) {
    val itemHeight = 36.dp
    val boxHeight = 174.dp
    val pad = (boxHeight - itemHeight) / 2
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = selected.coerceIn(0, count - 1))
    val fling = rememberSnapFlingBehavior(lazyListState = listState)
    val curScroll by rememberUpdatedState(onScroll)
    LaunchedEffect(listState, count) {
        snapshotFlow { listState.isScrollInProgress }.collect { scrolling ->
            if (!scrolling) {
                val info = listState.layoutInfo
                val center = (info.viewportStartOffset + info.viewportEndOffset) / 2f
                val best = info.visibleItemsInfo.minByOrNull { abs(it.offset + it.size / 2f - center) }
                if (best != null) curScroll(best.index.coerceIn(0, count - 1))
            }
        }
    }
    LazyColumn(
        state = listState,
        flingBehavior = fling,
        modifier = modifier.height(boxHeight),
        contentPadding = PaddingValues(vertical = pad),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        items((0 until count).toList()) { v ->
            val on = v == selected
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(itemHeight)
                    .clickable { onClick(v) },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .width(if (count > 24) 84.dp else 64.dp)
                        .height(30.dp)
                        .background(
                            if (on) MaterialTheme.colorScheme.primary else Color.Transparent,
                            RoundedCornerShape(9.dp),
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        String.format(java.util.Locale.US, "%02d", v),
                        lineHeight = 24.sp, fontSize = 15.sp,
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (on) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

@Composable
fun IconLabelRow(
    icon: ImageVector,
    label: String,
    value: String? = null,
    modifier: Modifier = Modifier,
) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.width(8.dp))
        Text(label, style = MaterialTheme.typography.bodyMedium)
        if (value != null) {
            Spacer(Modifier.weight(1f))
            Text(
                value,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
fun TextAction(label: String, onClick: () -> Unit) {
    TextButton(onClick = onClick) { Text(label) }
}

/** 记录页的两个子标签（对齐 RecordView.vue 的 sub-tab-bar：记录 / 统计） */
enum class RecordSubTab(val label: String) {
    RECORD("记录"),
    STATS("统计"),
}

/**
 * 子级 Tab 胶囊：选中态用网页端同一支玫红渐变（#E879A0 → #C44680），
 * 未选中是白底 + 1.5dp 描边，与 sub-tab-btn.active 的观感一致。
 */
@Composable
fun SubTabBar(
    current: RecordSubTab,
    modifier: Modifier = Modifier,
    onChange: (RecordSubTab) -> Unit,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        RecordSubTab.entries.forEach { tab ->
            val active = tab == current
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = if (active) Color.Transparent else MaterialTheme.colorScheme.surface,
                border = if (active) null else BorderStroke(1.5.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                modifier = Modifier
                    .then(
                        if (active) Modifier.background(
                            Brush.linearGradient(listOf(Pj.c(0xFFE879A0), Pj.c(0xFFC44680))),
                            RoundedCornerShape(20.dp),
                        ) else Modifier,
                    )
                    .clickable { onChange(tab) },
            ) {
                Text(
                    tab.label,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = if (active) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 5.dp),
                )
            }
        }
    }
}

/**
 * 第 304 轮：会话页（宫缩 / 胎动）的「还没传到 NAS」提示条。
 *
 * 为什么要有：这两页是全工程**最容易断网写入**的地方 —— 破水去医院路上、夜里数胎动，
 * 介质一抖就断；可它们的写路径全走 outbox（先落本地、再补推），界面上却**一个字都没有**，
 * 用户只能回设置页的同步卡才知道攒了几条。第 138/189 轮把「断网也记、退出不丢」做出来了，
 * 但「记了但还没到 NAS」这件事始终不可见。
 *
 * 口径（与设置页同步卡同一份 `SyncStatus`，不另立账）：
 * - 只在 `pending > 0` 时出现，传完自动消失（不留「已完成」的残句）；
 * - 文案不说「已保存」，只说「只在这台手机上」——本地事务成功不等于已同步（§5 唯一判定）；
 * - 主按钮「立即同步」走 `requestSync()`，与设置页同一个入口（含登录闸门与静默闸门）；
 *   断网点它会失败，`lastError` 随即出现在条内第二行（分档句由 SyncEngine 统一出）。
 */
@Composable
fun PendingBar(app: AppContainer, subject: String, modifier: Modifier = Modifier) {
    val st by app.sync.status.collectAsStateWithLifecycle()
    if (st.pending <= 0) return
    val hint = st.lastError?.takeIf { !st.running }
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(Pj.c(0xFFFFF6EC))
                .border(1.dp, Pj.c(0xFFF0A020), RoundedCornerShape(10.dp))
                // 右侧留 4dp：按钮自己带 12dp 内边距，触控区靠 heightIn(48dp) 撑起来
                .padding(start = 10.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    "$subject 还有 ${st.pending} 条只在这台手机上",
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(0xFF7A5B33),
                )
                Text(
                    if (st.running) "正在往 NAS 传…" else "传到 NAS 才算存住；现在退出 App 也不会丢",
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    color = Pj.c(0xFF7A5B33),
                )
                hint?.let {
                    Text(
                        "上次没传成：$it",
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                        color = Pj.c(0xFFB3261E),
                    )
                }
            }
            Box(
                Modifier
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { app.sync.requestSync() }
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (st.running) "同步中" else "立即同步",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Pj.c(0xFFC9567E),
                )
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}
/**
 * 触控区 ≥48dp 的「小胶囊」（第 341 轮，§1 触控 48dp 收编）。
 *
 * 网页端 `n-button size="small"` 的视觉高度就是 28px，App 里为了「是不是同一个产品」得保持 28dp 的胶囊形状；
 * 但直接 `height(28.dp).clickable{}` 会让手指的命中区也只有 28dp 高，与 §1「触控区 ≥48dp」冲突
 * （L-579 记的产检「标记完成」正是这一处：在卡片上点偏一点点就点不到）。
 *
 * 做法：外层 Box 只负责 48dp 命中区（clip + clickable + 居中），内层 Box 才是看得见的 28dp 胶囊。
 * 命中区宽度跟着内容走 —— 文案最短也有 80dp 左右，不必再补最小宽度。
 * 底色 / 描边色由调用方给（`Color.Unspecified` = 不画底、`null` = 不描边），各页面原来的观感不变。
 */
@Composable
fun PjTouchPill(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    background: Color = Color.Unspecified,
    borderColor: Color? = null,
    content: @Composable () -> Unit,
) {
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .height(28.dp)
                .clip(RoundedCornerShape(8.dp))
                .then(if (background != Color.Unspecified) Modifier.background(background) else Modifier)
                .then(if (borderColor != null) Modifier.border(1.dp, borderColor, RoundedCornerShape(8.dp)) else Modifier)
                .padding(horizontal = 14.dp),
            contentAlignment = Alignment.Center,
        ) { content() }
    }
}

/**
 * 第 378 轮（L-653 收编）：列表页自己报「这一页有 N 条读不出来」。
 *
 * 背景：解不开的密文行会被摘出 `sync_row`（并记 `enc_unread:<table>|<row_id>` 的 meta），
 * 于是那一页退化成**正常空态** —— 日记页 R376 已修，记录页/相册页仍会让人以为
 * 「今天的体重被删了 / 照片没了」。计数取同一份 meta 记账（不另立账），只在这一页有数时出现。
 *
 * 文案口径与设置页一致：不承诺「已保存」，只说「暂时读不出来、去设置页重拉」。
 *
 * 第 383 轮：红条从「只报数 + 指路」升级为**就地可解**。原来六页都只写了半句
 * 「去设置 → 缓存与重建」，用户得自己滚到设置页、再滚到那张卡（L-650 那条卡还在网络/推送卡之后）
 * 才能点「从 NAS 重拉这几行」。现在传 `onRepull` 就在红条右侧给一个同口径的「立即重拉」按钮，
 * 动作与设置页完全同一套（`store.dropUnreadableRows()` + `sync.syncNow()`），不新立第二条路径。
 * 不传 `onRepull` 时行为与旧版一致（只报数，落点仍在设置页）。
 *
 * 第 384 轮（L-666 修）：红条有了按钮就必须会说「上次没拉成」—— 否则用户点完看不到变化，只看到
 * 一句「正在重拉」。结局只存在于 `enc_unread_repull_last_v1`（`{ok, at, settled, gaveUp, left, err}`），
 * 设置页的无法解密卡早就照着它说话了。这里把**同一份 meta** 传进来（`lastRepull`），用
 * `unreadRepullLine()` 生成**与设置页逐字一致**的那一行，不另写文案、不另立账。
 */
fun unreadRepullLine(raw: String?): String? {
    val rl = raw?.let { runCatching { org.json.JSONObject(it) }.getOrNull() } ?: return null
    val ok = rl.optBoolean("ok", false)
    val leftN = rl.optInt("left", 0)
    val err = rl.optString("err").ifBlank { "没连上 NAS" }
    // 第 385 轮：失败原因决定**下一步该怎么办**，不能一律「联网后再点一次」。
    // 「联网」只对 Offline 成立；5xx 是 NAS 自己出错、401/403 是配对失效、签名是时钟漂移、
    // 4xx 是被拒绝 —— 这四类再点一百次也不会好，照实说才不会让用户反复戳按钮。
    val advice = when (rl.optString("kind")) {
        "ServerDown" -> "NAS 端这次出错了（5xx / 限流）—— 原件还在 NAS 上，过一会儿再点；连续失败请到设置页看同步卡。"
        "Auth" -> "这台设备的配对可能失效了（401/403）—— 到设置页重新配对后再点。"
        "Signature" -> "手机和 NAS 的对时偏差太大（签名过期）—— 已经自动校准，再点一次就好。"
        "Rejected" -> "NAS 拒绝了这次重拉（4xx）—— 到设置页看失败箱里的原因再处理。"
        "Tls" -> "NAS 的 HTTPS 证书校验没通过 —— 到设置页清除证书信任后重新配对。"
        else -> "联网后再点一次「立即重拉这几行」。"
    }
    return when {
        !ok -> "上次重拉没成功：$err —— 这几条还在等 NAS（NAS 上原件还在）；$advice"
        leftN > 0 -> "上次重拉成功，但还有 $leftN 行没回来（再点一次就会补齐）。"
        else -> null
    }
}

@Composable
fun UnreadRowsBanner(
    count: Int,
    what: String,
    modifier: Modifier = Modifier,
    onRepull: (() -> Unit)? = null,
    lastRepull: String? = null,
) {
    if (count <= 0) return
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val lastLine = unreadRepullLine(lastRepull)
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.small,
        color = MaterialTheme.colorScheme.errorContainer,
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Text(
                "有 $count ${what}读不出来（本地密文解不开），已暂时隐藏 —— 本地那份还留在手机里没删。" +
                    if (onRepull != null) "点下面「立即重拉这几行」从 NAS 取回。"
                    else "去「设置 → 缓存与重建」点「从 NAS 重拉这几行」取回。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onErrorContainer,
            )
            if (lastLine != null) {
                Spacer(Modifier.heightIn(min = 4.dp))
                Text(
                    lastLine,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.tertiary,
                )
            }
            if (onRepull != null) {
                TextButton(
                    onClick = {
                        onRepull()
                        android.widget.Toast.makeText(
                            ctx,
                            "已丢弃本地解不开的副本，正在从 NAS 重拉；拉回来之前这条提示不会消失",
                            android.widget.Toast.LENGTH_LONG,
                        ).show()
                    },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) {
                    Icon(
                        androidx.compose.material.icons.Icons.Outlined.Refresh,
                        contentDescription = null,
                        modifier = Modifier.width(16.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("立即重拉这几行")
                }
            }
        }
    }
}
