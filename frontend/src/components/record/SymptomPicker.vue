<template>
  <div class="symptom-picker">
    <div class="symptom-tag-grid" role="group" aria-label="症状选项（可多选）">
      <span
        v-for="s in displayOptions"
        :key="s"
        class="symptom-chip"
        :class="{ selected: isSelected(s), custom: isCustomSymptom(s), legacy: isLegacy(s) }"
        :title="isLegacy(s) ? '这是之前记录过的自定义症状（已从可选列表移除），仍会保留' : undefined"
      >
        <span
          class="symptom-chip-label"
          role="button"
          tabindex="0"
          :aria-pressed="isSelected(s)"
          @click="toggle(s)"
          @keydown.enter.prevent="toggle(s)"
          @keydown.space.prevent="toggle(s)"
        >{{ s }}</span>
        <button
          v-if="isCustomSymptom(s)"
          type="button"
          class="symptom-chip-x"
          :disabled="adding || removing"
          :aria-label="`删除自定义症状 ${s}`"
          title="删除自定义症状"
          @click.stop="askRemove(s)"
        >×</button>
      </span>
    </div>

    <div v-if="customSymptomsError" class="symptom-load-error" role="alert">
      <span>自定义症状读取失败：{{ customSymptomsError }}</span>
      <button
        type="button"
        class="symptom-link-btn"
        :disabled="customSymptomsLoading"
        @click="loadCustomSymptoms(true)"
      >{{ customSymptomsLoading ? '重试中…' : '重试' }}</button>
    </div>

    <form class="symptom-add" @submit.prevent="onAdd">
      <input
        v-model="draft"
        class="symptom-add-input"
        type="text"
        :maxlength="CUSTOM_SYMPTOM_LEN_MAX"
        placeholder="没有想选的？自己加一个，如：孕吐"
        aria-label="自定义症状名称"
        autocomplete="off"
        :disabled="adding"
      />
      <button type="submit" class="symptom-add-btn" :disabled="adding || !draft.trim()">
        {{ adding ? '添加中…' : '添加' }}
      </button>
    </form>

    <div v-if="errorText" class="symptom-add-error" role="alert">{{ errorText }}</div>

    <div v-if="pendingRemove" class="symptom-confirm" role="group" aria-label="确认删除自定义症状">
      <span>删除自定义症状「{{ pendingRemove }}」？已记过的历史数据会保留，只是不再出现在可选列表里。</span>
      <div class="symptom-confirm-actions">
        <button type="button" class="symptom-confirm-btn" :disabled="removing" @click="cancelRemove">取消</button>
        <button type="button" class="symptom-confirm-btn danger" :disabled="removing" @click="confirmRemove">
          {{ removing ? '删除中…' : '删除' }}
        </button>
      </div>
    </div>
    <div v-else class="symptom-add-hint">自定义症状存在 NAS 上，换设备也能看到；点标签右侧 × 可删除，已记录的历史数据不会丢。</div>
  </div>
</template>

<script setup lang="ts">
/**
 * 症状多选选择器（记录页快捷症状弹窗 + 添加/编辑记录大弹窗共用）。
 *
 * 内置标签来自 utils/format.ts 的 SYMPTOM_OPTIONS，自定义标签来自 utils/custom-symptom.ts；
 * 合并、去重、新增、删除都走同一个真源，避免两处弹窗各抄一份清单再漂移。
 * 已选中但已从可选列表移除的旧值会原样补回展示（legacy），编辑旧记录时不会静默丢失。
 */
import { computed, onMounted, ref } from 'vue'
import {
  allSymptomOptions,
  loadCustomSymptoms,
  addCustomSymptom,
  removeCustomSymptom,
  isCustomSymptom,
  customSymptomsError,
  customSymptomsLoading,
  CUSTOM_SYMPTOM_LEN_MAX,
} from '@/utils/custom-symptom'

const props = defineProps<{ modelValue: string[] }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string[]): void }>()

const draft = ref('')
const adding = ref(false)
const errorText = ref('')
const pendingRemove = ref('')
const removing = ref(false)

const selected = computed<string[]>(() => (Array.isArray(props.modelValue) ? props.modelValue : []))

const displayOptions = computed<string[]>(() => {
  const out = [...allSymptomOptions.value]
  for (const raw of selected.value) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    if (name && !out.includes(name)) out.push(name)
  }
  return out
})

function isSelected(s: string): boolean {
  return selected.value.includes(s)
}

function isLegacy(s: string): boolean {
  return !allSymptomOptions.value.includes(s)
}

function toggle(s: string): void {
  const next = [...selected.value]
  const idx = next.indexOf(s)
  if (idx >= 0) next.splice(idx, 1)
  else next.push(s)
  emit('update:modelValue', next)
}

async function onAdd(): Promise<void> {
  if (adding.value) return
  errorText.value = ''
  const raw = draft.value
  if (!raw.trim()) {
    errorText.value = '请先填写症状名称'
    return
  }
  adding.value = true
  try {
    const r = await addCustomSymptom(raw)
    if (!r.ok) {
      errorText.value = r.message || '添加失败'
      return
    }
    const added = r.name || raw.trim()
    draft.value = ''
    pendingRemove.value = ''
    const next = [...selected.value]
    if (!next.includes(added)) next.push(added)
    emit('update:modelValue', next)
  } finally {
    adding.value = false
  }
}

function askRemove(s: string): void {
  if (adding.value || removing.value) return
  errorText.value = ''
  pendingRemove.value = s
}

function cancelRemove(): void {
  if (removing.value) return
  pendingRemove.value = ''
  errorText.value = ''
}

async function confirmRemove(): Promise<void> {
  if (removing.value || !pendingRemove.value) return
  errorText.value = ''
  removing.value = true
  try {
    const r = await removeCustomSymptom(pendingRemove.value)
    if (!r.ok) {
      errorText.value = r.message || '删除失败'
      return
    }
    // 已选中的旧值不强制取消：若它在当前记录里已被选中，保留在已选值里（legacy 标签展示），
    // 避免用户在编辑旧记录时只是删了个可选标签、却把当天已记的症状静默抹掉。
    pendingRemove.value = ''
  } finally {
    removing.value = false
  }
}

onMounted(() => {
  // 打开选择器时强制刷新：另一台设备可能刚加过 / 删过自定义症状
  loadCustomSymptoms(true)
})
</script>

<style scoped>
.symptom-picker {
  display: flex;
  flex-direction: column;
}

.symptom-tag-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.symptom-chip {
  display: inline-flex;
  align-items: center;
  padding: 5px 13px;
  border: 1px solid var(--border-color);
  border-radius: 16px;
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 13px;
  line-height: 1.4;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
  user-select: none;
}

.symptom-chip.custom {
  border-style: dashed;
  padding-right: 7px;
}

.symptom-chip.legacy:not(.selected) {
  border-style: dotted;
  color: var(--text-secondary);
}

.symptom-chip:hover {
  border-color: var(--primary-color);
}

.symptom-chip.selected {
  background: var(--primary-color);
  color: var(--text-inverse);
  border-color: var(--primary-color);
  border-style: solid;
}

.symptom-chip-label {
  cursor: pointer;
  padding: 2px 0;
  border-radius: 4px;
}

.symptom-chip-label:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.symptom-chip-x {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 20px;
  height: 20px;
  min-height: 0;
  padding: 0;
  margin: 0 -3px 0 3px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  opacity: 0.65;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.symptom-chip-x:hover {
  opacity: 1;
  background: var(--bg-tint-danger);
  color: var(--error-ink);
}

.symptom-chip.selected .symptom-chip-x:hover {
  background: rgba(255, 255, 255, 0.25);
  color: var(--text-inverse);
}

.symptom-chip-x:disabled {
  opacity: 0.4;
  cursor: default;
}

.symptom-chip-x:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
  opacity: 1;
}

.symptom-add {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.symptom-add-input {
  flex: 1 1 150px;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 13px;
  outline: none;
}

.symptom-add-input:focus {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 2px var(--primary-50);
}

.symptom-add-input:disabled {
  opacity: 0.6;
}

.symptom-add-btn {
  flex: 0 0 auto;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--primary-color);
  border-radius: 10px;
  background: var(--primary-color);
  color: var(--text-inverse);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.symptom-add-btn:hover:not(:disabled) {
  background: var(--primary-color-hover);
  border-color: var(--primary-color-hover);
}

.symptom-add-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.symptom-add-btn:focus-visible,
.symptom-link-btn:focus-visible,
.symptom-confirm-btn:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.symptom-add-hint {
  margin-top: 7px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.symptom-add-error,
.symptom-load-error {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--error-ink);
}

.symptom-load-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.symptom-link-btn {
  min-height: 0;
  padding: 0 4px;
  border: none;
  background: transparent;
  color: var(--primary-color);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
}

.symptom-link-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.symptom-confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--error-ink);
  border-radius: 10px;
  background: var(--bg-tint-danger);
  color: var(--text-color);
  font-size: 12px;
  line-height: 1.6;
}

.symptom-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.symptom-confirm-btn {
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid var(--border-color-strong);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 13px;
  cursor: pointer;
}

.symptom-confirm-btn.danger {
  border-color: var(--error-ink);
  background: var(--error-ink);
  color: var(--text-inverse);
  font-weight: 600;
}

.symptom-confirm-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

@media (max-width: 768px) {
  .symptom-add-input,
  .symptom-add-btn {
    min-height: 40px;
  }
  .symptom-add-input {
    height: 40px;
  }
  .symptom-confirm-btn {
    min-height: 40px;
  }
}
</style>