/**
 * 月历网格纯函数（MonthCalendar / MiniCalendar 共用）。
 *
 * 目标：日历的「本月/前后月填充、今天、产检点、记录点、孕期阶段、读屏文案、月份切换」
 * 只保留一份实现，避免组件里各写一套后在边界日期上漂移。
 */
import dayjs from 'dayjs'
import { isValidDateStr } from './format'

export interface CalendarDay {
  day: number
  date: string
  /** 0=周日 … 6=周六 */
  weekday: number
  isCurrentMonth: boolean
  isToday: boolean
  hasCheckup: boolean
  hasRecord: boolean
  stage: string
}

export interface MonthGridOptions {
  currentMonth: string
  checkupDates?: string[]
  recordDates?: string[]
  stageDates?: Array<{ date: string; stage: string }>
  /** 仅供测试/预览指定「今天」；默认本机今天 */
  today?: string
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

/** 归一成本月 1 日；非法输入回退到本机当前月，避免 Invalid Date 格子。 */
export function normalizeMonthStart(currentMonth: string): dayjs.Dayjs {
  const parsed = dayjs(currentMonth)
  return parsed.isValid() ? parsed.startOf('month') : dayjs().startOf('month')
}

/** 月份加减：始终以 1 日为基准，避免「3 月 31 日减一个月到 2 月 28 日再加回来变 3 月 28 日」的漂移。 */
export function shiftMonth(currentMonth: string, delta: number): string {
  return normalizeMonthStart(currentMonth).add(delta, 'month').startOf('month').format('YYYY-MM-DD')
}

export function formatMonthTitle(currentMonth: string): string {
  return normalizeMonthStart(currentMonth).format('YYYY年MM月')
}

/**
 * 生成 6×7=42 格月历。前后月填充格同样按日期集合标记产检/记录/阶段，
 * 不再出现「本月格子有红绿点、相邻月同一格却没有」的割裂。
 */
export function buildMonthGrid(options: MonthGridOptions): CalendarDay[] {
  const current = normalizeMonthStart(options.currentMonth)
  const start = current.startOf('month')
  const startDay = start.day()
  const daysInMonth = current.daysInMonth()
  const today = isValidDateStr(options.today) ? options.today : dayjs().format('YYYY-MM-DD')

  const checkupSet = new Set((options.checkupDates || []).filter((d) => isValidDateStr(d)))
  const recordSet = new Set((options.recordDates || []).filter((d) => isValidDateStr(d)))
  const stageMap = new Map<string, string>()
  for (const sd of options.stageDates || []) {
    if (sd && isValidDateStr(sd.date)) stageMap.set(sd.date, sd.stage || '')
  }

  const makeDay = (d: dayjs.Dayjs, isCurrentMonth: boolean): CalendarDay => {
    const date = d.format('YYYY-MM-DD')
    return {
      day: d.date(),
      date,
      weekday: d.day(),
      isCurrentMonth,
      isToday: date === today,
      hasCheckup: checkupSet.has(date),
      hasRecord: recordSet.has(date),
      stage: stageMap.get(date) || '',
    }
  }

  const days: CalendarDay[] = []
  for (let i = startDay - 1; i >= 0; i--) {
    days.push(makeDay(start.subtract(i + 1, 'day'), false))
  }
  for (let i = 1; i <= daysInMonth; i++) {
    days.push(makeDay(start.date(i), true))
  }
  const remaining = 42 - days.length
  const nextMonth = start.add(1, 'month')
  for (let i = 1; i <= remaining; i++) {
    days.push(makeDay(nextMonth.date(i), false))
  }
  return days
}

/** 单格读屏文案：日期 + 星期 + 今天/阶段/产检/记录/选中/非本月。 */
export function describeCalendarDay(day: CalendarDay, selectedDate?: string): string {
  const year = day.date.slice(0, 4)
  const month = Number(day.date.slice(5, 7))
  const parts = [
    `${year}年${month}月${day.day}日`,
    `星期${WEEKDAYS[day.weekday] || ''}`,
  ]
  if (day.isToday) parts.push('今天')
  if (day.stage) parts.push(day.stage)
  if (day.hasCheckup) parts.push('有产检安排')
  if (day.hasRecord) parts.push('有记录')
  if (selectedDate && day.date === selectedDate) parts.push('已选中')
  if (!day.isCurrentMonth) parts.push('非本月')
  return parts.join('，')
}