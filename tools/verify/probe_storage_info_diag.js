/**
 * 第 99 套：/storage-info 的诊断信息分档（环境指纹不能给到每个家庭成员）。
 *
 * 【守什么】
 *   `_buildDiagnostics()` 回的是 pid/uid/gid、Node 版本、全部 TRIM_* 环境变量原始值、
 *   应用安装目录与共享目录的文件名列表、网关注入的授权路径。这些只对排查
 *   「授权目录没下发」有用，但 `/storage-info` 原先既没挂 verifyAuth、也没进鉴权分档，
 *   任何已登录成员都能拿到一份完整的运行环境指纹 —— 与 `/api/health` 的
 *   「匿名只回最小集」口径自相矛盾。
 *
 *   修法：路由挂 verifyAuth；diag 由 `_canSeeDiagnostics(req)` 分档
 *   （dev 放行 / fnos 仅 is_admin=true）；前端本来就是 `v-if="diag"`，
 *   null 时排查区自动收起，日常字段一个不少。
 *
 * 【怎么验】
 *   A. 静态契约逐条反例注入。
 *   B. 真起 fnos 模式服务（tcp_shim），三种身份打 /api/v1/storage-info：
 *      匿名 401 / 普通成员 200 且 diag=null 且响应里搜不到任何环境指纹 /
 *      管理员 200 且 diag 完整。断言落在**响应体**上，不是只看代码长什么样。
 *
 * 用法：node tools/verify/probe_storage_info_diag.js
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
const T = path.join(os.tmpdir(), 'pj-storage-info-diag');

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
  ['no-verify-auth', "router.get('/storage-info', verifyAuth,", '路由必须挂 verifyAuth'],
  ['no-diag-gate', 'diag: _canSeeDiagnostics(req) ? _buildDiagnostics() : null,', 'diag 必须按身份分档'],
  ['no-gate-helper', 'function _canSeeDiagnostics(req)', '分档判据要独立成函数'],
  ['no-dev-pass', "if (config.APP_MODE === 'dev') return true;", 'dev 放行要与 requireAdmin 同口径'],
  ['no-admin-check', "return (req.state || {}).is_admin === 'true';", '只允许网关标记的管理员'],
  ['no-doc-tier', '🟡 /storage-info 只需 verifyAuth', '鉴权分档注释要写明这条特例'],
  // —— 2026-12-08 补：备份前置水位（真机 20G 盘被 4 份 380MB 备份打到 99%，备份直接失败）——
  ['no-disk-probe', 'function probeDiskUsage(p)', '容量探测要独立成函数（探不到就放行）'],
  ['no-min-free', "const MIN_FREE_BYTES_FOR_BACKUP = (() => {", '备份水位线必须是具名常量（可由护栏用环境变量造场景）'],
  ['no-preflight', 'const diskBefore = probeDiskUsage(backupBase);', '备份必须做前置水位检查'],
  ['no-disk-field', 'disk: probeDiskUsage(', '/storage-info 必须回带盘水位，前端才有东西可显示'],
];

function audit(src) {
  return MUST.filter(([, needle]) => !src.includes(needle)).map(([code]) => code);
}

function staticChecks() {
  const src = fs.readFileSync(EXPORT_JS, 'utf8');
  const vue = fs.readFileSync(SETTINGS_VUE, 'utf8');
  console.log('— A. 静态契约 —');
  const codes = audit(src);
  check('合规源码静态审计无红', codes.length === 0, codes.join(','));
  check('前端排查区是 v-if="diag"（null 时自动收起，不白屏）', /<details v-if="diag"/.test(vue));
  check('前端读 diag 用 || null 兜底', /diag\.value = res\.data\.diag \|\| null/.test(vue));
  // 顺序也是一条契约：水位检查必须早于**第一次创建备份目录**，否则还是先落了盘再拦。
  // 锚点用 `mkdirSync(backupDir` 而不是那句 `const backupDir = path.join(...)`：
  // 2026-12-11 P3-5 之后目录名要避让同秒重名（`let backupDir` + while 加序号），
  // 还钉字面量的话，改一个 `let` 就会把这条契约误判成红灯。
  const iPre = src.indexOf('const diskBefore = probeDiskUsage(backupBase);');
  const iMk = src.indexOf('mkdirSync(backupDir');
  check('前置水位检查早于第一次建备份目录',
    iPre > 0 && iMk > iPre, `pre=${iPre} mkdir=${iMk}`);
  const iPost = src.indexOf('备份校验失败（');
  check('后置校验仍保留（前置拦截不能替代它）', iPost > 0);
  for (const [code, needle, why] of MUST) {
    const broken = src.replace(needle, '');
    check(`[自检] 反例「${why}」注入锚点命中`, broken !== src);
    check(`[反例] ${why} ⇒ ${code}`, broken !== src && audit(broken).includes(code), audit(broken).join(','));
  }
}

// ---------------------------------------------------------------------------
// B. 真链路：fnos 模式三种身份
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
        try { json = JSON.parse(text); } catch (_) { /* below */ }
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

// 诊断里那些「普通成员不该看到」的指纹；任一出现在响应体里即判红。
const FINGERPRINTS = ['"trim_env"', '"app_dir_entries"', '"app_share_entries"', '"pid"', '"uid"', '"gid"', '"node"', '"trim_env_keys"', '"accessible_raw"'];

async function run() {
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(path.join(T, 'authorized'), { recursive: true });
  fs.mkdirSync(path.join(T, 'logs'), { recursive: true });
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
    TRIM_APPVER: '0.0.36',
  };
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try { ready = (await req(PORT, '/api/health', { 'X-Trim-Userid': '1001' })).status === 200; } catch (_) { /* wait */ }
      if (!ready) await sleep(250);
    }
    if (!ready) { check('fnos 服务已启动', false); return; }
    check('fnos 服务已启动', true);

    const P = '/api/v1/storage-info';
    const anon = await req(PORT, P);
    check('匿名 ⇒ 401（网关身份闸门生效）', anon.status === 401, String(anon.status));

    const member = await req(PORT, P, { 'X-Trim-Userid': '1001' });
    check('普通成员 ⇒ 200（日常功能不回归）', member.status === 200, String(member.status));
    const d = member.json && member.json.data;
    check('普通成员响应是合法的 code 0', !!(member.json && member.json.code === 0 && d));
    check('普通成员 diag 为 null', !!d && d.diag === null, String(d && d.diag).slice(0, 80));
    const leaked = FINGERPRINTS.filter((k) => member.text.includes(k));
    check('普通成员响应体里没有任何环境指纹', leaked.length === 0, leaked.join(','));
    check('日常字段仍完整（默认落点/授权目录/手动目录/开关）', !!d && [
      'default_backup_dir', 'authorized_dirs', 'trusted_dirs', 'authorization_enabled',
    ].every((k) => Object.prototype.hasOwnProperty.call(d, k)));
    check('授权目录仍能读到（界面可用性不退化）',
      !!d && Array.isArray(d.authorized_dirs) && d.authorized_dirs.length >= 1,
      JSON.stringify(d && d.authorized_dirs));
    check('普通成员也能拿到盘水位（不含任何环境指纹）',
      !!d && d.disk && typeof d.disk.free_bytes === 'number' && d.disk.free_bytes > 0
        && typeof d.disk.total_bytes === 'number' && d.disk.used_pct >= 0,
      JSON.stringify(d && d.disk));

    const admin = await req(PORT, P, { 'X-Trim-Userid': '1001', 'X-Trim-Isadmin': 'true' });
    const ad = admin.json && admin.json.data;
    check('管理员 ⇒ 200', admin.status === 200, String(admin.status));
    check('管理员拿到完整 diag（排障入口不丢）',
      !!ad && ad.diag && typeof ad.diag.trim_env === 'object' && Array.isArray(diagArray(ad.diag)),
      JSON.stringify(ad && Object.keys(ad.diag || {})));
    check('管理员 diag 含授权目录原始值字段', !!ad && ad.diag && 'accessible_raw' in ad.diag);
    check('三种身份请求后进程仍存活', (await req(PORT, '/api/health', { 'X-Trim-Userid': '1001' })).status === 200);
  } finally {
    child.kill();
    await sleep(300);
    try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
  }
}

function diagArray(diag) {
  return diag.accessible_parsed || [];
}

// ---------------------------------------------------------------------------
// C. 备份前置水位：把「够用线」调到 1 PB，让真实文件系统必然低于水位，
//    从而真跑一次 POST /backup，验证「拒绝 + 不落半截目录」这条行为，
//    而不是只断言源码里出现了某行。
// ---------------------------------------------------------------------------
async function runBackupPreflight() {
  console.log('— C. 备份前置水位（真链路） —');
  const D = path.join(T, 'preflight');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(path.join(D, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(D, 'logs'), { recursive: true });
  const PORT = await freePort();
  const env = {
    ...process.env,
    APP_MODE: 'fnos',
    FNOS_SOCKET_PATH: path.join(D, 'a.sock'),
    PJ_TCP_PORT: String(PORT),
    STORAGE_DIR: D,
    DATABASE_PATH: path.join(D, 'pj.db'),
    PHOTOS_DIR: path.join(D, 'photos'),
    MEDIA_DIR: path.join(D, 'media'),
    BACKUPS_DIR: path.join(D, 'backups'),
    DATA_DIR: D,
    LOG_DIR: path.join(D, 'logs'),
    LOG_LEVEL: 'WARN',
    STATIC_DIR: path.join(ROOT, 'app/ui'),
    TRIM_DATA_ACCESSIBLE_PATHS: path.join(D, 'authorized'),
    PJ_MIN_FREE_FOR_BACKUP_MB: String(1024 * 1024 * 1024), // 1 PB
  };
  const logFile = fs.openSync(path.join(D, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'],
    { cwd: NODE_DIR, env, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try { ready = (await req(PORT, '/api/health', { 'X-Trim-Userid': '1001' })).status === 200; } catch (_) { /* wait */ }
      if (!ready) await sleep(250);
    }
    check('水位测试服务已启动', ready);
    const before = fs.readdirSync(path.join(D, 'backups'));
    const r = await req(PORT, '/api/v1/backup', { 'X-Trim-Userid': '1001' }, 'POST', {});
    const body = r.json || {};
    check('空间不足 ⇒ code 1001（不是 500、不是成功）', body.code === 1001, JSON.stringify(body).slice(0, 160));
    check('错误文案说清是磁盘空间不足', /磁盘剩余空间不足/.test(String(body.message || '')), String(body.message).slice(0, 120));
    // 出口脱敏认路径：文案里带 /vol1 之类会被整句换成「操作失败，请稍后重试」，
    // 用户只看到一句废话。这条断言就是防它回来。
    check('文案不含绝对路径（否则被出口脱敏吃掉）',
      !/\/(vol\d*|home|usr|var|opt|tmp|etc|root|mnt)\//.test(String(body.message || ''))
      && !/\b[A-Za-z]:[\\/]/.test(String(body.message || '')),
      String(body.message).slice(0, 160));
    check('返回里带可判读的数字（free_bytes / need_bytes）',
      !!(body.data && typeof body.data.free_bytes === 'number' && typeof body.data.need_bytes === 'number'),
      JSON.stringify(body.data));
    check('拒绝时不落半截备份目录',
      fs.readdirSync(path.join(D, 'backups')).length === before.length,
      JSON.stringify(fs.readdirSync(path.join(D, 'backups'))));
    check('拒绝时进程仍存活', (await req(PORT, '/api/health', { 'X-Trim-Userid': '1001' })).status === 200);
  } finally {
    child.kill();
    await sleep(300);
    try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
  }
}

(async () => {
  staticChecks();
  await run();
  await runBackupPreflight();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
