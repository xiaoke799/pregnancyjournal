/**
 * 进程内串行写队列。
 *
 * 为什么需要（2026-12-06 实测）：`db.beginTransaction()` 在**已有未结束事务时直接抛错**，
 * 而 SQLite 的事务是连接级的（整个进程共用一个内存库连接）。「数胎动」恰恰是快速连点场景：
 *   请求 A: begin（depth=1）→ await 写第一句（让出事件循环）
 *   请求 B: begin → 抛「已有未结束的事务」→ catch 里 rollbackTransaction()
 *           → **把 A 还没提交的写入一起回滚掉**
 *   请求 A: 继续执行，发现事务没了……
 * 表现就是用户点了 3 次、界面显示 2 次，而库里到底有几条全看时序。
 *
 * 所有「多条语句 + 显式事务」的写路由都应经过 `serialize()`。
 * 代价可忽略：这些写都是本地 sql.js 同步调用，排队只是消除了 await 交错。
 */
let _chain = Promise.resolve();

/**
 * 把一次写任务排到队列尾部。
 * 非函数直接拒绝而不污染队列：`Promise.then(null)` 会静默沿用上一个任务的结果，
 * 调用方拿到一个「成功但没执行任何写」的假结果比抛错更难排查。
 * @template T
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
function serialize(fn) {
  if (typeof fn !== 'function') {
    return Promise.reject(new TypeError('serialize 需要传入函数'));
  }
  const p = _chain.then(fn, fn); // 前一个失败也要继续执行下一个
  _chain = p.then(() => {}, () => {});
  return p;
}

module.exports = { serialize };