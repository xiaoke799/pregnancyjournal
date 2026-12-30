package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import org.json.JSONObject

/**
 * 自定义记录条目的「记一笔」小弹窗（网页端 `RecordView.vue` 的 `showCustomModal`）。
 *
 * 与 27 类内置弹窗同一副壳（贴底、92vw / 400 上限、18 圆角、页脚左对齐「取消 → 保存」），
 * 字段按定义的类型分三种：数值（带单位）/ 文本（textarea）/ 选项（chip 点选）。
 *
 * ⚠️ `custom_records` 是**一列 JSON**（一天里所有自定义项共用一个格子，整列覆盖写）：
 * 保存前必须按目标日期读回旧值再合并，否则会把同一天其它自定义项的值抹掉；
 * 改到别的日期时不能拿当前选中那天的记录凑数（网页 `customRecordsOfDate` 同口径）。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CustomRecordDialog(
    app: AppContainer,
    type: CustomRecordType,
    dateStr: String,
    onSaved: () -> Unit,
    onDismiss: () -> Unit,
) {
    var date by remember { mutableStateOf(dateStr) }
    var datePick by remember { mutableStateOf(false) }
    var dateAnchor by remember { mutableStateOf<Rect?>(null) }
    val ctx = LocalContext.current
    // 第 233 轮：合并前读旧值可能要问服务端（本地没有那天行时），所以保存改到 IO 协程里跑
    val scope = rememberCoroutineScope()

    val row = remember(date) { if (date == dateStr) app.repo.daily(dateStr) else app.repo.daily(date) }
    val savedValue = CustomRecords.valueOf(row?.data, type.id)

    var numText by remember(type.id, date) {
        mutableStateOf(
            if (type.kind == CustomRecords.KIND_NUMBER && savedValue != null) trimPlain(savedValue) else "",
        )
    }
    var textValue by remember(type.id, date) {
        mutableStateOf(
            if (type.kind != CustomRecords.KIND_NUMBER && savedValue != null) savedValue.toString() else "",
        )
    }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    // 选项型：已记的旧值若已从清单里移除，也保留成一个可选项（否则打开旧记录一个都不高亮）
    val choices = remember(type.id, textValue) {
        val opts = ArrayList(type.options)
        if (textValue.isNotBlank() && !opts.contains(textValue)) opts.add(0, textValue)
        opts
    }

    /**
     * 合并前读「目标日期那天的旧取值」。契约照网页端 `customRecordsOfDate`（第 233 轮跟上游 5c8c731）：
     *   · 本地已有那天的行 → 直接用（离线也能记，pull/push 由 outbox + base_updated_at 兜底冲突）；
     *   · 本地没有那天的行 → 去服务端问一次；读不到（网络 / 服务异常）返回 **null**，
     *     调用方必须中止保存 —— 这一列是整天整列覆盖写，拿空对象去写会把当天其它自定义项一起抹掉。
     * 「这天还没记录」（服务端 code=1001 + 不存在）在 [ApiClient.dailyByDate] 里已归一成空对象，属正常情况。
     */
    suspend fun baseMapOf(target: String): JSONObject? {
        val local = app.repo.daily(target)
        if (local != null) return CustomRecords.parseMap(local.data.optString("custom_records"))
        val pid = app.repo.pregnancyId()
        val remote = withContext(Dispatchers.IO) {
            runCatching { app.api.dailyByDate(pid, target) }.getOrNull()
        } ?: return null
        return CustomRecords.parseMap(remote.optString("custom_records"))
    }

    fun save() {
        error = null
        val value: Any = when (type.kind) {
            CustomRecords.KIND_NUMBER -> {
                val v = numText.trim().toDoubleOrNull()
                if (v == null) {
                    error = "请输入数值"
                    return
                }
                v
            }
            CustomRecords.KIND_OPTION -> {
                if (textValue.isBlank() || !choices.contains(textValue)) {
                    error = "请选择一个选项"
                    return
                }
                textValue
            }
            else -> {
                val t = textValue.trim()
                if (t.isBlank()) {
                    error = "请输入内容"
                    return
                }
                t.take(500)
            }
        }
        saving = true
        scope.launch {
            // 目标日期那天的旧映射：先读（本地优先、必要时问服务端），读不到就中止
            val base = baseMapOf(date)
            if (base == null) {
                saving = false
                error = READ_FAIL_HINT
                android.widget.Toast.makeText(ctx, READ_FAIL_HINT, android.widget.Toast.LENGTH_SHORT).show()
                return@launch
            }
            base.put(type.id, value)
            runCatching {
                app.repo.saveDaily(date, JSONObject().put("custom_records", base.toString()))
            }.onSuccess {
                saving = false
                android.widget.Toast.makeText(ctx, "已保存，正在同步", android.widget.Toast.LENGTH_SHORT).show()
                onSaved()
                onDismiss()
            }.onFailure {
                saving = false
                error = it.message ?: "保存失败"
            }
        }
    }

    fun clear() {
        saving = true
        scope.launch {
            val base = baseMapOf(date)
            if (base == null) {
                saving = false
                error = READ_FAIL_HINT
                android.widget.Toast.makeText(ctx, READ_FAIL_HINT, android.widget.Toast.LENGTH_SHORT).show()
                return@launch
            }
            base.remove(type.id)
            runCatching {
                app.repo.saveDaily(date, JSONObject().put("custom_records", base.toString()))
            }.onSuccess {
                saving = false
                onSaved()
                onDismiss()
            }.onFailure {
                saving = false
                error = it.message ?: "清空失败"
            }
        }
    }

    Dialog(
        onDismissRequest = { if (datePick) datePick = false else if (!saving) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 76.dp),
            contentAlignment = Alignment.BottomCenter,
        ) {
            val screenW = maxWidth + 24.dp
            val cardW = minOf(screenW * 0.92f, 400.dp)
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f)),
                modifier = Modifier.width(cardW),
            ) {
                Column(Modifier.heightIn(max = 620.dp)) {
                    Row(
                        Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, top = 24.dp, bottom = 24.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "记录${type.name}",
                            fontSize = 18.sp,
                            lineHeight = 28.8.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Spacer(Modifier.weight(1f))
                        Box(
                            Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).clickable { if (!saving) onDismiss() },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Outlined.Close, contentDescription = "关闭", modifier = Modifier.size(18.dp))
                        }
                    }

                    Column(
                        Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp),
                    ) {
                        CrdLabel("日期")
                        Spacer(Modifier.height(6.dp))
                        val isToday = date == Dates.todayStr()
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.35f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .onGloballyPositioned { dateAnchor = it.boundsInWindow() }
                                .clickable { datePick = true },
                        ) {
                            Row(
                                Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    if (isToday) "$date（今天）" else date,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Spacer(Modifier.weight(1f))
                                Text(
                                    "更改",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                        Spacer(Modifier.height(14.dp))

                        when (type.kind) {
                            CustomRecords.KIND_NUMBER -> {
                                CrdLabel(if (type.unit.isNotBlank()) "${type.name} (${type.unit})" else type.name)
                                Spacer(Modifier.height(6.dp))
                                FlatField(
                                    value = numText,
                                    onValueChange = { v ->
                                        // 只收数字与一个小数点（网页 `n-input-number` 同口径）
                                        val filtered = v.filter { it.isDigit() || it == '.' }
                                        if (filtered.count { it == '.' } <= 1) numText = filtered
                                    },
                                    keyboardType = KeyboardType.Decimal,
                                    placeholder = "请输入数值",
                                )
                            }
                            CustomRecords.KIND_OPTION -> {
                                CrdLabel(type.name)
                                Spacer(Modifier.height(6.dp))
                                // 网页 `.symptom-tag-grid` + `.symptom-chip`（选项弹窗复用症状标签的样式）：
                                // 手机档 36.4 高 / 圆角 16 / 字号 14 / 间距 7 / 选中 `#f06292` + 白字
                                FlowRow(
                                    Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                                    verticalArrangement = Arrangement.spacedBy(7.dp),
                                ) {
                                    choices.forEach { opt ->
                                        val on = textValue == opt
                                        Box(
                                            Modifier
                                                .clip(RoundedCornerShape(16.dp))
                                                .background(if (on) Pj.c(0xFFF06292) else Color.Transparent)
                                                .border(
                                                    1.dp,
                                                    if (on) Pj.c(0xFFF06292) else Pj.c(0xFFEFE7EF),
                                                    RoundedCornerShape(16.dp),
                                                )
                                                .clickable { textValue = opt }
                                                .heightIn(min = 36.dp)
                                                .padding(horizontal = 14.dp, vertical = 6.dp),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Text(
                                                opt,
                                                fontSize = 14.sp,
                                                lineHeight = 22.4.sp,
                                                color = if (on) Color.White else MaterialTheme.colorScheme.onSurface,
                                            )
                                        }
                                    }
                                }
                            }
                            else -> {
                                CrdLabel(type.name)
                                Spacer(Modifier.height(6.dp))
                                FlatField(
                                    value = textValue,
                                    onValueChange = { textValue = it.take(500) },
                                    keyboardType = KeyboardType.Text,
                                    singleLine = false,
                                    minHeight = 72.dp,
                                    placeholder = "请输入内容",
                                )
                            }
                        }

                        error?.let { msg ->
                            Spacer(Modifier.height(8.dp))
                            Text(
                                msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        // 网页 `.form-hint-text`：12px、`--text-hint`、margin-top -6px（紧跟表单最后一项）
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "这是自定义记录条目，可在「＋ 添加记录项」里修改名称或删除",
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            color = Pj.c(0xFF6B6480),
                        )
                        Spacer(Modifier.height(8.dp))
                    }

                    HorizontalDivider(thickness = 1.dp, color = Pj.c(0xFFEFE7EF))
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .background(Pj.c(0xFFFFF5FA))
                            .padding(horizontal = 24.dp, vertical = 24.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        DialogActionButton(text = "取消", primary = false, enabled = !saving) { onDismiss() }
                        Spacer(Modifier.width(2.dp))
                        DialogActionButton(text = if (saving) "保存中…" else "保存", primary = true, enabled = !saving) { save() }
                        Spacer(Modifier.weight(1f))
                        if (savedValue != null) {
                            // 网页端「清除本项」只在当天已有值时出现，点了**直接清**（`clearCustomValue`
                            // 里没有二次确认，清完就关弹窗）；这里照原样，不再插确认框。
                            TextButton(onClick = { clear() }, enabled = !saving) {
                                Text("清除本项", color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }

            // 第 362 轮：换成 Material3 日期弹窗（收掉自绘 `PjDateBubble`）
            if (datePick) {
                PjDatePopup(
                    value = date,
                    onDismiss = { datePick = false },
                    onPick = {
                        date = it
                        datePick = false
                    },
                )
            }
        }
    }
}

/**
 * 合并前读不到「当天已有记录」时的提示（逐字照网页端 `saveCustom` / `clearCustomValue` 的
 * `message.warning`，第 233 轮）：这种时候必须中止，不能拿空对象把整列 `custom_records` 覆盖掉。
 */
private const val READ_FAIL_HINT = "读取当天已有记录失败，请稍后重试（避免覆盖当天其它自定义记录）"

private fun trimPlain(v: Any?): String {

    val d = (v as? Number)?.toDouble() ?: return v?.toString() ?: ""
    val r = Math.round(d * 100.0) / 100.0
    return if (r == Math.floor(r)) r.toInt().toString() else r.toString()
}

@Composable
private fun CrdLabel(text: String) {
    Text(
        text,
        fontSize = 13.sp,
        lineHeight = 20.8.sp,
        fontWeight = FontWeight.Medium,
        color = Pj.c(0xFF5C5275),
    )
}
