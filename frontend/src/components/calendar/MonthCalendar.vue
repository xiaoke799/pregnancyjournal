<template>
  <div class="month-calendar">
    <div class="calendar-header">
      <button
        type="button"
        class="nav-btn"
        aria-label="上个月"
        title="上个月"
        @click="$emit('prev')"
      >◀</button>
      <h3 class="month-title" aria-live="polite">{{ monthTitle }}</h3>
      <button
        type="button"
        class="nav-btn"
        aria-label="下个月"
        title="下个月"
        @click="$emit('next')"
      >▶</button>
    </div>
    <!-- 日期格子的读屏文案已经带星期；这一行只是给视力用户看的列头 -->
    <div class="weekday-row" aria-hidden="true">
      <span v-for="d in weekdays" :key="d" class="weekday">{{ d }}</span>
    </div>
    <div class="days-grid">
      <button
        v-for="day in calendarDays"
        :key="day.date"
        type="button"
        class="day-cell"
        :class="{
          today: day.isToday,
          otherMonth: !day.isCurrentMonth,
          hasCheckup: day.hasCheckup,
          hasRecord: day.hasRecord,
          selected: day.date === selectedDate,
          stageEarly: day.stage === '孕早期',
          stageMid: day.stage === '孕中期',
          stageLate: day.stage === '孕晚期',
          stageDueDate: day.stage === '预产期',
        }"
        :aria-label="dayAriaLabel(day)"
        :aria-current="day.isToday ? 'date' : undefined"
        :aria-pressed="day.date === selectedDate"
        @click="$emit('selectDate', day.date)"
      >
        <span class="day-number" aria-hidden="true">{{ day.day }}</span>
      </button>
    </div>
    <div class="calendar-legend" role="group" aria-label="日历图例">
      <span class="legend-item"><i class="legend-dot dot-checkup" aria-hidden="true"></i>产检</span>
      <span class="legend-item"><i class="legend-dot dot-record" aria-hidden="true"></i>记录</span>
      <span class="legend-item"><i class="legend-swatch swatch-early" aria-hidden="true"></i>孕早期</span>
      <span class="legend-item"><i class="legend-swatch swatch-mid" aria-hidden="true"></i>孕中期</span>
      <span class="legend-item"><i class="legend-swatch swatch-late" aria-hidden="true"></i>孕晚期</span>
      <span class="legend-item"><i class="legend-swatch swatch-due" aria-hidden="true"></i>预产期</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  buildMonthGrid,
  describeCalendarDay,
  formatMonthTitle,
  type CalendarDay,
} from '@/utils/calendar'

const props = defineProps<{
  currentMonth: string
  selectedDate?: string
  checkupDates?: string[]
  recordDates?: string[]
  stageDates?: Array<{ date: string; stage: string }>
}>()

defineEmits<{
  prev: []
  next: []
  selectDate: [date: string]
}>()

const weekdays = ['日', '一', '二', '三', '四', '五', '六']

const monthTitle = computed(() => formatMonthTitle(props.currentMonth))

const calendarDays = computed<CalendarDay[]>(() => buildMonthGrid({
  currentMonth: props.currentMonth,
  checkupDates: props.checkupDates,
  recordDates: props.recordDates,
  stageDates: props.stageDates,
}))

function dayAriaLabel(day: CalendarDay): string {
  return describeCalendarDay(day, props.selectedDate)
}
</script>

<style scoped>
.calendar-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; }
.nav-btn {
  min-width: 44px;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-color);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  padding: 4px 10px;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.nav-btn:hover { border-color: var(--primary-color); background: var(--bg-hover); }
.nav-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.month-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--text-color); }
.weekday-row { display: grid; grid-template-columns: repeat(7, 1fr); text-align: center; margin-bottom: 4px; }
.weekday { font-size: 12px; color: var(--text-secondary); padding: 2px 0; }
.days-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.day-cell {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--text-color);
  font: inherit;
  min-height: 44px;
  text-align: center;
  padding: 6px 2px;
  border-radius: var(--radius-sm);
  position: relative;
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s, opacity 0.2s;
}
.day-cell:hover { background: var(--tint-hover, var(--bg-hover)); }
.day-cell:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; z-index: 1; }
.day-cell.today { background: var(--primary-color); color: var(--text-inverse); font-weight: 700; border-radius: var(--radius-md); }
.day-cell.otherMonth { opacity: 0.55; }
.day-cell.selected { outline: 2px solid var(--rose-ink); outline-offset: 1px; z-index: 1; }
.day-cell.hasCheckup::after { content: ''; position: absolute; bottom: 2px; left: calc(50% - 6px); width: 5px; height: 5px; background: var(--error-color); border-radius: 50%; pointer-events: none; }
.day-cell.hasRecord::before { content: ''; position: absolute; bottom: 2px; left: calc(50% + 1px); width: 5px; height: 5px; background: var(--success-color); border-radius: 50%; pointer-events: none; }
.day-cell.stageEarly { background: var(--stage-early-bg); color: var(--warning-ink); }
.day-cell.stageMid { background: var(--stage-mid-bg); color: var(--info-ink); }
.day-cell.stageLate { background: var(--stage-late-bg); color: var(--rose-ink); }
.day-cell.stageDueDate {
  background: var(--rose-ink);
  color: var(--text-inverse);
  font-weight: 700;
  box-shadow: var(--shadow-sm);
}
.day-cell.stageEarly.today, .day-cell.stageMid.today, .day-cell.stageLate.today { background: var(--primary-color); color: var(--text-inverse); }
.day-cell.stageDueDate.today { background: var(--rose-ink); color: var(--text-inverse); }
.day-number { font-size: 13px; }
.calendar-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.legend-item { display: inline-flex; align-items: center; gap: 4px; }
.legend-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
.dot-checkup { background: var(--error-color); }
.dot-record { background: var(--success-color); }
.legend-swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; border: 1px solid var(--border-color); }
.swatch-early { background: var(--stage-early-bg); }
.swatch-mid { background: var(--stage-mid-bg); }
.swatch-late { background: var(--stage-late-bg); }
.swatch-due { background: var(--rose-ink); }
/* 深色主题：stage-*-bg 只有亮色定义，直接沿用会把亮底配浅 ink 字，读不清；改为半透明同色底 */
:global(html.dark) .day-cell.stageEarly { background: rgba(242, 158, 81, 0.18); }
:global(html.dark) .day-cell.stageMid { background: rgba(79, 182, 232, 0.18); }
:global(html.dark) .day-cell.stageLate { background: rgba(240, 166, 200, 0.18); }
:global(html.dark) .day-cell.stageEarly.today,
:global(html.dark) .day-cell.stageMid.today,
:global(html.dark) .day-cell.stageLate.today { background: var(--primary-color); }
:global(html.dark) .swatch-early { background: rgba(242, 158, 81, 0.35); }
:global(html.dark) .swatch-mid { background: rgba(79, 182, 232, 0.35); }
:global(html.dark) .swatch-late { background: rgba(240, 166, 200, 0.35); }

@media (max-width: 768px) {
  .calendar-header { margin-bottom: 8px; }
  .month-title { font-size: 14px; }
  .weekday { font-size: 12px; padding: 1px 0; }
  .days-grid { gap: 1px; }
  .day-cell { min-height: 44px; padding: 5px 1px; }
  .day-number { font-size: 13px; }
}
@media (prefers-reduced-motion: reduce) {
  .day-cell { transition: none; }
}
</style>