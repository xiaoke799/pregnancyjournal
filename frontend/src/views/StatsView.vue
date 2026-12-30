<template>
  <div class="stats-view">
    <!-- 手机端顶部二级页切换：记录 / 统计（桌面端隐藏，由侧边栏承担导航） -->
    <RecordSectionTabs />
    <h1 class="sr-only">数据统计</h1>
    <div class="stats-body">
      <StatsPanel size="page" @open-day="openDay" :initial-date="initialDate" @date-change="syncRecordDate" title="时段统计">
        <template #export><StatsExportButton /></template>
      </StatsPanel>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 独立「统计」页 —— 只负责套一层页面外壳（最大宽度 / 内边距）与页面级 h1。
 * 卡片清单、时段切换、汇总数字全部来自 views/StatsView/StatsPanel.vue；
 * 手机端与记录页是顶栏「记录 / 统计」切换条下的两个独立二级页面。
 *
 * ⚠️ 历史上这里是另一份 240 行的复制粘贴代码（同样 12 张卡各自写死），
 *    与记录页那份互相漂移；已统一收进 StatsPanel，新增指标只改那一处。
 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import StatsPanel from './StatsView/StatsPanel.vue'
import StatsExportButton from './StatsView/StatsExportButton.vue'
import RecordSectionTabs from '@/components/record/RecordSectionTabs.vue'

/** 独立页里点「提醒明细」的某一行：直接去记录页看那天（记录页会读 ?date= 并切到该日） */
const router = useRouter()
const initialDate = computed(() => {
  const recordDate = router.currentRoute.value.query.recordDate
  return typeof recordDate === 'string' ? recordDate : ''
})
function syncRecordDate(date: string) {
  const route = router.currentRoute.value
  if (route.path !== '/stats' || route.query.recordDate === date) return
  void router.replace({ path: route.path, query: { ...route.query, recordDate: date } })
}
function openDay(date: string) {
  router.push({ path: '/record', query: { date } })
}
</script>

<style scoped>
.stats-view {
  max-width: 800px;
  margin: 0 auto;
  min-height: 100%;
}

.stats-body {
  padding: 16px;
}

.sr-only {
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

/* 移动端：和记录页同一套壳 —— 固定高度 flex 列，切换条常驻顶部，只有正文单独滚动。
   不依赖 sticky + 安全区偏移（宿主 WebView 的 safe-top 可能重复计算，切换条会悬在卡片中间），
   正文永远从切换条下方开始滚，不会穿到切换条上方。
   高度扣掉上下安全区与底栏，与外层 .main-content 的内容盒一致，避免外层再产生滚动。 */
@media (max-width: 768px) {
  .stats-view {
    display: flex;
    flex-direction: column;
    height: calc(100vh - var(--safe-top, 0px) - var(--tabbar-height, 60px) - var(--safe-bottom, 0px));
    height: calc(100dvh - var(--safe-top, 0px) - var(--tabbar-height, 60px) - var(--safe-bottom, 0px));
    min-height: 0;
    overflow: hidden;
  }

  .stats-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 10px;
  }
}
</style>