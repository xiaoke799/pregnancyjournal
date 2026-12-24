'use strict';

/**
 * 孕囊大小（三径）与平均直径的归一（2026-12-25，v0.0.40）。
 *
 * 用户反馈：B 超报告单上写的是「孕囊回声，大小 14×13×10mm」，
 * 原记录项只有「孕囊平均直径 (mm)」一个数字，原始三径无处可记，用户得自己算平均值。
 * 现在：
 *   · 新增 daily_record.gestational_sac_size TEXT，存报告单上的原始大小（规范化成 14×13×10，单位 mm）；
 *   · gestational_sac（平均直径）仍是数值列，给趋势图 / 统计 / 旧客户端用；
 *   · 只要请求里带了孕囊大小，平均直径一律按所填径线均值（保留 1 位小数）计算并写入，
 *     不接受客户端另传一个互相矛盾的均值；
 *   · 未带大小时保持旧行为：只写 gestational_sac（老记录、旧客户端完全兼容）。
 *
 * 口径保守：仅校验格式与量程，不做任何医学判断；不同医院测量口径不同，以报告单和医生解读为准。
 */

const SAC_SIZE_MAX_MM = 120; // 单径上限：孕早期孕囊远小于此，超过基本是单位填错（cm 当 mm）
const SAC_AXES_MIN = 2;      // 允许只量两径（如 20×19mm），但单径不算「大小」
const SAC_AXES_MAX = 3;

/**
 * 规范化孕囊大小字符串。
 * 接受：全角/半角 ×、x、X、*、＊ 作分隔符；允许末尾带 mm / MM / 毫米；允许空白。
 * 返回：{ ok, empty, value, dims, mean } —— value 为规范化文本（如 '14×13×10'），mean 为均值（1 位小数）。
 */
function normalizeSacSize(raw) {
  if (raw === undefined || raw === null) return { ok: true, empty: true, value: null, dims: [], mean: null };
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { ok: false, empty: false, value: null, dims: [], mean: null, error: '孕囊大小格式无效，应为 14×13×10 这样的数字' };
  }
  let s = String(raw).trim();
  if (!s) return { ok: true, empty: true, value: null, dims: [], mean: null };
  // 去掉末尾单位（报告单里常见「14×13×10mm」）
  s = s.replace(/\s*(?:mm|毫米)\s*$/i, '').trim();
  if (!s) {
    return { ok: false, empty: false, value: null, dims: [], mean: null, error: '孕囊大小缺少数值，应为 14×13×10（单位 mm）' };
  }
  s = s.replace(/\s+/g, '').replace(/[xX*＊×]/g, '×');
  const parts = s.split('×');
  if (parts.length < SAC_AXES_MIN || parts.length > SAC_AXES_MAX) {
    return { ok: false, empty: false, value: null, dims: [], mean: null, error: '孕囊大小请填写 2～3 个数值，如 14×13×10（单位 mm）' };
  }
  const dims = [];
  for (const part of parts) {
    if (!/^\d+(?:\.\d+)?$/.test(part)) {
      return { ok: false, empty: false, value: null, dims: [], mean: null, error: '孕囊大小格式应为数字，如 14×13×10（单位 mm）' };
    }
    const n = Number(part);
    if (!Number.isFinite(n) || n <= 0 || n > SAC_SIZE_MAX_MM) {
      return { ok: false, empty: false, value: null, dims: [], mean: null, error: `孕囊大小每个数值需在 0～${SAC_SIZE_MAX_MM} mm 之间，请检查单位` };
    }
    dims.push(n);
  }
  const mean = Math.round((dims.reduce((a, b) => a + b, 0) / dims.length) * 10) / 10;
  const value = dims.map((n) => String(n)).join('×');
  return { ok: true, empty: false, value, dims, mean };
}

/**
 * 写入口统一处理：若 body 带 gestational_sac_size，校验并规范化，
 * 同时把 gestational_sac 设为三径均值（覆盖客户端传值，保证两列一致）。
 * 返回 { ok, body, error }；不修改调用方对象。
 */
function applySacFieldsToBody(body) {
  if (!body || typeof body !== 'object' || body.gestational_sac_size === undefined) {
    return { ok: true, body, error: null };
  }
  const r = normalizeSacSize(body.gestational_sac_size);
  if (!r.ok) return { ok: false, body: null, error: r.error };
  const next = Object.assign({}, body);
  if (r.empty) {
    next.gestational_sac_size = null;
    return { ok: true, body: next, error: null };
  }
  next.gestational_sac_size = r.value;
  next.gestational_sac = r.mean;
  return { ok: true, body: next, error: null };
}

module.exports = {
  SAC_SIZE_MAX_MM,
  SAC_AXES_MIN,
  SAC_AXES_MAX,
  normalizeSacSize,
  applySacFieldsToBody,
};