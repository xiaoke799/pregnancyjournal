/** 运行时推导 API 根路径。
 *
 * 生产（FnOS 统一网关）：页面位于 /app/pregnancyjournal[/...]，
 * API 在 <网关前缀>/api/v1。直接从 location.pathname 提取 /app/<appname>
 * 前缀，兼容入口 URL 有无尾斜杠两种情况（无尾斜杠时相对路径解析会丢前缀）。
 *
 * 开发（vite dev server）：页面在 /，返回 /api/v1（由 vite proxy 转发）。
 */
export function getApiBase(): string {
  if (typeof window === 'undefined' || !window.location) return '/api/v1'
  const pathname = window.location.pathname
  if (typeof pathname !== 'string') return '/api/v1'
  const m = pathname.match(/^(\/app\/[^/]+)/)
  return m ? `${m[1]}/api/v1` : '/api/v1'
}

/**
 * 把单个 ID / 日期编码成安全的 URL 路径段。
 *
 * - 只接受 string / 有限 number，其余（null/undefined/布尔/对象/NaN/Infinity）返回空串；
 * - `a/b?c#d` 编成 `a%2Fb%3Fc%23d`，不会注入额外路径段或查询串；
 * - 孤立代理项（坏 unicode）不抛 URIError，替换为 U+FFFD 后再编码。
 */
export function encodeApiPathSegment(value: unknown): string {
  const raw = typeof value === 'string'
    ? value
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : ''
  if (!raw) return ''
  try {
    return encodeURIComponent(raw)
  } catch {
    return encodeURIComponent(raw.replace(/[\uD800-\uDFFF]/g, '\uFFFD'))
  }
}