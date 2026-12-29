<template>
  <div class="stats-view">
    <!-- 手机端顶部二级页切换：记录 / 统计（桌面端隐藏，由侧边栏承担导航） -->
    <RecordSectionTabs />
    <h1 class="sr-only">数据统计</h1>
    <div class="stats-body">
      <StatsExportButton />
      <StatsPanel size="page" @open-day="openDay" />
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
import { useRouter } from 'vue-router'
import StatsPanel from './StatsView/StatsPanel.vue'
import StatsExportButton from './StatsView/StatsExportButton.vue'
import RecordSectionTabs from '@/components/record/RecordSectionTabs.vue'

/** 独立页里点「提醒明细」的某一行：直接去记录页看那天（记录页会读 ?date= 并切到该日） */
const router = useRouter()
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

/* 移动端：顶部切换条通栏贴边，统计内容保留内边距 */
@media (max-width: 768px) {
  .stats-body { padding: 10px; }
}
</style>