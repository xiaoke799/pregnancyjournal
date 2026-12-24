/** 孕程记 - 推送（企业微信 / 飞书）API */

import client from './client'

export type PushChannelKey = 'wecom' | 'feishu' | 'dingtalk' | 'bark'

export interface PushChannelConfig {
  channel: PushChannelKey
  name: string
  needs_secret: boolean
  url_placeholder: string
  configured: boolean
  webhook_url_masked: string
  enabled: boolean
  push_checkup: boolean
  push_daily: boolean
  push_reminder: boolean
  /** 用药 / 营养补充到点提醒（独立于每日看板，按方案时间点单独推） */
  push_dose: boolean
  push_time: string
  secret_set?: boolean
  status?: { success: boolean; message: string }
}

/** 手动产检提醒的入参（后端从 query 读取，不是 body） */
export interface PushCheckupReminder {
  /** 产检名称，如「NT 检查」；后端缺省会用「产检」 */
  checkup_name: string
  /** 孕周 */
  gestational_week?: number
  /** 计划日期，如 2026-10-01 */
  checkup_date?: string
  /** 检查项目，多个用顿号/逗号分隔 */
  items?: string
}

export interface PushPrefs {
  enabled?: boolean
  push_checkup?: boolean
  push_daily?: boolean
  push_reminder?: boolean
  /** 用药 / 补充提醒：到点单独推，不并进每日看板 */
  push_dose?: boolean
  push_time?: string
  secret?: string
  webhook_url?: string
}

export const pushApi = {
  /** 所有渠道的配置摘要 + 状态 */
  getChannels: () => client.get('/push/channels'),

  /** 单个渠道的配置（URL 脱敏） */
  getChannelConfig: (channel: PushChannelKey) => client.get(`/${channel}/config`),

  /**
   * 单个渠道的「是否已配置 + 最近一次推送结果」。
   * 与 getChannels() 的区别：getChannels 一次拿全部渠道的摘要，
   * 这个只查一个渠道，适合单独刷新某个渠道卡片。
   */
  getChannelStatus: (channel: PushChannelKey) => client.get(`/${channel}/status`),

  /**
   * 保存渠道配置。
   * - 传 webhook_url（非空）→ 保存并测试发送
   * - 传 webhook_url: '' → 清除该渠道配置
   * - 不传 webhook_url，只传偏好 → 仅更新开关/内容/时间
   */
  saveChannelConfig: (channel: PushChannelKey, payload: PushPrefs) => client.post(`/${channel}/config`, payload),

  /** 指定渠道发测试消息 */
  sendTest: (channel: PushChannelKey) => client.post(`/push/test/${channel}`),

  /**
   * 推送记录（可按渠道过滤）。
   *
   * ⚠️ `limit` 对应后端的条数上限（默认 300），**拿不到全量**：
   * 应用是每天定时推送的，「全部」若不限量会把所有历史记录一次性返回、
   * 前端再全部渲染成 DOM，设置页会越来越卡、越滚越长。
   */
  getLogs: (filter?: 'today' | 'week7' | 'all', channel?: PushChannelKey | '', limit = 300) =>
    client.get('/push/logs', { params: { filter: filter || 'all', channel: channel || '', limit } }),

  /** 重试某条记录（渠道由记录自身决定） */
  retry: (logId: string) => client.post(`/push/retry/${logId}`),

  /** 手动推送到所有已启用渠道 */
  dailyPushAll: (pregnancyId: string) => client.post('/push/daily-push', { pregnancy_id: pregnancyId }),

  /**
   * 手动发一条产检提醒。
   *
   * ⚠️ 只有「按渠道」的版本（`/${channel}/send-checkup-reminder`），
   * 后端没有跨渠道的 /push/send-checkup-reminder —— 要同时发两个渠道就调两次。
   * （后端注释：该接口目前前端未调用，属于保留能力。）
   */
  sendCheckupReminder: (
    channel: PushChannelKey,
    payload: PushCheckupReminder
  ) => client.post(`/${channel}/send-checkup-reminder`, undefined, { params: payload }),
}

// ============ 自定义推送出口（多条用户自填 API，2026-12-22）============

/** 成功判据：只看 HTTP 2xx，或再核一个 JSON 字段（预设类型由协议自己判，前端不传） */
export type CustomSuccessRule =
  | { type: 'http' }
  | { type: 'json'; path: string; equals: string | number | boolean }

/** 后端回的出口摘要（地址已脱敏，拿不到明文） */
export interface CustomEndpoint {
  id: string
  /** 虚拟渠道 key，形如 `custom:cp_1a2b3c4d`（推送记录里的 channel 就是它） */
  channel: string
  /** 预设类型：'' = 通用模板；bark / wecom / feishu / dingtalk = 复用内置协议（可多实例） */
  preset: string
  preset_name: string
  name: string
  url_masked: string
  method: 'POST' | 'PUT' | 'PATCH' | 'GET'
  headers_count: number
  body_template: string
  /** 飞书/钉钉的加签密钥是否已设置（明文不回传） */
  secret_set: boolean
  text_limit_bytes: number
  success_rule: CustomSuccessRule
  allow_private: boolean
  enabled: boolean
  push_checkup: boolean
  push_daily: boolean
  push_reminder: boolean
  push_dose: boolean
  push_time: string
}

/** 可选「类型」（后端给，避免前端和协议实现各写一份文案） */
export interface CustomPreset {
  key: string
  name: string
  needs_secret: boolean
  url_placeholder: string
  text_limit_bytes?: number
}

/** 新建 / 修改时可提交的字段（都不传 = 不改） */
export interface CustomEndpointInput {
  name?: string
  url?: string
  preset?: string
  secret?: string
  method?: CustomEndpoint['method']
  headers?: Record<string, string>
  body_template?: string
  text_limit_bytes?: number
  success_rule?: CustomSuccessRule
  allow_private?: boolean
  enabled?: boolean
  push_checkup?: boolean
  push_daily?: boolean
  push_reminder?: boolean
  push_dose?: boolean
  push_time?: string
}

export const customPushApi = {
  /** 所有自定义出口（地址脱敏） */
  list: () => client.get<{ endpoints: CustomEndpoint[]; max: number }>('/push/custom'),

  /** 模板可用占位符（文案由后端提供，避免前后端两套说明） */
  placeholders: () => client.get<{ placeholders: Record<string, string>; default_body_template: string; max_endpoints: number; presets: CustomPreset[] }>('/push/custom/placeholders'),

  create: (payload: CustomEndpointInput) => client.post<CustomEndpoint>('/push/custom', payload),

  /** 改配置；只传 enabled/push_* 就是改偏好 */
  update: (id: string, payload: CustomEndpointInput) => client.put<CustomEndpoint>(`/push/custom/${id}`, payload),

  remove: (id: string) => client.delete(`/push/custom/${id}`),

  /** 发一条测试消息（走引擎的完整链路：写 push_log + 重试） */
  test: (id: string) => client.post(`/push/custom/${id}/test`),

  dailyPush: (id: string, pregnancyId: string) =>
    client.post(`/push/custom/${id}/daily-push`, { pregnancy_id: pregnancyId }),

  logs: (id: string, limit = 20) =>
    client.get(`/push/custom/${id}/logs`, { params: { filter: 'all', limit } }),
}
