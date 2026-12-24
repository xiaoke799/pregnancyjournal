/**
 * NAS 侧「数据对账」（第 171 轮，2026-12-20）
 *
 * 【为什么网页端要另做一份，而不是把 App 那张卡搬过来】
 * App 那张卡回答的是「手机上有、NAS 上有没有」—— 它拿手机本地库与 NAS 全量快照逐 id 差集。
 * 网页端**没有本地库**：它自己就是服务端，看到的每一行都是 NAS 上的那一行，
 * 所以同一套差集在网页上恒等于零，抄过来只会得到一张永远「全部对齐」的假卡。
 *
 * 于是这里换个问法，问的是**NAS 自身干不干净**（这恰好是手机端看不见的那一半）：
 *   ① 孤儿行：所属孕期档案 / 清单 / 会话 / 用药方案已经不存在，网页列表按父记录过滤后看不见，
 *      手机下次 pull 拿到它、点开却是空的；
 *   ② 没有版本号的行：`updated_at` 为空 ⇒ 增量拉取（`updated_at >= since`）永远扫不到它，
 *      NAS 上明明有，手机永远收不到；
 *   ③ 同一天重复：`daily_record` 一天只该一行，多出来的两边各显示一条，改哪条都不对；
 *   ④ 过期留痕：`sync_tombstone` 里记着「已删」，可那一行其实还在 ⇒ 手机一拉就把自己那份删掉，
 *      两端永久不一致；
 *   ⑤ 文件索引指向不存在的文件：列表里有一行、点开是空图（手机端也是同样的空壳）；
 *   ⑥ 待处理冲突 / 已配对设备（只读展示，动作仍在「同步冲突」弹窗里）。
 *
 * 【修复动作的原则】
 *   · 每一项都**重新算一遍再动手**，不信任前端传来的 id（前端只是把数字展示出来）；
 *   · 删除走 `DELETE`，由 `db.js` 的 AFTER DELETE 触发器自动写 tombstone ——
 *     手机下次 pull 会照常收到「这条没了」，不需要额外协议；
 *   · 合并只**补空字段**（保留那条已有的值绝不覆盖），补完把保留那行的 `updated_at` 刷新，
 *     手机才会拉到合并后的版本；
 *   · 只碰 `sync-tables.js` 白名单里的业务表 + `checklist` / `checkup_photo`，
 *     不碰 device / app_config / push_log / sync_*（那是凭据与内部状态）。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const log = require('../logger');
const pathGuard = require('./path-guard');
const { TABLES, labelOf } = require('./sync-tables');
const diaryImages = require('./diary-images');

/** 每个问题组最多回多少条明细（够人认出是哪几条，又不至于把响应撑大） */
const MAX_ROWS = 40;
/** 一次修复最多动多少行（防手滑：真出问题也该先看清再分批） */
const MAX_FIX = 500;

const AUDIT_TABLES = Object.keys(TABLES).concat(['checklist', 'checkup_photo']);

/** 列的缓存：PRAGMA table_info 每张表只读一次（与 services/sync.js 同口径） */
const _cols = new Map();
function colsOf(table) {
  if (_cols.has(table)) return _cols.get(table);
  let set = new Set();
  try {
    set = new Set(db.queryAll(`PRAGMA table_info(${table})`).map((r) => r.name));
  } catch (e) {
    log.warn('对账', `读列失败 ${table}: ${e.message}`);
  }
  _cols.set(table, set);
  return set;
}
function hasCol(table, col) { return colsOf(table).has(col); }

/** 明细里用什么给人认：优先业务字段，最后退回 id 前 8 位 */
const CAPTION_KEYS = [
  'name', 'item_name', 'title', 'filename',
  'entry_date', 'record_date', 'checkup_date', 'trigger_date', 'session_date', 'date',
  'start_time', 'timestamp', 'note', 'description',
];
function captionOf(table, row) {
  for (const k of CAPTION_KEYS) {
    const v = row[k];
    if (v === null || v === undefined || v === '') continue;
    return String(v).slice(0, 40);
  }
  return String(row.id || '').slice(0, 8);
}

/** 子表 → 父表：父行没了，这行就是孤儿（列名都是主流行的，写死比"自动猜"更安全） */
const CHILD_PARENTS = [
  { table: 'checklist_item', col: 'checklist_id', parent: 'checklist' },
  { table: 'contraction', col: 'session_id', parent: 'contraction_session' },
  { table: 'fetal_movement', col: 'session_id', parent: 'fetal_movement_session' },
  { table: 'dose_checkin', col: 'plan_id', parent: 'dose_plan' },
];

/** 同一天只该一行的表（按 (pregnancy_id, 日期列) 去重） */
const DUP_TABLES = [
  { table: 'daily_record', col: 'record_date', label: '每日记录' },
  { table: 'habit_checkin', col: 'date', label: '习惯打卡' },
  { table: 'supplement_checkin', col: 'date', label: '补充剂打卡' },
];

const _pad = (n) => String(n).padStart(2, '0');
function localTimeNow() {
  // 网页展示用墙钟（服务端库里存 UTC，直接显示会差 8 小时 —— 与 /sync/state 的 local_time 同口径）
  const d = new Date();
  return `${d.getFullYear()}-${_pad(d.getMonth() + 1)}-${_pad(d.getDate())} ${_pad(d.getHours())}:${_pad(d.getMinutes())}:${_pad(d.getSeconds())}`;
}

// ============ 巡检（只读） ============

/** 孤儿行：按「所属档案/父行不存在」逐表找 */
function findOrphans() {
  const out = [];
  const pregIds = new Set(db.queryAll('SELECT id FROM pregnancy').map((r) => r.id));

  for (const table of AUDIT_TABLES) {
    if (table === 'pregnancy' || !hasCol(table, 'pregnancy_id')) continue;
    let rows = [];
    try {
      rows = db.queryAll(`SELECT * FROM ${table}`);
    } catch (e) { continue; }
    const bad = rows.filter((r) => r.pregnancy_id && !pregIds.has(String(r.pregnancy_id)));
    if (bad.length) {
      out.push({
        table,
        label: labelOf(table),
        count: bad.length,
        why: '所属孕期档案在 NAS 上已不存在',
        rows: bad.slice(0, MAX_ROWS).map((r) => ({ id: r.id, caption: captionOf(table, r) })),
      });
    }
  }

  for (const { table, col, parent } of CHILD_PARENTS) {
    if (!hasCol(table, col)) continue;
    let rows = [];
    const parents = new Set(db.queryAll(`SELECT id FROM ${parent}`).map((r) => r.id));
    try { rows = db.queryAll(`SELECT * FROM ${table}`); } catch (e) { continue; }
    const bad = rows.filter((r) => r[col] && !parents.has(String(r[col])));
    if (bad.length) {
      out.push({
        table,
        label: labelOf(table),
        count: bad.length,
        why: `所属${labelOf(parent) || parent}已不存在`,
        rows: bad.slice(0, MAX_ROWS).map((r) => ({ id: r.id, caption: captionOf(table, r) })),
      });
    }
  }

  // 检查报告的 checkup_id 有两种口径（排期表 id `cs_002` / 自定义产检 id），见 db.js 的注释
  if (hasCol('checkup_report', 'checkup_id')) {
    const customIds = new Set(db.queryAll('SELECT id FROM custom_checkup').map((r) => r.id));
    const rows = db.queryAll('SELECT * FROM checkup_report');
    const bad = rows.filter((r) => {
      const cid = String(r.checkup_id || '');
      if (!cid) return true;
      if (/^[a-z]{2,}_\d+$/i.test(cid)) return false;  // 标准产检排期 id
      return !customIds.has(cid);
    });
    if (bad.length) {
      out.push({
        table: 'checkup_report',
        label: labelOf('checkup_report'),
        count: bad.length,
        why: '指向的产检条目已不存在',
        rows: bad.slice(0, MAX_ROWS).map((r) => ({ id: r.id, caption: captionOf('checkup_report', r) })),
      });
    }
  }
  return out;
}

/** 没有版本号（updated_at 空/1970）的行：增量拉取永远扫不到，手机收不到 */
function findNoStamp() {
  const out = [];
  for (const table of Object.keys(TABLES)) {
    if (TABLES[table].mode !== 'upsert') continue;
    if (!hasCol(table, 'updated_at')) continue;
    const bad = db.queryAll(
      `SELECT * FROM ${table} WHERE updated_at IS NULL OR updated_at = '' OR updated_at LIKE '1970%'`
    );
    if (bad.length) {
      out.push({
        table,
        label: labelOf(table),
        count: bad.length,
        why: '没有版本号，手机增量拉取永远拿不到这一行',
        rows: bad.slice(0, MAX_ROWS).map((r) => ({ id: r.id, caption: captionOf(table, r) })),
      });
    }
  }
  return out;
}

/** 同一天多行：一天只该一条的表出现多条 */
function findDuplicates() {
  const out = [];
  for (const { table, col, label } of DUP_TABLES) {
    if (!hasCol(table, col) || !hasCol(table, 'pregnancy_id')) continue;
    const groups = db.queryAll(
      `SELECT pregnancy_id, ${col} AS d, COUNT(*) AS n FROM ${table}
       WHERE ${col} IS NOT NULL AND ${col} != ''
       GROUP BY pregnancy_id, ${col} HAVING COUNT(*) > 1`
    );
    if (!groups.length) continue;
    const rows = [];
    for (const g of groups.slice(0, MAX_ROWS)) {
      rows.push({
        key: `${g.pregnancy_id}|${g.d}`,
        caption: `${g.d}（${g.n} 条）`,
        ids: db.queryAll(
          `SELECT id, updated_at FROM ${table} WHERE pregnancy_id = ? AND ${col} = ? ORDER BY updated_at DESC`,
          [g.pregnancy_id, g.d]
        ).map((r) => ({ id: r.id, updated_at: r.updated_at })),
      });
    }
    out.push({
      table,
      label,
      count: groups.reduce((a, g) => a + (Number(g.n) - 1), 0),
      groups: rows,
      why: '同一天出现了多条，两端各显示一条，改哪条都对不上',
    });
  }
  return out;
}

/** 过期留痕：tombstone 说「删了」，行其实还在 */
function findStaleTombstones() {
  const rows = [];
  const tombstones = db.queryAll('SELECT table_name, row_id, deleted_at FROM sync_tombstone');
  for (const t of tombstones) {
    if (!AUDIT_TABLES.includes(t.table_name)) continue;
    if (!hasCol(t.table_name, 'id')) continue;
    try {
      const hit = db.queryOne(`SELECT id FROM ${t.table_name} WHERE id = ?`, [t.row_id]);
      if (hit) {
        rows.push({
          id: t.row_id,
          caption: `${labelOf(t.table_name)} ${String(t.row_id).slice(0, 8)}`,
          table: t.table_name,
          deleted_at: t.deleted_at,
        });
      }
    } catch (e) { /* 表坏了就跳过，不因此整卡失败 */ }
  }
  return rows;
}

/**
 * 文件索引指向不存在的文件（照片、检查报告）：列表有行、点开空图。
 *
 * `missing` 分两档，因为处置办法不一样：
 *   · `main`  主文件没了 ⇒ 这行彻底打不开（缩略图再在也没用），可以删索引；
 *   · `thumb` 只是缩略图没了 ⇒ 图片本身点开还能看，删掉这行反而是**破坏好数据**，只报不修。
 */
const MAIN_PATH_COL = { pregnancy_photo: 'file_path', checkup_report: 'file_path' };

function findMissingFiles() {
  const rows = [];
  const exists = (p) => {
    const raw = String(p || '').trim();
    if (!raw) return null;  // 列为空不算「缺文件」，那是另一类问题（没落盘）
    try { return fs.existsSync(raw); } catch (e) { return false; }
  };

  for (const r of db.queryAll('SELECT id, file_path, thumbnail_path, note FROM pregnancy_photo')) {
    const caption = r.note || '孕期照片';
    const label = labelOf('pregnancy_photo');
    if (exists(r.file_path) === false) rows.push({ id: r.id, table: 'pregnancy_photo', label, caption, path: String(r.file_path), missing: 'main' });
    if (exists(r.thumbnail_path) === false) rows.push({ id: r.id, table: 'pregnancy_photo', label, caption: caption + ' 缩略图', path: String(r.thumbnail_path), missing: 'thumb' });
  }
  for (const r of db.queryAll('SELECT id, file_path, filename, sub_item FROM checkup_report')) {
    if (exists(r.file_path) === false) {
      rows.push({ id: r.id, table: 'checkup_report', label: labelOf('checkup_report'), caption: r.sub_item || r.filename || '检查报告', path: String(r.file_path), missing: 'main' });
    }
  }

  // 日记插图（第 174 轮补）：图片地址在正文 HTML / `image_urls` 里，没有独立的路径列，
  // 上面两类检查都扫不到它。文件丢了日记页就是一处裂图，但卡片还报「干净」——
  // 这类只能报、不能修：补救办法是在网页端那篇日记里重新上传，自动「删空索引」会连带把正文删掉。
  for (const r of db.queryAll('SELECT id, entry_date, title, content, image_urls FROM diary_entry')) {
    for (const name of diaryImages.namesOfRow(r)) {
      const full = diaryImages.filePathOf(name);
      if (!full || fs.existsSync(full)) continue;
      rows.push({
        id: r.id,
        table: 'diary_entry',
        label: labelOf('diary_entry'),
        caption: `${r.entry_date || ''} ${r.title || '（无标题）'}`.trim(),
        path: full,
        missing: 'diary',
      });
    }
  }
  return rows;
}

function audit() {
  const started = Date.now();
  const tables = [];
  for (const table of Object.keys(TABLES)) {
    let count = 0;
    let latest = '';
    try {
      count = Number(db.queryOne(`SELECT COUNT(*) AS n FROM ${table}`)?.n || 0);
      if (hasCol(table, 'updated_at')) {
        latest = String(db.queryOne(`SELECT MAX(updated_at) AS m FROM ${table}`)?.m || '');
      }
    } catch (e) { /* 单表读不出来不该让整张卡崩 */ }
    tables.push({ table, label: labelOf(table), mode: TABLES[table].mode, count, latest });
  }

  const orphan = findOrphans();
  const stamp = findNoStamp();
  const dup = findDuplicates();
  const tombstone = findStaleTombstones();
  const file = findMissingFiles();

  let conflicts = 0;
  let devices = [];
  try {
    conflicts = Number(db.queryOne('SELECT COUNT(*) AS n FROM sync_conflict WHERE resolved_at IS NULL')?.n || 0);
  } catch (e) { /* ignore */ }
  try {
    devices = db.queryAll(
      `SELECT id, name, last_seen_at, last_ip, revoked_at,
              CASE WHEN revoked_at IS NULL THEN 0 ELSE 1 END AS revoked
       FROM device ORDER BY COALESCE(last_seen_at, created_at) DESC`
    );
  } catch (e) { /* ignore */ }

  const totalRows = tables.reduce((a, t) => a + t.count, 0);
  const issueCount =
    orphan.reduce((a, g) => a + g.count, 0) +
    stamp.reduce((a, g) => a + g.count, 0) +
    dup.reduce((a, g) => a + g.count, 0) +
    tombstone.length +
    file.length;

  return {
    generated_at: localTimeNow(),
    server_time: db.queryOne('SELECT datetime(\'now\') AS t')?.t || '',
    total_rows: totalRows,
    tables,
    conflicts,
    devices,
    issue_count: issueCount,
    issues: { orphan, stamp, dup, tombstone, file },
    took_ms: Date.now() - started,
  };
}

// ============ 修复（会写库） ============

/** 补版本号：`created_at` 有就用它（更贴近真实写入时间），否则用当前时间 */
function fixStamp() {
  let fixed = 0;
  for (const table of Object.keys(TABLES)) {
    if (TABLES[table].mode !== 'upsert') continue;
    if (!hasCol(table, 'updated_at')) continue;
    const before = Number(db.queryOne(
      `SELECT COUNT(*) AS n FROM ${table} WHERE updated_at IS NULL OR updated_at = '' OR updated_at LIKE '1970%'`
    )?.n || 0);
    if (!before) continue;
    const src = hasCol(table, 'created_at') ? "COALESCE(NULLIF(created_at, ''), datetime('now'))" : "datetime('now')";
    db.run(
      `UPDATE ${table} SET updated_at = ${src}
       WHERE updated_at IS NULL OR updated_at = '' OR updated_at LIKE '1970%'`
    );
    const after = Number(db.queryOne(
      `SELECT COUNT(*) AS n FROM ${table} WHERE updated_at IS NULL OR updated_at = '' OR updated_at LIKE '1970%'`
    )?.n || 0);
    fixed += before - after;
  }
  return { fixed, note: '已给没有版本号的行补上版本号，手机下次拉取就能收到它们。' };
}

/** 删孤儿行（触发器自动留 tombstone，手机下次拉取会跟着删） */
function fixOrphans(table) {
  if (!AUDIT_TABLES.includes(table)) return { error: `不支持对账的表：${table}` };
  const groups = findOrphans().filter((g) => g.table === table);
  if (!groups.length) return { fixed: 0, note: '这条表已经没有孤儿行（可能刚被处理过）。' };
  const all = [];
  if (hasCol(table, 'pregnancy_id')) {
    const pregIds = new Set(db.queryAll('SELECT id FROM pregnancy').map((r) => r.id));
    for (const r of db.queryAll(`SELECT * FROM ${table}`)) {
      if (r.pregnancy_id && !pregIds.has(String(r.pregnancy_id))) all.push(r.id);
    }
  }
  const child = CHILD_PARENTS.find((c) => c.table === table);
  if (child && hasCol(table, child.col)) {
    const parents = new Set(db.queryAll(`SELECT id FROM ${child.parent}`).map((r) => r.id));
    for (const r of db.queryAll(`SELECT * FROM ${table}`)) {
      if (r[child.col] && !parents.has(String(r[child.col]))) all.push(r.id);
    }
  }
  if (table === 'checkup_report') {
    const customIds = new Set(db.queryAll('SELECT id FROM custom_checkup').map((r) => r.id));
    for (const r of db.queryAll('SELECT * FROM checkup_report')) {
      const cid = String(r.checkup_id || '');
      if (!cid || (!(/^[a-z]{2,}_\d+$/i.test(cid)) && !customIds.has(cid))) all.push(r.id);
    }
  }
  const ids = [...new Set(all)].slice(0, MAX_FIX);
  for (const id of ids) db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
  log.info('对账', `清理孤儿行：${table} ${ids.length} 条`, { by: 'web' });
  return {
    fixed: ids.length,
    note: `已删掉 ${labelOf(table)} 的 ${ids.length} 条孤儿行（删留痕已写，手机会同步删掉）。`,
  };
}

/** 同日重复：保留最新那条（空字段从其它条补上），其余删掉 */
function fixDuplicates(table) {
  const meta = DUP_TABLES.find((d) => d.table === table);
  if (!meta) return { error: `不支持合并重复的表：${table}` };
  const groups = db.queryAll(
    `SELECT pregnancy_id, ${meta.col} AS d, COUNT(*) AS n FROM ${table}
     WHERE ${meta.col} IS NOT NULL AND ${meta.col} != ''
     GROUP BY pregnancy_id, ${meta.col} HAVING COUNT(*) > 1`
  ).slice(0, MAX_FIX);
  if (!groups.length) return { fixed: 0, merged: 0, note: '这条表已经没有同日重复（可能刚被处理过）。' };

  const columns = [...colsOf(table)];
  // 不能外传的列：主键、所属、日期、时间戳 —— 补空字段绝不碰它们
  const SKIP = new Set(['id', 'pregnancy_id', meta.col, 'created_at', 'updated_at']);
  let merged = 0;
  let deleted = 0;
  const filledAll = [];

  for (const g of groups) {
    const rows = db.queryAll(
      `SELECT * FROM ${table} WHERE pregnancy_id = ? AND ${meta.col} = ? ORDER BY updated_at DESC, created_at DESC`,
      [g.pregnancy_id, g.d]
    );
    if (rows.length < 2) continue;
    const keep = rows[0];
    const donors = rows.slice(1);
    const patch = {};
    for (const col of columns) {
      if (SKIP.has(col)) continue;
      const kv = keep[col];
      if (kv !== null && kv !== undefined && kv !== '') continue;
      for (const dn of donors) {
        const dv = dn[col];
        if (dv === null || dv === undefined || dv === '') continue;
        patch[col] = dv;
        filledAll.push(col);
        break;
      }
    }
    if (Object.keys(patch).length) {
      const keys = Object.keys(patch);
      const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`;
      db.run(sql, [...keys.map((k) => patch[k]), keep.id]);
    } else {
      // 没有互补字段也要刷新版本号：手机得看到「保留那行仍是这一版」，否则它那边还是旧的两条
      db.run(`UPDATE ${table} SET updated_at = datetime('now') WHERE id = ?`, [keep.id]);
    }
    for (const dn of donors) {
      db.run(`DELETE FROM ${table} WHERE id = ?`, [dn.id]);
      deleted += 1;
    }
    merged += 1;
  }
  log.info('对账', `合并同日重复：${table} ${merged} 组 / 删 ${deleted} 条`, { by: 'web' });
  const filled = [...new Set(filledAll)];
  return {
    fixed: deleted,
    merged,
    filled,
    note: `已合并 ${merged} 组 ${labelOf(table)}（保留最新那条` +
      (filled.length ? `，补上了 ${filled.slice(0, 6).join('、')}${filled.length > 6 ? ' 等' : ''}` : '，两边没有互补的空字段') +
      `），删掉 ${deleted} 条多余的（删留痕已写）。`,
  };
}

/** 过期留痕：行还在就把那条 tombstone 清掉（否则手机会把自己那份删掉） */
function fixTombstones() {
  const rows = findStaleTombstones();
  if (!rows.length) return { fixed: 0, note: '没有过期留痕（可能刚被处理过）。' };
  let fixed = 0;
  for (const r of rows.slice(0, MAX_FIX)) {
    db.run('DELETE FROM sync_tombstone WHERE table_name = ? AND row_id = ?', [r.table, r.id]);
    fixed += 1;
  }
  log.info('对账', `清掉过期留痕 ${fixed} 条`, { by: 'web' });
  return { fixed, note: `已清掉 ${fixed} 条过期留痕：这些行在 NAS 上仍然存在，不该再让手机删。` };
}

/**
 * 删掉「主文件已经不在了」的空索引行（只处理 `missing === 'main'`）。
 *
 * 为什么可以删：文件已经不在 NAS 上，这行无论如何都打不开；留着只会让列表里永远挂一张空图，
 * 并且对账每次都要报它一遍。删行走 DELETE ⇒ 触发器写 tombstone ⇒ 手机下次拉取把这一行也删掉；
 * **手机相册里的原图不受影响**（那是系统相册 / 手机本地的文件，不是这一行索引）。
 *
 * 为什么必须先重算：文件可能是「临时挪走」（备份任务、media 目录搬迁），
 * 点按钮到落库之间只要文件回来了，这次就不该删。所以逐个 id 现存现查，不信前端传来的 id。
 */
function fixMissingFiles(table) {
  if (!MAIN_PATH_COL[table]) return { error: `不支持按文件清理的表：${table}` };
  const rows = findMissingFiles().filter((r) => r.table === table && r.missing === 'main');
  if (!rows.length) return { fixed: 0, note: '这条表已经没有「主文件缺失」的索引了（可能文件刚回来，或刚被处理过）。' };
  const col = MAIN_PATH_COL[table];
  let fixed = 0;
  const kept = [];
  for (const r of rows.slice(0, MAX_FIX)) {
    const cur = db.queryOne(`SELECT ${col} AS p FROM ${table} WHERE id = ?`, [r.id]);
    if (!cur) continue;                       // 行已经被别人删了
    let ok = false;
    try { ok = fs.existsSync(String(cur.p || '').trim()); } catch (e) { ok = false; }
    if (ok) { kept.push(r.caption); continue; }  // 文件回来了：保留
    db.run(`DELETE FROM ${table} WHERE id = ?`, [r.id]);
    fixed += 1;
  }
  log.info('对账', `删空索引：${table} ${fixed} 条`, { by: 'web' });
  return {
    fixed,
    kept,
    note: fixed
      ? `已删掉 ${labelOf(table)} 的 ${fixed} 条空索引（文件早就不在 NAS 上了，删留痕已写，手机上的这一行也会跟着删；手机相册里的原图不受影响）。`
      : `这 ${kept.length} 条的文件刚刚又能读到了，已保留没删。`,
  };
}

// ============ 从备份补回（第 176 轮） ============

/**
 * 「缺文件」的第三档动作：从 NAS 自己的备份目录里把同名文件原样补回来。
 *
 * 【为什么补回比删索引更对】文件没了有两种截然不同的原因：
 *   · 用户真的删了那张照片 / 那篇日记 ⇒ 索引本来就该消失，删行是对的；
 *   · 备份任务 / 目录搬迁 / 磁盘抖动把文件挪走了 ⇒ 索引还指着它、照片本身还在别处，
 *     这时删行等于**把唯一的那份记录也扔掉**，用户白丢一张图。第 175 轮就是这种：
 *     真库那张日记插图在 `nas-r30…r46` 里有 17 份同字节副本，是手工 copy 回来才恢复的。
 * 所以先问一句「备份里有没有这个文件」，有就补回，没有才考虑删索引。
 *
 * 【三条硬规矩】
 *   ① 只在**备份内容唯一**时自动写入。同名不等于同一张图：备份里可能同时存在
 *      「搬走前」和「搬走后又被替换」两个不同字节的同名文件，自动挑一份就可能拿错图盖上去，
 *      而用户的原始照片已经被换掉了 —— 这时返回候选列表，让人看清 mtime + 大小自己选。
 *   ② 目标路径必须落在应用自己的目录（相册 / 缩略图 / 媒体），不接受任意路径 ——
 *      这个接口写的是**文件**，越界写比越界读更危险（见 services/path-guard.js）。
 *   ③ 补回来保留备份那份的 mtime：相册和日记插图都按时间排序，
 *      补回的文件显示成「刚刚创建」会让时间线错位。
 */

/** 扫备份时的上限：目录很深、文件很多也要在几百毫秒内给答案 */
const MAX_SCAN_FILES = 20000;
const MAX_SCAN_DEPTH = 8;
/** 超过这个大小就不算 sha 了（对账补回都是照片，128MB 足够，也算个防呆） */
const MAX_HASH_BYTES = 128 * 1024 * 1024;

const _p2 = (n) => String(n).padStart(2, '0');
function stampOf(d) {
  return `${d.getFullYear()}-${_p2(d.getMonth() + 1)}-${_p2(d.getDate())} ${_p2(d.getHours())}:${_p2(d.getMinutes())}`;
}

function sha256Of(file) {
  const buf = fs.readFileSync(file);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 在备份目录里找与 `targetPath` 同名的文件（逐字节算 sha）。
 * @returns {{scanned:number, copies:Array<{path:string,rel:string,bytes:number,mtime:string,sha:string}>}}
 */
function findBackupCopies(targetPath) {
  const base = path.basename(String(targetPath || '').trim());
  const bdir = config.BACKUPS_DIR;
  if (!base || !bdir) return { scanned: 0, copies: [] };
  let isDir = false;
  try { isDir = fs.statSync(bdir).isDirectory(); } catch (e) { isDir = false; }
  if (!isDir) return { scanned: 0, copies: [] };

  const copies = [];
  let scanned = 0;
  const walk = (dir, depth) => {
    if (depth > MAX_SCAN_DEPTH || scanned >= MAX_SCAN_FILES) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (scanned >= MAX_SCAN_FILES) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); continue; }
      scanned += 1;
      if (e.name !== base) continue;
      try {
        const st = fs.statSync(full);
        if (!st.isFile() || st.size > MAX_HASH_BYTES) continue;
        copies.push({
          path: full,
          rel: path.relative(bdir, full).split(path.sep).join('/'),
          bytes: st.size,
          mtime: stampOf(st.mtime),
          sha: sha256Of(full),
        });
      } catch (e) { /* 单个文件读不动就跳过，不能让整次补回失败 */ }
    }
  };
  walk(bdir, 0);
  return { scanned, copies };
}

/**
 * 把备份里的同名文件补回到 live 路径。
 * @param {string} targetPath 缺文件的绝对路径（来自 findMissingFiles 的 `path`）
 * @param {string} [sha] 备份里有多个不同字节版本时，人选定那一份的 sha
 */
function restoreFile(targetPath, sha) {
  const raw = String(targetPath || '').trim();
  if (!raw) return { ok: false, error: '缺少文件路径' };
  const target = path.resolve(raw);
  if (!pathGuard.isAllowedUnder(target, [config.PHOTOS_DIR, config.THUMBNAILS_DIR, config.MEDIA_DIR])) {
    return { ok: false, error: '这个路径不在应用自己的文件目录里，拒绝写入' };
  }
  let exists = false;
  try { exists = fs.existsSync(target); } catch (e) { exists = false; }
  if (exists) return { ok: false, error: '文件已经在了，不需要补回（重新巡检即可）' };

  const { scanned, copies } = findBackupCopies(target);
  if (!copies.length) {
    return {
      ok: false,
      error: scanned
        ? `备份里没有同名文件（扫了 ${scanned} 个文件），只能去那篇日记 / 那条记录里重新上传`
        : '备份目录里没有可比对的文件',
    };
  }

  // 按字节内容分组：同名 + 同 sha 的才算「同一份」
  const groups = [];
  for (const c of copies) {
    const g = groups.find((x) => x.sha === c.sha);
    if (g) g.items.push(c);
    else groups.push({ sha: c.sha, bytes: c.bytes, items: [c] });
  }
  const candidatesOf = () => groups.map((g) => ({
    sha: g.sha,
    bytes: g.bytes,
    mtime: g.items[0].mtime,
    count: g.items.length,
    from: g.items[0].rel,
  }));

  const wanted = String(sha || '').trim();
  let pick = null;
  if (wanted) {
    pick = groups.find((g) => g.sha === wanted) || null;
    if (!pick) return { ok: false, error: '备份里没有这个版本的文件（可能刚被清理过）' };
  } else if (groups.length === 1) {
    pick = groups[0];
  } else {
    // 多版本：不替人选。清单交给网页，人看着 mtime + 大小点一份
    return {
      ok: false,
      ambiguous: true,
      candidates: candidatesOf(),
      error: `备份里有 ${groups.length} 份同名但内容不同的文件，需要指定用哪一份`,
    };
  }

  const from = pick.items[0];
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(from.path, target);
  } catch (e) {
    return { ok: false, error: `复制失败：${e.message}` };
  }
  try {
    const st = fs.statSync(from.path);
    fs.utimesSync(target, st.atime, st.mtime);
  } catch (e) { /* mtime 保不住不影响文件本身可用 */ }

  let size = 0;
  try { size = fs.statSync(target).size; } catch (e) { size = 0; }
  if (!size) return { ok: false, error: '复制后文件仍读不到，检查一下磁盘权限' };

  log.info('对账', `从备份补回文件 ${path.basename(target)}（${size} B，来源 ${from.rel}）`, { by: 'web' });
  return {
    ok: true,
    restored: true,
    path: target,
    from: from.rel,
    bytes: size,
    sha: pick.sha,
    sameContentCopies: pick.items.length,
  };
}

/**
 * 统一入口。
 * @param {'stamp'|'orphan'|'dup'|'tombstone'|'file'} kind
 * @param {string} table  orphan / dup / file 需要
 */
function fix(kind, table) {
  try {
    if (kind === 'stamp') return { ok: true, ...fixStamp(), kind };
    if (kind === 'orphan') {
      if (!table) return { ok: false, error: '缺少 table' };
      const r = fixOrphans(table);
      return r.error ? { ok: false, error: r.error } : { ok: true, ...r, kind, table };
    }
    if (kind === 'dup') {
      if (!table) return { ok: false, error: '缺少 table' };
      const r = fixDuplicates(table);
      return r.error ? { ok: false, error: r.error } : { ok: true, ...r, kind, table };
    }
    if (kind === 'tombstone') return { ok: true, ...fixTombstones(), kind };
    if (kind === 'file') {
      if (!table) return { ok: false, error: '缺少 table' };
      const r = fixMissingFiles(table);
      return r.error ? { ok: false, error: r.error } : { ok: true, ...r, kind, table };
    }
    return { ok: false, error: `不认识的修复动作：${kind}` };
  } catch (e) {
    log.error('对账', `修复失败 ${kind}/${table || ''}: ${e.message}`);
    return { ok: false, error: e.message };
  }
}

module.exports = { audit, fix, restoreFile, findBackupCopies, MAX_ROWS, MAX_FIX };
