/** 孕程记 - 产检时间表 API。 */

import client from './client'
import { encodeApiPathSegment } from '@/utils/api-base'

/** 获取产检时间表 */
export function getCheckupSchedule(pregnancyId?: string) {
  return client.get('/checkup-schedule', { params: { pregnancy_id: pregnancyId } })
}

/** 标记产检项目已完成 */
export function markCheckupCompleted(itemId: string, pregnancyId: string) {
  return client.put(`/checkup-schedule/${encodeApiPathSegment(itemId)}/complete`, undefined, {
    params: { pregnancy_id: pregnancyId },
  })
}

/** 取消完成（撤销「标记完成」，误按兜底） */
export function unmarkCheckupCompleted(itemId: string, pregnancyId: string) {
  return client.delete(`/checkup-schedule/${encodeApiPathSegment(itemId)}/complete`, {
    params: { pregnancy_id: pregnancyId },
  })
}