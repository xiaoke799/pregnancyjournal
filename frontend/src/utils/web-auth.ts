/**
 * Web 访问前端会话状态（0.0.41）
 *
 * 统一网关访问：channel='gateway'，不需要登录页，沿用既有 NAS 网关身份；
 * 独立 Web 端口：channel='web'，未登录时 App 壳层只渲染登录页；登录后 csrf_token 放
 * sessionStorage（不落 localStorage），axios 写请求自动带 `X-PJ-CSRF` 头。
 *
 * 这里只用 fetch 访问公开的 /web-auth/status，不依赖 axios 实例，避免与 api/client.ts 循环引用。
 */
import { reactive } from 'vue'
import { getApiBase } from '@/utils/api-base'

export interface WebAuthState {
  loaded: boolean
  channel: 'unknown' | 'web' | 'gateway'
  authenticated: boolean
  isAdmin: boolean
  canManageWeb: boolean
  username: string
  publicMode: boolean
  publicOrigin: string
  runnable: boolean
  hasPassword: boolean
  disclaimerVersion: string
  disclaimerTitle: string
  disclaimerShort: string
  csrf: string
  statusError: string
  notice: string
}

const CSRF_STORAGE_KEY = 'pj_web_csrf'

export const webAuthState = reactive<WebAuthState>({
  loaded: false,
  channel: 'unknown',
  authenticated: false,
  isAdmin: false,
  canManageWeb: false,
  username: '',
  publicMode: false,
  publicOrigin: '',
  runnable: true,
  hasPassword: true,
  disclaimerVersion: '',
  disclaimerTitle: '',
  disclaimerShort: '仅用于家庭孕期记录与参考，不构成医疗建议；公网 HTTPS 反代、域名与防火墙由你自行配置并承担风险。紧急情况请立即就医。',
  csrf: '',
  statusError: '',
  notice: '',
})

function _storageGet(key: string): string {
  try { return window.sessionStorage.getItem(key) || '' } catch { return '' }
}
function _storageSet(key: string, val: string): void {
  try {
    if (val) window.sessionStorage.setItem(key, val)
    else window.sessionStorage.removeItem(key)
  } catch { /* 隐私模式下 sessionStorage 不可用：只保留内存态，刷新后重新登录即可 */ }
}

export function getCsrfToken(): string {
  const mem = webAuthState.csrf
  if (mem) return mem
  const stored = _storageGet(CSRF_STORAGE_KEY)
  if (stored) webAuthState.csrf = stored
  return stored
}

export function setCsrfToken(token: string): void {
  const t = typeof token === 'string' ? token : ''
  webAuthState.csrf = t
  _storageSet(CSRF_STORAGE_KEY, t)
}

export function clearCsrfToken(): void {
  webAuthState.csrf = ''
  _storageSet(CSRF_STORAGE_KEY, '')
}

function _applyCommon(d: any): void {
  webAuthState.isAdmin = !!d.is_admin
  webAuthState.canManageWeb = !!d.can_manage_web
  webAuthState.username = typeof d.username === 'string' ? d.username : ''
  webAuthState.publicMode = !!d.public_mode
  webAuthState.publicOrigin = typeof d.public_origin === 'string' ? d.public_origin : ''
  webAuthState.runnable = d.runnable !== false
  webAuthState.hasPassword = d.has_password !== false
  if (typeof d.disclaimer_version === 'string') webAuthState.disclaimerVersion = d.disclaimer_version
  if (typeof d.disclaimer_title === 'string') webAuthState.disclaimerTitle = d.disclaimer_title
  if (typeof d.disclaimer_short === 'string' && d.disclaimer_short) webAuthState.disclaimerShort = d.disclaimer_short
}

/** 拉取 /web-auth/status 并刷新全局状态；失败时保留「未知」并给出可重试错误，不假装已登录。 */
export async function refreshWebAuthStatus(): Promise<WebAuthState> {
  const base = getApiBase()
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  // 启动壳层/登录页重试都依赖这个接口：网络半开或反代挂住时必须能失败退出并给出「重试」，
  // 不能一直停在「正在检查访问状态…」
  const timer = controller ? setTimeout(() => controller.abort(), 15000) : null
  try {
    const res = await fetch(`${base}/web-auth/status`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    })
    const ct = (res.headers.get('content-type') || '').toLowerCase()
    let body: any = null
    if (ct.includes('application/json')) {
      try { body = await res.json() } catch { body = null }
    }
    if (!res.ok || !body || body.code !== 0 || !body.data || !body.data.channel) {
      throw new Error(`状态接口返回异常（HTTP ${res.status}）`)
    }
    const d = body.data
    _applyCommon(d)
    if (d.channel === 'web') {
      webAuthState.channel = 'web'
      webAuthState.authenticated = !!d.authenticated
      if (d.authenticated && typeof d.csrf_token === 'string' && d.csrf_token) {
        setCsrfToken(d.csrf_token)
        webAuthState.notice = ''
      } else if (!d.authenticated) {
        clearCsrfToken()
      }
    } else {
      webAuthState.channel = 'gateway'
      webAuthState.authenticated = d.authenticated !== false
      clearCsrfToken()
    }
    webAuthState.statusError = ''
    webAuthState.loaded = true
    return webAuthState
  } catch (e) {
    // 保留已知通道（例如 Web 登录页刷新时网络抖动仍显示登录页并给出重试提示）
    webAuthState.loaded = true
    webAuthState.statusError = e instanceof DOMException && e.name === 'AbortError'
      ? '检查访问状态超时，请检查网络后重试'
      : '无法连接服务，请检查网络后重试'
    if (webAuthState.channel !== 'web') {
      webAuthState.channel = 'unknown'
      webAuthState.authenticated = false
    } else {
      webAuthState.authenticated = false
      clearCsrfToken()
    }
    return webAuthState
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 登录成功：写回状态与 CSRF 令牌（Cookie 由服务端 HttpOnly Set-Cookie 写入，JS 读不到）。 */
export function applyLoginSuccess(d: any): void {
  if (!d || typeof d !== 'object') return
  if (typeof d.csrf_token === 'string' && d.csrf_token) setCsrfToken(d.csrf_token)
  webAuthState.channel = 'web'
  webAuthState.authenticated = true
  webAuthState.isAdmin = false
  webAuthState.canManageWeb = false
  webAuthState.username = '家庭访问'
  webAuthState.statusError = ''
  webAuthState.notice = ''
  webAuthState.loaded = true
}

/** 主动退出或被动过期：清掉 CSRF 与已登录态。 */
export function clearWebAuthSession(notice = ''): void {
  clearCsrfToken()
  if (webAuthState.channel === 'web') {
    webAuthState.authenticated = false
    webAuthState.isAdmin = false
    webAuthState.canManageWeb = false
    webAuthState.username = ''
  }
  webAuthState.notice = notice
}

/** axios 发现 Web 会话 401 时调用：让 App 壳层回到登录页。 */
export function expireWebAuthSession(): void {
  const wasAuthed = webAuthState.channel === 'web' && webAuthState.authenticated
  clearWebAuthSession('登录状态已失效，请重新输入访问密码')
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pj-web-auth-expired', { detail: { wasAuthed } }))
  }
}