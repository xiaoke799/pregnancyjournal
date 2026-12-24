/**
 * 增量同步接口（2026-12-13）
 *
 *   POST /sync/push            批量提交（幂等 + 冲突不覆盖）
 *   GET  /sync/pull            增量拉取（按 updated_at >= since）
 *   GET  /sync/state           服务器时间 / 支持的表 / 未解决冲突数
 *   GET  /sync/conflicts       冲突列表（设备只看自己的，网页端看全部）
 *   POST /sync/conflicts/:id/resolve   解决冲突（client / server）
 *
 * 鉴权完全交给 middleware/auth.js：设备端口认设备令牌，网关认 NAS 登录态。
 * 这里**不再自己判身份**，只判"这条数据能不能写"（services/sync.js 的白名单）。
 */

const express = require('express');
const router = express.Router();
const sync = require('../services/sync');
const log = require('../logger');

function deviceIdOf(req) {
  const st = req.state || {};
  return st.auth_source === 'device' ? (st.device_id || '') : '';
}

/** POST /sync/push —— body: { ops: [ {op_id, table, id, base_updated_at, data}, ... ] } */
router.post('/sync/push', (req, res) => {
  const body = req.body || {};
  const r = sync.push({ deviceId: deviceIdOf(req), ops: body.ops });
  if (!r.ok) {
    return res.status(r.code === 400 ? 400 : 500).json({ code: r.code || 500, data: null, message: r.error });
  }
  res.json({
    code: 0,
    data: {
      applied: r.applied,
      // 第 167 轮：applied 每条的落库后版本（老客户端不认识就忽略，形状不动 applied 本身）
      applied_rows: r.appliedRows || [],
      duplicates: r.duplicates,
      conflicts: r.conflicts,
      rejected: r.rejected,
      server_time: r.server_time,
    },
    message: 'success',
  });
});

/** GET /sync/pull?since=2026-12-13 10:00:00&limit=200&tables=daily_record,diary_entry */
router.get('/sync/pull', (req, res) => {
  try {
    const tables = String(req.query.tables || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    const r = sync.pull({ since: req.query.since, tables, limit: req.query.limit });
    res.json({ code: 0, data: r, message: 'success' });
  } catch (e) {
    log.error('同步', `拉取失败: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/sync/state', (req, res) => {
  try {
    res.json({ code: 0, data: sync.state(deviceIdOf(req), req.ip), message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

/**
 * 冲突列表。设备只看自己的（避免一台手机看到全家的待处理冲突），
 * 网页端看全部 —— 冲突最终要由人在网页上决定用哪一版。
 */
router.get('/sync/conflicts', (req, res) => {
  try {
    const st = req.state || {};
    const isDevice = st.auth_source === 'device';
    const rows = sync.listConflicts({
      onlyOpen: req.query.all !== '1',
      deviceId: isDevice ? (st.device_id || '') : null,
      limit: req.query.limit,
    });
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

/** POST /sync/conflicts/:id/resolve —— body: { resolution: 'client' | 'server' } */
router.post('/sync/conflicts/:id/resolve', (req, res) => {
  const st = req.state || {};
  // 设备只能处理自己产生的冲突；网页端（家人）可以处理全部
  if (st.auth_source === 'device') {
    const row = sync.listConflicts({ onlyOpen: false, deviceId: st.device_id || '', limit: 500 })
      .find((c) => c.id === req.params.id);
    if (!row) return res.status(403).json({ code: 403, data: null, message: '无权处理该冲突' });
  }
  const r = sync.resolveConflict({
    id: req.params.id,
    resolution: (req.body || {}).resolution,
    by: st.auth_source === 'device' ? `device:${st.device_id || ''}` : (st.username || ''),
  });
  if (!r.ok) {
    return res.status(r.code || 400).json({ code: r.code || 400, data: null, message: r.error });
  }
  res.json({
    code: 0,
    data: {
      id: r.id,
      resolution: r.resolution,
      updated_at: r.updated_at || null,
      deleted: !!r.deleted,
    },
    message: 'success',
  });
});

module.exports = router;