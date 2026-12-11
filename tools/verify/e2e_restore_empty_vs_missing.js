/**
 * 端到端验证：恢复到「备份里这张表是空的」与「老备份根本没有这张表」必须是两件事
 *
 * 跑法：node e2e_restore_empty_vs_missing.js
 * 真起 server.js（经 tcp_shim 把 socket 监听转 TCP 环回）+ 真库 + 真 HTTP。
 *
 * 背景（2026-12-11 审计 P1-2）：
 *   两个恢复入口原先都只看 `rows.length`：空数组 ⇒ 跳过 DELETE，保持现有数据。
 *   注释写的理由是「旧版备份里缺的表 / 空表不应把现有数据清空」——但这两件事后果完全不同：
 *     ① 键在、值为空数组 ⇒ 备份当时这张表就是空的 ⇒ 恢复成备份状态就该把它清空；
 *     ② 键不在            ⇒ 老备份没导出这张表 ⇒ 才该跳过。
 *   混成一件之后后果是**不对称**的：有 pregnancy 外键的 13 张子表会被级联 DELETE 清空，
 *   没有外键的 7 张（checkup_report / checkup_photo / lab_result / contraction_session …）
 *   却原样留着 ⇒「恢复成功」之后既不是备份状态也不是恢复前状态，还会造出
 *   checkup_id 指向已不存在产检的悬空行（界面上看不到，检查单合集导出却会全带上）。
 *
 * 为什么用 contraction_session 做观测点：
 *   它有 pregnancy_id 列但**没有**外键约束，恢复时的级联删不到它 —— 正好是 P1-2 里
 *   「原样留着」的那一侧。用它才能把「该清的空表」和「不该动的缺表」分开验证。
 *
 * 覆盖点：
 *   S1/S2 静态接线：两个入口都用 hasOwnProperty 判断，旧的「按行数跳过」写法已不存在
 *   E1-E4 前置：服务就绪 / 建孕期 / 建会话 / 备份里确实有这条会话（否则下面的断言会假绿）
 *   E5-E6 空数组 ⇒ 恢复后会话必须为 0（修复前 = 1，这条是核心）
 *   E7-E9 缺键   ⇒ 恢复后会话必须保留 1（别为了修 E6 把「老备份缺表」也一起清掉）
 *   E10   非数组 ⇒ 恢复成功 + 保留现有数据（坏数据不许把表清空，也不许把请求打崩）
 *   E11   /restore-latest 同一口径：空数组备份 ⇒ 一键恢复后同样为 0
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const EXPORT_JS = path.join(NODE_DIR, 'routes/export.js');
const T = path.join(os.tmpdir(), 'pj-restore-empty-vs-missing');
const PORT = Number(process.env.PJ_TCP_PORT || 38491);

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const AUTH_DIR = path.join(T, 'authorized'); // 模拟「用户授权目录」（在 _backupSearchRoots 内）
fs.mkdirSync(AUTH_DIR, { recursive: true });

const env = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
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

  // ===== S 段：静态接线（不启服务，纯读源码）=====
  console.log('\n########## S. 静态接线 ##########');
  const src = fs.readFileSync(EXPORT_JS, 'utf-8');
  const countOwn = (s) => (s.match(/hasOwnProperty\.call\(importData\.tables/g) || []).length;
  const OLD_SKIP = /if \(rows\.length > 0\) db\.run\(`DELETE FROM \$\{table\}`\)/;

  // 反向自检：判据对「旧写法」必须能认出来，否则 S1/S2 全绿也只是因为探针瞎了。
  check('S0 判据自证：旧写法样本能被认出来',
    countOwn('if (rows.length > 0) db.run(`DELETE FROM ${table}`);') === 0 && OLD_SKIP.test('if (rows.length > 0) db.run(`DELETE FROM ${table}`);'));

  const ownCount = countOwn(src);
  check('S1 两个恢复入口都用 hasOwnProperty 判断表是否存在', ownCount >= 2, `命中 ${ownCount} 处（应 ≥2）`);
  check('S2 旧的「按行数跳过」写法已不存在', !OLD_SKIP.test(src),
    (src.match(OLD_SKIP) || [''])[0]);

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

  const RESTORE_CODE = 'vtest1234';
  const arm = await postJson('/api/v1/restore-code', { code: RESTORE_CODE });
  if (!(arm.json && arm.json.code === 0)) {
    console.log('设置测试恢复码失败：', arm.raw);
    cleanup();
    process.exit(2);
  }

  let PG_ID = null;
  async function ensurePregnancy() {
    if (PG_ID) return PG_ID;
    const r = await postJson('/api/v1/pregnancies', { last_period_date: '2025-04-10' });
    PG_ID = (r.json && r.json.data && r.json.data.id) || null;
    if (!PG_ID) throw new Error('创建孕期失败: ' + JSON.stringify(r.json));
    return PG_ID;
  }
  const newSession = () => postJson('/api/v1/contractions/sessions', {
    pregnancy_id: PG_ID, session_date: '2026-01-15', start_time: '10:00:00',
  });
  async function sessionCount() {
    const r = await req('GET', `/api/v1/contractions/sessions?pregnancy_id=${encodeURIComponent(PG_ID)}`);
    const rows = (r.json && r.json.data) || [];
    return Array.isArray(rows) ? rows.length : -1;
  }

  // ===== E2-E4 前置 =====
  console.log('\n########## E. 真跑 ##########');
  await ensurePregnancy();
  check('E2 孕期档案已建（外键父行）', !!PG_ID, PG_ID || '');

  const s1 = await newSession();
  check('E3 建一条宫缩会话', !!(s1.json && s1.json.code === 0), String(s1.json && s1.json.message));

  const bk = await postJson('/api/v1/backup', { dir: AUTH_DIR });
  console.log('[backup] code=', bk.json && bk.json.code, 'message=', bk.json && bk.json.message, 'raw=', bk.raw);
  // 返回体是 data.dir（与 GET /export/backups 的字段一致），不是 data.backup_path
  const backupPath = (bk.json && bk.json.data && bk.json.data.dir) || '';
  check('E4 备份成功且拿到备份目录', !!(bk.json && bk.json.code === 0) && !!backupPath, backupPath);

  const baseData = JSON.parse(fs.readFileSync(path.join(backupPath, 'data.json'), 'utf-8'));
  const inBackup = (baseData.tables && baseData.tables.contraction_session) || [];
  // 这条不是走过场：备份里没这条会话，后面「恢复后必须为 0」就会因为本来就没有而假绿。
  check('E4b 备份里确实带着这条会话（前置证据）', inBackup.length === 1, `contraction_session=${inBackup.length}`);

  /** 复制一份备份目录，改 data.json 后返回新目录 */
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

  // ===== E5-E6 空数组 ⇒ 必须清空 =====
  const dirEmpty = craft('backup_20990101-000001', (j) => { j.tables.contraction_session = []; });
  const r5 = await postJson('/api/v1/restore', { dir: dirEmpty, restore_code: RESTORE_CODE });
  console.log('[空数组恢复] code=', r5.json && r5.json.code, r5.json && r5.json.message);
  check('E5 空数组备份恢复成功', !!(r5.json && r5.json.code === 0), String(r5.json && r5.json.message));
  const c6 = await sessionCount();
  check('E6 备份里该表为空 ⇒ 恢复后必须 0 条（修复前是 1）', c6 === 0, `sessions=${c6}`);

  // ===== E7-E9 缺键 ⇒ 必须保留 =====
  const s2 = await newSession();
  check('E7 恢复后再建一条会话', !!(s2.json && s2.json.code === 0), String(s2.json && s2.json.message));
  const dirMissing = craft('backup_20990101-000002', (j) => { delete j.tables.contraction_session; });
  const r8 = await postJson('/api/v1/restore', { dir: dirMissing, restore_code: RESTORE_CODE });
  console.log('[缺键恢复] code=', r8.json && r8.json.code, r8.json && r8.json.message);
  check('E8 缺表备份恢复成功', !!(r8.json && r8.json.code === 0), String(r8.json && r8.json.message));
  const c9 = await sessionCount();
  check('E9 老备份里没这张表 ⇒ 现有 1 条必须保留', c9 === 1, `sessions=${c9}`);

  // ===== E10 非数组 ⇒ 跳过且不打崩 =====
  const dirBad = craft('backup_20990101-000003', (j) => { j.tables.contraction_session = 'oops'; });
  const r10 = await postJson('/api/v1/restore', { dir: dirBad, restore_code: RESTORE_CODE });
  console.log('[非数组恢复] code=', r10.json && r10.json.code, r10.json && r10.json.message);
  const c10 = await sessionCount();
  check('E10 备份里该表不是数组 ⇒ 恢复成功且保留现有数据', !!(r10.json && r10.json.code === 0) && c10 === 1,
    `code=${r10.json && r10.json.code} sessions=${c10}`);

  // ===== E11 restore-latest 同口径 =====
  // 按 data.json 的 exported_at 挑最新（与 GET /export/backups 同一把尺子），所以必须改这个字段。
  const dirLatest = craft('backup_20990101-000004', (j) => {
    j.tables.contraction_session = [];
    j.exported_at = '2099-12-31T00:00:00.000Z';
  });
  const r11 = await postJson('/api/v1/restore-latest', { restore_code: RESTORE_CODE });
  console.log('[restore-latest 空数组] code=', r11.json && r11.json.code, r11.json && r11.json.message,
    'dir=', ((r11.json && r11.json.data) || {}).dir || '');
  check('E11 /restore-latest 同样按「空表 ⇒ 清空」处理', !!(r11.json && r11.json.code === 0) && (await sessionCount()) === 0,
    `code=${r11.json && r11.json.code}`);

  void dirLatest;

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