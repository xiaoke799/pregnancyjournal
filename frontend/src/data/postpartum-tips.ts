/** 产后 42 天的分周护理提示（纯静态知识，不参与任何计算）。
 *
 * 唯一出处：月子页和首页「产后恢复」卡都读这里，不要在页面里各存一份 ——
 * 两处文案一旦漂移，用户会看到「第 2 周」配第 1 周的叮嘱（CS-03 同类问题）。
 *
 * 划分按「产后第几天」：<=7 第 1 周、<=14 第 2 周、<=28 第 3–4 周、
 * <=42 第 5–6 周，超过 42 天是「已满 42 天」。
 */
import { POSTPARTUM_TOTAL_DAYS } from '@/utils/postpartum'

export interface PostpartumWeekTip {
  max: number
  title: string
  text: string
}

export const POSTPARTUM_WEEK_TIPS: PostpartumWeekTip[] = [
  { max: 7, title: '第 1 周', text: '恶露鲜红、量偏多属常见。勤换产褥垫，留意「突然增多、有大血块、有臭味」这三种情况。' },
  { max: 14, title: '第 2 周', text: '恶露逐渐变暗、变少。伤口仍在愈合，别久站久蹲；喂奶疼可以调整含乳姿势。' },
  { max: 28, title: '第 3–4 周', text: '恶露多为淡黄或白色。可以开始短距离散步，但别急着做家务和提重物。' },
  { max: POSTPARTUM_TOTAL_DAYS, title: '第 5–6 周', text: '准备产后 42 天复查：妈妈查子宫复旧、伤口和盆底，宝宝测体重身长。' },
  { max: 9999, title: '已满 42 天', text: '月子结束不等于恢复结束。漏记的日子仍可补，身体不适随时就医。' },
]

/** 按产后天数取对应那一段提示；天数非法（null / <1）返回 null，不猜。 */
export function postpartumWeekTip(dayIndex: number | null | undefined): PostpartumWeekTip | null {
  if (dayIndex === null || dayIndex === undefined || dayIndex < 1) return null
  return POSTPARTUM_WEEK_TIPS.find((t) => dayIndex <= t.max) || POSTPARTUM_WEEK_TIPS[POSTPARTUM_WEEK_TIPS.length - 1]
}