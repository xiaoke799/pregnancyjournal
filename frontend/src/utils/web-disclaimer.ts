/** 读取后端唯一真源的免责声明（公开接口，无需登录；登录页与设置页共用）。 */
import { getApiBase } from '@/utils/api-base'

export interface DisclaimerSection {
  title: string
  paragraphs: string[]
}
export interface DisclaimerDoc {
  version: string
  title: string
  short: string
  sections: DisclaimerSection[]
}

export async function fetchDisclaimerDoc(): Promise<DisclaimerDoc> {
  const base = getApiBase()
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  // 免责声明是打开弹窗/登录页时必经的公开接口：网络卡住时 15 秒中止，调用方展示错误与重试入口
  const timer = controller ? setTimeout(() => controller.abort(), 15000) : null
  let res: Response
  try {
    res = await fetch(`${base}/web-auth/disclaimer`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw new Error('读取免责声明超时，请检查网络后重试')
    throw new Error('读取免责声明失败，请检查网络后重试')
  } finally {
    if (timer) clearTimeout(timer)
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (!res.ok || !ct.includes('application/json')) throw new Error('读取免责声明失败，请稍后重试')
  const body = await res.json()
  const d = body && body.code === 0 ? body.data : null
  if (!d || !Array.isArray(d.sections)) throw new Error('免责声明格式异常')
  return d as DisclaimerDoc
}