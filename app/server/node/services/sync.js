/**
 * 增量同步（为 Android / iOS 端做数据合并，2026-12-13）
 *
 * 【这份东西解决什么问题】
 * App 不可能一直在线。用户在手机上记了一笔体重，可能几小时后才有网，
 * 也可能同一个孕期他和家人各记了一笔。所以「传上来」这件事必须满足三条：
 *   ① 重复提交不会产生两份（幂等：op_id）；
 *   ② 提交的是"我基于哪一版改的"（base_updated_at），服务器能判断是否已被别人改过；
 *   ③ 判断出来冲突时**不静默覆盖**，而是落到 sync_conflict 里等人决定。
 *
 * 【为什么「写」用 updated_at、只有「删」才用触发器】
 * 修改能从行里带出来：每张可改的表都有 updated_at，拉取按 `>= since` 走，
 * 重叠部分由客户端按 id 去重，不需要给每次写都记一条日志。
 * 删除带不出来 —— 行都没了，没有任何字段能告诉你"这里原来有一条"。
 * 所以只有删除用触发器留痕（`sync_tombstone`，见 db.js 的 _ensureSyncTriggers），
 * 也只在恢复/导入整表清空时静音（`sync_mute`）。
 *
 * 【表的分类】
 *   upsert：有 updated_at，能判冲突（daily_record / diary_entry / …）。
 *   append：只追加、不改历史（宫缩、胎动），冲突概念不存在，按 id 去重即可。
 *   其余表一律拒收：device / app_config / push_log 这类碰了就是越权。
 *
 * 【安全边界】
 *   · 表名、列名都过白名单（列名取自 PRAGMA table_info，不接受客户端自造）；
 *   · 客户端**不能**写 updated_at / created_at（由服务器定），也不能写 sync_* 内部表；
 *   · 每条 op 的 id 长度、JSON 体积、批量条数都有上限，避免一条请求打爆内存；
 *   · 鉴权仍由 middleware/auth.js 负责：设备令牌或网关身份，二选一。
 */

const db = require('../db');
const log = require('../logger');
const fs = require('fs');
const config = require('../config');
const pathGuard = require('./path-guard');
const diaryImages = require('./diary-images');
// 表白名单的唯一真源（db.js 也 require 它来挂删除触发器，两边不会写岔）
const { TABLES, labelOf } = require('./sync-tables');

const MAX_OPS = 200;            // 一次最多 200 条（客户端分页提交）
const MAX_ROW_BYTES = 256 * 1024; // 单条记录 256KB 上限（照片走文件上传，不进这里）
const MAX_ID_LEN = 64;
const RECEIPT_KEEP_DAYS = 30;
// 删除留痕保留期：客户端离线超过这么久，就只能靠「推上来时判冲突」兜底
// （那条记录在服务器上已经不存在 ⇒ 不硬插，转冲突等人决定）。
const TOMBSTONE_KEEP_DAYS = 90;
const MAX_DELETIONS = 500;      // 一次拉取最多带回多少条删除

// 服务器说了算的列：客户端给了也丢掉
const SERVER_COLUMNS = new Set(['updated_at', 'created_at']);

// 只留在 NAS 的列（2026-12-23 记录单 OCR）：手机端同步的只是检查报告「元数据」
// （docs/mobile-sync-protocol.md），ocr_text / ocr_status / ocr_at 是 NAS 本地识别的辅助结果，不同步 ——
// 拉取不返回、推送写了也丢掉（否则连 base_updated_at 一起改文件名能把识别结果覆盖成任意文本）。
// 不隔离的话口径会分裂：首次/全量拉取把 ocr_text 带给手机，而 OCR 写库不动 updated_at，
// 增量拉取永远收不到变化 —— 同一份数据「全量有、增量没有」。
const NAS_ONLY_COLUMNS = { checkup_report: ['ocr_text', 'ocr_status', 'ocr_at'] };

// 手机端插图只能引用「服务端上传接口刚给的」那个 URL。
// 写死这一种形态，等于把「客户端能不能在日记里塞任意外链 / data: URI」这件事
// 一次性判死 —— 网页端渲染时还有 DOMPurify 兜底，但存进来的东西本身就该是干净的。
const DIARY_URL_PREFIX = '/api/v1/daily-records/diary/';

/** 列名缓存：PRAGMA table_info 每张表只读一次 */
const _cols = new Map();
function tableColumns(table) {
  if (_cols.has(table)) return _cols.get(table);
  const rows = db.queryAll(`PRAGMA table_info(${table})`);
  const set = new Set(rows.map((r) => r.name));
  _cols.set(table, set);
  return set;
}

/** 'YYYY-MM-DD HH:MM:SS' / ISO 统一成同一口径，便于比较"我基于哪一版改的"。 */
function normTs(v) {
  if (!v) return null;
  let s = String(v).trim();
  if (!s) return null;
  s = s.replace('T', ' ');
  if (s.endsWith('Z')) s = s.slice(0, -1);
  const dot = s.indexOf('.');
  if (dot > 0) s = s.slice(0, dot);
  return s;
}

function nowTs() {
  const r = db.queryOne("SELECT datetime('now') AS t");
  return r ? r.t : new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function _receipt(opId) {
  return db.queryOne('SELECT * FROM sync_receipt WHERE op_id = ?', [opId]);
}

function _pruneReceipts() {
  try {
    db.run(`DELETE FROM sync_receipt WHERE created_at < datetime('now', '-${RECEIPT_KEEP_DAYS} day')`);
  } catch (e) { /* 清理失败不影响主流程 */ }
  try {
    db.run(`DELETE FROM sync_tombstone WHERE deleted_at < datetime('now', '-${TOMBSTONE_KEEP_DAYS} day')`);
  } catch (e) { /* 同上 */ }
}

/** 有效行回来了就抹掉它的删除留痕；否则客户端拉到「删除」会盖掉刚写进来的新数据 */
function _clearTombstone(table, id) {
  try {
    db.run('DELETE FROM sync_tombstone WHERE table_name = ? AND row_id = ?', [table, id]);
  } catch (e) { /* 不影响写入本身 */ }
}

/**
 * 文件路径列的闸门（2026-12-13）。
 *
 * 【为什么必须有】路径列以前是「客户端给什么就写什么」。一条
 * `pregnancy_photo.file_path = <数据目录>/pregnancyjournal.db` 推上来以后，
 * 网页端点「删除这张照片」会走 `hasOtherRefs → unlink`，把**数据库文件**删掉；
 * 换成指向推送密钥/备份包，就是把凭据递出去。导入/恢复早就用 path-guard 拦了，
 * 手机端这条新入口当时没跟着收口（L-043：护栏只盯一半 = 没盯）。
 *
 * 判据与读接口一致：只允许落在相册/媒体目录内（realpath 解析软链），
 * 且文件确实存在 —— 客户端必须先调上传接口，再拿返回值填进来。
 */
function _badPathColumn(table, data) {
  const cols = pathGuard.PATH_COLUMNS[table];
  if (!cols) return null;
  for (const c of cols) {
    const v = data[c];
    if (v == null || v === '') continue;
    if (typeof v !== 'string') return `${c} 必须是字符串`;
    if (!pathGuard.isAllowedUnder(v, [config.PHOTOS_DIR, config.MEDIA_DIR])) {
      return `${c} 只能指向相册/媒体目录内的文件（客户端不得自造路径）`;
    }
    if (!fs.existsSync(v)) return `${c} 指向的文件不存在：请先调上传接口，再把返回值写进来`;
  }
  return null;
}

/**
 * 手机端删除一份检查报告时，把文件也一起删掉。
 *
 * 业务接口 `DELETE /checkups/reports/:id` 本来就是「删行 + 删文件」，同步的 delete op
 * 如果只删行，NAS 磁盘上会留下没人引用的孤儿文件（备份还会照样打包它，越攒越多）。
 * 判据与路由里那份一致：先过 path-guard（库里的路径可能被 import 投毒），再 unlink；
 * 单个文件失败只告警 —— 磁盘清理是副业，不能把一条已经成功的同步 op 判成失败。
 */
function _deleteReportFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return;
  if (!pathGuard.isAllowed(filePath)) {
    log.warn('同步', `跳过删除越界的报告文件: ${filePath}`);
    return;
  }
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (e) {
    log.warn('同步', `删除报告文件失败（忽略）: ${e.message}`);
  }
}

/** 日记插图只认服务端上传接口返回的那种 URL（见文件头 DIARY_URL_PREFIX 的理由） */
function _isDiaryUrl(u) {
  if (typeof u !== 'string' || !u.startsWith(DIARY_URL_PREFIX)) return false;
  const name = u.slice(DIARY_URL_PREFIX.length);
  if (!name || /[/\\?#]/.test(name)) return false;
  return diaryImages.fileNameOf(name) === name;
}

function _badDiaryRefs(data) {
  if (data.image_urls != null && data.image_urls !== '') {
    let arr;
    try {
      arr = typeof data.image_urls === 'string' ? JSON.parse(data.image_urls) : data.image_urls;
    } catch (e) {
      return 'image_urls 不是合法 JSON';
    }
    if (!Array.isArray(arr)) return 'image_urls 必须是数组';
    for (const u of arr) {
      if (!_isDiaryUrl(u)) return `image_urls 里有非本应用上传的地址（请先上传再用返回值）：${String(u).slice(0, 80)}`;
    }
  }
  // 正文里的 <img src>：网页端渲染有 DOMPurify 兜底，但落库的应该是干净内容
  if (typeof data.content === 'string' && data.content) {
    for (const src of diaryImages.srcsFromContent(data.content)) {
      if (!_isDiaryUrl(src)) return `正文图片地址不被接受（请先上传再插入）：${String(src).slice(0, 80)}`;
    }
  }
  return null;
}

/** 校验一条 op 的形状与字段；返回 { ok, error?, table?, cols?, opType? } */
function validateOp(op, idx) {
  const where = `第 ${idx + 1} 条`;
  if (!op || typeof op !== 'object') return { ok: false, error: `${where}不是对象` };
  const opId = String(op.op_id || '').trim();
  if (!opId || opId.length > MAX_ID_LEN) return { ok: false, error: `${where} op_id 非法` };
  const table = String(op.table || '');
  if (!TABLES[table]) return { ok: false, error: `${where} 表 ${table || '(空)'} 不在同步白名单里` };
  const id = String(op.id || '').trim();
  if (!id || id.length > MAX_ID_LEN) return { ok: false, error: `${where} id 非法` };

  // 删除：只需要 table + id（+ base_updated_at，用来判断「我删的是不是别人又改过的那条」）
  const opType = String(op.op || '').toLowerCase() === 'delete' ? 'delete' : 'upsert';
  const cols = tableColumns(table);
  if (opType === 'delete') {
    return { ok: true, opId, table, id, cols, opType, data: null };
  }

  if (!op.data || typeof op.data !== 'object' || Array.isArray(op.data)) {
    return { ok: false, error: `${where} data 必须是对象` };
  }
  let size = 0;
  try {
    size = Buffer.byteLength(JSON.stringify(op.data), 'utf8');
  } catch (e) {
    return { ok: false, error: `${where} data 无法序列化` };
  }
  if (size > MAX_ROW_BYTES) return { ok: false, error: `${where} 记录过大（${size} 字节）` };

  const keys = Object.keys(op.data);
  const bad = keys.filter((k) => !cols.has(k));
  if (bad.length) return { ok: false, error: `${where} 未知字段: ${bad.join(',')}` };
  // 客户端不能指定 id 为别的值；也不能改 updated_at / created_at
  if (op.data.id != null && String(op.data.id) !== id) {
    return { ok: false, error: `${where} data.id 与 id 不一致` };
  }
  // 引用了文件的列：路径必须在应用目录内、必须已存在；日记插图只认上传接口给的 URL
  const refErr = _badPathColumn(table, op.data) || (table === 'diary_entry' ? _badDiaryRefs(op.data) : null);
  if (refErr) return { ok: false, error: `${where} ${refErr}` };
  return { ok: true, opId, table, id, cols, opType, data: op.data };
}

function _writeReceipt({ opId, deviceId, table, rowId, result, detail }) {
  db.run(
    `INSERT OR REPLACE INTO sync_receipt (op_id, device_id, table_name, row_id, result, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
    [opId, deviceId || '', table, rowId, result, detail || '']
  );
}

function _conflict({ deviceId, table, rowId, data, baseUpdatedAt, serverUpdatedAt }) {
  const id = db.generateId();
  db.run(
    `INSERT INTO sync_conflict
       (id, device_id, table_name, row_id, client_payload, base_updated_at, server_updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [id, deviceId || '', table, rowId, JSON.stringify(data), baseUpdatedAt || null, serverUpdatedAt || null]
  );
  return id;
}

/** upsert 一行的实际 SQL 构造（列名来自白名单，值一律绑定参数） */
function _applyUpsert({ table, id, cols, data }) {
  const nasOnly = NAS_ONLY_COLUMNS[table];
  const keys = Object.keys(data).filter((k) => k !== 'id' && !SERVER_COLUMNS.has(k)
    && !(nasOnly && nasOnly.includes(k)));
  // 不是每张表都有 updated_at / created_at（宫缩、胎动这类只追加的表就没有）
  const hasUpdated = cols.has('updated_at');
  const hasCreated = cols.has('created_at');
  const exists = db.queryOne(`SELECT id FROM ${table} WHERE id = ?`, [id]);
  if (exists) {
    const sets = keys.map((k) => `${k} = ?`);
    if (hasUpdated) sets.push(`updated_at = datetime('now')`);
    const sql = sets.length
      ? `UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`
      : `UPDATE ${table} SET id = id WHERE id = ?`; // 没有可改列时不要拼出空 SET
    db.run(sql, [...keys.map((k) => data[k]), id]);
    _clearTombstone(table, id);
    return 'applied';
  }
  const allCols = ['id', ...keys];
  const marks = allCols.map(() => '?');
  const tailCols = [];
  const tailVals = [];
  if (hasCreated) { tailCols.push('created_at'); tailVals.push("datetime('now')"); }
  if (hasUpdated) { tailCols.push('updated_at'); tailVals.push("datetime('now')"); }
  const colSql = tailCols.length ? `, ${tailCols.join(', ')}` : '';
  const valSql = tailVals.length ? `, ${tailVals.join(', ')}` : '';
  db.run(
    `INSERT INTO ${table} (${allCols.join(', ')}${colSql})
     VALUES (${marks.join(', ')}${valSql})`,
    [id, ...keys.map((k) => data[k])]
  );
  _clearTombstone(table, id);
  return 'applied';
}

/**
 * 批量提交。
 * @param {{ deviceId?: string, ops: Array }} input
 * @returns {{ applied: string[], conflicts: object[], duplicates: string[], rejected: object[] }}
 */
function push({ deviceId, ops }) {
  if (!Array.isArray(ops) || !ops.length) {
    return { ok: false, error: 'ops 必须是非空数组', code: 400 };
  }
  if (ops.length > MAX_OPS) {
    return { ok: false, error: `一次最多 ${MAX_OPS} 条，请分页提交`, code: 400 };
  }
  _pruneReceipts();

  const applied = [];
  const conflicts = [];
  const duplicates = [];
  const rejected = [];

  db.beginTransaction();
  try {
    for (let i = 0; i < ops.length; i++) {
      const v = validateOp(ops[i], i);
      if (!v.ok) {
        rejected.push({ index: i, reason: v.error });
        continue;
      }
      const { opId, table, id, cols, data } = v;

      // ① 幂等：同一条 op 重复提交（弱网重试）直接返回上次结果
      const rc = _receipt(opId);
      if (rc) {
        if (rc.result === 'applied') duplicates.push(opId);
        else if (rc.result === 'conflict') conflicts.push({ op_id: opId, table, id, conflict_id: rc.detail, duplicate: true });
        else rejected.push({ index: i, reason: rc.detail || rc.result });
        continue;
      }

      try {
        // ①.5 删除：手机端删了一条记录。
        //     已经不存在 ⇒ 幂等成功（弱网重发 / 家人在网页上先删了）；
        //     存在但服务器版本与客户端基于的版本不一致 ⇒ 冲突，不替人决定删不删。
        //     真删由 SQL DELETE 完成，删除留痕由数据库触发器自动记（db.js）。
        if (v.opType === 'delete') {
          const cur = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [id]);
          if (!cur) {
            _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'already-deleted' });
            applied.push(opId);
            continue;
          }
          const hasUpdated = cols.has('updated_at');
          const serverTs = hasUpdated ? normTs(cur.updated_at) : null;
          const baseTs = normTs(ops[i].base_updated_at);
          if (hasUpdated && baseTs !== serverTs) {
            const cid = _conflict({
              deviceId, table, rowId: id, data: { __op: 'delete' },
              baseUpdatedAt: baseTs, serverUpdatedAt: serverTs,
            });
            _writeReceipt({ opId, deviceId, table, rowId: id, result: 'conflict', detail: cid });
            conflicts.push({ op_id: opId, table, id, conflict_id: cid, op: 'delete', server_updated_at: serverTs, base_updated_at: baseTs });
            continue;
          }
          const rowBefore = table === 'checkup_report'
            ? db.queryOne('SELECT file_path FROM checkup_report WHERE id = ?', [id])
            : null;
          db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
          // 手机端把一份报告删掉时，文件也要跟着走（业务接口 DELETE /checkups/reports/:id 是这么做的）。
          // 只删库里那一行的话，NAS 磁盘会留一份没人引用的孤儿文件，备份还会照样打包它。
          _deleteReportFile(rowBefore && rowBefore.file_path);
          _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'deleted' });
          applied.push(opId);
          continue;
        }

        if (TABLES[table].mode === 'append') {
          const exists = db.queryOne(`SELECT id FROM ${table} WHERE id = ?`, [id]);
          if (exists) {
            _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'already-exists' });
            duplicates.push(opId);
            continue;
          }
          try {
            _applyUpsert({ table, id, cols, data });
          } catch (e) {
            // 唯一索引拦下的（如 dose_checkin 的 plan_id+date）也算"已经记过了"，不算失败
            if (/UNIQUE constraint failed/i.test(e.message)) {
              _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'unique-conflict' });
              duplicates.push(opId);
              continue;
            }
            throw e;
          }
          _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied' });
          applied.push(opId);
          continue;
        }

        // ② upsert：有 base_updated_at 才敢覆盖，且必须与服务器当前版本一致
        const cur = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [id]);
        if (cur) {
          const serverTs = normTs(cur.updated_at);
          const baseTs = normTs(ops[i].base_updated_at);
          if (!baseTs || baseTs !== serverTs) {
            const cid = _conflict({ deviceId, table, rowId: id, data, baseUpdatedAt: baseTs, serverUpdatedAt: serverTs });
            _writeReceipt({ opId, deviceId, table, rowId: id, result: 'conflict', detail: cid });
            conflicts.push({ op_id: opId, table, id, conflict_id: cid, server_updated_at: serverTs, base_updated_at: baseTs });
            continue;
          }
        } else if (normTs(ops[i].base_updated_at)) {
          // 客户端以为这行存在、服务器却没有（可能被家人删了）：同样按冲突处理，不硬插
          const cid = _conflict({ deviceId, table, rowId: id, data, baseUpdatedAt: normTs(ops[i].base_updated_at), serverUpdatedAt: null });
          _writeReceipt({ opId, deviceId, table, rowId: id, result: 'conflict', detail: cid });
          conflicts.push({ op_id: opId, table, id, conflict_id: cid, server_updated_at: null, base_updated_at: normTs(ops[i].base_updated_at) });
          continue;
        }

        _applyUpsert({ table, id, cols, data });
        _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied' });
        applied.push(opId);
      } catch (e) {
        // 单条失败不拖垮整批：记进 rejected，其他照常提交
        rejected.push({ index: i, reason: e.message });
        _writeReceipt({ opId, deviceId, table, rowId: id, result: 'rejected', detail: e.message });
      }
    }
    db.commitTransaction();
  } catch (e) {
    try { db.rollbackTransaction(); } catch (e2) { /* ignore */ }
    log.error('同步', `提交失败已回滚: ${e.message}`);
    return { ok: false, error: e.message, code: 500 };
  }

  if (applied.length || conflicts.length) {
    log.info('同步', '客户端提交完成', {
      device: deviceId || '', applied: applied.length, conflicts: conflicts.length,
      duplicates: duplicates.length, rejected: rejected.length,
    });
  }
  return { ok: true, applied, conflicts, duplicates, rejected, server_time: nowTs() };
}

/**
 * 增量拉取：每张表取 updated_at >= since 的行（`>=` 是为了不漏同一秒的边界记录，
 * 重叠由客户端按 id 去重）。append 表没有 updated_at，不在这里返回。
 */
function pull({ since, tables, limit } = {}) {
  const sinceTs = normTs(since) || '1970-01-01 00:00:00';
  const perTable = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const wanted = (Array.isArray(tables) && tables.length)
    ? tables.filter((t) => TABLES[t] && TABLES[t].mode === 'upsert')
    : Object.keys(TABLES).filter((t) => TABLES[t].mode === 'upsert');

  const out = {};
  const truncated = [];
  const skipped = [];
  for (const t of wanted) {
    // 没 updated_at 的表（打卡类）无法按时间增量拉，交给业务接口按日期查
    if (!tableColumns(t).has('updated_at')) { skipped.push(t); continue; }
    const rows = db.queryAll(
      `SELECT * FROM ${t} WHERE updated_at >= ? ORDER BY updated_at ASC LIMIT ?`,
      [sinceTs, perTable]
    );
    const nasOnly = NAS_ONLY_COLUMNS[t];
    const outRows = nasOnly && rows.length
      // 只留在 NAS 的列不下发（复制行对象再删，别动 queryAll 拿到的原对象）
      ? rows.map((r) => {
        const c = { ...r };
        for (const k of nasOnly) delete c[k];
        return c;
      })
      : rows;
    out[t] = outRows;
    if (rows.length >= perTable) truncated.push(t);
  }

  // 删除留痕：只有"谁被删了"，没有内容可合并 —— 客户端照单在本地删。
  // 上限单独给，避免一次几千条把响应撑爆；超了就让客户端把 since 往前推再拉一次。
  let deletions = [];
  let deletionsTruncated = false;
  try {
    const rows = db.queryAll(
      `SELECT table_name, row_id, deleted_at FROM sync_tombstone
       WHERE deleted_at >= ? ORDER BY deleted_at ASC LIMIT ?`,
      [sinceTs, MAX_DELETIONS]
    );
    deletions = rows
      .filter((r) => TABLES[r.table_name])
      .map((r) => ({ table: r.table_name, id: r.row_id, deleted_at: r.deleted_at }));
    deletionsTruncated = rows.length >= MAX_DELETIONS;
  } catch (e) {
    // 老库还没建表时不要整体报错：拉取照常返回，只是没有删除信息
    log.warn('同步', `读取删除留痕失败: ${e.message}`);
  }

  return {
    ok: true,
    server_time: nowTs(),
    // 数据代次：恢复备份后 +1。客户端发现与本地存的不一样 ⇒ 清缓存、since 归零全量重拉，
    // 否则增量游标跨过了一次"时间倒流"，永远补不齐。
    epoch: db.getSyncEpoch(),
    since: sinceTs,
    per_table_limit: perTable,
    truncated, // 这些表还有更多，客户端应把 since 推进到本批最后一条再拉
    skipped,   // 这些表没有 updated_at，不进增量拉取
    tables: out,
    deletions,            // [{ table, id, deleted_at }] 本地照此删除
    deletions_truncated: deletionsTruncated,  // true ⇒ 还有更多删除，先删完这批再拉一次
  };
}

function state(deviceId, sourceIp) {
  const open = db.queryOne('SELECT COUNT(*) AS n FROM sync_conflict WHERE resolved_at IS NULL');
  const mine = deviceId
    ? db.queryOne('SELECT COUNT(*) AS n FROM sync_conflict WHERE resolved_at IS NULL AND device_id = ?', [deviceId])
    : null;
  const lanInfo = require('./lan-info');
  return {
    server_time: nowTs(),
    // 本机当前可直连的地址（2026-12-13）：配对后 IP 变了，客户端也不用重新配对，
    // 从这里拿新地址即可。lan = 同一 Wi-Fi 下用，tailnet = 出门走组网用。
    // 排序按"和这个请求同网段优先"：手机在家时第一条就是局域网，客户端直接换过去。
    // `preferred` 是服务端给的默认值（同一 Wi-Fi → lan，从组网过来 → tailnet），
    // 客户端自己仍然可以按连通性改主意，这个字段只是省一次试错。
    endpoints: Object.assign(
      {
        device_port: config.DEVICE_PORT,
        discover_port: config.DISCOVER_PORT,
        preferred: lanInfo.preferredForSource(sourceIp),
      },
      lanInfo.urls(config.DEVICE_PORT, sourceIp),
    ),
    epoch: db.getSyncEpoch(),
    sync_tables: Object.keys(TABLES).filter((t) => TABLES[t].mode === 'upsert'),
    append_tables: Object.keys(TABLES).filter((t) => TABLES[t].mode === 'append'),
    open_conflicts: open ? Number(open.n) || 0 : 0,
    my_open_conflicts: mine ? Number(mine.n) || 0 : null,
    max_ops_per_push: MAX_OPS,
    max_row_bytes: MAX_ROW_BYTES,
    // 客户端据此判断能不能发 `op: 'delete'`（老服务端不认识这个字段会当成 upsert）
    supports_delete: true,
    tombstone_keep_days: TOMBSTONE_KEEP_DAYS,
    max_deletions_per_pull: MAX_DELETIONS,
    // 照片 / 检查单 / 日记插图不进增量（一条 5MB 的图放进 JSON 会打爆内存与回执），
    // 走这里列出的上传接口，传完再把「服务端返回的引用」写进业务行。
    // 客户端不要硬编码这些路径 —— 以后换落点只改这里。
    // 各口子的体积上限必须与路由里的真实闸门一致（改一处要同步另一处，校验套件盯着）：
    //   · 相册照片：routes/photo.js multer + staged 均 500MB（取自 chunked-upload.MAX_BYTES）；
    //   · 日记插图：routes/daily-record.js multer + staged 均 5MB；
    //   · 检查单报告：routes/checkup.js multer + staged 均 50MB。
    upload: {
      photos: { path: '/api/v1/photos', field: 'file', max_mb: 500, then: '直接用返回的 data 行（服务端已入库）' },
      diary_image: { path: '/api/v1/daily-records/diary-image', field: 'file', max_mb: 5, then: '把返回的 data.url 放进 diary_entry.image_urls 或正文 <img src>' },
      checkup_report: { path: '/api/v1/checkups/:checkup_id/reports', field: 'file', max_mb: 50, then: '表单字段 checkup_type / report_category / sub_item' },
      // 路径列（pregnancy_photo.file_path / thumbnail_path）只接受相册/媒体目录内的已存在文件；
      // 客户端自造路径会被整条拒收 —— 那是为了防止「推一条指向数据库的记录再删照片」。
      rules: '引用的文件必须先上传；路径列不得自造',
      // 上传本身也要签名：multipart 无法在签名里带整份请求体的摘要，
      // 所以要求单独声明文件字节的 sha256，它既进签名、也在落盘后被复核。
      // 客户端漏带 ⇒ 401；声明值与实际文件对不上 ⇒ 400 code 1005（文件已丢弃）。
      signature: {
        header: 'X-PJ-File-Sha256',
        value: '文件字节的 sha256，小写十六进制（64 位）',
        note: '该头参与 X-PJ-Sign 的 multipart 摘要（multipart:<Content-Length>:<sha256>）；一次请求只传一个文件',
      },
      // 弱网下的分块上传 / 断点续传（0.0.39）。客户端**优先用这条**传大于 ~2MB 的东西：
      // 一次 POST 到底时，4G 上断在 80% 就得从头再来。
      // 流程：init → PUT 每块 → complete → 带 X-PJ-Staged-Upload 调上面那三个接口之一。
      // 收尾那一跳不带文件体，业务字段仍放原来的 JSON/表单位置。
      chunked: {
        init: 'POST /api/v1/uploads',
        init_body: '{ filename, mime, size, sha256 }',
        chunk: 'PUT /api/v1/uploads/:id?offset=N（Content-Type: application/octet-stream，原始字节）',
        status: 'GET /api/v1/uploads/:id',
        complete: 'POST /api/v1/uploads/:id/complete',
        abort: 'DELETE /api/v1/uploads/:id',
        finalize_header: 'X-PJ-Staged-Upload: <upload_id>',
        chunk_size: require('./chunked-upload').CHUNK_SIZE,
        max_mb: Math.floor(require('./chunked-upload').MAX_BYTES / 1048576),
        max_chunk_mb: Math.floor(require('./chunked-upload').MAX_CHUNK_BYTES / 1048576),
        // 409 时按返回的 data.offset 接着发，别从头再来
        resume: 'offset 不符返回 409 + data.offset（服务端已收到多少字节）',
      },
    },
  };
}

function listConflicts({ onlyOpen = true, deviceId = null, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (onlyOpen) where.push('resolved_at IS NULL');
  if (deviceId) { where.push('device_id = ?'); params.push(deviceId); }
  const sql = `SELECT * FROM sync_conflict ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY created_at DESC LIMIT ?`;
  const rows = db.queryAll(sql, [...params, Math.min(Math.max(Number(limit) || 100, 1), 500)]);
  // 冲突界面要让人「看着两边选」，所以这里额外带上服务器当前那一行。
  // 只读一次库里现成的数据，不做任何写；行已不存在（例如被删了）就给 null。
  return rows.map((r) => {
    let client = null;
    try { client = JSON.parse(r.client_payload); } catch (e) { client = null; }
    let server = null;
    if (TABLES[r.table_name]) {
      try { server = db.queryOne(`SELECT * FROM ${r.table_name} WHERE id = ?`, [r.row_id]); } catch (e) { server = null; }
    }
    const clientIsDelete = !!(client && client.__op === 'delete');
    // 只列出"两边真的不一样"的字段，界面不用自己算，也不会把 updated_at 这种噪音摆出来
    const changed = [];
    if (!clientIsDelete && client && server) {
      for (const k of Object.keys(client)) {
        if (k === 'id') continue;
        const a = client[k] == null ? null : String(client[k]);
        const b = server[k] == null ? null : String(server[k]);
        if (a !== b) changed.push(k);
      }
    }
    return {
      id: r.id,
      device_id: r.device_id,
      table: r.table_name,
      table_label: labelOf(r.table_name),
      row_id: r.row_id,
      base_updated_at: r.base_updated_at,
      server_updated_at: r.server_updated_at,
      created_at: r.created_at,
      resolved_at: r.resolved_at,
      resolution: r.resolution,
      client_payload: client,
      client_is_delete: clientIsDelete,
      server_payload: server,
      server_exists: !!server,
      changed_fields: changed,
    };
  });
}

/**
 * 解决冲突。
 * resolution = 'client'：用客户端的版本覆盖（会重新校验字段，仍走白名单）
 *            = 'server'：保留服务器版本，只把冲突标记为已解决
 */
/**
 * P3-80：解决冲突选「采用手机版本」前，预检记录引用的父行是否仍存在。
 *
 * 冲突可能是很久以前产生的：客户端记录引用的孕期档案（或清单 / 产检 / 计时会话 /
 * 用药方案）后来在网页端被删掉了。此时直接 _applyUpsert 会撞外键约束（PRAGMA
 * foreign_keys=ON），被 catch 成 HTTP 500 通用失败，冲突从此无法按客户端版本解决。
 * 这里在事务里先查父行，不存在就回 400 中文业务提示，让用户改选保留服务器版本；
 * 不进事务、不写任何数据，冲突保持未解决。
 */
function _conflictParentError(table, cols, data) {
  if (!data || data.__op === 'delete') return null;
  const refs = [
    ['pregnancy_id', 'pregnancy', '孕期档案'],
    ['checklist_id', 'checklist', '待产清单'],
    ['checkup_id', 'prenatal_checkup', '产检记录'],
    ['plan_id', 'dose_plan', '用药方案'],
  ];
  if (cols.has('session_id')) {
    if (table === 'contraction' || table === 'fetal_movement') {
      refs.push(['session_id', table === 'contraction' ? 'contraction_session' : 'fetal_movement_session', '计时会话']);
    }
  }
  for (const [fk, parentTable, label] of refs) {
    if (!cols.has(fk)) continue;
    const val = data[fk];
    if (val == null || val === '') continue;
    if (table === parentTable) continue;
    const parent = db.queryOne(`SELECT id FROM ${parentTable} WHERE id = ?`, [val]);
    if (!parent) {
      return `这条记录关联的${label}已不存在，无法采用手机版本；请选择保留服务器版本`;
    }
  }
  return null;
}

function resolveConflict({ id, resolution, by }) {
  if (resolution !== 'client' && resolution !== 'server') {
    return { ok: false, error: "resolution 只能是 'client' 或 'server'", code: 400 };
  }
  const row = db.queryOne('SELECT * FROM sync_conflict WHERE id = ?', [id]);
  if (!row) return { ok: false, error: '冲突不存在', code: 404 };
  if (row.resolved_at) return { ok: false, error: '该冲突已处理过', code: 409 };

  if (resolution === 'client') {
    const table = row.table_name;
    if (!TABLES[table]) return { ok: false, error: '表不在白名单里', code: 400 };
    let data;
    try { data = JSON.parse(row.client_payload); } catch (e) { return { ok: false, error: '冲突数据损坏', code: 500 }; }
    db.beginTransaction();
    try {
      // 客户端那次是「删除」⇒ 采纳它就是把这一行删掉（删除留痕由触发器记，
      // 手机端下次拉取能收到，不会再显示这条）
      if (data && data.__op === 'delete') {
        db.run(`DELETE FROM ${table} WHERE id = ?`, [row.row_id]);
      } else {
        const cols = tableColumns(table);
        const bad = Object.keys(data || {}).filter((k) => !cols.has(k));
        if (bad.length) { db.rollbackTransaction(); return { ok: false, error: `未知字段: ${bad.join(',')}`, code: 400 }; }
        const orphanErr = _conflictParentError(table, cols, data);
        if (orphanErr) { db.rollbackTransaction(); return { ok: false, error: orphanErr, code: 400 }; }
        _applyUpsert({ table, id: row.row_id, cols, data });
      }
      db.run(
        `UPDATE sync_conflict SET resolved_at = datetime('now'), resolution = 'client', resolved_by = ? WHERE id = ?`,
        [by || '', id]
      );
      db.commitTransaction();
    } catch (e) {
      try { db.rollbackTransaction(); } catch (e2) { /* ignore */ }
      log.error('同步', `解决冲突失败（内部错误）: ${e.message}`, { id, table: row.table_name });
      return { ok: false, error: '解决冲突失败，请稍后重试；原始错误已记入服务端日志', code: 500 };
    }
  } else {
    db.run(
      `UPDATE sync_conflict SET resolved_at = datetime('now'), resolution = 'server', resolved_by = ? WHERE id = ?`,
      [by || '', id]
    );
  }
  log.info('同步', `冲突已解决: ${resolution}`, { id, table: row.table_name, by: by || '' });
  return { ok: true, id, resolution };
}

module.exports = {
  push, pull, state, listConflicts, resolveConflict,
  TABLES, labelOf, MAX_OPS, MAX_ROW_BYTES,
  TOMBSTONE_KEEP_DAYS, MAX_DELETIONS,
};