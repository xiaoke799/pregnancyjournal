<template>
  <section class="today-form-card" :aria-labelledby="titleId">
    <header class="today-head">
      <div class="today-head-main">
        <h3 :id="titleId" class="today-title">{{ isToday ? '今日孕程表' : '当日孕程表' }}</h3>
        <p class="today-sub">
          <span>{{ totalRows > 0 ? `已记录 ${totalRows} 项` : '尚无记录' }}</span>
          <template v-if="hasLinkableRow">
            <span class="today-sub-sep" aria-hidden="true">·</span>
            <span>点「查看」可跳到下方对应图表</span>
          </template>
        </p>
      </div>
      <button v-if="hasRecord && sections.length" type="button" class="today-edit-btn" @click="openRecord">
        {{ isToday ? '去记录页' : '编辑这天' }}<span class="today-edit-arrow" aria-hidden="true">›</span>
      </button>
    </header>

    <!-- 日期切换：默认今天；可前后翻天 / 原生日期选择 / 一键回到今天，查看任意一天的表单 -->
    <div class="today-date-row">
      <div class="today-date-nav" role="group" aria-label="切换查看日期">
        <button
          type="button" class="today-step-btn" :disabled="!canPrev" aria-label="前一天"
          @click="shiftDate(-1)"
        >‹</button>
        <label class="today-date-field" title="点击选择日期">
          <span class="today-date-text">{{ dateLabel }}</span>
          <span class="today-date-caret" aria-hidden="true">▾</span>
          <input
            class="today-date-input" type="date" :value="date" :max="today"
            :min="minDate || undefined" :aria-label="`选择查看日期，当前 ${dateLabel}`"
            @change="onDatePick"
          />
        </label>
        <button
          type="button" class="today-step-btn" :disabled="!canNext" aria-label="后一天"
          @click="shiftDate(1)"
        >›</button>
        <button v-if="!isToday" type="button" class="today-today-chip" @click="goToday">回到今天</button>
      </div>
    </div>

    <!-- 表单式只读汇总：只列当天有内容的行，按记录项分组，值 + 该项自己的备注 + 越界提示 -->
    <div v-if="sections.length" class="today-sections">
      <section
        v-for="sec in sections" :key="sec.key" class="today-section"
        :aria-labelledby="`today-sec-${uid}-${sec.key}`"
      >
        <div class="today-section-head">
          <h4 :id="`today-sec-${uid}-${sec.key}`" class="today-section-title">{{ sec.label }}</h4>
          <span class="today-section-count">{{ sec.rows.length }} 项</span>
        </div>
        <dl class="today-list">
          <div
            v-for="r in sec.rows" :key="r.type" class="today-row"
            :class="[r.flag ? `today-row--${r.flag}` : '', { 'today-row--link': isLinkable(r.type) }]"
            @click="focusRow(r)"
          >
            <dt class="today-label">
              <span class="today-dot" :style="{ backgroundColor: r.color }" aria-hidden="true"></span>
              <span class="today-label-text">{{ r.label }}</span>
            </dt>
            <dd class="today-val">
              <span class="today-value">{{ r.value }}</span>
              <span
                v-if="r.flag" class="today-flag" :class="`today-flag--${r.flag}`"
              >{{ r.flagText || (r.flag === 'high' ? '偏高' : '偏低') }}</span>
              <button
                v-if="isLinkable(r.type)" type="button" class="today-jump"
                :aria-label="`查看${r.label}下方图表`" title="查看下方图表"
                @click.stop="focusRow(r)"
              >查看<span class="today-jump-arrow" aria-hidden="true">↓</span></button>
              <span v-if="r.note" class="today-note">{{ r.note }}</span>
            </dd>
          </div>
        </dl>
      </section>
    </div>

    <!-- 当天没记录 / 记录项全被隐藏：给明确下一步，不把空态伪装成"一切正常" -->
    <div v-else class="today-empty">
      <span class="today-empty-icon" aria-hidden="true">{{ hasRecord ? '🗂️' : '📝' }}</span>
      <div class="today-empty-copy">
        <p class="today-empty-title">{{ emptyTitle }}</p>
        <p class="today-empty-sub">{{ emptySub }}</p>
      </div>
      <button type="button" class="today-primary-btn" @click="openRecord">{{ emptyAction }}</button>
    </div>

    <p v-if="hasFlag && sections.length" class="today-footnote">
      参考区间提示仅作记录参考，不替代医生判断。
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, type PropType } from 'vue'
import dayjs from 'dayjs'
import { recordPrecision } from '@/utils/record-precision'
import { weightUnit } from '@/utils/weight-unit'
import { loadUnitPrefs } from '@/utils/units'
import { isRecordTypeVisible } from '@/utils/record-visibility'
import { customRecordTypes } from '@/utils/custom-record'
import { buildTodayFormSections, countTodayFormRows } from '@/utils/today-form'

const props = defineProps({
  /** 查看日期的 daily_record（胎动/宫缩已由父级换成当天次数最高的那次会话）；没有则为 null */
  record: { type: Object as PropType<Record<string, any> | null>, default: null },
  /** 当前查看的日期 YYYY-MM-DD */
  date: { type: String, required: true },
  /** 今天 YYYY-MM-DD（日期切换上限 + 判断是否「今日」） */
  today: { type: String, required: true },
  /** 可选的最早查看日期 YYYY-MM-DD（与当前统计时段对齐；空 = 不设下限） */
  minDate: { type: String, default: '' },
  /** 下方当前真的有对应图表的记录项 type 列表（内置项 type 或自定义项 id） */
  linkableTypes: { type: Array as PropType<string[]>, default: () => [] },
})

const emit = defineEmits<{
  (e: 'open-day', date: string): void
  (e: 'change-date', date: string): void
  (e: 'focus-type', type: string): void
}>()

const uid = getCurrentInstance()?.uid ?? Math.floor(Math.random() * 1e6)
const titleId = `today-form-title-${uid}`
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const hasRecord = computed(() => !!props.record && typeof props.record === 'object' && Object.keys(props.record).length > 0)
const isToday = computed(() => props.date === props.today)

const dateLabel = computed(() => {
  const d = dayjs(props.date)
  if (!d.isValid()) return props.date
  return `${d.format('M月D日')} ${WEEKDAYS[d.day()] || ''}`.trim()
})
const shortDate = computed(() => {
  const d = dayjs(props.date)
  return d.isValid() ? d.format('M月D日') : props.date
})

const canPrev = computed(() => {
  if (!props.minDate) return true
  return props.date > props.minDate
})
const canNext = computed(() => props.date < props.today)

const sections = computed(() => {
  if (!hasRecord.value) return []
  const prefs = loadUnitPrefs()
  return buildTodayFormSections(props.record, {
    precision: recordPrecision.value,
    weightUnit: weightUnit.value,
    waterUnit: prefs.water,
    tempUnit: prefs.temp,
    customTypes: customRecordTypes.value.map((t) => ({
      id: t.id, name: t.name, kind: t.kind, unit: t.unit, color: t.color,
    })),
    isVisible: (type) => isRecordTypeVisible(type),
  })
})

const totalRows = computed(() => countTodayFormRows(sections.value))
const hasFlag = computed(() => sections.value.some((s) => s.rows.some((r) => !!r.flag)))

const linkableSet = computed(() => new Set(props.linkableTypes || []))
const hasLinkableRow = computed(() => sections.value.some((s) => s.rows.some((r) => linkableSet.value.has(r.type))))
function isLinkable(type: string): boolean {
  return linkableSet.value.has(type)
}

const emptyTitle = computed(() => {
  if (hasRecord.value) return isToday.value ? '今天的记录项均被隐藏或暂无内容' : `${shortDate.value} 的记录项均被隐藏或暂无内容`
  return isToday.value ? '今天还没有记录' : `${shortDate.value} 还没有记录`
})
const emptySub = computed(() => {
  if (hasRecord.value) {
    return isToday.value
      ? '可在页面上方「＋ 添加记录项」恢复显示，也可以去记录页补充今天的数据'
      : '可在页面上方「＋ 添加记录项」恢复显示，也可以去记录页补充这天的数据'
  }
  return isToday.value
    ? '把今天量到的、感受到的记下来，会自动汇总在这张表里'
    : '可以点下方按钮补记这天的数据，或切换到其他日期查看'
})
const emptyAction = computed(() => {
  if (hasRecord.value) return isToday.value ? '去记录页' : '编辑这天'
  return isToday.value ? '去记录今天' : '去记录这一天'
})

function emitDate(next: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return
  const d = dayjs(next)
  if (!d.isValid()) return
  let value = next
  if (value > props.today) value = props.today
  if (props.minDate && value < props.minDate) value = props.minDate
  if (value !== props.date) emit('change-date', value)
}
function shiftDate(delta: number): void {
  const d = dayjs(props.date).add(delta, 'day')
  if (!d.isValid()) return
  emitDate(d.format('YYYY-MM-DD'))
}
function onDatePick(e: Event): void {
  const el = e.target as HTMLInputElement
  emitDate(el.value)
  // 被上下限夹住或选的是当前日期时，把原生控件显示同步回当前查看日期
  el.value = props.date
}
function goToday(): void {
  emitDate(props.today)
}
function openRecord(): void {
  emit('open-day', props.date)
}
function focusRow(r: { type: string }): void {
  if (!isLinkable(r.type)) return
  emit('focus-type', r.type)
}
</script>

<style scoped>
.today-form-card {
  background: var(--bg-card, #ffffff);
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 14px;
  padding: 16px 18px;
  box-shadow: var(--shadow-sm);
}
.today-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.today-head-main { min-width: 0; }
.today-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}
.today-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary, #64748b);
}
.today-sub-sep { color: var(--text-hint, #94a3b8); }
.today-edit-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 44px;
  padding: 0 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
}
.today-edit-btn:hover { background: var(--tint-hover, rgba(196, 70, 128, 0.06)); }
.today-edit-btn:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-edit-arrow { font-size: 16px; line-height: 1; }

/* 日期切换行 */
.today-date-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 10px;
  padding: 2px 0 8px;
  border-bottom: 1px solid var(--border-color, #efe7ef);
}
.today-date-nav {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-wrap: wrap;
  min-width: 0;
}
.today-step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-family: inherit;
  font-size: 20px;
  line-height: 1;
  color: var(--text-secondary, #5c5275);
  cursor: pointer;
}
.today-step-btn:hover:not(:disabled) {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  color: var(--primary-color, #c44680);
}
.today-step-btn:disabled { opacity: 0.35; cursor: default; }
.today-step-btn:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-date-field {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding: 0 8px;
  border-radius: 8px;
  cursor: pointer;
}
.today-date-field:hover { background: var(--tint-hover, rgba(196, 70, 128, 0.06)); }
.today-date-field:focus-within {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-date-text {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color, #1e293b);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.today-date-caret {
  font-size: 10px;
  color: var(--text-hint, #6b6480);
  line-height: 1;
}
.today-date-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  opacity: 0;
  font-size: 16px; /* iOS 聚焦时小于 16px 会自动放大会破坏布局 */
  cursor: pointer;
}
.today-today-chip {
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 999px;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
}
.today-today-chip:hover { background: var(--bg-tint-brand, rgba(196, 70, 128, 0.08)); }
.today-today-chip:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}

.today-sections {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.today-section + .today-section {
  padding-top: 12px;
  border-top: 1px dashed var(--border-color, #efe7ef);
}
.today-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.today-section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--text-secondary, #5c5275);
}
.today-section-title::before {
  content: '';
  width: 3px;
  height: 12px;
  border-radius: 2px;
  background: var(--primary-color, #c44680);
  opacity: 0.75;
}
.today-section-count {
  font-size: 12px;
  color: var(--text-hint, #6b6480);
}

.today-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 24px;
  margin: 0;
}
.today-row {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  align-items: start;
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid var(--border-color, #f1eef4);
  transition: background-color 0.15s ease;
}
.today-row--link { cursor: pointer; }
.today-row--link:hover { background: var(--tint-hover, rgba(196, 70, 128, 0.05)); }
.today-label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-width: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-secondary, #5c5275);
}
.today-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.today-label-text { min-width: 0; overflow-wrap: anywhere; }
.today-val {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  margin: 0;
  min-width: 0;
}
.today-value {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.55;
  color: var(--text-color, #1f1730);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.today-flag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.today-flag--high {
  color: var(--error-ink, #b32d2d);
  background: var(--bg-tint-danger, #fdf2f2);
}
.today-flag--low {
  color: var(--info-ink, #17709b);
  background: var(--bg-tint-blue, #eef6fb);
}
.today-row--high .today-value { color: var(--error-ink, #b32d2d); }
.today-row--low .today-value { color: var(--info-ink, #17709b); }
.today-jump {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 24px;
  margin-left: auto;
  padding: 0 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  color: var(--primary-color, #c44680);
  cursor: pointer;
}
/* 视觉上轻量，但把可点区域补到约 40px 高，避免行内小按钮不好点（整行本身也可点） */
.today-jump::after {
  content: '';
  position: absolute;
  inset: -8px -8px;
}
.today-jump:hover { background: var(--bg-tint-brand, rgba(196, 70, 128, 0.08)); }
.today-jump:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-jump-arrow { font-size: 12px; line-height: 1; }
.today-note {
  flex-basis: 100%;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-hint, #6b6480);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.today-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 18px 12px 10px;
  text-align: center;
}
.today-empty-icon {
  font-size: 28px;
  line-height: 1;
  opacity: 0.65;
}
.today-empty-copy { max-width: 34em; }
.today-empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-color, #1e293b);
}
.today-empty-sub {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary, #64748b);
}
.today-primary-btn {
  min-height: 44px;
  padding: 0 20px;
  border: none;
  border-radius: 10px;
  background: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.today-primary-btn:hover { background: var(--primary-color-hover, #a83b6e); }
.today-primary-btn:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-footnote {
  margin: 10px 0 0;
  padding-top: 8px;
  border-top: 1px dashed var(--border-color, #efe7ef);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-hint, #6b6480);
}

@media (max-width: 900px) {
  .today-list { grid-template-columns: 1fr; }
}
@media (max-width: 768px) {
  .today-form-card { padding: 12px 14px; border-radius: 12px; }
  .today-title { font-size: 14px; }
  .today-row { grid-template-columns: 84px minmax(0, 1fr); gap: 6px; }
  .today-section-title { font-size: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .today-row,
  .today-edit-btn,
  .today-primary-btn {
    transition: none;
  }
}
</style>