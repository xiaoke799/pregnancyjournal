/**
 * 自定义症状（2026-12-25 用户需求）—— 前端唯一真源。
 *
 * 症状记录本身一直存在 daily_record.symptoms（字符串数组），内置标签在 utils/format.ts
 * 的 SYMPTOM_OPTIONS。这里只多管一件小事：用户自己在症状选择器里添加的标签。
 *   · 定义存服务端 app_config（key = custom_symptoms，字符串数组），通过 /custom-symptoms 读写；
 *     跟 app_config 一起进备份 / 恢复，换设备也能看到同一份清单。
 *   · 模块级 ref（customSymptoms）让「快捷症状弹窗」和「添加/编辑记录大弹窗」共用；
 *     allSymptomOptions = 内置 + 自定义（去重），两处都从同一份取，避免各抄一份再漂移。
 *   · 删除自定义症状只删清单，不碰 daily_record.symptoms 里的历史记录；
 *     旧记录里若还有已删的自定义症状，由选择器把已选值原样补回展示，不会静默丢掉。
 */
import { computed, ref } from 'vue'
import { customSymptomApi } from '@/api/custom-record'
import { SYMPTOM_OPTIONS } from './format'

/** 上限/长度与后端 services/custom-record-rules.js 保持一致（前端先拦一遍，给出即时提示） */
export const CUSTOM_SYMPTOM_MAX = 30
export const CUSTOM_SYMPTOM_LEN_MAX = 16

const BAD_CHAR_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/

/** 同名键：trim + 忽略英文大小写；与后端 sameName 同口径 */
function symptomKey(name: string): string {
  return name.trim().toLowerCase()
}

function codePointLength(text: string): number {
  return Array.from(text).length
}

function normalizeList(raw: unknown): string[] {
  const arr: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as any).items)
      ? (raw as any).items
      : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of arr) {
    if (typeof item !== 'string') continue
    const name = item.replace(BAD_CHAR_RE, '').trim()
    if (!name || /[\/\\]/.test(name)) continue
    const key = symptomKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(Array.from(name).slice(0, CUSTOM_SYMPTOM_LEN_MAX).join(''))
    if (out.length >= CUSTOM_SYMPTOM_MAX) break
  }
  return out
}

/** 服务端返回的自定义症状（响应式；两处症状选择器共用） */
export const customSymptoms = ref<string[]>([])
export const customSymptomsLoaded = ref(false)
export const customSymptomsLoading = ref(false)
export const customSymptomsError = ref('')

let inflight: Promise<void> | null = null

/** 拉取自定义症状（幂等：已拉过就直接返回；force=true 强制重拉） */
export function loadCustomSymptoms(force = false): Promise<void> {
  if (customSymptomsLoaded.value && !force) return Promise.resolve()
  if (inflight) return inflight
  customSymptomsError.value = ''
  customSymptomsLoading.value = true
  inflight = (async () => {
    try {
      const res: any = await customSymptomApi.list()
      if (res && res.code === 0) {
        const data = res.data && Array.isArray(res.data.items) ? res.data.items : res.data
        customSymptoms.value = normalizeList(data)
        customSymptomsLoaded.value = true
      } else {
        customSymptomsError.value = (res && res.message) || '读取自定义症状失败'
      }
    } catch (e: any) {
      // 取不到定义时保留已有列表（内置症状照常可用），把失败亮出来提供重试
      customSymptomsError.value = e?.response?.data?.message || e?.message || '读取自定义症状失败'
    } finally {
      customSymptomsLoading.value = false
      inflight = null
    }
  })()
  return inflight
}

export interface CustomSymptomOption {
  name: string
  custom: boolean
}

/** 内置 + 自定义（忽略大小写去重，内置优先）；两处症状选择器唯一选项真源 */
export const allSymptomOptions = computed<string[]>(() => {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of [...SYMPTOM_OPTIONS, ...customSymptoms.value]) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    const key = symptomKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
})

/** 是否属于「用户自己添加的症状」（用当前清单判断，未加载完时按不在内置清单里处理） */
export function isCustomSymptom(name: string): boolean {
  const key = symptomKey(name)
  if (!key) return false
  return customSymptoms.value.some((s) => symptomKey(s) === key)
}

export function isBuiltinSymptom(name: string): boolean {
  const key = symptomKey(name)
  if (!key) return false
  return SYMPTOM_OPTIONS.some((s) => symptomKey(s) === key)
}

export interface CustomSymptomMutationResult {
  ok: boolean
  message?: string
  name?: string
}

/** 校验名称并调用后端新增；成功后追加到响应式清单。与后端 validateSymptomPayload 同口径。 */
export async function addCustomSymptom(rawName: string): Promise<CustomSymptomMutationResult> {
  if (typeof rawName !== 'string') return { ok: false, message: '症状名称格式不正确' }
  const name = rawName.trim()
  if (!name) return { ok: false, message: '请先填写症状名称' }
  if (BAD_CHAR_RE.test(name)) return { ok: false, message: '症状名称不能包含换行或特殊控制字符' }
  if (/[\/\\]/.test(name)) return { ok: false, message: '症状名称不能包含斜杠' }
  if (codePointLength(name) > CUSTOM_SYMPTOM_LEN_MAX) {
    return { ok: false, message: `症状名称最多 ${CUSTOM_SYMPTOM_LEN_MAX} 个字` }
  }
  if (isBuiltinSymptom(name)) {
    return { ok: false, message: `「${name}」已经是内置症状，直接点选就行` }
  }
  if (isCustomSymptom(name)) {
    return { ok: false, message: `已经有同名症状「${name}」了` }
  }
  if (customSymptoms.value.length >= CUSTOM_SYMPTOM_MAX) {
    return { ok: false, message: `自定义症状最多 ${CUSTOM_SYMPTOM_MAX} 个` }
  }
  try {
    const res: any = await customSymptomApi.create(name)
    if (!res || res.code !== 0) return { ok: false, message: (res && res.message) || '保存失败' }
    const savedRaw = res.data && typeof res.data === 'object' ? res.data.name : res.data
    const saved = typeof savedRaw === 'string' && savedRaw.trim() ? savedRaw.trim() : name
    if (!isCustomSymptom(saved)) customSymptoms.value = [...customSymptoms.value, saved]
    customSymptomsLoaded.value = true
    return { ok: true, name: saved }
  } catch (e: any) {
    return { ok: false, message: e?.response?.data?.message || e?.message || '网络异常，请稍后重试' }
  }
}

/** 删除自定义症状（只删可选清单，历史记录里的取值保留） */
export async function removeCustomSymptom(name: string): Promise<CustomSymptomMutationResult> {
  const target = typeof name === 'string' ? name.trim() : ''
  if (!target) return { ok: false, message: '症状名称不能为空' }
  try {
    const res: any = await customSymptomApi.remove(target)
    if (!res || res.code !== 0) return { ok: false, message: (res && res.message) || '删除失败' }
    const key = symptomKey(target)
    customSymptoms.value = customSymptoms.value.filter((s) => symptomKey(s) !== key)
    customSymptomsLoaded.value = true
    return { ok: true, name: target }
  } catch (e: any) {
    return { ok: false, message: e?.response?.data?.message || e?.message || '网络异常，请稍后重试' }
  }
}