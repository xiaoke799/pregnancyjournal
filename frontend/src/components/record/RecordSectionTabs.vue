<template>
  <nav class="record-section-tabs" aria-label="记录与统计">
    <router-link
      to="/record"
      class="record-section-tab"
      :class="{ active: route.path === '/record' }"
      :aria-current="route.path === '/record' ? 'page' : undefined"
    >记录</router-link>
    <router-link
      to="/stats"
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
 *     切换条固定在标题下方，进入统计页后页面里不再顶着占半屏的日历；
 *  3. 桌面端有侧边栏「记录 / 统计」两个入口，这里只作为手机端导航，不重复显示。
 */
import { useRoute } from 'vue-router'

const route = useRoute()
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
    position: sticky;
    top: 0;
    z-index: 20;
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