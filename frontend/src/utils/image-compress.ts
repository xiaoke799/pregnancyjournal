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

const MAX_CANVAS_SIDE = 8192
const MAX_DECODE_TIMEOUT_MS = 300000
const MAX_INPUT_BYTES_LIMIT = 500 * 1024 * 1024

/** 严格正整数：拒 NaN / Infinity / 负数 / 0 / 布尔 / 数组 / 十六进制串，并按 [min,max] 夹取。 */
function positiveInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value
    : (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : NaN)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

function safePositiveNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : NaN
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

/** 压缩输出文件名：去路径/控制字符/非法文件名字符，按码点限长，保留中文；空名回落 diary-image。 */
function safeOutputBaseName(name: unknown): string {
  const raw = typeof name === 'string' ? name : ''
  const leaf = raw.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
  const cleaned = leaf
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(cleaned)
  if (!chars.length) return 'diary-image'
  return chars.slice(0, 80).join('').trim() || 'diary-image'
}

function positiveDim(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'number' ? value
    : (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : NaN)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, n)
}

/** 等比缩放尺寸：长边不超过 maxSide，小图不放大；非法参数不产生 NaN / Infinity，输出尺寸夹在 1~8192。 */
export function fitImageDimensions(width: number, height: number, maxSide: number): { width: number; height: number } {
  const w = positiveDim(width, 1, 1000000)
  const h = positiveDim(height, 1, 1000000)
  const side = positiveInt(maxSide, DIARY_IMAGE_MAX_DIMENSION, 1, MAX_CANVAS_SIDE)
  const scale = Math.min(1, side / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

function loadImageElement(file: File, timeoutMs: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || typeof document === 'undefined' || typeof URL === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('当前环境不支持图片压缩'))
      return
    }
    if (!file || typeof file !== 'object') {
      reject(new Error('图片文件无效，请重新选择'))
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
      img.onload = null
      img.onerror = null
      if (!ok) {
        try { if (typeof img.removeAttribute === 'function') img.removeAttribute('src') } catch { /* ignore */ }
      }
      try { URL.revokeObjectURL(url) } catch { /* ignore */ }
      if (ok) resolve(img)
      else reject(new Error(reason === 'timeout' ? 'decode timeout' : 'decode failed'))
    }
    const ms = safePositiveNumber(timeoutMs, DIARY_IMAGE_DECODE_TIMEOUT_MS, 1, MAX_DECODE_TIMEOUT_MS)
    timer = setTimeout(() => finish(false, 'timeout'), ms)
    img.onload = () => finish(true)
    img.onerror = () => finish(false)
    img.src = url
  })
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    const q = typeof quality === 'number' && Number.isFinite(quality)
      ? Math.min(1, Math.max(0.01, quality))
      : 0.8
    try {
      if (!canvas || typeof canvas.toBlob !== 'function') { resolve(null); return }
      canvas.toBlob((blob) => resolve(blob || null), 'image/jpeg', q)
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
  const opts = options && typeof options === 'object' ? options : {}
  const rawMaxBytes = typeof opts.maxBytes === 'number' && Number.isFinite(opts.maxBytes)
    ? Math.floor(opts.maxBytes) : NaN
  const maxBytes = rawMaxBytes >= 1024 && rawMaxBytes <= MAX_INPUT_BYTES_LIMIT
    ? rawMaxBytes : DIARY_IMAGE_MAX_BYTES
  const rawMaxInput = typeof opts.maxInputBytes === 'number' && Number.isFinite(opts.maxInputBytes)
    ? Math.floor(opts.maxInputBytes) : NaN
  const maxInputBytes = rawMaxInput >= maxBytes && rawMaxInput <= MAX_INPUT_BYTES_LIMIT
    ? rawMaxInput : Math.min(MAX_INPUT_BYTES_LIMIT, Math.max(maxBytes, DIARY_IMAGE_MAX_INPUT_BYTES))
  const maxDimension = positiveInt(opts.maxDimension, DIARY_IMAGE_MAX_DIMENSION, 16, MAX_CANVAS_SIDE)
  const decodeTimeoutMs = safePositiveNumber(opts.decodeTimeoutMs, DIARY_IMAGE_DECODE_TIMEOUT_MS, 1, MAX_DECODE_TIMEOUT_MS)
  const rawSize = file && typeof file === 'object' ? file.size : NaN
  if (typeof rawSize !== 'number' || !Number.isFinite(rawSize) || rawSize < 0) {
    throw new Error('图片文件无效，请重新选择')
  }
  const originalSize = rawSize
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
    const width = Number(img.naturalWidth || img.width)
    const height = Number(img.naturalHeight || img.height)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error('图片读取失败，请换一张图片重试')
    }

    // 候选尺寸：从清晰到省体积，去重；所有候选都不超过用户指定/默认的 maxDimension
    const dims: Array<{ width: number; height: number }> = []
    const seen = new Set<string>()
    const sides = [maxDimension, 2048, 1600, 1280, 1024, 800].map((s) => Math.min(maxDimension, s))
    for (const side of sides) {
      const d = fitImageDimensions(width, height, side)
      const key = `${d.width}x${d.height}`
      if (seen.has(key)) continue
      seen.add(key)
      dims.push(d)
    }
    const qualities = [0.86, 0.76, 0.66, 0.55, 0.45, 0.36]

    let canvas: HTMLCanvasElement
    try {
      canvas = document.createElement('canvas')
    } catch {
      throw new Error(`当前浏览器不支持图片压缩，请换一张小于 ${maxMb}MB 的图片`)
    }
    try {
      let ctx: CanvasRenderingContext2D | null = null
      try { ctx = canvas.getContext('2d') } catch { ctx = null }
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
            if (typeof File !== 'function') throw new Error('当前环境不支持图片压缩')
            const baseName = safeOutputBaseName(file.name)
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