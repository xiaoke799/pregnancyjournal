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
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.data.AppContainer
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

/** naive-ui 的 `n-tabs type="line"`：文字 + 选中下划线，下面一条整宽细线。 */
@Composable
private fun DietTabBar(current: DietTab, onChange: (DietTab) -> Unit) {
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface)) {
        Row(Modifier.fillMaxWidth()) {
            DietTab.entries.forEach { t ->
                val active = t == current
                Column(
                    Modifier
                        .weight(1f)
                        .clickable { onChange(t) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        t.label,
                        fontSize = 13.5.sp,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.Normal,
                        color = if (active) MaterialTheme.colorScheme.primary else DietColors.TextSecondary,
                        maxLines = 1,
                        modifier = Modifier.padding(top = 13.dp, bottom = 10.dp),
                    )
                    Box(
                        Modifier
                            .fillMaxWidth(if (active) 0.72f else 0f)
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
    var failed by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    var meals by remember { mutableStateOf(emptyList<Meal>()) }
    val recent = remember { mutableStateListOf<String>() }

    // 打开页面：先吃本地缓存（上次打开留下的），再打服务端刷新。
    LaunchedEffect(reload) {
        if (recipes.isEmpty()) {
            runCatching { File(ctx.filesDir, "diet_recipes.json").readText() }.onSuccess { raw ->
                recipes = runCatching { parseRecipes(JSONArray(raw)) }.getOrDefault(emptyList())
            }
        }
        loading = recipes.isEmpty()
        failed = false
        runCatching { withContext(Dispatchers.IO) { app.api.dietRecipes() } }
            .onSuccess { arr ->
                recipes = parseRecipes(arr)
                if (recipes.isNotEmpty()) {
                    runCatching { File(ctx.filesDir, "diet_recipes.json").writeText(arr.toString()) }
                }
            }
            .onFailure { failed = true }
        loading = false
    }

    fun pickNow() {
        val week = app.repo.gestation().weeks
        val list = pickMeals(recipes, stageKeyOfWeek(week), recent)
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
            // random-area：奶油到粉的渐变卡（网页 max-width:400px）
            Column(
                Modifier
                    .widthIn(max = 400.dp)
                    .fillMaxWidth()
                    .background(
                        Brush.linearGradient(listOf(Pj.c(0xFFFEF3C7), Pj.c(0xFFFCE7F3))),
                        RoundedCornerShape(16.dp),
                    )
                    .padding(horizontal = 16.dp, vertical = 32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("🍳", fontSize = 48.sp)
                Text(
                    "不知道吃啥？",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DietColors.TextSecondary,
                    modifier = Modifier.padding(top = 12.dp, bottom = 20.dp),
                )
                Surface(
                    shape = RoundedCornerShape(24.dp),
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.clickable { if (recipes.isNotEmpty()) pickNow() else scope.launch { reload++ } },
                ) {
                    Text(
                        "🎲 推荐今日三餐",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 24.dp, vertical = 11.dp),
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
                    Text("食谱数据加载中...", fontSize = 14.sp, color = DietColors.TextHint)
                }
            }
        } else if (failed && recipes.isEmpty()) {
            item {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
                        .padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("食谱数据加载失败", fontSize = 14.sp, color = DietColors.TextHint)
                    TextButton(onClick = { reload++ }) { Text("重试") }
                }
            }
        } else if (meals.isEmpty()) {
            item {
                Text(
                    "点击按钮推荐今日三餐",
                    fontSize = 14.sp,
                    color = DietColors.TextHint,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
                        .padding(vertical = 24.dp),
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
        } else {
            items(meals) { meal ->
                MealCard(meal)
                Spacer(Modifier.height(12.dp))
            }
            item {
                TextButton(onClick = { pickNow() }, modifier = Modifier.fillMaxWidth()) {
                    Text("🔄 换一组推荐", fontSize = 14.sp)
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
            .shadow(2.dp, RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp)),
    ) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(MaterialTheme.colorScheme.primary))
        Column(Modifier.padding(16.dp).fillMaxWidth()) {
            Text(
                meal.label,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 10.dp),
            )
            DashLine(Modifier.fillMaxWidth().padding(bottom = 10.dp))
            meal.slots.forEach { slot ->
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${slot.icon}${slot.type}",
                        fontSize = 12.sp,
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
    val color = Pj.c(0xFFF3E8F0)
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
    else -> "谨慎"
}

private fun safetyColor(level: String): Color = when (level) {
    "safe" -> Pj.c(0xFF52C41A)
    "unsafe" -> Pj.c(0xFFFF4D4F)
    "limit" -> Pj.c(0xFFFF9800)
    else -> Pj.c(0xFFFAAD14)
}

private fun miniIcon(level: String): String = when (level) {
    "safe" -> "●"
    "unsafe" -> "✕"
    "limit" -> "◑"
    else -> "◐"
}

/** FoodSafetyCard.vue 的 `.bg-<level>`：135° 双色渐变。 */
private fun verdictGradient(level: String): List<Color> = when (level) {
    "safe" -> listOf(Pj.c(0xFFF6FFED), Pj.c(0xFFD9F7BE))
    "unsafe" -> listOf(Pj.c(0xFFFFF2F0), Pj.c(0xFFFFCCC7))
    "limit" -> listOf(Pj.c(0xFFFFF7E6), Pj.c(0xFFFFE7BA))
    else -> listOf(Pj.c(0xFFFFFBE6), Pj.c(0xFFFFF1B8))
}

@Composable
private fun SafetyTab(app: AppContainer) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var cats by remember { mutableStateOf<List<FoodCat>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    var active by remember { mutableStateOf("") }
    var keyword by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<FoodItem>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var searchDone by remember { mutableStateOf(false) }

    LaunchedEffect(reload) {
        if (cats.isEmpty()) {
            runCatching { File(ctx.filesDir, "diet_safety.json").readText() }.onSuccess { raw ->
                cats = runCatching { parseCats(JSONArray(raw)) }.getOrDefault(emptyList())
            }
        }
        loading = cats.isEmpty()
        failed = false
        runCatching { withContext(Dispatchers.IO) { app.api.dietFoodSafety() } }
            .onSuccess { arr ->
                cats = parseCats(arr)
                if (cats.isNotEmpty()) {
                    if (active.isBlank()) active = cats.first().name
                    runCatching { File(ctx.filesDir, "diet_safety.json").writeText(arr.toString()) }
                }
            }
            .onFailure { failed = true }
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

    val currentStage = stageKeyOfWeek(app.repo.gestation().weeks).let { if (it == "postpartum") "nursing" else it }
    val activeCat = cats.firstOrNull { it.name == active }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
    ) {
        item {
            OutlinedTextField(
                value = keyword,
                onValueChange = { keyword = it; if (it.isEmpty()) { results = emptyList(); searchDone = false } },
                modifier = Modifier.fillMaxWidth(),
                placeholder = {
                    Text(
                        "搜索 1000+ 种食物（如：螃蟹、咖啡、山楂）",
                        fontSize = 13.sp,
                        maxLines = 1,
                    )
                },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null, tint = DietColors.TextHint) },
                trailingIcon = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (keyword.isNotEmpty()) {
                            Text(
                                "搜索",
                                fontSize = 12.5.sp,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier
                                    .clickable { doSearch() }
                                    .padding(horizontal = 6.dp, vertical = 4.dp),
                            )
                            IconButton(onClick = { keyword = ""; results = emptyList(); searchDone = false }, modifier = Modifier.size(32.dp)) {
                                Icon(Icons.Outlined.Close, contentDescription = "清空", tint = DietColors.TextHint, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(10.dp),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { doSearch() }),
            )
        }

        item {
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                modifier = Modifier.fillMaxWidth().padding(vertical = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                cats.forEach { cat ->
                    val on = cat.name == active
                    Text(
                        "${cat.icon} ${cat.name}",
                        fontSize = 12.sp,
                        color = if (on) Color.White else DietColors.TextSecondary,
                        modifier = Modifier
                            .background(if (on) DietColors.Cyan else Pj.c(0xFFF8FAFC), RoundedCornerShape(20.dp))
                            .border(1.dp, if (on) DietColors.Cyan else DietColors.Line, RoundedCornerShape(20.dp))
                            .clickable {
                                active = cat.name
                                results = emptyList()
                                keyword = ""
                                searchDone = false
                            }
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                    )
                }
            }
        }

        if (loading) {
            item {
                Column(Modifier.fillMaxWidth().padding(vertical = 50.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(Modifier.size(26.dp), strokeWidth = 3.dp)
                    Text("食物安全数据加载中...", fontSize = 14.sp, color = DietColors.TextHint, modifier = Modifier.padding(top = 12.dp))
                }
            }
        } else if (failed && cats.isEmpty()) {
            item {
                Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("食物安全数据加载失败", fontSize = 14.sp, color = DietColors.TextHint)
                    TextButton(onClick = { reload++ }) { Text("重试") }
                }
            }
        } else if (searching) {
            item { Text("搜索中…", fontSize = 14.sp, color = DietColors.TextHint, modifier = Modifier.padding(vertical = 20.dp)) }
        } else if (results.isNotEmpty()) {
            item {
                Text("搜索结果", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DietColors.TextMain, modifier = Modifier.padding(bottom = 12.dp))
            }
            items(results) { item -> FoodSafetyCard(item, currentStage) }
        } else if (activeCat != null) {
            item {
                Text(
                    "${activeCat.icon} ${activeCat.name}",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = DietColors.TextMain,
                    modifier = Modifier.padding(bottom = 12.dp),
                )
            }
            items(activeCat.items) { item -> FoodSafetyCard(item, currentStage) }
        } else {
            item {
                Text(
                    if (searchDone) "没有找到匹配的食物" else "请选择分类或搜索食物",
                    fontSize = 14.sp,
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
    val stageLabel = FOOD_STAGES.first { it.key == currentStage }.label

    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 10.dp)
            .shadow(2.dp, RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp)),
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
                        Text(item.name, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = DietColors.TextMain)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            "$stageLabel: ${safetyText(level)}",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = accent,
                            modifier = Modifier
                                .background(accent.copy(alpha = 0.10f), RoundedCornerShape(8.dp))
                                .padding(horizontal = 8.dp, vertical = 2.dp),
                        )
                        Spacer(Modifier.weight(1f))
                        Text(if (expanded) "▲" else "▼", fontSize = 10.sp, color = DietColors.TextHint)
                    }
                    if (!item.category.isNullOrBlank() || item.aliases.isNotEmpty()) {
                        Text(
                            listOfNotNull(
                                item.category?.takeIf { it.isNotBlank() },
                                item.aliases.takeIf { it.isNotEmpty() }?.joinToString("、", prefix = "别名："),
                            ).joinToString(" · "),
                            fontSize = 11.sp,
                            color = DietColors.TextHint,
                            maxLines = 1,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                    }
                    // 手机端网页把「其他阶段」放到第二行、左对齐
                    Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        others.forEach { s ->
                            val lv = item.safety[s.key] ?: "caution"
                            Text(
                                s.short + miniIcon(lv),
                                fontSize = 10.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = safetyColor(lv),
                                modifier = Modifier
                                    .background(safetyColor(lv).copy(alpha = 0.10f), RoundedCornerShape(4.dp))
                                    .padding(horizontal = 5.dp, vertical = 1.dp),
                            )
                        }
                    }
                }

                if (expanded) {
                    Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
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
                                    "unsafe" -> "🚫"
                                    "limit" -> "🔶"
                                    else -> "⚠️"
                                },
                                fontSize = 26.sp,
                            )
                            Spacer(Modifier.width(10.dp))
                            Column {
                                Text("${stageLabel}结论", fontSize = 13.sp, color = DietColors.TextSecondary)
                                Text(
                                    when (level) {
                                        "safe" -> "✅ 可以放心食用"
                                        "caution" -> "⚠️ 可以适量食用，注意控制量"
                                        "unsafe" -> "❌ 建议避免食用"
                                        "limit" -> "🔶 偶尔少量可以，不宜多吃"
                                        else -> "⚠️ 请咨询医生"
                                    },
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = Pj.c(0xFF1E293B),
                                )
                            }
                        }
                        Spacer(Modifier.height(14.dp))

                        // 五个阶段（手机端单列）
                        FOOD_STAGES.forEach { s ->
                            val lv = item.safety[s.key] ?: "caution"
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 4.dp)
                                    .background(
                                        if (s.key == currentStage) MaterialTheme.colorScheme.surface else DietColors.BgSoft,
                                        RoundedCornerShape(8.dp),
                                    )
                                    .border(
                                        1.dp,
                                        if (s.key == currentStage) MaterialTheme.colorScheme.primary else Color.Transparent,
                                        RoundedCornerShape(8.dp),
                                    )
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(s.label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pj.c(0xFF334155))
                                    Spacer(Modifier.weight(1f))
                                    Text(
                                        safetyText(lv),
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = safetyColor(lv),
                                        modifier = Modifier
                                            .background(safetyColor(lv).copy(alpha = 0.10f), RoundedCornerShape(6.dp))
                                            .padding(horizontal = 7.dp, vertical = 1.dp),
                                    )
                                }
                                Text(
                                    stageAdvice(item.name, s.key, lv),
                                    fontSize = 11.sp,
                                    color = DietColors.TextSecondary,
                                    lineHeight = 17.sp,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                            }
                        }

                        if (item.note.isNotBlank()) {
                            Text("备注", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF475569), modifier = Modifier.padding(top = 12.dp))
                            Text(
                                item.note,
                                fontSize = 13.sp,
                                color = DietColors.TextSecondary,
                                lineHeight = 21.sp,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(top = 4.dp)
                                    .background(DietColors.BgSoft, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }

                        val tips = eatingTips(item.name, level)
                        if (tips.isNotEmpty()) {
                            // 网页 detail-tips：浅蓝底 + 左侧 3px #4FC3F7 色条
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(top = 12.dp)
                                    .height(IntrinsicSize.Min)
                                    .background(Pj.c(0xFFEFF6FF), RoundedCornerShape(8.dp)),
                            ) {
                                Box(Modifier.width(3.dp).fillMaxHeight().background(Pj.c(0xFF4FC3F7)))
                                Column(Modifier.padding(start = 9.dp, end = 12.dp, top = 10.dp, bottom = 10.dp)) {
                                    Text("食用建议", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Pj.c(0xFF0369A1))
                                    tips.forEach { t ->
                                        Text("• $t", fontSize = 12.sp, color = Pj.c(0xFF475569), lineHeight = 19.sp, modifier = Modifier.padding(top = 4.dp))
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


/** 与 FoodSafetyCard.vue 的 stageAdvice 文案逐字一致。 */
private fun stageAdvice(name: String, stage: String, level: String): String {
    if (level == "safe") {
        return when (stage) {
            "preparing" -> "${name}营养丰富，备孕期间可正常食用。"
            "early" -> "孕早期${name}是很好的营养来源，有助于补充叶酸和维生素。"
            "mid" -> "孕中期${name}能提供优质营养，建议每周食用2-3次。"
            "late" -> "孕晚期${name}有助于胎儿发育和母体健康，可放心食用。"
            "nursing" -> "哺乳期${name}富含营养，对产后恢复和母乳质量都有帮助。"
            else -> "${name}此阶段可以正常食用。"
        }
    }
    if (level == "caution") {
        return when (stage) {
            "preparing" -> "备孕期间${name}可少量食用，不必完全避免。"
            "early" -> "孕早期建议减少${name}的摄入量，或选择替代食物。"
            "mid" -> "孕中期${name}可以吃，但注意不要过量，每周1-2次为宜。"
            "late" -> "孕晚期${name}要控制摄入量，避免影响分娩。"
            "nursing" -> "哺乳期${name}基本无碍，但要注意观察宝宝反应。"
            else -> "${name}此阶段需谨慎，建议咨询医生后决定。"
        }
    }
    if (level == "unsafe") {
        return when (stage) {
            "preparing" -> "备孕期间尽量避免${name}，选择更安全的替代品。"
            "early" -> "⛔ 孕早期${name}可能影响胚胎发育，强烈建议避免！"
            "mid" -> "孕中期${name}风险较高，建议用其他食物替代。"
            "late" -> "孕晚期${name}可能引发宫缩或其他问题，请勿食用。"
            "nursing" -> "哺乳期${name}可能通过母乳影响宝宝，建议暂停食用。"
            else -> "${name}此阶段不建议食用，请遵医嘱。"
        }
    }
    return when (stage) {
        "preparing" -> "备孕期间${name}偶尔少量即可，不要经常吃。"
        "early" -> "孕早期${name}每月不超过1-2次，每次少量。"
        "mid" -> "孕中期${name}每周最多1次，注意分量控制。"
        "late" -> "孕晚期尽量不吃${name}，如需食用务必极少。"
        "nursing" -> "哺乳期${name}应严格限制摄入量。"
        else -> "${name}此阶段需要限制摄入量。"
    }
}

private fun eatingTips(name: String, level: String): List<String> = when (level) {
    "caution" -> listOf(
        "每次食用${name}控制在合理份量内",
        "如有不适（腹痛、过敏等）立即停止",
        "优先选择新鲜、卫生的${name}",
        "烹饪时充分加热，避免生食",
    )
    "unsafe" -> listOf(
        "当前阶段请完全避免${name}",
        "可以用以下替代：根据个人情况选择同类安全食材",
        "如果误食无需过度紧张，观察身体反应",
        "有疑问请及时咨询产科医生",
    )
    "limit" -> listOf(
        "${name}虽好但不可贪多",
        "控制频率：每两周最多一次",
        "搭配其他均衡饮食一起食用",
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
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
    ) {
        item { StageBanner(stageKey) }
        itemsIndexed(guide.pregnancy) { i, s ->
            AccordionSection(
                s = s,
                expanded = openIdx == i,
                onToggle = { openIdx = if (openIdx == i) -1 else i },
                accent = MaterialTheme.colorScheme.primary,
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
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
    ) {
        itemsIndexed(guide.baby) { i, s ->
            val isBoost = s.title.contains("催奶")
            AccordionSection(
                s = s,
                expanded = openIdx == i,
                onToggle = { openIdx = if (openIdx == i) -1 else i },
                accent = Pj.c(0xFF22D3EE),
                boost = if (isBoost) guide.boost else null,
            )
        }
    }
}

@Composable
private fun AccordionSection(
    s: GSectionBlock,
    expanded: Boolean,
    onToggle: () -> Unit,
    accent: Color,
    boost: GBoost? = null,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
            .border(1.dp, Pj.c(0xFFF1F1F1), RoundedCornerShape(12.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                .padding(horizontal = 14.dp, vertical = 13.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                s.title,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.Bold,
                color = Pj.c(0xFF334155),
                modifier = Modifier.weight(1f),
            )
            Text(if (expanded) "▲" else "▼", fontSize = 11.sp, color = DietColors.TextHint)
        }
        if (expanded) {
            Column(Modifier.padding(horizontal = 14.dp, vertical = 4.dp)) {
                if (boost != null) BoostBlock(boost) else GuideBlocks(s.blocks)
                Spacer(Modifier.height(12.dp))
            }
        }
    }
}

/** 催奶食谱大全：5 个分类 chip + 当前分类的卡片（对齐网页的 n-radio-group）。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoostBlock(boost: GBoost) {
    var key by remember { mutableStateOf(boost.cats.firstOrNull()?.key ?: "") }
    Column(Modifier.fillMaxWidth()) {
        FlowRow(
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            boost.cats.forEach { c ->
                val on = c.key == key
                Text(
                    c.label,
                    fontSize = 12.sp,
                    fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (on) Color.White else DietColors.TextSecondary,
                    modifier = Modifier
                        .background(if (on) MaterialTheme.colorScheme.primary else DietColors.BgSoft, RoundedCornerShape(6.dp))
                        .border(1.dp, if (on) MaterialTheme.colorScheme.primary else DietColors.Line, RoundedCornerShape(6.dp))
                        .clickable { key = c.key }
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                )
            }
        }
        boost.cats.firstOrNull { it.key == key }?.let { c ->
            GuideBlocks(c.blocks)
        }
    }
}

private fun stageIndexOf(title: String): String? = when {
    title.startsWith("备孕期") -> "preconception"
    title.startsWith("孕早期") -> "early"
    title.startsWith("孕中期") -> "mid"
    title.startsWith("孕晚期") -> "late"
    title.startsWith("月子餐") -> "postpartum"
    else -> null
}
