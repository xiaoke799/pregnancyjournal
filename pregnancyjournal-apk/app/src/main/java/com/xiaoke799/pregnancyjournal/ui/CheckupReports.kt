@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.xiaoke799.pregnancyjournal.ui

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BrokenImage
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOrNull
import com.xiaoke799.pregnancyjournal.net.failKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import com.xiaoke799.pregnancyjournal.ui.theme.Pj

/**
 * 产检报告（检查单）—— 对齐 `views/CheckupScheduleView.vue` 的报告区 + `routes/checkup.js`。
 *
 * 口径（与网页端一致，逐条核过真源）：
 *  · 报告按「产检条目 + 子项」归档：子项上传带 `sub_item`（分类按子项名自动判定），
 *    没带或子项名已对不上的，归入「其他报告」兜底行（旧数据兼容，绝不丢入口）；
 *  · 无子项的条目（自定义产检 / 少数标准条目）用分类标签平铺 + 84dp 瓦片的样子；
 *  · `is_image` / `is_pdf` 是服务端**读时归一**的字段（库里 `file_type` 存的是扩展名，
 *    写死比较会恒为假），旧版后端没有这两个字段时按文件名 / 扩展名 / mime 兜底；
 *  · 删除入口只在预览弹窗里（缩略图上没有叉）—— 网页端 2026-12-11 就是为「手机端点图误删」改的；
 *  · 预览：图片直接看；PDF 用系统 `PdfRenderer` 渲染首页并支持翻页（网页端是 iframe 交给浏览器阅读器）；
 *  · 下载原件：`?download=1` 落到系统「下载/孕程记」目录，文件名保持原样（中文不转码）；
 *  · 第 30 轮补「NAS选择」：`GET /files/browse` 逐层浏览 NAS 共享目录 + `POST …/reports/from-nas`
 *    让服务端把文件复制进报告库（手机端只发路径，不传字节流；服务端仍校验扩展名与真 PDF）。
 *
 * 为什么全走业务接口、不进 outbox：`checkup_report` 行只在 NAS 上、文件也只落 NAS，
 * 同步协议 v1 不传文件流（与相册同理，见第 14 轮结论）。离线时上传/删除会直接报错。
 */
data class CkReport(
    val id: String,
    val checkupId: String,
    val checkupType: String,
    val filename: String,
    val fileType: String,
    val mimeType: String,
    val fileSize: Long,
    val category: String,
    val subItem: String?,
    val createdAt: String,
    val isImage: Boolean,
    val isPdf: Boolean,
    /** 第 257 轮（跟 7607d1a/80ed6ca/222f64f）：记录单 OCR 结果，服务端缓存，打开时直接从行上带出来 */
    val ocrText: String = "",
    val ocrStatus: String = "",
    /** 第 320 轮（跟 NAS 2026-12-25 `services/ocr-fields.js`）：服务端从识别文字抽出的可写入日常记录字段 */
    val ocrFields: List<CkOcrField> = emptyList(),
    /** 报告单上识别到的检查/检验日期（没有就是空串，前端用今天兜底） */
    val ocrRecordDate: String = "",
)

/**
 * 第 320 轮：OCR 文字里抽出的一项「可写入日常记录」候选字段。
 *
 * 真源 = NAS `services/ocr-fields.js` 的 `makeItem()`：`{ key, label, value, unit, kind, display, mean?, raw }`。
 * `kind` 三档：`number`（数值，需量程校验）/ `text`（胎位这类文本）/ `sac`（孕囊三径，`value` 形如 `14×13×10`，
 * 均值由后端算，App 本地也先算一份，免得写进本地后记录页显示不出平均直径）。
 */
data class CkOcrField(
    val key: String,
    val label: String,
    val valueText: String,
    val unit: String,
    val kind: String,
    val display: String,
    val raw: String,
)

/** `value` 可能是数字也可能是字符串：整数型的 `12.0` 要显示成 `12`，否则用户看到「胎心率 142.0」 */
private fun ckOcrValueText(v: Any?): String = when (v) {
    null -> ""
    is Double -> if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString() else v.toString()
    is Float -> ckOcrValueText(v.toDouble())
    is Int, is Long -> v.toString()
    else -> v.toString().takeIf { it != "null" }.orEmpty()
}

/** 列表行 `ocr_fields` / OCR 响应的 `fields` 都可能缺省或为 null，统一按空数组处理 */
private fun parseCkOcrFields(arr: JSONArray?): List<CkOcrField> {
    if (arr == null) return emptyList()
    return (0 until arr.length()).mapNotNull { i ->
        val o = arr.optJSONObject(i) ?: return@mapNotNull null
        val key = o.optString("key").ifBlank { return@mapNotNull null }
        CkOcrField(
            key = key,
            label = o.optString("label").ifBlank { key },
            valueText = ckOcrValueText(o.opt("value")),
            unit = o.optString("unit").takeIf { it != "null" }.orEmpty(),
            kind = o.optString("kind").takeIf { it != "null" }.orEmpty(),
            display = o.optString("display").ifBlank { o.optString("label") },
            raw = o.optString("raw").takeIf { it != "null" }.orEmpty(),
        )
    }
}

/**
 * 第 320 轮：孕囊三径的本地解析（与 NAS `services/gestational-sac.js`、`MetricEdit.sacParseSize` 同口径）。
 * 分隔符 `× x X * ＊`、允许尾 `mm/毫米`、允许空格；只接受 1～3 段、每段 `0 < n ≤ 120`，其余返回 null。
 */
private fun ckSacDims(raw: String): List<Double>? {
    var s = raw.trim().lowercase()
    if (s.endsWith("毫米")) s = s.dropLast(2) else if (s.endsWith("mm")) s = s.dropLast(2)
    s = s.replace(" ", "")
    if (s.isEmpty()) return null
    val parts = s.split('×', 'x', '*', '＊').filter { it.isNotEmpty() }
    if (parts.size < 2 || parts.size > 3) return null
    val dims = ArrayList<Double>(parts.size)
    for (p in parts) {
        val n = p.toDoubleOrNull() ?: return null
        if (n <= 0.0 || n > 120.0) return null
        dims += n
    }
    return dims
}

// 孕囊三径：`14.0×13.0×10.0` 这种带小数的整数要去掉尾巴，否则写进库是 `14.0×13.0×10.0`，
// 和网页端/服务端的 `14×13×10` 对不上（服务端 normalizeSacSize 会再规范化一次，但本地先保持一致）
private fun ckSacSizeText(dims: List<Double>): String =
    dims.joinToString("×") { if (it == Math.floor(it)) it.toLong().toString() else it.toString() }

private fun ckSacMean(dims: List<Double>): Double = Math.round(dims.sum() / dims.size * 10.0) / 10.0

/**
 * 与前端口径一致的量程表（`CheckupScheduleView.vue` 的 `OCR_NUM_RANGES`）：
 * 只做写库前的预检，最终仍以服务端 `daily-record` 写入口的校验为准。
 */
private val CK_OCR_RANGES: Map<String, Pair<Double, Double>> = mapOf(
    "gestational_sac" to (1.0 to 120.0), "fetal_heart_rate" to (60.0 to 220.0), "weight" to (25.0 to 250.0),
    "blood_pressure_systolic" to (60.0 to 250.0), "blood_pressure_diastolic" to (30.0 to 160.0),
    "fundal_height" to (5.0 to 60.0), "abdominal_girth" to (40.0 to 200.0), "cervical_length" to (5.0 to 80.0),
    "amniotic_fluid_index" to (1.0 to 50.0), "umbilical_sd" to (0.5 to 10.0), "fetal_weight_est" to (50.0 to 6000.0),
    "hemoglobin" to (30.0 to 250.0), "hba1c" to (2.0 to 20.0), "blood_glucose_fasting" to (2.0 to 30.0),
    "blood_glucose_1h" to (2.0 to 30.0), "blood_glucose_2h" to (2.0 to 30.0), "tsh" to (0.005 to 100.0),
    "ferritin" to (1.0 to 2000.0), "vitamin_d" to (1.0 to 150.0), "bile_acid" to (0.0 to 200.0),
    "uric_acid" to (30.0 to 1500.0), "hcg_value" to (0.1 to 1000000.0), "progesterone" to (0.1 to 300.0),
    "estradiol" to (1.0 to 20000.0), "lh" to (0.01 to 200.0),
)

private val CK_IMAGE_EXT = Regex("\\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|tiff?)$", RegexOption.IGNORE_CASE)
private val CK_IMAGE_TYPES = setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "avif", "tif", "tiff", "image")

fun parseCkReports(arr: JSONArray): List<CkReport> = (0 until arr.length()).mapNotNull { i ->
    val o = arr.optJSONObject(i) ?: return@mapNotNull null
    val id = o.optString("id").ifBlank { return@mapNotNull null }
    val filename = o.optString("filename").ifBlank { "未命名" }
    val fileType = o.optString("file_type")
    val mime = o.optString("mime_type")
    val isPdf = if (o.has("is_pdf")) o.optBoolean("is_pdf") else (
        filename.endsWith(".pdf", true) || fileType.equals("pdf", true) || mime.contains("pdf", true)
        )
    val isImage = if (o.has("is_image")) o.optBoolean("is_image") else (
        !isPdf && (CK_IMAGE_EXT.containsMatchIn(filename) || fileType.lowercase() in CK_IMAGE_TYPES ||
            mime.startsWith("image/", true))
        )
    // optString 对 `JSONObject.NULL` 会返回字符串 "null"（objectToString 直接 toString()），
    // 不是空串 —— 第 257 轮真机预览里就直接把 "null" 显示成了识别结果，这里显式挡掉。
    val ocrText = o.optString("ocr_text").takeIf { it.isNotBlank() && it != "null" }.orEmpty()
    val ocrStatus = o.optString("ocr_status").takeIf { it != "null" }.orEmpty()
    // 第 320 轮：已识别过的报告，服务端会直接把结构化字段挂在行上（没识别过/没命中时不带这两个键）
    val ocrFields = parseCkOcrFields(o.optJSONArray("ocr_fields"))
    val ocrRecordDate = o.optString("ocr_record_date").takeIf { it.isNotBlank() && it != "null" }.orEmpty()
    CkReport(
        id = id,
        checkupId = o.optString("checkup_id"),
        checkupType = o.optString("checkup_type").ifBlank { "standard" },
        filename = filename,
        fileType = fileType,
        mimeType = if (mime.isBlank()) (if (isPdf) "application/pdf" else "image/jpeg") else mime,
        fileSize = o.optLong("file_size", 0L),
        category = o.optString("report_category").ifBlank { "其他" },
        subItem = o.optString("sub_item").takeIf { it.isNotBlank() },
        createdAt = o.optString("created_at").take(19),
        isImage = isImage,
        isPdf = isPdf,
        ocrText = ocrText,
        ocrStatus = ocrStatus,
        ocrFields = ocrFields,
        ocrRecordDate = ocrRecordDate,
    )
}

/** 网页端 `formatSize`：B / KB / MB，一位小数。 */
fun ckSizeText(bytes: Long): String = when {
    bytes < 1024 -> "$bytes B"
    bytes < 1024 * 1024 -> String.format(java.util.Locale.US, "%.1f KB", bytes / 1024.0)
    else -> String.format(java.util.Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0)
}

// 网页端 `allCategories` 原样搬：分类值是小写中文，标签是展示名
val CK_CATEGORIES: List<Pair<String, String>> = listOf(
    "_all_" to "全部", "b超" to "B超", "血检" to "血检", "尿检" to "尿检",
    "血压" to "血压", "血糖" to "血糖", "胎心" to "胎心", "其他" to "其他",
)

fun ckCategoryLabel(value: String): String =
    CK_CATEGORIES.firstOrNull { it.first == value }?.second ?: value

/**
 * 网页端 `autoCategory`：按子项/条目名猜分类（顺序敏感，「血糖」要在「血压」之后单独判）。
 *
 * 【第 245 轮：跟上游 e3aaff/P3-103】规则写漏会让报告上传后掉进「其他」页签，用户在该分类下
 * 根本看不见自己刚传的检查单。对着排期表 55 个真实子项跑同一套规则，修前 19 个落「其他」，
 * 修后 10 个（剩下 10 个是建档、心电图、羊水穿刺、胎位、骨盆测量、宫颈 Bishop、分娩征兆、
 * 胎盘功能这类页签里本来就没有对应分类的，归「其他」是对的）。本轮补的令牌：
 *  · B超：彩超 / 羊水指数 / 羊水最大深度 / 羊水量 / AFI / 胎盘位置 / 胎盘成熟度 / 脐动脉 /
 *    S/D / 脐血流 / 脐带 / 生物物理 / BPP / 宫颈长度
 *  · 血检：`肝肾` 改正 `肝功`+`肾功`（原来 `肝功能` 不含相邻「肝肾」二字，肝功子项全落其他）、
 *    溶血 / 丙肝 / 甲肝 / 戊肝 / HCV / HCG / 孕酮 / 地中海贫血 / 地贫 / 子痫 / TPOAb / TgAb /
 *    铁蛋白 / 铁代谢 / 血清铁 / 叶酸 / 维生素 / 胆汁酸 / 电解质 / D-二聚体 / 纤维蛋白 / CRP /
 *    降钙素原 / PCT / 血沉 / 同型半胱氨酸 / 血脂 / TORCH / 弓形虫 / 风疹 / 巨细胞 / 单纯疱疹
 *  · 尿检：尿蛋白 / 尿沉渣 / 尿培养 / 尿酮 / 尿糖 / 24小时尿
 *  · 血糖：糖化血红蛋白 / HbA1c / 胰岛素 / C肽   · 胎心：OCT / CST / 催产素 / 缩宫素
 */
fun ckAutoCategory(name: String): String = when {
    Regex("B超|彩超|超声|NT|排畸|羊水指数|羊水最大深度|羊水量|AFI|胎盘位置|胎盘成熟度|脐动脉|S/D|脐血流|脐带|生物物理|BPP|宫颈长度", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "b超"
    Regex(
        "血常规|血型|溶血|肝功|肾功|乙肝|丙肝|甲肝|戊肝|HCV|梅毒|HIV|唐氏|唐筛|DNA|糖耐|OGTT|凝血|GBS|链球菌|甲状腺|TPOAb|TgAb|铁蛋白|铁代谢|" +
        "血清铁|叶酸|维生素|胆汁酸|电解质|D-二聚体|纤维蛋白|CRP|降钙素原|PCT|血沉|同型半胱氨酸|血脂|HCG|孕酮|地贫|地中海贫血|子痫|TORCH|弓形虫|风疹|巨细胞|" +
        "单纯疱疹",
        RegexOption.IGNORE_CASE,
    ).containsMatchIn(name) -> "血检"
    Regex("尿常规|尿蛋白|尿沉渣|尿培养|尿酮|尿糖|24小时尿", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "尿检"
    Regex("血压|体重|宫高|腹围", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "血压"
    Regex("血糖|糖化血红蛋白|HbA1c|胰岛素|C肽", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "血糖"
    Regex("胎心|胎监|OCT|CST|催产素|缩宫素", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "胎心"
    else -> "其他"
}

fun ckAutoCategoryLabel(name: String): String = when (ckAutoCategory(name)) {
    "b超" -> "B超"
    "血检" -> "血检"
    "尿检" -> "尿检"
    "血压" -> "血压/体重"
    "血糖" -> "血糖"
    "胎心" -> "胎心"
    else -> "其他"
}

// ---------------- 导出三件套（网页端 action-bar 的三个按钮） ----------------

/**
 * 对齐 `CheckupScheduleView.vue` 的 `handleExportKeepsake` / `handleExportOriginals` /
 * `handleExportWeekly`（都走同一个 `exportViaCheck`）：
 *  · 先 `GET /export/[endpoint]?check=1` 预检，通过后才下载；
 *  · [overLimitHint] 三条**故意各不相同**：纪念册要整本把所有 PDF 读进内存拼接，超限时
 *    指「下载原始文件」是能走通的；原始文件包是流式打包，超限只能先清理大文件；
 *    分册是把检查单按周切册，超限时同样退回原始文件包。
 */
data class CkExport(
    val endpoint: String,
    /** toast 里用的短名，与网页端 `label` 参数一致（「孕期纪念册」而不是按钮上的「生成孕期纪念册」）。 */
    val label: String,
    /** 按钮文字，逐字照抄网页端 `.action-bar-btns` 里的 n-button 文案。 */
    val buttonLabel: String,
    val mime: String,
    val ext: String,
    val overLimitHint: String,
)

val CK_EXPORTS: List<CkExport> = listOf(
    CkExport(
        "checkup-keepsake-pdf", "孕期纪念册", "生成孕期纪念册", "application/pdf", "pdf",
        "文件总量超过纪念册单次生成上限，请点「下载原始文件」把原图原 PDF 取回本地（记录仍在应用里）",
    ),
    CkExport(
        "checkup-reports-zip", "原始文件包", "下载原始文件", "application/zip", "zip",
        "原始文件合计体积超过单次打包上限，请先清理不再需要的大文件后再试",
    ),
    CkExport(
        "checkup-weekly-zip", "按孕周分册", "按孕周分册导出", "application/zip", "zip",
        "检查单合计体积超过单次打包上限，请点「下载原始文件」分批取回本地",
    ),
)

/** 导出按钮（网页端 n-button small：白底 + 1px 灰边 + 12px 文字；手机上要三个排一行，用 11sp）。 */
@Composable
fun CkExportPill(label: String, busy: Boolean, onClick: () -> Unit) {
    // 网页端是 `n-button size="small"`：高 28px、字号 14px、圆角 8px（App.vue Button.borderRadiusSmall）、
    // 默认样式（描边 + 卡片底）。
    // 第 341 轮：视觉仍是 28dp，命中区交给 PjTouchPill 撑到 48dp（原先是 28dp 高直接 clickable）。
    PjTouchPill(
        onClick = onClick,
        enabled = !busy,
        background = MaterialTheme.colorScheme.surface,
        borderColor = CkLine,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (busy) {
                CircularProgressIndicator(Modifier.size(10.dp), strokeWidth = 1.5.dp, color = CkInk3)
            }
            Text(
                label,
                lineHeight = 22.4.sp, fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (busy) CkInk3 else CkInk2,
                maxLines = 1,
            )
        }
    }
}

/** `+ 添加自定义`：网页端 `n-button type="primary" size="small"`（#c44680 底 + 白字 + 圆角 8）。 */
@Composable
fun CkPrimaryPill(label: String, onClick: () -> Unit) {
    // 第 341 轮：同上，28dp 视觉 + 48dp 命中区。
    PjTouchPill(onClick = onClick, background = CkAccent) {
        Text(label, lineHeight = 22.4.sp, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1)
    }
}

/**
 * 虚线圆角描边（网页 `border:1px dashed`）。
 * Compose 的 `border()` 只能画实线，这里用 `drawWithContent` + `dashPathEffect` 自己描一圈。
 */
fun Modifier.ckDashedBorder(color: Color, radius: Dp, stroke: Dp = 1.dp): Modifier = drawWithContent {
    drawContent()
    val w = stroke.toPx()
    drawRoundRect(
        color = color,
        topLeft = Offset(w / 2f, w / 2f),
        size = Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(radius.toPx(), radius.toPx()),
        style = Stroke(width = w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.dp.toPx()))),
    )
}

// ---------------- NAS 目录浏览（报告区「NAS选择」） ----------------

/** `GET /files/browse` 的一条：目录或图片 / PDF 文件（服务端已经把非法的过滤掉了）。 */
data class CkNasEntry(
    val name: String,
    val path: String,
    val isDir: Boolean,
    val size: Long,
)

data class CkNasListing(
    val path: String,
    val parent: String?,
    val entries: List<CkNasEntry>,
)

/** 解析 `/files/browse` 的 `data`。`parent` 为 null 表示已在虚拟根（不能再往上）。 */
fun parseCkNas(obj: JSONObject): CkNasListing {
    val arr = obj.optJSONArray("entries") ?: JSONArray()
    val entries = (0 until arr.length()).mapNotNull { i ->
        val e = arr.optJSONObject(i) ?: return@mapNotNull null
        val p = e.optString("path").ifBlank { return@mapNotNull null }
        CkNasEntry(
            name = e.optString("name").ifBlank { p.substringAfterLast('/') },
            path = p,
            isDir = e.optString("type") == "dir",
            size = e.optLong("size", 0L),
        )
    }
    return CkNasListing(
        path = obj.optString("path").ifBlank { "/" },
        parent = if (obj.isNull("parent")) null else obj.optString("parent").takeIf { it.isNotBlank() },
        entries = entries,
    )
}

/** 报告字节的磁盘缓存 + 解码（服务端没有单独的缩略图接口，缩略图也走 ?preview=1）。 */
object CheckupReportImages {
    private val mem = object : LruCache<String, Bitmap>(6 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    private fun safe(id: String) = id.replace(Regex("[^A-Za-z0-9_-]"), "_")

    fun cached(id: String): Bitmap? = mem.get(id)

    /**
     * 缓存文件（第 158 轮）。
     *
     * 以前这里是 `bytes()`：把整份文件读成 `ByteArray` 返回，预览 PDF 时再 `writeBytes` 落一份 ——
     * 一份 40MB 的扫描 PDF 在堆里会同时存在「整份字节 + 即将写盘的那份拷贝」，缩略图还要再来一次。
     * 现在只承诺「磁盘上有这份文件」，谁要字节谁自己流式读，堆里只留解码出来的位图。
     */
    fun cacheFile(ctx: Context, reportId: String): File {
        val dir = File(ctx.cacheDir, "checkup-reports").apply { if (!exists()) mkdirs() }
        return File(dir, safe(reportId) + ".bin")
    }

    suspend fun file(ctx: Context, api: ApiClient, report: CkReport): File? =
        withContext(Dispatchers.IO) {
            val f = cacheFile(ctx, report.id)
            try {
                // 服务端给了字节数：缓存和它对不上就重下（上次可能下到一半进程被杀）
                if (f.isFile && f.length() > 0 && (report.fileSize <= 0 || report.fileSize == f.length())) {
                    return@withContext f
                }
                f.delete()
                api.checkupReportPreviewTo(report.id, f)
                if (!f.isFile || f.length() <= 0) throw java.io.IOException("文件是空的")
                f
            } catch (e: Exception) {
                runCatching { f.delete() }
                null
            }
        }

    /** 删报告时把内存位图和磁盘缓存一起丢掉（以前只清内存，缓存文件会一直占着）。 */
    fun drop(ctx: Context, reportId: String) {
        mem.remove(reportId)
        runCatching { cacheFile(ctx, reportId).delete() }
    }

    suspend fun bitmap(ctx: Context, api: ApiClient, report: CkReport, maxDim: Int = 1600): Bitmap? =
        withContext(Dispatchers.IO) {
            cached(report.id)?.let { return@withContext it }
            val f = file(ctx, api, report) ?: return@withContext null
            val bmp = decodeFile(f, maxDim) ?: return@withContext null
            mem.put(report.id, bmp)
            bmp
        }

    // 第 158 轮：解码不再吃 `ByteArray`，两遍都从缓存文件流式读（bounds → sample → 像素）
    private fun decodeFile(f: File, maxDim: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        runCatching { FileInputStream(f).use { BitmapFactory.decodeStream(it, null, bounds) } }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > maxDim * 2 || bounds.outHeight / sample > maxDim * 2) sample *= 2
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return runCatching {
            FileInputStream(f).use { BitmapFactory.decodeStream(it, null, opts) }
        }.getOrNull()
    }
}

// ---------------- 瓦片 / 上传按钮 / 分类标签 ----------------

/** 一张报告瓦片：图（或 PDF 卡）+ 下方一行文件名。`size` 是宽度（网页手机档 56dp / 子项 52dp）。 */
@Composable
fun CkReportThumb(
    api: ApiClient,
    report: CkReport,
    size: Dp,
    showCategory: Boolean = true,
    onOpen: () -> Unit,
) {
    Column(
        Modifier.width(size).clickable(onClick = onOpen),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(1f)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surface)
                .border(1.dp, CkLine, RoundedCornerShape(8.dp)),
        ) {
            if (report.isImage) {
                CkReportThumbImage(api, report, Modifier.fillMaxSize())
            } else {
                Column(
                    Modifier.fillMaxSize().padding(4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text("PDF", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                    Spacer(Modifier.height(2.dp))
                    Text(
                        report.filename,
                        lineHeight = 14.4.sp, fontSize = 9.sp,
                        color = CkInk3,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                    if (report.fileSize > 0) {
                        Text(ckSizeText(report.fileSize), lineHeight = 12.8.sp, fontSize = 8.sp, color = CkInk3)
                    }
                }
            }
            // 分类角标：网页端是整宽渐变条压在图上（子项小瓦片没有角标）
            if (showCategory) {
                Box(
                    Modifier.fillMaxWidth().align(Alignment.TopCenter)
                        // 压在照片上的黑色渐隐条不参与深色换算：纯黑被「深底提亮」后会变成白纱，
                        // 白字角标就看不见了（第 50 轮与相册预览遮罩一起修）
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.55f)))),
                ) {
                    Text(
                        ckCategoryLabel(report.category),
                        lineHeight = 14.4.sp, fontSize = 9.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color.White,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp, start = 4.dp, end = 4.dp),
                        maxLines = 1,
                    )
                }
            }
        }
        Text(
            report.filename,
            fontSize = 9.sp,
            lineHeight = 11.sp,
            color = CkInk3,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun CkReportThumbImage(api: ApiClient, report: CkReport, modifier: Modifier) {
    val ctx = LocalContext.current
    var bmp by remember(report.id) { mutableStateOf(CheckupReportImages.cached(report.id)) }
    LaunchedEffect(report.id) {
        if (bmp == null) bmp = CheckupReportImages.bitmap(ctx, api, report, maxDim = 480)
    }
    val image = bmp
    if (image != null) {
        Image(
            bitmap = image.asImageBitmap(),
            contentDescription = report.filename,
            modifier = modifier,
            contentScale = ContentScale.Crop,
        )
    } else {
        Box(modifier.background(Pj.c(0xFFF3EEF4)), contentAlignment = Alignment.Center) {
            Icon(
                Icons.Outlined.BrokenImage,
                contentDescription = null,
                tint = CkInk3.copy(alpha = 0.5f),
                modifier = Modifier.fillMaxSize(0.3f),
            )
        }
    }
}

/** 虚线小按钮：本地上传 / 子项上传 / NAS选择（`busy` 时显示「上传中 2/3」）。 */
@Composable
fun CkUploadPill(
    label: String,
    busy: Boolean,
    color: Color = CkAccent,
    onClick: () -> Unit,
    compact: Boolean = false,
) {
    // 网页 `.report-upload-btn` / `.upload-link`：手机档 `padding:4px 10px; font-size:11px; border:1px dashed`
    val h = if (compact) 8.dp else 10.dp
    val v = if (compact) 2.dp else 4.dp
    Box(
        Modifier.clip(RoundedCornerShape(if (compact) 6.dp else 8.dp))
            .ckDashedBorder(
                color = color.copy(alpha = if (busy) 0.4f else 1f),
                radius = if (compact) 6.dp else 8.dp,
            )
            .background(if (busy) color.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(enabled = !busy, onClick = onClick)
            .padding(horizontal = h, vertical = v),
    ) {
        Text(
            label,
            fontSize = if (compact) 11.sp else 12.sp,
            fontWeight = if (compact) FontWeight.Normal else FontWeight.SemiBold,
            color = color,
        )
    }
}

/** 子项行右侧的「📎 上传」小按钮（网页 `.sub-item-upload-btn`：11px / 虚线 / 圆角 6 / padding 2px 8px）。 */
@Composable
fun CkSubUploadPill(label: String, busy: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.clip(RoundedCornerShape(6.dp))
            .ckDashedBorder(CkAccent.copy(alpha = if (busy) 0.4f else 1f), radius = 6.dp)
            .background(if (busy) CkAccent.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(enabled = !busy, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(if (busy) label else "📎 上传", fontSize = 11.sp, color = CkAccent)
    }
}

// ---------------- 无子项条目：报告区（分类标签 + 上传 + 瓦片） ----------------

@Composable
fun CkReportSection(
    api: ApiClient,
    itemKey: String,
    reports: List<CkReport>,
    loading: Boolean,
    uploadLabel: String?,
    onUploadLocal: (category: String) -> Unit,
    onUploadNas: (category: String) -> Unit,
    onOpenReport: (CkReport) -> Unit,
) {
    var activeCategory by remember(itemKey) { mutableStateOf("_all_") }
    val filtered = if (activeCategory == "_all_") reports else reports.filter { it.category == activeCategory }
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = CkSurface2,
        modifier = Modifier.fillMaxWidth(),
    ) {
        // 网页 `.report-section` 手机档 `padding:10px 8px`
        Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "报告 (" + reports.size + ")",
                    lineHeight = 20.8.sp, fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = CkInk3,
                    modifier = Modifier.weight(1f),
                )
                if (loading) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 1.5.dp, color = CkInk3)
            }
            Spacer(Modifier.height(10.dp))
            // 网页手机档 `.category-tabs{flex-wrap:nowrap; overflow-x:auto}`：一条横向滚动的分类条
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CK_CATEGORIES.forEach { (value, label) ->
                    val count = if (value == "_all_") reports.size else reports.count { it.category == value }
                    val active = activeCategory == value
                    Row(
                        Modifier.clip(RoundedCornerShape(16.dp))
                            .background(if (active) CkAccent else MaterialTheme.colorScheme.surface)
                            .border(1.dp, if (active) Color.Transparent else CkLine, RoundedCornerShape(16.dp))
                            .clickable { activeCategory = value }
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            label,
                            lineHeight = 17.6.sp, fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (active) Color.White else CkInk3,
                            maxLines = 1,
                        )
                        if (count > 0) {
                            Box(
                                Modifier.clip(RoundedCornerShape(8.dp))
                                    .background(if (active) Color.White.copy(alpha = 0.3f) else Color.Black.copy(alpha = 0.1f))
                                    .padding(horizontal = 5.dp),
                            ) {
                                Text(
                                    count.toString(),
                                    lineHeight = 16.sp, fontSize = 10.sp,
                                    color = if (active) Color.White else CkInk,
                                )
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                CkUploadPill(
                    label = uploadLabel ?: "本地上传",
                    busy = uploadLabel != null,
                    // 网页端 `getCategory`：停在「全部」时按「其他」归档，选中某分类就按该分类
                    onClick = { onUploadLocal(if (activeCategory == "_all_") "其他" else activeCategory) },
                )
                // 「NAS选择」用信息蓝，跟主色（本地）区分开 —— 网页端 `.nas-upload` 同理。
                // 手机宽度下网页会把「当前: 全部」隐藏（@media ≤768px 的 `.current-cat-hint`），
                // 这里同样不显示：上传栏只留两个按钮，窄屏也放得下。
                CkUploadPill(
                    label = "NAS选择",
                    busy = uploadLabel != null,
                    color = CkInfo,
                    onClick = { onUploadNas(if (activeCategory == "_all_") "其他" else activeCategory) },
                )
            }
            Spacer(Modifier.height(10.dp))
            if (filtered.isEmpty()) {
                Text(
                    "暂无报告，点击上方上传",
                    lineHeight = 19.2.sp, fontSize = 12.sp,
                    color = CkInk3,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
                )
            } else {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    filtered.forEach { r ->
                        // 网页手机档 `.report-thumb{width:64px}`，≤560px 再缩到 56px
                        CkReportThumb(api, r, 56.dp) { onOpenReport(r) }
                    }
                }
            }
        }
    }
}

/** 子项展开后的报告缩略图行（网页 `.sub-item-reports`：浅底 + 边框 + 小瓦片）。 */
@Composable
fun CkSubReportsRow(
    api: ApiClient,
    reports: List<CkReport>,
    onOpenReport: (CkReport) -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = CkSurface2,
        border = androidx.compose.foundation.BorderStroke(1.dp, CkLineSoft),
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
    ) {
        // 网页手机档 `.sub-item-reports{padding:6px; gap:4px; grid-template-columns:repeat(auto-fill,minmax(52px,1fr))}`
        FlowRow(
            Modifier.fillMaxWidth().padding(6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            reports.forEach { r ->
                CkReportThumb(api, r, 52.dp, showCategory = false) { onOpenReport(r) }
            }
        }
    }
}

// ---------------- 「从NAS选择」弹窗（/files/browse） ----------------

/**
 * 对齐网页端 `#nas-browser`（`CheckupScheduleView.vue` 346–371 行 + `navigateNas` / `nasSelectFile`）：
 *  · 根目录是**虚拟根**：`_nasRoots()` 把 NAS 上允许访问的卷 / 共享目录列出来，点目录逐层进去；
 *  · 点文件即导入（没有多选、没有搜索 —— 网页端就是一个文件一次）；
 *  · 文件只列图片与 PDF：服务端 `/files/browse` 已按扩展名过滤，这里不再自己判。
 * 导入请求本身由调用方发（`POST /checkups/:id/reports/from-nas`），所以这里只回一个 entry。
 */
@Composable
fun CkNasBrowserDialog(
    api: ApiClient,
    busy: Boolean,
    errorText: String?,
    onDismiss: () -> Unit,
    onPick: (CkNasEntry) -> Unit,
) {
    var path by remember { mutableStateOf("/") }
    var listing by remember { mutableStateOf<CkNasListing?>(null) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(path) {
        loading = true
        loadError = null
        val r = withContext(Dispatchers.IO) { runCatching { parseCkNas(api.nasBrowse(path)) } }
        r.onSuccess { listing = it }.onFailure { loadError = it.message ?: "浏览失败" }
        loading = false
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surface, modifier = Modifier.fillMaxWidth(0.94f)) {
            Column(Modifier.padding(16.dp).heightIn(max = 560.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("从NAS选择文件", lineHeight = 24.sp, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = CkInk, modifier = Modifier.weight(1f))
                    Icon(
                        Icons.Outlined.Close,
                        contentDescription = "关闭",
                        tint = CkInk3,
                        modifier = Modifier.size(22.dp).clickable(onClick = onDismiss),
                    )
                }
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TextButton(
                        onClick = { listing?.parent?.let { path = it } },
                        enabled = listing?.parent != null && !loading,
                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                    ) { Text("上层", fontSize = 12.sp, color = if (listing?.parent != null) MaterialTheme.colorScheme.primary else CkInk3) }
                    Text(
                        listing?.path ?: path,
                        lineHeight = 19.2.sp, fontSize = 12.sp,
                        color = CkInk3,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                }
                HorizontalDivider(color = CkLineSoft)
                Spacer(Modifier.height(6.dp))

                val shownError = loadError ?: errorText
                if (shownError != null) {
                    Surface(shape = RoundedCornerShape(8.dp), color = CkDangerBg) {
                        Text(
                            shownError,
                            lineHeight = 19.2.sp, fontSize = 12.sp,
                            color = CkDangerInk,
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                }

                Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    when {
                        loading -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
                            Spacer(Modifier.height(8.dp))
                            Text("加载中…", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkInk3)
                        }
                        (listing?.entries ?: emptyList()).isEmpty() -> Text("此目录为空", lineHeight = 20.8.sp, fontSize = 13.sp, color = CkInk3, modifier = Modifier.padding(vertical = 40.dp))
                        else -> LazyColumn(Modifier.fillMaxSize()) {
                            items(listing!!.entries, key = { it.path }) { e ->
                                Row(
                                    Modifier.fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(enabled = !busy) { if (e.isDir) path = e.path else onPick(e) }
                                        .padding(horizontal = 8.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(
                                        if (e.isDir) Icons.Outlined.Folder else Icons.AutoMirrored.Outlined.InsertDriveFile,
                                        contentDescription = null,
                                        tint = if (e.isDir) CkInfo else CkInk3,
                                        modifier = Modifier.size(20.dp),
                                    )
                                    Text(
                                        e.name,
                                        lineHeight = 22.4.sp, fontSize = 14.sp,
                                        color = if (e.isDir) CkInfoInk else CkInk,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (!e.isDir) Text(ckSizeText(e.size), lineHeight = 19.2.sp, fontSize = 12.sp, color = CkInk3)
                                }
                                HorizontalDivider(color = CkLineSoft)
                            }
                        }
                    }
                }

                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        when {
                            busy -> "正在从 NAS 导入…"
                            else -> "点文件即导入；只列图片与 PDF"
                        },
                        lineHeight = 17.6.sp, fontSize = 11.sp,
                        color = CkInk3,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = onDismiss, enabled = !busy) { Text("取消", fontSize = 13.sp, color = CkInk2) }
                }
            }
        }
    }
}

// ---------------- 预览弹窗（图片 / PDF 首页 + 翻页）+ 删除 + 下载原件 ----------------

@Composable
fun CkReportPreviewDialog(
    app: AppContainer,
    report: CkReport,
    onDismiss: () -> Unit,
    onChanged: () -> Unit,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var loading by remember(report.id) { mutableStateOf(true) }
    var error by remember(report.id) { mutableStateOf<String?>(null) }
    var image by remember(report.id) { mutableStateOf<Bitmap?>(null) }
    var pdfFile by remember(report.id) { mutableStateOf<File?>(null) }
    var confirmDelete by remember(report.id) { mutableStateOf(false) }
    var downloadLabel by remember(report.id) { mutableStateOf<String?>(null) }
    // 第 396 轮（CS-44）：下载失败的「原因」要留在弹窗里，不能只活在一个 Toast 的三秒里。
    var downloadError by remember(report.id) { mutableStateOf<Throwable?>(null) }
    var deleting by remember(report.id) { mutableStateOf(false) }
    // 第 403 轮（CS-44 规则 4 最后一处界面）：删除失败原来只弹一句 Toast，三秒就没。
    // 这里留住异常，在「删除 / 下载原件 / 关闭」那一行左侧就地写原因（与 R396 下载失败同一格，
    // 不另起一块 —— R396 真跑过：多插一块会把整行按钮顶出屏幕）。
    var deleteError by remember(report.id) { mutableStateOf<Throwable?>(null) }
    // 第 257 轮：记录单 OCR（跟上游 7607d1a 的「识别文字」面板）。
    // 结果服务端缓存，打开时先从行上带出来 —— 之前识别过的报告不用再点一次。
    var ocrText by remember(report.id) { mutableStateOf(report.ocrText) }
    var ocrLoading by remember(report.id) { mutableStateOf(false) }
    var ocrError by remember(report.id) {
        mutableStateOf(if (report.ocrText.isBlank() && report.ocrStatus == "failed") "上次识别没有成功，可点「识别文字」重试" else "")
    }
    // 第 320 轮（跟 NAS 2026-12-25 `ocr-fields.js` + 网页端 `CheckupScheduleView.vue` 的确认弹窗）：
    // 识别结果里的结构化字段只是「候选」，必须在弹窗里逐项核对/改值/勾选，用户点了确认才写进日常记录。
    var ocrFields by remember(report.id) { mutableStateOf(report.ocrFields) }
    var ocrDateText by remember(report.id) { mutableStateOf(report.ocrRecordDate) }
    var showOcrAdd by remember(report.id) { mutableStateOf(false) }

    /**
     * 识别一次（缓存命中直接回 text；上次失败过 `ocr_status=failed` 服务端也会重跑）。
     * 第 320 轮：响应里还带 `fields` / `record_date`，一起收下来给确认弹窗用；
     * 「识别文字」与「重新识别」两个按钮共用这一份，避免两处各写一遍回调。
     */
    fun runOcr() {
        if (ocrLoading) return
        ocrLoading = true
        ocrError = ""
        scope.launch {
            val r = runCatching {
                withContext(Dispatchers.IO) { app.api.checkupReportOcr(report.id, force = false) }
            }
            ocrLoading = false
            r.onSuccess { data ->
                val text = data.optString("text", "")
                if (text.isBlank()) {
                    ocrError = "没有识别到文字，请换一张更清晰的图片"
                } else {
                    ocrText = text
                    ocrFields = parseCkOcrFields(data.optJSONArray("fields"))
                    ocrDateText = data.optString("record_date").takeIf { it.isNotBlank() && it != "null" }.orEmpty()
                    ocrError = ""
                    onChanged()
                }
            }.onFailure {
                ocrError = it.message ?: "识别失败"
            }
        }
    }

    /**
     * 第 396 轮（CS-44 收编第二处）：下载原件原来是「失败 → 一个 Toast，正文就是异常原句，
     * 三秒后什么都不剩」，用户既看不到错在哪一步（进度没了），也没有就地重试的入口。
     * 改成：失败留在弹窗里 —— 异常原句 + 一句该怎么做（`failHintOrNull` 去重，见 `Errors.kt`）+ 重试；
     * 只有成功才用 Toast 报「已保存到…」。
     */
    fun startDownload() {
        if (downloadLabel != null) return
        downloadError = null
        downloadLabel = "准备中…"
        scope.launch {
            val r = runCatching {
                withContext(Dispatchers.IO) {
                    val dir = File(ctx.cacheDir, "checkup-downloads").apply { if (!exists()) mkdirs() }
                    val dest = File(dir, report.filename.replace(Regex("[/\\\\:*?\"<>|]"), "_"))
                    app.api.checkupReportDownloadTo(report.id, dest) { read, total ->
                        downloadLabel = if (total > 0)
                            "下载中 " + (read * 100 / total) + "%"
                        else "下载中 " + ckSizeText(read)
                    }
                    saveToDownloads(ctx, dest, report.filename, report.mimeType)
                }
            }
            downloadLabel = null
            r.onSuccess {
                android.widget.Toast.makeText(ctx, "已保存到「下载/孕程记」：${report.filename}", android.widget.Toast.LENGTH_LONG).show()
            }.onFailure {
                downloadError = it
            }
        }
    }

    LaunchedEffect(report.id) {
        loading = true
        error = null
        val bmp = withContext(Dispatchers.IO) { CheckupReportImages.bitmap(ctx, app.api, report, maxDim = 1600) }
        image = bmp
        if (bmp == null) {
            // 第 158 轮：PDF 不再把整份字节搬进堆，只拿磁盘缓存文件给 PdfRenderer
            val f = CheckupReportImages.file(ctx, app.api, report)
            if (f != null && report.isPdf) pdfFile = f
            else if (f == null) error = "读不到这份文件（NAS 上可能已缺失，或当前没有连上）"
        }
        loading = false
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier.fillMaxWidth(0.94f),
        ) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        report.filename,
                        lineHeight = 24.sp, fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = CkInk,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Icon(
                        Icons.Outlined.Close,
                        contentDescription = "关闭",
                        tint = CkInk3,
                        modifier = Modifier.size(22.dp).clickable(onClick = onDismiss),
                    )
                }
                Spacer(Modifier.height(12.dp))
                Box(
                    Modifier.fillMaxWidth().heightIn(min = 240.dp, max = 460.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(CkSurface2),
                    contentAlignment = Alignment.Center,
                ) {
                    when {
                        loading -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 2.dp)
                            Spacer(Modifier.height(8.dp))
                            Text("正在从 NAS 读取…", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkInk3)
                        }
                        image != null -> Image(
                            bitmap = image!!.asImageBitmap(),
                            contentDescription = report.filename,
                            modifier = Modifier.fillMaxSize().padding(4.dp),
                            contentScale = ContentScale.Fit,
                        )
                        pdfFile != null -> CkPdfPreview(pdfFile!!, Modifier.fillMaxSize())
                        else -> Column(
                            Modifier.padding(20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text("📄", fontSize = 36.sp)
                            Spacer(Modifier.height(8.dp))
                            Text(
                                error ?: "这个文件暂时打不开",
                                lineHeight = 19.2.sp, fontSize = 12.sp,
                                color = CkInk3,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                // ---- 记录单 OCR 面板（只给图片；PDF 由服务端回明确中文理由）----
                if (!report.isPdf) {
                    val hint = when {
                        ocrLoading -> "正在识别，约需 10–60 秒，请稍候…"
                        ocrError.isNotEmpty() -> ocrError
                        ocrText.isNotEmpty() -> "识别结果仅供参考，请对照原图核对"
                        else -> "只在 NAS 本地识别，不会上传到云端"
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "识别文字",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = CkInk,
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            hint,
                            fontSize = 11.sp,
                            lineHeight = 17.6.sp,
                            color = if (ocrError.isNotEmpty()) CkDanger else CkInk3,
                            modifier = Modifier.weight(1f),
                        )
                    }
                    if (ocrText.isNotEmpty() && !ocrLoading) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            ocrText,
                            fontSize = 12.sp,
                            lineHeight = 19.2.sp,
                            color = CkInk2,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 160.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(CkSurface2)
                                .padding(10.dp)
                                .verticalScroll(rememberScrollState()),
                        )
                    }
                    // 第 320 轮：识别到的结构化字段只放一行摘要 + 一个入口（网页端在这里是一排 chips，
                    // 放在预览弹窗里会把整窗顶高、原图被压小；chips 与逐项编辑都挪进确认弹窗，见 README 的偏差说明）
                    if (ocrText.isNotEmpty() && !ocrLoading) {
                        Spacer(Modifier.height(4.dp))
                        if (ocrFields.isNotEmpty()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    "识别到 ${ocrFields.size} 项可写入日常记录",
                                    fontSize = 12.sp,
                                    lineHeight = 19.2.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = CkInfoInk,
                                    modifier = Modifier.weight(1f),
                                )
                                TextButton(onClick = { showOcrAdd = true }) {
                                    Text("添加到记录", fontSize = 13.sp, color = MaterialTheme.colorScheme.primary)
                                }
                            }
                        } else {
                            Text(
                                "没有识别到可写入日常记录的数值，可复制下方文字手动记录。",
                                fontSize = 11.sp,
                                lineHeight = 17.6.sp,
                                color = CkInk3,
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (ocrText.isEmpty()) {
                            TextButton(
                                onClick = { runOcr() },
                                enabled = !ocrLoading,
                            ) {
                                Text(
                                    if (ocrLoading) "识别中…" else "识别文字",
                                    fontSize = 13.sp,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        } else {
                            TextButton(
                                onClick = {
                                    val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE)
                                        as android.content.ClipboardManager
                                    cm.setPrimaryClip(android.content.ClipData.newPlainText("检查单识别文字", ocrText))
                                    android.widget.Toast.makeText(ctx, "已复制识别文字", android.widget.Toast.LENGTH_SHORT).show()
                                },
                            ) { Text("复制全部", fontSize = 13.sp, color = CkInk2) }
                            // 已经识别过但字段为空（例如老报告的服务端缓存里没有可抽取的数值）时，
                            // 给一个「重新识别」入口，免得用户为补字段只能重新上传
                            if (ocrFields.isEmpty()) {
                                TextButton(onClick = { runOcr() }, enabled = !ocrLoading) {
                                    Text(if (ocrLoading) "识别中…" else "重新识别", fontSize = 13.sp, color = CkInk3)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f)) {
                        if (deleteError != null) {
                            // 第 403 轮：与下面下载失败**共用这一格**（R396 真跑过：在按钮行上面另起一块，
                            // 整窗被顶高，三个按钮被挤出屏幕）。删除是直写动作，不能说「会自动补上」（R312）。
                            Text(
                                deleteError?.message?.takeIf { it.isNotBlank() } ?: "删除没成功，原因未知",
                                fontSize = 11.sp,
                                lineHeight = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = CkDanger,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                            )
                            deleteHint(deleteError?.failKind())?.let { hint ->
                                Text(
                                    hint,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    color = CkInk2,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        } else if (downloadError != null) {
                            // 第 396 轮（CS-44）：失败原因放在这一行里，**不另起一个块** ——
                            // 真跑发现：在按钮行上面插一块 200px 的失败条，整窗被顶高，
                            // 「删除 / 下载 / 关闭」直接被挤出屏幕（dump 里它们成了 [0,0-0,0]）。
                            // 规则 1：原句先说清是「没连上」还是「连上了没回包」；
                            // 规则 2：`failHintOrNull` 在 Offline 档给 null，免得把「连上了」翻回「没网」。
                            Text(
                                downloadError?.message ?: "下载原件失败",
                                fontSize = 11.sp,
                                lineHeight = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = CkDanger,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                            )
                            downloadError?.failHintOrNull("原件")?.let { hint ->
                                Text(
                                    hint,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    color = CkInk2,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        } else {
                            Text(
                                (if (report.isPdf) "PDF 文档 · " else "图片 · ") + ckSizeText(report.fileSize),
                                fontSize = 12.sp,
                                color = CkInk3,
                            )
                        }
                    }
                    TextButton(onClick = { confirmDelete = true }, enabled = !deleting) {
                        Text(if (deleting) "删除中…" else "删除", color = CkDanger, lineHeight = 20.8.sp, fontSize = 13.sp)
                    }
                    TextButton(
                        onClick = { startDownload() },
                        enabled = downloadLabel == null,
                    ) {
                        Text(
                            downloadLabel ?: if (downloadError != null) "重试" else "下载原件",
                            color = MaterialTheme.colorScheme.primary,
                            lineHeight = 20.8.sp, fontSize = 13.sp,
                        )
                    }
                    TextButton(onClick = onDismiss) { Text("关闭", fontSize = 13.sp, color = CkInk2) }
                }
            }
        }
    }

    if (showOcrAdd && ocrFields.isNotEmpty()) {
        CkOcrAddDialog(
            app = app,
            fields = ocrFields,
            suggestedDate = ocrDateText,
            onDismiss = { showOcrAdd = false },
            onDone = { showOcrAdd = false; onChanged() },
        )
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("删除这份检查单？", fontWeight = FontWeight.Bold) },
            text = {
                Text("${report.filename}\n删除后无法恢复，需要重新上传原件。", lineHeight = 20.8.sp, fontSize = 13.sp)
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmDelete = false
                        deleting = true
                        deleteError = null
                        scope.launch {
                            val r = runCatching {
                                withContext(Dispatchers.IO) { app.api.checkupReportDelete(report.id) }
                            }
                            deleting = false
                            r.onSuccess {
                                CheckupReportImages.drop(ctx, report.id)
                                android.widget.Toast.makeText(ctx, "已删除", android.widget.Toast.LENGTH_SHORT).show()
                                onChanged()
                                onDismiss()
                            }.onFailure { e ->
                                // 第 403 轮（CS-44 规则 4）：失败不再只弹 Toast —— 原因留在弹窗里，
                                // 弹窗不关，「删除」还能再点一次（这一处是规则 4 清单里最后一块界面）。
                                deleteError = e
                            }
                        }
                    },
                ) { Text("删除", color = CkDanger) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text("取消") }
            },
        )
    }
}

// ---------------- 第 320 轮：OCR 结构化字段 → 确认写入日常记录 ----------------（跟 NAS `ocr-fields.js` + 网页端确认弹窗）

/** 确认弹窗里的一行：候选字段 + 是否勾选 + 用户改过的值（统一按字符串编辑，落库前再转成数字） */
private data class CkOcrDraft(val field: CkOcrField, val checked: Boolean, val text: String)

/** 数字显示成 `60` 而不是 `60.0`（量程提示里用） */
private fun ckNumText(d: Double): String = if (d == Math.floor(d) && !d.isInfinite()) d.toLong().toString() else d.toString()

@Composable
private fun CkOcrCheck(checked: Boolean) {
    Box(
        Modifier
            .size(20.dp)
            .background(if (checked) CkAccent else Color.Transparent, RoundedCornerShape(6.dp))
            .border(1.5.dp, if (checked) CkAccent else CkLine, RoundedCornerShape(6.dp)),
        contentAlignment = Alignment.Center,
    ) {
        if (checked) Text("✓", fontSize = 11.sp, lineHeight = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
    }
}

/** 弹窗里的数值/文本输入框：40dp 高、圆角 8、底色 `CkSurface2`（比 Material 默认 56dp 矮一截，一屏能塞更多项） */
@Composable
private fun CkOcrInput(
    value: String,
    numeric: Boolean,
    onValue: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    BasicTextField(
        value = value,
        onValueChange = onValue,
        singleLine = true,
        textStyle = TextStyle(
            fontSize = 14.sp,
            color = CkInk,
            textAlign = if (numeric) TextAlign.Center else TextAlign.Start,
        ),
        keyboardOptions = KeyboardOptions(keyboardType = if (numeric) KeyboardType.Decimal else KeyboardType.Text),
        modifier = modifier,
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 40.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(CkSurface2)
                    .border(1.dp, CkLine, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 10.dp),
                contentAlignment = if (numeric) Alignment.Center else Alignment.CenterStart,
            ) { inner() }
        },
    )
}

/**
 * 「确认添加到日常记录」弹窗（第 320 轮）。
 *
 * 口径逐条照抄网页端 `CheckupScheduleView.vue` 的确认弹窗：
 *  · 先对照原图核对，再决定勾选哪几项；识别错的数字可以直接改；
 *  · `sac`（孕囊三径）只提交 `gestational_sac_size`（`14×13×10`），均值 `gestational_sac` 由后端按同一口径算；
 *    App 本地也先算一份写进去，否则记录页那一行会缺「平均直径」；
 *  · `number` 走量程预检（`OCR_NUM_RANGES` 同款），`text`（胎位等）原样写；
 *  · 保存走记录页数值弹窗同一条写入路径 `repo.saveDaily`（本地事务 + 密文落盘 + 入 outbox），
 *    不需要额外 kick，回来台/联网时会自动补推。
 */
@Composable
private fun CkOcrAddDialog(
    app: AppContainer,
    fields: List<CkOcrField>,
    suggestedDate: String,
    onDismiss: () -> Unit,
    onDone: () -> Unit,
) {
    val ctx = LocalContext.current
    val today = com.xiaoke799.pregnancyjournal.data.Dates.todayStr()
    var drafts by remember(fields) { mutableStateOf(fields.map { CkOcrDraft(it, true, it.valueText) }) }
    // 报告单上识别不到日期时用今天兜底（网页端 `ocr_record_date` 为空即取 today）
    var date by remember(fields) {
        mutableStateOf(
            suggestedDate.takeIf { com.xiaoke799.pregnancyjournal.data.Dates.parseDate(it) != null } ?: today
        )
    }
    var showDate by remember(fields) { mutableStateOf(false) }
    var saving by remember(fields) { mutableStateOf(false) }
    var error by remember(fields) { mutableStateOf("") }

    // 第 324 轮：红字在用户真的改了东西（勾选 / 改值 / 换日期）时当场清掉。
    // 之前只在点「确认添加到记录」时重算，改对了旧红字还挂着（L-570），
    // 用户会以为「改的值没生效」而反复点确认。
    fun toggle(i: Int, checked: Boolean) {
        drafts = drafts.toMutableList().also { it[i] = it[i].copy(checked = checked) }
        error = ""
    }

    fun edit(i: Int, text: String) {
        drafts = drafts.toMutableList().also { it[i] = it[i].copy(text = text) }
        error = ""
    }

    fun confirm() {
        if (saving) return
        val picked = drafts.filter { it.checked }
        if (picked.isEmpty()) {
            error = "请至少勾选一项要添加到记录的内容"
            return
        }
        val payload = JSONObject()
        for (d in picked) {
            val v = d.text.trim()
            when (d.field.kind) {
                "sac" -> {
                    val dims = ckSacDims(v)
                    if (dims == null) {
                        error = if (v.isEmpty()) "请填写「${d.field.label}」"
                        else "「${d.field.label}」格式应为 2～3 个 0～120 的数值，如 14×13×10"
                        return
                    }
                    payload.put("gestational_sac_size", ckSacSizeText(dims))
                    payload.put("gestational_sac", ckSacMean(dims))
                }
                "number" -> {
                    val n = v.toDoubleOrNull()
                    if (n == null) {
                        error = "「${d.field.label}」请填数字"
                        return
                    }
                    val range = CK_OCR_RANGES[d.field.key]
                    if (range != null && (n < range.first || n > range.second)) {
                        error = "「${d.field.label}」需在 ${ckNumText(range.first)}～${ckNumText(range.second)}" +
                            d.field.unit + " 之间，请对照报告核对"
                        return
                    }
                    payload.put(d.field.key, n)
                }
                else -> {
                    if (v.isEmpty()) {
                        error = "「${d.field.label}」不能为空"
                        return
                    }
                    payload.put(d.field.key, v)
                }
            }
        }
        error = ""
        saving = true
        val r = runCatching { app.repo.saveDaily(date, payload) }
        saving = false
        r.onSuccess {
            android.widget.Toast.makeText(
                ctx,
                "已添加到 $date 的日常记录（${picked.size} 项）",
                android.widget.Toast.LENGTH_LONG,
            ).show()
            onDone()
        }.onFailure {
            error = "保存失败：" + (it.message ?: "未知原因")
        }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier.fillMaxWidth(0.94f),
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    "确认添加到日常记录",
                    fontSize = 16.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Bold,
                    color = CkInk,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    "请先对照报告原图核对下面每一项；只勾选确认要写入的项目，识别错的数字可直接修改。",
                    fontSize = 11.sp,
                    lineHeight = 17.6.sp,
                    color = CkInk3,
                )
                Spacer(Modifier.height(10.dp))

                // ---- 记录日期 ----
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("记录日期", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = CkInk)
                    Spacer(Modifier.width(10.dp))
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(CkSurface2)
                            .border(1.dp, CkLine, RoundedCornerShape(8.dp))
                            .clickable { showDate = true }
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                    ) {
                        Text("📅 $date", fontSize = 13.sp, color = CkInk)
                    }
                    Spacer(Modifier.weight(1f))
                    Text("${drafts.count { it.checked }}/${drafts.size} 项", fontSize = 11.sp, color = CkInk3)
                }
                Spacer(Modifier.height(8.dp))

                // ---- 逐项 ----
                Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                    drafts.forEachIndexed { i, d ->
                        val f = d.field
                        Column(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { toggle(i, !d.checked) },
                            ) {
                                Box(Modifier.size(48.dp), contentAlignment = Alignment.CenterStart) {
                                    CkOcrCheck(d.checked)
                                }
                                Text(
                                    f.label,
                                    fontSize = 13.sp,
                                    lineHeight = 19.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (d.checked) CkInk else CkInk3,
                                    modifier = Modifier.weight(1f),
                                )
                                if (f.unit.isNotEmpty()) {
                                    Text(f.unit, fontSize = 11.sp, color = CkInk3)
                                }
                            }
                            Spacer(Modifier.height(4.dp))
                            CkOcrInput(
                                value = d.text,
                                numeric = f.kind == "number",
                                onValue = { edit(i, it) },
                                modifier = Modifier.fillMaxWidth().padding(start = 48.dp),
                            )
                            // sac：多径自动算均值提示；单径（平均直径）给格式提示
                            if (f.kind == "sac") {
                                val dims = ckSacDims(d.text.trim())
                                val hint = when {
                                    d.text.contains('×') || d.text.contains('x') || d.text.contains('*') ->
                                        if (dims != null) "平均直径 ${ckNumText(ckSacMean(dims))} mm（自动计算）"
                                        else "格式应为 2～3 个 0～120 的数值，如 14×13×10"
                                    else -> "只量了一个径线时，填平均直径即可；也可填 2～3 个值，如 14×13×10"
                                }
                                Text(
                                    hint,
                                    fontSize = 11.sp,
                                    lineHeight = 17.6.sp,
                                    color = if (dims == null && hint.startsWith("格式")) CkDanger else CkInk3,
                                    modifier = Modifier.padding(start = 48.dp, top = 4.dp),
                                )
                            }
                            if (f.raw.isNotEmpty()) {
                                Text(
                                    "原文：" + f.raw,
                                    fontSize = 11.sp,
                                    lineHeight = 17.6.sp,
                                    color = CkInk3,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(start = 48.dp, top = 4.dp),
                                )
                            }
                        }
                    }
                }

                if (error.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Text(error, fontSize = 12.sp, lineHeight = 19.2.sp, color = CkDanger)
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    "识别结果与自动计算的平均直径仅供参考，数值和单位请以报告原图、医生解读为准。",
                    fontSize = 11.sp,
                    lineHeight = 17.6.sp,
                    color = CkInk3,
                )
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = onDismiss) { Text("取消", fontSize = 13.sp, color = CkInk2) }
                    TextButton(onClick = { confirm() }, enabled = !saving) {
                        Text(
                            if (saving) "写入中…" else "确认添加到记录",
                            fontSize = 13.sp,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }
            }
        }
    }

    if (showDate) {
        PjDatePopup(
            value = date,
            max = today,
            onDismiss = { showDate = false },
            onPick = { date = it; showDate = false; error = "" },
        )
    }
}

/**
 * PDF 预览：系统 `PdfRenderer` 渲染（零新依赖），支持翻页。
 * 网页端把 PDF 丢给浏览器内置阅读器；手机上没有浏览器，但系统自带渲染器够看检查单。
 *
 * 第 158 轮：直接吃磁盘缓存文件（`file`），不再「先整份字节进堆、再 `writeBytes` 落一份」——
 * 一份 40MB 的扫描件原来在堆里压两遍，现在只有一页位图（1240 宽，约几 MB）。
 */
@Composable
private fun CkPdfPreview(file: File, modifier: Modifier = Modifier) {
    var page by remember(file) { mutableStateOf(0) }
    var pageCount by remember(file) { mutableStateOf(0) }
    var bmp by remember(file, page) { mutableStateOf<Bitmap?>(null) }
    var err by remember(file) { mutableStateOf<String?>(null) }

    LaunchedEffect(file, page) {
        withContext(Dispatchers.IO) {
            runCatching {
                ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                    PdfRenderer(fd).use { renderer ->
                        pageCount = renderer.pageCount
                        val idx = page.coerceIn(0, (renderer.pageCount - 1).coerceAtLeast(0))
                        renderer.openPage(idx).use { p ->
                            val target = 1240
                            val h = (target * p.height.toFloat() / p.width.toInt().coerceAtLeast(1)).toInt().coerceIn(1, 6000)
                            val b = Bitmap.createBitmap(target, h, Bitmap.Config.ARGB_8888)
                            b.eraseColor(android.graphics.Color.WHITE)
                            p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            bmp = b
                        }
                    }
                }
            }.onFailure { err = it.message ?: "PDF 解析失败" }
        }
    }

    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            when {
                err != null -> Text("这个 PDF 打不开：$err", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkInk3, textAlign = TextAlign.Center, modifier = Modifier.padding(16.dp))
                bmp != null -> Image(
                    bitmap = bmp!!.asImageBitmap(),
                    contentDescription = "检查单 PDF 页面",
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Fit,
                )
                else -> CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
            }
        }
        if (pageCount > 1) {
            Row(
                Modifier.fillMaxWidth().padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
            ) {
                Text(
                    "‹",
                    fontSize = 18.sp,
                    color = if (page > 0) CkInk else CkInk3.copy(alpha = 0.4f),
                    modifier = Modifier.clickable(enabled = page > 0) { page -= 1 }.padding(horizontal = 14.dp, vertical = 2.dp),
                )
                Text("${(page + 1).coerceAtMost(pageCount)} / $pageCount", lineHeight = 19.2.sp, fontSize = 12.sp, color = CkInk2)
                Text(
                    "›",
                    fontSize = 18.sp,
                    color = if (page < pageCount - 1) CkInk else CkInk3.copy(alpha = 0.4f),
                    modifier = Modifier.clickable(enabled = page < pageCount - 1) { page += 1 }.padding(horizontal = 14.dp, vertical = 2.dp),
                )
            }
        }
    }
}

/** 落进系统「下载」目录（Android 10+ 走 MediaStore，8/9 落到应用私有下载目录）。 */
internal fun saveToDownloads(ctx: Context, src: File, name: String, mime: String): String {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime.ifBlank { "application/octet-stream" })
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/孕程记")
        }
        val uri: Uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw java.io.IOException("无法在「下载」目录里创建文件")
        try {
            ctx.contentResolver.openOutputStream(uri)?.use { out ->
                src.inputStream().use { input -> input.copyTo(out) }
            } ?: throw java.io.IOException("写入失败")
        } catch (e: Exception) {
            // 第 153 轮：写一半失败（磁盘满 / 连接断）时把刚插进去的那行删掉。
            // 不删的话「下载」里会留下一个 0 字节文件 —— 界面已经报「保存失败」，用户却在文件列表里
            // 找到一份打不开的东西，还以为是自己点错了。网页端没有这个残留（浏览器自己收尾）。
            runCatching { ctx.contentResolver.delete(uri, null, null) }
            throw e
        }
        return "下载/孕程记/$name"
    }
    val dir = File(ctx.getExternalFilesDir(null), "downloads/孕程记").apply { if (!exists()) mkdirs() }
    val dest = File(dir, name)
    src.copyTo(dest, overwrite = true)
    return dest.absolutePath
}

/**
 * 第 403 轮（CS-44 规则 4）：删除失败的第二行「该怎么办」。
 *
 * 为什么不能直接用 `failHintOrNull`：它对 `Offline` 档说的是「数据没丢，联网后会自动补上」——
 * 那是给走 outbox 的写入用的；产检报告删除是**直写**（`DELETE /checkups/reports/:id`），
 * 没删成功就是没删成功，不会自己补发（R312 立的规矩）。所以这一档必须自己写。
 * 返回 null 时界面只显示第一行原句，不留空行。
 */
private fun deleteHint(kind: FailKind?): String? = when (kind) {
    FailKind.Offline -> "连不上 NAS —— 这份检查单还在，联网后再点一次（删除不会自动补发）"
    FailKind.ServerDown -> "NAS 那边暂时不可用（服务重启或磁盘忙），稍等一下再点一次"
    FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，再点一次就行"
    FailKind.Auth -> "这台设备的配对已失效，到设置页重新配对后再删"
    FailKind.Tls -> "到设置页「连接」卡清除证书信任后重新配对"
    else -> "可以再点一次「删除」；一直不行就到网页端删"
}
