package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.net.failHint
import com.xiaoke799.pregnancyjournal.net.failKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.random.Random
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

// ═══════════════════════════════════════════════════════════════════════════
// 饮食（DietView.vue）：四个 tab —— 今日吃什么 / 能不能吃 / 孕期食谱 / 婴儿喂养
//
// 前两个 tab 数据来自 NAS 的只读知识库（/diet/recipes、/diet/food-safety…），
// 后两个 tab 是静态知识，由 tools/diet-guide-extract.js 从 Vue 模板生成 JSON 资源。
// 这一页没有用户自己的数据，所以不涉及 outbox；「饮食备注」这类可写字段在「记录」页。
// ═══════════════════════════════════════════════════════════════════════════

private enum class DietTab(val label: String) {
    SPIN("今日吃什么"),
    SAFETY("能不能吃"),
    GUIDE("孕期食谱"),
    BABY("婴儿喂养"),
}

@Composable
fun DietScreen(app: AppContainer) {
    var tab by remember { mutableStateOf(DietTab.SPIN) }

    Column(Modifier.fillMaxSize()) {
        DietTabBar(tab) { tab = it }
        when (tab) {
            DietTab.SPIN -> SpinTab(app)
            DietTab.SAFETY -> SafetyTab(app)
            DietTab.GUIDE -> GuideTab(app)
            DietTab.BABY -> BabyTab(app)
        }
    }
}

/**
 * naive-ui 的 `n-tabs type="line"`（第 115 轮按 448 宽真渲染逐值核对）：
 * tab 不拉伸、不居中，按「文字宽度 + 左右各 18px」排版，彼此间距 `--n-tab-gap` 36px，
 * tab 盒高 41（文字 21 + 上下 10）、字号 14/21，选中 600 未选中 400；
 * 指示条 2px、宽度 = **tab 盒宽（含左右 padding）**，不是文字宽 —— 网页 `.n-tabs-bar` 量出来 106，
 * 正好等于「今日吃什么」5 字 70 + 36；文字色未选中是正文墨 `#1F1730`，不是次要灰。
 */
@Composable
private fun DietTabBar(current: DietTab, onChange: (DietTab) -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(start = 12.dp, end = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(36.dp),
        ) {
            DietTab.entries.forEach { t ->
                val active = t == current
                Column(
                    Modifier
                        .width(IntrinsicSize.Max)
                        .clickable { onChange(t) },
                ) {
                    Box(
                        Modifier.height(40.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            t.label,
                            fontSize = 14.sp,
                            lineHeight = 21.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (active) MaterialTheme.colorScheme.primary else Pj.c(0xFF1F1730),
                            maxLines = 1,
                            modifier = Modifier.padding(horizontal = 18.dp),
                        )
                    }
                    // 指示条宽度 = tab 盒宽（含 18 的左右内边距）
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .height(2.dp)
                            .background(if (active) MaterialTheme.colorScheme.primary else Color.Transparent),
                    )
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFF0F0F0)))
    }
}

// ─────────────────────────── 今日吃什么 ───────────────────────────

private data class Recipe(
    val id: String,
    val name: String,
    val category: String,
    val desc: String,
    val meals: List<String>,
    val stages: List<String>,
)

private data class Slot(val type: String, val icon: String, val recipe: Recipe)
private data class Meal(val label: String, val slots: List<Slot>)

private const val MAX_RECENT = 12

@Composable
private fun SpinTab(app: AppContainer) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var recipes by remember { mutableStateOf<List<Recipe>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    // 第 286 轮：原来只有一个 `failed: Boolean`，界面上是「食谱数据加载失败 / 重试」——
    // 手机没网、NAS 没开机、令牌过期三种情况长得一模一样，用户不知道该去检查什么。
    // 改成留住 throwable，交给 `FailLine` 按 `failKind()` 分档出文案（与首页看板/相册/对账同一套）。
    var fail by remember { mutableStateOf<Throwable?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    // 食谱是服务端数据（本地只留上次缓存）：断网进来退到缓存/失败态后，
    // 网络恢复要自己再拉一次，否则停在这个 tab 上永远是旧的（第 163 轮）
    val netEpoch = rememberNetworkRestart()
    var meals by remember { mutableStateOf(emptyList<Meal>()) }
    val recent = remember { mutableStateListOf<String>() }

    // 打开页面：先吃本地缓存（上次打开留下的），再打服务端刷新。
    LaunchedEffect(reload, netEpoch) {
        if (recipes.isEmpty()) {
            runCatching { File(ctx.filesDir, "diet_recipes.json").readText() }.onSuccess { raw ->
                recipes = runCatching { parseRecipes(JSONArray(raw)) }.getOrDefault(emptyList())
            }
        }
        loading = recipes.isEmpty()
        fail = null
        runCatching { withContext(Dispatchers.IO) { app.api.dietRecipes() } }
            .onSuccess { arr ->
                recipes = parseRecipes(arr)
                if (recipes.isNotEmpty()) {
                    runCatching { File(ctx.filesDir, "diet_recipes.json").writeText(arr.toString()) }
                }
            }
            .onFailure { fail = it }
        loading = false
    }

    fun pickNow() {
        val week = app.repo.gestation().weeks
        val list = pickMeals(recipes, dietStageOfWeek(week), recent)
        meals = list
        if (list.isEmpty()) {
            android.widget.Toast.makeText(
                ctx,
                if (recipes.isEmpty()) "食谱数据加载中，请稍后重试" else "没有匹配的食谱",
                android.widget.Toast.LENGTH_SHORT,
            ).show()
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        item {
            // .spin-section { padding: 20px 0 }：pane 顶部 12 + 这 20
            Spacer(Modifier.height(20.dp))
            // random-area：奶油到粉的渐变卡（网页 max-width:400px）
            Column(
                Modifier
                    .widthIn(max = 400.dp)
                    .fillMaxWidth()
                    .background(
                        // `.random-area { background: linear-gradient(135deg, var(--bg-tint-cream,#fef3c7),
                        //  var(--bg-tint-pink,#fce7f3)) }` —— 两端都得用**令牌真值**：
                        // cream #FFF9EC（本来就是）、pink #FFF5FA（第 218 轮改，之前抄的是兜底 #FCE7F3，
                        // 浅色偏粉、深色还会被 adapt() 折成中性灰；令牌深色是 #2A1E2D 紫调）。
                        Brush.linearGradient(listOf(Pj.c(0xFFFFF9EC), Pj.c(0xFFFFF5FA))),
                        RoundedCornerShape(16.dp),
                    )
                    .padding(horizontal = 16.dp, vertical = 32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // .random-icon { font-size:48px（手机档覆盖）/ line-height:76.8px; margin-bottom:12px }
                // 网页的行盒是 76.8（64*1.2 被手机档只改了字号、没改行高），emoji 垂直居中；
                // Compose 按字体度量只有 ~56，直接写 Text 会让整卡矮 20dp。
                Box(Modifier.height(76.dp), contentAlignment = Alignment.Center) {
                    Text("🍳", fontSize = 48.sp, lineHeight = 76.sp)
                }
                Spacer(Modifier.height(12.dp))
                Text(
                    "不知道吃啥？",
                    fontSize = 18.sp,
                    lineHeight = 28.8.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DietColors.TextSecondary,
                    modifier = Modifier.padding(bottom = 20.dp),
                )
                // 网页 `<n-button size="large" round>`：global.css 的 `.n-button{border-radius:8px}`
                // 把 round 压回 8，实测 158×40 / radius 8 / 0 22 / 15px·600
                Box(
                    Modifier
                        .height(40.dp)
                        .background(MaterialTheme.colorScheme.primary, RoundedCornerShape(8.dp))
                        .clickable { if (recipes.isNotEmpty()) pickNow() else scope.launch { reload++ } }
                        .padding(horizontal = 22.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "🎲 推荐今日三餐",
                        fontSize = 15.sp,
                        lineHeight = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color.White,
                    )
                }
            }
            Spacer(Modifier.height(24.dp))
        }

        if (loading) {
            item {
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 20.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text("食谱数据加载中...", lineHeight = 22.4.sp, fontSize = 14.sp, color = DietColors.TextHint)
                }
            }
        } else if (fail != null && recipes.isEmpty()) {
            item {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
                        .padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    // 断网 / NAS 没开机 / 令牌过期 分档出句（第 286 轮，与首页看板同一套 `failHint`）
                    FailLine(
                        kind = fail?.failKind(),
                        subject = "今日食谱",
                        detail = fail?.failHint("今日食谱"),
                        onRetry = { reload++ },
                    )
                }
            }
        } else if (fail != null) {
            // 走到这里说明 recipes 非空（缓存命中），提示一句即可，后面照常渲染三餐
            item {
                Text(
                    "现在显示的是上次联网存下的食谱缓存，联网后会自动更新。",
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = DietColors.TextHint,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                        .padding(12.dp),
                )
            }
        }
        if (meals.isEmpty()) {
            item {
                // .no-meals-hint { padding:24px; font 14/22.4; bg #fff; radius 12; margin-top:16px }
                // spin-section 是 flex 列 + align-items:center，所以这块**只有文字那么宽**（实测 188），
                // 不是整行宽白条。
                Text(
                    "点击按钮推荐今日三餐",
                    fontSize = 14.sp,
                    lineHeight = 22.4.sp,
                    color = DietColors.TextHint,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    modifier = Modifier
                        .padding(top = 16.dp)
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
                        .padding(24.dp),
                )
            }
        } else {
            items(meals) { meal ->
                MealCard(meal)
                Spacer(Modifier.height(12.dp))
            }
            item {
                // 网页 `<n-button block tertiary round>`：
                //  - block  → 整行宽；tertiary → 浅灰底 + 深灰字（不是透明文字按钮）
                //  - round  → 被 global.css 的 `.n-button{border-radius: var(--radius-sm)}` 压回 8
                //  - 中号按钮高 34、字 14、全局 600 字重；`.refresh-btn{margin-top:12px}` 与
                //    `.meals-result` 的 gap:12 叠加 ⇒ 距上一张卡 24
                // 底色是 naive-ui tertiary 的 rgba(46,51,56,.05) 叠在 #FDFAF7 上（≈#F2F0ED），
                // 字色是 naive-ui 基础文字 rgba(51,54,57,1)。两处都是库默认值，没有项目令牌。
                Box(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp)
                        .height(34.dp)
                        .background(Pj.c(0xFFF2F0ED), RoundedCornerShape(8.dp))
                        .clickable { pickNow() },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "🔄 换一组推荐",
                        fontSize = 14.sp,
                        lineHeight = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Pj.c(0xFF333639),
                    )
                }
            }
        }
    }
}

@Composable
private fun MealCard(meal: Meal) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .shadow(1.dp, RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp)),
    ) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(MaterialTheme.colorScheme.primary))
        Column(Modifier.padding(16.dp).fillMaxWidth()) {
            Text(
                meal.label,
                fontSize = 15.sp,
                // `.meal-label` 只给了 font-size:15px，行高继承 body 的 1.6 ⇒ 24
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 6.dp),
            )
            DashLine(Modifier.fillMaxWidth().padding(bottom = 10.dp))
            meal.slots.forEach { slot ->
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${slot.icon}${slot.type}",
                        fontSize = 12.sp,
                        // 12 × 1.6 = 19.2（网页没给 .combo-tag 行高，继承 body）
                        lineHeight = 19.2.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color.White,
                        modifier = Modifier
                            .widthIn(min = 52.dp)
                            .background(DietColors.ComboPink, RoundedCornerShape(10.dp))
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        slot.recipe.name,
                        fontSize = 15.sp,
                        lineHeight = 24.sp,
                        fontWeight = FontWeight.Bold,
                        color = DietColors.TextMain,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}

@Composable
private fun DashLine(modifier: Modifier = Modifier) {
    // `.meal-label { border-bottom: 1px dashed var(--border-color, #f3e8f0) }`：
    // 真值是令牌 `--border-color` #EFE7EF，`#f3e8f0` 只是 CSS 兜底值（第 115 轮同一类坑）
    val color = Pj.c(0xFFEFE7EF)
    Canvas(modifier.height(1.dp)) {
        drawLine(
            color = color,
            start = Offset(0f, 0f),
            end = Offset(size.width, 0f),
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 4f), 0f),
        )
    }
}

/** 与服务端 `/diet/recipes?all=true` 的字段一一对应（meals 缺省时按网页端 deriveMeals 兜底）。 */
private fun parseRecipes(arr: JSONArray): List<Recipe> {
    val out = mutableListOf<Recipe>()
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val id = o.optString("id").ifBlank { o.optString("name") }
        val name = o.optString("name")
        if (name.isBlank()) continue
        val category = o.optString("category")
        out += Recipe(
            id = id,
            name = name,
            category = category,
            desc = o.optString("description"),
            meals = strList(o.optJSONArray("meals")),
            stages = strList(o.optJSONArray("suitable_stage")),
        )
    }
    return out
}

private fun strList(a: JSONArray?): List<String> =
    if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }

/** meals 字段缺失时的兜底，口径与 routes/diet.js 的 deriveMeals 完全一致。 */
private fun deriveMeals(category: String, name: String): List<String> = when (category) {
    "早餐" -> listOf("早餐")
    "主食" -> if (name.contains("粥") || name.contains("糊")) listOf("早餐", "晚餐")
    else listOf("早餐", "午餐", "晚餐")
    "荤菜", "素菜", "汤品" -> listOf("午餐", "晚餐")
    else -> listOf("早餐", "午餐", "晚餐")
}

/**
 * 网页 `doPick()` 取阶段的口径（DietView.vue `currentStage`）：
 * `w<=0 → preparing` / `<=13 early` / `<=27 mid` / `<=42 late` / 其余 `nursing`。
 *
 * ⚠️ 别复用 `stageKeyOfWeek()`：那套键是 `preconception` / `postpartum`（给孕周卡片的中文阶段用），
 * 而食谱数据 `suitable_stage` 用的是 `preparing / early / mid / late / nursing`。
 * 两套词表混用时 `filter{ stages.contains(key) }` 恒为空 ⇒ 池子直接落到「用全量」，
 * 表面能出餐，阶段过滤其实整段失效（第 116 轮发现）。
 */
internal fun dietStageOfWeek(weeks: Int): String = when {
    weeks <= 0 -> "preparing"
    weeks <= 13 -> "early"
    weeks <= 27 -> "mid"
    weeks <= 42 -> "late"
    else -> "nursing"
}

/**
 * 网页端 doPick() 的等价实现：
 * 先按当前阶段筛；池子太小就扩到相邻阶段，再小就用全量；最近 12 道不重复出现；
 * 早/午/晚按 meals（或分类兜底）归属分配，同一次推荐不重复同一道菜。
 */
private fun pickMeals(all: List<Recipe>, stage: String, recent: MutableList<String>): List<Meal> {
    if (all.isEmpty()) return emptyList()

    var pool = all.filter { it.stages.contains(stage) }
    if (pool.size < 15) {
        val stages = listOf("preparing", "early", "mid", "late", "nursing")
        val idx = stages.indexOf(stage)
        val extra = listOfNotNull(stages.getOrNull(idx - 1), stages.getOrNull(idx + 1))
        val expanded = all.filter { r -> r.stages.contains(stage) || extra.any { r.stages.contains(it) } }
        if (expanded.size > pool.size) pool = expanded
    }
    if (pool.size < 10) pool = all

    val fresh = pool.filter { it.id !in recent }
    val finalPool = if (fresh.size >= 10) fresh else pool
    val shuffled = finalPool.shuffled(Random(System.currentTimeMillis()))
    val used = mutableSetOf<String>()

    fun pick(vararg lists: List<Recipe>): Recipe? {
        for (l in lists) {
            val avail = l.filter { it.id !in used }
            if (avail.isNotEmpty()) {
                val r = avail.random()
                used += r.id
                return r
            }
        }
        return null
    }

    val byCat = { cat: String -> shuffled.filter { it.category == cat } }
    val byMeal = { m: String -> shuffled.filter { (it.meals.ifEmpty { deriveMeals(it.category, it.name) }).contains(m) } }
    val isCat = { r: Recipe, cat: String -> r.category == cat }

    val desserts = byCat("甜品")
    val dessertPreferred = desserts.filter { Regex("羹|汤圆|奶|糕|炖|沙|杯|泥").containsMatchIn(it.name) }

    val bStaple = pick(byMeal("早餐"))
    val bDrink = pick(byCat("饮品"))
    val bDessert = pick(dessertPreferred, desserts)

    val lStaple = pick(byMeal("午餐").filter { isCat(it, "主食") }, byMeal("午餐"))
    val lMeat = pick(byMeal("午餐").filter { isCat(it, "荤菜") })
    val lVeg = pick(byMeal("午餐").filter { isCat(it, "素菜") })
    val lSoup = pick(byMeal("午餐").filter { isCat(it, "汤品") })

    val dStaple = pick(byMeal("晚餐").filter { isCat(it, "主食") }, byMeal("晚餐"))
    val dMeat = pick(byMeal("晚餐").filter { isCat(it, "荤菜") })
    val dVeg = pick(byMeal("晚餐").filter { isCat(it, "素菜") })
    val dSoup = pick(byMeal("晚餐").filter { isCat(it, "汤品") })

    val meals = listOf(
        Meal("🌅 早餐", listOfNotNull(
            bStaple?.let { Slot("主食", "🍚", it) },
            bDrink?.let { Slot("饮品", "🥤", it) },
            bDessert?.let { Slot("甜品", "🍮", it) },
        )),
        Meal("☀️ 午餐", listOfNotNull(
            lStaple?.let { Slot("主食", "🍚", it) },
            lMeat?.let { Slot("荤菜", "🥩", it) },
            lVeg?.let { Slot("素菜", "🥬", it) },
            lSoup?.let { Slot("汤品", "🍲", it) },
        )),
        Meal("🌙 晚餐", listOfNotNull(
            dStaple?.let { Slot("主食", "🍚", it) },
            dMeat?.let { Slot("荤菜", "🥩", it) },
            dVeg?.let { Slot("素菜", "🥬", it) },
            dSoup?.let { Slot("汤品", "🍲", it) },
        )),
    ).filter { it.slots.isNotEmpty() }

    // 最近用过的记 12 道，避免连着两次推同一批
    used.forEach { if (it !in recent) recent.add(it) }
    while (recent.size > MAX_RECENT) recent.removeAt(0)
    return meals
}

// ─────────────────────────── 能不能吃 ───────────────────────────

private data class FoodItem(
    val name: String,
    val safety: Map<String, String>,
    val note: String,
    val category: String? = null,
    val aliases: List<String> = emptyList(),
)
private data class FoodCat(val name: String, val icon: String, val items: List<FoodItem>)

private data class StageInfo(val key: String, val label: String, val short: String)

private val FOOD_STAGES = listOf(
    StageInfo("preparing", "备孕期", "备"),
    StageInfo("early", "孕早期(0-12周)", "早"),
    StageInfo("mid", "孕中期(13-27周)", "中"),
    StageInfo("late", "孕晚期(28-40周)", "晚"),
    StageInfo("nursing", "哺乳期", "哺"),
)

private fun safetyText(level: String): String = when (level) {
    "safe" -> "可以吃"
    "caution" -> "适量吃"
    "unsafe" -> "不建议"
    "limit" -> "少吃"
    "avoid" -> "避免"
    else -> "待确认"
}

private fun safetyColor(level: String): Color = when (level) {
    "safe" -> Pj.c(0xFF52C41A)
    "unsafe" -> Pj.c(0xFFFF4D4F)
    "limit" -> Pj.c(0xFFFF9800)
    "avoid" -> Pj.c(0xFFCF1322)
    else -> Pj.c(0xFFFAAD14)
}

private fun miniIcon(level: String): String = when (level) {
    "safe" -> "●"
    "unsafe", "avoid" -> "✕"
    "limit" -> "◑"
    else -> "◐"
}

/** 徽章底色（FoodSafetyCard.vue 的 .badge-* / .mini-*） */
private fun badgeBg(level: String): Color = when (level) {
    // 430 实测：`.cell-status` 底 rgb(241,250,244) = 令牌 --bg-tint-mint，其余同理
    "safe" -> Pj.c(0xFFF1FAF4)
    "limit", "caution" -> Pj.c(0xFFFFF9EC)
    // 网页 .badge-unsafe / .badge-avoid 都取 --bg-tint-danger（#FFF2F0），avoid 的字色单独是 #CF1322
    "unsafe", "avoid" -> Pj.c(0xFFFFF2F0)
    else -> Pj.c(0xFFFFF9EC)
}

/** mini 标签的文字色：caution 比 badge 更深（#D48806 vs #FAAD14） */
private fun miniInk(level: String): Color = when (level) {
    "safe" -> Pj.c(0xFF52C41A)
    "caution" -> Pj.c(0xFFD48806)
    "unsafe" -> Pj.c(0xFFFF4D4F)
    "avoid" -> Pj.c(0xFFCF1322)
    else -> Pj.c(0xFFFF9800)
}

/** FoodSafetyCard.vue 的 `.bg-<level>`：135° 双色渐变。 */
/**
 * 第 219 轮：网页四个 `.bg-*` 里只有 `.bg-unsafe` 的次色是字面量（`#FFCCC7`），
 * 其余三档**两端都取同一个 tint 令牌**（`linear-gradient(135deg, var(--bg-tint-X,#hex),
 * var(--bg-tint-X,#hex))`），令牌有定义 ⇒ 兜底不生效 ⇒ 实际渲染是**纯色**，不是渐变。
 * 原来把两端的兜底各抄一个（#D9F7BE / #FFE7BA / #FFF1B8）画出了网页根本没有的渐变。
 */
private fun verdictGradient(level: String): List<Color> = when (level) {
    "safe" -> listOf(Pj.c(0xFFF1FAF4), Pj.c(0xFFF1FAF4))
    "unsafe", "avoid" -> listOf(Pj.c(0xFFFFF2F0), Pj.c(0xFFFFCCC7))
    "limit" -> listOf(Pj.c(0xFFFFF9EC), Pj.c(0xFFFFF9EC))
    else -> listOf(Pj.c(0xFFFFF9EC), Pj.c(0xFFFFF9EC))
}

@Composable
private fun SafetyTab(app: AppContainer) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var cats by remember { mutableStateOf<List<FoodCat>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    // 第 286 轮：同 SpinTab —— 留住 throwable 交给 `FailLine` 分档
    var fail by remember { mutableStateOf<Throwable?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var active by remember { mutableStateOf("") }
    var keyword by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<FoodItem>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var searchDone by remember { mutableStateOf(false) }
    // 食物安全同样是服务端数据 + 本地缓存，断网进来后要能自己重拉（第 163 轮）
    val netEpoch = rememberNetworkRestart()

    LaunchedEffect(reload, netEpoch) {
        if (cats.isEmpty()) {
            runCatching { File(ctx.filesDir, "diet_safety.json").readText() }.onSuccess { raw ->
                cats = runCatching { parseCats(JSONArray(raw)) }.getOrDefault(emptyList())
            }
        }
        loading = cats.isEmpty()
        fail = null
        runCatching { withContext(Dispatchers.IO) { app.api.dietFoodSafety() } }
            .onSuccess { arr ->
                cats = parseCats(arr)
                if (cats.isNotEmpty()) {
                    if (active.isBlank()) active = cats.first().name
                    runCatching { File(ctx.filesDir, "diet_safety.json").writeText(arr.toString()) }
                }
            }
            .onFailure { fail = it }
        if (active.isBlank() && cats.isNotEmpty()) active = cats.first().name
        loading = false
    }

    fun doSearch() {
        val kw = keyword.trim()
        if (kw.isEmpty()) return
        scope.launch {
            searching = true
            runCatching { withContext(Dispatchers.IO) { app.api.dietSearch(kw) } }
                .onSuccess { arr ->
                    results = parseSearch(arr)
                    active = ""
                    searchDone = true
                }
                .onFailure {
                    android.widget.Toast.makeText(ctx, "搜索失败：${it.message}", android.widget.Toast.LENGTH_SHORT).show()
                }
            searching = false
        }
    }

    // FoodSafetyCard 的阶段键是 preparing/early/mid/late/nursing（DietView.vue:591 currentStage），
    // 必须用 dietStageOfWeek；stageKeyOfWeek 是 preconception/postpartum 体系（GuideTab 横幅用），
    // 混用会让备孕期（weeks<=0）落到 "preconception"，不在 FOOD_STAGES 里取标签直接崩。
    val currentStage = dietStageOfWeek(app.repo.gestation().weeks)
    val activeCat = cats.firstOrNull { it.name == active }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        // .safety-section { padding-top: 8px } + pane 顶部 12
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 20.dp, bottom = 12.dp),
    ) {
        item {
            // 真渲染：.n-input 424×40、radius 8、底 #FFFAFD（--bg-elev）、**无边框**、文字 14/21
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .background(Pj.c(0xFFFFFAFD), RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    Icons.Outlined.Search,
                    contentDescription = null,
                    tint = DietColors.TextHint,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(8.dp))
                Box(Modifier.weight(1f)) {
                    if (keyword.isEmpty()) {
                        Text(
                            "搜索 1000+ 种食物（如：螃蟹、咖啡、山楂）",
                            fontSize = 16.sp,
                            lineHeight = 40.sp,
                            color = DietColors.TextHint,
                            maxLines = 1,
                        )
                    }
                    BasicTextField(
                        value = keyword,
                        onValueChange = { keyword = it; if (it.isEmpty()) { results = emptyList(); searchDone = false } },
                        singleLine = true,
                        textStyle = TextStyle(fontSize = 16.sp, lineHeight = 40.sp, color = DietColors.TextMain),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { doSearch() }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (keyword.isNotEmpty()) {
                    Text(
                        "搜索",
                        fontSize = 12.5.sp,
                        lineHeight = 17.sp,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier
                            .clickable { doSearch() }
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                    )
                    Icon(
                        Icons.Outlined.Close,
                        contentDescription = "清空",
                        tint = DietColors.TextHint,
                        modifier = Modifier
                            .size(16.dp)
                            .clickable { keyword = ""; results = emptyList(); searchDone = false },
                    )
                }
            }
        }

        item {
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                // .category-tabs { margin: 16px 0; gap: 6px }
                modifier = Modifier.fillMaxWidth().padding(top = 16.dp, bottom = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                cats.forEach { cat ->
                    val on = cat.name == active
                    // .category-tab：手机档 padding 4px 10px、font 12、radius 20
                    Box(
                        Modifier
                            .height(29.dp)
                            .background(if (on) DietColors.Cyan else Pj.c(0xFFFDFAF7), RoundedCornerShape(20.dp))
                            .border(1.dp, if (on) DietColors.Cyan else DietColors.Line, RoundedCornerShape(20.dp))
                            .clickable {
                                active = cat.name
                                results = emptyList()
                                keyword = ""
                                searchDone = false
                            }
                            .padding(horizontal = 10.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "${cat.icon} ${cat.name}",
                            fontSize = 12.sp,
                            lineHeight = 19.sp,
                            color = if (on) Color.White else DietColors.TextSecondary,
                        )
                    }
                }
            }
        }

        if (loading) {
            item {
                Column(Modifier.fillMaxWidth().padding(vertical = 50.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(Modifier.size(26.dp), strokeWidth = 3.dp)
                    Text("食物安全数据加载中...", lineHeight = 22.4.sp, fontSize = 14.sp, color = DietColors.TextHint, modifier = Modifier.padding(top = 12.dp))
                }
            }
        } else if (fail != null && cats.isEmpty()) {
            item {
                Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    FailLine(
                        kind = fail?.failKind(),
                        subject = "食物安全数据",
                        detail = fail?.failHint("食物安全数据"),
                        onRetry = { reload++ },
                    )
                }
            }
        }
        // 缓存命中（cats 非空）时只加一句提示，不挡下面的分类与条目 —— 所以放在链外
        if (fail != null && cats.isNotEmpty()) {
            item {
                Text(
                    "现在显示的是上次联网存下的食物安全缓存，联网后会自动更新。",
                    fontSize = 12.sp,
                    lineHeight = 19.2.sp,
                    color = DietColors.TextHint,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                        .padding(12.dp),
                )
            }
        }

        // `searching` 起另起一条链：上面的 loading / 失败 / 缓存提示是「页头」，
        // 结果与分类是「内容」，两者不能互相顶掉（否则缓存命中时整块内容消失）。
        if (searching) {
            item { Text("搜索中…", fontSize = 14.sp, lineHeight = 20.sp, color = DietColors.TextHint, modifier = Modifier.padding(vertical = 20.dp)) }
        } else if (results.isNotEmpty()) {
            item {
                Text("搜索结果", fontSize = 16.sp, lineHeight = 25.6.sp, fontWeight = FontWeight.Bold, color = DietColors.TextMain, modifier = Modifier.padding(bottom = 12.dp))
            }
            items(results) { item -> FoodSafetyCard(item, currentStage) }
        } else if (activeCat != null) {
            item {
                Text(
                    "${activeCat.icon} ${activeCat.name}",
                    fontSize = 16.sp,
                    lineHeight = 25.6.sp,
                    fontWeight = FontWeight.Bold,
                    color = DietColors.TextMain,
                    modifier = Modifier.padding(bottom = 12.dp),
                )
            }
            items(activeCat.items) { item -> FoodSafetyCard(item, currentStage) }
        } else if (searchDone) {
            // 第 427 轮（L-734）：搜完没命中时，上面那些「分类标题 / 结果卡 / 分类 chip」全都还在，
            // 只有一句「没有找到匹配的食物」孤零零挂在中间 —— 既没说「这是搜索结果」，
            // 也没告诉用户下一步怎么办（换个词？点分类？）。网页版 DietView.vue 这一支同样只剩
            // 「请选择分类或搜索食物」一句，但那是分类和搜索都没动过的初始态文案，照搬到「搜过了」这一支
            // 会让人以为搜索没生效。所以这里补三件：结果标题（与命中支同款）+ 命中词原样回显 +
            // 一个 48dp 的「清空搜索」出口（点完回到分类浏览，和点分类 chip 的复位口径一致）。
            item {
                Text(
                    "搜索结果",
                    fontSize = 16.sp,
                    lineHeight = 25.6.sp,
                    fontWeight = FontWeight.Bold,
                    color = DietColors.TextMain,
                    modifier = Modifier.padding(bottom = 12.dp),
                )
            }
            item {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp))
                        .padding(horizontal = 14.dp, vertical = 14.dp),
                ) {
                    Text(
                        "没有找到「${keyword.trim()}」",
                        fontSize = 14.sp,
                        lineHeight = 22.sp,
                        color = DietColors.TextSecondary,
                    )
                    Text(
                        "换个说法再搜（比如只写「蟹」），或者点上面的分类继续浏览。",
                        fontSize = 12.sp,
                        lineHeight = 19.2.sp,
                        color = DietColors.TextHint,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                    Text(
                        "清空搜索",
                        fontSize = 12.5.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier
                            .padding(top = 10.dp)
                            .clickable { keyword = ""; results = emptyList(); searchDone = false }
                            .padding(horizontal = 2.dp, vertical = 15.dp),
                    )
                }
            }
        } else {
            item {
                Text(
                    "请选择分类或搜索食物",
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = DietColors.TextHint,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp),
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
        }
    }
}

private fun parseCats(arr: JSONArray): List<FoodCat> {
    val out = mutableListOf<FoodCat>()
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        out += FoodCat(
            name = o.optString("name"),
            icon = o.optString("icon", "🍽️"),
            items = parseItems(o.optJSONArray("items"), null),
        )
    }
    return out
}

private fun parseSearch(arr: JSONArray): List<FoodItem> = parseItems(arr, "search")

private fun parseItems(arr: JSONArray?, mode: String?): List<FoodItem> {
    if (arr == null) return emptyList()
    val out = mutableListOf<FoodItem>()
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val map = mutableMapOf<String, String>()
        o.optJSONObject("safety_by_stage")?.let { s ->
            s.keys().forEach { k -> map[k] = s.optString(k) }
        }
        out += FoodItem(
            name = o.optString("name"),
            safety = map,
            note = o.optString("note"),
            category = if (mode == "search") o.optString("category").ifBlank { null } else null,
            aliases = strList(o.optJSONArray("aliases")),
        )
    }
    return out
}

/** 对齐 components/FoodSafetyCard.vue：左边色条按当前阶段的安全等级，展开看五阶段结论。 */
@Composable
private fun FoodSafetyCard(item: FoodItem, currentStage: String) {
    var expanded by remember(item.name) { mutableStateOf(false) }
    val level = item.safety[currentStage]?.takeIf { it.isNotBlank() } ?: "caution"
    val accent = safetyColor(level)
    val others = FOOD_STAGES.filter { it.key != currentStage }
    val stageLabel = FOOD_STAGES.firstOrNull { it.key == currentStage }?.label ?: "孕期"

    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 10.dp)
            // `.food-safety-card{border-radius:14px}`（430 宽真值；之前按 12 画）
            .shadow(1.dp, RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(14.dp)),
    ) {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            // 网页端是 border-left:4px，按当前阶段安全等级取色；这里用等高色条还原
            Box(Modifier.width(4.dp).fillMaxHeight().background(accent))
            Column(Modifier.weight(1f)) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clickable { expanded = !expanded }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(item.name, fontSize = 14.sp, lineHeight = 22.4.sp, fontWeight = FontWeight.Bold, color = DietColors.TextMain)
                        Spacer(Modifier.width(10.dp))
                        Text(
                            "$stageLabel: ${safetyText(level)}",
                            fontSize = 11.sp,
                            lineHeight = 17.6.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = accent,
                            modifier = Modifier
                                .background(badgeBg(level), RoundedCornerShape(8.dp))
                                .padding(horizontal = 10.dp, vertical = 2.dp),
                        )
                        Spacer(Modifier.weight(1f))
                        Text(if (expanded) "▲" else "▼", fontSize = 10.sp, lineHeight = 16.sp, color = DietColors.TextHint)
                    }
                    if (!item.category.isNullOrBlank() || item.aliases.isNotEmpty()) {
                        Text(
                            listOfNotNull(
                                item.category?.takeIf { it.isNotBlank() },
                                item.aliases.takeIf { it.isNotEmpty() }?.joinToString("、", prefix = "别名："),
                            ).joinToString(" · "),
                            fontSize = 11.sp,
                            lineHeight = 15.sp,
                            color = DietColors.TextHint,
                            maxLines = 1,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                    }
                    // 手机端网页把「其他阶段」放到第二行、左对齐（.stage-mini-list{order:3;width:100%;margin-top:6px}）
                    Row(
                        // 实测：名字行与 mini 行之间 16（row-gap 10 + margin-top 6 叠加）
                        Modifier.padding(top = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        others.forEach { s ->
                            val lv = item.safety[s.key] ?: "caution"
                            Text(
                                s.short + miniIcon(lv),
                                fontSize = 10.sp,
                                lineHeight = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = miniInk(lv),
                                modifier = Modifier
                                    .background(badgeBg(lv), RoundedCornerShape(4.dp))
                                    .padding(horizontal = 5.dp, vertical = 2.dp),
                            )
                        }
                    }
                }

                if (expanded) {
                    Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 14.dp)) {
                        // 当前阶段结论大卡：网页端是 135° 双色渐变（bg-<level>）
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .background(Brush.linearGradient(verdictGradient(level)), RoundedCornerShape(10.dp))
                                .padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                when (level) {
                                    "safe" -> "✅"
                                    "unsafe", "avoid" -> "🚫"
                                    "limit" -> "🔶"
                                    else -> "⚠️"
                                },
                                fontSize = 26.sp,
                            )
                            Spacer(Modifier.width(12.dp))
                            Column {
                                Text("${stageLabel}结论", fontSize = 13.sp, lineHeight = 20.8.sp, fontWeight = FontWeight.Medium, color = DietColors.TextSecondary)
                                Text(
                                    // 逐字对齐 FoodSafetyCard.vue 的 safetyVerdict（第 243 轮 90196d6 后）
                                    when (level) {
                                        "safe" -> "✅ 可以吃，注意适量与卫生"
                                        "caution" -> "⚠️ 可以适量吃，留意备注里的注意点"
                                        "limit" -> "🔶 需要限制食用量，按备注提示控制频次与分量"
                                        "avoid" -> "🚫 建议避免食用"
                                        "unsafe" -> "🚫 该阶段不建议食用"
                                        else -> "❓ 暂无明确结论，请咨询医生"
                                    },
                                    fontSize = 15.sp,
                                    lineHeight = 24.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = DietColors.TextMain,
                                )
                            }
                        }
                        Spacer(Modifier.height(14.dp))

                        // 五个阶段（手机端单列，gap 8）
                        FOOD_STAGES.forEachIndexed { idx, s ->
                            val lv = item.safety[s.key] ?: "caution"
                            if (idx > 0) Spacer(Modifier.height(8.dp))
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .background(
                                        // 网页 `.detail-stage-cell.is-current{background:var(--bg-elev,#ffffff)}`
                                        // → 真令牌 `--bg-elev #FFFAFD`（不是纯白）；写满 8 位 alpha
                                        if (s.key == currentStage) Pj.c(0xFFFFFAFD) else DietColors.BgSoft,
                                        RoundedCornerShape(8.dp),
                                    )
                                    .border(
                                        1.dp,
                                        if (s.key == currentStage) MaterialTheme.colorScheme.primary else Color.Transparent,
                                        RoundedCornerShape(8.dp),
                                    )
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(s.label, fontSize = 12.sp, lineHeight = 19.2.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFF1F1730))
                                    Spacer(Modifier.weight(1f))
                                    Text(
                                        safetyText(lv),
                                        fontSize = 10.sp,
                                        lineHeight = 14.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = miniInk(lv),
                                        modifier = Modifier
                                            .background(badgeBg(lv), RoundedCornerShape(6.dp))
                                            .padding(horizontal = 7.dp, vertical = 1.dp),
                                    )
                                }
                                Text(
                                    stageAdvice(lv),
                                    fontSize = 11.sp,
                                    color = DietColors.TextSecondary,
                                    lineHeight = 17.6.sp,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                            }
                        }

                        if (item.note.isNotBlank()) {
                            Text("备注", fontSize = 12.sp, lineHeight = 19.2.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF5C5275), modifier = Modifier.padding(top = 14.dp))
                            Text(
                                item.note,
                                fontSize = 13.sp,
                                color = DietColors.TextSecondary,
                                lineHeight = 22.sp,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(top = 4.dp)
                                    .background(DietColors.BgSoft, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }

                        val tips = eatingTips(level)
                        if (tips.isNotEmpty()) {
                            // 网页 detail-tips：浅蓝底 + 左侧 3px #4FC3F7 色条
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(top = 12.dp)
                                    .height(IntrinsicSize.Min)
                                    .background(Pj.c(0xFFF4F8FF), RoundedCornerShape(8.dp)),
                            ) {
                                Box(Modifier.width(3.dp).fillMaxHeight().background(Pj.c(0xFF4FC3F7)))
                                Column(Modifier.padding(start = 9.dp, end = 12.dp, top = 10.dp, bottom = 10.dp)) {
                                    Text("食用建议", fontSize = 12.sp, lineHeight = 19.2.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF17709B))
                                    tips.forEach { t ->
                                        // 网页 `.tips-list{padding-left:18px}`：项目符号从 18 起
                                        Text("• $t", fontSize = 12.sp, color = Pj.c(0xFF5C5275), lineHeight = 21.6.sp, modifier = Modifier.padding(start = 9.dp, top = 2.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}


/**
 * 逐字对齐 FoodSafetyCard.vue 的 stageAdvice（第 243 轮跟 90196d6）。
 *
 * 网页已明确：**不按阶段编造功效**（补叶酸 / 助发育 / 母乳质量），也**不自造频率与后果**
 * （每周 2-3 次 / 影响分娩 / 引发宫缩）——这些在 90196d6 里全删了；
 * 具体吃什么、吃多少、怎么处理，以数据里的 note（备注）为准。
 */
private fun stageAdvice(level: String): String = when (level) {
    "safe" -> "可按日常习惯适量食用，注意食材多样与卫生。"
    "caution" -> "可以少量吃，具体注意点见下方备注。"
    "limit" -> "需要限制食用量，具体限量与频次以备注为准。"
    "avoid" -> "此阶段建议避免食用，具体原因见备注。"
    "unsafe" -> "此阶段不建议食用，具体风险见备注。"
    else -> "资料未给出该阶段的明确结论，请咨询医生。"
}

/** 食用建议：同样不编造限量数字，只给可执行原则 + 引导看备注（逐字对齐网页）。 */
private fun eatingTips(level: String): List<String> = when (level) {
    "caution" -> listOf(
        "先看备注里这条的具体提醒（限量、处理方式、哪些人少吃）",
        "每次少量，不因为「适量」就放开吃",
        "优先选新鲜、卫生的食材；备注要求熟食或焯水的，按备注处理",
        "吃完如有不适（腹痛、过敏等）停止食用，持续不适应就医",
    )
    "limit" -> listOf(
        "按备注提示控制频次与分量，别连续多日大量吃",
        "搭配其他食材轮换，不替代正餐与均衡饮食",
        "有妊娠期糖尿病、高血压等合并症时，先问过医生再吃",
    )
    "avoid" -> listOf(
        "当前阶段请避免食用",
        "可在同类中选择等级为「可以吃」的食材替代",
        "已误食不必恐慌，留意身体反应；有不适及时咨询产科医生",
    )
    "unsafe" -> listOf(
        "当前阶段请避免食用",
        "可在同类中选择等级为「可以吃」的食材替代",
        "如已误食且出现不适，请及时就医并告知医生",
    )
    "unknown" -> listOf(
        "资料未给出该阶段的明确结论",
        "请咨询产科医生或营养师后再决定是否食用",
    )
    else -> emptyList()
}

// ─────────────────────────── 孕期食谱 / 婴儿喂养 ───────────────────────────

@Composable
private fun GuideTab(app: AppContainer) {
    val ctx = LocalContext.current
    val guide = remember { DietGuideData.load(ctx) }
    val week = remember { app.repo.gestation().weeks }
    val stageKey = stageKeyOfWeek(week)

    // 网页端 default-expanded-names 就是当前阶段那一段（accordion：只开一个）
    val defaultIdx = guide.pregnancy.indexOfFirst { stageIndexOf(it.title) == stageKey }
    var openIdx by remember(stageKey) { mutableIntStateOf(if (defaultIdx >= 0) defaultIdx else 0) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        // .guide-body { padding: 4px 0 24px } + pane 顶部 12
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 36.dp),
    ) {
        item { StageBanner(stageKey) }
        itemsIndexed(guide.pregnancy) { i, s ->
            AccordionSection(
                s = s,
                expanded = openIdx == i,
                onToggle = { openIdx = if (openIdx == i) -1 else i },
                showTopDivider = i > 0,
            )
        }
    }
}

@Composable
private fun BabyTab(app: AppContainer) {
    val ctx = LocalContext.current
    val guide = remember { DietGuideData.load(ctx) }
    var openIdx by remember { mutableIntStateOf(0) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 36.dp),
    ) {
        itemsIndexed(guide.baby) { i, s ->
            val isBoost = s.title.contains("催奶")
            AccordionSection(
                s = s,
                expanded = openIdx == i,
                onToggle = { openIdx = if (openIdx == i) -1 else i },
                showTopDivider = i > 0,
                boost = if (isBoost) guide.boost else null,
            )
        }
    }
}

/**
 * 网页端是 naive-ui 的 `n-collapse`（accordion 模式）——**不是卡片**：
 * 每段只有一条标题行（15px 加粗、padding 12px 4px）、上面一条 1px 分隔线，
 * 展开后内容 padding 4px 0 16px。原来的圆角卡 + 边框是照桌面档臆造的。
 */
@Composable
private fun AccordionSection(
    s: GSectionBlock,
    expanded: Boolean,
    onToggle: () -> Unit,
    showTopDivider: Boolean = false,
    boost: GBoost? = null,
) {
    Column(Modifier.fillMaxWidth()) {
        if (showTopDivider) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(Pj.c(0xFFEFEFEF)))
        }
        // 430 宽真值：header 48 高 = padding 12/4 + 24 行盒，标题 **15px / 700**（
        // `:deep(.n-collapse-item__header){font-size:15px!important;font-weight:700!important}`），
        // 箭头在**左边**（naive-ui n-collapse 默认），宽度 12，收起时「›」、展开时转 90°。
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                .padding(horizontal = 4.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(12.dp), contentAlignment = Alignment.Center) {
                Text(
                    "›",
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                    color = DietColors.TextHint,
                    modifier = Modifier.rotate(if (expanded) 90f else 0f),
                )
            }
            Text(
                s.title,
                fontSize = 15.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(0xFF1F1730),
                modifier = Modifier.weight(1f),
            )
        }
        if (expanded) {
            Column(Modifier.padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 16.dp)) {
                if (boost != null) BoostBlock(boost) else GuideBlocks(s.blocks)
            }
        }
    }
}

/** 催奶食谱大全：naive-ui `n-radio-group` + `n-radio-button` —— 连体分段按钮，不是独立 chip。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoostBlock(boost: GBoost) {
    var key by remember { mutableStateOf(boost.cats.firstOrNull()?.key ?: "") }
    val last = boost.cats.lastIndex
    Column(Modifier.fillMaxWidth()) {
        // 网页 `.boost-cats{margin:14px 0 10px}`，里面是 inline-flex 的 n-radio-group —— 不是占满整行
        FlowRow(
            Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(0.dp),
        ) {
            boost.cats.forEachIndexed { i, c ->
                val on = c.key == key
                // n-radio-button 真值：高 28、左右 14、字 14、两端圆角 10（中间 0）；
                // 选中态是**白底 + 主色字 + 主色 1px 描边**（不是主色实底白字）
                val shape = when {
                    last == 0 -> RoundedCornerShape(10.dp)
                    i == 0 -> RoundedCornerShape(topStart = 10.dp, bottomStart = 10.dp)
                    i == last -> RoundedCornerShape(topEnd = 10.dp, bottomEnd = 10.dp)
                    else -> RoundedCornerShape(0.dp)
                }
                // 第 341 轮：视觉仍是 28dp 的 n-radio-button，命中区撑到 48dp（原先 28dp 就是全部触控范围）。
                Box(
                    Modifier.heightIn(min = 48.dp).clickable { key = c.key },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier
                            .height(28.dp)
                            .background(MaterialTheme.colorScheme.surface, shape)
                            .border(1.dp, if (on) MaterialTheme.colorScheme.primary else Pj.c(0xFFD9D9D9), shape)
                            .padding(horizontal = 14.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            c.label,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            fontWeight = FontWeight.Normal,
                            color = if (on) MaterialTheme.colorScheme.primary else DietColors.TextSecondary,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        boost.cats.firstOrNull { it.key == key }?.let { c ->
            // 催奶食谱的 n-tag 类型按分类写死：猪蹄 warning / 鱼类 info / 禽肉 success / 素食 default
            GuideBlocks(c.blocks, recipeTagType = boostTagType(c.key))
        }
    }
}

/** DietView.vue 里催奶四类食谱的 `n-tag` 类型是模板写死的，不是数据里的字段。 */
private fun boostTagType(catKey: String): String? = when (catKey) {
    "pig" -> "warning"
    "fish" -> "info"
    "chicken" -> "success"
    "veg" -> "default"
    else -> null
}

private fun stageIndexOf(title: String): String? = when {
    title.startsWith("备孕期") -> "preconception"
    title.startsWith("孕早期") -> "early"
    title.startsWith("孕中期") -> "mid"
    title.startsWith("孕晚期") -> "late"
    title.startsWith("月子餐") -> "postpartum"
    else -> null
}


