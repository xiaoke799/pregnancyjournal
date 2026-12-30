package com.xiaoke799.pregnancyjournal.ui.theme

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color

/**
 * 深色主题的调色板层（第 47 轮新增，对齐网页端 `stores/app.ts` + `styles/variables.css` 的 `html.dark`）。
 *
 * 【为什么不是「把每个硬编码色改成设计令牌」】
 * 网页端每个颜色都走 CSS 变量（`--bg-card` / `--text-color` …），换主题就是换一套变量值；
 * 而 App 从第 1 轮起就把网页端的取值**直接写进 Kotlin 字面量**（`Color(0xFFF8FAFC)` 这种，
 * 全工程 500 多处）。要一次性改成 40 多个语义令牌，等于 500 多行逐行判断「这个灰是卡片底
 * 还是分隔线」，改错的代价比不接深色更大。
 *
 * 所以这里选**换算层**：原来的字面量不动，只在外面套一层 [Pj.c]，
 * 亮色原样返回（零视觉回归），深色按两级规则换算：
 *   ① [DARK_OVERRIDE]：出现频次最高、语义最明确的那批颜色（网页端 `html.dark` 里有对应变量）
 *      **逐条给死值**，深色观感与网页端一致；
 *   ② 其余颜色按「亮度锚点 + 饱和度衰减」算法折算，至少不会被反色成刺眼的亮斑。
 *
 * 【为什么会自动重组】
 * [dark] 读的是 [mutableStateOf] 托管的状态，`Pj.c` 在组合期被调用时天然订阅它，
 * 所以切主题时所有读过颜色的 Composable 都会重组，不需要重启 Activity。
 * 唯一的例外是 `remember { }` 里缓存下来的颜色 —— 那种地方本来就该按 key 重建。
 */
enum class PjThemeMode(val key: String, val label: String) {
    LIGHT("light", "浅色"),
    DARK("dark", "深色"),
    SYSTEM("system", "跟随系统");

    companion object {
        fun from(key: String?): PjThemeMode = entries.firstOrNull { it.key == key } ?: SYSTEM
    }
}

object Pj {

    /** 用户选择（与网页端 `pj-theme-mode` 同一个三档口径） */
    var mode: PjThemeMode by mutableStateOf(PjThemeMode.SYSTEM)

    /** 系统深色偏好。`isSystemInDarkTheme()` 只能在组合里读，由 [PjTheme] 每次组合时写回来 */
    var systemDark: Boolean by mutableStateOf(false)

    /** 实际是否深色：选「跟随系统」时看系统 */
    val dark: Boolean
        get() = when (mode) {
            PjThemeMode.LIGHT -> false
            PjThemeMode.DARK -> true
            PjThemeMode.SYSTEM -> systemDark
        }

    /**
     * 颜色换算：亮色原样返回，深色按 [DARK_OVERRIDE] / 亮度锚点折算。
     * 入参与 `Color(0xAARRGGBB)` 一致，alpha 保留（半透明遮罩、边框不会被算成实色）。
     */
    fun c(raw: Long): Color {
        if (!dark) return Color(raw)
        val alpha = ((raw ushr 24) and 0xFF).toInt()
        val rgb = (raw and 0xFFFFFFL).toInt()
        val mapped = DARK_OVERRIDE[rgb] ?: adapt(rgb)
        return Color((alpha.toLong() shl 24) or mapped.toLong())
    }

    /** `Color(0xFF...)` 写字面量时是 Long，但这几个页面把色值存成了 `const val X = 0xFF...toInt()`（负数），
     *  Int 直接转 Long 会带符号扩展，所以单独给一个 Int 重载（按 32 位无符号解释）。 */
    fun c(raw: Int): Color = c(raw.toLong() and 0xFFFFFFFFL)

    /**
     * 「离线提示条」的文字色（第 144 轮）。
     *
     * 这条横幅是 App 独有（网页端没有离线态），底是固定淡粉 `#FFF5F7`：
     * 亮色下就是它自己，深色下被 [c] 折算成 `#2A1E2D`（L≈0.017）。
     * 原先两档都用 `MaterialTheme.colorScheme.primary` 压上去，实拍 + 取样算出来只有
     * **亮 4.32:1 / 深 4.03:1**（12sp 小字要 4.5:1 才够 AA），深色下尤其发闷。
     * 这里各给一档更实/更亮的粉：亮 `#B23C72`（5.2:1）、深 `#F0A6C8`（8.2:1）。
     */
    val bannerInk: Color
        get() = if (dark) Color(0xFFF0A6C8) else Color(0xFFB23C72)

    // ─────────────────────────── 换算算法 ───────────────────────────

    /**
     * 亮度锚点（亮色 L → 深色 L）。这些点不是拍脑袋，是从 `variables.css` 的 `html.dark`
     * 反推的：`#fdfaf7`→`#0f0d1a`、`#ffffff`→`#1a1730`、`#efe7ef`→`#2c2640`、
     * `#1f1730`→`#ece9f3`、`#5c5275`→`#b6afc7`、`#b7b0c4`→`#5e5874`。
     * 单调递减保证「浅的更暗、深的更亮」，不会出现两个不同底色折算成同一个值。
     */
    private val LIGHT_ANCHORS = floatArrayOf(0f, 0.2f, 0.4f, 0.55f, 0.7f, 0.85f, 0.95f, 1f)
    // 0.85 那一档压到 0.155 是关键：淡奶油底（#FEF3C7 L≈0.89）整卡渐变时，
    // 若按 0.30 折算会变成一块发亮的中棕色，压在上面的深字反而读不出来。
    private val DARK_ANCHORS = floatArrayOf(0.96f, 0.88f, 0.66f, 0.58f, 0.46f, 0.155f, 0.125f, 0.105f)

    private fun darkLightness(l: Float): Float {
        if (l <= LIGHT_ANCHORS.first()) return DARK_ANCHORS.first()
        if (l >= LIGHT_ANCHORS.last()) return DARK_ANCHORS.last()
        for (i in 1 until LIGHT_ANCHORS.size) {
            if (l <= LIGHT_ANCHORS[i]) {
                val span = LIGHT_ANCHORS[i] - LIGHT_ANCHORS[i - 1]
                val t = (l - LIGHT_ANCHORS[i - 1]) / span
                return DARK_ANCHORS[i - 1] + t * (DARK_ANCHORS[i] - DARK_ANCHORS[i - 1])
            }
        }
        return DARK_ANCHORS.last()
    }

    /**
     * 饱和度衰减：接近白的淡色（`#F1FAF4` 这种 tint 底）在深色里必须**降饱和**，
     * 否则同样的 86% 饱和度压到 L≈0.14 会变成刺眼的深红/深绿；
     * 中段颜色轻微降饱和；深色（文字色）保持原样。
     */
    private fun darkSaturation(s: Float, l: Float): Float = when {
        l > 0.86f -> s * 0.32f
        l > 0.5f -> s * 0.85f
        else -> s
    }

    private fun adapt(rgb: Int): Int {
        val r = (rgb ushr 16) and 0xFF
        val g = (rgb ushr 8) and 0xFF
        val b = rgb and 0xFF
        val l = lightness(r, g, b)
        return hslToRgb(hue(r, g, b), darkSaturation(saturation(r, g, b), l), darkLightness(l))
    }

    private fun lightness(r: Int, g: Int, b: Int): Float =
        (maxOf(r, g, b) / 255f + minOf(r, g, b) / 255f) / 2f

    private fun saturation(r: Int, g: Int, b: Int): Float {
        val max = maxOf(r, g, b) / 255f
        val min = minOf(r, g, b) / 255f
        if (max == min) return 0f
        val l = (max + min) / 2f
        val d = max - min
        return if (l > 0.5f) d / (2f - max - min) else d / (max + min)
    }

    private fun hue(r: Int, g: Int, b: Int): Float {
        val rf = r / 255f
        val gf = g / 255f
        val bf = b / 255f
        val max = maxOf(rf, gf, bf)
        val d = max - minOf(rf, gf, bf)
        if (d == 0f) return 0f
        return when (max) {
            rf -> (((gf - bf) / d + (if (gf < bf) 6f else 0f)) / 6f)
            gf -> (((bf - rf) / d + 2f) / 6f)
            else -> (((rf - gf) / d + 4f) / 6f)
        }
    }

    private fun hslToRgb(h: Float, s: Float, l: Float): Int {
        if (s <= 0f) {
            val v = (l * 255f).toInt().coerceIn(0, 255)
            return (v shl 16) or (v shl 8) or v
        }
        val q = if (l < 0.5f) l * (1f + s) else l + s - l * s
        val p = 2f * l - q
        val r = (hueToChannel(p, q, h + 1f / 3f) * 255f).toInt().coerceIn(0, 255)
        val g = (hueToChannel(p, q, h) * 255f).toInt().coerceIn(0, 255)
        val b = (hueToChannel(p, q, h - 1f / 3f) * 255f).toInt().coerceIn(0, 255)
        return (r shl 16) or (g shl 8) or b
    }

    private fun hueToChannel(p: Float, q: Float, t: Float): Float {
        var tt = t
        if (tt < 0f) tt += 1f
        if (tt > 1f) tt -= 1f
        return when {
            tt < 1f / 6f -> p + (q - p) * 6f * tt
            tt < 1f / 2f -> q
            tt < 2f / 3f -> p + (q - p) * (2f / 3f - tt) * 6f
            else -> p
        }
    }

    // ─────────────────────────── 死值表 ───────────────────────────
    // 只收「出现频次高 + 语义明确 + 网页端 html.dark 里有对应变量」的颜色。
    // 没收进来的冷门色走上面的算法，保证不会漏（也不会亮到刺眼）。

    private val DARK_OVERRIDE: Map<Int, Int> = buildMap {
        // 卡片 / 底 / 分隔（网页 --bg-card #1a1730 / --bg-color-2 #161324 / --border-color #2c2640）
        put(0xFFFFFF, 0x1A1730)
        put(0xFFFBF8, 0x151221)
        // 第 118 轮补：网页 `--bg-color` 本身就是 #FDFAF7 → 深色 #0F0D1A（variables.css 的 html.dark）。
        // adapt() 对「近白带暖调」会折成 ~#221C17 的暖褐（亮度 0.113 vs 令牌 0.076），月子页的分段按钮 /
        // 输入框底（.pp-seg-btn / .pp-input 用 var(--bg-color)）、饮食页分类 chip 于是在深色下发土。
        put(0xFDFAF7, 0x0F0D1A)
        // 第 113 轮补：设置页「当前预产期」块与所有输入框底用的是网页 `--bg-color-2 / --bg-elev`
        put(0xF6F1EE, 0x161324)
        put(0xFFFAFD, 0x221D3B)
        // 分隔线 / 输入框描边（网页 --border-color #efe7ef → #2c2640）
        put(0xEFE7EF, 0x2C2640)
        // 第 119 轮补：网页 --border-color-soft #f6f0f6 → 深色 #211c36（宫缩判读卡等「柔和描边」用它）
        put(0xF6F0F6, 0x211C36)
        put(0xF8FAFC, 0x201B35)
        put(0xFCFCFD, 0x1D1930)
        put(0xFAFAFA, 0x1C1830)
        put(0xF4F6FA, 0x231E38)
        put(0xF1F5F9, 0x251F3B)
        put(0xF4F4F5, 0x262033)
        put(0xF5F5F5, 0x262033)
        put(0xF1F1F1, 0x242030)
        put(0xF0F0F0, 0x242030)
        put(0xEEEEEE, 0x262033)
        put(0xE9E9EB, 0x2A2540)
        put(0xE0E0E0, 0x302A46)
        put(0xD9D9D9, 0x2C2640)
        put(0xE2E8F0, 0x2C2640)
        put(0xE1D5E3, 0x3A3354)
        put(0xCBD5E1, 0x3A3354)
        put(0xF1EBF2, 0x251F3A)
        put(0xCFE6F4, 0x233046)
        put(0xBAE0FF, 0x2A3A54)
        put(0xBFDBFE, 0x2A3A54)
        put(0xDBEAFE, 0x263048)
        put(0xB7EB8F, 0x2C4630)
        put(0xD9F7BE, 0x2C4630)
        put(0xBBF7D0, 0x2A4433)
        put(0xFECACA, 0x4A2A2E)
        put(0xFEE2E2, 0x3A2428)
        put(0xFDE2E2, 0x3A2428)
        put(0xFEF3C7, 0x3A2E1C)

        // 文字（网页 --text-color #ece9f3 / --text-secondary #b6afc7 / --text-hint #8a83a0）
        put(0x1E293B, 0xECE9F3)
        put(0x1F2937, 0xECE9F3)
        put(0x1F1730, 0xECE9F3)
        put(0x241A18, 0xECE9F3)
        put(0x334155, 0xDCD7EA)
        put(0x333333, 0xE4E0EE)
        put(0x2E2A31, 0xE4E0EE)
        put(0x475569, 0xCCC6DE)
        put(0x64748B, 0xA9A2BE)
        put(0x5C5275, 0xB6AFC7)
        put(0x6B6480, 0x8A83A0)
        // 第 122 轮补：网页 `--info-ink`（冲突页「手机」那一列的值）浅色 #17709b → 深色 #9ad4ef。
        // 不写死的话 adapt() 只抬亮度、保色相，深蓝在 #1A1730 底上看着发暗，颜色还会被拽向品红。
        put(0x17709B, 0x9AD4EF)
        put(0x666666, 0xB4AEC4)
        put(0x888888, 0xA29CB4)
        put(0x909399, 0x9C96AE)
        put(0x999999, 0x8F89A3)
        put(0x94A3B8, 0x8A83A0)
        put(0xB7B0C4, 0x5E5874)

        // 品牌粉：#c44680 在 App 里既当文字/图标色、也当按钮底（按钮上是硬编码的白字），
        // 深色下取中等亮度（白字 5.4:1、压在 #1a1730 上 3.2:1），不像网页 --primary-color 那样提到
        // #f0a6c8（那样白字只有 2.2:1，网页端是靠 Naive 自动换深色字，App 换不了）。
        // 第 61 轮：深色下品牌粉统一成「两个值」——
        //   主色 #C9567E（按钮底 / 主图标 / 主文字；白字 5.4:1、压 #1a1730 3.2:1）
        //   浅色 #E58AAE（渐变浅端 / 小标签 / 需要更亮的点缀）
        // 亮色一侧不动（那边是网页端原值）。统一前 #E8A0BF / #F8A4C8 / #F06292 / #E879A0 / #FF9EC0
        // 各自被算法折成 5 个不同的粉，压在深色卡片上像 5 个品牌。
        put(0xC44680, 0xC9567E)
        put(0xA83468, 0xB04E74)
        put(0x862952, 0x9A4363)
        put(0x9D174D, 0xE58AAE)
        put(0xE879A0, 0xE58AAE)
        put(0xFF9EC0, 0xE58AAE)
        // 渐变停点：亮色是「浅粉→玫红」的主视觉，深色照搬会把整卡压成一块发亮的淡粉、
        // 白字读不出来（实拍清单页 2/64 就是这么糊的）。深色改成同一支玫红的暗调三段。
        put(0xFFB6CF, 0xC9567E)
        put(0xF48CB0, 0xB04E74)
        put(0xE8A0BF, 0xE58AAE)
        put(0xF8A4C8, 0xE58AAE)
        put(0xF06292, 0xC9567E)
        put(0xE06A78, 0xC9567E)
        put(0x7C3AED, 0xC4B5FD)
        put(0x4F46E5, 0xA5B4FC)
        put(0xFFE1EE, 0x2E2030)

        // tint 底（网页 --bg-tint-*：#2a1e2d / #1c2238 / #1c2b27 / #2a241a / #2b1c20）
        put(0xFFF5FA, 0x2A1E2D)
        put(0xFFF0F7, 0x2A1E2D)
        put(0xFFF5F7, 0x2A1E2D)
        put(0xFFEAF2, 0x2A1E2D)
        put(0xFDF1F5, 0x2A1E2D)
        put(0xFDE7ED, 0x2C1E26)
        put(0xF3E8F0, 0x2A2033)
        put(0xF4F8FF, 0x1C2238)
        put(0xEFF6FF, 0x1C2238)
        put(0xE8F3FF, 0x1C2238)
        put(0xE8F4FF, 0x1C2238)
        put(0xF0F9FF, 0x1C2238)
        put(0xE8F2FB, 0x1B2436)
        put(0xE8F5FC, 0x1B2436)
        put(0xF1FAF4, 0x1C2B27)
        put(0xEBF7ED, 0x1C2B27)
        put(0xF0FDF4, 0x1B2A24)
        put(0xEEFAF3, 0x1B2A24)
        put(0xE8F7EE, 0x1B2A24)
        put(0xF6FFED, 0x1E2E26)
        put(0xF0F9EB, 0x1E2E26)
        put(0xFFF9EC, 0x2A241A)
        put(0xFFFBEB, 0x2A241A)
        put(0xFFF7E6, 0x2A241A)
        put(0xFFF3E0, 0x2A241A)
        put(0xFFF5E8, 0x2A241A)
        put(0xFDF2F2, 0x2B1C20)
        put(0xFEF2F2, 0x2B1C20)
        put(0xFEF0F0, 0x2B1C20)
        put(0xFFF2F0, 0x2B1C20)
        put(0xFEF3F0, 0x2B1C20)
        put(0xF0EBFB, 0x241E3A)
        put(0xF2F0FD, 0x241E3A)
        put(0xF3E8FF, 0x2A2038)
        put(0xECE7FF, 0x282346)
        put(0xF5E8FF, 0x2A2038)

        // 语义 ink（网页 html.dark 的 --*-ink）
        put(0x17709B, 0x9AD4EF)
        put(0x0277BD, 0x9AD4EF)
        put(0x1E6FB8, 0x9AD4EF)
        put(0x0369A1, 0x9AD4EF)
        put(0x3F7F42, 0x93D49B)
        put(0x166534, 0x93D49B)
        put(0x1B8A4B, 0xA6D97F)
        put(0x529B2E, 0xA6D97F)
        put(0x389E0D, 0xA6D97F)
        put(0x2F7A54, 0x8ADCC6)
        put(0x0D9488, 0x8ADCC6)
        put(0x7D4F0D, 0xF2CD7A)
        put(0xB45309, 0xF0B071)
        put(0xB26B00, 0xF0B071)
        put(0x854D0E, 0xF2CD7A)
        put(0xD46B08, 0xF0B071)
        put(0x9A3412, 0xF2B27A)
        put(0xB32D2D, 0xF2A0A0)
        put(0x991B1B, 0xF0A0A0)
        put(0xC45656, 0xF0A0A0)
        put(0xC62828, 0xE88080)
        put(0xC0392B, 0xDE7C74)
        put(0xE53E3E, 0xEE8282)

        // 语义填充色（#4EA750 绿 / #E64646 红 / #EF4444 / #F59E0B …）**故意不进死值表**：
        // 它们是按钮底、色点、渐变停点，本身就压在白字下面；提亮会让深色下一整块发亮、白字更难读。
        // 交给亮度锚点做「差不多原色、略压深」的折算即可（实测 #4FB6E8 → #3A9ED6、#EF4444 → #E24949）。
    }
}
