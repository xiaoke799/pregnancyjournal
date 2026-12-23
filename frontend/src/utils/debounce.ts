const MAX_DELAY_MS = 2147483647
const DEFAULT_DELAY_MS = 300

/** 延迟参数归一：负数/NaN/Infinity 回落默认值，小数取整并封顶 setTimeout 32 位上限。 */
function normalizeDelay(delay: number): number {
  if (!Number.isFinite(delay) || delay < 0) return DEFAULT_DELAY_MS
  return Math.min(Math.floor(delay), MAX_DELAY_MS)
}

export interface Debounced<T extends (...args: any[]) => any> {
  (this: any, ...args: Parameters<T>): void
  /** 取消尚未执行的调用（组件卸载/销毁时清理定时器）。 */
  cancel: () => void
}

export function debounce<T extends (...args: any[]) => any>(
  fn: T,
  delay: number = DEFAULT_DELAY_MS
): Debounced<T> {
  if (typeof fn !== 'function') throw new TypeError('debounce 需要函数')
  const ms = normalizeDelay(delay)
  let timer: ReturnType<typeof setTimeout> | null = null
  const wrapped = function (this: any, ...args: Parameters<T>) {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      fn.apply(this, args)
    }, ms)
  } as Debounced<T>
  wrapped.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  return wrapped
}

export interface Throttled<T extends (...args: any[]) => any> {
  (this: any, ...args: Parameters<T>): void
  /** 取消冷却定时器并立即恢复可触发状态。 */
  cancel: () => void
}

export function throttle<T extends (...args: any[]) => any>(
  fn: T,
  limit: number = DEFAULT_DELAY_MS
): Throttled<T> {
  if (typeof fn !== 'function') throw new TypeError('throttle 需要函数')
  const ms = normalizeDelay(limit)
  let inThrottle = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const wrapped = function (this: any, ...args: Parameters<T>) {
    if (inThrottle) return
    inThrottle = true
    timer = setTimeout(() => {
      timer = null
      inThrottle = false
    }, ms)
    fn.apply(this, args)
  } as Throttled<T>
  wrapped.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    inThrottle = false
  }
  return wrapped
}