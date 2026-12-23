'use strict';
/**
 * 导出落点的「写权限闸」判定（纯函数，便于直接测）。
 *
 * 背景：官方 FAQ《应用应如何验证访问者身份 / 如何校验用户输入的路径》要求
 *   ① 只接受存储卷（/vol*）下的绝对路径；
 *   ② **再限制到应用已获授权、且当前用户有权访问的目录**。
 * 本应用第 ① 条由 `_exportAllowedRoots()`（授权目录 / 共享目录 / 备份落点 / 手动确认目录 / 整卷兜底）把关，
 * 第 ② 条就是这里：落点若是**只靠整卷兜底**进来的，还要问一次开放 API「当前登录的 uid 能不能写」。
 *
 * 为什么单独抽出来：这个判定有三条分支（明确授权内 / 查不到 / 明确不可写），
 * 而真机才有的 open API 在本机（Windows/开发环境）永远不可用 —— 放在路由里就等于
 * 一条永远测不到的分支。抽成纯函数后，三条分支都能用假 aclRow 直接断言。
 *
 * 调用方口径（见 routes/export.js 的 POST /backup）：
 *   - `explicit`：落点是否已在「授权目录/共享目录/备份落点/手动确认目录」之内（= 应用确实拿到过授权）
 *   - `aclRow`：openApi.checkUserACL() 的单条结果；`null` 表示开放 API 不可用（查不到）
 *
 * 🔴 降级原则与 /permission-status、probeDiskUsage 一致：
 *    **查不到就放行**，由系统 ACL 兜底；只有明确回「不可写」才拒。
 *    绝不因为「非 fnOS / socket 不通」把正常导出挡死 —— 那是把参考实现当成了硬依赖。
 *    但「查得到 ALC 行、形状却不对」不放行：`explicit` 只认布尔 true，
 *    `aclRow` 只认普通对象且 `writable` 必须严格为 true（缺字段/字符串/数组一律拒绝）。
 *
 * @param {{explicit?: boolean, aclRow?: {writable?: boolean}|null}} input
 * @returns {{allow: boolean, reason: 'explicit'|'degraded'|'denied'|'writable'}}
 */
function decideWriteGate(input) {
  const { explicit, aclRow } = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
  if (explicit === true) return { allow: true, reason: 'explicit' };
  if (aclRow === null || aclRow === undefined) return { allow: true, reason: 'degraded' };
  if (typeof aclRow !== 'object' || Array.isArray(aclRow)) return { allow: false, reason: 'denied' };
  if (aclRow.writable === true) return { allow: true, reason: 'writable' };
  return { allow: false, reason: 'denied' };
}

const MAX_WALK_DEPTH = 64;

/**
 * 最近的「已存在」祖先（含自身）。
 *
 * 为什么要它：用户选的是一个**还不存在**的导出目录（应用会 mkdir 出来）。
 * 拿不存在的路径去问 checkUserACL，系统只认真实路径，回包是「不可写」——
 * 于是「新建一个子目录导出」这种最正常的用法会被自己的闸门挡死。
 * 所以要看的是「父目录我能不能写」。
 *
 * 非法 target（空串/对象/含 NUL）返回 null，调用方应视为「查不到」走降级；
 * 向上回溯最多 64 层（旧实现 8 层，深层未建目录会拿原路径去问 ACL 而误拒）。
 *
 * @param {string} target
 * @param {{existsSync?: Function, dirname?: Function, resolve?: Function}} [deps] 便于测试注入
 * @returns {string|null}
 */
function nearestExisting(target, deps) {
  if (typeof target !== 'string' || !target.trim() || target.indexOf('\0') !== -1) return null;
  const fs = require('fs');
  const p = require('path');
  const d = (deps && typeof deps === 'object') ? deps : {};
  const exists = typeof d.existsSync === 'function' ? d.existsSync : fs.existsSync;
  const dirname = typeof d.dirname === 'function' ? d.dirname : p.dirname;
  const resolve = typeof d.resolve === 'function' ? d.resolve : p.resolve;

  let cur;
  try { cur = resolve(target.trim()); } catch (e) { return null; }
  for (let i = 0; i < MAX_WALK_DEPTH; i++) {
    try { if (exists(cur)) return cur; } catch (e) { /* 权限/竞态，继续往上 */ }
    let up;
    try { up = dirname(cur); } catch (e) { return null; }
    if (typeof up !== 'string' || !up || up === cur) break;
    cur = up;
  }
  return cur;
}

module.exports = { decideWriteGate, nearestExisting, MAX_WALK_DEPTH };