/**
 * 记录项显示偏好（隐藏自己不关心的记录项）—— **唯一真源**。
 *
 * 用户反馈：记录项越来越多（42 类，还可自己加自定义记录条目），全铺在记录页 / 统计页里看不过来；
 * 每个人关心的不一样（比如没做过尿酸、没有爱爱记录的人只想看到体重/胎动/产检相关）。
 * 所以允许每个人自己勾选「显示哪些记录项」：
 *   · 隐藏只是**不显示**：记录列表（RecordList）、快捷菜单（RecordView）、
 *     添加弹窗（AddRecordDialog）的类型选择、预览卡、统计面板（StatsPanel）都不再出现；
 *   · 数据一条都不删，重新打开开关就回来；
 *   · 管理弹窗按 recordTypeGroups（基础体征 / 产检·B超 / 化验指标 / 日常记录）分组，
 *     可整组「全显示 / 全隐藏」（setRecordTypesVisible 批量开关）；
 *   · 自定义记录条目（用户自建，id 形如 cr_xxxxxxxxxxxx）走同一份偏好：
 *     定义由 utils/custom-record.ts 拉到 / 增删后调用 registerCustomRecordTypeIds 登记，
 *     之后和内置项一样可隐藏 / 显示，统计里同样不显示；
 *   · 偏好按**设备**存在 localStorage（与主题 pj-theme-mode 同一套思路）——
 *     每个人在自己手机上按自己的需求选，互不影响，也不占后端。
 *
 * ⚠️ 只接受 allCategories 里登记过的内置类型 + 已登记的自定义条目 id：
 *    · 其它未知类型一律视为「显示」（别因为脏数据就把记录藏没了）；
 *    · 存量里写了不认识的非 cr_ id 读的时候会被忽略，不会污染隐藏清单；
 *    · 自定义 id 在定义还没拉到（页面刚刷新 / 断网）时先按 cr_ 形状收下，
 *      定义就绪后 registerCustomRecordTypeIds 会把已删除的条目从隐藏清单里剪掉。
 */
import { ref, computed } from 'vue'
import { allCategories } from './record-types'

export const HIDDEN_RECORD_TYPES_KEY = 'pj-hidden-record-types'
/** 隐藏清单 / 自定义登记条目上限：localStorage 与页面状态都不能被超大脏数组拖垮 */
const MAX_HIDDEN_TYPES = 500
const MAX_REGISTERED_CUSTOM_TYPES = 64
const MAX_CUSTOM_ID_LENGTH = 64

const VALID_TYPES: string[] = allCategories.map((c) => c.type)
/** 自定义记录条目的 id 形状（服务端生成：'cr_' + 12 位十六进制） */
const CUSTOM_ID_RE = /^cr_[a-z0-9]+$/i

/** 已经登记的自定义记录条目 id（定义拉到 / 增删后由 utils/custom-record.ts 调 registerCustomRecordTypeIds 更新） */
const extraTypes = ref<string[]>([])

function isBuiltin(type: string): boolean {
  return VALID_TYPES.includes(type)
}
function isRegisteredCustom(type: string): boolean {
  return extraTypes.value.includes(type)
}
function looksLikeCustomId(type: unknown): type is string {
  return typeof type === 'string' && type.length <= MAX_CUSTOM_ID_LENGTH && CUSTOM_ID_RE.test(type)
}
/** 当前「认得」的记录项 id：内置 42 项 + 已登记的自定义条目 */
function knownTypes(): string[] {
  return [...VALID_TYPES, ...extraTypes.value]
}

/** 归一成「只含合法 id、去重、顺序稳定」的数组；脏数据一律丢，并限制扫描量与总数 */
function normalizeHidden(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const set = new Set<string>()
  for (const v of raw.slice(0, MAX_HIDDEN_TYPES * 4)) {
    if (typeof v === 'string' && (isBuiltin(v) || looksLikeCustomId(v))) set.add(v)
  }
  // 内置按 allCategories 顺序；已登记的自定义按登记顺序；尚未登记的 cr_ id 排在最后（等定义就绪后再归位 / 剪掉）
  const ordered = knownTypes().filter((t) => set.has(t))
  for (const t of set) {
    if (looksLikeCustomId(t) && !isRegisteredCustom(t)) ordered.push(t)
  }
  return ordered.slice(0, MAX_HIDDEN_TYPES)
}

function readHidden(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(HIDDEN_RECORD_TYPES_KEY)
    if (!raw) return []
    return normalizeHidden(JSON.parse(raw))
  } catch {
    return []
  }
}

const hiddenTypes = ref<string[]>(readHidden())

function persist(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(HIDDEN_RECORD_TYPES_KEY, JSON.stringify(hiddenTypes.value))
    }
  } catch {
    // 隐私模式 / 存储满：本次会话内仍然生效，不阻断使用
  }
}

export const hiddenRecordTypes = computed<string[]>(() => hiddenTypes.value.slice())
/** 已隐藏且当前真实存在的记录项数（内置 + 已登记自定义；删掉的定义不算） */
export const hiddenRecordTypeCount = computed<number>(() =>
  hiddenTypes.value.filter((t) => isBuiltin(t) || isRegisteredCustom(t)).length
)
/** 全部可选记录项数 = 内置 + 已登记自定义 */
export const totalRecordTypeCount = computed<number>(() => VALID_TYPES.length + extraTypes.value.length)
export const visibleRecordTypeCount = computed<number>(() => totalRecordTypeCount.value - hiddenRecordTypeCount.value)

/**
 * 登记当前存在的自定义记录条目 id（utils/custom-record.ts 在拉取 / 新建 / 改 / 删成功后调用）。
 * 同时把「定义已经不存在」的 cr_ id 从隐藏清单里剪掉（删掉的自定义项不该永久占着隐藏计数）。
 */
export function registerCustomRecordTypeIds(ids: string[]): void {
  const next: string[] = []
  for (const id of Array.isArray(ids) ? ids : []) {
    if (!looksLikeCustomId(id) || next.includes(id)) continue
    if (next.length >= MAX_REGISTERED_CUSTOM_TYPES) break
    next.push(id)
  }
  const sameIds = next.length === extraTypes.value.length && next.every((id, i) => id === extraTypes.value[i])
  if (!sameIds) extraTypes.value = next
  const known = new Set(knownTypes())
  const reordered = normalizeHidden(hiddenTypes.value.filter((t) => known.has(t)))
  const changed = reordered.length !== hiddenTypes.value.length || reordered.some((t, i) => t !== hiddenTypes.value[i])
  if (changed) {
    hiddenTypes.value = reordered
    persist()
  }
}

/** 某个记录项当前是否显示（未登记的非 cr_ 类型一律显示；自定义 id 在定义就绪前也先按隐藏清单判） */
export function isRecordTypeVisible(type: string): boolean {
  if (!type) return true
  if (!isBuiltin(type) && !isRegisteredCustom(type) && !looksLikeCustomId(type)) return true
  return !hiddenTypes.value.includes(type)
}

/** 批量显示 / 隐藏一组记录项（「管理记录项」弹窗的分组「全显示 / 全隐藏」、自定义行开关用；只认已登记类型） */
export function setRecordTypesVisible(types: string[], visible: boolean): void {
  if (!Array.isArray(types) || typeof visible !== 'boolean') return
  const next = new Set(hiddenTypes.value)
  for (const t of types.slice(0, MAX_HIDDEN_TYPES)) {
    if (!isBuiltin(t) && !isRegisteredCustom(t)) continue
    if (visible) next.delete(t)
    else next.add(t)
  }
  // 内置 + 已登记自定义按稳定顺序落盘；定义还没拉到的 cr_ id 原样保留在末尾（等登记时再剪 / 归位）
  const pending = hiddenTypes.value.filter((t) => looksLikeCustomId(t) && !isRegisteredCustom(t) && next.has(t))
  hiddenTypes.value = [...knownTypes().filter((t) => next.has(t)), ...pending].slice(0, MAX_HIDDEN_TYPES)
  persist()
}

/** 显示 / 隐藏某个记录项（只接受已登记的类型；立即写入本机 localStorage） */
export function setRecordTypeVisible(type: string, visible: boolean): void {
  if (typeof type !== 'string') return
  setRecordTypesVisible([type], visible)
}

/** 全部恢复显示（「全部显示」按钮） */
export function showAllRecordTypes(): void {
  hiddenTypes.value = []
  persist()
}

// 同一个人的另一个标签页改了偏好 → 这里跟着变（storage 事件只在其它文档触发）
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e: StorageEvent) => {
    // localStorage.clear() 时 key 为 null：也要重新读回（空清单），不能保留内存里的旧隐藏项
    if (e.key === HIDDEN_RECORD_TYPES_KEY || e.key === null) hiddenTypes.value = readHidden()
  })
}