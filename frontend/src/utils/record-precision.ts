/**
 * 记录数值小数位偏好（2026-12-27 用户需求：设置里增加记录数据保留位数）。
 *
 * 口径（医疗/数据安全优先）：
 *   · 只影响本机展示与统计展示：记录列表、今日预览、首页宫格、统计卡片/图表 tooltip/明细表、
 *     自定义数值记录；库内 daily_record 永远保存原始数值，导出 / 备份 / 纪念册口径不变；
 *   · 偏好存 localStorage 的 pj-record-precision（'0' | '1' | '2' | '3'），按设备走、不上云；
 *   · 默认 2 位：既保留化验单常见的 2 位小数（TSH / S-D 等），又让末尾 0 不显示，
 *     不会把整数或 1 位小数显示成 "60.00"；
 *   · 四舍五入（基于十进制容差，避免 1.005 被二进制浮点舍成 1.00），最多保留 N 位，
 *     末尾 0 不补；选 0 位即取整；
 *   · 非法存储值 / 读不到 localStorage 一律回落默认 2 位，绝不把坏值带进展示层；
 *   · 纯函数核心在 record-precision-core.ts（无 vue / 无 storage 监听），本文件只负责响应式偏好与存储同步。
 */
import { ref } from 'vue'
import {
  DEFAULT_RECORD_PRECISION,
  RECORD_PRECISION_OPTIONS,
  RECORD_PRECISION_VALUES,
  formatRecordNumberWithPrecision,
  normalizeRecordPrecision,
  parseRecordNumber,
  roundRecordValueWithPrecision,
  type RecordPrecision,
} from './record-precision-core'

export {
  DEFAULT_RECORD_PRECISION,
  RECORD_PRECISION_OPTIONS,
  RECORD_PRECISION_VALUES,
  normalizeRecordPrecision,
  parseRecordNumber,
}
export type { RecordPrecision }

export const RECORD_PRECISION_STORAGE_KEY = 'pj-record-precision'

export function loadRecordPrecision(): RecordPrecision {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const raw = localStorage.getItem(RECORD_PRECISION_STORAGE_KEY)
      if (raw != null && raw !== '') return normalizeRecordPrecision(raw)
    }
  } catch (e) { /* 隐私模式等读不到 localStorage：按默认 2 位 */ }
  return DEFAULT_RECORD_PRECISION
}

function writeStorage(value: RecordPrecision): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(RECORD_PRECISION_STORAGE_KEY, String(value))
    }
  } catch (e) { /* 写不下也不影响本次会话内的显示 */ }
}

export const recordPrecision = ref<RecordPrecision>(loadRecordPrecision())

export function setRecordPrecision(value: unknown): RecordPrecision {
  const next = normalizeRecordPrecision(value)
  recordPrecision.value = next
  writeStorage(next)
  return next
}

/** 同步存储值（供 storage 事件与测试复用） */
export function syncRecordPrecisionFromStorage(): RecordPrecision {
  recordPrecision.value = loadRecordPrecision()
  return recordPrecision.value
}

// 同一台设备的另一个标签页改了小数位 → 当前页立即跟着刷新（与 record-visibility / 单位偏好同一套）
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === RECORD_PRECISION_STORAGE_KEY || e.key === null) syncRecordPrecisionFromStorage()
  })
}

/**
 * 按当前偏好（或显式 precision）四舍五入；在 computed / render 里读取会建立响应式依赖。
 * 非法输入返回 null，不伪装成 0。
 */
export function roundRecordValue(value: unknown, precision?: unknown): number | null {
  const p = precision === undefined ? recordPrecision.value : precision
  return roundRecordValueWithPrecision(value, p)
}

/**
 * 展示文本：最多保留当前偏好（或显式 precision）的小数位，四舍五入，末尾 0 不补。
 * 非法输入返回空串，由调用方决定是否显示 "--"。
 */
export function formatRecordNumber(value: unknown, precision?: unknown): string {
  const p = precision === undefined ? recordPrecision.value : precision
  return formatRecordNumberWithPrecision(value, p)
}