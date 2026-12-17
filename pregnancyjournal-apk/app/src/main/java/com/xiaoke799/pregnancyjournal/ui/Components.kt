package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlin.math.abs
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowBack
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

@Composable
fun SectionCard(
    title: String? = null,
    subtitle: String? = null,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f)),
    ) {
        Column(Modifier.padding(16.dp)) {
            if (title != null) {
                Text(
                    title,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(2.dp))
            }
            if (subtitle != null) {
                Text(
                    subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (title != null || subtitle != null) Spacer(Modifier.height(10.dp))
            content()
        }
    }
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
        ?: java.time.LocalDate.now()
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
    val pickerColors = DatePickerDefaults.colors(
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
                        fontSize = 26.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = {
                        val now = java.time.LocalTime.now()
                        onPick(String.format(java.util.Locale.US, "%02d:%02d", now.hour, now.minute))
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
                        fontSize = 15.sp,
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