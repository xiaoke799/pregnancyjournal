<template>
  <div class="day-preview">
    <ul :id="gridId" class="day-grid" aria-label="当日记录概览">
      <li v-for="row in visibleRows" :key="row.type" class="day-tile" :data-type="row.type">
        <button
          type="button" class="day-open" :class="{ 'day-open--flag': row.flag }"
          :title="`${row.label}：${row.value}`"
          :aria-label="[row.label, row.value, row.flagText, canJump(row) ? '查看下方图表' : '查看当日明细'].filter(Boolean).join('，')"
          @click="canJump(row) ? emit('jump', row) : emit('detail', row.type)"
        >
          <span class="day-caption">
            <span class="day-icon" aria-hidden="true">
              <component :is="icons[row.type] || SparklesOutline" />
            </span>
            <span class="day-label">{{ row.label }}</span>
            <span class="day-link" aria-hidden="true">
              <ArrowDownOutline v-if="canJump(row)" />
              <DocumentTextOutline v-else />
            </span>
          </span>
          <span class="day-reading" :class="{ 'day-reading--long': row.value.length > 14, 'day-reading--excerpt': row.value.length > 40 }">
            <template v-if="row.parts">
              {{ row.parts[1] }}<small>{{ row.parts[2] }}</small>
            </template>
            <template v-else>{{ row.value }}</template>
          </span>
          <span v-if="row.flag" class="day-warning">{{ row.flagText || (row.flag === 'high' ? '偏高' : '偏低') }}</span>
          <span v-if="row.type === 'fetal_movement' || row.type === 'contraction'" class="day-basis">多次计数取单次最高</span>
        </button>
      </li>
    </ul>
    <button
      v-if="rows.length > limit" type="button" class="day-more" :aria-controls="gridId"
      :aria-expanded="showAll" @click="toggleRows"
    >
      {{ showAll ? '收起更多记录' : `展开其余 ${rows.length - limit} 项` }}
      <ChevronDownOutline aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref } from 'vue'
import type { Component } from 'vue'
import {
  ArrowDownOutline, ChevronDownOutline, DocumentTextOutline, SparklesOutline,
  ScaleOutline, FitnessOutline, FootstepsOutline, TimerOutline, HeartOutline,
  ThermometerOutline, ResizeOutline, ScanOutline, BodyOutline, WaterOutline,
  PulseOutline, FlaskOutline, MoonOutline, WalkOutline, HappyOutline, SunnyOutline,
  RestaurantOutline, MedicalOutline, LeafOutline, ClipboardOutline, CalendarOutline,
  HeartHalfOutline, CheckmarkCircleOutline, NutritionOutline, ColorFilterOutline,
} from '@vicons/ionicons5'
import type { TodayFormRow, TodayFormSection } from '@/utils/today-form'

const props = defineProps<{ sections: TodayFormSection[]; linkable: ReadonlySet<string> }>()
const emit = defineEmits<{
  (e: 'jump', row: TodayFormRow): void
  (e: 'detail', type: string): void
}>()
// 线性图标用于概览；表单的名称、数值、单位和提示仍来自同一份行数据。
const icons: Record<string, Component> = {
  weight: ScaleOutline, blood_pressure: FitnessOutline, fetal_movement: FootstepsOutline,
  contraction: TimerOutline, fetal_heart_rate: HeartOutline, temperature: ThermometerOutline,
  waist: ResizeOutline, gestational_sac: ScanOutline, fundal_height: ResizeOutline,
  abdominal_girth: ResizeOutline, fetal_position: BodyOutline, cervical_length: ResizeOutline,
  amniotic_fluid_index: WaterOutline, umbilical_sd: PulseOutline, fetal_weight_est: ScaleOutline,
  edema: BodyOutline, symptoms: ClipboardOutline, discharge: WaterOutline, skin: LeafOutline,
  urination: WaterOutline, stool: ClipboardOutline, sleep: MoonOutline, water: WaterOutline,
  diet: RestaurantOutline, exercise: WalkOutline, supplement: NutritionOutline,
  medication: MedicalOutline, habit: CheckmarkCircleOutline, blood_glucose: WaterOutline,
  hcg: FlaskOutline, progesterone: FlaskOutline, estradiol: FlaskOutline, lh: FlaskOutline,
  hemoglobin: ColorFilterOutline, tsh: FlaskOutline, ferritin: FlaskOutline, vitamin_d: SunnyOutline,
  hba1c: ColorFilterOutline, bile_acid: FlaskOutline, uric_acid: FlaskOutline,
  mood: HappyOutline, plan: CalendarOutline, intimacy: HeartHalfOutline,
}
const gridId = `day-grid-${getCurrentInstance()?.uid}`
const limit = 4
const showAll = ref(false)
// 提示项优先，避免它们落在折叠区；不改变原表的分组顺序。
const rows = computed(() => props.sections.flatMap(s => s.rows).sort((a, b) => Number(!!b.flag) - Number(!!a.flag)))
const visibleRows = computed(() => {
  const shown = showAll.value ? rows.value : rows.value.slice(0, limit)
  return shown.map(row => ({ ...row, parts: readingParts(row.value) }))
})
function canJump(row: TodayFormRow) {
  // 长文本和仅有备注的项先打开原文，避免误把这一项的历史统计当成今天的值。
  return props.linkable.has(row.type) && row.value.length <= 40 && !(row.value === '已记录' && row.note)
}
// 只对简单的「数值 单位」做排版分离，复合值和自由文本不拆分、不重新计算。
function readingParts(value: string) {
  return value.match(/^([+-]?\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?) ([^\s\d]{1,8})$/u)
}
async function toggleRows() {
  showAll.value = !showAll.value
  await nextTick()
  const buttons = document.getElementById(gridId)?.querySelectorAll('button')
  // 大量记录展开后开关会移至屏幕下方，把焦点留在用户要看的第一项。
  buttons?.[showAll.value ? limit : 0]?.focus()
}
</script>

<style scoped>
.day-preview { padding: 0 16px 16px; container-type: inline-size; }
.day-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  padding: 0;
  margin: 0;
  list-style: none;
}
.day-tile { min-width: 0; --day-ink: var(--lilac-ink); --day-tint: var(--bg-tint-blue); }
/* 颜色跟随记录类别，换日、隐藏项目或提示置顶不会改变它。 */
.day-tile:is([data-type='blood_pressure'], [data-type='temperature'], [data-type='mood'], [data-type='contraction'], [data-type='diet']) {
  --day-ink: var(--rose-ink); --day-tint: var(--bg-tint-pink);
}
.day-tile:is([data-type='fetal_heart_rate'], [data-type='fetal_movement'], [data-type='exercise'], [data-type='habit'], [data-type='supplement']) {
  --day-ink: var(--success-ink); --day-tint: var(--bg-tint-mint);
}
.day-tile:is([data-type='sleep'], [data-type='water'], [data-type='blood_glucose'], [data-type='medication']) {
  --day-ink: var(--info-ink); --day-tint: var(--bg-tint-blue);
}
.day-tile:only-child { grid-column: 1 / -1; }
.day-open {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 9px;
  width: 100%;
  height: 100%;
  padding: 14px 16px;
  border: 1px solid var(--border-color-soft);
  border-radius: 16px;
  background: linear-gradient(120deg, var(--day-tint), var(--bg-card));
  color: var(--text-color);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color .15s, box-shadow .15s;
}
.day-open--flag { --day-ink: var(--warning-ink); --day-tint: var(--bg-tint-cream); }
.day-caption { display: flex; align-items: center; gap: 8px; }
.day-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 12px;
  color: var(--day-ink);
  background: var(--bg-card);
  box-shadow: var(--shadow-xs);
}
.day-icon svg { width: 23px; height: 23px; }
.day-label { font-size: 14px; color: var(--text-secondary); font-weight: 600; overflow-wrap: anywhere; }
.day-link { margin-left: auto; color: var(--text-hint); display: flex; }
.day-link svg, .day-more svg { width: 15px; height: 15px; }
.day-reading {
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.day-reading small { margin-left: 5px; font-size: 13px; font-weight: 500; color: var(--text-secondary); }
.day-reading--long { font-size: 14px; line-height: 1.55; }
.day-reading--excerpt { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.day-warning, .day-basis { font-size: 12px; color: var(--text-secondary); }
.day-warning { font-weight: 700; color: var(--warning-ink); }
.day-more {
  display: flex;
  margin: 4px auto -10px;
  gap: 5px;
  align-items: center;
  background: transparent;
  border: none;
  color: var(--rose-ink);
  min-height: 44px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.day-more[aria-expanded='true'] svg { transform: rotate(180deg); }
button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
@media (hover: hover) {
  .day-open:hover { border-color: var(--day-ink); box-shadow: var(--shadow-sm); }
  .day-more:hover { text-decoration: underline; }
}
@media (max-width: 1000px) {
  .day-preview { padding: 0 10px 12px; }
  .day-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .day-open { gap: 6px; padding: 10px 11px; border-radius: 13px; }
  .day-caption { gap: 6px; }
  .day-icon { width: 29px; height: 29px; border-radius: 9px; }
  .day-icon svg { width: 19px; height: 19px; }
  .day-label { font-size: 13px; }
  .day-reading { font-size: 19px; }
  .day-reading small { font-size: 12px; }
  .day-reading--long { font-size: 13px; }
}
/* 按容器净宽分栏；侧栏和窄窗口不会把血压等长读数挤成竖排。 */
@container (min-width: 596px) {
  .day-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .day-tile:first-child:nth-last-child(2), .day-tile:first-child:nth-last-child(2) + li { grid-column: span 2; }
  .day-tile:first-child:nth-last-child(3) { grid-column: span 2; }
}
@media (prefers-reduced-motion: reduce) { .day-open { transition: none; } }
</style>
