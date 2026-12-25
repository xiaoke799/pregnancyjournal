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
    title="添加记录项"
    style="max-width: 460px; width: 94vw;"
    :mask-closable="!savingCustom && !formOpen && !removing"
    :close-on-esc="!savingCustom && !formOpen && !removing"
    :closable="!formOpen && !removing"
    @update:show="onModalShow"
  >
    <div class="rv-dialog">
      <div class="rv-tip">
        用不上这么多记录项？在这里<b>想加哪个就打开哪个</b>：打开开关＝加到记录列表、「＋」快捷菜单和统计里；关掉＝不再显示（自定义的也在内）。<b>已记录的数据不会删除</b>，随时可以重新打开。
      </div>
      <div class="rv-toolbar">
        <span class="rv-count" aria-live="polite">已显示 {{ visibleRecordTypeCount }} / {{ totalRecordTypeCount }} 项</span>
        <button
          type="button"
          class="rv-reset"
          :disabled="hiddenRecordTypeCount === 0 || savingCustom"
          @click="onShowAll"
        >全部显示</button>
      </div>

      <!-- 自定义记录项：自己加的记录条目（名称 / 数值·文本·选项 / 单位 / 选项 / 图标） -->
      <section class="rv-custom" aria-labelledby="rv-custom-title">
        <div class="rv-group-head">
          <h3 id="rv-custom-title" class="rv-group-title">自定义记录项</h3>
          <span class="rv-group-count">{{ customRecordTypes.length }} / {{ CUSTOM_RECORD_MAX }}</span>
          <button
            type="button"
            class="rv-group-toggle"
            :disabled="customRecordTypes.length >= CUSTOM_RECORD_MAX || savingCustom"
            @click="beginCreate"
          >＋ 新建</button>
        </div>

        <div v-if="customRecordTypesLoading && !customRecordTypesLoaded" class="rv-custom-state" role="status">
          正在读取自定义记录项…
        </div>
        <div v-if="customRecordTypesError" class="rv-load-error" role="alert">
          <span>{{ customRecordTypesLoaded ? '刷新自定义记录项失败：' : '读取自定义记录项失败：' }}{{ customRecordTypesError }}</span>
          <button
            type="button"
            class="rv-retry"
            :disabled="customRecordTypesLoading"
            @click="loadCustomRecordTypes(true)"
          >{{ customRecordTypesLoading ? '重试中…' : '重试' }}</button>
        </div>

        <!-- 新建 / 编辑表单：用 form 包住，回车提交；保存期间禁用输入并防止重复提交 -->
        <form
          v-if="formOpen"
          class="rv-cf"
          :aria-busy="savingCustom"
          @submit.prevent="submitEdit"
        >
          <div class="rv-cf-line">
            <input
              ref="nameInput"
              v-model="draft.name"
              class="rv-cf-input"
              type="text"
              :maxlength="CUSTOM_RECORD_NAME_MAX"
              placeholder="名称（如：胎教故事）"
              aria-label="记录项名称"
              autocomplete="off"
              :disabled="savingCustom"
              :aria-invalid="formError ? 'true' : undefined"
              :aria-describedby="formError ? 'rv-form-hint rv-form-error' : 'rv-form-hint'"
            />
            <input
              v-if="draft.kind === 'number'"
              v-model="draft.unit"
              class="rv-cf-input rv-cf-unit"
              type="text"
              :maxlength="CUSTOM_RECORD_UNIT_MAX"
              placeholder="单位（可选）"
              aria-label="单位"
              autocomplete="off"
              :disabled="savingCustom"
              aria-describedby="rv-form-hint"
            />
          </div>
          <div class="rv-cf-kinds" role="group" aria-label="记录项类型">
            <button
              v-for="k in CUSTOM_KIND_OPTIONS"
              :key="k.value"
              type="button"
              class="rv-cf-kind"
              :class="{ active: draft.kind === k.value }"
              :disabled="savingCustom || (editingId !== '' && draft.kind !== k.value)"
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
              autocomplete="off"
              :disabled="savingCustom"
              aria-describedby="rv-form-hint"
            />
          </div>
          <div v-if="draft.kind === 'number'" id="rv-form-hint" class="rv-cf-hint">数值型可填单位（如 kg、ml、分），不填也可以</div>
          <div v-else-if="draft.kind === 'option'" id="rv-form-hint" class="rv-cf-hint">至少 1 个、最多 {{ CUSTOM_RECORD_OPTION_MAX }} 个选项，用逗号 / 顿号分隔；类型创建后不能修改</div>
          <div v-else id="rv-form-hint" class="rv-cf-hint">文本型适合记一句话，例如「胎教故事」「今天学到的」</div>
          <!-- 错误提示放在图标区之前：手机弹窗里图标区可能超出首屏，放在最底部会被遮住看不清 -->
          <div v-if="formError" id="rv-form-error" class="rv-cf-error" role="alert">{{ formError }}</div>
          <div class="rv-cf-icons" role="group" aria-label="图标选择">
            <button
              v-for="ic in CUSTOM_ICON_CHOICES"
              :key="ic"
              type="button"
              class="rv-cf-icon"
              :class="{ active: draft.icon === ic }"
              :aria-label="`图标 ${ic}`"
              :aria-pressed="draft.icon === ic"
              :disabled="savingCustom"
              @click="draft.icon = ic"
            >{{ ic }}</button>
          </div>
        </form>

        <!-- 已建好的自定义记录项 -->
        <div v-if="customRecordTypes.length > 0" class="rv-custom-list">
          <div v-for="t in customRecordTypes" :key="t.id" class="rv-custom-row">
            <span class="rv-icon" :style="{ background: t.color + '15', color: t.color }" aria-hidden="true">
              <AppIcon :name="t.icon" :size="18" />
            </span>
            <span class="rv-custom-name" :title="t.name">{{ t.name }}</span>
            <span class="rv-custom-meta" :title="customMetaText(t)">{{ customMetaText(t) }}</span>
            <n-switch
              :value="isRecordTypeVisible(t.id)"
              size="small"
              :disabled="savingCustom"
              :aria-label="`显示${t.name}`"
              @update:value="(v: boolean) => onToggle(t.id, v)"
            />
            <button type="button" class="rv-custom-act" :disabled="savingCustom" @click="beginEdit(t)">编辑</button>
            <button type="button" class="rv-custom-act danger" :disabled="savingCustom" @click="askRemove(t)">删除</button>
          </div>
        </div>
        <div v-else-if="!formOpen && !customRecordTypesLoading && !customRecordTypesError" class="rv-custom-empty">
          还没有自定义记录项，点右上角「＋ 新建」加一项自己关心的（比如「胎教故事」「宫颈粘液」「喝水打卡」）。
        </div>

        <!-- 删除确认：独立错误区，删除失败时停留在确认块里并说明原因（不再写进已卸载的 formError） -->
        <div v-if="removing" class="rv-cf-confirm" role="group" aria-label="确认删除自定义记录项">
          <span>删除「{{ removing.name }}」？已记过的历史数据会保留，但不再显示。只是暂时不想看到的话，关掉这一行的显示开关就行，不用删。</span>
          <div v-if="removeError" class="rv-cf-error" role="alert">{{ removeError }}</div>
        </div>
      </section>

      <div class="rv-list">
        <section v-for="g in groups" :key="g.key" class="rv-group" :aria-labelledby="`rv-group-${g.key}`">
          <div class="rv-group-head">
            <h3 :id="`rv-group-${g.key}`" class="rv-group-title">{{ g.label }}</h3>
            <span class="rv-group-count">{{ groupVisibleCount(g) }} / {{ g.cats.length }}</span>
            <button
              type="button"
              class="rv-group-toggle"
              :disabled="savingCustom"
              :aria-label="`${groupAllVisible(g) ? '隐藏' : '显示'}${g.label}全部`"
              @click="toggleGroup(g)"
            >{{ groupAllVisible(g) ? '全隐藏' : '全显示' }}</button>
          </div>
          <div class="rv-group-grid">
            <div v-for="cat in g.cats" :key="cat.type" class="rv-row">
              <span class="rv-icon" :style="{ background: cat.color + '15', color: cat.color }" aria-hidden="true">
                <AppIcon :name="cat.icon" :size="18" />
              </span>
              <span class="rv-label">{{ cat.label }}</span>
              <n-switch
                :value="isRecordTypeVisible(cat.type)"
                size="small"
                :disabled="savingCustom"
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
        <!-- 底部操作区常驻可见（不随弹窗内容滚动）：编辑/删除时直接承接「取消 + 保存/删除」，
             不再让手机用户以为只能点「完成」——以前「完成」会直接关闭弹窗并丢掉未保存的草稿。 -->
        <template v-if="formOpen">
          <button type="button" class="rv-cf-btn" :disabled="savingCustom" @click="cancelEdit">取消</button>
          <button type="button" class="rv-done" :disabled="savingCustom" @click="submitEdit">
            {{ savingCustom ? '保存中…' : (editingId !== '' ? '保存修改' : '保存') }}
          </button>
        </template>
        <template v-else-if="removing">
          <button type="button" class="rv-cf-btn" :disabled="savingCustom" @click="cancelRemove">取消</button>
          <button type="button" class="rv-cf-btn danger" :disabled="savingCustom" @click="confirmRemove">
            {{ savingCustom ? '删除中…' : '删除' }}
          </button>
        </template>
        <button v-else type="button" class="rv-done" :disabled="savingCustom" @click="closeDialog">完成</button>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
// 具名导入：本项目没有全局注册 naive-ui（见 verify_naive_vmodel）
import { computed, nextTick, ref, watch } from 'vue'
import { NModal, NSwitch } from 'naive-ui'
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
  customRecordTypesLoaded,
  customRecordTypesLoading,
  customRecordTypesError,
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

// 打开弹窗时强制刷新一次自定义记录项定义：别的设备可能刚加过 / 改过，恢复备份后也要跟上；
// 关闭时清掉草稿 / 删除确认等临时状态，避免下次打开还弹着上一次的确认框或残留报错
watch(
  () => props.show,
  (v) => {
    if (v) loadCustomRecordTypes(true)
    else resetTransient()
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

// 编辑 / 删除确认期间不允许从右上角、遮罩或 Esc 直接关掉弹窗（否则未保存的草稿会被
// watch(props.show=false) 静默清空）；必须先点底部常驻的「保存」或「取消」。
function onModalShow(v: boolean): void {
  if (!v && (savingCustom.value || formOpen.value || removing.value)) return
  emit('update:show', v)
}

function closeDialog(): void {
  if (savingCustom.value || formOpen.value || removing.value) return
  emit('update:show', false)
}

function onToggle(type: string, visible: boolean): void {
  if (savingCustom.value) return
  setRecordTypeVisible(type, visible)
}

function onShowAll(): void {
  if (savingCustom.value) return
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
  if (savingCustom.value) return
  setRecordTypesVisible(g.cats.map((c) => c.type), !groupAllVisible(g))
}

function customMetaText(t: CustomRecordType): string {
  return `${customKindLabel(t.kind)}${t.kind === 'number' && t.unit ? ' · ' + t.unit : ''}`
}

// ===== 自定义记录项：新增 / 编辑 / 删除 =====
const formOpen = ref(false)
/** 空串 = 新建；否则是正在编辑的记录项 id */
const editingId = ref('')
function blankDraft(): { name: string; kind: CustomRecordKind; unit: string; optionsText: string; icon: string } {
  return { name: '', kind: 'text', unit: '', optionsText: '', icon: CUSTOM_ICON_CHOICES[0] }
}
const draft = ref(blankDraft())
const formError = ref('')
const removeError = ref('')
const savingCustom = ref(false)
const removing = ref<CustomRecordType | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)

function focusName(): void {
  nextTick(() => {
    nameInput.value?.focus()
  })
}

function resetTransient(): void {
  formOpen.value = false
  editingId.value = ''
  draft.value = blankDraft()
  formError.value = ''
  removeError.value = ''
  removing.value = null
}

function beginCreate(): void {
  if (savingCustom.value) return
  if (customRecordTypes.value.length >= CUSTOM_RECORD_MAX) {
    formError.value = `最多只能建 ${CUSTOM_RECORD_MAX} 个自定义记录项`
    return
  }
  editingId.value = ''
  draft.value = blankDraft()
  formError.value = ''
  removeError.value = ''
  removing.value = null
  formOpen.value = true
  focusName()
}

function beginEdit(t: CustomRecordType): void {
  if (savingCustom.value) return
  editingId.value = t.id
  draft.value = {
    name: t.name,
    kind: t.kind,
    unit: t.unit || '',
    optionsText: (t.options || []).join('，'),
    icon: t.icon || CUSTOM_ICON_CHOICES[0],
  }
  formError.value = ''
  removeError.value = ''
  removing.value = null
  formOpen.value = true
  focusName()
}

function cancelEdit(): void {
  if (savingCustom.value) return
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

/** 统一显示校验/保存失败：同时把名称输入框带回视野，避免手机滚动到底部后看不到顶部错误 */
function showFormError(msg: string): void {
  formError.value = msg
  nextTick(() => {
    nameInput.value?.scrollIntoView({ block: 'center' })
    nameInput.value?.focus({ preventScroll: true })
  })
}

async function submitEdit(): Promise<void> {
  if (savingCustom.value) return
  formError.value = ''
  const name = draft.value.name.trim()
  if (!name) { showFormError('请填写名称'); return }
  if (name.length > CUSTOM_RECORD_NAME_MAX) { showFormError(`名称最多 ${CUSTOM_RECORD_NAME_MAX} 个字`); return }
  // 不许和内置的 42 个记录项重名：否则记录列表 / 统计里会出现两个同名项，分不清谁是谁
  const builtin = allCategories.find((c) => c.label === name)
  if (builtin) { showFormError(`「${name}」已经是内置记录项的名字了，换一个吧`); return }
  // 也不许和其它自定义项重名（后端同样会拦；这里先给即时反馈）
  if (customRecordTypes.value.some((t) => t.id !== editingId.value && t.name === name)) {
    showFormError(`已经有同名的自定义记录项「${name}」了`)
    return
  }
  const kind = draft.value.kind
  const unit = kind === 'number' ? draft.value.unit.trim() : ''
  if (unit.length > CUSTOM_RECORD_UNIT_MAX) { showFormError(`单位最多 ${CUSTOM_RECORD_UNIT_MAX} 个字`); return }
  let options: string[] = []
  if (kind === 'option') {
    options = parseOptions(draft.value.optionsText)
    if (options.length === 0) { showFormError('「选项」类型至少要填 1 个选项（用逗号分隔）'); return }
    if (options.length > CUSTOM_RECORD_OPTION_MAX) { showFormError(`选项最多 ${CUSTOM_RECORD_OPTION_MAX} 个`); return }
    if (options.some((o) => o.length > CUSTOM_RECORD_OPTION_LEN_MAX)) {
      showFormError(`单个选项最多 ${CUSTOM_RECORD_OPTION_LEN_MAX} 个字`)
      return
    }
  }
  const payload = { name, kind, unit, options, icon: draft.value.icon || CUSTOM_ICON_CHOICES[0] }
  savingCustom.value = true
  try {
    const r = editingId.value !== ''
      ? await updateCustomRecordType(editingId.value, payload)
      : await createCustomRecordType(payload)
    if (!r.ok) {
      showFormError(r.message || '保存失败')
      return
    }
    formOpen.value = false
    editingId.value = ''
    draft.value = blankDraft()
  } finally {
    savingCustom.value = false
  }
}

function askRemove(t: CustomRecordType): void {
  if (savingCustom.value) return
  removing.value = t
  removeError.value = ''
  formOpen.value = false
  editingId.value = ''
  formError.value = ''
}

function cancelRemove(): void {
  if (savingCustom.value) return
  removing.value = null
  removeError.value = ''
}

async function confirmRemove(): Promise<void> {
  if (savingCustom.value) return
  const t = removing.value
  if (!t) return
  removeError.value = ''
  savingCustom.value = true
  try {
    const r = await deleteCustomRecordType(t.id)
    if (!r.ok) {
      removeError.value = r.message || '删除失败'
      return
    }
    removing.value = null
  } finally {
    savingCustom.value = false
  }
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
  color: var(--text-secondary);
}
.rv-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rv-count {
  font-size: 12px;
  color: var(--text-secondary);
}
.rv-reset {
  min-height: 44px;
  border: none;
  background: transparent;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 600;
  color: var(--primary-color);
  cursor: pointer;
}
.rv-reset:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-reset:disabled {
  color: var(--text-hint);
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
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 4px;
}
.rv-group-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--text-secondary);
  letter-spacing: 0.02em;
}
.rv-group-count {
  font-size: 12px;
  color: var(--text-secondary);
}
.rv-group-toggle {
  margin-left: auto;
  min-height: 44px;
  border: none;
  background: transparent;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 600;
  color: var(--primary-color);
  cursor: pointer;
}
.rv-group-toggle:hover {
  text-decoration: underline;
}
.rv-group-toggle:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-group-toggle:disabled {
  color: var(--text-hint);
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
  min-height: 44px;
  padding: 6px 4px;
  border-radius: 8px;
  min-width: 0;
}
.rv-row:hover {
  background: var(--bg-hover);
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
  color: var(--text-color);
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
  border-bottom: 1px dashed var(--border-color);
}
.rv-custom-state {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  padding: 2px 4px;
}
.rv-load-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--bg-tint-danger);
  color: var(--error-ink);
  font-size: 12px;
  line-height: 1.6;
}
.rv-retry {
  flex: none;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--error-ink);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--error-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.rv-retry:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-custom-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rv-custom-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-height: 44px;
  padding: 4px;
  border-radius: 8px;
  min-width: 0;
}
.rv-custom-row:hover {
  background: var(--bg-hover);
}
.rv-custom-name {
  flex: 1 1 80px;
  min-width: 0;
  font-size: 13px;
  color: var(--text-color);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rv-custom-meta {
  flex: none;
  font-size: 12px;
  color: var(--text-secondary);
  max-width: 120px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rv-custom-act {
  flex: none;
  min-height: 44px;
  border: none;
  background: transparent;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 600;
  color: var(--primary-color);
  cursor: pointer;
}
.rv-custom-act:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-custom-act.danger {
  color: var(--error-ink);
}
.rv-custom-act:disabled {
  opacity: 0.6;
  cursor: default;
}
.rv-custom-empty {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  padding: 2px 4px;
}
.rv-cf {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-color-2);
  border: 1px solid var(--border-color);
}
.rv-cf-line {
  display: flex;
  gap: 8px;
  min-width: 0;
}
.rv-cf-input {
  flex: 1;
  min-width: 0;
  height: 44px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color-strong);
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 14px;
  outline: none;
}
.rv-cf-input:focus-visible,
.rv-cf-input:focus {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 3px var(--focus-ring-color);
}
.rv-cf-input[aria-invalid="true"] {
  border-color: var(--error-ink);
}
.rv-cf-input:disabled {
  opacity: 0.65;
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
  min-height: 44px;
  border-radius: 8px;
  border: 1px solid var(--border-color-strong);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
}
.rv-cf-kind:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-cf-kind.active {
  border-color: var(--primary-color);
  color: var(--primary-color);
  background: var(--tint-active);
  font-weight: 600;
}
.rv-cf-kind:disabled {
  opacity: 0.45;
  cursor: default;
}
.rv-cf-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.rv-cf-icons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rv-cf-icon {
  width: 44px;
  height: 44px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-color);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.rv-cf-icon:hover {
  background: var(--bg-hover);
}
.rv-cf-icon:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-cf-icon.active {
  border-color: var(--primary-color);
  background: var(--tint-active);
}
.rv-cf-icon:disabled {
  opacity: 0.55;
  cursor: default;
}
.rv-cf-error {
  font-size: 12px;
  line-height: 1.5;
  font-weight: 600;
  color: var(--error-ink);
}
.rv-cf-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.rv-cf-btn {
  min-height: 44px;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid var(--border-color-strong);
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 13px;
  cursor: pointer;
}
.rv-cf-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-cf-btn.primary {
  border-color: var(--primary-color);
  background: var(--primary-color);
  color: var(--text-inverse);
  font-weight: 600;
}
.rv-cf-btn.danger {
  border-color: var(--error-ink);
  background: var(--error-ink);
  color: var(--text-inverse);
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
  padding: 10px;
  border-radius: 10px;
  background: var(--bg-tint-danger);
  border: 1px solid var(--error-ink);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-color);
}
.rv-footer {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}
.rv-done {
  min-height: 44px;
  padding: 0 18px;
  border-radius: 8px;
  border: 1px solid var(--primary-color);
  background: var(--primary-color);
  color: var(--text-inverse);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.rv-done:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.rv-done:disabled { opacity: 0.6; cursor: default; }
@media (max-width: 480px) {
  .rv-group-grid {
    grid-template-columns: 1fr;
  }
}
</style>