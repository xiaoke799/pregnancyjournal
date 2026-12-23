/** 产后（月子）天数口径的唯一前端出处。
 *
 * 后端 routes/postpartum.js 的 `countdown()` + `dayDiff()` 是权威实现；这里只做**同一个口径**
 * 的纯日期计算，供月子页的历史标签与首页入口复用 —— 不要让两个页面各写一遍
 * `diff + 1`，否则改口径时必有一处漏掉（CS-03）。
 *
 * 口径：分娩当天 = 第 1 天；只按日历天算，跟时分秒/时区无关。
 *
 * 🔴 2026-12-11 审计 P3-7：这里原来是 `dayjs(delivery).startOf('day')` 对
 * `dayjs().startOf('day')` 求 `diff(…, 'day')` —— 那是**浏览器本地时区的两个零点**。
 * 后端的 `dayDiff()` 是 `Date.UTC(y, m-1, d)` 相减，纯日历数，压根不看时区。
 * 于是两端算的根本不是同一件事：手机与 NAS 落在不同时区（或手机跨时区出差）时，
 * 首页「产后第 N 天」会和月子页（用后端 `today` + 后端算法）差一天。
 * 现在改成和 `dayDiff()` 逐字等价的 UTC 算法，`today` 也优先用后端给的那一天。
 */
import dayjs from 'dayjs'

/** 月子总天数（42 天） */
export const POSTPARTUM_TOTAL_DAYS = 42

/** `YYYY-MM-DD` → 该日的 UTC 毫秒数；非法 / 不存在的日历日期返回 null（不猜）。 */
function utcDayMs(dateStr: string | null | undefined): number | null {
  if (typeof dateStr !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const ms = Date.UTC(y, mo - 1, d)
  const dt = new Date(ms)
  // 回读比对：Date.UTC 会把 2026-02-30 滚成 3 月，也会把 0099 年当成 1999 年。
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return ms
}

/** 浏览器当前本地日期（`YYYY-MM-DD`），仅在没有后端 `today` 时兜底。 */
function localDateStr(): string {
  return dayjs().format('YYYY-MM-DD')
}

/**
 * 某一天是产后第几天；没填分娩日期或日期非法时返回 null（不猜 0/1）。
 *
 * @param date        要算的那一天（`YYYY-MM-DD`）；不传 = 今天
 * @param serverToday 后端 `config.localToday()` 给出的「今天」。有就一定要传 ——
 *                    它是写入侧（记录、校验）用的同一天，只有跟它对齐，
 *                    前端标签才和库里那条记录指向同一天。
 */
export function postpartumDayIndex(
  deliveryDate: string | null | undefined,
  date?: string | null,
  serverToday?: string | null,
): number | null {
  const start = utcDayMs(deliveryDate)
  const target = utcDayMs(date || serverToday || localDateStr())
  if (start === null || target === null) return null
  return Math.round((target - start) / 86400000) + 1
}

/** 距出月子还剩几天（第 42 天为 0，超出 42 天也算 0；未分娩/非法值不显示负数或 NaN）。 */
export function postpartumDaysLeft(dayIndex: number | null): number | null {
  if (typeof dayIndex !== 'number' || !Number.isFinite(dayIndex)) return null
  return Math.min(POSTPARTUM_TOTAL_DAYS, Math.max(0, POSTPARTUM_TOTAL_DAYS - dayIndex))
}