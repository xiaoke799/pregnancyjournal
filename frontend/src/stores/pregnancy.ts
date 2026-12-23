/** 孕程记 - 孕期状态 Store（支持实时修正）。 */

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { pregnancyApi } from '@/api/pregnancy'
import { calculateGestationalAge, calculateGestationalAgeFromDueDate, type GestationalAge } from '@/utils/gestational'
import type { Pregnancy } from '@/types'

function fallbackGestationalAge(p: Pregnancy | null): GestationalAge | null {
  if (!p) return null
  // 与 realtimeGestationalAge/useGestationalAge 同口径：预产期优先，其次末次月经
  if (p.due_date) return calculateGestationalAgeFromDueDate(p.due_date)
  if (p.last_period_date) return calculateGestationalAge(p.last_period_date)
  return null
}

function stageKeyFor(totalDays: number, daysUntilDue: number, weeks: number): GestationalAge['stageKey'] {
  if (totalDays < 0) return 'preparing'
  if (daysUntilDue < 0) return 'nursing'
  if (weeks >= 28) return 'late'
  if (weeks >= 14) return 'mid'
  return 'early'
}

export const usePregnancyStore = defineStore('pregnancy', () => {
  const currentPregnancy = ref<Pregnancy | null>(null)
  /** 后端缓存的孕周数据（API 返回值，非实时） */
  const gestationalAge = ref<GestationalAge | null>(null)
  const loading = ref(false)
  /** 最近一次档案拉取是否因网络/服务异常失败（≠「真的没有活跃档案」，页面靠它别把失败显示成空） */
  const loadError = ref(false)

  const isActive = computed(() => !!currentPregnancy.value)

  /**
   * 实时孕周计算：基于当前时间 + 预产期/LMP 实时计算。
   * 与 gestationalAge（API 缓存）不同，此值每秒都在变化。
   */
  const realtimeGestationalAge = computed(() => {
    const p = currentPregnancy.value
    if (!p) return null
    // 优先从预产期实时计算
    if (p.due_date) {
      return calculateGestationalAgeFromDueDate(p.due_date)
    }
    // 其次从 LMP 计算
    if (p.last_period_date) {
      return calculateGestationalAge(p.last_period_date)
    }
    return null
  })

  /**
   * 并发去重：只合并「同时在飞」的请求。
   *
   * 为什么需要：应用启动时 App.vue 会预取一次，紧接着首页组件挂载时也会调一次，
   * 没有这层保护就会把同一个请求打两遍 —— 首屏本来就慢，不能再翻倍。
   *
   * ⚠️ 它**只**合并并发请求：任务完成后 _inflight 立刻清空，所以
   * 「改预产期 / 切档案 / 建档完成」之后的刷新照常会真的发请求，不受影响。
   */
  let _inflight: Promise<void> | null = null
  // 请求代际：切档案/清空后，旧请求即便更晚返回也不许覆盖新档案
  let _gen = 0

  async function fetchActivePregnancy(): Promise<void> {
    if (_inflight) return _inflight
    const gen = _gen
    const task = (async () => {
      loading.value = true
      try {
        const res = await pregnancyApi.getActive()
        if (gen !== _gen) return
        loadError.value = false
        if (res && res.code === 0 && res.data) {
          currentPregnancy.value = res.data
          await fetchGestationalAge(gen)
        } else {
          currentPregnancy.value = null
          gestationalAge.value = null
        }
      } catch (e: any) {
        if (gen !== _gen) return
        // 后端「没有活跃的孕期档案」也是 code!=0 → 拦截器 reject；那属于「真没档案」，不算加载失败。
        // 其余（超时/断网/5xx）记 loadError，页面才能区分「没档案」与「没拉到」（L-058 同类陷阱）。
        loadError.value = !/没有活跃/.test(String(e?.message || ''))
        currentPregnancy.value = null
        gestationalAge.value = null
      } finally {
        if (gen === _gen) loading.value = false
      }
    })()
    _inflight = task
    try {
      return await task
    } finally {
      if (_inflight === task) _inflight = null
    }
  }

  async function fetchGestationalAge(expectedGen: number = _gen) {
    try {
      const res = await pregnancyApi.getGestationalAge()
      if (expectedGen !== _gen) return
      const d: any = res && res.code === 0 ? res.data : null
      const weeks = Number(d?.weeks)
      const days = Number(d?.days)
      if (d && Number.isFinite(weeks) && Number.isFinite(days)
        && weeks >= 0 && weeks <= 60 && days >= 0 && days <= 6) {
        const rawTotal = Number(d.total_days)
        const rawDue = Number(d.days_until_due)
        const totalDays = Number.isFinite(rawTotal) ? rawTotal : Math.floor(weeks) * 7 + Math.floor(days)
        const daysUntilDue = Number.isFinite(rawDue) ? rawDue : 0
        gestationalAge.value = {
          weeks: Math.floor(weeks),
          days: Math.floor(days),
          totalDays,
          daysUntilDue,
          trimester: typeof d.trimester === 'string' ? d.trimester : '',
          stageKey: stageKeyFor(totalDays, daysUntilDue, Math.floor(weeks)),
          isOverdue: daysUntilDue < 0,
          isPrePregnancy: totalDays < 0,
        }
        return
      }
      // 响应缺字段/非法（例如 code!=0 或脏数值）→ 与 API 失败同样走前端兜底，且不保留上一份档案的旧值
      gestationalAge.value = fallbackGestationalAge(currentPregnancy.value)
    } catch {
      if (expectedGen !== _gen) return
      // fallback 前端计算：优先预产期，其次 LMP；两者都无效则清空，避免旧档案孕周串到新档案
      gestationalAge.value = fallbackGestationalAge(currentPregnancy.value)
    }
  }

  async function activatePregnancy(id: string) {
    const cleanId = typeof id === 'string' ? id.trim() : ''
    if (!cleanId) throw new Error('缺少孕期档案 ID')
    await pregnancyApi.activate(cleanId)
    // 切档案后废掉旧请求：避免激活前发出的 getActive 晚到把 currentPregnancy 覆盖回旧档案
    _gen++
    _inflight = null
    loading.value = false
    await fetchActivePregnancy()
  }

  function clearState() {
    _gen++
    _inflight = null
    loading.value = false
    currentPregnancy.value = null
    gestationalAge.value = null
    loadError.value = false
  }

  return {
    currentPregnancy,
    /** @deprecated 建议使用 composables/useGestationalAge 中的实时版本 */
    gestationalAge,
    /** 实时计算的孕周数据（响应式，基于当前时间） */
    realtimeGestationalAge,
    loading,
    loadError,
    isActive,
    fetchActivePregnancy,
    fetchGestationalAge,
    activatePregnancy,
    clearState,
  }
})