package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.xiaoke799.pregnancyjournal.data.AppContainer
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.Prefs
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 记录项显示偏好 —— 逐条对着网页端 `frontend/src/utils/record-visibility.ts`。
 *
 * 记录项多到看不过来（内置 42 类 + 用户自建的自定义条目），每个人关心的不一样：允许关掉自己不用的那几项。
 * 语义与网页端完全一致：
 *   · 隐藏只是**不显示**（记录列表 / 「＋ 添加」菜单 / 今日预览 / 统计卡），数据一条不删；
 *   · 按**设备**存（网页是 `localStorage.pj-hidden-record-types`，这里是同名 SharedPreferences 键）；
 *   · 内置只接受 [RECORD_CATEGORIES] 里登记过的 type，自定义只接受**已登记**的 `cr_…` id；
 *     其它没登记的（服务端将来新增而我们还没跟上的）一律按「显示」处理 —— 不能因为脏数据就把记录藏没了；
 *   · 自定义 id 在定义还没拉到（冷启动 / 断网）时先按 `cr_` 形状收下，定义就绪后
 *     [registerCustomIds] 会把已删除的条目从隐藏清单里剪掉（与网页端 `registerCustomRecordTypeIds` 同口径）。
 */
object RecordVisibility {

    private var prefs: Prefs? = null

    /** 当前被隐藏的 type 集合（Compose 状态：改一下记录页 / 统计页就跟着重组） */
    var hidden by mutableStateOf<Set<String>>(emptySet())
        private set

    /** 已登记的自定义记录条目 id（定义拉到 / 增删后由 [CustomRecords] 调 [registerCustomIds] 更新） */
    var extraTypes by mutableStateOf<List<String>>(emptyList())
        private set

    /** 服务端生成的自定义条目 id 形状：`cr_` + 若干字母数字 */
    private val CUSTOM_ID_RE = Regex("^cr_[A-Za-z0-9]+$")

    val validTypes: List<String> get() = RECORD_CATEGORIES.map { it.type }

    fun isBuiltin(type: String): Boolean = validTypes.contains(type)

    fun isRegisteredCustom(type: String): Boolean = extraTypes.contains(type)

    fun looksLikeCustomId(type: String?): Boolean =
        type != null && CUSTOM_ID_RE.matches(type)

    /** 当前「认得」的记录项 id：内置 42 项 + 已登记的自定义条目 */
    fun knownTypes(): List<String> = validTypes + extraTypes

    val total: Int get() = validTypes.size + extraTypes.size

    /** 已隐藏且**当前真实存在**的项数（内置 + 已登记自定义；定义删掉的不算） */
    val hiddenCount: Int get() = hidden.count { isBuiltin(it) || isRegisteredCustom(it) }

    val visibleCount: Int get() = total - hiddenCount

    /** 冷启动时从本机偏好恢复一次（由 [com.xiaoke799.pregnancyjournal.data.AppContainer] 调） */
    fun install(p: Prefs) {
        prefs = p
        hidden = normalize(p.hiddenRecordTypes.split(","))
    }

    /**
     * 某个记录项当前是否显示。未登记且不像 `cr_` 的类型一律显示；
     * 自定义 id 在定义就绪前也先按隐藏清单判（网页端 `isRecordTypeVisible` 同一条）。
     */
    fun isVisible(type: String): Boolean {
        if (type.isEmpty()) return true
        if (!isBuiltin(type) && !isRegisteredCustom(type) && !looksLikeCustomId(type)) return true
        return !hidden.contains(type)
    }

    /**
     * 记录列表 / 「＋」菜单里的伪分类 type 是 `custom:cr_…`（[CustomRecords.keyOf]），
     * 判断可见性前先剥掉前缀再走 [isVisible]。
     */
    fun isVisibleCategory(type: String): Boolean =
        isVisible(type.removePrefix(CustomRecords.TYPE_PREFIX))

    /** 批量显示 / 隐藏（管理弹窗的组头「全隐藏 / 全显示」、自定义行开关用；只认已登记类型） */
    fun setGroupVisible(types: List<String>, visible: Boolean) {
        val valid = types.filter { isBuiltin(it) || isRegisteredCustom(it) }.toSet()
        if (valid.isEmpty()) return
        val next = if (visible) hidden - valid else hidden + valid
        // 内置 + 已登记自定义按稳定顺序落盘；定义还没拉到的 cr_ id 原样留在末尾（登记时再剪 / 归位）
        val pending = hidden.filter { looksLikeCustomId(it) && !isRegisteredCustom(it) && next.contains(it) }
        hidden = knownTypes().filter { next.contains(it) }.toSet() + pending
        persist()
    }

    fun setVisible(type: String, visible: Boolean) = setGroupVisible(listOf(type), visible)

    /** 组内已显示条数（组头「N / M」） */
    fun visibleIn(types: List<String>): Int =
        types.count { (isBuiltin(it) || isRegisteredCustom(it)) && !hidden.contains(it) }

    /** 组内是否全显示（决定组头按钮文案是「全隐藏」还是「全显示」） */
    fun allVisibleIn(types: List<String>): Boolean =
        types.all { (!isBuiltin(it) && !isRegisteredCustom(it)) || !hidden.contains(it) }

    fun showAll() {
        hidden = emptySet()
        persist()
    }

    /**
     * 登记当前存在的自定义记录条目 id（[CustomRecords] 在拉取 / 新建 / 改 / 删成功后调用）。
     * 同时把「定义已经不存在」的 cr_ id 从隐藏清单里剪掉（删掉的自定义项不该永久占着隐藏计数）。
     */
    fun registerCustomIds(ids: List<String>) {
        val next = ArrayList<String>()
        ids.forEach { if (looksLikeCustomId(it) && !next.contains(it)) next += it }
        if (next != extraTypes) extraTypes = next
        val known = knownTypes().toSet()
        val reordered = normalize(hidden.filter { known.contains(it) })
        if (reordered != hidden) {
            hidden = reordered
            persist()
        }
    }

    private fun persist() {
        // 归一：只写「认得」的 id、顺序按登记顺序（与网页端 normalizeHidden + persist 一致）
        prefs?.hiddenRecordTypes = normalize(hidden).joinToString(",")
    }

    private fun normalize(raw: Collection<String>): Set<String> {
        val wanted = raw.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
        val ordered = knownTypes().filter { wanted.contains(it) }
        // 尚未登记的 cr_ id 排最后（等定义就绪后再归位 / 剪掉）
        val extra = wanted.filter { looksLikeCustomId(it) && !isRegisteredCustom(it) }.toList()
        return (ordered + extra).toSet()
    }
}


/**
 * 「管理记录项」弹窗 —— 照 `components/record/RecordVisibilityDialog.vue`：
 * 说明一条 + 「已显示 N / 29 项」+「全部显示」+ 全类别开关（手机档一列、宽屏两列）+ 页脚「完成」。
 */
@Composable
fun RecordVisibilityDialog(app: AppContainer, onDismiss: () -> Unit) {
    // 第 231 轮：打开弹窗时强制刷新一次自定义记录项定义（网页端 `loadCustomRecordTypes(true)`），
    // 别的设备刚加过 / 改过、恢复备份之后都能跟上。
    val scope = rememberCoroutineScope()
    // 第 252 轮：自定义项保存 / 删除进行中时不允许关弹窗（网页端 `savingCustom` 期间 mask 不可关），
    // 否则请求在途、弹窗已卸载，用户不知道到底删成没删成。
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { CustomRecords.refresh(app.api, force = true) }
    Dialog(
        onDismissRequest = { if (!busy) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        BoxWithConstraints(
            Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            val screenW = maxWidth + 24.dp
            val cardW = minOf(screenW * 0.94f, 460.dp)
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = Pj.c(0xFFFFFAFD),          // --bg-elev：网页 n-modal card 的底
                border = androidx.compose.foundation.BorderStroke(
                    1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.2f),
                ),
                modifier = Modifier.width(cardW),
            ) {
                Column {
                    // `.n-card-header`：title 18/28.8·600，右上 close 40 点击区
                    Row(
                        Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, top = 24.dp, bottom = 18.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "添加记录项",
                            fontSize = 18.sp,
                            lineHeight = 28.8.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Spacer(Modifier.weight(1f))
                        Box(
                            Modifier
                                .size(48.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClickLabel = "关闭添加记录项") { onDismiss() },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Outlined.Close, contentDescription = "关闭", modifier = Modifier.size(18.dp))
                        }
                    }

                    // `.rv-dialog{display:flex;flex-direction:column;gap:10px;max-height:70vh;overflow-y:auto}`
                    // 第 230 轮：记录项涨到 42 个 ⇒ 网页端按 `recordTypeGroups` 分成
                    // 基础体征 / 产检·B超 / 化验指标 / 日常记录 四组，每组组头带「组内已显示 N / M」
                    // 与「全隐藏 / 全显示」；整块内容限高 70vh（比第 229 轮的 `.rv-list` min(55vh,420)
                    // 大了不少，42 个开关才装得下）。
                    val maxListH = (LocalConfiguration.current.screenHeightDp * 0.7f).dp
                    val cols = if (LocalConfiguration.current.screenWidthDp < 480) 1 else 2
                    val groups = recordGroupsOf()
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = maxListH)
                            .padding(horizontal = 24.dp),
                    ) {
                        item(key = "tip") {
                            // `.rv-tip`：12/1.6 secondary，中间那句加粗
                            // 第 257 轮（跟 cdce0a8）：文案改成「想加哪个就打开哪个」——
                            // 之前的写法像在教人「关掉」，而网页端现在把入口叫「＋ 添加记录项」，
                            // 说明这份开关的真实用途是**从 42 项里挑**，不是做减法。
                            Text(
                                buildAnnotatedString {
                                    append("用不上这么多记录项？在这里")
                                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) {
                                        append("想加哪个就打开哪个")
                                    }
                                    append("：打开开关＝加到记录列表、「＋」快捷菜单和统计里；关掉＝不再显示（自定义的也在内）。")
                                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) {
                                        append("已记录的数据不会删除")
                                    }
                                    append("，随时可以重新打开。")
                                },
                                fontSize = 12.sp,
                                lineHeight = 19.2.sp,
                                color = Pj.c(0xFF5C5275),
                            )
                            Spacer(Modifier.height(10.dp))
                        }
                        item(key = "toolbar") {
                            // `.rv-toolbar`：两端对齐；count 12 hint；reset 12·600 主色（无隐藏时置灰）
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "已显示 ${RecordVisibility.visibleCount} / ${RecordVisibility.total} 项",
                                    modifier = Modifier.semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite },
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    color = Pj.c(0xFF6B6480),
                                )
                                val resetOn = RecordVisibility.hiddenCount > 0
                                Box(
                                    Modifier
                                        .heightIn(min = 48.dp)
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable(enabled = resetOn, role = androidx.compose.ui.semantics.Role.Button) {
                                            RecordVisibility.showAll()
                                        }
                                        .padding(horizontal = 6.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        "全部显示",
                                        fontSize = 12.sp,
                                        lineHeight = 19.2.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (resetOn) Pj.c(0xFFC44680) else Pj.c(0xFF6B6480).copy(alpha = 0.6f),
                                    )
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                        }
                        // 自定义记录项（第 231 轮，网页端 `.rv-custom` 段就排在这条工具栏下面、
                        // 四组开关上面）：新建 / 编辑 / 删除，直接管理，不走「隐藏」开关。
                        item(key = "custom") {
                            CustomRecordManageSection(app, scope, onBusy = { busy = it })
                        }
                        // `.rv-list{gap:10px}`：组与组之间 10
                        items(groups, key = { it.first }) { (label, cats) ->
                            RecordGroupHead(label, cats.map { it.type })
                            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                cats.chunked(cols).forEach { rowItems ->
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                        rowItems.forEach { cat ->
                                            RecordVisibilityRow(cat, Modifier.weight(1f))
                                        }
                                        repeat(cols - rowItems.size) { Spacer(Modifier.weight(1f)) }
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                        }
                        item(key = "bottom") { Spacer(Modifier.height(6.dp)) }
                    }

                    HorizontalDivider(thickness = 1.dp, color = Pj.c(0xFFEFE7EF))
                    Row(
                        Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 12.dp),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        // `n-button size="small" type="primary"`：高 28、圆角 3、主色底白字
                        Box(
                            Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(Pj.c(0xFFC44680))
                                .clickable(role = androidx.compose.ui.semantics.Role.Button) { onDismiss() }
                                .padding(horizontal = 16.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("完成", fontSize = 13.sp, lineHeight = 18.sp, color = Color.White)
                        }
                    }
                }
            }
        }
    }
}

/**
 * 组头（第 230 轮）：`.rv-group-head{display:flex;align-items:center;gap:6px;padding:2px 4px 4px}`，
 * 组名 12/700 secondary（`letter-spacing:.02em`）、计数 11 hint「组内已显示 N / M」、
 * 右侧按钮 12/600 主色「全隐藏 / 全显示」（网页端 `groupAllVisible ? '全隐藏' : '全显示'`）。
 */
@Composable
private fun RecordGroupHead(label: String, types: List<String>) {
    val visible = RecordVisibility.visibleIn(types)
    val allVisible = RecordVisibility.allVisibleIn(types)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = 4.dp, end = 4.dp, top = 2.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            label,
            modifier = Modifier.semantics { heading() },
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.24.sp, // .02em × 12px
            color = Pj.c(0xFF5C5275),
        )
        Text(
            "$visible / ${types.size}",
            fontSize = 11.sp,
            lineHeight = 17.6.sp,
            color = Pj.c(0xFF6B6480),
        )
        Spacer(Modifier.weight(1f))
        Box(
            Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(4.dp))
                .clickable(role = androidx.compose.ui.semantics.Role.Button) {
                    RecordVisibility.setGroupVisible(types, !allVisible)
                }
                .padding(horizontal = 6.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                if (allVisible) "全隐藏" else "全显示",
                fontSize = 12.sp,
                lineHeight = 19.2.sp,
                fontWeight = FontWeight.SemiBold,
                color = Pj.c(0xFFC44680),
            )
        }
    }
}

/** `.rv-row`：图标 28×28（`cat.color + '15'` 8% 底、`br 8`）+ 标签 13sp + 小开关 */
@Composable
private fun RecordVisibilityRow(cat: RecordCategory, modifier: Modifier = Modifier) {
    Row(
        modifier.padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier.size(28.dp).background(cat.color.copy(alpha = 0.08f), RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) {
            RecordGlyph(
                cat.emoji,
                iconSize = 16.dp,
                fontSize = 16.sp,
                tint = cat.color,
                lineIcon = cat.lineIcon,
            )
        }
        Text(
            cat.label,
            modifier = Modifier.weight(1f),
            fontSize = 13.sp,
            lineHeight = 20.8.sp,
            color = Pj.c(0xFF1F1730),
            maxLines = 1,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
        )
        MiniSwitch(
            checked = RecordVisibility.isVisible(cat.type),
            onChange = { RecordVisibility.setVisible(cat.type, it) },
            label = cat.label,
        )
    }
}

/**
 * naive `n-switch size="small"`：轨道 **32×18**、圆角 9、滑块 **14×14**（`switch/styles/_common.mjs`
 * 的 `railWidthSmall/railHeightSmall/buttonWidthSmall`）。M3 的 Switch 是 52×32，直接摆进来比网页大一倍。
 *
 * 第 252 轮：视觉仍是 32×18，但**可点区补到 48dp**（Material 触控下限），并补 Role.Switch +
 * stateDescription（「已显示 / 已隐藏」），读屏读得出这一项是开还是关。
 */
@Composable
internal fun MiniSwitch(checked: Boolean, onChange: (Boolean) -> Unit, label: String? = null) {
    val track = if (checked) Pj.c(0xFFC44680) else Pj.c(0xFFEFE7EF)
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .semantics {
                role = Role.Switch
                stateDescription = if (checked) "已显示" else "已隐藏"
                if (label != null) contentDescription = label
            }
            .clickable(role = Role.Switch) { onChange(!checked) }
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(width = 32.dp, height = 18.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(track),
        ) {
            Box(
                Modifier
                    .padding(start = if (checked) 16.dp else 2.dp, top = 2.dp)
                    .size(14.dp)
                    .clip(CircleShape)
                    .background(if (checked) Color.White else Pj.c(0xFFFFFFFF)),
            )
        }
    }
}
