// 媒体重复审计（**只读**）：把 pregnancy_photo 的 file_path/thumbnail_path 逐个落盘核对，
// 按 sha256 分组，算出「同一份字节被存了几遍、能回收多少」。
//
// 为什么要有它：2026-12-10 真机上 5 条视频记录各持一份**逐字节相同**的 78 MB mp4（合计 390 MB，
// 占 data 目录 99%），备份因此单份 380 MB、写 4 份就到 99% 盘。此前 recon.js 只报 ORPHAN，
// 不看「重复」—— 只要每份文件都被某行引用，ORPHAN 就是 0，问题完全隐形。
//
// 用法：<node> media_audit.js [数据目录] [--md5] [--json]
//   --md5  真的算哈希（慢，78 MB 文件约 1~2 秒/个）；不给则按 size 预分组再算，结果一致但更快
// 退出码：0 正常 / 2 数据目录或库读不到
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARGS = process.argv.slice(2);
const DATA = ARGS.find((a) => !a.startsWith('--')) || '/vol1/@appdata/pregnancyjournal/data';
const APP = process.env.PJ_APP_DIR || '/vol1/@appcenter/pregnancyjournal';
const DBF = path.join(DATA, 'pregnancyjournal.db');
const AS_JSON = ARGS.includes('--json');

function sha256File(p) {
  return new Promise((resolve) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(p);
    s.on('data', (c) => h.update(c));
    s.on('error', () => resolve(null));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

(async () => {
  if (!fs.existsSync(DBF)) { console.error('EMPTY 库不存在: ' + DBF); process.exit(2); }
  let SQL;
  try {
    SQL = await require(path.join(APP, 'server/node/node_modules/sql.js'))();
  } catch (e) {
    console.error('EMPTY sql.js 加载失败: ' + e.message);
    process.exit(2);
  }
  const db = new SQL.Database(fs.readFileSync(DBF));
  const q = (sql) => {
    const res = db.exec(sql);
    if (!res.length) return [];
    const { columns, values } = res[0];
    return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  };

  const rows = q('SELECT id, pregnancy_id, photo_type, media_type, file_path, thumbnail_path, created_at FROM pregnancy_photo ORDER BY created_at');
  const items = [];
  for (const r of rows) {
    const p = r.file_path ? String(r.file_path) : '';
    let size = null;
    let exists = false;
    if (p && fs.existsSync(p)) { exists = true; try { size = fs.statSync(p).size; } catch (e) { size = null; } }
    items.push({ id: r.id, media_type: r.media_type || '', file_path: p, thumb: r.thumbnail_path || '', created_at: r.created_at || '', size, exists, md5: null });
  }

  // 只为「同 size 出现 ≥2 次」的文件算哈希：单份大文件不必拖慢审计
  const bySize = new Map();
  for (const it of items) {
    if (!it.exists || it.size == null) continue;
    const k = String(it.size);
    if (!bySize.has(k)) bySize.set(k, []);
    bySize.get(k).push(it);
  }
  for (const [, list] of bySize) {
    if (list.length < 2) continue;
    for (const it of list) it.md5 = await sha256File(it.file_path);
  }

  const groups = new Map();
  for (const it of items) {
    if (!it.md5) continue;
    const k = it.md5 + ':' + it.size;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  // 🔴 2026-12-10：去重上线后，「多条记录指向同一路径」是**设计如此**，不再是浪费。
  //    旧判据把 5 条共享记录当成 5 份副本（RECLAIMABLE 照样报 297MB），归并完还报红 —— 假红。
  //    真正的浪费只看**不同路径**：n 个不同路径 = n 份字节，能回收 (n-1) 份。
  const dupGroups = [...groups.values()]
    .map((g) => ({ rows: g, paths: [...new Set(g.map((x) => x.file_path))] }))
    .filter((g) => g.paths.length > 1);
  const sharedGroups = [...groups.values()]
    .map((g) => ({ rows: g, paths: [...new Set(g.map((x) => x.file_path))] }))
    .filter((g) => g.paths.length === 1 && g.rows.length > 1);
  const reclaimable = dupGroups.reduce((n, g) => n + g.rows[0].size * (g.paths.length - 1), 0);
  const missing = items.filter((it) => !it.exists);
  // 盘上实际占多少 = **不同路径**求和（多条记录共享一份文件时不能重复计数，
  // 否则去重做完 REF_BYTES 还是 396MB，看着像没省）
  const uniqueBytes = (() => {
    const seen = new Map();
    for (const it of items) if (it.exists) seen.set(it.file_path, it.size || 0);
    let n = 0;
    for (const v of seen.values()) n += v;
    return n;
  })();

  if (AS_JSON) {
    console.log(JSON.stringify({
      rows: items.length,
      total_bytes: uniqueBytes,
      missing: missing.map((m) => m.id),
      dup_groups: dupGroups.map((g) => ({ md5: g.rows[0].md5, size: g.rows[0].size, paths: g.paths, ids: g.rows.map((x) => x.id) })),
      shared_groups: sharedGroups.map((g) => ({ md5: g.rows[0].md5, size: g.rows[0].size, path: g.paths[0], ids: g.rows.map((x) => x.id) })),
      reclaimable,
    }, null, 2));
    return;
  }

  console.log(`PHOTO_ROWS=${items.length} DISK_BYTES=${uniqueBytes} (unique paths; shared files not double-counted)`);
  console.log(`MISSING_FILES=${missing.length}`);
  missing.forEach((m) => console.log(`  ! ${m.id} ${m.file_path}`));
  // 🔴 2026-12-10：这两行原来写的是 `md5=`，但存的其实是 sha256（见 L21 的 sha256File）。
//    在巡检里拿它跟 `md5sum` 的输出对不上，害得人以为"视频文件被改了" —— 标签必须说实话。
//    JSON 里的键名仍叫 md5（历史兼容，改了会让下游对账脚本读空），只有打印标签改成 sha256。
console.log(`DUP_GROUPS=${dupGroups.length} RECLAIMABLE=${reclaimable}`);
  for (const g of dupGroups) {
    console.log(`  DUP sha256=${g.rows[0].md5.slice(0, 12)}… size=${g.rows[0].size} paths=${g.paths.length} ids=${g.rows.map((x) => x.id).join(',')}`);
    g.paths.forEach((p) => console.log(`      ${p}`));
  }
  console.log(`SHARED_GROUPS=${sharedGroups.length}（多条记录共用一个文件，去重生效的正常形态）`);
  for (const g of sharedGroups) {
    console.log(`  SHARED sha256=${g.rows[0].md5.slice(0, 12)}… size=${g.rows[0].size} rows=${g.rows.length} → ${g.paths[0]}`);
  }
  process.exit(0);
})();
