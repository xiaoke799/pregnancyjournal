<template>
  <section class="today-form-card" :aria-labelledby="titleId">
    <header class="today-head">
      <div class="today-head-main">
        <h3 :id="titleId" class="today-title">今日孕程表</h3>
        <p class="today-sub">
          {{ dateLabel }}<span v-if="totalRows > 0"> · 已记录 {{ totalRows }} 项</span>
        </p>
      </div>
      <button v-if="hasRecord && sections.length" type="button" class="today-edit-btn" @click="openToday">
        去记录页<span class="today-edit-arrow" aria-hidden="true">›</span>
      </button>
    </header>

    <!-- 表单式只读汇总：只列今天有内容的行，按记录项分组，值 + 该项自己的备注 + 越界提示 -->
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
            :class="r.flag ? `today-row--${r.flag}` : ''"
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
              <span v-if="r.note" class="today-note">{{ r.note }}</span>
            </dd>
          </div>
        </dl>
      </section>
    </div>

    <!-- 今天还没记录 / 记录项全被隐藏：给明确下一步，不把空态伪装成"一切正常" -->
    <div v-else class="today-empty">
      <span class="today-empty-icon" aria-hidden="true">{{ hasRecord ? '🗂️' : '📝' }}</span>
      <div class="today-empty-copy">
        <p class="today-empty-title">{{ hasRecord ? '今天的记录项均被隐藏或暂无内容' : '今天还没有记录' }}</p>
        <p class="today-empty-sub">
          {{ hasRecord
            ? '可在页面上方「＋ 添加记录项」恢复显示，也可以去记录页补充今天的数据'
            : '把今天量到的、感受到的记下来，会自动汇总在这张表里' }}
        </p>
      </div>
      <button type="button" class="today-primary-btn" @click="openToday">
        {{ hasRecord ? '去记录页' : '去记录今天' }}
      </button>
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
  /** 今天的 daily_record（胎动/宫缩已由父级换成当天次数最高的那次会话）；没有则为 null */
  record: { type: Object as PropType<Record<string, any> | null>, default: null },
  /** 今天 YYYY-MM-DD */
  today: { type: String, required: true },
})

const emit = defineEmits<{ (e: 'open-day', date: string): void }>()

const uid = getCurrentInstance()?.uid ?? Math.floor(Math.random() * 1e6)
const titleId = `today-form-title-${uid}`
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const hasRecord = computed(() => !!props.record && typeof props.record === 'object' && Object.keys(props.record).length > 0)

const dateLabel = computed(() => {
  const d = dayjs(props.today)
  if (!d.isValid()) return props.today
  return `${d.format('M月D日')} ${WEEKDAYS[d.day()] || ''}`.trim()
})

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

function openToday() {
  emit('open-day', props.today)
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
  margin-bottom: 12px;
}
.today-head-main { min-width: 0; }
.today-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}
.today-sub {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary, #64748b);
}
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
}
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
  .today-edit-btn,
  .today-primary-btn {
    transition: none;
  }
}
</style>