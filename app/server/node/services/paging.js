/**
 * 分页参数解析 —— **唯一入口**。
 *
 * 为什么必须有：各路由原来直接 `parseInt(req.query.page_size)`，有两个真实边界坑：
 *   ① 负数：SQLite 的 `LIMIT -1` 表示**不限制**。`?page_size=-1` 会一次返回全表，
 *      记录多了就是内存/带宽放大（也算一条 DoS 路径）。
 *   ② 非数字：`parseInt('abc')` = NaN，绑定到 LIMIT 后行为依驱动而定，
 *      可能 0 行、也可能等同于不限制 —— 都不可预期。
 *   ③ 超大：`page_size=100000` 同样会把全表拉进内存。
 *
 * 统一夹到 [1, maxSize]，页码夹到 >= 1；返回值里带着解析后的 page/pageSize，
 * 响应体直接回传它们，前端看到的和实际生效的永远一致。
 */
function _toPositiveInt(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 1 ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (n >= 1 && Number.isSafeInteger(n)) return n;
  if (n >= 1) return Number.MAX_SAFE_INTEGER; // 超长数字串按超大值处理，交给上层 cap 夹取
  return null;
}

function paging(query = {}, { defaultSize = 20, maxSize = 200, maxPage = 1000000 } = {}) {
  const q = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  const defSize = Number.isSafeInteger(defaultSize) && defaultSize >= 1 ? defaultSize : 20;
  const capSize = Number.isSafeInteger(maxSize) && maxSize >= 1 ? maxSize : 200;
  const capPage = Number.isSafeInteger(maxPage) && maxPage >= 1 ? maxPage : 1000000;
  const rawPage = _toPositiveInt(q.page);
  const rawSize = _toPositiveInt(q.page_size != null ? q.page_size : q.pageSize);
  const page = rawPage !== null ? (rawPage > capPage ? capPage : rawPage) : 1;
  const pageSize = rawSize !== null ? Math.min(rawSize, capSize) : defSize;
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

module.exports = { paging };
