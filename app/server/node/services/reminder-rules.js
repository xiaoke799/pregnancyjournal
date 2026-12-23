/**
 * 提醒写入口径（2026-12-23，P3-121）
 *
 * 提醒表是全家人共用的待办/产检提醒来源，dashboard、首页计划、推送都会读它。
 * 写入口径散落在路由里时踩过这些坑：
 *   · POST / PUT 不校验字符串类型：标题传对象会变成 "[object Object]" 入库；
 *   · 日期只判非空：'2026-02-30'、'明天' 原样入库，排序/到点判断全失准；
 *   · priority 随意写，Dashboard 的 high > medium > low 排序被未知值打乱；
 *   · is_enabled 用 truthy 转换：字符串 "false" 被存成 1；
 *   · catch 直接把 SQLite / 内部异常原文回给前端；
 *   · upcoming 的 days 用 parseInt：'3abc' 被当 3、'0' 被当默认 7、数组取首项。
 *
 * 本模块只做纯函数校验与归一，不碰数据库；路由只负责取数与落库。
 * 医疗语义边界：提醒只是记录/日程提醒，不校验也不推断任何临床结论。
 */

const TITLE_MAX = 200;
const NOTES_MAX = 5000;
const PREGNANCY_ID_MAX = 128;
const TOKEN_MAX = 32;
const SOURCE_ID_MAX = 256;
const UPCOMING_DEFAULT_DAYS = 7;
const UPCOMING_MAX_DAYS = 365;

// 标题不允许控制字符 / 零宽 / 双向控制符 / BOM（会伪造显示顺序或撑坏日志）
const TITLE_BAD_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff]/;
// 备注允许换行与制表符，其余控制字符与不可见格式符仍拒绝
const NOTES_BAD_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff]/;
const ID_BAD_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff]/;
const TOKEN_RE = /^[a-z][a-z0-9_]{0,31}$/;
const PRIORITY_SET = new Set(['high', 'medium', 'low']);

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && Object.getPrototypeOf(v) === Object.prototype;
}

function codePointLength(s) {
  return Array.from(s).length;
}

function trimToMax(s, max) {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

function normalizeTitle(raw) {
  if (typeof raw !== 'string') return { ok: false, message: 'title 必须是非空字符串' };
  const title = raw.trim();
  if (!title) return { ok: false, message: 'title 不能为空' };
  if (TITLE_BAD_RE.test(title)) return { ok: false, message: 'title 不能包含控制字符或不可见字符' };
  if (codePointLength(title) > TITLE_MAX) return { ok: false, message: `title 过长（最多 ${TITLE_MAX} 字）` };
  return { ok: true, value: title };
}

function normalizePregnancyId(raw) {
  if (typeof raw !== 'string') return { ok: false, message: 'pregnancy_id 必须是字符串' };
  const id = raw.trim();
  if (!id) return { ok: false, message: 'pregnancy_id 不能为空' };
  if (id.length > PREGNANCY_ID_MAX) return { ok: false, message: 'pregnancy_id 过长' };
  if (ID_BAD_RE.test(id)) return { ok: false, message: 'pregnancy_id 格式无效' };
  return { ok: true, value: id };
}

function isRealDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// undefined 在创建/更新里含义不同，由调用方先用默认值分流；这里只处理「给了值」
function normalizeDate(raw) {
  if (raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, message: 'trigger_date 必须是 YYYY-MM-DD 字符串' };
  const s = raw.trim();
  if (!s) return { ok: true, value: null };
  if (!isRealDate(s)) return { ok: false, message: 'trigger_date 不是有效日期（应为 YYYY-MM-DD）' };
  return { ok: true, value: s };
}

function normalizeTime(raw) {
  if (raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, message: 'trigger_time 必须是 HH:MM 字符串' };
  const s = raw.trim();
  if (!s) return { ok: true, value: null };
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(s)) {
    return { ok: false, message: 'trigger_time 不是有效时间（应为 HH:MM）' };
  }
  return { ok: true, value: s };
}

function normalizePriority(raw, fallback) {
  if (raw === undefined) return { ok: true, value: fallback };
  if (typeof raw !== 'string' || !PRIORITY_SET.has(raw)) {
    return { ok: false, message: 'priority 只能是 high、medium 或 low' };
  }
  return { ok: true, value: raw };
}

function normalizeBool(raw, field, fallback) {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === true || raw === 1 || raw === '1') return { ok: true, value: 1 };
  if (raw === false || raw === 0 || raw === '0') return { ok: true, value: 0 };
  return { ok: false, message: `${field} 只能是 0/1 或布尔值` };
}

function normalizeToken(raw, field, fallback, { allowNull = false } = {}) {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === null || raw === '') {
    if (allowNull) return { ok: true, value: null };
    return { ok: false, message: `${field} 不能为空` };
  }
  if (typeof raw !== 'string') return { ok: false, message: `${field} 必须是字符串` };
  const s = raw.trim();
  if (!TOKEN_RE.test(s) || s.length > TOKEN_MAX) {
    return { ok: false, message: `${field} 格式无效（小写字母开头，仅字母数字下划线）` };
  }
  return { ok: true, value: s };
}

function normalizeSourceId(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { ok: false, message: 'source_id 必须是字符串或数字' };
  }
  const s = String(raw).trim();
  if (!s) return { ok: true, value: null };
  if (s.length > SOURCE_ID_MAX) return { ok: false, message: 'source_id 过长' };
  if (ID_BAD_RE.test(s)) return { ok: false, message: 'source_id 格式无效' };
  return { ok: true, value: s };
}

function normalizeNotes(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, message: 'notes 必须是字符串' };
  if (NOTES_BAD_RE.test(raw)) return { ok: false, message: 'notes 不能包含控制字符或不可见字符' };
  const notes = raw.trim();
  if (!notes) return { ok: true, value: null };
  if (codePointLength(notes) > NOTES_MAX) return { ok: false, message: `notes 过长（最多 ${NOTES_MAX} 字）` };
  return { ok: true, value: notes };
}

function pickFirstError(...results) {
  for (const r of results) if (r && r.ok === false) return r;
  return null;
}

/** 创建：校验并返回可直接落库的列值。 */
function validateCreate(body) {
  if (!isPlainObject(body)) return { ok: false, message: '请求体格式无效' };
  const rawPid = typeof body.pregnancy_id === 'string' ? body.pregnancy_id : body.pregnancy_id;
  if (body.pregnancy_id === undefined || body.pregnancy_id === null || body.pregnancy_id === ''
    || body.title === undefined || body.title === null || body.title === '') {
    return { ok: false, message: 'pregnancy_id 和 title 为必填项' };
  }
  const pid = normalizePregnancyId(rawPid);
  const title = normalizeTitle(body.title);
  const date = normalizeDate(body.trigger_date === undefined ? null : body.trigger_date);
  const time = normalizeTime(body.trigger_time === undefined ? null : body.trigger_time);
  const rtype = normalizeToken(body.reminder_type, 'reminder_type', 'custom');
  const stype = normalizeToken(body.source_type, 'source_type', null, { allowNull: true });
  const sid = normalizeSourceId(body.source_id);
  const enabled = normalizeBool(body.is_enabled, 'is_enabled', 1);
  const prio = normalizePriority(body.priority, 'medium');
  const notes = normalizeNotes(body.notes);
  const bad = pickFirstError(pid, title, date, time, rtype, stype, sid, enabled, prio, notes);
  if (bad) return { ok: false, message: bad.message };
  return {
    ok: true,
    value: {
      pregnancy_id: pid.value,
      title: title.value,
      trigger_date: date.value,
      trigger_time: time.value,
      reminder_type: rtype.value,
      source_type: stype.value,
      source_id: sid.value,
      is_enabled: enabled.value,
      priority: prio.value,
      notes: notes.value,
    },
  };
}

/**
 * 更新：只处理白名单里的字段；未出现的字段不动。
 * 显式传 null 可用于清空 trigger_date / trigger_time / source_type / source_id / notes。
 */
function validateUpdate(body) {
  if (!isPlainObject(body)) return { ok: false, message: '请求体格式无效' };
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  if (has('title')) {
    const r = normalizeTitle(body.title);
    if (!r.ok) return r;
    out.title = r.value;
  }
  if (has('trigger_date')) {
    const r = normalizeDate(body.trigger_date);
    if (!r.ok) return r;
    out.trigger_date = r.value;
  }
  if (has('trigger_time')) {
    const r = normalizeTime(body.trigger_time);
    if (!r.ok) return r;
    out.trigger_time = r.value;
  }
  if (has('reminder_type')) {
    const r = normalizeToken(body.reminder_type, 'reminder_type', 'custom');
    if (!r.ok) return r;
    out.reminder_type = r.value;
  }
  if (has('source_type')) {
    const r = normalizeToken(body.source_type, 'source_type', null, { allowNull: true });
    if (!r.ok) return r;
    out.source_type = r.value;
  }
  if (has('source_id')) {
    const r = normalizeSourceId(body.source_id);
    if (!r.ok) return r;
    out.source_id = r.value;
  }
  if (has('priority')) {
    const r = normalizePriority(body.priority, 'medium');
    if (!r.ok) return r;
    out.priority = r.value;
  }
  if (has('notes')) {
    const r = normalizeNotes(body.notes);
    if (!r.ok) return r;
    out.notes = r.value;
  }
  for (const field of ['is_enabled', 'is_completed', 'is_triggered']) {
    if (has(field)) {
      const r = normalizeBool(body[field], field, 0);
      if (!r.ok) return r;
      out[field] = r.value;
    }
  }
  if (!Object.keys(out).length) return { ok: false, message: '没有需要更新的字段' };
  return { ok: true, value: out };
}

/** upcoming 的 days：只收纯十进制数字串，非法回默认 7 天，越界夹到 1–365。 */
function parseUpcomingDays(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return UPCOMING_DEFAULT_DAYS;
  if (raw.length > 6) return UPCOMING_MAX_DAYS;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) return UPCOMING_MAX_DAYS;
  return Math.min(Math.max(n, 1), UPCOMING_MAX_DAYS);
}

module.exports = {
  TITLE_MAX,
  NOTES_MAX,
  PREGNANCY_ID_MAX,
  SOURCE_ID_MAX,
  UPCOMING_DEFAULT_DAYS,
  UPCOMING_MAX_DAYS,
  isPlainObject,
  isRealDate,
  normalizeTitle,
  normalizePregnancyId,
  normalizeDate,
  normalizeTime,
  normalizePriority,
  normalizeBool,
  normalizeToken,
  normalizeSourceId,
  normalizeNotes,
  validateCreate,
  validateUpdate,
  parseUpcomingDays,
  trimToMax,
};