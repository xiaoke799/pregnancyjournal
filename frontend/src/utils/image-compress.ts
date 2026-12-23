/**
 * 日记 / 记录插图上传前压缩（2026-12-24）
 *
 * 背景：记录/日记插图接口（POST /daily-records/diary-image）前后端上限都是 5MB，
 * 手机实拍原图经常 5~10MB，用户选中就被「图片大小不能超过 5MB」挡住。
 * 现在在浏览器端按需压缩：<= 5MB 的图片原样上传（不重编码）；超限的图片缩放 +
 * 重编码成 JPEG，逐档降质量 / 尺寸，压到 5MB 以内再传。
 *
 * ⚠️ 上限必须与 app/server/node/routes/daily-record.js（multer + attachStaged）
 *    和 services/chunked-upload.js 的 TARGET_MAX_BYTES.diary_image 保持一致（改一处要改三处）。
 *
 * 2026-12-24 补丁：手机高像素照片（108MP/200MP）常见 30MB+，输入保护线从 30MB 提到 200MB；
 * 视频不走插图压缩（相册视频另有 500MB 上限）。
 */
export const DIARY_IMAGE_MAX_BYTES = 5 * 1024 * 1024
/** 原图再大就不在浏览器里解码了（几十 MB 的原图塞进 canvas 容易把低端机/WebView 内存打爆） */
export const DIARY_IMAGE_MAX_INPUT_BYTES = 200 * 1024 * 1024
/** 压缩后长边上限：日记插图在手机/电脑上够清晰，又不至于体积压不下来 */
export const DIARY_IMAGE_MAX_DIMENSION = 2560
/** 大图解码超时：超大原图在低端机/旧 WebView 上可能迟迟不返回，别让用户一直卡在「上传中」 */
export const DIARY_IMAGE_DECODE_TIMEOUT_MS = 120000

export interface PreparedDiaryImage {
  file: File
  compressed: boolean
  originalSize: number
  size: number
  width?: number
  height?: number
}

/** 等比缩放尺寸：长边不超过 maxSide，小图不放大 */
export function fitImageDimensions(width: number, height: number, maxSide: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(Number(width) || 0))
  const h = Math.max(1, Math.round(Number(height) || 0))
  const side = Math.max(1, Math.floor(Number(maxSide) || 0))
  const scale = Math.min(1, side / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

function loadImageElement(file: File, timeoutMs: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || typeof document === 'undefined' || typeof URL === 'undefined') {
      reject(new Error('当前环境不支持图片压缩'))
      return
    }
    const url = URL.createObjectURL(file)
    const img = new Image()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (ok: boolean, reason: 'timeout' | 'decode' = 'decode') => {
      if (settled) return
      settled = true
      if (timer) { clearTimeout(timer); timer = null }
      try { URL.revokeObjectURL(url) } catch { /* ignore */ }
      if (ok) resolve(img)
      else reject(new Error(reason === 'timeout' ? 'decode timeout' : 'decode failed'))
    }
    timer = setTimeout(() => finish(false, 'timeout'), Math.max(1, timeoutMs))
    img.onload = () => finish(true)
    img.onerror = () => finish(false)
    img.src = url
  })
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob || null), 'image/jpeg', quality)
    } catch {
      resolve(null)
    }
  })
}

/**
 * 上传前准备图片：
 * · 原图 <= maxBytes：原样返回（不压缩，不损失画质）
 * · 原图 > maxBytes：压成长边 <= 2560 的 JPEG，质量从 0.86 逐档降到 0.36；仍超限再逐档缩尺寸
 * · 原图 > maxInputBytes：直接拒绝（避免在浏览器里解码超大原图）
 * · 浏览器解不开（如部分浏览器里的 HEIC）：抛出可读错误提示换图 / 先在相册压缩
 * · 解码超时 / 尺寸异常：抛出可读错误并主动释放解码与 canvas 占用的内存
 */
export async function prepareDiaryImage(
  file: File,
  options: { maxBytes?: number; maxInputBytes?: number; maxDimension?: number; decodeTimeoutMs?: number } = {},
): Promise<PreparedDiaryImage> {
  const maxBytes = options.maxBytes ?? DIARY_IMAGE_MAX_BYTES
  const maxInputBytes = options.maxInputBytes ?? DIARY_IMAGE_MAX_INPUT_BYTES
  const maxDimension = options.maxDimension ?? DIARY_IMAGE_MAX_DIMENSION
  const decodeTimeoutMs = options.decodeTimeoutMs ?? DIARY_IMAGE_DECODE_TIMEOUT_MS
  const originalSize = Number(file.size) || 0
  if (originalSize <= maxBytes) {
    return { file, compressed: false, originalSize, size: originalSize }
  }
  const maxMb = Math.max(1, Math.round((maxBytes / 1024 / 1024) * 10) / 10)
  if (originalSize > maxInputBytes) {
    throw new Error(`图片太大（超过 ${Math.round(maxInputBytes / 1024 / 1024)}MB），请先在相册里裁剪或压缩后再传`)
  }

  let img: HTMLImageElement
  try {
    img = await loadImageElement(file, decodeTimeoutMs)
  } catch (e) {
    if (e instanceof Error && e.message === 'decode timeout') {
      throw new Error('图片读取超时（原图过大或浏览器内存不足），请先在相册里裁剪或压缩后再传')
    }
    throw new Error(`这张图片超过 ${maxMb}MB，当前浏览器无法直接压缩它（如 HEIC 原图），请换一张小于 ${maxMb}MB 的图片，或先用手机相册压缩后再传`)
  }
  try {
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    if (!width || !height) throw new Error('图片读取失败，请换一张图片重试')

    // 候选尺寸：从清晰到省体积，去重（原图本来就小的话不会重复压多次）
    const dims: Array<{ width: number; height: number }> = []
    const seen = new Set<string>()
    for (const side of [maxDimension, 2048, 1600, 1280, 1024, 800]) {
      const d = fitImageDimensions(width, height, side)
      const key = `${d.width}x${d.height}`
      if (seen.has(key)) continue
      seen.add(key)
      dims.push(d)
    }
    const qualities = [0.86, 0.76, 0.66, 0.55, 0.45, 0.36]

    const canvas = document.createElement('canvas')
    try {
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error(`当前浏览器不支持图片压缩，请换一张小于 ${maxMb}MB 的图片`)
      for (const d of dims) {
        canvas.width = d.width
        canvas.height = d.height
        // 透明 PNG 转 JPEG 会变黑底：统一先铺白底
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, d.width, d.height)
        try {
          ctx.drawImage(img, 0, 0, d.width, d.height)
        } catch {
          throw new Error('图片尺寸过大或格式异常，当前浏览器无法压缩，请先在相册里裁剪或压缩后再传')
        }
        for (const quality of qualities) {
          const blob = await canvasToJpegBlob(canvas, quality)
          if (!blob) continue
          if (blob.size <= maxBytes) {
            const baseName = (file.name || 'diary-image').replace(/\.[^.]+$/, '') || 'diary-image'
            const out = new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
            return { file: out, compressed: true, originalSize, size: blob.size, width: d.width, height: d.height }
          }
        }
      }
    } finally {
      // 主动释放 canvas 占用的位图内存（iOS WebView 上尤其重要）
      canvas.width = 0
      canvas.height = 0
    }
    throw new Error(`图片压缩后仍超过 ${maxMb}MB，请换一张小一点的图片`)
  } finally {
    // 释放已解码原图占用的内存：200MB 级原图解码后可能是几百 MB 位图，不能等 GC。
      // 用 removeAttribute 而不是 img.src = ''：后者在浏览器里会按当前页面 URL 重新发一次图片请求
      try {
        img.onload = null
        img.onerror = null
        if (typeof img.removeAttribute === 'function') img.removeAttribute('src')
        else img.src = ''
      } catch { /* ignore */ }
  }
}