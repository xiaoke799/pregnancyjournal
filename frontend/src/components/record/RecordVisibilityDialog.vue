<template>
  <!--
    管理记录项（选择显示哪些记录项 + 自定义记录条目的新增 / 编辑 / 删除）。
    隐藏后：记录页列表 / 「＋」快捷菜单 / 添加记录弹窗 / 今日预览 / 统计面板 都不再显示；
    已记录的数据不删，重新打开开关就回来。
    记录项涨到 42 个后平铺一长列不好找 ⇒ 按 recordTypeGroups 分组
    （基础体征 / 产检·B超 / 化验指标 / 日常记录），每组可「全显示 / 全隐藏」。
    顶部「自定义记录项」：用户自己加的项目（不在分组里；同样有显示开关 —— 隐藏只是不显示，
    数据不删；改掉 / 删掉则是改定义本身）。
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
        只显示你关心的记录项（自定义的也在内）。关闭后它不会出现在记录列表、添加入口和统计里；<b>已记录的数据不会删除</b>，随时可以重新打开。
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

      <!-- 自定义记录项：自己加的记录条目（名称 / 数值·文本·选项 / 单位 / 选项 / 图标） -->
      <section class="rv-custom">
        <div class="rv-group-head">
          <span class="rv-group-title">自定义记录项</span>
          <span class="rv-group-count">{{ customRecordTypes.length }} / {{ CUSTOM_RECORD_MAX }}</span>
          <button
            type="button"
            class="rv-group-toggle"
            :disabled="customRecordTypes.length >= CUSTOM_RECORD_MAX"
            @click="beginCreate"
          >＋ 新建</button>
        </div>

        <!-- 新建 / 编辑表单 -->
        <div v-if="formOpen" class="rv-cf">
          <div class="rv-cf-line">
            <input
              v-model="draft.name"
              class="rv-cf-input"
              type="text"
              :maxlength="CUSTOM_RECORD_NAME_MAX"
              placeholder="名称（如：胎教故事）"
              aria-label="记录项名称"
            />
            <input
              v-if="draft.kind === 'number'"
              v-model="draft.unit"
              class="rv-cf-input rv-cf-unit"
              type="text"
              :maxlength="CUSTOM_RECORD_UNIT_MAX"
              placeholder="单位（可选）"
              aria-label="单位"
            />
          </div>
          <div class="rv-cf-kinds" role="group" aria-label="记录项类型">
            <button
              v-for="k in CUSTOM_KIND_OPTIONS"
              :key="k.value"
              type="button"
              class="rv-cf-kind"
              :class="{ active: draft.kind === k.value }"
              :disabled="editingId !== '' && draft.kind !== k.value"
              :aria-pressed="draft.kind === k.value"
              @click="draft.kind = k.value"
            >{{ k.label }}</button>
          </div>
          <div v-if="draft.kind === 'option'" class="rv-cf-line">
            <input
              v-model="draft.optionsText"
              class="rv-cf-input"
              type="text"
              placeholder="选项用逗号分隔，如：好,一般,差"
              aria-label="选项"
            />
          </div>
          <div class="rv-cf-hint" v-if="draft.kind === 'number'">数值型可填单位（如 kg、ml、分），不填也可以</div>
          <div class="rv-cf-hint" v-else-if="draft.kind === 'option'">至少 1 个、最多 {{ CUSTOM_RECORD_OPTION_MAX }} 个选项，用逗号 / 顿号分隔；类型创建后不能修改</div>
          <div class="rv-cf-hint" v-else>文本型适合记一句话，例如「胎教故事」「今天学到的」</div>
          <div class="rv-cf-icons">
            <button
              v-for="ic in CUSTOM_ICON_CHOICES"
              :key="ic"
              type="button"
              class="rv-cf-icon"
              :class="{ active: draft.icon === ic }"
              :aria-label="`图标 ${ic}`"
              @click="draft.icon = ic"
            >{{ ic }}</button>
          </div>
          <div v-if="formError" class="rv-cf-error">{{ formError }}</div>
          <div class="rv-cf-actions">
            <button type="button" class="rv-cf-btn" @click="cancelEdit">取消</button>
            <button type="button" class="rv-cf-btn primary" :disabled="savingCustom" @click="submitEdit">
              {{ savingCustom ? '保存中…' : (editingId !== '' ? '保存修改' : '保存') }}
            </button>
          </div>
        </div>

        <!-- 已建好的自定义记录项 -->
        <div v-if="customRecordTypes.length > 0" class="rv-custom-list">
          <div v-for="t in customRecordTypes" :key="t.id" class="rv-custom-row">
            <span class="rv-icon" :style="{ background: t.color + '15', color: t.color }">
              <AppIcon :name="t.icon" :size="18" />
            </span>
            <span class="rv-custom-name" :title="t.name">{{ t.name }}</span>
            <span class="rv-custom-meta">{{ customKindLabel(t.kind) }}{{ t.kind === 'number' && t.unit ? ' · ' + t.unit : '' }}</span>
            <n-switch
              :value="isRecordTypeVisible(t.id)"
              size="small"
              :aria-label="`显示${t.name}`"
              @update:value="(v: boolean) => onToggle(t.id, v)"
            />
            <button type="button" class="rv-custom-act" @click="beginEdit(t)">编辑</button>
            <button type="button" class="rv-custom-act danger" @click="askRemove(t)">删除</button>
          </div>
        </div>
        <div v-else-if="!formOpen" class="rv-custom-empty">
          还没有自定义记录项，点右上角「＋ 新建」加一项自己关心的（比如「胎教故事」「宫颈粘液」「喝水打卡」）。
        </div>

        <!-- 删除确认 -->
        <div v-if="removing" class="rv-cf-confirm">
          <span>删除「{{ removing.name }}」？已记过的历史数据会保留，但不再显示。只是暂时不想看到的话，关掉这一行的显示开关就行，不用删。</span>
          <div class="rv-cf-actions">
            <button type="button" class="rv-cf-btn" @click="removing = null">取消</button>
            <button type="button" class="rv-cf-btn danger" :disabled="savingCustom" @click="confirmRemove">删除</button>
          </div>
        </div>
      </section>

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
import { computed, ref, watch } from 'vue'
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
import {
  customRecordTypes,
  loadCustomRecordTypes,
  createCustomRecordType,
  updateCustomRecordType,
  deleteCustomRecordType,
  customKindLabel,
  CUSTOM_ICON_CHOICES,
  CUSTOM_KIND_OPTIONS,
  CUSTOM_RECORD_MAX,
  CUSTOM_RECORD_NAME_MAX,
  CUSTOM_RECORD_UNIT_MAX,
  CUSTOM_RECORD_OPTION_MAX,
  CUSTOM_RECORD_OPTION_LEN_MAX,
  type CustomRecordType,
  type CustomRecordKind,
} from '@/utils/custom-record'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

// 打开弹窗时强制刷新一次自定义记录项定义：别的设备可能刚加过 / 改过，恢复备份后也要跟上
watch(
  () => props.show,
  (v) => {
    if (v) loadCustomRecordTypes(true)
  }
)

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

// ===== 自定义记录项：新增 / 编辑 / 删除 =====
const formOpen = ref(false)
/** 空串 = 新建；否则是正在编辑的记录项 id */
const editingId = ref('')
const draft = ref<{ name: string; kind: CustomRecordKind; unit: string; optionsText: string; icon: string }>({
  name: '',
  kind: 'text',
  unit: '',
  optionsText: '',
  icon: CUSTOM_ICON_CHOICES[0],
})
const formError = ref('')
const savingCustom = ref(false)
const removing = ref<CustomRecordType | null>(null)

function beginCreate(): void {
  if (customRecordTypes.value.length >= CUSTOM_RECORD_MAX) {
    formError.value = `最多只能建 ${CUSTOM_RECORD_MAX} 个自定义记录项`
    return
  }
  editingId.value = ''
  draft.value = { name: '', kind: 'text', unit: '', optionsText: '', icon: CUSTOM_ICON_CHOICES[0] }
  formError.value = ''
  removing.value = null
  formOpen.value = true
}

function beginEdit(t: CustomRecordType): void {
  editingId.value = t.id
  draft.value = {
    name: t.name,
    kind: t.kind,
    unit: t.unit || '',
    optionsText: (t.options || []).join('，'),
    icon: t.icon || CUSTOM_ICON_CHOICES[0],
  }
  formError.value = ''
  removing.value = null
  formOpen.value = true
}

function cancelEdit(): void {
  formOpen.value = false
  editingId.value = ''
  formError.value = ''
}

/** 选项文本 → 去重后的选项数组（逗号 / 中文逗号 / 顿号 / 换行都认） */
function parseOptions(text: string): string[] {
  const out: string[] = []
  for (const raw of String(text || '').split(/[,，、\n]/)) {
    const o = raw.trim()
    if (o && !out.includes(o)) out.push(o)
  }
  return out
}

async function submitEdit(): Promise<void> {
  formError.value = ''
  const name = draft.value.name.trim()
  if (!name) { formError.value = '请填写名称'; return }
  if (name.length > CUSTOM_RECORD_NAME_MAX) { formError.value = `名称最多 ${CUSTOM_RECORD_NAME_MAX} 个字`; return }
  // 不许和内置的 42 个记录项重名：否则记录列表 / 统计里会出现两个同名项，分不清谁是谁
  const builtin = allCategories.find((c) => c.label === name)
  if (builtin) { formError.value = `「${name}」已经是内置记录项的名字了，换一个吧`; return }
  // 也不许和其它自定义项重名（后端同样会拦；这里先给即时反馈）
  if (customRecordTypes.value.some((t) => t.id !== editingId.value && t.name === name)) {
    formError.value = `已经有同名的自定义记录项「${name}」了`
    return
  }
  const kind = draft.value.kind
  const unit = kind === 'number' ? draft.value.unit.trim() : ''
  if (unit.length > CUSTOM_RECORD_UNIT_MAX) { formError.value = `单位最多 ${CUSTOM_RECORD_UNIT_MAX} 个字`; return }
  let options: string[] = []
  if (kind === 'option') {
    options = parseOptions(draft.value.optionsText)
    if (options.length === 0) { formError.value = '「选项」类型至少要填 1 个选项（用逗号分隔）'; return }
    if (options.length > CUSTOM_RECORD_OPTION_MAX) { formError.value = `选项最多 ${CUSTOM_RECORD_OPTION_MAX} 个`; return }
    if (options.some((o) => o.length > CUSTOM_RECORD_OPTION_LEN_MAX)) {
      formError.value = `单个选项最多 ${CUSTOM_RECORD_OPTION_LEN_MAX} 个字`
      return
    }
  }
  const payload = { name, kind, unit, options, icon: draft.value.icon || CUSTOM_ICON_CHOICES[0] }
  savingCustom.value = true
  const r = editingId.value !== ''
    ? await updateCustomRecordType(editingId.value, payload)
    : await createCustomRecordType(payload)
  savingCustom.value = false
  if (!r.ok) { formError.value = r.message || '保存失败'; return }
  formOpen.value = false
  editingId.value = ''
}

function askRemove(t: CustomRecordType): void {
  removing.value = t
  formOpen.value = false
  editingId.value = ''
  formError.value = ''
}

async function confirmRemove(): Promise<void> {
  const t = removing.value
  if (!t) return
  savingCustom.value = true
  const r = await deleteCustomRecordType(t.id)
  savingCustom.value = false
  if (!r.ok) { formError.value = r.message || '删除失败'; return }
  removing.value = null
}
</script>

<style scoped>
.rv-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 70vh;
  overflow-y: auto;
  padding-right: 2px;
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
.rv-group-toggle:disabled {
  color: var(--text-hint, #94a3b8);
  cursor: default;
  text-decoration: none;
  opacity: 0.6;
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
/* ===== 自定义记录项 ===== */
.rv-custom {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 0 10px;
  border-bottom: 1px dashed var(--border-color, #e2e8f0);
}
.rv-custom-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rv-custom-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px;
  border-radius: 8px;
  min-width: 0;
}
.rv-custom-row:hover {
  background: var(--bg-hover, rgba(148, 163, 184, 0.1));
}
.rv-custom-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-color, #1e293b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rv-custom-meta {
  flex: none;
  font-size: 11px;
  color: var(--text-hint, #94a3b8);
  max-width: 90px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rv-custom-act {
  flex: none;
  border: none;
  background: transparent;
  padding: 2px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
}
.rv-custom-act.danger {
  color: #ef4444;
}
.rv-custom-empty {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-hint, #94a3b8);
  padding: 2px 4px;
}
.rv-cf {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 10px;
  background: var(--bg-color-2, #f8fafc);
  border: 1px solid var(--border-color-soft, #e2e8f0);
}
.rv-cf-line {
  display: flex;
  gap: 8px;
  min-width: 0;
}
.rv-cf-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-card, #fff);
  color: var(--text-color, #1e293b);
  font-size: 13px;
  outline: none;
}
.rv-cf-input:focus {
  border-color: var(--primary-color, #c44680);
}
.rv-cf-unit {
  flex: none;
  width: 96px;
}
.rv-cf-kinds {
  display: flex;
  gap: 6px;
}
.rv-cf-kind {
  flex: 1;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-card, #fff);
  color: var(--text-secondary, #64748b);
  font-size: 12px;
  cursor: pointer;
}
.rv-cf-kind.active {
  border-color: var(--primary-color, #c44680);
  color: var(--primary-color, #c44680);
  background: rgba(196, 70, 128, 0.08);
  font-weight: 600;
}
.rv-cf-kind:disabled {
  opacity: 0.45;
  cursor: default;
}
.rv-cf-hint {
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-hint, #94a3b8);
}
.rv-cf-icons {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.rv-cf-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.rv-cf-icon:hover {
  background: var(--bg-hover, rgba(148, 163, 184, 0.14));
}
.rv-cf-icon.active {
  border-color: var(--primary-color, #c44680);
  background: rgba(196, 70, 128, 0.1);
}
.rv-cf-error {
  font-size: 12px;
  color: #ef4444;
}
.rv-cf-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.rv-cf-btn {
  height: 30px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-card, #fff);
  color: var(--text-color, #1e293b);
  font-size: 12px;
  cursor: pointer;
}
.rv-cf-btn.primary {
  border-color: var(--primary-color, #c44680);
  background: var(--primary-color, #c44680);
  color: #fff;
  font-weight: 600;
}
.rv-cf-btn.danger {
  border-color: #ef4444;
  background: #ef4444;
  color: #fff;
  font-weight: 600;
}
.rv-cf-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.rv-cf-confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.06);
  border: 1px solid rgba(239, 68, 68, 0.25);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-color, #1e293b);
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