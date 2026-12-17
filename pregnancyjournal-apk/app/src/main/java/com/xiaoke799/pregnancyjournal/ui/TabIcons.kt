package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/**
 * 底栏 8 个 tab 的图标，**直接照抄网页端 `layouts/MainLayout.vue` 的 `navItems.paths`**。
 *
 * 网页那套是线性矢量：`fill:none + stroke:currentColor + stroke-width:2 + round 端点/拐角`，
 * App 之前用的是 Material 的实心描边图标（`Icons.Outlined.*`），形状与网页差得最多的是「记录」——
 * 网页是「剪贴板 + 两条横线」，Material 那只是「纸 + 笔」。这里改成按 pathData 原生构建，
 * 8 个 tab 全部与网页同一份路径，以后再改图标只改这张表。
 *
 * 颜色交给 `Icon(tint = ...)` 覆盖（Icon 会用 ColorFilter 整块染色），所以这里统一写黑色描边。
 */
private fun tabIcon(name: String, vararg pathData: String): ImageVector =
    ImageVector.Builder(
        name = name,
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        pathData.forEach { d ->
            addPath(
                pathData = PathParser().parsePathString(d).toNodes(),
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
    }.build()

val TabIconHome: ImageVector by lazy {
    tabIcon(
        "tab_home",
        "M3 9.5L12 3l9 6.5V19a2 2 0 0 1-2 2h-4v-6h-6v6H5a2 2 0 0 1-2-2z",
    )
}

/** 「记录」：剪贴板本体 + 顶部夹子 + 两条横线（网页端原样四条 path）。 */
val TabIconRecords: ImageVector by lazy {
    tabIcon(
        "tab_records",
        "M9 4H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2",
        "M10 2h4a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z",
        "M8 12.5h8",
        "M8 16.5h5",
    )
}

val TabIconDiary: ImageVector by lazy {
    tabIcon(
        "tab_diary",
        "M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z",
        "M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z",
    )
}

val TabIconAlbum: ImageVector by lazy {
    tabIcon(
        "tab_album",
        "M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z",
        "M8.5 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3z",
        "M21 15.5l-5-5L5 21",
    )
}

val TabIconCheckup: ImageVector by lazy {
    tabIcon(
        "tab_checkup",
        "M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z",
        "M16 2v4M8 2v4M3 10h18",
        "M8.5 15l2.5 2.5 4.5-4.5",
    )
}

val TabIconDiet: ImageVector by lazy {
    tabIcon(
        "tab_diet",
        "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2",
        "M7 2v20",
        "M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3z",
    )
}

val TabIconChecklist: ImageVector by lazy {
    tabIcon(
        "tab_checklist",
        "M3 6l2 2 3-3",
        "M3 13l2 2 3-3",
        "M13 6h8M13 13h8",
    )
}

val TabIconSettings: ImageVector by lazy {
    tabIcon(
        "tab_settings",
        "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
        "M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
    )
}
