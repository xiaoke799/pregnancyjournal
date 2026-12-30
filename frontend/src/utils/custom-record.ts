/**
 * 自定义记录条目（2026-12-22 用户需求）—— 前端**唯一真源**。
 *
 * 用户反馈记录项虽然有 42 个，但每个人关心的东西不一样（比如「胎教故事」「宫颈粘液」
 * 「今天的心情打分」…），希望能自己加记录项。这里统一管三件事：
 *   ① 定义（types 的增删改查）：存服务端 app_config（key = custom_record_types），
 *      模块级 ref（customRecordTypes）让记录页 / 记录列表 / 统计面板 / 管理弹窗共用同一份；
 *   ② 每天的取值：存 daily_record.custom_records（TEXT，JSON 对象 { <记录项id>: 值 }），
 *      读写口径只有 parseCustomRecords / customRecordValue 一处；
 *   ③ 展示文案：formatCustomRecordValue（数值带单位、文本截断）。
 *
 * ⚠️ 自定义记录项的 id 形如 `cr_xxxxxxxxxxxx`，不在 allCategories 里：
 *    · 定义拉到 / 增删成功后调 registerCustomRecordTypeIds 登记给 record-visibility ——
 *      之后自定义项和内置项一样可以在「管理记录项」里隐藏（隐藏后记录列表 / 快捷菜单 /
 *      今日预览 / 统计面板都不显示，数据不删）；删掉定义则隐藏记录随之清理。
 */
import { ref } from 'vue'
import { customRecordApi } from '@/api/custom-record'
import { registerCustomRecordTypeIds } from './record-visibility'
import { formatRecordNumber } from './record-precision'

export type CustomRecordKind = 'number' | 'text' | 'option'

export interface CustomRecordType {
  id: string
  name: string
  kind: CustomRecordKind
  unit: string
  options: string[]
  icon: string
  color: string
  createdAt?: string | null
  updatedAt?: string | null
}

export interface CustomRecordTypeInput {
  name: string
  kind: CustomRecordKind
  unit?: string
  options?: string[]
  icon?: string
}

/** 上限与后端 routes/custom-record.js 保持一致（前端先拦一遍，给出即时提示） */
export const CUSTOM_RECORD_MAX = 30
export const CUSTOM_RECORD_NAME_MAX = 16
export const CUSTOM_RECORD_UNIT_MAX = 10
export const CUSTOM_RECORD_OPTION_MAX = 12
export const CUSTOM_RECORD_OPTION_LEN_MAX = 20

/** 图标候选（点选即可，不允许瞎填超长字符串） */
export const CUSTOM_ICON_CHOICES = ['📝', '🧪', '🩺', '💊', '💧', '🍎', '🏃', '😴', '⚖️', '🌡️', '🩸', '📏', '✅', '🎯', '🧬', '🌸']

export const CUSTOM_KIND_OPTIONS: Array<{ value: CustomRecordKind; label: string }> = [
  { value: 'number', label: '数值' },
  { value: 'text', label: '文本' },
  { value: 'option', label: '选项' },
]

const KIND_VALUES = CUSTOM_KIND_OPTIONS.map((o) => o.value)

export function customKindLabel(kind: string): string {
  const k = CUSTOM_KIND_OPTIONS.find((o) => o.value === kind)
  return k ? k.label : '记录'
}

function normalizeType(raw: any): CustomRecordType | null {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' ? raw.id : ''
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!id || !name) return null
  const kind: CustomRecordKind = KIND_VALUES.includes(raw.kind) ? raw.kind : 'text'
  // 颜色会直接拼进 style 的 background/color；只接受 6 位十六进制色，脏数据/异常串回退默认色
  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color.trim())
    ? raw.color.trim()
    : '#0ea5e9'
  return {
    id,
    name,
    kind,
    unit: typeof raw.unit === 'string' ? raw.unit : '',
    options: Array.isArray(raw.options) ? raw.options.filter((o: unknown) => typeof o === 'string') : [],
    icon: typeof raw.icon === 'string' && raw.icon ? raw.icon : '📝',
    color,
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  }
}

/** 服务端返回的自定义记录项（响应式；记录页 / 记录列表 / 统计面板 / 管理弹窗共用） */
export const customRecordTypes = ref<CustomRecordType[]>([])
export const customRecordTypesLoaded = ref(false)
/** 正在拉取定义；管理弹窗用它区分「加载中」与「真的没有」 */
export const customRecordTypesLoading = ref(false)
/** 最近一次拉取失败的原因；失败时保留旧列表，但不再静默当成空 */
export const customRecordTypesError = ref('')

let inflight: Promise<void> | null = null

/** 拉取自定义记录项定义（幂等：已拉过就直接返回；force=true 强制重拉） */
export function loadCustomRecordTypes(force = false): Promise<void> {
  if (customRecordTypesLoaded.value && !force) return Promise.resolve()
  if (inflight) return inflight
  customRecordTypesError.value = ''
  customRecordTypesLoading.value = true
  inflight = (async () => {
    try {
      const res: any = await customRecordApi.list()
      if (res && res.code === 0) {
        const raw = res.data && Array.isArray(res.data.items) ? res.data.items : res.data
        const list = Array.isArray(raw) ? raw.map(normalizeType).filter(Boolean) : []
        customRecordTypes.value = list as CustomRecordType[]
        customRecordTypesLoaded.value = true
        registerCustomRecordTypeIds(customRecordTypes.value.map((t) => t.id))
      } else {
        customRecordTypesError.value = (res && res.message) || '读取自定义记录项失败'
      }
    } catch (e: any) {
      // 取不到定义时保持现状（不把已有列表清空，也不阻断记录页其它功能），但把失败亮出来给管理弹窗
      customRecordTypesError.value = e?.response?.data?.message || e?.message || '读取自定义记录项失败'
    } finally {
      customRecordTypesLoading.value = false
      inflight = null
    }
  })()
  return inflight
}

export interface CustomMutationResult {
  ok: boolean
  message?: string
  type?: CustomRecordType
}

export async function createCustomRecordType(input: CustomRecordTypeInput): Promise<CustomMutationResult> {
  try {
    const res: any = await customRecordApi.create(input)
    if (!res || res.code !== 0) return { ok: false, message: (res && res.message) || '保存失败' }
    const t = normalizeType(res.data)
    if (!t) return { ok: false, message: '保存失败：返回数据异常' }
    customRecordTypes.value = [...customRecordTypes.value, t]
    customRecordTypesLoaded.value = true
    registerCustomRecordTypeIds(customRecordTypes.value.map((x) => x.id))
    return { ok: true, type: t }
  } catch (e: any) {
    return { ok: false, message: e?.response?.data?.message || e?.message || '网络异常，请稍后重试' }
  }
}

export async function updateCustomRecordType(id: string, input: CustomRecordTypeInput): Promise<CustomMutationResult> {
  try {
    const res: any = await customRecordApi.update(id, input)
    if (!res || res.code !== 0) return { ok: false, message: (res && res.message) || '保存失败' }
    const t = normalizeType(res.data)
    if (!t) return { ok: false, message: '保存失败：返回数据异常' }
    customRecordTypes.value = customRecordTypes.value.map((x) => (x.id === id ? t : x))
    customRecordTypesLoaded.value = true
    return { ok: true, type: t }
  } catch (e: any) {
    return { ok: false, message: e?.response?.data?.message || e?.message || '网络异常，请稍后重试' }
  }
}

export async function deleteCustomRecordType(id: string): Promise<CustomMutationResult> {
  try {
    const res: any = await customRecordApi.remove(id)
    if (!res || res.code !== 0) return { ok: false, message: (res && res.message) || '删除失败' }
    customRecordTypes.value = customRecordTypes.value.filter((x) => x.id !== id)
    customRecordTypesLoaded.value = true
    registerCustomRecordTypeIds(customRecordTypes.value.map((x) => x.id))
    return { ok: true }
  } catch (e: any) {
    return { ok: false, message: e?.response?.data?.message || e?.message || '网络异常，请稍后重试' }
  }
}

export function isCustomRecordTypeId(id: string): boolean {
  return !!id && customRecordTypes.value.some((t) => t.id === id)
}

export function customRecordTypeById(id: string): CustomRecordType | undefined {
  return customRecordTypes.value.find((t) => t.id === id)
}

/** 把 daily_record.custom_records（TEXT JSON）解析成 { <记录项id>: 值 }；坏数据一律当空 */
export function parseCustomRecords(raw: unknown): Record<string, string | number> {
  if (raw == null || raw === '') return {}
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch (e) {
      return {}
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'number' && isFinite(v)) out[k] = v
    else if (typeof v === 'string' && v.trim() !== '') out[k] = v
  }
  return out
}

/** 某条日常记录里某个自定义记录项的值（没有就是 undefined；数值 0 算有值） */
export function customRecordValue(record: any, typeId: string): string | number | undefined {
  if (!record || !typeId) return undefined
  const map = parseCustomRecords(record.custom_records)
  const v = map[typeId]
  return v === undefined || v === '' ? undefined : v
}

/** 展示文案：数值带单位，其余原样；过长截断（maxLen 为 0 表示不截断） */
export function formatCustomRecordValue(
  t: CustomRecordType | undefined | null,
  value: string | number | undefined,
  maxLen = 30
): string {
  if (value === undefined || value === null || value === '') return ''
  // 数值型跟随本机「数值小数位」偏好展示；旧脏数据不是合法数字时原样回落，不吞用户信息
  const numText = t && t.kind === 'number' ? formatRecordNumber(value) : ''
  const s = t && t.kind === 'number'
    ? (numText || String(value)) + (t.unit ? ' ' + t.unit : '')
    : String(value)
  if (maxLen > 0 && s.length > maxLen) return s.slice(0, maxLen) + '…'
  return s
}