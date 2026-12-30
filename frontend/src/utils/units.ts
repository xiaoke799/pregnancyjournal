/**
 * 记录单位偏好（2026-12-23 用户拍板 P3-74：体重 + 饮水 + 体温三项一起，键 pj-unit-prefs）。
 *
 * 口径（医疗/数据安全优先，单位只是展示层）：
 *   · 数据库永远存规范单位：体重 kg、饮水量 ml、体温 ℃ —— 统计 / 导出 / 备份 / 纪念册全部不变；
 *   · 只在「录入 / 展示 / 统计」按本机偏好换算：
 *       1 kg = 2 斤；1 L = 1000 ml；℉ = ℃ × 9/5 + 32；
 *   · 偏好存 localStorage 的 pj-unit-prefs（JSON：{weight,water,temp}），按设备走、不上云；
 *   · 老键 pj-weight-unit 仍兼容：读取时统一键没有就回退老键；写入时同步两个都写，老版本页面不崩。
 *   · 参考范围 / 就医阈值仍按 ℃、ml 的临床口径写死文案，不随单位改写（避免「37.3」被误换算成华氏）。
 *
 * 本文件是纯函数（不依赖 vue / DOM 全局），可在 node 里用 esbuild 转译后直接单测。
 */

import { formatRecordNumberWithPrecision, normalizeRecordPrecision, roundRecordValueWithPrecision } from './record-precision-core'

export type WeightUnit = 'kg' | 'jin'
export type WaterUnit = 'ml' | 'l'
export type TempUnit = 'c' | 'f'

export interface UnitPrefs {
  weight: WeightUnit
  water: WaterUnit
  temp: TempUnit
}

export const UNIT_PREFS_STORAGE_KEY = 'pj-unit-prefs'
/** 兼容 2026-12-23 早期只做体重单位时写下的老键（只读迁移 + 同步写入） */
export const LEGACY_WEIGHT_UNIT_STORAGE_KEY = 'pj-weight-unit'

export function defaultUnitPrefs(): UnitPrefs {
  return { weight: 'kg', water: 'ml', temp: 'c' }
}

/** 归一偏好：任何非法字段回落默认值，绝不把坏数据写进后续换算。 */
export function normalizeUnitPrefs(raw: unknown): UnitPrefs {
  const out = defaultUnitPrefs()
  if (!raw || typeof raw !== 'object') return out
  const o = raw as Record<string, unknown>
  const src = o.prefs && typeof o.prefs === 'object' ? (o.prefs as Record<string, unknown>) : o
  if (src.weight === 'kg' || src.weight === 'jin') out.weight = src.weight
  if (src.water === 'ml' || src.water === 'l') out.water = src.water
  if (src.temp === 'c' || src.temp === 'f') out.temp = src.temp
  return out
}

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      return localStorage.getItem(key)
    }
  } catch (e) { /* 隐私模式等读不到 localStorage，按默认单位 */ }
  return null
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(key, value)
    }
  } catch (e) { /* 写不下也不影响本次会话内的换算 */ }
}

/** 读本机偏好：优先 pj-unit-prefs；没有/损坏时回退老键 pj-weight-unit（迁移不丢用户已选斤）。 */
export function loadUnitPrefs(): UnitPrefs {
  const rawUnified = readStorage(UNIT_PREFS_STORAGE_KEY)
  if (rawUnified != null && rawUnified !== '') {
    try {
      const parsed = JSON.parse(rawUnified)
      if (parsed && typeof parsed === 'object') {
        const prefs = normalizeUnitPrefs(parsed)
        // 统一键里已有 weight 就用它；只有缺 weight 时才用老键补齐
        if (parsed.weight === 'kg' || parsed.weight === 'jin') return prefs
        const legacy = readStorage(LEGACY_WEIGHT_UNIT_STORAGE_KEY)
        if (legacy === 'jin') prefs.weight = 'jin'
        return prefs
      }
    } catch (e) { /* 损坏的 JSON：继续走老键 / 默认 */ }
  }
  const legacy = readStorage(LEGACY_WEIGHT_UNIT_STORAGE_KEY)
  const out = defaultUnitPrefs()
  if (legacy === 'jin') out.weight = 'jin'
  else if (legacy === 'kg') out.weight = 'kg'
  return out
}

/** 写偏好：与当前已存偏好合并后写 pj-unit-prefs；体重同步写老键兼容旧页面。 */
export function saveUnitPrefs(patch: Partial<UnitPrefs>): UnitPrefs {
  const cur = loadUnitPrefs()
  const next = normalizeUnitPrefs({ ...cur, ...(patch || {}) })
  writeStorage(UNIT_PREFS_STORAGE_KEY, JSON.stringify(next))
  writeStorage(LEGACY_WEIGHT_UNIT_STORAGE_KEY, next.weight)
  return next
}

function parseMeasure(v: unknown, max: number): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= max ? v : null
  if (typeof v === 'string') {
    const s = v.trim()
    if (!/^\d+(?:\.\d+)?$/.test(s)) return null
    const n = Number(s)
    return Number.isFinite(n) && n >= 0 && n <= max ? n : null
  }
  return null
}

/**
 * 输入框换算只消掉二进制浮点噪声（最多 6 位），**不按展示小数位 / 固定录入位数取舍**：
 * 否则编辑 61.255 kg 会被写成 61.26、切一次单位 61.26 kg ↔ 122.5 斤 还会悄悄丢 0.01 kg。
 */
function roundInputValue(v: number): number {
  if (!Number.isFinite(v)) return v
  const r = Number(v.toFixed(6))
  return Object.is(r, -0) ? 0 : r
}

/* ---------------- 体重（规范 kg ↔ kg / 斤） ---------------- */
/** precision 省略时保留旧合同的 1 位（单位换算纯函数）；展示调用方传当前小数位偏好 */
export function toDisplayWeight(kg: number | string | null | undefined, unit: WeightUnit = 'kg', precision: number = 1): number | null {
  const n = parseMeasure(kg, 1000)
  if (n == null) return null
  const p = normalizeRecordPrecision(precision)
  return roundRecordValueWithPrecision(n * (unit === 'jin' ? 2 : 1), p)
}
/** 编辑 / 切换单位时回显输入框：只换算单位，不按展示小数位舍入（保留原值精度，最多消到 6 位浮点噪声） */
export function toInputWeight(kg: number | string | null | undefined, unit: WeightUnit = 'kg'): number | null {
  const n = parseMeasure(kg, 1000)
  if (n == null) return null
  return roundInputValue(n * (unit === 'jin' ? 2 : 1))
}
export function fromDisplayWeight(value: number | string | null | undefined, unit: WeightUnit = 'kg'): number | null {
  const n = parseMeasure(value, 10000)
  if (n == null) return null
  // 原值精度优先：只消浮点噪声（如 121.11 斤 → 60.555 kg），不再固定砍到 2 位
  const kg = roundInputValue(n / (unit === 'jin' ? 2 : 1))
  if (!Number.isFinite(kg) || kg < 0 || kg > 1000) return null
  return kg
}

/* ---------------- 饮水（规范 ml ↔ ml / L） ---------------- */
/** precision 省略时沿用旧合同：ml 取整、L 两位小数；展示调用方传当前小数位偏好 */
export function toDisplayWater(ml: number | string | null | undefined, unit: WaterUnit = 'ml', precision: number = unit === 'l' ? 2 : 0): number | null {
  const n = parseMeasure(ml, 100000)
  if (n == null) return null
  const p = normalizeRecordPrecision(precision)
  return roundRecordValueWithPrecision(unit === 'l' ? n / 1000 : n, p)
}
/** 编辑 / 输入框回显：只换算单位，不按展示小数位取整（1500.6 ml ↔ 1.5006 L） */
export function toInputWater(ml: number | string | null | undefined, unit: WaterUnit = 'ml'): number | null {
  const n = parseMeasure(ml, 100000)
  if (n == null) return null
  return roundInputValue(unit === 'l' ? n / 1000 : n)
}
export function fromDisplayWater(value: number | string | null | undefined, unit: WaterUnit = 'ml'): number | null {
  const n = parseMeasure(value, 100000)
  if (n == null) return null
  // 原值精度优先：只消浮点噪声（0.333 L → 333 ml），不把 1500.6 ml 悄悄取成 1501
  const ml = roundInputValue(unit === 'l' ? n * 1000 : n)
  if (!Number.isFinite(ml) || ml < 0 || ml > 100000) return null
  return ml
}

/* ---------------- 体温（规范 ℃ ↔ ℃ / ℉） ---------------- */
/** precision 省略时保留旧合同的 1 位；展示调用方传当前小数位偏好 */
export function toDisplayTemp(c: number | string | null | undefined, unit: TempUnit = 'c', precision: number = 1): number | null {
  const n = parseMeasure(c, 200)
  if (n == null) return null
  const p = normalizeRecordPrecision(precision)
  return roundRecordValueWithPrecision(unit === 'f' ? n * 9 / 5 + 32 : n, p)
}
/** 编辑 / 输入框回显：只换算单位，不按展示小数位取值（36.55 ℃ ↔ 97.79 ℉） */
export function toInputTemp(c: number | string | null | undefined, unit: TempUnit = 'c'): number | null {
  const n = parseMeasure(c, 200)
  if (n == null) return null
  return roundInputValue(unit === 'f' ? n * 9 / 5 + 32 : n)
}
export function fromDisplayTemp(value: number | string | null | undefined, unit: TempUnit = 'c'): number | null {
  const n = parseMeasure(value, 500)
  if (n == null) return null
  // 原值精度优先：只消浮点噪声（97.79 ℉ → 36.55 ℃），不再固定砍到 1 位
  const c = roundInputValue(unit === 'f' ? (n - 32) * 5 / 9 : n)
  if (!Number.isFinite(c) || c < 0 || c > 200) return null
  return c
}

/* ---------------- 展示文本 / 标签 / 范围 / 提示 ---------------- */
export function unitLabel(metric: 'weight' | 'water' | 'temp', prefs: UnitPrefs = loadUnitPrefs()): string {
  if (metric === 'weight') return prefs.weight === 'jin' ? '斤' : 'kg'
  if (metric === 'water') return prefs.water === 'l' ? 'L' : 'ml'
  return prefs.temp === 'f' ? '℉' : '℃'
}

/**
 * 展示文本：precision 省略时沿用旧合同默认精度（体重 1 位、饮水 ml 0 位 / L 2 位、体温 1 位）；
 * 页面展示层按本机小数位偏好显式传 recordPrecision.value，录入框不要传偏好（避免把原值取舍后写回库）。
 */
export function formatWeightDisplay(kg: number | string | null | undefined, unit: WeightUnit = 'kg', precision: number = 1): string {
  const p = normalizeRecordPrecision(precision)
  const v = toDisplayWeight(kg, unit, p)
  if (v == null) return ''
  return `${formatRecordNumberWithPrecision(v, p)} ${unit === 'jin' ? '斤' : 'kg'}`
}
export function formatWaterDisplay(ml: number | string | null | undefined, unit: WaterUnit = 'ml', precision: number = unit === 'l' ? 2 : 0): string {
  const p = normalizeRecordPrecision(precision)
  const v = toDisplayWater(ml, unit, p)
  if (v == null) return ''
  return `${formatRecordNumberWithPrecision(v, p)} ${unit === 'l' ? 'L' : 'ml'}`
}
export function formatTempDisplay(c: number | string | null | undefined, unit: TempUnit = 'c', precision: number = 1): string {
  const p = normalizeRecordPrecision(precision)
  const v = toDisplayTemp(c, unit, p)
  if (v == null) return ''
  return `${formatRecordNumberWithPrecision(v, p)} ${unit === 'f' ? '℉' : '℃'}`
}

export function waterInputBounds(unit: WaterUnit = 'ml'): { min: number; max: number; step: number; placeholder: string } {
  return unit === 'l'
    ? { min: 0, max: 5, step: 0.1, placeholder: '如：1.5' }
    : { min: 0, max: 5000, step: 50, placeholder: '如：1500' }
}
export function tempInputBounds(unit: TempUnit = 'c'): { min: number; max: number; step: number; placeholder: string } {
  return unit === 'f'
    ? { min: 95, max: 107.6, step: 0.1, placeholder: '如：97.7' }
    : { min: 35, max: 42, step: 0.1, placeholder: '如：36.5' }
}

/** 饮水建议文案：ml / L 换算后保持临床口径（孕早期 1500~1700 ml、孕中晚期 1700 ml，膳食指南 2022）。 */
export function waterAdvice(unit: WaterUnit = 'ml'): string {
  if (unit === 'l') {
    return '孕期每日饮水建议：孕早期约 1.5~1.7 L，孕中晚期约 1.7 L（《中国居民膳食指南（2022）》）；出汗多或天热可适当增加'
  }
  return '孕期每日饮水建议：孕早期约 1500~1700 ml，孕中晚期约 1700 ml（《中国居民膳食指南（2022）》）；出汗多或天热可适当增加'
}

/** 体温提示固定按 ℃ 写（就医阈值 37.3℃ / 38℃ 不随单位换算，避免误读）。 */
export function tempAdvice(): string {
  return '孕期基础体温可较平时略高（约 0.3~0.5℃）；腋温 ≥37.3℃ 建议复测，≥38℃ 或伴寒战、咽痛等不适请及时就医（阈值按 ℃ 计）'
}