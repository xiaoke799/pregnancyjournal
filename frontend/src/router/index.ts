/** 孕程记 - 前端路由配置。 */

import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    children: [
      { path: '', name: 'dashboard', component: () => import('@/views/DashboardView.vue'), meta: { title: '首页' } },
      { path: 'record', name: 'record', component: () => import('@/views/RecordView.vue'), meta: { title: '记录' } },
      { path: 'postpartum', name: 'postpartum', component: () => import('@/views/PostpartumView.vue'), meta: { title: '月子' } },
      { path: 'calendar', redirect: '/record' },
      { path: 'album', name: 'album', component: () => import('@/views/AlbumView.vue'), meta: { title: '相册' } },
      { path: 'diary', name: 'diary', component: () => import('@/views/DiaryView.vue'), meta: { title: '日记' } },
      { path: 'checkup-schedule', name: 'checkup-schedule', component: () => import('@/views/CheckupScheduleView.vue'), meta: { title: '产检' } },
      { path: 'diet', name: 'diet', component: () => import('@/views/DietView.vue'), meta: { title: '饮食' } },
      { path: 'checklist', name: 'checklist', component: () => import('@/views/ChecklistView.vue'), meta: { title: '清单' } },
      { path: 'stats', name: 'stats', component: () => import('@/views/StatsView.vue'), meta: { title: '统计' } },
      { path: 'exercise-guide', name: 'exercise-guide', component: () => import('@/views/ExerciseGuideView.vue'), meta: { title: '运动指南' } },
      { path: 'weekly-detail', name: 'weekly-detail', component: () => import('@/views/WeeklyDetailView.vue'), meta: { title: '本周变化' } },
      { path: 'dose-plan', name: 'dose-plan', component: () => import('@/views/DosePlanView.vue'), meta: { title: '用药/补充' } },
      { path: 'reference', redirect: '/diet' },
      { path: 'settings', name: 'settings', component: () => import('@/views/SettingsView.vue'), meta: { title: '设置' } },
      { path: 'settings/network', name: 'settings-network', component: () => import('@/views/SettingsNetworkView.vue'), meta: { title: '组网与 Web 访问' } },
    ],
  },
  { path: '/contraction-timer', name: 'contraction-timer', component: () => import('@/views/ContractionTimerView.vue'), meta: { title: '宫缩计时', fullscreen: true } },
  { path: '/fetal-movement-counter', name: 'fetal-movement-counter', component: () => import('@/views/FetalMovementCounterView.vue'), meta: { title: '胎动计数', fullscreen: true } },
  // ⚠️ 2026-10-15 删除 /setup（初始设置向导）：审计确认它已是**孤儿路由** ——
  //    路由守卫改成「直接放行」之后，全项目没有任何入口能到它（包括首次安装），
  //    而它承担的「填孕期信息」已由「设置页 → 孕期管理」完整覆盖。
  //    页面组件与只服务它的 api/app-config.ts 一并删除。
  //
  // 🔴 兜底路由：未匹配的 hash 一律回首页。
  //    没有它时 `#/no-such-page` 不匹配任何路由 ⇒ RouterView 里什么都不渲染，
  //    `#app` 是 0 字符的纯白屏（真机实测），用户只会以为「应用挂了」，
  //    连个回得去的入口都没有。redirect 用函数形式，保留原路径到 query 便于排查。
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    redirect: (to) => ({ path: '/', query: to.fullPath === '/' ? undefined : { from: to.fullPath } }),
  },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

// 直接放行所有路由，不再检查设置状态
router.beforeEach(() => {
  return true
})

export default router
