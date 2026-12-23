/**
 * 孕周 / 预产期计算 —— 唯一入口。
 *
 * ⚠️ 两个历史边界坑（2026-12-06 修）：
 *   ① **非法/空日期会产 NaN 并一路传播**：`new Date('T00:00:00')` 是 Invalid Date，
 *      `Math.floor(NaN)` = NaN，而 `NaN < 0` 恒为 false ⇒ 直接返回 `{weeks: NaN, days: NaN}`，
 *      最终显示成「NaN 周」且污染统计。更糟的是创建孕期档案时 `last_period_date='abc'`
 *      会被算成 `NaN-NaN-NaN` 写进 `due_date`（NOT NULL 也拦不住）。
 *   ② **DST 时区差一天**：`floor((ref - lmp) / 86400000)` 在夏令时切换日会得到 6.96 天这种值，
 *      floor 后少一天。改用 **UTC 零点** 相减，任何时区都是整数天。
 *
 * 所有函数对非法输入返回安全值（0 / null），绝不返回 NaN；能用 `valid` 字段区分时一并给出。
 */
const config = require('../config');

const DAY_MS = 86400000;

/** 严格解析 YYYY-MM-DD（与 config.isValidDate 同一判据），返回 UTC 零点；非法返回 null。 */
function parseDate(dateStr) {
  if (!config.isValidDate(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 本地「今天」的 UTC 零点 —— 与 parseDate 同一坐标系（不能直接用 new Date()，它带时分）。 */
function todayUtcMidnight() {
  return parseDate(config.localToday());
}

function addDays(dateStr, days) {
  const date = parseDate(dateStr);
  // 孕期日期只按整天推算：1.5 天这类小数会让 UTC 零点带半天，格式化成日期时被静默截断
  if (!date || typeof days !== 'number' || !Number.isInteger(days)) return null;
  return formatDate(new Date(date.getTime() + days * DAY_MS));
}

function subtractDays(dateStr, days) {
  return addDays(dateStr, -days);
}

function calculateDueDateFromLmp(lmpDateStr) {
  return addDays(lmpDateStr, 280);
}

function calculateDueDateFromConception(conceptionDateStr) {
  return addDays(conceptionDateStr, 266);
}

function calculateLmpFromDueDate(dueDateStr) {
  return subtractDays(dueDateStr, 280);
}

function calculateGestationalAge(lmpDateStr, refDateStr) {
  const lmp = parseDate(lmpDateStr);
  const ref = refDateStr ? parseDate(refDateStr) : todayUtcMidnight();
  // 输入不合法时给安全值并标记 valid=false —— 绝不把 NaN 交给调用方
  if (!lmp || !ref) return { weeks: 0, days: 0, totalDays: 0, valid: false };
  const totalDays = Math.round((ref.getTime() - lmp.getTime()) / DAY_MS);
  if (totalDays < 0) return { weeks: 0, days: 0, totalDays: 0, valid: true };
  return { weeks: Math.floor(totalDays / 7), days: totalDays % 7, totalDays, valid: true };
}

function getTrimester(weeks) {
  const w = Number.isFinite(weeks) ? weeks : 0;
  // 产科分期（《孕前和孕期保健指南（2018）》）：早期妊娠 ≤13 周+6，中期 14~27 周+6，晚期 ≥28 周。
  // 旧写法 w < 13 会把孕 13 周（13+0~13+6）标成孕中期；导出期别（1–13 / 14–27 / 28 起）与
  // 饮食页 currentStage（w<=13 early）早已按 14 周切入，这里统一到同一口径。
  if (w < 14) return '孕早期';
  if (w < 28) return '孕中期';
  return '孕晚期';
}

/** 距预产期天数。负数=已过预产期；输入非法返回 null（不是 NaN）。 */
function daysUntilDue(dueDateStr, refDateStr) {
  const due = parseDate(dueDateStr);
  const ref = refDateStr ? parseDate(refDateStr) : todayUtcMidnight();
  if (!due || !ref) return null;
  return Math.round((due.getTime() - ref.getTime()) / DAY_MS);
}

/**
 * 孕期日期入库前的**唯一派生入口**：校验 + 三选一 + 互算。
 *
 * 为什么必须收在一处（2026-12-07）：
 *   · `POST /pregnancies` 早就做了「校验 → 由 LMP/受孕日/预产期之一补全另外两个」；
 *   · `POST /app-config/setup`（初始化向导期的建档入口）却**只存用户填的那一个字段**。
 *     用户当时只填了预产期 ⇒ `last_period_date` 为 NULL ⇒ 首页孕周恒为 0 周、
 *     产检排期时间轴全空 —— 而且没有任何报错，属于「悄悄少一半数据」。
 *     填错格式（如 'abc'）则直接把非法值写进 NOT NULL 列，与 L-xxx 记的 NaN 中毒同源。
 *   两处各写一遍必然漂移，所以派生逻辑只留这里，两边都调它。
 *
 * @returns {{lmp: string|null, due: string|null, error: string|null}}
 */
function derivePregnancyDates(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { lmp: null, due: null, error: '日期参数格式无效' };
  }
  const lmpIn = input.last_period_date;
  const conIn = input.conception_date;
  const dueIn = input.due_date;

  // 空串按「没填」处理；非空就必须是合法 YYYY-MM-DD
  const given = [
    ['last_period_date', lmpIn],
    ['conception_date', conIn],
    ['due_date', dueIn],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (given.length === 0) {
    return { lmp: null, due: null, error: '必须提供 last_period_date、conception_date 或 due_date 之一' };
  }
  for (const [k, v] of given) {
    if (!config.isValidDate(v)) return { lmp: null, due: null, error: `${k} 不是合法日期（应为 YYYY-MM-DD）` };
  }

  const hasLmp = lmpIn !== undefined && lmpIn !== null && lmpIn !== '';
  const hasCon = conIn !== undefined && conIn !== null && conIn !== '';
  const hasDue = dueIn !== undefined && dueIn !== null && dueIn !== '';
  const dueFromLmp = hasLmp ? calculateDueDateFromLmp(lmpIn) : null;
  const dueFromCon = hasCon ? calculateDueDateFromConception(conIn) : null;
  // 三个字段是同一套 280/266 天口径的三个面：同时给出时必须互相自洽，
  // 不能让「只取 LMP、悄悄丢掉用户填的预产期」变成静默改数据。
  if (dueFromLmp && dueFromCon && dueFromLmp !== dueFromCon) {
    return { lmp: null, due: null, error: '提供的日期不一致：末次月经与受孕日推算的预产期不一致' };
  }
  if (hasDue && dueFromLmp && dueIn !== dueFromLmp) {
    return { lmp: null, due: null, error: '提供的日期不一致：末次月经与预产期不相符' };
  }
  if (hasDue && dueFromCon && dueIn !== dueFromCon) {
    return { lmp: null, due: null, error: '提供的日期不一致：受孕日与预产期不相符' };
  }

  let lmp = null;
  let due = null;
  if (hasLmp) {
    lmp = lmpIn;
    due = dueFromLmp;
  } else if (hasCon) {
    due = dueFromCon;
    lmp = calculateLmpFromDueDate(due);
  } else {
    due = dueIn;
    lmp = calculateLmpFromDueDate(dueIn);
  }
  if (!lmp || !due) return { lmp: null, due: null, error: '无法计算预产期：提供的日期无效' };
  return { lmp, due, error: null };
}

module.exports = {
  calculateDueDateFromLmp,
  calculateDueDateFromConception,
  calculateLmpFromDueDate,
  calculateGestationalAge,
  getTrimester,
  daysUntilDue,
  derivePregnancyDates,
  addDays,
  subtractDays,
  // 供测试/其他模块复用同一判据
  parseDate,
};
