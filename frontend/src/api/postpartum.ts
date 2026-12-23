/** 孕程记 - 月子（产后 42 天）API。 */

import client from './client'
import { encodeApiPathSegment } from '@/utils/api-base'

/** 每日恢复记录。列与后端 postpartum_record 一一对应。 */
export interface PostpartumRecord {
  id: string
  pregnancy_id: string
  record_date: string
  lochia_amount: string | null
  lochia_color: string | null
  wound_pain: number | null
  breast_condition: string | null
  body_temperature: number | null
  weight: number | null
  sleep_hours: number | null
  mood: number | null
  note: string | null
  created_at: string
  updated_at: string
}

export interface PostpartumSummary {
  pregnancy_id: string
  baby_name: string | null
  delivery_date: string | null
  delivery_type: string | null
  today: string
  total_days: number
  /** 产后第几天（分娩当天 = 1）；未填分娩日期时为 null */
  day_index: number | null
  days_left: number | null
  phase: 'unknown' | 'before' | 'confinement' | 'after'
  progress_percent: number
  today_record: PostpartumRecord | null
  recent: PostpartumRecord[]
  record_count: number
}

export const postpartumApi = {
  summary: (pregnancyId: string) =>
    client.get<PostpartumSummary>('/postpartum/summary', { params: { pregnancy_id: pregnancyId } }),

  records: (pregnancyId: string, limit = 30) => {
    const raw = Number(limit)
    const safeLimit = Number.isFinite(raw) && raw > 0 ? Math.min(365, Math.floor(raw)) : 30
    return client.get<PostpartumRecord[]>('/postpartum/records', { params: { pregnancy_id: pregnancyId, limit: safeLimit } })
  },

  /** 单日记录；没记过时 data 为 null（不是 404） */
  getRecord: (recordDate: string, pregnancyId: string) =>
    client.get<PostpartumRecord | null>(`/postpartum/records/${encodeApiPathSegment(recordDate)}`, { params: { pregnancy_id: pregnancyId } }),

  saveRecord: (recordDate: string, data: Partial<PostpartumRecord> & { pregnancy_id: string }) =>
    client.put<PostpartumRecord>(`/postpartum/records/${encodeApiPathSegment(recordDate)}`, data),

  removeRecord: (recordDate: string, pregnancyId: string) =>
    client.delete(`/postpartum/records/${encodeApiPathSegment(recordDate)}`, { params: { pregnancy_id: pregnancyId } }),

  saveProfile: (data: { pregnancy_id: string; delivery_date?: string | null; delivery_type?: string | null }) =>
    client.put('/postpartum/profile', data),
}