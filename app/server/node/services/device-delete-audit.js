/**
 * 设备删除追溯（P3-19 决定 B，2026-12-23）
 *
 * 【解决什么问题】
 * 手机端（设备令牌）能删日记 / 照片 / 报告 / 打卡 / 清单项等业务记录，但删除后
 * 数据库里只剩删除留痕（sync_tombstone 只有 table_name / row_id / deleted_at），
 * 没有「是哪台设备、什么时候、通过哪个入口删的」——事后无法追溯。
 *
 * 【落库形态】
 * 独立表 device_delete_audit（只追加，不保存业务正文、不保存令牌 / 签名 / 请求体）：
 *   device_id / device_name / source / method / path / table_name / row_id / op_id /
 *   detail / created_at。
 * 表在第一次写入时懒创建（CREATE TABLE IF NOT EXISTS）；不修改 db.js 的 SCHEMA，
 * 避免与并行在途的数据库迁移改动冲突。备份 / 导出会随整库一起带走这张表。
 *
 * 【覆盖的删除入口】
 *   ① 业务 HTTP DELETE（/api/v1/diaries/:id、/photos/:id、/checkups/... 等）
 *   ② 增量同步 delete op（POST /api/v1/sync/push 的 ops[].op === 'delete'，只记 applied）
 *   ③ 冲突页「采用手机版本」导致行被删除（POST /api/v1/sync/conflicts/:id/resolve）
 * 都在 middleware/auth.js 设备通道验签成功后挂 res.json 钩子，只记录成功的删除（2xx / code 0）。
 * 这样不依赖各业务路由逐个改代码，也不会漏掉未来新增的删除接口。
 *
 * 【原则】
 * 审计是观测能力，不能影响业务：写入失败只 warn，不抛给调用方；
 * 设备 / 网关身份由 authMiddleware 注入的 req.state 决定，不信任客户端自报字段。
 */

'use strict';

const log = require('../logger');

let _schemaReady = false;

function _db() {
  // 延迟 require：避免模块加载时就初始化 DB（测试 / 启动早期更安全）
  return require('../db');
}

function ensureSchema() {
  if (_schemaReady) return;
  const db = _db();
  db.run(`CREATE TABLE IF NOT EXISTS device_delete_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  device_name TEXT,
  source TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  table_name TEXT,
  row_id TEXT,
  op_id TEXT,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
  db.run('CREATE INDEX IF NOT EXISTS idx_device_delete_audit_created ON device_delete_audit (created_at)');
  db.run('CREATE INDEX IF NOT EXISTS idx_device_delete_audit_device ON device_delete_audit (device_id, created_at)');
  _schemaReady = true;
}

function _resetSchemaCache() {
  _schemaReady = false;
}

function _clean(v, max) {
  if (v === undefined || v === null) return null;
  return Array.from(String(v).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')).slice(0, max || 200).join('').trim() || null;
}

function _insert(entry) {
  ensureSchema();
  const db = _db();
  const row = {
    device_id: _clean(entry.device_id, 128),
    device_name: _clean(entry.device_name, 128),
    source: _clean(entry.source, 32) || 'unknown',
    method: _clean(entry.method, 16) || '',
    path: _clean(entry.path, 300) || '',
    table_name: _clean(entry.table_name, 64),
    row_id: _clean(entry.row_id, 128),
    op_id: _clean(entry.op_id, 128),
    detail: _clean(entry.detail, 500),
    ip: _clean(entry.ip, 128),
  };
  if (!row.device_id) return { ok: false, error: 'missing device_id' };
  db.run(
    `INSERT INTO device_delete_audit
      (device_id, device_name, source, method, path, table_name, row_id, op_id, detail, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.device_id, row.device_name, row.source, row.method, row.path,
      row.table_name, row.row_id, row.op_id, row.detail, row.ip]
  );
  return { ok: true };
}

/** 写一条删除追溯。失败只记 warn，不抛。 */
function record(entry) {
  try {
    return _insert(entry || {});
  } catch (e) {
    if (/no such table/i.test(String(e && e.message))) {
      // 恢复旧备份后表可能不在：清缓存重建一次再试
      _schemaReady = false;
      try {
        return _insert(entry || {});
      } catch (e2) {
        log.warn('审计', `删除追溯写入失败（重建后仍失败）: ${e2.message}`);
        return { ok: false, error: e2.message };
      }
    }
    log.warn('审计', `删除追溯写入失败: ${e.message}`);
    return { ok: false, error: e.message };
  }
}

/** 删除接口路径 → 业务表名（用于事后按表筛选；识别不了就留空，路径本身仍完整保留） */
function tableOfDeletePath(reqPath) {
  let p = String(reqPath || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  const rules = [
    [/^\/api\/v1\/diaries\/[^/]+$/i, 'diary_entry'],
    [/^\/api\/v1\/photos\/[^/]+$/i, 'pregnancy_photo'],
    [/^\/api\/v1\/checkups\/photos\/[^/]+$/i, 'checkup_photo'],
    [/^\/api\/v1\/checkups\/reports\/[^/]+$/i, 'checkup_report'],
    [/^\/api\/v1\/checkups\/custom\/[^/]+$/i, 'custom_checkup'],
    [/^\/api\/v1\/checkups\/[^/]+$/i, 'prenatal_checkup'],
    [/^\/api\/v1\/checklists\/items\/[^/]+$/i, 'checklist_item'],
    [/^\/api\/v1\/checklists\/[^/]+$/i, 'checklist'],
    [/^\/api\/v1\/daily-records\/[^/]+$/i, 'daily_record'],
    [/^\/api\/v1\/dose-plans\/[^/]+$/i, 'dose_plan'],
    [/^\/api\/v1\/dose-checkins$/i, 'dose_checkin'],
    [/^\/api\/v1\/postpartum\/records\/[^/]+$/i, 'postpartum_record'],
    [/^\/api\/v1\/reminders\/[^/]+$/i, 'reminder'],
    [/^\/api\/v1\/custom-record-types\/[^/]+$/i, 'custom_record_type'],
  ];
  for (const [re, table] of rules) {
    if (re.test(p)) return table;
  }
  return null;
}

/** 从路径取最后一段作为 row_id（业务表主键 / 日期） */
function rowIdFromPath(reqPath) {
  const p = String(reqPath || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  const segs = p.split('/').filter(Boolean);
  return segs.length ? segs[segs.length - 1] : null;
}

function _isDirectDelete(req) {
  if (String(req.method || '').toUpperCase() !== 'DELETE') return false;
  const p = String(req.path || '').toLowerCase();
  if (!p.startsWith('/api/v1/')) return false;
  // 设备自撤销 / 临时上传清理 / 日志清理不算业务记录删除
  if (p.startsWith('/api/v1/devices/') || p.startsWith('/api/v1/uploads/') || p === '/api/v1/logs') return false;
  return true;
}

function _isSyncPush(req) {
  return String(req.method || '').toUpperCase() === 'POST'
    && String(req.path || '').toLowerCase() === '/api/v1/sync/push';
}

function _isConflictResolve(req) {
  return String(req.method || '').toUpperCase() === 'POST'
    && /^\/api\/v1\/sync\/conflicts\/[^/]+\/resolve$/i.test(String(req.path || ''));
}

function _deviceOf(req) {
  const st = req && req.state ? req.state : {};
  if (st.auth_source !== 'device' || !st.device_id) return null;
  return { device_id: st.device_id, device_name: st.username || '' };
}

/**
 * 给设备通道的删除类请求挂响应钩子。不是删除类请求直接返回 false，不触碰 DB。
 * 只记录响应成功（status < 400 且 body.code === 0）的删除。
 */
function watch(req, res) {
  try {
    if (!res || typeof res.on !== 'function' || typeof res.json !== 'function') return false;
    const dev = _deviceOf(req);
    if (!dev) return false;
    const direct = _isDirectDelete(req);
    const push = _isSyncPush(req);
    const resolve = _isConflictResolve(req);
    if (!direct && !push && !resolve) return false;
    const origJson = res.json;
    res.json = function patchedJson(body) {
      try {
        if (res.statusCode < 400 && body && body.code === 0) {
          const base = { device_id: dev.device_id, device_name: dev.device_name, ip: req.ip, method: req.method, path: req.path };
          if (direct) {
            record({
              ...base,
              source: 'http',
              table_name: tableOfDeletePath(req.path),
              row_id: rowIdFromPath(req.path),
              detail: 'business-delete',
            });
          } else if (push) {
            const ops = req.body && Array.isArray(req.body.ops) ? req.body.ops : [];
            const applied = body.data && Array.isArray(body.data.applied) ? new Set(body.data.applied) : new Set();
            for (const op of ops) {
              if (!op || String(op.op || '').toLowerCase() !== 'delete') continue;
              if (!applied.has(op.op_id)) continue;
              record({
                ...base,
                source: 'sync',
                table_name: op.table,
                row_id: op.id,
                op_id: op.op_id,
                detail: 'sync-delete-op',
              });
            }
          } else if (resolve) {
            if (body.data && body.data.deleted) {
              const idMatch = /\/sync\/conflicts\/([^/]+)\/resolve/i.exec(String(req.path || ''));
              const id = idMatch ? idMatch[1] : '';
              let table = null, rowId = null;
              try {
                const row = _db().queryOne('SELECT table_name, row_id FROM sync_conflict WHERE id = ?', [id]);
                if (row) { table = row.table_name; rowId = row.row_id; }
              } catch (e) { /* 查不到冲突行也保留路径线索 */ }
              record({
                ...base,
                source: 'sync-resolve',
                table_name: table,
                row_id: rowId,
                detail: `conflict:${id}`,
              });
            }
          }
        }
      } catch (e) {
        log.warn('审计', `删除追溯钩子异常（忽略）: ${e.message}`);
      }
      return origJson.apply(this, arguments);
    };
    return true;
  } catch (e) {
    log.warn('审计', `挂载删除追溯钩子失败（忽略）: ${e.message}`);
    return false;
  }
}

/** 最近删除追溯（网页端查询用），按时间倒序 */
function listRecent({ limit, deviceId } = {}) {
  const n = Number.isInteger(Number(limit)) ? Math.min(Math.max(Number(limit), 1), 500) : 100;
  try {
    ensureSchema();
    const db = _db();
    if (deviceId) {
      return db.queryAll('SELECT * FROM device_delete_audit WHERE device_id = ? ORDER BY id DESC LIMIT ?', [String(deviceId), n]);
    }
    return db.queryAll('SELECT * FROM device_delete_audit ORDER BY id DESC LIMIT ?', [n]);
  } catch (e) {
    if (/no such table/i.test(String(e && e.message))) {
      _schemaReady = false;
      try {
        ensureSchema();
        const db = _db();
        return deviceId
          ? db.queryAll('SELECT * FROM device_delete_audit WHERE device_id = ? ORDER BY id DESC LIMIT ?', [String(deviceId), n])
          : db.queryAll('SELECT * FROM device_delete_audit ORDER BY id DESC LIMIT ?', [n]);
      } catch (e2) { log.warn('审计', `读取删除追溯失败: ${e2.message}`); return []; }
    }
    log.warn('审计', `读取删除追溯失败: ${e.message}`);
    return [];
  }
}

module.exports = { record, watch, listRecent, tableOfDeletePath, rowIdFromPath, ensureSchema, _resetSchemaCache };