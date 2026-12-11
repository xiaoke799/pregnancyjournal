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
export function scrollPageToTop(from?: HTMLElement | null, behavior: ScrollBehavior = 'smooth') {
  let el: HTMLElement | null = from || null
  while (el) {
    const oy = getComputedStyle(el).overflowY
    if (oy === 'auto' || oy === 'scroll') {
      el.scrollTo({ top: 0, behavior })
      return
    }
    el = el.parentElement
  }
  window.scrollTo({ top: 0, behavior })
}