/**
 * 把「页面」滚回顶部。
 *
 * ⚠️ 本项目的滚动条**不在 window 上** —— 它挂在 MainLayout 的内容容器里
 *    （`MainLayout.vue` 的 `overflow-y: auto`），所以 `window.scrollTo(0, 0)`
 *    在这儿是彻底的空转：不报错、也没动静（本项目最烦的那种"静默无效"）。
 *
 * 做法：从给定元素往上找第一个真正能滚的祖先；都找不到才退回 window。
 * 传页面的根元素（ref）即可，不必知道布局层叫什么类名。
 */
function normalizeBehavior(behavior: ScrollBehavior): ScrollBehavior {
  return behavior === 'smooth' || behavior === 'auto' ? behavior : 'auto'
}

function scrollElementToTop(el: HTMLElement, behavior: ScrollBehavior): void {
  try {
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, behavior })
    } else {
      el.scrollTop = 0
    }
  } catch {
    try { el.scrollTop = 0 } catch { /* 不可滚动的宿主元素：忽略 */ }
  }
}

export function scrollPageToTop(from?: HTMLElement | null, behavior: ScrollBehavior = 'smooth') {
  const safeBehavior = normalizeBehavior(behavior)
  let el: HTMLElement | null = from && from.nodeType === 1 ? from : null
  while (el) {
    let oy = ''
    try {
      oy = typeof getComputedStyle === 'function' ? getComputedStyle(el).overflowY : ''
    } catch {
      oy = ''
    }
    if (oy === 'auto' || oy === 'scroll') {
      scrollElementToTop(el, safeBehavior)
      return
    }
    el = el.parentElement
  }
  if (typeof window === 'undefined') return
  try {
    const w = window as any
    if (typeof w.scrollTo === 'function') w.scrollTo({ top: 0, behavior: safeBehavior })
    else w.scrollTo(0, 0)
  } catch {
    try { (window as any).scrollTo(0, 0) } catch { /* 非浏览器宿主：忽略 */ }
  }
}