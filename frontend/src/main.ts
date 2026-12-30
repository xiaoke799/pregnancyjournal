import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './styles/global.css'
import './styles/record-stats.css'

import logger from './utils/logger'

// 首屏加载超过 8 秒就把启动提示换一下，免得用户以为卡死了（R-3：从 index.html 内联脚本迁出，配合 CSP script-src 'self'）。
// Vue 挂载后 #boot-splash 会被移除，届时取不到节点，什么都不做。
setTimeout(() => {
  const tip = document.querySelector('#boot-splash .boot-tip')
  if (tip) tip.textContent = '加载较慢，请稍候…'
}, 8000)

/** 全局错误/日志路径上的任意值安全转文本：对象 toString 抛错、Symbol 等都不能二次炸掉日志。 */
function safeErrText(value: unknown): string {
  try {
    if (typeof value === 'string') return value
    if (value instanceof Error) return value.message || value.name || 'Error'
    return String(value)
  } catch {
    return '[不可序列化值]'
  }
}

function safeStack(value: unknown, max: number): string | undefined {
  try {
    if (value && typeof value === 'object') {
      const stack = (value as any).stack
      if (typeof stack === 'string') return stack.substring(0, max)
    }
  } catch { /* 读取 stack 抛错（代理/宿主对象）：忽略 */ }
  return undefined
}

function safeProp(obj: any, key: string): string {
  try {
    const v = obj && obj[key]
    return typeof v === 'string' ? v : ''
  } catch {
    return ''
  }
}

const app = createApp(App)
const pinia = createPinia()

// ============ 全局错误捕获 ============
app.config.errorHandler = (err, instance, info) => {
  let component = 'unknown'
  try {
    const opts: any = instance && instance.$options
    component = opts && (opts.__name || opts.name) ? safeErrText(opts.__name || opts.name) : 'unknown'
  } catch { /* 组件实例代理不可读 */ }
  logger.error('组件', `Vue渲染异常: ${safeErrText(info)}`, {
    message: safeErrText(err),
    stack: safeStack(err, 300),
    component: component.substring(0, 80),
  })
}

// 全局未捕获 Promise 异常
window.addEventListener('unhandledrejection', (event) => {
  try { event.preventDefault() } catch { /* 非标准事件对象 */ }
  const reason = event ? event.reason : undefined
  logger.error('Promise', '未处理的Promise拒绝', {
    reason: safeErrText(reason),
    stack: safeStack(reason, 200),
  })
})

// 全局 JS 运行时错误
window.addEventListener('error', (event) => {
  // ResizeObserver 循环通知是浏览器保护机制，不影响功能，忽略
  const msg = safeProp(event, 'message')
  if (msg.includes('ResizeObserver loop')) {
    try { event.stopImmediatePropagation() } catch { /* 忽略 */ }
    return
  }
  // 资源加载错误（图片、脚本等）单独处理，级别降低
  const target = event && event.target
  if (target && target !== window) {
    logger.warn('资源', `加载失败: ${safeProp(target, 'src') || msg}`)
    return
  }
  logger.error('运行时', msg, { filename: safeProp(event, 'filename'), lineno: event && event.lineno })
})

// BFCache 处理：防止页面离开时 WebSocket 断开后无法恢复
window.addEventListener('pageshow', (event) => {
  if (event && event.persisted) {
    logger.info('页面', '从 Back-Forward Cache 恢复')
  }
})
window.addEventListener('pagehide', (event) => {
  if (event && event.persisted) {
    logger.debug('页面', '进入 Back-Forward Cache（WebSocket 可能被挂起）')
  }
})

// 记录应用启动。版本号由 vite.config.ts 从包根 manifest 注入（见 define）。
// 兜底用 '0.0.0' 而不是某个真实版本号 —— 宁可显示"未知"，也不要谎报成旧版本。
const ua = (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string')
  ? navigator.userAgent
  : ''
logger.info('启动', `孕程记 v${import.meta.env.VITE_APP_VERSION || '0.0.0'} 已加载`, {
  sessionId: logger.getSessionId(),
  userAgent: ua.substring(0, 80),
})

app.use(pinia)
app.use(router)
app.mount('#app')