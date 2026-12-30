<template>
  <section
    class="today-form-card"
    :class="{ 'today-form-card--history': !isToday }"
    :aria-labelledby="titleId"
  >
    <header class="today-head">
      <div class="today-head-main">
        <div class="today-title-row">
          <span class="today-title-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="4" y="5" width="16" height="15" rx="3.5" />
              <path d="M8 3v4M16 3v4M4 10h16" />
              <path d="M12 13.2c1.2-1.5 3.4-.6 3.4 1.1 0 1.4-1.7 2.5-3.4 3.6-1.7-1.1-3.4-2.2-3.4-3.6 0-1.7 2.2-2.6 3.4-1.1Z" />
            </svg>
          </span>
          <h3 :id="titleId" class="today-title">{{ isToday ? '今日孕程表' : '当日孕程表' }}</h3>
          <span v-if="totalRows > 0" class="today-count-pill">已记录 {{ totalRows }} 项</span>
          <span v-if="flagCount > 0" class="today-flag-pill">{{ flagCount }} 项参考提示</span>
        </div>
      </div>
      <div v-if="sections.length" class="today-tools">
        <button type="button" class="today-mode" :aria-expanded="detailsOpen" :aria-controls="`day-details-${uid}`"
          @click="detailsOpen = !detailsOpen">
          <AppIcon :name="detailsOpen ? 'inbox' : 'clipboard'" :size="15" />
          {{ detailsOpen ? '图标概览' : '全部明细' }}
        </button>
        <button type="button" class="today-edit-btn" @click="openRecord">
          <AppIcon name="edit" :size="16" /><span class="today-edit-text">{{ isToday ? '去记录页' : '编辑这天' }}</span>
        </button>
      </div>
    </header>

    <p class="today-sr-only" aria-live="polite">
      {{ dateLabel }}，{{ totalRows > 0 ? `已记录 ${totalRows} 项` : '没有记录' }}
    </p>

    <!-- 只切换上方概览的日期，不把下方时段缩成一天。 -->
    <div class="today-date-row">
      <div class="today-date-nav" role="group" aria-label="切换查看日期">
        <button
          type="button" class="today-step-btn" :disabled="!canPrev" aria-label="前一天"
          @click="shiftDate(-1)"
        >‹</button>
        <label class="today-date-field" title="点击选择日期">
          <span class="today-cal-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
              stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect x="4" y="5" width="16" height="15" rx="3" />
              <path d="M8 3v4M16 3v4M4 10h16" />
            </svg>
          </span>
          <span class="today-date-text">{{ dateLabel }}</span>
          <span v-if="isToday" class="today-today-badge">今天</span>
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

    <DayIconGrid
      v-if="sections.length && !detailsOpen" :key="date" :sections="sections" :linkable="linkableSet"
      @jump="focusRow" @detail="openDetail"
    />
    <div v-if="sections.length" :id="`day-details-${uid}`" v-show="detailsOpen">
      <p v-if="hasLinkableRow" class="today-sub">点「查看」可跳到下方对应图表</p>
    <!-- 手机端长表单快捷定位：点了滚到对应分组，不隐藏任何一行 -->
    <nav v-if="sections.length > 1" class="today-quick-nav" aria-label="快速定位分组">
      <button
        v-for="sec in sections" :key="`nav-${sec.key}`"
        type="button" class="today-quick-chip"
        :class="{ 'today-quick-chip--flag': sectionHasFlag(sec) }"
        :aria-label="`跳到${sec.label}，${sec.rows.length} 项`"
        @click="scrollToSection(sec.key)"
      >
        <span class="today-quick-name">{{ sec.label }}</span>
        <span class="today-quick-count">{{ sec.rows.length }}</span>
      </button>
    </nav>

    <!-- 表单式只读汇总：只列当天有内容的行，按记录项分组，值 + 该项自己的备注 + 越界提示 -->
    <div class="today-sections">
      <section
        v-for="sec in sections" :key="sec.key" class="today-section"
        :class="{ 'today-section--flag': sectionHasFlag(sec) }"
        :aria-labelledby="`today-sec-${uid}-${sec.key}`"
      >
        <div class="today-section-head">
          <h4
            :id="`today-sec-${uid}-${sec.key}`" class="today-section-title"
            tabindex="-1"
          >{{ sec.label }}</h4>
          <span class="today-section-count">{{ sec.rows.length }} 项</span>
        </div>
        <dl class="today-list">
          <div
            v-for="r in sec.rows" :key="r.type" class="today-row"
            :id="`day-row-${uid}-${r.type}`" tabindex="-1"
            :class="[r.flag ? `today-row--${r.flag}` : '', { 'today-row--link': isLinkable(r.type) }]"
            @click="focusRow(r)"
          >
            <dt class="today-label">
              <span class="today-dot" :style="{ backgroundColor: r.color }" aria-hidden="true"></span>
              <span class="today-label-text">{{ r.label }}</span>
            </dt>
            <dd class="today-val">
              <!-- 值/提示/查看同一行流式换行：短值按钮靠右，长值让内容先占满整行，不再被按钮列挤窄 -->
              <span class="today-val-main">
                <span class="today-value">{{ r.value }}</span>
                <span
                  v-if="r.flag" class="today-flag" :class="`today-flag--${r.flag}`"
                >{{ r.flagText || (r.flag === 'high' ? '偏高' : '偏低') }}</span>
                <button
                  v-if="isLinkable(r.type)" type="button" class="today-jump"
                  :aria-label="`查看${r.label}下方图表`" title="查看下方图表"
                  @click.stop="focusRow(r)"
                >查看<span class="today-jump-arrow" aria-hidden="true">↓</span></button>
              </span>
            </dd>
            <!-- 备注独立成 dd 并跨列排在值下方：手机端可占满整行，标签多行时也不会和备注重叠 -->
            <dd v-if="r.note" class="today-note">{{ r.note }}</dd>
          </div>
        </dl>
      </section>
    </div>

    </div>
    <!-- 当天没记录 / 记录项全被隐藏：给明确下一步，不把空态伪装成"一切正常" -->
    <div v-else class="today-empty">
      <span class="today-empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
          stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4" y="5" width="16" height="15" rx="3.5" />
          <path d="M8 3v4M16 3v4M4 10h16M12 13v4M10 15h4" />
        </svg>
      </span>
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
import { computed, getCurrentInstance, nextTick, ref, watch, type PropType } from 'vue'
import AppIcon from '@/components/common/AppIcon.vue'
import DayIconGrid from './DayIconGrid.vue'
import dayjs from 'dayjs'
import { isValidDateStr } from '@/utils/format'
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
const detailsOpen = ref(false)
watch(() => props.date, () => { detailsOpen.value = false })
async function openDetail(type: string) {
  detailsOpen.value = true
  await nextTick()
  const row = document.getElementById(`day-row-${uid}-${type}`)
  row?.focus({ preventScroll: true })
  row?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
}
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const hasRecord = computed(() => !!props.record && typeof props.record === 'object' && Object.keys(props.record).length > 0)
const isToday = computed(() => props.date === props.today)

const dateLabel = computed(() => {
  const d = dayjs(props.date)
  if (!d.isValid()) return props.date
  const format = props.date.slice(0, 4) === props.today.slice(0, 4) ? 'M月D日' : 'YYYY年M月D日'
  return `${d.format(format)} ${WEEKDAYS[d.day()] || ''}`.trim()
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
const flagCount = computed(() => sections.value.reduce(
  (n, sec) => n + sec.rows.reduce((m, r) => m + (r.flag ? 1 : 0), 0), 0,
))
const hasFlag = computed(() => flagCount.value > 0)

const linkableSet = computed(() => new Set(props.linkableTypes || []))
const hasLinkableRow = computed(() => sections.value.some((s) => s.rows.some((r) => linkableSet.value.has(r.type))))
function isLinkable(type: string): boolean {
  return linkableSet.value.has(type)
}
function sectionHasFlag(sec: { rows: Array<{ flag?: string }> }): boolean {
  return sec.rows.some((r) => !!r.flag)
}

const emptyTitle = computed(() => {
  if (hasRecord.value) return isToday.value ? '今天的记录项均被隐藏或暂无内容' : `${shortDate.value} 的记录项均被隐藏或暂无内容`
  return isToday.value ? '今天还没有记录' : `${shortDate.value} 还没有记录`
})
const emptySub = computed(() => {
  if (hasRecord.value) {
    return isToday.value
      ? '可在下方「添加记录项」恢复显示，或补充今天的记录'
      : '可在下方「添加记录项」恢复显示，或补充这天的记录'
  }
  return isToday.value ? '记下第一项，这里就会显示。' : '可以补记，也可以换一天看看。'
})
const emptyAction = computed(() => {
  if (hasRecord.value) return isToday.value ? '去记录页' : '编辑这天'
  return isToday.value ? '去记录今天' : '去记录这一天'
})

function emitDate(next: string): void {
  if (!isValidDateStr(next)) return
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

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
/** 分组快捷条：滚动到卡片内对应分组标题（不改变任何筛选/隐藏状态） */
function scrollToSection(key: string): void {
  if (typeof document === 'undefined') return
  const el = document.getElementById(`today-sec-${uid}-${key}`)
  if (!el) return
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  try {
    el.focus({ preventScroll: true })
  } catch { /* 旧 WebView 不支持 focus options 时忽略，滚动已生效 */ }
}
</script>

<style scoped>
.today-form-card {
  position: relative;
  background: linear-gradient(180deg, var(--bg-tint-pink, #fff5fa) 0%, var(--bg-card, #ffffff) 128px);
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 16px;
  padding: 0;
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}
.today-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  flex-wrap: wrap;
  padding: 14px 16px;
  margin-bottom: 0;
}
.today-head-main { min-width: 0; flex: 1 1 210px; }
.today-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}
.today-title-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  color: var(--primary-color, #c44680);
  background: var(--tint-active, rgba(196, 70, 128, 0.1));
}
.today-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: 0.01em;
  color: var(--text-color, #1e293b);
}
.today-count-pill,
.today-flag-pill {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}
.today-count-pill {
  color: var(--text-secondary, #5c5275);
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
}
.today-flag-pill {
  color: var(--warning-ink, #7d4f0d);
  background: var(--bg-tint-cream, #fff9ec);
}
.today-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
  margin: 0 16px 10px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-secondary, #64748b);
}
.today-tools, .today-mode { display: flex; align-items: center; gap: 5px; }
.today-mode {
  min-height: 44px;
  padding: 0 9px;
  border: 0;
  border-radius: 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--rose-ink);
  background: transparent;
  cursor: pointer;
}
.today-mode:hover { background: var(--tint-hover); }
.today-mode:focus-visible, .today-row:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
.today-edit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  flex: none;
  min-height: 44px;
  padding: 0 11px 0 13px;
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  box-shadow: var(--shadow-xs);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.today-edit-btn:hover {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border-color: var(--primary-soft, #e8a0bf);
}
.today-edit-btn:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* 日期切换行：三段式 ‹ [日期选择] ›，历史日期右侧再出现「回到今天」 */
.today-date-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0;
  padding: 0 14px 12px;
}
.today-date-nav {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  width: 100%;
  min-width: 0;
}
.today-step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 44px;
  height: 44px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 12px;
  background: var(--bg-card, #ffffff);
  box-shadow: var(--shadow-xs);
  font-family: inherit;
  font-size: 20px;
  line-height: 1;
  color: var(--text-secondary, #5c5275);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.today-step-btn:hover:not(:disabled) {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border-color: var(--border-color, #efe7ef);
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
  justify-content: center;
  gap: 5px;
  flex: 1 1 132px;
  min-width: 0;
  max-width: 280px;
  min-height: 44px;
  padding: 0 10px;
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 12px;
  background: var(--bg-card, #ffffff);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.today-date-field:hover {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border-color: var(--border-color-strong, #e1d5e3);
}
.today-date-field:focus-within {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-cal-icon {
  display: inline-flex;
  align-items: center;
  flex: none;
  color: var(--primary-color, #c44680);
}
.today-date-text {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color, #1e293b);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.today-today-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--tint-active, rgba(196, 70, 128, 0.1));
  color: var(--primary-color, #c44680);
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.45;
  white-space: nowrap;
}
.today-date-caret {
  flex: none;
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
  flex: none;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  box-shadow: var(--shadow-xs);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.today-today-chip:hover {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border-color: var(--primary-soft, #e8a0bf);
}
.today-today-chip:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}

/* 分组快捷条（手机端长表单尤其有用）：横向滑动，不换行不挤爆卡片 */
.today-quick-nav {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 14px 12px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.today-quick-nav::-webkit-scrollbar { display: none; }
.today-quick-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  padding: 0 10px 0 12px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  box-shadow: var(--shadow-xs);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  color: var(--text-secondary, #5c5275);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.today-quick-chip:hover,
.today-quick-chip:active {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border-color: var(--primary-soft, #e8a0bf);
  color: var(--primary-color, #c44680);
}
.today-quick-chip:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-quick-chip--flag { border-color: var(--border-color-strong, #e1d5e3); }
.today-quick-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 19px;
  min-height: 19px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg-color-2, #f6f1ee);
  color: var(--text-hint, #6b6480);
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.today-sections {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 14px 14px;
}
.today-section {
  padding: 10px 12px 4px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 12px;
  background: var(--bg-color-2, #f6f1ee);
}
.today-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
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
  scroll-margin-top: 12px;
}
.today-section-title:focus { outline: none; }
.today-section-title::before {
  content: '';
  width: 3px;
  height: 12px;
  border-radius: 2px;
  background: var(--primary-color, #c44680);
  opacity: 0.8;
}
.today-section--flag .today-section-title::before {
  background: var(--warning-color, #f0a020);
}
.today-section-count {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  font-size: 11px;
  font-weight: 600;
  color: var(--text-hint, #6b6480);
}

.today-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 18px;
  margin: 0;
}
.today-row {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  align-items: start;
  align-content: start;
  column-gap: 8px;
  min-width: 0;
  padding: 8px 4px;
  margin: 0 -4px;
  border-bottom: 1px solid var(--border-color, #f1eef4);
  border-radius: 8px;
  transition: background-color 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}
.today-row:last-child { border-bottom-color: transparent; }
.today-row--link { cursor: pointer; }
.today-row--link:hover { background: var(--tint-hover, rgba(196, 70, 128, 0.05)); }
.today-row--link:active { background: var(--tint-active, rgba(196, 70, 128, 0.1)); }
.today-label {
  display: flex;
  align-items: center;
  gap: 6px;
  grid-column: 1;
  grid-row: 1;
  margin: 0;
  min-width: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-secondary, #5c5275);
}
.today-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--bg-color-2, #f6f1ee);
}
.today-label-text { min-width: 0; overflow-wrap: anywhere; }
.today-val {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  grid-column: 2;
  grid-row: 1;
  margin: 0;
  min-width: 0;
}
.today-val-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 6px;
  min-width: 0;
}
.today-value {
  min-width: 0;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.55;
  color: var(--text-color, #1f1730);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.today-flag {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: anywhere;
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
  justify-content: center;
  gap: 3px;
  flex: none;
  margin-left: auto;
  min-height: 30px;
  padding: 0 9px;
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  color: var(--primary-color, #c44680);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}
/* 视觉上轻量，但把可点区域补到约 44px 高，避免行内小按钮不好点（整行本身也可点） */
.today-jump::after {
  content: '';
  position: absolute;
  inset: -7px -5px;
}
.today-jump:hover,
.today-jump:active {
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border-color: var(--primary-soft, #e8a0bf);
}
.today-jump:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-jump-arrow {
  font-size: 12px;
  line-height: 1;
  transition: transform 0.15s ease;
}
.today-row--link:hover .today-jump-arrow { transform: translateY(1px); }
.today-note {
  display: block;
  grid-column: 2;
  grid-row: 2;
  margin: 2px 0 0;
  padding-left: 8px;
  border-left: 2px solid var(--border-color-strong, #e1d5e3);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-hint, #6b6480);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.today-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 6px 16px 18px;
}
.today-empty-copy { flex: 1 1 150px; }
.today-primary-btn { margin-left: auto; }
.today-empty-icon {
  display: inline-grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 16px;
  color: var(--primary-color, #c44680);
  background: var(--tint-hover, rgba(196, 70, 128, 0.06));
  border: 1px solid var(--border-color-soft, #f6f0f6);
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
  border-radius: 999px;
  background: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
  box-shadow: var(--shadow-sm);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.today-primary-btn:hover { background: var(--primary-color-hover, #a83b6e); }
.today-primary-btn:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.today-footnote {
  margin: 0 14px;
  padding: 9px 0 13px;
  border-top: 1px dashed var(--border-color, #efe7ef);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-hint, #6b6480);
}

@media (min-width: 901px) {
  .today-form-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  .today-form-card > * { grid-column: 1 / -1; min-width: 0; }
  .today-form-card > .today-head { grid-column: 1; grid-row: 1; }
  .today-form-card > .today-date-row { grid-column: 2; grid-row: 1; padding: 12px 16px 12px 0; }
  .today-date-field { flex: 0 0 auto; }
  .today-title { font-size: 20px; }
}
@media (max-width: 900px) {
  .today-list { grid-template-columns: 1fr; }
}
@media (max-width: 768px) {
  .today-form-card { border-radius: 15px; }
  .today-head { padding: 6px 10px 4px; gap: 0 4px; }
  .today-head-main { flex-basis: 132px; }
  .today-title-row { gap: 4px; }
  .today-tools { gap: 0; }
  .today-mode { font-size: 12px; padding: 0 6px; }
  .today-edit-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
  .today-tools .today-edit-btn { width: 44px; padding: 0; border: 0; background: transparent; box-shadow: none; }
  .today-empty-icon { display: none; }
  .today-empty-title { font-size: 13px; }
  .today-empty .today-primary-btn { padding: 0 10px; font-size: 12px; }
  .today-title { font-size: 16px; }
  .today-title-icon { width: 26px; height: 26px; border-radius: 8px; }
  .today-sub { font-size: 11.5px; }
  .today-edit-btn { padding: 0 9px 0 11px; }
  .today-date-row { padding: 0 12px 10px; }
  .today-date-nav { gap: 4px; }
  .today-date-field { max-width: none; padding: 0 8px; }
  .today-date-text { font-size: 13px; white-space: normal; overflow-wrap: anywhere; }
  .today-today-chip { padding: 0 10px; }
  .today-quick-nav { padding: 0 12px 10px; }
  .today-sections { padding: 0 12px 12px; gap: 9px; }
  .today-section { padding: 9px 10px 3px; border-radius: 11px; }
  .today-list { column-gap: 0; }
  .today-row {
    grid-template-columns: 84px minmax(0, 1fr);
    column-gap: 8px;
    min-height: 44px;
    padding: 9px 4px;
    margin: 0 -4px;
  }
  .today-label { font-size: 13px; }
  .today-value { font-size: 14px; }
  .today-jump { min-height: 32px; padding: 0 10px; }
  /* 手机端备注跨满整行（标签列 + 值列）：一行多约 1/3 字数，长备注少折 10 多行且不会压到标签 */
  .today-note { grid-column: 1 / -1; padding-left: 9px; }
  .today-empty { padding: 0 12px 10px; gap: 6px; }
  .today-footnote { margin: 0 12px; padding: 9px 0 12px; }
}
@media (max-width: 360px) {
  .today-head { padding-left: 12px; padding-right: 12px; }
  .today-date-row,
  .today-quick-nav { padding-left: 10px; padding-right: 10px; }
  .today-sections { padding-left: 10px; padding-right: 10px; }
  .today-row { grid-template-columns: 78px minmax(0, 1fr); column-gap: 6px; }
  .today-date-field { padding: 0 7px; gap: 4px; }
  .today-today-badge { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .today-row,
  .today-edit-btn,
  .today-primary-btn,
  .today-step-btn,
  .today-date-field,
  .today-today-chip,
  .today-quick-chip,
  .today-jump,
  .today-jump-arrow {
    transition: none;
  }
  .today-row--link:hover .today-jump-arrow { transform: none; }
}
</style>