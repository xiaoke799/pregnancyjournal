// 存量媒体归并（**改数据**，默认 dry-run）
//
// 背景：2026-12-10 真机上 5 条视频记录各持一份**逐字节相同**的 78 MB mp4（md5 全为
// `066d759cc04f…`），合计 390 MB、占 data 目录 99%。上传去重（services/media-dedup）只管新上传，
// 存量得靠这一支归并：把重复记录的 file_path 指到同一份文件，再删掉多余副本。
//
// 安全边界（每一条都对应一种真会出事的情况）：
//   · **应用必须停着**：服务端是 sql.js 内存库 + 定时落盘，运行中改 .db 会被下一次落盘覆盖，
//     而且改完的路径它不知道 —— 所以运行中就拒绝执行（读 app.pid + /proc 判活）。
//   · 只合并**逐字节相同**（sha256 相同且 size 相同）的文件；文件名像不算。
//   · 🔴 只按**不同路径**去重（2026-12-10 现场抓出的坑）：去重上线后多条记录指向同一份文件
//     是**正常形态**，不是"重复文件"。若按记录数算，会把 4 条已共享的记录again 当重复，
//     回收量虚报 4× 文件大小，`--apply` 还会把**唯一那份文件自己**删掉 —— 直接毁数据。
//     所以：路径相同 ⇒ 跳过；只有路径不同的才进计划，删除也按「每条不同路径删一次」。
//   · 先复制一份 db.bak-<ts>，写失败可原样退回。
//   · 每条记录只改 file_path（记录本身、时间、备注、封面全部保留）；删的是"多出来的副本"，
//     不是用户的记录。
//
// 用法：
//   node merge_dup_media.js <data_dir>            # 只打印将要做的事（dry-run）
//   node merge_dup_media.js <data_dir> --apply    # 真做（要求应用已停）
// 退出码：0 正常 / 2 前置不满足（应用在跑 / 库读不到） / 3 有文件不一致被拒
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARGS = process.argv.slice(2);
const DATA = ARGS.find((a) => !a.startsWith('--')) || '/vol1/@appdata/pregnancyjournal/data';
const APP = process.env.PJ_APP_DIR || '/vol1/@appcenter/pregnancyjournal';
const APPLY = ARGS.includes('--apply');
const DBF = path.join(DATA, 'pregnancyjournal.db');
const PIDF = path.join(path.dirname(DATA), 'app.pid');

function sha256File(p) {
  return new Promise((resolve) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(p);
    s.on('data', (c) => h.update(c));
    s.on('error', () => resolve(null));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

function appRunning() {
  try {
    const pid = fs.readFileSync(PIDF, 'utf8').trim();
    if (!pid) return false;
    return fs.existsSync(`/proc/${pid}`);
  } catch (e) {
    return false;
  }
}

(async () => {
  if (appRunning()) {
    console.error('EMPTY 应用还在跑（app.pid 对应进程存活）。先 trim-cli app stop 再跑，否则改动会被落盘覆盖。');
    process.exit(2);
  }
  if (!fs.existsSync(DBF)) { console.error('EMPTY 库不存在: ' + DBF); process.exit(2); }
  const SQL = await require(path.join(APP, 'server/node/node_modules/sql.js'))();
  const buf = fs.readFileSync(DBF);
  const db = new SQL.Database(buf);
  const q = (sql) => {
    const res = db.exec(sql);
    if (!res.length) return [];
    const { columns, values } = res[0];
    return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  };

  const rows = q('SELECT id, file_path, created_at FROM pregnancy_photo ORDER BY created_at, id');
  const detail = [];
  for (const r of rows) {
    const p = String(r.file_path || '');
    let size = null;
    if (p && fs.existsSync(p)) { try { size = fs.statSync(p).size; } catch (e) { size = null; } }
    detail.push({ id: r.id, path: p, created_at: r.created_at || '', size, exists: size != null });
  }
  const bySize = new Map();
  for (const d of detail) {
    if (!d.exists) continue;
    const k = String(d.size);
    if (!bySize.has(k)) bySize.set(k, []);
    bySize.get(k).push(d);
  }

  // 先按 size 预筛，再按 sha256 分组（只比字节，不比文件名）
  const buckets = new Map();
  for (const [, group] of bySize) {
    if (group.length < 2) continue;
    for (const d of group) {
      const sha = await sha256File(d.path);
      if (!sha) continue;
      if (!buckets.has(sha)) buckets.set(sha, []);
      buckets.get(sha).push({ ...d, sha });
    }
  }

  // 计划单位是「一条多余的文件路径」，不是「一条记录」：
  //   多条记录指向同一路径 = 已共享（设计形态），跳过；
  //   只有路径不同的副本才需要归并，且删文件时每条路径只删一次。
  const plans = [];
  for (const [, list] of buckets) {
    if (list.length < 2) continue;
    const canonical = list[0]; // created_at, id 排序后的第一条
    if (!fs.existsSync(canonical.path)) { console.error('EMPTY 基准文件不见了，放弃这组: ' + canonical.path); continue; }
    const byPath = new Map();
    for (const d of list.slice(1)) {
      if (d.path === canonical.path) continue; // 同一份文件：不是重复，别算、别删
      if (!byPath.has(d.path)) byPath.set(d.path, []);
      byPath.get(d.path).push(d.id);
    }
    for (const [dupPath, ids] of byPath) {
      plans.push({ canonical, dupPath, ids, size: canonical.size || 0 });
    }
  }

  // 硬闸：计划里绝不允许出现「删的就是基准文件」——那是不可逆的自毁
  const selfDelete = plans.find((p) => p.dupPath === p.canonical.path);
  if (selfDelete) {
    console.error('EMPTY 计划要删的文件就是基准文件，整体放弃: ' + selfDelete.dupPath);
    process.exit(3);
  }

  if (!plans.length) {
    console.log('DUPS=0 没有需要归并的重复文件');
    process.exit(0);
  }
  let reclaim = 0;
  let rowsToUpdate = 0;
  console.log(`PLAN_GROUPS=${new Set(plans.map((p) => p.canonical.path)).size} PLAN_PATHS=${plans.length}`);
  for (const p of plans) {
    rowsToUpdate += p.ids.length;
    console.log(`  MERGE rows=${p.ids.length} ${p.dupPath}`);
    console.log(`     → ${p.canonical.path} (${p.canonical.size} B)`);
    reclaim += p.size;
  }
  console.log(`RECLAIM_BYTES=${reclaim} (${(reclaim / 1048576).toFixed(1)} MB) PLAN_ROWS=${rowsToUpdate}`);

  if (!APPLY) {
    console.log('DRY_RUN 未落库（加 --apply 才执行）');
    process.exit(0);
  }

  // 落盘前再核一遍：每条待删路径必须与基准同 sha，不一致就整体放弃
  for (const p of plans) {
    const a = await sha256File(p.dupPath);
    if (!a || a !== p.canonical.sha) {
      console.error('EMPTY 归并前复核不一致，整体放弃: ' + p.dupPath);
      process.exit(3);
    }
  }

  // 备份名用**本机（服务器）本地时间**：toISOString 是 UTC，真机上会得到比本地晚 8 小时的名字，
  // 事后对不上「什么时候归并的」，也容易和别的 bak 撞名分不清先后。
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const bak = `${DBF}.bak-${ts}`;
  fs.copyFileSync(DBF, bak);
  console.log('DB_BACKUP=' + bak);

  for (const p of plans) {
    for (const id of p.ids) db.run('UPDATE pregnancy_photo SET file_path = ? WHERE id = ?', [p.canonical.path, id]);
  }
  fs.writeFileSync(DBF, Buffer.from(db.export()));

  let deleted = 0;
  for (const p of plans) {
    try { fs.unlinkSync(p.dupPath); deleted++; } catch (e) { console.error('  ! 删不掉（留作孤儿）: ' + p.dupPath + ' ' + e.message); }
  }
  console.log(`APPLIED_ROWS=${rowsToUpdate} DELETED_FILES=${deleted} RECLAIM_BYTES=${reclaim}`);
  process.exit(0);
})();
