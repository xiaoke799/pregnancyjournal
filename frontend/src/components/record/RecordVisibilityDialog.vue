<template>
  <!--
    管理记录项（选择显示哪些记录项）。
    隐藏后：记录页列表 / 「＋」快捷菜单 / 添加记录弹窗 / 今日预览 / 统计面板 都不再显示；
    已记录的数据不删，重新打开开关就回来。
  -->
  <n-modal
    :show="show"
    preset="card"
    title="管理记录项"
    style="max-width: 460px; width: 94vw;"
    :mask-closable="true"
    @update:show="emit('update:show', $event)"
  >
    <div class="rv-dialog">
      <div class="rv-tip">
        只显示你关心的记录项。关闭后它不会出现在记录列表、添加入口和统计里；<b>已记录的数据不会删除</b>，随时可以重新打开。
      </div>
      <div class="rv-toolbar">
        <span class="rv-count">已显示 {{ visibleRecordTypeCount }} / {{ totalRecordTypeCount }} 项</span>
        <button
          type="button"
          class="rv-reset"
          :disabled="hiddenRecordTypeCount === 0"
          @click="onShowAll"
        >全部显示</button>
      </div>
      <div class="rv-list">
        <div v-for="cat in allCategories" :key="cat.type" class="rv-row">
          <span class="rv-icon" :style="{ background: cat.color + '15', color: cat.color }">
            <AppIcon :name="cat.icon" :size="18" />
          </span>
          <span class="rv-label">{{ cat.label }}</span>
          <n-switch
            :value="isRecordTypeVisible(cat.type)"
            size="small"
            :aria-label="`显示${cat.label}`"
            @update:value="(v: boolean) => onToggle(cat.type, v)"
          />
        </div>
      </div>
    </div>
    <template #footer>
      <div class="rv-footer">
        <n-button size="small" type="primary" @click="emit('update:show', false)">完成</n-button>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
// 具名导入：本项目没有全局注册 naive-ui（见 verify_naive_vmodel）
import { NModal, NSwitch, NButton } from 'naive-ui'
import AppIcon from '@/components/common/AppIcon.vue'
import { allCategories } from '@/utils/record-types'
import {
  isRecordTypeVisible,
  setRecordTypeVisible,
  showAllRecordTypes,
  visibleRecordTypeCount,
  totalRecordTypeCount,
  hiddenRecordTypeCount,
} from '@/utils/record-visibility'

defineProps<{ show: boolean }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

function onToggle(type: string, visible: boolean): void {
  setRecordTypeVisible(type, visible)
}

function onShowAll(): void {
  showAllRecordTypes()
}
</script>

<style scoped>
.rv-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rv-tip {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary, #64748b);
}
.rv-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rv-count {
  font-size: 12px;
  color: var(--text-hint, #94a3b8);
}
.rv-reset {
  border: none;
  background: transparent;
  padding: 2px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
}
.rv-reset:disabled {
  color: var(--text-hint, #94a3b8);
  cursor: default;
  opacity: 0.6;
}
.rv-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 12px;
  max-height: min(55vh, 420px);
  overflow-y: auto;
  padding-right: 2px;
}
.rv-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  border-radius: 8px;
  min-width: 0;
}
.rv-row:hover {
  background: var(--bg-hover, rgba(148, 163, 184, 0.1));
}
.rv-icon {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
}
.rv-label {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-color, #1e293b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rv-footer {
  display: flex;
  justify-content: flex-end;
}
@media (max-width: 480px) {
  .rv-list {
    grid-template-columns: 1fr;
  }
}
</style>