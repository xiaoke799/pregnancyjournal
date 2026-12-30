package com.xiaoke799.pregnancyjournal.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * 亮色一侧沿用第 1 轮就对好的网页端主色；深色一侧按 `frontend/src/styles/variables.css`
 * 的 `html.dark` 取值（`--bg-color #0f0d1a`、`--bg-card #1a1730`、`--text-color #ece9f3`）。
 *
 * 深色下的 primary 取 #c9567e 而不是网页 `--primary-color` 的 #f0a6c8：App 里按钮上的字
 * 大量是硬编码 `Color.White`（网页端由 Naive 自动换成深色字），#f0a6c8 + 白字只有 2.2:1。
 *
 * 第 114 轮：亮色 primary 从 #E06A78 改成网页真值 #C44680。之前这个值没跟 `variables.css`
 * 对过，导致「用 MaterialTheme 主色画的按钮/标题」是偏珊瑚的粉、「用 Pj.c(0xC44680) 画的部分」
 * 是玫红，同一屏里能看到两种品牌色（日记页写日记按钮 vs 空态按钮最明显）。白字对比 4.9:1 达标。
 */
private val LightColors = lightColorScheme(
    primary = Color(0xFFC44680),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFE3E6),
    onPrimaryContainer = Color(0xFF3E0A11),
    secondary = Color(0xFF8C6A8E),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFF3E2F5),
    onSecondaryContainer = Color(0xFF2C1430),
    tertiary = Color(0xFF7C8B5E),
    // 网页端：`--bg-color:#fdfaf7`（页面底）与 `--bg-card:#ffffff`（卡片、底栏）是两个色。
    // 之前这里两个都写成 #FFFBF8，结果所有页面的「白卡」跟底色一模一样，只剩 1px 边框能看出轮廓
    // （孕周详情这轮用像素探针量出来的：卡片内和卡片外都是 255,251,248）。
    background = Color(0xFFFDFAF7),
    onBackground = Color(0xFF241A18),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF241A18),
    surfaceVariant = Color(0xFFF4E9E6),
    onSurfaceVariant = Color(0xFF54433F),
    outline = Color(0xFFB9A6A1),
    error = Color(0xFFB3261E),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFC9567E),
    onPrimary = Color(0xFFFFF1F5),
    primaryContainer = Color(0xFF4A2230),
    onPrimaryContainer = Color(0xFFFFDADD),
    secondary = Color(0xFFD8B6DA),
    onSecondary = Color(0xFF2C1430),
    secondaryContainer = Color(0xFF3C2A44),
    onSecondaryContainer = Color(0xFFF3E2F5),
    tertiary = Color(0xFFB7C79A),
    background = Color(0xFF0F0D1A),
    onBackground = Color(0xFFECE9F3),
    surface = Color(0xFF1A1730),
    onSurface = Color(0xFFECE9F3),
    surfaceVariant = Color(0xFF262038),
    onSurfaceVariant = Color(0xFFB6AFC7),
    outline = Color(0xFF3A3354),
    error = Color(0xFFF2A0A0),
)

@Composable
fun PjTheme(content: @Composable () -> Unit) {
    // isSystemInDarkTheme() 只能在组合里读：把系统偏好写回 Pj，再由 Pj.mode（浅色/深色/跟随系统）决定
    Pj.systemDark = isSystemInDarkTheme()
    val dark = Pj.dark
    MaterialTheme(
        colorScheme = if (dark) DarkColors else LightColors,
        typography = Typography(),
        content = content,
    )
}
