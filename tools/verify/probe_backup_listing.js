/**
 * 第 102 套：备份列表的「体积 / 行数 / 快照时间」与「最新一份」的判定口径。
 *
 * 【守什么】2026-12-08 04:40 轮在真机上抓到的两件事，是同一个错误的两个切面：
 *   ① GET /export/backups 直接 `statSync(目录)`，`size` 恒为 4096（目录项本身的大小）。
 *      真机三份备份（576KB / 576KB / 380MB）在接口里一模一样，界面要说「备份吃了多少盘」
 *      根本说不出来；用户也没法据此决定该删哪份。
 *   ② created_at 取目录 mtime，/restore-latest 也按 mtime 挑「最新」。
 *      ⇒ 把旧备份 `cp` 进备份目录（抢救/整理时最常见不过的动作），它的 mtime 就是「现在」，
 *      一键恢复会认定它最新，**静默把三个月前的数据盖掉当前数据**。
 *      （12-08 03:00 那次「9 月备份被恢复进生产库」，机制上是同一个错误。）
 *
 * 【修法】引入 `_backupMeta(dir)`：体积递归求和；行数/文件数/内容时间取自 data.json
 *   （`exported_at` 是快照真实生成时间，抄不动）。列表与 restore-latest 共用
 *   `_backupSortKey()` —— 两边各挑各的就会出现「列表第一份 ≠ 实际恢复的那份」。
 *   损坏备份（缺 data.json / 坏 JSON）退回 mtime，**仍然会被选中**并明确报「备份数据损坏」，
 *   不能被静默跳过（那等于把用户的救命备份藏起来）。
 *
 * 【怎么验】
 *   A. 静态契约 + 反例注入（含「不得再用 mtime 比较挑最新」）。
 *   B. 真链路：起 fnos 模式服务，造两份备份并把时间戳**故意拧反**
 *      （旧内容 + 未来 mtime / 新内容 + 很久以前的 mtime），断言
 *      列表顺序、体积、行数、以及 restore-latest 实际恢复的是哪一份 —— 全部落在响应体上。
 *   C. 损坏备份兜底：缺 data.json 的那份必须被选中并报「备份数据损坏：缺少 data.json」。
 *
 * 用法：node tools/verify/probe_backup_listing.js
 */
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ENV_ONLY = require('./_env');
const ROOT = ENV_ONLY.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(ENV_ONLY.VERIFY_DIR, 'tcp_shim.js');
const EXPORT_JS = path.join(NODE_DIR, 'routes/export.js');
const SETTINGS_VUE = path.join(ROOT, 'frontend/src/views/SettingsView.vue');
const EXPORT_TS = path.join(ROOT, 'frontend/src/api/export.ts');
const T = path.join(os.tmpdir(), 'pj-backup-listing');
const RESTORE_CODE = 'e2epass';

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// A. 静态契约
// ---------------------------------------------------------------------------
const MUST = [
  ['no-meta-helper', 'function _backupMeta(dirPath)', '快照元信息要独立成一个函数'],
  ['no-sort-key', 'function _backupSortKey(meta)', '「最新」的判定必须只有一把尺子'],
  ['no-recursive-size', 'function _dirBytes(dir)', '体积要递归求和，不能 stat 目录本身'],
  ['no-exported-at', "if (typeof raw.exported_at === 'string'", '内容时间必须取 data.json 的 exported_at'],
  ['no-mtime-fallback', 'meta.snapshot_at = fs.statSync(dirPath).mtime.toISOString();', '损坏备份才允许退回 mtime'],
  ['no-is-dir-guard', 'if (!st.isDirectory()) return null;', 'backup_ 也可能是文件，列表要挡掉'],
];

function audit(src) {
  return MUST.filter(([, needle]) => !src.includes(needle)).map(([code]) => code);
}

function staticChecks() {
  const src = fs.readFileSync(EXPORT_JS, 'utf8');
  const vue = fs.readFileSync(SETTINGS_VUE, 'utf8');
  const ts = fs.readFileSync(EXPORT_TS, 'utf8');
  console.log('— A. 静态契约 —');
  const codes = audit(src);
  check('合规源码静态审计无红', codes.length === 0, codes.join(','));

  // 列表必须用真实体积（旧的 `size: stat.size` 是 4096 的来源）
  check('备份列表 size 用递归求和的结果', /size: meta\.size,/.test(src));
  check('备份列表不再用目录 stat 的 size', !/size: stat\.size,/.test(src));
  // 列表与 restore-latest 同一把尺子
  check('列表按 _backupSortKey 倒序', /_backupSortKey\(b\) - _backupSortKey\(a\)/.test(src));
  check('restore-latest 也按 _backupSortKey 挑最新', /const key = _backupSortKey\(_backupMeta\(candidate\)\);/.test(src));
  // 反面：原来那行「比较 mtime 挑最新」必须消失
  check('restore-latest 不再用 mtime 比较挑最新',
    !/fs\.statSync\(candidate\)\.mtime > fs\.statSync\(latestBackup\)\.mtime/.test(src));
  // 恢复成功消息要说清「恢复的是哪一份、什么时候的」
  check('恢复成功消息带快照时间', /快照时间 \$\{String\(snapshotAt\)/.test(src));
  check('旧快照（≥7 天）在消息里显式提示', /snapshotAgeDays >= 7/.test(src));

  // 前端：确认面板要摆出目标备份，而不是再问一句「确定吗」
  check('前端有页面内恢复确认面板', /v-if="confirmRestore"/.test(vue));
  check('确认面板显示备份名/快照时间/行数/体积',
    /latestBackup\?\.name/.test(vue) && /fmtBackupTime\(latestBackup\?\.snapshot_at\)/.test(vue));
  check('旧快照（≥7 天）在页面上有显式提示', /latestBackupIsOld/.test(vue) && /latestBackupAgeDays/.test(vue));
  check('不再用原生 confirm() 做恢复确认', !/confirm\('确定要从最新备份数据恢复吗/.test(vue));
  check('api 层有 backups()', /backups: \(\) => client\.get\('/.test(ts));

  for (const [code, needle, why] of MUST) {
    const broken = src.replace(needle, '');
    check(`[自检] 反例「${why}」注入锚点命中`, broken !== src);
    check(`[反例] ${why} ⇒ ${code}`, broken !== src && audit(broken).includes(code), audit(broken).join(','));
  }
}

// ---------------------------------------------------------------------------
// B/C. 真链路
// ---------------------------------------------------------------------------
function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function req(port, urlPath, headers = {}, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (body) h['Content-Type'] = 'application/json';
    const r = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) { /* 非 JSON */ }
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

const H = { 'X-Trim-Userid': '1001', 'X-Trim-Username': 'tester', 'X-Trim-Isadmin': 'true' };

/** 把一份真备份的 data.json.exported_at 改掉，模拟「内容旧 / 内容新」 */
function setExportedAt(dir, iso) {
  const f = path.join(dir, 'data.json');
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  raw.exported_at = iso;
  fs.writeFileSync(f, JSON.stringify(raw));
}

function rowsOf(dir) {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  return Object.values(raw.tables || {}).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
}

async function run() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(path.join(T, 'authorized'), { recursive: true });
  fs.mkdirSync(path.join(T, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(T, 'backups'), { recursive: true });
  const PORT = await freePort();
  const env = {
    ...process.env,
    APP_MODE: 'fnos',
    FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
    PJ_TCP_PORT: String(PORT),
    STORAGE_DIR: T,
    DATABASE_PATH: path.join(T, 'pj.db'),
    PHOTOS_DIR: path.join(T, 'photos'),
    MEDIA_DIR: path.join(T, 'media'),
    BACKUPS_DIR: path.join(T, 'backups'),
    DATA_DIR: T,
    LOG_DIR: path.join(T, 'logs'),
    LOG_LEVEL: 'WARN',
    STATIC_DIR: path.join(ROOT, 'app/ui'),
    TRIM_DATA_ACCESSIBLE_PATHS: path.join(T, 'authorized'),
    TRIM_APPVER: '0.0.38',
  };
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try { ready = (await req(PORT, '/api/health', H)).status === 200; } catch (_) { /* wait */ }
      if (!ready) await sleep(250);
    }
    if (!ready) { check('服务已启动', false); return; }
    check('服务已启动', true);

    // 设恢复码（restore-latest 的闸门）
    const sc = await req(PORT, '/api/v1/restore-code', H, 'POST', { code: RESTORE_CODE });
    check('设置恢复码成功', sc.json && sc.json.code === 0, String(sc.text).slice(0, 120));

    // 先造一份**真**备份，保证 data.json/表结构是真货
    const bk = await req(PORT, '/api/v1/backup', H, 'POST', {});
    check('POST /backup 成功', bk.json && bk.json.code === 0, String(bk.text).slice(0, 160));
    const base = path.join(T, 'backups');
    const made = fs.readdirSync(base).filter(n => n.startsWith('backup_'));
    check('落盘得到 1 份备份', made.length === 1, JSON.stringify(made));

    // 拧时间戳：OLD = 内容 2026-01-01 + 目录 mtime 2035（模拟「旧备份 cp 进来」）
    //            NEW = 内容 2026-12-05 + 目录 mtime 2020（模拟「真最新的那份」）
    const src = path.join(base, made[0]);
    const OLD = path.join(base, 'backup_OLD');
    const NEW = path.join(base, 'backup_NEW');
    fs.renameSync(src, NEW);
    fs.cpSync(NEW, OLD, { recursive: true });
    setExportedAt(OLD, '2026-01-01T00:00:00.000Z');
    setExportedAt(NEW, '2026-12-05T00:00:00.000Z');
    const future = new Date('2035-01-01T00:00:00Z');
    fs.utimesSync(OLD, future, future);
    const longAgo = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(NEW, longAgo, longAgo);
    // OLD 里塞 400KB 假文件：体积必须真的反映出来（旧实现会返回目录项 4096）
    const bigDir = path.join(OLD, 'files', 'album');
    fs.mkdirSync(bigDir, { recursive: true });
    fs.writeFileSync(path.join(bigDir, 'dummy.bin'), Buffer.alloc(400 * 1024, 7));

    console.log('— B. 备份列表与「最新一份」 —');
    const list = await req(PORT, '/api/v1/export/backups', H);
    check('GET /export/backups 200 + code 0', list.json && list.json.code === 0, String(list.text).slice(0, 120));
    const items = (list.json && list.json.data) || [];
    check('列表返回 2 份', items.length === 2, String(items.length));
    check('每项都带 size/rows/files/snapshot_at/data_ok',
      items.every(i => ['size', 'rows', 'files', 'snapshot_at', 'data_ok'].every(k => k in i)),
      JSON.stringify(items.map(i => Object.keys(i))));
    const oldItem = items.find(i => i.name === 'backup_OLD');
    const newItem = items.find(i => i.name === 'backup_NEW');
    check('OLD 的体积是真占用（≥400KB，不是 4096）',
      !!oldItem && oldItem.size >= 400 * 1024, String(oldItem && oldItem.size));
    check('NEW 的体积远小于 OLD（体积不再全员 4KB）',
      !!newItem && newItem.size < oldItem.size, `${newItem && newItem.size} vs ${oldItem && oldItem.size}`);
    check('OLD 的快照时间是内容时间（2026-01-01），不是被 cp 出来的「现在」',
      !!oldItem && String(oldItem.snapshot_at).startsWith('2026-01-01'), String(oldItem && oldItem.snapshot_at));
    check('NEW 的快照时间是 2026-12-05（哪怕目录 mtime 被改到 2020）',
      !!newItem && String(newItem.snapshot_at).startsWith('2026-12-05'), String(newItem && newItem.snapshot_at));
    check('行数可读且等于 data.json 实际行数',
      !!oldItem && oldItem.rows === rowsOf(OLD) && oldItem.rows === newItem.rows,
      `${oldItem && oldItem.rows} vs ${rowsOf(OLD)}`);
    check('列表按内容时间倒序：NEW 在第一位',
      items[0] && items[0].name === 'backup_NEW', items.map(i => i.name).join(','));

    // restore-latest 必须恢复 NEW（按 mtime 的旧实现会恢复 OLD）
    const rl = await req(PORT, '/api/v1/restore-latest', H, 'POST', { restore_code: RESTORE_CODE });
    check('对码恢复 200 + code 0', rl.json && rl.json.code === 0, String(rl.text).slice(0, 160));
    const rd = (rl.json && rl.json.data) || {};
    check('实际恢复的是内容更新的那份（NEW），不是「mtime 更新」的 OLD',
      rd.backup_name === 'backup_NEW', String(rd.backup_name));
    check('恢复响应带快照时间与距今天数',
      typeof rd.snapshot_at === 'string' && typeof rd.snapshot_age_days === 'number',
      JSON.stringify({ at: rd.snapshot_at, age: rd.snapshot_age_days }));
    check('恢复成功消息说清「来自哪一份 + 快照时间」',
      /backup_NEW/.test(String(rl.json && rl.json.message)) && /快照时间/.test(String(rl.json && rl.json.message)),
      String(rl.json && rl.json.message).slice(0, 160));

    // 错码仍然 403（不能被这次改动松掉）
    const bad = await req(PORT, '/api/v1/restore-latest', H, 'POST', { restore_code: 'wrong-code' });
    check('错码仍 403', bad.status === 403, String(bad.status));

    console.log('— C. 损坏备份兜底 —');
    const BROKEN = path.join(base, 'backup_BROKEN');
    fs.mkdirSync(path.join(BROKEN, 'files'), { recursive: true });
    const now = new Date();
    fs.utimesSync(BROKEN, now, now); // 最新 mtime，但内容不可读
    const list2 = await req(PORT, '/api/v1/export/backups', H);
    const bi = ((list2.json && list2.json.data) || []).find(i => i.name === 'backup_BROKEN');
    check('损坏备份仍出现在列表里（不被静默藏起来）', !!bi);
    check('损坏备份 data_ok=false / rows=null / 时间退回 mtime',
      !!bi && bi.data_ok === false && bi.rows === null && !!bi.snapshot_at,
      JSON.stringify(bi));
    const rl2 = await req(PORT, '/api/v1/restore-latest', H, 'POST', { restore_code: RESTORE_CODE });
    check('损坏备份被选中并明确报「缺少 data.json」',
      !!rl2.json && rl2.json.code === 1001 && /备份数据损坏/.test(String(rl2.json.message)),
      String(rl2.json && rl2.json.message).slice(0, 120));

    check('全流程后进程仍存活', (await req(PORT, '/api/health', H)).status === 200);
  } finally {
    child.kill();
    await sleep(300);
    try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
  }
}

(async () => {
  staticChecks();
  await run();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
