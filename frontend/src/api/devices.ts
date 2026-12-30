/** 孕程记 - 手机客户端通道与配对设备 API。
 *
 * 设置二级页「组网与 Web 访问」用它展示通道实时状态、手机可填写的局域网 / 组网地址、
 * 已配对设备列表，并支持在页面内生成一次性配对码、撤销设备。
 * 这些接口沿用原 pair.html 的路径与鉴权口径（仅飞牛网关浏览器用户可用，设备令牌不可调用）。
 */

import client from './client'
import { encodeApiPathSegment } from '@/utils/api-base'

export interface DeviceInfo {
  id: string
  name: string
  scope?: string
  created_at: string | null
  last_seen_at: string | null
  last_ip: string | null
  revoked_at: string | null
}

export interface DeviceChannelStatus {
  enabled: boolean
  listening: boolean
  port: number
  secure: boolean
  addresses: {
    lan: string[]
    tailnet: string[]
  }
  discover?: Record<string, unknown>
  consent_at?: string | null
  consent_version?: string
  consent_required_version?: string
  consent_ok?: boolean
  enabled_at?: string | null
  allow_public: boolean
  device_count: number
  blocked_count: number
  last_blocked_ip?: string | null
  last_blocked_at?: string | null
  last_error?: string | null
}

export interface PairCodeResult {
  code: string
  expires_in: number
}

export const devicesApi = {
  /** 已配对设备（含已撤销记录，调用方按 revoked_at 区分） */
  list: () => client.get<DeviceInfo[]>('/devices'),

  /** 手机客户端通道实时状态（是否监听、地址、拦截数、设备数等） */
  channelStatus: () => client.get<DeviceChannelStatus>('/devices/channel'),

  /** 生成一次性配对码（服务端默认 5 分钟有效；通道未开启时界面不应调用） */
  createPairCode: () => client.post<PairCodeResult>('/devices/pair-code', {}),

  /** 撤销单台已配对设备（之后需重新配对） */
  revoke: (id: string) => client.delete<{ revoked: boolean }>(`/devices/${encodeApiPathSegment(id)}`),

  /** 撤销全部已配对设备 */
  revokeAll: () => client.post<{ revoked: number }>('/devices/revoke-all', {}),
}