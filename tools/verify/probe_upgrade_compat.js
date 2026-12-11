/**
 * 第 100 套：老用户「覆盖安装」兼容性与签名包结构。
 *
 * 【守什么】
 *   1. 签名包（fnpack 1.3.4）只是比未签名包多 META-INF 三项；cmd/* 的名字集合、
 *      内容与仓库真源必须一致 —— 升级钩子 upgrade_init / uninstall_init 是
 *      「解压覆盖安装目录之前」唯一的数据抢救机会，不能是旧版或缺文件。
 *   2. 真跑 cmd/upgrade_init 与 cmd/uninstall_init，验证老用户数据（照片/视频/报告/
 *      日记插图）被复制进持久目录、源文件不动、不覆盖已有新数据、旧库不盖回在用的库、
 *      升级前整库快照确实生成。
 *   3. 🔴 `.storage_migrated_v1` 绝不能被抢救钩子复制进持久目录：
 *      storage-migrate.js 见到 targetRoot 里的标记就 early-return，数据库里指向
 *      旧安装目录的路径再也不会被重写 ⇒ 文件搬过来了，记录却全 404。
 *      反例同时证明「marker 落地时重写确实不发生」，不是凭空推测。
 *
 * 【口径】包内 cmd/* 的 tar mode 是 0666（Windows 版 fnpack 的固定行为），
 *   build.ps1 注明「飞牛设备实测会自行补 755」。签名包**不能**在签名后再改内容
 *   （会让 checksums.json 与包不符），所以这里只要求可读 + 口径注释仍在，
 *   不硬断言 0755；真机补权行为属 Not run。
 *
 * 用法：node tools/verify/probe_upgrade_compat.js
 */
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tar = require('tar-stream');

const ENV_ONLY = require('./_env');
const ROOT = ENV_ONLY.REPO;
const BASH = ENV_ONLY.BASH;
const FPK = path.join(ROOT, 'pregnancyjournal_v0.0.36.fpk');
const OLD_FPK = path.join(ROOT, 'pregnancyjournal_v0.0.35.fpk');
const T = path.join(os.tmpdir(), 'pj-upgrade-compat');
const MARKER = '.storage_migrated_v1';

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};
const toPosix = (p) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** 读 fpk 外层 tar 到内存（只读，不落盘）。 */
function readOuter(file) {
  return new Promise((resolve, reject) => {
    const out = {};
    const ex = tar.extract();
    ex.on('entry', (h, stream, next) => {
      const bufs = [];
      stream.on('data', (c) => bufs.push(c));
      stream.on('end', () => { out[h.name] = { buf: Buffer.concat(bufs), mode: h.mode, type: h.type }; next(); });
      stream.resume();
    });
    ex.on('finish', () => resolve(out));
    ex.on('error', reject);
    fs.createReadStream(file).pipe(ex);
  });
}

/** 异步真跑 bash 脚本；绝不 throw（fail-closed 交给断言）。 */
function runBash(script, env) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(BASH, [toPosix(script)], { env: { ...process.env, ...env } }); }
    catch (e) { return resolve({ status: null, err: e.message }); }
    let out = '', err = '';
    if (child.stdout) child.stdout.on('data', (d) => { out += d; });
    if (child.stderr) child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ status: null, out, err: e.message }));
    child.on('close', (code) => resolve({ status: code, out, err }));
    if (child.stdin) child.stdin.end('');
  });
}

/** 按 cmd/main 的真实口径造一个「老用户」现场。 */
function seed(appdest, pkgvar) {
  const legacy = path.join(appdest, 'server/node/data');
  const safe = path.join(pkgvar, 'data');
  for (const d of [path.join(legacy, 'photos'), path.join(legacy, 'media'),
    path.join(legacy, 'checkup_reports'), path.join(legacy, 'diary'), safe]) {
    fs.mkdirSync(d, { recursive: true });
  }
  const userFiles = {
    'photos/p1.jpg': 'PHOTO-1', 'media/v1.mp4': 'VIDEO-1',
    'checkup_reports/r1.pdf': 'REPORT-1', 'diary/d1.png': 'DIARY-1',
  };
  for (const [rel, content] of Object.entries(userFiles)) {
    fs.writeFileSync(path.join(legacy, rel), content);
  }
  // 不该被抢救的：旧库、内置知识库、日志、开发脚本、迁移标记
  fs.writeFileSync(path.join(legacy, 'pregnancyjournal.db'), 'OLD-DB');
  fs.writeFileSync(path.join(legacy, 'recipes.json'), '{"builtin":true}');
  fs.writeFileSync(path.join(legacy, 'app.log'), 'log');
  fs.writeFileSync(path.join(legacy, 'foo.js'), 'console.log(1)');
  fs.writeFileSync(path.join(legacy, MARKER), '2026-01-01');
  // 持久目录里已有的新数据（-n 不许覆盖），以及正在使用的库
  fs.mkdirSync(path.join(safe, 'photos'), { recursive: true });
  fs.writeFileSync(path.join(safe, 'photos', 'existing.jpg'), 'NEW-PHOTO');
  fs.writeFileSync(path.join(safe, 'pregnancyjournal.db'), 'LIVE-DB');
  return { legacy, safe, userFiles };
}

const hookEnv = (appdest, pkgvar, extra = {}) => ({
  TRIM_APPDEST: toPosix(appdest), TRIM_PKGVAR: toPosix(pkgvar),
  TRIM_OLD_APPVER: '0.0.34', ...extra,
});

// ---------------------------------------------------------------------------
// A. 签名包 vs 未签名旧包：覆盖安装的结构契约
// ---------------------------------------------------------------------------
async function packageChecks() {
  console.log('— A. 签名包覆盖安装结构 —');
  check('当前签名包存在', fs.existsSync(FPK));
  check('旧未签名包存在（作对比基线）', fs.existsSync(OLD_FPK));
  if (!fs.existsSync(FPK) || !fs.existsSync(OLD_FPK)) return;
  const cur = await readOuter(FPK);
  const old = await readOuter(OLD_FPK);
  const names = Object.keys(cur);

  for (const f of ['META-INF/checksums.json', 'META-INF/developer.crt', 'META-INF/signature.json']) {
    check(`签名包含 ${f}`, !!cur[f]);
  }
  check('旧包没有 META-INF（确认签名是新增差异）',
    Object.keys(old).every((n) => !n.startsWith('META-INF/')));

  let sums = null;
  try { sums = JSON.parse(cur['META-INF/checksums.json'].buf.toString('utf8')); } catch (_) { /* below */ }
  check('checksums.json 可解析且是 sha256', !!sums && sums.hash === 'sha256');
  const listed = new Map((sums && sums.files ? sums.files : []).map((x) => [x.path, x.sha256]));
  const cmds = names.filter((n) => n.startsWith('cmd/'));
  check('清单覆盖全部 cmd/* 与 app.tgz / manifest',
    [...cmds, 'app.tgz', 'manifest'].every((n) => listed.has(n)),
    [...cmds, 'app.tgz', 'manifest'].filter((n) => !listed.has(n)).join(','));
  const bad = [...listed.entries()].filter(([n, h]) => !cur[n] || sha256(cur[n].buf) !== h);
  check('清单里每一项 sha256 与包内实际内容一致', bad.length === 0, bad.map(([n]) => n).join(','));

  const mismatched = cmds.filter((n) => {
    const local = path.join(ROOT, n);
    return !fs.existsSync(local) || !cur[n].buf.equals(fs.readFileSync(local));
  });
  check('包内 cmd/* 与仓库真源逐字节一致（最近改动确实进包）', mismatched.length === 0,
    mismatched.join(',') + (mismatched.length ? ' ⇒ 需要重新打包' : ''));
  const oldCmds = Object.keys(old).filter((n) => n.startsWith('cmd/')).sort();
  check('cmd/* 名字集合与旧包一致（升级钩子没丢）',
    JSON.stringify(cmds.sort()) === JSON.stringify(oldCmds),
    '新=' + cmds.length + ' 旧=' + oldCmds.length);
  check('包内 cmd/* 至少可读（不能退化成 0000）',
    cmds.every((n) => (cur[n].mode & 0o444) === 0o444));
  const build = fs.readFileSync(path.join(ROOT, 'build.ps1'), 'utf8');
  check('0666 是记录在案的已知口径（设备自行补 755，签名后不改包）',
    /飞牛设备实测会自行补 755/.test(build) && /签名包绝不能再改内容/.test(build));
  check('权限修正仍受 -FixModes 守卫', /if \(\(-not \$FixModes\)/.test(build));
  const oldVer = /version\s*=\s*([\d.]+)/.exec(old.manifest.buf.toString('utf8'));
  const newVer = /version\s*=\s*([\d.]+)/.exec(cur.manifest.buf.toString('utf8'));
  check('版本号递增（旧包 → 新包）', !!oldVer && !!newVer && oldVer[1] !== newVer[1],
    `${oldVer && oldVer[1]} → ${newVer && newVer[1]}`);
}

// ---------------------------------------------------------------------------
// B. 真跑升级/卸载钩子
// ---------------------------------------------------------------------------
async function hookChecks() {
  console.log('— B. 真跑 cmd/upgrade_init（老用户数据保全）—');
  const appdest = path.join(T, 'b1', 'appdest');
  const pkgvar = path.join(T, 'b1', 'var');
  const { legacy, safe, userFiles } = seed(appdest, pkgvar);
  const env = hookEnv(appdest, pkgvar);
  const r = await runBash(path.join(ROOT, 'cmd/upgrade_init'), env);
  check('upgrade_init 退出码 0（失败容忍，绝不中断升级）', r.status === 0, String(r.status) + r.err);

  for (const [rel, content] of Object.entries(userFiles)) {
    const p = path.join(safe, rel);
    check(`用户数据已抢救: ${rel}`, fs.existsSync(p) && fs.readFileSync(p, 'utf8') === content);
  }
  check('源文件仍在（只复制、绝不删除/移动）', fs.existsSync(path.join(legacy, 'photos/p1.jpg')));
  check('持久目录里没有迁移标记（否则 storage-migrate 会跳过路径重写）',
    !fs.existsSync(path.join(safe, MARKER)));
  for (const f of ['recipes.json', 'app.log', 'foo.js']) {
    check(`排除项没被搬进持久目录: ${f}`, !fs.existsSync(path.join(safe, f)));
  }
  check('在用的库没被旧库覆盖', fs.readFileSync(path.join(safe, 'pregnancyjournal.db'), 'utf8') === 'LIVE-DB');
  check('-n 生效：已有新照片未被覆盖',
    fs.readFileSync(path.join(safe, 'photos/existing.jpg'), 'utf8') === 'NEW-PHOTO');
  const snaps = () => fs.readdirSync(path.join(safe, 'backups')).filter((x) => x.startsWith('pre-upgrade-'));
  check('升级前整库快照已生成且带旧版本号', snaps().length === 1 && snaps()[0].includes('v0.0.34'), snaps().join(','));
  check('快照内容就是升级前在用的库',
    snaps().length === 1 && fs.readFileSync(path.join(safe, 'backups', snaps()[0]), 'utf8') === 'LIVE-DB');

  // 幂等：再跑一次不能覆盖、不能重复搬同一批文件
  const r2 = await runBash(path.join(ROOT, 'cmd/upgrade_init'), env);
  check('二次运行仍成功且数据不变', r2.status === 0 &&
    fs.readFileSync(path.join(safe, 'photos/existing.jpg'), 'utf8') === 'NEW-PHOTO' &&
    !fs.existsSync(path.join(safe, MARKER)));
  check('快照按次数增长（不会被当成已有文件跳过）', snaps().length === 2, String(snaps().length));

  console.log('— B2. 真跑 cmd/uninstall_init —');
  const a2 = path.join(T, 'b2', 'appdest');
  const v2 = path.join(T, 'b2', 'var');
  const s2 = seed(a2, v2);
  await runBash(path.join(ROOT, 'cmd/uninstall_init'), hookEnv(a2, v2, { wizard_data_action: 'keep' }));
  check('卸载抢救同样不落地迁移标记', !fs.existsSync(path.join(s2.safe, MARKER)));
  check('卸载抢救保住了照片', fs.readFileSync(path.join(s2.safe, 'photos/p1.jpg'), 'utf8') === 'PHOTO-1');
  const a3 = path.join(T, 'b3', 'appdest');
  const v3 = path.join(T, 'b3', 'var');
  const s3 = seed(a3, v3);
  await runBash(path.join(ROOT, 'cmd/uninstall_init'), hookEnv(a3, v3, { wizard_data_action: 'delete' }));
  check('用户明确选「删除数据」时不抢救（尊重意图）',
    !fs.existsSync(path.join(s3.safe, 'photos/p1.jpg')));
}

// ---------------------------------------------------------------------------
// C. 反例：marker 落地时路径重写确实不发生（证明这个坑是真的）
// ---------------------------------------------------------------------------
async function counterExamples() {
  console.log('— C. 反例验证 —');
  // 静态：排除清单逐条反例
  const files = ['cmd/upgrade_init', 'cmd/uninstall_init', 'app/cmd/upgrade_init', 'app/cmd/uninstall_init'];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    check(`${rel} 排除了迁移标记`, src.includes('.storage_migrated_v1)   continue ;;'));
    const broken = src.replace('.storage_migrated_v1)   continue ;;', '');
    check(`[反例] ${rel} 去掉排除后判定变红`, broken !== src &&
      !broken.includes('.storage_migrated_v1)   continue ;;'));
  }
  const mig = fs.readFileSync(path.join(ROOT, 'app/server/node/storage-migrate.js'), 'utf8');
  check('应用层 _skip 也排除 MARKER', /if \(name === MARKER\) return true;/.test(mig));

  // 动态：拿掉排除的旧版钩子，marker 真的会被复制
  const oldHook = path.join(T, 'upgrade_init_old.sh');
  const src = fs.readFileSync(path.join(ROOT, 'cmd/upgrade_init'), 'utf8');
  fs.mkdirSync(T, { recursive: true });
  fs.writeFileSync(oldHook, src.replace('.storage_migrated_v1)   continue ;;', ''));
  const a = path.join(T, 'c1', 'appdest');
  const v = path.join(T, 'c1', 'var');
  const s = seed(a, v);
  const r = await runBash(oldHook, hookEnv(a, v));
  check('旧行为钩子仍能跑完（反例夹具有效）', r.status === 0, String(r.status) + r.err);
  check('[反例] 旧行为把迁移标记复制进持久目录（正是要防的后果）',
    fs.existsSync(path.join(s.safe, MARKER)));

  // 用真 migrateStorage 证明：marker 在 targetRoot ⇒ 路径重写不发生
  const probe = path.join(T, 'mig_probe.js');
  fs.writeFileSync(probe, `
const path=require('path');
const fs=require('fs');
const [, , nodeDir, legacyCwd, targetRoot, withMarker] = process.argv;
process.env.STORAGE_DIR = targetRoot;
process.env.DATA_DIR = targetRoot;
process.env.DATABASE_PATH = path.join(targetRoot, 'pregnancyjournal.db');
process.env.APP_MODE = 'dev';
process.chdir(legacyCwd);
if (withMarker === '1') fs.writeFileSync(path.join(targetRoot, '.storage_migrated_v1'), 'x');
const db = { queryAll: (sql) => [], run: () => { console.log('REWRITE_CALLED'); } };
require(path.join(nodeDir, 'storage-migrate.js')).migrateStorage(db);
console.log('MARKER_NOW=' + fs.existsSync(path.join(targetRoot, '.storage_migrated_v1')));
`);
  const nodeDir = path.join(ROOT, 'app/server/node');
  const a4 = path.join(T, 'c2', 'appdest');
  const v4 = path.join(T, 'c2', 'var');
  const s4 = seed(a4, v4);
  const cmd = [probe, nodeDir, path.join(a4, 'server/node'), s4.safe];
  const withMarker = await new Promise((resolve) => {
    const c = spawn(process.execPath, [...cmd, '1'], { env: process.env });
    let o = ''; c.stdout.on('data', (d) => { o += d; }); c.on('close', () => resolve(o));
  });
  const noMarker = await new Promise((resolve) => {
    const c = spawn(process.execPath, [...cmd, '0'], { env: process.env });
    let o = ''; c.stdout.on('data', (d) => { o += d; }); c.on('close', () => resolve(o));
  });
  check('[反例] marker 在 targetRoot ⇒ storage-migrate 直接 early-return',
    !withMarker.includes('REWRITE_CALLED'), withMarker.trim().slice(0, 120));
  check('[正向] 没有 marker ⇒ 迁移执行并落下新标记',
    noMarker.includes('MARKER_NOW=true'), noMarker.trim().slice(0, 120));
}

(async () => {
  fs.rmSync(T, { recursive: true, force: true });
  await packageChecks();
  await hookChecks();
  await counterExamples();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
