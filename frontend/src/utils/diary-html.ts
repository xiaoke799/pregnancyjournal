/**
 * 日记富文本的 HTML 净化 —— **全前端唯一真源**（DOMPurify 白名单）。
 *
 * 【为什么单独抽出来】2026-12-11 审计 P3-4：同一份 `note` 字段，日记页走白名单
 * DOMPurify，而「添加记录 → 日记」编辑弹窗自己写了一段黑名单正则（删 `<script>`、
 * 删带引号的 `on*`、删带引号的 `javascript:`）再塞给 Tiptap。两套口径必然漂移，
 * 且黑名单本身可绕过：`<img src=x onerror=alert(1)>`（无引号）、
 * `<a href=javascript:alert(1)>`、实体编码的 `&#106;avascript:` 都能原样进去。
 * 日记内容可以来自导入的备份 JSON ⇒ 黑名单那一路是存储型 XSS 的入口。
 *
 * 🔴 不要在这里退回正则黑名单。要加标签就往白名单里加，并想清楚它能不能带脚本。
 */
import DOMPurify from 'dompurify'

const SANITIZE_TAGS = [
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'code', 'pre',
  'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'a', 'img', 'span', 'div',
]
const SANITIZE_ATTR = ['href', 'src', 'alt', 'title', 'class', 'target', 'rel', 'width', 'height']

// 图片一律走服务器 URL，不需要 data: URI。DOMPurify 默认允许 img 的 data:image/*，
// 而 `data:image/svg+xml,<svg onload=…>` 虽然现代浏览器在 <img> 里不执行脚本，
// 但留着这种字符串没有任何好处 —— 直接摘掉 src。
let hookInstalled = false
function ensureHook(): void {
  if (hookInstalled) return
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    if (el.tagName === 'IMG' && /^data:/i.test(el.getAttribute('src') || '')) {
      el.removeAttribute('src')
    }
  })
  hookInstalled = true
}

export function sanitizeDiaryHtml(s: string | null | undefined): string {
  ensureHook()
  return DOMPurify.sanitize(s || '', {
    ALLOWED_TAGS: SANITIZE_TAGS,
    ALLOWED_ATTR: SANITIZE_ATTR,
    // 这些即使出现在白名单外也必须删掉；style 留着可做覆盖式钓鱼/偷点击
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'svg', 'math', 'link', 'meta'],
    FORBID_ATTR: ['style', 'srcset', 'formaction', 'xlink:href'],
    ALLOW_DATA_ATTR: false,
    // 只放行 http(s) 与相对路径，杜绝 data:/blob: 以外的奇怪协议
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  })
}

/** 判断内容是否为富文本 HTML（旧日记为纯文本） */
export function isDiaryHtmlContent(s: string | null | undefined): boolean {
  return /<[a-z][\s\S]*>/i.test(s || '')
}