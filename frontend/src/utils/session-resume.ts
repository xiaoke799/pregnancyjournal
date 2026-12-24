/**
 * 「进计时器 / 计数器页，该接回哪一条会话」—— 纯函数、零依赖。
 *
 * 【为什么需要】
 * 计数器 / 计时器页都是「进页面建会话、退出页面只做本地 reset、**不结束服务端会话**」，
 * 而此前进来**无条件新建** ⇒ 用户记到一半退出，那条会话的 `end_time` 永远是 NULL：
 *   · 首页卡片一直显示「计时中…」；
 *   · 再进页面又新建一条 ⇒ 未结束的会话越积越多；
 *   · 之前记的那些明细在页面上再也接不上（只能去记录页明细弹窗里看）。
 * 修法是进页面时先把那条接回来。两个页面都要这段判断 ⇒ 收在这里，别各写一遍。
 *
 * 【跨零点：为什么也接昨天那条（第 178 轮）】
 * 23:50 开始数、00:10 接着数 —— 这是孕晚期最常发生的时段。原来只认 `session_date === today`，
 * 第二天一条都查不到 ⇒ 点「开始」新建一条，**昨天那条永远挂着**（首页一直「计时中」，
 * 再没有任何人能结束它），用户还以为自己在接着数同一次。
 *
 * 本轮改成调用 `listOpenSessions`（`?include_open=1&open_only=1`，不传日期）：服务端
 * （`services/session-carry.js`，App 走同一份结论）会把**所有还没结束**的会话返回，
 * 并给跨零点的行算好：
 *   · `carry_over`    —— 不是 NAS 的「今天」开始的；
 *   · `resumable`     —— 最后一次记录距今 ≤ 2 小时，还接得回来；
 *   · `close_at_hms`  —— 接不回来时该收在哪一刻（最后一次记录的时刻）；
 *   · `idle_minutes`  —— 空转多少分钟（文案要说人话）。
 * 本文件只执行服务端的结论，不自己定阈值 —— 阈值只许有一个出处。
 *
 * 【为什么不能「旧的一律接回」】挂一夜的会话接回来，页面会显示「已计 9 小时 20 分」，
 * 实时对照据此算出「每小时 0.3 次」⇒ 凭空给一个并不在数的人报警。
 * 也不拿「现在」给它收尾：那等于把挂一夜的空转算成会话时长，当天日报就毁了。
 */

/** 一条会话（只列本函数用到的字段） */
export interface SessionRow {
  id?: string | null
  session_date?: string | null
  start_time?: string | null
  end_time?: string | null
  /** 下面四个由服务端给「还没结束」的行算出（见 services/session-carry.js；当天的行也有） */
  carry_over?: boolean | null
  resumable?: boolean | null
  close_at_hms?: string | null
  idle_minutes?: number | null
  [k: string]: unknown
}

export interface ResumablePick {
  /** 该接着用的那一条（跨零点时它的 `session_date` 是前一天） */
  keep: SessionRow | null
  /** 还挂着、该顺手收尾的会话：用 `close_at_hms`（有就用）或「现在」补 end_time */
  stale: SessionRow[]
  /** 超过 2 小时没动静的会话：调用方收尾后要如实告诉用户「停在哪一刻」 */
  expired: SessionRow[]
  /** keep 是不是前一天开始的（跨零点），是则记下它属于哪一天 */
  carriedFrom: string | null
}

function isOpen(s: SessionRow): boolean {
  return !!(s && s.id && !s.end_time && s.end_time !== 'null')
}

/**
 * 从「未结束的会话」列表里挑出还该接着用的那一条。
 *
 * 多条候选取**开始时间最晚**的那条（用户最可能是在接着最近那次）。
 * ⚠️ 排序用字符串比较：`session_date` 是定长 `YYYY-MM-DD`、`start_time` 是定长 'HH:MM:SS'，
 *    字典序 === 时间序，不依赖 Date 解析（'HH:MM:SS' 单独喂给 Date 在不同运行时会得到不同的基准日）。
 */
export function pickResumableSession(sessions: unknown): ResumablePick {
  const empty: ResumablePick = { keep: null, stale: [], expired: [], carriedFrom: null }
  const list: SessionRow[] = Array.isArray(sessions) ? (sessions as SessionRow[]) : []
  const open = list.filter(isOpen)
  if (!open.length) return empty

  // 服务端说「接不回来」的先收尾，再谈接回。
  // ⚠️ 第 179 轮：判据只认 `resumable === false`，**不再要求 carry_over** ——
  //    空转 2 小时的阈值与「是否跨天」无关，同一天里 16:30 记了最后一次、20:00 再进来
  //    同样该判过期（否则页面显示「已计 3 小时 30 分」并据此算「每小时 0.3 次」，假警报）。
  const expired = open.filter((s) => s.resumable === false)
  const live = open.filter((s) => !expired.includes(s))
  if (!live.length) return { ...empty, expired }

  const key = (s: SessionRow) => `${String(s.session_date || '')} ${String(s.start_time || '')}`
  live.sort((a, b) => key(a).localeCompare(key(b)))
  const keep = live[live.length - 1]
  const carriedFrom = keep.carry_over === true && keep.session_date ? String(keep.session_date) : null
  return { keep, stale: live.slice(0, -1), expired, carriedFrom }
}
