import { ref, onMounted, onUnmounted } from 'vue'
import { debounce } from '@/utils/debounce'

const MOBILE_BREAKPOINT = 768

function readViewport() {
  if (typeof window === 'undefined') return { w: 0, h: 0 }
  const w = Number(window.innerWidth)
  const h = Number(window.innerHeight)
  return {
    w: Number.isFinite(w) && w > 0 ? w : 0,
    h: Number.isFinite(h) && h > 0 ? h : 0,
  }
}

export function useResize(callback?: (width: number, height: number) => void, delay: number = 150) {
  const initial = readViewport()
  const width = ref(initial.w)
  const height = ref(initial.h)
  const isMobile = ref(width.value < MOBILE_BREAKPOINT)

  const debouncedHandler = debounce(() => {
    const { w, h } = readViewport()
    width.value = w
    height.value = h
    isMobile.value = w < MOBILE_BREAKPOINT
    if (typeof callback === 'function') callback(w, h)
  }, delay)

  function syncNow() {
    const { w, h } = readViewport()
    width.value = w
    height.value = h
    isMobile.value = w < MOBILE_BREAKPOINT
  }

  onMounted(() => {
    // ⚠️ 挂载时先立即重算一次。个别 WebView / 厂商浏览器首屏拿到的 innerWidth 不可靠
    // （或被嵌入 iframe、容器时初值不对），若只等 resize 事件，手机上可能被误判为桌面端
    // 而渲染出侧边栏（而不是底部 tab 栏），窄屏布局直接崩坏。
    if (typeof window === 'undefined') return
    syncNow()
    window.addEventListener('resize', debouncedHandler)
  })

  onUnmounted(() => {
    // 先对掉还在防抖队列里的回调：只 removeEventListener 不会取消已排定的 setTimeout，
    // 组件卸载后 150ms 仍会写已销毁的 ref / 调用已卸载页面的回调。
    debouncedHandler.cancel()
    if (typeof window !== 'undefined') window.removeEventListener('resize', debouncedHandler)
  })

  return {
    width,
    height,
    isMobile,
  }
}