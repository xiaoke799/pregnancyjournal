<template>
  <n-modal :show="true" preset="card" title="服用记录" style="width:min(calc(100vw - 20px), 480px)"
    :header-style="{ padding: '14px 18px' }" :content-style="{ padding: '0 14px 12px' }" @update:show="close">
    <div class="history">
      <div class="filters">
        <input type="date" v-model="date" aria-label="按记录日期查看" />
        <button type="button" :disabled="!date" @click="date = ''">全部日期</button>
      </div>
      <p class="hint">打卡时间是保存记录的时间，不一定是服用时间。</p>
      <div class="scroll" ref="scroll" :aria-busy="loading">
        <p v-if="loading && !rows.length" role="status">正在读取记录…</p>
        <p v-else-if="!error && !rows.length">{{ date ? '这一天没有打卡记录' : '还没有服用记录' }}</p>
        <template v-for="(row, i) in rows" :key="row.id">
          <h4 v-if="!i || rows[i-1].date !== row.date">{{ row.date }}</h4>
          <div class="entry">
            <div class="identity">
              <strong>{{ row.name }}</strong>
              <div class="meta">
                <span>{{ row.scheduled_time ? `计划 ${row.scheduled_time}` : '未分时段' }}</span>
                <span v-if="row.dosage">{{ row.dosage }}</span>
              </div>
            </div>
            <div class="clock"><span>{{ checkinClock(row.taken_at, row.date) || '时间未记录' }}</span><small>已打卡</small></div>
          </div>
        </template>
        <p v-if="error" role="alert">{{ error }} <button type="button" @click="load()">重试</button></p>
        <button type="button" class="more" v-else-if="more" :disabled="loading" @click="load()">{{ loading ? '读取中…' : '查看更早记录' }}</button>
      </div>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { NModal } from 'naive-ui'
import { dosePlanApi } from '@/api/dose-plan'
import { checkinClock } from '@/utils/dose'
import { isValidDateStr } from '@/utils/format'

interface HistoryRow {
  id: string
  date: string
  name: string
  dosage: string | null
  scheduled_time: string | null
  taken_at: string | null
}
const props = defineProps<{ pregnancyId: string }>()
const emit = defineEmits<{ (event: 'close'): void }>()
const date = ref('')
const rows = ref<HistoryRow[]>([])
const loading = ref(false)
const error = ref('')
const more = ref(false)
const scroll = ref<HTMLElement | null>(null)
let version = 0

function close() { emit('close') }
async function load(reset = false) {
  const seq = ++version
  if (reset) {
    rows.value = []
    more.value = false
    if (scroll.value) scroll.value.scrollTop = 0
  }
  loading.value = true
  error.value = ''
  try {
    if (date.value && !isValidDateStr(date.value)) throw new Error('日期无效')
    const res: any = await dosePlanApi.history(props.pregnancyId, date.value || undefined, rows.value.length)
    if (seq !== version) return
    const batch = res?.data?.items
    if (!Array.isArray(batch) || batch.some(r => !r?.id || !isValidDateStr(r.date))) throw new Error('记录格式有误')
    rows.value.push(...batch)
    more.value = !!res.data.has_more
  } catch {
    if (seq === version) error.value = '读取失败，请检查日期或网络。'
  } finally {
    if (seq === version) loading.value = false
  }
}
watch([date, () => props.pregnancyId], () => load(true), { immediate: true })
onBeforeUnmount(() => { version++ })
</script>

<style scoped>
.history {
  color: var(--text-color); font-size: 14px; font-variant-numeric: tabular-nums;
  display: flex; flex-direction: column; min-width: 0;
  max-height: calc(90vh - 78px);
  max-height: min(76dvh, calc(100dvh - 96px - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
}
.filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding: 4px; }
.filters input, button { min-height: 44px; font: inherit; border-radius: 12px; padding: 0 10px; }
.filters input { width: 100%; min-width: 0; color: var(--text-color); background: var(--bg-card); border: 1px solid var(--border-color-strong); }
.filters input::-webkit-date-and-time-value { text-align: left; }
button { color: var(--rose-ink); font-weight: 600; background: var(--bg-tint-pink); border: none; cursor: pointer; }
button:disabled { color: var(--text-secondary); background: var(--bg-color); cursor: default; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.hint, .meta { color: var(--text-secondary); font-size: 12.5px; line-height: 1.6; }
.hint { padding: 0 4px; margin: 5px 0 12px; }
.scroll { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 4px 4px; }
h4 { margin: 0; padding: 7px 10px; border-radius: 9px; background: var(--bg-tint-pink); color: var(--rose-ink); font-size: 13px; position: sticky; top: 0; }
.entry { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 10px; padding: 13px 6px; overflow-wrap: anywhere; }
.entry + .entry { border-top: 1px solid var(--border-color-soft); }
.identity { min-width: 0; font-size: 15px; line-height: 1.5; }
.meta { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 4px; }
.meta span:first-child { white-space: nowrap; }
.clock { max-width: 96px; text-align: right; font-weight: 650; font-size: 16px; line-height: 1.4; }
.clock span { display: block; word-break: keep-all; }
.clock small { display: inline-block; color: var(--success-ink); background: var(--bg-tint-mint); border-radius: 6px; margin-top: 3px; padding: 2px 6px; font-size: 12px; }
.more { width: 100%; margin-top: 12px; }
@media (max-width: 350px) {
  .filters input, .filters button { padding-inline: 6px; }
  .filters button { font-size: 13px; }
  .clock { font-size: 15px; }
  .entry { padding-inline: 2px; }
}
</style>
