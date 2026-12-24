/**
 * 「跨零点的计数/计时会话，第二天还接不接得回来」—— 纯函数，零依赖。
 *
 * 【为什么需要】
 * 胎动计数 / 宫缩计时都是「进页面建会话、退出页面不结束服务端会话」，再进页面时接回那条
 * 未结束的会话。原来的接回只认 `session_date === today`（`frontend/src/utils/session-resume.ts`
 * 与 App 里各写一份），于是：
 *   23:50 开始数，00:10 继续数 —— 第二天的页面**一条都查不到**（列表按 `session_date = today` 过滤），
 *   点「开始计数」会新建一条 ⇒ **昨天那条永远挂着**（首页一直显示「计时中」，它再也没有人能结束它），
 *   而用户以为自己还在接着数那一次。
 *
 * 【为什么不能「昨天的一律接回」】
 * 会话挂一夜是常态（数到一半睡着、手机放床头）。若第二天早上 09:00 把 23:50 那条接回来，
 * 页面会显示「已计 9 小时 20 分」，实时对照还会据此算出「每小时 0.3 次」——
 * **凭空给一个并不在数的孕妇报警**（比原来的沉默更糟）。
 * 所以接回只给「真的还在数」的会话：最后一次记录距今 ≤ `CARRY_MAX_IDLE_MS`（2 小时，
 * 与临床「一次数 1 小时」同一量级；超过 2 小时那次计数在实践中早已结束）。
 *
 * 【超过 2 小时的那些怎么办】不能让它们继续挂着，也不能用「现在」收尾
 * （那等于把一夜的空转算成会话时长）。收在**最后一次记录的时刻**：
 *   · 23:50 开始、00:12 记了最后一次胎动 ⇒ 会话 23:50–00:12，用时 22 分钟，落在**昨天**的日报；
 *   · 一条记录都没有 ⇒ 用会话的 `created_at`（点「开始」那一刻）收尾，用时 0。
 * 收尾时间由本模块算好（`close_at_hms`，会话自带的 `HH:MM:SS` 口径）交给客户端显式回传，
 * 客户端不需要自己算日期/时区。
 *
 * 【口径】本文件是「跨零点」规则的唯一出处：两个路由（宫缩 / 胎动）共用，客户端只照
 * `resumable` / `close_at_hms` 两个字段执行，不各写一套阈值（否则日后只改一处）。
 */

/** 还能接回的最大空转时长：2 小时 */
const CARRY_MAX_IDLE_MS = 2 * 60 * 60 * 1000;

/** 'YYYY-MM-DD' → 前一天（按**本地**日历，不经 UTC） */
function prevLocalDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return null;
  // 用当天正午做锚点：避开夏令时/时区跳变的 00:00 边界，加减一天不会掉到另一天
  const d = new Date(`${ymd}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() - 1);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 把「最后一次记录的绝对时刻」归一成毫秒。
 * 库里两种写法都会遇到：`datetime('now')` 的 UTC `'YYYY-MM-DD HH:MM:SS'`、
 * 以及胎动明细 `timestamp` 的 ISO `'...Z'`。
 */
function activityMs(v) {
  if (!v) return null;
  const s = String(v).trim();
  // UTC 的 'YYYY-MM-DD HH:MM:SS' 直接喂 Date 会被当**本地**时间 ⇒ 东八区差 8 小时，
  // 「空转 1 小时」会被算成「9 小时」⇒ 还在数的会话被误判成已结束。必须补 'Z'。
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
}

/** 绝对时刻 → 本地墙钟 'HH:MM:SS'（会话表 end_time 的口径） */
function hmsLocalOf(ms) {
  if (ms === null || !Number.isFinite(ms)) return null;
  return new Date(ms).toTimeString().slice(0, 8);
}

/**
 * 给「仍未结束」的会话算四个附加字段：
 *   · `carry_over`     —— 它不是请求那天的会话（客户端据此显示「跨零点」说明）
 *   · `resumable`      —— 还接得回来吗（最后一次记录 ≤ 2 小时）
 *   · `close_at_hms`   —— 接不回来时，该用什么时间收尾（本地 'HH:MM:SS'）
 *   · `idle_minutes`   —— 空转了多少分钟（文案要说人话）
 *
 * ⚠️ 第 179 轮改口径：**当天的会话也要算 `resumable`**。
 * 原来 `sessionDate === requestDate` 时直接返回 null（「当天的一律接回」），于是
 * 「今天 16:30 记了最后一次、20:00 再进页面」照样被接回、页面显示「已计 3 小时 30 分」，
 * 实时对照按它算出「每小时 0.3 次」—— 与跨零点那条一模一样的假警报，只是发生在同一天里。
 * 空转阈值与「是否跨天」无关：跨天只是决定**归属哪一天**（`carry_over`）。
 */
function carryMeta(sessionDate, requestDate, lastActivity, nowMs) {
  if (!sessionDate || !requestDate) return null;
  const carry = String(sessionDate) !== String(requestDate);
  const at = activityMs(lastActivity);
  if (at === null) {
    // 连 created_at 都读不出来：不敢接、也不敢替人收尾
    return { carry_over: carry, resumable: false, close_at_hms: null, idle_minutes: null };
  }
  const idle = Math.max(0, (nowMs || Date.now()) - at);
  return {
    carry_over: carry,
    resumable: idle <= CARRY_MAX_IDLE_MS,
    close_at_hms: hmsLocalOf(at),
    idle_minutes: Math.round(idle / 60000),
  };
}

module.exports = { CARRY_MAX_IDLE_MS, prevLocalDate, activityMs, hmsLocalOf, carryMeta };
