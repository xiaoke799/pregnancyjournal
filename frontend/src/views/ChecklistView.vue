<template>
  <div class="checklist-view">
    <!-- 加载失败：不能显示成「清单是空的」（清单为空 = 用户以为自己的准备项被清掉了） -->
    <div v-if="loadError" class="checklist-error">
      <span class="checklist-error-text">{{ loadError }}</span>
      <n-button size="tiny" @click="loadChecklists">重试</n-button>
    </div>
    <!-- 顶部进度总览（挂钩必备项） -->
    <div class="progress-overview" :class="{ 'is-done': mandatoryPercent >= 100 }" v-if="checklists.length > 0">
      <div class="overview-stats">
        <div class="stat-num">{{ mandatoryChecked }}/{{ mandatoryTotal }}</div>
        <div class="stat-label">必备已准备</div>
      </div>
      <div class="overview-bar">
        <div class="bar-fill" :style="{ width: mandatoryPercent + '%' }"></div>
      </div>
      <span class="overview-pct">{{ mandatoryPercent }}%</span>
    </div>
    <div class="progress-sub" v-if="checklists.length > 0">
      <span>全部 {{ totalChecked }}/{{ totalItems }} · {{ totalPercent }}%</span>
    </div>

    <!-- 刷新默认清单：重置默认条目会清掉它们的勾选态（后端 init-default 删除 is_custom=0 再重建），
         必须先二次确认；空清单时不显示，避免点了「刷新成功」其实什么都没刷新。 -->
    <div class="refresh-section" v-if="checklists.length > 0">
      <button class="refresh-btn" @click="confirmRefreshDefaults" :disabled="refreshing">
        <span v-if="refreshing">刷新中...</span>
        <span v-else>刷新默认清单（重置默认条目勾选，保留自定义物品）</span>
      </button>
    </div>

    <!-- 各清单卡片 -->
    <div v-for="cl in checklists" :key="cl.id" class="checklist-card" :class="{ 'card-expanded': expandedLists.has(cl.id) }">
      <div
        class="card-header"
        role="button"
        tabindex="0"
        :aria-expanded="expandedLists.has(cl.id)"
        @click="toggleExpand(cl.id)"
        @keydown.enter.prevent="toggleExpand(cl.id)"
        @keydown.space.prevent="toggleExpand(cl.id)"
      >
        <div class="card-title-row">
          <span class="expand-icon" :class="{ 'expanded': expandedLists.has(cl.id) }">▶</span>
          <span class="card-icon"><AppIcon :name="getChecklistIcon(cl.type)" :size="18" /></span>
          <h3 class="card-title">{{ cl.name }}</h3>
          <n-tag size="tiny" type="error" :bordered="false" v-if="clProgress(cl) && clProgress(cl).mandatory_total > 0">{{ clProgress(cl).mandatory_checked }}/{{ clProgress(cl).mandatory_total }}</n-tag>
        </div>
        <!-- 始终可见的快捷操作栏 -->
        <div class="card-quick-actions">
          <button class="quick-add-btn" @click.stop="focusAddItem(cl)" @keydown.stop title="添加自定义物品">+ 添加物品</button>
        </div>
        <div class="card-desc" v-if="getChecklistDesc(cl.type)">{{ getChecklistDesc(cl.type) }}</div>
        <div class="card-progress" v-if="clProgress(cl) && clProgress(cl).total > 0">
          <div class="card-bar-wrap">
            <div class="card-bar-fill" :style="{ width: clProgress(cl).mandatory_percentage + '%' }"></div>
          </div>
          <span class="progress-text">{{ clProgress(cl).mandatory_percentage }}%</span>
        </div>
      </div>

      <!-- 条目列表（按分类分组） -->
      <div class="items-body" v-show="expandedLists.has(cl.id)">
        <!-- 添加物品输入行（置顶显示） -->
        <div class="add-item-row" :class="{ 'active': activeAddChecklistId === cl.id }">
          <input
            v-model="newItemNames[cl.id]"
            placeholder="输入物品名称，回车或点击+添加..."
            class="add-input"
            :class="{ 'active': activeAddChecklistId === cl.id }"
            @keyup.enter="addCustomItem(cl)"
            @focus="activateAddItem(cl)"
          />
          <!-- 新分类用独立哨兵 '__new__'：输入分类名时只改 newItemCustomCat，
               不再在输入时改写 newItemCats（旧写法打一个字就触发 v-if 把输入框换回下拉框）。 -->
          <select v-model="newItemCats[cl.id]" class="add-cat-select" v-if="newItemCats[cl.id] !== '__new__'">
            <option value="">选择分类</option>
            <option v-for="cat in getCategories(cl)" :key="cat" :value="cat">{{ cat }}</option>
            <option value="__new__">新分类</option>
            <option value="_none_">不分类</option>
          </select>
          <input
            v-else
            :value="newItemCustomCat[cl.id] || ''"
            @input="(e: any) => { newItemCustomCat[cl.id] = e.target.value }"
            placeholder="新分类名"
            class="add-cat-input"
            maxlength="20"
            @keyup.enter="addCustomItem(cl)"
          />
          <button v-if="newItemCats[cl.id] === '__new__'" type="button" class="add-cat-cancel" @click="cancelNewCategory(cl)">返回选分类</button>
          <button class="add-btn" aria-label="添加条目" @click="addCustomItem(cl)" :disabled="!newItemNames[cl.id]?.trim() || !!addingCustom[cl.id]">+</button>
        </div>

        <template v-if="Object.keys(visibleGroups(cl.id)).length > 0">
          <div v-for="(group, catName) in visibleGroups(cl.id)" :key="catName" class="item-group">
            <div
              class="group-header"
              role="button"
              tabindex="0"
              :aria-expanded="expandedGroups[cl.id]?.has(catName) || catName === '_none_'"
              @click="toggleGroup(cl.id, catName)"
              @keydown.enter.prevent="toggleGroup(cl.id, catName)"
              @keydown.space.prevent="toggleGroup(cl.id, catName)"
            >
              <span class="expand-icon group-expand" :class="{ 'expanded': expandedGroups[cl.id]?.has(catName) }">▶</span>
              <span class="group-name">{{ catName === '_none_' ? '未分类' : catName }}</span>
              <span class="group-count">{{ group.checked }}/{{ group.items.length }}</span>
              <span class="group-percentage" v-if="catName !== '_none_'">{{ group.percentage }}%</span>
            </div>
            <div class="group-items" v-show="expandedGroups[cl.id]?.has(catName) || catName === '_none_'">
              <label
                v-for="item in group.items"
                :key="item.id"
                class="item-row"
                :class="{ checked: item.is_checked === 1, custom: item.is_custom === 1, mandatory: item.is_mandatory === 1 }"
              >
                <input
                  type="checkbox"
                  :checked="item.is_checked === 1"
                  @change="toggleItem(item)"
                  class="item-checkbox"
                />
                <span class="item-name">{{ item.name }}</span>
                <span v-if="item.is_mandatory === 1" class="mandatory-badge">必备</span>
                <span v-if="item.is_custom === 1" class="custom-badge">自定义</span>
                <button
                  v-if="item.is_custom === 1"
                  class="delete-custom-btn"
                  :aria-label="`删除条目 ${item.name}`"
                  @click.prevent="confirmDeleteItem(item)"
                ><AppIcon name="trash" :size="13" /></button>
              </label>
            </div>
          </div>
        </template>
        <div v-else class="empty-items">{{ hasActiveFilter(cl.id) ? '没有符合条件的条目' : '暂无条目' }}</div>

        <!-- 筛选按钮 -->
        <div class="filter-row">
          <button
            class="filter-btn"
            :class="{ active: getChecklistFilter(cl.id).status === 'all' }"
            @click="getChecklistFilter(cl.id).status = 'all'"
          >全部</button>
          <button
            class="filter-btn mandatory-filter"
            :class="{ active: getChecklistFilter(cl.id).status === 'mandatory' }"
            @click="getChecklistFilter(cl.id).status = 'mandatory'"
          >必备</button>
          <button
            class="filter-btn"
            :class="{ active: getChecklistFilter(cl.id).status === 'unchecked' }"
            @click="getChecklistFilter(cl.id).status = 'unchecked'"
          >未准备</button>
          <button
            class="filter-btn"
            :class="{ active: getChecklistFilter(cl.id).status === 'checked' }"
            @click="getChecklistFilter(cl.id).status = 'checked'"
          >已准备</button>
        </div>

        <!-- 搜索 -->
        <div class="search-row">
          <input
            v-model="getChecklistFilter(cl.id).search"
            placeholder="搜索物品..."
            class="search-input"
          />
          <button v-if="getChecklistFilter(cl.id).search" class="clear-search" aria-label="清除搜索" @click="getChecklistFilter(cl.id).search = ''"><AppIcon name="close" :size="12" /></button>
        </div>

      </div>
    </div>

    <!-- 三态：加载中 / 真的没有 / 有清单。加载期间原本落到空分支，页面下方一片空白。
         统一走 StateBlock（原先此处用 emoji 📋 做图标 ——
         安卓 WebView 强制反色时彩色 emoji 会变形，改成线性 SVG 图标）。 -->
    <StateBlock
      v-if="loading && checklists.length === 0"
      state="loading"
      text="正在加载…"
    />
    <!-- 空状态 -->
    <StateBlock
      v-else-if="checklists.length === 0 && !loadError"
      state="empty"
      icon="inbox"
      text="暂无清单数据"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, watch, nextTick } from 'vue'
import { NButton, NTag, useMessage, useDialog } from 'naive-ui'
import { usePregnancyStore } from '@/stores/pregnancy'
import { checklistApi } from '@/api/checklist'
import AppIcon from '@/components/common/AppIcon.vue'
import StateBlock from '@/components/common/StateBlock.vue'

const pregnancyStore = usePregnancyStore()
const message = useMessage()
const dialog = useDialog()

const checklists = ref<any[]>([])
const loading = ref(false)
const refreshing = ref(false)
// 2026-12-11（第三轮审查 P2-14）：loadChecklists 原来只有 finally、**没有 catch** ——
// 断网/500 时这个 async 函数从 onMounted/watch 里被调起，异常没人接（unhandled rejection），
// 页面 meanwhile 显示空清单：用户会以为自己的准备项被清空了。
const loadError = ref('')
const expandedLists = ref<Set<string>>(new Set())
const expandedGroups = ref<Record<string, Set<string>>>({})
const newItemNames = reactive<Record<string, string>>({})
const newItemCats = reactive<Record<string, string>>({})
const newItemCustomCat = reactive<Record<string, string>>({})
const activeAddChecklistId = ref<string | null>(null)
// 按清单ID独立维护的筛选状态（支持每个清单独立的搜索/筛选）
const perChecklistFilter = reactive<Record<string, { search: string; status: 'all' | 'checked' | 'unchecked' | 'mandatory' }>>({})
// 添加条目请求在途标记：防双击 / 连按回车重复插入同一条目
const addingCustom = reactive<Record<string, boolean>>({})
// 勾选请求在途标记：防快速连点把本地状态与服务器打反
const itemBusy = reactive<Record<string, boolean>>({})
// 展开态只在「第一次见到这张清单 / 这个分组」时初始化，后续 reload 不再重置用户折叠
const initializedLists = new Set<string>()
const knownGroups: Record<string, Set<string>> = {}

function getChecklistFilter(checklistId: string) {
  if (!perChecklistFilter[checklistId]) {
    perChecklistFilter[checklistId] = { search: '', status: 'all' }
  }
  return perChecklistFilter[checklistId]
}

interface ItemGroup {
  items: any[]
  checked: number
  percentage: number
}

function getChecklistIcon(type: string): string {
  // 卡片标题是「结构性位置」：不用彩色 emoji（Android WebView 强制反色时会变形），
  // 统一走 AppIcon 线性图标（见 components/common/AppIcon.vue）。
  const map: Record<string, string> = {
    delivery_room: 'bed',
    hospital: 'hospital',
    confinement: 'baby',
  }
  return map[type] || 'clipboard'
}

function getChecklistDesc(type: string): string {
  const map: Record<string, string> = {
    delivery_room: '分娩时产房用品',
    hospital: '待产及住院期间用品',
    confinement: '产褥期（坐月子）用品',
  }
  return map[type] || ''
}

function clProgress(cl: any): any {
  if (!cl.items || !Array.isArray(cl.items)) return null
  const total = cl.items.length
  const checked = cl.items.filter((i: any) => i.is_checked === 1).length
  const mandatoryTotal = cl.items.filter((i: any) => i.is_mandatory === 1).length
  const mandatoryChecked = cl.items.filter((i: any) => i.is_mandatory === 1 && i.is_checked === 1).length
  return {
    total,
    checked,
    percentage: total > 0 ? Math.round(checked / total * 100) : 0,
    mandatory_total: mandatoryTotal,
    mandatory_checked: mandatoryChecked,
    mandatory_percentage: mandatoryTotal > 0 ? Math.round(mandatoryChecked / mandatoryTotal * 100) : 0
  }
}

const totalItems = computed(() =>
  checklists.value.reduce((sum, cl) => sum + (cl.items?.length || 0), 0)
)

const totalChecked = computed(() =>
  checklists.value.reduce((sum, cl) =>
    sum + (cl.items?.filter((i: any) => i.is_checked === 1).length || 0), 0)
)

const totalPercent = computed(() =>
  totalItems.value > 0 ? Math.round(totalChecked.value / totalItems.value * 100) : 0
)

const mandatoryTotal = computed(() =>
  checklists.value.reduce((sum, cl) =>
    sum + (cl.items?.filter((i: any) => i.is_mandatory === 1).length || 0), 0)
)

const mandatoryChecked = computed(() =>
  checklists.value.reduce((sum, cl) =>
    sum + (cl.items?.filter((i: any) => i.is_mandatory === 1 && i.is_checked === 1).length || 0), 0)
)

const mandatoryPercent = computed(() =>
  mandatoryTotal.value > 0 ? Math.round(mandatoryChecked.value / mandatoryTotal.value * 100) : 0
)

function groupedItems(checklistId: string): Record<string, ItemGroup> {
  const cl = checklists.value.find(c => c.id === checklistId)
  if (!cl?.items) return {}
  const groups: Record<string, ItemGroup> = {}
  for (const item of cl.items) {
    const cat = item.category || '_none_'
    if (!groups[cat]) groups[cat] = { items: [], checked: 0, percentage: 0 }
    groups[cat].items.push(item)
    if (item.is_checked === 1) groups[cat].checked++
  }
  for (const cat of Object.keys(groups)) {
    const g = groups[cat]
    g.percentage = g.items.length > 0 ? Math.round(g.checked / g.items.length * 100) : 0
  }
  return groups
}

function hasActiveFilter(checklistId: string): boolean {
  const f = getChecklistFilter(checklistId)
  return f.status !== 'all' || !!f.search.trim()
}

/** 当前筛选/搜索下真正可见的分组：组头计数与百分比跟着筛选结果走，
 *  没有命中的分组直接隐藏（否则会出现「组头 3/3 100%、点开 0 条」的矛盾）。 */
function visibleGroups(checklistId: string): Record<string, ItemGroup> {
  const groups = groupedItems(checklistId)
  if (!hasActiveFilter(checklistId)) return groups
  const out: Record<string, ItemGroup> = {}
  for (const [cat, g] of Object.entries(groups)) {
    const items = filterItems(g.items, checklistId)
    if (items.length === 0) continue
    const checked = items.filter((i: any) => i.is_checked === 1).length
    out[cat] = {
      items,
      checked,
      percentage: items.length > 0 ? Math.round(checked / items.length * 100) : 0,
    }
  }
  return out
}

function getCategories(cl: any): string[] {
  if (!cl.items) return []
  const cats = new Set<string>()
  for (const item of cl.items) {
    if (item.category) cats.add(item.category)
  }
  return Array.from(cats)
}

function toggleExpand(id: string) {
  if (expandedLists.value.has(id)) {
    expandedLists.value.delete(id)
  } else {
    expandedLists.value.add(id)
  }
  expandedLists.value = new Set(expandedLists.value)
}

function toggleGroup(checklistId: string, groupName: string) {
  if (!expandedGroups.value[checklistId]) {
    expandedGroups.value[checklistId] = new Set()
  }
  if (expandedGroups.value[checklistId].has(groupName)) {
    expandedGroups.value[checklistId].delete(groupName)
  } else {
    expandedGroups.value[checklistId].add(groupName)
  }
  expandedGroups.value = { ...expandedGroups.value }
}

function filterItems(items: any[], checklistId: string): any[] {
  const f = getChecklistFilter(checklistId)
  let filtered = items
  if (f.status === 'checked') {
    filtered = filtered.filter(item => item.is_checked === 1)
  } else if (f.status === 'unchecked') {
    filtered = filtered.filter(item => item.is_checked === 0)
  } else if (f.status === 'mandatory') {
    filtered = filtered.filter(item => item.is_mandatory === 1)
  }
  if (f.search.trim()) {
    const query = f.search.trim().toLowerCase()
    filtered = filtered.filter(item => item.name.toLowerCase().includes(query))
  }
  return filtered
}

async function toggleItem(item: any) {
  // 同一条目的请求在途时忽略后续点击：否则两次点击都按旧值算目标态，后回来的响应会把
  // 本地状态改成与服务器相反的值（界面/库漂移）。乐观更新 + 失败回滚，点击即时反馈。
  if (itemBusy[item.id]) return
  itemBusy[item.id] = true
  const prev = item.is_checked === 1 ? 1 : 0
  const next = prev === 1 ? 0 : 1
  item.is_checked = next
  try {
    await checklistApi.updateItem(item.id, { is_checked: next })
  } catch {
    item.is_checked = prev
    message.error('更新失败，已恢复原状态')
  } finally {
    itemBusy[item.id] = false
  }
}

async function addCustomItem(cl: any) {
  const name = newItemNames[cl.id]?.trim()
  if (!name || addingCustom[cl.id]) return
  let cat = newItemCats[cl.id] || ''
  if (cat === '__new__') {
    cat = (newItemCustomCat[cl.id] || '').trim()
    if (!cat) { message.warning('请填写新分类名'); return }
  } else if (cat === '_none_') {
    cat = ''
  }
  addingCustom[cl.id] = true
  try {
    await checklistApi.addItem(cl.id, { name, category: cat || undefined, is_custom: 1 })
    newItemNames[cl.id] = ''
    newItemCats[cl.id] = ''
    newItemCustomCat[cl.id] = ''
    activeAddChecklistId.value = null
    message.success('已添加')
    await loadChecklists()
  } catch { message.error('添加失败') } finally { addingCustom[cl.id] = false }
}

function cancelNewCategory(cl: any) {
  newItemCats[cl.id] = ''
  newItemCustomCat[cl.id] = ''
}

/** 激活添加栏（只激活、不 toggle）：输入框 focus 也走这里 ——
 *  之前 focus 复用 toggle 函数，nextTick 自动聚焦时立刻把 activeAddChecklistId 清空，
 *  .active 样式一闪即失。 */
function activateAddItem(cl: any) {
  activeAddChecklistId.value = cl.id
  if (!expandedLists.value.has(cl.id)) {
    expandedLists.value.add(cl.id)
    expandedLists.value = new Set(expandedLists.value)
  }
}

/** 「+ 添加物品」：激活 + 展开 + 滚动聚焦；再次点击不收起（不清空已输入内容） */
function focusAddItem(cl: any) {
  activateAddItem(cl)
  nextTick(() => {
    const input = document.querySelector('.add-item-row.active .add-input') as HTMLInputElement
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setTimeout(() => input.focus(), 300)
    }
  })
}

async function deleteItem(item: any) {
  try {
    await checklistApi.deleteItem(item.id)
    await loadChecklists()
    message.success('已删除')
  } catch { message.error('删除失败') }
}

function confirmDeleteItem(item: any) {
  dialog.warning({
    title: '删除这个自定义物品？',
    content: `「${item.name}」删除后无法恢复。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => { deleteItem(item) },
  })
}

/** 首次见到某张清单/某个分组才默认展开；reload 后保留用户手工折叠的状态 */
function syncExpandedState() {
  for (const cl of checklists.value) {
    if (!initializedLists.has(cl.id)) {
      initializedLists.add(cl.id)
      expandedLists.value.add(cl.id)
    }
    if (!expandedGroups.value[cl.id]) expandedGroups.value[cl.id] = new Set()
    if (!knownGroups[cl.id]) knownGroups[cl.id] = new Set()
    for (const catName of Object.keys(groupedItems(cl.id))) {
      if (!knownGroups[cl.id].has(catName)) {
        knownGroups[cl.id].add(catName)
        expandedGroups.value[cl.id].add(catName)
      }
    }
  }
  expandedLists.value = new Set(expandedLists.value)
  expandedGroups.value = { ...expandedGroups.value }
}

async function loadChecklists() {
  if (!pregnancyStore.currentPregnancy) return
  loading.value = true
  loadError.value = ''
  try {
    // 初始化写接口（POST ensure-defaults）失败分两种，都不能把只读列表挡死：
    // · 网络异常 → 记 warn 后继续尝试 list（已有清单仍可能读出来）；
    // · 后端 code!==0（如 1004「档案在 NAS 上不存在」）→ 文案留给空列表时展示，
    //   不能静默吞掉后只显示「暂无清单数据」。
    let initError = ''
    try {
      const ensureRes: any = await checklistApi.ensureDefaults(pregnancyStore.currentPregnancy.id)
      if (ensureRes && ensureRes.code !== 0) {
        initError = ensureRes.message || '清单初始化失败'
      }
    } catch (e) {
      console.warn('[Checklist] ensureDefaults failed:', e)
    }
    const res: any = await checklistApi.list(pregnancyStore.currentPregnancy.id)
    if (res.code === 0) {
      const data = res.data
      checklists.value = Array.isArray(data) ? data : []
      syncExpandedState()
      if (initError && checklists.value.length === 0) loadError.value = initError
    } else {
      loadError.value = res.message || '清单加载失败'
    }
  } catch (e: any) {
    console.error('[Checklist] load error:', e)
    loadError.value = e?.response?.status
      ? `清单加载失败（HTTP ${e.response.status}）`
      : '清单没能加载出来，可能是网络或服务暂时不可用'
  } finally { loading.value = false }
}

function confirmRefreshDefaults() {
  if (refreshing.value) return
  dialog.warning({
    title: '刷新默认清单？',
    content: '将按最新默认模板重建三套清单的默认条目，已勾选的默认条目会恢复为未准备（你自己添加的自定义物品会保留）。',
    positiveText: '继续刷新',
    negativeText: '取消',
    onPositiveClick: () => { refreshAllDefaults() },
  })
}

async function refreshAllDefaults() {
  if (!pregnancyStore.currentPregnancy) return
  refreshing.value = true
  let failed = 0
  try {
    for (const cl of checklists.value) {
      try {
        const r: any = await checklistApi.initDefault(cl.id)
        if (r && r.code !== 0) failed++
      } catch { failed++ }
    }
  } finally {
    refreshing.value = false
    // 中途失败时前面几套可能已被重置：必须重新拉一遍，界面不能停在旧数据
    await loadChecklists()
    if (failed > 0) message.error(`有 ${failed} 套清单刷新失败，已重新加载当前数据`)
    else message.success('默认清单已刷新')
  }
}

function resetChecklistState() {
  checklists.value = []
  expandedLists.value = new Set()
  expandedGroups.value = {}
  initializedLists.clear()
  for (const k of Object.keys(knownGroups)) delete knownGroups[k]
  for (const k of Object.keys(perChecklistFilter)) delete perChecklistFilter[k]
  for (const k of Object.keys(newItemNames)) delete newItemNames[k]
  for (const k of Object.keys(newItemCats)) delete newItemCats[k]
  for (const k of Object.keys(newItemCustomCat)) delete newItemCustomCat[k]
  for (const k of Object.keys(addingCustom)) delete addingCustom[k]
  for (const k of Object.keys(itemBusy)) delete itemBusy[k]
  activeAddChecklistId.value = null
  loadError.value = ''
  loading.value = false
}

onMounted(() => {
  loadChecklists()
})

watch(() => pregnancyStore.currentPregnancy?.id, (pid, oldPid) => {
  if (pid === oldPid) return
  resetChecklistState()
  if (pid) loadChecklists()
})
</script>

<style scoped>
.checklist-view { max-width: 680px; margin: 0 auto; padding: 16px; }

/* 总览 */
/* 🔴 进度卡颜色必须随完成度变化（2026-12-08 视觉体检发现）：
   原来固定是 `linear-gradient(135deg, #ef4444, #dc2626)` —— 0%（什么都还没准备）
   和 100% 是**同一个警示红**。用户刚装好应用、一件没买时，第一眼看到的是一块
   刺眼的红色大卡，语义完全反了：红色应当表示「危险/出错」，而 0% 不是危险，
   它只是「还没开始」。更糟的是进度涨了颜色也不变，用户失去了「越来越接近完成」的反馈。

   改成三档（由模板按 mandatoryPercent 挂 class，样式只负责配色）：
     · 未开始（0%）      → 品牌粉渐变（--gradient-primary），温和的「开始吧」
     · 进行中（1–99%）   → 同色系但更亮，进度条本身已经表达了进展
     · 已完成（100%）    → 成功绿（--success-*），明确的「搞定了」
   ⚠️ 别改回固定色：那是把「状态」画成了「装饰」。
   ⚠️ 三个 class 的颜色都走令牌，深色模式由 html.dark 那一套自动翻转。 */
.progress-overview {
  display: flex; align-items: center; gap: 14px;
  background: var(--gradient-primary);
  color: var(--text-inverse); border-radius: 14px; padding: 18px 20px;
  margin-bottom: 6px; box-shadow: var(--shadow-md);
}
/* 🔴 完成态只用 `--success-ink`（深浅两套都有定义），不要用 `--success-color`：
   后者只在亮色块里定义，html.dark 那套没有覆盖 ⇒ 深色模式下 `var()` 落空，
   整条 background 声明变成无效，卡片直接**透明**（不是变绿，是消失）。
   `probe_theme_tokens` 的幽灵令牌检查抓不到这种「亮色有、深色漏」的情况
   —— 它只判「从未定义过」。所以这里靠「只用两套都有的令牌」来保证。
   用 color-mix 让起点更亮：在深浅两套上都成立，且不需要额外令牌。 */
.progress-overview.is-done {
  background: linear-gradient(135deg,
    color-mix(in srgb, var(--success-ink) 72%, white) 0%,
    var(--success-ink) 100%);
}
.progress-overview.is-done .bar-fill { background: var(--text-inverse); }
.overview-stats { text-align: center; min-width: 76px; }
.stat-num { font-size: 26px; font-weight: 800; line-height: 1; }
.stat-label { font-size: 11px; opacity: .95; margin-top: 2px; }
.overview-bar { flex: 1; height: 10px; background: rgba(255,255,255,.35); border-radius: 5px; overflow: hidden; }
.bar-fill { height: 100%; background: var(--bg-card, white); border-radius: 5px; transition: width .4s; }
.overview-pct { font-size: 20px; font-weight: 800; min-width: 48px; text-align: right; }
.progress-sub {
  text-align: right; font-size: 12px; color: var(--text-secondary, #64748b);
  padding: 0 4px 16px 4px;
}

/* 清单卡片 */
.checklist-card {
  background: var(--bg-card, #ffffff); border-radius: 14px; padding: 16px;
  margin-bottom: 14px; box-shadow: 0 1px 4px rgba(0,0,0,.06);
  border-left: 4px solid var(--border-color, #e2e8f0);
  transition: border-left-color 0.3s ease;
}
.checklist-card.card-expanded {
  border-left-color: #43A047;
}
.card-header { cursor: pointer; }
.card-title-row { display: flex; align-items: center; gap: 8px; }
.expand-icon {
  font-size: 12px; color: #94a3b8; transition: transform 0.3s ease;
  display: inline-block; width: 16px; text-align: center;
}
.expand-icon.expanded { transform: rotate(90deg); }
.card-title { display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 700; margin: 0; flex-wrap: wrap; flex: 1; }
.card-icon { display: inline-flex; align-items: center; color: var(--text-secondary, #64748b); }
.card-desc { font-size: 12px; color: #94a3b8; margin-top: 4px; padding-left: 24px; }

.card-progress { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.card-bar-wrap { flex: 1; height: 6px; background: var(--bg-color-2, #f1f5f9); border-radius: 3px; overflow: hidden; }
.card-bar-fill { height: 100%; background: linear-gradient(90deg, #66BB6A, #42A5F5); border-radius: 3px; transition: width .4s; }
.progress-text { font-size: 12px; font-weight: 600; color: #43A047; min-width: 36px; }

/* 条目 */
.items-body { padding-top: 12px; }

.item-group { margin-bottom: 12px; }
.group-header {
  display: flex; align-items: center; gap: 6px; padding: 8px 10px;
  font-size: 13px; font-weight: 700; color: var(--text-secondary, #475569);
  background: var(--bg-color-2, #f8fafc); border-radius: 8px; cursor: pointer;
  transition: background 0.2s;
}
.group-header:hover { background: var(--bg-elev, #f1f5f9); }
.group-expand { font-size: 10px; }
.group-icon { font-size: 15px; }
.group-name { flex: 1; }
.group-count { font-size: 11px; font-weight: 400; color: var(--text-hint, #94a3b8); background: var(--bg-elev, #ffffff); padding: 2px 8px; border-radius: 8px; }
.group-percentage { font-size: 11px; font-weight: 600; color: #43A047; min-width: 32px; text-align: right; }

.group-items { padding: 4px 0; }

.item-row {
  display: flex; align-items: center; gap: 10px; padding: 8px 10px;
  border-radius: 8px; cursor: pointer; transition: background .15s;
}
.item-row:hover { background: var(--bg-color-2, #f8fafc); }
.item-row.checked { background: var(--bg-tint-mint, #f0fdf4); }
.item-row.checked .item-name { text-decoration: line-through; color: #94a3b8; }
.item-checkbox { width: 18px; height: 18px; accent-color: #43A047; cursor: pointer; flex-shrink: 0; }
.item-name { flex: 1; font-size: 14px; color: var(--text-color, #334155); user-select: none; }
.mandatory-badge { font-size: 10px; color: #fff; background: #ef4444; padding: 1px 6px; border-radius: 6px; font-weight: 600; }
.custom-badge { font-size: 10px; color: #fff; background: #94a3b8; padding: 1px 6px; border-radius: 6px; }
.delete-custom-btn { background: none; border: none; color: #ef4444; cursor: pointer; font-size: 14px; padding: 2px 4px; opacity: 0.6; }
.delete-custom-btn:hover { opacity: 1; }

.empty-items { text-align: center; padding: 24px; color: #94a3b8; font-size: 14px; }

/* 筛选按钮 */
.filter-row { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.filter-btn {
  flex: 1; padding: 8px 12px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px;
  font-size: 13px; font-weight: 600; cursor: pointer; transition: background-color 0.2s, border-color 0.2s, color 0.2s;
  background: var(--bg-elev, #ffffff); color: var(--text-secondary, #64748b);
}
.filter-btn:hover { border-color: var(--border-color-strong, #94a3b8); }
.filter-btn.active { background: #43A047; color: white; border-color: #43A047; }
.filter-btn.mandatory-filter.active { background: #ef4444; border-color: #ef4444; }

/* 搜索 */
.search-row { display: flex; gap: 6px; margin-bottom: 12px; position: relative; }
.search-input {
  flex: 1; padding: 8px 12px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px;
  font-size: 13px; outline: none; background: var(--bg-elev, #f8fafc);
  color: var(--text-color, inherit);
}
.search-input:focus { border-color: var(--primary-color); background: var(--bg-elev, #ffffff); }
.clear-search {
  position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
  background: none; border: none; color: #94a3b8; cursor: pointer; font-size: 14px;
}

/* 添加条目 */
.add-item-row {
  display: flex; gap: 6px; margin-top: 12px; padding-top: 12px;
  border-top: 1px dashed var(--border-color, #e2e8f0);
  transition: all .25s ease;
}
.add-item-row.active {
  border: 1.5px solid var(--primary-color, #43A047);
  background: var(--bg-tint-mint, #f0fdf4); padding: 10px; border-radius: 10px;
  box-shadow: 0 2px 8px rgba(67,160,71,.15);
}
.add-input { flex: 1; padding: 8px 12px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; font-size: 13px; outline: none; }
.add-input:focus { border-color: var(--primary-color); }
.add-input.active { border-color: var(--primary-color, #43A047); font-weight: 500; }
.add-cat-select { padding: 8px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; font-size: 13px; background: var(--bg-elev, #ffffff); max-width: 140px; }
.add-cat-input { padding: 8px 12px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; font-size: 13px; outline: none; max-width: 140px; }
.add-cat-cancel { padding: 8px 10px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; background: var(--bg-elev, #ffffff); color: var(--text-secondary, #64748b); font-size: 12px; cursor: pointer; white-space: nowrap; }
.add-btn { width: 36px; height: 36px; border-radius: 8px; border: none; background: var(--primary-color); color: white; font-size: 18px; font-weight: 700; cursor: pointer; transition: transform .15s; }
.add-btn:disabled { opacity: .4; cursor: not-allowed; }
.add-btn:not(:disabled):hover { transform: scale(1.1); }

/* 快捷添加按钮（卡片标题栏） */
.card-quick-actions { display: flex; justify-content: flex-end; margin-top: 6px; }
.quick-add-btn {
  padding: 4px 14px; border: 1.5px dashed #94a3b8; border-radius: 20px;
  background: transparent; color: var(--text-secondary, #64748b); font-size: 12px; font-weight: 600;
  cursor: pointer; transition: all .2s;
}
.quick-add-btn:hover { border-color: #43A047; color: #43A047; background: var(--bg-tint-mint, #f0fdf4); }
.card-header:hover .quick-add-btn { opacity: 1; }

/* 空状态 */
/* 空状态已统一到 components/common/StateBlock.vue */

/* 刷新按钮 */
.refresh-section { margin-bottom: 16px; }

.checklist-error {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--bg-tint-danger);
  color: var(--error-ink);
  font-size: 12px;
  line-height: 1.5;
}

.checklist-error-text { flex: 1; min-width: 0; }
.refresh-btn {
  width: 100%; padding: 12px; border: 2px dashed var(--border-color, #e2e8f0); border-radius: 10px;
  background: var(--bg-color-2, #f8fafc); color: var(--text-secondary, #64748b); font-size: 14px; font-weight: 600;
  cursor: pointer; transition: background-color 0.2s, border-color 0.2s, color 0.2s;
}
.refresh-btn:hover { border-color: #43A047; color: #43A047; background: var(--bg-tint-mint, #f0fdf4); }
.refresh-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* 移动端适配 */
@media (max-width: 768px) {
  .checklist-view { padding: 10px; }
  .progress-overview { flex-wrap: wrap; gap: 8px; padding: 14px; }
  .overview-stats { min-width: 44px; }
  .stat-num { font-size: 22px; }
  .overview-bar { height: 8px; }
  .checklist-card { padding: 12px; border-radius: 12px; }
  .card-title { font-size: 14px; flex-wrap: wrap; }
  .card-icon { transform: scale(.92); transform-origin: left center; }
  .item-row { padding: 7px 8px; gap: 8px; }
  .item-name { font-size: 13px; }
  .add-item-row { flex-direction: column; align-items: stretch; }
  .add-cat-select { max-width: none; width: 100%; }
  .add-cat-input { max-width: none; width: 100%; }
  .add-cat-cancel { width: 100%; }
}
@media (max-width: 480px) {
  .progress-overview { flex-direction: column; text-align: center; }
  .overview-pct { text-align: center; }
}
</style>
