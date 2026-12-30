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
const dosePlan = require('./dose-plan-service');
// 表白名单的唯一真源（db.js 也 require 它来挂删除触发器，两边不会写岔）
const { TABLES, labelOf } = require('./sync-tables');
// 宫缩 / 胎动从 sync 写进来时要补一次当天汇总（见 _rollupAppended 的注释）
const rollup = require('./daily-rollup');

const MAX_OPS = 200;            // 一次最多 200 条（客户端分页提交）
const MAX_ROW_BYTES = 256 * 1024; // 单条记录 256KB 上限（照片走文件上传，不进这里）

/**
 * 走 sync 写进来之后要**补当天汇总**的四张 append 表：宫缩 / 胎动的会话与明细。
 *
 * 为什么要补这一步：`routes/contraction.js`、`routes/fetal_movement.js` 每次写完都会调
 * `rollup.syncContraction` / `syncFetalMovement` 把当天次数、持续、间隔写回 `daily_record`；
 * 而从 `POST /sync/push` 写进来的行只执行 `_applyUpsert`，不经过业务路由 ——
 * 于是「手机离线记的宫缩同步上 NAS 了，网页端首页 / 记录 / 统计却还是空的」（第 138 轮）。
 */
const ROLLUP_TABLES = new Set(['contraction', 'contraction_session', 'fetal_movement', 'fetal_movement_session']);

/**
 * 提交之后按 `(pregnancy_id, session_date)` 去重，补调一次当天汇总。
 *
 * 必须在 commit **之后**跑：写在事务里的话，汇总读不到本批刚插进去的会话行。
 * 失败只记日志 —— 记录本身已经入库了，不能因为汇总算不出来就让整次 push 报错。
 */
function _rollupAppended(rows) {
  if (!rows || !rows.length) return;
  const targets = new Map(); // `${kind}|${pid}|${date}` → { kind, pid, date }
  for (const { table, id } of rows) {
    try {
      const info = table === 'contraction'
        ? db.queryOne('SELECT s.pregnancy_id AS pid, s.session_date AS d FROM contraction c JOIN contraction_session s ON s.id = c.session_id WHERE c.id = ?', [id])
        : table === 'fetal_movement'
          ? db.queryOne('SELECT s.pregnancy_id AS pid, s.session_date AS d FROM fetal_movement f JOIN fetal_movement_session s ON s.id = f.session_id WHERE f.id = ?', [id])
          : db.queryOne(`SELECT pregnancy_id AS pid, session_date AS d FROM ${table} WHERE id = ?`, [id]);
      if (!info || !info.pid || !info.d) continue;
      const kind = table.startsWith('contraction') ? 'ct' : 'fm';
      const key = `${kind}|${info.pid}|${info.d}`;
      if (!targets.has(key)) targets.set(key, { kind, pid: info.pid, date: info.d });
    } catch (e) {
      log.warn('同步', `补汇总时读会话失败（忽略）: ${e.message}`);
    }
  }
  for (const t of targets.values()) {
    try {
      const r = t.kind === 'ct'
        ? rollup.syncContraction(t.pid, t.date)
        : rollup.syncFetalMovement(t.pid, t.date);
      if (r && !r.skipped) {
        log.info('同步', `已补当天汇总 ${t.kind === 'ct' ? '宫缩' : '胎动'} ${t.date}`, r);
      }
    } catch (e) {
      log.warn('同步', `补汇总失败（记录已入库，不影响）: ${e.message}`);
    }
  }
}
const MAX_ID_LEN = 64;
const RECEIPT_KEEP_DAYS = 30;
// 删除留痕保留期：客户端离线超过这么久，就只能靠「推上来时判冲突」兜底
// （那条记录在服务器上已经不存在 ⇒ 不硬插，转冲突等人决定）。
const TOMBSTONE_KEEP_DAYS = 90;
const MAX_DELETIONS = 500;      // 一次拉取最多带回多少条删除
// 同一秒里最多连带补发多少行（第 90 轮）：分页按 updated_at 排序，一页末尾那一秒里的行
// 如果只发了一半，客户端把 since 设成这一秒后会**永远重取同一页**（同秒的行全 >= since）。
// 所以截断点要对齐到整秒：把末尾这一秒补完，下一页从「这一秒 +1」开始。这个上限只是
// 防止某一秒真的灌进海量行把响应撑爆；正常写入远远用不到。
const SECOND_BUDGET = 2000;

// 服务器说了算的列：客户端给了也丢掉
const SERVER_COLUMNS = new Set(['updated_at', 'created_at']);

// 只留在 NAS 的列（2026-12-23 记录单 OCR）：手机端同步的只是检查报告「元数据」
// （docs/mobile-sync-protocol.md），ocr_text / ocr_status / ocr_at 是 NAS 本地识别的辅助结果，不同步 ——
// 拉取不返回、推送写了也丢掉（否则连 base_updated_at 一起改文件名能把识别结果覆盖成任意文本）。
// 不隔离的话口径会分裂：首次/全量拉取把 ocr_text 带给手机，而 OCR 写库不动 updated_at，
// 增量拉取永远收不到变化 —— 同一份数据「全量有、增量没有」。
const NAS_ONLY_COLUMNS = { checkup_report: ['ocr_text', 'ocr_status', 'ocr_at'] };

/**
 * 客户端专用的**伪列**（2026-12-26 第 345 轮）：
 *
 * `pregnancy_photo` 没有 `photo_date` 列 —— 照片日期存在 `created_at`（上传路径写「纯日期」
 * YYYY-MM-DD，见 `routes/photo.js` 的 effectiveDate；PUT 也把 photo_date 映射到 created_at）。
 * 手机端「编辑照片信息」要从直写 PUT 改成走 outbox 之后，它带着的仍是业务字段名 `photo_date`，
 * 直接推上来会被 `validateOp` 判「未知字段: photo_date」整条退回（实测）。
 *
 * 所以这里显式承认这一个伪列，并在 `_applyUpsert` 里按要求翻译成 created_at —— 不接受客户端
 * 直接写 created_at（SERVER_COLUMNS 照旧挡住），避免「推一版任意创建时间」的口子。
 */
const CLIENT_ALIAS_COLUMNS = Object.freeze({ pregnancy_photo: Object.freeze(['photo_date']) });

/**
 * 业务键（2026-12-23 第 247 轮）：同一「业务实体」的唯一标识，与行 id 无关。
 *
 * 【为什么必须有】`daily_record` 是「一天一条」：网页端 POST /daily-records 先按
 * `(pregnancy_id, record_date)` 找现有行、找到就更新，手机端离线却先自己生成一个 id，
 * 如果这一天网页端已经记过（id 不同），push 按 id upsert 就会**写出同一天两条**；
 * 而 `GET /daily-records/by-date` 只回其中一条 —— 另一条从此在网页上看不见，
 * 只在 App 上显示，用户以为"网页把我记的东西吃了"。
 *
 * 【口径】有业务键的表，push 必须先按业务键找现有行：
 *   · 找到且 id 不同 ⇒ 落到那一行（`applied_rows.id` 回真实 id，客户端改挂过来）；
 *   · 双方都动过（base 与服务端当前版本不一致）⇒ 按冲突，不静默覆盖；
 *   · 业务键字段缺失 ⇒ 直接拒收（不允许出现"没有业务键校验"的写入路径）。
 */
const BUSINESS_KEYS = {
  daily_record: { cols: ['pregnancy_id', 'record_date'], label: '同一天的记录' },
};

/** 按业务键找现有行；键不全返回 { error }。 */
function _businessOwner(table, data) {
  const bk = BUSINESS_KEYS[table];
  if (!bk) return null;
  const vals = bk.cols.map((c) => (data ? data[c] : undefined));
  if (vals.some((v) => v == null || v === '')) {
    return { error: `缺少业务键（${bk.cols.join(' + ')}）` };
  }
  const where = bk.cols.map((c) => `${c} = ?`).join(' AND ');
  return { row: db.queryOne(`SELECT id, updated_at FROM ${table} WHERE ${where}`, vals) };
}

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

/**
 * NAS 的**本地墙钟**（'yyyy-MM-dd HH:mm:ss'）。
 *
 * 为什么不能只用 nowTs()：那是 SQLite 的 `datetime('now')`，是 **UTC**；
 * 而各路由写进 `start_time` / `end_time` 的是 `new Date().toTimeString()` —— 本机时区。
 * 同一份 `/sync/state` 里如果只给 UTC，手机断网自己记会话时就没法把时间写成
 * NAS 认的那个钟（设备 GMT、NAS UTC+8 就会整差 8 小时，见第 143 轮）。
 */
function nowLocalTs(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  );
}

/**
 * 「这一秒之后」的时间戳：给增量拉取的分页游标用。
 *
 * 为什么不是「这条记录的时间戳」：`updated_at` 只到秒。同一秒里写了 300 行时，
 * 一页只发 200 行、客户端把 since 设成这一秒，下一页还是这 200 行 —— 永远走不完，
 * 后 100 行永远拉不下来（第 90 轮 450 条同秒日记真撞到）。
 */
function _plusOneSec(ts) {
  const t = normTs(ts);
  if (!t) return null;
  const ms = Date.parse(t.replace(' ', 'T') + 'Z');
  if (Number.isNaN(ms)) return null;
  return new Date(ms + 1000).toISOString().slice(0, 19).replace('T', ' ');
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

/**
 * 幂等重放时的三态复核（第 92 轮）：这条 op 当初写进去的那一行，现在还在不在？
 *
 *   present —— 还在，正常重复提交；
 *   deleted —— 不在了，但留了删除痕迹（网页端/另一台手机正常删的）；
 *   lost    —— 不在了，且没有任何删除痕迹（服务器侧异常丢行，不是任何一次正常删除）。
 *
 * 为什么要分：`duplicates` 会让客户端**直接删掉这条 op**。第 91 轮真撞到
 * 「op 已处理 + 行已被删」→ 本地改动静默消失、两端都没有这条数据，用户毫不知情。
 * 但反过来「见行不在就重插」也不行：那会把别人刚做的删除复活。
 */
function _rowGoneState(table, id) {
  if (db.queryOne(`SELECT id FROM ${table} WHERE id = ?`, [id])) return 'present';
  return _tombstoneOf(table, id) ? 'deleted' : 'lost';
}

function _tombstoneOf(table, id) {
  return db.queryOne('SELECT deleted_at FROM sync_tombstone WHERE table_name = ? AND row_id = ?', [table, id]);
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

/**
 * push 删除的**级联清理** —— 与业务 DELETE 路由同口径（第 148 轮）。
 *
 * 手机端不少数据是「本地删行 + outbox 放一条 delete op」：
 * 用药方案（`Repository.deleteDosePlan`）、日记（`deleteDiary`）、提醒、自定义产检、
 * 清单条目、产后记录……它们都不走业务 DELETE 路由，而是**只发一条 delete op**。
 * 而业务路由那边删行时还会顺手清理从属数据与磁盘文件：
 *   · `DELETE /dose-plans/:id`   → `DELETE FROM dose_checkin WHERE plan_id`
 *   · `DELETE /diaries/:id`      → 正文引用的插图从盘上清掉（HEIC 原图一起）
 *   · `DELETE /checkups/:id`     → checkup_photo / checkup_report / lab_result + 各自文件
 *   · `DELETE /photos/:id`       → 去重后确认没人再引用才删文件（含封面 / HEIC 原图）
 * 同步这条路以前只特判了 `checkup_report` 一个，其余全部「只删主行」。后果是真数据事故：
 * 手机端删掉用药方案后 NAS 里打卡记录还在（导出/备份都会带上指向已删方案的幽灵行）；
 * 手机端删掉带图日记后照片还躺在 `photos/diary/` 里，`GET /daily-records/diary/<name>`
 * 照样能打开 —— 「删除不可恢复」变成假话（L-043：清理只做一半等于没做）。
 *
 * ⚠️ `row` 必须由调用方在 DELETE **之前**取出来：删完就再也拿不到 file_path / content。
 * ⚠️ 级联失败只告警不抛错：主行的删除已经生效，不能因为清文件失败把一条成功的 op 判成失败。
 */
function _cascadeDelete(table, row) {
  if (!row || !row.id) return;
  try {
    if (table === 'dose_plan') {
      const n = db.queryOne('SELECT COUNT(*) AS c FROM dose_checkin WHERE plan_id = ?', [row.id]);
      db.run('DELETE FROM dose_checkin WHERE plan_id = ?', [row.id]);
      if (n && Number(n.c) > 0) log.info('同步', `删除用药方案 ${row.id}：连带删掉 ${n.c} 条打卡记录`);
      return;
    }

    if (table === 'diary_entry') {
      const removed = diaryImages.cleanupUnused(db, diaryImages.namesOfRow(row), row.id);
      if (removed.length) log.info('同步', `删除日记 ${row.id}：连带清掉 ${removed.length} 张插图`);
      return;
    }

    if (table === 'prenatal_checkup') {
      const photos = db.queryAll('SELECT file_path FROM checkup_photo WHERE checkup_id = ?', [row.id]) || [];
      const reports = db.queryAll('SELECT file_path FROM checkup_report WHERE checkup_id = ?', [row.id]) || [];
      for (const p of photos) _deleteReportFile(p.file_path);
      for (const r of reports) _deleteReportFile(r.file_path);
      db.run('DELETE FROM checkup_photo WHERE checkup_id = ?', [row.id]);
      db.run('DELETE FROM checkup_report WHERE checkup_id = ?', [row.id]);
      db.run('DELETE FROM lab_result WHERE checkup_id = ?', [row.id]);
      if (photos.length || reports.length) {
        log.info('同步', `删除产检记录 ${row.id}：连带删 ${photos.length} 张照片、${reports.length} 份报告`);
      }
      return;
    }

    if (table === 'pregnancy_photo') {
      // 与 photo.js 同一判据：去重之后一份文件可能被多条记录共享，先问「还有人指着它吗」。
      // 这里没有直接调 mediaDedup.otherRefCount —— 它是 async，而 push 整条链路是同步的
      // （sql.js 内存库），所以照它的 SQL 写成同步版，条件一字不差。
      const paths = [row.file_path, row.thumbnail_path].filter(Boolean);
      let shared = 0;
      if (paths.length) {
        const ph = paths.map(() => '?').join(' OR file_path = ');
        const r2 = db.queryOne(
          `SELECT COUNT(*) AS n FROM pregnancy_photo
             WHERE (file_path = ${ph} OR thumbnail_path IN (${paths.map(() => '?').join(', ')}))
               AND id <> ?`,
          [...paths, ...paths, row.id]
        );
        shared = r2 ? Number(r2.n) : 0;
      }
      if (shared > 0) {
        log.info('同步', `删除照片 ${row.id}：文件仍被其它 ${shared} 条记录引用，只删记录不删文件`);
        return;
      }
      _deleteReportFile(row.file_path);
      if (row.thumbnail_path && row.thumbnail_path !== row.file_path) _deleteReportFile(row.thumbnail_path);
      return;
    }

    // 检查报告：原本就有的那一条（与 DELETE /checkups/reports/:id 同口径）
    if (table === 'checkup_report') _deleteReportFile(row.file_path);
  } catch (e) {
    log.warn('同步', `删除级联失败（忽略，主行已删）: ${table} ${row.id} - ${e.message}`);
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
  const alias = CLIENT_ALIAS_COLUMNS[table] || [];
  const bad = keys.filter((k) => !cols.has(k) && !alias.includes(k));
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
  if (table === 'dose_plan' && (data.reminder_times !== undefined || data.checkin_mode !== undefined)) {
    const current = db.queryOne('SELECT * FROM dose_plan WHERE id = ?', [id]);
    const err = dosePlan.scheduleError({ ...current, ...data, id });
    if (err) throw new Error(err);
  }
  if (table === 'dose_checkin') {
    const plan = db.queryOne('SELECT * FROM dose_plan WHERE id = ? AND pregnancy_id = ?', [data.plan_id, data.pregnancy_id]);
    if (!plan || !dosePlan.isValidDateStr(data.date)) throw new Error('用药记录的方案或日期无效');
    // 旧客户端的离线记录只保留原始事实，不把它当作所有时段都已完成。
    if (data.scheduled_time != null && !dosePlan.slotKeys(plan).includes(data.scheduled_time)) throw new Error('用药时段与方案不符');
    data = { ...data, name_snapshot: plan.name, dosage_snapshot: plan.dosage || '' };
  }
  // 第 345 轮：相册照片的 `photo_date` 是客户端业务字段名，落库翻译成 `created_at`（纯日期，
  // 与上传路径 `routes/photo.js` 的 effectiveDate 同口径；PUT 也是这么映射的）。
  // 只认这一个伪列：客户端**直接**写 created_at 仍会被 SERVER_COLUMNS 挡掉。
  const photoDate = (table === 'pregnancy_photo' && data && data.photo_date != null)
    ? String(data.photo_date) : null;
  if (photoDate != null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(photoDate)) throw new Error('photo_date 必须是 YYYY-MM-DD');
    data = Object.assign({}, data);
    delete data.photo_date;
    data.created_at = photoDate;
  }
  const keepCreated = photoDate != null;
  const keys = Object.keys(data).filter((k) => k !== 'id'
    && !(SERVER_COLUMNS.has(k) && !(keepCreated && k === 'created_at'))
    && !(nasOnly && nasOnly.includes(k)));
  // 不是每张表都有 updated_at / created_at（宫缩、胎动这类只追加的表就没有）
  const hasUpdated = cols.has('updated_at');
  const hasCreated = cols.has('created_at');
  const exists = db.queryOne(`SELECT id FROM ${table} WHERE id = ?`, [id]);
  if (exists) {
    // 改一篇日记时，正文 / image_urls 里被删掉的那几张图也要清盘：upsert 只改行，
    // 不清文件的话那张图在 NAS 上仍然存在、URL 还能直接打开（第 174 轮补）。
    const beforeImages = table === 'diary_entry'
      ? diaryImages.namesOfRow(db.queryOne('SELECT content, image_urls FROM diary_entry WHERE id = ?', [id]))
      : null;
    const sets = keys.map((k) => `${k} = ?`);
    if (hasUpdated) sets.push(`updated_at = datetime('now')`);
    const sql = sets.length
      ? `UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`
      : `UPDATE ${table} SET id = id WHERE id = ?`; // 没有可改列时不要拼出空 SET
    db.run(sql, [...keys.map((k) => data[k]), id]);
    _clearTombstone(table, id);
    if (table === 'diary_entry') {
      const afterRow = db.queryOne('SELECT content, image_urls FROM diary_entry WHERE id = ?', [id]);
      const removed = diaryImages.pruneRemoved(db, beforeImages, afterRow, id);
      if (removed.length) log.info('同步', `日记 ${id} 改稿：清掉 ${removed.length} 张不再引用的插图`);
    }
    return 'applied';
  }
  const allCols = ['id', ...keys];
  const marks = allCols.map(() => '?');
  const tailCols = [];
  const tailVals = [];
  if (hasCreated && !keys.includes('created_at')) { tailCols.push('created_at'); tailVals.push("datetime('now')"); }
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
  // 第 167 轮：applied 里每条的「落库后新版本」，形状 [{op_id, table, id, updated_at}]。
  // 单独一个数组而不是把 applied 改成对象：老客户端只认字符串数组，改形状会把它们弄坏。
  const appliedRows = [];
  const conflicts = [];
  const duplicates = [];
  const rejected = [];
  const repaired = [];
  // 本批里落进「宫缩 / 胎动」四张 append 表的行，提交后要补当天汇总
  const appendTouched = [];

  db.beginTransaction();
  try {
    for (let i = 0; i < ops.length; i++) {
      const v = validateOp(ops[i], i);
      if (!v.ok) {
        rejected.push({ index: i, reason: v.error });
        continue;
      }
      const { opId, table, id, cols, data, opType } = v;

      // ① 幂等：同一条 op 重复提交（弱网重试）直接返回上次结果
      const rc = _receipt(opId);
      if (rc) {
        // 第 247 轮：业务键归并过的 op，真实行 id 与 op 里的 id 不同 —— 回执记的是**真实 id**，
        // 重放时一律按回执里的行判断存在与否。还用 op.id 去查会得到「行没了」，
        // 于是把同一个 id 的行重新插一遍，正好把刚归并掉的重复行又写回来。
        const rcRow = (rc.row_id && String(rc.row_id)) || id;
        if (rc.result === 'applied') {
          // ①-a 重放也得先看看「当初写的那一行」还在不在（第 92 轮）。
          //     直接认 duplicates 等于让客户端把 op 删掉，可这一行可能已经被人删了。
          const state = _rowGoneState(table, rcRow);
          if (state === 'deleted' && opType === 'upsert' && TABLES[table].mode !== 'append') {
            // 我改过 → 已入库 → 之后被网页端/另一台手机删了。
            // 既不静默丢（本地还留着这份改动，用户以为存好了），也不硬插（把别人的删除复活）。
            // 按「我改 / 对方删」的分歧转冲突，让用户在冲突页选。
            const baseTs = normTs(ops[i].base_updated_at);
            const tomb = _tombstoneOf(table, rcRow);
            const cid = _conflict({ deviceId, table, rowId: rcRow, data, baseUpdatedAt: baseTs, serverUpdatedAt: null });
            _writeReceipt({ opId, deviceId, table, rowId: rcRow, result: 'conflict', detail: cid });
            conflicts.push({
              op_id: opId, table, id: rcRow, conflict_id: cid, op: 'upsert',
              server_updated_at: null, base_updated_at: baseTs,
              server_deleted_at: tomb ? normTs(tomb.deleted_at) : null,
              reason: 'applied-then-deleted',
            });
            continue;
          }
          if (state === 'lost') {
            // 行没了、也没留任何删除痕迹 —— 这不是任何一次正常删除能造成的结果（正常删除必留 tombstone）。
            // 只可能是服务器侧异常丢行：删过的（delete op）本来就是「已删」；改过的按原数据补回去。
            if (opType === 'delete') {
              _writeReceipt({ opId, deviceId, table, rowId: rcRow, result: 'applied', detail: 'already-deleted' });
              applied.push(opId);
              continue;
            }
            try {
              _applyUpsert({ table, id: rcRow, cols, data: data });
              _writeReceipt({ opId, deviceId, table, rowId: rcRow, result: 'applied', detail: 'repaired' });
              // 也放进 applied：客户端只删 applied 里的 op，只报 repaired 它还会一直重试
              applied.push(opId);
              repaired.push(opId);
              log.warn('同步', `幂等重放发现行已丢失（无删除痕迹），已按原数据补回: ${table}/${rcRow}`);
              continue;
            } catch (e) {
              rejected.push({ index: i, reason: e.message });
              _writeReceipt({ opId, deviceId, table, rowId: rcRow, result: 'rejected', detail: e.message });
              continue;
            }
          }
          // 第 251 轮：重放也必须回**逐行回执**。客户端上次可能没收到这个 200 的 body
          // （超时 / 断连 / 进程被杀），这时它只知道「op 还在 outbox」，不知道服务端已经有了。
          // 只回 `duplicates` 的话：客户端会删掉 op，却拿不到 server_updated_at ——
          // sync_row 的 dirty 仍为 1，按 R246 的行状态不变量，pull 从此永远跳过这一行，
          // 它就被冻在「本地改过、没推上去」的假状态里，界面上永远显示待同步。
          // 所以不管有没有归并过，都回一次服务端当前版本（merged 标明是否落在另一个 id 上）。
          if (cols.has('updated_at')) {
            const fr = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [rcRow]);
            const frTs = fr ? normTs(fr.updated_at) : null;
            if (frTs) appliedRows.push({ op_id: opId, table, id: rcRow, updated_at: frTs, merged: rcRow !== id });
          }
          duplicates.push(opId);
        } else if (rc.result === 'conflict') conflicts.push({ op_id: opId, table, id: rcRow, conflict_id: rc.detail, duplicate: true });
        else rejected.push({ index: i, reason: rc.detail || rc.result });
        continue;
      }

      try {
        // ①.5 删除：手机端删了一条记录。
        //     已经不存在 ⇒ 幂等成功（弱网重发 / 家人在网页上先删了）；
        //     存在但服务器版本与客户端基于的版本不一致 ⇒ 冲突，不替人决定删不删。
        //     真删由 SQL DELETE 完成，删除留痕由数据库触发器自动记（db.js）。
        if (v.opType === 'delete') {
          // 取整行（不只是 updated_at）：级联清理要拿 file_path / content，删完就没了
          const cur = db.queryOne(`SELECT * FROM ${table} WHERE id = ?`, [id]);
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
          // 手机端把一份报告删掉时，文件也要跟着走（业务接口 DELETE /checkups/reports/:id 是这么做的）。
          // 只删库里那一行的话，NAS 磁盘会留一份没人引用的孤儿文件，备份还会照样打包它。
          // 2026-12-19 第 148 轮：这一条收进 _cascadeDelete，与其余表的删除级联放在一起，
          // 顺带补上用药方案 → 打卡记录、日记 → 插图、产检 → 照片/报告/化验、照片 → 去重后删文件。
          db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
          _cascadeDelete(table, cur);
          _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'deleted' });
          applied.push(opId);
          continue;
        }

        if (TABLES[table].mode === 'append') {
          const exists = db.queryOne(`SELECT id FROM ${table} WHERE id = ?`, [id]);
          if (exists) {
            _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'already-exists' });
            // 第 251 轮：同上 —— duplicates 也带回服务端当前版本，否则客户端删了 op
            // 却留着 dirty=1 的行（append 表多为 updated_at 缺失，缺列就跳过）
            if (cols.has('updated_at')) {
              const fr = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [id]);
              const frTs = fr ? normTs(fr.updated_at) : null;
              if (frTs) appliedRows.push({ op_id: opId, table, id, updated_at: frTs, merged: false });
            }
            duplicates.push(opId);
            continue;
          }
          try {
            _applyUpsert({ table, id, cols, data });
          } catch (e) {
            // 唯一索引拦下的（如 dose_checkin 的方案+日期+时段）也算"已经记过了"，不算失败
            if (/UNIQUE constraint failed/i.test(e.message)) {
              _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied', detail: 'unique-conflict' });
              duplicates.push(opId);
              continue;
            }
            throw e;
          }
          _writeReceipt({ opId, deviceId, table, rowId: id, result: 'applied' });
          applied.push(opId);
          if (ROLLUP_TABLES.has(table)) appendTouched.push({ table, id });
          continue;
        }

        // ②.0 业务键归并（第 247 轮，见 BUSINESS_KEYS 的注释）：
        //     daily_record 一天一条 —— 先把「同一孕期同一天」的现有行找出来，
        //     有的话这一条必须落到**那一行**上，不能再插一行新的。
        let targetId = id;
        let mergedNew = false;
        const bkey = BUSINESS_KEYS[table];
        if (bkey) {
          const found = _businessOwner(table, data);
          if (found.error) throw new Error(found.error);
          const owner = found.row;
          if (owner && owner.id !== id) {
            const ownerTs = normTs(owner.updated_at);
            const baseTs = normTs(ops[i].base_updated_at);
            // 双方都动过同一天 ⇒ 冲突（落在真实行 id 上，冲突页 diff 才对得上）；
            // 手机端**根本没有 base**（离线新建）⇒ 与网页端「同一天再记一笔」同一口径：
            // 落到那一行上，且**只写手机填了的字段**，网页端当天已记的其它项保持不动。
            if (baseTs && ownerTs && baseTs !== ownerTs) {
              const cid = _conflict({
                deviceId, table, rowId: owner.id, data,
                baseUpdatedAt: baseTs, serverUpdatedAt: ownerTs,
              });
              _writeReceipt({ opId, deviceId, table, rowId: owner.id, result: 'conflict', detail: cid });
              conflicts.push({
                op_id: opId, table, id: owner.id, client_id: id, conflict_id: cid,
                server_updated_at: ownerTs, base_updated_at: baseTs, reason: 'business-key-merge',
              });
              continue;
            }
            targetId = owner.id;
            mergedNew = !baseTs;
            log.info('同步', `业务键归并（${bkey.label}）：${table} 本地 ${id} → 服务端 ${targetId}` +
              (mergedNew ? '（只写非空字段）' : ''));
          }
        }

        // 离线新建撞上同一天已有：只把手机填了的字段写进那一行。
        // 手机推上来的是整行（没填的是 null），整行覆盖会把网页端当天记的喝水/心情清掉 —— 那不是合并，是删除。
        if (mergedNew) {
          const partial = {};
          for (const k of Object.keys(data)) if (data[k] != null) partial[k] = data[k];
          _applyUpsert({ table, id: targetId, cols, data: partial });
          _writeReceipt({ opId, deviceId, table, rowId: targetId, result: 'applied', detail: 'merged-new' });
          applied.push(opId);
          const f0 = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [targetId]);
          const f0Ts = f0 ? normTs(f0.updated_at) : null;
          if (f0Ts) appliedRows.push({ op_id: opId, table, id: targetId, updated_at: f0Ts, merged: true });
          continue;
        }

        // ② upsert：有 base_updated_at 才敢覆盖，且必须与服务器当前版本一致
        const cur = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [targetId]);
        if (cur) {
          const serverTs = normTs(cur.updated_at);
          const baseTs = normTs(ops[i].base_updated_at);
          if (!baseTs || baseTs !== serverTs) {
            const cid = _conflict({ deviceId, table, rowId: targetId, data, baseUpdatedAt: baseTs, serverUpdatedAt: serverTs });
            _writeReceipt({ opId, deviceId, table, rowId: targetId, result: 'conflict', detail: cid });
            conflicts.push({ op_id: opId, table, id: targetId, conflict_id: cid, server_updated_at: serverTs, base_updated_at: baseTs });
            continue;
          }
        } else if (normTs(ops[i].base_updated_at)) {
          // 客户端以为这行存在、服务器却没有（可能被家人删了）：同样按冲突处理，不硬插
          const orphanBase = normTs(ops[i].base_updated_at);
          const tmb = _tombstoneOf(table, targetId);
          const cid = _conflict({ deviceId, table, rowId: targetId, data, baseUpdatedAt: orphanBase, serverUpdatedAt: null });
          _writeReceipt({ opId, deviceId, table, rowId: targetId, result: 'conflict', detail: cid });
          // 第 355 轮：把「什么时候被删的」一起回给客户端。以前客户端只能写「可能被家人删掉」，
          // 现在冲突卡能直接说「在 12-25 22:00 被删掉」，与 applied-then-deleted 那一支同一个字段。
          conflicts.push({
            op_id: opId, table, id: targetId, conflict_id: cid,
            server_updated_at: null, base_updated_at: orphanBase,
            server_deleted_at: tmb ? normTs(tmb.deleted_at) : null,
          });
          continue;
        }

        _applyUpsert({ table, id: targetId, cols, data });
        _writeReceipt({ opId, deviceId, table, rowId: targetId, result: 'applied' });
        applied.push(opId);
        // 2026-12-20 第 167 轮：把「这一行现在是什么版本」一起送回去。
        // 为什么必须有：客户端 apply 之后只会删掉 op，本地记的 base_updated_at 还停在**上一版**，
        // 要等紧接着那次 pull 才更新。可 pull 完全可能失败（网络抖一下 / 500 / 截断重试），
        // 这时用户再改同一行（日报一天只有一行，最容易撞），客户端拿旧 base 去推，
        // 服务器一比对就判冲突 —— 而这个「更新的版本」其实就是这位用户自己刚推上去的那版。
        // 实测复现：体重 61.5 推上去后掐掉 pull，再记血压 118/76 → 冲突 base=02:46:33 server=02:48:13。
        // 回带 updated_at 后客户端在同一次 push 响应里就能把 base 抬到最新，不再需要 pull 先成功。
        const fresh = db.queryOne(`SELECT updated_at FROM ${table} WHERE id = ?`, [targetId]);
        const freshTs = fresh ? normTs(fresh.updated_at) : null;
        if (freshTs) appliedRows.push({ op_id: opId, table, id: targetId, updated_at: freshTs, merged: targetId !== id });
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

  // 宫缩 / 胎动：会话与明细都落库了，补一次当天汇总（daily_record 的
  // contraction_* / fetal_movement_*）。放在 commit 之后，汇总才读得到刚写进去的行。
  _rollupAppended(appendTouched);

  if (applied.length || conflicts.length || repaired.length) {
    log.info('同步', '客户端提交完成', {
      device: deviceId || '', applied: applied.length, conflicts: conflicts.length,
      duplicates: duplicates.length, rejected: rejected.length, repaired: repaired.length,
    });
  }
  return { ok: true, applied, appliedRows, conflicts, duplicates, rejected, repaired, server_time: nowTs() };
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
  const nextSince = [];
  for (const t of wanted) {
    // 没 updated_at 的表（打卡类）无法按时间增量拉，交给业务接口按日期查
    if (!tableColumns(t).has('updated_at')) { skipped.push(t); continue; }
    const rows = db.queryAll(
      `SELECT * FROM ${t} WHERE updated_at >= ? ORDER BY updated_at ASC, id ASC LIMIT ?`,
      [sinceTs, perTable]
    );
    let page = rows;
    if (rows.length >= perTable) {
      // 截断点对齐到整秒：把页末这一秒剩下的行一起发完，否则客户端会原地重取（见 _plusOneSec）
      const last = rows[rows.length - 1];
      const boundary = last.updated_at;
      const extra = db.queryAll(
        `SELECT * FROM ${t} WHERE updated_at = ? AND id > ? ORDER BY id ASC LIMIT ?`,
        [boundary, last.id, SECOND_BUDGET]
      );
      if (extra.length) page = rows.concat(extra);
      const budgetHit = extra.length >= SECOND_BUDGET;
      const moreLater = !!db.queryOne(`SELECT 1 AS x FROM ${t} WHERE updated_at > ? LIMIT 1`, [boundary]);
      if (budgetHit || moreLater) {
        truncated.push(t);
        const nxt = _plusOneSec(boundary);
        if (nxt) nextSince.push(nxt);
      }
    }
    const nasOnly = NAS_ONLY_COLUMNS[t];
    if (nasOnly && page.length) {
      // 只留在 NAS 的列不下发（复制行对象再删，别动 queryAll 拿到的原对象）
      page = page.map((r) => {
        const c = { ...r };
        for (const k of nasOnly) delete c[k];
        return c;
      });
    }
    out[t] = page;
  }

  // 删除留痕：只有"谁被删了"，没有内容可合并 —— 客户端照单在本地删。
  // 上限单独给，避免一次几千条把响应撑爆；超了就让客户端把 since 往前推再拉一次。
  // 同样对齐到整秒（理由与上面一致），否则同一秒里删掉 600 条会卡在同一页。
  let deletions = [];
  let deletionsTruncated = false;
  try {
    const rows = db.queryAll(
      `SELECT rowid AS rid, table_name, row_id, deleted_at FROM sync_tombstone
       WHERE deleted_at >= ? ORDER BY deleted_at ASC, rowid ASC LIMIT ?`,
      [sinceTs, MAX_DELETIONS]
    );
    let page = rows;
    if (rows.length >= MAX_DELETIONS) {
      const last = rows[rows.length - 1];
      const extra = db.queryAll(
        `SELECT rowid AS rid, table_name, row_id, deleted_at FROM sync_tombstone
         WHERE deleted_at = ? AND rowid > ? ORDER BY rowid ASC LIMIT ?`,
        [last.deleted_at, last.rid, SECOND_BUDGET]
      );
      if (extra.length) page = rows.concat(extra);
      const budgetHit = extra.length >= SECOND_BUDGET;
      const moreLater = !!db.queryOne('SELECT 1 AS x FROM sync_tombstone WHERE deleted_at > ? LIMIT 1', [last.deleted_at]);
      if (budgetHit || moreLater) {
        deletionsTruncated = true;
        const nxt = _plusOneSec(last.deleted_at);
        if (nxt) nextSince.push(nxt);
      }
    }
    deletions = page
      .filter((r) => TABLES[r.table_name])
      .map((r) => ({ table: r.table_name, id: r.row_id, deleted_at: r.deleted_at }));
  } catch (e) {
    // 老库还没建表时不要整体报错：拉取照常返回，只是没有删除信息
    log.warn('同步', `读取删除留痕失败: ${e.message}`);
  }

  // next_since：还有下一页时给客户端一个明确的起点（各表/删除留痕里最早的那个）。
  // 客户端不必再从 `truncated` + 最后一行的时间戳自己推算 —— 那套推算正是同秒卡死的来源。
  nextSince.sort();
  return {
    ok: true,
    server_time: nowTs(),
    // 本地墙钟（第 143 轮）：与 `server_time`（UTC）并列下发，让客户端「服务端时间」这类
    // 给人看的地方能直接显示 NAS 墙钟，而游标仍用 UTC 那个（两件事，别混）。
    local_time: nowLocalTs(),
    // 数据代次：恢复备份后 +1。客户端发现与本地存的不一样 ⇒ 清缓存、since 归零全量重拉，
    // 否则增量游标跨过了一次"时间倒流"，永远补不齐。
    epoch: db.getSyncEpoch(),
    since: sinceTs,
    next_since: nextSince.length ? nextSince[0] : null,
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
  let deviceScheme = 'http';
  try { deviceScheme = require('./device-channel').secureScheme(); } catch (e) { /* 回落 http */ }
  return {
    server_time: nowTs(),
    // 本地墙钟：给手机在断网时自己记会话用（`server_time` 是 UTC，两者不是同一个钟）
    local_time: nowLocalTs(),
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
      lanInfo.urls(config.DEVICE_PORT, sourceIp, deviceScheme),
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
    // 第 355 轮：行已不在时把「删除留痕的时间」一并带出去。
    // 冲突卡原来只能写「可能被家人删掉」，用户没法判断这是两分钟前删的还是两周前删的；
    // tombstone 里本来就有 `deleted_at`，没有理由不带。
    let serverDeletedAt = null;
    if (!server && TABLES[r.table_name]) {
      const tmb = _tombstoneOf(r.table_name, r.row_id);
      if (tmb) serverDeletedAt = normTs(tmb.deleted_at);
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
      server_deleted_at: serverDeletedAt,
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
        // 第 247 轮：业务键表（daily_record）选「用手机那份」时要落到**同一天那一行**上，
        // 否则按冲突里的 client id 再插一次，等于把刚归并掉的重复行原样写回来。
        let targetRow = row.row_id;
        if (BUSINESS_KEYS[table]) {
          const found = _businessOwner(table, data);
          if (!found.error && found.row && found.row.id !== row.row_id) targetRow = found.row.id;
          if (found.error) { db.rollbackTransaction(); return { ok: false, error: found.error, code: 400 }; }
        }
        _applyUpsert({ table, id: targetRow, cols, data });
        if (targetRow !== row.row_id) {
          db.run('UPDATE sync_conflict SET row_id = ? WHERE id = ?', [targetRow, id]);
        }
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
  // 第 243 轮：把解决后这一行的**服务端 updated_at** 一起回给客户端。
  // 客户端要拿它写 sync_row.server_updated_at（同一事务里删冲突 + 清 op），
  // 否则手机端这一行看起来「从没同步过」，清理/重建时会把它当成未同步新数据。
  let after = null;
  try {
    after = db.queryOne(`SELECT updated_at FROM ${row.table_name} WHERE id = ?`, [row.row_id]) || null;
    if (!after && db.queryOne(`SELECT id FROM ${row.table_name} WHERE id = ?`, [row.row_id])) {
      after = { updated_at: null };
    }
  } catch (e) {
    after = null;
  }
  log.info('同步', `冲突已解决: ${resolution}`, { id, table: row.table_name, by: by || '' });
  return {
    ok: true,
    id,
    resolution,
    updated_at: after && after.updated_at ? after.updated_at : null,
    deleted: !after,
  };
}

module.exports = {
  push, pull, state, listConflicts, resolveConflict,
  TABLES, labelOf, MAX_OPS, MAX_ROW_BYTES,
  TOMBSTONE_KEEP_DAYS, MAX_DELETIONS,
};