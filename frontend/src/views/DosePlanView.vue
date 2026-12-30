<template>
  <div class="dose-plan-view">
    <!-- 先展示当天可以操作的时段，设置说明随方案列表收起。 -->
    <DoseTodayCard ref="todayRef" :show-manage="false" />

    <!-- ===== 方案列表 ===== -->
    <div class="dp-section">
      <div class="dp-section-head">
        <h3>我的方案</h3>
        <button type="button" class="dp-add-btn" @click="openCreate">＋ 添加方案</button>
      </div>

      <div v-if="loadingPlans" class="dp-empty" role="status">正在读取方案…</div>
      <div v-else-if="loadError" class="dp-empty" role="alert">
        方案加载失败，请检查网络。<button type="button" class="dp-act" @click="loadPlans">重试</button>
      </div>
      <div v-else-if="!plans.length" class="dp-empty">还没有方案。可以按医嘱添加药品或营养补充计划。</div>

      <div v-for="p in plans" :key="p.id" class="dp-card" :class="{ disabled: !p.is_enabled }">
        <div class="dp-card-head">
          <div class="dp-identity">
            <span class="dp-kind" :class="p.kind">{{ p.kind_label || kindLabel(p.kind) }}</span>
            <strong class="dp-name">{{ p.name }}</strong>
            <span class="dp-dosage" v-if="p.dosage">{{ p.dosage }}</span>
          </div>
          <n-switch :value="p.is_enabled" :aria-label="`${p.name} 启用提醒`" @update:value="toggleEnabled(p)" />
        </div>

        <div class="dp-card-meta">
          <strong>{{ frequencyText(p) }} · {{ p.checkin_mode === 'per_time' ? `分 ${p.reminder_times.length} 次打卡` : '按天打卡' }}</strong>
          <span class="dp-meta-item">{{ p.checkin_mode === 'per_time' ? '计划' : '提醒' }} {{ timesText(p) }}</span>
          <span class="dp-meta-item" v-if="rangeText(p)">{{ rangeText(p) }}</span>
        </div>
        <div class="dp-card-note" v-if="p.note">{{ p.note }}</div>

        <div class="dp-card-actions">
          <span v-if="!p.is_enabled" class="dp-paused">已停用</span>
          <button type="button" class="dp-act" :aria-label="`编辑${p.name}`" @click="openEdit(p)">编辑</button>
          <button type="button" class="dp-act danger" :aria-label="`删除${p.name}`" @click="removePlan(p)">删除</button>
        </div>
      </div>
      <details class="dp-intro">
        <summary>同一种药，如何一天打卡多次？</summary>
        <p>编辑方案，选择「分次打卡」，分别填写每次服用的时间。若一天只服用一次、需要多次提醒，选择「按天打卡」。</p>
      </details>
    </div>

    <div class="dp-foot-tip">
      <span>需要到点提醒？</span>
      <router-link to="/settings">设置消息推送 ›</router-link>
    </div>

    <!-- ===== 新增 / 编辑 ===== -->
    <n-modal v-model:show="showDialog" preset="card" :title="editingId ? '编辑方案' : '添加方案'"
      :mask-closable="false" :closable="!saving" :close-on-esc="!saving"
      style="width:min(calc(100vw - 20px), 480px); margin-block: auto"
      :header-style="{ padding: '14px 18px' }" :content-style="{ padding: '0 14px 12px' }">
      <div class="dp-panel">
      <div class="dp-form">
        <div class="dp-field">
          <label class="dp-label">类型</label>
          <div class="dp-seg">
            <button type="button" class="dp-seg-btn" :class="{ active: form.kind === 'medication' }" @click="form.kind = 'medication'">💊 药品</button>
            <button type="button" class="dp-seg-btn" :class="{ active: form.kind === 'supplement' }" @click="form.kind = 'supplement'">🥛 营养补充</button>
          </div>
        </div>

        <div class="dp-field" v-if="!editingId">
          <label class="dp-label">常用模板（可选）</label>
          <div class="dp-tpls">
            <button type="button" class="dp-tpl" v-for="t in PRESETS" :key="t.name" @click="applyPreset(t)">{{ t.name }}</button>
          </div>
        </div>

        <div class="dp-field">
          <label class="dp-label">名称 <em>*</em></label>
          <input v-model="form.name" class="dp-input" placeholder="如：优甲乐 / 叶酸" maxlength="40" />
        </div>

        <div class="dp-field">
          <label class="dp-label">每次剂量</label>
          <input v-model="form.dosage" class="dp-input" placeholder="如：1 片 / 50μg / 0.4mg" maxlength="40" />
        </div>

        <div class="dp-field">
          <label class="dp-label">打卡方式</label>
          <div class="dp-seg">
            <button type="button" class="dp-seg-btn" :class="{ active: form.checkin_mode === 'daily' }"
              :aria-pressed="form.checkin_mode === 'daily'" @click="setMode('daily')">按天打卡</button>
            <button type="button" class="dp-seg-btn" :class="{ active: form.checkin_mode === 'per_time' }"
              :aria-pressed="form.checkin_mode === 'per_time'" @click="setMode('per_time')">分次打卡</button>
          </div>
          <div class="dp-help" aria-live="polite">
            {{ form.checkin_mode === 'per_time' ? '每个时间分别记录一次。打卡后，其他时段仍会提醒。' : '一天只记一次。多个时间仅用于重复提醒。' }}
          </div>
        </div>

        <div class="dp-field">
          <label class="dp-label">{{ form.checkin_mode === 'per_time' ? '计划服用时间' : '提醒时间' }}（最多 6 个）</label>
          <div class="dp-times">
            <!-- ⚠️ key 必须用稳定 id，不能用下标 i：
                 这个列表**会在中间删除**（removeTime(i)），用下标当 key 时 Vue 会
                 复用被删项的 DOM，导致删一行后光标/焦点跳到别的时间框。
                 addTime/removeTime 里与 timeKeys 成对增删。 -->
            <div class="dp-time-row" v-for="(t, i) in form.reminder_times" :key="timeKeys.keyList[i]">
              <span class="dp-time-label">{{ form.checkin_mode === 'per_time' ? `第 ${i + 1} 次` : `提醒 ${i + 1}` }}</span>
              <input v-model="form.reminder_times[i]" type="time" class="dp-input dp-time" :aria-label="`第 ${i + 1} 个时间`" />
              <button type="button" class="dp-time-del" @click="removeTime(i)" v-if="form.reminder_times.length > 1" :aria-label="`删除第 ${i + 1} 个提醒时间点`">×</button>
            </div>
            <button type="button" class="dp-time-add" @click="addTime" v-if="form.reminder_times.length < 6">{{ form.checkin_mode === 'per_time' ? '+ 增加一次服用' : '+ 增加一次提醒' }}</button>
          </div>
        </div>

        <div class="dp-field">
          <label class="dp-label">频率</label>
          <div class="dp-seg">
            <button type="button" class="dp-seg-btn" :class="{ active: form.frequency === 'daily' }" @click="form.frequency = 'daily'">每天</button>
            <button type="button" class="dp-seg-btn" :class="{ active: form.frequency === 'interval2' }" @click="form.frequency = 'interval2'">隔天</button>
            <button type="button" class="dp-seg-btn" :class="{ active: form.frequency === 'weekdays' }" @click="form.frequency = 'weekdays'">每周指定</button>
          </div>
        </div>

        <div class="dp-field" v-if="form.frequency === 'weekdays'">
          <label class="dp-label">星期（可多选）</label>
          <div class="dp-weekdays">
            <button
              type="button"
              class="dp-wd"
              :class="{ active: form.weekdays.includes(d.value) }"
              :aria-pressed="form.weekdays.includes(d.value)" :aria-label="`周${d.label}`"
              v-for="d in WEEKDAYS"
              :key="d.value"
              @click="toggleWeekday(d.value)"
            >{{ d.label }}</button>
          </div>
        </div>

        <div class="dp-field">
          <label class="dp-label">疗程日期（选填）</label>
          <div class="dp-dates">
            <label>开始<input v-model="form.start_date" type="date" class="dp-input" /></label>
            <label>结束<input v-model="form.end_date" type="date" class="dp-input" /></label>
          </div>
        </div>

        <div class="dp-field">
          <label class="dp-label">起止孕周（选填，医嘱常按孕周下）</label>
          <div class="dp-range">
            <input v-model="form.start_week" type="number" min="0" max="45" class="dp-input" placeholder="起始周" />
            <span class="dp-range-sep">至</span>
            <input v-model="form.end_week" type="number" min="0" max="45" class="dp-input" placeholder="结束周" />
          </div>
        </div>

        <div class="dp-field">
          <label class="dp-label">备注</label>
          <input v-model="form.note" class="dp-input" placeholder="如：空腹服用 / 饭后半小时" maxlength="120" />
        </div>

        <div class="dp-field dp-field-inline">
          <label class="dp-label">启用提醒</label>
          <n-switch v-model:value="form.is_enabled" />
        </div>

      </div>
      <div class="dp-footer">
        <p class="dp-err" role="alert" v-if="formError">{{ formError }}</p>
        <div class="dp-form-actions">
          <button type="button" class="dp-btn ghost" :disabled="saving" @click="showDialog = false">取消</button>
          <button type="button" class="dp-btn primary" :disabled="saving" @click="save">
            {{ saving ? '保存中…' : '保存' }}
          </button>
        </div>
      </div>
      </div>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
/** 用药 / 营养补充「医嘱计划」管理页。
 *
 * ⚠️ 日期、时间一律用原生 input（type=date / type=time）：
 *    naive-ui 的 n-date-picker / n-time-picker 绑 formatted-value 时
 *    传空字符串会直接崩（详见铁律 #十四），而这里起止日期本来就是选填。
 */
import { ref, reactive, onMounted, watch } from 'vue'
import { NSwitch, NModal, useMessage } from 'naive-ui'
import { dosePlanApi } from '@/api/dose-plan'
import { usePregnancyStore } from '@/stores/pregnancy'
import DoseTodayCard from '@/components/dose/DoseTodayCard.vue'
import * as doseText from '@/utils/dose'
import { useStableKeys } from '@/composables/useStableKeys'

const WEEKDAYS = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 7, label: '日' },
]

/** 常用模板：用户主要就是怕忘了优甲乐、叶酸这类每天固定要吃的 */
const PRESETS = [
  { name: '优甲乐', kind: 'medication', dosage: '按医嘱', reminder_times: ['08:00'], note: '空腹服用，与钙铁间隔 4 小时' },
  { name: '叶酸', kind: 'supplement', dosage: '0.4mg', reminder_times: ['08:00'], note: '' },
  { name: '钙片', kind: 'supplement', dosage: '600mg', reminder_times: ['20:00'], note: '' },
  { name: '铁剂', kind: 'supplement', dosage: '按医嘱', reminder_times: ['12:00'], note: '与钙片错开服用' },
  { name: 'DHA', kind: 'supplement', dosage: '200mg', reminder_times: ['12:00'], note: '' },
]

const { FREQ_LABEL, kindLabel } = doseText

const message = useMessage()
const pregnancyStore = usePregnancyStore()

const todayRef = ref<InstanceType<typeof DoseTodayCard> | null>(null)
const plans = ref<any[]>([])
const loadError = ref(false)
const loadingPlans = ref(true)
let planSeq = 0
const showDialog = ref(false)
const editingId = ref<string | null>(null)
const saving = ref(false)
const formError = ref('')

const form = reactive<any>({
  checkin_mode: 'daily',
  kind: 'medication',
  name: '',
  dosage: '',
  reminder_times: ['08:00'],
  frequency: 'daily',
  weekdays: [] as number[],
  start_date: '',
  end_date: '',
  start_week: '',
  end_week: '',
  note: '',
  is_enabled: true,
})

/** 提醒时间点的稳定 key（列表会在中间删除，下标当 key 会导致 DOM 复用错位） */
const timeKeys = useStableKeys(1)

function resetForm() {
  form.checkin_mode = 'daily'
  form.kind = 'medication'
  form.name = ''
  form.dosage = ''
  form.reminder_times = ['08:00']
  timeKeys.reset(1)
  form.frequency = 'daily'
  form.weekdays = []
  form.start_date = ''
  form.end_date = ''
  form.start_week = ''
  form.end_week = ''
  form.note = ''
  form.is_enabled = true
  formError.value = ''
}

function timesText(p: any) {
  const t = Array.isArray(p.reminder_times) ? p.reminder_times : []
  return t.length ? t.join(' · ') : '08:00'
}

function frequencyText(p: any) {
  const base = FREQ_LABEL[p.frequency] || '每天'
  if (p.frequency === 'weekdays') {
    const days = Array.isArray(p.weekdays) ? p.weekdays : []
    const labels = days.map((d: number) => WEEKDAYS.find((w) => w.value === d)?.label).filter(Boolean)
    return labels.length ? `每周 ${labels.join('')}` : base
  }
  return base
}

function rangeText(p: any) {
  const parts: string[] = []
  if (p.start_date || p.end_date) {
    parts.push(`${p.start_date || '起'} ~ ${p.end_date || '长期'}`)
  }
  if (p.start_week !== null && p.start_week !== undefined && p.start_week !== ''
    || p.end_week !== null && p.end_week !== undefined && p.end_week !== '') {
    parts.push(`孕 ${p.start_week ?? ''}-${p.end_week ?? ''} 周`)
  }
  return parts.join(' · ')
}

function setMode(mode: 'daily' | 'per_time') {
  if (mode === form.checkin_mode) return
  form.checkin_mode = mode
  formError.value = ''
  if (mode === 'per_time' && form.reminder_times.length === 1) addTime()
  if (mode === 'daily' && form.reminder_times.length > 1 && !form.reminder_times[form.reminder_times.length - 1]) {
    removeTime(form.reminder_times.length - 1)
  }
}
function addTime() {
  if (form.reminder_times.length >= 6) return
  form.reminder_times.push('')
  timeKeys.push()
}
function removeTime(i: number) {
  form.reminder_times.splice(i, 1)
  timeKeys.removeAt(i)
}
function toggleWeekday(v: number) {
  const idx = form.weekdays.indexOf(v)
  if (idx >= 0) form.weekdays.splice(idx, 1)
  else form.weekdays.push(v)
}
function applyPreset(t: any) {
  form.kind = t.kind
  form.name = t.name
  form.dosage = t.dosage
  form.reminder_times = t.reminder_times.slice()
  timeKeys.reset(form.reminder_times.length)
  form.note = t.note
}

async function loadPlans() {
  const seq = ++planSeq
  const pid = pregnancyStore.currentPregnancy?.id
  plans.value = []
  loadError.value = false
  loadingPlans.value = !!pid
  if (!pid) return
  try {
    const res = await dosePlanApi.list(pid)
    if (seq !== planSeq || pid !== pregnancyStore.currentPregnancy?.id) return
    if (!Array.isArray(res?.data)) throw new Error('方案格式有误')
    plans.value = res.data.map((it: any) => ({
      ...it,
      reminder_times: Array.isArray(it.reminder_times) ? it.reminder_times : [],
      weekdays: Array.isArray(it.weekdays) ? it.weekdays : [],
      is_enabled: !!it.is_enabled,
    }))
    loadError.value = false
  } catch (e) {
    // ⚠️ 失败不能伪装成「还没有方案」：接口挂了和真的没有方案必须能区分开
    if (seq !== planSeq) return
    plans.value = []
    loadError.value = true
  } finally {
    if (seq === planSeq) loadingPlans.value = false
  }
}

function openCreate() {
  editingId.value = null
  resetForm()
  showDialog.value = true
}

function openEdit(p: any) {
  editingId.value = p.id
  resetForm()
  form.checkin_mode = p.checkin_mode === 'per_time' ? 'per_time' : 'daily'
  form.kind = p.kind
  form.name = p.name
  form.dosage = p.dosage || ''
  form.reminder_times = (p.reminder_times || []).length ? p.reminder_times.slice() : ['08:00']
  timeKeys.reset(form.reminder_times.length)
  form.frequency = p.frequency || 'daily'
  form.weekdays = (p.weekdays || []).slice()
  form.start_date = p.start_date || ''
  form.end_date = p.end_date || ''
  form.start_week = p.start_week ?? ''
  form.end_week = p.end_week ?? ''
  form.note = p.note || ''
  form.is_enabled = !!p.is_enabled
  showDialog.value = true
}

async function save() {
  const p = pregnancyStore.currentPregnancy as any
  if (!p || !p.id || saving.value) return
  if (form.reminder_times.some((t: string) => !t)) {
    formError.value = '请填写每个时间，或删除空白项'
    return
  }
  if (new Set(form.reminder_times).size !== form.reminder_times.length) {
    formError.value = '时间重复，请为每次设置不同的时间'
    return
  }
  if (!form.name.trim()) {
    formError.value = '请填名称'
    return
  }
  // 允许「全部留空」——留空＝不限制，但不能只填一半导致区间反向
  if (form.start_date && form.end_date && form.start_date > form.end_date) {
    formError.value = '开始日期不能晚于结束日期'
    return
  }
  const sw = form.start_week === '' ? null : Number(form.start_week)
  const ew = form.end_week === '' ? null : Number(form.end_week)
  if (sw !== null && ew !== null && sw > ew) {
    formError.value = '开始孕周不能大于结束孕周'
    return
  }
  // ⚠️「每周指定」一个都不勾 = 后端不过滤 = 每天都提醒（上线前检查 #5）
  if (form.frequency === 'weekdays' && !form.weekdays.length) {
    formError.value = '每周指定至少要勾一天'
    return
  }
  formError.value = ''
  saving.value = true
  try {
    const payload: any = {
      pregnancy_id: p.id,
      kind: form.kind,
      name: form.name.trim(),
      dosage: form.dosage,
      checkin_mode: form.checkin_mode,
      reminder_times: [...form.reminder_times].sort(),
      frequency: form.frequency,
      weekdays: form.frequency === 'weekdays' ? form.weekdays : [],
      start_date: form.start_date || null,
      end_date: form.end_date || null,
      start_week: sw,
      end_week: ew,
      note: form.note,
      is_enabled: form.is_enabled ? 1 : 0,
    }
    if (editingId.value) await dosePlanApi.update(editingId.value, payload)
    else await dosePlanApi.create(payload)
    if (p.id !== pregnancyStore.currentPregnancy?.id) return
    showDialog.value = false
    message.success(editingId.value ? '已更新' : '已添加')
    await loadPlans()
    todayRef.value?.refresh()
  } catch (e: any) {
    if (p.id === pregnancyStore.currentPregnancy?.id) formError.value = e?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

/** 停/启用：:value 单向绑定，值由我们自己改（乐观更新，失败回滚） */
async function toggleEnabled(plan: any) {
  const val = !plan.is_enabled
  plan.is_enabled = val
  try {
    await dosePlanApi.update(plan.id, { is_enabled: val ? 1 : 0 })
    todayRef.value?.refresh()
  } catch (e) {
    plan.is_enabled = !val
    message.error('操作失败')
  }
}

async function removePlan(plan: any) {
  if (!window.confirm(`删除「${plan.name}」？它的打卡记录也会一起删除。`)) return
  try {
    await dosePlanApi.remove(plan.id)
    message.success('已删除')
    await loadPlans()
    todayRef.value?.refresh()
  } catch (e) {
    message.error('删除失败')
  }
}

onMounted(loadPlans)

// 0.0.41 起 App.vue 把孕期档案预取推迟到 Web 访问状态探测之后且刻意不 await：
// 直接打开/刷新本页时 onMounted 会早于档案就绪，loadPlans 因 currentPregnancy 为空直接 return，
// 页面就永远停在「还没有方案」（2026-12-30 真机复现）。档案就绪（或切换档案）后补拉一次。
watch(() => pregnancyStore.currentPregnancy?.id, () => {
  showDialog.value = false
  loadPlans()
})
</script>

<style scoped>
.dose-plan-view {
  padding: var(--space-4, 16px);
  max-width: var(--layout-max-width, 920px);
  margin: 0 auto;
}

.dp-intro { margin-top: 8px; border-top: 1px solid var(--border-color-soft); font-size: 13px; color: var(--text-secondary); }
.dp-intro summary { padding: 12px 0; line-height: 20px; min-height: 44px; cursor: pointer; font-weight: 550; }
.dp-intro summary:focus-visible { outline: 2px solid var(--primary-color); }
.dp-intro p { margin: 0 0 8px; line-height: 1.7; }

.dp-section {
  background: var(--bg-card);
  border-radius: var(--radius-lg, 16px);
  padding: 16px 18px;
  box-shadow: var(--shadow-sm);
}
.dp-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.dp-section-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-color);
}
.dp-add-btn {
  border: 1px solid var(--primary-color);
  background: var(--bg-card);
  color: var(--primary-color);
  font-size: 12.5px;
  font-weight: 600;
  padding: 5px 12px;
  border-radius: var(--radius-full, 9999px);
  cursor: pointer;
}

.dp-empty {
  font-size: 13px;
  color: var(--text-hint);
  padding: 8px 0;
}

.dp-card {
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 12px);
  padding: 12px 14px;
  margin-bottom: 10px;
  background: var(--bg-card);
}
.dp-card.disabled { background: var(--bg-color); }
.dp-paused { color: var(--text-secondary); font-size: 13px; margin-right: auto; align-self: center; }
.dp-card-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 10px;
}
.dp-identity { display: flex; flex-wrap: wrap; gap: 4px 7px; min-width: 0; align-items: baseline; line-height: 1.5; }
.dp-identity > * { min-width: 0; max-width: 100%; }
.dp-kind {
  padding: 2px 7px;
  border-radius: var(--radius-xs, 4px);
  font-size: 11.5px;
  font-weight: 600;
}
.dp-kind.medication { background: var(--bg-tint-blue); color: var(--info-ink); }
.dp-kind.supplement { background: var(--bg-tint-mint); color: var(--success-ink); }
.dp-name { font-size: 14.5px; font-weight: 600; color: var(--text-color); }
.dp-dosage { font-size: 12.5px; color: var(--text-secondary); }

.dp-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 6px;
}
.dp-meta-item { font-size: 12.5px; color: var(--text-hint); }
.dp-card-note {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--text-secondary);
}
.dp-card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 14px;
  margin-top: 8px;
}
.dp-act {
  border: none;
  background: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--primary-color);
  cursor: pointer;
  padding: 0;
}
.dp-act.danger { color: var(--error-ink); }

.dp-foot-tip {
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--text-hint);
  line-height: 1.6;
}
.dp-foot-tip { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px; }
.dp-foot-tip a { color: var(--rose-ink); font-weight: 600; text-decoration: none; min-height: 44px; display: inline-flex; align-items: center; }
@media (max-width: 520px) {
  .dose-plan-view { padding: 12px 12px max(20px, env(safe-area-inset-bottom)); }
  .dp-section { padding: 10px 14px 4px; border: 1px solid var(--border-color-soft); }
  .dp-section-head { margin-bottom: 4px; }
  .dp-add-btn { background: var(--bg-tint-pink); border: none; border-radius: 12px; padding: 0 12px; font-size: 13px; }
  .dp-card { margin: 0; padding: 14px 0 4px; border: 0; border-radius: 0; border-top: 1px solid var(--border-color-soft); }
  .dp-card.disabled { background: var(--bg-card); }
  .dp-card-head { align-items: start; }
  .dp-kind { font-size: 12px; border-radius: 6px; }
  .dp-name { font-size: 15px; }
  .dp-card-meta { display: grid; gap: 3px; margin-top: 8px; font-variant-numeric: tabular-nums; }
  .dp-meta-item, .dp-card-note, .dp-dosage { font-size: 13px; line-height: 1.5; color: var(--text-secondary); }
  .dp-card-actions { align-items: center; gap: 14px; margin-top: 4px; }
  .dp-card-actions .dp-act { padding: 0 10px; font-size: 13px; }
  .dp-card-actions .danger { color: var(--text-secondary); font-weight: 500; }
  .dp-intro, .dp-foot-tip { margin-top: 0; }
}

/* ===== 表单 ===== */
.dp-form { display: flex; flex-direction: column; gap: 14px; }
.dp-field { display: flex; flex-direction: column; gap: 6px; }
.dp-field-inline { flex-direction: row; align-items: center; justify-content: space-between; }
.dp-label { font-size: 12.5px; font-weight: 600; color: var(--text-secondary); }
.dp-label em { color: var(--error-color); font-style: normal; }

.dp-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  font-size: 14px;
  font-family: inherit;
  color: var(--text-color);
  background: var(--bg-card);
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-sm, 8px);
}
.dp-input:focus { outline: none; border-color: var(--primary-color); }

.dp-seg { display: flex; gap: 8px; }
.dp-seg-btn {
  flex: 1;
  padding: 7px 10px;
  font-size: 13px;
  font-family: inherit;
  color: var(--text-secondary);
  background: var(--bg-card);
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-sm, 8px);
  cursor: pointer;
}
.dp-seg-btn.active {
  color: var(--primary-color);
  border-color: var(--primary-color);
  background: var(--bg-tint-pink);
  font-weight: 600;
}

.dp-tpls { display: flex; flex-wrap: wrap; gap: 6px; }
.dp-tpl {
  padding: 4px 10px;
  font-size: 12.5px;
  font-family: inherit;
  color: var(--text-secondary);
  background: var(--bg-color-2);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-full, 9999px);
  cursor: pointer;
}

.dp-times { display: flex; flex-direction: column; gap: 6px; }
.dp-time-row { display: flex; align-items: center; gap: 6px; }
.dp-time { flex: 1; }
.dp-time-del {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border: 1px solid var(--border-color-strong);
  background: var(--bg-card);
  color: var(--error-ink);
  border-radius: var(--radius-sm, 8px);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
}
.dp-time-add {
  align-self: flex-start;
  border: none;
  background: none;
  color: var(--primary-color);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 0;
}

.dp-weekdays { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.dp-wd {
  padding: 0;
  min-width: 0;
  height: 44px;
  font-size: 13px;
  font-family: inherit;
  color: var(--text-secondary);
  background: var(--bg-card);
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-sm, 8px);
  cursor: pointer;
}
.dp-wd.active {
  background: var(--primary-color);
  border-color: var(--primary-color);
  color: var(--text-inverse);
  font-weight: 600;
}

.dp-range { display: flex; align-items: center; gap: 8px; }
.dp-range-sep { font-size: 12.5px; color: var(--text-hint); flex-shrink: 0; }

.dp-err { margin: 0; font-size: 12.5px; color: var(--error-ink); }

.dp-form-actions { display: flex; gap: 10px; justify-content: flex-end; }
.dp-btn {
  padding: 8px 18px;
  font-size: 13.5px;
  font-family: inherit;
  font-weight: 600;
  border-radius: var(--radius-full, 9999px);
  cursor: pointer;
}
.dp-btn.ghost {
  background: var(--bg-card);
  border: 1px solid var(--border-color-strong);
  color: var(--text-secondary);
}
.dp-btn.primary {
  background: var(--primary-color);
  border: 1px solid var(--primary-color);
  color: var(--text-inverse);
}
.dp-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.dp-help, .dp-time-label { font-size: 12.5px; color: var(--text-secondary); line-height: 1.6; }
.dp-time-label { min-width: 48px; }
.dp-card-meta strong { font-size: 12.5px; color: var(--rose-ink); }
.dp-dates { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 188px), 1fr)); gap: 8px; }
.dp-dates label { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: center; font-size: 13px; color: var(--text-secondary); }
.dp-dates input, .dp-time { min-width: 0; max-width: 100%; font-variant-numeric: tabular-nums; }
.dp-input::-webkit-date-and-time-value { text-align: left; }
.dp-card-head .n-switch { justify-self: end; }
.dp-card { overflow-wrap: anywhere; }
.dp-act, .dp-btn, .dp-time-add, .dp-seg-btn, .dp-add-btn { min-height: 44px; min-width: 44px; }
.dp-input { min-width: 0; min-height: 44px; }
.dp-act, .dp-seg-btn.active, .dp-add-btn, .dp-time-add { color: var(--rose-ink); }
.dp-panel button:focus-visible, .dp-section button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
/* 弹窗内只有字段区滚动；校验提示及操作栏独立占位，不叠在最后一个字段上。 */
.dp-panel {
  display: flex; flex-direction: column; min-width: 0;
  max-height: calc(90vh - 78px);
  max-height: min(78dvh, calc(100dvh - 96px - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
}
.dp-form { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 4px 4px 14px; }
.dp-field { flex-shrink: 0; min-width: 0; }
.dp-footer { flex-shrink: 0; border-top: 1px solid var(--border-color-soft); padding: 12px 4px 0; }
.dp-footer .dp-err { margin-bottom: 10px; line-height: 1.5; overflow-wrap: anywhere; }
@media (max-width: 520px) {
  .dp-form { gap: 16px; }
  .dp-field { gap: 7px; }
  .dp-label { font-size: 13.5px; color: var(--text-color); }
  .dp-seg { gap: 4px; padding: 4px; border-radius: 14px; background: var(--bg-color); }
  .dp-seg-btn { min-width: 0; padding: 5px 2px; background: none; border-color: transparent; border-radius: 10px; }
  .dp-seg-btn.active { background: var(--bg-card); box-shadow: var(--shadow-xs); border-color: var(--border-color-strong); }
  .dp-help { font-size: 13px; }
  .dp-times { gap: 8px; }
  .dp-time-row { padding: 6px; gap: 6px; background: var(--bg-tint-pink); border-radius: 12px; }
  .dp-time-label { text-align: center; color: var(--rose-ink); font-weight: 600; }
  .dp-time { padding-inline: 6px; }
  .dp-time-del { background: transparent; border: none; font-size: 22px; }
  .dp-time-add { align-self: stretch; border: 1px dashed var(--border-color-strong); border-radius: 10px; font-size: 14px; }
  .dp-tpl { min-height: 40px; }
  .dp-form-actions { display: grid; grid-template-columns: 1fr 2fr; gap: 10px; }
  .dp-btn { border-radius: 12px; font-size: 15px; }
}
</style>
