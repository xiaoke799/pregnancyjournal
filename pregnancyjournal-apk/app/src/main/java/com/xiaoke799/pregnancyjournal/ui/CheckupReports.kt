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
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.net.ApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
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

/** 网页端 `autoCategory`：按子项/条目名猜分类（顺序敏感，「血糖」要在「血压」之后单独判）。 */
fun ckAutoCategory(name: String): String = when {
    Regex("B超|超声|NT|排畸|系统超声", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "b超"
    Regex(
        "血常规|血型|肝肾|乙肝|梅毒|HIV|唐氏|唐筛|DNA|糖耐|OGTT|凝血|GBS|链球菌|甲状腺",
        RegexOption.IGNORE_CASE,
    ).containsMatchIn(name) -> "血检"
    Regex("尿常规", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "尿检"
    Regex("血压|体重|宫高|腹围", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "血压"
    Regex("血糖", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "血糖"
    Regex("胎心|胎监", RegexOption.IGNORE_CASE).containsMatchIn(name) -> "胎心"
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
    Box(
        Modifier.clip(RoundedCornerShape(8.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, CkLine, RoundedCornerShape(8.dp))
            .clickable(enabled = !busy, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 5.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (busy) {
                CircularProgressIndicator(Modifier.size(10.dp), strokeWidth = 1.5.dp, color = CkInk3)
            }
            Text(label, fontSize = 11.sp, color = if (busy) CkInk3 else CkInk2, maxLines = 1)
        }
    }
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
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }

    private fun safe(id: String) = id.replace(Regex("[^A-Za-z0-9_-]"), "_")

    fun cached(id: String): Bitmap? = mem.get(id)

    suspend fun bytes(ctx: Context, api: ApiClient, reportId: String): ByteArray? =
        withContext(Dispatchers.IO) {
            val dir = File(ctx.cacheDir, "checkup-reports").apply { if (!exists()) mkdirs() }
            val f = File(dir, safe(reportId) + ".bin")
            try {
                if (f.exists() && f.length() > 0) f.readBytes()
                else {
                    val fetched = api.checkupReportBytes(reportId)
                    runCatching { f.writeBytes(fetched) }
                    fetched
                }
            } catch (e: Exception) {
                runCatching { f.delete() }
                null
            }
        }

    fun drop(reportId: String) {
        mem.remove(reportId)
    }

    suspend fun bitmap(ctx: Context, api: ApiClient, report: CkReport, maxDim: Int = 1600): Bitmap? =
        withContext(Dispatchers.IO) {
            cached(report.id)?.let { return@withContext it }
            val bytes = bytes(ctx, api, report.id) ?: return@withContext null
            if (bytes.size > 20 * 1024 * 1024) return@withContext null
            val bmp = decode(bytes, maxDim) ?: return@withContext null
            mem.put(report.id, bmp)
            bmp
        }

    private fun decode(bytes: ByteArray, maxDim: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > maxDim * 2 || bounds.outHeight / sample > maxDim * 2) sample *= 2
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) }.getOrNull()
    }
}

// ---------------- 瓦片 / 上传按钮 / 分类标签 ----------------

/** 一张报告瓦片：图（或 PDF 卡）+ 下方一行文件名。`size` 是宽度（网页 84dp / 子项 64dp）。 */
@Composable
fun CkReportThumb(
    api: ApiClient,
    report: CkReport,
    size: Dp,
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
                        fontSize = 9.sp,
                        color = CkInk3,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                    if (report.fileSize > 0) {
                        Text(ckSizeText(report.fileSize), fontSize = 8.sp, color = CkInk3)
                    }
                }
            }
            // 分类角标：网页端是整宽渐变条压在图上（子项小瓦片没有角标）
            if (size >= 72.dp) {
                Box(
                    Modifier.fillMaxWidth().align(Alignment.TopCenter)
                        // 压在照片上的黑色渐隐条不参与深色换算：纯黑被「深底提亮」后会变成白纱，
                        // 白字角标就看不见了（第 50 轮与相册预览遮罩一起修）
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.55f)))),
                ) {
                    Text(
                        ckCategoryLabel(report.category),
                        fontSize = 9.sp,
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
    color: Color = MaterialTheme.colorScheme.primary,
    onClick: () -> Unit,
) {
    Box(
        Modifier.clip(RoundedCornerShape(8.dp))
            .border(1.dp, color.copy(alpha = if (busy) 0.4f else 1f), RoundedCornerShape(8.dp))
            .background(if (busy) color.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(enabled = !busy, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 5.dp),
    ) {
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = color)
    }
}

/** 子项行右侧的「📎 上传」小按钮。 */
@Composable
fun CkSubUploadPill(label: String, busy: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.clip(RoundedCornerShape(6.dp))
            .border(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = if (busy) 0.4f else 1f), RoundedCornerShape(6.dp))
            .background(if (busy) MaterialTheme.colorScheme.primary.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(enabled = !busy, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(if (busy) label else "📎 上传", fontSize = 11.sp, color = MaterialTheme.colorScheme.primary)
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
        Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "报告 (" + reports.size + ")",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = CkInk3,
                    modifier = Modifier.weight(1f),
                )
                if (loading) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 1.5.dp, color = CkInk3)
            }
            Spacer(Modifier.height(10.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                CK_CATEGORIES.forEach { (value, label) ->
                    val count = if (value == "_all_") reports.size else reports.count { it.category == value }
                    val active = activeCategory == value
                    Row(
                        Modifier.clip(RoundedCornerShape(16.dp))
                            .background(if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface)
                            .border(1.dp, if (active) Color.Transparent else CkLine, RoundedCornerShape(16.dp))
                            .clickable { activeCategory = value }
                            .padding(horizontal = 12.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            label,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (active) Color.White else CkInk3,
                        )
                        if (count > 0) {
                            Box(
                                Modifier.clip(RoundedCornerShape(8.dp))
                                    .background(if (active) Color.White.copy(alpha = 0.3f) else Color.Black.copy(alpha = 0.1f))
                                    .padding(horizontal = 5.dp),
                            ) {
                                Text(
                                    count.toString(),
                                    fontSize = 10.sp,
                                    color = if (active) Color.White else CkInk,
                                )
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
                    fontSize = 12.sp,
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
                        CkReportThumb(api, r, 84.dp) { onOpenReport(r) }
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
        FlowRow(
            Modifier.fillMaxWidth().padding(8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            reports.forEach { r -> CkReportThumb(api, r, 64.dp) { onOpenReport(r) } }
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
                    Text("从NAS选择文件", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = CkInk, modifier = Modifier.weight(1f))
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
                        fontSize = 12.sp,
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
                            fontSize = 12.sp,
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
                            Text("加载中…", fontSize = 12.sp, color = CkInk3)
                        }
                        (listing?.entries ?: emptyList()).isEmpty() -> Text("此目录为空", fontSize = 13.sp, color = CkInk3, modifier = Modifier.padding(vertical = 40.dp))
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
                                        fontSize = 14.sp,
                                        color = if (e.isDir) CkInfoInk else CkInk,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (!e.isDir) Text(ckSizeText(e.size), fontSize = 12.sp, color = CkInk3)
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
                        fontSize = 11.sp,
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
    var pdfBytes by remember(report.id) { mutableStateOf<ByteArray?>(null) }
    var confirmDelete by remember(report.id) { mutableStateOf(false) }
    var downloadLabel by remember(report.id) { mutableStateOf<String?>(null) }
    var deleting by remember(report.id) { mutableStateOf(false) }

    LaunchedEffect(report.id) {
        loading = true
        error = null
        val bmp = withContext(Dispatchers.IO) { CheckupReportImages.bitmap(ctx, app.api, report, maxDim = 1600) }
        image = bmp
        if (bmp == null) {
            val bytes = CheckupReportImages.bytes(ctx, app.api, report.id)
            if (bytes != null && report.isPdf) pdfBytes = bytes
            else if (bytes == null) error = "读不到这份文件（NAS 上可能已缺失，或当前没有连上）"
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
                        fontSize = 15.sp,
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
                            Text("正在从 NAS 读取…", fontSize = 12.sp, color = CkInk3)
                        }
                        image != null -> Image(
                            bitmap = image!!.asImageBitmap(),
                            contentDescription = report.filename,
                            modifier = Modifier.fillMaxSize().padding(4.dp),
                            contentScale = ContentScale.Fit,
                        )
                        pdfBytes != null -> CkPdfPreview(pdfBytes!!, Modifier.fillMaxSize())
                        else -> Column(
                            Modifier.padding(20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text("📄", fontSize = 36.sp)
                            Spacer(Modifier.height(8.dp))
                            Text(
                                error ?: "这个文件暂时打不开",
                                fontSize = 12.sp,
                                color = CkInk3,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        (if (report.isPdf) "PDF 文档 · " else "图片 · ") + ckSizeText(report.fileSize),
                        fontSize = 12.sp,
                        color = CkInk3,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = { confirmDelete = true }, enabled = !deleting) {
                        Text(if (deleting) "删除中…" else "删除", color = CkDanger, fontSize = 13.sp)
                    }
                    TextButton(
                        onClick = {
                            if (downloadLabel != null) return@TextButton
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
                                r.onSuccess {
                                    downloadLabel = null
                                    android.widget.Toast.makeText(ctx, "已保存到「下载/孕程记」：${report.filename}", android.widget.Toast.LENGTH_LONG).show()
                                }.onFailure {
                                    downloadLabel = null
                                    android.widget.Toast.makeText(ctx, "下载失败：" + (it.message ?: "未知原因"), android.widget.Toast.LENGTH_LONG).show()
                                }
                            }
                        },
                        enabled = downloadLabel == null,
                    ) {
                        Text(
                            downloadLabel ?: "下载原件",
                            color = MaterialTheme.colorScheme.primary,
                            fontSize = 13.sp,
                        )
                    }
                    TextButton(onClick = onDismiss) { Text("关闭", fontSize = 13.sp, color = CkInk2) }
                }
            }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("删除这份检查单？", fontWeight = FontWeight.Bold) },
            text = {
                Text("${report.filename}\n删除后无法恢复，需要重新上传原件。", fontSize = 13.sp)
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmDelete = false
                        deleting = true
                        scope.launch {
                            val r = runCatching {
                                withContext(Dispatchers.IO) { app.api.checkupReportDelete(report.id) }
                            }
                            deleting = false
                            r.onSuccess {
                                CheckupReportImages.drop(report.id)
                                android.widget.Toast.makeText(ctx, "已删除", android.widget.Toast.LENGTH_SHORT).show()
                                onChanged()
                                onDismiss()
                            }.onFailure {
                                android.widget.Toast.makeText(ctx, "删除失败：" + (it.message ?: "未知原因"), android.widget.Toast.LENGTH_LONG).show()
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

/**
 * PDF 预览：系统 `PdfRenderer` 渲染（零新依赖），支持翻页。
 * 网页端把 PDF 丢给浏览器内置阅读器；手机上没有浏览器，但系统自带渲染器够看检查单。
 */
@Composable
private fun CkPdfPreview(bytes: ByteArray, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    var page by remember(bytes) { mutableStateOf(0) }
    var pageCount by remember(bytes) { mutableStateOf(0) }
    var bmp by remember(bytes, page) { mutableStateOf<Bitmap?>(null) }
    var err by remember(bytes) { mutableStateOf<String?>(null) }

    // PdfRenderer 需要真实文件；用内容 hash 做缓存名，多次打开同一份不重复落盘
    val file = remember(bytes) {
        val dir = File(ctx.cacheDir, "checkup-pdf").apply { if (!exists()) mkdirs() }
        val f = File(dir, "p_" + Integer.toHexString(bytes.contentHashCode()) + ".pdf")
        if (!f.exists() || f.length() != bytes.size.toLong()) runCatching { f.writeBytes(bytes) }
        f
    }

    LaunchedEffect(bytes, page) {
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
                err != null -> Text("这个 PDF 打不开：$err", fontSize = 12.sp, color = CkInk3, textAlign = TextAlign.Center, modifier = Modifier.padding(16.dp))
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
                Text("${(page + 1).coerceAtMost(pageCount)} / $pageCount", fontSize = 12.sp, color = CkInk2)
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
        ctx.contentResolver.openOutputStream(uri)?.use { out ->
            src.inputStream().use { input -> input.copyTo(out) }
        } ?: throw java.io.IOException("写入失败")
        return "下载/孕程记/$name"
    }
    val dir = File(ctx.getExternalFilesDir(null), "downloads/孕程记").apply { if (!exists()) mkdirs() }
    val dest = File(dir, name)
    src.copyTo(dest, overwrite = true)
    return dest.absolutePath
}
