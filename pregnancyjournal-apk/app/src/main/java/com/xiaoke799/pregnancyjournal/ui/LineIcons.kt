package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/**
 * 二级页里用到的线性小图标，`pathData` 直接照抄网页端 `components/common/AppIcon.vue`。
 *
 * 网页那套是 `fill:none + stroke:currentColor + stroke-width:2 + round 端点/拐角`，
 * App 里用 Material 的 `Icons.Outlined.*` 形状对不上（描边粗细、端点形状都不一样），
 * 所以这里和底栏 `TabIcons.kt` 用同一套原生 path 构建，颜色交给 `Icon(tint = ...)`。
 */
private fun lineIcon(name: String, vararg pathData: String): ImageVector =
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

/** 秒表（网页 `AppIcon name="timer"`）：表盘 + 指针 + 顶钮 */
val LineIconTimer: ImageVector by lazy {
    lineIcon("pj_timer", "M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M12 10v4", "M9 2h6")
}

/** 铅笔（网页 `AppIcon name="edit"`）：笔杆 + 笔尖 */
val LineIconEdit: ImageVector by lazy {
    lineIcon("pj_edit", "M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z")
}

/**
 * 记录页四个「内容型」图标（第 197 轮）—— 网页端 `record-types.ts` 里体重 / 宫缩 / 胎心 /
 * 症状 / 体温这五类给的是 `AppIcon` 的**名字**（`weight` / `timer` / `heart` / `clipboard` /
 * `thermometer`），浏览器画的是 2px 描边线稿；App 之前一律用 emoji 顶替（⚖️ ⏱️ ❤️ 📋 🌡️），
 * 于是记录页第一行就是「天平 vs 秤砣 emoji」两种字形。pathData 逐字照抄
 * `components/common/AppIcon.vue` 的 ICONS，不引第三方图标库。
 */
val LineIconWeight: ImageVector by lazy {
    lineIcon(
        "pj_weight",
        "M12 3v18",
        "M5 21h14",
        "M8 7h8",
        "M8 7 4 14h8L8 7z",
        "M16 7l-4 7h8z",
    )
}

/** 心形（网页 `AppIcon name="heart"`）：胎心 */
val LineIconHeart: ImageVector by lazy {
    lineIcon(
        "pj_heart",
        "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78" +
            "l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z",
    )
}

/** 温度计（网页 `AppIcon name="thermometer"`）：体温 */
val LineIconThermometer: ImageVector by lazy {
    lineIcon("pj_thermometer", "M14 14.76V4a2 2 0 1 0-4 0v10.76a4 4 0 1 0 4 0z")
}

/** 剪贴板（网页 `AppIcon name="clipboard"`）：症状 */
val LineIconClipboard: ImageVector by lazy {
    lineIcon(
        "pj_clipboard",
        "M9 4H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2",
        "M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z",
        "M8 13h8M8 17h5",
    )
}

/**
 * 收件箱（网页 `AppIcon name="inbox"`）—— 第 198 轮：清单空态。
 *
 * 网页端 `ChecklistView` 的空态走 `StateBlock icon="inbox"`，注释里写得很清楚：
 * 「原先此处用 emoji 📋 做图标 —— 安卓 WebView 强制反色时彩色 emoji 会变形，改成线性 SVG 图标」。
 * App 这边恰好还留着那个 📋（56sp 灰），本轮按 pathData 抄回来。
 */
val LineIconInbox: ImageVector by lazy {
    lineIcon(
        "pj_inbox",
        "M22 12h-6l-2 3h-4l-2-3H2",
        "M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
    )
}

/** ✕（网页 `AppIcon name="close"`）：清单里「删自定义条目」与「清搜索」两处 12px 图标 */
val LineIconClose: ImageVector by lazy {
    lineIcon("pj_close", "M18 6L6 18M6 6l12 12")
}

/** 垃圾桶（网页 `AppIcon name="trash"`，第 246 轮）：清单「删除自定义物品」由 ✕ 换成它 */
val LineIconTrash: ImageVector by lazy {
    lineIcon(
        "pj_trash",
        "M3 6h18",
        "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
        "M10 11v6M14 11v6",
        "M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2",
    )
}

/**
 * 清单卡片头的三枚图标（第 246 轮，跟上游 `3a627e5`）：病床 / 医院楼体 / 婴儿脸。
 *
 * `pathData` 逐字抄 `components/common/AppIcon.vue` 的 `bed` / `hospital` / `baby`。
 * 上游换掉的是 emoji（🛏️ 🏥 🤱）—— 同一个理由：安卓 WebView 与 Compose 里彩色 emoji
 * 与线性图标并排时字形、基线、粗细三种风格，一眼就看出不是一套。
 */
val LineIconBed: ImageVector by lazy {
    lineIcon(
        "pj_bed",
        "M3 20V9",
        "M3 14h18v6",
        "M21 14v-2a2 2 0 0 0-2-2h-8v4",
        "M6.5 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    )
}

val LineIconHospital: ImageVector by lazy {
    lineIcon(
        "pj_hospital",
        "M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16",
        "M3 21h18",
        "M12 8v6",
        "M9 11h6",
    )
}

val LineIconBaby: ImageVector by lazy {
    lineIcon(
        "pj_baby",
        "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
        "M9 11h.01",
        "M15 11h.01",
        "M9.5 15a3.5 3.5 0 0 0 5 0",
    )
}

/**
 * 相册分类 tab 用到的三枚（第 247 轮，跟上游 `3291eb5`）。
 *
 * 上游把 `albumTabs` / `photoTypeOptions` 里的 emoji（📷 🤰 🫄 👶 🎬）换成了 `AppIcon` 的名字
 * （`image` / `heart` / `camera` / `baby` / `video`），理由同第 246 轮清单页：
 * 彩色 emoji 与线性图标并排时字形、基线、描边三种风格，一眼就看出不是一套；
 * 安卓 WebView 强制反色时 emoji 还会变形。`pathData` 逐字抄 `AppIcon.vue`。
 */
val LineIconImage: ImageVector by lazy {
    lineIcon(
        "pj_image",
        "M3 5h18v14H3z",
        "M8.5 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3z",
        "M21 15l-5-5L5 21",
    )
}

/** 相机（网页 `AppIcon name="camera"`）：孕肚照 / 预产期纪念 */
val LineIconCamera: ImageVector by lazy {
    lineIcon(
        "pj_camera",
        "M3 8a2 2 0 0 1 2-2h2l1.6-2.4h6.8L17 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
        "M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
    )
}

/** 摄影机（网页 `AppIcon name="video"`）：视频分类 */
val LineIconVideo: ImageVector by lazy {
    lineIcon(
        "pj_video",
        "M23 7l-7 5 7 5V7z",
        "M14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z",
    )
}

/** 孕妇剪影（网页端相册「孕妇照」用的是 `heart`，这里沿用已有的 [LineIconHeart]） */

/**
 * 日历（第 212 轮）—— 设置页「末次月经日期 / 预产期」框的右端。
 *
 * 网页端那格是原生 `input[type=date]`，右端图标由浏览器画（`::-webkit-calendar-picker-indicator`），
 * 不在 `AppIcon.vue` 里；这里按同一形状（feather calendar：外框 + 两个挂环 + 表头横线）自绘，
 * 让它和网页那一眼对得上，而不是继续用一截「修改 / 选择」文字。
 */
val LineIconCalendar: ImageVector by lazy {
    lineIcon(
        "pj_calendar",
        "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
        "M16 2v4M8 2v4M3 10h18",
    )
}

