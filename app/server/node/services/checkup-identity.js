/**
 * 产检「标记完成」的身份判定 —— 写入侧与读取侧共用同一把尺子。
 *
 * 背景（2026-12-10，F4）：`[cs_00X]` 是排期表的**序号**，不是稳定身份。
 * 排期表从 16 条校正为 15 条后，序号整体前移：记录里存着 `[cs_002]` 的那条，
 * 当初指的是另一项检查（现存 4 条记录已错位，只是 `is_completed=0` 才没爆出来）。
 * 一旦这些记录被置为已完成，界面会把「8 周的 B 超」当成「11 周的 NT」来贴标签，
 * 用户的完成状态就挂到了别的检查上。
 *
 * 口径：**记录自述优先，tag 只当去重键**。
 *   取到 tag 指向的排期条目后，先核对这条记录自己说的话：
 *     · `gestational_week` 落在该条目的周区间（±1 周容差），或
 *     · `checkup_type` 与条目标题互相包含（去括号后 ≥2 字）
 *   两者都说不通 ⇒ 视为**陈旧标记**：这个 tag 不参与完成判定，改由「周区间命中」接管，
 *   展示侧也不许用它改写记录的名字与周数。
 *   记录自己没写周数也没写类型（早期数据）⇒ 无从证伪，按原样接受（宁可认，不乱否）。
 *
 * P3-119（2026-12-23）：周数按严格十进制解析（空值/空白/布尔/数组/十六进制/科学计数/
 * Infinity 一律按「没写」处理，不再 Number(null)=0 把早期数据误判成陈旧）；排期条目 id
 * 只收字符串，周区间起止值缺失/非法/倒置不再伪造命中；重复 tag 去重；汇总的 weeks 只记
 * 有效数字孕周（修正字符串 "6" 与数字 6 在 Set 里对不上的问题）；异常行/排期条目不炸整张表。
 */

const MARK = '从产检时间表标记完成';
const TAG_RE = /\[cs_[A-Za-z0-9_-]+\]/g;
const WEEK_TOLERANCE = 1;
const DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** 严格十进制数值：只收有限 number 或纯十进制字符串；其余（null/空白/布尔/数组/十六进制/科学计数/Infinity）返回 null */
function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || !DECIMAL_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 从 notes 里取出所有 `[cs_00X]` 的 id（不带方括号）；同一 id 只保留一次，异常 notes 不抛。 */
function tagIdsOf(notes) {
  if (notes == null) return [];
  let text;
  if (typeof notes === 'string') {
    text = notes;
  } else {
    try { text = String(notes); } catch (e) { return []; }
  }
  if (text.indexOf(MARK) === -1) return [];
  const seen = new Set();
  const ids = [];
  for (const tag of (text.match(TAG_RE) || [])) {
    const id = tag.slice(1, -1);
    if (!seen.has(id)) { seen.add(id); ids.push(id); }
  }
  return ids;
}

/** 条目标题去掉括号备注后的主体，用来做"互相包含"比较（'NT检查（早期唐筛）' → 'NT检查'）。 */
function coreName(name) {
  if (typeof name !== 'string') return '';
  let text = name.trim();
  // 反复剥括号：支持嵌套与前置括号（'（建档）早孕检查' → '早孕检查'），落单括号也清掉
  let prev;
  do {
    prev = text;
    text = text.replace(/[（(][^（）()]*[）)]/g, '').trim();
  } while (text !== prev);
  return text.replace(/[（）()]/g, ' ').replace(/[\s\u3000]+/g, ' ').trim();
}

/** 名字比较键：去括号、忽略大小写与空白（'NT 检查' 与 'nt检查'、'b超' 与 'B超' 视为同名）。 */
function nameKey(name) {
  return coreName(name).toLowerCase().replace(/[\s\u3000]+/g, '');
}

function weekMatches(row, item) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const week = toFiniteNumber(row.gestational_week);
  if (week === null || week < 0) return null;            // 记录没写周数 / 周数非法 → 无从判断
  const start = toFiniteNumber(item.week_start);
  if (start === null || start < 0) return null;          // 条目没有合法周区间起点 → 无从判断
  const rawEnd = item.week_end;
  const end = (rawEnd === undefined || rawEnd === null || (typeof rawEnd === 'string' && rawEnd.trim() === ''))
    ? start
    : toFiniteNumber(rawEnd);
  if (end === null || end < start) return null;          // 终点非法或倒置 → 不伪造命中
  return week >= start - WEEK_TOLERANCE && week <= end + WEEK_TOLERANCE;
}

function nameMatches(row, item) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (typeof row.checkup_type !== 'string' || typeof item.name !== 'string') return null;
  const rowKey = nameKey(row.checkup_type);
  const itemKey = nameKey(item.name);
  if (Array.from(rowKey).length < 2 || Array.from(itemKey).length < 2) return null; // 没有可比对的名字 → 无从判断
  return rowKey.includes(itemKey) || itemKey.includes(rowKey);
}

/**
 * 这条记录能否用 tag 认领该条目。
 * @returns {boolean} true = 可用；false = 陈旧标记（自述与条目对不上）
 */
function tagIsFresh(row, item) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const week = weekMatches(row, item);
  const name = nameMatches(row, item);
  // 任一自述证据成立即可认领；有证据且不成立 ⇒ 陈旧
  if (week === true || name === true) return true;
  if (week === false || name === false) return false;
  return true;   // 两条都无从判断（早期数据）→ 保守接受
}

/**
 * 汇总「已完成」的标记信息，供产检列表与首页共用。
 * @param {Array} completedRows 已完成的 prenatal_checkup 行（至少含 gestational_week / notes / checkup_date / checkup_type）
 * @param {Array} scheduleItems 当前排期表
 * @returns {{ids: Set<string>, atById: Object<string,string>, weeks: Set<number>}}
 */
function summarizeCompleted(completedRows, scheduleItems) {
  const ids = new Set();
  const atById = {};
  const weeks = new Set();
  const byId = Object.create(null);
  for (const item of (Array.isArray(scheduleItems) ? scheduleItems : [])) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (typeof item.id !== 'string' || !item.id) continue;
    byId[item.id] = item;
  }

  for (const row of (Array.isArray(completedRows) ? completedRows : [])) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const week = toFiniteNumber(row.gestational_week);
    if (week !== null && week >= 0) weeks.add(week);
    const day = typeof row.checkup_date === 'string' ? row.checkup_date.slice(0, 10) : '';
    for (const id of tagIdsOf(row.notes)) {
      if (!tagIsFresh(row, byId[id])) continue;   // 陈旧标记：不认，留给周区间命中兜底
      ids.add(id);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && (!Object.prototype.hasOwnProperty.call(atById, id) || day < atById[id])) {
        atById[id] = day;
      }
    }
  }
  return { ids, atById, weeks };
}

module.exports = { MARK, TAG_RE, WEEK_TOLERANCE, tagIdsOf, coreName, tagIsFresh, summarizeCompleted };