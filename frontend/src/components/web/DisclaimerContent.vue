<template>
  <div class="disclaimer-content" data-testid="disclaimer-content">
    <p v-if="doc.version" class="disclaimer-version">版本：{{ doc.version }}</p>
    <section v-for="(sec, idx) in doc.sections" :key="idx" class="disclaimer-section">
      <h3>{{ sec.title }}</h3>
      <p v-for="(p, pi) in sec.paragraphs" :key="pi">{{ p }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { DisclaimerDoc } from '@/utils/web-disclaimer'

defineProps<{ doc: DisclaimerDoc }>()
</script>

<style scoped>
.disclaimer-content { color: var(--text-color); line-height: 1.75; font-size: 14px; }
.disclaimer-version { margin: 0 0 12px; font-size: 12px; color: var(--text-hint); }
.disclaimer-section { margin-bottom: 16px; }
.disclaimer-section h3 { margin: 0 0 6px; font-size: 14px; font-weight: 700; color: var(--text-color); }
.disclaimer-section p { margin: 0 0 8px; color: var(--text-secondary); }
</style>