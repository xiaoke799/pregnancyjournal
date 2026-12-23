/** 孕程记 - 手机端同步（冲突处理）API。
 *
 * 只暴露「人在网页上处理冲突」需要的那几条：冲突列表、采纳手机版本、保留服务器版本。
 * 提交/拉取（push / pull）是给 App 用的，网页不调 —— 网页自己就是服务端。
 */

import client from './client'
import { encodeApiPathSegment } from '@/utils/api-base'

export interface SyncConflict {
  id: string
  device_id: string
  table: string
  /** 中文表名，后端给（不认识的表原样返回表名） */
  table_label: string
  row_id: string
  base_updated_at: string | null
  server_updated_at: string | null
  created_at: string
  resolved_at: string | null
  resolution: string | null
  /** 手机端提交的那份数据；删除类冲突是 { __op: 'delete' } */
  client_payload: Record<string, any> | null
  /** 手机端那次操作是「删除」 */
  client_is_delete: boolean
  /** 服务器当前那一行（可能已被删 ⇒ null） */
  server_payload: Record<string, any> | null
  server_exists: boolean
  /** 两边不一致的字段名 */
  changed_fields: string[]
}

export const syncApi = {
  /** onlyOpen=false 时连已处理的也一起返回（排查用） */
  listConflicts: (onlyOpen = true) =>
    client.get<SyncConflict[]>('/sync/conflicts', { params: onlyOpen ? {} : { all: 1 } }),

  /** resolution='client' 用手机那份（删除类冲突 = 采纳删除）；'server' 保留服务器那份 */
  resolveConflict: (id: string, resolution: 'client' | 'server') =>
    client.post(`/sync/conflicts/${encodeApiPathSegment(id)}/resolve`, { resolution }),
}