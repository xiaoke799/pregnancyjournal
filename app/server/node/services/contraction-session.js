/**
 * 宫缩会话的两件共用工具：按会话时间轴排序 + 按明细重算汇总。
 *
 * 【为什么单独成文件（第 180 轮）】
 * 这两段原来只活在 `routes/contraction.js` 里。第 180 轮新增的「过期日会话清扫」
 * （`services/session-sweep.js`）也要把一条挂着的宫缩会话按「最后一次宫缩的时刻」收尾，
 * 收尾时同样要写 `total_count / avg_duration / avg_interval`。若在那里再抄一遍算法，
 * 清扫出来的会话和用户亲手点「结束计时」的会话就会慢慢算出不同的平均值。
 * 汇总只能有一个算法出处 —— 与 `services/session-carry.js` 的阈值同理。
 */

const db = require('../db');
// 时间归一入口：`contraction.start_time/end_time` 历史上混着 'HH:MM:SS'（自动计时）
// 与 ISO（早期手动补记原样落库）两种写法，所有解析都必须过这里（详见该文件注释）。
const { hmsDiffSeconds, hmsOrderKey } = require('./hms-time');

/**
 * 按「会话自己的时间轴」排序：以会话 `start_time` 为锚点，跨午夜的那几条排在后面。
 * 直接用 `localeCompare` 排在字符串上会把次日凌晨（'00:0x'）的宫缩排到最前面 ——
 * 明细乱序、间隔基准取错、平均间隔被少算一条（详见 `services/hms-time.js` 的 `hmsOrderKey`）。
 * 时间键算不出来（空/脏数据）的排最后，不参与「第一条」判断。
 */
function sortBySessionClock(rows, anchorHms) {
  return rows.sort((a, b) => {
    const ka = hmsOrderKey(a.start_time, anchorHms);
    const kb = hmsOrderKey(b.start_time, anchorHms);
    if (ka === null) return kb === null ? 0 : 1;
    if (kb === null) return -1;
    return ka - kb;
  });
}

/**
 * 按明细重算会话汇总（`avg_duration` / `avg_interval` 都是**秒**）。
 *
 * 抽出来的理由有二：
 *  ① 「结束计时」和「每记一条宫缩」都要算同一份东西 —— 原来这段只写在 PUT 里，
 *     于是**用户不点结束就直接关掉应用，会话的时长/间隔永远是空**，
 *     写回当天记录时就没有这两项（记录页只看得到次数）。
 *  ② 汇总只有一个算法，避免两处各写一遍、慢慢算得不一样。
 *
 * `end_time` 传了就连同结束时间一起落库（= 结束会话），不传只刷新汇总。
 */
function refreshSessionAggregate(sessionId, endTime) {
  // ⚠️ 排序放在 **JS 里按归一后的时间**做，不能交给 SQL：这一列历史上混着
  //    'HH:MM:SS'（自动计时）与 ISO（早期手动补记）两种写法，字符串比较会把
  //    '1' 开头的 'HH:MM:SS' 永远排在 '2' 开头的 ISO 前面 ⇒ 顺序与真实时间无关
  //    （进而让「第一条没有间隔」的判断也落错位置）。
  // ⚠️ 而且不能只按 'HH:MM:SS' 字典序：跨零点的会话里 '00:0x' 会排到 '23:5x' 之前，
  //    详见 `sortBySessionClock`。锚点用会话自己的开始时间。
  const session = db.queryOne('SELECT start_time FROM contraction_session WHERE id = ?', [sessionId]);
  const contractions = sortBySessionClock(
    db.queryAll(`SELECT * FROM contraction WHERE session_id = ?`, [sessionId]),
    session && session.start_time
  );
  const total_count = contractions.length;
  let total_duration = 0;
  let total_interval = 0;
  let interval_count = 0;
  for (let i = 0; i < contractions.length; i++) {
    const c = contractions[i];
    // 时长一律走归一入口：老库里手动补记的行是 ISO，直接拼 '2000-01-01 ' 会得到
    // Invalid Date ⇒ NaN ⇒ 污染**整个会话**的平均时长（落库变 NULL），
    // 连带当天记录的「宫缩持续时长」一起丢。算不出（缺 end_time）时返回 null，跳过。
    const sec = hmsDiffSeconds(c.start_time, c.end_time);
    if (sec !== null) total_duration += sec;
    // 第一条宫缩没有「距上一次的间隔」
    if (i > 0 && c.interval_from_prev != null) {
      total_interval += c.interval_from_prev;
      interval_count++;
    }
  }
  // ⚠️ 分母是 total_count（不是「有 end_time 的条数」）—— 保留原口径，
  // 否则进行中还未结束的那一条会让平均值虚高。
  const avg_duration = total_count > 0 ? Math.round(total_duration / total_count) : null;
  const avg_interval = interval_count > 0 ? Math.round(total_interval / interval_count) : null;
  if (endTime) {
    // 🔴 `COALESCE(end_time, ?)`：**结束时间只写一次**。
    // 原来是无条件覆盖：前端重试 / 用户再点一次「结束」/ 请求重放，都会把 end_time
    // 改成当下的时刻 —— 一个 20:00 结束的会话在 22:00 再结束一次就凭空长了两小时，
    // 连带当天的「宫缩持续时长」一起错。
    db.run(
      `UPDATE contraction_session SET end_time = COALESCE(end_time, ?), total_count = ?, avg_duration = ?, avg_interval = ? WHERE id = ?`,
      [endTime, total_count, avg_duration, avg_interval, sessionId]
    );
  } else {
    db.run(
      `UPDATE contraction_session SET total_count = ?, avg_duration = ?, avg_interval = ? WHERE id = ?`,
      [total_count, avg_duration, avg_interval, sessionId]
    );
  }
  return { total_count, avg_duration, avg_interval };
}

module.exports = { sortBySessionClock, refreshSessionAggregate };
