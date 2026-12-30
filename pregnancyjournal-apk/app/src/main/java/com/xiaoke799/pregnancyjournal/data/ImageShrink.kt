package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import java.io.File
import java.io.FileOutputStream

/**
 * 第 257 轮（跟上游 e6c675b / 7a62ec2）：「记录/日记插图超过 5MB 自动压缩」。
 *
 * 网页端那条本来就是浏览器 canvas 重编码，所以 5MB 只是**上传上限**，不是「用户不能选大图」。
 * App 之前是硬拦（超 5MB 直接报「图片大小不能超过 5MB」），手机随手拍的 8–12MB 原图一律插不进去，
 * 体感上就是「日记插图片老失败」。这里改成跟网页一样的口径：超了就先压到 5MB 以内再传。
 *
 * 三条纪律：
 * 1. **不解码超大输入**：>200MB 直接拒（保护线，跟上游一致）—— 12MP 的 JPEG 已经要 48MB 堆，
 *    再往上解码就是替用户制造 OOM。
 * 2. **方向不能丢**：重编码会丢掉 EXIF Orientation，竖拍的照片会躺倒。这里先读 EXIF 再把像素转正，
 *    再写回一张不带旋转标记的新图。
 * 3. **压完要放掉原图**：`recycle()` + 立刻删临时文件，5MB 档的大图连压 3 张不清内存就是上百 MB 堆峰值。
 */
object ImageShrink {

    /** 超过这个体积才压：跟服务端 `MAX_TARGET_BYTES.diary_image`（5MB）同一个数 */
    const val OVER_BYTES: Long = 5L * 1024L * 1024L

    /** 输入保护线：再大就不解码了（解码内存 ≈ 宽×高×4，200MB 的图能吃掉一整个堆） */
    const val GUARD_BYTES: Long = 200L * 1024L * 1024L

    /** 长边上限：手机屏 1440 宽，2560 已经够看细节，再大只是白占 NAS 和流量 */
    private const val MAX_EDGE = 2560

    /** 从高到低试这几档质量，第一档压进 5MB 就收工 */
    private val QUALITIES = intArrayOf(82, 74, 66, 58)

    data class Result(
        /** 压好的临时 JPEG（调用方用完必须删） */
        val file: File,
        val mime: String,
        val originalBytes: Long,
        val compressedBytes: Long,
    )

    /**
     * 只有「确实是图、且超过 5MB」才动手；返回 null 表示原图直接传。
     * 抛 IllegalStateException 表示这张图压不动/不该收（调用方按普通失败逐条报原因）。
     */
    fun shrinkIfNeeded(ctx: Context, uri: Uri, mimeIn: String): Result? {
        if (!mimeIn.lowercase().startsWith("image/")) return null
        // HEIC/HEIF 在很多机器上能解码，但也有解不了的；解不了就老老实实按失败报，不硬凑
        val resolver = ctx.contentResolver
        val len = runCatching {
            resolver.openAssetFileDescriptor(uri, "r")?.use { it.length }
        }.getOrNull() ?: return null
        if (len <= OVER_BYTES) return null
        if (len > GUARD_BYTES) {
            throw IllegalStateException("这张图有 ${len / 1024 / 1024}MB，超过 200MB 上限，请先裁剪或换一张")
        }
        val bytes = runCatching {
            resolver.openInputStream(uri)?.use { it.readBytes() }
        }.getOrNull() ?: throw IllegalStateException("读不到这张图片（压缩阶段取不到流）")
        return shrinkBytes(ctx, bytes, mimeIn)
    }

    /**
     * 第 257 轮真跑补修：照片选择器（PhotoPicker）给的 uri 只能稳定开一次流——
     * 第二次 `openInputStream` 会返回 null（真机日志：「压缩阶段取不到流」）。
     * 所以插图路径改成「先一次性读成字节，再从字节解码」，不再碰第二次 content 打开。
     * 返回 null 表示不用压（调用方用原字节直传）；超保护线抛中文异常。
     */
    fun shrinkBytes(ctx: Context, bytes: ByteArray, mimeIn: String): Result? {
        if (!mimeIn.lowercase().startsWith("image/")) return null
        val len = bytes.size.toLong()
        if (len <= OVER_BYTES) return null
        if (len > GUARD_BYTES) {
            throw IllegalStateException("这张图有 ${len / 1024 / 1024}MB，超过 200MB 上限，请先裁剪或换一张")
        }

        // bounds 与像素都来自同一份字节：content:// 二次 open 拿到 null 的坑在这里彻底绕开
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        java.io.ByteArrayInputStream(bytes).use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw IllegalStateException("这张图打不开（格式不支持或文件已损坏）")
        }

        val sample = sampleSize(bounds.outWidth, bounds.outHeight, MAX_EDGE)
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val raw = java.io.ByteArrayInputStream(bytes).use { BitmapFactory.decodeStream(it, null, opts) }
            ?: throw IllegalStateException("这张图打不开（格式不支持或文件已损坏）")

        val orientation = runCatching {
            java.io.ByteArrayInputStream(bytes).use {
                ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            }
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

        // 大图缩放 + 转正合成一次，中间那张临时 Bitmap 立刻回收
        val upright = orient(raw, orientation)
        val scaled = scaleToEdge(upright, MAX_EDGE)
        if (upright !== raw) raw.recycle()
        if (scaled !== upright) upright.recycle()

        var out: File? = null
        try {
            var best: File? = null
            for (q in QUALITIES) {
                val f = File(ctx.cacheDir, "pj_shrink_${System.nanoTime()}_q$q.jpg")
                FileOutputStream(f).use { scaled.compress(Bitmap.CompressFormat.JPEG, q, it) }
                if (best != null) best.delete()
                best = f
                if (f.length() <= OVER_BYTES) break
            }
            out = best
            val size = best?.length() ?: 0L
            if (best == null || size <= 0L) throw IllegalStateException("压缩失败，请换一张图片")
            if (size > OVER_BYTES) {
                // 到最低档还超：说明这张图细节太多。宁可报清楚，也不要骗用户「已插入」
                throw IllegalStateException(
                    "这张图压缩后还有 ${size / 1024 / 1024}MB，超过 5MB，请裁剪后重试"
                )
            }
            return Result(best, "image/jpeg", len, size)
        } catch (e: Throwable) {
            // 失败路径也要把临时文件清掉，否则缓存目录会攒一堆半成品
            out?.delete()
            throw if (e is IllegalStateException) e else IllegalStateException("压缩失败：${e.message ?: e.javaClass.simpleName}")
        } finally {
            scaled.recycle()
        }
    }

    /** 按长边算 2 的幂采样率：先粗采样到 2 倍以内，再做精确缩放，避免一次解出 12000×9000 */
    internal fun sampleSize(w: Int, h: Int, maxEdge: Int): Int {
        var s = 1
        var lw = w
        var lh = h
        while (lw / 2 >= maxEdge * 2 && lh / 2 >= maxEdge * 2) {
            lw /= 2
            lh /= 2
            s *= 2
        }
        return s.coerceAtLeast(1)
    }

    private fun scaleToEdge(src: Bitmap, maxEdge: Int): Bitmap {
        val long = maxOf(src.width, src.height)
        if (long <= maxEdge) return src
        val ratio = maxEdge.toFloat() / long
        val w = (src.width * ratio).toInt().coerceAtLeast(1)
        val h = (src.height * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(src, w, h, true)
    }

    private fun orient(src: Bitmap, orientation: Int): Bitmap {
        val m = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { m.postRotate(90f); m.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { m.postRotate(270f); m.postScale(-1f, 1f) }
            else -> return src
        }
        return runCatching {
            Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
        }.getOrDefault(src)
    }
}
