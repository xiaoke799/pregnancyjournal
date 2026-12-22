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
 */

function weekToStage(week) {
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
  if (!recipe || typeof recipe !== 'object') return false;
  const w = Number.isFinite(Number(week)) ? Number(week) : 0;
  const stage = weekToStage(w);
  const suitableStage = recipe.suitable_stage || [];
  if (Array.isArray(suitableStage) && !suitableStage.includes(stage)) return false;
  // 产后（week > 42）：周窗只到孕 42 周，不能拿它去卡产后（否则 nursing 永远不可达）
  if (stage === 'nursing') return true;
  const suitableWeeks = recipe.suitable_weeks || [0, 42];
  if (Array.isArray(suitableWeeks) && suitableWeeks.length >= 2) {
    if (w < suitableWeeks[0] || w > suitableWeeks[1]) return false;
  }
  return true;
}

module.exports = { weekToStage, matchesWeekStage };