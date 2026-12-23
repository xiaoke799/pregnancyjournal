/** 用药/补充：前端展示文案与读屏文案唯一出处（铁律 #34：同一字面量只留一处）。
 * 后端接口已返回 kind_label，这里只做兜底，避免两处抄出第三份。 */
export const FREQ_LABEL: Record<string, string> = {
  daily: '每天',
  interval2: '隔天',
  weekdays: '每周指定',
}

const WEEKDAY_NAMES = ['', '一', '二', '三', '四', '五', '六', '日']

export interface DoseDisplayItem {
  kind?: string
  kind_label?: string
  name?: string
  dosage?: string
  note?: string
  reminder_times?: string[]
  frequency?: string
  weekdays?: number[]
  taken?: boolean
}

/** 只接受 1~7 的整数（周一=1…周日=7），去重并按周一到周日排序。 */
export function normalizeWeekdays(days: unknown): number[] {
  if (!Array.isArray(days)) return []
  const out: number[] = []
  for (const item of days) {
    if (typeof item !== 'number' && typeof item !== 'string') continue
    if (typeof item === 'string' && item.trim() === '') continue
    const n = Number(item)
    if (!Number.isInteger(n) || n < 1 || n > 7) continue
    if (!out.includes(n)) out.push(n)
  }
  return out.sort((a, b) => a - b)
}

/** 与后端 KIND_LABEL[p.kind] || '其它' 保持同一兜底口径，未知种类不再冒充营养补充。 */
export function kindLabel(kind: string): string {
  if (kind === 'medication') return '药品'
  if (kind === 'supplement') return '营养补充'
  return '其它'
}

/** 把 ISO 星期数字转成「周一、周三、周五」；空/非法返回空串。 */
export function weekdaysLabel(days: unknown): string {
  const list = normalizeWeekdays(days)
  return list.map((n) => `周${WEEKDAY_NAMES[n]}`).join('、')
}

/** 频率文案：未知频率不再默认显示成「每天」（那会把脏数据说成每天服药）。 */
export function frequencyLabel(freq: string, weekdays?: unknown): string {
  const key = typeof freq === 'string' ? freq.trim() : ''
  if (!key || key === 'daily') return FREQ_LABEL.daily
  if (key === 'interval2') return FREQ_LABEL.interval2
  if (key === 'weekdays') {
    const days = weekdaysLabel(weekdays)
    return days ? `每${days}` : FREQ_LABEL.weekdays
  }
  return '按医嘱'
}

/** 今日用药条目的副标题：提醒时间 · 频率 · 备注；空提醒时间不再留下孤立的间隔点。 */
export function doseScheduleText(item: DoseDisplayItem): string {
  const parts: string[] = []
  const times = Array.isArray(item.reminder_times)
    ? item.reminder_times
      .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
      .map((t) => t.trim())
    : []
  parts.push(times.length ? times.join(' · ') : '未设置提醒时间')
  const freq = typeof item.frequency === 'string' ? item.frequency.trim() : ''
  if (freq && freq !== 'daily') parts.push(frequencyLabel(freq, item.weekdays))
  const note = typeof item.note === 'string' ? item.note.trim() : ''
  if (note) parts.push(note)
  return parts.join(' · ')
}

/** 打卡按钮的读屏文案：不能只有「优甲乐」三个字，要带上种类、剂量、频次与当前动作。 */
export function doseItemAriaLabel(item: DoseDisplayItem): string {
  const kind = item.kind_label || kindLabel(item.kind || '')
  const name = (item.name || '').trim() || '未命名'
  const dosage = (item.dosage || '').trim()
  const schedule = doseScheduleText(item)
  const action = item.taken ? '已打卡，点击撤销' : '待服，点击打卡'
  return `${kind} ${name}${dosage ? ' ' + dosage : ''}，${schedule}，${action}`
}