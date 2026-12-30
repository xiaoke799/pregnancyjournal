/**
 * 孕囊大小（三径）与平均直径的前端口径（2026-12-25，v0.0.40）。
 *
 * 后端 services/gestational-sac.js 是同一口径的真源：
 *   · 记录页可直接填报告单上的「长 × 宽 × 高」（如 14×13×10 mm），保存为 gestational_sac_size；
 *   · 平均直径 gestational_sac 自动按所填径线求均值（保留 1 位小数），旧记录/只量单值仍可手填；
 *   · 填 2 或 3 个径线即算「大小」；只填 1 个不算，提示改填平均直径。
 */

import { formatRecordNumber } from './record-precision'

export const SAC_SIZE_MAX_MM = 120

export type SacDim = number | null | undefined

function validDims(dims: SacDim[]): { nums: number[]; invalid: boolean } {
  const nums: number[] = []
  let invalid = false
  for (const raw of dims) {
    if (raw === null || raw === undefined || (raw as unknown) === '') continue
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0 || n > SAC_SIZE_MAX_MM) {
      invalid = true
      continue
    }
    nums.push(n)
  }
  return { nums, invalid }
}

/** 已填且合法的径线个数（0～3） */
export function sacDimsCount(...dims: SacDim[]): number {
  return validDims(dims).nums.length
}

/** 是否有填了但不合法（≤0 / >120 / 非数字）的径线 */
export function sacDimsInvalid(...dims: SacDim[]): boolean {
  return validDims(dims).invalid
}

/** 三径均值（mm，1 位小数）；不足 2 个合法径线或有非法值 ⇒ null */
export function sacMeanFromDims(...dims: SacDim[]): number | null {
  const { nums, invalid } = validDims(dims)
  if (invalid || nums.length < 2 || nums.length > 3) return null
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10
}

/** 规范化大小文本（如 14×13×10）；不足 2 个合法径线或有非法值 ⇒ null */
export function sacSizeFromDims(...dims: SacDim[]): string | null {
  const { nums, invalid } = validDims(dims)
  if (invalid || nums.length < 2 || nums.length > 3) return null
  return nums.map((n) => String(n)).join('×')
}

/** 把后端/报告单存的大小文本（14×13×10）解析成「长/宽/高」三个输入值；解析不了返回 [null,null,null] */
export function parseSacSize(size?: string | null): [number | null, number | null, number | null] {
  const empty: [number | null, number | null, number | null] = [null, null, null]
  if (!size) return empty
  const s = String(size).trim().replace(/\s*(?:mm|毫米)\s*$/i, '').replace(/\s+/g, '')
  if (!s) return empty
  const parts = s.split(/[xX*＊×]/)
  if (parts.length < 2 || parts.length > 3) return empty
  const nums: number[] = []
  for (const p of parts) {
    if (!/^\d+(?:\.\d+)?$/.test(p)) return empty
    const n = Number(p)
    if (!Number.isFinite(n) || n <= 0 || n > SAC_SIZE_MAX_MM) return empty
    nums.push(n)
  }
  return [nums[0] ?? null, nums[1] ?? null, nums[2] ?? null]
}

/** 记录列表 / 首页预览用的短文案：优先显示原始大小，没有大小再显示平均直径（小数位跟随本机偏好） */
export function sacDisplay(size?: string | null, mean?: number | string | null): string {
  if (size) return `${size} mm`
  if (mean != null && mean !== '') {
    const m = formatRecordNumber(mean) || String(mean)
    return `${m} mm`
  }
  return ''
}

/** 详情提示用完整文案：大小 + 平均直径 */
export function sacFullDisplay(size?: string | null, mean?: number | string | null): string {
  if (size && mean != null && mean !== '') return `${size} mm（平均 ${formatRecordNumber(mean) || String(mean)} mm）`
  return sacDisplay(size, mean)
}