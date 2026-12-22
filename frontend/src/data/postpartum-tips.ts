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
  { max: 7, title: '第 1 周', text: '最初 3~4 天恶露鲜红、量多属常见，之后转淡红并逐渐变少（正常有血腥味无臭味，约 4~6 周干净）。1 小时湿透一片产褥垫、有大血块或有臭味，要及时就医。' },
  { max: 14, title: '第 2 周', text: '恶露多为淡红色浆液性恶露，约持续 10 天；伤口仍在愈合，别久站久蹲。喂奶疼可以调整含乳姿势。' },
  { max: 28, title: '第 3–4 周', text: '恶露多为白色或淡黄，约 4~6 周才完全干净。可以开始短距离散步，但别急着做家务和提重物；剖宫产妈妈若突然大量鲜红出血（可能不痛），要立即就医。' },
  { max: POSTPARTUM_TOTAL_DAYS, title: '第 5–6 周', text: '准备产后 42 天复查：妈妈测血压体重、查子宫复旧、伤口和盆底功能（含血尿常规）；宝宝测身长体重、做全面体格检查。' },
  { max: 9999, title: '已满 42 天', text: '月子结束不等于恢复结束。漏记的日子仍可补，身体不适随时就医。' },
]

/** 按产后天数取对应那一段提示；天数非法（null / <1）返回 null，不猜。 */
export function postpartumWeekTip(dayIndex: number | null | undefined): PostpartumWeekTip | null {
  if (dayIndex === null || dayIndex === undefined || dayIndex < 1) return null
  return POSTPARTUM_WEEK_TIPS.find((t) => dayIndex <= t.max) || POSTPARTUM_WEEK_TIPS[POSTPARTUM_WEEK_TIPS.length - 1]
}