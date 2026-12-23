/**
 * 体重单位偏好（2026-12-23 用户反馈 1：「体重的重量单位不能自定义，有时候要转化才方便填入」）。
 *
 * 口径：
 *   · 数据库 daily_record.weight 永远存 kg（历史数据 / 统计 / 备份 / 导出 / 纪念册口径全部不变）；
 *   · 只在「录入 / 展示 / 统计」按当前设备偏好换算：1 kg = 2 斤；
 *   · 偏好存 localStorage（键 pj-weight-unit），跟「管理记录项」的隐藏偏好一样按设备走，不上云、互不影响。
 */
import { computed, ref } from 'vue'

export type WeightUnit = 'kg' | 'jin'

export const WEIGHT_UNIT_STORAGE_KEY = 'pj-weight-unit'
export const WEIGHT_UNIT_OPTIONS: Array<{ value: WeightUnit; label: string }> = [
  { value: 'kg', label: 'kg' },
  { value: 'jin', label: '斤' },
]

function readStoredUnit(): WeightUnit {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(WEIGHT_UNIT_STORAGE_KEY) === 'jin') return 'jin'
  } catch (e) { /* 隐私模式等读不到 localStorage，就当默认 kg */ }
  return 'kg'
}

export const weightUnit = ref<WeightUnit>(readStoredUnit())
export const weightUnitLabel = computed(() => (weightUnit.value === 'jin' ? '斤' : 'kg'))

/** 1 kg 等于当前单位下多少（kg=1，斤=2） */
export function weightFactor(unit: WeightUnit = weightUnit.value): number {
  return unit === 'jin' ? 2 : 1
}

export function setWeightUnit(unit: WeightUnit) {
  if (unit !== 'kg' && unit !== 'jin') return
  const next: WeightUnit = unit
  weightUnit.value = next
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, next)
  } catch (e) { /* 存不下也不影响本次会话内的换算 */ }
}

// 同一台设备的另一个标签页切了单位 → 当前页跟着变（与 record-visibility 同一套 storage 同步）
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === WEIGHT_UNIT_STORAGE_KEY || e.key === null) {
      // localStorage.clear() 时 key 为 null：重新读一次（读不到回落 kg），不能保留内存里的旧值
      weightUnit.value = e.key === null ? readStoredUnit() : (e.newValue === 'jin' ? 'jin' : 'kg')
    }
  })
}

/** 严格非负十进制解析：空串 / 空白 / 布尔 / 数组 / 对象 / 十六进制 / 科学计数 / Infinity / 负数一律 null。 */
function parseWeightNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null
  if (typeof v === 'string') {
    const s = v.trim()
    if (!/^\d+(?:\.\d+)?$/.test(s)) return null
    const n = Number(s)
    return Number.isFinite(n) && n >= 0 ? n : null
  }
  return null
}

function roundTo(v: number, digits: number): number {
  const p = 10 ** digits
  return Math.round(v * p) / p
}

/** kg → 当前单位的展示 / 输入值（保留 1 位小数；空值 / 非法 / 负数 / 超 1000kg 返回 null） */
export function weightDisplay(kg: number | null | undefined, unit: WeightUnit = weightUnit.value): number | null {
  const n = parseWeightNumber(kg)
  if (n == null || n > 1000) return null
  return roundTo(n * weightFactor(unit), 1)
}

/** 当前单位的输入值 → kg（保留 2 位小数：斤换算回 kg 可能是 0.05 的倍数；空白 / 非法输入返回 null 而不是 0） */
export function weightToKg(value: number | string | null | undefined, unit: WeightUnit = weightUnit.value): number | null {
  const n = parseWeightNumber(value)
  if (n == null) return null
  const kg = roundTo(n / weightFactor(unit), 2)
  if (!Number.isFinite(kg) || kg < 0 || kg > 1000) return null
  return kg
}

/** 展示文本：如 "60.2 kg" / "120.4 斤"；没有值返回空串 */
export function formatWeightDisplay(kg: number | null | undefined, unit: WeightUnit = weightUnit.value): string {
  const v = weightDisplay(kg, unit)
  if (v == null) return ''
  return `${v} ${unit === 'jin' ? '斤' : 'kg'}`
}

/** 输入框范围（按单位给合理区间，避免斤显示成 30~200 明显不对） */
export function weightInputBounds(unit: WeightUnit = weightUnit.value): { min: number; max: number } {
  return unit === 'jin' ? { min: 60, max: 400 } : { min: 30, max: 200 }
}