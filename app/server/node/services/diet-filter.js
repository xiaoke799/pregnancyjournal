/**
 * 推荐食谱「孕周 × 阶段」筛选口径 —— routes/diet.js（/diet/recipes、/diet/spin）与
 * tools/verify/verify_recipes_data.js 的唯一出处。
 *
 * 背景（2026-12-22，P3-67）：
 *   这两个路由原先各自内联同一段过滤 ——
 *     ① suitable_weeks 周窗：week ∈ [w0, w1]；
 *     ② 阶段：weekToStage(week) 得到的阶段 ∈ suitable_stage。
 *   而 weekToStage 把 week > 42 定为 nursing（产后），recipes.json 里却全部 110 道菜的
 *   suitable_weeks 上限都是 42（周窗只描述孕期 0~42 周）。两道条件一叠加：
 *     week ≥ 43 ⇒ stage = nursing，但每一道菜都过不了 week ≤ 42 这关
 *     ⇒ GET /diet/recipes?week=43 返回 []，POST /diet/spin?week=43 回 1001「没有匹配的食谱」，
 *       95 道带 suitable_stage: 'nursing' 的菜在服务端 week 接口上永远不可达。
 *   网页端 DietView.vue 走 getAllRecipes()（?all=true）只按 suitable_stage 过滤，产后能选到菜；
 *   同一条口径在服务端接口上却是空池 —— 两端不一致。
 *
 * 口径（改这里一处即可）：
 *   · week → 阶段：≤0 preparing / ≤13 early / ≤27 mid / ≤42 late / >42 nursing
 *     （与 DietView.vue 的 currentStage 完全一致）；
 *   · stage === 'nursing'（week > 42）：「孕周窗」不再适用，只要求 suitable_stage 含 'nursing'
 *     （周窗上限 42 只到孕 42 周，不能拿来卡产后）；
 *   · 其余阶段：suitable_weeks 周窗 ∩ suitable_stage 双过滤，与原内联口径逐格一致。
 *
 * P3-119（2026-12-23）硬化：
 *   · weekToStage 只接受有限 number；非法输入（字符串 / NaN / Infinity / null）返回 null，
 *     不再因为所有比较都为 false 而一路落到 'nursing'（把脏输入当产后推荐）；
 *   · matchesWeekStage 不再把 '' / ' ' / true / [] / '0x0c' / '1e1'  coercion 成 0/1/12/10；
 *     非法 week 直接不匹配；
 *   · suitable_stage 不是非空数组、suitable_weeks 不是长度 2 的有限数字数组（或首尾倒置）
 *     时 fail-closed，不再跳过阶段/周窗校验把坏菜推荐给所有孕周；
 *   · parseWeekValue / pickSpinWeek 供 routes/diet.js 严格解析 query/body 里的 week：
 *     只认整数（±9999 内），'12abc'、'0x0a'、'1e1'、数组等一律按 0（与原缺省一致）。
 */

const WEEK_INT_RE = /^[+-]?\d{1,4}$/;

/** 严格解析周参数：只接受 number 安全整数或纯整数串（±9999），其余按 0（兼容缺省）。 */
function parseWeekValue(raw) {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && Math.abs(raw) <= 9999 ? raw : 0;
  if (typeof raw !== 'string') return 0;
  const s = raw.trim();
  if (!WEEK_INT_RE.test(s)) return 0;
  const n = Number(s);
  return Number.isSafeInteger(n) && Math.abs(n) <= 9999 ? n : 0;
}

/** /diet/spin 的周参数优先级：query 非空时以 query 为准（非法也不回落 body），否则读 body。 */
function pickSpinWeek(queryWeek, bodyWeek) {
  const hasQuery = queryWeek !== undefined && queryWeek !== null &&
    !(typeof queryWeek === 'string' && queryWeek.trim() === '');
  return parseWeekValue(hasQuery ? queryWeek : bodyWeek);
}

function weekToStage(week) {
  if (typeof week !== 'number' || !Number.isFinite(week)) return null;
  if (week <= 0) return 'preparing';
  if (week <= 13) return 'early';
  if (week <= 27) return 'mid';
  if (week <= 42) return 'late';
  return 'nursing';
}

/**
 * 这道菜在 week 这一周是否该被推荐。
 * @param {object} recipe recipes.json 里的一条
 * @param {number} week   孕周（>42 视为产后）
 */
function matchesWeekStage(recipe, week) {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) return false;
  const w = typeof week === 'number' && Number.isFinite(week) ? week : NaN;
  const stage = weekToStage(w);
  if (!stage) return false;
  const suitableStage = recipe.suitable_stage || [];
  if (!Array.isArray(suitableStage) || suitableStage.length === 0 || !suitableStage.includes(stage)) return false;
  // 产后（week > 42）：周窗只到孕 42 周，不能拿它去卡产后（否则 nursing 永远不可达）
  if (stage === 'nursing') return true;
  const rawWeeks = recipe.suitable_weeks;
  // 显式给了字段但不是长度 2 的数组 ⇒ 坏数据 fail-closed（null/undefined 才走默认周窗）
  if (rawWeeks != null && (!Array.isArray(rawWeeks) || rawWeeks.length !== 2)) return false;
  const suitableWeeks = recipe.suitable_weeks || [0, 42];
  if (!Array.isArray(suitableWeeks) || suitableWeeks.length !== 2) return false;
  const ws = suitableWeeks[0];
  const we = suitableWeeks[1];
  if (typeof ws !== 'number' || typeof we !== 'number' || !Number.isFinite(ws) || !Number.isFinite(we)) return false;
  if (ws < 0 || we < ws) return false;
  if (w < ws || w > we) return false;
  return true;
}

module.exports = { parseWeekValue, pickSpinWeek, weekToStage, matchesWeekStage };