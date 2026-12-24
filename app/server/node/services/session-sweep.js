/**
 * 「过了那一夜还没结束的计数/计时会话」—— 服务端定期收尾（第 180 轮）。
 *
 * 【为什么需要】
 * 第 178/179 轮把「接不接得回来」的判据收口到 `services/session-carry.js`：
 * 空转 ≤ 2 小时的会话接回，更久的按「最后一次记录的时刻」收尾。但那套收尾**在客户端做**：
 * 用户得再进一次胎动/宫缩页面，页面才会把那条挂着的会话关掉。
 * 于是留下一个谁也没碰的角落：12-18 晚上开了一次计数、直接关掉 App，之后**再没进过那个页面** ——
 *
 *   · 会话永远 `end_time IS NULL`（记录页那天的明细一直「未结束」）；
 *   · 那天的 `daily_record` 只有次数没有时长（`summarizeFetalMovement` 对没有
 *     `end_time` 的会话算不出 span ⇒ `duration_minutes` 为 null）；
 *   · 首页只查「今天的未结束会话」，所以连提示都不会出现 —— 这一笔就这么静默地缺了时长，
 *     统计曲线（读 `daily_record`）也跟着少一段。
 *
 * 【判据与客户端完全一致，不另立一套】
 * 直接复用 `carryMeta()`：
 *   · `resumable === true` ⇒ **不动**。这正是「23:58 开始、00:05 还记了一次」的跨零点会话，
 *     它是活的，收尾会打断第 178 轮的接回；
 *   · `resumable === false` 且能算出 `close_at_hms` ⇒ 收在最后活动那一刻（不是「现在」，
 *     否则整夜空转会被算成会话时长）；
 *   · 算不出时刻（脏数据）⇒ 保持原样并记 warn，绝不瞎关。
 *
 * 【只管「过去的日期」】
 * 今天的未结束会话留给客户端：第 179 轮首页要显示「上次计时停在 HH:MM（已停 X）」，
 * 那条记录必须还开着；进了页面再由页面收尾。服务端在这里只处理 `session_date < 今天`。
 *
 * 【何时跑】
 *   · 启动时一次（`server.js` 里 initDb 之后）：NAS 关机一夜再开，昨天的残留当场结清；
 *   · 之后每 `PJ_SWEEP_INTERVAL_MS`（默认 10 分钟）一次：服务端跨午夜不重启也能收掉
 *     （`setInterval(...).unref()`，不为定时器拖着进程不退）。
 * 与业务写共用 `serialize()`：收尾要「读明细 → 写汇总 → 回写 daily_record」，
 * 和「记一条宫缩」交错会把条数/平均值算错（见 write-queue.js）。
 */

const db = require('../db');
const config = require('../config');
const log = require('../logger');
const rollup = require('./daily-rollup');
const { carryMeta } = require('./session-carry');
const { refreshSessionAggregate } = require('./contraction-session');
const { serialize } = require('./write-queue');

const SCOPE = 'session-sweep';
const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;

/** 胎动会话的「最后一次记录」：最后一条胎动的时刻（ISO UTC）；一条都没有则返回 null */
function fetalLastActivity(sessionId) {
  const row = db.queryOne(
    `SELECT MAX(timestamp) AS t FROM fetal_movement WHERE session_id = ?`,
    [sessionId]
  );
  const t = row && row.t;
  return t && String(t).trim() ? String(t) : null;
}

/**
 * 收尾一条胎动会话。`total_count` 按明细重算（与「结束计数」同口径），
 * 收完立刻把那天的汇总写回 `daily_record` —— 否则时长只落在会话表里，统计仍然看不到。
 */
function closeFetal(row, closeAtHms) {
  const cnt = db.queryOne(
    `SELECT COUNT(*) AS n FROM fetal_movement WHERE session_id = ?`,
    [row.id]
  );
  const total = Number(cnt && cnt.n) || 0;
  // `AND end_time IS NULL`：判据在 SQL 里再拦一道，重复触发不会把已结束的会话改第二次
  db.run(
    `UPDATE fetal_movement_session SET end_time = COALESCE(end_time, ?), total_count = ?
      WHERE id = ? AND end_time IS NULL`,
    [closeAtHms, total, row.id]
  );
  rollup.syncFetalMovement(row.pregnancy_id, row.session_date);
  return total;
}

/** 收尾一条宫缩会话：汇总走与「结束计时」同一个算法（services/contraction-session.js） */
function closeContraction(row, closeAtHms) {
  const agg = refreshSessionAggregate(row.id, closeAtHms);
  rollup.syncContraction(row.pregnancy_id, row.session_date);
  return agg.total_count;
}

/** 同步执行一遍清扫（调用方负责包在 serialize() 里）。返回本次处理明细，供日志/验证用 */
function sweepSessions(nowMs) {
  const anchor = nowMs || Date.now();
  const today = config.localToday(new Date(anchor));
  const out = { today, closed: [], kept: [], skipped: [] };

  const fetalRows = db.queryAll(
    `SELECT * FROM fetal_movement_session
      WHERE end_time IS NULL AND session_date < ?
      ORDER BY session_date ASC, start_time ASC`,
    [today]
  );
  for (const row of fetalRows) {
    const last = fetalLastActivity(row.id) || row.created_at;
    const meta = carryMeta(row.session_date, today, last, anchor);
    if (!meta) { out.skipped.push({ kind: 'fetal', id: row.id, why: 'no-meta' }); continue; }
    if (meta.resumable) { out.kept.push({ kind: 'fetal', id: row.id, idle: meta.idle_minutes }); continue; }
    if (!meta.close_at_hms) { out.skipped.push({ kind: 'fetal', id: row.id, why: 'no-close-at' }); continue; }
    const count = closeFetal(row, meta.close_at_hms);
    out.closed.push({
      kind: 'fetal', id: row.id, date: row.session_date, start: row.start_time,
      end: meta.close_at_hms, idle: meta.idle_minutes, count,
    });
  }

  const ctRows = db.queryAll(
    `SELECT * FROM contraction_session
      WHERE end_time IS NULL AND session_date < ?
      ORDER BY session_date ASC, start_time ASC`,
    [today]
  );
  for (const row of ctRows) {
    const cLast = db.queryOne(
      `SELECT MAX(created_at) AS t FROM contraction WHERE session_id = ?`,
      [row.id]
    );
    const last = (cLast && cLast.t) || row.created_at;
    const meta = carryMeta(row.session_date, today, last, anchor);
    if (!meta) { out.skipped.push({ kind: 'contraction', id: row.id, why: 'no-meta' }); continue; }
    if (meta.resumable) { out.kept.push({ kind: 'contraction', id: row.id, idle: meta.idle_minutes }); continue; }
    if (!meta.close_at_hms) { out.skipped.push({ kind: 'contraction', id: row.id, why: 'no-close-at' }); continue; }
    const count = closeContraction(row, meta.close_at_hms);
    out.closed.push({
      kind: 'contraction', id: row.id, date: row.session_date, start: row.start_time,
      end: meta.close_at_hms, idle: meta.idle_minutes, count,
    });
  }

  return out;
}

/** 包一层串行队列 + 日志。`reason` 只用于说清这次是谁触发的（启动 / 定时）*/
async function runSweep(reason, nowMs) {
  return serialize(() => {
    let r;
    try {
      r = sweepSessions(nowMs);
    } catch (e) {
      log.warn(SCOPE, `清扫失败（不影响服务）: ${e.message}`);
      return { error: e.message };
    }
    for (const c of r.closed) {
      log.info(SCOPE, `收尾 ${c.kind === 'fetal' ? '胎动' : '宫缩'}会话 ${c.date} ${c.start}~${c.end}` +
        `（空转 ${c.idle} 分钟，${c.count} 条记录）：${reason}`);
    }
    for (const s of r.skipped) {
      log.warn(SCOPE, `跳过 ${s.kind} 会话 ${s.id}：${s.why}（保持未结束，下一轮再判）`);
    }
    // 空转的一轮默认不写日志（每 10 分钟一条会把日志刷满）。
    // `PJ_SWEEP_LOG_EMPTY=1` 时也记一行，用于确认定时器真的在跑（验证用）。
    if (!r.closed.length && process.env.PJ_SWEEP_LOG_EMPTY === '1') {
      log.info(SCOPE, `本轮无需收尾（kept ${r.kept.length} / skipped ${r.skipped.length}）：${reason}`);
    }
    return r;
  });
}

/**
 * 起定时器。`PJ_SWEEP_INTERVAL_MS` 可覆盖间隔（验证用很小的值；
 * `0` 或负数 = 只跑启动那一次，不起定时器）。
 */
function startSweepTimer() {
  const raw = Number(process.env.PJ_SWEEP_INTERVAL_MS);
  const ms = Number.isFinite(raw) && raw >= 0 && process.env.PJ_SWEEP_INTERVAL_MS !== undefined
    ? raw
    : DEFAULT_INTERVAL_MS;
  if (!ms) {
    log.startup('过期会话清扫：只跑启动一次（PJ_SWEEP_INTERVAL_MS=0）');
    return null;
  }
  const timer = setInterval(() => { runSweep(`定时（每 ${Math.round(ms / 1000)}s）`); }, ms);
  if (timer.unref) timer.unref();
  log.startup(`过期会话清扫：已起定时器，每 ${Math.round(ms / 1000)}s 一次`);
  return timer;
}

module.exports = { sweepSessions, runSweep, startSweepTimer, DEFAULT_INTERVAL_MS };
