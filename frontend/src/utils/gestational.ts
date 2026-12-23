/** 孕程记 - 孕周计算前端工具。 */

import dayjs, { Dayjs } from 'dayjs'

export interface GestationalAge {
  weeks: number
  days: number
  totalDays: number
  daysUntilDue: number
  trimester: string
  /** 孕期阶段标识 */
  stageKey: 'preparing' | 'early' | 'mid' | 'late' | 'nursing' | 'unknown'
  /** 是否已过预产期 */
  isOverdue: boolean
  /** 是否在孕前（LMP之前） */
  isPrePregnancy: boolean
}

/** 基于 LMP 计算孕周。 */
export function calculateGestationalAge(lmpDate: Dayjs | string): GestationalAge {
  // 运行时脏值（undefined/null/空白串）不能交给 dayjs —— dayjs(undefined) 会变成「现在」。
  if (lmpDate == null || (typeof lmpDate === 'string' && !lmpDate.trim())) {
    return {
      weeks: 0, days: 0, totalDays: 0, daysUntilDue: 0,
      trimester: '孕早期', stageKey: 'unknown', isOverdue: false, isPrePregnancy: false,
    }
  }
  const lmp = dayjs(lmpDate)
  // 🔴 无效日期（空串 / 历史脏数据 / 导入的异常值）不能一路算下去：
  // dayjs(invalid).diff() 是 NaN，最后界面显示「NaN 周」，而且 isPrePregnancy 之类的
  // 比较全为 false，会把用户静默塞进「孕早期」。这里统一给一个零值 + unknown。
  if (!lmp.isValid()) {
    return {
      weeks: 0, days: 0, totalDays: 0, daysUntilDue: 0,
      trimester: '孕早期', stageKey: 'unknown', isOverdue: false, isPrePregnancy: false,
    }
  }
  const today = dayjs()
  const totalDays = today.diff(lmp, 'day')
  const weeks = Math.floor(totalDays / 7)
  const days = totalDays % 7
  const dueDate = lmp.add(280, 'day')
  const daysUntilDue = dueDate.diff(today, 'day')
  const isOverdue = daysUntilDue < 0
  const isPrePregnancy = totalDays < 0

  let trimester = '孕早期'
  let stageKey: GestationalAge['stageKey'] = 'unknown'
  if (isPrePregnancy) {
    trimester = '备孕期'
    stageKey = 'preparing'
  } else if (isOverdue) {
    trimester = '预产期后'
    stageKey = 'nursing'
  } else if (weeks >= 28) {
    trimester = '孕晚期'
    stageKey = 'late'
  } else if (weeks >= 14) {
    // 产科分期：早期妊娠 ≤13 周+6，中期 14~27 周+6，晚期 ≥28 周
    // （《孕前和孕期保健指南（2018）》分期；与饮食页 currentStage、FoodSafetyCard 标签、导出分期一致）。
    // 旧写法 weeks >= 13 会把孕 13 周整周（13+0~13+6）误标成孕中期。
    trimester = '孕中期'
    stageKey = 'mid'
  } else {
    stageKey = 'early'
  }

  return { weeks, days, totalDays, daysUntilDue, trimester, stageKey, isOverdue, isPrePregnancy }
}

/**
 * **指定日期当天**的孕周（历史日期展示用，不跟着「今天」走）。
 *
 * 🔴 为什么不能复用 calculateGestationalAge()：它算的是「今天 - LMP」，把它套在
 * 历史日期上，等于把**日记那天当成末次月经** —— 每条日记都会显示「孕0周」，
 * 越老的日记周数越大（2026-12-11 实测：9月26日的日记显示「孕10周」，真实是孕3周）。
 * 日记住的是「那天怀孕多久」，参照系是 entry_date，不是今天。
 *
 * @returns beforePregnancy=true 表示这天还在 LMP 之前（早于末次月经，正常不该有记录）
 */
export function gestationalAgeOn(lmpDate: Dayjs | string, onDate: Dayjs | string): {
  weeks: number
  days: number
  totalDays: number
  beforePregnancy: boolean
  valid: boolean
} {
  const lmp = dayjs(lmpDate).startOf('day')
  const on = dayjs(onDate).startOf('day')
  if (!lmp.isValid() || !on.isValid()) {
    return { weeks: 0, days: 0, totalDays: 0, beforePregnancy: false, valid: false }
  }
  const totalDays = on.diff(lmp, 'day')
  if (totalDays < 0) {
    return { weeks: 0, days: 0, totalDays: 0, beforePregnancy: true, valid: true }
  }
  return {
    weeks: Math.floor(totalDays / 7),
    days: totalDays % 7,
    totalDays,
    beforePregnancy: false,
    valid: true,
  }
}

/** 根据预产期直接计算孕周（实时修正核心函数）。 */
export function calculateGestationalAgeFromDueDate(dueDateStr: string): GestationalAge {
  if (typeof dueDateStr !== 'string' || !dueDateStr.trim()) {
    return {
      weeks: 0, days: 0, totalDays: 0, daysUntilDue: 0,
      trimester: '孕早期', stageKey: 'unknown', isOverdue: false, isPrePregnancy: false,
    }
  }
  const dueDate = dayjs(dueDateStr)
  if (!dueDate.isValid()) {
    return {
      weeks: 0, days: 0, totalDays: 0, daysUntilDue: 0,
      trimester: '孕早期', stageKey: 'unknown', isOverdue: false, isPrePregnancy: false,
    }
  }
  const today = dayjs()
  const daysUntilDue = dueDate.diff(today, 'day')
  // 从预产期倒推 LMP（280天）
  const lmp = dueDate.subtract(280, 'day')
  const totalDays = today.diff(lmp, 'day')
  const weeks = Math.floor(totalDays / 7)
  const days = totalDays % 7
  const isOverdue = daysUntilDue < 0
  const isPrePregnancy = totalDays < 0

  let trimester = '孕早期'
  let stageKey: GestationalAge['stageKey'] = 'unknown'
  if (isPrePregnancy) {
    trimester = '备孕期'
    stageKey = 'preparing'
  } else if (isOverdue) {
    trimester = '预产期后'
    stageKey = 'nursing'
  } else if (weeks >= 28) {
    trimester = '孕晚期'
    stageKey = 'late'
  } else if (weeks >= 14) {
    // 产科分期：早期妊娠 ≤13 周+6，中期 14~27 周+6，晚期 ≥28 周
    // （《孕前和孕期保健指南（2018）》分期；与饮食页 currentStage、FoodSafetyCard 标签、导出分期一致）。
    // 旧写法 weeks >= 13 会把孕 13 周整周（13+0~13+6）误标成孕中期。
    trimester = '孕中期'
    stageKey = 'mid'
  } else {
    stageKey = 'early'
  }

  return { weeks, days, totalDays, daysUntilDue, trimester, stageKey, isOverdue, isPrePregnancy }
}

/**
 * 日历阶段标注：指定日期属于 备孕期外空白 / 孕早期 / 孕中期 / 孕晚期 / 预产期。
 *
 * 口径与 calculateGestationalAge 一致：早期 ≤13+6 周、中期 14~27+6 周、晚期 ≥28 周；
 * 优先按预产期倒推 280 天，预产期缺失或非法时回退到 LMP（不能因为 due_date 是脏数据
 * 就整月都不上色）。目标日期在 LMP 之前或超过 42 周+6 返回空串。
 */
export function pregnancyStageLabelOn(
  targetDate: Dayjs | string,
  lmpDate: Dayjs | string | null | undefined,
  dueDate?: Dayjs | string | null,
): '' | '孕早期' | '孕中期' | '孕晚期' | '预产期' {
  const target = dayjs(targetDate).startOf('day')
  if (!target.isValid()) return ''

  const due = dueDate ? dayjs(dueDate).startOf('day') : null
  const lmp = lmpDate ? dayjs(lmpDate).startOf('day') : null
  let referenceLmp: Dayjs | null = null

  if (due && due.isValid()) {
    if (target.isSame(due, 'day')) return '预产期'
    referenceLmp = due.subtract(280, 'day')
  } else if (lmp && lmp.isValid()) {
    if (target.isSame(lmp.add(280, 'day'), 'day')) return '预产期'
    referenceLmp = lmp
  }
  if (!referenceLmp) return ''

  const totalDays = target.diff(referenceLmp, 'day')
  if (totalDays < 0) return ''
  const weeks = Math.floor(totalDays / 7)
  if (weeks < 14) return '孕早期'
  if (weeks < 28) return '孕中期'
  if (weeks <= 42) return '孕晚期'
  return ''
}

/**
 * 计算某个日期对应的孕周（2026-12-23：HCG 记录的孕周自动填入）。
 * 口径与 pregnancyStageLabelOn 一致：优先按预产期反推末次月经（预产期 - 280 天），没有预产期再退回末次月经。
 * 返回 decimal 为「周 + 天/7」保留 1 位小数（如 6 周 3 天 → 6.4），供 hcg_weeks 这类可含小数的字段使用；
 * 日期早于末次月经 / 晚于 42 周 / 档案缺少两个日期时 valid=false（调用方不要自动填）。
 */
export function gestationalAgeForPregnancyOn(
  pregnancy: { last_period_date?: string | null; due_date?: string | null } | null | undefined,
  onDate: dayjs.ConfigType,
): { weeks: number; days: number; decimal: number; valid: boolean; beforePregnancy: boolean } {
  const invalid = { weeks: 0, days: 0, decimal: 0, valid: false, beforePregnancy: false }
  if (!pregnancy) return invalid
  let referenceLmp: dayjs.Dayjs | null = null
  const due = pregnancy.due_date ? dayjs(pregnancy.due_date).startOf('day') : null
  const lmp = pregnancy.last_period_date ? dayjs(pregnancy.last_period_date).startOf('day') : null
  if (due && due.isValid()) referenceLmp = due.subtract(280, 'day')
  else if (lmp && lmp.isValid()) referenceLmp = lmp
  if (!referenceLmp) return invalid

  // doc: onDate 允许 dayjs 支持的任意输入（number / Date / null…），先统一成有效的 Dayjs 再算
  const target = onDate == null ? null : dayjs(onDate)
  if (!target || !target.isValid()) return invalid
  const age = gestationalAgeOn(referenceLmp, target)
  if (!age.valid) return invalid
  // 记录日期早于末次月经（孕前）不填：gestationalAgeOn 此时返回 beforePregnancy=true 且周数归零
  if (age.beforePregnancy) return { ...invalid, beforePregnancy: true }
  const totalDays = age.weeks * 7 + age.days
  const decimal = Math.round((totalDays / 7) * 10) / 10
  // 42 周 + 6 天以外不再有意义
  if (totalDays < 0 || totalDays > 42 * 7 + 6) return invalid
  return { weeks: age.weeks, days: age.days, decimal, valid: true, beforePregnancy: false }
}

/** 根据 LMP 计算预产期；非法/空日期返回空串（不再输出 "Invalid Date"）。 */
export function calculateDueDate(lmpDate: string): string {
  if (typeof lmpDate !== 'string' || !lmpDate.trim()) return ''
  const lmp = dayjs(lmpDate)
  if (!lmp.isValid()) return ''
  return lmp.add(280, 'day').format('YYYY-MM-DD')
}

/** 根据受精日期计算预产期；非法/空日期返回空串。 */
export function calculateDueDateFromConception(conceptionDate: string): string {
  if (typeof conceptionDate !== 'string' || !conceptionDate.trim()) return ''
  const conception = dayjs(conceptionDate)
  if (!conception.isValid()) return ''
  return conception.add(266, 'day').format('YYYY-MM-DD')
}

/** 获取当前时间戳（用于强制响应式更新）。 */
export function getCurrentTimestamp(): number {
  return Date.now()
}
