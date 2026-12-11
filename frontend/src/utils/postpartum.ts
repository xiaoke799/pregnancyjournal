/** 产后（月子）天数口径的唯一前端出处。
 *
 * 后端 routes/postpartum.js 的 countdown() 是权威实现；这里只做**同一个口径**的
 * 纯日期计算，供月子页的历史标签与首页入口复用 —— 不要让两个页面各写一遍
 * `diff + 1`，否则改口径时必有一处漏掉（CS-03）。
 *
 * 口径：分娩当天 = 第 1 天；只按日历天算，跟时分秒/时区无关。
 */
import dayjs from 'dayjs'

/** 月子总天数（42 天） */
export const POSTPARTUM_TOTAL_DAYS = 42

/** 某一天是产后第几天；没填分娩日期或日期非法时返回 null（不猜 0/1）。 */
export function postpartumDayIndex(
  deliveryDate: string | null | undefined,
  date?: string | null,
): number | null {
  if (!deliveryDate) return null
  const start = dayjs(deliveryDate).startOf('day')
  const target = dayjs(date || undefined).startOf('day')
  if (!start.isValid() || !target.isValid()) return null
  return target.diff(start, 'day') + 1
}

/** 距出月子还剩几天（第 42 天为 0，超出 42 天也算 0，不显示负数）。 */
export function postpartumDaysLeft(dayIndex: number | null): number | null {
  if (dayIndex === null) return null
  return Math.max(0, POSTPARTUM_TOTAL_DAYS - dayIndex)
}