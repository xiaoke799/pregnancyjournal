<template>
  <div class="record-list">
    <div class="category-list">
      <div
        v-for="cat in displayCategories"
        :key="cat.type"
        class="category-item"
        :class="{ 'has-data': cat.hasData }"
      >
        <div class="category-row" @click="onCategoryClick(cat)">
          <button type="button" class="row-open" :aria-label="`${cat.label}：${cat.hasData ? getPreview(cat.type) : '添加记录'}`"></button>
          <div class="row-left">
            <span
              class="row-icon"
              :style="{ background: cat.color + '15', color: cat.color }"
            ><AppIcon :name="cat.icon" :size="20" /></span>
            <span class="row-label">{{ cat.label }}</span>
            <span v-if="cat.badge" class="row-badge" :style="{ background: cat.badgeColor || '#ff6b35', color: '#fff' }">{{ cat.badge }}</span>
          </div>
          <div class="row-right">
            <template v-if="cat.hasData">
              <span class="row-preview">{{ getPreview(cat.type) }}</span>
              <!-- 「查看」只在**真有会话**时给：只手填过、一次会话都没有的日子没有明细可看，
                   那时点条目的去向是编辑（与其它类型一致），提示符也得跟着是编辑图标 -->
              <span v-if="isSessionType(cat.type) && hasSessions(cat.type)" class="row-view-hint">查看</span>
              <span v-else class="row-edit-icon"><AppIcon name="edit" :size="14" /></span>
              <button
                v-if="canDeleteCat(cat.type)"
                type="button"
                class="row-delete-btn"
                title="删除这项记录"
                aria-label="删除这项记录"
                @click.stop="onDeleteClick(cat)"
              ><AppIcon name="trash" :size="14" /></button>
            </template>
            <template v-else>
              <span class="add-circle" :style="{ color: cat.color, borderColor: cat.color }">+</span>
            </template>
          </div>
        </div>
        <div v-if="cat.hasData && noteOf(cat.type)" class="row-note">
          <span class="row-note-label">备注</span>
          <span class="row-note-text">{{ noteOf(cat.type) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, h, watch } from 'vue'
import { dailyRecordApi } from '@/api/daily-record'
import { usePregnancyStore } from '@/stores/pregnancy'
import {
  getMoodEmoji as moodEmojiOf,
  normalizeSleepQuality,
  sleepQualityLabel,
  normalizeContractionPain,
  hasFetalMovementData,
  hasContractionData,
} from '@/utils/format'
import AppIcon from '@/components/common/AppIcon.vue'
import { allCategories, type CategoryDef } from '@/utils/record-types'
import { isRecordTypeVisible } from '@/utils/record-visibility'
// 自定义记录条目（用户自建）：定义在同包里响应式共享，取值在 daily_record.custom_records
import {
  customRecordTypes,
  isCustomRecordTypeId,
  customRecordTypeById,
  customRecordValue,
  formatCustomRecordValue,
} from '@/utils/custom-record'
// 血压 / 血糖 / 胎心的**界值**只允许有一处出处（utils/metric-ranges，
// 统计页的参考带与"越界几次"用的是同一份）。列表这里只负责把结果翻成三档颜色，
// 不再自己写 140 / 5.1 / 110 这些数字 —— 否则同一笔记录在列表和统计里会给出两种判断。
import { REF_RANGES, judgeValue } from '@/utils/metric-ranges'
import { formatWeightDisplay, weightUnit } from '@/utils/weight-unit'
import { formatWaterDisplay, formatTempDisplay, loadUnitPrefs } from '@/utils/units'
import { sacDisplay } from '@/utils/gestational-sac'
import { formatRecordNumber, recordPrecision } from '@/utils/record-precision'
import { noteForType } from '@/utils/record-notes'
import { canDeleteRecordItem } from '@/utils/record-item-clear'

// P3-74：记录列表按本机单位偏好展示（库内仍是规范单位）
const unitPrefs = loadUnitPrefs()

const props = defineProps<{
  date: string
  records: any[]
  /** 「计划」类型的待办（reminder_type='plan'）。计划存在待办表里而不是当天记录里：
   *  记录一天一条放不下多个时间点的安排，待办一条一记录且已在推送链路中。 */
  plans?: any[]
}>()

/** 选中日期当天的计划（可能多条，按时间排序） */
const dayPlans = computed(() => {
  const list = (props.plans || []).filter((p: any) => p.trigger_date === props.date)
  return list.slice().sort((a: any, b: any) =>
    String(a.trigger_time || '99:99').localeCompare(String(b.trigger_time || '99:99')))
})

const emit = defineEmits<{
  'add': []
  'add-type': [type: string]
  'edit': [payload: { type: string; record: any }]
  /** 胎动/宫缩：点条目 → 打开「每次明细」弹窗（明细不再在记录页上铺开） */
  'detail': [type: string]
  /** 删除当天记录里的某一项（只影响该类型，不影响同日其它记录） */
  'delete': [payload: { type: string; label: string; record: any }]
}>()

const pregnancyStore = usePregnancyStore()
// 父页是日记录的唯一读取入口；空数组就是选中日没有记录，不能回退到别的日期。
const record = computed(() => props.records?.[0] || {})

/**
 * 当天**真的有会话**的两类计数。
 *
 * ⚠️ 为什么不能只看条目上「有没有数据」：那个判据读的是当天记录的**汇总列**
 *    （用户在本页小弹窗里**手填**也会写这里），而「每次明细」读的是 `*_session` 表
 *    （只有计数器 / 计时器才写）。两者可以不一致 —— 手填过、却一次会话都没有的日子，
 *    条目上有数据，但没有明细可看。若此时仍一律跳明细弹窗，用户看到的是**空明细框**，
 *    而且**再也点不开编辑表单**（其它二十几个类型点条目都是编辑）⇒ 数据看得见、改不了。
 * 所以去向按「有没有会话」定：有会话 → 看明细；只有手填值 → 照旧走编辑。
 *
 * 口径与后端 `daily-rollup` 对齐：**一次都没数的空会话不代表这一天**（点开计数器、
 * 没记就按结束），所以只认 `count > 0` 的会话。
 *
 * ⚠️ 取数失败时保持空 ⇒ 退回「编辑」这条路。编辑是用户显式操作、不会静默覆盖什么；
 *    反过来（误判成有会话）会把用户送进一个同样取不到数据的空明细框，又成了死路。
 *
 * ⚠️ 本块必须声明在下方 `immediate: true` 的 watch **之前**：那个 watch 在 setup 期就会跑，
 *    若 `sessionCounts` 还在下面，就成了 TDZ（Cannot access before initialization）。
 */
const sessionCounts = ref<Record<string, number>>({})
function hasSessions(type: string) { return (sessionCounts.value[type] || 0) > 0 }

let sessionRequest = 0
async function fetchSessionCounts() {
  const seq = ++sessionRequest
  sessionCounts.value = {}
  if (!pregnancyStore.currentPregnancy?.id) return
  try {
    const res: any = await dailyRecordApi.getSessionDetail(pregnancyStore.currentPregnancy.id, props.date)
    if (seq !== sessionRequest) return
    const d = (res && res.code === 0 && res.data) || {}
    const positive = (list: any) =>
      Array.isArray(list) ? list.filter((s: any) => Number(s && s.count) > 0).length : 0
    sessionCounts.value = {
      fetal_movement: positive(d.fetal_movement),
      contraction: positive(d.contraction),
    }
  } catch {
    if (seq === sessionRequest) sessionCounts.value = {}
  }
}

watch([() => props.date, () => pregnancyStore.currentPregnancy?.id, () => props.records], () => {
  fetchSessionCounts()
}, { immediate: true })

type DisplayCategory = CategoryDef & { hasData: boolean }

function onCategoryClick(cat: DisplayCategory) {
  // 「计划」存在待办表里（不在当天记录），且一天可以有多条 ⇒ 点击一律走「添加计划」小弹窗。
  // 不能走通用大弹窗：那读的是当天记录，里面根本没有计划数据（会打开一张空表单）。
  if (cat.type === 'plan') { emit('add-type', 'plan'); return }

  // 胎动 / 宫缩：**有会话** ⇒ 点条目看每次明细（弹窗）。
  // 用户反馈「明细在页面上铺开、上面放多了不好操作」⇒ 明细统一收进弹窗，页面只留主要数据。
  // ⚠️ 判据是「有没有会话」而**不是**「当天记录有没有值」：只手填过、一次会话都没有的日子
  //    没有明细可看，落进弹窗就是空框，且编辑入口被堵死 —— 此时必须继续往下走编辑分支。
  if (isSessionType(cat.type) && hasSessions(cat.type)) {
    emit('detail', cat.type)
    return
  }

  // 自定义记录条目：点条目（不管有没有数据）一律走自定义小弹窗，
  // 弹窗打开时会回填当天已记的值 —— 点「有数据」的条目自然就是编辑
  if (isCustomRecordTypeId(cat.type)) {
    emit('add-type', cat.type)
    return
  }

  if (cat.hasData) {
    // 有数据 → 编辑（使用大弹窗）
    emit('edit', { type: cat.type, record: record.value })
  } else if (cat.addable) {
    // 无数据 + 可添加 → 打开对应类型的快捷小弹窗
    emit('add-type', cat.type)
  }
}

/** 列表条目上展示该记录项自己的备注（独立列或 record_notes[type]，不用共享 note）。
 *  · 心情沿用专属 mood_note；爱爱兼容旧 intimacy_note；
 *  · 计划来自待办表 reminder.notes（当天所有计划备注合并），历史数据回退 record_notes.plan。 */
function noteOf(type: string): string {
  const r: any = record.value
  if (type === 'mood') return noteForType(r, 'mood') || String(r?.mood_note || '').trim()
  if (type === 'intimacy') return noteForType(r, 'intimacy') || String(r?.intimacy_note || '').trim()
  if (type === 'plan') {
    const planNotes = dayPlans.value.map((p: any) => String(p.notes || '').trim()).filter(Boolean)
    const legacy = noteForType(r, 'plan')
    return Array.from(new Set([...planNotes, legacy])).filter(Boolean).join('；')
  }
  return noteForType(r, type)
}

/** 哪些有数据的条目可以点垃圾桶单项删除：计划在待办表里（多条）、自定义项在自身弹窗里清除，
 *  胎动/宫缩若存在会话明细则需走明细弹窗处理，不在这里误清汇总。 */
function canDeleteCat(type: string): boolean {
  if (!canDeleteRecordItem(type)) return false
  if (type === 'plan') return false
  if (isSessionType(type) && hasSessions(type)) return false
  return true
}

function onDeleteClick(cat: { type: string; label: string }) {
  emit('delete', { type: cat.type, label: cat.label, record: record.value })
}

/** 有会话明细的两类：明细走弹窗（点条目「查看」） */
const SESSION_TYPES = ['fetal_movement', 'contraction']
function isSessionType(t: string) { return SESSION_TYPES.indexOf(t) >= 0 }



function hasDataForType(type: string): boolean {
  const r = record.value
  switch (type) {
    case 'weight': return !!r.weight
    // 三围：任一项有值就算有记录
    case 'waist': return (r.bust != null && r.bust !== '') || (r.waist != null && r.waist !== '') || (r.hip != null && r.hip !== '')
    case 'edema': return r.edema_level != null && r.edema_level !== ''
    case 'discharge': return r.vaginal_discharge != null && r.vaginal_discharge !== ''
    case 'skin': return r.skin_condition != null && r.skin_condition !== ''
    case 'urination': return r.urination_frequency != null && r.urination_frequency !== ''
    case 'blood_pressure': return !!(r.blood_pressure_systolic || r.blood_pressure_diastolic)
    case 'blood_glucose': return !!(r.blood_glucose_fasting || r.blood_glucose_1h || r.blood_glucose_2h)
    case 'symptoms': {
      try {
        const s = JSON.parse(r.symptoms || '[]')
        return Array.isArray(s) && s.length > 0
      } catch { return false }
    }
    case 'sleep': return !!(r.sleep_hours || r.sleep_quality || r.sleep_start || r.sleep_end)
    case 'exercise': return !!(r.exercise_type || r.exercise_duration || r.exercise_intensity)
    case 'diet': return !!r.diet_note
    case 'medication': {
      try {
        const m = JSON.parse(r.medication || '[]')
        return Array.isArray(m) && m.length > 0
      } catch { return false }
    }
    case 'mood': return !!r.mood
    case 'fetal_heart_rate': return !!r.fetal_heart_rate
    case 'water': return !!r.water_intake
    case 'stool': return !!r.stool_record
    // 🔴 胎动 / 宫缩走 utils/format 的唯一判据（首页卡片同款）：
    //    旧判据只看「持续/间隔」，于是「只选了个疼痛程度」的日子库里有数据、
    //    条目上却挂着「＋」—— 用户点进去看到空表单，以为刚才白填了。
    //    另外 `!!(r.x)` 会把**手填的 0 次**当成没填，一并修掉。
    case 'contraction': return hasContractionData(r)
    case 'fetal_movement': return hasFetalMovementData(r)
    case 'temperature': return !!r.body_temperature
    case 'hcg': return !!r.hcg_value
    case 'progesterone': return !!r.progesterone
    case 'estradiol': return !!r.estradiol
    case 'lh': return !!r.lh
    case 'gestational_sac': return !!(r.gestational_sac || r.gestational_sac_size)
    case 'fundal_height': return !!r.fundal_height
    case 'abdominal_girth': return !!r.abdominal_girth
    case 'fetal_position': return !!(r.fetal_position && r.fetal_position !== '')
    case 'cervical_length': return !!r.cervical_length
    case 'amniotic_fluid_index': return !!r.amniotic_fluid_index
    case 'umbilical_sd': return !!r.umbilical_sd
    case 'fetal_weight_est': return !!r.fetal_weight_est
    case 'hemoglobin': return !!r.hemoglobin
    case 'tsh': return !!r.tsh
    case 'ferritin': return !!r.ferritin
    case 'vitamin_d': return !!r.vitamin_d
    case 'hba1c': return !!r.hba1c
    case 'bile_acid': return !!r.bile_acid
    case 'uric_acid': return !!r.uric_acid
    case 'habit': return !!r.habit_text
    case 'supplement': return !!r.supplement_record
    case 'intimacy': return !!(r.intimacy_record || r.intimacy_note || noteForType(r, 'intimacy'))
    // 计划现在存在「待办」表里（见 dayPlans）；历史数据仍可能在当天记录的 plan_text 里
  case 'plan': return !!r.plan_text || dayPlans.value.length > 0
    default: return isCustomRecordTypeId(type) && customRecordValue(record.value, type) !== undefined
  }
}

// 只显示用户勾选保留的记录项（「管理记录项」里关掉的整条不渲染；数据本身不删）
// 自定义记录条目（用户自建）排在最前面（自己建的记录项不能埋在 42 项末尾），
// 和内置项走同一份可见性偏好（隐藏只是不显示，数据不删）
const displayCategories = computed(() => {
  const builtIn = allCategories
    .filter(cat => isRecordTypeVisible(cat.type))
    .map(cat => ({
      ...cat,
      hasData: hasDataForType(cat.type),
    }))
  // 显式标成与内置项同一类型：模板里会读 cat.badge / cat.badgeColor，不标会 TS2339
  const custom = customRecordTypes.value
    .filter(t => isRecordTypeVisible(t.id))
    .map((t): CategoryDef & { hasData: boolean } => ({
      type: t.id,
      icon: t.icon,
      label: t.name,
      color: t.color,
      addable: true,
      hasData: hasDataForType(t.id),
    }))
  return [...custom, ...builtIn]
})

function getPreview(type: string): string {
  const r = record.value
  switch (type) {
    case 'weight':
      return r.weight ? formatWeightDisplay(r.weight, weightUnit.value, recordPrecision.value) : ''
    case 'waist': {
      // 三围：只显示已填的那些，顺序固定为 胸/腰/臀
      const parts: string[] = []
      if (r.bust) parts.push('胸 ' + formatRecordNumber(r.bust))
      if (r.waist) parts.push('腰 ' + formatRecordNumber(r.waist))
      if (r.hip) parts.push('臀 ' + formatRecordNumber(r.hip))
      return parts.length ? parts.join(' ') + ' cm' : ''
    }
    case 'edema': {
      const map: Record<string, string> = { none: '无水肿', mild: '轻度水肿', moderate: '中度水肿', severe: '重度水肿' }
      return map[r.edema_level as string] || ''
    }
    case 'discharge': {
      const map: Record<string, string> = { normal: '分泌物正常', more: '分泌物偏多', abnormal: '分泌物异常' }
      return map[r.vaginal_discharge as string] || ''
    }
    case 'skin': {
      const map: Record<string, string> = { normal: '皮肤正常', stretch_marks: '妊娠纹', itchy: '皮肤瘙痒', melasma: '色素沉着' }
      return map[r.skin_condition as string] || ''
    }
    case 'urination': {
      const map: Record<string, string> = { normal: '排尿正常', frequent: '尿频', painful: '尿痛' }
      return map[r.urination_frequency as string] || ''
    }
    case 'blood_pressure':
      return (r.blood_pressure_systolic ? formatRecordNumber(r.blood_pressure_systolic) : '--') + '/' + (r.blood_pressure_diastolic ? formatRecordNumber(r.blood_pressure_diastolic) : '--') + ' mmHg'
    case 'blood_glucose': {
      const parts: string[] = []
      if (r.blood_glucose_fasting) parts.push('空腹 ' + formatRecordNumber(r.blood_glucose_fasting))
      if (r.blood_glucose_1h) parts.push('1h ' + formatRecordNumber(r.blood_glucose_1h))
      if (r.blood_glucose_2h) parts.push('2h ' + formatRecordNumber(r.blood_glucose_2h))
      return parts.join('  ') + ' mmol/L'
    }
    case 'fetal_heart_rate':
      return r.fetal_heart_rate ? formatRecordNumber(r.fetal_heart_rate) + ' bpm' : ''
    case 'symptoms': {
      const s = getSymptoms()
      return s.length > 0 ? s.length + ' 项' : ''
    }
    case 'sleep': {
      // 入睡~起床时段优先读独立列 sleep_start/sleep_end；旧数据兼容从 note 的 "22:00~07:00" 解析
      let range = r.sleep_start && r.sleep_end ? `${r.sleep_start}~${r.sleep_end}` : ''
      if (!range && r.note) {
        const m = String(r.note).match(/(\d{1,2}:\d{2})\s*[~\-～]\s*(\d{1,2}:\d{2})/)
        if (m) range = `${m[1]}~${m[2]}`
      }
      const parts: string[] = []
      if (range) parts.push(range)
      if (r.sleep_hours) parts.push(formatRecordNumber(r.sleep_hours) + 'h')
      if (r.sleep_quality) parts.push(sleepQualityLabel(r.sleep_quality))
      return parts.join(' · ')
    }
    case 'exercise': {
      // 强度感受是可选项，只有用户真的选了才拼进去（不显示「未填」占位）
      const ex = (r.exercise_type || '运动') + (r.exercise_duration ? ' ' + formatRecordNumber(r.exercise_duration) + 'min' : '')
      return r.exercise_intensity ? ex + ' · ' + r.exercise_intensity : ex
    }
    case 'diet':
      if (!r.diet_note) return ''
      try {
        const meals = JSON.parse(r.diet_note)
        if (Array.isArray(meals)) return meals.map((m: any) => m.type + ': ' + (m.content || '').slice(0, 10)).join(' | ')
      } catch { /* old format */ }
      return r.diet_note.slice(0, 30) + (r.diet_note.length > 30 ? '…' : '')
    case 'medication': {
      const meds = getMedications()
      return meds.length > 0 ? meds.map((m: any) => m.name).join('、') : ''
    }
    case 'mood':
      return getMoodEmoji() + (r.mood_note ? ' ' + r.mood_note.slice(0, 10) : '')
    case 'water':
      return r.water_intake ? formatWaterDisplay(r.water_intake, unitPrefs.water, recordPrecision.value) : ''
    case 'stool':
      return getStoolPreview()
    case 'contraction': {
      // 🔴 三段各自独立拼接，不再嵌在「有没有 duration」的三元里：
      //    旧写法只填了间隔、没填持续时（hasData 判「有数据」），预览却是空串。
      //    疼痛程度走 utils/format 的唯一真源（历史『中度』→『明显』读时归一）。
      let t = r.contraction_duration != null && r.contraction_duration !== '' ? formatRecordNumber(r.contraction_duration) + 's' : ''
      if (r.contraction_interval != null && r.contraction_interval !== '') t += (t ? ' · ' : '') + formatRecordNumber(r.contraction_interval) + 'min间隔'
      const pain = normalizeContractionPain(r.contraction_pain)
      if (pain) t += (t ? ' · ' : '') + pain
      return t
    }
    case 'fetal_movement': {
      // 同宫缩：次数与用时各自独立拼接（只填用时不填次数的日子，预览不再是空串）
      let t = r.fetal_movement_count != null && r.fetal_movement_count !== '' ? formatRecordNumber(r.fetal_movement_count) + '次' : ''
      if (r.fetal_movement_duration != null && r.fetal_movement_duration !== '') t += (t ? ' · ' : '') + formatRecordNumber(r.fetal_movement_duration) + 'min'
      return t
    }
    case 'temperature':
      return r.body_temperature ? formatTempDisplay(r.body_temperature, unitPrefs.temp, recordPrecision.value) : ''
    case 'hcg':
      return r.hcg_value ? `${formatRecordNumber(r.hcg_value)} mIU/mL${r.hcg_weeks ? ' · 孕'+(formatRecordNumber(r.hcg_weeks) || r.hcg_weeks)+'周' : ''}` : ''
    case 'progesterone':
      return r.progesterone ? `${formatRecordNumber(r.progesterone)} ng/mL` : ''
    case 'estradiol':
      return r.estradiol ? `${formatRecordNumber(r.estradiol)} pg/mL` : ''
    case 'lh':
      return r.lh ? `${formatRecordNumber(r.lh)} mIU/mL` : ''
    case 'gestational_sac':
      return sacDisplay(r.gestational_sac_size, r.gestational_sac)
    case 'fundal_height':
      return r.fundal_height ? `${formatRecordNumber(r.fundal_height)} cm` : ''
    case 'abdominal_girth':
      return r.abdominal_girth ? `${formatRecordNumber(r.abdominal_girth)} cm` : ''
    case 'fetal_position':
      return r.fetal_position || ''
    case 'cervical_length':
      return r.cervical_length ? `${formatRecordNumber(r.cervical_length)} mm` : ''
    case 'amniotic_fluid_index':
      return r.amniotic_fluid_index ? `${formatRecordNumber(r.amniotic_fluid_index)} cm` : ''
    case 'umbilical_sd':
      return r.umbilical_sd ? `S/D ${formatRecordNumber(r.umbilical_sd)}` : ''
    case 'fetal_weight_est':
      return r.fetal_weight_est ? `${formatRecordNumber(r.fetal_weight_est)} g` : ''
    case 'hemoglobin':
      return r.hemoglobin ? `${formatRecordNumber(r.hemoglobin)} g/L` : ''
    case 'tsh':
      return r.tsh ? `${formatRecordNumber(r.tsh)} mIU/L` : ''
    case 'ferritin':
      return r.ferritin ? `${formatRecordNumber(r.ferritin)} ng/mL` : ''
    case 'vitamin_d':
      return r.vitamin_d ? `${formatRecordNumber(r.vitamin_d)} ng/mL` : ''
    case 'hba1c':
      return r.hba1c ? `${formatRecordNumber(r.hba1c)} %` : ''
    case 'bile_acid':
      return r.bile_acid ? `${formatRecordNumber(r.bile_acid)} μmol/L` : ''
    case 'uric_acid':
      return r.uric_acid ? `${formatRecordNumber(r.uric_acid)} μmol/L${r.uric_acid_period ? '('+r.uric_acid_period+')' : ''}` : ''
    case 'habit':
      return r.habit_text ? String(r.habit_text).slice(0, 30) : ''
    case 'supplement':
      return getSupplementPreview()
    case 'intimacy':
      return getIntimacyPreview()
    case 'plan': {
      // 优先展示当天的计划（待办）：带上时间，多条时给个总数
      if (dayPlans.value.length > 0) {
        const first = dayPlans.value[0]
        const time = first.trigger_time ? String(first.trigger_time).slice(0, 5) + ' ' : ''
        const title = String(first.title || '').slice(0, 22)
        const more = dayPlans.value.length > 1 ? ` 等 ${dayPlans.value.length} 项` : ''
        return time + title + more
      }
      // 历史数据：计划曾写在当天记录的 plan_text 里
      return r.plan_text ? r.plan_text.slice(0, 30) + (r.plan_text.length > 30 ? '…' : '') : ''
    }
    default: {
      if (isCustomRecordTypeId(type)) {
        const t = customRecordTypeById(type)
        return formatCustomRecordValue(t, customRecordValue(r, type))
      }
      return ''
    }
  }
}

function getSymptoms(): string[] {
  try {
    const raw = record.value.symptoms
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

function getMedications(): Array<{ name: string; dosage?: string }> {
  try {
    const raw = record.value.medication
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

function getMoodEmoji(): string {
  const m = record.value.mood
  // 映射统一取自 utils/format 的唯一真源；兜底沿用本页原有的 '😊'
  return moodEmojiOf(m, '😊')
}

function getStoolPreview(): string {
  const r = record.value
  if (!r.stool_record) return ''
  try {
    const s = JSON.parse(r.stool_record)
    return `${s.count || '?'}次 · ${s.consistency || ''}`
  } catch { return r.stool_record }
}

function getSupplementPreview(): string {
  const r = record.value
  if (!r.supplement_record) return ''
  try {
    const s = JSON.parse(r.supplement_record)
    return s.map((x: any) => x.name).join('、')
  } catch { return r.supplement_record }
}

function getIntimacyPreview(): string {
  const r = record.value
  if (!r.intimacy_record) return ''
  try {
    const s = JSON.parse(r.intimacy_record)
    const parts: string[] = []
    if (s.count != null) parts.push(s.count + '次')
    if (s.has_protection === 'yes') {
      const typeMap: Record<string, string> = { condom: '避孕套', pill: '口服避孕药', other: '其他' }
      parts.push('有措施' + (s.protection_type ? '(' + (typeMap[s.protection_type] || s.protection_type) + ')' : ''))
    } else {
      parts.push('无措施')
    }
    return parts.join(' · ')
  } catch { return r.intimacy_record }
}

function getStoolData(): any {
  try {
    return JSON.parse(record.value.stool_record || '{}')
  } catch { return {} }
}

function getSupplementList(): string[] {
  try {
    const arr = JSON.parse(record.value.supplement_record || '[]')
    return Array.isArray(arr) ? arr.map((x: any) => x.name || x) : []
  } catch { return [] }
}

function getIntimacyData(): any {
  try {
    return JSON.parse(record.value.intimacy_record || '{}')
  } catch { return {} }
}

function getTempClass(): string {
  const v = record.value.body_temperature
  if (!v) return 'value-neutral'
  if (v >= 36.0 && v <= 37.3) return 'value-normal'
  if (v > 37.3 && v <= 38.0) return 'value-warning'
  return 'value-alert'
}

function getTempStatusClass(): string {
  return getTempClass() === 'value-normal' ? 'tag-normal'
    : getTempClass() === 'value-warning' ? 'tag-warning'
    : 'value-alert' === getTempClass() ? 'tag-alert'
    : 'tag-neutral'
}

function getTempStatusLabel(): string {
  const v = record.value.body_temperature
  if (!v) return '--'
  if (v >= 36.0 && v <= 37.3) return '正常'
  if (v < 36.0) return '偏低'
  return '偏高'
}

const stoolConsistencyMap: Record<string, string> = { hard: '干硬', normal: '正常', soft: '偏软', diarrhea: '腹泻' }

function getStoolConsistencyClass(c?: string): string {
  if (!c) return 'tag-neutral'
  if (c === 'normal') return 'tag-normal'
  if (c === 'hard' || c === 'diarrhea') return 'tag-alert'
  return 'tag-warning'
}

function getStoolConsistencyLabel(c?: string): string {
  return stoolConsistencyMap[c || ''] || c || ''
}

/** 「正常高值」的起点：只影响列表着色，不是报警界值（报警界值在 utils/metric-ranges） */
const BP_ELEVATED_SYSTOLIC = 120
const BP_ELEVATED_DIASTOLIC = 80

function getSystolicClass(): string {
  const v = record.value.blood_pressure_systolic
  if (!v) return 'value-neutral'
  if (judgeValue(REF_RANGES.systolic, v) === 'high') return 'value-alert'
  return v >= BP_ELEVATED_SYSTOLIC ? 'value-warning' : 'value-normal'
}

function getDiastolicClass(): string {
  const v = record.value.blood_pressure_diastolic
  if (!v) return 'value-neutral'
  if (judgeValue(REF_RANGES.diastolic, v) === 'high') return 'value-alert'
  return v >= BP_ELEVATED_DIASTOLIC ? 'value-warning' : 'value-normal'
}

function getBpStatusClass(): string {
  const s = record.value.blood_pressure_systolic
  const d = record.value.blood_pressure_diastolic
  if (!s && !d) return 'tag-neutral'
  if (judgeValue(REF_RANGES.systolic, s) === 'high' || judgeValue(REF_RANGES.diastolic, d) === 'high') return 'tag-alert'
  if ((s && s >= BP_ELEVATED_SYSTOLIC) || (d && d >= BP_ELEVATED_DIASTOLIC)) return 'tag-warning'
  return 'tag-normal'
}

function getBpStatusLabel(): string {
  const s = record.value.blood_pressure_systolic
  const d = record.value.blood_pressure_diastolic
  if (!s && !d) return '--'
  if (judgeValue(REF_RANGES.systolic, s) === 'high' || judgeValue(REF_RANGES.diastolic, d) === 'high') return '偏高'
  if ((s && s >= BP_ELEVATED_SYSTOLIC) || (d && d >= BP_ELEVATED_DIASTOLIC)) return '正常高值'
  return '正常'
}

function getGlucoseValue(type: 'fasting' | '1h' | '2h'): number | null {
  const r = record.value
  switch (type) {
    case 'fasting': return r.blood_glucose_fasting ?? null
    case '1h': return r.blood_glucose_1h ?? null
    case '2h': return r.blood_glucose_2h ?? null
  }
}

/**
 * 血糖三档里的「异常」起点（达到这条线才算「异常」，中间那段算「偏高」）。
 * 「正常」的分界不在这里写死，统一由 utils/metric-ranges 给出：
 * 空腹 <5.3、餐后1h <7.8、餐后2h <6.7（妊娠期血糖管理目标，日常自测口径）。
 * 这里的两档更重：空腹 ≥7.0 / 餐后 ≥11.1 是**显性糖尿病（孕前糖尿病）**的界值，
 * 到了这个量级不再是"今天吃多了"，该去医院而不是继续看曲线。
 */
const GLUCOSE_ALERT_FROM: Record<'fasting' | '1h' | '2h', number> = { fasting: 7.0, '1h': 11.1, '2h': 11.1 }

function glucoseRange(type: 'fasting' | '1h' | '2h') {
  if (type === 'fasting') return REF_RANGES.glucoseFasting
  if (type === '1h') return REF_RANGES.glucose1h
  return REF_RANGES.glucose2h
}

function getGlucoseClass(type: 'fasting' | '1h' | '2h'): string {
  const v = getGlucoseValue(type)
  if (v === null) return 'value-neutral'
  if (judgeValue(glucoseRange(type), v) === 'ok') return 'value-normal'
  return v < GLUCOSE_ALERT_FROM[type] ? 'value-warning' : 'value-alert'
}

function getGlucoseStatusClass(type: 'fasting' | '1h' | '2h'): string {
  return getGlucoseClass(type) === 'value-normal' ? 'tag-normal'
    : getGlucoseClass(type) === 'value-warning' ? 'tag-warning'
    : getGlucoseClass(type) === 'value-alert' ? 'tag-alert'
    : 'tag-neutral'
}

function getGlucoseStatusLabel(type: 'fasting' | '1h' | '2h'): string {
  const v = getGlucoseValue(type)
  if (v === null) return '--'
  if (judgeValue(glucoseRange(type), v) === 'ok') return '正常'
  return v < GLUCOSE_ALERT_FROM[type] ? '偏高' : '异常'
}

function getFhrClass(): string {
  const v = record.value.fetal_heart_rate
  if (!v) return 'value-neutral'
  return judgeValue(REF_RANGES.fetalHeartRate, v) === 'ok' ? 'value-normal' : 'value-alert'
}

function getFhrStatusClass(): string {
  const v = record.value.fetal_heart_rate
  if (!v) return 'tag-neutral'
  return judgeValue(REF_RANGES.fetalHeartRate, v) === 'ok' ? 'tag-normal' : 'tag-alert'
}

function getFhrStatusLabel(): string {
  const v = record.value.fetal_heart_rate
  if (!v) return '--'
  const verdict = judgeValue(REF_RANGES.fetalHeartRate, v)
  if (verdict === 'ok') return '正常'
  return verdict === 'low' ? '偏慢' : '偏快'
}

// 睡眠质量的取值归一与中文标签统一取自 utils/format 的唯一真源
// （以前这里自己抄了一份 good/fair/poor ↔ 好/一般/差的映射，首页又抄了一份，
//   统计面板干脆没抄 —— 同一个字段三处口径不一）
function getSleepQualityLabel(): string {
  return sleepQualityLabel(record.value.sleep_quality)
}

function getSleepQualityClass(): string {
  switch (normalizeSleepQuality(record.value.sleep_quality)) {
    case 'good': return 'value-normal'
    case 'fair': return 'value-warning'
    case 'poor': return 'value-alert'
    default: return 'value-neutral'
  }
}

function getSleepQualityWidth(): string {
  switch (normalizeSleepQuality(record.value.sleep_quality)) {
    case 'good': return '80%'
    case 'fair': return '50%'
    case 'poor': return '25%'
    default: return '0%'
  }
}
</script>

<style scoped>
.record-list {
  flex: 1;
  padding: 0 2px;
}

.category-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 4px 0 16px;
}

.category-item {
  background: var(--bg-card, #ffffff);
  border-bottom: 1px solid var(--border-color, #f5f5f5);
  transition: background 0.15s ease;
}

.category-item.has-data {
  background: var(--bg-card, #ffffff);
  border-bottom: 1px solid var(--border-color, #f5f5f5);
}

.category-item:last-child {
  border-bottom: none;
}

.row-open { position: absolute; inset: 0; width: 100%; border: 0; background: transparent; border-radius: inherit; cursor: pointer; }
.row-open:focus-visible, .row-delete-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -3px; }
.category-row {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 5px 8px;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  min-height: 52px;
  transition: background 0.15s ease;
}

.category-row:hover {
  background: var(--bg-hover, rgba(248, 250, 252, 0.6));
}

.category-row:active {
  background: var(--bg-color, #f8fafc);
}

.row-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  flex: 1 1 115px;
  overflow-wrap: anywhere;
  min-width: 0;
}

.row-icon {
  font-size: 20px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  flex-shrink: 0;
}

.row-label {
  font-size: 15px;
  font-weight: 500;
  color: var(--text-color, #1e293b);
}

.row-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.row-right {
  display: flex;
  align-items: center;
  max-width: 100%;
  margin-left: auto;
  min-width: 0;
}

.add-circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1.5px solid currentColor;
  font-size: 16px;
  font-weight: 500;
  line-height: 1;
  transition: transform 0.15s ease;
}

.add-circle:active {
  transform: scale(0.9);
}

.row-preview {
  font-size: 13px;
  color: var(--text-secondary, #64748b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 160px;
  text-align: right;
  font-weight: 400;
  margin-right: 6px;
}

.row-edit-icon {
  font-size: 14px;
  flex-shrink: 0;
  opacity: 0.6;
  transition: opacity 0.15s ease;
}

.category-row:hover .row-edit-icon {
  opacity: 1;
}

/* 胎动/宫缩行的「查看」提示：点整行打开「每次明细」弹窗（不是编辑，故不显示铅笔） */
.row-view-hint {
  font-size: 12px;
  flex-shrink: 0;
  color: var(--primary-color, #c44680);
  opacity: 0.75;
  transition: opacity 0.15s ease;
}

.category-row:hover .row-view-hint {
  opacity: 1;
}

/* 记录项自己的备注（换行显示在条目下方，长文本最多两行，不挤占右侧预览） */
.row-note {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 0 16px 10px 64px;
  font-size: 12px;
  line-height: 1.5;
}
.row-note-label {
  flex-shrink: 0;
  color: var(--text-hint, #94a3b8);
}
.row-note-text {
  color: var(--text-secondary, #64748b);
  white-space: pre-wrap;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* 单项删除按钮：和编辑铅笔留出间距，触控区域够大但不抢主操作 */
.row-delete-btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  margin-left: 4px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-hint, #94a3b8);
  cursor: pointer;
  flex-shrink: 0;
  transition: color 0.15s ease, background 0.15s ease;
}
.row-delete-btn:hover {
  color: var(--error-color);
  background: var(--bg-tint-danger);
}
.row-delete-btn:active {
  background: var(--bg-tint-danger);
  color: var(--error-ink);
}

.toggle-group {
  display: flex;
  gap: 4px;
  background: var(--bg-color-2, #f5f5f5);
  border-radius: 6px;
  padding: 2px;
}

.toggle-btn {
  padding: 4px 12px;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 500;
  color: #999;
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s;
}

.toggle-btn.active {
  background: #ff4d6a;
  color: #fff;
}

.action-icon {
  font-size: 18px;
  color: var(--text-hint, #94a3b8);
}

.link-icon {
  font-size: 22px;
  font-weight: 300;
}

.camera-icon {
  font-size: 18px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  min-height: 52px;
  transition: background 0.15s ease;
  gap: 12px;
}

.card-header:hover {
  background: var(--bg-hover, rgba(248, 250, 252, 0.5));
}

.card-header:active {
  background: var(--bg-color, #f8fafc);
}

.card-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.card-icon {
  font-size: 20px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  flex-shrink: 0;
}

.card-label {
  font-size: 15px;
  font-weight: 500;
  color: var(--text-color, #1e293b);
}

.card-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.card-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  justify-content: flex-end;
  min-width: 0;
}

.card-preview {
  font-size: 13px;
  color: var(--text-secondary, #64748b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 200px;
  text-align: right;
  font-weight: 400;
}

.card-expand-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  color: var(--text-hint, #94a3b8);
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}

.card-expand-icon.is-open {
  transform: rotate(90deg);
}

.card-content-wrapper {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

.card-content-wrapper.is-open {
  grid-template-rows: 1fr;
}

.card-content {
  padding: 0 16px 14px;
  border-top: 1px solid var(--border-color, #f1f5f9);
  overflow: hidden;
}

.detail-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0 6px;
}

.detail-value-large {
  font-size: 28px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
  line-height: 1.15;
  letter-spacing: -0.02em;
}

.detail-unit {
  font-size: 14px;
  font-weight: 400;
  color: var(--text-secondary, #64748b);
}

.detail-unit-sm {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-hint, #94a3b8);
}

.detail-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 13px;
  color: var(--text-secondary, #64748b);
}

.meta-hint {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  margin-left: 4px;
}

.detail-text {
  padding: 8px 0;
  font-size: 14px;
  color: var(--text-color, #1e293b);
  line-height: 1.7;
  word-break: break-word;
}

.diet-meal-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.diet-meal-detail {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.diet-meal-tag {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 4px;
  background: var(--bg-tint-cream, #fef3c7);
  color: var(--warning-ink, #92400e);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
}
.diet-meal-content {
  font-size: 14px;
  color: var(--text-color, #1e293b);
  line-height: 1.6;
}

.value-neutral {
  color: var(--text-color, #1e293b);
}

/* 状态文字：与 .tag-* 胶囊同口径走语义 ink（此前硬写 #22c55e/#f59e0b/#ef4444
   三个亮填充色，直接写字对比度不达标，且深色模式下没有翻转版本）。
   兜底 hex 保留原值（令牌生效时走令牌，防御兜底走原值）。 */
.value-normal {
  color: var(--success-ink, #22c55e);
}

.value-warning {
  color: var(--warning-ink, #f59e0b);
}

.value-alert {
  color: var(--error-ink, #ef4444);
}

.status-tag {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}

.tag-normal {
  background: var(--bg-tint-mint, #dcfce7);
  color: var(--success-ink, #166534);
}

.tag-warning {
  background: var(--bg-tint-cream, #fef3c7);
  color: var(--warning-ink, #92400e);
}

.tag-alert {
  background: var(--bg-tint-danger, #fee2e2);
  color: var(--error-ink, #991b1b);
}

.tag-neutral {
  background: var(--bg-color, #f1f5f9);
  color: var(--text-secondary, #64748b);
}

.bp-row {
  justify-content: center;
  gap: 24px;
  padding: 12px 0 8px;
}

.bp-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.bp-label {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.bp-value {
  font-size: 32px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.02em;
}

.bp-unit {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
}

.bp-divider {
  font-size: 24px;
  font-weight: 300;
  color: var(--border-color, #cbd5e1);
  padding-top: 8px;
  line-height: 1;
}

.glucose-table {
  width: 100%;
  border-collapse: collapse;
  margin: 6px 0 2px;
  font-size: 13px;
}

.glucose-table th {
  text-align: left;
  padding: 8px 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-hint, #94a3b8);
  border-bottom: 1px solid var(--border-color, #f1f5f9);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.glucose-table td {
  padding: 10px 6px;
  border-bottom: 1px solid var(--border-color, #f1f5f9);
  color: var(--text-color, #1e293b);
  font-weight: 500;
}

.glucose-table td:first-child {
  color: var(--text-secondary, #64748b);
  font-size: 13px;
}

.glucose-table td:last-child {
  text-align: right;
}

.glucose-table tr:last-child td {
  border-bottom: none;
}

.glucose-period {
  font-size: 13px;
  color: var(--text-secondary, #64748b);
}

.fhr-row {
  justify-content: center;
  gap: 16px;
}

.fhr-icon {
  font-size: 32px;
  line-height: 1;
}

.fhr-meta {
  justify-content: center;
}

.tag-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 0;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  padding: 6px 16px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 500;
  background: var(--stage-early-bg, #FFF3E0);
  color: var(--stage-early-color, #E65100);
  line-height: 1.4;
  transition: transform 0.15s ease;
}

.tag-chip:active {
  transform: scale(0.96);
}

.sleep-main {
  justify-content: center;
  padding: 12px 0 8px;
}

.sleep-quality-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0 4px;
}

.sq-label {
  font-size: 12px;
  color: var(--text-hint, #94a3b8);
  flex-shrink: 0;
  font-weight: 500;
}

.sq-bar-track {
  flex: 1;
  height: 8px;
  background: var(--bg-color, #f1f5f9);
  border-radius: 4px;
  overflow: hidden;
}

.sq-bar-fill {
  height: 100%;
  border-radius: 4px;
  transition: width 0.6s cubic-bezier(0.4, 0, 0.2, 1);
}

/* 方块填充：走语义填充色令牌（--*-color 对比度 3:1 即够，本来就是画条不是写字）。
   去掉原先的装饰性微渐变（green-500→400 两颗相邻色）—— 两端取同一令牌即可；
   深色模式下这些填充色沿用亮值（3:1 对深底同样达标）。 */
.sq-bar-fill.value-normal {
  background: var(--success-color, #22c55e);
}

.sq-bar-fill.value-warning {
  background: var(--warning-color, #f59e0b);
}

.sq-bar-fill.value-alert {
  background: var(--error-color, #ef4444);
}

.sq-text {
  font-size: 13px;
  font-weight: 600;
  flex-shrink: 0;
  min-width: 30px;
}

.exercise-main {
  justify-content: space-between;
  align-items: baseline;
}

.exercise-type {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-color, #1e293b);
}

.exercise-duration {
  font-size: 20px;
  font-weight: 700;
  color: var(--primary-color, #6366f1);
}

.exercise-bar {
  height: 6px;
  background: var(--bg-color, #f1f5f9);
  border-radius: 3px;
  margin: 10px 0 6px;
  overflow: hidden;
}


.med-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 6px 0;
}

.med-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: var(--bg-color, #f8fafc);
  border-radius: 12px;
  border: 1px solid var(--border-color, #f1f5f9);
  transition: background 0.15s ease;
}

.med-icon {
  font-size: 20px;
  flex-shrink: 0;
}

.med-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.med-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-color, #1e293b);
}

.med-dosage {
  font-size: 12px;
  color: var(--text-hint, #94a3b8);
  font-weight: 400;
}

.mood-main {
  justify-content: center;
  padding: 12px 0 8px;
}

.mood-emoji-large {
  font-size: 48px;
  line-height: 1;
  transition: transform 0.3s ease;
}

.mood-emoji-large:active {
  transform: scale(1.1);
}

.mood-note {
  font-size: 14px;
  color: var(--text-secondary, #64748b);
  font-style: italic;
  line-height: 1.6;
}

.diary-content {
  padding: 6px 0;
}

.diary-html {
  font-size: 14px;
  line-height: 1.8;
  color: var(--text-color, #1e293b);
  word-break: break-word;
}

.diary-html :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 10px;
  margin: 8px 0;
}

.diary-html :deep(p) {
  margin: 6px 0;
}

.diary-text {
  font-size: 14px;
  line-height: 1.8;
  color: var(--text-color, #1e293b);
  white-space: pre-wrap;
  word-break: break-word;
}

.weight-main {
  justify-content: center;
  gap: 16px;
}

/* ====== 饮水 ====== */
.water-main {
  justify-content: center;
  gap: 12px;
  padding: 14px 0 8px;
}
.water-icon { font-size: 32px; }

/* ====== 体温 ====== */
.temp-main {
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px 0 8px;
}
.temp-icon { font-size: 28px; }

/* ====== 便便 ====== */
.stool-count {
  font-size: 20px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}

/* ====== 营养补充 ====== */
.supplement-chip {
  background: var(--stage-mid-bg, #E0F2FE);
  color: var(--stage-mid-color, #0369A1);
}

/* ====== 爱爱 ====== */
.intimacy-detail {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 0;
}
.intimacy-badge {
  display: inline-flex;
  align-items: center;
  padding: 5px 14px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 600;
  background: var(--bg-tint-cream, #fef3c7);
  color: var(--warning-ink, #92400e);
}
.intimacy-badge.protected {
  background: var(--bg-tint-mint, #dcfce7);
  color: var(--success-ink, #166534);
}
.intimacy-badge.unprotected {
  background: var(--bg-tint-danger, #fee2e2);
  color: var(--error-ink, #991b1b);
}

/* ====== 宫缩 ====== */
.contr-main {
  gap: 16px;
  padding: 10px 0 6px;
}
.contr-icon { font-size: 26px; }
.contr-value {
  font-size: 18px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}
.contr-interval {
  display: block;
  font-size: 13px;
  color: var(--text-secondary, #64748b);
  margin-top: 2px;
}

/* ====== 胎动 ====== */
.fm-main {
  gap: 16px;
  padding: 10px 0 6px;
}
.fm-icon { font-size: 26px; }
.fm-value {
  font-size: 18px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}
.fm-duration {
  display: block;
  font-size: 13px;
  color: var(--text-secondary, #64748b);
  margin-top: 2px;
}

/* ====== hCG / 尿酸 ====== */
.hcg-main, .ua-main {
  justify-content: center;
  gap: 12px;
  padding: 12px 0 8px;
}
.hcg-icon, .ua-icon { font-size: 28px; }

/* ============ 电脑端适配 ============ */
@media (min-width: 769px) {
  .record-list {
    width: 100%;
    padding: 0;
  }

  .category-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: transparent;
    border-radius: 0;
    border: none;
    box-shadow: none;
    padding: 0;
    overflow: visible;
  }

  .category-item {
    background: var(--bg-card, #ffffff);
    border-radius: 14px;
    border: 1px solid var(--border-color, #f1f5f9);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
    border-bottom: none;
    transition: transform 0.15s ease, box-shadow 0.15s ease;
  }

  .category-item:hover {
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  }

  .category-item:last-child {
    border-bottom: none;
  }

  .category-row {
    padding: 16px 18px;
    min-height: 56px;
  }

  .category-row:hover {
    background: transparent;
  }

  .row-icon {
    width: 40px;
    height: 40px;
    font-size: 22px;
    border-radius: 12px;
  }

  .row-label {
    font-size: 15px;
  }

  .add-circle {
    width: 28px;
    height: 28px;
    font-size: 18px;
  }

  .row-preview {
    font-size: 13px;
    max-width: 180px;
  }

  .toggle-btn {
    padding: 6px 16px;
    font-size: 14px;
  }

  .detail-value-large {
    font-size: 32px;
  }

  .bp-value {
    font-size: 36px;
  }

  .glucose-table {
    font-size: 14px;
  }

  .tag-chip {
    padding: 8px 20px;
    font-size: 14px;
  }

  .med-item {
    padding: 12px 16px;
  }

  .mood-emoji-large {
    font-size: 56px;
  }
}

/* ============ 手机端适配 ============ */
@media (max-width: 768px) {
  .record-list {
    padding: 0;
  }

  .category-list {
    padding: 0;
  }

  .category-item {
    border-bottom: 1px solid var(--border-color, #f0f0f0);
  }

  .category-row {
    padding: 12px 16px;
    min-height: 48px;
  }

  .row-icon {
    width: 34px;
    height: 34px;
    font-size: 18px;
    border-radius: 8px;
  }

  .row-label {
    font-size: 15px;
  }

  .add-circle {
    width: 26px;
    height: 26px;
    font-size: 17px;
  }

  .row-preview {
    font-size: 13px;
    max-width: 150px;
  }

  .toggle-group {
    gap: 3px;
  }

  .toggle-btn {
    padding: 5px 10px;
    font-size: 13px;
  }

  .detail-value-large {
    font-size: 26px;
  }

  .detail-unit {
    font-size: 13px;
  }

  .bp-value {
    font-size: 30px;
  }

  .bp-divider {
    font-size: 22px;
  }

  .glucose-table {
    font-size: 13px;
  }

  .glucose-table th {
    font-size: 11px;
  }

  .glucose-table td {
    padding: 8px 4px;
    font-size: 13px;
  }

  .tag-chips {
    gap: 6px;
  }

  .tag-chip {
    padding: 6px 14px;
    font-size: 13px;
  }

  .med-item {
    padding: 10px 12px;
    gap: 10px;
  }

  .med-name {
    font-size: 14px;
  }

  .mood-emoji-large {
    font-size: 44px;
  }

  .exercise-type {
    font-size: 15px;
  }

  .exercise-duration {
    font-size: 18px;
  }

  .diary-html,
  .diary-text,
  .detail-text {
    font-size: 14px;
  }
}

/* ============ 超小屏幕适配 (< 375px) ============ */
@media (max-width: 374px) {
  .category-row {
    padding: 10px 12px;
  }

  .row-icon {
    width: 30px;
    height: 30px;
    font-size: 16px;
    border-radius: 8px;
  }

  .row-label {
    font-size: 14px;
  }

  .add-circle {
    width: 22px;
    height: 22px;
    font-size: 15px;
  }

  .detail-value-large {
    font-size: 24px;
  }

  .bp-value {
    font-size: 28px;
  }
}
</style>
