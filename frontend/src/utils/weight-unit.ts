/**
 * 体重单位偏好（2026-12-23 用户反馈 1：「体重的重量单位不能自定义，有时候要转化才方便填入」）。
 *
 * 口径：
 *   · 数据库 daily_record.weight 永远存 kg（历史数据 / 统计 / 备份 / 导出 / 纪念册口径全部不变）；
 *   · 只在「录入 / 展示 / 统计」按当前设备偏好换算：1 kg = 2 斤；
 *   · 偏好存 localStorage（键 pj-weight-unit），跟「管理记录项」的隐藏偏好一样按设备走，不上云、互不影响；
 *   · P3-74 起三项单位统一写 pj-unit-prefs（见 utils/units.ts），本文件保留旧键与旧导出兼容老页面。
 */
import { ref, computed } from 'vue'
import {
  loadUnitPrefs,
  saveUnitPrefs,
  toDisplayWeight,
  toInputWeight,
  fromDisplayWeight,
  formatWeightDisplay as formatWeightByUnit,
  UNIT_PREFS_STORAGE_KEY,
  type WeightUnit as UnitWeightUnit,
} from './units'

export type WeightUnit = UnitWeightUnit

export const WEIGHT_UNIT_STORAGE_KEY = 'pj-weight-unit'
export const WEIGHT_UNIT_OPTIONS: Array<{ value: WeightUnit; label: string }> = [
  { value: 'kg', label: 'kg' },
  { value: 'jin', label: '斤' },
]

function normalizeUnit(unit: unknown): WeightUnit {
  return unit === 'jin' ? 'jin' : 'kg'
}

function readStoredUnit(): WeightUnit {
  return loadUnitPrefs().weight
}

export const weightUnit = ref<WeightUnit>(readStoredUnit())
export const weightUnitLabel = computed(() => (weightUnit.value === 'jin' ? '斤' : 'kg'))

/** 1 kg 等于当前单位下多少（kg=1，斤=2） */
export function weightFactor(unit: WeightUnit = weightUnit.value): number {
  return normalizeUnit(unit) === 'jin' ? 2 : 1
}

export function setWeightUnit(unit: WeightUnit) {
  if (unit !== 'kg' && unit !== 'jin') return
  const next: WeightUnit = unit
  weightUnit.value = next
  try {
    saveUnitPrefs({ weight: next })
  } catch (e) { /* 存不下也不影响本次会话内的换算 */ }
}

// 同一台设备的另一个标签页切了单位 → 当前页跟着变（与 record-visibility 同一套 storage 同步）
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === WEIGHT_UNIT_STORAGE_KEY || e.key === UNIT_PREFS_STORAGE_KEY || e.key === null) {
      // localStorage.clear() 时 key 为 null：重新读一次（读不到回落 kg），不能保留内存里的旧值
      if (e.key === null) {
        weightUnit.value = readStoredUnit()
      } else if (e.key === WEIGHT_UNIT_STORAGE_KEY) {
        weightUnit.value = e.newValue === 'jin' ? 'jin' : 'kg'
      } else {
        let next: WeightUnit = 'kg'
        try {
          const parsed = JSON.parse(e.newValue || '{}')
          next = parsed && parsed.weight === 'jin' ? 'jin' : 'kg'
        } catch (err) { next = 'kg' }
        weightUnit.value = next
      }
    }
  })
}

/**
 * 严格非负十进制解析（兼容旧行为）：空串 / 布尔 / 数组 / 对象 / 十六进制 / 负数一律 null。
 * 默认沿用旧合同 1 位小数（展示层按本机记录精度偏好显式传第三个参数 recordPrecision.value）；
 * 录入 / 编辑回填改用 weightInputDisplay：只换算单位，不按展示小数位取舍后写回库。
 */
export function weightDisplay(kg: number | string | null | undefined, unit: WeightUnit = weightUnit.value, precision: number = 1): number | null {
  return toDisplayWeight(kg, normalizeUnit(unit), precision)
}

/**
 * 编辑 / 切换单位时的输入框回显：只换算单位、不按展示小数位偏好舍入。
 * 例：61.25 kg ↔ 122.5 斤；61.26 kg ↔ 122.52 斤（旧实现按 1 位小数会把 122.52 舍成 122.5）。
 */
export function weightInputDisplay(kg: number | string | null | undefined, unit: WeightUnit = weightUnit.value): number | null {
  return toInputWeight(kg, normalizeUnit(unit))
}

/** 当前单位的输入值 → kg（只消浮点噪声、不改写用户输入的精度；空白 / 非法输入返回 null 而不是 0） */
export function weightToKg(value: number | string | null | undefined, unit: WeightUnit = weightUnit.value): number | null {
  return fromDisplayWeight(value, normalizeUnit(unit))
}

/** 展示文本：如 "60.2 kg" / "120.4 斤"；没有值返回空串。precision 默认 1 位，展示层显式传本机偏好 */
export function formatWeightDisplay(kg: number | string | null | undefined, unit: WeightUnit = weightUnit.value, precision: number = 1): string {
  return formatWeightByUnit(kg, normalizeUnit(unit), precision)
}

/** 输入框范围（按单位给合理区间，避免斤显示成 30~200 明显不对） */
export function weightInputBounds(unit: WeightUnit = weightUnit.value): { min: number; max: number } {
  return normalizeUnit(unit) === 'jin' ? { min: 60, max: 400 } : { min: 30, max: 200 }
}

/** 输入框步进：斤的 0.2 斤 = 0.1 kg，避免 0.1 斤换来换去出现 0.05 kg 的浮点尾巴 */
export function weightInputStep(unit: WeightUnit = weightUnit.value): number {
  return normalizeUnit(unit) === 'jin' ? 0.2 : 0.1
}