/** 孕程记 - NAS 侧数据对账 API（第 171 轮）
 *
 * 【口径】网页端没有本地库（它自己就是服务端），所以这里不问「手机与 NAS 差什么」，
 * 问的是「NAS 自身干不干净」：孤儿行、没有版本号的行、同日重复、过期留痕、缺文件的索引。
 * 修复动作只允许网页侧调用（设备令牌一律 403），因为修复会删行并写删除留痕。
 */

import client from './client'

export interface AuditRowRef {
  id: string
  caption: string
}

/** 一批同表同因的问题行 */
export interface AuditGroup {
  table: string
  label: string
  count: number
  why: string
  rows: AuditRowRef[]
}

/** 同日重复：一组里的多条 */
export interface AuditDupGroup {
  table: string
  label: string
  count: number
  why: string
  groups: { key: string; caption: string; ids: { id: string; updated_at: string | null }[] }[]
}

/** 过期留痕（tombstone 说删了，行其实还在） */
export interface AuditTombstone {
  id: string
  caption: string
  table: string
  deleted_at: string
}

/** 文件索引指向不存在的文件。`missing='main'` 才可删索引；`thumb` 只报（删了等于毁掉能看的那张）；
 *  `diary` 是日记正文里的插图（第 174 轮补），只能报 —— 补救靠在那篇日记里重新上传。 */
export interface AuditFileRow {
  id: string
  table: string
  label: string
  caption: string
  path: string
  missing: 'main' | 'thumb' | 'diary'
}

export interface AuditTableRow {
  table: string
  label: string
  mode: 'upsert' | 'append'
  count: number
  latest: string
}

export interface AuditDevice {
  id: string
  name: string
  last_seen_at: string | null
  last_ip: string | null
  revoked: number
}

export interface AuditReport {
  generated_at: string
  server_time: string
  total_rows: number
  conflicts: number
  issue_count: number
  took_ms: number
  tables: AuditTableRow[]
  devices: AuditDevice[]
  issues: {
    orphan: AuditGroup[]
    stamp: AuditGroup[]
    dup: AuditDupGroup[]
    tombstone: AuditTombstone[]
    file: AuditFileRow[]
  }
}

export interface AuditFixResult {
  kind: string
  table?: string
  fixed: number
  merged?: number
  filled?: string[]
  /** file 修复里「文件刚好又回来了」而被保留的条目 */
  kept?: string[]
  note: string
}

/** 备份里的一份同名文件（`count` = 有几份内容完全相同的副本） */
export interface AuditRestoreCandidate {
  sha: string
  bytes: number
  mtime: string
  count: number
  from: string
}

/** 从备份补回的结果：`restored` 成功；`ambiguous` 说明备份里有多个不同版本，需人选自 `candidates` */
export interface AuditRestoreResult {
  restored?: boolean
  ambiguous?: boolean
  path?: string
  from?: string
  bytes?: number
  sha?: string
  sameContentCopies?: number
  candidates?: AuditRestoreCandidate[]
  error?: string
}

export const auditApi = {
  /** 巡检（只读）：不改库、不动游标 */
  run: () => client.get<AuditReport>('/sync/audit'),
  /** 修复：kind = stamp | orphan | dup | tombstone | file；除 stamp / tombstone 都需带 table */
  fix: (kind: 'stamp' | 'orphan' | 'dup' | 'tombstone' | 'file', table?: string) =>
    client.post<AuditFixResult>('/sync/audit/fix', { kind, ...(table ? { table } : {}) }),
  /**
   * 从备份补回一个缺文件（第 176 轮）。
   * 备份里只有一份同名文件就直接补回；有多个不同字节的版本时返回 `ambiguous + candidates`，
   * 由页面把候选列出来让人选，随后的请求要带上人选的 `sha`。
   */
  restore: (path: string, sha?: string) =>
    client.post<AuditRestoreResult>('/sync/audit/restore', { path, ...(sha ? { sha } : {}) }),
}
