<template>
  <div class="mini-calendar" :aria-busy="loading">
    <MonthCalendar
      :current-month="currentMonth"
      :selected-date="selectedDate"
      :checkup-dates="checkupDates"
      :record-dates="recordDates"
      :stage-dates="stageDates"
      @prev="prevMonth"
      @next="nextMonth"
      @select-date="onSelect"
    />
    <div v-if="loading" class="mini-cal-status" role="status">正在加载日历标记…</div>
    <div v-else-if="loadError" class="mini-cal-error" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="mini-cal-retry" @click="loadDates">重试</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import dayjs from 'dayjs'
import MonthCalendar from '@/components/calendar/MonthCalendar.vue'
import { usePregnancyStore } from '@/stores/pregnancy'
import { getCheckupSchedule } from '@/api/checkup-schedule'
import { checkupApi } from '@/api/checkup'
import { dailyRecordApi } from '@/api/daily-record'
import { pregnancyStageLabelOn } from '@/utils/gestational'
import { shiftMonth } from '@/utils/calendar'
import { isValidDateStr } from '@/utils/format'

/** 后端 paging() 的 maxSize=200：传更大的 page_size 会被静默夹到 200，必须按页取全。 */
const RECORD_PAGE_SIZE = 200
const MAX_RECORD_PAGES = 20

const emit = defineEmits<{
  select: [date: string]
}>()

const pregnancyStore = usePregnancyStore()
const props = defineProps<{ date: string }>()
const selectedDate = computed(() => props.date)
const currentMonth = ref(dayjs().startOf('month').format('YYYY-MM-DD'))
const scheduleItems = ref<any[]>([])
const customDates = ref<string[]>([])
const recordDates = ref<string[]>([])
const stageDates = ref<Array<{ date: string; stage: string }>>([])
const loading = ref(false)
const loadError = ref('')
let requestSeq = 0
let markerSeq = 0

function normalizeDateList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const d of raw) {
    if (isValidDateStr(d) && !out.includes(d)) out.push(d)
  }
  return out
}

function responseList(res: any): any[] {
  const data = res?.data
  if (Array.isArray(data)) return data
  if (data && Array.isArray(data.items)) return data.items
  if (data && Array.isArray(data.list)) return data.list
  return []
}

function clearDates(): void {
  scheduleItems.value = []
  customDates.value = []
  recordDates.value = []
  stageDates.value = []
}

const checkupDates = computed(() => {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  if (!lmp) return customDates.value
  // 无效 LMP（历史脏数据/导入异常值）会让 dayjs 产出 'Invalid Date'，
  // 直接塞进日历就是一堆无法点击的怪格子。无效时只保留用户自建的产检日期。
  const lmpDay = dayjs(lmp)
  if (!lmpDay.isValid()) return customDates.value
  const dates: string[] = []
  for (const item of scheduleItems.value) {
    const rawWeek = item?.week_start
    if (rawWeek === null || rawWeek === undefined || rawWeek === '') continue
    const weekStart = Number(rawWeek)
    if (!Number.isFinite(weekStart)) continue
    const est = lmpDay.add(weekStart, 'week')
    if (est.isValid()) dates.push(est.format('YYYY-MM-DD'))
  }
  return [...new Set([...dates, ...customDates.value])]
})

async function fetchRecordDates(pid: string): Promise<string[]> {
  const dates = new Set<string>()
  let fetched = 0
  let total: number | null = null
  for (let page = 1; page <= MAX_RECORD_PAGES; page++) {
    const res = await dailyRecordApi.list(pid, { page, page_size: RECORD_PAGE_SIZE })
    const data: any = (res as any)?.data
    const rows: any[] = Array.isArray(data?.items)
      ? data.items
      : (Array.isArray(data?.list) ? data.list : (Array.isArray(data) ? data : []))
    if (data?.total !== null && data?.total !== undefined && Number.isFinite(Number(data.total))) {
      total = Number(data.total)
    }
    for (const row of rows) {
      const d = row?.record_date
      if (isValidDateStr(d)) dates.add(d)
    }
    fetched += rows.length
    if (rows.length < RECORD_PAGE_SIZE) break
    if (total !== null && fetched >= total) break
    if (page === MAX_RECORD_PAGES) {
      if (total === null || fetched < total) {
        throw new Error(`记录数量超过日历上限（${MAX_RECORD_PAGES * RECORD_PAGE_SIZE} 条）`)
      }
    }
  }
  if (total !== null && fetched < total) {
    throw new Error(`只读取到 ${fetched}/${total} 条记录`)
  }
  return [...dates]
}

async function loadDates(): Promise<void> {
  const seq = ++requestSeq
  const markerVersion = ++markerSeq
  const pid = pregnancyStore.currentPregnancy?.id
  loadError.value = ''
  if (!pid) {
    clearDates()
    loading.value = false
    return
  }
  loading.value = true
  // 切档案 / 重新加载先清掉旧档案的标记，避免旧请求失败时日历继续显示上一个档案的点
  clearDates()
  const [schedRes, customRes, recordRes] = await Promise.allSettled([
    getCheckupSchedule(pid),
    checkupApi.listCustom(pid),
    fetchRecordDates(pid),
  ])
  if (seq !== requestSeq) return
  const failed: string[] = []
  if (schedRes.status === 'fulfilled') {
    scheduleItems.value = responseList(schedRes.value)
  } else {
    failed.push('产检排期')
  }
  if (customRes.status === 'fulfilled') {
    const list = responseList(customRes.value)
    customDates.value = normalizeDateList(list.map((c: any) => c?.checkup_date))
  } else {
    failed.push('自定义产检')
  }
  if (recordRes.status === 'fulfilled') {
    if (markerVersion === markerSeq) recordDates.value = recordRes.value
  } else {
    failed.push('记录日期')
  }
  loading.value = false
  if (failed.length) {
    const detail = recordRes.status === 'rejected' && (recordRes.reason as any)?.message
      ? `（${(recordRes.reason as any).message}）`
      : ''
    loadError.value = `${failed.join('、')}加载失败，日历标记可能不完整${detail}`
  }
  calculateStageDates()
}

function calculateStageDates() {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  const dueDate = pregnancyStore.currentPregnancy?.due_date || null
  if (!lmp && !dueDate) {
    stageDates.value = []
    return
  }
  // 计算可见月份范围（当前月 ±1 个月用于填充前后月份）
  const monthStart = dayjs(currentMonth.value).startOf('month').subtract(1, 'month')
  const monthEnd = dayjs(currentMonth.value).endOf('month').add(1, 'month')

  const dates: Array<{ date: string; stage: string }> = []
  let current = monthStart
  while (current.isBefore(monthEnd)) {
    const stage = pregnancyStageLabelOn(current, lmp, dueDate)
    if (stage) {
      dates.push({ date: current.format('YYYY-MM-DD'), stage })
    }
    current = current.add(1, 'day')
  }
  stageDates.value = dates
}

function prevMonth() {
  currentMonth.value = shiftMonth(currentMonth.value, -1)
  calculateStageDates()
}

function nextMonth() {
  currentMonth.value = shiftMonth(currentMonth.value, 1)
  calculateStageDates()
}

function onSelect(date: string) {
  emit('select', date)
}
watch(() => props.date, date => {
  if (!isValidDateStr(date)) return
  const month = dayjs(date).startOf('month').format('YYYY-MM-DD')
  if (month === currentMonth.value) return
  currentMonth.value = month
  calculateStageDates()
}, { immediate: true })

// 保存时仅刷新记录标记，不重复加载排期和自定义产检，也不清空正在显示的月份。
async function refreshRecordDates() {
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid) return
  const version = ++markerSeq
  try {
    const dates = await fetchRecordDates(pid)
    if (version === markerSeq && pid === pregnancyStore.currentPregnancy?.id) recordDates.value = dates
  } catch {
    if (version === markerSeq && pid === pregnancyStore.currentPregnancy?.id) loadError.value = '记录标记更新失败，请重试'
  }
}
onMounted(() => window.addEventListener('record-added', refreshRecordDates))
onUnmounted(() => window.removeEventListener('record-added', refreshRecordDates))
onMounted(loadDates)
watch(() => pregnancyStore.currentPregnancy?.id, loadDates)
// 同一个档案里改了预产期 / 末次月经：阶段着色必须跟着重算（只 watch id 会一直是旧着色）
watch(
  () => [pregnancyStore.currentPregnancy?.due_date, pregnancyStore.currentPregnancy?.last_period_date],
  () => { calculateStageDates() },
)
</script>

<style scoped>
.mini-calendar { min-width: 0; }
.mini-cal-status { margin-top: 6px; font-size: 12px; color: var(--text-secondary); }
.mini-cal-error {
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-tint-danger);
  color: var(--error-ink);
  font-size: 12px;
  line-height: 1.5;
}
.mini-cal-retry {
  flex: none;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--error-ink);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--error-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.mini-cal-retry:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
</style>