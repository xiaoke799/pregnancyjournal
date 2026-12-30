<template>
  <section v-if="hasProfile" class="dose-card" :aria-busy="loading" aria-labelledby="dose-card-title">
    <div class="dose-head">
      <h3 id="dose-card-title">
        <n-icon class="dose-head-icon" aria-hidden="true"><MedicalOutline /></n-icon>
        <span>今日用药<span class="dose-title-extra"> / 补充</span></span>
      </h3>
      <div class="dose-actions">
        <button type="button" class="dose-manage" :disabled="writing" @click="historyOpen = true">服用记录</button>
        <router-link v-if="showManage" to="/dose-plan" class="dose-manage" aria-label="管理用药和营养补充计划">管理 ›</router-link>
      </div>
    </div>
    <div v-if="total && !loadError" class="progress">
      <div class="dose-bar" role="progressbar" aria-label="今日用药与补充完成进度"
        :aria-valuemin="0" :aria-valuemax="total" :aria-valuenow="taken">
        <div class="dose-bar-fill" :style="{ width: percent + '%' }" aria-hidden="true"></div>
      </div>
      <span class="dose-count" aria-live="polite" :aria-label="`今日已完成 ${taken} / ${total} 次`">已记 {{ taken }}/{{ total }} 次</span>
    </div>
    <div v-if="loading && !items.length" class="dose-empty" role="status">正在读取今日用药…</div>
    <div v-else-if="loadError" class="dose-error" role="alert">
      <span>今日用药加载失败，请检查网络后重试</span>
      <button type="button" class="dose-retry" :disabled="loading" @click="load">重试</button>
    </div>
    <div v-else-if="!items.length" class="dose-empty">
      今天没有用药或补充计划。
      <router-link v-if="showManage" to="/dose-plan" class="dose-empty-link">按医嘱添加计划 ›</router-link>
    </div>
    <article v-for="it in items" :key="it.id" class="dose-group">
      <div class="dose-line">
        <span class="dose-kind" :class="it.kind">{{ it.kind_label || kindLabel(it.kind) }}</span>
        <strong>{{ it.name }}</strong>
        <span v-if="it.dosage" class="dose-dosage">{{ it.dosage }}</span>
      </div>
      <div class="dose-sub">{{ doseScheduleText(it) }}</div>
      <div v-if="it.unassigned" class="pending" role="status">
        <strong>今天已有一条未分时段的记录</strong>
        <div>{{ checkinClock(it.unassigned.taken_at, recordDay) || '时间未知' }} 打卡。请在下方选择它对应的时段，未确认前暂停此项提醒。</div>
        <button type="button" :disabled="loading || !!busy[it.id]" @click="undoPending(it)">撤销这条记录</button>
      </div>
      <div class="slots" :class="{ split: it.slots.length > 1 }">
        <button v-for="slot in it.slots" :key="slot.scheduled_time" type="button" class="dose-item"
          :class="{ taken: slot.taken }" :disabled="loading || !!busy[it.id]"
          :aria-busy="!!busy[it.id]" :aria-pressed="slot.taken"
          :aria-label="doseItemAriaLabel(it, slot, !!it.unassigned)" @click="toggle(it, slot)">
          <span class="slot-main">
            <span class="slot-time">
              <n-icon v-if="slot.scheduled_time" aria-hidden="true">
                <MoonOutline v-if="slot.scheduled_time >= '18:00' || slot.scheduled_time < '06:00'" />
                <SunnyOutline v-else />
              </n-icon>
              <strong>{{ slot.scheduled_time || '今日一次' }}</strong>
            </span>
            <small v-if="slot.taken"><n-icon aria-hidden="true"><CheckmarkCircle /></n-icon>{{ checkinClock(slot.taken_at, recordDay) }} 已打卡</small>
            <small v-else-if="slot.scheduled_time">{{ it.unassigned ? '待确认时段' : '计划时间' }}</small>
          </span>
          <span class="dose-state">
            <n-icon v-if="!slot.taken && !it.unassigned" aria-hidden="true"><AddOutline /></n-icon>
            {{ slot.taken ? '撤销' : it.unassigned ? '归到本次' : '记录服用' }}
          </span>
        </button>
      </div>
    </article>
    <DoseHistory v-if="historyOpen" :pregnancy-id="currentPregnancyId()" @close="historyOpen = false" />
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { NIcon, useDialog, useMessage } from 'naive-ui'
import { AddOutline, CheckmarkCircle, MedicalOutline, MoonOutline, SunnyOutline } from '@vicons/ionicons5'
import { dosePlanApi } from '@/api/dose-plan'
import { usePregnancyStore } from '@/stores/pregnancy'
import { checkinClock, doseItemAriaLabel, doseScheduleText, kindLabel, type DoseDisplayItem, type DoseSlot } from '@/utils/dose'
import { isValidDateStr } from '@/utils/format'
import DoseHistory from './DoseHistory.vue'

interface DoseItem extends DoseDisplayItem {
  id: string
  name: string
  kind: string
  slots: DoseSlot[]
  unassigned: { id: string; taken_at: string | null } | null
}
withDefaults(defineProps<{ showManage?: boolean }>(), { showManage: true })
const message = useMessage()
const dialog = useDialog()
const pregnancyStore = usePregnancyStore()
const items = ref<DoseItem[]>([])
const loading = ref(false)
const loadError = ref(false)
const historyOpen = ref(false)
const recordDay = ref('')
const busy = ref<Record<string, boolean>>({})
const writing = computed(() => Object.values(busy.value).some(Boolean))
const hasProfile = computed(() => !!currentPregnancyId())
const slots = computed(() => items.value.flatMap(it => it.slots))
const total = computed(() => slots.value.length)
const taken = computed(() => slots.value.filter(s => s.taken).length)
const percent = computed(() => total.value ? Math.round(taken.value / total.value * 100) : 0)
let loadSeq = 0
let clientDay = ''
let timer: number | undefined

function currentPregnancyId(): string {
  return pregnancyStore.currentPregnancy?.id || ''
}

function validItem(it: DoseItem) {
  if (!it || typeof it.id !== 'string' || !it.id || !Array.isArray(it.slots) || !it.slots.length) return false
  if (!Array.isArray(it.reminder_times) || (it.unassigned && !it.unassigned.id)) return false
  const times = it.checkin_mode === 'per_time' ? it.reminder_times : ['']
  return times.length === it.slots.length && new Set(times).size === times.length && it.slots.every((s, i) =>
    s && s.scheduled_time === times[i] && typeof s.taken === 'boolean' && s.taken === !!s.checkin_id)
}

async function load() {
  const id = currentPregnancyId()
  const seq = ++loadSeq
  loadError.value = false
  busy.value = {}
  if (!id) {
    items.value = []
    loading.value = false
    return
  }
  loading.value = true
  try {
    const res: any = await dosePlanApi.today(id)
    if (seq !== loadSeq) return
    const raw = res?.data?.items
    if (!Array.isArray(raw) || !isValidDateStr(res.data.date) || !raw.every(validItem)) {
      throw new Error('今日用药返回数据格式不正确')
    }
    items.value = raw
    recordDay.value = res.data.date
    clientDay = new Date().toDateString()
  } catch {
    if (seq !== loadSeq) return
    items.value = []
    loadError.value = true
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function toggle(it: DoseItem, slot: DoseSlot) {
  const seq = loadSeq
  const assign = !slot.taken && !!it.unassigned
  if (!slot.taken && !assign) return save(it, slot, seq)
  const label = `「${it.name}」${slot.scheduled_time || '今天'}这次`
  dialog.warning({
    title: assign ? '确认原记录的时段' : '撤销这次打卡？',
    content: assign ? `把原记录归入${label}，保留原打卡时间，不新增记录。` : `仅撤销${label}的记录，其他记录不变。`,
    positiveText: assign ? '确认归入' : '确认撤销', negativeText: '取消',
    onPositiveClick: () => save(it, slot, seq),
  })
}

function undoPending(it: DoseItem) {
  const seq = loadSeq
  const row = it.unassigned
  if (!row) return
  dialog.warning({
    title: '撤销未分时段的记录？', content: `仅撤销「${it.name}」这条未分时段的记录。`,
    positiveText: '确认撤销', negativeText: '取消',
    onPositiveClick: () => save(it, { scheduled_time: '', taken: true, checkin_id: row.id, taken_at: row.taken_at }, seq, true),
  })
}

async function save(it: DoseItem, slot: DoseSlot, seq: number, undoUnassigned = false) {
  const id = currentPregnancyId()
  if (seq !== loadSeq || !id || loading.value || busy.value[it.id]) return
  const next = !slot.taken
  busy.value[it.id] = true
  try {
    if (next) {
      await dosePlanApi.checkin(id, it.id, recordDay.value, slot.scheduled_time, it.unassigned?.id)
    } else if (slot.checkin_id) {
      await dosePlanApi.uncheck(id, it.id, recordDay.value, slot.scheduled_time, slot.checkin_id, undoUnassigned)
    }
  } catch (e: any) {
    if (seq === loadSeq) {
      const reason = e?.message
      const fallback = next ? '打卡失败，请重试' : '撤销失败，请重试'
      message.error(reason ? `${next ? '打卡' : '撤销'}失败：${reason}` : fallback)
    }
  } finally {
    // 服务端回读才算完成；不同药品可并行，等最后一个写请求结束再统一刷新。
    if (seq === loadSeq) {
      busy.value[it.id] = false
      if (!writing.value) await load()
    }
  }
}

function refreshVisible() {
  if (!document.hidden && !writing.value && !loading.value) void load()
}
function startRefresh() {
  void load()
  document.addEventListener('visibilitychange', refreshVisible)
  timer = window.setInterval(() => {
    if (clientDay && clientDay !== new Date().toDateString()) refreshVisible()
  }, 30000)
}
onMounted(startRefresh)
onBeforeUnmount(() => {
  loadSeq++
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', refreshVisible)
})
watch(() => pregnancyStore.currentPregnancy?.id, () => {
  historyOpen.value = false
  items.value = []
  void load()
})
defineExpose({ refresh: load })
</script>

<style scoped>
.dose-card {
  background: var(--bg-card); border: 1px solid var(--border-color-soft); border-radius: var(--radius-lg, 16px);
  container: dose / inline-size;
  padding: 10px clamp(12px, 3vw, 18px) 16px; margin-bottom: 12px; box-shadow: var(--shadow-sm);
  font-variant-numeric: tabular-nums; color: var(--text-color); overflow-wrap: anywhere; min-width: 0;
}
.dose-head, h3, .dose-actions, .progress, .dose-line, .dose-error { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dose-head { justify-content: space-between; gap: 0 8px; }
h3 { font-size: 16px; font-weight: 700; margin: 0; min-height: 44px; }
.dose-head-icon { font-size: 19px; color: var(--rose-ink); }
.dose-actions { margin-left: auto; }
button, a { font: inherit; cursor: pointer; border: 0; background: none; padding: 0; text-decoration: none; }
.dose-manage, .dose-empty-link, .dose-retry, .pending button { display: inline-flex; align-items: center; min-height: 44px; padding: 0 4px; color: var(--rose-ink); font-weight: 600; font-size: 13px; }
.dose-manage:hover, .dose-empty-link:hover { text-decoration: underline; }
.dose-empty { color: var(--text-secondary); font-size: 13px; }
.dose-error { font-size: 13px; color: var(--error-ink); }
.dose-bar { flex: 1; height: 6px; overflow: hidden; border-radius: 8px; background: var(--border-color-soft); }
.dose-bar-fill { height: 100%; border-radius: inherit; background: var(--gradient-primary); transition: width .2s; }
.dose-count { font-size: 12px; font-weight: 650; color: var(--rose-ink); }
.dose-group { margin-top: 12px; }
.dose-group + .dose-group { padding-top: 12px; border-top: 1px solid var(--border-color-soft); }
.dose-line { font-size: 15px; gap: 4px 7px; }
.dose-kind { font-size: 12px; font-weight: 600; padding: 2px 7px; border-radius: 6px; color: var(--info-ink); background: var(--bg-tint-blue); }
.dose-kind.supplement { color: var(--success-ink); background: var(--bg-tint-mint); }
.dose-dosage, .dose-sub, small { color: var(--text-secondary); font-size: 12.5px; line-height: 1.55; }
.dose-sub { margin: 4px 0 8px; }
.pending { background: var(--bg-tint-cream); color: var(--warning-ink); padding: 10px 12px 0; margin: 8px 0; font-size: 13px; border-radius: 12px; }
.slots { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 172px), 1fr)); gap: 8px; }
.dose-item { border-radius: 12px; background: var(--bg-tint-pink); padding: 9px 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; text-align: left; color: var(--text-color); }
.slot-main { display: grid; min-width: 0; gap: 3px; font-size: 15px; }
.slot-time, .dose-state, .slot-main small { display: inline-flex; align-items: center; gap: 4px; }
.slot-time { font-size: 16px; line-height: 1.25; }
.slot-time .n-icon { color: var(--rose-ink); }
.slot-main .n-icon, .dose-state .n-icon { flex-shrink: 0; }
.slot-main small { font-size: 12px; line-height: 1.45; }
.dose-state { color: var(--rose-ink); font-weight: 650; flex-shrink: 0; font-size: 13px; justify-content: center; }
.dose-state .n-icon { font-size: 16px; }
.dose-item.taken { background: var(--bg-tint-mint); }
.taken small, .taken .slot-time .n-icon { color: var(--success-ink); }
.taken .dose-state { color: var(--text-secondary); font-weight: 500; }
@media (hover: hover) and (pointer: fine) {
  .dose-item:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--primary-color); }
}
.dose-item:active:not(:disabled) { box-shadow: inset 0 0 0 2px var(--primary-color); }
/* 以卡片净宽而不是浏览器宽度判断，首页分栏也能使用同一排版。 */
@container dose (max-width: 430px) {
  .dose-head { gap: 2px 6px; }
  .dose-head h3 { gap: 6px; }
  .dose-head-icon { font-size: 18px; }
  .dose-actions { gap: 4px; }
  .dose-manage { min-width: 44px; justify-content: center; white-space: nowrap; }
  .dose-actions a { color: var(--text-secondary); }
  .progress { gap: 10px; }
  .dose-count { font-size: 13px; }
  .dose-group { margin-top: 14px; }
  .dose-line { align-items: baseline; line-height: 1.45; }
  .dose-line strong { font-size: 16px; min-width: 0; }
  .dose-dosage, .dose-sub { font-size: 13px; }
  .dose-sub { margin: 4px 0 10px; }
  .dose-item { min-width: 0; padding: 10px; border-radius: 14px; }
  .dose-state { padding: 0 10px; border-radius: 9px; min-height: 32px; }
  .dose-item:not(.taken) .dose-state { color: var(--text-inverse); background: var(--primary-color); }
  .taken .dose-state { color: var(--success-ink); background: var(--bg-card); box-shadow: var(--shadow-xs); }
}
@container dose (min-width: 238px) and (max-width: 430px) {
  .slots.split { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .split .dose-item { flex-direction: column; align-items: stretch; gap: 8px; padding: 11px 8px 8px; }
  .split .slot-main { justify-items: center; text-align: center; }
  .split .slot-time { font-size: 20px; gap: 6px; }
  .split .slot-time .n-icon { font-size: 17px; }
  .split .dose-state { padding-inline: 4px; }
}
@container dose (max-width: 305px) {
  .dose-title-extra { display: none; }
  .dose-head h3 { font-size: 15px; }
  .dose-actions { gap: 0; }
  .slot-main small { gap: 2px; }
}
@container dose (max-width: 237px) {
  .slots { grid-template-columns: minmax(0, 1fr); }
  .dose-item { flex-wrap: wrap; }
}
button:disabled { cursor: wait; opacity: .7; }
.dose-item:focus-visible, .dose-manage:focus-visible, .dose-empty-link:focus-visible, .dose-retry:focus-visible, .pending button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .dose-bar-fill { transition: none; } }
</style>
