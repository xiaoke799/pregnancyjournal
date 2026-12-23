/**
 * 孕程记 - 前端日志系统
 * 特性：级别分级、session 标记、保留最近 N 条供调试上报
 */

type LogLevel = 'debug' | 'info' | 'warn' | 'error'

interface LogEntry {
  ts: string
  level: LogLevel
  category: string
  message: string
  data?: unknown
}

const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']
const LEVEL_VALUE: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}
const MAX_BUFFER_ITEMS = 200

const CONFIG = {
  level: (import.meta.env?.DEV ? 'debug' : 'info') as LogLevel,
  maxBuffer: MAX_BUFFER_ITEMS, // 内存中保留最近 N 条日志
}

function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value)
}

// 环形缓冲区：保存最近的日志条目供"导出日志"或"诊断"用
const buffer: LogEntry[] = []
let sessionId = ''

/** 生成会话 ID（用于关联同一次页面加载的所有日志） */
function ensureSessionId() {
  if (!sessionId) {
    sessionId = `fe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  }
  return sessionId
}

/**
 * 本地时间的 ISO 风格时间戳（**不带时区标记**）—— 与后端 `logger.js` 的 `localTimestamp` 同口径。
 *
 * 🔴 不能用 `new Date().toISOString()`：那是 UTC，东八区会早 8 小时，
 *    而下面控制台只截 `substring(11, 19)` 显示时分秒 ⇒ 用户看到的日志时间对不上自己刚做的操作。
 *    更要命的是与后端 `info.log` 不一致（后端已改本地），同一个故障两边对时间会更费劲。
 */
function localStamp(d = new Date()): string {
  const dt = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date()
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}:${p(dt.getSeconds())}.${p(dt.getMilliseconds(), 3)}`
}

/** 任意值 → 可读字符串，不让 Symbol / 循环对象 / toString 抛错把日志本身弄崩。 */
function safeText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value == null) return ''
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (value instanceof Error) return value.message || value.name || 'Error'
  if (typeof value === 'symbol' || typeof value === 'function') return `[${typeof value}]`
  try {
    const s = JSON.stringify(value)
    return s === undefined ? Object.prototype.toString.call(value) : s
  } catch {
    return '[不可序列化对象]'
  }
}

function cleanCategory(value: unknown): string {
  const s = safeText(value)
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
    .trim()
  return (s || '通用').slice(0, 40)
}

function cleanMessage(value: unknown): string {
  const s = safeText(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '')
  return s.slice(0, 4000)
}

/** 写入缓冲区的数据做安全深拷贝：循环引用 / BigInt / 函数 / Symbol / 超深嵌套 / 超大对象都不能拖垮日志或导日志。 */
function cloneForBuffer(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value == null) return value
  const t = typeof value
  if (t === 'string' || t === 'boolean') return value
  if (t === 'number') return Number.isFinite(value as number) ? value : String(value)
  if (t === 'bigint') return `${String(value)}n`
  if (t === 'function' || t === 'symbol') return `[${t}]`
  if (t !== 'object') return safeText(value)
  if (depth >= 6) return '[深度截断]'
  const obj = value as object
  if (seen.has(obj)) return '[循环引用]'
  seen.add(obj)
  try {
    if (Array.isArray(value)) {
      const arr = value.slice(0, 200).map((v) => cloneForBuffer(v, depth + 1, seen))
      seen.delete(obj)
      return arr
    }
    if (obj instanceof Error) {
      seen.delete(obj)
      return { name: obj.name, message: obj.message }
    }
    if (obj instanceof Date) {
      seen.delete(obj)
      return Number.isNaN(obj.getTime()) ? '[非法日期]' : obj.toISOString()
    }
    const out: Record<string, unknown> = {}
    let count = 0
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      if (count >= 50) { out['…'] = '字段过多已截断'; break }
      out[k] = cloneForBuffer(v, depth + 1, seen)
      count++
    }
    seen.delete(obj)
    return out
  } catch {
    seen.delete(obj)
    return '[不可序列化对象]'
  }
}

function log(level: LogLevel, category: string, message: string, data?: unknown) {
  if (!isLogLevel(level)) return
  if (LEVEL_VALUE[level] < LEVEL_VALUE[CONFIG.level]) return

  const entry: LogEntry = {
    ts: localStamp(),
    level,
    category: cleanCategory(category),
    message: cleanMessage(message),
  }
  if (data !== undefined) entry.data = cloneForBuffer(data)

  // 写入缓冲区
  buffer.push(entry)
  if (buffer.length > CONFIG.maxBuffer) buffer.shift()

  // 控制台输出（控制台对象可能被宿主环境替换/精简，输出失败不能反过来影响业务）
  const prefix = `[${entry.ts.substring(11, 19)}] [${level.toUpperCase().padEnd(5)}] [${entry.category}]`
  const out = level === 'error' ? console.error
    : level === 'warn' ? console.warn
      : level === 'info' ? console.info
        : console.log
  if (typeof out !== 'function') return
  try {
    out.call(console, prefix, entry.message, data ?? '')
  } catch { /* 控制台不可用时忽略，缓冲区已留档 */ }
}

/** 获取当前缓冲区日志（供诊断页面使用）；limit 0 返回空、负数按 0、非法值回落 50、最多 200。 */
export function getLogBuffer(filter?: { level?: LogLevel; category?: string; limit?: number }): LogEntry[] {
  let entries = buffer.map((e) => ({
    ...e,
    ...(e.data !== undefined ? { data: cloneForBuffer(e.data) } : {}),
  }))
  if (filter && isLogLevel(filter.level)) {
    entries = entries.filter((e) => LEVEL_VALUE[e.level] >= LEVEL_VALUE[filter.level!])
  }
  if (filter && typeof filter.category === 'string' && filter.category) {
    entries = entries.filter((e) => e.category.includes(filter.category!))
  }
  let limit = 50
  if (filter && filter.limit !== undefined) {
    const raw = typeof filter.limit === 'number' ? filter.limit : Number(filter.limit)
    if (raw === Infinity) limit = CONFIG.maxBuffer
    else if (Number.isFinite(raw)) limit = Math.min(CONFIG.maxBuffer, Math.max(0, Math.floor(raw)))
  }
  if (limit <= 0) return []
  return entries.slice(-limit)
}

/** 导出缓冲区日志为字符串；循环引用 / BigInt / 异常对象也不能让导日志抛错。 */
export function exportLogs(): string {
  const safe = (value: unknown) => {
    if (typeof value === 'bigint') return `${String(value)}n`
    return value
  }
  return buffer.map((e) => {
    try {
      const line = JSON.stringify(e, (_k, v) => safe(v))
      return typeof line === 'string' ? line : JSON.stringify({ ts: e.ts, level: e.level, category: e.category, message: e.message })
    } catch {
      return JSON.stringify({ ts: e.ts, level: e.level, category: e.category, message: e.message, data: '[不可序列化]' })
    }
  }).join('\n')
}

/** 获取会话 ID */
export function getSessionId(): string {
  return ensureSessionId()
}

/** 设置最小日志级别；非法级别忽略，避免阈值比较失效把所有级别都放出来。 */
export function setLogLevel(level: LogLevel) {
  if (!isLogLevel(level)) return
  CONFIG.level = level
}

/** 日志 API */
export const logger = {
  debug: (cat: string, msg: string, data?: unknown) => log('debug', cat, msg, data),
  info: (cat: string, msg: string, data?: unknown) => log('info', cat, msg, data),
  warn: (cat: string, msg: string, data?: unknown) => log('warn', cat, msg, data),
  error: (cat: string, msg: string, data?: unknown) => log('error', cat, msg, data),
  getLogBuffer,
  exportLogs,
  getSessionId,
  setLogLevel,
}

export default logger