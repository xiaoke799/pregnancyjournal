<template>
  <nav class="record-section-tabs" aria-label="记录与统计">
    <router-link
      :to="recordTo"
      class="record-section-tab"
      :class="{ active: route.path === '/record' }"
      :aria-current="route.path === '/record' ? 'page' : undefined"
    >记录</router-link>
    <router-link
      :to="statsTo"
      class="record-section-tab"
      :class="{ active: route.path === '/stats' }"
      :aria-current="route.path === '/stats' ? 'page' : undefined"
    >统计</router-link>
  </nav>
</template>

<script setup lang="ts">
/**
 * 记录区顶部的二级页切换条（手机端专用）：记录 / 统计。
 *
 * 为什么放在页面最上方而不是操作栏里：
 *  1. 手机底栏 8 个 tab 已经到宽度上限，不能再塞第 9 个；
 *  2. 「统计」和「记录」现在是两个独立页面（/record 与 /stats），
 *     切换条固定在页面顶部，进入统计页后页面里不再顶着占半屏的日历；
 *  3. 桌面端有侧边栏「记录 / 统计」两个入口，这里只作为手机端导航，不重复显示。
 *
 * ⚠️ 不要再用 `position: sticky` + `top: var(--safe-top)`：宿主 WebView（小程序/App 内嵌页）
 *    的 `env(safe-area-inset-top)` 可能把原生标题栏高度也算进去，而滚动容器自己已经避让过
 *    安全区 —— 切换条会被顶到屏幕中间，卡片内容从它上方穿过去。现在由父页面（RecordView /
 *    统计页）做成「固定高度 flex 列 + 只有正文区域滚动」，切换条是流的第一个 flex 子项，
 *    不参与滚动、也不叠加安全区偏移。
 *
 * 日期衔接：记录页通常是先选定某天再切到统计看趋势，切回来若直接落到今天会很突兀。
 * 从记录页点「统计」时把当前选中日期挂到 `?recordDate=YYYY-MM-DD`，点「记录」再还原成
 * `/record?date=YYYY-MM-DD`；直接访问 /stats（没有 recordDate）时仍回今天的记录。
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { isValidDateStr } from '@/utils/format'

const props = defineProps<{ recordDate?: string }>()
const route = useRoute()

function dateStr(v: unknown): string {
  return typeof v === 'string' && isValidDateStr(v) ? v : ''
}

const onRecord = computed(() => route.path === '/record')

const statsTo = computed(() => {
  if (onRecord.value) {
    const d = dateStr(props.recordDate)
    return d ? { path: '/stats', query: { recordDate: d } } : '/stats'
  }
  // 已在统计页：点当前标签不丢 recordDate 等查询参数
  return route.fullPath
})

const recordTo = computed(() => {
  if (onRecord.value) return route.fullPath
  const d = dateStr(route.query.recordDate)
  return d ? { path: '/record', query: { date: d } } : '/record'
})
</script>

<style scoped>
/* 桌面端由侧边栏承担记录 / 统计导航，顶部切换条只在手机端出现 */
.record-section-tabs {
  display: none;
}

@media (max-width: 768px) {
  .record-section-tabs {
    display: flex;
    flex-shrink: 0;
    width: 100%;
    box-sizing: border-box;
    background: var(--bg-card, #ffffff);
    border-bottom: 1px solid var(--border-color-soft, #eef0f3);
    padding: 0 12px;
  }

  .record-section-tab {
    position: relative;
    flex: 1;
    min-height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 15px;
    font-weight: 500;
    color: var(--text-secondary, #64748b);
    text-decoration: none;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }

  .record-section-tab:active {
    background: var(--tint-active, rgba(196, 70, 128, 0.08));
  }

  .record-section-tab.active {
    color: var(--primary-color, #c44680);
    font-weight: 700;
  }

  .record-section-tab.active::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 0;
    transform: translateX(-50%);
    width: 32px;
    height: 3px;
    border-radius: 3px 3px 0 0;
    background: var(--primary-color, #c44680);
  }
}
</style>