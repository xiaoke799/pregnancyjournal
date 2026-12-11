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
 */

const MARK = '从产检时间表标记完成';
const TAG_RE = /\[cs_[A-Za-z0-9_-]+\]/g;
const WEEK_TOLERANCE = 1;

/** 从 notes 里取出所有 `[cs_00X]` 的 id（不带方括号）。 */
function tagIdsOf(notes) {
  const text = String(notes || '');
  if (text.indexOf(MARK) === -1) return [];
  return (text.match(TAG_RE) || []).map(tag => tag.slice(1, -1));
}

/** 条目标题去掉括号备注后的主体，用来做"互相包含"比较（'NT检查（早期唐筛）' → 'NT检查'）。 */
function coreName(name) {
  return String(name || '').split(/[（(]/)[0].trim();
}

function weekMatches(row, item) {
  const week = Number(row && row.gestational_week);
  if (!Number.isFinite(week)) return null;              // 记录没写周数 → 无从判断
  const start = Number(item && item.week_start);
  if (!Number.isFinite(start)) return null;             // 条目没有周区间 → 无从判断
  const end = Number(item.week_end) || start;
  return week >= start - WEEK_TOLERANCE && week <= end + WEEK_TOLERANCE;
}

function nameMatches(row, item) {
  const rowName = String((row && row.checkup_type) || '').trim();
  const itemCore = coreName(item && item.name);
  if (!rowName || itemCore.length < 2) return null;      // 没有可比对的名字 → 无从判断
  const rowCore = coreName(rowName);
  if (rowCore.length < 2) return null;
  return rowCore.includes(itemCore) || itemCore.includes(rowCore);
}

/**
 * 这条记录能否用 tag 认领该条目。
 * @returns {boolean} true = 可用；false = 陈旧标记（自述与条目对不上）
 */
function tagIsFresh(row, item) {
  if (!item) return false;
  const week = weekMatches(row, item);
  const name = nameMatches(row, item);
  // 任一自述证据成立即可认领；两条证据都存在且都否 ⇒ 陈旧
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
  const byId = {};
  for (const item of (scheduleItems || [])) byId[item.id] = item;

  for (const row of (completedRows || [])) {
    if (row && row.gestational_week != null) weeks.add(row.gestational_week);
    const day = String((row && row.checkup_date) || '').slice(0, 10);
    for (const id of tagIdsOf(row && row.notes)) {
      if (!tagIsFresh(row, byId[id])) continue;   // 陈旧标记：不认，留给周区间命中兜底
      ids.add(id);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && (!atById[id] || day < atById[id])) atById[id] = day;
    }
  }
  return { ids, atById, weeks };
}

module.exports = { MARK, TAG_RE, WEEK_TOLERANCE, tagIdsOf, coreName, tagIsFresh, summarizeCompleted };
