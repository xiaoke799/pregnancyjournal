<template>
  <div class="summary-card" :class="{ 'summary-card--compact': !rows.length }" :style="{ '--sm-accent': color }" role="group" :aria-labelledby="titleId" tabindex="-1">
    <div class="sm-head">
      <h3 :id="titleId" class="sm-title">
        <span class="sm-dot" :style="{ background: color }" aria-hidden="true"></span>{{ title }}
      </h3>
      <span class="sm-days">{{ days }} 天有记录</span>
    </div>

    <div v-if="rows.length" class="sm-rows" role="list" aria-label="取值分布">
      <div
        v-for="r in rows"
        :key="r.label"
        class="sm-row"
        role="listitem"
        :aria-label="`${r.label}：${r.count} 次，占 ${r.percent}%`"
      >
        <span class="sm-label" :title="r.label">{{ r.label }}</span>
        <span class="sm-bar" aria-hidden="true">
          <span class="sm-bar-fill" :style="{ width: r.percent + '%', background: color }"></span>
        </span>
        <span class="sm-pct" aria-hidden="true">{{ r.percent }}%</span>
        <span class="sm-count" aria-hidden="true">{{ r.count }}</span>
      </div>
    </div>
    <div v-else class="sm-hint">
      {{ hint || `记了 ${days} 天（这类多为自由文字，不做取值分布）` }}
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 统计页的「汇总卡」——给**文字 / 选项型**记录用的卡片。
 *
 * 【为什么需要它】统计页原有 13 张 MetricCard 全是「数值 + 曲线」，而水肿、症状、
 * 分泌物、皮肤、排尿、便便、饮食备注、营养补充、用药、好习惯、心情、计划、爱爱
 * 这 13 类根本没有数值可画 —— 结果是「记录页能录、列表能看、统计里完全不可见」。
 * 这些类别的价值在**频次与分布**（这个月吐了几次、水肿大多是什么程度），不是趋势线。
 *
 * ⚠️ 刻意不做的事：不解析 JSON 结构去画更花的图。这些字段里混着
 *   `[{name}]` / `{count}` / 纯文本三种形状，按形状分支写死很容易在数据变形状时静默算错。
 *   统一口径（有记录的天数 + 可枚举取值的频次）永远不会给出**错误**的数字。
 */
import { getCurrentInstance } from 'vue'

defineProps<{
  title: string
  color: string
  /** 有记录的天数 */
  days: number
  /** 取值分布（已算好百分比、已排序）；空数组表示这类没有可枚举取值 */
  rows: { label: string; count: number; percent: number }[]
  /** 没有分布行时的提示文案（可选；不传沿用默认的「记了 N 天…」） */
  hint?: string
}>()

const titleId = `summary-title-${getCurrentInstance()?.uid ?? Math.floor(Math.random() * 1e6)}`
</script>

<style scoped>
.summary-card {
  position: relative;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 16px;
  padding: 14px 16px 14px 18px;
  box-shadow: var(--shadow-sm);
  margin-bottom: 0;
}
/* 左侧一根类目色细竖条：一张张卡扫过去时按颜色就能认出是哪一类 */
.summary-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 14px;
  bottom: 14px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--sm-accent, var(--primary-color, #c44680));
  opacity: 0.85;
}
.summary-card:focus {
  outline: none;
}
.summary-card:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
/* 没有取值分布、只有一句说明的卡（饮食备注 / 用药 / 好习惯 / 计划 / 爱爱）收紧成薄条 */
.summary-card--compact {
  padding: 10px 14px 10px 16px;
}
.summary-card--compact .sm-head { margin-bottom: 2px; }
.sm-head {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px;
  margin-bottom: 10px;
}
.sm-title {
  margin: 0;
  font-size: 14px; font-weight: 700; color: var(--text-color, #1e293b);
  display: flex; align-items: center; gap: 7px;
}
.sm-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.sm-days {
  display: inline-flex; align-items: center;
  padding: 2px 8px; border-radius: 999px;
  background: var(--bg-color-2, #f6f1ee);
  font-size: 12px; color: var(--text-secondary, #64748b); font-variant-numeric: tabular-nums; white-space: nowrap;
}
.sm-rows { display: flex; flex-direction: column; gap: 7px; }
.sm-row { display: flex; align-items: center; gap: 10px; }
.sm-label {
  width: 80px; flex: none; font-size: 12px; color: var(--text-secondary, #64748b);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sm-bar {
  flex: 1; height: 7px; border-radius: 4px; overflow: hidden;
  background: var(--bg-color-2, #f1f5f9);
}
.sm-bar-fill { display: block; height: 100%; border-radius: 4px; transition: width 0.6s cubic-bezier(0.4, 0, 0.2, 1); }
.sm-count {
  width: 30px; flex: none; text-align: right; font-size: 12px;
  color: var(--text-color, #1e293b); font-variant-numeric: tabular-nums;
}
/* 占比：条形长度是"感觉"，百分比是"读数" —— 只看条会误判两个相近的取值 */
.sm-pct {
  width: 38px; flex: none; text-align: right; font-size: 12px;
  color: var(--text-secondary, #64748b); font-variant-numeric: tabular-nums;
}
.sm-hint { font-size: 12px; line-height: 1.5; color: var(--text-secondary, #64748b); }
.summary-card--compact .sm-hint { padding-left: 15px; }

@media (prefers-reduced-motion: reduce) {
  .sm-bar-fill { transition: none; }
}
</style>