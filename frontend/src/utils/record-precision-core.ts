/**
 * 记录数值小数位偏好的纯函数核心（不依赖 vue / DOM / localStorage）。
 *
 * 供 units.ts 等纯函数工具复用，也供 record-precision.ts 的响应式偏好层调用；
 * 本文件不注册任何 storage 监听，避免纯工具在 node 单测里产生额外副作用。
 */

export const RECORD_PRECISION_VALUES = [0, 1, 2, 3] as const
export type RecordPrecision = (typeof RECORD_PRECISION_VALUES)[number]

export const DEFAULT_RECORD_PRECISION: RecordPrecision = 2

export const RECORD_PRECISION_OPTIONS: Array<{ value: RecordPrecision; label: string }> = [
  { value: 0, label: '整数' },
  { value: 1, label: '1 位' },
  { value: 2, label: '2 位' },
  { value: 3, label: '3 位' },
]

/** 仅接受 0–3 的整数或对应数字字符串；布尔、空串、越界、小数一律回落默认值 */
export function normalizeRecordPrecision(raw: unknown): RecordPrecision {
  let n: number | null = null
  if (typeof raw === 'number') n = raw
  else if (typeof raw === 'string' && /^[0-3]$/.test(raw.trim())) n = Number(raw.trim())
  if (n === 0 || n === 1 || n === 2 || n === 3) return n
  return DEFAULT_RECORD_PRECISION
}

/** 严格十进制解析：只认有限 number 或普通十进制字符串；空串 / 布尔 / 数组 / 十六进制 / 科学计数 / NaN 一律 null */
export function parseRecordNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const s = value.trim()
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return null
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * 按指定小数位四舍五入；非法输入返回 null，不伪装成 0。
 * 基于十进制容差（toPrecision(15)）避免 1.005 被二进制浮点舍成 1.00。
 */
export function roundRecordValueWithPrecision(value: unknown, precision: unknown): number | null {
  const n = parseRecordNumber(value)
  if (n == null) return null
  const p = normalizeRecordPrecision(precision)
  const factor = 10 ** p
  const scaled = n * factor
  const normalized = Number.isFinite(scaled) ? Number(scaled.toPrecision(15)) : scaled
  const rounded = (normalized < 0 ? -1 : 1) * Math.round(Math.abs(normalized)) / factor
  if (!Number.isFinite(rounded)) return Number.isFinite(n) ? n : null
  return Object.is(rounded, -0) ? 0 : rounded
}

/**
 * 展示文本：最多保留指定小数位，四舍五入，末尾 0 不补（60.20 → "60.2"，60.00 → "60"）。
 * 非法输入返回空串，由调用方决定是否显示 "--"。
 */
export function formatRecordNumberWithPrecision(value: unknown, precision: unknown): string {
  const p = normalizeRecordPrecision(precision)
  const r = roundRecordValueWithPrecision(value, p)
  if (r == null) return ''
  const s = r.toFixed(p)
  if (!s.includes('.')) return s
  return s.replace(/0+$/, '').replace(/\.$/, '')
}