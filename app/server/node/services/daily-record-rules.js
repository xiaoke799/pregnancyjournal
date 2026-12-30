'use strict';

/**
 * 日常记录写读口径的唯一纯函数入口（P3-120）。
 *
 * daily-record.js 同时承担 POST upsert、PUT 单改、列表 / 按日 / 会话查询与日记插图。
 * 过去这些边界口径散在路由里，且多为 JS 隐式转换：
 *   · 读侧 Number('0x10') / Number('Infinity') 会把脏文本当数字；
 *   · record_date 用 new Date() 兜底，'2026-02-30' 会滚成 3 月 2 日、
 *     带时区的时间戳在东八区会悄悄跨到第二天；
 *   · custom_records 用普通对象接收键值，'__proto__' 这类键能钻原型链；
 *   · 请求体 / pregnancy_id / 数值字段没有形状校验，数组、对象、布尔值一路进 SQLite。
 * 这里收成纯函数，路由只做接线与响应，验证套件可直接对行为做 Red / Break。
 */

const config = require('../config');

const CUSTOM_RECORDS_MAX_KEYS = 60;
const CUSTOM_RECORDS_TEXT_MAX = 500;
const CUSTOM_RECORDS_NUMBER_ABS_MAX = 1e9;
const CUSTOM_RECORDS_RAW_MAX = 64 * 1024;
const CUSTOM_RECORDS_KEY_RE = /^[A-Za-z0-9_]{1,40}$/;
// 按记录项隔离的备注（record_notes，TEXT JSON）：{ <记录类型>: 备注 }。
// 与「按天共享」的 note 不同，这里每一项只归自己的类型；键名允许字母数字下划线和连字符
// （内置类型如 blood_pressure，自定义项如 cr_xxx），值最多 500 字。
const RECORD_NOTES_MAX_KEYS = 60;
const RECORD_NOTES_TEXT_MAX = 500;
const RECORD_NOTES_RAW_MAX = 16 * 1024;
const RECORD_NOTES_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// 控制字符 / 零宽 / BOM / 双向控制符：与 custom-record-rules 的不可见字符口径一致
const BAD_CHAR_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;
const STRICT_DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const PREGNANCY_ID_MAX = 128;

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** 严格十进制数字：仅有限 number（非字符串）或纯十进制串；拒绝十六进制/科学计数/Infinity/空白。 */
function parseStrictNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!STRICT_DECIMAL_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 读侧数值归一：只把严格十进制字符串转成 number，非法文本原样保留（不丢老数据、不误转）。 */
function normalizeNumericFields(row, numericFields) {
  if (!isPlainObject(row) || !Array.isArray(numericFields)) return row;
  for (const f of numericFields) {
    if (typeof f !== 'string') continue;
    const v = row[f];
    if (typeof v === 'string') {
      const n = parseStrictNumber(v);
      if (n !== null) row[f] = n;
    }
  }
  return row;
}

/**
 * custom_records 落库归一：
 *   · 只收普通对象；数组 / 标量 / 坏 JSON / 超长原文 → NULL；
 *   · 键只认 [A-Za-z0-9_]{1,40}，拒绝 __proto__/constructor/prototype；
 *   · 数值必须是有限 number 且 |v| <= 1e9；
 *   · 字符串去首尾空白、拒绝控制/零宽/双向字符、按码点计长 <= 500；
 *   · 最多 60 个键；归一后为空 → NULL。
 */
function sanitizeCustomRecords(raw) {
  if (raw == null || raw === '') return null;
  let obj = raw;
  if (typeof raw === 'string') {
    if (raw.length > CUSTOM_RECORDS_RAW_MAX) return null;
    try { obj = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!isPlainObject(obj)) return null;
  const out = Object.create(null);
  let n = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (n >= CUSTOM_RECORDS_MAX_KEYS) break;
    if (!CUSTOM_RECORDS_KEY_RE.test(k) || DANGEROUS_KEYS.has(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= CUSTOM_RECORDS_NUMBER_ABS_MAX) {
      out[k] = v;
      n++;
      continue;
    }
    if (typeof v === 'string') {
      // 先查不可见字符再去首尾空白：前导 BOM/零宽字符不能被 trim 顺手洗白
      if (BAD_CHAR_RE.test(v)) continue;
      const s = v.trim();
      if (!s) continue;
      if (Array.from(s).length > CUSTOM_RECORDS_TEXT_MAX) continue;
      out[k] = s;
      n++;
    }
  }
  return n > 0 ? JSON.stringify(out) : null;
}

/** 解析 record_notes（对象或 JSON 字符串）→ 安全普通对象；非法/空返回 {}。 */
function parseRecordNotes(raw) {
  if (raw == null || raw === '') return {};
  let obj = raw;
  if (typeof raw === 'string') {
    if (raw.length > RECORD_NOTES_RAW_MAX) return {};
    try { obj = JSON.parse(raw); } catch (e) { return {}; }
  }
  if (!isPlainObject(obj)) return {};
  const out = Object.create(null);
  let n = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (n >= RECORD_NOTES_MAX_KEYS) break;
    if (!RECORD_NOTES_KEY_RE.test(k) || DANGEROUS_KEYS.has(k)) continue;
    if (typeof v !== 'string') continue;
    if (BAD_CHAR_RE.test(v)) continue;
    const s = v.trim();
    if (!s) continue;
    out[k] = Array.from(s).slice(0, RECORD_NOTES_TEXT_MAX).join('');
    n++;
  }
  return out;
}

/**
 * record_notes 写入补丁归一：
 *   · 只收普通对象/JSON 字符串；键名合法且非原型污染键；
 *   · 非空字符串 → 设置该记录项备注（去首尾空白、截到 500 字）；
 *   · 空字符串 / null → 删除该记录项备注（用于用户清空备注）；
 *   · 其它值忽略；无有效条目返回 null（表示不改动）。
 */
function sanitizeRecordNotesPatch(raw) {
  if (raw == null || raw === '') return null;
  let obj = raw;
  if (typeof raw === 'string') {
    if (raw.length > RECORD_NOTES_RAW_MAX) return null;
    try { obj = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!isPlainObject(obj)) return null;
  const out = Object.create(null);
  let n = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (n >= RECORD_NOTES_MAX_KEYS) break;
    if (!RECORD_NOTES_KEY_RE.test(k) || DANGEROUS_KEYS.has(k)) continue;
    if (v === null || v === '') {
      out[k] = null;
      n++;
      continue;
    }
    if (typeof v !== 'string') continue;
    if (BAD_CHAR_RE.test(v)) continue;
    const s = v.trim();
    if (!s) {
      out[k] = null;
      n++;
      continue;
    }
    out[k] = Array.from(s).slice(0, RECORD_NOTES_TEXT_MAX).join('');
    n++;
  }
  return n > 0 ? out : null;
}

/**
 * 把 record_notes 补丁合并进已有值并序列化为落库字符串（空对象 → NULL）。
 * 未在补丁里出现的记录项保持原值，避免一个记录项保存时抹掉别的记录项备注。
 */
function mergeRecordNotes(existingRaw, patchRaw) {
  const base = parseRecordNotes(existingRaw);
  const patch = sanitizeRecordNotesPatch(patchRaw);
  if (!patch) {
    const keys = Object.keys(base);
    return keys.length > 0 ? JSON.stringify(base) : null;
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete base[k];
    else base[k] = v;
  }
  const keys = Object.keys(base);
  return keys.length > 0 ? JSON.stringify(base) : null;
}

/**
 * record_date 归一：
 *   · 缺失 / 空串 → 今天；
 *   · 合法 YYYY-MM-DD 原样；YYYY-M-D / YYYY/M/D 仅当日历真实存在时补零；
 *   · 带时间后缀（ISO / 空格分隔）只取前段日历日，不按 UTC 转本地而跨天；
 *   · 2026-02-30 这类 JS 会滚动的日期、非字符串一律拒绝，不再静默写成今天或 3 月 2 日。
 */
function resolveRecordDate(raw, today) {
  const fallbackToday = (typeof today === 'string' && config.isValidDate(today))
    ? today
    : config.localToday();
  const ERR = 'record_date 不是合法日期（应为 YYYY-MM-DD）';
  if (raw == null || raw === '') return { ok: true, value: fallbackToday, repaired: false };
  if (typeof raw !== 'string') return { ok: false, value: null, repaired: false, error: ERR };
  const s = raw.trim();
  if (config.isValidDate(s)) return { ok: true, value: s, repaired: s !== raw };
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  if (!m) return { ok: false, value: null, repaired: false, error: ERR };
  const y = m[1];
  const mo = String(Number(m[2])).padStart(2, '0');
  const d = String(Number(m[3])).padStart(2, '0');
  const candidate = `${y}-${mo}-${d}`;
  if (!config.isValidDate(candidate)) return { ok: false, value: null, repaired: false, error: ERR };
  if (m[4] !== undefined) {
    const hh = Number(m[4]);
    const mm = Number(m[5]);
    const ss = m[6] === undefined ? 0 : Number(m[6]);
    if (hh > 23 || mm > 59 || ss > 59) {
      return { ok: false, value: null, repaired: false, error: ERR };
    }
  }
  return { ok: true, value: candidate, repaired: candidate !== raw };
}

/** pregnancy_id 只收非空字符串（去首尾空白、<=128、无控制字符）；数组/对象/数字不再进 SQL 绑定。 */
function normalizePregnancyId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > PREGNANCY_ID_MAX || BAD_CHAR_RE.test(s)) return null;
  return s;
}

/**
 * 写请求体预检（POST / PUT 共用）：
 *   · 必须普通对象；
 *   · 数值列允许 null / ''（清空）或有限非负 number / 严格十进制串（转 number）；
 *     负数、十六进制、科学计数、布尔、对象、数组均拒绝；
 *   · custom_records 原样留给 sanitizeCustomRecords；
 *   · 文本列只收 string / number / null（拒绝对象数组布尔与 NUL），避免对象被 SQLite 强转/抛错。
 * 返回浅拷贝 body，不修改调用方原对象。
 */
function prepareWriteBody(raw, numericFields) {
  if (!isPlainObject(raw)) return { ok: false, body: null, error: '请求体格式无效' };
  const numericSet = new Set(Array.isArray(numericFields) ? numericFields : []);
  const body = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'custom_records' || k === 'record_notes') {
      body[k] = v;
      continue;
    }
    if (numericSet.has(k)) {
      if (v === undefined || v === null || v === '') {
        body[k] = v;
        continue;
      }
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) return { ok: false, body: null, error: `${k} 需为数字` };
        if (v < 0) return { ok: false, body: null, error: `${k} 不能为负数` };
        body[k] = v;
        continue;
      }
      if (typeof v === 'string') {
        const n = parseStrictNumber(v);
        // 兼容既有 PUT 通用改字段契约：数值列上的历史非十进制文本原样保留，
        // 只把严格十进制串归一成 number；负数与结构化脏值仍然拒绝。
        if (n === null) {
          body[k] = v;
          continue;
        }
        if (n < 0) return { ok: false, body: null, error: `${k} 不能为负数` };
        body[k] = n;
        continue;
      }
      return { ok: false, body: null, error: `${k} 需为数字` };
    }
    if (v === undefined || v === null) {
      body[k] = v;
      continue;
    }
    if (typeof v === 'string') {
      if (v.includes('\u0000')) return { ok: false, body: null, error: `${k} 含非法字符` };
      body[k] = v;
      continue;
    }
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return { ok: false, body: null, error: `${k} 格式无效` };
      body[k] = v;
      continue;
    }
    return { ok: false, body: null, error: `${k} 格式无效` };
  }
  return { ok: true, body, error: null };
}

module.exports = {
  CUSTOM_RECORDS_MAX_KEYS,
  CUSTOM_RECORDS_TEXT_MAX,
  CUSTOM_RECORDS_NUMBER_ABS_MAX,
  CUSTOM_RECORDS_RAW_MAX,
  RECORD_NOTES_MAX_KEYS,
  RECORD_NOTES_TEXT_MAX,
  RECORD_NOTES_RAW_MAX,
  isPlainObject,
  parseStrictNumber,
  normalizeNumericFields,
  sanitizeCustomRecords,
  parseRecordNotes,
  sanitizeRecordNotesPatch,
  mergeRecordNotes,
  resolveRecordDate,
  normalizePregnancyId,
  prepareWriteBody,
};