/**
 * 单个记录项的删除（清空）能力。
 *
 * daily_record 是一天一行：直接 DELETE 整行会把同一天其它记录一起删掉（2026-12-29 用户反馈）。
 * 因此这里按「记录类型 → 该类型独占字段」映射，只把这些列置空 + 删除该项在 record_notes 里的备注，
 * 然后 PUT 回同一行；只有整行已经没有任何数据时才顺手删掉空行，避免统计/日历把它算成「有记录」。
 */
import { dailyRecordApi } from '@/api/daily-record'

/** 每个记录类型独占的列；常量导出给单测/静态检查对账。 */
export const RECORD_ITEM_FIELDS: Record<string, string[]> = {
  weight: ['weight'],
  waist: ['bust', 'waist', 'hip'],
  blood_pressure: ['blood_pressure_systolic', 'blood_pressure_diastolic'],
  blood_glucose: ['blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h'],
  fetal_heart_rate: ['fetal_heart_rate'],
  temperature: ['body_temperature'],
  gestational_sac: ['gestational_sac', 'gestational_sac_size'],
  fundal_height: ['fundal_height'],
  abdominal_girth: ['abdominal_girth'],
  fetal_position: ['fetal_position'],
  cervical_length: ['cervical_length'],
  amniotic_fluid_index: ['amniotic_fluid_index'],
  umbilical_sd: ['umbilical_sd'],
  fetal_weight_est: ['fetal_weight_est'],
  hcg: ['hcg_value', 'hcg_weeks'],
  progesterone: ['progesterone'],
  estradiol: ['estradiol'],
  lh: ['lh'],
  hemoglobin: ['hemoglobin'],
  tsh: ['tsh'],
  ferritin: ['ferritin'],
  vitamin_d: ['vitamin_d'],
  hba1c: ['hba1c'],
  bile_acid: ['bile_acid'],
  uric_acid: ['uric_acid', 'uric_acid_period'],
  edema: ['edema_level'],
  symptoms: ['symptoms'],
  discharge: ['vaginal_discharge'],
  skin: ['skin_condition'],
  urination: ['urination_frequency'],
  stool: ['stool', 'stool_record'],
  sleep: ['sleep_hours', 'sleep_quality', 'sleep_start', 'sleep_end'],
  water: ['water_intake'],
  diet: ['diet_note'],
  exercise: ['exercise_type', 'exercise_duration', 'exercise_intensity'],
  supplement: ['supplement_record'],
  medication: ['medication'],
  habit: ['habit_text'],
  mood: ['mood', 'mood_note'],
  intimacy: ['intimacy_record', 'intimacy_note'],
  fetal_movement: ['fetal_movement_count', 'fetal_movement_duration'],
  contraction: ['contraction_count', 'contraction_interval', 'contraction_duration', 'contraction_pain'],
  plan: ['plan_text', 'plan_date', 'is_plan_done'],
  diary: ['diary_html'],
}

export function canDeleteRecordItem(type: string): boolean {
  return Object.prototype.hasOwnProperty.call(RECORD_ITEM_FIELDS, type)
}

export function buildClearItemPayload(type: string): Record<string, any> | null {
  const fields = RECORD_ITEM_FIELDS[type]
  if (!fields) return null
  const payload: Record<string, any> = {}
  for (const f of fields) payload[f] = null
  payload.record_notes = { [type]: '' }
  return payload
}

const META_FIELDS = new Set(['id', 'pregnancy_id', 'record_date', 'created_at', 'updated_at'])
const SLEEP_TIME_RE = /^\d{1,2}:\d{2}\s*~\s*\d{1,2}:\d{2}$/

function isEmptyValue(v: unknown): boolean {
  if (v == null) return true
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return true
    if (s[0] === '[' || s[0] === '{') {
      try {
        const parsed = JSON.parse(s)
        if (Array.isArray(parsed)) return parsed.length === 0
        if (parsed && typeof parsed === 'object') return Object.keys(parsed).length === 0
      } catch { /* 普通文本 */ }
    }
    return false
  }
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') return Object.keys(v as object).length === 0
  return false
}

/**
 * 清掉某一项后，这一行是否还剩其它业务数据。
 * 新字段 sleep_start / sleep_end / diary_html 各自算有效数据；
 * 旧版 `note` 列仍兼容历史数据：只有睡眠时段（HH:mm~HH:mm）或日记 HTML 算数据，
 * 其余自由文本是旧版共享备注残留，不算「还有记录」（否则删掉最后一项后日历/统计仍显示当天有记录）。
 */
export function rowHasAnyData(row: any): boolean {
  if (!row || typeof row !== 'object') return false
  for (const [k, v] of Object.entries(row)) {
    if (META_FIELDS.has(k)) continue
    if (k === 'is_plan_done') {
      if (v === true || v === 1 || v === '1') return true
      continue
    }
    if (isEmptyValue(v)) continue
    if (k === 'note') {
      const s = String(v).trim()
      if (SLEEP_TIME_RE.test(s) || s.startsWith('<')) return true
      continue
    }
    return true
  }
  return false
}

export interface DeleteRecordItemResult {
  ok: boolean
  message?: string
  rowDeleted?: boolean
  data?: any
}

/** 删除当天记录里的某一项：只清空该类型的列与备注，不影响同日其它记录。 */
export async function deleteRecordItem(row: any, type: string): Promise<DeleteRecordItemResult> {
  if (!row || !row.id) return { ok: false, message: '当天记录不存在' }
  const payload = buildClearItemPayload(type)
  if (!payload) return { ok: false, message: '这一项暂不支持单独删除' }
  // 兼容历史数据：旧睡眠把入睡~起床时段存在共享 note 里；只有确认它是时段格式时才清，
  // 避免同一天还有旧日记 HTML 时把正文一起删掉。新数据只清 sleep_start / sleep_end。
  if (type === 'sleep' && SLEEP_TIME_RE.test(String(row.note || '').trim())) payload.note = null
  // 兼容历史数据：旧记录页日记把 HTML 存在共享 note 里；只在它确实是 HTML 且没有新列时清。
  if (type === 'diary' && !row.diary_html && String(row.note || '').trim().startsWith('<')) payload.note = null
  try {
    const res: any = await dailyRecordApi.update(row.id, payload)
    if (!res || res.code !== 0) return { ok: false, message: (res && res.message) || '删除失败' }
    const after = res.data
    let rowDeleted = false
    if (after && !rowHasAnyData(after)) {
      try {
        const del: any = await dailyRecordApi.delete(row.id)
        rowDeleted = !!(del && del.code === 0)
      } catch { /* 行已清空，删空行失败不影响“删除此项”结果 */ }
    }
    return { ok: true, rowDeleted, data: after }
  } catch (e: any) {
    return { ok: false, message: e?.message || '删除失败，请稍后重试' }
  }
}