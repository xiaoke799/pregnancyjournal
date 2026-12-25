/**
 * 自定义记录条目定义的校验与归一化（routes/custom-record.js 与验证套件共用）。
 *
 * P3-119（2026-12-23）加固：
 *   · 请求体只接受普通对象；名称 / 单位 / 选项 / 图标只接受字符串，不再把 123 / true /
 *     数组 / 对象用 String() 悄悄 coercion 成「123」「[object Object]」；
 *   · 长度按 Unicode 码点计数（emoji 不再按 2 个字误伤），并拒绝控制字符与零宽/双向控制符；
 *   · 选项不再是数组或字符串、数组里混入非字符串时明确报错，不再把对象变成选项；
 *   · 落库定义读取时也过同一套约束：非法 id/kind/名称、重复 id、空选项定义、超过 30 条
 *     的脏 JSON 一律归一/丢弃，颜色只认 6 位十六进制（与前端 custom-record.ts 同口径）；
 *   · 生成 cr_ + 12 位小写 hex 的唯一 id（显式查重，不依赖数据库 id 恰好是 UUID 的形状）；
 *   · 同名比较忽略首尾空白与英文大小写（「Weight」与「weight」算重名）。
 */

const crypto = require('crypto');

const MAX_TYPES = 30;
const MAX_NAME_LEN = 16;
const MAX_UNIT_LEN = 10;
const MAX_OPTION_LEN = 20;
const MAX_OPTIONS = 12;
const MAX_ICON_POINTS = 4;
const DEFAULT_ICON = '📝';
const KINDS = ['number', 'text', 'option'];
// 自定义症状（2026-12-25 用户需求）：只是贴在症状数组里的一个标签，没有 id / 类型。
// 上限与前端 utils/custom-symptom.ts 保持同口径。
const MAX_SYMPTOMS = 30;
const MAX_SYMPTOM_LEN = 16;
// 与前端自定义条目卡片的 --item-color 同一组色
const COLORS = ['#0ea5e9', '#8b5cf6', '#14b8a6', '#f59e0b', '#ec4899', '#6366f1', '#22c55e', '#f97316'];
const ID_RE = /^cr_[a-z0-9]+$/i;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// 换行 / 制表 / NUL 等控制字符，以及零宽空格、BOM、双向覆盖等不可见字符
const BAD_CHAR_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function codePointLength(text) {
  return Array.from(text).length;
}

function truncateCodePoints(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') : text;
}

/** 同名键：trim + 忽略英文大小写（中文不受影响），用于新建/改名的重名检查。 */
function nameKey(name) {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

function sameName(a, b) {
  const ka = nameKey(a);
  return !!ka && ka === nameKey(b);
}

/** 校验并归一化请求体；返回 { error } 或 { value: { name, kind, unit, options, icon } } */
function validatePayload(body) {
  if (!isPlainObject(body)) return { error: '请求内容格式不正确' };

  if (body.name !== undefined && body.name !== null && typeof body.name !== 'string') {
    return { error: '记录项名称格式不正确' };
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { error: '请填写记录项名称' };
  if (BAD_CHAR_RE.test(name)) return { error: '名称不能包含换行或特殊控制字符' };
  if (codePointLength(name) > MAX_NAME_LEN) return { error: `名称最多 ${MAX_NAME_LEN} 个字` };

  if (body.kind !== undefined && body.kind !== null && typeof body.kind !== 'string') {
    return { error: '类型只能是 数值 / 文本 / 选项' };
  }
  const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
  if (!KINDS.includes(kind)) return { error: '类型只能是 数值 / 文本 / 选项' };

  let unit = '';
  if (kind === 'number') {
    if (body.unit !== undefined && body.unit !== null && typeof body.unit !== 'string') {
      return { error: '单位格式不正确' };
    }
    unit = typeof body.unit === 'string' ? body.unit.trim() : '';
    if (BAD_CHAR_RE.test(unit)) return { error: '单位不能包含换行或特殊控制字符' };
    if (codePointLength(unit) > MAX_UNIT_LEN) return { error: `单位最多 ${MAX_UNIT_LEN} 个字` };
  }

  let options = [];
  if (kind === 'option') {
    let rawList;
    if (Array.isArray(body.options)) {
      for (const raw of body.options) {
        if (typeof raw !== 'string') return { error: '选项格式不正确' };
      }
      rawList = body.options;
    } else if (typeof body.options === 'string') {
      rawList = body.options.split(/[,，、\r\n]/);
    } else if (body.options === undefined || body.options === null) {
      rawList = [];
    } else {
      return { error: '选项格式不正确' };
    }
    const seen = new Set();
    for (const raw of rawList) {
      const o = raw.trim();
      if (!o) continue;
      if (BAD_CHAR_RE.test(o)) return { error: '选项不能包含换行或特殊控制字符' };
      if (codePointLength(o) > MAX_OPTION_LEN) return { error: `单个选项最多 ${MAX_OPTION_LEN} 个字` };
      if (!seen.has(o)) { seen.add(o); options.push(o); }
    }
    if (options.length === 0) return { error: '「选项」类型至少要填 1 个选项' };
    if (options.length > MAX_OPTIONS) return { error: `选项最多 ${MAX_OPTIONS} 个` };
  }

  if (body.icon !== undefined && body.icon !== null && typeof body.icon !== 'string') {
    return { error: '图标格式不正确' };
  }
  let icon = typeof body.icon === 'string' ? body.icon.trim() : '';
  if (BAD_CHAR_RE.test(icon)) return { error: '图标不能包含换行或特殊控制字符' };
  if (codePointLength(icon) > MAX_ICON_POINTS) icon = truncateCodePoints(icon, MAX_ICON_POINTS);
  if (!icon) icon = DEFAULT_ICON;

  return { value: { name, kind, unit, options, icon } };
}

/** 读库定义归一化：坏数据一律归零/丢弃，不让一份脏 JSON 把接口打挂或把非法项暴露给前端。 */
function normalizeStoredTypes(parsed) {
  if (!Array.isArray(parsed)) return [];
  const out = [];
  const seenIds = new Set();
  for (const raw of parsed) {
    if (out.length >= MAX_TYPES) break;
    if (!isPlainObject(raw)) continue;
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id) || seenIds.has(raw.id)) continue;
    if (typeof raw.name !== 'string') continue;
    let name = raw.name.trim();
    if (!name || BAD_CHAR_RE.test(name)) continue;
    name = truncateCodePoints(name, MAX_NAME_LEN);
    if (!KINDS.includes(raw.kind)) continue;
    const kind = raw.kind;

    let unit = '';
    if (kind === 'number' && typeof raw.unit === 'string') {
      unit = raw.unit.replace(BAD_CHAR_RE, '').trim();
      unit = truncateCodePoints(unit, MAX_UNIT_LEN);
    }

    let options = [];
    if (kind === 'option') {
      if (!Array.isArray(raw.options)) continue;
      const seenOpt = new Set();
      for (const rawOpt of raw.options) {
        if (typeof rawOpt !== 'string') continue;
        let o = rawOpt.replace(BAD_CHAR_RE, '').trim();
        if (!o) continue;
        o = truncateCodePoints(o, MAX_OPTION_LEN);
        if (!seenOpt.has(o)) {
          seenOpt.add(o);
          options.push(o);
          if (options.length >= MAX_OPTIONS) break;
        }
      }
      if (options.length === 0) continue;
    }

    let icon = typeof raw.icon === 'string' ? raw.icon.replace(BAD_CHAR_RE, '').trim() : '';
    icon = truncateCodePoints(icon, MAX_ICON_POINTS);
    if (!icon) icon = DEFAULT_ICON;
    const color = typeof raw.color === 'string' && COLOR_RE.test(raw.color.trim())
      ? raw.color.trim()
      : COLORS[0];
    const createdAt = typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt.trim() : null;
    const updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : null;

    seenIds.add(raw.id);
    out.push({ id: raw.id, name, kind, unit, options, icon, color, createdAt, updatedAt });
  }
  return out;
}

/** 生成唯一自定义条目 id（cr_ + 12 位小写 hex），最多重试 10 次；仍冲突返回 null。 */
function generateTypeId(list) {
  const used = new Set((Array.isArray(list) ? list : []).map((t) => t && t.id));
  for (let i = 0; i < 10; i++) {
    const id = 'cr_' + crypto.randomBytes(6).toString('hex');
    if (!used.has(id)) return id;
  }
  return null;
}

/**
 * 自定义症状名称校验（POST /custom-symptoms 与前端 utils/custom-symptom.ts 同口径）。
 * 与自定义记录项一致：严格字符串、按 Unicode 码点计数、拒绝控制/零宽字符；
 * 另外不允许 `/` 与 `\` —— 名称会进 DELETE 路径段，也避免把标签拼进别处时产生歧义。
 */
function validateSymptomPayload(body) {
  if (!isPlainObject(body)) return { error: '请求内容格式不正确' };
  if (body.name !== undefined && body.name !== null && typeof body.name !== 'string') {
    return { error: '症状名称格式不正确' };
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { error: '请填写症状名称' };
  if (BAD_CHAR_RE.test(name)) return { error: '症状名称不能包含换行或特殊控制字符' };
  if (/[\/\\]/.test(name)) return { error: '症状名称不能包含斜杠' };
  if (codePointLength(name) > MAX_SYMPTOM_LEN) return { error: `症状名称最多 ${MAX_SYMPTOM_LEN} 个字` };
  return { value: { name } };
}

/** 读库的自定义症状：只收字符串、去重（忽略大小写与首尾空白）、过滤脏值并截断到上限。 */
function normalizeStoredSymptoms(parsed) {
  if (!Array.isArray(parsed)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of parsed) {
    if (out.length >= MAX_SYMPTOMS) break;
    if (typeof raw !== 'string') continue;
    let name = raw.replace(BAD_CHAR_RE, '').trim();
    if (!name || /[\/\\]/.test(name)) continue;
    name = truncateCodePoints(name, MAX_SYMPTOM_LEN);
    const key = nameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

module.exports = {
  MAX_TYPES,
  MAX_NAME_LEN,
  MAX_UNIT_LEN,
  MAX_OPTION_LEN,
  MAX_OPTIONS,
  MAX_ICON_POINTS,
  DEFAULT_ICON,
  KINDS,
  COLORS,
  MAX_SYMPTOMS,
  MAX_SYMPTOM_LEN,
  validatePayload,
  normalizeStoredTypes,
  validateSymptomPayload,
  normalizeStoredSymptoms,
  nameKey,
  sameName,
  generateTypeId,
};