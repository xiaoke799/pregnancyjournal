/** 孕程记 - 全局应用状态 Store。 */

import { defineStore } from 'pinia'
import { computed, ref, onScopeDispose } from 'vue'

export const useAppStore = defineStore('app', () => {
  const sidebarCollapsed = ref(false)

  // ===== 深色模式 =====
  // themeMode：用户选择（浅色 / 深色 / 跟随系统）。实际是否深色由 App.vue 按
  // 「mode==='dark' 或 (mode==='system' 且系统偏好深色)」算 effectiveDark 后落到 DOM。
  // ⚠️ 持久化到 localStorage：刷新后不丢；首次进入读不到时默认 'system'（跟系统走最省心）。
  type ThemeMode = 'light' | 'dark' | 'system'
  const THEME_KEY = 'pj-theme-mode'
  const isThemeMode = (v: unknown): v is ThemeMode => v === 'light' || v === 'dark' || v === 'system'
  const readStored = (): ThemeMode => {
    try {
      const v = localStorage.getItem(THEME_KEY)
      if (isThemeMode(v)) return v
    } catch { /* 隐私模式 / 无 localStorage 时静默回落 */ }
    return 'system'
  }
  const themeMode = ref<ThemeMode>(readStored())

  function setThemeMode(mode: ThemeMode) {
    // 运行时只接受白名单值：非法值（旧缓存/脚本传参）不写状态也不污染 localStorage
    if (!isThemeMode(mode)) return
    themeMode.value = mode
    try { localStorage.setItem(THEME_KEY, mode) } catch { /* 同上 */ }
  }

  // ===== 实际是否深色（effectiveDark）=====
  // ⚠️ 放在 store 而不是 App.vue：图表是 canvas 渲染，**不吃 CSS 变量**，
  //    必须让它们也能读到「当前是否深色」，否则深色下坐标轴/标签是深字压深底、看不见。
  //    App.vue 仍负责把这个值落到 <html> 的 dark 类上（激活 variables.css 那套变量）。
  const systemDark = ref(false)
  let themeMql: MediaQueryList | null = null
  function onThemeMql(e: MediaQueryListEvent) { systemDark.value = !!e && !!e.matches }

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      themeMql = window.matchMedia('(prefers-color-scheme: dark)')
      systemDark.value = !!(themeMql && themeMql.matches)
      // 旧浏览器没有 addEventListener → 兼容写法
      if (themeMql && typeof themeMql.addEventListener === 'function') themeMql.addEventListener('change', onThemeMql)
      else if (themeMql && typeof (themeMql as any).addListener === 'function') (themeMql as any).addListener(onThemeMql)
    } catch {
      themeMql = null
      systemDark.value = false
    }
  }
  onScopeDispose(() => {
    if (!themeMql) return
    try {
      if (typeof themeMql.removeEventListener === 'function') themeMql.removeEventListener('change', onThemeMql)
      else if (typeof (themeMql as any).removeListener === 'function') (themeMql as any).removeListener(onThemeMql)
    } catch { /* 监听器已随宿主销毁：忽略 */ }
  })

  const effectiveDark = computed(() =>
    themeMode.value === 'dark' || (themeMode.value === 'system' && systemDark.value),
  )

  function toggleSidebar() {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  return {
    sidebarCollapsed,
    themeMode,
    effectiveDark,
    setThemeMode,
    toggleSidebar,
  }
})