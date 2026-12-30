package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.Dates
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * 产检「检查结果」摘要（第 256 轮，跟上游 `CheckupScheduleView.vue` 的 `.checkup-result-summary`）。
 *
 * 【为什么单独拎出来】卡片上只显示一句摘要，不进本地库的同步表：结果文本存在
 * `prenatal_checkup.notes` 的 `\n【检查结果】` 后缀里、数值项在 `lab_result` 表，两张表都不在同步协议里。
 * 摘要跟着页面在内存里缓存一份，断网时靠它显示「上次看到的样子」，点进去才真正读 NAS。
 */
data class CkResultSummary(
    val text: String,
    /** 检查日期（`YYYY-MM-DD`），没填就是 null */
    val date: String?,
    /** 数值项数量（服务端 `labs_count`） */
    val labsCount: Int,
) {
    /** 网页端摘要规则：文本超 18 字截断加「…」，后面再拼「· N 项数值」；只有数值项时也给出「N 项数值」 */
    fun line(): String {
        val t = text.trim().let { if (it.length > 18) it.take(18) + "…" else it }
        return when {
            t.isNotEmpty() && labsCount > 0 -> "$t · $labsCount 项数值"
            t.isNotEmpty() -> t
            labsCount > 0 -> "$labsCount 项数值"
            else -> ""
        }
    }

    fun hasContent(): Boolean = text.isNotBlank() || labsCount > 0

    companion object {
        /** 从服务端 `GET /checkups/results` 的 `items[id]` 造摘要；没内容返回 null */
        fun of(o: JSONObject?): CkResultSummary? {
            if (o == null) return null
            val text = if (o.isNull("result_text")) "" else o.optString("result_text")
            val date = o.optString("checkup_date").takeIf { !o.isNull("checkup_date") && it.isNotBlank() }?.take(10)
            val n = o.optInt("labs_count", 0)
            val s = CkResultSummary(text, date, n)
            return if (s.hasContent()) s else null
        }

        /** 从单条结果的完整返回（`GET`/`PUT /checkups/:id/result`）造摘要 */
        fun ofDetail(o: JSONObject?): CkResultSummary? {
            if (o == null) return null
            val text = if (o.isNull("result_text")) "" else o.optString("result_text")
            val date = o.optString("checkup_date").takeIf { !o.isNull("checkup_date") && it.isNotBlank() }?.take(10)
            val labs = o.optJSONArray("labs")?.length() ?: 0
            val s = CkResultSummary(text, date, labs)
            return if (s.hasContent()) s else null
        }
    }
}

/** 弹窗里的一行数值项草稿（`id` 只用来做 Compose 的稳定 key，不发给服务端） */
private data class LabDraft(
    val key: Long,
    val name: String = "",
    val value: String = "",
    val unit: String = "",
) {
    fun isBlank(): Boolean = name.isBlank() && value.isBlank() && unit.isBlank()
}

private fun finiteOrNull(s: String): Double? {
    val v = s.trim().toDoubleOrNull() ?: return null
    return if (v.isFinite()) v else null
}

/**
 * 「检查结果」弹窗（网页端 `CheckupScheduleView.vue` 结果弹窗的等价物）。
 *
 * 【必须记住的三条口径】
 *  1. **读取中 / 读取失败时不许保存**：保存是整组覆盖（服务端先删 `lab_result` 再写），
 *     没读到旧数值就保存会把已经存着的数值项清空。所以这两个状态保存按钮直接禁用。
 *  2. **空行跳过、半行报错**：三格全空的行整行丢掉；缺名称 / 缺有效数值逐条报给用户，不静默吞。
 *  3. **日期必填**：网页端 `checkup_date` 为空时保存按钮也不给点，避免把结果挂在「无日期」的记录上。
 */
@Composable
fun CheckupResultDialog(
    app: AppContainer,
    checkupId: String,
    checkupName: String,
    pregnancyId: String,
    /** 卡片上的计划日 / 完成日：还没填过结果时当默认检查日期 */
    fallbackDate: String?,
    onSaved: (CkResultSummary?) -> Unit,
    onDismiss: () -> Unit,
) {
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableStateOf(0) }
    var saving by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var savedDetail by remember { mutableStateOf<JSONObject?>(null) }
    var date by remember { mutableStateOf(fallbackDate?.take(10) ?: Dates.todayStr()) }
    var text by remember { mutableStateOf("") }
    var labs by remember { mutableStateOf(listOf<LabDraft>()) }
    var nextKey by remember { mutableStateOf(1L) }
    var err by remember { mutableStateOf<String?>(null) }
    var datePick by remember { mutableStateOf(false) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()

    fun display(d: JSONObject) {
            savedDetail = d
            editing = CkResultSummary.ofDetail(d) == null
            err = null
            date = d.optString("checkup_date").takeIf { !d.isNull("checkup_date") && it.isNotBlank() }?.take(10) ?: date
            text = if (d.isNull("result_text")) "" else d.optString("result_text")
            val arr = d.optJSONArray("labs") ?: JSONArray()
            val list = ArrayList<LabDraft>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val v = o.opt("value")
                val vs = if (v == null || v == JSONObject.NULL) {
                    ""
                } else if (v is Number) {
                    if (v.toDouble() == Math.floor(v.toDouble())) v.toLong().toString() else v.toString()
                } else {
                    v.toString()
                }
                list.add(
                    LabDraft(
                        key = nextKey++,
                        name = o.optString("name").orEmpty(),
                        value = vs,
                        unit = if (o.isNull("unit")) "" else o.optString("unit"),
                    ),
                )
            }
            labs = list
    }
    LaunchedEffect(retry, pregnancyId, checkupId) {
        loading = true
        loadError = null
        val res = withContext(Dispatchers.IO) {
            runCatching { app.api.checkupResult(checkupId, pregnancyId) }
        }
        res.onSuccess { display(it) }.onFailure {
            loadError = it.message ?: "读取检查结果失败"
        }
        loading = false
    }

    fun save() {
        err = null
        if (loading || loadError != null || saving) return
        val d = date.trim()
        if (d.isBlank()) {
            err = "先选一下检查日期"
            return
        }
        if (text.length > 1000) {
            err = "检查结果最多 1000 字"
            return
        }
        val arr = JSONArray()
        var i = 0
        for (row in labs) {
            i += 1
            if (row.isBlank()) continue // 全空行整行跳过（与网页 / 服务端同口径）
            val name = row.name.trim()
            if (name.isEmpty()) {
                err = "第 $i 项缺少项目名称"
                return
            }
            val value = finiteOrNull(row.value)
            if (value == null) {
                err = "「$name」还没填有效数值"
                return
            }
            arr.put(
                JSONObject().apply {
                    put("name", name)
                    put("value", value)
                    put("unit", row.unit.trim())
                },
            )
        }
        if (arr.length() > 60) {
            err = "数值项最多 60 条"
            return
        }
        if (text.isBlank() && arr.length() == 0) {
            err = "先写点内容，或者加一项数值指标"
            return
        }
        saving = true
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching { app.api.saveCheckupResult(checkupId, pregnancyId, d, text.trim(), arr) }
            }
            saving = false
            res.onSuccess { saved ->
                display(saved)
                onSaved(CkResultSummary.ofDetail(saved))
            }.onFailure {
                err = it.message ?: "保存失败"
            }
        }
    }

    Dialog(onDismissRequest = { if (!saving) onDismiss() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .imePadding(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
        ) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "检查结果 · $checkupName",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = { if (!saving) onDismiss() }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Outlined.Close, contentDescription = "关闭", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }

                if (loading) {
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = 28.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("正在读取已保存的结果…", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    return@Column
                }

                loadError?.let { m ->
                    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
                        Text(
                            m,
                            fontSize = 13.sp,
                            color = Pj.c(0xFFC44680),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "没读到 NAS 上已保存的结果，先别保存 —— 保存会整组覆盖，可能把原来的数值项清空。",
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        TextButton(onClick = { retry += 1 }, modifier = Modifier.align(Alignment.End)) {
                            Text("重试", fontSize = 13.sp)
                        }
                    }
                    return@Column
                }

                if (!editing) {
                    Column(Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("检查日期  ${CkResultSummary.ofDetail(savedDetail)?.date ?: "未填写"}", color = RecInk2, fontSize = 13.sp)
                        if (text.isNotBlank()) {
                            CkLabel("医生结论")
                            Text(text, Modifier.fillMaxWidth().background(RecPrimary.copy(alpha = .07f), RoundedCornerShape(12.dp)).padding(12.dp),
                                fontSize = 14.sp, lineHeight = 22.sp, color = RecInk)
                        }
                        if (labs.isNotEmpty()) {
                            CkLabel("数值指标 · ${labs.size} 项")
                            labs.forEach { row ->
                                Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(row.name, Modifier.weight(1.5f), color = RecInk2, fontSize = 14.sp)
                                    Text(row.value.ifBlank { "—" }, Modifier.weight(1f), color = RecInk, fontWeight = FontWeight.Bold)
                                    Text(row.unit.ifBlank { "—" }, Modifier.weight(1f), color = RecInk2, fontSize = 13.sp)
                                }
                            }
                        }
                    }
                    androidx.compose.material3.Button(onClick = { editing = true }, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) { Text("编辑结果") }
                    return@Column
                }
                Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                    Spacer(Modifier.height(4.dp))
                    CkLabel("检查日期")
                    Spacer(Modifier.height(6.dp))
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(MaterialTheme.colorScheme.surface)
                            .border(1.dp, Pj.c(0xFFEFE7EF), RoundedCornerShape(10.dp))
                            .clickable { datePick = true }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                    ) {
                        Text(
                            date.ifBlank { "选择日期" },
                            fontSize = 14.sp,
                            color = if (date.isNotBlank()) MaterialTheme.colorScheme.onSurface
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }

                    Spacer(Modifier.height(12.dp))
                    CkLabel("检查结果 / 医生结论")
                    Spacer(Modifier.height(6.dp))
                    CkField(
                        value = text,
                        onChange = { if (it.length <= 1000) text = it },
                        placeholder = "例如：一切正常，两周后复查；或把报告结论抄一句",
                        minLines = 3,
                        keyboardType = KeyboardType.Text,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "${text.length}/1000",
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CkLabel("数值指标")
                        Spacer(Modifier.weight(1f))
                        if (labs.size < 60) {
                            TextButton(onClick = {
                                labs = labs + LabDraft(nextKey++)
                                err = null
                            }) {
                                Text("＋ 添加数值项", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            }
                        } else {
                            Text("最多 60 项", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                    if (labs.isEmpty()) {
                        Text(
                            "还没有数值项，点「＋ 添加数值项」填写（如：血红蛋白 125 g/L）",
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    labs.forEachIndexed { i, row ->
                        Spacer(Modifier.height(8.dp))
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            CkField(
                                value = row.name,
                                onChange = { v -> labs = labs.toMutableList().also { it[i] = row.copy(name = v) } },
                                placeholder = "名称",
                                minLines = 1,
                                keyboardType = KeyboardType.Text,
                                modifier = Modifier.weight(1.2f),
                            )
                            Spacer(Modifier.width(6.dp))
                            CkField(
                                value = row.value,
                                onChange = { v -> labs = labs.toMutableList().also { it[i] = row.copy(value = v) } },
                                placeholder = "数值",
                                minLines = 1,
                                keyboardType = KeyboardType.Decimal,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(6.dp))
                            CkField(
                                value = row.unit,
                                onChange = { v -> labs = labs.toMutableList().also { it[i] = row.copy(unit = v) } },
                                placeholder = "单位",
                                minLines = 1,
                                keyboardType = KeyboardType.Text,
                                modifier = Modifier.weight(0.8f),
                            )
                            IconButton(
                                onClick = { labs = labs.toMutableList().also { it.removeAt(i) } },
                                modifier = Modifier.size(40.dp),
                            ) {
                                Icon(
                                    Icons.Outlined.DeleteOutline,
                                    contentDescription = "删除第 ${i + 1} 项",
                                    tint = Pj.c(0xFFC44680),
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                    }

                    err?.let { m ->
                        Spacer(Modifier.height(10.dp))
                        Text(
                            m,
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                            color = Pj.c(0xFFC44680),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                }

                Spacer(Modifier.height(6.dp))
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = {
                        val original = savedDetail
                        if (original != null && CkResultSummary.ofDetail(original) != null) display(original) else onDismiss()
                    }, enabled = !saving) {
                        Text("取消", fontSize = 14.sp)
                    }
                    Box(
                        Modifier
                            .height(40.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (saving) Pj.c(0xFFE8A0BF) else MaterialTheme.colorScheme.primary)
                            .clickable(enabled = !saving) { save() }
                            .padding(horizontal = 20.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            if (saving) "保存中…" else "保存",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = androidx.compose.ui.graphics.Color.White,
                        )
                    }
                }
            }
        }
    }

    if (datePick) {
        PjDatePopup(date, max = Dates.todayStr(), onDismiss = { datePick = false }) { picked ->
            date = picked
            datePick = false
            err = null
        }
    }
}

@Composable
private fun CkLabel(text: String) {
    Text(text, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = Pj.c(0xFF5C5275))
}

@Composable
private fun CkField(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    minLines: Int,
    keyboardType: KeyboardType,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, Pj.c(0xFFEFE7EF), RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        if (value.isEmpty()) {
            Text(placeholder, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        BasicTextField(
            value = value,
            onValueChange = onChange,
            textStyle = TextStyle(fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurface),
            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
            minLines = minLines,
            maxLines = if (minLines > 1) 8 else 1,
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
