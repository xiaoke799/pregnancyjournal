/**
 * 统计页顶部「今日孕程表」的数据组装（纯函数，不依赖 Vue / localStorage，可在 node 单测）。
 *
 * 口径：
 *   · 把「今天」这一条 daily_record（胎动/宫缩已由 StatsPanel 换成当天次数最高的那次会话）
 *     格式化成一张表单：按 recordTypeGroups 的四组展示，再加上用户自建的自定义记录；
 *   · 只列今天确实有内容的行（值或该项自己的备注）；没有任何内容的记录项不占位，
 *     避免把 40 多个空字段全摊开；
 *   · 备注只取 record_notes[type]（noteForType），绝不回退共享 note 列，避免跨记录项串台；
 *   · 数值展示统一跟随本机「小数位偏好」；体重 / 饮水 / 体温跟随本机单位偏好；
 *     库内原始值不变，导出 / 备份口径也不变；
 *   · 血压 / 血糖 / 胎心沿用 utils/metric-ranges 的唯一参考区间口径，只做「偏高 / 偏低」提示，
 *     不写诊断结论；其它指标没有公认孕期参考区间，不强行给「正常」标签；
 *   · 坏 JSON / 脏数据一律容错为空，不因为一条脏记录让整张表崩掉。
 */
import { categoryColor, categoryOf, recordTypeGroups } from './record-types'
import { sleepQualityLabel, normalizeContractionPain, getMoodEmoji, getMoodLabel } from './format'
import { REF_RANGES, judgeValue, type RefVerdict } from './metric-ranges'
import { formatRecordNumberWithPrecision, normalizeRecordPrecision } from './record-precision-core'
import { noteForType } from './record-notes'
import { formatWeightDisplay, formatWaterDisplay, formatTempDisplay } from './units'

export type TodayFormFlag = 'high' | 'low'

export interface TodayFormRow {
  /** 记录项 type（自定义项为 cr_xxx），用于稳定 key 与定位 */
  type: string
  label: string
  color: string
  /** 展示值（完整文案，含单位；只有备注没有值时回落为「已记录」） */
  value: string
  /** 该项自己的备注（record_notes[type]），没有则为空串 */
  note: string
  flag?: TodayFormFlag
  /** 越界提示文案，如「偏高」「餐后1h 偏高」「偏快」 */
  flagText?: string
}

export interface TodayFormSection {
  key: string
  label: string
  rows: TodayFormRow[]
}

export interface TodayCustomTypeLike {
  id: string
  name: string
  kind: string
  unit?: string
  icon?: string
  color?: string
}

export interface TodayFormOptions {
  /** 数值小数位偏好（0-3），默认 2 */
  precision?: unknown
  weightUnit?: 'kg' | 'jin'
  waterUnit?: 'ml' | 'l'
  tempUnit?: 'c' | 'f'
  customTypes?: TodayCustomTypeLike[]
  /** 记录项是否显示（隐藏项不占表单行）；缺省全部显示 */
  isVisible?: (type: string) => boolean
  /** 备注读取（测试可注入）；缺省 noteForType(record, type) */
  noteOf?: (record: any, type: string) => string
}

type Draft = { value: string; note?: string; flag?: TodayFormFlag; flagText?: string }

const EDEMA_LABELS: Record<string, string> = {
  none: '无水肿', mild: '轻度水肿', moderate: '中度水肿', severe: '重度水肿',
}
const DISCHARGE_LABELS: Record<string, string> = {
  normal: '正常', more: '偏多', abnormal: '异常',
}
const SKIN_LABELS: Record<string, string> = {
  normal: '正常', stretch_marks: '妊娠纹', itchy: '瘙痒', melasma: '色素沉着',
}
const URINATION_LABELS: Record<string, string> = {
  normal: '正常', frequent: '尿频', painful: '尿痛',
}
const PROTECTION_LABELS: Record<string, string> = {
  condom: '避孕套', pill: '口服避孕药', other: '其他',
}

function hasValue(v: unknown): boolean {
  if (v == null) return false
  if (typeof v === 'string') return v.trim() !== ''
  if (typeof v === 'number') return Number.isFinite(v)
  return false
}

function textOf(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}

function parseJson(raw: unknown): unknown {
  if (raw == null || raw === '') return null
  if (typeof raw !== 'string') return raw
  const s = raw.trim()
  if (!s) return null
  try { return JSON.parse(s) } catch { return null }
}

function joinParts(parts: Array<string | null | undefined>, sep: string): string {
  return parts.map((p) => (p == null ? '' : String(p).trim())).filter(Boolean).join(sep)
}

function joinNotes(...parts: Array<string | null | undefined>): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of parts) {
    const s = String(part == null ? '' : part).trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out.join(' · ')
}

function mapLabel(map: Record<string, string>, raw: unknown): string {
  const key = textOf(raw)
  if (!key) return ''
  return map[key] || key
}

/** 单个指标格子的展示：值 / 备注 / 越界提示 */
function makeDraft(r: any, type: string, opts: TodayFormOptions, p: number): Draft | null {
  const noteOf = opts.noteOf || noteForType
  const ownNote = textOf(noteOf(r, type))
  const num = (v: unknown): string => {
    if (!hasValue(v)) return ''
    const s = formatRecordNumberWithPrecision(v, p)
    return s || textOf(v)
  }
  const withUnit = (v: unknown, unit: string): string => {
    const n = num(v)
    return n ? `${n} ${unit}` : ''
  }
  const draft = (value: string, extra?: { flag?: TodayFormFlag; flagText?: string; note?: string }): Draft | null => {
    const v = textOf(value)
    const n = joinNotes(ownNote, extra?.note)
    if (!v && !n) return null
    return { value: v || '已记录', note: n, flag: extra?.flag, flagText: extra?.flagText }
  }

  switch (type) {
    case 'weight': {
      const unit = opts.weightUnit === 'jin' ? 'jin' : 'kg'
      return draft(formatWeightDisplay(r.weight, unit, p))
    }
    case 'blood_pressure': {
      const sys = hasValue(r.blood_pressure_systolic) ? num(r.blood_pressure_systolic) : ''
      const dia = hasValue(r.blood_pressure_diastolic) ? num(r.blood_pressure_diastolic) : ''
      if (!sys && !dia) return draft('')
      const vs: RefVerdict = judgeValue(REF_RANGES.systolic, r.blood_pressure_systolic)
      const vd: RefVerdict = judgeValue(REF_RANGES.diastolic, r.blood_pressure_diastolic)
      const flags: string[] = []
      if (vs === 'high') flags.push('收缩压偏高')
      else if (vs === 'low') flags.push('收缩压偏低')
      if (vd === 'high') flags.push('舒张压偏高')
      else if (vd === 'low') flags.push('舒张压偏低')
      let flag: TodayFormFlag | undefined
      if (vs === 'high' || vd === 'high') flag = 'high'
      else if (vs === 'low' || vd === 'low') flag = 'low'
      return draft(`${sys || '--'}/${dia || '--'} mmHg`, {
        flag,
        flagText: flags.length ? flags.join('、') : undefined,
      })
    }
    case 'blood_glucose': {
      const rows: Array<{ label: string; field: string; range: typeof REF_RANGES.glucoseFasting }> = [
        { label: '空腹', field: 'blood_glucose_fasting', range: REF_RANGES.glucoseFasting },
        { label: '餐后1h', field: 'blood_glucose_1h', range: REF_RANGES.glucose1h },
        { label: '餐后2h', field: 'blood_glucose_2h', range: REF_RANGES.glucose2h },
      ]
      const parts: string[] = []
      const flags: string[] = []
      let flag: TodayFormFlag | undefined
      for (const item of rows) {
        if (!hasValue(r[item.field])) continue
        parts.push(`${item.label} ${num(r[item.field])}`)
        const verdict = judgeValue(item.range, r[item.field])
        if (verdict === 'high' || verdict === 'low') {
          flags.push(`${item.label}${verdict === 'high' ? '偏高' : '偏低'}`)
          if (verdict === 'high' || !flag) flag = verdict
        }
      }
      if (!parts.length) return draft('')
      return draft(`${parts.join(' · ')} mmol/L`, {
        flag,
        flagText: flags.length ? flags.join('、') : undefined,
      })
    }
    case 'fetal_heart_rate': {
      if (!hasValue(r.fetal_heart_rate)) return draft('')
      const verdict = judgeValue(REF_RANGES.fetalHeartRate, r.fetal_heart_rate)
      const flag: TodayFormFlag | undefined = verdict === 'high' ? 'high' : verdict === 'low' ? 'low' : undefined
      return draft(`${num(r.fetal_heart_rate)} bpm`, {
        flag,
        flagText: flag === 'high' ? '偏快' : flag === 'low' ? '偏慢' : undefined,
      })
    }
    case 'temperature':
      return draft(formatTempDisplay(r.body_temperature, opts.tempUnit === 'f' ? 'f' : 'c', p))
    case 'waist': {
      const parts = joinParts([
        hasValue(r.bust) ? `胸 ${num(r.bust)}` : '',
        hasValue(r.waist) ? `腰 ${num(r.waist)}` : '',
        hasValue(r.hip) ? `臀 ${num(r.hip)}` : '',
      ], ' · ')
      return draft(parts ? `${parts} cm` : '')
    }
    case 'fetal_movement': {
      const count = hasValue(r.fetal_movement_count) ? `${num(r.fetal_movement_count)} 次` : ''
      const duration = hasValue(r.fetal_movement_duration) ? `${num(r.fetal_movement_duration)} 分钟` : ''
      return draft(joinParts([count, duration], ' · '))
    }
    case 'contraction': {
      const parts = joinParts([
        hasValue(r.contraction_duration) ? `持续 ${num(r.contraction_duration)} 秒` : '',
        hasValue(r.contraction_count) ? `共 ${num(r.contraction_count)} 次` : '',
        hasValue(r.contraction_interval) ? `间隔 ${num(r.contraction_interval)} 分钟` : '',
        normalizeContractionPain(r.contraction_pain) ? `疼痛 ${normalizeContractionPain(r.contraction_pain)}` : '',
      ], ' · ')
      return draft(parts)
    }
    case 'gestational_sac': {
      const size = textOf(r.gestational_sac_size)
      if (size) return draft(/mm$/i.test(size) ? size : `${size} mm`)
      return draft(withUnit(r.gestational_sac, 'mm'))
    }
    case 'fundal_height':
      return draft(withUnit(r.fundal_height, 'cm'))
    case 'abdominal_girth':
      return draft(withUnit(r.abdominal_girth, 'cm'))
    case 'fetal_position':
      return draft(textOf(r.fetal_position))
    case 'cervical_length':
      return draft(withUnit(r.cervical_length, 'mm'))
    case 'amniotic_fluid_index':
      return draft(withUnit(r.amniotic_fluid_index, 'cm'))
    case 'umbilical_sd': {
      const v = num(r.umbilical_sd)
      return draft(v ? `S/D ${v}` : '')
    }
    case 'fetal_weight_est':
      return draft(withUnit(r.fetal_weight_est, 'g'))
    case 'edema':
      return draft(mapLabel(EDEMA_LABELS, r.edema_level))
    case 'symptoms': {
      const parsed = parseJson(r.symptoms)
      if (Array.isArray(parsed)) {
        const names = parsed
          .map((x: any) => (x && typeof x === 'object' ? textOf(x.name ?? x.label) : textOf(x)))
          .filter(Boolean)
        return draft(names.join('、'))
      }
      return draft(textOf(r.symptoms))
    }
    case 'discharge':
      return draft(mapLabel(DISCHARGE_LABELS, r.vaginal_discharge))
    case 'skin':
      return draft(mapLabel(SKIN_LABELS, r.skin_condition))
    case 'urination':
      return draft(mapLabel(URINATION_LABELS, r.urination_frequency))
    case 'stool': {
      const raw = r.stool_record ?? r.stool
      const parsed = parseJson(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const o = parsed as any
        return draft(joinParts([
          hasValue(o.count) ? `${num(o.count)} 次` : '',
          textOf(o.consistency),
          textOf(o.color),
        ], ' · '))
      }
      return draft(textOf(raw))
    }
    case 'sleep': {
      const hours = hasValue(r.sleep_hours) ? `${num(r.sleep_hours)} 小时` : ''
      const quality = sleepQualityLabel(r.sleep_quality)
      return draft(joinParts([hours, quality ? `质量${quality}` : ''], ' · '))
    }
    case 'water':
      return draft(formatWaterDisplay(r.water_intake, opts.waterUnit === 'l' ? 'l' : 'ml', p))
    case 'diet': {
      const parsed = parseJson(r.diet_note)
      if (Array.isArray(parsed)) {
        const meals = parsed
          .map((m: any) => {
            if (m && typeof m === 'object') {
              const typeLabel = textOf(m.type)
              const content = textOf(m.content)
              if (!content) return ''
              return typeLabel ? `${typeLabel}：${content}` : content
            }
            return textOf(m)
          })
          .filter(Boolean)
        // 多餐各自换行，长内容在手机表单里按行扫读，不挤成一整段
        return draft(meals.join('\n'))
      }
      return draft(textOf(r.diet_note))
    }
    case 'exercise':
      return draft(joinParts([
        textOf(r.exercise_type),
        hasValue(r.exercise_duration) ? `${num(r.exercise_duration)} 分钟` : '',
        textOf(r.exercise_intensity),
      ], ' · '))
    case 'supplement': {
      const parsed = parseJson(r.supplement_record)
      if (Array.isArray(parsed)) {
        const names = parsed
          .map((x: any) => (x && typeof x === 'object' ? textOf(x.name) : textOf(x)))
          .filter(Boolean)
        return draft(names.join('、'))
      }
      return draft(textOf(r.supplement_record))
    }
    case 'medication': {
      const parsed = parseJson(r.medication)
      if (Array.isArray(parsed)) {
        const meds = parsed
          .map((m: any) => {
            if (m && typeof m === 'object') {
              return joinParts([textOf(m.name), textOf(m.dosage), textOf(m.frequency)], ' ')
            }
            return textOf(m)
          })
          .filter(Boolean)
        // 多种药各自换行，长内容在手机表单里按行扫读，不挤成一整段
        return draft(meds.join('\n'))
      }
      return draft(textOf(r.medication))
    }
    case 'habit':
      return draft(textOf(r.habit_text))
    case 'hcg': {
      const val = withUnit(r.hcg_value, 'mIU/mL')
      const weeks = hasValue(r.hcg_weeks) ? `孕 ${num(r.hcg_weeks)} 周` : ''
      return draft(joinParts([val, weeks], ' · '))
    }
    case 'progesterone':
      return draft(withUnit(r.progesterone, 'ng/mL'))
    case 'estradiol':
      return draft(withUnit(r.estradiol, 'pg/mL'))
    case 'lh':
      return draft(withUnit(r.lh, 'mIU/mL'))
    case 'hemoglobin':
      return draft(withUnit(r.hemoglobin, 'g/L'))
    case 'tsh':
      return draft(withUnit(r.tsh, 'mIU/L'))
    case 'ferritin':
      return draft(withUnit(r.ferritin, 'ng/mL'))
    case 'vitamin_d':
      return draft(withUnit(r.vitamin_d, 'ng/mL'))
    case 'hba1c':
      return draft(withUnit(r.hba1c, '%'))
    case 'bile_acid':
      return draft(withUnit(r.bile_acid, 'μmol/L'))
    case 'uric_acid': {
      const val = withUnit(r.uric_acid, 'μmol/L')
      const period = textOf(r.uric_acid_period)
      return draft(val ? `${val}${period ? `（${period}）` : ''}` : '')
    }
    case 'mood': {
      const emoji = getMoodEmoji(r.mood)
      const label = getMoodLabel(r.mood)
      const rawNote = textOf(r.mood_note)
      // 旧版心情小弹窗的备注有时就是「不错 / 很好」这类同义重复，已由心情值本身表达，不重复堆在下面
      const extraNote = rawNote && rawNote !== label ? rawNote : ''
      return draft(joinParts([emoji, label], ' '), { note: extraNote })
    }
    case 'plan':
      return draft(textOf(r.plan_text))
    case 'intimacy': {
      const raw = r.intimacy_record
      const parsed = parseJson(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const o = parsed as any
        const parts: string[] = []
        if (hasValue(o.count)) parts.push(`${num(o.count)} 次`)
        if (o.has_protection === 'yes') {
          const t = textOf(o.protection_type)
          parts.push(`有措施${t ? `（${PROTECTION_LABELS[t] || t}）` : ''}`)
        } else if (o.has_protection === 'no') {
          parts.push('无措施')
        }
        return draft(joinParts(parts, ' · '), { note: textOf(r.intimacy_note) })
      }
      return draft(textOf(raw), { note: textOf(r.intimacy_note) })
    }
    default:
      return draft('')
  }
}

function customRow(r: any, t: TodayCustomTypeLike, opts: TodayFormOptions, p: number): TodayFormRow | null {
  if (!t || !t.id) return null
  if (opts.isVisible && !opts.isVisible(t.id)) return null
  const map = parseJson(r.custom_records)
  const raw = map && typeof map === 'object' && !Array.isArray(map) ? (map as Record<string, unknown>)[t.id] : undefined
  const noteOf = opts.noteOf || noteForType
  const note = textOf(noteOf(r, t.id))
  let value = ''
  if (hasValue(raw)) {
    if (t.kind === 'number') {
      const n = formatRecordNumberWithPrecision(raw, p) || textOf(raw)
      value = t.unit ? `${n} ${t.unit}` : n
    } else {
      value = textOf(raw)
    }
  }
  if (!value && !note) return null
  return {
    type: t.id,
    label: t.name || t.id,
    color: t.color || categoryColor(t.id),
    value: value || '已记录',
    note,
  }
}

/**
 * 把一条 daily_record 组装成按分组排列的表单行。
 * 没有内容（值和备注都为空）的项不返回；没有任何可展示行时返回 []。
 */
export function buildTodayFormSections(record: any, opts: TodayFormOptions = {}): TodayFormSection[] {
  if (!record || typeof record !== 'object') return []
  const p = normalizeRecordPrecision(opts.precision)
  const out: TodayFormSection[] = []
  for (const group of recordTypeGroups) {
    const rows: TodayFormRow[] = []
    for (const type of group.types) {
      if (opts.isVisible && !opts.isVisible(type)) continue
      const d = makeDraft(record, type, opts, p)
      if (!d) continue
      const meta = categoryOf(type)
      rows.push({
        type,
        label: meta?.label || type,
        color: meta?.color || categoryColor(type),
        value: d.value,
        note: d.note || '',
        flag: d.flag,
        flagText: d.flagText,
      })
    }
    if (rows.length) out.push({ key: group.key, label: group.label, rows })
  }
  const customRows: TodayFormRow[] = []
  for (const t of opts.customTypes || []) {
    const row = customRow(record, t, opts, p)
    if (row) customRows.push(row)
  }
  if (customRows.length) out.push({ key: 'custom', label: '自定义记录', rows: customRows })
  return out
}

/** 表单总行数（标题里的「已记录 N 项」） */
export function countTodayFormRows(sections: TodayFormSection[]): number {
  return (sections || []).reduce((n, s) => n + (Array.isArray(s.rows) ? s.rows.length : 0), 0)
}