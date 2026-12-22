<template>
  <!--
    管理记录项（选择显示哪些记录项）。
    隐藏后：记录页列表 / 「＋」快捷菜单 / 添加记录弹窗 / 今日预览 / 统计面板 都不再显示；
    已记录的数据不删，重新打开开关就回来。
    记录项涨到 42 个后平铺一长列不好找 ⇒ 按 recordTypeGroups 分组
    （基础体征 / 产检·B超 / 化验指标 / 日常记录），每组可「全显示 / 全隐藏」。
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
        <section v-for="g in groups" :key="g.key" class="rv-group">
          <div class="rv-group-head">
            <span class="rv-group-title">{{ g.label }}</span>
            <span class="rv-group-count">{{ groupVisibleCount(g) }} / {{ g.cats.length }}</span>
            <button
              type="button"
              class="rv-group-toggle"
              :aria-label="`${groupAllVisible(g) ? '隐藏' : '显示'}${g.label}全部`"
              @click="toggleGroup(g)"
            >{{ groupAllVisible(g) ? '全隐藏' : '全显示' }}</button>
          </div>
          <div class="rv-group-grid">
            <div v-for="cat in g.cats" :key="cat.type" class="rv-row">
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
        </section>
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
import { computed } from 'vue'
import { NModal, NSwitch, NButton } from 'naive-ui'
import AppIcon from '@/components/common/AppIcon.vue'
import { allCategories, recordTypeGroups, type CategoryDef } from '@/utils/record-types'
import {
  isRecordTypeVisible,
  setRecordTypeVisible,
  setRecordTypesVisible,
  showAllRecordTypes,
  visibleRecordTypeCount,
  totalRecordTypeCount,
  hiddenRecordTypeCount,
} from '@/utils/record-visibility'

defineProps<{ show: boolean }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

interface DialogGroup {
  key: string
  label: string
  cats: CategoryDef[]
}

/**
 * 分组展示（组内顺序仍按 allCategories 的全局顺序；分组表只决定「分到哪一组」）。
 * 兜底：万一将来新增的类型忘了登记进 recordTypeGroups，落到「其他」组里 ——
 * 绝不少掉一个开关（verify_record_entrypoints 也会判红提醒补登记）。
 */
const groups = computed<DialogGroup[]>(() => {
  const out: DialogGroup[] = recordTypeGroups
    .map((g) => ({ key: g.key, label: g.label, cats: allCategories.filter((c) => g.types.includes(c.type)) }))
    .filter((g) => g.cats.length > 0)
  const grouped = new Set(recordTypeGroups.flatMap((g) => g.types))
  const rest = allCategories.filter((c) => !grouped.has(c.type))
  if (rest.length > 0) out.push({ key: '__other', label: '其他', cats: rest })
  return out
})

function onToggle(type: string, visible: boolean): void {
  setRecordTypeVisible(type, visible)
}

function onShowAll(): void {
  showAllRecordTypes()
}

function groupVisibleCount(g: DialogGroup): number {
  return g.cats.filter((c) => isRecordTypeVisible(c.type)).length
}

function groupAllVisible(g: DialogGroup): boolean {
  return g.cats.every((c) => isRecordTypeVisible(c.type))
}

/** 组内一键全隐藏 / 全显示（只要组里还有显示着的项 → 全隐藏；已经全隐藏 → 全显示） */
function toggleGroup(g: DialogGroup): void {
  setRecordTypesVisible(g.cats.map((c) => c.type), !groupAllVisible(g))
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
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: min(55vh, 430px);
  overflow-y: auto;
  padding-right: 2px;
}
.rv-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 4px;
}
.rv-group-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-secondary, #64748b);
  letter-spacing: 0.02em;
}
.rv-group-count {
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
}
.rv-group-toggle {
  margin-left: auto;
  border: none;
  background: transparent;
  padding: 2px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
}
.rv-group-toggle:hover {
  text-decoration: underline;
}
.rv-group-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px 12px;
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
  .rv-group-grid {
    grid-template-columns: 1fr;
  }
}
</style>