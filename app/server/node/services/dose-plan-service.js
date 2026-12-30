/**
 * 用药 / 营养补充「医嘱计划」的**唯一判定口径**。
 *
 * ⚠️ 今日列表（前端）与到点提醒（推送）**必须共用本文件**，否则会出现
 *    「页面显示今天要吃、提醒却没推」这种两处规则漂移 —— 这是最容易漏的一类缺陷。
 *
 * 设计要点：
 *  · 提醒是**计划驱动**的：只在方案配置的时间点推，不是把药列一遍就全提醒；
 *  · 只有「今天按医嘱该服」的方案才会进入待办（看起止日期 / 起止孕周 / 频率）；
 *  · dose_checkin 按方案、日期和时段记录；旧方案一天只对应一个空时段。
 *    不能用 reminder.is_completed（那是一次性开关，勾完就永不再提醒，做每日服药反而更危险）。
 *
 * P3-125（2026-12-23）硬化：parseWeekday 只认 1..7 整数 / 纯十进制 "1"~"7"（拒绝 0x2、1e0、+1）；
 * planTimes 只收字符串项、超 64 项回落默认；localDateOf 只收字符串；isPlanDueOn 校验 plan 为普通对象、
 * is_enabled 只认 undefined/true/1/'1'、week 只认有限 number、start_week/end_week 只认有限数字或纯十进制串、
 * frequency 只认字符串（拒绝数组/对象 coercion 成 daily）。
 */
const db = require('../db');
const config = require('../config');
const { calculateGestationalAge, calculateLmpFromDueDate } = require('./gestational-calculator');

const KIND_LABEL = { medication: '药品', supplement: '营养补充' };
const DEFAULT_TIMES = ['08:00'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86400000;

function safeJsonArray(v, fallback = []) {
  if (v === null || v === undefined || v === '') return fallback;
  if (Array.isArray(v)) return v;
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch (e) {
    return fallback;
  }
}

/** 严格读取「数组入参」：数组 / JSON 数组串 → 数组；其它值 → null（调用方应报错，不能静默当空）。 */
function toPlainArray(v) {
  if (v === null || v === undefined || v === '') return [];
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : null;
    } catch (e) {
      return null;
    }
  }
  return null;
}

/** 与 config.isValidDate 同一判据（含闰年 / 2 月 30 日等真实日历校验），只接受 YYYY-MM-DD。 */
function isValidDateStr(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return s === v && config.isValidDate(s);
}

function isValidTimeStr(v) {
  return typeof v === 'string' && TIME_RE.test(v.trim());
}

/** 单个星期值：只接受 1~7 的整数；字符串只认纯十进制 "1"~"7"（拒绝 1.5 / true / 空串 / 0x2 / 1e0 / +1）。 */
function parseWeekday(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 1 && v <= 7 ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!/^[1-7]$/.test(s)) return null;
  return Number(s);
}

/** 提醒时间点：只认字符串 "HH:mm"，去重排序；数组超 64 项按脏数据回落默认时间点。 */
function planTimes(plan) {
  const raw = safeJsonArray(plan && plan.reminder_times);
  if (raw.length > 64) return DEFAULT_TIMES.slice();
  const list = [];
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    const s = t.trim();
    if (TIME_RE.test(s)) list.push(s);
  }
  const uniq = Array.from(new Set(list)).sort();
  return uniq.length ? uniq : DEFAULT_TIMES.slice();
}

/** 星期列表标准化（服务层兜底脏数据）：只留 1~7 的整数、去重、周一→周日排序。 */
function normalizeWeekdayList(v) {
  const raw = safeJsonArray(v);
  const out = [];
  for (const item of raw) {
    const n = parseWeekday(item);
    if (n !== null && !out.includes(n)) out.push(n);
  }
  return out.sort((a, b) => a - b);
}

/** 严格解析本地 YYYY-MM-DD 零点；非法日期（含 2026-02-30）返回 Invalid Date，不再让 JS 自动滚月。 */
function parseLocalDate(dateStr) {
  if (typeof dateStr !== 'string' || !isValidDateStr(dateStr)) return new Date(NaN);
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/** 日历天差（UTC 零点相减，跨夏令时也稳定）；任一日期非法返回 null（绝不返回 0 冒充「今天」）。 */
function daysBetween(aStr, bStr) {
  if (!isValidDateStr(aStr) || !isValidDateStr(bStr)) return null;
  const [ay, am, ad] = aStr.split('-').map(Number);
  const [by, bm, bd] = bStr.split('-').map(Number);
  const a = Date.UTC(ay, am - 1, ad) / DAY_MS;
  const b = Date.UTC(by, bm - 1, bd) / DAY_MS;
  return b - a;
}

/**
 * 把 SQLite 的 `CURRENT_TIMESTAMP`（**UTC** 的 `YYYY-MM-DD HH:MM:SS`）
 * 换算成本地 `YYYY-MM-DD`。
 *
 * ⚠️ 为什么必须换算：`created_at` 存的是 UTC，而判定用的 `date` 是本地日期。
 *    UTC+8 下 00:00~08:00 建的记录，其 UTC 日期还是「昨天」—— 直接 `slice(0, 10)`
 *    会让「隔天服药」的锚点落到昨天，第一天就被跳过（已踩过）。
 * 只有**带时间部分**的才按 UTC 解析；带 Z / +08:00 的按自带时区解析；纯日期校验后原样返回；
 * 解析失败取前 10 字符（宁可差一天，也不要因为一个脏值把整条判定搞崩）。
 */
function localDateOf(ts) {
  if (typeof ts !== 'string') return '';
  const s = ts.trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidDateStr(s) ? s : '';
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}/.test(s)) return s.slice(0, 10);
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  let iso = s.replace(' ', 'T');
  if (!hasZone) iso += 'Z';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return s.slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 该日期对应的孕周；取不到末次月经时返回 null（孕周约束视为不生效）。
 *  LMP 缺失/非法但预产期合法时，按「预产期 − 280 天」反推 LMP（与 gestational-calculator
 *  同一派生子，避免只认 last_period_date 导致孕周约束静默失效）。
 *  LMP 非法/日期非法时 calculateGestationalAge 会返回 valid:false，此时必须返回 null 而不是 0 周。 */
function gestationalWeekOn(pregnancyId, date) {
  const p = db.queryOne('SELECT last_period_date, due_date FROM pregnancy WHERE id = ?', [pregnancyId]);
  if (!p) return null;
  let lmp = typeof p.last_period_date === 'string' ? p.last_period_date.trim() : '';
  if (!isValidDateStr(lmp)) {
    const due = typeof p.due_date === 'string' ? p.due_date.trim() : '';
    lmp = isValidDateStr(due) ? (calculateLmpFromDueDate(due) || '') : '';
  }
  if (!lmp) return null;
  const ga = calculateGestationalAge(lmp, date);
  return ga && ga.valid ? ga.weeks : null;
}

/**
 * 某天是否「按医嘱该服」。
 * 判定 = **全部约束都满足**；没配置的约束视为通过；**配置了但值非法的约束判为不生效（不提醒）**，
 * 宁可漏提醒一次也不把脏数据当成「今天该吃」。
 */
const NUMBER_TEXT_RE = /^[+-]?\d+(?:\.\d+)?$/;

/** 孕周约束值：只认有限 number 或纯十进制数字串（拒绝布尔 / 空串 / 数组 / 0x10 / 1e1）。 */
function parseWeekBound(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!NUMBER_TEXT_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function isPlanDueOn(plan, date, week) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return false;
  const en = plan.is_enabled;
  if (!(en === undefined || en === true || en === 1 || en === '1')) return false;
  if (!isValidDateStr(date)) return false;
  if (week === null || week === undefined) {
    // 取不到末次月经：孕周约束视为不生效（保持原设计）
  } else if (typeof week !== 'number' || !Number.isFinite(week)) {
    return false;
  }

  for (const key of ['start_date', 'end_date']) {
    const raw = plan[key];
    if (raw === null || raw === undefined || raw === '') continue;
    if (typeof raw !== 'string' || !isValidDateStr(raw.trim())) return false;
    const bound = raw.trim();
    if (key === 'start_date' && date < bound) return false;
    if (key === 'end_date' && date > bound) return false;
  }

  if (week !== null && week !== undefined) {
    for (const key of ['start_week', 'end_week']) {
      const raw = plan[key];
      if (raw === null || raw === undefined || raw === '') continue;
      const bound = parseWeekBound(raw);
      if (bound === null) return false;
      if (key === 'start_week' && week < bound) return false;
      if (key === 'end_week' && week > bound) return false;
    }
  }

  const rawFreq = plan.frequency;
  let freq;
  if (rawFreq === null || rawFreq === undefined || rawFreq === '') freq = 'daily';
  else if (typeof rawFreq === 'string') freq = rawFreq.trim();
  else return false;
  if (freq === 'weekdays') {
    const days = normalizeWeekdayList(plan.weekdays);
    // ⚠️ 空数组**不等于「不限制」**：选了「每周指定」却一天都没勾，语义就是「没有该吃的日子」。
    //    存量脏数据只能靠这里兜底；本判定必须自己闭环。
    if (!days.length) return false;
    const dow = parseLocalDate(date).getDay();          // JS: 0=周日..6=周六
    const iso = dow === 0 ? 7 : dow;                    // 转成 1=周一..7=周日
    if (!days.includes(iso)) return false;
  } else if (freq === 'interval2') {
    // ⚠️ 隔天必须以合法锚点推算，**不能用 `|| date` 兜底**（那会让差值恒为 0 ⇒ 每天提醒）。
    //    锚点优先级：合法 start_date → created_at 按本地日期换算；两者都拿不到则当天不 due。
    const startDate = typeof plan.start_date === 'string' ? plan.start_date.trim() : '';
    const anchor = isValidDateStr(startDate) ? startDate : localDateOf(plan.created_at);
    if (!isValidDateStr(anchor)) return false;
    const diff = daysBetween(anchor, date);
    if (diff === null || Math.abs(diff) % 2 !== 0) return false;
  } else if (freq !== 'daily') {
    // 未知频率不冒充每天服药（口服药提醒宁可保守漏一次，也不能凭脏数据天天推）
    return false;
  }
  return true;
}

/** 某天应服的方案列表（已按 sort_order / 时间排序） */
function listDuePlans(pregnancyId, date) {
  const all = db.queryAll(
    'SELECT * FROM dose_plan WHERE pregnancy_id = ? ORDER BY sort_order ASC, created_at ASC',
    [pregnancyId]
  );
  const week = gestationalWeekOn(pregnancyId, date);
  return all.filter((p) => isPlanDueOn(p, date, week));
}

/** 旧版时间点只是重复提醒，只有显式选择分次才展开。 */
function slotKeys(plan) {
  return plan.checkin_mode === 'per_time' ? planTimes(plan) : [''];
}

// 同步、创建及部分更新共用。必须检查去重前的原始时间，不能让两次变为一次。
function scheduleError(plan) {
  if (plan.checkin_mode != null && !['daily', 'per_time'].includes(plan.checkin_mode)) return '打卡方式无效';
  if (plan.checkin_mode === 'per_time') {
    const raw = toPlainArray(plan.reminder_times);
    if (!raw?.length || raw.length > 6 || !raw.every(isValidTimeStr)) return '请设置 1 到 6 个有效的计划时间';
    if (new Set(raw.map(t => t.trim())).size !== raw.length) return '分次打卡的时间不能重复';
  }
  if (plan.id) {
    const keys = slotKeys(plan);
    const recorded = db.queryAll('SELECT scheduled_time FROM dose_checkin WHERE plan_id = ? AND date = ?', [plan.id, config.localToday()]);
    if (recorded.some(r => r.scheduled_time && !keys.includes(r.scheduled_time))) {
      return '请保留今天已打卡的时段。若需调整该时段或改为按天打卡，请明天再改。';
    }
  }
  return '';
}

function checkinState(plan, rows) {
  const keys = slotKeys(plan);
  const byTime = new Map(rows.map(r => [r.scheduled_time || '', r]));
  // 切换为分次、旧设备离线补传等情况：先确认原记录归属，不能推断它等于任何一顿。
  const unassigned = rows.find(r => !keys.includes(r.scheduled_time || '')) || null;
  const slots = keys.map(time => {
    const row = byTime.get(time);
    return { scheduled_time: time, taken: !!row, checkin_id: row?.id || null, taken_at: row?.taken_at || null };
  });
  return { slots, unassigned, taken: slots.every(s => s.taken) };
}

/** 今日待办与提醒共用：一次读出所有打卡，保留每方案一项的接口结构。 */
function buildTodayList(pregnancyId, date) {
  const due = listDuePlans(pregnancyId, date);
  const checked = new Map();
  for (const r of db.queryAll(
    'SELECT id, plan_id, scheduled_time, taken_at FROM dose_checkin WHERE pregnancy_id = ? AND date = ?',
    [pregnancyId, date]
  )) {
    if (!checked.has(r.plan_id)) checked.set(r.plan_id, []);
    checked.get(r.plan_id).push(r);
  }
  return due.map((p) => ({
    id: p.id,
    kind: p.kind,
    kind_label: KIND_LABEL[p.kind] || '其它',
    name: p.name,
    dosage: p.dosage || '',
    note: p.note || '',
    reminder_times: planTimes(p),
    frequency: p.frequency || 'daily',
    // 带上「每周指定」具体是哪几天（归一化为 1~7 整数、去重排序）：
    // 否则前端只能显示「每周指定」，用户看不出今天是该吃还是不该吃
    weekdays: normalizeWeekdayList(p.weekdays),
    checkin_mode: p.checkin_mode === 'per_time' ? 'per_time' : 'daily',
    ...checkinState(p, checked.get(p.id) || []),
  }));
}

module.exports = {
  KIND_LABEL,
  DEFAULT_TIMES,
  safeJsonArray,
  toPlainArray,
  isValidDateStr,
  isValidTimeStr,
  parseWeekday,
  normalizeWeekdayList,
  planTimes,
  daysBetween,
  localDateOf,
  gestationalWeekOn,
  isPlanDueOn,
  listDuePlans,
  slotKeys,
  scheduleError,
  checkinState,
  buildTodayList,
  today: () => config.localToday(),
};