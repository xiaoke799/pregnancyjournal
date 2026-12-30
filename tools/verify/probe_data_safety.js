/**
 * 数据安全加固护栏（2026-12-05）
 *
 * 【守四件事】
 *   A. 落盘必须 fsync：`writeFile` 只进内核缓存，断电会丢已报成功的写入。
 *   B. 每日自动备份：从来没手动备份过的用户，库损坏时也要有回退点；
 *      且必须**幂等**（一天一份）、只留 7 份、不碰用户手动 `backup_*`。
 *   C. 损坏自检必须认自动备份：`_newestDbBackup` 只认 `backup_` 时，自动备份等于白做。
 *   D. 单实例锁：锁必须在 `initDb()` **之前**拿到 —— initDb 末尾的 saveDb()
 *      会用旧快照覆盖另一个实例尚未落盘的新数据。用**真双进程**验证，不做静态断言糊弄。
 *
 * 用法：node tools/verify/probe_data_safety.js（退出码 0 全过 / 1 失败）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const http = require('http');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(__dirname, 'tcp_shim.js');

let pass = 0;
let fail = 0;
const ok = (n, e) => { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); };
const ng = (n, e) => { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); };
const assert = (c, n, e) => { c ? ok(n, e) : ng(n, e); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (s) => s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

function bootEnv(tmp, port, socket) {
  return {
    ...process.env,
    APP_MODE: 'dev',
    STORAGE_DIR: tmp,
    DATA_DIR: tmp,
    DATABASE_PATH: path.join(tmp, 'pj.db'),
    PHOTOS_DIR: path.join(tmp, 'photos'),
    MEDIA_DIR: path.join(tmp, 'media'),
    BACKUPS_DIR: path.join(tmp, 'backups'),
    THUMBNAILS_DIR: path.join(tmp, 'thumbnails'),
    LOG_DIR: path.join(tmp, 'logs'),
    STATIC_DIR: path.join(ROOT, 'app/ui'),
    FNOS_SOCKET_PATH: socket || path.join(tmp, 'a.sock'),
    PJ_TCP_PORT: String(port),
  };
}

function getJson(port, p) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: p, timeout: 2000 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    });
    r.on('error', () => resolve(null));
    r.on('timeout', () => { r.destroy(); resolve(null); });
  });
}

function postJson(port, p, body) {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const r = http.request({
      host: '127.0.0.1', port, path: p, method: 'POST', timeout: 4000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    });
    r.on('error', () => resolve(null));
    r.on('timeout', () => { r.destroy(); resolve(null); });
    r.write(data);
    r.end();
  });
}

function getHealth(port, headers) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1000, headers }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    });
    r.on('error', () => resolve(null));
    r.on('timeout', () => { r.destroy(); resolve(null); });
  });
}

(async () => {
  const dbSrc = fs.readFileSync(path.join(SERVER_DIR, 'db.js'), 'utf8');
  const code = strip(dbSrc);

  console.log('A. 落盘 fsync（断电不丢已报成功的写入）');
  const syncBody = (code.match(/function saveDb\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  const asyncBody = (code.match(/async function saveDbAsync\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/_fsyncPathSync\(tmpPath\)/.test(syncBody), '同步落盘：写 tmp 后 fsync 再 rename');
  assert(/_fsyncDirSync\(/.test(syncBody), '同步落盘：rename 后 fsync 目录');
  assert(/fh\.sync\(\)/.test(asyncBody), '异步落盘：writeFile 后 fh.sync()');
  assert(/_fsyncDirSync\(/.test(asyncBody), '异步落盘：rename 后 fsync 目录');

  console.log('B. 每日自动备份（真跑 initDb）');
  const t1 = path.join(os.tmpdir(), `pj_safety_${Date.now()}`);
  fs.mkdirSync(t1, { recursive: true });
  for (const k of Object.keys(require.cache)) {
    if (k.includes('pregnancy-journal') || k.includes(ROOT.replace(/\\/g, '/'))) delete require.cache[k];
  }
  Object.assign(process.env, bootEnv(t1, 19661));
  const db = require(path.join(SERVER_DIR, 'db.js'));
  await db.initDb();
  const bkDir = path.join(t1, 'backups');
  const autos = () => (fs.existsSync(bkDir) ? fs.readdirSync(bkDir).filter((n) => /^auto-\d{4}-\d{2}-\d{2}\.db$/.test(n)) : []);
  assert(autos().length === 1, '启动后生成当天 auto-YYYY-MM-DD.db', JSON.stringify(autos()));
  const before = autos().length;
  db.runAutoBackup();
  assert(autos().length === before, '同一天重复调用不新增（幂等）');

  // 保留策略：造 9 份旧 auto，再跑一次（先删当天文件让它真备份），必须只剩 7
  const today = autos()[0];
  for (let i = 1; i <= 9; i++) {
    const d = new Date(2020, 0, i);
    const n = `auto-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.db`;
    fs.writeFileSync(path.join(bkDir, n), 'old');
  }
  fs.writeFileSync(path.join(bkDir, 'backup_user.db'), 'user'); // 用户手动备份，必须保住
  fs.unlinkSync(path.join(bkDir, today));
  db.runAutoBackup();
  assert(autos().length === 7, '自动备份只保留最近 7 份', `(${autos().length})`);
  assert(fs.existsSync(path.join(bkDir, 'backup_user.db')), '不碰用户手动 backup_*');

  console.log('C0. 备份必须可验证（防止「备份成功但文件是坏的」）');
  const exportSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
  const backupSeg = exportSrc.slice(exportSrc.indexOf("'/export/backup-db'"), exportSrc.indexOf("'/export/restore-db'"));
  const restoreSeg = exportSrc.slice(exportSrc.indexOf("'/export/restore-db'"), exportSrc.indexOf("'/export/backups'"));
  assert(/probeDbFile/.test(backupSeg), '备份后调用 probeDbFile 自检（坏文件删除并报错）');
  assert(/probeDbFile/.test(restoreSeg), '恢复前调用 probeDbFile 预检（坏备份不覆盖当前库）');
  assert(restoreSeg.indexOf('probeDbFile') < restoreSeg.indexOf('copyFileSync(resolvedBackup, dbPath)'),
    '恢复预检发生在覆盖当前库之前');

  console.log('C1. 最新备份坏了要能继续找更早的（真跑 initDb）');
  {
    const t = path.join(os.tmpdir(), `pj_backup_fallback_${Date.now()}`);
    fs.mkdirSync(path.join(t, 'backups'), { recursive: true });
    // 先用当前 schema 造一个完整、可用的库，作为「较早的好备份」
    for (const k of Object.keys(require.cache)) {
      if (k.includes('pregnancy-journal') || k.includes(ROOT.replace(/\\/g, '/'))) delete require.cache[k];
    }
    Object.assign(process.env, bootEnv(t, 19681));
    const dbm = require(path.join(SERVER_DIR, 'db.js'));
    await dbm.initDb();
    dbm.getDb().run('PRAGMA foreign_keys = OFF');
    dbm.getDb().run("INSERT OR REPLACE INTO daily_record (id, pregnancy_id, record_date) VALUES ('keepme','p1','2026-01-02')");
    dbm.getDb().run('PRAGMA foreign_keys = ON');
    dbm.saveDb();
    const goodBytes = fs.readFileSync(path.join(t, 'pj.db'));
    // 清掉 initDb 顺手生成的当天自动备份：否则它是最新且可用，会抢先被选中，
    // 测不到「跳过坏备份」这条（测试夹具必须是干净的两候选）。
    for (const n of fs.readdirSync(path.join(t, 'backups'))) {
      try { fs.unlinkSync(path.join(t, 'backups', n)); } catch (_) {}
    }
    const goodBak = path.join(t, 'backups', 'auto-2020-01-01.db');
    fs.writeFileSync(goodBak, goodBytes);
    const badBak = path.join(t, 'backups', 'auto-2020-01-02.db');
    fs.writeFileSync(badBak, Buffer.from('not a sqlite file, padded to look non-empty............'));
    // 让坏备份的 mtime 更新（它才是「最新」的那份）
    const old = new Date(2020, 0, 1); const newer = new Date(2020, 0, 2);
    fs.utimesSync(goodBak, old, old); fs.utimesSync(badBak, newer, newer);
    // 主库写成垃圾，触发启动自检回退
    fs.writeFileSync(path.join(t, 'pj.db'), Buffer.from('corrupted database image............'));

    for (const k of Object.keys(require.cache)) {
      if (k.includes('pregnancy-journal') || k.includes(ROOT.replace(/\\/g, '/'))) delete require.cache[k];
    }
    const db2 = require(path.join(SERVER_DIR, 'db.js'));
    await db2.initDb();
    const h2 = db2.getDbHealth();
    assert(h2.recovered_from === goodBak, '最新备份损坏时跳过，回退到更早的可用备份',
      `(recovered_from=${h2.recovered_from ? path.basename(h2.recovered_from) : 'null'})`);
    const row = db2.queryOne("SELECT record_date FROM daily_record WHERE id='keepme'");
    assert(row && row.record_date === '2026-01-02', '回退后的数据里业务行还在');
    db2.saveDb();
    try { fs.rmSync(t, { recursive: true, force: true }); } catch (_) {}
  }

  console.log('C. 损坏自检认自动备份');
  const newest = (code.match(/function _newestDbBackup\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/auto-/.test(newest) && /pre-upgrade-/.test(newest), '_newestDbBackup 认 auto-* 与 pre-upgrade-*');

  console.log('F. 落盘失败退避 + 恢复防并发');
  assert(/Math\.min\(30000, 5000 \* Math\.pow\(2/.test(code), '落盘失败走指数退避（不是 5ms 死循环）');
  assert(/_saveFailStreak/.test(code), '维护连续失败计数（成功时清零）');
  // 反例：把退避改回固定 5ms，断言必须红
  const flushBody = (code.match(/function _flushOnce\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  const noBackoff = flushBody.replace(/const delay = _lastSaveError[\s\S]*?;\s*\n/, 'const delay = 5;\n');
  assert(!/Math\.min\(30000, 5000 \* Math\.pow\(2/.test(noBackoff), '反例：改回固定 5ms 后断言确实变红');

  const restoreGate = /let _restoringDb = false;/.test(exportSrc) && /if \(_restoringDb\)/.test(exportSrc);
  assert(restoreGate, '恢复接口有并发闸门（第二个请求直接拒绝）');
  assert(/finally\s*\{\s*_restoringDb = false;/.test(exportSrc), '闸门在 finally 里释放（异常也要放）');
  assert(/pre_restore_/.test(exportSrc) && /olds\.length - 5/.test(exportSrc), '回滚副本只保留最近 5 份');

  console.log('E. 权限收紧与残留清理');
  assert(/chmodSync\(config\.DATABASE_PATH, 0o600\)/.test(syncBody), '同步落盘后把库文件权限收紧到 600');
  assert(/chmodSync\(dest, 0o600\)/.test(code), '自动备份文件权限收紧到 600');
  assert(/已清理残留临时文件/.test(code) && /\.tmp-async/.test(code),
    '启动时清理 .tmp / .tmp-async 残留（只认这两个精确后缀）');
  // 日志里有健康摘要与文件路径：文件 600、目录 700，不给同机其他用户读
  const logSrc = fs.readFileSync(path.join(SERVER_DIR, 'logger.js'), 'utf8');
  assert(/chmodSync\(_logDir, 0o700\)/.test(logSrc), '日志目录权限 700');
  assert(/chmodSync\(filePath, 0o600\)/.test(logSrc), '日志文件追加后权限 600');

  console.log('D. 单实例锁（真双进程）');
  const srvSrc = fs.readFileSync(path.join(SERVER_DIR, 'server.js'), 'utf8');
  const sCode = strip(srvSrc);
  const iLock = sCode.indexOf('acquireInstanceLock()');
  const iInit = sCode.indexOf('await initDb()');
  assert(iLock >= 0 && iInit > iLock, '锁在 initDb() 之前获取（顺序断言）');
  const iLockCall = sCode.indexOf('const lock = acquireInstanceLock()');
  assert(iLockCall >= 0 && iLockCall < iInit, 'start() 内先拿锁再初始化数据库');

  const t2 = path.join(os.tmpdir(), `pj_lock_${Date.now()}`);
  fs.mkdirSync(t2, { recursive: true });
  const port1 = 19671;
  const p1 = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: bootEnv(t2, port1), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let h = null;
  for (let i = 0; i < 40; i++) { h = await getHealth(port1); if (h && h.status === 'ok') break; await sleep(500); }
  assert(!!h, '第一个实例启动并健康');
  assert(h && h.db && h.db.schema_version === h.db.schema_version_expected,
    'health 暴露 schema_version 且与期望一致', h && h.db ? `(${h.db.schema_version}/${h.db.schema_version_expected})` : '');

  const p2Log = [];
  const p2 = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: bootEnv(t2, 19672, path.join(t2, 'b.sock')), stdio: ['ignore', 'pipe', 'pipe'],
  });
  p2.stdout.on('data', (d) => p2Log.push(String(d)));
  p2.stderr.on('data', (d) => p2Log.push(String(d)));
  const code2 = await new Promise((resolve) => {
    const timer = setTimeout(() => { try { p2.kill('SIGKILL'); } catch (_) {} resolve(-1); }, 15000);
    p2.on('close', (c) => { clearTimeout(timer); resolve(c === null ? -1 : c); });
  });
  assert(code2 !== 0, `第二个实例被拒绝启动（exit=${code2}）`);
  assert(p2Log.join('').includes('已有实例在运行'), '错误信息说明「已有实例在运行」');

  // 崩溃残留锁必须能接管：SIGKILL 第一个实例，再起一个新的，应成功
  try { p1.kill('SIGKILL'); } catch (_) {}
  await sleep(800);
  const p3 = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: bootEnv(t2, 19673, path.join(t2, 'c.sock')), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let h3 = null;
  for (let i = 0; i < 30; i++) { h3 = await getHealth(19673); if (h3 && h3.status === 'ok') break; await sleep(500); }
  assert(!!h3, '崩溃残留的陈旧锁能被接管（新实例正常启动）');
  try { p3.kill('SIGKILL'); } catch (_) {}

  // 跨重启残留锁（mtime 早于本次开机）且 pid 被无关活进程占用：必须按陈旧锁接管。
  // 旧实现只读 Linux /proc/stat，Windows/macOS 下这条判据永远失效 ⇒ 重启后服务起不来且界面只报异常。
  const tBoot = path.join(os.tmpdir(), `pj_lock_boot_${Date.now()}`);
  fs.mkdirSync(tBoot, { recursive: true });
  const oldLock = path.join(tBoot, '.instance.lock');
  fs.writeFileSync(oldLock, String(process.pid)); // 父进程活着，正好占用这个 pid
  const oldTime = new Date('2000-01-01T00:00:00Z');
  fs.utimesSync(oldLock, oldTime, oldTime);
  const pBoot = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: bootEnv(tBoot, 19674), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let hBoot = null;
  for (let i = 0; i < 30; i++) { hBoot = await getHealth(19674); if (hBoot && hBoot.status === 'ok') break; await sleep(500); }
  assert(!!hBoot, '跨重启残留锁（mtime 早于开机 + pid 被活进程占用）能被识别并接管（非 Linux 也能判）');
  try { pBoot.kill('SIGKILL'); } catch (_) {}
  try { fs.rmSync(tBoot, { recursive: true, force: true }); } catch (_) {}

  console.log('H. 磁盘预检 + 自动备份自校验');
  assert(/_checkDiskSpace\(\)/.test(syncBody) && /_checkDiskSpace\(\)/.test(asyncBody),
    '同步/异步落盘前都做剩余空间预检');
  const healthSrc = (code.match(/function getDbHealth\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/disk_low/.test(healthSrc) && /disk_free_mb/.test(healthSrc), 'health 暴露 disk_low / disk_free_mb');
  const autoSeg = (code.match(/function runAutoBackup\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/_probeDbFile/.test(autoSeg), '自动备份复制后也 probe 校验（半截快照删除）');
  const noProbe = autoSeg.replace(/const bakErr = _probeDbFile[\s\S]*?return false;\s*\n/, '');
  assert(!/_probeDbFile/.test(noProbe), '反例：摘掉备份校验后断言确实变红');

  console.log('G. health 分级（未认证不许看库详情/pid/路径）+ 媒体文件权限');
  assert(/const authed = config\.APP_MODE !== 'fnos'/.test(sCode) &&
    /getGatewayUser\(req\)\.authenticated/.test(sCode), 'health 按网关认证状态分级');
  assert(/if \(authed\) \{[\s\S]{0,240}body\.db = dbHealth/.test(sCode), 'db 详情只在已认证分支里赋值');
  // 上传临时目录：必须是独立的 .upload-tmp（启动可清），不能混用历史 uploads/（可能存用户数据）
  // ⚠️ 日记插图原先用 multer.diskStorage 直接写最终目录（PHOTOS_DIR/diary）：
  //    上传中断会留下半截隐私图片，且它不在 .upload-tmp 里 ⇒ 启动清理永远扫不到，
  //    权限也要等请求走完才 chmod 600。CS-25 #8 要求「所有上传先落 .upload-tmp」，
  //    所以三个上传路由必须一起盯 —— 少盯一个就会出现第二个平行实现。
  for (const f of ['routes/photo.js', 'routes/checkup.js', 'routes/daily-record.js']) {
    const src = fs.readFileSync(path.join(SERVER_DIR, f), 'utf8');
    assert(/path\.join\(config\.DATA_DIR, '\.upload-tmp'\)/.test(src), `${f} 用独立 .upload-tmp`);
    assert(!/'uploads'/.test(src), `${f} 不再把 multer 临时文件写进历史 uploads/`);
    assert(/chmodSync\(UPLOAD_TMP_DIR, 0o700\)/.test(src), `${f} 临时目录权限 700`);
  }
  {
    // ⚠️ 不能用注释里的文字定位（`code` 已剥注释）。用代码里实际的路径字符串，
    // 再检查它附近确实有 unlinkSync —— 保证「清」这个动作真的存在。
    const iUp = code.indexOf("'.upload-tmp'");
    const around = iUp >= 0 ? code.slice(iUp, iUp + 500) : '';
    assert(iUp >= 0 && /unlinkSync/.test(around), '启动时清理 .upload-tmp 残留');
    assert(iUp >= 0 && !/'uploads'/.test(around), '清理逻辑绝不碰历史 uploads/（可能存用户数据）');
  }

  // 媒体文件：上传/转码/缩略图落盘后都要 600
  for (const [f, label] of [
    ['routes/photo.js', '相册原图'],
    ['routes/checkup.js', '产检照片/报告'],
    ['routes/daily-record.js', '日记插图'],
    ['services/heic.js', 'HEIC 转码产物'],
    ['services/image-thumb.js', '缩略图'],
  ]) {
    const src = fs.readFileSync(path.join(SERVER_DIR, f), 'utf8');
    assert(/chmodSync\([^,]+,\s*0o600\)/.test(src), `${label}权限收紧（600）`);
  }

  // 动态：fnos 模式起一个实例，匿名只能看 status/version/uptime
  const t3 = path.join(os.tmpdir(), `pj_health_${Date.now()}`);
  fs.mkdirSync(t3, { recursive: true });
  const port3 = 19691;
  const env3 = bootEnv(t3, port3);
  env3.APP_MODE = 'fnos';
  const p4 = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: env3, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let hAnon = null;
  for (let i = 0; i < 30; i++) { hAnon = await getHealth(port3); if (hAnon && hAnon.status) break; await sleep(500); }
  assert(!!hAnon, 'fnos 模式实例启动');
  assert(hAnon && !('db' in hAnon) && !('pid' in hAnon), '匿名 health 不含 db / pid',
    JSON.stringify(Object.keys(hAnon || {})));
  const hAuth = await getHealth(port3, { 'X-Trim-Userid': 'u1', 'X-Trim-Username': 'tester' });
  assert(hAuth && !!hAuth.db && !!hAuth.pid, '已认证 health 返回完整详情（db / pid）');
  try { p4.kill('SIGKILL'); } catch (_) {}

  console.log('I. 导入原子性（坏行必须整体回滚，含同批次已写入的行）');
  const t5 = path.join(os.tmpdir(), `pj_import_${Date.now()}`);
  fs.mkdirSync(t5, { recursive: true });
  const port5 = 19695;
  const p5 = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: bootEnv(t5, port5), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let h5 = null;
  for (let i = 0; i < 40; i++) { h5 = await getHealth(port5); if (h5 && h5.status === 'ok') break; await sleep(500); }
  assert(!!h5, '导入测试实例启动');
  // 2026-12-07 起整库导入要恢复码：全新实例先设一个，再用它跑下面的批次
  const codeSet = await postJson(port5, '/api/v1/restore-code', { code: 'e2epass' });
  assert(codeSet && codeSet.code === 0, '测试用恢复码已设置', codeSet ? JSON.stringify(codeSet.message) : '');
  // 必须先有 pregnancy 父行（daily_record.pregnancy_id 有外键），否则正常批次也会失败
  const okBatch = await postJson(port5, '/api/v1/export/import-json', {
    restore_code: 'e2epass',
    version: '1.0.0',
    tables: {
      pregnancy: [{ id: 'p1', last_period_date: '2025-06-01', due_date: '2026-03-01' }],
      daily_record: [{ id: 'keep1', pregnancy_id: 'p1', record_date: '2026-01-01' }],
    },
  });
  assert(okBatch && okBatch.code === 0, '正常批次导入成功',
    okBatch ? `(code=${okBatch.code})` : '');
  // 同一批次里：第一行合法、第二行缺 pregnancy_id（NOT NULL）⇒ 整批必须回滚
  const badBatch = await postJson(port5, '/api/v1/export/import-json', {
    restore_code: 'e2epass',
    version: '1.0.0',
    tables: {
      daily_record: [
        { id: 'new2', pregnancy_id: 'p1', record_date: '2026-02-02' },
        { id: 'bad2', record_date: '2026-02-03' },
      ],
    },
  });
  assert(badBatch && badBatch.code === 1001, '含坏行的批次被整体拒绝',
    badBatch ? `(code=${badBatch.code})` : '');
  const q1 = await getJson(port5, '/api/v1/daily-records/by-date/2026-02-02?pregnancy_id=p1');
  assert(!(q1 && q1.data && q1.data.id === 'new2'),
    '【关键】回滚后同批次的前一行也没留下（否则就是半导入）',
    q1 && q1.data ? JSON.stringify(q1.data.id) : 'null');
  const q2 = await getJson(port5, '/api/v1/daily-records/by-date/2026-01-01?pregnancy_id=p1');
  assert(!!(q2 && q2.data && q2.data.id === 'keep1'), '之前成功的批次不受影响（只回滚本次）');

  // `/export/full` 下载出来的是 {code, data:{tables}} 信封；导入侧必须也认这种形状，
  // 否则「导出 → 再导入」这条最自然的路径会报「无效的导入数据」。
  const wrapped = await postJson(port5, '/api/v1/export/import-json', {
    restore_code: 'e2epass',
    code: 0,
    data: {
      version: '1.0.0',
      tables: { daily_record: [{ id: 'wrapped1', pregnancy_id: 'p1', record_date: '2026-03-03' }] },
    },
    message: 'success',
  });
  assert(wrapped && wrapped.code === 0, '带信封的导出文件也能直接导入',
    wrapped ? `(code=${wrapped.code})` : '');
  const q3 = await getJson(port5, '/api/v1/daily-records/by-date/2026-03-03?pregnancy_id=p1');
  assert(!!(q3 && q3.data && q3.data.id === 'wrapped1'), '信封格式的数据确实写入');
  try { p5.kill('SIGKILL'); } catch (_) {}

  // -------------------------------------------------------------------------
  // J. 恢复码闸门（2026-12-07 新语义）
  //
  // 【守什么】闸门从「管理员身份」改成「恢复码」之后，恢复类接口**不再有 requireAdmin**
  //   兜底：一旦 `checkOrMessage()` 被删、被写成只判格式、或某条路由漏挂，
  //   结果是「任何家人都能一键覆盖全库」，而接口返回 200，看不出任何异常。
  //   所以这一节不读源码，只从外部真打：没设码 / 码不对 / 改码没带旧码，
  //   三种情况都必须 403，**而且库里的数据一行都不能变**。
  //   （只断言 403 不够：先删后写再回滚也能返回 403，必须看数据。）
  // -------------------------------------------------------------------------
  console.log('J. 恢复码闸门（没设码 / 码不对 ⇒ 403，且数据一行不动）');
  const t6 = path.join(os.tmpdir(), `pj_restore_gate_${Date.now()}`);
  fs.mkdirSync(t6, { recursive: true });
  const port6 = 19697;
  const p6 = spawn(process.execPath, ['-r', SHIM, path.join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR, env: bootEnv(t6, port6), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let h6 = null;
  for (let i = 0; i < 40; i++) { h6 = await getHealth(port6); if (h6 && h6.status === 'ok') break; await sleep(500); }
  assert(!!h6, '恢复码闸门测试实例启动');

  const gateBatch = (extra) => ({
    version: '1.0.0',
    tables: {
      pregnancy: [{ id: 'gp1', last_period_date: '2025-06-01', due_date: '2026-03-01' }],
      daily_record: [{ id: 'gate1', pregnancy_id: 'gp1', record_date: '2026-04-04' }],
    },
    ...extra,
  });
  const hasRow = async () => {
    const r = await getJson(port6, '/api/v1/daily-records/by-date/2026-04-04?pregnancy_id=gp1');
    return !!(r && r.data && r.data.id === 'gate1');
  };

  const st0 = await getJson(port6, '/api/v1/restore-code/status');
  assert(!!(st0 && st0.data && st0.data.has_code === false), '全新实例 status.has_code=false',
    st0 && st0.data ? JSON.stringify(st0.data) : '');

  const noCode = await postJson(port6, '/api/v1/export/import-json', gateBatch({}));
  assert(noCode && noCode.code === 403, '没设恢复码 ⇒ 导入被拒（fail-closed，不是放行）',
    noCode ? `(code=${noCode.code})` : '');
  assert(!(await hasRow()), '【关键】没设码被拒之后，库里没有被写入任何一行');

  const set1 = await postJson(port6, '/api/v1/restore-code', { code: 'gatepass' });
  assert(set1 && set1.code === 0, '设置测试恢复码成功', set1 ? JSON.stringify(set1.message) : '');
  const st1 = await getJson(port6, '/api/v1/restore-code/status');
  assert(!!(st1 && st1.data && st1.data.has_code === true), 'status.has_code 变成 true');

  const wrong = await postJson(port6, '/api/v1/export/import-json', gateBatch({ restore_code: 'wrongpass' }));
  assert(wrong && wrong.code === 403, '恢复码不对 ⇒ 403', wrong ? `(code=${wrong.code})` : '');
  assert(!(await hasRow()), '【关键】码不对时一行都没写进去（不是先写后回滚）');

  const right = await postJson(port6, '/api/v1/export/import-json', gateBatch({ restore_code: 'gatepass' }));
  assert(right && right.code === 0, '恢复码正确 ⇒ 导入成功', right ? `(code=${right.code})` : '');
  assert(await hasRow(), '码正确时数据确实写入');

  // 覆盖已有数据也必须过码：码不对时旧值不能被动过
  const overwrite = await postJson(port6, '/api/v1/export/import-json', {
    restore_code: 'wrongpass',
    version: '1.0.0',
    tables: { daily_record: [{ id: 'gate1', pregnancy_id: 'gp1', record_date: '2026-04-04', mood: '被改了' }] },
  });
  assert(overwrite && overwrite.code === 403, '码不对时不能覆盖已有数据');
  const keepRow = await getJson(port6, '/api/v1/daily-records/by-date/2026-04-04?pregnancy_id=gp1');
  assert(!!(keepRow && keepRow.data && keepRow.data.mood !== '被改了'), '【关键】码不对时已有记录原封不动');

  const noOld = await postJson(port6, '/api/v1/restore-code', { code: 'newpass' });
  assert(noOld && noOld.code === 403, '已设码时改码必须带旧码（不带 ⇒ 403，否则闸门白送）',
    noOld ? `(code=${noOld.code})` : '');
  const badOld = await postJson(port6, '/api/v1/restore-code', { code: 'newpass', old_code: 'not-it' });
  assert(badOld && badOld.code === 403, '改码时旧码不对 ⇒ 403');
  const rotated = await postJson(port6, '/api/v1/restore-code', { code: 'newpass', old_code: 'gatepass' });
  assert(rotated && rotated.code === 0, '带对旧码可以改码', rotated ? JSON.stringify(rotated.message) : '');
  const oldNow = await postJson(port6, '/api/v1/export/import-json', {
    restore_code: 'gatepass',
    version: '1.0.0',
    tables: { daily_record: [{ id: 'gate_old', pregnancy_id: 'gp1', record_date: '2026-04-05' }] },
  });
  assert(oldNow && oldNow.code === 403, '改码后旧码立即失效');
  const newNow = await postJson(port6, '/api/v1/export/import-json', {
    restore_code: 'newpass',
    version: '1.0.0',
    tables: { daily_record: [{ id: 'gate_new', pregnancy_id: 'gp1', record_date: '2026-04-06' }] },
  });
  assert(newNow && newNow.code === 0, '改码后新码可用', newNow ? `(code=${newNow.code})` : '');
  try { p6.kill('SIGKILL'); } catch (_) {}
  await Promise.race([new Promise((r) => p6.once('exit', r)), sleep(3000)]);

  // Windows 上子进程刚被 kill、句柄还没释放时 rmSync 会 EPERM/EBUSY（静默 catch 就会留垃圾目录，
  // 跑几轮后 %TEMP% 里堆上百个）—— 用 maxRetries 让 Node 自己重试。
  for (const d of [t1, t2, t3, t5, t6]) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (_) { /* 下次系统清理 */ }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
