<script setup lang="ts">
/**
 * 统一的「状态块」—— 加载中 / 空 / 错误 三态共用一个组件。
 *
 * 【为什么要它】
 * 这三态在项目里到处都是，但此前**每个页面各写一套**：
 *   · AlbumView 一份 `.empty-state`（第 1410 行）
 *   · ChecklistView 一份（第 608 行）
 *   · CheckupScheduleView 一份（第 1790 行，且它还多一态「筛选后为空」）
 * 三份样式各写各的 ⇒ 文案风格、图标大小、留白节奏全不一致；
 * 而**记录页干脆没有加载态** —— 数据加载期间页面一片空白，
 * 用户分不清是"还没加载"还是"这一天没记录"。
 *
 * ⚠️ 最要紧的一条（也是它必须存在的原因）：
 *   **「没加载出来」不许伪装成「没数据」**。
 *   加载中显示"暂无数据"，用户会以为自己的记录丢了；
 *   取数失败显示"暂无数据"，更严重 —— 这是本项目踩过的真事故
 *   （P2-12/P2-13：记录页/统计页把取数失败吞成空列表，用户读到"我的数据没了"）。
 *   所以这三态**必须严格分开**，本组件把它们做成三个互斥的 prop。
 *
 * 用法：
 *   <StateBlock state="loading" text="正在加载…" />
 *   <StateBlock state="empty" icon="camera" text="记录你珍贵的孕期时光" hint="上传第一张照片开始吧" />
 *   <StateBlock state="error" icon="image" text="照片没能加载出来" hint="网络或服务暂时不可用" />
 */
import AppIcon from '@/components/common/AppIcon.vue'

withDefaults(
  defineProps<{
    /** 三态之一 */
    state: 'loading' | 'empty' | 'error'
    /** 图标名（AppIcon 的 ICONS 里的 key）；留空则不显示图标 */
    icon?: string
    /** 主文案 */
    text?: string
    /** 副文案（补充说明） */
    hint?: string
    /** 图标尺寸 */
    iconSize?: number
  }>(),
  { icon: '', text: '', hint: '', iconSize: 48 }
)
</script>

<template>
  <div class="state-block" :class="[`state-block--${state}`]" role="status" aria-live="polite">
    <!-- 加载态：转圈指示（不用 emoji —— 安卓 WebView 强制反色会把彩色 emoji 变形） -->
    <div v-if="state === 'loading'" class="state-icon state-spinner" aria-hidden="true">
      <span class="spinner"></span>
    </div>
    <!-- 空 / 错：线性 SVG 图标 -->
    <div v-else-if="icon" class="state-icon" aria-hidden="true">
      <AppIcon :name="icon" :size="iconSize" />
    </div>

    <div v-if="text" class="state-text">{{ text }}</div>
    <div v-if="hint" class="state-hint">{{ hint }}</div>

    <!-- 操作槽：错误态常需要「重试」，空态常需要「去添加」 -->
    <div v-if="$slots.action" class="state-action">
      <slot name="action" />
    </div>
  </div>
</template>

<style scoped>
.state-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: var(--space-10, 40px) var(--space-5, 20px);
  gap: var(--space-2, 8px);
  min-height: 180px;
}

.state-icon {
  color: var(--text-hint, #6b6480);
  opacity: 0.55;
  margin-bottom: var(--space-1, 4px);
}

.state-block--error .state-icon {
  color: var(--error-ink, #b32d2d);
  opacity: 0.75;
}

.state-text {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-secondary, #5c5275);
  line-height: 1.5;
}

.state-block--error .state-text {
  color: var(--error-ink, #b32d2d);
}

.state-hint {
  font-size: 12px;
  color: var(--text-hint, #6b6480);
  line-height: 1.6;
  max-width: 320px;
  /* 长英文词组（HEIC/HEIF 等）不允许撑破窄屏 —— 从 AlbumView 搬来 */
  padding: 0 12px;
  overflow-wrap: anywhere;
}

.state-action {
  margin-top: var(--space-3, 12px);
  display: flex;
  gap: var(--space-2, 8px);
}

/* 加载转圈：纯 CSS，不引依赖 */
.spinner {
  display: block;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2.5px solid var(--border-color, #efe7ef);
  border-top-color: var(--primary-color, #c44680);
  animation: state-spin 0.8s linear infinite;
}

@keyframes state-spin {
  to { transform: rotate(360deg); }
}

/* 动效偏好：转圈也别转 */
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
    border-top-color: var(--border-color-strong, #e1d5e3);
  }
}
</style>
