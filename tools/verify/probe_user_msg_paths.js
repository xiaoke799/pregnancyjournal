/**
 * 第 100 套：用户可见 message 里不能出现绝对路径（LESSONS L-057 的通用化）。
 *
 * 【守什么】
 *   `server.js` 在 res.json 出口有一条出口脱敏：message 命中 SENSITIVE_MSG_RE
 *   （含 `/vol1/`、`/home/`、`D:\` 等）时，**整句**换成「操作失败，请稍后重试」。
 *   这条规则本意是藏内部错误细节，但它不分「报错原文」和「我们自己写给用户看的引导」——
 *   于是「目录不存在：/vol1/xxx」「应用没有 /vol1/xxx 的写权限，请去授权目录添加」
 *   这类**唯一目的就是告诉用户下一步点哪里**的文案，全被吃掉了。
 *
 *   2026-12-08 01:05 那轮先在「备份水位不足」上撞到一次（文案带 /vol1/@appshare，
 *   前端只看到「操作失败」）。本轮把同类隐患扫了一遍，又抓到 4 处：
 *     - POST /backup 拒绝未授权目录：带 ${backupBase} + 「去授权目录添加」的引导
 *     - POST /export/trust-dir 三处：目录不存在 / 不是目录 / 没有写权限
 *   一条都没法用 —— 用户看到「操作失败，请稍后重试」，而真正要做的动作（去授权、
 *   换位置、检查路径）一个字都没有。
 *
 * 【怎么验】
 *   A. 静态扫描：把 server.js 里那条 SENSITIVE_MSG_RE **原文**取出来当尺子，
 *      扫全部 routes/ services/ 的 message 字面量：
 *        R1 字面量本身含绝对路径 ⇒ 红
 *        R2 字面量里的 ${表达式} 是对路径类变量的裸插值 ⇒ 红
 *          （`path.basename(x)` 这种只取文件名、不带斜杠的用法放行）
 *   B. 扫描器自检：往扫描器喂三条合成源码（两条坏、一条好），
 *      坏的必须报、好的必须静默 —— 防止它退化成永远绿。
 *   C. 真链路：起 fnos 模式服务，真打三个带路径入参的接口，
 *      断言回给用户的是**能照着做的中文引导**，不是那句通用兜底。
 *
 * 用法：node tools/verify/probe_user_msg_paths.js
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
const T = path.join(os.tmpdir(), 'pj-user-msg-paths');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 尺子：直接从 server.js 取原文，别在这里抄一份（抄的那份一定会和真实规则漂开）
// ---------------------------------------------------------------------------
function loadSanitizeRegex() {
  const src = fs.readFileSync(path.join(NODE_DIR, 'server.js'), 'utf8');
  const m = src.match(/const SENSITIVE_MSG_RE = (\/[\s\S]*?\/[a-z]*);/);
  if (!m) throw new Error('server.js 里找不到 SENSITIVE_MSG_RE 原文');
  return new Function(`return ${m[1]}`)();
}

// 路径类变量名：裸插值进 message 就会被脱敏吃掉
const PATHISH = /(dir|path|base|target|root|fp|abs|folder|share|src|dst|dest|loc|file)s?$/i;
// 只取文件名 / 只取数字 / 只是 JSON —— 不带斜杠，放行
const SAFE_EXPR = /^(path\.basename\(|JSON\.stringify\(|Math\.|Number\(|String\()/;

const MSG_LITERAL_RE = /message\s*:\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/gs;

/** 扫一段源码，返回违规列表 [{code, line, text}] */
function scanSource(src, re, label = 'src') {
  const hits = [];
  const lineOf = (idx) => src.slice(0, idx).split('\n').length;
  MSG_LITERAL_RE.lastIndex = 0;
  let m;
  while ((m = MSG_LITERAL_RE.exec(src)) !== null) {
    const literal = m[1];
    const at = lineOf(m.index);
    if (re.test(literal)) {
      hits.push({ code: 'R1-literal-path', file: label, line: at, text: literal.slice(0, 90) });
      continue;
    }
    const inner = literal.slice(1, -1);
    const interpRe = /\$\{([^{}]*)\}/g;
    let im;
    while ((im = interpRe.exec(inner)) !== null) {
      const expr = im[1].trim();
      if (SAFE_EXPR.test(expr)) continue;
      const tail = expr.split(/[.\[\]()\s]+/).filter(Boolean).pop() || '';
      if (PATHISH.test(tail)) {
        hits.push({ code: 'R2-interp-path', file: label, line: at, text: literal.slice(0, 90) });
      }
    }
    // R3：字符串拼接形态 `'目录不存在: ' + restoreDir`（模板串扫不到这一种）
    const after = src.slice(m.index + m[0].length).match(/^\s*\+\s*([A-Za-z_$][\w$]*(?:\.[\w$]+)*)/);
    if (after) {
      const expr = after[1];
      if (!SAFE_EXPR.test(expr)) {
        const tail = expr.split('.').pop();
        if (PATHISH.test(tail)) {
          hits.push({ code: 'R3-concat-path', file: label, line: at, text: (literal + ' + ' + expr).slice(0, 90) });
        }
      }
    }
  }
  return hits;
}

function collectFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) collectFiles(full, out);
    else if (e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

// ---------------------------------------------------------------------------
// A. 静态扫描
// ---------------------------------------------------------------------------
function staticChecks() {
  console.log('— A. 静态扫描（全部 message 字面量） —');
  const SAN = loadSanitizeRegex();
  check('尺子取到了（server.js 的 SENSITIVE_MSG_RE 原文）', SAN instanceof RegExp && SAN.source.length > 20);
  check('尺子认得 /vol1/ 形态（否则整套失效）', SAN.test('/vol1/@appshare/x'));
  check('尺子认得盘符形态（Windows 部署也不漏）', SAN.test('D:\\pj\\data'));

  const files = collectFiles(NODE_DIR);
  check('扫到的源码文件数 ≥ 20', files.length >= 20, String(files.length));
  const all = [];
  for (const f of files) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    all.push(...scanSource(fs.readFileSync(f, 'utf8'), SAN, rel));
  }
  check('用户可见 message 里没有绝对路径字面量', all.filter(h => h.code === 'R1-literal-path').length === 0,
    all.filter(h => h.code === 'R1-literal-path').map(h => `${h.file}:${h.line}`).join(', '));
  check('用户可见 message 里没有裸插值的路径变量', all.filter(h => h.code === 'R2-interp-path').length === 0,
    all.filter(h => h.code === 'R2-interp-path').map(h => `${h.file}:${h.line} ${h.text}`).join(' | '));
  check('用户可见 message 里没有拼接的路径变量', all.filter(h => h.code === 'R3-concat-path').length === 0,
    all.filter(h => h.code === 'R3-concat-path').map(h => `${h.file}:${h.line} ${h.text}`).join(' | '));

  // 回归锚点：本轮修掉的 4 处必须有独立断言（不然别人一次重构就把它们带回来）
  const exportSrc = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf8');
  const anchors = [
    ['未授权目录的引导还在（且不带路径）', /message: '不允许导出到这个文件夹：它不在应用的授权范围内。/],
    ['trust-dir 目录不存在要给「怎么查」的提示', /这个文件夹不存在。请确认它还在、路径没写错/],
    ['trust-dir 指向文件要说清「要填文件夹」', /填写的路径指向的是一个文件，不是文件夹/],
    ['trust-dir 无写权限要说清「去哪授权」', /应用没有这个文件夹的写权限。请在「飞牛应用中心/],
    ['备份建目录失败要说清「没写权限、去哪授权」', /无法在这个文件夹里创建备份目录：应用对该位置没有写权限/],
    ['恢复目录不存在要给「重新选一个」的提示', /这个备份目录不存在（可能已被移走或删掉）/],
  ];
  for (const [name, re] of anchors) {
    check(name, re.test(exportSrc));
  }
}

// ---------------------------------------------------------------------------
// B. 扫描器自检：坏的要报，好的要静
// ---------------------------------------------------------------------------
function scannerSelfTest() {
  console.log('— B. 扫描器自检（防退化成永远绿） —');
  const SAN = loadSanitizeRegex();
  const bad1 = 'res.json({ code: 1001, message: `目录不存在：${target}` });';
  const bad2 = "res.json({ code: 1001, message: '写入 /vol1/@appshare/x 失败' });";
  const bad3 = "res.json({ code: 1001, message: '目录不存在: ' + restoreDir });";
  const good = 'res.json({ code: 0, message: `恢复完成：${totalRows} 条记录（来自 ${path.basename(latestBackup)}）` });';
  const good2 = 'res.json({ code: 1001, message: `导入数据过大（${Math.round(sz / 1024)}MB），上限 ${MAX_PAYLOAD_MB}MB` });';

  const h1 = scanSource(bad1, SAN, 'bad1');
  const h2 = scanSource(bad2, SAN, 'bad2');
  const h3 = scanSource(good, SAN, 'good');
  const h4 = scanSource(good2, SAN, 'good2');
  const h5 = scanSource(bad3, SAN, 'bad3');
  check('[反例] 裸插值 ${target} 会被报出来', h1.some(h => h.code === 'R2-interp-path'), JSON.stringify(h1));
  check('[反例] 字面量里的 /vol1/ 会被报出来', h2.some(h => h.code === 'R1-literal-path'), JSON.stringify(h2));
  check('[反例] 拼接 restoreDir 会被报出来', h5.some(h => h.code === 'R3-concat-path'), JSON.stringify(h5));
  check('[正例] path.basename(...) 插值放行（只取文件名，不带斜杠）', h3.length === 0, JSON.stringify(h3));
  check('[正例] 纯数字/常量插值放行', h4.length === 0, JSON.stringify(h4));
}

// ---------------------------------------------------------------------------
// C. 真链路：三个带路径入参的接口，回的必须是能照着做的引导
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

const FALLBACK = '操作失败，请稍后重试';

async function runLive() {
  console.log('— C. 真链路（带路径入参的接口） —');
  const D = path.join(T, 'live');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(path.join(D, 'authorized'), { recursive: true });
  fs.mkdirSync(path.join(D, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(D, 'backups'), { recursive: true });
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
    TRIM_APPVER: '0.0.38',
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
    check('fnos 服务已启动', ready);
    if (!ready) return;

    const H = { 'X-Trim-Userid': '1001' };

    // ① trust-dir：目录不存在
    const ghost = path.join(os.tmpdir(), `pj-ghost-${Date.now()}`);
    const r1 = await req(PORT, '/api/v1/trust-dir', H, 'POST', { dir: ghost });
    const m1 = String((r1.json || {}).message || '');
    check('目录不存在 ⇒ code 1001', (r1.json || {}).code === 1001, JSON.stringify(r1.json).slice(0, 140));
    check('文案说的是「文件夹不存在」而不是通用兜底', /不存在/.test(m1) && !m1.includes(FALLBACK), m1.slice(0, 120));
    check('文案能指导下一步（确认路径/复制完整路径）', /路径没写错|复制完整路径/.test(m1), m1.slice(0, 120));

    // ② trust-dir：指向一个文件
    const aFile = path.join(D, 'not-a-dir.txt');
    fs.writeFileSync(aFile, 'x');
    const r2 = await req(PORT, '/api/v1/trust-dir', H, 'POST', { dir: aFile });
    const m2 = String((r2.json || {}).message || '');
    check('指向文件 ⇒ code 1001', (r2.json || {}).code === 1001, JSON.stringify(r2.json).slice(0, 140));
    check('文案说清「填的是文件、要填文件夹」', /文件夹/.test(m2) && !m2.includes(FALLBACK), m2.slice(0, 120));

    // ③ backup：未授权目录（在共享/授权/数据目录之外的绝对路径）
    const outside = path.join(os.tmpdir(), `pj-outside-${Date.now()}`);
    fs.mkdirSync(outside, { recursive: true });
    const r3 = await req(PORT, '/api/v1/backup', H, 'POST', { dir: outside });
    const m3 = String((r3.json || {}).message || '');
    check('未授权目录 ⇒ code 1003（不是成功、不是 500）', (r3.json || {}).code === 1003, JSON.stringify(r3.json).slice(0, 140));
    check('文案指向「授权目录」这个真实入口', /授权目录/.test(m3), m3.slice(0, 120));
    check('文案没有被出口脱敏吃掉', !m3.includes(FALLBACK), m3.slice(0, 120));
    // 只看 backup_ 目录：启动时的 auto-*.db 自动库备份不算（那是正常产物）
    const backupDirs = () => fs.readdirSync(path.join(D, 'backups')).filter(f => f.startsWith('backup_'));
    check('越权请求不落备份目录', backupDirs().length === 0, JSON.stringify(backupDirs()));

    check('三个请求后进程仍存活', (await req(PORT, '/api/health', { 'X-Trim-Userid': '1001' })).status === 200);
  } finally {
    child.kill();
    await sleep(300);
    try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
  }
}

(async () => {
  staticChecks();
  scannerSelfTest();
  await runLive();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
