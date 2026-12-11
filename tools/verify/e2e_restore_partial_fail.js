/**
 * 恢复失败可见性（P2-2）+ 备份 data.json 体积上限（P2-3）
 *
 * 跑法：node e2e_restore_partial_fail.js
 *
 * 【为什么要这两组】
 *   P2-2：恢复时单个文件复制失败只 `log.warn`，响应里只有成功数 ⇒ 用户看到
 *         「恢复完成: 155 条记录, 300 个文件」，不知道其中 1 张照片其实没落地，
 *         记录指向了一个不存在的文件。失败必须进响应体（`files_failed`）与文案。
 *   P2-3：`/export/import-dir`、`/restore`、`/restore-latest` 三个入口读 data.json
 *         一律 `readFileSync + JSON.parse`，**没有任何体积上限**；列表侧却有 8MB 门槛。
 *         放一个几百 MB 的 data.json 进备份目录，JSON.parse 会先吃掉数倍堆 ⇒ 进程 OOM，
 *         现场变成「点了恢复，应用没了」。现在先 stat 再解析，超限明确拒绝。
 *
 * 【断言怎么才有分辨力】
 *   · 故障注入是**真的让 copyFileSync 失败**：在目标路径先占一个同名目录
 *     （Windows 上复制文件到已存在的目录会 EPERM），而不是断言字符串里有没有 onFail。
 *   · 同一份备份再恢复一次、先把那个占位目录删掉 ⇒ 断言 `files_failed === 0`，
 *     否则「永远 ≥1」也会假绿。
 *   · 超大 data.json 用**合法 JSON**（带 65MB 的 pad 字段）：既超上限，又不会因为
 *     「坏 JSON」走到别的分支上蒙对。
 *   · 断言「拒绝之后数据没被清空」：证明拒绝发生在写库之前，而不是清完表才报错。
 *
 * 端口用 38492，避免与同类套件撞车（38473 / 38491）。
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const EXPORT_JS = path.join(NODE_DIR, 'routes/export.js');
const T = path.join(os.tmpdir(), 'pj-restore-partial-fail');
const PORT = Number(process.env.PJ_TCP_PORT || 38492);

const AUTH_DIR = path.join(T, 'authorized');
const PHOTOS_DIR = path.join(T, 'photos');

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(PHOTOS_DIR, { recursive: true });

const env = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR,
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: path.join(ROOT, 'app/ui'),
  TRIM_DATA_ACCESSIBLE_PATHS: AUTH_DIR,
};

function req(method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw: data.slice(0, 300) });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
const postJson = (p, obj) =>
  req('POST', p, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const results = [];
  const check = (name, pass, detail) => { results.push({ name, pass, detail: detail || '' }); };

  // ===== S 段：静态接线 =====
  console.log('\n########## S. 静态接线 ##########');
  const src = fs.readFileSync(EXPORT_JS, 'utf-8');
  const hits = (re) => (src.match(re) || []).length;

  check('S1 restoreBucketFiles 收得到失败回调', hits(/async function restoreBucketFiles\([^)]*onFail\)/g) === 1);
  check('S2 复制失败的 catch 里真的调了 onFail', hits(/if \(typeof onFail === 'function'\) onFail\(/g) === 1);
  check('S3 两个恢复入口都把失败数放进响应体', hits(/files_failed: fileFailures\.length/g) === 2,
    `命中 ${hits(/files_failed: fileFailures\.length/g)} 处（应 2）`);
  check('S4 两个入口的文案里都提到复制失败', hits(/个文件复制失败/g) === 2,
    `命中 ${hits(/个文件复制失败/g)} 处（应 2）`);
  // 3 个调用点 + 1 处函数定义（`function readBackupJson(dataFile)`）⇒ 4 处
  check('S5 三个读 data.json 的入口都走 readBackupJson', hits(/readBackupJson\(dataFile\)/g) === 4,
    `命中 ${hits(/readBackupJson\(dataFile\)/g)} 处（应 4 = 1 定义 + 3 调用）`);
  // 反向自检：直接 `JSON.parse(fs.readFileSync(dataFile…))` 只允许剩下 helper 里那一处；
  // 谁再在路由里绕过 helper 直接读，这里就会 >1。
  const RAW_READ = /JSON\.parse\(fs\.readFileSync\(dataFile, 'utf-8'\)\)/g;
  check('S6 直接读+直接 parse 只剩 helper 里那一处', hits(RAW_READ) === 1,
    `命中 ${hits(RAW_READ)} 处（应 1）`);
  check('S7 体积上限常量存在且是 64MB', /const RESTORE_JSON_MAX_BYTES = 64 \* 1024 \* 1024;/.test(src));

  // ===== 起服务 =====
  const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) { /* 已退出 */ } };
  process.on('exit', cleanup);

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try {
      const r = await req('GET', '/api/health');
      if (r.status === 200) { ready = true; break; }
    } catch (e) { /* 还没起来 */ }
  }
  if (!ready) {
    console.log('服务未就绪。server 输出末尾：\n' + srvLog.slice(-1500));
    cleanup();
    process.exit(2);
  }
  check('E1 服务就绪（/api/health 200）', true);

  const RESTORE_CODE = 'vfail1234';
  const arm = await postJson('/api/v1/restore-code', { code: RESTORE_CODE });
  if (!(arm.json && arm.json.code === 0)) {
    console.log('设置测试恢复码失败：', arm.raw);
    cleanup();
    process.exit(2);
  }

  // ===== 前置：孕期 + 一条会话 =====
  console.log('\n########## E. 真跑 ##########');
  const pg = await postJson('/api/v1/pregnancies', { last_period_date: '2025-04-10' });
  const PG_ID = (pg.json && pg.json.data && pg.json.data.id) || null;
  check('E2 孕期档案已建', !!PG_ID, PG_ID || JSON.stringify(pg.json));

  const s1 = await postJson('/api/v1/contractions/sessions', {
    pregnancy_id: PG_ID, session_date: '2026-01-15', start_time: '10:00:00',
  });
  check('E3 建一条宫缩会话', !!(s1.json && s1.json.code === 0), String(s1.json && s1.json.message));

  async function sessionCount() {
    const r = await req('GET', `/api/v1/contractions/sessions?pregnancy_id=${encodeURIComponent(PG_ID)}`);
    const rows = (r.json && r.json.data) || [];
    return Array.isArray(rows) ? rows.length : -1;
  }

  const bk = await postJson('/api/v1/backup', { dir: AUTH_DIR });
  const backupPath = (bk.json && bk.json.data && bk.json.data.dir) || '';
  check('E4 备份成功', !!(bk.json && bk.json.code === 0) && !!backupPath, backupPath || bk.raw);

  /** 复制一份备份、改 data.json 后返回新目录（mtime 顶到未来，保证被当作最新） */
  function craft(name, mutate) {
    const dst = path.join(AUTH_DIR, name);
    fs.rmSync(dst, { recursive: true, force: true });
    fs.cpSync(backupPath, dst, { recursive: true });
    const f = path.join(dst, 'data.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf-8'));
    mutate(j);
    fs.writeFileSync(f, JSON.stringify(j));
    const future = new Date(Date.now() + 120000);
    fs.utimesSync(dst, future, future);
    return dst;
  }

  // ===== P2-2：复制失败必须进响应体 =====
  // 备份里放一个文件，让它的落点被同名**目录**占住 ⇒ copyFileSync 必失败
  const dirFail = craft('backup_20990101-000010', (j) => {
    j._file_map = j._file_map || {};
    j._file_map.album = Object.assign({}, j._file_map.album, { '/vol1/old/fail.jpg': 'fail.jpg' });
  });
  fs.mkdirSync(path.join(dirFail, 'files', 'album'), { recursive: true });
  fs.writeFileSync(path.join(dirFail, 'files', 'album', 'fail.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

  const blocker = path.join(PHOTOS_DIR, 'fail.jpg');
  fs.mkdirSync(blocker, { recursive: true });   // 占位：目标路径是个目录

  const r5 = await postJson('/api/v1/restore', { dir: dirFail, restore_code: RESTORE_CODE });
  const d5 = (r5.json && r5.json.data) || {};
  console.log('[复制失败恢复] code=', r5.json && r5.json.code, 'failed=', d5.files_failed,
    'samples=', JSON.stringify(d5.files_failed_samples || []), 'msg=', r5.json && r5.json.message);
  check('E5 恢复仍算成功（数据已回来，只是文件缺失）', !!(r5.json && r5.json.code === 0), String(r5.json && r5.json.message));
  check('E6 响应体里带着失败数（复制前是只有成功数）', (d5.files_failed || 0) >= 1, `files_failed=${d5.files_failed}`);
  check('E7 失败清单点名到具体文件', Array.isArray(d5.files_failed_samples)
    && d5.files_failed_samples.some((x) => x && x.file === 'fail.jpg'),
    JSON.stringify(d5.files_failed_samples || []));
  check('E8 文案里明说了「文件复制失败」', /个文件复制失败/.test(String(r5.json && r5.json.message)),
    String(r5.json && r5.json.message));

  // 反向：把占位目录删掉，同一份备份再恢复一次 ⇒ 必须 0 失败（证明 E6 不是恒真）
  fs.rmSync(blocker, { recursive: true, force: true });
  const r9 = await postJson('/api/v1/restore', { dir: dirFail, restore_code: RESTORE_CODE });
  const d9 = (r9.json && r9.json.data) || {};
  console.log('[同一份备份、无占位] failed=', d9.files_failed, 'msg=', r9.json && r9.json.message);
  check('E9 [反向] 没有阻塞时失败数为 0', d9.files_failed === 0, `files_failed=${d9.files_failed}`);
  check('E9b [反向] 反向那次文案里不该出现失败提示', !/个文件复制失败/.test(String(r9.json && r9.json.message)),
    String(r9.json && r9.json.message));

  // ===== P2-3：超大 data.json 必须被拒绝，且不能动数据 =====
  const before = await sessionCount();
  const dirHuge = craft('backup_20990101-000011', () => { /* 先做成合法小 JSON */ });
  fs.writeFileSync(path.join(dirHuge, 'data.json'), JSON.stringify({
    exported_at: '2099-12-31T00:00:00.000Z',
    tables: { contraction_session: [] },
    _file_map: {},
    pad: 'x'.repeat(65 * 1024 * 1024),        // 65MB ⇒ 超过 64MB 上限
  }));
  const future2 = new Date(Date.now() + 300000);
  fs.utimesSync(dirHuge, future2, future2);

  const r10 = await postJson('/api/v1/restore', { dir: dirHuge, restore_code: RESTORE_CODE });
  console.log('[超大 data.json /restore] code=', r10.json && r10.json.code, 'msg=', r10.json && r10.json.message);
  check('E10 超大 data.json 被明确拒绝（不是 OOM/500）', !!(r10.json && r10.json.code === 1001),
    String(r10.json && r10.json.message));
  check('E11 拒绝文案说清是体积超限', /超过上限/.test(String(r10.json && r10.json.message)),
    String(r10.json && r10.json.message));
  const after = await sessionCount();
  check('E12 拒绝发生在写库之前（现有数据一条没少）', after === before && before >= 1,
    `before=${before} after=${after}`);

  const r13 = await postJson('/api/v1/restore-latest', { restore_code: RESTORE_CODE });
  console.log('[超大 data.json /restore-latest] code=', r13.json && r13.json.code, 'msg=', r13.json && r13.json.message);
  check('E13 /restore-latest 同口径拒绝', !!(r13.json && r13.json.code === 1001)
    && /超过上限/.test(String(r13.json && r13.json.message)), String(r13.json && r13.json.message));
  const after2 = await sessionCount();
  check('E14 一键恢复被拒后数据也没动', after2 === before, `before=${before} after=${after2}`);

  // ===== P2-5：恢复码不能被备份里那份覆盖 =====
  // 备份（E4）是在「旧码」下做的；现在把码改成新的，再恢复这份老备份：
  //   · 修复前：app_config 整表回滚 ⇒ 码退回旧码（输新码反而 403，输旧码能恢复）
  //   · 修复后：恢复码属于这台机器，新码继续有效，旧码不复活
  const chg = await postJson('/api/v1/restore-code', { code: 'vnew5678', old_code: RESTORE_CODE });
  check('E15 改码成功（前置）', !!(chg.json && chg.json.code === 0), String(chg.json && chg.json.message));

  const r15 = await postJson('/api/v1/restore', { dir: dirFail, restore_code: 'vnew5678' });
  check('E16 恢复之后「新码」仍然有效（不被备份里的旧哈希覆盖）',
    !!(r15.json && r15.json.code === 0), String(r15.json && r15.json.message));

  const r16 = await postJson('/api/v1/restore', { dir: dirFail, restore_code: RESTORE_CODE });
  console.log('[恢复后用旧码] status=', r16.status, 'code=', r16.json && r16.json.code);
  check('E17 恢复之后「备份里那份旧码」不复活', r16.status === 403,
    `status=${r16.status} code=${r16.json && r16.json.code}`);

  // ===== 汇总 =====
  console.log('\n================ 结果 ================');
  let allPass = true;
  for (const r of results) {
    if (!r.pass) allPass = false;
    console.log(`  ${r.pass ? '[OK]  ' : '[FAIL]'} ${r.name}  ${r.detail}`);
  }
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n总计 ${passed}/${results.length} 通过`);

  cleanup();
  process.exit(allPass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(3); });