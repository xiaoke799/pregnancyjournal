// 库行 ↔ 磁盘文件 双向对账（**只读**）
//
// 🔴 2026-12-09 审查发现的口径缺口：老版本 recon33.js 只扫 `photos/`，
//    `media/` 一个文件都没进清单 —— 于是 5 个视频在 `media/2026/09/` 下各有一份
//    **没有任何库行引用**的同名副本（约 390 MB），而报告里一直写着 ORPHAN 0。
//    不是「没有孤儿」，是**根本没数**。这里把 media 与缩略图目录一起纳入。
//
// 用法：<node> recon.js [数据目录]
const fs = require('fs');
const path = require('path');

const DATA = process.argv[2] || '/vol1/@appdata/pregnancyjournal/data';
const APP = process.env.PJ_APP_DIR || '/vol1/@appcenter/pregnancyjournal';
const DBF = path.join(DATA, 'pregnancyjournal.db');

const initSqlJs = require(path.join(APP, 'server/node/node_modules/sql.js'));

const DIRS = {
  photos: path.join(DATA, 'photos'),
  reports: path.join(DATA, 'photos', 'checkup_reports'),
  media: path.join(DATA, 'media'),
};

function abs(p) {
  if (!p) return null;
  if (path.isAbsolute(p)) return p;
  for (const base of [DATA, DIRS.photos, DIRS.reports, DIRS.media]) {
    const c = path.join(base, p);
    if (fs.existsSync(c)) return c;
  }
  return path.join(DIRS.photos, p);
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) walk(fp, out);
    else if (!/\.db$|\.db-wal$|\.db-shm$/.test(e.name)) out.push(fp);
  }
}

(async () => {
  const SQL = await initSqlJs();
  const buf = fs.readFileSync(DBF);
  const db = new SQL.Database(buf);
  const q = (sql) => {
    const res = db.exec(sql);
    if (!res.length) return [];
    const { columns, values } = res[0];
    return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  };

  const refs = new Map();
  const dangling = [];
  const addRef = (p, label) => {
    if (!p) return;
    const a = abs(p);
    refs.set(a, label);
    if (!fs.existsSync(a)) dangling.push(label + ' 缺失: ' + p);
  };

  for (const r of q('SELECT id, media_type, file_path, thumbnail_path FROM pregnancy_photo')) {
    addRef(r.file_path, `pregnancy_photo(${r.id}).file`);
    addRef(r.thumbnail_path, `pregnancy_photo(${r.id}).thumb`);
  }
  for (const r of q('SELECT id, file_path FROM checkup_report')) {
    addRef(r.file_path, `checkup_report(${r.id}).file`);
  }
  for (const r of q('SELECT id, file_path, thumbnail_path FROM checkup_photo')) {
    addRef(r.file_path, `checkup_photo(${r.id}).file`);
    addRef(r.thumbnail_path, `checkup_photo(${r.id}).thumb`);
  }

  // 检查单 ↔ 产检 外键对账（2026-12-10，F5）。
  // checkup_report.checkup_id 在真机上指向**排期条目 id**（/checkups/cs_001/reports 实测如此），
  // 也可能指向 prenatal_checkup.id 或 custom_checkup.id。三种都不认 ⇒ 悬空：
  // 排期删条目 / 改 id 之后，检查单会静默失联（文件还在、只是永远点不开），
  // 而按文件引用做的对账仍然报 ORPHAN_FILES=0 —— 所以必须单独数一行。
  const scheduleFile = path.join(APP, 'server/node/data/checkup_schedule.json');
  const knownCheckupIds = new Set();
  try {
    for (const it of JSON.parse(fs.readFileSync(scheduleFile, 'utf-8'))) {
      if (it && it.id) knownCheckupIds.add(it.id);
    }
  } catch (e) {
    console.log(`WARN 排期表读不到（${scheduleFile}）：DANGLING_REPORTS 只按库内 id 判定`);
  }
  for (const r of q('SELECT id FROM prenatal_checkup')) knownCheckupIds.add(r.id);
  for (const r of q('SELECT id FROM custom_checkup')) knownCheckupIds.add(r.id);
  const danglingReports = [];
  for (const r of q('SELECT id, checkup_id, filename FROM checkup_report')) {
    const cid = String(r.checkup_id || '').trim();
    if (!cid) { danglingReports.push(`checkup_report(${r.id}) 无 checkup_id（${r.filename || ''}）`); continue; }
    if (!knownCheckupIds.has(cid)) danglingReports.push(`checkup_report(${r.id}) checkup_id=${cid} 悬空（${r.filename || ''}）`);
  }

  const disk = [];
  for (const d of Object.values(DIRS)) walk(d, disk);
  const orphans = disk.filter((f) => !refs.has(f));
  const bytes = (list) => list.reduce((n, f) => { try { return n + fs.statSync(f).size; } catch { return n; } }, 0);

  // 按目录分组，避免只给一个总数看不出问题在哪
  const groups = new Map();
  for (const f of orphans) {
    const rel = path.relative(DATA, f).split(path.sep).slice(0, 3).join('/');
    const g = groups.get(rel) || { n: 0, b: 0 };
    g.n += 1;
    try { g.b += fs.statSync(f).size; } catch { /* 读不到不算 */ }
    groups.set(rel, g);
  }

  console.log(`DB_BYTES=${buf.length} MTIME=${fs.statSync(DBF).mtime.toISOString()}`);
  console.log(`DISK_FILES=${disk.length} REFS=${refs.size} (photos/media 双目录)`);
  console.log(`DANGLING=${dangling.length}`);
  dangling.forEach((d) => console.log('  ! ' + d));
  console.log(`DANGLING_REPORTS=${danglingReports.length}`);
  danglingReports.forEach((d) => console.log('  ! ' + d));
  console.log(`ORPHAN_FILES=${orphans.length} ORPHAN_BYTES=${bytes(orphans)}`);
  for (const [rel, g] of [...groups.entries()].sort((a, b) => b[1].b - a[1].b)) {
    console.log(`  ORPHAN ${rel} files=${g.n} bytes=${g.b}`);
  }
  orphans.slice(0, 10).forEach((f) => console.log('  - ' + path.relative(DATA, f)));
})();
