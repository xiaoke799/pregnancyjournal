/** 孕程记 - Axios 实例（统一请求/响应拦截）。
 *
 * 前端通过飞牛统一网关访问后端：页面挂在 /app/pregnancyjournal，接口走 <base>/api/v1，
 * 网关把同名前缀的请求转给应用自己的 app.sock（不再经过 CGI，2026-12 起官方已移除该方案）。
 * 开发环境通过 Vite 代理，生产环境通过 getApiBase() 取到的同源前缀。
 * 使用相对路径，自动适配开发和生产环境。
 */

import axios from 'axios'
import type { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios'
import type { ApiResponse } from '@/types'
import logger from '@/utils/logger'
import { getApiBase } from '@/utils/api-base'
import { getCsrfToken, webAuthState, expireWebAuthSession } from '@/utils/web-auth'

/** 飞牛网关拦截时的响应体（与应用自身的 `code/message` 不是一套） */
interface GatewayErrorBody {
  errno: number
  errmsg?: string
}

const AUTH_LOST_MESSAGE = '登录状态已失效：请刷新页面重新登录后再试'
const BAD_PAYLOAD_MESSAGE = '服务端返回格式异常：请刷新页面或重新登录后再试'
const AUTH_LOST_RE = /invalid token|unauthoriz|token expired|未登录|登录已?过期|重新登录/i

/** 从错误响应体里提取可读原因：JSON message/errmsg 或网关纯文本鉴权失败；其它形态不回显原始串。 */
function errorDataMessage(data: unknown): string {
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim()
    if (typeof rec.errmsg === 'string' && rec.errmsg.trim()) return rec.errmsg.trim()
  }
  const dataType = typeof data
  if (dataType === 'string') {
    const text = (data as string).trim()
    if (AUTH_LOST_RE.test(text)) {
      return AUTH_LOST_MESSAGE
    }
  }
  return ''
}

/**
 * 「响应已被拦截器解包」的类型声明。
 *
 * 【为什么需要】响应拦截器（见下方 `interceptors.response.use`）把 `AxiosResponse`
 * 直接换成了 `ApiResponse` —— 运行时是真的解包了。但 axios 的类型里
 * `client.get()` 的返回值仍按 `Promise<AxiosResponse<T>>` 算，于是**调用侧每写一次
 * `res.code` 就报一个类型错误**。本项目因此长期挂着 15 个类型错误，
 * 后果不是"只是难看"：**新出现的真错误会被这堆常驻噪音淹掉**（2026-09-30 之前没人发现）。
 *
 * 这里把实例的方法返回类型如实改成 `ApiResponse<T>`，与运行时对齐。
 * ⚠️ 全项目没有任何地方依赖 `AxiosResponse.status / headers`（已 grep 确认），
 *    所以这样标注不会掩盖真实用法；真要看响应头请另建原生 axios 实例。
 * ⚠️ 用 `Omit` 摘掉 axios 原有方法再交叉，是为了**避免重载并存导致原签名优先**。
 */
type UnwrappedApiClient = {
  request<T = any>(config: AxiosRequestConfig): Promise<ApiResponse<T>>
  get<T = any>(url: string, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
  delete<T = any>(url: string, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
  head<T = any>(url: string, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
  options<T = any>(url: string, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
  post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
  put<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
  patch<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<ApiResponse<T>>
}

type ApiClient = Omit<AxiosInstance, 'request' | 'get' | 'delete' | 'head' | 'options' | 'post' | 'put' | 'patch'>
  & UnwrappedApiClient

// baseURL 不能用 './api/v1' 之类的相对路径：入口 URL 无尾斜杠时
// （/app/pregnancyjournal）相对解析会丢掉前缀变成 /app/api/v1，
// 请求会打到飞牛系统 API 上（返回 401 {errno:8192, errmsg:"参数错误"}）。
const client = axios.create({
  baseURL: getApiBase(),
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
}) as ApiClient

// 请求拦截
client.interceptors.request.use(
  (config) => {
    // 调试级别记录所有请求
    logger.debug('HTTP', `${config.method?.toUpperCase()} ${config.url}`, {
      params: config.params,
    })
    // 独立 Web 会话：所有写请求带会话级 CSRF 令牌头（登录接口此时还没有令牌，无需带）。
    // 统一网关通道没有该令牌，不附加任何头，保持既有行为不变。
    if (webAuthState.channel === 'web' && !['get', 'head', 'options'].includes(String(config.method || 'get').toLowerCase())) {
      const token = getCsrfToken()
      if (token) {
        try {
          if (config.headers && typeof (config.headers as any).set === 'function') {
            (config.headers as any).set('X-PJ-CSRF', token)
          } else {
            config.headers = config.headers || ({} as any)
            ;(config.headers as any)['X-PJ-CSRF'] = token
          }
        } catch { /* 头写入失败让后端 403 兜底，不在这里抛错 */ }
      }
    }
    return config
  },
  (error) => {
    const message = error && typeof error === 'object' && typeof error.message === 'string'
      ? error.message
      : String(error ?? '未知错误')
    logger.error('HTTP', '请求拦截器错误', { message })
    return Promise.reject(error instanceof Error ? error : new Error(message))
  }
)

// 响应拦截 - 增强错误处理
// ⚠️ 返回类型必须放宽为 `any`：这里**故意**把 AxiosResponse 换成 ApiResponse，
//    而 axios 的 InterceptorManager 仍按 AxiosResponse 校验（见上方 UnwrappedApiClient 注释）。
client.interceptors.response.use(
  (response: AxiosResponse<ApiResponse<any> | GatewayErrorBody | string>): any => {
    const data = response.data
    // 🔴 网关鉴权失败回的是**纯文本**（真机见过 13 字节的 `invalid token`），不是 JSON。
    //    原先这里当成正常响应返回 ⇒ 调用方拿到 `undefined`，把 undefined 当「空列表」，
    //    九个页面一起显示「暂无清单数据 / 还没有日记 / 0/0 已完成产检」——
    //    数据一条没丢，但用户会以为恢复/升级把数据清了（2026-12-08 真机整页刷新后就是这样）。
    //    宁可让每个页面报「登录已失效」，也不要让它静默显示空。
    if (typeof data === 'string'
      && AUTH_LOST_RE.test(data)) {
      return Promise.reject(new Error(AUTH_LOST_MESSAGE))
    }
    // FnOS 网关层拦截（非应用自身响应）
    if (data && typeof (data as GatewayErrorBody).errno === 'number') {
      return Promise.reject(new Error((data as GatewayErrorBody).errmsg || '网关拦截'))
    }
    if (data && typeof (data as ApiResponse<any>).code === 'number' && (data as ApiResponse<any>).code !== 0) {
      return Promise.reject(new Error((data as ApiResponse<any>).message || '请求失败'))
    }
    // 非 JSON / 空响应 / 缺 code 的对象不能当成功返回：否则调用方会把空响应当成空列表，
    // 页面静默显示「暂无数据」。网关登录页 HTML、代理空响应都走这一条。
    const rawText: unknown = data
    if (typeof rawText === 'string') {
      return Promise.reject(new Error(rawText.trim() ? BAD_PAYLOAD_MESSAGE : '服务端返回为空，请稍后重试'))
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)
      || typeof (data as ApiResponse<any>).code !== 'number') {
      return Promise.reject(new Error(BAD_PAYLOAD_MESSAGE))
    }
    return data
  },
  (error: Error & {
    code?: string
    response?: { status: number; data?: unknown }
    request?: unknown
    config?: { url?: string }
  }): Promise<never> => {
    // axios / 自定义拦截器可能 reject 非 Error（字符串、null、对象）：不能在后面对 .code/.response 取值时二次崩掉
    const rawError: unknown = error
    if (!rawError || typeof rawError !== 'object') {
      const raw = typeof rawError === 'string' && rawError.trim() ? rawError.trim().slice(0, 200) : '请求失败'
      const wrapped = new Error(raw)
      logger.error('HTTP', '请求异常', { message: raw })
      return Promise.reject(wrapped)
    }
    // 🔴 长任务（备份 / 恢复，见 api/export.ts 的 LONG_TASK_TIMEOUT）超时后**服务端仍在跑**。
    //    axios 的原文 "timeout of 30000ms exceeded" 会让用户以为失败并再点一次；
    //    /restore-latest 是整库覆盖，重复触发就是并发恢复。必须把这条语义说清楚。
    //    三种表现都要翻成同一句（2026-12-11 审计 P1-1）：
    //      · ECONNABORTED —— 前端自己的定时器到点（axios 超时）；
    //      · ERR_NETWORK / ECONNRESET —— 网关 300s 读超时先把连接掐了，此时后端还在复制文件，
    //        前端拿到的是「网络错误」，旧代码不认这个 code，用户看到的是笼统的「网络错误」。
    if (
      error.code === 'ECONNABORTED' ||
      error.code === 'ERR_NETWORK' ||
      error.code === 'ECONNRESET'
    ) {
      error.message = '请求超时：服务端可能仍在处理，请勿重复操作，稍后刷新查看结果'
    }
    if (error.response) {
      const status = error.response.status
      const data = error.response.data
      const dataMsg = errorDataMessage(data)
      const dataObj = data && typeof data === 'object' ? data as Record<string, unknown> : null

      // 让前端 catch 拿到后端给出的可读原因（如「需要管理员权限：该操作会影响全部数据，
      // 仅管理员可执行」），而不是 axios 默认的 "Request failed with status code 403"。
      // 纯文本 401（网关 invalid token）也翻成统一中文，否则用户只看到英文 axios 原文。
      if (dataMsg) error.message = dataMsg

      // 使用结构化日志记录
      const logPayload = { status, message: dataMsg || error.message, url: error.config?.url }
      switch (status) {
        case 400:
          logger.warn('HTTP', '请求参数错误', logPayload)
          break
        case 401: {
          const isFnOS = !!dataObj && typeof dataObj.errno === 'number'
          const msg = isFnOS
            ? (typeof dataObj.errmsg === 'string' ? dataObj.errmsg : '')
            : (dataMsg || error.message)
          logger.warn('HTTP', isFnOS ? 'FnOS网关未授权' : '应用未授权', { ...logPayload, message: msg })
          // 独立 Web 会话过期/被踢：清本地 CSRF 并让 App 壳层切回登录页；登录接口自身的 401 不触发。
          if (webAuthState.channel === 'web') {
            const reqUrl = String(error.config?.url || '')
            if (!reqUrl.includes('/web-auth/login') && !reqUrl.includes('/web-auth/status')) {
              expireWebAuthSession()
            }
          }
          break
        }
        case 403:
          logger.warn('HTTP', '无权限访问', logPayload)
          break
        case 404:
          logger.warn('HTTP', '资源不存在', logPayload)
          break
        case 422:
          logger.warn('HTTP', '表单验证错误', logPayload)
          break
        case 500:
          logger.error('HTTP', '服务器内部错误', logPayload)
          break
        case 502:
        case 503:
        case 504:
          logger.error('HTTP', '服务不可用', logPayload)
          break
        default:
          logger.warn('HTTP', `请求失败 [${status}]`, logPayload)
      }
    } else if (error.request) {
      logger.error('HTTP', '网络连接失败', { message: error.message })
    } else {
      logger.error('HTTP', '请求配置错误', { message: error.message })
    }

    return Promise.reject(error)
  }
)

export default client
