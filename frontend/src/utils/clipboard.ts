/**
 * 复制文本到剪贴板。
 *
 * 安全上下文（HTTPS / localhost）优先用 Clipboard API，并给 1.2 秒超时兜底；
 * NAS 常见的局域网 HTTP 页面没有 Clipboard API 或被浏览器拒绝，此时回退到隐藏 textarea +
 * document.execCommand('copy')，避免点了复制没有任何反应。成功与否由调用方反馈给用户。
 */
export async function copyTextToClipboard(text: string, timeoutMs = 1200): Promise<boolean> {
  if (!text) return false
  let ok = false
  try {
    if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      let timer: number | undefined
      try {
        ok = await Promise.race([
          navigator.clipboard.writeText(text).then(() => true),
          new Promise<boolean>((resolve) => {
            timer = window.setTimeout(() => resolve(false), timeoutMs)
          }),
        ])
      } finally {
        if (timer !== undefined) window.clearTimeout(timer)
      }
    }
  } catch {
    ok = false
  }
  if (ok) return true

  const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    ok = document.execCommand('copy')
    ta.remove()
  } catch {
    ok = false
  } finally {
    if (previousActive && typeof previousActive.focus === 'function') {
      try {
        previousActive.focus({ preventScroll: true })
      } catch {
        // 忽略失焦元素无法恢复焦点的情况
      }
    }
  }
  return ok
}