<template>
  <!-- panel：统计页顶部的紧凑导出条（默认只一行：标题 + 当前范围开关 + 导出按钮，点范围才展开选时段）；
       inline：设置页「数据导出」区只出一颗按钮 -->
  <div v-if="variant === 'panel'" class="stats-export" :class="{ 'stats-export--open': showRanges }">
    <div class="stats-export-head">
      <div class="stats-export-info">
        <span class="stats-export-icon" aria-hidden="true"><AppIcon name="clipboard" :size="15" /></span>
        <div class="stats-export-title">导出统计与每日清单</div>
      </div>
      <div class="stats-export-actions">
        <button
          type="button"
          class="stats-export-toggle"
          :aria-expanded="showRanges"
          aria-controls="stats-export-more"
          @click="showRanges = !showRanges"
        >
          <span class="stats-export-toggle-text">{{ activeRangeInfo.label }}</span>
          <span class="stats-export-caret" :class="{ open: showRanges }" aria-hidden="true">▾</span>
        </button>
        <n-button
          class="stats-export-btn"
          size="small"
          type="primary"
          secondary
          :loading="exporting"
          :disabled="exporting"
          @click="handleExport"
        >
          <AppIcon name="clipboard" :size="15" /> 导出 CSV
        </n-button>
      </div>
    </div>
    <div v-show="showRanges" id="stats-export-more" class="stats-export-more">
      <div class="stats-export-ranges" role="group" aria-label="导出范围">
        <button
          v-for="opt in RANGE_OPTIONS"
          :key="opt.value"
          type="button"
          class="stats-export-range"
          :class="{ active: range === opt.value }"
          :aria-pressed="range === opt.value"
          @click="selectRange(opt.value)"
        >{{ opt.label }}</button>
      </div>
      <div v-if="range === 'custom'" class="stats-export-custom">
        <label class="stats-export-date-label">
          <span>从</span>
          <input
            v-model="customFrom"
            class="stats-export-date"
            type="date"
            aria-label="导出开始日期"
            :max="todayKey"
          />
        </label>
        <span class="stats-export-date-sep">至</span>
        <label class="stats-export-date-label">
          <span>到</span>
          <input
            v-model="customTo"
            class="stats-export-date"
            type="date"
            aria-label="导出结束日期"
            :max="todayKey"
          />
        </label>
      </div>
      <div class="stats-export-desc">
        一份 CSV（{{ rangeDesc }}）：含统计汇总、每日清单、产检记录与参考区间提醒{{ hiddenHint }}
      </div>
    </div>
  </div>
  <n-button
    v-else
    type="info"
    :loading="exporting"
    :disabled="exporting"
    @click="handleExport"
  >
    <AppIcon name="clipboard" :size="15" /> 导出统计与每日清单
  </n-button>
</template>

<script setup lang="ts">
/**
 * 「统计与每日清单」导出按钮（2026-12-29 用户需求）。
 *
 * 与「健康记录 CSV」的原始宽表互补：这里导出一份人能直接读的 CSV ——
 *   ① 统计汇总：数值项最新/平均/范围（体重含首次与变化），选项/多选项记录天数 + 频次；
 *   ② 每日记录清单：每天一行，写清孕周、记录项数和当天记录了哪些（含自定义条目、产检、日记）；
 *   ③ 产检记录：每次产检的类型/医院、体重/血压/胎心/宫高/腹围与备注；
 *   ④ 参考区间提醒：血压/血糖/胎心的越界明细（与统计页提醒同口径，隐藏项不参与）。
 *
 * 复用在两处：统计页顶部（variant="panel"，带范围切换与说明）与设置页「数据导出」区
 * （variant="inline"，只出按钮，固定导出孕期全部）。
 * 统计页的面板可选导出范围（孕期全部 / 近7天 / 近30天 / 近90天 / 自定义起止日期），
 * 预设口径与统计页一致：含今天在内往前数 N 天、上界为今天；自定义用原生日期选择器（手机端友好），
 * 起止必填且开始不能晚于结束。设置页没有时段上下文，保持孕期全部。
 * 隐藏的记录项通过 hidden_types 传给后端，保证导出内容与当前设备统计页看到的范围一致。
 * 下载走隐藏 <a> 直链（与 SettingsView.exportViaDownload 同一套手机 WebView 友好做法），不用 blob。
 */
import { ref, computed } from 'vue'
import { useMessage, NButton } from 'naive-ui'
import client from '@/api/client'
import { getApiBase } from '@/utils/api-base'
import { usePregnancyStore } from '@/stores/pregnancy'
import { hiddenRecordTypes, hiddenRecordTypeCount } from '@/utils/record-visibility'
import AppIcon from '@/components/common/AppIcon.vue'

const props = withDefaults(defineProps<{ variant?: 'panel' | 'inline' }>(), { variant: 'panel' })

type ExportRange = 'all' | '7d' | '30d' | '90d' | 'custom'
const RANGE_OPTIONS: Array<{ value: ExportRange; label: string; days: number | null }> = [
  { value: 'all', label: '孕期全部', days: null },
  { value: '7d', label: '近7天', days: 7 },
  { value: '30d', label: '近30天', days: 30 },
  { value: '90d', label: '近90天', days: 90 },
  { value: 'custom', label: '自定义', days: null },
]

const message = useMessage()
const pregnancyStore = usePregnancyStore()
const exporting = ref(false)
/** 统计页导出条默认收起：只露一行（标题 + 当前范围 + 导出按钮），点范围才展开时段选择与说明 */
const showRanges = ref(false)
const range = ref<ExportRange>('all')
/** 自定义起止日期（YYYY-MM-DD）：只在选择「自定义」时参与导出 */
const customFrom = ref('')
const customTo = ref('')
/** 页面打开时的本地今天，用于日期上限（避免选到未来日期） */
const todayKey = ref(formatLocalDate(new Date()))

/** 本地时区的 YYYY-MM-DD（不用 toISOString，避免东八区凌晨被换算成前一天） */
function formatLocalDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 与统计页「近 N 天」同口径：含今天在内往前数 N 天，上界是今天；自定义走选中的起止日期 */
function rangeQuery(r: ExportRange): { date_from?: string; date_to?: string } {
  if (r === 'custom') {
    return { date_from: customFrom.value || undefined, date_to: customTo.value || undefined }
  }
  const opt = RANGE_OPTIONS.find((x) => x.value === r)
  if (!opt || opt.days == null) return {}
  const to = new Date()
  const from = new Date(to.getFullYear(), to.getMonth(), to.getDate())
  from.setDate(from.getDate() - (opt.days - 1))
  return { date_from: formatLocalDate(from), date_to: formatLocalDate(to) }
}

/** 切到「自定义」时若还没填过，预填近30天作为可改的起点，避免空着不知道填什么 */
function selectRange(value: ExportRange): void {
  range.value = value
  if (value === 'custom' && !customFrom.value && !customTo.value) {
    const q = rangeQuery('30d')
    customFrom.value = q.date_from || ''
    customTo.value = q.date_to || ''
  }
}

const activeRangeInfo = computed(() => {
  if (range.value === 'custom') return { label: '自定义', from: customFrom.value, to: customTo.value }
  const opt = RANGE_OPTIONS.find((x) => x.value === range.value) || RANGE_OPTIONS[0]
  if (opt.days == null) return { label: '孕期全部', from: '', to: '' }
  const q = rangeQuery(opt.value)
  return { label: opt.label, from: q.date_from || '', to: q.date_to || '' }
})

const rangeDesc = computed(() => {
  const info = activeRangeInfo.value
  if (info.label === '自定义') {
    return info.from && info.to ? `自定义（${info.from} ~ ${info.to}）` : '自定义范围（请选择起止日期）'
  }
  return info.from && info.to ? `${info.label}（${info.from} ~ ${info.to}）` : info.label
})

const hiddenHint = computed(() => {
  const n = hiddenRecordTypeCount.value
  return n > 0 ? `（已按当前设置隐藏 ${n} 项，不导出）` : ''
})

async function handleExport(): Promise<void> {
  const pregnancyId = pregnancyStore.currentPregnancy?.id
  if (!pregnancyId) {
    message.warning('请先创建孕期档案')
    return
  }
  if (props.variant === 'panel' && range.value === 'custom') {
    if (!customFrom.value || !customTo.value) {
      message.warning('请选择自定义导出的开始和结束日期')
      return
    }
    if (customFrom.value > customTo.value) {
      message.warning('开始日期不能晚于结束日期')
      return
    }
  }
  const params: Record<string, string> = {
    pregnancy_id: pregnancyId,
    hidden_types: hiddenRecordTypes.value.join(','),
    // 设置页 inline 按钮没有时段上下文：固定导出孕期全部
    ...(props.variant === 'panel' ? rangeQuery(range.value) : {}),
  }
  exporting.value = true
  try {
    const check: any = await client.get('/export/stats-csv', { params: { ...params, check: 1 } })
    if (!check || check.code !== 0) {
      message.warning(check?.message || '暂时无法导出，请稍后再试')
      return
    }
    if (!Number(check.data?.count)) {
      message.warning(
        hiddenRecordTypeCount.value > 0
          ? '当前没有可导出的记录（已隐藏的记录项不会导出，可在记录页重新显示）'
          : '所选范围还没有可导出的记录，换个范围或先在记录页记几笔再试'
      )
      return
    }
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    ).toString()
    const url = `${getApiBase()}/export/stats-csv${qs ? '?' + qs : ''}`
    const a = document.createElement('a')
    a.href = url
    a.rel = 'noopener'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    message.success('已开始下载统计与每日清单 CSV，可在下载列表里查看')
  } catch (e: any) {
    message.error('导出失败: ' + (e?.message || '请重试'))
  } finally {
    exporting.value = false
  }
}
</script>

<style scoped>
.stats-export {
  margin-bottom: 10px;
  padding: 8px 10px 8px 12px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 16px;
  background: var(--bg-card, #fff);
  box-shadow: var(--shadow-sm);
}

.stats-export-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.stats-export-info {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.stats-export-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  background: var(--bg-tint-pink, #fff5fa);
  color: var(--primary-color, #c44680);
  flex: none;
}

.stats-export-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color, #333);
  line-height: 1.4;
  white-space: nowrap;
}

.stats-export-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.stats-export-btn {
  flex-shrink: 0;
}

/* 范围开关：平时只显示当前范围（孕期全部 / 近30天…），点开才出整排时段胶囊 */
.stats-export-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 999px;
  background: var(--bg-color-2, #f6f1ee);
  color: var(--text-secondary, #666);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
  transition: border-color 0.18s ease, color 0.18s ease;
}

.stats-export-toggle:hover {
  border-color: var(--primary-color, #d94680);
  color: var(--primary-color, #d94680);
}

.stats-export-toggle:focus-visible {
  outline: 2px solid var(--primary-color, #d94680);
  outline-offset: 2px;
}

.stats-export-caret {
  display: inline-block;
  font-size: 10px;
  line-height: 1;
  transition: transform 0.18s ease;
}

.stats-export-caret.open {
  transform: rotate(180deg);
}

.stats-export-more {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border-color, #f0e4ec);
}

.stats-export-desc {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-hint, #999);
}

.stats-export-ranges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.stats-export-range {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--border-color, #f0e4ec);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary, #666);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}

.stats-export-range:hover {
  border-color: var(--primary-color, #d94680);
  color: var(--primary-color, #d94680);
}

.stats-export-range:focus-visible {
  outline: 2px solid var(--primary-color, #d94680);
  outline-offset: 2px;
}

.stats-export-range.active {
  border-color: var(--primary-color, #d94680);
  background: var(--primary-color, #d94680);
  color: var(--text-inverse, #ffffff);
  font-weight: 600;
}

.stats-export-custom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.stats-export-date-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-secondary, #666);
}

.stats-export-date {
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--border-color, #f0e4ec);
  border-radius: 8px;
  background: var(--bg-card, #fff);
  color: var(--text-color);
  font-size: 12px;
  line-height: 1.4;
  font-family: inherit;
}

.stats-export-date-sep {
  font-size: 12px;
  color: var(--text-hint, #999);
}

@media (max-width: 380px) {
  .stats-export-head {
    flex-direction: column;
    align-items: stretch;
  }

  .stats-export-actions {
    justify-content: space-between;
  }

  .stats-export-date-label {
    flex: 1 1 130px;
  }

  .stats-export-date {
    flex: 1;
    width: 100%;
  }
}
</style>
