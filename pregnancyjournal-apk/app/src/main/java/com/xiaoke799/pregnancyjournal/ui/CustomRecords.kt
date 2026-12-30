package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.reasonMissingText
import com.xiaoke799.pregnancyjournal.net.serverReasonOrNull
import org.json.JSONArray
import org.json.JSONObject

/**
 * 第 256 轮（跟上游 `services/custom-record-rules.js`）：控制字符 / 零宽字符判据逐字照搬 ——
 * 服务端是 `BAD_CHAR_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/`。
 * 本地先拦一次，别让用户「填完点保存 → 等一个来回 → 服务端 400」。
 */
private val BAD_CHAR_RE = Regex("[\\u0000-\\u001f\\u007f\\u200b-\\u200f\\u202a-\\u202e\\ufeff]")

/** 按**码点**数长度：服务端按码点算「字」，App 用 UTF-16 `length` 会把 emoji 数成 2 个 */
private fun cpLen(s: String): Int = s.codePointCount(0, s.length)

/** 同名判据：服务端 `nameKey = trim + lowercase`（大小写不敏感） */
private fun nameKey(s: String): String = s.trim().lowercase()

/**
 * 自定义记录条目（第 231 轮跟进网页端 `203593f` / `f60c4ff`）。
 *
 * 与 `frontend/src/utils/custom-record.ts` 一一对应，是 App 侧**唯一真源**：
 *   · 定义（[CustomRecordType] 的增删改查）存服务端 `app_config(key=custom_record_types)`，
 *     本对象用 Compose 状态在内存里镜像一份（记录页 / 管理弹窗 / 首页 / 统计共用）；
 *   · 每天的取值存 `daily_record.custom_records`（TEXT，JSON 对象 `{ <记录项id>: 值 }`），
 *     读写口径只有 [parseMap] / [valueOf] / [displayValue] 一处；
 *   · 自定义项 id 形如 `cr_xxxxxxxxxxxx`，**不在** `RECORD_CATEGORIES` 里，也不受「隐藏记录项」
 *     影响（要控制显隐就在管理弹窗里直接编辑 / 删除；删除不删历史数据，只是不再展示）。
 */
data class CustomRecordType(
    val id: String,
    val name: String,
    val kind: String,
    val unit: String,
    val options: List<String>,
    val icon: String,
    val color: String,
)

object CustomRecords {
    /** 与 `routes/custom-record.js` 的上限保持一致 */
    const val MAX = 30
    const val NAME_MAX = 16
    const val UNIT_MAX = 10
    const val OPTION_MAX = 12
    const val OPTION_LEN_MAX = 20

    const val KIND_NUMBER = "number"
    const val KIND_TEXT = "text"
    const val KIND_OPTION = "option"

    /** 记录列表 / 「＋ 添加」里这一项的伪类型前缀 */
    const val TYPE_PREFIX = "custom:"

    /** 网页端 `CUSTOM_ICON_CHOICES` 的 16 个候选，逐字抄 */
    val ICON_CHOICES = listOf(
        "\uD83D\uDCDD", "\uD83E\uDDEA", "\uD83E\uDE7A", "\uD83D\uDC8A",
        "\uD83D\uDCA7", "\uD83C\uDF4E", "\uD83C\uDFC3", "\uD83D\uDE34",
        "\u2696\uFE0F", "\uD83C\uDF21\uFE0F", "\uD83E\uDE78", "\uD83D\uDCCF",
        "\u2705", "\uD83C\uDFAF", "\uD83E\uDDEC", "\uD83C\uDF38",
    )

    val KINDS = listOf(KIND_NUMBER to "数值", KIND_TEXT to "文本", KIND_OPTION to "选项")

    /** 定义里颜色的兜底值（网页端 `normalizeType` 的 `#0ea5e9`） */
    val DEFAULT_COLOR = "#0ea5e9"

    /** 只收 6 位十六进制色（`#rrggbb`），其余一律视为脏数据 */
    private val HEX6 = Regex("^#[0-9a-fA-F]{6}$")

    fun kindLabel(kind: String): String = KINDS.firstOrNull { it.first == kind }?.second ?: "记录"

    var types by mutableStateOf<List<CustomRecordType>>(emptyList())
        private set

    /**
     * 本机快照（[com.xiaoke799.pregnancyjournal.data.Prefs.customRecordTypesCache]）的落盘口。
     * `null` = 还没 install（单元路径 / 预览），此时只走内存，不碰 SharedPreferences。
     */
    private var prefs: com.xiaoke799.pregnancyjournal.data.Prefs? = null

    /**
     * 冷启动时把上次成功读到的定义回填一次（由 [com.xiaoke799.pregnancyjournal.data.AppContainer] 调，
     * 与 `RecordVisibility.install` 同一处、同一时机）。
     *
     * 只回填内存、**不置 `loaded=true`** —— 否则 `refresh(force=false)` 会以为已经拿到最新值而跳过，
     * 离线冷启就一直停在旧快照上。回填后第一次不带 force 的 refresh 仍会去问一次服务端。
     */
    fun install(p: com.xiaoke799.pregnancyjournal.data.Prefs) {
        prefs = p
        val raw = p.customRecordTypesCache
        if (raw.isBlank() || types.isNotEmpty()) return
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return
        val list = (0 until arr.length()).mapNotNull { normalize(arr.optJSONObject(it)) }
        if (list.isEmpty()) return
        types = list
        RecordVisibility.registerCustomIds(list.map { it.id })
    }

    /** 定义列表 → 本机快照（只留显示所需字段；服务端仍为真源） */
    private fun persist(list: List<CustomRecordType>) {
        val p = prefs ?: return
        if (list.isEmpty()) {
            // 服务端**明确返回空列表**（真的一个都没建）才清快照；异常路径走 catch，不会到这里
            p.customRecordTypesCache = ""
            return
        }
        val arr = JSONArray()
        list.forEach { t ->
            arr.put(
                JSONObject()
                    .put("id", t.id)
                    .put("name", t.name)
                    .put("kind", t.kind)
                    .put("unit", t.unit)
                    .put("icon", t.icon)
                    .put("color", t.color)
                    .put("options", JSONArray(t.options)),
            )
        }
        p.customRecordTypesCache = arr.toString()
    }

    /**
     * 定义列表的改动计数。预览卡 / 记录列表里有按「当天记录 JSON 字符串」做 key 的 `remember`，
     * 只改定义（改名、改单位、删掉某一项）时那天记录没变，key 不变就会一直用旧结果 ——
     * 所以这些 `remember` 要再挂一个 [rev]（第 232 轮删完 WaterCup 后预览卡还留着 300 ml 就是这个原因）。
     */
    var rev by mutableStateOf(0)
        private set

    private fun replaceTypes(list: List<CustomRecordType>) {
        types = list
        rev++
        // 第 233 轮（跟上游 c605392）：自定义条目也进「显示偏好」同一份清单 —— 登记给 RecordVisibility，
        // 已删除的定义会在这里被从隐藏清单里剪掉。
        RecordVisibility.registerCustomIds(list.map { it.id })
        // 第 349 轮：成功读到的列表落本机快照，离线冷启才有 3 个自定义项可显示（见 Prefs 注释）
        persist(list)
    }

    var loaded by mutableStateOf(false)
        private set

    /**
     * 第 252 轮（跟 `59dbcbe` P3-114 / `custom-record.ts` 的 `customRecordTypesLoading/Error`）：
     * 拉定义的过程态与失败原因都要能看见 —— 管理弹窗据此区分「读取中 / 读取失败 / 真的没有」，
     * 失败时**保留旧列表**（不清空、不阻断记录页），但不再把失败伪装成「还没有自定义记录项」。
     */
    var loading by mutableStateOf(false)
        private set

    var loadError by mutableStateOf("")
        private set

    private var inflight = false

    fun typeOf(id: String): CustomRecordType? = types.firstOrNull { it.id == id }

    /** `custom:<id>` → 定义；不是自定义类型或定义已被删就 null */
    fun typeOfTypeKey(type: String): CustomRecordType? =
        if (!type.startsWith(TYPE_PREFIX)) null else typeOf(type.removePrefix(TYPE_PREFIX))

    fun keyOf(id: String): String = TYPE_PREFIX + id

    private fun normalize(raw: JSONObject?): CustomRecordType? {
        val o = raw ?: return null
        val id = o.optString("id")
        val name = o.optString("name").trim()
        if (id.isBlank() || name.isBlank()) return null
        val kind = o.optString("kind").let { if (it in listOf(KIND_NUMBER, KIND_TEXT, KIND_OPTION)) it else KIND_TEXT }
        val optionsArr = o.optJSONArray("options") ?: JSONArray()
        val options = ArrayList<String>(optionsArr.length())
        for (i in 0 until optionsArr.length()) {
            val v = optionsArr.optString(i)
            if (v.isNotBlank()) options += v
        }
        // 颜色会直接拼进 style 的底色 / 字色；只接受 6 位十六进制色，脏数据或异常串回退默认色（网页端 normalizeType 同一条）
        val rawColor = o.optString("color").trim()
        val color = if (HEX6.matches(rawColor)) rawColor else DEFAULT_COLOR
        return CustomRecordType(
            id = id,
            name = name,
            kind = kind,
            unit = o.optString("unit"),
            options = options,
            icon = o.optString("icon").ifBlank { ICON_CHOICES[0] },
            color = color,
        )
    }

    /** 拉定义（幂等；force=true 强制重拉，与网页端 `loadCustomRecordTypes(force)` 同口径） */
    suspend fun refresh(api: ApiClient, force: Boolean = false) {
        if (loaded && !force) return
        if (inflight) return
        inflight = true
        loadError = ""
        loading = true
        try {
            val arr = withContext(Dispatchers.IO) { api.customRecordTypes() }
            val list = (0 until arr.length()).mapNotNull { normalize(arr.optJSONObject(it)) }
            replaceTypes(list)
            loaded = true
            loadError = ""
        } catch (e: Exception) {
            // 取不到就保持现状（不把已有列表清空，也不阻断记录页其它功能），但要把原因留下来给管理弹窗显示
            loadError = e.message?.takeIf { it.isNotBlank() } ?: "读取自定义记录项失败"
        } finally {
            loading = false
            inflight = false
        }
    }

    private fun body(name: String, kind: String, unit: String, options: List<String>, icon: String): JSONObject {
        val b = JSONObject()
        b.put("name", name)
        b.put("kind", kind)
        b.put("unit", if (kind == KIND_NUMBER) unit else "")
        val arr = JSONArray()
        if (kind == KIND_OPTION) options.forEach { arr.put(it) }
        b.put("options", arr)
        b.put("icon", icon)
        return b
    }

    /** 新建（服务端会再校验一遍：名称空 / 类型非法 / 选项空 / 同名都明确拒绝） */
    suspend fun create(
        api: ApiClient,
        name: String,
        kind: String,
        unit: String,
        options: List<String>,
        icon: String,
    ): Result<CustomRecordType> = runCatching {
        // 网络必须离主线程（NetworkOnMainThreadException），Compose 状态改回主线程做
        val t = withContext(Dispatchers.IO) {
            normalize(api.createCustomRecordType(body(name, kind, unit, options, icon)))
        } ?: throw IllegalStateException("保存失败：返回数据异常")
        replaceTypes(types + t)
        loaded = true
        t
    }

    suspend fun update(
        api: ApiClient,
        id: String,
        name: String,
        kind: String,
        unit: String,
        options: List<String>,
        icon: String,
    ): Result<CustomRecordType> = runCatching {
        val t = withContext(Dispatchers.IO) {
            normalize(api.updateCustomRecordType(id, body(name, kind, unit, options, icon)))
        } ?: throw IllegalStateException("保存失败：返回数据异常")
        replaceTypes(types.map { if (it.id == id) t else it })
        t
    }

    suspend fun delete(api: ApiClient, id: String): Result<Unit> = runCatching {
        withContext(Dispatchers.IO) { api.deleteCustomRecordType(id) }
        replaceTypes(types.filterNot { it.id == id })
    }

    // ---------------- 取值：`daily_record.custom_records` ----------------

    /** 一行记录里的全部自定义取值（坏 JSON 一律当空） */
    fun parseMap(raw: String?): JSONObject {
        if (raw.isNullOrBlank()) return JSONObject()
        return runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
    }

    /** 数值 0 也算「有值」；空串 / null 算没有（与网页 `customRecordValue` 同口径） */
    fun valueOf(row: JSONObject?, typeId: String): Any? {
        val map = parseMap(row?.optString("custom_records"))
        if (!map.has(typeId)) return null
        return when (val v = map.opt(typeId)) {
            null, JSONObject.NULL -> null
            is Number -> v
            is String -> v.ifBlank { null }
            else -> v.toString().ifBlank { null }
        }
    }

    /** 展示文案：数值带单位（`3.0` 收敛成 `3`），文本原样，超长截断 */
    fun displayValue(t: CustomRecordType?, value: Any?, maxLen: Int = 30): String {
        if (value == null) return ""
        val s = if (t != null && t.kind == KIND_NUMBER) {
            val num = (value as? Number)?.toDouble()
            val base = if (num != null) trimNum(num) else value.toString()
            if (t.unit.isNotBlank()) "$base ${t.unit}" else base
        } else {
            value.toString()
        }
        return if (maxLen > 0 && s.length > maxLen) s.take(maxLen) + "…" else s
    }

    private fun trimNum(v: Double): String {
        val r = Math.round(v * 100.0) / 100.0
        return if (r == Math.floor(r) && !r.isInfinite()) r.toInt().toString() else {
            r.toString().trimEnd('0').trimEnd('.')
        }
    }

    /** 记录列表里这一项的名字（定义被删了就显示 …，与网页端「删定义后退回 id」一致） */
    fun labelOf(type: String): String =
        typeOfTypeKey(type)?.name ?: type.removePrefix(TYPE_PREFIX)

    /** 记录项列表 / 「＋ 添加」菜单里的伪分类（排在 42 个内置项之后） */
    fun categories(): List<RecordCategory> = types.map { t ->
        RecordCategory(
            type = keyOf(t.id),
            emoji = t.icon,
            label = t.name,
            color = parseColor(t.color),
            lineIcon = false,
        )
    }

    fun parseColor(hex: String): Color = runCatching {
        if (hex.startsWith("=")) Color.Unspecified else Color(android.graphics.Color.parseColor(hex))
    }.getOrElse { Color(0xFF0EA5E9) }
}

/**
 * 「管理记录项」弹窗里顶部那块「自定义记录项」——
 * 照 `RecordVisibilityDialog.vue` 的 `.rv-custom` 段：组头（名称 / N·30 / ＋ 新建）、
 * 新建·编辑表单（名称 / 类型三段 / 单位 / 选项 / 16 图标 / 错误行 / 取消·保存）、
 * 已建列表（图标 + 名称 + 类型·单位 + 编辑 / 删除）、删除二次确认。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CustomRecordManageSection(
    app: AppContainer,
    scope: CoroutineScope,
    onBusy: (Boolean) -> Unit = {},
) {
    var formOpen by remember { mutableStateOf(false) }
    var editingId by remember { mutableStateOf("") }
    var draftName by remember { mutableStateOf("") }
    var draftKind by remember { mutableStateOf(CustomRecords.KIND_TEXT) }
    var draftUnit by remember { mutableStateOf("") }
    var draftOptions by remember { mutableStateOf("") }
    var draftIcon by remember { mutableStateOf(CustomRecords.ICON_CHOICES[0]) }
    var formError by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<CustomRecordType?>(null) }
    // 第 252 轮：删除失败的报错单独一个槽位。原来写进 `formError`，而删除时 `formOpen=false` 表单已卸载，
    // 报错区跟着消失，用户只看到一句 Toast 就没了（网页端 RecordVisibilityDialog 的 `removeError` 同一条）。
    var removeError by remember { mutableStateOf("") }
    val ctx = androidx.compose.ui.platform.LocalContext.current

    fun openCreate() {
        if (CustomRecords.types.size >= CustomRecords.MAX) {
            formError = "最多只能建 ${CustomRecords.MAX} 个自定义记录项"
            return
        }
        editingId = ""
        draftName = ""
        draftKind = CustomRecords.KIND_TEXT
        draftUnit = ""
        draftOptions = ""
        draftIcon = CustomRecords.ICON_CHOICES[0]
        formError = ""
        removeError = ""
        removing = null
        formOpen = true
    }

    fun openEdit(t: CustomRecordType) {
        editingId = t.id
        draftName = t.name
        draftKind = t.kind
        draftUnit = t.unit
        draftOptions = t.options.joinToString("，")
        draftIcon = t.icon
        formError = ""
        removeError = ""
        removing = null
        formOpen = true
    }

    // ===== 组头（网页 `.rv-group-head`：标题 12/700 `--text-secondary`、计数 11、`＋ 新建` 12/600）=====
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 2.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "自定义记录项",
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.24.sp,
            color = Pj.c(0xFF5C5275),
        )
        Spacer(Modifier.width(6.dp))
        Text(
            "${CustomRecords.types.size} / ${CustomRecords.MAX}",
            fontSize = 11.sp,
            lineHeight = 17.6.sp,
            color = Pj.c(0xFF6B6480),
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
        Spacer(Modifier.weight(1f))
        val canCreate = CustomRecords.types.size < CustomRecords.MAX
        Box(
            Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(4.dp))
                .clickable(enabled = canCreate, role = Role.Button) { openCreate() }
                .padding(horizontal = 6.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                "＋ 新建",
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (canCreate) Pj.c(0xFFC44680) else Pj.c(0xFF6B6480).copy(alpha = 0.6f),
            )
        }
    }

    // 读取态：自定义记录项定义来自服务端，离线 / 弱网时可能拿不到。失败不再静默（原来 catch 里什么都不做），
    // 也不把失败伪装成「还没有自定义记录项」。
    if (CustomRecords.loading) {
        Text(
            "正在读取自定义记录项…",
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            color = Pj.c(0xFF6B6480),
        )
    } else if (CustomRecords.loadError.isNotBlank()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                "自定义记录项没读出来：${CustomRecords.loadError}",
                modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                color = Pj.c(0xFFEF4444),
            )
            Box(
                Modifier
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(role = Role.Button, onClickLabel = "重新读取自定义记录项") {
                        scope.launch { CustomRecords.refresh(app.api, force = true) }
                    }
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("重试", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFFC44680))
            }
        }
    }

    // ===== 新建 / 编辑表单（网页 `.rv-cf`：底色 `--bg-color-2`、圆角 10、内边距 10、间距 8）=====
    if (formOpen) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(Pj.c(0xFFF6F1EE))
                .border(1.dp, Pj.c(0xFFF6F0F6), RoundedCornerShape(10.dp))
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CfField(
                    value = draftName,
                    onValueChange = { draftName = it.take(CustomRecords.NAME_MAX) },
                    modifier = Modifier.weight(1f),
                    placeholder = "名称（如：胎教故事）",
                )
                if (draftKind == CustomRecords.KIND_NUMBER) {
                    CfField(
                        value = draftUnit,
                        onValueChange = { draftUnit = it.take(CustomRecords.UNIT_MAX) },
                        modifier = Modifier.width(96.dp),
                        placeholder = "单位（可选）",
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                CustomRecords.KINDS.forEach { (kind, label) ->
                    val active = draftKind == kind
                    // 编辑态只允许当前类型（网页 `:disabled="editingId !== '' && draft.kind !== k.value"`）
                    val enabled = editingId.isEmpty() || active
                    Box(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(
                                if (active) Pj.c(0xFFC44680).copy(alpha = 0.08f) else Color.White
                            )
                            .border(
                                1.dp,
                                if (active) Pj.c(0xFFC44680) else Pj.c(0xFFEFE7EF),
                                RoundedCornerShape(8.dp),
                            )
                            .semantics {
                                role = Role.RadioButton
                                stateDescription = if (active) "已选中" else "未选中"
                                if (!enabled) contentDescription = "$label，编辑时不能改类型"
                            }
                            .clickable(enabled = enabled, role = Role.RadioButton) { draftKind = kind },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label,
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            color = (if (active) Pj.c(0xFFC44680) else Pj.c(0xFF5C5275))
                                .copy(alpha = if (enabled) 1f else 0.45f),
                        )
                    }
                }
            }
            if (draftKind == CustomRecords.KIND_OPTION) {
                CfField(
                    value = draftOptions,
                    onValueChange = { draftOptions = it },
                    placeholder = "选项用逗号分隔，如：好,一般,差",
                )
            }
            Text(
                when (draftKind) {
                    CustomRecords.KIND_NUMBER -> "数值型可填单位（如 kg、ml、分），不填也可以"
                    CustomRecords.KIND_OPTION -> "至少 1 个、最多 ${CustomRecords.OPTION_MAX} 个选项，用逗号 / 顿号分隔；类型创建后不能修改"
                    else -> "文本型适合记一句话，例如「胎教故事」「今天学到的」"
                },
                fontSize = 11.sp,
                lineHeight = 16.5.sp,
                color = Pj.c(0xFF6B6480),
            )
            // 图标 16 个：网页 `.rv-cf-icons{flex-wrap:wrap;gap:4px}`、`.rv-cf-icon` 30×30 / 圆角 8 / 字号 16
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                CustomRecords.ICON_CHOICES.forEach { ic ->
                    val active = draftIcon == ic
                    Box(
                        Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (active) Pj.c(0xFFC44680).copy(alpha = 0.10f) else Color.Transparent)
                            .border(
                                1.dp,
                                if (active) Pj.c(0xFFC44680) else Color.Transparent,
                                RoundedCornerShape(8.dp),
                            )
                            .semantics {
                                role = Role.RadioButton
                                contentDescription = "图标 $ic"
                                stateDescription = if (active) "已选中" else "未选中"
                            }
                            .clickable(role = Role.RadioButton) { draftIcon = ic },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(ic, fontSize = 16.sp, lineHeight = 20.sp, modifier = Modifier.clearAndSetSemantics { })
                    }
                }
            }
            if (formError.isNotBlank()) {
                Text(
                    formError,
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFFEF4444),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SmallBtn("取消", primary = false, enabled = !saving) {
                    formOpen = false
                    editingId = ""
                    formError = ""
                }
                SmallBtn(
                    if (saving) "保存中…" else if (editingId.isNotEmpty()) "保存修改" else "保存",
                    primary = true,
                    enabled = !saving,
                ) {
                    fun fail(msg: String) { formError = msg }
                    val name = draftName.trim()
                    if (name.isEmpty()) return@SmallBtn fail("请填写名称")
                    // 第 256 轮（跟上游 `services/custom-record-rules.js`）：长度按**码点**算（emoji 占 1 个），
                    // 且拒绝控制字符 / 零宽字符 —— 服务端会 400 拒收，本地先拦住给一句人话。
                    if (cpLen(name) > CustomRecords.NAME_MAX) return@SmallBtn fail("名称最多 ${CustomRecords.NAME_MAX} 个字")
                    if (BAD_CHAR_RE.containsMatchIn(name)) return@SmallBtn fail("名称不能包含换行或特殊控制字符")
                    // 同名判据与服务端 `nameKey` 一致：trim + 不分大小写
                    if (RECORD_CATEGORIES.any { nameKey(it.label) == nameKey(name) }) {
                        return@SmallBtn fail("「$name」已经是内置记录项的名字了，换一个吧")
                    }
                    if (CustomRecords.types.any { it.id != editingId && nameKey(it.name) == nameKey(name) }) {
                        return@SmallBtn fail("已经有同名的自定义记录项「$name」了")
                    }
                    val unit = if (draftKind == CustomRecords.KIND_NUMBER) draftUnit.trim() else ""
                    if (cpLen(unit) > CustomRecords.UNIT_MAX) return@SmallBtn fail("单位最多 ${CustomRecords.UNIT_MAX} 个字")
                    if (BAD_CHAR_RE.containsMatchIn(unit)) return@SmallBtn fail("单位不能包含换行或特殊控制字符")
                    var options = emptyList<String>()
                    if (draftKind == CustomRecords.KIND_OPTION) {
                        val out = ArrayList<String>()
                        draftOptions.split(',', '，', '、', '\n').forEach { raw ->
                            val o = raw.trim()
                            if (o.isNotEmpty() && !out.contains(o)) out += o
                        }
                        options = out
                        if (options.isEmpty()) return@SmallBtn fail("「选项」类型至少要填 1 个选项（用逗号分隔）")
                        if (options.size > CustomRecords.OPTION_MAX) return@SmallBtn fail("选项最多 ${CustomRecords.OPTION_MAX} 个")
                        if (options.any { cpLen(it) > CustomRecords.OPTION_LEN_MAX }) {
                            return@SmallBtn fail("单个选项最多 ${CustomRecords.OPTION_LEN_MAX} 个字")
                        }
                        if (options.any { BAD_CHAR_RE.containsMatchIn(it) }) {
                            return@SmallBtn fail("选项不能包含换行或特殊控制字符")
                        }
                    }
                    val icon = draftIcon.ifBlank { CustomRecords.ICON_CHOICES[0] }
                    saving = true
                    formError = ""
                    onBusy(true)
                    scope.launch {
                        val r = if (editingId.isNotEmpty()) {
                            CustomRecords.update(app.api, editingId, name, draftKind, unit, options, icon).map { Unit }
                        } else {
                            CustomRecords.create(app.api, name, draftKind, unit, options, icon).map { Unit }
                        }
                        saving = false
                        onBusy(false)
                        r.onSuccess {
                            formOpen = false
                            editingId = ""
                        }.onFailure {
                            formError = it.message ?: "保存失败"
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(6.dp))
    }

    // ===== 已建好的自定义记录项（网页 `.rv-custom-list` 间距 2、`.rv-custom-row` 内边距 4 / 间距 8）=====
    if (CustomRecords.types.isNotEmpty()) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            CustomRecords.types.forEach { t ->
                Row(
                    Modifier.fillMaxWidth().padding(4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val c = CustomRecords.parseColor(t.color)
                    Box(
                        Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(c.copy(alpha = 0.082f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(t.icon, fontSize = 16.sp, lineHeight = 20.sp, color = c)
                    }
                    Text(
                        t.name,
                        modifier = Modifier.weight(1f),
                        fontSize = 13.sp,
                        lineHeight = 20.8.sp,
                        color = Pj.c(0xFF1F1730),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        CustomRecords.kindLabel(t.kind) +
                            if (t.kind == CustomRecords.KIND_NUMBER && t.unit.isNotBlank()) " · ${t.unit}" else "",
                        modifier = Modifier.widthIn(max = 90.dp),
                        fontSize = 11.sp,
                        lineHeight = 17.6.sp,
                        color = Pj.c(0xFF6B6480),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    // 第 233 轮（跟上游 c605392）：自定义项与内置项共用同一份显示偏好 ——
                    // 关掉只是不显示（列表 / 添加入口 / 今日预览 / 统计卡），历史值一条不删。
                    MiniSwitch(
                        checked = RecordVisibility.isVisible(t.id),
                        onChange = { RecordVisibility.setVisible(t.id, it) },
                    )
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .clickable(role = Role.Button, onClickLabel = "编辑 ${t.name}") { openEdit(t) }
                            .padding(horizontal = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "编辑",
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Pj.c(0xFFC44680),
                        )
                    }
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .clickable(role = Role.Button, onClickLabel = "删除 ${t.name}") {
                                removing = t
                                formOpen = false
                                editingId = ""
                                formError = ""
                                removeError = ""
                            }
                            .padding(horizontal = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "删除",
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Pj.c(0xFFEF4444),
                        )
                    }
                }
            }
        }
    } else if (!formOpen && !CustomRecords.loading && CustomRecords.loadError.isBlank()) {
        // 空态只在「确实读到了、确实没有」时出现（读取中 / 读取失败各有自己的块，不能伪装成没有）
        Text(
            "还没有自定义记录项，点右上角「＋ 新建」加一项自己关心的（比如「胎教故事」「宫颈粘液」「喝水打卡」）。",
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            color = Pj.c(0xFF6B6480),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
        )
    }

    // ===== 删除确认（网页 `.rv-cf-confirm`：淡红底 + 红边、圆角 10、内边距 8/10）=====
    removing?.let { t ->
        Spacer(Modifier.height(6.dp))
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(Pj.c(0xFFEF4444).copy(alpha = 0.06f))
                .border(1.dp, Pj.c(0xFFEF4444).copy(alpha = 0.25f), RoundedCornerShape(10.dp))
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                "删除「${t.name}」？已记过的历史数据会保留，但不再显示。只是暂时不想看到的话，关掉这一行的显示开关就行，不用删。",
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                color = Pj.c(0xFF1F1730),
            )
            if (removeError.isNotBlank()) {
                Text(
                    "删除没成功：$removeError",
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = Pj.c(0xFFEF4444),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                )
            }
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SmallBtn("取消", primary = false, enabled = !saving) {
                    removing = null
                    removeError = ""
                }
                SmallBtn(
                    when {
                        saving -> "删除中…"
                        removeError.isNotBlank() -> "重试删除"
                        else -> "删除"
                    },
                    primary = false,
                    danger = true,
                    enabled = !saving,
                ) {
                    // 失败保留 `removing`（确认条不消失），错误就地显示；下次点「重试删除」再走一遍
                    saving = true
                    removeError = ""
                    onBusy(true)
                    scope.launch {
                        val r = CustomRecords.delete(app.api, t.id)
                        saving = false
                        onBusy(false)
                        r.onSuccess {
                            removing = null
                            removeError = ""
                        }.onFailure {
                            // 只显示业务/网络原因，不把堆栈或内部异常类名糊在用户脸上。
                            // 第 411 轮（L-709）：这份内联过滤原来**没有长度与换行上限**、也不滤 `kotlin.`，
                            // 一句 150 字的原因会把确认条撑成三四行。现在与首页两卡共用
                            // `net/Errors.kt::usableAsServerReason`，兜底也不再说「服务端没有返回原因」。
                            removeError = it.serverReasonOrNull() ?: it.reasonMissingText()
                        }
                    }
                }
            }
        }
    }

    // 网页 `.rv-custom{padding:8px 0 10px;border-bottom:1px dashed}` —— 与下面四组之间留一条虚线分隔
    Spacer(Modifier.height(8.dp))
    Canvas(Modifier.fillMaxWidth().height(1.dp)) {
        drawLine(
            color = Color(0xFFEFE7EF),
            start = Offset(0f, 0f),
            end = Offset(size.width, 0f),
            strokeWidth = 1f,
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 6f), 0f),
        )
    }
    Spacer(Modifier.height(10.dp))
}

/**
 * 表单里的小输入框：网页 `.rv-cf-input` 高 32 / 圆角 8 / 字号 13 / 左右内边距 10 / 白底 / 1px 边框。
 * 不能复用 `FlatField`（那是 40 高 15 号，记录弹窗的规格），这里必须按管理弹窗的真值单独做。
 */
@Composable
private fun CfField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
) {
    val shape = RoundedCornerShape(8.dp)
    androidx.compose.foundation.text.BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier
            .height(32.dp)
            .clip(shape)
            .background(Color.White, shape)
            .border(1.dp, Pj.c(0xFFEFE7EF), shape)
            .padding(horizontal = 10.dp),
        textStyle = androidx.compose.ui.text.TextStyle(
            fontSize = 13.sp,
            lineHeight = 20.sp,
            color = Pj.c(0xFF1F1730),
        ),
        singleLine = true,
        cursorBrush = androidx.compose.ui.graphics.SolidColor(Pj.c(0xFFC44680)),
        decorationBox = { inner ->
            Box(Modifier.fillMaxWidth().height(32.dp), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty() && placeholder.isNotEmpty()) {
                    Text(placeholder, fontSize = 13.sp, lineHeight = 20.sp, color = Pj.c(0xFF6B6480))
                }
                inner()
            }
        },
    )
}

@Composable
private fun SmallBtn(
    text: String,
    primary: Boolean,
    danger: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    // 网页 `.rv-cf-btn`：高 30 / 圆角 8 / 左右 14 / 字号 12；primary 实心主色、danger 实心 #ef4444
    val fill = when {
        danger -> Pj.c(0xFFEF4444)
        primary -> Pj.c(0xFFC44680)
        else -> Color.White
    }
    val stroke = when {
        danger -> Pj.c(0xFFEF4444)
        primary -> Pj.c(0xFFC44680)
        else -> Pj.c(0xFFEFE7EF)
    }
    Box(
        Modifier
            .height(30.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(fill)
            .border(1.dp, stroke, RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            fontWeight = if (primary || danger) FontWeight.SemiBold else FontWeight.Normal,
            color = (if (primary || danger) Color.White else Pj.c(0xFF1F1730))
                .let { if (enabled) it else it.copy(alpha = 0.6f) },
        )
    }
}
