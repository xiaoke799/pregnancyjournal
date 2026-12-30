/**
 * 按记录项隔离的备注（daily_record.record_notes）。
 *
 * 背景（2026-12-29）：以前所有记录项共用 daily_record.note 一列，
 * 在分泌物里写「淡粉色血迹」会出现在皮肤状况、甚至孕囊记录里。
 * 现在每个记录项只读写自己的 record_notes[type]：
 *   · record_notes 在接口响应里是对象，在同步/旧数据里可能是 JSON 字符串，统一由 parse 容错；
 *   · 写入时只发 { [type]: note } 补丁（空串=删除该项备注），后端只合并这一个键，
 *     避免一项保存时覆盖同一天其它记录项的备注。
 */

export type RecordNotes = Record<string, string>

const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/
const MAX_KEYS = 60
const MAX_TEXT = 500
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function parseRecordNotes(raw: unknown): RecordNotes {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return {}
    try { obj = JSON.parse(s) } catch { return {} }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out: RecordNotes = {}
  let n = 0
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (n >= MAX_KEYS) break
    if (!KEY_RE.test(k) || DANGEROUS_KEYS.has(k)) continue
    if (typeof v !== 'string') continue
    const s = v.trim()
    if (!s) continue
    out[k] = Array.from(s).slice(0, MAX_TEXT).join('')
    n++
  }
  return out
}

/** 取某一条记录自己的备注；没有/脏数据返回空串（绝不回退共享 note，避免跨记录项串台）。 */
export function noteForType(record: any, type: string): string {
  if (!record || typeof type !== 'string' || !type) return ''
  return parseRecordNotes(record.record_notes)[type] || ''
}

/** 构造只影响当前记录项的备注补丁；空串让后端删除该键。 */
export function makeRecordNotePatch(type: string, note: unknown): Record<string, string> {
  const s = typeof note === 'string' ? note.trim() : ''
  return { [type]: s ? Array.from(s).slice(0, MAX_TEXT).join('') : '' }
}