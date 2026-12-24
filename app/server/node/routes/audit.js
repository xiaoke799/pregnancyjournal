/**
 * NAS 侧数据对账（第 171 轮，2026-12-20）
 *
 *   GET  /sync/audit      巡检（只读）：孤儿行 / 没版本号 / 同日重复 / 过期留痕 / 缺文件 / 冲突 / 设备
 *   POST /sync/audit/fix  修复：{ kind: 'stamp'|'orphan'|'dup'|'tombstone'|'file', table? }
 *   POST /sync/audit/restore  从备份补回一个缺文件：{ path, sha? }（第 176 轮）
 *
 * 【restore 为什么回 200 却带 ambiguous】它多半不成问题：备份里只有一份同名文件就直接补回。
 * 真正的分歧是「同名但备份里有好几个不同字节的版本」—— 这时不替人选，把候选（sha / 大小 / mtime）
 * 交回网页让人点一份。用 HTTP 200 + `data.ambiguous` 而不是 409，是因为前端 axios 拦截器
 * 会把非 2xx 一律 reject 掉响应体，候选清单就带不回来了。
 *
 * 【为什么鉴权要收紧一等】
 * 巡检本身只读，手机端看一眼没有坏处（还能顺手告诉用户"NAS 那边有 3 条孤儿行"）。
 * 但**修复会真的删行**，而删除会写 tombstone、进而让所有手机把本地那份也删掉 ——
 * 这是"一个人替全家做了不可逆决定"，所以只允许网页侧（网关登录态 / 本地调试 fallback）调用；
 * 设备令牌一律 403。判定直接用 middleware/auth.js 写在 `req.state` 上的口径，不再另造一套。
 */

const express = require('express');
const router = express.Router();
const nasAudit = require('../services/nas-audit');
const log = require('../logger');

function isWebSide(req) {
  const st = req.state || {};
  return st.auth_source !== 'device';
}

router.get('/sync/audit', (req, res) => {
  try {
    res.json({ code: 0, data: nasAudit.audit(), message: 'success' });
  } catch (e) {
    log.error('对账', `巡检失败: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.post('/sync/audit/fix', (req, res) => {
  if (!isWebSide(req)) {
    return res.status(403).json({ code: 403, data: null, message: '对账修复只能在网页端操作（会删行并写删除留痕）' });
  }
  const body = req.body || {};
  const kind = String(body.kind || '').trim();
  const table = String(body.table || '').trim();
  const st = req.state || {};
  const by = st.username || st.user_id || '';
  const r = nasAudit.fix(kind, table);
  if (!r.ok) return res.status(400).json({ code: 400, data: null, message: r.error || '修复失败' });
  log.info('对账', `网页端修复 ${kind}${table ? ` / ${table}` : ''}`, { by, fixed: r.fixed });
  res.json({ code: 0, data: r, message: 'success' });
});

/**
 * 从备份补回一个缺文件（第 176 轮）。
 *
 * 与 fix 同样只给网页侧：它写的是 NAS 上的文件，设备令牌没必要有这条能力，
 * 手机端真正该做的是「点重试 / 重新上传」（见 App 里 DiaryRichImage 的破图分支）。
 */
router.post('/sync/audit/restore', (req, res) => {
  if (!isWebSide(req)) {
    return res.status(403).json({ code: 403, data: null, message: '从备份补回只能在网页端操作' });
  }
  const body = req.body || {};
  const target = String(body.path || '').trim();
  const sha = String(body.sha || '').trim();
  const st = req.state || {};
  const by = st.username || st.user_id || '';
  const r = nasAudit.restoreFile(target, sha);
  if (!r.ok && !r.ambiguous) {
    log.warn('对账', `补回失败 ${target}: ${r.error}`, { by });
    return res.status(400).json({ code: 400, data: null, message: r.error || '补回失败' });
  }
  if (r.ambiguous) {
    log.info('对账', `补回需选版本 ${target}：备份里有 ${r.candidates.length} 份不同内容`, { by });
    return res.json({ code: 0, data: r, message: 'success' });
  }
  log.info('对账', `网页端从备份补回 ${target}`, { by, bytes: r.bytes });
  res.json({ code: 0, data: r, message: 'success' });
});

module.exports = router;